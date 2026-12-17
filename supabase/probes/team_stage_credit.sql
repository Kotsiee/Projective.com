-- =============================================================================================
-- Probe: work delivered through a team counts towards the member's own completed stages (Decision #772),
-- and nothing else of the team's does.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/team_stage_credit.sql
--
-- THE DEFECT, read in the code before this change: org.fn_refresh_delivery_inputs counted only stages a person
-- held a seat on in their own name, so someone who worked through a team could never reach the 5 stages the
-- second rung asks for, however well they delivered.
--
-- What is asserted:
--   1  four stages of their own hold a perfect record at L1; a fifth delivered in a team's seat takes it to
--      L2. The team counts the stage too, exactly as before;
--   2  only the member who delivered it is credited: not a teammate, not for a draft, not before the stage
--      is complete, and still after they leave the team;
--   3  a stage counts once: two tickets on it, or a seat of their own beside the team's, add nothing;
--   4  the team's disputes are the team's: its escrow in dispute moves the team's rate and not the
--      member's, and a clean team record gives the member no dispute-free points;
--   5  the two 50-stage badges still ask for 50 stages in the person's own seat;
--   6  completing a stage marks the team and the member who delivered for the next sweep, and no teammate.
--
-- A clean run prints only PASS notices; the first failed check raises `FAIL …` and aborts the run.
-- Fixtures are written with triggers off, as a provider's settled history.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures and helpers (as postgres)
DO $$
DECLARE
    v_project uuid;
    v_people uuid[];
    v_team uuid;
BEGIN
    SELECT p.id INTO v_project FROM projects.projects p
     WHERE p.status = 'active' AND NOT p.is_personal ORDER BY p.id LIMIT 1;
    -- A team with nothing behind it, and two providers who have delivered nothing to put on it.
    SELECT t.id INTO v_team FROM org.teams t
     WHERE NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.payee_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM projects.stage_assignments sa WHERE sa.team_id = t.id)
     ORDER BY t.id LIMIT 1;
    SELECT array_agg(x.user_id) INTO v_people FROM (
        SELECT fp.user_id FROM org.freelancer_profiles fp JOIN org.users_public up ON up.user_id = fp.user_id
         WHERE NOT EXISTS (SELECT 1 FROM projects.tickets t WHERE t.current_assignee_id = fp.user_id)
           AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.payee_id = fp.user_id)
           AND NOT EXISTS (SELECT 1 FROM projects.stage_assignments sa WHERE sa.freelancer_profile_id = fp.user_id)
           AND NOT EXISTS (SELECT 1 FROM projects.ticket_history h WHERE h.actor_id = fp.user_id AND h.action_type = 'claim_expired')
           AND security.fn_standing_penalty('freelancer', fp.user_id) = 0
         ORDER BY fp.user_id LIMIT 2) x;
    IF v_project IS NULL OR v_team IS NULL OR COALESCE(cardinality(v_people), 0) < 2 THEN
        RAISE EXCEPTION 'FAIL 0 fixtures: project %, team %, people % (npm run db:reset)', v_project, v_team, v_people;
    END IF;
    PERFORM set_config('probe.p', v_project::text, true);
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.member', v_people[1]::text, true);
    PERFORM set_config('probe.mate', v_people[2]::text, true);
    PERFORM set_config('probe.n', '0', true);
END $$;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('probe.' || p_key)::uuid $$;

CREATE FUNCTION pg_temp.eq(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got «%», expected «%»', p_label, p_got, p_want; END IF;
END $$;

-- A stage of the project, complete or not.
CREATE FUNCTION pg_temp.stage(p_complete boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid(); v_n integer := current_setting('probe.n')::integer + 1;
BEGIN
    PERFORM set_config('probe.n', v_n::text, true);
    INSERT INTO projects.project_stages (id, project_id, name, slug, sort_order, status, completed_at, file_duration_mode)
    VALUES (v_id, pg_temp.id('p'), 'probe', 'stg-' || translate(substr(md5(v_id::text), 1, 10), '01', 'ab'), 5000 + v_n,
            'open', CASE WHEN p_complete THEN now() - interval '5 days' END, 'no_due_date');
    RETURN v_id;
END $$;

-- A seat on it, for the team or for a person.
CREATE FUNCTION pg_temp.seat(p_stage uuid, p_who uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
    INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, team_id, assigned_by, status)
    VALUES (p_stage, (CASE WHEN p_who IS NULL THEN 'team' ELSE 'freelancer' END)::public.assignment_type, p_who,
            CASE WHEN p_who IS NULL THEN pg_temp.id('team') END, pg_temp.id('member'), 'accepted')
$$;

-- One ticket p_who sent on the stage nine days ago, a day early, approved and paid for.
CREATE FUNCTION pg_temp.deliver(p_stage uuid, p_who uuid, p_through_team boolean, p_sent text DEFAULT 'accepted')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid(); v_day timestamptz := date_trunc('day', now()); v_done boolean := p_sent = 'accepted';
BEGIN
    INSERT INTO projects.tickets (id, project_id, current_stage_id, current_assignee_id, slug, title, status, claimed_at, due_date, created_at)
    VALUES (v_id, pg_temp.id('p'), p_stage, CASE WHEN v_done THEN p_who END, 'tkt-' || translate(substr(md5(v_id::text), 1, 10), '01', 'ab'),
            'probe', (CASE WHEN v_done THEN 'completed' ELSE 'todo' END)::public.ticket_status, v_day - interval '15 days',
            v_day - interval '8 days', v_day - interval '20 days');
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, created_at, sent_at)
    VALUES (p_stage, v_id, p_who, 'probe', p_sent, v_day - interval '9 days', CASE WHEN v_done THEN v_day - interval '9 days' END);
    INSERT INTO finance.escrows (project_stage_id, ticket_id, payer_user_id, payee_type, payee_id, amount_cents, currency, status, created_at, released_at)
    VALUES (p_stage, v_id, (SELECT p.owner_user_id FROM projects.projects p WHERE p.id = pg_temp.id('p')),
            (CASE WHEN p_through_team THEN 'team' ELSE 'freelancer' END)::public.assignment_type,
            CASE WHEN p_through_team THEN pg_temp.id('team') ELSE p_who END, 10000, 'GBP', 'released',
            v_day - interval '15 days', v_day - interval '6 days');
    RETURN v_id;
END $$;

-- The refreshed completed-stage count.
CREATE FUNCTION pg_temp.stages(p_key text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_type org.standing_subject := (CASE p_key WHEN 'team' THEN 'team' ELSE 'freelancer' END)::org.standing_subject;
BEGIN
    PERFORM org.fn_refresh_delivery_inputs(v_type, pg_temp.id(p_key));
    RETURN (SELECT es.stages_completed FROM org.entity_standing es WHERE es.subject_type = v_type AND es.subject_id = pg_temp.id(p_key));
END $$;
CREATE FUNCTION pg_temp.level(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT 'L' || org.fn_recompute_standing((CASE p_key WHEN 'team' THEN 'team' ELSE 'freelancer' END)::org.standing_subject, pg_temp.id(p_key))
$$;

SET LOCAL session_replication_role = replica;
DELETE FROM org.team_members WHERE user_id IN (pg_temp.id('member'), pg_temp.id('mate'));
INSERT INTO org.team_members (team_id, user_id, role_id, status)
SELECT pg_temp.id('team'), u.id, (SELECT m.role_id FROM org.team_members m ORDER BY m.role_id LIMIT 1), 'active'
  FROM unnest(ARRAY[pg_temp.id('member'), pg_temp.id('mate')]) u (id);
-- #endregion

-- #region 1. Past the five-stage bottleneck
DO $$
DECLARE m uuid := pg_temp.id('member'); s uuid; v_score numeric;
BEGIN
    PERFORM pg_temp.eq('1a nobody has delivered', pg_temp.stages('member') || ' ' || pg_temp.stages('mate') || ' ' || pg_temp.stages('team'), '0 0 0');
    FOR i IN 1..4 LOOP
        s := pg_temp.stage();
        PERFORM pg_temp.seat(s, m);
        PERFORM pg_temp.deliver(s, m, false);
    END LOOP;
    PERFORM pg_temp.deliver(s, m, false);
    PERFORM pg_temp.eq('1b four of their own', pg_temp.stages('member') || ' ' || pg_temp.level('member'), '4 L1');
    SELECT es.score INTO v_score FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = m;
    IF v_score < 55 THEN RAISE EXCEPTION 'FAIL 1c the record should clear L2''s score of 55 already, got %', v_score; END IF;

    s := pg_temp.stage();
    PERFORM set_config('probe.s', s::text, true);
    PERFORM pg_temp.seat(s);
    PERFORM pg_temp.deliver(s, m, true);
    PERFORM pg_temp.eq('1d the fifth, in the team''s seat', pg_temp.stages('member') || ' ' || pg_temp.level('member'), '5 L2');
    PERFORM pg_temp.eq('1e the team counts it too', pg_temp.stages('team')::text, '1');
    RAISE NOTICE 'PASS 1 a score of % with four own stages is held at L1; a fifth delivered through a team takes it to L2, and the team still counts the stage itself', v_score;
END $$;
-- #endregion

-- #region 2. Only whoever delivered it
DO $$
DECLARE s uuid := pg_temp.id('s'); t uuid; open uuid;
BEGIN
    PERFORM pg_temp.eq('2a the teammate who sent nothing', pg_temp.stages('mate')::text, '0');
    t := pg_temp.deliver(s, pg_temp.id('mate'), true, 'draft');
    PERFORM pg_temp.eq('2b a draft', pg_temp.stages('mate')::text, '0');
    DELETE FROM projects.stage_submissions WHERE ticket_id = t;
    DELETE FROM finance.escrows WHERE ticket_id = t;
    DELETE FROM projects.tickets WHERE id = t;

    open := pg_temp.stage(false);
    PERFORM pg_temp.seat(open);
    PERFORM pg_temp.deliver(open, pg_temp.id('member'), true);
    PERFORM pg_temp.eq('2c the stage is not complete', pg_temp.stages('member') || ' ' || pg_temp.stages('team'), '5 1');
    PERFORM set_config('probe.open', open::text, true);

    UPDATE org.team_members SET status = 'left', left_at = now() WHERE user_id = pg_temp.id('member');
    PERFORM pg_temp.eq('2d after leaving the team', pg_temp.stages('member')::text, '5');
    UPDATE org.team_members SET status = 'active', left_at = NULL WHERE user_id = pg_temp.id('member');
    RAISE NOTICE 'PASS 2 a teammate who sent nothing, or only a draft, gets no credit; an unfinished stage counts for nobody; a member keeps what they delivered when they leave';
END $$;
-- #endregion

-- #region 3. Once each
DO $$
DECLARE s uuid := pg_temp.id('s'); m uuid := pg_temp.id('member');
BEGIN
    PERFORM pg_temp.deliver(s, m, true);
    PERFORM pg_temp.eq('3a a second ticket on the stage', pg_temp.stages('member') || ' ' || pg_temp.stages('team'), '5 1');
    PERFORM pg_temp.seat(s, m);
    PERFORM pg_temp.eq('3b a seat of their own beside the team''s', pg_temp.stages('member') || ' ' || pg_temp.stages('team'), '5 1');
    DELETE FROM projects.stage_assignments WHERE project_stage_id = s AND freelancer_profile_id = m;
    RAISE NOTICE 'PASS 3 a stage counts once, however many tickets they sent on it and whosever seat they held';
END $$;
-- #endregion

-- #region 4. Disputes stay where they are
SAVEPOINT s;
DO $$
DECLARE v_before text; m uuid := pg_temp.id('member'); o uuid := pg_temp.id('mate'); s uuid; v_rates text;
BEGIN
    PERFORM pg_temp.stages('member');
    PERFORM pg_temp.level('member');
    SELECT format('%s %s %s', es.dispute_rate, es.components ->> 'dispute_free', es.level) INTO v_before
      FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = m;
    UPDATE finance.escrows SET status = 'disputed' WHERE payee_id = pg_temp.id('team') AND project_stage_id = pg_temp.id('open');
    PERFORM pg_temp.stages('member');
    PERFORM pg_temp.stages('team');
    PERFORM pg_temp.level('member');
    PERFORM pg_temp.eq('4a the member is untouched', (SELECT format('%s %s %s', es.dispute_rate, es.components ->> 'dispute_free', es.level)
        FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = m), v_before);
    SELECT es.dispute_rate::text INTO v_rates FROM org.entity_standing es WHERE es.subject_type = 'team' AND es.subject_id = pg_temp.id('team');
    PERFORM pg_temp.eq('4b the team carries it, one escrow in three', v_rates, '0.3333');

    -- The other way round: five clean team stages and no escrow of their own earn no dispute-free points.
    UPDATE finance.escrows SET status = 'released' WHERE payee_id = pg_temp.id('team');
    FOR i IN 1..5 LOOP
        s := pg_temp.stage();
        PERFORM pg_temp.seat(s);
        PERFORM pg_temp.deliver(s, o, true);
    END LOOP;
    PERFORM pg_temp.eq('4c five stages through the team', pg_temp.stages('mate')::text, '5');
    PERFORM pg_temp.level('mate');
    PERFORM pg_temp.eq('4d no dispute-free points with them', (SELECT (es.components ->> 'dispute_free') || ' ' || es.dispute_rate
        FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = o), '0 0.0000');
    RAISE NOTICE 'PASS 4 a dispute on the team''s escrow is the team''s alone, and a clean team record gives its members no dispute-free points';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 5. The 50-stage badges
DO $$
DECLARE m uuid := pg_temp.id('member'); s uuid;
BEGIN
    FOR i IN 1..46 LOOP
        s := pg_temp.stage();
        PERFORM pg_temp.seat(s);
        PERFORM pg_temp.deliver(s, m, true);
    END LOOP;
    PERFORM pg_temp.eq('5a fifty-one stages, four of them their own', pg_temp.stages('member')::text, '51');
    PERFORM pg_temp.eq('5b no flawless record from a team''s', ('flawless_execution' = ANY (org.fn_refresh_active_adornments('freelancer', m)))::text, 'false');
    FOR i IN 1..46 LOOP
        s := pg_temp.stage();
        PERFORM pg_temp.seat(s, m);
    END LOOP;
    PERFORM pg_temp.eq('5c fifty of their own', ('flawless_execution' = ANY (org.fn_refresh_active_adornments('freelancer', m)))::text, 'true');
    RAISE NOTICE 'PASS 5 fifty stages mostly delivered through a team do not carry the flawless-record badge; fifty in their own seat do';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 6. The next sweep
DELETE FROM org.standing_refresh_queue;
SET LOCAL session_replication_role = origin;
DO $$
BEGIN
    UPDATE projects.project_stages SET completed_at = now() WHERE id = pg_temp.id('open');
    PERFORM pg_temp.eq('6a who is marked', (SELECT string_agg(CASE q.subject_id WHEN pg_temp.id('team') THEN 'team' WHEN pg_temp.id('member') THEN 'member'
        WHEN pg_temp.id('mate') THEN 'mate' ELSE 'other' END, ' ' ORDER BY q.subject_type::text, q.subject_id) FROM org.standing_refresh_queue q), 'member team');
    PERFORM pg_temp.eq('6b and counted', pg_temp.stages('member') || ' ' || pg_temp.stages('team') || ' ' || pg_temp.stages('mate'), '6 2 0');
    RAISE NOTICE 'PASS 6 completing a team''s stage marks the team and the member who delivered, and no teammate';
END $$;
-- #endregion

ROLLBACK;
