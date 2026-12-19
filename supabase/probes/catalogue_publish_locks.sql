-- =============================================================================================
-- Probe: what a listing's first publish fixes (Decision #217, work order C13) — save_listing lets a
-- never-published draft change its currency (mirrored onto its blueprint); once `published_at` is set,
-- even back in draft, the currency is fixed. The buyer questions stay editable before and after
-- (Decision #780): an edit to a version nobody answered replaces it in place, a version buyers answered
-- is kept in marketplace.intake_revisions, each quote reads the questions its buyer was asked, and only
-- the listing's manager reads how many answer sets it holds (00001170, 00001175,
-- flows/service-creation.md §1.1).
--
-- Sections 4–8 (Decision #494, MARKETPLACE SC4): only the doors publish. Under the seller's JWT a bare
-- UPDATE or INSERT that publishes, unpublishes, promotes or marks a blueprint published is refused
-- 42501, for listings and member articles alike; a published listing's currency, delivery model, last
-- cover and last Pipeline stage hold against a direct write as they do in the doors, and its questions
-- take no direct write either (MK-57,
-- #494 (a) and (d)); a showcase cannot name another person's file; the door still publishes and tells
-- the owner's followers once per first publish, in one daily group (#494 (C)); a product with no file
-- to deliver does not publish (MK-60, #488 (a)).
--
-- Section 10 (Decision #500, MARKETPLACE SC6 step 3): a team's listing answers to the team's
-- publish_listings, not its creator. A holder creates one; a colleague holding it edits, re-covers,
-- publishes, pauses and copies it (the copy the team's, made by the copier); a plain member reads it and
-- its draft service and is refused every write in words; deleting is the creator while still a holder,
-- or an admin or owner; both freeze hooks ask the same rule (#500 (a)); a team listing binds the team
-- schedule's presets, which stay the schedule's managers' (#500 (e), (c)).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/catalogue_publish_locks.sql
--
-- Every expected refusal is asserted by its SQLSTATE and DETAIL inside its own exception block. A clean
-- run prints only PASS and ok notices. The seller and the follower come from the seed.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- Sale-original checks (MARKETPLACE SC9 phase 2, Decision #658): this probe is not about the
-- whitelist, so every library file counts as checked for its bytes, the seeded ones now and any the
-- probe writes as it writes them (sale_original_checks.sql tests the check itself).
INSERT INTO catalogue.sale_original_checks (file_id, content_hash, admitted, policy)
SELECT id, COALESCE(content_hash, ''), true, 'probe' FROM files.items
ON CONFLICT DO NOTHING;
CREATE FUNCTION pg_temp.admit_sale_original() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO catalogue.sale_original_checks (file_id, content_hash, admitted, policy)
    VALUES (NEW.id, COALESCE(NEW.content_hash, ''), true, 'probe')
    ON CONFLICT DO NOTHING;
    RETURN NEW;
END $$;
CREATE TRIGGER zz_probe_admit_sale_original AFTER INSERT OR UPDATE OF content_hash ON files.items
    FOR EACH ROW EXECUTE FUNCTION pg_temp.admit_sale_original();

-- The public-copy doors are the service role's since T&S SN4 (#621 (C)): these shims call each for
-- auth.uid(), as the write service does, so the checks below run unchanged.
CREATE FUNCTION pg_temp.create_listing(p_kind text, p_title text, p_delivery_model text DEFAULT NULL, p_team uuid DEFAULT NULL, p_currency text DEFAULT NULL, p_create_category text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $shim$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out jsonb;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := catalogue.create_listing(auth.uid(), p_kind, p_title, p_delivery_model, p_team, p_currency, p_create_category);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
END $shim$;
GRANT EXECUTE ON FUNCTION pg_temp.create_listing(text, text, text, uuid, text, text) TO PUBLIC;
CREATE FUNCTION pg_temp.save_listing(p_listing uuid, p_patch jsonb) RETURNS jsonb LANGUAGE plpgsql AS $shim$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out jsonb;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := catalogue.save_listing(auth.uid(), p_listing, p_patch);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
END $shim$;
GRANT EXECUTE ON FUNCTION pg_temp.save_listing(uuid, jsonb) TO PUBLIC;

-- The pg_temp helpers run as authenticated, and 00002500 gives a new function no PUBLIC EXECUTE; this
-- hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

-- Act as a signed-in person: the role and the claims PostgREST would set.
CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', p_uid::text, true),
           pg_catalog.set_config('request.jwt.claims',
               pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- The SQLSTATE and DETAIL a statement raises ('22023 currency'), or NULL when it runs. The deferred
-- showcase checks are made to fire before the answer, as a commit would fire them; a refusal rolls the
-- statement back with it.
CREATE FUNCTION pg_temp.state_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_detail text;
BEGIN
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    RETURN pg_catalog.btrim(SQLSTATE || ' ' || COALESCE(v_detail, ''));
END $$;

-- A finished file in the person's library, as the upload pipeline leaves one.
CREATE FUNCTION pg_temp.library_file(p_owner uuid, p_name text, p_mime text) RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO files.items (owner_user_id, bucket_id, storage_path, display_name, original_name,
                             mime_type, size_bytes, status, owner_type, source)
    VALUES (p_owner, 'personal', 'users/' || p_owner || '/library/probe-sc4/' || p_name, p_name, p_name,
            p_mime, 1000, 'uploaded', 'user', 'supabase')
    RETURNING id;
$$;

-- A One-Off the door would publish: a title, a price and a cover; two buyer questions.
CREATE FUNCTION pg_temp.ready_service(p_title text, p_model text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_listing uuid := (pg_temp.create_listing('service', p_title, p_model, NULL, 'USD') ->> 'listing_id')::uuid;
BEGIN
    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('amount_cents', 5000, 'intake', jsonb_build_array(
        jsonb_build_object('id', 'q1', 'kind', 'text', 'label', 'Deadline?', 'required', true,
            'options', '[]'::jsonb, 'multiple', false, 'slider', false),
        jsonb_build_object('id', 'q2', 'kind', 'text', 'label', 'Style?', 'required', false,
            'options', '[]'::jsonb, 'multiple', false, 'slider', false))));
    IF p_model = 'pipeline' THEN
        PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('stage_template', jsonb_build_array(
            jsonb_build_object('name', 'Discovery', 'priceCents', 5000))));
    END IF;
    PERFORM catalogue.apply_listing_media(v_listing, jsonb_build_array(jsonb_build_object(
        'position', 1, 'file_id', current_setting('probe.cover'), 'kind', 'image')));
    RETURN v_listing;
END $$;

-- The follower's notices of a listing going live, read past their RLS (the probe acts as the seller).
CREATE FUNCTION pg_temp.published_notices() RETURNS TABLE (n bigint, events integer, url text)
LANGUAGE sql SECURITY DEFINER AS $$
    SELECT pg_catalog.count(*), pg_catalog.max(nt.group_count), pg_catalog.max(nt.action_url)
      FROM comms.notifications nt
     WHERE nt.user_id = current_setting('probe.follower')::uuid AND nt.type = 'catalogue.listing_published';
$$;
-- #endregion

-- #region 0. Fixture (as postgres) — an adult seller who owns a personal listing
DO $$
DECLARE
    v_seller uuid;
BEGIN
    SELECT l.owner_user_id INTO v_seller
      FROM catalogue.listings l
     WHERE l.owner_team_id IS NULL AND l.kind = 'service' AND NOT org.fn_is_minor(l.owner_user_id)
     ORDER BY l.id LIMIT 1;
    IF v_seller IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no adult seller with a personal service'; END IF;
    PERFORM set_config('probe.seller', v_seller::text, true);
    RAISE NOTICE 'fixture seller=%', v_seller;
END $$;
-- #endregion

-- #region 1. A never-published draft changes its currency and reshapes its questions
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.seller'), 'role', 'authenticated')::text, true);

DO $$
DECLARE
    v_listing uuid;
    v_currency text;
    v_intake jsonb;
BEGIN
    v_listing := (pg_temp.create_listing('service', 'Probe locks', 'one_off', NULL, 'USD') ->> 'listing_id')::uuid;
    PERFORM set_config('probe.listing', v_listing::text, true);

    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('currency', 'jpy', 'amount_cents', 5000));
    SELECT b.currency INTO v_currency FROM marketplace.service_blueprints b
      JOIN catalogue.listings l ON l.service_blueprint_id = b.id WHERE l.id = v_listing;
    IF (SELECT currency FROM catalogue.listings WHERE id = v_listing) <> 'JPY' OR v_currency <> 'JPY' THEN
        RAISE EXCEPTION 'FAIL draft currency change: listing=% blueprint=%',
            (SELECT currency FROM catalogue.listings WHERE id = v_listing), v_currency;
    END IF;

    BEGIN
        PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('currency', 'EURO'));
        RAISE EXCEPTION 'FAIL a four-letter currency accepted';
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE <> '22023' THEN RAISE EXCEPTION 'FAIL bad currency: % %', SQLSTATE, SQLERRM; END IF;
    END;

    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('intake', jsonb_build_array(
        jsonb_build_object('id', 'q1', 'kind', 'text', 'label', 'Deadline?', 'required', true,
            'options', '[]'::jsonb, 'multiple', false, 'slider', false),
        jsonb_build_object('id', 'q2', 'kind', 'radio', 'label', 'Style', 'required', false,
            'options', jsonb_build_array(jsonb_build_object('value', 'flat', 'label', 'Flat')),
            'multiple', false, 'slider', false))));
    SELECT b.intake_fields INTO v_intake FROM marketplace.service_blueprints b
      JOIN catalogue.listings l ON l.service_blueprint_id = b.id WHERE l.id = v_listing;
    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('intake',
        jsonb_build_array(v_intake -> 1, v_intake -> 0)));
    IF (SELECT b.intake_fields -> 0 ->> 'id' FROM marketplace.service_blueprints b
          JOIN catalogue.listings l ON l.service_blueprint_id = b.id WHERE l.id = v_listing) <> 'q2' THEN
        RAISE EXCEPTION 'FAIL a never-published draft could not reorder its questions';
    END IF;

    BEGIN
        PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('intake', jsonb_build_object('id', 'q1')));
        RAISE EXCEPTION 'FAIL questions that are not a list accepted';
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE <> '22023' THEN RAISE EXCEPTION 'FAIL non-list intake: % %', SQLSTATE, SQLERRM; END IF;
    END;
    RAISE NOTICE 'PASS a never-published draft changes its currency (mirrored) and reorders its questions';
END $$;
RESET ROLE;
-- #endregion

-- #region 2. First publish, then back to draft — published_at is what the locks read
DO $$
BEGIN
    UPDATE catalogue.listings SET published_at = now() - interval '1 day'
     WHERE id = current_setting('probe.listing')::uuid;
END $$;
-- #endregion

-- #region 3. After a first publish: the currency is fixed, the questions stay editable (#780)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.seller'), 'role', 'authenticated')::text, true);

DO $$
DECLARE
    v_listing uuid := current_setting('probe.listing')::uuid;
    v_intake jsonb;
    v_detail text;
BEGIN
    IF (SELECT status FROM catalogue.listings WHERE id = v_listing) <> 'draft' THEN
        RAISE EXCEPTION 'FAIL fixture: the probe listing should still be a draft';
    END IF;

    BEGIN
        PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('currency', 'EUR'));
        RAISE EXCEPTION 'FAIL a published listing changed its currency';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
        IF SQLSTATE <> '22023' OR v_detail <> 'currency' THEN
            RAISE EXCEPTION 'FAIL fixed currency: % % (%)', SQLSTATE, SQLERRM, v_detail;
        END IF;
    END;
    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('currency', 'JPY', 'amount_cents', 6000));
    RAISE NOTICE 'PASS once published the currency is refused (22023 currency) unless it is unchanged';

    SELECT b.intake_fields INTO v_intake FROM marketplace.service_blueprints b
      JOIN catalogue.listings l ON l.service_blueprint_id = b.id WHERE l.id = v_listing;

    -- reordered · one added · one removed · a kind changed · an id renamed: all save (Decision #780)
    FOR v_detail IN SELECT unnest(ARRAY['reorder', 'add', 'remove', 'kind', 'rename']) LOOP
        BEGIN
            PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('intake', CASE v_detail
                WHEN 'reorder' THEN jsonb_build_array(v_intake -> 1, v_intake -> 0)
                WHEN 'add' THEN v_intake || jsonb_build_array(jsonb_build_object('id', 'q3', 'kind', 'text', 'label', 'More?'))
                WHEN 'remove' THEN jsonb_build_array(v_intake -> 0)
                WHEN 'kind' THEN jsonb_set(v_intake, '{0,kind}', '"textarea"')
                ELSE jsonb_set(v_intake, '{0,id}', '"q9"')
            END));
        EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'FAIL a published listing refused a question %: % %', v_detail, SQLSTATE, SQLERRM;
        END;
    END LOOP;

    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('intake',
        jsonb_set(jsonb_set(v_intake, '{0,label}', '"What is the deadline?"'),
                  '{1,options}', jsonb_build_array(
                      jsonb_build_object('value', 'flat', 'label', 'Flat colour'),
                      jsonb_build_object('value', 'line', 'label', 'Line art')))));
    IF (SELECT jsonb_array_length(b.intake_fields -> 1 -> 'options') FROM marketplace.service_blueprints b
          JOIN catalogue.listings l ON l.service_blueprint_id = b.id WHERE l.id = v_listing) <> 2 THEN
        RAISE EXCEPTION 'FAIL rewording and a new option were not saved';
    END IF;
    RAISE NOTICE 'PASS once published the questions stay editable: reorder, add, remove, kind and id changes save (#780)';
END $$;
RESET ROLE;

-- Nobody answered those versions, so every edit replaced the last in place.
SELECT pg_temp.ok(NOT EXISTS (
    SELECT 1 FROM marketplace.intake_revisions r
      JOIN catalogue.listings l ON l.service_blueprint_id = r.blueprint_id
     WHERE l.id = current_setting('probe.listing')::uuid),
    '3 an edit to questions nobody answered keeps no history (#780)');
-- #endregion

-- #region 3b. Answered versions are kept, and each answer reads the questions it was given (#780)
-- Two buyers ask for a quote at different moments; the seller edits between them and after.
DO $$
DECLARE
    v_listing uuid := current_setting('probe.listing')::uuid;
    v_blueprint uuid := (SELECT service_blueprint_id FROM catalogue.listings WHERE id = v_listing);
    v_seller uuid := current_setting('probe.seller')::uuid;
    v_first uuid;
    v_second uuid;
BEGIN
    SELECT u.user_id INTO v_first FROM org.users_public u
     WHERE u.user_id <> v_seller AND NOT org.fn_is_minor(u.user_id) ORDER BY u.user_id LIMIT 1;
    SELECT u.user_id INTO v_second FROM org.users_public u
     WHERE u.user_id NOT IN (v_seller, v_first) AND NOT org.fn_is_minor(u.user_id) ORDER BY u.user_id LIMIT 1;
    PERFORM pg_temp.ok(v_second IS NOT NULL, '3b fixture: two adult buyers who are not the seller');
    PERFORM set_config('probe.blueprint', v_blueprint::text, true);
    PERFORM set_config('probe.buyer1', v_first::text, true);
    PERFORM set_config('probe.buyer2', v_second::text, true);
    PERFORM set_config('probe.asked1', (SELECT intake_fields::text FROM marketplace.service_blueprints WHERE id = v_blueprint), true);
    -- Answered at the transaction's start (created_at defaults to now()).
    INSERT INTO marketplace.quote_requests (blueprint_id, host_user_id, requester_user_id, scope, answers)
    VALUES (v_blueprint, v_seller, v_first, 'Probe brief one', '{"q1": "Friday"}'::jsonb);
    PERFORM pg_temp.ok(marketplace.fn_intake_answer_count(v_blueprint) = 1,
        '3b the first answer set is counted');
END $$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.seller')::uuid);
DO $$
DECLARE
    v_listing uuid := current_setting('probe.listing')::uuid;
    v_asked jsonb := current_setting('probe.asked1')::jsonb;
BEGIN
    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('intake',
        jsonb_set(v_asked, '{0,label}', '"When do you need it?"')));
    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('intake',
        jsonb_set(v_asked, '{0,label}', '"When do you need it by?"')));
    PERFORM pg_temp.ok(catalogue.get_listing_intake_answers(v_listing) = 1,
        '3b the seller reads how many answer sets their questions hold');
END $$;
RESET ROLE;

DO $$
DECLARE
    v_blueprint uuid := current_setting('probe.blueprint')::uuid;
    v_asked jsonb := current_setting('probe.asked1')::jsonb;
    v_live jsonb := (SELECT intake_fields FROM marketplace.service_blueprints WHERE id = v_blueprint);
BEGIN
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM marketplace.intake_revisions WHERE blueprint_id = v_blueprint) = 1,
        '3b the answered version is kept once; the unanswered one after it was replaced in place');
    PERFORM pg_temp.ok((SELECT fields FROM marketplace.intake_revisions WHERE blueprint_id = v_blueprint) = v_asked,
        '3b and what is kept is the version the buyer answered');
    PERFORM pg_temp.ok(marketplace.fn_intake_fields_at(v_blueprint, now()) = v_asked,
        '3b an answer given before the edit reads the questions it was given');
    PERFORM pg_temp.ok(marketplace.fn_intake_fields_at(v_blueprint, clock_timestamp()) = v_live,
        '3b an answer given since reads the live questions');
    PERFORM set_config('probe.asked2', v_live::text, true);
    INSERT INTO marketplace.quote_requests (blueprint_id, host_user_id, requester_user_id, scope, answers, created_at)
    VALUES (v_blueprint, current_setting('probe.seller')::uuid, current_setting('probe.buyer2')::uuid,
            'Probe brief two', '{"q1": "Monday"}'::jsonb, clock_timestamp());
END $$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.seller')::uuid);
DO $$
DECLARE
    v_listing uuid := current_setting('probe.listing')::uuid;
BEGIN
    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('intake',
        jsonb_set(current_setting('probe.asked2')::jsonb, '{0,label}', '"Your deadline"')));
    PERFORM pg_temp.ok(catalogue.get_listing_intake_answers(v_listing) = 2,
        '3b both answer sets are counted');
    PERFORM pg_temp.ok(
        (SELECT q -> 'intake_fields' FROM jsonb_array_elements(
            marketplace.get_quotes_with(current_setting('probe.buyer1')::uuid)) q
          WHERE q ->> 'blueprint_id' = current_setting('probe.blueprint')) = current_setting('probe.asked1')::jsonb,
        '3b the host reads the first buyer''s quote against the questions that buyer was asked');
    PERFORM pg_temp.ok(
        (SELECT q -> 'intake_fields' FROM jsonb_array_elements(
            marketplace.get_quotes_with(current_setting('probe.buyer2')::uuid)) q
          WHERE q ->> 'blueprint_id' = current_setting('probe.blueprint')) = current_setting('probe.asked2')::jsonb,
        '3b and the second buyer''s against the version live when they asked');
END $$;
SELECT pg_temp.act(current_setting('probe.buyer1')::uuid);
SELECT pg_temp.ok(catalogue.get_listing_intake_answers(current_setting('probe.listing')::uuid) IS NULL,
    '3b a buyer cannot read the listing''s answer count');
RESET ROLE;

SELECT pg_temp.ok((SELECT pg_catalog.count(*) FROM marketplace.intake_revisions
                    WHERE blueprint_id = current_setting('probe.blueprint')::uuid) = 2,
    '3b a version answered after the last kept one is kept too');
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'marketplace.intake_revisions', 'SELECT')
                  AND NOT has_function_privilege('authenticated', 'marketplace.fn_intake_fields_at(uuid, timestamptz)', 'EXECUTE'),
    '3b no client reads the history or its helper');
-- #endregion

-- #region 4. SC4 fixtures (as postgres) — the seller's cover and file, a stranger's image, one follower
DO $$
DECLARE
    v_seller uuid := current_setting('probe.seller')::uuid;
    v_follower uuid;
BEGIN
    SELECT u.user_id INTO v_follower FROM org.users_public u
     WHERE u.user_id <> v_seller AND NOT org.fn_is_minor(u.user_id)
     ORDER BY u.user_id LIMIT 1;
    PERFORM pg_temp.ok(v_follower IS NOT NULL, '4 fixture: an adult who is not the seller');
    INSERT INTO org.profile_follows (follower_user_id, target_entity_type, target_entity_id)
    VALUES (v_follower, 'user', v_seller) ON CONFLICT DO NOTHING;
    DELETE FROM comms.notifications WHERE user_id IN (v_follower, v_seller) AND type = 'catalogue.listing_published';
    PERFORM set_config('probe.follower', v_follower::text, true);
    PERFORM set_config('probe.cover', pg_temp.library_file(v_seller, 'probe-cover.png', 'image/png')::text, true);
    PERFORM set_config('probe.cover2', pg_temp.library_file(v_seller, 'probe-cover-2.png', 'image/png')::text, true);
    PERFORM set_config('probe.zip', pg_temp.library_file(v_seller, 'probe-bundle.zip', 'application/zip')::text, true);
    PERFORM set_config('probe.stranger_file', pg_temp.library_file(v_follower, 'probe-theirs.png', 'image/png')::text, true);
END $$;
-- #endregion

-- #region 5. A direct write cannot publish, unpublish, promote or mark a blueprint live (#494 (A) 1–2, (f))
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.seller')::uuid);

DO $$
DECLARE
    v_seller uuid := current_setting('probe.seller')::uuid;
    v_draft uuid := (pg_temp.create_listing('service', 'Probe bare draft', 'one_off', NULL, 'USD') ->> 'listing_id')::uuid;
    v_live uuid := pg_temp.ready_service('Probe live one-off', 'one_off');
    v_product uuid;
    v_article uuid;
    v_blueprint uuid := (SELECT service_blueprint_id FROM catalogue.listings WHERE id = v_draft);
BEGIN
    PERFORM set_config('probe.live', v_live::text, true);
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.listings SET status = ''published'', published_at = now() WHERE id = %L', v_draft)) = '42501',
        '5 a bare UPDATE does not publish a draft with no cover or price (42501)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.listings SET status = ''published'' WHERE id = %L', v_draft)) = '42501',
        '5 nor does a bare UPDATE of status alone');

    -- A fixture written as the probe itself: no client role inserts a product since T&S SN4.
    PERFORM set_config('role', 'none', true);
    INSERT INTO catalogue.products (owner_user_id, title, price_cents, currency)
    VALUES (v_seller, 'Probe inserted product', 0, 'USD') RETURNING id INTO v_product;
    PERFORM set_config('role', 'authenticated', true);
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'INSERT INTO catalogue.listings (owner_user_id, kind, status, product_id, title, currency, published_at)
         VALUES (%L, ''product'', ''published'', %L, ''Probe inserted'', ''USD'', now())', v_seller, v_product)) = '42501',
        '5 an INSERT published from its first byte is refused (42501)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'INSERT INTO catalogue.listings (owner_user_id, kind, status, product_id, title, currency)
         VALUES (%L, ''product'', ''paused'', %L, ''Probe inserted'', ''USD'')', v_seller, v_product)) = '42501',
        '5 an INSERT starts as a draft');

    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE marketplace.service_blueprints SET is_published = true WHERE id = %L', v_blueprint)) = '42501',
        '5 a blueprint is not marked published directly (42501)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.listings SET promoted = true WHERE id = %L', v_draft)) = '42501',
        '5 a seller does not set their own promoted flag (42501, #494 (f))');

    PERFORM catalogue.set_listing_status(v_live, 'published');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.listings SET status = ''draft'', published_at = NULL WHERE id = %L', v_live)) = '42501',
        '5 clearing published_at to reopen #217''s locks is refused (42501)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.listings SET published_at = now() - interval ''1 year'' WHERE id = %L', v_live)) = '42501',
        '5 published_at is the door''s to stamp');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.listings SET title = ''Probe live one-off, renamed'' WHERE id = %L', v_live)) = '42501',
        '5 the copy is the catalogue door''s: a direct title write holds no grant (T&S SN4)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT pg_temp.save_listing(%L, jsonb_build_object(''title'', ''Probe live one-off, renamed''))', v_live))
        IS NULL, '5 while the door still saves it');

    PERFORM set_config('role', 'none', true);
    INSERT INTO catalogue.articles (owner_user_id, title) VALUES (v_seller, 'Probe article') RETURNING id INTO v_article;
    PERFORM set_config('role', 'authenticated', true);
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.articles SET status = ''published'', published_at = now() WHERE id = %L', v_article)) = '42501',
        '5 a member article is not published by a bare UPDATE (42501, #494 (e))');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'INSERT INTO catalogue.articles (owner_user_id, title, status, published_at)
         VALUES (%L, ''Probe live article'', ''published'', now())', v_seller)) = '42501',
        '5 nor by an INSERT');

    PERFORM pg_temp.ok((SELECT status = 'published' AND published_at IS NOT NULL FROM catalogue.listings WHERE id = v_live)
        AND (SELECT b.is_published FROM marketplace.service_blueprints b JOIN catalogue.listings l
              ON l.service_blueprint_id = b.id WHERE l.id = v_live),
        '5 the door still publishes, and its blueprint follows');
END $$;
-- #endregion

-- #region 6. A published listing's locks hold (MK-57, #494 (A) 3–4): a direct write holds no grant
-- since T&S SN4 (#621 (C)), and through the catalogue door the locks still apply (its client-write marker)
DO $$
DECLARE
    v_live uuid := current_setting('probe.live')::uuid;
    v_blueprint uuid := (SELECT service_blueprint_id FROM catalogue.listings WHERE id = v_live);
    v_product uuid;
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT pg_temp.save_listing(%L, jsonb_build_object(''currency'', ''EUR''))', v_live)) = '22023 currency',
        '6 a published listing keeps its currency through the door (22023 currency)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE catalogue.listings SET currency = ''EUR'' WHERE id = %L', v_live)) = '42501',
        '6 and a direct write of it holds no grant (42501)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE marketplace.service_blueprints SET currency = ''EUR'' WHERE id = %L', v_blueprint)) = '42501',
        '6 nor of its blueprint''s');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE marketplace.service_blueprints SET intake_fields = jsonb_build_array(intake_fields -> 1, intake_fields -> 0)
          WHERE id = %L', v_blueprint)) = '42501',
        '6 nor of its questions (42501)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT pg_temp.save_listing(%L, jsonb_build_object(''delivery_model'', ''pipeline''))', v_live))
        = '22023 delivery_model',
        '6 a live listing keeps its delivery model through the door (22023 delivery_model)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE marketplace.service_blueprints SET delivery_model = ''pipeline'' WHERE id = %L', v_blueprint))
        = '42501',
        '6 and a direct write of it holds no grant (42501)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'INSERT INTO catalogue.listing_media (listing_id, file_id, kind, position) VALUES (%L, %L, ''image'', 2)',
        v_live, current_setting('probe.stranger_file'))) = '42501',
        '6 a showcase cannot name another person''s file (42501)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'INSERT INTO catalogue.listing_media (listing_id, file_id, kind, position) VALUES (%L, %L, ''image'', 2)',
        v_live, current_setting('probe.cover2'))) IS NULL,
        '6 while the seller''s own file still goes in directly');

    v_product := (SELECT product_id FROM catalogue.listings
                   WHERE owner_user_id = current_setting('probe.seller')::uuid AND kind = 'product'
                     AND published_at IS NOT NULL ORDER BY id LIMIT 1);
    IF v_product IS NOT NULL THEN
        PERFORM pg_temp.ok(pg_temp.state_of(format(
            'UPDATE catalogue.products SET currency = CASE WHEN currency = ''EUR'' THEN ''USD'' ELSE ''EUR'' END
              WHERE id = %L', v_product)) = '42501',
            '6 a product holds no client write grant (42501)');
    END IF;
END $$;
-- #endregion

-- #region 7. A published listing keeps its cover and, for a Pipeline, a stage (#494 (d))
DO $$
DECLARE
    v_live uuid := current_setting('probe.live')::uuid;
    v_pipeline uuid := pg_temp.ready_service('Probe live pipeline', 'pipeline');
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT catalogue.apply_listing_media(%L, ''[]''::jsonb)', v_live)) = 'PG422 a cover image',
        '7 the showcase door refuses a published listing''s last cover (PG422)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'DELETE FROM catalogue.listing_media WHERE listing_id = %L AND position = 1', v_live)) = 'PG422 a cover image',
        '7 so does a direct DELETE');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT catalogue.apply_listing_media(%L, jsonb_build_array(jsonb_build_object(
             ''position'', 1, ''file_id'', %L, ''kind'', ''image'')))', v_live, current_setting('probe.cover2'))) IS NULL,
        '7 a cover is still replaced');

    PERFORM catalogue.set_listing_status(v_pipeline, 'published');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT pg_temp.save_listing(%L, jsonb_build_object(''stage_template'', ''[]''::jsonb))', v_pipeline))
        = 'PG422 at least one stage',
        '7 the editor refuses a published Pipeline''s last stage (PG422)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'UPDATE marketplace.service_blueprints b SET stage_template = ''[]''::jsonb
           FROM catalogue.listings l WHERE l.id = %L AND b.id = l.service_blueprint_id', v_pipeline))
        = '42501',
        '7 and a direct UPDATE holds no grant (42501, T&S SN4)');

    PERFORM catalogue.set_listing_status(v_pipeline, 'paused');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT pg_temp.save_listing(%L, jsonb_build_object(''stage_template'', ''[]''::jsonb))', v_pipeline)) IS NULL,
        '7 a paused one may lose them; the gate asks again at the next publish');
END $$;
-- #endregion

-- #region 8. The door tells the followers once per first publish, in one daily group (#494 (b), (C))
DO $$
DECLARE
    v_live uuid := current_setting('probe.live')::uuid;
    v_slug text := (SELECT b.slug FROM marketplace.service_blueprints b JOIN catalogue.listings l
                     ON l.service_blueprint_id = b.id WHERE l.id = v_live);
    v_a uuid := pg_temp.ready_service('Probe batch A', 'one_off');
    v_b uuid := pg_temp.ready_service('Probe batch B', 'one_off');
    v_n record;
    v_out jsonb[];
BEGIN
    SELECT * INTO v_n FROM pg_temp.published_notices();
    PERFORM pg_temp.ok(v_n.n = 1 AND v_n.events = 2 AND v_n.url LIKE '/view/svc-%',
        format('8 two first publishes (section 5''s One-Off, section 7''s Pipeline) read as one notice of 2 (%s)', v_n));
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM comms.notifications
                                    WHERE user_id = current_setting('probe.seller')::uuid
                                      AND type = 'catalogue.listing_published'),
        '8 the seller is not told of their own publish');

    PERFORM catalogue.set_listing_status(v_live, 'paused');
    PERFORM catalogue.set_listing_status(v_live, 'published');
    PERFORM catalogue.set_listing_status(v_live, 'draft');
    PERFORM catalogue.set_listing_status(v_live, 'published');
    SELECT * INTO v_n FROM pg_temp.published_notices();
    PERFORM pg_temp.ok(v_n.events = 2, '8 a resume or a re-publish from draft tells no one');

    v_out := catalogue.set_listings_status(ARRAY[v_a, v_b], 'published');
    PERFORM pg_temp.ok((v_out[1] ->> 'ok')::boolean AND (v_out[2] ->> 'ok')::boolean, '8 the batch publishes both');
    SELECT * INTO v_n FROM pg_temp.published_notices();
    PERFORM pg_temp.ok(v_n.n = 1 AND v_n.events = 4,
        format('8 a batch adds one event per listing to the day''s notice (%s)', v_n));
    PERFORM pg_temp.ok(v_n.url = '/view/' || (SELECT b.slug FROM marketplace.service_blueprints b
                                               JOIN catalogue.listings l ON l.service_blueprint_id = b.id
                                              WHERE l.id = v_b),
        '8 the notice links to the newest listing''s public page');
    PERFORM pg_temp.ok(v_slug IS NOT NULL, '8 fixture: the live listing has a public slug');
END $$;
-- #endregion

-- #region 9. A product with no file to deliver does not publish (MK-60, #488 (a))
DO $$
DECLARE
    v_listing uuid := (pg_temp.create_listing('product', 'Probe empty product', NULL, NULL, 'USD') ->> 'listing_id')::uuid;
    v_state text;
BEGIN
    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('amount_cents', 900, 'file_manifest',
        jsonb_build_array(jsonb_build_object('name', 'Notes', 'label', 'Notes', 'extension', '.txt', 'bytes', 1))));
    PERFORM catalogue.apply_listing_media(v_listing, jsonb_build_array(jsonb_build_object(
        'position', 1, 'file_id', current_setting('probe.cover'), 'kind', 'image')));
    v_state := pg_temp.state_of(format('SELECT catalogue.set_listing_status(%L, ''published'')', v_listing));
    PERFORM pg_temp.ok(v_state = 'PG422 a file to deliver',
        format('9 a product whose files name no library file is refused (PG422 a file to deliver; got %s)', v_state));

    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('file_manifest', jsonb_build_array(jsonb_build_object(
        'name', 'Bundle.zip', 'label', 'Bundle', 'extension', '.zip', 'bytes', 1, 'fileId', current_setting('probe.zip')))));
    PERFORM pg_temp.ok((catalogue.set_listing_status(v_listing, 'published') -> 'version' ->> 'version')::integer = 1,
        '9 with a library file attached it publishes and freezes version 1');
END $$;
RESET ROLE;
-- #endregion

-- #region 10. A team's listing answers to the team's publish_listings, not its creator (SC6, #500)
-- Decision #500 (A), A tightened: any active publish_listings holder edits, publishes, pauses and
-- duplicates any team listing, and creating one for the team needs it too; deleting is the creator while
-- still a holder, or a member at the admin or owner rank; the doors' freeze hooks follow (#500 (a)); a
-- team listing's presets are the team schedule's (#500 (e), (c)). Each refusal says why.
CREATE FUNCTION pg_temp.duplicate_listing(p_listing uuid) RETURNS jsonb LANGUAGE plpgsql AS $shim$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out jsonb;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := catalogue.duplicate_listing(auth.uid(), p_listing);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
END $shim$;
GRANT EXECUTE ON FUNCTION pg_temp.duplicate_listing(uuid) TO PUBLIC;

-- The message a statement raises, or NULL when it runs.
CREATE FUNCTION pg_temp.message_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLERRM;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.message_of(text) TO PUBLIC;

-- A listing's own columns, read past RLS.
CREATE FUNCTION pg_temp.listing_row(p_id uuid) RETURNS catalogue.listings LANGUAGE sql SECURITY DEFINER AS $$
    SELECT * FROM catalogue.listings WHERE id = p_id;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.listing_row(uuid) TO PUBLIC;

-- Whether a member holds bind_seat on a team (the schedule's gate, org.is_team_lead), read past grants.
CREATE FUNCTION pg_temp.binds_seat(p_team uuid, p_user uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
    SELECT 'bind_seat'::org.workspace_capability = ANY (org.fn_member_capabilities('team', p_team, p_user));
$$;
GRANT EXECUTE ON FUNCTION pg_temp.binds_seat(uuid, uuid) TO PUBLIC;

-- A blueprint's preset binding, read past RLS.
CREATE FUNCTION pg_temp.bound_preset(p_listing uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
    SELECT b.availability_preset_id FROM marketplace.service_blueprints b
      JOIN catalogue.listings l ON l.service_blueprint_id = b.id WHERE l.id = p_listing;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.bound_preset(uuid) TO PUBLIC;

RESET ROLE;
DO $$
DECLARE
    v_team uuid;
    v_owner uuid;
    v_holder uuid;
    v_member uuid;
    v_schedule uuid;
BEGIN
    -- A team with an owner, a lead (below the admin rank, so the delete rule shows), and a plain member: all adults and
    -- freelancers, so each can make a service.
    SELECT t.id INTO v_team
      FROM org.teams t
     WHERE EXISTS (SELECT 1 FROM org.team_members m JOIN org.freelancer_profiles fp ON fp.user_id = m.user_id
                    WHERE m.team_id = t.id AND m.status = 'active' AND m.role = 'owner' AND NOT org.fn_is_minor(m.user_id))
       AND EXISTS (SELECT 1 FROM org.team_members m JOIN org.freelancer_profiles fp ON fp.user_id = m.user_id
                    WHERE m.team_id = t.id AND m.status = 'active' AND m.role = 'lead' AND NOT org.fn_is_minor(m.user_id))
       AND EXISTS (SELECT 1 FROM org.team_members m JOIN org.freelancer_profiles fp ON fp.user_id = m.user_id
                    WHERE m.team_id = t.id AND m.status = 'active' AND m.role = 'member' AND NOT org.fn_is_minor(m.user_id))
       AND EXISTS (SELECT 1 FROM scheduling.schedules s WHERE s.owner_type = 'team' AND s.owner_id = t.id)
     ORDER BY t.id LIMIT 1;
    IF v_team IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 10 fixture: no team with an owner, a lead and a member'; END IF;
    SELECT m.user_id INTO v_owner FROM org.team_members m WHERE m.team_id = v_team AND m.status = 'active' AND m.role = 'owner';
    SELECT m.user_id INTO v_holder FROM org.team_members m WHERE m.team_id = v_team AND m.status = 'active'
       AND m.role = 'lead' AND NOT org.fn_is_minor(m.user_id) ORDER BY org.fn_preset_rank(m.role), m.user_id LIMIT 1;
    SELECT m.user_id INTO v_member FROM org.team_members m JOIN org.freelancer_profiles fp ON fp.user_id = m.user_id
     WHERE m.team_id = v_team AND m.status = 'active' AND m.role = 'member' AND NOT org.fn_is_minor(m.user_id) ORDER BY m.user_id LIMIT 1;
    SELECT s.id INTO v_schedule FROM scheduling.schedules s WHERE s.owner_type = 'team' AND s.owner_id = v_team;
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.team_owner', v_owner::text, true);
    PERFORM set_config('probe.team_holder', v_holder::text, true);
    PERFORM set_config('probe.team_member', v_member::text, true);
    PERFORM set_config('probe.team_schedule', v_schedule::text, true);
    PERFORM set_config('probe.holder_cover', pg_temp.library_file(v_holder, 'holder-cover.png', 'image/png')::text, true);
    PERFORM set_config('probe.owner_cover', pg_temp.library_file(v_owner, 'owner-cover.png', 'image/png')::text, true);
    RAISE NOTICE 'fixture team=% owner=% holder=% member=%', v_team, v_owner, v_holder, v_member;
END $$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.team_member')::uuid);
DO $$
DECLARE
    v_msg text;
BEGIN
    v_msg := pg_temp.message_of(format('SELECT pg_temp.create_listing(''service'', ''Probe member listing'', ''one_off'', %L, ''USD'')',
        current_setting('probe.team')));
    PERFORM pg_temp.ok(v_msg LIKE '%can publish listings%',
        format('10 a member without publish_listings cannot list for the team, and is told why (%s)', v_msg));
END $$;

-- The holder (a lead, not the owner) creates a team One-Off and puts it together.
SELECT pg_temp.act(current_setting('probe.team_holder')::uuid);
DO $$
DECLARE
    v_listing uuid;
BEGIN
    v_listing := (pg_temp.create_listing('service', 'Probe team one-off', 'one_off', current_setting('probe.team')::uuid, 'USD')
                  ->> 'listing_id')::uuid;
    PERFORM set_config('probe.team_listing', v_listing::text, true);
    PERFORM pg_temp.save_listing(v_listing, jsonb_build_object('amount_cents', 7000));
    PERFORM catalogue.apply_listing_media(v_listing, jsonb_build_array(jsonb_build_object(
        'position', 1, 'file_id', current_setting('probe.holder_cover'), 'kind', 'image')));
    PERFORM set_config('probe.team_listing_2', (pg_temp.create_listing('service', 'Probe holder''s second', 'one_off',
        current_setting('probe.team')::uuid, 'USD') ->> 'listing_id'), true);
    PERFORM pg_temp.ok((pg_temp.listing_row(v_listing)).owner_user_id = auth.uid(),
        '10 a publish_listings holder creates a team listing, as its creator');
END $$;

-- The owner, a holder who did not create it, edits, re-covers, publishes, pauses and copies it.
SELECT pg_temp.act(current_setting('probe.team_owner')::uuid);
DO $$
DECLARE
    v_listing uuid := current_setting('probe.team_listing')::uuid;
    v_copy jsonb;
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT pg_temp.save_listing(%L, jsonb_build_object(''title'', ''Probe team one-off, retitled by a colleague''))',
        v_listing)) IS NULL,
        '10 a colleague holding publish_listings edits a listing they did not create');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.apply_listing_media(%L, jsonb_build_array(jsonb_build_object(
        ''position'', 1, ''file_id'', %L, ''kind'', ''image'')))', v_listing, current_setting('probe.owner_cover'))) IS NULL,
        '10 and replaces its showcase with their own picture');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.set_listing_status(%L, ''published'')', v_listing)) IS NULL
        AND (pg_temp.listing_row(v_listing)).status = 'published',
        '10 and publishes it (the session-plan freeze asks the same rule, #500 (a))');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.set_listing_status(%L, ''paused'')', v_listing)) IS NULL,
        '10 and pauses it');
    v_copy := pg_temp.duplicate_listing(v_listing);
    PERFORM pg_temp.ok((pg_temp.listing_row((v_copy ->> 'listing_id')::uuid)).owner_team_id = current_setting('probe.team')::uuid
        AND (pg_temp.listing_row((v_copy ->> 'listing_id')::uuid)).owner_user_id = auth.uid(),
        '10 and copies it: a team listing''s copy is the team''s, and its creator is whoever copied it');
    PERFORM set_config('probe.owner_copy', v_copy ->> 'listing_id', true);
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM catalogue.get_listing_engagement(ARRAY[v_listing]) e WHERE e.listing_id = v_listing),
        '10 the console''s engagement read answers for every listing they manage');
END $$;

-- A plain member reads the team's listing and its draft service, and is refused every write, in words.
SELECT pg_temp.act(current_setting('probe.team_member')::uuid);
DO $$
DECLARE
    v_listing uuid := current_setting('probe.team_listing_2')::uuid;
    v_msg text;
BEGIN
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM marketplace.service_blueprints b JOIN catalogue.listings l
                                ON l.service_blueprint_id = b.id WHERE l.id = v_listing),
        '10 a member reads the team''s draft service, as they read its listing');
    v_msg := pg_temp.message_of(format('SELECT pg_temp.save_listing(%L, jsonb_build_object(''title'', ''Member edit''))', v_listing));
    PERFORM pg_temp.ok(v_msg LIKE '%can publish listings%', format('10 a member cannot edit it, and is told why (%s)', v_msg));
    v_msg := pg_temp.message_of(format('SELECT catalogue.set_listing_status(%L, ''archived'')', v_listing));
    PERFORM pg_temp.ok(v_msg LIKE '%can publish listings%', format('10 nor change its status (%s)', v_msg));
    v_msg := pg_temp.message_of(format('SELECT catalogue.apply_listing_media(%L, ''[]''::jsonb)', v_listing));
    PERFORM pg_temp.ok(v_msg LIKE '%can publish listings%', format('10 nor its showcase (%s)', v_msg));
    v_msg := pg_temp.message_of(format('SELECT pg_temp.duplicate_listing(%L)', v_listing));
    PERFORM pg_temp.ok(v_msg LIKE '%can publish listings%', format('10 nor copy it (%s)', v_msg));
    v_msg := pg_temp.message_of(format('SELECT catalogue.delete_listing(%L)', v_listing));
    PERFORM pg_temp.ok(v_msg LIKE '%delete%', format('10 nor delete it (%s)', v_msg));
END $$;

-- Deleting: not a lead who did not create it; the owner (admin rank and up) may; the creator only while
-- still a holder.
SELECT pg_temp.act(current_setting('probe.team_holder')::uuid);
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.delete_listing(%L)', current_setting('probe.owner_copy'))) = '42501',
        '10 a lead cannot delete a colleague''s team listing (below the admin rank)');
END $$;
SELECT pg_temp.act(current_setting('probe.team_owner')::uuid);
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.delete_listing(%L)', current_setting('probe.team_listing_2'))) IS NULL,
        '10 the owner deletes a colleague''s team listing with no history');
END $$;
RESET ROLE;
UPDATE org.team_members SET revoked_capabilities = ARRAY['publish_listings']::org.workspace_capability[]
 WHERE team_id = current_setting('probe.team')::uuid AND user_id = current_setting('probe.team_holder')::uuid;
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.team_holder')::uuid);
DO $$
DECLARE
    v_mine uuid := current_setting('probe.team_listing')::uuid;
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT pg_temp.save_listing(%L, jsonb_build_object(''title'', ''Mine still?''))', v_mine)) = '42501',
        '10 a creator who no longer holds publish_listings cannot edit their own team listing');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.delete_listing(%L)', v_mine)) = '42501',
        '10 nor delete it');
END $$;
RESET ROLE;
UPDATE org.team_members SET revoked_capabilities = '{}'
 WHERE team_id = current_setting('probe.team')::uuid AND user_id = current_setting('probe.team_holder')::uuid;

-- The product freeze asks the same rule (#500 (a)): a holder who did not create a published team
-- product freezes it; a plain member does not.
DO $$
DECLARE
    v_product uuid;
BEGIN
    SELECT l.id INTO v_product FROM catalogue.listings l
     WHERE l.owner_team_id = current_setting('probe.team')::uuid AND l.kind = 'product' AND l.status = 'published'
       AND l.owner_user_id <> current_setting('probe.team_holder')::uuid ORDER BY l.id LIMIT 1;
    IF v_product IS NULL THEN
        RAISE NOTICE 'skip 10 product freeze: the team sells no product a colleague created';
        RETURN;
    END IF;
    PERFORM set_config('probe.team_product', v_product::text, true);
END $$;
SET LOCAL ROLE service_role;
DO $$
BEGIN
    IF current_setting('probe.team_product', true) IS NULL OR current_setting('probe.team_product', true) = '' THEN RETURN; END IF;
    PERFORM pg_temp.act(current_setting('probe.team_holder')::uuid);
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.fn_freeze_product_version(%L)', current_setting('probe.team_product')))
        IS DISTINCT FROM '42501',
        '10 a holder''s publish freezes a colleague''s product (the freeze no longer asks for its creator)');
    PERFORM pg_temp.act(current_setting('probe.team_member')::uuid);
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT catalogue.fn_freeze_product_version(%L)', current_setting('probe.team_product'))) = '42501',
        '10 a plain member''s does not');
END $$;
RESET ROLE;

-- Presets (#500 (e), (c)): a team listing binds presets on the team's own schedule. The team's presets
-- are written by the schedule's managers (bind_seat: the owner, admin and lead presets, which all hold
-- publish_listings too). A custom role that grants publish_listings alone edits the listing and binds it
-- to one of the team's presets, but writes no preset.
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.team_owner')::uuid);
DO $$
BEGIN
    PERFORM set_config('probe.team_preset', scheduling.save_availability_preset(current_setting('probe.team_schedule')::uuid,
        jsonb_build_object('name', 'Probe team library', 'rules', '[]'::jsonb))::text, true);
    PERFORM pg_temp.ok(current_setting('probe.team_preset') <> '', '10 fixture: the team''s schedule has a library preset');
END $$;
RESET ROLE;
UPDATE org.team_members SET granted_capabilities = ARRAY['publish_listings']::org.workspace_capability[]
 WHERE team_id = current_setting('probe.team')::uuid AND user_id = current_setting('probe.team_member')::uuid;
SET LOCAL ROLE authenticated;
SELECT pg_temp.act(current_setting('probe.team_member')::uuid);
DO $$
DECLARE
    v_listing uuid := current_setting('probe.team_listing')::uuid;
    v_blueprint uuid := (pg_temp.listing_row(v_listing)).service_blueprint_id;
BEGIN
    PERFORM pg_temp.ok(NOT pg_temp.binds_seat(current_setting('probe.team')::uuid, auth.uid()),
        '10 fixture: the member now holds publish_listings without bind_seat');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT pg_temp.save_listing(%L, jsonb_build_object(''title'', ''Granted edit''))', v_listing)) IS NULL,
        '10 a custom grant of publish_listings is enough to edit the team''s listing');
    UPDATE marketplace.service_blueprints SET availability_preset_id = current_setting('probe.team_preset')::uuid WHERE id = v_blueprint;
    PERFORM pg_temp.ok(pg_temp.bound_preset(v_listing) = current_setting('probe.team_preset')::uuid,
        '10 and to bind it to one of the team''s presets (the blueprint answers to its listing''s managers)');
    PERFORM pg_temp.ok(pg_temp.state_of(format('SELECT scheduling.save_availability_preset(%L, %L::jsonb)',
        current_setting('probe.team_schedule'), jsonb_build_object('name', 'Probe team fork', 'scope', 'service',
            'blueprint_id', v_blueprint, 'rules', '[]'::jsonb))) = '42501',
        '10 but the team''s presets, a fork included, stay the schedule''s managers''');
END $$;
SELECT pg_temp.act(current_setting('probe.team_holder')::uuid);
DO $$
DECLARE
    v_listing uuid := current_setting('probe.team_listing')::uuid;
    v_blueprint uuid := (pg_temp.listing_row(v_listing)).service_blueprint_id;
    v_fork uuid;
BEGIN
    v_fork := scheduling.save_availability_preset(current_setting('probe.team_schedule')::uuid, jsonb_build_object(
        'name', 'Probe holder fork', 'scope', 'service', 'blueprint_id', v_blueprint, 'rules', '[]'::jsonb));
    UPDATE marketplace.service_blueprints SET availability_preset_id = v_fork WHERE id = v_blueprint;
    PERFORM pg_temp.ok(pg_temp.bound_preset(v_listing) = v_fork,
        '10 a lead forks a colleague''s team listing on the team''s schedule and binds it');
END $$;
RESET ROLE;
-- #endregion

ROLLBACK;
