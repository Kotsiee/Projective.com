-- stage_dependency_engine.sql — probe for PM-D7b (Decision #338 ruling P3, #608; audit C3, DL D7).
--
-- A stage that waits for another is closed to work until it opens. Stage B waits for stage A with a 2-day
-- delay: a claim on B is refused while A runs; approving A schedules B; the opening sweep opens B once its
-- delay has run, and once only; with B's Chain Reaction on, B's waiting tickets are held at B's own price
-- (the ticket the Chain Reaction carried there starts, its freelancer kept) or marked Needs funding; with
-- it off they stay Draft. A delay of 0 opens B the moment A is approved. A negative delay opens B that many
-- days before A's deadline once A has started (#608 (a)). A predecessor that never completes leaves B
-- waiting, and the client opens it by hand (projects.open_stage, #608 (b)).
--
-- Fixture discovered from the seed: an active project's stage A holding one ticket in work, with a HELD
-- freelancer escrow; stage B is added to that project for the probe. Every check is recorded; a case that
-- rolls back to its savepoint flushes first. One transaction, ROLLED BACK. Run after `deno task db:reset`:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/stage_dependency_engine.sql
\set ON_ERROR_STOP on
\set QUIET on

BEGIN;
-- @prelude (in-flight definitions are spliced here when probing before a reset)

-- The checks run as `authenticated`; a pg_temp helper needs its PUBLIC EXECUTE back (#477).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
SELECT set_config('probe.fails', '', false) IS NOT NULL AS _probe \gset

CREATE FUNCTION pg_temp.fail(p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM set_config('probe.fails', current_setting('probe.fails') || E'\n  - ' || p_what, false);
    RAISE NOTICE 'FAIL %', p_what;
END $f$;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_ok IS NOT TRUE THEN PERFORM pg_temp.fail(p_what); RETURN; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $f$;

-- A savepoint's ROLLBACK TO also undoes probe.fails, so a case rolled back fails here first.
CREATE FUNCTION pg_temp.flush() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF current_setting('probe.fails') <> '' THEN
        RAISE EXCEPTION 'ASSERT FAILED:%', current_setting('probe.fails');
    END IF;
END $f$;

-- Run one statement; it must be refused with p_state (and p_like in its message when given).
CREATE FUNCTION pg_temp.refused(p_sql text, p_state text, p_like text, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    v_msg text;
BEGIN
    BEGIN
        EXECUTE p_sql;
        RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'accepted';
    EXCEPTION WHEN SQLSTATE 'P0099' THEN
        PERFORM pg_temp.fail(p_what || ': accepted');
        RETURN;
    WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
        IF SQLSTATE <> p_state OR (p_like IS NOT NULL AND v_msg NOT LIKE p_like) THEN
            PERFORM pg_temp.fail(format('%s: refused %s (%s), not %s', p_what, SQLSTATE, v_msg, p_state));
            RETURN;
        END IF;
        RAISE NOTICE 'ok  % (refused: %)', p_what, v_msg;
    END;
END $f$;

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE sql AS $f$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$f$;

-- ── Fixture ──────────────────────────────────────────────────────────────────────────────────────
SELECT e.project_stage_id AS stage_a, t.id AS ticket, p.id AS project, t.current_assignee_id AS payee,
       p.owner_user_id AS owner, ps.name AS a_name
  FROM finance.escrows e
  JOIN projects.tickets t ON t.id = e.ticket_id
  JOIN projects.projects p ON p.id = t.project_id
  JOIN projects.project_stages ps ON ps.id = e.project_stage_id
 WHERE e.status = 'held' AND e.revision_id IS NULL AND e.payee_type = 'freelancer'
   AND t.current_assignee_id <> p.owner_user_id AND NOT p.is_personal AND p.status = 'active'
   AND p.source_blueprint_id IS NULL AND ps.archived_at IS NULL
   AND (SELECT count(*) FROM projects.tickets x WHERE x.current_stage_id = e.project_stage_id) = 1
 ORDER BY t.id
 LIMIT 1 \gset
SELECT set_config('request.jwt.claims', '', true) IS NOT NULL AS _probe \gset
UPDATE finance.wallets w SET approval_threshold_cents = NULL
  FROM projects.projects p
 WHERE p.id = :'project' AND w.owner_type = 'business' AND w.owner_id = p.client_business_id;
UPDATE security.platform_params SET value = '{"default": 0}'::jsonb WHERE key = 'vault_approval_threshold_cents';

-- Stage B, added by the owner at its own price, then made to wait for A by 2 days.
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT projects.create_stage(:'project', 'D7b waits', '{}'::jsonb, '', 10000, '{}'::jsonb) AS stage_b \gset
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true) IS NOT NULL AS _probe \gset
UPDATE projects.project_stages
   SET start_trigger_type = 'dependent_on_stage', start_dependency_stage_id = :'stage_a', start_dependency_lag_days = 2
 WHERE id = :'stage_b';
-- The payee is hired on B, so the Chain Reaction keeps them on the ticket there (#593).
INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
VALUES (:'stage_b', 'freelancer', :'payee', :'owner', 'accepted');
-- The ticket in work on A runs on to B; a second, unassigned ticket waits on B from the start.
UPDATE projects.tickets
   SET required_stages = jsonb_build_array(jsonb_build_object('stage_id', :'stage_a', 'order', 1),
                                           jsonb_build_object('stage_id', :'stage_b', 'order', 2)),
       due_date = NULL
 WHERE id = :'ticket';
INSERT INTO projects.tickets (project_id, title, description, current_stage_id, required_stages, status)
VALUES (:'project', 'D7b unassigned', '{"html": "<p>Work waiting on B.</p>"}'::jsonb, :'stage_b',
        jsonb_build_array(jsonb_build_object('stage_id', :'stage_b', 'order', 1)), 'backlog')
RETURNING id AS waiting_ticket \gset

-- ── A. waiting ──────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(NOT projects.fn_stage_is_open(:'stage_b'), 'A: a stage waiting for its predecessor is not open');
SELECT pg_temp.check(projects.fn_stage_is_open(:'stage_a'), 'A: a stage that waits for nothing is open');
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check((SELECT waiting AND waiting_for = :'stage_a' AND opens_at IS NULL AND opened_at IS NULL
                        FROM projects.get_stage_openings(:'project') WHERE stage_id = :'stage_b'),
    'A: the reader says B waits for A, with no opening time yet');
RESET ROLE;
-- A claim on B is refused while A runs, in B's own words. Only a Ready ticket is open to claim
-- (Decision #744), so the waiting ticket is made Ready for this one check; C and D need it New.
SAVEPOINT ready_claim;
UPDATE projects.tickets SET status = 'todo' WHERE id = :'waiting_ticket';
SELECT pg_temp.as_user(:'payee');
SET LOCAL ROLE authenticated;
SELECT pg_temp.refused(format('SELECT projects.claim_ticket(%L, %L)', :'waiting_ticket', :'payee'), '55000',
    'This stage starts when % completes.', 'A: a claim on a waiting stage is refused');
RESET ROLE;
SELECT pg_temp.flush();
ROLLBACK TO ready_claim;
SELECT set_config('request.jwt.claims', '', true) IS NOT NULL AS _probe \gset
SELECT pg_temp.refused(format($s$UPDATE projects.tickets SET current_assignee_id = %L, status = 'in_progress' WHERE id = %L$s$,
                              :'payee', :'waiting_ticket'), '55000', NULL,
    'A: no path into work on a waiting stage, a definer''s write included');
-- A client cannot open it by writing the column.
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.refused(format('UPDATE projects.project_stages SET opened_at = now() WHERE id = %L', :'stage_b'),
    '42501', NULL, 'A: opened_at is not a client''s to write');
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true) IS NOT NULL AS _probe \gset

-- ── B. delay 0: approving A opens B at once and the carried ticket starts ─────────────────────────
SAVEPOINT zero;
UPDATE projects.project_stages SET start_dependency_lag_days = 0 WHERE id = :'stage_b';
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT projects.approve_stage(:'project', :'stage_a') AS b_settle \gset
RESET ROLE;
SELECT pg_temp.check((SELECT opened_at IS NOT NULL FROM projects.project_stages WHERE id = :'stage_b'),
    'B: with a delay of 0, approving A opens B at once');
SELECT pg_temp.check((SELECT current_stage_id = :'stage_b' AND current_assignee_id = :'payee' AND status = 'in_progress'
                        FROM projects.tickets WHERE id = :'ticket'),
    'B: the ticket the Chain Reaction carried there starts, its freelancer kept');
SELECT pg_temp.check((SELECT count(*) = 1 FROM finance.escrows
                       WHERE ticket_id = :'ticket' AND project_stage_id = :'stage_b' AND status = 'held'
                         AND payee_id = :'payee' AND amount_cents = 10000),
    'B: held for its freelancer at B''s own price');
SELECT pg_temp.flush();
ROLLBACK TO zero;

-- ── C. a 2-day delay: approving A schedules B; the sweep opens it once, when due ──────────────────
SAVEPOINT delay;
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT projects.approve_stage(:'project', :'stage_a') AS c_settle \gset
SELECT pg_temp.check((SELECT waiting AND opens_at IS NOT NULL
                             AND opens_at = (SELECT completed_at + interval '2 days' FROM projects.project_stages WHERE id = :'stage_a')
                        FROM projects.get_stage_openings(:'project') WHERE stage_id = :'stage_b'),
    'C: approving A schedules B two days after A completed');
RESET ROLE;
SELECT pg_temp.check((SELECT status = 'paid' FROM projects.project_stages WHERE id = :'stage_a'), 'C: A is approved and paid');
SELECT pg_temp.check((SELECT current_stage_id = :'stage_b' AND current_assignee_id = :'payee' AND status = 'todo'
                        FROM projects.tickets WHERE id = :'ticket')
    AND EXISTS (SELECT 1 FROM projects.ticket_history WHERE ticket_id = :'ticket' AND action_type = 'chain_waiting'),
    'C: the carried ticket arrives and waits on B, its freelancer kept (chain_waiting)');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM finance.escrows
                                  WHERE ticket_id = :'ticket' AND project_stage_id = :'stage_b' AND status = 'held'),
    'C: nothing is held on B while it waits');
SELECT pg_temp.check(projects.fn_open_due_stages(now() + interval '1 day') = 0
    AND (SELECT opened_at IS NULL FROM projects.project_stages WHERE id = :'stage_b'),
    'C: a sweep before the delay has run opens nothing');
SELECT projects.fn_open_due_stages(now() + interval '3 days') AS c_opened \gset
SELECT pg_temp.check(:c_opened >= 1 AND (SELECT opened_at IS NOT NULL FROM projects.project_stages WHERE id = :'stage_b'),
    'C: the sweep opens B once its delay has run');
SELECT pg_temp.check((SELECT status = 'in_progress' FROM projects.tickets WHERE id = :'ticket')
    AND EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = :'ticket' AND project_stage_id = :'stage_b'
                  AND status = 'held' AND payee_id = :'payee' AND amount_cents = 10000),
    'C: with the Chain Reaction on, the carried ticket is held at B''s own price and starts');
SELECT pg_temp.check((SELECT (payment_status = 'escrow_funded' AND status = 'todo'
                              AND EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = t.id AND e.status = 'held'
                                            AND e.payee_id IS NULL AND e.amount_cents = 10000))
                             OR payment_status = 'needs_funding'
                        FROM projects.tickets t WHERE t.id = :'waiting_ticket'),
    'C: the unassigned waiting ticket is held as a prepayment at B''s price, or marked Needs funding');
SELECT pg_temp.check((SELECT count(*) >= 2 FROM comms.notifications
                       WHERE type = 'stage.opened' AND entity_id = :'stage_b' AND user_id IN (:'payee', :'owner')),
    'C: its seat and the client are told it opened');
SELECT count(*) AS c_escrows FROM finance.escrows WHERE project_stage_id = :'stage_b' \gset
SELECT pg_temp.check(projects.fn_open_due_stages(now() + interval '3 days') = 0
    AND (SELECT count(*) FROM finance.escrows WHERE project_stage_id = :'stage_b') = :c_escrows,
    'C: a second sweep opens nothing and holds nothing twice');
SELECT pg_temp.flush();
ROLLBACK TO delay;

-- ── D. Chain Reaction off: opening holds nothing, the tickets wait as Draft ────────────────────────
SAVEPOINT off;
UPDATE projects.project_stages SET chain_reaction = false WHERE id = :'stage_b';
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT projects.approve_stage(:'project', :'stage_a') AS d_settle \gset
RESET ROLE;
SELECT projects.fn_open_due_stages(now() + interval '3 days') AS d_opened \gset
SELECT pg_temp.check((SELECT opened_at IS NOT NULL FROM projects.project_stages WHERE id = :'stage_b')
    AND NOT EXISTS (SELECT 1 FROM finance.escrows WHERE project_stage_id = :'stage_b' AND status = 'held')
    AND (SELECT status = 'backlog' AND payment_status = 'unpaid' FROM projects.tickets WHERE id = :'waiting_ticket'),
    'D: with the Chain Reaction off B opens, nothing is held, and its tickets wait as Draft');
SELECT pg_temp.flush();
ROLLBACK TO off;

-- ── E. a negative delay opens B before A's deadline once A has started (#608 (a)) ──────────────────
SAVEPOINT negative;
UPDATE projects.project_stages SET start_dependency_lag_days = -2 WHERE id = :'stage_b';
UPDATE projects.project_stages
   SET file_duration_mode = 'fixed_deadline', file_due_date = now() + interval '5 days',
       started_at = COALESCE(started_at, now() - interval '1 day')
 WHERE id = :'stage_a';
SELECT pg_temp.check(abs(extract(epoch FROM projects.fn_stage_opens_at(:'stage_b') - (now() + interval '3 days'))) < 1,
    'E: a delay of -2 opens B two days before A''s deadline');
SELECT pg_temp.check(projects.fn_open_due_stages(now() + interval '2 days') = 0,
    'E: not before then');
SELECT projects.fn_open_due_stages(now() + interval '3 days 1 minute') AS e_opened \gset
SELECT pg_temp.check((SELECT opened_at IS NOT NULL FROM projects.project_stages WHERE id = :'stage_b')
    AND (SELECT status <> 'paid' FROM projects.project_stages WHERE id = :'stage_a'),
    'E: the sweep opens B while A is still running');
SELECT pg_temp.flush();
ROLLBACK TO negative;
SAVEPOINT negative_open;
UPDATE projects.project_stages SET start_dependency_lag_days = -2 WHERE id = :'stage_b';
UPDATE projects.project_stages SET file_duration_mode = 'no_due_date' WHERE id = :'stage_a';
SELECT pg_temp.check(projects.fn_stage_opens_at(:'stage_b') IS NULL
    AND projects.fn_open_due_stages(now() + interval '30 days') = 0,
    'E: with no deadline to count back from, a negative delay waits for A''s completion');
SELECT pg_temp.flush();
ROLLBACK TO negative_open;

-- ── F. a predecessor that never completes leaves B waiting; the client opens it by hand (#608 (b)) ─
SAVEPOINT never;
UPDATE projects.project_stages SET status = 'cancelled' WHERE id = :'stage_a';
SELECT pg_temp.check(projects.fn_stage_opens_at(:'stage_b') IS NULL
    AND projects.fn_open_due_stages(now() + interval '60 days') = 0
    AND (SELECT opened_at IS NULL FROM projects.project_stages WHERE id = :'stage_b'),
    'F: a cancelled predecessor leaves B waiting');
SELECT pg_temp.as_user(:'payee');
SET LOCAL ROLE authenticated;
SELECT pg_temp.refused(format('SELECT projects.open_stage(%L, %L)', :'project', :'stage_b'), '42501', NULL,
    'F: only the client opens a stage by hand');
RESET ROLE;
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT projects.open_stage(:'project', :'stage_b') AS f_open \gset
SELECT pg_temp.check((:'f_open'::jsonb ->> 'opened')::boolean, 'F: the client opens it by hand');
SELECT pg_temp.check(NOT ((projects.open_stage(:'project', :'stage_b')) ->> 'opened')::boolean,
    'F: opening an open stage changes nothing');
RESET ROLE;
SELECT pg_temp.check(EXISTS (SELECT 1 FROM comms.notifications
                              WHERE type = 'stage.opened' AND entity_id = :'stage_b' AND user_id = :'payee'
                                AND payload ->> 'reason' = 'by_hand'),
    'F: its seat is told the client opened it');
SELECT pg_temp.flush();
ROLLBACK TO never;

-- ── G. the reader answers only a participant ───────────────────────────────────────────────────────
SELECT p.owner_user_id AS stranger
  FROM projects.projects p
 WHERE p.owner_user_id NOT IN (:'owner', :'payee')
   AND NOT projects.has_project_access(:'project')
 LIMIT 1 \gset
SELECT pg_temp.as_user(:'stranger');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM projects.get_stage_openings(:'project')),
    'G: someone outside the project reads no openings');
RESET ROLE;

-- ── Verdict ──────────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.flush();

ROLLBACK;
