-- stage_dependency_guard.sql — probe for PM-D7a (Decision #593; audit C1, C2, C5, C6, S11, X13).
--
-- A stage's dependency stays inside its project and never closes a loop, however it is written
-- (`create_project`'s payload, `create_stage`, a direct UPDATE under the stages FOR ALL policy, two
-- setup saves through `apply_write_batch`); "the stage above" is stored as that stage's id (#344 (d),
-- Option A), so `ck_project_stages_dependency_trigger` holds and deleting a stage re-points its
-- dependants; a ticket's route names only live stages of its own project, each once, at distinct
-- integer orders; and the Chain Reaction never carries a ticket onto a stage its assignee cannot take
-- (PM §0.5 #9): no live seat there, or over capacity, and it enters that stage unassigned and claimable.
--
-- Every check is recorded and the probe fails at the end with the whole list, so a red run shows every
-- gap at once. One transaction, ROLLED BACK. Run after `deno task db:reset`:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/stage_dependency_guard.sql
\set ON_ERROR_STOP on
\set QUIET on

BEGIN;

-- The public-copy doors are the service role's since T&S SN4 (#621 (C)): these shims call each for
-- auth.uid(), as the write service does, so the checks below run unchanged.
CREATE FUNCTION pg_temp.create_project(payload jsonb) RETURNS jsonb LANGUAGE plpgsql AS $shim$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out jsonb;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := projects.create_project(auth.uid(), payload);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
END $shim$;
GRANT EXECUTE ON FUNCTION pg_temp.create_project(payload jsonb) TO PUBLIC;

-- @prelude (in-flight definitions are spliced here when probing before a reset)

-- The checks below run as `authenticated`; a pg_temp helper needs its PUBLIC EXECUTE back (#477).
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

-- Run one statement in its own subtransaction; it must be refused 23514 with `p_expect` as its DETAIL
-- or its constraint name. Whatever it did is rolled back either way.
CREATE FUNCTION pg_temp.refused(p_sql text, p_expect text, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    v_detail text;
    v_constraint text;
    v_msg text;
BEGIN
    BEGIN
        EXECUTE p_sql;
        -- Accepted: fail the subtransaction on purpose so nothing it wrote survives, then record it.
        RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'accepted';
    EXCEPTION WHEN SQLSTATE 'P0099' THEN
        PERFORM pg_temp.fail(p_what || ': accepted');
        RETURN;
    WHEN check_violation THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_constraint = CONSTRAINT_NAME,
            v_msg = MESSAGE_TEXT;
        IF p_expect IS NOT NULL AND p_expect IS DISTINCT FROM v_detail
            AND p_expect IS DISTINCT FROM v_constraint THEN
            PERFORM pg_temp.fail(format('%s: refused, but as %s / %s (%s)', p_what, v_detail, v_constraint, v_msg));
            RETURN;
        END IF;
        RAISE NOTICE 'ok  % (refused: %)', p_what, v_msg;
        RETURN;
    WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
        PERFORM pg_temp.fail(format('%s: refused with %s, not 23514 (%s)', p_what, SQLSTATE, v_msg));
        RETURN;
    END;
END $f$;

-- The same statement must be accepted. It is kept (the probe rolls back as a whole).
CREATE FUNCTION pg_temp.accepted(p_sql text, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    v_msg text;
BEGIN
    EXECUTE p_sql;
    RAISE NOTICE 'ok  %', p_what;
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.fail(format('%s: refused with %s (%s)', p_what, SQLSTATE, v_msg));
END $f$;

-- A savepoint's ROLLBACK TO also undoes probe.fails, so a case rolled back fails here first.
CREATE FUNCTION pg_temp.flush() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF current_setting('probe.fails') <> '' THEN
        RAISE EXCEPTION 'ASSERT FAILED:%', current_setting('probe.fails');
    END IF;
END $f$;

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE sql AS $f$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$f$;

-- ── Fixture ──────────────────────────────────────────────────────────────────────────────────────
-- An adult owner with a profile, and a stage of a project that is not theirs.
SELECT p.owner_user_id AS owner
  FROM projects.projects p
 WHERE p.client_business_id IS NULL AND NOT p.is_personal AND NOT org.fn_is_minor(p.owner_user_id)
 ORDER BY p.created_at, p.id
 LIMIT 1 \gset
SELECT s.id AS foreign_stage, s.project_id AS foreign_project
  FROM projects.project_stages s JOIN projects.projects p ON p.id = s.project_id
 WHERE p.owner_user_id <> :'owner' AND s.archived_at IS NULL
 ORDER BY s.id
 LIMIT 1 \gset
SELECT gen_random_uuid() AS s1, gen_random_uuid() AS s2, gen_random_uuid() AS s3, gen_random_uuid() AS s4,
       gen_random_uuid() AS x1, gen_random_uuid() AS c1, gen_random_uuid() AS c2 \gset

-- ── A. create_project: "the stage above" resolves at write, explicit ids land ─────────────────────
SELECT pg_temp.as_user(:'owner');
SET LOCAL ROLE authenticated;
SELECT (pg_temp.create_project(jsonb_build_object(
    'title', 'D7a probe', 'format', 'pipeline',
    'stages', jsonb_build_array(
        jsonb_build_object('id', :'s1', 'name', 'One'),
        jsonb_build_object('id', :'s2', 'name', 'Two', 'start_trigger_type', 'dependent_on_stage'),
        jsonb_build_object('id', :'s3', 'name', 'Three', 'start_trigger_type', 'dependent_on_stage',
                           'start_dependency_stage_id', :'s2'),
        jsonb_build_object('id', :'s4', 'name', 'Four', 'start_trigger_type', 'on_project_start')
    ))) ->> 'id') AS project \gset
RESET ROLE;

SELECT pg_temp.check((SELECT start_trigger_type = 'on_project_start' AND start_dependency_stage_id IS NULL
                        FROM projects.project_stages WHERE id = :'s1'), 'A: the first stage starts with the project');
SELECT pg_temp.check((SELECT start_trigger_type = 'dependent_on_stage' AND start_dependency_stage_id = :'s1'
                        FROM projects.project_stages WHERE id = :'s2'), 'A: a sequential stage left blank waits for the stage above, by id');
SELECT pg_temp.check((SELECT start_trigger_type = 'dependent_on_stage' AND start_dependency_stage_id = :'s2'
                        FROM projects.project_stages WHERE id = :'s3'), 'A: an explicit predecessor is stored');

SET LOCAL ROLE authenticated;
SELECT (pg_temp.create_project(jsonb_build_object(
    'title', 'D7a probe first', 'format', 'pipeline',
    'stages', jsonb_build_array(
        jsonb_build_object('id', :'x1', 'name', 'Only', 'start_trigger_type', 'dependent_on_stage'))
    )) ->> 'id') AS project_first \gset
RESET ROLE;
SELECT pg_temp.check((SELECT start_trigger_type = 'on_project_start' AND start_dependency_stage_id IS NULL
                        FROM projects.project_stages WHERE id = :'x1'),
    'A: a first stage sent as sequential starts with the project (it has nothing above it)');

-- ── B. create_project refuses a loop and another project's stage ─────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.refused(format($s$SELECT pg_temp.create_project(%L::jsonb)$s$, jsonb_build_object(
    'title', 'D7a loop', 'format', 'pipeline',
    'stages', jsonb_build_array(
        jsonb_build_object('id', :'c1', 'name', 'A', 'start_trigger_type', 'dependent_on_stage', 'start_dependency_stage_id', :'c2'),
        jsonb_build_object('id', :'c2', 'name', 'B', 'start_trigger_type', 'dependent_on_stage', 'start_dependency_stage_id', :'c1')))),
    'dependency_cycle', 'B: create_project refuses A -> B -> A');
SELECT pg_temp.refused(format($s$SELECT pg_temp.create_project(%L::jsonb)$s$, jsonb_build_object(
    'title', 'D7a self', 'format', 'pipeline',
    'stages', jsonb_build_array(
        jsonb_build_object('id', :'c1', 'name', 'A', 'start_trigger_type', 'dependent_on_stage', 'start_dependency_stage_id', :'c1')))),
    'dependency_cycle', 'B: create_project refuses a stage that waits for itself');
SELECT pg_temp.refused(format($s$SELECT pg_temp.create_project(%L::jsonb)$s$, jsonb_build_object(
    'title', 'D7a foreign', 'format', 'pipeline',
    'stages', jsonb_build_array(
        jsonb_build_object('id', :'c1', 'name', 'A'),
        jsonb_build_object('id', :'c2', 'name', 'B', 'start_trigger_type', 'dependent_on_stage', 'start_dependency_stage_id', :'foreign_stage')))),
    'dependency_foreign', 'B: create_project refuses another project''s stage as a predecessor');
RESET ROLE;

-- ── C. direct UPDATEs under the stages FOR ALL policy, and two setup saves ───────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.refused(format(
    'UPDATE projects.project_stages SET start_trigger_type = ''dependent_on_stage'', start_dependency_stage_id = %L WHERE id = %L',
    :'s3', :'s1'), 'dependency_cycle', 'C: a direct UPDATE closing One -> Three -> Two -> One is refused');
SELECT pg_temp.refused(format(
    'UPDATE projects.project_stages SET start_trigger_type = ''dependent_on_stage'', start_dependency_stage_id = %L WHERE id = %L',
    :'s4', :'s4'), 'dependency_cycle', 'C: a direct self-loop is refused');
SELECT pg_temp.refused(format(
    'UPDATE projects.project_stages SET start_trigger_type = ''dependent_on_stage'', start_dependency_stage_id = %L WHERE id = %L',
    :'foreign_stage', :'s4'), 'dependency_foreign', 'C: a direct UPDATE naming another project''s stage is refused');
SELECT pg_temp.refused(format(
    'UPDATE projects.project_stages SET start_trigger_type = ''dependent_on_stage'', start_dependency_stage_id = NULL WHERE id = %L',
    :'s4'), 'ck_project_stages_dependency_trigger', 'C: a sequential stage with no predecessor id is refused (C6, Option A)');
-- Two saves, each harmless alone: Four waits for Three, then One waits for Four.
SELECT pg_temp.accepted(format($s$SELECT projects.apply_write_batch(%L::jsonb)$s$, jsonb_build_array(jsonb_build_object(
    'kind', 'update', 'table', 'project_stages', 'id', :'s4', 'field', 'stages',
    'patch', jsonb_build_object('start_trigger_type', 'dependent_on_stage', 'start_dependency_stage_id', :'s3')))),
    'C: save 1 (Four waits for Three) is accepted');
SELECT pg_temp.refused(format($s$SELECT projects.apply_write_batch(%L::jsonb)$s$, jsonb_build_array(jsonb_build_object(
    'kind', 'update', 'table', 'project_stages', 'id', :'s1', 'field', 'stages',
    'patch', jsonb_build_object('start_trigger_type', 'dependent_on_stage', 'start_dependency_stage_id', :'s4')))),
    'dependency_cycle', 'C: save 2 (One waits for Four) closes a loop across saves and is refused');
RESET ROLE;
-- A stage moved to another project cannot take its dependants' edges with it.
SELECT pg_temp.refused(format('UPDATE projects.project_stages SET project_id = %L WHERE id = %L', :'foreign_project', :'s3'),
    'dependency_foreign', 'C: moving a depended-on stage to another project is refused');

-- ── D. create_stage and delete_stage keep the CHECK true ─────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT projects.create_stage(:'project', 'Five', '{}'::jsonb, '', NULL,
    jsonb_build_object('start_trigger_type', 'dependent_on_stage')) AS s5 \gset
SELECT pg_temp.refused(format($s$SELECT projects.create_stage(%L, 'Six', '{}'::jsonb, '', NULL, %L::jsonb)$s$,
    :'project', jsonb_build_object('start_trigger_type', 'dependent_on_stage', 'start_dependency_stage_id', :'foreign_stage')),
    'dependency_foreign', 'D: create_stage refuses another project''s stage');
RESET ROLE;
SELECT pg_temp.check((SELECT s.start_trigger_type = 'dependent_on_stage' AND s.start_dependency_stage_id = (
                          SELECT x.id FROM projects.project_stages x
                           WHERE x.project_id = :'project' AND x.id <> :'s5' AND x.archived_at IS NULL
                           ORDER BY x.sort_order DESC LIMIT 1)
                        FROM projects.project_stages s WHERE s.id = :'s5'),
    'D: create_stage resolves "the stage above" to the last live stage');
-- Deleting Two (pristine): Three, which waited for it, now waits for what Two waited for (One).
SET LOCAL ROLE authenticated;
SELECT pg_temp.accepted(format('SELECT projects.delete_stage(%L, %L)', :'project', :'s2'),
    'D: delete_stage removes a depended-on pristine stage');
RESET ROLE;
SELECT pg_temp.check((SELECT start_trigger_type = 'dependent_on_stage' AND start_dependency_stage_id = :'s1'
                        FROM projects.project_stages WHERE id = :'s3'),
    'D: its dependant inherits its predecessor');
-- Deleting One, the head of the chain: Three now starts with the project.
SET LOCAL ROLE authenticated;
SELECT pg_temp.accepted(format('SELECT projects.delete_stage(%L, %L)', :'project', :'s1'),
    'D: delete_stage removes the chain''s head');
RESET ROLE;
SELECT pg_temp.check((SELECT start_trigger_type = 'on_project_start' AND start_dependency_stage_id IS NULL
                        FROM projects.project_stages WHERE id = :'s3'),
    'D: a dependant left with nothing above starts with the project');

-- ── E. a ticket's route stays in its project ──────────────────────────────────────────────────────
-- Inserted as the table owner: the guard binds every role and every door, not only client statements.
SELECT pg_temp.refused(format($s$INSERT INTO projects.tickets (project_id, title, required_stages)
                                 VALUES (%L, 'route', %L::jsonb)$s$, :'project',
    jsonb_build_array(jsonb_build_object('stage_id', :'s3', 'order', 1), jsonb_build_object('stage_id', :'foreign_stage', 'order', 2))),
    'route_foreign', 'E: a route naming another project''s stage is refused');
SELECT pg_temp.refused(format($s$INSERT INTO projects.tickets (project_id, title, required_stages)
                                 VALUES (%L, 'route', %L::jsonb)$s$, :'project',
    jsonb_build_array(jsonb_build_object('stage_id', :'s3', 'order', 1), jsonb_build_object('stage_id', :'s4', 'order', 1))),
    'route_foreign', 'E: two stages at one order are refused');
SELECT pg_temp.refused(format($s$INSERT INTO projects.tickets (project_id, title, required_stages)
                                 VALUES (%L, 'route', %L::jsonb)$s$, :'project',
    jsonb_build_array(jsonb_build_object('stage_id', :'s3', 'order', 1), jsonb_build_object('stage_id', :'s3', 'order', 2))),
    'route_foreign', 'E: a route visiting one stage twice is refused');
SELECT pg_temp.refused(format($s$INSERT INTO projects.tickets (project_id, title, required_stages)
                                 VALUES (%L, 'route', %L::jsonb)$s$, :'project',
    jsonb_build_array(jsonb_build_object('stage_id', :'s3', 'order', 'first'))),
    'route_foreign', 'E: an order that is not an integer is refused');
SELECT pg_temp.refused(format($s$INSERT INTO projects.tickets (project_id, title, current_stage_id)
                                 VALUES (%L, 'route', %L)$s$, :'project', :'foreign_stage'),
    'route_foreign', 'E: a current stage of another project is refused');
SELECT pg_temp.accepted(format($s$INSERT INTO projects.tickets (id, project_id, title, current_stage_id, required_stages)
                                  VALUES ('00000000-0000-4000-8000-00000000d7a1', %L, 'route', %L, %L::jsonb)$s$, :'project', :'s3',
    jsonb_build_array(jsonb_build_object('stage_id', :'s3', 'order', 1), jsonb_build_object('stage_id', :'s4', 'order', 2))),
    'E: a route of the project''s own live stages is accepted');
-- An archived stage stays on a route that already named it, and enters no route afresh.
UPDATE projects.project_stages SET archived_at = now() WHERE id = :'s4';
SELECT pg_temp.accepted(
    $s$UPDATE projects.tickets SET required_stages = required_stages, title = 'route kept' WHERE id = '00000000-0000-4000-8000-00000000d7a1'$s$,
    'E: a route already naming a since-archived stage can still be written');
SELECT pg_temp.accepted(format($s$UPDATE projects.tickets SET required_stages = %L::jsonb WHERE id = '00000000-0000-4000-8000-00000000d7a1'$s$,
    jsonb_build_array(jsonb_build_object('stage_id', :'s3', 'order', 1), jsonb_build_object('stage_id', :'s5', 'order', 2),
                      jsonb_build_object('stage_id', :'s4', 'order', 3))),
    'E: a rewrite that keeps the archived stage (at a new order) and adds a live one is accepted');
SELECT pg_temp.refused(format($s$INSERT INTO projects.tickets (project_id, title, required_stages)
                                 VALUES (%L, 'route', %L::jsonb)$s$, :'project',
    jsonb_build_array(jsonb_build_object('stage_id', :'s4', 'order', 1))),
    'route_foreign', 'E: an archived stage enters no new route');
SELECT pg_temp.refused(format($s$UPDATE projects.tickets SET current_stage_id = %L WHERE id = '00000000-0000-4000-8000-00000000d7a1'$s$, :'s4'),
    'route_foreign', 'E: a ticket is not moved into an archived stage');
UPDATE projects.project_stages SET archived_at = NULL WHERE id = :'s4';

-- ── F. the Chain Reaction onto a stage the assignee cannot take (PM §0.5 #9) ───────────────────────
-- chain_reaction.sql's fixture: a ticket with a HELD freelancer escrow whose project has another open
-- stage, here one the payee holds NO live seat on; its route is rewritten to [current, next]. The
-- fixture is written with no signed-in user, as a seed would be.
SELECT set_config('request.jwt.claims', '', true) IS NOT NULL AS _probe \gset
SELECT t.id AS f_ticket, t.project_id AS f_project, e.project_stage_id AS f_stage, e.id AS f_escrow,
       t.current_assignee_id AS f_payee, p.owner_user_id AS f_owner,
       (SELECT s.id FROM projects.project_stages s
         WHERE s.project_id = p.id AND s.id <> e.project_stage_id AND s.archived_at IS NULL
           AND s.status IN ('open', 'assigned', 'in_progress')
           AND NOT projects.fn_holds_live_seat(s.id, t.current_assignee_id)
         ORDER BY s.sort_order, s.id LIMIT 1) AS f_next
  FROM finance.escrows e
  JOIN projects.tickets t ON t.id = e.ticket_id
  JOIN projects.projects p ON p.id = t.project_id
 WHERE e.status = 'held' AND e.revision_id IS NULL AND e.payee_type = 'freelancer'
   AND t.current_assignee_id <> p.owner_user_id AND NOT p.is_personal
   AND EXISTS (SELECT 1 FROM projects.project_stages s
                WHERE s.project_id = p.id AND s.id <> e.project_stage_id AND s.archived_at IS NULL
                  AND s.status IN ('open', 'assigned', 'in_progress')
                  AND NOT projects.fn_holds_live_seat(s.id, t.current_assignee_id))
 ORDER BY t.id
 LIMIT 1 \gset
SELECT pg_temp.check(:'f_next' <> '', 'F fixture: a held ticket with an open next stage its payee is not seated on');
UPDATE finance.wallets w SET approval_threshold_cents = NULL
  FROM projects.projects p
 WHERE p.id = :'f_project' AND w.owner_type = 'business' AND w.owner_id = p.client_business_id;
UPDATE security.platform_params SET value = '{"default": 0}'::jsonb WHERE key = 'vault_approval_threshold_cents';
UPDATE projects.tickets
   SET required_stages = jsonb_build_array(
           jsonb_build_object('stage_id', :'f_stage', 'order', 1),
           jsonb_build_object('stage_id', :'f_next', 'order', 2)),
       due_date = NULL
 WHERE id = :'f_ticket';
-- The next stage is held at its own price (Decision #598), so it is priced inside the seeded wallet.
-- Someone may already be seated on it, which locks its price (trg_stage_price_lock), so the fixture
-- lifts triggers for this one statement.
SET LOCAL session_replication_role = replica;
UPDATE projects.project_stages
   SET unit_price_cents = 10000, intensity_locked = false, low_price_cents = NULL, high_price_cents = NULL
 WHERE id = :'f_next';
SET LOCAL session_replication_role = origin;

-- F1. No live seat on the next stage: unassigned, claimable, held as a prepayment, both told.
SAVEPOINT f1;
SELECT pg_temp.as_user(:'f_owner');
SET LOCAL ROLE authenticated;
SELECT projects.force_complete_stage(:'f_ticket') AS f1_next \gset
RESET ROLE;
SELECT pg_temp.check(:'f1_next'::uuid = :'f_next'::uuid, 'F1: returns the next stage');
SELECT pg_temp.check((SELECT status = 'released' FROM finance.escrows WHERE id = :'f_escrow'),
    'F1: the approved stage is still released to its payee');
SELECT pg_temp.check((SELECT current_stage_id = :'f_next' AND current_assignee_id IS NULL AND status = 'todo'
                        FROM projects.tickets WHERE id = :'f_ticket'),
    'F1: the ticket enters the next stage unassigned, in Ready (claimable)');
SELECT pg_temp.check((SELECT count(*) = 1 FROM finance.escrows
                       WHERE ticket_id = :'f_ticket' AND project_stage_id = :'f_next' AND status = 'held'
                         AND payee_id IS NULL),
    'F1: with the Chain Reaction on, the next stage is held as a prepayment for whoever claims it');
SELECT pg_temp.check((SELECT count(*) = 1 FROM projects.ticket_history
                       WHERE ticket_id = :'f_ticket' AND action_type = 'chain_held'
                         AND changes->>'unassigned' = 'no_seat'
                         AND changes->>'previous_assignee_id' = :'f_payee'),
    'F1: one chain history row, naming the reason and the previous assignee');
SELECT pg_temp.check((SELECT count(*) = 1 FROM comms.notifications
                       WHERE user_id = :'f_payee' AND entity_id = :'f_ticket' AND type = 'ticket.chain_unassigned'
                         AND payload->>'reason' = 'no_seat'),
    'F1: the freelancer is told why the next stage is open to others');
SELECT pg_temp.check((SELECT count(*) = 1 FROM comms.notifications
                       WHERE user_id = :'f_owner' AND entity_id = :'f_ticket' AND type = 'ticket.chain_unassigned'),
    'F1: the client is told the next stage needs a freelancer');
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM comms.notifications
                       WHERE user_id = :'f_payee' AND entity_id = :'f_ticket' AND type = 'ticket.awaiting_funding'),
    'F1: no awaiting-funding notice to someone who no longer holds the ticket');
SELECT pg_temp.flush();
ROLLBACK TO f1;

-- F2. Seated, but the next stage's cap has no room for this ticket's W_i: unassigned, for capacity.
SAVEPOINT f2;
INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
VALUES (:'f_next', 'freelancer', :'f_payee', :'f_owner', 'accepted');
UPDATE projects.project_stages SET max_concurrent_intensity = 0.50 WHERE id = :'f_next';
SELECT pg_temp.as_user(:'f_owner');
SET LOCAL ROLE authenticated;
SELECT projects.force_complete_stage(:'f_ticket') AS f2_next \gset
RESET ROLE;
SELECT pg_temp.check((SELECT current_stage_id = :'f_next' AND current_assignee_id IS NULL AND status = 'todo'
                        FROM projects.tickets WHERE id = :'f_ticket'),
    'F2: over the next stage''s cap, the ticket enters it unassigned');
SELECT pg_temp.check((SELECT count(*) = 1 FROM projects.ticket_history
                       WHERE ticket_id = :'f_ticket' AND changes->>'unassigned' = 'capacity'),
    'F2: the history row names capacity');
SELECT pg_temp.check((SELECT count(*) = 1 FROM comms.notifications
                       WHERE user_id = :'f_payee' AND entity_id = :'f_ticket' AND type = 'ticket.chain_unassigned'
                         AND payload->>'reason' = 'capacity'),
    'F2: the freelancer is told it would put them over their cap');
SELECT pg_temp.flush();
ROLLBACK TO f2;

-- F3. Seated, but over the global cap: unassigned, for capacity.
SAVEPOINT f3;
INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
VALUES (:'f_next', 'freelancer', :'f_payee', :'f_owner', 'accepted');
UPDATE org.freelancer_profiles SET max_workload_intensity = 0.50 WHERE user_id = :'f_payee';
SELECT pg_temp.as_user(:'f_owner');
SET LOCAL ROLE authenticated;
SELECT projects.force_complete_stage(:'f_ticket') AS f3_next \gset
RESET ROLE;
SELECT pg_temp.check((SELECT current_assignee_id IS NULL AND status = 'todo' FROM projects.tickets WHERE id = :'f_ticket')
    AND EXISTS (SELECT 1 FROM projects.ticket_history WHERE ticket_id = :'f_ticket' AND changes->>'unassigned' = 'capacity'),
    'F3: over the global cap, the ticket enters the next stage unassigned');
SELECT pg_temp.flush();
ROLLBACK TO f3;

-- F4. Seated with room: the same freelancer carries on (the Chain Reaction as before).
SAVEPOINT f4;
INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
VALUES (:'f_next', 'freelancer', :'f_payee', :'f_owner', 'accepted');
SELECT pg_temp.as_user(:'f_owner');
SET LOCAL ROLE authenticated;
SELECT projects.force_complete_stage(:'f_ticket') AS f4_next \gset
RESET ROLE;
SELECT pg_temp.check((SELECT current_assignee_id = :'f_payee' AND status = 'in_progress' FROM projects.tickets WHERE id = :'f_ticket')
    AND EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = :'f_ticket' AND project_stage_id = :'f_next'
                  AND status = 'held' AND payee_id = :'f_payee'),
    'F4: seated with room, the same freelancer carries on, held for them');
SELECT pg_temp.flush();
ROLLBACK TO f4;

-- F5. Chain Reaction off, no seat: unassigned and waiting unfunded (Draft), nothing held.
SAVEPOINT f5;
UPDATE projects.project_stages SET chain_reaction = false WHERE id = :'f_next';
SELECT pg_temp.as_user(:'f_owner');
SET LOCAL ROLE authenticated;
SELECT projects.force_complete_stage(:'f_ticket') AS f5_next \gset
RESET ROLE;
SELECT pg_temp.check((SELECT current_assignee_id IS NULL AND status = 'todo' AND payment_status = 'unpaid'
                        FROM projects.tickets WHERE id = :'f_ticket')
    AND NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = :'f_ticket' AND status = 'held'),
    'F5: chain off, the ticket waits unassigned and unfunded, nothing held');
SELECT pg_temp.check((SELECT count(*) = 1 FROM projects.ticket_history
                       WHERE ticket_id = :'f_ticket' AND action_type = 'chain_off' AND changes->>'unassigned' = 'no_seat'),
    'F5: one chain_off history row naming the reason');
SELECT pg_temp.flush();
ROLLBACK TO f5;

-- F6. A route planted before the guard (written with triggers off) that names another project's stage
-- and an archived one: the chain passes over both to the next live stage of the ticket's own project.
SAVEPOINT f6;
INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, status)
VALUES (:'f_next', 'freelancer', :'f_payee', :'f_owner', 'accepted');
SET LOCAL session_replication_role = replica;
UPDATE projects.tickets
   SET required_stages = jsonb_build_array(
           jsonb_build_object('stage_id', :'f_stage', 'order', 1),
           jsonb_build_object('stage_id', :'foreign_stage', 'order', 2),
           jsonb_build_object('stage_id', :'f_next', 'order', 3))
 WHERE id = :'f_ticket';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.as_user(:'f_owner');
SET LOCAL ROLE authenticated;
SELECT projects.force_complete_stage(:'f_ticket') AS f6_next \gset
RESET ROLE;
SELECT pg_temp.check(:'f6_next'::uuid = :'f_next'::uuid
    AND (SELECT current_stage_id = :'f_next' FROM projects.tickets WHERE id = :'f_ticket'),
    'F6: the chain passes over another project''s stage to the ticket''s own next stage');
SELECT pg_temp.flush();
ROLLBACK TO f6;

-- ── Verdict ──────────────────────────────────────────────────────────────────────────────────────
DO $v$
BEGIN
    IF current_setting('probe.fails') <> '' THEN
        RAISE EXCEPTION 'ASSERT FAILED:%', current_setting('probe.fails');
    END IF;
END $v$;

ROLLBACK;
