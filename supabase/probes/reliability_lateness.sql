-- =============================================================================================
-- Probe: how the Reliability Index reads lateness and dropped work (Decision #767).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/reliability_lateness.sql
--
-- THE DEFECTS, reproduced on 2026-12-16 (rolled back), before this change: work sent at 15:00 on its due
-- day scored as late, because a due date is stored as the first instant of its day; one day late and thirty
-- days late scored the same; work forty days overdue and never sent was not counted at all; and whoever
-- delivered stage 1 of a ticket somebody else finished had no delivery.
--
-- What is asserted:
--   1  the curve: late ÷ √promised, 1 ÷ (1 + that), at the seven pairs the help page shows;
--   2  a due day is met until it ends (UTC): 23:59 is on time, 00:00 the next day is one day late;
--   3  overdue open work counts as late and grows, a draft does not stop it, sending does; and it never
--      counts while the project is on hold, the stage is unopened or a dispute is open;
--   4  the days a project was on hold move the due day;
--   5  each stage is its own delivery, judged by its own due day and its own submission: the one who sent
--      stage 1 keeps it, and the next holder's clock starts at the ticket's arrival. An escrow a Fair Exit
--      ended, and a paid revision's, are no delivery; a teammate who sent nothing earned none;
--   6  a Fair Exit on overdue, unsent work is work dropped (1), unless it went to a dispute; one ended
--      before its due day is not; a lapsed claim counts 0.25;
--   7  five overdue tickets and no delivery are measured, not read as the median;
--   8  the daily job marks the holder of overdue work and nobody else's; a new due date and a new stage
--      mark too;
--   9  the new functions are platform-only, the job is scheduled and the dials seeded;
--   10 older work counts for less: half at 180 days before the latest delivery, a quarter from a year, in
--      the on-time score and completion alike; a break changes nothing, the plain on-time share never
--      fades, work not sent counts in full, and a half-life of 0 switches it off.
--
-- A clean run prints only PASS notices; the first failed check raises `FAIL …` and aborts the run.
-- Fixtures are discovered from the seed (deno task db:reset) and written with triggers off.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_project uuid;
    v_stages uuid[];
    v_people uuid[];
    v_team uuid;
    v_member uuid;
    v_mate uuid;
BEGIN
    -- An active client project with three stages, and providers who hold nothing.
    SELECT p.id, (array_agg(ps.id ORDER BY ps.sort_order, ps.id))[1:3] INTO v_project, v_stages
      FROM projects.projects p JOIN projects.project_stages ps ON ps.project_id = p.id
     WHERE p.status = 'active' AND NOT p.is_personal
     GROUP BY p.id HAVING count(*) >= 3 ORDER BY p.id LIMIT 1;
    SELECT array_agg(x.user_id) INTO v_people FROM (
        SELECT fp.user_id FROM org.freelancer_profiles fp JOIN org.users_public up ON up.user_id = fp.user_id
         WHERE NOT EXISTS (SELECT 1 FROM projects.tickets t WHERE t.current_assignee_id = fp.user_id)
           AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.payee_id = fp.user_id)
           AND NOT EXISTS (SELECT 1 FROM projects.ticket_history h WHERE h.actor_id = fp.user_id AND h.action_type = 'claim_expired')
         ORDER BY fp.user_id LIMIT 2) x;
    SELECT tm.team_id, (array_agg(tm.user_id ORDER BY tm.user_id))[1], (array_agg(tm.user_id ORDER BY tm.user_id))[2]
      INTO v_team, v_member, v_mate
      FROM org.team_members tm GROUP BY tm.team_id HAVING count(DISTINCT tm.user_id) >= 2 ORDER BY tm.team_id LIMIT 1;
    IF v_project IS NULL OR COALESCE(cardinality(v_people), 0) < 2 OR v_mate IS NULL THEN
        RAISE EXCEPTION 'FAIL 0 fixtures: project %, people %, team %', v_project, v_people, v_team;
    END IF;
    PERFORM set_config('probe.p', v_project::text, true);
    PERFORM set_config('probe.s1', v_stages[1]::text, true);
    PERFORM set_config('probe.s2', v_stages[2]::text, true);
    PERFORM set_config('probe.s3', v_stages[3]::text, true);
    PERFORM set_config('probe.f', v_people[1]::text, true);
    PERFORM set_config('probe.g', v_people[2]::text, true);
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.member', v_member::text, true);
    PERFORM set_config('probe.mate', v_mate::text, true);
END $$;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('probe.' || p_key)::uuid $$;

-- Midnight UTC, p_days from today, plus a time of day: the one clock every fixture reads.
CREATE FUNCTION pg_temp.at(p_days integer, p_time interval DEFAULT '0') RETURNS timestamptz LANGUAGE sql AS $$
    SELECT ((now() AT TIME ZONE 'UTC')::date + p_days)::timestamp AT TIME ZONE 'UTC' + p_time
$$;

CREATE FUNCTION pg_temp.ticket(
    p_who uuid, p_stage uuid, p_claimed timestamptz, p_due timestamptz, p_status text,
    p_required jsonb DEFAULT '[]'
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO projects.tickets (id, project_id, current_stage_id, current_assignee_id, slug, title, status,
                                  claimed_at, due_date, required_stages, created_at)
    VALUES (v_id, pg_temp.id('p'), p_stage, p_who, 'tkt-' || translate(substr(md5(v_id::text), 1, 10), '01', 'ab'),
            'probe', p_status::public.ticket_status, p_claimed, p_due, p_required, p_claimed - interval '30 days');
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.send(p_ticket uuid, p_stage uuid, p_who uuid, p_at timestamptz, p_status text DEFAULT 'accepted')
RETURNS void LANGUAGE sql AS $$
    INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, created_at, sent_at)
    VALUES (p_stage, p_ticket, p_who, 'probe', p_status, p_at, CASE WHEN p_status = 'draft' THEN NULL ELSE p_at END)
$$;

CREATE FUNCTION pg_temp.escrow(p_ticket uuid, p_stage uuid, p_type text, p_payee uuid, p_status text, p_created timestamptz,
                               p_released timestamptz DEFAULT NULL, p_revision uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO finance.escrows (id, project_stage_id, ticket_id, payer_user_id, payee_type, payee_id, amount_cents,
                                 currency, status, created_at, released_at, revision_id)
    VALUES (v_id, p_stage, p_ticket, (SELECT p.owner_user_id FROM projects.projects p WHERE p.id = pg_temp.id('p')),
            p_type::public.assignment_type, p_payee, 10000, 'USD', p_status, p_created, p_released, p_revision);
    RETURN v_id;
END $$;

-- The refreshed row, as `rate score samples on-time-samples completion`.
CREATE FUNCTION pg_temp.read(p_who uuid, p_type text DEFAULT 'freelancer') RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    PERFORM org.fn_refresh_delivery_inputs(p_type::org.standing_subject, p_who);
    RETURN (SELECT format('%s %s %s %s %s', es.on_time_rate, es.on_time_score, es.delivery_samples, es.on_time_samples, es.completion_rate)
              FROM org.entity_standing es WHERE es.subject_type = p_type::org.standing_subject AND es.subject_id = p_who);
END $$;

CREATE FUNCTION pg_temp.eq(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got «%», expected «%»', p_label, p_got, p_want; END IF;
END $$;

SET LOCAL session_replication_role = replica;
UPDATE projects.project_stages
   SET file_duration_mode = 'no_due_date', start_trigger_type = 'on_project_start', start_dependency_stage_id = NULL, opened_at = NULL
 WHERE project_id = pg_temp.id('p');
DELETE FROM projects.project_status_history WHERE project_id = pg_temp.id('p');
-- #endregion

-- #region 1. The curve
DO $$
BEGIN
    PERFORM pg_temp.eq('1 the curve', (
        SELECT string_agg(COALESCE(round(org.fn_lateness_credit(v.late, v.promised), 2)::text, 'null'), ' ' ORDER BY v.n)
          FROM (VALUES (1, 1, 1), (2, 1, 7), (3, 7, 7), (4, 1, 30), (5, 7, 30), (6, 30, 30), (7, 0, 7), (8, -3, 7),
                       (9, 1, 0), (10, NULL, 7)) v (n, late, promised)),
        '0.50 0.73 0.27 0.85 0.44 0.15 1.00 1.00 0.50 null');
    RAISE NOTICE 'PASS 1 credit: 1d late on 1d 0.50, on 7d 0.73; 7d on 7d 0.27; 1d on 30d 0.85, 7d 0.44, 30d 0.15; early or on time 1; a same-day promise reads as a day';
END $$;
-- #endregion

-- #region 2. The due day is met until it ends
SAVEPOINT s;
DO $$
DECLARE f uuid := pg_temp.id('f'); s1 uuid := pg_temp.id('s1'); t uuid;
BEGIN
    t := pg_temp.ticket(f, s1, pg_temp.at(-20, '10:00'), pg_temp.at(-13), 'completed');
    PERFORM pg_temp.send(t, s1, f, pg_temp.at(-13, '23:59'));
    PERFORM pg_temp.eq('2a 23:59 on the due day', pg_temp.read(f), '1.0000 1.0000 1 1 1.0000');
    UPDATE projects.stage_submissions SET sent_at = pg_temp.at(-12) WHERE ticket_id = t;
    PERFORM pg_temp.eq('2b midnight after it, one day late on seven', pg_temp.read(f), '0.0000 0.7257 1 1 1.0000');
    -- A date already gone when the work was taken is nobody's promise.
    UPDATE projects.tickets SET due_date = pg_temp.at(-21) WHERE id = t;
    PERFORM pg_temp.eq('2c due before it was taken', pg_temp.read(f), '0.0000 0.0000 1 0 1.0000');
    RAISE NOTICE 'PASS 2 sent at 23:59 on the due day is on time and at 00:00 the next day one day late; a due day already gone at the claim counts neither way';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 3. Overdue open work counts, and only while the wait is the provider's
DO $$
DECLARE f uuid := pg_temp.id('f'); s1 uuid := pg_temp.id('s1'); p uuid := pg_temp.id('p'); t uuid;
BEGIN
    t := pg_temp.ticket(f, s1, pg_temp.at(-12, '10:00'), pg_temp.at(-3), 'in_progress');
    PERFORM set_config('probe.t', t::text, true);
    PERFORM pg_temp.eq('3a three days past a nine-day promise', pg_temp.read(f), '0.0000 0.5000 0 1 0.0000');
    UPDATE projects.tickets SET claimed_at = pg_temp.at(-17), due_date = pg_temp.at(-8) WHERE id = t;
    PERFORM pg_temp.eq('3b five days later it has grown', pg_temp.read(f), '0.0000 0.2727 0 1 0.0000');
    PERFORM pg_temp.send(t, s1, f, pg_temp.at(-9), 'draft');
    PERFORM pg_temp.eq('3c a draft is not a delivery', pg_temp.read(f), '0.0000 0.2727 0 1 0.0000');
    UPDATE projects.tickets SET due_date = pg_temp.at(0) WHERE id = t;
    PERFORM pg_temp.eq('3d due today is not overdue', pg_temp.read(f), '0.0000 0.0000 0 0 0.0000');
    UPDATE projects.tickets SET due_date = pg_temp.at(-8) WHERE id = t;

    UPDATE projects.projects SET status = 'on_hold' WHERE id = p;
    PERFORM pg_temp.eq('3e project on hold', pg_temp.read(f), '0.0000 0.0000 0 0 0.0000');
    UPDATE projects.projects SET status = 'active' WHERE id = p;

    UPDATE projects.project_stages SET start_trigger_type = 'dependent_on_stage', start_dependency_stage_id = pg_temp.id('s2') WHERE id = s1;
    PERFORM pg_temp.eq('3f stage not open', pg_temp.read(f), '0.0000 0.0000 0 0 0.0000');
    UPDATE projects.project_stages SET start_trigger_type = 'on_project_start', start_dependency_stage_id = NULL WHERE id = s1;

    INSERT INTO finance.disputes (subject_kind, ticket_id, stage_id, escrow_id, claimant_side, opened_by_profile, reason, status)
    VALUES ('ticket_escrow', t, s1, pg_temp.escrow(t, s1, 'freelancer', f, 'held', pg_temp.at(-17)), 'payee', f, 'probe', 'open');
    PERFORM pg_temp.eq('3g dispute open', pg_temp.read(f), '0.0000 0.0000 0 0 0.0000');
    DELETE FROM finance.disputes WHERE ticket_id = t;

    PERFORM pg_temp.send(t, s1, f, pg_temp.at(-1), 'pending_review');
    PERFORM pg_temp.eq('3h sent, awaiting review', pg_temp.read(f), '0.0000 0.0000 0 0 0.0000');
    RAISE NOTICE 'PASS 3 overdue unsent work is late by its days so far and grows; a draft does not stop it, sending does, and it never counts on hold, unopened or disputed';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 4. On-hold days move the due day
DO $$
DECLARE f uuid := pg_temp.id('f'); s1 uuid := pg_temp.id('s1'); p uuid := pg_temp.id('p'); t uuid;
BEGIN
    t := pg_temp.ticket(f, s1, pg_temp.at(-20), pg_temp.at(-11), 'completed');
    PERFORM pg_temp.send(t, s1, f, pg_temp.at(-8, '12:00'));
    PERFORM pg_temp.eq('4a three days late', pg_temp.read(f), '0.0000 0.5000 1 1 1.0000');
    INSERT INTO projects.project_status_history (project_id, actor_user_id, from_status, to_status, created_at)
    SELECT p, pr.owner_user_id, v.a::public.project_status, v.b::public.project_status, v.at
      FROM projects.projects pr, (VALUES ('active', 'on_hold', pg_temp.at(-18)), ('on_hold', 'active', pg_temp.at(-16)),
                                         ('active', 'on_hold', pg_temp.at(-6)), ('on_hold', 'active', pg_temp.at(-2))) v (a, b, at)
     WHERE pr.id = p;
    PERFORM pg_temp.eq('4b two of them on hold', pg_temp.read(f), '0.0000 0.7500 1 1 1.0000');
    RAISE NOTICE 'PASS 4 two days on hold while the work was held move the due day two days; a hold after it was sent moves nothing';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 5. Each stage is its own delivery
DO $$
DECLARE
    f uuid := pg_temp.id('f'); g uuid := pg_temp.id('g'); s1 uuid := pg_temp.id('s1'); s2 uuid := pg_temp.id('s2');
    t uuid; e uuid; r record;
BEGIN
    -- F sends stage 1 two days late; the ticket reaches stage 2 on day -20, G claims it there and sends on time.
    t := pg_temp.ticket(g, s2, pg_temp.at(-19), NULL, 'completed', jsonb_build_array(
        jsonb_build_object('stage_id', s1, 'order', 1, 'due_at', pg_temp.at(-26)),
        jsonb_build_object('stage_id', s2, 'order', 2, 'due_at', pg_temp.at(-15))));
    e := pg_temp.escrow(t, s1, 'freelancer', f, 'released', pg_temp.at(-30), pg_temp.at(-20));
    PERFORM pg_temp.send(t, s1, f, pg_temp.at(-24, '09:00'));
    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, created_at)
    VALUES (t, g, 'chain_off', s1, s2, pg_temp.at(-20));
    PERFORM pg_temp.send(t, s2, g, pg_temp.at(-15, '18:00'));
    PERFORM pg_temp.eq('5a F keeps stage 1, two days late on four', pg_temp.read(f), '0.0000 0.5000 1 1 1.0000');
    PERFORM pg_temp.eq('5b G is judged on stage 2 alone', pg_temp.read(g), '1.0000 1.0000 1 1 1.0000');

    -- One holder through both: two deliveries, stage 2's clock starting when the ticket arrived.
    UPDATE projects.tickets SET current_assignee_id = f, claimed_at = pg_temp.at(-30) WHERE id = t;
    UPDATE projects.stage_submissions SET submitted_by = f WHERE ticket_id = t;
    PERFORM pg_temp.eq('5c F holds both', pg_temp.read(f), '0.5000 0.7543 2 2 1.0000');
    SELECT l.started_at, l.days_promised INTO r FROM org.fn_delivery_legs('freelancer', f) l WHERE l.stage_id = s2;
    PERFORM pg_temp.eq('5d stage 2 starts at the arrival', r::text, ROW(pg_temp.at(-20), 5)::text);
    UPDATE projects.tickets SET current_assignee_id = g, claimed_at = pg_temp.at(-19) WHERE id = t;

    -- Paid out of a Fair Exit, or a paid revision's escrow: not a delivery.
    INSERT INTO projects.fair_exit_windows (escrow_id, ticket_id, stage_id, exit_kind, chosen_tier, floor_tier, basis, tier, opened_at, ends_at)
    VALUES (e, t, s1, 'ticket', 50, 0, 'nothing_delivered', 50, pg_temp.at(-21), pg_temp.at(-20));
    PERFORM pg_temp.eq('5e ended by a Fair Exit', pg_temp.read(f), '0.0000 0.0000 0 0 0.0000');
    DELETE FROM projects.fair_exit_windows WHERE escrow_id = e;
    UPDATE finance.escrows SET revision_id = gen_random_uuid() WHERE id = e;
    PERFORM pg_temp.eq('5f a revision round', pg_temp.read(f), '0.0000 0.0000 0 0 0.0000');
    RAISE NOTICE 'PASS 5 each stage of a ticket is one delivery, judged by its own due day, submission and arrival; a Fair Exit''s payout and a paid revision are none';
END $$;
ROLLBACK TO SAVEPOINT s;
DO $$
DECLARE m uuid := pg_temp.id('member'); o uuid := pg_temp.id('mate'); s1 uuid := pg_temp.id('s1'); t uuid; m0 integer; o0 integer;
BEGIN
    SELECT count(*) INTO m0 FROM org.fn_delivery_legs('freelancer', m);
    SELECT count(*) INTO o0 FROM org.fn_delivery_legs('freelancer', o);
    t := pg_temp.ticket(NULL, pg_temp.id('s2'), pg_temp.at(-19), NULL, 'todo');
    PERFORM pg_temp.escrow(t, s1, 'team', pg_temp.id('team'), 'released', pg_temp.at(-30), pg_temp.at(-20));
    PERFORM pg_temp.send(t, s1, m, pg_temp.at(-24));
    PERFORM pg_temp.eq('5g a team''s stage is the member''s who sent it',
        (SELECT count(*) - m0 FROM org.fn_delivery_legs('freelancer', m)) || ' ' || (SELECT count(*) - o0 FROM org.fn_delivery_legs('freelancer', o)), '1 0');
    RAISE NOTICE 'PASS 5g a stage paid to a team is a delivery of the member who sent it, and of no teammate';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 6. Dropped work and lapsed claims
DO $$
DECLARE f uuid := pg_temp.id('f'); g uuid := pg_temp.id('g'); s1 uuid := pg_temp.id('s1'); done uuid; late uuid; fine uuid;
BEGIN
    done := pg_temp.ticket(f, s1, pg_temp.at(-40), NULL, 'completed');
    PERFORM pg_temp.send(done, s1, f, pg_temp.at(-35));
    late := pg_temp.ticket(f, s1, pg_temp.at(-12), pg_temp.at(-3), 'in_progress');
    fine := pg_temp.ticket(f, s1, pg_temp.at(-12), pg_temp.at(3), 'in_progress');
    PERFORM pg_temp.escrow(late, s1, 'freelancer', f, 'held', pg_temp.at(-12));
    PERFORM pg_temp.escrow(fine, s1, 'freelancer', f, 'held', pg_temp.at(-12));
    -- The doors' own window writer, then what a removal does next: the holder is cleared.
    PERFORM projects.fn_fair_exit_open_ticket(late, s1, 0, 'ticket');
    PERFORM projects.fn_fair_exit_open_ticket(fine, s1, 0, 'ticket');
    UPDATE projects.tickets SET current_assignee_id = NULL, claimed_at = NULL, status = 'backlog' WHERE id IN (late, fine);
    PERFORM pg_temp.eq('6a the windows record it', (SELECT string_agg(w.past_due::text, ' ' ORDER BY w.past_due) FROM projects.fair_exit_windows w WHERE w.ticket_id IN (late, fine)), 'false true');
    PERFORM pg_temp.eq('6b one delivered, one dropped', pg_temp.read(f), '0.0000 0.0000 1 0 0.5000');
    UPDATE projects.fair_exit_windows SET dispute_id = gen_random_uuid(), contested_at = now(), status = 'contested' WHERE ticket_id = late;
    PERFORM pg_temp.eq('6c contested', pg_temp.read(f), '0.0000 0.0000 1 0 1.0000');
    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id)
    VALUES (fine, f, 'claim_expired', s1, s1);
    PERFORM pg_temp.eq('6d one claim lapsed', pg_temp.read(f), '0.0000 0.0000 1 0 0.8000');
    PERFORM pg_temp.eq('6e nobody else''s', pg_temp.read(g), '0.0000 0.0000 0 0 0.0000');
    RAISE NOTICE 'PASS 6 a Fair Exit on overdue unsent work counts as dropped, one ended in time or contested does not, and a lapsed claim counts a quarter';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 7. Never delivering is measured
DO $$
DECLARE f uuid := pg_temp.id('f'); s1 uuid := pg_temp.id('s1'); r record;
BEGIN
    PERFORM pg_temp.ticket(f, s1, pg_temp.at(-12), pg_temp.at(-3), 'in_progress') FROM generate_series(1, 4);
    PERFORM pg_temp.read(f);
    PERFORM org.fn_recompute_standing('freelancer', f);
    SELECT (es.components ->> 'on_time') INTO r FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = f;
    PERFORM pg_temp.eq('7a four overdue read the baseline', r::text,
        ROW((SELECT round(35 * org.fn_efficiency_baseline('on_time'), 2))::text)::text);
    PERFORM pg_temp.ticket(f, s1, pg_temp.at(-35), pg_temp.at(-26), 'in_progress');
    PERFORM pg_temp.eq('7b five overdue', pg_temp.read(f), '0.0000 0.4207 0 5 0.0000');
    PERFORM org.fn_recompute_standing('freelancer', f);
    SELECT (es.components ->> 'on_time') INTO r FROM org.entity_standing es WHERE es.subject_type = 'freelancer' AND es.subject_id = f;
    PERFORM pg_temp.eq('7c measured', r::text, '(14.72)');
    RAISE NOTICE 'PASS 7 five overdue tickets and no delivery are the provider''s own figure, not the platform median';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 8. The daily job, and the moves that mark
DO $$
DECLARE f uuid := pg_temp.id('f'); g uuid := pg_temp.id('g'); s1 uuid := pg_temp.id('s1'); t uuid;
BEGIN
    PERFORM pg_temp.ticket(f, s1, pg_temp.at(-12), pg_temp.at(-3), 'in_progress');
    t := pg_temp.ticket(g, s1, pg_temp.at(-12), pg_temp.at(0), 'in_progress');
    PERFORM set_config('probe.t', t::text, true);
    DELETE FROM org.standing_refresh_queue;
    PERFORM org.fn_mark_overdue_standing();
    PERFORM pg_temp.eq('8a the job marks the overdue holder only', (SELECT string_agg(
        CASE q.subject_id WHEN f THEN 'f' WHEN g THEN 'g' END, ' ') FROM org.standing_refresh_queue q WHERE q.subject_id IN (f, g)), 'f');
    DELETE FROM org.standing_refresh_queue;
END $$;
SET LOCAL session_replication_role = origin;
DO $$
DECLARE g uuid := pg_temp.id('g');
BEGIN
    ALTER TABLE projects.tickets DISABLE TRIGGER USER;
    ALTER TABLE projects.tickets ENABLE TRIGGER trg_ticket_mark_standing;
    UPDATE projects.tickets SET due_date = pg_temp.at(5) WHERE id = pg_temp.id('t');
    PERFORM pg_temp.eq('8b a new due date marks', (SELECT count(*)::text FROM org.standing_refresh_queue q WHERE q.subject_id = g), '1');
    UPDATE projects.tickets SET current_stage_id = pg_temp.id('s2') WHERE id = pg_temp.id('t');
    PERFORM pg_temp.eq('8c a new stage marks', (SELECT (count(*) >= 2)::text FROM org.standing_refresh_queue q WHERE q.subject_id = g), 'true');
    UPDATE projects.tickets SET title = 'renamed' WHERE id = pg_temp.id('t');
    PERFORM pg_temp.eq('8d a rename does not', (SELECT count(*)::text FROM org.standing_refresh_queue q WHERE q.subject_id = g), '2');
    RAISE NOTICE 'PASS 8 the daily job marks the holder of overdue work only; a new due date and a new stage mark the holder, a rename does not';
END $$;
-- #endregion

-- #region 9. Platform-only
DO $$
DECLARE v_fn text;
BEGIN
    FOREACH v_fn IN ARRAY ARRAY[
        'org.fn_lateness_credit(integer,integer)', 'org.fn_recency_weight(integer,numeric,numeric)',
        'org.fn_delivery_legs(org.standing_subject,uuid)',
        'org.fn_mark_overdue_standing()', 'projects.fn_ticket_stage_due_on(uuid,uuid)',
        'projects.fn_project_paused_days(uuid,timestamptz,timestamptz)',
        'projects.fn_stage_work_clock(uuid,uuid,timestamptz,timestamptz)', 'projects.fn_ticket_overdue(uuid)'
    ] LOOP
        IF has_function_privilege('authenticated', v_fn, 'EXECUTE') OR has_function_privilege('anon', v_fn, 'EXECUTE') THEN
            RAISE EXCEPTION 'FAIL 9a % is executable by a client', v_fn;
        END IF;
    END LOOP;
    PERFORM pg_temp.eq('9b the job', (SELECT j.schedule || ' ' || j.enabled FROM ops.scheduled_jobs j WHERE j.name = 'org-mark-overdue-standing'), '9 0 * * * true');
    PERFORM pg_temp.eq('9c the dial', (SELECT value #>> '{}' FROM security.platform_params WHERE key = 'standing_lapsed_claim_weight'), '0.25');
    PERFORM pg_temp.eq('9d the recency dials', (SELECT string_agg(value #>> '{}', ' ' ORDER BY key) FROM security.platform_params
        WHERE key IN ('standing_recency_floor', 'standing_recency_half_life_days')), '0.25 180');
    RAISE NOTICE 'PASS 9 the new functions are platform-only, the daily job is scheduled and the lapsed-claim and recency dials are seeded';
END $$;
ROLLBACK TO SAVEPOINT s;
-- #endregion

-- #region 10. Older work counts for less
DO $$
DECLARE f uuid := pg_temp.id('f'); s1 uuid := pg_temp.id('s1'); a uuid; b uuid; x uuid; e uuid;
BEGIN
    PERFORM pg_temp.eq('10a the curve', (
        SELECT string_agg(round(org.fn_recency_weight(v.d, 180, 0.25), 2)::text, ' ' ORDER BY v.n)
          FROM (VALUES (1, 0), (2, 90), (3, 180), (4, 365), (5, 3650), (6, -5), (7, NULL)) v (n, d)),
        '1.00 0.71 0.50 0.25 0.25 1.00 1.00');

    -- A: a seven-day job a week late (0.2743), sent 180 days before B, which was on time.
    a := pg_temp.ticket(f, s1, pg_temp.at(-214), pg_temp.at(-207), 'completed');
    PERFORM pg_temp.send(a, s1, f, pg_temp.at(-200, '09:00'));
    b := pg_temp.ticket(f, s1, pg_temp.at(-30), pg_temp.at(-18), 'completed');
    PERFORM pg_temp.send(b, s1, f, pg_temp.at(-20, '17:00'));
    PERFORM pg_temp.eq('10b half a year older, half the say', pg_temp.read(f), '0.5000 0.7581 2 2 1.0000');

    -- The same two, three hundred days further back: nothing new was delivered, so nothing moves.
    UPDATE projects.tickets SET claimed_at = claimed_at - interval '300 days', due_date = due_date - interval '300 days' WHERE id IN (a, b);
    UPDATE projects.stage_submissions SET sent_at = sent_at - interval '300 days', created_at = created_at - interval '300 days' WHERE ticket_id IN (a, b);
    PERFORM pg_temp.eq('10c a break changes nothing', pg_temp.read(f), '0.5000 0.7581 2 2 1.0000');
    UPDATE projects.tickets SET claimed_at = claimed_at + interval '300 days', due_date = due_date + interval '300 days' WHERE id = b;
    UPDATE projects.stage_submissions SET sent_at = sent_at + interval '300 days', created_at = created_at + interval '300 days' WHERE ticket_id = b;
    PERFORM pg_temp.eq('10d past a year it keeps a quarter', pg_temp.read(f), '0.5000 0.8549 2 2 1.0000');

    -- The other way round: a recent week late outweighs an old on-time job, and the plain share stays 50%.
    UPDATE projects.stage_submissions SET sent_at = pg_temp.at(-507) WHERE ticket_id = a;
    UPDATE projects.tickets SET claimed_at = pg_temp.at(-34), due_date = pg_temp.at(-27) WHERE id = b;
    PERFORM pg_temp.eq('10e recent lateness weighs more', pg_temp.read(f), '0.5000 0.4194 2 2 1.0000');
    DELETE FROM projects.stage_submissions WHERE ticket_id = a;
    DELETE FROM projects.tickets WHERE id = a;

    -- Dropped work and lapsed claims fade on the same clock; after the latest delivery they count in full.
    x := pg_temp.ticket(NULL, s1, pg_temp.at(-220), pg_temp.at(-210), 'backlog');
    e := pg_temp.escrow(x, s1, 'freelancer', f, 'released', pg_temp.at(-220), pg_temp.at(-200));
    INSERT INTO projects.fair_exit_windows (escrow_id, ticket_id, stage_id, exit_kind, chosen_tier, floor_tier, basis, tier, opened_at, ends_at, past_due)
    VALUES (e, x, s1, 'ticket', 0, 0, 'nothing_delivered', 0, pg_temp.at(-200), pg_temp.at(-198), true);
    PERFORM pg_temp.eq('10f dropped half a year before', split_part(pg_temp.read(f), ' ', 5), '0.6667');
    UPDATE projects.fair_exit_windows SET opened_at = pg_temp.at(-5), ends_at = pg_temp.at(-3) WHERE escrow_id = e;
    PERFORM pg_temp.eq('10g dropped since', split_part(pg_temp.read(f), ' ', 5), '0.5000');
    DELETE FROM projects.fair_exit_windows WHERE escrow_id = e;
    DELETE FROM finance.escrows WHERE id = e;
    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, created_at)
    VALUES (x, f, 'claim_expired', s1, s1, pg_temp.at(-200));
    PERFORM pg_temp.eq('10h a claim lapsed half a year before', split_part(pg_temp.read(f), ' ', 5), '0.8889');
    DELETE FROM projects.ticket_history WHERE ticket_id = x;

    -- Overdue work not sent counts in full beside an older delivery made on time.
    UPDATE projects.tickets SET claimed_at = pg_temp.at(-30), due_date = pg_temp.at(-18) WHERE id = b;
    PERFORM pg_temp.ticket(f, s1, pg_temp.at(-12), pg_temp.at(-3), 'in_progress');
    PERFORM pg_temp.eq('10i overdue counts in full', pg_temp.read(f), '0.5000 0.7500 1 2 1.0000');

    -- Off: every delivery the same.
    a := pg_temp.ticket(f, s1, pg_temp.at(-400), pg_temp.at(-391), 'completed');
    PERFORM pg_temp.send(a, s1, f, pg_temp.at(-391));
    UPDATE security.platform_params SET value = '0'::jsonb WHERE key = 'standing_recency_half_life_days';
    PERFORM pg_temp.eq('10j a half-life of 0', pg_temp.read(f), '0.6667 0.8333 2 3 1.0000');
    RAISE NOTICE 'PASS 10 half the say at 180 days before the latest delivery, a quarter from a year, for lateness, dropped work and lapsed claims alike; a break changes nothing; unsent overdue work counts in full';
END $$;
-- #endregion

ROLLBACK;
