-- =============================================================================================
-- Probe: a group cohort completes after its last sitting (USER_FLOWS MK-58, Decision #752;
-- projects.fn_complete_cohorts, the last step of finance.auto_release_session_escrow, 00001155
-- region 12).
--
-- "After its last sitting": `enrolling` / `active → completed` once at least one sitting was HELD
-- (`completed`, ended) and none is still `scheduled`. What is asserted, against one engagement whose
-- cohorts each stand for one case:
--   1. Grants: the step is the service role's (and pg_cron's, through the sweep); no client runs it.
--   2. HELD: a cohort whose one sitting was held completes; its seats are not touched by the step.
--   3. IN PROGRESS: a sitting that started but has not ended keeps its cohort open, through the sweep.
--   4. A held sitting with a later one still to come keeps the cohort open.
--   5. MOVED: a sitting rescheduled later keeps the cohort open until the sweep after its new end.
--   6. CANCELLED: a cancelled sitting counts for neither side: held + cancelled completes; every
--      sitting cancelled never completes here (the doors that cancel them cancel the cohort).
--   7. DISPUTED: an open dispute on a seat's held escrow holds the seat, not the run: the cohort
--      completes and the seat stays `active`.
--   8. A sitting that ended but the sweep has not yet marked held is completed by the same sweep
--      that completes its cohort (step (a) runs first).
--   9. Idempotent: a cancelled or completed cohort is never touched; a second run completes nothing;
--      the sweep reports `completed_cohorts`.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/cohort_complete.sql
-- Fixtures are discovered from the seed; the engagement, its cohorts and sittings are written inside
-- the transaction. A clean run prints only `ok`.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- #region 0. Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.u(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT NULLIF(pg_catalog.current_setting('probe.' || p_key, true), '')::uuid;
$$;

CREATE FUNCTION pg_temp.put(p_key text, p_value text) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('probe.' || p_key, COALESCE(p_value, ''), true);
$$;

-- A cohort of the probe engagement, named for its case, in p_status.
CREATE FUNCTION pg_temp.cohort(p_case text, p_status text DEFAULT 'active') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (pg_temp.u('project'), pg_temp.u('stage'), 'Probe ' || p_case, 10, p_status::projects.cohort_status)
    RETURNING id INTO v;
    PERFORM pg_temp.put('c_' || p_case, v::text);
    RETURN v;
END $$;

-- A sitting of p_cohort from p_start to p_end (offsets from now), in p_status.
CREATE FUNCTION pg_temp.sitting(p_cohort uuid, p_start interval, p_end interval, p_status text DEFAULT 'scheduled')
RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time, status)
    VALUES (p_cohort, 'Probe sitting', pg_catalog.now() + p_start, pg_catalog.now() + p_end,
            p_status::projects.session_event_status)
    RETURNING id;
$$;

CREATE FUNCTION pg_temp.status(p_case text) RETURNS text LANGUAGE sql AS $$
    SELECT c.status::text FROM projects.cohorts c WHERE c.id = pg_temp.u('c_' || p_case);
$$;
-- #endregion

-- #region 0. Fixtures (as postgres)
-- A group engagement on a seeded group-session listing; a cohort per case; a buyer with a seat on the
-- held and the disputed cohorts.
DO $$
DECLARE
    v_group uuid; v_project uuid; v_stage uuid; v_buyer uuid; v_c uuid; v_seat uuid; v_escrow uuid;
BEGIN
    SELECT id INTO v_group FROM marketplace.service_blueprints
     WHERE delivery_model = 'group_session' AND is_published ORDER BY id LIMIT 1;
    PERFORM pg_temp.ok(v_group IS NOT NULL, 'the seed holds a published group-session listing');
    INSERT INTO projects.projects (owner_user_id, owner_team_id, title, format, session_kind, status, visibility,
                                   publish_visibility, currency, source_blueprint_id)
    SELECT sb.freelancer_profile_id, sb.owner_team_id, 'Probe completion engagement', 'session', 'group', 'active',
           'unlisted', 'unlisted', 'USD', sb.id
      FROM marketplace.service_blueprints sb WHERE sb.id = v_group
    RETURNING id INTO v_project;
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_project, 'Sessions', 0)
    RETURNING id INTO v_stage;
    PERFORM pg_temp.put('project', v_project::text);
    PERFORM pg_temp.put('stage', v_stage::text);

    SELECT u.user_id INTO v_buyer FROM org.users_public u
     WHERE NOT org.fn_is_minor(u.user_id)
       AND u.user_id <> (SELECT p.owner_user_id FROM projects.projects p WHERE p.id = v_project)
     ORDER BY u.user_id LIMIT 1;
    PERFORM pg_temp.put('buyer', v_buyer::text);

    -- 2. Held.
    v_c := pg_temp.cohort('held');
    PERFORM pg_temp.sitting(v_c, interval '-3 hours', interval '-2 hours', 'completed');
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status)
    VALUES (v_c, v_buyer, 1, 'active') RETURNING id INTO v_seat;
    PERFORM pg_temp.put('held_seat', v_seat::text);
    -- 3. In progress.
    v_c := pg_temp.cohort('live');
    PERFORM pg_temp.sitting(v_c, interval '-30 minutes', interval '30 minutes');
    -- 4. Held, then one to come.
    v_c := pg_temp.cohort('more');
    PERFORM pg_temp.sitting(v_c, interval '-8 days', interval '-8 days' + interval '1 hour', 'completed');
    PERFORM pg_temp.sitting(v_c, interval '6 days', interval '6 days 1 hour');
    -- 5. Held, then one that was due an hour ago and is moved two days on.
    v_c := pg_temp.cohort('moved');
    PERFORM pg_temp.sitting(v_c, interval '-8 days', interval '-8 days' + interval '1 hour', 'completed');
    PERFORM pg_temp.put('moved_sitting',
        pg_temp.sitting(v_c, interval '-2 hours', interval '-1 hour')::text);
    -- 6. Held, then one cancelled; and every sitting cancelled.
    v_c := pg_temp.cohort('cancelled_one');
    PERFORM pg_temp.sitting(v_c, interval '-8 days', interval '-8 days' + interval '1 hour', 'completed');
    PERFORM pg_temp.sitting(v_c, interval '3 days', interval '3 days 1 hour', 'cancelled_by_freelancer');
    v_c := pg_temp.cohort('cancelled_all');
    PERFORM pg_temp.sitting(v_c, interval '-8 days', interval '-8 days' + interval '1 hour', 'cancelled_by_freelancer');
    PERFORM pg_temp.sitting(v_c, interval '-1 day', interval '-1 day' + interval '1 hour', 'cancelled_by_client');
    -- 7. Held, with a seat whose escrow is held and disputed.
    v_c := pg_temp.cohort('disputed');
    PERFORM pg_temp.sitting(v_c, interval '-3 hours', interval '-2 hours', 'completed');
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status)
    VALUES (v_c, v_buyer, 1, 'active') RETURNING id INTO v_seat;
    INSERT INTO finance.escrows (project_stage_id, amount_cents, currency, status, cohort_membership_id, payer_user_id,
                                 payee_type, payee_id)
    SELECT v_stage, 5000, 'USD', 'held', v_seat, v_buyer, 'freelancer', p.owner_user_id
      FROM projects.projects p WHERE p.id = v_project
    RETURNING id INTO v_escrow;
    INSERT INTO finance.disputes (escrow_id, opened_by_profile, reason, status)
    VALUES (v_escrow, v_buyer, 'Probe: the sitting was not what was sold', 'open');
    PERFORM pg_temp.put('disputed_seat', v_seat::text);
    PERFORM pg_temp.put('disputed_escrow', v_escrow::text);
    -- 8. Ended an hour ago, not yet marked held.
    v_c := pg_temp.cohort('unswept');
    PERFORM pg_temp.sitting(v_c, interval '-2 hours', interval '-1 hour');
    -- 9. Already over: a cancelled cohort with a held sitting, and a completed one.
    v_c := pg_temp.cohort('was_cancelled', 'cancelled');
    PERFORM pg_temp.sitting(v_c, interval '-3 hours', interval '-2 hours', 'completed');
    v_c := pg_temp.cohort('was_completed', 'completed');
    PERFORM pg_temp.sitting(v_c, interval '-3 hours', interval '-2 hours', 'completed');
    -- An enrolling cohort whose first sitting was held (its close has not bound yet) completes too.
    v_c := pg_temp.cohort('enrolling', 'enrolling');
    PERFORM pg_temp.sitting(v_c, interval '-3 hours', interval '-2 hours', 'completed');
END $$;

-- 5. The reschedule: the sitting moves two days on, as the calendar mirror carries it.
UPDATE projects.session_events
   SET start_time = now() + interval '2 days', end_time = now() + interval '2 days 1 hour'
 WHERE id = pg_temp.u('moved_sitting');
-- #endregion

-- #region 1. Grants
DO $$
BEGIN
    PERFORM pg_temp.ok(
        NOT has_function_privilege('anon', 'projects.fn_complete_cohorts(timestamptz)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'projects.fn_complete_cohorts(timestamptz)', 'EXECUTE')
        AND has_function_privilege('service_role', 'projects.fn_complete_cohorts(timestamptz)', 'EXECUTE'),
        '1 only the service role runs projects.fn_complete_cohorts');
END $$;
-- #endregion

-- #region 2–7. The step alone, at now
DO $$
DECLARE
    v integer := projects.fn_complete_cohorts(now());
BEGIN
    PERFORM pg_temp.ok(pg_temp.status('held') = 'completed', '2 a cohort whose one sitting was held completes');
    PERFORM pg_temp.ok((SELECT m.status FROM projects.cohort_memberships m WHERE m.id = pg_temp.u('held_seat')) = 'active',
        '2 its seat is the money sweep''s to settle, not this step''s');
    PERFORM pg_temp.ok(pg_temp.status('live') = 'active', '3 a sitting in progress keeps its cohort open');
    PERFORM pg_temp.ok(pg_temp.status('more') = 'active', '4 a held sitting with one still to come keeps it open');
    PERFORM pg_temp.ok(pg_temp.status('moved') = 'active', '5 a sitting moved later keeps it open');
    PERFORM pg_temp.ok(pg_temp.status('cancelled_one') = 'completed',
        '6 a cancelled sitting counts for neither side: held + cancelled completes');
    PERFORM pg_temp.ok(pg_temp.status('cancelled_all') = 'active', '6 a cohort with every sitting cancelled is never completed here');
    PERFORM pg_temp.ok(pg_temp.status('disputed') = 'completed', '7 an open dispute holds the seat, not the run: the cohort completes');
    PERFORM pg_temp.ok((SELECT m.status FROM projects.cohort_memberships m WHERE m.id = pg_temp.u('disputed_seat')) = 'active'
        AND (SELECT e.status::text FROM finance.escrows e WHERE e.id = pg_temp.u('disputed_escrow')) = 'held',
        '7 the disputed seat stays active and its escrow held');
    PERFORM pg_temp.ok(pg_temp.status('unswept') = 'active', '8 a sitting not yet marked held does not complete its cohort alone');
    PERFORM pg_temp.ok(pg_temp.status('was_cancelled') = 'cancelled' AND pg_temp.status('was_completed') = 'completed',
        '9 a cancelled or completed cohort is never touched');
    PERFORM pg_temp.ok(pg_temp.status('enrolling') = 'completed', '9 an enrolling cohort whose sitting was held completes');
    PERFORM pg_temp.ok(v = 4, '9 the step reports the four it completed [' || v || ']');
    PERFORM pg_temp.ok(projects.fn_complete_cohorts(now()) = 0, '9 a second run completes nothing');
END $$;
-- #endregion

-- #region 3, 8–9. The sweep at now
DO $$
DECLARE
    v jsonb := finance.auto_release_session_escrow(now());
BEGIN
    PERFORM pg_temp.ok(v ? 'completed_cohorts', '9 the sweep reports completed_cohorts [' || (v ->> 'completed_cohorts') || ']');
    PERFORM pg_temp.ok(pg_temp.status('unswept') = 'completed',
        '8 the sweep marks the ended sitting held and completes its cohort in the same pass');
    PERFORM pg_temp.ok(pg_temp.status('live') = 'active', '3 the sweep leaves a sitting in progress, and its cohort, open');
    PERFORM pg_temp.ok(pg_temp.status('moved') = 'active', '5 and a moved sitting''s cohort');
    PERFORM pg_temp.ok((finance.auto_release_session_escrow(now()) ->> 'completed_cohorts')::integer = 0,
        '9 a second sweep completes nothing');
END $$;
-- #endregion

-- #region 5. The sweep after the moved sitting's new end
DO $$
BEGIN
    PERFORM finance.auto_release_session_escrow(now() + interval '3 days');
    PERFORM pg_temp.ok(pg_temp.status('moved') = 'completed', '5 the sweep after the moved sitting''s new end completes it');
    PERFORM pg_temp.ok(pg_temp.status('more') = 'active', '4 the cohort with a sitting six days on is still open');
    PERFORM pg_temp.ok(pg_temp.status('cancelled_all') = 'active', '6 and the all-cancelled cohort is still not completed');
END $$;
-- #endregion

ROLLBACK;
