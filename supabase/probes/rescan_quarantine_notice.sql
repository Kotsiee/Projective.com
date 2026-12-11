-- =============================================================================================
-- Probe: a stored file a rescan finds infected is quarantined and its owner is told, once
-- (PRD-D16, Decision #732; Decision #147 (d): nothing restricts a person silently).
--
-- What is asserted, as postgres unless named:
--   1. files.quarantine_rescanned_file (service role) flips an `uploaded` row to `quarantined`, keeps
--      its envelope with the scan's record as `metadata.av`, and sends the uploader one mandatory
--      `file.quarantined` notice that names the file, links /files, and never names the signature.
--   2. A second call, and a call on a row that is not `uploaded`, answer false and send nothing; a
--      record that is not an object is 22023.
--   3. The catalog row is mandatory, `system`, in-app and email, and not digestible.
--   4. Only the service role may call the door.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/rescan_quarantine_notice.sql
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

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT current_setting('probe.' || p_key)::uuid;
$$;

-- The infected answer of a rescan, as av-rescan.ts writes it.
CREATE FUNCTION pg_temp.av() RETURNS jsonb LANGUAGE sql AS $$
    SELECT '{"engine":"clamav 1.5.4","db_version":"28300","verdict":"infected","signature":"Probe.Eicar-Signature","at":"2026-12-11T05:17:00.000Z"}'::jsonb;
$$;

-- Function EXECUTE is deny-by-default (SAC1): the helpers are called as the service role below.
GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.id(text), pg_temp.av() TO PUBLIC;

DO $$
DECLARE
    v_owner uuid;
    v_id uuid;
BEGIN
    SELECT u.owner_id INTO v_owner FROM files.storage_usage u
      JOIN org.users_public p ON p.user_id = u.owner_id
     WHERE u.owner_type = 'user'::files.owner_kind ORDER BY u.owner_id LIMIT 1;
    IF v_owner IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: no fixture: a person with files (deno task db:reset)';
    END IF;
    PERFORM set_config('probe.owner', v_owner::text, true);
    FOR i IN 1..2 LOOP
        v_id := gen_random_uuid();
        INSERT INTO files.items (id, owner_user_id, bucket_id, storage_path, display_name, original_name,
                                 mime_type, size_bytes, status, visibility, source, owner_type, metadata)
        VALUES (v_id, v_owner, 'personal', v_owner || '/probe-rescan-' || i || '.pdf',
                'Quarterly brief ' || i || '.pdf', 'Quarterly brief ' || i || '.pdf', 'application/pdf',
                4000, CASE WHEN i = 1 THEN 'uploaded' ELSE 'error' END::files.file_status, 'private',
                'supabase', 'user',
                '{"version":1,"source":"server","media":{"kind":"document"},"notes":[],"av":{"verdict":"clean"}}'::jsonb);
        PERFORM set_config('probe.f' || i, v_id::text, true);
    END LOOP;
END $$;
-- #endregion

-- #region 1–2. The door, as the service role
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(files.quarantine_rescanned_file(pg_temp.id('f1'), pg_temp.av()), 'a stored file is quarantined');
SELECT pg_temp.ok(NOT files.quarantine_rescanned_file(pg_temp.id('f1'), pg_temp.av()),
                  'a second hit on the same file answers false');
SELECT pg_temp.ok(NOT files.quarantine_rescanned_file(pg_temp.id('f2'), pg_temp.av()),
                  'a row that is not uploaded answers false');
DO $$
BEGIN
    PERFORM files.quarantine_rescanned_file(current_setting('probe.f1')::uuid, '"infected"'::jsonb);
    RAISE EXCEPTION 'PROBE FAIL: a record that is not an object was taken';
EXCEPTION WHEN invalid_parameter_value THEN
    RAISE NOTICE 'ok  a record that is not an object is 22023';
END $$;
RESET ROLE;

SELECT pg_temp.ok(
    (SELECT status = 'quarantined' AND metadata -> 'av' = pg_temp.av()
            AND metadata -> 'media' = '{"kind":"document"}'::jsonb
       FROM files.items WHERE id = pg_temp.id('f1')),
    'the row is quarantined with the scan''s record, its envelope kept');
SELECT pg_temp.ok(
    (SELECT status = 'error' FROM files.items WHERE id = pg_temp.id('f2')),
    'the row that was not uploaded is untouched');
SELECT pg_temp.ok(
    (SELECT count(*) = 1
            AND bool_and(n.user_id = current_setting('probe.owner')::uuid
                         AND n.entity_table = 'files.items'
                         AND n.category = 'system'
                         AND n.action_url = '/files'
                         AND position('"Quarterly brief 1.pdf"' IN n.body) > 0
                         AND position('Probe.Eicar' IN n.title || n.body || n.payload::text) = 0)
       FROM comms.notifications n
      WHERE n.type = 'file.quarantined' AND n.entity_id = pg_temp.id('f1')),
    'one notice to the uploader, naming the file and never the signature');
SELECT pg_temp.ok(
    NOT EXISTS (SELECT 1 FROM comms.notifications n
                 WHERE n.type = 'file.quarantined' AND n.entity_id = pg_temp.id('f2')),
    'no notice for a row the door did not flip');
-- #endregion

-- #region 3. The catalog row
SELECT pg_temp.ok(
    (SELECT mandatory AND NOT digestible AND category = 'system'
            AND default_channels = ARRAY['in_app','email']::comms.notification_channel[]
       FROM comms.notification_types WHERE key = 'file.quarantined'),
    'file.quarantined is mandatory, system, in-app and email, not digestible');
-- #endregion

-- #region 4. Who reaches it
SELECT pg_temp.ok(
    NOT has_function_privilege('anon', 'files.quarantine_rescanned_file(uuid, jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'files.quarantine_rescanned_file(uuid, jsonb)', 'EXECUTE')
    AND has_function_privilege('service_role', 'files.quarantine_rescanned_file(uuid, jsonb)', 'EXECUTE'),
    'only the service role may quarantine a rescanned file');
-- #endregion

ROLLBACK;
