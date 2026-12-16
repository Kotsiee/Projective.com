-- Indexes: finance (from 0009, 20260723090000, 20260723091000, 20260723092000,
--          20260723093000, 20260723094000, 20260724112000, 20260724113000)

CREATE INDEX IF NOT EXISTS idx_wallets_owner ON finance.wallets (owner_type, owner_id);
-- `(created_at, id)` is the ledger's keyset (finance.list_ledger): the id breaks ties between lines
-- written in the same instant, so a page boundary is one row, never a set of equal timestamps.
CREATE INDEX IF NOT EXISTS idx_transactions_wallet_created ON finance.transactions (wallet_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_ref ON finance.transactions (ref_table, ref_id) WHERE ref_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_escrows_stage ON finance.escrows (project_stage_id);
CREATE INDEX IF NOT EXISTS idx_escrows_ticket ON finance.escrows (ticket_id);
-- One HELD base escrow per ticket (Decision #189). The hold checks, then inserts, so two concurrent holds
-- both passed the check and the payer paid twice; this index is the arbiter, and fn_hold_ticket_escrow
-- reads its violation as "already held". A paid revision round's escrow (revision_id) sits beside the
-- base escrow, and a seat's escrow has no ticket.
CREATE UNIQUE INDEX IF NOT EXISTS uq_escrows_ticket_base_held ON finance.escrows (ticket_id)
    WHERE status = 'held' AND ticket_id IS NOT NULL AND revision_id IS NULL;
-- One reservation per ticket stage (Decision #430): a later stage prepaid twice would debit the payer
-- twice for one hold. fn_reserve_ticket_stage_escrow reads its violation as "already prepaid".
CREATE UNIQUE INDEX IF NOT EXISTS uq_escrows_ticket_stage_reserved
    ON finance.escrows (ticket_id, project_stage_id)
    WHERE status = 'reserved';
-- The prepaid-escrow TTL sweep's queue (Decision #428): unclaimed holds with a refund deadline.
CREATE INDEX IF NOT EXISTS idx_escrows_prepaid_expiry ON finance.escrows (expires_at)
    WHERE status = 'held' AND payee_id IS NULL AND expires_at IS NOT NULL;
-- A paid revision round is paid for once, whatever became of its escrow.
CREATE UNIQUE INDEX IF NOT EXISTS uq_escrows_revision ON finance.escrows (revision_id)
    WHERE revision_id IS NOT NULL;
-- A seat's escrow (Decision #171) — the cancel, join and auto-release reads all start from the seat.
CREATE INDEX IF NOT EXISTS idx_escrows_cohort_membership ON finance.escrows (cohort_membership_id)
    WHERE cohort_membership_id IS NOT NULL;
-- A sitting is paid for once (Decision #211): one escrow per 1-1 sitting, whatever became of it, so a
-- replayed booking cannot debit the payer twice for the same sitting.
CREATE UNIQUE INDEX IF NOT EXISTS uq_escrows_session_event ON finance.escrows (session_event_id)
    WHERE session_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_escrows_payer_business ON finance.escrows (payer_business_id);
CREATE INDEX IF NOT EXISTS idx_escrows_payer_user ON finance.escrows (payer_user_id) WHERE payer_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_escrows_payee ON finance.escrows (payee_type, payee_id);
-- A seller's clients (Decision #764): the policy and the seller's own read. The primary key leads with the
-- client, the release's lookup.
CREATE INDEX IF NOT EXISTS idx_client_seller_totals_seller ON finance.client_seller_totals (seller_id, currency);
-- FX (Decision #435): quotes by their account, conversions by what they paid for or reversed, and the
-- escrows and orders a conversion funded.
CREATE INDEX IF NOT EXISTS idx_fx_quotes_owner ON finance.fx_quotes (owner_type, owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fx_conversions_ref ON finance.fx_conversions (ref_table, ref_id);
CREATE INDEX IF NOT EXISTS idx_fx_conversions_parent ON finance.fx_conversions (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_escrows_fx_conversion ON finance.escrows (fx_conversion_id) WHERE fx_conversion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_fx_conversion ON finance.orders (fx_conversion_id) WHERE fx_conversion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payout_accounts_owner ON finance.payout_accounts (owner_type, owner_id);
CREATE INDEX IF NOT EXISTS idx_invoices_business ON finance.invoices (
    issue_to_business_id,
    created_at DESC
);
CREATE INDEX IF NOT EXISTS idx_invoices_stage ON finance.invoices (project_stage_id);
CREATE INDEX IF NOT EXISTS idx_disputes_escrow ON finance.disputes (escrow_id);
CREATE INDEX IF NOT EXISTS idx_disputes_status ON finance.disputes (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dispute_messages_dispute_created ON finance.dispute_messages (dispute_id, created_at ASC);
-- One LIVE dispute per escrow (Decision #212): two racing no-show claims cannot both open one.
CREATE UNIQUE INDEX IF NOT EXISTS uq_disputes_escrow_live ON finance.disputes (escrow_id)
WHERE status IN ('open', 'awaiting_response', 'under_review');
-- One product dispute per order line, ever (FBP DB21): a ruled report is final, so a line is never reported twice.
CREATE UNIQUE INDEX IF NOT EXISTS uq_disputes_order_line ON finance.disputes (order_line_id)
WHERE order_line_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_disputes_session_event ON finance.disputes (session_event_id)
WHERE session_event_id IS NOT NULL;
-- The sweep's auto-escalation scan.
CREATE INDEX IF NOT EXISTS idx_disputes_respond_by ON finance.disputes (respond_by)
WHERE status = 'awaiting_response';
-- The sweep's review-SLA scan and the operator queue's oldest-due-first order.
CREATE INDEX IF NOT EXISTS idx_disputes_review_by ON finance.disputes (review_by)
WHERE status = 'under_review';
CREATE INDEX IF NOT EXISTS idx_dispute_evidence_message ON finance.dispute_evidence (message_id);
CREATE INDEX IF NOT EXISTS idx_dispute_evidence_file ON finance.dispute_evidence (file_id);
CREATE INDEX IF NOT EXISTS idx_dispute_evidence_dispute ON finance.dispute_evidence (dispute_id);
-- A ticket's disputes, for the move and claim guard and the board's Disputed tag (PROJECTS EX2).
CREATE INDEX IF NOT EXISTS idx_disputes_ticket ON finance.disputes (ticket_id)
WHERE ticket_id IS NOT NULL;
-- A case's offers, newest first (the standing offer), and at most one accepted per case.
CREATE INDEX IF NOT EXISTS idx_dispute_offers_dispute ON finance.dispute_offers (dispute_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dispute_offers_accepted ON finance.dispute_offers (dispute_id)
WHERE accepted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ratings_ratee ON finance.ratings (ratee_type, ratee_id);
CREATE INDEX IF NOT EXISTS idx_ratings_project ON finance.ratings (project_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_profile ON finance.subscriptions (profile_id, status);
CREATE INDEX IF NOT EXISTS idx_invoice_line_items_invoice ON finance.invoice_line_items (invoice_id);
CREATE INDEX IF NOT EXISTS idx_payout_splits_escrow ON finance.payout_splits (escrow_id);

CREATE INDEX IF NOT EXISTS idx_fx_rates_pair_asof ON finance.fx_rates (base, quote, as_of DESC);

CREATE INDEX IF NOT EXISTS idx_verification_cases_subject ON finance.verification_cases (subject_type, subject_id, status);

CREATE INDEX IF NOT EXISTS idx_payment_methods_owner ON finance.payment_methods (owner_type, owner_id, status);
CREATE INDEX IF NOT EXISTS idx_deposit_rules_wallet ON finance.deposit_rules (wallet_id);
CREATE INDEX IF NOT EXISTS idx_deposit_rules_due ON finance.deposit_rules (next_run_at) WHERE active;
CREATE INDEX IF NOT EXISTS idx_payout_schedules_owner ON finance.payout_schedules (owner_type, owner_id);
CREATE INDEX IF NOT EXISTS idx_wallet_pots_wallet ON finance.wallet_pots (wallet_id);
CREATE INDEX IF NOT EXISTS idx_pot_movements_pot ON finance.pot_movements (pot_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pot_movements_wallet ON finance.pot_movements (wallet_id, created_at);
-- One allocation per pot per ledger credit, so a second earmark of the same matured income is a no-op
-- (the ON CONFLICT target of finance.fn_apply_pot_allocations).
CREATE UNIQUE INDEX IF NOT EXISTS uq_pot_movements_allocation ON finance.pot_movements (pot_id, ref_id)
    WHERE reason = 'allocation';

CREATE INDEX IF NOT EXISTS idx_vault_permissions_wallet ON finance.vault_permissions (wallet_id);
CREATE INDEX IF NOT EXISTS idx_vault_permissions_member ON finance.vault_permissions (member_user_id);
-- One ACTIVE split rule per team: the payout plan (finance.fn_team_split_plan) reads "the" rule, and
-- two active rows would make which one applies an accident of physical order.
CREATE UNIQUE INDEX IF NOT EXISTS uq_split_rules_team_active ON finance.split_rules (team_id) WHERE active;
CREATE INDEX IF NOT EXISTS idx_spend_approvals_wallet ON finance.spend_approvals (wallet_id, status);
-- The redeemer's lookup: an approved, not yet spent request for one (wallet, ref).
CREATE INDEX IF NOT EXISTS idx_spend_approvals_redeemable ON finance.spend_approvals (wallet_id, ref_table, ref_id)
    WHERE status = 'approved' AND consumed_at IS NULL;
-- One open request per (wallet, ref): a second ask for the same thing would only split the approvers.
CREATE UNIQUE INDEX IF NOT EXISTS uq_spend_approvals_pending_ref ON finance.spend_approvals (wallet_id, ref_table, ref_id)
    WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_ledger_audit_wallet ON finance.ledger_audit (wallet_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pending_releases_wallet ON finance.pending_releases (wallet_id, state);
CREATE INDEX IF NOT EXISTS idx_pending_releases_due ON finance.pending_releases (available_at) WHERE state = 'pending';
-- Tax at checkout (Decision #490): the cache a checkout preview reads, and what the tax sweep still owes Stripe.
CREATE INDEX IF NOT EXISTS idx_tax_calculations_cache ON finance.tax_calculations (basket_id, input_hash)
    WHERE order_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_orders_tax_due ON finance.orders (placed_at)
    WHERE tax_calculation_ref IS NOT NULL AND tax_transaction_ref IS NULL;
-- The tax inside the platform's own fees (LEGAL LG8): one charge per escrow and per product line, what the
-- job still owes, a charge's reversals, and an owner's statement by month.
CREATE UNIQUE INDEX IF NOT EXISTS uq_fee_taxes_escrow_charge ON finance.fee_taxes (escrow_id) WHERE kind = 'charge';
CREATE UNIQUE INDEX IF NOT EXISTS uq_fee_taxes_line_charge ON finance.fee_taxes (order_line_id) WHERE kind = 'charge';
CREATE UNIQUE INDEX IF NOT EXISTS uq_fee_taxes_promotion_charge ON finance.fee_taxes (promotion_charge_id) WHERE kind = 'charge';
CREATE INDEX IF NOT EXISTS idx_fee_taxes_due ON finance.fee_taxes (next_attempt_at)
    WHERE kind = 'charge' AND state = 'requested';
CREATE INDEX IF NOT EXISTS idx_fee_taxes_charge ON finance.fee_taxes (charge_id) WHERE charge_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_fee_taxes_customer ON finance.fee_taxes (customer_kind, customer_id, requested_at);
-- Paid promotions (Decision #770): a flight's charges, a wallet's, and the orders a promoted click led to.
CREATE INDEX IF NOT EXISTS idx_promotion_charges_placement ON finance.promotion_charges (placement_id);
CREATE INDEX IF NOT EXISTS idx_promotion_charges_wallet ON finance.promotion_charges (wallet_id, charged_at);
CREATE INDEX IF NOT EXISTS idx_order_lines_promotion_click ON finance.order_lines (promotion_click_id)
    WHERE promotion_click_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_order_lines_tax_reversal_due ON finance.order_lines (order_id)
    WHERE tax_line_ref IS NOT NULL AND tax_reversal_ref IS NULL AND status <> 'confirmed';
-- The rows a card dispute froze, which its close recovers from or returns (ruling M3).
CREATE INDEX IF NOT EXISTS idx_pending_releases_hold ON finance.pending_releases (hold_chargeback_id)
    WHERE hold_chargeback_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pending_releases_hold_dispute ON finance.pending_releases (hold_dispute_id)
    WHERE hold_dispute_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_statements_owner ON finance.statements (owner_type, owner_id, period_start DESC);
CREATE INDEX IF NOT EXISTS idx_chargebacks_wallet ON finance.chargebacks (wallet_id, status);
CREATE INDEX IF NOT EXISTS idx_chargebacks_payment_intent ON finance.chargebacks (payment_intent, status) WHERE payment_intent IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_card_refunds_payment ON finance.card_refunds (payment_id, requested_at);
-- Stripe reconciliation (FBP MR5): the open items the operator reads, a run's items and snapshots.
CREATE INDEX IF NOT EXISTS idx_stripe_reconciliation_items_open ON finance.stripe_reconciliation_items (created_at DESC) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_stripe_reconciliation_items_run ON finance.stripe_reconciliation_items (run_id);
CREATE INDEX IF NOT EXISTS idx_stripe_reconciliation_runs_mode_end ON finance.stripe_reconciliation_runs (livemode, window_end DESC);
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_expiry ON finance.idempotency_keys (expires_at);

CREATE UNIQUE INDEX IF NOT EXISTS uq_plans_default_per_audience
    ON finance.plans (audience) WHERE is_default;
-- One live price per plan and interval (SBP S2); a retired price is kept inactive beside it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_plan_prices_plan_interval_active
    ON finance.plan_prices (plan_id, billing_interval) WHERE is_active;
CREATE INDEX IF NOT EXISTS idx_plan_entitlements_key ON finance.plan_entitlements (entitlement_key);
CREATE INDEX IF NOT EXISTS idx_subscriptions_subject ON finance.subscriptions (subject_type, subject_id, state);
CREATE UNIQUE INDEX IF NOT EXISTS uq_subscription_active_subject
    ON finance.subscriptions (subject_type, subject_id)
    WHERE subject_type IS NOT NULL AND state IN ('trialing', 'active', 'past_due', 'paused');
CREATE INDEX IF NOT EXISTS idx_subscription_events_subject
    ON finance.subscription_events (subject_type, subject_id, created_at DESC);
-- A plan's paid invoices: by subject, and by the PaymentIntent the Stripe reconciliation matches (SBP S4).
CREATE INDEX IF NOT EXISTS idx_subscription_invoices_subject
    ON finance.subscription_invoices (subject_type, subject_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscription_invoices_payment_intent
    ON finance.subscription_invoices (payment_intent_ref) WHERE payment_intent_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_subscriptions_provider_ref
    ON finance.subscriptions (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_entitlement_grants_lookup
    ON finance.entitlement_grants (subject_type, subject_id, entitlement_key, expires_at);
CREATE INDEX IF NOT EXISTS idx_negotiated_rates_subject
    ON finance.negotiated_rates (subject_type, subject_id, status, ends_at);

CREATE INDEX IF NOT EXISTS idx_allowance_periods_lookup
    ON finance.allowance_periods (subject_type, subject_id, entitlement_key, period_end DESC);
CREATE INDEX IF NOT EXISTS idx_allowance_periods_buffer_sweep
    ON finance.allowance_periods (period_end, buffer_refreshed_at);
CREATE INDEX IF NOT EXISTS idx_allowance_ledger_period ON finance.allowance_ledger (period_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_allowance_ledger_ref ON finance.allowance_ledger (ref_table, ref_id);

-- Basket, wishlist & saved cards.
CREATE INDEX IF NOT EXISTS idx_baskets_owner ON finance.baskets (owner_type, owner_id);
-- An owner has AT MOST ONE default basket. Partial, so the many named wishlists beside it are
-- unconstrained — the uniqueness is a property of "default", not of the basket list.
CREATE UNIQUE INDEX IF NOT EXISTS uq_basket_default_per_owner
    ON finance.baskets (owner_type, owner_id) WHERE is_default;

CREATE INDEX IF NOT EXISTS idx_basket_items_basket ON finance.basket_items (basket_id);
-- Answers "is this listing already in one of my baskets?" without scanning every line.
CREATE INDEX IF NOT EXISTS idx_basket_items_item ON finance.basket_items (item_type, item_id);
-- The dedupe key for a ticket line (Decisions #166, #430): one LIVE line per ticket STAGE per basket,
-- parked or not — a stage is one hold, so adding it again re-selects that line instead of charging
-- twice. NULLS NOT DISTINCT keeps a stage-less line to one per ticket as well.
CREATE UNIQUE INDEX IF NOT EXISTS uq_basket_items_live_ticket
    ON finance.basket_items (basket_id, ticket_id, stage_id) NULLS NOT DISTINCT
    WHERE ticket_id IS NOT NULL AND removed_at IS NULL AND purchased_at IS NULL;
-- One LIVE line per accepted quote offer, across every basket (Decision #458): accepting puts exactly
-- one in, and a hand-written second line carrying the same offer is refused here, not at checkout.
CREATE UNIQUE INDEX IF NOT EXISTS uq_basket_items_live_quote_offer
    ON finance.basket_items ((metadata ->> 'quoteOfferId'))
    WHERE metadata ? 'quoteOfferId' AND removed_at IS NULL AND purchased_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_saved_cards_owner ON finance.saved_cards (owner_type, owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_saved_card_default_per_owner
    ON finance.saved_cards (owner_type, owner_id) WHERE is_default;

-- The Stripe fiat rails (Decision #125).
-- A wallet's card payments, newest first — the ledger's inbound half.
CREATE INDEX IF NOT EXISTS idx_inbound_payments_wallet
    ON finance.inbound_payments (wallet_id, created_at DESC);
-- The escrow-lock payments a stage has had.
CREATE INDEX IF NOT EXISTS idx_inbound_payments_stage
    ON finance.inbound_payments (project_stage_id) WHERE project_stage_id IS NOT NULL;
-- The card payments a paid revision round has had (Decision #199).
CREATE INDEX IF NOT EXISTS idx_inbound_payments_revision
    ON finance.inbound_payments (revision_id) WHERE revision_id IS NOT NULL;
-- Scheduled deposit runs claimed but never bound to a PaymentIntent — what each deposit sweep
-- re-offers (finance.claim_due_deposit_rules). Empty in steady state.
CREATE INDEX IF NOT EXISTS idx_inbound_payments_unbound_deposits
    ON finance.inbound_payments (created_at)
    WHERE deposit_rule_id IS NOT NULL AND provider_ref IS NULL AND status = 'requires_payment';
-- The card money a person put in lately, which the withdrawal door's churn and Safety Hold checks read
-- (Decision #529).
CREATE INDEX IF NOT EXISTS idx_inbound_payments_settled_by
    ON finance.inbound_payments (created_by, succeeded_at DESC) WHERE succeeded_at IS NOT NULL;
-- One ACTIVE Stripe payout account per owner. Partial, so a disabled account's history stays beside
-- its replacement; record_payout_account returns the existing active account rather than racing it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_accounts_owner_active
    ON finance.payout_accounts (owner_type, owner_id, provider) WHERE status <> 'disabled';
-- One verification case per provider session: the webhook finds a case by its session id, and two
-- cases claiming one session would make "which case did Stripe just decide" unanswerable.
CREATE UNIQUE INDEX IF NOT EXISTS uq_verification_cases_provider_ref
    ON finance.verification_cases (provider, provider_ref) WHERE provider_ref IS NOT NULL;
-- One chargeback per processor dispute, and one payout per processor transfer: without them a
-- redelivered event could not be deduplicated on the processor's own id.
CREATE UNIQUE INDEX IF NOT EXISTS uq_chargebacks_provider_ref
    ON finance.chargebacks (provider_ref) WHERE provider_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payouts_provider_ref
    ON finance.payouts (provider, provider_ref) WHERE provider_ref IS NOT NULL;
-- The stale-pending sweep's scan (finance.fn_claim_stale_payouts, Decision #202), and the payouts a
-- connected account's bank payout carried (finance.record_bank_payout).
CREATE INDEX IF NOT EXISTS idx_payouts_pending_initiated
    ON finance.payouts (initiated_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_payouts_bank_payout_ref
    ON finance.payouts (bank_payout_ref) WHERE bank_payout_ref IS NOT NULL;

-- #region Listing analytics and the client pipeline (Decision #217)
-- The lines that bought a listing (fn_seller_order_lines, fn_rollup_listings) are found by the
-- polymorphic item they bought.
CREATE INDEX IF NOT EXISTS idx_order_lines_item
    ON finance.order_lines (item_id, item_type);
-- The line a One-Off or Task engagement was bought on, and the line an escrow refund maps back to
-- (Decision #457).
CREATE INDEX IF NOT EXISTS idx_order_lines_project
    ON finance.order_lines (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_order_lines_escrow
    ON finance.order_lines (escrow_id) WHERE escrow_id IS NOT NULL;
-- An accepted custom quote is paid for at most once (Decision #522): the backstop under checkout's own
-- already-paid refusal, and the engagement-to-offer read.
CREATE UNIQUE INDEX IF NOT EXISTS uq_order_lines_quote_offer
    ON finance.order_lines (quote_offer_id) WHERE quote_offer_id IS NOT NULL;
-- The ticket line a refunded ticket escrow maps back to (finance.fn_order_line_of_escrow, FBP DB19).
CREATE INDEX IF NOT EXISTS idx_order_lines_ticket
    ON finance.order_lines (ticket_id) WHERE ticket_id IS NOT NULL;
-- One account's uses of a promo code (finance.fn_promo_uses, FBP DB19).
CREATE INDEX IF NOT EXISTS idx_orders_owner_promo
    ON finance.orders (owner_id, promo_code) WHERE promo_code IS NOT NULL;
-- The daily listing rollup reads one UTC day of orders (placed, or last changed for refunds) and of
-- basket additions.
CREATE INDEX IF NOT EXISTS idx_orders_placed_at ON finance.orders (placed_at);
CREATE INDEX IF NOT EXISTS idx_orders_updated_at ON finance.orders (updated_at);
CREATE INDEX IF NOT EXISTS idx_basket_items_created_at ON finance.basket_items (created_at);
-- #endregion

-- #region AML monitoring signals (Decision #529)
-- The Safety Hold reads a person's recent signals of one kind; the operator reader lists the newest first.
CREATE INDEX IF NOT EXISTS idx_aml_signals_subject
    ON finance.aml_signals (subject_user_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_aml_signals_created ON finance.aml_signals (created_at DESC);
-- #endregion

-- The shadow journal (FBP MR8a): an entry's lines (the commit check, the trial balance), an account's
-- lines, and a wallet's subledger (finance.v_journal_ties).
CREATE INDEX idx_journal_lines_entry ON finance.journal_lines (entry_id);
CREATE INDEX idx_journal_lines_account ON finance.journal_lines (account_id);
CREATE INDEX idx_journal_lines_wallet ON finance.journal_lines (wallet_id) WHERE wallet_id IS NOT NULL;
CREATE INDEX idx_journal_entries_source ON finance.journal_entries (source_kind, source_id);
