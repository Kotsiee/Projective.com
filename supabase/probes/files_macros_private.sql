-- =============================================================================================
-- Probe: a file with macros is never Public (T&S SN2, SEC AV-5; Decision #340, ruling T5). The
-- admission sequence writes metadata.macros = true on a macro-bearing Office file; the
-- files.fn_guard_macros_private trigger then refuses visibility = 'public' on that row, for every
-- writer, with 22023 'visibility: files with macros stay private'. Private, Restricted and Link only
-- stay open.
--
-- What is asserted:
--   1. Its owner, through their own session, may make a macro file link-only and restricted.
--   2. Its owner may not make it Public (22023, the visibility message), nor may the service role.
--   3. A row cannot be inserted Public with macros, even by the service role.
--   4. A file without macros becomes Public as before.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/files_macros_private.sql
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

CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);
GRANT ALL ON probe_ids TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text) TO authenticated, service_role;

-- The owner: any seeded person with a profile.
INSERT INTO probe_ids SELECT 'owner', u.id FROM auth.users u ORDER BY u.created_at LIMIT 1;

-- One uploaded file in the owner's personal library; `p_macros` sets the admission's flag.
CREATE FUNCTION pg_temp.put(p_key text, p_macros boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_owner uuid := (SELECT id FROM probe_ids WHERE k = 'owner');
    v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO files.items (id, owner_user_id, bucket_id, storage_path, display_name, original_name,
                             mime_type, size_bytes, status, visibility, source, owner_type, metadata)
    VALUES (v_id, v_owner, 'personal', v_owner || '/probe-macro-' || p_key || '.xlsm',
            'probe-macro-' || p_key, 'probe-macro-' || p_key,
            'application/vnd.ms-excel.sheet.macroEnabled.12', 4000, 'uploaded', 'private', 'supabase', 'user',
            jsonb_build_object('version', 1, 'source', 'server', 'extractedAt', now()::text,
                               'media', jsonb_build_object('kind', 'generic'), 'notes', '[]'::jsonb)
            || CASE WHEN p_macros THEN '{"macros": true}'::jsonb ELSE '{}'::jsonb END);
    INSERT INTO probe_ids VALUES (p_key, v_id);
    RETURN v_id;
END $$;

-- Whether running p_sql raises 22023 with the visibility message (inside a savepoint, rolled back).
CREATE FUNCTION pg_temp.refused(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN false;
EXCEPTION WHEN invalid_parameter_value THEN
    RETURN SQLERRM = 'visibility: files with macros stay private';
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.refused(text) TO authenticated, service_role;

SELECT pg_temp.put('macro', true);
SELECT pg_temp.put('plain', false);
-- #endregion

-- #region 1–2. The owner, through their own session
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
                  json_build_object('sub', (SELECT id FROM probe_ids WHERE k = 'owner'), 'role', 'authenticated')::text,
                  true);

UPDATE files.items SET visibility = 'link' WHERE id = (SELECT id FROM probe_ids WHERE k = 'macro');
SELECT pg_temp.ok((SELECT visibility = 'link' FROM files.items WHERE id = (SELECT id FROM probe_ids WHERE k = 'macro')),
                  '1. the owner makes a macro file link-only');
UPDATE files.items SET visibility = 'restricted' WHERE id = (SELECT id FROM probe_ids WHERE k = 'macro');
SELECT pg_temp.ok((SELECT visibility = 'restricted' FROM files.items WHERE id = (SELECT id FROM probe_ids WHERE k = 'macro')),
                  '1. the owner makes a macro file restricted');

SELECT pg_temp.ok(pg_temp.refused(format(
    'UPDATE files.items SET visibility = %L WHERE id = %L', 'public', (SELECT id FROM probe_ids WHERE k = 'macro'))),
    '2. the owner cannot make a macro file Public (22023)');

UPDATE files.items SET visibility = 'public' WHERE id = (SELECT id FROM probe_ids WHERE k = 'plain');
SELECT pg_temp.ok((SELECT visibility = 'public' FROM files.items WHERE id = (SELECT id FROM probe_ids WHERE k = 'plain')),
                  '4. a file without macros becomes Public');
RESET ROLE;
-- #endregion

-- #region 2–3. The service role
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(pg_temp.refused(format(
    'UPDATE files.items SET visibility = %L WHERE id = %L', 'public', (SELECT id FROM probe_ids WHERE k = 'macro'))),
    '2. the service role cannot make a macro file Public either');
RESET ROLE;

SELECT pg_temp.ok(pg_temp.refused(format(
    $q$INSERT INTO files.items (owner_user_id, bucket_id, storage_path, display_name, original_name, mime_type,
        size_bytes, status, visibility, source, owner_type, metadata)
      VALUES (%L, 'personal', %L, 'probe-macro-insert', 'probe-macro-insert', 'application/msword', 10,
        'uploaded', 'public', 'supabase', 'user', '{"macros": true}'::jsonb)$q$,
    (SELECT id FROM probe_ids WHERE k = 'owner'), (SELECT id FROM probe_ids WHERE k = 'owner') || '/probe-macro-insert.doc')),
    '3. no row is inserted Public with macros, even as postgres');
-- #endregion

ROLLBACK;
