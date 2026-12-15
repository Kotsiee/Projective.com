-- =============================================================================================
-- Probe: a client brief cannot be cancelled or archived with money still held (Decision #467,
-- PRD-F22 for briefs; the services rule of #456 for every project kind).
--
-- A seeded business brief holding a claimed ticket in review gets one more ticket the client funds and
-- nobody claims: held on one stage, reserved on the next (Decision #430). Then:
--   1 a plain archive or cancel is refused while anything is held (PF409, HINT 'cancel'); nothing moves
--   2 the preview: one stage to settle at a tier of 0, 25, 50, 75 or 100, each claimed ticket named with
--     its floor (projects.fn_fair_exit_floor) and the lowest one offered; the unclaimed hold and the
--     reservation back at once; every tier's quote accounts for all that is held
--   3 refusals: a stranger, the freelancer, a missing or bad tier, cancel_service on a brief; nothing moves
--   4 an open dispute refuses the cancel with PD409 and the preview says `dispute`
--   5 a session's sitting escrow refuses the cancel (PF409 `sittings`); the preview says `sittings`
--   6 archive passes once each stage is ended under Fair Exit (claimed work held only inside its
--     contest window, which counts as settled), refused before
--   7 the client cancels at the lowest tier offered: the unclaimed ticket back whole at once (its
--     service fee with it), every
--     ticket and stage closed, then Cancelled, the seated freelancers told; the claimed work's escrow
--     waits out a 48-hour contest window at the higher of the pick and its floor (Decision #594,
--     PM-WP4a), and once the window sweep has run each claimed ticket was paid at least its floor's
--     share, to the cent: the freelancer's commission worked out from what this client had released to
--     them before, the client's service fee kept in proportion and the rest of it returned
--     (finance-model.md §1.1, Decision #764)
--   8 conservation (finance.v_conservation_identity, FBP DB16): every refusal, settlement and the
--     cancellation leave each currency's imbalance where the fixture left it
--   9 an ended brief takes no new escrow and cancels once
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a seeded local DB:
--   deno task test:probes brief_cancel
-- =============================================================================================

BEGIN;

-- What an escrow paid out and what it refunded. Paid: every earned credit that names it, to any wallet
-- but its payer's, whether still in the pending window (finance.pending_releases) or already in the
-- ledger (a matured row's transaction is counted once). Refunded: credits to its payer's wallet. Its
-- fee is escrows.platform_fee_cents.
CREATE FUNCTION pg_temp.bc_payer_wallet(p_escrow uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$
    SELECT w.id FROM finance.escrows e
      JOIN finance.wallets w
        ON w.owner_type = finance.fn_escrow_payer_wallet_type(e.payer_business_id, e.payer_user_id)
       AND w.owner_id = COALESCE(e.payer_business_id, e.payer_user_id) AND w.currency = e.currency
     WHERE e.id = p_escrow;
$$;
CREATE FUNCTION pg_temp.bc_paid(p_escrow uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
    SELECT (COALESCE((SELECT SUM(pr.amount_cents) FROM finance.pending_releases pr
                       WHERE pr.escrow_id = p_escrow), 0)
          + COALESCE((SELECT SUM(t.amount_cents) FROM finance.transactions t
                       WHERE t.ref_table = 'escrows' AND t.ref_id = p_escrow AND t.direction = 'credit'
                         AND t.wallet_id IS DISTINCT FROM pg_temp.bc_payer_wallet(p_escrow)
                         AND NOT EXISTS (SELECT 1 FROM finance.pending_releases pr
                                          WHERE pr.transaction_id = t.id)), 0))::bigint;
$$;
CREATE FUNCTION pg_temp.bc_refunded(p_escrow uuid) RETURNS bigint
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(t.amount_cents), 0)::bigint FROM finance.transactions t
     WHERE t.ref_table = 'escrows' AND t.ref_id = p_escrow AND t.direction = 'credit'
       AND t.wallet_id = pg_temp.bc_payer_wallet(p_escrow);
$$;
-- One tier's quote out of a preview stage's five.
CREATE FUNCTION pg_temp.bc_tier(p_tiers jsonb, p_tier integer) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
    SELECT q FROM jsonb_array_elements(p_tiers) q WHERE (q->>'tier')::integer = p_tier;
$$;
-- The seller's commission on releasing a USD share, written out rather than asked of the function under
-- test (finance-model.md §1.1): 12% of what this client has released to this seller up to $1,300, 10% up
-- to $5,200, 8% above, truncated once, at least $1.30 and never above the share.
CREATE FUNCTION pg_temp.bc_fee(p_share bigint, p_position bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN p_share <= 0 THEN 0 ELSE LEAST(p_share, GREATEST(130, (
               LEAST(p_position + p_share, 130000) * 1200 - LEAST(p_position, 130000) * 1200
             + GREATEST(LEAST(p_position + p_share, 520000) - 130000, 0) * 1000
             - GREATEST(LEAST(p_position, 520000) - 130000, 0) * 1000
             + GREATEST(p_position + p_share - 520000, 0) * 800
             - GREATEST(p_position - 520000, 0) * 800) / 10000)) END;
$$;

DO $$
DECLARE
    v_project uuid;
    v_owner uuid;
    v_biz uuid;
    v_currency text;
    v_claimed_ticket uuid;
    v_freelancer uuid;
    v_stranger uuid;
    v_s1 uuid;
    v_sa uuid;
    v_sb uuid;
    v_tu uuid;
    v_tlate uuid;
    v_escrows uuid[];
    v_claimed_escrow uuid;
    v_out jsonb;
    v_preview jsonb;
    v_expected_return bigint;
    v_held_before bigint;
    v_before bigint;
    v_after bigint;
    v_detail text;
    v_hint text;
    v_n integer;
    v_imbalance jsonb;
    v_floors jsonb;
    v_low integer;
    v_bad jsonb;
    v_positions jsonb;
BEGIN
    -- #region 0. Fixtures (as postgres)
    SELECT p.id, p.owner_user_id, p.client_business_id, upper(COALESCE(p.currency, 'USD')), tk.id,
           tk.current_assignee_id, ps.id
      INTO v_project, v_owner, v_biz, v_currency, v_claimed_ticket, v_freelancer, v_s1
      FROM projects.projects p
      JOIN projects.tickets tk ON tk.project_id = p.id
      JOIN finance.escrows e ON e.ticket_id = tk.id AND e.status = 'held' AND e.payee_id IS NOT NULL
      JOIN projects.project_stages ps ON ps.id = e.project_stage_id
     WHERE p.client_user_id IS NULL AND p.source_blueprint_id IS NULL AND p.status = 'active'
       AND p.client_business_id IS NOT NULL AND p.format = 'pipeline'
       AND tk.status = 'in_review' AND tk.current_assignee_id IS NOT NULL
       AND ps.status IN ('open', 'assigned', 'in_progress', 'submitted', 'revisions')
     ORDER BY p.id, tk.id
     LIMIT 1;
    IF v_project IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: no active business brief holding a claimed ticket in review';
    END IF;
    IF v_currency <> 'USD' THEN RAISE EXCEPTION 'FAIL fixture: the brief is in %, and this probe''s brackets are USD', v_currency; END IF;
    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE u.user_id NOT IN (v_owner, v_freelancer)
       AND NOT EXISTS (SELECT 1 FROM projects.project_participants pp
                        WHERE pp.project_id = v_project AND pp.profile_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.business_members bm WHERE bm.business_id = v_biz AND bm.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;
    IF v_stranger IS NULL THEN RAISE EXCEPTION 'FAIL fixture: no stranger'; END IF;

    UPDATE org.business_profiles SET kyb_status = 'verified' WHERE id = v_biz;
    PERFORM finance.fn_ensure_wallet('business', v_biz, v_currency);
    PERFORM finance.fn_wallet_credit(v_biz, 'business', v_currency, 5000000, 'topup', 'inbound_payments', gen_random_uuid());

    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe 467 A', 990, 'open', 40000) RETURNING id INTO v_sa;
    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (v_project, 'Probe 467 B', 991, 'open', 60000) RETURNING id INTO v_sb;
    INSERT INTO projects.tickets (project_id, current_stage_id, status, title, description, text_description, required_stages)
    VALUES (v_project, v_sa, 'backlog', 'Probe 467 unclaimed', '{"t":"x"}', 'A description.',
            jsonb_build_array(jsonb_build_object('stage_id', v_sa, 'order', 0), jsonb_build_object('stage_id', v_sb, 'order', 1)))
    RETURNING id INTO v_tu;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    IF NOT projects.can_review_project(v_project) THEN RAISE EXCEPTION 'FAIL fixture: the owner cannot review'; END IF;
    v_out := projects.fund_ticket(v_project, v_tu, ARRAY[v_sa, v_sb]);
    IF NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_tu AND status = 'held' AND project_stage_id = v_sa AND payee_id IS NULL)
        OR NOT EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_tu AND status = 'reserved' AND project_stage_id = v_sb) THEN
        RAISE EXCEPTION 'FAIL fixture: the unclaimed ticket is not held prepaid on A and reserved on B: %', v_out;
    END IF;

    SELECT array_agg(e.id ORDER BY e.id) INTO v_escrows
      FROM finance.escrows e JOIN projects.project_stages ps ON ps.id = e.project_stage_id
     WHERE ps.project_id = v_project AND e.status IN ('held', 'reserved');
    SELECT COALESCE(SUM(hold_total_cents), 0) INTO v_held_before FROM finance.escrows WHERE id = ANY (v_escrows);
    SELECT e.id INTO v_claimed_escrow FROM finance.escrows e
     WHERE e.ticket_id = v_claimed_ticket AND e.status = 'held' ORDER BY e.id LIMIT 1;
    RAISE NOTICE 'fixture project=% owner=% freelancer=% stage=% held+reserved=% % over % escrows',
        v_project, v_owner, v_freelancer, v_s1, v_held_before, v_currency, cardinality(v_escrows);
    -- The fixture's credit has no payment behind it, so the identity is measured from here on.
    v_imbalance := (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c);
    -- #endregion

    -- #region 1. A plain archive or cancel is refused while money is held
    BEGIN
        PERFORM projects.set_project_status(v_project, 'archived'::project_status);
        RAISE EXCEPTION 'FAIL 1 a brief holding escrow was archived';
    EXCEPTION WHEN SQLSTATE 'PF409' THEN
        GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT, v_detail = PG_EXCEPTION_DETAIL;
        IF v_hint <> 'cancel' OR (v_detail::jsonb->>'reason') <> 'escrow_held' THEN
            RAISE EXCEPTION 'FAIL 1 archive refusal hint=% detail=%', v_hint, v_detail;
        END IF;
        RAISE NOTICE 'PASS 1 archive refused while money is held (PF409, HINT cancel): %', SQLERRM;
    END;
    BEGIN
        PERFORM projects.set_project_status(v_project, 'cancelled'::project_status);
        RAISE EXCEPTION 'FAIL 1 a brief holding escrow was cancelled without settling';
    EXCEPTION WHEN SQLSTATE 'PF409' THEN
        RAISE NOTICE 'PASS 1 a plain cancel refused while money is held (PF409)';
    END;
    -- #endregion

    -- #region 2. The preview
    v_expected_return := 103500;  -- A 40000 + its 1400 service fee, B 60000 + its 2100 (3.5% each)
    v_preview := projects.preview_project_cancel(v_project);
    IF v_preview->>'kind' <> 'project' OR (v_preview->>'cancellable')::boolean IS NOT TRUE
        OR v_preview->>'blocked' IS NOT NULL
        OR jsonb_array_length(v_preview->'stages') <> 1
        OR (v_preview->'stages'->0->>'stage_id')::uuid <> v_s1
        OR (SELECT array_agg((q->>'tier')::integer ORDER BY n)
              FROM jsonb_array_elements(v_preview->'stages'->0->'tiers') WITH ORDINALITY x(q, n)) <> ARRAY[0, 25, 50, 75, 100]
        OR (v_preview->>'returned_cents')::bigint <> v_expected_return
        OR (v_preview->>'contest_hours')::integer <> 48
        OR (v_preview->>'tickets_to_cancel')::integer <> (SELECT count(*) FROM projects.tickets
                                                           WHERE project_id = v_project
                                                             AND status NOT IN ('completed', 'cancelled')) THEN
        RAISE EXCEPTION 'FAIL 2 preview: % (expected % back, stage %)', v_preview, v_expected_return, v_s1;
    END IF;
    -- Every claimed ticket on the stage is named with its floor, as fn_fair_exit_floor reads it, and the
    -- lowest tier offered is the lowest of them.
    v_floors := v_preview->'stages'->0->'floors';
    v_low := (v_preview->'stages'->0->>'lowest_floor')::integer;
    IF jsonb_array_length(v_floors) <> (SELECT count(DISTINCT e.ticket_id) FROM finance.escrows e
                                          JOIN projects.tickets tk ON tk.id = e.ticket_id
                                         WHERE e.project_stage_id = v_s1 AND e.status = 'held'
                                           AND tk.current_assignee_id IS NOT NULL)
        OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_floors) f WHERE (f->>'ticket_id')::uuid = v_claimed_ticket)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_floors) f
                    CROSS JOIN LATERAL projects.fn_fair_exit_floor((f->>'ticket_id')::uuid, v_s1) x
                    WHERE x.floor_tier <> (f->>'floor_tier')::integer OR x.basis <> f->>'basis')
        OR v_low IS DISTINCT FROM (SELECT min((f->>'floor_tier')::integer) FROM jsonb_array_elements(v_floors) f) THEN
        RAISE EXCEPTION 'FAIL 2 preview floors: % (lowest %)', v_floors, v_low;
    END IF;
    -- Every tier's quote accounts for all that is held (the service fee Projective keeps beside the
    -- commission), and counts the tickets whose floor it sits under.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_preview->'stages'->0->'tiers') q
                WHERE (v_preview->>'returned_cents')::bigint + (q->>'freelancer_paid_cents')::bigint
                      + (q->>'fee_cents')::bigint + (q->>'service_fee_cents')::bigint
                      + (q->>'client_refunded_cents')::bigint <> v_held_before
                   OR (q->>'raised_count')::integer <> (SELECT count(*) FROM jsonb_array_elements(v_floors) f
                                                         WHERE (f->>'floor_tier')::integer > (q->>'tier')::integer)) THEN
        RAISE EXCEPTION 'FAIL 2 a tier''s quote does not account for % held, or miscounts its floors: %', v_held_before, v_preview;
    END IF;
    RAISE NOTICE 'PASS 2 preview: stage % needs a tier of 0-100 (floors %, lowest %), % back at once, every quote accounts for all % held',
        v_s1, (SELECT string_agg(f->>'floor_tier' || ' ' || (f->>'basis'), ', ') FROM jsonb_array_elements(v_floors) f),
        v_low, v_expected_return, v_held_before;
    -- #endregion

    -- #region 3. Refusals — nothing moves
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.cancel_project(v_project, jsonb_build_object(v_s1::text, 50));
        RAISE EXCEPTION 'FAIL 3 a stranger cancelled the brief';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 3 a stranger cannot cancel';
    END;
    BEGIN
        PERFORM projects.preview_project_cancel(v_project);
        RAISE EXCEPTION 'FAIL 3 a stranger read the preview';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 3 a stranger cannot read the preview';
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_freelancer, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.cancel_project(v_project, jsonb_build_object(v_s1::text, 75));
        RAISE EXCEPTION 'FAIL 3 the freelancer cancelled the client''s brief and picked their own tier';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS 3 the freelancer cannot cancel';
    END;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM projects.cancel_project(v_project, '{}'::jsonb);
        RAISE EXCEPTION 'FAIL 3 claimed work was cancelled with no tier';
    EXCEPTION WHEN SQLSTATE '22023' THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
        IF (v_detail::jsonb->>'reason') <> 'tier_required'
            OR (v_detail::jsonb->'stages'->0->>'stage_id')::uuid <> v_s1 THEN
            RAISE EXCEPTION 'FAIL 3 tier refusal detail: %', v_detail;
        END IF;
        RAISE NOTICE 'PASS 3 a missing tier is refused, naming the claimed stage';
    END;
    BEGIN
        PERFORM projects.cancel_project(v_project, jsonb_build_object(v_s1::text, 60));
        RAISE EXCEPTION 'FAIL 3 a 60%% tier was accepted';
    EXCEPTION WHEN SQLSTATE '22023' THEN
        RAISE NOTICE 'PASS 3 a tier outside 0/25/50/75/100 is refused';
    END;
    BEGIN
        PERFORM projects.cancel_service(v_project, jsonb_build_object(v_s1::text, 50));
        RAISE EXCEPTION 'FAIL 3 cancel_service took a brief';
    EXCEPTION WHEN SQLSTATE '22023' THEN
        RAISE NOTICE 'PASS 3 cancel_service stays a bought service''s door';
    END;
    IF (SELECT COALESCE(SUM(hold_total_cents), 0) FROM finance.escrows
         WHERE id = ANY (v_escrows) AND status IN ('held', 'reserved')) <> v_held_before THEN
        RAISE EXCEPTION 'FAIL 3 a refusal moved money';
    END IF;
    RAISE NOTICE 'PASS 3 every refusal left % held', v_held_before;
    -- #endregion

    -- #region 4. An open dispute refuses the cancel (PD409) instead of settling around it
    BEGIN
        PERFORM set_config('request.jwt.claims', '', true);
        INSERT INTO finance.disputes (subject_kind, escrow_id, ticket_id, stage_id, claimant_side, opened_by_profile, reason)
        SELECT 'ticket_escrow', e.id, e.ticket_id, e.project_stage_id, 'payer', v_owner,
               'Probe 467: the work in review is disputed'
          FROM finance.escrows e WHERE e.id = v_claimed_escrow;
        PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
        v_preview := projects.preview_project_cancel(v_project);
        IF (v_preview->>'cancellable')::boolean OR v_preview->>'blocked' <> 'dispute' THEN
            RAISE EXCEPTION 'FAIL 4 the preview did not report the dispute: %', v_preview;
        END IF;
        RAISE NOTICE 'PASS 4 the preview reports blocked = dispute';
        PERFORM projects.cancel_project(v_project, jsonb_build_object(v_s1::text, 50));
        RAISE EXCEPTION 'FAIL 4 a disputed brief was cancelled';
    EXCEPTION WHEN SQLSTATE 'PD409' THEN
        RAISE NOTICE 'PASS 4 an open dispute refuses the cancel (PD409): %', SQLERRM;
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    IF (SELECT COALESCE(SUM(hold_total_cents), 0) FROM finance.escrows
         WHERE id = ANY (v_escrows) AND status IN ('held', 'reserved')) <> v_held_before THEN
        RAISE EXCEPTION 'FAIL 4 the disputed cancel moved money';
    END IF;
    -- #endregion

    -- #region 5. A session's sitting escrow is not this door's to split
    BEGIN
        PERFORM set_config('request.jwt.claims', '', true);
        INSERT INTO finance.escrows (project_stage_id, payer_business_id, payee_type, payee_id, amount_cents, currency, status)
        VALUES (v_sa, v_biz, 'freelancer', v_freelancer, 1000, v_currency, 'held');
        PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
        IF projects.preview_project_cancel(v_project)->>'blocked' <> 'sittings' THEN
            RAISE EXCEPTION 'FAIL 5 the preview did not report sitting escrow';
        END IF;
        PERFORM projects.cancel_project(v_project, jsonb_build_object(v_s1::text, 50));
        RAISE EXCEPTION 'FAIL 5 a ticketless hold was cancelled around';
    EXCEPTION WHEN SQLSTATE 'PF409' THEN
        GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
        IF v_hint <> 'sittings' THEN RAISE EXCEPTION 'FAIL 5 sittings refusal hint %', v_hint; END IF;
        RAISE NOTICE 'PASS 5 a ticketless (sitting) hold refuses the cancel (PF409 sittings); the preview says so';
    END;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    -- #endregion

    -- #region 6. Archive passes once the money is settled: money a contest window owns counts as settled
    BEGIN
        PERFORM projects.cancel_stage_fair_exit(v_project, v_s1, 50);
        PERFORM projects.cancel_stage_fair_exit(v_project, v_sa, 50);
        PERFORM finance.fn_refund_ticket_reservations(v_tu, NULL, 'probe');
        IF EXISTS (SELECT 1 FROM finance.escrows e JOIN projects.project_stages ps ON ps.id = e.project_stage_id
                    WHERE ps.project_id = v_project
                      AND (e.status = 'reserved'
                           OR (e.status = 'held' AND NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                                                                   WHERE w.escrow_id = e.id AND w.status = 'open')))) THEN
            RAISE EXCEPTION 'FAIL 6 fixture: money still held outside a contest window after ending each stage';
        END IF;
        PERFORM projects.set_project_status(v_project, 'archived'::project_status, 'Settled stage by stage');
        IF (SELECT status FROM projects.projects WHERE id = v_project) <> 'archived'::project_status THEN
            RAISE EXCEPTION 'FAIL 6 the settled brief did not archive';
        END IF;
        RAISE EXCEPTION 'probe-rollback' USING ERRCODE = 'P0001';
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        IF SQLERRM <> 'probe-rollback' THEN RAISE; END IF;
        RAISE NOTICE 'PASS 6 once every stage is ended (claimed work held only in its contest window) the brief archives (rolled back)';
    END;
    -- #endregion

    -- #region 7. The client cancels at the lowest tier offered: settled, then Cancelled; once the contest
    -- windows close, each claimed ticket is paid at least its floor
    SELECT balance_cents INTO v_before FROM finance.wallets
     WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    v_preview := projects.preview_project_cancel(v_project);
    v_floors := v_preview->'stages'->0->'floors';
    v_low := (v_preview->'stages'->0->>'lowest_floor')::integer;
    -- Where each claimed escrow's client and seller stand before anything is released.
    SELECT jsonb_object_agg(x.payee_id, x.total) INTO v_positions
      FROM (SELECT DISTINCT e.payee_id, COALESCE((SELECT c.released_total_minor FROM finance.client_seller_totals c
                                                   WHERE c.client_id = v_biz AND c.seller_id = e.payee_id AND c.currency = 'USD'), 0) AS total
              FROM finance.escrows e WHERE e.id = ANY (v_escrows) AND e.payee_id IS NOT NULL) x;
    v_out := projects.cancel_project(v_project, jsonb_build_object(v_s1::text, v_low), 'We are stopping the project');
    SELECT balance_cents INTO v_after FROM finance.wallets
     WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;

    IF v_out->>'status' <> 'cancelled' OR v_out->>'kind' <> 'project'
        OR (SELECT status FROM projects.projects WHERE id = v_project) <> 'cancelled'::project_status
        OR NOT EXISTS (SELECT 1 FROM projects.project_status_history h
                        WHERE h.project_id = v_project AND h.to_status = 'cancelled'
                          AND h.reason = 'We are stopping the project' AND h.actor_user_id = v_owner) THEN
        RAISE EXCEPTION 'FAIL 7 the brief did not land cancelled: %', v_out;
    END IF;
    -- The claimed work's escrow stays held, owned by its contest window (Decision #594): one open window
    -- per escrow, at the higher of the pick and its ticket's floor; nothing else is held or reserved.
    -- The windows table has no client privilege; this block runs as postgres.
    IF EXISTS (SELECT 1 FROM finance.escrows e JOIN projects.project_stages ps ON ps.id = e.project_stage_id
                WHERE ps.project_id = v_project
                  AND (e.status = 'reserved'
                       OR (e.status = 'held' AND NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                                                               WHERE w.escrow_id = e.id AND w.status = 'open')))) THEN
        RAISE EXCEPTION 'FAIL 7 escrow is still held or reserved outside a contest window after the cancellation';
    END IF;
    IF EXISTS (SELECT 1 FROM finance.escrows WHERE ticket_id = v_tu AND status <> 'refunded') THEN
        RAISE EXCEPTION 'FAIL 7 the unclaimed ticket''s hold and reservation did not both come back whole';
    END IF;
    IF EXISTS (SELECT 1 FROM finance.escrows e
                WHERE e.id = ANY (v_escrows) AND e.ticket_id <> v_tu
                  AND NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                                    JOIN jsonb_array_elements(v_floors) f ON (f->>'ticket_id')::uuid = w.ticket_id
                                   WHERE w.escrow_id = e.id AND w.status = 'open' AND w.exit_kind = 'project'
                                     AND w.chosen_tier = v_low AND w.floor_tier = (f->>'floor_tier')::integer
                                     AND w.tier = GREATEST(v_low, (f->>'floor_tier')::integer)
                                     AND w.ends_at = now() + interval '48 hours'))
        OR (v_out->>'windows_opened')::integer <> (SELECT count(*) FROM finance.escrows e
                                                    WHERE e.id = ANY (v_escrows) AND e.ticket_id <> v_tu)
        OR (v_out->>'settles_at')::timestamptz IS DISTINCT FROM now() + interval '48 hours' THEN
        RAISE EXCEPTION 'FAIL 7 the claimed work did not each get a 48-hour window at the higher of % and its floor: %',
            v_low, (SELECT jsonb_agg(to_jsonb(w)) FROM projects.fair_exit_windows w
                     WHERE w.escrow_id = ANY (v_escrows));
    END IF;
    IF (v_out->>'freelancer_paid_cents')::bigint <> (pg_temp.bc_tier(v_preview->'stages'->0->'tiers', v_low)->>'freelancer_paid_cents')::bigint
        OR (v_out->>'fee_cents')::bigint <> (pg_temp.bc_tier(v_preview->'stages'->0->'tiers', v_low)->>'fee_cents')::bigint
        OR (v_out->'stages'->0->>'tier')::integer <> v_low THEN
        RAISE EXCEPTION 'FAIL 7 reported paid % at tier % but the tier-% quote said %',
            v_out->>'freelancer_paid_cents', v_out->'stages'->0->>'tier', v_low,
            pg_temp.bc_tier(v_preview->'stages'->0->'tiers', v_low)->>'freelancer_paid_cents';
    END IF;
    IF v_after - v_before <> (v_preview->>'returned_cents')::bigint THEN
        RAISE EXCEPTION 'FAIL 7 the business wallet moved % at the cancel; the unclaimed hold and reservation are %',
            v_after - v_before, v_preview->>'returned_cents';
    END IF;
    IF (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c) IS DISTINCT FROM v_imbalance THEN
        RAISE EXCEPTION 'FAIL 7 conservation: the cancellation moved the identity from % to %',
            v_imbalance, (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c);
    END IF;

    -- The windows close uncontested: the sweep settles each claimed ticket at its window's tier.
    SELECT count(DISTINCT w.ticket_id) INTO v_n FROM projects.fair_exit_windows w
     WHERE w.status = 'open' AND w.ends_at <= now() + interval '49 hours';
    IF v_n < 1 OR projects.fn_settle_fair_exit_windows(now() + interval '49 hours') <> v_n THEN
        RAISE EXCEPTION 'FAIL 7 the window sweep did not settle the % ticket(s) whose window had closed', v_n;
    END IF;
    SELECT balance_cents INTO v_after FROM finance.wallets
     WHERE owner_type = 'business' AND owner_id = v_biz AND currency = v_currency;
    IF EXISTS (SELECT 1 FROM finance.escrows e JOIN projects.project_stages ps ON ps.id = e.project_stage_id
                WHERE ps.project_id = v_project AND e.status IN ('held', 'reserved')) THEN
        RAISE EXCEPTION 'FAIL 7 escrow is still held or reserved after the contest windows closed';
    END IF;
    -- Each claimed ticket was paid exactly its window's tier net of the commission, so at least its floor's
    -- share, and every escrow is accounted for to the cent; tier 0 is a whole, fee-free refund. Each
    -- release starts in the brackets where the pair's earlier ones left off.
    WITH exits AS (
        SELECT e.*, w.tier, w.floor_tier, w.status AS w_status, w.settled_by,
               e.amount_cents * w.tier / 100 AS share, e.amount_cents * w.floor_tier / 100 AS floor_share,
               e.client_fee_cents * w.tier / 100 AS earned
          FROM finance.escrows e
          JOIN projects.fair_exit_windows w ON w.escrow_id = e.id
         WHERE e.id = ANY (v_escrows)
    ), walked AS (
        SELECT x.*, (v_positions->>x.payee_id::text)::bigint
                    + COALESCE(SUM(x.share) OVER (PARTITION BY x.payee_id ORDER BY x.fee_position_minor NULLS FIRST, x.id
                                                  ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)::bigint AS position
          FROM exits x
    )
    SELECT jsonb_agg(jsonb_build_object('escrow', e.id, 'status', e.status, 'held', e.hold_total_cents, 'tier', e.tier,
                                        'floor', e.floor_tier, 'paid', pg_temp.bc_paid(e.id), 'position', e.fee_position_minor,
                                        'fee', e.platform_fee_cents, 'service_fee', e.client_fee_earned_cents,
                                        'refunded', pg_temp.bc_refunded(e.id)))
      INTO v_bad
      FROM walked e
     WHERE e.w_status <> 'settled' OR e.settled_by <> 'window'
            OR e.status::text <> CASE WHEN e.tier = 0 THEN 'refunded' ELSE 'released' END
            OR (e.tier > 0 AND e.fee_position_minor IS DISTINCT FROM e.position)
            OR COALESCE(e.platform_fee_cents, 0) <> pg_temp.bc_fee(e.share, e.position)
            OR pg_temp.bc_paid(e.id) <> e.share - pg_temp.bc_fee(e.share, e.position)
            OR pg_temp.bc_paid(e.id) < e.floor_share - pg_temp.bc_fee(e.floor_share, e.position)
            OR e.client_fee_earned_cents IS DISTINCT FROM e.earned
            OR pg_temp.bc_refunded(e.id) <> e.amount_cents - e.share + e.client_fee_cents - e.earned
            OR pg_temp.bc_paid(e.id) + COALESCE(e.platform_fee_cents, 0) + e.client_fee_earned_cents
               + pg_temp.bc_refunded(e.id) <> e.hold_total_cents;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 7 a claimed ticket was not paid its window''s tier (at least its floor) to the cent: %', v_bad;
    END IF;
    IF (SELECT SUM(pg_temp.bc_paid(e.id)) FROM finance.escrows e WHERE e.id = ANY (v_escrows)) <> (v_out->>'freelancer_paid_cents')::bigint
        OR (SELECT SUM(COALESCE(e.platform_fee_cents, 0)) FROM finance.escrows e WHERE e.id = ANY (v_escrows)) <> (v_out->>'fee_cents')::bigint THEN
        RAISE EXCEPTION 'FAIL 7 the windows paid % (fee %) but the door reported % (fee %)',
            (SELECT SUM(pg_temp.bc_paid(e.id)) FROM finance.escrows e WHERE e.id = ANY (v_escrows)),
            (SELECT SUM(COALESCE(e.platform_fee_cents, 0)) FROM finance.escrows e WHERE e.id = ANY (v_escrows)),
            v_out->>'freelancer_paid_cents', v_out->>'fee_cents';
    END IF;
    IF v_after - v_before <> (v_out->>'client_refunded_cents')::bigint THEN
        RAISE EXCEPTION 'FAIL 7 the business wallet moved % but the door reports % refunded',
            v_after - v_before, v_out->>'client_refunded_cents';
    END IF;
    SELECT count(*) INTO v_n FROM projects.tickets
     WHERE project_id = v_project AND status <> 'cancelled'::ticket_status AND status <> 'completed'::ticket_status;
    IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL 7 % tickets still open on a cancelled brief', v_n; END IF;
    IF EXISTS (SELECT 1 FROM projects.project_stages WHERE project_id = v_project
                AND status IN ('open', 'assigned', 'in_progress', 'submitted', 'revisions')) THEN
        RAISE EXCEPTION 'FAIL 7 a stage is still open on a cancelled brief';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM comms.notifications n
                    WHERE n.user_id = v_freelancer AND n.entity_id = v_project
                      AND n.type IN ('project_cancelled', 'project.cancelled')) THEN
        RAISE EXCEPTION 'FAIL 7 the seated freelancer was not told the brief was cancelled';
    END IF;
    RAISE NOTICE 'PASS 7 cancelled at the lowest tier offered (tier %): % ticket(s) raised to their floor; once the windows closed paid %, fee %, % back to the business wallet; tickets and stages closed; the freelancer told',
        v_low, (SELECT count(*) FROM jsonb_array_elements(v_floors) f WHERE (f->>'floor_tier')::integer > v_low),
        v_out->>'freelancer_paid_cents', v_out->>'fee_cents', v_out->>'client_refunded_cents';
    -- #endregion

    -- #region 8. Conservation, from the identity
    IF (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c) IS DISTINCT FROM v_imbalance THEN
        RAISE EXCEPTION 'FAIL 8 conservation: the brief''s settlement moved the identity from % to %',
            v_imbalance, (SELECT COALESCE(jsonb_object_agg(c.currency, c.imbalance_minor), '{}'::jsonb) FROM finance.v_conservation_identity c);
    END IF;
    RAISE NOTICE 'PASS 8 conservation: settling and cancelling % escrows (% held in all) left each currency''s imbalance where it was',
        cardinality(v_escrows), v_held_before;
    -- #endregion

    -- #region 9. An ended brief takes no new money and cancels once
    BEGIN
        PERFORM projects.cancel_project(v_project, jsonb_build_object(v_s1::text, 50));
        RAISE EXCEPTION 'FAIL 9 a cancelled brief was cancelled again';
    EXCEPTION WHEN SQLSTATE '55000' THEN
        RAISE NOTICE 'PASS 9 a second cancellation is refused';
    END;
    BEGIN
        PERFORM projects.set_project_status(v_project, 'archived'::project_status);
        RAISE EXCEPTION 'FAIL 9 a cancelled brief changed state';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'PASS 9 Cancelled is terminal';
    END;
    PERFORM set_config('request.jwt.claims', '', true);
    INSERT INTO projects.tickets (project_id, owner_user_id, current_stage_id, status, title, description, text_description, required_stages)
    VALUES (v_project, v_owner, v_sa, 'todo', 'Probe 467 late', '{"t":"x"}', 'A description.',
            jsonb_build_array(jsonb_build_object('stage_id', v_sa, 'order', 0)))
    RETURNING id INTO v_tlate;
    BEGIN
        PERFORM finance.fn_hold_ticket_escrow(v_tlate);
        RAISE EXCEPTION 'FAIL 9 escrow was held on a cancelled brief';
    EXCEPTION WHEN SQLSTATE '55000' THEN
        RAISE NOTICE 'PASS 9 a cancelled brief takes no new escrow (%)', SQLERRM;
    END;
    -- #endregion
END $$;

ROLLBACK;
