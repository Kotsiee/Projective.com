-- ============================================================================
-- 00001120 functions projects ticket lifecycle
-- Consolidated verbatim from: 0115_ticket_lifecycle_rpcs.sql, 0117_ticket_board_and_finance.sql, 0121_kanban_sync.sql, 0310_ticket_automation_engine.sql
-- ============================================================================

-- #region Intensity pricing (Decision #414)
-- ---------------------------------------------------------------------------------------------
-- What one ticket costs in one stage — the ONE price rule every money path reads (the escrow hold,
-- whole-stage and single-ticket funding, the card intent, the auto-fund drain, the cost breakdown).
-- Mirrors `stageCostCents` in @projective/types/projects/board.ts exactly:
--   · a stage sold at one fixed intensity (`intensity_locked`) costs its rate, whatever is asked;
--   · otherwise the seller's own Low / High price where the stage sets one;
--   · otherwise the rate (the Standard price) × the intensity's price multiplier, rounded.
-- The rate is the stage's own `unit_price_cents`: every stage of a ticket's chain holds escrow at
-- its own price, and a ticket carries no price of its own (Decision #338 ruling P6; Decision #598,
-- Option B). `p_ticket_price` stays in the signature so no caller changes, and is never read: a
-- ticket's `unit_price_cents` prices nothing. A ticket off any stage has no price (NULL). An element
-- with no `intensity` (every ticket written before it was stored) prices at Standard. The intensity
-- is the ticket's `required_stages` element for the stage; `$W_i$` reads the same choice on its own
-- scale (0.5 / 1 / 2) and is not touched here. A reservation (#430) keeps the amount it was bought
-- at: it is activated on arrival, never re-priced here (#556 (c)).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.fn_intensity_price_multiplier(p_intensity text)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
    RETURN CASE p_intensity WHEN 'low' THEN 0.75 WHEN 'high' THEN 1.50 ELSE 1.00 END;
END;
$$;

CREATE OR REPLACE FUNCTION projects.fn_ticket_stage_price(
    p_required_stages jsonb,
    p_ticket_price bigint,
    p_stage projects.project_stages
)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_base bigint;
    v_intensity text;
BEGIN
    IF p_stage IS NULL OR p_stage.id IS NULL THEN
        RETURN NULL;
    END IF;
    v_base := p_stage.unit_price_cents;
    IF COALESCE(p_stage.intensity_locked, false) THEN
        RETURN v_base;
    END IF;
    SELECT e->>'intensity' INTO v_intensity
      FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(p_required_stages) = 'array' THEN p_required_stages
                    ELSE '[]'::jsonb END) e
     WHERE e->>'stage_id' = p_stage.id::text
     LIMIT 1;
    v_intensity := COALESCE(v_intensity, 'standard');
    IF v_intensity = 'low' AND p_stage.low_price_cents IS NOT NULL THEN
        RETURN p_stage.low_price_cents;
    END IF;
    IF v_intensity = 'high' AND p_stage.high_price_cents IS NOT NULL THEN
        RETURN p_stage.high_price_cents;
    END IF;
    IF v_base IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN round(v_base * projects.fn_intensity_price_multiplier(v_intensity))::bigint;
END;
$$;

-- #region Deadline bonus terms (Decision #337, ruling M7 (A); Decisions #468, #572; FBP DB13)
-- The instant a deadline bonus on one stage of a ticket is judged against: 00:00 UTC on the day after
-- the date it is due — that stage's own `required_stages[].due_at`, else the ticket's `due_date`
-- (Decision #572 (a), (b)) — when its project allows deadline bonuses. NULL when the stage carries no
-- bonus: no due date, or a project without the terms. A bought One-Off or Task has the terms only when
-- its buyer added the bonus at checkout (Decision #468 (B), FBP DB13b: marketplace.fn_buy_scoped_service
-- writes the choice), so its target date alone carries none. Internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_stage_bonus_cutoff(p_ticket_id uuid, p_stage_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_due date;
BEGIN
    IF p_ticket_id IS NULL OR p_stage_id IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT COALESCE(
               (SELECT NULLIF(e->>'due_at', '')::date
                  FROM pg_catalog.jsonb_array_elements(
                           CASE WHEN pg_catalog.jsonb_typeof(t.required_stages) = 'array' THEN t.required_stages
                                ELSE '[]'::jsonb END) e
                 WHERE e->>'stage_id' = p_stage_id::text
                 LIMIT 1),
               (t.due_date AT TIME ZONE 'UTC')::date)
      INTO v_due
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
     WHERE t.id = p_ticket_id
       AND p.allow_deadline_bonuses;
    IF v_due IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN (v_due + 1)::timestamp AT TIME ZONE 'UTC';
END;
$$;

-- A deadline bonus on `p_amount`: ⌊amount × `deadline_bonus_bp` / 10000⌋, floored (finance-model §13:
-- +10%, the starting dial; DEADLINE_BONUS_RATE in @projective/types/projects is pinned to the param).
-- 0 on no amount. Internal.
CREATE OR REPLACE FUNCTION projects.fn_deadline_bonus_minor(p_amount bigint)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_bp integer;
BEGIN
    IF COALESCE(p_amount, 0) <= 0 THEN
        RETURN 0;
    END IF;
    SELECT (pp.value #>> '{}')::integer INTO v_bp
      FROM security.platform_params pp WHERE pp.key = 'deadline_bonus_bp';
    RETURN (p_amount * GREATEST(COALESCE(v_bp, 1000), 0)) / 10000;
END;
$$;

-- The bonus one stage of a ticket holds beside `p_amount`, its price there: the bonus on that price
-- when the stage carries a cut-off (fn_ticket_stage_bonus_cutoff), else 0. What the hold debits, what
-- a reservation debits, and what every quote (fn_stage_funding_need, get_ticket_funding_quote, the
-- basket's ticket line) adds through fn_ticket_stage_hold, so a payer is quoted the figure the hold
-- takes. Internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_stage_bonus(p_ticket_id uuid, p_stage_id uuid, p_amount bigint)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF COALESCE(p_amount, 0) <= 0 OR projects.fn_ticket_stage_bonus_cutoff(p_ticket_id, p_stage_id) IS NULL THEN
        RETURN 0;
    END IF;
    RETURN projects.fn_deadline_bonus_minor(p_amount);
END;
$$;

-- The client's service fee on one stage of a ticket priced at `p_amount` there (Decision #764): on the
-- price, never on the bonus. 0 without a price. Internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_stage_client_fee(p_ticket_id uuid, p_amount bigint)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF COALESCE(p_amount, 0) <= 0 THEN
        RETURN 0;
    END IF;
    RETURN finance.fn_client_fee_minor(p_amount, (
        SELECT pg_catalog.upper(COALESCE(p.currency, 'USD'))
          FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
         WHERE t.id = p_ticket_id));
END;
$$;

-- The whole hold one stage of a ticket takes at `p_amount`, its price there: the price, the deadline
-- bonus and the client's service fee. The figure fn_hold_ticket_escrow and
-- fn_reserve_ticket_stage_escrow debit, so the one every quote, gate and card intent totals. NULL
-- without a price. Internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_stage_hold(p_ticket_id uuid, p_stage_id uuid, p_amount bigint)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN p_amount + projects.fn_ticket_stage_bonus(p_ticket_id, p_stage_id, p_amount)
                    + projects.fn_ticket_stage_client_fee(p_ticket_id, p_amount);
END;
$$;
-- #endregion

-- The stage a ticket is funded in (Decision #428): the stage it sits in, else — for a ticket in the
-- stage-less New lane (Decision #421) — the first stage it runs through, by its own order. The one rule
-- fund_ticket, begin_card_payment, the basket and the ticket funding quote share. NULL: no stage at all.
CREATE OR REPLACE FUNCTION projects.fn_ticket_funding_stage(p_ticket_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(t.current_stage_id, (
        SELECT ps.id
          FROM pg_catalog.jsonb_array_elements(
                   CASE WHEN pg_catalog.jsonb_typeof(t.required_stages) = 'array' THEN t.required_stages
                        ELSE '[]'::jsonb END) WITH ORDINALITY AS x(e, i)
          JOIN projects.project_stages ps
            ON ps.id::text = x.e->>'stage_id' AND ps.project_id = t.project_id
         ORDER BY COALESCE((x.e->>'order')::int, 0), x.i
         LIMIT 1))
      FROM projects.tickets t
     WHERE t.id = p_ticket_id;
$$;

-- Whether one stage of a ticket can be bought now (Decision #430): NULL when it can, else the refusal a
-- door turns into its own sentence — `not_listed` (the ticket does not run through it; the stage it is
-- funded in always counts, a ticket that lists none sits somewhere — #421) · `passed` (it comes before
-- the stage the ticket is funded in) · `stage_finished` (approved, paid or cancelled) ·
-- `prepaid` (a reservation already pays for it) · `held` (it is the funding stage, already paid for)
-- · `unpriced` (no price for this ticket there). A fundable funding stage is held at payment, a later
-- one reserved. The ONE rule fund_ticket, get_ticket_funding_quote and place_wallet_order's ticket
-- lines share. Internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_stage_fundable(p_ticket_id uuid, p_stage_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    t record;
    v_stage projects.project_stages;
    v_funding uuid;
    v_pos bigint;
    v_funding_pos bigint;
BEGIN
    SELECT tk.project_id, tk.required_stages, tk.unit_price_cents, tk.payment_status::text AS payment_status
      INTO t
      FROM projects.tickets tk
     WHERE tk.id = p_ticket_id;
    IF NOT FOUND THEN
        RETURN 'not_listed';
    END IF;
    SELECT * INTO v_stage FROM projects.project_stages ps
     WHERE ps.id = p_stage_id AND ps.project_id = t.project_id;
    IF NOT FOUND THEN
        RETURN 'not_listed';
    END IF;

    v_funding := projects.fn_ticket_funding_stage(p_ticket_id);
    WITH ranked AS (
        SELECT x.e->>'stage_id' AS stage_id,
               pg_catalog.row_number() OVER (ORDER BY COALESCE((x.e->>'order')::int, 0), x.i) AS pos
          FROM pg_catalog.jsonb_array_elements(
                   CASE WHEN pg_catalog.jsonb_typeof(t.required_stages) = 'array' THEN t.required_stages
                        ELSE '[]'::jsonb END) WITH ORDINALITY AS x(e, i)
    )
    SELECT (SELECT r.pos FROM ranked r WHERE r.stage_id = p_stage_id::text ORDER BY r.pos LIMIT 1),
           (SELECT r.pos FROM ranked r WHERE r.stage_id = v_funding::text ORDER BY r.pos LIMIT 1)
      INTO v_pos, v_funding_pos;
    IF p_stage_id IS DISTINCT FROM v_funding THEN
        IF v_pos IS NULL THEN
            RETURN 'not_listed';
        END IF;
        IF v_funding_pos IS NOT NULL AND v_pos < v_funding_pos THEN
            RETURN 'passed';
        END IF;
    END IF;
    IF v_stage.status::text IN ('approved', 'paid', 'cancelled') THEN
        RETURN 'stage_finished';
    END IF;
    IF EXISTS (SELECT 1 FROM finance.escrows e
                WHERE e.ticket_id = p_ticket_id AND e.project_stage_id = p_stage_id AND e.status = 'reserved') THEN
        RETURN 'prepaid';
    END IF;
    -- A ticket that holds nothing is fundable whatever its payment history (PM-WP4b): refunded, or
    -- re-pooled after its Fair Exit window paid part of it out.
    IF p_stage_id = v_funding AND (
        NOT projects.fn_payment_status_fundable(t.payment_status::public.payment_status)
        OR EXISTS (SELECT 1 FROM finance.escrows e
                    WHERE e.ticket_id = p_ticket_id AND e.status = 'held' AND e.revision_id IS NULL)
    ) THEN
        RETURN 'held';
    END IF;
    IF COALESCE(projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, v_stage), 0) <= 0 THEN
        RETURN 'unpriced';
    END IF;
    RETURN NULL;
END;
$$;
-- #endregion

-- ---------------------------------------------------------------------------------------------
-- projects.complete_ticket(p_ticket_id)
-- Marks a ticket complete and releases its held escrow to the assigned payee (fee/bonus/team
-- splits are applied inside finance.fn_release_ticket_escrow).
--
-- 🚨 The authorisation block is the whole security of this function: it is SECURITY DEFINER and
-- pays out escrow, so without it any caller holding a ticket id could release that ticket's money.
-- Authority is review authority (`can_review_project`: owner or active client-business member),
-- never `has_project_access` — the assignee has project access and must not confirm their own
-- delivery. The ticket row is locked first so the check and the release see the same ticket. The
-- client's own confirmation, so the payout clears in the payee's Standing days (finance-model.md §7).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.complete_ticket(p_ticket_id uuid)
RETURNS void AS $$
DECLARE
  v_actor   uuid := auth.uid();
  v_project uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to complete a ticket.' USING ERRCODE = '42501';
  END IF;

  SELECT t.project_id INTO v_project FROM projects.tickets t WHERE t.id = p_ticket_id FOR UPDATE;
  IF v_project IS NULL THEN
    RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found';
  END IF;

  IF NOT projects.can_review_project(v_project) THEN
    RAISE EXCEPTION 'Only the client/owner may complete a ticket.' USING ERRCODE = '42501';
  END IF;

  PERFORM finance.fn_open_client_approval();
  UPDATE projects.tickets
  SET status = 'completed'::ticket_status, updated_at = now()
  WHERE id = p_ticket_id;

  PERFORM finance.fn_release_ticket_escrow(p_ticket_id);
  PERFORM finance.fn_close_client_approval();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, auth;

-- ---------------------------------------------------------------------------------------------
-- #region Removal and deletion follow the work (Decision #338, ruling P2; PM-WP4b)
-- One decision for every way a ticket leaves its freelancer or the board — a removal, a deletion, the
-- archive of its stage — so no two doors can settle the same ticket two ways:
--   • nothing has happened to it (projects.fn_ticket_has_history is false): it is DELETED, and no money
--     moves, because such a ticket holds no escrow row of any kind;
--   • before work starts (New, Ready, Claimed): every held escrow is REFUNDED to its payer in full, with
--     the later stages prepaid beyond it (Decision #430) — what the claim TTL does with a lapsed claim's
--     own hold (TTL parity, ruling P2 (a));
--   • once work is in progress (In progress, In review, a suspended report): the ticket ends under its own
--     Fair Exit at its floor (projects.fn_ticket_fair_exit_settle, PM-WP4a), which holds each escrow for its
--     48-hour contest window and settles it there (Decision #594). A client who wants to pay more than the
--     floor ends the ticket through its Fair Exit first and picks a higher tier;
--   • already ended (a live Fair Exit window owns its money), finished, or holding nothing: no money moves.
-- Then it closes: ARCHIVED (cancelled unless completed, `archived_at`, a history row) or RE-POOLED (back to
-- New, unassigned, for someone else to claim — PRODUCT_SPEC §Freelancer Removal Mid-Ticket 2).

-- What leaving would do to one ticket's money, read without moving anything — the removal preview and
-- every door ask this, so the preview cannot promise what the door does not do. `outcome`: `refund`,
-- `fair_exit`, `window_open`, `nothing_held`, `settled` or `dispute` (a live dispute freezes it).
-- Amounts in the held escrows' currency, the client's service fee included; `prepaid_cents` is what
-- reserved later stages give back.
-- Internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_exit_plan(p_ticket_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    tk record;
    v_held bigint;
    v_prepaid bigint;
    v_currency text;
    v_floor integer;
    v_basis text;
    v_quote jsonb;
    v_outcome text;
BEGIN
    SELECT t.id, t.status, t.current_stage_id INTO tk FROM projects.tickets t WHERE t.id = p_ticket_id;
    IF tk.id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(sum(e.amount_cents + e.client_fee_cents
                        + CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END), 0)::bigint,
           max(pg_catalog.upper(e.currency))
      INTO v_held, v_currency
      FROM finance.escrows e WHERE e.ticket_id = tk.id AND e.status = 'held';
    SELECT COALESCE(sum(e.hold_total_cents), 0)::bigint INTO v_prepaid
      FROM finance.escrows e WHERE e.ticket_id = tk.id AND e.status = 'reserved';

    IF finance.fn_ticket_has_live_dispute(tk.id) THEN
        v_outcome := 'dispute';
    ELSIF tk.status IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status) THEN
        v_outcome := 'settled';
    ELSIF projects.fn_ticket_has_live_fair_exit_window(tk.id) THEN
        v_outcome := 'window_open';
    ELSIF v_held = 0 THEN
        v_outcome := 'nothing_held';
    ELSIF tk.status IN ('backlog'::public.ticket_status, 'todo'::public.ticket_status, 'claimed'::public.ticket_status)
          OR tk.current_stage_id IS NULL THEN
        v_outcome := 'refund';
    ELSE
        v_outcome := 'fair_exit';
    END IF;

    IF v_outcome = 'fair_exit' THEN
        SELECT f.floor_tier, f.basis INTO v_floor, v_basis FROM projects.fn_fair_exit_floor(tk.id, tk.current_stage_id) f;
        v_quote := projects.fn_fair_exit_quote_for(tk.current_stage_id, tk.id, 0, false);
        RETURN pg_catalog.jsonb_build_object(
            'ticket_id', tk.id, 'outcome', v_outcome, 'status', tk.status, 'currency', v_currency,
            'floor_tier', v_floor, 'basis', v_basis, 'held_cents', v_held,
            'paid_cents', COALESCE((v_quote->>'freelancer_paid_cents')::bigint, 0),
            'refunded_cents', COALESCE((v_quote->>'client_refunded_cents')::bigint, 0),
            'prepaid_cents', 0,
            'contest_hours', projects.fn_fair_exit_contest_hours());
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'ticket_id', tk.id, 'outcome', v_outcome, 'status', tk.status, 'currency', v_currency,
        'floor_tier', NULL, 'basis', NULL, 'held_cents', v_held, 'paid_cents', 0,
        'refunded_cents', CASE WHEN v_outcome = 'refund' THEN v_held ELSE 0 END,
        'prepaid_cents', CASE WHEN v_outcome IN ('refund', 'nothing_held') THEN v_prepaid ELSE 0 END,
        'contest_hours', NULL);
END;
$$;

-- Archive one ticket: cancelled (a completed one stays completed), `archived_at` stamped, one `archived`
-- history row, its suspension cleared. Moves no money itself: its callers settle first, and entering
-- `cancelled` gives back the later stages it prepaid (fn_ticket_prepay_sync). Idempotent. The one writer of
-- `archived_at`; fn_ticket_immutability_guard refuses it from any client statement. Internal.
CREATE OR REPLACE FUNCTION projects.fn_archive_ticket(p_ticket uuid, p_actor uuid, p_changes jsonb DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    tk record;
    v_status public.ticket_status;
BEGIN
    SELECT t.id, t.status, t.current_stage_id, t.archived_at INTO tk
      FROM projects.tickets t WHERE t.id = p_ticket FOR UPDATE;
    IF tk.id IS NULL OR tk.archived_at IS NOT NULL THEN
        RETURN;
    END IF;
    v_status := CASE WHEN tk.status = 'completed'::public.ticket_status THEN tk.status
                     ELSE 'cancelled'::public.ticket_status END;
    UPDATE projects.tickets
       SET status = v_status, hidden_until = NULL, archived_at = pg_catalog.now()
     WHERE id = tk.id;
    INSERT INTO projects.ticket_history
        (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
    VALUES (tk.id, p_actor, 'archived', tk.current_stage_id, tk.current_stage_id, tk.status, v_status,
            pg_catalog.jsonb_build_object('from_status', tk.status, 'to_status', v_status)
                || COALESCE(p_changes, '{}'::jsonb));
END;
$$;

-- Settle one ticket with history, then archive or re-pool it (p_then 'archive' | 'repool'), on the plan
-- projects.fn_ticket_exit_plan reads. The ticket is locked first, then its escrows inside the money doors
-- (Decision #188). A live dispute refuses it (PD409): the ruling settles that money. Re-pooling clears the
-- assignee only once nothing bound is left held but what a Fair Exit window owns, so fn_ticket_escrow_sync's
-- removal guard never meets unsettled money. Returns the plan with what moved. Internal: delete_ticket,
-- the stage's archive and remove_project_member call it, each after its own authority.
CREATE OR REPLACE FUNCTION projects.fn_ticket_close_with_history(p_ticket uuid, p_then text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    tk record;
    v_plan jsonb;
    v_actor uuid;
    v_exit jsonb;
    v_paid bigint := 0;
    v_refunded bigint := 0;
    v_prepaid integer := 0;
    v_reason text;
BEGIN
    IF p_then IS NULL OR p_then NOT IN ('archive', 'repool') THEN
        RAISE EXCEPTION 'A ticket leaves as archive or repool (got %).', p_then USING ERRCODE = 'invalid_parameter_value';
    END IF;
    SELECT t.id, t.project_id, t.status, t.current_assignee_id, t.archived_at INTO tk
      FROM projects.tickets t WHERE t.id = p_ticket FOR UPDATE;
    IF tk.id IS NULL THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket USING ERRCODE = 'no_data_found';
    END IF;
    IF tk.archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'This ticket is already archived.' USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    v_plan := projects.fn_ticket_exit_plan(tk.id);
    IF v_plan->>'outcome' = 'dispute' THEN
        RAISE EXCEPTION 'This ticket is in a dispute; it can leave the board once the dispute settles.'
            USING ERRCODE = 'PD409', DETAIL = pg_catalog.jsonb_build_object('reason', 'dispute', 'ticket_id', tk.id)::text;
    END IF;
    -- The platform (no auth.uid()) acts for the client person on the history rows.
    v_actor := COALESCE(auth.uid(), (SELECT COALESCE(p.client_user_id, p.owner_user_id)
                                       FROM projects.projects p WHERE p.id = tk.project_id));
    v_reason := CASE p_then WHEN 'archive' THEN 'ticket_archived' ELSE 'member_removed' END;

    IF v_plan->>'outcome' = 'fair_exit' THEN
        -- The floor is the settle tier: tier 0 raised to it (the client's own Fair Exit pays more).
        v_exit := projects.fn_ticket_fair_exit_settle(tk.id, 0, p_then);
        v_paid := COALESCE((v_exit->>'paid_cents')::bigint, 0);
        v_refunded := COALESCE((v_exit->>'refunded_cents')::bigint, 0);
        RETURN v_plan || pg_catalog.jsonb_build_object(
            'then', p_then, 'paid_cents', v_paid, 'refunded_cents', v_refunded,
            'ends_at', v_exit->'ends_at', 'ticket_status', v_exit->>'ticket_status');
    END IF;

    IF v_plan->>'outcome' IN ('refund', 'nothing_held') THEN
        PERFORM finance.fn_refund_ticket_escrow(tk.id);
        v_prepaid := finance.fn_refund_ticket_reservations(tk.id, NULL, v_reason);
        v_refunded := COALESCE((v_plan->>'refunded_cents')::bigint, 0);
    END IF;

    IF p_then = 'archive' THEN
        PERFORM projects.fn_archive_ticket(tk.id, v_actor,
            pg_catalog.jsonb_build_object('reason', 'deleted', 'outcome', v_plan->>'outcome',
                                          'refunded_cents', v_refunded, 'currency', v_plan->>'currency'));
    ELSIF tk.current_assignee_id IS NOT NULL THEN
        -- trg_ticket_claim_before sends it to New and clears its claim stamp.
        UPDATE projects.tickets SET current_assignee_id = NULL, hidden_until = NULL WHERE id = tk.id;
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_status, new_status, changes)
        VALUES (tk.id, v_actor, 'member_removed', tk.status, 'backlog'::public.ticket_status,
                pg_catalog.jsonb_build_object('from_status', tk.status, 'removed_user_id', tk.current_assignee_id,
                                              'outcome', v_plan->>'outcome', 'refunded_cents', v_refunded,
                                              'currency', v_plan->>'currency', 'prepaid_stages_refunded', v_prepaid));
    END IF;

    RETURN v_plan || pg_catalog.jsonb_build_object(
        'then', p_then, 'paid_cents', 0, 'refunded_cents', v_refunded, 'ends_at', NULL,
        'prepaid_stages_refunded', v_prepaid,
        'ticket_status', (SELECT t.status::text FROM projects.tickets t WHERE t.id = tk.id));
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- projects.delete_ticket(p_ticket_id) -> { outcome, refunded_cents, paid_cents, … }
-- Delete on the board (PRODUCT_SPEC §Deletion Protocol). A ticket nothing has happened to is
-- hard-deleted and no money moves (`deleted`). Any other ticket is never deleted: it settles as the region
-- above says and is ARCHIVED (`archived`), its history, workload reports and submissions kept. The door
-- asks projects.fn_ticket_has_history itself, so a PostgREST call cannot hard-delete a ticket with history
-- whatever the client offered; the delete backstop (fn_ticket_delete_protocol) refuses one for every role.
--
-- 🚨 Same footing as complete_ticket: a DEFINER that moves escrow, so review authority is checked before
-- anything moves, and settling a business's escrow is a `hire` decision (BB2). An unknown id is refused
-- rather than silently ignored, so a caller cannot read "nothing happened" as "allowed".
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.delete_ticket(p_ticket_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  tk record;
  v_plan jsonb;
  v_close jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to delete a ticket.' USING ERRCODE = '42501';
  END IF;

  SELECT t.id, t.project_id, t.archived_at INTO tk
    FROM projects.tickets t WHERE t.id = p_ticket_id FOR UPDATE;
  IF tk.id IS NULL THEN
    RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found';
  END IF;

  IF NOT projects.can_review_project(tk.project_id) THEN
    RAISE EXCEPTION 'Only the client/owner may delete a ticket.' USING ERRCODE = '42501';
  END IF;
  IF tk.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This ticket is already archived.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  IF NOT projects.fn_ticket_has_history(tk.id) THEN
    DELETE FROM projects.tickets WHERE id = tk.id;
    RETURN pg_catalog.jsonb_build_object('ticket_id', tk.id, 'outcome', 'deleted',
                                         'refunded_cents', 0, 'paid_cents', 0, 'currency', NULL);
  END IF;

  v_plan := projects.fn_ticket_exit_plan(tk.id);
  IF v_plan->>'outcome' IN ('refund', 'fair_exit') OR (v_plan->>'prepaid_cents')::bigint > 0 THEN
    PERFORM projects.fn_assert_business_actor(tk.project_id, 'hire');
  END IF;
  v_close := projects.fn_ticket_close_with_history(tk.id, 'archive');
  RETURN pg_catalog.jsonb_build_object(
    'ticket_id', tk.id, 'outcome', 'archived', 'settlement', v_close->>'outcome',
    'refunded_cents', COALESCE((v_close->>'refunded_cents')::bigint, 0),
    'paid_cents', COALESCE((v_close->>'paid_cents')::bigint, 0),
    'currency', v_close->>'currency', 'floor_tier', v_close->'floor_tier', 'basis', v_close->>'basis',
    'ends_at', v_close->'ends_at');
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- projects.ticket_deletability(p_project_id) -> (ticket_id, deletable)
-- The board's Delete / Archive answer for every live ticket of a project: `deletable` is true for a ticket
-- delete_ticket would hard-delete (projects.fn_ticket_has_history is false) and false for one it archives.
-- fn_ticket_has_history answers for any id and stays revoked, so this is the one way a caller reads it:
-- for a project it reviews (can_review_project), and no rows for anyone else. The `stage_removability`
-- twin for tickets (PM-WP4b).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.ticket_deletability(p_project_id uuid)
RETURNS TABLE (ticket_id uuid, deletable boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- plpgsql, not sql: fn_ticket_has_history is defined in 00001130, after this file.
  RETURN QUERY
  SELECT t.id, NOT projects.fn_ticket_has_history(t.id)
    FROM projects.tickets t
   WHERE t.project_id = p_project_id
     AND t.archived_at IS NULL
     AND projects.can_review_project(p_project_id);
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- projects.release_ticket_to_backlog(p_ticket_id) -> jsonb
-- A freelancer is removed from a stage or the project while holding the ticket: its money follows the
-- work (refunded before work started, ended under its Fair Exit at its floor after) and the ticket goes
-- back to New for someone else to claim — projects.fn_ticket_close_with_history with 'repool'. Kept under
-- its old name for remove_project_member. Internal; nothing pays the freelancer in full any more.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.release_ticket_to_backlog(p_ticket_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN projects.fn_ticket_close_with_history(p_ticket_id, 'repool');
END;
$$;
-- #endregion

-- ---------------------------------------------------------------------------------------------
-- 2a. projects.get_ticket_finance(p_ticket_id)
-- Per-ticket escrow breakdown that powers the modal's Installment Monitor. Each required stage is
-- one installment; its price is the escrow-hold price, projects.fn_ticket_stage_price (the rate at
-- the ticket's intensity in that stage). Returns a single row.
--   total_cost_cents   = Σ installment amounts
--   paid_to_date_cents = tickets.total_amount_paid (net payouts already released)
--   locked_escrow_cents= Σ finance.escrows.amount_cents currently 'held' for the ticket, or 'reserved'
--                        for a later stage the client prepaid (Decision #430)
--   remaining_cents    = max(total − paid − locked, 0)
--   installments       = [{ stage_id, label, amount_cents, state: paid|escrowed|pending }]
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.get_ticket_finance(p_ticket_id uuid)
RETURNS TABLE (
    total_cost_cents    bigint,
    paid_to_date_cents  bigint,
    locked_escrow_cents bigint,
    remaining_cents     bigint,
    currency            text,
    installments        jsonb
) AS $$
DECLARE
    v_project_id uuid;
BEGIN
    SELECT project_id INTO v_project_id FROM projects.tickets WHERE id = p_ticket_id;
    IF v_project_id IS NULL THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket_id;
    END IF;
    IF NOT projects.has_project_access(v_project_id) THEN
        RAISE EXCEPTION 'You do not have access to this ticket.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY
    WITH tk AS (
        SELECT id, required_stages, unit_price_cents, total_amount_paid
        FROM projects.tickets WHERE id = p_ticket_id
    ),
    priced AS (
        SELECT
            (elem->>'stage_id')::uuid AS stage_id,
            COALESCE((elem->>'order')::int, 0) AS ord,
            ps.name AS label,
            COALESCE(projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ps), 0)::bigint AS amount_cents,
            CASE
                WHEN EXISTS (
                    SELECT 1 FROM finance.escrows e
                    WHERE e.ticket_id = tk.id AND e.project_stage_id = (elem->>'stage_id')::uuid
                      AND e.status = 'released'
                ) THEN 'paid'
                WHEN EXISTS (
                    SELECT 1 FROM finance.escrows e
                    WHERE e.ticket_id = tk.id AND e.project_stage_id = (elem->>'stage_id')::uuid
                      AND e.status IN ('held', 'reserved')
                ) THEN 'escrowed'
                ELSE 'pending'
            END AS state
        FROM tk, jsonb_array_elements(tk.required_stages) elem
        LEFT JOIN projects.project_stages ps ON ps.id = (elem->>'stage_id')::uuid
    ),
    totals AS (
        SELECT
            COALESCE((SELECT SUM(amount_cents) FROM priced), 0)::bigint AS total_cost,
            COALESCE((SELECT total_amount_paid FROM tk), 0)::bigint AS paid,
            COALESCE((
                SELECT SUM(e.amount_cents) FROM finance.escrows e
                WHERE e.ticket_id = p_ticket_id AND e.status IN ('held', 'reserved')
            ), 0)::bigint AS locked
    )
    SELECT
        totals.total_cost,
        totals.paid,
        totals.locked,
        GREATEST(totals.total_cost - totals.paid - totals.locked, 0)::bigint,
        COALESCE((SELECT p.currency FROM projects.projects p WHERE p.id = v_project_id), 'USD'),
        COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'stage_id', stage_id,
                    'label', COALESCE(label, 'Stage'),
                    'amount_cents', amount_cents,
                    'state', state
                ) ORDER BY ord
            ) FROM priced
        ), '[]'::jsonb)
    FROM totals;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, auth;

-- ---------------------------------------------------------------------------------------------
-- 2a′. projects.get_project_prepaid_stages(p_project_id)
-- Which stages each ticket of a project has prepaid (a `reserved` escrow, Decision #430), for anyone
-- with access to the project (Decision #556 (b)), so the freelancer on a ticket sees that its later
-- stages are paid for ahead. Ids only: never an amount, a payer or a wallet. The escrow rows stay
-- payer-side under RLS "View escrows". The board's funding lines and the stage editor's reserved count
-- read it. A caller without access is refused (42501).
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.get_project_prepaid_stages(p_project_id uuid)
RETURNS TABLE (ticket_id uuid, stage_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT projects.has_project_access(p_project_id) THEN
        RAISE EXCEPTION 'You do not have access to this project.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT e.ticket_id, e.project_stage_id
      FROM finance.escrows e
      JOIN projects.tickets t ON t.id = e.ticket_id
     WHERE t.project_id = p_project_id AND e.status = 'reserved'
     ORDER BY e.ticket_id, e.project_stage_id;
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- 2b. projects.get_ticket_timeline(p_ticket_id)
-- Ordered ticket history for the modal's Timeline tab, with the actor's display name/avatar joined.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION projects.get_ticket_timeline(p_ticket_id uuid)
RETURNS TABLE (
    id                 uuid,
    action_type        text,
    previous_stage_id  uuid,
    new_stage_id       uuid,
    previous_status    text,
    new_status         text,
    changes            jsonb,
    created_at         timestamptz,
    actor_id           uuid,
    actor_name         text,
    actor_avatar_file_id uuid
) AS $$
DECLARE
    v_project_id uuid;
BEGIN
    -- Qualify the lookup: this function's RETURNS TABLE declares an OUT column `id`, which would
    -- otherwise make a bare `WHERE id = ...` ambiguous against the table column.
    SELECT t.project_id INTO v_project_id FROM projects.tickets t WHERE t.id = p_ticket_id;
    IF v_project_id IS NULL THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket_id;
    END IF;
    IF NOT projects.has_project_access(v_project_id) THEN
        RAISE EXCEPTION 'You do not have access to this ticket.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY
    SELECT
        h.id,
        h.action_type,
        h.previous_stage_id,
        h.new_stage_id,
        h.previous_status::text,
        h.new_status::text,
        h.changes,
        h.created_at,
        h.actor_id,
        COALESCE(NULLIF(TRIM(CONCAT_WS(' ', up.first_name, up.last_name)), ''), up.username) AS actor_name,
        up.avatar_file_id
    FROM projects.ticket_history h
    LEFT JOIN org.users_public up ON up.user_id = h.actor_id
    WHERE h.ticket_id = p_ticket_id
    ORDER BY h.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, org, auth;

-- =============================================================================================
-- 0121_kanban_sync.sql
-- Automated Kanban State Synchronization (spec §3 "Automated Kanban State Synchronization").
--
-- Two coupled pieces:
--   1. projects.fn_ticket_review_submission — an AFTER UPDATE trigger that, the moment a ticket
--      enters the "Review" column (in_review), auto-generates a submission ledger row for the
--      current stage (unless the freelancer already filed one via submit_deliverable). This makes
--      "moving a card to Review" always produce a reviewable deliverable record.
--   2. projects.move_ticket — the guarded column-transition RPC the board calls. Moving a card to
--      "Done" (completed) requires client/owner review authority (projects.can_review_project) and
--      confirms milestone delivery: the existing escrow-sync trigger releases the installment, and
--      we log the confirmation to the ticket history + activity feed.
--
-- Column<->status mapping: Backlog=backlog, To Do=todo, In Progress=in_progress/claimed,
-- Review=in_review, Done=completed. Columns are the ticket_status enum (0007).
-- =============================================================================================

-- #region 1. Review-column -> submission ledger trigger
CREATE OR REPLACE FUNCTION projects.fn_ticket_review_submission()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, org, auth
AS $$
DECLARE
    v_number integer;
BEGIN
    -- Leaving Review closes whatever was still awaiting review on the ticket (DL S4). The verdict
    -- doors (`review_submission`, the paid-revision funding) settle their submission BEFORE they move
    -- the ticket, so what is still `pending_review` here was left behind by a move, `complete_ticket`
    -- or a stage settlement, and would otherwise sit in the explorer and in
    -- `get_project_card_summary.pending_submissions` as "awaiting review" forever. Into Done it was
    -- accepted (the client confirmed the delivery); anywhere else it was sent back.
    -- As with `review_submission`, a verdict makes a paid round raised on the submission and never
    -- paid moot, so it is cancelled with it (PRODUCT_MANAGEMENT §3.7).
    IF OLD.status = 'in_review'::ticket_status AND NEW.status <> 'in_review'::ticket_status THEN
        WITH closed AS (
            UPDATE projects.stage_submissions ss
            SET status = CASE WHEN NEW.status = 'completed'::ticket_status
                              THEN 'accepted' ELSE 'revisions_requested' END,
                reviewed_by = COALESCE(ss.reviewed_by, auth.uid()),
                reviewed_at = COALESCE(ss.reviewed_at, now()),
                updated_at = now()
            WHERE ss.ticket_id = NEW.id
                AND ss.status = 'pending_review'
            RETURNING ss.id
        )
        UPDATE projects.stage_revision_requests r
           SET status = 'cancelled'
          FROM closed
         WHERE r.submission_id = closed.id AND r.status = 'awaiting_payment';
        RETURN NULL;
    END IF;

    -- Otherwise only act on the transition *into* Review.
    IF NEW.status <> 'in_review'::ticket_status OR OLD.status = 'in_review'::ticket_status THEN
        RETURN NULL;
    END IF;

    -- Need a stage to file against and an assignee to attribute the deliverable to.
    IF NEW.current_stage_id IS NULL OR NEW.current_assignee_id IS NULL THEN
        RAISE LOG '[KANBAN_TRIGGER] review->ledger skipped ticket=% stage=% assignee=% (missing context)',
            NEW.id, NEW.current_stage_id, NEW.current_assignee_id;
        RETURN NULL;
    END IF;

    -- Idempotent with projects.submit_deliverable: skip when a pending submission already exists.
    IF EXISTS (
        SELECT 1 FROM projects.stage_submissions ss
        WHERE ss.ticket_id = NEW.id
            AND ss.project_stage_id = NEW.current_stage_id
            AND ss.status = 'pending_review'
    ) THEN
        RAISE LOG '[KANBAN_TRIGGER] review->ledger skipped ticket=% (pending submission exists)', NEW.id;
        RETURN NULL;
    END IF;

    -- Numbered at insert, under the stage's numbering lock (trg_assign_submission_number, PM-WP9).
    INSERT INTO projects.stage_submissions
        (project_stage_id, ticket_id, submitted_by, title, description, checked_item_ids, status, sent_at)
    VALUES
        (NEW.current_stage_id, NEW.id, NEW.current_assignee_id,
         'Review: ' || NEW.title, '{}'::jsonb, '[]'::jsonb, 'pending_review', now())
    RETURNING number INTO v_number;

    RAISE LOG '[KANBAN_TRIGGER] review->ledger created submission for ticket=% stage=% number=%',
        NEW.id, NEW.current_stage_id, v_number;

    RETURN NULL;
END;
$$;

-- #endregion

-- #region 2. move_ticket — guarded column transition + milestone hook
-- Moves a ticket to a new column (and optionally a new stage). Guards:
--   • Any transition        -> caller must have project access (has_project_access).
--   • -> Done (completed)    -> caller must additionally hold review authority (can_review_project):
--                              a freelancer cannot self-confirm milestone delivery / release escrow.
--   • A claimed ticket       -> projects.fn_assert_ticket_move (Decision #293): only its assignee or
--                              review authority moves it; the assignee only between To do, In
--                              progress and In review; review authority not while it is claimed or
--                              in progress (#94); nobody into claimed, cancelled or reported_hidden.
--                              Checked here because this function is a definer and RLS never sees
--                              its write; a direct PostgREST statement meets the same rule in
--                              trg_ticket_immutability_guard.
--   • -> claimed / in_progress / in_review from outside work -> an escrow must be held: the
--                              no-hold-no-work gate in trg_ticket_escrow_sync raises PF402 (#165).
--   • p_clear_stage          -> the New lane: a move into `backlog` that takes the ticket out of its
--                              stage, open only to a ticket nobody has claimed (Decision #421).
--                              Without it a move that names no stage keeps the one it has.
-- The status write cascades through the existing ticket triggers (escrow release on completed,
-- submission ledger on in_review). Every move that changes the status or the stage is written to
-- projects.ticket_history for the timeline; a move to where the ticket already is writes nothing.
--
-- p_sort_order carries the card's new position within its destination lane, and is DEFAULTED so the
-- three-argument call sites that predate it keep resolving to this same function. It is honoured
-- only for a move into `backlog`: projects.fn_ticket_ordering_guard RAISES on any sort_order change
-- outside that lane, because every other column is ordered by updated_at rather than by hand, so
-- forwarding a position there would turn an ordinary drag into an error the board cannot explain.
--
-- p_expected_updated_at is the ticket's `updated_at` as the mover's board last read it (DL S8). When
-- it is given and the row has changed since, the move is refused with SQLSTATE 'PS409' — a drag made
-- on a stale board must not silently overwrite a move made elsewhere. NULL keeps last-writer-wins for
-- callers that hold no reading of the row.
--
-- p_clear_stage is the New lane's own argument rather than a meaning read into a NULL stage, because
-- a two-argument move into `backlog` has always kept the ticket in its stage. Adding a defaulted
-- parameter changes the signature, so the five-argument form is dropped by name; every existing call
-- still resolves against this one.
DROP FUNCTION IF EXISTS projects.move_ticket (uuid, ticket_status, uuid, integer, timestamptz);

CREATE OR REPLACE FUNCTION projects.move_ticket(
    p_ticket_id   uuid,
    p_to_status   ticket_status,
    p_to_stage_id uuid DEFAULT NULL,
    p_sort_order  integer DEFAULT NULL,
    p_expected_updated_at timestamptz DEFAULT NULL,
    p_clear_stage boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, projects, finance, org, auth
AS $$
DECLARE
    v_actor      uuid := auth.uid();
    v_project    uuid;
    v_assignee   uuid;
    v_from_status ticket_status;
    v_from_stage uuid;
    v_to_stage   uuid;
    v_updated_at timestamptz;
    v_result     jsonb;
    v_started_at timestamptz := clock_timestamp();
BEGIN
    RAISE LOG '[KANBAN_API] move_ticket begin ts=% actor=% ticket=% target=% stage=%',
        v_started_at, v_actor, p_ticket_id, p_to_status, p_to_stage_id;

    SELECT t.project_id, t.current_assignee_id, t.status, t.current_stage_id, t.updated_at
        INTO v_project, v_assignee, v_from_status, v_from_stage, v_updated_at
    FROM projects.tickets t WHERE t.id = p_ticket_id
    FOR UPDATE;

    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.has_project_access(v_project) THEN
        RAISE EXCEPTION 'You do not have access to this ticket.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- A live dispute freezes the ticket's work until it settles (Decision #549).
    IF finance.fn_ticket_has_live_dispute(p_ticket_id) THEN
        RAISE EXCEPTION 'This ticket is in a dispute; it moves again once the dispute settles.'
            USING ERRCODE = 'PD409';
    END IF;

    -- After the access check, so a stranger learns nothing about when the row last changed. Compared
    -- to the millisecond: the board carries the timestamp through JSON, which keeps three places.
    IF p_expected_updated_at IS NOT NULL
        AND date_trunc('milliseconds', v_updated_at) <> date_trunc('milliseconds', p_expected_updated_at) THEN
        RAISE EXCEPTION 'This ticket changed since your board loaded it. Refresh and try again.'
            USING ERRCODE = 'PS409';
    END IF;

    -- Milestone-delivery authority: only the client/owner may drop a card into Done (releases escrow).
    IF p_to_status = 'completed'::ticket_status AND NOT projects.can_review_project(v_project) THEN
        RAISE WARNING '[KANBAN_API] denied actor=% cannot confirm delivery on project=%', v_actor, v_project;
        RAISE EXCEPTION 'Only the client/owner may move a ticket to Done (confirm milestone delivery).'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_clear_stage AND p_to_status IS DISTINCT FROM 'backlog'::ticket_status THEN
        RAISE EXCEPTION 'Only the New backlog takes a ticket out of its stage.'
            USING ERRCODE = 'check_violation';
    END IF;
    v_to_stage := CASE WHEN p_clear_stage THEN NULL ELSE COALESCE(p_to_stage_id, v_from_stage) END;
    IF p_to_stage_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM projects.project_stages ps WHERE ps.id = p_to_stage_id AND ps.project_id = v_project) THEN
        RAISE EXCEPTION 'Stage % does not belong to project %.', p_to_stage_id, v_project USING ERRCODE = 'check_violation';
    END IF;

    PERFORM projects.fn_assert_ticket_move(v_project, v_assignee, v_from_status, p_to_status,
        v_from_stage, v_to_stage);

    -- The New backlog is the stage-less lane (Decision #421). A ticket nobody has claimed or delivered
    -- against leaves its stage for it, paid or not: a fully paid ticket stays paid there and a per-stage
    -- one reads unpaid. Claimed work keeps its stage, because its hold, its price and its delivery are
    -- all reckoned against the stage it sits in.
    IF p_clear_stage AND v_from_stage IS NOT NULL AND (
        v_assignee IS NOT NULL
        OR EXISTS (SELECT 1 FROM projects.tickets t WHERE t.id = p_ticket_id AND t.claimed_at IS NOT NULL)
        OR EXISTS (SELECT 1 FROM projects.stage_submissions s WHERE s.ticket_id = p_ticket_id)
    ) THEN
        RAISE EXCEPTION 'Only a ticket nobody has claimed goes back to New.'
            USING ERRCODE = 'check_violation';
    END IF;

    UPDATE projects.tickets
    SET status = p_to_status,
        current_stage_id = v_to_stage,
        sort_order = CASE
            WHEN p_sort_order IS NOT NULL AND p_to_status = 'backlog'::ticket_status THEN p_sort_order
            ELSE sort_order
        END,
        updated_at = now()
    WHERE id = p_ticket_id;

    -- Who may move it is settled above and by the ticket guards the write just fired; then where. A
    -- ticket enters only the stages it lists (Decision #428, the board's lock), and this refusal rolls the
    -- write back with it. One listing none goes anywhere; staying in its own stage is no move.
    IF p_to_stage_id IS NOT NULL AND p_to_stage_id IS DISTINCT FROM v_from_stage AND EXISTS (
        SELECT 1 FROM projects.tickets t
         WHERE t.id = p_ticket_id
           AND jsonb_typeof(t.required_stages) = 'array' AND jsonb_array_length(t.required_stages) > 0
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t.required_stages) e
                            WHERE e->>'stage_id' = p_to_stage_id::text)
    ) THEN
        RAISE EXCEPTION 'This ticket doesn''t include this stage.' USING ERRCODE = 'check_violation';
    END IF;

    -- Timeline entry for the move. A move to where the ticket already is (a save that re-asserts its
    -- lane) records nothing, so the log never repeats "moved it to New" for a ticket that stayed put.
    IF v_from_status IS DISTINCT FROM p_to_status OR v_from_stage IS DISTINCT FROM v_to_stage THEN
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
        VALUES
            (p_ticket_id, v_actor,
             CASE WHEN v_from_stage IS DISTINCT FROM v_to_stage THEN 'stage_moved' ELSE 'status_changed' END,
             v_from_stage, v_to_stage, v_from_status, p_to_status,
             jsonb_build_object('from_status', v_from_status, 'to_status', p_to_status));
    END IF;

    -- Milestone-delivery hook on Done.
    IF p_to_status = 'completed'::ticket_status THEN
        INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
        VALUES (
            v_project, v_actor, 'milestone_confirmed',
            jsonb_build_object('ticket_id', p_ticket_id, 'stage_id', v_to_stage),
            'projects.tickets', p_ticket_id
        );
        RAISE LOG '[KANBAN_API] milestone confirmed ticket=% by actor=% (escrow released via sync trigger)',
            p_ticket_id, v_actor;
    END IF;

    SELECT to_jsonb(t.*) INTO v_result FROM projects.tickets t WHERE t.id = p_ticket_id;

    RAISE LOG '[KANBAN_API] move_ticket ok ticket=% % -> % duration_ms=%',
        p_ticket_id, v_from_status, p_to_status,
        round(extract(epoch FROM (clock_timestamp() - v_started_at)) * 1000, 2);

    RETURN v_result;
END;
$$;

-- #region The due-date agreement (PM-WP6 step 6; Decision #338, ruling P5 (c); Decision #596 (b), (c))
-- Once a ticket is claimed its dates are its terms, and neither side moves one alone: one side proposes,
-- the other accepts or declines. A proposal moves ONE stage's date (`required_stages[].due_at`), so the
-- ticket's own `due_date` stays derived from its stages (fn_enforce_ticket_due_date, #414); a ticket dated
-- only as a whole (no stage dates) gets a proposal that names no stage and moves its `due_date`. The two
-- sides are the ticket's assignee and the client side that manages the project: its owner or client
-- person, or a member of the paying business holding `manage_projects` (projects.fn_business_actor_can,
-- the same set that moves a claimed ticket, #596 (a), (c)); a plain member reads a proposal but neither
-- makes nor answers one. One live proposal per ticket, while the ticket is claimed work (To do, Claimed, In
-- progress or In review with an assignee); it lapses when the ticket leaves those states or changes hands (projects.fn_ticket_claim_before). An unclaimed ticket's date
-- stays the client's to edit.

-- The client side of a claimed ticket who may move it and answer its freelancer's date proposal: the
-- owner or client person, and every active member of the paying business holding `manage_projects`, never
-- the ticket's own assignee. Internal.
CREATE OR REPLACE FUNCTION projects.fn_ticket_client_movers(p_ticket_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT ARRAY(
        SELECT DISTINCT x.uid
          FROM (
              SELECT COALESCE(p.client_user_id, p.owner_user_id) AS uid, t.current_assignee_id AS worker
                FROM projects.tickets t
                JOIN projects.projects p ON p.id = t.project_id
               WHERE t.id = p_ticket_id
              UNION
              SELECT m.user_id, t.current_assignee_id
                FROM projects.tickets t
                JOIN projects.projects p ON p.id = t.project_id
                JOIN org.business_members m ON m.business_id = p.client_business_id AND m.status = 'active'
               WHERE t.id = p_ticket_id
                 AND 'manage_projects'::org.workspace_capability
                     = ANY (org.fn_member_capabilities('business', p.client_business_id, m.user_id))
          ) x
         WHERE x.uid IS NOT NULL AND x.uid IS DISTINCT FROM x.worker
         ORDER BY x.uid);
$$;

-- Propose a new due date for a claimed ticket: `p_stage_id` names the stage whose date moves (NULL on a
-- ticket dated only as a whole), `p_due_date` the date, `p_note` an optional reason (500 characters at
-- most). Made by the assignee or the client side that manages the project, never by one person on both
-- sides (they change the date directly). Refuses 42501 for anyone else, 55000 for a ticket nobody is
-- working or a project without due dates, PS409 while a proposal waits, PD409 under a live dispute, 22023
-- for a past date, a missing or foreign stage, or the date it already has. Tells the other side
-- (`ticket.due_date_proposed`) and writes a `due_date_proposed` history row. Returns the proposal.
CREATE OR REPLACE FUNCTION projects.propose_ticket_due_date(
    p_ticket_id uuid,
    p_stage_id uuid,
    p_due_date date,
    p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    t record;
    v_payee boolean;
    v_client boolean;
    v_staged boolean;
    v_current date;
    v_note text := NULLIF(pg_catalog.btrim(p_note), '');
    v_href text;
    v_recipients uuid[];
    v_recipient uuid;
    v_proposal jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to propose a date.' USING ERRCODE = '42501';
    END IF;
    SELECT tk.id, tk.project_id, tk.title, tk.slug, tk.status, tk.current_assignee_id, tk.due_date,
           tk.due_date_proposed_at,
           CASE WHEN pg_catalog.jsonb_typeof(tk.required_stages) = 'array' THEN tk.required_stages
                ELSE '[]'::jsonb END AS stages,
           p.slug AS project_slug,
           (p.allow_deadline_bonuses
               OR (p.source_blueprint_id IS NOT NULL AND p.format = 'one_off'::public.project_format)) AS dates_allowed
      INTO t
      FROM projects.tickets tk
      JOIN projects.projects p ON p.id = tk.project_id
     WHERE tk.id = p_ticket_id
       FOR UPDATE OF tk;
    IF NOT FOUND OR NOT projects.has_project_access(t.project_id) THEN
        RAISE EXCEPTION 'Ticket not found.' USING ERRCODE = 'no_data_found';
    END IF;

    v_payee := v_uid = t.current_assignee_id;
    v_client := projects.fn_business_actor_can(t.project_id, 'manage_projects'::org.workspace_capability);
    IF NOT v_payee AND NOT v_client THEN
        RAISE EXCEPTION 'Only the freelancer working this ticket or the client''s project managers propose its date.'
            USING ERRCODE = '42501';
    END IF;
    IF t.current_assignee_id IS NULL
        OR t.status NOT IN ('todo'::public.ticket_status, 'claimed'::public.ticket_status,
                            'in_progress'::public.ticket_status, 'in_review'::public.ticket_status) THEN
        RAISE EXCEPTION 'A date is agreed while a freelancer works the ticket; before the claim the client sets it.'
            USING ERRCODE = '55000';
    END IF;
    IF v_payee AND v_client THEN
        RAISE EXCEPTION 'You are on both sides of this ticket; change its date directly.'
            USING ERRCODE = '55000';
    END IF;
    IF NOT t.dates_allowed THEN
        RAISE EXCEPTION 'This project''s finance settings carry no due dates.' USING ERRCODE = '55000';
    END IF;
    IF finance.fn_ticket_has_live_dispute(p_ticket_id) THEN
        RAISE EXCEPTION 'This ticket is in a dispute; its date can change once the dispute settles.'
            USING ERRCODE = 'PD409';
    END IF;
    IF t.due_date_proposed_at IS NOT NULL THEN
        RAISE EXCEPTION 'A date proposal is already waiting for an answer on this ticket.'
            USING ERRCODE = 'PS409';
    END IF;
    IF p_due_date IS NULL OR p_due_date < (pg_catalog.now() AT TIME ZONE 'UTC')::date THEN
        RAISE EXCEPTION 'Propose a date from today on.' USING ERRCODE = '22023';
    END IF;
    IF v_note IS NOT NULL AND pg_catalog.char_length(v_note) > 500 THEN
        RAISE EXCEPTION 'Keep the note to 500 characters.' USING ERRCODE = '22023';
    END IF;

    v_staged := EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(t.stages) e
                         WHERE NULLIF(e->>'due_at', '') IS NOT NULL);
    IF v_staged THEN
        IF p_stage_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(t.stages) e WHERE e->>'stage_id' = p_stage_id::text
        ) THEN
            RAISE EXCEPTION 'Name the stage of this ticket whose date moves.' USING ERRCODE = '22023';
        END IF;
        SELECT (NULLIF(e->>'due_at', ''))::date INTO v_current
          FROM pg_catalog.jsonb_array_elements(t.stages) e
         WHERE e->>'stage_id' = p_stage_id::text
         LIMIT 1;
    ELSE
        IF p_stage_id IS NOT NULL THEN
            RAISE EXCEPTION 'This ticket is dated as a whole; propose its date without a stage.'
                USING ERRCODE = '22023';
        END IF;
        v_current := (t.due_date AT TIME ZONE 'UTC')::date;
    END IF;
    IF v_current IS NOT DISTINCT FROM p_due_date THEN
        RAISE EXCEPTION 'That is already its date.' USING ERRCODE = '22023';
    END IF;

    UPDATE projects.tickets
       SET due_date_proposed = p_due_date,
           due_date_proposed_stage_id = CASE WHEN v_staged THEN p_stage_id END,
           due_date_proposed_by = v_uid,
           due_date_proposed_at = pg_catalog.now(),
           due_date_proposed_note = v_note
     WHERE id = p_ticket_id;

    v_proposal := pg_catalog.jsonb_build_object(
        'ticket_id', p_ticket_id, 'stage_id', CASE WHEN v_staged THEN p_stage_id END,
        'from', v_current, 'to', p_due_date, 'note', v_note, 'proposed_by', v_uid,
        'side', CASE WHEN v_payee THEN 'freelancer' ELSE 'client' END);
    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_status, new_status, changes)
    VALUES (p_ticket_id, v_uid, 'due_date_proposed', t.status, t.status, v_proposal);

    v_href := '/projects/' || t.project_slug || '/board?tkv=' || t.slug;
    v_recipients := CASE WHEN v_payee THEN projects.fn_ticket_client_movers(p_ticket_id)
                         ELSE ARRAY[t.current_assignee_id] END;
    FOREACH v_recipient IN ARRAY v_recipients LOOP
        CONTINUE WHEN v_recipient IS NULL OR v_recipient = v_uid;
        PERFORM comms.fn_notify(
            v_recipient, 'ticket.due_date_proposed', 'New date proposed',
            pg_catalog.format('%s proposes %s for "%s"%s. Accept or decline it from the ticket.',
                CASE WHEN v_payee THEN 'The freelancer' ELSE 'The client' END,
                pg_catalog.to_char(p_due_date, 'FMDD Mon YYYY'), t.title,
                CASE WHEN v_current IS NULL THEN '' ELSE ' (now ' || pg_catalog.to_char(v_current, 'FMDD Mon YYYY') || ')' END),
            'projects.tickets', p_ticket_id, v_proposal, v_uid,
            'project', t.project_id, NULL, v_href);
    END LOOP;

    RETURN v_proposal;
END;
$$;

-- Answer the date proposal waiting on a claimed ticket: accept writes the date (the stage's
-- `required_stages[].due_at`, or the ticket's `due_date` when it is dated as a whole), declining leaves
-- it as it was; either clears the proposal, writes a `due_date_agreed` or `due_date_declined` history
-- row and tells the proposer (`ticket.due_date_answered`). Only the OTHER side answers: the client side
-- that manages the project answers its freelancer, the freelancer answers the client. An accepted date
-- re-stamps the deadline each held escrow on that stage (every one, on a ticket dated as a whole) is
-- judged against (finance.fn_stamp_bonus_deadline; Decision #572 (c), #578 flag (b)). The date is written
-- under the transaction-local `projects.due_date_agreement` setting, the one path the claimed-terms
-- freeze in fn_ticket_immutability_guard admits. Refuses 42501 for anyone else, 55000 when nothing waits
-- or the named stage left the ticket, PD409 under a live dispute. Returns the outcome.
CREATE OR REPLACE FUNCTION projects.answer_ticket_due_date(p_ticket_id uuid, p_accept boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    t record;
    v_by_payee boolean;
    v_payee boolean;
    v_client boolean;
    v_escrow uuid;
    v_from date;
    v_outcome jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to answer a date proposal.' USING ERRCODE = '42501';
    END IF;
    IF p_accept IS NULL THEN
        RAISE EXCEPTION 'Accept or decline the proposal.' USING ERRCODE = '22023';
    END IF;
    SELECT tk.id, tk.project_id, tk.title, tk.slug, tk.status, tk.current_assignee_id, tk.due_date,
           tk.due_date_proposed, tk.due_date_proposed_stage_id, tk.due_date_proposed_by,
           tk.due_date_proposed_at, tk.due_date_proposed_note,
           CASE WHEN pg_catalog.jsonb_typeof(tk.required_stages) = 'array' THEN tk.required_stages
                ELSE '[]'::jsonb END AS stages,
           p.slug AS project_slug
      INTO t
      FROM projects.tickets tk
      JOIN projects.projects p ON p.id = tk.project_id
     WHERE tk.id = p_ticket_id
       FOR UPDATE OF tk;
    IF NOT FOUND OR NOT projects.has_project_access(t.project_id) THEN
        RAISE EXCEPTION 'Ticket not found.' USING ERRCODE = 'no_data_found';
    END IF;

    v_payee := v_uid = t.current_assignee_id;
    v_client := projects.fn_business_actor_can(t.project_id, 'manage_projects'::org.workspace_capability);
    IF t.due_date_proposed_at IS NULL THEN
        IF NOT v_payee AND NOT v_client THEN
            RAISE EXCEPTION 'Only the other side of this ticket answers its date proposal.' USING ERRCODE = '42501';
        END IF;
        RAISE EXCEPTION 'There is no date proposal waiting on this ticket.' USING ERRCODE = '55000';
    END IF;
    v_by_payee := t.due_date_proposed_by IS NOT DISTINCT FROM t.current_assignee_id;
    IF (v_by_payee AND (NOT v_client OR v_payee)) OR (NOT v_by_payee AND NOT v_payee)
        OR v_uid IS NOT DISTINCT FROM t.due_date_proposed_by THEN
        RAISE EXCEPTION '%', CASE WHEN v_by_payee
                THEN 'The client''s project managers answer the freelancer''s date proposal.'
                ELSE 'The freelancer working this ticket answers the client''s date proposal.' END
            USING ERRCODE = '42501';
    END IF;
    IF finance.fn_ticket_has_live_dispute(p_ticket_id) THEN
        RAISE EXCEPTION 'This ticket is in a dispute; its date can change once the dispute settles.'
            USING ERRCODE = 'PD409';
    END IF;

    IF t.due_date_proposed_stage_id IS NOT NULL THEN
        SELECT (NULLIF(e->>'due_at', ''))::date INTO v_from
          FROM pg_catalog.jsonb_array_elements(t.stages) e
         WHERE e->>'stage_id' = t.due_date_proposed_stage_id::text
         LIMIT 1;
        IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(t.stages) e
                        WHERE e->>'stage_id' = t.due_date_proposed_stage_id::text) THEN
            RAISE EXCEPTION 'The proposal names a stage this ticket no longer runs through.' USING ERRCODE = '55000';
        END IF;
    ELSE
        v_from := (t.due_date AT TIME ZONE 'UTC')::date;
    END IF;
    v_outcome := pg_catalog.jsonb_build_object(
        'ticket_id', p_ticket_id, 'stage_id', t.due_date_proposed_stage_id, 'from', v_from,
        'to', t.due_date_proposed, 'note', t.due_date_proposed_note, 'proposed_by', t.due_date_proposed_by,
        'accepted', p_accept);

    IF p_accept THEN
        PERFORM pg_catalog.set_config('projects.due_date_agreement', p_ticket_id::text, true);
        IF t.due_date_proposed_stage_id IS NOT NULL THEN
            UPDATE projects.tickets
               SET required_stages = (
                       SELECT pg_catalog.jsonb_agg(
                                  CASE WHEN x.e->>'stage_id' = t.due_date_proposed_stage_id::text
                                       THEN x.e || pg_catalog.jsonb_build_object(
                                                'due_at', pg_catalog.to_char(t.due_date_proposed, 'YYYY-MM-DD'))
                                       ELSE x.e END
                                  ORDER BY x.ord)
                         FROM pg_catalog.jsonb_array_elements(t.stages) WITH ORDINALITY AS x(e, ord)),
                   due_date_proposed = NULL, due_date_proposed_stage_id = NULL, due_date_proposed_by = NULL,
                   due_date_proposed_at = NULL, due_date_proposed_note = NULL
             WHERE id = p_ticket_id;
        ELSE
            UPDATE projects.tickets
               SET due_date = t.due_date_proposed::timestamp AT TIME ZONE 'UTC',
                   due_date_proposed = NULL, due_date_proposed_stage_id = NULL, due_date_proposed_by = NULL,
                   due_date_proposed_at = NULL, due_date_proposed_note = NULL
             WHERE id = p_ticket_id;
        END IF;
        PERFORM pg_catalog.set_config('projects.due_date_agreement', '', true);

        FOR v_escrow IN
            SELECT e.id FROM finance.escrows e
             WHERE e.ticket_id = p_ticket_id AND e.status = 'held'
               AND (t.due_date_proposed_stage_id IS NULL OR e.project_stage_id = t.due_date_proposed_stage_id)
             ORDER BY e.id
        LOOP
            PERFORM finance.fn_stamp_bonus_deadline(v_escrow);
        END LOOP;
    ELSE
        UPDATE projects.tickets
           SET due_date_proposed = NULL, due_date_proposed_stage_id = NULL, due_date_proposed_by = NULL,
               due_date_proposed_at = NULL, due_date_proposed_note = NULL
         WHERE id = p_ticket_id;
    END IF;

    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_status, new_status, changes)
    VALUES (p_ticket_id, v_uid, CASE WHEN p_accept THEN 'due_date_agreed' ELSE 'due_date_declined' END,
            t.status, t.status, v_outcome);

    IF t.due_date_proposed_by IS NOT NULL THEN
        PERFORM comms.fn_notify(
            t.due_date_proposed_by, 'ticket.due_date_answered',
            CASE WHEN p_accept THEN 'Date agreed' ELSE 'Date declined' END,
            CASE WHEN p_accept
                 THEN pg_catalog.format('%s is now the date for "%s".',
                          pg_catalog.to_char(t.due_date_proposed, 'FMDD Mon YYYY'), t.title)
                 ELSE pg_catalog.format('Your proposed date for "%s" was declined; it stays %s.', t.title,
                          COALESCE(pg_catalog.to_char(v_from, 'FMDD Mon YYYY'), 'undated')) END,
            'projects.tickets', p_ticket_id, v_outcome, v_uid,
            'project', t.project_id, NULL, '/projects/' || t.project_slug || '/board?tkv=' || t.slug);
    END IF;

    RETURN v_outcome;
END;
$$;
-- #endregion

-- Reworked self-claim (supersedes 0115): a freelancer may only self-claim when the stage is in
-- 'open_pull' mode, or accept the ticket a manual stage's client pinned to them (Decision #547); every
-- other mode routes work through the owner/system RPCs. Capacity is
-- always enforced. Returns the held escrow's id, or NULL when the hold was refused: the claim did not
-- happen and the ticket is now Needs funding (fn_assign_ticket_core, Decision #165).
--
-- A self-claim only: the caller must be signed in, be the assignee, and have access to the ticket's
-- project, because the claim takes an escrow hold on the client's wallet. Pinning someone else is
-- projects.assign_ticket_manual (review authority).
--
-- A paid claim (an escrow held, on any project but a personal one, whose owner alone works it) asks for
-- the IP Transfer Deed at the version in effect, once per version (LG3), after every other gate has
-- passed, so a refusal for any other reason is said first: `p_legal` carries the version the dialog
-- showed, and an unaccepted deed unwinds the claim whole. A hold the client cannot fund asks nothing.
--
-- `p_estimated_delivery_at` is the claimant's optional estimate of when they will deliver (Decision
-- #597 (B), PM-WP5b): after the claim, shown to the client, and read by the Reliability Index's estimate
-- accuracy. It is written only when the claim happened; a claim without one counts neither way.
CREATE OR REPLACE FUNCTION projects.claim_ticket(
    p_ticket_id uuid,
    p_assignee_id uuid,
    p_legal jsonb DEFAULT NULL,
    p_estimated_delivery_at timestamptz DEFAULT NULL
)
RETURNS uuid AS $$
DECLARE
    v_actor   uuid := auth.uid();
    v_project uuid;
    v_stage   uuid;
    v_mode    projects.assignment_routing_mode;
    v_escrow  uuid;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to claim a ticket.' USING ERRCODE = '42501';
    END IF;

    IF p_assignee_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'You can only claim a ticket for yourself; the project owner assigns it to anyone else.'
            USING ERRCODE = '42501';
    END IF;

    IF p_estimated_delivery_at IS NOT NULL AND p_estimated_delivery_at <= now() THEN
        RAISE EXCEPTION 'Your expected delivery date has to be after you claim the ticket.'
            USING ERRCODE = '22023';
    END IF;

    SELECT project_id, current_stage_id INTO v_project, v_stage FROM projects.tickets WHERE id = p_ticket_id;
    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found';
    END IF;

    IF NOT projects.has_project_access(v_project) THEN
        RAISE EXCEPTION 'You are not a participant of this project.' USING ERRCODE = '42501';
    END IF;
    -- A live dispute freezes the ticket's work until it settles (Decision #549).
    IF finance.fn_ticket_has_live_dispute(p_ticket_id) THEN
        RAISE EXCEPTION 'This ticket is in a dispute; it can be claimed once the dispute settles.'
            USING ERRCODE = 'PD409';
    END IF;
    -- A ticket whose last Fair Exit is still inside its contest window holds that exit's money (PM-WP4a,
    -- Decision #594): a new claim would hold a second escrow beside it, so it waits for the window.
    IF projects.fn_ticket_has_live_fair_exit_window(p_ticket_id) THEN
        RAISE EXCEPTION 'This ticket''s last Fair Exit is still settling; it can be claimed once its contest window closes.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    IF v_stage IS NOT NULL THEN
        SELECT assignment_mode INTO v_mode FROM projects.project_stages WHERE id = v_stage;
    END IF;
    v_mode := COALESCE(v_mode, 'open_pull'::projects.assignment_routing_mode);

    -- On a manual stage the client's pin names who may take the ticket, and this claim is that
    -- person's acceptance (Decision #547): every gate below still applies to it.
    IF v_mode <> 'open_pull'::projects.assignment_routing_mode
        AND NOT (v_mode = 'manual'::projects.assignment_routing_mode
            AND (SELECT t.pinned_assignee_id FROM projects.tickets t WHERE t.id = p_ticket_id) IS NOT DISTINCT FROM v_actor) THEN
        RAISE EXCEPTION 'This stage uses % assignment; tickets here are routed by the project owner, not self-claimed.',
            replace(v_mode::text, '_', ' ')
            USING ERRCODE = 'check_violation';
    END IF;

    -- The backlog belongs to the stage's roster (PRODUCT_SPEC §The Claim-and-Commit Protocol):
    -- project access alone would let a freelancer hired on one stage claim, and hold the client's
    -- money for, work on another. A live seat is the claimant's own or an accepted team's they are
    -- an active member of; a released, completed or unfunded seat is not one.
    IF NOT projects.fn_holds_live_seat(v_stage, v_actor) THEN
        RAISE EXCEPTION 'You are not hired on this ticket''s stage, so you cannot claim it.'
            USING ERRCODE = '42501';
    END IF;

    v_escrow := projects.fn_assign_ticket_core(p_ticket_id, p_assignee_id, true);
    IF v_escrow IS NOT NULL AND NOT projects.fn_is_personal_project(v_project) THEN
        PERFORM org.fn_require_legal_acceptance('ip-transfer-deed', p_legal);
    END IF;
    IF p_estimated_delivery_at IS NOT NULL THEN
        UPDATE projects.tickets t
           SET estimated_delivery_at = p_estimated_delivery_at
         WHERE t.id = p_ticket_id AND t.current_assignee_id = v_actor;
    END IF;
    RETURN v_escrow;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, projects, finance, org, security, auth;
