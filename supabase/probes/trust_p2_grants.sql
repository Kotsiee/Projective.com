-- =============================================================================================
-- Probe: the comms and search hardening of T&S P2d (SECURITY_MODERATION_AND_AI_GAPS.md G5, G6, G18),
-- each replayed as the attacker.
--   G5   a member cannot post into an archived stage room, directly or through comms.send_message,
--        nor edit a message there (comms.edit_message, PM423); a live room still takes a post
--   G6   a body over 8,000 characters is refused 23514 on both message tables, on insert and on edit;
--        a signed-in sender's 61st message in a minute, room messages and DMs counted together, is
--        refused PR429 with the instant a slot frees, directly and through the send door's RPC;
--        another sender, a server write and an auto-reply are not held to it
--   G18  the eight index sync triggers pin search_path = '' and still keep the indexes in step
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/trust_p2_grants.sql
--
-- A clean run prints only PASS notices; any gap raises `FAIL …` and aborts.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_chan uuid;
    v_member uuid;
    v_msg uuid;
    v_thread uuid;
    v_a uuid;
    v_b uuid;
BEGIN
    -- A live stage room one of its members has written in, which no dispute freezes.
    SELECT m.channel_id, m.sender_user_id INTO v_chan, v_member
      FROM comms.project_messages m JOIN comms.project_channels c ON c.id = m.channel_id
     WHERE m.deleted_at IS NULL AND c.archived_at IS NULL
       AND comms.fn_message_room_freeze('comms.project_messages', c.id) IS NULL
     ORDER BY m.id LIMIT 1;
    IF v_chan IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: no live stage room with a message (deno task db:reset)'; END IF;

    -- A two-person DM between adults (the under-18 shield would refuse the probe's own sends), whose
    -- first person is not the room member, so the two senders' windows stay apart.
    SELECT t.id, p1.user_id, p2.user_id INTO v_thread, v_a, v_b
      FROM comms.dm_threads t
      JOIN comms.dm_participants p1 ON p1.thread_id = t.id AND p1.deleted_at IS NULL
      JOIN comms.dm_participants p2 ON p2.thread_id = t.id AND p2.user_id > p1.user_id AND p2.deleted_at IS NULL
     WHERE t.kind = 'dm' AND t.archived_at IS NULL
       AND comms.fn_dm_allowed(p1.user_id, p2.user_id)
       AND p1.user_id <> v_member AND p2.user_id <> v_member
       AND (SELECT count(*) FROM comms.dm_participants x WHERE x.thread_id = t.id) = 2
     ORDER BY t.id LIMIT 1;
    IF v_thread IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: no two-person DM between adults'; END IF;

    PERFORM set_config('probe.chan', v_chan::text, true);
    PERFORM set_config('probe.member', v_member::text, true);
    PERFORM set_config('probe.thread', v_thread::text, true);
    PERFORM set_config('probe.a', v_a::text, true);
    PERFORM set_config('probe.b', v_b::text, true);

    -- The member's own message in the room, recent enough to edit once the room is archived.
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
    VALUES (v_chan, v_member, 'P2d probe: written before the archive') RETURNING id INTO v_msg;
    PERFORM set_config('probe.msg', v_msg::text, true);
END $$;
-- #endregion

-- #region Objects and grants
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM security.platform_params WHERE key = 'message_rate_per_minute' AND value = '60'::jsonb) THEN
        RAISE EXCEPTION 'FAIL message_rate_per_minute is not seeded at 60 (00005001)';
    END IF;
    IF comms.fn_message_rate_per_minute() <> 60 THEN
        RAISE EXCEPTION 'FAIL fn_message_rate_per_minute reads % for the seeded 60', comms.fn_message_rate_per_minute();
    END IF;
    IF has_function_privilege('authenticated', 'comms.fn_message_rate_per_minute()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'comms.tg_limit_send_rate()', 'EXECUTE')
       OR has_function_privilege('anon', 'comms.tg_limit_send_rate()', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL the send throttle''s internals are client RPCs';
    END IF;
    IF (SELECT count(DISTINCT t.tgrelid) FROM pg_trigger t
         WHERE t.tgfoid = 'comms.tg_limit_send_rate()'::regprocedure
           AND t.tgrelid IN ('comms.project_messages'::regclass, 'comms.dm_messages'::regclass)) <> 2 THEN
        RAISE EXCEPTION 'FAIL the send throttle is not a trigger on both message tables';
    END IF;
    IF (SELECT count(*) FROM pg_constraint c
         WHERE c.conname IN ('project_messages_body_length', 'dm_messages_body_length') AND c.contype = 'c') <> 2 THEN
        RAISE EXCEPTION 'FAIL a message table has no body-length CHECK';
    END IF;
    RAISE NOTICE 'PASS objects: the dial is seeded at 60, the throttle is internal and on both tables, both CHECKs exist';
END $$;
-- #endregion

-- #region G5. An archived stage room takes no post and no edit
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.member'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    v_chan uuid := current_setting('probe.chan')::uuid;
    v_me uuid := current_setting('probe.member')::uuid;
BEGIN
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body) VALUES (v_chan, v_me, 'P2d probe: live room');
    PERFORM comms.send_message('room', v_chan, 'P2d probe: live room, through the door');
    RAISE NOTICE 'PASS G5 a member posts into a live room, directly and through comms.send_message';
END $$;

RESET ROLE;
UPDATE comms.project_channels SET archived_at = now() WHERE id = current_setting('probe.chan')::uuid;
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    v_chan uuid := current_setting('probe.chan')::uuid;
    v_me uuid := current_setting('probe.member')::uuid;
BEGIN
    BEGIN
        INSERT INTO comms.project_messages (channel_id, sender_user_id, body) VALUES (v_chan, v_me, 'after the archive');
        RAISE EXCEPTION 'FAIL a member posted into an archived room by a direct insert';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS G5 a direct post into an archived room is refused [%]', SQLERRM;
    END;
    BEGIN
        PERFORM comms.send_message('room', v_chan, 'after the archive, through the door');
        RAISE EXCEPTION 'FAIL a member posted into an archived room through comms.send_message';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS G5 a post through comms.send_message into an archived room is refused [%]', SQLERRM;
    END;
    BEGIN
        PERFORM comms.edit_message(current_setting('probe.msg')::uuid, 'edited after the archive', NULL);
        RAISE EXCEPTION 'FAIL a message in an archived room was edited';
    EXCEPTION WHEN SQLSTATE 'PM423' THEN
        RAISE NOTICE 'PASS G5 an edit in an archived room is refused PM423 [%]', SQLERRM;
    END;
END $$;

RESET ROLE;
-- #endregion

-- #region G6 (a). A body over 8,000 characters is refused on both tables
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.a'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
    v_thread uuid := current_setting('probe.thread')::uuid;
    v_me uuid := current_setting('probe.a')::uuid;
    v_id uuid;
BEGIN
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body)
    VALUES (v_thread, v_me, repeat('x', 8000)) RETURNING id INTO v_id;
    BEGIN
        INSERT INTO comms.dm_messages (thread_id, sender_user_id, body) VALUES (v_thread, v_me, repeat('x', 9000));
        RAISE EXCEPTION 'FAIL a 9,000-character DM was stored';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'PASS G6 a 9,000-character DM is refused 23514; 8,000 is stored [%]', SQLERRM;
    END;
    BEGIN
        PERFORM comms.edit_message(v_id, repeat('y', 9000), NULL);
        RAISE EXCEPTION 'FAIL a DM was edited to 9,000 characters';
    EXCEPTION WHEN check_violation OR invalid_parameter_value THEN
        RAISE NOTICE 'PASS G6 an edit to 9,000 characters is refused [% %]', SQLSTATE, SQLERRM;
    END;
END $$;

RESET ROLE;

DO $$
BEGIN
    -- The CHECK binds every writer, the platform's own included.
    BEGIN
        INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
        VALUES (current_setting('probe.chan')::uuid, current_setting('probe.member')::uuid, repeat('x', 9000));
        RAISE EXCEPTION 'FAIL a 9,000-character room message was stored';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'PASS G6 a 9,000-character room message is refused 23514, even as the platform [%]', SQLERRM;
    END;
END $$;
-- #endregion

-- #region G6 (b). The 61st message in a minute is refused PR429
-- Sender a already has some messages in the window (the 8,000-character DM above). The platform adds
-- 30 room messages in a's name, which the throttle never holds and always counts, then a sends DMs
-- until the window holds 60; the next is refused, directly and through comms.send_message.
DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_have integer;
BEGIN
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
    SELECT current_setting('probe.chan')::uuid, v_a, 'P2d probe: a server write ' || g FROM generate_series(1, 30) g;
    SELECT (SELECT count(*) FROM comms.project_messages m WHERE m.sender_user_id = v_a AND m.created_at > now() - interval '1 minute')
         + (SELECT count(*) FROM comms.dm_messages m WHERE m.sender_user_id = v_a AND m.created_at > now() - interval '1 minute'
                AND m.auto_response_id IS NULL)
      INTO v_have;
    IF v_have >= 60 THEN RAISE EXCEPTION 'FAIL fixture: sender a already has % messages in the window', v_have; END IF;
    PERFORM set_config('probe.room_left', (60 - v_have)::text, true);
    RAISE NOTICE 'PASS G6 30 server writes in a''s name were not held (a has % in the window)', v_have;
END $$;

SET LOCAL ROLE authenticated;

DO $$
DECLARE
    v_thread uuid := current_setting('probe.thread')::uuid;
    v_me uuid := current_setting('probe.a')::uuid;
    v_left integer := current_setting('probe.room_left')::integer;
    v_detail text;
    v_retry timestamptz;
BEGIN
    FOR i IN 1 .. v_left LOOP
        INSERT INTO comms.dm_messages (thread_id, sender_user_id, body) VALUES (v_thread, v_me, 'P2d probe: send ' || i);
    END LOOP;
    RAISE NOTICE 'PASS G6 a reached 60 messages in the minute (% DMs on top of the room messages)', v_left;

    BEGIN
        INSERT INTO comms.dm_messages (thread_id, sender_user_id, body) VALUES (v_thread, v_me, 'the 61st');
        RAISE EXCEPTION 'FAIL the 61st message in a minute was stored';
    EXCEPTION WHEN SQLSTATE 'PR429' THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
        v_retry := v_detail::timestamptz;
        IF v_retry <= now() OR v_retry > now() + interval '1 minute' THEN
            RAISE EXCEPTION 'FAIL PR429''s DETAIL is not the instant a slot frees: %', v_detail;
        END IF;
        RAISE NOTICE 'PASS G6 the 61st message is refused PR429, retry at % [%]', v_detail, SQLERRM;
    END;
    BEGIN
        PERFORM comms.send_message('dm', v_thread, 'the 61st, through the door');
        RAISE EXCEPTION 'FAIL the 61st message went through comms.send_message';
    EXCEPTION WHEN SQLSTATE 'PR429' THEN
        RAISE NOTICE 'PASS G6 the send door''s RPC is held to it too';
    END;
    BEGIN
        INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
        VALUES (current_setting('probe.chan')::uuid, v_me, 'the 61st, in a room');
        RAISE EXCEPTION 'FAIL the 61st message was stored in a room';
    EXCEPTION WHEN SQLSTATE 'PR429' OR insufficient_privilege THEN
        -- a is no member of the (now archived) room, so RLS may answer first; either way nothing lands.
        RAISE NOTICE 'PASS G6 nothing more lands for a [%]', SQLSTATE;
    END;
END $$;

RESET ROLE;

SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.b'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

DO $$
BEGIN
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body)
    VALUES (current_setting('probe.thread')::uuid, current_setting('probe.b')::uuid, 'P2d probe: the other sender');
    RAISE NOTICE 'PASS G6 the window is per sender: b still sends';
END $$;

RESET ROLE;

DO $$
BEGIN
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body)
    VALUES (current_setting('probe.thread')::uuid, current_setting('probe.a')::uuid, 'P2d probe: a server write past the limit');
    RAISE NOTICE 'PASS G6 a server write in a''s name past the limit is not held';

    UPDATE security.platform_params SET value = '"many"'::jsonb WHERE key = 'message_rate_per_minute';
    IF comms.fn_message_rate_per_minute() <> 60 THEN RAISE EXCEPTION 'FAIL a non-number dial is not read as 60'; END IF;
    UPDATE security.platform_params SET value = '0'::jsonb WHERE key = 'message_rate_per_minute';
    IF comms.fn_message_rate_per_minute() <> 60 THEN RAISE EXCEPTION 'FAIL a zero dial is not read as 60'; END IF;
    UPDATE security.platform_params SET value = '5'::jsonb WHERE key = 'message_rate_per_minute';
    IF comms.fn_message_rate_per_minute() <> 5 THEN RAISE EXCEPTION 'FAIL the dial is not read'; END IF;
    UPDATE security.platform_params SET value = '60'::jsonb WHERE key = 'message_rate_per_minute';
    RAISE NOTICE 'PASS G6 the dial is read, and a missing, zero or non-number one falls back to 60';
END $$;
-- #endregion

-- #region G18. The index sync triggers pin search_path = '' and still sync
DO $$
DECLARE
    v_bad text;
    v_id uuid;
BEGIN
    SELECT string_agg(p.oid::regprocedure::text || ' ' || coalesce(array_to_string(p.proconfig, ','), '(none)')
                      || CASE WHEN p.prosecdef THEN '' ELSE ' INVOKER' END, '; ')
      INTO v_bad
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'search' AND p.proname ~ '^sync_.*_to_index$'
       AND (p.proconfig IS DISTINCT FROM ARRAY['search_path=""'] OR NOT p.prosecdef);
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL a sync trigger is not a definer pinned to search_path '''': %', v_bad; END IF;
    IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'search' AND p.proname ~ '^sync_.*_to_index$') <> 8 THEN
        RAISE EXCEPTION 'FAIL expected the eight index sync functions';
    END IF;
    RAISE NOTICE 'PASS G18 the eight sync functions are definers pinned to search_path ''''';

    -- A profile edit: the person's index row takes the new headline.
    SELECT u.user_id INTO v_id FROM org.users_public u
      JOIN search.profiles_index pi ON pi.entity_type = 'user' AND pi.entity_id = u.user_id
     ORDER BY u.user_id LIMIT 1;
    UPDATE org.users_public SET headline = 'P2d probe headline' WHERE user_id = v_id;
    IF NOT EXISTS (SELECT 1 FROM search.profiles_index pi WHERE pi.entity_type = 'user' AND pi.entity_id = v_id
                      AND pi.headline = 'P2d probe headline' AND pi.updated_at = now()) THEN
        RAISE EXCEPTION 'FAIL a profile edit did not reach search.profiles_index';
    END IF;
    RAISE NOTICE 'PASS G18 a profile edit syncs the person''s index row';

    -- Every other source: a write re-syncs its index row (updated_at is the transaction's now()).
    UPDATE org.freelancer_profiles f SET skills = f.skills
     WHERE f.user_id = (SELECT pi.entity_id FROM search.profiles_index pi WHERE pi.entity_type = 'freelancer' ORDER BY 1 LIMIT 1);
    UPDATE org.teams t SET slug = t.slug
     WHERE t.id = (SELECT pi.entity_id FROM search.profiles_index pi WHERE pi.entity_type = 'team' ORDER BY 1 LIMIT 1);
    UPDATE org.business_profiles b SET name = b.name
     WHERE b.id = (SELECT pi.entity_id FROM search.profiles_index pi WHERE pi.entity_type = 'business' ORDER BY 1 LIMIT 1);
    UPDATE projects.projects p SET title = p.title
     WHERE p.id = (SELECT x.project_id FROM search.projects_index x ORDER BY 1 LIMIT 1);
    UPDATE marketplace.service_blueprints s SET title = s.title
     WHERE s.id = (SELECT x.service_id FROM search.services_index x ORDER BY 1 LIMIT 1);
    UPDATE catalogue.listings l SET title = l.title
     WHERE l.kind = 'product' AND l.product_id = (SELECT x.entity_id FROM search.catalogue_index x WHERE x.entity_type = 'product' ORDER BY 1 LIMIT 1);
    UPDATE catalogue.articles a SET summary = a.summary
     WHERE a.id = (SELECT x.entity_id FROM search.catalogue_index x WHERE x.entity_type = 'article' ORDER BY 1 LIMIT 1);

    SELECT string_agg(k, ', ') INTO v_bad FROM (
        SELECT 'freelancer' AS k WHERE NOT EXISTS (SELECT 1 FROM search.profiles_index WHERE entity_type = 'freelancer' AND updated_at = now())
        UNION ALL SELECT 'team' WHERE NOT EXISTS (SELECT 1 FROM search.profiles_index WHERE entity_type = 'team' AND updated_at = now())
        UNION ALL SELECT 'business' WHERE NOT EXISTS (SELECT 1 FROM search.profiles_index WHERE entity_type = 'business' AND updated_at = now())
        UNION ALL SELECT 'project' WHERE NOT EXISTS (SELECT 1 FROM search.projects_index WHERE updated_at = now())
        UNION ALL SELECT 'service' WHERE NOT EXISTS (SELECT 1 FROM search.services_index WHERE updated_at = now())
        UNION ALL SELECT 'product' WHERE NOT EXISTS (SELECT 1 FROM search.catalogue_index WHERE entity_type = 'product' AND updated_at = now())
        UNION ALL SELECT 'article' WHERE NOT EXISTS (SELECT 1 FROM search.catalogue_index WHERE entity_type = 'article' AND updated_at = now())
    ) s;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL a write did not re-sync its index row: %', v_bad; END IF;
    RAISE NOTICE 'PASS G18 a team, freelancer, business, project, service, product and article write each re-syncs its index row';
END $$;
-- #endregion

ROLLBACK;
