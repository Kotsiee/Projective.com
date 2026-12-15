-- =============================================================================================
-- 00001230_functions_finance_stripe.sql — the Stripe fiat rails, Phase 1 (Category 1: functions).
-- Root CLAUDE.md §8 Decision #125 · SYSTEM_ARCHITECTURE.md §Integration Blueprints → Stripe.
--
-- Projective's `finance.*` tables are the ledger of record; Stripe owns the fiat rails. Every function
-- here is the DATABASE half of one Stripe flow, and every one of them is SECURITY DEFINER with
-- `search_path = ''`, because each writes tables no client role may write.
--
-- Two doors, never mixed:
--
--   * USER doors (EXECUTE → authenticated) authorise the caller with `auth.uid()` and record what
--     they asked for BEFORE anything is sent to Stripe — begin_card_payment / attach_card_payment /
--     abandon_card_payment, payout_account_for / record_payout_account, begin_identity_verification /
--     attach_identity_session / abandon_identity_verification. None of them can mark money received,
--     an account verified or an identity checked: a caller's word is not evidence of any of those.
--
--   * PROCESSOR doors (EXECUTE → service_role only) apply what Stripe REPORTS, reached only from the
--     signature-verified webhook or from a status read the fat service made itself —
--     settle_card_payment, record_card_payment_failure, apply_identity_event, sync_payout_account,
--     record_transfer_created, record_dispute_opened, record_dispute_updated, record_charge_refunded,
--     record_refund_event.
--
--   * OPERATOR doors (EXECUTE → authenticated, `security.is_admin()` inside) start what only a platform
--     operator may: a card refund (begin_card_refund / record_card_refund_attempt, FBP MR3, Decision
--     #464), read through quote_card_refund and read_unledgered_payments.
--
-- Every processor door is IDEMPOTENT ON THE STRIPE EVENT ID. It claims `stripe:<evt_id>` in
-- finance.idempotency_keys in the SAME transaction as its effects, so a redelivered event (Stripe
-- retries for days) replays the stored outcome instead of moving money twice, and a delivery that
-- failed half-way rolls its claim back with everything else and is simply processed again.
--
-- The charge is NOT a destination charge. The card is charged on the PLATFORM account and the settled
-- amount is credited to a Projective wallet (reason `topup`); an escrow lock then holds the stage's
-- escrow from that wallet through projects.fund_stage — the only implementation of a stage lock. A
-- destination charge would transfer the money to a connected account the moment it is paid, which an
-- escrow held until approval, refundable, and split across a team cannot be (Decision #125).
-- =============================================================================================

-- #region 1. Stripe event claims (webhook idempotency)
-- Claim a Stripe event for processing. TRUE the first time an event id is seen; FALSE when it has
-- already been processed — or is being processed right now by a concurrent delivery, which blocks on
-- the primary key until that transaction ends and then sees its row. Internal: called only from the
-- processor doors below, inside their transaction.
CREATE OR REPLACE FUNCTION finance.fn_claim_stripe_event(p_event_id text, p_event_type text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_event_id IS NULL OR p_event_id !~ '^evt_[A-Za-z0-9_]{1,250}$' THEN
        RAISE EXCEPTION 'event: expected a Stripe event id' USING ERRCODE = '22023';
    END IF;
    INSERT INTO finance.idempotency_keys (key, scope, request_hash, status, response, expires_at)
    VALUES (
        'stripe:' || p_event_id,
        'stripe.webhook',
        pg_catalog.md5(COALESCE(p_event_type, '')),
        'in_progress',
        NULL,
        -- Stripe retries a failing delivery for up to three days; thirty keeps every retry deduplicated
        -- with room to spare, and keeps an unmatched event visible to reconciliation for a month.
        pg_catalog.now() + interval '30 days'
    )
    ON CONFLICT (key) DO NOTHING;
    RETURN FOUND;
END;
$$;

-- Record what processing an event did, on its claim. Returns the outcome so a caller can RETURN it.
CREATE OR REPLACE FUNCTION finance.fn_complete_stripe_event(p_event_id text, p_outcome jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE finance.idempotency_keys
       SET status = 'succeeded', response = p_outcome
     WHERE key = 'stripe:' || p_event_id;
    RETURN p_outcome;
END;
$$;

-- Give a claim back so the event is processed again on Stripe's next delivery. For a door that ends
-- without the effect it exists for (a settlement with no ledger row, Decision #200): completing the
-- claim would turn every retry into a replay of the miss.
CREATE OR REPLACE FUNCTION finance.fn_release_stripe_event(p_event_id text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    DELETE FROM finance.idempotency_keys
     WHERE key = 'stripe:' || p_event_id AND scope = 'stripe.webhook';
END;
$$;

-- The answer for a redelivered event: `replayed`, carrying what the first delivery did.
CREATE OR REPLACE FUNCTION finance.fn_stripe_event_replay(p_event_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pg_catalog.jsonb_build_object(
        'outcome', 'replayed',
        'detail', 'event already processed',
        'first', COALESCE(
            (SELECT k.response FROM finance.idempotency_keys k WHERE k.key = 'stripe:' || p_event_id),
            'null'::jsonb
        )
    );
$$;
-- #endregion

-- #region 2. Card payments — the user doors
-- Start a card payment. Authorises the caller, computes the amount where the database owns it, and
-- records the attempt BEFORE the processor is called, so a PaymentIntent can never exist without a
-- Projective row that says what it is for and who asked.
--
--   wallet_topup — money into a wallet: the payer's own (self-only), or a shared vault the caller
--                  holds `add_funds` on. The amount is the caller's; the currency must be the wallet's.
--                  An archived business's wallet takes nothing in (55000 `business_not_active:`,
--                  org.fn_assert_business_not_archived — Decision #248 (k)), nor does an archived
--                  team's (55000 `team_not_active:`, org.fn_assert_team_not_archived — IW-M5); a
--                  draft's still does. Asked before `add_funds`, which an archive narrows to `view`.
--                  A replay of an attempt a card can still pay (`requires_payment` / `failed`,
--                  either purpose) into an archived wallet is refused the same way.
--   escrow_lock  — fund a stage's escrow by card (the One-Off "upfront" lock, the Pipeline "Buy Now"):
--                  the SAME gates projects.fund_stage applies, evaluated now so nobody is charged for
--                  a lock they could not have made — and again at settlement. The AMOUNT is the sum
--                  finance.fn_hold_ticket_escrow will hold, read from the same columns;
--                  `p_expected_amount` is only what the payer was shown, and a mismatch refuses
--                  rather than charging an amount nobody saw.
--                  With `p_ticket_id` (Decision #166) it funds ONE ticket instead: projects.fund_ticket's
--                  gates, and the amount is that ticket's own price (else its stage's).
--                  With `p_revision_id` (Decision #199) it pays for ONE paid revision round:
--                  projects.fund_paid_revision's gates, and the amount is the round's snapshotted price.
--                  Each amount is the whole hold, the client's service fee included (Decision #764).
--                  A hold below `min_card_payment_minor` is charged at that minimum and the difference,
--                  recorded as `topup_remainder_cents`, stays in the paying wallet. A top-up below it is
--                  refused, so a checkout's payment names the minimum and attach_checkout_order records
--                  the difference.
--                  Once its gates pass it asks for the Escrow Terms, as every client funding door does
--                  (LG3, `p_legal`), so the settlement that funds it later is never the one that asks.
--
-- Idempotent on the caller's attempt key (finance.idempotency_keys, scope `card_payment:<uid>`): the
-- same key and request replays the recorded attempt; the same key with a different request refuses.
CREATE OR REPLACE FUNCTION finance.begin_card_payment(
    p_purpose text,
    p_wallet_id uuid,
    p_project_id uuid,
    p_stage_id uuid,
    p_expected_amount bigint,
    p_currency text,
    p_idempotency_key text,
    p_ticket_id uuid DEFAULT NULL,
    p_revision_id uuid DEFAULT NULL,
    p_fx_quote_id uuid DEFAULT NULL,
    p_legal jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_quote finance.fx_quotes;
    v_order_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_order_expected bigint := p_expected_amount;
    v_charge bigint;
    v_purchase bigint;
    v_scope text;
    v_hash text;
    v_prior finance.idempotency_keys;
    v_existing finance.inbound_payments;
    v_wallet finance.wallets;
    v_wallet_id uuid;
    v_payer uuid;
    v_owner uuid;
    v_stage_status public.stage_status;
    v_project_currency text;
    v_amount bigint;
    v_ticket record;
    v_round record;
    v_payment finance.inbound_payments;
    v_need jsonb;
    v_unpriced int;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to pay' USING ERRCODE = '42501';
    END IF;
    PERFORM org.fn_assert_adult(v_uid);
    IF p_purpose IS NULL OR p_purpose NOT IN ('wallet_topup', 'escrow_lock') THEN
        RAISE EXCEPTION 'purpose: expected wallet_topup or escrow_lock' USING ERRCODE = '22023';
    END IF;
    IF p_idempotency_key IS NULL OR pg_catalog.length(p_idempotency_key) < 8
       OR pg_catalog.length(p_idempotency_key) > 120 THEN
        RAISE EXCEPTION 'idempotencyKey: a payment needs an attempt key between 8 and 120 characters'
            USING ERRCODE = '22023';
    END IF;
    IF v_currency !~ '^[A-Z]{3}$' THEN
        RAISE EXCEPTION 'currency: expected a three-letter currency code' USING ERRCODE = '22023';
    END IF;

    v_scope := 'card_payment:' || v_uid::text;
    -- concat_ws skips NULLs, so a stage or top-up attempt hashes exactly as it did before p_ticket_id
    -- and p_revision_id.
    v_hash := pg_catalog.md5(pg_catalog.concat_ws('|',
        p_purpose, p_wallet_id, p_project_id, p_stage_id, p_expected_amount, v_currency, p_ticket_id,
        p_revision_id, p_fx_quote_id));

    SELECT * INTO v_prior FROM finance.idempotency_keys WHERE key = p_idempotency_key;
    IF FOUND THEN
        IF v_prior.scope <> v_scope OR v_prior.request_hash <> v_hash THEN
            RAISE EXCEPTION 'idempotencyKey: that attempt key was used for a different request'
                USING ERRCODE = '22023';
        END IF;
        SELECT * INTO v_existing FROM finance.inbound_payments WHERE idempotency_key = p_idempotency_key;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'idempotencyKey: that attempt key is already in use' USING ERRCODE = 'PX409';
        END IF;
        -- A replay hands back an attempt a card can still pay (`requires_payment`, or `failed`, which a
        -- retry may still pay); into the wallet of a business archived since it began, it is refused
        -- as a new attempt is (Decision #248 (k)), so the replay charges nobody.
        IF v_existing.status IN ('requires_payment', 'failed') THEN
            SELECT * INTO v_wallet FROM finance.wallets WHERE id = v_existing.wallet_id;
            IF v_wallet.owner_type = 'business' THEN
                PERFORM org.fn_assert_business_not_archived(v_wallet.owner_id);
            ELSIF v_wallet.owner_type = 'team' THEN
                PERFORM org.fn_assert_team_not_archived(v_wallet.owner_id);
            END IF;
        END IF;
        RETURN pg_catalog.to_jsonb(v_existing) || pg_catalog.jsonb_build_object('replayed', true);
    END IF;

    IF p_purpose = 'wallet_topup' THEN
        IF p_wallet_id IS NULL THEN
            RAISE EXCEPTION 'walletId: choose the wallet to top up' USING ERRCODE = '22023';
        END IF;
        IF p_project_id IS NOT NULL OR p_stage_id IS NOT NULL OR p_ticket_id IS NOT NULL
           OR p_revision_id IS NOT NULL THEN
            RAISE EXCEPTION 'stageId: a top-up does not fund a stage' USING ERRCODE = '22023';
        END IF;
        IF p_fx_quote_id IS NOT NULL THEN
            RAISE EXCEPTION 'fxQuoteId: a top-up converts nothing; a checkout attaches its quote with its order'
                USING ERRCODE = '22023';
        END IF;
        IF p_expected_amount IS NULL OR p_expected_amount <= 0 THEN
            RAISE EXCEPTION 'amountMinor: enter an amount to add' USING ERRCODE = '22023';
        END IF;
        SELECT * INTO v_wallet FROM finance.wallets WHERE id = p_wallet_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'walletId: that wallet does not exist' USING ERRCODE = 'P0002';
        END IF;
        -- Nobody is charged for money an archived business or team could not take in (Decision #248
        -- (k), IW-M5); a draft is funded before it publishes (#236 (f)). Asked before `add_funds`, which
        -- an archive narrows to `view`, so the refusal says why. Settlement checks a business again.
        IF v_wallet.owner_type = 'business' THEN
            PERFORM org.fn_assert_business_not_archived(v_wallet.owner_id);
        ELSIF v_wallet.owner_type = 'team' THEN
            PERFORM org.fn_assert_team_not_archived(v_wallet.owner_id);
        END IF;
        -- Adding funds is its own capability, distinct from spending: a personal wallet is self-only,
        -- a shared vault needs `add_funds` on THIS wallet (finance-model.md §14).
        IF NOT (
            (v_wallet.owner_type IN ('user', 'freelancer') AND v_wallet.owner_id = v_uid)
            OR (
                v_wallet.owner_type IN ('team', 'business', 'enterprise')
                AND finance.fn_has_vault_capability(v_wallet.id, v_uid, 'add_funds'::finance.vault_capability)
            )
        ) THEN
            RAISE EXCEPTION 'auth: you can''t add funds to this wallet' USING ERRCODE = '42501';
        END IF;
        IF pg_catalog.upper(v_wallet.currency) <> v_currency THEN
            RAISE EXCEPTION 'currency: this wallet holds %', pg_catalog.upper(v_wallet.currency)
                USING ERRCODE = '22023';
        END IF;
        PERFORM finance.fn_assert_min_card_payment(p_expected_amount, v_currency);
        v_wallet_id := v_wallet.id;
        v_amount := p_expected_amount;
    ELSE
        IF p_project_id IS NULL OR p_stage_id IS NULL THEN
            RAISE EXCEPTION 'stageId: choose the stage to fund' USING ERRCODE = '22023';
        END IF;
        IF p_wallet_id IS NOT NULL THEN
            RAISE EXCEPTION 'walletId: an escrow lock is paid into the client''s wallet, not a chosen one'
                USING ERRCODE = '22023';
        END IF;
        -- A business client pays from its wallet; a project with no client business is paid for by its
        -- OWNER as an individual client (PRODUCT_SPEC §Escrow, Wallets & Finance #5 — "zero friction,
        -- no ID verification"), and only that owner may fund it. The funder predicate fund_stage,
        -- fund_ticket and fund_paid_revision ask too (BB2), so nobody is charged for a lock they refuse.
        IF NOT projects.fn_can_fund_project(p_project_id) THEN
            RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this stage'
                USING ERRCODE = 'PK403';
        END IF;
        SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id), p.currency INTO v_payer, v_owner, v_project_currency
          FROM projects.projects p WHERE p.id = p_project_id;
        -- Paying in the payer's own currency (Decision #435): the quote prices exactly what this lock will
        -- hold, in the project's currency, and the card is charged the quote's amount in its currency.
        IF p_fx_quote_id IS NOT NULL THEN
            SELECT * INTO v_quote FROM finance.fx_quotes q WHERE q.id = p_fx_quote_id;
            IF NOT FOUND OR v_quote.purpose <> 'escrow_lock' OR v_quote.created_by IS DISTINCT FROM v_uid
               OR v_quote.owner_id IS DISTINCT FROM COALESCE(v_payer, v_owner)
               OR v_quote.ref_table IS DISTINCT FROM (CASE WHEN p_revision_id IS NOT NULL THEN 'revisions'
                                                         WHEN p_ticket_id IS NOT NULL THEN 'tickets'
                                                         ELSE 'project_stages' END)
               OR v_quote.ref_id IS DISTINCT FROM COALESCE(p_revision_id, p_ticket_id, p_stage_id) THEN
                RAISE EXCEPTION 'fxQuoteId: that exchange-rate quote is not for this payment' USING ERRCODE = '22023';
            END IF;
            IF v_quote.consumed_at IS NOT NULL OR v_quote.expires_at <= pg_catalog.now() THEN
                RAISE EXCEPTION 'quote_expired: the exchange-rate quote expired — review the new total and try again'
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_quote.from_currency <> v_currency OR v_quote.from_minor IS DISTINCT FROM p_expected_amount THEN
                RAISE EXCEPTION 'expectedAmountMinor: the amount to charge is % minor units of %',
                    v_quote.from_minor, v_quote.from_currency USING ERRCODE = 'PC409';
            END IF;
            v_order_currency := v_quote.to_currency;
            v_order_expected := v_quote.to_minor;
        END IF;
        IF p_revision_id IS NOT NULL THEN
            -- ONE paid revision round (Decision #199): projects.fund_paid_revision's gates, evaluated now
            -- so nobody is charged for a round that could not open — and again at settlement.
            IF p_ticket_id IS NOT NULL THEN
                RAISE EXCEPTION 'ticketId: a revision is paid for on its own, not with a ticket'
                    USING ERRCODE = '22023';
            END IF;
            SELECT rv.status, rv.request_type, rv.price_cents, rv.ticket_id,
                   ps.extra_revision_price_cents AS stage_price, ss.status AS submission_status,
                   tk.current_assignee_id AS assignee,
                   EXISTS (
                       SELECT 1 FROM projects.stage_assignments sa
                        WHERE sa.project_stage_id = ps.id AND sa.assignee_type = 'team'
                          AND sa.status = 'accepted' AND sa.team_id IS NOT NULL
                   ) AS team_seated
              INTO v_round
              FROM projects.stage_revision_requests rv
              JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
              JOIN projects.tickets tk ON tk.id = rv.ticket_id
              LEFT JOIN projects.stage_submissions ss ON ss.id = rv.submission_id
             WHERE rv.id = p_revision_id AND ps.id = p_stage_id AND ps.project_id = p_project_id;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'revisionId: that revision is not in this stage' USING ERRCODE = 'P0002';
            END IF;
            IF v_round.status <> 'awaiting_payment' THEN
                RAISE EXCEPTION 'revisionId: this revision is already paid for or was withdrawn' USING ERRCODE = 'PC409';
            END IF;
            IF v_round.submission_status IS DISTINCT FROM 'pending_review' THEN
                RAISE EXCEPTION 'revisionId: the submission this revision was for has already been decided'
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_round.request_type <> 'paid_revision' OR v_round.price_cents IS DISTINCT FROM v_round.stage_price THEN
                RAISE EXCEPTION 'revisionId: this revision''s price no longer matches the stage''s terms — raise it again'
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_round.assignee IS NULL AND NOT v_round.team_seated THEN
                RAISE EXCEPTION 'revisionId: this ticket has nobody to pay for the revision' USING ERRCODE = 'PC409';
            END IF;
            v_amount := COALESCE(v_round.price_cents, 0);
            IF v_amount <= 0 THEN
                RAISE EXCEPTION 'revisionId: this revision isn''t priced' USING ERRCODE = 'PC409';
            END IF;
            PERFORM finance.fn_assert_min_stage_price(v_amount, COALESCE(v_project_currency, 'USD'));
            v_amount := v_amount + finance.fn_client_fee_minor(v_amount, COALESCE(v_project_currency, 'USD'));
            IF pg_catalog.upper(COALESCE(v_project_currency, 'USD')) <> v_order_currency THEN
                RAISE EXCEPTION 'currency: this project is priced in %', pg_catalog.upper(COALESCE(v_project_currency, 'USD'))
                    USING ERRCODE = '22023';
            END IF;
            IF v_order_expected IS DISTINCT FROM v_amount THEN
                RAISE EXCEPTION 'expectedAmountMinor: the amount to fund changed — it is now % minor units of %',
                    v_amount, v_order_currency USING ERRCODE = 'PC409';
            END IF;
        ELSIF p_ticket_id IS NOT NULL THEN
            -- ONE ticket (Decision #166): projects.fund_ticket's gates, evaluated now so nobody is charged
            -- for a hold that could not be made — and again at settlement. Its price in the stage, by the
            -- one rule the hold uses (projects.fn_ticket_stage_price, Decision #414).
            SELECT tk.text_description, tk.payment_status::text AS payment_status,
                   tk.current_assignee_id AS assignee, ps.status::text AS stage_status,
                   projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ps) AS price,
                   projects.fn_ticket_stage_hold(tk.id, ps.id,
                       projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ps)) AS amount
              INTO v_ticket
              FROM projects.tickets tk
              JOIN projects.project_stages ps ON ps.id = projects.fn_ticket_funding_stage(tk.id)
             WHERE tk.id = p_ticket_id AND tk.project_id = p_project_id AND ps.id = p_stage_id;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'ticketId: that ticket is not in this stage' USING ERRCODE = 'P0002';
            END IF;
            IF pg_catalog.btrim(v_ticket.text_description) = '' THEN
                RAISE EXCEPTION 'ticketId: add a description before this ticket can be bought' USING ERRCODE = 'PC409';
            END IF;
            IF v_ticket.payment_status NOT IN ('unpaid', 'needs_funding') OR EXISTS (
                SELECT 1 FROM finance.escrows e
                 WHERE e.ticket_id = p_ticket_id
                   AND (e.status = 'held' OR (e.status = 'reserved' AND e.project_stage_id = p_stage_id))
            ) THEN
                RAISE EXCEPTION 'ticketId: this ticket is already paid for' USING ERRCODE = 'PC409';
            END IF;
            IF v_ticket.stage_status IN ('approved', 'paid', 'cancelled') THEN
                RAISE EXCEPTION 'stageId: that stage has finished' USING ERRCODE = 'PC409';
            END IF;
            v_amount := COALESCE(v_ticket.amount, 0);
            IF v_amount <= 0 THEN
                RAISE EXCEPTION 'ticketId: this ticket has no price yet' USING ERRCODE = 'PC409';
            END IF;
            PERFORM finance.fn_assert_min_stage_price(v_ticket.price, COALESCE(v_project_currency, 'USD'));
            IF pg_catalog.upper(COALESCE(v_project_currency, 'USD')) <> v_order_currency THEN
                RAISE EXCEPTION 'currency: this project is priced in %', pg_catalog.upper(COALESCE(v_project_currency, 'USD'))
                    USING ERRCODE = '22023';
            END IF;
            IF v_order_expected IS DISTINCT FROM v_amount THEN
                RAISE EXCEPTION 'expectedAmountMinor: the amount to fund changed — it is now % minor units of %',
                    v_amount, v_order_currency USING ERRCODE = 'PC409';
            END IF;
        ELSE
        -- The whole stage, unchanged.
        SELECT ps.status INTO v_stage_status
          FROM projects.project_stages ps
         WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'stageId: stage not found for this project' USING ERRCODE = 'P0002';
        END IF;
        IF v_stage_status NOT IN ('open'::public.stage_status, 'assigned'::public.stage_status,
                                  'in_progress'::public.stage_status) THEN
            RAISE EXCEPTION 'stageId: only an open, assigned or in-progress stage can be funded (this one is %)',
                v_stage_status USING ERRCODE = 'PC409';
        END IF;
        IF pg_catalog.upper(COALESCE(v_project_currency, 'USD')) <> v_order_currency THEN
            RAISE EXCEPTION 'currency: this project is priced in %', pg_catalog.upper(COALESCE(v_project_currency, 'USD'))
                USING ERRCODE = '22023';
        END IF;
        -- Exactly what projects.fund_stage will hold — the one definition both read (Decision #197). A
        -- ticket without a price is refused HERE, before anything is charged: fund_stage refuses the same
        -- stage, and a payment it refused at settlement would only land in the wallet.
        v_need := projects.fn_stage_funding_need(p_stage_id);
        v_unpriced := (v_need ->> 'unpriced_count')::int;
        IF v_unpriced > 0 THEN
            RAISE EXCEPTION 'stageId: % — price % before funding the stage',
                CASE WHEN v_unpriced = 1 THEN 'a ticket in this stage has no price yet'
                     ELSE v_unpriced || ' tickets in this stage have no price yet' END,
                CASE WHEN v_unpriced = 1 THEN 'it' ELSE 'them' END
                USING ERRCODE = 'PC409';
        END IF;
        PERFORM finance.fn_assert_min_stage_price((v_need ->> 'lowest_price_cents')::bigint, COALESCE(v_project_currency, 'USD'));
        v_amount := (v_need ->> 'amount_cents')::bigint;
        IF v_amount <= 0 THEN
            RAISE EXCEPTION 'stageId: nothing in this stage is waiting for funding' USING ERRCODE = 'PC409';
        END IF;
        IF v_order_expected IS DISTINCT FROM v_amount THEN
            RAISE EXCEPTION 'expectedAmountMinor: the amount to fund changed — it is now % minor units of %',
                v_amount, v_order_currency USING ERRCODE = 'PC409';
        END IF;
        END IF;
        -- The wallet the hold will debit: the paying business's — or the individual owner's own person
        -- wallet (finance.fn_escrow_payer_wallet_type, the type fn_hold_ticket_escrow debits) — in the
        -- project's currency. Created here if it does not exist yet: settlement credits it, and
        -- fn_wallet_credit refuses a wallet that does not exist (PW404).
        v_wallet_id := finance.fn_ensure_wallet(
            finance.fn_escrow_payer_wallet_type(v_payer, CASE WHEN v_payer IS NULL THEN v_owner END),
            COALESCE(v_payer, v_owner),
            CASE WHEN p_fx_quote_id IS NOT NULL THEN v_quote.from_currency::text ELSE COALESCE(v_project_currency, 'USD') END
        );
        v_charge := CASE WHEN p_fx_quote_id IS NOT NULL THEN v_quote.from_minor ELSE v_amount END;
        -- The business spend gate as a CHECK (BB3): nobody is charged for a lock KYB or the threshold
        -- would refuse. Nothing is counted or consumed here — the settlement's fund_stage / fund_ticket /
        -- fund_paid_revision run the real gate as the payer, and re-check all of it.
        IF v_payer IS NOT NULL THEN
            PERFORM finance.fn_assert_business_spend(
                v_wallet_id, v_uid, v_charge,
                CASE WHEN p_revision_id IS NOT NULL THEN 'revisions'
                     WHEN p_ticket_id IS NOT NULL THEN 'tickets'
                     ELSE 'project_stages' END,
                COALESCE(p_revision_id, p_ticket_id, p_stage_id),
                false
            );
        END IF;
        PERFORM org.fn_require_legal_acceptance('escrow-terms', p_legal);
    END IF;

    v_purchase := COALESCE(v_charge, v_amount);
    v_charge := GREATEST(v_purchase, finance.fn_min_card_payment_minor(v_currency));
    INSERT INTO finance.inbound_payments (
        purpose, wallet_id, project_stage_id, ticket_id, revision_id, amount_cents, currency, lock_status,
        idempotency_key, created_by, fx_quote_id, topup_remainder_cents
    ) VALUES (
        p_purpose,
        v_wallet_id,
        CASE WHEN p_purpose = 'escrow_lock' THEN p_stage_id END,
        p_ticket_id,
        p_revision_id,
        v_charge,
        v_currency,
        CASE WHEN p_purpose = 'escrow_lock' THEN 'pending' ELSE 'not_applicable' END,
        p_idempotency_key,
        v_uid,
        p_fx_quote_id,
        v_charge - v_purchase
    )
    RETURNING * INTO v_payment;

    INSERT INTO finance.idempotency_keys (key, scope, request_hash, status, response, expires_at)
    VALUES (
        p_idempotency_key, v_scope, v_hash, 'in_progress',
        pg_catalog.jsonb_build_object('payment_id', v_payment.id),
        pg_catalog.now() + interval '7 days'
    );

    RETURN pg_catalog.to_jsonb(v_payment) || pg_catalog.jsonb_build_object('replayed', false);
END;
$$;

-- Bind a started payment to the PaymentIntent the processor created for it. The caller must be the
-- payer who started it. Binding is write-once: a second, DIFFERENT intent for one attempt is refused,
-- because two intents for one attempt is exactly how one purchase is charged twice.
CREATE OR REPLACE FUNCTION finance.attach_card_payment(p_payment_id uuid, p_provider_ref text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_payment finance.inbound_payments;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to pay' USING ERRCODE = '42501';
    END IF;
    IF p_provider_ref IS NULL OR p_provider_ref !~ '^pi_[A-Za-z0-9_]{1,250}$' THEN
        RAISE EXCEPTION 'providerRef: expected a Stripe PaymentIntent id' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_payment FROM finance.inbound_payments WHERE id = p_payment_id FOR UPDATE;
    -- Someone else's payment is answered exactly like a missing one: existence is not the caller's to learn.
    IF NOT FOUND OR v_payment.created_by <> v_uid THEN
        RAISE EXCEPTION 'payment: that payment does not exist' USING ERRCODE = 'P0002';
    END IF;
    IF v_payment.provider_ref IS NOT NULL AND v_payment.provider_ref <> p_provider_ref THEN
        RAISE EXCEPTION 'payment: this payment is already bound to a different PaymentIntent'
            USING ERRCODE = 'PX409';
    END IF;
    IF v_payment.provider_ref IS NULL THEN
        UPDATE finance.inbound_payments
           SET provider_ref = p_provider_ref, updated_at = pg_catalog.now()
         WHERE id = v_payment.id
        RETURNING * INTO v_payment;
    END IF;
    UPDATE finance.idempotency_keys
       SET status = 'succeeded',
           response = pg_catalog.jsonb_build_object('payment_id', v_payment.id, 'provider_ref', p_provider_ref)
     WHERE key = v_payment.idempotency_key;
    RETURN pg_catalog.to_jsonb(v_payment);
END;
$$;

-- Give up on a started payment the processor REFUSED to create (an invalid request, an unsupported
-- currency) — not one that merely timed out, which is retried under the same key instead. Only an
-- unbound attempt can be abandoned: once an intent exists, only its own events may end it.
CREATE OR REPLACE FUNCTION finance.abandon_card_payment(p_payment_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_payment finance.inbound_payments;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to pay' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_payment FROM finance.inbound_payments WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND OR v_payment.created_by <> v_uid THEN
        RAISE EXCEPTION 'payment: that payment does not exist' USING ERRCODE = 'P0002';
    END IF;
    IF v_payment.provider_ref IS NOT NULL OR v_payment.status <> 'requires_payment' THEN
        RETURN pg_catalog.to_jsonb(v_payment);
    END IF;
    UPDATE finance.inbound_payments
       SET status = 'canceled',
           failure_reason = pg_catalog.left(COALESCE(NULLIF(pg_catalog.btrim(p_reason), ''), 'The payment could not be started.'), 400),
           lock_status = CASE WHEN purpose = 'escrow_lock' THEN 'failed' ELSE lock_status END,
           lock_error = CASE WHEN purpose = 'escrow_lock' THEN 'The payment could not be started.' END,
           updated_at = pg_catalog.now()
     WHERE id = v_payment.id
    RETURNING * INTO v_payment;
    UPDATE finance.idempotency_keys
       SET status = 'failed',
           response = pg_catalog.jsonb_build_object('payment_id', v_payment.id, 'failure', v_payment.failure_reason)
     WHERE key = v_payment.idempotency_key;
    RETURN pg_catalog.to_jsonb(v_payment);
END;
$$;

-- Name the checkout a started card / express top-up pays for (Decision #153), so the webhook that
-- settles it can place the order even if the payer's browser never returns. The caller must be the
-- payer, the payment must still be unpaid, and the caller must be able to spend from the basket NOW
-- (finance.fn_can_manage_basket — the same guard place_wallet_order applies). Write-once: the same
-- checkout again is a no-op; a DIFFERENT one for the same payment is refused, because one payment
-- paying for two orders is exactly the case this exists to prevent. It is the card checkout's first
-- step that knows the lines, and it runs before any PaymentIntent exists, so it is where a second tab
-- is refused (PC409 `payment_in_progress`, the live payment's id in DETAIL) when another
-- `requires_payment` / `processing` top-up already pays for any of the same basket lines. Nothing here
-- prices anything — the units and the promo are re-checked against the catalogue by place_wallet_order
-- when it runs. `expected_minor`, when given, is the order's own total: a payment raised to the card
-- minimum (`min_card_payment_minor`, Decision #764) is for more than the order, and the difference is
-- recorded as `topup_remainder_cents`, which stays in the wallet.
CREATE OR REPLACE FUNCTION finance.attach_checkout_order(p_payment_id uuid, p_checkout jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_payment finance.inbound_payments;
    v_basket finance.baskets;
    v_checkout jsonb;
    v_key text := p_checkout ->> 'order_key';
    v_other finance.inbound_payments;
    v_quote finance.fx_quotes;
    v_quote_id uuid;
    v_remainder bigint := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to pay' USING ERRCODE = '42501';
    END IF;
    IF p_checkout IS NULL OR pg_catalog.jsonb_typeof(p_checkout) <> 'object'
       OR NOT (p_checkout ?& ARRAY['basket_id', 'item_ids', 'currency', 'units', 'order_key'])
       OR pg_catalog.jsonb_typeof(p_checkout -> 'item_ids') <> 'array'
       OR pg_catalog.jsonb_array_length(p_checkout -> 'item_ids') = 0
       OR pg_catalog.jsonb_typeof(p_checkout -> 'units') <> 'object' THEN
        RAISE EXCEPTION 'checkout: expected basket_id, item_ids, currency, units and order_key'
            USING ERRCODE = '22023';
    END IF;
    IF v_key IS NULL OR pg_catalog.length(v_key) < 8 OR pg_catalog.length(v_key) > 120 THEN
        RAISE EXCEPTION 'checkout: an order key needs between 8 and 120 characters' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_payment FROM finance.inbound_payments WHERE id = p_payment_id FOR UPDATE;
    -- Someone else's payment is answered exactly like a missing one.
    IF NOT FOUND OR v_payment.created_by <> v_uid THEN
        RAISE EXCEPTION 'payment: that payment does not exist' USING ERRCODE = 'P0002';
    END IF;
    IF v_payment.purpose <> 'wallet_topup' THEN
        RAISE EXCEPTION 'payment: only a top-up can pay for a checkout' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_typeof(p_checkout -> 'expected_minor') = 'number' THEN
        v_remainder := v_payment.amount_cents - (p_checkout ->> 'expected_minor')::bigint;
        IF v_remainder < 0 OR (v_remainder > 0
            AND v_payment.amount_cents <> finance.fn_min_card_payment_minor(v_payment.currency)) THEN
            RAISE EXCEPTION 'checkout: the payment does not match the order''s total' USING ERRCODE = '22023';
        END IF;
    END IF;
    IF p_checkout ? 'fx_quote_id' AND pg_catalog.jsonb_typeof(p_checkout -> 'fx_quote_id') <> 'null' THEN
        IF (p_checkout ->> 'fx_quote_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
            RAISE EXCEPTION 'checkout: fx_quote_id must be a quote id' USING ERRCODE = '22023';
        END IF;
        v_quote_id := (p_checkout ->> 'fx_quote_id')::uuid;
    ELSIF pg_catalog.upper(p_checkout ->> 'currency') <> v_payment.currency THEN
        RAISE EXCEPTION 'checkout: the order must be in the payment''s currency' USING ERRCODE = '22023';
    END IF;

    -- FOR UPDATE: two tabs naming the same basket at once are serialised for the check below.
    SELECT * INTO v_basket FROM finance.baskets WHERE id = (p_checkout ->> 'basket_id')::uuid FOR UPDATE;
    IF NOT FOUND OR NOT finance.fn_can_manage_basket(v_basket.owner_type, v_basket.owner_id) THEN
        RAISE EXCEPTION 'checkout: that basket is not one you can pay for' USING ERRCODE = '42501';
    END IF;

    -- A checkout paid in the payer's own currency (Decision #435) names the quote that prices it: for this
    -- basket and account, charging exactly this payment and delivering the order's currency.
    IF v_quote_id IS NOT NULL THEN
        SELECT * INTO v_quote FROM finance.fx_quotes q WHERE q.id = v_quote_id;
        IF NOT FOUND OR v_quote.purpose <> 'checkout' OR v_quote.ref_id IS DISTINCT FROM v_basket.id
           OR v_quote.owner_id IS DISTINCT FROM v_basket.owner_id OR v_quote.created_by IS DISTINCT FROM v_uid THEN
            RAISE EXCEPTION 'checkout: that exchange-rate quote is not for this basket' USING ERRCODE = '22023';
        END IF;
        IF v_quote.from_currency <> v_payment.currency OR v_quote.from_minor <> v_payment.amount_cents - v_remainder
           OR v_quote.to_currency <> pg_catalog.upper(p_checkout ->> 'currency') THEN
            RAISE EXCEPTION 'checkout: the payment does not match its exchange-rate quote' USING ERRCODE = '22023';
        END IF;
        IF v_payment.checkout IS NULL AND (v_quote.consumed_at IS NOT NULL OR v_quote.expires_at <= pg_catalog.now()) THEN
            RAISE EXCEPTION 'quote_expired: the exchange-rate quote expired — review the new total and try again'
                USING ERRCODE = 'PC409';
        END IF;
    END IF;

    v_checkout := pg_catalog.jsonb_build_object(
        'basket_id', v_basket.id,
        'item_ids', p_checkout -> 'item_ids',
        'currency', CASE WHEN v_quote_id IS NOT NULL THEN v_quote.to_currency::text ELSE v_payment.currency::text END,
        'units', p_checkout -> 'units',
        'promo_code', NULLIF(pg_catalog.btrim(COALESCE(p_checkout ->> 'promo_code', '')), ''),
        'order_key', v_key
    ) || CASE WHEN v_quote_id IS NOT NULL THEN pg_catalog.jsonb_build_object('fx_quote_id', v_quote_id)
              ELSE '{}'::jsonb END
      -- The checkout's recorded Stripe Tax calculation (Decision #490), which the order is placed on;
      -- place_wallet_order checks it, so here it is only shaped.
      || CASE WHEN COALESCE(p_checkout ->> 'tax_calculation_ref', '') ~ '^taxcalc_[A-Za-z0-9_]{1,250}$'
              THEN pg_catalog.jsonb_build_object('tax_calculation_ref', p_checkout ->> 'tax_calculation_ref')
              ELSE '{}'::jsonb END;
    IF v_payment.checkout IS NOT NULL THEN
        IF v_payment.checkout = v_checkout THEN
            RETURN pg_catalog.to_jsonb(v_payment);
        END IF;
        RAISE EXCEPTION 'payment: this payment already pays for a different checkout' USING ERRCODE = 'PX409';
    END IF;
    IF v_payment.status <> 'requires_payment' THEN
        RAISE EXCEPTION 'payment: this payment has already moved on' USING ERRCODE = 'PX409';
    END IF;
    -- A second tab paying for lines another live card payment already pays for is refused, naming that
    -- payment (DETAIL) so the caller resumes it instead of charging twice.
    SELECT * INTO v_other FROM finance.inbound_payments p
     WHERE p.id <> v_payment.id
       AND p.purpose = 'wallet_topup'
       AND p.status IN ('requires_payment', 'processing')
       AND p.checkout ->> 'basket_id' = v_basket.id::text
       AND (p.checkout -> 'item_ids') ?| ARRAY(SELECT pg_catalog.jsonb_array_elements_text(v_checkout -> 'item_ids'))
     ORDER BY p.created_at DESC
     LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'payment_in_progress: A payment for these items is already in progress — finish it or wait for it to end'
            USING ERRCODE = 'PC409',
                  DETAIL = pg_catalog.jsonb_build_object('payment_id', v_other.id)::text;
    END IF;

    UPDATE finance.inbound_payments
       SET checkout = v_checkout, fx_quote_id = v_quote_id, topup_remainder_cents = v_remainder,
           updated_at = pg_catalog.now()
     WHERE id = v_payment.id
    RETURNING * INTO v_payment;
    RETURN pg_catalog.to_jsonb(v_payment);
END;
$$;
-- #endregion

-- #region 3. Card payments — the processor doors
-- `payment_intent.succeeded`: the money EXISTS. Credit what was actually received to the wallet the
-- attempt named (reason `topup`, the vocabulary the ledger surfaces already read), then — for an
-- escrow lock — hold the stage's escrow from that wallet.
--
-- The lock runs projects.fund_stage AS THE PAYER WHO AUTHORISED IT: `request.jwt.claim.sub` is set to
-- the row's `created_by` for the duration of the call, so fund_stage re-checks that person's project
-- access and spend capability NOW and applies every rule a stage lock has through its one
-- implementation. It runs in a SUBTRANSACTION: a lock refused at settlement (the stage moved on, a
-- spending limit bit, the member lost the right to spend) rolls back only the lock, never the credit —
-- the money stays in the wallet as the payer's funds, and the refusal is recorded on the row.
--
-- A settlement is acknowledged only once its ledger row exists (Decision #200). The credit commits or
-- the whole call raises (the claim rolls back with it); a lock or order refused after the credit marks
-- the payment `settled_unapplied` with its `unapplied_reason` and tells the payer the money is in the
-- wallet. A success that cannot be credited YET — no payment bound to the intent (an off-session
-- deposit's success can beat bind_scheduled_payment) — releases its claim instead of completing it, so
-- Stripe's retry is processed rather than replayed. A success that can NEVER be credited as it stands —
-- an amount / currency that does not match the payment — is a reconciliation case, not a retry: no
-- redelivery can change what Stripe settled, so its claim is COMPLETED (the outcome carries
-- `reconciliation = 'settlement_mismatch'`), the webhook acknowledges it, one `ops.log_entries` error
-- row is written for the event (redeliveries replay the claim and write nothing), the payment stays
-- unsettled, and finance.v_ops_unledgered_payments lists it until a human resolves it. Every other
-- acknowledged outcome carries `transaction_id`.
--
-- A card captured for a BUSINESS wallet whose business is now archived (archived between the start of
-- the payment and its settlement — Decision #248 (k)) is the same kind of case: an archived business
-- takes no money in, so nothing is credited and the money is never silently parked in a wallet nothing
-- can spend from. Its claim is completed with `reconciliation = 'business_archived'`, one ops error row
-- is written, the payment stays unsettled, and the ops view lists it until a human refunds it, or
-- settles it by hand once the business is restored. The business row is locked FOR SHARE before the
-- credit, so an archive cannot slip in between the check and the credit.
CREATE OR REPLACE FUNCTION finance.settle_card_payment(
    p_event_id text,
    p_provider_ref text,
    p_amount_received bigint,
    p_currency text,
    p_livemode boolean,
    p_payment_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_payment finance.inbound_payments;
    v_wallet finance.wallets;
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_tx uuid;
    v_project uuid;
    v_prev_sub text;
    v_lock_status text := 'not_applicable';
    v_lock_error text;
    v_escrows uuid[] := '{}';
    v_order jsonb;
    v_order_id uuid;
    v_order_error text;
    v_unapplied text;
    v_reconciliation text;
    v_business_status text;
    v_quote finance.fx_quotes;
    v_conv finance.fx_conversions;
BEGIN
    IF NOT finance.fn_claim_stripe_event(p_event_id, 'payment_intent.succeeded') THEN
        -- A completed claim. It is answered with the ledger row it produced; one without (an earlier
        -- build acknowledged unmatched settlements) is released and processed now — the payment row's
        -- status below, not the claim, is what stops a second credit.
        SELECT p.transaction_id INTO v_tx
          FROM finance.inbound_payments p
         WHERE p.provider = 'stripe' AND p.provider_ref = p_provider_ref;
        IF v_tx IS NOT NULL THEN
            RETURN finance.fn_stripe_event_replay(p_event_id)
                || pg_catalog.jsonb_build_object('transaction_id', v_tx);
        END IF;
        -- A mismatch (or an archived business's payment) already handed to reconciliation stays there:
        -- replayed and acknowledged, never re-processed (which would log it again on every delivery and
        -- change nothing).
        SELECT k.response ->> 'reconciliation' INTO v_reconciliation
          FROM finance.idempotency_keys k
         WHERE k.key = 'stripe:' || p_event_id
           AND k.status = 'succeeded'
           AND k.response ->> 'reconciliation' IN ('settlement_mismatch', 'business_archived');
        IF v_reconciliation IS NOT NULL THEN
            RETURN finance.fn_stripe_event_replay(p_event_id)
                || pg_catalog.jsonb_build_object('reconciliation', v_reconciliation, 'transaction_id', NULL);
        END IF;
        PERFORM finance.fn_release_stripe_event(p_event_id);
        IF NOT finance.fn_claim_stripe_event(p_event_id, 'payment_intent.succeeded') THEN
            RAISE EXCEPTION 'event: % could not be re-claimed', p_event_id USING ERRCODE = '40001';
        END IF;
    END IF;

    SELECT * INTO v_payment
      FROM finance.inbound_payments
     WHERE provider = 'stripe' AND provider_ref = p_provider_ref
       FOR UPDATE;
    -- Bind by the intent's metadata (FINANCE_COMPLETENESS_AUDIT N1). A saved card is charged at
    -- creation (`confirm: true`) BEFORE attach_card_payment binds the intent, so a bind lost to a
    -- dropped request left money Stripe captured that no delivery could ever match. Every intent
    -- Projective creates names its payment (`metadata.projective_payment_id`, read from the signed
    -- event), so an UNBOUND payment with that id is bound to this intent here and settled below. A
    -- canceled one is bound too: a run canceled before its bind may still have been charged, and money
    -- that arrived is credited, never dropped. Amount and currency are not part of the match — a
    -- mismatch is bound and then handed to reconciliation below, where a human sees it.
    IF NOT FOUND AND p_payment_id IS NOT NULL THEN
        UPDATE finance.inbound_payments
           SET provider_ref = p_provider_ref, updated_at = pg_catalog.now()
         WHERE id = p_payment_id
           AND provider = 'stripe'
           AND provider_ref IS NULL
           AND status IN ('requires_payment', 'processing', 'canceled', 'failed')
        RETURNING * INTO v_payment;
        IF FOUND THEN
            UPDATE finance.idempotency_keys
               SET status = 'succeeded',
                   response = pg_catalog.jsonb_build_object('payment_id', v_payment.id, 'provider_ref', p_provider_ref)
             WHERE key = v_payment.idempotency_key
               AND status <> 'succeeded';
        END IF;
    END IF;
    IF v_payment.id IS NULL THEN
        PERFORM finance.fn_release_stripe_event(p_event_id);
        RETURN pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'no inbound payment is bound to this PaymentIntent yet',
            'transaction_id', NULL);
    END IF;
    IF v_payment.status IN ('succeeded', 'settled_unapplied') THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'replayed', 'detail', 'this payment was already settled', 'payment_id', v_payment.id,
            'status', v_payment.status, 'transaction_id', v_payment.transaction_id));
    END IF;
    -- A settlement in another currency, or of nothing, is a reconciliation case, not a credit: the
    -- ledger records money in the currency it arrived in, and this row does not describe that money.
    -- It is deterministic — every redelivery carries the same figures — so retrying it only repeats
    -- the miss for Stripe's whole retry window. The claim is COMPLETED (redeliveries replay it), one
    -- ops row is written for a human (keyed on the event, so nothing writes it twice), and the payment
    -- is left unsettled for finance.v_ops_unledgered_payments to list (`settlement_mismatch`).
    IF v_currency <> v_payment.currency OR p_amount_received IS NULL OR p_amount_received <= 0 THEN
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        SELECT
            'stripe:' || p_event_id,
            'error',
            pg_catalog.format('Card payment %s settled as %s %s but was started as %s %s; nothing was credited — reconcile it by hand',
                v_payment.id, COALESCE(p_amount_received::text, 'nothing'), v_currency,
                v_payment.amount_cents, v_payment.currency),
            pg_catalog.now(),
            'server',
            'finance.settle_card_payment',
            pg_catalog.jsonb_build_object(
                'event_id', p_event_id,
                'payment_id', v_payment.id,
                'provider_ref', p_provider_ref,
                'amount_received_cents', p_amount_received,
                'currency_received', v_currency,
                'amount_cents', v_payment.amount_cents,
                'currency', v_payment.currency,
                'reconciliation', 'settlement_mismatch'
            )
        WHERE NOT EXISTS (
            SELECT 1 FROM ops.log_entries l
             WHERE l.scope = 'finance.settle_card_payment' AND l.client_id = 'stripe:' || p_event_id
        );
        RAISE WARNING 'finance.settle_card_payment: payment % does not match event % — acknowledged for reconciliation', v_payment.id, p_event_id;
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'settled amount or currency does not match the payment; held for reconciliation',
            'reconciliation', 'settlement_mismatch',
            'payment_id', v_payment.id, 'transaction_id', NULL,
            'amount_received_cents', p_amount_received, 'currency_received', v_currency));
    END IF;

    SELECT * INTO v_wallet FROM finance.wallets WHERE id = v_payment.wallet_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'wallet: payment % names no wallet to credit', v_payment.id USING ERRCODE = 'PW404';
    END IF;
    IF finance.fn_ensure_wallet(v_wallet.owner_type, v_wallet.owner_id, v_payment.currency) IS DISTINCT FROM v_wallet.id THEN
        RAISE EXCEPTION 'wallet: payment % is in % but its wallet is not', v_payment.id, v_payment.currency
            USING ERRCODE = 'PW404';
    END IF;
    -- An archived business takes no money in (Decision #248 (k)): a reconciliation case, as a mismatch
    -- is — nothing credited, the claim completed, one ops row for a human, the payment left unsettled.
    IF v_wallet.owner_type = 'business' THEN
        SELECT b.status INTO v_business_status
          FROM org.business_profiles b WHERE b.id = v_wallet.owner_id FOR SHARE;
    END IF;
    IF v_business_status = 'archived' THEN
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        SELECT
            'stripe:' || p_event_id,
            'error',
            pg_catalog.format('Card payment %s settled %s %s for business %s, which is archived; nothing was credited — refund it, or settle it by hand once the business is restored',
                v_payment.id, p_amount_received, v_currency, v_wallet.owner_id),
            pg_catalog.now(),
            'server',
            'finance.settle_card_payment',
            pg_catalog.jsonb_build_object(
                'event_id', p_event_id,
                'payment_id', v_payment.id,
                'provider_ref', p_provider_ref,
                'purpose', v_payment.purpose,
                'wallet_id', v_wallet.id,
                'business_id', v_wallet.owner_id,
                'amount_received_cents', p_amount_received,
                'currency_received', v_currency,
                'reconciliation', 'business_archived'
            )
        WHERE NOT EXISTS (
            SELECT 1 FROM ops.log_entries l
             WHERE l.scope = 'finance.settle_card_payment' AND l.client_id = 'stripe:' || p_event_id
        );
        RAISE WARNING 'finance.settle_card_payment: payment % is for archived business % — acknowledged for reconciliation', v_payment.id, v_wallet.owner_id;
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the business this payment is for is archived; held for reconciliation',
            'reconciliation', 'business_archived',
            'payment_id', v_payment.id, 'transaction_id', NULL,
            'amount_received_cents', p_amount_received, 'currency_received', v_currency));
    END IF;
    PERFORM finance.fn_wallet_credit(
        v_wallet.owner_id, v_wallet.owner_type, v_wallet.currency, p_amount_received,
        'topup', 'inbound_payments', v_payment.id
    );
    SELECT t.id INTO v_tx
      FROM finance.transactions t
     WHERE t.wallet_id = v_wallet.id
       AND t.ref_table = 'inbound_payments'
       AND t.ref_id = v_payment.id
       AND t.direction = 'credit'
     ORDER BY t.created_at DESC
     LIMIT 1;
    IF v_tx IS NULL THEN
        RAISE EXCEPTION 'ledger: the credit for payment % left no ledger row', v_payment.id USING ERRCODE = 'PL404';
    END IF;
    -- A card top-up of a shared wallet is a contribution, recorded exactly as finance.transfer_funds
    -- records one (`add_funds`, the payer as the actor, what actually arrived) and in the same
    -- transaction as the credit — so the contribution ledger never misses card money (BUSINESSES_AUDIT
    -- BF25). An escrow lock's credit is not a contribution: it is held for the stage at once.
    IF v_payment.purpose = 'wallet_topup' AND v_wallet.owner_type IN ('team', 'business', 'enterprise') THEN
        INSERT INTO finance.ledger_audit (wallet_id, actor_user_id, action, amount_cents, currency, ref_table, ref_id, metadata)
        VALUES (v_wallet.id, v_payment.created_by, 'add_funds', p_amount_received, v_wallet.currency,
                'inbound_payments', v_payment.id, pg_catalog.jsonb_build_object('kind', 'card_topup'));
    END IF;

    UPDATE finance.inbound_payments
       SET status = 'succeeded',
           amount_received_cents = p_amount_received,
           succeeded_at = pg_catalog.now(),
           transaction_id = v_tx,
           failure_reason = NULL,
           livemode = p_livemode,
           updated_at = pg_catalog.now()
     WHERE id = v_payment.id
    RETURNING * INTO v_payment;

    IF v_payment.purpose = 'escrow_lock' THEN
        IF v_payment.project_stage_id IS NULL THEN
            v_lock_status := 'failed';
            v_lock_error := 'The stage this payment was for no longer exists; the money is in the wallet.';
        ELSIF p_amount_received < v_payment.amount_cents THEN
            v_lock_status := 'failed';
            v_lock_error := 'Less arrived than the stage needs; the money is in the wallet.';
        ELSE
            SELECT ps.project_id INTO v_project
              FROM projects.project_stages ps WHERE ps.id = v_payment.project_stage_id;
            v_prev_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
            BEGIN
                PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_payment.created_by::text, true);
                -- Paid in the payer's own currency (Decision #435): the spend gate counts what leaves the
                -- paying wallet, the bound quote converts it, and the lock below holds from the result.
                IF v_payment.fx_quote_id IS NOT NULL THEN
                    SELECT * INTO v_quote FROM finance.fx_quotes q WHERE q.id = v_payment.fx_quote_id;
                    PERFORM finance.fn_assert_business_spend(v_wallet.id, v_payment.created_by, v_quote.from_minor,
                        v_quote.ref_table, v_quote.ref_id);
                    v_conv := finance.fn_execute_fx_quote(v_quote.id, v_wallet.id, 'inbound_payments', v_payment.id, true);
                    PERFORM finance.fn_carry_spend_cover(v_wallet.id, v_conv.to_wallet_id, v_conv.to_minor);
                END IF;
                IF v_payment.revision_id IS NOT NULL THEN
                    -- One paid revision round (Decision #199): its escrow is held and the round opens.
                    v_escrows := ARRAY[(projects.fund_paid_revision(v_payment.revision_id) ->> 'escrow_id')::uuid];
                ELSIF v_payment.ticket_id IS NOT NULL THEN
                    -- One ticket (Decision #166): only its escrow is held; the stage's status is untouched.
                    v_escrows := ARRAY[(projects.fund_ticket(v_project, v_payment.ticket_id) ->> 'escrow_id')::uuid];
                ELSE
                    -- Held at the figure the payment was taken for (FCA N8): the stage's need when the
                    -- intent was made, or what the bound quote converted it to. A stage re-priced since
                    -- refuses (PC409 `price_changed`) and the money stays in the wallet.
                    PERFORM projects.fund_stage(v_project, v_payment.project_stage_id,
                        CASE WHEN v_conv.id IS NOT NULL THEN v_conv.to_minor
                             ELSE v_payment.amount_cents - v_payment.topup_remainder_cents END);
                    -- now() is the transaction's start instant, so equality picks out exactly the escrows
                    -- this settlement created — the ones a chargeback against this payment must freeze.
                    SELECT COALESCE(pg_catalog.array_agg(e.id ORDER BY e.id), '{}') INTO v_escrows
                      FROM finance.escrows e
                     WHERE e.project_stage_id = v_payment.project_stage_id
                       AND e.status = 'held'
                       AND e.created_at = pg_catalog.now();
                END IF;
                IF v_conv.id IS NOT NULL THEN
                    PERFORM finance.fn_stamp_escrow_fx(v_conv.id, v_escrows);
                    PERFORM finance.fn_close_spend_cover(v_conv.to_wallet_id);
                END IF;
                v_lock_status := 'locked';
            EXCEPTION WHEN OTHERS THEN
                v_lock_status := 'failed';
                v_lock_error := pg_catalog.left(SQLERRM, 400);
            END;
            PERFORM pg_catalog.set_config('request.jwt.claim.sub', COALESCE(v_prev_sub, ''), true);
        END IF;
        UPDATE finance.inbound_payments
           SET lock_status = v_lock_status,
               lock_error = CASE WHEN v_lock_status = 'failed' THEN v_lock_error END,
               locked_escrow_ids = v_escrows,
               updated_at = pg_catalog.now()
         WHERE id = v_payment.id
        RETURNING * INTO v_payment;
    END IF;

    -- A top-up that pays for a checkout (Decision #153) places that order now, AS THE PAYER, under the
    -- order key the browser would use — the same claim swap and subtransaction as the escrow lock above.
    -- If the browser placed it first (or places it later), place_wallet_order replays on the key and no
    -- second order exists. The payment's amount, less what the card minimum added, is the expected
    -- total, so an order that now nets to
    -- anything else is refused rather than drawing the difference from the wallet's existing balance.
    -- A refusal (a price that moved, a line no longer for sale, a spending limit)
    -- rolls back only the order: the money stays in the wallet, the reason is recorded, and the
    -- browser's own attempt re-asks under the same key and shows it.
    IF v_payment.purpose = 'wallet_topup' AND v_payment.checkout IS NOT NULL THEN
        v_prev_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
        BEGIN
            PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_payment.created_by::text, true);
            v_order := finance.place_wallet_order(
                (v_payment.checkout ->> 'basket_id')::uuid,
                ARRAY(SELECT pg_catalog.jsonb_array_elements_text(v_payment.checkout -> 'item_ids')::uuid),
                v_payment.checkout ->> 'currency',
                v_payment.checkout -> 'units',
                v_payment.checkout ->> 'promo_code',
                v_payment.checkout ->> 'order_key',
                COALESCE((SELECT q.to_minor FROM finance.fx_quotes q WHERE q.id = v_payment.fx_quote_id),
                    v_payment.amount_cents - v_payment.topup_remainder_cents),
                v_payment.fx_quote_id,
                v_payment.checkout ->> 'tax_calculation_ref'
            );
            v_order_id := (v_order ->> 'order_id')::uuid;
            IF v_order_id IS NULL THEN
                v_order_error := 'The order could not be confirmed.';
            END IF;
        EXCEPTION WHEN OTHERS THEN
            v_order_error := pg_catalog.left(SQLERRM, 400);
        END;
        PERFORM pg_catalog.set_config('request.jwt.claim.sub', COALESCE(v_prev_sub, ''), true);
        UPDATE finance.inbound_payments
           SET order_id = v_order_id,
               order_error = v_order_error,
               updated_at = pg_catalog.now()
         WHERE id = v_payment.id
        RETURNING * INTO v_payment;
    END IF;

    -- A business's From-wallet queue is retried by a top-up made for a purchase only now
    -- (finance.fn_wallet_watch skips its credit): the purchase has had the money first, and what it
    -- left — all of it when the purchase was refused — is then a credit like any other.
    IF v_wallet.owner_type = 'business' AND (v_payment.purpose = 'escrow_lock' OR v_payment.checkout IS NOT NULL) THEN
        PERFORM finance.fn_auto_fund_drain(v_wallet.id);
    END IF;

    v_unapplied := CASE
        WHEN v_lock_status = 'failed' THEN 'The escrow could not be held: ' || COALESCE(v_lock_error, 'unknown reason')
        WHEN v_order_error IS NOT NULL THEN 'The order could not be placed: ' || v_order_error
    END;
    IF v_unapplied IS NOT NULL THEN
        UPDATE finance.inbound_payments
           SET status = 'settled_unapplied',
               unapplied_reason = pg_catalog.left(v_unapplied, 400),
               updated_at = pg_catalog.now()
         WHERE id = v_payment.id
        RETURNING * INTO v_payment;
    END IF;

    PERFORM comms.fn_notify(
        v_payment.created_by,
        CASE WHEN v_lock_status = 'locked' THEN 'escrow.funded' ELSE 'wallet.topup_succeeded' END,
        CASE
            WHEN v_lock_status = 'locked' THEN 'Stage funded'
            WHEN v_unapplied IS NOT NULL THEN 'Payment received — the funds are in your wallet'
            WHEN v_order_id IS NOT NULL THEN 'Payment received — order placed'
            ELSE 'Top-up received'
        END,
        CASE
            WHEN v_lock_status = 'locked' THEN 'Your card payment arrived and the stage''s escrow is secured.'
            WHEN v_lock_status = 'failed' THEN 'Your card payment arrived and the funds are in your wallet, but the escrow could not be held: ' || COALESCE(v_lock_error, 'unknown reason')
            WHEN v_order_error IS NOT NULL THEN 'Your payment arrived and the funds are in your wallet, but the order could not be placed: ' || v_order_error
            WHEN v_order_id IS NOT NULL THEN 'Your payment arrived and your order has been placed.'
            ELSE 'Your card payment has been added to your wallet.'
        END,
        'inbound_payments',
        v_payment.id,
        pg_catalog.jsonb_build_object('amount_cents', p_amount_received, 'currency', v_payment.currency,
            'status', v_payment.status)
    );

    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied',
        'payment_id', v_payment.id,
        'transaction_id', v_tx,
        'status', v_payment.status,
        'unapplied_reason', v_payment.unapplied_reason,
        'lock_status', v_payment.lock_status,
        'locked_escrow_ids', pg_catalog.to_jsonb(v_payment.locked_escrow_ids),
        'order_id', v_payment.order_id,
        'order_error', v_payment.order_error
    ));
END;
$$;

-- `payment_intent.payment_failed` / `payment_intent.canceled`: the attempt did not pay. A FAILED
-- intent is not final — the payer may retry it with another method, and a later
-- `payment_intent.succeeded` still settles it — so only a CANCELED one ends an escrow lock. Nothing
-- here moves money; a failure event after a settlement changes nothing.
CREATE OR REPLACE FUNCTION finance.record_card_payment_failure(
    p_event_id text,
    p_provider_ref text,
    p_status text,
    p_reason text,
    p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_payment finance.inbound_payments;
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('failed', 'canceled') THEN
        RAISE EXCEPTION 'status: expected failed or canceled' USING ERRCODE = '22023';
    END IF;
    IF NOT finance.fn_claim_stripe_event(p_event_id, 'payment_intent.' || p_status) THEN
        RETURN finance.fn_stripe_event_replay(p_event_id);
    END IF;

    SELECT * INTO v_payment
      FROM finance.inbound_payments
     WHERE provider = 'stripe' AND provider_ref = p_provider_ref
       FOR UPDATE;
    IF NOT FOUND THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'no inbound payment is bound to this PaymentIntent'));
    END IF;
    IF v_payment.status IN ('succeeded', 'settled_unapplied') THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'ignored', 'detail', 'the payment had already settled', 'payment_id', v_payment.id));
    END IF;

    UPDATE finance.inbound_payments
       SET status = p_status::finance.inbound_payment_status,
           failure_reason = pg_catalog.left(COALESCE(NULLIF(pg_catalog.btrim(p_reason), ''),
               CASE WHEN p_status = 'canceled' THEN 'The payment was canceled.' ELSE 'The payment was declined.' END), 400),
           lock_status = CASE WHEN purpose = 'escrow_lock' AND p_status = 'canceled' THEN 'failed' ELSE lock_status END,
           lock_error = CASE WHEN purpose = 'escrow_lock' AND p_status = 'canceled' THEN 'The payment was canceled.' ELSE lock_error END,
           livemode = p_livemode,
           updated_at = pg_catalog.now()
     WHERE id = v_payment.id
    RETURNING * INTO v_payment;

    IF p_status = 'failed' THEN
        PERFORM comms.fn_notify(
            v_payment.created_by, 'wallet.topup_failed', 'Card payment declined',
            'Your card payment didn''t go through. You can try again with another method.',
            'inbound_payments', v_payment.id,
            pg_catalog.jsonb_build_object('amount_cents', v_payment.amount_cents, 'currency', v_payment.currency)
        );
    END IF;

    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied', 'payment_id', v_payment.id, 'status', v_payment.status));
END;
$$;

-- The recovery sweep's worklist (processor door, FINANCE_COMPLETENESS_AUDIT N1): card payments still
-- unsettled — `requires_payment` or `processing`, bound or not — once `p_older_than` has passed since
-- they last moved, from the last 30 days (Stripe's webhook retries stop after three). For each, the
-- service asks Stripe whether an intent for it succeeded (by `provider_ref`, or by
-- `metadata.projective_payment_id` when the bind was lost) and settles it through
-- finance.settle_card_payment, so a charge whose every webhook delivery was lost is still credited.
-- Each row is leased by touching `updated_at`, so overlapping sweeps skip it and one that is not yet
-- paid is asked about again only one `p_older_than` later. An unbound scheduled deposit is left to
-- finance.claim_due_deposit_rules, which re-sends it under its Stripe idempotency key (a lease here
-- would starve that retry). Changes no money.
CREATE OR REPLACE FUNCTION finance.claim_unsettled_card_payments(
    p_older_than interval DEFAULT interval '15 minutes',
    p_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_out jsonb;
BEGIN
    WITH due AS (
        SELECT p.id
          FROM finance.inbound_payments p
         WHERE p.provider = 'stripe'
           AND p.status IN ('requires_payment', 'processing')
           AND p.created_at > pg_catalog.now() - interval '30 days'
           -- An unbound scheduled run is finance.claim_due_deposit_rules' to re-offer under its own lease.
           AND (p.deposit_rule_id IS NULL OR p.provider_ref IS NOT NULL)
           AND p.updated_at <= pg_catalog.now() - GREATEST(COALESCE(p_older_than, interval '15 minutes'), interval '1 minute')
         ORDER BY p.updated_at
         LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
           FOR UPDATE SKIP LOCKED
    ), leased AS (
        UPDATE finance.inbound_payments p
           SET updated_at = pg_catalog.now()
          FROM due
         WHERE p.id = due.id
        RETURNING p.id, p.provider_ref, p.amount_cents, p.currency, p.created_at
    )
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'payment_id', l.id,
               'provider_ref', l.provider_ref,
               'amount_cents', l.amount_cents,
               'currency', l.currency,
               'created_at', l.created_at
           ) ORDER BY l.created_at), '[]'::jsonb)
      INTO v_out
      FROM leased l;
    RETURN v_out;
END;
$$;
-- #endregion

-- #region 4. Identity (Stripe Identity, freelancer Level-2 KYC)
-- Open a verification case for the calling freelancer. The KYC gate is the earner's (finance-model.md
-- §10): a client never needs one, so a caller with no freelancer profile is refused. Bounded per day
-- (`identity_sessions_per_day`) in the DATABASE, because every Stripe Identity check is billed and a
-- per-process limiter is not a ceiling. The profile's `kyc_status` is NOT touched here — opening a
-- session is not a submission; only the processor's decision moves it.
CREATE OR REPLACE FUNCTION finance.begin_identity_verification()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_status finance.kyc_status;
    v_recent integer;
    v_limit integer;
    v_case finance.verification_cases;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to verify your identity' USING ERRCODE = '42501';
    END IF;
    SELECT fp.kyc_status INTO v_status FROM org.freelancer_profiles fp WHERE fp.user_id = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'identity: identity checks are for freelancers — set up your freelancer profile first'
            USING ERRCODE = 'PK403';
    END IF;
    IF v_status = 'verified'::finance.kyc_status THEN
        RAISE EXCEPTION 'identity: your identity is already verified' USING ERRCODE = 'PX409';
    END IF;

    SELECT COALESCE((p.value #>> '{}')::integer, 5) INTO v_limit
      FROM security.platform_params p WHERE p.key = 'identity_sessions_per_day';
    v_limit := COALESCE(v_limit, 5);
    SELECT pg_catalog.count(*) INTO v_recent
      FROM finance.verification_cases c
     WHERE c.subject_type = 'freelancer' AND c.subject_id = v_uid
       AND c.kind = 'kyc' AND c.provider = 'stripe_identity'
       AND c.created_at > pg_catalog.now() - interval '24 hours';
    IF v_recent >= v_limit THEN
        RAISE EXCEPTION 'identity: you have started % identity checks today — try again tomorrow', v_recent
            USING ERRCODE = 'PR429';
    END IF;

    INSERT INTO finance.verification_cases (subject_type, subject_id, kind, status, tier, provider, submitted_at)
    VALUES ('freelancer', v_uid, 'kyc', 'pending', 2, 'stripe_identity', pg_catalog.now())
    RETURNING * INTO v_case;

    RETURN pg_catalog.to_jsonb(v_case);
END;
$$;

-- Bind an open case to the verification session the processor created for it (write-once, own case).
CREATE OR REPLACE FUNCTION finance.attach_identity_session(p_case_id uuid, p_session_ref text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_case finance.verification_cases;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to verify your identity' USING ERRCODE = '42501';
    END IF;
    IF p_session_ref IS NULL OR p_session_ref !~ '^vs_[A-Za-z0-9_]{1,250}$' THEN
        RAISE EXCEPTION 'providerRef: expected a Stripe verification session id' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_case FROM finance.verification_cases WHERE id = p_case_id FOR UPDATE;
    IF NOT FOUND OR v_case.subject_type <> 'freelancer' OR v_case.subject_id <> v_uid
       OR v_case.provider <> 'stripe_identity' THEN
        RAISE EXCEPTION 'identity: that verification does not exist' USING ERRCODE = 'P0002';
    END IF;
    IF v_case.provider_ref IS NOT NULL AND v_case.provider_ref <> p_session_ref THEN
        RAISE EXCEPTION 'identity: this verification is already bound to a different session'
            USING ERRCODE = 'PX409';
    END IF;
    IF v_case.provider_ref IS NULL THEN
        UPDATE finance.verification_cases SET provider_ref = p_session_ref WHERE id = v_case.id
        RETURNING * INTO v_case;
        UPDATE org.freelancer_profiles
           SET identity_provider_ref = p_session_ref
         WHERE user_id = v_uid AND kyc_status <> 'verified'::finance.kyc_status;
    END IF;
    RETURN pg_catalog.to_jsonb(v_case);
END;
$$;

-- Close a case the processor refused to open a session for. Only an unbound, still-open case.
CREATE OR REPLACE FUNCTION finance.abandon_identity_verification(p_case_id uuid, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_case finance.verification_cases;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to verify your identity' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_case FROM finance.verification_cases WHERE id = p_case_id FOR UPDATE;
    IF NOT FOUND OR v_case.subject_type <> 'freelancer' OR v_case.subject_id <> v_uid THEN
        RAISE EXCEPTION 'identity: that verification does not exist' USING ERRCODE = 'P0002';
    END IF;
    IF v_case.provider_ref IS NULL AND v_case.status = 'pending'::finance.kyc_status THEN
        UPDATE finance.verification_cases
           SET status = 'expired', decided_at = pg_catalog.now(),
               notes = pg_catalog.left(COALESCE(NULLIF(pg_catalog.btrim(p_note), ''), 'The check could not be started.'), 400)
         WHERE id = v_case.id
        RETURNING * INTO v_case;
    END IF;
    RETURN pg_catalog.to_jsonb(v_case);
END;
$$;

-- `identity.verification_session.{verified,requires_input,canceled}` — the processor's decision.
--   verified       → case verified; the profile's KYC cache verified at tier 2 (the Level-2 gate).
--   requires_input → case rejected with the processor's error CODE (never its extracted data); the
--                    profile shows rejected unless it is already verified. Not final at Stripe: the
--                    person may resubmit the same session, and a later `verified` supersedes this.
--   canceled       → case expired.
-- A verified case never regresses on a late or reordered event.
CREATE OR REPLACE FUNCTION finance.apply_identity_event(
    p_event_id text,
    p_event_type text,
    p_session_ref text,
    p_error_code text,
    p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_case finance.verification_cases;
    v_code text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_error_code, '')), 80), '');
BEGIN
    IF p_event_type NOT IN (
        'identity.verification_session.verified',
        'identity.verification_session.requires_input',
        'identity.verification_session.canceled'
    ) THEN
        RAISE EXCEPTION 'event: not an identity decision event' USING ERRCODE = '22023';
    END IF;
    IF NOT finance.fn_claim_stripe_event(p_event_id, p_event_type) THEN
        RETURN finance.fn_stripe_event_replay(p_event_id);
    END IF;

    SELECT * INTO v_case
      FROM finance.verification_cases
     WHERE provider = 'stripe_identity' AND provider_ref = p_session_ref
       FOR UPDATE;
    IF NOT FOUND THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'no verification case is bound to this session'));
    END IF;
    IF v_case.status = 'verified'::finance.kyc_status THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', CASE WHEN p_event_type = 'identity.verification_session.verified' THEN 'replayed' ELSE 'ignored' END,
            'detail', 'the case is already verified', 'case_id', v_case.id));
    END IF;
    -- The same failure arriving twice — a decision the settings page PULLED from Stripe (Decision
    -- #691) and then the webhook for it, under different event ids — is one decision: the person is
    -- told once.
    IF p_event_type = 'identity.verification_session.requires_input'
       AND v_case.status = 'rejected'::finance.kyc_status
       AND v_case.notes IS NOT DISTINCT FROM 'Stripe Identity: ' || COALESCE(v_code, 'more information is needed') THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'replayed', 'detail', 'the case already records this failure', 'case_id', v_case.id));
    END IF;

    IF p_event_type = 'identity.verification_session.verified' THEN
        UPDATE finance.verification_cases
           SET status = 'verified', tier = 2, decided_at = pg_catalog.now(), notes = NULL
         WHERE id = v_case.id
        RETURNING * INTO v_case;
        IF v_case.subject_type IN ('freelancer', 'user') THEN
            UPDATE org.freelancer_profiles
               SET kyc_status = 'verified',
                   kyc_tier = GREATEST(COALESCE(kyc_tier, 0), 2),
                   kyc_verified_at = pg_catalog.now(),
                   identity_provider_ref = p_session_ref
             WHERE user_id = v_case.subject_id;
            PERFORM comms.fn_notify(
                v_case.subject_id, 'account.kyc_verified', 'Identity verified',
                'Your identity check passed. Once your payout account is ready you can take on paid work.',
                'verification_cases', v_case.id
            );
        END IF;
    ELSIF p_event_type = 'identity.verification_session.requires_input' THEN
        UPDATE finance.verification_cases
           SET status = 'rejected', decided_at = pg_catalog.now(),
               notes = 'Stripe Identity: ' || COALESCE(v_code, 'more information is needed')
         WHERE id = v_case.id
        RETURNING * INTO v_case;
        IF v_case.subject_type IN ('freelancer', 'user') THEN
            UPDATE org.freelancer_profiles
               SET kyc_status = 'rejected'
             WHERE user_id = v_case.subject_id AND kyc_status <> 'verified'::finance.kyc_status;
            PERFORM comms.fn_notify(
                v_case.subject_id, 'account.kyc_rejected', 'Identity check needs another try',
                'Your identity check couldn''t be completed. Open it again to retry.',
                'verification_cases', v_case.id,
                pg_catalog.jsonb_build_object('error_code', v_code)
            );
        END IF;
    ELSE
        UPDATE finance.verification_cases
           SET status = 'expired', decided_at = pg_catalog.now(), notes = 'Stripe Identity: canceled'
         WHERE id = v_case.id
        RETURNING * INTO v_case;
    END IF;

    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied', 'case_id', v_case.id, 'status', v_case.status));
END;
$$;
-- #endregion

-- #region 5. Payout accounts (Stripe Connect)
-- Resolve whose payout account a request is about, and whether the caller may manage it. `personal`
-- is the caller themselves, under the owner type their wallet uses (freelancer, else user); `team` is
-- a team the caller holds `manage_billing` on — the same grant that governs a shared entity's payment
-- instruments, so an ordinary member cannot re-route the team's payouts. `business` is a client
-- business the caller holds `manage_billing` on: its Connect onboarding is the Level-3 KYB check
-- (finance.sync_payout_account mirrors a verified account onto org.business_profiles.kyb_status).
-- `p_team_id` names the ENTITY for both shared scopes — the parameter predates the business scope and
-- a function's parameters cannot be renamed in place. Internal.
CREATE OR REPLACE FUNCTION finance.fn_payout_owner(p_scope text, p_team_id uuid)
RETURNS TABLE (owner_type text, owner_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to set up payouts' USING ERRCODE = '42501';
    END IF;
    IF p_scope = 'personal' THEN
        owner_type := finance.fn_person_wallet_type(v_uid);
        owner_id := v_uid;
    ELSIF p_scope = 'team' THEN
        IF p_team_id IS NULL THEN
            RAISE EXCEPTION 'teamId: choose the team' USING ERRCODE = '22023';
        END IF;
        IF NOT finance.fn_owner_capability('team', p_team_id, 'manage_billing'::finance.vault_capability) THEN
            RAISE EXCEPTION 'auth: only a team owner can set up the team''s payouts' USING ERRCODE = '42501';
        END IF;
        owner_type := 'team';
        owner_id := p_team_id;
    ELSIF p_scope = 'business' THEN
        IF p_team_id IS NULL THEN
            RAISE EXCEPTION 'businessId: choose the business' USING ERRCODE = '22023';
        END IF;
        IF NOT finance.fn_owner_capability('business', p_team_id, 'manage_billing'::finance.vault_capability) THEN
            RAISE EXCEPTION 'auth: only a business owner can verify the business' USING ERRCODE = '42501';
        END IF;
        owner_type := 'business';
        owner_id := p_team_id;
    ELSE
        RAISE EXCEPTION 'scope: expected personal, team or business' USING ERRCODE = '22023';
    END IF;
    RETURN NEXT;
END;
$$;

-- The caller's (or their team's) current Stripe payout account, if any, whether it is payable, and
-- the name the connected account should carry in the processor's dashboard (the person's name, or
-- the team's) — a label, never an identity claim; the processor's onboarding collects the real one.
CREATE OR REPLACE FUNCTION finance.payout_account_for(p_scope text, p_team_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_owner record;
    v_account finance.payout_accounts;
    v_name text;
    v_email text;
BEGIN
    SELECT * INTO v_owner FROM finance.fn_payout_owner(p_scope, p_team_id);
    -- The CALLER's own sign-in address — the person completing onboarding is the account's contact,
    -- for a team too. Stripe requires one on any account with the recipient configuration. It is
    -- handed to Stripe and never stored here (no PII in finance.*).
    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = auth.uid();
    SELECT * INTO v_account
      FROM finance.payout_accounts a
     WHERE a.owner_type = v_owner.owner_type AND a.owner_id = v_owner.owner_id
       AND a.provider = 'stripe' AND a.status <> 'disabled'
     ORDER BY a.created_at DESC
     LIMIT 1;
    IF v_owner.owner_type = 'team' THEN
        SELECT t.name INTO v_name FROM org.teams t WHERE t.id = v_owner.owner_id;
    ELSIF v_owner.owner_type = 'business' THEN
        SELECT b.name INTO v_name FROM org.business_profiles b WHERE b.id = v_owner.owner_id;
    ELSE
        SELECT COALESCE(
                   NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', u.first_name, u.last_name)), ''),
                   u.username
               )
          INTO v_name
          FROM org.users_public u WHERE u.user_id = v_owner.owner_id;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'owner_type', v_owner.owner_type,
        'owner_id', v_owner.owner_id,
        'display_name', pg_catalog.left(COALESCE(v_name, ''), 120),
        'contact_email', v_email,
        'account', CASE WHEN v_account.id IS NULL THEN 'null'::jsonb ELSE pg_catalog.to_jsonb(v_account) END,
        'payout_ready', COALESCE(v_account.status = 'verified', false)
    );
END;
$$;

-- Record the connected account the processor created for this owner. One ACTIVE Stripe account per
-- owner (uq_payout_accounts_owner_active): when the owner already holds a different one — two
-- onboarding requests raced past the processor's own idempotency window — the existing account wins
-- and is returned, and the caller carries on with it.
CREATE OR REPLACE FUNCTION finance.record_payout_account(p_scope text, p_team_id uuid, p_account_id text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_owner record;
    v_account finance.payout_accounts;
BEGIN
    -- A Stripe connected account needs an adult account holder (Decision #208).
    PERFORM org.fn_assert_adult(auth.uid());
    -- A payout-account change is one of the six sensitive actions (ruling I3 (a), Decision #729;
    -- IDENTITY MFA3): a live session and a code from the last step_up_window_minutes, asked first. The
    -- service role passes (the webhook's account sync).
    PERFORM security.fn_assert_step_up();
    IF p_account_id IS NULL OR p_account_id !~ '^acct_[A-Za-z0-9]{1,250}$' THEN
        RAISE EXCEPTION 'accountId: expected a Stripe connected-account id' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_owner FROM finance.fn_payout_owner(p_scope, p_team_id);

    SELECT * INTO v_account
      FROM finance.payout_accounts a
     WHERE a.provider = 'stripe' AND a.account_id = p_account_id;
    IF FOUND THEN
        IF v_account.owner_type <> v_owner.owner_type OR v_account.owner_id <> v_owner.owner_id THEN
            RAISE EXCEPTION 'accountId: that connected account belongs to someone else' USING ERRCODE = 'PX409';
        END IF;
        RETURN pg_catalog.to_jsonb(v_account);
    END IF;

    SELECT * INTO v_account
      FROM finance.payout_accounts a
     WHERE a.owner_type = v_owner.owner_type AND a.owner_id = v_owner.owner_id
       AND a.provider = 'stripe' AND a.status <> 'disabled'
     ORDER BY a.created_at DESC
     LIMIT 1;
    IF FOUND THEN
        RETURN pg_catalog.to_jsonb(v_account);
    END IF;

    INSERT INTO finance.payout_accounts (owner_type, owner_id, provider, account_id, status)
    VALUES (v_owner.owner_type, v_owner.owner_id, 'stripe', p_account_id, 'pending_verification')
    RETURNING * INTO v_account;
    RETURN pg_catalog.to_jsonb(v_account);
END;
$$;

-- Apply the account status the processor reported (service role only — the fat service calls this
-- after reading the account from Stripe itself). Keeps the person's `payout_ready` cache — the second
-- half of the earning gate, finance.fn_freelancer_payout_ready — true exactly while they hold a
-- verified payout account.
CREATE OR REPLACE FUNCTION finance.sync_payout_account(p_account_id text, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_account finance.payout_accounts;
    v_ready boolean := false;
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('pending_verification', 'verified', 'restricted', 'disabled') THEN
        RAISE EXCEPTION 'status: not a payout account status' USING ERRCODE = '22023';
    END IF;
    UPDATE finance.payout_accounts
       SET status = p_status, updated_at = pg_catalog.now()
     WHERE provider = 'stripe' AND account_id = p_account_id
    RETURNING * INTO v_account;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'accountId: no payout account is recorded for that connected account'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_account.owner_type IN ('freelancer', 'user') THEN
        v_ready := EXISTS (
            SELECT 1 FROM finance.payout_accounts a
             WHERE a.owner_type IN ('freelancer', 'user') AND a.owner_id = v_account.owner_id
               AND a.status = 'verified'
        );
        UPDATE org.freelancer_profiles SET payout_ready = v_ready WHERE user_id = v_account.owner_id;
    ELSIF v_account.owner_type = 'business' THEN
        -- A business's Connect onboarding IS its Level-3 KYB check: a verified account is a verified
        -- business, a restricted one is back in review. Only ever raised from what the processor
        -- reported; never lowered below a verification an admin recorded some other way.
        v_ready := v_account.status = 'verified';
        UPDATE org.business_profiles b
           SET kyb_status = CASE
                   WHEN v_ready THEN 'verified'::finance.kyc_status
                   WHEN b.kyb_status = 'verified' THEN b.kyb_status
                   ELSE 'pending'::finance.kyc_status
               END,
               kyb_verified_at = CASE WHEN v_ready THEN COALESCE(b.kyb_verified_at, pg_catalog.now()) ELSE b.kyb_verified_at END,
               kyb_provider_ref = v_account.account_id
         WHERE b.id = v_account.owner_id;
    ELSE
        v_ready := v_account.status = 'verified';
    END IF;

    RETURN pg_catalog.jsonb_build_object('account', pg_catalog.to_jsonb(v_account), 'payout_ready', v_ready);
END;
$$;
-- #endregion

-- #region 6. Transfers and disputes (the processor doors)
-- `transfer.created`: money left the platform balance for a connected account. A withdrawal
-- (finance.begin_payout, 00001240) creates the transfer and closes its payout through
-- finance.complete_payout; this event is the reconciliation half AND the recovery path when the fat
-- service lost the answer after Stripe created the transfer: a transfer carrying a
-- `projective_payout_id` is bound to that payout ONLY when its destination, amount and currency agree
-- with it, and a still-pending payout is then marked paid (the transfer is the fact). Anything else is
-- recorded as unmatched on the event claim, and nothing moves.
CREATE OR REPLACE FUNCTION finance.record_transfer_created(
    p_event_id text,
    p_transfer_ref text,
    p_destination text,
    p_amount bigint,
    p_currency text,
    p_payout_id uuid,
    p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_payout finance.payouts;
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
BEGIN
    IF NOT finance.fn_claim_stripe_event(p_event_id, 'transfer.created') THEN
        RETURN finance.fn_stripe_event_replay(p_event_id);
    END IF;
    IF p_payout_id IS NULL THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the transfer carries no Projective payout reference',
            'transfer', p_transfer_ref));
    END IF;

    SELECT * INTO v_payout FROM finance.payouts WHERE id = p_payout_id FOR UPDATE;
    IF NOT FOUND
       OR v_payout.provider <> 'stripe'
       OR v_payout.amount_cents <> p_amount
       OR pg_catalog.upper(v_payout.currency) <> v_currency
       OR NOT EXISTS (
            SELECT 1
              FROM finance.payout_accounts a
              JOIN finance.wallets w ON w.id = v_payout.wallet_id
             WHERE a.provider = 'stripe' AND a.account_id = p_destination
               AND a.owner_id = w.owner_id
               -- The same person-type rule finance.fn_payout_destination chose the account by.
               AND (
                    a.owner_type = w.owner_type
                    OR (w.owner_type IN ('user', 'freelancer') AND a.owner_type IN ('user', 'freelancer'))
               )
       ) THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the transfer does not agree with the payout it names',
            'transfer', p_transfer_ref, 'payout_id', p_payout_id));
    END IF;
    IF v_payout.provider_ref IS NOT NULL AND v_payout.provider_ref <> p_transfer_ref THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the payout is already bound to a different transfer',
            'transfer', p_transfer_ref, 'payout_id', p_payout_id));
    END IF;
    -- A transfer for a payout already returned to its wallet means the money left twice (Decision #202):
    -- nothing is bound, and ops is told to reverse the transfer.
    IF v_payout.status IN ('failed', 'cancelled') THEN
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        VALUES (
            'payout:' || v_payout.id::text, 'error',
            pg_catalog.format('Transfer %s exists for payout %s, which was already returned to its wallet', p_transfer_ref, v_payout.id),
            pg_catalog.now(), 'server', 'finance.payouts',
            pg_catalog.jsonb_build_object('payout_id', v_payout.id, 'transfer', p_transfer_ref, 'amount_cents', p_amount)
        );
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the payout was already returned to its wallet',
            'transfer', p_transfer_ref, 'payout_id', p_payout_id));
    END IF;

    IF v_payout.provider_ref IS NULL THEN
        PERFORM finance.fn_journal_payout_transferred(v_payout);
    END IF;
    UPDATE finance.payouts
       SET provider_ref = p_transfer_ref,
           status = CASE WHEN status = 'pending' THEN 'paid'::finance.payout_status ELSE status END,
           settled_at = CASE WHEN status = 'pending' THEN pg_catalog.now() ELSE settled_at END
     WHERE id = v_payout.id;
    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied', 'payout_id', v_payout.id, 'transfer', p_transfer_ref));
END;
$$;

-- Record the case for one Stripe dispute (internal: the dispute doors below and
-- finance.record_dispute_closed), linked to the payment, wallet and ledger credit it contests. With
-- `p_freeze` it also applies what an OPEN dispute means: every still-held escrow the payment funded
-- goes `held` → `disputed` (the Dispute Lockbox), so capital that may be clawed back cannot be
-- released meanwhile, and the payer is told. Whichever event of an open dispute arrives first opens
-- it, so a late `charge.dispute.created` finds the case and changes nothing. Without `p_freeze` the
-- case is only recorded: a dispute Stripe has already closed freezes nothing. A dispute against a
-- charge Projective did not create is recorded unlinked. The caller has checked the dispute id, amount
-- and currency. Returns `{chargeback_id, payment_id, frozen_escrow_ids, held_release_ids}`, or NULL
-- when a concurrent delivery recorded the same dispute first (one row per dispute,
-- uq_chargebacks_provider_ref).
--
-- The freeze also reaches the payee's money the payment funded that is still clearing (Decision #337,
-- ruling M3): the `pending` rows of the escrows it locked (each team share, finder fee and vault cut
-- of a release is one) and of the order it placed — its product sales and the escrows bought on its
-- lines (finance.fn_order_line_of_escrow) — oldest first, `pending` → `on_hold` keyed to the case,
-- until they cover the disputed amount the frozen escrows do not. Only rows in the case's
-- currency, so a converted payment freezes none and is recovered from the payer as before. A row that
-- has cleared is never touched, and a plain top-up locked and placed nothing, so it freezes no row.
-- Each person whose money froze is told.
CREATE OR REPLACE FUNCTION finance.fn_open_chargeback(
    p_dispute_ref text,
    p_provider_ref text,
    p_amount bigint,
    p_currency text,
    p_reason text,
    p_freeze boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_payment finance.inbound_payments;
    v_chargeback uuid;
    v_frozen uuid[] := '{}';
    v_held uuid[] := '{}';
    v_row record;
    v_uncovered bigint;
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
BEGIN
    SELECT * INTO v_payment
      FROM finance.inbound_payments
     WHERE provider = 'stripe' AND provider_ref = p_provider_ref
       FOR UPDATE;

    INSERT INTO finance.chargebacks (wallet_id, transaction_id, payment_intent, escrow_id, provider_ref, amount_cents, currency, status, reason)
    VALUES (
        v_payment.wallet_id,
        v_payment.transaction_id,
        CASE WHEN p_provider_ref ~ '^pi_[A-Za-z0-9_]{1,250}$' THEN p_provider_ref END,
        CASE WHEN pg_catalog.cardinality(v_payment.locked_escrow_ids) = 1 THEN v_payment.locked_escrow_ids[1] END,
        p_dispute_ref,
        p_amount,
        v_currency,
        'opened',
        NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_reason, '')), 400), '')
    )
    ON CONFLICT (provider_ref) WHERE provider_ref IS NOT NULL DO NOTHING
    RETURNING id INTO v_chargeback;
    IF v_chargeback IS NULL THEN
        RETURN NULL;
    END IF;

    IF v_payment.id IS NOT NULL AND p_freeze THEN
        WITH frozen AS (
            UPDATE finance.escrows
               SET status = 'disputed'
             WHERE id = ANY (v_payment.locked_escrow_ids) AND status = 'held'
            RETURNING id
        )
        SELECT COALESCE(pg_catalog.array_agg(id ORDER BY id), '{}') INTO v_frozen FROM frozen;

        v_uncovered := GREATEST(p_amount - COALESCE((
            SELECT pg_catalog.sum(e.hold_total_cents) FROM finance.escrows e
             WHERE e.id = ANY (v_frozen) AND pg_catalog.upper(e.currency) = v_currency), 0), 0);
        FOR v_row IN
            SELECT pr.id, pr.amount_cents - pr.recovered_cents AS left_cents
              FROM finance.pending_releases pr
             WHERE pr.state = 'pending' AND pr.recovered_cents < pr.amount_cents
               AND pg_catalog.upper(pr.currency) = v_currency
               AND (pr.escrow_id = ANY (v_payment.locked_escrow_ids)
                    OR (v_payment.order_id IS NOT NULL AND pr.order_id = v_payment.order_id)
                    OR (v_payment.order_id IS NOT NULL AND pr.escrow_id IS NOT NULL
                        AND pr.released_at >= (SELECT o.created_at FROM finance.orders o WHERE o.id = v_payment.order_id)
                        AND EXISTS (SELECT 1 FROM finance.order_lines l
                                     WHERE l.id = finance.fn_order_line_of_escrow(pr.escrow_id)
                                       AND l.order_id = v_payment.order_id)))
             ORDER BY pr.released_at, pr.id
               FOR UPDATE
        LOOP
            EXIT WHEN v_uncovered <= 0;
            UPDATE finance.pending_releases SET state = 'on_hold', hold_chargeback_id = v_chargeback WHERE id = v_row.id;
            v_held := v_held || v_row.id;
            v_uncovered := v_uncovered - v_row.left_cents;
        END LOOP;

        PERFORM comms.fn_notify(
            v_payment.created_by, 'chargeback.opened', 'Card payment disputed',
            'A card payment you made has been disputed with your bank. Any escrow it funded is on hold while it is resolved.',
            'chargebacks', v_chargeback,
            pg_catalog.jsonb_build_object('amount_cents', p_amount, 'currency', v_currency, 'frozen_escrows', pg_catalog.cardinality(v_frozen)),
            NULL, NULL, NULL, NULL, NULL, 'high'::comms.notification_urgency
        );
        PERFORM comms.fn_notify(
            p.owner_id, 'chargeback.opened', 'Earnings on hold',
            'A card payment for your work has been disputed with the payer''s bank. The part of it still clearing is on hold until the dispute is resolved. Money that has cleared is yours.',
            'chargebacks', v_chargeback,
            pg_catalog.jsonb_build_object('amount_cents', p.held_cents, 'currency', v_currency),
            NULL, NULL, NULL, NULL, NULL, 'high'::comms.notification_urgency
        )
          FROM (
            SELECT w.owner_id, pg_catalog.sum(pr.amount_cents - pr.recovered_cents)::bigint AS held_cents
              FROM finance.pending_releases pr
              JOIN finance.wallets w ON w.id = pr.wallet_id
             WHERE pr.id = ANY (v_held) AND w.owner_type IN ('user', 'freelancer')
             GROUP BY w.owner_id
          ) p;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'chargeback_id', v_chargeback, 'payment_id', v_payment.id,
        'frozen_escrow_ids', pg_catalog.to_jsonb(v_frozen), 'held_release_ids', pg_catalog.to_jsonb(v_held));
END;
$$;

-- `charge.dispute.created`: a cardholder contested a charge, and the processor has already withdrawn
-- the amount from the platform balance. Record the case and freeze the escrows the payment funded
-- (finance.fn_open_chargeback). The outcome is finance.record_dispute_closed's (Decision #126). A
-- dispute already recorded — another event of it arrived first, or Stripe closed it before this
-- event came — changes nothing: a resolved case is never reopened and freezes nothing (FA H4).
CREATE OR REPLACE FUNCTION finance.record_dispute_opened(
    p_event_id text,
    p_dispute_ref text,
    p_provider_ref text,
    p_amount bigint,
    p_currency text,
    p_reason text,
    p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_case finance.chargebacks;
    v_open jsonb;
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
BEGIN
    IF NOT finance.fn_claim_stripe_event(p_event_id, 'charge.dispute.created') THEN
        RETURN finance.fn_stripe_event_replay(p_event_id);
    END IF;
    IF p_dispute_ref IS NULL OR p_dispute_ref !~ '^(du|dp)_[A-Za-z0-9_]{1,250}$'
       OR p_amount IS NULL OR p_amount <= 0 OR v_currency !~ '^[A-Z]{3}$' THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'ignored', 'detail', 'the dispute event is missing its id, amount or currency'));
    END IF;

    SELECT * INTO v_case FROM finance.chargebacks WHERE provider_ref = p_dispute_ref;
    IF NOT FOUND THEN
        v_open := finance.fn_open_chargeback(p_dispute_ref, p_provider_ref, p_amount, v_currency, p_reason, true);
        IF v_open IS NULL THEN
            SELECT * INTO v_case FROM finance.chargebacks WHERE provider_ref = p_dispute_ref;
        END IF;
    END IF;
    IF v_case.id IS NOT NULL THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'replayed',
            'detail', CASE WHEN v_case.status IN ('won', 'lost', 'refunded')
                           THEN 'this dispute is already resolved; nothing is frozen'
                           ELSE 'this dispute is already recorded' END,
            'chargeback_id', v_case.id, 'status', v_case.status));
    END IF;

    IF v_open ->> 'payment_id' IS NULL THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'dispute recorded against a charge Projective did not create',
            'chargeback_id', v_open -> 'chargeback_id'));
    END IF;
    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied', 'chargeback_id', v_open -> 'chargeback_id', 'payment_id', v_open -> 'payment_id',
        'frozen_escrow_ids', v_open -> 'frozen_escrow_ids'));
END;
$$;

-- `charge.dispute.updated`, `charge.dispute.funds_withdrawn` and `charge.dispute.funds_reinstated`
-- (processor door). None of them moves money — `.created` freezes and `.closed` settles — so each
-- records a fact on the case (FA H3): Stripe's review (`under_review` / `warning_under_review`) moves
-- an `opened` case to `under_review`, never back and never on a resolved case; a withdrawal or a
-- reinstatement of the disputed funds stamps `funds_withdrawn_at` / `funds_reinstated_at`, resolved
-- or not (funds are reinstated after a won dispute). Any delivery order: an event of a dispute that
-- is still open and arrives before `.created` opens the case itself (finance.fn_open_chargeback, with
-- the freeze), so the late `.created` changes nothing; one whose dispute Stripe no longer reports open
-- records nothing and leaves the case to `.closed`. Idempotent on the event id and by value.
CREATE OR REPLACE FUNCTION finance.record_dispute_updated(
    p_event_id text,
    p_event_type text,
    p_dispute_ref text,
    p_provider_ref text,
    p_amount bigint,
    p_currency text,
    p_reason text,
    p_status text,
    p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_case finance.chargebacks;
    v_open jsonb;
    v_status text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_status, '')));
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_recorded text[] := '{}';
BEGIN
    IF p_event_type IS NULL OR p_event_type NOT IN (
        'charge.dispute.updated', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated'
    ) THEN
        RAISE EXCEPTION 'event: expected charge.dispute.updated, .funds_withdrawn or .funds_reinstated'
            USING ERRCODE = '22023';
    END IF;
    IF NOT finance.fn_claim_stripe_event(p_event_id, p_event_type) THEN
        RETURN finance.fn_stripe_event_replay(p_event_id);
    END IF;
    IF p_dispute_ref IS NULL OR p_dispute_ref !~ '^(du|dp)_[A-Za-z0-9_]{1,250}$'
       OR p_amount IS NULL OR p_amount <= 0 OR v_currency !~ '^[A-Z]{3}$' THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'ignored', 'detail', 'the dispute event is missing its id, amount or currency'));
    END IF;

    SELECT * INTO v_case FROM finance.chargebacks WHERE provider_ref = p_dispute_ref FOR UPDATE;
    IF NOT FOUND THEN
        IF v_status NOT IN ('needs_response', 'under_review', 'warning_needs_response', 'warning_under_review') THEN
            RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
                'outcome', 'unmatched',
                'detail', 'no recorded dispute carries this id, and Stripe no longer reports it open',
                'dispute', p_dispute_ref, 'dispute_status', v_status));
        END IF;
        v_open := finance.fn_open_chargeback(p_dispute_ref, p_provider_ref, p_amount, v_currency, p_reason, true);
        SELECT * INTO v_case FROM finance.chargebacks WHERE provider_ref = p_dispute_ref FOR UPDATE;
        IF v_open IS NOT NULL THEN
            v_recorded := v_recorded || 'opened'::text;
        END IF;
    END IF;

    IF p_event_type = 'charge.dispute.updated' THEN
        IF v_case.status = 'opened' AND v_status IN ('under_review', 'warning_under_review') THEN
            UPDATE finance.chargebacks SET status = 'under_review' WHERE id = v_case.id;
            v_recorded := v_recorded || 'under_review'::text;
        END IF;
    ELSIF p_event_type = 'charge.dispute.funds_withdrawn' THEN
        IF v_case.funds_withdrawn_at IS NULL THEN
            UPDATE finance.chargebacks SET funds_withdrawn_at = pg_catalog.now() WHERE id = v_case.id;
            v_recorded := v_recorded || 'funds_withdrawn'::text;
        END IF;
    ELSIF v_case.funds_reinstated_at IS NULL THEN
        UPDATE finance.chargebacks SET funds_reinstated_at = pg_catalog.now() WHERE id = v_case.id;
        v_recorded := v_recorded || 'funds_reinstated'::text;
    END IF;

    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied',
        'detail', CASE WHEN pg_catalog.cardinality(v_recorded) = 0 THEN 'nothing new to record' END,
        'chargeback_id', v_case.id,
        'status', (SELECT c.status FROM finance.chargebacks c WHERE c.id = v_case.id),
        'recorded', pg_catalog.to_jsonb(v_recorded),
        'frozen_escrow_ids', COALESCE(v_open -> 'frozen_escrow_ids', '[]'::jsonb)));
END;
$$;

-- `charge.refunded` (processor door, FA H3; FBP MR3): a card charge Projective settled was refunded,
-- however the refund was made (an operator's finance.begin_card_refund, the Stripe Dashboard, the API).
-- The event carries the charge's CUMULATIVE `amount_refunded`, so the door accounts only for what is
-- newly refunded — that total, capped at what the payment brought in less any refund that has failed
-- since (a stale total must not take it twice), minus what is recorded already — and a replay, a
-- duplicate or an older, lower total moves nothing. The newly refunded part is debited from the wallet
-- the payment credited (reason `refund`); what that wallet can no longer cover (the payer spent it, or
-- an escrow holds it) is added to the payment's `refund_unrecovered_cents` and written to ops, never
-- forced into a negative balance. A converted payment (#435) is charged, credited and so refunded in
-- the payer's own currency: the debit is the payer's pinned share, from the wallet it was paid into.
-- The newly refunded part is then attributed to the refunds it belongs to (finance.card_refunds: the
-- one the event names first, then the oldest open one), so a refund Projective asked for links to its
-- row and a failed one can be given back exactly (finance.record_refund_event).
-- A payment the ledger never credited (a settlement acknowledged into reconciliation:
-- `settlement_mismatch` / `business_archived`, #200) is refunded with NOTHING debited and no loss: the
-- refunded part is recorded on `refunded_unledgered_cents` and its refunds, and once the whole of what
-- arrived is refunded the payment leaves finance.v_ops_unledgered_payments (the ops item is resolved).
-- A refund of a payment that has not settled yet releases its claim (`retry`): the webhook answers 5xx
-- and Stripe redelivers it once the settlement has landed. Never raises on an event's facts.
CREATE OR REPLACE FUNCTION finance.record_charge_refunded(
    p_event_id text,
    p_payment_intent text,
    p_amount_refunded bigint,
    p_currency text,
    p_refund_ref text,
    p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_payment finance.inbound_payments;
    v_wallet finance.wallets;
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_refund text := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_refund_ref, '')), 255), '');
    v_prefer uuid;
    v_facts jsonb;
    v_failed bigint;
    v_total bigint;
    v_delta bigint;
    v_debit bigint := 0;
    v_short bigint := 0;
BEGIN
    IF NOT finance.fn_claim_stripe_event(p_event_id, 'charge.refunded') THEN
        RETURN finance.fn_stripe_event_replay(p_event_id);
    END IF;
    IF p_payment_intent IS NULL OR p_payment_intent !~ '^pi_[A-Za-z0-9_]{1,250}$'
       OR p_amount_refunded IS NULL OR p_amount_refunded < 0 OR v_currency !~ '^[A-Z]{3}$' THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'ignored', 'detail', 'the refund event is missing its PaymentIntent, amount or currency'));
    END IF;

    SELECT * INTO v_payment
      FROM finance.inbound_payments
     WHERE provider = 'stripe' AND provider_ref = p_payment_intent
       FOR UPDATE;
    IF NOT FOUND THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'a refund of a charge Projective did not create',
            'payment_intent', p_payment_intent));
    END IF;
    SELECT r.id INTO v_prefer FROM finance.card_refunds r WHERE r.provider_ref = v_refund AND r.payment_id = v_payment.id;
    -- What the processor received, and in what (a reconciliation case's own reported figures).
    v_facts := finance.fn_card_refund_facts(v_payment.id);
    -- Refunds that failed since are no longer in Stripe's running total; an older event's must not count them.
    SELECT COALESCE(pg_catalog.sum(r.amount_minor), 0) INTO v_failed
      FROM finance.card_refunds r
     WHERE r.payment_id = v_payment.id AND r.status IN ('failed', 'canceled') AND r.reversed_at IS NOT NULL;

    IF v_payment.transaction_id IS NULL THEN
        IF v_facts ->> 'problem' IN ('settlement_mismatch', 'business_archived')
           OR EXISTS (
                SELECT 1 FROM finance.idempotency_keys k
                 WHERE k.scope = 'stripe.webhook' AND k.status = 'succeeded'
                   AND k.response ->> 'payment_id' = v_payment.id::text
                   AND k.response ->> 'reconciliation' IN ('settlement_mismatch', 'business_archived')) THEN
            IF pg_catalog.upper(v_facts ->> 'currency') = v_currency THEN
                v_total := LEAST(p_amount_refunded, GREATEST((v_facts ->> 'received_minor')::bigint - v_failed, 0));
                v_delta := GREATEST(v_total - v_payment.refunded_unledgered_cents, 0);
                IF v_delta > 0 THEN
                    UPDATE finance.inbound_payments
                       SET refunded_unledgered_cents = v_total, updated_at = pg_catalog.now()
                     WHERE id = v_payment.id;
                    PERFORM finance.fn_attribute_card_refunds(v_payment.id, v_prefer);
                END IF;
            ELSE
                v_delta := 0;
            END IF;
            INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
            VALUES (
                'stripe:' || p_event_id,
                CASE WHEN v_prefer IS NOT NULL THEN 'info' ELSE 'error' END,
                pg_catalog.format('Payment %s, held for reconciliation and never credited, was refunded at Stripe; nothing was debited', v_payment.id),
                pg_catalog.now(), 'server', 'finance.record_charge_refunded',
                pg_catalog.jsonb_build_object('payment_id', v_payment.id, 'refund', v_refund,
                    'amount_refunded_cents', p_amount_refunded, 'currency', v_currency,
                    'refunded_unledgered_minor', COALESCE(v_total, v_payment.refunded_unledgered_cents))
            );
            RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
                'outcome', 'unmatched',
                'detail', 'the refunded payment was held for reconciliation and never credited; nothing was debited',
                'payment_id', v_payment.id, 'refund', v_refund, 'card_refund_id', v_prefer,
                'refunded_unledgered_minor', COALESCE(v_total, v_payment.refunded_unledgered_cents),
                'recorded_minor', v_delta, 'debited_cents', 0, 'unrecovered_cents', 0));
        END IF;
        PERFORM finance.fn_release_stripe_event(p_event_id);
        RETURN pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the refunded payment has not settled yet; Stripe will retry',
            'retry', true, 'payment_id', v_payment.id);
    END IF;

    IF pg_catalog.upper(v_payment.currency) <> v_currency THEN
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        VALUES (
            'stripe:' || p_event_id, 'error',
            pg_catalog.format('A %s refund names payment %s, which was paid in %s; nothing was debited', v_currency, v_payment.id, v_payment.currency),
            pg_catalog.now(), 'server', 'finance.record_charge_refunded',
            pg_catalog.jsonb_build_object('payment_id', v_payment.id, 'refund', v_refund,
                'amount_refunded_cents', p_amount_refunded, 'currency', v_currency)
        );
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the refund currency does not match the payment',
            'payment_id', v_payment.id));
    END IF;

    v_total := LEAST(p_amount_refunded, GREATEST(COALESCE(v_payment.amount_received_cents, 0) - v_failed, 0));
    v_delta := v_total - v_payment.refunded_cents;
    IF v_delta <= 0 THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'applied', 'detail', 'nothing more was refunded',
            'payment_id', v_payment.id, 'refund', v_refund, 'card_refund_id', v_prefer,
            'refunded_cents', v_payment.refunded_cents, 'debited_cents', 0, 'unrecovered_cents', 0));
    END IF;

    SELECT * INTO v_wallet FROM finance.wallets WHERE id = v_payment.wallet_id FOR UPDATE;
    v_debit := LEAST(GREATEST(v_wallet.balance_cents, 0), v_delta);
    IF v_debit > 0 THEN
        PERFORM finance.fn_wallet_debit(
            v_wallet.owner_id, v_wallet.owner_type, v_wallet.currency, v_debit,
            'refund', 'inbound_payments', v_payment.id
        );
    END IF;
    v_short := v_delta - v_debit;
    -- The journal (FBP MR8b): the part of the refund the wallet could not cover left the platform's
    -- Stripe balance as the platform's loss; the wallet's part is the `refund` debit's counterpart.
    PERFORM finance.fn_journal_move('inbound_payments', v_payment.id, v_payment.currency, 'platform_loss',
        'stripe_platform_cash', v_short);

    UPDATE finance.inbound_payments
       SET refunded_cents = v_total,
           refund_unrecovered_cents = refund_unrecovered_cents + v_short,
           updated_at = pg_catalog.now()
     WHERE id = v_payment.id;
    PERFORM finance.fn_attribute_card_refunds(v_payment.id, v_prefer);

    IF v_short > 0 THEN
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        VALUES (
            'stripe:' || p_event_id, 'error',
            pg_catalog.format('Payment %s was refunded %s %s that its wallet could not cover; the platform carries it', v_payment.id, v_short, v_payment.currency),
            pg_catalog.now(), 'server', 'finance.record_charge_refunded',
            pg_catalog.jsonb_build_object('payment_id', v_payment.id, 'wallet_id', v_wallet.id, 'refund', v_refund,
                'refunded_cents', v_total, 'debited_cents', v_debit, 'unrecovered_cents', v_short)
        );
    END IF;

    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied', 'payment_id', v_payment.id, 'refund', v_refund, 'card_refund_id', v_prefer,
        'refunded_cents', v_total, 'debited_cents', v_debit, 'unrecovered_cents', v_short));
END;
$$;
-- #endregion

-- #region 8. Card refunds (FBP MR3; Decision #464)
-- finance.card_refunds is a record of requests and their outcomes, never rewritten (00001830): no row
-- is deleted or truncated; who asked, why, for which payment and how much never change; the refund's
-- id is bound once; the status moves forward only (a failed or canceled refund is final); the applied
-- figures only grow; and a refund is given back once.
CREATE OR REPLACE FUNCTION finance.fn_card_refunds_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
        RAISE EXCEPTION 'card_refunds: a card refund is never deleted' USING ERRCODE = '55000';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.payment_id IS DISTINCT FROM OLD.payment_id
       OR NEW.origin IS DISTINCT FROM OLD.origin OR NEW.refund_case IS DISTINCT FROM OLD.refund_case
       OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.requested_at IS DISTINCT FROM OLD.requested_at OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'card_refunds: who asked, why, for which payment and how much never change' USING ERRCODE = '55000';
    END IF;
    IF OLD.provider_ref IS NOT NULL AND NEW.provider_ref IS DISTINCT FROM OLD.provider_ref THEN
        RAISE EXCEPTION 'card_refunds: a refund''s processor id is bound once' USING ERRCODE = '55000';
    END IF;
    IF OLD.status IN ('failed', 'canceled') AND NEW.status IS DISTINCT FROM OLD.status
       OR OLD.status = 'succeeded' AND NEW.status = 'requested' THEN
        RAISE EXCEPTION 'card_refunds: a refund''s status moves forward only' USING ERRCODE = '55000';
    END IF;
    IF NEW.applied_minor < OLD.applied_minor OR NEW.debited_minor < OLD.debited_minor
       OR NEW.unrecovered_minor < OLD.unrecovered_minor THEN
        RAISE EXCEPTION 'card_refunds: what a refund took is never rewritten' USING ERRCODE = '55000';
    END IF;
    IF OLD.reversed_at IS NOT NULL AND NEW.reversed_at IS DISTINCT FROM OLD.reversed_at THEN
        RAISE EXCEPTION 'card_refunds: a refund is given back once' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

-- Who may start a card refund (Decision #464 (A)): a platform operator only (`security.is_admin()`),
-- from /admin, for (i) a payment on finance.v_ops_unledgered_payments and (ii) a top-up support agrees
-- to return while its wallet still holds it, after a sign-in within the last 10 minutes (the token's
-- `amr`, org.fn_session_signed_in_at(), the window #450 uses) until MFA step-up replaces it. The door
-- records the request BEFORE the processor is asked; the fat service then calls refunds.create under
-- an idempotency key derived from the row and binds the refund's id write-once. Money moves ONLY in
-- the signed webhook: `charge.refunded` (finance.record_charge_refunded) and, for a refund that
-- fails, `refund.failed` (finance.record_refund_event).

-- What a payment's card refund stands at: what the processor received (for a settlement held for
-- reconciliation, the amount and currency it reported), what is refunded already, what is asked and
-- not yet refunded, and so what is still refundable; which ruled case it is, if any; whether a
-- chargeback is open; and the wallet a refund would take back from. Internal: the operator read and
-- the door share it, so the dialog shows exactly the figure the door enforces.
CREATE OR REPLACE FUNCTION finance.fn_card_refund_facts(p_payment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_p finance.inbound_payments;
    v_w finance.wallets;
    v_claim jsonb;
    v_problem text;
    v_received bigint := 0;
    v_currency text;
    v_ledgered boolean;
    v_pending bigint;
    v_refundable bigint;
    v_case text;
BEGIN
    SELECT * INTO v_p FROM finance.inbound_payments WHERE id = p_payment_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    SELECT * INTO v_w FROM finance.wallets WHERE id = v_p.wallet_id;
    v_ledgered := v_p.transaction_id IS NOT NULL;
    v_currency := v_p.currency;
    IF v_ledgered THEN
        v_received := COALESCE(v_p.amount_received_cents, 0);
    ELSE
        SELECT k.response INTO v_claim
          FROM finance.idempotency_keys k
         WHERE k.scope = 'stripe.webhook' AND k.status = 'succeeded'
           AND k.response ->> 'payment_id' = v_p.id::text
           AND k.response ->> 'reconciliation' IN ('settlement_mismatch', 'business_archived')
         ORDER BY k.created_at DESC
         LIMIT 1;
        IF v_claim IS NOT NULL THEN
            v_received := GREATEST(COALESCE((v_claim ->> 'amount_received_cents')::bigint, 0), 0);
            v_currency := COALESCE(NULLIF(pg_catalog.upper(v_claim ->> 'currency_received'), ''), v_p.currency);
        END IF;
    END IF;

    SELECT COALESCE(pg_catalog.sum(r.amount_minor - r.applied_minor), 0) INTO v_pending
      FROM finance.card_refunds r
     WHERE r.payment_id = v_p.id AND r.status IN ('requested', 'succeeded');
    v_refundable := GREATEST(v_received - v_p.refunded_cents - v_p.refunded_unledgered_cents - v_pending, 0);

    SELECT u.problem INTO v_problem
      FROM finance.v_ops_unledgered_payments u
     WHERE u.payment_id = v_p.id
     LIMIT 1;
    IF v_problem IS NOT NULL THEN
        v_case := 'unledgered';
    ELSIF v_p.purpose = 'wallet_topup' AND v_p.status = 'succeeded' AND v_ledgered AND v_p.checkout IS NULL THEN
        -- A top-up is returned only while its wallet still holds it: never more than the balance now.
        v_case := 'topup_return';
        v_refundable := LEAST(v_refundable, GREATEST(COALESCE(v_w.balance_cents, 0), 0));
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'payment_id', v_p.id,
        'provider_ref', v_p.provider_ref,
        'purpose', v_p.purpose,
        'status', v_p.status,
        'livemode', v_p.livemode,
        'created_by', v_p.created_by,
        'succeeded_at', v_p.succeeded_at,
        'refund_case', v_case,
        'problem', v_problem,
        'ledgered', v_ledgered,
        'received_minor', v_received,
        'currency', v_currency,
        'refunded_minor', v_p.refunded_cents + v_p.refunded_unledgered_cents,
        'requested_minor', v_pending,
        'refundable_minor', v_refundable,
        'chargeback_open', EXISTS (
            SELECT 1 FROM finance.chargebacks c
             WHERE c.payment_intent = v_p.provider_ref AND c.status IN ('opened', 'under_review')),
        'wallet', pg_catalog.jsonb_build_object(
            'id', v_w.id, 'owner_type', v_w.owner_type, 'owner_id', v_w.owner_id,
            'currency', v_w.currency, 'balance_minor', v_w.balance_cents,
            'label', CASE v_w.owner_type
                WHEN 'business' THEN (SELECT b.name FROM org.business_profiles b WHERE b.id = v_w.owner_id)
                WHEN 'team' THEN (SELECT t.name FROM org.teams t WHERE t.id = v_w.owner_id)
                WHEN 'user' THEN (SELECT pr.username FROM org.users_public pr WHERE pr.user_id = v_w.owner_id)
                WHEN 'freelancer' THEN (SELECT pr.username FROM org.users_public pr WHERE pr.user_id = v_w.owner_id)
            END)
    );
END;
$$;

-- One card refund as the operator surfaces read it.
CREATE OR REPLACE FUNCTION finance.fn_card_refund_json(p_row finance.card_refunds)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT pg_catalog.jsonb_build_object(
        'id', p_row.id, 'payment_id', p_row.payment_id, 'origin', p_row.origin,
        'refund_case', p_row.refund_case, 'amount_minor', p_row.amount_minor, 'currency', p_row.currency,
        'reason', p_row.reason, 'requested_by', p_row.requested_by,
        'requested_by_username', (SELECT pr.username FROM org.users_public pr WHERE pr.user_id = p_row.requested_by),
        'provider_ref', p_row.provider_ref, 'status', p_row.status, 'failure_reason', p_row.failure_reason,
        'applied_minor', p_row.applied_minor, 'debited_minor', p_row.debited_minor,
        'unrecovered_minor', p_row.unrecovered_minor, 'reversed_at', p_row.reversed_at,
        'requested_at', p_row.requested_at, 'bound_at', p_row.bound_at, 'settled_at', p_row.settled_at
    );
$$;

-- Attribute a payment's refunded total (`refunded_cents` + `refunded_unledgered_cents`, Stripe's
-- running total) to the refunds it belongs to: the part not yet on any refund goes to the open ones,
-- `p_prefer` first (the refund the event named), then oldest first. For a payment the ledger credited
-- each part splits into what the wallet gave back and what the platform carried, the wallet's share
-- first; for one it never credited, nothing was debited and nothing lost. Internal: called by the
-- webhook doors with the payment already locked.
CREATE OR REPLACE FUNCTION finance.fn_attribute_card_refunds(p_payment_id uuid, p_prefer uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_p finance.inbound_payments;
    v_applied bigint;
    v_unrecovered bigint;
    v_unattributed bigint;
    v_short bigint;
    v_take bigint;
    v_deb bigint;
    v_un bigint;
    r record;
BEGIN
    SELECT * INTO v_p FROM finance.inbound_payments WHERE id = p_payment_id;
    SELECT COALESCE(pg_catalog.sum(c.applied_minor), 0), COALESCE(pg_catalog.sum(c.unrecovered_minor), 0)
      INTO v_applied, v_unrecovered
      FROM finance.card_refunds c
     WHERE c.payment_id = p_payment_id AND c.reversed_at IS NULL;
    v_unattributed := v_p.refunded_cents + v_p.refunded_unledgered_cents - v_applied;
    v_short := GREATEST(v_p.refund_unrecovered_cents - v_unrecovered, 0);
    FOR r IN
        SELECT c.id, c.amount_minor - c.applied_minor AS room
          FROM finance.card_refunds c
         WHERE c.payment_id = p_payment_id AND c.status IN ('requested', 'succeeded')
           AND c.applied_minor < c.amount_minor
         ORDER BY (c.id IS NOT DISTINCT FROM p_prefer) DESC, c.requested_at, c.id
           FOR UPDATE
    LOOP
        EXIT WHEN v_unattributed <= 0;
        v_take := LEAST(r.room, v_unattributed);
        IF v_p.transaction_id IS NOT NULL THEN
            v_deb := LEAST(v_take, GREATEST(v_unattributed - v_short, 0));
            v_un := v_take - v_deb;
        ELSE
            v_deb := 0;
            v_un := 0;
        END IF;
        UPDATE finance.card_refunds
           SET applied_minor = applied_minor + v_take,
               debited_minor = debited_minor + v_deb,
               unrecovered_minor = unrecovered_minor + v_un,
               updated_at = pg_catalog.now()
         WHERE id = r.id;
        v_unattributed := v_unattributed - v_take;
        v_short := v_short - v_un;
    END LOOP;
END;
$$;

-- Give back what a failed or canceled refund took: the wallet's share is credited to the wallet it was
-- debited from (`card_refund_reversal`), the platform's share stops being a loss, and the payment's
-- refunded total drops by the refund's part, so a later `charge.refunded` reads it afresh. Once only
-- (`reversed_at`). Ops is told: the money did not reach the card, so someone has to return it another
-- way (docs.stripe.com/refunds, "Handle failed refunds"). Internal: called with the payment locked.
CREATE OR REPLACE FUNCTION finance.fn_reverse_card_refund(p_refund_id uuid, p_event_id text)
RETURNS bigint
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_r finance.card_refunds;
    v_p finance.inbound_payments;
    v_w finance.wallets;
BEGIN
    SELECT * INTO v_r FROM finance.card_refunds WHERE id = p_refund_id FOR UPDATE;
    IF v_r.reversed_at IS NOT NULL OR v_r.applied_minor = 0 OR v_r.status NOT IN ('failed', 'canceled') THEN
        RETURN 0;
    END IF;
    SELECT * INTO v_p FROM finance.inbound_payments WHERE id = v_r.payment_id FOR UPDATE;
    IF v_r.debited_minor > 0 THEN
        SELECT * INTO v_w FROM finance.wallets WHERE id = v_p.wallet_id FOR UPDATE;
        PERFORM finance.fn_wallet_credit(
            v_w.owner_id, v_w.owner_type, v_w.currency, v_r.debited_minor,
            'card_refund_reversal', 'card_refunds', v_r.id
        );
    END IF;
    IF v_p.transaction_id IS NOT NULL THEN
        -- The journal (FBP MR8b): the platform's share comes back into its Stripe balance and stops
        -- being a loss; the wallet's share is the `card_refund_reversal` credit's counterpart.
        PERFORM finance.fn_journal_move('card_refunds', v_r.id, v_r.currency, 'stripe_platform_cash',
            'platform_loss', v_r.unrecovered_minor);
        UPDATE finance.inbound_payments
           SET refunded_cents = refunded_cents - v_r.applied_minor,
               refund_unrecovered_cents = refund_unrecovered_cents - v_r.unrecovered_minor,
               updated_at = pg_catalog.now()
         WHERE id = v_p.id;
    ELSE
        UPDATE finance.inbound_payments
           SET refunded_unledgered_cents = refunded_unledgered_cents - v_r.applied_minor,
               updated_at = pg_catalog.now()
         WHERE id = v_p.id;
    END IF;
    UPDATE finance.card_refunds SET reversed_at = pg_catalog.now(), updated_at = pg_catalog.now() WHERE id = v_r.id;
    INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
    VALUES (
        'stripe:' || p_event_id, 'error',
        pg_catalog.format('Card refund %s of payment %s %s (%s); %s %s went back to its wallet — return the money another way',
            v_r.provider_ref, v_p.id, v_r.status, COALESCE(v_r.failure_reason, 'no reason given'),
            v_r.debited_minor, v_r.currency),
        pg_catalog.now(), 'server', 'finance.record_refund_event',
        pg_catalog.jsonb_build_object('payment_id', v_p.id, 'card_refund_id', v_r.id, 'refund', v_r.provider_ref,
            'status', v_r.status, 'applied_minor', v_r.applied_minor, 'debited_minor', v_r.debited_minor,
            'unrecovered_minor', v_r.unrecovered_minor)
    );
    RETURN v_r.applied_minor;
END;
$$;

-- Move a refund to the status the processor reports, forward only: `requested` may become anything;
-- `succeeded` may still fail or be canceled (the bank returned it); `failed` and `canceled` are final.
-- Stripe's `pending` and `requires_action` read `requested`. TRUE when the status changed. Internal.
CREATE OR REPLACE FUNCTION finance.fn_move_card_refund(p_refund_id uuid, p_stripe_status text, p_failure text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_r finance.card_refunds;
    v_to text := CASE p_stripe_status
        WHEN 'succeeded' THEN 'succeeded'
        WHEN 'failed' THEN 'failed'
        WHEN 'canceled' THEN 'canceled'
        WHEN 'pending' THEN 'requested'
        WHEN 'requires_action' THEN 'requested'
    END;
BEGIN
    SELECT * INTO v_r FROM finance.card_refunds WHERE id = p_refund_id FOR UPDATE;
    IF v_to IS NULL OR v_to = v_r.status OR v_to = 'requested'
       OR v_r.status IN ('failed', 'canceled') THEN
        RETURN false;
    END IF;
    UPDATE finance.card_refunds
       SET status = v_to,
           failure_reason = CASE WHEN v_to IN ('failed', 'canceled')
                                 THEN NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_failure, '')), 400), '') END,
           settled_at = pg_catalog.now(),
           updated_at = pg_catalog.now()
     WHERE id = p_refund_id;
    RETURN true;
END;
$$;

-- The operator's read of one payment's card refund: the facts the door enforces, the payment's refunds
-- so far, and its ledger effect is the island's to word. 42501 for anyone but a platform operator;
-- `p_payment` is the payment's id or its PaymentIntent (`pi_…`), so a top-up can be found by the id
-- support was given. NULL when there is no such payment.
CREATE OR REPLACE FUNCTION finance.quote_card_refund(p_payment text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
    v_ref text := pg_catalog.btrim(COALESCE(p_payment, ''));
    v_facts jsonb;
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION 'auth: only a platform operator can refund a card payment' USING ERRCODE = '42501';
    END IF;
    IF v_ref ~ '^pi_[A-Za-z0-9_]{1,250}$' THEN
        SELECT p.id INTO v_id FROM finance.inbound_payments p WHERE p.provider = 'stripe' AND p.provider_ref = v_ref;
    ELSIF v_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_id := v_ref::uuid;
    END IF;
    v_facts := finance.fn_card_refund_facts(v_id);
    IF v_facts IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN v_facts || pg_catalog.jsonb_build_object(
        'sign_in_fresh', COALESCE(org.fn_session_signed_in_at() >= pg_catalog.now() - interval '10 minutes', false),
        'refunds', COALESCE((
            SELECT pg_catalog.jsonb_agg(finance.fn_card_refund_json(r) ORDER BY r.requested_at DESC, r.id)
              FROM finance.card_refunds r WHERE r.payment_id = v_id), '[]'::jsonb)
    );
END;
$$;

-- The operator read behind /admin/ledger's Unledgered payments section: every row of
-- finance.v_ops_unledgered_payments with its refund facts, newest first. 42501 for anyone else.
CREATE OR REPLACE FUNCTION finance.read_unledgered_payments(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION 'auth: only a platform operator can read unledgered payments' USING ERRCODE = '42501';
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'as_of', pg_catalog.now(),
        'payments', COALESCE((
            SELECT pg_catalog.jsonb_agg(x.facts ORDER BY x.succeeded_at DESC NULLS LAST, x.payment_id)
              FROM (
                SELECT u.payment_id, u.succeeded_at,
                       finance.fn_card_refund_facts(u.payment_id)
                       || pg_catalog.jsonb_build_object('problem', u.problem, 'stripe_event_id', u.stripe_event_id,
                              'amount_minor', u.amount_cents, 'payment_currency', u.currency) AS facts
                  FROM (SELECT DISTINCT ON (v.payment_id) v.payment_id, v.problem, v.stripe_event_id,
                               v.succeeded_at, v.amount_cents, v.currency
                          FROM finance.v_ops_unledgered_payments v
                         ORDER BY v.payment_id, v.problem) u
                 ORDER BY u.succeeded_at DESC NULLS LAST, u.payment_id
                 LIMIT GREATEST(LEAST(COALESCE(p_limit, 200), 500), 1)
              ) x), '[]'::jsonb)
    );
END;
$$;

-- Ask for a card refund (operator door). Records the request FIRST, and refuses — in this order — a
-- caller who is not a platform operator (42501), an unknown payment (P0002), a payment from the other
-- Stripe mode, one that is neither awaiting reconciliation nor a top-up its wallet still holds, one
-- with an open chargeback (its outcome settles it), a missing reason, an amount above what is
-- refundable (received − refunded − already asked; DETAIL the refundable figure), and, last, a
-- session whose sign-in is older than 10 minutes (`reauth_required`, Decision #450's window). The same
-- `p_idempotency_key` replays the row it made (`replayed`), and with a different request refuses.
-- Nothing is sent to the processor here and no money moves.
CREATE OR REPLACE FUNCTION finance.begin_card_refund(
    p_payment_id uuid,
    p_amount_minor bigint,
    p_reason text,
    p_idempotency_key text,
    p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_key text := pg_catalog.btrim(COALESCE(p_idempotency_key, ''));
    v_reason text := pg_catalog.btrim(COALESCE(p_reason, ''));
    v_existing finance.card_refunds;
    v_p finance.inbound_payments;
    v_facts jsonb;
    v_row finance.card_refunds;
BEGIN
    IF v_uid IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION 'auth: only a platform operator can refund a card payment' USING ERRCODE = '42501';
    END IF;
    IF v_key !~ '^[A-Za-z0-9_:.-]{8,200}$' THEN
        RAISE EXCEPTION 'idempotencyKey: send the attempt''s key' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_existing FROM finance.card_refunds WHERE idempotency_key = v_key;
    IF FOUND THEN
        IF v_existing.payment_id IS DISTINCT FROM p_payment_id OR v_existing.amount_minor IS DISTINCT FROM p_amount_minor THEN
            RAISE EXCEPTION 'idempotencyKey: that key already asked for a different refund' USING ERRCODE = 'PC409';
        END IF;
        RETURN finance.fn_card_refund_json(v_existing) || pg_catalog.jsonb_build_object('replayed', true);
    END IF;

    SELECT * INTO v_p FROM finance.inbound_payments WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'payment: that payment was not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_p.provider <> 'stripe' OR v_p.provider_ref IS NULL THEN
        RAISE EXCEPTION 'payment: this payment has no card charge to refund' USING ERRCODE = 'PC409';
    END IF;
    IF v_p.livemode IS NOT NULL AND p_livemode IS NOT NULL AND v_p.livemode <> p_livemode THEN
        RAISE EXCEPTION 'payment: this payment was taken in the other Stripe mode' USING ERRCODE = 'PC409';
    END IF;
    v_facts := finance.fn_card_refund_facts(v_p.id);
    IF v_facts ->> 'refund_case' IS NULL THEN
        RAISE EXCEPTION 'payment: only a payment awaiting reconciliation, or a top-up its wallet still holds, is refunded to the card'
            USING ERRCODE = 'PC409';
    END IF;
    IF (v_facts ->> 'chargeback_open')::boolean THEN
        RAISE EXCEPTION 'payment: a chargeback is open on this payment; its outcome settles it' USING ERRCODE = 'PC409';
    END IF;
    IF v_reason = '' THEN
        RAISE EXCEPTION 'reason: say why this payment is going back to the card' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.char_length(v_reason) > 500 THEN
        RAISE EXCEPTION 'reason: keep the reason under 500 characters' USING ERRCODE = '22023';
    END IF;
    IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN
        RAISE EXCEPTION 'amountMinor: refund more than nothing' USING ERRCODE = '22023';
    END IF;
    IF p_amount_minor > (v_facts ->> 'refundable_minor')::bigint THEN
        RAISE EXCEPTION 'amountMinor: that is more than is left to refund' USING ERRCODE = '22023',
            DETAIL = v_facts ->> 'refundable_minor';
    END IF;
    -- Asked last, so nobody is sent to sign in again only to be refused for another reason (#450).
    IF COALESCE(org.fn_session_signed_in_at() < pg_catalog.now() - interval '10 minutes', true) THEN
        RAISE EXCEPTION 'reauth_required' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO finance.card_refunds (payment_id, origin, refund_case, amount_minor, currency, reason,
                                      requested_by, idempotency_key)
    VALUES (v_p.id, 'operator', v_facts ->> 'refund_case', p_amount_minor, v_facts ->> 'currency', v_reason,
            v_uid, v_key)
    RETURNING * INTO v_row;
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (v_uid, 'finance.card_refund_requested', 'finance.card_refunds', v_row.id,
            pg_catalog.jsonb_build_object('payment_id', v_p.id, 'amount_minor', p_amount_minor,
                'currency', v_row.currency, 'refund_case', v_row.refund_case));
    RETURN finance.fn_card_refund_json(v_row);
END;
$$;

-- What the processor answered the fat service's refunds.create (operator door): the refund's id,
-- bound once (a different id for a bound row refuses), or — when the processor refused the request
-- outright and created nothing — the refusal, which closes the row `failed`. The refund's STATUS is
-- the webhook's to record (finance.record_refund_event): nothing here moves money.
CREATE OR REPLACE FUNCTION finance.record_card_refund_attempt(
    p_card_refund_id uuid,
    p_provider_ref text,
    p_failure text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_r finance.card_refunds;
    v_ref text := NULLIF(pg_catalog.btrim(COALESCE(p_provider_ref, '')), '');
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION 'auth: only a platform operator can refund a card payment' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_r FROM finance.card_refunds WHERE id = p_card_refund_id FOR UPDATE;
    IF NOT FOUND OR v_r.origin <> 'operator' THEN
        RAISE EXCEPTION 'refund: that refund was not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_ref IS NOT NULL THEN
        IF v_ref !~ '^re_[A-Za-z0-9_]{1,250}$' THEN
            RAISE EXCEPTION 'refund: expected a Stripe refund id' USING ERRCODE = '22023';
        END IF;
        IF v_r.provider_ref IS NULL THEN
            UPDATE finance.card_refunds
               SET provider_ref = v_ref, bound_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = v_r.id
            RETURNING * INTO v_r;
        ELSIF v_r.provider_ref <> v_ref THEN
            RAISE EXCEPTION 'refund: this refund is already bound to another Stripe refund' USING ERRCODE = 'PC409';
        END IF;
    ELSIF v_r.provider_ref IS NULL AND v_r.status = 'requested' THEN
        UPDATE finance.card_refunds
           SET status = 'failed',
               failure_reason = COALESCE(NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_failure, '')), 400), ''),
                                         'refused by the processor'),
               settled_at = pg_catalog.now(), updated_at = pg_catalog.now()
         WHERE id = v_r.id
        RETURNING * INTO v_r;
    END IF;
    RETURN finance.fn_card_refund_json(v_r);
END;
$$;

-- `refund.created`, `refund.updated` and `refund.failed` (processor door): what the processor says one
-- refund is. The refund is found by its id, else by the Projective row its metadata names (binding it
-- there, which covers an event that beats the fat service's bind), else it was made at Stripe and is
-- recorded now (`origin = 'stripe'`). Its status moves forward only (finance.fn_move_card_refund); a
-- refund that fails or is canceled gives back what `charge.refunded` took for it
-- (finance.fn_reverse_card_refund). A refund recorded now takes its part of a refunded total that
-- arrived before it (finance.fn_attribute_card_refunds). Idempotent on the event id.
CREATE OR REPLACE FUNCTION finance.record_refund_event(
    p_event_id text,
    p_event_type text,
    p_refund_ref text,
    p_payment_intent text,
    p_amount bigint,
    p_currency text,
    p_status text,
    p_failure_reason text,
    p_card_refund_id uuid,
    p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_p finance.inbound_payments;
    v_r finance.card_refunds;
    v_moved boolean := false;
    v_reversed bigint := 0;
BEGIN
    IF NOT finance.fn_claim_stripe_event(p_event_id, COALESCE(p_event_type, 'refund.updated')) THEN
        RETURN finance.fn_stripe_event_replay(p_event_id);
    END IF;
    IF p_refund_ref IS NULL OR p_refund_ref !~ '^re_[A-Za-z0-9_]{1,250}$'
       OR p_payment_intent IS NULL OR p_payment_intent !~ '^pi_[A-Za-z0-9_]{1,250}$'
       OR p_amount IS NULL OR p_amount <= 0 OR v_currency !~ '^[A-Z]{3}$' THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'ignored', 'detail', 'the refund event is missing its id, PaymentIntent, amount or currency'));
    END IF;

    SELECT * INTO v_p
      FROM finance.inbound_payments
     WHERE provider = 'stripe' AND provider_ref = p_payment_intent
       FOR UPDATE;
    IF NOT FOUND THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'a refund of a charge Projective did not create',
            'payment_intent', p_payment_intent, 'refund', p_refund_ref));
    END IF;

    SELECT * INTO v_r FROM finance.card_refunds WHERE provider_ref = p_refund_ref FOR UPDATE;
    IF NOT FOUND AND p_card_refund_id IS NOT NULL THEN
        UPDATE finance.card_refunds
           SET provider_ref = p_refund_ref, bound_at = pg_catalog.now(), updated_at = pg_catalog.now()
         WHERE id = p_card_refund_id AND payment_id = v_p.id AND provider_ref IS NULL
        RETURNING * INTO v_r;
    END IF;
    IF v_r.id IS NULL THEN
        INSERT INTO finance.card_refunds (payment_id, origin, amount_minor, currency, provider_ref, bound_at)
        VALUES (v_p.id, 'stripe', p_amount, v_currency, p_refund_ref, pg_catalog.now())
        RETURNING * INTO v_r;
    ELSIF v_r.payment_id <> v_p.id THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the refund is recorded against another payment',
            'card_refund_id', v_r.id, 'refund', p_refund_ref));
    END IF;

    v_moved := finance.fn_move_card_refund(v_r.id, p_status, p_failure_reason);
    IF v_moved THEN
        v_reversed := finance.fn_reverse_card_refund(v_r.id, p_event_id);
    END IF;
    PERFORM finance.fn_attribute_card_refunds(v_p.id, v_r.id);
    SELECT * INTO v_r FROM finance.card_refunds WHERE id = v_r.id;

    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied', 'payment_id', v_p.id, 'card_refund_id', v_r.id, 'refund', p_refund_ref,
        'origin', v_r.origin, 'status', v_r.status, 'moved', v_moved, 'reversed_minor', v_reversed));
END;
$$;
-- #endregion

-- #region 9. Stripe reconciliation (FBP MR5; Decision #460)
-- The external check (FINANCE_AUDIT L6): StripeReconciliationService reads the platform's Stripe balance
-- and its balance transactions through a read-only port, asks these doors what the ledger says, matches
-- the two line by line and in total, and records the result here. Nothing in this region moves money or
-- corrects anything. The three service doors are service role only; the read and the resolve refuse
-- anyone but a platform operator (security.is_admin()) with 42501.

-- Where the next window of a mode starts: the end of its last run, or the epoch for the first (the
-- account's whole history, from an opening balance of zero), and the cumulative positions that run
-- left. Service role only.
CREATE OR REPLACE FUNCTION finance.stripe_reconciliation_window(p_livemode boolean)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT pg_catalog.jsonb_build_object(
                   'run_id', r.id,
                   'window_start', r.window_start,
                   'window_end', r.window_end,
                   'positions', r.positions)
          FROM finance.stripe_reconciliation_runs r
         WHERE r.livemode = p_livemode
         ORDER BY r.window_end DESC
         LIMIT 1
    ), pg_catalog.jsonb_build_object('run_id', NULL, 'window_end', pg_catalog.to_timestamp(0), 'positions', NULL));
$$;

-- What the ledger says about one window, for the matcher: the ledger facts for the Stripe ids the
-- window's activity named (`p_refs`: `payment_intents`, `refunds`, `disputes`, `transfers`, arrays of
-- ids), the ledger's own Stripe facts recorded inside `[p_window_start, p_window_end)` (each must have
-- a Stripe counterpart), finance.v_stripe_expected_balance, and the connected accounts worth checking
-- (a bank payout still to be paid, or one that failed or was canceled: Decision #337 ruling M9, the
-- money waits there). Ids, integer minor units and states only. Service role only.
CREATE OR REPLACE FUNCTION finance.stripe_reconciliation_ledger(
    p_livemode boolean,
    p_window_start timestamptz,
    p_window_end timestamptz,
    p_refs jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_pi text[] := ARRAY(SELECT pg_catalog.jsonb_array_elements_text(COALESCE(p_refs -> 'payment_intents', '[]'::jsonb)));
    v_re text[] := ARRAY(SELECT pg_catalog.jsonb_array_elements_text(COALESCE(p_refs -> 'refunds', '[]'::jsonb)));
    v_du text[] := ARRAY(SELECT pg_catalog.jsonb_array_elements_text(COALESCE(p_refs -> 'disputes', '[]'::jsonb)));
    v_tr text[] := ARRAY(SELECT pg_catalog.jsonb_array_elements_text(COALESCE(p_refs -> 'transfers', '[]'::jsonb)));
BEGIN
    IF p_window_end <= p_window_start THEN
        RAISE EXCEPTION 'stripe reconciliation: the window must end after it starts' USING ERRCODE = '22023';
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'payments', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', p.id, 'provider_ref', p.provider_ref, 'status', p.status,
                       'currency', p.currency, 'amount_minor', p.amount_cents,
                       'received_minor', p.amount_received_cents,
                       'credited', p.transaction_id IS NOT NULL,
                       'refunded_minor', p.refunded_cents,
                       'refunded_unledgered_minor', p.refunded_unledgered_cents,
                       'livemode', p.livemode,
                       'succeeded_at', p.succeeded_at) ORDER BY p.provider_ref)
              FROM finance.inbound_payments p
             WHERE p.provider = 'stripe' AND p.provider_ref = ANY (v_pi)
        ), '[]'::jsonb),
        'refunds', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', r.id, 'provider_ref', r.provider_ref, 'payment_id', r.payment_id,
                       'payment_intent', p.provider_ref, 'amount_minor', r.amount_minor,
                       'currency', r.currency, 'status', r.status,
                       'reversed', r.reversed_at IS NOT NULL,
                       'payment_credited', p.transaction_id IS NOT NULL) ORDER BY r.provider_ref)
              FROM finance.card_refunds r
              JOIN finance.inbound_payments p ON p.id = r.payment_id
             WHERE r.provider_ref = ANY (v_re)
        ), '[]'::jsonb),
        'disputes', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', c.id, 'provider_ref', c.provider_ref, 'amount_minor', c.amount_cents,
                       'currency', c.currency, 'status', c.status,
                       'withdrawn', c.funds_withdrawn_at IS NOT NULL,
                       'reinstated', c.funds_reinstated_at IS NOT NULL) ORDER BY c.provider_ref)
              FROM finance.chargebacks c
             WHERE c.provider_ref = ANY (v_du)
        ), '[]'::jsonb),
        'payouts', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', po.id, 'provider_ref', po.provider_ref, 'amount_minor', po.amount_cents,
                       'currency', po.currency, 'status', po.status,
                       'reversed_minor', po.reversed_cents,
                       'destination_account', po.destination_account) ORDER BY po.provider_ref)
              FROM finance.payouts po
             WHERE po.provider = 'stripe' AND po.provider_ref = ANY (v_tr)
        ), '[]'::jsonb),
        -- A plan's paid invoices (SBP S4, Decision #618 (2)) by the PaymentIntent that paid them: the
        -- platform's own revenue, posted to `subscription_revenue` when the invoice was recorded.
        'subscription_payments', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', si.id, 'provider_ref', si.payment_intent_ref, 'invoice_ref', si.invoice_ref,
                       'currency', si.currency, 'amount_minor', si.amount_minor, 'livemode', si.livemode,
                       'paid_at', si.paid_at) ORDER BY si.payment_intent_ref)
              FROM finance.subscription_invoices si
             WHERE si.payment_intent_ref = ANY (v_pi)
        ), '[]'::jsonb),
        -- The ledger's own Stripe facts in the window. A payment by the instant it settled, a refund by
        -- when it succeeded, a chargeback by when Stripe withdrew its funds, a payout by when it began.
        'window_facts', COALESCE((
            SELECT pg_catalog.jsonb_agg(f.fact ORDER BY f.at, f.ref)
              FROM (
                SELECT p.succeeded_at AS at, p.provider_ref AS ref, pg_catalog.jsonb_build_object(
                           'table', 'inbound_payments', 'id', p.id, 'ref', p.provider_ref,
                           'amount_minor', COALESCE(p.amount_received_cents, 0), 'currency', p.currency,
                           'at', p.succeeded_at) AS fact
                  FROM finance.inbound_payments p
                 WHERE p.provider = 'stripe' AND p.provider_ref IS NOT NULL
                   AND p.status IN ('succeeded', 'settled_unapplied')
                   AND (p.livemode IS NULL OR p.livemode = p_livemode)
                   AND p.succeeded_at >= p_window_start AND p.succeeded_at < p_window_end
                UNION ALL
                SELECT r.settled_at, r.provider_ref, pg_catalog.jsonb_build_object(
                           'table', 'card_refunds', 'id', r.id, 'ref', r.provider_ref,
                           'amount_minor', -r.amount_minor, 'currency', r.currency, 'at', r.settled_at)
                  FROM finance.card_refunds r
                 WHERE r.provider_ref IS NOT NULL AND r.status = 'succeeded'
                   AND r.settled_at >= p_window_start AND r.settled_at < p_window_end
                UNION ALL
                SELECT c.funds_withdrawn_at, c.provider_ref, pg_catalog.jsonb_build_object(
                           'table', 'chargebacks', 'id', c.id, 'ref', c.provider_ref,
                           'amount_minor', -c.amount_cents, 'currency', c.currency,
                           'at', c.funds_withdrawn_at)
                  FROM finance.chargebacks c
                 WHERE c.provider_ref IS NOT NULL
                   AND c.funds_withdrawn_at >= p_window_start AND c.funds_withdrawn_at < p_window_end
                UNION ALL
                SELECT po.initiated_at, po.provider_ref, pg_catalog.jsonb_build_object(
                           'table', 'payouts', 'id', po.id, 'ref', po.provider_ref,
                           'amount_minor', -po.amount_cents, 'currency', po.currency,
                           'at', po.initiated_at)
                  FROM finance.payouts po
                 WHERE po.provider = 'stripe' AND po.provider_ref IS NOT NULL
                   AND po.status NOT IN ('failed', 'cancelled')
                   AND po.initiated_at >= p_window_start AND po.initiated_at < p_window_end
              ) f
        ), '[]'::jsonb),
        'expected', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e) ORDER BY e.currency)
              FROM finance.v_stripe_expected_balance e
        ), '[]'::jsonb),
        -- What the ledger says sits in a connected account: every transfer to it that its bank has not
        -- been paid (no bank payout yet, or one that failed or was canceled), less what was reversed.
        -- Bounded to the 50 accounts most recently paid that have one.
        'connected', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'account', a.account, 'currency', a.currency,
                       'expected_minor', a.expected_minor, 'payouts', a.payouts) ORDER BY a.account, a.currency)
              FROM (
                SELECT po.destination_account AS account, po.currency::text AS currency,
                       SUM(po.amount_cents - po.reversed_cents)::bigint AS expected_minor,
                       pg_catalog.count(*)::integer AS payouts
                  FROM finance.payouts po
                 WHERE po.destination_account IS NOT NULL AND po.status = 'paid'
                   AND po.bank_status IS DISTINCT FROM 'paid'
                   AND po.destination_account IN (
                        SELECT q.destination_account
                          FROM finance.payouts q
                         WHERE q.destination_account IS NOT NULL AND q.status = 'paid'
                           AND q.bank_status IS DISTINCT FROM 'paid'
                         GROUP BY q.destination_account
                         ORDER BY pg_catalog.max(q.settled_at) DESC NULLS LAST
                         LIMIT 50)
                 GROUP BY 1, 2
              ) a
        ), '[]'::jsonb)
    );
END;
$$;

-- Record one run, all of it or none: the run, its snapshots, its items, and one ops.log_entries row per
-- balance currency whose identity does not hold (scope finance.stripe_reconciliation, level error,
-- routed by MR4's finance.* rule, #507), plus one metric row per run as its heartbeat. The same
-- (livemode, window_start) records once: a retried or concurrent run gets the first back with
-- `replayed` and writes nothing. A new window must start where the mode's last one ended (`window_gap`
-- otherwise), so no activity is counted twice or skipped. A connected account's mismatch that is
-- already open with the same figures is not itemised again. Moves no money. Service role only.
CREATE OR REPLACE FUNCTION finance.record_stripe_reconciliation(p_run jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_livemode boolean := (p_run ->> 'livemode')::boolean;
    v_start timestamptz := (p_run ->> 'window_start')::timestamptz;
    v_end timestamptz := (p_run ->> 'window_end')::timestamptz;
    v_identities jsonb := COALESCE(p_run -> 'identities', '[]'::jsonb);
    v_last timestamptz;
    v_run uuid;
    v_existing finance.stripe_reconciliation_runs;
    v_items integer;
    v_gaps integer;
    v_status text;
    v_lines jsonb;
BEGIN
    IF v_livemode IS NULL OR v_start IS NULL OR v_end IS NULL OR v_end <= v_start THEN
        RAISE EXCEPTION 'stripe reconciliation: livemode and a window that ends after it starts are required'
            USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_typeof(v_identities) <> 'array'
       OR pg_catalog.jsonb_typeof(COALESCE(p_run -> 'items', '[]'::jsonb)) <> 'array'
       OR pg_catalog.jsonb_typeof(COALESCE(p_run -> 'snapshots', '[]'::jsonb)) <> 'array'
       OR pg_catalog.jsonb_typeof(COALESCE(p_run -> 'positions', '{}'::jsonb)) <> 'object' THEN
        RAISE EXCEPTION 'stripe reconciliation: identities, items and snapshots are arrays, positions an object'
            USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_existing FROM finance.stripe_reconciliation_runs
     WHERE livemode = v_livemode AND window_start = v_start;
    IF FOUND THEN
        RETURN pg_catalog.jsonb_build_object('run_id', v_existing.id, 'replayed', true,
            'status', v_existing.status, 'item_count', v_existing.item_count, 'gap_count', v_existing.gap_count);
    END IF;

    -- Chain the windows: one transaction lock per mode, then the start must be the last end.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('finance.stripe_reconciliation:' || v_livemode::text));
    SELECT pg_catalog.max(window_end) INTO v_last FROM finance.stripe_reconciliation_runs WHERE livemode = v_livemode;
    IF v_last IS NOT NULL AND v_start <> v_last THEN
        SELECT * INTO v_existing FROM finance.stripe_reconciliation_runs
         WHERE livemode = v_livemode AND window_start = v_start;
        IF FOUND THEN
            RETURN pg_catalog.jsonb_build_object('run_id', v_existing.id, 'replayed', true,
                'status', v_existing.status, 'item_count', v_existing.item_count, 'gap_count', v_existing.gap_count);
        END IF;
        RAISE EXCEPTION 'window_gap: a % run must start at %', CASE WHEN v_livemode THEN 'live' ELSE 'test' END, v_last
            USING ERRCODE = 'P0001', DETAIL = v_last::text;
    END IF;

    SELECT pg_catalog.count(*)::integer INTO v_gaps
      FROM pg_catalog.jsonb_array_elements(v_identities) i
     WHERE NOT COALESCE((i ->> 'balanced')::boolean, false);

    -- The lines to write: one per (kind, Stripe object, ledger row, balance transaction), less a
    -- connected account's mismatch already open with the same figures.
    SELECT COALESCE(pg_catalog.jsonb_agg(d.i), '[]'::jsonb) INTO v_lines
      FROM (
        SELECT DISTINCT ON (i ->> 'kind', i ->> 'stripe_object_id', i ->> 'ledger_id', i ->> 'balance_transaction_id') i
          FROM pg_catalog.jsonb_array_elements(COALESCE(p_run -> 'items', '[]'::jsonb)) i
         WHERE NOT (i ->> 'detail' = 'connected_account' AND EXISTS (
                SELECT 1 FROM finance.stripe_reconciliation_items o
                 WHERE o.resolved_at IS NULL AND o.detail = 'connected_account'
                   AND o.stripe_object_id = i ->> 'stripe_object_id'
                   AND o.stripe_currency IS NOT DISTINCT FROM pg_catalog.upper(i ->> 'stripe_currency')
                   AND o.stripe_amount_minor IS NOT DISTINCT FROM (i ->> 'stripe_amount_minor')::bigint
                   AND o.ledger_amount_minor IS NOT DISTINCT FROM (i ->> 'ledger_amount_minor')::bigint))
         ORDER BY i ->> 'kind', i ->> 'stripe_object_id', i ->> 'ledger_id', i ->> 'balance_transaction_id'
      ) d;
    v_items := pg_catalog.jsonb_array_length(v_lines);
    v_status := CASE WHEN v_gaps > 0 THEN 'gaps' WHEN v_items > 0 THEN 'items' ELSE 'clean' END;

    INSERT INTO finance.stripe_reconciliation_runs (
        livemode, window_start, window_end, status, activity_count, matched_count, item_count, gap_count,
        identities, positions)
    VALUES (v_livemode, v_start, v_end, v_status, COALESCE((p_run ->> 'activity_count')::integer, 0),
            COALESCE((p_run ->> 'matched_count')::integer, 0), v_items, v_gaps, v_identities,
            COALESCE(p_run -> 'positions', '{}'::jsonb))
    RETURNING id INTO v_run;

    INSERT INTO finance.stripe_balance_snapshots (
        run_id, as_of, livemode, account, currency, available_minor, pending_minor, in_transit_minor, tail_net_minor)
    SELECT v_run, (s ->> 'as_of')::timestamptz, v_livemode, NULLIF(s ->> 'account', ''),
           pg_catalog.upper(s ->> 'currency'), (s ->> 'available_minor')::bigint, (s ->> 'pending_minor')::bigint,
           COALESCE((s ->> 'in_transit_minor')::bigint, 0), COALESCE((s ->> 'tail_net_minor')::bigint, 0)
      FROM pg_catalog.jsonb_array_elements(COALESCE(p_run -> 'snapshots', '[]'::jsonb)) s;

    INSERT INTO finance.stripe_reconciliation_items (
        run_id, kind, detail, stripe_object_id, balance_transaction_id, stripe_type, ledger_table, ledger_id,
        stripe_amount_minor, stripe_currency, ledger_amount_minor, ledger_currency, exchange_rate)
    SELECT v_run, i ->> 'kind', i ->> 'detail', i ->> 'stripe_object_id', i ->> 'balance_transaction_id',
           i ->> 'stripe_type', i ->> 'ledger_table', (i ->> 'ledger_id')::uuid,
           (i ->> 'stripe_amount_minor')::bigint, pg_catalog.upper(i ->> 'stripe_currency'),
           (i ->> 'ledger_amount_minor')::bigint, pg_catalog.upper(i ->> 'ledger_currency'),
           (i ->> 'exchange_rate')::numeric
      FROM pg_catalog.jsonb_array_elements(v_lines) i;

    INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
    SELECT 'stripe-reconcile:' || v_run::text, 'error',
           pg_catalog.format('%s Stripe balance does not reconcile (%s mode, %s to %s): completeness gap %s, expected gap %s',
               i ->> 'currency', CASE WHEN v_livemode THEN 'live' ELSE 'test' END, v_start, v_end,
               COALESCE(i ->> 'completeness_gap_minor', '0'), COALESCE(i ->> 'expected_gap_minor', '0')),
           pg_catalog.now(), 'server', 'finance.stripe_reconciliation',
           i || pg_catalog.jsonb_build_object('run_id', v_run, 'livemode', v_livemode,
                    'window_start', v_start, 'window_end', v_end)
      FROM pg_catalog.jsonb_array_elements(v_identities) i
     WHERE NOT COALESCE((i ->> 'balanced')::boolean, false);

    INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
    VALUES ('stripe-reconcile:' || v_run::text, 'metric',
            pg_catalog.format('Stripe reconciliation %s (%s mode): %s currencies out, %s items',
                v_status, CASE WHEN v_livemode THEN 'live' ELSE 'test' END, v_gaps, v_items),
            pg_catalog.now(), 'server', 'finance.stripe_reconciliation',
            pg_catalog.jsonb_build_object('run_id', v_run, 'livemode', v_livemode, 'window_start', v_start,
                'window_end', v_end, 'status', v_status, 'gap_count', v_gaps, 'item_count', v_items,
                'activity_count', COALESCE((p_run ->> 'activity_count')::integer, 0)));

    IF v_gaps > 0 THEN
        RAISE WARNING 'finance.record_stripe_reconciliation: % currency(ies) do not reconcile (run %)', v_gaps, v_run;
    END IF;
    RETURN pg_catalog.jsonb_build_object('run_id', v_run, 'replayed', false, 'status', v_status,
        'item_count', v_items, 'gap_count', v_gaps);
END;
$$;

-- One item as the operator reads it.
CREATE OR REPLACE FUNCTION finance.fn_stripe_reconciliation_item_json(i finance.stripe_reconciliation_items)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT pg_catalog.jsonb_build_object(
        'id', i.id, 'run_id', i.run_id, 'kind', i.kind, 'detail', i.detail,
        'stripe_object_id', i.stripe_object_id, 'balance_transaction_id', i.balance_transaction_id,
        'stripe_type', i.stripe_type, 'ledger_table', i.ledger_table, 'ledger_id', i.ledger_id,
        'stripe_amount_minor', i.stripe_amount_minor, 'stripe_currency', i.stripe_currency,
        'ledger_amount_minor', i.ledger_amount_minor, 'ledger_currency', i.ledger_currency,
        'exchange_rate', i.exchange_rate, 'note', i.note, 'resolved_at', i.resolved_at,
        'resolved_by', i.resolved_by, 'created_at', i.created_at);
$$;

-- Resolve an item with a note (operator door). Writes the note, who and when, and nothing else: no
-- money moves and no ledger row changes; correcting the books, if they need it, is a separate act
-- through the doors that move money. Refuses anyone but a platform operator (42501), an unknown item
-- (P0002), a note that is empty or over 1 000 characters (22023) and an item already resolved
-- (`already_resolved`, P0001).
CREATE OR REPLACE FUNCTION finance.resolve_stripe_reconciliation_item(p_item_id uuid, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_note text := pg_catalog.btrim(COALESCE(p_note, ''));
    v_item finance.stripe_reconciliation_items;
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION 'auth: only a platform operator can resolve a reconciliation item' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.char_length(v_note) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'note_required: say how this line was resolved, in under 1000 characters' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_item FROM finance.stripe_reconciliation_items WHERE id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'not_found: no reconciliation item %', p_item_id USING ERRCODE = 'P0002';
    END IF;
    IF v_item.resolved_at IS NOT NULL THEN
        RAISE EXCEPTION 'already_resolved: this item was resolved at %', v_item.resolved_at USING ERRCODE = 'P0001';
    END IF;
    UPDATE finance.stripe_reconciliation_items
       SET note = v_note, resolved_at = pg_catalog.now(), resolved_by = auth.uid()
     WHERE id = p_item_id
    RETURNING * INTO v_item;
    RETURN finance.fn_stripe_reconciliation_item_json(v_item);
END;
$$;

-- The operator read behind /admin/ledger's Stripe section: the latest run per mode with its identities,
-- the last 30 runs, the latest run's snapshots, and every open item, newest first (`p_limit`, at most
-- 500), with how many are open and resolved. security.is_admin() only (42501 otherwise). Reads only.
CREATE OR REPLACE FUNCTION finance.read_stripe_reconciliation(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_latest finance.stripe_reconciliation_runs;
BEGIN
    IF auth.uid() IS NULL OR NOT security.is_admin() THEN
        RAISE EXCEPTION 'auth: only a platform operator can read the Stripe reconciliation' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_latest FROM finance.stripe_reconciliation_runs ORDER BY created_at DESC, window_end DESC LIMIT 1;
    RETURN pg_catalog.jsonb_build_object(
        'as_of', pg_catalog.now(),
        'latest', CASE WHEN v_latest.id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
            'id', v_latest.id, 'livemode', v_latest.livemode, 'window_start', v_latest.window_start,
            'window_end', v_latest.window_end, 'status', v_latest.status,
            'activity_count', v_latest.activity_count, 'matched_count', v_latest.matched_count,
            'item_count', v_latest.item_count, 'gap_count', v_latest.gap_count,
            'identities', v_latest.identities, 'created_at', v_latest.created_at) END,
        'runs', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', r.id, 'livemode', r.livemode, 'window_start', r.window_start,
                       'window_end', r.window_end, 'status', r.status, 'activity_count', r.activity_count,
                       'matched_count', r.matched_count, 'item_count', r.item_count, 'gap_count', r.gap_count,
                       'created_at', r.created_at) ORDER BY r.created_at DESC)
              FROM (SELECT * FROM finance.stripe_reconciliation_runs ORDER BY created_at DESC LIMIT 30) r
        ), '[]'::jsonb),
        'snapshots', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'account', s.account, 'currency', s.currency, 'as_of', s.as_of,
                       'available_minor', s.available_minor, 'pending_minor', s.pending_minor,
                       'in_transit_minor', s.in_transit_minor, 'tail_net_minor', s.tail_net_minor)
                       ORDER BY s.account NULLS FIRST, s.currency)
              FROM finance.stripe_balance_snapshots s
             WHERE s.run_id = v_latest.id
        ), '[]'::jsonb),
        'items', COALESCE((
            SELECT pg_catalog.jsonb_agg(finance.fn_stripe_reconciliation_item_json(i) ORDER BY i.created_at DESC, i.id)
              FROM (SELECT * FROM finance.stripe_reconciliation_items
                     WHERE resolved_at IS NULL
                     ORDER BY created_at DESC, id
                     LIMIT GREATEST(LEAST(COALESCE(p_limit, 200), 500), 1)) i
        ), '[]'::jsonb),
        'open_count', (SELECT pg_catalog.count(*) FROM finance.stripe_reconciliation_items WHERE resolved_at IS NULL),
        'resolved_count', (SELECT pg_catalog.count(*) FROM finance.stripe_reconciliation_items WHERE resolved_at IS NOT NULL)
    );
END;
$$;
-- Runs and snapshots are facts of what was seen: never rewritten or deleted. An item is never deleted,
-- and changes once, by its resolution (note, who, when), and in nothing else. 55000 otherwise.
CREATE OR REPLACE FUNCTION finance.fn_stripe_reconciliation_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP IN ('DELETE', 'TRUNCATE') OR TG_TABLE_NAME <> 'stripe_reconciliation_items' THEN
        RAISE EXCEPTION '% rows are never rewritten or deleted', TG_TABLE_NAME USING ERRCODE = '55000';
    END IF;
    IF OLD.resolved_at IS NOT NULL OR NEW.resolved_at IS NULL
       OR (pg_catalog.to_jsonb(NEW) - ARRAY['note', 'resolved_at', 'resolved_by'])
          IS DISTINCT FROM (pg_catalog.to_jsonb(OLD) - ARRAY['note', 'resolved_at', 'resolved_by']) THEN
        RAISE EXCEPTION 'a reconciliation item changes only once, by its resolution' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion


-- #region 10. Plans bought through Stripe Billing (SBP S4; Decision #252 (f), #618)
-- A plan is the platform's own revenue: a Billing Checkout charges the buyer's card on the platform
-- account, recurring, and no wallet moves (the wallet holds client money bound for escrow). The user door
-- authorises the purchase and answers what Checkout needs; Stripe then makes the subscription, and the one
-- processor door below records it from the subscription the server re-read, never from the browser.

-- Who a plan is bought or managed for, and whether the caller may bill them (SBP S4): the one authorisation
-- finance.begin_plan_checkout and finance.plan_billing_customer share. Answers the subscription subject, its
-- plan audience, the processor_customers owner its Stripe Customer is paired under, and its name.
--   personal    the caller in person (a `user` subscription; their personal Customer)
--   team        the owner, or a member holding `manage_billing`
--   business    a member holding `manage_billing` (the owner, or the admin they granted it, #238);
--               an archived business buys nothing (Decision #248 (k))
--   enterprise  the enterprise's owner
-- 42501 when signed out or not allowed; 22023 for a subject that is not one. Internal.
CREATE OR REPLACE FUNCTION finance.fn_plan_billing_subject(p_subject_type text, p_subject_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_subject_type text;
    v_subject_id uuid;
    v_audience text;
    v_owner_type text;
    v_name text;
    v_can_bill boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to manage a plan' USING ERRCODE = '42501';
    END IF;
    IF p_subject_type = 'personal' THEN
        v_subject_type := 'user';
        v_subject_id := v_uid;
        v_audience := 'individual';
        v_owner_type := finance.fn_person_wallet_type(v_uid);
        SELECT COALESCE(NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', u.first_name, u.last_name)), ''), u.username)
          INTO v_name FROM org.users_public u WHERE u.user_id = v_uid;
    ELSIF p_subject_type IN ('team', 'business', 'enterprise') AND p_subject_id IS NOT NULL THEN
        v_subject_type := p_subject_type;
        v_subject_id := p_subject_id;
        v_audience := p_subject_type;
        v_owner_type := p_subject_type;
        v_can_bill := CASE p_subject_type
            WHEN 'team' THEN
                EXISTS (SELECT 1 FROM org.teams t WHERE t.id = p_subject_id AND t.owner_user_id = v_uid)
                OR org.fn_member_can('team', p_subject_id, 'manage_billing'::org.workspace_capability)
            WHEN 'business' THEN
                org.fn_member_can('business', p_subject_id, 'manage_billing'::org.workspace_capability)
            ELSE
                EXISTS (SELECT 1 FROM org.enterprises e WHERE e.id = p_subject_id AND e.owner_user_id = v_uid)
        END;
        IF NOT COALESCE(v_can_bill, false) THEN
            RAISE EXCEPTION 'auth: only a member who manages billing can buy a plan for it' USING ERRCODE = '42501';
        END IF;
        -- An archived business buys nothing (Decision #248 (k)). The plain read of
        -- org.fn_assert_business_not_archived, without its FOR SHARE: PostgREST runs these STABLE doors in a
        -- read-only transaction, which refuses a row lock (25006).
        IF p_subject_type = 'business'
           AND (SELECT b.status FROM org.business_profiles b WHERE b.id = p_subject_id) = 'archived' THEN
            RAISE EXCEPTION USING ERRCODE = '55000',
                MESSAGE = 'business_not_active: this business is archived — restore it first',
                DETAIL = pg_catalog.jsonb_build_object('business_id', p_subject_id, 'status', 'archived')::text;
        END IF;
        v_name := CASE p_subject_type
            WHEN 'team' THEN (SELECT t.name FROM org.teams t WHERE t.id = p_subject_id)
            WHEN 'business' THEN (SELECT b.name FROM org.business_profiles b WHERE b.id = p_subject_id)
            ELSE (SELECT e.legal_name FROM org.enterprises e WHERE e.id = p_subject_id)
        END;
    ELSE
        RAISE EXCEPTION 'subject: choose who the plan is for' USING ERRCODE = '22023';
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'subject_type', v_subject_type, 'subject_id', v_subject_id, 'audience', v_audience,
        'owner_type', v_owner_type, 'name', v_name);
END;
$$;

-- Start buying a plan: authorise the caller to bill the subject, check the plan can be bought for it, and
-- answer what the server needs to open a Checkout — the Stripe Prices, the seats to bill past the ones the
-- plan includes, the Customer already paired with the subject's billing owner (if any), and whether tax is
-- collected (#618 (1): only while `tax_collection_enabled` is on). Records nothing. Who may buy for whom is
-- finance.fn_plan_billing_subject.
-- Refusals: 42501 not signed in, or cannot bill this subject; 22023 a plan this subject cannot buy (not
-- public, free, custom-priced, another audience, or not offered for the cycle); 55000 with DETAIL
-- `already_on_plan`, `change_in_portal` (a plan Stripe already bills changes through the customer
-- portal, where a downgrade waits for the period end) or `not_on_sale` (its Stripe Price is not set up).
CREATE OR REPLACE FUNCTION finance.begin_plan_checkout(
    p_plan_code text, p_cycle text, p_subject_type text, p_subject_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_subject_type text;
    v_subject_id uuid;
    v_audience text;
    v_owner_type text;
    v_plan finance.plans;
    v_price finance.plan_prices;
    v_live finance.subscriptions;
    v_customer text;
    v_seat_key finance.entitlement_key;
    v_used integer := 0;
    v_extra integer := 0;
    v_name text;
    v_email text;
    v_who jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to buy a plan' USING ERRCODE = '42501';
    END IF;
    IF p_cycle IS NULL OR p_cycle NOT IN ('monthly', 'annual') THEN
        RAISE EXCEPTION 'cycle: expected monthly or annual' USING ERRCODE = '22023';
    END IF;

    v_who := finance.fn_plan_billing_subject(p_subject_type, p_subject_id);
    v_subject_type := v_who ->> 'subject_type';
    v_subject_id := (v_who ->> 'subject_id')::uuid;
    v_audience := v_who ->> 'audience';
    v_owner_type := v_who ->> 'owner_type';
    v_name := v_who ->> 'name';
    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_uid;

    SELECT * INTO v_plan FROM finance.plans p WHERE p.code = p_plan_code AND p.is_public;
    IF NOT FOUND OR v_plan.audience::text <> v_audience OR v_plan.tier = 'free' OR v_plan.is_custom_priced THEN
        RAISE EXCEPTION 'plan: % is not a plan this account can buy', COALESCE(p_plan_code, 'nothing')
            USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_price FROM finance.plan_prices pp
     WHERE pp.plan_id = v_plan.id AND pp.billing_interval::text = p_cycle AND pp.is_active;
    IF NOT FOUND OR v_price.price_cents IS NULL THEN
        RAISE EXCEPTION 'cycle: % is not offered %', v_plan.label, p_cycle USING ERRCODE = '22023';
    END IF;

    SELECT c.customer_ref INTO v_customer FROM finance.processor_customers c
     WHERE c.provider = 'stripe' AND c.owner_type = v_owner_type AND c.owner_id = v_subject_id;

    -- A plan Stripe already bills (a live subscription with a Customer paired) changes in the portal; a
    -- held plan nothing bills (a comp, or a seeded row) is replaced when Stripe confirms the purchase.
    SELECT * INTO v_live FROM finance.subscriptions s
     WHERE s.subject_type = v_subject_type AND s.subject_id = v_subject_id
       AND s.state IN ('trialing', 'active', 'past_due', 'paused')
     ORDER BY s.started_at DESC
     LIMIT 1;
    IF FOUND THEN
        IF v_live.plan_id = v_plan.id AND v_live.billing_interval::text = p_cycle THEN
            RAISE EXCEPTION 'plan: this account is already on %', v_plan.label
                USING ERRCODE = '55000', DETAIL = 'already_on_plan';
        END IF;
        IF v_customer IS NOT NULL AND v_live.provider_ref LIKE 'sub\_%' THEN
            RAISE EXCEPTION 'plan: change this plan from billing settings'
                USING ERRCODE = '55000', DETAIL = 'change_in_portal';
        END IF;
    END IF;

    IF v_price.provider_price_ref IS NULL THEN
        RAISE EXCEPTION 'plan: % is not on sale yet', v_plan.label USING ERRCODE = '55000', DETAIL = 'not_on_sale';
    END IF;
    v_seat_key := CASE v_audience
        WHEN 'team' THEN 'team_seats'
        WHEN 'business' THEN 'business_managers'
        WHEN 'enterprise' THEN 'enterprise_seats'
    END;
    IF v_plan.included_seats IS NOT NULL AND v_plan.per_seat_cents IS NOT NULL AND v_seat_key IS NOT NULL THEN
        v_used := finance.fn_footprint_usage(v_subject_type, v_subject_id, v_seat_key);
        v_extra := GREATEST(v_used - v_plan.included_seats, 0);
        IF v_extra > 0 AND v_price.seat_price_ref IS NULL THEN
            RAISE EXCEPTION 'plan: % is not on sale yet', v_plan.label USING ERRCODE = '55000', DETAIL = 'not_on_sale';
        END IF;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'subject_type', v_subject_type,
        'subject_id', v_subject_id,
        'owner_type', v_owner_type,
        'plan_id', v_plan.id,
        'plan_code', v_plan.code,
        'plan_label', v_plan.label,
        'cycle', p_cycle,
        'price_ref', v_price.provider_price_ref,
        'seat_price_ref', v_price.seat_price_ref,
        'seats_used', v_used,
        'included_seats', v_plan.included_seats,
        'extra_seats', v_extra,
        'customer_ref', v_customer,
        'customer_name', v_name,
        'customer_email', v_email,
        'automatic_tax', COALESCE((SELECT pp.value FROM security.platform_params pp
                                    WHERE pp.key = 'tax_collection_enabled') = 'true'::jsonb, false)
    );
END;
$$;

-- The Stripe Customer a plan's subject is billed through, for the customer portal (cancel, change plan,
-- change card): the caller must be one who may bill the subject (finance.fn_plan_billing_subject). 55000
-- `no_billing_customer` when nothing has been bought for it yet. Records nothing.
CREATE OR REPLACE FUNCTION finance.plan_billing_customer(p_subject_type text, p_subject_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_who jsonb := finance.fn_plan_billing_subject(p_subject_type, p_subject_id);
    v_ref text;
BEGIN
    SELECT c.customer_ref INTO v_ref FROM finance.processor_customers c
     WHERE c.provider = 'stripe' AND c.owner_type = v_who ->> 'owner_type'
       AND c.owner_id = (v_who ->> 'subject_id')::uuid;
    IF v_ref IS NULL THEN
        RAISE EXCEPTION 'plan: nothing has been bought for this account yet'
            USING ERRCODE = '55000', DETAIL = 'no_billing_customer';
    END IF;
    RETURN v_ref;
END;
$$;

-- Pair a Stripe Customer the server just made with a billing owner (processor door): one Customer per owner
-- per provider (finance.processor_customers). A pairing that already exists wins, and is returned, so two
-- concurrent checkouts end on one Customer. Service role only.
CREATE OR REPLACE FUNCTION finance.record_billing_customer(p_owner_type text, p_owner_id uuid, p_customer_ref text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ref text;
BEGIN
    IF p_customer_ref IS NULL OR p_customer_ref !~ '^cus_[A-Za-z0-9]{1,250}$' THEN
        RAISE EXCEPTION 'customer: expected a Stripe customer id' USING ERRCODE = '22023';
    END IF;
    IF p_owner_type IS NULL OR p_owner_type NOT IN ('user', 'freelancer', 'business', 'team', 'enterprise') OR p_owner_id IS NULL THEN
        RAISE EXCEPTION 'owner: expected a billing owner' USING ERRCODE = '22023';
    END IF;
    INSERT INTO finance.processor_customers (owner_type, owner_id, provider, customer_ref)
    VALUES (p_owner_type, p_owner_id, 'stripe', p_customer_ref)
    ON CONFLICT (provider, owner_type, owner_id) DO NOTHING;
    SELECT c.customer_ref INTO v_ref FROM finance.processor_customers c
     WHERE c.provider = 'stripe' AND c.owner_type = p_owner_type AND c.owner_id = p_owner_id;
    RETURN v_ref;
END;
$$;

-- Record what a plan event did (processor door; the webhook's `checkout.session.completed`,
-- `customer.subscription.*` and `invoice.paid` / `invoice.payment_failed`), idempotent on the Stripe event
-- id. `p_subscription` is the subscription as the server re-read it from Stripe (stripe-webhook.ts,
-- subscription-events.ts): its id, Customer, status, `cancel_at_period_end`, ended/canceled times, the
-- subject its metadata names, and its items (Price, quantity, period). `p_invoice` is the re-read invoice
-- for an invoice event. In one transaction:
--   * the subject must be the one the subscription's Customer is paired with, and a Price on it must be a
--     plan's for that subject's audience (else `unmatched`, acknowledged, nothing written);
--   * the subscription row is upserted by its Stripe id: plan, state (Stripe's status read as
--     finance.subscription_state; `incomplete` records nothing yet), interval, period, cancel-at-period-end,
--     and `seats` = the billed seat Price's quantity. A new live subscription retires the subject's other
--     live row (a comp or seeded plan; an older Stripe one is logged for a human to cancel at Stripe);
--   * one finance.subscription_events row says what changed (started, upgraded, downgraded, paused,
--     resumed, cancelled, expired; renewed for a cycle's paid invoice; payment_failed), and
--     analytics.fn_emit records subscription.started / changed / cancelled;
--   * a paid invoice is recorded once (finance.subscription_invoices) and posted to the shadow journal:
--     debit `stripe_platform_cash`, credit `subscription_revenue` (#618 (2)), the gross amount (Stripe's fee
--     is read from the balance activity, Decision #607 flag (c)).
-- Service role only.
CREATE OR REPLACE FUNCTION finance.apply_subscription_event(
    p_event_id text,
    p_event_type text,
    p_subscription jsonb,
    p_invoice jsonb,
    p_livemode boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_sub_ref text := p_subscription ->> 'id';
    v_subject_type text := p_subscription ->> 'subject_type';
    v_subject_text text := p_subscription ->> 'subject_id';
    v_subject_id uuid;
    v_customer text := p_subscription ->> 'customer';
    v_status text := p_subscription ->> 'status';
    v_state finance.subscription_state;
    v_item jsonb;
    v_hit record;
    v_plan_id uuid;
    v_interval text;
    v_price_cents bigint;
    v_seats integer := 0;
    v_period_start timestamptz;
    v_period_end timestamptz;
    v_ended_at timestamptz;
    v_row finance.subscriptions;
    v_prev finance.subscriptions;
    v_found boolean;
    v_old_state finance.subscription_state;
    v_from_plan uuid;
    v_event text;
    v_emit text;
    v_invoice_id uuid;
    v_amount bigint;
    v_currency text;
BEGIN
    IF NOT finance.fn_claim_stripe_event(p_event_id, p_event_type) THEN
        RETURN finance.fn_stripe_event_replay(p_event_id);
    END IF;
    IF v_sub_ref IS NULL OR v_sub_ref !~ '^sub_[A-Za-z0-9_]{1,250}$' THEN
        RAISE EXCEPTION 'subscription: expected a Stripe subscription id' USING ERRCODE = '22023';
    END IF;

    IF v_subject_type IS NULL OR v_subject_type NOT IN ('user', 'team', 'business', 'enterprise')
       OR v_subject_text IS NULL
       OR v_subject_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the subscription names no subject Projective sold a plan to'));
    END IF;
    v_subject_id := v_subject_text::uuid;
    IF NOT EXISTS (
        SELECT 1 FROM finance.processor_customers c
         WHERE c.provider = 'stripe' AND c.customer_ref = v_customer AND c.owner_id = v_subject_id
           AND CASE WHEN v_subject_type = 'user' THEN c.owner_type IN ('user', 'freelancer')
                    ELSE c.owner_type = v_subject_type END
    ) THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the subscription''s Customer is not its subject''s'));
    END IF;

    -- The plan and the billed seats, from the Prices on the subscription.
    FOR v_item IN SELECT * FROM pg_catalog.jsonb_array_elements(COALESCE(p_subscription -> 'items', '[]'::jsonb)) LOOP
        SELECT pp.plan_id, pp.billing_interval::text AS billing_interval, pp.price_cents INTO v_hit
          FROM finance.plan_prices pp
          JOIN finance.plans p ON p.id = pp.plan_id
         WHERE pp.provider_price_ref = v_item ->> 'price'
           AND p.audience::text = CASE WHEN v_subject_type = 'user' THEN 'individual' ELSE v_subject_type END
         ORDER BY pp.is_active DESC
         LIMIT 1;
        IF FOUND THEN
            v_plan_id := v_hit.plan_id;
            v_interval := v_hit.billing_interval;
            v_price_cents := v_hit.price_cents;
            v_period_start := pg_catalog.to_timestamp((v_item ->> 'current_period_start')::double precision);
            v_period_end := pg_catalog.to_timestamp((v_item ->> 'current_period_end')::double precision);
        ELSIF EXISTS (SELECT 1 FROM finance.plan_prices pp WHERE pp.seat_price_ref = v_item ->> 'price') THEN
            v_seats := v_seats + GREATEST(COALESCE((v_item ->> 'quantity')::integer, 0), 0);
        END IF;
    END LOOP;
    IF v_plan_id IS NULL THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'no Price on the subscription is a plan this subject can hold'));
    END IF;

    v_state := CASE v_status
        WHEN 'trialing' THEN 'trialing'
        WHEN 'active' THEN 'active'
        WHEN 'past_due' THEN 'past_due'
        WHEN 'unpaid' THEN 'past_due'
        WHEN 'paused' THEN 'paused'
        WHEN 'canceled' THEN 'cancelled'
        WHEN 'incomplete_expired' THEN 'expired'
    END::finance.subscription_state;
    v_ended_at := COALESCE(
        pg_catalog.to_timestamp((p_subscription ->> 'ended_at')::double precision),
        pg_catalog.to_timestamp((p_subscription ->> 'canceled_at')::double precision));

    SELECT * INTO v_row FROM finance.subscriptions s
     WHERE s.provider = 'stripe' AND s.provider_ref = v_sub_ref
       FOR UPDATE;
    v_found := FOUND;

    IF v_state IS NULL AND NOT v_found THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'ignored', 'detail', 'the subscription has not started: its first payment is incomplete'));
    END IF;
    v_state := COALESCE(v_state, v_row.state);

    IF NOT v_found THEN
        IF v_state IN ('trialing', 'active', 'past_due', 'paused') THEN
            FOR v_prev IN
                SELECT * FROM finance.subscriptions s
                 WHERE s.subject_type = v_subject_type AND s.subject_id = v_subject_id
                   AND s.state IN ('trialing', 'active', 'past_due', 'paused')
                   FOR UPDATE
            LOOP
                v_from_plan := v_prev.plan_id;
                UPDATE finance.subscriptions
                   SET state = 'cancelled', ends_at = pg_catalog.now(), cancel_at_period_end = false
                 WHERE id = v_prev.id;
                IF v_prev.provider_ref LIKE 'sub\_%' AND EXISTS (
                    SELECT 1 FROM finance.processor_customers c
                     WHERE c.provider = 'stripe' AND c.owner_id = v_subject_id
                ) THEN
                    INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
                    VALUES ('stripe:' || p_event_id, 'error',
                        pg_catalog.format('Subscription %s replaced %s for one subject; cancel the older one at Stripe',
                            v_sub_ref, v_prev.provider_ref),
                        pg_catalog.now(), 'server', 'finance.apply_subscription_event',
                        pg_catalog.jsonb_build_object('event_id', p_event_id, 'subscription_id', v_prev.id,
                            'provider_ref', v_prev.provider_ref, 'replaced_by', v_sub_ref));
                END IF;
            END LOOP;
        END IF;
        INSERT INTO finance.subscriptions (
            subject_type, subject_id, plan_id, state, billing_interval, current_period_start, current_period_end,
            cancel_at_period_end, trial_ends_at, seats, price_cents, currency, provider, provider_ref, started_at, ends_at
        )
        VALUES (
            v_subject_type, v_subject_id, v_plan_id, v_state, v_interval::finance.billing_interval,
            v_period_start, v_period_end, COALESCE((p_subscription ->> 'cancel_at_period_end')::boolean, false),
            pg_catalog.to_timestamp((p_subscription ->> 'trial_end')::double precision),
            NULLIF(v_seats, 0), v_price_cents, 'GBP', 'stripe', v_sub_ref, pg_catalog.now(),
            CASE WHEN v_state IN ('cancelled', 'expired') THEN COALESCE(v_ended_at, pg_catalog.now()) END
        )
        RETURNING * INTO v_row;
        v_event := 'started';
        v_emit := 'subscription.started';
    ELSE
        v_old_state := v_row.state;
        v_from_plan := v_row.plan_id;
        UPDATE finance.subscriptions
           SET plan_id = v_plan_id,
               state = v_state,
               billing_interval = v_interval::finance.billing_interval,
               current_period_start = COALESCE(v_period_start, current_period_start),
               current_period_end = COALESCE(v_period_end, current_period_end),
               cancel_at_period_end = COALESCE((p_subscription ->> 'cancel_at_period_end')::boolean, cancel_at_period_end),
               seats = NULLIF(v_seats, 0),
               price_cents = v_price_cents,
               ends_at = CASE WHEN v_state IN ('cancelled', 'expired')
                              THEN COALESCE(ends_at, v_ended_at, pg_catalog.now()) END
         WHERE id = v_row.id
        RETURNING * INTO v_row;
        v_event := CASE
            WHEN v_state = 'cancelled' AND v_old_state <> 'cancelled' THEN 'cancelled'
            WHEN v_state = 'expired' AND v_old_state <> 'expired' THEN 'expired'
            WHEN v_state = 'paused' AND v_old_state <> 'paused' THEN 'paused'
            WHEN v_old_state = 'paused' AND v_state IN ('active', 'trialing') THEN 'resumed'
            WHEN v_from_plan IS DISTINCT FROM v_plan_id THEN
                CASE WHEN COALESCE((SELECT p.price_cents FROM finance.plans p WHERE p.id = v_plan_id), 0)
                          >= COALESCE((SELECT p.price_cents FROM finance.plans p WHERE p.id = v_from_plan), 0)
                     THEN 'upgraded' ELSE 'downgraded' END
        END;
        v_emit := CASE
            WHEN v_event IN ('cancelled', 'expired') THEN 'subscription.cancelled'
            WHEN v_event IN ('upgraded', 'downgraded') THEN 'subscription.changed'
        END;
    END IF;

    IF v_event IS NOT NULL THEN
        INSERT INTO finance.subscription_events (
            subscription_id, subject_type, subject_id, event_type, from_plan_id, to_plan_id,
            amount_cents, currency, provider_ref, reason
        )
        VALUES (v_row.id, v_subject_type, v_subject_id, v_event,
                CASE WHEN v_event IN ('upgraded', 'downgraded', 'started') THEN v_from_plan END, v_plan_id,
                NULL, NULL, p_event_id, p_event_type);
    END IF;

    IF p_invoice IS NOT NULL AND p_event_type = 'invoice.paid'
       AND COALESCE((p_invoice ->> 'amount_paid')::bigint, 0) > 0 THEN
        v_amount := (p_invoice ->> 'amount_paid')::bigint;
        v_currency := pg_catalog.upper(pg_catalog.btrim(p_invoice ->> 'currency'));
        INSERT INTO finance.subscription_invoices (
            subscription_id, subject_type, subject_id, invoice_ref, payment_intent_ref, amount_minor, currency,
            billing_reason, livemode
        )
        VALUES (v_row.id, v_subject_type, v_subject_id, p_invoice ->> 'id', p_invoice ->> 'payment_intent',
                v_amount, v_currency, p_invoice ->> 'billing_reason', COALESCE(p_livemode, false))
        ON CONFLICT (invoice_ref) DO NOTHING
        RETURNING id INTO v_invoice_id;
        IF v_invoice_id IS NOT NULL THEN
            PERFORM finance.fn_journal_move('subscription_invoices', v_invoice_id, v_currency,
                'stripe_platform_cash', 'subscription_revenue', v_amount);
            IF p_invoice ->> 'billing_reason' = 'subscription_cycle' THEN
                INSERT INTO finance.subscription_events (
                    subscription_id, subject_type, subject_id, event_type, to_plan_id, amount_cents, currency,
                    provider_ref, reason
                )
                VALUES (v_row.id, v_subject_type, v_subject_id, 'renewed', v_plan_id, v_amount, v_currency,
                        p_event_id, p_invoice ->> 'id');
            END IF;
        END IF;
    ELSIF p_invoice IS NOT NULL AND p_event_type = 'invoice.payment_failed' THEN
        INSERT INTO finance.subscription_events (
            subscription_id, subject_type, subject_id, event_type, to_plan_id, amount_cents, currency,
            provider_ref, reason
        )
        VALUES (v_row.id, v_subject_type, v_subject_id, 'payment_failed', v_plan_id,
                NULLIF((p_invoice ->> 'amount_due')::bigint, 0),
                NULLIF(pg_catalog.upper(pg_catalog.btrim(p_invoice ->> 'currency')), ''),
                p_event_id, p_invoice ->> 'id');
    END IF;

    IF v_emit IS NOT NULL THEN
        PERFORM analytics.fn_emit(
            v_emit,
            (CASE WHEN v_subject_type = 'user' THEN 'user' ELSE v_subject_type END)::analytics.subject_kind,
            v_subject_id,
            pg_catalog.jsonb_build_object('plan_id', v_plan_id, 'from_plan_id', v_from_plan,
                'state', v_state, 'interval', v_interval, 'event', v_event)
        );
    END IF;

    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied', 'subscription_id', v_row.id, 'state', v_row.state, 'plan_id', v_plan_id,
        'event', v_event, 'invoice_id', v_invoice_id));
END;
$$;

-- Seat sync (SBP S4; Decision #618 (4), #252 flag (a)). A seat-priced plan bills each seat past its
-- `included_seats` as the quantity of its seat Price, and the count follows the subject: a team's seats
-- (org.fn_team_seats_used), a business's managers, an enterprise's members, all as
-- finance.fn_footprint_usage counts them. Nothing refuses a seat. The worklist below names each
-- subscription Stripe bills whose count to bill differs from the one recorded; the seat-sync job sets the
-- Stripe quantity (prorated) and records it here, and the next customer.subscription.updated confirms it.
-- Service role only.
CREATE OR REPLACE FUNCTION finance.claim_subscription_seat_syncs(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.jsonb_agg(w.item ORDER BY w.subscription_id), '[]'::jsonb)
      FROM (
        SELECT s.id AS subscription_id, pg_catalog.jsonb_build_object(
                   'subscription_id', s.id,
                   'provider_ref', s.provider_ref,
                   'subject_type', s.subject_type,
                   'subject_id', s.subject_id,
                   'plan_id', s.plan_id,
                   'billing_interval', s.billing_interval,
                   'billed', COALESCE(s.seats, 0),
                   'wanted', c.wanted,
                   'price_ref', pp.provider_price_ref,
                   'seat_price_ref', pp.seat_price_ref) AS item
          FROM finance.subscriptions s
          JOIN finance.plans p ON p.id = s.plan_id
          JOIN finance.plan_prices pp
            ON pp.plan_id = s.plan_id AND pp.billing_interval = s.billing_interval AND pp.is_active
          CROSS JOIN LATERAL (
            SELECT GREATEST(finance.fn_footprint_usage(s.subject_type, s.subject_id,
                       (CASE s.subject_type WHEN 'team' THEN 'team_seats'
                                            WHEN 'business' THEN 'business_managers'
                                            ELSE 'enterprise_seats' END)::finance.entitlement_key)
                       - p.included_seats, 0) AS wanted
          ) c
         WHERE s.provider = 'stripe' AND s.provider_ref LIKE 'sub\_%'
           AND s.state IN ('trialing', 'active', 'past_due')
           AND s.subject_type IN ('team', 'business', 'enterprise')
           AND p.included_seats IS NOT NULL AND p.per_seat_cents IS NOT NULL
           AND pp.seat_price_ref IS NOT NULL
           AND c.wanted IS DISTINCT FROM COALESCE(s.seats, 0)
         ORDER BY s.id
         LIMIT GREATEST(LEAST(COALESCE(p_limit, 50), 200), 1)
      ) w;
$$;

-- Record the seat count the seat-sync job just set at Stripe (service role), so the next run does not
-- name the subscription again before the webhook confirms it. 0 is stored as no seats.
CREATE OR REPLACE FUNCTION finance.record_subscription_seats(p_subscription_id uuid, p_seats integer)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_seats IS NULL OR p_seats < 0 THEN
        RAISE EXCEPTION 'seats: expected a count of 0 or more' USING ERRCODE = '22023';
    END IF;
    UPDATE finance.subscriptions SET seats = NULLIF(p_seats, 0) WHERE id = p_subscription_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'subscription: not found' USING ERRCODE = 'P0002';
    END IF;
END;
$$;
-- #endregion
