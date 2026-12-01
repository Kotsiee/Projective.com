-- =============================================================================================
-- Probe: registry and licence tokens (MARKETPLACE SC9 phase 6, Decision #656; ASSET_DELIVERY_
-- ARCHITECTURE.md §9.3, §10, §14 phase 6).
--
--   1. Shape: `catalogue.licence_tokens` keeps a token's SHA-256 only, under RLS; `anon` holds
--      nothing; `authenticated` reads every column but the hash and writes none; the two doors are a
--      signed-in caller's, the resolver the service role's alone.
--   2. Creating: the holder of an active `source_code` purchase mints a token (label trimmed); a
--      stranger, a signed-out caller, another format, a malformed hash or label, an inactive purchase
--      and an eleventh live token are each refused with their own SQLSTATE.
--   3. Reading: the holder reads their tokens, never the hash; nobody else reads them.
--   4. Resolving (service role): a live token answers its purchase, product, version and files, and
--      stamps last_used_at; an unknown, revoked or refunded one answers NULL.
--   5. Revoking: the holder revokes (idempotent), a stranger cannot, and a revoked token resolves to
--      nothing: the registry's 404 (§14 phase 6: "a revoked token gets 404").
--   6. A business's purchase: an active member mints and revokes; a non-member is refused.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/licence_tokens.sql
--
-- Fixtures come from the seed and are wired inside the transaction: the `source_code` product
-- (prd-uazch28xge, Aurora UI kit) gets a ready version 1 that delivers the Iconography set's two
-- library files, and its two buyers' purchases point at it; the business-held Iconography purchase is
-- re-pointed at Aurora so a business's purchase can be tested. A clean run prints only `ok` notices.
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

-- The SQLSTATE a statement raises, or NULL when it runs.
CREATE FUNCTION pg_temp.state_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE;
END $$;

-- A token's stored form: the SHA-256 of its text.
CREATE FUNCTION pg_temp.h(p_secret text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$
    SELECT extensions.digest(p_secret, 'sha256');
$$;

CREATE FUNCTION pg_temp.uid(p_email text) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT id FROM auth.users WHERE email = p_email;
$$;

CREATE FUNCTION pg_temp.ent(p_slug text) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT id FROM catalogue.entitlements WHERE slug = p_slug;
$$;

-- Mint a token as `p_uid` (authenticated); the SQLSTATE, or NULL when it was made.
CREATE FUNCTION pg_temp.mint(p_uid uuid, p_ent uuid, p_label text, p_secret text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_state text;
BEGIN
    PERFORM pg_temp.act(p_uid);
    SET LOCAL ROLE authenticated;
    v_state := pg_temp.state_of(format(
        'SELECT catalogue.create_licence_token(%L::uuid, %L, %L::bytea)', p_ent, p_label, pg_temp.h(p_secret)));
    RESET ROLE;
    RETURN v_state;
END $$;

-- Revoke as `p_uid`; the SQLSTATE, or NULL.
CREATE FUNCTION pg_temp.revoke(p_uid uuid, p_ent uuid, p_token uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_state text;
BEGIN
    PERFORM pg_temp.act(p_uid);
    SET LOCAL ROLE authenticated;
    v_state := pg_temp.state_of(format(
        'SELECT catalogue.revoke_licence_token(%L::uuid, %L::uuid)', p_ent, p_token));
    RESET ROLE;
    RETURN v_state;
END $$;

-- Resolve as the service role.
CREATE FUNCTION pg_temp.resolve(p_secret text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    SET LOCAL ROLE service_role;
    v := catalogue.fn_resolve_licence_token(pg_temp.h(p_secret));
    RESET ROLE;
    RETURN v;
END $$;

-- How many token rows `p_uid` can read (authenticated, under RLS).
CREATE FUNCTION pg_temp.visible(p_uid uuid, p_ent uuid) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
    PERFORM pg_temp.act(p_uid);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM catalogue.licence_tokens WHERE entitlement_id = p_ent;
    RESET ROLE;
    RETURN n;
END $$;
-- #endregion

-- #region Fixtures
CREATE TEMP TABLE fx AS
SELECT
    (SELECT id FROM catalogue.products WHERE slug = 'prd-uazch28xge') AS aurora,
    pg_temp.ent('ent-r8oyyy79g3') AS juno_ent,          -- juno's Aurora purchase
    pg_temp.ent('ent-3te9xm7222') AS kwame_ent,         -- kwamemensah's Aurora purchase
    pg_temp.ent('ent-28xmpgf55w') AS juno_download,     -- juno's Iconography purchase (a download)
    pg_temp.ent('ent-upenzn244t') AS biz_ent,           -- the business's purchase
    pg_temp.uid('juno@projective.dev') AS juno,
    pg_temp.uid('kwamemensah@projective.dev') AS kwame,
    pg_temp.uid('hannahcole@projective.dev') AS biz_admin,
    pg_temp.uid('aikotanaka@projective.dev') AS stranger,
    gen_random_uuid() AS v1;

SELECT pg_temp.ok((SELECT aurora IS NOT NULL AND juno_ent IS NOT NULL AND kwame_ent IS NOT NULL
                          AND juno_download IS NOT NULL AND biz_ent IS NOT NULL AND juno IS NOT NULL
                          AND kwame IS NOT NULL AND biz_admin IS NOT NULL AND stranger IS NOT NULL FROM fx),
                  'the seed has the Aurora kit, its buyers, a download purchase and a business purchase');

INSERT INTO catalogue.product_versions (id, product_id, version, manifest, ready_at)
SELECT fx.v1, fx.aurora, 1, v.manifest, now()
  FROM fx, catalogue.product_versions v
 WHERE v.product_id = (SELECT id FROM catalogue.products WHERE slug = 'prd-ygm4yd4t7h') AND v.version = 1;
UPDATE catalogue.entitlements SET version_id = (SELECT v1 FROM fx)
 WHERE id IN ((SELECT juno_ent FROM fx), (SELECT kwame_ent FROM fx));
UPDATE catalogue.entitlements SET product_id = (SELECT aurora FROM fx), version_id = (SELECT v1 FROM fx)
 WHERE id = (SELECT biz_ent FROM fx);
-- #endregion

-- #region 1. Shape and grants
SELECT pg_temp.ok(to_regclass('catalogue.licence_tokens') IS NOT NULL, 'catalogue.licence_tokens exists');
SELECT pg_temp.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'catalogue.licence_tokens'::regclass),
                  'licence_tokens is under RLS');
SELECT pg_temp.ok(NOT has_table_privilege('anon', 'catalogue.licence_tokens', 'SELECT'),
                  'anon reads no token');
SELECT pg_temp.ok(has_column_privilege('authenticated', 'catalogue.licence_tokens', 'label', 'SELECT')
                  AND NOT has_column_privilege('authenticated', 'catalogue.licence_tokens', 'token_hash', 'SELECT'),
                  'authenticated reads a token''s label, never its hash');
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'catalogue.licence_tokens', 'INSERT')
                  AND NOT has_table_privilege('authenticated', 'catalogue.licence_tokens', 'UPDATE')
                  AND NOT has_table_privilege('authenticated', 'catalogue.licence_tokens', 'DELETE'),
                  'no client writes a token row directly');
SELECT pg_temp.ok(has_function_privilege('authenticated', 'catalogue.create_licence_token(uuid, text, bytea)', 'EXECUTE')
                  AND has_function_privilege('authenticated', 'catalogue.revoke_licence_token(uuid, uuid)', 'EXECUTE')
                  AND NOT has_function_privilege('anon', 'catalogue.create_licence_token(uuid, text, bytea)', 'EXECUTE')
                  AND NOT has_function_privilege('anon', 'catalogue.revoke_licence_token(uuid, uuid)', 'EXECUTE'),
                  'the create and revoke doors are a signed-in caller''s, never anon''s');
SELECT pg_temp.ok(has_function_privilege('service_role', 'catalogue.fn_resolve_licence_token(bytea)', 'EXECUTE')
                  AND NOT has_function_privilege('authenticated', 'catalogue.fn_resolve_licence_token(bytea)', 'EXECUTE')
                  AND NOT has_function_privilege('anon', 'catalogue.fn_resolve_licence_token(bytea)', 'EXECUTE'),
                  'only the service role resolves a token');
-- #endregion

-- #region 2. Creating
SELECT pg_temp.ok(pg_temp.mint(juno, juno_ent, '  CI runner  ', 'pjt_probe_juno_1') IS NULL,
                  'the holder of an active source-code purchase mints a token') FROM fx;
SELECT pg_temp.ok((SELECT label FROM catalogue.licence_tokens WHERE token_hash = pg_temp.h('pjt_probe_juno_1')) = 'CI runner',
                  'its label is trimmed');
SELECT pg_temp.ok((SELECT token_hash FROM catalogue.licence_tokens WHERE token_hash = pg_temp.h('pjt_probe_juno_1'))
                  = pg_temp.h('pjt_probe_juno_1'), 'only the SHA-256 is stored');
SELECT pg_temp.ok(pg_temp.mint(kwame, juno_ent, 'x', 'pjt_probe_kwame_on_juno') = 'PB404',
                  'another buyer cannot mint on someone else''s purchase (PB404)') FROM fx;
SELECT pg_temp.ok(pg_temp.mint(NULL, juno_ent, 'x', 'pjt_probe_anon') = '42501',
                  'a signed-out caller is refused (42501)') FROM fx;
SELECT pg_temp.ok(pg_temp.mint(juno, juno_download, 'x', 'pjt_probe_download') = '22023',
                  'a purchase that is not source code has no registry token (22023)') FROM fx;
SELECT pg_temp.ok((SELECT pg_temp.state_of(format(
                       'SELECT catalogue.create_licence_token(%L::uuid, %L, %L::bytea)', juno_ent, 'x', '\x0102'::bytea))
                   FROM fx) IS NOT NULL, 'a hash that is not 32 bytes is refused');
SELECT pg_temp.ok(pg_temp.mint(juno, juno_ent, repeat('a', 81), 'pjt_probe_long') = '22023',
                  'a label over 80 characters is refused (22023)') FROM fx;
SELECT pg_temp.ok(pg_temp.mint(juno, juno_ent, E'bad\x01label', 'pjt_probe_ctrl') = '22023',
                  'a label with a control character is refused (22023)') FROM fx;
SELECT pg_temp.ok(pg_temp.mint(juno, juno_ent, 'again', 'pjt_probe_juno_1') = '23505',
                  'a hash already stored is refused (23505)') FROM fx;

DO $$
DECLARE i int;
BEGIN
    FOR i IN 2..10 LOOP
        PERFORM pg_temp.ok(pg_temp.mint((SELECT juno FROM fx), (SELECT juno_ent FROM fx), 'n' || i, 'pjt_probe_juno_' || i) IS NULL,
                           'live token ' || i || ' of 10');
    END LOOP;
END $$;
SELECT pg_temp.ok(pg_temp.mint(juno, juno_ent, 'eleventh', 'pjt_probe_juno_11') = '54000',
                  'an eleventh live token is refused (54000)') FROM fx;

UPDATE catalogue.entitlements SET status = 'refunded' WHERE id = (SELECT kwame_ent FROM fx);
SELECT pg_temp.ok(pg_temp.mint(kwame, kwame_ent, 'x', 'pjt_probe_kwame_refunded') = '55000',
                  'a refunded purchase mints nothing (55000)') FROM fx;
UPDATE catalogue.entitlements SET status = 'active' WHERE id = (SELECT kwame_ent FROM fx);
SELECT pg_temp.ok(pg_temp.mint(kwame, kwame_ent, 'laptop', 'pjt_probe_kwame_1') IS NULL,
                  'the other buyer mints on their own purchase') FROM fx;
-- #endregion

-- #region 3. Reading
SELECT pg_temp.ok(pg_temp.visible(juno, juno_ent) = 10, 'the holder reads their ten tokens') FROM fx;
SELECT pg_temp.ok(pg_temp.visible(kwame, juno_ent) = 0, 'another buyer reads none of them') FROM fx;
SELECT pg_temp.ok(pg_temp.visible(stranger, kwame_ent) = 0, 'a stranger reads none') FROM fx;
SELECT pg_temp.act(juno) FROM fx;
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.state_of('SELECT token_hash FROM catalogue.licence_tokens') = '42501',
                  'reading the hash column is refused, even to the holder');
RESET ROLE;
-- #endregion

-- #region 4. Resolving
SELECT pg_temp.ok(pg_temp.resolve('pjt_probe_juno_1') ->> 'entitlement_slug' = 'ent-r8oyyy79g3'
                  AND pg_temp.resolve('pjt_probe_juno_1') ->> 'product_slug' = 'prd-uazch28xge'
                  AND (pg_temp.resolve('pjt_probe_juno_1') ->> 'version')::int = 1
                  AND (pg_temp.resolve('pjt_probe_juno_1') ->> 'ready')::boolean
                  AND jsonb_array_length(pg_temp.resolve('pjt_probe_juno_1') -> 'manifest') = 2,
                  'a live token resolves to its purchase, product, ready version 1 and its two files');
SELECT pg_temp.ok((SELECT last_used_at IS NOT NULL FROM catalogue.licence_tokens
                    WHERE token_hash = pg_temp.h('pjt_probe_juno_1')), 'resolving stamps last_used_at');
SELECT pg_temp.ok(pg_temp.resolve('pjt_probe_never_minted') IS NULL, 'an unknown token resolves to nothing');

UPDATE catalogue.entitlements SET status = 'refunded' WHERE id = (SELECT kwame_ent FROM fx);
SELECT pg_temp.ok(pg_temp.resolve('pjt_probe_kwame_1') IS NULL, 'a refunded purchase''s token resolves to nothing');
UPDATE catalogue.entitlements SET status = 'active' WHERE id = (SELECT kwame_ent FROM fx);
SELECT pg_temp.ok(pg_temp.resolve('pjt_probe_kwame_1') IS NOT NULL, 'and again once it is active');
-- #endregion

-- #region 5. Revoking
SELECT pg_temp.ok(pg_temp.revoke(kwame, juno_ent,
                      (SELECT id FROM catalogue.licence_tokens WHERE token_hash = pg_temp.h('pjt_probe_juno_1'))) = 'PB404',
                  'another buyer cannot revoke the holder''s token (PB404)') FROM fx;
SELECT pg_temp.ok(pg_temp.revoke(kwame, kwame_ent,
                      (SELECT id FROM catalogue.licence_tokens WHERE token_hash = pg_temp.h('pjt_probe_juno_1'))) = 'PB404',
                  'nor through their own purchase''s address (PB404)') FROM fx;
SELECT pg_temp.ok(pg_temp.revoke(juno, juno_ent,
                      (SELECT id FROM catalogue.licence_tokens WHERE token_hash = pg_temp.h('pjt_probe_juno_1'))) IS NULL,
                  'the holder revokes their token') FROM fx;
SELECT pg_temp.ok((SELECT revoked_at IS NOT NULL FROM catalogue.licence_tokens
                    WHERE token_hash = pg_temp.h('pjt_probe_juno_1')), 'the row stays, revoked (nothing is deleted)');
SELECT pg_temp.ok(pg_temp.revoke(juno, juno_ent,
                      (SELECT id FROM catalogue.licence_tokens WHERE token_hash = pg_temp.h('pjt_probe_juno_1'))) IS NULL,
                  'revoking again is a no-op') FROM fx;
SELECT pg_temp.ok(pg_temp.resolve('pjt_probe_juno_1') IS NULL,
                  'a revoked token resolves to nothing: the registry''s 404');
SELECT pg_temp.ok(pg_temp.mint(juno, juno_ent, 'replacement', 'pjt_probe_juno_11') IS NULL,
                  'a revoked token frees its place under the cap') FROM fx;
-- #endregion

-- #region 6. A business's purchase
SELECT pg_temp.ok(pg_temp.mint(biz_admin, biz_ent, 'build server', 'pjt_probe_biz_1') IS NULL,
                  'an active member of the holding business mints a token') FROM fx;
SELECT pg_temp.ok(pg_temp.visible(biz_admin, biz_ent) = 1, 'and reads it') FROM fx;
SELECT pg_temp.ok(pg_temp.mint(stranger, biz_ent, 'x', 'pjt_probe_biz_stranger') = 'PB404',
                  'a non-member is refused (PB404)') FROM fx;
SELECT pg_temp.ok(pg_temp.visible(stranger, biz_ent) = 0, 'and reads nothing') FROM fx;
SELECT pg_temp.ok(pg_temp.revoke(biz_admin, biz_ent,
                      (SELECT id FROM catalogue.licence_tokens WHERE token_hash = pg_temp.h('pjt_probe_biz_1'))) IS NULL,
                  'the member revokes it') FROM fx;
SELECT pg_temp.ok(pg_temp.resolve('pjt_probe_biz_1') IS NULL, 'and it resolves to nothing') FROM fx;
-- #endregion

ROLLBACK;
