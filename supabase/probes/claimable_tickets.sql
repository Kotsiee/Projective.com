-- =============================================================================================
-- Probe: the board's Claim is the door's claim (O·WP6, audit L-06, Decision #338 P5 (e) / Q14 B).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Each claim it tries is rolled
-- back on its own as well. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/claimable_tickets.sql
--
-- THE DEFECT, found by reading on 2026-12-11: the project overview listed "tickets you can claim" from
-- a client-side re-check of the door's rules, and offered work projects.claim_ticket refused.
-- projects.get_claimable_ticket_ids now answers which tickets the viewer may claim, from the predicates
-- claim_ticket uses (the live seat, Ready, the routing, and whether they are late on the stage, which
-- both read through projects.fn_has_overdue_on_stage), and the board stamps it on each card as
-- `claimable`.
--
-- The matrix: seat (the viewer's stage · a sibling stage they hold no seat on) × Ready (Ready · New)
-- × lateness (nothing overdue · overdue, unsent work of theirs on this stage · on another stage;
-- Decision #769), then a manual stage pinned to the viewer or not, late or not, and a stage still
-- waiting for its predecessor. The pause itself is overdue_claim_pause.sql's. Every cell asserts the read's answer, that
-- the door takes every claim the read offers and nothing the read withholds. Both keep to Ready, the
-- claim pool PRODUCT_SPEC names (Decision #744): a seated freelancer's claim on a New ticket is
-- refused as not open to claim.
--
-- A clean run prints PASS notices; the first failed check raises `FAIL …`. Fixtures
-- are discovered from the seed (npm run db:reset) or created inside the transaction.
-- =============================================================================================

BEGIN;

-- #region 0. Helpers and fixtures (as postgres)
DO $$
DECLARE
    c record;
BEGIN
    SELECT sa.project_stage_id AS stage, sa.freelancer_profile_id AS freelancer,
           p.id AS project, p.owner_user_id AS owner,
           (SELECT s.id FROM projects.project_stages s
             WHERE s.project_id = p.id AND s.id <> sa.project_stage_id
               AND NOT projects.fn_holds_live_seat(s.id, sa.freelancer_profile_id)
             ORDER BY s.sort_order LIMIT 1) AS sibling
      INTO c
      FROM projects.stage_assignments sa
      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
      JOIN projects.projects p ON p.id = ps.project_id
     WHERE sa.assignee_type = 'freelancer' AND sa.status = 'accepted'
       AND p.format = 'pipeline' AND p.status = 'active' AND sa.freelancer_profile_id <> p.owner_user_id
       AND NOT projects.fn_is_personal_project(p.id)
       -- The person-wide gates the door words on its own (Decisions #190, #196) are met and nothing of
       -- theirs is overdue yet, so every refusal below is the seat's, Ready's, the routing's or a cell's
       -- own late ticket's.
       AND NOT EXISTS (SELECT 1 FROM projects.tickets t
                        WHERE t.current_assignee_id = sa.freelancer_profile_id AND projects.fn_ticket_overdue(t.id))
       AND NOT org.fn_is_minor(sa.freelancer_profile_id)
       AND finance.fn_freelancer_payout_ready(sa.freelancer_profile_id)
       AND EXISTS (SELECT 1 FROM projects.project_stages s
                    WHERE s.project_id = p.id AND s.id <> sa.project_stage_id
                      AND NOT projects.fn_holds_live_seat(s.id, sa.freelancer_profile_id))
     ORDER BY sa.id LIMIT 1;
    IF c.stage IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need a payout-ready adult''s accepted seat on a multi-stage pipeline';
    END IF;
    PERFORM set_config('probe.stage', c.stage::text, true);
    PERFORM set_config('probe.sibling', c.sibling::text, true);
    PERFORM set_config('probe.freelancer', c.freelancer::text, true);
    PERFORM set_config('probe.project', c.project::text, true);
    PERFORM set_config('probe.owner', c.owner::text, true);
    PERFORM set_config('probe.legal', jsonb_build_object(
        'ip-transfer-deed', org.fn_current_legal_version('ip-transfer-deed'))::text, true);

    -- Both stages long open for work and routed by open pull.
    UPDATE projects.project_stages
       SET assignment_mode = 'open_pull', opened_at = now() - interval '60 days'
     WHERE id IN (c.stage, c.sibling);
    RAISE NOTICE 'fixture project=% stage=% sibling=% freelancer=%', c.project, c.stage, c.sibling, c.freelancer;
END $$;

-- One cell: a fresh ticket on the chosen stage, the viewer's own late ticket where the cell asks for one
-- (p_late: 'no', 'here' or 'elsewhere'), then the read and the door asked as the viewer. Returns the ticket.
CREATE FUNCTION pg_temp.cell(
    p_label   text,
    p_seated  boolean,
    p_status  public.ticket_status,
    p_late    text,
    p_mode    text DEFAULT 'open_pull',
    p_pinned  boolean DEFAULT false,
    p_waiting boolean DEFAULT false
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_fl       uuid := current_setting('probe.freelancer')::uuid;
    v_project  uuid := current_setting('probe.project')::uuid;
    v_stage    uuid := (CASE WHEN p_seated THEN current_setting('probe.stage')
                             ELSE current_setting('probe.sibling') END)::uuid;
    v_other    uuid := (CASE WHEN p_seated THEN current_setting('probe.sibling')
                             ELSE current_setting('probe.stage') END)::uuid;
    v_ticket   uuid;
    v_late     uuid;
    v_paused   uuid[];
    v_read     boolean;
    v_passed   boolean;
    v_why      text;
    v_saved    record;
    v_expected boolean := p_seated AND p_status = 'todo' AND NOT p_waiting
                          AND ((p_mode = 'open_pull' AND p_late <> 'here') OR p_pinned);
BEGIN
    UPDATE projects.project_stages
       SET assignment_mode = p_mode::projects.assignment_routing_mode
     WHERE id = v_stage;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, status, pinned_assignee_id)
    VALUES (v_project, v_stage, 'probe: ' || p_label, '{"html":"<p>work</p>"}'::jsonb, p_status,
            CASE WHEN p_pinned THEN v_fl END)
    RETURNING id INTO v_ticket;

    -- Claimed ten days ago, due five days ago, nothing sent. Written with triggers lifted: no ticket is
    -- born in work.
    IF p_late <> 'no' THEN
        v_late := gen_random_uuid();
        PERFORM set_config('session_replication_role', 'replica', true);
        INSERT INTO projects.tickets (id, project_id, current_stage_id, current_assignee_id, slug, title, status,
                                      claimed_at, due_date, created_at)
        VALUES (v_late, v_project, CASE WHEN p_late = 'here' THEN v_stage ELSE v_other END, v_fl,
                'tkt-' || translate(substr(md5(v_late::text), 1, 10), '01', 'ab'), 'probe: late', 'in_progress',
                now() - interval '10 days', now() - interval '5 days', now() - interval '20 days');
        PERFORM set_config('session_replication_role', 'origin', true);
    END IF;
    IF p_waiting THEN
        SELECT s.start_trigger_type, s.start_dependency_stage_id, s.opened_at,
               d.start_trigger_type AS dep_trigger, d.start_dependency_stage_id AS dep_on, d.opened_at AS dep_opened
          INTO v_saved
          FROM projects.project_stages s, projects.project_stages d
         WHERE s.id = v_stage AND d.id = current_setting('probe.sibling')::uuid;
        -- The predecessor itself waits for nothing, so the dependency cannot close a cycle.
        UPDATE projects.project_stages
           SET start_trigger_type = 'on_project_start', start_dependency_stage_id = NULL
         WHERE id = current_setting('probe.sibling')::uuid;
        UPDATE projects.project_stages
           SET start_trigger_type = 'dependent_on_stage',
               start_dependency_stage_id = current_setting('probe.sibling')::uuid,
               opened_at = NULL
         WHERE id = v_stage;
    END IF;

    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', v_fl, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT %L::uuid = ANY (projects.get_claimable_ticket_ids(%L::uuid))', v_ticket, v_project)
       INTO v_read;
    EXECUTE format('SELECT projects.get_my_overdue_stage_ids(%L::uuid)', v_project) INTO v_paused;
    RESET ROLE;

    BEGIN
        SET LOCAL ROLE authenticated;
        EXECUTE format('SELECT projects.claim_ticket(%L::uuid, %L::uuid, %L::jsonb)',
                       v_ticket, v_fl, current_setting('probe.legal'));
        RAISE EXCEPTION 'probe: the claim passed' USING ERRCODE = 'PX001';
    EXCEPTION
        WHEN SQLSTATE 'PX001' THEN v_passed := true;
        WHEN OTHERS THEN v_passed := false; v_why := SQLSTATE || ' ' || SQLERRM;
    END;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);

    IF v_late IS NOT NULL THEN
        PERFORM set_config('session_replication_role', 'replica', true);
        DELETE FROM projects.tickets WHERE id = v_late;
        PERFORM set_config('session_replication_role', 'origin', true);
    END IF;
    IF p_waiting THEN
        UPDATE projects.project_stages
           SET start_trigger_type = v_saved.start_trigger_type,
               start_dependency_stage_id = v_saved.start_dependency_stage_id, opened_at = v_saved.opened_at
         WHERE id = v_stage;
        UPDATE projects.project_stages
           SET start_trigger_type = v_saved.dep_trigger, start_dependency_stage_id = v_saved.dep_on,
               opened_at = v_saved.dep_opened
         WHERE id = current_setting('probe.sibling')::uuid;
    END IF;

    IF v_read IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION 'FAIL % — the read said %, expected % (door: %)', p_label, v_read, v_expected,
            COALESCE(v_why, 'passes');
    END IF;
    IF v_read AND NOT v_passed THEN
        RAISE EXCEPTION 'FAIL % — the read offered a claim the door refused: %', p_label, v_why;
    END IF;
    IF v_passed AND NOT v_read THEN
        RAISE EXCEPTION 'FAIL % — the door took a claim the read withheld', p_label;
    END IF;
    -- The paused stages name this one exactly when the viewer is late on it.
    IF (v_stage = ANY (v_paused)) IS DISTINCT FROM (p_late = 'here') THEN
        RAISE EXCEPTION 'FAIL % — get_my_overdue_stage_ids said %', p_label, v_paused;
    END IF;
    IF p_seated AND p_status = 'todo' AND p_late = 'here' AND p_mode = 'open_pull'
       AND v_why NOT LIKE '23514 You have overdue work on this stage.%' THEN
        RAISE EXCEPTION 'FAIL % — a claim while late was refused with %', p_label, COALESCE(v_why, 'nothing (it passed)');
    END IF;
    -- New is not open to claim (Decision #744): the seated freelancer hears that, not that they are late.
    IF p_status <> 'todo' AND p_seated AND v_why IS DISTINCT FROM '23514 This ticket is not open to claim.' THEN
        RAISE EXCEPTION 'FAIL % — a claim on a New ticket was refused with %, not as not open to claim',
            p_label, COALESCE(v_why, 'nothing (it passed)');
    END IF;
    RAISE NOTICE 'PASS % — read %, door %', p_label, v_read,
        CASE WHEN v_passed THEN 'passes' ELSE 'refuses (' || v_why || ')' END;
    RETURN v_ticket;
END $$;
-- #endregion

-- #region 1. seat × Ready × lateness
SELECT set_config('probe.open', pg_temp.cell('seated · Ready · nothing late', true, 'todo', 'no')::text, true);
SELECT pg_temp.cell('seated · Ready · late on this stage', true, 'todo', 'here');
SELECT pg_temp.cell('seated · Ready · late on another stage', true, 'todo', 'elsewhere');
SELECT pg_temp.cell('seated · New · nothing late', true, 'backlog', 'no');
SELECT pg_temp.cell('seated · New · late on this stage', true, 'backlog', 'here');
SELECT pg_temp.cell('seated · New · late on another stage', true, 'backlog', 'elsewhere');
SELECT pg_temp.cell('unseated · Ready · nothing late', false, 'todo', 'no');
SELECT pg_temp.cell('unseated · Ready · late on this stage', false, 'todo', 'here');
SELECT pg_temp.cell('unseated · Ready · late on another stage', false, 'todo', 'elsewhere');
SELECT pg_temp.cell('unseated · New · nothing late', false, 'backlog', 'no');
SELECT pg_temp.cell('unseated · New · late on this stage', false, 'backlog', 'here');
SELECT pg_temp.cell('unseated · New · late on another stage', false, 'backlog', 'elsewhere');
-- #endregion

-- #region 2. Routing and the stage's opening
SELECT pg_temp.cell('manual stage · pinned to the viewer', true, 'todo', 'no', 'manual', true);
SELECT pg_temp.cell('manual stage · pinned to the viewer, late on it', true, 'todo', 'here', 'manual', true);
SELECT pg_temp.cell('manual stage · not pinned', true, 'todo', 'no', 'manual', false);
SELECT pg_temp.cell('a stage waiting for its predecessor', true, 'todo', 'no', 'open_pull', false, true);
-- #endregion

-- #region 3. Who may ask, and a read-only transaction
UPDATE projects.project_stages SET assignment_mode = 'open_pull'
 WHERE id = current_setting('probe.stage')::uuid;

DO $$
DECLARE
    v_ids uuid[];
BEGIN
    -- The client holds no seat, so nothing is theirs to claim.
    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', current_setting('probe.owner'), 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT projects.get_claimable_ticket_ids(%L::uuid)', current_setting('probe.project')) INTO v_ids;
    RESET ROLE;
    IF current_setting('probe.open')::uuid = ANY (v_ids) THEN
        RAISE EXCEPTION 'FAIL the client was offered a claim on their own project';
    END IF;
    RAISE NOTICE 'PASS the client is offered no claim';

    -- A signed-in role with no user answers nothing rather than erroring.
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT projects.get_claimable_ticket_ids(%L::uuid)', current_setting('probe.project')) INTO v_ids;
    RESET ROLE;
    IF cardinality(v_ids) <> 0 THEN
        RAISE EXCEPTION 'FAIL a caller with no user was offered % claims', cardinality(v_ids);
    END IF;
    RAISE NOTICE 'PASS a caller with no user is offered nothing';
    PERFORM set_config('request.jwt.claims', '', true);
END $$;

DO $$
BEGIN
    SET LOCAL ROLE anon;
    PERFORM projects.get_claimable_ticket_ids(current_setting('probe.project')::uuid);
    RAISE EXCEPTION 'FAIL anon may call the claimable read';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS anon may not call the claimable read';
END $$;

DO $$
BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM projects.fn_has_overdue_on_stage(current_setting('probe.freelancer')::uuid,
                                             current_setting('probe.stage')::uuid);
    RAISE EXCEPTION 'FAIL authenticated may ask whether anybody is late';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS whether somebody else is late is internal';
END $$;

DO $$
BEGIN
    IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = 'projects.get_claimable_ticket_ids(uuid)'::regprocedure) <> 's' THEN
        RAISE EXCEPTION 'FAIL the claimable read is not STABLE';
    END IF;
    IF position('projects.fn_has_overdue_on_stage(' IN
                (SELECT p.prosrc FROM pg_proc p WHERE p.oid = 'projects.fn_assign_ticket_core(uuid,uuid,boolean)'::regprocedure)) = 0
       OR position('projects.fn_has_overdue_on_stage(' IN
                (SELECT p.prosrc FROM pg_proc p WHERE p.oid = 'projects.get_claimable_ticket_ids(uuid)'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'FAIL the claim and the read no longer share one rule for being late';
    END IF;
    RAISE NOTICE 'PASS the read is STABLE, and the claim and the read share one rule for being late';
END $$;

-- PostgREST runs a STABLE rpc in a read-only transaction: nothing on the read's path may lock or write.
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.freelancer'), 'role', 'authenticated')::text, true) \g /dev/null
SET LOCAL transaction_read_only = on;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    IF NOT current_setting('probe.open')::uuid = ANY (
            projects.get_claimable_ticket_ids(current_setting('probe.project')::uuid)) THEN
        RAISE EXCEPTION 'FAIL the read-only read lost the claimable ticket';
    END IF;
    RAISE NOTICE 'PASS the read answers inside a read-only transaction';
END $$;
RESET ROLE;
-- #endregion

ROLLBACK;
