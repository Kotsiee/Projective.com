-- ============================================================================
-- 00001110 functions projects ticket guards
-- Consolidated verbatim from: 0007_projects_tables.sql
-- ============================================================================

-- #endregion

-- #region 4. Conditional Due Date Rule Enforcement
-- A ticket may carry a due date in each stage it runs through (`required_stages[].due_at`, Decision
-- #414); when any does, the ticket's own `due_date` IS the latest of them, derived here so no writer
-- can leave the two disagreeing. A `due_at` that is not a calendar date is refused (22007). Either
-- way the date is a due date, and needs the project's deadline bonus terms — judged when a date is
-- set or moves, so an edit that leaves an existing date where it was is never refused for it. A bought
-- One-Off or Task (`source_blueprint_id` set, `format = 'one_off'`) carries its buyer's target date
-- with or without a bonus (Decisions #457, #468 (B); FBP DB13b): there the terms say only whether the
-- buyer added one.
CREATE OR REPLACE FUNCTION projects.fn_enforce_ticket_due_date()
RETURNS TRIGGER AS $$
DECLARE
    v_allow_deadlines boolean;
    v_stage_due date;
BEGIN
    SELECT max((elem->>'due_at')::date) INTO v_stage_due
      FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(NEW.required_stages) = 'array' THEN NEW.required_stages
                    ELSE '[]'::jsonb END) elem
     WHERE NULLIF(elem->>'due_at', '') IS NOT NULL;
    IF v_stage_due IS NOT NULL THEN
        NEW.due_date := v_stage_due::timestamp AT TIME ZONE 'UTC';
    END IF;

    IF NEW.due_date IS NULL
        OR (TG_OP = 'UPDATE' AND NEW.due_date IS NOT DISTINCT FROM OLD.due_date) THEN
        RETURN NEW;
    END IF;

    -- Query the finance configuration on the parent project
    SELECT allow_deadline_bonuses OR (source_blueprint_id IS NOT NULL AND format = 'one_off'::public.project_format)
      INTO v_allow_deadlines
    FROM projects.projects
    WHERE id = NEW.project_id;

    -- If a due date is specified but the project finance settings forbid it, raise an error
    IF v_allow_deadlines IS NULL OR NOT v_allow_deadlines THEN
        RAISE EXCEPTION 'Due dates can only be set if the client has agreed to deadline bonus terms under project finance settings.';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- #endregion

-- #region 4b. Ticket Lifecycle State Machine

-- Keep updated_at fresh so "order by updated_at DESC" (non-backlog stages) stays accurate.
--
-- These ticket triggers pin their own empty search path (Decision #547 (b)): a trigger without one
-- runs on its caller's, so an unqualified type here broke every `search_path = ''` door that writes
-- a ticket.
CREATE OR REPLACE FUNCTION projects.fn_ticket_touch_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- Whether a ticket's payment mirror lets it be funded (again): never funded (`unpaid`), a refused hold
-- (`needs_funding`), refunded (`refunded`: a removal, a deletion's TTL-parity refund, a lost chargeback),
-- or partly paid out with nothing held on its current stage (`partially_released`: a re-pooled ticket
-- after its Fair Exit window settled). Decision #338, ruling P2 (c); PM-WP4b. Only `escrow_funded` (held)
-- and `released` (finished) are not. Every funding door asks this AND that no escrow is held, so the
-- payment history never decides alone. Internal.
CREATE OR REPLACE FUNCTION projects.fn_payment_status_fundable(p_status public.payment_status)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT p_status IN ('unpaid'::public.payment_status, 'needs_funding'::public.payment_status,
                        'refunded'::public.payment_status, 'partially_released'::public.payment_status);
$$;

-- The named ticket-status sets (O·WP5b; Decision #338, ruling P5 (e) = Decision #341 flag (n); audit
-- L-09): the ONE SQL list of each. TypeScript mirrors them (`packages/types/projects/work-status.ts`:
-- WORK_STATUSES, WORK_LOCKED_STATUSES; `board.ts`: HELD_TICKET_STATUSES), and one truth table,
-- supabase/probes/work_status_parity.sql, holds both sides to every status, so a status added to one
-- side only fails it. Each answers NULL for a NULL status, as the inline `IN (…)` lists it replaced did.
-- No SET clause, on purpose: the planner inlines an IMMUTABLE SQL invoker without one, so
-- `WHERE projects.fn_is_held_status(t.status)` is planned as the list itself and keeps any index on
-- `tickets.status`. Every name in them is schema-qualified, and an invoker runs with its caller's rights.
--   • In work: claimed · in_progress · in_review. Entering one from outside them needs a held escrow and
--     a claimant (fn_ticket_escrow_sync, #165, #466); no ticket is inserted into one
--     (fn_ticket_insert_work_gate).
--   • Work-locked: claimed · in_progress, somebody working the ticket right now. The client's move waits
--     for the hand-back (fn_assert_ticket_move, #94), a workload report is filed only then (#290), and
--     entering one needs a description (fn_enforce_ticket_checkout_desc).
--   • Held: in work plus reported_hidden, what a person holds, whose W_i counts against their caps
--     (projects.check_ticket_capacity and every W_i sum in 00001140, DL W7). A suspended ticket keeps
--     its payee and escrow, so it is held, but it is not work: keep the two apart.
CREATE OR REPLACE FUNCTION projects.fn_is_work_status(p_status public.ticket_status)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_status IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status,
                        'in_review'::public.ticket_status);
$$;

CREATE OR REPLACE FUNCTION projects.fn_is_work_locked_status(p_status public.ticket_status)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_status IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status);
$$;

CREATE OR REPLACE FUNCTION projects.fn_is_held_status(p_status public.ticket_status)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_status IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status,
                        'in_review'::public.ticket_status, 'reported_hidden'::public.ticket_status);
$$;

-- Creation with only a title is allowed; a purchase/checkout transition requires a description.
CREATE OR REPLACE FUNCTION projects.fn_enforce_ticket_checkout_desc()
RETURNS TRIGGER AS $$
DECLARE
    v_entering_checkout boolean;
BEGIN
    v_entering_checkout :=
        (NEW.payment_status = 'escrow_funded'::public.payment_status
            AND projects.fn_payment_status_fundable(OLD.payment_status))
        OR (projects.fn_is_work_locked_status(NEW.status)
            AND NOT projects.fn_is_work_locked_status(OLD.status));

    IF v_entering_checkout THEN
        IF (NEW.text_description IS NULL OR btrim(NEW.text_description) = '')
            AND (NEW.description IS NULL OR NEW.description = '{}'::jsonb) THEN
            RAISE EXCEPTION 'A ticket must have a description before it can be purchased or claimed.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- Manual sort_order is only valid in the backlog ("New") stage; other stages auto-order by updated_at.
CREATE OR REPLACE FUNCTION projects.fn_ticket_ordering_guard()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.sort_order IS DISTINCT FROM OLD.sort_order
        AND NEW.status <> 'backlog'::public.ticket_status THEN
        RAISE EXCEPTION 'Manual ticket ordering is only permitted in the backlog (New) stage.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- Who may move a ticket between status columns and stages (Decision #293; Decision #338, rulings P5 (a),
-- (b); Decision #596 (a); PRODUCT_SPEC §Ticket Movement, §Who Moves a Claimed Ticket, §The
-- Claim-and-Commit Protocol). Raises 42501, or returns when the move is allowed.
--   • A ticket nobody has claimed is the client's to arrange: review authority
--     (projects.can_review_project) or a ticket manager the business client delegated
--     (projects.is_ticket_manager) moves it, and nobody else (P5 (a)). A seated freelancer used to move
--     a funded ticket into a stage it was not paid in, which hid it from everyone. Entering work still
--     takes a claim: fn_ticket_escrow_sync's PF402 gate refuses an unclaimed ticket entering claimed,
--     in progress or in review.
--   • A claimed ticket is moved only by its assignee or the client side that manages the project: the
--     owner or client person, or a member of the paying business holding `manage_projects`
--     (projects.fn_business_actor_can, #596 (a)). Another freelancer on the project never moves
--     someone else's work, and a business member with review authority alone answers reviews but does
--     not move claimed work.
-- The rule is status × role only, mirrored by `ticketMoveAllowed` (packages/types/projects/board.ts),
-- whose parity test reads the truth table supabase/probes/ticket_move_matrix.sql asserts here.
--   • Nobody moves it into `claimed`, `cancelled` or `reported_hidden`. The claim enters `claimed`
--     (claim_ticket, the owner's routing), the stage's cancellation enters `cancelled`
--     (cancel_stage_fair_exit) and a workload report enters `reported_hidden`; each settles or keeps
--     the escrow on its own terms. A move into `claimed` restamps claimed_at, and
--     projects.fn_release_expired_claims refunds an expired claim to the client in full, so a client
--     who moved delivered work back there was refunded a day later and the freelancer paid nothing.
--   • The assignee moves it only between the work columns of its stage — To do, In progress, In
--     review (and out of Claimed into them). The New backlog, Done and every other move are the
--     client's.
--   • Review authority's move is locked while the ticket is `claimed` / `in_progress` (#94): the
--     freelancer is mid-delivery, so the client waits for the hand-back to Review.
--   • A ticket suspended by a workload report (`reported_hidden`) is not moved by anybody, the payee
--     or review authority, to another column or stage (DL §3 W6; PM-WP5a): it leaves Hidden when the
--     client answers the report (projects.answer_workload_report raises its W_i), when the report
--     lapses or is dismissed, or when the client settles the ticket through a money door, and each
--     closes the report. A move used to lift the suspension and leave the report open. Checked first,
--     so the payee and review-authority rules below keep their own shape.
-- A claimed ticket changes stage only for the client side that manages the project (#291, #596 (a));
-- projects.fn_ticket_immutability_guard keeps the same stage rule for any write that skips this
-- assertion. An unchanged status and stage, one person on both sides (except out of Hidden), an admin
-- and the platform (no auth.uid()) are not gated. The reporting assignee of a suspended ticket is also answered by the suspension guard
-- (#290). Called by projects.move_ticket (a definer, so RLS never sees its write) and by
-- fn_ticket_immutability_guard for a statement PostgREST runs directly, claimed or not.
CREATE OR REPLACE FUNCTION projects.fn_assert_ticket_move(
    p_project_id  uuid,
    p_assignee_id uuid,
    p_from_status ticket_status,
    p_to_status   ticket_status,
    p_from_stage  uuid,
    p_to_stage    uuid
)
RETURNS void AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_payee boolean;
    v_mover boolean;
BEGIN
    IF v_uid IS NULL
        OR (p_to_status IS NOT DISTINCT FROM p_from_status
            AND p_to_stage IS NOT DISTINCT FROM p_from_stage)
        OR security.is_admin() THEN
        RETURN;
    END IF;

    IF p_assignee_id IS NULL THEN
        IF NOT projects.can_review_project(p_project_id) AND NOT projects.is_ticket_manager(p_project_id) THEN
            RAISE EXCEPTION 'Only the client moves a ticket nobody has claimed yet.'
                USING ERRCODE = '42501';
        END IF;
        IF p_to_status = 'completed'::ticket_status AND p_from_status IS DISTINCT FROM p_to_status
            AND NOT projects.can_review_project(p_project_id) THEN
            RAISE EXCEPTION 'Only the client confirms a ticket Done.' USING ERRCODE = '42501';
        END IF;
        RETURN;
    END IF;

    IF p_from_status = 'reported_hidden'::ticket_status THEN
        RAISE EXCEPTION 'Answer the workload report (raise its W_i) or settle the ticket.'
            USING ERRCODE = '42501';
    END IF;

    v_payee := v_uid = p_assignee_id;
    v_mover := projects.fn_business_actor_can(p_project_id, 'manage_projects'::org.workspace_capability);
    IF v_payee AND v_mover THEN
        RETURN;
    END IF;

    IF NOT v_payee AND NOT v_mover THEN
        RAISE EXCEPTION 'Only the client''s project managers or the freelancer working this ticket may move it.'
            USING ERRCODE = '42501';
    END IF;

    -- A claimed ticket's stage is part of its terms: only the client side that manages the project moves
    -- it (Decision #291, #596 (a)); its hold and its next installment are reckoned against that stage.
    IF p_to_stage IS DISTINCT FROM p_from_stage AND NOT v_mover THEN
        RAISE EXCEPTION 'Only the client''s project managers move a claimed ticket to another stage.'
            USING ERRCODE = '42501';
    END IF;

    IF p_to_status IS DISTINCT FROM p_from_status
        AND p_to_status IN ('claimed'::ticket_status, 'cancelled'::ticket_status,
            'reported_hidden'::ticket_status) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'A ticket enters that state by a claim, its stage''s cancellation or a '
                || 'workload report, never by a move.';
    END IF;

    IF v_payee THEN
        IF p_from_status IN ('todo'::ticket_status, 'claimed'::ticket_status,
                'in_progress'::ticket_status, 'in_review'::ticket_status)
            AND p_to_status IN ('todo'::ticket_status, 'claimed'::ticket_status,
                'in_progress'::ticket_status, 'in_review'::ticket_status) THEN
            RETURN;
        END IF;
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'You move your ticket between To do, In progress and In review; any other '
                || 'move is the client''s.';
    END IF;

    IF projects.fn_is_work_locked_status(p_from_status) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'A freelancer is working this ticket — it can be moved once the work is '
                || 'handed back.';
    END IF;
END;
$$ LANGUAGE plpgsql STABLE SET search_path = public, projects, security, auth;

-- Once claimed, a ticket's terms bind both parties and neither rewrites them alone (Decision #291;
-- PRODUCT_SPEC §Editing & Reordering Restrictions, §Post-Onboarding Immutability). The terms are
-- its title, description, price, stage sequence and W_i: the client may not change what the
-- freelancer agreed to deliver, and the assignee — the payee — may not change what the client
-- agreed to pay for. finance.fn_hold_ticket_escrow prices a hold from unit_price_cents (else the
-- current stage's price) and the Chain Reaction holds the next required stage the moment the
-- client approves one, so a payee who could edit either column chose the figure the client's
-- wallet was next held at. For the same reason only review authority moves a claimed ticket's
-- current_stage_id, on any path: the hold reads that stage's price and the Chain Reaction counts
-- the next installment from it, and move_ticket once admitted anyone with project access — the
-- assignee, or another freelancer on the project. Status moves of a claimed ticket follow
-- projects.fn_assert_ticket_move (Decision #293). One person on both sides (the owner working
-- their own ticket, as on a personal project) has nobody to be held to; an admin and the platform
-- (no auth.uid()) are not gated.
--
-- A ticket is written by its client: an INSERT naming an assignee needs review authority, or the
-- payee could put a ticket of their own pricing into the client's project. payment_status and
-- total_amount_paid are the escrow functions' bookkeeping, and the auto-fund drain holds any
-- ticket marked needs_funding, so a client role's own statement may not move them. INVOKER on
-- purpose: inside a SECURITY DEFINER door `current_user` is its owner, so the escrow functions
-- that keep those columns pass and only a statement PostgREST runs as anon/authenticated is
-- judged.
--
-- A delegated project manager the business client let manage tickets (projects.is_ticket_manager,
-- Decision #294) reaches the table through its own policies, as neither the owner nor the assignee.
-- Such a statement acts for the client and may change only what the client's composer writes
-- (title, description, stages, price, W_i, tasks, priority, due date, accountable member, order). An
-- assignee, a status, the claim and workload-report markers are a hire, a move or a settlement, which
-- go through their own doors; a new ticket starts unclaimed in the backlog. Everything above still
-- binds it: once claimed, the terms are frozen and only review authority moves the stage.
--
-- A workload report turns the W_i rule round for its window (Decision #290): the work is
-- suspended until the client answers, so the reporting assignee may neither resume the ticket nor
-- move the W_i it disputes, and raising W_i becomes the one edit the client may make
-- (projects.fn_adjust_workload_report).
--
-- A claimed ticket's due date is one of its terms (Decision #338, ruling P5 (c); PM-WP6): a ticket
-- dated by its stages already freezes with `required_stages`, and one dated only as a whole freezes its
-- `due_date` here, for both sides. The one way either moves is an agreement:
-- projects.answer_ticket_due_date writes the accepted date while it holds the transaction-local
-- `projects.due_date_agreement` setting naming this ticket, which only a definer door can set, and
-- this guard admits that write alone. The proposal columns are those doors' too: a statement never
-- names, edits or clears one; it lapses only with the ticket leaving work (fn_ticket_claim_before).
CREATE OR REPLACE FUNCTION projects.fn_ticket_immutability_guard()
RETURNS TRIGGER AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_payee boolean;
    v_reviewer boolean;
    v_agreed boolean;
    -- The columns the client's composer writes (ProjectBackendService.commitTicket), plus the stamp
    -- trg_ticket_touch_updated_at keeps; a ticket manager's statement may move these and no others.
    -- `pinned_assignee_id` rides along because a stage move clears it (below); naming one is refused
    -- for every client statement.
    v_composer CONSTANT text[] := ARRAY[
        'title', 'description', 'text_description', 'current_stage_id', 'owner_user_id', 'priority',
        'workload_intensity', 'required_stages', 'tasks', 'due_date', 'unit_price_cents', 'sort_order',
        'updated_at', 'pinned_assignee_id'
    ];
BEGIN
    -- A pin names a live-seat holder on the ticket's stage (Decision #547), so a ticket that leaves
    -- its stage, by any path, leaves unpinned.
    IF TG_OP = 'UPDATE' AND NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id THEN
        NEW.pinned_assignee_id := NULL;
    END IF;

    IF current_user IN ('anon', 'authenticated') THEN
        IF TG_OP = 'INSERT' THEN
            IF NEW.payment_status IS DISTINCT FROM 'unpaid'::payment_status
                OR NEW.total_amount_paid IS DISTINCT FROM 0 THEN
                RAISE EXCEPTION USING
                    ERRCODE = '42501',
                    MESSAGE = 'A new ticket starts unpaid; its payment state is kept by its escrow.';
            END IF;
        ELSIF NEW.payment_status IS DISTINCT FROM OLD.payment_status
            OR NEW.total_amount_paid IS DISTINCT FROM OLD.total_amount_paid THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'A ticket''s payment state is kept by its escrow and cannot be written '
                    || 'directly.';
        END IF;

        -- An archive settles money first (PM-WP4b), so only its doors stamp it (delete_ticket, the stage's
        -- archive, through projects.fn_archive_ticket), and an archived ticket is history: no client
        -- statement edits, moves or restores it.
        IF TG_OP = 'INSERT' AND NEW.archived_at IS NOT NULL THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'A new ticket starts on the board; a ticket is archived by deleting it.';
        ELSIF TG_OP = 'UPDATE' AND OLD.archived_at IS NOT NULL THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'This ticket is archived; its history is kept as it was.';
        ELSIF TG_OP = 'UPDATE' AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'A ticket is archived by deleting it, which settles its escrow first.';
        END IF;

        -- Work is handed to somebody only through the doors that ask for the stage seat, the caps,
        -- the age and payout gates and the routing mode (claim_ticket and the owner's routing RPCs,
        -- all through fn_assign_ticket_core). A direct statement may release work — the owner's
        -- removal clears the assignee — but never name or swap one: a swap would also leave the held
        -- escrow bound to the previous payee.
        IF NEW.current_assignee_id IS NOT NULL
            AND (TG_OP = 'INSERT' OR NEW.current_assignee_id IS DISTINCT FROM OLD.current_assignee_id) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'A ticket is claimed or assigned through the board, not written to '
                    || 'somebody directly.';
        END IF;
        -- The claimant's delivery estimate (Decision #597 (B)): only projects.claim_ticket writes it, at
        -- the claim, and it is fixed until PM-WP6's due-date agreement door. A statement never names or
        -- moves one; it is cleared only with its holder (projects.fn_ticket_claim_before).
        IF NEW.estimated_delivery_at IS DISTINCT FROM (CASE WHEN TG_OP = 'INSERT' THEN NULL
                                                           ELSE OLD.estimated_delivery_at END)
            AND NOT (TG_OP = 'UPDATE' AND NEW.estimated_delivery_at IS NULL
                     AND NEW.current_assignee_id IS DISTINCT FROM OLD.current_assignee_id) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'A ticket''s expected delivery date is its freelancer''s, given when they '
                    || 'claim it; it can''t be written here.';
        END IF;
        -- A due-date proposal is the agreement doors' (PM-WP6): a statement never names, edits or
        -- clears one. It lapses only when the ticket leaves work or changes hands, which
        -- fn_ticket_claim_before has already applied to NEW by now.
        IF (TG_OP = 'INSERT' AND NEW.due_date_proposed_at IS NOT NULL)
            OR (TG_OP = 'UPDATE'
                AND ROW(NEW.due_date_proposed, NEW.due_date_proposed_stage_id, NEW.due_date_proposed_by,
                        NEW.due_date_proposed_at, NEW.due_date_proposed_note)
                    IS DISTINCT FROM ROW(OLD.due_date_proposed, OLD.due_date_proposed_stage_id,
                        OLD.due_date_proposed_by, OLD.due_date_proposed_at, OLD.due_date_proposed_note)
                AND NOT (NEW.due_date_proposed_at IS NULL
                    AND (NEW.status NOT IN ('todo'::ticket_status, 'claimed'::ticket_status,
                                            'in_progress'::ticket_status, 'in_review'::ticket_status)
                        OR NEW.current_assignee_id IS DISTINCT FROM OLD.current_assignee_id))) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'A ticket''s date is changed by proposing one, which the other side accepts '
                    || 'or declines.';
        END IF;
        -- The same for a pin: only projects.assign_ticket_manual names one, after the routing mode,
        -- the live seat and the caps. A statement may clear one, never name or move it.
        IF NEW.pinned_assignee_id IS NOT NULL
            AND (TG_OP = 'INSERT' OR NEW.pinned_assignee_id IS DISTINCT FROM OLD.pinned_assignee_id) THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'A ticket is assigned to a freelancer through the board, not written to '
                    || 'somebody directly.';
        END IF;

        -- Neither the client person (the owner, or a seller-owned service's buyer — Decision #427) nor
        -- the ticket's own assignee: admitted only as a ticket manager.
        IF v_uid IS NOT NULL
            AND NOT EXISTS (
                SELECT 1 FROM projects.projects p
                WHERE p.id = NEW.project_id AND COALESCE(p.client_user_id, p.owner_user_id) = v_uid
            )
            AND (CASE WHEN TG_OP = 'INSERT' THEN NEW.current_assignee_id
                      ELSE OLD.current_assignee_id END) IS DISTINCT FROM v_uid THEN
            IF TG_OP = 'INSERT' THEN
                IF NEW.status IS DISTINCT FROM 'backlog'::ticket_status
                    OR NEW.current_assignee_id IS NOT NULL
                    OR NEW.claimed_at IS NOT NULL
                    OR NEW.hidden_until IS NOT NULL
                    OR NEW.workload_report_id IS NOT NULL THEN
                    RAISE EXCEPTION USING
                        ERRCODE = '42501',
                        MESSAGE = 'A ticket you write for the client starts unclaimed in the '
                            || 'backlog; hiring and moving it go through the board.';
                END IF;
            ELSIF (to_jsonb(NEW) - v_composer) IS DISTINCT FROM (to_jsonb(OLD) - v_composer) THEN
                RAISE EXCEPTION USING
                    ERRCODE = '42501',
                    MESSAGE = 'You may edit a ticket''s content for the client, not its assignee, '
                        || 'status or payment.';
            END IF;
        END IF;
    END IF;

    IF v_uid IS NULL THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE'
        AND OLD.status = 'reported_hidden'::ticket_status
        AND v_uid = OLD.current_assignee_id
        AND (NEW.status IS DISTINCT FROM OLD.status
            OR NEW.workload_intensity IS DISTINCT FROM OLD.workload_intensity) THEN
        RAISE EXCEPTION 'Work on this ticket is suspended until the client answers your workload report.'
            USING ERRCODE = '42501';
    END IF;

    IF security.is_admin() THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.current_assignee_id IS NOT NULL
            AND NOT projects.can_review_project(NEW.project_id) THEN
            RAISE EXCEPTION 'A ticket is written by its client; a freelancer claims it.'
                USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    -- An unclaimed ticket moves on the table by the rule move_ticket applies (Decision #338, ruling P5
    -- (a)): a statement PostgREST runs directly that changes its status or stage asks the same assertion.
    IF OLD.current_assignee_id IS NULL THEN
        IF current_user IN ('anon', 'authenticated') AND NEW.current_assignee_id IS NULL THEN
            PERFORM projects.fn_assert_ticket_move(OLD.project_id, NULL, OLD.status, NEW.status,
                OLD.current_stage_id, NEW.current_stage_id);
        END IF;
        RETURN NEW;
    END IF;
    v_payee := v_uid = OLD.current_assignee_id;
    v_reviewer := projects.can_review_project(OLD.project_id);
    v_agreed := current_user NOT IN ('anon', 'authenticated')
        AND pg_catalog.current_setting('projects.due_date_agreement', true) = OLD.id::text;
    IF v_payee AND v_reviewer THEN
        RETURN NEW;
    END IF;

    -- A live dispute freezes the ticket's work until it settles (Decision #549): no status or stage
    -- change from a client statement while it stands.
    IF current_user IN ('anon', 'authenticated')
        AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id)
        AND finance.fn_ticket_has_live_dispute(OLD.id) THEN
        RAISE EXCEPTION 'This ticket is in a dispute; it moves again once the dispute settles.'
            USING ERRCODE = 'PD409';
    END IF;

    -- A statement PostgREST runs directly moves a claimed ticket by the rule move_ticket applies
    -- (Decision #293). A change of assignee is not a move: the doors that reassign or release work
    -- own it, and fn_ticket_claim_before has already reset such a row's status.
    IF current_user IN ('anon', 'authenticated')
        AND NEW.current_assignee_id IS NOT DISTINCT FROM OLD.current_assignee_id THEN
        PERFORM projects.fn_assert_ticket_move(OLD.project_id, OLD.current_assignee_id,
            OLD.status, NEW.status, OLD.current_stage_id, NEW.current_stage_id);
    END IF;

    -- The client side of a claimed ticket's move is the project's managers (Decision #596 (a)).
    IF NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id
        AND NOT projects.fn_business_actor_can(OLD.project_id, 'manage_projects'::org.workspace_capability) THEN
        RAISE EXCEPTION 'Only the client''s project managers move a claimed ticket to another stage.'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.title IS DISTINCT FROM OLD.title
        OR NEW.description IS DISTINCT FROM OLD.description
        OR NEW.text_description IS DISTINCT FROM OLD.text_description
        OR NEW.unit_price_cents IS DISTINCT FROM OLD.unit_price_cents
        OR (NEW.required_stages IS DISTINCT FROM OLD.required_stages AND NOT v_agreed)
        OR (NEW.due_date IS DISTINCT FROM OLD.due_date AND NOT v_agreed)
        OR (NEW.workload_intensity IS DISTINCT FROM OLD.workload_intensity
            AND NOT (NOT v_payee
                AND OLD.status = 'reported_hidden'::ticket_status
                AND NEW.workload_intensity > OLD.workload_intensity)) THEN
        IF v_payee THEN
            RAISE EXCEPTION USING
                ERRCODE = '42501',
                MESSAGE = 'You claimed this ticket on its client''s terms: its content, price, '
                    || 'stages, dates and workload stay as the client set them; propose a new date to '
                    || 'move one.';
        END IF;
        RAISE EXCEPTION
            'This ticket has been claimed by a freelancer; its content is locked to the client, and its dates move only by agreement.';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, projects, security, auth;

-- Stamp claim time on claim; on freelancer removal, reset to backlog (re-enter the "New" backlog).
CREATE OR REPLACE FUNCTION projects.fn_ticket_claim_before()
RETURNS TRIGGER AS $$
BEGIN
    -- Claim: freelancer attaches themselves (or status flips to 'claimed')
    IF (OLD.current_assignee_id IS NULL AND NEW.current_assignee_id IS NOT NULL)
        OR (OLD.status <> 'claimed'::public.ticket_status AND NEW.status = 'claimed'::public.ticket_status) THEN
        NEW.claimed_at := now();
    END IF;

    -- An estimate is its claimant's (Decision #597 (B)): a new holder starts without one, and
    -- projects.claim_ticket writes theirs after the claim.
    IF NEW.current_assignee_id IS DISTINCT FROM OLD.current_assignee_id THEN
        NEW.estimated_delivery_at := NULL;
    END IF;

    -- Freelancer removed mid-work: send the ticket back to the backlog.
    IF OLD.current_assignee_id IS NOT NULL AND NEW.current_assignee_id IS NULL THEN
        NEW.status := 'backlog'::public.ticket_status;
        NEW.claimed_at := NULL;
    END IF;

    -- A due-date proposal is between a claimed ticket's two sides (PM-WP6): it lapses when the ticket
    -- leaves To do, Claimed, In progress and In review, or changes hands.
    IF OLD.due_date_proposed_at IS NOT NULL
        AND (NEW.status NOT IN ('todo'::public.ticket_status, 'claimed'::public.ticket_status,
                                'in_progress'::public.ticket_status, 'in_review'::public.ticket_status)
            OR NEW.current_assignee_id IS DISTINCT FROM OLD.current_assignee_id) THEN
        NEW.due_date_proposed := NULL;
        NEW.due_date_proposed_stage_id := NULL;
        NEW.due_date_proposed_by := NULL;
        NEW.due_date_proposed_at := NULL;
        NEW.due_date_proposed_note := NULL;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

-- Escrow money movement (funds delegated to finance.* SECURITY DEFINER helpers in 0009), and the
-- work-start gate: no hold, no work (Decision #165). On the trigger rather than in each RPC so every
-- path into work — claim_ticket, the owner's routing RPCs, move_ticket and a direct row write under
-- RLS — meets the same refusal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_escrow_sync()
RETURNS TRIGGER AS $$
BEGIN
    -- A personal project carries no money, so its work moves without a hold (Decision #192).
    IF projects.fn_is_personal_project(NEW.project_id) THEN
        RETURN NULL;
    END IF;

    -- Claim -> move ticket funds into the escrow pool (held). Refuses (PF402) when the hold can't be
    -- made, which aborts the claim. Without an assignee there is no payee; the gate below refuses.
    IF ((OLD.current_assignee_id IS NULL AND NEW.current_assignee_id IS NOT NULL)
        OR (OLD.status <> 'claimed'::ticket_status AND NEW.status = 'claimed'::ticket_status))
        AND NEW.current_assignee_id IS NOT NULL THEN
        -- A prepaid escrow (Decision #197) only needs its payee named; otherwise the hold is made now.
        IF finance.fn_bind_ticket_escrow(NEW.id) IS NULL THEN
            PERFORM finance.fn_hold_ticket_escrow(NEW.id);
        END IF;
    END IF;

    -- Entering work from outside it needs a held escrow. Moves between work states (in_review back to
    -- in_progress on a revision) are not an entry, and keep whatever is held.
    IF projects.fn_is_work_status(NEW.status)
        AND NOT projects.fn_is_work_status(OLD.status)
        AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = NEW.id AND e.status = 'held') THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PF402',
            MESSAGE = 'Needs funding — work can''t start on this ticket until its escrow is held.',
            DETAIL = jsonb_build_object('state', 'needs_funding', 'reason', 'not_held')::text;
    END IF;

    -- ...and it needs somebody to do the work (Decision #466). A funded ticket nobody holds is prepaid,
    -- with no payee, and an escrow nobody claimed earned nothing, so it can't be moved into work: the
    -- claim (claim_ticket, or an assignment) is the way in, and it binds the payee. Same entry rule and
    -- code as the funding gate above; the sentence is the board's (UNCLAIMED_WORK_MESSAGE).
    IF projects.fn_is_work_status(NEW.status)
        AND NOT projects.fn_is_work_status(OLD.status)
        AND NEW.current_assignee_id IS NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PF402',
            MESSAGE = 'A freelancer starts this ticket by claiming it.',
            DETAIL = jsonb_build_object('state', 'awaiting_claim', 'reason', 'unclaimed')::text;
    END IF;

    -- Stage-completion approval -> release payout to the payee. Money a Fair Exit window owns (PM-WP4a,
    -- Decision #594) is paid out by its window or its dispute, never by a status write, so neither branch
    -- below touches a ticket with a live window.
    IF OLD.status <> 'completed'::ticket_status AND NEW.status = 'completed'::ticket_status
       AND NOT projects.fn_ticket_has_live_fair_exit_window(NEW.id) THEN
        PERFORM finance.fn_release_ticket_escrow(NEW.id);
    END IF;

    -- Freelancer removed -> the money follows the work, and nothing here pays it (Decision #338, ruling
    -- P2 (a); PM-WP4b). Every door settles BEFORE it clears the assignee: a removal or a deletion refunds
    -- unstarted work in full and ends started work under its own Fair Exit (projects.
    -- fn_ticket_close_with_history), and the claim TTL refunds or re-arms first (Decision #516). So a bound
    -- escrow still held when the assignee goes is a write that skipped them — an owner's direct UPDATE
    -- under "Manage tickets" among them — and it is refused rather than paid out 100 %. Two held escrows
    -- are settled already: one the removing door left unbound (prepaid again, held for the next claim on
    -- its prepaid clock), and one a live Fair Exit window owns (PM-WP4a, Decision #594), which only its
    -- window or its dispute settles.
    IF OLD.current_assignee_id IS NOT NULL AND NEW.current_assignee_id IS NULL
        AND EXISTS (SELECT 1 FROM finance.escrows e
                     WHERE e.ticket_id = NEW.id AND e.status = 'held' AND e.payee_id IS NOT NULL
                       AND NOT projects.fn_escrow_in_fair_exit_window(e.id)) THEN
        RAISE EXCEPTION USING
            ERRCODE = '55000',
            MESSAGE = 'Settle this ticket first: remove its freelancer or end it under Fair Exit',
            DETAIL = jsonb_build_object('reason', 'settle_first', 'ticket_id', NEW.id)::text;
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, auth;

-- No ticket is born in work (FCA N6). projects.fn_ticket_escrow_sync judges entry into work on
-- UPDATE, and an INSERT has no OLD row to enter from, so a ticket written straight into claimed,
-- in_progress or in_review would skip the escrow gate, the claim and fn_assign_ticket_core's
-- payout-ready check. No escrow can be held for a row that does not exist yet, so on a project that
-- carries money such a row is always refused, with the UPDATE gate's own code and DETAIL: `unclaimed`
-- when nobody holds it (the claim is the way in), else `not_held`. No role is exempt: a seed or a
-- definer door that needs a ticket in work inserts it out of work and moves it by UPDATE, so the
-- existing gates run. A personal project carries no money (Decision #192) and is passed, as the
-- UPDATE gate passes it. Nor is a ticket born finished or suspended (Decision #574, ruling (d)):
-- `completed` is reached through its client's approval, which releases what is held, and
-- `reported_hidden` through a workload report, so a row written straight into either records work
-- no gate saw and is refused with fn_assert_ticket_move's code for a state only a door enters
-- (42501). It too is inserted earlier in its life and moved there by UPDATE.
CREATE OR REPLACE FUNCTION projects.fn_ticket_insert_work_gate()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT (projects.fn_is_work_status(NEW.status)
            OR NEW.status IN ('completed'::public.ticket_status, 'reported_hidden'::public.ticket_status))
        OR projects.fn_is_personal_project(NEW.project_id) THEN
        RETURN NEW;
    END IF;
    IF NEW.status IN ('completed'::public.ticket_status, 'reported_hidden'::public.ticket_status) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'A ticket is completed by its client''s approval and suspended by a workload '
                || 'report, never written that way.';
    END IF;
    IF NEW.current_assignee_id IS NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PF402',
            MESSAGE = 'A freelancer starts this ticket by claiming it.',
            DETAIL = pg_catalog.jsonb_build_object('state', 'awaiting_claim', 'reason', 'unclaimed')::text;
    END IF;
    RAISE EXCEPTION USING
        ERRCODE = 'PF402',
        MESSAGE = 'Needs funding — work can''t start on this ticket until its escrow is held.',
        DETAIL = pg_catalog.jsonb_build_object('state', 'needs_funding', 'reason', 'not_held')::text;
END;
$$;

-- Prepaid later stages follow the ticket (Decision #430). Arriving in a stage holds what was prepaid
-- there (finance.fn_activate_ticket_reservation), however the stage was reached: the Chain Reaction, a
-- move, a funding placement. A stage taken off the ticket gives its prepayment back, and a ticket that
-- ends (completed or cancelled) gives back every stage it never reached. A ticket sent back to New gives
-- back every stage it prepaid, and a New ticket never holds a reservation on the stage it is funded in,
-- which is held, never reserved (Decision #556 (e)). Its held escrow is the escrow sync's business
-- (#421). AFTER the escrow sync, so a completion's release has run; its own writes touch no column it
-- fires on. A personal project carries no money.
CREATE OR REPLACE FUNCTION projects.fn_ticket_prepay_sync()
RETURNS TRIGGER AS $$
DECLARE
    r record;
    v_funding uuid;
BEGIN
    IF projects.fn_is_personal_project(NEW.project_id) THEN
        RETURN NULL;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
        AND NEW.status IN ('completed'::ticket_status, 'cancelled'::ticket_status) THEN
        PERFORM finance.fn_refund_ticket_reservations(
            NEW.id, NULL,
            CASE WHEN NEW.status = 'completed'::ticket_status THEN 'ticket_completed' ELSE 'ticket_cancelled' END
        );
        RETURN NULL;
    END IF;

    IF OLD.current_stage_id IS NOT NULL AND NEW.current_stage_id IS NULL THEN
        PERFORM finance.fn_refund_ticket_reservations(NEW.id, NULL, 'sent_to_new');
        RETURN NULL;
    END IF;

    IF NEW.required_stages IS DISTINCT FROM OLD.required_stages THEN
        FOR r IN
            SELECT DISTINCT e.project_stage_id
              FROM finance.escrows e
             WHERE e.ticket_id = NEW.id AND e.status = 'reserved'
               AND NOT EXISTS (
                   SELECT 1
                     FROM jsonb_array_elements(
                              CASE WHEN jsonb_typeof(NEW.required_stages) = 'array' THEN NEW.required_stages
                                   ELSE '[]'::jsonb END) x
                    WHERE x->>'stage_id' = e.project_stage_id::text
               )
        LOOP
            PERFORM finance.fn_refund_ticket_reservations(NEW.id, r.project_stage_id, 'stage_removed');
        END LOOP;
        IF NEW.current_stage_id IS NULL THEN
            v_funding := projects.fn_ticket_funding_stage(NEW.id);
            IF EXISTS (SELECT 1 FROM finance.escrows e
                        WHERE e.ticket_id = NEW.id AND e.project_stage_id = v_funding AND e.status = 'reserved') THEN
                PERFORM finance.fn_refund_ticket_reservations(NEW.id, v_funding, 'funding_stage_reserved');
            END IF;
        END IF;
    END IF;

    IF NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id AND NEW.current_stage_id IS NOT NULL THEN
        PERFORM finance.fn_activate_ticket_reservation(NEW.id);
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, auth;

-- Deletion protocol: the backstop behind projects.delete_ticket (Decision #338, ruling P2 (b); PM-WP4b).
-- Only a ticket nothing has happened to is ever deleted — never claimed, funded or submitted against
-- (projects.fn_ticket_has_history) — and such a ticket holds no escrow row of any kind, so deleting it
-- moves no money. A DELETE of any other ticket is refused for EVERY role, the service role and the
-- table owner included: delete_ticket archives it instead, after settling its money, so its history, its
-- workload reports and the ledger's references survive. The seeds load with session_replication_role =
-- replica, where no trigger fires. Nothing here pays anyone any more.
CREATE OR REPLACE FUNCTION projects.fn_ticket_delete_protocol()
RETURNS TRIGGER AS $$
BEGIN
    IF projects.fn_ticket_has_history(OLD.id) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'This ticket was claimed, funded or submitted against, so it is not deleted: archive it instead (delete_ticket).',
            DETAIL = jsonb_build_object('reason', 'has_history', 'ticket_id', OLD.id)::text;
    END IF;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Settlement authority on the TABLE path. The escrow sync pays escrow out on entering `completed`, and
-- the "Manage tickets" policies let the ASSIGNEE update their own ticket — so without this a freelancer
-- could skip every guarded RPC (move_ticket, complete_ticket) and release their own escrow with one
-- PATCH. Only review authority (owner / active client-business member) may complete a ticket, or delete
-- one through a definer. No client statement deletes a ticket at all (no DELETE policy, PM-WP4b), and a
-- deletion moves no money: only a ticket with no history is deleted (fn_ticket_delete_protocol). A NULL
-- auth.uid() is the service role, cron or a migration, which act as the platform and are not gated.
CREATE OR REPLACE FUNCTION projects.fn_ticket_settlement_guard()
RETURNS TRIGGER AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;

    IF TG_OP = 'DELETE' THEN
        IF NOT projects.can_review_project(OLD.project_id) THEN
            RAISE EXCEPTION 'Only the client/owner may delete a ticket.' USING ERRCODE = '42501';
        END IF;
        RETURN OLD;
    END IF;

    IF NEW.status = 'completed'::public.ticket_status
        AND OLD.status IS DISTINCT FROM 'completed'::public.ticket_status THEN
        IF NOT projects.can_review_project(NEW.project_id) THEN
            RAISE EXCEPTION 'Only the client/owner may mark a ticket completed (confirm delivery).'
                USING ERRCODE = '42501';
        END IF;
        -- Completion releases the ticket's escrow: every path (complete_ticket, move_ticket, a stage
        -- approval) lands here, so this is the one place the `hire` rule cannot be skipped.
        PERFORM projects.fn_assert_business_actor(NEW.project_id, 'hire');
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, org, auth;

-- #region 4c. A ticket's route stays in its project (audit C5, S11; Decision #593)
-- `required_stages` is jsonb and `current_stage_id`'s FK names the table, not the project, so either
-- could name another project's stage, and the Chain Reaction (projects.force_complete_stage) follows
-- the route wherever it points: the next hold would be priced and placed against somebody else's
-- stage. A route a write sets is an array of objects, each naming a stage of the ticket's own project
-- once, at an integer `order` no other element shares, which is what the chain's "next by order" needs
-- to be one stage; a current stage a write moves the ticket to is a stage of its project. Every stage a
-- write brings onto the route, and that current stage, must be live (`archived_at IS NULL`). A stage
-- the route already named may have been archived since (a stage with history is retired, never
-- deleted) and stays: retiring a stage must not make every ticket that passed through it unwritable.
-- Each half is judged when the write changes it (or the ticket's project), so a move never trips over
-- a route it did not touch. Fires on every path, definers included (`trg_ticket_route_guard`, 00001850,
-- named to follow trg_ticket_immutability_guard so a claimed ticket is refused for its lock first);
-- DEFINER so the check sees every stage whatever the caller may read. 23514, DETAIL `route_foreign`.
CREATE OR REPLACE FUNCTION projects.fn_guard_ticket_route()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_kept jsonb := '[]'::jsonb;
    v_moved boolean := true;
    v_stage_moved boolean := true;
    v_route_moved boolean := true;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        v_moved := NEW.project_id IS DISTINCT FROM OLD.project_id;
        v_stage_moved := v_moved OR NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id;
        v_route_moved := v_moved OR NEW.required_stages IS DISTINCT FROM OLD.required_stages;
    END IF;

    IF v_stage_moved THEN
        IF NEW.current_stage_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM projects.project_stages s
             WHERE s.id = NEW.current_stage_id
               AND s.project_id = NEW.project_id
               AND s.archived_at IS NULL
        ) THEN
            RAISE EXCEPTION 'That stage is not part of this project.'
                USING ERRCODE = 'check_violation', DETAIL = 'route_foreign';
        END IF;
    END IF;

    IF NOT v_route_moved THEN
        RETURN NEW;
    END IF;

    IF pg_catalog.jsonb_typeof(NEW.required_stages) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'That stage is not part of this project.'
            USING ERRCODE = 'check_violation', DETAIL = 'route_foreign';
    END IF;

    IF NOT v_moved AND pg_catalog.jsonb_typeof(OLD.required_stages) = 'array' THEN
        v_kept := OLD.required_stages;
    END IF;

    IF EXISTS (
        SELECT 1
          FROM pg_catalog.jsonb_array_elements(NEW.required_stages) e
         WHERE pg_catalog.jsonb_typeof(e) IS DISTINCT FROM 'object'
            OR NOT COALESCE(pg_catalog.pg_input_is_valid(e ->> 'order', 'integer'), false)
            OR NOT EXISTS (
                SELECT 1 FROM projects.project_stages s
                 WHERE s.project_id = NEW.project_id
                   AND s.id::text = pg_catalog.lower(e ->> 'stage_id')
                   AND (s.archived_at IS NULL OR EXISTS (
                       SELECT 1 FROM pg_catalog.jsonb_array_elements(v_kept) k
                        WHERE pg_catalog.lower(k ->> 'stage_id') = s.id::text))
            )
    ) THEN
        RAISE EXCEPTION 'That stage is not part of this project.'
            USING ERRCODE = 'check_violation', DETAIL = 'route_foreign';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM pg_catalog.jsonb_array_elements(NEW.required_stages) e
         GROUP BY pg_catalog.lower(e ->> 'stage_id')
        HAVING pg_catalog.count(*) > 1
    ) OR EXISTS (
        SELECT 1
          FROM pg_catalog.jsonb_array_elements(NEW.required_stages) e
         GROUP BY (e ->> 'order')::integer
        HAVING pg_catalog.count(*) > 1
    ) THEN
        RAISE EXCEPTION 'That stage is not part of this project.'
            USING ERRCODE = 'check_violation', DETAIL = 'route_foreign';
    END IF;

    RETURN NEW;
END;
$$;
-- #endregion
