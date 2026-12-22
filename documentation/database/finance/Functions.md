# finance Schema: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute none of them. The full allowlist, one reason per line, is in
`supabase/probes/function_grants.sql`.

The `finance` engine is **ticket-centric**. Money moves only through `SECURITY DEFINER` functions:
the client-facing, **stage-level** actions live in the `projects`/`org` schemas and invoke this
engine internally (see [`../projects/Functions.md`](../projects/Functions.md) once populated, and
[`../org/Functions.md`](../org/Functions.md) for the workspace console, whose money governance lives
here in [§ Workspace money governance](#-workspace-money-governance-00001210-13)).

Since 2026-09-23 the schema **is** on the PostgREST allow-list, so the signed-in user reads their
wallets, ledger, orders and baskets directly, under RLS ([Policies.md](Policies.md)). That made
`EXECUTE` a real boundary: **no finance function is callable over the API by default**. `PUBLIC`
and `anon` hold `EXECUTE` on none of them, the ledger and escrow primitives below are service-role
only, and `authenticated` holds exactly the predicates the policies call plus the param-gated
simulator — the full list is in
[Policies.md § Function privileges](Policies.md#-function-privileges-2026-09-23).

All functions are `SECURITY DEFINER` with a pinned `search_path` unless noted.

## Ledger primitives (migration `0009`)

- **`finance.fn_wallet_credit(owner_id, owner_type, currency, amount, reason, ref_table, ref_id)`**
  — credit an **existing** wallet: increments `balance_cents` and appends a `transactions` line with
  the new `balance_after_cents`. A missing wallet (owner · type · currency, matched exactly) raises
  **`PW404`** (Decision #186) — it used to return silently, so a credit could vanish. A caller that
  may be the first to pay an owner runs `fn_ensure_wallet` first. A non-positive amount is still a
  no-op.
- **`finance.fn_wallet_debit(...)`** — the debit counterpart (the `balance_cents >= 0` CHECK
  enforces sufficient funds; a missing wallet raises `PW404`), and **the one place a wallet's pots
  are enforced** (Decision #337, ruling M6; signature unchanged). It locks the wallet row and sorts
  every reason into one of two lists; a reason in neither raises `22023`, so a new writer must choose.
  **Voluntary** (`escrow_hold`, `order_payment`, `invoice_payment`, `transfer_out`,
  `team_distribution`, `payout`): when the balance covers the amount but the balance minus the active
  pots does not, it raises `PF402` `earmarked: <earmarked> of this wallet is set aside in pots, so
  <available> is available…` with `DETAIL` `{wallet_id, amount_minor, earmarked_minor,
  available_minor}`. **Involuntary** (`chargeback`, `refund`): it debits as before and, if the pots
  now earmark more than the wallet holds, shrinks them newest first (`created_at DESC, id DESC`) by the
  excess, each by a `recovery` `finance.pot_movements` row keyed to the debit (`transactions`). A new
  money flow that debits adds its reason to one list. DB18's own-wallet conversion reuses #435's
  `fx_conversion` and `fx_spread`, both voluntary, so it never reaches earmarked money.
- **`finance.fn_check_spending_limit(wallet_id, member, amount)`** → boolean — enforces a member's
  `finance.spending_limits` envelope and counts the spend against it, **atomically** (rewritten
  2026-09-28, signed off by the product owner): the row is locked `FOR UPDATE`, the period is rolled
  when lapsed (`weekly` / `monthly` to the next week/month boundary; `total` never resets), the
  `per_transaction_cents` ceiling and the remaining cap are checked, and the spend is added — so two
  concurrent spends cannot both fit under one cap. A `NULL` cap is "no ceiling"; no row at all is
  "no envelope" (true). The previous body read then wrote without a lock, ignored
  `per_transaction_cents` and `period_interval`, and so counted a lifetime total as the month.
  Business money reaches it only through the spend gate below; a team or enterprise vault still
  calls it directly (the basket, a transfer out).
- **`finance.fn_business_threshold(wallet)`** → bigint (`00001210`, BUSINESSES_AUDIT BF19) — the
  approval threshold that governs one vault: `wallets.approval_threshold_cents`, else the platform's
  `vault_approval_threshold_cents` in the wallet's currency (`fn_param_minor`), else `0` (none).
  Every threshold read uses it — the business basket, the spend gate, `request_spend_approval`,
  `fn_redeem_spend_approval`'s `DETAIL` and the auto-fund drain. Revoked from `PUBLIC`, `anon`,
  `authenticated`.
- **`finance.fn_param_minor(key, currency)`** → bigint (`00001200`, Decision #337, ruling M5 (e)) —
  one per-currency `security.platform_params` value in that currency's minor units: the map's entry
  for the currency (trimmed, upper-cased), else its `"default"`, else `NULL`. A bare number, the
  flat shape these params had before the maps, reads as `{"default": n}`, so a database still
  holding one keeps its approval threshold rather than silently losing it. Each caller decides what
  `NULL` means: no threshold (`fn_business_threshold`; `org.get_workspace_detail`'s
  `platform_threshold_minor`), or no paying on account (`place_on_account_order` refuses;
  `get_on_account_standing` reads a limit of 0). `LANGUAGE sql STABLE`; revoked from `PUBLIC`,
  `anon`, `authenticated` (`00002510`). A member's read of the map (the checkout pre-flight)
  resolves it with `@projective/types/finance` `paramMinor`, the same rule over
  `PerCurrencyMinorSchema`.
- **`finance.fn_assert_business_spend(wallet, actor, amount, ref_table, ref_id, count_envelope =
  true)`** → void (`00001210`, BUSINESSES_AUDIT BF21 / BF22 / §4.2) — **the one business spend
  gate**, called in the transaction that moves the money by `place_wallet_order` (and so
  `place_on_account_order`), `transfer_funds` (business or enterprise source), `projects.fund_stage`,
  `projects.fund_ticket`, `projects.fund_paid_revision`, the card escrow lock
  (`begin_card_payment`, as a check) and the two escrow holds. An **enterprise** vault is held to (b)
  only (audits/finance.md K4): its envelope stays its door's own check. Any other wallet returns at once —
  team and personal spending keep their own rules. A business:
  (a) the business is `active` — `org.fn_assert_business_active`, else `55000`
  `business_not_active: …` (BB5; asserted on every call, counted or not);
  (b) KYB — `fn_kyb_missing`, else `PK403` `kyb_required: …` (`DETAIL` names `<owner_type>_id`);
  (c) the **actor's** envelope — `fn_check_spending_limit(wallet, actor, amount)`, never the project
  owner's; over the cap or the per-transaction ceiling, an approved request for this ref may still
  carry it (finance-model §14) — it is redeemed and the spend counted past the cap — else `PA403`
  `over_limit: …` with the redeemer's `DETAIL` plus `reason: 'over_limit'`;
  (d) the threshold — at or above `fn_business_threshold`, `fn_redeem_spend_approval` (else `PA403`
  `needs_approval: …`). One approval clears (c) and (d) for one spend and is consumed once.
  **Counted once:** the earliest door the actor touches makes the full check and leaves a
  transaction-local cover (`finance.spend_cover`, bound to `pg_current_xact_id()`) for the holds
  beneath it — a basket or a stage opens a budget on the wallet, closed by its door with
  `fn_close_spend_cover`; `fund_ticket` / `fund_paid_revision` leave one ref for the hold they call.
  A call the cover still pays for (for no more than was counted) re-asserts KYB and passes without
  counting again — so a basket ticket line counts once, against the buyer. A refused
  subtransaction rolls its cover back. `count_envelope = false` is a **check**: KYB and the
  threshold (`fn_redeem_spend_approval(…, p_consume => false)`), nothing counted, consumed or
  covered — the card escrow lock before anyone is charged; settlement runs the real gate. Refs:
  `baskets` · `project_stages` · `tickets` · `revisions` · `transfers`. Definer, `search_path = ''`;
  revoked from `PUBLIC`, `anon`, `authenticated`. TS: `@projective/types/finance` `SpendGateReason`
  / `SPEND_GATE_REFUSAL` / `SpendGateDetailsSchema`, mapped by `packages/backend/core/spend-gate.ts`.
  Probe: `supabase/probes/business_spend_gate.sql`.
- **`finance.fn_close_spend_cover(wallet)`** → void (`00001210`) — drops what a basket or stage door
  left of its cover on one wallet once its holds are made (the unspent budget, any untaken ref), so a
  later door in the same transaction is never waved through on that door's count. Revoked as above.
- **`finance.fn_person_wallet_type(user)`** → text (2026-09-28) — the wallet type a person actually
  holds: an existing `freelancer` wallet wins over a `user` one; with none, a freelancer profile means
  `freelancer`, else `user`.
- **`finance.fn_ensure_wallet(owner_type, owner_id, currency)`** → uuid (2026-09-28) — the owner's
  wallet in that currency, created if missing. Run before the first credit to an owner who may never
  have held one, because `fn_wallet_credit` refuses a missing wallet (`PW404`). A personal wallet for
  a 13–17 account is refused (`PM403`) by `trg_wallets_owner_adult` below, whichever path inserts it.
- **`finance.fn_team_split_plan(team_id, payout)`** → jsonb (2026-09-28) — the team payout plan
  (finance-model §5), **one implementation** read by the release and by the console's preview, so
  what a team is shown it will receive is what it receives. Integer arithmetic, floored at every cut:
  `benevolent_dictator` → everything to the vault; `finders_fee` → the finder's fixed cut first, then
  co-op on the remainder; `co_op` → the vault's `vault_bp`, then each ACTIVE member's `percent_bp` of
  the rest, and whatever does not divide (or is unallocated) is dust to the vault. No active rule =
  co-op with no vault cut. **The template applied is the one the team's plan unlocks at release**
  (Decision #337, ruling M10 (a); FBP DB20): a stored `finders_fee` or `benevolent_dictator` rule
  whose `split_template_<type>` entitlement the team does not hold (`fn_has_entitlement('team', …)`)
  plans as `co_op` with the rule's own `vault_bp`, and `rule_type` reports `co_op`. Nothing is written
  to `split_rules`: the stored rule stays, and an upgrade applies it again. **A finder who is not an
  active member** is paid 0: the finder's cut joins the members' pool, the vault's cut is the one it
  takes with the finder paid, and dust still goes to the vault. Returns `{payout_minor, rule_type, vault_bp, finder_user_id, finder_minor,
  vault_minor, members:[{member_user_id, percent_bp, amount_minor}], dust_minor, vault_total_minor}`.
  **Invariants** (property-tested by `supabase/probes/team_split_properties.sql` over 600 generated
  cases — 2–15 members, stakes totalling 10000 bp, payouts 1–10⁹ minor units, every template; TEAMS_AUDIT
  B9; the generated cases run on Pro Team, and four more cover ruling M10 (a): a Team Free team's
  stored finder's fee plans as co-op, a departed finder is paid 0, an upgrade pays the finder again, a
  Team Free Benevolent Dictator plans as co-op with its 10000 bp vault cut): with `payout` the
  released gross less its stage commission, Σ member `amount_minor` + `finder_minor`
  + `vault_total_minor` = `payout` **exactly**; `pool = payout − finder_minor − vault_minor` and each
  member cut = ⌊pool × `percent_bp` / 10000⌋, listed by `percent_bp` desc then member id; `dust_minor`
  = pool − Σ member cuts ∈ [0, members with a stake) and is added to `vault_total_minor`
  (= `vault_minor` + `dust_minor`); `benevolent_dictator` cuts no member and the vault takes all of
  `payout`; the same inputs — however the stakes were written — give the same plan, and the preview
  and the release credits agree with it to the minor unit. This **money** remainder (dust → the Team
  Vault) is distinct from the **stake** remainder of a departure rebalance, which goes to the largest
  absorber (`org.fn_rebalance_departed_stake`, `database/org/Functions.md`): stakes must total 10000 bp
  and the vault holds no stake (`finance-model.md` §14).
- **`finance.fn_split_team_payout(escrow_id, team_id, payout, currency, reason = 'escrow_release', days = NULL)`**
  — pays a team's released escrow out by `fn_team_split_plan`. `days` is the clearing window the
  release earned (`fn_clearing_days` of the TEAM's Standing, after a client's own Approve; Decision
  #764), passed to every credit; `NULL` is the platform's window. Every member share and the finder's cut
  is a real credit to the person's real wallet (`fn_person_wallet_type` + `fn_ensure_wallet`), a
  `payout_splits` row is written only beside its credit, and the team vault is credited its cut plus
  the dust (`<reason>_vault_retention`) — conserved to the minor unit. **Rewritten 2026-09-28** (signed
  off by the product owner; new 5-arg signature): the previous body credited `user` wallets that
  freelancers do not hold, so every share vanished silently, and it ignored the vault cut entirely.
  `fn_fair_exit_release` now passes `'fair_exit_release'` as the reason.
- **`finance.fn_assert_team_split_total()`** — trigger function for the deferred constraint trigger
  `trg_contribution_agreements_total` (`AFTER INSERT OR UPDATE ON finance.contribution_agreements`,
  `DEFERRABLE INITIALLY DEFERRED`, `00001830`): a team's stakes must total exactly 10000 bp, or 0 (no
  split agreed yet) — `23514` otherwise. Deferred so a rebalance may move basis points between rows
  one statement at a time.
- **`finance.fn_sync_vault_on_wallet()`** — trigger function for `trg_wallets_sync_vault_permissions`
  (`AFTER INSERT ON finance.wallets`, `00001830`): a new team or business wallet is governed from
  birth — `org.fn_sync_vault_permissions` projects the entity's members onto it.
- **`finance.trg_wallet_owner_adult()`** (PRD-C37, Decision #736) — trigger function for
  `trg_wallets_owner_adult` (`BEFORE INSERT OR UPDATE OF owner_type, owner_id ON finance.wallets`,
  `00001830`): a personal (`user` or `freelancer`) wallet whose owner is not provably 18
  (`org.fn_is_minor`, which fails closed for an identity with no profile) is refused with `PM403`,
  the error of every money door (`org.fn_assert_adult`). It sits on the table because a wallet row
  has several writers: `fn_ensure_wallet`, the inline seller and royalty inserts of
  `place_wallet_order` and the member insert of a team distribution (`00001210`). An insert that
  meets an existing wallet (`ON CONFLICT DO NOTHING`) is checked too. Team, business and
  enterprise wallets pass: their people are checked where they are seated
  (`org.trg_workspace_member_adult`). `SECURITY DEFINER`, `search_path = ''`. Proven by
  `supabase/probes/age_policy_v2.sql` § Wallets.

## Escrow lifecycle (migrations `0009`, `0305`, `0310`)

- **`finance.fn_hold_ticket_escrow(ticket_id)`** → escrow id — holds escrow when a lock trigger
  fires (debits the payer wallet; prefers an accepted team assignment as payee). The amount is the
  ticket's price in its current stage, `projects.fn_ticket_stage_price` — the stage's one price, the
  same for every ticket in it (Decision #769) — plus the deadline bonus held beside it (`projects.fn_ticket_stage_bonus`, FBP
  DB13: ⌊price × `deadline_bonus_bp` / 10000⌋ when the project allows bonuses and the stage, else the
  ticket, has a due date) and the client's service fee on the price (`fn_client_fee_minor`, 3.5%
  capped at £50 an escrow, never on the bonus; Decision #764), in ONE debit and one escrow row that
  records all three (`amount_cents`, `deadline_bonus_cents`, `client_fee_cents`; `hold_total_cents` is
  their sum) and the cut-off (`bonus_deadline_at`). The balance, the spend gate, the approval threshold
  and the PF402 `DETAIL` count the whole hold. It is the same figure `place_wallet_order`'s ticket
  lines, `begin_card_payment`'s ticket and stage intents, `fund_with_conversion` and the auto-fund
  queue and drain read (`projects.fn_ticket_stage_hold`). **A hold that cannot
  be made is refused, never skipped (Decision #165):** `PF402`, a "Needs funding — …" message, and
  `DETAIL` = `{state: 'needs_funding', reason, amount_minor, currency}` with `reason` one of `no_price`
  · `below_minimum` (the stage's price is under `min_stage_price_minor`, £5; Decision #764)
  · `no_wallet` (no payer wallet in the project's currency) · `insufficient_funds` (checked for both
  wallet types — a business no longer relies on the `balance_cents` CHECK) · `spending_limit` ·
  `needs_approval` · `kyb_required` (the business spend gate refused it. Its `DETAIL` is merged in:
  `{wallet_id, business_id}` for KYB; `{wallet_id, ref_table, ref_id, threshold_minor}` for an
  approval. The gate's `55000 business_not_active` is not a funding refusal: it is re-raised
  unchanged). A missing
  stage is not a funding problem → `check_violation`; a missing payee is a **prepaid** hold (Decision
  #197): the escrow is written with `payee_type`/`payee_id` NULL and `expires_at` = `now()` +
  `finance.fn_prepaid_escrow_ttl_hours` (Decision #428 — the hold is on the ticket's current stage by
  construction, so the clock is that stage's), only the client is told ("It is paid to whoever claims
  it, and comes back to your wallet if nobody does within 7 days."), and the claim binds it. The payee is `finance.fn_ticket_payee`. Already held (a held escrow with no
  `revision_id`) → `NULL`, the one early return. **A prepaid stage (Decision #430):** before it would
  debit, it asks `finance.fn_activate_ticket_reservation` — a `reserved` escrow on the stage the
  ticket is at becomes the hold, with no second debit and nothing to refuse. **Concurrent holds (Decision #189):** the check
  cannot see a sibling transaction's uncommitted hold, so the INSERT is the arbiter —
  `uq_escrows_ticket_base_held` makes the later one wait, and once the first commits it gets
  `unique_violation`, which the function reads as "already held": `NULL`, nothing debited, no notice.
  A `unique_violation` on any other constraint is re-raised. A business payer's hold goes through
  `fn_assert_business_spend` (ref `tickets`): when a door (`fund_stage`, `fund_ticket`, the basket)
  gated this spend for its funder in this transaction, its cover passes the hold without counting
  again; otherwise the hold is **automatic** (a claim, the Chain Reaction, the auto-fund drain) and
  the spender is the **project owner** (`projects.projects.owner_user_id`) — never `auth.uid()`, which
  here is the freelancer whose claim triggered it. The gate's `PA403` / `PK403` become this `PF402`, so
  every caller that turns a refused hold into Needs funding still does. On success it sets
  `payment_status = 'escrow_funded'` and notifies the payee ("Funded — you can start") and, unless the
  client made the hold themselves (`auth.uid()`), the project owner, both `escrow.funded` with a
  `?tkv=` ticket link. `search_path = public, finance, projects, org, comms, auth`.
- **`finance.fn_ticket_payee(stage_id, assignee_id)`** → `(payee_type, payee_id)` (Decisions #197,
  #466) — the one payee rule the hold, the bind and the reservation's activation share. **Both NULL
  until somebody holds the ticket** (`assignee_id` NULL): an escrow nobody claimed earned nothing, so
  it is held prepaid, with its refund clock (#428), whatever seat the stage has. This is one rule for
  every kind of project: a team seller's bought service and a brief whose stage hired a team now bind
  at the claim, as a solo seat, a One-Off (#457 (c)) and an unhired brief always did. Before #466 an
  accepted team seat bound every ticket on its stage at the hold, so the TTL never swept it,
  `approve_stage` released it and a stage Fair Exit paid a share of it (#456 (b)). Once someone holds
  the ticket: an accepted team seat on the stage (the release splits it across the team), else the
  assignee. Internal (`EXECUTE` revoked from `PUBLIC`, `anon`, `authenticated`).
- **`finance.fn_bind_ticket_escrow(ticket_id)`** → escrow id or `NULL` (Decision #197) — names the
  payee of a PREPAID held escrow when a claim or assignment gives its ticket one. Called by
  `projects.fn_ticket_escrow_sync` before it would hold; `NULL` (nothing unbound, or still no payee)
  lets the ordinary hold run. Debits nothing; clears `expires_at` (Decision #428 — from here an
  unstarted claim is the claim TTL's, `claim_ttl_minutes`); tells the new payee "Funded — you can
  start" (`escrow.funded`). Internal, revoked as above. A `reserved` escrow is never bound here: it
  has no stage at work yet (Decision #430). Binding fixes a held bonus's deadline
  (`fn_stamp_bonus_deadline`, Decision #572 (c)), as `fn_activate_ticket_reservation` does when it
  holds a reservation bound.
- **`finance.fn_reserve_ticket_stage_escrow(ticket_id, stage_id)`** → escrow id or `NULL` (Decision
  #430) — prepays ONE later stage: refuses (`check_violation`) the stage the ticket is funded in (that
  one is held, never reserved) and any stage `projects.fn_ticket_stage_fundable` refuses (`prepaid` →
  `NULL`, `unpriced` → the hold's `PF402 no_price`); prices it with `projects.fn_ticket_stage_price`
  and prepays that stage's deadline bonus, judged against that stage's own date, and its service fee in
  the same debit; the hold's payer, wallet and `PF402` `below_minimum` / `no_wallet` /
  `insufficient_funds` refusals (`DETAIL` adds
  `stage_id`); inserts a `reserved` row (no payee, no `expires_at`) and debits `escrow_hold`
  (`fn_wallet_debit`, so a pot's earmark refuses it like any voluntary debit). It does **not** ask the
  business spend gate: its one door, `projects.fund_ticket`, counted the whole selection once. A
  concurrent reservation of the same stage loses on `uq_escrows_ticket_stage_reserved` → `NULL`. One
  `ticket_history` row `stage_prepaid` (`new_stage_id` = the stage; amount, currency). Internal.
- **`finance.fn_activate_ticket_reservation(ticket_id)`** → escrow id or `NULL` (Decision #430) — the
  ticket's current stage's reservation becomes its held escrow under the hold's payee rule
  (`fn_ticket_payee`): bound when someone holds the ticket (to the stage's team seat, if it has one),
  else prepaid with `expires_at` starting now. `NULL` with no stage, a base escrow already held (`uq_escrows_ticket_base_held`, also
  on a concurrent hold), or no reservation there. Sets `payment_status = 'escrow_funded'`, writes
  `prepaid_stage_held` and tells a present assignee "Funded — you can start". Called by
  `fn_hold_ticket_escrow` and `projects.fn_ticket_prepay_sync`. Internal.
- **`finance.fn_refund_ticket_reservations(ticket_id, stage_id DEFAULT NULL, reason DEFAULT
  'ticket_ended')`** → integer refunded (Decision #430) — every reservation of the ticket, or one
  stage's, back to its payer whole (`escrow_refund`, no commission, and its service fee as
  `service_fee_refund`), each flip conditional on still being
  `reserved` under the ticket's row lock (Decision #188), each logged `prepaid_stage_refunded`
  (`changes.reason`: `ticket_completed` · `ticket_cancelled` · `ticket_deleted` · `stage_removed` ·
  `prepaid_ttl_expired` · `sent_to_new` · `funding_stage_reserved` · `refunded_by_payer`, the last
  three Decision #556; actor `auth.uid()`, else the client person). The payer's own door for one
  stage is `projects.refund_ticket_stage_reservation`. Internal.
- **`finance.fn_prepaid_escrow_ttl_hours(project_id)`** → integer (Decision #428, `LANGUAGE sql`,
  STABLE, definer) — the prepaid refund window: `security.platform_params`
  `prepaid_service_ttl_hours` (default 120) when `projects.projects.source_blueprint_id` is set (a
  productised service), else `prepaid_project_ttl_hours` (default 168); never below 1. Internal.
- **`finance.fn_sweep_expired_prepaid_escrows(p_now timestamptz DEFAULT now(), p_limit integer
  DEFAULT 200)`** → integer refunded (Decision #428; job `finance-sweep-expired-prepaid-escrows`,
  :04 / :19 / :34 / :49). Every `held` escrow with no payee and `expires_at <= p_now`, earliest first:
  its ticket row is locked `FOR UPDATE SKIP LOCKED` (the claim's and the refund's own lock order, so a
  claim binding it concurrently either wins or is skipped this run), the escrow is re-read under the
  lock, a ticket somebody holds is left to the claim TTL (which re-arms a lapsed claim on a prepaid
  escrow with a fresh `expires_at`, Decision #516), and `fn_refund_ticket_escrow` returns it
  whole, service fee included, to the payer's wallet (`payment_status = 'refunded'`, Decision #605; the ticket keeps its column). One
  `ticket_history` row `prepaid_ttl_expired` (actor the client person,
  `COALESCE(client_user_id, owner_user_id)`; `changes` = escrow, stage, amount, currency, the deadline,
  `prepaid_stages_refunded`) and one mandatory `escrow.refunded` to the client person with a `?tkv=`
  link. The ticket's reservations go back with it (`fn_refund_ticket_reservations`, reason
  `prepaid_ttl_expired`, Decision #430): nobody claimed the work, so nothing later can start.
  `service_role` only.
- **`finance.fn_hold_revision_escrow(revision_id)`** → escrow id (Decision #167) — one MORE held
  escrow on a paid revision round's ticket, at the round's `price_cents` plus the service fee on it,
  beside the one already held
  for the work. The row names its round (`revision_id`), so it is never taken for the base escrow and
  a round is held once (`uq_escrows_revision`, Decision #189). Same payee rule (an accepted team seat, else the ticket's assignee; none →
  `check_violation`) and the same refusal shape as `fn_hold_ticket_escrow` under #165: `PF402` with
  `DETAIL` `{state: 'needs_funding', reason: no_price | below_minimum | no_wallet | insufficient_funds |
  spending_limit | needs_approval | kyb_required, amount_minor, currency}` — through the spend gate
  with ref `revisions`, covered by `fund_paid_revision`'s own gate. The gate's `DETAIL` is merged in
  the same way (`{wallet_id, business_id}` for KYB; `{wallet_id, ref_table, ref_id, threshold_minor}`
  for an approval), and its `55000 business_not_active` is re-raised unchanged, not turned into
  `PF402`. Internal (`EXECUTE` revoked from `authenticated`); only
  `projects.fund_paid_revision` calls it, under a lock on the round. Released with the ticket's other
  held rows by `fn_release_ticket_escrow`.
- **`finance.fn_release_ticket_escrow(ticket_id)`** — releases held escrow to the payee, less the
  seller's stage commission (`fn_charge_escrow_fee`: 12% / 10% / 8% by what this client has already
  released to this seller, £1 minimum; Decision #764), and routes team payees through
  `fn_split_team_payout`. Before the first release it locks every pair the ticket's escrows touch in one
  order (`fn_lock_fee_positions`). The client's service fee is earned as the escrow exits
  (`trg_escrow_client_fee_exit`). The credit clears in the platform's 7 days, or in the seller's
  Standing window when a client's explicit Approve opened it (`fn_clearing_days`). **Deadline bonus (FBP DB13):** paid with the
  release (`amount + bonus − commission`, the commission on the amount alone; `deadline_bonus_outcome = 'paid'`)
  when `fn_escrow_bonus_met` says the deadline was met; otherwise the payee gets `amount − commission` and
  `trg_escrows_bonus_exit` refunds the bonus to the payer fee-free. **Exactly once under concurrency** (Decision
  #188): it locks the ticket row, then each held escrow `FOR UPDATE` in id order, and flips it with
  `UPDATE … WHERE id = r.id AND status = 'held' RETURNING id`; no row back means another caller
  settled it first, and nothing is credited. Before #188 the loop read without a lock and the flip
  did not re-check `status`, so two concurrent settlements of one ticket under READ COMMITTED (two
  `approve_stage` calls, or `complete_ticket` racing `approve_stage`) both paid the payee.
  **Unbound (Decision #197):** a held escrow with no payee — prepaid, never claimed — is refunded to
  its payer (`fn_refund_ticket_escrow`, under the ticket lock) instead, so a completed, removed or
  cancelled ticket nobody claimed never pays out to nobody. **Open dispute (audits/finance.md L9):** a
  held escrow with a live dispute (`fn_escrow_has_open_dispute`) is not released — `PD409`
  `dispute_open`, through `fn_assert_no_open_dispute` — so every caller (approval, completion, the
  ghosting auto-approve to come) waits for the ruling.
- **The deadline bonus primitives** (`00001200`, FBP DB13; Decision #337, ruling M7 (A); Decisions
  #468 (A), #572), all internal, revoked from every client role:
  - **`finance.fn_stamp_bonus_deadline(escrow_id)`** → void — fixes a held bonus's `bonus_deadline_at`
    from its stage's cut-off as the ticket stands when the escrow is bound to its payee
    (`fn_bind_ticket_escrow`, a bound `fn_activate_ticket_reservation`); a stage that no longer carries
    a due date gives the bonus back at once (`fn_refund_deadline_bonus`).
  - **`finance.fn_refund_deadline_bonus(escrow_id)`** → bigint — flips a still-held bonus to
    `refunded` and credits it to the payer fee-free (`deadline_bonus_refund`, through
    `fn_refund_escrow_to_payer`, so a converted escrow returns it in the payer's own currency). The flip
    is conditional, so it returns a bonus once. Returns what was credited.
  - **`finance.fn_escrow_bonus_met(escrow_id)`** → boolean (`LANGUAGE sql`, STABLE) — true when the
    submission the release settles on that ticket and stage (the accepted one, else the one still
    `pending_review` when the whole stage is approved) was sent (`sent_at`, else `created_at` for a
    row older than the column) before `bonus_deadline_at`. No such submission → false.
  - **`finance.fn_escrow_returned(escrow_id)`** → bigint — everything the hold has given back: the sum
    of every refund credit naming the escrow (`escrow_refund`, `fair_exit_refund`,
    `deadline_bonus_refund`, `service_fee_refund`). `fn_generate_consolidated_invoice` subtracts it from
    `hold_total_cents`, so money returned is never billed (Decision #764).
  - **`finance.tg_escrow_bonus_exit()`** — `trg_escrows_bonus_exit` (`00001830`, AFTER UPDATE OF
    status, per row): an escrow that becomes `released` or `refunded` with its bonus still held gives
    the bonus back. A met release has marked it `paid` in the same UPDATE, so every other exit (a
    missed deadline, `fn_fair_exit_release`, a dispute ruling that refunds or splits,
    `fn_refund_ticket_escrow`, the prepaid sweep, `fn_refund_ticket_reservations`, a cancelled project)
    refunds it without knowing it. A ruling that releases goes through `fn_release_ticket_escrow`, so it
    pays a bonus that was met (Decision #795 (b)).
  Probe: `supabase/probes/deadline_bonus.sql`.
- **`finance.fn_assert_no_open_dispute(escrow_id)`** → void (`00001200`, internal, no grant) — raises
  `PD409` `dispute_open: …` (`DETAIL {escrow_id}`) while `fn_escrow_has_open_dispute` is true. Asked by
  `fn_release_ticket_escrow`, `fn_fair_exit_release` and the forfeit of
  `projects.cancel_cohort_membership`; a dispute's own ruling pays through the seat primitives,
  which do not ask.
- **`finance.fn_refund_ticket_escrow(ticket_id)`** (`0310`) — refunds held escrow to the payer (used
  by claim-TTL "parking" auto-release, and by a removal, a deletion or a stage's archive before work
  started, PM-WP4b); no commission is taken from a refund, and the client's service fee goes back with
  it (`service_fee_refund`, Decision #764). Locked and guarded as `fn_release_ticket_escrow`
  (#188): a refund racing a release, or a second refund, returns nothing. Once it has refunded
  something and nothing stays held, the ticket reads `payment_status = 'refunded'` (S13, Decision #605;
  it wrote `unpaid` before), which every funding door still funds; a call that refunded nothing leaves
  the mirror alone. The lost-chargeback branch of `finance.record_dispute_closed` writes `refunded` too.
- **`finance.fn_fair_exit_release(ticket_id, bp)`** (`0305`) — the 25/50/75 fair-exit split: pays
  the payee `bp` basis-points of the principal less the stage commission on that share, and refunds the
  remainder to the client with the service fee on the part that was not released. It always clears in
  the platform's window: a Fair Exit is nobody's Approve.
  Locked and guarded as `fn_release_ticket_escrow` (#188), and refused the same way while a dispute
  is open (`PD409`). An unbound (prepaid, unclaimed) escrow
  earned nothing and is refunded in full (Decision #197). Its arithmetic is
  **`finance.fn_fair_exit_split(amount_cents, bp, client_fee_cents, position, terms)`** (`00001200`,
  internal) → `(share_cents, fee_cents, payout_cents, refund_cents,
  client_fee_earned_cents)`: share = amount × bp / 10000, fee = the commission on the share from
  `position` under `terms` (`fn_stage_fee_minor`), payout = share − fee, `client_fee_earned_cents` the
  service fee in the share's proportion (`fn_client_fee_earned`), and refund = what is left of the
  amount and of the service fee, each truncated (#187).
- **`finance.fn_escrow_split_quote(escrow_ids uuid[], bps integer[])`** → TABLE `(escrow_id,
  share_cents, fee_cents, payout_cents, refund_cents, client_fee_earned_cents)` (internal, Decision
  #764) — what those escrows would pay at those shares, in id order, the order the release settles
  them, carrying each pair's position from one escrow to the next. An escrow that has already settled
  answers with what it did pay (its fee less `commission_returned_cents`). `projects.fn_fair_exit_quote`
  and `fn_dispute_offer_split` read it, so a preview and its settlement cannot disagree (Decision #198).

  **Verification:** `supabase/probes/escrow_release_concurrency.sql` races two real sessions
  (dblink) on one ticket for each of these, and on the stage doors that call them, and asserts the
  second session adds no ledger row. It commits, so it runs against a disposable copy of the
  database (recipe in its header), never the shared dev DB.
- **`finance.fn_generate_consolidated_invoice(business_id, start, end)`** — consolidates a period's
  released escrows/fees/bonuses into one itemised `consolidated_monthly` invoice per currency. Each
  escrow is billed at its whole hold less everything that came back (`hold_total_cents −
  fn_escrow_returned`), so a partly released escrow is billed at its released share (a bonus line only
  for a bonus `paid`, FBP DB13; a `service_fee` line for the client's own fee, Decision #764). The
  platform-fee line shows the commission inside the price, less what was given back
  (`platform_fee_cents − commission_returned_cents`). Its `tax_cents` is
  the period's stored order tax (`finance.fn_order_tax_held` over the business's orders placed in it:
  what each was charged, less its refunded lines' tax), one `tax` line per order ("Tax on order
  PJ-… · United Kingdom VAT 20%"), and `total_cents` = subtotal + tax (Decision #490, CK4). 0 while
  `tax_collection_enabled` is off.

### The stage commission and the client's service fee (`00001200`; Decision #764)

The rules are `finance-model.md` §1.1. The seller pays a commission in marginal brackets on what one
client has already released to one seller, worked out once, when the escrow releases. The client pays a
service fee held beside the price. Every figure truncates to the minor unit. All of these are internal:
no client role may execute one. The TypeScript twin is `packages/types/finance/fee.ts`. The figures are
`security.platform_params` rows, per currency: `platform_fee_tiers`, `platform_fee_bp`,
`min_platform_fee_minor`, `client_fee_bp`, `client_fee_cap_minor`, `min_stage_price_minor`
(`finance-model.md` §13).

- **`finance.fn_client_fee_minor(amount, currency)`** → bigint — the client's service fee on one
  escrow's price: `client_fee_bp` (3.5%) truncated, capped at `client_fee_cap_minor` (£50). `PX500`
  when the rate is not set.
- **`finance.fn_min_stage_price_minor(currency)`** → bigint and **`finance.fn_assert_min_stage_price(amount,
  currency)`** → void — the smallest price a stage may be funded at (`min_stage_price_minor`, £5), and
  its refusal: `PC409 below_minimum`, `DETAIL` `{reason, minimum_minor, amount_minor, currency}`, asked
  by `fund_stage`, `fund_ticket`, `begin_card_payment` and the seat, sitting and paid-call doors. A
  ticket's or a revision's hold says `PF402` with the same reason instead.
- **`finance.fn_fee_terms(payer_business_id, payer_user_id, currency)`** → jsonb `{negotiated, min_minor,
  tiers}` — what a release by this payer is priced under. `tiers` is a list of `[upper bound | null, rate
  bp]`; an active negotiated rate is one tier with no minimum; a currency with no brackets pays
  `platform_fee_bp` (12%) flat.
- **`finance.fn_stage_fee_minor(amount, position, terms)`** → bigint (`IMMUTABLE`) — the commission on an
  amount that starts at `position` in the brackets: each bracket's part at its own rate, summed,
  truncated once, raised to the minimum and never above the amount.
  **`finance.fn_stage_fee_bp(amount, position, terms)`** → integer is the single rate it was charged at,
  `NULL` when it crossed a bracket or paid the minimum.
- **`finance.fn_fee_position(client_id, seller_id, currency)`** → bigint — what the pair has released so
  far (`finance.client_seller_totals`), 0 for a new pair.
- **`finance.fn_charge_escrow_fee(escrow_id, share)`** → bigint — the one writer of a commission. Locks
  the pair's row, prices the share from where the pair stands, stamps `platform_fee_cents`,
  `released_cents` and `fee_position_minor`, and adds the share to the pair's total. An escrow already
  stamped answers with the fee it was charged. `P0002` for no such escrow; `check_violation` for one
  with nobody to pay.
- **`finance.fn_lock_fee_positions(escrow_ids uuid[])`** → void — locks every pair those escrows touch in
  one fixed order, before a release that settles several, so two releases cannot deadlock.
- **`finance.fn_return_released_share(escrow_id, share, OUT fee_back_cents, OUT client_fee_back_cents)`**
  — cuts a released escrow back to the share a dispute ruling or the payee's own refund leaves it. The
  commission is worked out again from the position its release started at and never raised; what is no
  longer due is added to `escrows.commission_returned_cents` (`platform_fee_cents` keeps what was first
  charged); `released_cents` and `client_fee_earned_cents` come down with it, and so does the pair's
  total. An escrow released before the brackets gives its fee back in proportion. The caller moves the
  money.
- **`finance.fn_client_fee_earned(fee, share, amount)`** → bigint (`IMMUTABLE`) — the part of a service
  fee a released share earns: `fee × share / amount`, truncated.
- **`finance.tg_escrow_client_fee_exit()`** — `trg_escrow_client_fee_exit` (`00001830`, AFTER UPDATE OF
  status, per row): an escrow that becomes `released` or `refunded` has its service fee settled once.
  The earned part is stamped `client_fee_earned_cents` and journalled `escrow_liability → fee_revenue`;
  the rest goes back to the payer as `service_fee_refund`. No door settles the fee itself.
- **`finance.fn_open_client_approval()`**, **`finance.fn_close_client_approval()`** → void — mark, for
  this transaction, that a client pressed Approve. Four doors open it: `projects.review_submission`
  (accept), `projects.approve_stage`, `projects.complete_ticket` and `projects.force_complete_stage`.
- **`finance.fn_clearing_days(payee_type, payee_id)`** → integer — inside such an approval, the payee's
  Standing window (`org.standing_levels.clearing_days`: 7 / 7 / 5 / 4 / 3), never longer than
  `pending_release_days`; otherwise `NULL`, the platform's window. A team release reads the team's own
  Standing. Automatic approvals, sweeps, rulings, Fair Exit and product sales never open one.

Probes: `supabase/probes/client_seller_tiers.sql` (the arithmetic, the running total, the minimums and
the clearing days; rolled back) and `supabase/probes/client_seller_totals_concurrency.sql` (two releases
of one pair at once; it commits, so it runs on a disposable copy only).

### The tax inside the platform's own fees (`00001270`; Decisions #626, #649, LEGAL LG8) — built, not switched on

Tax-inclusive (#626 (A)): the money doors that earn a fee (`fn_release_ticket_escrow`, `fn_fair_exit_release`,
`fn_release_seat_escrow`, `fn_split_seat_escrow`, `place_wallet_order` for each product line) call
`finance.fn_request_fee_tax` once, and the three that give a fee back (`fn_settle_ticket_dispute`,
`fn_refund_product_line`, `refund_session_forfeit`) call `finance.fn_reverse_fee_tax`. No payout or balance changes, on or off.
The fee taxed is the seller's commission: nothing requests tax on the client's service fee (Decision #764).

- **`finance.fn_fee_tax_on()` → boolean** (internal): `platform_fee_tax_enabled`, seeded `false`.
- **`finance.fn_fee_tax_code()` → text** (internal): `platform_fee_tax_code` when it is a `txcd_` code,
  else NULL (seeded unset).
- **`finance.fn_fee_tax_customer(p_kind, p_id)` → jsonb** (internal): the customer's billing address and
  VAT ID from `finance.buyer_details` (a team's own record, then a business identity, then a personal
  one, newest first; a team falls back to its owner), else the profile's country; `{country: null}`
  when nothing names one.
- **`finance.fn_request_fee_tax(p_source, p_id, p_fee, p_currency, p_customer_kind, p_customer_id)`**
  (internal): one `requested` charge per fee; a no-op while off, for a fee of 0, or when the charge exists.
- **`finance.fn_reverse_fee_tax(p_source, p_id, p_fee_back)`** (internal): a reversal of the source's
  charge, capped at what is not yet given back, settled now or when the charge is recorded
  (`finance.fn_settle_fee_tax_reversal`: the charge's tax pro rata, the last part exactly what is left,
  moved `tax_payable` → `fee_revenue`). A no-op for a fee earned while the switch was off.
- **`finance.claim_fee_taxes(p_limit)` → jsonb** (service role only): `{tax_code, claims}`, each claim
  leased 15 minutes with its customer's location; nothing while no tax code is set.
- **`finance.record_fee_tax(p_id, p_tax_minor, p_rate_percent, p_jurisdiction, p_reverse_charge,
  p_calculation_ref, p_country, p_tax_id, p_tax_code)` → jsonb** (service role only): writes Stripe's
  answer once (`recorded` or `not_due`; `22023` for a tax above the fee), moves the tax `fee_revenue`
  → `tax_payable` (journal source `fee_taxes`), then settles any reversal that waited.
- **`finance.mark_fee_tax_unlocated(p_id)`**, **`finance.fail_fee_tax(p_id, p_error)`** (service role only):
  no billing country; a failed attempt, backed off 5 minutes doubling, at most 12 hours.
- **`finance.get_fee_statement(p_owner_type, p_owner_id, p_month)` → jsonb** (`authenticated`,
  `fn_owner_visible` else `42501`): a wallet owner's fees for the month, each with its tax (a reversal
  negative), totals per currency, and whether the switch is on.

### Tax at checkout (`00001200` §Tax at checkout; Decision #490, MARKETPLACE CK4) — built, not switched on

- **`finance.fn_tax_collection_on()` → boolean** (internal): `security.platform_params.tax_collection_enabled`,
  seeded `false`; missing reads as off.
- **`finance.fn_tax_collected(p_kind text)` → boolean** (internal): whether `tax_collected_kinds`
  (seeded `["digital_product"]`) names the kind.
- **`finance.fn_order_tax_held(p_order_id)` → bigint** (internal): the order's `tax_minor` less the tax
  of its lines `refunded` / `cancelled` since.
- **`finance.record_tax_calculation(p_calculation_ref, p_basket_id, p_owner_type, p_owner_id, p_currency,
  p_input_hash, p_lines, p_tax_minor, p_jurisdiction, p_buyer_tax_id, p_reverse_charge, p_expires_at)`
  → uuid** (service role only): records what Stripe Tax answered for a basket in
  `finance.tax_calculations`. `p_lines` maps each taxed basket line id to `{amount, tax}`; the tax must
  be their sum (`22023` otherwise). Idempotent on the calculation.
- **`finance.tax_calculation_for(p_basket_id, p_input_hash)` → setof `finance.tax_calculations`**
  (service role only): the cache — the newest unconsumed calculation for that input, made in the last
  day with an hour of life left.
- **`finance.tax_records_due(p_limit)` → table** (service role only): what is still owed Stripe Tax —
  `transaction` rows (an order on a calculation with no `tax_transaction_ref`; `reference` the order's)
  then `reversal` rows (a refunded line with a `tax_line_ref` and no `tax_reversal_ref`, its
  `transaction_ref`, `line_ref`, `amount_minor` = what the buyer paid for it and `tax_minor`;
  `reference` `<order>-refund-<n>`). Read by the tax sweep (`PaymentBackendService.sweepTaxRecords`,
  job `finance-tax-records`) and the checkout after a commit.
- **`finance.record_tax_transaction(p_order_id, p_transaction_ref, p_line_refs)` → jsonb** (service role
  only): writes the order's `tax_transaction_ref` and each line's `tax_line_ref` (`p_line_refs`: basket
  line id → `tax_li_…`), claiming `tax_transaction:<order>` in `finance.idempotency_keys` in the same
  transaction. Write-once: the same id replays (`replayed: true`), another is `PX409`.
- **`finance.record_tax_reversal(p_line_id, p_reversal_ref)` → jsonb** (service role only): the
  reversal of a refunded line's tax, claimed `tax_reversal:<line>`; write-once the same way. `22023` on
  a line with no recorded tax or not refunded.
- ~~`finance.fn_seed_business_wallet()`~~ — **removed 2026-09-28** with its trigger
  `trg_seed_business_wallet`. It credited every new business wallet 2,500,000 minor units of
  `demo_opening_credit` in whatever currency it was opened in — spendable funds nobody had paid in. No
  wallet is minted money; a balance is only ever the sum of real movements.

## Additive foundation (2026-07-23)

### Authorization / gating predicates

- **`finance.fn_assert_payout_ready(payee_type, payee_id)`** → void (`00001210` §5, Decision #196) —
  THE earning gate. A `freelancer` payee must pass `fn_freelancer_payout_ready`; a `team` payee needs
  every shareholder to. Refuses `PK403` with a `payout_not_ready: …` message; HINT `self` (the
  caller — the app links Settings → Verification) · `other` (a freelancer an owner tried to seat) ·
  `team`; DETAIL is the unready shareholders' `@handles` for a member who may commit the team
  (`org.is_team_lead`), else empty. Called by `projects.apply_to_seat` · `apply_to_project` ·
  `redeem_invite_link` · `assign_from_application` · `fn_apply_invitation_decision` (freelancer
  role) · `fn_assign_ticket_core` · `org.create_workspace` (team) · `org.respond_to_workspace_invitation`
  (team) · `org.transfer_workspace_ownership` (team successor, HINT `other`) · and, where a seller
  starts to earn without a ticket (Decision #337, ruling M4), `catalogue.trg_listings_publish_payout_gate`
  (publishing a product or session listing) and `scheduling.trg_call_settings_paid_gate` (switching
  paid calls on), each for the owner — a team for every shareholder. No client grant.
- **`finance.fn_assert_seller_payout_ready(payee_type, payee_id)`** → void (`00001210` §5, Decision
  #337 ruling M4) — the same predicate as a **buyer** meets it: the booking backstop of
  `projects.reserve_seat`, `fn_confirm_seat` and `fn_book_session_slot`, for a host whose readiness
  lapsed after publishing. `PK403` `payout_not_ready: …` with HINT `seller` (the buyer is not the one
  who can act) and an always-empty DETAIL, so a buyer is never shown who on the seller's side has to
  verify. No client grant.
- **`finance.fn_team_shareholders(team)`** → setof uuid (`00001210` §5) — the people
  `fn_team_split_plan` would pay, by its rules: active members with `percent_bp > 0` (none under an
  applied `benevolent_dictator`) plus the `finders_fee` finder while the finder is an active member.
  The template applied is the one the team's entitlement unlocks (ruling M10 (a), FBP DB20), so a
  Team Free team's stored finder is not asked to be payout-ready. `plpgsql` (it reads
  `fn_has_entitlement`, created later in `00001220`). No client grant.
- **`finance.fn_wallet_holds_earnings(wallet)`** → boolean (`00001210` §5) — has the wallet ever
  received earned money, by any route (FCA N14)? A `finance.pending_releases` row (Decision #191); an
  earned credit written at once, as a 0-day `pending_release_days` does (`fn_is_income_reason`); a
  `team_distribution` credit; or a `transfer_in` from a wallet that itself holds earnings, followed
  back through every transfer (a recursive walk over `transactions.ref_id`), so earnings moved through
  someone's other wallet or a shared vault still count. A top-up, a refund, or a transfer of money no
  wallet on the path earned does not. Sticky (#196 flag (c)). `begin_payout` requires a payout-ready
  withdrawer for a `user` or `team` wallet that holds earnings (a `freelancer` wallet always). No
  client grant.
- **`finance.fn_owner_visible(owner_type, owner_id)`** → boolean (`20260723092000`) — can the caller
  see this owner's finances? (self / active-member / admin). Basis for the wallet-scoped RLS
  policies.
- **`finance.fn_can_view_wallet(wallet_id)`** → boolean — the wallet-id form.
- **`finance.fn_has_vault_capability(wallet_id, user_id, cap)`** → boolean (`20260723093000`) — the
  in-DB vault-capability gate (`manage_members` implies all). Since 2026-09-28 the grant rows are a
  projection of the workspace capabilities, and the answer is additionally conditioned on **current
  membership** of the owning team or business (`org.fn_member_seat`) — so a row that outlived its
  member for any reason (a direct write, a sync not yet run) authorises nothing. **Internal**: no
  client role may call it (it answers for an arbitrary user id — a capability oracle — and no policy
  calls it; its callers are definer predicates and money RPCs).
- **`finance.fn_reads_wallet_envelopes(wallet_id)`** → boolean (`00001210`, BB6) — may the CALLER
  read every member's spend envelope and every spend request on the wallet, not only their own? Yes
  for `distribute` (workspace `manage_finances`) or `approve_spend` — and the owner, whose
  `manage_members` implies both (and a platform admin, through `fn_has_vault_capability`). Granted to
  `authenticated`: the `spending_limits` / `spend_approvals` SELECT policies ask it beside the
  reader's own rows, and definer reads that mirror those screens call it too.
- **`finance.fn_owner_capability(owner_type, owner_id, cap)`** → boolean (`00001210`, 2026-09-23) —
  the **owner**-keyed form of the vault gate, for tables that belong to a principal rather than a
  wallet (`payment_methods`, `saved_cards`, `payout_schedules`). Admin, or self for a personal owner
  (`user`/`freelancer`), or — for a shared owner — `fn_owner_visible` **and** `cap` on one of that
  owner's wallets. It exists because bare membership (`fn_owner_visible`) had been the write rule
  on those tables, letting any member of an entity re-route its payouts or manage its cards.
  ⚠️ **Fails closed** like `fn_can_manage_basket`: a shared owner with no wallet has nobody who
  holds the capability.
- **`finance.fn_freelancer_payout_ready(user_id)`** → boolean (`20260723091000`) — true only when
  the freelancer is KYC-`verified` AND `payout_ready`. **The onboarding gate**, enforced through
  `fn_assert_payout_ready` (below, Decision #196).
- **`finance.fn_business_kyb_verified(business_id)`** → boolean — true when the business is
  KYB-`verified` (required to operate the pooled Business Wallet).
- **`finance.fn_kyb_missing(owner_type, owner_id)`** → boolean (`00001210`, audits/finance.md K4) — the
  one KYB predicate the money doors ask: TRUE for a `business` that is not `fn_business_kyb_verified`
  and for an `enterprise` whose `org.enterprises.verification_level` is not `verified` (a missing row
  reads as unverified); FALSE for every other owner type. Asked by `fn_assert_business_spend`,
  `place_wallet_order`, `transfer_funds` (through the gate) and `begin_payout`. Service role only,
  like the pair above.

> **Two kinds of predicate, two grants.** The visibility and capability predicates answer a
> question about the CALLER and are what the RLS policies are made of, so `authenticated` must hold
> them. The KYC/KYB pair take ANY subject id and answer about somebody else, so they are
> **`service_role` only** — a client grant would let any signed-in account ask whether any other
> person has cleared KYC.

> **Resolved.** The KYB predicate is enforced through the business spend gate
> `finance.fn_assert_business_spend` (BB3, Decision #54(e)) on every door that moves business money
> and on both escrow holds. The earning gate is `fn_assert_payout_ready` (Decision #196, above).

### Views

- **`finance.v_wallet_reconciliation`** (`20260723094000`) — internal ledger self-consistency
  (`balance_cents` vs the running ledger sum → `drift_cents`, expected 0), and the wallet's pots
  (audits/finance.md L7): `earmarked_cents` (Σ active pots, never above `balance_cents`) and
  `pot_drift_cents` (Σ pot balances − Σ signed `pot_movements`, expected 0). `service_role`-only.
  Read by `v_wallet_drift` (below).
- **`finance.v_wallet_drift`** (`00003004`, FBP DB16) — every wallet that disagrees with its ledger:
  `drift_cents ≠ 0`, `balance_cents` ≠ its newest row's `balance_after_cents` (`created_at DESC, id
  DESC`; 0 with no rows), `pot_drift_cents ≠ 0`, or `earmarked_cents > balance_cents`. Columns:
  `wallet_id`, `owner_type`, `owner_id`, `currency`, `balance_cents`, `ledger_sum_cents`,
  `drift_cents`, `earmarked_cents`, `pot_drift_cents`, `latest_balance_after_cents`. Empty while every
  movement went through a door. The one predicate both readers use: `fn_reconcile_wallets` (logs each
  row nightly) and `get_ledger_health` (shows the drift still open). `service_role`-only (`00003005`).
- **`finance.v_conservation_identity`** (`00003004`, FBP DB16; Decision #337, ruling M2 (A)) — one row
  per currency, upper-cased: Σ external in − Σ external out (`external_minor`) against Σ held + Σ fees
  retained − Σ platform losses (`accounted_minor`); `imbalance_minor` = accounted − external, 0 while
  money is conserved, above 0 when the platform accounts for money nobody paid in (a credit with no
  cash, FCA CO20; a payee paid past its escrow, N4; a simulated row, #423 (A)). The external terms are
  read from the event tables, never the ledger rows they wrote. Terms:
  - in — `in_cash_minor` (`inbound_payments.amount_received_cents` with a `transaction_id`,
    `settled_unapplied` included, #200) · `in_on_account_minor` (each `invoiced` order's credit in the
    currency credited: its conversion's `from_minor`, else `total_minor`) · `in_fx_minor`
    (`fx_conversions.to_minor` in `to_currency`, purchase and unwind);
  - out — `out_payouts_minor` (`amount_cents − reversed_cents` unless `failed` / `cancelled`) ·
    `out_card_refunds_minor` (`inbound_payments.refunded_cents`) · `out_chargebacks_minor` (lost cases'
    `amount_cents`, whole) · `out_invoices_minor` (paid invoices' `amount_due_cents`) · `out_fx_minor`
    (`fx_conversions.principal_minor` in `from_currency`);
  - held — `held_wallets_minor` (`balance_cents`; pots are earmarks inside it) · `held_escrows_minor`
    (`amount_cents` of every escrow not `released` / `refunded`: `held`, `reserved` #430, `disputed`,
    plus the client's service fee, #764, and its deadline bonus while `deadline_bonus_outcome` is
    `NULL`, FBP DB13) ·
    `held_pending_minor` (`pending_releases` not `available`, `amount_cents − recovered_cents`) ·
    `tax_payable_minor` (`orders.tax_minor` less the tax of lines `refunded` / `cancelled`: the tax
    checkout collected, which the platform holds to remit; Decision #490, CK4);
  - fees — `fees_escrows_minor` (released escrows' `platform_fee_cents`, less what a dispute gave back,
    plus every escrow's `client_fee_earned_cents`, #764) · `fees_orders_minor`
    (`orders.platform_fee_minor`) · `fees_fx_minor` (`fx_conversions.spread_minor` in `from_currency`) ·
    `fees_promotions_minor` (`promotion_charges.amount_cents`, Decision #770);
  - losses — `losses_chargebacks_minor` (lost cases' `unrecovered_cents`) ·
    `losses_card_refunds_minor` (`inbound_payments.refund_unrecovered_cents`) · `losses_promos_minor`
    (`order_lines.promo_discount_minor` where `promo_funded_by = 'platform'`: the platform's share of
    its own codes, whose sellers are credited the line before it; Decision #485 (a), CK2).

  Every reason a function writes is one of these classes (external-in `topup`, `on_account_credit`;
  external-out `payout` net of `payout_reversal`, `chargeback`, `refund`, `invoice_payment`; FX
  `fx_conversion` out of X and into Y, `fx_spread` and `promotion_spend` as revenue; everything else internal: `escrow_hold`,
  `escrow_release`, `escrow_refund`, `service_fee_refund`, `fair_exit_*`, `team_split`, `team_finder_fee`, both
  `*_vault_retention`, `team_distribution`, `transfer_in` / `transfer_out`, `order_payment`,
  `product_sale`); the simulator's `simulated_*` get none (#423 (A)). A new money flow adds its terms
  here in the same change (`build-prompts/HEADER.md`). One statement, so a movement committing mid-read is seen whole.
  `service_role`-only (`00003005`). Probe: `conservation_identity.sql`.
- **`finance.v_stripe_expected_balance`** (`00003004`, FBP MR5; Decision #460) — one row per LEDGER
  currency: what the platform's Stripe balance should hold, from `v_conservation_identity`'s terms.
  `expected_minor` = `in_cash_minor` − `out_card_refunds_minor` − `out_chargebacks_minor` −
  (`out_payouts_minor` − `payouts_unsent_minor`) − `disputes_withdrawn_minor`: a withdrawal begun
  with no transfer id yet is still in the balance (`payouts_unsent_minor`), and the funds Stripe
  withdrew from an open dispute are not (`disputes_withdrawn_minor`: `funds_withdrawn_at` set, not
  reinstated, not `won` / `lost` / `refunded`). Fees, invoices, conversions and losses move nothing
  at Stripe; `held_minor` (wallets + escrow + pending + tax to remit) is beside it for the operator.
  Stripe's own fees and the platform's own bank payouts are read from the balance activity, never
  ledgered. `service_role`-only (`00003005`). Probe: `stripe_reconciliation.sql`.
- **`finance.v_fx_rates_current`** (`00003004`; FA C20, Decision #588 flag (a)) — the newest
  `finance.fx_rates` observation of every `(base, quote)` pair: `DISTINCT ON (base, quote) … ORDER BY
  base, quote, as_of DESC`, one row per pair (`uq_fx_rate_observation` leaves no tie). Columns: `base`,
  `quote`, `rate`, `as_of`, `provider` (Zod: `FxRateCurrentSchema`, `ledger.ts`). A `base = …` filter
  is pushed under the DISTINCT ON onto `idx_fx_rates_pair_asof`. `FxService` reads its rate table from
  it in ONE query (`base = 'GBP'`, the live quotes), where it made one per quote; each pair answers
  with its own newest row, so a quote refreshed less often never falls out behind the others.
  `security_invoker`: the reader's own policy on `fx_rates` applies (`anon` and `authenticated`,
  public reference data). SELECT to `anon`, `authenticated` and `service_role` (`00003005`). Probe:
  `fx_rates_current.sql`.

### Ledger integrity (Decision #186)

`finance.wallets.balance_cents` is a cache written beside the ledger by the two primitives above, so
the ledger must be the one record nobody can rewrite, and the cache must be checked against it.

- **`finance.fn_transactions_append_only()`** → trigger (not definer) — raises `PL403`
  (`ledger: finance.transactions is append-only — <op> refused`) unconditionally. Bound to
  `finance.transactions` `BEFORE UPDATE OR DELETE` per row (`trg_transactions_append_only`) and
  `BEFORE TRUNCATE` per statement (`trg_transactions_no_truncate`, since TRUNCATE skips row triggers)
  in `00001830`. No function updates or deletes ledger rows; corrections are compensating rows.
- **`finance.fn_pot_movements_append_only()`** → trigger — the same rule for a pot's ledger
  (`finance.pot_movements`, `trg_pot_movements_append_only` / `trg_pot_movements_no_truncate`).
- **`finance.fn_reconcile_wallets()`** → integer — for every wallet, compares `balance_cents` with
  the ledger sum (`v_wallet_reconciliation.drift_cents`) **and** with its newest row's
  `balance_after_cents` (ordered `created_at DESC, id DESC`, as `list_ledger` pages), by reading
  `v_wallet_drift` in one statement so a movement committing mid-run is seen whole or not at all.
  Each drifted wallet becomes
  one `ops.log_entries` row (`level = 'error'`, `source = 'server'`,
  `scope = 'finance.reconcile_wallets'`, `client_id = 'reconcile:<run id>'`, `data` = `run_id`,
  `wallet_id`, `owner_type`, `owner_id`, `currency`, `balance_cents`, `ledger_sum_cents`,
  `latest_balance_after_cents`, `earmarked_cents`, `pot_drift_cents`). A wallet whose pots drift from
  their movements or earmark more than it holds is flagged the same way. The run raises a `WARNING`
  and returns the number of drifted
  wallets. Every run also writes one `metric` row (`data` = `run_id`, `drifted`, `conversions`), its
  heartbeat for MR4's dead-man switch (Decision #461 flag (a)); a `metric` row never alerts. Read-only
  on `finance`: drift is reported for a human, never auto-corrected. Service role
  only (`00002510`). Scheduled nightly at 03:40 UTC as `finance-reconcile-wallets`, a row of the job
  registry (`ops.scheduled_jobs`, Decision #203); `npm run cron:run finance-reconcile-wallets` runs it
  by hand.
- **`finance.read_escrow_age()`** → jsonb (operator) — how long held money has sat in the platform's
  Stripe balance (MR7, Decision #473; the counsel brief on ruling M2, `audits/rulings.md`
  Part D). `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `security.is_admin()` only, else
  `42501` (the page answers 404). Returns `finance.fn_escrow_age(now())`. Granted to `authenticated`
  (`00002510`), never `anon`. Read by `escrow-age.ts` `readEscrowAge` → `EscrowAgeSchema`
  (`@projective/types/finance`), which `LedgerHealthService.escrowAge` exposes as `/admin/ledger`'s
  Escrow age section (FBP DB16).
- **`finance.fn_seller_tax_report(p_year integer)`** → jsonb (internal; LEGAL LG6, Decision #527) —
  the seller tax-reporting dataset for one calendar year: `{ year, rows }`, one row per seller
  (`seller_type`, `seller_id`: the wallet owner), `currency` and UTC calendar `quarter`, with
  `credited_minor` (every ledger CREDIT under `finance.fn_is_income_reason`, dated by
  `transactions.created_at`, so a release still in its pending window counts in the quarter it
  matures), `fees_minor` (the commission an escrow kept, `platform_fee_cents − commission_returned_cents`
  and never the client's service fee, shared across every credit it paid by each
  credit's part of the escrow's total payout, unmatured `pending_releases` included, each share
  floored, so a direct payee carries the whole fee; a product sale's fee is the
  `order_lines.platform_fee_minor` of that order's `digital_product` lines whose `catalogue.products`
  owner is the seller), `gross_minor` (their sum), `activities` (distinct escrows and orders),
  `profile_country` (`users_public.country`, `business_profiles.country` or
  `enterprises.address_country` as the profile states it, free text; `null` for a team) and the newest
  live `payout_accounts` row's `payout_provider` / `payout_account_id` (the reference to the identity
  and tax number Stripe holds). `STABLE`, invoker, `search_path = ''`. Granted to no client role and
  not to `service_role` (it joins `org` columns that role may not read, Decision #382).
- **`finance.read_seller_tax_report(p_year integer)`** → jsonb (operator) — the door to the above.
  `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `security.is_admin()` only, else `42501`, checked
  before the year; a year outside 2000–9998 is `22023`. Granted to `authenticated` (`00002510`), never
  `anon`. Read by `TaxReportingService.sellerTaxReport` → `SellerTaxReportSchema`; exported as CSV by
  `GET /api/finance/tax-report?year=`, which answers 404 to anyone but an operator. Probe:
  `supabase/probes/seller_tax_report.sql`.
- **Seller tax documents** (LEGAL LG6, Decision #527) — a seller's tax residence certificate is a
  private upload to their own library that these doors mark `files.items.metadata -> 'tax_document'`
  (`{ kind: 'residence_certificate', shared_project_id? }`), a key only a definer can write
  (`files.fn_guard_pipeline_columns`). Each is `SECURITY DEFINER`, `search_path = ''`, granted to
  `authenticated` only, and answers for the caller's own files (`owner_type = 'user'`); errors `42501`
  signed out · `PF404` not the caller's (document) · `22023` refused. Probe:
  `supabase/probes/seller_tax_documents.sql`.
  - **`finance.list_tax_documents()`** → jsonb `STABLE` — `{ documents, targets }`: the caller's marked
    live files, newest first, each with `shared` (the one live `user` grant while the file is not
    private, and the project it was shared for) or `null`; and every project the caller works on (owner
    of a listing-made engagement, participant or assignee) whose client is someone else, with that
    client.
  - **`finance.mark_tax_document(p_file_id uuid)`** → jsonb — marks one of the caller's `uploaded`
    Projective-stored files (`22023` before the pipeline finishes) and resets it to `private` with no
    grants through `files.set_item_access`.
  - **`finance.share_tax_document(p_file_id uuid, p_project_id uuid DEFAULT NULL)`** → jsonb — shows
    the document to `finance.fn_tax_document_client(p_project_id)` and nobody else (`restricted`, one
    `user` viewer grant as the complete list, so a second share replaces the first) and records the
    project; `NULL` makes it private again. A project the caller is not on, or is the client of, is
    `22023`.
  - `finance.fn_tax_document_client(p_project_id uuid)` → uuid (internal) — the project's client
    (`COALESCE(client_user_id, owner_user_id)`) when `projects.has_project_access` admits the caller and
    the caller is not that client, else `NULL`. `finance.fn_tax_document_json(p_file_id uuid)` → jsonb
    (internal) — one document as the list shows it. Neither is granted to a client role.
- **`finance.fn_check_conservation()`** → integer (FBP DB16; Decision #337, ruling M2 (A)) — the
  nightly check: one `ops.log_entries` row per currency of `v_conservation_identity` under one run
  (`source = 'server'`, `scope = 'finance.conservation'`, `client_id = 'conservation:<run id>'`):
  `level = 'error'` when `imbalance_minor ≠ 0`, `'metric'` when it is 0, `data` = the view's row
  (every term) plus `run_id`. Raises a `WARNING` when any currency is out of balance and returns how
  many are. Never corrects anything. `VOLATILE`, `SECURITY DEFINER`, `search_path = ''`; service role
  only (`00002510`). Scheduled nightly at 03:50 UTC, after the reconciliation, as
  `finance-conservation-check` (`ops.scheduled_jobs`, `00005060`); no sweep deletes
  `ops.log_entries`, so 30 nights stay readable.
- **`finance.get_ledger_health()`** → jsonb (operator) — `/admin/ledger`'s Conservation and Wallet drift
  sections. `STABLE`, `SECURITY DEFINER`, `search_path = ''`; `security.is_admin()` only, else `42501`
  (the page answers 404). `{as_of, currencies, nights, drift}`: `currencies` the view's rows A–Z;
  `nights` the `finance.conservation` rows of the last 30 days, newest first (`run_id`, `checked_at`,
  `currency`, `balanced`, `external_minor`, `accounted_minor`, `imbalance_minor`); `drift.wallets`
  every `v_wallet_drift` row (ids, no names), `drift.conversions` every
  `v_fx_conversion_reconciliation` row, `drift.logged_30d` / `drift.last_logged_at` the
  `finance.reconcile_wallets` error rows. `conversions_net` (FBP DB18 step 4) is the Conversions
  section: every `v_fx_own_conversion_net` row A–Z (`currency`, `legs`, `converted_in_minor`,
  `converted_out_minor`, `margin_minor`, `net_minor`, `last_converted_at`), what accounts converted
  between their own wallets per currency (probe: `wallet_conversion.sql` §11). Reads only. Granted to
  `authenticated` (`00002510`), never
  `anon`. Read by `LedgerHealthService` → `LedgerHealthSchema` (`@projective/types/finance`).
- **`finance.fn_escrow_age(p_now)`** → jsonb — the reader itself, `LANGUAGE sql STABLE`, invoker
  rights; service role only. `{as_of, rows}`: one row per (kind, currency) over the money still
  held, each kind named for the clock that ends it — `held_bound` (a payee is named; ends at
  approval), `held_prepaid` (unclaimed; the prepaid TTL, #428), `held_seat` (`cohort_membership_id`;
  `session_payout_hours`), `reserved` (#430; no clock), `disputed` (#212), from `finance.escrows` by
  `created_at`; and `pending` / `on_hold` from `finance.pending_releases` by `released_at`, counting
  `amount_cents − recovered_cents` and only while it is above 0. Each row: `count`, `total_minor`,
  `oldest_at`, `p50_days` / `p90_days` (`percentile_cont`) / `max_days` to one decimal, and `over`:
  the count and total older than 30, 60 and 90 days. Ordered by currency, then clock order.
  Released, refunded and matured money is not counted. `p_now` is the clock to age against, not a
  snapshot: a row created after it ages 0. Probe: `escrow_age.sql`.

## Stage-level wrappers (in `projects`, invoke this engine — migration `0305`)

`projects.fund_stage`, `projects.approve_stage`, `projects.cancel_stage_fair_exit`,
`projects.get_stage_finance` — all `SECURITY DEFINER`. `get_stage_finance` is guarded by
`projects.has_project_access`; `fund_stage` asks the funder predicate `projects.fn_can_fund_project`
(BB2); `approve_stage` and `cancel_stage_fair_exit` require `projects.can_review_project` (and, on a
business project, the `hire` capability — BB2) and are `EXECUTE`-granted to
`authenticated` only, because the assignee passes `has_project_access` and must not settle their own
escrow ([projects/Functions.md](../projects/Functions.md#escrow-settlement-doors)).
These are the client-facing Finance-tab actions; they call the `finance.*` engine above. (The 0309
business-dashboard read `org.get_business_finance` was retired 2026-09-28; an entity's balances are
read under RLS by the wallet surface, and its console reads through `org.get_workspace_detail`.)

**`projects.fund_stage` spends the client's money, so it checks the payer, not just project
access** (2026-09-23, `00001150`). Project access alone admitted every participant — a hired
freelancer could fund the client's escrow from the client's wallet. Since BB2 the payer test
is `projects.fn_can_fund_project` — the same predicate for `fund_stage`, `fund_ticket`,
`fund_paid_revision`, `projects.get_stage_funding_quote` and the card escrow lock: with no
`client_business_id` the project's owner pays as an individual client from their personal wallet, and
only the owner may (Decisions #126 / #165 (D)); for a business, the caller must hold vault `spend` on
the business wallet in the project's currency (or `spend_funds` before that wallet exists) — owning
the project is not enough, and project access is no longer asked, so a spend-only business member who
was refused before now funds (BUSINESSES_AUDIT BF23). Else `PK403` `not_funder: only a member who can
spend from the client's wallet can fund …` ([projects/Functions.md](../projects/Functions.md#business-authority-one-capability-per-act-bb2)). Since BB3
(BUSINESSES_AUDIT BF21) every funding door — `fund_stage` (the stage's total, ref
`project_stages`), `fund_ticket` (`tickets`), `fund_paid_revision` (`revisions`) and the card escrow
lock (a check at `begin_card_payment`, the real gate at settlement) — passes
`finance.fn_assert_business_spend` for the **funder**: the KYB gate on funding (Decision #54(e)), the
funder's own envelope and the approval threshold.

## Deferred (documented target, not yet implemented)

The additive foundation defines the **data + gates** for these flows; the `SECURITY DEFINER` write
RPCs that operate them are the live-path TODO (behind the eventual `FINANCE_BACKEND_LIVE`-style
gate): recurring-deposit runner, payout-schedule runner + Instant Payout, Income-Smoother
allocation, the pending-release (7-day-window) sweep, monthly statement
generation, and the FX-rate ingestion job. (The spend-approval decision landed as
`finance.decide_spend_approval` — see [§ Wallet movements](#-wallet-movements-00001210-12); vault-
permission grant/revoke is no longer a separate RPC — the grants are a projection of the workspace
capabilities, [§ Workspace money governance](#-workspace-money-governance-00001210-13).)

---

## Entitlement resolution & allowance metering (migrations `20260724112000` / `20260724113000`)

The entitlement resolver is the bridge between the two ladders: it reads the **paid** layer
(`finance.plans` → `plan_entitlements`) and scales it by the **earned** layer
(`org.standing_levels`), then lets an admin `entitlement_grant` raise — never lower — the
result.

### Plan resolution

- **`finance.fn_audience_for(subject_type) → finance.plan_audience`** — `IMMUTABLE`.
  `user`/`freelancer` → `individual`; `team` → `team`; `business` → `business`; `enterprise`
  → `enterprise`.
- **`finance.fn_active_plan(subject_type, subject_id) → uuid`** — the subject's live plan, falling
  back to its audience's default free plan. **Every subject always resolves to a plan** — there is
  no unentitled state. Which states keep the plan (Decision #252 (m), ruling S6): `trialing` and
  `active` until `current_period_end`, and `past_due` for `subscription_grace_days` (7) after it;
  `paused`, `cancelled` and `expired` fall back. A missing grace row grants no grace. Its TS twin
  is `HELD_PLAN_STATES` + `holdsPlan` (`@projective/types/finance`, pinned by
  `plans.contract.test.ts`), which `PlanBackendService` applies; probe `plan_held_states.sql`.
- **`finance.get_public_plan_catalogue() → jsonb`** — the public price list (SBP S1, audit L13).
  `SECURITY DEFINER`, `STABLE`, `search_path = ''`; EXECUTE to **`anon`** and `authenticated`,
  revoked from `PUBLIC` — the one finance function a guest may call, so a guest `/pricing` has a
  read without an `anon` grant on any plan table. A JSON array of every `is_public` plan, ordered by
  `audience` then `sort_order`, each `code`, `label`, `audience`, `tier`, `price_cents`, `currency`,
  `billing_interval`, `is_custom_priced`, `per_seat_cents`, `included_seats`, `pricing_note`,
  `prices[]` (SBP S2: the plan's **active** `finance.plan_prices` rows, monthly then annual, each
  `billing_interval`, `price_cents`, `currency`; a `NULL` price or a missing interval is not
  offered) and `entitlements[]` (`entitlement_key`, `kind`, `limit_value`, `is_unlimited`,
  `flag_value`, `scaling`, `multiplier_bp`). No plan id, no Stripe Price and nothing about a
  subscription, grant or subject. Prices are GBP minor units, never converted. Parsed by
  `PublicPlanCatalogueRowSchema` and mapped by `parsePublicPlanCatalogue`
  (`@projective/types/finance`, `plan-catalogue.ts`); probes `plan_held_states.sql` §3 and
  `agency_plan.sql` §5. `PricingBackendService.catalogue` (SBP S3) reads it for
  `GET /api/finance/plans`, shaped by `toPricingCatalogue` (`pricing.ts`) and cached 5 minutes.

**Buying a plan** (SBP S4; Decision #252 (f), #618; `00001230` §10). A plan is the platform's own
revenue, bought by card through Stripe Billing Checkout, never from a wallet.

- **`finance.fn_plan_billing_subject(p_subject_type, p_subject_id) → jsonb`** — internal. Who a plan is
  bought or managed for and whether the caller may bill them: `personal` (the caller, a `user`
  subscription), a team's owner or a member holding `manage_billing`, a business member holding
  `manage_billing` (an archived business buys nothing), an enterprise's owner. 42501 otherwise.
- **`finance.begin_plan_checkout(p_plan_code, p_cycle, p_subject_type, p_subject_id) → jsonb`** — user
  door (`authenticated`), STABLE, records nothing. Answers what a Checkout needs: the subject, the
  plan, its Stripe Price for the cycle, the seat Price and the seats held past `included_seats`, the
  Customer already paired with the billing owner, and `automatic_tax` (on only while
  `tax_collection_enabled` is, #618 (1)). 22023 for a plan the subject cannot buy (not public, free,
  custom-priced, another audience, not offered for the cycle); 55000 with DETAIL `already_on_plan`,
  `change_in_portal` (a plan Stripe already bills changes in the portal) or `not_on_sale` (no Stripe
  Price set up: `scripts/stripe-plan-prices.ts`).
- **`finance.plan_billing_customer(p_subject_type, p_subject_id) → text`** — user door, STABLE: the
  Stripe Customer the subject is billed through, for the customer portal; 55000
  `no_billing_customer` before a first purchase.
- **`finance.record_billing_customer(p_owner_type, p_owner_id, p_customer_ref) → text`** — service
  role. Pairs a Customer the server made with a billing owner in `finance.processor_customers`; an
  existing pairing wins and is returned.
- **`finance.apply_subscription_event(p_event_id, p_event_type, p_subscription, p_invoice, p_livemode) →
  jsonb`** — service role, the webhook's plan door, idempotent on the Stripe event id
  (`fn_claim_stripe_event`). From the subscription (and invoice) the server re-read from Stripe: the
  subject must be the one the Customer is paired with and a Price on it a plan's of that audience
  (else `unmatched`); the row is upserted by its Stripe id (state as Stripe reports it — `unpaid`
  reads `past_due`, `incomplete` records nothing yet, `incomplete_expired` reads `expired` — plan,
  interval, period, `cancel_at_period_end`, `seats` = the seat Price's quantity); a new live one
  retires the subject's other live row (an older Stripe one is logged for a human); one
  `subscription_events` row says what changed and `analytics.fn_emit` records
  `subscription.started` / `changed` / `cancelled`; a paid invoice is recorded once in
  `finance.subscription_invoices` and posted to the journal (debit `stripe_platform_cash`, credit
  `subscription_revenue`, gross). Probe `plan_checkout.sql`.
- **`finance.claim_subscription_seat_syncs(p_limit integer DEFAULT 50) → jsonb`** — service role, STABLE
  (#618 (4)). The seat-sync worklist: each subscription Stripe bills (`trialing` / `active` /
  `past_due`) on a seat-priced plan whose seats to bill — the subject's `team_seats` /
  `business_managers` / `enterprise_seats` (`fn_footprint_usage`) past `included_seats` — differ from
  `subscriptions.seats`, with its base and seat Prices. Job `finance-subscription-seats`
  (`seat-sync.ts`) sets the Stripe seat item and records the count.
- **`finance.record_subscription_seats(p_subscription_id, p_seats) → void`** — service role. Records the
  seat count the job set at Stripe (0 is stored as none); the next `customer.subscription.updated`
  confirms it through `apply_subscription_event`.
- **`finance.fn_subject_standing_level(subject_type, subject_id) → smallint`** — defers to
  `org.fn_standing_level` for earning subjects; buyer subjects (`business`/`enterprise`) resolve
  to rung `1`, because they carry the Client Trust Score rather than Standing. A person metered as
  **`user`** reads their **`freelancer`** rung — `org.entity_standing` keys a seller by user id under
  that type and no recompute writes a `user` row, so reading `user` literally pinned every individual
  at rung 1 and dropped the earned weekly-proposal bonus (Decision #154(C)).

### `finance.fn_effective_limit(subject_type, subject_id, key) → integer`

The core resolver. `NULL` = **unlimited**; `0` = the subject's plan does not grant the lever at all
(deny-by-default for any key a plan does not name).

1. Look up the plan's `plan_entitlements` row.
2. Apply `scaling`:
   - `none` → `limit_value`.
   - `standing_base` → `standing_levels.listing_base × multiplier_bp / 10000` (Free = 1.0×, Pro
     = 2.0× — Pro **doubles what was earned** rather than replacing it).
   - `standing_bonus` → `limit_value + standing_levels.proposal_bonus` (reliability buys volume
     the same way money does).
3. Take `GREATEST(base, active grant)`; any unlimited flag anywhere wins.

- **`finance.fn_has_entitlement(subject_type, subject_id, key) → boolean`** — the flag-kind twin
  (grant first, then plan, then `false`).

Both are mirrored by pure TypeScript twins in `packages/types/finance/entitlements.ts`
(`scaleEntitlement`, `canConsumeAllowance`) so the client can preview a value without a round trip.

### Effective rates

- **`finance.fn_effective_commission_bp(subject_type, subject_id) → integer`** — the product
  commission's rate: negotiated rate → `standing_commission_tiers` for the rung → `800` (8%). Every rung
  is seeded 8% (Decision #764), so Standing does not change it;
  the negotiated rate is an Agency's (a `team` row's `marketplace_commission_bp`, Decision #252).
  `get_seller_commission` reads it for the seller.
- **`finance.fn_sale_commission_minor(subject_type, subject_id, paid, currency) → bigint`** (internal,
  Decision #764) — what one product sale pays: that rate, truncated, at least `min_platform_fee_minor`
  (£1) and never more than the sale; 0 for a free product. A negotiated marketplace rate has no minimum.
  `place_wallet_order` charges it on every product line, for the product's owning team or person
  (Decision #337, ruling M1).
- **`finance.fn_negotiated_platform_fee_bp(subject_type, subject_id) → integer`** (internal) — the
  payer's active `finance.negotiated_rates.platform_fee_bp`, or `NULL` on the published price.
- **`finance.fn_effective_platform_fee_bp(subject_type, subject_id) → integer`** — the stage commission
  as ONE headline rate: the payer's negotiated rate, else `security.platform_params.platform_fee_bp`
  (the first bracket, 12%); with neither it **raises** `PX500`
  `platform_fee_not_configured` (audits/finance.md S4) rather than return 0 and waive the fee. An order is
  stamped with it and `get_purchase_owner` quotes it; what a release charges is the bracketed price
  (`fn_charge_escrow_fee`). The stage commission does **not** taper with Standing and is not bundled
  with any plan; the only other flex is an admin-approved `finance.negotiated_rates` row for an
  Enterprise, Business or Agency volume commitment (an Agency's applies when it buys), which replaces
  the brackets and the minimum.

### Allowance metering

- **`finance.fn_current_allowance(subject_type, subject_id, key) → finance.allowance_periods`**
  — opens or rolls the weekly period (`date_trunc('week', now())`), snapshotting `granted_units`
  with its `base_units` / `standing_bonus_units` provenance. Since Decision #772 a new week opens with what
  the last one left in the buffer, on the same clock, so the cycle runs across Monday; and a raised limit
  (an upgrade, an earned rung, a grant) lifts the open week and adds the difference to the buffer at the
  next read, while a lowered one waits for the next week. Also applies the lazy buffer drip: while the buffer
  is below its cap and at least one `proposal_buffer_window_hours` window has passed since
  `buffer_refreshed_at`, it adds `drip × windows` (capped) and **advances the clock by the windows it
  paid out** — never to `now()`, so a late read keeps its partial window and the "next token"
  instant (`buffer_refreshed_at + window`) stays true. Emits
  `allowance.period_rolled` / `allowance.buffer_replenished`. **`service_role` only** — it takes any subject, so a client grant would disclose other people's
  allowances; `finance.get_proposal_allowance` is the self-scoped door.
- **`finance.fn_consume_allowance(subject, units, key, reason, ref_table, ref_id) → boolean`** —
  spends units. Requires **both** weekly headroom and a buffer token, so a week's allowance can
  never be dumped into one hour of spam. The week's row is locked before it is checked, so two applications
  sent at once cannot both spend the last unit (Decision #772). A spend that takes a **full** buffer below its cap restarts
  the drip clock at `now()` — a full bucket is not dripping, so idle time never banks a refill.
  Emits `allowance.consumed` on success and
  `allowance.exhausted` on refusal — the refusal is recorded either way, because the denial rate
  is the upgrade signal. **`service_role` only.**
- **`finance.fn_refuse_proposal(subject_type, subject_id) → void`** (Decision #772) — raises the refusal
  for a spend the allowance could not cover: SQLSTATE `23514`, MESSAGE `weekly_exhausted: …` or
  `buffer_exhausted: …`, and DETAIL one JSON object: `block_reason`, `retry_at` (when the next application
  opens: the reset, the next cycle, or the later when both are spent), `weekly_granted`,
  `weekly_consumed`, `weekly_resets_at`, `buffer_units`, `buffer_cap`, `buffer_drip`, `buffer_window_hours`,
  `next_buffer_refill_at`, `server_now` (`ProposalLimitDetailSchema`, `@projective/types/finance`). Raises
  nothing when a unit can be spent after all. Called by `projects.fn_meter_application_allowance` while
  enforcement is on. Internal: no role is granted it, since it reads any subject's allowance. Probe:
  `proposal_limits.sql`.
- **`finance.fn_refund_allowance(...) → boolean`** — returns WEEKLY units (a withdrawn proposal
  should not cost the week's allowance). The buffer token is not returned — an apply → withdraw loop
  must not refill the anti-burst drip. **`service_role` only.**
- **`finance.get_proposal_allowance(p_team_id uuid DEFAULT NULL) → jsonb`** — the caller's proposal
  allowance (Decision #154). `SECURITY DEFINER`, granted to `authenticated`; the subject is DERIVED —
  `auth.uid()` as `user`, or `p_team_id` as `team` only when the caller is an active member
  (`42501` otherwise). Calls `fn_current_allowance` (so reading opens the week and pays out the drip)
  and returns `subject_type`, `subject_id`, `period_start`, `period_end`, `granted_units`,
  `consumed_units`, `base_units`, `standing_bonus_units`, `buffer_units`, `buffer_cap`,
  `buffer_refreshed_at`, `buffer_window_hours`, `buffer_drip`, `plan_code` / `plan_label` /
  `plan_tier` / `plan_audience`, `upgrade_plan_code` / `upgrade_plan_label` / `upgrade_weekly_units`
  (the same audience's public Pro plan, all three from its one catalogue row, free tiers only; the code
  is the `target` of the meter's `/pricing` link, SBP S5), `standing_level`, `enforced` (`proposal_allowance_enforced`),
  `team_status`, `team_member_count` and `can_bind_seat` (team only), and `server_now`. Resolved by
  `resolveProposalAllowance` (`@projective/types/finance`). A report only — the apply doors enforce
  through `projects.fn_assert_team_can_apply`.
- **`finance.record_proposal_denial(p_reason text, p_team_id uuid DEFAULT NULL, p_project text DEFAULT NULL) → void`**
  — writes `entitlement.denied` (`gate: preflight`) for a refusal the app's pre-flight gate made
  before `apply_to_project` inserted, which the metering trigger therefore never saw. Caller-scoped
  like the read; `p_reason` ∈ `weekly_exhausted · buffer_exhausted · team_too_small ·
  team_not_active · missing_permission`; `p_project` is a slug or uuid. Granted to `authenticated` (the `analytics`
  schema is not exposed to PostgREST).

### Footprint

- **`finance.fn_footprint_usage(subject_type, subject_id, key) → integer`** — live counts for
  `active_public_projects` / `business_public_projects` / `team_public_projects` (from
  `projects.projects` where `status IN ('active','on_hold')` **and** `visibility = 'public'`),
  `teams_owned`, `businesses_owned` (an **archived** entity no longer occupies a slot — the create
  refusal tells an owner at their limit to "archive one or upgrade", which is only true if it frees one),
  `team_seats`, `enterprise_seats`, `business_managers` (a business's active non-owner members who
  sit as admin or hold `manage_projects`, plus pending, unexpired invitations to such a role — the
  count `fn_assert_business_entitlement` refuses past, BB7; see
  [§ Business plan gates](#-business-plan-gates-00001220-7-decision-230-b-e)).

  **Drafts are never counted** — unlimited private drafting is the baseline promise.
  `published_listings` returns `0` until the `catalogue.*` listing tables land (Decision #53 keeps
  `/catalogue` on fixtures); its **cap already resolves**, only its usage count is pending.

  **The `storage_megabytes` branch** (added with the asset-management pass) reads
  **`files.storage_usage.bytes_used`** — the materialised per-owner rollup — and returns floored
  mebibytes:

  ```sql
  SELECT COALESCE((u.bytes_used / 1048576)::integer, 0)
  FROM files.storage_usage u
  WHERE u.owner_type = (CASE p_subject_type WHEN 'freelancer' THEN 'user'
                        ELSE p_subject_type END)::files.owner_kind
    AND u.owner_id = p_subject_id;
  ```

  Three things in those five lines are load-bearing:

  - **It reads the rollup, never a live `sum()` over `files.items`.** This function is called on the
    **upload path**, and summing `size_bytes` across a growing library on every upload is exactly
    the cost that only shows up once a tenant is successful. `files.fn_recompute_usage` keeps the
    rollup true off a trigger; see [`../files/Functions.md`](../files/Functions.md).
  - **Bytes in, mebibytes out.** The rollup is `bigint` (the honest unit for a byte total); this
    function returns `integer` MiB, because that is the unit the whole entitlement ladder is
    denominated in — 25 GB in bytes overflows `int4`. Integer division **floors**, so a subject is
    never reported as having consumed a MiB they have not. The conversion back the other way happens
    once, in `files.fn_check_storage_quota`.
  - **`'freelancer'` folds to `'user'`.** A freelancer's bytes are their user's bytes, and
    `files.owner_kind` deliberately omits the `freelancer` pseudo-owner that `scheduling.owner_type`
    carries — a second quota key for the same human would double-count them against their own
    allowance.

  `fn_effective_limit`, `fn_has_entitlement` and `fn_footprint_remaining` needed **no** edits: they
  are already generic over `finance.entitlement_key`, which is why adding a whole new metered
  resource cost one `ELSIF`.

  **Enforcement of this key lives outside this schema.** The gate is `files.fn_check_storage_quota`
  (a `BEFORE INSERT OR UPDATE OF size_bytes` trigger on `files.items`), and it is the **third**
  member of the fail-open family below — param `security.platform_params.storage_quota_enforced`,
  seeded `false`. It inherits the same known limit: once flipped, the `RAISE` aborts the transaction
  and rolls back any denial telemetry written moments earlier, so the denial must be recorded by the
  app layer catching the `check_violation`.
- **`finance.fn_footprint_remaining(...) → integer`** — headroom, or `NULL` when unlimited.

---

## âš–ï¸ Enforcement triggers (migration `20260724113000`)

Triggers on existing project tables. They **meter unconditionally** and **block only when their
platform param is switched on** — `proposal_allowance_enforced`, seeded `true` since Decision #772, and
`footprint_caps_enforced`, seeded `false`.

> **Why fail-open.** Turning a cap into a hard block changes user-visible behaviour on a live
> marketplace. Metering first means the magnitudes get tuned before anyone is ever refused. Flipping
> either param is a deliberate human decision. The owner made it for proposals on 2026-12-17, at 15 and
> 45 a week with 2 and 5 a cycle, from the marketplace simulation (Decision #772).

| Trigger                              | On                                                                   | Behaviour                                                                                                                                                         |
| :----------------------------------- | :------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trg_meter_application_allowance`    | `AFTER INSERT ON projects.project_applications`                      | Spends one `weekly_proposals` unit and one buffer token from the applicant (the **team** when a team applies, else the user). When either is spent: emits `entitlement.denied` and, while enforced, refuses through `finance.fn_refuse_proposal`. |
| `trg_refund_withdrawn_application`   | `AFTER UPDATE OF status ON projects.project_applications`            | Returns the unit on a transition to `withdrawn` — selectivity should never be punished twice.                                                                   |
| `trg_check_public_project_footprint` | `BEFORE INSERT OR UPDATE OF status, visibility ON projects.projects` | Counts a slot only when a project **becomes** `active` + `public` (a project already live is not re-counted). Business-owned projects meter against the business. |

None of these touch execution capacity, and nothing else caps it: a freelancer may hold as much work as
they like. Overdue work on a stage pauses new claims from that stage's pool alone
(`projects.fn_has_overdue_on_stage`, Decision #769).

> **⚠️ Known limit of the fail-open design.** While a param is `false` the `entitlement.denied`
> event commits normally. Once it is `true`, the `RAISE` aborts the transaction — which also rolls
> back the analytics row written moments earlier. Postgres has no autonomous transactions, so
> **after the switch is flipped, a denial must be recorded by the app layer**: catch the
> `check_violation` and call `analytics.fn_emit` from the service. Without that, the denial funnel
> goes dark at exactly the moment enforcement starts mattering. Proposals do this through
> `finance.record_proposal_denial`, for the pre-flight gate's refusals and the trigger's alike
> (`ProjectBackendService.apply`, Decision #772).

## 🎛 Platform parameters added

| Key                                 | Default | Meaning                                                                                                                         |
| :---------------------------------- | :------ | :------------------------------------------------------------------------------------------------------------------------------ |
| `proposal_allowance_enforced`       | `true`  | The weekly and per-cycle proposal limits refuse (Decision #772). `false` meters only.                                           |
| `footprint_caps_enforced`           | `false` | Meter-only until flipped.                                                                                                       |
| `storage_quota_enforced`            | `false` | Meter-only until flipped. Gates `files.fn_check_storage_quota` (seeded in `00005001`); flipping it starts **refusing uploads**. |
| `proposal_buffer_window_hours`      | `10`    | The length of a proposal cycle, in hours: 2 a cycle on Free, 5 on Pro. The pricing page says "every 10 hours" in words.          |
| `proposal_buffer_hold_multiple`     | `1`     | How many cycles' worth the buffer can hold. 1 banks nothing (Decision #772; 4 before it). It applies to Agency's 18 too.         |
| `subscription_grace_days`           | `7`     | Days after `current_period_end` a `past_due` subscription keeps its plan (`fn_active_plan`; a missing row is 0).                |
| `standing_recompute_interval_hours` | `24`    | Standing sweep cadence (migration `20260724111000`). Not read: the Standing sweep runs every 15 minutes over marked subjects (Decision #609). |
| `standing_weight_*`                 | `25`/`35`/`20`/`15`/`5`/`0`/`0` | The Reliability Index's weights (completion · on time · reviews · dispute-free · tenure · estimate accuracy · load resilience), read by `org.fn_recompute_standing`; points are each weight's share of their total (PM-WP5b, #597 (C), #609; finance-model §16.3). |
| `standing_lapsed_claim_weight`      | `0.25`  | What a claim that lapsed before work started counts against completion (Decision #767). |
| `standing_recency_half_life_days`   | `180`   | Days before the latest delivery at which past work counts half; 0 switches it off (Decision #767). |
| `standing_recency_floor`            | `0.25`  | The least past work ever counts (Decision #767). |
| `standing_min_delivery_history`     | `5`     | Deliveries, or overdue work not yet sent, before the efficiency terms read a provider's own figures. |
| `standing_efficiency_baseline`      | `0.5`   | The efficiency terms' baseline while no provider has the minimum history.                                                       |
| `delivery_forecast_sample`          | `20`    | How many of a provider's latest dated deliveries their pace and ratio are measured over, for the delivery date search predicts (Decision #769). Read by `org.fn_refresh_delivery_inputs`. |
| `delivery_undated_work_days`        | `5`     | The days of work a held ticket with no due day counts as in that prediction (Decision #769). |
| `starter_boost_requires_verified`   | `true`  | The starter boost and its turns are only for people with a verified portfolio (Decision #772). Read, with the three below, by `search.fn_starter_boost_inputs`. |
| `starter_boost_min_pieces`          | `3`     | Public portfolio pieces with a picture that a verified portfolio needs, beside the identity check. |
| `starter_boost_fade_reviews`        | `5`     | The seller's review count at which the starter boost has faded to nothing. |
| `discovery_turn_hours`              | `6`     | How long one discovery turn lasts, in hours. `0` is no turns: every such seller gets the plain starter boost. |
| `standing_demotion_grace_days`      | `30`    | Reserved anti-flapping guard on demotions.                                                                                      |
| `finance_simulation_enabled`        | `false` | **Fails closed.** Gates `finance.simulate_wallet_transaction` — see below.                                                      |
| `business_plan_gates_enforced`      | `true`  | **Seeded ON** since `/pricing` sells Business Pro (Decision #472; SBP S4). Gates `fn_assert_business_entitlement`'s refusals — see below. |

## 💼 Business plan gates (`00001220` §7, Decision #230 (b), (e))

Business Pro's paid acts are refused **without the entitlement** — `PK402`, MESSAGE
`entitlement: <key>: <reason>`, the key again in HINT — behind **one** switch,
`security.platform_params.business_plan_gates_enforced`, set per environment (Decision #230 (e)).
It is **seeded `false` for UAT** (Decision #472): no plan can be bought until SBP S4, which switches
it back to `true` in the change that makes a plan buyable. A missing row reads as on; while it is
`false` nothing is refused. The split templates are not behind it (`finance.save_split_rule`
always enforces them).

| Entitlement            | Kind  | Free / Pro | Refused at                                                                                                                                                                                                                                                                                         |
| :--------------------- | :---- | :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `business_managers`    | limit | 2 / 15     | `org.invite_workspace_member` to a manager's role (+1), `org.respond_to_workspace_invitation` accepting one (the invitation is already counted), `org.update_workspace_member` making a member a manager, `org.upsert_workspace_role` when an edit **adds** managers. Never a change that leaves a manager a manager. |
| `intervaled_invoicing` | flag  | — / ✅     | `finance.set_invoicing_terms` to `intervaled_monthly` (before the KYB check). Back to `per_transaction` never.                                                                                                                                                                                     |
| `pooled_wallet_full`   | flag  | basic / ✅ | A non-null `approval_threshold_minor` or per-member `limit_minor` / `per_transaction_minor` through `finance.save_spend_policy`, and a non-null `spend_limit_minor` / `per_transaction_minor` through `org.update_workspace_member`. Clearing either, and `can_spend`, never — basic mode is the shared wallet without caps. |

A **manager** is an active member other than the owner who sits as an admin, or whose
**effective** capabilities hold `manage_projects` — a per-member grant counts, or the override would
be a way round the cap (`org.fn_business_member_is_manager`; a role's answer is
`org.fn_business_role_is_manager`). Pending, unexpired invitations that offer such a role count too
(the team-seat rule), so `finance.fn_footprint_usage('business', id, 'business_managers')` is
members + invitations. A plan downgrade evicts nobody; it only refuses the next manager.

- **`finance.fn_business_plan_gates_enforced() → boolean`** — the switch, or a development override.
- **`finance.fn_business_gate_limit(business, key) → integer`** / **`fn_business_gate_flag(business,
  key) → boolean`** — `fn_effective_limit` / `fn_has_entitlement` for the business, or the bare
  Business Free plan under the `free` override.
- **`finance.fn_assert_business_entitlement(business, key, extra = 0)`** — the refusal; a no-op while
  the switch is off.
- **`finance.fn_dev_plan_gates() → text`** — the Dev Context Switcher's `businessPlanGates` override,
  read from PostgREST's `request.headers` (`x-pj-dev-plan-gates`): `enforced` turns the gates on
  where the switch is off, `free` also resolves the business as on Business Free. It can only make
  a gate **stricter**, so it is honoured from any caller — a client that sends it refuses only
  itself. The app forwards it from the `pj.dev.plan-gates` cookie in development only.
  `LANGUAGE sql STABLE`, **SECURITY INVOKER** (it reads only the request's own headers),
  `search_path = ''`; no client grant (finance deny-by-default). The other gate functions above are
  `SECURITY DEFINER`.

The app maps `PK402` to HTTP 402 with `details { reason: "entitlement", entitlement }`
(`packages/backend/core/plan-gate.ts`) for the surface's upgrade notice. Probe:
`supabase/probes/business_entitlements.sql`.

## 🧺 Basket authorization predicates (`00001210`)

Both **compose** the §Authorization helpers above rather than restating membership logic — there is
exactly one answer in this schema to "may this caller reach that owner's money", and these narrow
it, never re-derive it.

- **`finance.fn_can_manage_basket(owner_type, owner_id)`** → boolean — may the caller **write** this
  owner's basket? Personal (`user`/`freelancer`) → self only. Shared (`business`/`team`/
  `enterprise`) → `fn_owner_visible` **and** the `spend` vault capability on one of that owner's
  wallets, i.e. the same grant that would let the member actually pay for the line. Admin passes. ⚠️
  **Fails closed**: an entity with no wallet, or with no `vault_permissions` rows, has nobody who
  may write its basket. That is the correct posture for a spend surface — a silent fallback to "any
  member" would make the capability decorative — but vault provisioning must precede shared-basket
  use. (For a team or business it now always does: `org.create_workspace` opens the wallet and the
  wallet insert trigger projects the grants. The projection covers teams and businesses only — an
  enterprise's vault grants are not written by it.)
- **`finance.fn_can_move_wallet_funds(wallet_id)`** → boolean — strictly narrower than
  `fn_can_view_wallet`. Personal wallet → owner only; shared wallet → the `spend` capability (which
  admits admin via `fn_has_vault_capability`).

## 🧪 `finance.simulate_wallet_transaction` — the developer money simulator (`00001210`)

```sql
finance.simulate_wallet_transaction(
    p_from_wallet_id uuid,
    p_to_wallet_id   uuid,
    p_amount_minor   bigint,
    p_currency       text,
    p_type           text
) RETURNS jsonb
-- SECURITY DEFINER, SET search_path = ''
```

> ### ⚠️⚠️ This function moves REAL money
>
> It is a debugging aid whose entire purpose is to exercise the ledger, so it writes **genuine**
> `finance.wallets` balance changes and **genuine** `finance.transactions` lines. There is no shadow
> ledger and no dry-run mode. **It is security-sensitive and needs human sign-off before the
> parameter is ever flipped on. It must stay `false` wherever real money is held.**

**Four gates, all of which must hold** (detail in [Policies.md](Policies.md)):

1. `security.platform_params.finance_simulation_enabled` is true — **seeded `false`**. This is the
   same discipline as `storage_quota_enforced` / `footprint_caps_enforced`, _inverted_: those
   fail **open** while off, this one fails **closed** while off (absent, malformed and explicit
   `false` all mean refuse).
2. `auth.uid()` is present, or `42501`.
3. `finance.fn_can_move_wallet_funds` holds on **every** wallet touched — source **and**
   destination. A destination owned by an **archived** business is refused `55000
   business_not_active` (`org.fn_assert_business_not_archived`, Decision #248 (k)), and one owned
   by an archived team `55000 team_not_active` (`org.fn_assert_team_not_archived`, IW-M5), both
   before the destination's authority — a simulation never reaches a state the real doors refuse.
4. `EXECUTE` is `authenticated` only (never `anon`; deliberately not `service_role`).

**Direction matrix** — which side of a movement a type touches is not a caller decision:

| `p_type`         | Source (debit) | Destination (credit) | `ledger_audit.action` |
| :--------------- | :------------- | :------------------- | :-------------------- |
| `escrow_lock`    | **required**   | optional             | `spend`               |
| `escrow_release` | optional       | **required**         | `add_funds`           |
| `platform_fee`   | **required**   | optional             | `spend`               |
| `split_payout`   | **required**   | **required**         | `distribute`          |
| `top_up`         | optional       | **required**         | `add_funds`           |
| `refund`         | optional       | **required**         | `add_funds`           |

Any other `p_type` raises. At least one wallet must be supplied; the two must differ; both rows are
locked `FOR UPDATE` in id order so concurrent calls cannot deadlock.

**It never converts currency.** Both wallets must already be in `p_currency` or the call is refused
— a simulator that silently applied an FX rate would make the numbers it exists to explain
unexplainable.

**Simulated lines are identifiable.** `transactions.reason` is always `simulated_<type>` and
`ref_table` is always `'simulation'`, plus one `finance.ledger_audit` row per wallet touched. An
environment where the switch was flipped on can therefore be **audited**, not merely suspected.

Insufficient funds are checked explicitly (`23514` with the two figures in the message) rather than
left to the `balance_cents >= 0` CHECK, so the caller gets a legible refusal. The figure checked is
`finance.fn_available_cents` — the balance minus the source wallet's pots — because the simulator
writes the balance itself and must keep earmarked money out of reach as `fn_wallet_debit` does.

**Return shape** (`jsonb`; `from`/`to` are `null` when that side was not touched):

```jsonc
{
	"simulated": true,
	"type": "split_payout",
	"amount_minor": 25000,
	"currency": "GBP",
	"executed_at": "2026-08-05T12:00:00Z",
	"from": {
		"wallet_id": "…",
		"owner_type": "business",
		"owner_id": "…",
		"currency": "GBP",
		"balance_before_cents": 100000,
		"balance_after_cents": 75000,
		"transaction_id": "…"
	},
	"to": { "…": "same shape" }
}
```

## 🛒 Commerce doors (`00001210`)

The checkout reads and writes facts that live on tables with four different read postures —
`org.business_profiles` has no client SELECT policy at all, and `finance.promo_codes` is definer-only
because it is the platform's whole marketing book. Rather than read them with the service-role key,
the web server goes through five `SECURITY DEFINER` doors, each of which re-authorises the caller
itself and answers for nothing it was not asked about. `EXECUTE` is `authenticated` only
([Policies.md § Function privileges](Policies.md#-function-privileges-2026-09-23)).

### `finance.get_purchase_owner(p_owner_type, p_owner_id)` → jsonb · `finance.list_purchase_owners()` → jsonb

The checkout identity of one purchase owner, and every identity the caller may buy or bill as
(themselves first, then each team, business and enterprise they own or are an **active** member
of). Both return the one shape the internal builder `finance.fn_purchase_owner_json` produces, so the
application maps it once:

`owner_type · owner_id · name · handle · avatar_bucket · avatar_path · is_member · can_spend ·
kyb_status · currency · invoicing_mode · billing_day · billing · person · departments`

`get_purchase_owner` (plpgsql, because the resolver lives in a later file) adds
**`platform_fee_bp`**: the stage commission's headline rate for a payment from this owner,
`fn_effective_platform_fee_bp(owner_type, owner_id)` (a negotiated rate, else the first bracket's),
which `place_wallet_order` stamps on the order. The seller pays the commission, at release, by the
brackets (Decision #764).
A product line pays its seller's commission instead (Decision #337, ruling M1;
`get_seller_commission` below). It is `NULL` unless the
caller passes `fn_owner_visible` for that owner: a negotiated rate is a commercial term, not part of
the public face.

| Owner kind     | Who gets an answer                    | What a non-member sees                                   |
| :------------- | :------------------------------------ | :------------------------------------------------------- |
| `user`         | the person themselves (or admin)      | `NULL` — a person answers only about themselves          |
| `team`         | a member; anyone while it is active and public or unlisted | the public face (name, handle, avatar); no billing facts. `NULL` for a draft, archived or invite-only team |
| `business`     | a member; anyone while it is active and public or unlisted | the public face; KYB, currency, invoicing and `billing` are `NULL`. `NULL` for a draft, archived or invite-only business |
| `enterprise` | members only                          | `NULL` — not even that the id exists                     |

A non-member is told a team's or business's face only when `org.fn_profile_visible` admits them,
the same rule its `/@handle` follows, so a draft, archived or invite-only entity is as missing here
as its page is (PRD-C28, Decision #481). `avatar_bucket` / `avatar_path` name the file only while it
is public, uploaded and not deleted (`files.fn_public_media_ref`'s rule), for every caller, so a
deleted avatar never leaves as a path. A consequence: a ledger line whose counterparty business was
later archived shows that business without a face to a payee who is not its member
(`wallet-ledger.ts` falls back), and `list_ledger`'s search no longer matches its name for them.

`can_spend` is `fn_can_manage_basket`, so "may pay from this account" has one answer in the schema.
`person` (first/last name, primary email, city, country) is filled for the caller's own identity only
and is what the Details form pre-fills delivery from. An anonymous caller gets `NULL` / `[]`.
`fn_purchase_owner_json` itself is callable by neither client role: it answers for whatever owner it
is handed, so only the two doors above — which pass it the caller's own context — may reach it.

### `finance.resolve_promo_code(p_code, p_owner_type DEFAULT NULL, p_owner_id DEFAULT NULL, p_product_ids DEFAULT NULL)` → jsonb

What **one** code is worth, for the signed-in buyer who typed it:
`{ found, code, label, kind, value_bp, value_minor, currency, seller_funded, covers, valid, reason }`.
Given the basket's products, `covers` is the ones the code discounts (`fn_promo_covers`: a seller's code
only that seller's, within its `listing_ids`; a platform code all of them, Decision #485), and a code
covering none of them is refused "This code doesn't apply to anything in your basket."; `NULL` when no
products were named. `SECURITY DEFINER`, `search_path = ''` (CK2 pinned it). `reason` is the
buyer-facing refusal sentence (unknown · no longer active · not active yet · expired on _date_ ·
applies to nothing in the basket · already used by this account · fully redeemed), decided here once so the basket and the checkout
cannot word the same refusal two ways. Given the basket's owner, it counts that account's past uses
(`fn_promo_uses`) against `max_redemptions_per_account` and refuses "You've already used this code."
— the refusal `place_wallet_order` makes at commit (FBP DB19). It counts only an account the caller
may see (`fn_owner_visible`); any other owner is ignored, so the door says nothing about an account
the caller cannot see. It never lists codes and never redeems one — `redemption_count` moves only in
`place_wallet_order`.

The saving itself is computed by the application against the covered lines (a percent of what is
left of them after creator discounts; a flat saving only where every eligible line is priced in the
code's currency), because it depends on the basket, not the code.

### Seller promo codes (`00001210` §9, MARKETPLACE CK2, Decision #485 / #536)

Three doors, each `SECURITY DEFINER`, `search_path = ''`, granted to `authenticated`, each checking the
capability itself through `finance.fn_can_issue_promo(p_issuer_type, p_issuer_id)` (internal): a person
for themselves (`'user'`, `auth.uid()`); for a team, a holder of its `publish_listings`
(`org.fn_member_can`, the gate `catalogue.fn_manages_listing` applies, #485 (b)).

- **`finance.save_promo_code(p_issuer_type, p_issuer_id, p_code, p_label, p_kind, p_value_bp, p_value_minor, p_currency, p_listing_ids, p_starts_at, p_expires_at, p_max_redemptions, p_max_redemptions_per_account DEFAULT 1)` → jsonb**:
  issues a code. Never a platform code (an issuer is required) and never an edit. The code is
  upper-cased, `^[A-Z0-9][A-Z0-9-]{3,39}$`, unique across every issuer; a percent code 1–10,000 bp, a
  flat one an amount and its currency; an expiry in the future and after the start; limits ≥ 1; the
  scope only product listings of this seller the caller manages. Refusals: `42501` · `22023` ·
  `PC409 promo_code_taken:`.
- **`finance.archive_promo_code(p_id)` → jsonb**: stamps `deactivated_at`, idempotently. A code the
  caller may not manage (another seller's, a platform code, none) is `P0002`.
- **`finance.list_own_promo_codes(p_issuer_type, p_issuer_id)` → jsonb**: the seller's codes, live then
  archived, newest first. `42501` unless the caller may issue for the seller.

Each answers `finance.fn_promo_code_json(row)` (internal): `{ id, code, label, kind, value_bp, value_minor,
currency, starts_at, expires_at, max_redemptions, max_redemptions_per_account, redemption_count,
listing_ids, deactivated_at, created_at }`. **`finance.fn_promo_covers(p_promo, p_product)` → boolean**
(internal) is the one coverage rule, behind `resolve_promo_code`'s `covers` and `place_wallet_order`'s
per-line shares. Probe `promo_redemption_concurrency.sql` §5–§9.

### Order refunds: the line writer and the order rollup (`00001210` §9b, FBP DB19)

An order line moves from `confirmed` to `refunded` or `cancelled` only as its money goes back
(Decision #337, ruling M8; Decision #469). All five are internal: definers with no client grant,
reached only through the refund doors (probe `order_refund_lifecycle.sql`).

- **`finance.cancel_order_line(p_line_id)` → jsonb** (user door, FBP DB21): a member of the buying
  account (`fn_owner_visible`) cancels a confirmed digital product line whose seller's credit is still
  clearing. The buyer is credited what they paid into the wallet that paid (`order_refund`); the
  seller's `product_sale` row (`fn_line_sale_release`) closes with `recovered_cents = amount_cents`;
  the entitlement becomes `refunded`; the line is written through `fn_record_line_refund`
  (`cancelled`, or `refunded` once delivered); the seller is told (`order.line_refunded`). Refuses
  PO409 once refunded, once cleared, when nothing was paid, for an FX or on-account order, and ⚖️ for
  a delivered line the buyer accepted the terms for while `finance.delivered_refund_refusal` is on;
  P0002 to anyone outside the account. Returns `{line_id, status, refunded_minor, currency}`.
- **`finance.cancellable_order_lines(p_line_ids)` → setof uuid** (read): which of the lines the door
  above would accept now, for the order history's Cancel. A line with a live product report is
  neither offered nor accepted (the report's ruling decides its refund, PO409).
- **`finance.fn_refund_product_line(p_line_id, p_release_id)` → bigint** (internal, FBP DB21): the
  money of a product refund, shared by the cancel and a product dispute's buyer win: what the buyer
  paid, with the line's tax (Decision #490), into the paying wallet (`order_refund`; the return value
  is that sum), the seller's clearing row (`pending` or `on_hold`)
  closed with `recovered_cents = amount_cents`, the entitlement `refunded`, the line written through
  `fn_record_line_refund`. A client's royalty row on the line (`product_royalty`, MARKETPLACE SC7) closes with it; an open
  product report holds both rows.
- **`finance.place_wallet_order`'s royalty leg** (MARKETPLACE SC7, Decision #493 (A)): a product
  minted from an approved request (`catalogue.products.sale_request_id`) pays the client party the
  request's `royalty_bp` of what is left after the commission, floored, through
  `fn_wallet_credit_pending` (`product_royalty`, keyed to the order, the client's wallet made if
  missing), and the seller's credit is that much less; `order_lines.royalty_minor` records it. A
  person client whose account was erased is paid nothing. `finance.fn_is_income_reason` counts it.
- **`finance.fn_order_paying_wallet(p_order_id, p_currency)` → uuid** (internal): the wallet of the
  order's first `order_payment` debit when it is in the line's currency, else NULL.
- **`finance.fn_line_sale_release(p_line)` → uuid** (internal, STABLE): the seller's still-pending
  `product_sale` row of exactly the line's credit, in a wallet of the product's owner.
- **`finance.refund_session_forfeit(p_escrow_id)` → jsonb** (user door, FBP DB21; ruling M8): the
  payee (a person) of a seat or sitting the attendee cancelled inside the notice gives it back in
  full: their release rows still clearing first (`recovered_cents`), then Available (`forfeit_refund`,
  voluntary); the attendee gets back everything they paid, the price (`fn_refund_escrow_to_payer`,
  `escrow_refund`) and their service fee (`service_fee_refund`); the commission is given back and the
  pair's released total comes down by it (`fn_return_released_share`, Decision #764); the
  escrow becomes `refunded`; the attendee is told. Refuses PO409 for anything else, or twice, and for a
  seat split at the sittings held (`released_cents` below `amount_cents`: the dissent and provider exits),
  whose attendee was already refunded the rest.
- **`finance.session_forfeits(p_project_id)` → jsonb** (read): the forfeits the caller could give back
  in one project, `[{escrow_id, title, amount_minor, currency, cancelled_at}]`.
- **`finance.fn_record_line_refund(p_line_id, p_amount)` → uuid** (internal, FBP DB21): the line-keyed
  core of the writer below, which the product refund doors call directly.
- **`finance.fn_record_order_line_refund(p_escrow_id, p_amount)` → uuid**: the escrow writer, called by
  `fn_refund_escrow_to_payer` in the refund's own transaction with the amount in the escrow's
  currency (the line's). It adds the amount to the line's `refunded_minor`, capped at what the buyer
  paid for the line, and stamps `refunded_at`. Refunded in full, the line becomes `refunded` when its
  delivery had begun and `cancelled` when it had not, and the order rolls up. A line already refunded
  or cancelled, and an escrow no line paid for (a stage funded from the Finance tab; #457 (b)'s
  refused engagement), change nothing. Returns the line, or `NULL`.
- **`finance.fn_order_line_of_escrow(p_escrow_id)` → uuid**: the line an escrow was bought on, through
  the links each kind writes: a One-Off or Task line's `escrow_id`; a seat's or 1-1 session's
  `cohort_memberships.order_line_id`; a paid revision's `item_id`; a ticket line's `ticket_id` for
  the escrows the order's own transaction held or reserved (`orders.created_at = escrows.created_at`,
  both that transaction's instant), so a later Finance-tab hold on the same ticket maps to no line.
- **`finance.fn_order_line_delivery_began(p_line_id)` → boolean**: whether delivery had begun, which
  decides `refunded` over `cancelled`. A paid revision: `resolved`. A ticket line (and a One-Off or
  Task, through its master ticket): the ticket at `in_progress`, `in_review` or `completed`, now or in
  `projects.ticket_history` since the order. A seat or session line: a sitting `completed` or joined
  by the buyer (`projects.session_attendance`). Any other line counts as begun; a digital product's
  download rule is DB21's.
- **`finance.fn_roll_up_order_status(p_order_id)` → `finance.order_status`**: `cancelled` when every
  line is cancelled, `refunded` when every line is refunded or cancelled with at least one refunded,
  otherwise unchanged (`confirmed` or `invoiced`). It moves `orders.updated_at` with the status, which
  the listing rollup reads for refunds. Returns the status after.
- **`finance.fn_promo_uses(p_code, p_owner_type, p_owner_id)` → integer**: how many of one account's
  orders used a code, in every status (a refund gives no redemption back); a person's `user` and
  `freelancer` owners are one account. The count behind `place_wallet_order`'s `promo_already_used`
  and `resolve_promo_code`'s preview of it.

### `finance.set_invoicing_terms(p_owner_type, p_owner_id, p_mode, p_billing_day)` → jsonb

The one door that changes `org.business_profiles.invoicing_mode` / `billing_day` (the table has no
client write policy). Business accounts only (`22023`); `p_mode` ∈ `per_transaction` ·
`intervaled_monthly`; `p_billing_day` 1–28 or `NULL` to keep the current day. Requires vault
`manage_billing` through `fn_owner_capability` (the owner, or an admin the owner granted the billing
right — [org §7b](../org/Functions.md); else `42501`) and an `active` business (`55000
business_not_active`, BB5; an unknown business `P0002`). The monthly mode additionally needs Business
Pro's `intervaled_invoicing` (`PK402`, behind `business_plan_gates_enforced`, BB7) and then KYB, the
same gate the checkout's `invoice` provider applies (refused `PK403 kyb_required:`, DETAIL
`{business_id}`, as every other KYB door — Decision #299 (1); probe
`supabase/probes/business_invoicing_terms_kyb.sql`). Returns
`{ invoicing_mode, billing_day }`.

### `finance.place_wallet_order(p_basket_id, p_item_ids, p_currency, p_units, p_promo_code, p_idempotency_key, p_expected_minor, p_fx_quote_id DEFAULT NULL, p_tax_calculation_ref DEFAULT NULL)` → jsonb

> **With `p_fx_quote_id` (Decision #435)** the account pays from its wallet in the quote's currency:
> see [Paying in one's own currency](#-paying-in-ones-own-currency-decision-435). The result (and a
> replay) adds `fx_conversion_id`, `charge_minor` and `charge_currency`: what the buyer was charged.

> **Tax (Decision #490, CK4; not switched on).** While `tax_collection_enabled` is on, a sent
> `p_tax_calculation_ref` must be the calculation the checkout recorded for this basket and account,
> in this currency, unused and unexpired; its `tax_minor` is added to the net, and `p_expected_minor`
> (and a quote's `to_minor`) must equal net + tax. After the lines are written, every paid line of a
> `tax_collected_kinds` kind must be in the calculation at what the buyer paid for it, or the call
> refuses `PC409 price_changed` and rolls back (none sent: none may be paid). The order carries
> `tax_minor`, `tax_jurisdiction`, `tax_calculation_ref` and `buyer_tax_id`, each taxed line its
> `tax_minor`; the buyer is debited net + tax, no seller is credited any of it, and the calculation is
> consumed (`order_id`). `charged_minor` / `charge_minor` include the tax. Switched off, a sent
> calculation is ignored.

**Age gate:** a caller under 18 is refused `PM403` right after the sign-in check (`org.fn_assert_adult`, Decision #190) —
which covers `finance.place_on_account_order`, which pays through this function.

Pays for the submitted basket lines from the caller's Projective wallet, in **one transaction**:

1. **Idempotency first.** An order already carrying `p_idempotency_key` is returned with
   `replayed: true` and nothing is charged. A key belonging to an order the caller cannot see is
   refused (`42501`). The lookup is **repeated once the basket is locked**, so the same key sent twice
   at once replays the first order instead of refusing on lines it already consumed (DB7, CO11; probe
   `promo_redemption_concurrency.sql` §2).
2. **The basket** is locked `FOR UPDATE`; the caller needs `fn_can_manage_basket`; for a business
   basket the caller must also hold the workspace `purchase` capability (`org.fn_member_can`; `PK403`
   `missing_permission: purchase`, BB2 — `finance.place_on_account_order` asks the same right after its
   own `fn_can_manage_basket`), since vault `spend` says whose money may move, not who may buy; a
   business payer must be `active` (`55000 business_not_active`, BB5); a business or
   enterprise payer must be KYB-verified (`fn_kyb_missing`, `PK403`) — refused before re-pricing; the
   spend gate in step 6 re-asserts both for a business.
3. **The lines are exactly the submitted ones** — live, selected, not parked, not purchased — or the
   call refuses (`PC409`). A basket changed in another tab cannot widen or narrow the charge.
4. **Every line is re-priced from the catalogue.** Digital products, and **one-ticket project lines**
   (Decision #166, below); every other kind is `PS501` (a whole project, a service or a session
   escrows against something a basket line does not carry). For a product the listing must still be published; its currency must be `p_currency`; it
   needs a delivery address (`PD422`); a buyer cannot buy their own listing (`PU422`) — a solo seller's,
   or one owned by a team the buyer is an active member of, and the same for a session or a cohort
   seat (DB7, CO18); and
   `p_units ->> line_id` — the unit price the buyer was **shown**, in the listing's own currency — must
   equal the catalogue price now (`PC409`). The stored basket snapshot is never charged.
5. **The promo the buyer saw applied.** `p_promo_code` `NULL` → no promo, whatever code sits on the
   basket (a code the page refused applies nothing here either). Non-null → it must still be the
   basket's code, still valid, and applicable (a flat code only in its own currency) — or `PC409`.
   The code is read `FOR UPDATE` and redeemed **atomically**: under that lock an account that has
   used it `max_redemptions_per_account` times already (`fn_promo_uses`: its orders in every status)
   refuses `PC409 promo_already_used:` (FBP DB19, CO13; probe `promo_redemption_concurrency.sql` §3),
   then `redemption_count + 1` only while under `max_redemptions`, else `PC409 promo_exhausted:` — two
   orders racing for the last redemption get exactly one (DB7, CO6; probe §1). The code is valued on
   the lines it covers only (`fn_promo_covers`: a seller's code that seller's product lines, a platform
   code every one; Decision #485), and shared across them alone. Then the net must equal
   `p_expected_minor`, the total the buyer was shown, or `PC409 price_changed:` before any money moves
   (CO4; probe `checkout_charge_assert.sql`). The net includes the client's service fee: 3.5% of every
   price an escrow line holds, capped per escrow, never on a deadline bonus or a product (Decision
   #764). `p_units` and `subtotal_minor` stay prices.
6. **The wallet** in `p_currency` is locked (a personal owner's `user` and `freelancer` wallets are
   interchangeable) and must cover the net (`PF402`). A **business** payer then passes
   `fn_assert_business_spend(wallet, caller, net, 'baskets', basket)` once for the whole charge — KYB,
   the buyer's envelope, the threshold with the platform fallback, an approval bound to the basket
   (`PK403` / `PA403` with the `kyb_required` / `over_limit` / `needs_approval` prefix) — and its
   cover lets the ticket and revision lines hold without counting anyone again; the cover is closed
   before the order is finalised. A team or enterprise payer clears its own wallet threshold and the
   member's spending limit inline (`PA403`), unchanged.
7. **Money moves through the ledger primitives**: `fn_wallet_debit(… 'order_payment', 'orders', id)`
   on the buyer; per product line, a pro-rata share of the promo (the remainder on the last line, so
   shares sum exactly), the **seller's** marketplace commission on what was actually paid for that
   line — `fn_sale_commission_minor(seller, paid)` for the owning team, else the owning person (a
   negotiated rate, else 8% at every Standing, at least `min_platform_fee_minor`; Decisions #337
   ruling M1, #764), so two sellers in one basket each pay their own, and **truncated** (Decision
   #187) — and `fn_wallet_credit_pending(… 'product_sale', 'orders', id)` of the rest to the seller
   — the owning team's wallet for a team listing, else the person's `freelancer`/`user` wallet. A
   seller with no wallet in the currency gets one first, because the pending credit refuses a
   missing wallet (`PW404`). The buyer's own rate or contract never touches a product line. Each escrow
   line's hold takes its service fee with it, and what the doors held must come to exactly what the
   lines add up to, or the whole order rolls back (`PC409 price_changed`).
8. **The record**: `finance.orders` (status `confirmed`, provider `wallet`, reference
   `PJ-YYYY-XXXXXX`, `client_fee_minor` the service fee held with its escrow lines and part of the
   total, `platform_fee_minor` the summed per-line commissions, `platform_fee_bp` the stage
   commission's headline rate, `fn_effective_platform_fee_bp(basket owner_type, owner_id)`), one
   `finance.order_lines` row per line (fulfilment `download`; `download_name` the file's name when
   the bundle is one file, else NULL; `download_bytes` the bundle's total; the format and the
   licence — read from the product's newest frozen version, else its draft manifest; the line's
   `promo_discount_minor` share and who funded it (`promo_funded_by`; a platform-funded share leaves
   the seller's sale, and so its commission and credit, at the line before it), its commission
   `platform_fee_minor` and rate `platform_fee_bp`; an
   escrow line records `0` and no rate, and its service fee as `client_fee_minor`), each basket line stamped `purchased_at`, the basket's promo
   cleared, and `orders.promo_code` the code redeemed in step 5 (`NULL` when no promo saved
   anything).
9. **Each product line's entitlement** (Decision #488): one `catalogue.entitlements` row, inserted
   right after its order line in the same transaction — the product's newest
   `catalogue.product_versions` row (NULL when it froze no file), held by the order's owner (a
   `freelancer` basket holds as `user`), the product's licence, `seats` = the line's quantity,
   `active`, and `delivery_terms_accepted_at = now()` when the basket line carries
   `metadata.deliveryTermsAccepted = true` and the version exists (ruling A8). A replayed key
   writes none; `place_on_account_order` reaches it by paying through this function. Proved by
   `product_delivery.sql` and, two checkouts at once, `product_delivery_race.sql`.

Returns `{ order_id, reference, status, charged_minor, currency, replayed }` — the charge in the
currency the wallet actually moved, never re-converted.

**Session and seat lines keep the buyer's intake answers (Decision #453).** A `service_session`,
`set_session` or `course_group_session` line's `metadata.answers` is passed through
`projects.fn_session_intake_answers(listing, answers)` while the line is priced — absent → `{}`, not an
object or over 32 KB → `22023` before any money moves, otherwise reduced to the ids the listing's intake
declares — and written to the order line's `intake_answers`. Probe
`supabase/probes/session_intake_order_line.sql`.

**A session listing priced per hour prices each sitting at its own length (SC10, Decision
#642).** A `service_session` line is its first sitting, `projects.fn_sitting_price(rate,
pricing_unit, minutes)`, a `set_session` line the sum of its `session_count` sittings
(`projects.fn_sittings_price`), each at its plan entry's `durationMinutes`, else `session_minutes`. A
per-hour `course_group_session` seat is the same sum over the listing's sittings, times the held
seats, and `projects.get_session_workspace` states that seat price. A per-session listing still costs `session_price × session_count` (a block) and
`session_price × seats` (a seat), the same figures as before. A per-hour listing with no
`session_minutes` is `PS501`. The order line's `duration_minutes` is its first sitting's own length.
Card checkout replays this, so the card path prices the same. Probe
`supabase/probes/session_hourly.sql`.

**Paid consultation lines (SCH-WP6; Decision #343, ruling C1, Option C).** A `discovery_call` line
(`item_id` = the host's schedule, `scheduled_at` = the slot) is re-priced NOW at the rule the call
starts in (`scheduling.fn_resolved_slot_fee`, Decision #408), for the host's paid length, and checked
against the unit the buyer saw (`p_units`, `PC409`); the order is in the call's own currency, and a
buyer paying from another converts at the order (`p_fx_quote_id`), as for every line. It is refused
`PC409` when the host no longer offers paid calls or the slot has passed, `PU422` on the buyer's own
schedule, and `PS501` with no price. Its share leaves the wallet as ONE escrow hold on the host's
hidden Consultations engagement, never a seller credit: the order line is written first, then
`projects.fn_book_consultation` checks the host's payout readiness (`PK403`), runs the request gate
under the schedule's lock and writes the sitting, the escrow and the call (`proposed`, or
`confirmed` under the host's `auto_confirm`). A promo code never discounts it (an escrow line).
Probe `supabase/probes/paid_consultation.sql`.

**One-Off and Task lines (Decisions #457, #751).** A `one_off_service` / `single_service_task` line
buys a listing's scoped engagement, and the payment creates it. A person buys one for themselves and
a business for itself (Decision #751). While it is priced, the line is refused `PU422` from a team or
enterprise basket, for a quote offer's line in any basket but a personal one, or on the buyer's own
listing, and `PC409` when the listing is no longer a published One-Off or Direct
Deliverable, is priced in another currency, carries no `metadata.requirements` brief, or carries a
`metadata.targetDate` that has passed. It is priced by `marketplace.fn_scoped_service_price(listing,
metadata.fundingScope = 'whole_project')`: milestone 1, or every milestone under the whole-project
prepay, a Task at the listing's price. Its service fee is `marketplace.fn_scoped_service_client_fee`
with the same arguments, one capped fee per milestone. An unpriced milestone is `PS501`, and a unit that is not that
price is `PC409`. Like a ticket it is an escrow line: no promo applies, and no product debit is made
for it. Once the order row exists, `marketplace.fn_buy_scoped_service` runs as the buyer, keyed
`order:<basket line>`. It writes the seller-owned engagement, its one master ticket and
`projects.fund_ticket` (milestone 1 held, every later one reserved under the prepay), and moves the
engagement `draft → active`. A held amount that is not the line's price is `PC409`, and every
refusal rolls the whole order back. The order line records `fulfilment = 'engagement'`, the first
milestone as `stage_id`, the master ticket, the new `project_id` and the held `escrow_id`, and the
answers the door kept as `intake_answers`. Its subtitle is "Every milestone funded" under the
prepay, else "Escrow held". Probe `supabase/probes/one_off_checkout.sql` §8.

A business basket's line is paid from the business wallet under the basket's one spend gate
(`fn_assert_business_spend` on the order total: KYB, the buying member's envelope, the approval
threshold). The line counts once there and not again at its hold, so while a spend approval for the
basket is pending the line waits unpaid (`PA403`), and once another member approves it the basket pays
and spends the approval. The door is called with the basket's business as `p_client_business_id`:
the engagement's `client_business_id` is the business and its held escrow's `payer_business_id` the
business wallet, and the member who bought it is `client_user_id`. Its later milestones are funded by
any member `fn_can_fund_project` admits, each under the same gate as that member. A card payment
places the same order as the payer (`settle_card_payment`), so the card path needs nothing of its
own. Probe `supabase/probes/business_one_off_checkout.sql`.

**Quote offer lines (Decisions #458, #491).** A `one_off_service` line carrying
`metadata.quoteOfferId` (put there by `marketplace.accept_quote_offer`) is priced from the OFFER,
never from its listing's milestones or the line's snapshot. The request is locked, then the offer
(the quote doors' order), and the line is refused in checkout's words: `PC409` "… is no longer on
offer" unless the offer is the caller's own (its request's requester, in a personal `user` basket of
theirs), `accepted` with an `accepted` request, not superseded and for this line's listing; `PC409`
"… is already paid for" when another line bought it; `PC409` "The offer for … has expired — ask the
seller for a new quote" at or past `expires_at` (the seller's expiry bounds payment as well as
acceptance, owner ruling A); `PC409` "… is no longer offered" for an unpublished listing and `PU422`
for the buyer's own; `PC409` for another currency, or a unit that is not the offer's `price_cents`.
The listing's delivery model is not matched: a quote may answer any listing its seller sells. The
line then settles as a One-Off line does, through `marketplace.fn_buy_scoped_service` with the
offer's terms as `p_terms` (`marketplace.fn_quote_offer_terms`: one locked Standard milestone at the
offer's price whose checklist is its deliverables, the offer's scope as the brief, today plus its
turnaround as the target date, `p_whole` true), so the order, its line and the one held escrow all
equal the offer. Its subtitle is "Custom offer · escrow held". Probe
`supabase/probes/quote_checkout.sql`.

**Ticket lines (Decisions #166, #430).** A `project_ticket` / `one_off_project` / `one_off_task` line
that carries `ticket_id` is not a sale: it buys ONE stage of the ticket, the line's `stage_id` (a
legacy stage-less line: the stage it is funded in, `projects.fn_ticket_funding_stage`, #428). It is
priced from the ticket in that stage NOW (`projects.fn_ticket_stage_price`, compared with `p_units`
like any line); its ticket must still belong to the line's project and the stage must pass
`projects.fn_ticket_stage_fundable` — `passed` / `not_listed` → `PC409` "moved since you added it",
`held` / `prepaid` → `PC409` "already paid for in that stage", `stage_finished` → `PC409` — and the
basket's owner must be the project's client — its business, or its owner as an individual (`PU422`).
It settles by **`projects.fund_ticket(item_id, ticket_id, ARRAY[stage_id])`** in step 7: the funding
stage is held, a later one reserved, from the same wallet (`escrow_hold`), so the `order_payment` debit is
only the products' share (`v_net − v_escrow_total`) and no seller is credited and no commission is taken
(it is worked out at release). Its `order_lines` row is `fulfilment = 'engagement'` with `stage_id` and
`ticket_id`, subtitled `Escrow held` for a hold and `Stage prepaid` for a reservation (#430).
`fund_ticket`'s gates (description, unfinished, the stage fundable, wallet) refuse the whole order;
nobody need hold the ticket (#197). Two lines may buy two stages of one ticket in one order, in
either order: the funding stage's line holds (placing a New ticket), the later one reserves. A promo
on an order with a ticket line is `PC409` — an escrow is the freelancer's whole price. A card checkout
reaches here through the #153 webhook exactly as a product order does.

**Paid revision lines (Decision #167).** A `paid_revision` line (its `item_id` is the
`projects.stage_revision_requests` round) settles the same way: priced from the round's snapshotted
`price_cents` (compared with `p_units`), refused unless the round is still `awaiting_payment` (`PC409`)
and the basket's owner is the project's client (`PU422`), added to `v_escrow_total` so the wallet pays
it once, and settled in step 7 by **`projects.fund_paid_revision`** — the round's escrow is held on its
ticket and the round opens. Its order line is `item_type = 'paid_revision'`, `fulfilment =
'engagement'`. The same promo refusal applies.

| SQLSTATE | Meaning                                        | Checkout blocker        |
| :------- | :--------------------------------------------- | :---------------------- |
| `42501`  | not signed in / may not spend / key not yours  | `not_authorised`        |
| `PK403`  | the paying business is not KYB-verified (un-prefixed early refusal, or the spend gate's `kyb_required:`), or the buyer lacks `purchase` (`missing_permission: purchase`, BB2) | `verification_required` (gate `kyb_required`); `missing_permission:` → `not_authorised` (gate `purchase`) |
| `55000`  | `business_not_active:` — a draft or archived business buys nothing (BB5) | `not_authorised` (gate `business_not_active`) |
| `PB404`  | the basket no longer exists                    | `price_changed`         |
| `PC409`  | the basket, a price or the promo changed       | `price_changed`         |
| `PD422`  | a line needs a delivery address                | `missing_email`         |
| `PU422`  | the buyer's own listing; a ticket not purchasable (no description, no payee) or not this account's | `unavailable_item` |
| `PS501`  | a line the wallet cannot settle here           | `no_provider`           |
| `PF402`  | no wallet in the currency, or not enough in it | `insufficient_funds`    |
| `PA403`  | approval threshold or spending limit — a business's `over_limit:` / `needs_approval:` (spend gate; the blocker carries `approvalRef`), a team / enterprise vault's un-prefixed refusal | `spend_limit`           |
| `PM403`  | the buyer is under 18 (Decision #190)          | `not_authorised`        |
| `22023`  | a malformed attempt key                        | —                       |

> **Flagged, not decided.** The fee is retained rather than credited anywhere, because the platform's Fee Collection
> wallet is not materialised (#54(i)). A sale credits the seller through the 7-day pending window
> (`fn_wallet_credit_pending`, keyed to the order — Decision #191), so it reaches their Available
> balance only when it clears.

Probes: `supabase/probes/product_commission.sql` (the seller's rate per line, L1 against L5, a mixed
basket, an escrow line beside a product, promo shares) and `platform_fee_single_source.sql`.

### `finance.get_seller_commission(p_subject_type, p_subject_id)` → jsonb (`00001210`)

The marketplace commission as the **seller** sees it (Decision #337, ruling M1; FCA N19): the
self-scoped wrapper over `fn_effective_commission_bp`, which no client role may call for an
arbitrary subject ([Policies.md](Policies.md#-function-privileges-2026-09-23)). A person answers
about themselves (`user` or `freelancer`, one Standing), a team to its active members
(`fn_owner_visible`); signed out or anyone else `42501`; any other subject type `22023`.
`LANGUAGE plpgsql STABLE SECURITY DEFINER` (the resolvers live in `00001220`), `EXECUTE` for
`authenticated` only.

`{ commission_bp, level, next_commission_bp, since, currencies }`. `commission_bp` is the rate
`place_wallet_order` charges the subject's next sale, so a previewed commission is the charged one.
`next_commission_bp` is the next rung's tier rate, `NULL` at the top and whenever the next rung is no
cheaper, which is every rung since the commission went flat (Decision #764). `currencies` holds, per
currency, the subject's product lines of the last year (`since`) whose order still stands (not
`refunded` or `cancelled`) and whose rate was recorded: `lines`, `paid_minor` (what the sales were
worth to the seller, `line_total_minor` less any seller-funded `promo_discount_minor`, summed; Decision
#485 (a)), `fee_minor` (Σ the recorded `platform_fee_minor`)
and `at_next_minor` (the same lines at `next_commission_bp`, truncated per line; `NULL` with it). A
line belongs to its product's owner, the rule the fee follows. Nothing is summed across
currencies. The answer is the Zod `SellerCommissionSchema` (`packages/types/finance/order.ts`); the
wallet's Standing card reads it (`packages/backend/services/finance/wallet-standing.ts`). Probe:
`product_commission.sql` §5 (the preview is the charged rate; a stranger, a non-member, a signed-out
caller and a business are refused).

### `finance.fn_on_account_owed(p_business_id, p_currency)` → bigint (`00001250`)

What a business owes on account in one currency: every `on_account_credit` credit to its wallet in
that currency less every `invoice_payment` debit from it (`finance.transactions`, the currency
matched case-insensitively; `0` when there are none). Read by `place_on_account_order` (owed +
amount within the currency's `on_account_limit_cents`), `get_on_account_standing` (`owed_minor`) and
`org.fn_business_archive_blockers` (`on_account_owed` — each currency in which it is > 0, BB5).
`LANGUAGE sql STABLE SECURITY DEFINER`; no grant to `authenticated` (the finance-wide `PUBLIC` /
`anon` revoke, `00002510`), so only its definer callers read it.

### `finance.place_on_account_order(p_basket_id, p_item_ids, p_currency, p_units, p_promo_code, p_idempotency_key, p_amount, p_fx_quote_id DEFAULT NULL, p_tax_calculation_ref DEFAULT NULL)` → jsonb (`00001250`, Decision #172)

> **Tax (Decision #490).** `p_tax_calculation_ref` passes to `place_wallet_order`; `p_amount` then
> includes the tax, which the on-account credit and the monthly invoice carry.

> **With `p_fx_quote_id` (Decision #435)** `p_amount` is the quote's charge: credited, limited, owed and
> locked in the quote's currency, then converted into the order's by `place_wallet_order`.

Checkout's Invoice route: the platform fronts the order's amount as an `on_account_credit` to the
business wallet and `place_wallet_order` pays from it, in one transaction. Signed out `42501`. A key
already on an order replays that order through `place_wallet_order` without crediting again. Then
`p_amount > 0` (`22023`); the basket exists (`PB404`) and is a business's (`22023`);
`fn_can_manage_basket` (`42501`); the workspace `purchase` capability (`PK403 missing_permission:
purchase`, BB2); KYB, `intervaled_monthly` invoicing and no overdue invoice (each an un-prefixed
`PK403`); owed (`fn_on_account_owed`) + `p_amount` within the currency's `on_account_limit_cents`
entry (`fn_param_minor`, Decision #337, ruling M5 (e); past it `PF402`, and a currency with no entry
and no default `PF402 limit_not_configured:`) — read under a
transaction-scoped advisory lock on `('finance.on_account', business, currency)`, so concurrent
orders on different baskets are serialised and cannot pass the limit together (N5). The
active-business check and the spend gate (BB3 / BB5) run once, inside `place_wallet_order`, on what
the order actually charges; a refusal there rolls the credit back with it. `p_amount` is caller input,
so it is passed as `place_wallet_order`'s `p_expected_minor` (refused `PC409 price_changed:` before any
debit) and the order's charge must still equal it afterwards, or the whole call is refused `PC409`
(the checkout's "price changed") and the credit with it: a surplus would otherwise stay in the wallet
as spendable, withdrawable balance, and a shortfall would come out of money already there
(audits/finance.md CO20; `supabase/probes/on_account_amount.sql`). The key is checked again
once the advisory lock is held, so a twin of the same attempt replays rather than crediting twice.
The order is then written **`invoiced`**, `payment_method_label` "On account", `charged_minor` 0 (the
business pays on its monthly invoice), and the answer says `status: invoiced`. `SECURITY DEFINER`,
`search_path = finance, org, security, public`; granted to `authenticated` (`00002510`).

### `finance.get_on_account_standing(p_business_id, p_currency)` → `jsonb | NULL` (`00001250`)

What the checkout and the Billing module read about paying on account:
`{monthly, overdue, owed_minor, limit_minor, headroom_minor}` in that currency (`headroom_minor`
floored at 0; `limit_minor` the currency's `on_account_limit_cents` entry through `fn_param_minor`,
`0` where none is set, so no headroom). `NULL` unless the caller passes
`fn_owner_visible('business', …)`. `STABLE SECURITY DEFINER`,
`search_path = finance, org, security, public`; granted to `authenticated` (`00002510`).

## 💸 Wallet movements (`00001210` §12)

The `/wallet` surface's money moves that need **no external processor**. Top-ups, withdrawals,
recurring deposits, adding a payment method and the Income Smoother all need a payment or payout
processor and are deliberately not here — the application refuses them with that reason rather than
recording money that did not move. The card top-up and card escrow lock now exist at the database
and API layer ([💳 Stripe fiat rails](#-stripe-fiat-rails-00001230-decision-125)); the wallet UI does
not call them yet, so it still refuses. Each function below is a definer because the ledger primitives it
calls (`fn_wallet_debit` / `fn_wallet_credit`) check nothing about the caller, so each authorises the
caller itself. `EXECUTE` is granted to `authenticated` only.

Transfers and distributions are **idempotent on a caller-minted attempt key** (8–120 characters,
stored in `finance.idempotency_keys` for 7 days), scoped to the caller and hashed with the request:
a repeat of the same request returns the first result with `replayed: true`; the same key sent with a
different request is refused (`22023`).

### `finance.transfer_funds(p_from_wallet, p_to_wallet, p_amount, p_note, p_idempotency_key)` → jsonb

Moves money between two of the caller's **own** wallets — their personal wallet and the vaults they
belong to — so a transfer can never be a payment to somebody else. Both rows are locked in id order
(two crossing transfers cannot deadlock). Money leaves a personal wallet only for its owner and a vault
only for a member holding `withdraw`; it lands only in the caller's own personal wallet or a vault they
are a member of (`fn_owner_visible`), and paying into a team, business or enterprise vault needs its
`add_funds` (`PK403 missing_permission: add_funds`, audits/finance.md V4). Same currency only (`PX409` — a
transfer is not a conversion). A business source passes `fn_assert_business_spend(…, 'transfers',
to_wallet)` — a published business (`55000`, BB5), KYB (`PK403`), the mover's envelope and the
approval threshold (`PA403`); an enterprise source passes the same gate's KYB (`PK403`, K4); a team or
enterprise vault source clears the member's spending limit (`PA403`); the source must hold the amount
(`PF402`). Money landing in a
business or team wallet is a contribution, refused when its owner is **archived** (`55000
business_not_active`, `org.fn_assert_business_not_archived`, Decision #248 (k); `55000
team_not_active`, `org.fn_assert_team_not_archived`, IW-M5), checked after the landing check and
before `add_funds`, which an archive narrows to `view`; a draft's still lands. The ledger lines are `transfer_out` / `transfer_in`, each
pointing at the OTHER wallet (`ref_table = 'wallets'`), and a vault on either side gets a
`finance.ledger_audit` row carrying the note. Returns `{ amount_minor, currency, from_wallet,
to_wallet, replayed }`.

### `finance.distribute_vault(p_wallet, p_amount, p_idempotency_key)` → jsonb

Pays part of a **team** vault out to its active members by their agreed stakes
(`finance.contribution_agreements.percent_bp`) — a held stake is paid like any other (`held` only
protects it from the split rebalancer). Each share is floored to the minor unit; whatever does not
divide, and any stake the agreement leaves unallocated, stays in the vault, which is debited by exactly
what was paid. Needs `distribute`; the vault must hold the amount (`PF402`); a team with no agreed
split is refused (`PD422`). A member with no wallet in the vault's currency gets one first (the credit
primitive refuses a missing wallet, `PW404`). Every line carries `reason = 'team_distribution'`
and the distribution's id; the audit row records the requested amount and each share. Returns
`{ distribution_id, distributed_minor, requested_minor, currency, shares[], replayed }`.

### `finance.decide_spend_approval(p_approval, p_decision)` → jsonb

Approves or rejects a pending over-cap `finance.spend_approvals` request. The decider needs
**`approve_spend`** on the account (the workspace capability of the same name, projected onto the
vault; `manage_members` still implies it — changed 2026-09-28 from `manage_members`, which is the
owner-level grant that also carries `withdraw`, so making someone an approver that way would have
let them empty the pool) and may not be the requester — approving one's own over-cap spend would make
the cap decorative (`42501`). A request already decided is `PC409` — "already been spent" for a
consumed one, "has expired" for an expired one, "was withdrawn" for one its requester took back
(`finance.withdraw_spend_approval`, Decision #246), so none can be re-decided; one past its
`expires_at` is marked `expired` instead of decided (expiry is applied lazily, at the next decision
attempt — no sweep marks it). Approving moves no money: the charge for the request's ref spends it
through `finance.fn_redeem_spend_approval`. The one exception acted on at once is an approved
`tickets` request, which retries the business's auto-fund queue (`finance.fn_auto_fund_drain`), whose
hold redeems it. A decision notifies the requester through `comms.fn_notify` (`spend.approved` /
`spend.rejected` — both now registered in the catalog, `00005010`). Returns `{ id, status }`.

| SQLSTATE | Meaning                                                  |
| :------- | :------------------------------------------------------- |
| `42501`  | not signed in, or not allowed on that wallet / request   |
| `22023`  | bad amount, wallet pair, decision or attempt key         |
| `PB404`  | the wallet or request no longer exists                   |
| `PX409`  | the two wallets hold different currencies               |
| `PK403`  | the paying business is not KYB-verified (`kyb_required:`) |
| `55000`  | `business_not_active:` — money into an archived business (`fn_assert_business_not_archived`), or out of a draft or archived one (the spend gate) |
| `PA403`  | over the member's spending limit (`over_limit:` on a business), or (business) at or above the approval threshold with no approval (`needs_approval:`) |
| `PF402`  | the wallet doesn't hold enough                           |
| `PD422`  | the team has no agreed split                             |
| `PC409`  | the spend request was already decided, spent, expired or withdrawn |

> **Flagged, not decided.** A distribution follows the stakes as agreed, with no platform fee and no
> vault retention taken at distribution time — the documented commission → vault cut → stakes model
> (finance-model §5) applies when income ARRIVES. Since 2026-09-28 the release DOES apply it:
> `fn_split_team_payout` runs `fn_team_split_plan` (vault cut, finder's fee, stakes, dust to the
> vault), and `preview_team_split` shows the same plan. What remains open is only whether a later
> manual `distribute_vault` should re-apply a vault cut to money that already paid one on arrival.

### `finance.fn_redeem_spend_approval(p_wallet, p_actor, p_amount, p_ref_table, p_ref_id, p_consume = true)` → boolean

The only way an approval lets money move (BUSINESSES_AUDIT BF20 / §4.3). Called by the spend gate
`finance.fn_assert_business_spend` on its over-cap and threshold paths, inside the transaction that
moves the money, and by `finance.fn_auto_fund_drain` as a check (`p_consume = false`). It picks the
smallest `approved`, unexpired, unconsumed request for this wallet and this exact
`(ref_table, ref_id)` whose `amount_cents` covers `p_amount` (same currency as the wallet), filed by
`p_actor` — or by anyone for a `tickets` ref, which automatic holds fund as the project owner — locks
it `FOR UPDATE` and stamps `consumed_at` + `consumed_ref_table`/`consumed_ref_id`; returns `true`.
`p_consume = false` only checks (a card payment's pre-check; the settle re-runs the gate and spends).
Otherwise raises `PA403` `needs_approval: …` with `DETAIL` = jsonb `{wallet_id, ref_table, ref_id,
amount_minor, threshold_minor}`, so the app can offer "Request approval" bound to exactly that ref.
Definer, `search_path = ''`; revoked from `PUBLIC`, `anon` and `authenticated` (`00002510`). Probe:
`supabase/probes/spend_approval_redemption.sql`.

### `finance.fn_auto_fund_drain(p_wallet_id)` → integer (`00001250`)

Retries a business wallet's From-wallet queue oldest first while the wallet covers the next ticket,
holding each as its project owner. A ticket at/above `finance.fn_business_threshold` is checked
against the redeemer (`p_consume = false`); a hold refused `PF402` whose `DETAIL.reason` is
`spending_limit` or `needs_approval` also asks. Asking files one `tickets` request as the project
owner (a stale `pending` one past its expiry is closed first) and notifies every other
`approve_spend` holder; the ticket stays queued. The threshold binds the owner too — the former
"owner holds `approve_spend`" shortcut and the reuse of any approved row for the ticket are gone: the
hold's spend gate redeems the approval exactly once. Never raises.

Run by `finance.fn_wallet_watch` (`trg_transactions_wallet_watch`) on every credit to a business
wallet except an `on_account_credit`, an `fx_conversion`, and a card `topup` whose payment is for a
purchase (`purpose = 'escrow_lock'`, or a `checkout` attached). `finance.settle_card_payment` runs it
for that top-up itself, after the lock or the order, so the purchase is served first and the queue
gets what it left: all of it when the purchase was refused (Decision #437; probe
`autofund_bound_topup.sql`).

---

## 🏢 Workspace money governance (`00001210` §13)

The write side of the `/teams` and `/businesses` Money modules (root `CLAUDE.md` §8 Decision #61).
Authority is the WORKSPACE capability `manage_finances` (`org.fn_member_can`) — the same answer the
console renders from — and the vault projection the money functions enforce is re-synced after every
change. Every door here is `SECURITY DEFINER` and granted to `authenticated` only (`00002510`):
`save_team_split`, `save_split_rule`, `preview_team_split`, `save_spend_policy`,
`preview_spend_envelope`, `request_spend_approval`, `withdraw_spend_approval`, and
`get_billing_settings` (`00001250`, `search_path = finance, org, security, public`). The two readers
`fn_business_envelopes` and `fn_spend_ref` are internal definers, revoked from `PUBLIC`, `anon` and
`authenticated`. All pin `search_path = ''` except `get_billing_settings`. The doors raise
`22023 '<field>: <reason>'` for a bad input (the workspace refusal convention,
[`../org/Functions.md`](../org/Functions.md#-the-workspace-console-00001020)).

### `finance.save_team_split(p_team_id, p_stakes)` → `{team_id, total_bp}`

Replaces a team's split WHOLE. `p_stakes` is `[{member_id, share_bp, held}]` over ACTIVE members
(member ids, not user ids), each share a whole number of bp in 0–10000, no member twice, and the set
must total exactly 10000 (`stakes: the split must total 100% (it is over/under by N%)`). The whole set
is validated before anything is written; then every agreement row of the team goes to 0 and the listed
members are written to their share — an active member left out is 0, a departed member zeroed,
nothing deleted. Needs `manage_finances`. Audits `team.split_changed`.

### `finance.save_split_rule(p_team_id, p_rule_type, p_vault_bp, p_finder_user_id DEFAULT NULL, p_finder_bp DEFAULT NULL)` → uuid

The team's split **template** (Decision #228 (F)), the `finance.split_rules` row that
`fn_team_split_plan` applies before the stakes. It is the table's only writer. `SECURITY DEFINER`,
`search_path = ''`, granted to `authenticated`. It refuses, in this order:

- `42501 auth:` when signed out. `P0002 workspace: not found` for an unknown team.
- `42501 rule:` without `manage_finances`. `55000 workspace:` when the team is archived.
- `22023 rule_type:` when no template is named.
- `PK402 entitlement:` when the team's plan lacks the template's flag. The flag is
  `fn_has_entitlement('team', team, 'split_template_' || rule_type)`; HINT names the missing key, and
  it maps to 402 in the app. Team Free unlocks co_op only, Pro Team all three (Decision #226 (d)).
- `22023 vault_bp:` outside 0–10000. benevolent_dictator ignores `p_vault_bp` and stores 10000,
  the figure the plan reports for it.
- finders_fee only: `22023 finder_user_id:` unless the finder is an **active** member;
  `22023 finder_bp:` for a cut below 1 bp, or when `finder_bp + vault_bp` exceeds 10000.
- co_op and benevolent_dictator only: `22023 finder_user_id:` / `finder_bp:` when a finder field is
  set.

Under `pg_advisory_xact_lock(hashtext('split:' || team))` it retires the active row
(`active = false`, kept — never deleted) and inserts the new row active, so
`uq_split_rules_team_active` holds one. It audits `team.split_rule_changed` (metadata: `rule_id`,
`previous_rule_id`, the cuts) and returns the new rule's id. `POST /api/workspace/payout` calls it
before `save_team_split` when the request carries a `rule`. Probe: `supabase/probes/save_split_rule.sql`.

### `finance.preview_team_split(p_team_id, p_gross_minor = NULL, p_currency = NULL)` → jsonb

What a team's release will pay, by `fn_team_split_plan` — the plan the release itself runs. Either
answer carries the split rule (vault and finder cuts, the finder) and every stake, which Decision
#233 (b) answers only to a `manage_finances` holder: a caller who is not an active member is refused
`42501 workspace:`, a member without `manage_finances` `42501 payout:`. The detail's payout block,
its other caller, is built for `manage_finances` holders alone. Returns
`{escrow_id, gross_minor, currency, fee_minor, fee_bp, finder_bp, plan}`; `finder_bp` is the active
`finders_fee` rule's cut (`NULL` under any other rule), carried so every cut can be labelled with its
rate.

- **No amount** (the console detail's `payout.preview`): the honest gross is the team's **oldest
  escrow still held** (principal + deadline bonus); the fee is the commission its release would charge
  now: that client's terms (`fn_fee_terms`, so a negotiated rate shows) from what they have released to
  the team so far (`fn_fee_position`), on the principal, truncated (Decisions #187, #764). A team with nothing
  held has no projection — `gross_minor`, `currency`, `fee_minor` and `fee_bp` are `NULL` (never an
  invented figure) and the plan is the zero plan.
- **`p_gross_minor`** (1 … 10^12 minor units, `22023 gross_minor:` otherwise — the Payouts module's
  Preview, `GET /api/workspace/payout/preview`, Teams C4): a release of THAT size in `p_currency` (the
  team's fullest wallet's currency when `NULL`; anything but three letters is `22023 currency:`), at
  the published brackets from the start, as a new client's first release pays, then the team's stored
  rule and stakes. `escrow_id` is `NULL`; `currency` is the one it priced in. Fee + finder + vault cut
  + Σ members + dust = the gross, exactly. Probe: `supabase/probes/payout_preview_amount.sql`.
- **`fee_bp`** in either answer is the one rate charged, `NULL` when the amount spans two brackets or
  pays the minimum.

### `finance.save_spend_policy(p_business_id, p_patch)` → `{business_id, currency}`

A business's spend policy as a PATCH (a key present is a change, so absent ≠ null). Needs
`manage_finances`. Keys:

| Key                        | Effect                                                                                                                                                               |
| :------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `currency`                 | Which of the business's wallets the threshold and limits apply to (default: its `default_currency`). The wallet is created if missing (`fn_ensure_wallet`).         |
| `approval_threshold_minor` | `finance.wallets.approval_threshold_cents`. `NULL` disables it; `0` is refused ("every spend needs a second approver" is a per-transaction ceiling of 0 instead). |
| `approver_ids`             | The member ids who hold `approve_spend` — everyone else does not.                                                                                                     |
| `contributor_ids`          | The member ids who hold `contribute_funds` — everyone else does not.                                                                                                  |
| `limits`                   | `[{member_id, can_spend?, limit_minor?, per_transaction_minor?, period?}]` — each entry is itself a patch (a key present is a change, so an editor sends only what moved; restating a stored ceiling is a ceiling being SET). `can_spend` moves the `spend_funds` override; the limits and `period` upsert `finance.spending_limits`. |

Every per-member change obeys the member drawer's rules: never the caller's own row, never the
owner's (both are fixed points, not members of the lists), only someone the caller **outranks**, and
never a capability the caller does not hold. Capability moves go through
`org.fn_set_member_capability`, so "can spend" has one representation. Re-projects the whole vault;
audits `business.spend_policy_changed`.

**`period`** (BU2, Decision #246) is `weekly` · `monthly` · `total` (`22023 limits: a period is weekly,
monthly or total`). Changing it **carries over** what the current window counted — never a reset of
what has been spent — unless that window has already lapsed (then nothing carries), and restarts the
window at the new period's next boundary (`date_trunc('week'|'month', now())` + one period; `NULL` for
`total`), the boundary `fn_check_spending_limit` itself uses. A new row takes the period given (default
`monthly`). Probe: `supabase/probes/spend_governance_screen.sql` (BU2 — per-key limits patch, period
carry-over).

**Business Pro** (`pooled_wallet_full`, `PK402`) is asserted only for what SETS a ceiling: a non-null
`approval_threshold_minor`, `limit_minor` or `per_transaction_minor`, or a period change on a row that
keeps a non-null cap. `can_spend`, a cleared ceiling and a period on a member with no cap never are.

### `finance.preview_spend_envelope(p_business_id, p_patch)` → `{currency, limits}`

Read-only (`STABLE`): the envelopes a `save_spend_policy` patch WOULD produce, so the Spend editor
never renders a draft ceiling against the stored figures it is about to replace (BUSINESSES_AUDIT
BD2). Same authority (`manage_finances`, else `42501 policy:`) and the same limit validation (`22023
limits:` — an inactive member, a negative limit, a period other than weekly · monthly · total); the
rank rules stay the save's to refuse. The
wallet is looked up, never created — a currency with no wallet yet has spent nothing. `limits` is
`fn_business_envelopes` with the patch applied. Backs `POST /api/workspace/spend/preview`. Probe:
`supabase/probes/spend_governance_screen.sql` (BU2).

### `finance.fn_business_envelopes(p_business, p_wallet, p_patch DEFAULT NULL)` → `jsonb` (internal)

Every active member's envelope on one business wallet, highest rank first: `member_id`, `user_id`,
`can_spend` (effective `spend_funds`), `limit_minor`, `per_transaction_minor`, `period`, `spent_minor`
— what `fn_check_spending_limit` would count now (0 once a weekly / monthly period rolled) —
`remaining_minor` (cap − spent, never below 0; `NULL` without a cap) and `used_fraction` (0–1, 4 dp; 0
without a cap). Narrowed to the caller's own unless `fn_reads_wallet_envelopes(p_wallet)` (with no
wallet yet: `manage_finances` or `approve_spend`). A patch's `limits` entries replace the keys they
carry — `period` included, priced against the current window's spend, which a period change carries
over (Decision #246). The ONE envelope reader behind `org.get_workspace_detail` and `preview_spend_envelope`, so the
console and the draft cannot disagree. Not executable by clients.

### `finance.get_billing_settings(p_business_id)` → `jsonb | NULL` (`00001250`)

The Billing module's settings for whoever may see the business's finances (`fn_owner_visible`; `NULL`
for anyone else): `currency`, `invoicing_mode`, `billing_day`, `kyb_verified`, `auto_fund_mode`,
`low_balance_floor_cents`, `can_manage` (vault `manage_billing`), `can_pay` — `manage_billing`, KYB
verified and an `active` business, the same conditions as `org.get_workspace_detail`'s
`viewer_can.pay_invoice` (BUSINESSES_AUDIT BD15) — and `plan_allows_monthly`: whether monthly
invoicing is open to the business under the Business Pro gate, by `fn_assert_business_entitlement`'s
own rule (`NOT fn_business_plan_gates_enforced() OR fn_business_gate_flag(business,
'intervaled_invoicing')`, Decision #230 (e)); the `x-pj-dev-plan-gates` header can only make it
stricter. The Billing module reads it to say "That's part of Business Pro" before a Save that
`set_invoicing_terms` would refuse with `PK402` (BU3, Decision #247). `finance.pay_invoice` checks
the same three, in this order — `manage_billing` (`42501`), an `active` business (`55000
business_not_active`) and KYB (`PK403 kyb_required:`, DETAIL `{invoice_id, business_id}`) — then that
something is due (`PC409`) and that the wallet in the invoice's currency covers it (`PF402`). Settling
an invoice is not a spend: no envelope or approval threshold is read (Decision #240 leaves invoices
out of the gate). Decision #247 (h); probe `supabase/probes/business_billing_screen.sql`.

### `finance.request_spend_approval(p_wallet, p_amount, p_reason, p_ref_table, p_ref_id)` → `{id, status}`

Asks for approval of a spend the caller's envelope does not cover. The wallet must be a **business**
wallet (`P0002` otherwise — a team never holds `approve_spend` for anyone to decide with, BF44); the
caller needs the `spend` vault capability; the business must be `active` (`55000
business_not_active`, `org.fn_assert_business_active` — a draft or archived one spends nothing, so
nothing is filed for it; Decision #299 (5), probe `supabase/probes/business_spend_request_active.sql`);
`p_amount > 0`; a reason of 1–400 characters. The ref is
**required** (`22023 refTable:`): `p_ref_table` ∈ `baskets` · `tickets` · `project_stages` ·
`revisions` · `invoices` · `transfers`, and `p_ref_id` must name a row this business pays for — its
own basket; a ticket, stage or revision round on a project it is the client of; an invoice issued to
it; or, for `transfers`, another wallet (`22023 refId:`). One open request per `(wallet, ref)`: a
`pending` one past its expiry is marked `expired` first, and a live one refuses a second (`PC409
refId:`, backed by `uq_spend_approvals_pending_ref`). The request must **genuinely need approval** —
the SQL twin of `@projective/types/workspace` `evaluateSpend`: over the per-transaction ceiling, over
the remaining cap (a lapsed period counts as nothing spent), or at/above
`finance.fn_business_threshold` — else `22023` ("within your limits and needs no approval"). The
`expires_at` bounds the whole request, deciding and spending included. The currency is the wallet's and `expires_at = now() + 7 days` — both the server's, never
the caller's. Every other member holding `approve_spend` (or `manage_members`) on the wallet is
notified with `spend_approval.requested`.

It is the ONLY way a request is filed: the client INSERT policy (`"Request a spend approval"`,
`00002013`) and the `INSERT` table grant to `authenticated` (`00002520`) were removed with it, so a
direct PostgREST insert is refused and cannot skip the needs-approval check or choose its own
`currency` and `expires_at`. Probe: `supabase/probes/checkout_approval_reads.sql` (BP2 — the
checkout's threshold, envelope and own-request reads against this door).

### `finance.withdraw_spend_approval(p_approval)` → `{id, status}`

The requester takes back their own **pending** request (BU2, Decision #246 — closes #243 flag (k)).
`VOLATILE SECURITY DEFINER`, `search_path = ''`; the row is locked `FOR UPDATE`. It becomes
`withdrawn`: terminal, `decided_at` stamped as the moment it left `pending`, `approver_user_id` left
`NULL` (CHECK `spend_approvals_withdrawn_check`) — so it is never decided (`decide_spend_approval`
refuses `PC409`) or redeemed (`fn_redeem_spend_approval` takes only `approved`), and its ref holds no
open request any more: the checkout offers Request approval again (`live-buyer.latestRequest` — a
withdrawn NEWEST request leaves no history to show, so an older declined or expired request is not read
back as the answer; an approval that still covers the charge is still spent first).
A request already past its expiry is marked `expired` instead, as a decision would, and answers
`{status: 'expired'}`. Audited as `business.spend_request_withdrawn` (`{wallet_id, ref_table, ref_id,
amount_minor}`). Moves no money; the approvers' earlier `spend_approval.requested` notifications are
not retracted (Decision #246 flag). Granted to `authenticated` only. Backs `POST
/api/workspace/spend-withdraw`. Probe: `supabase/probes/spend_governance_screen.sql` (BU2).

| SQLSTATE | Meaning                                                              |
| :------- | :------------------------------------------------------------------- |
| `42501`  | not signed in (`auth:`), or not the member who filed it (`request:`) |
| `PB404`  | no such request (`request: not found`)                               |
| `PC409`  | already withdrawn, or already decided / expired                      |

### `finance.fn_expire_spend_approvals(p_limit DEFAULT 5000)` → integer (scheduler)

The expiry sweep (audits/finance.md A16): every `pending` request past `expires_at` becomes `expired`, in
batches of `p_limit` under `FOR UPDATE SKIP LOCKED`, so a request an approver is deciding right now is
left for the next run. A lapse names no approver and stamps no `decided_at`, exactly as the doors that
meet an expired request write it. Moves no money and notifies nobody. Returns the count. Registered by
name as the hourly job `finance-expire-spend-approvals` (`00005060`, one signature, so
`to_regproc` finds it). Service role and scheduler only. Probe: `supabase/probes/finance_doors.sql` §3.

### `finance.fn_spend_ref(p_ref_table, p_ref_id)` → `jsonb` (internal)

What a spend request is for, read for `org.get_workspace_detail`'s request rows (BU2, Decision #246):
`baskets` → `title` (the basket's name), `item` (its first live line), `items`; `tickets` → `title`,
`project_title`, `project_slug`, `ticket_slug`; `project_stages` → `title` (the stage), `project_title`,
`project_slug`, `stage_slug`; `revisions` → `title` (the round's ticket), `stage_title`, `project_title`,
`project_slug`, `stage_slug`, `ticket_slug`; `invoices` → `invoice_type`, `period_start`, `due_at`,
`stage_title`; `transfers` → the destination wallet's `owner_type`. Every answer carries `opens`:
whether the CALLER may open that thing — a project by `projects.can_review_project` or
`projects.has_project_access` (the projects SELECT policies), a basket by `fn_owner_visible`, an
invoice by `manage_billing` — so the Spend module links only what lands. `{}` when the row is gone.
`STABLE SECURITY DEFINER`, revoked from every client role: it reads any business's rows, so only the
detail read calls it, for requests its caller may already read.

---

## 📒 The wallet ledger read (`00001210` §14, Decision #152)

The `/wallet/transactions` ledger, the `/wallet/analytics` cash flow and every figure the wallet folds
from its ledger (lifetime earned or spent, a month's spend and statement facts, the first earning,
what each project moved, the CSV export) read through these five functions instead of pulling the most
recent 1,000 lines into the web server and paging or summing them there (audit D-03, O·WP11: no
`LEDGER_WINDOW` remains). All five are **`SECURITY INVOKER`**, `STABLE`, `SET search_path = ''`:
they answer under the caller's own RLS (`finance.transactions` → `fn_can_view_wallet`), so a wallet
id the caller cannot see contributes nothing rather than an error, and every joined read answers under
the joined table's own policy. Granted to `authenticated`, revoked from `PUBLIC` and `anon`
(`00002510`). Zod SSOT: `TransactionListParamsSchema` (`kinds`, `category`, `fundState`,
`project`, `range`, `encodeLedgerCursor`/`decodeLedgerCursor`), `LEDGER_KIND_REASONS`,
`LEDGER_REASONS` / `SIMULATED_LEDGER_REASONS`, `ActivityViewSchema` (`grain`, `timezone`) in
`packages/types/finance/wallet.ts`; the readers are `wallet-ledger.ts` (`listLedger`,
`readFlowBuckets`, `readFirstMovement`, `readLedgerTotals`, `readProjectFlow`).

### `finance.list_ledger(p_wallet_ids, p_limit = 41, p_after_at, p_after_id, p_direction, p_reasons, p_from, p_to, p_search, p_search_reasons, p_search_wallets, p_fund_state, p_credit_reasons, p_debit_reasons, p_project)` → `SETOF finance.transactions`

One **keyset** page, newest first: every matching line strictly older than `(p_after_at, p_after_id)` —
the last line of the previous page — in `(created_at DESC, id DESC)` order, served by
`idx_transactions_wallet_created (wallet_id, created_at DESC, id DESC)` (`00004005`). A line written
while the reader scrolls cannot move a page boundary, so nothing repeats or goes missing (an offset
would). The application asks for one row more than it shows to learn whether another page exists, and
carries the position as an opaque cursor `k:<base64url("<created_at ISO>|<id>")>`; anything else
(including a pre-#152 `o:<offset>`) is read as the first page. `p_limit` is clamped to 1–201. Every
filter is applied **before the LIMIT**, so a filtered page is full while more matching lines exist
(audit D-20, O·WP11: the fund-state, category and project filters used to run in the web server on the
page already read, which returned short pages). The CSV export pages this function to the last line.

| Filter (all optional, ANDed) | Effect |
| :--------------------------- | :----- |
| `p_direction`                | `credit` · `debit`. |
| `p_reasons`                  | The `reason` codes of the selected line families (`LEDGER_KIND_REASONS` — the application maps families → codes). |
| `p_credit_reasons`           | A line category's codes for credits (`categoryReasons` reads each code with `reasonMeta` over `LEDGER_REASONS`, the whole CHECK list). When it or `p_debit_reasons` is given, a credit passes only if this list names its reason; `NULL` then admits no credit. |
| `p_debit_reasons`            | The same for debits — a category is per direction because some codes read differently (`team_distribution` is an earning in, a transfer out). |
| `p_fund_state`               | One `finance.fund_state` (`locked` · `pending` · `available` · `on_hold`), matched on the line's own `fund_state`. |
| `p_project`                  | A project slug: escrow lines whose escrow's stage belongs to it, read under the escrow's, stage's and project's own policies (as the page's project facts are read). |
| `p_from` / `p_to`            | Half-open `[from, to)`. The application resolves the ruler's window on the viewer's calendar (`rangeStart`). |
| `p_search`                   | Case-insensitive literal substring (`%`, `_` and `\` escaped) over: the project title or stage name an escrow line paid for; either party of that escrow (a person's name or handle **other than the caller**, a team the caller may see, a business's public face via `finance.get_purchase_owner`); an order's reference; an order line's title (buyer-readable only). |
| `p_search_reasons`           | Reason codes whose LABELS match the words — copy the database cannot see ("release" → the release codes). |
| `p_search_wallets`           | The caller's own wallets whose owner name matches (a transfer to "Atlas Labs"). |

### `finance.ledger_flow(p_wallet_ids, p_from, p_to, p_tz = 'UTC', p_grain = 'day')` → `TABLE (bucket date, currency text, direction text, reason text, total_cents bigint, line_count integer)`

The ledger summed per **calendar bucket in the viewer's time zone** —
`date_trunc(p_grain, created_at AT TIME ZONE p_tz)::date` — grouped by origin currency (the
application converts each currency's bucket sum ONCE, the `sumOf` rounding rule), direction and reason
(folded into line families and the coarse categories by the application). `p_grain` is `day` · `week`
(ISO, Monday) · `month`; anything else is `day`. `p_tz` must be an IANA zone (the application validates
it with `Intl` and falls back to the profile zone, then UTC); an unknown zone is an error, never a
silent UTC. Summed over the whole window, so a 5-year or all-time window is no longer read through the
most recent 1,000 lines (closes Decision #123 flag (g)).

### `finance.ledger_first_at(p_wallet_ids)` → `timestamptz`

The oldest movement the caller may read across the wallets — where an "all time" window starts.
`NULL` when there is none.

### `finance.ledger_totals(p_wallet_ids, p_from = NULL, p_to = NULL)` → `TABLE (currency text, direction text, reason text, total_cents bigint, line_count integer, first_at timestamptz)`

The ledger summed over a half-open window `[p_from, p_to)` (either end open when `NULL`) per origin
currency, direction and reason, with the line count and the earliest line's instant (O·WP11, audit
D-03; Decision #341 ruling E1 Q13 named the figures). The application reads each reason's category
(`reasonMeta`) and converts each currency's sum once (`sumOf`):

| Figure | Window | Lines |
| :----- | :----- | :---- |
| Overview `lifetime` / `balances.lifetimeCents` | all time | a seller's `earning` credits; a buyer's `spend` and `escrow` debits (`lifetimeOf`) |
| Income Smoother history gate | all time | the earliest `first_at` of the smoother currency's `earning` credits (`smootherState`) |
| Personal `spentThisMonth` | from the 1st, UTC (`monthStartUTC`) | `spend` and `escrow` debits (`spentThisMonthOf`, FCA N33) |
| Invoices `current` (the accruing statement) | from the 1st, UTC | credits in; `fee` debits as fees; every other debit out (`accruingTotals`, `fn_generate_statement`'s terms) |

### `finance.ledger_project_flow(p_wallet_ids, p_first_day, p_tz = 'UTC')` → `TABLE (project_slug text, project_title text, currency text, reason text, total_cents bigint)`

What each project moved through the wallets from local midnight of `p_first_day` in `p_tz` (from the
first line when `NULL`): every escrow line (`ref_table = 'escrows'`), credits and debits alike,
attributed through its escrow's stage to its project and summed per project, origin currency and
reason (O·WP11, audit D-03). The joins answer under the escrow's, stage's and project's own policies,
so a line the caller may not attribute is left out, as the ledger page's project facts leave it. The
Activity read narrows the rows by `flowFilterAdmits` and folds them per slug (`movedByProject`):
`byProject` and `topProjects[].moved`. `p_tz` is an IANA zone, as `ledger_flow` takes it.

### `finance.ledger_income_sources(p_wallet_ids, p_first_day, p_tz = 'UTC')` → `TABLE (source text, currency text, total_cents bigint, line_count integer)`

Where the wallets' EARNED money came from, from local midnight of `p_first_day` in `p_tz` to now, per
source and origin currency (Decision #680, the Home Analytics tab's revenue mix). `STABLE` ·
`SECURITY DEFINER` · `search_path = ''` · granted to `authenticated` only.

- **Earned:** a credit under a reason `finance.fn_is_income_reason` names, the `fn_seller_tax_report`
  family. So it is money that has cleared its pending window, net of the fee or commission withheld
  before it was credited.
- **Classing:** each line is classed by what its record says it was paid for, never apportioned.

  | `source`           | The line                                                                                               |
  | :----------------- | :----------------------------------------------------------------------------------------------------- |
  | `digital_products` | `product_sale` · `product_royalty`                                                                     |
  | `services`         | an escrow release whose project was bought from a listing (`projects.source_blueprint_id` is set)      |
  | `staged_projects`  | an escrow release whose project was not                                                                |
  | `other`            | a release on a host's paid-call rail (`session_kind = 'consultation'`), or one whose escrow, stage or project cannot be found |

- **Who may read:** a wallet the caller may not view (`finance.fn_can_view_wallet`, the ledger's own
  SELECT policy) contributes nothing, and a wallet named twice is counted once. It is a definer
  because a wallet's viewer may not read every project its income came from (a team member's split).
  Only the class and the sum leave it.
- **Conversion:** the application converts each source's per-currency sums ONCE into the viewer's
  currency (`WalletBackendService.incomeSources`, `wallet-income.ts`), as `ledger_flow`'s buckets
  are.
- **Probe:** `supabase/probes/home_analytics.sql`.

---

## 💳 Stripe fiat rails (`00001230`, Decision #125)

Money entering the platform from a card, the Connect payout account a person or team is paid out
through, and Stripe Identity. The card is charged on the **platform** account (Separate Charges &
Transfers); the settled amount becomes an ordinary `topup` credit, and an escrow lock then holds the
stage's escrow FROM that wallet through `projects.fund_stage` — so there is one escrow engine, not a
card-specific second one. Every function is `SECURITY DEFINER` with `search_path = ''`.

**Two doors, told apart by who may call them.** A **user door** is `EXECUTE` to `authenticated` only
and authorises the caller through `auth.uid()`; it can open, bind or abandon an attempt but can never
say that money arrived. A **processor door** is `EXECUTE` to `service_role` only and is reached
solely from the signed webhook (`/api/finance/webhooks/stripe`, after `constructEventAsync` has
verified the signature) — so a client can neither credit a wallet nor verify its own identity. The
three internal helpers are executable by no role at all (`00002510`).

**Every processor door is idempotent on the Stripe event id.** It first claims `stripe:<evt_id>` in
`finance.idempotency_keys` (`fn_claim_stripe_event`) in the same transaction as its effect, so a
redelivered event returns the first outcome (`fn_stripe_event_replay`) and moves nothing. Each returns
`{ outcome, detail?, … }` with `outcome` ∈ `applied` · `replayed` · `unmatched` · `ignored`; an
`unmatched` event (no row bound to it, or amounts that disagree) is recorded for reconciliation and
never guessed at — except a card SETTLEMENT, which is acknowledged only with its ledger row
(Decision #200): an unmatched `payment_intent.succeeded` releases its claim
(`fn_release_stripe_event`) so Stripe's retry is processed, and the webhook answers 5xx. The two
settlements acknowledged WITHOUT a ledger row are a deterministic mismatch (amount / currency that can
never match the payment, `reconciliation = 'settlement_mismatch'`) and a card captured for a business
that is now archived (`reconciliation = 'business_archived'`, Decision #248 (k)): each is completed,
the webhook answers 2xx, and a human reconciles it from `finance.v_ops_unledgered_payments` (see
`settle_card_payment` below).

### Event bookkeeping (internal)

| Function                                          | Returns | What it does                                                                                                           |
| :------------------------------------------------ | :------ | :--------------------------------------------------------------------------------------------------------------------- |
| `finance.fn_claim_stripe_event(event_id, type)`   | boolean | Inserts `stripe:<event_id>` (scope `stripe.webhook`, expiring in 30 days); `false` when the event was already claimed. |
| `finance.fn_complete_stripe_event(event_id, out)` | jsonb   | Stores the outcome on the claimed key and returns it.                                                                  |
| `finance.fn_stripe_event_replay(event_id)`        | jsonb   | The stored outcome with `outcome = 'replayed'`. `LANGUAGE sql`.                                                        |
| `finance.fn_release_stripe_event(event_id)`       | void    | Deletes the `stripe:<event_id>` claim (scope `stripe.webhook`) so the next delivery is processed, not replayed (Decision #200). |

### Card payments — user doors

#### `finance.begin_card_payment(p_purpose, p_wallet_id, p_project_id, p_stage_id, p_expected_amount, p_currency, p_idempotency_key, p_ticket_id DEFAULT NULL, p_revision_id DEFAULT NULL, p_fx_quote_id DEFAULT NULL, p_legal jsonb DEFAULT NULL)` → jsonb

> **The Escrow Terms (Decision #534, LG3).** Once every `escrow_lock` gate below has passed, and
> before the attempt is recorded, the door asks `org.fn_require_legal_acceptance('escrow-terms',
> p_legal)`: a payer who has not accepted the version in effect is refused `PN409`
> `legal_acceptance_required` with nothing recorded, and the dialog's retry carries the version. A
> replay of a recorded attempt and a `wallet_topup` ask nothing; settlement never asks.

> **With `p_fx_quote_id` (Decision #435)** an escrow lock is charged the quote's `from_minor` in its
> `from_currency` into the payer's wallet in that currency, and `attach_checkout_order` accepts a
> checkout's `fx_quote_id`; `settle_card_payment` executes either quote. See
> [Paying in one's own currency](#-paying-in-ones-own-currency-decision-435).

**Age gate:** a caller under 18 is refused `PM403` for either purpose (`org.fn_assert_adult`, Decision #190).

Opens (or replays) one `finance.inbound_payments` row and registers the attempt key
(`card_payment:<uid>`, 7 days, hashed with the request — the same key with a different request is
`22023`, a key still in flight for another request is `PX409`). A repeat of the same request returns
the existing row with `replayed: true` — except that a replay a card could still pay (the row is
`requires_payment` or `failed`, either purpose) into the wallet of a business archived since it began
is refused `55000 business_not_active:` as a new attempt is (Decision #248 (k)), and into a team's
`55000 team_not_active:` (IW-M5), so a replay charges nobody for money its owner cannot take in.

**Smallest card charge (Decision #764).** A card is charged at least `min_card_payment_minor` (£20;
`finance.fn_min_card_payment_minor(currency)`). A lock for less is charged that minimum, and what the
purchase does not need is recorded as `topup_remainder_cents` and stays in the payer's wallet.

- **`wallet_topup`** — the caller's own wallet or a vault they may `add_funds` to; the currency must be
  the wallet's; the amount is the caller's, and one below the smallest card charge is `22023
  amountMinor:` (`finance.fn_assert_min_card_payment`). A business wallet whose business is **archived** is
  refused `55000 business_not_active: this business is archived — restore it first`
  (`org.fn_assert_business_not_archived`, Decision #248 (k)), and an archived team's `55000
  team_not_active: this team is archived — restore it first` (`org.fn_assert_team_not_archived`,
  IW-M5), both before the `add_funds` check, which an archive narrows to `view`; a draft's is not
  (#236 (f)). A team's card captured after it was archived is still credited at settlement (the
  business's reconciliation below has no team arm yet). A card checkout's top-up of a business wallet is this branch too.
- **`escrow_lock`** — the caller must pass `projects.fn_can_fund_project`, the funder predicate
  `fund_stage` asks (`PK403 not_funder`, BB2; it replaced a `has_project_access` + payer check); the
  amount is **never the caller's**: it is `projects.fn_stage_funding_need`'s
  `amount_cents` — every ticket in the stage that is `unpaid`/`needs_funding`, not finished and with
  no held escrow, **claimed or not**, at its whole hold in the stage: its price
  (`projects.fn_ticket_stage_price`: the stage's own, Decision #598), its deadline bonus and the
  client's service fee (`projects.fn_ticket_stage_hold`, Decision #764) —
  the one definition `projects.fund_stage` holds by (Decision #197). A stage with any unpriced ticket
  is refused **here**, `PC409`, before anything is charged (before #197 the intent skipped it and
  `fund_stage` then refused the settled money, which stayed in the wallet), and so is one priced under
  `min_stage_price_minor` (`PC409 below_minimum`). `p_expected_amount` is
  only a check: if the stage was re-priced since the payer looked, `PC409` says what it costs now. The
  stage must be `open`, `assigned` or `in_progress`; `p_wallet_id` must be NULL (the money is paid
  into the payer's wallet). The payer's wallet in the project's currency is created on demand
  (`fn_ensure_wallet`). A business payer then passes `finance.fn_assert_business_spend(wallet,
  caller, amount, ref, p_count_envelope => false)` as a CHECK (BB3), with ref `project_stages` /
  `tickets` / `revisions` for all three lock shapes: it refuses `55000 business_not_active` (draft or
  archived), `PK403 kyb_required:` and, at or above the threshold with no approval for that ref,
  `PA403 needs_approval:`. Nothing is counted, consumed or covered; the settlement's `fund_stage` /
  `fund_ticket` / `fund_paid_revision` run the real gate as the payer.
- **`escrow_lock` with `p_ticket_id`** (Decision #166) — funds ONE ticket instead: the amount is that
  ticket's whole hold in the stage (`projects.fn_ticket_stage_hold`), and `projects.fund_ticket`'s gates are
  checked now (`p_stage_id` is the stage the ticket is funded in — `projects.fn_ticket_funding_stage`:
  where it sits, else a New ticket's first stage, Decision #428 — else `P0002`; it has a description, is
  `unpaid`/`needs_funding` with no held escrow and no reservation on that stage (#430), and the stage
  is not finished; each `PC409` — an unclaimed ticket is held prepaid, #197), so nobody is charged for
  a hold that cannot be made. A card lock funds the funding stage only; prepaying later stages is the
  basket's (Decision #430). The stage may be in any unfinished status. The row
  records `ticket_id`; the stage path above is unchanged. `p_ticket_id` is part of the request hash
  (NULLs are skipped, so an older stage or top-up attempt key hashes as before).
- **`escrow_lock` with `p_revision_id`** (Decision #199) — pays for ONE paid revision round instead:
  the amount is the round's `price_cents` plus the service fee on it, and `projects.fund_paid_revision`'s gates are checked now —
  the round sits in `p_stage_id` of `p_project_id` (`P0002`), is `awaiting_payment`, its submission is
  still `pending_review`, its price is still the stage's `extra_revision_price_cents`, and the ticket
  has a payee (assignee or accepted team seat), each `PC409`. `p_ticket_id` must be NULL (`22023`).
  The payer rule and currency check are the stage path's. The row records `revision_id`;
  `p_revision_id` joins the request hash the same way.

#### `finance.attach_card_payment(p_payment_id, p_provider_ref)` → jsonb

Binds the PaymentIntent id (`^pi_…`) to the caller's own payment, write-once — a second, different id
is `PX409`, the same id again is a no-op.

#### `finance.abandon_card_payment(p_payment_id, p_reason)` → jsonb

Closes an attempt Stripe refused to create (`canceled`, and a lock `failed`). Only an unbound
`requires_payment` row is touched; anything else is returned unchanged, so it can never cancel a
payment that is already in Stripe's hands.

#### `finance.attach_checkout_order(p_payment_id, p_checkout)` → jsonb

Names the checkout a started card / express top-up pays for (Decision #153), so settlement can place
the order even if the payer's browser never returns. The caller must be the payer (anything else is
answered as missing, `P0002`), the payment a still-unpaid `wallet_topup`, the checkout's currency the
payment's, and the caller able to spend from the basket NOW (`finance.fn_can_manage_basket`, the guard
`place_wallet_order` applies). `p_checkout` needs `basket_id`, `item_ids` (non-empty), `currency`,
`units` and an `order_key` of 8–120 characters; it is stored normalised, with a well-formed
`tax_calculation_ref` (Decision #490) kept so the settle door places the order on the same calculation. **Write-once:** the same
checkout again is a no-op, a different one is `PX409` — one payment paying for two orders is the case
this exists to prevent. **Below the card minimum (Decision #764):** an optional `expected_minor` names
the order's own total; a payment raised to `min_card_payment_minor` may be for more than it, and the
difference is recorded as `topup_remainder_cents`. Any other mismatch is `22023 checkout:`. **Second tab (DB7, CO13):** the basket is locked `FOR UPDATE`, and a checkout
whose `item_ids` overlap another `requires_payment` / `processing` top-up's on the same basket is
refused `PC409 payment_in_progress:` with `DETAIL` `{"payment_id": …}` naming the live payment, so the
service resumes that payment rather than starting a second charge. This runs before any PaymentIntent
exists — the first step of a card checkout that knows its lines. Prices nothing: the units and promo
are re-checked against the catalogue when `place_wallet_order` runs. Executable by `authenticated` only.

### Card payments — processor doors

#### `finance.settle_card_payment(p_event_id, p_provider_ref, p_amount_received, p_currency, p_livemode, p_payment_id DEFAULT NULL)` → jsonb

`payment_intent.succeeded`. Credits `p_amount_received` — what arrived, not what was asked for — to
the row's wallet (`reason = 'topup'`, `ref_table = 'inbound_payments'`), marks the row `succeeded`
and links the ledger line. A `wallet_topup` of a shared (team · business · enterprise) wallet also
writes its contribution in the same transaction, exactly as `transfer_funds` does: a
`finance.ledger_audit` row, action `add_funds`, actor the payer (`created_by`), amount what arrived,
`ref_table = 'inbound_payments'`, metadata `{kind: 'card_topup'}` — so the contribution ledger never
misses card money (BUSINESSES_AUDIT BF25; probe `business_vault_alignment.sql` §1). A settlement in another currency, or of nothing, is `unmatched`, not a
credit.

**Bind by metadata (audits/finance.md N1).** `p_payment_id` is the intent's
`metadata.projective_payment_id` (the webhook reads it from the signed event). When no payment is
bound to `p_provider_ref`, an UNBOUND Stripe payment with that id in `requires_payment` /
`processing` / `canceled` / `failed` is bound to the intent here (its start key closed `succeeded`)
and settled as usual — so a saved card charged at creation (`confirm: true`) whose
`attach_card_payment` was lost is still credited, and money that arrived for a canceled attempt is
credited rather than dropped. Amount and currency are not part of the match: a mismatch is bound, then
handed to reconciliation below. A payment already bound to a DIFFERENT intent is never re-bound (the
call stays `unmatched`). Probe `card_payment_metadata_bind.sql`. For an `escrow_lock` it then runs `projects.fund_stage` at the figure the payment was taken for (its `amount_cents` less `topup_remainder_cents`, or the bound quote's converted `to_minor`; FCA N8, FBP DB14: a stage re-priced since the intent refuses `PC409 price_changed` and fails the lock) **as the payer who authorised it**
(`request.jwt.claim.sub` set to `created_by` for the call, restored after), inside a subtransaction:
the lock re-checks that person's access and spend right NOW, and a refusal rolls back only the lock —
the money stays in the wallet and `lock_error` says why. A short arrival fails the lock the same way.
The escrows it created are recorded in `locked_escrow_ids`. A lock that names a `ticket_id` runs
`projects.fund_ticket` instead (same claim swap and subtransaction): only that ticket's escrow is held,
`locked_escrow_ids` is that one escrow, and the stage's status does not move. A lock that names a
`revision_id` (Decision #199, checked first) runs `projects.fund_paid_revision` the same way: the round's
escrow is held, the round opens and the work is sent back. For a `wallet_topup` carrying a
`checkout` (Decision #153) it then runs `finance.place_wallet_order` **as the payer**, the same claim
swap and subtransaction, under the checkout's `order_key` and with the payment's `amount_cents` less
`topup_remainder_cents` as
`p_expected_minor` — the key the browser places the same order under, so whichever arrives second
replays and exactly one order exists; an order that no longer nets to the amount paid is refused
rather than drawing the difference from the wallet (`settled_unapplied`, #200); a refusal rolls back only the
order, recorded in `order_error`, and the money stays in the wallet. A business wallet's auto-fund
queue is retried only then (`finance.fn_auto_fund_drain`; the credit itself does not retry it,
Decision #437), so neither the lock nor the order loses its money to an older queued ticket. Notifies `escrow.funded` or
`wallet.topup_succeeded` (with the lock failure, the placed order, or the order refusal spelled out).
Returns `order_id` / `order_error` beside the lock outcome.

#### `finance.claim_unsettled_card_payments(p_older_than DEFAULT '15 minutes', p_limit DEFAULT 50)` → jsonb

The N1 recovery sweep's worklist (processor, `service_role`). Leases (`FOR UPDATE SKIP LOCKED`, stamps
`updated_at`) up to `p_limit` (≤ 200) Stripe payments still `requires_payment` / `processing`, created
in the last 30 days and untouched for `p_older_than` (≥ 1 minute) — bound or not, except an unbound
scheduled run, which `claim_due_deposit_rules` re-sends under its own lease. Returns
`[{payment_id, provider_ref, amount_cents, currency, created_at}]`.
`PaymentBackendService.sweepUnsettledCardPayments` (`POST /api/finance/cron/card-payments`) asks
Stripe for each one's succeeded intent (by `provider_ref`, else by `metadata.projective_payment_id`)
and settles it through `settle_card_payment` under the claim `evt_sweep_<intent>`, so the real event
arriving later replays. An intent still waiting on its payer (`requires_payment_method` /
`requires_confirmation` / `requires_action`) 24 hours after Stripe created it is canceled at Stripe
(audits/finance.md CO15) — re-read first, and keyed `cancel_stale_intent:<intent>`, so a re-run cancels
once — and the `payment_intent.canceled` webhook (`record_card_payment_failure`) then closes the
payment `canceled`; the sweep writes nothing itself. Changes no money. Runs as the
`finance-sweep-card-payments` job every 15 minutes (`00005060`).

**Always a ledger row, or loud (Decision #200).** The wallet is re-read `FOR UPDATE` and confirmed
through `finance.fn_ensure_wallet` (owner, payment currency) before the credit; a missing wallet, or a
credit that left no ledger row, raises (`PW404` / `PL404`) and rolls the whole call back with its claim.
A lock or order refused after the credit keeps the credit and sets `status = 'settled_unapplied'` with
`unapplied_reason`; the payer's notification is titled "Payment received — the funds are in your
wallet". A success with no payment bound to the intent YET (an off-session deposit's success can beat
`bind_scheduled_payment`) is `unmatched` and releases its claim instead of completing it, so the
webhook answers 5xx and Stripe's retry settles it once the bind lands. A success whose amount /
currency does NOT match the payment (another currency, or nothing received) is deterministic — every
redelivery carries the same figures — so it is acknowledged into **reconciliation** instead: the claim
is COMPLETED with `outcome = 'unmatched'`, `reconciliation = 'settlement_mismatch'`, `payment_id`,
`transaction_id = NULL`, `amount_received_cents`, `currency_received`; ONE `error` row is written to
`ops.log_entries` (`scope = 'finance.settle_card_payment'`, `client_id = 'stripe:<evt_id>'`, the
figures in `data`; guarded so nothing writes it twice) plus a WARNING; nothing is credited and the
payment keeps its unsettled status — `requires_payment` (a browser top-up or lock), `processing` (a
scheduled deposit, the only payment `bind_scheduled_payment` moves there) or `failed` (a declined
attempt, not final); `finance.v_ops_unledgered_payments` lists it as `settlement_mismatch` in any of
those until a human settles or closes the payment. A redelivery of that event replays the reconciliation
outcome (still `reconciliation = 'settlement_mismatch'`) and writes nothing. **A card captured for an
archived business** (archived after the payment began — either purpose; Decision #248 (k)) takes the
same path, checked after the mismatch and before the credit with the business row locked `FOR SHARE`:
nothing is credited — an archived business takes no money in, and the money is never parked silently
in a wallet nothing can spend from — the claim is completed with `reconciliation =
'business_archived'` (and `payment_id`, `amount_received_cents`, `currency_received`), one ops error
row names the business, the payment keeps its unsettled status (as above), a redelivery replays it, and
the ops view lists it as `business_archived` until a human refunds it or settles it by hand once the business is restored
(probe `business_archived_topup.sql`). A replayed event otherwise
answers with the payment's `transaction_id`; a completed claim whose payment has no ledger row and
which is NOT a reconciliation is released and processed again (the payment's own status is what stops
a second credit). Every other acknowledged outcome carries `transaction_id`, plus `status` and
`unapplied_reason`. Proven by `supabase/probes/card_settlement_ledger.sql` and
`supabase/probes/settlement_reconcile_deposit_retry.sql`; failures past this point are listed by
`finance.v_ops_unledgered_payments`.

#### `finance.record_card_payment_failure(p_event_id, p_provider_ref, p_status, p_reason, p_livemode)` → jsonb

`payment_intent.payment_failed` (`failed`) and `payment_intent.canceled` (`canceled`). Records the
state and Stripe's decline code; moves no money. A `failed` intent is **not final** — the payer may
retry it and a later success still settles — so only `canceled` ends an escrow lock. An event arriving
after the payment settled changes nothing. Notifies `wallet.topup_failed` on a failure.

### Identity (Stripe Identity)

| Function                                                                                                  | Door      | What it does                                                                                                                                                                                                                                                                                     |
| :-------------------------------------------------------------------------------------------------------- | :-------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finance.begin_identity_verification()` → jsonb                                                          | user      | Opens a `verification_cases` row (`kyc`, tier 2, `stripe_identity`, `pending`). Freelancers only (`PK403`); an already-verified person is `PX409`; at most `identity_sessions_per_day` (param, default 5) per 24 h (`PR429`). Leaves the profile's `kyc_status` alone.                          |
| `finance.attach_identity_session(p_case_id, p_session_ref)` → jsonb                                      | user      | Binds the session id (`^vs_…`) to the caller's own case, write-once (`PX409` on a different id), and mirrors it into `org.freelancer_profiles.identity_provider_ref` unless already verified.                                                                                                   |
| `finance.abandon_identity_verification(p_case_id, p_note)` → jsonb                                       | user      | Expires an unbound, still-pending case Stripe refused to open.                                                                                                                                                                                                                                   |
| `finance.apply_identity_event(p_event_id, p_event_type, p_session_ref, p_error_code, p_livemode)` → jsonb | processor | `verified` → case verified, profile `kyc_status = 'verified'`, `kyc_tier = GREATEST(tier, 2)`, `kyc_verified_at`; notifies `account.kyc_verified`. `requires_input` → case `rejected` carrying Stripe's error CODE (never the extracted data); notifies `account.kyc_rejected`. `canceled` → case `expired`. A verified case never regresses on a late or reordered event. |

### Connect payout accounts

| Function                                                                        | Door      | What it does                                                                                                                                                                                                                    |
| :------------------------------------------------------------------------------ | :-------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `finance.fn_payout_owner(p_scope, p_team_id)` → `TABLE(owner_type, owner_id)`   | internal  | `personal` → the caller's own payout owner (`fn_person_wallet_type`); `team` → the team, only for a member holding `manage_billing`; `business` → the business, for a member holding vault `manage_billing` (the owner, or an admin granted the billing right, org §7b) — its Connect onboarding is the Level-3 KYB check. `p_team_id` names the entity for both shared scopes. |
| `finance.payout_account_for(p_scope, p_team_id)` → jsonb                        | user      | `{ owner_type, owner_id, display_name, contact_email, account, payout_ready }` — the owner, the name Stripe's form greets them with (a person's name, the team's or the business's), the CALLER's own sign-in address (Stripe requires a contact email on a v2 recipient account; it is passed to Stripe and never stored in `finance.*`), and their active account if any.                                         |
| `finance.record_payout_account(p_scope, p_team_id, p_account_id)` → jsonb       | user      | Asks for the step-up first, after the adult check (`security.fn_assert_step_up()`: a live session and a code from the last `step_up_window_minutes`, else `PT401` `step_up_required` / `two_step_required` / `session_revoked`; the service role passes; IDENTITY MFA3, Decision #729). Stores a newly created Connect account id (`^acct_…`) for that owner. An account already recorded for someone else is `PX409`; an existing active account wins, so two tabs cannot give one owner two accounts.               |
| `finance.sync_payout_account(p_account_id, p_status)` → jsonb                   | processor | Writes the status Stripe reports (`payoutAccountStatusFor()` of the `stripe_transfers` capability) and recomputes the freelancer's `payout_ready` as "has a verified account" — the flag `fn_freelancer_payout_ready` reads. For a business account it mirrors KYB onto `org.business_profiles`: a verified account sets `kyb_status = 'verified'` (`kyb_verified_at` stamped once); any other status leaves a verified business verified and otherwise sets `pending`; `kyb_provider_ref` is the account id. |

Probe: `supabase/probes/business_kyb_surface.sql` (BU4 — `viewer_can.start_kyb` against
`payout_account_for('business', …)`, `kyb.requirements_due`).

### Transfers and disputes

#### `finance.record_transfer_created(p_event_id, p_transfer_ref, p_destination, p_amount, p_currency, p_payout_id, p_livemode)` → jsonb

`transfer.created`. Binds the Transfer id to the `finance.payouts` row its metadata names
(`projective_payout_id`) only when that payout exists, is unbound, and its amount, currency and the
destination account's owner all agree (by the same person-type rule `finance.fn_payout_destination`
chose it with: `user` and `freelancer` are one person); anything else is `unmatched`. Moves no money — the payout's own
flow owns the ledger debit. Since Decision #126 withdrawals create transfers
(`finance.begin_payout` → Stripe Transfer → `finance.complete_payout`); this event is also the
recovery path — a still-`pending` payout it binds is marked `paid`, because the transfer is the fact.
A transfer naming a payout already `failed` (its money returned) is `unmatched` and written to
`ops.log_entries` as an error, because the money then left twice (Decision #202).

#### `finance.record_dispute_opened(p_event_id, p_dispute_ref, p_provider_ref, p_amount, p_currency, p_reason, p_livemode)` → jsonb

`charge.dispute.created`. Records one `finance.chargebacks` row (deduplicated on the dispute id),
linked to the disputed payment's wallet, ledger line and — when the payment funded exactly one —
escrow, and **freezes every still-`held` escrow the payment funded** (`locked_escrow_ids` →
`disputed`), so capital a chargeback may claw back cannot be released meanwhile. Notifies
`chargeback.opened`. An unmatched dispute is still recorded, with no link. It writes no ledger line:
the outcome is `finance.record_dispute_closed`'s (Decision #126). A dispute already recorded —
another event of it arrived first, or Stripe closed it before this event came — is `replayed` and
changes nothing: a resolved case is never reopened and freezes nothing (audits/finance.md H4).

#### `finance.fn_open_chargeback(p_dispute_ref, p_provider_ref, p_amount, p_currency, p_reason, p_freeze)` → jsonb (internal)

The case-opening body every dispute door shares. Inserts the `finance.chargebacks` row linked to the
payment `p_provider_ref` names (`ON CONFLICT` on `uq_chargebacks_provider_ref`, so a concurrent
delivery of another event of the same dispute returns NULL instead of a second row). With
`p_freeze` it also freezes the payment's still-`held` escrows and notifies `chargeback.opened`; without
it (a dispute Stripe has already closed) it only records the case. The freeze also reaches the payee
(Decision #337, ruling M3; FBP DB6): the payment's `pending_releases` rows still `pending` — those of
the escrows it locked (team shares, finder fees and vault cuts included) and of the order it placed
(its product sales, and the escrows bought on its lines by `fn_order_line_of_escrow`) — in the case's
currency go `on_hold` with `hold_chargeback_id`, oldest first, until they cover the
disputed amount the frozen escrows do not; a cleared row is never touched, a plain top-up freezes no
row, and each person whose money froze is notified. Returns
`{chargeback_id, payment_id, frozen_escrow_ids, held_release_ids}`. No grant: called only from inside
the doors.

#### `finance.record_dispute_updated(p_event_id, p_event_type, p_dispute_ref, p_provider_ref, p_amount, p_currency, p_reason, p_status, p_livemode)` → jsonb

`charge.dispute.updated`, `charge.dispute.funds_withdrawn` and `charge.dispute.funds_reinstated`
(any other `p_event_type` is `22023`). Moves no money: `.created` freezes and `.closed` settles.
`.updated` with Stripe's `under_review` / `warning_under_review` moves an `opened` case to
`under_review` — never back, never on a resolved case. The funds events stamp
`funds_withdrawn_at` / `funds_reinstated_at` once, resolved case or not (Stripe reinstates after a
won dispute), and read `applied`. An event of a still-open dispute (`needs_response`,
`under_review`, `warning_needs_response`, `warning_under_review`) that arrives before `.created`
opens the case through `fn_open_chargeback` with the freeze, so the late `.created` changes nothing;
one whose dispute Stripe no longer reports open records nothing (`unmatched`) and leaves the case
to `.closed`. Idempotent on the event id and by value. Probe: `supabase/probes/stripe_event_order.sql`.

#### `finance.record_charge_refunded(p_event_id, p_payment_intent, p_amount_refunded, p_currency, p_refund_ref, p_livemode)` → jsonb

`charge.refunded` — a refund of a card charge Projective settled, however it was made (an operator's
`begin_card_refund`, the Dashboard, the API). `p_amount_refunded` is the charge's CUMULATIVE
`amount_refunded`; the door accounts only for `LEAST(p_amount_refunded, amount_received_cents − the
amount of refunds that failed and were given back) − refunded_cents`, so a replay, a duplicate or an
older, lower total moves nothing. The newly refunded part is then attributed to the refunds it
belongs to (`finance.fn_attribute_card_refunds`: the one `p_refund_ref` names, then the oldest open
one), which links a refund Projective asked for to its `finance.card_refunds` row (FBP MR3). A payment
whose settlement was held for reconciliation records its refunded total on
`refunded_unledgered_cents` instead, with nothing debited and no loss, and refunded whole it leaves
`v_ops_unledgered_payments`. That delta is debited from the wallet the payment
credited (reason `refund`, ref `inbound_payments`); what the wallet can no longer cover is added to
`refund_unrecovered_cents` and written to `ops.log_entries` (`scope = 'finance.record_charge_refunded'`),
never a negative balance. A refund of a payment that has not settled yet releases its claim and
answers `{outcome: 'unmatched', retry: true}`, so the webhook answers 5xx (`requireClaimKept`) and
Stripe redelivers it after the settlement; a payment whose settlement was acknowledged into
reconciliation (`settlement_mismatch` / `business_archived`) was never credited, so nothing is
debited, the claim is kept and ops is told. A charge Projective did not create, or a currency that
differs from the payment's, is `unmatched` (the latter with an ops row). `p_refund_ref` is the newest
`re_…` when the event listed it; it picks the refund attributed first. Escrow a refunded payment
funded is not touched: the uncovered part is the platform's loss until a human acts on the ops row.
Probes: `stripe_event_order.sql`, `card_refund.sql`.

#### Card refunds (FBP MR3; Decision #464) — `00001230` region 8

| Function | Kind | What it does |
| :-- | :-- | :-- |
| `finance.quote_card_refund(p_payment text)` → jsonb | operator read, STABLE (`authenticated`) | Where one payment's card refund stands, by its id or its `pi_…`: what Stripe received (a reconciliation case's reported figures), what is refunded and asked, `refundable_minor`, the ruled case (`unledgered` / `topup_return`, else NULL), `chargeback_open`, the wallet and its balance, `sign_in_fresh` (10 minutes, #450) and the payment's refunds. 42501 for anyone but `security.is_admin()`; NULL for an unknown payment. |
| `finance.read_unledgered_payments(p_limit integer DEFAULT 200)` → jsonb | operator read, STABLE (`authenticated`) | `/admin/ledger`'s section: every payment on `v_ops_unledgered_payments` with the same facts, newest first. 42501 otherwise. |
| `finance.begin_card_refund(p_payment_id, p_amount_minor, p_reason, p_idempotency_key, p_livemode)` → jsonb | operator door, definer (`authenticated`) | Records the request BEFORE Stripe is asked. Refuses, in order: not an operator (42501); a malformed key (22023); the same key with another payment or amount (PC409; the same request replays the row, `replayed: true`); an unknown payment (P0002); no card charge, or the other Stripe mode (PC409); neither ruled case, or an open chargeback (PC409); no reason, or over 500 (22023 `reason:`); an amount ≤ 0 or above `refundable_minor` (22023 `amountMinor:`, DETAIL the refundable figure); and last a sign-in older than 10 minutes (P0001 `reauth_required`, `org.fn_session_signed_in_at()`). Writes one `security.audit_logs` row (`finance.card_refund_requested`). Moves no money. |
| `finance.record_card_refund_attempt(p_card_refund_id, p_provider_ref, p_failure)` → jsonb | operator door, definer (`authenticated`) | What `refunds.create` answered: binds the `re_…` once (another id for a bound row: PC409), or, when Stripe refused outright and created nothing, closes the row `failed` with the reason. The status is otherwise the webhook's. |
| `finance.record_refund_event(p_event_id, p_event_type, p_refund_ref, p_payment_intent, p_amount, p_currency, p_status, p_failure_reason, p_card_refund_id, p_livemode)` → jsonb | processor door (`service_role`) | `refund.created` / `.updated` / `.failed`: finds the refund by its id, else by the row its metadata names (binding it), else records it (`origin = 'stripe'`); moves its status forward (`fn_move_card_refund`); a newly failed or canceled one gives back what it took (`fn_reverse_card_refund`); attributes any refunded total that arrived before it. Claims `stripe:<evt_id>` in the same transaction; a replay changes nothing. |
| `finance.fn_card_refund_facts(uuid)`, `fn_card_refund_json(finance.card_refunds)`, `fn_attribute_card_refunds(uuid, uuid)`, `fn_move_card_refund(uuid, text, text)`, `fn_reverse_card_refund(uuid, text)`, `fn_card_refunds_guard()` | internal (no grant) | The shared facts and row shape; the attribution of a refunded total to its refunds (the wallet's share first; nothing on a payment never credited); the forward-only status move; the once-only give-back (`card_refund_reversal` credit to the wallet, the loss lifted, the payment's refunded total lowered, an ops `error` row asking a human to return the money another way); the table guard. |

#### Stripe reconciliation (FBP MR5; Decision #460) — `00001230` region 9

`StripeReconciliationService` reads Stripe through a read-only port and records here what it
matched; nothing in this region moves money or corrects anything. Probe: `stripe_reconciliation.sql`.

| Function | Kind | What it does |
| :-- | :-- | :-- |
| `finance.stripe_reconciliation_window(p_livemode boolean)` → jsonb | service read, STABLE (`service_role`) | Where the mode's next window starts (its last run's `window_end`, or the epoch) and the `positions` that run left. |
| `finance.stripe_reconciliation_ledger(p_livemode, p_window_start, p_window_end, p_refs jsonb DEFAULT '{}')` → jsonb | service read, STABLE (`service_role`) | What the ledger says about one window: the payments, a plan's paid invoices (`subscription_payments`, by PaymentIntent, SBP S4), card refunds, chargebacks and payouts the activity named (`p_refs`: `payment_intents`, `refunds`, `disputes`, `transfers`), the ledger's own Stripe facts inside the window (a payment by `succeeded_at`, a refund by `settled_at`, a chargeback by `funds_withdrawn_at`, a payout by `initiated_at`; signed as the balance moves), `v_stripe_expected_balance`, and up to 50 connected accounts with a transfer whose bank payout is not `paid`, with what the ledger says sits there. 22023 for a window that does not move forward. |
| `finance.record_stripe_reconciliation(p_run jsonb)` → jsonb | record door, definer (`service_role`) | Records a run, its snapshots and items, all or none, and one `ops.log_entries` error per balance currency whose identity does not hold (scope `finance.stripe_reconciliation`) plus one `metric` heartbeat. The same `(livemode, window_start)` replays (`replayed`) and writes nothing; a new window must start at the mode's last end (`window_gap`, P0001; an advisory lock per mode); a connected account's mismatch already open with the same figures is not itemised again. Moves no money. |
| `finance.read_stripe_reconciliation(p_limit integer DEFAULT 200)` → jsonb | operator read, STABLE (`authenticated`) | `/admin/ledger`'s Stripe section: the latest run with its identities, the last 30 runs, the latest run's snapshots, the open items (≤ 500) and the open / resolved counts. 42501 for anyone but `security.is_admin()`. |
| `finance.resolve_stripe_reconciliation_item(p_item_id uuid, p_note text)` → jsonb | operator door, definer (`authenticated`) | Writes the note (trimmed, 1–1000), who and when on one open item, and nothing else. 42501 not an operator · 22023 no note · P0002 unknown item · P0001 `already_resolved`. |
| `finance.fn_stripe_reconciliation_item_json(finance.stripe_reconciliation_items)`, `fn_stripe_reconciliation_guard()` | internal (no grant) | One item as the operator reads it; the guard behind `trg_stripe_reconciliation_*` (00001830). |

| SQLSTATE | Meaning (Stripe doors)                                                          |
| :------- | :------------------------------------------------------------------------------ |
| `42501`  | not signed in (`sign in …` → HTTP 401), or not allowed (→ 403)                  |
| `22023`  | a bad field, raised as `field: reason` so the route can pin it                  |
| `P0002`  | the wallet, stage, payment or verification does not exist (or is not yours)     |
| `PX409`  | an id already bound elsewhere, an attempt key in flight, or already verified    |
| `PC409`  | the stage is not ready to fund, or its price changed                            |
| `PS501`  | the project has no paying business, so a stage cannot be funded by card         |
| `PK403`  | identity checks are for freelancers; `not_funder:` (the caller cannot fund this project, BB2); `kyb_required:` (a business escrow lock, BB3) |
| `55000`  | `business_not_active:` — a top-up (or a replay of one) into an archived business, Decision #248 (k); an escrow lock for a draft or archived business (BB5, via the spend gate) |
| `PA403`  | `needs_approval:` — a business escrow lock at or above the approval threshold with no approval for that ref (BB3) |
| `PR429`  | the daily identity-check limit                                                  |

## The shadow journal (FBP MR8a, MR8b; Decision #463, #607)

Every movement is posted to the journal ([Tables.md § The shadow double-entry journal](Tables.md#the-shadow-double-entry-journal-fbp-mr8a-mr8b-decision-463-607--00000017))
in the transaction that moves it. Lines join the **entry of their source** (the row the money moved
for, in this transaction), so the legs one door writes for one row make one entry; the commit check
refuses an entry that does not balance. Probe: `journal_balance.sql`.

| Function | Kind | What it does |
| :-- | :-- | :-- |
| `finance.fn_journal_account_kind(text)`, `fn_journal_refuse(text)`, `fn_journal_account(text, text)` | internal (no grant) | The chart (22023 for a code it does not hold); an account in a currency, created on its first posting. |
| `finance.fn_journal_entry(p_source_kind, p_source_id)` → uuid | internal | This transaction's entry for the source, or a new one; while `finance.fn_journal_begin` has named a source, every posting joins that one. |
| `finance.fn_journal_begin(p_source_kind, p_source_id)` → text · `fn_journal_end(p_before)` | internal | Name one source for a movement whose legs name different rows (`finance.transfer_funds`), and restore the one before, so doors nest. |
| `finance.fn_journal_post(p_entry, p_code, p_currency, p_wallet, p_debit, p_credit)` | internal | One line; nothing for 0; a subledger line names its wallet and no other does (22023). |
| `finance.fn_journal_move(p_source_kind, p_source_id, p_currency, p_debit_code, p_credit_code, p_amount, p_debit_wallet DEFAULT NULL, p_credit_wallet DEFAULT NULL)` | internal | A balanced two-line movement; a negative amount swaps the sides. |
| `finance.fn_journal_contra(p_direction, p_reason, p_ref_table, p_fx)` → text | internal, STABLE | The account across from a wallet leg: `topup` / `refund` / `card_refund_reversal` ↔ `stripe_platform_cash`; `escrow_hold` / `forfeit_refund` and the escrow refunds ↔ `escrow_liability` (`fx_position` on a conversion's leg); `payout` / `payout_reversal` ↔ `connected_in_transit`; `on_account_credit` / `invoice_payment` ↔ `receivable_on_account`; `fx_conversion` ↔ `fx_position`; `fx_spread` ↔ `fx_spread_revenue`; an earned credit ↔ `pending_liability`; NULL where the door posts the other side (`order_payment`, `order_refund`, `transfer_*`, `team_distribution`, `chargeback`). Every other reason is refused 22023, the simulator's included. |
| `finance.fn_journal_wallet_leg(…)` | internal | A primitive's leg: the wallet's `wallet_liability` line and its counterpart, in the entry of the row the ledger row names. |
| `finance.fn_journal_assert_balanced()` · `fn_journal_append_only()` | trigger functions | The commit check (PL422 with the entry, its source and the gap per currency) and the append-only guard (PL403). |
| `finance.fn_journal_payout_transferred(finance.payouts)` | internal (`00001240`) | The transfer leaving the platform's Stripe balance (`connected_in_transit` → `stripe_platform_cash`), posted once by whichever door first binds the payout's transfer (`complete_payout`, `record_transfer_created`, `record_transfer_reversed`). |
| `finance.fn_check_journal()` → integer | nightly check (`service_role`) | One `ops.log_entries` row per currency of `v_journal_ties` (scope `finance.journal`; `error` when a tie has a gap or a wallet drifts from its subledger, `metric` otherwise); corrects nothing. Job `finance-journal-check`, `55 3 * * *`, after the conservation check. |

**Who posts what.** The primitives (`fn_wallet_credit_fx`, `fn_wallet_debit_fx`, so their plain
forms too) post their wallet leg; `fn_wallet_credit_pending` posts `pending_liability` under the
wallet against `escrow_liability` (an order's sale is placed by its order). The doors with a leg of
their own: every escrow release posts its commission (`fn_release_ticket_escrow`, `fn_fair_exit_release`,
`fn_release_seat_escrow`, `fn_split_seat_escrow`); `tg_escrow_client_fee_exit` posts the client's service
fee as the escrow earns it; `fn_refund_escrow_to_payer` posts the escrow side of
an unwind; `place_wallet_order` posts the commission, the tax and the promo share the platform funds;
`fn_refund_product_line` unwinds a line's sale, fee, tax and promo; `refund_session_forfeit` and a
pending-window dispute ruling return what was released, and its fee, to the escrow before refunding
it; `record_dispute_closed` (lost) stands each recovery and the platform's loss against the cash the
bank took; `record_charge_refunded` posts the uncovered part of a refund as a loss;
`fn_reverse_card_refund` lifts it; `record_transfer_reversed` brings a reversal back through the
platform's balance; `transfer_funds` names one source for both wallets. `finance.get_ledger_health()`
carries a `journal` key: the trial balance, the ties, the subledger drift and the last 30 nightly
checks.

## 💸 Money movement after the fiat rails (`00001240`, Decision #126)

Same two-door split as `00001230`: USER doors (`authenticated`) authorise the caller through
`auth.uid()` and can never report that money arrived or left; PROCESSOR doors (`service_role` only,
pinned by `payments.contract.test.ts`) apply what Stripe reported or the scheduler decided.

### Escrow payer (`00001200`)

- `finance.fn_escrow_payer_wallet_type(payer_business_id, payer_user_id)` — `business`, or the person
  type the individual payer holds. The ONE answer the hold, every refund and the fair-exit split use.
- What a release charges is not a rate of the payer's: `finance.fn_charge_escrow_fee`, above (Decision
  #764). A payer's active `finance.negotiated_rates` row replaces the published brackets.
- `finance.fn_hold_ticket_escrow` — the payer is the client business, or the project's owner as an
  individual client. A missing payer wallet or one that cannot cover the hold is a `PF402` refusal
  (Decision #165), checked before the escrow row is written (the old body minted held money on a
  missing wallet).
- `fn_release_ticket_escrow` / `fn_fair_exit_release` — credit an individual payee to the person
  wallet they hold (created if missing); the old hard-coded `freelancer` credit vanished for a person
  holding only a `user` wallet.
- `projects.fund_stage` (`00001150`) and `finance.begin_card_payment` (`00001230`) accept an
  individual client: only the project's OWNER may fund it; the stage is checked against their wallet
  all-or-nothing (`PF402` — "pay by card instead").

### Disputes — `finance.record_dispute_closed(p_event_id, p_dispute_ref, p_status, p_livemode, p_provider_ref DEFAULT NULL, p_amount DEFAULT NULL, p_currency DEFAULT NULL, p_reason DEFAULT NULL)` (processor)

`charge.dispute.closed`. `won` / `warning_closed` → the case is `won` and every escrow the payment funded
returns from `disputed` to `held`. A thaw that would give a ticket a second held base escrow (it was
funded again while the first was frozen — `uq_escrows_ticket_base_held`, audits/finance.md E3) leaves that
escrow `disputed` (outcome `still_disputed_escrow_ids`), writes it into the case's `resolution_note`
and one `ops.log_entries` error (`scope = 'finance.record_dispute_closed'`), and never raises: a human
refunds or releases it. **Out of order** (audits/finance.md H4): a close whose dispute has no case yet
records one from the dispute's own facts (`p_provider_ref` … `p_reason`, through
`fn_open_chargeback` without the freeze), resolves it at once (outcome `late: true`, a
`resolution_note`), and the late `.created` then freezes nothing; a lost one takes the payment's
still-`held` escrows as the frozen set, which is what the in-order events would have refunded. A
close without those facts and without a case stays `unmatched`. `lost` → each still-frozen escrow is refunded to the payer's wallet
(`escrow_refund`, its ticket back to `unpaid`), then the disputed amount is recovered from that wallet —
first from its money still in the pending window (`fn_recover_from_pending`, Decision #191), then
debited from its Available balance (`chargeback`); what the wallet can no longer cover is
`unrecovered_cents` (never a negative balance). Between the escrow refunds and the payer comes the
payee (Decision #337, ruling M3; FBP DB6): what the refunded escrows do not cover is taken first from
the `pending_releases` rows the case froze (`hold_chargeback_id`; for a late case, the payment's
still-`pending` rows), oldest first, as `recovered_cents` with no ledger line; a row emptied this way
closes `available`, the rest return to `pending` at their own `available_at`, and each person whose
money was taken is told (`chargeback.lost`). `won` returns the case's `on_hold` rows to `pending` at
their unchanged `available_at` and tells their owners (`chargeback.won`). Cleared money is never
touched. The outcome reports `recovered_cents` (all three parts), `recovered_payee_cents`,
`recovered_pending_cents` and, when won, `unheld_releases`. Idempotent on the event and on the case.

### Withdrawals

- `finance.begin_payout(p_wallet_id, p_amount, p_currency, p_instant, p_idempotency_key, p_destination_method_id DEFAULT NULL)` (user) — asks
  for the step-up right after the adult check, before anything about the wallet is read
  (`security.fn_assert_step_up()`: a live session and a code from the last `step_up_window_minutes`,
  else `PT401`; a person with no authenticator is `two_step_required`; the service role, which runs
  the payout schedules, passes; IDENTITY MFA3, Decision #729). Then an
  amount below the currency's minimum (£50) is `22023` (`fn_min_withdrawal_minor`, Decisions #202,
  #764), except the WHOLE balance of a person's wallet that is closing (`fn_wallet_closing`); a named
  destination must be one of the wallet owner's ACTIVE `payout`/`both` methods (someone else's reads as
  missing, `42501`; an inactive one `PA403`) and is recorded on the payout, hashed into the attempt key
  and stamped on the transfer; the verified Connect account is recorded as `destination_account`; a
  caller under 18 is `PM403` (`org.fn_assert_adult`, Decision #190); a person wallet is self-only, a vault needs `withdraw`; a freelancer wallet needs
  `fn_freelancer_payout_ready`, a business or enterprise vault its KYB (`fn_kyb_missing`, `PK403`,
  audits/finance.md K4); a verified
  payout account (`PA403`); enough Available balance (`PF402` — money still in the pending window is
  not in `balance_cents`, so it can never be withdrawn early). Inserts a `pending` payout and DEBITS the wallet
  (`payout`) at once. Idempotent on the attempt key (scope `payout:<uid>`). A withdrawal costs nothing
  (Decision #764). No Instant fee is charged
  (its magnitude is undecided, #55(c)).
- `finance.complete_payout(p_payout_id, p_transfer_ref)` (processor) — the Transfer exists: `paid`.
- `finance.fail_payout(p_payout_id, p_reason)` (processor) — Stripe definitively refused, or the stale
  sweep found no transfer: `failed`, a `payout_reversal` credit returns the money, and a person owner is
  told (`payout.failed`). Only a `pending` payout can fail. A payout a schedule made (`schedule_id`)
  counts once against that schedule (`fn_payout_schedule_strike`, "Stripe couldn't send the payout
  (<reason>)."); a replay counts nothing. A Transfer refused `balance_insufficient` (the platform's
  Stripe balance in that currency is short; ruling M5 (a) settles each currency in its own balance)
  also gets one `finance.settlement_balance` error in `ops.log_entries`, written by the service
  (`alertSettlementBalance`, `live-payments.ts`) after this door returned the money, which the money
  alerts (`finance.%`, MR4) carry to a person (FA C17, FINANCE DB9).
- `finance.record_transfer_reversed(p_event_id, p_transfer_ref, p_destination, p_amount, p_amount_reversed, p_currency, p_payout_id, p_livemode)`
  (processor, Decision #202) — `transfer.reversed`. Finds the payout by its bound transfer, else the
  metadata id; the transfer must agree with it as in `record_transfer_created`. Credits only what is
  newly reversed (`LEAST(amount_reversed, amount) − reversed_cents`, reason `payout_reversal`), so a
  replay, a duplicate or an out-of-order lower total credits nothing; a full reversal is `reversed`.
  A reversal of a payout already `failed` moves nothing and writes an `ops.log_entries` error. Person
  owners are told (`payout.reversed`). Idempotent on the event id and by value.
- `finance.record_bank_payout(p_event_id, p_event_type, p_account, p_bank_payout_ref, p_status, p_failure_code, p_transfer_refs, p_prior_payout_refs, p_livemode)`
  (processor, Decision #202) — a connected account's `payout.paid` / `payout.failed` /
  `payout.canceled` (`p_status` `paid` / `failed` / `canceled`, else `22023`). Records `bank_status`
  on the account owner's sent payouts among `p_transfer_refs` (the transfers the bank payout carried)
  and those already bound to a bank payout in `p_prior_payout_refs` (earlier failed or cancelled ones
  it re-pays — `payout_failure` / `payout_cancel` balance transactions). A failure or a cancellation
  is final for its own bank payout; a later one that re-pays it marks it paid. Moves nothing in the
  ledger, a cancellation included: the money is back in the connected account's Stripe balance and
  Stripe pays it out again (Decision #337, ruling M9); it is not `fail_payout`'s refused-transfer
  path, which credits the wallet. Who is told (FBP SV8), `payout.failed` for a failure and a
  cancellation and `payout.paid` for a landing: a person account's owner; a team, business or
  enterprise account's owner (`owner_user_id`) and every member holding `withdraw` on one of its
  wallets (`finance.fn_has_vault_capability`, narrowed to a held `withdraw` or `manage_members`
  grant, so a stale row or an operator's session never widens it), each once; a replay tells nobody
  again. A failure's `action_url` is the catalogue's for a person (`/settings/verification#payouts`),
  the console's Verification page for a team or business (`/teams/<slug>/verification`,
  `/businesses/<slug>/verification`) and the wallet for an enterprise (`/wallet?w=enterprise:<id>`,
  it has no console); a landing's is the entity's wallet. An entity's copy names it, and every
  payload carries `owner_type` and `owner_id`. An unknown account is `unmatched`.
- `finance.fn_claim_stale_payouts(p_limit DEFAULT 25)` → jsonb (service role, Decision #202) — leases
  up to `p_limit` (≤ 200) `pending` payouts older than `payout_stale_minutes` and not claimed within it,
  oldest first, under `SKIP LOCKED` (`swept_at`, `sweep_attempts + 1`); returns each with its
  `destination_account`. `PaymentBackendService.sweepStalePayouts` then completes, re-sends or fails it.
- `finance.fn_min_withdrawal_minor(p_currency)` (internal) — `min_withdrawal_minor[currency]`, else its
  `default`, else 0. `finance.fn_wallet_closing(p_wallet)` (internal, STABLE, Decision #764) — whether a
  PERSON's wallet (`user` / `freelancer`) is closing: its owner has a `scheduled`
  `org.deletion_requests` row for their account, or for their freelancer side on a freelancer wallet. A
  team's or business's vault never is; its last balance moves by `finance.transfer_funds`.
  `finance.fn_minor_units_text(p_amount, p_currency)` (internal, IMMUTABLE) — an amount in
  grouped major units for a refusal sentence, with the code's ISO decimals from
  `finance.fn_currency_exponent` (`1,234.56`; JPY `1,234`; KWD `1.234`; FINANCE DB8, FA C10).
- `finance.fn_payout_destination(wallet)` (internal) — the owner's verified Connect account.

### Payout schedules (`00001240` §2, Decision #337, ruling M6)

A schedule is a standing withdrawal. Clients only read `finance.payout_schedules`; every run is a
withdrawal made BY the schedule's author through `begin_payout` itself.

- `finance.save_payout_schedule(p_owner_type, p_owner_id, p_currency, p_mode, p_threshold_cents DEFAULT NULL, p_destination_method_id DEFAULT NULL, p_instant DEFAULT false)`
  → `finance.payout_schedules` (user) — signed in (`42501`), an adult (`PM403`), a wallet of the owner
  in that currency (`P0002`, or `42501` to a caller with no `withdraw` on the owner), and a
  withdrawal's authority on it: the owner of a person wallet, `withdraw` on a vault (`42501 auth:`).
  A destination is one of the owner's own methods (`42501`) that is an ACTIVE `payout`/`both` one
  (`PA403`); a threshold is required for `threshold` and at least `fn_min_withdrawal_minor` (`22023
  thresholdMinor:`); `p_instant = true` is `0A000 instant_payout_planned:` (ruling P3). Upserts the
  one row per (owner, currency): `active`, `failure_count = 0`, `last_error = NULL`, `instant = false`,
  `next_run_at = fn_payout_schedule_next_run(mode, now())`, and `created_by` = the caller. Writes a
  `payout_schedule.saved` `security.audit_logs` row (mode, threshold, destination and author, from →
  to).
- `finance.fn_claim_due_payout_schedules(p_limit DEFAULT 50)` → jsonb (service role, the scheduler) —
  claims up to `p_limit` (≤ 200) active schedules that are due — weekly / monthly at `next_run_at <=
  now()`, threshold at `fn_payout_schedule_available(wallet) >= threshold_cents` — oldest first,
  `FOR UPDATE SKIP LOCKED`. Per schedule, in the claim's own transaction: advances `next_run_at` to the
  slot after now (missed slots are skipped, never paid in a burst) and `last_run_at`; below the
  currency's minimum it is `skipped` (no strike); otherwise it sets `request.jwt.claim.sub` to
  `created_by` and calls `begin_payout(wallet, Available, currency, false, 'payout_schedule:<schedule>:<run_at YYYYMMDDHH24MISS>', destination)`,
  tags the payout (`payouts.schedule_id`) and clears the failure count (`begun`). A refusal (no
  author, a lost `withdraw`, payout readiness, KYB, a payout account) is undone with its
  subtransaction and struck (`refused`, with the SQLSTATE and the sentence); an unexpected SQLSTATE
  also writes an `ops.log_entries` error. Returns one entry per claimed schedule (`schedule_id`,
  `run_at`, `outcome`, `amount_cents`, `currency`, and for `begun` the `payout` and its `destination`;
  for `refused` the `code`, `detail` and whether it `paused`). `PaymentBackendService.runPayoutSchedules`
  then sends each begun payout's Transfer exactly as a manual withdrawal's.
- `finance.fn_payout_schedule_strike(p_schedule, p_reason)` (internal) — one refusal: `failure_count +
  1`, `last_error` the reason as a sentence; the third in a row sets `active = false` and tells the
  author (`payout.schedule_paused`). No retry: the next slot (a threshold's next sweep) is the next
  attempt, and a paused schedule runs again only once it is saved.
- `finance.fn_payout_schedule_next_run(p_mode, p_after)` (internal, IMMUTABLE) — the next Monday 00:00
  UTC (weekly) or the next 1st 00:00 UTC (monthly), strictly after `p_after`; NULL otherwise.
- `finance.fn_payout_schedule_available(p_wallet)` (internal) — what a run pays: the wallet's whole
  Available (`balance_cents`). The one place the threshold test and the amount are worked out.

### The pending window (`00001240` §7, Decision #191)

Earned money clears `security.platform_params.pending_release_days` (7) before it is Available, or
sooner when a client presses Approve on a Trusted, Expert or Elite seller's work (5, 4 or 3 days,
`fn_clearing_days`; Decision #764, `finance-model.md` §7). Top-ups, refunds, transfers and returned
payouts are the payer's own money and
stay immediate; pending money can be neither spent nor withdrawn.

- `finance.fn_wallet_credit_pending(owner_id, owner_type, currency, amount, reason, ref_table, ref_id, p_days DEFAULT NULL)`
  (internal) — the pending twin of `fn_wallet_credit`, same arguments and a window: writes a
  `finance.pending_releases` row keyed to its source (`ref_table` must be `escrows` or `orders`,
  else `22023`) with `available_at = now() +` the window, and no ledger line. The window is
  `pending_release_days`, or `p_days` when that is shorter; it is never longer. Only an earned
  reason is accepted (`finance.fn_is_income_reason`, else `22023`). A missing wallet is `PW404`; a
  0-day window credits at once and earmarks the credit into the wallet's pots
  (`fn_apply_pot_allocations`). Called by `fn_release_ticket_escrow`
  (`escrow_release`), `fn_fair_exit_release` (`fair_exit_release`), `fn_split_team_payout`
  (`team_split` · `team_finder_fee` · `<reason>_vault_retention`), `fn_release_seat_escrow`
  (its `p_reason`) and `place_wallet_order` (`product_sale`). The zero-day branch also records the
  escrow's transfer request (`projects.fn_record_ip_transfer_request`, one PERFORM, LEGAL LG4, Decision
  #643): a ticket escrow that has finally released gets one, once.
- `finance.fn_mature_pending_releases(p_limit = 1000)` → integer (service role / pg_cron
  `finance-mature-pending-releases`, hourly at :05) — credits every row past `available_at` through
  `fn_wallet_credit` with its original `reason` and source reference, so a matured release reads in
  the ledger exactly as an immediate credit did, earmarks that credit into the wallet's pots
  (`fn_apply_pot_allocations`, once per credit); sets `state = 'available'`, `matured_at`,
  `transaction_id`. Claims rows `FOR UPDATE SKIP LOCKED`; a replay credits and earmarks nothing twice.
  Each row it closes then records its escrow's transfer request (`projects.fn_record_ip_transfer_request`,
  one PERFORM, LEGAL LG4, Decision #643), which only the escrow's last clearing row, with none on hold or
  recovered by a lost dispute, actually writes. Returns the rows matured.
- `finance.fn_recover_from_pending(wallet_id, amount)` → bigint (internal) — takes up to `amount` from
  the wallet's pending rows, soonest-to-clear first, into `recovered_cents`; an emptied row closes with
  no credit. Used by the lost-dispute recovery above.

Proven by `supabase/probes/pending_window.sql`.

### Saved cards

- `finance.card_owner_for(p_scope, p_entity_id)` (user) — `personal`, or a team/business the caller
  holds `manage_billing` on; returns the Customer id (if any), the caller's email (for Stripe, never
  stored) and a display name.
- `finance.record_processor_customer(p_scope, p_entity_id, p_customer_ref)` (user) — one Customer per
  owner; a racing second request gets the first.
- `finance.record_saved_card(owner_type, owner_id, pm_ref, brand, last4, exp_month, exp_year, created_by,
  make_default)` (processor) — writes the funding `payment_methods` row and its `saved_cards` display
  projection, linked; idempotent on (owner, payment method); the first card becomes the default. A card
  saved to a team / business / enterprise is recorded `is_business_card = true` (Decision #153): it
  can only arrive through `card_owner_for` (manage_billing on the entity), so it is the entity's own
  instrument — without this, the business-card rule refused every card a business added at checkout.

### Recurring deposits

- `finance.update_deposit_rule(p_rule, p_active DEFAULT NULL, p_amount_cents DEFAULT NULL, p_archive DEFAULT false)`
  → `finance.deposit_rules` (user, A13) — the only way to change a rule (clients hold SELECT only).
  Authority as `create_deposit_rule`: the personal wallet's owner, or `add_funds` on a shared one
  (`42501`). An archived rule is refused `55000`; archiving with another change `22023`. A change that
  can lead to a charge — a new amount, or resuming a paused rule — is the caller's consent:
  `created_by` becomes the caller and the card is re-checked as at creation (an active Stripe funding
  card of the wallet's owner or of the caller, else `42501` "this deposit charges another member's
  card", or `55000` when the card is gone; not an archived business or team, `55000`). Pausing and archiving
  stop charges and need no consent: the author is untouched. A resume clears `failure_count` /
  `last_error` and rolls a past-due `next_run_at` to one interval from now (missed periods are never
  charged); archiving sets `active = false`, `archived_at = now()`, final. Every change writes one
  `security.audit_logs` row (`deposit_rule.updated` / `deposit_rule.archived`, before/after in
  `metadata`); a no-op call writes nothing. `SECURITY DEFINER`, `search_path = ''`; `authenticated`.
  Probe `deposit_rule_authority.sql` §6–12.
- `finance.fn_deposit_rules_immutable()` (trigger function, every role) — see the column guards in
  [Policies.md](Policies.md).
- `finance.create_deposit_rule(p_wallet_id, p_amount, p_currency, p_interval, p_source_method_id)` (user)
  — `add_funds` on the wallet; not an **archived** business's wallet (`55000 business_not_active`,
  `org.fn_assert_business_not_archived`, Decision #248 (k) — a draft's is fine) or team's (`55000
  team_not_active`, `org.fn_assert_team_not_archived`, IW-M5), asked before `add_funds`; an ACTIVE Stripe
  funding card of the wallet's owner or the caller; the wallet's currency; an amount of at least the
  smallest card charge (£20, `fn_assert_min_card_payment`, Decision #764; `update_deposit_rule` asks the
  same of a new amount); first charge one interval
  from now; stamps `created_by`.
- `finance.fn_deposit_charge_target(p_rule)` (internal) — what a due run is charged to, re-authorised
  now: the author AS THEM, the card still active on a Stripe Customer, and — for a business or team
  wallet, asked before the author's `add_funds` — its owner not archived (`refusal` "Paused: this
  business is archived — …", Decision #248 (k); "Paused: this team is archived — …", IW-M5), so
  `claim_due_deposit_rules` pauses that rule (or cancels an unbound retry) and charges nothing.
- `finance.claim_due_deposit_rules(p_limit)` (processor, the scheduler) — `FOR UPDATE SKIP LOCKED`;
  re-authorises the author AS THEM; records the run as an inbound payment (key =
  `deposit:<rule>:<period>`, so a period is charged once); advances past `now()` — missed periods are
  SKIPPED, never charged in a burst; a rule whose card, author or authority is gone is paused. Each
  entry is `{ payment, rule_id, customer_ref, payment_method_ref, retry }`.
  **Unbound runs are retried, not lost.** It first re-offers (`retry = true`) every scheduled payment
  an earlier sweep claimed but never bound — `deposit_rule_id` set, `status = 'requires_payment'`,
  `provider_ref IS NULL` (the processor was unreachable, its answer was lost, or the sweep died
  between claim and charge) — as the SAME payment, so the fat service re-sends it under the same
  Stripe idempotency key `scheduled_deposit:<payment id>`: Stripe answers with the intent it already
  made or makes it now, and the period is charged exactly once instead of disappearing behind the
  advanced `next_run_at`. `updated_at` is the lease: a run is re-offered only after 15 minutes
  untouched, and re-offering stamps it (`FOR UPDATE SKIP LOCKED` on the payment row). A run older than
  23 hours (Stripe keeps a key for 24) is NOT re-sent — that could charge twice — but set `failed`
  ("could not be reached … within a day") with an `ops.log_entries` `error` row
  (`scope = 'finance.claim_due_deposit_rules'`, `client_id = 'deposit:<payment id>'`, `reason =
  'unbound_expired'`) asking a human to check Stripe for an intent with that `projective_payment_id`;
  no strike is counted. A run whose rule was stopped, or whose card / author / Customer no longer
  passes, is set `canceled` with the reason and a `warn` row (`reason = 'unbound_canceled'`). Index:
  `idx_inbound_payments_unbound_deposits` (partial).
- `finance.fn_deposit_charge_target(p_rule)` (internal, executable by no role) — the rule's
  re-authorisation shared by both paths above: author checked AS THEM (`add_funds`, card ownership),
  card `active`, Stripe Customer present. Returns `(customer_ref, payment_method_ref, refusal)`, exactly
  one of `refusal` or the two refs set.
- `finance.bind_scheduled_payment(p_payment_id, p_provider_ref, p_error)` (processor) — binds the
  off-session PaymentIntent, or fails the run; three consecutive failures pause the rule. Only a
  DETERMINISTIC refusal reaches the error branch (a declined card, `authentication_required`); a
  transient Stripe / network / idempotency-in-flight error leaves the run unbound for the retry above
  (`packages/backend/services/finance/scheduled-deposits.ts`).

### Income Smoother — `finance.set_income_smoother(p_currency, p_target_monthly_cents, p_enrol)` (user)

Enrolment needs `income_smoother_min_months` distinct months of earnings in the currency and
`income_smoother_min_volume_cents` of them (`PK403` otherwise); the fee is the current
`income_smoother_fee_bp`, captured on the row. Leaving is always allowed. The smoothing DISBURSEMENT
(buffering releases, paying the monthly figure, charging the fee) is not built — so nothing deducts
the fee yet.

### Verification + checkout

- `finance.my_verification_status()` (user) — the caller's KYC (status, tier, payout readiness, latest
  case) and the KYB of every business they belong to (`business_profiles` has no client read policy).
- `finance.ensure_purchase_wallet(p_owner_type, p_owner_id, p_currency)` (user) — the wallet a CARD
  checkout tops up before paying from it (the person's own, or an entity's with `spend`); created when
  missing.
- `finance.fn_payout_owner` gained scope `business` (`manage_billing`), and `finance.sync_payout_account`
  mirrors a business's verified Connect account onto `org.business_profiles.kyb_status` /
  `kyb_verified_at` / `kyb_provider_ref` — Connect onboarding IS the Level-3 KYB check.

| SQLSTATE | Meaning (added by `00001240`)                                   |
| :------- | :-------------------------------------------------------------- |
| `PA403`  | no verified payout account for this wallet                      |
| `PF402`  | the wallet does not hold enough, or the spend would reach money earmarked in pots (`earmarked:`) |
| `PK403`  | an earning gate (KYC / KYB) or the Income Smoother's eligibility |

### Key retention (`00001240` §8, audits/finance.md L8)

- `finance.fn_sweep_idempotency_keys(p_limit DEFAULT 10000)` → integer (scheduler) — deletes
  `finance.idempotency_keys` rows whose `expires_at` passed more than 30 days ago, in batches under
  `SKIP LOCKED`; a key with no `expires_at` is never swept. **Never** scope `stripe.webhook`: the
  Stripe event claims are the webhook's replay guard (Stripe redelivers for days, and an old event can
  be resent from the Dashboard; a missing claim would move its money again) and hold the outcomes
  `finance.v_ops_unledgered_payments` reads (`settlement_mismatch`, `business_archived`) until a human
  settles them. Their retention is the webhook delivery ledger's (`finance-model.md` §17, **Not built
  yet**). Registered by name as the daily job `finance-sweep-idempotency-keys` (`00005060`). Service role
  and scheduler only. Probe: `supabase/probes/finance_doors.sql` §7.

### Pots — earmarks inside the wallet (`00001240` §9, Decision #337, ruling M6)

A pot labels part of its wallet's own balance; the wallet's `balance_cents` stays the total and
nothing here writes `finance.transactions` or moves money between wallets. Every change of a pot's
balance is a `finance.pot_movements` row. Probe: `supabase/probes/wallet_pots.sql`.

- `finance.save_wallet_pot(p_wallet, p_id, p_purpose, p_name, p_auto_allocate_bp, p_goal_cents,
  p_archive DEFAULT false)` → jsonb (the pot row; user) — creates a pot (`p_id` NULL) or changes an
  active one, or archives it. Authority: `fn_can_manage_pots` (the owner of a personal wallet,
  `distribute` on a shared one), else `42501`. Under `pg_advisory_xact_lock(hashtext('pots:' ||
  wallet))` and the wallet row lock, Σ `auto_allocate_bp` over the wallet's other active pots plus
  this one must stay ≤ 10000 (`22023` `autoAllocateBp:` naming what is left). A NULL share keeps a
  pot's own; on a new tax pot it defaults to `security.platform_params.tax_pot_default_bp`, fitted into
  what the other pots leave, else 0. `name` 1–120 characters, `goal_cents` NULL or > 0, at most 40
  active pots per wallet (`PC409`). An unknown pot is `P0002`; an archived one `PC409`. Archive
  (`p_archive`): only at a zero balance (`PC409` naming what to move out first); sets
  `active = false`, `archived_at`; never deletes.
- `finance.move_pot_funds(p_pot, p_amount, p_direction)` → `{pot_id, balance_cents, available_cents}`
  (user) — `in` earmarks Available money (needs `fn_available_cents ≥ p_amount`, else `PF402`), `out`
  releases it (needs the pot's balance, else `PF402`). Same authority as a save (a stranger and an
  unknown pot both answer `42501`); an archived pot `PC409`; a non-positive amount or another
  direction `22023`. Locks the wallet, then the pot. One `move_in` / `move_out` movement by the caller.
- `finance.fn_available_cents(p_wallet)` → bigint (internal; in `00001200` beside `fn_wallet_debit`,
  because SQL functions created later read it) — the balance minus the active pots; NULL for no wallet. Read by `fn_wallet_debit`'s earmark rule, `move_pot_funds`, the simulator and
  the payout-schedule claim's Available (`fn_payout_schedule_available`).
- `finance.fn_is_income_reason(p_reason)` → boolean (internal, IMMUTABLE) — the earned-credit
  reasons: `escrow_release`, `team_split`, `team_finder_fee`, `fair_exit_release`, `product_sale`,
  `escrow_release_vault_retention`, `fair_exit_release_vault_retention`. The pending door refuses any
  other.
- `finance.fn_apply_pot_allocations(p_wallet, p_amount, p_reason, p_ref_table, p_ref_id)` → bigint
  (internal) — each active pot with `auto_allocate_bp > 0`, in `created_at` order, earmarks
  ⌊`p_amount` × bp / 10000⌋ of a credit that has just become Available; the dust stays Available, a
  zero amount writes nothing. Income reasons only (`22023`), keyed to the credit
  (`p_ref_table = 'transactions'`), so a second call for the same credit earmarks nothing (`ON
  CONFLICT` on `uq_pot_movements_allocation`). Returns the total earmarked. Called only by
  `fn_mature_pending_releases` and `fn_wallet_credit_pending`'s zero-day branch.
- `finance.fn_can_manage_pots(p_wallet)` → boolean (internal) — the doors' authority predicate. The
  wallet service mirrors it only to decide what it offers (`potActions`).

The recovery half lives in `fn_wallet_debit` ([Ledger primitives](#ledger-primitives-migration-0009)).

## ⚖️ Platform disputes (`00001260`, Decision #212)

A `finance.disputes` row contests ONE held escrow, one digital product line whose sale still clears
(FBP DB21), or a ticket's money on one stage, held or still clearing (`ticket_escrow`, PROJECTS EX2,
Decisions #548, #549; the doors below the product dispute's). Before #212 nothing ever moved one: a no-show
claim (`projects.claim_session_no_show`) opened a row, the session sweep refused to release the seat,
and no function, route or person could close it. The lifecycle is PRODUCT_MANAGEMENT §3.8; the
business rules are PRODUCT_SPEC §Dispute Resolution (the Evidence Vault, the cooling-off window, the
auditor, the session attendance audit). Distinct from a card **chargeback** (`finance.chargebacks`,
above). Grants: `00002510` `#region Disputes`. Params: `dispute_response_hours` (48),
`dispute_review_hours` (72, the review SLA), `dispute_dismiss_presence_pct` (80).

**The review SLA is a target, never a ruling** (Decision #212(c): the platform does not rule on money
without a human). Every door into `under_review` stamps `review_by = then + dispute_review_hours`; a
case past it stays held — the sweep writes an `ops.log_entries` `warn` row and tells every operator
(`dispute.review_overdue`), at most once a day per case, and moves nothing.

| Function | Door | What it does |
| :-- | :-- | :-- |
| `finance.fn_escrow_has_open_dispute(p_escrow_id)` → boolean | internal | THE live-dispute predicate (`open` · `awaiting_response` · `under_review`). Every release path asks it before paying out (`auto_release_session_escrow`'s three paths, the claim, the workspace's `claim_open`, and through `fn_assert_no_open_dispute` the ticket release, the fair-exit split and the seat forfeit — audits/finance.md L9). |
| `finance.fn_sitting_claim_dismissed(p_escrow_id, p_session_event_id)` → boolean | internal | Whether a claim on that sitting was dismissed (`resolved_release`) for the seat the escrow pays for: the ruling stands in for the attendance record the sitting lacks. Asked by `auto_release_session_escrow`, the workspace's `reviewable_sitting_id` and `projects.fn_cancel_terms`. Per escrow: a ruling on one seat says nothing about another's. |
| `finance.fn_dispute_context(p_dispute_id)` → TABLE | internal | The escrow's project, slug, owner (the respondent of record), the claimant and the sitting's title; for an order-line dispute (FBP DB21) the product's owner and owning team and the line's title. Also `subject_kind`, `order_line_id`, `owner_team_id`, and where each side follows the case (`claimant_href`, `respondent_href`: the project, or `/checkout/orders` and `/wallet/transactions`). |
| `finance.fn_dispute_party(p_dispute_id, p_user_id)` → text | internal | `claimant` (the opener), `respondent` (`projects.fn_is_session_host` — the owner or an active member of the owning team; on an order-line dispute the product's owner or an active member of its team) or NULL. An operator is not a party. |
| `finance.fn_dispute_review_by(p_from)` → timestamptz | internal | The review SLA a case gets as it enters `under_review`: `p_from + dispute_review_hours` (72). Called by `respond_to_dispute`, `escalate_dispute` and the sweep, so `ck_disputes_review_deadline` holds. Executable by no client role. |
| `finance.fn_dispute_attendance_audit(p_dispute_id)` → jsonb | internal | Reads time actually in the room from `scheduling.fn_room_presence`, and only people the room itself identified (not an email-only match): a dismissal needs both above the threshold, strictly. Its snapshot freezes the room's log as `timeline`, labelled by party, so a case names no third person and outlives the ledger's retention. The deterministic ruling on the sitting's logs: `pending` (not ended) · `refund` (`fn_session_presence` says `provider_no_show`) · `dismiss` (a tracked room shows the host AND the claimant each in the room ≥ `dispute_dismiss_presence_pct` of the sitting — webhook rows only, so a host's attestation cannot dismiss a claim against them) · `ambiguous`. Time in the room is the row's first-join → last-leave span clipped to the sitting. |
| `finance.fn_split_seat_escrow(p_escrow_id, p_bp)` → jsonb | internal | Divides one held seat escrow: the payee earns `p_bp` of the principal less the commission on that share (`fn_charge_escrow_fee`; pending credit, `escrow_release`), the payer gets the rest (`escrow_refund`) with the service fee on it (`service_fee_refund`, `trg_escrow_client_fee_exit`) — Fair Exit's arithmetic. `refund_minor` is the whole of what went back. Only while `held`. |
| `finance.fn_settle_dispute(p_dispute_id, p_outcome, p_bp, p_actor, p_notes)` → jsonb | internal | The ONE writer of a `resolved_*` status, under the dispute's then the escrow's row lock. `release` → `fn_release_seat_escrow`, except a whole-cohort seat escrow with sittings still ahead, which stays held for the session sweep (`settlement.deferred`). `refund` → `fn_refund_seat_escrow`. `split` → `fn_split_seat_escrow`. The seat follows through `projects.fn_settle_membership_state`. An escrow already `refunded` / `released` by another path is recorded as it settled (`settlement.by_fact`); a `disputed` (chargeback-frozen) one is refused `PS409`; a non-seat escrow is refused `PS409`. Notifies both parties `dispute.resolved`. `p_actor` NULL = the platform's audit. |
| `finance.fn_advance_dispute(p_dispute_id)` → `dispute_status` | internal | Moves an `open` case: runs the audit and rules (`refund` / `dismiss`, as the platform) or hands it to the respondent — `awaiting_response`, `respond_by = now() + dispute_response_hours`, `dispute.response_requested` to the owner. A running sitting leaves it `open`. |
| `finance.open_order_line_dispute(p_line_id, p_reason, p_statement, p_file_ids)` → jsonb | user | FBP DB21 (ruling M8; #470 (A)): a member of the buying account reports a downloaded digital product line (`not_delivered` · `defective`, a 1–4,000-char statement, up to ten of their own uploaded files) while the seller's earnings still clear. It opens an `order_line` dispute straight in `under_review` (with `review_by`), freezes the seller's clearing row (`on_hold`, `hold_dispute_id`) and tells the seller (`dispute.opened`). Refuses P0002 outside the account; 22023 for another reason or a bad statement; PO409 before any download (cancel instead), once cleared, once reported, once refunded, and for an order paid by conversion or on account. Returns `{dispute_id, status, line_id, held_minor, currency}`. |
| `finance.order_line_disputes(p_line_ids)` → TABLE | user (read) | For the order history: per digital product line the caller can see, `can_report` (what the door above checks, short of the statement) and the `dispute_status` of its report, if any. |
| `finance.fn_settle_order_line_dispute(p_dispute_id, p_outcome, p_actor, p_notes)` → jsonb | internal | A product dispute's ruling, from `fn_settle_dispute`: `refund` → `fn_refund_product_line` from the frozen row; `release` → the row back to `pending` (the maturation sweep clears it on its date, or at once if that has passed); a line refunded by another path → as it settled (`by_fact`); `split` → 22023. Tells both sides (`dispute.resolved`). |
| `finance.fn_ticket_escrow_side(p_escrow_id, p_user_id)` → text | internal | PROJECTS EX2: which side of a ticket's money a user is on — `payer` (the client person, or an active member of the paying client business: `can_review_project` asked of any user) or `payee` (the escrow's freelancer, or an active member of its team) — else NULL. |
| `finance.fn_ticket_dispute_escrows(p_dispute_id)` → uuid[] | internal | The escrows a ticket case contests: while held, every held escrow of the ticket on the stage (a paid revision's #167 included — the primitives settle a ticket whole) plus the one the case names; once released into the pending window, the escrows whose clearing rows it froze. |
| `finance.fn_dispute_offer_split(p_escrow_ids, p_bp)` → TABLE | internal | What a share of `p_bp` would move over those escrows — `payee_minor`, `fee_minor`, `refund_minor` (the service fee on it included) — so an offer's preview and its settlement agree (the TS mirror `disputeOfferSplit`, `packages/types/finance/disputes.ts`). Money still held is quoted by `fn_escrow_split_quote`; money already released is worked out from the position its release started at, never above the commission it was charged. |
| `finance.fn_ticket_has_live_dispute(p_ticket_id)` → boolean | authenticated (predicate) | Whether a ticket has a live case: what `projects.move_ticket`, `projects.claim_ticket` and `projects.fn_ticket_immutability_guard` (an invoker trigger, hence the grant) ask to refuse a move or claim (`PD409`, ruling 5, Decision #549), and the board's Disputed tag. |
| `finance.ticket_dispute_state(p_ticket_id)` → jsonb | user (read) | For the ticket view: the caller's side, the live case (`dispute_id`, `status`), the ticket's current stage, and `can_raise` with `window` (`held` · `pending`) — what `open_ticket_dispute` checks short of the statement, a business member's `hire` included. NULL for anyone who is neither side. |
| `finance.open_ticket_dispute(p_ticket_id, p_stage_id, p_reason, p_statement, p_file_ids)` → jsonb | user | PROJECTS EX2 (rulings 1, 2): either side raises a dispute on the ticket's money on one stage — held money while the ticket is in review or the stage submitted, or money released into the 7-day pending window with every clearing row still untouched, which it freezes (`on_hold`, `hold_dispute_id`). The client side through review authority (`hire` on a business), the freelancer side as the escrow's payee. Opens `awaiting_response` with `respond_by = now + dispute_response_hours` (ruling 4), the claimant's statement and up to ten own files, and tells the other side (`dispute.opened`). Refuses P0002 for anyone else (and a session engagement); 22023 for a reason outside 3–200 or a statement outside 1–4,000; PS409 before submission, once settled or cleared, or on a card-frozen payment; PD409 on a second live case. Freezes the case's Evidence Vault in the same transaction (`fn_freeze_dispute_vault`, PROJECTS EX3). Returns `{dispute_id, status, respond_by, window, amount_minor, currency, vault}`, `vault` being `{sha256, object_prefix, files: [{file_id, bucket, path}]}`: the files the service copies. Its eligibility checks are its own; the statement check and the raise are shared with the Fair Exit contest (`fn_assert_dispute_statement`, `fn_raise_ticket_dispute`, PM-WP4a). |
| `finance.fn_assert_dispute_statement(p_reason, p_statement, p_file_ids, p_uid)` → void | internal (no grant) | A ticket-case raise's statement and evidence: a reason of 3–200 characters, an account of 1–4,000, at most ten files, each the claimant's own uploaded file (22023 otherwise). Called by `open_ticket_dispute` and `projects.contest_fair_exit`. |
| `finance.fn_raise_ticket_dispute(p_ticket_id, p_stage_id, p_escrows, p_side, p_window, p_reason, p_statement, p_file_ids)` → jsonb | internal (no grant) | The raise itself (PROJECTS EX2's body, shared with the Fair Exit contest, PM-WP4a, Decision #594): PD409 on a second live case on the same money; the `ticket_escrow` case `awaiting_response` with `respond_by = now + dispute_response_hours`, the first escrow named; the clearing rows frozen when `p_window = 'pending'`; the claimant's statement and files; the Evidence Vault frozen; the respondent told (`dispute.opened`). Returns what `open_ticket_dispute` returns. |
| `finance.fn_dispute_vault_manifest(p_dispute_id)` → jsonb | internal (no grant) | PROJECTS EX3 (#548 (6)): a ticket case's Evidence Vault manifest, NULL for any other kind: `version` 2 (PROJECTS CH1, Decision #562); `dispute` (id, kind, reason, claimant side, opener, raised at); `ticket` and `stage`, each row as it stands (the terms at raise); the contested `escrows` (`fn_ticket_dispute_escrows`); the ticket's `history`; every `submissions` row on the ticket and stage, with its notes, description and `files` (`files.items`: name, mime type, size, `content_hash` + `hash_algo`, bucket and path); the `messages` of every `comms.project_channels` room on the stage (each one's current body, a deleted one's empty, `edited_at`, `deleted_at`, and its `revisions` from `comms.message_revisions` in order: `action`, `authored_at`, `revised_at`, `revised_by` and `body_sha256`, never the words, which only operators read through `comms.get_message_revisions`). jsonb, so its text is canonical. |
| `finance.fn_freeze_dispute_vault(p_dispute_id)` → jsonb | internal (no grant) | Writes the vault row: the manifest, `sha256` = hex SHA-256 of `manifest::text` (UTF-8; `pg_catalog.sha256`, no extension), `object_prefix = 'vault/{dispute_id}/'`, `pending`. Returns `{sha256, object_prefix, files}`, every distinct file the submissions name. Called only by `fn_raise_ticket_dispute` (an `open_ticket_dispute` raise or a Fair Exit contest). |
| `finance.mark_dispute_vault_ready(p_dispute_id)` → text | service_role | The dispute service's word that every file sits under the prefix in the `evidence` bucket (`DisputeBackendService`, after `copyObject`): `pending` → `ready`, idempotent; returns the status, NULL for no vault. No client can claim the bytes were copied. |
| `finance.get_dispute_vault(p_dispute_id)` → jsonb | user (read) | The vault for its reader: a party (`fn_dispute_party`) reads `{dispute_id, role, status, sha256, created_at, manifest}`; an operator (`security.is_admin()`) the same with `object_prefix` (the raw snapshot); NULL for anyone else and for a case with no vault. |
| `finance.propose_dispute_offer(p_dispute_id, p_payee_share_bp, p_note)` → jsonb | user | Ruling 3: a party to a live ticket case (`awaiting_response` or `under_review`) offers the freelancer's share, 0–10,000 bp, with an optional note (≤ 1,000). The newest offer stands; the other side is told (`dispute.offer_made`). Returns the offer and what it would move. Not a party → P0002; another kind → 22023; closed → PS409. |
| `finance.accept_dispute_offer(p_offer_id)` → jsonb | user | The other side from the proposer accepts the standing offer (a client-side business member needs `hire`); the case settles at once through `fn_settle_ticket_dispute` with no operator (`resolved_by` NULL, `settlement.offer_id`). Own side → 42501; replaced or already accepted, or the case closed → PS409. |
| `finance.fn_settle_ticket_dispute(p_dispute_id, p_outcome, p_bp, p_actor, p_notes, p_offer_id)` → jsonb | internal | The ticket case's settlement, from a ruling (`fn_settle_dispute`) or an acceptance. Closes the case FIRST (the ticket primitives refuse while it is live, DB3), then: **held** — a release pays the stage's held escrow (`fn_release_ticket_escrow`) and accepts the pending submission, the ticket left for the client to move on (moving on holds the next stage's money); a refund (`fn_refund_ticket_escrow`) or a split (`fn_fair_exit_release`) ends the ticket `cancelled`, as a Fair Exit does (#198); **pending** — a release returns the frozen rows to clearing at their own dates; a refund or split takes back what the freelancer is no longer due from each row in proportion, floored, the remainder from the rows taken last, and credits the client that plus the commission no longer earned (`fn_return_released_share`, which records it in `commission_returned_cents`; `fee_returned_minor`, a `fees_escrows` term of `finance.v_conservation_identity`) as `escrow_refund`, and their own service fee on it as `service_fee_refund` (Decision #764); **by fact** — closes as the money settled. Records `settlement` once in the same transaction (the immutability trigger allows exactly that), tells both sides. A contested Fair Exit's windows (`projects.fair_exit_windows`, Decision #594) settle with it (`settled_by = 'dispute'`). `SET search_path = public, pg_catalog` (it writes `projects.tickets`, whose triggers resolve enums through the caller's path). |
| `finance.respond_to_dispute(p_dispute_id, p_statement, p_file_ids)` → jsonb | user | A party files a statement (1–4,000 chars) with up to ten of their OWN `uploaded`, undeleted `files.items` as evidence (`dispute_messages` + `dispute_evidence`). The respondent's statement on an `awaiting_response` case → `under_review` (`responded_at`, `escalated_at`, `review_by`, `dispute.escalated` to both). Not a party → `P0002`; resolved → `PS409`. |
| `finance.escalate_dispute(p_dispute_id)` → jsonb | user | Either party sends an `awaiting_response` case to an auditor early (stamping `review_by`). Idempotent on `under_review`; `open` → `PS409` (the audit has not run). |
| `finance.get_dispute(p_dispute_id)` → jsonb | user | The case as a party or an operator may see it (NULL otherwise): status, role, deadlines (`respond_by`, `review_by`), audit, settlement, the money at stake, the sitting, every statement with its files' metadata, and `can_respond` / `can_escalate` / `can_resolve`. A ticket case's money carries `fee_terms` (`fn_fee_terms`) and `escrows` (`amount_minor`, `client_fee_minor`, `position_minor`, and `charged_fee_minor` once released), what an offer's preview needs (Decision #764); the pair's position is told to the two parties and an operator only. `vault` (PROJECTS EX3): a ticket case's Evidence Vault `{status, sha256, created_at}`, else NULL. `agreed_terms` (Decision #522): when the disputed engagement was bought on a custom quote (its escrow's or project's `order_lines.quote_offer_id`), the offer's canonical terms, `terms_hash`, `terms_intact` (re-hashed now) and when it was accepted and paid for, else NULL. For an operator alone, `room`: whether the provider confirmed a link was not enough to get in (`guarded`) and `scheduling.fn_room_unmatched`, read live because a Meet or Teams record lands after the audit froze (Decision #392). |
| `finance.list_disputes_for_review(p_status)` → jsonb | operator | The operator queue (`/admin/disputes`, `GET /api/finance/disputes`). `security.is_admin()` only, else `42501` (the page answers 404). `{items, counts}`: every live case — or those in one live status (anything else `22023`) — oldest-due first (`under_review` by `review_by`, `awaiting_response` by `respond_by`, `open` by `created_at`), ≤ 200, each with status, kind, reason, `opened_at` / `respond_by` / `escalated_at` / `review_by`, `overdue`, the money held, the project and sitting, the claimant and respondent (name · handle) and the statement / evidence counts; `counts` (`open` · `awaiting_response` · `under_review` · `overdue`) over the whole live set. |
| `finance.resolve_dispute(p_dispute_id, p_outcome, p_payee_share_bp, p_notes)` → jsonb | operator | `security.is_admin()` only (`ops.admin_users`), else `42501`. `release` · `refund` · `split` (share 1–9,999 bp); reasons (3–2,000 chars) required — they are shown to both parties. Final. |
| `finance.sweep_disputes(p_now)` → jsonb | scheduler | `finance-dispute-sweep` (`7,22,37,52 * * * *`): (a) closes live disputes whose escrow already settled; (b) audits `open` claims once their sitting ends; (c) auto-escalates `awaiting_response` past `respond_by` → `under_review` (`review_by = p_now + dispute_review_hours`, `dispute.escalated`); (d) the review SLA: an `under_review` case past `review_by` is NOT ruled — one `ops.log_entries` `warn` row (`client_id = dispute:review_overdue:<id>`, scope `finance.sweep_disputes`) and `dispute.review_overdue` to every `ops.admin_users` operator, at most once a day per case (`review_alerted_at`), plus a `WARNING`. Returns `{closed, audited, escalated, overdue}`. Service role may run it by hand. |
| `finance.fn_dispute_records_immutable()` | trigger | `BEFORE UPDATE OR DELETE` on the five dispute tables (+ `BEFORE TRUNCATE` on `disputes`): nothing is deleted, statements and evidence never change, an offer is only ever stamped accepted once, a vault only ever moves `pending` → `ready` with its manifest and hash unchanged (PROJECTS EX3), a resolved dispute is final — for every role — except that a ruling's own transaction may write its NULL `settlement` once, nothing else changing (a ticket case records what moved after its money doors ran). |
| `finance.fn_guard_evidence_file()` | trigger | `BEFORE UPDATE OF deleted_at ON files.items`: a file filed in a LIVE dispute cannot be soft-deleted (`PS409`); after the ruling it is the owner's again. |

Probe: `supabase/probes/ticket_dispute.sql` (PROJECTS EX2: raise by each side, a stranger and a
duplicate refused, the move and claim freeze, offers — own and replaced refused, an accepted split —
the release and refund rulings, the pending-window freeze and split with its fee given back, money
conserved in every scenario), `supabase/probes/dispute_vault.sql` (PROJECTS EX3: the raise writes a
pending vault whose hash is the manifest's, a second read and a later edit leave it as frozen, a
stranger reads nothing while each party and an operator read theirs, the manifest is never changed or
deleted and the ready stamp is once and idempotent), `supabase/probes/dispute_resolution.sql` (59 checks — every audit ruling, the respond →
review → operator split / refund / release paths, auto-escalation, settled-by-fact, per-sitting
escrow, evidence access and immutability, the workspace fields, grants) and
`supabase/probes/dispute_review_queue.sql` (30 checks — every door into review stamps `review_by`, the
CHECK, the operator queue's gate / order / filter / counts, the overdue alert that never rules and
repeats at most daily, grants).

## 📊 Public metrics (`00001265`, Decision #277)

### `finance.public_metrics()` → jsonb (service role)

The public site's live platform figures (`/about`, the landing page; read by `PublicMetricsService`,
cached an hour). `SECURITY DEFINER`, `STABLE`, `search_path = ''`; EXECUTE revoked from `PUBLIC`,
`anon` and `authenticated` and granted to `service_role` only (`00002510` `[about_metrics]`).
**Aggregates only** — no row of any table is returned — and the publication threshold is applied
HERE, each figure by its OWN count: a figure resting on fewer than
`security.platform_params.public_metrics_min_n` rows comes back `NULL` together with its count. The
per-currency parts of the protected total are gated by the total's count only — they reach the
service role alone, and the public payload carries only one converted total, floored to two
significant figures (`coarsenPublishedTotal`).

| Key | Meaning |
| :-- | :-- |
| `as_of` | `now()` of the read. |
| `min_n` · `min_n_configured` | The threshold: the param when it is a number ≥ 1 (floored, capped at int4), else the literal 10 with `min_n_configured = false`. |
| `platform_fee_bp` | The `platform_fee_bp` param (the first bracket's rate, never a negotiated one); `NULL` when missing or not an integer 0–10,000. |
| `fees` | The published schedule in the base currency (Decision #764): `{currency, tiers, min_fee_minor, client_fee_bp, client_fee_cap_minor}`, from `platform_fee_tiers`, `min_platform_fee_minor`, `client_fee_bp` and `client_fee_cap_minor`. `NULL` when that currency has no brackets. |
| `base_currency` | The `base_currency` param, upper case; `NULL` when not a three-letter code. |
| `protected_count` · `protected_by_currency` | Escrows whose status is `held` · `reserved` · `disputed` · `released`, and `[{currency, amount_minor}]` of their `amount_cents` per upper-cased currency. `refunded` is left out (refunded money can be escrowed again). Never summed across currencies. |
| `stages_delivered` | `projects.project_stages` with status `approved` or `paid`, all time (archived included), in a non-personal project, with at least one escrow `released` to a payee — money evidence, because the project owner may write a stage's own `status` / `completed_at`. |
| `approval_count` · `median_funding_to_approval_hours` | Over the same delivered stages: hours from the stage's first released escrow's `created_at` to its last release (`max(released_at)`, stamped by the release doors; the stage's `completed_at` only when no released escrow carries one); the count of such stages and their `percentile_cont(0.5)`. |

Zod: `PublicMetricsAggregateSchema` (`@projective/types/marketing`). The service converts a
multi-currency total into `base_currency` through `FxService` and withholds it if any currency has no
rate. Probe: `supabase/probes/public_metrics.sql` (grants and definition, every threshold fallback,
an independent recomputation of each figure, a refund lowering the protected figure by exactly its
amount, a self-declared paid stage not counted, nothing below the threshold, malformed params).

## Under-18 accounts (Decision #208)

`finance.record_payout_account` asserts an adult (`org.fn_assert_adult`, `PM403`): a Stripe connected
account needs an account holder of 18 or over. Every other money door already refuses a minor
(Decision #190).

## 💱 Paying in one's own currency (Decision #435)

A buyer pays in their own billing currency; escrow is still held, released and paid out in the
seller's. The design is **Quote → Convert → Hold**: one locked quote per checkout, card lock or wallet
funding converts the payer's money into their OWN wallet in the seller's currency, and the existing
single-currency doors (`fn_hold_ticket_escrow`, `fund_stage`, `fund_ticket`, `fund_paid_revision`,
`fn_confirm_seat`, `fn_book_session_slot`, the reservations) hold from that wallet unchanged.
Automatic holds (a claim, the Chain Reaction, the auto-fund queue) never convert. Switched off by
`security.platform_params.fx_checkout_enabled` (false) until counsel and a live rate feed (the feed's
door, job and vendor adapter are built, FBP DB17, below; Open Exchange Rates, #573, until its key is set).

### Arithmetic (`00001200`)

- **`finance.fn_currency_exponent(p_currency)` → integer** (IMMUTABLE): 0 for BIF CLP DJF GNF ISK JPY
  KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF, 3 for BHD IQD JOD KWD LYD OMR TND, else 2 (FBP DB8 step 4's
  list).
- **`finance.fn_fx_quote_minor(p_to_minor, p_from_currency, p_to_currency, p_from_rate, p_to_rate,
  p_spread_bp, OUT principal_minor, OUT spread_minor, OUT from_minor)`** (IMMUTABLE): principal =
  `⌊to_minor × r_from × 10^e_from ÷ (r_to × 10^e_to)⌋` in exact integer arithmetic on the base rates'
  ten decimal places; margin = `⌊principal × spread_bp ÷ 10000⌋` (Decision #187); charge = their sum.
  Vectors pinned by `supabase/probes/fx_rounding_parity.sql`, mirrored in TS.
- **`finance.fn_fx_refund_minor(p_refund_minor, p_escrow_minor, p_source_minor)`** → bigint
  (IMMUTABLE): a whole refund returns `p_source_minor` exactly; a partial one
  `⌈refund × source ÷ escrow⌉`, capped at `p_source_minor` (rounded in the payer's favour).

### Ledger primitives with a snapshot (`00001200`)

- **`finance.fn_wallet_credit_fx(…, p_fx_base, p_fx_rate, p_fx_as_of)`** /
  **`finance.fn_wallet_debit_fx(…)`**: the full credit and debit bodies, stamping the row's FX snapshot
  when `p_fx_rate` is set. `fn_wallet_credit` / `fn_wallet_debit` (signatures unchanged) delegate with
  no snapshot. The voluntary debit list gains `fx_conversion` and `fx_spread`. Internal.

### The quote doors (`00001240`, Decision #730)

**`finance.fn_price_fx_conversion(p_owner_type, p_owner_id, p_from_currency, p_to_currency, p_to_minor,
p_purpose, p_ref_table, p_ref_id)` → jsonb** (STABLE, internal): the one pricing both doors below use,
so a preview and the lock it precedes cannot drift. Writes nothing. The caller pays for the
account: themselves; a member who can spend for an entity's basket (`fn_can_manage_basket`); or a
funder of the project (`projects.fn_can_fund_project`) whose payer is the account. A checkout names its
basket, a card lock or a wallet funding its stage, ticket or revision. Refusals, before anything is
written: `PX503 fx_unavailable` (switched off), `PX422 currency_not_settled` (either currency outside
`settlement_currencies`, Decision #423), `PX500 fx_spread_not_configured` (no margin, or outside
0–2000 bp), `PX503 fx_rate_unavailable` / `PX503 fx_rate_stale` (a rate older than
`fx_rate_max_age_hours` market hours: `finance.fn_fx_market_hours(p_from, p_to)` → numeric, STABLE,
internal, `00001240`, Decision #577, counts the elapsed time less every weekly closure, Friday 22:00 to
Sunday 22:00 UTC; probe `fx_market_age`, mirrored by `fxMarketAgeMs`), `22023` (same currency, nothing to convert, too small to convert), `42501`
(not the caller's account), `PK403 not_funder`. The margin is the higher of the two currencies'
`fx_spread_bp`. Answers the quote row's fields without `id` / `created_at` (`owner_type`, `owner_id`,
`purpose`, `ref_table`, `ref_id`, `from_currency`, `to_currency`, `to_minor`, `principal_minor`,
`spread_bp`, `spread_minor`, `from_minor`, `from_rate`, `to_rate`, `mid_rate`, `rate_as_of`,
`rate_provider`, `created_by`, `expires_at`). The service picks `p_from_currency` (the billing
country's currency, or the listing's when the buyer declines the conversion), so the database holds no
country map. "Switched off" is `finance.fn_fx_checkout_enabled()` below.

- **`finance.preview_fx_conversion(…the same eight…)` → jsonb** (user door, `authenticated`, STABLE):
  that answer, writing nothing. Every `GET` that shows a converted charge prices through it (the
  checkout session, a stage's and a paid revision's funding); the figure is indicative
  (`CheckoutFxQuote.indicative`) until the person's commit locks it.
- **`finance.quote_fx_conversion(…the same eight…, p_expected_from_minor bigint DEFAULT NULL)` →
  jsonb** (user door, `authenticated`): prices through it and writes one `finance.fx_quotes` row,
  usable for `fx_quote_ttl_minutes`. Called only by the person's commit `POST`, in the same request as
  the charge (the checkout order, wallet funding, the card payment's begin, the paid revision). With
  `p_expected_from_minor` (the charge they confirmed), a figure that moved refuses `PC409
  price_changed` (DETAIL `{reason, amount_minor, expected_minor, currency, to_minor, to_currency}`) and
  writes nothing, so the dialog restates it for a second press (Decision #574's pattern). Probe
  `fx_quote_preview`.

**`finance.fn_dev_fx_checkout()` → text** and **`finance.fn_fx_checkout_enabled()` → boolean**
(`00001240`, internal, Decision #436): the switch as one request sees it. The first reads the Dev
Context Switcher's `x-pj-dev-fx-checkout` request header (`on` · `off` · NULL), which the app sends
only in development. The second is `fx_checkout_enabled` unless that header says otherwise: `off` is
honoured from any caller (it refuses only its sender); `on` loosens the gate, so it counts only where
`security.platform_params.dev_overrides_honoured` is true, which only the local seed world sets
(`supabase/seeds/07_finance.sql`). Probe `fx_quote_guards.sql` §6.

### Execution, stamping, refunds (`00001240`, `00001200`)

- **`finance.fn_execute_fx_quote(p_quote_id, p_from_wallet, p_ref_table, p_ref_id, p_honour_expired
  DEFAULT false)` → `finance.fx_conversions`** (internal): debits the source wallet `fx_conversion`
  (principal) and `fx_spread` (margin) and credits the account's wallet in the target currency
  `fx_conversion` (`to_minor`), all stamped, writes the `purchase` row and records the quote's use.
  `PC409 quote_used:` / `PC409 quote_expired:` (unless `p_honour_expired`, for a card payment started on
  it), `PF402` when the source cannot cover it, `22023` for a wallet that is not the account's.
- **`finance.fn_stamp_escrow_fx(p_conversion_id, p_escrow_ids)` → integer** (internal): stamps the
  escrows a purchase funded with its snapshot and each one's exact cost (largest remainder).
- **`finance.fn_refund_escrow_to_payer(p_escrow_id, p_amount, p_reason)` → bigint** (internal): every
  refund door's credit to the payer: `fn_refund_ticket_escrow`, `fn_refund_ticket_reservations`,
  `fn_fair_exit_release` (`00001200`), `fn_refund_seat_escrow` (`00001155`), `fn_split_seat_escrow`
  (`00001260`) and the lost-chargeback refund in `record_dispute_closed` (`00001240`). An unconverted
  escrow is credited in its currency, as before; a converted one is credited to the conversion's
  source wallet in the payer's currency at its pinned figure (`fn_fx_refund_minor` on the whole hold,
  `hold_total_cents`), recorded as an `unwind`, never passing through the escrow
  currency's wallet; capped at what the escrow's earlier unwinds left, so a bonus refund, the service
  fee's and the
  amount's refund together return exactly what it cost (FBP DB13, Decision #764). Before the credit, the order line the
  escrow was bought on records the refund in the escrow's currency (`fn_record_order_line_refund`,
  FBP DB19, below). Returns what was credited.
- **`finance.fn_carry_spend_cover(p_from_wallet, p_to_wallet, p_to_amount)`** (`00001210`, internal):
  moves the business spend gate's transaction-local cover from the wallet a conversion drew on to the
  one it paid into, so the holds beneath count the buyer's envelope once, on the money that left.

### The doors that convert

- **`place_wallet_order(…, p_fx_quote_id)`**: the quote must be the basket owner's `checkout` quote for
  this basket pricing exactly the order's net (`PC409 quote_invalid:` / `price_changed:`); the spend
  gate counts the quote's charge on the source wallet; the conversion runs; the order is paid from the
  target wallet; every escrow it held is stamped; `orders.fx_conversion_id` names it.
- **`begin_card_payment(…, p_fx_quote_id)`**: an escrow lock's quote must be the caller's `escrow_lock`
  quote for that stage, ticket or revision, charging exactly `p_expected_amount` in `p_currency` and
  delivering exactly what the lock holds (`PC409`); the payment is credited to the payer's wallet in
  the quote's currency. A top-up refuses a quote (`22023`).
- **`attach_checkout_order`** accepts `fx_quote_id` in the checkout (a uuid): the basket's `checkout`
  quote, charging exactly the payment in its currency and delivering the order's (`checkout.currency`).
  Stored in the checkout jsonb and on `inbound_payments.fx_quote_id`.
- **`settle_card_payment`**: an escrow lock with a quote gates, executes (honoured past expiry), carries
  the cover, then locks and stamps, all inside the lock's subtransaction (a refused lock rolls the
  conversion back; the money stays in the payer's wallet). A checkout with a quote places the order with
  `p_expected_minor` = the quote's `to_minor` and the quote.
- **`finance.fund_with_conversion(p_fx_quote_id, p_project_id, p_stage_id, p_ticket_id DEFAULT NULL,
  p_revision_id DEFAULT NULL, p_legal jsonb DEFAULT NULL)` → jsonb** (user door, `authenticated`): the
  wallet route of `fund_stage` / `fund_ticket` / `fund_paid_revision` from the payer's own currency.
  The caller's `funding` quote must price exactly what the door holds (`fn_stage_funding_need`, the
  ticket's whole hold in its stage, the round's price and its service fee; `PC409`), and a stage is funded at the quote's `to_minor`
  (`fund_stage`'s `p_expected_minor`), which fund_stage checks again once it has locked the tickets
  (FBP DB14); gate, execute, carry, fund, stamp in one
  transaction, then ask for the Escrow Terms (`org.fn_require_legal_acceptance`, `PN409`
  `legal_acceptance_required` until accepted, Decision #534). Returns the door's answer plus
  `fx_conversion_id`, `charge_minor`, `charge_currency`.
- **`place_on_account_order(…, p_fx_quote_id)`**: see above.

### Billing, statements, auto-fund, reconciliation

- `fn_generate_consolidated_invoice` invoices a converted escrow in the currency the business paid in
  (`fx_conversions.from_currency`) at its `fx_source_minor`, with its own amount, currency, rate and date
  on the line; its fee line likewise, truncated. No invoice is issued in the escrow's currency for it.
- `fn_generate_statement` counts `fx_spread` among the fees.
- `fn_wallet_watch` does not drain the auto-fund queue on an `fx_conversion` credit: a conversion is
  bound to the purchase that made it. Nor on a card top-up made for a purchase (Decision #437).
- `fn_reconcile_wallets` also logs every row of `finance.v_fx_conversion_reconciliation`.

### Triggers

`finance.fn_fx_conversions_append_only()` and `finance.fn_fx_quotes_guard()` (`00001240`), bound in
`00001830`: conversions refuse UPDATE / DELETE / TRUNCATE; a quote refuses every change but recording
its use once (`PL403`).

Probes: `fx_rounding_parity`, `fx_quote_guards`, `fx_checkout_conversion`, `fx_card_settlement`,
`fx_refund_pinning`, `fx_invoice_billing_currency` (each asserts both reconciliation views are clean).

### Converting between one's own wallets (`00001240`, FBP DB18; Decision #337 ruling M5 (c), (d))

An account converts its own Available money into its own wallet in another currency, at mid-market
less the disclosed margin (#435 (C): `fx_spread_bp`, the higher of the two currencies'), paid by whoever
converts. Behind the same switch as #435's purchases, `finance.fn_fx_checkout_enabled()`, so it stays
off until counsel answers #435 (a), and the Dev Context Switcher's `fxCheckout` axis reaches it.

- **`finance.fn_fx_own_conversion_minor(p_from_minor, p_from_currency, p_to_currency, p_from_rate,
  p_to_rate, p_spread_bp, OUT spread_minor, OUT principal_minor, OUT to_minor)`** (IMMUTABLE, internal):
  the sell-side mirror of `fn_fx_quote_minor`. Margin = `⌊from × bp ÷ (10000 + bp)⌋` (out of the amount
  sent, so never more than `bp` of the principal; Decision #187), principal = from − margin, received =
  `⌊principal × r_to × 10^e_to ÷ (r_from × 10^e_from)⌋`. Mirrored by `ownConversionMinor`
  (`packages/types/finance/conversion.ts`), pinned to the probe's vectors.
- **`finance.fn_price_own_wallet_conversion(p_from_wallet, p_to_currency, p_amount)` → jsonb** (STABLE,
  internal): the one pricing both doors use. The caller must own a personal wallet or hold `distribute`
  on a team, business or enterprise vault (`42501`); a business or enterprise must be verified
  (`PK403 kyb_required`). Refusals: `PX503 conversion_not_priced` (switched off), `PX422
  currency_not_settled`, `PX500 fx_spread_not_configured`, `PX503 fx_rate_unavailable`, `PX503
  fx_rate_stale` (older than `fx_rate_max_age_hours` market hours; never convert on a stale rate),
  `22023` (no amount, the same currency, too small to convert), `P0002` (no such wallet). Answers
  `{from_wallet_id, owner_type, owner_id, from_currency, to_currency, from_minor, principal_minor,
  spread_bp, spread_minor, to_minor, mid_rate, rate_as_of, rate_provider, available_minor}`
  (`available_minor` = `fn_available_cents`, the balance less active pots).
- **`finance.preview_own_wallet_conversion(p_from_wallet, p_to_currency, p_amount)` → jsonb** (user
  door, `authenticated`): that answer, writing nothing, so the dialog states the margin, rate, rate date
  and amount received before the commit. **Age gate:** a caller under 18 is refused `PM403` first
  (`org.fn_assert_adult`, Decision #190), so a 13–17 account straight through PostgREST is priced
  nothing, as the route's `isRestricted` refusal already says.
- **`finance.convert_between_own_wallets(p_from_wallet, p_to_currency, p_amount,
  p_expected_receive_minor, p_idempotency_key)` → jsonb** (user door, `authenticated`). **Age gate:** a
  caller under 18 is refused `PM403` right after the sign-in check (`org.fn_assert_adult`, Decision
  #190), before the attempt key, the wallet or the price is read: the route's `isRestricted` claim is not
  the gate (O·Q9 step 6). Then it prices again
  under both wallets' locks (taken in id order; the target is `fn_ensure_wallet`'d for the same owner),
  then refuses `PC409 rate_changed` (DETAIL `{to_minor, to_currency, from_minor, from_currency,
  mid_rate, rate_as_of}`) when the amount received is no longer `p_expected_receive_minor`. A business or
  enterprise vault passes `fn_assert_business_spend` (active, KYB, the mover's envelope and the approval
  threshold, bound to the target wallet); a team or enterprise vault the member's spending limit (`PA403`);
  `PF402` when the balance does not cover it, and `fn_wallet_debit_fx`'s `PF402 earmarked` when it would
  reach pot money. One transaction: one `own_wallet` row in `finance.fx_conversions`, the principal
  (`fx_conversion`) and the margin (`fx_spread`) debited from the source and `to_minor` (`fx_conversion`)
  credited to the target, every leg stamped `fx_base` (the source currency) · `fx_rate` (`mid_rate`) ·
  `fx_as_of`; a vault also gets a `ledger_audit` `transfer` row. Idempotent on the attempt key (8–120
  characters, scope `fx_convert:<uid>`): a replay answers the first result with `replayed: true` and
  moves nothing; the key reused for another request refuses `22023`. Answers `{conversion_id,
  from_wallet_id, to_wallet_id, from_currency, to_currency, from_minor, principal_minor, spread_bp,
  spread_minor, to_minor, mid_rate, rate_as_of, replayed}`.

The conservation identity needs no new term: its FX terms read every `fx_conversions` row (`out_fx`,
`fees_fx`, `in_fx`). `v_fx_conversion_reconciliation` checks the three legs, and
`finance.v_fx_own_conversion_net` (Tables.md) is the treasury's per-currency read. Probe
`wallet_conversion.sql`.

### The daily rate feed (`00001200`, Decision #337, ruling M5 (f); Decision #471; FBP DB17)

`finance.fx_rates` has two writers: the seed floor (`00005050`, provider `seed`, dated 2026-08-01) and
this door. A feed is recorded whole or not at all, because these rates price conversions inside
purchases (#435): a partial or malformed feed would mis-price a charge.

- **`finance.fn_fx_feed_currencies()` → text[]** (STABLE, internal): the currencies a feed must quote,
  the quotes the seed floor holds against `base_currency`: the 12 display currencies
  (`DISPLAY_CURRENCIES`; `packages/types/finance/fx-feed.contract.test.ts` pins the two together).
- **`finance.record_fx_rates(p_provider, p_as_of, p_rates, p_failure DEFAULT NULL)` → jsonb** (VOLATILE
  definer, service role only; `FxService.refreshRates` from `POST /api/finance/cron/fx`). `p_rates` maps
  each of those currencies to its rate against the base as a JSON **string**, a plain decimal of at most
  ten integer and ten fractional digits (the column's `numeric(20, 10)`, so what is stored is what the
  provider quoted), greater than zero, and exactly 1 for the base. It inserts every rate at `p_as_of`
  `ON CONFLICT (base, quote, as_of) DO NOTHING` and writes one `metric` row (scope `finance.fx`), returning
  `{recorded, quotes, provider, as_of, replay}`; a replay records nothing new. Otherwise it records
  nothing and writes one `error` row (scope `finance.fx`, client id `fx:<provider>:<reason>`), which the
  `finance.%` alert rules send (`00005065`), returning `{recorded: 0, refused, currencies, provider,
  as_of}`. Reasons: `provider_invalid` (not a slug, or `seed`), `feed_unavailable` (no rates),
  `as_of_missing`, `as_of_in_future`, `rates_invalid` (not an object), `currencies_unknown` (no seed
  floor), `currency_missing`, `currency_unexpected`, `rate_invalid` (each naming its currencies), and
  any snake_case `p_failure` the service found first (`feed_not_configured`, `fetch_failed`,
  `http_error`, `body_invalid`, `base_invalid`, or its own check's reason), which wins over every check
  here. The last rates stand, and age past `fx_rate_max_age_hours` market hours into the stale mark.
- **Job:** `finance-fx-hourly` (`00005060`), an http job on `FINANCE_CRON_SECRET`, hourly at :23
  (Decision #577; daily at 16:23 before), registered only where the door exists. A run that finds the
  vendor's same `timestamp` records nothing (a replay).

Probe: `fx_feed` (a full feed records 12 rows exactly as quoted; a replay records nothing; every refusal
records nothing and leaves its error row; the grants). The provider is Open Exchange Rates (#573;
`openExchangeRatesFeed`, test `fx-feed.test.ts`); while `FX_FEED_URL` or `FX_FEED_API_KEY` is unset,
`configuredFxFeed` answers `null` and each run logs `feed_not_configured`.

## Paid promotions (`00001280`, Decision #770)

Built and switched off (`promo_paid_enabled`). The rules and numbers are `finance-model.md` §16.10; the
promotion itself is [marketplace](../marketplace/Functions.md). Escrow is never involved.

- **`finance.fn_reserve_promotion_budget(p_team, p_user, p_amount, p_title)` → uuid** (internal to
  `marketplace.promote_listing`): sets the whole budget aside in a `promotion` pot on the seller's GBP wallet
  and returns the pot. Available money only. Refusals: `PF402` less than that is Available · `42501` the
  caller may not spend the team's money (`spend` on its wallet).
- **`finance.fn_settle_promotions(p_limit DEFAULT 500)` → jsonb** (`service_role`; job
  `finance-promotion-settle`, daily 03:11): charges each promotion's clicks older than
  `promo_fraud_hold_hours` out of its pot (one `promotion_spend` debit, one `promotion_charges` row, one
  journal entry on `promotion_revenue`, and a fee-tax request), then, once a finished promotion has no click
  left to decide, releases the rest to Available and archives the pot. One that fails is logged and left
  for tomorrow. Returns `{charged, amount_minor, closed, failed}`.
- `finance.save_wallet_pot` and `finance.move_pot_funds` refuse a `promotion` pot (`42501`).
- `finance.place_wallet_order` records the promoted click a product line came from
  (`order_lines.promotion_click_id`) and, on a pay-when-it-sells promotion, charges `promo_sale_share_bp`
  in place of the ordinary commission.

Probe: `promotion_billing.sql`.

## AML monitoring signals and the Safety Hold (`00001240`, LEGAL LG7, Decision #529)

The data half of the AML-ready posture (#336 ruling I1 ⚖️): the money doors record what they saw in
`finance.aml_signals`; nothing reads a signal to decide anything except the ⚖️ Safety Hold, which ships
off (`aml_safety_hold_enabled`). Every dial is a `security.platform_params` row (`00005001`,
finance-model §13.1). All `STABLE` or trigger definers with `search_path = ''`.

- **`finance.fn_aml_dial_int(p_key, p_fallback)`** → integer (internal) — a whole-number dial, never
  below 0; the fallback when it is unset or not a number.
- **`finance.fn_safety_hold_enabled()`** → boolean (internal) — `aml_safety_hold_enabled`; anything but
  a JSON `true` is off.
- **`finance.fn_aml_round_trip_people(p_escrow finance.escrows)`** → `(person, relation)` (internal) —
  each person on both sides of an escrow: the payer side is the paying person, or the paying business's
  owner and active members; the payee side is the paid freelancer, or the paid team's owner and active
  members. `relation` is `same_account`, `business_seat`, `team_seat` or `business_and_team_seat`. An
  enterprise seat over the paying business is not followed.
- **`finance.fn_aml_record_round_trip()`** (trigger, `trg_escrows_aml_round_trip_insert` /
  `_update`, `00001830`) — when an escrow is held for a named payee (`funding`) or released
  (`release`), one `round_trip` row per person on both sides, with the escrow, its amount and
  `facts` = `event`, `relation` and the payer, payee, stage, ticket, seat and revision ids. On the
  table, so every door that holds or releases money records it. Moves no money.
- **`finance.fn_aml_churn(p_user, p_wallet, p_amount, p_currency, p_now)`** → one row or none
  (internal) — the settled card payments (`inbound_payments` with `succeeded_at`, top-ups and escrow
  locks) the person made or that came into the wallet inside `aml_churn_window_hours` before `p_now`,
  in the withdrawal's currency: `in_minor`, `payments`, `last_in_at`, `min_minor`, `window_hours`. A
  row only when both the withdrawal and that money reach `aml_churn_min_minor` (per currency, via
  `fn_param_minor`); an unset dial is no churn.
- **`finance.fn_safety_hold(p_user, p_wallet, p_amount, p_currency, p_now)`** → `(held_until,
  triggers)` (internal) — first the two-step reset hold, live whatever the switch says (Decision #612
  (B), IDENTITY MFA3): a `user.mfa_reset` audit row (`security.record_mfa_reset`) less than
  `mfa_reset_hold_hours` (72; 0 turns it off) before `p_now` holds until that row plus the dial, as
  the trigger `mfa_reset`, never listed in `aml_safety_hold_triggers`. Then nothing more while the
  switch is off. Otherwise each trigger listed in
  `aml_safety_hold_triggers` holds for `aml_safety_hold_hours` after its own event and the latest end
  wins: `sign_in_change` (a `user.sign_in_changed` audit row, Decision #451 (c)), `rapid_churn`
  (`fn_aml_churn`, from the newest payment), `round_trip` (a signal naming the person) and
  `new_account` (an account younger than `aml_new_account_days` with card money in, from the newest
  payment). Reads only, and never touches `pending_releases` or their clock (PRD-F15).
- **`finance.fn_aml_signals_append_only()`** (trigger) — refuses UPDATE, DELETE and TRUNCATE (`PL403`).
- **`finance.read_aml_signals(p_limit integer DEFAULT 200)`** → jsonb (operator) — `security.is_admin()`
  only, else `42501` (the page answers 404). `{as_of, hold_enabled, counts: {round_trip, rapid_churn,
  safety_hold}, signals: [...]}`, the newest `p_limit` (1–500) signals with their facts and the
  subject's `username`. Granted to `authenticated`, never `anon`. Read by `aml-signals.ts`
  `readAmlSignals` → `AmlSignalsReadSchema`, which `LedgerHealthService.amlSignals` exposes as
  `/admin/ledger`'s AML signals section. No action: the review queue is Identity X2's, dormant.
- **`finance.begin_payout`** gains two steps after every gate and the balance check: a withdrawal that is
  rapid churn records a `rapid_churn` signal beside its payout (`facts` = the churn row); with the
  switch on (or, for the two-step reset hold, whatever it says), a held withdrawal moves nothing (no payout, no debit, no attempt key), records one
  `safety_hold` signal (`facts` = `held_until`, `triggers`, `instant`, `churn`) and answers
  `{held: true, held_until, wallet_id, amount_cents, currency, replayed: false}` rather than raising,
  so the record of the attempt is kept. `PaymentBackendService.withdraw` answers it 423 with
  `safetyHoldSentence` (the hold's end in plain words). **`fn_claim_due_payout_schedules`** reports a
  held run `skipped` (`detail` `safety_hold`), never struck.

Probe: `aml_signals` (shape, round trips at funding and release, churn at and under the dial, the switch
off changing nothing, each trigger holding and passing, a held scheduled run, conservation unchanged,
the operator gate).
