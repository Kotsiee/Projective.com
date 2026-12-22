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
--   5. The provider cancels a group seat (Decision #795 (c)): before the first sitting it is refunded
--      whole; once the cohort has started, the sittings not yet held are refunded and the held ones
--      paid, to the penny. Refused while a held sitting is running, inside its review window, without
--      an attendance record or under a claim, and once every sitting has started; a sitting the
--      provider missed refunds the whole seat. A split seat is never offered, or taken, as a forfeit
--      to give back.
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
        RAISE EXCEPTION 'FAIL no fixture: need a published personal schedule and two adults with USD wallets (npm run db:reset)';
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

-- #region 5. The provider cancels a group seat (Decision #795 (c))
-- A cohort of three sittings and one funded seat (50.00 USD, 1.75 service fee). `p_evidence`: `both`, the
-- held sittings are on record; `none`, nothing is; `no_show`, the room shows the attendee and no host.
-- Returns the seat.
CREATE FUNCTION pg_temp.run_with(p_starts timestamptz[], p_evidence text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_cohort uuid := pg_temp.engagement('group', 10, 'active'); v_seat uuid; v_start timestamptz; v_event uuid;
BEGIN
    FOREACH v_start IN ARRAY p_starts LOOP
        PERFORM pg_temp.sitting(v_cohort, v_start);
    END LOOP;
    v_seat := pg_temp.seat(v_cohort, current_setting('probe.a')::uuid, now() - interval '30 days');
    UPDATE finance.escrows SET client_fee_cents = 175 WHERE cohort_membership_id = v_seat;
    FOR v_event IN SELECT se.id FROM projects.session_events se WHERE se.cohort_id = v_cohort AND se.start_time <= now() LOOP
        IF p_evidence = 'both' THEN
            INSERT INTO projects.session_attendance (session_event_id, user_id, joined_at, source)
            SELECT v_event, current_setting('probe.a')::uuid, se.start_time, 'confirmed'
              FROM projects.session_events se WHERE se.id = v_event;
        ELSIF p_evidence = 'no_show' THEN
            UPDATE projects.session_events SET meeting_provider = 'zoom', provider_meeting_id = 'probe-' || v_event::text WHERE id = v_event;
            INSERT INTO projects.session_attendance (session_event_id, user_id, joined_at, source)
            SELECT v_event, current_setting('probe.a')::uuid, se.start_time, 'webhook'
              FROM projects.session_events se WHERE se.id = v_event;
        END IF;
    END LOOP;
    RETURN v_seat;
END $$;

-- The provider cancels a seat: the door's answer, or `{refused, message}`.
CREATE FUNCTION pg_temp.host_cancels(p_seat uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.host'), 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v := projects.cancel_cohort_membership(p_seat);
    RESET ROLE;
    RETURN v;
EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN jsonb_build_object('refused', SQLSTATE, 'message', SQLERRM);
END $$;

CREATE FUNCTION pg_temp.untouched(p_seat uuid)
RETURNS boolean LANGUAGE sql AS $$
    SELECT cm.status = 'active' AND e.status = 'held'
       AND NOT EXISTS (SELECT 1 FROM finance.transactions t WHERE t.ref_table = 'escrows' AND t.ref_id = e.id)
      FROM projects.cohort_memberships cm JOIN finance.escrows e ON e.cohort_membership_id = cm.id
     WHERE cm.id = p_seat;
$$;

CREATE FUNCTION pg_temp.ok5(p_ok boolean, p_what text, p_got jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL 5: % [%]', p_what, p_got;
    END IF;
    RAISE NOTICE 'PASS 5: %', p_what;
END $$;

DO $$
DECLARE
    v_past constant timestamptz := date_trunc('hour', now()) - interval '2 days';
    v_next constant timestamptz := date_trunc('hour', now()) + interval '5 days';
    v_last constant timestamptz := date_trunc('hour', now()) + interval '12 days';
    v_seat uuid;
    v_sitting uuid;
    v_escrow finance.escrows;
    v_paid bigint;
    v_back bigint;
    v jsonb;
BEGIN
    -- Before the first sitting: everything comes back, as it did.
    v_seat := pg_temp.run_with(ARRAY[v_next, v_last], 'none');
    v := pg_temp.host_cancels(v_seat);
    PERFORM pg_temp.ok5(v ->> 'outcome' = 'refunded' AND (v ->> 'refunded_minor')::bigint = 5175,
        'before the first sitting the provider''s cancel refunds the whole seat and its service fee', v);

    -- One of three held and settled: a third is paid, the rest comes back with its share of the fee.
    v_seat := pg_temp.run_with(ARRAY[v_past, v_next, v_last], 'both');
    PERFORM pg_temp.ok5(projects.fn_cancel_preview(v_seat, true) ->> 'terms' = 'provider_exit'
        AND projects.fn_cancel_preview(v_seat, false) ->> 'terms' = 'forfeit',
        'the preview tells the provider''s cancel of a started seat from the attendee''s',
        projects.fn_cancel_preview(v_seat, true));
    v := pg_temp.host_cancels(v_seat);
    SELECT * INTO v_escrow FROM finance.escrows WHERE cohort_membership_id = v_seat;
    PERFORM pg_temp.ok5(v ->> 'outcome' = 'partial' AND (v ->> 'refunded_minor')::bigint = 3334 + 175 - 58
        AND v_escrow.status = 'released' AND v_escrow.released_cents = 1666,
        'a started seat refunds only the sittings not yet held, with their share of the service fee', v);
    SELECT COALESCE(sum(r.amount_cents), 0) INTO v_paid FROM finance.pending_releases r
     WHERE r.escrow_id = v_escrow.id AND r.state = 'pending';
    SELECT COALESCE(sum(t.amount_cents), 0) INTO v_back FROM finance.transactions t
     WHERE t.ref_table = 'escrows' AND t.ref_id = v_escrow.id AND t.direction = 'credit'
       AND t.reason IN ('escrow_refund', 'service_fee_refund');
    PERFORM pg_temp.ok5(v_paid = 1666 - v_escrow.platform_fee_cents AND v_back = (v ->> 'refunded_minor')::bigint
        AND v_paid + v_escrow.platform_fee_cents + v_back + v_escrow.client_fee_earned_cents = 5175,
        'the provider is paid the held share less commission (pending), and every penny held is accounted for',
        jsonb_build_object('paid', v_paid, 'back', v_back, 'commission', v_escrow.platform_fee_cents));
    PERFORM pg_temp.ok5((SELECT n.body LIKE '%still to come%' AND n.body NOT LIKE '%did not agree%'
                           FROM comms.notifications n
                          WHERE n.user_id = current_setting('probe.a')::uuid AND n.entity_id = v_seat),
        'the client is told which sittings were refunded, and that the provider cancelled');

    -- A payment that was split is not a kept one: giving it back would refund the client twice.
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.host'), 'role', 'authenticated')::text, true);
    PERFORM pg_temp.ok5(NOT finance.session_forfeits((SELECT ps.project_id FROM projects.project_stages ps
                                WHERE ps.id = v_escrow.project_stage_id)) @> jsonb_build_array(jsonb_build_object('escrow_id', v_escrow.id)),
        'a split seat is not offered as a forfeit to give back');
    BEGIN
        v := finance.refund_session_forfeit(v_escrow.id);
        RAISE EXCEPTION 'FAIL 5: a split seat was refunded a second time [%]', v;
    EXCEPTION WHEN SQLSTATE 'PO409' THEN
        RAISE NOTICE 'PASS 5: a split seat can''t be given back on top of its refund';
    END;

    -- Nothing moves while a held sitting is unsettled.
    v_seat := pg_temp.run_with(ARRAY[now() - interval '3 hours', v_next, v_last], 'both');
    v := pg_temp.host_cancels(v_seat);
    PERFORM pg_temp.ok5(v ->> 'refused' = 'PS409' AND pg_temp.untouched(v_seat)
        AND projects.fn_cancel_preview(v_seat, true) ->> 'terms' = 'nothing',
        'a sitting inside its 24-hour review holds the cancel, so the client''s time to claim is kept', v);
    v_seat := pg_temp.run_with(ARRAY[now() - interval '10 minutes', v_next, v_last], 'both');
    v := pg_temp.host_cancels(v_seat);
    PERFORM pg_temp.ok5(v ->> 'refused' = 'PS409' AND pg_temp.untouched(v_seat), 'so does a sitting still running', v);

    v_seat := pg_temp.run_with(ARRAY[v_past, v_next, v_last], 'none');
    v := pg_temp.host_cancels(v_seat);
    PERFORM pg_temp.ok5(v ->> 'refused' = 'PS409' AND pg_temp.untouched(v_seat),
        'a sitting with no attendance record is never paid on the provider''s own cancel', v);
    SELECT se.id INTO v_sitting FROM projects.session_events se JOIN projects.cohort_memberships cm ON cm.cohort_id = se.cohort_id
     WHERE cm.id = v_seat AND se.start_time = v_past;
    INSERT INTO finance.disputes (escrow_id, session_event_id, opened_by_profile, reason)
    SELECT e.id, v_sitting, e.payer_user_id, 'Probe claim' FROM finance.escrows e WHERE e.cohort_membership_id = v_seat;
    PERFORM finance.fn_settle_dispute((SELECT d.id FROM finance.disputes d WHERE d.session_event_id = v_sitting), 'release', NULL, NULL, 'Probe');
    v := pg_temp.host_cancels(v_seat);
    PERFORM pg_temp.ok5(v ->> 'outcome' = 'partial', 'unless a ruling already said it was held', v);

    v_seat := pg_temp.run_with(ARRAY[v_past, v_next, v_last], 'both');
    INSERT INTO finance.disputes (escrow_id, session_event_id, opened_by_profile, reason)
    SELECT e.id, se.id, e.payer_user_id, 'Probe claim'
      FROM finance.escrows e JOIN projects.cohort_memberships cm ON cm.id = e.cohort_membership_id
      JOIN projects.session_events se ON se.cohort_id = cm.cohort_id AND se.start_time = v_past
     WHERE cm.id = v_seat;
    v := pg_temp.host_cancels(v_seat);
    PERFORM pg_temp.ok5(v ->> 'refused' = 'PD409' AND pg_temp.untouched(v_seat), 'an open claim is left to its ruling', v);

    -- A sitting the provider missed: the whole seat comes back, as the sweep would refund it.
    v_seat := pg_temp.run_with(ARRAY[now() - interval '3 hours', v_next, v_last], 'no_show');
    v := pg_temp.host_cancels(v_seat);
    PERFORM pg_temp.ok5(v ->> 'outcome' = 'refunded' AND (v ->> 'refunded_minor')::bigint = 5175,
        'a provider who missed a sitting cannot cancel their way into being paid for it', v);

    v_seat := pg_temp.run_with(ARRAY[v_past - interval '7 days', v_past], 'both');
    v := pg_temp.host_cancels(v_seat);
    PERFORM pg_temp.ok5(v ->> 'refused' = 'PS409' AND pg_temp.untouched(v_seat), 'with every sitting held there is nothing left to cancel', v);

    -- A 1-1 block keeps its own rule: each sitting is its own escrow, and a started one is left to settle.
    DECLARE
        v_cohort uuid := pg_temp.engagement('normal', 1, 'active');
        v_done uuid; v_ahead uuid;
    BEGIN
        PERFORM pg_temp.sitting(v_cohort, now() - interval '3 hours');
        PERFORM pg_temp.sitting(v_cohort, v_next);
        SELECT se.id INTO v_done FROM projects.session_events se WHERE se.cohort_id = v_cohort ORDER BY se.start_time LIMIT 1;
        SELECT se.id INTO v_ahead FROM projects.session_events se WHERE se.cohort_id = v_cohort ORDER BY se.start_time DESC LIMIT 1;
        v_seat := pg_temp.seat(v_cohort, current_setting('probe.a')::uuid, now() - interval '30 days', v_ahead);
        INSERT INTO finance.escrows (project_stage_id, cohort_membership_id, session_event_id, payer_user_id,
                                     payee_type, payee_id, amount_cents, currency, status)
        SELECT e.project_stage_id, e.cohort_membership_id, v_done, e.payer_user_id, e.payee_type, e.payee_id, 5000, 'USD', 'held'
          FROM finance.escrows e WHERE e.cohort_membership_id = v_seat;
        v := pg_temp.host_cancels(v_seat);
        PERFORM pg_temp.ok5(v ->> 'outcome' = 'refunded' AND (v ->> 'refunded_minor')::bigint = 5000
            AND (SELECT e.status FROM finance.escrows e WHERE e.session_event_id = v_done) = 'held',
            'a 1-1 block refunds the sitting ahead whole and leaves the started one to settle', v);
    END;
END $$;

-- The dissent exit's split is no forfeit either.
DO $$
DECLARE v_escrow uuid := (SELECT id FROM finance.escrows WHERE cohort_membership_id = current_setting('probe.exit_a')::uuid);
BEGIN
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.host'), 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM finance.refund_session_forfeit(v_escrow);
        RAISE EXCEPTION 'FAIL 5: a dissent exit''s split was refunded a second time';
    EXCEPTION WHEN SQLSTATE 'PO409' THEN
        RAISE NOTICE 'PASS 5: a dissent exit''s split can''t be given back on top of its refund';
    END;
END $$;
-- #endregion

ROLLBACK;
