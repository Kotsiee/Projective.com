-- =============================================================================================
-- Probe: a picture the known-image match holds is kept for preservation, recorded where no client
-- reads it, and left alone by every sweep that deletes bytes (T&S H1, Decision #731; Decision #340,
-- ruling T5 ⚖️). HASH_MATCH_LIVE stays off, so only this probe and the unit tests reach the door.
--
-- What is asserted, as postgres unless named:
--   1. files.hold_known_image (service role) parks a `scanning` quarantine upload `quarantined`, writes
--      its files.item_holds row and one `files.hash_match` error row naming the id and the matcher, and
--      writes nothing about the match to the row the uploader reads. A second call, and a call on a row
--      not mid-admission, answer false and write nothing; a matcher name the table refuses is 23514.
--   2. Only the service role may call it. No client role holds a grant on files.item_holds (00002520),
--      so the uploader can neither read nor write one (42501); anon and authenticated cannot execute
--      the door.
--   3. files.fn_item_bytes_held and org.fn_erasure_file_held say the file is held, so a 31-day-old
--      soft-deletion is not purged (files.claim_purge) while an unheld twin is.
--   4. The /contact sweep never takes a held upload (its unheld twin is taken), and Remove refuses
--      it as P0002, saying nothing about why.
--   5. The held file cannot be hard-deleted while its hold stands.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/known_image_hold.sql
-- Fixtures are discovered from the seed (deno task db:reset); no ids are hard-coded.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- #region 0. Helpers and fixtures
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

-- One upload row of p_owner's in quarantine, in p_status; p_contact declares it for /contact.
CREATE FUNCTION pg_temp.upload(p_key text, p_owner uuid, p_status text, p_contact boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO files.items (id, owner_user_id, bucket_id, storage_path, target_bucket, display_name,
                             original_name, mime_type, size_bytes, status, visibility, source,
                             owner_type, metadata, created_at)
    VALUES (v_id, p_owner, 'quarantine', p_owner || '/probe-hold-' || p_key || '.png',
            CASE WHEN p_contact THEN 'contact' END,
            'probe-hold-' || p_key || '.png', 'probe-hold-' || p_key || '.png', 'image/png', 4000,
            p_status::files.file_status, 'private', 'supabase', 'user', '{"declared":"client"}'::jsonb,
            now() - interval '7 hours');
    PERFORM set_config('probe.' || p_key, v_id::text, true);
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT current_setting('probe.' || p_key)::uuid;
$$;

-- Function EXECUTE is deny-by-default (SAC1): the helpers are called under other roles below.
GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.id(text) TO PUBLIC;

DO $$
DECLARE
    v_owner uuid;
BEGIN
    SELECT u.owner_id INTO v_owner FROM files.storage_usage u
      JOIN org.users_public p ON p.user_id = u.owner_id
     WHERE u.owner_type = 'user'::files.owner_kind ORDER BY u.owner_id LIMIT 1;
    IF v_owner IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: no fixture: a person with files (deno task db:reset)';
    END IF;
    PERFORM set_config('probe.owner', v_owner::text, true);
    PERFORM pg_temp.upload('held', v_owner, 'scanning');
    PERFORM pg_temp.upload('twin', v_owner, 'scanning');
    PERFORM pg_temp.upload('done', v_owner, 'uploaded');
    PERFORM pg_temp.upload('c_held', v_owner, 'scanning', true);
    PERFORM pg_temp.upload('c_twin', v_owner, 'quarantined', true);
END $$;
-- #endregion

-- #region 1. The door, as the service role
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(files.hold_known_image(pg_temp.id('held'), 'fake_list'), 'a scanning upload is held');
SELECT pg_temp.ok(files.hold_known_image(pg_temp.id('c_held'), 'fake_list'), 'a scanning /contact upload is held');
SELECT pg_temp.ok(NOT files.hold_known_image(pg_temp.id('held'), 'fake_list'), 'a second hold answers false');
SELECT pg_temp.ok(NOT files.hold_known_image(pg_temp.id('done'), 'fake_list'),
                  'a stored file is not mid-admission: false');
DO $$
BEGIN
    PERFORM files.hold_known_image(pg_temp.id('twin'), 'Not A Name');
    RAISE EXCEPTION 'PROBE FAIL: a matcher name with spaces and capitals was taken';
EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'ok  a matcher name the table refuses is 23514';
END $$;
RESET ROLE;

SELECT pg_temp.ok(
    (SELECT status = 'quarantined' AND bucket_id = 'quarantine' AND metadata = '{"declared":"client"}'::jsonb
       FROM files.items WHERE id = pg_temp.id('held')),
    'the held row is quarantined, still in quarantine, and its readable row says nothing of the match');
SELECT pg_temp.ok(
    (SELECT count(*) = 1 AND bool_and(reason = 'known_hash_match' AND matcher = 'fake_list')
       FROM files.item_holds WHERE item_id = pg_temp.id('held')),
    'one hold row: known_hash_match, by the matcher named');
SELECT pg_temp.ok(
    (SELECT count(*) = 1 AND bool_and(level = 'error' AND source = 'server'
                                      AND data = jsonb_build_object('item_id', pg_temp.id('held'), 'matcher', 'fake_list')
                                      AND position('probe-hold' IN message) = 0)
       FROM ops.log_entries WHERE scope = 'files.hash_match' AND client_id = 'hash-match:' || pg_temp.id('held')),
    'one operators'' error row: the id and the matcher, never the name');
SELECT pg_temp.ok(
    (SELECT status = 'uploaded' FROM files.items WHERE id = pg_temp.id('done'))
    AND NOT EXISTS (SELECT 1 FROM files.item_holds WHERE item_id IN (pg_temp.id('done'), pg_temp.id('twin'))),
    'a refused hold writes nothing');
-- #endregion

-- #region 2. Who reaches it
SELECT pg_temp.ok(
    NOT has_function_privilege('anon', 'files.hold_known_image(uuid, text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'files.hold_known_image(uuid, text)', 'EXECUTE')
    AND has_function_privilege('service_role', 'files.hold_known_image(uuid, text)', 'EXECUTE'),
    'only the service role may hold a file');
SELECT pg_temp.ok(
    (SELECT relrowsecurity FROM pg_class WHERE oid = 'files.item_holds'::regclass)
    AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'files' AND tablename = 'item_holds'),
    'files.item_holds: RLS on, no policy');
SELECT pg_temp.ok(
    NOT has_table_privilege('anon', 'files.item_holds', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    AND NOT has_table_privilege('authenticated', 'files.item_holds', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    AND has_table_privilege('service_role', 'files.item_holds', 'SELECT, INSERT'),
    'files.item_holds: no client role holds a grant');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    PERFORM 1 FROM files.item_holds;
    RAISE EXCEPTION 'PROBE FAIL: the uploader read files.item_holds';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  the uploader cannot read a hold (42501)';
END $$;
DO $$
BEGIN
    INSERT INTO files.item_holds (item_id, reason, matcher)
    VALUES (current_setting('probe.twin')::uuid, 'known_hash_match', 'mine');
    RAISE EXCEPTION 'PROBE FAIL: a client wrote a hold';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  a client cannot write a hold (42501)';
END $$;
DO $$
BEGIN
    PERFORM ops.discard_contact_attachment(current_setting('probe.c_held')::uuid);
    RAISE EXCEPTION 'PROBE FAIL: Remove took a held /contact upload';
EXCEPTION WHEN no_data_found THEN
    RAISE NOTICE 'ok  Remove refuses a held /contact upload as P0002';
END $$;
RESET ROLE;
-- #endregion

-- #region 3. The purge and the erasure keep the bytes
SELECT pg_temp.ok(files.fn_item_bytes_held(pg_temp.id('held')) AND org.fn_erasure_file_held(pg_temp.id('held'))
                  AND NOT files.fn_item_bytes_held(pg_temp.id('twin')),
                  'the hold list names the held file, not its twin');
UPDATE files.items SET status = 'quarantined', deleted_at = now() - interval '31 days'
 WHERE id IN (pg_temp.id('held'), pg_temp.id('twin'));
CREATE TEMP TABLE probe_purge AS SELECT * FROM files.claim_purge(1000);
SELECT pg_temp.ok(
    EXISTS (SELECT 1 FROM probe_purge WHERE item_id = pg_temp.id('twin'))
    AND NOT EXISTS (SELECT 1 FROM probe_purge WHERE item_id = pg_temp.id('held'))
    AND (SELECT purged_at IS NULL FROM files.items WHERE id = pg_temp.id('held')),
    'the 30-day purge takes the twin and never the held file');
-- #endregion

-- #region 4. The /contact sweep
CREATE TEMP TABLE probe_sweep AS
SELECT * FROM ops.fn_claim_stale_contact_attachments(interval '6 hours', 1000);
SELECT pg_temp.ok(
    EXISTS (SELECT 1 FROM probe_sweep WHERE file_id = pg_temp.id('c_twin'))
    AND NOT EXISTS (SELECT 1 FROM probe_sweep WHERE file_id = pg_temp.id('c_held'))
    AND (SELECT deleted_at IS NULL FROM files.items WHERE id = pg_temp.id('c_held')),
    'the /contact sweep takes the unheld upload and never the held one');
-- #endregion

-- #region 5. No hard delete while held
DO $$
BEGIN
    DELETE FROM files.items WHERE id = current_setting('probe.held')::uuid;
    RAISE EXCEPTION 'PROBE FAIL: a held file was hard-deleted';
EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'ok  a held file cannot be hard-deleted (23503)';
END $$;
-- #endregion

ROLLBACK;
