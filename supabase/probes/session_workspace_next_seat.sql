-- =============================================================================================
-- Probe: a buyer with several bookings of one listing sees the one that comes next
-- (projects.get_session_workspace, 00001155).
--
-- THE DEFECT (2026-12-11, found walking MK-54): a buyer who booked three 1-1 sittings of one listing
-- (three one-seat cohorts on one engagement) saw the booking they joined LAST, not the one coming up
-- next. After a move brought a later-joined booking inside 24 hours, the workspace still showed the
-- other one's "Next session" and "Full refund"; once that one ended, it read "No session is scheduled
-- yet" while two were still to come. The workspace picked one membership by `joined_at` alone and
-- scoped the next sitting, the join and the Cancel to it.
--
-- What is asserted:
--   1. Two active bookings, the sooner one joined first: the workspace shows the sooner one (its
--      cohort, its first start, its sittings only).
--   2. The same with the joins the other way round.
--   3. Once the sooner booking's sitting is held, the workspace moves to the other booking.
--   4. A cancelled booking with an even sooner sitting is never preferred to an active one.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/session_workspace_next_seat.sql
-- Fixtures are discovered from the seed; the engagement and its bookings are written inside the
-- transaction. A clean run prints only `ok`.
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

-- The buyer's workspace, through the signed-in role.
CREATE FUNCTION pg_temp.ws() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    PERFORM pg_catalog.set_config('request.jwt.claim.sub', pg_temp.u('buyer')::text, true),
            pg_catalog.set_config('request.jwt.claims',
                pg_catalog.json_build_object('sub', pg_temp.u('buyer'), 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v := projects.get_session_workspace(pg_temp.u('project'));
    RESET ROLE;
    RETURN v;
END $$;

-- Whether every sitting the workspace lists belongs to p_cohort.
CREATE FUNCTION pg_temp.only_sittings_of(p_ws jsonb, p_cohort uuid) RETURNS boolean LANGUAGE sql AS $$
    SELECT pg_catalog.jsonb_array_length(p_ws -> 'sittings') > 0
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_ws -> 'sittings') s
                        WHERE (s ->> 'cohort_id')::uuid IS DISTINCT FROM p_cohort);
$$;

GRANT EXECUTE ON FUNCTION pg_temp.u(text) TO authenticated;
-- #endregion

-- #region 1. Fixtures (as postgres)
-- A 1-1 engagement a team owns, with three one-seat cohorts: LATER (a sitting in five days), SOONER (a
-- sitting in thirty hours) and EARLIEST (a sitting in two hours, whose booking is cancelled).
DO $$
DECLARE
    v_team uuid; v_owner uuid; v_project uuid; v_stage uuid; v_buyer uuid;
    v_later uuid; v_sooner uuid; v_earliest uuid; v_s uuid;
BEGIN
    SELECT o.team_id, o.user_id INTO v_team, v_owner
      FROM org.team_members o
     WHERE o.status = 'active' AND o.role = 'owner' AND NOT org.fn_is_minor(o.user_id)
     ORDER BY o.team_id LIMIT 1;
    PERFORM pg_temp.ok(v_team IS NOT NULL, 'the seed holds a team with an adult owner');
    SELECT u.user_id INTO v_buyer FROM org.users_public u
     WHERE NOT org.fn_is_minor(u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.team_id = v_team AND tm.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;
    PERFORM pg_temp.ok(v_buyer IS NOT NULL, 'the seed holds an adult outside the team');

    INSERT INTO projects.projects (owner_user_id, owner_team_id, title, format, session_kind, status, visibility,
                                   publish_visibility, currency)
    VALUES (v_owner, v_team, 'Probe several bookings', 'session', 'normal', 'active', 'unlisted', 'unlisted', 'USD')
    RETURNING id INTO v_project;
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_project, 'Sessions', 0)
    RETURNING id INTO v_stage;

    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe later', 1, 'active') RETURNING id INTO v_later;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
    VALUES (v_later, 'Probe later sitting', now() + interval '5 days', now() + interval '5 days 1 hour');

    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe sooner', 1, 'active') RETURNING id INTO v_sooner;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
    VALUES (v_sooner, 'Probe sooner sitting', now() + interval '30 hours', now() + interval '31 hours')
    RETURNING id INTO v_s;

    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe earliest', 1, 'active') RETURNING id INTO v_earliest;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
    VALUES (v_earliest, 'Probe earliest sitting', now() + interval '2 hours', now() + interval '3 hours');

    -- The sooner booking joined first, the later one since: joined_at alone picks the later one.
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, joined_at)
    VALUES (v_sooner, v_buyer, 1, 'active', now() - interval '2 days');
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, joined_at)
    VALUES (v_later, v_buyer, 1, 'active', now() - interval '1 day');

    PERFORM pg_temp.put('project', v_project::text);
    PERFORM pg_temp.put('buyer', v_buyer::text);
    PERFORM pg_temp.put('later', v_later::text);
    PERFORM pg_temp.put('sooner', v_sooner::text);
    PERFORM pg_temp.put('earliest', v_earliest::text);
    PERFORM pg_temp.put('sooner_sitting', v_s::text);
END $$;
-- #endregion

-- #region 1. The sooner booking, joined first
DO $$
DECLARE v jsonb;
BEGIN
    v := pg_temp.ws();
    PERFORM pg_temp.ok(v ->> 'role' = 'attendee', '1a the buyer reads the workspace as an attendee');
    PERFORM pg_temp.ok((v #>> '{membership,cohort_id}')::uuid = pg_temp.u('sooner'),
        '1b it shows the booking whose sitting comes next, not the one joined last');
    PERFORM pg_temp.ok((v #>> '{membership,first_start}')::timestamptz
                       = (SELECT start_time FROM projects.session_events WHERE id = pg_temp.u('sooner_sitting')),
        '1c its first start is that booking''s sitting');
    PERFORM pg_temp.ok(pg_temp.only_sittings_of(v, pg_temp.u('sooner')), '1d and its sittings are that booking''s alone');
END $$;
-- #endregion

-- #region 2. The joins the other way round
DO $$
BEGIN
    UPDATE projects.cohort_memberships SET joined_at = now() - interval '3 days'
     WHERE cohort_id = pg_temp.u('later') AND user_id = pg_temp.u('buyer');
    UPDATE projects.cohort_memberships SET joined_at = now() - interval '1 hour'
     WHERE cohort_id = pg_temp.u('sooner') AND user_id = pg_temp.u('buyer');
    PERFORM pg_temp.ok((pg_temp.ws() #>> '{membership,cohort_id}')::uuid = pg_temp.u('sooner'),
        '2a joined last or first, the booking that comes next is the one shown');
END $$;
-- #endregion

-- #region 3. Once the sooner sitting is held
DO $$
DECLARE v jsonb;
BEGIN
    UPDATE projects.session_events
       SET start_time = now() - interval '2 hours', end_time = now() - interval '1 hour', status = 'completed'
     WHERE id = pg_temp.u('sooner_sitting');
    v := pg_temp.ws();
    PERFORM pg_temp.ok((v #>> '{membership,cohort_id}')::uuid = pg_temp.u('later'),
        '3a once the sooner booking''s sitting is held, the workspace moves to the booking still to come');
    PERFORM pg_temp.ok(pg_temp.only_sittings_of(v, pg_temp.u('later')), '3b with its sittings');
END $$;
-- #endregion

-- #region 4. A cancelled booking is never preferred
DO $$
BEGIN
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, cancelled_at, joined_at)
    VALUES (pg_temp.u('earliest'), pg_temp.u('buyer'), 1, 'cancelled', now(), now() - interval '10 minutes');
    PERFORM pg_temp.ok((pg_temp.ws() #>> '{membership,cohort_id}')::uuid = pg_temp.u('later'),
        '4a a cancelled booking with a sooner sitting is passed over for the active one');
END $$;
-- #endregion

ROLLBACK;
