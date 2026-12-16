-- =============================================================================================
-- Probe: how soon a provider could deliver, worked out from what they hold and how they deliver
-- (Decision #769). Search reads it when a client says when they need the work; it is never a limit.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/delivery_forecast.sql
--
-- org.fn_refresh_delivery_inputs writes three figures on org.entity_standing:
--   busy_until      now + the days of work in their hands ÷ delivery_pace; NULL with none
--   delivery_pace   promised days delivered per day spent delivering: above 1, jobs run side by side
--   delivery_ratio  the median of days taken ÷ days promised
--
-- What is asserted:
--   1  nothing in hand is free now (NULL), and so is work in review, done, or not started by anyone;
--   2  dated work weighs the days left until its due day, never more than it was promised and never less
--      than one; overdue work the days it is late, never more than it was promised;
--   3  work with no due day weighs five days less each day it has been held, never less than one;
--   4  jobs add up; a project on hold is not counted, and counts again when it resumes;
--   5  below five dated deliveries the pace and the ratio read 1; five jobs delivered side by side, each on
--      time, read a pace of five, and the work in hand takes a fifth of the time; taking twice as long as
--      promised reads a ratio of 2 and half the pace; both are held inside their bounds; only the latest
--      twenty count, and a delivery with no due day counts neither way;
--   6  org.profiles_index projects them: a person's own, 1 · 1 and free with no row, a team's as its
--      members working side by side, and nothing for a buyer or a business;
--   7  the search weight that reads them, the two dials, and who may call the refresh.
--
-- A clean run prints only PASS notices; the first failed check raises `FAIL …` and aborts the run.
-- Fixtures are discovered from the seed (npm run db:reset) and written with triggers off, as history.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_projects uuid[];
    v_stage uuid;
    v_stage_b uuid;
    v_f uuid;
    v_team uuid;
    v_buyer uuid;
BEGIN
    -- Two active client projects, and a provider who holds nothing and has been paid for nothing.
    SELECT array_agg(x.id) INTO v_projects FROM (
        SELECT p.id FROM projects.projects p
         WHERE p.status = 'active' AND NOT p.is_personal
           AND EXISTS (SELECT 1 FROM projects.project_stages ps WHERE ps.project_id = p.id)
         ORDER BY p.id LIMIT 2) x;
    SELECT ps.id INTO v_stage FROM projects.project_stages ps WHERE ps.project_id = v_projects[1] ORDER BY ps.sort_order, ps.id LIMIT 1;
    SELECT ps.id INTO v_stage_b FROM projects.project_stages ps WHERE ps.project_id = v_projects[2] ORDER BY ps.sort_order, ps.id LIMIT 1;
    SELECT fp.user_id INTO v_f
      FROM org.freelancer_profiles fp
      JOIN org.users_public up ON up.user_id = fp.user_id AND up.is_freelancer
      JOIN org.profiles_index pi ON pi.entity_id = fp.user_id
     WHERE NOT EXISTS (SELECT 1 FROM projects.tickets t WHERE t.current_assignee_id = fp.user_id)
       AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.payee_id = fp.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm JOIN finance.escrows e ON e.payee_id = tm.team_id
                        WHERE tm.user_id = fp.user_id)
     ORDER BY fp.user_id LIMIT 1;
    SELECT pi.entity_id INTO v_team
      FROM org.profiles_index pi
     WHERE pi.entity_type = 'team'
       AND (SELECT count(*) FROM org.team_members m WHERE m.team_id = pi.entity_id AND m.status = 'active') >= 2
     ORDER BY pi.entity_id LIMIT 1;
    SELECT pi.entity_id INTO v_buyer FROM org.profiles_index pi WHERE pi.entity_type = 'user' ORDER BY pi.entity_id LIMIT 1;
    IF v_stage_b IS NULL OR v_f IS NULL OR v_team IS NULL OR v_buyer IS NULL THEN
        RAISE EXCEPTION 'FAIL 0 fixtures: projects % provider % team % buyer %', v_projects, v_f, v_team, v_buyer;
    END IF;
    PERFORM set_config('probe.p', v_projects[1]::text, true);
    PERFORM set_config('probe.s', v_stage::text, true);
    PERFORM set_config('probe.pb', v_projects[2]::text, true);
    PERFORM set_config('probe.sb', v_stage_b::text, true);
    PERFORM set_config('probe.f', v_f::text, true);
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.buyer', v_buyer::text, true);
END $$;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('probe.' || p_key)::uuid $$;

-- Midnight UTC, p_days from today, plus a time of day: the one clock every fixture reads.
CREATE FUNCTION pg_temp.at(p_days integer, p_time interval DEFAULT '0') RETURNS timestamptz LANGUAGE sql AS $$
    SELECT ((now() AT TIME ZONE 'UTC')::date + p_days)::timestamp AT TIME ZONE 'UTC' + p_time
$$;

-- Work F holds on project p (or pb): claimed p_from days from today, due p_due days from today or undated.
CREATE FUNCTION pg_temp.ticket(p_from integer, p_due integer, p_status text DEFAULT 'in_progress', p_second boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO projects.tickets (id, project_id, current_stage_id, current_assignee_id, slug, title, status,
                                  claimed_at, due_date, required_stages, created_at)
    VALUES (v_id, pg_temp.id(CASE WHEN p_second THEN 'pb' ELSE 'p' END), pg_temp.id(CASE WHEN p_second THEN 'sb' ELSE 's' END),
            pg_temp.id('f'), 'tkt-' || translate(substr(md5(v_id::text), 1, 10), '01', 'ab'), 'probe',
            p_status::public.ticket_status, pg_temp.at(p_from), pg_temp.at(p_due), '[]', pg_temp.at(p_from - 30));
    RETURN v_id;
END $$;

-- A settled delivery: claimed, due and sent on those days.
CREATE FUNCTION pg_temp.deliver(p_from integer, p_due integer, p_sent integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id uuid := pg_temp.ticket(p_from, p_due, 'completed');
BEGIN
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, created_at, sent_at)
    VALUES (pg_temp.id('s'), v_id, pg_temp.id('f'), 'probe', 'accepted', pg_temp.at(p_sent, '12:00'), pg_temp.at(p_sent, '12:00'));
END $$;

-- The refreshed figures, as `days-busy pace ratio`; `free` for nothing in hand.
CREATE FUNCTION pg_temp.read() RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    PERFORM org.fn_refresh_delivery_inputs('freelancer', pg_temp.id('f'));
    RETURN (SELECT format('%s %s %s', COALESCE(round((EXTRACT(EPOCH FROM es.busy_until - now()) / 86400)::numeric, 2)::text, 'free'),
                          round(es.delivery_pace, 2), round(es.delivery_ratio, 2))
              FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = pg_temp.id('f'));
END $$;

CREATE FUNCTION pg_temp.eq(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got «%», expected «%»', p_label, p_got, p_want; END IF;
    RAISE NOTICE 'PASS % (%)', p_label, p_got;
END $$;

SET LOCAL session_replication_role = replica;
UPDATE projects.project_stages
   SET file_duration_mode = 'no_due_date', file_due_date = NULL, session_end_date = NULL,
       start_trigger_type = 'on_project_start', start_dependency_stage_id = NULL, opened_at = NULL
 WHERE project_id IN (pg_temp.id('p'), pg_temp.id('pb'));
DELETE FROM projects.project_status_history WHERE project_id IN (pg_temp.id('p'), pg_temp.id('pb'));
SAVEPOINT s;
-- #endregion

-- #region 1. Nothing in hand
DO $$
DECLARE t uuid;
BEGIN
    PERFORM pg_temp.eq('1 no work', pg_temp.read(), 'free 1.00 1.00');
    t := pg_temp.ticket(-4, 6, 'in_review');
    PERFORM pg_temp.eq('1 work in review waits on the client', pg_temp.read(), 'free 1.00 1.00');
    UPDATE projects.tickets SET status = 'completed' WHERE id = t;
    PERFORM pg_temp.eq('1 finished work', pg_temp.read(), 'free 1.00 1.00');
    UPDATE projects.tickets SET status = 'todo', current_assignee_id = NULL WHERE id = t;
    PERFORM pg_temp.eq('1 a ticket nobody has taken', pg_temp.read(), 'free 1.00 1.00');
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 2. Dated work
DO $$
DECLARE t uuid;
BEGIN
    t := pg_temp.ticket(-2, 6);
    PERFORM pg_temp.eq('2 six days left of eight', pg_temp.read(), '6.00 1.00 1.00');
    UPDATE projects.tickets SET status = 'claimed' WHERE id = t;
    PERFORM pg_temp.eq('2 ... the same before it is started', pg_temp.read(), '6.00 1.00 1.00');
    UPDATE projects.tickets SET due_date = pg_temp.at(0) WHERE id = t;
    PERFORM pg_temp.eq('2 due today is a day', pg_temp.read(), '1.00 1.00 1.00');
    UPDATE projects.tickets SET claimed_at = pg_temp.at(0), due_date = pg_temp.at(0) WHERE id = t;
    PERFORM pg_temp.eq('2 a same-day promise is a day', pg_temp.read(), '1.00 1.00 1.00');
    UPDATE projects.tickets SET claimed_at = pg_temp.at(-12), due_date = pg_temp.at(-3) WHERE id = t;
    PERFORM pg_temp.eq('2 three days late on nine', pg_temp.read(), '3.00 1.00 1.00');
    UPDATE projects.tickets SET claimed_at = pg_temp.at(-30), due_date = pg_temp.at(-25) WHERE id = t;
    PERFORM pg_temp.eq('2 twenty-five days late on five is never more than the five', pg_temp.read(), '5.00 1.00 1.00');
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, created_at, sent_at)
    VALUES (pg_temp.id('s'), t, pg_temp.id('f'), 'probe', 'revisions_requested', pg_temp.at(-26), pg_temp.at(-26));
    PERFORM pg_temp.eq('2 sent, and sent back by the client after its due day, is a day', pg_temp.read(), '1.00 1.00 1.00');
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 3. Undated work
DO $$
DECLARE t uuid;
BEGIN
    t := pg_temp.ticket(0, NULL);
    PERFORM pg_temp.eq('3 no due day, taken today', pg_temp.read(), '5.00 1.00 1.00');
    UPDATE projects.tickets SET claimed_at = pg_temp.at(-2, '10:00') WHERE id = t;
    PERFORM pg_temp.eq('3 ... held for two days', pg_temp.read(), '3.00 1.00 1.00');
    UPDATE projects.tickets SET claimed_at = pg_temp.at(-40) WHERE id = t;
    PERFORM pg_temp.eq('3 ... held for forty', pg_temp.read(), '1.00 1.00 1.00');
    -- A due day already gone when it was taken is nobody's promise, so the work reads as undated.
    UPDATE projects.tickets SET claimed_at = pg_temp.at(-1), due_date = pg_temp.at(-10) WHERE id = t;
    PERFORM pg_temp.eq('3 a due day gone before it was taken reads as none', pg_temp.read(), '4.00 1.00 1.00');
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 4. Jobs add up, and a project on hold is not counted
DO $$
BEGIN
    PERFORM pg_temp.ticket(-2, 6);
    PERFORM pg_temp.ticket(-12, -3);
    PERFORM pg_temp.ticket(-2, NULL, 'in_progress', true);
    PERFORM pg_temp.eq('4 six, three and three', pg_temp.read(), '12.00 1.00 1.00');
    UPDATE projects.projects SET status = 'on_hold' WHERE id = pg_temp.id('p');
    PERFORM pg_temp.eq('4 one project on hold', pg_temp.read(), '3.00 1.00 1.00');
    UPDATE projects.projects SET status = 'on_hold' WHERE id = pg_temp.id('pb');
    PERFORM pg_temp.eq('4 both on hold', pg_temp.read(), 'free 1.00 1.00');
    UPDATE projects.projects SET status = 'active' WHERE id IN (pg_temp.id('p'), pg_temp.id('pb'));
    PERFORM pg_temp.eq('4 both running again', pg_temp.read(), '12.00 1.00 1.00');
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 5. Pace and ratio
DO $$
BEGIN
    PERFORM pg_temp.ticket(0, 10);
    FOR i IN 1..4 LOOP PERFORM pg_temp.deliver(-30, -20, -20); END LOOP;
    PERFORM pg_temp.eq('5 four dated deliveries measure nothing', pg_temp.read(), '10.00 1.00 1.00');
    PERFORM pg_temp.deliver(-30, NULL, -20);
    PERFORM pg_temp.eq('5 ... and an undated fifth counts neither way', pg_temp.read(), '10.00 1.00 1.00');
    PERFORM pg_temp.deliver(-30, -20, -20);
    PERFORM pg_temp.eq('5 five ten-day jobs side by side, each on time', pg_temp.read(), '2.00 5.00 1.00');
END $$;
ROLLBACK TO SAVEPOINT s;
DO $$
BEGIN
    PERFORM pg_temp.ticket(0, 10);
    FOR i IN 1..5 LOOP PERFORM pg_temp.deliver(-10 * i, -10 * i + 2, -10 * i + 2); END LOOP;
    PERFORM pg_temp.eq('5 five jobs one after another, each on time; the gaps between them are not work', pg_temp.read(), '10.00 1.00 1.00');
END $$;
ROLLBACK TO SAVEPOINT s;
DO $$
BEGIN
    PERFORM pg_temp.ticket(0, 10);
    FOR i IN 1..5 LOOP PERFORM pg_temp.deliver(-10 * i, -10 * i + 2, -10 * i + 4); END LOOP;
    PERFORM pg_temp.eq('5 each taking twice what was promised', pg_temp.read(), '20.00 0.50 2.00');
END $$;
ROLLBACK TO SAVEPOINT s;
DO $$
BEGIN
    FOR i IN 1..5 LOOP PERFORM pg_temp.deliver(-40, -10, -39); END LOOP;
    PERFORM pg_temp.eq('5 a month''s work five times over in a day: ten and a quarter at most', pg_temp.read(), 'free 10.00 0.25');
END $$;
ROLLBACK TO SAVEPOINT s;
DO $$
BEGIN
    FOR i IN 1..5 LOOP PERFORM pg_temp.deliver(-20 * i, -20 * i + 1, -20 * i + 15); END LOOP;
    PERFORM pg_temp.eq('5 a day''s work in fifteen, every time: a quarter and four at most', pg_temp.read(), 'free 0.25 4.00');
    -- Twenty punctual ones since: the five slow ones drop out of the sample.
    FOR i IN 1..20 LOOP PERFORM pg_temp.deliver(-4, -1, -1); END LOOP;
    PERFORM pg_temp.eq('5 only the latest twenty count', pg_temp.read(), 'free 10.00 1.00');
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 6. What search reads: org.profiles_index
CREATE FUNCTION pg_temp.shown(p_entity uuid) RETURNS text LANGUAGE sql AS $$
    SELECT format('%s %s %s', COALESCE(round((EXTRACT(EPOCH FROM pi.busy_until - now()) / 86400)::numeric, 2)::text, '-'),
                  COALESCE(round(pi.delivery_pace, 2)::text, '-'), COALESCE(round(pi.delivery_ratio, 2)::text, '-'))
      FROM org.profiles_index pi WHERE pi.entity_id = p_entity
$$;
CREATE FUNCTION pg_temp.standing(p_who uuid, p_busy interval, p_pace numeric, p_ratio numeric) RETURNS void LANGUAGE sql AS $$
    INSERT INTO org.entity_standing (subject_type, subject_id, busy_until, delivery_pace, delivery_ratio)
    VALUES ('freelancer', p_who, now() + p_busy, p_pace, p_ratio)
    ON CONFLICT (subject_type, subject_id) DO UPDATE
       SET busy_until = EXCLUDED.busy_until, delivery_pace = EXCLUDED.delivery_pace, delivery_ratio = EXCLUDED.delivery_ratio
$$;
DO $$
DECLARE
    f uuid := pg_temp.id('f');
    team uuid := pg_temp.id('team');
    m uuid[];
BEGIN
    PERFORM pg_temp.standing(f, '6 days', 1.5, 0.8);
    PERFORM pg_temp.eq('6 a person reads their own row', pg_temp.shown(f), '6.00 1.50 0.80');
    DELETE FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = f;
    PERFORM pg_temp.eq('6 a seller with no row is free and delivers as promised', pg_temp.shown(f), '- 1.00 1.00');
    PERFORM pg_temp.eq('6 a buyer has no forecast', pg_temp.shown(pg_temp.id('buyer')), '- - -');
    IF EXISTS (SELECT 1 FROM org.profiles_index pi WHERE pi.entity_type = 'business'
                  AND num_nonnulls(pi.busy_until, pi.delivery_pace, pi.delivery_ratio) > 0) THEN
        RAISE EXCEPTION 'FAIL 6 a business has a delivery forecast';
    END IF;

    -- A team of two: one four days deep at a pace of 1, one free at a pace of 3.
    SELECT (array_agg(tm.user_id ORDER BY tm.user_id))[1:2] INTO m FROM org.team_members tm
     WHERE tm.team_id = team AND tm.status = 'active';
    UPDATE org.team_members SET status = 'left', left_at = now() WHERE team_id = team AND status = 'active' AND user_id <> ALL (m);
    PERFORM pg_temp.standing(m[1], '4 days', 1, 1);
    PERFORM pg_temp.standing(m[2], NULL, 3, 2);
    PERFORM pg_temp.eq('6 a team adds its members'' paces, shares its queue over them and averages their ratio',
        pg_temp.shown(team), '1.00 4.00 1.50');
    PERFORM pg_temp.standing(m[1], '-4 days', 1, 1);
    PERFORM pg_temp.eq('6 a date already gone is free, not time in hand', pg_temp.shown(team), '- 4.00 1.50');
    DELETE FROM org.entity_standing WHERE subject_type = 'freelancer' AND subject_id = ANY (m);
    PERFORM pg_temp.eq('6 a team of two nobody has measured works at two', pg_temp.shown(team), '- 2.00 1.00');
END $$;
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE anon;
SELECT count(*) AS guest_reads FROM org.profiles_index pi WHERE pi.delivery_pace IS NOT NULL \gset
RESET ROLE;
SELECT pg_temp.eq('6 a guest''s search reads them', (:guest_reads > 0)::text, 'true');
-- #endregion

-- #region 7. The weight, the dials and the grants
DO $$
BEGIN
    PERFORM pg_temp.eq('7 the search weight is seeded, for every kind of search',
        (SELECT format('%s %s', w.scope, w.weight) FROM search.search_weights w WHERE w.key = 'deadline_fit'), 'universal 0.150');
    PERFORM pg_temp.eq('7 no weight reads how much somebody holds',
        (SELECT count(*)::text FROM search.search_weights w WHERE w.key IN ('workload', 'idle_time')), '0');
    PERFORM pg_temp.eq('7 the dials', (
        SELECT string_agg(pp.key || '=' || (pp.value #>> '{}'), ' ' ORDER BY pp.key) FROM security.platform_params pp
         WHERE pp.key IN ('delivery_forecast_sample', 'delivery_undated_work_days')),
        'delivery_forecast_sample=20 delivery_undated_work_days=5');
    IF has_function_privilege('authenticated', 'org.fn_refresh_delivery_inputs(org.standing_subject,uuid)', 'EXECUTE')
       OR has_function_privilege('anon', 'org.fn_refresh_delivery_inputs(org.standing_subject,uuid)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'org.fn_delivery_legs(org.standing_subject,uuid)', 'EXECUTE')
       OR has_function_privilege('anon', 'org.fn_delivery_legs(org.standing_subject,uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 7 a client can run the refresh or read somebody''s deliveries';
    END IF;
    RAISE NOTICE 'PASS 7 the refresh and the deliveries it reads are the platform''s';
END $$;
-- #endregion

ROLLBACK;
