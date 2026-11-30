-- =============================================================================================
-- Probe: Tier 1's two database doors and the Tier 2 floor under them (Decision #147; SEC L8, L9;
-- Decision #340, rulings T2.1 and T4; T&S P1d).
--   1. comms.fn_send_is_protected answers a room member and a thread participant exactly what the
--      mask triggers then do; a stranger, a signed-out caller and an unknown kind are refused.
--   2. A direct insert (the PostgREST path, no send door) of each step-1 case into a protected room
--      is stored masked; "Delivered 2026-10-29" is stored as written; the same text outside the phase
--      (the Projective Unlock) is stored as written.
--   3. ops.fn_count_refusal counts for auth.uid() only, once per distinct category, and refuses an
--      unknown surface or category, an empty list and a signed-out caller; no role writes the table
--      directly; a person reads their own counts, a stranger none, an operator all.
--   4. Grants: the two doors are the only client-executable pieces; comms.mask_pii,
--      comms.fn_pii_categories and the helpers are no client's (L9), and the feedback board's screen
--      is a definer so it needs none.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/pii_send_door.sql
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

-- Act as a signed-in person (or nobody) for the rest of the statement's transaction.
CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims',
        CASE WHEN p_user IS NULL THEN '{}' ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END,
        true);
END;
$$;

GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.refused(text), pg_temp.act(uuid) TO authenticated;

DO $$
DECLARE
    v_room uuid;
    v_member uuid;
    v_project uuid;
    v_thread uuid;
    v_sender uuid;
    v_stranger uuid;
    v_admin uuid;
BEGIN
    SELECT m.channel_id, m.sender_user_id, c.project_id INTO v_room, v_member, v_project
      FROM comms.project_messages m JOIN comms.project_channels c ON c.id = m.channel_id
     WHERE m.sender_user_id IS NOT NULL AND c.archived_at IS NULL
       AND projects.is_protected_phase(c.project_id)
       AND comms.fn_message_room_freeze('comms.project_messages', c.id) IS NULL
     ORDER BY m.id LIMIT 1;
    IF v_room IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: no protected room with a sender (deno task db:reset)'; END IF;

    SELECT d.thread_id, d.sender_user_id INTO v_thread, v_sender
      FROM comms.dm_messages d
     WHERE d.project_id IS NOT NULL AND projects.is_protected_phase(d.project_id)
       AND EXISTS (SELECT 1 FROM comms.dm_participants p
                    WHERE p.thread_id = d.thread_id AND p.user_id = d.sender_user_id AND p.deleted_at IS NULL)
     ORDER BY d.id LIMIT 1;
    IF v_thread IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: no protected project DM'; END IF;

    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE u.user_id NOT IN (v_member, v_sender)
       AND NOT EXISTS (SELECT 1 FROM projects.fn_engaged_projects(u.user_id) e WHERE e.project_id = v_project)
       AND NOT EXISTS (SELECT 1 FROM comms.dm_participants p WHERE p.thread_id = v_thread AND p.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;
    SELECT a.user_id INTO v_admin FROM ops.admin_users a ORDER BY a.user_id LIMIT 1;
    IF v_stranger IS NULL OR v_admin IS NULL THEN RAISE EXCEPTION 'FAIL no fixture: a stranger and an operator'; END IF;

    PERFORM set_config('probe.room', v_room::text, true);
    PERFORM set_config('probe.member', v_member::text, true);
    PERFORM set_config('probe.project', v_project::text, true);
    PERFORM set_config('probe.thread', v_thread::text, true);
    PERFORM set_config('probe.sender', v_sender::text, true);
    PERFORM set_config('probe.stranger', v_stranger::text, true);
    PERFORM set_config('probe.admin', v_admin::text, true);
END $$;
-- #endregion

-- #region 1. The phase door
SELECT pg_temp.act(current_setting('probe.member')::uuid);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(comms.fn_send_is_protected('room', current_setting('probe.room')::uuid),
    '1a a member of a protected room is told it is protected');
SELECT pg_temp.ok(comms.fn_send_is_protected('request', current_setting('probe.project')::uuid),
    '1b a request about a protected project is protected');
SELECT pg_temp.ok(pg_temp.refused(format('SELECT comms.fn_send_is_protected(%L, %L)', 'chat', current_setting('probe.room'))) = '22023',
    '1c an unknown kind is refused (22023)');
RESET ROLE;

SELECT pg_temp.act(current_setting('probe.sender')::uuid);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(comms.fn_send_is_protected('thread', current_setting('probe.thread')::uuid),
    '1d a participant of a protected project DM is told it is protected');
INSERT INTO comms.dm_messages (thread_id, sender_user_id, body)
VALUES (current_setting('probe.thread')::uuid, current_setting('probe.sender')::uuid, 'me＠example.com or wa.me/447700900123');
SELECT pg_temp.ok(
    (SELECT d.pii_masked AND d.body = '[email hidden] or [link hidden]' AND d.pii_categories = ARRAY['email', 'contact_link']
       FROM comms.dm_messages d WHERE d.sender_user_id = current_setting('probe.sender')::uuid
      ORDER BY d.created_at DESC, d.id DESC LIMIT 1),
    '1e and the DM trigger then masks exactly as the door said');
RESET ROLE;

SELECT pg_temp.act(current_setting('probe.stranger')::uuid);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.refused(format('SELECT comms.fn_send_is_protected(%L, %L)', 'room', current_setting('probe.room'))) = '42501',
    '1f a stranger is told nothing about a room (42501)');
SELECT pg_temp.ok(pg_temp.refused(format('SELECT comms.fn_send_is_protected(%L, %L)', 'thread', current_setting('probe.thread'))) = '42501',
    '1g a stranger is told nothing about a thread (42501)');
RESET ROLE;

SELECT pg_temp.act(NULL);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.refused(format('SELECT comms.fn_send_is_protected(%L, %L)', 'room', current_setting('probe.room'))) = '42501',
    '1h a signed-out caller is refused (42501)');
RESET ROLE;
-- #endregion

-- #region 2. The floor: a direct insert is masked inside the phase, stored as written outside it
CREATE TEMP TABLE probe_cases (n int, body text, expect text[]) ON COMMIT DROP;
GRANT SELECT ON probe_cases TO authenticated;
INSERT INTO probe_cases VALUES
    (1, 'Call me on ０７７００ ９００１２３ tonight', ARRAY['phone']),
    (2, 'me＠example.com works best', ARRAY['email']),
    (3, 'write to name at gmail dot com', ARRAY['email']),
    (4, 'Card 4111 1111 1111 1111 exp 12/28', ARRAY['card']),
    (5, 'IBAN GB82 WEST 1234 5698 7654 32 please', ARRAY['iban']),
    (6, 'BTC 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', ARRAY['crypto']),
    (7, 'wa.me/447700900123', ARRAY['contact_link']),
    (8, 'find me @hannah.cole on instagram', ARRAY['social_handle']);
SELECT pg_temp.act(current_setting('probe.member')::uuid);
SET LOCAL ROLE authenticated;
INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
SELECT current_setting('probe.room')::uuid, current_setting('probe.member')::uuid, c.body FROM probe_cases c ORDER BY c.n;
RESET ROLE;
SELECT pg_temp.ok(
    (SELECT count(*) FROM probe_cases c
       JOIN comms.project_messages m ON m.channel_id = current_setting('probe.room')::uuid
                                    AND m.sender_user_id = current_setting('probe.member')::uuid
                                    AND m.created_at = now()
      WHERE m.pii_masked AND m.pii_categories = c.expect AND m.body = (SELECT x.masked FROM comms.fn_pii_scan(c.body) x)
        AND m.body <> c.body) = 8,
    '2a every step-1 case inserted directly into a protected room is stored masked');
SELECT pg_temp.act(current_setting('probe.member')::uuid);
SET LOCAL ROLE authenticated;
INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
VALUES (current_setting('probe.room')::uuid, current_setting('probe.member')::uuid, 'Delivered 2026-10-29');
SELECT pg_temp.ok(
    (SELECT NOT m.pii_masked AND m.body = 'Delivered 2026-10-29' FROM comms.project_messages m
      WHERE m.channel_id = current_setting('probe.room')::uuid AND m.body LIKE 'Delivered 2026-10-29%'
      ORDER BY m.created_at DESC, m.id DESC LIMIT 1),
    '2b "Delivered 2026-10-29" is stored as written (#147 (e))');
RESET ROLE;

-- The Projective Unlock, as the handover door would set it.
UPDATE projects.projects SET handover_unlocked_at = now() WHERE id = current_setting('probe.project')::uuid;
SELECT pg_temp.act(current_setting('probe.member')::uuid);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(NOT comms.fn_send_is_protected('room', current_setting('probe.room')::uuid),
    '2c after the Unlock the door says the room is not protected');
INSERT INTO comms.project_messages (channel_id, sender_user_id, body)
VALUES (current_setting('probe.room')::uuid, current_setting('probe.member')::uuid, 'After handover: me＠example.com, 07700 900123');
SELECT pg_temp.ok(
    (SELECT NOT m.pii_masked AND m.body = 'After handover: me＠example.com, 07700 900123' FROM comms.project_messages m
      WHERE m.channel_id = current_setting('probe.room')::uuid AND m.body LIKE 'After handover:%'
      ORDER BY m.created_at DESC, m.id DESC LIMIT 1),
    '2d and the same text is stored as written');
RESET ROLE;
-- #endregion

-- #region 3. The refusal counter
SELECT pg_temp.act(current_setting('probe.member')::uuid);
SET LOCAL ROLE authenticated;
SELECT ops.fn_count_refusal('message', ARRAY['phone', 'email', 'phone']);
SELECT ops.fn_count_refusal('message', ARRAY['phone']);
SELECT ops.fn_count_refusal('request', ARRAY['card']);
SELECT pg_temp.ok(
    (SELECT array_agg(r.surface || ':' || r.category || '=' || r.refusals ORDER BY r.surface, r.category)
       FROM ops.refusal_counts r WHERE r.user_id = current_setting('probe.member')::uuid
        AND r.day = (now() AT TIME ZONE 'UTC')::date)
    = ARRAY['message:email=1', 'message:phone=2', 'request:card=1'],
    '3a one row a day, surface and category, counted once per distinct category, read by its person');
SELECT pg_temp.ok(pg_temp.refused($q$SELECT ops.fn_count_refusal('chat', ARRAY['phone'])$q$) = '23514',
    '3b an unknown surface is refused (23514)');
SELECT pg_temp.ok(pg_temp.refused($q$SELECT ops.fn_count_refusal('message', ARRAY['bank'])$q$) = '23514',
    '3c an unknown category is refused (23514)');
SELECT pg_temp.ok(pg_temp.refused($q$SELECT ops.fn_count_refusal('message', '{}'::text[])$q$) = '22023',
    '3d an empty list is refused (22023)');
SELECT pg_temp.ok(pg_temp.refused(format(
        'INSERT INTO ops.refusal_counts (user_id, day, surface, category) VALUES (%L, current_date, %L, %L)',
        current_setting('probe.member'), 'message', 'iban')) = '42501',
    '3e no client writes the table directly (42501)');
SELECT pg_temp.ok(pg_temp.refused($q$UPDATE ops.refusal_counts SET refusals = 1$q$) = '42501'
              AND pg_temp.refused($q$DELETE FROM ops.refusal_counts$q$) = '42501',
    '3f nor rewrites or deletes a count (42501)');
RESET ROLE;

SELECT pg_temp.act(current_setting('probe.stranger')::uuid);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) FROM ops.refusal_counts WHERE user_id = current_setting('probe.member')::uuid) = 0,
    '3g a stranger reads nobody else''s counts');
RESET ROLE;

SELECT pg_temp.act(current_setting('probe.admin')::uuid);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) FROM ops.refusal_counts WHERE user_id = current_setting('probe.member')::uuid) = 3,
    '3h an operator reads everyone''s');
RESET ROLE;

SELECT pg_temp.act(NULL);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(pg_temp.refused($q$SELECT ops.fn_count_refusal('message', ARRAY['phone'])$q$) = '42501',
    '3i a signed-out caller counts nothing (42501)');
RESET ROLE;
-- #endregion

-- #region 4. Grants and the feedback screen (SEC L9)
DO $$
BEGIN
    PERFORM pg_temp.ok(
        has_function_privilege('authenticated', 'comms.fn_send_is_protected(text,uuid,uuid)', 'EXECUTE')
        AND has_function_privilege('authenticated', 'ops.fn_count_refusal(text,text[])', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'comms.fn_send_is_protected(text,uuid,uuid)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'ops.fn_count_refusal(text,text[])', 'EXECUTE'),
        '4a the two doors are signed-in callers''');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM pg_proc p
         WHERE p.pronamespace = 'comms'::regnamespace
           AND p.proname IN ('mask_pii', 'fn_pii_categories', 'fn_pii_scan', 'fn_pii_normalize', 'fn_pii_span',
                             'fn_pii_mask_pass', 'fn_pii_luhn_valid', 'fn_pii_iban_valid', 'fn_dm_bound_project')
           AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))),
        '4b no client executes the masker, the categoriser or a helper (no oracle)');
    PERFORM pg_temp.ok(
        (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'community.fn_feedback_idea_screen()'::regprocedure),
        '4c the feedback board''s screen is a definer, so it needs no client grant on the masker');
END $$;
-- #endregion

ROLLBACK;
