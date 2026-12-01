-- =============================================================================================
-- Probe: Tier 3's queue (T&S SN6; EPI §6.2; Decision #340, ruling T2 with T2.2 and T2.3; SEC T3-1,
-- T3-3, T3-4).
--   1. A message sent into a protected room or a protected project DM is queued AFTER it is stored:
--      'unmasked' when Tier 2 masked nothing, 'near_miss' when it masked part of it (T3-4). A message
--      with no body, and one sent after the Projective Unlock, is not queued.
--   2. An edit that changes the body queues it again from the start (T3-1); an UPDATE that leaves the
--      body as it was changes nothing.
--   3. The doors: the lease hands out the oldest leasable rows for two minutes and never the same row
--      twice; a failed attempt counts, keeps its error code (64 characters at most) and backs off; a
--      finished row is gone.
--   4. The window (T2.2): the subject and the same sender's earlier messages in the same room within
--      the minutes asked, at most the count asked, oldest first; another sender's, an older and a
--      deleted message are left out; a pending finding that already names a message is reported.
--   5. Nobody but the service role touches any of it: no client reads the queue or calls a door, and
--      the service role reads the queue only through the doors.
--   6. The drain job and the three dials are seeded.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/tier3_queue.sql
-- A clean run prints only PASS notices; any gap raises `FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

-- #region 0. Fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %', p_what;
    END IF;
    RAISE NOTICE 'PASS %', p_what;
END;
$$;

-- The SQLSTATE a statement raises, or NULL when it succeeds.
CREATE FUNCTION pg_temp.refused(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE;
END;
$$;

-- Act as a signed-in person (or nobody) for the rest of the transaction.
CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims',
        CASE WHEN p_user IS NULL THEN '{}' ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END,
        true);
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
END;
$$;

-- The queue row of a message, as postgres sees it.
CREATE FUNCTION pg_temp.queued(p_kind text, p_message uuid) RETURNS ops.moderation_queue LANGUAGE sql AS $$
    SELECT q.* FROM ops.moderation_queue q WHERE q.message_kind = p_kind AND q.message_id = p_message;
$$;

GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.refused(text), pg_temp.act(uuid) TO PUBLIC;

DO $$
DECLARE
    v_room uuid;
    v_member uuid;
    v_other uuid;
    v_project uuid;
    v_thread uuid;
    v_sender uuid;
BEGIN
    SELECT m.channel_id, m.sender_user_id, c.project_id INTO v_room, v_member, v_project
      FROM comms.project_messages m JOIN comms.project_channels c ON c.id = m.channel_id
     WHERE m.sender_user_id IS NOT NULL AND c.archived_at IS NULL
       AND projects.is_protected_phase(c.project_id)
       AND comms.fn_message_room_freeze('comms.project_messages', c.id) IS NULL
     ORDER BY m.id LIMIT 1;
    IF v_room IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: no protected room with a sender (deno task db:reset)'; END IF;
    SELECT m.sender_user_id INTO v_other FROM comms.project_messages m
     WHERE m.channel_id = v_room AND m.sender_user_id IS NOT NULL AND m.sender_user_id <> v_member
     ORDER BY m.id LIMIT 1;
    IF v_other IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: a second sender in the protected room'; END IF;

    SELECT d.thread_id, d.sender_user_id INTO v_thread, v_sender
      FROM comms.dm_messages d
     WHERE d.project_id IS NOT NULL AND projects.is_protected_phase(d.project_id)
       AND EXISTS (SELECT 1 FROM comms.dm_participants p
                    WHERE p.thread_id = d.thread_id AND p.user_id = d.sender_user_id AND p.deleted_at IS NULL)
     ORDER BY d.id LIMIT 1;
    IF v_thread IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: no protected project DM'; END IF;

    PERFORM set_config('probe.room', v_room::text, true);
    PERFORM set_config('probe.member', v_member::text, true);
    PERFORM set_config('probe.other', v_other::text, true);
    PERFORM set_config('probe.project', v_project::text, true);
    PERFORM set_config('probe.thread', v_thread::text, true);
    PERFORM set_config('probe.sender', v_sender::text, true);
    -- Every row already queued (the seeds' protected messages) is held out of this probe's leases.
    UPDATE ops.moderation_queue SET leased_until = now() + interval '1 day';
END $$;
-- #endregion

-- #region 1. The enqueue
SELECT pg_temp.act(current_setting('probe.member')::uuid);
SET LOCAL ROLE authenticated;
INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
VALUES (current_setting('probe.room')::uuid, current_setting('probe.member')::uuid, 'tier3 probe: the brief reads well');
INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
VALUES (current_setting('probe.room')::uuid, current_setting('probe.member')::uuid, 'tier3 probe: call me on 07700 900123');
RESET ROLE;
SELECT pg_temp.act(current_setting('probe.sender')::uuid);
SET LOCAL ROLE authenticated;
INSERT INTO comms.dm_messages (thread_id, sender_user_id, body)
VALUES (current_setting('probe.thread')::uuid, current_setting('probe.sender')::uuid, 'tier3 probe: a direct word');
RESET ROLE;

DO $$
DECLARE
    v_clean uuid;
    v_masked uuid;
    v_dm uuid;
BEGIN
    SELECT m.id INTO v_clean FROM comms.project_messages m
     WHERE m.channel_id = current_setting('probe.room')::uuid AND m.body = 'tier3 probe: the brief reads well';
    SELECT m.id INTO v_masked FROM comms.project_messages m
     WHERE m.channel_id = current_setting('probe.room')::uuid AND m.body LIKE 'tier3 probe: call me on %';
    SELECT d.id INTO v_dm FROM comms.dm_messages d
     WHERE d.thread_id = current_setting('probe.thread')::uuid AND d.body = 'tier3 probe: a direct word';
    PERFORM set_config('probe.clean', v_clean::text, true);
    PERFORM set_config('probe.masked', v_masked::text, true);
    PERFORM set_config('probe.dm', v_dm::text, true);

    PERFORM pg_temp.ok((pg_temp.queued('project_message', v_clean)).reason = 'unmasked',
        '1a a clean message in a protected room is queued as unmasked');
    PERFORM pg_temp.ok(
        (SELECT m.pii_masked FROM comms.project_messages m WHERE m.id = v_masked)
        AND (pg_temp.queued('project_message', v_masked)).reason = 'near_miss',
        '1b a message Tier 2 masked is queued only as a near-miss (T3-4)');
    PERFORM pg_temp.ok((pg_temp.queued('dm_message', v_dm)).reason = 'unmasked',
        '1c a message in a protected project DM is queued too');
    PERFORM pg_temp.ok(
        (SELECT q.attempts = 0 AND q.leased_until IS NULL AND q.last_error IS NULL
           FROM ops.moderation_queue q WHERE q.message_id = v_clean),
        '1d a queued row starts unleased, unattempted and with no error');
    PERFORM pg_temp.ok(
        (SELECT count(*) FROM ops.moderation_queue q WHERE q.message_id IN (v_clean, v_masked, v_dm)) = 3,
        '1e one row per message');
END $$;
-- #endregion

-- #region 2. An edit queues the message again
DO $$
DECLARE
    v_clean uuid := current_setting('probe.clean')::uuid;
BEGIN
    UPDATE ops.moderation_queue SET attempts = 3, last_error = 'http_503', leased_until = now() + interval '1 hour'
     WHERE message_kind = 'project_message' AND message_id = v_clean;
    UPDATE comms.project_messages SET body = body WHERE id = v_clean;
    PERFORM pg_temp.ok((pg_temp.queued('project_message', v_clean)).attempts = 3,
        '2a an UPDATE that leaves the body as it was changes nothing');
    UPDATE comms.project_messages SET body = 'tier3 probe: the brief reads well, edited' WHERE id = v_clean;
    PERFORM pg_temp.ok(
        (SELECT q.attempts = 0 AND q.last_error IS NULL AND q.leased_until IS NULL AND q.reason = 'unmasked'
           FROM ops.moderation_queue q WHERE q.message_kind = 'project_message' AND q.message_id = v_clean),
        '2b an edit that changes the body queues it again from the start (T3-1)');
    UPDATE comms.project_messages SET body = 'tier3 probe: now mail me at me@example.com' WHERE id = v_clean;
    PERFORM pg_temp.ok((pg_temp.queued('project_message', v_clean)).reason = 'near_miss',
        '2c an edit Tier 2 masks is re-queued as a near-miss');
END $$;
-- #endregion

-- #region 3. The doors
SET LOCAL ROLE service_role;
CREATE TEMP TABLE probe_lease ON COMMIT DROP AS SELECT * FROM ops.lease_moderation_queue(500);
RESET ROLE;
DO $$
DECLARE
    v_ids uuid[] := ARRAY[current_setting('probe.clean')::uuid, current_setting('probe.masked')::uuid,
                          current_setting('probe.dm')::uuid];
BEGIN
    PERFORM pg_temp.ok(
        (SELECT array_agg(l.message_id ORDER BY l.message_id) FROM probe_lease l)
          = (SELECT array_agg(x ORDER BY x) FROM unnest(v_ids) x),
        '3a the lease hands out this probe''s three rows and none held back');
    PERFORM pg_temp.ok(
        (SELECT bool_and(q.leased_until BETWEEN now() + interval '119 seconds' AND now() + interval '121 seconds')
           FROM ops.moderation_queue q WHERE q.message_id = ANY (v_ids)),
        '3b each for two minutes');
END $$;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok((SELECT count(*) FROM ops.lease_moderation_queue(500)) = 0,
    '3c a leased row is not handed out again');
SELECT ops.retry_moderation_queue(
    (SELECT l.id FROM probe_lease l WHERE l.message_id = current_setting('probe.dm')::uuid),
    repeat('x', 80));
SELECT pg_temp.ok(ops.complete_moderation_queue(
    ARRAY(SELECT l.id FROM probe_lease l WHERE l.message_id <> current_setting('probe.dm')::uuid)) = 2,
    '3d finishing two rows deletes two');
RESET ROLE;
SELECT pg_temp.ok(
    (SELECT q.attempts = 1 AND char_length(q.last_error) = 64
            AND q.leased_until BETWEEN now() + interval '59 seconds' AND now() + interval '61 seconds'
       FROM ops.moderation_queue q WHERE q.message_kind = 'dm_message' AND q.message_id = current_setting('probe.dm')::uuid),
    '3e a failed attempt counts, keeps 64 characters of its code and backs off 2^0 minutes');
UPDATE ops.moderation_queue SET attempts = 20
 WHERE message_kind = 'dm_message' AND message_id = current_setting('probe.dm')::uuid;
SET LOCAL ROLE service_role;
SELECT ops.retry_moderation_queue(
    (SELECT l.id FROM probe_lease l WHERE l.message_id = current_setting('probe.dm')::uuid), 'http_503');
RESET ROLE;
SELECT pg_temp.ok(
    (SELECT q.leased_until BETWEEN now() + interval '59 minutes' AND now() + interval '61 minutes'
       FROM ops.moderation_queue q WHERE q.message_kind = 'dm_message' AND q.message_id = current_setting('probe.dm')::uuid),
    '3f the back-off stops at an hour');
SELECT pg_temp.ok(
    NOT EXISTS (SELECT 1 FROM ops.moderation_queue q
                 WHERE q.message_id IN (current_setting('probe.clean')::uuid, current_setting('probe.masked')::uuid)),
    '3g and a finished row is gone');
-- #endregion

-- #region 4. The fragmentation window
DO $$
DECLARE
    v_room uuid := current_setting('probe.room')::uuid;
    v_member uuid := current_setting('probe.member')::uuid;
    v_ids uuid[] := ARRAY[]::uuid[];
    v_id uuid;
    v_subject uuid;
    v_old uuid;
    v_theirs uuid;
    v_gone uuid;
    i int;
BEGIN
    -- Five of the member's messages a second apart, the last the subject; one older than the window,
    -- one by another sender, one deleted.
    FOR i IN 1 .. 5 LOOP
        INSERT INTO comms.project_messages (channel_id, sender_user_id, body, created_at)
        VALUES (v_room, v_member, 'tier3 window ' || i, now() + make_interval(secs => i))
        RETURNING id INTO v_id;
        v_ids := v_ids || v_id;
    END LOOP;
    v_subject := v_ids[5];
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body, created_at)
    VALUES (v_room, v_member, 'tier3 window old', now() - interval '10 minutes') RETURNING id INTO v_old;
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body, created_at)
    VALUES (v_room, current_setting('probe.other')::uuid, 'tier3 window theirs', now() + interval '2 seconds')
    RETURNING id INTO v_theirs;
    INSERT INTO comms.project_messages (channel_id, sender_user_id, body, created_at, deleted_at)
    VALUES (v_room, v_member, 'tier3 window gone', now() + interval '3 seconds', now())
    RETURNING id INTO v_gone;

    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.ok(
        (SELECT array_agg(w.message_id ORDER BY w.created_at, w.message_id)
           FROM ops.tier3_window('project_message', v_subject, 5, 8) w
          WHERE w.message_id = ANY (v_ids)) = v_ids,
        '4a the window holds the sender''s messages up to the subject, oldest first');
    PERFORM pg_temp.ok(
        NOT EXISTS (SELECT 1 FROM ops.tier3_window('project_message', v_subject, 5, 8) w
                     WHERE w.message_id IN (v_old, v_theirs, v_gone)),
        '4b an older message, another sender''s and a deleted one are left out');
    PERFORM pg_temp.ok(
        (SELECT count(*) FROM ops.tier3_window('project_message', v_subject, 5, 8) w WHERE w.is_subject) = 1
        AND (SELECT w.message_id FROM ops.tier3_window('project_message', v_subject, 5, 8) w WHERE w.is_subject) = v_subject,
        '4c the subject is marked');
    PERFORM pg_temp.ok(
        (SELECT array_agg(w.message_id ORDER BY w.created_at, w.message_id)
           FROM ops.tier3_window('project_message', v_subject, 5, 3) w) = v_ids[3:5],
        '4d at most the count asked, the latest kept');
    PERFORM pg_temp.ok(
        (SELECT count(*) FROM ops.tier3_window('project_message', v_gone, 5, 8) w) = 0,
        '4e a deleted subject answers nothing (the drain drops its row)');
    PERFORM pg_temp.ok(
        pg_temp.refused(format('SELECT * FROM ops.tier3_window(%L, %L)', 'listing', v_subject)) = '22023',
        '4f an unknown kind is refused (22023)');

    PERFORM ops.file_automated_finding('fragmentation', 'project_message', v_subject, v_member,
        'evasion_fragmentation',
        jsonb_build_object('ids', jsonb_build_array(v_ids[2], v_ids[3]), 'categories', jsonb_build_array('PHONE_NUMBER'),
                           'scores', jsonb_build_object('PHONE_NUMBER', 0.75)));
    PERFORM ops.file_automated_finding('presidio', 'project_message', v_ids[4], v_member, 'contact_leakage',
        jsonb_build_object('ids', jsonb_build_array(v_ids[4]), 'categories', jsonb_build_array('EMAIL_ADDRESS'),
                           'scores', jsonb_build_object('EMAIL_ADDRESS', 1)));
    PERFORM pg_temp.ok(
        (SELECT array_agg(w.message_id ORDER BY w.created_at) FROM ops.tier3_window('project_message', v_subject, 5, 8) w
          WHERE w.fragment_pending) = v_ids[2:3]
        AND (SELECT array_agg(w.message_id) FROM ops.tier3_window('project_message', v_subject, 5, 8) w
              WHERE w.leak_pending) = ARRAY[v_ids[4]],
        '4g a pending finding that names a message is reported, by detector');
    PERFORM set_config('role', 'postgres', true);
    UPDATE ops.reports SET status = 'dismissed', resolved_at = now(), resolution_notes = 'tier3 probe'
     WHERE reported_subject_id IN (v_subject, v_ids[4]) AND source = 'automated';
    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.ok(
        NOT EXISTS (SELECT 1 FROM ops.tier3_window('project_message', v_subject, 5, 8) w
                     WHERE w.fragment_pending OR w.leak_pending),
        '4h and a resolved one is not');
    PERFORM set_config('role', 'postgres', true);
END $$;
-- #endregion

-- #region 5. The Unlock: nothing more is queued
UPDATE projects.projects SET handover_unlocked_at = now() WHERE id = current_setting('probe.project')::uuid;
SELECT pg_temp.act(current_setting('probe.member')::uuid);
SET LOCAL ROLE authenticated;
INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
VALUES (current_setting('probe.room')::uuid, current_setting('probe.member')::uuid, 'tier3 probe: after the Unlock');
RESET ROLE;
SELECT pg_temp.ok(
    NOT EXISTS (SELECT 1 FROM ops.moderation_queue q JOIN comms.project_messages m ON m.id = q.message_id
                 WHERE m.body = 'tier3 probe: after the Unlock'),
    '5a a message sent after the Unlock is not queued');
-- #endregion

-- #region 6. Nobody but the service role, and only through the doors
SELECT pg_temp.act(current_setting('probe.member')::uuid);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.refused('SELECT 1 FROM ops.moderation_queue LIMIT 1') = '42501',
    '6a a signed-in person cannot read the queue');
SELECT pg_temp.ok(pg_temp.refused('SELECT ops.lease_moderation_queue(1)') = '42501'
    AND pg_temp.refused('SELECT ops.complete_moderation_queue(ARRAY[]::uuid[])') = '42501'
    AND pg_temp.refused(format('SELECT ops.retry_moderation_queue(%L, %L)', gen_random_uuid(), 'x')) = '42501'
    AND pg_temp.refused(format('SELECT * FROM ops.tier3_window(%L, %L)', 'dm_message', gen_random_uuid())) = '42501',
    '6b nor call any of the four doors');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.ok(pg_temp.refused('SELECT ops.lease_moderation_queue(1)') = '42501',
    '6c nor can a guest');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(pg_temp.refused('SELECT 1 FROM ops.moderation_queue LIMIT 1') = '42501'
    AND pg_temp.refused(format('INSERT INTO ops.moderation_queue (message_kind, message_id, reason) VALUES (%L, %L, %L)',
        'dm_message', gen_random_uuid(), 'unmasked')) = '42501',
    '6d the service role reads and writes the queue only through its doors');
RESET ROLE;
SELECT pg_temp.ok(
    (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'ops.moderation_queue'::regclass),
    '6e RLS is on');
SELECT pg_temp.ok(
    NOT has_function_privilege('authenticated', 'comms.tg_enqueue_tier3()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'comms.tg_enqueue_tier3()', 'EXECUTE'),
    '6f the enqueue trigger function is no client''s');
-- #endregion

-- #region 7. The job and the dials
SELECT pg_temp.ok(
    (SELECT s.kind = 'http' AND s.schedule = '* * * * *' AND s.secret_name = 'MODERATION_CRON_SECRET'
            AND s.path = '/api/ops/cron/moderation?limit=100'
       FROM ops.scheduled_jobs s WHERE s.name = 'moderation-drain'),
    '7a moderation-drain runs every minute on its own bearer');
SELECT pg_temp.ok(
    (SELECT p.value = '0.65'::jsonb FROM security.platform_params p WHERE p.key = 'moderation_tier3_review_threshold')
    AND (SELECT p.value = '{"minutes": 5, "max_messages": 8}'::jsonb FROM security.platform_params p
          WHERE p.key = 'moderation_fragment_window')
    AND (SELECT (SELECT count(*) FROM jsonb_object_keys(p.value)) = 12 FROM security.platform_params p
          WHERE p.key = 'moderation_tier3_category_weights'),
    '7b the review threshold, the window and a weight for each of the twelve entities are seeded');
-- #endregion

ROLLBACK;
