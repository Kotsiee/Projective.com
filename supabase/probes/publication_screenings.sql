-- =============================================================================================
-- Probe: the publication gate's database half (T&S SN3; EPI §6.3; Decision #340 rulings T3 (a), T3 (b)).
-- files.publication_screenings keeps every verdict the safety node gives, written only by
-- files.record_publication_screening as the service role, which also sends the correction notice on a
-- refusal. A library picture made Public is served to the world as its screened copy:
-- files.fn_reads_public_copy says when the public arm is the only one that admits a caller.
--
-- What is asserted:
--   1. files.fn_can_read keeps every answer it gave before its private arms moved out.
--   2. fn_reads_public_copy: a stranger reading a Public library file gets the copy; its owner, a private
--      file, a rendition in a public bucket and a copy row itself do not.
--   3. Grants: authenticated may ask fn_reads_public_copy, not fn_can_read_privately nor the verdict
--      door; anon may call none; the service role keeps the door.
--   4. The door keeps a clean verdict with no notice, and a flagged one with exactly one
--      `publication.refused` notice to the person who asked; a flagged verdict without categories
--      sends none.
--   5. The door refuses a missing field (22023) and an unknown purpose (23514).
--   6. RLS: the publisher reads their own verdicts, a stranger none, and nobody inserts one directly.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/publication_screenings.sql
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

-- Which SQLSTATE running p_sql raises, or NULL when it runs (inside a savepoint, rolled back).
CREATE FUNCTION pg_temp.state(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE;
END $$;

CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);
GRANT ALL ON probe_ids TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION pg_temp.state(text) TO authenticated, service_role;

-- Two seeded people with no membership in common is not needed: every arm below is personal.
INSERT INTO probe_ids SELECT 'owner', u.id FROM auth.users u ORDER BY u.created_at, u.id LIMIT 1;
INSERT INTO probe_ids SELECT 'stranger', u.id FROM auth.users u ORDER BY u.created_at, u.id OFFSET 1 LIMIT 1;

CREATE FUNCTION pg_temp.put(p_key text, p_bucket text, p_visibility text, p_purpose text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
    v_owner uuid := (SELECT id FROM probe_ids WHERE k = 'owner');
    v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO files.items (id, owner_user_id, bucket_id, storage_path, display_name, original_name,
                             mime_type, size_bytes, status, visibility, source, owner_type, purpose)
    VALUES (v_id, v_owner, p_bucket, v_owner || '/probe-screen-' || p_key || '.png',
            'probe-screen-' || p_key, 'probe-screen-' || p_key, 'image/png', 4000, 'uploaded',
            p_visibility::files.file_visibility, 'supabase', 'user', p_purpose::files.asset_purpose);
    INSERT INTO probe_ids VALUES (p_key, v_id);
    RETURN v_id;
END $$;

SELECT pg_temp.put('pub', 'personal', 'public', 'library');
SELECT pg_temp.put('priv', 'personal', 'private', 'library');
SELECT pg_temp.put('rendition', 'avatars', 'public', 'avatar');
SELECT pg_temp.put('copy', 'personal', 'private', 'public_copy');

CREATE FUNCTION pg_temp.as_user(p_key text) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims',
        json_build_object('sub', (SELECT id FROM probe_ids WHERE k = p_key), 'role', 'authenticated')::text, true);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.as_user(text) TO authenticated, service_role;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.id(text) TO authenticated, service_role;
-- #endregion

-- #region 1–2. Who reads what, as each person
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('owner');
SELECT pg_temp.ok(files.fn_can_read (pg_temp.id('priv')), '1. the owner reads their private file');
SELECT pg_temp.ok(files.fn_can_read (pg_temp.id('pub')), '1. the owner reads their Public file');
SELECT pg_temp.ok(NOT files.fn_reads_public_copy (pg_temp.id('pub')), '2. the owner gets the original, not the copy');

SELECT pg_temp.as_user('stranger');
SELECT pg_temp.ok(NOT files.fn_can_read (pg_temp.id('priv')), '1. a stranger does not read a private file');
SELECT pg_temp.ok(files.fn_can_read (pg_temp.id('pub')), '1. a stranger reads a Public file''s row');
SELECT pg_temp.ok(files.fn_reads_public_copy (pg_temp.id('pub')), '2. a stranger is served the Public copy');
SELECT pg_temp.ok(NOT files.fn_reads_public_copy (pg_temp.id('priv')), '2. a private file has no copy to serve');
SELECT pg_temp.ok(NOT files.fn_reads_public_copy (pg_temp.id('rendition')),
                  '2. a rendition in a public bucket is the published copy already');
SELECT pg_temp.ok(NOT files.fn_reads_public_copy (pg_temp.id('copy')), '2. a copy row is never itself redirected');
RESET ROLE;
-- #endregion

-- #region 3. Grants
SELECT pg_temp.ok(has_function_privilege('authenticated', 'files.fn_reads_public_copy(uuid)', 'EXECUTE'),
                  '3. authenticated may ask fn_reads_public_copy');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'files.fn_reads_public_copy(uuid)', 'EXECUTE'),
                  '3. anon may not (an anonymous reader always gets the copy)');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'files.fn_can_read_privately(files.items)', 'EXECUTE'),
                  '3. fn_can_read_privately is internal');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated',
                  'files.record_publication_screening(uuid,text,text,jsonb,jsonb,uuid,text[],boolean)', 'EXECUTE'),
                  '3. authenticated may not write a verdict');
SELECT pg_temp.ok(NOT has_function_privilege('anon',
                  'files.record_publication_screening(uuid,text,text,jsonb,jsonb,uuid,text[],boolean)', 'EXECUTE'),
                  '3. anon may not write a verdict');
SELECT pg_temp.ok(has_function_privilege('service_role',
                  'files.record_publication_screening(uuid,text,text,jsonb,jsonb,uuid,text[],boolean)', 'EXECUTE'),
                  '3. the service role keeps the verdict door');
-- #endregion

-- #region 4–5. The verdict door, as the service role
SET LOCAL ROLE service_role;
SELECT files.record_publication_screening (pg_temp.id('pub'), 'avatar', 'clean',
    '{"frames": 1, "categories": [], "text_entities": []}'::jsonb,
    '{"nudenet": "3.4.2/320n", "tesseract": "5.5.0", "ffmpeg": "7.1"}'::jsonb, pg_temp.id('owner'), '{}');
SELECT files.record_publication_screening (pg_temp.id('pub'), 'group_photo', 'flagged',
    '{"frames": 1, "categories": [{"label": "FEMALE_BREAST_EXPOSED", "score": 0.81, "frame": 0}], "text_entities": []}'::jsonb,
    '{"nudenet": "3.4.2/320n", "tesseract": "5.5.0", "ffmpeg": "7.1"}'::jsonb, pg_temp.id('owner'), ARRAY['nudity']);
SELECT files.record_publication_screening (pg_temp.id('pub'), 'catalogue', 'flagged',
    '{"frames": 30, "categories": [], "text_entities": [{"entity_type": "EMAIL_ADDRESS", "score": 0.9, "frame": 29}]}'::jsonb,
    '{"nudenet": "3.4.2/320n", "tesseract": "5.5.0", "ffmpeg": "7.1"}'::jsonb, pg_temp.id('owner'), '{}');

SELECT pg_temp.ok(pg_temp.state($q$SELECT files.record_publication_screening (pg_temp.id('pub'), 'avatar', 'clean',
    NULL, '{}'::jsonb, pg_temp.id('owner'), '{}')$q$) = '22023', '5. a missing field is refused (22023)');
SELECT pg_temp.ok(pg_temp.state($q$SELECT files.record_publication_screening (pg_temp.id('pub'), 'banner', 'clean',
    '{}'::jsonb, '{}'::jsonb, pg_temp.id('owner'), '{}')$q$) = '23514', '5. an unknown purpose is refused (23514)');
RESET ROLE;

SELECT pg_temp.ok((SELECT count(*) FROM files.publication_screenings s WHERE s.item_id = pg_temp.id('pub')) = 3,
                  '4. every verdict is kept, clean and flagged');
SELECT pg_temp.ok((SELECT count(*) FROM comms.notifications n
                   WHERE n.user_id = pg_temp.id('owner') AND n.type = 'publication.refused'
                     AND n.entity_id = pg_temp.id('pub')) = 1,
                  '4. one correction notice, for the refusal that named its categories');
SELECT pg_temp.ok((SELECT n.body LIKE '%appears to contain nudity%used as the group''s photo%'
                   FROM comms.notifications n
                   WHERE n.user_id = pg_temp.id('owner') AND n.type = 'publication.refused'
                     AND n.entity_id = pg_temp.id('pub')),
                  '4. the notice says what was found and where it was going');
-- #endregion

-- #region 6. RLS on the verdicts
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('owner');
SELECT pg_temp.ok((SELECT count(*) FROM files.publication_screenings) >= 3, '6. the publisher reads their own verdicts');
SELECT pg_temp.as_user('stranger');
SELECT pg_temp.ok((SELECT count(*) FROM files.publication_screenings s WHERE s.item_id = pg_temp.id('pub')) = 0,
                  '6. a stranger reads none of them');
SELECT pg_temp.ok(pg_temp.state(format($q$INSERT INTO files.publication_screenings
    (item_id, purpose, verdict, scores, model_versions, actor_user_id)
    VALUES (%L, 'avatar', 'clean', '{}'::jsonb, '{}'::jsonb, %L)$q$, pg_temp.id('pub'), pg_temp.id('stranger'))) = '42501',
    '6. nobody writes a verdict directly');
RESET ROLE;
-- #endregion

ROLLBACK;
