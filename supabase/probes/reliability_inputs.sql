-- =============================================================================================
-- Probe: the Reliability Index measures how efficiently a provider delivers (PM-WP5b; Decisions #597,
-- #609). How late work is graded, what counts as dropped and whose work a stage is: reliability_lateness.sql
-- (Decision #767).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/reliability_inputs.sql
--
-- THE DEFECTS, reproduced on 2026-11-30 against the seed (rolled back), before this change: nothing in
-- the product wrote org.entity_standing's delivery inputs (only supabase/seeds/11_standing.sql did), so
-- a provider's on-time rate, completion and stage count never moved after the seed; the weights were
-- literals; there was no estimate, no load resilience and no efficiency composite for search to read.
--
-- What is asserted (PM-WP5b ACCEPTANCE, read per Decision #609):
--   1  every seeded row, as stored and after a recompute, carries the two new terms at 0 points and
--      its score is the sum of the others (the new weights at 0 move nothing);
--   2  three deliveries read the baseline: 0.5 while no provider has the minimum history;
--   3  seven deliveries, six with a due day (one through its stage's deadline), four of those on time
--      and two a day late on a one-day promise: on_time_rate 0.6667 and on_time_score 0.8333 (the mean of
--      1, 1, 1, 1, 0.5, 0.5) over 6 samples, the undated one counting neither way; estimate
--      accuracy 0.6667 from three estimates; load resilience 10 / 18 = 0.5556, hours per promised day
--      over three single and three concurrent dated deliveries; the recompute writes a standing_events row and the composite;
--   4  the baseline is then the platform median, so the three-delivery provider reads 0.8333;
--   5  raising the new weights divides by the weights' total (#597 flag (c)): the ceiling stays 100;
--   6  a removal marks the provider and the stage's team, runs no Standing math in its statement, and
--      clears the claimant's estimate; the sweep refreshes, recomputes and drains exactly those marks;
--   7  a completed, categorised stage marks its seat holders, and the sweep records its CREATE mastery
--      once;
--   8  claim_ticket refuses an estimate that is not after the claim (22023); a client statement that
--      names an estimate is refused (42501);
--   9  the new functions and the queue are platform-only, and the dials are seeded at #767's sizes.
--
-- A clean run prints only PASS notices; the first failed check raises `FAIL …` and aborts the run.
-- Fixtures are discovered from the seed (npm run db:reset); the deliveries are written directly with
-- triggers off (session_replication_role = replica), as a provider's settled history.
-- =============================================================================================

BEGIN;

-- Every figure here counts each delivery equally; reliability_lateness.sql region 10 proves the fading.
UPDATE security.platform_params SET value = '0'::jsonb WHERE key = 'standing_recency_half_life_days';

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_f uuid;
    v_g uuid;
    v_a uuid;
    v_b uuid;
    v_sa uuid;
    v_sb uuid;
    v_team_stage uuid;
    v_team uuid;
BEGIN
    -- Two providers with nothing held: F delivers seven tickets, G three.
    SELECT fp.user_id INTO v_f
      FROM org.freelancer_profiles fp
      JOIN org.users_public up ON up.user_id = fp.user_id
     WHERE NOT EXISTS (SELECT 1 FROM projects.tickets t WHERE t.current_assignee_id = fp.user_id)
       AND NOT EXISTS (SELECT 1 FROM projects.stage_assignments sa WHERE sa.freelancer_profile_id = fp.user_id)
     ORDER BY fp.user_id LIMIT 1;
    SELECT fp.user_id INTO v_g
      FROM org.freelancer_profiles fp
      JOIN org.users_public up ON up.user_id = fp.user_id
     WHERE fp.user_id <> v_f
       AND NOT EXISTS (SELECT 1 FROM projects.tickets t WHERE t.current_assignee_id = fp.user_id)
     ORDER BY fp.user_id LIMIT 1;
    -- Two client projects, each with a stage nobody has completed.
    SELECT p.id, ps.id INTO v_a, v_sa
      FROM projects.projects p JOIN projects.project_stages ps ON ps.project_id = p.id
     WHERE NOT p.is_personal AND ps.completed_at IS NULL
     ORDER BY p.id, ps.id LIMIT 1;
    SELECT p.id, ps.id INTO v_b, v_sb
      FROM projects.projects p JOIN projects.project_stages ps ON ps.project_id = p.id
     WHERE NOT p.is_personal AND p.id <> v_a
     ORDER BY p.id, ps.id LIMIT 1;
    -- A stage a team holds a live seat on.
    SELECT sa.project_stage_id, sa.team_id INTO v_team_stage, v_team
      FROM projects.stage_assignments sa
      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE sa.team_id IS NOT NULL AND sa.status IN ('assigned', 'accepted') AND NOT p.is_personal
     ORDER BY sa.project_stage_id LIMIT 1;
    IF v_f IS NULL OR v_g IS NULL OR v_a IS NULL OR v_b IS NULL OR v_team IS NULL THEN
        RAISE EXCEPTION 'FAIL 0 fixtures: f % g % a % b % team %', v_f, v_g, v_a, v_b, v_team;
    END IF;
    PERFORM set_config('probe.f', v_f::text, true);
    PERFORM set_config('probe.g', v_g::text, true);
    PERFORM set_config('probe.a', v_a::text, true);
    PERFORM set_config('probe.b', v_b::text, true);
    PERFORM set_config('probe.sa', v_sa::text, true);
    PERFORM set_config('probe.sb', v_sb::text, true);
    PERFORM set_config('probe.team_stage', v_team_stage::text, true);
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.t0', (date_trunc('day', now()) - interval '60 days')::text, true);
END $$;

-- One settled ticket: claimed at p_claimed, its first sent submission p_hours later (a draft made in
-- between is not a delivery), completed. `p_legacy` sends it with no `sent_at`, so its `created_at`
-- is read. Triggers off: this is history, not a door.
CREATE FUNCTION pg_temp.deliver(
    p_who uuid, p_project uuid, p_sub_stage uuid, p_ticket_stage uuid, p_claimed timestamptz,
    p_hours numeric, p_due timestamptz, p_estimate timestamptz, p_legacy boolean DEFAULT false
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_id uuid := gen_random_uuid();
    v_sent timestamptz := p_claimed + make_interval(secs => (p_hours * 3600)::double precision);
BEGIN
    INSERT INTO projects.tickets (id, project_id, current_stage_id, current_assignee_id, slug, title, status,
                                  claimed_at, due_date, estimated_delivery_at, created_at, updated_at)
    VALUES (v_id, p_project, p_ticket_stage, p_who,
            'tkt-' || translate(substr(md5(v_id::text), 1, 10), '01', 'ab'), 'probe delivery', 'completed',
            p_claimed, p_due, p_estimate, p_claimed, v_sent + interval '3 days');
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, created_at, sent_at)
    VALUES (p_sub_stage, v_id, p_who, 'probe draft', 'draft', p_claimed + interval '1 minute', NULL);
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, created_at, sent_at)
    VALUES (p_sub_stage, v_id, p_who, 'probe delivery', 'accepted',
            CASE WHEN p_legacy THEN v_sent ELSE p_claimed + interval '2 minutes' END,
            CASE WHEN p_legacy THEN NULL ELSE v_sent END);
    RETURN v_id;
END $$;

-- F's record (t0 = 60 days ago, midnight), every dated promise a day long. Single: t1-t3 (10, 12, 8
-- hours). Concurrent: t4 (A) with t5 (B), t6 (A) with t7 (B): 20, 18, 16, and t7's 24, which has no due day
-- and so no pace. A due date is a day, met by the end of it: t1, t2
-- and t4 are sent on their due day, t3 the day before its own. Late by one day on a one-day promise: t5
-- (its own due date) and t6 (its stage's deadline, set below); t7 has none. Estimates: t1 exact (1), t2 8 h for 12 (0.5),
-- t3 16 h for 8 (0.5). G: three deliveries, all on time.
SET LOCAL session_replication_role = replica;
UPDATE projects.project_stages
   SET file_duration_mode = 'fixed_deadline',
       start_trigger_type = 'on_project_start',
       start_dependency_stage_id = NULL,
       opened_at = NULL,
       file_due_date = current_setting('probe.t0')::timestamptz + interval '12 days'
 WHERE id = current_setting('probe.sa')::uuid;
DO $$
DECLARE
    f uuid := current_setting('probe.f')::uuid;
    g uuid := current_setting('probe.g')::uuid;
    a uuid := current_setting('probe.a')::uuid;
    b uuid := current_setting('probe.b')::uuid;
    sa uuid := current_setting('probe.sa')::uuid;
    sb uuid := current_setting('probe.sb')::uuid;
    t0 timestamptz := current_setting('probe.t0')::timestamptz;
BEGIN
    PERFORM pg_temp.deliver(f, a, sa, NULL, t0 + interval '9 hours', 10, t0, t0 + interval '19 hours');
    PERFORM pg_temp.deliver(f, a, sa, NULL, t0 + interval '2 days', 12, t0 + interval '2 days', t0 + interval '2 days 8 hours');
    PERFORM pg_temp.deliver(f, a, sa, NULL, t0 + interval '4 days', 8, t0 + interval '5 days', t0 + interval '4 days 16 hours', true);
    PERFORM pg_temp.deliver(f, a, sa, NULL, t0 + interval '10 days', 20, t0 + interval '10 days', NULL);
    PERFORM pg_temp.deliver(f, b, sb, NULL, t0 + interval '10 days 10 hours', 18, t0 + interval '10 days', NULL);
    PERFORM pg_temp.deliver(f, a, sa, sa, t0 + interval '12 days 12 hours', 16, NULL, NULL);
    PERFORM pg_temp.deliver(f, b, sb, NULL, t0 + interval '12 days 13 hours', 24, NULL, NULL);
    PERFORM set_config('probe.f_ticket', (SELECT id::text FROM projects.tickets WHERE current_assignee_id = f
                                           AND current_stage_id = sa LIMIT 1), true);
    PERFORM pg_temp.deliver(g, a, sa, NULL, t0 + interval '20 days', 5, t0 + interval '21 days', NULL);
    PERFORM pg_temp.deliver(g, a, sa, NULL, t0 + interval '22 days', 5, t0 + interval '23 days', NULL);
    PERFORM pg_temp.deliver(g, b, sb, NULL, t0 + interval '24 days', 5, t0 + interval '25 days', NULL);
END $$;
SET LOCAL session_replication_role = origin;
-- #endregion

-- #region 1. The seeded rows: the new terms add nothing, and a recompute reproduces every score
DO $$
DECLARE
    r record;
    v_bad integer;
BEGIN
    SELECT count(*) INTO v_bad FROM org.entity_standing es
     WHERE es.components ? 'completion'
       AND ((es.components ->> 'estimate_accuracy')::numeric IS DISTINCT FROM 0
            OR (es.components ->> 'load_resilience')::numeric IS DISTINCT FROM 0
            OR es.score <> GREATEST(0, LEAST(100,
                   (es.components ->> 'completion')::numeric + (es.components ->> 'on_time')::numeric
                 + (es.components ->> 'reviews')::numeric + (es.components ->> 'dispute_free')::numeric
                 + (es.components ->> 'tenure')::numeric
                 + (es.components ->> 'penalty')::numeric)));
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'FAIL 1a % seeded rows carry points on a new term or a score that is not the other terms'' sum', v_bad;
    END IF;
    FOR r IN SELECT es.subject_type, es.subject_id FROM org.entity_standing es
              WHERE es.components ? 'completion' LOOP
        PERFORM org.fn_recompute_standing(r.subject_type, r.subject_id);
    END LOOP;
    SELECT count(*) INTO v_bad FROM org.entity_standing es
     WHERE (es.components ->> 'estimate_accuracy')::numeric IS DISTINCT FROM 0
        OR (es.components ->> 'load_resilience')::numeric IS DISTINCT FROM 0
        OR es.score <> GREATEST(0, LEAST(100,
               (es.components ->> 'completion')::numeric + (es.components ->> 'on_time')::numeric
             + (es.components ->> 'reviews')::numeric + (es.components ->> 'dispute_free')::numeric
             + (es.components ->> 'tenure')::numeric
             + (es.components ->> 'penalty')::numeric));
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'FAIL 1b after a recompute, % rows carry points on a new term or a score that is not the other terms'' sum', v_bad;
    END IF;
    RAISE NOTICE 'PASS 1 with the new weights at 0, every seeded row, stored and recomputed, puts 0 on estimate accuracy and load resilience and scores the other terms'' sum';
END $$;
-- #endregion

-- #region 2. Three deliveries read the baseline: 0.5 while no provider has the minimum history
DO $$
DECLARE
    g uuid := current_setting('probe.g')::uuid;
    s record;
BEGIN
    IF EXISTS (SELECT 1 FROM org.entity_standing es WHERE es.delivery_samples >= 5) THEN
        RAISE EXCEPTION 'FAIL 2 fixture: a seeded provider already has the minimum history';
    END IF;
    PERFORM org.fn_refresh_delivery_inputs('freelancer', g);
    PERFORM org.fn_recompute_standing('freelancer', g);
    SELECT * INTO s FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = g;
    IF s.delivery_samples <> 3 OR s.on_time_samples <> 3 OR s.on_time_rate <> 1 OR s.on_time_score <> 1
       OR (s.components ->> 'on_time')::numeric <> 17.50 OR s.reliability_efficiency <> 0.5 THEN
        RAISE EXCEPTION 'FAIL 2 three deliveries: samples % / %, rate %, on-time points %, composite % — expected 3 / 3, 1, 17.50, 0.5',
            s.delivery_samples, s.on_time_samples, s.on_time_rate, s.components ->> 'on_time', s.reliability_efficiency;
    END IF;
    RAISE NOTICE 'PASS 2 three deliveries (all on time) read the 0.5 baseline: 17.50 on-time points, composite 0.5';
END $$;
-- #endregion

-- #region 3. Seven deliveries are measured
DO $$
DECLARE
    f uuid := current_setting('probe.f')::uuid;
    v_events integer;
    s record;
BEGIN
    SELECT count(*) INTO v_events FROM org.standing_events e WHERE e.subject_type = 'freelancer' AND e.subject_id = f;
    IF org.fn_refresh_delivery_inputs('freelancer', f) <> 7 THEN
        RAISE EXCEPTION 'FAIL 3 fn_refresh_delivery_inputs did not count seven deliveries';
    END IF;
    PERFORM org.fn_recompute_standing('freelancer', f);
    SELECT * INTO s FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = f;
    IF s.delivery_samples <> 7 OR s.on_time_samples <> 6 OR s.on_time_rate <> 0.6667 OR s.on_time_score <> 0.8333 THEN
        RAISE EXCEPTION 'FAIL 3a on time: samples % / %, rate %, score % — expected 7 / 6, 0.6667, 0.8333',
            s.delivery_samples, s.on_time_samples, s.on_time_rate, s.on_time_score;
    END IF;
    IF s.estimate_accuracy <> 0.6667 THEN
        RAISE EXCEPTION 'FAIL 3b estimate accuracy %, expected 0.6667', s.estimate_accuracy;
    END IF;
    IF s.load_resilience <> 0.5556 THEN
        RAISE EXCEPTION 'FAIL 3c load resilience %, expected 0.5556 (10 / 18)', s.load_resilience;
    END IF;
    IF (s.components ->> 'on_time')::numeric <> 29.17 OR s.reliability_efficiency <> 0.8333
       OR (s.components ->> 'estimate_accuracy')::numeric <> 0 OR (s.components ->> 'load_resilience')::numeric <> 0
       OR s.completion_rate <> 1 OR s.delivery_refreshed_at IS NULL THEN
        RAISE EXCEPTION 'FAIL 3d recompute: on-time points %, composite %, new terms % / %, completion % — expected 29.17, 0.8333, 0 / 0, 1',
            s.components ->> 'on_time', s.reliability_efficiency, s.components ->> 'estimate_accuracy',
            s.components ->> 'load_resilience', s.completion_rate;
    END IF;
    IF (SELECT count(*) FROM org.standing_events e WHERE e.subject_type = 'freelancer' AND e.subject_id = f) <> v_events + 1 THEN
        RAISE EXCEPTION 'FAIL 3e the recompute wrote no standing_events row';
    END IF;
    RAISE NOTICE 'PASS 3 seven deliveries: on time 0.6667, graded 0.8333, over 6 (the undated one neither way, a stage deadline read), estimate accuracy 0.6667, load resilience 0.5556, a standing_events row, composite 0.8333 at the new terms'' 0 weight';
END $$;
-- #endregion

-- #region 4. The baseline is the platform median of the measured providers
DO $$
DECLARE
    g uuid := current_setting('probe.g')::uuid;
    s record;
BEGIN
    IF org.fn_efficiency_baseline('on_time') <> 0.8333
       OR org.fn_efficiency_baseline('estimate_accuracy') <> 0.6667
       OR org.fn_efficiency_baseline('load_resilience') <> 0.5556 THEN
        RAISE EXCEPTION 'FAIL 4a baselines % / % / %, expected F''s 0.8333 / 0.6667 / 0.5556',
            org.fn_efficiency_baseline('on_time'), org.fn_efficiency_baseline('estimate_accuracy'),
            org.fn_efficiency_baseline('load_resilience');
    END IF;
    PERFORM org.fn_recompute_standing('freelancer', g);
    SELECT * INTO s FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = g;
    IF (s.components ->> 'on_time')::numeric <> 29.17 OR s.reliability_efficiency <> 0.8333 THEN
        RAISE EXCEPTION 'FAIL 4b G below the minimum history: on-time points %, composite % — expected the median''s 29.17, 0.8333',
            s.components ->> 'on_time', s.reliability_efficiency;
    END IF;
    RAISE NOTICE 'PASS 4 the baseline is the measured providers'' median, and a provider below the minimum history reads it';
END $$;
-- #endregion

-- #region 5. A raised weight is divided by the weights' total (#597 flag (c))
SAVEPOINT weights;
UPDATE security.platform_params SET value = '25'::jsonb WHERE key = 'standing_weight_estimate_accuracy';
UPDATE security.platform_params SET value = '25'::jsonb WHERE key = 'standing_weight_load_resilience';
DO $$
DECLARE
    f uuid := current_setting('probe.f')::uuid;
    s record;
    v_sum numeric;
BEGIN
    PERFORM org.fn_recompute_standing('freelancer', f);
    SELECT * INTO s FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = f;
    -- 150 weight points: each term is scaled by 100 / 150.
    IF (s.components ->> 'on_time')::numeric <> 19.44
       OR (s.components ->> 'estimate_accuracy')::numeric <> 11.11
       OR (s.components ->> 'load_resilience')::numeric <> 9.26
       OR s.reliability_efficiency <> 0.7026 THEN
        RAISE EXCEPTION 'FAIL 5a at 150 weight points: on time %, estimate %, resilience %, composite % — expected 19.44, 11.11, 9.26, 0.7026',
            s.components ->> 'on_time', s.components ->> 'estimate_accuracy', s.components ->> 'load_resilience',
            s.reliability_efficiency;
    END IF;
    SELECT sum(v::numeric) INTO v_sum FROM jsonb_each_text(s.components) AS c (k, v);
    IF s.score <> GREATEST(0, LEAST(100, v_sum)) OR s.score > 100 THEN
        RAISE EXCEPTION 'FAIL 5b the score % is not its components'' sum %', s.score, v_sum;
    END IF;
    RAISE NOTICE 'PASS 5 raising the two new weights to 25 scales every term by 100 / 150; the composite is the three efficiency terms'' weighted mean 0.7026';
END $$;
ROLLBACK TO SAVEPOINT weights;
-- #endregion

-- #region 6. A removal marks; the sweep refreshes and drains exactly those marks
SET LOCAL session_replication_role = replica;
DO $$
DECLARE
    v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO projects.tickets (id, project_id, current_stage_id, current_assignee_id, slug, title, status,
                                  claimed_at, estimated_delivery_at)
    SELECT v_id, ps.project_id, ps.id, current_setting('probe.f')::uuid,
           'tkt-' || translate(substr(md5(v_id::text), 1, 10), '01', 'ab'), 'probe held', 'in_progress',
           now() - interval '1 day', now() + interval '2 days'
      FROM projects.project_stages ps WHERE ps.id = current_setting('probe.team_stage')::uuid;
    PERFORM set_config('probe.held', v_id::text, true);
END $$;
SET LOCAL session_replication_role = origin;
DELETE FROM org.standing_refresh_queue;
DO $$
DECLARE
    f uuid := current_setting('probe.f')::uuid;
    team uuid := current_setting('probe.team')::uuid;
    v_events integer;
    v_team_events integer;
    t record;
BEGIN
    SELECT count(*) INTO v_events FROM org.standing_events e WHERE e.subject_type = 'freelancer' AND e.subject_id = f;
    SELECT count(*) INTO v_team_events FROM org.standing_events e WHERE e.subject_type = 'team' AND e.subject_id = team;
    UPDATE projects.tickets SET current_assignee_id = NULL WHERE id = current_setting('probe.held')::uuid;
    SELECT status, claimed_at, estimated_delivery_at INTO t FROM projects.tickets WHERE id = current_setting('probe.held')::uuid;
    IF t.status <> 'backlog' OR t.estimated_delivery_at IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 6a the removed ticket is % with estimate % — expected backlog, none', t.status, t.estimated_delivery_at;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.standing_refresh_queue q WHERE q.subject_type = 'freelancer' AND q.subject_id = f)
       OR NOT EXISTS (SELECT 1 FROM org.standing_refresh_queue q WHERE q.subject_type = 'team' AND q.subject_id = team) THEN
        RAISE EXCEPTION 'FAIL 6b the removal marked % — expected the removed freelancer and the stage''s team',
            (SELECT string_agg(q.subject_type || ' ' || q.subject_id, ', ') FROM org.standing_refresh_queue q);
    END IF;
    IF (SELECT count(*) FROM org.standing_events e WHERE e.subject_type = 'freelancer' AND e.subject_id = f) <> v_events THEN
        RAISE EXCEPTION 'FAIL 6c the removal''s own statement recomputed Standing';
    END IF;
    IF org.fn_refresh_marked_standing(200) < 2 THEN
        RAISE EXCEPTION 'FAIL 6d the sweep refreshed fewer than the two marked subjects';
    END IF;
    IF EXISTS (SELECT 1 FROM org.standing_refresh_queue) THEN
        RAISE EXCEPTION 'FAIL 6e the sweep left marks behind';
    END IF;
    IF (SELECT count(*) FROM org.standing_events e WHERE e.subject_type = 'freelancer' AND e.subject_id = f) <> v_events + 1
       OR (SELECT count(*) FROM org.standing_events e WHERE e.subject_type = 'team' AND e.subject_id = team) <> v_team_events + 1 THEN
        RAISE EXCEPTION 'FAIL 6f the sweep did not recompute both marked subjects';
    END IF;
    RAISE NOTICE 'PASS 6 a removal clears the estimate and marks the freelancer and the stage''s team without recomputing; the sweep recomputes both and drains the queue';
END $$;
-- #endregion

-- #region 7. A completed, categorised stage records its CREATE mastery once
SET LOCAL session_replication_role = replica;
INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
SELECT ps.id, 'freelancer', current_setting('probe.f')::uuid, p.owner_user_id, 'accepted'
  FROM projects.project_stages ps JOIN projects.projects p ON p.id = ps.project_id
 WHERE ps.id = current_setting('probe.sa')::uuid;
UPDATE projects.project_stages SET create_category = 'create' WHERE id = current_setting('probe.sa')::uuid;
SET LOCAL session_replication_role = origin;
DO $$
DECLARE
    f uuid := current_setting('probe.f')::uuid;
    m record;
    v_stages integer;
BEGIN
    SELECT stages_completed INTO v_stages FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = f;
    UPDATE projects.project_stages SET completed_at = now() WHERE id = current_setting('probe.sa')::uuid;
    IF NOT EXISTS (SELECT 1 FROM org.standing_refresh_queue q WHERE q.subject_type = 'freelancer' AND q.subject_id = f) THEN
        RAISE EXCEPTION 'FAIL 7a completing the stage did not mark its seat holder';
    END IF;
    PERFORM org.fn_refresh_marked_standing(NULL);
    SELECT * INTO m FROM org.create_mastery cm
     WHERE cm.subject_type = 'freelancer' AND cm.subject_id = f AND cm.category = 'create';
    -- t6 is F's one delivery on the stage, sent a day after the stage's deadline.
    IF m.stages_completed IS DISTINCT FROM 1 OR m.tickets_delivered <> 1 OR m.on_time_rate <> 0 THEN
        RAISE EXCEPTION 'FAIL 7b mastery: % stage(s), % ticket(s), on time % — expected 1, 1, 0',
            m.stages_completed, m.tickets_delivered, m.on_time_rate;
    END IF;
    IF (SELECT stages_completed FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = f) <> v_stages + 1
       OR NOT EXISTS (SELECT 1 FROM projects.stage_assignments sa
                       WHERE sa.project_stage_id = current_setting('probe.sa')::uuid AND sa.freelancer_profile_id = f
                         AND sa.mastery_recorded_at IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL 7c the stage count did not move or the seat was not stamped';
    END IF;
    INSERT INTO org.standing_refresh_queue (subject_type, subject_id) VALUES ('freelancer', f);
    PERFORM org.fn_refresh_marked_standing(NULL);
    IF (SELECT stages_completed FROM org.create_mastery cm
         WHERE cm.subject_type = 'freelancer' AND cm.subject_id = f AND cm.category = 'create') <> 1 THEN
        RAISE EXCEPTION 'FAIL 7d a second sweep recorded the stage again';
    END IF;
    RAISE NOTICE 'PASS 7 a completed Create stage marks its seat holder; the sweep records the mastery once (one ticket, late) and counts the stage';
END $$;
-- #endregion

-- #region 8. The estimate is given at claim, after it, and no statement writes one
DO $$
DECLARE
    v_owner uuid;
    v_ticket uuid;
    v_state text;
    v_msg text;
BEGIN
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.f'), 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.claim_ticket(current_setting('probe.held')::uuid, current_setting('probe.f')::uuid,
                                      NULL, now() - interval '1 hour');
        RAISE EXCEPTION 'FAIL 8a a past estimate was not refused';
    EXCEPTION WHEN SQLSTATE '22023' THEN
        NULL;
    END;

    SELECT t.id, p.owner_user_id INTO v_ticket, v_owner
      FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
     WHERE t.current_assignee_id IS NULL AND t.archived_at IS NULL AND NOT p.is_personal
       AND t.status IN ('backlog', 'todo')
     ORDER BY t.id LIMIT 1;
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    BEGIN
        SET LOCAL ROLE authenticated;
        UPDATE projects.tickets SET estimated_delivery_at = now() + interval '5 days' WHERE id = v_ticket;
        RESET ROLE;
        RAISE EXCEPTION 'FAIL 8b the client''s statement wrote an estimate';
    EXCEPTION WHEN SQLSTATE '42501' THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
        RESET ROLE;
        IF v_msg NOT LIKE '%expected delivery date%' THEN
            RAISE EXCEPTION 'FAIL 8b refused for another reason: %', v_msg;
        END IF;
    END;
    PERFORM set_config('request.jwt.claims', NULL, true);
    RAISE NOTICE 'PASS 8 claim_ticket refuses an estimate before the claim (22023); the client''s own statement naming one is refused (42501)';
END $$;
-- #endregion

-- #region 9. Platform-only, and the dials at #767's sizes
DO $$
DECLARE
    v_fn text;
BEGIN
    FOREACH v_fn IN ARRAY ARRAY[
        'org.fn_standing_dial(text,numeric)', 'org.fn_efficiency_baseline(text)',
        'org.fn_refresh_delivery_inputs(org.standing_subject,uuid)',
        'org.fn_record_settled_mastery(org.standing_subject,uuid)', 'org.fn_mark_ticket_standing()',
        'org.fn_mark_stage_standing()', 'org.fn_refresh_marked_standing(integer)'
    ] LOOP
        IF has_function_privilege('authenticated', v_fn, 'EXECUTE') OR has_function_privilege('anon', v_fn, 'EXECUTE') THEN
            RAISE EXCEPTION 'FAIL 9a % is executable by a client', v_fn;
        END IF;
    END LOOP;
    IF has_table_privilege('authenticated', 'org.standing_refresh_queue', 'SELECT')
       OR has_table_privilege('authenticated', 'org.standing_refresh_queue', 'INSERT') THEN
        RAISE EXCEPTION 'FAIL 9b a client reaches org.standing_refresh_queue';
    END IF;
    IF (SELECT string_agg(key || '=' || (value #>> '{}'), ' ' ORDER BY key) FROM security.platform_params
         WHERE key LIKE 'standing_weight_%' OR key IN ('standing_min_delivery_history', 'standing_efficiency_baseline'))
       <> 'standing_efficiency_baseline=0.5 standing_min_delivery_history=5 standing_weight_completion=25 '
          || 'standing_weight_dispute_free=15 standing_weight_estimate_accuracy=0 standing_weight_load_resilience=0 '
          || 'standing_weight_on_time=35 standing_weight_reviews=20 standing_weight_tenure=5' THEN
        RAISE EXCEPTION 'FAIL 9c the dials are %', (SELECT string_agg(key || '=' || (value #>> '{}'), ' ' ORDER BY key)
            FROM security.platform_params WHERE key LIKE 'standing_weight_%'
               OR key IN ('standing_min_delivery_history', 'standing_efficiency_baseline'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ops.scheduled_jobs j WHERE j.name = 'org-refresh-standing' AND j.enabled) THEN
        RAISE EXCEPTION 'FAIL 9d the org-refresh-standing job is not registered';
    END IF;
    RAISE NOTICE 'PASS 9 the Standing functions and queue are platform-only; the dials are 25/35/20/15/5 with the two efficiency terms at 0, history 5, baseline 0.5; the sweep is scheduled';
END $$;
-- #endregion

-- #region 10. A row the KYC stamp creates is scored by the sweep, not left at the default (#615 flag (a))
DO $$
DECLARE
    v_x uuid;
    v_marks integer;
    v_eff numeric;
    v_baseline numeric;
BEGIN
    SELECT fp.user_id INTO v_x
      FROM org.freelancer_profiles fp
      JOIN org.users_public up ON up.user_id = fp.user_id
     WHERE fp.user_id NOT IN (current_setting('probe.f')::uuid, current_setting('probe.g')::uuid)
     ORDER BY fp.user_id LIMIT 1;
    DELETE FROM org.standing_refresh_queue;
    DELETE FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = v_x;

    -- The KYC webhook's write: the stamp trigger creates the person's row.
    UPDATE org.freelancer_profiles SET kyc_status = 'verified' WHERE user_id = v_x;
    SELECT es.reliability_efficiency INTO v_eff
      FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = v_x;
    SELECT count(*) INTO v_marks FROM org.standing_refresh_queue q
     WHERE q.subject_type = 'freelancer' AND q.subject_id = v_x;
    IF v_eff IS DISTINCT FROM 0.5 OR v_marks <> 1 THEN
        RAISE EXCEPTION 'FAIL 10a the stamp''s new row: composite %, marks % — expected the 0.5 default and one mark', v_eff, v_marks;
    END IF;

    -- A refresh of an existing row creates nothing, so it marks nothing.
    PERFORM org.fn_refresh_verification_stamp(v_x);
    IF (SELECT count(*) FROM org.standing_refresh_queue q
         WHERE q.subject_type = 'freelancer' AND q.subject_id = v_x) <> 1 THEN
        RAISE EXCEPTION 'FAIL 10b a refresh of an existing row marked it again';
    END IF;

    v_baseline := org.fn_efficiency_baseline('on_time');
    PERFORM org.fn_refresh_marked_standing(NULL);
    SELECT es.reliability_efficiency INTO v_eff
      FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = v_x;
    IF v_baseline = 0.5 OR v_eff IS DISTINCT FROM v_baseline
       OR EXISTS (SELECT 1 FROM org.standing_refresh_queue) THEN
        RAISE EXCEPTION 'FAIL 10c after the sweep the composite is % against the baseline % (it must differ from 0.5 here)', v_eff, v_baseline;
    END IF;
    RAISE NOTICE 'PASS 10 a row the KYC stamp creates is marked once, and the sweep replaces its 0.5 default with the baseline (%)', v_baseline;
END $$;
-- #endregion

-- #region 11. A seller with no Standing row ranks on the newcomer's baseline, not 0.5 (#615 flag (a))
DO $$
DECLARE
    v_y uuid;
    v_eff numeric;
    v_base numeric := org.fn_reliability_efficiency_baseline();
BEGIN
    SELECT fp.user_id INTO v_y
      FROM org.freelancer_profiles fp
      JOIN org.users_public up ON up.user_id = fp.user_id AND up.is_freelancer
     WHERE fp.user_id NOT IN (current_setting('probe.f')::uuid, current_setting('probe.g')::uuid)
     ORDER BY fp.user_id DESC LIMIT 1;
    DELETE FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = v_y;
    -- G is below the minimum history and was recomputed in region 4: the baseline is what that writes.
    IF v_base = 0.5 OR v_base IS DISTINCT FROM (
        SELECT es.reliability_efficiency FROM org.entity_standing es
         WHERE es.subject_type = 'freelancer' AND es.subject_id = current_setting('probe.g')::uuid) THEN
        RAISE EXCEPTION 'FAIL 11a the newcomer baseline % is not what a recompute writes below the minimum history', v_base;
    END IF;
    SELECT pi.reliability_efficiency INTO v_eff FROM org.profiles_index pi WHERE pi.entity_id = v_y;
    IF v_eff IS DISTINCT FROM v_base THEN
        RAISE EXCEPTION 'FAIL 11b a freelancer with no Standing row ranks on %, expected the baseline %', v_eff, v_base;
    END IF;
    PERFORM set_config('probe.y', v_y::text, true);
    RAISE NOTICE 'PASS 11 a seller with no Standing row reads the newcomer baseline (%) in org.profiles_index', v_base;
END $$;
SET LOCAL ROLE anon;
SELECT count(*) AS anon_reads FROM org.profiles_index WHERE entity_id = current_setting('probe.y')::uuid;
RESET ROLE;
-- #endregion

ROLLBACK;
