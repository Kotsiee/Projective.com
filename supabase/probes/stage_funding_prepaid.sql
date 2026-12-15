-- =============================================================================================
-- Probe: whole-stage funding is reachable (Decision #197) — prepaid, unbound ticket escrow bound at
-- claim; projects.fund_stage and finance.begin_card_payment agree on the priced set; open · assigned ·
-- in-progress stages; business and individual payers; an unbound escrow is refunded, never released.
-- Every hold is the ticket's price and the client's 3.5% service fee on it, truncated ticket by ticket:
-- 12500 + 437 = 12937, 25000 + 875 = 25875, 50000 + 1750 = 51750, 60000 + 2100 = 62100.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/stage_funding_prepaid.sql
--
-- Before #197 every fund_stage below answered "No assigned, unfunded tickets", fund_ticket refused an
-- unclaimed ticket ("Nobody can be paid … yet"), and a card payment for a stage with an unpriced ticket
-- settled into the wallet with no escrow. A clean run prints only PASS.
--
-- 9–13 are the stages a ticket prepays (`reserved`, Decision #430) as TK1 rules them (#556): anyone on
-- the project sees WHICH stages are prepaid and never an amount (9); a reservation keeps the price it was
-- bought at (10); the payer gets one prepaid stage back while it is only reserved (11); a ticket sent
-- back to New gives its reservations back (12); a reservation on the stage a New ticket is funded in
-- comes back (13). Before TK1, 9 and 11 found no reader and no door, and 12 and 13 kept the money.
--
-- 14 is FCA N8 (FBP DB14): fund_stage takes the figure the payer confirmed. A stage re-priced between
-- the quote and the commit refuses PC409 `price_changed` and holds nothing, on the wallet path and the
-- card settlement alike (the payment stays in the wallet). Before DB14, fund_stage held the new price.
-- =============================================================================================

BEGIN;

DO $$
DECLARE
    v_project uuid;
    v_owner uuid;
    v_biz uuid;
    v_currency text;
    v_fl uuid;
    v_stage uuid;
    v_s2 uuid;
    v_t1 uuid;
    v_t2 uuid;
    v_t3 uuid;
    v_u1 uuid;
    v_u2 uuid;
    v_q uuid;
    v_qowner uuid;
    v_qstage uuid;
    v_qt uuid;
    v_wtype text;
    v_before bigint;
    v_after bigint;
    v_n integer;
    v_out jsonb;
    v_pay jsonb;
    v_settle jsonb;
    v_row record;
    v_ok boolean;
    v_code text;
    v_msg text;
    v_ta uuid;
    v_tb uuid;
    v_tc uuid;
    v_k1 uuid;
    v_k2 uuid;
    v_k3 uuid;
    v_k4 uuid;
    v_wallet uuid;
    v_stranger uuid;
    v_n8 uuid;
    v_n8t uuid;
    v_detail text;
    r record;
BEGIN
    -- #region Fixture (as postgres)
    FOR r IN
        SELECT p.id, p.owner_user_id, p.client_business_id, upper(COALESCE(p.currency, 'USD')) AS currency
          FROM projects.projects p
         WHERE p.client_business_id IS NOT NULL AND p.format = 'pipeline' AND p.structure_variation = 'standard'
         ORDER BY p.id
    LOOP
        PERFORM set_config('request.jwt.claims', json_build_object('sub', r.owner_user_id, 'role', 'authenticated')::text, true);
        IF finance.fn_owner_capability('business', r.client_business_id, 'spend'::finance.vault_capability) THEN
            v_project := r.id; v_owner := r.owner_user_id; v_biz := r.client_business_id; v_currency := r.currency;
            EXIT;
        END IF;
    END LOOP;
    PERFORM set_config('request.jwt.claims', '', true);
    IF v_project IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no business pipeline project whose owner can spend'; END IF;
    SELECT fp.user_id INTO v_fl FROM org.freelancer_profiles fp
     WHERE fp.user_id <> v_owner AND finance.fn_freelancer_payout_ready(fp.user_id)
     ORDER BY fp.user_id LIMIT 1;
    IF v_fl IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no freelancer'; END IF;

    -- The business spend gate (BB3) refuses an unverified business; this probe is about what is held.
    UPDATE org.business_profiles SET kyb_status = 'verified' WHERE id = v_biz;
    PERFORM finance.fn_ensure_wallet('business', v_biz, v_currency);
    PERFORM finance.fn_wallet_credit(v_biz, 'business', v_currency, 1000000, 'topup', 'inbound_payments', gen_random_uuid());

    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe stage', 990, 'open', 50000) RETURNING id INTO v_stage;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description)
    VALUES (v_project, v_stage, 'Probe T1', '{"t":"x"}', 'A description.') RETURNING id INTO v_t1;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description)
    VALUES (v_project, v_stage, 'Probe T2', '{"t":"x"}', 'A description.') RETURNING id INTO v_t2;

    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe unpriced stage', 991, 'assigned', NULL) RETURNING id INTO v_s2;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, unit_price_cents)
    VALUES (v_project, v_s2, 'Probe U1', '{"t":"x"}', 'A description.', 10000) RETURNING id INTO v_u1;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, unit_price_cents)
    VALUES (v_project, v_s2, 'Probe U2', '{"t":"x"}', 'A description.', NULL) RETURNING id INTO v_u2;
    -- #endregion

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

    -- #region 1. An OPEN stage nobody is hired on funds every ticket, prepaid
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    v_out := projects.fund_stage(v_project, v_stage, (projects.fn_stage_funding_need(v_stage) ->> 'amount_cents')::bigint);
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    IF (v_out ->> 'funded_count')::int <> 2 OR (v_out ->> 'awaiting_claim_count')::int <> 2 THEN
        RAISE EXCEPTION 'FAIL 1: expected 2 funded, 2 awaiting a claim, got %', v_out;
    END IF;
    IF v_before - v_after <> 103500 THEN RAISE EXCEPTION 'FAIL 1: wallet moved % (expected 2 × 51750 = 103500)', v_before - v_after; END IF;
    IF (SELECT status FROM projects.project_stages WHERE id = v_stage) <> 'open' THEN
        RAISE EXCEPTION 'FAIL 1: an open stage must stay open until it is hired';
    END IF;
    SELECT count(*) INTO v_n FROM finance.escrows WHERE ticket_id IN (v_t1, v_t2) AND status = 'held' AND payee_id IS NULL AND payee_type IS NULL
                                                    AND amount_cents = 50000 AND client_fee_cents = 1750;
    IF v_n <> 2 THEN RAISE EXCEPTION 'FAIL 1: expected 2 unbound held escrows, got %', v_n; END IF;
    IF EXISTS (SELECT 1 FROM projects.tickets WHERE id IN (v_t1, v_t2) AND payment_status <> 'escrow_funded') THEN
        RAISE EXCEPTION 'FAIL 1: tickets not marked escrow_funded';
    END IF;
    RAISE NOTICE 'PASS 1 open stage funded: 2 prepaid escrows of 50000 + 1750, wallet -103500, stage still open';
    -- #endregion

    -- #region 2. Nothing left: both doors refuse a second funding
    BEGIN
        PERFORM projects.fund_stage(v_project, v_stage, (projects.fn_stage_funding_need(v_stage) ->> 'amount_cents')::bigint); v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE;
    END;
    IF v_ok OR v_code <> 'PC409' THEN RAISE EXCEPTION 'FAIL 2: second fund_stage % %', v_ok, v_code; END IF;
    BEGIN
        PERFORM finance.begin_card_payment('escrow_lock', NULL, v_project, v_stage, 51750, v_currency, 'probe-197-key-a'); v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE;
    END;
    IF v_ok OR v_code <> 'PC409' THEN RAISE EXCEPTION 'FAIL 2: card intent for a funded stage % %', v_ok, v_code; END IF;
    RAISE NOTICE 'PASS 2 a funded stage refuses fund_stage and the card intent (PC409)';
    -- #endregion

    -- #region 3. The claim BINDS the prepaid escrow: no second debit, the work gate passes
    INSERT INTO projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, assigned_by, is_client_managed, status)
    VALUES (v_stage, 'freelancer', v_fl, v_owner, false, 'assigned');
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fl, 'role', 'authenticated')::text, true);
    IF projects.claim_ticket(v_t1, v_fl) IS NULL THEN RAISE EXCEPTION 'FAIL 3: the claim of a prepaid ticket was refused'; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    SELECT e.payee_type::text AS payee_type, e.payee_id, t.status::text AS status INTO v_row
      FROM finance.escrows e JOIN projects.tickets t ON t.id = e.ticket_id
     WHERE e.ticket_id = v_t1 AND e.status = 'held';
    IF v_row.payee_type IS DISTINCT FROM 'freelancer' OR v_row.payee_id IS DISTINCT FROM v_fl OR v_row.status <> 'claimed' THEN
        RAISE EXCEPTION 'FAIL 3: escrow not bound to the claimant: %', row_to_json(v_row);
    END IF;
    IF v_before <> v_after THEN RAISE EXCEPTION 'FAIL 3: the bind debited the wallet again (%)', v_before - v_after; END IF;
    SELECT count(*) INTO v_n FROM finance.escrows WHERE ticket_id = v_t1;
    IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 3: expected one escrow on the ticket, got %', v_n; END IF;
    IF NOT EXISTS (SELECT 1 FROM comms.notifications n WHERE n.user_id = v_fl AND n.type = 'escrow.funded'
                    AND n.entity_id = v_t1) THEN
        RAISE EXCEPTION 'FAIL 3: the claimant was not told they can start';
    END IF;
    RAISE NOTICE 'PASS 3 claim binds the prepaid escrow to the claimant, no second debit, claimant notified';
    -- #endregion

    -- #region 4. An unbound escrow is refunded, never released to nobody
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    PERFORM finance.fn_release_ticket_escrow(v_t2);
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    IF v_after - v_before <> 51750 THEN RAISE EXCEPTION 'FAIL 4: refund moved % (expected +51750)', v_after - v_before; END IF;
    IF (SELECT status FROM finance.escrows WHERE ticket_id = v_t2) <> 'refunded' THEN
        RAISE EXCEPTION 'FAIL 4: unbound escrow not refunded';
    END IF;
    BEGIN
        UPDATE finance.escrows SET status = 'released' WHERE ticket_id = v_t2; v_ok := true;
    EXCEPTION WHEN check_violation THEN v_ok := false;
    END;
    IF v_ok THEN RAISE EXCEPTION 'FAIL 4: an unbound escrow could be marked released'; END IF;
    RAISE NOTICE 'PASS 4 releasing an unbound escrow refunds the payer, service fee included; ck_escrows_unbound refuses released';
    -- #endregion

    -- #region 5. Unpriced tickets: both doors refuse before anything moves, then agree once their stage is priced
    -- A ticket's own price prices nothing (Decision #598): U1 carries one and is still unpriced here.
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    BEGIN
        PERFORM projects.fund_stage(v_project, v_s2, (projects.fn_stage_funding_need(v_s2) ->> 'amount_cents')::bigint); v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE; v_msg := SQLERRM;
    END;
    IF v_ok OR v_code <> 'PC409' OR v_msg NOT LIKE '%no price%' THEN RAISE EXCEPTION 'FAIL 5: fund_stage with an unpriced ticket % % %', v_ok, v_code, v_msg; END IF;
    BEGIN
        PERFORM finance.begin_card_payment('escrow_lock', NULL, v_project, v_s2, 10000, v_currency, 'probe-197-key-b'); v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE; v_msg := SQLERRM;
    END;
    IF v_ok OR v_code <> 'PC409' OR v_msg NOT LIKE '%no price%' THEN RAISE EXCEPTION 'FAIL 5: card intent with an unpriced ticket % % %', v_ok, v_code, v_msg; END IF;
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    IF v_before <> v_after OR EXISTS (SELECT 1 FROM finance.escrows WHERE project_stage_id = v_s2) THEN
        RAISE EXCEPTION 'FAIL 5: a refused stage moved money';
    END IF;

    UPDATE projects.project_stages SET unit_price_cents = 12500 WHERE id = v_s2;
    v_out := projects.get_stage_funding_quote(v_project, v_s2);
    -- Two tickets at 12500, each with its own fee of 437.5 -> 437: 25874, never 3.5% of their 25000 sum.
    IF (v_out ->> 'amount_cents')::bigint <> 25874 OR (v_out ->> 'client_fee_cents')::bigint <> 874
       OR (v_out ->> 'unpriced_count')::int <> 0
       OR (v_out ->> 'payer_scope') <> 'business' OR NOT (v_out ->> 'fundable')::boolean THEN
        RAISE EXCEPTION 'FAIL 5: quote %', v_out;
    END IF;
    v_pay := finance.begin_card_payment('escrow_lock', NULL, v_project, v_s2, 25874, v_currency, 'probe-197-key-c');
    PERFORM finance.attach_card_payment((v_pay ->> 'id')::uuid, 'pi_probe_197_c');
    PERFORM set_config('request.jwt.claims', '', true);
    v_settle := finance.settle_card_payment('evt_probe_197_c', 'pi_probe_197_c', 25874, v_currency, false);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    IF v_settle ->> 'lock_status' <> 'locked' OR jsonb_array_length(v_settle -> 'locked_escrow_ids') <> 2 THEN
        RAISE EXCEPTION 'FAIL 5: settlement %', v_settle;
    END IF;
    IF v_after <> v_before THEN RAISE EXCEPTION 'FAIL 5: card lock left % in the wallet', v_after - v_before; END IF;
    IF (SELECT status FROM projects.project_stages WHERE id = v_s2) <> 'in_progress' THEN
        RAISE EXCEPTION 'FAIL 5: an assigned stage funded by card should be in_progress';
    END IF;
    RAISE NOTICE 'PASS 5 unpriced: both doors refuse up front; priced: quote 25874 = card charge = 2 escrows locked';
    -- #endregion

    -- #region 6. An in-progress stage funds a ticket added since; a finished stage refuses
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, unit_price_cents)
    VALUES (v_project, v_s2, 'Probe late', '{"t":"x"}', 'A description.', NULL) RETURNING id INTO v_t3;
    v_out := projects.fund_stage(v_project, v_s2, (projects.fn_stage_funding_need(v_s2) ->> 'amount_cents')::bigint);
    IF (v_out ->> 'funded_count')::int <> 1 OR v_out ->> 'stage_status' <> 'in_progress' THEN
        RAISE EXCEPTION 'FAIL 6: in-progress stage %', v_out;
    END IF;
    UPDATE projects.project_stages SET status = 'paid' WHERE id = v_s2;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, unit_price_cents)
    VALUES (v_project, v_s2, 'Probe after', '{"t":"x"}', 'A description.', NULL);
    BEGIN
        PERFORM projects.fund_stage(v_project, v_s2, (projects.fn_stage_funding_need(v_s2) ->> 'amount_cents')::bigint); v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE;
    END;
    IF v_ok OR v_code <> '55000' THEN RAISE EXCEPTION 'FAIL 6: a paid stage % %', v_ok, v_code; END IF;
    RAISE NOTICE 'PASS 6 an in-progress stage funds a late ticket; a paid stage refuses (55000)';
    -- #endregion

    -- #region 7. fund_ticket on an unclaimed ticket holds it prepaid
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description, unit_price_cents)
    VALUES (v_project, v_stage, 'Probe single', '{"t":"x"}', 'A description.', 9000) RETURNING id INTO v_t3;
    -- Held at its stage's 50000 and the 1750 fee on it: its own 9000 prices nothing (Decision #598).
    v_out := projects.fund_ticket(v_project, v_t3);
    IF NOT (v_out ->> 'prepaid')::boolean OR (v_out ->> 'amount_cents')::bigint <> 51750 THEN
        RAISE EXCEPTION 'FAIL 7: fund_ticket %', v_out;
    END IF;
    RAISE NOTICE 'PASS 7 fund_ticket holds an unclaimed ticket prepaid';
    -- #endregion

    -- #region 8. An INDIVIDUAL client funds from their own wallet; a stranger cannot
    PERFORM set_config('request.jwt.claims', '', true);
    SELECT p.id, p.owner_user_id INTO v_q, v_qowner
      FROM projects.projects p
     WHERE p.client_business_id IS NULL AND p.format = 'pipeline' AND p.structure_variation = 'standard'
       AND p.owner_user_id <> v_fl AND p.source_blueprint_id IS NULL
     ORDER BY p.id LIMIT 1;
    IF v_q IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no individual pipeline project'; END IF;
    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_q, 'Probe individual stage', 992, 'open', 12000) RETURNING id INTO v_qstage;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description)
    VALUES (v_q, v_qstage, 'Probe Q1', '{"t":"x"}', 'A description.') RETURNING id INTO v_qt;
    v_wtype := finance.fn_person_wallet_type(v_qowner);
    PERFORM finance.fn_ensure_wallet(v_wtype, v_qowner, (SELECT upper(COALESCE(currency, 'USD')) FROM projects.projects WHERE id = v_q));
    PERFORM finance.fn_wallet_credit(v_qowner, v_wtype, (SELECT upper(COALESCE(currency, 'USD')) FROM projects.projects WHERE id = v_q),
        12420, 'topup', 'inbound_payments', gen_random_uuid()); -- 12000 + 420

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fl, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.fund_stage(v_q, v_qstage, (projects.fn_stage_funding_need(v_qstage) ->> 'amount_cents')::bigint); v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE;
    END;
    -- The funder predicate's typed refusal (BB2): only the owner funds a personal project.
    IF v_ok OR v_code <> 'PK403' THEN RAISE EXCEPTION 'FAIL 8: a non-owner funded an individual stage % %', v_ok, v_code; END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_qowner, 'role', 'authenticated')::text, true);
    v_out := projects.get_stage_funding_quote(v_q, v_qstage);
    IF v_out ->> 'payer_scope' <> 'personal' OR (v_out ->> 'wallet_balance_cents')::bigint < 12420
       OR (v_out ->> 'amount_cents')::bigint <> 12420 THEN
        RAISE EXCEPTION 'FAIL 8: individual quote %', v_out;
    END IF;
    v_out := projects.fund_stage(v_q, v_qstage, (projects.fn_stage_funding_need(v_qstage) ->> 'amount_cents')::bigint);
    IF (v_out ->> 'funded_count')::int <> 1 THEN RAISE EXCEPTION 'FAIL 8: individual fund_stage %', v_out; END IF;
    IF NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_qt AND status = 'held'
                    AND payer_user_id = v_qowner AND payer_business_id IS NULL AND payee_id IS NULL) THEN
        RAISE EXCEPTION 'FAIL 8: individual escrow not held prepaid from the owner';
    END IF;
    RAISE NOTICE 'PASS 8 an individual owner funds an open stage from their own wallet; a non-owner is refused';
    -- #endregion

    -- #region TK1 fixture: three stages A, B, C and four New tickets that run through them
    PERFORM set_config('request.jwt.claims', '', true);
    v_wallet := finance.fn_ensure_wallet('business', v_biz, v_currency);
    UPDATE finance.wallets SET approval_threshold_cents = 100000000 WHERE id = v_wallet;
    INSERT INTO finance.spending_limits (wallet_id, member_user_id, cap_cents, per_transaction_cents, period_interval, spent_cents)
    VALUES (v_wallet, v_owner, NULL, NULL, 'total', 0)
    ON CONFLICT (wallet_id, member_user_id)
        DO UPDATE SET cap_cents = NULL, per_transaction_cents = NULL, period_interval = 'total', spent_cents = 0;
    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe TK1 A', 993, 'open', 40000) RETURNING id INTO v_ta;
    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe TK1 B', 994, 'open', 60000) RETURNING id INTO v_tb;
    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe TK1 C', 995, 'open', 25000) RETURNING id INTO v_tc;
    INSERT INTO projects.tickets (project_id, current_stage_id, status, title, description, text_description, required_stages)
    SELECT v_project, NULL, 'backlog', 'Probe TK1 K' || n, '{"t":"x"}', 'A description.',
           jsonb_build_array(jsonb_build_object('stage_id', v_ta, 'order', 0),
                             jsonb_build_object('stage_id', v_tb, 'order', 1),
                             jsonb_build_object('stage_id', v_tc, 'order', 2))
      FROM generate_series(1, 4) n;
    SELECT id INTO v_k1 FROM projects.tickets WHERE project_id = v_project AND title = 'Probe TK1 K1';
    SELECT id INTO v_k2 FROM projects.tickets WHERE project_id = v_project AND title = 'Probe TK1 K2';
    SELECT id INTO v_k3 FROM projects.tickets WHERE project_id = v_project AND title = 'Probe TK1 K3';
    SELECT id INTO v_k4 FROM projects.tickets WHERE project_id = v_project AND title = 'Probe TK1 K4';
    -- Someone signed in with no access to the project.
    FOR r IN SELECT fp.user_id FROM org.freelancer_profiles fp
              WHERE fp.user_id NOT IN (v_owner, v_fl) ORDER BY fp.user_id LIMIT 40
    LOOP
        PERFORM set_config('request.jwt.claims', json_build_object('sub', r.user_id, 'role', 'authenticated')::text, true);
        IF NOT projects.has_project_access(v_project) THEN v_stranger := r.user_id; EXIT; END IF;
    END LOOP;
    IF v_stranger IS NULL THEN RAISE EXCEPTION 'FAIL fixture: nobody without access to the project'; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fl, 'role', 'authenticated')::text, true);
    IF NOT projects.has_project_access(v_project) THEN RAISE EXCEPTION 'FAIL fixture: the freelancer has no access to the project'; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    v_out := projects.fund_ticket(v_project, v_k1, ARRAY[v_ta, v_tb, v_tc]);
    IF (v_out ->> 'held')::boolean IS NOT TRUE OR jsonb_array_length(v_out -> 'reserved_stage_ids') <> 2 THEN
        RAISE EXCEPTION 'FAIL fixture: K1 funding %', v_out;
    END IF;
    -- #endregion

    -- #region 9. (b) Anyone on the project sees WHICH stages are prepaid, never the amounts
    IF to_regprocedure('projects.get_project_prepaid_stages(uuid)') IS NULL THEN
        RAISE EXCEPTION 'FAIL 9: no reader tells a payee which stages are prepaid (projects.get_project_prepaid_stages)';
    END IF;
    -- The escrow rows stay payer-side: under RLS the freelancer reads none of K1's reservations.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fl, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_n FROM finance.escrows WHERE ticket_id = v_k1 AND status = 'reserved';
    RESET ROLE;
    IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 9: the freelancer reads % reservation rows (amounts) under RLS', v_n; END IF;
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT count(*) FROM projects.get_project_prepaid_stages($1) WHERE ticket_id = $2 AND stage_id IN ($3, $4)'
       INTO v_n USING v_project, v_k1, v_tb, v_tc;
    RESET ROLE;
    IF v_n <> 2 THEN RAISE EXCEPTION 'FAIL 9: the freelancer sees % of K1''s two prepaid stages', v_n; END IF;
    IF pg_get_function_result('projects.get_project_prepaid_stages(uuid)'::regprocedure) <> 'TABLE(ticket_id uuid, stage_id uuid)' THEN
        RAISE EXCEPTION 'FAIL 9: the reader answers more than which stages: %',
            pg_get_function_result('projects.get_project_prepaid_stages(uuid)'::regprocedure);
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    BEGIN
        EXECUTE 'SELECT count(*) FROM projects.get_project_prepaid_stages($1)' INTO v_n USING v_project;
        v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE;
    END;
    RESET ROLE;
    IF v_ok OR v_code <> '42501' THEN RAISE EXCEPTION 'FAIL 9: a stranger read the prepaid stages % %', v_ok, v_code; END IF;
    IF has_function_privilege('anon', 'projects.get_project_prepaid_stages(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 9: anon may call the reader';
    END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    RAISE NOTICE 'PASS 9 the freelancer sees K1''s two prepaid stages through the reader (ids only), reads no reservation row, a stranger is refused (42501)';
    -- #endregion

    -- #region 10. (c) A reservation keeps the price it was bought at; arrival never reprices it
    UPDATE projects.project_stages SET unit_price_cents = 90000 WHERE id = v_tb;
    PERFORM set_config('request.jwt.claims', '', true);
    -- A is unbound, so releasing it refunds it (#197); then K1 arrives in B, as a move would bring it.
    PERFORM finance.fn_release_ticket_escrow(v_k1);
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE id = v_wallet;
    UPDATE projects.tickets SET current_stage_id = v_tb WHERE id = v_k1;
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE id = v_wallet;
    SELECT e.amount_cents, e.hold_total_cents, e.status INTO v_row
      FROM finance.escrows e WHERE e.ticket_id = v_k1 AND e.project_stage_id = v_tb AND e.status = 'held';
    IF v_row.amount_cents IS DISTINCT FROM 60000::bigint OR v_row.hold_total_cents IS DISTINCT FROM 62100::bigint
       OR v_after <> v_before THEN
        RAISE EXCEPTION 'FAIL 10: arrival in a repriced B held % and moved the wallet by %', v_row.hold_total_cents, v_before - v_after;
    END IF;
    UPDATE projects.project_stages SET unit_price_cents = 60000 WHERE id = v_tb;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    RAISE NOTICE 'PASS 10 B repriced 60000 -> 90000 after it was prepaid: arrival held the 60000 it was bought at and its 2100 fee, no debit';
    -- #endregion

    -- #region 11. (d) The payer gets one prepaid stage back while it is only reserved
    IF to_regprocedure('projects.refund_ticket_stage_reservation(uuid,uuid)') IS NULL THEN
        RAISE EXCEPTION 'FAIL 11: no door refunds one prepaid stage (projects.refund_ticket_stage_reservation)';
    END IF;
    v_out := projects.fund_ticket(v_project, v_k2, ARRAY[v_ta, v_tb, v_tc]);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fl, 'role', 'authenticated')::text, true);
    BEGIN
        EXECUTE 'SELECT projects.refund_ticket_stage_reservation($1, $2)' USING v_k2, v_tc; v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE;
    END;
    IF v_ok OR v_code <> 'PK403' THEN RAISE EXCEPTION 'FAIL 11: the freelancer refunded a prepaid stage % %', v_ok, v_code; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE id = v_wallet;
    EXECUTE 'SELECT projects.refund_ticket_stage_reservation($1, $2)' INTO v_out USING v_k2, v_tc;
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE id = v_wallet;
    IF v_after - v_before <> 25875 OR (v_out ->> 'amount_cents')::bigint <> 25875
       OR NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_k2 AND project_stage_id = v_tc AND status = 'refunded')
       OR NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_k2 AND project_stage_id = v_tb AND status = 'reserved')
       OR NOT EXISTS (SELECT 1 FROM projects.ticket_history h WHERE h.ticket_id = v_k2 AND h.action_type = 'prepaid_stage_refunded'
                       AND h.new_stage_id = v_tc AND h.changes ->> 'reason' = 'refunded_by_payer') THEN
        RAISE EXCEPTION 'FAIL 11: refunding C returned % (%)', v_after - v_before, v_out;
    END IF;
    BEGIN
        EXECUTE 'SELECT projects.refund_ticket_stage_reservation($1, $2)' USING v_k2, v_tc; v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE;
    END;
    IF v_ok OR v_code <> 'PF409' THEN RAISE EXCEPTION 'FAIL 11: a second refund of C % %', v_ok, v_code; END IF;
    BEGIN
        EXECUTE 'SELECT projects.refund_ticket_stage_reservation($1, $2)' USING v_k2, v_ta; v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE;
    END;
    IF v_ok OR v_code <> 'PF409' THEN RAISE EXCEPTION 'FAIL 11: refunding the held stage A % %', v_ok, v_code; END IF;
    IF has_function_privilege('anon', 'projects.refund_ticket_stage_reservation(uuid,uuid)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'projects.refund_ticket_stage_reservation(uuid,uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 11: the door''s grant';
    END IF;
    RAISE NOTICE 'PASS 11 the payer got C''s 25875 back (B still prepaid); a freelancer is refused (PK403), a second refund and the held stage are refused (PF409)';
    -- #endregion

    -- #region 12. (e) A ticket sent back to New gives its reservations back
    v_out := projects.fund_ticket(v_project, v_k3, ARRAY[v_ta, v_tb]);
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE id = v_wallet;
    PERFORM projects.move_ticket(v_k3, 'backlog'::ticket_status, NULL, NULL, NULL, true);
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE id = v_wallet;
    IF (SELECT current_stage_id FROM projects.tickets WHERE id = v_k3) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 12: K3 did not go back to New';
    END IF;
    IF v_after - v_before <> 62100
       OR NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_k3 AND project_stage_id = v_tb AND status = 'refunded')
       OR NOT EXISTS (SELECT 1 FROM projects.ticket_history h WHERE h.ticket_id = v_k3 AND h.action_type = 'prepaid_stage_refunded'
                       AND h.new_stage_id = v_tb AND h.changes ->> 'reason' = 'sent_to_new') THEN
        RAISE EXCEPTION 'FAIL 12: sent to New, K3 gave back % of B''s 62100', v_after - v_before;
    END IF;
    RAISE NOTICE 'PASS 12 K3 sent back to New: B''s 62100 reservation came back';
    -- #endregion

    -- #region 13. (e) A reservation on the stage a New ticket is funded in comes back
    v_out := projects.fund_ticket(v_project, v_k4, ARRAY[v_tb, v_tc]);
    IF (SELECT current_stage_id FROM projects.tickets WHERE id = v_k4) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 13: reservations alone placed K4 (%)', v_out;
    END IF;
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE id = v_wallet;
    UPDATE projects.tickets
       SET required_stages = jsonb_build_array(jsonb_build_object('stage_id', v_tb, 'order', 1),
                                               jsonb_build_object('stage_id', v_tc, 'order', 2))
     WHERE id = v_k4;
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE id = v_wallet;
    IF v_after - v_before <> 62100
       OR NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_k4 AND project_stage_id = v_tb AND status = 'refunded')
       OR NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_k4 AND project_stage_id = v_tc AND status = 'reserved')
       OR NOT EXISTS (SELECT 1 FROM projects.ticket_history h WHERE h.ticket_id = v_k4 AND h.action_type = 'prepaid_stage_refunded'
                       AND h.new_stage_id = v_tb AND h.changes ->> 'reason' = 'funding_stage_reserved') THEN
        RAISE EXCEPTION 'FAIL 13: dropping A left B as K4''s funding stage, reserved; it gave back %', v_after - v_before;
    END IF;
    RAISE NOTICE 'PASS 13 A dropped from K4 in New: B, now its funding stage, gave its 62100 back; C still prepaid';
    -- #endregion

    -- #region 14. A re-price between the quote and the commit refuses and holds nothing (FCA N8, DB14)
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe N8 wallet', 996, 'open', 20000) RETURNING id INTO v_n8;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description)
    VALUES (v_project, v_n8, 'Probe N8 W1', '{"t":"x"}', 'A description.') RETURNING id INTO v_n8t;
    v_out := projects.get_stage_funding_quote(v_project, v_n8);
    -- 20000 + 700.
    IF (v_out ->> 'amount_cents')::bigint <> 20700 THEN RAISE EXCEPTION 'FAIL 14: quote %', v_out; END IF;
    -- The seller re-prices the stage to 35000 (+ 1225 = 36225) after the payer was shown 20700.
    UPDATE projects.project_stages SET unit_price_cents = 35000 WHERE id = v_n8;
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE id = v_wallet;
    BEGIN
        PERFORM projects.fund_stage(v_project, v_n8, (v_out ->> 'amount_cents')::bigint); v_ok := true;
    EXCEPTION WHEN OTHERS THEN
        v_ok := false;
        GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    END;
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE id = v_wallet;
    IF v_ok OR v_code <> 'PC409' OR v_msg NOT LIKE 'price_changed%'
       OR (v_detail::jsonb ->> 'amount_minor')::bigint <> 36225 OR (v_detail::jsonb ->> 'expected_minor')::bigint <> 20700 THEN
        RAISE EXCEPTION 'FAIL 14a: a stale figure must refuse PC409 price_changed naming 36225, got % % % %', v_ok, v_code, v_msg, v_detail;
    END IF;
    IF v_after <> v_before OR EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_n8t) THEN
        RAISE EXCEPTION 'FAIL 14a: a refused stage moved % or held an escrow', v_before - v_after;
    END IF;
    RAISE NOTICE 'PASS 14a wallet: quoted 20700, re-priced to 36225, fund_stage(20700) refused PC409 price_changed, nothing held';

    BEGIN
        PERFORM projects.fund_stage(v_project, v_n8, 20700, NULL); v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE; v_msg := SQLERRM;
    END;
    IF v_ok OR v_code <> 'PC409' OR v_msg NOT LIKE 'price_changed%' THEN
        RAISE EXCEPTION 'FAIL 14b: the client''s door must refuse the stale figure too, got % % %', v_ok, v_code, v_msg;
    END IF;
    BEGIN
        PERFORM projects.fund_stage(v_project, v_n8, NULL::bigint); v_ok := true;
    EXCEPTION WHEN OTHERS THEN v_ok := false; v_code := SQLSTATE; v_msg := SQLERRM;
    END;
    IF v_ok OR v_code <> '22023' THEN RAISE EXCEPTION 'FAIL 14b: no figure must refuse 22023, got % %', v_ok, v_code; END IF;
    RAISE NOTICE 'PASS 14b the client''s door (with the Escrow Terms) refuses the stale figure; no figure is refused 22023';

    v_out := projects.fund_stage(v_project, v_n8, 36225);
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE id = v_wallet;
    IF (v_out ->> 'funded_count')::int <> 1 OR v_before - v_after <> 36225 THEN
        RAISE EXCEPTION 'FAIL 14c: the confirmed 36225 must fund the stage, got % (moved %)', v_out, v_before - v_after;
    END IF;
    RAISE NOTICE 'PASS 14c the figure confirmed again (36225) funds the stage';

    -- The card: the intent is made at 20700, the stage is re-priced, then the payment settles.
    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe N8 card', 997, 'open', 20000) RETURNING id INTO v_n8;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description)
    VALUES (v_project, v_n8, 'Probe N8 C1', '{"t":"x"}', 'A description.') RETURNING id INTO v_n8t;
    v_pay := finance.begin_card_payment('escrow_lock', NULL, v_project, v_n8, 20700, v_currency, 'probe-db14-key-a');
    PERFORM finance.attach_card_payment((v_pay ->> 'id')::uuid, 'pi_probe_db14_a');
    UPDATE projects.project_stages SET unit_price_cents = 35000 WHERE id = v_n8;
    SELECT balance_cents INTO v_before FROM finance.wallets WHERE id = v_wallet;
    PERFORM set_config('request.jwt.claims', '', true);
    v_settle := finance.settle_card_payment('evt_probe_db14_a', 'pi_probe_db14_a', 20700, v_currency, false);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    SELECT balance_cents INTO v_after FROM finance.wallets WHERE id = v_wallet;
    IF v_settle ->> 'lock_status' <> 'failed'
       OR (SELECT lock_error FROM finance.inbound_payments WHERE id = (v_pay ->> 'id')::uuid) NOT LIKE 'price_changed%' THEN
        RAISE EXCEPTION 'FAIL 14d: a card payment for a re-priced stage must fail its lock on price_changed, got % / %',
            v_settle, (SELECT lock_error FROM finance.inbound_payments WHERE id = (v_pay ->> 'id')::uuid);
    END IF;
    IF v_after - v_before <> 20700 OR EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_n8t) THEN
        RAISE EXCEPTION 'FAIL 14d: the payment must stay in the wallet (+%) with nothing held', v_after - v_before;
    END IF;
    RAISE NOTICE 'PASS 14d card: taken for 20700, re-priced to 36225 before settlement: the lock fails on price_changed, the 20700 stays in the wallet, nothing held';
    -- #endregion
END $$;

ROLLBACK;
