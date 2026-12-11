-- =============================================================================================
-- Probe: a seat claimed through a seat link is handed back, never refunded (Decision #522 (e);
-- projects.fn_cancel_preview and projects.cancel_cohort_membership, 00001155).
--
-- THE DEFECT (2026-12-11, found walking MK-61 / MK-52): someone who claimed one of a buyer's seats
-- through the buyer's link paid nothing, yet the seat's Cancel read "If you cancel now: Full refund",
-- and inside the notice "The provider keeps the payment". Neither was true: the claimed seat holds no
-- money, and giving it up hands it back to the buyer (projects.tg_cohort_sponsored_seats). The preview
-- and the door judged it by the clock, as if it had its own escrow.
--
-- What is asserted:
--   1. The preview of a claimed seat is `returned`, both outside and inside the cancel notice; the
--      buyer's own paid seat is still judged by the clock (`refund`, then `forfeit`).
--   2. The claimer's workspace states `returned` for their seat.
--   3. The claimer gives it up: the door answers `returned` and moves nothing; the seat is cancelled,
--      the buyer has it back, and the host is told it went back to the member who shared it.
--   4. The host cancels another claimed seat: `returned` too, and the claimer is told the same.
--   5. The buyer's own seat is still judged by the clock: inside the notice it is `forfeited`.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/claimed_seat_cancel.sql
-- Fixtures are discovered from the seed; the engagement and its seats are written inside the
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

-- p_sql (one jsonb-valued statement taking $1) run as p_uid through the signed-in role.
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text, p_arg uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_uid::text, true),
            pg_catalog.set_config('request.jwt.claims',
                pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql INTO v USING p_arg;
    RESET ROLE;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.seats(p_membership uuid) RETURNS integer LANGUAGE sql AS $$
    SELECT seats FROM projects.cohort_memberships WHERE id = p_membership;
$$;
-- #endregion

-- #region 1. Fixtures (as postgres)
-- A team that owns a group-session engagement with one cohort and one sitting 45 days out; a buyer
-- who bought three seats and shared two, each claimed by a friend.
DO $$
DECLARE
    v_team uuid; v_owner uuid; v_group uuid; v_project uuid; v_stage uuid; v_cohort uuid; v_order uuid;
    v_line uuid; v_seat uuid; v_m1 uuid; v_m2 uuid;
    v_people uuid[];
BEGIN
    SELECT o.team_id, o.user_id INTO v_team, v_owner
      FROM org.team_members o
     WHERE o.status = 'active' AND o.role = 'owner' AND NOT org.fn_is_minor(o.user_id)
     ORDER BY o.team_id LIMIT 1;
    PERFORM pg_temp.ok(v_team IS NOT NULL, 'the seed holds a team with an adult owner');

    SELECT id INTO v_group FROM marketplace.service_blueprints
     WHERE delivery_model = 'group_session' AND is_published ORDER BY id LIMIT 1;
    PERFORM pg_temp.ok(v_group IS NOT NULL, 'the seed holds a published group-session listing');

    INSERT INTO projects.projects (owner_user_id, owner_team_id, title, format, session_kind, status, visibility,
                                   publish_visibility, currency, source_blueprint_id)
    VALUES (v_owner, v_team, 'Probe claimed-seat engagement', 'session', 'group', 'active', 'unlisted', 'unlisted',
            'USD', v_group)
    RETURNING id INTO v_project;
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_project, 'Sessions', 0)
    RETURNING id INTO v_stage;
    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe claimed-seat cohort', 10, 'enrolling') RETURNING id INTO v_cohort;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
    VALUES (v_cohort, 'Probe sitting', now() + interval '45 days', now() + interval '45 days 90 minutes');

    SELECT array_agg(u.user_id ORDER BY u.user_id) INTO v_people
      FROM (SELECT u.user_id FROM org.users_public u
             WHERE NOT org.fn_is_minor(u.user_id)
               AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.team_id = v_team AND tm.user_id = u.user_id)
             ORDER BY u.user_id LIMIT 3) u;
    PERFORM pg_temp.ok(pg_catalog.cardinality(v_people) = 3, 'the seed holds three adults outside the team');

    SELECT l.order_id INTO v_order FROM finance.order_lines l ORDER BY l.created_at LIMIT 1;
    PERFORM pg_temp.ok(v_order IS NOT NULL, 'the seed holds an order to hang the probe''s line on');
    INSERT INTO finance.order_lines (order_id, item_type, item_id, title, line_total_minor, currency, fulfilment,
                                     seats)
    VALUES (v_order, 'course_group_session', gen_random_uuid(), 'Probe seats', 0, 'USD', 'session', 3)
    RETURNING id INTO v_line;

    -- Three seats bought, two of them since claimed through the buyer's link (claim_cohort_seat's writes).
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id, joined_at)
    VALUES (v_cohort, v_people[1], 1, 'active', v_line, now() - interval '3 days')
    RETURNING id INTO v_seat;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id, sponsor_membership_id,
                                             joined_at)
    VALUES (v_cohort, v_people[2], 1, 'active', v_line, v_seat, now() - interval '2 days')
    RETURNING id INTO v_m1;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id, sponsor_membership_id,
                                             joined_at)
    VALUES (v_cohort, v_people[3], 1, 'active', v_line, v_seat, now() - interval '1 day')
    RETURNING id INTO v_m2;

    PERFORM pg_temp.put('owner', v_owner::text);
    PERFORM pg_temp.put('project', v_project::text);
    PERFORM pg_temp.put('cohort', v_cohort::text);
    PERFORM pg_temp.put('buyer', v_people[1]::text);
    PERFORM pg_temp.put('friend', v_people[2]::text);
    PERFORM pg_temp.put('friend2', v_people[3]::text);
    PERFORM pg_temp.put('seat', v_seat::text);
    PERFORM pg_temp.put('claimed', v_m1::text);
    PERFORM pg_temp.put('claimed2', v_m2::text);
END $$;
-- #endregion

-- #region 1. The preview
DO $$
DECLARE v jsonb;
BEGIN
    v := projects.fn_cancel_preview(pg_temp.u('claimed'), false);
    PERFORM pg_temp.ok(v ->> 'terms' = 'returned' AND v -> 'grace_ends_at' = 'null'::jsonb,
        '1a a claimed seat 45 days out previews `returned`, not a refund (got ' || v::text || ')');
    PERFORM pg_temp.ok(projects.fn_cancel_preview(pg_temp.u('claimed'), true) ->> 'terms' = 'returned',
        '1b and so it does for its host');
    PERFORM pg_temp.ok(projects.fn_cancel_preview(pg_temp.u('seat'), false) ->> 'terms' = 'refund',
        '1c the buyer''s own seat 45 days out still previews a refund');

    UPDATE projects.session_events SET start_time = now() + interval '2 hours', end_time = now() + interval '3 hours'
     WHERE cohort_id = pg_temp.u('cohort');
    v := projects.fn_cancel_preview(pg_temp.u('claimed'), false);
    PERFORM pg_temp.ok(v ->> 'terms' = 'returned',
        '1d inside the notice a claimed seat still previews `returned`, never a forfeit (got ' || v::text || ')');
    PERFORM pg_temp.ok(projects.fn_cancel_preview(pg_temp.u('seat'), false) ->> 'terms' = 'forfeit',
        '1e inside the notice the buyer''s own seat previews a forfeit, by the clock');
END $$;
-- #endregion

-- #region 2. The claimer's workspace
DO $$
DECLARE v jsonb;
BEGIN
    v := pg_temp.as_user(pg_temp.u('friend'), 'SELECT projects.get_session_workspace($1)', pg_temp.u('project'));
    PERFORM pg_temp.ok(v ->> 'role' = 'attendee' AND (v #>> '{membership,id}')::uuid = pg_temp.u('claimed'),
        '2a the claimer reads the workspace as the attendee of their claimed seat');
    PERFORM pg_temp.ok(v #>> '{membership,cancel,terms}' = 'returned',
        '2b and its Cancel states `returned` (got ' || COALESCE(v #>> '{membership,cancel}', 'NULL') || ')');
END $$;
-- #endregion

-- #region 3. The claimer gives it up
DO $$
DECLARE v jsonb;
BEGIN
    v := pg_temp.as_user(pg_temp.u('friend'), 'SELECT projects.cancel_cohort_membership($1)', pg_temp.u('claimed'));
    PERFORM pg_temp.ok(v ->> 'outcome' = 'returned' AND (v ->> 'amount_minor')::bigint = 0
                       AND (v ->> 'refunded_minor')::bigint = 0 AND (v ->> 'forfeited_minor')::bigint = 0,
        '3a the door answers `returned` and moves nothing (got ' || v::text || ')');
    PERFORM pg_temp.ok((SELECT status FROM projects.cohort_memberships WHERE id = pg_temp.u('claimed')) = 'cancelled',
        '3b the claimed seat is cancelled');
    PERFORM pg_temp.ok(pg_temp.seats(pg_temp.u('seat')) = 2, '3c the buyer has the seat back (1 → 2)');
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM comms.notifications n
         WHERE n.user_id = pg_temp.u('owner') AND n.entity_id = pg_temp.u('claimed')
           AND n.payload ->> 'outcome' = 'returned'
           AND n.body LIKE '%went back to the member who shared it%'),
        '3d the host is told the seat went back to the member who shared it');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM comms.notifications n
         WHERE n.entity_id = pg_temp.u('claimed') AND (n.body LIKE '%refunded in full%' OR n.body LIKE '%goes to the provider%')),
        '3e and is never told it was refunded or forfeited');
END $$;
-- #endregion

-- #region 4. The host cancels another claimed seat
DO $$
DECLARE v jsonb;
BEGIN
    v := pg_temp.as_user(pg_temp.u('owner'), 'SELECT projects.cancel_cohort_membership($1)', pg_temp.u('claimed2'));
    PERFORM pg_temp.ok(v ->> 'outcome' = 'returned' AND (v ->> 'amount_minor')::bigint = 0,
        '4a a host''s cancel of a claimed seat answers `returned` too (got ' || v::text || ')');
    PERFORM pg_temp.ok(pg_temp.seats(pg_temp.u('seat')) = 3, '4b the buyer has that seat back as well (2 → 3)');
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM comms.notifications n
         WHERE n.user_id = pg_temp.u('friend2') AND n.entity_id = pg_temp.u('claimed2')
           AND n.body LIKE '%went back to the member who shared it%'),
        '4c the claimer is told the seat went back to the member who shared it');
END $$;
-- #endregion

-- #region 5. The buyer's own seat is still judged by the clock
DO $$
DECLARE v jsonb;
BEGIN
    v := pg_temp.as_user(pg_temp.u('buyer'), 'SELECT projects.cancel_cohort_membership($1)', pg_temp.u('seat'));
    PERFORM pg_temp.ok(v ->> 'outcome' = 'forfeited',
        '5a the buyer''s own seat inside the notice is `forfeited`, as before (got ' || v::text || ')');
END $$;
-- #endregion

ROLLBACK;
