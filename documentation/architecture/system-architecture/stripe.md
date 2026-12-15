# Integration blueprint: Stripe

The financial engine. Provider setup is in [`external-providers`](../external-providers.md) §4; numbers are in [`finance-model.md`](../../business/finance-model.md).

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## 1. Stripe (Financial Engine)

- **Architecture:** We utilize **Stripe Connect Express** for Freelancers and Teams — in current
  Stripe terms an **Accounts v2** account with `dashboard: "express"`, the **recipient**
  configuration (`stripe_balance.stripe_transfers`) and `fees_collector`/`losses_collector:
  "application"` (never the deprecated v1 `type: "express"`). This offloads KYC/AML compliance to
  Stripe. The platform owns the **ledger of record** (`finance.wallets` / `finance.transactions` /
  `finance.escrows` — who is owed what); Stripe owns the **fiat rails**.
- **Payment Flow:** We use **Separate Charges & Transfers** (§8 Decision #125). The Client's card is
  charged on the **platform** account (tap-and-pay, no client KYC) with no `transfer_data`; the
  settled amount is credited to a Projective wallet and held in the platform's Stripe balance
  (acting as Escrow); on approval the ledger releases it, and payouts move it to the connected
  Express account as **Transfers**, the stage commission and the client's service fee retained by
  transferring less. A transfer is grouped
  per payout (`transfer_group` `projective_payout_<id>`), never by the charge it came from (FDD
  X14). This line previously said **Destination Charges** while describing hold-in-platform-balance
  behaviour. A destination charge transfers to the connected account the moment the payment
  succeeds, so it cannot hold escrow until approval, needs the payee at charge time (a stage's payee
  is known only at claim), and has one destination (a team payout splits across members).
  **Confirmed by the product owner 2026-09-29** (Decision #125): Separate Charges & Transfers is the
  pattern.
- **Plans (Stripe Billing, SBP S4; Decision #252 (f), #618):** a plan is bought through a Stripe
  Billing **Checkout Session** (`mode: subscription`, card only) on the platform account: the
  platform's own revenue, never a wallet debit. `SubscriptionBackendService` asks
  `finance.begin_plan_checkout` (the caller's JWT) who may buy what, pairs the subject's billing
  owner with one Stripe Customer (`finance.processor_customers`), and opens the session with the
  plan's Price and, for a seat-priced plan, its seat Price (`finance.plan_prices`, set per account
  by `scripts/stripe-plan-prices.ts`). The webhook re-reads every subscription and invoice before
  `finance.apply_subscription_event` records it; a paid invoice posts to the journal's
  `subscription_revenue` and the external reconciliation matches its charge. Changes and
  cancellations go through the **customer portal**, one configuration per plan audience. `/pricing`
  offers both: its `PlanCommit` island POSTs the plan and the acting subject the server resolved
  (`PricingBuyer`, with `SubscriptionBackendService.mayBill`) and follows the Stripe-hosted URL the
  route answers. A seat-sync
  job (`finance-subscription-seats`, every 5 minutes) keeps each seat-priced plan's seat quantity in
  step with the seats its subject holds, prorated.
- **Identity & readiness (KYC/KYB):** **Stripe Identity** performs the freelancer Level-2 gov-ID /
  liveness check; **Stripe Connect** onboarding performs business KYB. The verdicts are mirrored
  into the app-owned caches (`org.freelancer_profiles.kyc_*`, `org.business_profiles.kyb_*`) and the
  `finance.verification_cases` trail — **only opaque provider references are stored, never PII**.
  The freelancer payout-ready gate (`finance.fn_freelancer_payout_ready`, enforced at every door that
  lands a gig or seats a team member by `finance.fn_assert_payout_ready` — `PK403 payout_not_ready`,
  Decision #196) is the "no forever-escrow"
  guarantee.
- **Idempotency:** every money-mutating call carries a `finance.idempotency_keys` key (and Stripe's
  own `Idempotency-Key` header) so a retried webhook or request **never double-moves money**.
- **FX:** cross-currency commits snapshot the rate used (`finance.fx_rates` → `fx_rate`/`fx_base`/
  `fx_as_of` on the ledger row) so settlement is reproducible; display conversion is read-time only.
- **Webhooks:** The `PaymentService` listens on TWO event destinations. The snapshot endpoint
  (`/api/finance/webhooks/stripe`, `STRIPE_WEBHOOK_SECRET`) takes exactly the
  [`HANDLED_STRIPE_EVENTS`](../../../packages/types/finance/payments.ts) of `@projective/types/finance`
  — that list is the one statement of which events are handled; each is read into a plan by
  `planStripeEvent` (`services/finance/stripe-webhook.ts`) and applied by one processor door. The
  connected account's `payout.*` events are signed by the platform's CONNECT destination
  (`STRIPE_CONNECT_WEBHOOK_SECRET`, which may share the URL; the endpoint verifies against either
  secret; Decision #202; a payout event without `event.account` is the platform's own and is
  ignored). The Accounts v2 **thin**-event endpoint (`/api/finance/webhooks/stripe-v2`,
  `STRIPE_THIN_WEBHOOK_SECRET`) takes `HANDLED_STRIPE_THIN_EVENTS`, which carry only an id, so the
  handler re-reads the account from Stripe before applying anything. Both update the `transactions`
  ledger, the verification caches and `finance.chargebacks`. **Any delivery order** (audits/finance.md
  H4): whichever event of a dispute arrives first records its case, so a `.created` that lands after
  `.closed` freezes nothing, and a refund is debited by its cumulative total, so a replay or an older
  total moves nothing (`supabase/probes/stripe_event_order.sql`). A refund's own lifecycle
  (`refund.created`, `refund.updated`, `refund.failed`, FBP MR3) names which refund a refunded total
  was, binds it to the row an operator started (`metadata.projective_card_refund_id`) or records one
  made at Stripe, and gives back a refund that failed (`supabase/probes/card_refund.sql`); the
  deprecated `charge.refund.updated` is not subscribed. Not handled, because they move no
  money: `transfer.updated`, `identity.verification_session.processing` and
  `v2.core.account[requirements].updated`. **The reconciliation against the Stripe balance is built**
  (FDD X14, FA L6; FBP MR5, Decisions #460, #600). `finance.fn_reconcile_wallets`,
  `finance.v_wallet_reconciliation` and the conservation identity (below) check the ledger against
  itself only; `StripeReconciliationService` checks it against Stripe. Daily at 04:05 UTC (job
  `finance-stripe-reconcile`, `POST /api/finance/cron/stripe-reconcile` on `FINANCE_CRON_SECRET`,
  404 otherwise) it reads `balance.retrieve` and `balanceTransactions.list` (sources expanded,
  every page) through `StripeReadPort` (`stripe-rails.ts`: retrieves and lists only, no write
  method), matches every balance transaction since the last run to its ledger fact by id, checks
  completeness and the expected balance (`finance.v_stripe_expected_balance`, plus Stripe's fees
  and the platform's own payouts) per balance currency, compares each connected account with a
  bank payout in flight or failed (M9), and records the run (`finance.stripe_reconciliation_runs`,
  `_items`, `finance.stripe_balance_snapshots`). A gap is one `ops.log_entries` error (scope
  `finance.stripe_reconciliation`, routed by MR4); an operator resolves each item with a note on
  `/admin/ledger`. A test key reconciles test mode only; proven on the test-mode account 2026-11-28.
- **Ledger integrity (Decision #186):** `finance.transactions` is the record and is **append-only
  for every role**: a trigger refuses `UPDATE`, `DELETE` and `TRUNCATE` (`PL403`) even for the
  table owner and the service role (which holds only `SELECT` + `INSERT`), `wallet_id` is
  `ON DELETE RESTRICT`, and a correction is a compensating row. `finance.wallets.balance_cents` is a
  cache written beside the ledger by `fn_wallet_credit` / `fn_wallet_debit` only, and both
  **raise `PW404`** when the wallet is missing rather than returning, so a credit can never vanish:
  a webhook settlement that hits it rolls back with its event claim, answers 5xx and is redelivered by
  Stripe. Callers that may pay an owner for the first time run `fn_ensure_wallet` first.
  `finance.fn_reconcile_wallets()` (service role, pg_cron `finance-reconcile-wallets` nightly at
  03:40 UTC) compares each cache with the ledger sum and the newest `balance_after_cents`, writes one
  `ops.log_entries` `error` row per drifted wallet (`scope = 'finance.reconcile_wallets'`) and never
  corrects anything. Proven by `supabase/probes/ledger_immutability.sql`.
- **Conservation (Decision #337, ruling M2: A now, B before scale; FBP DB16):** the ledger is
  single-entry per wallet, so money is proven whole by a per-currency identity rather than by
  double entry. `finance.v_conservation_identity` sets Σ external in − Σ external out (settled card
  payments, on-account receivables and conversions in; payouts net of reversals, card refunds, lost
  chargebacks, paid invoices and conversions out, all read from the event tables, never from the
  ledger rows they wrote) against Σ held (wallets, every escrow not yet released or refunded,
  unmatured pending releases) + Σ fees retained − Σ platform losses. `finance.fn_check_conservation()`
  (service role, pg_cron `finance-conservation-check` nightly at 03:50 UTC, after the reconciliation)
  writes one `ops.log_entries` row per currency (`scope = 'finance.conservation'`, `error` for any
  imbalance) and never corrects anything; operators read both checks and the escrow-age figures
  through `finance.get_ledger_health()` and `finance.read_escrow_age()` on `/admin/ledger`
  (`LedgerHealthService`, one read per section). Every money flow adds its terms to the view in the
  same change. Proven by `supabase/probes/conservation_identity.sql`. **B, the shadow double-entry
  journal, is built** (Decision #463, #607; FBP MR8a, MR8b): `finance.journal_accounts` /
  `journal_entries` / `journal_lines` (`00000017`), posted in the transaction that moves the money by
  the primitives (each wallet leg and its counterpart, `finance.fn_journal_contra`) and by every door
  that moves money without a wallet leg (`finance.fn_journal_move`: an escrow's fees, a transfer out of
  the platform's Stripe balance, a lost chargeback, a refund's loss, an order's commission and tax),
  one entry per source per transaction, refused at commit unless it balances per currency
  (`trg_journal_lines_balanced`, PL422), append-only. It is a shadow: no balance is read from it.
  `finance.v_trial_balance` and `finance.v_journal_ties` (`00003004`) tie it to DB16's two sides and
  to MR5's expected Stripe balance; `finance.fn_check_journal()` (job `finance-journal-check`, 03:55
  UTC) logs one `finance.journal` row per currency, which MR4 routes; `/admin/ledger` shows the trial
  balance in its Journal section. A new money flow posts its entry in the same change. Proven by
  `supabase/probes/journal_balance.sql`.
- **Alerts (Decision #461; MR4):** a check that finds a problem tells a person within minutes. Every
  `finance.*` row at `error` (drift, an imbalance, a held settlement, an unrecovered refund, a failed
  schedule) and every `ops.scheduler` failure becomes one alert per scope and fingerprint per dedupe
  window (`ops.alert_rules`, seeded in `00005065`; a new scope is a row), and a nightly check that
  wrote nothing for 26 hours raises a dead-man alert, which is why `fn_reconcile_wallets` now writes a
  `metric` heartbeat each run. `ops.fn_claim_alerts` groups and leases; the `ops-deliver-alerts` job
  (`POST /api/ops/cron/alerts`, `OPS_CRON_SECRET`) sends each by an incoming webhook
  (`OPS_ALERT_WEBHOOK_URL`) and in one Resend digest (`OPS_ALERT_EMAIL`), two channels that fail
  apart, and records every outcome; a failure stays pending and backs off. A payload carries figures,
  short ids and a `/admin/ledger` link, never a name, an email or a bank detail. OPS5 adds a third
  channel (an in-app notice to every operator), Stripe and provider webhook bursts, stale jobs and the
  outside heartbeat: §Alerting & health. Proven by `supabase/probes/ops_alerts.sql`.
- **The pending window (Decision #191):** earned credits (escrow releases and their team splits,
  fair-exit and seat payouts, product sales) go through `finance.fn_wallet_credit_pending`, which
  writes a `finance.pending_releases` row and no ledger line. Its `available_at` is `pending_release_days`
  (7) away, or the payee's Standing days (5, 4 or 3 from Trusted up) inside a client's explicit Approve:
  an approval door opens it for its own transaction with `finance.fn_open_client_approval()`, and
  `finance.fn_clearing_days` reads it (Decision #764). A new door that settles on a timer, a ruling or a
  cancellation must not open it; `finance.fn_mature_pending_releases()`
  (service role, pg_cron `finance-mature-pending-releases` hourly at :05, `SKIP LOCKED` batches)
  credits each matured row through `fn_wallet_credit`. `balance_cents` is Available only, so every
  spend door and `begin_payout` use Available money, and the reconciliation above still holds. A lost
  chargeback recovers from the payer wallet's pending rows first (`fn_recover_from_pending`). The
  wallet overview reads Pending as `amount_cents − recovered_cents` (`services/finance/pending-window.ts`).
  Proven by `supabase/probes/pending_window.sql`.

### 1.1 What is implemented (Phase 1, 2026-09-29 — Decision #125)

| Capability | Thin route | Fat method (`PaymentBackendService`) | Database doors (`00001230`) |
| :-- | :-- | :-- | :-- |
| Fund a stage's escrow by card — every unfunded ticket in an open, assigned or in-progress stage, claimed or not, held PREPAID until claimed; refused up front while any ticket is unpriced (Decision #197; UI: the stage board's `FundStageDialog` and the wallet's Fund a stage) — or ONE ticket with `ticketId` (Decision #166: that ticket's price, only its escrow held at settlement via `projects.fund_ticket`; `stageId` is the stage it is funded in — a New ticket's first stage, which settlement places it in — and an optional confirmed `stageIds` naming any other stage is refused `409` before any intent, Decision #428) | `POST /api/finance/escrow/intent` | `createEscrowLockIntent` | `begin_card_payment` (`p_ticket_id`) · `attach_card_payment` · `abandon_card_payment` |
| Pay for ONE paid revision round by card (Decision #199: the round's snapshotted price; settlement runs `projects.fund_paid_revision` as the payer, which holds the round's escrow and opens it) — or from the wallet, straight through `fund_paid_revision` | `POST /api/projects/:id/stages/:stageId/submissions/:submissionId/paid-revision/fund` | `createPaidRevisionIntent` (via `RevisionPurchaseBackendService.fundPaidRevision`, `revision-purchase.ts`) | `begin_card_payment` (`p_revision_id`) · `attach_card_payment` · `abandon_card_payment` |
| What funding a stage takes for the payer (Decision #197): unfunded tickets, unpriced ones, the paying wallet and its balance | `GET /api/finance/escrow/quote?project=&stage=` | `StageFundingBackendService.quote` (`stage-funding.ts`) | `projects.get_stage_funding_quote` → `projects.fn_stage_funding_need` |
| What funding ONE ticket takes for the payer (Decisions #428, #430): every stage it runs through at its own price, its phase (`now` · `funded` · `done` · `later` · `prepaid`) and whether it can be bought now (`fundable`), why nothing can, the prepaid refund window (120h / 168h) and whether it applies, the paying wallet — `TicketFundingQuote`, server-formatted `MoneyView`s; the stage pickers of Buy now and Add to basket read it. Without a live finance backend, the dev fixture from the stub board | `GET /api/finance/escrow/quote?project=&ticket=` (exactly one of `stage` / `ticket`, `EscrowQuoteQuerySchema`) | `StageFundingBackendService.quoteTicket` (`ticket-funding.ts`) | `projects.get_ticket_funding_quote` → `projects.fn_ticket_stage_fundable` · `projects.fn_ticket_funding_stage` · `finance.fn_prepaid_escrow_ttl_hours` |
| The payer takes ONE prepaid stage of a ticket back while the ticket has not reached it (Decision #556 (d)): whole and fee-free to the paying wallet — `ReservationRefund`; behind the money switch (503 off), 403 for someone who may not fund it, 409 once the stage is no longer only prepaid. The board's prepaid marks read `projects.get_project_prepaid_stages` (anyone on the project, ids only, through `ticketBillingFacts`) | `POST /api/finance/escrow/reservation` (`ReservationRefundBodySchema`: `{ project, ticket, stageId }`) | `StageFundingBackendService.refundReservation` (`stage-funding.ts`) | `projects.refund_ticket_stage_reservation` → `finance.fn_refund_ticket_reservations` |
| Top a wallet up by card | the wallet's `top_up` action (`POST /api/wallet/action`) — the only door; the standalone `/api/finance/topup/intent` was retired with no caller | `WalletBackendService.topUp` → `createTopUpIntent` | the same three |
| Payout account (Connect) onboarding | `POST /api/finance/connect/onboarding` · `GET …/refresh` (Stripe's `refresh_url`) · `GET …/return` (`return_url`) · `GET …/status` | `startConnectOnboarding` · `refreshConnectOnboarding` · `connectStatus` | `payout_account_for` · `record_payout_account` · `sync_payout_account` (service role) |
| Identity (Level-2 KYC) | `POST /api/finance/identity/session` | `createIdentitySession` | `begin_identity_verification` · `attach_identity_session` · `abandon_identity_verification` |
| The webhook | `POST /api/finance/webhooks/stripe` | `handleStripeWebhook` | `settle_card_payment` · `record_card_payment_failure` · `apply_identity_event` · `record_transfer_created` · `record_transfer_reversed` · `record_bank_payout` · `record_dispute_opened` · `record_dispute_updated` · `record_dispute_closed` · `record_charge_refunded` · `record_refund_event` (service role) |
| An operator's card refund (FBP MR3; Decision #464 (A)): a payment on `finance.v_ops_unledgered_payments` or a top-up its wallet still holds, from `/admin/ledger`, after a sign-in in the last 10 minutes; recorded first, then `refunds.create` under the row's key (`cardRefundIdempotencyKey`), the `re_…` bound once; the money moves only in `charge.refunded`, and `refund.failed` gives it back | `GET` · `POST /api/finance/payments/[id]/refund` (404 for anyone but an operator) | `CardRefundService.quote` · `.refund` (behind the money switch) | `quote_card_refund` · `begin_card_refund` · `record_card_refund_attempt` (operator doors, `security.is_admin()`); `read_unledgered_payments` for the ledger section |

- **Order of every user-initiated call:** gate (signed in → 401; then the money switch,
  `FINANCE_BACKEND_LIVE` → else 503 "Payments are switched off on this server." from
  `services/finance/money-gate.ts`, the one chokepoint every internal money move passes too; then a
  well-formed key → else 503 "… isn't connected in this environment") → **record the request**
  through a user door (authorised by `auth.uid()`; the escrow amount is computed by the database) →
  call Stripe with an `Idempotency-Key` derived from that row → **bind** the Stripe object to the
  row, write-once.
- **Identity and payout verdicts are processor-only.** `apply_identity_event` (claimed as
  `stripe:<evt_id>`) and `sync_payout_account` are the only writers of a case's decision, a payout
  account's status and the profile's `kyc_status` / `kyc_verified_at` / `payout_ready` cache; a
  verified case never regresses. Proven by `supabase/probes/identity_payout_doors.sql`.
- **Only the webhook settles.** A card payment becomes money only on the signature-verified
  `payment_intent.succeeded`, which credits the wallet (`topup`) and — for an escrow lock — runs
  `projects.fund_stage` **as the payer who authorised it** (`request.jwt.claim.sub` set to the row's
  `created_by` inside the definer), in a subtransaction: a lock refused at settlement never rolls back
  the credit.
- **A settlement is acknowledged only with its ledger row (Decision #200).** `settle_card_payment`
  returns `transaction_id` on every outcome it completes; a lock or order refused after the credit
  leaves the payment `settled_unapplied` (with `unapplied_reason`) and the payer is told the funds are
  in their wallet. A success it cannot credit YET (no payment bound to the intent) releases its
  event claim, so the webhook answers 5xx (`requireLedgerRow` in `stripe-webhook.ts`) and Stripe's
  retry is processed, not replayed — as does any settlement that failed for a transient reason (the
  call raised and rolled its claim back). A success whose amount / currency can NEVER match its
  payment is deterministic, so it is not retried: the claim is completed with
  `reconciliation = 'settlement_mismatch'`, the webhook answers 2xx, ONE `ops.log_entries` error row
  and a WARNING are written, nothing is credited, and redeliveries replay that outcome. A card
  captured for a business that is now archived is handled the same way under
  `reconciliation = 'business_archived'` — an archived business takes no money in (Decision #248 (k)).
  A `payment_intent.succeeded` without `metadata.projective_payment_id` was not created by Projective
  and is acknowledged as ignored. `finance.v_ops_unledgered_payments` (service role) lists any settled
  payment without its ledger credit, and every `settlement_mismatch` / `business_archived` still
  awaiting a human.
- **Every processor door is idempotent on the Stripe event id** (`stripe:<evt>` in
  `finance.idempotency_keys`, claimed in the same transaction as the effects). Handled events: the
  list under Webhooks above, which is `HANDLED_STRIPE_EVENTS` plus `HANDLED_STRIPE_THIN_EVENTS`. A
  test-mode event on a live deployment (or the reverse) is acknowledged and ignored.
- **Code:** `packages/backend/core/stripe.ts` (lazy client, key-shape validation, webhook
  verification with Web Crypto) · `services/finance/{PaymentBackendService,live-payments,stripe-rails,stripe-webhook}.ts`
  · Zod SSOT `@projective/types/finance` (`payments.ts`). SDK `npm:stripe@22`, API version pinned
  `2026-08-26.dahlia`.
- **Phase 2** — withdrawals, saved cards, recurring deposits, the Income Smoother, dispute outcomes,
  thin events, business KYB and the browser surfaces — landed in Decision #126: see §1.2.

### 1.2 What is implemented (Phase 2, 2026-09-30 — Decision #126)

The same two-door order as §1.1; the new database doors are `00001240_functions_finance_money_movement.sql`
(documented in `documentation/database/finance/Functions.md` → "Money movement after the fiat rails").

| Capability | Thin route | Fat method | Database doors |
| :-- | :-- | :-- | :-- |
| Withdraw to the payout account | `POST /api/wallet/payouts` (and the wallet's `withdraw` action) | `WalletBackendService.withdraw` → `PaymentBackendService.withdraw` | `begin_payout` (user) · `complete_payout` · `fail_payout` (service role) |
| Save a card (SetupIntent) | `GET /api/finance/cards/setup` (the publishable key for deferred Elements, Decision #152) · `POST /api/finance/cards/setup` · `POST /api/finance/cards/confirm` (and the wallet's `add_method` action) | `cardSetupConfig` · `createCardSetup` · `confirmCardSetup` | `card_owner_for` · `record_processor_customer` (user) · `record_saved_card` (service role) |
| Pay at checkout by card or express wallet | `POST /api/checkout/create` (`provider: "card"` · `"express"`) → `GET /api/finance/payments/[id]` | `CheckoutBackendService.create` → `createCheckoutCardPayment` | `ensure_purchase_wallet` + the §1.1 card doors + `attach_checkout_order` (user, Decision #153), then `place_wallet_order` — by the browser AND by `settle_card_payment`, under one key. A one-ticket line (Decision #166) settles inside it by `projects.fund_ticket` (an escrow hold from the topped-up wallet), not a sale |
| Recurring deposits | the wallet's `new_recurring` action; `pause_recurring` · `resume_recurring` · `edit_recurring` · `archive_recurring` on an existing rule, each through `update_deposit_rule` · `POST /api/finance/cron/deposits` (bearer `FINANCE_CRON_SECRET`, 404 otherwise) | `processDueDeposits` → `chargeScheduledDeposit` (`scheduled-deposits.ts`). A transient Stripe / network failure leaves the run unbound; the next sweep re-offers the SAME run (`retry`) under the same idempotency key `scheduled_deposit:<payment id>` for up to 23 h (then it is failed with an ops row, never re-sent past the key's life), so a period is neither lost nor charged twice. Only a declined card / required authentication counts against the rule | `create_deposit_rule` · `update_deposit_rule` (user) · `claim_due_deposit_rules` · `bind_scheduled_payment` (service role) |
| Stale payouts | `POST /api/finance/cron/payouts` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; R2 job `finance-sweep-stale-payouts`) | `sweepStalePayouts` | `fn_claim_stale_payouts` · `complete_payout` · `fail_payout` (service role) |
| Tax at checkout (Decision #490, CK4; built, `tax_collection_enabled` off) | `GET /api/checkout/session` and `POST /api/checkout/create` (the preview's calculation and the order on it) · `POST /api/finance/cron/tax` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-tax-records` job, every 10 minutes) | `checkoutTaxFor` → `calculateTax` (the one Stripe Tax call; LEGAL LG8 sends a fee line tax-inclusive) · `sweepTaxRecords` → `syncTaxRecords` (tax transactions and reversals, idempotent on the order and the line) | `record_tax_calculation` · `tax_calculation_for` · `tax_records_due` · `record_tax_transaction` · `record_tax_reversal` (service role) · `place_wallet_order` / `place_on_account_order` (`p_tax_calculation_ref`) |
| Tax inside the platform's fees (Decisions #626, #649, LEGAL LG8; built, `platform_fee_tax_enabled` off) | the money doors' hooks (`fn_request_fee_tax` · `fn_reverse_fee_tax`) · `POST /api/finance/cron/fee-tax` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-fee-tax` job) · `GET /api/finance/fee-statements/{month}/pdf` | `FeeTaxBackendService.sweep` → `calculateTax` (tax-inclusive) · `statementPdf` | `claim_fee_taxes` · `record_fee_tax` · `mark_fee_tax_unlocated` · `fail_fee_tax` (service role) · `get_fee_statement` (owner) |
| Payout schedules | the wallet's `set_payout` action (`finance.save_payout_schedule`) · `POST /api/finance/cron/payout-schedules` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-payout-schedules` job, every 15 minutes) | `WalletBackendService.setPayout` · `runPayoutSchedules` → `sendScheduledRun` (`payout-schedules.ts`); each begun run's Transfer goes through the same send as a manual withdrawal (`payout_transfer:<payout id>`) | `save_payout_schedule` (user) · `fn_claim_due_payout_schedules` · `complete_payout` · `fail_payout` (service role) |
| Daily FX feed (ruling M5 (f), Decision #471, FBP DB17) | `POST /api/finance/cron/fx` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-fx-hourly` job, :23 every hour, #577) | `FxService.refreshRates` — the provider adapter's rates (`fx-feed.ts`, exact decimal text, never a float) are checked (`checkFxFeed`: every display currency, every rate a positive `numeric(20, 10)` literal, the base at 1, an `as_of` not in the future) and recorded all or none; a refused or failed feed logs a `finance.fx` error, which alerts, and the last rates stand. The vendor is Open Exchange Rates (`openExchangeRatesFeed`, #573: `base=GBP`, the App ID only in the `Authorization` header, `timestamp` as `as_of`); `configuredFxFeed` is `null` while its keys are unset | `record_fx_rates` (service role) |
| Unsettled card payments (N1 recovery) | `POST /api/finance/cron/card-payments` (bearer `FINANCE_CRON_SECRET`, 404 otherwise; the `finance-sweep-card-payments` job, every 15 minutes) | `sweepUnsettledCardPayments` — each leased payment is looked up at Stripe by its intent or `metadata.projective_payment_id`; a succeeded intent is settled under the claim `evt_sweep_<intent>` | `claim_unsettled_card_payments` · `settle_card_payment(…, p_payment_id)` (service role) |
| Income Smoother enrolment | the wallet's `enrol_smoother` action | `WalletBackendService.enrolSmoother` | `set_income_smoother` (user) |
| Verification console (`/settings/verification`) | `GET /api/finance/verify/status` · `POST /api/finance/verify/kyc` · `POST /api/finance/verify/kyb` | `verificationStatus` · `createIdentitySession` · `startKybOnboarding` | `my_verification_status` · the §1.1 identity + Connect doors |
| Force the earning gate open (development only — Dev Tools Context Switcher → Money → Earning gate) | `POST /api/finance/verify/force` (404 unless `DENO_ENV=development`) | `DevVerificationBackendService.forcePayoutReady` | `begin_identity_verification` · `attach_identity_session` (user, synthetic `vs_dev_…`) → `apply_identity_event` (service role, synthetic `evt_dev_…`) · `record_payout_account` (user, synthetic `acct_DEV…` when none exists) → `sync_payout_account` `verified` (service role). A synthetic account is not a Stripe account: withdrawals and Stripe status syncs refuse it |
| Dispute outcome | the snapshot webhook (`charge.dispute.closed`) | `handleStripeWebhook` | `record_dispute_closed` (service role) |
| Connect status sync | both webhooks (`account.updated`; thin v2 events) | `handleStripeWebhook` · `handleStripeThinWebhook` | `sync_payout_account` (service role) |
| Invoice / statement PDF | `GET /api/finance/invoices/[id]/pdf` · `GET /api/finance/statements/[id]/pdf` | `WalletBackendService.documentPdf` | RLS-scoped reads (`View invoices you are party to`) |
| Poll a pending escrow-lock card payment as a funding state (Decision #170) | `GET /api/finance/payments/[id]/status` → `{paymentId, status, lockStatus, funding}` (a top-up is a 404) | `PaymentBackendService.paymentFunding` → `paymentFundingState` (the one `deriveFundingState`) | RLS-scoped read of `finance.inbound_payments` |

- **A card or express checkout is a top-up, then a wallet order** (Decision #153 revises Decision
  #126 here). The processor charge tops up the PAYING account's wallet (created in the charge currency if
  missing), and the order is placed from the wallet under the checkout's OWN attempt key — by the browser
  once the signed webhook has credited the wallet, AND by `settle_card_payment` itself, as the payer, from
  the `checkout` the browser attached (`finance.attach_checkout_order`) before any intent existed.
  Whichever comes second replays, so the order exists even when the browser never returns, and a
  refused order leaves the money in the wallet with `order_error`. One charge path, one ledger. A saved
  card is charged in place — confirmed server-side, with a bank's 3-D Secure challenge answered in the
  browser by Stripe.js `handleNextAction` (`CardPaymentHandoff.confirmation`); a new card is entered
  through the Add-card form (a SetupIntent), never typed into the checkout.
- **Charged in the buyer's billing currency through a quote, else the listing's own** (Decision #435,
  superseding #153 (H); switched off by `fx_checkout_enabled`). The order total in the listings'
  currency (`originTotals`) is computed by re-reading the same basket in that currency through the same
  `toTotals` (`originTotalFor`), so the order's figure is one computation. When the billing currency
  (`billingCurrencyOf`, the Details step's country) differs, the session prices a conversion for
  exactly that total through the read-only door (`fx-quotes.ts` `previewQuote` →
  `finance.preview_fx_conversion`, which writes nothing) and `buyerCharge` is its `from_minor` in the
  billing currency, with the quote's labels (`CheckoutFxQuote`, `indicative` until locked); `?pay_in=`
  the order's currency, or a refused quote, leaves `buyerCharge` at the order total (`payIn` says
  which, and why). `create` locks the quote (`lockQuote` → `finance.quote_fx_conversion` with
  `p_expected_from_minor`) in the same request as the charge, at exactly the figure the buyer
  confirmed, or refuses `price_changed` naming the new one, which the page restates (Decision #730).
  The preview and the lock price through one helper (`finance.fn_price_fx_conversion`), so they agree
  while the rate stands. The processor is charged `buyerCharge` into the
  paying wallet in its currency, and the quote travels with the attached order (`fx_quote_id`), so
  `settle_card_payment` and the browser's order both convert exactly it. A live, unpaid PaymentIntent
  for another figure (a new quote or currency) is cancelled at Stripe before the new one opens
  (`cancelSupersededIntent`). On the order-currency path the checkout prints its figures in the
  display currency only and names the charge currency under the total (`Charged in USD`), with
  `settlement.rateLabel` and `asOfLabel` verbatim in the breakdown, so the client composes no FX
  (Decision #433). **A quote a card payment has already paid on is honoured past its window**
  (Decision #436): while the paying wallet still holds that money, the session offers it again
  (the first read of `previewQuote` and `lockQuote`, against `walletBalances`), `create` accepts it once expired, and it never
  starts a second card payment (a quote binds one). So a retry of an order that failed after the money
  arrived pays at the rate that was charged, as `place_wallet_order` and `settle_card_payment` already
  honour it.
- **The FX switch has a development override** (Decision #436). The Dev Context Switcher's
  `fxCheckout` axis travels as the `pj.dev.fx-checkout` cookie, which `readActor` honours only under
  `DENO_ENV=development` (`actor.fxCheckoutOverride`). `previewQuote` and `lockQuote` forward it to PostgREST as
  `x-pj-dev-fx-checkout`, read by `finance.fn_fx_checkout_enabled()`. `off` refuses from any caller,
  since it refuses only its sender, and the service answers it before any read. `on` loosens the gate,
  so it counts only where `security.platform_params.dev_overrides_honoured` is true, which only the
  local seed world sets: the server's environment and the database must both agree, because
  `preview_fx_conversion` and `quote_fx_conversion` are user doors PostgREST serves to any signed-in caller. Where it counts, it
  also quotes on the newest recorded rate whatever its age (a local database has no feed).
- **Funding a stage or a paid revision is charged in the payer's own currency too** (Decision #436).
  `GET /api/finance/escrow/quote` answers `funding` (`FundingCharge`) beside the stage quote, and
  `GET …/paid-revision/quote` answers it for one round. `fundingChargeFor` (`funding-charge.ts`)
  resolves the payer with the checkout's own reads (`resolveOwner`, `buyerDetailsFor`,
  `walletBalances`). When their billing currency differs it prices the conversion through the
  preview door, writing nothing; the figure is the same for the wallet and the card route, since the
  `funding` and `escrow_lock` quotes price identically. The payer's press sends the figure it showed
  (`expectedCharge`) and locks a fresh quote at exactly it in the same request as the charge
  (`lockFundingQuote`, Decision #730), else refuses 409 `price_changed` naming the new figure
  (`details.chargeMinor`, `chargeCurrency`), which the dialog restates for a second press: a
  `funding` quote the wallet route converts through `finance.fund_with_conversion`
  (`wallet-actions.fundEscrow`, `fundFromWallet`), or an `escrow_lock` quote whose `from_minor` the
  card is charged (`createEscrowLockIntent` / `createPaidRevisionIntent`), which
  `settle_card_payment` converts. Each door executes only its own purpose and a quote binds one card
  payment, so a retried card press finds the quote its payment is bound to by its attempt key.
  `?pay_in=` the project's currency charges its own amount. Only a stage that can be funded now, or a
  round that can be paid now, is priced.
- **Express wallets are Stripe's Express Checkout Element** (`provider: "express"`): mounted in
  deferred-intent mode for the `buyerCharge`, it shows whichever of Apple Pay, Google Pay and PayPal the
  device, browser and account allow (HTTPS required). Every wallet appears only on a registered payment
  method domain: `deno task stripe:domains` lists and, with `--apply`, registers the hosts in test mode,
  and the runbook (registering live domains, the device proofs and where they are recorded) is the
  providers spec §4.3 F. On confirm the server opens the PaymentIntent (automatic payment methods,
  matching the deferred Elements group); a redirect-based wallet returns to
  `/checkout/payment?pay=<payment>&attempt=<key>` and the page resumes that payment once
  (`features/checkout/core/express-return.ts`): the params leave the address first, and once the
  webhook has settled the payment the page opens the order the webhook placed, or places it under the
  attempt's own key when the browser got there first. The CSP is unchanged — the Element runs in
  Stripe's own frames.
- **Withdrawals debit first.** `begin_payout` debits the wallet (`payout`) before the Transfer is
  created, so money in flight cannot be spent twice; a definitive Stripe refusal credits it back
  (`payout_reversal`); a transient failure leaves the payout `pending` for `transfer.created` to settle.
  `paid` means the Transfer exists; Stripe pays the bank on its own schedule.
- **After the transfer (Decision #202).** A payout below `min_withdrawal_minor` is refused; a named
  destination must be the owner's active payout method. Every transfer carries the group
  `projective_payout_<id>` and its payout id in metadata. The stale sweep finds a stuck payout's
  transfer by that group (then by scanning the destination's transfers for the metadata) and completes
  it; with none it re-sends under the same idempotency key while Stripe still holds it (23 h), and
  returns the money after. `transfer.reversed` credits back only the newly reversed amount. A connected
  account's bank payout is resolved to the transfers it carried through its balance transactions
  (`payout` filter, `Stripe-Account` header — automatic payouts only) and recorded as `bank_status`;
  a restricted key needs Balance transactions (read).
- **Individual clients escrow too.** `finance.escrows.payer_user_id` (one payer column set, never two)
  lets a project with no client business be funded — by card or from the owner's wallet — and every
  release, refund and fair-exit split returns money to the wallet type the payer holds. Releases charge
  the stage commission by the pair's brackets, or the payer's negotiated rate (`finance-model.md` §1.1).
- **The smallest card charge (Decision #764).** `min_card_payment_minor` (£20) is the least a card is
  charged. A top-up or a wallet deposit below it is refused (`22023`). A purchase below it is charged the
  minimum: `begin_card_payment` and `attach_checkout_order` record the difference as
  `finance.inbound_payments.topup_remainder_cents`, which settlement leaves in the payer's wallet after
  the purchase is paid.
- **A lost dispute** refunds the still-frozen escrows to the payer's wallet, then debits the disputed
  amount from it (`chargeback`) as far as the balance covers; the rest is `unrecovered_cents` — the
  platform's loss. A won dispute returns the escrows to `held`.
- **Not built:** Income Smoother disbursement (enrolment and its fee are recorded; nothing buffers or
  pays out yet, so no fee is charged), the Instant Payout fee (undecided, #55(c)), clawing a LOST
  dispute back from escrow already released to a freelancer, passing Stripe's dispute fee on, stored
  PDFs (they are rendered per request), and a nonce-based CSP. (Payout schedules run since
  build-prompts/finance.md DB4: `finance.fn_claim_due_payout_schedules`.)

### 1.3 Test-mode verification and the smoke test (2026-10-10)

**Automated: `deno task smoke:stripe`** (`scripts/stripe-smoke.ts` + `scripts/stripe-smoke.sql`). Needs
the seeded local stack (`deno task db:reset`) and stripe-mock
(`docker run -d -p 12111:12111 stripe/stripe-mock`). It creates the escrow PaymentIntent and the payout
Transfer through the real `stripe-rails.ts` builders against stripe-mock, checks the webhook contract
in-process (missing/forged signature → 400 on both endpoints, unknown event → 200 `ignored`, wrong mode
→ `ignored`), then runs the ledger half as the real roles (`authenticated` with the payer's claims for
user doors, `service_role` for processor doors) in one transaction that is **rolled back**:

| Path | What it checks |
| :-- | :-- |
| Decline (`4000 0000 0000 9995`) | `payment_failed` leaves the lock `pending`; `canceled` sets `lock_status = failed` with a reason; no money moves |
| "Less arrived than the stage needs" | the amount received is credited to the wallet; nothing is held; `lock_error` is readable by the payer under RLS (what `GET /api/finance/payments/[id]` returns to the polling UI) |
| "The stage no longer exists" | `project_stage_id` set NULL (the FK's `ON DELETE SET NULL`) → lock `failed`, the full amount is in the wallet |
| Success (`4242…`; `3155` after its 3-D Secure challenge) | `inbound_payments.lock_status = locked`, its `locked_escrow_ids` are `held`, credit + hold net to zero |
| Idempotency | the same event replayed and a second event for the same PaymentIntent both answer `replayed`; no ledger row, no balance change |
| Top-up | credited once; the replay is ignored |
| Payout | release credits the freelancer; `begin_payout` is refused until **both** halves of `fn_freelancer_payout_ready` hold (a verified payout account alone is not enough); then the payout goes to the verified account, `complete_payout` binds the Transfer, `transfer.created` is `applied` then `replayed`; the wallet is debited once |
| After the transfer (#202) | a withdrawal below the minimum is refused; a partial `transfer.reversed` credits only its part, once; a connected account's `payout.failed` is recorded (the transfer stands) and the owner told (a team's owner and each member who may withdraw, once, a replay nobody; FBP SV8), and a later re-paying `payout.paid` marks it paid; a stale pending payout is claimed with its destination; against stripe-mock, the grouped transfer, the sweep's lookup and the bank payout's balance-transaction read are well-formed, and a Connect-signed delivery verifies |
| Reconciliation | `finance.v_wallet_reconciliation` shows no drift |

stripe-mock serves no Accounts v2 (`/v2/core/accounts`), so the smoke records Connect onboarding through
its doors (`record_payout_account` → `sync_payout_account`), exactly as `account.updated` would.

**Manual: real test mode with the Stripe CLI.** The CLI signs every forwarded delivery with ONE secret
per `listen` session, so both webhook secrets take the same value locally.

1. `.env.local` (never committed): `STRIPE_SECRET_KEY=rk_test_…` (a restricted key is preferred) or
   `sk_test_…`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_…`, `FINANCE_BACKEND_LIVE=true`,
   `DENO_ENV=development`, `APP_URL=http://localhost:<port>`, no `STRIPE_API_BASE`.
2. `stripe login`, then forward both endpoints. `listen` forwards Connect events to `--forward-to`
   too; in the Dashboard, by contrast, `account.updated` for a connected account reaches only a
   destination whose events come from **connected accounts**, so production needs that destination in
   addition to the account-events one.

   ```bash
   stripe listen --forward-to localhost:<port>/api/finance/webhooks/stripe --forward-thin-to localhost:<port>/api/finance/webhooks/stripe-v2 --thin-events "v2.core.account[configuration.recipient].capability_status_updated,v2.core.account.updated"
   ```

   Copy the printed `whsec_…` into both `STRIPE_WEBHOOK_SECRET` and `STRIPE_THIN_WEBHOOK_SECRET`, then
   start `deno task dev`.
3. Card escrow: open a stage's lock (`POST /api/finance/escrow/intent`), pay with `4242 4242
   4242 4242`, `4000 0025 0000 3155` (approve the challenge) and `4000 0000 0000 9995`; watch
   `GET /api/finance/payments/[id]`. Replay a delivery with `stripe events resend evt_…` — the answer
   is `replayed` and no ledger row is added.
4. Connect: `POST /api/finance/connect/onboarding` → finish the hosted test onboarding (test data,
   `000-000` SMS code, `000000000` SSN digits) → `account.updated` and the thin capability event sync
   `payout_ready`. Withdraw from the freelancer wallet (`POST /api/wallet/payouts`).
   **Without `stripe listen`** (Decision #691), Settings → Verification still converges: the return
   from Stripe Identity and each "Refresh status" pull the session and the account from Stripe
   (`GET /api/finance/verify/status?sync=1`) and apply them through the same doors the webhooks use.
   Identity test outcomes come from the hosted flow's own test buttons (verified, or a failure code).
5. **Transfers need AVAILABLE platform balance.** A `4242` charge lands in the *pending* balance, so a
   test-mode Transfer right after it fails `balance_insufficient` (the payout is failed and the money
   returned to the wallet — correct, but not the path you meant to test). Fund the test balance first
   with a `4000 0000 0000 0077` charge (available immediately).

**Findings (2026-10-10).** Signature verification (raw body, 300 s tolerance, Web Crypto), event-id
idempotency (`stripe:<evt>` claimed in the same transaction as the effects), the 2xx-on-unknown rule, the
settle-only-on-webhook rule, the subtransaction that keeps a refused lock's money in the wallet and
the payout gate were verified by the smoke test; the checkout-via-top-up order placement (Decision
#153: both the browser and `settle_card_payment` place the order under one key) by code review only.
Fixed in this pass:
(a) nothing stopped a LIVE key outside production — the server now refuses to boot
(`assertStripeKeyAllowed`); (b) `record_transfer_created` matched the destination account by strict
`owner_type` while `fn_payout_destination` treats `user`/`freelancer` as one person, so a payout whose
Transfer call timed out (the 202 path, where `transfer.created` is the only closer) could be left
`pending` with the money debited — it now uses the same rule. Not exercised against real Stripe from
this machine (no test keys or CLI were installed): the hosted onboarding, the 3-D Secure challenge UI,
and the live `stripe listen` forwarding — run the manual steps above.

### 1.4 Go-live runbook (PRD-F17, Decision #476)

**The check is `deno task stripe:preflight`** (`scripts/stripe-preflight.ts` over
`services/finance/stripe-preflight.ts`). It only reads: it checks the three event destinations, the
platform account, the settlement currencies in its balance and the connected accounts' payout
schedules against the code's own lists, prints a fix line for each failure, and exits non-zero if
anything fails. It never prints a secret. Activating the account, entering keys and creating
endpoints are a human's acts, in this order. The Dashboard detail for each step is in the providers
spec,
[§4.3 Setup runbook](../external-providers/stripe.md#43-setup-runbook).

1. **Activate the account.** Use live mode on the GB platform account (Decision #423 (B)): business
   verification, the Connect platform profile and Identity (§4.3 B, C). The preflight's `platform`
   checks show activation.
2. **Add the settlement bank accounts.** Add one per currency in `SETTLEMENT_CURRENCIES`
   (`@projective/types/finance`), with GBP as the default. Set the platform's own payouts to
   **manual** (Settings → Payouts; #476 (a)). Set connected accounts' payouts to automatic (§4.3 B,
   item 3); the API cannot read that default (#476 (b)).
3. **Create the three event destinations** in Workbench → Webhooks. The account destination and the
   connected-accounts destination go on `{APP_URL}/api/finance/webhooks/stripe` (one destination may
   take events from both). The thin destination goes on `{APP_URL}/api/finance/webhooks/stripe-v2`.
   Pin each snapshot destination to `STRIPE_API_VERSION`. Copy the event lists from the preflight's
   "What the code expects" printout, which reads `HANDLED_STRIPE_EVENTS` and
   `HANDLED_STRIPE_THIN_EVENTS`.
4. **Store the secrets in the host's secret store, never in git.** That means the live key (a
   restricted key, §4.3 D), the publishable key, each destination's signing secret,
   `FINANCE_BACKEND_LIVE=true` and `DENO_ENV=production` (§Environment Variable Contract → Stripe).
   `STRIPE_PREFLIGHT_KEY` is optional: a second restricted key that only reads.
5. **Review the Radar and Connect onboarding settings**: Radar's rules for card payments, and
   Express branding, supported countries and support details (§4.3 B). The API cannot read them, so
   a human signs them off.
6. **Run the preflight in production.** A live key runs only under `DENO_ENV=production`, so run
   `deno task stripe:preflight` on the production host, or in a shell that holds exactly its
   secrets. It must exit 0. Rehearse on the hosted staging sandbox first: a local run fails the
   destination checks by design, because `stripe listen` forwards events without creating a
   destination.
7. **Run the Stripe reconciliation once on live**, after a small real top-up and its refund
   (`POST /api/finance/cron/stripe-reconcile` with the production `FINANCE_CRON_SECRET`; FBP MR5,
   Decisions #460, #600). Its run must read `clean`, or every item must be resolved with a note on
   `/admin/ledger`. A live key reconciles live mode only.
8. **Record the date in PRD-F17** (`readiness/production-readiness.md`), with the preflight's
   output. That run flips the row to ✅.
