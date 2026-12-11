-- =============================================================================================
-- Probe: the send door's minor question, comms.fn_send_reaches_minor (Decision #684; the owner's
-- rule, 2026-12-03: explicit or suggestive content is never shown to anyone under 18; PRODUCT_SPEC
-- §Messaging 1.C and §Age guardrails).
--   1. A DM thread of two adults answers false; once either side is 13–17 by date of birth it answers
--      true, asked by the adult (a minor recipient) and by the minor (a minor sender).
--   2. An entity channel and a project room with a minor in them answer true; a room of adults false.
--   3. Somebody outside the thread is refused (42501); an unknown kind raises 22023.
--   4. authenticated may execute it; PUBLIC and anon may not.
--
-- Guards: no explicit or suggestive media reaches a 13–17-year-old through a DM, an entity channel or
-- a project room, because the send door's minor question answers true wherever one is a party.
--
-- Order-independent: every fixture is picked from the seed before anything moves, and each section
-- puts back the birthdays it moved before the next one runs. Seeded ids change on every build, so the
-- "room of adults" in 2 may hold section 1's or the entity channel's person; with their birthdays
-- restored it is still a room of adults.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing (the birthdays are moved inside
-- it). Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/minor_media_scope.sql
-- A clean run prints only PASS notices; any gap raises `TEST FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
    v_teen date := (pg_catalog.now() - interval '16 years')::date;
    v_thread uuid;
    v_a uuid;
    v_b uuid;
    v_outsider uuid;
    v_entity uuid;
    v_entity_a uuid;
    v_entity_b uuid;
    v_room uuid;
    v_room_a uuid;
    v_room_b uuid;
    v_dob date;
    v_got boolean;
BEGIN
    -- #region Fixtures: seeded conversations of two adults, read rather than named.
    SELECT t.id INTO v_thread
      FROM comms.dm_threads t
     WHERE t.kind = 'dm'::comms.conversation_kind
       AND (SELECT pg_catalog.count(*) FROM comms.dm_participants p WHERE p.thread_id = t.id) = 2
       AND NOT EXISTS (SELECT 1 FROM comms.dm_participants p WHERE p.thread_id = t.id AND org.fn_is_minor(p.user_id))
     ORDER BY t.id LIMIT 1;
    SELECT pg_catalog.min(p.user_id::text)::uuid, pg_catalog.max(p.user_id::text)::uuid INTO v_a, v_b
      FROM comms.dm_participants p WHERE p.thread_id = v_thread;
    SELECT u.user_id INTO v_outsider FROM org.users_public u
     WHERE NOT EXISTS (SELECT 1 FROM comms.dm_participants p WHERE p.thread_id = v_thread AND p.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;

    SELECT t.id INTO v_entity
      FROM comms.dm_threads t
     WHERE t.kind = 'entity_channel'::comms.conversation_kind
       AND (SELECT pg_catalog.count(*) FROM comms.dm_participants p WHERE p.thread_id = t.id) >= 2
     ORDER BY t.id LIMIT 1;
    SELECT pg_catalog.min(p.user_id::text)::uuid, pg_catalog.max(p.user_id::text)::uuid INTO v_entity_a, v_entity_b
      FROM comms.dm_participants p WHERE p.thread_id = v_entity;

    SELECT pc.id INTO v_room
      FROM comms.project_channels pc
     WHERE (SELECT pg_catalog.count(*) FROM comms.fn_project_people(pc.project_id) x WHERE x.user_id IS NOT NULL) >= 2
       AND NOT EXISTS (SELECT 1 FROM comms.fn_project_people(pc.project_id) x WHERE org.fn_is_minor(x.user_id))
     ORDER BY pc.id LIMIT 1;
    SELECT pg_catalog.min(x.user_id::text)::uuid, pg_catalog.max(x.user_id::text)::uuid INTO v_room_a, v_room_b
      FROM comms.project_channels pc, comms.fn_project_people(pc.project_id) x
     WHERE pc.id = v_room AND x.user_id IS NOT NULL;

    IF v_thread IS NULL OR v_entity IS NULL OR v_room IS NULL OR v_outsider IS NULL OR v_room_a = v_room_b THEN
        RAISE EXCEPTION 'TEST FAIL fixtures: the seed has no adult DM pair, entity channel or shared room';
    END IF;
    -- #endregion

    -- #region 1. A DM thread
    PERFORM pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_got := comms.fn_send_reaches_minor('thread', v_thread);
    RESET ROLE;
    IF v_got THEN RAISE EXCEPTION 'TEST FAIL 1: two adults answered true'; END IF;

    SELECT u.dob INTO v_dob FROM org.users_public u WHERE u.user_id = v_b;
    UPDATE org.users_public SET dob = v_teen WHERE user_id = v_b;
    SET LOCAL ROLE authenticated;
    v_got := comms.fn_send_reaches_minor('thread', v_thread);
    RESET ROLE;
    IF NOT v_got THEN RAISE EXCEPTION 'TEST FAIL 1: a minor recipient answered false'; END IF;

    PERFORM pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_got := comms.fn_send_reaches_minor('thread', v_thread);
    RESET ROLE;
    IF NOT v_got THEN RAISE EXCEPTION 'TEST FAIL 1: a minor sender answered false'; END IF;
    UPDATE org.users_public SET dob = v_dob WHERE user_id = v_b;
    RAISE NOTICE 'PASS 1 a DM thread: adults false, a minor recipient or sender true';
    -- #endregion

    -- #region 2. An entity channel and a project room
    SELECT u.dob INTO v_dob FROM org.users_public u WHERE u.user_id = v_entity_b;
    UPDATE org.users_public SET dob = v_teen WHERE user_id = v_entity_b;
    PERFORM pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', v_entity_a, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_got := comms.fn_send_reaches_minor('thread', v_entity);
    RESET ROLE;
    IF NOT v_got THEN RAISE EXCEPTION 'TEST FAIL 2: an entity channel with a minor answered false'; END IF;
    UPDATE org.users_public SET dob = v_dob WHERE user_id = v_entity_b;

    PERFORM pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', v_room_a, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_got := comms.fn_send_reaches_minor('room', v_room);
    RESET ROLE;
    IF v_got THEN RAISE EXCEPTION 'TEST FAIL 2: a room of adults answered true'; END IF;

    SELECT u.dob INTO v_dob FROM org.users_public u WHERE u.user_id = v_room_b;
    UPDATE org.users_public SET dob = v_teen WHERE user_id = v_room_b;
    SET LOCAL ROLE authenticated;
    v_got := comms.fn_send_reaches_minor('room', v_room);
    RESET ROLE;
    IF NOT v_got THEN RAISE EXCEPTION 'TEST FAIL 2: a room with a minor answered false'; END IF;
    UPDATE org.users_public SET dob = v_dob WHERE user_id = v_room_b;
    RAISE NOTICE 'PASS 2 an entity channel and a project room with a minor answer true';
    -- #endregion

    -- #region 3. Access
    PERFORM pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
        PERFORM comms.fn_send_reaches_minor('thread', v_thread);
        RESET ROLE;
        RAISE EXCEPTION 'TEST FAIL 3: somebody outside the thread was answered';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    BEGIN
        PERFORM comms.fn_send_reaches_minor('inbox', v_thread);
        RESET ROLE;
        RAISE EXCEPTION 'TEST FAIL 3: an unknown kind was answered';
    EXCEPTION WHEN invalid_parameter_value THEN
        NULL;
    END;
    RESET ROLE;
    RAISE NOTICE 'PASS 3 an outsider is refused and an unknown kind raises';
    -- #endregion

    -- #region 4. Grants
    IF NOT pg_catalog.has_function_privilege('authenticated', 'comms.fn_send_reaches_minor(text, uuid)', 'EXECUTE')
       OR pg_catalog.has_function_privilege('anon', 'comms.fn_send_reaches_minor(text, uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'TEST FAIL 4: authenticated alone may execute comms.fn_send_reaches_minor';
    END IF;
    RAISE NOTICE 'PASS 4 the grants';
    -- #endregion
END $$;

ROLLBACK;
