-- =============================================================================================
-- Probe: the board's Claim is the door's claim (O·WP6, audit L-06, Decision #338 P5 (e) / Q14 B).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Each claim it tries is rolled
-- back on its own as well. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/claimable_tickets.sql
--
-- THE DEFECT, found by reading on 2026-12-11: the project overview listed "tickets you can claim"
-- from a client-side re-check of the W_i caps (claimableOf with its own HOLDING set in
-- packages/types/projects/workspace.ts). That set left `reported_hidden` out, so a freelancer whose
-- suspended ticket filled the stage cap was still offered work that projects.claim_ticket refused,
-- and it never asked the global cap at all. projects.get_claimable_ticket_ids now answers which
-- tickets the viewer may claim, from the predicates claim_ticket and check_ticket_capacity use (the
-- live seat, Ready, the routing, and the cap verdict both read through
-- projects.fn_ticket_capacity_verdict), and the board stamps it on each card as `claimable`.
--
-- The matrix: seat (the viewer's stage · a sibling stage they hold no seat on) × Ready (Ready · New)
-- × cap (under · over the stage cap · over the global cap), then a manual stage pinned to the viewer
-- or not, and a stage still waiting for its predecessor. Every cell asserts the read's answer, that
-- the door takes every claim the read offers and nothing the read withholds. Both keep to Ready, the
-- claim pool PRODUCT_SPEC names (Decision #744): a seated freelancer's claim on a New ticket is
-- refused as not open to claim.
--
-- A clean run prints PASS notices; the first failed check raises `FAIL …`. Fixtures
-- are discovered from the seed (deno task db:reset) or created inside the transaction.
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
       AND p.format = 'pipeline' AND sa.freelancer_profile_id <> p.owner_user_id
       AND NOT projects.fn_is_personal_project(p.id)
       -- The person-wide gates the door words on its own (Decisions #190, #196) are met, so every
       -- refusal below is the seat's, Ready's, the routing's or the cap's.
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

    -- Both stages open for work, routed by open pull, with no stage cap until a cell sets one.
    UPDATE projects.project_stages
       SET assignment_mode = 'open_pull', max_concurrent_intensity = NULL,
           opened_at = COALESCE(opened_at, now())
     WHERE id IN (c.stage, c.sibling);
    RAISE NOTICE 'fixture project=% stage=% sibling=% freelancer=%', c.project, c.stage, c.sibling, c.freelancer;
END $$;

-- One cell: a fresh ticket on the chosen stage, the caps set around the viewer's live load, then the
-- read and the door asked as the viewer. Returns the ticket.
CREATE FUNCTION pg_temp.cell(
    p_label   text,
    p_seated  boolean,
    p_status  public.ticket_status,
    p_cap     text,
    p_mode    text DEFAULT 'open_pull',
    p_pinned  boolean DEFAULT false,
    p_waiting boolean DEFAULT false
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_fl       uuid := current_setting('probe.freelancer')::uuid;
    v_project  uuid := current_setting('probe.project')::uuid;
    v_stage    uuid := (CASE WHEN p_seated THEN current_setting('probe.stage')
                             ELSE current_setting('probe.sibling') END)::uuid;
    v_ticket   uuid;
    v_verdict  jsonb;
    v_read     boolean;
    v_passed   boolean;
    v_why      text;
    v_saved    record;
    v_expected boolean := p_seated AND p_status = 'todo' AND p_cap = 'under' AND NOT p_waiting
                          AND (p_mode = 'open_pull' OR p_pinned);
BEGIN
    UPDATE projects.project_stages
       SET assignment_mode = p_mode::projects.assignment_routing_mode, max_concurrent_intensity = NULL
     WHERE id = v_stage;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, status,
                                  workload_intensity, pinned_assignee_id)
    VALUES (v_project, v_stage, 'probe: ' || p_label, '{"html":"<p>work</p>"}'::jsonb, p_status, 0.5,
            CASE WHEN p_pinned THEN v_fl END)
    RETURNING id INTO v_ticket;

    -- The caps sit just above or just below what this ticket would make the viewer's load.
    v_verdict := projects.fn_ticket_capacity_verdict(v_ticket, v_fl);
    UPDATE org.freelancer_profiles
       SET max_workload_intensity = (v_verdict ->> 'global_current')::numeric
                                    + CASE WHEN p_cap = 'global' THEN 0.25 ELSE 5 END
     WHERE user_id = v_fl;
    IF p_cap = 'stage' THEN
        UPDATE projects.project_stages
           SET max_concurrent_intensity = (v_verdict ->> 'stage_current')::numeric + 0.25
         WHERE id = v_stage;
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

    -- The claim's locking check and the read's verdict are one computation.
    IF projects.check_ticket_capacity(v_ticket, v_fl) IS DISTINCT FROM projects.fn_ticket_capacity_verdict(v_ticket, v_fl) THEN
        RAISE EXCEPTION 'FAIL % — check_ticket_capacity and fn_ticket_capacity_verdict disagree', p_label;
    END IF;

    PERFORM set_config('request.jwt.claims',
        json_build_object('sub', v_fl, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE format('SELECT %L::uuid = ANY (projects.get_claimable_ticket_ids(%L::uuid))', v_ticket, v_project)
       INTO v_read;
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
    -- New is not open to claim (Decision #744): the seated freelancer hears that, not a cap.
    IF p_status <> 'todo' AND p_seated AND v_why IS DISTINCT FROM '23514 This ticket is not open to claim.' THEN
        RAISE EXCEPTION 'FAIL % — a claim on a New ticket was refused with %, not as not open to claim',
            p_label, COALESCE(v_why, 'nothing (it passed)');
    END IF;
    RAISE NOTICE 'PASS % — read %, door %', p_label, v_read,
        CASE WHEN v_passed THEN 'passes' ELSE 'refuses (' || v_why || ')' END;
    RETURN v_ticket;
END $$;
-- #endregion

-- #region 1. seat × Ready × cap
SELECT set_config('probe.open', pg_temp.cell('seated · Ready · under the caps', true, 'todo', 'under')::text, true);
SELECT pg_temp.cell('seated · Ready · over the stage cap', true, 'todo', 'stage');
SELECT pg_temp.cell('seated · Ready · over the global cap', true, 'todo', 'global');
SELECT pg_temp.cell('seated · New · under the caps', true, 'backlog', 'under');
SELECT pg_temp.cell('seated · New · over the stage cap', true, 'backlog', 'stage');
SELECT pg_temp.cell('seated · New · over the global cap', true, 'backlog', 'global');
SELECT pg_temp.cell('unseated · Ready · under the caps', false, 'todo', 'under');
SELECT pg_temp.cell('unseated · Ready · over the stage cap', false, 'todo', 'stage');
SELECT pg_temp.cell('unseated · Ready · over the global cap', false, 'todo', 'global');
SELECT pg_temp.cell('unseated · New · under the caps', false, 'backlog', 'under');
SELECT pg_temp.cell('unseated · New · over the stage cap', false, 'backlog', 'stage');
SELECT pg_temp.cell('unseated · New · over the global cap', false, 'backlog', 'global');
-- #endregion

-- #region 2. Routing and the stage's opening
SELECT pg_temp.cell('manual stage · pinned to the viewer', true, 'todo', 'under', 'manual', true);
SELECT pg_temp.cell('manual stage · not pinned', true, 'todo', 'under', 'manual', false);
SELECT pg_temp.cell('a stage waiting for its predecessor', true, 'todo', 'under', 'open_pull', false, true);
-- #endregion

-- #region 3. Who may ask, and a read-only transaction
UPDATE org.freelancer_profiles
   SET max_workload_intensity = (projects.fn_ticket_capacity_verdict(current_setting('probe.open')::uuid,
                                     current_setting('probe.freelancer')::uuid) ->> 'global_current')::numeric + 5
 WHERE user_id = current_setting('probe.freelancer')::uuid;
UPDATE projects.project_stages SET assignment_mode = 'open_pull', max_concurrent_intensity = NULL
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
    PERFORM projects.fn_ticket_capacity_verdict(current_setting('probe.open')::uuid,
                                                current_setting('probe.freelancer')::uuid);
    RAISE EXCEPTION 'FAIL authenticated may call the any-user capacity verdict';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS the any-user capacity verdict is internal';
END $$;

DO $$
BEGIN
    IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = 'projects.get_claimable_ticket_ids(uuid)'::regprocedure) <> 's' THEN
        RAISE EXCEPTION 'FAIL the claimable read is not STABLE';
    END IF;
    IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = 'projects.check_ticket_capacity(uuid,uuid)'::regprocedure) <> 'v' THEN
        RAISE EXCEPTION 'FAIL check_ticket_capacity is no longer VOLATILE';
    END IF;
    IF position('projects.fn_ticket_capacity_verdict(' IN
                (SELECT p.prosrc FROM pg_proc p WHERE p.oid = 'projects.check_ticket_capacity(uuid,uuid)'::regprocedure)) = 0
       OR position('projects.fn_ticket_capacity_verdict(' IN
                (SELECT p.prosrc FROM pg_proc p WHERE p.oid = 'projects.get_claimable_ticket_ids(uuid)'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'FAIL the claim and the read no longer share one capacity verdict';
    END IF;
    RAISE NOTICE 'PASS the read is STABLE, the claim''s check VOLATILE, and both ask one verdict';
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
