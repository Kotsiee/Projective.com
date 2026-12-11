-- =============================================================================================
-- Probe: a seat claimed through a seat link can join its sitting (Decision #522;
-- projects.session_join_link, 00001155, which the workspace's `join` and the /meet lobby both ask).
--
-- THE DEFECT (2026-12-11, found walking MK-52 / MK-61): someone who claimed one of a buyer's seats
-- through the buyer's link read `unfunded` at the sitting and was offered no Join, while the buyer read
-- `open`. A claimed seat holds no escrow of its own, and the funding check looked only at the seat's
-- own escrow, never at the sharer's that pays for it.
--
-- What is asserted:
--   1. Inside the join window the claimer reads `open` with the attendee's URL, as the buyer does; the
--      claimer's workspace offers the join. A seat that paid nothing and was shared by nobody still
--      reads `unfunded`: the fix opens no door to an unpaid seat.
--   2. Once the sharer's escrow no longer holds the money, the claimed seat reads `unfunded` again.
--   3. The buyer cancels: their claimed seat is cancelled with it (tg_cohort_sponsored_seats), and the
--      claimer reads `not_party`.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/claimed_seat_join.sql
-- Fixtures are discovered from the seed; the engagement, its sitting and its seats are written inside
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

-- session_join_link is granted to no client role: its definer callers (get_session_workspace, the /meet
-- lobby's doors) ask it under the caller's JWT, so the probe sets the JWT and asks it as they do.
CREATE FUNCTION pg_temp.join_as(p_key text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_catalog.set_config('request.jwt.claim.sub', pg_temp.u(p_key)::text, true),
            pg_catalog.set_config('request.jwt.claims',
                pg_catalog.json_build_object('sub', pg_temp.u(p_key), 'role', 'authenticated')::text, true);
    RETURN projects.session_join_link(pg_temp.u('event'));
END $$;
-- #endregion

-- #region 1. Fixtures (as postgres)
-- A team's group-session engagement with one sitting starting in five minutes (inside the join window);
-- a buyer who paid for two seats (one escrow, held) and shared one, which a friend claimed; and a seat
-- that paid nothing and was shared by nobody.
DO $$
DECLARE
    v_team uuid; v_owner uuid; v_group uuid; v_project uuid; v_stage uuid; v_cohort uuid; v_event uuid;
    v_seat uuid; v_claimed uuid; v_unpaid uuid; v_escrow uuid;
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
    VALUES (v_owner, v_team, 'Probe claimed-seat join', 'session', 'group', 'active', 'unlisted', 'unlisted',
            'USD', v_group)
    RETURNING id INTO v_project;
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_project, 'Sessions', 0)
    RETURNING id INTO v_stage;
    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe claimed-seat join cohort', 10, 'enrolling') RETURNING id INTO v_cohort;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time, host_join_url, attendee_join_url)
    VALUES (v_cohort, 'Probe sitting', now() + interval '5 minutes', now() + interval '95 minutes',
            'https://meet.example.com/probe-host', 'https://meet.example.com/probe-attendee')
    RETURNING id INTO v_event;

    SELECT array_agg(u.user_id ORDER BY u.user_id) INTO v_people
      FROM (SELECT u.user_id FROM org.users_public u
             WHERE NOT org.fn_is_minor(u.user_id)
               AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.team_id = v_team AND tm.user_id = u.user_id)
             ORDER BY u.user_id LIMIT 3) u;
    PERFORM pg_temp.ok(pg_catalog.cardinality(v_people) = 3, 'the seed holds three adults outside the team');

    -- Two seats paid for under one escrow, one of them since claimed (claim_cohort_seat's writes).
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, joined_at)
    VALUES (v_cohort, v_people[1], 1, 'active', now() - interval '3 days')
    RETURNING id INTO v_seat;
    INSERT INTO finance.escrows (project_stage_id, amount_cents, currency, status, cohort_membership_id, payer_user_id,
                                 payee_type, payee_id)
    VALUES (v_stage, 10000, 'USD', 'held', v_seat, v_people[1], 'freelancer', v_owner)
    RETURNING id INTO v_escrow;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, sponsor_membership_id, joined_at)
    VALUES (v_cohort, v_people[2], 1, 'active', v_seat, now() - interval '2 days')
    RETURNING id INTO v_claimed;
    -- A seat that paid nothing and was shared by nobody.
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, joined_at)
    VALUES (v_cohort, v_people[3], 1, 'active', now() - interval '1 day')
    RETURNING id INTO v_unpaid;

    PERFORM pg_temp.put('project', v_project::text);
    PERFORM pg_temp.put('event', v_event::text);
    PERFORM pg_temp.put('escrow', v_escrow::text);
    PERFORM pg_temp.put('buyer', v_people[1]::text);
    PERFORM pg_temp.put('friend', v_people[2]::text);
    PERFORM pg_temp.put('unpaid', v_people[3]::text);
    PERFORM pg_temp.put('seat', v_seat::text);
    PERFORM pg_temp.put('claimed', v_claimed::text);
END $$;
-- #endregion

-- #region 1. Inside the join window
DO $$
DECLARE v jsonb;
BEGIN
    v := pg_temp.join_as('friend');
    PERFORM pg_temp.ok(v ->> 'role' = 'attendee' AND v ->> 'state' = 'open'
                       AND v ->> 'url' = 'https://meet.example.com/probe-attendee',
        '1a the claimer reads `open` with the attendee''s URL (got ' || v::text || ')');
    v := pg_temp.join_as('buyer');
    PERFORM pg_temp.ok(v ->> 'state' = 'open', '1b as the buyer does (got ' || v::text || ')');
    v := pg_temp.as_user(pg_temp.u('friend'), 'SELECT projects.get_session_workspace($1)', pg_temp.u('project'));
    PERFORM pg_temp.ok(v #>> '{join,state}' = 'open' AND (v #>> '{join,event_id}')::uuid = pg_temp.u('event'),
        '1c the claimer''s workspace offers the join (got ' || COALESCE(v ->> 'join', 'NULL') || ')');
    v := pg_temp.join_as('unpaid');
    PERFORM pg_temp.ok(v ->> 'state' = 'unfunded' AND v -> 'url' = 'null'::jsonb,
        '1d a seat that paid nothing and was shared by nobody still reads `unfunded` (got ' || v::text || ')');
END $$;
-- #endregion

-- #region 2. The sharer's money no longer held
DO $$
DECLARE v jsonb;
BEGIN
    UPDATE finance.escrows SET status = 'refunded' WHERE id = pg_temp.u('escrow');
    v := pg_temp.join_as('friend');
    PERFORM pg_temp.ok(v ->> 'state' = 'unfunded',
        '2a with the sharer''s escrow refunded the claimed seat reads `unfunded` (got ' || v::text || ')');
    UPDATE finance.escrows SET status = 'held' WHERE id = pg_temp.u('escrow');
END $$;
-- #endregion

-- #region 3. The buyer cancels
DO $$
DECLARE v jsonb;
BEGIN
    UPDATE projects.cohort_memberships SET status = 'cancelled', cancelled_at = now() WHERE id = pg_temp.u('seat');
    PERFORM pg_temp.ok((SELECT status FROM projects.cohort_memberships WHERE id = pg_temp.u('claimed')) = 'cancelled',
        '3a the buyer''s cancel cancels the seat they shared');
    v := pg_temp.join_as('friend');
    PERFORM pg_temp.ok(v ->> 'state' = 'not_party' AND v -> 'url' IS NULL,
        '3b and its claimer reads `not_party` (got ' || v::text || ')');
END $$;
-- #endregion

ROLLBACK;
