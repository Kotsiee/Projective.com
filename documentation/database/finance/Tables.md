# finance Schema: Tables

The `finance` schema is Projective's ledger of record — wallets, the double-sided escrow engine, the
transaction ledger, invoicing, disputes, and (added in the 2026-07-23 Wallet & Finance foundation)
multi-currency/FX, KYC/KYB verification, payment methods, money-movement automation, vault
governance, statements, and idempotency.

> **Zod SSOT:** `packages/types/finance/*` mirrors every row shape here. **Additive Rule:** the
> Escrow/Wallet tables are protected — columns/tables/indexes may be _added_, never dropped or
> FK-altered (root `CLAUDE.md` §1). This file documents the **real migrated schema only**
> (`database/CLAUDE.md`).

## The money model (read first)

- **Store-in-origin currency.** Every amount is an `(amount_minor BIGINT, currency)` pair, stored in
  the currency it was entered in and settled in that exact currency. **GBP** is the internal
  accounting/bridging base (`security.platform_params.base_currency`). Display conversion is
  read-time only (see `finance-model.md` §Multi-Currency & FX) and never mutates stored amounts.
- **Every currency column is an ISO-4217 code** (FA C14, FINANCE DB8). Each `currency`, `*_currency`,
  `fx_base` and `fx_rates.base` / `quote` column, in this schema and in `org`, `projects`,
  `scheduling` and `security`, carries `CHECK (<column> ~ '^[A-Z]{3}$')`, so `usd`, `US` and `EURO`
  are refused (23514; `EURO` into a `char(3)` column fails first, 22001, too long). A nullable one
  admits NULL. `char(3)` columns keep their type. `supabase/probes/currency_integrity.sql` fails on
  any currency column without the CHECK.
- **Materialised balance, shadowed by a double-entry journal.** `finance.wallets.balance_cents` is
  the live Available balance, kept in step by `finance.fn_wallet_credit`/`fn_wallet_debit`, which also
  append a `finance.transactions` line carrying `balance_after_cents`. This is a **per-wallet
  single-entry running ledger**; balances are not derived from a journal, and converting to derived
  balances is a future migration flagged for human sign-off (root `CLAUDE.md` §8). Since FBP MR8a /
  MR8b (Decision #463, #607) every movement is ALSO posted to the **shadow journal**
  ([below](#the-shadow-double-entry-journal-fbp-mr8a-mr8b-decision-463-607--00000017)), which nothing
  reads a balance from and which `finance.v_journal_ties` proves against these books nightly. Because the cache can drift,
  the ledger is **append-only** and `finance.fn_reconcile_wallets` checks nightly that every
  `balance_cents` still equals its ledger (Decision #186, [Functions.md § Ledger integrity](Functions.md#ledger-integrity-decision-186)).
- **Fund-state projection.** The three-state balance is a **projection**, never stored on the
  wallet: `locked` (in escrow) · `pending` (7-day window, `finance.pending_releases`) · `available`
  (`wallets.balance_cents`) · `on_hold` (Dispute Lockbox, `escrows.status='disputed'`). See
  `finance.fund_state`. **Earned money never enters `balance_cents` until it clears** (Decision #191):
  escrow releases, team shares, fair-exit and seat payouts and product sales write a
  `pending_releases` row, and `finance.fn_mature_pending_releases` credits the wallet (with its ledger
  line) when the window passes. So `balance_cents` holds only cleared money, and it still equals the
  ledger sum.
- **Pots are earmarks, not balances** (Decision #337, ruling M6). A `finance.wallet_pots` row labels
  part of its wallet's own `balance_cents`, which stays the total: **Available to spend =
  `balance_cents` − Σ active pots** (`finance.fn_available_cents`). `finance.fn_wallet_debit` is the
  one place that is enforced, by reason: a voluntary spend (escrow hold, checkout or invoice payment,
  transfer or distribution out, payout) is refused `PF402` `earmarked`; an involuntary recovery
  (chargeback, card refund) may take earmarked money and shrinks the pots newest first. An earmark
  moves no money and writes no `finance.transactions` line; its own ledger is `finance.pot_movements`.
- **Hidden-ledger posture.** Most `finance.*` tables are **definer-only** (RLS enabled, no policy,
  no `authenticated` grant) — reachable only through `SECURITY DEFINER` RPCs
  (the `projects.*` stage wrappers, the workspace console's `finance.save_team_split` /
  `preview_team_split` / `save_spend_policy`; the former `org.get_business_finance` was retired
  2026-09-28). `finance.escrows` is the exception
  (explicit `GRANT SELECT` + policy). New user-facing tables below each ship their own RLS policy.

---

## 1. Core engine (existing — migrations `0009`, `0305`, `0310`)

### `finance.wallets`

The tiered vault. One row per `(owner_type, owner_id, currency)`.

| Column          | Type   | Notes                                                                    |
| :-------------- | :----- | :----------------------------------------------------------------------- |
| `id`            | uuid   | PK.                                                                      |
| `owner_type`    | text   | CHECK `user` / `freelancer` / `business` / `team` / `enterprise` (`WalletOwnerType`; FCA N24). |
| `owner_id`      | uuid   | The owning entity.                                                       |
| `currency`      | text   | ISO-4217 origin currency, CHECK `^[A-Z]{3}$`. A team's or business's first wallet is in its owner's confirmed country's currency, never their display currency (`org.fn_currency_for_country`, ruling M5 (b), FINANCE DB9); a payout transfers in it from the Stripe balance in the same currency (ruling M5 (a)). |
| `balance_cents` | bigint | **Materialised** Available balance (`CHECK >= 0`).                       |
| `approval_threshold_cents` | bigint | This vault's own spend-approval threshold; `NULL` = no local override (the platform `vault_approval_threshold_cents` applies). |
| UNIQUE          | —      | `(owner_type, owner_id, currency)`.                                      |

> **Hidden system wallets** (Escrow Pool, Fee Collection, Dispute Lockbox — `finance-model.md` §6)
> are the canonical model but are **not materialised** as wallet rows (Decision #337, ruling M2; the
> `owner_type` CHECK refuses `system`): the engine
> tracks held capital via `finance.escrows`, the seller's commission via `escrows.platform_fee_cents`
> and the client's service fee via `escrows.client_fee_earned_cents`
> rather than crediting system wallet rows. Materialising them is a future additive step.

### `finance.transactions`

Append-only per-wallet ledger line with a running balance and (additively) an FX snapshot.

**Append-only is enforced, not conventional** (Decision #186): `trg_transactions_append_only`
(`BEFORE UPDATE OR DELETE`, per row) and `trg_transactions_no_truncate` (`BEFORE TRUNCATE`) raise
`PL403` for every role — the table owner and the service role included. A mistake is corrected by a
compensating row through `fn_wallet_credit` / `fn_wallet_debit`, never by an edit.

| Column                | Type        | Notes                                                                           |
| :-------------------- | :---------- | :------------------------------------------------------------------------------ |
| `wallet_id`           | uuid        | FK → `finance.wallets` (**RESTRICT**: a wallet with ledger history is never deleted). |
| `direction`           | text        | `credit` / `debit`.                                                             |
| `amount_cents`        | bigint      | `CHECK > 0`.                                                                    |
| `currency`            | text        | Origin currency, CHECK `^[A-Z]{3}$`.                                            |
| `reason`              | text        | CHECK: one of the canonical codes below, and nothing else (FCA N24, N36).       |
| `ref_table`,`ref_id`  | text,uuid   | Nullable source pointer (usually `escrows`).                                    |
| `balance_after_cents` | bigint      | Running balance after this line.                                                |
| `fund_state`          | `finance.fund_state` | Meant to name the pot of capital the amount belongs to; default `available`. **No function writes it**, so every row a door writes reads `available` (FDD X22 / N13); only the generated seed stamps its `escrow_hold` rows `locked`. The ledger reader's `fundState` filter (`wallet-ledger.ts`) therefore matches real rows only on `available`. The fund states are projected from escrows, `pending_releases` and wallets instead (above). |
| `fx_rate`             | numeric     | The FX snapshot of a row a conversion wrote (Decision #435), `NULL` on every other row: one `fx_base` bought `fx_rate` units of the pair's other currency at mid-market. Stamped identically on both legs of a conversion and on the refund of escrow it funded, by `fn_wallet_credit_fx` / `fn_wallet_debit_fx`. |
| `fx_base`             | char(3)     | The currency the payer paid in, CHECK `^[A-Z]{3}$`; keeps its platform-base default (`GBP`, the seeded `base_currency`, pinned with `PLATFORM_BASE_CURRENCY` by `ledger-reasons.contract.test.ts`) on a row with no rate. |
| `fx_as_of`            | timestamptz | The `finance.fx_rates.as_of` of the older of the two rates the quote read.     |

**Canonical `reason` codes:** `topup` (money in — a card payment settled by the Stripe webhook writes
`topup` with `ref_table = 'inbound_payments'`, Decision #125), `escrow_hold`, `escrow_release`, `escrow_refund`, `fair_exit_release`,
`fair_exit_refund`, `team_split`, and the refund/chargeback lines `refund`, `chargeback`
(negative-direction entries). Refunds and chargebacks are ledger movements, not a separate table of
amounts (see `finance.chargebacks` for the dispute case they reference). A team release
(`finance.fn_split_team_payout`, 2026-09-28) also writes `team_finder_fee` (a finder's cut) and
`<reason>_vault_retention` (the vault's cut plus dust, e.g. `escrow_release_vault_retention` /
`fair_exit_release_vault_retention`). A conversion (Decision #435, `finance.fx_conversions`) writes
`fx_conversion` twice, the principal debited from the source wallet and the target amount credited
to the target wallet, and `fx_spread` for the margin debited beside the principal, all with
`ref_table = 'fx_conversions'`. Both debit reasons are voluntary in `fn_wallet_debit_fx`, so a
conversion never reaches earmarked money; statements count `fx_spread` as a fee. The rest of the
list: `order_payment` and `invoice_payment` (spends), `order_refund` (a digital product line its
buyer cancels, FBP DB21) and `forfeit_refund` (a provider giving a session forfeit back, voluntary;
FBP DB21), `on_account_credit` (credit drawn for an order
bought on account), `deadline_bonus_refund` (a deadline bonus going back to its payer, fee-free:
FBP DB13), `service_fee_refund` (the part of the client's service fee its escrow did not earn, going
back to them: Decision #764), `card_refund_reversal` (a card refund that failed or was canceled, giving back what
`charge.refunded` took for it: FBP MR3), `transfer_in` / `transfer_out` and `team_distribution` (both sides), `payout` and
`payout_reversal`, `product_sale`, and the simulator's six `simulated_*` codes
(`finance.simulate_wallet_transaction`). The CHECK holds all 35 (FINANCE DB8, DB21, DB13; `product_royalty`, MARKETPLACE SC7: a client's royalty on a product sold under their grant, credited through the pending window). `fn_wallet_debit`'s
voluntary and involuntary lists and `fn_is_income_reason` classify them and may name nothing outside
it (`supabase/probes/currency_integrity.sql`); `LEDGER_KIND_REASONS` files every non-simulated code
in one ledger family (`ledger-reasons.contract.test.ts`).

> **`demo_opening_credit` is retired** (2026-09-28). A business wallet used to be credited
> 2,500,000 minor units, in whatever currency it was opened in, by the `trg_seed_business_wallet`
> trigger — spendable funds nobody had paid in. The trigger and `finance.fn_seed_business_wallet` are
> gone: a wallet's balance is only ever the sum of real movements. (The development seed now opens
> each entity wallet with a dated owner `topup` instead — [`../Seed.md`](../Seed.md).)

### `finance.escrows`

Capital locked against a stage/ticket. Text `status`, CHECKed to the values the engine writes: `held`
(on hold, the default) → `released` / `refunded`; `disputed` (Dispute Lockbox); `reserved` (a prepaid
later stage). Nothing wrote the old default `funded`, so it is gone (FCA N24).

| Column                         | Type                 | Notes                                             |
| :----------------------------- | :------------------- | :------------------------------------------------ |
| `id`                           | uuid                 | PK.                                               |
| `project_stage_id`             | uuid                 | FK → `projects.project_stages` (RESTRICT).        |
| `ticket_id`                    | uuid                 | FK → `projects.tickets` (SET NULL).               |
| `revision_id`                  | uuid                 | FK → `projects.stage_revision_requests` (RESTRICT). The paid revision round this escrow pays for (Decision #167), written by `finance.fn_hold_revision_escrow`; `NULL` = the ticket's **base** escrow. Decision #189. |
| `cohort_membership_id`         | uuid                 | FK → `projects.cohort_memberships` (RESTRICT). The seat this escrow pays for — a session escrow, held at booking. A ticket escrow and a seat escrow are different subjects (`ck_escrows_one_subject`). |
| `session_event_id`             | uuid                 | FK → `projects.session_events` (RESTRICT). The ONE sitting a 1-1 seat escrow pays for (Decision #211): a 1-1 booking holds one escrow per sitting, released `session_payout_hours` after ITS sitting and cancelled against ITS start; a cohort seat keeps it `NULL` and settles after the cohort's last sitting. Only beside `cohort_membership_id` (`ck_escrows_sitting_on_seat`); one escrow per sitting ever (`uq_escrows_session_event`). |
| `payer_business_id`            | uuid                 | FK → `org.business_profiles` (RESTRICT). Nullable since Decision #126. |
| `payer_user_id`                | uuid                 | FK → `org.users_public` (RESTRICT) — an INDIVIDUAL client (a project with no `client_business_id`). **Exactly one** payer column is set (`ck_escrows_one_payer`). Decision #126. |
| `payee_type`,`payee_id`        | assignment_type,uuid | `freelancer` or `team` payee. **NULL** on a PREPAID escrow until a claim binds it (Decision #197): `ck_escrows_payee_pair` (both or neither) and `ck_escrows_unbound` (an unbound escrow is a base ticket escrow that is `held`, or `refunded` — never released). |
| `amount_cents`                 | bigint               | Principal (`CHECK > 0`).                          |
| `platform_fee_cents`           | bigint               | The seller's stage commission, worked out at release (`finance.fn_charge_escrow_fee`, Decision #764); 0 until then. It keeps what was first charged: what the platform kept is this less `commission_returned_cents`, and every reader uses the difference. |
| `commission_returned_cents`    | bigint               | `NOT NULL DEFAULT 0`, `0 ≤ … ≤ platform_fee_cents` (`ck_escrows_commission_returned`). Commission given back with money a dispute ruling or the payee returned after the release (`finance.fn_return_released_share`). |
| `client_fee_cents`             | bigint               | `NOT NULL DEFAULT 0`, `CHECK >= 0` (`ck_escrows_client_fee_nonneg`). The client's service fee held beside the price: 3.5% of `amount_cents`, capped, never on the bonus (`finance.fn_client_fee_minor`, Decision #764). Written once, debited in the same hold. |
| `client_fee_earned_cents`      | bigint               | `NULL` while held. Stamped as the escrow becomes `released` or `refunded` (`trg_escrow_client_fee_exit`): the part earned, in proportion to the share released. The rest went back to the payer as `service_fee_refund`. `0 ≤ … ≤ client_fee_cents` (`ck_escrows_client_fee_earned`). |
| `released_cents`               | bigint               | `NULL` until a release. The gross share of `amount_cents` that went to the payee (`ck_escrows_released_share`), stamped with the commission and added to the pair's total once. |
| `fee_position_minor`           | bigint               | `NULL` until a release, else `≥ 0`. What this client had already released to this seller before it: where its commission started in the brackets. |
| `hold_total_cents`             | bigint               | GENERATED STORED: `amount_cents + deadline_bonus_cents + client_fee_cents`, everything the hold debited. |
| `deadline_bonus_cents`         | bigint               | `NOT NULL DEFAULT 0`, `CHECK >= 0` (`ck_escrows_bonus_nonneg`). The deadline bonus held with this escrow, debited in the same hold as `amount_cents` and written once; see below. |
| `currency`                     | text                 | Origin currency, CHECK `^[A-Z]{3}$`.              |
| `status`                       | text                 | `NOT NULL DEFAULT 'held'`, CHECK `held`/`reserved`/`released`/`refunded`/`disputed` (`EscrowStatus`, pinned by `ledger-reasons.contract.test.ts`). `reserved` (Decision #430) is a later ticket stage prepaid: debited, unbound, no `expires_at` (`ck_escrows_reserved_shape`), turned `held` by `finance.fn_activate_ticket_reservation` when the ticket reaches the stage, else `refunded` by `finance.fn_refund_ticket_reservations`. |
| `created_at`                   | timestamptz          | `NOT NULL DEFAULT now()`.                         |
| `released_at`                  | timestamptz          | When it was released to the payee: what a consolidated invoice selects its period by. |
| `expires_at`                   | timestamptz          | Nullable. When an unclaimed PREPAID escrow is refunded to its payer (Decision #428): stamped by `finance.fn_hold_ticket_escrow` on an unbound hold (`now()` + `prepaid_service_ttl_hours` 120 for a productised service, `prepaid_project_ttl_hours` 168 for a client project — `finance.fn_prepaid_escrow_ttl_hours`), cleared by `finance.fn_bind_ticket_escrow` at the claim, swept by `finance.fn_sweep_expired_prepaid_escrows`. `ck_escrows_expiry_unbound`: never set on a bound escrow. Kept on a refunded row as the deadline it met. |
| `auto_funded`                  | boolean              | `NOT NULL DEFAULT false`. Held by the From-wallet auto-fund queue (`finance.fn_auto_fund_drain`) rather than by a person. |
| `fx_rate`,`fx_base`,`fx_as_of` | numeric,char(3),timestamptz | The snapshot of the conversion that funded this escrow (Decision #435): one `fx_base` (the payer's currency) bought `fx_rate` of this escrow's currency at mid-market, observed `fx_as_of`. Written by a converted purchase (Decision #435, `finance.fn_stamp_escrow_fx`), so no longer reserved (Decision #337, ruling Q0.2 (d), FA C7); `fx_rate`/`fx_as_of` are `NULL` on an escrow held from a balance already in its currency, and `fx_base` keeps its `GBP` default there. `fx_base` CHECK `^[A-Z]{3}$`. |
| `fx_conversion_id`             | uuid                 | FK → `finance.fx_conversions` (RESTRICT). The purchase conversion that funded it. |
| `fx_source_minor`              | bigint               | `CHECK >= 0`. What the escrow cost in `fx_base`, margin included: its largest-remainder share of the conversion's charge (on `hold_total_cents`), so the shares of one conversion sum to exactly what was charged. A refund returns it pro rata of the whole hold, and the refunds of one escrow never return more than it cost (`finance.fn_refund_escrow_to_payer`). |
| `bonus_deadline_at`            | timestamptz          | The instant the approved submission must have been sent before for the bonus to be paid: 00:00 UTC on the day after the due date (the stage's `required_stages[].due_at`, else the ticket's `due_date`; Decisions #468 (A), #572 (a), (b)). Set whenever a bonus is held (`ck_escrows_bonus_deadline`); stamped at the hold and again when the escrow is bound to its payee (#572 (c), `finance.fn_stamp_bonus_deadline`). |
| `deadline_bonus_outcome`       | text                 | CHECK `paid`/`refunded`, `NULL` while the bonus is held. `paid` by a release that found the deadline met; `refunded` when it went back to the payer fee-free (`deadline_bonus_refund`). Only with a bonus, and `paid` only on a `released` escrow (`ck_escrows_bonus_outcome`). |

The four FX columns are written together, once, by `finance.fn_stamp_escrow_fx`
(`ck_escrows_fx_snapshot`: all four or none). Releases and payouts never read them: escrow is held and
paid in its own currency.

Zod row schema: `EscrowSchema` (`@projective/types/finance`, `ledger.ts`). Every finance row schema is
held to its table column for key by `packages/types/finance/finance-tables.contract.test.ts`.

**Triggers (Decisions #456, #467, `00001830`).** `trg_escrows_ended_project_guard` (`BEFORE INSERT`,
a `held` or `reserved` row with a stage) refuses new escrow on an engagement of any kind that is
`cancelled` or `archived` (`55000`). `trg_escrows_activate_funded_service` (`AFTER INSERT OR UPDATE OF status`, a
`held` row with a stage) moves a bought Pipeline service `draft → active` at its first held escrow.
Both are `projects.*` functions ([projects/Functions.md](../projects/Functions.md) § A bought
service). On a bought service the payee is **not** unbound until the claim: the seller is seated on
every stage, so `fn_ticket_payee` binds them when the escrow is held, and "prepaid"
(`payee_id IS NULL`) never describes one — the cancel door (`projects.fn_settle_project_escrow`,
#467) reads "claimed" from the ticket's assignee instead, for every project kind.

**One held base escrow per ticket (Decision #189).** `uq_escrows_ticket_base_held` is a partial
UNIQUE index on `(ticket_id) WHERE status = 'held' AND ticket_id IS NOT NULL AND revision_id IS NULL`:
the hold path checks, then inserts, so two concurrent holds both passed the check and debited the payer
twice. A paid revision round's escrow (`revision_id` set) sits beside the base escrow, and a seat's
escrow (`cohort_membership_id`) has no ticket, so neither collides. `uq_escrows_revision` (UNIQUE
`(revision_id) WHERE revision_id IS NOT NULL`) holds a round once, whatever became of its escrow.
`idx_escrows_ticket` stays for the all-status reads. Probe: `supabase/probes/escrow_uniqueness.sql`.

**Prepaid later stages (Decision #430).** A later stage bought ahead is a `reserved` escrow on that
stage, never a second `held` one, so the index above still allows one held base escrow per ticket and
every door that releases, binds, sweeps or settles (they read `held` only) leaves it alone.
`uq_escrows_ticket_stage_reserved` is a partial UNIQUE index on `(ticket_id, project_stage_id) WHERE
status = 'reserved'` — a stage is prepaid once. `ck_escrows_reserved_shape CHECK (status <> 'reserved'
OR (ticket_id IS NOT NULL AND payee_id IS NULL AND expires_at IS NULL AND revision_id IS NULL AND
cohort_membership_id IS NULL))`: a reservation is a ticket's base escrow for a stage it has not
reached, bound to nobody and on no refund clock, both of which it takes on only when it is held.
`ck_escrows_unbound` admits an unbound `reserved` row beside an unbound `held` one. Readers that ask
"what money is committed" count it (business archive blockers and committed balance, account closure,
project completion and its unsettled count, the public "value protected" figure, the wallet's locked
capital); readers that ask "what is the work escrow" do not. Probe: `supabase/probes/stage_prepay.sql`.

**The prepaid refund window (Decision #428).** `idx_escrows_prepaid_expiry` is a partial index on
`(expires_at) WHERE status = 'held' AND payee_id IS NULL AND expires_at IS NOT NULL` — the sweep's
queue. A hold is always on its ticket's CURRENT stage, so the clock runs only for the stage the ticket
is in; the Chain Reaction's hold into the next stage stamps its own clock only if it is unbound (in
practice it binds to the continuing payee, whose unstarted claim is then the claim TTL's). Probe:
`supabase/probes/prepaid_escrow_ttl.sql`.

**The seller's commission and the client's service fee (Decision #764; `finance-model.md` §1.1).** A
hold takes `price + bonus + service fee` in one debit. A release works out the seller's commission in
marginal brackets on what this client has already released to this seller
(`finance.client_seller_totals`), and the service fee is earned in the same proportion as the price.
A refund returns the service fee with the money.

**The deadline bonus is held with its escrow (Decision #337, ruling M7 (A); FBP DB13).** A ticket on
a project with `allow_deadline_bonuses`, whose stage (else the ticket) has a due date, holds
`price + ⌊price × deadline_bonus_bp / 10000⌋` in one hold (`finance.fn_hold_ticket_escrow`; a prepaid
later stage through `finance.fn_reserve_ticket_stage_escrow`), so a bonus is funded before it is
promised (FCA N4). A release pays `amount + bonus − commission` when the deadline was met
(`finance.fn_escrow_bonus_met`), the commission on the amount alone, and marks it `paid`; a dispute ruling
that releases the escrow does the same (Decision #795 (b)). Every other way out of `held` (a missed
deadline, a Fair Exit, a ruling that refunds or splits, any refund) gives the bonus back to the
payer fee-free through the `trg_escrows_bonus_exit` trigger (`finance.fn_refund_deadline_bonus`). A
bonus still held counts in the conservation identity's `held_escrows`. The DB12 CHECK that refused a
non-zero bonus (`ck_escrows_bonus_unfunded`) is gone with it. Probe:
`supabase/probes/deadline_bonus.sql`.

### `finance.client_seller_totals`

What each client has released to each seller, per currency (Decision #764): the position a release starts
from in the commission brackets. The client is the paying business, or the person when no business pays;
the seller is the escrow's payee, a person or a team. Counted on release only, under a row lock, by
`finance.fn_charge_escrow_fee`; a hold and a refund never move it, and money a ruling or the payee returns
takes its share back out (`finance.fn_return_released_share`). Private to the seller
(`finance-model.md` §16.5).

| Column                 | Type        | Notes                                                                |
| :--------------------- | :---------- | :------------------------------------------------------------------- |
| `client_id`            | uuid        | PK part. No foreign key: the id is a business or a person.           |
| `seller_id`            | uuid        | PK part. No foreign key: the id is a person or a team.               |
| `currency`             | char(3)     | PK part, CHECK `^[A-Z]{3}$`. A pair has one total per currency.      |
| `released_total_minor` | bigint      | `NOT NULL DEFAULT 0`, `CHECK >= 0`. The gross released, in minor units. |
| `updated_at`           | timestamptz | `NOT NULL DEFAULT now()`.                                            |

Index `idx_client_seller_totals_seller` `(seller_id, currency)` (`00004005`), the seller's own read.

### Other existing engine tables

| Table                             | Purpose                                                                                                                                                                                                                      |
| :-------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finance.payout_accounts`         | Provider payout destination (Stripe **Connect** account, Accounts v2 Express recipient); `(provider, account_id)` UNIQUE; **one active Stripe account per owner** (`uq_payout_accounts_owner_active`, partial on `status <> 'disabled'`). `owner_type` CHECKs the five-value finance owner axis. `status` ∈ `pending_verification` · `verified` · `restricted` · `disabled` — the v2 `stripe_balance.stripe_transfers` capability mapped by `payoutAccountStatusFor()`, written only by `finance.sync_payout_account` from what Stripe reports; `updated_at` is the last reconciliation. Owner-scoped. Zod `PayoutAccountSchema`. See the flagged overlap with the new `finance.payment_methods`.                                                     |
| `finance.invoices`                | Per-stage or `consolidated_monthly` invoice; `status` draft/issued/paid/overdue/void; `pdf_file_id` → `files.items`.                                                                                                         |
| `finance.invoice_line_items`      | Invoice lines; `ref_type` ∈ escrow/bonus/service_fee/platform_fee/refund/tax/on_account (`service_fee` is the client's own fee, Decision #764; `platform_fee` the seller's commission inside the price). A line for escrow a conversion funded (Decision #435) is stated in the invoice's currency at its pinned figure, beside `origin_minor` · `origin_currency` · `fx_rate` · `fx_as_of` (all four or none, `ck_invoice_line_items_origin`). Zod `InvoiceLineItemSchema`. |
| `finance.disputes`                | One contested held escrow, or one digital product line whose sale still clears (Decision #212; FBP DB21). `subject_kind` ∈ `session_seat` (the default) · `ticket_escrow` (PROJECTS EX2: `finance.open_ticket_dispute`) · `order_line`; `escrow_id` → `finance.escrows` **RESTRICT** (was CASCADE — a dispute is never deleted), NULL only on an order-line dispute; `order_line_id` → `finance.order_lines` RESTRICT (an order-line dispute's line; the table sits below `order_lines` in `00000017` so the FK is inline); `ticket_id` → `projects.tickets`, `stage_id` → `projects.project_stages` (both RESTRICT) and `claimant_side` ∈ `payer` · `payee` — a ticket case's ticket, the stage whose money it contests and the side that raised it, kept so the sides outlive a membership change (all three together, a ticket case only); `session_event_id` → `projects.session_events` (the sitting a no-show claim is about; NULL otherwise); `opened_by_profile` (the claimant); `status dispute_status` ∈ `open` · `awaiting_response` · `under_review` · `resolved_release` · `resolved_refund` · `resolved_split` (PRODUCT_MANAGEMENT §3.8); `audit` jsonb (the attendance audit's frozen snapshot); `respond_by` (the auto-escalation deadline, `dispute_response_hours`); `responded_at`, `escalated_at`; `review_by` (the review SLA — stamped `now + dispute_review_hours` (72) by every door into `under_review`; a target, never a ruling: past it the sweep only alerts ops and the operators) and `review_alerted_at` (the last overdue alert, at most once a day per case); `resolved_by` → `auth.users` (NULL when the platform's audit or the money's own path settled it); `payee_share_bp` (1–9999, a split ruling only); `settlement` jsonb (`payee_minor` · `fee_minor` · `refund_minor` · `currency`, or `deferred` / `by_fact`; a ticket case adds `window` (`held` · `pending`), `offer_id` when settled by agreement, and `fee_returned_minor` when a pending-window ruling gave the fee back); `updated_at`, `resolved_at`. CHECKs: `ck_disputes_resolved_at` (resolved ⇔ `resolved_at`), `ck_disputes_split_share` (split ⇔ `payee_share_bp`), `ck_disputes_awaiting_deadline`, `ck_disputes_review_deadline` (`under_review` ⇒ `review_by`), `ck_disputes_subject` (an order-line dispute names its line and no escrow; every other names an escrow and no line; a ticket case, and only it, names its ticket, stage and side), `ck_disputes_order_line_split` (a product dispute is never split). One LIVE dispute per escrow (`uq_disputes_escrow_live`); one dispute per order line, ever (`uq_disputes_order_line`); `idx_disputes_review_by` (partial, `under_review`) serves the sweep and the operator queue; `idx_disputes_ticket` (partial) the move and claim guard and the board's tag. Never deleted, terminal once resolved (`trg_disputes_immutable`, `trg_disputes_no_truncate`). Written only by the definers in `00001260` (`finance.open_order_line_dispute` and `finance.open_ticket_dispute` among them) and `projects.claim_session_no_show`. Zod `DisputeCaseSchema` / `DisputeSummarySchema` / `DisputeQueueSchema` (`packages/types/finance/disputes.ts`). |
| `finance.dispute_messages`        | A dispute's statements (the Evidence Vault, append-only — `trg_dispute_messages_immutable`): `sender_user_id`, `party` ∈ `claimant` · `respondent` · `operator`, `body`. Written only by `finance.respond_to_dispute`. `dispute_id` → RESTRICT. |
| `finance.dispute_offers`          | A ticket case's Phase-1 offers (PROJECTS EX2, Decision #548 ruling 3): `dispute_id` → RESTRICT, `proposed_by` → `auth.users`, `party` ∈ `claimant` · `respondent`, `payee_share_bp` 0–10,000 (the freelancer's share; 0 a refund, 10,000 a release), `note` (≤ 1,000), `created_at` (`clock_timestamp()`, so two offers one transaction writes keep their order), `accepted_at` / `accepted_by` (together; never the proposer). The newest offer on a live case stands. `idx_dispute_offers_dispute`; one accepted per case (`uq_dispute_offers_accepted`). RLS on with no client policy: read through `finance.get_dispute`, written only by `propose_dispute_offer` / `accept_dispute_offer`. Append-only but for the one acceptance stamp (`trg_dispute_offers_immutable`). Projection-only in Zod (`DisputeOfferSchema`, `disputes.ts`). |
| `finance.dispute_evidence`        | The Evidence Vault's files (Decision #212): `dispute_id`, `message_id` (the statement it was filed with), `file_id` → `files.items` RESTRICT (the sender's own uploaded file), `submitted_by`; `(message_id, file_id)` UNIQUE. Append-only (`trg_dispute_evidence_immutable`); a filed file cannot be soft-deleted while its dispute is live (`trg_files_items_guard_evidence`), and `files.fn_can_read` opens it to the dispute's parties and operators. |
| `finance.dispute_vaults`          | A ticket case's Evidence Vault (PROJECTS EX3, #548 (6)): `dispute_id` PK → `finance.disputes` RESTRICT, `manifest` jsonb (the terms, escrows, history, submissions with their files' hashes, and the stage's rooms' messages at raise; `finance.fn_dispute_vault_manifest`), `sha256` (hex SHA-256 of `manifest::text`), `status` `pending` → `ready` (the files' bytes copied to `evidence/vault/{dispute_id}/`), `object_prefix`, `created_at`. Written only by `finance.open_ticket_dispute` in the raise's own transaction; immutable (`trg_dispute_vaults_immutable`: only `pending` → `ready`, never deleted). RLS on, no client policy: read through `finance.get_dispute_vault`. Never purged (⚖️ readiness/counsel-brief.md E2.5). |
| `finance.spending_limits`         | **Per-member spending ENVELOPE** on a pooled wallet: `wallet_id`,`member_user_id`,`cap_cents`,`per_transaction_cents`,`period_interval` (weekly/monthly/total),`spent_cents`,`resets_at`. `cap_cents` is **nullable since 2026-09-28** (`CHECK (cap_cents IS NULL OR cap_cents >= 0)`): `NULL` = no rolling ceiling, a policy somebody set — distinct from no row (no envelope) and from `0`. `per_transaction_cents` (nullable) caps one purchase independently of the rolling cap. Enforced atomically by `finance.fn_check_spending_limit`. This IS the "spending caps" model — formalised, not duplicated. |
| `finance.contribution_agreements` | Team member's `percent_bp` split share (`0–10000`) + `held` (an immovable stake the rebalancer never touches); `(team_id, member_user_id)` UNIQUE. **The ONE home of a member's payout share** (`org.team_members.default_split_share` was removed). A team's stakes total exactly **10000 or 0**, enforced at commit by the deferred constraint trigger `trg_contribution_agreements_total` (`finance.fn_assert_team_split_total`, `23514`). Written by `org.create_workspace` (owner 10000), invitation acceptance (0), `org.fn_rebalance_departed_stake` and `finance.save_team_split`. `team_id` → `org.teams` and `member_user_id` → `org.users_public` are both **RESTRICT** (was CASCADE; Decision #336, ruling Q0.2 (c); #614): a team or person holding a stake row is never deleted, and a departed member's stake stays at 0. |
| `finance.payout_splits`           | The per-member amounts recorded at each team escrow release. `escrow_id` → `finance.escrows` and `member_user_id` → `org.users_public` are both **RESTRICT** (was CASCADE; ruling Q0.2 (c), #614): what each member was paid outlives any delete of the escrow or the member. |
| `finance.ratings`                 | **Reserved** (Decision #489): a legacy post-project ratings table nothing reads or writes; reviews live in the `reviews` schema and Standing reads them there. Kept under the Additive Rule, never dropped without the owner's OK. |
| `finance.subscriptions`           | Profile subscription plan/status.                                                                                                                                                                                            |

---

## 2. Multi-currency & FX (additive — `20260723090000`)

### `finance.fx_rates`

Append-only historical FX observations. `rate` is the multiplier
`amount_quote = amount_base * rate`. A snapshotted `(fx_base, fx_as_of)` on a transaction/escrow
reproduces the exact rate used at commit.

| Column     | Type           | Notes                                                        |
| :--------- | :------------- | :----------------------------------------------------------- |
| `base`     | char(3)        | ISO-4217 base (e.g. GBP).                                    |
| `quote`    | char(3)        | ISO-4217 quote.                                              |
| `rate`     | numeric(20,10) | `CHECK > 0`.                                                 |
| `as_of`    | timestamptz    | Observation instant.                                         |
| `provider` | text           | Rate source (`stripe`/`ecb`/…; `XXXX-XXXX` in placeholders). |
| UNIQUE     | —              | `(base, quote, as_of)`.                                      |

**Seeded floor (`00005050_seed_reference_data.sql`).** A baseline observation for every supported
display currency ships as reference data (`provider = 'seed'`, a FIXED `as_of`, never `now()`, so a
reset is reproducible) — a from-scratch database can resolve any display currency immediately
instead of silently rendering unconverted origin amounts. Its GBP-based rows also name the currencies
the feed must quote (`finance.fn_fx_feed_currencies`).

**The hourly feed (FBP DB17; #577).** `finance.record_fx_rates` (service role, the `finance-fx-hourly` job)
appends all 12 GBP-based rates at the provider's `as_of`, or none (Functions.md §The daily rate feed);
the newest `as_of` wins over the floor.

**Readers use the GBP-based rows only.** `FxService` (`@server/services/finance/FxService.ts`) reads
`base = 'GBP'` through `finance.v_fx_rates_current` (each pair's newest row in one query, FA C20;
Functions.md §Views), caches per base for 15 minutes, derives a QUOTE → GBP multiplier as 1 / rate
(`resolveRate`) and reports `provider`/`asOf`, so a seeded or stale rate is always distinguishable from
a live one; `finance.quote_fx_conversion` pivots every pair through GBP. The seed's inverse rows
(QUOTE → GBP) are read by no conversion: `org.fn_supported_display_currency` only checks that a
sign-up's currency hint has a row both ways.

> The FX **snapshot columns** on `finance.transactions` and `finance.escrows` are listed with those
> tables above. `fx_base` carries `DEFAULT 'GBP'` so a stamped `fx_rate` is never orphaned from the
> currency it was quoted against; both snapshots are **immutable once written** — a statement or
> invoice reprints the rate that was actually applied, never today's. **Store-in-origin is already
> satisfied everywhere** — every priced entity already carries a `currency` (`finance.*`,
> `projects.projects`, `projects.tickets`/`project_stages` via the project,
> `marketplace.service_blueprints`), so **no** currency column is added to a priced entity here. The
> FX economics are ruled (Decision #337, ruling M5 (d); Decision #435): mid-market plus a disclosed
> margin, paid by whoever converts, through the two tables below.

### `finance.fx_quotes` (Decision #435)

A locked conversion price: what `to_minor` of `to_currency` costs in `from_currency`. Written only by
`finance.quote_fx_conversion`, for the account that pays; frozen once written except that `consumed_at`
is set once (`trg_fx_quotes_guard`, `PL403` otherwise); executed at most once by
`finance.fn_execute_fx_quote`. RLS: the owning account reads it (`fn_owner_visible`). Zod
`FxConversionQuoteSchema` (`ledger.ts`).

| Column                          | Type                     | Notes |
| :------------------------------ | :----------------------- | :---- |
| `owner_type`,`owner_id`         | text,uuid                | The paying account (the five-value finance owner axis). |
| `purpose`                       | text                     | `checkout` · `escrow_lock` · `funding`. |
| `ref_table`,`ref_id`            | text,uuid                | What it prices: `baskets` for a checkout; `project_stages` · `tickets` · `revisions` for a card lock or a wallet funding (`ck_fx_quotes_ref`: both or neither). |
| `from_currency`,`to_currency`   | char(3)                  | ISO codes, different (`ck_fx_quotes_pair`), both in `settlement_currencies`. |
| `to_minor`                      | bigint                   | `CHECK > 0`. The seller-currency amount it delivers, exactly. |
| `principal_minor`               | bigint                   | `CHECK > 0`. The mid-market cost, truncated (Decision #187). |
| `spread_bp`,`spread_minor`      | integer,bigint           | The margin: the higher of the two currencies' `fx_spread_bp`, and `⌊principal × bp ÷ 10000⌋`. |
| `from_minor`                    | bigint                   | What the payer is charged: `principal_minor + spread_minor` (`ck_fx_quotes_charge`). |
| `from_rate`,`to_rate`           | numeric(20,10)           | The platform-base (GBP) rates of both currencies (1 for the base itself). |
| `mid_rate`                      | numeric(20,10)           | `to_rate ÷ from_rate`, rounded to 10 places: one `from_currency` in `to_currency`. Display and snapshot only; the arithmetic uses the two base rates. |
| `rate_as_of`,`rate_provider`    | timestamptz,text         | The older of the two observations (the freshness rule judges it) and their source. |
| `created_by`                    | uuid                     | FK → `auth.users` (RESTRICT). |
| `created_at`,`expires_at`       | timestamptz              | `expires_at` = `created_at` + `fx_quote_ttl_minutes` (`ck_fx_quotes_window`). A card payment started on a quote is honoured after it. |
| `consumed_at`                   | timestamptz              | Set once, by the conversion that used it. |

### `finance.fx_conversions` (Decision #435)

One executed conversion, append-only for every role (`trg_fx_conversions_append_only`,
`trg_fx_conversions_no_truncate`, `PL403`). RLS: the owning account reads it. Zod `FxConversionSchema`.

| Column                           | Type                  | Notes |
| :------------------------------- | :-------------------- | :---- |
| `kind`                           | text                  | `purchase` (executes a quote), `unwind` (returns a refunded share of escrow a purchase funded) or `own_wallet` (an account converts its own Available money into its own wallet in another currency, FBP DB18). |
| `quote_id`                       | uuid                  | FK → `finance.fx_quotes` (RESTRICT), UNIQUE: a quote executes once. Purchases only; an `own_wallet` conversion is priced as it executes and has none. |
| `parent_id`                      | uuid                  | FK → `finance.fx_conversions` (RESTRICT): the purchase an unwind reverses. |
| `owner_type`,`owner_id`          | text,uuid             | The account converting. |
| `from_wallet_id`                 | uuid                  | FK → `finance.wallets` (RESTRICT). The source wallet; `NULL` on an unwind, whose money comes out of the refunded escrow. |
| `to_wallet_id`                   | uuid                  | FK → `finance.wallets` (RESTRICT). A purchase's target is the wallet the escrow holds debit (`fn_person_wallet_type` for a person); an unwind's is the purchase's source wallet. |
| `from_currency`,`to_currency`    | char(3)               | The direction of this movement. |
| `from_minor`,`principal_minor`,`spread_bp`,`spread_minor` | bigint,bigint,integer,bigint | `from_minor = principal_minor + spread_minor` (`ck_fx_conversions_charge`); an unwind carries no margin. |
| `to_minor`                       | bigint                | What arrived. |
| `rate_base`,`mid_rate`,`rate_as_of` | char(3),numeric,timestamptz | The pair stated the purchase's way round on both kinds: one `rate_base` (the payer's currency) bought `mid_rate` of the other. |
| `ref_table`,`ref_id`             | text,uuid             | What it paid for (`orders`, `inbound_payments`, `project_stages`, `tickets`, `revisions`) or, on an unwind, the refunded escrow (`escrows`). |
| `created_at`                     | timestamptz           | `clock_timestamp()`. |

`ck_fx_conversions_kind` holds each kind to its shape. For the per-currency conservation identity
(`finance.v_conservation_identity`, DB16): a purchase's or an own-wallet conversion's `principal_minor`
is external-out of `from_currency`, its `spread_minor` revenue, its `to_minor` external-in to
`to_currency`; an unwind's `from_minor` is external-out of the escrow's currency and its `to_minor`
external-in to the payer's. An `own_wallet` row has no quote and no parent, a source wallet that is not
its target, and `rate_base = from_currency` (`ck_fx_conversions_kind`).
`finance.v_fx_conversion_reconciliation` (`00003004`) lists every conversion whose ledger legs or
funded escrows do not add up (an own-wallet conversion's three legs included), `finance.v_fx_exposure`
the open converted escrow per currency pair, and `finance.v_fx_own_conversion_net` (FBP DB18 step 4) what
accounts converted between their own wallets per currency: `converted_in_minor`, `converted_out_minor`,
`margin_minor` and `net_minor` (in − out − margin), the treasury's read for rebalancing the Stripe
balances, an ops act, shown on `/admin/ledger`'s Conversions section through
`finance.get_ledger_health()` (all service role only).

---

## 3. KYC / KYB verification (additive — `20260723091000`)

### `finance.verification_cases`

The auditable identity/business verification trail. **No PII** — only opaque provider references.

| Column         | Type                 | Notes                                                     |
| :------------- | :------------------- | :-------------------------------------------------------- |
| `subject_type` | text                 | `freelancer`/`business`/`enterprise`/`user`.            |
| `subject_id`   | uuid                 | The verified entity.                                      |
| `kind`         | text                 | `kyc` (individual) or `kyb` (business).                   |
| `status`       | `finance.kyc_status` | `unverified`/`pending`/`verified`/`rejected`/`expired`.   |
| `tier`         | smallint             | 1 Basic / 2 Verified / 3 Business (`CHECK 1..3`).         |
| `provider`     | text                 | `stripe_identity` / `stripe_connect` / …                  |
| `provider_ref` | text                 | External verification-session / account id (`XXXX-XXXX`). |

**Denormalised caches (additive columns):** `org.freelancer_profiles` gains
`kyc_status`,`kyc_tier`,`kyc_verified_at`,`payout_ready`,`identity_provider_ref` (KYC); and
`org.business_profiles` gains `kyb_status`,`kyb_verified_at`,`kyb_provider_ref` (KYB) — documented
in [`../org/Tables.md`](../org/Tables.md). ⚠️ **Distinct from email verification**
(`org.user_emails.verified_at`, migration 0312). Enterprises keep their own
`org.enterprise_verification_level` (0314). The gating rule (freelancer onboarding gate; clients
exempt; business KYB to operate the pooled wallet) is in `finance-model.md` §KYC/KYB Gating.

---

## 4. Payment methods & money-movement (additive — `20260723092000`)

Card data is **Stripe-owned** and never stored — only an opaque `external_ref` + safe display
fragments (`brand`, `last4`).

| Table                      | Purpose & key columns                                                                                                                                                                                                                                                           |
| :------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `finance.payment_methods`  | Unified funding + payout registry. `owner_type`/`owner_id`, `method_role` (`funding`/`payout`/`both`), `external_ref`, `is_default_funding`/`is_default_payout`. ⚠️ overlaps the existing `finance.payout_accounts` (Connect payout account) — reconcile (root `CLAUDE.md` §8). |
| `finance.deposit_rules`    | Recurring deposit / standing instruction: `wallet_id`, `source_method_id`, `amount_cents`+`currency`, `interval` (weekly/monthly/below_floor), `next_run_at`, `active`, `failure_count`, `last_error`, `created_by` (who authorised the charge), `archived_at` (set once by `update_deposit_rule(p_archive)`; CHECK an archived rule is inactive). Never deleted. Wallet, currency, card and interval never change (`trg_deposit_rules_immutable`). |
| `finance.payout_schedules` | A standing withdrawal per owner and currency (`(owner, currency)` UNIQUE): `owner_type`/`owner_id`, `mode` (manual/scheduled_weekly/scheduled_monthly/threshold; CHECK a threshold schedule has `threshold_cents`), `threshold_cents`, `destination_method_id`, `next_run_at` (the next Monday or 1st, 00:00 UTC; NULL for manual and threshold), `active`, `created_by` (the author every run withdraws as; re-stamped on each save), `last_run_at`, `last_error`, `failure_count` (refusals in a row; the third sets `active` false). `instant` is reserved: Instant Payouts are **Planned** (Decision #337, ruling P3) and the door refuses it. Written only by `finance.save_payout_schedule` and the scheduler (`fn_claim_due_payout_schedules`); never deleted (manual is the off switch). |
| `finance.income_smoothing` | AI "Income Smoother" enrolment: `user_id`, `enrolled`, `target_monthly_cents`, `fee_bp` (~0.5%), `eligibility_met`. `(user, currency)` UNIQUE. Eligibility numbers in `finance-model.md` §Money-Movement Rules.                                                                 |
| `finance.wallet_pots`      | An **earmark** inside a wallet (Decision #337, ruling M6): `wallet_id`, `purpose` (tax/savings/goal/general, or `promotion`, which only the promotion doors write, Decision #770), `name` (CHECK ≤ 120 characters, as `WalletPotSchema` says; FA Z5), `balance_cents` (the part of the wallet's balance it earmarks), `currency` (the wallet's), `auto_allocate_bp` (the share of each matured income credit it earmarks — the tax-pot auto-set-aside; Σ over a wallet's active pots ≤ 10000, `finance.save_wallet_pot`), `goal_cents` (optional target, `> 0`; never a cap), `active` + `archived_at` (archived once, only empty: `ck_wallet_pots_archived`, `ck_wallet_pots_archived_empty`), `created_at` (`clock_timestamp()`: a recovery shrinks pots newest first). Never deleted. Written only by the pot doors (`00001240` §9) and `fn_wallet_debit`'s recovery. |
| `finance.pot_movements`    | A pot's **append-only ledger** (`trg_pot_movements_append_only` / `_no_truncate`, `PL403`): `pot_id`, `wallet_id`, `direction` (`in`/`out`), `amount_cents` (> 0), `currency`, `reason` (`allocation` · `move_in` · `move_out` · `recovery`; `ck_pot_movements_direction` ties each to its direction), `ref_table`/`ref_id` (`transactions` + the matured credit for an allocation, the chargeback or refund debit for a recovery — `ck_pot_movements_ref`), `balance_after_cents` (the pot's balance after the row), `actor_user_id` (who moved it; `NULL` for the engine's rows; `ON DELETE RESTRICT`), `created_at` (`clock_timestamp()`). Σ in − Σ out = the pot's balance (`finance_invariants.sql` §4). `uq_pot_movements_allocation (pot_id, ref_id) WHERE reason = 'allocation'`: one earmark per pot per credit. Clients read it with the wallet (`fn_can_view_wallet`) and never write it. |

---

## 5. Vault governance (additive — `20260723093000`)

| Table                       | Purpose & key columns                                                                                                                                                                                                                                                                                                                           |
| :-------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finance.vault_permissions` | Capability **grants** (not a single role) on a shared wallet: `wallet_id`, `member_user_id`, `capabilities finance.vault_capability[]` (view/add_funds/spend/distribute/withdraw/manage_members/manage_billing/**approve_spend**). `(wallet, member)` UNIQUE. **A PROJECTION since 2026-09-28**, not a hand-maintained authority: written only by `org.fn_sync_vault_permissions` — called explicitly on every membership, role and override change and on every team/business wallet insert, and **backstopped by triggers** on `org.team_members` / `org.business_members` (role, status, overrides) and `org.team_roles` / `org.business_roles` (capabilities, base preset), so a write path that forgets the call cannot leave a stale grant (Decision #226 (e)) (the mapping is in [`../org/Functions.md` §7](../org/Functions.md#-the-workspace-console-00001020)). A non-member's row is kept, projected to `'{}'`. `wallet_id` → `finance.wallets` and `member_user_id` → `org.users_public` are both **RESTRICT** (was CASCADE; Decision #336, ruling Q0.2 (c); #614). This resolves the former overlap flag with the retired `org.business_permission` / `org.team_permission` enums. |
| `finance.split_rules`       | Team smart-split **ruleset template**: `team_id` (→ `org.teams` **RESTRICT**, was CASCADE; Decision #336, ruling Q0.2 (c); #614), `rule_type` (co_op/finders_fee/benevolent_dictator), `vault_bp` (Team Vault cut, taken first), `finder_user_id` (→ `org.users_public` SET NULL: the rule outlives its finder) + `finder_bp`. Resolves into the per-member `finance.contribution_agreements`. Deterministic remainder rounding: leftover minor unit → Team Vault. **One ACTIVE rule per team** — `uq_split_rules_team_active` (unique, `WHERE active`; was a plain index), because `finance.fn_team_split_plan` reads "the" rule. No active rule = co-op with no vault cut. Written only by `finance.save_split_rule` ([Functions.md](Functions.md)), which retires the active row (`active = false`, kept) and inserts the new one; benevolent_dictator stores `vault_bp = 10000`. No client write grant. |
| `finance.spend_approvals`   | Over-cap / over-threshold second-approver queue: `wallet_id`, `requested_by`, `amount_cents`+`currency` (what it was filed for), `reason` (CHECK ≤ 2000 characters, as `SpendApprovalSchema` says; FA Z5), `ref_table`/`ref_id` **NOT NULL** (CHECK `ref_table` ∈ `baskets` · `tickets` · `project_stages` · `revisions` · `invoices` · `transfers` — `transfers` names the destination wallet), `status` (pending/approved/rejected/expired/withdrawn — `withdrawn` is the requester taking it back, Decision #246), `approver_user_id`, `decided_at` (when it left `pending` by somebody's act: a decision, or the requester's withdrawal; a lapse stamps nothing), `expires_at`, `consumed_at` + `consumed_ref_table`/`consumed_ref_id` (stamped once, by `finance.fn_redeem_spend_approval`, in the spending transaction; CHECK: all three set together and only on an `approved` row). Filed by `finance.request_spend_approval` (currency = the wallet's, `expires_at = now() + 7 days`), decided by `finance.decide_spend_approval` (needs `approve_spend`), withdrawn by its requester through `finance.withdraw_spend_approval` (CHECK `spend_approvals_withdrawn_check`: a `withdrawn` row names no approver and carries `decided_at`), spent by the spend gate. Indexes: `uq_spend_approvals_pending_ref` (one `pending` row per `(wallet_id, ref_table, ref_id)`), `idx_spend_approvals_redeemable` (approved and unconsumed). No client INSERT — see [Policies.md](Policies.md). |
| `finance.ledger_audit`      | Immutable who/when/amount trail for vault money moves: `wallet_id`, `actor_user_id`, `action finance.vault_action` (add_funds/spend/distribute/withdraw/transfer), `amount_cents`+`currency`, `metadata`. ⚠️ overlaps `security.audit_logs` (general) — kept separate for the amount-typed wallet-scoped read; reconcile (root `CLAUDE.md` §8). |

---

## 6. Statements, fund states, settlement (additive — `20260723094000`)

| Table / object                    | Purpose & key columns                                                                                                                                                                                                                                                                                                      |
| :-------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finance.pending_releases`        | One earned credit inside the safety window (Decision #191). Source: exactly one of `escrow_id` (a release, team share, fair-exit or seat payout) or `order_id` (a product sale), `ck_pending_releases_one_source`; all FKs `ON DELETE RESTRICT`. `wallet_id`, `reason` (the ledger reason the maturing credit is written with), `amount_cents`+`currency`, `recovered_cents` (taken back by a lost chargeback, `0 ≤ … ≤ amount_cents`), `released_at`, `available_at` (= `released_at` + `pending_release_days`, or the seller's Standing `clearing_days` when the client pressed Approve, Decision #764), `state finance.fund_state` (`pending` in the window; `on_hold` while a card dispute against the payment that funded it is open, Decision #337 ruling M3, FBP DB6, or while a buyer's product report on its sale stands, FBP DB21; `available` once closed, with `matured_at`, and `transaction_id` naming the credit unless a chargeback emptied it). `hold_chargeback_id` → `finance.chargebacks` (RESTRICT): the card dispute that last froze the row, kept once it resolves; `hold_dispute_id` → `finance.disputes` (RESTRICT): the product dispute that froze it (FBP DB21), kept likewise; `ck_pending_releases_hold_case` requires one of the two on every `on_hold` row; `idx_pending_releases_hold` and `idx_pending_releases_hold_dispute` (partial, not null). Still pending = `amount_cents − recovered_cents` over `state = 'pending'`; on hold, the same over `state = 'on_hold'`. |
| `finance.statements`              | Monthly consolidated statement: one per wallet and calendar month (UTC), issued on the 1st; a business's invoices run on its `billing_day` instead (FDD X12): `owner_type`/`owner_id`, `period_start`/`period_end`, `opening`/`closing`/`total_in`/`total_out`/`total_fees` cents, `status` (draft/issued/final), `pdf_file_id`. Complements per-payout `finance.invoices`. `(owner, period_start, currency)` UNIQUE. |
| `finance.chargebacks`             | The Stripe dispute case a negative ledger line references: `wallet_id`/`transaction_id`/`escrow_id`, `provider_ref`, `amount_cents`+`currency`, `status` (opened/under_review/won/lost/refunded). **One row per processor dispute** (`uq_chargebacks_provider_ref`, partial). Written by `finance.record_dispute_opened` from the `charge.dispute.created` webhook, which also freezes the escrows the disputed payment funded (`held` → `disputed`) — or by whichever dispute event arrives first (`finance.fn_open_chargeback`, audits/finance.md H4). `funds_withdrawn_at` / `funds_reinstated_at` record Stripe's `charge.dispute.funds_withdrawn` / `funds_reinstated` (no ledger move; `finance.record_dispute_updated`, which also writes `under_review`); `resolution_note` says what a human must know about how it closed — a dispute closed before it was reported opened, or an escrow left `disputed` because its ticket was funded again meanwhile (`finance.record_dispute_closed`). `payment_intent` (CHECK `^pi_…`) is the disputed charge's PaymentIntent, written by `fn_open_chargeback`, so `finance.begin_card_refund` refuses a payment with an open case (FBP MR3; `idx_chargebacks_payment_intent`). Zod `ChargebackSchema`. |
| `finance.idempotency_keys`        | Retries never double-move money: `key` (PK), `scope`, `request_hash`, `status`, `response`, `expires_at`. **Definer-only** (RLS on, no policy). Scopes in use: `transfer:<uid>` / `distribute:<uid>` (wallet movements), `card_payment:<uid>` (a card payment attempt, Decision #125) and `stripe.webhook` (key `stripe:<evt_id>`, one row per processed Stripe event, its `response` holding the outcome — `applied` · `replayed` · `unmatched` · `ignored` — for reconciliation, kept 30 days). A card settlement that cannot be credited yet deletes its claim instead (`finance.fn_release_stripe_event`, Decision #200), so Stripe's retry is processed rather than replayed. |
| `finance.payouts`                 | One attempt to move money OUT of a wallet: `wallet_id`, `destination_method_id`, `schedule_id`, `amount_cents`+`currency`, `status finance.payout_status` (pending/paid/failed/cancelled), `instant`, `provider`/`provider_ref` (the Stripe Transfer id), `transaction_id` (the ledger debit — `NULL` while in flight and forever on a failure), `failure_reason`, `initiated_at`/`settled_at`; after the transfer (Decision #202) `destination_account` (the `acct_…` it is sent to, fixed at begin), `reversed_cents` (what `transfer.reversed` returned), `bank_status` (`paid`/`failed`/`canceled`, the connected account's own bank payout; `canceled` from `payout.canceled`, spelled as Stripe spells it) with `bank_payout_ref`/`bank_failure_code`/`bank_status_at`, and the stale sweep's lease `swept_at`/`sweep_attempts`. CHECKs: a reason only on a failure; `paid`/`reversed` ⇔ `settled_at`; `0 ≤ reversed_cents ≤ amount_cents`; `reversed` ⇔ `reversed_cents = amount_cents`; a bank status only on a sent payout, a failure code only on a failed one. **One payout per processor transfer** (`uq_payouts_provider_ref`, partial) — `finance.record_transfer_created` binds a `transfer.created` event to the payout its metadata names only when destination, amount and currency agree. Indexes `idx_payouts_pending_initiated` (the sweep) and `idx_payouts_bank_payout_ref`. Zod `PayoutSchema`. |
| `finance.v_wallet_reconciliation` | **View.** Internal self-consistency: `balance_cents` vs the running ledger sum → `drift_cents` (must be 0). External Stripe-balance reconciliation is an ops job (`SYSTEM_ARCHITECTURE.md` §Integration Blueprints). Exposed to `service_role` only.                                                                       |
| `finance.v_wallet_drift` | **View** (FBP DB16). Every wallet that disagrees with its ledger now: ledger-sum drift, a newest `balance_after_cents` that is not the balance, pot drift, or pots earmarking more than the balance. The one predicate `fn_reconcile_wallets` (nightly log) and `get_ledger_health` (open drift on `/admin/ledger`) both read. Exposed to `service_role` only. |
| `finance.v_conservation_identity` | **View** (FBP DB16; Decision #337, ruling M2 (A)). One row per currency: Σ external in − Σ external out (`external_minor`) against Σ held + Σ fees − Σ losses (`accounted_minor`), every term a column, `imbalance_minor` = accounted − external (0 while money is conserved). External terms come from `inbound_payments`, `orders`, `fx_conversions`, `payouts`, `chargebacks` and `invoices`, never from ledger rows; held is wallets + escrows not yet released or refunded (`reserved` included) + unmatured pending releases. Checked nightly by `fn_check_conservation`; terms in `Functions.md`. Exposed to `service_role` only. |
| `finance.v_ops_unledgered_payments` | **View** (Decision #200). Every settled card payment (`succeeded` / `settled_unapplied`) without the ledger credit it is: `problem` = `no_ledger_row` (no `transaction_id`) or `ledger_row_mismatch` (the linked row is not this payment's `credit` of `amount_received_cents` into its `wallet_id`). Plus every payment Stripe settled in an amount / currency that does not match it — `problem` = `settlement_mismatch` — or for a business that was archived by the time it settled — `problem` = `business_archived` (nothing credited: an archived business takes no money in, Decision #248 (k)) — read from the completed `stripe.webhook` claim whose outcome carries that `reconciliation` marker, listed while the payment is still unsettled — `requires_payment`, `processing` or `failed` (not final: a success after a declined attempt is held with the row still reading `failed`) — until a human settles or closes it. Columns: `payment_id`, `status`, `purpose`, `wallet_id`, `created_by`, `provider_ref`, `amount_cents`, `amount_received_cents`, `currency`, `transaction_id`, `unapplied_reason`, `succeeded_at`, `problem`, `stripe_event_id`, `reported_amount_cents`, `reported_currency` (the last three set for the reconciliation rows only — what Stripe reported). The first two problems are empty while the `inbound_payments` CHECKs and `settle_card_payment` hold. Exposed to `service_role` only. |

---

## 7. Subscriptions, plans & entitlements (additive — `20260724112000` / `20260724113000`)

The **PAID ladder**. Zod SSOT: `packages/types/finance/plans.ts` + `entitlements.ts`.

> **The three axes** (`finance-model.md` §1.1). **Execution capacity** — how much work a freelancer
> may hold concurrently — is **never monetised**, and nothing caps it (Decision #769).
> Only **distribution** (outbound proposals) and **marketplace footprint** (live
> public projects, published listings, entities owned, seats, promoted placement) are tiered.
>
> **And a plan can never buy reputation.** Nothing in these tables writes to `org.entity_standing`.
> The two ladders stack — earn it, or accelerate it — but a rung is never for sale.

| Table                                | Purpose & key columns                                                                                                                                                                                                                                                                                                |
| :----------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finance.plans`                      | The catalogue: `code` (UNIQUE), `audience`, `tier`, `price_cents`+`currency` (the monthly headline, equal to the plan's active monthly `plan_prices` row), `billing_interval`, `is_custom_priced`, `per_seat_cents` + `included_seats` (seat pricing: `included_seats` come with the price, each further seat costs `per_seat_cents` a month; on a business plan a seat is a manager; CHECK `ck_plans_seat_pricing`: both or neither), `is_default` (one per audience — partial UNIQUE index), `provider_price_ref`. Seeded with the 9 plans below. |
| `finance.plan_prices`                | One price per plan and billing interval (SBP S2; Decision #252, ruling S2): `plan_id` FK (RESTRICT), `billing_interval` (monthly/annual; CHECK `ck_plan_prices_interval` — `custom` is a contract, never a price row), `price_cents` (NULL = not offered), `currency`, `provider_price_ref` (the Stripe Price, SBP S4), `seat_price_ref` (the Stripe Price of each seat past `included_seats`, billed as a quantity; NULL on a plan that bills no seats; Decision #618 (3)), `is_active`, `created_at`/`updated_at`. Partial UNIQUE `uq_plan_prices_plan_interval_active` `(plan_id, billing_interval) WHERE is_active`; a retired price stays, inactive. `finance.plans.price_cents` stays the monthly headline; the seed writes both and probe `agency_plan.sql` holds them equal. |
| `finance.plan_entitlements`          | What a plan grants: `entitlement_key`, `kind` (limit/flag), `limit_value`, `is_unlimited`, `flag_value`, `scaling` (none/standing_base/standing_bonus), `multiplier_bp`. `(plan, key)` UNIQUE.                                                                                                                       |
| `finance.subscriptions` _(extended)_ | The 0009 skeleton gained `subject_type`/`subject_id`, `plan_id` FK, `state`, `billing_interval`, `current_period_start`/`_end`, `cancel_at_period_end`, `trial_ends_at`, `seats`, `price_cents`+`currency`, `provider`/`provider_ref`, `created_at`/`updated_at`. Partial UNIQUE: one live subscription per subject. |
| `finance.subscription_events`        | Billing audit trail: `event_type` (started/upgraded/downgraded/renewed/payment_failed/paused/resumed/cancelled/expired), `from_plan_id`/`to_plan_id`, `amount_cents`, `provider_ref` (since SBP S4 the Stripe event id that wrote it; `reason` the event type or the invoice).                                                                                                                                |
| `finance.subscription_invoices`      | A plan's paid subscription invoice (SBP S4; Decision #618 (2)): `subscription_id` (RESTRICT), `subject_type`/`subject_id`, `invoice_ref` (`in_…`, UNIQUE), `payment_intent_ref` (`pi_…`, what the Stripe reconciliation matches), `amount_minor` (> 0, gross) + `currency`, `billing_reason`, `livemode`, `paid_at`. Written once per invoice by `finance.apply_subscription_event`, which posts it to the journal (debit `stripe_platform_cash`, credit `subscription_revenue`) in the same transaction; definer-only (RLS on, no client policy). Indexes `idx_subscription_invoices_subject`, `idx_subscription_invoices_payment_intent`. |
| `finance.entitlement_grants`         | Manual overrides (comps, trials, negotiation): `entitlement_key`, `limit_value`/`is_unlimited`/`flag_value`, `reason`, `granted_by`, `starts_at`/`expires_at`. A grant may only **raise** an effective limit, never lower it — a misconfigured comp can never suffocate a paying subject.                            |
| `finance.standing_commission_tiers`  | The marketplace commission per `org.standing_levels.level`: 8% at every rung (Decision #764), so a rung's rewards are clearing days and earned placements, never a lower commission. `platform_fee_bp` is `NULL` at every rung: the stage commission does **not** taper with Standing.                                                                                                       |
| `finance.negotiated_rates`           | The one contract flex of the stage commission: `subject_type` (business/enterprise/team), `platform_fee_bp`, optional `marketplace_commission_bp`, `minimum_volume_cents`, `contract_ref`, `approved_by`, `starts_at`/`ends_at`, `status`. Explicit, admin-approved, time-boxed — never an implicit consequence of holding a plan. A buyer's row sets the one flat commission its escrows are charged, in place of the published brackets and their minimum (Decision #764); a team's (an Agency's) sets the commission on its own product sales and its payer fee when it buys (Decision #252, ruled 2026-10-31). |
| `finance.allowance_periods`          | Metered distribution, one live row per `(subject, key, period_start)`: `granted_units`, `consumed_units`, `base_units`, `standing_bonus_units`, `buffer_units`, `buffer_cap`, `buffer_refreshed_at`.                                                                                                                 |
| `finance.allowance_ledger`           | Append-only consumption record behind "42/50 used this week": `period_id`, `units` (negative = refund), `reason`, `ref_table`/`ref_id`.                                                                                                                                                                              |

### The seeded plans

| Code                | Audience     | Price              | Notes                                                                                                                                               |
| :------------------ | :----------- | :----------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- |
| `individual_free`   | individual   | £0                 | The universal baseline. A freelancer is a superset of a client, so this carries the full buyer baseline too — there is **no separate client plan**. |
| `individual_pro`    | individual   | £12.99/mo · £99/yr | Accelerates footprint + distribution.                                                                                                               |
| `team_free`         | team         | £0                 | 3 seats, a 15/wk proposal pool the team shares. A team needs ≥ 2 members to send proposals.                                                         |
| `team_pro`          | team         | £29/mo · £280/yr   | 10 seats included, then £3.50 a seat a month.                                                                                                       |
| `team_agency`       | team         | £89/mo             | Agency (tier `enterprise`): 15 seats included, then £6 a seat; annual by contract; a finite dedicated proposal pool; never buys capacity or Standing — Decision #252. |
| `business_free`     | business     | £0                 | Pooled wallet in basic mode; KYB still gates operation.                                                                                             |
| `business_pro`      | business     | £39/mo · £380/yr   | 10 managers included, then £4.00 a manager a month.                                                                                                 |
| `enterprise_free` | enterprise | £0                 | Free-to-draft; going active + adding seats needs the paid tier.                                                                                     |
| `enterprise`      | enterprise | £89/mo             | Agency's figures (two plans, one price): 15 seats included, then £6 a seat; annual by contract. A contract may agree a rate only through `negotiated_rates`. |

Every price is a `finance.plan_prices` row: a monthly row for each plan (a free plan's £0 is a real
price) and an annual row only where the owner ruled one. A **seat-priced** plan (Pro Team, Agency,
Business Pro, Enterprise) never caps its seat count — its seat entitlement (`team_seats`,
`business_managers`, `enterprise_seats`) is `is_unlimited` — and bills each seat past
`included_seats` at `per_seat_cents` (an annual plan at 12×, prorated, never discounted); the seats held
when a plan is bought are billed with it (SBP S4, `55ef2414`), and the seat-sync job keeps the billed count in step as seats change, recorded in `finance.subscriptions.seats` (SBP S4, `581d193a`; #618 (4)). A free plan keeps a cap and names neither column.

### The entitlement matrix (starting dials)

| Lever                                | Individual Free     | Individual Pro (£12.99) |
| :----------------------------------- | :------------------ | :---------------------- |
| `private_drafts`                     | **Unlimited**       | Unlimited               |
| `active_public_projects`             | 3 concurrent        | 15 concurrent           |
| `published_listings`                 | rung base (10 → 50) | **2×** the rung base    |
| `weekly_proposals`                   | 15 + rung bonus     | 45 + rung bonus         |
| `proposal_buffer_per_10h`            | 2                   | 5                       |
| `teams_owned`                        | 3                   | 6                       |
| `businesses_owned`                   | 1                   | 3                       |
| `teams_joined` / `businesses_joined` | **Uncapped**        | Uncapped                |
| `storage_megabytes`                  | 25600 (25 GiB)      | 153600 (150 GiB)        |
| `promoted_placement`                 | —                   | ✅ one at a time, 10 clicks |
| `discovery_boost`                    | — (retired)         | — (retired, #454)       |

`promoted_placement` (Individual Pro, Pro Team, Business Pro) gives the subject **one** promotion at a
time, 10 counted clicks charged nothing, through `marketplace.promote_listing` (Decisions #454, #770;
Business Pro holds the flag but sells no listing, so it is inert there). `discovery_boost` is
**retired** by the same decision: organic ranking is never for sale, so the key is kept (never
dropped) but seeded `false` on every plan and read by nothing. The earned newcomer Discovery Boost is
the `search.search_weights` coefficient of the same name, which no plan touches.

| Lever                     | Team Free   | Pro Team (£29)               | Agency (£89)                  |
| :------------------------ | :---------- | :--------------------------- | :---------------------------- |
| `team_seats`              | 3           | unlimited (10 included)      | unlimited (15 included)       |
| `team_public_projects`    | 2           | 15                           | unlimited                     |
| `weekly_proposals` (pool) | 15 (shared) | 45 (dedicated)               | 300 (dedicated) — finite      |
| `proposal_buffer_per_10h` | 2           | 5                            | 18                            |
| `split_template_co_op`    | ✅          | ✅                           | ✅                            |
| `split_template_finders_fee` · `split_template_benevolent_dictator` | — | ✅               | ✅                            |
| `promoted_placement` · `advanced_analytics` | — | ✅                       | ✅                            |
| `custom_treasury_export`  | —           | —                            | ✅                            |
| `audit_log_retention_days` | —          | —                            | 730                           |
| `storage_megabytes`       | 25600       | 512000                       | 2048000 (2 000 GiB)           |

Agency carries every Pro Team entitlement, raised where the owner ruled (Decision #252, rulings
S1–S4 and the 2026-11-27 storage ruling). Its `weekly_proposals` (300, plus the rung bonus like
every pool) is **finite and never scaled by seats**; it names **no** `discovery_boost` row, so
`fn_effective_limit` answers 0 and ranking stays unpurchasable (Decision #178 (a), #454); API
access and an account manager are Planned, so neither flag is seeded. `custom_treasury_export` is a
tool flag: the export door (none is built yet) refuses it `PK402` → 402, like a split template;
`team_public_projects` stays in the fail-open footprint family (ruling S4). Probe:
`supabase/probes/agency_plan.sql`.

| Lever                      | Business Free | Business Pro            |
| :------------------------- | :------------ | :---------------------- |
| `business_public_projects` | 3             | 25                      |
| `business_managers`        | 2             | unlimited (10 included) |
| `departments`              | 0             | 5                       |
| `pooled_wallet_full`       | basic         | ✅                      |
| `intervaled_invoicing`     | —             | ✅                      |
| `storage_megabytes`        | 25600         | 512000                  |

The three Business Pro levers `business_managers`, `pooled_wallet_full` and `intervaled_invoicing`
are **enforced** (`PK402`) behind `security.platform_params.business_plan_gates_enforced`, seeded
`true` since `/pricing` sells Business Pro (Decision #472; SBP S4): managers past the plan's (admins and holders of `manage_projects`,
pending invitations included), a spending ceiling or an approval threshold, and monthly invoicing.
Where each is refused: [Functions.md § Business plan gates](Functions.md#-business-plan-gates-00001220-7-decision-230-b-e).

The Enterprise tier is unlimited on seats (15 included, then £6 a seat), businesses, departments
and projects, and adds `sso_enabled`, `api_access`, `audit_log_retention_days` (730),
`dedicated_support` and `negotiated_platform_fee`. `enterprise_free` carries 25600 MiB of
draft-tier storage; the paid `enterprise` plan holds **2048000 MiB (2 000 GiB), finite**, Agency's
figure (Decision #252, ruled 2026-11-27) — no plan stores unlimited bytes.

### `storage_megabytes` — the asset-management footprint lever

The `/files` asset hub meters stored bytes as an entitlement like any other footprint cap. The full
ladder, the enforcement gate and the reasoning are in
[`../files/Tables.md`](../files/Tables.md#storage-quota) and
[`../files/Functions.md`](../files/Functions.md); what belongs **here** is why it is denominated the
way it is, because that constraint originates in this schema:

> ### ⚠️ The unit is MEBIBYTES, and it has to be
>
> `finance.plan_entitlements.limit_value` is **`integer`**, and every resolver over it —
> `fn_effective_limit`, `fn_footprint_usage`, `fn_footprint_remaining` — returns `integer` too. **25
> GB expressed in bytes is 26,843,545,600, which overflows `int4`** (max 2,147,483,647). A
> bytes-denominated ladder would therefore fail at the _smallest_ tier on the list, not at some
> distant enterprise ceiling — the free plan would be unrepresentable.
>
> MiB keeps the whole ladder (25 GiB … 500 GiB → 25 600 … 512 000) comfortably inside `int4`, with
> room for roughly a **2 PiB** ceiling before the question returns.
>
> Widening the column to `bigint` was rejected: `limit_value` is shared by every entitlement key,
> and a proposal count, a seat count and a department count have no business being 64-bit because
> one sibling key measures bytes. The unit conversion is cheaper and it happens **exactly once**, in
> `files.fn_check_storage_quota` — nothing else in the system multiplies or divides by 1 048 576.
>
> The usage side is the mirror of this: `files.storage_usage.bytes_used` is **`bigint`**, the honest
> unit for a byte total, and `fn_footprint_usage` floors it into MiB at the boundary. Integer
> division floors, so a subject is never reported as having consumed a MiB they have not.

> **Ownership ≠ power.** Raising `teams_owned`/`businesses_owned` on a _personal_ plan lets a user
> spin up more entities; each entity still pays for its own muscle through its own plan. That split
> is why there are two payment planes rather than one.

---

## 8. Basket, wishlist & saved cards (additive)

**Pre-transaction state.** These three tables sit _before_ the ledger, not inside it. A basket line
is an **intent** to buy: nothing here debits, credits, reserves or holds anything, and no row in
this section can change a balance. Checkout is the moment a basket becomes escrow, and that path
stays entirely in the `SECURITY DEFINER` money functions.

> **Prices here are a snapshot, not an authority.** `basket_items.unit_price_minor` /
> `discount_amount_minor` exist so a line renders consistently and so a renamed or re-priced listing
> cannot silently rewrite what the buyer thought they were adding. Checkout **re-resolves the
> authoritative price server-side** — a stale or tampered basket line can never set what is charged.

### `finance.baskets`

A named collection of purchasable intents for one owner. **A wishlist is not a separate table or a
separate kind** — it is simply a non-default basket with its own name (`3D Asset Wishlist`), which
is why there is no `kind` column. One owner may hold many baskets; at most one is the default.

| Column       | Type        | Notes                                                                                        |
| :----------- | :---------- | :------------------------------------------------------------------------------------------- |
| `id`         | uuid        | PK, `gen_random_uuid()`.                                                                     |
| `owner_type` | text        | `CHECK IN ('user','freelancer','business','team','enterprise')` — the wide finance axis.   |
| `owner_id`   | uuid        | The owning principal.                                                                        |
| `name`       | text        | NOT NULL, `DEFAULT 'Main Basket'`.                                                           |
| `is_default` | boolean     | NOT NULL `DEFAULT false`. At most one per owner (`uq_basket_default_per_owner`, partial).    |
| `created_at` | timestamptz | NOT NULL `DEFAULT now()`.                                                                    |
| `updated_at` | timestamptz | NOT NULL `DEFAULT now()`. App/service maintained — **no touch trigger** (schema convention). |

> **⚠️ `owner_type` is the wide axis, deliberately.** It matches `finance.payment_methods` /
> `payout_schedules` / `statements` rather than a narrower `('user','business')` pair, because a
> narrower pair **cannot express a team basket** — and the app's context switcher (root `CLAUDE.md`
> Decisions #16/#61) switches between personal / team / business / enterprise, with the basket
> required to re-scope alongside it.
>
> Its Zod counterpart is **`PurchaseOwnerType`**, not `WalletOwnerType`. The wallet axis carries a
> sixth member, `system` (the hidden Escrow Pool / Fee Collection / Dispute Lockbox wallets), which
> this CHECK refuses — so a schema reusing the wallet axis here would validate a payload the
> database then rejects. `PurchaseOwnerType` is declared as a compile-time subset of
> `WalletOwnerType`, so the two can never diverge silently. The same pairing applies to
> `finance.saved_cards.owner_type`.

### `finance.basket_items`

One line in a basket. Polymorphic by `(item_type, item_id)` across the catalogue and the project
graph.

| Column                     | Type                            | Notes                                                                                       |
| :------------------------- | :------------------------------ | :------------------------------------------------------------------------------------------ |
| `id`                       | uuid                            | PK.                                                                                         |
| `basket_id`                | uuid                            | NOT NULL, FK → `finance.baskets` (**CASCADE**).                                             |
| `item_type`                | `finance.purchasable_item_kind` | NOT NULL. A real enum, not a text CHECK — shared with the Zod SSOT member-for-member.       |
| `item_id`                  | uuid                            | NOT NULL. **Polymorphic; deliberately not FK'd** — its target is chosen by `item_type`.     |
| `stage_id`                 | uuid                            | NULL. FK → `projects.project_stages` (**CASCADE**) — see the note below.                    |
| `ticket_id`                | uuid                            | NULL. FK → `projects.tickets` (**CASCADE**). The ONE board ticket the line buys (Decision #166); only on `project_ticket` / `one_off_project` / `one_off_task` with `quantity = 1` (CHECK `basket_item_ticket_is_project_work`). |
| `revision_id`              | uuid                            | NULL. FK → `projects.stage_revision_requests.id` `ON DELETE CASCADE` (Decision #167). Set exactly on a `paid_revision` line, equal to `item_id` (`basket_item_revision_line`). |
| `title`                    | text                            | NOT NULL. Display snapshot.                                                                 |
| `subtitle`                 | text                            | NULL.                                                                                       |
| `unit_price_minor`         | bigint                          | NOT NULL, `CHECK >= 0`. No default — a writer must state a price (0 for a wishlist line).   |
| `currency`                 | char(3)                         | NOT NULL, ISO-4217.                                                                         |
| `quantity`                 | integer                         | NOT NULL `DEFAULT 1`, `CHECK BETWEEN 1 AND 999` — see the bounds note below.                |
| `discount_code`            | text                            | NULL.                                                                                       |
| `discount_amount_minor`    | bigint                          | NOT NULL `DEFAULT 0`, `CHECK >= 0`.                                                         |
| `is_selected_for_checkout` | boolean                         | NOT NULL `DEFAULT true`.                                                                    |
| `saved_for_later`          | boolean                         | NOT NULL `DEFAULT false`. The soft "keep but do not buy" path.                              |
| `destination_email`        | text                            | NULL, structural `CHECK ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'`. Gifting.      |
| `metadata`                 | jsonb                           | NOT NULL `DEFAULT '{}'`. Carries `answers` — the buyer's responses to the listing's `intake_fields`, keyed by field id (Decision #108). |
| `created_at`/`updated_at`  | timestamptz                     | NOT NULL `DEFAULT now()`.                                                                   |
| CHECK                      | —                               | `basket_item_discount_within_line`: `discount_amount_minor <= unit_price_minor * quantity`. |

The discount CHECK is what makes a basket total structurally unable to go negative: a discount can
never exceed the line it discounts.

**Ticket lines (Decisions #166, #430).** A line with `ticket_id` buys ONE stage of that ticket
(`stage_id`; a legacy stage-less line buys the stage it is funded in): the basket prices it from the
ticket in that stage (`projects.fn_ticket_stage_price`'s rule, the stage's one price) and checkout
settles it through `projects.fund_ticket(…, ARRAY[stage_id])` via `finance.place_wallet_order` — a
hold for the stage the ticket is funded in, a reservation for a later one. The dedupe key is the
partial UNIQUE index `uq_basket_items_live_ticket (basket_id, ticket_id, stage_id) NULLS NOT DISTINCT
WHERE ticket_id IS NOT NULL AND removed_at IS NULL AND purchased_at IS NULL` — one live line per
ticket stage per basket, parked or not; adding a stage again re-selects and re-prices that line. The PRODUCT_SPEC §5 purchasing gate (no description, not
purchasable) is enforced where money moves (`fund_ticket`, `begin_card_payment`) and said on the line
before Pay. The order line it becomes carries the same ticket: `finance.order_lines.ticket_id` (NULL,
FK → `projects.tickets`, `SET NULL` so the receipt outlives the ticket), with `fulfilment =
'engagement'`, its `stage_id`, and `line_total_minor` = the escrow held.

> **Bounds that exist so the Zod SSOT and the column agree.** `quantity` is bounded at **both** ends
> (`BETWEEN 1 AND 999`) to match `BasketItemSchema.quantity`, so a value that validates is always
> storable and a value that is stored always parses back out; it also keeps
> `unit_price_minor * quantity` inside `bigint`, which an unbounded `int4` quantity against a
> `bigint` price does not. `destination_email` carries the **same structural regex** the SSOT
> enforces, for the same reason in the other direction — a malformed stored address would throw on
> `.parse()` and take the whole basket read down with it.
>
> **The free-text display snapshots are the deliberate exception.** `title`, `subtitle` and
> `discount_code` are unbounded `text` (this schema has no length CHECKs on any table), while the
> SSOT bounds them at 200 / 200 / 40. That asymmetry is a **truncation contract the resolving
> service must honour on the way in** — documented on `BasketItemSchema` — rather than a hard
> refusal at INSERT, because refusing to add a long-titled listing to a basket is a worse outcome
> than storing a shortened snapshot of its name.

> **Why `stage_id` and `revision_id` are FK'd.** A stage reference is only meaningful for the
> ticket kinds, and every other kind leaves it NULL — but an FK only constrains **non-NULL** values,
> so keying it to the one unambiguous target (`projects.project_stages`) is both safe and correct.
> `ON DELETE CASCADE`, not `SET NULL`: if the stage is gone the line is not purchasable, and a
> stage-less ticket line would be a silently wrong basket entry rather than an honest absence.
> `revision_id` targets `projects.stage_revision_requests` (a client-requested revision round), as
> Decision #167 settled, with the same CASCADE reasoning.

**Paid revision lines (Decision #167).** A `paid_revision` line names the round it pays for
(`item_id = revision_id`, quantity 1, `stage_id` = the round's stage). The basket prices it from the
round's snapshotted `price_cents` and refuses it unless the round is `awaiting_payment` and the
paying account is the project's client; checkout settles it like a ticket line — the round's escrow is
held on its ticket by `projects.fund_paid_revision` via `finance.place_wallet_order` — and the order
line is `item_type = 'paid_revision'`, `fulfilment = 'engagement'`, `line_total_minor` = the escrow
held.

**Paid consultation lines (SCH-WP6; Decision #343, ruling C1).** A `discovery_call` line (the last
`purchasable_item_kind` member, as in the Zod enum) names the host's schedule (`item_id`) and the
slot (`scheduled_at`); its `metadata` carries the agenda, the platform (`providerSlug`), the listing
it was booked about (`serviceBlueprintId`) and the host's display name. The basket prices it through
`scheduling.get_paid_call_quote` at that slot and refuses one the host cannot take now. Paying holds
it on the host's Consultations engagement: the order line is `item_type = 'discovery_call'`,
`fulfilment = 'session'`, its `stage_id` the engagement's stage, and the seat names it
(`cohort_memberships.order_line_id`), so a decline's or an expiry's refund is recorded on it.

### `finance.saved_cards`

The buyer-facing **display projection** of a saved payment instrument.

| Column                     | Type                 | Notes                                                                                    |
| :------------------------- | :------------------- | :--------------------------------------------------------------------------------------- |
| `id`                       | uuid                 | PK.                                                                                      |
| `owner_type`               | text                 | Same wide CHECK as `finance.baskets`.                                                    |
| `owner_id`                 | uuid                 | The owning principal.                                                                    |
| `payment_method_id`        | uuid                 | NULL. FK → `finance.payment_methods` (`SET NULL`) — ties display back to the instrument. |
| `stripe_payment_method_id` | text                 | NOT NULL. Opaque Stripe reference (`XXXX-XXXX` in docs).                                 |
| `brand`                    | `finance.card_brand` | NOT NULL `DEFAULT 'unknown'`.                                                            |
| `last4`                    | char(4)              | NULL. Safe display fragment.                                                             |
| `exp_month`                | integer              | NULL, `CHECK 1..12`.                                                                     |
| `exp_year`                 | integer              | NULL, `CHECK 2000..2100`.                                                                |
| `cardholder_name`          | text                 | NULL.                                                                                    |
| `bin_number`               | text                 | NULL, `CHECK ~ '^[0-9]{6,8}$'`. See the IIN note below.                                  |
| `is_business_card`         | boolean              | NOT NULL `DEFAULT false`.                                                                |
| `created_by_user_id`       | uuid                 | NULL. FK → `auth.users` (`SET NULL`).                                                    |
| `is_default`               | boolean              | NOT NULL `DEFAULT false`. At most one per owner (`uq_saved_card_default_per_owner`).     |
| `created_at`               | timestamptz          | NOT NULL `DEFAULT now()`.                                                                |
| UNIQUE                     | —                    | `(owner_type, owner_id, stripe_payment_method_id)`.                                      |

> ### 🔒 What is stored, and what is never stored
>
> `brand` / `last4` / `exp_month` / `exp_year` / `cardholder_name` / `bin_number` are values
> **Stripe returns to us**. They are safe to store because **none of them can charge anything**.
>
> The **full card number (PAN) and the CVV are never received by this platform and are never
> stored.** There is no column for either, and adding one is prohibited. The only field here that
> can move money is `stripe_payment_method_id`, and that is an opaque reference Stripe resolves
> against our account — a pointer, not a credential.
>
> This is the same standing rule `packages/types/finance/methods.ts` carries for
> `finance.payment_methods`; `saved_cards` narrows it to the card case, it does not relax it.

> **⚠️ `bin_number` is usually NULL.** Stripe only returns an issuer identification number under an
> explicitly granted entitlement, so **every consumer must degrade to `brand` alone**. Treat a
> present BIN as a bonus, never as a branch condition.

> **⚠️ Three overlapping instrument tables.** `finance.payment_methods` (funding + payout registry),
> `finance.payout_accounts` (Connect payout account) and now `finance.saved_cards` (buyer-facing
> display) all describe an instrument. The first overlap was already flagged in root `CLAUDE.md`
> Decision #54 (f); `saved_cards` makes it three. The nullable `payment_method_id` FK exists
> specifically so the display projection is **tied back** to the money-movement instrument instead
> of diverging from it — but consolidating the three is a human decision, not a silent merge.

---

## 9. Enums (this schema)

`finance.kyc_status`, `finance.method_role`, `finance.deposit_interval`, `finance.payout_mode`,
`finance.pot_purpose`, `finance.vault_capability`, `finance.split_rule_type`,
`finance.approval_status`, `finance.vault_action`, `finance.fund_state`, `finance.statement_status`,
`finance.chargeback_status`, `finance.plan_audience`, `finance.plan_tier`,
`finance.billing_interval`, `finance.subscription_state`, `finance.entitlement_kind`,
`finance.entitlement_scaling`, `finance.entitlement_key`, `finance.purchasable_item_kind`,
`finance.card_brand`, `finance.payout_status`, `finance.inbound_payment_status`,
`finance.order_status`, `finance.fulfilment_kind`. See [`../Schemas.md`](../Schemas.md) for the
global enum registry. `finance.entitlement_key`'s last value is `custom_treasury_export` (SBP S2,
Decision #252 ruling S4), a tool flag; `@projective/types` `EntitlementKey` lists the same values in
the same order (`workspace.contract.test.ts`).

### `finance.payout_status` and `finance.inbound_payment_status`

`payout_status`: `pending` · `paid` · `failed` · `cancelled` · `reversed` — money leaving (`finance.payouts`).
`reversed` (Decision #202): sent, then wholly reversed by the platform and returned to the wallet; a
partial reversal stays `paid` with `reversed_cents`.

`inbound_payment_status`: `requires_payment` · `processing` · `succeeded` · `settled_unapplied` ·
`failed` · `canceled` — money entering (`finance.inbound_payments`, §10). `settled_unapplied` (Decision
#200) is a settled payment whose escrow lock or checkout order was refused after the credit: the money
is in the wallet's ledger, the purpose was not applied. The spelling follows Stripe's PaymentIntent
(`canceled`, one `l`) because these are the processor's own states, recorded as received; the
payout enum's `cancelled` is Projective's word for its own act. Mirrored member-for-member by the
Zod `InboundPaymentStatus` (`payments.contract.test.ts` reads the migration and fails on drift).

### `finance.order_status` and the order record (`finance.orders`)

`order_status`: `confirmed` · `processing` · `awaiting_payment` · `invoiced` · `refunded` ·
`cancelled`, mirrored by the Zod `OrderStatus`. Writers: `confirmed` by `finance.place_wallet_order`
(a wallet order, including a card checkout's, which is placed only once its top-up settles; also the
column's DEFAULT); `invoiced` by `finance.place_on_account_order` (label "On account", `charged_minor`
0 — `total_minor` is what is owed, billed on the monthly invoice); `refunded` and `cancelled` by
`finance.fn_roll_up_order_status`, from the lines (FBP DB19, Decision #469; below). `processing` and
`awaiting_payment` are **retired** (ruling Q0.2 (e)): no writer, retired in the enum's comment, never
dropped (edit-in-place).

`finance.orders.fx_conversion_id` (uuid, NULL, FK → `finance.fx_conversions` RESTRICT; Decision #435):
the conversion that paid for the order when the buyer paid in their own currency. The order's figures
stay in its lines' currency; the buyer's charge is that conversion's `from_minor` in its
`from_currency`, which `place_wallet_order` returns (and replays) as `charge_minor` · `charge_currency`.

`finance.orders.promo_code` (`text`, NULL, ≤ 40): the basket-wide promo the order redeemed, upper-cased
as `finance.promo_codes.code`; `NULL` when no promo saved anything. Not a foreign key, for the reason
`baskets.promo_code` gives. Mirrored by the Zod `Order.promoCode`. The code's `redemption_count` is
raised by the same transaction, atomically under `max_redemptions` (DB7).

`finance.promo_codes.max_redemptions_per_account` (`integer`, NULL, `DEFAULT 1`, `> 0`; FBP DB19,
ruling M8): how many orders of ONE account may use the code; NULL is no per-account limit. Counted by
`finance.fn_promo_uses` from `finance.orders.promo_code` in every status, so a refund gives no
redemption back, and a person's `user` and `freelancer` owners count as one account. Refused at
commit (`place_wallet_order`, PC409 `promo_already_used`) and at preview (`resolve_promo_code` with the
basket's owner). Partial index `idx_orders_owner_promo` (`owner_id, promo_code`, `00004005`).

**Who issued a code (Decision #485; MARKETPLACE CK2, #536).** `finance.promo_codes.issuer_type`
(`text`, NULL, `'user' | 'team'`) and `issuer_id` (`uuid`, NULL) name the seller who issued and funds
the code: a person (their own non-team listings) or a team. Both NULL is a platform code, which the
platform funds (`promo_code_issuer_pair`: both or neither). `listing_ids` (`uuid[]`, NULL, 1–100 ids)
narrows a seller's code to some of their product listings; NULL is every one, and only a seller's
code may carry it (`promo_code_scope_needs_issuer`). Not foreign keys; `finance.save_promo_code`
admits only product listings the issuer manages. `deactivated_at` is the archive a seller's
`archive_promo_code` writes (nothing is hard-deleted). Written only by the three seller doors and,
for a platform code, by seeds and probes. Read as `SellerPromoCodeSchema` (projection-only).

**Tax at checkout (Decision #490, MARKETPLACE CK4; built, not switched on).** While
`security.platform_params.tax_collection_enabled` is `false` (as seeded) none of these is written and
every order reads as before. `finance.orders.tax_minor` (`bigint`, NOT NULL `DEFAULT 0`, `≥ 0`) is the
tax the order was charged, on top of its net (`total_minor` = net + tax), the sum of its lines'
`finance.order_lines.tax_minor` (same type). Beside it on the order: `tax_jurisdiction` (`text`, NULL,
≤ 160, "United Kingdom VAT 20%", the checkout's `taxNote`), `tax_calculation_ref` (`text`, NULL,
`^taxcalc_…`, the Stripe Tax calculation the order was placed on), `tax_transaction_ref` (`text`, NULL,
`^tax_…`, the tax transaction made from it after commit) and `buyer_tax_id` (`text`, NULL, ≤ 60, a
business buyer's VAT ID for reverse charge). On the line: `tax_line_ref` (`text`, NULL, `^tax_li_…`, the
line's item in that transaction) and `tax_reversal_ref` (`text`, NULL, `^tax_…`, the reversal recorded
once the line was refunded; `ck_order_lines_tax_reversal`: only on a line with a `tax_line_ref`).
Written by `place_wallet_order` (the tax, the jurisdiction, the calculation, the VAT ID) and by the
service role's `record_tax_transaction` / `record_tax_reversal` (the refs). A refund in full gives the
line's tax back with it (`fn_refund_product_line`). Due-work partial indexes `idx_orders_tax_due` and
`idx_order_lines_tax_reversal_due` (`00004005`). The tax held is the `tax_payable` term of
`v_conservation_identity`. Projected as the order's `taxes` and `taxNote` (`live-orders.ts`).

**`finance.tax_calculations` (Decision #490).** A Stripe Tax calculation the checkout recorded for a
basket, which `place_wallet_order` takes the tax from (never from its caller): `calculation_ref` (UNIQUE,
`^taxcalc_…`), `basket_id` (FK `finance.baskets`, CASCADE), `owner_type` · `owner_id`, `currency`,
`input_hash` (the cache key: lines, address, VAT ID), `lines` (`jsonb` object, basket line id →
`{amount, tax}`, the amount being what the buyer pays for the line), `taxable_minor`, `tax_minor`,
`jurisdiction`, `buyer_tax_id`, `reverse_charge`, `expires_at` (Stripe allows a transaction from it
for 90 days), `order_id` (UNIQUE, FK `finance.orders` SET NULL: the order that consumed it, once),
`created_at`. RLS on with no policy; `GRANT ALL` to `service_role` only: written by
`record_tax_calculation`, read by `tax_calculation_for` (the cache) and, as their owner, by the order
door. Partial index `idx_tax_calculations_cache` (`basket_id, input_hash`, unconsumed). Zod
`TaxCalculationSchema` (`packages/types/finance/checkout-tax.ts`).

**`finance.fee_taxes` (LEGAL LG8, Decisions #626, #649).** The tax inside the platform's own fees,
which are tax-inclusive: one row per fee `charge` (UNIQUE per escrow and per product line, partial
`uq_fee_taxes_escrow_charge` / `uq_fee_taxes_line_charge`) and one per `reversal` (a fee given back,
`charge_id` → its charge). `source` `escrow` | `order_line` | `promotion` with exactly that FK (`escrow_id` →
`finance.escrows`, `order_line_id` → `finance.order_lines`, `promotion_charge_id` →
`finance.promotion_charges`, RESTRICT); `customer_kind` `person` |
`team` · `customer_id` (the payee, or the product's seller; no FK, it is either); `currency`; `fee_minor`
(> 0: the fee the tax sits in, or the fee given back); `state` `requested` · `recorded` (tax > 0) ·
`not_due` · `unlocated`; `tax_minor` (0 ≤ tax ≤ fee, > 0 exactly when `recorded`); `rate_percent`
(`numeric(9,4)`); `jurisdiction`; `reverse_charge`; `tax_code` (`txcd_…`); `calculation_ref`
(`taxcalc_…`); `customer_country` · `customer_tax_id` (as sent to Stripe); `requested_at`,
`recorded_at` (NULL exactly while `requested`); the job's `attempts`, `next_attempt_at`, `last_error`.
RLS on with no policy; `GRANT ALL` to `service_role` only; written by the `00001270` doors, read by an
owner only through `finance.get_fee_statement`. A recorded fee's tax is the `tax_payable` term, not a
fee term, of `v_conservation_identity`. Indexes also `idx_fee_taxes_due`, `idx_fee_taxes_charge`,
`idx_fee_taxes_customer` (`00004005`). Zod `FeeTaxRowSchema` (`packages/types/finance/fee-tax.ts`).

**`finance.promotion_charges` (Decision #770).** What a bought promotion's clicks cost, one row per promotion
per daily run: `placement_id` → `marketplace.promoted_placements` and `wallet_id` → `finance.wallets`
(RESTRICT), `clicks` (> 0), `amount_cents` (taken from the promotion's pot and debited as
`promotion_spend`), `shortfall_cents` (what a recovery had already taken from the pot: written off, never
collected), `currency`, `charged_at`. Written only by `finance.fn_settle_promotions`; RLS on with no policy;
never changed or deleted. It is the `promotion_revenue` side of the journal's `promotions` tie and the
`fees_promotions_minor` term of `v_conservation_identity`.

**A promoted sale (Decision #770).** `finance.order_lines.promotion_click_id` (→
`marketplace.promotion_events`, `SET NULL`) names the promoted click the buyer made on that item in the 30
days before. It is how a seller sees what a promotion sold; it changes what the sale pays only on a
pay-when-it-sells promotion.

**The fee on each line (Decision #337, ruling M1).** `finance.order_lines` records what was taken on
a line when it was bought: `platform_fee_minor` (`bigint`, NOT NULL `DEFAULT 0`, `≥ 0`) and its rate
`platform_fee_bp` (`integer`, NULL, `0..10000`), beside `promo_discount_minor` (`bigint`, NOT NULL
`DEFAULT 0`, `≥ 0`), the line's share of the order's promo, and `promo_funded_by` (`text`, NULL,
`'seller' | 'platform'`; NULL exactly when the share is 0, `ck_order_lines_promo_funder`; Decision #485),
who paid for that share. A `digital_product` line pays its
**seller's** marketplace commission — `finance.fn_sale_commission_minor` for the product's owning
team, else its owning person: a negotiated rate, else 8% at every Standing, at least
`min_platform_fee_minor` (Decision #764) — truncated, on what the buyer paid for it, `line_total_minor − promo_discount_minor`, when the
seller funded the share; on `line_total_minor` when the platform did, whose share is then its cost
(`v_conservation_identity.losses_promos_minor`) (`line_total_minor` stays the price before the promo). An escrow line (a ticket, a paid revision, a
seat, a session) records `0` and no rate: its seller's commission is worked out at release
(`finance.escrows.platform_fee_cents`). On the order, `platform_fee_minor` is the lines' sum and
`platform_fee_bp` the stage commission's headline rate at placement (`fn_effective_platform_fee_bp`: the
payer's negotiated rate, else the first bracket's).

**The client's service fee on an order (Decision #764).** `finance.order_lines.client_fee_minor`
(`bigint`, NOT NULL `DEFAULT 0`, `≥ 0`) is the service fee held with the escrow or escrows a line funded,
on top of `line_total_minor` and 0 on a product line; `finance.orders.client_fee_minor` is their sum and
part of what the buyer paid. Orders placed before this rule was built, the seed's among them,
carry an order-level fee and lines with no recorded rate. Projected as `OrderLine.promoDiscount`,
`platformFee` and `platformFeeBp` (`packages/types/finance/order.ts`); the seller reads their own
lines' totals through `finance.get_seller_commission` ([Functions.md](Functions.md)).

**The buyer's intake answers (Decision #453).** `finance.order_lines.intake_answers` (`jsonb`, NOT
NULL `DEFAULT '{}'`, CHECK `jsonb_typeof = 'object'`): on a `service_session`, `set_session` or
`course_group_session` line, the buyer's answers to the listing's own intake (`IntakeAnswersSchema`,
keyed by `service_blueprints.intake_fields[].id`), copied by `place_wallet_order` from the basket
line's `metadata.answers` and reduced to the questions the listing asks
(`projects.fn_session_intake_answers`); `{}` on every other line. Read by the buyer under the order
lines' own policy; projected as `OrderLine.intakeAnswers`.

**The engagement a One-Off or Task bought (Decision #457).** `finance.order_lines.project_id` (FK
`projects.projects`, `ON DELETE SET NULL`) and `escrow_id` (FK `finance.escrows`, `ON DELETE SET
NULL`), both NULL on every other line. They hold the engagement `place_wallet_order` created for a
`one_off_service` / `single_service_task` line and the escrow its payment held there (milestone 1;
any later milestone prepaid under the whole-project prepay is found through `ticket_id`). The
receipt links the engagement by `project_id` (`OrderLine.engagementHref`, `/projects/<slug>`), and
an escrow refund maps back to its line by `escrow_id`. Partial indexes
`idx_order_lines_project` and `idx_order_lines_escrow` (`00004005`).

**The custom quote a line paid for (Decision #522).** `finance.order_lines.quote_offer_id` (FK
`marketplace.quote_offers`, `ON DELETE SET NULL`), written by `place_wallet_order` on a line that buys an
accepted offer, NULL on every other line. The engagement it created links to the exact offer and terms
hash both parties agreed; `uq_order_lines_quote_offer` (`00004005`) allows one paid line per offer.

**Where a line stands as its money goes back (FBP DB19; Decision #337, ruling M8; Decision #469).**
`finance.order_lines.status` (`finance.order_status`, NOT NULL `DEFAULT 'confirmed'`, CHECK one of
`confirmed` · `refunded` · `cancelled`), `refunded_minor` (`bigint`, NOT NULL `DEFAULT 0`, `≥ 0`) and
`refunded_at` (`timestamptz`, NULL). Written only by `finance.fn_record_order_line_refund`, which every
escrow refund reaches through `fn_refund_escrow_to_payer`. `refunded_minor` accumulates partial refunds
(a Fair Exit split) in the line's currency; refunded in full the line is `cancelled` when no delivery
had begun and `refunded` when it had (`fn_order_line_delivery_began`), and the order rolls up
(`fn_roll_up_order_status`). CHECKs: `ck_order_lines_refund_within_charge` (`refunded_minor ≤
GREATEST(line_total_minor − promo_discount_minor, 0) + client_fee_minor`, what the buyer paid for the line),
`ck_order_lines_refunded_at` (`refunded_at` set exactly when something was refunded) and
`ck_order_lines_refund_state` (`refunded` and `cancelled` only when refunded in full). Projected as
`OrderLine.status` (`OrderLineStatus`), `refunded` and `refundedAt`. A ticket line maps back through
`ticket_id`: partial index `idx_order_lines_ticket` (`00004005`). A digital product line's refunds are
DB21's.

**A product line's delivery (Decision #488).** `finance.order_lines.asset_id` is **reserved**: no
door writes it and no reader reads it (it is kept, never dropped). A `digital_product` line's files
are reached through its `catalogue.entitlements` row (`order_line_id` UNIQUE), which names the
frozen version and the `ent-…` download address ([../catalogue/Tables.md](../catalogue/Tables.md)).
`download_name` is the file's name when the bundle is one file and NULL for several; `download_bytes`
is the bundle's total. The buyer's A8 tick rides the basket line as
`finance.basket_items.metadata.deliveryTermsAccepted` (written by the checkout service under the
buyer's session) and is stamped onto the entitlement by `place_wallet_order`.

### `finance.purchasable_item_kind`

`digital_product` · `project_ticket` · `one_off_project` · `one_off_task` · `service_ticket` ·
`one_off_service` · `single_service_task` · `service_session` · `set_session` ·
`course_group_session` · `paid_revision`

A **closed** vocabulary, in this exact order, mirrored member-for-member by the Zod SSOT. It encodes
three axes at once: **what** is bought (product · ticket · whole project/service · session), **who**
delivers it (a project the buyer owns vs a seller's catalogue service), and **how** it is delivered
(pipeline ticket · one-off · single task · session · set of sessions · cohort). `paid_revision`
(Decision #167, appended last) is one extra revision round on a ticket.

### `finance.card_brand`

`visa` · `mastercard` · `amex` · `discover` · `unionpay` · `apple_pay` · `google_pay` · `vault` ·
`unknown`

A **display** vocabulary — nothing routes money by reading it.

> **⚠️ Two axes are knowingly collapsed.** Stripe returns the network in `card.brand` and the wallet
> wrapper separately in `card.wallet.type`; `apple_pay`/`google_pay` are **wrappers around an
> underlying network card**, not networks. They are folded into one enum because that is how a buyer
> recognises a saved instrument, at the cost of losing the underlying network when a wallet is used.
>
> **⚠️ Stripe brands this enum does not carry** — `diners`, `jcb`, `eftpos_au` — currently land in
> `unknown`, losing a real display fragment. Adding them is a one-line enum change; whether to is a
> product decision (root `CLAUDE.md` §8).
>
> `vault` is the internal Projective Vault Card (platform-issued spend against a wallet balance,
> never a Stripe network card). `unknown` is the mandatory fallback so an unrecognised brand
> degrades to a neutral fragment instead of failing the write.

---

## 10. Inbound payments — the Stripe fiat rails (Decision #125)

Projective is the **ledger of record**; Stripe is the card rail. A card payment is charged on the
**platform** account (Separate Charges & Transfers — see root `CLAUDE.md` Decision #125 for why this
is not a destination charge) and the money it brings in becomes a normal ledger credit to a wallet.
From there the escrow engine works exactly as it does for wallet-funded money. Zod SSOT:
`packages/types/finance/payments.ts`. Functions: [Functions.md §Stripe fiat rails](Functions.md).

### `finance.inbound_payments`

One row per **attempt** to move money into a wallet from an external instrument — the twin of
`finance.payouts`. It exists because nothing else can hold the fact: `finance.transactions` records
only completed movements, so a started-but-unpaid payment has nowhere to live and a declined one
would leave no trace; `finance.orders` records basket purchases, not top-ups or escrow funding.

| Column                  | Type                             | Notes                                                                                                                                                                                                                    |
| :---------------------- | :------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                    | uuid                             | PK.                                                                                                                                                                                                                      |
| `purpose`               | text                             | `wallet_topup` or `escrow_lock` (CHECK).                                                                                                                                                                                 |
| `wallet_id`             | uuid                             | NOT NULL. FK → `finance.wallets` (**RESTRICT** — a wallet that has taken money must not take the record of it with it). The payer's own wallet for a top-up; the paying business's for an escrow lock.               |
| `project_stage_id`      | uuid                             | NULL. FK → `projects.project_stages` (`SET NULL`). Only an `escrow_lock` may name one (one-directional CHECK, because a stage retired later keeps its payment history).                                                 |
| `ticket_id`             | uuid                             | NULL. FK → `projects.tickets` (`SET NULL`). The ONE ticket an `escrow_lock` funds (Decision #166): the amount is that ticket's whole hold (price, bonus, service fee) and settlement holds only its escrow (`projects.fund_ticket`). NULL funds the whole stage. Only an `escrow_lock` may name one (CHECK `inbound_payments_ticket_only_for_locks`). |
| `revision_id`           | uuid                             | NULL. FK → `projects.stage_revision_requests` (`RESTRICT` — a nulled round would settle as a whole-stage lock). The ONE paid revision round an `escrow_lock` pays for (Decision #199): the amount is the round's `price_cents` plus its service fee and settlement runs `projects.fund_paid_revision`. Only on an `escrow_lock` that names no `ticket_id` (CHECK `inbound_payments_revision_only_for_locks`); indexed `idx_inbound_payments_revision`. A stage's own lock reads exclude these rows (`latestLockPayments`). |
| `amount_cents`          | bigint                           | NOT NULL, `> 0`. What the payer was asked to pay.                                                                                                                                                                        |
| `topup_remainder_cents` | bigint                           | NOT NULL `DEFAULT 0`, `0 ≤ … < amount_cents` (CHECK `ck_inbound_payments_remainder`). The part of `amount_cents` the purchase does not need: a purchase below `min_card_payment_minor` (£20) is charged at that minimum and the rest stays in the paying wallet (Decision #764). 0 for a plain top-up. |
| `currency`              | char(3)                          | NOT NULL, `^[A-Z]{3}$`. Always the receiving wallet's currency.                                                                                                                                                          |
| `amount_received_cents` | bigint                           | NULL until settlement. What Stripe reports it received — **the ledger is credited with this**, because it is the money that exists.                                                                                      |
| `status`                | `finance.inbound_payment_status` | NOT NULL `DEFAULT 'requires_payment'`. Moved ONLY by the webhook's processor doors. `succeeded` and `settled_unapplied` are the two settled states (the money is credited); `settled_unapplied` ⇔ `unapplied_reason` (CHECK `inbound_payments_unapplied_has_reason`). |
| `lock_status`           | text                             | `not_applicable` · `pending` · `locked` · `failed`. `not_applicable` ⇔ `wallet_topup` (CHECK).                                                                                                                           |
| `lock_error`            | text                             | Why a lock failed; allowed only while `lock_status = 'failed'`. A failed lock loses nothing — the money stays in the paying wallet.                                                                                    |
| `locked_escrow_ids`     | uuid[]                           | NOT NULL `DEFAULT '{}'`. The escrows this payment's lock created, so a chargeback freezes exactly the capital it funded.                                                                                                 |
| `provider`              | text                             | NOT NULL `DEFAULT 'stripe'`.                                                                                                                                                                                             |
| `provider_ref`          | text                             | The Stripe PaymentIntent id (`XXXX-XXXX` in docs). Written once by `finance.attach_card_payment`. `(provider, provider_ref)` UNIQUE.                                                                                     |
| `idempotency_key`       | text                             | NOT NULL UNIQUE. The payer's attempt key — a retry after an unseen timeout resolves to the SAME row, never a second charge. Also registered in `finance.idempotency_keys` (scope `card_payment:<uid>`).                  |
| `transaction_id`        | uuid                             | NULL. FK → `finance.transactions` (`SET NULL`, never fired: the ledger refuses DELETE). The `topup` ledger credit. Set **exactly** when the payment is settled (`succeeded` / `settled_unapplied`) — a settled payment without a ledger row is refused (CHECK `inbound_payments_credit_only_when_succeeded`, Decision #200). |
| `failure_reason`        | text                             | The processor's decline or cancellation code; allowed only while `failed`/`canceled` (CHECK).                                                                                                                           |
| `livemode`              | boolean                          | NULL until settlement. Whether the settling event came from Stripe's live mode.                                                                                                                                         |
| `created_by`            | uuid                             | NOT NULL. FK → `auth.users` (RESTRICT). The escrow lock is re-authorised **as this user** at settlement, so a member who lost the right to spend in between cannot have a lock completed on their behalf.              |
| `checkout`              | jsonb                            | NULL. The checkout a card / express top-up pays for — `{basket_id, item_ids, currency, units, promo_code, order_key}` (ids and minor units only), written once by `finance.attach_checkout_order`. Allowed only on a `wallet_topup` (CHECK `inbound_payments_checkout_only_for_topups`). When set, settlement places the order as `created_by` (Decision #153). |
| `order_id`              | uuid                             | NULL. FK → `finance.orders` (`SET NULL`). The order that checkout placed — by the settling webhook or the browser, under one key.                                                                                         |
| `order_error`           | text                             | NULL. Why settlement could not place the order (a price that moved, a line withdrawn); the money stays in the wallet. `order_id`/`order_error` exist only with a `checkout` (CHECK `inbound_payments_order_only_with_checkout`). |
| `unapplied_reason`      | text                             | NULL. Why a `settled_unapplied` payment's purpose was not applied — "The escrow could not be held: …" or "The order could not be placed: …" (Decision #200); the detail stays in `lock_error` / `order_error`. Present exactly on `settled_unapplied` (CHECK). |
| `fx_quote_id`           | uuid                             | NULL, FK → `finance.fx_quotes` (RESTRICT), UNIQUE (`uq_inbound_payments_fx_quote`). The locked quote the payment was started on (Decision #435): charged the quote's `from_minor` in its `from_currency` into the payer's wallet in that currency; settlement executes it (honoured past its expiry) before the escrow lock or the order. Set by `begin_card_payment` for an escrow lock, by `attach_checkout_order` for a checkout (whose `checkout` jsonb then also carries `fx_quote_id`, with `currency` the order's). |
| `refunded_cents`        | bigint                           | NOT NULL `DEFAULT 0`. How much of the charge `charge.refunded` has accounted for — Stripe's cumulative `amount_refunded`, capped at `amount_received_cents`; each newly refunded part is a `refund` debit (`finance.record_charge_refunded`, audits/finance.md H3). CHECK `inbound_payments_refund_within_received`: `0 ≤ refunded_cents ≤ amount_received_cents`, and non-zero only on a settled payment. |
| `refund_unrecovered_cents` | bigint                        | NOT NULL `DEFAULT 0`. The part of `refunded_cents` the wallet could not cover when it was refunded — the platform's loss, recorded (with an ops row) rather than forced into a negative balance, like `finance.chargebacks.unrecovered_cents`. CHECK `inbound_payments_refund_unrecovered_within`: `0 ≤ … ≤ refunded_cents`. |
| `refunded_unledgered_cents` | bigint                       | NOT NULL `DEFAULT 0`, CHECK `≥ 0` (FBP MR3). How much of a payment the ledger NEVER credited (a settlement held for reconciliation: `settlement_mismatch` / `business_archived`, #200) Stripe has refunded — its cumulative total, recorded by `finance.record_charge_refunded` with nothing debited and no loss. Outside the conservation identity, as the money it returns never entered the books; refunded whole, the payment leaves `finance.v_ops_unledgered_payments`. Lowered only when a refund of it fails (`finance.fn_reverse_card_refund`). |
| `created_at`            | timestamptz                      | NOT NULL `DEFAULT now()`.                                                                                                                                                                                                |
| `updated_at`            | timestamptz                      | NOT NULL `DEFAULT now()`. For an unbound scheduled-deposit run it is also the retry lease: `claim_due_deposit_rules` re-offers the run only once it has been untouched for 15 minutes, and stamps it when it does. |
| `succeeded_at`          | timestamptz                      | Set exactly when the payment is settled — `succeeded` or `settled_unapplied` (bidirectional CHECK — the two are one fact stated twice).                                                                                 |

**Indexes:** `idx_inbound_payments_wallet` (`wallet_id, created_at DESC`) and the partial
`idx_inbound_payments_stage` on `project_stage_id`; the partial `idx_inbound_payments_unbound_deposits`
(`created_at` WHERE `deposit_rule_id IS NOT NULL AND provider_ref IS NULL AND status = 'requires_payment'`)
behind the deposit sweep's retry of unbound runs.

**Access:** RLS on. `authenticated` may SELECT a row whose wallet it may view
(`finance.fn_can_view_wallet`); **no client role may write** — every write goes through a
`SECURITY DEFINER` function ([Policies.md](Policies.md)).

> **No PII.** A payment row holds amounts, states, ids and the processor's own codes. The card, the
> payer's name and the billing address stay with Stripe; `provider_ref` is the pointer to them.

### `finance.card_refunds` — every refund of a Projective card payment (FBP MR3; Decision #464)

The register of money going back to the card a payment was charged on: an operator's, recorded with
who and why BEFORE Stripe is asked, or one made at Stripe, recorded from its `refund.*` event. No
money moves on this table; the ledger moves only in the signed webhook.

| Column              | Type        | Notes |
| :------------------ | :---------- | :---- |
| `id`                | uuid        | PK. Also the refund's Stripe `Idempotency-Key` (`projective:card_refund:<id>`) and metadata `projective_card_refund_id`. |
| `payment_id`        | uuid        | NOT NULL → `finance.inbound_payments` ON DELETE RESTRICT. |
| `origin`            | text        | CHECK `operator` (`finance.begin_card_refund`) / `stripe` (learnt from `refund.*`; no operator, no reason). |
| `refund_case`       | text        | CHECK `unledgered` (a payment on `v_ops_unledgered_payments`) / `topup_return` (a top-up its wallet still holds); Decision #464 (A). NULL on a `stripe` row. |
| `amount_minor`      | bigint      | NOT NULL, `> 0`, in the minor units of `currency`. |
| `currency`          | char(3)     | The currency Stripe received the payment in (a settlement mismatch's reported currency), which it refunds in. |
| `reason`            | text        | 1–500 characters; required for an operator's refund, recorded with who asked, never sent to Stripe. |
| `requested_by`      | uuid        | → `auth.users` ON DELETE RESTRICT; the operator. NULL on a `stripe` row. |
| `idempotency_key`   | text        | UNIQUE; the operator's attempt key (the same key replays the row). |
| `provider_ref`      | text        | UNIQUE, CHECK `^re_…`; the Stripe Refund, bound once (`bound_at`). |
| `status`            | text        | CHECK `requested` / `succeeded` / `failed` / `canceled` (PRODUCT_MANAGEMENT §3.5). Stripe's `pending` / `requires_action` read `requested`. |
| `failure_reason`    | text        | ≤ 400; Stripe's `failure_reason` code, or why it refused the request. Only on `failed` / `canceled`. |
| `applied_minor`     | bigint      | This refund's part of the payment's refunded total, attributed by `finance.fn_attribute_card_refunds`. |
| `debited_minor`     | bigint      | Of that, what the wallet gave back. |
| `unrecovered_minor` | bigint      | Of that, what the platform carried. `debited + unrecovered ≤ applied ≤ amount` (`card_refunds_applied_split`): on a payment the ledger never credited both are 0. |
| `reversed_at`       | timestamptz | When a failed or canceled refund's applied part was given back (once; only on `failed` / `canceled`). |
| `requested_at` · `bound_at` · `settled_at` · `created_at` · `updated_at` | timestamptz | `settled_at` set exactly when the status leaves `requested`. |

CHECK `card_refunds_origin_facts`: an `operator` row names who, why, the key and the case; a
`stripe` row names its `re_…` and none of those. **Guard** `trg_card_refunds_guard` (00001830,
`finance.fn_card_refunds_guard`): never deleted or truncated; who, why, the payment, the amount, the
currency and the key never change; the `re_…` is bound once; the status moves forward only; the
applied figures only grow; a refund is given back once. **Index** `idx_card_refunds_payment`
(`payment_id, requested_at`). **Access:** RLS on, no policy and no client grant (the service role
holds the table); an operator reads it through `finance.quote_card_refund` /
`finance.read_unledgered_payments`. Zod `CardRefundSchema` (`finance-tables.contract.test.ts`).

### Stripe reconciliation (FBP MR5; Decision #460) — `00000017`

The external check (audits/finance.md L6): what the platform's Stripe balance holds, matched line by
line and in total against what the ledger says it should hold (`StripeReconciliationService`).
Facts of what a run saw; no money moves on these tables, and nothing here is ever corrected.
**Access:** RLS on, no policy and no client grant (the service role holds them); written by
`finance.record_stripe_reconciliation`, read by an operator through
`finance.read_stripe_reconciliation`. **Guard** `fn_stripe_reconciliation_guard` (00001830): a run
and a snapshot are never rewritten or deleted; an item is never deleted or truncated and changes
once, by its resolution. Zod `StripeReconciliationRunSchema`, `StripeBalanceSnapshotSchema`,
`StripeReconciliationItemSchema` (`stripe-reconciliation.ts`, `finance-tables.contract.test.ts`).

#### `finance.stripe_reconciliation_runs` — one window of one mode, reconciled once

| Column | Type | Notes |
| :-- | :-- | :-- |
| `id` | uuid | PK. |
| `livemode` | boolean | The Stripe mode the key belongs to; a test key reconciles test mode only. |
| `window_start` · `window_end` | timestamptz | `[start, end)` of the balance activity; CHECK end > start; UNIQUE `(livemode, window_start)`, so a retry or a concurrent run replays the first. A window starts where the mode's last one ended (the first at the epoch); the record door refuses a gap or an overlap. |
| `status` | text | CHECK `clean` / `items` / `gaps` (PRODUCT_MANAGEMENT §3.5), consistent with the counts (`ck_stripe_reconciliation_runs_status`). |
| `activity_count` · `matched_count` · `item_count` · `gap_count` | integer | Lines listed, lines matched to a ledger fact (≤ listed), items written, balance currencies whose identity did not hold. |
| `identities` | jsonb | Array: per balance currency, both identities and every term (`StripeReconciliationIdentitySchema`). |
| `positions` | jsonb | Object: the cumulative figures the next run starts from (Stripe's balance at the window's end, fees, own payouts, adjustments, settled pairs and rates). |
| `created_at` | timestamptz | |

#### `finance.stripe_balance_snapshots` — what Stripe said a balance held

| Column | Type | Notes |
| :-- | :-- | :-- |
| `id` | uuid | PK. |
| `run_id` | uuid | → `stripe_reconciliation_runs` ON DELETE RESTRICT; UNIQUE NULLS NOT DISTINCT `(run_id, account, currency)`. |
| `as_of` · `livemode` | timestamptz · boolean | When `balance.retrieve` answered, in which mode. |
| `account` | text | NULL for the platform; `acct_…` for a connected account the run checked. |
| `currency` | char(3) | ISO, upper-cased. |
| `available_minor` · `pending_minor` | bigint | Stripe's figures, in minor units. |
| `in_transit_minor` | bigint | A connected account's own bank payouts pending or in transit; 0 for the platform. |
| `tail_net_minor` | bigint | The platform's net activity after the window ended, so the balance at the window's end is available + pending − tail; 0 for an account. |
| `created_at` | timestamptz | |

#### `finance.stripe_reconciliation_items` — one line a run could not account for

| Column | Type | Notes |
| :-- | :-- | :-- |
| `id` | uuid | PK. |
| `run_id` | uuid | → `stripe_reconciliation_runs` ON DELETE RESTRICT. UNIQUE NULLS NOT DISTINCT `(run_id, kind, stripe_object_id, ledger_id, balance_transaction_id)`. |
| `kind` | text | CHECK `stripe_only` (Stripe moved money the ledger has no fact for: a lost webhook) / `ledger_only` (a ledger fact Stripe does not have) / `amount_mismatch` / `unclassified` (a balance transaction type Projective never expects; never skipped). |
| `detail` | text | The machine reason (`no_ledger_payment`, `no_stripe_transfer`, `connected_account`, …). |
| `stripe_object_id` · `balance_transaction_id` · `stripe_type` | text | The Stripe object (`ch_` `py_` `re_` `du_` `tr_` `trr_` `pi_` `acct_` …), its `txn_…` and its type. |
| `ledger_table` · `ledger_id` | text · uuid | CHECK `inbound_payments` / `card_refunds` / `chargebacks` / `payouts` / `subscription_invoices` (a plan's paid invoice, SBP S4), both or neither. |
| `stripe_amount_minor` · `stripe_currency` · `ledger_amount_minor` · `ledger_currency` | bigint · char(3) | What each side says, signed as the balance moved; each amount with its currency or neither. |
| `exchange_rate` | numeric | Stripe's own rate when the balance transaction converted. |
| `note` · `resolved_at` · `resolved_by` | text · timestamptz · uuid | The operator's resolution, all three or none (`ck_stripe_reconciliation_items_resolved`); `resolved_by` → `auth.users` ON DELETE RESTRICT. |
| `created_at` | timestamptz | |

**Indexes** (`00004005`): `idx_stripe_reconciliation_items_open` (`created_at DESC` WHERE open),
`idx_stripe_reconciliation_items_run` (`run_id`), `idx_stripe_reconciliation_runs_mode_end`
(`livemode, window_end DESC`).

### The shadow double-entry journal (FBP MR8a, MR8b; Decision #463, #607) — `00000017`

Every movement posted twice, as one **entry** whose debits equal its credits per currency, by the
door that moves it, in its transaction (Decision #337 ruling M2 (B)). The primitives post their wallet
leg and its counterpart (`finance.fn_journal_contra`); a door that moves money without a wallet leg
posts that leg (`finance.fn_journal_move`); see [Functions.md § The shadow journal](Functions.md#the-shadow-journal-fbp-mr8a-mr8b-decision-463-607).
The chart and what posts to each account are `finance-model.md` §6. **Access:** RLS on, no policy, no
client grant; the service role may read. **Guards** (00001830): `trg_journal_*_append_only` /
`_no_truncate` refuse UPDATE, DELETE and TRUNCATE (PL403; the one exception is an entry's
`transaction_id`, filled once inside the transaction that posts it), and the DEFERRABLE INITIALLY
DEFERRED constraint trigger `trg_journal_lines_balanced` refuses at commit any entry whose debits and
credits differ in a currency (PL422, `finance.fn_journal_assert_balanced`). Zod
`JournalAccountSchema`, `JournalEntrySchema`, `JournalLineSchema` (`journal.ts`,
`finance-tables.contract.test.ts`; the chart is pinned by `journal.contract.test.ts`). Probe:
`journal_balance.sql`.

#### `finance.journal_accounts` — one account of the chart, per currency

| Column | Type | Notes |
| :-- | :-- | :-- |
| `id` | uuid | PK. |
| `code` | text | CHECK `ck_journal_accounts_chart`: `stripe_platform_cash` · `receivable_on_account` · `connected_in_transit` · `wallet_liability` · `escrow_liability` · `pending_liability` · `tax_payable` · `fee_revenue` · `fx_spread_revenue` · `subscription_revenue` · `promotion_revenue` · `stripe_fees` · `platform_loss` · `fx_position`, each with its `kind`. UNIQUE `(code, currency)`. |
| `currency` | char(3) | ISO. An account is created by the first posting in its currency (`finance.fn_journal_account`). |
| `kind` | text | `asset` · `expense` (debit-normal), `liability` · `revenue` (credit-normal), `clearing` (`fx_position`). |
| `system` | boolean | False exactly for `wallet_liability` and `pending_liability`, the two accounts with a subledger by wallet (`ck_journal_accounts_system`). |
| `created_at` | timestamptz | |

#### `finance.journal_entries` — one movement

| Column | Type | Notes |
| :-- | :-- | :-- |
| `id` | uuid | PK. |
| `occurred_at` | timestamptz | `clock_timestamp()`. |
| `source_kind` · `source_id` | text · uuid | The row the money moved for, as the ledger rows name it (`escrows`, `orders`, `order_lines`, `inbound_payments`, `payouts`, `chargebacks`, `card_refunds`, `fx_conversions`, `invoices`, `baskets`, `team_distribution`), or the one source a door named for legs that name different rows (`wallet_transfers`). |
| `idempotency_key` | text | The attempt or Stripe-event key, when the door has one (1–255). |
| `transaction_id` | uuid | The first `finance.transactions` row the entry's wallet legs wrote; NULL with none. → `transactions` ON DELETE RESTRICT. |
| `txid` | bigint | The database transaction that posted it (`txid_current()`); negative on a seeded entry. UNIQUE NULLS NOT DISTINCT `(txid, source_kind, source_id)`: one entry per source per transaction. |

#### `finance.journal_lines` — one side of one entry

| Column | Type | Notes |
| :-- | :-- | :-- |
| `id` | uuid | PK. |
| `entry_id` | uuid | → `journal_entries` ON DELETE RESTRICT. |
| `account_id` | uuid | → `journal_accounts` ON DELETE RESTRICT. |
| `wallet_id` | uuid | The subledger key: set exactly on a `wallet_liability` or `pending_liability` line (`finance.fn_journal_post` refuses either mismatch, 22023). → `wallets` ON DELETE RESTRICT. |
| `debit_minor` · `credit_minor` | bigint | ≥ 0; exactly one above 0 (`ck_journal_lines_one_side`). |
| `created_at` | timestamptz | |

**Indexes** (`00004005`): `idx_journal_lines_entry`, `idx_journal_lines_account`,
`idx_journal_lines_wallet` (WHERE `wallet_id` IS NOT NULL), `idx_journal_entries_source`.

**Views** (`00003004`, service role only): `finance.v_trial_balance` (every account's debits,
credits and normal-side balance), `finance.v_journal_subledger_drift` (every wallet whose
`wallet_liability` subledger differs from its `balance_cents`, or whose `pending_liability` subledger
differs from its releases still clearing) and `finance.v_journal_ties` (per currency: debits against
credits, and each account against the term of `finance.v_conservation_identity` or
`finance.v_stripe_expected_balance` it reproduces, with the gap).

> **Individual clients lock escrow by card too.** `finance.escrows.payer_business_id` is nullable
> (Decision #126) and `ck_escrows_one_payer` requires exactly one of `payer_business_id` /
> `payer_user_id` (Decision #165 (D)), so `finance.begin_card_payment` takes an `escrow_lock` on a
> project with no `client_business_id` from its owner — only the owner may fund it — and the hold
> debits the owner's personal wallet in the project's currency.

### The Connect payout account (`finance.payout_accounts`, amended in place)

Documented in §1 "Other existing engine tables". Phase 1 made it usable: the status vocabulary is
now the one Stripe's `stripe_transfers` capability can actually report, `updated_at` records the last
reconciliation, and one active account per owner is enforced by a partial unique index. The owner is
resolved by `finance.fn_payout_owner` — a person's own payout owner (`fn_person_wallet_type`) or a
team they may bill for (`manage_billing`).

### Verification writes (`finance.verification_cases` + `org.freelancer_profiles`)

A Stripe Identity session opens a `verification_cases` row (`kind = 'kyc'`, `tier = 2`,
`provider = 'stripe_identity'`, `status = 'pending'`) and binds its session id once. Only the signed
`identity.verification_session.*` webhook moves it: `verified` → the case AND
`org.freelancer_profiles.kyc_status`/`kyc_tier`/`kyc_verified_at` (a verified subject never
regresses); `requires_input` → `rejected` with Stripe's error code; `canceled` → `expired`. The
freelancer's `payout_ready` is recomputed from the payout account, never set by a client.

## 🆕 Decision #197 — prepaid ticket escrow

- **`finance.escrows.payee_type` / `payee_id`** — nullable (edited in place in
  `00000017_tables_finance.sql`; no column or FK dropped). A client may fund a ticket, or a whole stage,
  before anybody claims it: the escrow is held at once with no payee, and the claim or assignment binds
  one (`finance.fn_bind_ticket_escrow`, from `projects.fn_ticket_escrow_sync`) without a second debit.
  `ck_escrows_payee_pair CHECK (num_nulls(payee_type, payee_id) IN (0, 2))`;
  `ck_escrows_unbound CHECK (payee_id IS NOT NULL OR (revision_id IS NULL AND cohort_membership_id IS
  NULL AND (status = 'refunded' OR (status IN ('held', 'reserved') AND ticket_id IS NOT NULL))))` — an
  unbound escrow is only ever a held or reserved (Decision #430) base ticket escrow or a refunded one,
  so it can never be released to nobody.
  `uq_escrows_ticket_base_held` (#189) still allows one held base escrow per ticket, bound or not.
  Every payee reader filters by equality (`payee_id = …`), so an unbound row matches no payee and the
  payee's RLS policy shows it only to the payer.

## 🆕 Decision #126 — money movement after the fiat rails

- **`finance.escrows`** — `payer_business_id` is nullable and `payer_user_id` joined it, with
  `ck_escrows_one_payer CHECK (num_nonnulls(payer_business_id, payer_user_id) = 1)`. The business FK is
  unchanged; only its `NOT NULL` moved into the CHECK, on the product owner's instruction (closes
  #56(a)/#125(b)): an individual client pays with zero friction (PRODUCT_SPEC §Escrow #5). The payer's
  WALLET is `finance.fn_escrow_payer_wallet_type` — `business`, or the person type they hold.
- **`finance.inbound_payments.deposit_rule_id`** (FK → `finance.deposit_rules`, SET NULL) — the standing
  rule that charged a payment off-session; `inbound_payments_rule_only_for_topups` keeps it to top-ups.
- **`finance.deposit_rules.created_by`** (FK → `auth.users`, SET NULL) — who authorised the standing
  charge. Stamped only by `finance.create_deposit_rule`; the derived-column guard makes a client row
  start it empty (and so never run).
- **`finance.chargebacks.unrecovered_cents`** (≥ 0) — on a LOST dispute, the part of the clawback the
  payer's wallet could not cover (the platform's loss). `chargebacks_resolved_matches_status` ties
  `resolved_at` to the three closed states.
- **`finance.processor_customers`** (new) — one Stripe Customer per finance owner per provider
  (`uq_processor_customers_owner`, `uq_processor_customers_ref`), the anchor a saved card attaches to.
  Definer-only (RLS on, no policy, no client grant); no PII, the `cus_…` id only.
- **`finance.payouts`** — `transaction_id` is now set when the payout BEGINS (the wallet is debited at
  once, so money in flight cannot be spent twice); a failed payout keeps it and is balanced by a
  `payout_reversal` credit. `paid` means the Stripe Transfer exists (the money left Projective for the
  owner's Connect account, which pays the bank on Stripe's schedule).

## 🆕 LEGAL LG7 — AML monitoring signals (Decision #529; #336 ruling I1 ⚖️)

- **`finance.aml_signals`** (new) — one row per pattern a money door saw, the data half of the
  AML-ready posture (PRODUCT_SPEC §Identity, Taxes & Compliance 3): `kind` (`round_trip` · `rapid_churn`
  · `safety_hold`), `subject_user_id` (FK → `auth.users`, RESTRICT: the person on both sides, or the one
  withdrawing), `wallet_id` · `escrow_id` · `payout_id` (FKs, RESTRICT, each nullable),
  `amount_minor` (≥ 0), `currency` (`char(3)`, upper-case), `facts` (jsonb: ids and integer minor units
  only, no name, address, IP or user agent, Decision #446), `created_at` (`clock_timestamp()`).
  `ck_aml_signals_round_trip_escrow` (a round trip names its escrow) and
  `ck_aml_signals_withdrawal_wallet` (a churn or a hold names its wallet). Append-only
  (`trg_aml_signals_append_only` / `_no_truncate`, `PL403`), RLS on with no policy and no grant to
  `anon`, `authenticated` or `service_role`, so the subject never sees a row; written only by
  `finance.begin_payout` and the escrow trigger, read only through `finance.read_aml_signals`. Kept for
  the AML period (finance-model §17) and HOLD under erasure. Indexes `idx_aml_signals_subject`
  (subject, kind, newest) and `idx_aml_signals_created`; `idx_inbound_payments_settled_by` serves the
  churn and hold reads of a person's settled card payments. Row schema: `AmlSignalSchema`
  (`@projective/types/finance`).
