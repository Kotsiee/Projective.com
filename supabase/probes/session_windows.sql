-- =============================================================================================
-- Probe: the money window, the late-booking grace and the provider's move (SCHEDULING audit S-12,
-- S-22, §12.2; Decision #343, ruling C2 (b)).
--
--   1. A money-bearing event (a sitting's mirror) is decided at the money window: its vote deadline
--      is at least `session_cancel_notice_hours` before the event's own start AND every option
--      (scheduling.fn_vote_deadline, by fn_event_is_money_bearing). A sync keeps 12 hours. Before the
--      fix the sitting's deadline was 12 hours out too, so a move could carry at T−13 h.
--   2. The grace: a group seat booked six hours before its first sitting refunds in full when it is
--      cancelled 30 minutes after its hold, and forfeits at 61 minutes (projects.fn_cancel_terms,
--      through cancel_cohort_membership); a 1-1 sitting booked inside the notice the same. The
--      workspace preview (fn_cancel_preview) answers the same before the press.
--   3. The backstop: a host-proposed move of a 1-1 sitting decided inside the money window refunds the
--      attendee who did not back it, as a provider cancellation, and not one who confirmed it.
--   4. A group cohort's sitting mirror is seated with the provider and every seat-holder
--      (fn_sync_sitting_mirrors, through trg_cohort_seat_mirrors), a cancelled seat leaves it; a group
--      vote carries and moves the sitting, its seat-holders on the roster; and once the cohort has
--      started, a seat-holder who did not back the carried move takes the dissent exit — the sittings
--      not yet held refunded, the held one paid — while a supporter forfeits (Decision #344 (f),
--      Option A).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/session_windows.sql
--
-- A clean run prints only PASS notices; any failure raises `FAIL …` and aborts. The clock cannot move
-- inside one transaction, so "30 minutes after the hold" is an escrow held 30 minutes before now, and
-- its sitting is placed six hours after that hold. The seed has no group engagement, so the probe
-- builds every engagement it needs for a seeded provider who publishes a personal schedule.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

-- #region 0. Fixtures (as postgres)
-- The first start at or after p_after, on the hour, that the provider's calendar has free for p_mins.
CREATE FUNCTION pg_temp.free_after(p_schedule uuid, p_after timestamptz, p_mins integer)
RETURNS timestamptz LANGUAGE plpgsql AS $$
DECLARE t timestamptz := date_trunc('hour', p_after) + interval '1 hour';
BEGIN
    FOR i IN 1 .. 2000 LOOP
        IF scheduling.fn_slot_is_free(p_schedule, t, t + make_interval(mins => p_mins)) THEN
            RETURN t;
        END IF;
        t := t + interval '1 hour';
    END LOOP;
    RAISE EXCEPTION 'FAIL no fixture: no free hour on schedule %', p_schedule;
END $$;

-- An engagement of the host's: a project, its stage and one cohort. Returns the cohort.
CREATE FUNCTION pg_temp.engagement(p_kind text, p_seats integer, p_status text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_project uuid; v_stage uuid; v_cohort uuid;
BEGIN
    INSERT INTO projects.projects (owner_user_id, title, format, session_kind, status, visibility, publish_visibility, currency)
    VALUES (current_setting('probe.host')::uuid, 'Probe ' || p_kind || ' session', 'session', p_kind, 'active',
            'unlisted', 'unlisted', 'USD')
    RETURNING id INTO v_project;
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_project, 'Sessions', 0)
    RETURNING id INTO v_stage;
    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe cohort', p_seats, p_status::projects.cohort_status)
    RETURNING id INTO v_cohort;
    RETURN v_cohort;
END $$;

-- A sitting of a cohort and its calendar mirror on the host's schedule. Returns the mirror.
CREATE FUNCTION pg_temp.sitting(p_cohort uuid, p_start timestamptz)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_sitting uuid; v_mirror uuid; v_project uuid;
BEGIN
    SELECT project_id INTO v_project FROM projects.cohorts WHERE id = p_cohort;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
    VALUES (p_cohort, 'Probe sitting', p_start, p_start + interval '1 hour')
    RETURNING id INTO v_sitting;
    INSERT INTO scheduling.events (schedule_id, project_id, kind, status, title, starts_at, ends_at,
                                   attendee_count, capacity, source_session_event_id, created_by)
    VALUES (current_setting('probe.schedule')::uuid, v_project, 'session', 'confirmed', 'Probe sitting',
            p_start, p_start + interval '1 hour', 1, 1, v_sitting, current_setting('probe.host')::uuid)
    RETURNING id INTO v_mirror;
    RETURN v_mirror;
END $$;

-- A held seat for p_user on p_cohort, its money held at p_held_at; p_sitting names a 1-1 sitting's own
-- escrow (NULL for a group seat's one escrow). Returns the membership.
CREATE FUNCTION pg_temp.seat(p_cohort uuid, p_user uuid, p_held_at timestamptz, p_sitting uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_m uuid; v_stage uuid;
BEGIN
    SELECT project_stage_id INTO v_stage FROM projects.cohorts WHERE id = p_cohort;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, joined_at)
    VALUES (p_cohort, p_user, 1, 'active', p_held_at) RETURNING id INTO v_m;
    INSERT INTO finance.escrows (project_stage_id, cohort_membership_id, session_event_id, payer_user_id,
                                 payee_type, payee_id, amount_cents, currency, status)
    VALUES (v_stage, v_m, p_sitting, p_user, 'freelancer', current_setting('probe.host')::uuid, 5000, 'USD', 'held');
    UPDATE finance.escrows SET created_at = p_held_at WHERE cohort_membership_id = v_m;
    RETURN v_m;
END $$;

DO $$
DECLARE
    v_host uuid; v_schedule uuid; v_a uuid; v_b uuid; v_c uuid;
BEGIN
    SELECT s.owner_id, s.id INTO v_host, v_schedule
      FROM scheduling.schedules s
     WHERE s.owner_type = 'user' AND scheduling.fn_schedule_is_public(s.id) AND NOT org.fn_is_minor(s.owner_id)
     ORDER BY s.id LIMIT 1;
    SELECT w.owner_id INTO v_a FROM finance.wallets w
     WHERE w.currency = 'USD' AND w.owner_type IN ('user', 'freelancer') AND w.owner_id <> v_host
       AND NOT org.fn_is_minor(w.owner_id)
     ORDER BY w.owner_id LIMIT 1;
    SELECT w.owner_id INTO v_b FROM finance.wallets w
     WHERE w.currency = 'USD' AND w.owner_type IN ('user', 'freelancer') AND w.owner_id NOT IN (v_host, v_a)
       AND NOT org.fn_is_minor(w.owner_id)
     ORDER BY w.owner_id LIMIT 1;
    SELECT w.owner_id INTO v_c FROM finance.wallets w
     WHERE w.currency = 'USD' AND w.owner_type IN ('user', 'freelancer') AND w.owner_id NOT IN (v_host, v_a, v_b)
       AND NOT org.fn_is_minor(w.owner_id)
     ORDER BY w.owner_id LIMIT 1;
    PERFORM set_config('probe.c', v_c::text, true);
    IF v_schedule IS NULL OR v_a IS NULL OR v_b IS NULL OR v_c IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a published personal schedule and two adults with USD wallets (deno task db:reset)';
    END IF;
    PERFORM set_config('probe.host', v_host::text, true);
    PERFORM set_config('probe.schedule', v_schedule::text, true);
    PERFORM set_config('probe.a', v_a::text, true);
    PERFORM set_config('probe.b', v_b::text, true);
    IF projects.fn_session_param('session_cancel_notice_hours', 24) <> 24
       OR projects.fn_session_param('session_late_booking_grace_minutes', 0) <> 60 THEN
        RAISE EXCEPTION 'FAIL no fixture: the windows are not the seeded 24 hours and 60 minutes';
    END IF;
END $$;
-- #endregion

-- #region 1. The money window: a sitting is decided 24 h before both times, a sync 12 h
DO $$
DECLARE
    v_cohort uuid := pg_temp.engagement('normal', 1, 'active');
    v_start timestamptz := date_trunc('hour', now()) + interval '48 hours';
    v_mirror uuid := pg_temp.sitting(v_cohort, v_start);
    v_sync uuid;
    v_round uuid; v_sync_round uuid;
    v_deadline timestamptz; v_sync_deadline timestamptz;
BEGIN
    IF NOT scheduling.fn_event_is_money_bearing(v_mirror) THEN
        RAISE EXCEPTION 'FAIL 1: a sitting''s mirror is not money-bearing';
    END IF;
    INSERT INTO scheduling.event_attendees (event_id, user_id, role, response, responded_at)
    VALUES (v_mirror, current_setting('probe.host')::uuid, 'host', 'accepted', now()),
           (v_mirror, current_setting('probe.a')::uuid, 'participant', 'accepted', now());
    INSERT INTO scheduling.event_reschedules (event_id, round, mode, status, opened_by_user_id, opened_at)
    VALUES (v_mirror, 0, 'counterparty', 'collecting', current_setting('probe.host')::uuid, now())
    RETURNING id INTO v_round;
    INSERT INTO scheduling.reschedule_proposals (reschedule_id, starts_at, ends_at, proposed_by_user_id, proposed_by_role, approved)
    VALUES (v_round, v_start - interval '18 hours', v_start - interval '17 hours', current_setting('probe.host')::uuid, 'host', true),
           (v_round, v_start + interval '52 hours', v_start + interval '53 hours', current_setting('probe.host')::uuid, 'host', true);
    v_deadline := scheduling.fn_vote_deadline(v_round);

    -- A sync on the same engagement: same start, same ballot, no money behind it.
    INSERT INTO scheduling.events (project_id, kind, status, title, starts_at, ends_at, created_by)
    SELECT c.project_id, 'sync', 'confirmed', 'Probe sync', v_start, v_start + interval '1 hour', current_setting('probe.host')::uuid
      FROM projects.cohorts c WHERE c.id = v_cohort
    RETURNING id INTO v_sync;
    IF scheduling.fn_event_is_money_bearing(v_sync) THEN
        RAISE EXCEPTION 'FAIL 1: a sync is money-bearing';
    END IF;
    INSERT INTO scheduling.event_reschedules (event_id, round, mode, status, opened_by_user_id, opened_at)
    VALUES (v_sync, 0, 'vote', 'collecting', current_setting('probe.host')::uuid, now())
    RETURNING id INTO v_sync_round;
    INSERT INTO scheduling.reschedule_proposals (reschedule_id, starts_at, ends_at, proposed_by_user_id, proposed_by_role, approved)
    VALUES (v_sync_round, v_start - interval '18 hours', v_start - interval '17 hours', current_setting('probe.host')::uuid, 'host', true),
           (v_sync_round, v_start + interval '52 hours', v_start + interval '53 hours', current_setting('probe.host')::uuid, 'host', true);
    v_sync_deadline := scheduling.fn_vote_deadline(v_sync_round);

    -- Reproduced: under one 12-hour rule both deadlines were the earliest option less 12 hours, so a
    -- sitting's move could be decided 18 hours before the time it moved to, inside the notice.
    IF v_deadline <> v_start - interval '42 hours' THEN
        RAISE EXCEPTION 'FAIL 1: the sitting''s deadline is % (expected the earliest option less 24 h, %)',
            v_deadline, v_start - interval '42 hours';
    END IF;
    IF v_start - v_deadline < interval '24 hours' OR (v_start - interval '18 hours') - v_deadline < interval '24 hours'
       OR (v_start + interval '52 hours') - v_deadline < interval '24 hours' THEN
        RAISE EXCEPTION 'FAIL 1: a money-bearing decision lands inside the notice of a time it chooses between';
    END IF;
    RAISE NOTICE 'PASS 1: a sitting''s vote deadline is at least 24 h before its own start and every option';
    IF v_sync_deadline <> v_start - interval '30 hours' THEN
        RAISE EXCEPTION 'FAIL 1: the sync''s deadline is % (expected the earliest option less 12 h)', v_sync_deadline;
    END IF;
    RAISE NOTICE 'PASS 1: a sync keeps the 12-hour lead';

    -- The lockout term on its own: every option after the sitting.
    DELETE FROM scheduling.reschedule_proposals WHERE reschedule_id = v_round AND starts_at < v_start;
    IF scheduling.fn_vote_deadline(v_round) <> v_start - interval '24 hours' THEN
        RAISE EXCEPTION 'FAIL 1: a sitting''s deadline is not capped at its own 24-hour lockout';
    END IF;
    RAISE NOTICE 'PASS 1: a sitting''s deadline is capped at its own 24-hour lockout';
END $$;
-- #endregion

-- #region 2. The grace
DO $$
DECLARE
    v_held timestamptz;
    v_in uuid; v_late uuid; v_one uuid; v_old uuid;
    v_m_in uuid; v_m_late uuid; v_m_one uuid; v_m_old uuid;
    v_sitting uuid; v_mirror uuid;
    v_preview jsonb;
BEGIN
    -- A group seat booked six hours before its first sitting, held 30 minutes ago.
    v_held := now() - interval '30 minutes';
    v_in := pg_temp.engagement('group', 10, 'active');
    PERFORM pg_temp.sitting(v_in, v_held + interval '6 hours');
    v_m_in := pg_temp.seat(v_in, current_setting('probe.a')::uuid, v_held);

    -- The same, held 61 minutes ago.
    v_held := now() - interval '61 minutes';
    v_late := pg_temp.engagement('group', 10, 'active');
    PERFORM pg_temp.sitting(v_late, v_held + interval '6 hours');
    v_m_late := pg_temp.seat(v_late, current_setting('probe.a')::uuid, v_held);

    -- A 1-1 sitting booked six hours out, held 30 minutes ago: its own escrow takes the same grace.
    v_held := now() - interval '30 minutes';
    v_one := pg_temp.engagement('normal', 1, 'active');
    v_mirror := pg_temp.sitting(v_one, v_held + interval '6 hours');
    SELECT source_session_event_id INTO v_sitting FROM scheduling.events WHERE id = v_mirror;
    v_m_one := pg_temp.seat(v_one, current_setting('probe.a')::uuid, v_held, v_sitting);

    -- Booked days ago, now inside the notice: no grace.
    v_old := pg_temp.engagement('group', 10, 'active');
    PERFORM pg_temp.sitting(v_old, now() + interval '6 hours');
    v_m_old := pg_temp.seat(v_old, current_setting('probe.a')::uuid, now() - interval '3 days');

    v_preview := projects.fn_cancel_preview(v_m_in, false);
    IF v_preview ->> 'terms' <> 'grace'
       OR (v_preview ->> 'grace_ends_at')::timestamptz <> now() + interval '30 minutes' THEN
        RAISE EXCEPTION 'FAIL 2: the preview of a seat 30 minutes into its grace reads %', v_preview;
    END IF;
    IF projects.fn_cancel_preview(v_m_late, false) ->> 'terms' <> 'forfeit'
       OR projects.fn_cancel_preview(v_m_old, false) ->> 'terms' <> 'forfeit'
       OR projects.fn_cancel_preview(v_m_one, false) ->> 'terms' <> 'grace' THEN
        RAISE EXCEPTION 'FAIL 2: the preview misreads a seat past its grace, a seat with none, or a 1-1 sitting';
    END IF;
    -- The grace is inclusive at its 60th minute and gone at the 61st, judged at any instant.
    IF projects.fn_cancel_terms(v_m_in, NULL, now() - interval '30 minutes', false, now() + interval '30 minutes') <> 'grace'
       OR projects.fn_cancel_terms(v_m_in, NULL, now() - interval '30 minutes', false, now() + interval '31 minutes') <> 'forfeit' THEN
        RAISE EXCEPTION 'FAIL 2: the grace does not end at 60 minutes';
    END IF;
    RAISE NOTICE 'PASS 2: the preview reads grace at +30 min (ending at +60) and forfeit at +61 min';

    PERFORM set_config('probe.m_in', v_m_in::text, true);
    PERFORM set_config('probe.m_late', v_m_late::text, true);
    PERFORM set_config('probe.m_one', v_m_one::text, true);
    PERFORM set_config('probe.m_old', v_m_old::text, true);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.a'), 'role', 'authenticated')::text, true);

DO $$
DECLARE r jsonb;
BEGIN
    r := projects.cancel_cohort_membership(current_setting('probe.m_in')::uuid);
    IF r ->> 'outcome' <> 'refunded' OR (r ->> 'refunded_minor')::bigint <> 5000 THEN
        RAISE EXCEPTION 'FAIL 2: a seat cancelled 30 minutes after a late booking did not refund in full: %', r;
    END IF;
    RAISE NOTICE 'PASS 2: a seat booked at T−6 h refunds in full at +30 min';

    r := projects.cancel_cohort_membership(current_setting('probe.m_late')::uuid);
    IF r ->> 'outcome' <> 'forfeited' OR (r ->> 'refunded_minor')::bigint <> 0 THEN
        RAISE EXCEPTION 'FAIL 2: a seat cancelled 61 minutes after a late booking did not forfeit: %', r;
    END IF;
    RAISE NOTICE 'PASS 2: a seat booked at T−6 h forfeits at +61 min';

    r := projects.cancel_cohort_membership(current_setting('probe.m_one')::uuid);
    IF r ->> 'outcome' <> 'refunded' THEN
        RAISE EXCEPTION 'FAIL 2: a 1-1 sitting inside its grace did not refund: %', r;
    END IF;
    r := projects.cancel_cohort_membership(current_setting('probe.m_old')::uuid);
    IF r ->> 'outcome' <> 'forfeited' THEN
        RAISE EXCEPTION 'FAIL 2: a seat booked long ago escaped the forfeit: %', r;
    END IF;
    RAISE NOTICE 'PASS 2: a 1-1 sitting takes the same grace; a seat booked outside the notice has none';
END $$;
RESET ROLE;
-- #endregion

-- #region 3. The backstop: a provider's move inside the money window
DO $$
DECLARE
    v_moved uuid; v_kept uuid;
    v_mirror uuid; v_sitting uuid; v_round uuid; v_slot uuid;
    v_start timestamptz := date_trunc('hour', now()) + interval '72 hours';
    v_to timestamptz := date_trunc('hour', now()) + interval '20 hours';
    i integer;
BEGIN
    FOR i IN 1 .. 2 LOOP
        v_moved := pg_temp.engagement('normal', 1, 'active');
        v_mirror := pg_temp.sitting(v_moved, v_start + make_interval(hours => i));
        SELECT source_session_event_id INTO v_sitting FROM scheduling.events WHERE id = v_mirror;
        INSERT INTO scheduling.event_attendees (event_id, user_id, role, response, responded_at)
        VALUES (v_mirror, current_setting('probe.host')::uuid, 'host', 'accepted', now()),
               (v_mirror, current_setting('probe.a')::uuid, 'participant', 'accepted', now());
        PERFORM set_config('probe.bm' || i, pg_temp.seat(v_moved, current_setting('probe.a')::uuid,
            now() - interval '5 days', v_sitting)::text, true);
        INSERT INTO scheduling.event_reschedules (event_id, round, mode, status, opened_by_user_id, opened_at)
        VALUES (v_mirror, 0, 'counterparty', 'awaiting_counterparty', current_setting('probe.host')::uuid, now())
        RETURNING id INTO v_round;
        -- A host-proposed time 20 hours away: the planner refuses it under the money window, so this is
        -- the state the backstop exists for (the windows set apart, or a service-role close).
        INSERT INTO scheduling.reschedule_proposals (reschedule_id, starts_at, ends_at, proposed_by_user_id, proposed_by_role, approved)
        VALUES (v_round, v_to + make_interval(hours => i), v_to + make_interval(hours => i + 1),
                current_setting('probe.host')::uuid, 'host', true)
        RETURNING id INTO v_slot;
        -- 1: closed by the host, so the attendee never backed it; 2: confirmed by the attendee.
        PERFORM scheduling.close_reschedule_round(v_round, 'resolved', v_slot,
            CASE WHEN i = 1 THEN current_setting('probe.host')::uuid ELSE current_setting('probe.a')::uuid END,
            'Moved', NULL);
        IF (SELECT start_time FROM projects.session_events WHERE id = v_sitting) <> v_to + make_interval(hours => i) THEN
            RAISE EXCEPTION 'FAIL 3: the sitting did not follow its mirror to the new time';
        END IF;
        IF (SELECT decided_at FROM scheduling.event_reschedules WHERE id = v_round) <> now() THEN
            RAISE EXCEPTION 'FAIL 3: close_reschedule_round did not stamp the decision';
        END IF;
    END LOOP;

    IF projects.fn_cancel_preview(current_setting('probe.bm1')::uuid, false) ->> 'terms' <> 'provider_moved'
       OR projects.fn_cancel_preview(current_setting('probe.bm2')::uuid, false) ->> 'terms' <> 'forfeit' THEN
        RAISE EXCEPTION 'FAIL 3: the preview misreads a dissenter or a supporter';
    END IF;
    RAISE NOTICE 'PASS 3: the preview offers the dissenter a provider-cancellation refund, not the supporter';
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.a'), 'role', 'authenticated')::text, true);

DO $$
DECLARE r jsonb;
BEGIN
    r := projects.cancel_cohort_membership(current_setting('probe.bm1')::uuid);
    IF r ->> 'outcome' <> 'refunded' OR (r ->> 'refunded_minor')::bigint <> 5000 THEN
        RAISE EXCEPTION 'FAIL 3: an attendee who did not back a move inside the window was not refunded: %', r;
    END IF;
    r := projects.cancel_cohort_membership(current_setting('probe.bm2')::uuid);
    IF r ->> 'outcome' <> 'forfeited' THEN
        RAISE EXCEPTION 'FAIL 3: an attendee who confirmed the move was refunded: %', r;
    END IF;
    RAISE NOTICE 'PASS 3: the backstop refunds a dissenter and not a supporter';
END $$;
RESET ROLE;
-- #endregion

-- #region 4. A group sitting's mirror is seated with its cohort, and keeps its time
SELECT set_config('probe.group', pg_temp.engagement('group', 10, 'enrolling')::text, true);
SELECT set_config('probe.gt', pg_temp.free_after(current_setting('probe.schedule')::uuid, now() + interval '30 days', 60)::text, true);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.host'), 'role', 'authenticated')::text, true);
SELECT set_config('probe.gmirror', (projects.schedule_sitting(
    current_setting('probe.group')::uuid, 'Week 1', current_setting('probe.gt')::timestamptz,
    current_setting('probe.gt')::timestamptz + interval '1 hour') ->> 'calendar_event_id'), true);
RESET ROLE;

DO $$
DECLARE
    v_mirror uuid := current_setting('probe.gmirror')::uuid;
    v_m uuid;
    v_seated text[];
BEGIN
    SELECT array_agg(role::text || ':' || (user_id = current_setting('probe.host')::uuid)::text ORDER BY role)
      INTO v_seated FROM scheduling.event_attendees WHERE event_id = v_mirror AND archived_at IS NULL;
    IF v_seated IS DISTINCT FROM ARRAY['host:true'] THEN
        RAISE EXCEPTION 'FAIL 4: a new group sitting is seated as % (expected its provider alone)', v_seated;
    END IF;

    -- Two seats: one paid for, one claimed through a link (no escrow of its own).
    v_m := pg_temp.seat(current_setting('probe.group')::uuid, current_setting('probe.a')::uuid, now() - interval '9 days');
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status)
    VALUES (current_setting('probe.group')::uuid, current_setting('probe.b')::uuid, 1, 'active');
    IF (SELECT count(*) FROM scheduling.event_attendees
         WHERE event_id = v_mirror AND archived_at IS NULL AND role = 'participant' AND response = 'accepted'
           AND user_id IN (current_setting('probe.a')::uuid, current_setting('probe.b')::uuid)) <> 2
       OR (SELECT attendee_count FROM scheduling.events WHERE id = v_mirror) <> 2 THEN
        RAISE EXCEPTION 'FAIL 4: the seat-holders are not on the group sitting''s roster';
    END IF;
    RAISE NOTICE 'PASS 4: a group sitting''s mirror seats its provider and every seat-holder';
    PERFORM set_config('probe.gm', v_m::text, true);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.a'), 'role', 'authenticated')::text, true);
SELECT projects.cancel_cohort_membership(current_setting('probe.gm')::uuid);
RESET ROLE;

DO $$
DECLARE v_mirror uuid := current_setting('probe.gmirror')::uuid;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM scheduling.event_attendees
                    WHERE event_id = v_mirror AND user_id = current_setting('probe.a')::uuid AND archived_at IS NOT NULL)
       OR EXISTS (SELECT 1 FROM scheduling.event_attendees
                   WHERE event_id = v_mirror AND user_id = current_setting('probe.a')::uuid AND archived_at IS NULL)
       OR (SELECT attendee_count FROM scheduling.events WHERE id = v_mirror) <> 1 THEN
        RAISE EXCEPTION 'FAIL 4: a cancelled seat is still on the group sitting''s roster';
    END IF;
    RAISE NOTICE 'PASS 4: a cancelled seat leaves the roster (archived, not deleted)';

END $$;

-- A started cohort (one sitting held, two to come) with three seat-holders. The vote on its next
-- sitting carries for `b` and `c`; `a` never votes.
DO $$
DECLARE
    v_cohort uuid := pg_temp.engagement('group', 10, 'active');
    v_held uuid; v_next uuid; v_last uuid;
    v_round uuid; v_p1 uuid; v_p2 uuid;
    v_seat_b uuid; v_seat_c uuid;
    v_line uuid;
    v_seated integer;
BEGIN
    v_held := pg_temp.sitting(v_cohort, date_trunc('hour', now()) - interval '2 days');
    v_next := pg_temp.sitting(v_cohort, date_trunc('hour', now()) + interval '5 days');
    v_last := pg_temp.sitting(v_cohort, date_trunc('hour', now()) + interval '12 days');
    PERFORM set_config('probe.exit_a', pg_temp.seat(v_cohort, current_setting('probe.a')::uuid, now() - interval '10 days')::text, true);
    PERFORM set_config('probe.exit_b', pg_temp.seat(v_cohort, current_setting('probe.b')::uuid, now() - interval '10 days')::text, true);
    PERFORM pg_temp.seat(v_cohort, current_setting('probe.c')::uuid, now() - interval '10 days');

    SELECT count(*) INTO v_seated FROM scheduling.event_attendees
     WHERE event_id = v_next AND archived_at IS NULL AND role = 'participant';
    IF v_seated <> 3 THEN
        RAISE EXCEPTION 'FAIL 4: the next sitting seats % seat-holders (expected 3)', v_seated;
    END IF;

    -- The writer's path (the service role, here the owner): collecting, the host's two slots, voting.
    INSERT INTO scheduling.event_reschedules (event_id, round, mode, status, opened_by_user_id, opened_at)
    VALUES (v_next, 0, 'vote', 'collecting', current_setting('probe.host')::uuid, now())
    RETURNING id INTO v_round;
    INSERT INTO scheduling.reschedule_proposals (reschedule_id, starts_at, ends_at, proposed_by_user_id, proposed_by_role, approved)
    VALUES (v_round, date_trunc('hour', now()) + interval '7 days', date_trunc('hour', now()) + interval '7 days 1 hour',
            current_setting('probe.host')::uuid, 'host', true)
    RETURNING id INTO v_p1;
    INSERT INTO scheduling.reschedule_proposals (reschedule_id, starts_at, ends_at, proposed_by_user_id, proposed_by_role, approved)
    VALUES (v_round, date_trunc('hour', now()) + interval '8 days', date_trunc('hour', now()) + interval '8 days 1 hour',
            current_setting('probe.host')::uuid, 'host', true)
    RETURNING id INTO v_p2;
    UPDATE scheduling.event_reschedules SET status = 'voting' WHERE id = v_round;
    INSERT INTO scheduling.proposal_votes (reschedule_id, proposal_id, attendee_id)
    SELECT v_round, v_p1, ea.id FROM scheduling.event_attendees ea
     WHERE ea.event_id = v_next AND ea.user_id IN (current_setting('probe.b')::uuid, current_setting('probe.c')::uuid);
    PERFORM scheduling.close_reschedule_round(v_round, 'resolved', v_p1, NULL, 'Moved', 'Carried by a majority of the attendees.');

    IF (SELECT start_time FROM projects.session_events se JOIN scheduling.events ev ON ev.source_session_event_id = se.id
         WHERE ev.id = v_next) <> date_trunc('hour', now()) + interval '7 days' THEN
        RAISE EXCEPTION 'FAIL 4: the carried vote did not move the group sitting';
    END IF;
    RAISE NOTICE 'PASS 4: a group vote carries and moves the sitting, its three seat-holders on the roster';

    IF projects.fn_cancel_preview(current_setting('probe.exit_a')::uuid, false) ->> 'terms' <> 'dissent_exit'
       OR projects.fn_cancel_preview(current_setting('probe.exit_b')::uuid, false) ->> 'terms' <> 'forfeit' THEN
        RAISE EXCEPTION 'FAIL 4: the preview misreads the started cohort''s dissenter or supporter';
    END IF;
    RAISE NOTICE 'PASS 4: the preview offers the dissenter the exit and not the supporter';
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.a'), 'role', 'authenticated')::text, true);
SELECT set_config('probe.exit_a_result', projects.cancel_cohort_membership(current_setting('probe.exit_a')::uuid)::text, true);
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.b'), 'role', 'authenticated')::text, true);
SELECT set_config('probe.exit_b_result', projects.cancel_cohort_membership(current_setting('probe.exit_b')::uuid)::text, true);
RESET ROLE;

DO $$
DECLARE
    ra jsonb := current_setting('probe.exit_a_result')::jsonb;
    rb jsonb := current_setting('probe.exit_b_result')::jsonb;
BEGIN
    -- One of three sittings held: the provider is paid a third (less the fee), the rest comes back.
    IF ra ->> 'outcome' <> 'partial' OR (ra ->> 'refunded_minor')::bigint <= 0 OR (ra ->> 'forfeited_minor')::bigint <= 0
       OR (ra ->> 'refunded_minor')::bigint < 3000 THEN
        RAISE EXCEPTION 'FAIL 4: the dissenter did not take the exit (the sittings not yet held refunded): %', ra;
    END IF;
    IF (SELECT status FROM finance.escrows WHERE cohort_membership_id = current_setting('probe.exit_a')::uuid) <> 'released' THEN
        RAISE EXCEPTION 'FAIL 4: the dissenter''s escrow was not settled by the split';
    END IF;
    RAISE NOTICE 'PASS 4: a started cohort''s dissenter leaves refunded the sittings not yet held [%]', ra;
    IF rb ->> 'outcome' <> 'forfeited' THEN
        RAISE EXCEPTION 'FAIL 4: a supporter of the carried move escaped the forfeit: %', rb;
    END IF;
    RAISE NOTICE 'PASS 4: a supporter of the carried move forfeits as before';
END $$;
-- #endregion

ROLLBACK;
