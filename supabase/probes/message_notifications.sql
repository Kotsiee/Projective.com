-- =============================================================================================
-- Probe: message notifications (COMMS MS4; CAS §2.1, N7, D1; Decision #339, ruling N3 (d); EPI §3.5
-- rule 4). A message tells the people who can read it through the notification engine, and nobody else.
--
--   1. comms.fn_channel_reader_ids names exactly the people comms.has_channel_access admits, on every
--      seeded room and for every seeded person (the twin and the per-user gate stay one rule), and
--      comms.fn_room_chat_path gives every room its ROUTING address, one discussion per engagement.
--   2. A DM from A to B: one message.new for B — title only, an empty body and payload, the link
--      /messages/cht-… — and nothing for A.
--   3. Five messages in a row collapse into that one row, group_count 5.
--   4. "@b hello" (any case): one message.mention for B, and B's message.new does not move. An address
--      or a longer handle that merely contains B's is not a mention.
--   5. B's Messaging switch (the per-type in-app mute on message.new) records the next row with
--      channels = {}.
--   6. B mutes the thread (comms.set_dm_muted): the next message writes nothing for B.
--   7. A group: a member who deleted it is not told; the others are.
--   8. A project room: its other readers are told, with the room's chat address; a non-reader and the
--      sender are not. An entity channel links its console address.
--   9. Reading a conversation reads its notices (Decision #803): comms.mark_dm_read and
--      comms.mark_room_read clear the reader's message.new, message.mention and message.reaction about it
--      from the badge, even when the read mark has nothing to move past; another conversation's notices,
--      another person's and the category's other types stay unread; the next message is unread again. No
--      client can call the helper that takes a person.
--  10. Not told: a backdated message. Never raises: with a callee failing, the message still lands.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/message_notifications.sql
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

-- One person's live message notices, of one type.
CREATE FUNCTION pg_temp.notices(p_user uuid, p_type text) RETURNS SETOF comms.notifications LANGUAGE sql AS $$
    SELECT * FROM comms.notifications n
     WHERE n.user_id = p_user AND n.type = p_type AND n.archived_at IS NULL
     ORDER BY n.created_at, n.id;
$$;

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
    PERFORM pg_temp.ok(v_dm IS NOT NULL, 'fixture: a seeded two-person DM (npm run db:reset)');
    SELECT min(p.user_id::text)::uuid, max(p.user_id::text)::uuid INTO v_a, v_b
      FROM comms.dm_participants p WHERE p.thread_id = v_dm;
    PERFORM pg_temp.ok(comms.fn_dm_allowed(v_a, v_b), 'fixture: the seeded DM pair may message');

    SELECT u.user_id INTO v_c FROM org.users_public u
     WHERE u.user_id NOT IN (v_a, v_b) AND comms.fn_dm_allowed(v_a, u.user_id) AND comms.fn_dm_allowed(v_b, u.user_id)
     ORDER BY u.user_id LIMIT 1;
    PERFORM pg_temp.ok(v_c IS NOT NULL, 'fixture: a third person both may message');

    -- Clean slate for the three: defaults on every transport (in-app and email on, push and SMS off), no
    -- quiet hours, snooze, category rows, type mutes, digest or auto-reply; the DM unmuted; and every
    -- message notice they already hold archived, so nothing seeded collapses into what this writes.
    UPDATE comms.notification_prefs
       SET in_app = true, email = true, push = false, sms = false, quiet_hours_enabled = false,
           quiet_hours = NULL, muted_until = NULL, digest_frequency = 'off', auto_responses_enabled = false
     WHERE user_id IN (v_a, v_b, v_c);
    DELETE FROM comms.notification_category_prefs WHERE user_id IN (v_a, v_b, v_c);
    DELETE FROM comms.notification_type_mutes WHERE user_id IN (v_a, v_b, v_c);
    UPDATE comms.dm_participants SET is_muted = false WHERE thread_id = v_dm;
    UPDATE comms.notifications SET archived_at = now()
     WHERE type LIKE 'message.%' AND archived_at IS NULL;

    PERFORM set_config('probe.dm', v_dm::text, true);
    PERFORM set_config('probe.a', v_a::text, true);
    PERFORM set_config('probe.b', v_b::text, true);
    PERFORM set_config('probe.c', v_c::text, true);
END $$;
-- #endregion

-- #region 1. The room reader twin and the room address
DO $$
DECLARE
    v_room record;
    v_user uuid;
    v_gate boolean;
    v_twin boolean;
    v_bad text[] := '{}';
    v_pairs integer := 0;
    v_seen text[] := '{}';
    v_path text;
BEGIN
    FOR v_room IN SELECT c.id, c.visibility, c.stage_id FROM comms.project_channels c ORDER BY c.id LOOP
        FOR v_user IN SELECT u.user_id FROM org.users_public u ORDER BY u.user_id LOOP
            PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
            v_gate := comms.has_channel_access(v_room.id);
            v_twin := v_user IN (SELECT r.user_id FROM comms.fn_channel_reader_ids(v_room.id) r);
            v_pairs := v_pairs + 1;
            IF v_gate IS DISTINCT FROM v_twin THEN
                v_bad := array_append(v_bad, format('room %s (%s) person %s: gate %s, twin %s',
                    v_room.id, v_room.visibility, v_user, v_gate, v_twin));
            END IF;
            IF v_gate THEN
                v_seen := array_append(v_seen, v_room.visibility || CASE WHEN v_room.stage_id IS NULL THEN ':project' ELSE ':stage' END);
            END IF;
        END LOOP;
    END LOOP;
    PERFORM set_config('request.jwt.claims', '', true);

    PERFORM pg_temp.ok(cardinality(v_bad) = 0,
        format('fn_channel_reader_ids = has_channel_access on all %s (room, person) pairs %s', v_pairs, array_to_string(v_bad[1:5], '; ')));
    PERFORM pg_temp.ok(v_seen @> ARRAY['project_all:project', 'stage_all:stage', 'business_private:stage', 'team_private:stage'],
        'the pin covers a reader of every room scope: project-wide, a stage room, a business room, a team room');

    -- Every room has its address. An engagement has at most one discussion, and exactly one once it has
    -- a shared room (its rooms are opened lazily, so one may hold only a private room so far).
    FOR v_room IN SELECT c.id FROM comms.project_channels c LOOP
        v_path := comms.fn_room_chat_path(v_room.id);
        IF v_path IS NULL OR v_path !~ '^/projects/prj-[23456789abcdefghjkmnopqrstuvwxyz]{10}/(discussion|stg-[23456789abcdefghjkmnopqrstuvwxyz]{10}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$' THEN
            RAISE EXCEPTION 'PROBE FAIL: room % has no ROUTING address (%)', v_room.id, v_path;
        END IF;
    END LOOP;
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT c.project_id FROM comms.project_channels c
         GROUP BY c.project_id
        HAVING count(*) FILTER (WHERE comms.fn_room_chat_path(c.id) LIKE '%/discussion')
               <> CASE WHEN bool_or(c.visibility NOT IN ('team_private', 'business_private')) THEN 1 ELSE 0 END
    ), 'fn_room_chat_path: every room has its address, and each engagement with a shared room one discussion');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM comms.project_channels c
          JOIN projects.project_stages s ON s.id = c.stage_id
          JOIN projects.projects p ON p.id = c.project_id
         WHERE c.visibility = 'stage_all'
           AND comms.fn_room_chat_path(c.id) NOT IN ('/projects/' || p.slug || '/' || s.slug, '/projects/' || p.slug || '/discussion')
    ) AND NOT EXISTS (
        SELECT 1 FROM comms.project_channels c
          JOIN projects.projects p ON p.id = c.project_id
         WHERE c.visibility IN ('team_private', 'business_private')
           AND comms.fn_room_chat_path(c.id) <> '/projects/' || p.slug || '/' || c.id
    ), 'a stage room is addressed by its stg- slug (or is the discussion); a private room by its id');
END $$;
-- #endregion

-- #region 2–4. A DM: the notice, the collapse, the mention
SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT set_config('probe.m1', comms.send_message('dm', current_setting('probe.dm')::uuid, 'Morning — the brief is in.')::text, true);
SELECT pg_temp.act_as_probe();

DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_b uuid := current_setting('probe.b')::uuid;
    v_ref text := (SELECT t.ref FROM comms.dm_threads t WHERE t.id = current_setting('probe.dm')::uuid);
    v_name text := (SELECT COALESCE(NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), ''), u.username)
                      FROM org.users_public u WHERE u.user_id = v_a);
    v_n comms.notifications;
BEGIN
    PERFORM pg_temp.ok((SELECT count(*) FROM pg_temp.notices(v_b, 'message.new')) = 1, 'a DM from A writes one message.new for B');
    SELECT * INTO v_n FROM pg_temp.notices(v_b, 'message.new');
    PERFORM pg_temp.ok(v_n.action_url = '/messages/' || v_ref AND v_ref ~ '^cht-', format('its link is /messages/cht-… (%s)', v_n.action_url));
    PERFORM pg_temp.ok(v_n.body = '' AND v_n.payload = '{}'::jsonb, 'it carries no message text: an empty body and payload');
    PERFORM pg_temp.ok(v_n.title = 'New message from ' || v_name AND position('brief' IN v_n.title) = 0,
        format('its title names the sender only (%s)', v_n.title));
    PERFORM pg_temp.ok(v_n.group_key = 'chat:' || v_ref AND v_n.actor_user_id = v_a
        AND v_n.context_type = 'conversation' AND v_n.context_id = current_setting('probe.dm')::uuid,
        'collapsed per conversation (chat:cht-…), A the actor, the conversation its context');
    PERFORM pg_temp.ok(v_n.channels = ARRAY['in_app']::comms.notification_channel[],
        format('routed by the engine: in-app, push off by default (%s)', v_n.channels));
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM comms.notifications n WHERE n.user_id = v_a AND n.type LIKE 'message.%' AND n.archived_at IS NULL),
        'the sender is not told about their own message');
    PERFORM set_config('probe.n1', v_n.id::text, true);
END $$;

SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid, 'Second.');
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid, 'Third.');
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid, 'Fourth.');
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid, 'Fifth.');
SELECT pg_temp.act_as_probe();

DO $$
DECLARE
    v_b uuid := current_setting('probe.b')::uuid;
BEGIN
    PERFORM pg_temp.ok((SELECT count(*) FROM pg_temp.notices(v_b, 'message.new')) = 1
        AND (SELECT n.group_count FROM pg_temp.notices(v_b, 'message.new') n) = 5
        AND (SELECT n.id FROM pg_temp.notices(v_b, 'message.new') n) = current_setting('probe.n1')::uuid,
        'five messages in a row: still one row for B, group_count 5');
END $$;

SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT set_config('probe.m6', comms.send_message('dm', current_setting('probe.dm')::uuid,
    '@' || upper((SELECT u.username FROM org.users_public u WHERE u.user_id = current_setting('probe.b')::uuid)) || ' hello')::text, true);
SELECT pg_temp.act_as_probe();

DO $$
DECLARE
    v_b uuid := current_setting('probe.b')::uuid;
    v_ref text := (SELECT t.ref FROM comms.dm_threads t WHERE t.id = current_setting('probe.dm')::uuid);
    v_n comms.notifications;
BEGIN
    PERFORM pg_temp.ok((SELECT count(*) FROM pg_temp.notices(v_b, 'message.mention')) = 1, '"@B hello" (any case) writes one message.mention for B');
    SELECT * INTO v_n FROM pg_temp.notices(v_b, 'message.mention');
    PERFORM pg_temp.ok(v_n.action_url = '/messages/' || v_ref AND v_n.group_key = 'mention:' || current_setting('probe.m6')
        AND v_n.body = '' AND v_n.entity_table = 'comms.dm_messages' AND v_n.entity_id = current_setting('probe.m6')::uuid,
        'the mention: the same link, its own group key, no text, the message its entity');
    PERFORM pg_temp.ok((SELECT n.group_count FROM pg_temp.notices(v_b, 'message.new') n) = 5,
        'and no message.new for B for that message (group_count stays 5)');
END $$;

SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid,
    'write to me at x@' || (SELECT u.username FROM org.users_public u WHERE u.user_id = current_setting('probe.b')::uuid) || '.io');
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid,
    '@' || (SELECT u.username FROM org.users_public u WHERE u.user_id = current_setting('probe.b')::uuid) || 'zz9 is someone else');
SELECT pg_temp.act_as_probe();

DO $$
DECLARE
    v_b uuid := current_setting('probe.b')::uuid;
BEGIN
    PERFORM pg_temp.ok((SELECT count(*) FROM pg_temp.notices(v_b, 'message.mention')) = 1
        AND (SELECT n.group_count FROM pg_temp.notices(v_b, 'message.new') n) = 7,
        'an address or a longer handle containing B''s is a new message, not a mention');
END $$;
-- #endregion

-- #region 5. The Messaging switch: a per-type in-app mute on message.new
-- What live-settings-write writes when "New messages" is turned off: an in-app mute with no deadline.
-- The earlier row is archived first, so the next message writes a new row rather than collapsing.
DO $$
BEGIN
    INSERT INTO comms.notification_type_mutes (user_id, type_key, channels)
    VALUES (current_setting('probe.b')::uuid, 'message.new', ARRAY['in_app']::comms.notification_channel[]);
    UPDATE comms.notifications SET archived_at = now()
     WHERE user_id = current_setting('probe.b')::uuid AND type = 'message.new' AND archived_at IS NULL;
END $$;

SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid, 'Are you there?');
SELECT pg_temp.act_as_probe();

DO $$
DECLARE
    v_b uuid := current_setting('probe.b')::uuid;
BEGIN
    PERFORM pg_temp.ok((SELECT count(*) FROM pg_temp.notices(v_b, 'message.new')) = 1
        AND (SELECT n.channels FROM pg_temp.notices(v_b, 'message.new') n) = '{}'::comms.notification_channel[],
        'with B''s New messages switch off, the row is recorded with channels = {}');
    DELETE FROM comms.notification_type_mutes WHERE user_id = v_b;
    UPDATE comms.notifications SET archived_at = now() WHERE user_id = v_b AND type LIKE 'message.%' AND archived_at IS NULL;
END $$;
-- #endregion

-- #region 6. B mutes the thread
SELECT pg_temp.act_as(current_setting('probe.b')::uuid);
SELECT comms.set_dm_muted(current_setting('probe.dm')::uuid, true);
SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid, 'Hello?');
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid,
    '@' || (SELECT u.username FROM org.users_public u WHERE u.user_id = current_setting('probe.b')::uuid) || ' please');
SELECT pg_temp.act_as_probe();

DO $$
BEGIN
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM comms.notifications n
         WHERE n.user_id = current_setting('probe.b')::uuid AND n.type LIKE 'message.%' AND n.archived_at IS NULL
    ) AND (SELECT count(*) FROM pg_temp.notices(current_setting('probe.b')::uuid, 'message.mention')) = 0,
        'B muted the thread (set_dm_muted): a message, even one naming B, writes nothing for B');
END $$;
-- #endregion

-- #region 7. A group: a member who deleted it is not told
SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT set_config('probe.g', comms.create_group_thread('probe: notices',
    ARRAY[current_setting('probe.b')::uuid, current_setting('probe.c')::uuid])::text, true);
SELECT pg_temp.act_as_probe();
UPDATE comms.dm_participants SET deleted_at = now()
 WHERE thread_id = current_setting('probe.g')::uuid AND user_id = current_setting('probe.c')::uuid;
SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT comms.send_message('dm', current_setting('probe.g')::uuid, 'Kick-off at ten.');
SELECT pg_temp.act_as_probe();

DO $$
DECLARE
    v_ref text := (SELECT t.ref FROM comms.dm_threads t WHERE t.id = current_setting('probe.g')::uuid);
BEGIN
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM pg_temp.notices(current_setting('probe.b')::uuid, 'message.new') n
         WHERE n.group_key = 'chat:' || v_ref AND n.action_url = '/messages/' || v_ref
    ), 'a group message tells its other members at /messages/cht-…');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM comms.notifications n
         WHERE n.user_id = current_setting('probe.c')::uuid AND n.type LIKE 'message.%' AND n.archived_at IS NULL
    ), 'a member who deleted the group is not told');
END $$;
-- #endregion

-- #region 8. A project room and an entity channel
DO $$
DECLARE
    v_room uuid;
    v_sender uuid;
    v_reader uuid;
    v_outsider uuid;
BEGIN
    SELECT c.id INTO v_room FROM comms.project_channels c
     WHERE c.archived_at IS NULL AND (SELECT count(*) FROM comms.fn_channel_reader_ids(c.id)) >= 2
     ORDER BY c.visibility = 'stage_all' DESC, c.id LIMIT 1;
    PERFORM pg_temp.ok(v_room IS NOT NULL, 'fixture: a live project room with two readers');
    SELECT min(r.user_id::text)::uuid, max(r.user_id::text)::uuid INTO v_sender, v_reader
      FROM comms.fn_channel_reader_ids(v_room) r;
    SELECT u.user_id INTO v_outsider FROM org.users_public u
     WHERE u.user_id NOT IN (SELECT r.user_id FROM comms.fn_channel_reader_ids(v_room) r) ORDER BY u.user_id LIMIT 1;
    UPDATE comms.notifications SET archived_at = now() WHERE type LIKE 'message.%' AND archived_at IS NULL;
    PERFORM set_config('probe.room', v_room::text, true);
    PERFORM set_config('probe.sender', v_sender::text, true);
    PERFORM set_config('probe.reader', v_reader::text, true);
    PERFORM set_config('probe.outsider', v_outsider::text, true);
END $$;

SELECT pg_temp.act_as(current_setting('probe.sender')::uuid);
SELECT comms.send_message('room', current_setting('probe.room')::uuid, 'Stage notes are up.');
SELECT set_config('probe.rm', comms.send_message('room', current_setting('probe.room')::uuid,
    'cc @' || (SELECT u.username FROM org.users_public u WHERE u.user_id = current_setting('probe.reader')::uuid))::text, true);
SELECT pg_temp.act_as_probe();

DO $$
DECLARE
    v_room uuid := current_setting('probe.room')::uuid;
    v_path text := comms.fn_room_chat_path(current_setting('probe.room')::uuid);
    v_readers integer := (SELECT count(*) FROM comms.fn_channel_reader_ids(current_setting('probe.room')::uuid));
BEGIN
    PERFORM pg_temp.ok((SELECT count(DISTINCT n.user_id) FROM comms.notifications n
                         WHERE n.type = 'message.new' AND n.archived_at IS NULL AND n.group_key = 'chat:' || v_room
                           AND n.action_url = v_path AND n.context_type = 'project') = v_readers - 1,
        format('a room message tells each of its %s other readers, at %s', v_readers - 1, v_path));
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM pg_temp.notices(current_setting('probe.reader')::uuid, 'message.mention') n
         WHERE n.entity_id = current_setting('probe.rm')::uuid AND n.action_url = v_path
    ), 'a room message naming a reader''s @handle gives them the mention');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM comms.notifications n
         WHERE n.user_id IN (current_setting('probe.sender')::uuid, current_setting('probe.outsider')::uuid)
           AND n.type LIKE 'message.%' AND n.archived_at IS NULL
    ), 'neither the sender nor a person outside the room is told');
END $$;

DO $$
DECLARE
    v_channel uuid;
    v_from uuid;
    v_to uuid;
    v_expect text;
BEGIN
    SELECT t.id, min(p.user_id::text)::uuid, max(p.user_id::text)::uuid INTO v_channel, v_from, v_to
      FROM comms.dm_threads t JOIN comms.dm_participants p ON p.thread_id = t.id AND p.deleted_at IS NULL AND NOT p.is_muted
     WHERE t.kind = 'entity_channel' AND t.archived_at IS NULL
     GROUP BY t.id HAVING count(*) >= 2 ORDER BY t.id LIMIT 1;
    PERFORM pg_temp.ok(v_channel IS NOT NULL, 'fixture: a live entity channel with two members');
    SELECT CASE t.owner_type WHEN 'team' THEN '/teams/' || tm.slug ELSE '/businesses/' || b.slug END || '/channels/' || t.slug
      INTO v_expect
      FROM comms.dm_threads t
      LEFT JOIN org.teams tm ON t.owner_type = 'team' AND tm.id = t.owner_entity_id
      LEFT JOIN org.business_profiles b ON t.owner_type = 'business' AND b.id = t.owner_entity_id
     WHERE t.id = v_channel;
    UPDATE comms.notifications SET archived_at = now() WHERE type LIKE 'message.%' AND archived_at IS NULL;
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body) VALUES (v_channel, v_from, 'Standup moved.');
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM pg_temp.notices(v_to, 'message.new') n
         WHERE n.action_url = v_expect AND n.context_type IN ('team', 'business')
    ), format('an entity channel message links the console channel (%s)', v_expect));
END $$;
-- #endregion

-- #region 9. Reading a conversation reads its notices
-- The figure the Messages dot reads: a person's unread `messages` notices.
CREATE FUNCTION pg_temp.dot() RETURNS integer LANGUAGE sql AS $$
    SELECT COALESCE((comms.get_notification_summary() -> 'by_category' ->> 'messages')::integer, 0);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.dot(), pg_temp.ok(boolean, text) TO authenticated;

UPDATE comms.notifications SET archived_at = now() WHERE category = 'messages' AND archived_at IS NULL;
SELECT pg_temp.act_as(current_setting('probe.b')::uuid);
SELECT comms.set_dm_muted(current_setting('probe.dm')::uuid, false);
SELECT set_config('probe.mb', comms.send_message('dm', current_setting('probe.dm')::uuid, 'Mine.')::text, true);
SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid, 'Yours.');
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid,
    '@' || (SELECT u.username FROM org.users_public u WHERE u.user_id = current_setting('probe.b')::uuid) || ' see this');
SELECT comms.send_message('dm', current_setting('probe.g')::uuid, 'And in the group.');
SELECT pg_temp.act_as_probe();
-- A reaction to B's message, and one notice of the category that is not about anything said.
INSERT INTO comms.message_reactions (message_table, message_id, user_id, emoji)
SELECT 'comms.dm_messages', current_setting('probe.mb')::uuid, current_setting('probe.a')::uuid, e.emoji
  FROM (SELECT (regexp_match(pg_get_constraintdef(c.oid), '''([^'']+)'''))[1] AS emoji
          FROM pg_constraint c WHERE c.conname = 'message_reactions_emoji_set') e;
SELECT comms.fn_notify(current_setting('probe.b')::uuid, 'message.brought_into_project', 'Brought in', '',
    'comms.dm_threads', current_setting('probe.dm')::uuid);

SELECT pg_temp.act_as(current_setting('probe.b')::uuid);
SELECT pg_temp.ok(pg_temp.dot() = 5,
    format('fixture: B has five unread message notices: new, mention, reaction, the group''s and a bring-in (%s)', pg_temp.dot()));
SELECT comms.mark_dm_read(current_setting('probe.dm')::uuid);
SELECT pg_temp.ok(pg_temp.dot() = 2, format('reading the DM reads its new, mention and reaction notices (%s left)', pg_temp.dot()));
SELECT pg_temp.act_as_probe();

DO $$
DECLARE
    v_b uuid := current_setting('probe.b')::uuid;
    v_a uuid := current_setting('probe.a')::uuid;
BEGIN
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM comms.notifications n
         WHERE n.user_id = v_b AND n.archived_at IS NULL AND n.read_at IS NOT NULL AND n.seen_at IS NULL
    ), 'a notice read this way is seen too, so the bell lets go of it');
    PERFORM pg_temp.ok((SELECT array_agg(n.type ORDER BY n.type) FROM comms.notifications n
                         WHERE n.user_id = v_b AND n.category = 'messages' AND n.archived_at IS NULL AND n.read_at IS NULL)
                       = ARRAY['message.brought_into_project', 'message.new'],
        'another conversation''s notice and a bring-in stay unread');
    PERFORM pg_temp.ok((SELECT count(*) FROM pg_temp.notices(v_a, 'message.new') n WHERE n.read_at IS NULL) = 1,
        'and so does the other person''s notice about the same DM');
END $$;

-- The mark has nothing to move past, but a reaction arrived since: the same call reads it.
UPDATE comms.notifications SET read_at = NULL
 WHERE user_id = current_setting('probe.b')::uuid AND type = 'message.reaction' AND archived_at IS NULL;
SELECT pg_temp.act_as(current_setting('probe.b')::uuid);
SELECT pg_temp.ok(pg_temp.dot() = 3, 'fixture: a notice is unread on a DM already read to the end');
SELECT pg_temp.ok(comms.mark_dm_read(current_setting('probe.dm')::uuid) = false,
    'a mark with nothing to move past still answers false');
SELECT pg_temp.ok(pg_temp.dot() = 2, 'and reads the notice left behind all the same');
SELECT pg_temp.act_as(current_setting('probe.a')::uuid);
SELECT comms.send_message('dm', current_setting('probe.dm')::uuid, 'One more.');
SELECT pg_temp.act_as(current_setting('probe.b')::uuid);
SELECT pg_temp.ok(pg_temp.dot() = 3, 'the next message is unread again');
SELECT pg_temp.act_as_probe();
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'comms.fn_read_message_notices(uuid, text, uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'comms.fn_read_message_notices(uuid, text, uuid)', 'EXECUTE'),
    'no client can read another person''s notices for them (fn_read_message_notices is not granted)');

-- The room twin.
SELECT pg_temp.act_as(current_setting('probe.sender')::uuid);
SELECT comms.send_message('room', current_setting('probe.room')::uuid, 'New notes.');
SELECT comms.send_message('room', current_setting('probe.room')::uuid,
    'cc @' || (SELECT u.username FROM org.users_public u WHERE u.user_id = current_setting('probe.reader')::uuid));
SELECT pg_temp.act_as(current_setting('probe.reader')::uuid);
SELECT set_config('probe.dot', pg_temp.dot()::text, true);
SELECT comms.mark_room_read(current_setting('probe.room')::uuid);
SELECT pg_temp.ok(pg_temp.dot() = current_setting('probe.dot')::integer - 2,
    format('reading a project room reads its new and mention notices (%s, then %s)', current_setting('probe.dot'), pg_temp.dot()));
SELECT pg_temp.act_as_probe();
-- #endregion

-- #region 10. Backdated messages, and the handler
DO $$
BEGIN
    UPDATE comms.notifications SET archived_at = now() WHERE type LIKE 'message.%' AND archived_at IS NULL;
    INSERT INTO comms.dm_messages (thread_id, sender_user_id, body, created_at)
    VALUES (current_setting('probe.g')::uuid, current_setting('probe.a')::uuid, 'An imported line.', now() - interval '1 hour');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM comms.notifications n WHERE n.type LIKE 'message.%' AND n.archived_at IS NULL),
        'a backdated message (a seed, an import) tells nobody');
END $$;

-- A callee that fails: the room address. The message must still land, and nobody is half-told.
CREATE OR REPLACE FUNCTION comms.fn_room_chat_path(p_channel uuid) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    RAISE EXCEPTION 'probe: the address failed';
END;
$$;

SELECT pg_temp.act_as(current_setting('probe.sender')::uuid);
SELECT set_config('probe.rx', comms.send_message('room', current_setting('probe.room')::uuid, 'Still here.')::text, true);
SELECT pg_temp.act_as_probe();

DO $$
BEGIN
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM comms.project_messages m WHERE m.id = current_setting('probe.rx')::uuid)
        AND NOT EXISTS (SELECT 1 FROM comms.notifications n WHERE n.type LIKE 'message.%' AND n.archived_at IS NULL),
        'with a callee failing, the trigger warns and the message still lands, telling nobody');
END $$;
-- #endregion

ROLLBACK;
