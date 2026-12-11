-- =============================================================================================
-- Probe: a block between two people (Decision #749, PJ-78; #402 (e) closed).
--
-- THE DEFECT (2026-12-11): the platform had no blocking, so files.set_item_access granted a file to
-- anyone on Projective and nothing let a person stop someone reaching them; #570 deferred the check.
--
-- What is asserted:
--   1. org.block_person stores one live block, revokes the person grants between the two both ways
--      (stamped, never deleted) and removes each one's follow of the other; a second press is a no-op.
--   2. A person grant to someone in a block pair is refused BOTH ways with PB403: the blocker is named
--      and told how to undo it (HINT blocked_by_you), the other reads a neutral sentence that never says
--      "block" (HINT unavailable).
--   3. The one-to-one conversation closes both ways: a new one does not open, and an open one takes no
--      new message (comms.send_message and a direct insert); what was said stays readable.
--   4. The blocked person's follow is refused (PB403); a project invitation from the blocker is refused.
--   5. A shared project's room is unaffected: both still post in it (#749 (B)).
--   6. The blocker reads their block; the blocked person reads nothing; the predicate and the refusal
--      have no client grant; the three doors are `authenticated`'s and not `anon`'s; every door the
--      rulings name calls the one refusal.
--   7. Unblocking restores the grant, the conversation and the follow; the row is kept, lifted; a block
--      the other person still holds keeps the pair blocked.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/person_blocks.sql
-- Fixtures are discovered from the seed (deno task db:reset); no ids are hard-coded.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- #region 0. Helpers and fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.u(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key)::uuid;
$$;

CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- Run one statement as a person; answer 'none', or 'SQLSTATE|HINT|MESSAGE' of its refusal. The
-- statement's writes stand when it succeeds and roll back when it is refused.
CREATE FUNCTION pg_temp.try(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_msg text;
    v_hint text;
BEGIN
    PERFORM pg_temp.act(p_uid);
    EXECUTE p_sql;
    RETURN 'none';
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    RETURN v_state || '|' || COALESCE(v_hint, '') || '|' || v_msg;
END $$;

-- A person grant of `p_item` to `p_to`, as `p_as`, keeping the file on Specific people.
CREATE FUNCTION pg_temp.grant_sql(p_item uuid, p_to uuid) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.format(
        'SELECT files.set_item_access(%L::uuid, ''restricted'', NULL, %L::jsonb)',
        p_item, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('kind', 'user', 'id', p_to, 'role', 'viewer')));
$$;

CREATE FUNCTION pg_temp.live_grant(p_item uuid, p_to uuid) RETURNS boolean LANGUAGE sql AS $$
    SELECT EXISTS (SELECT 1 FROM files.item_grants g
                    WHERE g.item_id = p_item AND g.grantee_kind = 'user' AND g.grantee_id = p_to
                      AND g.revoked_at IS NULL);
$$;

CREATE FUNCTION pg_temp.follows(p_from uuid, p_to uuid) RETURNS boolean LANGUAGE sql AS $$
    SELECT EXISTS (SELECT 1 FROM org.profile_follows f
                    WHERE f.follower_user_id = p_from AND f.target_entity_type = 'user' AND f.target_entity_id = p_to);
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;

DO $$
DECLARE
    v_room uuid;
    v_project uuid;
    v_a uuid;
    v_b uuid;
    v_c uuid;
    v_file_a uuid := gen_random_uuid();
    v_file_b uuid := gen_random_uuid();
BEGIN
    PERFORM pg_temp.ok(pg_catalog.now() < pg_catalog.statement_timestamp(),
        'the probe runs inside its own transaction');

    -- A live whole-project room whose owner (A, an adult) shares it with another adult reader (B).
    SELECT c.id, p.id, p.owner_user_id, r.user_id INTO v_room, v_project, v_a, v_b
      FROM comms.project_channels c
      JOIN projects.projects p ON p.id = c.project_id
      CROSS JOIN LATERAL comms.fn_channel_reader_ids(c.id) r
     WHERE c.stage_id IS NULL AND c.archived_at IS NULL
       AND p.archived_at IS NULL AND p.status NOT IN ('archived', 'cancelled', 'completed')
       AND r.user_id <> p.owner_user_id
       AND NOT org.fn_is_minor(p.owner_user_id) AND NOT org.fn_is_minor(r.user_id)
       AND EXISTS (SELECT 1 FROM org.users_public u WHERE u.user_id = r.user_id)
     ORDER BY p.id, c.id, r.user_id
     LIMIT 1;
    IF v_room IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: no fixture: need a live project room shared by two adults (deno task db:reset)';
    END IF;
    -- C: an adult with no conversation with A yet, so opening one is a NEW conversation.
    SELECT u.user_id INTO v_c FROM org.users_public u
     WHERE u.user_id NOT IN (v_a, v_b) AND NOT org.fn_is_minor(u.user_id)
       AND NOT EXISTS (
           SELECT 1 FROM comms.dm_threads t
             JOIN comms.dm_participants p1 ON p1.thread_id = t.id AND p1.user_id = v_a
             JOIN comms.dm_participants p2 ON p2.thread_id = t.id AND p2.user_id = u.user_id
            WHERE t.kind IN ('dm', 'service_inquiry'))
     ORDER BY u.user_id LIMIT 1;
    IF v_c IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: no fixture: need an adult with no conversation with A'; END IF;

    -- No block in the seed touches these three.
    DELETE FROM org.person_blocks b
     WHERE b.blocker_user_id IN (v_a, v_b, v_c) OR b.blocked_user_id IN (v_a, v_b, v_c);

    INSERT INTO files.items (id, owner_user_id, bucket_id, storage_path, display_name, original_name,
                             mime_type, size_bytes, status, visibility, source, owner_type)
    SELECT f.id, f.owner, 'personal', f.owner || '/' || f.name, f.name, f.name, 'application/pdf', 1024,
           'uploaded', 'restricted', 'supabase', 'user'
      FROM (VALUES (v_file_a, v_a, 'probe-block-a.pdf'), (v_file_b, v_b, 'probe-block-b.pdf')) AS f (id, owner, name);

    PERFORM pg_catalog.set_config('probe.room', v_room::text, true);
    PERFORM pg_catalog.set_config('probe.project', v_project::text, true);
    PERFORM pg_catalog.set_config('probe.a', v_a::text, true);
    PERFORM pg_catalog.set_config('probe.b', v_b::text, true);
    PERFORM pg_catalog.set_config('probe.c', v_c::text, true);
    PERFORM pg_catalog.set_config('probe.file_a', v_file_a::text, true);
    PERFORM pg_catalog.set_config('probe.file_b', v_file_b::text, true);
END $$;
-- #endregion

-- #region 1. Before the block: grants, a conversation, follows and the room all work
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_thread jsonb;
BEGIN
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('a'), pg_temp.grant_sql(pg_temp.u('file_a'), pg_temp.u('b'))) = 'none',
        'before a block, A shares a file with B');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_temp.grant_sql(pg_temp.u('file_b'), pg_temp.u('a'))) = 'none',
        'before a block, B shares a file with A');
    PERFORM pg_temp.act(pg_temp.u('a'));
    v_thread := comms.get_or_create_dm_thread(pg_temp.u('b'));
    PERFORM pg_catalog.set_config('probe.thread', v_thread ->> 'thread_id', true);
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'SELECT comms.send_message(''dm'', %L::uuid, ''probe: before the block'')', v_thread ->> 'thread_id')) = 'none',
        'before a block, B writes to A in their conversation');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('a'), pg_catalog.format(
        'INSERT INTO org.profile_follows (follower_user_id, target_entity_type, target_entity_id) VALUES (%L, ''user'', %L) ON CONFLICT DO NOTHING',
        pg_temp.u('a'), pg_temp.u('b'))) = 'none', 'before a block, A follows B');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'INSERT INTO org.profile_follows (follower_user_id, target_entity_type, target_entity_id) VALUES (%L, ''user'', %L) ON CONFLICT DO NOTHING',
        pg_temp.u('b'), pg_temp.u('a'))) = 'none', 'before a block, B follows A');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'SELECT comms.send_message(''room'', %L::uuid, ''probe: in the room before'')', pg_temp.u('room'))) = 'none',
        'before a block, B posts in the shared project room');
END $$;
RESET ROLE;
-- #endregion

-- #region 2. A blocks B: one live block; grants revoked and follows removed both ways
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_answer jsonb;
    v_again jsonb;
BEGIN
    PERFORM pg_temp.act(pg_temp.u('a'));
    v_answer := org.block_person(pg_temp.u('b'));
    PERFORM pg_temp.ok((v_answer ->> 'blocked')::boolean AND (v_answer ->> 'revokedGrants')::int >= 2
        AND (v_answer ->> 'removedFollows')::int = 2,
        '(C) blocking revokes the two person grants and removes the two follows between them');
    v_again := org.block_person(pg_temp.u('b'));
    PERFORM pg_temp.ok(v_again ->> 'blockedAt' = v_answer ->> 'blockedAt' AND (v_again ->> 'revokedGrants')::int = 0,
        'a second press answers the block that stands');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('a'), pg_catalog.format('SELECT org.block_person(%L::uuid)', pg_temp.u('a')))
        LIKE '22023|%', 'nobody blocks themselves');
END $$;
RESET ROLE;

DO $$
BEGIN
    PERFORM pg_temp.ok((SELECT count(*) FROM org.person_blocks b
                         WHERE b.blocker_user_id = pg_temp.u('a') AND b.blocked_user_id = pg_temp.u('b')) = 1,
        'one block row for the pair');
    PERFORM pg_temp.ok(NOT pg_temp.live_grant(pg_temp.u('file_a'), pg_temp.u('b'))
        AND NOT pg_temp.live_grant(pg_temp.u('file_b'), pg_temp.u('a')),
        '(C) neither person grant is live any more');
    PERFORM pg_temp.ok((SELECT count(*) FROM files.item_grants g
                         WHERE g.item_id IN (pg_temp.u('file_a'), pg_temp.u('file_b')) AND g.revoked_at IS NOT NULL
                           AND g.revoked_by = pg_temp.u('a')) = 2,
        '(C) the revoked grants are kept, stamped with who blocked');
    PERFORM pg_temp.ok(NOT pg_temp.follows(pg_temp.u('a'), pg_temp.u('b')) AND NOT pg_temp.follows(pg_temp.u('b'), pg_temp.u('a')),
        '(C) neither follows the other any more');
END $$;
-- #endregion

-- #region 3. PJ-78: a person grant in a block pair is refused both ways; the blocker named, the other neutral
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_mine text;
    v_theirs text;
BEGIN
    v_mine := pg_temp.try(pg_temp.u('a'), pg_temp.grant_sql(pg_temp.u('file_a'), pg_temp.u('b')));
    PERFORM pg_temp.ok(v_mine LIKE 'PB403|blocked_by_you|You blocked % Unblock them to share files with them.',
        'PJ-78: the blocker''s grant to the person they blocked is refused, and says why and how to undo it');
    v_theirs := pg_temp.try(pg_temp.u('b'), pg_temp.grant_sql(pg_temp.u('file_b'), pg_temp.u('a')));
    PERFORM pg_temp.ok(v_theirs = 'PB403|unavailable|You can''t share this file with this person.',
        'PJ-78: the blocked person''s grant to the blocker is refused, neutrally');
    PERFORM pg_temp.ok(v_theirs NOT ILIKE '%block%', '(D) the blocked person is never told they were blocked');
    PERFORM pg_temp.ok(NOT pg_temp.live_grant(pg_temp.u('file_a'), pg_temp.u('b'))
        AND NOT pg_temp.live_grant(pg_temp.u('file_b'), pg_temp.u('a')), 'neither refused grant was written');
END $$;
RESET ROLE;
-- #endregion

-- #region 4. The conversation closes both ways; the follow and an invitation are refused
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_said bigint;
BEGIN
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'SELECT comms.send_message(''dm'', %L::uuid, ''probe: after the block'')', pg_temp.u('thread')))
        = 'PB403|unavailable|You can''t message this person.',
        '(A) the blocked person cannot write in the open conversation, and is told neutrally');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('a'), pg_catalog.format(
        'SELECT comms.send_message(''dm'', %L::uuid, ''probe: after the block'')', pg_temp.u('thread')))
        LIKE 'PB403|blocked_by_you|You blocked % Unblock them to message them.',
        '(A) the blocker cannot write in it either, and is told why');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'INSERT INTO comms.dm_messages (thread_id, sender_user_id, body) VALUES (%L, %L, ''probe: direct'')',
        pg_temp.u('thread'), pg_temp.u('b'))) LIKE 'PB403|%' OR pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'INSERT INTO comms.dm_messages (thread_id, sender_user_id, body) VALUES (%L, %L, ''probe: direct'')',
        pg_temp.u('thread'), pg_temp.u('b'))) LIKE '42501|%',
        '(A) a direct insert is refused too (the floor, or no client write)');
    PERFORM pg_temp.act(pg_temp.u('b'));
    SELECT count(*) INTO v_said FROM comms.dm_messages m WHERE m.thread_id = pg_temp.u('thread');
    PERFORM pg_temp.ok(v_said >= 1, '(A) what was said stays readable to the blocked person');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'SELECT comms.get_or_create_dm_thread(%L::uuid)', pg_temp.u('a'))) = 'none',
        '(A) reopening the conversation that exists answers it, to read');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'INSERT INTO org.profile_follows (follower_user_id, target_entity_type, target_entity_id) VALUES (%L, ''user'', %L)',
        pg_temp.u('b'), pg_temp.u('a'))) = 'PB403|unavailable|You can''t follow this person.',
        '(A) the blocked person''s follow is refused');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('a'), pg_catalog.format(
        'SELECT projects.invite_to_project(%L::uuid, NULL, %L::uuid, ''member'')', pg_temp.u('project'), pg_temp.u('b')))
        LIKE 'PB403|blocked_by_you|%', '(A) the blocker cannot invite the person they blocked to a project');
END $$;
RESET ROLE;

-- A new conversation does not open: A blocks C (who has none with A); C cannot open one, nor can A.
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.u('a'));
    PERFORM org.block_person(pg_temp.u('c'));
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('c'), pg_catalog.format(
        'SELECT comms.get_or_create_dm_thread(%L::uuid)', pg_temp.u('a'))) = 'PB403|unavailable|You can''t message this person.',
        '(A) the blocked person cannot open a conversation with the blocker');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('a'), pg_catalog.format(
        'SELECT comms.get_or_create_dm_thread(%L::uuid)', pg_temp.u('c'))) LIKE 'PB403|blocked_by_you|%',
        '(A) nor can the blocker open one');
    PERFORM org.unblock_person(pg_temp.u('c'));
END $$;
RESET ROLE;
-- #endregion

-- #region 5. A shared project's room is unaffected
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'SELECT comms.send_message(''room'', %L::uuid, ''probe: in the room after'')', pg_temp.u('room'))) = 'none',
        '(B) the blocked person still posts in the shared project room');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('a'), pg_catalog.format(
        'SELECT comms.send_message(''room'', %L::uuid, ''probe: in the room after'')', pg_temp.u('room'))) = 'none',
        '(B) the blocker still posts in the shared project room');
END $$;
RESET ROLE;
-- #endregion

-- #region 6. Who reads a block; who may call what; every door calls the one refusal
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_n bigint;
    v_list jsonb;
BEGIN
    PERFORM pg_temp.act(pg_temp.u('a'));
    SELECT count(*) INTO v_n FROM org.person_blocks b WHERE b.blocked_user_id = pg_temp.u('b');
    PERFORM pg_temp.ok(v_n = 1, '(D) the blocker reads their block');
    v_list := org.list_blocked_people();
    PERFORM pg_temp.ok(v_list @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('userId', pg_temp.u('b'))),
        '(E) the blocker''s Blocked people list names the person');
    PERFORM pg_temp.act(pg_temp.u('b'));
    SELECT count(*) INTO v_n FROM org.person_blocks b;
    PERFORM pg_temp.ok(v_n = 0, '(D) the blocked person reads no block made on them');
    PERFORM pg_temp.ok(NOT (org.list_blocked_people() @> pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('userId', pg_temp.u('a')))), '(D) nor finds the blocker in their own list');
END $$;
RESET ROLE;

DO $$
DECLARE
    v_door text;
BEGIN
    PERFORM pg_temp.ok(NOT has_function_privilege('authenticated', 'org.is_blocked(uuid, uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'org.fn_refuse_if_blocked(uuid, uuid, text, uuid)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'org.is_blocked(uuid, uuid)', 'EXECUTE'),
        '(D) nobody can ask the predicate or the refusal "has this person blocked me"');
    PERFORM pg_temp.ok(has_function_privilege('authenticated', 'org.block_person(uuid)', 'EXECUTE')
        AND has_function_privilege('authenticated', 'org.unblock_person(uuid)', 'EXECUTE')
        AND has_function_privilege('authenticated', 'org.list_blocked_people()', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'org.block_person(uuid)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'org.list_blocked_people()', 'EXECUTE'),
        'the three doors are a signed-in person''s, never a guest''s');
    PERFORM pg_temp.ok(NOT has_table_privilege('authenticated', 'org.person_blocks', 'INSERT')
        AND NOT has_table_privilege('authenticated', 'org.person_blocks', 'UPDATE')
        AND NOT has_table_privilege('authenticated', 'org.person_blocks', 'DELETE')
        AND NOT has_table_privilege('anon', 'org.person_blocks', 'SELECT'),
        'no client writes a block row; a guest reads none');
    FOREACH v_door IN ARRAY ARRAY[
        'files.set_item_access', 'comms.get_or_create_dm_thread', 'comms.trg_dm_block_shield',
        'org.tg_refuse_blocked_follow', 'projects.invite_to_project', 'org.invite_workspace_member',
        'projects.apply_to_project', 'projects.apply_to_seat', 'marketplace.request_quote'
    ] LOOP
        PERFORM pg_temp.ok(EXISTS (
            SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname || '.' || p.proname = v_door AND p.prosrc LIKE '%org.fn_refuse_if_blocked%'),
            pg_catalog.format('(A) %s calls the one block refusal', v_door));
    END LOOP;
END $$;
-- #endregion

-- #region 7. Unblocking restores the grant, the conversation and the follow
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.u('a'));
    PERFORM pg_temp.ok(NOT (org.unblock_person(pg_temp.u('b')) ->> 'blocked')::boolean, 'A unblocks B');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('a'), pg_temp.grant_sql(pg_temp.u('file_a'), pg_temp.u('b'))) = 'none',
        'PJ-78: after unblocking, A shares the file with B again');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_temp.grant_sql(pg_temp.u('file_b'), pg_temp.u('a'))) = 'none',
        'PJ-78: after unblocking, B shares a file with A again');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'SELECT comms.send_message(''dm'', %L::uuid, ''probe: after unblocking'')', pg_temp.u('thread'))) = 'none',
        'after unblocking, B writes in the conversation again');
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('b'), pg_catalog.format(
        'INSERT INTO org.profile_follows (follower_user_id, target_entity_type, target_entity_id) VALUES (%L, ''user'', %L)',
        pg_temp.u('b'), pg_temp.u('a'))) = 'none', 'after unblocking, B can follow A again');
END $$;
RESET ROLE;

DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.live_grant(pg_temp.u('file_a'), pg_temp.u('b')) AND pg_temp.live_grant(pg_temp.u('file_b'), pg_temp.u('a')),
        'both grants are live again');
    PERFORM pg_temp.ok((SELECT count(*) FROM org.person_blocks b
                         WHERE b.blocker_user_id = pg_temp.u('a') AND b.blocked_user_id = pg_temp.u('b')
                           AND b.lifted_at IS NOT NULL) = 1
        AND NOT org.is_blocked(pg_temp.u('a'), pg_temp.u('b')),
        'the block row is kept, lifted, and the pair is no longer blocked');
END $$;

-- A block the other person holds still stands when one side unblocks.
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.u('b'));
    PERFORM org.block_person(pg_temp.u('a'));
    PERFORM pg_temp.act(pg_temp.u('a'));
    PERFORM org.unblock_person(pg_temp.u('b'));
    PERFORM pg_temp.ok(pg_temp.try(pg_temp.u('a'), pg_temp.grant_sql(pg_temp.u('file_a'), pg_temp.u('c'))) = 'none'
        AND pg_temp.try(pg_temp.u('a'), pg_catalog.format(
            'SELECT comms.send_message(''dm'', %L::uuid, ''probe: one side'')', pg_temp.u('thread')))
            = 'PB403|unavailable|You can''t message this person.',
        'a block B holds still closes the conversation when A unblocks, and A is told neutrally');
END $$;
RESET ROLE;
-- #endregion

ROLLBACK;
