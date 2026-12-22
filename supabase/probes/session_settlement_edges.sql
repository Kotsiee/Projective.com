-- =============================================================================================
-- Probe: no evidence, no automatic release (audit S-08, S-09; Decision #343, ruling C5 (a);
-- Decision #383, ruling R6).
--
--   1  a sitting with no evidence does not release at +24 h: its attendee is asked, once
--   2  a yes is evidence, and the next sweep releases; the sweep stays the only thing moving money
--   3  a no is a no-show claim
--   4  silence for session_review_hold_days opens a case on the desk
--   5  the host cannot answer, and a sitting with evidence is not asked about
--   6  a tracked sitting still releases at +24 h, and a provider no-show still refunds
--   7  S-09: a cancelled block's started sitting keeps its claim and its join link
--   8  replaying the sweep moves nothing twice
--   9  a case dismissed on a group sitting stays dismissed, for that seat alone, and the seat pays out
--      after the last sitting
--  10  several unrecorded sittings on one seat open their cases one at a time, the earliest first
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/session_settlement_edges.sql
-- A clean run prints only PASS notices; any failure raises `FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;
-- The pg_temp helpers below run as anon and authenticated, and 00002500 gives a new function no PUBLIC
-- EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %', p_label;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_user IS NULL THEN
        PERFORM set_config('role', 'postgres', true);
        PERFORM set_config('request.jwt.claims', '', true);
    ELSE
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
        PERFORM set_config('role', 'authenticated', true);
    END IF;
END $$;

DO $$
DECLARE v_project uuid; v_stage uuid; v_host uuid; v_a uuid;
BEGIN
    SELECT p.id, s.id, p.owner_user_id INTO v_project, v_stage, v_host
      FROM projects.projects p JOIN projects.project_stages s ON s.project_id = p.id
     WHERE p.owner_user_id IS NOT NULL AND p.owner_team_id IS NULL AND p.status::text NOT IN ('completed', 'cancelled', 'archived')
     ORDER BY p.id, s.id LIMIT 1;
    SELECT u.user_id INTO v_a FROM org.users_public u
     WHERE u.user_id <> v_host
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;
    PERFORM set_config('probe.project', v_project::text, true);
    PERFORM set_config('probe.stage', v_stage::text, true);
    PERFORM set_config('probe.host', v_host::text, true);
    PERFORM set_config('probe.a', v_a::text, true);
END $$;

-- A sitting ended p_ago ago with a per-sitting escrow held for the attendee. Answers the sitting id;
-- the escrow is in probe.escrow.
CREATE FUNCTION pg_temp.sitting(p_tag text, p_ago interval, p_room boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_cohort uuid; v_member uuid; v_event uuid; v_escrow uuid;
BEGIN
    INSERT INTO projects.cohorts (project_id, project_stage_id, name)
    VALUES (current_setting('probe.project')::uuid, current_setting('probe.stage')::uuid, 'Probe ' || p_tag)
    RETURNING id INTO v_cohort;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id) VALUES (v_cohort, v_a) RETURNING id INTO v_member;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time, status, meeting_provider, provider_meeting_id)
    VALUES (v_cohort, 'Probe ' || p_tag, now() - p_ago - interval '1 hour', now() - p_ago, 'scheduled',
            CASE WHEN p_room THEN 'zoom' END, CASE WHEN p_room THEN 'edge-' || p_tag END)
    RETURNING id INTO v_event;
    INSERT INTO finance.escrows (project_stage_id, cohort_membership_id, session_event_id, payer_user_id,
                                 payee_type, payee_id, amount_cents, currency, status)
    VALUES (current_setting('probe.stage')::uuid, v_member, v_event, v_a, 'freelancer',
            current_setting('probe.host')::uuid, 10000, 'GBP', 'held')
    RETURNING id INTO v_escrow;
    IF p_room THEN
        UPDATE scheduling.rooms SET provider_host_id = 'host-account' WHERE session_event_id = v_event;
    END IF;
    PERFORM set_config('probe.escrow', v_escrow::text, true);
    RETURN v_event;
END $$;

CREATE FUNCTION pg_temp.escrow_status(p_event uuid) RETURNS text LANGUAGE sql AS $$
    SELECT status::text FROM finance.escrows WHERE session_event_id = p_event;
$$;

CREATE FUNCTION pg_temp.sweep() RETURNS jsonb LANGUAGE sql AS $$
    SELECT finance.auto_release_session_escrow(now());
$$;

-- #region 1. No evidence: held, and asked once
DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_event uuid := pg_temp.sitting('held', interval '25 hours');
    v jsonb;
BEGIN
    v := pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.escrow_status(v_event) = 'held', '1 no evidence does not release at +24 h');
    PERFORM pg_temp.check((SELECT count(*) = 1 FROM comms.notifications n
        WHERE n.type = 'session.review_requested' AND n.entity_id = v_event AND n.user_id = v_a),
        '1 the attendee is asked');
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check((SELECT count(*) = 1 FROM comms.notifications n
        WHERE n.type = 'session.review_requested' AND n.entity_id = v_event), '1 once');
    PERFORM set_config('probe.held', v_event::text, true);
END $$;
-- #endregion

-- #region 2. A yes
DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_event uuid := current_setting('probe.held')::uuid;
BEGIN
    PERFORM pg_temp.act(v_a);
    PERFORM projects.answer_session_review(v_event, true);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.check(pg_temp.escrow_status(v_event) = 'held', '2 the answer itself moves no money');
    PERFORM pg_temp.check(projects.fn_session_presence(v_event) ->> 'outcome' = 'successful', '2 it is evidence');
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.escrow_status(v_event) = 'released', '2 and the next sweep releases');
END $$;
-- #endregion

-- #region 3. A no
DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_event uuid := pg_temp.sitting('no', interval '25 hours');
    v jsonb;
BEGIN
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.act(v_a);
    v := projects.answer_session_review(v_event, false);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.check(v ->> 'dispute_id' IS NOT NULL AND pg_temp.escrow_status(v_event) = 'held',
        '3 a no is a no-show claim, and the money stays held');
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.escrow_status(v_event) = 'held', '3 the sweep leaves a disputed sitting alone');
END $$;
-- #endregion

-- #region 4. Silence
DO $$
DECLARE
    v_event uuid := pg_temp.sitting('silent', interval '8 days');
    v_status text;
BEGIN
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.escrow_status(v_event) = 'held'
        AND NOT EXISTS (SELECT 1 FROM finance.disputes d WHERE d.session_event_id = v_event),
        '4 the attendee is asked before anything else, however late');
    PERFORM pg_temp.sweep();
    SELECT d.status::text INTO v_status FROM finance.disputes d WHERE d.session_event_id = v_event;
    PERFORM pg_temp.check(v_status = 'awaiting_response', '4 silence past the hold opens a case');
    PERFORM pg_temp.check((SELECT audit ->> 'verdict' = 'ambiguous' FROM finance.disputes d
        WHERE d.session_event_id = v_event), '4 which the logs cannot settle');
    PERFORM pg_temp.check(pg_temp.escrow_status(v_event) = 'held', '4 and the money stays held');
END $$;
-- #endregion

-- #region 5. Who may answer
DO $$
DECLARE
    v_host uuid := current_setting('probe.host')::uuid;
    v_event uuid := pg_temp.sitting('who', interval '25 hours');
BEGIN
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.act(v_host);
    BEGIN
        PERFORM projects.answer_session_review(v_event, true);
        RAISE EXCEPTION 'FAIL 5 a host answered their own review';
    EXCEPTION WHEN SQLSTATE 'PS409' THEN
        RAISE NOTICE 'PASS 5 a host''s word is not evidence [%]', SQLERRM;
    END;
    PERFORM pg_temp.act(NULL);

    v_event := pg_temp.sitting('tracked', interval '25 hours', true);
    INSERT INTO projects.session_attendance (session_event_id, user_id, joined_at, source)
    VALUES (v_event, v_host, now() - interval '26 hours', 'webhook'),
           (v_event, current_setting('probe.a')::uuid, now() - interval '26 hours', 'webhook');
    PERFORM pg_temp.act(current_setting('probe.a')::uuid);
    BEGIN
        PERFORM projects.answer_session_review(v_event, true);
        RAISE EXCEPTION 'FAIL 5 a sitting with evidence took an answer';
    EXCEPTION WHEN SQLSTATE 'PS409' THEN
        RAISE NOTICE 'PASS 5 a sitting with evidence is not waiting for an answer [%]', SQLERRM;
    END;
    PERFORM pg_temp.act(NULL);
    PERFORM set_config('probe.tracked', v_event::text, true);
END $$;
-- #endregion

-- #region 6. Evidence still settles
DO $$
DECLARE
    v_event uuid := current_setting('probe.tracked')::uuid;
    v_noshow uuid := pg_temp.sitting('noshow', interval '2 hours', true);
BEGIN
    INSERT INTO projects.session_attendance (session_event_id, user_id, joined_at, source)
    VALUES (v_noshow, current_setting('probe.a')::uuid, now() - interval '3 hours', 'webhook');
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.escrow_status(v_event) = 'released', '6 a tracked sitting releases at +24 h');
    PERFORM pg_temp.check(pg_temp.escrow_status(v_noshow) = 'refunded', '6 a provider no-show refunds at once');
    PERFORM set_config('probe.noshow', v_noshow::text, true);
END $$;
-- #endregion

-- #region 7. S-09
DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_event uuid := pg_temp.sitting('block', interval '-10 minutes');
    v jsonb;
BEGIN
    UPDATE projects.session_events
       SET start_time = now() - interval '5 minutes', end_time = now() + interval '55 minutes',
           attendee_join_url = 'https://zoom.us/j/block'
     WHERE id = v_event;
    UPDATE projects.cohort_memberships cm SET status = 'cancelled', cancelled_at = now()
      FROM projects.session_events se
     WHERE se.id = v_event AND cm.cohort_id = se.cohort_id;

    PERFORM pg_temp.check(projects.fn_seated_on(v_event, v_a), '7 a held sitting keeps its seat after the block is cancelled');
    -- As their session, but not as a client role: only definers may call this door.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
    v := projects.session_join_link(v_event);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.check(v ->> 'state' = 'open', '7 and its join link');
    PERFORM pg_temp.act(v_a);
    v := projects.claim_session_no_show(v_event, 'Probe');
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.check(v ->> 'dispute_id' IS NOT NULL, '7 and its no-show claim');

    UPDATE finance.escrows SET status = 'refunded' WHERE session_event_id = v_event;
    PERFORM pg_temp.check(NOT projects.fn_seated_on(v_event, v_a), '7 a cancelled seat with nothing held has no seat');
END $$;
-- #endregion

-- #region 8. Replay
DO $$
DECLARE
    v jsonb;
BEGIN
    PERFORM pg_temp.sweep();
    v := pg_temp.sweep();
    PERFORM pg_temp.check((v ->> 'released')::integer = 0 AND (v ->> 'refunded')::integer = 0
        AND (v ->> 'review_cases')::integer = 0, '8 replaying the sweep moves nothing twice');
END $$;
-- #endregion

-- #region 9. A dismissed case stays dismissed, for that seat alone
-- A GROUP cohort whose sittings ended `p_agos` ago (negative: still ahead), nothing on record, with a
-- funded whole-cohort seat for each of `p_users`. Answers the cohort.
CREATE FUNCTION pg_temp.group_run(p_agos interval[], p_users uuid[]) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_project uuid; v_stage uuid; v_cohort uuid; v_member uuid; v_ago interval; v_user uuid;
BEGIN
    INSERT INTO projects.projects (owner_user_id, title, format, session_kind, status, visibility, publish_visibility, currency)
    VALUES (current_setting('probe.host')::uuid, 'Probe group', 'session', 'group', 'active', 'unlisted', 'unlisted', 'GBP')
    RETURNING id INTO v_project;
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_project, 'Sessions', 0) RETURNING id INTO v_stage;
    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe group', 10, 'active')
    RETURNING id INTO v_cohort;
    FOREACH v_ago IN ARRAY p_agos LOOP
        INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
        VALUES (v_cohort, 'Probe group sitting', now() - v_ago - interval '1 hour', now() - v_ago);
    END LOOP;
    FOREACH v_user IN ARRAY p_users LOOP
        INSERT INTO projects.cohort_memberships (cohort_id, user_id) VALUES (v_cohort, v_user) RETURNING id INTO v_member;
        INSERT INTO finance.escrows (project_stage_id, cohort_membership_id, payer_user_id,
                                     payee_type, payee_id, amount_cents, currency, status)
        VALUES (v_stage, v_member, v_user, 'freelancer',
                current_setting('probe.host')::uuid, 10000, 'GBP', 'held');
    END LOOP;
    RETURN v_cohort;
END $$;

-- A seat's cases as `[status, …]`, oldest sitting first.
CREATE FUNCTION pg_temp.cases(p_cohort uuid, p_user uuid) RETURNS text LANGUAGE sql AS $$
    SELECT COALESCE(string_agg(d.status::text, ',' ORDER BY se.start_time, d.created_at), 'none')
      FROM finance.disputes d
      JOIN finance.escrows e ON e.id = d.escrow_id
      JOIN projects.cohort_memberships cm ON cm.id = e.cohort_membership_id
      JOIN projects.session_events se ON se.id = d.session_event_id
     WHERE cm.cohort_id = p_cohort AND cm.user_id = p_user;
$$;

CREATE FUNCTION pg_temp.dismiss(p_cohort uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT finance.fn_settle_dispute(d.id, 'release', NULL, NULL, 'Probe: it was held')
      FROM finance.disputes d
      JOIN finance.escrows e ON e.id = d.escrow_id
      JOIN projects.cohort_memberships cm ON cm.id = e.cohort_membership_id
     WHERE cm.cohort_id = p_cohort AND cm.user_id = p_user AND d.status::text NOT LIKE 'resolved\_%';
$$;

-- The sitting the attendee's sidebar asks about.
CREATE FUNCTION pg_temp.asked_about(p_cohort uuid, p_user uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    v := projects.get_session_workspace((SELECT c.project_id FROM projects.cohorts c WHERE c.id = p_cohort));
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN (v ->> 'reviewable_sitting_id')::uuid;
END $$;

CREATE FUNCTION pg_temp.seat_money(p_cohort uuid, p_user uuid) RETURNS text LANGUAGE sql AS $$
    SELECT cm.status::text || '/' || e.status FROM projects.cohort_memberships cm
      JOIN finance.escrows e ON e.cohort_membership_id = cm.id
     WHERE cm.cohort_id = p_cohort AND cm.user_id = p_user;
$$;

DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_b uuid;
    v_cohort uuid;
    v_last uuid;
BEGIN
    SELECT u.user_id INTO v_b FROM org.users_public u
     WHERE u.user_id NOT IN (v_a, current_setting('probe.host')::uuid)
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;

    v_cohort := pg_temp.group_run(ARRAY[interval '8 days', interval '-6 days'], ARRAY[v_a, v_b]);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.cases(v_cohort, v_a) = 'awaiting_response' AND pg_temp.cases(v_cohort, v_b) = 'awaiting_response',
        '9 silence on an unrecorded group sitting opens one case for each seat');
    PERFORM pg_temp.dismiss(v_cohort, v_a);
    PERFORM pg_temp.check(pg_temp.seat_money(v_cohort, v_a) = 'active/held', '9 a dismissal with sittings ahead pays nothing early');
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.cases(v_cohort, v_a) = 'resolved_release', '9 and the sweep does not open the case again ['
        || pg_temp.cases(v_cohort, v_a) || ']');
    PERFORM pg_temp.check(pg_temp.cases(v_cohort, v_b) = 'awaiting_response', '9 another seat''s case is its own');

    -- The run ends with its last sitting on record: the dismissed one no longer holds the seat back.
    SELECT se.id INTO v_last FROM projects.session_events se WHERE se.cohort_id = v_cohort ORDER BY se.start_time DESC LIMIT 1;
    UPDATE projects.session_events SET start_time = now() - interval '26 hours', end_time = now() - interval '25 hours' WHERE id = v_last;
    INSERT INTO projects.session_attendance (session_event_id, user_id, joined_at, source)
    VALUES (v_last, v_a, now() - interval '26 hours', 'confirmed');
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.seat_money(v_cohort, v_a) = 'completed/released', '9 the seat pays out after the last sitting');
    PERFORM pg_temp.check(pg_temp.seat_money(v_cohort, v_b) = 'active/held', '9 and the seat still in dispute does not');

    -- An attendee who said no, and lost, is not asked the same question again.
    v_cohort := pg_temp.group_run(ARRAY[interval '25 hours', interval '-6 days'], ARRAY[v_a]);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.asked_about(v_cohort, v_a) IS NOT NULL, '9 an unrecorded sitting asks its attendee');
    PERFORM pg_temp.act(v_a);
    PERFORM projects.answer_session_review((SELECT se.id FROM projects.session_events se
        WHERE se.cohort_id = v_cohort ORDER BY se.start_time LIMIT 1), false);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.dismiss(v_cohort, v_a);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.asked_about(v_cohort, v_a) IS NULL, '9 once ruled on, it is not asked about again');
END $$;
-- #endregion

-- #region 10. Several unrecorded sittings on one seat
DO $$
DECLARE
    v_a uuid := current_setting('probe.a')::uuid;
    v_cohort uuid := pg_temp.group_run(ARRAY[interval '9 days', interval '8 days', interval '-6 days'], ARRAY[current_setting('probe.a')::uuid]);
BEGIN
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.cases(v_cohort, v_a) = 'awaiting_response', '10 two silent sittings open one case, the earlier first ['
        || pg_temp.cases(v_cohort, v_a) || ']');
    PERFORM pg_temp.dismiss(v_cohort, v_a);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.cases(v_cohort, v_a) = 'resolved_release,awaiting_response', '10 the next follows once it is ruled ['
        || pg_temp.cases(v_cohort, v_a) || ']');
    PERFORM pg_temp.dismiss(v_cohort, v_a);
    PERFORM pg_temp.sweep();
    PERFORM pg_temp.check(pg_temp.cases(v_cohort, v_a) = 'resolved_release,resolved_release', '10 and then there are no more');
END $$;
-- #endregion

ROLLBACK;
