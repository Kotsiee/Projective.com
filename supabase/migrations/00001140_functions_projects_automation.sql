-- ============================================================================
-- 00001140 functions projects automation
-- Consolidated verbatim from: 0007_projects_tables.sql, 0117_ticket_board_and_finance.sql, 0310_ticket_automation_engine.sql, 20260724113000_entitlements_allowances_enforcement.sql
-- ============================================================================

-- #region 4. What the caller may claim
-- projects.get_my_overdue_stage_ids(p_project_id) -> uuid[]: the project's stages where the caller holds
-- overdue, unsent work, and so claims nothing more until it is sent (Decision #769). The board says why
-- beside a ticket it does not offer. Answers about auth.uid() alone; signed out it answers '{}'.
CREATE OR REPLACE FUNCTION projects.get_my_overdue_stage_ids(p_project_id uuid)
RETURNS uuid[] AS $$
BEGIN
    RETURN (
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT t.current_stage_id), '{}'::uuid[])
          FROM projects.tickets t
         WHERE t.project_id = p_project_id
           AND auth.uid() IS NOT NULL
           AND t.current_assignee_id = auth.uid()
           AND t.current_stage_id IS NOT NULL
           AND projects.fn_is_work_locked_status(t.status)
           AND projects.fn_ticket_overdue(t.id)
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '';

-- projects.get_claimable_ticket_ids(p_project_id) -> uuid[]: the tickets on this project the caller may
-- claim now (O·WP6, audit L-06; Decision #338 P5 (e), Q14 option B). The board stamps it on each card as
-- `claimable`, so the Claim it offers and the Overview's tickets to claim are the door's answer, never a
-- client re-check. It asks claim_ticket's own predicates: project access, the routing (an open pull, or
-- a manual stage's pin to the caller, Decision #547), a live seat on the ticket's stage
-- (fn_holds_live_seat), no live dispute (#549) and no Fair Exit window still settling (#594); with
-- fn_assert_ticket_assignable's Ready (`todo`, the claim pool PRODUCT_SPEC §The Claim-and-Commit
-- Protocol names; Decision #744), unclaimed and described, the stage open (#608, the gate trigger's
-- own predicate), and no overdue, unsent work of theirs on the stage (projects.fn_has_overdue_on_stage;
-- a ticket pinned to them is not paused, Decision #769). The person-wide gates the door
-- words itself (age #190, payout readiness #196, the hold #165, the IP Transfer Deed) are not asked, so
-- a claim they refuse is still offered and refused with its own reason. A personal project is its
-- owner's alone. STABLE and lock-free, since PostgREST runs it read-only: the claim asks everything
-- again under its locks. Signed out, or with no access, it answers '{}'. plpgsql, not sql: the dispute
-- and Fair Exit predicates are defined in later files (00001260, 00001150); a sql body is checked when
-- it is created.
CREATE OR REPLACE FUNCTION projects.get_claimable_ticket_ids(p_project_id uuid)
RETURNS uuid[] AS $$
BEGIN
    RETURN (WITH candidates AS MATERIALIZED (
        SELECT t.id, t.current_stage_id,
               COALESCE(t.pinned_assignee_id = auth.uid(), false) AS pinned
          FROM projects.tickets t
          JOIN projects.project_stages s ON s.id = t.current_stage_id
         WHERE t.project_id = p_project_id
           AND auth.uid() IS NOT NULL
           AND projects.has_project_access(p_project_id)
           AND NOT projects.fn_is_personal_project(p_project_id)
           AND t.status = 'todo'::public.ticket_status
           AND t.current_assignee_id IS NULL
           AND t.description IS NOT NULL AND t.description <> '{}'::jsonb
           AND (COALESCE(s.assignment_mode, 'open_pull'::projects.assignment_routing_mode)
                    = 'open_pull'::projects.assignment_routing_mode
                OR (s.assignment_mode = 'manual'::projects.assignment_routing_mode
                    AND t.pinned_assignee_id = auth.uid()))
           -- A personal stage (Decision #779) is the client side's to claim; any other needs a live seat.
           AND CASE WHEN s.is_personal THEN projects.fn_is_client_side(p_project_id, auth.uid())
                    ELSE projects.fn_holds_live_seat(t.current_stage_id, auth.uid()) END
           AND projects.fn_stage_is_open(t.current_stage_id)
           AND NOT finance.fn_ticket_has_live_dispute(t.id)
           AND NOT projects.fn_ticket_has_live_fair_exit_window(t.id)
    ), paused AS (
        SELECT st.id
          FROM (SELECT DISTINCT c.current_stage_id AS id FROM candidates c WHERE NOT c.pinned) st
         WHERE projects.fn_has_overdue_on_stage(auth.uid(), st.id)
    )
    SELECT COALESCE(pg_catalog.array_agg(c.id ORDER BY c.id), '{}'::uuid[])
      FROM candidates c
     WHERE c.pinned OR c.current_stage_id NOT IN (SELECT p.id FROM paused p));
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '';

-- #endregion

-- #region 5. Shared assignment core + reworked self-claim
-- A lock trigger fired and the hold was refused (Decision #165): the ticket becomes Needs funding and
-- the client side is told what to fund. `p_detail` is fn_hold_ticket_escrow's PF402 DETAIL. Only an
-- unfunded ticket moves; one that is held, released or refunded keeps its state. A ticket ENTERING
-- Needs funding on a business project is handed to its auto-funding (finance.fn_auto_fund_on_needs_
-- funding — PRODUCT_SPEC §Escrow, Wallets & Finance #4), and the notice says what that did.
CREATE OR REPLACE FUNCTION projects.fn_mark_needs_funding(p_ticket_id uuid, p_detail jsonb)
RETURNS void AS $$
DECLARE
    v record;
    v_entered boolean := false;
    v_auto text;
BEGIN
    UPDATE projects.tickets t
    SET payment_status = 'needs_funding'::payment_status
    WHERE t.id = p_ticket_id
      AND t.payment_status IN ('unpaid'::payment_status, 'partially_released'::payment_status)
    RETURNING true INTO v_entered;
    IF v_entered THEN
        v_auto := finance.fn_auto_fund_on_needs_funding(p_ticket_id);
    END IF;

    SELECT t.title, t.slug AS ticket_slug, p.id AS project_id, p.slug AS project_slug,
           COALESCE(p.client_user_id, p.owner_user_id) AS owner_user_id
    INTO v
    FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
    WHERE t.id = p_ticket_id;

    PERFORM comms.fn_notify(
        v.owner_user_id, 'escrow.needs_funding', 'Needs funding',
        format('"%s" can''t start until its escrow is held.', v.title) || CASE v_auto
            WHEN 'basketed' THEN ' It''s in the business basket, ready to pay.'
            WHEN 'queued' THEN ' It will be funded from the business wallet as soon as the wallet covers it.'
            ELSE '' END,
        'projects.tickets', p_ticket_id, COALESCE(p_detail, '{}'::jsonb),
        auth.uid(), 'project', v.project_id, NULL,
        '/projects/' || v.project_slug || '/board?tkv=' || v.ticket_slug
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, comms, auth;

-- Can this ticket be given to this person without seating an unpayable payee (Decision #196)? The
-- escrow's payee is the person unless a team holds the ticket's stage (the escrow hold's own rule), and
-- a team was cleared when it was seated, so a member's claim on its stage is not re-checked.
CREATE OR REPLACE FUNCTION projects.fn_ticket_assignee_payout_ready(p_ticket_id uuid, p_assignee_id uuid)
RETURNS boolean AS $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM projects.tickets t
          JOIN projects.stage_assignments sa ON sa.project_stage_id = t.current_stage_id
         WHERE t.id = p_ticket_id
           AND sa.assignee_type = 'team' AND sa.status = 'accepted' AND sa.team_id IS NOT NULL
    ) THEN
        RETURN true;
    END IF;
    RETURN finance.fn_freelancer_payout_ready(p_assignee_id);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, projects, finance, auth;

-- Can this ticket be handed to this person right now? Locks the ticket row and refuses what every
-- route to work refuses: a ticket already held, one not Ready, one with no description
-- (the purchasing gate), and — off a personal project — a minor (Decision #190) or an unpayable payee
-- (Decision #196). The binding claim (fn_assign_ticket_core) and the pin (assign_ticket_manual, which
-- reserves and holds nothing) both ask it, so a client is never told a pin landed that the freelancer
-- could not then accept.
CREATE OR REPLACE FUNCTION projects.fn_assert_ticket_assignable(p_ticket_id uuid, p_assignee_id uuid)
RETURNS void AS $$
DECLARE
    v_t record;
BEGIN
    SELECT t.description, t.current_assignee_id, t.status, t.project_id, t.current_stage_id INTO v_t
      FROM projects.tickets t WHERE t.id = p_ticket_id FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Ticket % not found.', p_ticket_id; END IF;
    IF v_t.current_assignee_id IS NOT NULL THEN RAISE EXCEPTION 'Ticket has already been claimed.'; END IF;
    -- Only Ready work is handed out: Ready is the stage's backlog (PRODUCT_SPEC §The Claim-and-Commit
    -- Protocol; Decision #744). New is not: a removal or a claim that lapsed unfunded returns a
    -- ticket there, and funding it moves it on to Ready. Delivered, settled or cancelled
    -- work is not either, and neither is an unclaimed ticket the client already moved into work.
    IF v_t.status IS DISTINCT FROM 'todo'::public.ticket_status THEN
        RAISE EXCEPTION 'This ticket is not open to claim.' USING ERRCODE = 'check_violation';
    END IF;
    IF v_t.description IS NULL OR v_t.description = '{}'::jsonb THEN
        RAISE EXCEPTION 'A comprehensive description is required before a ticket can be claimed/funded.';
    END IF;
    -- Whoever routes the work, the person given it must be 18 or over (Decision #190) — unless the
    -- ticket is on a personal project, which only its owner ever holds (Decision #192).
    IF NOT projects.fn_is_personal_project(v_t.project_id) THEN
        PERFORM org.fn_assert_adult(p_assignee_id);
        -- ...and payable, unless a team holds the stage (Decision #196) or the stage is personal and pays
        -- nobody (Decision #779).
        IF NOT projects.fn_stage_is_personal(v_t.current_stage_id)
           AND NOT projects.fn_ticket_assignee_payout_ready(p_ticket_id, p_assignee_id) THEN
            PERFORM finance.fn_assert_payout_ready('freelancer', p_assignee_id);
        END IF;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Every path that attaches a freelancer to a ticket funnels through fn_assign_ticket_core: it locks
-- the row and re-validates the claim preconditions (fn_assert_ticket_assignable), refuses
-- somebody whose own work on the stage is overdue and unsent, stamps the claim and holds escrow. A pinned
-- ticket is the client's choice and a routing RPC has already passed over anyone late, so both pass
-- p_pause_for_overdue = false (Decision #769). A claim consumes the ticket's pin (Decision #547): it is the pinned freelancer's acceptance, or the
-- pin no longer applies.
-- No hold, no work (#165): when trg_ticket_escrow_sync refuses the hold (PF402) the assignment is
-- rolled back, the ticket is recorded as Needs funding (fn_mark_needs_funding) and NULL is returned —
-- the claim did not happen, and a pin stays for the next try. A refusal cannot both be recorded and
-- raised in one transaction, so a NULL here is the refusal; on success the held escrow's id is
-- returned.
CREATE OR REPLACE FUNCTION projects.fn_assign_ticket_core(
    p_ticket_id uuid,
    p_assignee_id uuid,
    p_pause_for_overdue boolean DEFAULT true
)
RETURNS uuid AS $$
DECLARE
    v_detail   text;
BEGIN
    PERFORM projects.fn_assert_ticket_assignable(p_ticket_id, p_assignee_id);

    IF p_pause_for_overdue AND projects.fn_has_overdue_on_stage(
        p_assignee_id, (SELECT t.current_stage_id FROM projects.tickets t WHERE t.id = p_ticket_id)
    ) THEN
        RAISE EXCEPTION 'You have overdue work on this stage. Send it before you claim another ticket here.'
            USING ERRCODE = 'check_violation';
    END IF;

    BEGIN
        UPDATE projects.tickets
        SET current_assignee_id = p_assignee_id,
            pinned_assignee_id = NULL,
            claimed_at = now(),
            status = 'claimed'::public.ticket_status,
            updated_at = now()
        WHERE id = p_ticket_id;
    EXCEPTION WHEN SQLSTATE 'PF402' THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
        PERFORM projects.fn_mark_needs_funding(p_ticket_id, NULLIF(v_detail, '')::jsonb);
        RETURN NULL;
    END;

    -- The claim's own trigger made the hold; return it.
    RETURN (SELECT e.id FROM finance.escrows e
             WHERE e.ticket_id = p_ticket_id AND e.status = 'held'
             ORDER BY e.created_at DESC LIMIT 1);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- #endregion

-- #region 6. Assignment routing RPCs (spec §4)

-- Review authority (with `hire` on a business project) sets how a stage distributes work: Open Pull
-- or Manual. Round Robin and Parallel Stream are Planned (Decision #338, ruling P3) and refused with
-- feature_not_supported until they are built. Leaving Manual clears the stage's pins (Decision #547):
-- an open pull lets every seat holder claim, so a pin would only mislead.
CREATE OR REPLACE FUNCTION projects.set_stage_assignment_mode(p_stage_id uuid, p_mode text)
RETURNS void AS $$
DECLARE
    v_project uuid;
BEGIN
    SELECT s.project_id INTO v_project FROM projects.project_stages s WHERE s.id = p_stage_id;
    IF v_project IS NULL THEN RAISE EXCEPTION 'Stage % not found.', p_stage_id; END IF;
    IF NOT projects.can_review_project(v_project) THEN
        RAISE EXCEPTION 'Only the project owner may configure assignment routing.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project, 'hire');
    IF p_mode IN ('round_robin', 'parallel_stream') THEN
        RAISE EXCEPTION '% routing is planned and not available yet; choose open pull or manual.',
            initcap(replace(p_mode, '_', ' '))
            USING ERRCODE = 'feature_not_supported';
    END IF;

    UPDATE projects.project_stages
    SET assignment_mode = p_mode::projects.assignment_routing_mode
    WHERE id = p_stage_id;

    IF p_mode <> 'manual' THEN
        UPDATE projects.tickets SET pinned_assignee_id = NULL
         WHERE current_stage_id = p_stage_id AND pinned_assignee_id IS NOT NULL;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Manual mode (Decision #547, option B): review authority pins an open ticket on a manual stage to a
-- holder of a live seat on that stage — the roster rule the self-claim meets (audit X8 / P0 4), so a
-- pin never names someone never hired there. The pin reserves the ticket and binds nothing: no
-- escrow, no claim clock. The freelancer accepts with their own claim (projects.claim_ticket
-- lets the pinned person through a manual stage's routing check), which asks the IP Transfer Deed
-- and holds the escrow exactly as a self-claim does, or declines (projects.decline_ticket_pin). Pinning an already-pinned ticket moves the pin. They are told (`ticket.assigned`).
-- A personal project has no roster: only its owner works it.
CREATE OR REPLACE FUNCTION projects.assign_ticket_manual(p_ticket_id uuid, p_assignee_id uuid)
RETURNS void AS $$
DECLARE
    v_t       record;
BEGIN
    SELECT t.project_id, t.current_stage_id, t.title, t.slug AS ticket_slug, p.slug AS project_slug, s.assignment_mode
      INTO v_t
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
      LEFT JOIN projects.project_stages s ON s.id = t.current_stage_id
     WHERE t.id = p_ticket_id;
    IF v_t.project_id IS NULL THEN RAISE EXCEPTION 'Ticket % not found.', p_ticket_id; END IF;
    IF NOT projects.can_review_project(v_t.project_id) THEN
        RAISE EXCEPTION 'Only the project owner may pin an assignee.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_t.project_id, 'hire');

    IF v_t.assignment_mode IS DISTINCT FROM 'manual'::projects.assignment_routing_mode THEN
        RAISE EXCEPTION 'Only a ticket on a stage set to manual assignment can be assigned to someone.'
            USING ERRCODE = 'check_violation';
    END IF;
    IF projects.fn_stage_is_personal(v_t.current_stage_id) THEN
        -- A personal stage (Decision #779) is worked by the client side alone.
        IF NOT projects.fn_is_client_side(v_t.project_id, p_assignee_id) THEN
            RAISE EXCEPTION 'The client works on this stage themselves, so only someone on the client''s side can be assigned.'
                USING ERRCODE = 'check_violation';
        END IF;
    ELSIF NOT projects.fn_is_personal_project(v_t.project_id)
        AND NOT projects.fn_holds_live_seat(v_t.current_stage_id, p_assignee_id) THEN
        RAISE EXCEPTION 'That person is not hired on this ticket''s stage, so it cannot be assigned to them.'
            USING ERRCODE = 'check_violation';
    END IF;

    PERFORM projects.fn_assert_ticket_assignable(p_ticket_id, p_assignee_id);

    UPDATE projects.tickets SET pinned_assignee_id = p_assignee_id WHERE id = p_ticket_id;

    PERFORM comms.fn_notify(
        p_assignee_id, 'ticket.assigned', 'A ticket was assigned to you',
        format('The client assigned "%s" to you. Accept or decline it on the board, where it appears once its money is held.', v_t.title),
        'projects.tickets', p_ticket_id, '{}'::jsonb,
        auth.uid(), 'project', v_t.project_id, NULL,
        '/projects/' || v_t.project_slug || '/board?tkv=' || v_t.ticket_slug
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- The pinned freelancer declines a pin (Decision #547). Nothing was held, so nothing moves: the pin
-- clears, the ticket stays where it is for the client to pin again, and the client is told
-- (`ticket.pin_declined`). Only the person pinned may decline.
CREATE OR REPLACE FUNCTION projects.decline_ticket_pin(p_ticket_id uuid)
RETURNS void AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_t     record;
BEGIN
    SELECT t.pinned_assignee_id, t.project_id, t.title, t.slug AS ticket_slug, p.slug AS project_slug,
           COALESCE(p.client_user_id, p.owner_user_id) AS client_person
      INTO v_t
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
     WHERE t.id = p_ticket_id
       FOR UPDATE OF t;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found'; END IF;
    IF v_actor IS NULL OR v_t.pinned_assignee_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'Only the freelancer this ticket is assigned to can decline it.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    UPDATE projects.tickets SET pinned_assignee_id = NULL WHERE id = p_ticket_id;

    IF v_t.client_person IS NOT NULL THEN
        PERFORM comms.fn_notify(
            v_t.client_person, 'ticket.pin_declined', 'An assignment was declined',
            format('"%s" was declined by the freelancer you assigned it to. Assign it to someone else.', v_t.title),
            'projects.tickets', p_ticket_id, '{}'::jsonb,
            v_actor, 'project', v_t.project_id, NULL,
            '/projects/' || v_t.project_slug || '/board?tkv=' || v_t.ticket_slug
        );
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Round-robin: assign the next ready ticket in the stage to the eligible rostered freelancer with
-- the fewest tickets in hand who has no overdue, unsent work on the stage (Decision #769). One ticket
-- per call keeps the routing deterministic and testable. Returns a jsonb result describing what happened.
CREATE OR REPLACE FUNCTION projects.auto_assign_round_robin(p_stage_id uuid)
RETURNS jsonb AS $$
DECLARE
    v_project  uuid;
    v_ticket   uuid;
    v_assignee uuid;
    m          record;
BEGIN
    SELECT project_id INTO v_project FROM projects.project_stages WHERE id = p_stage_id;
    IF v_project IS NULL THEN RAISE EXCEPTION 'Stage % not found.', p_stage_id; END IF;
    IF NOT projects.can_review_project(v_project) THEN
        RAISE EXCEPTION 'Only the project owner may trigger auto-assignment.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project, 'hire');

    SELECT id INTO v_ticket
    FROM projects.tickets
    WHERE current_stage_id = p_stage_id
      AND current_assignee_id IS NULL
      AND status = 'todo'::ticket_status
      AND description IS DISTINCT FROM '{}'::jsonb
    -- Needs-funding tickets last, so one the client hasn't funded doesn't stall the queue behind it.
    ORDER BY (payment_status = 'needs_funding'::payment_status), COALESCE(sort_order, 2147483647), created_at
    LIMIT 1;

    IF v_ticket IS NULL THEN
        RETURN jsonb_build_object('assigned', false, 'reason', 'No ready tickets to assign in this stage.');
    END IF;

    FOR m IN
        SELECT r.profile_id AS uid
        FROM projects.get_project_roster(v_project) r
        JOIN LATERAL (
            SELECT COUNT(*) AS held
            FROM projects.tickets t
            WHERE t.current_assignee_id = r.profile_id
              AND projects.fn_is_work_status(t.status)
        ) load ON true
        ORDER BY load.held ASC, r.profile_id
    LOOP
        IF projects.fn_ticket_assignee_payout_ready(v_ticket, m.uid)
           AND NOT projects.fn_has_overdue_on_stage(m.uid, p_stage_id) THEN
            v_assignee := m.uid;
            EXIT;
        END IF;
    END LOOP;

    IF v_assignee IS NULL THEN
        RETURN jsonb_build_object('assigned', false, 'reason', 'No payout-ready roster member is free of overdue work on this stage.');
    END IF;

    IF projects.fn_assign_ticket_core(v_ticket, v_assignee, false) IS NULL THEN
        RETURN jsonb_build_object('assigned', false, 'ticket_id', v_ticket, 'needs_funding', true,
            'reason', 'The next ticket needs funding before anyone can start it.');
    END IF;
    RETURN jsonb_build_object('assigned', true, 'ticket_id', v_ticket, 'assignee_id', v_assignee);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, security, auth;

-- Parallel-stream (one-offs, spec §4): fan every ready ticket in the stage out across the roster so
-- multiple contributors execute concurrently. Each ticket goes to the member with the fewest
-- tickets in hand who has no overdue, unsent work on the stage; tickets nobody can take are left in the pool. Returns the count assigned.
CREATE OR REPLACE FUNCTION projects.assign_parallel_stream(p_stage_id uuid)
RETURNS integer AS $$
DECLARE
    v_project uuid;
    v_count   integer := 0;
    t         record;
    m         record;
BEGIN
    SELECT project_id INTO v_project FROM projects.project_stages WHERE id = p_stage_id;
    IF v_project IS NULL THEN RAISE EXCEPTION 'Stage % not found.', p_stage_id; END IF;
    IF NOT projects.can_review_project(v_project) THEN
        RAISE EXCEPTION 'Only the project owner may open a parallel stream.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project, 'hire');

    FOR t IN
        SELECT id FROM projects.tickets
        WHERE current_stage_id = p_stage_id
          AND current_assignee_id IS NULL
          AND status = 'todo'::ticket_status
          AND description IS DISTINCT FROM '{}'::jsonb
        ORDER BY COALESCE(sort_order, 2147483647), created_at
    LOOP
        FOR m IN
            SELECT r.profile_id AS uid
            FROM projects.get_project_roster(v_project) r
            JOIN LATERAL (
                SELECT COUNT(*) AS held
                FROM projects.tickets tk
                WHERE tk.current_assignee_id = r.profile_id
                  AND projects.fn_is_work_status(tk.status)
            ) load ON true
            ORDER BY load.held ASC, r.profile_id
        LOOP
            IF projects.fn_ticket_assignee_payout_ready(t.id, m.uid)
               AND NOT projects.fn_has_overdue_on_stage(m.uid, p_stage_id) THEN
                -- A refused hold leaves the ticket in the pool as Needs funding; no other member fixes that.
                IF projects.fn_assign_ticket_core(t.id, m.uid, false) IS NOT NULL THEN
                    v_count := v_count + 1;
                END IF;
                EXIT;
            END IF;
        END LOOP;
    END LOOP;

    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, security, auth;

-- #endregion

-- #region 7. Claim-TTL auto-release sweep ("Ticket Parking", spec §1)
-- A claim still only `claimed` after `claim_ttl_minutes` (default 1440) was parked: it earned nothing,
-- and the ticket goes back to the pool (Decision #516, PM-WP1). Candidates are locked FOR UPDATE SKIP
-- LOCKED, oldest claim first, at most p_limit: a ticket another transaction holds (its assignee is
-- starting it, a claim or a second sweep) is skipped rather than waited on, and Postgres re-checks
-- `status = 'claimed'` on every row it locks, so a ticket started first is never touched (DL S2). The
-- ticket's escrow decides what the release does:
--   • held AT the claim (the claim's own hold, created in the claim's transaction, so created_at =
--     claimed_at): REFUNDED to the payer in full, with every stage prepaid beyond it (Decision #430),
--     and the ticket goes back to New, unpaid. The client is told (`escrow.refunded`).
--   • PREPAID (held before the claim, so created_at < claimed_at; Decision #428): RE-ARMED. It is
--     unbound again (payee NULL) on a fresh prepaid clock from p_now (finance.fn_prepaid_escrow_ttl_hours),
--     its reservations stay reserved, and the ticket goes back to Ready (`todo`), still funded, for the
--     next claim; the prepaid sweep refunds it if nobody claims it. The client is told
--     (`ticket.claim_expired`).
-- The escrow is settled BEFORE the assignee is cleared: clearing it fires fn_ticket_escrow_sync's
-- removal branch, which releases a still-bound held escrow to the departing assignee and leaves an
-- unbound one alone. The lapsed claimant is told (`ticket.claim_expired`) and one `claim_expired`
-- ticket_history row records whose claim lapsed. A ticket whose release fails is rolled back alone,
-- raises a WARNING and writes an ops.log_entries row (`release_failed`); the run goes on. Every
-- argument has a default (the job calls it bare); p_now is injectable for probes. Returns how many
-- tickets it released; a second run returns 0. Job `projects-release-expired-claims` (00005060).
CREATE OR REPLACE FUNCTION projects.fn_release_expired_claims(
    p_now timestamptz DEFAULT now(),
    p_limit integer DEFAULT 200
)
RETURNS integer AS $$
DECLARE
    v_minutes      integer;
    v_count        integer := 0;
    r              record;
    v_t            record;
    v_escrow       record;
    v_prepaid      boolean;
    v_held_before  bigint;
    v_refunded     bigint;
    v_reservations integer;
    v_ttl_hours    integer;
    v_expires      timestamptz;
    v_new_status   ticket_status;
    v_href         text;
    v_state        text;
    v_message      text;
BEGIN
    SELECT (value #>> '{}')::integer INTO v_minutes
    FROM security.platform_params WHERE key = 'claim_ttl_minutes';
    v_minutes := GREATEST(COALESCE(v_minutes, 1440), 1);

    FOR r IN
        SELECT t.id, t.title, t.slug AS ticket_slug, t.current_stage_id AS stage_id,
               p.id AS project_id, p.slug AS project_slug,
               COALESCE(p.client_user_id, p.owner_user_id) AS client_person
          FROM projects.tickets t
          JOIN projects.projects p ON p.id = t.project_id
         WHERE t.status = 'claimed'::ticket_status
           AND t.claimed_at IS NOT NULL
           AND t.claimed_at < p_now - make_interval(mins => v_minutes)
           -- The client side's own claim on a personal stage holds no money to give back (Decision #779).
           AND NOT projects.fn_stage_is_personal(t.current_stage_id)
         ORDER BY t.claimed_at, t.id
         LIMIT GREATEST(COALESCE(p_limit, 200), 1)
           FOR UPDATE OF t SKIP LOCKED
    LOOP
        BEGIN
            v_ttl_hours := NULL;
            v_expires := NULL;
            SELECT t.status, t.current_assignee_id AS claimant, t.claimed_at INTO v_t
              FROM projects.tickets t WHERE t.id = r.id;
            IF v_t.status IS DISTINCT FROM 'claimed'::ticket_status OR v_t.claimed_at IS NULL
               OR v_t.claimed_at >= p_now - make_interval(mins => v_minutes) THEN
                PERFORM ops.fn_log_scheduler_event(
                    'projects-release-expired-claims', 'changed_under_lock', 'warn',
                    format('ticket %s was no longer a lapsed claim under the sweep''s lock; nothing was released', r.id),
                    jsonb_build_object('ticket_id', r.id, 'status', v_t.status)
                );
                CONTINUE;
            END IF;

            SELECT e.id, e.hold_total_cents, e.currency, e.created_at INTO v_escrow
              FROM finance.escrows e
             WHERE e.ticket_id = r.id AND e.status = 'held' AND e.revision_id IS NULL
               AND e.cohort_membership_id IS NULL
             ORDER BY e.created_at, e.id
             LIMIT 1
               FOR UPDATE;
            v_prepaid := v_escrow.id IS NOT NULL AND v_escrow.created_at < v_t.claimed_at;
            v_href := '/projects/' || r.project_slug || '/board?tkv=' || r.ticket_slug;

            IF v_prepaid THEN
                v_ttl_hours := finance.fn_prepaid_escrow_ttl_hours(r.project_id);
                v_expires := p_now + make_interval(hours => v_ttl_hours);
                UPDATE finance.escrows
                   SET payee_type = NULL, payee_id = NULL, expires_at = v_expires
                 WHERE id = v_escrow.id AND status = 'held';
                v_refunded := 0;
                v_reservations := 0;
                v_new_status := 'todo'::ticket_status;
            ELSE
                SELECT COALESCE(SUM(e.hold_total_cents), 0) INTO v_held_before
                  FROM finance.escrows e WHERE e.ticket_id = r.id AND e.status = 'held';
                PERFORM finance.fn_refund_ticket_escrow(r.id);
                SELECT v_held_before - COALESCE(SUM(e.hold_total_cents), 0) INTO v_refunded
                  FROM finance.escrows e WHERE e.ticket_id = r.id AND e.status = 'held';
                v_reservations := finance.fn_refund_ticket_reservations(r.id, NULL, 'claim_ttl_expired');
                v_new_status := 'backlog'::ticket_status;
            END IF;

            -- trg_ticket_claim_before sends a ticket whose assignee leaves to New; a re-armed one is
            -- still funded, so it then goes on to Ready.
            UPDATE projects.tickets
               SET current_assignee_id = NULL,
                   status = 'backlog'::ticket_status,
                   claimed_at = NULL,
                   updated_at = now()
             WHERE id = r.id AND status = 'claimed'::ticket_status;
            IF v_new_status = 'todo'::ticket_status THEN
                UPDATE projects.tickets
                   SET status = 'todo'::ticket_status, updated_at = now()
                 WHERE id = r.id AND status = 'backlog'::ticket_status;
            END IF;

            INSERT INTO projects.ticket_history
                (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
            VALUES (
                r.id, COALESCE(v_t.claimant, r.client_person), 'claim_expired', r.stage_id, r.stage_id,
                'claimed'::ticket_status, v_new_status,
                jsonb_build_object(
                    'claimed_at', v_t.claimed_at, 'ttl_minutes', v_minutes,
                    'escrow_id', v_escrow.id, 'prepaid', v_prepaid,
                    'refunded_cents', v_refunded, 'prepaid_stages_refunded', v_reservations,
                    'currency', v_escrow.currency, 'expires_at', v_expires, 'ttl_hours', v_ttl_hours
                )
            );

            IF v_t.claimant IS NOT NULL THEN
                PERFORM comms.fn_notify(
                    v_t.claimant, 'ticket.claim_expired', 'Your claim expired',
                    format('Work on "%s" didn''t start within %s of your claim, so it is back on the board for another freelancer. Nothing was paid for it.',
                           r.title,
                           CASE WHEN v_minutes % 1440 = 0 THEN (v_minutes / 1440) || CASE WHEN v_minutes = 1440 THEN ' day' ELSE ' days' END
                                WHEN v_minutes % 60 = 0 THEN (v_minutes / 60) || ' hours'
                                ELSE v_minutes || ' minutes' END),
                    'projects.tickets', r.id,
                    jsonb_build_object('reason', 'claim_ttl_expired', 'prepaid', v_prepaid),
                    NULL, 'project', r.project_id, NULL, v_href
                );
            END IF;
            IF r.client_person IS NOT NULL AND r.client_person IS DISTINCT FROM v_t.claimant THEN
                IF v_prepaid THEN
                    PERFORM comms.fn_notify(
                        r.client_person, 'ticket.claim_expired', 'A claim expired — still funded',
                        format('The claim on "%s" expired before work started. It is back in Ready, still funded, for the next freelancer to claim; if nobody claims it within %s, its escrow comes back to your wallet.',
                               r.title,
                               CASE WHEN v_ttl_hours % 24 = 0 THEN (v_ttl_hours / 24) || ' days' ELSE v_ttl_hours || ' hours' END),
                        'projects.tickets', r.id,
                        jsonb_build_object('escrow_id', v_escrow.id, 'amount_minor', v_escrow.hold_total_cents,
                                           'currency', v_escrow.currency, 'expires_at', v_expires,
                                           'reason', 'claim_ttl_expired'),
                        NULL, 'project', r.project_id, NULL, v_href
                    );
                ELSIF v_refunded > 0 THEN
                    PERFORM comms.fn_notify(
                        r.client_person, 'escrow.refunded', 'Escrow returned',
                        format(CASE WHEN v_reservations > 0
                                    THEN 'The claim on "%s" expired before work started, so its escrow and the later stages you prepaid are back in your wallet. The ticket is back in New.'
                                    ELSE 'The claim on "%s" expired before work started, so its escrow is back in your wallet. The ticket is back in New.' END,
                               r.title),
                        'projects.tickets', r.id,
                        jsonb_build_object('escrow_id', v_escrow.id, 'amount_minor', v_refunded,
                                           'currency', v_escrow.currency, 'reason', 'claim_ttl_expired'),
                        NULL, 'project', r.project_id, NULL, v_href
                    );
                END IF;
            END IF;

            v_count := v_count + 1;
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
            PERFORM ops.fn_log_scheduler_event(
                'projects-release-expired-claims', 'release_failed', 'error',
                format('ticket %s could not be released: %s (%s)', r.id, v_message, v_state),
                jsonb_build_object('ticket_id', r.id, 'project_id', r.project_id, 'sqlstate', v_state)
            );
        END;
    END LOOP;

    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, security, org, auth;

-- #endregion

-- #region 7. Enforcement — metered always, blocking only when switched on

-- Proposals: one outbound application spends one allowance unit from the APPLICANT (the team when a
-- team applies, otherwise the user). Anti-spam, not a paywall — the ceiling exists on every tier. While
-- `proposal_allowance_enforced` is on, an application past the week's total or this cycle's proposals is
-- refused by finance.fn_refuse_proposal, which says which limit it was and when it opens (Decision #772).
CREATE OR REPLACE FUNCTION projects.fn_meter_application_allowance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = projects, finance, security, analytics, public
AS $$
DECLARE
    v_subject_type text;
    v_subject_id uuid;
    v_ok boolean;
    v_enforced boolean;
BEGIN
    IF NEW.applicant_type = 'team' THEN
        v_subject_type := 'team';
        v_subject_id := NEW.applicant_profile_id;
    ELSE
        v_subject_type := 'user';
        v_subject_id := NEW.applicant_user_id;
    END IF;

    v_ok := finance.fn_consume_allowance (
        v_subject_type, v_subject_id, 1, 'weekly_proposals', 'proposal',
        'projects.project_applications', NEW.id
    );

    IF NOT v_ok THEN
        PERFORM analytics.fn_emit (
            'entitlement.denied',
            CASE WHEN v_subject_type = 'team' THEN 'team'::analytics.subject_kind ELSE 'user'::analytics.subject_kind END,
            v_subject_id,
            jsonb_build_object('key', 'weekly_proposals', 'attempted', 1), 1, NEW.project_id, 'allowance'
        );

        SELECT COALESCE((value #>> '{}')::boolean, false) INTO v_enforced
        FROM security.platform_params WHERE key = 'proposal_allowance_enforced';

        IF COALESCE(v_enforced, false) THEN
            PERFORM finance.fn_refuse_proposal (v_subject_type, v_subject_id);
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

-- Withdrawing a proposal returns the unit — selectivity should never be punished twice.
CREATE OR REPLACE FUNCTION projects.fn_refund_withdrawn_application()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = projects, finance, public
AS $$
DECLARE
    v_subject_type text;
    v_subject_id uuid;
BEGIN
    IF NEW.status = 'withdrawn'::projects.application_status
        AND OLD.status IS DISTINCT FROM 'withdrawn'::projects.application_status THEN

        IF NEW.applicant_type = 'team' THEN
            v_subject_type := 'team';
            v_subject_id := NEW.applicant_profile_id;
        ELSE
            v_subject_type := 'user';
            v_subject_id := NEW.applicant_user_id;
        END IF;

        PERFORM finance.fn_refund_allowance (
            v_subject_type, v_subject_id, 1, 'weekly_proposals', 'withdrawn',
            'projects.project_applications', NEW.id
        );
    END IF;

    RETURN NULL;
END;
$$;

-- Footprint: going PUBLIC + ACTIVE is what consumes a slot. Drafting stays unlimited and free.
CREATE OR REPLACE FUNCTION projects.fn_check_public_project_footprint()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = projects, finance, security, analytics, public
AS $$
DECLARE
    v_subject_type text;
    v_subject_id uuid;
    v_key finance.entitlement_key;
    v_limit integer;
    v_usage integer;
    v_enforced boolean;
BEGIN
    IF NEW.status <> 'active'::project_status OR NEW.visibility <> 'public'::visibility THEN
        RETURN NEW;
    END IF;

    -- Nested (not short-circuited) so OLD is never referenced on an INSERT.
    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = 'active'::project_status AND OLD.visibility = 'public'::visibility THEN
            RETURN NEW;   -- already counted; not a new slot
        END IF;
    END IF;

    IF NEW.client_business_id IS NOT NULL THEN
        v_subject_type := 'business';
        v_subject_id := NEW.client_business_id;
        v_key := 'business_public_projects';
    ELSE
        v_subject_type := 'user';
        v_subject_id := NEW.owner_user_id;
        v_key := 'active_public_projects';
    END IF;

    v_limit := finance.fn_effective_limit (v_subject_type, v_subject_id, v_key);

    IF v_limit IS NOT NULL THEN
        v_usage := finance.fn_footprint_usage (v_subject_type, v_subject_id, v_key);

        IF v_usage >= v_limit THEN
            PERFORM analytics.fn_emit (
                'entitlement.denied',
                CASE WHEN v_subject_type = 'business' THEN 'business'::analytics.subject_kind ELSE 'user'::analytics.subject_kind END,
                v_subject_id,
                jsonb_build_object('key', v_key, 'effective_limit', v_limit, 'attempted', v_usage + 1),
                v_usage + 1, NEW.id, 'allowance'
            );

            SELECT COALESCE((value #>> '{}')::boolean, false) INTO v_enforced
            FROM security.platform_params WHERE key = 'footprint_caps_enforced';

            IF COALESCE(v_enforced, false) THEN
                RAISE EXCEPTION 'You have % live public projects, the maximum for your plan. Archive or complete one, or upgrade for more.', v_limit
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
