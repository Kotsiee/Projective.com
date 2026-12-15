# finance Schema: Policies

RLS is **always on** for `finance`. Since **2026-09-23** the schema is **exposed to PostgREST**
(Decision #68(a) lifted, with the product owner's approval — the move off fixtures). The posture is
**read-scoped, write-through-definer**: a client role may READ the money that is its own — its
wallets and their ledger, its orders, the invoices it is party to — but every write that moves money
flows through a `SECURITY DEFINER` function (see [Functions.md](Functions.md)), and no client role
holds a write privilege on a balance, a ledger line, an order, an invoice or a payout.

Exposure is three layers, and each is necessary:

1. **Schema usage** — `anon`, `authenticated`, `service_role` (`00002500`). Grants nothing by itself.
2. **Table privileges** — named per table with the narrowest privilege it needs (`00002520`); a table
   with no grant is unreachable whatever its policies say.
3. **Row policies** — every granted table has RLS on (`00002001`) and the policies below (`00002013`).

And a fourth that is easy to miss: **function privileges** (see [§ Function privileges](#-function-privileges-2026-09-23)).
Postgres grants `EXECUTE` to `PUBLIC` by default, so schema usage alone would have made every finance
function — including the ledger primitives — callable over the API.

## 🛡️ Shared authorization helpers

- **`finance.fn_owner_visible(owner_type, owner_id)`** — `SECURITY DEFINER`; true when the caller
  may see that owner's finances (self for `user`/`freelancer`; `org.is_active_business_member` for
  `business`; `org.is_active_team_member` for `team`; `org.is_enterprise_member` for
  `enterprise`; or `security.is_admin()`).
- **`finance.fn_can_view_wallet(wallet_id)`** — resolves a wallet's owner then defers to
  `fn_owner_visible`. Both are `SECURITY DEFINER` so they read the un-policied `finance.wallets`
  without recursion. Reused by every wallet-scoped policy below.
- **`finance.fn_has_vault_capability(wallet_id, user_id, cap)`** — the in-DB capability gate for
  the money-movement RPCs (a `manage_members` grant implies every capability). Since 2026-09-28 it
  also requires CURRENT membership of the owning team/business, and it is **not executable by any
  client role** — no policy calls it, and it answers for an arbitrary user id.
- **`finance.fn_can_manage_basket(owner_type, owner_id)`** — may the caller **write** this owner's
  basket? Composes the two helpers above rather than restating membership: personal owners are
  self-only; a shared owner additionally needs the `spend` vault capability on one of its wallets.
  ⚠️ **Fails closed** — an entity with no wallet or no `vault_permissions` rows has nobody who may
  write its basket (correct for a spend surface, but vault provisioning must come first — which it
  now always does: `org.create_workspace` opens the wallet, and the wallet insert trigger projects
  the members' grants, since 2026-09-28).
- **`finance.fn_can_move_wallet_funds(wallet_id)`** — strictly narrower than `fn_can_view_wallet`:
  _seeing_ a balance is ordinary membership, _moving_ it is not. Personal wallet → self only; shared
  wallet → the `spend` capability. Gates `finance.simulate_wallet_transaction` and recurring deposits.
  Pots have their own predicate, `finance.fn_can_manage_pots` (the owner, or `distribute` on a vault).
- **`finance.fn_owner_capability(owner_type, owner_id, cap)`** _(2026-09-23)_ — the owner-keyed twin
  of the above, for the settings an entity keeps once rather than per wallet: its payment
  instruments (`manage_billing`), and which refusal `save_payout_schedule` gives a member who asks
  for a currency the owner holds no wallet in (`withdraw`). Personal owners are self-only; a shared
  owner qualifies when the caller holds the capability on **any** of its wallets. Fails closed like
  `fn_can_manage_basket`.

## 🔒 Definer-only tables (RLS enabled, no policy)

Reachable only through `SECURITY DEFINER` functions and the service role; no client grant.

`finance.promo_codes` (a list of codes **is** the leak — a checkout resolves one code at a time,
server-side), `finance.ratings` (nothing reads it), `finance.idempotency_keys` (system table),
`finance.processor_customers` (the Stripe Customer each owner's cards attach to — reached only through
`card_owner_for` / `record_processor_customer` / `claim_due_deposit_rules`, Decision #126, and the
plan doors `begin_plan_checkout` / `plan_billing_customer` / `record_billing_customer`, SBP S4),
`finance.subscription_invoices` (a plan's paid invoices, SBP S4: written only by
`apply_subscription_event`, read by the Stripe reconciliation and the money views),
`finance.aml_signals` (the AML monitoring signals, Decision #529: never visible to the subject, no
grant to the service role either; written by `begin_payout` and the escrow trigger, read only through
the operator door `read_aml_signals`), `finance.card_refunds` (every card refund, FBP MR3: written by
`begin_card_refund`, `record_card_refund_attempt`, `record_refund_event` and the `charge.refunded`
door, read by an operator only through `quote_card_refund` / `read_unledgered_payments`),
`finance.stripe_reconciliation_runs`, `finance.stripe_balance_snapshots` and
`finance.stripe_reconciliation_items` (the external reconciliation, FBP MR5: written by
`record_stripe_reconciliation`, read and resolved by an operator only through
`read_stripe_reconciliation` / `resolve_stripe_reconciliation_item`), the shadow journal
`finance.journal_accounts`, `finance.journal_entries` and `finance.journal_lines` (FBP MR8a / MR8b,
Decision #463: posted only by the money doors, SELECT for the service role, read by an operator only
through `get_ledger_health`'s `journal` key) with its service-role views `finance.v_trial_balance`,
`finance.v_journal_subledger_drift` and `finance.v_journal_ties`, the service-role
`finance.v_stripe_expected_balance` view, and the
`finance.v_wallet_reconciliation` view (service role only), as is the
`finance.v_ops_unledgered_payments` ops view (Decision #200).

> **Changed 2026-09-23.** `wallets`, `transactions`, `payouts`, `payout_accounts`, `orders`,
> `order_lines`, `invoices`, `invoice_line_items`, `disputes`, `dispute_messages`,
> `contribution_agreements`, `payout_splits` and `spending_limits` are **no longer definer-only**:
> each gained a READ policy (see [§ The ledger and commerce tables](#-the-ledger-and-commerce-tables-2026-09-23)).
> Twelve of them had shipped with RLS **off** — unreachable only because the schema granted no usage.

> **Changed 2026-07-24 (`20260724112000`):** `finance.subscriptions` is **no longer definer-only**.
> It gained a subject-scoped `SELECT` policy (`View own subscriptions`) so a subject can read its
> own plan — a user must be able to see what they are paying for. **Writes remain
> definer/service-only** (a Stripe webhook owns the lifecycle); no `INSERT`/`UPDATE`/`DELETE` grant
> or policy exists for `authenticated`.

## 👁 Escrow visibility (`0205_security.sql`)

```sql
-- The payee (freelancer/team), the payer business's active members, and an individual payer can view
-- an escrow.
CREATE POLICY "View escrows" ON finance.escrows FOR SELECT TO authenticated USING (
    (payee_type = 'freelancer'::assignment_type AND payee_id = auth.uid ())
    OR (payee_type = 'team'::assignment_type AND org.is_active_team_member (payee_id))
    OR (payer_business_id IS NOT NULL AND org.is_active_business_member (payer_business_id))
    OR payer_user_id = auth.uid ()
);
```

The individual-payer arm is Decision #126 (`finance.escrows.payer_user_id`).

Writes to `finance.escrows` remain definer-only (`fn_hold_ticket_escrow` /
`fn_release_ticket_escrow` / `fn_refund_ticket_escrow` / `fn_fair_exit_release`).

## 🆕 Additive-table policies (2026-07-23 Wallet & Finance foundation)

| Table                        | SELECT                                                           | Write                                                                                          |
| :--------------------------- | :--------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| `finance.fx_rates`           | `USING (true)` for `anon` **and** `authenticated` — public reference data SSR converts a guest's prices with (Decision #69). `finance.v_fx_rates_current` (each pair's newest row) is `security_invoker`, so this policy is its read too. | Service-role / definer only: the FX feed's door `finance.record_fx_rates` (FBP DB17).    |
| `finance.verification_cases` | Subject or its members (`fn_owner_visible`-style) + admin.       | Definer / service only (verification webhook).                                                 |
| `finance.payment_methods`    | `fn_owner_visible(owner_type, owner_id)`.                        | **UPDATE only**, `fn_owner_capability(…, 'manage_billing')` — relabel / change the default. No INSERT: the processor handshake creates a method. Identity columns immutable (`trg_payment_methods_immutable`). |
| `finance.deposit_rules`      | `fn_can_view_wallet(wallet_id)`.                                 | **None** (clients hold SELECT only). A rule charges the card of the member who authorised it, so it is written only by `finance.create_deposit_rule` (`add_funds`, stamps `created_by`), `finance.update_deposit_rule` (pause / resume / re-price / archive, `add_funds`; a re-price or resume re-stamps `created_by` and re-checks the card, A13) and the scheduler. The former `FOR ALL` on `spend` let any spender rewrite another member's rule (audits/finance.md A12; `supabase/probes/deposit_rule_authority.sql`). `failure_count` / `last_error` / `created_by` guarded as a backstop (`trg_deposit_rules_derived`). |
| `finance.payout_schedules`   | `fn_owner_visible(owner_type, owner_id)`.                        | **None** (clients hold SELECT only). A schedule is a standing withdrawal that runs as its author, so it is written only by `finance.save_payout_schedule` (a withdrawal's authority: the owner, or `withdraw` on that currency's vault; stamps `created_by`) and the scheduler. The former `FOR ALL` on `fn_owner_capability(…, 'withdraw')` let a client write `created_by`, `next_run_at` and `failure_count` directly (audits/finance.md A14; `supabase/probes/payout_schedules.sql`). |
| `finance.income_smoothing`   | `user_id = auth.uid()` (or admin).                               | **None.** Enrolment is an eligibility decision (earning history, fee), made server-side; a client write let a user set `eligibility_met` and `fee_bp`. |
| `finance.wallet_pots`        | `fn_can_view_wallet(wallet_id)`.                                 | **None** (clients hold SELECT only). A pot earmarks part of the wallet's money and `auto_allocate_bp` steers future income, so pots are written by definer doors only: `finance.save_wallet_pot` and `finance.move_pot_funds` (the owner of a personal wallet, `distribute` on a vault — `fn_can_manage_pots`), the allocation on matured income and `fn_wallet_debit`'s recovery (Decision #337, ruling M6; `supabase/probes/wallet_pots.sql`). The former `FOR ALL` on `fn_can_move_wallet_funds` let any spender create and re-weight a shared vault's pots (audits/finance.md A4; `supabase/probes/wallet_pot_authority.sql`). `balance_cents` (`trg_wallet_pots_derived`) and `wallet_id` / `currency` (`trg_wallet_pots_immutable`) stay guarded as a backstop. |
| `finance.pot_movements`      | `fn_can_view_wallet(wallet_id)`.                                 | **None** (clients hold SELECT only), and append-only for every role (`trg_pot_movements_append_only`, `PL403`): written by the same pot doors. |
| `finance.vault_permissions`  | `fn_can_view_wallet(wallet_id)`.                                 | **None, by design** (2026-09-28): the table is a projection of the workspace capabilities, written only by `org.fn_sync_vault_permissions` (called by the workspace RPCs and the wallet insert trigger), backstopped by triggers on the member and role tables (Decision #226 (e)). |
| `finance.split_rules`        | `org.is_active_team_member(team_id)` (or admin).                 | Definer only. (The member stakes it resolves into are written by `finance.save_team_split`, `manage_finances`-gated.) |
| `finance.spend_approvals`    | `fn_can_view_wallet(wallet_id)` **and** (`requested_by = auth.uid()` or `fn_reads_wallet_envelopes(wallet_id)`) — one's own requests, or the whole queue for those who run the policy or decide it (BB6). | None — no client INSERT policy and no INSERT grant (2026-09-28). A request is filed by `finance.request_spend_approval` (business wallets only; needs `spend` on the wallet; a ref the business pays for; refuses a spend that needs no approval; the currency is the wallet's and the 7-day expiry is set server-side) decided by `finance.decide_spend_approval` (`approve_spend`), and withdrawn by its requester through `finance.withdraw_spend_approval` (Decision #246). The `"Request a spend approval"` INSERT policy it replaced let anybody who could see a wallet file a request in any currency with any expiry. |
| `finance.ledger_audit`       | `fn_can_view_wallet(wallet_id)`.                                 | Definer / service only (append-only, unforgeable).                                             |
| `finance.pending_releases`   | `fn_can_view_wallet(wallet_id)`.                                 | Definer / service only (window sweep).                                                         |
| `finance.statements`         | `fn_owner_visible(owner_type, owner_id)`.                        | Definer / service only (statement generator).                                                  |
| `finance.chargebacks`        | admin or `fn_can_view_wallet(wallet_id)` (NULL wallet = admin).  | Definer / service only (Stripe webhook).                                                       |

> **Rationale:** read policies are scoped to the money's owner; every mutation that moves or
> reclassifies capital is a `SECURITY DEFINER` RPC so financial invariants (fee application, splits,
> caps, idempotency) are enforced in one auditable place, never by a raw client write.

## 🆕 Additive-table policies (2026-07-24 Subscriptions, Standing & Entitlements)

Migrations `20260724112000` / `20260724113000`. The posture matches the rest of the schema: reads
are scoped to the money's owner (or public where the value _is_ the public contract), and every
mutation flows through a `SECURITY DEFINER` function.

| Table                               | SELECT                                                                             | Write                                                               |
| :---------------------------------- | :--------------------------------------------------------------------------------- | :------------------------------------------------------------------ |
| `finance.plans`                     | `USING (is_public OR security.is_admin())` — the catalogue is a public price list. | Service-role only.                                                  |
| `finance.plan_prices`               | `USING (true)` — "Read plan prices" (SBP S2): a price is part of the published terms. | Service-role only (the seed; the Stripe Price ref is SBP S4's).     |
| `finance.plan_entitlements`         | `USING (true)` — what a plan grants must be inspectable before buying.             | Service-role only.                                                  |
| `finance.subscriptions`             | `fn_owner_visible(subject_type, subject_id)`.                                      | Definer / service only (Stripe webhook owns the lifecycle).         |
| `finance.subscription_events`       | `fn_owner_visible(subject_type, subject_id)`.                                      | Definer / service only.                                             |
| `finance.entitlement_grants`        | `fn_owner_visible(subject_type, subject_id)`.                                      | Service-role only (a grant is an admin act).                        |
| `finance.standing_commission_tiers` | `USING (true)` — the published commission, one rate at every rung.                 | Service-role only.                                                  |

**A guest reads the catalogue through one door, not a table grant** (SBP S1, audit L13). The
three plan reads above are `TO authenticated`, and `00002520` grants `SELECT` on `finance.plans`,
`finance.plan_prices` and `finance.plan_entitlements` to `authenticated` only, so `anon` reads
none of them. A guest `/pricing` calls `finance.get_public_plan_catalogue()` instead: a
`SECURITY DEFINER` read of the public plans, their active prices and their entitlements, with no id,
no Stripe Price and nothing about a subscription, grant or subject, granted `EXECUTE` to `anon` and `authenticated` and revoked from `PUBLIC` (`00002510`;
`Functions.md` § Plan resolution; probe `plan_held_states.sql` §3).
| `finance.negotiated_rates`          | `fn_owner_visible(subject_type, subject_id)`.                                      | Service-role only; every row is admin-approved and time-boxed.      |
| `finance.allowance_periods`         | `fn_owner_visible(subject_type, subject_id)`.                                      | Definer only — via `fn_current_allowance` / `fn_consume_allowance`. |
| `finance.allowance_ledger`          | `fn_owner_visible(subject_type, subject_id)`.                                      | Definer only (append-only).                                         |

> **Why the catalogue and the commission rows are world-readable.** They are the platform's published
> terms. A freelancer deciding what a sale costs them, or whether Pro is worth £12.99, has to be
> able to read the exact numbers — hiding them would undercut the "earn it or accelerate it" promise
> the whole system rests on.

**Allowance write path.** `authenticated` may `EXECUTE` `fn_current_allowance` (read/roll its own
period) but **not** `fn_consume_allowance` / `fn_refund_allowance`, which are `REVOKE`d from
`public` and granted to `service_role`. Consumption therefore only ever happens through the metering
trigger on `projects.project_applications` or a backend service — a client cannot spend, refund, or
inflate its own allowance.

## 🆕 Basket, wishlist & saved cards

These three tables are **user-facing**, unlike most of the hidden ledger, so they ship with real
policies. (RLS enabled with zero policies is default-deny and is a _bug_, not a lock — root
`CLAUDE.md`, Decision #57.)

| Table                  | SELECT                                                            | Write                                                                   |
| :--------------------- | :---------------------------------------------------------------- | :---------------------------------------------------------------------- |
| `finance.baskets`      | `fn_owner_visible(owner_type, owner_id)` — any member may see it. | `FOR ALL`, `fn_can_manage_basket(owner_type, owner_id)` — needs `spend` if shared. |
| `finance.basket_items` | `EXISTS` over the parent basket with `fn_owner_visible`.          | `FOR ALL`, `EXISTS` over the parent basket with `fn_can_manage_basket`. `purchased_at` and the creator-discount columns guarded (`trg_basket_items_derived`) — only checkout marks a line purchased, and only a definer puts a discount on one. |
| `finance.saved_cards`  | `fn_owner_visible(owner_type, owner_id)`.                         | UPDATE + DELETE, `fn_owner_capability(…, 'manage_billing')` — mirrors `payment_methods`. No INSERT (the processor saves a card); display columns immutable (`trg_saved_cards_immutable`). |

> **A basket line's PRICE is not guarded, deliberately.** The basket service writes it as the
> signed-in user, so a column guard would refuse the legitimate write too. The price that matters is
> the one checkout computes: it re-prices every line from the catalogue and never charges a stored
> figure, so a tampered line fools only its own display.

> **Why read and write differ on a basket.** Any member of an entity may _see_ what the entity is
> about to buy; only a member who could actually **pay** for it may change it. A basket line is a
> proposed spend, so writing one is a spend-adjacent act, not a read. Items inherit their basket's
> reach through an `EXISTS` over `finance.baskets` — which is itself filtered by the two policies
> above — so an item is exactly as reachable as the basket holding it, with **no second copy of the
> ownership rule** to drift.

> **Saved cards and payment methods share one posture.** A saved card _is_ the display projection of
> a `finance.payment_methods` row, so the two answer "who may manage this entity's instruments" the
> same way. Until 2026-09-23 that answer was bare membership — any active member could manage an
> entity's cards — which is now `manage_billing`. The three-table instrument overlap
> (`payment_methods` / `payout_accounts` / `saved_cards`) remains flagged in root `CLAUDE.md` §8.

**`DELETE` is granted** on these three (baskets and items: `SELECT, INSERT, UPDATE, DELETE`; saved
cards: `SELECT, UPDATE, DELETE`), unlike every other `finance` table. Root `CLAUDE.md` §5 ("nothing
is hard-deleted") governs lifecycle entities and financial records; a basket line is neither — it is
an intent that has never moved money, and removing an item from a cart is genuinely a delete. The
soft path still exists where it means something (`saved_for_later`). Nothing downstream of checkout
became deletable.

## 📒 The ledger and commerce tables (2026-09-23)

READ policies only. Money moves through definer functions, so none of these carries a client write
policy — except `buyer_details`, the buyer's own form.

| Table                             | SELECT                                                                                    | Write |
| :-------------------------------- | :---------------------------------------------------------------------------------------- | :---- |
| `finance.wallets`                 | `fn_owner_visible(owner_type, owner_id)`                                                  | — |
| `finance.transactions`            | `fn_can_view_wallet(wallet_id)`                                                           | — (append-only for every role: UPDATE / DELETE / TRUNCATE raise `PL403`; the service role holds SELECT + INSERT only — Decision #186) |
| `finance.payouts`                 | `fn_can_view_wallet(wallet_id)`                                                           | — |
| `finance.fx_quotes`               | `fn_owner_visible(owner_type, owner_id)` — `"View own FX quotes"`, `00002013` (Decision #435) | — (definer: `finance.quote_fx_conversion`; frozen but for its use, `PL403`) |
| `finance.fx_conversions`          | `fn_owner_visible(owner_type, owner_id)` — `"View own FX conversions"` (Decision #435)    | — (append-only for every role, `PL403`; written by the definers `fn_execute_fx_quote`, `fn_refund_escrow_to_payer` and `convert_between_own_wallets` (FBP DB18); the service role holds SELECT + INSERT only) |
| `finance.inbound_payments`        | `fn_can_view_wallet(wallet_id)` — `"View visible inbound payments"`, `00002013` (Decision #125) | — (the Stripe doors, [Functions.md § Stripe fiat rails](Functions.md#-stripe-fiat-rails-00001230-decision-125)) |
| `finance.payout_accounts`         | `fn_owner_visible(owner_type, owner_id)`                                                  | — (`record_payout_account` / `sync_payout_account`) |
| `finance.orders`                  | `fn_owner_visible(owner_type, owner_id)` — the buyer, or the members of the buying entity | — |
| `finance.order_lines`             | `EXISTS` over its order (runs under the order's policy)                                   | — |
| `finance.tax_calculations`        | none — no client reads it (Decision #490, CK4)                                            | — (service role only: `record_tax_calculation`; read by `tax_calculation_for` and, as its owner, `place_wallet_order`) |
| `finance.client_seller_totals`    | "Sellers view their own client totals": `seller_id = auth.uid() OR org.is_active_team_member(seller_id) OR security.is_admin()` — the seller's own figure, never the client's or the public's (Decision #764) | — (the release and recovery definers only: `fn_charge_escrow_fee`, `fn_return_released_share`; SELECT to `authenticated`, ALL to `service_role`) |
| `finance.fee_taxes`               | none — no client reads it (LEGAL LG8, Decision #649)                                         | — (the `00001270` doors only; an owner reads their own through `get_fee_statement`) |
| `finance.invoices`                | admin, the issuer (`issue_from_profile` is a user **or** team id — both tested), or a member of `issue_to_business_id` | — |
| `finance.invoice_line_items`      | `EXISTS` over its invoice                                                                  | — |
| `finance.buyer_details`           | `fn_owner_visible(owner_type, owner_id)`                                                  | INSERT / UPDATE, `fn_can_manage_basket(owner_type, owner_id)` — the same read/write split as the basket these details check out under |
| `finance.disputes`                | admin, the opener, or a reader of the escrow (`EXISTS` under "View escrows")              | — |
| `finance.dispute_messages`        | `EXISTS` over its dispute                                                                  | — (definer: `finance.respond_to_dispute`) |
| `finance.dispute_evidence`        | `EXISTS` over its dispute (Decision #212)                                                  | — (definer: `finance.respond_to_dispute`) |
| `finance.contribution_agreements` | admin or an active member of the team — each member sees the whole split                   | — (definer: `org.create_workspace`, acceptance, `org.fn_rebalance_departed_stake`, `finance.save_team_split`; total held at 10000 or 0 by a deferred constraint trigger) |
| `finance.payout_splits`           | the member paid, or a reader of the escrow                                                 | — |
| `finance.spending_limits`         | `fn_can_view_wallet(wallet_id)` **and** (`member_user_id = auth.uid()` or `fn_reads_wallet_envelopes(wallet_id)`) — the member it binds, or those who run the policy or decide the queue (BB6): a plain member no longer reads every colleague's ceiling | — |

> **Child tables inherit through the parent's policy.** An `EXISTS` inside a policy runs under the
> referenced table's own RLS, so an order line is exactly as visible as its order, with no second
> copy of the rule to drift.

## 🧱 Column guards (2026-09-23)

A policy decides **who** may touch a row; it cannot say **which columns** — a `WITH CHECK` sees only
the post-image. The finance tables a client may write therefore carry column guards (the
`security.fn_guard_*` triggers, `00001001`, attached in `00001830`):

| Trigger                          | Table             | Guards                                                                 |
| :------------------------------- | :---------------- | :--------------------------------------------------------------------- |
| `trg_wallet_pots_derived`        | `wallet_pots`     | `balance_cents` — must start at zero, never written by a client        |
| `trg_wallet_pots_immutable`      | `wallet_pots`     | `wallet_id`, `currency`                                                |
| `trg_deposit_rules_derived`      | `deposit_rules`   | `failure_count`, `last_error` — the scheduler's record                 |
| `trg_deposit_rules_immutable`    | `deposit_rules`   | `wallet_id`, `currency`, `interval`, `source_method_id` (except → NULL, the card's FK `SET NULL`); `archived_at` final. **Every role**, definers included (`finance.fn_deposit_rules_immutable`) |
| `trg_payment_methods_immutable`  | `payment_methods` | owner, role, provider, external ref, brand, last4, status              |
| `trg_saved_cards_immutable`      | `saved_cards`     | owner, instrument refs, brand, last4, expiry, cardholder, BIN, creator |
| `trg_basket_items_derived`       | `basket_items`    | `purchased_at`, `discount_amount_minor`, `discount_code`, `original_price_minor` — only checkout marks a line purchased; a buyer who could write their own discount could zero their own line |

All refuse with `42501` for `anon` / `authenticated`; definer functions and the service role pass —
except `trg_deposit_rules_immutable`, which binds the doors too: a rule's identity is what its author
consented to.

## 🔑 Function privileges (2026-09-23)

With schema usage granted, Postgres's default `EXECUTE` to `PUBLIC` would have made every finance
function an API endpoint — and the ledger primitives check nothing about who is asking, because the
guarded doors that call them (`projects.fund_stage`, `complete_ticket`, `approve_stage`, the claim
path…) do the checking and run them as their owner. `rpc/fn_wallet_credit` would have credited any
wallet with any amount. So (`00002510`):

- **`EXECUTE` is revoked from `PUBLIC` and `anon` on every finance function**, and from future ones
  (`ALTER DEFAULT PRIVILEGES`). The service role keeps them all. The one `anon` door is
  `finance.get_public_plan_catalogue()`, the public price list (above).
- **The primitives are stated per function as well** — `fn_wallet_credit`, `fn_wallet_debit`, the
  three escrow hold/release/refund functions, `fn_fair_exit_release`, `fn_split_team_payout`,
  `fn_generate_consolidated_invoice`, `fn_check_spending_limit` (and, until it was
  removed 2026-09-28, `fn_seed_business_wallet`), and the business spend gate's internals —
  `fn_business_threshold`, `fn_assert_business_spend`, `fn_close_spend_cover`,
  `fn_redeem_spend_approval`, `fn_business_envelopes` (BB3 / BB4 / BB9; revoked from `PUBLIC`, `anon`
  and `authenticated`), and the per-currency param resolver `fn_param_minor` (Decision #337, ruling
  M5 (e)) — so no
  client role can be found holding one even if a broad grant lands later. Every SQL caller of them is
  `SECURITY DEFINER`, so revoking them changed nothing that worked.
- **The commission, service fee and minimum functions are internal** (Decision #764) —
  `fn_client_fee_minor`, `fn_client_fee_earned`, `fn_min_stage_price_minor`, `fn_assert_min_stage_price`,
  `fn_min_card_payment_minor`, `fn_assert_min_card_payment`, `fn_negotiated_platform_fee_bp`,
  `fn_sale_commission_minor`, `fn_fee_terms`, `fn_stage_fee_minor`, `fn_stage_fee_bp`, `fn_fee_position`,
  `fn_charge_escrow_fee`, `fn_lock_fee_positions`, `fn_return_released_share`, `fn_escrow_split_quote`,
  `fn_fair_exit_split`, `fn_escrow_returned`, `fn_clearing_days`, `fn_wallet_closing` and
  `tg_escrow_client_fee_exit` are revoked from `PUBLIC`, `anon` and `authenticated`: a negotiated rate
  and a client's total with a seller are commercial terms. `fn_open_client_approval` and
  `fn_close_client_approval` are revoked from `service_role` too, so no job can open a client's Approve.
- **`fn_reconcile_wallets` is service-role only** (Decision #186) — it reads every wallet's figures
  and writes `ops.log_entries`; `PUBLIC`, `anon` and `authenticated` are revoked explicitly. The
  trigger function `fn_transactions_append_only` is revoked from the client roles too.
- **The pending window's functions are internal or service-role** (Decision #191) —
  `fn_wallet_credit_pending` and `fn_recover_from_pending` are revoked from `PUBLIC`, `anon` and
  `authenticated` like the primitives; the sweep `fn_mature_pending_releases` is the service role's
  and the pg_cron owner's.
- **The subject-taking resolvers moved to the service role** — `fn_freelancer_payout_ready`,
  `fn_business_kyb_verified`, `fn_active_plan`, `fn_effective_limit`, `fn_has_entitlement`,
  `fn_effective_commission_bp`, `fn_effective_platform_fee_bp`, `fn_current_allowance`,
  `fn_footprint_usage`, `fn_footprint_remaining`. Each takes ANY subject, so a client grant would
  hand any signed-in account another person's KYC readiness, plan, usage and negotiated rates. A
  surface that needs the viewer's own figures should get a self-scoped wrapper — as the seller's
  commission has: `get_seller_commission` (`authenticated` only, revoked from `PUBLIC` and `anon`)
  answers only a seller about themselves or a team to its active members (Decision #337, ruling M1).
- **`authenticated` keeps exactly** the predicates the policies call (`fn_owner_visible`,
  `fn_can_view_wallet`, `fn_can_manage_basket`, `fn_can_move_wallet_funds`, `fn_owner_capability`,
  `fn_reads_wallet_envelopes` (BB6 — the `spending_limits` / `spend_approvals` SELECT policies ask it)
  — a policy expression runs as the invoking role, so these must stay executable), the two public
  resolvers (`fn_audience_for`, `fn_subject_standing_level`), the param-gated
  `simulate_wallet_transaction`, the five commerce doors — `get_purchase_owner`,
  `list_purchase_owners`, `resolve_promo_code`, `set_invoicing_terms`, `place_wallet_order`
  ([Functions.md § Commerce doors](Functions.md#-commerce-doors-00001210)) — the three wallet
  movements, `transfer_funds`, `distribute_vault`, `decide_spend_approval`
  ([Functions.md § Wallet movements](Functions.md#-wallet-movements-00001210-12)), the workspace
  money RPCs, `save_team_split`, `save_split_rule`, `preview_team_split`, `save_spend_policy`,
  `preview_spend_envelope` (BB9), `request_spend_approval` ([Functions.md § Workspace money governance](Functions.md#-workspace-money-governance-00001210-13),
  2026-09-28), and the requester's `withdraw_spend_approval` (BU2, Decision #246 — revoked from
  `PUBLIC` and `anon`), and the billing doors `get_billing_settings`, `set_billing_controls`,
  `place_on_account_order`, `get_on_account_standing`, `pay_invoice` (`00001250`). Each checks the
  caller itself; none takes a subject it does not re-authorise.
  `fn_spend_ref` (what a request is for) is revoked from every client role: it reads any business's
  rows, so only `org.get_workspace_detail` calls it.
- **`fn_has_vault_capability` lost its `authenticated` grant** (2026-09-28): it answers for an
  arbitrary user id, so exposing it was a capability oracle, and no policy calls it — its callers are
  the definer predicates and money RPCs, which run it as its owner.
- **`fn_purchase_owner_json` is internal** — it builds the owner projection for the two owner doors and
  is callable by neither client role, because it answers for whatever owner it is handed.
- **The seller's promo doors** (`save_promo_code`, `archive_promo_code`, `list_own_promo_codes`;
  MARKETPLACE CK2, Decision #536) are granted to `authenticated` and check the caller's right to issue
  for the seller themselves (`fn_can_issue_promo`); `fn_can_issue_promo`, `fn_promo_covers` and
  `fn_promo_code_json` are internal. `promo_codes` keeps no policy and no client grant.
- **`resolve_promo_code` takes an account and the basket's products** (`(text, text, uuid, uuid[])`,
  FBP DB19, CK2): `authenticated` keeps
  it, and it counts the account's past uses only when `fn_owner_visible` lets the caller see that
  account (reviewed in `function_grants.sql` (d)). **The order-refund writer and its helpers are
  internal** — `fn_record_order_line_refund`, `fn_order_line_of_escrow`, `fn_order_line_delivery_began`,
  `fn_roll_up_order_status` and `fn_promo_uses` are `REVOKE`d from PUBLIC, anon and authenticated and
  reached only through the refund doors and the promo doors, which run them as their owner.
- **`simulate_wallet_transaction` is revoked from `service_role` explicitly**, AFTER the blanket
  service-role grant in the same file: that grant would otherwise hand it back, and a context with no
  `auth.uid()` is exactly what gate 2 below refuses.
- **The Stripe fiat rails split by door** (`00001230`, Decision #125). The user doors —
  `begin_card_payment`, `attach_card_payment`, `abandon_card_payment`,
  `begin_identity_verification`, `attach_identity_session`, `abandon_identity_verification`,
  `payout_account_for`, `record_payout_account` — go to `authenticated` only, and each authorises the
  caller itself. The processor doors — `settle_card_payment`, `record_card_payment_failure`,
  `apply_identity_event`, `sync_payout_account`, `record_transfer_created`, `record_dispute_opened`,
  since Decision #202 `record_transfer_reversed`, `record_bank_payout` and `fn_claim_stale_payouts`,
  and since audits/finance.md H3 `record_dispute_updated` and `record_charge_refunded` — are revoked from
  `PUBLIC`, `anon` **and `authenticated`** and granted to `service_role` alone: they say that money
  arrived or that a person is verified, facts only the signature-checked webhook may assert. The
  internal helpers (`fn_claim_stripe_event`, `fn_complete_stripe_event`, `fn_stripe_event_replay`,
  `fn_release_stripe_event`, `fn_payout_owner`, `fn_open_chargeback`) are revoked from every role including `service_role`
  — only the definer doors call them. `payments.contract.test.ts` reads this file and fails if a
  processor door is ever granted to a client role.
- **`finance.inbound_payments`** carries `SELECT` for `authenticated` (bounded by its policy) and
  `ALL` for `service_role`; no client role holds a write privilege on it (`00002520`).

## 🧪 `finance.simulate_wallet_transaction` — the param-gated simulator

Not a policy but a permission decision that belongs beside them. The function **moves real money**
(see [Functions.md](Functions.md)); four gates stand in front of it and every one must hold:

1. `security.platform_params.finance_simulation_enabled` is true — **seeded `false`, fails closed**.
2. `auth.uid()` is present (a service-role or cron context is refused outright).
3. `finance.fn_can_move_wallet_funds` holds on **every** wallet touched — source _and_ destination.
4. `EXECUTE` is granted to `authenticated` **only** — never `anon`, and deliberately not
   `service_role` (it has no `auth.uid()`, so gate 2 would refuse it anyway; granting it would
   advertise a bolted door).

> Gate 3 is wider than "own the source wallet". A credit-only type (`top_up`, `escrow_release`,
> `refund`) with no destination check would let any signed-in caller **mint balance into a
> stranger's wallet** — so the destination is checked with the same predicate.
