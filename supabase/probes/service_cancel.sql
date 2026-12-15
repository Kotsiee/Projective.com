-- =============================================================================================
-- Probe: a bought service is activated by its money and cancelled by settling it (Decision #456).
--
-- A team's Pipeline service, bought by an individual: Publish is not the seller's (set_project_status
-- refuses them), the first held escrow moves the draft to active, and cancelling is the client's,
-- through projects.cancel_service only. That door settles before it cancels: an unclaimed prepaid
-- ticket and a later-stage reservation come back whole at once; a claimed ticket ends under Fair Exit
-- at the higher of the tier chosen for its stage and its floor (projects.fn_fair_exit_floor; a ticket
-- claimed but never started on a stage with no clock floors at 0, `nothing_delivered`), and its escrow
-- stays held, owned by a 48-hour contest window, until projects.fn_settle_fair_exit_windows pays its
-- team that share (Decision #594, PM-WP4a). Every hold carries the client's 3.5% service fee, which comes
-- back with whatever was not earned (Decision #764). The open tickets and stages close at once, the service
-- lands Cancelled with the window still open, and once it settles every unit of money that was held
-- lands somewhere. A plain cancel or archive is refused while anything is held, and an ended service
-- takes no new escrow.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a seeded local DB:
--   deno task test:probes service_cancel
--
-- Conservation is the identity's (finance.v_conservation_identity, FBP DB16): the cancellation, and the
-- window's settlement after it, leave every currency's imbalance where it was, measured after the
-- fixture's own credit.
-- =============================================================================================

BEGIN;

-- The public-copy doors are the service role's since T&S SN4 (#621 (C)): these shims call each for
-- auth.uid(), as the write service does, so the checks below run unchanged.
CREATE FUNCTION pg_temp.instantiate_service_blueprint(p_blueprint_id uuid, p_intake jsonb DEFAULT '{}'::jsonb, p_currency text DEFAULT NULL, p_idempotency_key text DEFAULT NULL, p_title text DEFAULT NULL, p_brief text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $shim$
DECLARE v_role text := pg_catalog.current_setting('role'); v_out jsonb;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v_out := marketplace.instantiate_service_blueprint(auth.uid(), p_blueprint_id, p_intake, p_currency, p_idempotency_key, p_title, p_brief);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v_out;
END $shim$;
GRANT EXECUTE ON FUNCTION pg_temp.instantiate_service_blueprint(uuid, jsonb, text, text, text, text) TO PUBLIC;


-- What an escrow paid out and what it refunded. Paid: every earned credit that names it, to any wallet
-- but its payer's, whether still in the pending window (finance.pending_releases) or already in the
-- ledger (a matured row's transaction is counted once). Refunded: credits to its payer's wallet. Its
-- fees are escrows.platform_fee_cents (the commission) and client_fee_earned_cents (the service fee).
CREATE FUNCTION pg_temp.sc_payer_wallet(p_escrow uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$
    SELECT w.id FROM finance.escrows e
      JOIN finance.wallets w
        ON w.owner_type = finance.fn_escrow_payer_wallet_type(e.payer_business_id, e.payer_user_id)
       AND w.owner_id = COALESCE(e.payer_business_id, e.payer_user_id) AND w.currency = e.currency
     WHERE e.id = p_escrow;
$$;
CREATE FUNCTION pg_temp.sc_paid(p_escrow uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
    SELECT (COALESCE((SELECT SUM(pr.amount_cents) FROM finance.pending_releases pr
                       WHERE pr.escrow_id = p_escrow), 0)
          + COALESCE((SELECT SUM(t.amount_cents) FROM finance.transactions t
                       WHERE t.ref_table = 'escrows' AND t.ref_id = p_escrow AND t.direction = 'credit'
                         AND t.wallet_id IS DISTINCT FROM pg_temp.sc_payer_wallet(p_escrow)
                         AND NOT EXISTS (SELECT 1 FROM finance.pending_releases pr
                                          WHERE pr.transaction_id = t.id)), 0))::bigint;
$$;
CREATE FUNCTION pg_temp.sc_refunded(p_escrow uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(t.amount_cents), 0)::bigint FROM finance.transactions t
     WHERE t.ref_table = 'escrows' AND t.ref_id = p_escrow AND t.direction = 'credit'
       AND t.wallet_id = pg_temp.sc_payer_wallet(p_escrow);
$$;
-- One tier's quote out of a preview's five.
CREATE FUNCTION pg_temp.sc_tier(p_tiers jsonb, p_tier integer) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
    SELECT q FROM jsonb_array_elements(p_tiers) q WHERE (q->>'tier')::integer = p_tier;
$$;

DO $$
DECLARE
    v_bp uuid;
    v_seller uuid;
    v_team uuid;
    v_member uuid;
    v_buyer uuid;
    v_stranger uuid;
    v_project uuid;
    v_currency text;
    v_wallet_type text;
    v_s1 uuid;
    v_s2 uuid;
    v_s3 uuid;
    v_t1 uuid;
    v_t2 uuid;
    v_t3 uuid;
    v_t4 uuid;
    v_out jsonb;
    v_preview jsonb;
    v_claimed_price bigint;
    v_expected_return bigint;
    v_held_before bigint;
    v_escrows uuid[];
    v_imbalance jsonb;
    v_before bigint;
    v_after bigint;
    v_status project_status;
    v_detail text;
    v_n integer;
BEGIN
    -- #region 0. Fixtures (as postgres)
    SELECT sb.id, sb.freelancer_profile_id, sb.owner_team_id INTO v_bp, v_seller, v_team
      FROM marketplace.service_blueprints sb
     WHERE sb.delivery_model = 'pipeline' AND sb.is_published AND sb.owner_team_id IS NOT NULL
       AND jsonb_array_length(sb.stage_template) >= 3
       AND EXISTS (SELECT 1 FROM org.team_members tm
                    WHERE tm.team_id = sb.owner_team_id AND tm.status = 'active'
                      AND tm.user_id <> sb.freelancer_profile_id
                      AND finance.fn_freelancer_payout_ready(tm.user_id))
     ORDER BY sb.slug LIMIT 1;
    IF v_bp IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no published team pipeline of 3+ stages with a payout-ready member'; END IF;

    SELECT tm.user_id INTO v_member FROM org.team_members tm
     WHERE tm.team_id = v_team AND tm.status = 'active' AND tm.user_id <> v_seller
       AND finance.fn_freelancer_payout_ready(tm.user_id)
     ORDER BY tm.user_id LIMIT 1;
    SELECT u.user_id INTO v_buyer FROM org.users_public u
     WHERE NOT org.fn_is_minor(u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.team_id = v_team AND tm.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM projects.projects p WHERE p.client_user_id = u.user_id AND p.source_blueprint_id = v_bp)
     ORDER BY u.user_id LIMIT 1;
    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE u.user_id NOT IN (v_seller, v_member, v_buyer)
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.team_id = v_team AND tm.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;
    IF v_member IS NULL OR v_buyer IS NULL OR v_stranger IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: member=% buyer=% stranger=%', v_member, v_buyer, v_stranger;
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
    v_out := pg_temp.instantiate_service_blueprint(v_bp, '{}', NULL, 'probe-service-cancel-0001');
    v_project := (v_out->>'project_id')::uuid;
    PERFORM set_config('request.jwt.claims', '', true);

    SELECT upper(COALESCE(p.currency, 'USD')) INTO v_currency FROM projects.projects p WHERE p.id = v_project;
    SELECT id INTO v_s1 FROM projects.project_stages WHERE project_id = v_project ORDER BY sort_order LIMIT 1;
    SELECT id INTO v_s2 FROM projects.project_stages WHERE project_id = v_project ORDER BY sort_order OFFSET 1 LIMIT 1;
    SELECT id INTO v_s3 FROM projects.project_stages WHERE project_id = v_project ORDER BY sort_order OFFSET 2 LIMIT 1;

    v_wallet_type := finance.fn_person_wallet_type(v_buyer);
    PERFORM finance.fn_ensure_wallet(v_wallet_type, v_buyer, v_currency);
    PERFORM finance.fn_wallet_credit(v_buyer, v_wallet_type, v_currency, 50000000, 'topup', 'inbound_payments', gen_random_uuid());

    INSERT INTO projects.tickets (project_id, owner_user_id, current_stage_id, status, title, description, text_description, required_stages)
    VALUES
        (v_project, v_buyer, NULL, 'backlog', 'Probe 456 claimed', '{"t":"x"}', 'A description.',
         jsonb_build_array(jsonb_build_object('stage_id', v_s1, 'order', 0))),
        (v_project, v_buyer, NULL, 'backlog', 'Probe 456 prepaid', '{"t":"x"}', 'A description.',
         jsonb_build_array(jsonb_build_object('stage_id', v_s2, 'order', 0), jsonb_build_object('stage_id', v_s3, 'order', 1))),
        (v_project, v_buyer, NULL, 'backlog', 'Probe 456 unfunded', '{"t":"x"}', 'A description.',
         jsonb_build_array(jsonb_build_object('stage_id', v_s1, 'order', 0)));
    SELECT id INTO v_t1 FROM projects.tickets WHERE project_id = v_project AND title = 'Probe 456 claimed';
    SELECT id INTO v_t2 FROM projects.tickets WHERE project_id = v_project AND title = 'Probe 456 prepaid';
    SELECT id INTO v_t3 FROM projects.tickets WHERE project_id = v_project AND title = 'Probe 456 unfunded';
    RAISE NOTICE 'fixture bp=% project=% seller=% member=% buyer=% stages=%,%,%', v_bp, v_project, v_seller, v_member, v_buyer, v_s1, v_s2, v_s3;
    -- #endregion

    -- #region 1. No Publish for the seller; an unfunded draft still cancels directly
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_seller, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.set_project_status(v_project, 'active'::project_status);
        RAISE EXCEPTION 'FAIL the seller published the bought service';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 1 the seller cannot publish a bought service';
    END;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.set_project_status(v_project, 'cancelled'::project_status);
        RAISE EXCEPTION 'probe-rollback' USING ERRCODE = 'P0001';
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        IF SQLERRM <> 'probe-rollback' THEN RAISE; END IF;
        RAISE NOTICE 'PASS 1 a draft holding nothing cancels through set_project_status';
    END;
    -- #endregion

    -- #region 2. The first held escrow activates it
    v_out := projects.fund_ticket(v_project, v_t1, ARRAY[v_s1]);
    SELECT status INTO v_status FROM projects.projects WHERE id = v_project;
    IF v_status <> 'active'::project_status OR NOT EXISTS (
        SELECT 1 FROM projects.project_status_history h
         WHERE h.project_id = v_project AND h.from_status = 'draft' AND h.to_status = 'active'
           AND h.reason = 'First stage funded' AND h.actor_user_id = v_buyer
    ) THEN
        RAISE EXCEPTION 'FAIL 2 the first held escrow left the service %', v_status;
    END IF;
    RAISE NOTICE 'PASS 2 the first held escrow moved the service draft -> active, recorded as the buyer''s';

    v_out := projects.fund_ticket(v_project, v_t2, ARRAY[v_s2, v_s3]);
    IF NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_t2 AND status = 'held' AND project_stage_id = v_s2)
        OR NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_t2 AND status = 'reserved' AND project_stage_id = v_s3) THEN
        RAISE EXCEPTION 'FAIL 2 the prepaid ticket is not held on stage 2 and reserved on stage 3: %', v_out;
    END IF;
    RAISE NOTICE 'PASS 2 a second ticket is held on stage 2 and reserved on stage 3';
    -- #endregion

    -- #region 3. A team member claims the first ticket
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
    IF projects.claim_ticket(v_t1, v_member) IS NULL THEN RAISE EXCEPTION 'FAIL 3 the member''s claim was refused'; END IF;
    IF NOT EXISTS (SELECT 1 FROM finance.escrows
                    WHERE ticket_id = v_t1 AND status = 'held' AND payee_id = v_team AND payee_type = 'team') THEN
        RAISE EXCEPTION 'FAIL 3 the claim did not bind the escrow to the team';
    END IF;
    IF EXISTS (SELECT 1 FROM finance.client_seller_totals c WHERE c.client_id = v_buyer AND c.seller_id = v_team) THEN
        RAISE EXCEPTION 'FAIL 3 fixture: the buyer has already released something to the team';
    END IF;
    RAISE NOTICE 'PASS 3 a member claims through the team seat; the escrow pays the team';
    -- #endregion

    -- #region 4. The preview: one stage to settle at a tier from 0 to 100, its floor named, the rest back at once
    IF EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id IN (v_t1, v_t2)
                AND (amount_cents NOT BETWEEN 10000 AND 100000 OR client_fee_cents <> amount_cents * 350 / 10000)) THEN
        RAISE EXCEPTION 'FAIL 4 fixture: a hold without its 3.5%% service fee (or a price near a cap or a bracket): %',
            (SELECT jsonb_agg(jsonb_build_object('price', amount_cents, 'service_fee', client_fee_cents))
               FROM finance.escrows WHERE ticket_id IN (v_t1, v_t2));
    END IF;
    SELECT amount_cents INTO v_claimed_price FROM finance.escrows WHERE ticket_id = v_t1 AND status = 'held';
    SELECT COALESCE(SUM(amount_cents + client_fee_cents), 0) INTO v_expected_return
      FROM finance.escrows WHERE ticket_id = v_t2 AND status IN ('held', 'reserved');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
    v_preview := projects.preview_service_cancel(v_project);
    IF (v_preview->>'cancellable')::boolean IS NOT TRUE OR v_preview->>'blocked' IS NOT NULL
        OR jsonb_array_length(v_preview->'stages') <> 1
        OR (v_preview->'stages'->0->>'stage_id')::uuid <> v_s1
        OR (SELECT array_agg((q->>'tier')::integer ORDER BY n)
              FROM jsonb_array_elements(v_preview->'stages'->0->'tiers') WITH ORDINALITY x(q, n)) <> ARRAY[0, 25, 50, 75, 100]
        OR (v_preview->>'returned_cents')::bigint <> v_expected_return
        OR (v_preview->>'tickets_to_cancel')::integer <> 3
        OR (v_preview->>'contest_hours')::integer <> 48 THEN
        RAISE EXCEPTION 'FAIL 4 preview: % (expected % back)', v_preview, v_expected_return;
    END IF;
    -- Half of the claimed price, less 12% (the first money between these two): the other half comes back
    -- with half the service fee.
    IF (SELECT (q->>'freelancer_paid_cents')::bigint <> v_claimed_price / 2 - v_claimed_price / 2 * 12 / 100
            OR (q->>'fee_cents')::bigint <> v_claimed_price / 2 * 12 / 100
            OR (q->>'service_fee_cents')::bigint <> v_claimed_price * 350 / 10000 / 2
            OR (q->>'client_refunded_cents')::bigint
               <> v_claimed_price - v_claimed_price / 2 + v_claimed_price * 350 / 10000 - v_claimed_price * 350 / 10000 / 2
          FROM pg_temp.sc_tier(v_preview->'stages'->0->'tiers', 50) q) THEN
        RAISE EXCEPTION 'FAIL 4 the 50%% quote on % is %', v_claimed_price, pg_temp.sc_tier(v_preview->'stages'->0->'tiers', 50);
    END IF;
    -- The claimed ticket was never started and the stage has no clock, so nothing holds a tier up.
    IF jsonb_array_length(v_preview->'stages'->0->'floors') <> 1
        OR (v_preview->'stages'->0->'floors'->0->>'ticket_id')::uuid <> v_t1
        OR (v_preview->'stages'->0->'floors'->0->>'floor_tier')::integer <> 0
        OR v_preview->'stages'->0->'floors'->0->>'basis' <> 'nothing_delivered'
        OR (v_preview->'stages'->0->>'lowest_floor')::integer <> 0 THEN
        RAISE EXCEPTION 'FAIL 4 preview floors: %', v_preview->'stages'->0;
    END IF;
    RAISE NOTICE 'PASS 4 preview: stage 1 needs a tier of 0-100 (its ticket floors at 0, nothing delivered), % comes back at once, 3 tickets close',
        v_expected_return;
    -- #endregion

    -- #region 5. Refusals — nothing moves
    SELECT COALESCE(SUM(e.hold_total_cents), 0), array_agg(e.id ORDER BY e.id) INTO v_held_before, v_escrows
      FROM finance.escrows e JOIN projects.project_stages ps ON ps.id = e.project_stage_id
     WHERE ps.project_id = v_project AND e.status IN ('held', 'reserved');

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_seller, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.cancel_service(v_project, jsonb_build_object(v_s1::text, 50));
        RAISE EXCEPTION 'FAIL 5 the seller cancelled the client''s service';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 5 the seller cannot cancel';
    END;
    BEGIN
        PERFORM projects.preview_service_cancel(v_project);
        RAISE EXCEPTION 'FAIL 5 the seller read the cancellation preview';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 5 the seller cannot read the cancellation preview';
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.cancel_service(v_project, jsonb_build_object(v_s1::text, 50));
        RAISE EXCEPTION 'FAIL 5 a stranger cancelled the service';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 5 a stranger cannot cancel';
    END;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.set_project_status(v_project, 'cancelled'::project_status);
        RAISE EXCEPTION 'FAIL 5 a funded service was cancelled without settling';
    EXCEPTION WHEN SQLSTATE 'PF409' THEN
        RAISE NOTICE 'PASS 5 a plain cancel is refused while escrow is held (%)', SQLERRM;
    END;
    BEGIN
        PERFORM projects.set_project_status(v_project, 'archived'::project_status);
        RAISE EXCEPTION 'FAIL 5 a funded service was archived without settling';
    EXCEPTION WHEN SQLSTATE 'PF409' THEN
        RAISE NOTICE 'PASS 5 an archive is refused while escrow is held';
    END;
    BEGIN
        PERFORM projects.cancel_service(v_project, '{}'::jsonb);
        RAISE EXCEPTION 'FAIL 5 claimed work was cancelled with no tier';
    EXCEPTION WHEN SQLSTATE '22023' THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
        IF (v_detail::jsonb->>'reason') <> 'tier_required'
            OR (v_detail::jsonb->'stages'->0->>'stage_id')::uuid <> v_s1 THEN
            RAISE EXCEPTION 'FAIL 5 tier refusal detail: %', v_detail;
        END IF;
        RAISE NOTICE 'PASS 5 a missing tier is refused, naming stage 1';
    END;
    BEGIN
        PERFORM projects.cancel_service(v_project, jsonb_build_object(v_s1::text, 60));
        RAISE EXCEPTION 'FAIL 5 a 60%% tier was accepted';
    EXCEPTION WHEN SQLSTATE '22023' THEN
        RAISE NOTICE 'PASS 5 a tier outside 0/25/50/75/100 is refused';
    END;
    IF (SELECT COALESCE(SUM(e.hold_total_cents), 0)
          FROM finance.escrows e JOIN projects.project_stages ps ON ps.id = e.project_stage_id
         WHERE ps.project_id = v_project AND e.status IN ('held', 'reserved')) <> v_held_before THEN
        RAISE EXCEPTION 'FAIL 5 a refusal moved money';
    END IF;
    RAISE NOTICE 'PASS 5 every refusal left % held', v_held_before;
    -- #endregion

    -- #region 6. The client cancels: settled (claimed work through its contest window), then Cancelled
    -- AC6 (projects.fn_assignee_slot_conflict): the team's seats on this service's other stages book it
    -- against stage 1 while the service runs. Its seats elsewhere step aside first, so only this
    -- service's can answer.
    UPDATE projects.stage_assignments sa SET status = 'released'
     WHERE sa.team_id = v_team AND sa.status NOT IN ('released', 'cancelled', 'declined', 'completed')
       AND NOT EXISTS (SELECT 1 FROM projects.project_stages ps
                        WHERE ps.id = sa.project_stage_id AND ps.project_id = v_project);
    IF NOT projects.fn_assignee_slot_conflict(v_s1, 'team', NULL, v_team) THEN
        RAISE EXCEPTION 'FAIL 6 precondition: the running service''s seats do not book its team (AC6)';
    END IF;
    SELECT balance_cents INTO v_before FROM finance.wallets
     WHERE owner_type = v_wallet_type AND owner_id = v_buyer AND currency = v_currency;
    v_imbalance := (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c);
    v_out := projects.cancel_service(v_project, jsonb_build_object(v_s1::text, 50), 'Changed my mind');
    SELECT balance_cents INTO v_after FROM finance.wallets
     WHERE owner_type = v_wallet_type AND owner_id = v_buyer AND currency = v_currency;

    IF v_out->>'status' <> 'cancelled'
        OR (SELECT status FROM projects.projects WHERE id = v_project) <> 'cancelled'::project_status
        OR NOT EXISTS (SELECT 1 FROM projects.project_status_history h
                        WHERE h.project_id = v_project AND h.to_status = 'cancelled' AND h.reason = 'Changed my mind') THEN
        RAISE EXCEPTION 'FAIL 6 the service did not land cancelled: %', v_out;
    END IF;
    -- A cancelled stage books nobody: the seats stay (history and read access read them) but no longer
    -- double-book the team against other work.
    IF projects.fn_assignee_slot_conflict(v_s1, 'team', NULL, v_team) THEN
        RAISE EXCEPTION 'FAIL 6 a cancelled service''s seats still book its team against other work (AC6)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM projects.stage_assignments sa
                     JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                    WHERE ps.project_id = v_project AND sa.team_id = v_team AND sa.status = 'accepted') THEN
        RAISE EXCEPTION 'FAIL 6 the cancelled service''s seats were not kept as its record';
    END IF;
    -- The claimed ticket's escrow stays held, owned by its contest window (Decision #594); nothing else is
    -- held or reserved. The windows table has no client privilege; this block runs as postgres.
    IF EXISTS (SELECT 1 FROM finance.escrows e JOIN projects.project_stages ps ON ps.id = e.project_stage_id
                WHERE ps.project_id = v_project
                  AND (e.status = 'reserved'
                       OR (e.status = 'held' AND NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                                                               WHERE w.escrow_id = e.id AND w.status = 'open')))) THEN
        RAISE EXCEPTION 'FAIL 6 escrow is still held or reserved outside a contest window after the cancellation';
    END IF;
    SELECT count(*) INTO v_n
      FROM projects.fair_exit_windows w JOIN finance.escrows e ON e.id = w.escrow_id
     WHERE e.ticket_id = v_t1 AND e.status = 'held' AND w.status = 'open' AND w.exit_kind = 'project'
       AND w.chosen_tier = 50 AND w.floor_tier = 0 AND w.tier = 50 AND w.ends_at = now() + interval '48 hours';
    IF v_n <> 1 OR (v_out->>'windows_opened')::integer <> 1
        OR (v_out->>'settles_at')::timestamptz IS DISTINCT FROM now() + interval '48 hours' THEN
        RAISE EXCEPTION 'FAIL 6 the claimed ticket did not get one 48-hour window at 50%%: % window(s), %', v_n, v_out;
    END IF;
    IF EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_t2 AND status <> 'refunded')
        OR v_after - v_before <> v_expected_return THEN
        RAISE EXCEPTION 'FAIL 6 the prepaid ticket did not come back whole at once: the buyer''s wallet moved % of %',
            v_after - v_before, v_expected_return;
    END IF;
    IF (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c) IS DISTINCT FROM v_imbalance THEN
        RAISE EXCEPTION 'FAIL 6 conservation: the cancellation moved the identity from % to %',
            v_imbalance, (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c);
    END IF;
    IF (v_out->>'freelancer_paid_cents')::bigint <> (pg_temp.sc_tier(v_preview->'stages'->0->'tiers', 50)->>'freelancer_paid_cents')::bigint
        OR (v_out->>'fee_cents')::bigint <> (pg_temp.sc_tier(v_preview->'stages'->0->'tiers', 50)->>'fee_cents')::bigint
        OR (v_out->>'freelancer_paid_cents')::bigint <= 0 THEN
        RAISE EXCEPTION 'FAIL 6 the door reports the team paid % but the 50%% quote said %',
            v_out->>'freelancer_paid_cents', pg_temp.sc_tier(v_preview->'stages'->0->'tiers', 50)->>'freelancer_paid_cents';
    END IF;
    RAISE NOTICE 'PASS 6 cancelled at 50%%: % back to the buyer at once; the claimed ticket waits out a 48-hour contest window',
        v_expected_return;

    -- The window closes uncontested: the sweep settles the claimed ticket at its tier.
    SELECT count(DISTINCT w.ticket_id) INTO v_n FROM projects.fair_exit_windows w
     WHERE w.status = 'open' AND w.ends_at <= now() + interval '49 hours';
    IF projects.fn_settle_fair_exit_windows(now() + interval '49 hours') <> v_n OR v_n < 1 THEN
        RAISE EXCEPTION 'FAIL 6 the window sweep did not settle the % ticket(s) whose window had closed', v_n;
    END IF;
    SELECT balance_cents INTO v_after FROM finance.wallets
     WHERE owner_type = v_wallet_type AND owner_id = v_buyer AND currency = v_currency;
    IF EXISTS (SELECT 1 FROM finance.escrows e JOIN projects.project_stages ps ON ps.id = e.project_stage_id
                WHERE ps.project_id = v_project AND e.status IN ('held', 'reserved')) THEN
        RAISE EXCEPTION 'FAIL 6 escrow is still held or reserved after the window settled';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_t1 AND status = 'released')
        OR EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_t2 AND status <> 'refunded') THEN
        RAISE EXCEPTION 'FAIL 6 the claimed escrow was not released or the prepaid one not refunded';
    END IF;
    IF v_after - v_before <> (v_out->>'client_refunded_cents')::bigint THEN
        RAISE EXCEPTION 'FAIL 6 the buyer''s wallet moved % but the door reports % refunded',
            v_after - v_before, v_out->>'client_refunded_cents';
    END IF;
    IF (SELECT SUM(pg_temp.sc_paid(e.id)) FROM finance.escrows e WHERE e.id = ANY (v_escrows)) <> (v_out->>'freelancer_paid_cents')::bigint
        OR (SELECT SUM(COALESCE(e.platform_fee_cents, 0)) FROM finance.escrows e WHERE e.id = ANY (v_escrows)) <> (v_out->>'fee_cents')::bigint THEN
        RAISE EXCEPTION 'FAIL 6 the team was paid % (fee %) but the door reported % (fee %)',
            (SELECT SUM(pg_temp.sc_paid(e.id)) FROM finance.escrows e WHERE e.id = ANY (v_escrows)),
            (SELECT SUM(COALESCE(e.platform_fee_cents, 0)) FROM finance.escrows e WHERE e.id = ANY (v_escrows)),
            v_out->>'freelancer_paid_cents', v_out->>'fee_cents';
    END IF;
    IF EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = ANY (v_escrows)
                AND pg_temp.sc_paid(e.id) + COALESCE(e.platform_fee_cents, 0) + COALESCE(e.client_fee_earned_cents, 0)
                    + pg_temp.sc_refunded(e.id)
                    <> e.amount_cents + e.deadline_bonus_cents + e.client_fee_cents) THEN
        RAISE EXCEPTION 'FAIL 6 an escrow is not accounted for to the cent: %',
            (SELECT jsonb_agg(jsonb_build_object('escrow', e.id, 'held', e.hold_total_cents, 'paid', pg_temp.sc_paid(e.id),
                                                 'fee', e.platform_fee_cents, 'service_fee', e.client_fee_earned_cents,
                                                 'refunded', pg_temp.sc_refunded(e.id)))
               FROM finance.escrows e WHERE e.id = ANY (v_escrows));
    END IF;
    IF (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c) IS DISTINCT FROM v_imbalance THEN
        RAISE EXCEPTION 'FAIL 6 conservation: the window''s settlement moved the identity from % to %',
            v_imbalance, (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c);
    END IF;
    RAISE NOTICE 'PASS 6 settled once the window closed: team paid % at 50%%, fee %, % back to the buyer — % held in, all accounted for',
        v_out->>'freelancer_paid_cents', v_out->>'fee_cents', v_out->>'client_refunded_cents', v_held_before;

    SELECT count(*) INTO v_n FROM projects.tickets
     WHERE project_id = v_project AND status <> 'cancelled'::ticket_status;
    IF v_n <> 0 OR (v_out->>'tickets_cancelled')::integer <> 3 THEN
        RAISE EXCEPTION 'FAIL 6 % tickets still open; % reported cancelled', v_n, v_out->>'tickets_cancelled';
    END IF;
    IF EXISTS (SELECT 1 FROM projects.project_stages WHERE project_id = v_project
                AND status IN ('open', 'assigned', 'in_progress', 'submitted', 'revisions')) THEN
        RAISE EXCEPTION 'FAIL 6 a stage is still open on a cancelled service';
    END IF;
    RAISE NOTICE 'PASS 6 every ticket and stage closed cancelled';

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
    IF NOT projects.has_project_access(v_project) THEN
        RAISE EXCEPTION 'FAIL 6 the team member lost the cancelled engagement''s history';
    END IF;
    RAISE NOTICE 'PASS 6 the seats are kept: the team still reads the engagement';
    -- #endregion

    -- #region 7. An ended service takes no new money and cancels once
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.cancel_service(v_project, jsonb_build_object(v_s1::text, 50));
        RAISE EXCEPTION 'FAIL 7 a cancelled service was cancelled again';
    EXCEPTION WHEN SQLSTATE '55000' THEN
        RAISE NOTICE 'PASS 7 a second cancellation is refused';
    END;

    PERFORM set_config('request.jwt.claims', '', true);
    INSERT INTO projects.tickets (project_id, owner_user_id, current_stage_id, status, title, description, text_description, required_stages)
    VALUES (v_project, v_buyer, v_s1, 'todo', 'Probe 456 late', '{"t":"x"}', 'A description.',
            jsonb_build_array(jsonb_build_object('stage_id', v_s1, 'order', 0)))
    RETURNING id INTO v_t4;
    BEGIN
        PERFORM finance.fn_hold_ticket_escrow(v_t4);
        RAISE EXCEPTION 'FAIL 7 escrow was held on a cancelled service';
    EXCEPTION WHEN SQLSTATE '55000' THEN
        RAISE NOTICE 'PASS 7 a cancelled service takes no new escrow (%)', SQLERRM;
    END;
    -- #endregion
END $$;

ROLLBACK;
