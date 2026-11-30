-- =============================================================================================
-- Probe: chat actions persist (COMMS MS5; CAS M12, M13, M16; Decision #339, ruling N3 (d); #308 (a);
-- #306; SEC L7). Delete-for-me, its narrow restore, and reactions written to the database.
--
--   1. comms.set_dm_deleted writes exactly the caller's own participant deleted_at (and nothing else
--      on the row), is idempotent, refuses a person who is not in the thread (42501), a missing
--      answer (22023) and an entity channel (22023: leaving a channel means leaving its workspace).
--   2. A deleted one-to-one conversation (dm, service_inquiry) comes back for the person who deleted
--      it with the next message the other person sends, and they are told about that message. Opening
--      the pair's conversation again (comms.get_or_create_dm_thread) restores it for the opener only.
--      "Undo" (p_deleted = false) restores a one-to-one conversation.
--   3. A group never comes back by itself: a message from another member leaves it deleted, the member
--      cannot undo it (22023), and being added back (comms.add_dm_thread_members) restores it.
--   4. A channel never restores a departed member, whoever writes in it.
--   5. Reactions: one of REACTION_EMOJI (anything else is 23514), as oneself on a message one can
--      read (RLS refuses the rest), and removable only by their author.
--   6. A reaction to someone else's message tells its author with message.reaction: in-app, title
--      only (an empty body and payload), collapsed per message, linked to the conversation. Not told:
--      one's own message, a muted thread, a backdated reaction. Never raises.
--   7. Every add and every removal stamps its message in comms.message_reaction_changes, in its own
--      thread or room, at the transaction's now() and never back; readers of the message read the
--      stamp, nobody else does, and no client writes one (PRD-E20, the long-poll's reaction keyset).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/chat_actions.sql
--
-- A clean run prints only `ok` notices; any gap raises `PROBE FAIL: …` and aborts.
-- =============================================================================================
\set ON_ERROR_STOP on
\set QUIET on

BEGIN;

-- #region 0. Helpers and fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

-- Act as a signed-in person, or as the probe again.
CREATE FUNCTION pg_temp.act_as(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    SELECT set_config('role', 'authenticated', true);
$$;
CREATE FUNCTION pg_temp.act_as_probe() RETURNS void LANGUAGE sql AS $$
    SELECT set_config('role', 'postgres', true);
    SELECT set_config('request.jwt.claims', '', true);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.act_as(uuid), pg_temp.act_as_probe() TO authenticated;

-- Run one statement as a person; answer '' when it succeeds, else its SQLSTATE.
CREATE FUNCTION pg_temp.state_as(p_user uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.act_as(p_user);
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        PERFORM pg_temp.act_as_probe();
        RETURN SQLSTATE;
    END;
    PERFORM pg_temp.act_as_probe();
    RETURN '';
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.state_as(uuid, text) TO authenticated;

-- One person's participant row in one thread.
CREATE FUNCTION pg_temp.row_of(p_thread uuid, p_user uuid) RETURNS comms.dm_participants LANGUAGE sql AS $$
    SELECT * FROM comms.dm_participants p WHERE p.thread_id = p_thread AND p.user_id = p_user;
$$;

-- One person's live notices of one type.
CREATE FUNCTION pg_temp.notices(p_user uuid, p_type text) RETURNS SETOF comms.notifications LANGUAGE sql AS $$
    SELECT * FROM comms.notifications n
     WHERE n.user_id = p_user AND n.type = p_type AND n.archived_at IS NULL
     ORDER BY n.created_at, n.id;
$$;

-- Some checks run while acting as a person, so the helpers are theirs to call too.
GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.row_of(uuid, uuid), pg_temp.notices(uuid, text) TO authenticated;

DO $$
DECLARE
    v_dm uuid;
    v_a uuid;
    v_b uuid;
    v_c uuid;
BEGIN
    SELECT p.thread_id INTO v_dm
      FROM comms.dm_participants p JOIN comms.dm_threads t ON t.id = p.thread_id
     WHERE t.kind = 'dm' AND p.deleted_at IS NULL
     GROUP BY p.thread_id HAVING count(*) = 2 ORDER BY p.thread_id LIMIT 1;
    PERFORM pg_temp.ok(v_dm IS NOT NULL, 'fixture: a seeded two-person DM (deno task db:reset)');
    SELECT min(p.user_id::text)::uuid, max(p.user_id::text)::uuid INTO v_a, v_b
      FROM comms.dm_participants p WHERE p.thread_id = v_dm;
    PERFORM pg_temp.ok(comms.fn_dm_allowed(v_a, v_b), 'fixture: the seeded DM pair may message');

    SELECT u.user_id INTO v_c FROM org.users_public u
     WHERE u.user_id NOT IN (v_a, v_b) AND comms.fn_dm_allowed(v_a, u.user_id) AND comms.fn_dm_allowed(v_b, u.user_id)
     ORDER BY u.user_id LIMIT 1;
    PERFORM pg_temp.ok(v_c IS NOT NULL, 'fixture: a third person both may message');

    -- Clean slate: in-app on, no quiet hours, snooze, category rows, type mutes or auto-reply; the DM
    -- unmuted and undeleted for both; every live message notice archived, so nothing seeded collapses
    -- into what this writes.
    UPDATE comms.notification_prefs
       SET in_app = true, push = false, sms = false, quiet_hours_enabled = false, quiet_hours = NULL,
           muted_until = NULL, digest_frequency = 'off', auto_responses_enabled = false
     WHERE user_id IN (v_a, v_b, v_c);
    DELETE FROM comms.notification_category_prefs WHERE user_id IN (v_a, v_b, v_c);
    DELETE FROM comms.notification_type_mutes WHERE user_id IN (v_a, v_b, v_c);
    UPDATE comms.dm_participants SET is_muted = false, deleted_at = NULL WHERE thread_id = v_dm;
    UPDATE comms.notifications SET archived_at = now() WHERE type LIKE 'message.%' AND archived_at IS NULL;

    PERFORM set_config('probe.dm', v_dm::text, true);
    PERFORM set_config('probe.a', v_a::text, true);
    PERFORM set_config('probe.b', v_b::text, true);
    PERFORM set_config('probe.c', v_c::text, true);
END $$;
-- #endregion

-- #region 1. set_dm_deleted: the caller's own row, and nothing else
DO $$
DECLARE
    v_dm uuid := current_setting('probe.dm')::uuid;
    v_a uuid := current_setting('probe.a')::uuid;
    v_b uuid := current_setting('probe.b')::uuid;
    v_c uuid := current_setting('probe.c')::uuid;
    v_before_a comms.dm_participants := pg_temp.row_of(v_dm, v_a);
    v_before_b comms.dm_participants := pg_temp.row_of(v_dm, v_b);
    v_after_a comms.dm_participants;
    v_answer boolean;
BEGIN
    PERFORM pg_temp.act_as(v_a);
    v_answer := comms.set_dm_deleted(v_dm, true);
    PERFORM pg_temp.ok(NOT comms.is_dm_participant(v_dm), 'deleted for A: A is no longer in the conversation');
    PERFORM pg_temp.act_as_probe();
    v_after_a := pg_temp.row_of(v_dm, v_a);

    PERFORM pg_temp.ok(v_answer AND v_after_a.deleted_at IS NOT NULL, 'set_dm_deleted(true) writes A''s deleted_at');
    PERFORM pg_temp.ok(
        v_after_a.is_muted IS NOT DISTINCT FROM v_before_a.is_muted
        AND v_after_a.is_starred IS NOT DISTINCT FROM v_before_a.is_starred
        AND v_after_a.inbox_folder IS NOT DISTINCT FROM v_before_a.inbox_folder
        AND v_after_a.last_read_at IS NOT DISTINCT FROM v_before_a.last_read_at
        AND v_after_a.joined_at IS NOT DISTINCT FROM v_before_a.joined_at,
        'it changes nothing else on A''s row');
    PERFORM pg_temp.ok(pg_temp.row_of(v_dm, v_b) IS NOT DISTINCT FROM v_before_b, 'it touches only the caller''s row: B''s is unchanged');

    PERFORM pg_temp.ok(pg_temp.state_as(v_a, format('SELECT comms.set_dm_deleted(%L, true)', v_dm)) = ''
        AND (pg_temp.row_of(v_dm, v_a)).deleted_at = v_after_a.deleted_at,
        'deleting again is a no-op that keeps the first deletion''s time');
    PERFORM pg_temp.ok(pg_temp.state_as(v_c, format('SELECT comms.set_dm_deleted(%L, true)', v_dm)) = '42501',
        'a person who is not in the conversation is refused (42501)');
    PERFORM pg_temp.ok(pg_temp.state_as(v_b, format('SELECT comms.set_dm_deleted(%L, NULL)', v_dm)) = '22023',
        'a missing answer is refused (22023)');
    PERFORM pg_temp.ok(pg_temp.state_as(v_b, format('SELECT comms.set_dm_deleted(%L, true)', gen_random_uuid())) = '42501',
        'an unknown thread is refused (42501)');

    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('role', 'anon', true);
    BEGIN
        PERFORM comms.set_dm_deleted(v_dm, true);
        RAISE EXCEPTION 'PROBE FAIL: a guest reached set_dm_deleted';
    EXCEPTION WHEN insufficient_privilege THEN
        PERFORM set_config('role', 'postgres', true);
        RAISE NOTICE 'ok  a guest holds no EXECUTE on set_dm_deleted (42501)';
    END;
    PERFORM set_config('role', 'postgres', true);
END $$;
-- #endregion

-- #region 2. A one-to-one conversation comes back with the other person's next message
DO $$
DECLARE
    v_dm uuid := current_setting('probe.dm')::uuid;
    v_a uuid := current_setting('probe.a')::uuid;
    v_b uuid := current_setting('probe.b')::uuid;
    v_ref text := (SELECT t.ref FROM comms.dm_threads t WHERE t.id = current_setting('probe.dm')::uuid);
    v_row comms.dm_participants;
BEGIN
    PERFORM pg_temp.act_as(v_b);
    PERFORM comms.send_message('dm', v_dm, 'Are you still up for Thursday?');
    PERFORM pg_temp.act_as_probe();
    v_row := pg_temp.row_of(v_dm, v_a);
    PERFORM pg_temp.ok(v_row.deleted_at IS NULL, 'B''s next message restores the DM A deleted');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM pg_temp.notices(v_a, 'message.new') n WHERE n.action_url = '/messages/' || v_ref),
        'and A is told about it: the restore lands before the notice');

    -- Undo: a one-to-one conversation may be restored by the person who deleted it.
    PERFORM pg_temp.act_as(v_a);
    PERFORM comms.set_dm_deleted(v_dm, true);
    PERFORM pg_temp.ok(comms.set_dm_deleted(v_dm, false) = false, 'set_dm_deleted(false) answers false');
    -- A separate statement: the STABLE membership test reads the snapshot its statement began with.
    PERFORM pg_temp.ok(comms.is_dm_participant(v_dm), 'set_dm_deleted(false) restores a DM for the person who deleted it');
    PERFORM pg_temp.ok(comms.set_dm_deleted(v_dm, false) = false, 'restoring a conversation that is not deleted is a no-op');

    -- Opening the pair's conversation again restores it for the opener, never for the other person.
    PERFORM comms.set_dm_deleted(v_dm, true);
    PERFORM pg_temp.act_as(v_b);
    PERFORM comms.set_dm_deleted(v_dm, true);
    PERFORM pg_temp.act_as(v_a);
    PERFORM pg_temp.ok((comms.get_or_create_dm_thread(v_b) ->> 'thread_id')::uuid = v_dm,
        'opening the pair''s DM answers the same thread');
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok((pg_temp.row_of(v_dm, v_a)).deleted_at IS NULL AND (pg_temp.row_of(v_dm, v_b)).deleted_at IS NOT NULL,
        'it restores the opener''s row only');

    -- A's own message restores B's copy: the next incoming message, from B's side.
    PERFORM pg_temp.act_as(v_a);
    PERFORM comms.send_message('dm', v_dm, 'Back again.');
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok((pg_temp.row_of(v_dm, v_b)).deleted_at IS NULL, 'A''s message restores the DM B deleted');

    -- A backdated message (a seed, an import of history) restores nobody.
    UPDATE comms.dm_participants SET deleted_at = now() WHERE thread_id = v_dm AND user_id = v_b;
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body, created_at)
    VALUES (v_dm, v_a, 'An imported line.', now() - interval '1 hour');
    PERFORM pg_temp.ok((pg_temp.row_of(v_dm, v_b)).deleted_at IS NOT NULL, 'a backdated message restores nobody');
    UPDATE comms.dm_participants SET deleted_at = NULL WHERE thread_id = v_dm AND user_id = v_b;
END $$;

-- A service inquiry is one-to-one too, when the seed holds one.
DO $$
DECLARE
    v_thread uuid;
    v_from uuid;
    v_to uuid;
BEGIN
    SELECT t.id, min(p.user_id::text)::uuid, max(p.user_id::text)::uuid INTO v_thread, v_from, v_to
      FROM comms.dm_threads t JOIN comms.dm_participants p ON p.thread_id = t.id
     WHERE t.kind = 'service_inquiry'
     GROUP BY t.id HAVING count(*) = 2 AND bool_and(p.deleted_at IS NULL) ORDER BY t.id LIMIT 1;
    IF v_thread IS NULL THEN
        RAISE NOTICE 'ok  (no seeded service inquiry: its restore is the DM''s rule, unprobed here)';
        RETURN;
    END IF;
    UPDATE comms.dm_participants SET deleted_at = now() WHERE thread_id = v_thread AND user_id = v_to;
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body) VALUES (v_thread, v_from, 'Following up.');
    PERFORM pg_temp.ok((pg_temp.row_of(v_thread, v_to)).deleted_at IS NULL, 'a service inquiry comes back with the next message too');
END $$;
-- #endregion

-- #region 3. A group comes back only when its member is added back
SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT set_config('probe.g', comms.create_group_thread('probe: chat actions',
    ARRAY[current_setting('probe.b')::uuid, current_setting('probe.c')::uuid])::text, true);
SELECT pg_temp.act_as_probe();

DO $$
DECLARE
    v_g uuid := current_setting('probe.g')::uuid;
    v_a uuid := current_setting('probe.a')::uuid;
    v_b uuid := current_setting('probe.b')::uuid;
    v_c uuid := current_setting('probe.c')::uuid;
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_as(v_c, format('SELECT comms.set_dm_deleted(%L, true)', v_g)) = '',
        'a member may delete a group for themselves');
    PERFORM pg_temp.act_as(v_a);
    PERFORM comms.send_message('dm', v_g, 'Kick-off at ten.');
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok((pg_temp.row_of(v_g, v_c)).deleted_at IS NOT NULL, 'a message from another member leaves the group deleted');
    PERFORM pg_temp.ok(pg_temp.state_as(v_c, format('SELECT comms.set_dm_deleted(%L, false)', v_g)) = '22023'
        AND (pg_temp.row_of(v_g, v_c)).deleted_at IS NOT NULL,
        'a member who deleted a group cannot restore it themselves (22023)');
    PERFORM pg_temp.ok(pg_temp.state_as(v_b, format('SELECT comms.set_dm_deleted(%L, false)', v_g)) = '22023',
        'nor can anyone still in it: a group is restored only by adding its member back (22023)');
    PERFORM pg_temp.act_as(v_a);
    PERFORM comms.add_dm_thread_members(v_g, ARRAY[v_c]);
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok((pg_temp.row_of(v_g, v_c)).deleted_at IS NULL, 'being added back restores the group');
END $$;
-- #endregion

-- #region 4. An entity channel: refused, and never restored by a message
DO $$
DECLARE
    v_channel uuid;
    v_from uuid;
    v_gone uuid;
BEGIN
    SELECT t.id, min(p.user_id::text)::uuid, max(p.user_id::text)::uuid INTO v_channel, v_from, v_gone
      FROM comms.dm_threads t JOIN comms.dm_participants p ON p.thread_id = t.id AND p.deleted_at IS NULL
     WHERE t.kind = 'entity_channel' AND t.archived_at IS NULL
     GROUP BY t.id HAVING count(*) >= 2 ORDER BY t.id LIMIT 1;
    PERFORM pg_temp.ok(v_channel IS NOT NULL, 'fixture: a live entity channel with two members');

    PERFORM pg_temp.ok(pg_temp.state_as(v_from, format('SELECT comms.set_dm_deleted(%L, true)', v_channel)) = '22023',
        'an entity channel is refused (22023): leaving a channel means leaving its workspace');
    PERFORM pg_temp.ok((pg_temp.row_of(v_channel, v_from)).deleted_at IS NULL, 'and the member''s row is untouched');

    -- A member who left the workspace (comms.fn_sync_channel_member writes their deleted_at).
    UPDATE comms.dm_participants SET deleted_at = now() WHERE thread_id = v_channel AND user_id = v_gone;
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body) VALUES (v_channel, v_from, 'Standup moved.');
    PERFORM pg_temp.ok((pg_temp.row_of(v_channel, v_gone)).deleted_at IS NOT NULL,
        'a message in a channel never restores a departed member');
END $$;
-- #endregion

-- #region 5. Reactions: the emoji set, the reader, the author
SELECT pg_temp.act_as(current_setting('probe.b')::uuid);
SELECT set_config('probe.mb', comms.send_message('dm', current_setting('probe.dm')::uuid, 'The draft is attached.')::text, true);
SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT set_config('probe.ma', comms.send_message('dm', current_setting('probe.dm')::uuid, 'Thanks, reading now.')::text, true);
SELECT pg_temp.act_as_probe();
UPDATE comms.notifications SET archived_at = now() WHERE type LIKE 'message.%' AND archived_at IS NULL;

DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_b uuid := current_setting('probe.b')::uuid;
    v_c uuid := current_setting('probe.c')::uuid;
    v_mb uuid := current_setting('probe.mb')::uuid;
    v_set text[];
    v_def text;
    v_emoji text;
BEGIN
    -- Every emoji of the set is accepted; the CHECK is what holds it.
    SELECT pg_get_constraintdef(c.oid) INTO v_def FROM pg_constraint c
     WHERE c.conrelid = 'comms.message_reactions'::regclass AND c.conname = 'message_reactions_emoji_set';
    PERFORM pg_temp.ok(v_def IS NOT NULL, 'comms.message_reactions carries the emoji-set CHECK');
    SELECT array_agg(m[1]) INTO v_set FROM regexp_matches(v_def, '''([^'']+)''', 'g') m;
    PERFORM pg_temp.ok(cardinality(v_set) = 6, format('the set holds six emoji (%s)', array_to_string(v_set, ' ')));
    FOREACH v_emoji IN ARRAY v_set LOOP
        PERFORM pg_temp.ok(pg_temp.state_as(v_a, format(
            'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES (''comms.dm_messages'', %L, %L, %L)',
            v_mb, v_a, v_emoji)) = '', format('a reader reacts %s', v_emoji));
    END LOOP;

    PERFORM pg_temp.ok(pg_temp.state_as(v_a, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES (''comms.dm_messages'', %L, %L, %L)',
        v_mb, v_a, '🙌')) = '23514', 'an emoji outside REACTION_EMOJI is refused (23514)');
    PERFORM pg_temp.ok(pg_temp.state_as(v_a, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES (''comms.dm_messages'', %L, %L, %L)',
        v_mb, v_a, 'nice work, call me')) = '23514', 'free text is refused (23514): the column cannot carry words');
    PERFORM pg_temp.ok(pg_temp.state_as(v_c, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES (''comms.dm_messages'', %L, %L, %L)',
        v_mb, v_c, '👍')) = '42501', 'a person who cannot read the message is refused by RLS (42501)');
    PERFORM pg_temp.ok(pg_temp.state_as(v_b, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES (''comms.dm_messages'', %L, %L, %L)',
        v_mb, v_a, '👀')) = '42501', 'nobody reacts as somebody else (42501)');

    -- Only the author removes a reaction.
    PERFORM pg_temp.act_as(v_b);
    DELETE FROM comms.message_reactions r WHERE r.message_id = v_mb AND r.user_id = v_a;
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok((SELECT count(*) FROM comms.message_reactions r WHERE r.message_id = v_mb AND r.user_id = v_a) = 6,
        'B cannot remove A''s reactions');
    PERFORM pg_temp.act_as(v_a);
    DELETE FROM comms.message_reactions r WHERE r.message_id = v_mb AND r.user_id = v_a AND r.emoji = '✅';
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok((SELECT count(*) FROM comms.message_reactions r WHERE r.message_id = v_mb AND r.user_id = v_a) = 5,
        'A removes their own');

    -- A person who deleted the conversation for themselves reads nothing in it, so cannot react.
    UPDATE comms.dm_participants SET deleted_at = now() WHERE thread_id = current_setting('probe.dm')::uuid AND user_id = v_a;
    PERFORM pg_temp.ok(pg_temp.state_as(v_a, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES (''comms.dm_messages'', %L, %L, %L)',
        v_mb, v_a, '✅')) = '42501', 'a person who deleted the conversation cannot react in it');
    UPDATE comms.dm_participants SET deleted_at = NULL WHERE thread_id = current_setting('probe.dm')::uuid AND user_id = v_a;
END $$;
-- #endregion

-- #region 6. The reaction notice
DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_b uuid := current_setting('probe.b')::uuid;
    v_dm uuid := current_setting('probe.dm')::uuid;
    v_mb uuid := current_setting('probe.mb')::uuid;
    v_ma uuid := current_setting('probe.ma')::uuid;
    v_ref text := (SELECT t.ref FROM comms.dm_threads t WHERE t.id = current_setting('probe.dm')::uuid);
    v_name text := (SELECT COALESCE(NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), ''), u.username)
                      FROM org.users_public u WHERE u.user_id = current_setting('probe.a')::uuid);
    v_n comms.notifications;
BEGIN
    PERFORM pg_temp.ok((SELECT count(*) FROM pg_temp.notices(v_b, 'message.reaction')) = 1,
        'reactions to B''s message write one message.reaction for B, collapsed');
    SELECT * INTO v_n FROM pg_temp.notices(v_b, 'message.reaction');
    PERFORM pg_temp.ok(v_n.group_count = 6, format('collapsed per message: group_count %s for six reactions', v_n.group_count));
    PERFORM pg_temp.ok(v_n.group_key = 'reaction:' || v_mb AND v_n.entity_table = 'comms.dm_messages' AND v_n.entity_id = v_mb,
        'its collapse key and entity are the message');
    PERFORM pg_temp.ok(v_n.action_url = '/messages/' || v_ref AND v_n.context_type = 'conversation' AND v_n.context_id = v_dm,
        format('it links the conversation (%s)', v_n.action_url));
    PERFORM pg_temp.ok(v_n.body = '' AND v_n.payload = '{}'::jsonb AND position('draft' IN v_n.title) = 0,
        'it carries no message text: an empty body and payload, a title without the message');
    PERFORM pg_temp.ok(v_n.title LIKE v_name || ' reacted % to your message' AND v_n.actor_user_id = v_a,
        format('its title names the reactor and the emoji (%s)', v_n.title));
    PERFORM pg_temp.ok(v_n.channels = ARRAY['in_app']::comms.notification_channel[],
        format('in-app only (%s)', v_n.channels));

    -- One's own message: nobody is told.
    PERFORM pg_temp.act_as(v_a);
    INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES ('comms.dm_messages', v_ma, v_a, '🎉');
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_temp.notices(v_a, 'message.reaction')), 'a reaction to one''s own message tells nobody');

    -- A muted thread stays quiet.
    UPDATE comms.dm_participants SET is_muted = true WHERE thread_id = v_dm AND user_id = v_a;
    PERFORM pg_temp.act_as(v_b);
    INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES ('comms.dm_messages', v_ma, v_b, '👍');
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_temp.notices(v_a, 'message.reaction')), 'an author who muted the thread is not told');
    UPDATE comms.dm_participants SET is_muted = false WHERE thread_id = v_dm AND user_id = v_a;

    -- A backdated reaction (a seed) tells nobody.
    INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji, created_at)
    VALUES ('comms.dm_messages', v_ma, v_b, '❤️', now() - interval '1 hour');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_temp.notices(v_a, 'message.reaction')), 'a backdated reaction tells nobody');
END $$;

-- A project room: the author is told at the room's address; an outsider cannot react at all.
DO $$
DECLARE
    v_room uuid;
    v_author uuid;
    v_reactor uuid;
    v_outsider uuid;
    v_m uuid;
    v_path text;
BEGIN
    SELECT c.id INTO v_room FROM comms.project_channels c
     WHERE c.archived_at IS NULL AND (SELECT count(*) FROM comms.fn_channel_reader_ids(c.id)) >= 2
     ORDER BY c.visibility = 'stage_all' DESC, c.id LIMIT 1;
    PERFORM pg_temp.ok(v_room IS NOT NULL, 'fixture: a live project room with two readers');
    SELECT min(r.user_id::text)::uuid, max(r.user_id::text)::uuid INTO v_author, v_reactor
      FROM comms.fn_channel_reader_ids(v_room) r;
    SELECT u.user_id INTO v_outsider FROM org.users_public u
     WHERE u.user_id NOT IN (SELECT r.user_id FROM comms.fn_channel_reader_ids(v_room) r) ORDER BY u.user_id LIMIT 1;
    v_path := comms.fn_room_chat_path(v_room);
    UPDATE comms.notification_prefs SET in_app = true, quiet_hours_enabled = false, muted_until = NULL WHERE user_id = v_author;
    DELETE FROM comms.notification_category_prefs WHERE user_id = v_author;
    DELETE FROM comms.notification_type_mutes WHERE user_id = v_author;

    PERFORM pg_temp.act_as(v_author);
    v_m := comms.send_message('room', v_room, 'Stage notes are up.');
    PERFORM pg_temp.act_as_probe();
    UPDATE comms.notifications SET archived_at = now() WHERE type LIKE 'message.%' AND archived_at IS NULL;

    PERFORM pg_temp.ok(pg_temp.state_as(v_reactor, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES (''comms.project_messages'', %L, %L, %L)',
        v_m, v_reactor, '👀')) = '', 'a room reader reacts to another reader''s message');
    PERFORM pg_temp.ok((SELECT x.chat_id FROM comms.message_reaction_changes x
                         WHERE x.message_table = 'comms.project_messages' AND x.message_id = v_m) = v_room,
        'the room reaction stamps its message in its room (PRD-E20)');
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM pg_temp.notices(v_author, 'message.reaction') n
         WHERE n.entity_id = v_m AND n.action_url = v_path AND n.context_type = 'project'
    ), format('its author is told at the room''s address (%s)', v_path));
    PERFORM pg_temp.ok(pg_temp.state_as(v_outsider, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES (''comms.project_messages'', %L, %L, %L)',
        v_m, v_outsider, '👍')) = '42501', 'a person outside the room is refused by RLS (42501)');
END $$;

-- Never raises: with the notice failing, the reaction still lands.
CREATE OR REPLACE FUNCTION comms.fn_message_notice(
    p_user_id uuid, p_type text, p_title text, p_actor_user_id uuid, p_entity_table text, p_entity_id uuid,
    p_context_type text, p_context_id uuid, p_group_key text, p_action_url text
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    RAISE EXCEPTION 'probe: the notice failed';
END;
$$;

DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.state_as(current_setting('probe.a')::uuid, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji) VALUES (''comms.dm_messages'', %L, %L, %L)',
        current_setting('probe.mb'), current_setting('probe.a'), '✅')) = '',
        'a failing notice never fails the reaction');
END $$;
-- #endregion

-- #region 7. Reaction changes for the long-poll (PRD-E20)
DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_c uuid := current_setting('probe.c')::uuid;
    v_mb uuid := current_setting('probe.mb')::uuid;
    v_dm uuid := current_setting('probe.dm')::uuid;
    v_seen int;
    v_at timestamptz;
BEGIN
    PERFORM pg_temp.ok((SELECT x.chat_id FROM comms.message_reaction_changes x
                         WHERE x.message_table = 'comms.dm_messages' AND x.message_id = v_mb) = v_dm,
        'a reaction stamps its message in its thread');
    PERFORM pg_temp.ok((SELECT count(*) FROM comms.message_reaction_changes x WHERE x.message_id = v_mb) = 1,
        'one stamp per message, however many reactions');

    -- A removal leaves no reaction row, so its stamp is what the long-poll sees.
    UPDATE comms.message_reaction_changes SET changed_at = now() - interval '1 hour' WHERE message_id = v_mb;
    PERFORM pg_temp.act_as(v_a);
    DELETE FROM comms.message_reactions r WHERE r.message_id = v_mb AND r.user_id = v_a AND r.emoji = '👍';
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok((SELECT changed_at FROM comms.message_reaction_changes WHERE message_id = v_mb) = now(),
        'taking a reaction back stamps its message again, at the transaction''s now()');

    -- The stamp never moves back, and a client-written created_at never moves it.
    UPDATE comms.message_reaction_changes SET changed_at = now() + interval '1 hour' WHERE message_id = v_mb;
    SELECT changed_at INTO v_at FROM comms.message_reaction_changes WHERE message_id = v_mb;
    PERFORM pg_temp.ok(pg_temp.state_as(v_a, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji, created_at) VALUES (''comms.dm_messages'', %L, %L, %L, now() + interval ''1 day'')',
        v_mb, v_a, '👍')) = '', 'a reader reacts again');
    PERFORM pg_temp.ok((SELECT changed_at FROM comms.message_reaction_changes WHERE message_id = v_mb) = v_at,
        'the stamp never moves back');
    UPDATE comms.message_reaction_changes SET changed_at = now() - interval '1 hour' WHERE message_id = v_mb;
    PERFORM pg_temp.act_as(v_a);
    DELETE FROM comms.message_reactions r WHERE r.message_id = v_mb AND r.user_id = v_a AND r.emoji = '👍';
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok(pg_temp.state_as(v_a, format(
        'INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji, created_at) VALUES (''comms.dm_messages'', %L, %L, %L, now() + interval ''1 day'')',
        v_mb, v_a, '👍')) = '', 'a reader reacts with a created_at in the future');
    PERFORM pg_temp.ok((SELECT changed_at FROM comms.message_reaction_changes WHERE message_id = v_mb) = now(),
        'the stamp is now(), never the row''s created_at');

    -- Read as the reactions are; written by nobody but the trigger.
    PERFORM pg_temp.act_as(v_a);
    SELECT count(*) INTO v_seen FROM comms.message_reaction_changes x WHERE x.message_id = v_mb;
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok(v_seen = 1, 'a reader of the message reads its stamp');
    PERFORM pg_temp.act_as(v_c);
    SELECT count(*) INTO v_seen FROM comms.message_reaction_changes x WHERE x.message_id = v_mb;
    PERFORM pg_temp.act_as_probe();
    PERFORM pg_temp.ok(v_seen = 0, 'a person outside the thread reads nothing');
    PERFORM pg_temp.ok(pg_temp.state_as(v_a, format(
        'INSERT INTO comms.message_reaction_changes (message_table, message_id, chat_id) VALUES (''comms.dm_messages'', %L, %L)',
        gen_random_uuid(), v_dm)) = '42501', 'a client cannot write a stamp (42501)');
    PERFORM pg_temp.ok(pg_temp.state_as(v_a, format(
        'UPDATE comms.message_reaction_changes SET changed_at = now() + interval ''1 year'' WHERE message_id = %L', v_mb)) = '42501',
        'nor move one (42501)');
END $$;
-- #endregion

ROLLBACK;
