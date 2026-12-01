-- =============================================================================================
-- Probe: a product delivers only files that passed the sale-original check (MARKETPLACE SC9 phase 2
-- step 1, Decision #658; ASSET_DELIVERY_ARCHITECTURE.md §8.2, §8.3).
--
--   1. Shape: `catalogue.sale_original_checks` is the catalogue service's record, under RLS, with no
--      client privilege at all: a seller cannot write their own verdict.
--   2. The freeze refuses (PS422) a product whose files have no passing check for their current
--      bytes: none at all, a passing check for other bytes, or a refusal. Only an admitted check of
--      the file's current content hash counts, for every file it delivers.
--   3. Publishing through the client door meets the same refusal, so the check cannot be skipped by
--      calling `set_listing_status` directly; once every file is admitted, it publishes.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/sale_original_checks.sql
--
-- Fixture: the seeded Iconography set (prd-ygm4yd4t7h), a published product of @marisdelacroix
-- delivering two library files. A clean run prints only `ok` notices.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               CASE WHEN p_uid IS NULL THEN ''
                    ELSE pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;

-- The status the seller asks for, through the client door; the SQLSTATE, or NULL when it moved.
CREATE FUNCTION pg_temp.move(p_uid uuid, p_listing uuid, p_status text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_state text;
BEGIN
    PERFORM pg_temp.act(p_uid);
    SET LOCAL ROLE authenticated;
    BEGIN
        PERFORM catalogue.set_listing_status(p_listing, p_status);
        v_state := NULL;
    EXCEPTION WHEN OTHERS THEN
        v_state := SQLSTATE;
    END;
    RESET ROLE;
    RETURN v_state;
END $$;

-- The service's verdict on one file, as the catalogue service writes it.
CREATE FUNCTION pg_temp.verdict(p_file uuid, p_hash text, p_admitted boolean) RETURNS void
LANGUAGE sql AS $$
    INSERT INTO catalogue.sale_original_checks (file_id, content_hash, admitted, format, reason, scan, policy)
    VALUES (p_file, p_hash, p_admitted, 'png', CASE WHEN p_admitted THEN NULL ELSE 'probe refusal' END,
            '{"outcome":"skipped"}'::jsonb, 'probe')
    ON CONFLICT (file_id, content_hash) DO UPDATE
       SET admitted = EXCLUDED.admitted, reason = EXCLUDED.reason, checked_at = now();
$$;
-- #endregion

-- #region Fixtures
CREATE TEMP TABLE fx AS
SELECT l.id AS listing, p.id AS product, p.owner_user_id AS seller,
       (SELECT (m ->> 'fileId')::uuid FROM catalogue.product_versions v, jsonb_array_elements(v.manifest) WITH ORDINALITY AS t (m, n)
         WHERE v.product_id = p.id AND v.version = 1 AND t.n = 1) AS file_a,
       (SELECT (m ->> 'fileId')::uuid FROM catalogue.product_versions v, jsonb_array_elements(v.manifest) WITH ORDINALITY AS t (m, n)
         WHERE v.product_id = p.id AND v.version = 1 AND t.n = 2) AS file_b
  FROM catalogue.products p JOIN catalogue.listings l ON l.product_id = p.id
 WHERE p.slug = 'prd-ygm4yd4t7h';

SELECT pg_temp.ok((SELECT listing IS NOT NULL AND file_a IS NOT NULL AND file_b IS NOT NULL FROM fx),
                  'the seed has the Iconography set and its two delivered files');
-- #endregion

-- #region 1. Shape
SELECT pg_temp.ok(to_regclass('catalogue.sale_original_checks') IS NOT NULL, 'catalogue.sale_original_checks exists');
SELECT pg_temp.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'catalogue.sale_original_checks'::regclass),
                  'it is under RLS');
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'catalogue.sale_original_checks', 'SELECT')
                  AND NOT has_table_privilege('authenticated', 'catalogue.sale_original_checks', 'INSERT')
                  AND NOT has_table_privilege('authenticated', 'catalogue.sale_original_checks', 'UPDATE')
                  AND NOT has_table_privilege('anon', 'catalogue.sale_original_checks', 'SELECT'),
                  'no client reads or writes a verdict');
SELECT pg_temp.ok(has_table_privilege('service_role', 'catalogue.sale_original_checks', 'INSERT'),
                  'the catalogue service writes it');
-- #endregion

-- #region 2–3. The freeze, through the client door
SELECT pg_temp.ok(pg_temp.move(seller, listing, 'paused') IS NULL, 'the seller pauses the listing') FROM fx;
SELECT pg_temp.ok(pg_temp.move(seller, listing, 'published') = 'PS422',
                  'republishing with no check on its files is refused (PS422)') FROM fx;

SELECT pg_temp.verdict(file_a, (SELECT content_hash FROM files.items WHERE id = file_a), true) FROM fx;
SELECT pg_temp.ok(pg_temp.move(seller, listing, 'published') = 'PS422',
                  'one file admitted and one unchecked is still refused') FROM fx;

SELECT pg_temp.verdict(file_b, 'not-these-bytes', true) FROM fx;
SELECT pg_temp.ok(pg_temp.move(seller, listing, 'published') = 'PS422',
                  'a passing check of other bytes does not count') FROM fx;

SELECT pg_temp.verdict(file_b, (SELECT content_hash FROM files.items WHERE id = file_b), false) FROM fx;
SELECT pg_temp.ok(pg_temp.move(seller, listing, 'published') = 'PS422',
                  'a refused check does not count') FROM fx;

SELECT pg_temp.verdict(file_b, (SELECT content_hash FROM files.items WHERE id = file_b), true) FROM fx;
SELECT pg_temp.ok(pg_temp.move(seller, listing, 'published') IS NULL,
                  'with every file admitted for its current bytes, it publishes') FROM fx;
SELECT pg_temp.ok((SELECT status = 'published' FROM catalogue.listings WHERE id = (SELECT listing FROM fx)),
                  'and the listing is published again');
-- #endregion

ROLLBACK;
