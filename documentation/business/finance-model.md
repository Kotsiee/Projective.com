# Finance Model: Fees, Payouts & Wallet Architecture

> **✅ Canonical since 2026-12-15 (Decision #764, "Model 1B-A"):** the seller pays a **stage
> commission of 12%, then 10%, then 8%** of what one client releases to them, and the client pays a
> **3.5% service fee**, at most £50 a stage and always inside the price they are shown. It replaces
> the flat 5% of 2026-07-12. Products pay a flat **8%**. The dials are `security.platform_params`
> rows (`platform_fee_tiers`, `client_fee_bp` and the others in §13), applied by the `finance.*`
> functions §1.1 names and mirrored by `packages/types/finance/fee.ts`. **Stripe processing costs are
> absorbed by Projective** (ruled 2026-11-23, Decision #531 (A)): they are never charged to a payer or
> a payee by payment method. No processing contribution is offered at checkout.
>
> **Every fee truncates to the minor unit, never rounds** (§16.4). Figures below are GBP; the other
> currencies are in §13.

---

## 1. Revenue Streams (Phase 2+)

### 1.1 Stage Commission & Client Service Fee

Two charges on one stage price (Decision #764). The seller pays a commission out of what is released to
them; the client pays a service fee on top of the price, inside the total they are shown.

**The seller's stage commission** is charged in marginal brackets on what one client has already
released to one seller, in one currency:

| What this client has already released to this seller | Commission on the part in this bracket |
| :--------------------------------------------------- | :------------------------------------- |
| Up to £1,000                                         | **12%**                                |
| £1,000 to £4,000                                     | **10%**                                |
| Above £4,000                                         | **8%**                                 |

- **Who the pair is.** The client is the paying business, or the person when no business pays. The
  seller is the escrow's payee, a person or a team. Each currency has its own running total
  (`finance.client_seller_totals`).
- **When it is charged.** Once, at release, on the share released, before any team split. A hold takes
  nothing, and a refund never moves the running total; a ruling that takes released money back takes it
  out of the total too (§7). A share that crosses a bracket is split at the boundary: the parts are
  added first and truncated once. Two releases of one pair follow each other, so neither starts from a
  stale total.
- **Minimum £1** on a released share (`min_platform_fee_minor`), never more than the share itself. It
  acts below £8.34 in the first bracket, £10 in the second and £12.50 in the third.
- **Examples.** A £1,050 stage, first with this client, pays £125.00 (12% of £1,000 and 10% of £50).
  12% of £10.50 is £1.26. 10% of £10.55 is £1.05, never £1.06. A £5 stage pays the £1 minimum.
- **A negotiated rate** (`finance.negotiated_rates`, §16.4) replaces the brackets **and** the minimum for
  that payer: one flat rate, on every seller they pay.
- **It never depends on Standing or on a plan** (§16.3, §16.4). It falls only with what one client has
  paid one seller, or by contract.

**The client's service fee** is **3.5%** of the stage price, truncated, and **at most £50 per escrow**
(`client_fee_bp`, `client_fee_cap_minor`). The cap starts to act above £1,428.

- **One escrow** is one stage of one ticket, one milestone, one paid revision, one seat, one sitting of a
  block, or one paid discovery call. Each is capped on its own, so a purchase over several pays the sum
  of their fees, never the fee on their sum.
- **Held, then earned.** It is debited in the same hold as the price (`finance.escrows.client_fee_cents`;
  the whole hold is `hold_total_cents`: price + deadline bonus + service fee) and earned as the escrow is
  released: all of it on a full release, its share, truncated, on a split, nothing on a refund. The part
  not earned goes back to the payer at once as a `service_fee_refund` credit.
- **Always inside the price.** Every price shown to a buyer is the total with the service fee in it, and
  the fee is broken out beside it (DMCC Act 2024 s.230). A seller sees the price, the commission and what
  they receive.
- **Never on a deadline bonus** (§13), which carries no commission either, and **never on a product**
  (§1.2).
- A negotiated rate does not change it.

**The lowest stage price is £5** (`min_stage_price_minor`): no stage, sitting, seat, paid revision or paid
call is funded below it (`below_minimum`).

Projective pays Stripe's processing costs out of these two fees (Decision #531 (A)), and they carry
platform operations, escrow management and the dispute infrastructure.

- **No paywall on freelancer _execution_ volume** — how much work a freelancer may hold concurrently
  is governed by the Workload Intensity ($W_i$) caps described in `PRODUCT_SPEC.md`, never by
  subscription tier. **Distribution** (outbound proposals) and **marketplace footprint** (live
  public projects, published listings, entities owned, seats, promoted placement) _are_ tiered — see
  §16.

  > **⚠️ Reworded 2026-07-24** (product owner). This clause previously read "no paywall on
  > freelancer **project** volume", which read as a blanket ban on tiering anything. The distinction
  > that actually matters is **execution vs distribution vs footprint**: charging for execution
  > capacity would be Upwork's hourly-tracking sin and is permanently off the table; metering
  > outbound proposals is an **anti-spam** mechanism that benefits everyone (a marketplace where the
  > same top performers apply to every posting is worse for the average freelancer _and_ for the
  > client reading the shortlist). Logged in root `CLAUDE.md` §8.

### 1.2 Marketplace Commissions

- Digital asset sales (templates, codebases, design assets): **8% flat**, at every Standing rung and on
  every plan (Decision #764), comparable to Etsy. The **minimum is £1 per order line**
  (`min_platform_fee_minor`), never more than the sale itself. 8% of £10.55 is £0.84, so that sale pays
  £1.00.
- **Standing never changes it.** Decision #764 ended the taper (8% to 6.5%). A rung earns faster
  clearing and Promoted placements instead (§16.3). `finance.standing_commission_tiers` keeps one row a
  rung, every one of them 8%.
- **The 20% boost tier is Planned** (Decision #337, ruling M1): it waits for paid Search Boosts.
  Promoted placements exist, allotted by a plan or earned by Standing (§1.4, Decisions #454, #764);
  whether they start this tier is open (#454 FLAG (a)), and until ruled they do not.

- **Who pays it** (Decision #337, ruling M1): the **seller**, on every product sale. Decision #187's
  payer-rate rule (§16.4) is scoped to escrow fees, so a product sale is charged this commission, never
  the stage commission; the buyer pays no service fee on it, and the buyer's own rate or
  contract never changes it. It is taken on what the buyer paid for the line (after any
  seller-funded promo; a platform-funded promo is the platform's cost, so the commission is on the
  line before it, Decision #485 (a)),
  truncated (§16.4), and deducted from the seller's credit; each order line records the rate and the
  amount. An Agency may hold a contract commission instead, which also replaces the £1 minimum
  (§16.4). The seller's wallet shows the rate their
  next sale is charged and what the last twelve months of sales paid.

### 1.3 Subscription Tiers (Phase 3+)

Two payment planes, because a user and the entities they own are separately scaled:

- **Personal plan** — attached to the _user_. Raises their proposal allowance, how many teams and
  businesses they may own, their promoted placement and analytics.
- **Entity plan** — attached to each _Team / Business / Enterprise_. Raises that entity's seats,
  concurrent public projects, pooled-wallet features and departments.

**Ownership ≠ power.** A personal Pro plan lets you spin up 3 businesses; each of those businesses
still only gets 3 concurrent public projects until _it_ is upgraded.

| Plan             | Audience                | Price              | What it raises                                                                                                                                                       |
| :--------------- | :---------------------- | :----------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Free**         | Everyone (buyer+seller) | £0                 | The universal baseline. A freelancer is a superset of a client, so there is **no separate client plan**.                                                             |
| **Pro**          | Individuals             | **£12.99/mo** · £99/yr | Proposals 50 → 150/wk, buffer 3 → 5 per 10h, live public projects 3 → 15, listings ×2, teams owned 3 → 6, businesses owned 1 → 3, storage 25 → 150 GiB, promoted placement, full analytics. |
| **Pro Team**     | Micro-agencies          | **£29/mo** · £280/yr | 10 seats included (Team Free: 3), then **£3.50 per seat a month**; team public projects 2 → 15; a dedicated 150/wk proposal pool (Team Free: a 50/wk shared pool); advanced vault splits; promoted placement; storage 25 → 500 GiB. |
| **Business Pro** | SMB buyers              | **£39/mo** · £380/yr | 10 managers included (Business Free: 2), then **£4.00 per manager a month**; public projects 3 → 25; full pooled wallet + spending caps; monthly intervaled invoicing; 5 departments; storage 25 → 500 GiB. |
| **Agency** (`team_agency`) | Agencies (a team plan) | **£89/mo** base · annual by contract | 15 seats included, then **£6.00 per seat a month**; unlimited public projects; a 300/wk proposal pool with an 18-per-10h buffer, finite and never seat-scaled; storage 2 000 GiB; custom treasury export; 730-day audit-log retention; API access (**Planned**); a dedicated account manager. |
| **Enterprise** (`enterprise`) | Enterprise/procurement  | **£89/mo** base · annual by contract | 15 seats included, then **£6.00 per seat a month**; unlimited nested businesses, departments and public projects; full departmental isolation; SSO, SAML first (**Planned** — hidden until built, Decision #336, ruling S7); API access (**Planned**); storage 2 000 GiB; 730-day audit-log retention; consolidated invoicing; a dedicated account manager. |

**Prices and billing** (Decision #252, rulings S1, S2, S5, S6; the five paid rows above are the
owner's price list of 2026-10-30). Every figure is GBP. A plan's prices are stored one row per plan
× interval (`finance.plan_prices`), and an unpriced plan shows "Price coming soon" with no purchase
control. An annual plan bills each seat over its included number at 12 × the monthly seat price,
prorated from the day it is added, with no annual discount. Agency and Enterprise are two plans with
one price, so `org.employee_scale` no longer keys an enterprise's price. The stage commission and the
client's service fee are the same on every plan: no plan buys a lower fee, and an Agency or Enterprise
contract may agree a rate only through `finance.negotiated_rates` (§16.4). A plan is bought through Stripe Billing Checkout by
card, as recurring platform revenue — never a wallet debit. A personal plan is bought by its user;
a team or business plan by its owner or an admin the owner granted `manage_billing` (Decisions #230
(d), #618 (5)); an enterprise plan by its owner. A downgrade takes effect at the end of the paid period. A plan is kept while its
subscription is `trialing` or `active`, and while `past_due` for `subscription_grace_days` (**7**);
`paused` falls back to the free plan; the grace counts from the end of the paid period
(`finance.fn_active_plan`, SBP S1). **Seeded** (SBP S2): `finance.plan_prices` holds a monthly
row for every plan (a free plan's £0 included) and an annual row for Individual Pro, Pro Team and
Business Pro; the Agency plan row; and each seat-priced plan's `included_seats` beside its
`per_seat_cents` (Pro Team 10 + £3.50, Business Pro 10 managers + £4.00, Agency and Enterprise 15 +
£6.00), whose seat count is never capped. **Built** (SBP S4, `55ef2414`): plan checkout through Stripe
Billing — by card, recurring; changed or cancelled in the customer portal, a downgrade or a
cancellation waiting for the period end — and the seats held at purchase, billed with it. A plan's
VAT is collected only while `tax_collection_enabled` is on (Decision #618 (1)). The billed seat count
follows the seats held: a job sets it every 5 minutes, prorated (`581d193a`, #618 (4)). A team's
owner may grant its billing right to a named admin (`088ccab5`, #618 (5)). `/pricing` sells every
priced plan: **Choose** opens the Checkout, **Change plan** and **Manage plan** the portal (`86c9048c`).
It shows each price in the viewer's display currency (§11), and wherever that is not pounds it says
what Stripe will charge beneath the estimate: "Billed at £12.99 GBP" (Decision #674). The annual
saving it names is computed from each plan's own two prices, never a stated percentage, and rounded
down: Pro saves £56.88 a year (36%), Pro Team £68 (19%), Business Pro £88 (18%); a plane whose plans
save differently says "save up to N%". A plan raises limits and unlocks tools; the page never says it
buys Standing, reviews or capacity (§16.3, §16.5).

An Enterprise is **free to draft** — creating and configuring one costs nothing; going active and
adding seats requires the subscription, the same draft-first pattern used everywhere else.

### 1.4 Financial Services & Visibility

- **Card minimum: £20** (`min_card_payment_minor`, Decision #764). The processor's fixed fee takes too
  much of a smaller payment. A purchase below it charges the card £20, and the part the purchase does not
  need stays in the buyer's wallet (`finance.inbound_payments.topup_remainder_cents`). A top-up or a
  standing deposit below it is refused. It is judged in the currency the card is charged in. Paying from a
  wallet has no minimum.
- **Pay by Bank is offered first from £250, or €290** (`bank_first_minor`, Decision #764), on a checkout
  that can take it. It settles in GBP and EUR only, so no other currency offers it first. This is the order
  the choices are shown in, never a surcharge: the card stays available at the same price (Decision #531
  (A)).
- **The "Income Smoother":** nominal micro-fee (~0.5%) for an AI-managed wallet that smooths payout
  consistency across high/low earning cycles. **Planned** (Decision #337, ruling M6): it needs a
  `PRODUCT_SPEC.md` entry before its engine is built, and its control stays locked until then (§13).
- **Instant Payouts:** optional fee to bypass standard Stripe clearing periods. **Planned**
  (Decision #337, ruling P3): the fee stays unset until it is priced.
- **Search Boosts — promoted placements:** paid visibility on Explore as a separately labelled
  "Promoted" slot, never rank (Decision #454, PRODUCT_SPEC §Dynamic Search & Availability Boost).
  **Built** for a seller's services and products, allotted two ways: by a plan
  (`promoted_placement`), and earned by Standing (Decision #764; both in §16.7). A per-slot price, and
  promotion of profiles or in hiring suggestions,
  are **not set**. Whether a promoted listing's sales take the 20% tier of §1.2 is open (#454
  FLAG (a)); until ruled, every sale pays the 8% of §1.2.

### 1.5 Entity Limits (The Scale Ladder)

- Team/Business profile count per user.
- Seat limits within a Team/Business entity (Phase 3).
- Active project volume per Business without an upgrade.

Concrete magnitudes for all three now live in §16.1 and in `finance.plan_entitlements`.

### 1.6 Medium GMV Hiring Gates

Payroll follows paid stage value, never the other way round (Decision #764). **GMV** here is what
clients actually pay for stages in a month. Each gate must hold for **3 consecutive months** before
the payroll it covers is committed:

| GMV a month, 3 months in a row | Payroll it allows     |
| :----------------------------- | :-------------------- |
| **£67,000**                    | Up to £3,500 a month  |
| **£100,000**                   | Up to £7,000 a month  |

One month below the gate starts the count again. The figures come from the approved pricing simulation
(`pricing-simulation-2026-12.xlsx`, sheet "Hiring gate"): the strictest case it ran, a mature client mix
at £700 paid per earning seller a month, with £1,000 a month to spare. They assume the planned cost cuts
are made; without them the second gate is £116,000.

---

## 2. Payout Triggers by Stage Type (CREATE Framework)

| Stage Type        | CREATE Category | Payout Trigger (Proof of Work)                                                     |
| :---------------- | :-------------- | :--------------------------------------------------------------------------------- |
| **File-Based**    | Create, Run     | Final submission made and client clicks "Approve"                                  |
| **Session-Based** | Educate, Advise | Scheduled session duration completed and logged                                    |
| **Maintenance**   | Run, Test       | Completion of the `MaintenanceCycleInterval` (Weekly/Monthly) with no open dispute |

> **Stage-level entry points (implementation):** the client drives this loop from the stage Finance
> tab against **pre-loaded wallet balances** (Stripe fiat top-up deferred). `projects.fund_stage`
> holds escrow for an **assigned** stage's tickets (spending-limit checked, isolated to the stage)
> and moves it `assigned → in_progress`, emitting a "stage funded" notification via
> `comms.fn_notify`. `projects.approve_stage` is the "Approve" trigger above — it releases the
> stage's held escrow less the stage commission (§1.1), with team smart-splits, marking the stage
> `paid`. Both are `SECURITY DEFINER` wrappers over the `finance.*` engine (migrations `0009`, `0305`).

## 3. The "Fair Exit" Logic — 25/50/75 Splits

Time-based split for early termination of **File-Based** stages, comparing `stage.started_at` /
current time against `stage.deadline`:

- **< 25% of stage duration:** Full refund to client. Freelancer forfeits payment (work not
  substantially started).
- **25%–75% of stage duration:** 50/50 split of escrowed funds. Client keeps any uploaded drafts;
  freelancer is compensated for time invested.
- **> 75% of stage duration (or final submission):** Full payout to freelancer.

**Worked example:** a £1,000 stage, the first between this client and this freelancer, is cancelled at
40% duration. The client had paid £1,035.00 (the price and a £35.00 service fee). The price splits
£500/£500. The freelancer receives £440.00, £500 less the 12% commission of £60.00. The client gets back
£517.50: the other £500 and half of the service fee.

**The ruling (Decision #338, ruling P1): B now, A once deadlines are reliable.** The server derives
the tier above from elapsed time, and it is a **floor**: the cancelling client may only raise it,
and the payee may contest it through the Evidence Vault. Once stage deadlines are reliable (A), the
server derives the tier and the client only confirms it. A stage with **no deadline** has no
duration, so its floor comes from the submissions: one on file → 50%, an accepted one → 100%, none →
0%. The money waits for a contest (Decision #594): each escrow stays held for
`fair_exit_contest_hours` (48) after the exit, and the payee may contest inside that window. An
uncontested escrow settles at the window's tier when the window closes, which is when the client's
refund arrives; a contested one settles through the dispute. A project cancel opens the same windows
on its claimed work. Built (PM-WP4a; Decisions #594, #602): below.

> **Implementation (PM-WP4a, Decisions #198, #594, #602):** the floor is derived in one place,
> `projects.fn_fair_exit_floor(ticket, stage)`, from the stage clock (`project_stages.started_at`,
> stamped once when the stage's first ticket enters work) and the deadline (the ticket's own due date,
> else the stage's: its fixed due date, or its start plus its duration days), else from the
> submissions. A submission awaiting review counts as the "final submission" and earns 100%; a draft
> never counts. The reviewer picks a tier from `{0, 25, 50, 75, 100}` and each ticket settles at the
> higher of that tier and its floor, through `finance.fn_fair_exit_release` (a refund through
> `finance.fn_refund_ticket_escrow` at 0%): the stage commission only on the earned share (§1.1),
> team-split-aware, the unearned remainder back as `fair_exit_refund`, the same proportion of the
> client's service fee back as `service_fee_refund` (`finance.tg_escrow_client_fee_exit`), and a held
> deadline bonus back whole (`finance.tg_escrow_bonus_exit`). Ending a stage early is not an approval, so
> what it releases always clears in 7 days (§7). A prepaid ticket nobody claimed comes back whole at
> once, service fee included, with no window.
>
> **In the product (Decision #198):** the reviewer ends a stage from the Submissions explorer
> (**End Stage (Fair Exit)**), or one ticket from its menu (**End this ticket**), after reading a
> server-computed preview of every tier with the floors applied and the tickets a floor holds up
> named (`projects.preview_stage_fair_exit`, `preview_ticket_fair_exit`, the same quote the window
> settles). The work stops at once: the tickets left on the stage close as `cancelled` — a
> multi-stage ticket included, so its later stages never run — and both sides are notified, each
> payee with the tier their own ticket settles at; on the client's side, the owner and the acting
> reviewer, not every billing member (both as built, ratified by Decision #338, ruling P1). The money
> waits in `projects.fair_exit_windows` for 48 hours, then the 15-minute sweep settles it; a payee who
> contests inside the window (`projects.contest_fair_exit`) opens a ticket dispute, and only its
> ruling or an accepted offer settles that escrow. A project cancel does the same for its claimed work
> (Decision #594 ruling 2).

**One ticket, not the whole stage** (Decision #338, ruling P2 (a)). The ticket-level Fair Exit is built
(`projects.cancel_ticket_fair_exit`, PM-WP4a): it ends one ticket in progress the same way and
leaves its stage open. Removing a freelancer from a ticket, or deleting it, before work starts
(`in_progress`) refunds the client in full, as the claim TTL does; from `in_progress`, the split
above applies to that ticket alone through the same door, at its floor after the contest window
(Decision #605). Neither act pays the freelancer more than the work earned, and a client who wants
to pay more ends the ticket under its own Fair Exit first.

## 4. Session & Maintenance-Specific Exit Rules

### Session-Based (Educate/Advise)

- **A sitting priced per hour** (SC10, Decision #642): a listing sold by the hour charges
  ⌊rate × minutes ÷ 60⌋ minor units for each sitting, **floored per sitting**, never once per
  booking. A block is the sum of its sittings and holds each one's own price in escrow, so cancelling
  or refunding one sitting moves exactly what it held. A per-hour Group Session seat is the sum over
  the listing's sittings, one escrow per seat. The rule is one function in each layer
  (`projects.fn_sitting_price`, `sittingPriceMinor`). The buyer never pays above the stated rate,
  and the seller gives up less than one minor unit a sitting. A sitting priced below £5 is refused
  (`below_minimum`, §1.1), a rate too low to price one above zero is refused at booking (PS501), and so,
  at checkout, is a per-hour listing that states no session length. Each sitting carries its own service
  fee, capped on its own.
- **Client cancels inside the notice** (`session_cancel_notice_hours`, **24 h**): the sitting's
  money is **forfeit to the freelancer in full** (100%) — as built (`cancel_cohort_membership`,
  Decision #171) and ruled (Decision #343, ruling C2 (a)). The freelancer may refund a forfeit
  voluntarily, in full (Decision #337, ruling M8; FBP DB21): the attendee gets back everything they
  paid, the commission and their service fee included, taken from the provider's money still clearing
  first and then their wallet (`finance.refund_session_forfeit`, offered on the session's sidebar). The
  pair's released total comes down by it, so a payment given back buys nobody a lower commission.
- **Freelancer cancels:** client is issued a 100% refund for all remaining sessions.
- **Completed sessions:** paid in full to the freelancer, less the stage commission, once logged with
  presence, after a **24 h review window** (`session_payout_hours`, in which a no-show can be claimed)
  and then the standard 7-day **pending** window (§7), at every Standing rung, because a timer releases
  it — two steps, named apart (Decision #343, ruling C2 (c)): a session's
  funding line and tag, the provider's Sessions list and the wallet's pending row say "review window"
  and "Pending". A sitting with **no presence data** is held for
  review, never released on negative consent (ruling C5 (a)): the attendee is asked once when the
  review window ends, and silence for `session_review_hold_days` (7) opens an operator case (Decision
  #383, ruling R6).
- **Reschedule lockout** (Decision #343, ruling C2 (b)). A money-bearing event (a sitting, or a
  paid call) locks at the money window: lockout = vote lead = `session_cancel_notice_hours` (24 h;
  `scheduling.fn_reschedule_lockout_hours` / `fn_vote_lead_hours`, pinned to `lockoutHoursFor` /
  `voteLeadHoursFor`). Every other event keeps 12 h and 12 h.
- **Late-booking grace** (`session_late_booking_grace_minutes`, **60 min**): a sitting (1-1) or a
  seat (group, judged against its first sitting) booked inside the notice is refunded in full if it
  is cancelled within 60 minutes of its hold, while it has not started (`projects.fn_cancel_terms`).
- **The provider's move** (the backstop): a host-proposed move decided inside the money window is a
  provider cancellation, a full refund until the new start, for every attendee who neither voted for
  it nor confirmed it. Under the money-window deadline it is unreachable unless the windows are ever
  set apart. For a group seat it applies before the cohort's first sitting.
- **The dissent exit** (Decision #344 (f), Option A): once a group cohort has held its first sitting,
  a seat-holder who did not vote for a carried host-proposed move may leave until its new start. The
  seat's escrow splits by `finance.fn_split_seat_escrow` at the provider's share of the sittings
  already held (`projects.fn_dissent_exit_bp`: held ÷ all, in basis points, floored): the provider is
  paid that share net of the stage commission on it, and the payer is refunded the rest with the same
  proportion of their service fee.
- **Paid discovery calls** (Decision #343, ruling C1, Option C). A paid call is a checkout line
  (`discovery_call`) priced at the rule its start falls in (Decision #408), in the host's fee
  currency; a buyer paying from another currency converts at the order, as for any line. Paying holds
  ONE escrow on the host's hidden _Consultations_ engagement on the session rail (Decision #211), and
  only then is the request written. A decline, an expiry or a withdrawal before it is accepted refunds
  it in full, recorded on the order line. Once accepted it is a 1-on-1 sitting: released 24 hours after
  the call less the stage commission, and cancelled, refunded on a host no-show or disputed under the
  session's own rules above. It carries the client's service fee and the £5 minimum like any stage
  (§1.1). Paid calls need a payout-ready host (§10), checked when they are switched on and again
  at every booking.

### Maintenance-Based (Run/Test)

**Planned** (Decision #337, ruling P3): maintenance cycles, their 48-hour negative confirmation and
the cycle-cover check (§8) are not in the current build.

- **Cycle-based payouts:** released at the end of each `MaintenanceCycleInterval`.
- **"Negative Confirmation" model:** if the client does not dispute within 48 hours of a status
  report, funds auto-release.
- **Freelancer resignation mid-cycle:** forfeits the current cycle's payment.

## 5. Team Payouts: Per-Stage Smart Splits

A team appears to the client as a single freelancer; internally, funds are auto-routed by a pre-set
split ratio defined before work starts.

- **Automated routing:** on stage approval, the client's single payment is split across the Team
  Vault and individual Member Wallets per the pre-defined ratio.
- **Cancellation:** the amount released under the 25/50/75 rule is distributed using the same
  internal split ratio.

**Default ruleset templates:**

- **Co-op (Equal):** `(100% − Vault%) / N members`. **Free** on every team plan.
- **Finder's Fee:** a fixed percentage to the member who originated the project; remainder split.
  **Pro Team.**
- **Benevolent Dictator:** 100% to Team Vault, manually distributed by the admin. **Pro Team.**

**Writing a template** (`finance.save_split_rule`, Decision #228 (F); the plan split ruled under
Decision #226 (d)) needs `manage_finances` on a team that is not archived. Every cut is whole basis
points. The vault cut is 0–10000; a finder's fee names an **active member** as finder with a cut of
at least 1 bp, and the finder's and the vault's cuts together may not exceed 100% (10000 bp). Benevolent
Dictator stores a vault cut of 10000. Saving a template **retires** the active one
(`active = false`, kept as history), never deletes it, so a team always has exactly one active
template. Which templates a plan unlocks is data: one `split_template_<type>` entitlement flag per
template. Team Free carries `split_template_co_op` only; Pro Team carries all three; a grant can
unlock a single template. A team without the flag is refused **402**. The gate applies to the
**write**, and again at **every release** (Decision #337, ruling M10 (a)): a team whose plan no
longer unlocks its stored template (a Finder's fee or Benevolent Dictator team that dropped to Team
Free) is paid out as Co-op with the template's own vault cut. The stored template is not changed, so
it stays as history and applies again once the team upgrades. A finder who is no longer an active
member is paid nothing: the finder's cut joins the members' split, the vault takes the cut it would
have taken with the finder paid, and rounding dust still goes to the vault.

---

## 6. The Multi-Wallet Architecture

Projective uses a tiered ledger, not a single monolithic wallet:

- **Personal Wallets:** individual freelancer/client accounts. Owner-only visibility.
- **Team Vaults:** shared treasury for a Team profile; receives the "vault" portion of a stage split
  (e.g. a 10% internal overhead cut) for shared software/branding/marketing costs, managed by Team
  Owner/Admins.
- **Business Wallets:** corporate budgeting container — e.g. a company deposits £50,000 and
  allocates it across 20 projects without repeated card charges.
- **Hidden system wallets** (invisible to users): the **Escrow Pool** (transient stage-lock holding
  area), the **Fee Collection Account** (the stage commission, the client's service fee and the product
  commission), and the **Dispute Lockbox** (holds contested funds).

> **The ledger model is ruled** (Decision #337, ruling M2: A now, B before scale) **and both halves
> are built.** Balances stay a per-wallet single-entry ledger with materialised balances (§7); the
> system wallets are not wallets but accounts of the journal below. **A**, the per-currency
> **conservation-identity view** (`finance.v_conservation_identity`: Σ external in − Σ external out =
> Σ held + Σ fees retained − Σ platform losses, the external terms read from the event tables), is
> checked nightly after `finance.fn_reconcile_wallets` by `finance.fn_check_conservation` and read by
> operators on `/admin/ledger` (FBP DB16). A new money flow adds its terms to the view in the same
> change. **B**, the **shadow double-entry journal** (`finance.journal_accounts` /
> `journal_entries` / `journal_lines`), is built before PROD because a public launch is "live money
> past a pilot" (Decision #463; FBP MR8a, MR8b, Decision #607). Every movement is posted twice, as one
> entry whose debits equal its credits per currency, in the transaction that moves it: the
> primitives post their wallet leg and its counterpart (`finance.fn_journal_contra` places every
> ledger reason), and every door that moves money without a wallet leg posts that leg itself (an
> escrow's fees, a transfer leaving the platform's Stripe balance, a lost chargeback, a refund's
> uncovered part, an order's commission and tax). An entry that does not balance is refused at
> commit. Nothing reads a balance from the journal: `finance.v_journal_ties` ties it to the books
> every night (`finance.fn_check_journal`, scope `finance.journal`) and on `/admin/ledger`'s Journal
> section. A new money flow posts its entry in the same change, and a door that cannot be placed in
> the chart is a finding, never a new account.
>
> **The chart**, per currency (the account's normal side in brackets):
>
> | Account                 | Kind          | What it holds                                                                                               |
> | :---------------------- | :------------ | :---------------------------------------------------------------------------------------------------------- |
> | `stripe_platform_cash`  | asset (Dr)    | card money in the platform's Stripe balance: top-ups in, card refunds and lost chargebacks out, transfers out |
> | `receivable_on_account` | asset (Dr)    | what a business owes on account: an on-account credit until its invoice is paid                            |
> | `connected_in_transit`  | liability (Cr)| a withdrawal debited from its wallet whose transfer has not yet left the platform's balance                |
> | `wallet_liability`      | liability (Cr)| what the platform owes each wallet; its subledger by wallet equals every `balance_cents`                  |
> | `escrow_liability`      | liability (Cr)| the Escrow Pool: every escrow held, reserved or disputed, with the client's service fee and any deadline bonus still held |
> | `pending_liability`     | liability (Cr)| earned money in the pending window, subledger by wallet; the Dispute Lockbox is its `on_hold` rows (a state, not an account) |
> | `tax_payable`           | liability (Cr)| tax checkout collected for the platform to remit (Decision #490)                                           |
> | `fee_revenue`           | revenue (Cr)  | the Fee Collection Account: the stage commission, the earned part of each client service fee, and the product commission |
> | `fx_spread_revenue`     | revenue (Cr)  | the disclosed FX margin (Decision #435)                                                                     |
> | `subscription_revenue`  | revenue (Cr)  | a plan's paid subscription invoices: the platform's own revenue (SBP S4, Decision #618 (2))              |
> | `stripe_fees`           | expense (Dr)  | Stripe's own fees: in the chart, posted by nothing, because the ledger never holds them (MR5 reads them)   |
> | `platform_loss`         | expense (Dr)  | unrecovered chargebacks and refunds, and the promo share the platform funds                               |
> | `fx_position`           | clearing (Dr) | each conversion's two sides: per currency, what conversions brought in less what they took out           |
>
> Two kinds of money have no account and are reported, not posted (Decision #607 flag (c)): money
> Stripe settled that the ledger never credited (a payment held for reconciliation) and the developer
> simulator's `simulated_*` rows, which mint what they credit (#423 (A)).

## 7. Wallet States & the Financial State Machine

**Four** fund states, plus a state-machine trace of a stage's full lifecycle. The canonical enum is
`finance.fund_state` (`documentation/database/finance/Tables.md`):

1. **Escrowed / Locked** (`locked`): held by the platform until a trigger/approval is met
   (`finance.escrows.status ∈ {held, funded}`).
2. **Pending — the safety window** (`pending`): released from escrow but held for final review.
   Window length = `security.platform_params.pending_release_days` (**7 days**), or fewer days for a
   Trusted, Expert or Elite seller when the client pressed Approve (the table below). Modelled by
   `finance.pending_releases` (`available_at = released_at` + the window). A session sitting reaches it
   after its 24 h review window (§4).
3. **Available** (`available`): withdrawable to the user's bank via Stripe Connect — the
   materialised `finance.wallets.balance_cents`.
4. **On hold — Dispute Lockbox** (`on_hold`): contested funds frozen while a dispute is open
   (`finance.escrows.status = 'disputed'`; `finance-model.md` §6 Dispute Lockbox).

```text
[Stage Funded] -> [Escrowed/Locked] -> [Trigger/Approval] -> [Pending Window, 7 days] -> [Available Balance]
                        │                                              │
                        └──────────────► [On hold / Dispute Lockbox] ◄─┘   (dispute raised)
```

**How long money clears** (Decision #764). A stage the client **explicitly approves** clears in the days
the seller's Standing has earned (`org.standing_levels.clearing_days`, read by `finance.fn_clearing_days`):

| Standing rung                          | L1 New | L2 Established | L3 Trusted | L4 Expert | L5 Elite |
| :------------------------------------- | :----- | :------------- | :--------- | :-------- | :------- |
| Days to clear after the client's Approve | 7      | 7              | 5          | 4         | 3        |
| Days to clear after anything else      | 7      | 7              | 7          | 7         | 7        |

- **An explicit Approve** is the client side pressing it: approving a stage (`projects.approve_stage`),
  accepting a submission (`projects.review_submission`), completing a ticket's current stage
  (`projects.force_complete_stage`) or completing a ticket (`projects.complete_ticket`).
- **Everything else stays at 7 days**, whatever the rung: the 14-day automatic approval, a session's timed
  payout, every sweep, a dispute ruling or an agreed offer, a Fair Exit, and a product sale.
- A rung never lengthens the window: the days are capped at `pending_release_days`. A team's release uses
  the team's own Standing, and every member's share of it clears on the same day.

> **What the shorter window costs.** Money that has cleared is never clawed back, so a dispute or a
> chargeback that lands after it clears is the platform's loss. Clearing in 5, 4 or 3 days adds about
> **£341 a month** of chargeback exposure at the Large scenario. If the owner wants no extra exposure, the
> fallback is to drop the clearing reduction (every rung at 7) and keep the earned placements (§16.3).
>
> ⚖️ **Open:** the payments solicitor must check whether clearing days that vary by Standing affect the
> FCA / escrow boundary (§9) before this is relied on in production.

> **Balances are a projection, not a stored total.** The three/four-state figure is derived from the
> ledger + `finance.escrows` + `finance.pending_releases`. ⚠️ **Implementation reality:** the
> wallet's **Available** balance is currently _materialised_ (`finance.wallets.balance_cents`,
> maintained alongside `finance.transactions.balance_after_cents`) — a per-wallet single-entry
> running ledger, not derived double-entry, and the 7-day `pending` window + `on_hold` state are
> additive (`20260723094000`). **The pending window is enforced (Decision #191):** an escrow release —
> and each team share, finder fee and vault cut of one — a fair-exit or seat payout, and a **product
> sale** write a `finance.pending_releases` row instead of crediting the wallet; an hourly sweep
> (`finance.fn_mature_pending_releases`) credits Available, with its ledger line, once the row's window
> has passed. `balance_cents` is therefore Available only, and pending money
> can be **neither withdrawn nor spent** on the platform until it clears. **Top-ups are not held**:
> a card payment is the payer's own money and is spent from the wallet the moment it settles
> (PRODUCT_SPEC §5); refunds, transfers and returned payouts are immediate too.
>
> **Disputes inside the window** (Decision #337, ruling M3; it closes #126's flag; FBP DB6). A
> payment dispute freezes the payee's still-pending rows that the disputed payment funded (the
> escrows it locked, with every team share, finder fee and vault cut of their releases, and the
> order it placed: its product sales and the escrows bought on its lines): `pending` → `on_hold`,
> oldest first, until they cover the disputed amount that
> the escrows it still holds do not. A lost dispute refunds those escrows to the payer, recovers
> the rest from the frozen rows first (`recovered_cents`; no ledger line, because the money never
> cleared), then from the payer's wallet (its pending money first, then Available), and only what
> is left is a platform loss (`unrecovered_cents`). A frozen row the recovery does not empty clears
> again at its own date. A won dispute returns each row to `pending` with its original
> `available_at`, and a row whose date has passed matures on the next sweep. It reaches only money
> still inside its window — money that has cleared is never clawed back. Only rows in the
> dispute's currency freeze, so a payment converted at checkout is recovered from the payer as
> before. The published line: _"Money that has cleared is yours; money still clearing can be held
> while a payment dispute is open."_ Each person whose money freezes, clears again or is taken back
> is told.
>
> **A ticket dispute inside the window** (PROJECTS EX2, Decision #548 ruling 1). Either side may also
> dispute a stage's released money while it still clears: the dispute freezes every clearing row the
> release wrote (the freelancer's, or each team share, finder fee and vault cut) until it settles. A
> release ruling returns them to clearing at their own dates. A refund or a split recomputes the
> freelancer's due with Fair Exit's arithmetic (§3: the share floored, the commission worked out again on
> that share from where the release started in the brackets, never above what was charged;
> `finance.fn_return_released_share`) and takes the rest back from the frozen rows in proportion to what
> each still holds, floored, the remainder from the rows taken last (no ledger line: that money never
> cleared). The client gets back what was taken plus the commission on the share no longer earned
> (`escrow_refund`; the dispute's `settlement.fee_returned_minor`, netted from the escrow fees in the
> conservation identity), and their own service fee on it (`service_fee_refund`). The pair's released
> total comes down by the share taken back. An
> agreed offer settles the same way. Money that has cleared is still never clawed back.

**Worked example — £1,000 stage approval with a 10% team vault cut, the team's first stage with this
client:**

```json
{
	"ledger_entry": {
		"amount": 100000,
		"currency": "gbp",
		"metadata": {
			"type": "stage_escrow_release",
			"stage_id": "uuid",
			"split_ratio": { "vault": 0.10, "member_a": 0.90 }
		}
	}
}
```

Breakdown: the stage commission (12%) → £120.00 to the Fee Collection Account, which leaves £880.00; the
Team Vault (10%) → £88.00; member A (90%) → £792.00 to their Personal Wallet. The client paid £1,035.00:
the £1,000.00 price and a £35.00 service fee, which the Fee Collection Account keeps on this full
release. The same stage after £4,000 already released would pay 8%, £80.00.

## 8. Financial Edge Cases

- **Unclaimed prepaid escrow (Decision #428):** a ticket escrow held with nobody to pay waits
  **120 hours (5 days)** on a productised service and **168 hours (7 days)** on a client project for a
  claim, then returns whole to the payer's wallet, service fee included (the refund is a wallet credit,
  so the money stays on the platform). Tunable as `prepaid_service_ttl_hours` / `prepaid_project_ttl_hours`
  (`security.platform_params`); swept every 15 minutes. The rule is PRODUCT_SPEC §Escrow Lifecycle for
  Tickets.
- **Prepaid later stages (Decision #430):** a later ticket stage bought ahead is debited from the
  payer's wallet at purchase into a `reserved` escrow at that stage's own price, which it keeps if
  the price changes before the ticket arrives (Decision #556 (c)), with **no refund
  window** while it waits. The service fee is held with it, as for any hold, and the stage commission is
  taken at release only, so prepaying changes neither fee nor when it is earned. Its window (above)
  starts only when the ticket reaches the stage and nobody is there to pay. Every refund of a
  reservation is whole, service fee included, to the payer's wallet. A business selection counts once against
  the member's envelope and the approval threshold, as one spend. The rule is PRODUCT_SPEC §Escrow
  Lifecycle for Tickets.
- **Stale Project (Ghosting):** if the client never approves or disputes a submission, a 14-day
  auto-approve timer triggers the standard payout flow automatically, with notices to the client at
  7 and 13 days (Decision #337, ruling P3; built, Decision #599). The clock starts when the
  submission is sent (`submission_auto_approve_days` 14, `submission_reminder_days` [7, 13]); the
  release takes the stage commission and always opens the full 7-day pending window, because nobody
  pressed Approve (§7), and a deadline
  bonus is judged by when the submission was sent (Decision #468). An escrow under an open dispute
  waits for the dispute.
- **Insufficient Funds (Maintenance stages)** — **Planned** (Decision #337, ruling P3): 3 days
  before the current cycle ends, the system checks that the client's wallet can cover the next cycle
  — a check, never a pre-authorisation or reservation (Decision #210). If it can't, the stage is
  auto-paused and the freelancer is notified to stop work.
- **Failed Withdrawal** (Decision #337, ruling M9; ⚖️ pending counsel): if the bank of a payout
  account rejects a payout (Connect `payout.failed`), the money stays in the connected account's
  Stripe balance, where it is legally the account holder's, and Stripe pays it out again once the
  bank details are fixed. Whoever can act on it is told, with a link to the payout details: a
  person's own account tells its owner; a team's, business's or enterprise's tells the entity's owner
  and every member who may withdraw from its vault, each once. Until a later bank payout re-pays
  it, the wallet's overview (and a team's or business's console Finance tab) says so to the same
  people, with the same link (FBP SV8). It never returns to the platform wallet, which would leave
  Projective holding client money. A bank payout Stripe cancels (Connect `payout.canceled`)
  is treated the same way: the money is back in the connected account's balance, Stripe pays it out
  again, the same people are told, and nothing moves in the ledger; with nothing to fix, the wallet
  shows no notice. Money
  returns to the wallet only when the transfer itself is refused, never made (`fail_payout`), or
  reversed by the platform (`transfer.reversed`). This is how it is built (Decision #202 (a)).

## 9. Stripe Integration & Tax Handling

- **Architecture:** Stripe Connect — Express accounts on Accounts v2 (Decision #125). Projective
  owns the **ledger** (who is owed what, stored in Supabase `wallets`/`transactions` tables); Stripe
  owns the **fiat rails** (KYC, AML, banking).
- **Fiduciary safety:** funds sit in a Stripe Platform Account, legally segregated from Projective's
  own operational accounts — it is never "Projective's money." ⚖️ **Open, pending Stripe and
  counsel** (Decision #337, ruling M2): how long escrow may sit in the platform balance under
  Separate Charges & Transfers, and what safeguarding posture follows. The code cannot prove the
  segregation this line states.
- **Contract structure:** the contract is between Client and Freelancer/Team; Projective's ledger
  reflects a "right to payment," not a resale of services.
- **Settlement currencies** (Decision #337, ruling M5 (a); #423 (B)): a charge presented in a currency
  the platform account has enabled for settlement, with a bank account in it, settles into a balance
  in that currency without conversion; any other converts into the default (GBP) (Stripe, "Receive
  payouts", multiple bank accounts for different settlement currencies). So a payout in each of the
  nine needs its currency enabled and its bank account added in the Dashboard: a human act, done
  before live payouts in it (MR6's runbook, Decision #476). Until then a Transfer in that currency
  can fail `balance_insufficient`, which returns the money and alerts (§11).
- **Tax reporting** (Decision #527, ruling A: Stripe first): Stripe issues no 1099-K for these
  accounts, because the platform collects the fees (`fees_collector: application`). Any US 1099 duty
  would be Projective's, filed through Stripe's 1099 tool. W-9 / W-8 collection is a US-business
  preview that is not on Accounts v2. UK and EU DAC7 reporting is Stripe's Platform tax reporting, a
  private preview: Stripe collects and verifies the seller's tax number at onboarding and generates
  the filing, but it takes the money totals from the platform, which files. Projective's half is the
  operator export over the ledger (`finance.read_seller_tax_report`, PRODUCT_SPEC §Identity, Taxes &
  Compliance 2). ⚖️ Which duties apply is counsel's (#527 (A)).

### 9.1 Tax at checkout (Decision #490; CK4) — built, **not switched on**

⚖️ **Off until the owner and counsel rule.** `security.platform_params.tax_collection_enabled` is
seeded `false`, nothing in the code switches it on, and while it is off every order is placed exactly
as before (no tax, no note, no Stripe call). Counsel confirms who is liable, where and on what before
it goes on in any environment; the head-office address and the registrations are the owner's, set in
the Stripe Dashboard (on the test account they were set by API for CK4's acceptance, #641: head
office GB; registrations GB, IE OSS non-Union and US WA).

- **What is taxed (#490 (A)).** The platform collects only where it is the supplier: the kinds
  `tax_collected_kinds` names, `["digital_product"]` as seeded. A service engagement or a session is a
  contract between the client and the seller (§9), so it carries no platform tax and the checkout says
  so on one line ("Sellers are responsible for any tax on their own work."). Widening the param gives
  the platform-wide option with no rebuild, once counsel rules it.
- **Tax-exclusive (#490 (B)).** The tax is added on top of the price at checkout. The seller's price,
  the commission base and the seller's net never move; a promo shares over the lines before the tax.
- **How it is calculated.** Stripe Tax's custom flow, the platform the liable party, at the order and
  never at a top-up (a top-up is stored value, not a supply), card and wallet alike. `/checkout/payment`'s
  preview sends each taxed line at what the buyer pays for it, with its product tax code (#490 (C):
  `txcd_10000000` for a download, template, preset, font or bundle; `txcd_10202003` source code;
  `txcd_10302000` an ebook; `txcd_20060258` a course) and the billing address; a business buyer's
  VAT ID from `/checkout/details` goes as `gb_vat` / `eu_vat` for reverse charge. The answer is
  recorded server-side (`finance.tax_calculations`), reused for the same basket, lines and address for
  a day, and shown as the summary's tax line with its jurisdiction and rate (`taxNote`). Saving the
  details returns a fresh session, so the tax is recomputed when they change.
- **At commit.** `finance.place_wallet_order` takes the tax from the recorded calculation, never from
  its caller: the order and each taxed line carry it (`tax_minor`), with the jurisdiction, the
  calculation and the buyer's VAT ID on the order; the buyer is debited net + service fee + tax; no seller is
  credited any of it. A line paid a different amount than it was calculated on, a used or foreign
  calculation, or none, refuses the order (`price_changed`) before it commits. On account, the credit
  and the invoice include the tax.
- **Where it sits.** The platform holds it to remit: the `tax_payable` term of
  `finance.v_conservation_identity`, computed from the orders (less refunded lines), as the commission
  is. Shortcut against #490 (B)'s "a tax-payable wallet per currency": no platform-owned wallet exists
  (`finance.wallets.owner_type` has no platform owner, and the commission wallet is not materialised
  either, #54 (i)), so the term is the named sink; a materialised wallet replaces it when the fee
  wallet lands.
- **At Stripe.** After commit, a tax transaction is made from the calculation (`reference` = the
  order's reference, idempotent on the order) and recorded once (`finance.record_tax_transaction`,
  claimed in `finance.idempotency_keys`); a calculation can be used for 90 days. A refunded line gives
  its tax back with its price (`finance.fn_refund_product_line`, the cancel and the dispute win, FBP
  DB21) and is reversed at Stripe (`create_reversal`, partial, per line). The checkout makes the
  transaction inline; the `finance-tax-records` job (`POST /api/finance/cron/tax`, every 10 min) makes
  whatever it missed. A card refund (an operator's from `/admin/ledger`, or one made at Stripe, MR3)
  refunds a top-up, not an order, so it has no tax to reverse.
- **Invoices.** `finance.fn_generate_consolidated_invoice` sums the period's stored order tax
  (`tax_cents`), one `tax` line per order, which the PDF prints.
- **One calculation.** `calculateTax` (`checkout-tax.ts`) is the platform's one Stripe Tax call;
  LEGAL LG8 calls it tax-inclusive for each of the platform's own fees (§9.2).
- **Open (#490 FLAGS).** (a) tax on the platform's own fees: built, not switched on (§9.2); (b) a VAT-registered seller
  cannot charge their own VAT; (c) ⚖️ the tax-exclusive display against UK drip-pricing rules; (d)
  `txcd_10000000` for US buyers; (e) a session kind needs its Educate / Advise category before it can be
  taxed.

### 9.2 The tax inside the platform's own fees (Decisions #626, #649; LEGAL LG8) — built, **not switched on**

⚖️ `platform_fee_tax_enabled` stays off until counsel and an accountant confirm the place of supply,
the registrations and whether a business payer's reverse charge applies (FOUNDER_QUESTIONNAIRE E2.23),
and the Stripe product tax code the fees take (`platform_fee_tax_code`) is theirs to choose: it is
seeded unset, and while it is unset nothing is calculated.

- **Tax-inclusive (#626 (A)).** The stage commission and a product line's commission are the
  figures §1.1 and §1.2 give. Where Projective must charge tax on one, the tax is a part of it, so no
  payout, payout preview, checkout line or landing claim changes, and Projective keeps less (at a 20%
  rate a £5 fee holds £0.83 of tax and nets £4.17).
- **Whose fee.** The customer of a stage commission is the payee (the person, or the team), of a product
  commission the product's seller. `buyer_added` is declared on `finance.orders.platform_fee_mode` but no
  door writes it: the client's service fee is its own figure (`client_fee_minor`), not a fee mode.
- **The client's service fee is not in this yet** (Decision #764). It is a supply Projective makes to the
  client, and its VAT treatment is the accountant's open question, so no door requests tax on it.
- **How it is recorded.** the money doors that earn a fee (`fn_release_ticket_escrow`, `fn_fair_exit_release`,
`fn_release_seat_escrow`, `fn_split_seat_escrow`, `place_wallet_order` for each product line) call
`finance.fn_request_fee_tax` once, and the three that give a fee back (`fn_settle_ticket_dispute`,
`fn_refund_product_line`, `refund_session_forfeit`) call `finance.fn_reverse_fee_tax`; each is a no-op while the switch is off. The `finance-fee-tax`
  job (`POST /api/finance/cron/fee-tax`, every 10 min) claims each requested charge, locates its
  customer at their own billing record (`finance.buyer_details`, a business identity first, which
  carries the VAT ID a reverse charge needs; else the profile's country), asks Stripe Tax through
  `calculateTax` with `tax_behavior: inclusive`, and writes the tax inside the fee
  (`finance.record_fee_tax`). That moves the tax from `fee_revenue` to `tax_payable` in the journal;
  a fee given back moves its tax back, pro rata. A customer with no billing country is `unlocated`
  (nothing calculated); Stripe returning no tax (no registration, zero rated, a reverse charge) is
  `not_due`. The conservation identity counts a recorded fee's tax as held to remit, not as fee
  retained, so neither it nor the journal ties move.
- **The statement.** A personal or team wallet's "Invoices & statements" page lists a monthly fee
  statement (PDF, `/api/finance/fee-statements/{month}/pdf`) while the switch is on: each fee with the
  tax inside it, Projective as the supplier. Its legal name and VAT number wait for LG1 (b), so it says
  they are pending and is not a VAT invoice.
- **Not yet.** The fee taxes are not reported to Stripe Tax as transactions (CK4's `syncTaxRecords` does
  that for orders); that is due before the switch is turned on.

---

## 10. KYC / KYB Gating

The abstract rule lives in `PRODUCT_SPEC.md` §Identity, Taxes & Compliance #1 (KYC & KYB); this is
the **concrete gate**. Schema: `finance.verification_cases` + the `org.freelancer_profiles.kyc_*` /
`org.business_profiles.kyb_*` caches (migration `20260723091000`).

| Actor                                      | Gate                                                                                              | Enforced before                                                 |
| :----------------------------------------- | :------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------- |
| **Freelancer (earner)**                    | Government-ID verification (Stripe Identity) **AND** a payout-ready wallet (Connect account set). | Applying, being seated or assigned, claiming, creating or joining a team (`fn_assert_payout_ready`, Decision #196). A team payee: every shareholder. Publishing a product or session listing (`catalogue.trg_listings_publish_payout_gate`; a Pipeline, one-off or direct-deliverable service binds no seller), taking a session or cohort-seat booking (`fn_assert_seller_payout_ready`, HINT `seller`) and switching on paid calls (`scheduling.trg_call_settings_paid_gate`), Decision #337, ruling M4. Withdrawing from a `user`/`team` wallet that has received earned money by any route (`fn_wallet_holds_earnings`: a pending-window or 0-day earned credit, a team distribution, a transfer from a wallet that earned; FCA N14). A team's roster shows each member's and each pending invitee's readiness (`payout_ready` on `org.get_workspace_detail`: `fn_freelancer_payout_ready` and nothing else about their verification) to a viewer who invites or seats its members (`invite_members` · `bind_seat`, the people `fn_assert_payout_ready` names unready shareholders to), and everybody else their own row (FBP SV7); the refusal stays at accept. A refusal says who has to act: a buyer booking from an unready seller reads `seller_unavailable` at checkout, never their own verification, and a seller refused at publish is linked to Settings → Verification (FBP SV7, FCA N12). |
| **Client (individual buyer)**              | **None.** Tap-and-pay via Stripe (optional save-card for reuse). No ID, no wallet required.       | —                                                               |
| **Business** (verified by a holder of its billing right — the owner, or an admin they named) | KYB (corporate registration + UBO). `fn_business_kyb_verified`.                                   | Spending the pooled Business Wallet — every door through `finance.fn_assert_business_spend` (§14) — paying an invoice (`finance.pay_invoice`, Decision #247 (h)) and withdrawing (`finance.begin_payout`). Never adding money: top-ups, deposits and transfers in need no KYB (an archived Business takes none, Decision #248 (k)). |
| **Enterprise**                             | KYB, as for a Business (`org.enterprises.verification_level = 'verified'`).                       | Paying from its wallet at checkout (`finance.place_wallet_order`), the spend gate (`finance.fn_assert_business_spend`), transfers out (`finance.transfer_funds`) and withdrawals (`finance.begin_payout`) — every door asks one predicate, `finance.fn_kyb_missing`, for a business and an enterprise alike (FINANCE_AUDIT K4). Never adding money. |

- **Why the freelancer gate is at _onboarding_, not payout-time:** it guarantees no funds ever land
  in a **permanent-escrow / unpayable** state — a freelancer cannot accept work they can't be paid
  for.
- **Tier ladder** (mirrors `PRODUCT_SPEC.md`): `1` Basic (email/phone) · `2` Verified (gov ID + liveness) ·
  `3` Business (KYB/UBO). Stored as `finance.verification_cases.tier`.
- **No PII in domain tables:** only opaque provider references (Stripe Identity session / Connect
  account id) are stored; documents/PII live at Stripe / Supabase Vault (`PRODUCT_SPEC.md`
  §Identity, Taxes & Compliance #5 (Data Privacy & The "Vault")).
- ⚠️ **Distinct from email verification** (`org.user_emails.verified_at`).
- **Enforced in the database:** the earner gate on every apply, seat, assign, claim and team door
  (`fn_assert_payout_ready`, Decision #196), and KYB on every business spend door through
  `finance.fn_assert_business_spend` (§14, Decision #240, closing #54 (e)), on `finance.pay_invoice`
  (Decision #247 (h)) and on `finance.begin_payout`.
- **The status is pulled as well as pushed (Decision #691).** Stripe's webhooks remain the authority,
  but a person landing back from the hosted identity flow (`?identity=returned`) and every
  "Refresh status" on Settings → Verification (`GET /api/finance/verify/status?sync=1`) re-read the
  open Identity session and the Connect account from Stripe and apply what they find through the same
  service-role doors (`finance.apply_identity_event`, `sync_payout_account`). A pulled identity
  decision is claimed under a deterministic event id (`evt_pull_<session>_<outcome>[_<code>]`), so a
  repeat read replays, and the webhook for the same decision later finds the case already decided; a
  session still `requires_input` with no error (the person left without submitting) is not a
  decision. So a local machine with no webhook listener sees the same outcome production does, and
  the Discovery Score trigger fires either way. After a return, the page re-asks every 5s for a minute
  while the check is pending.
- **Development sandbox.** Only under `DENO_ENV=development`, and only when Stripe is not usable
  (`STRIPE_MOCK_MODE=true`, the finance backend off, or no usable key), Settings → Verification offers
  "Complete mock verification" and "Complete mock payout setup" (`POST /api/finance/verify/force`,
  `step` `identity` · `payouts` · `both`). They mark the gate met through the dev door without
  touching Stripe. A development stand-in account (the sandbox's `acct_DEV…`, a seed persona's
  `acct_seed_…`) is never re-read from Stripe, and payout onboarding refuses it (409) instead of
  opening Stripe-hosted forms for an account Stripe has never seen. Outside development the
  door answers 404. In development, a Stripe refusal's message also carries Stripe's own code and
  sentence, so a misconfigured test account is diagnosable from the toast.

---

## 11. Multi-Currency & FX

The abstract intent ("price and be paid in your own currency; see prices in yours") is in
`PRODUCT_SPEC.md` §Escrow, Wallets & Finance #6. The **mechanics**:

- **Store-in-origin.** Every amount is `(amount_minor, currency)`, stored and **settled** in the
  currency it was entered in. No priced entity is currency-less (all already carry `currency`).
- **Settlement is per currency** (Decision #337, ruling M5 (a), narrowed by #423 (B)). Money is
  priced, held and paid out in the nine **settlement currencies** (`settlement_currencies`: GBP USD
  EUR CAD AUD JPY SGD CHF ZAR); AED, INR and NGN are display-only. Nothing is priced outside the nine:
  a project, listing, product or service blueprint in another currency is refused
  (`org.trg_settlement_currency`, 22023). A payout transfers in the wallet's own currency, from the
  platform's Stripe balance in that currency, and is never converted at payout. A Transfer Stripe
  refuses because that balance is short (`balance_insufficient`) returns the money to the wallet
  (`finance.fail_payout`) and raises a money alert (`finance.settlement_balance`, §13). The Stripe
  side is a human's: each non-GBP currency must be enabled as a settlement currency, with its bank
  account, in the Dashboard (§9).
- **An entity's currency comes from its owner's country** (ruling M5 (b)). One map,
  `org.fn_currency_for_country` (mirrored by `currencyForCountry` in `packages/types/finance/fx.ts`):
  the country's currency when it is a settlement currency, else GBP. It sets a team's and a
  business's wallet currency from the owner's **confirmed** country (`org.user_preferences.country`),
  an enterprise's from its registered country, and is the default for a new project or listing
  (`org.fn_entity_currency`: the owning team's, business's or enterprise's currency, else the
  person's), never the display preference and never USD. Browser signals (time zone, then the
  language's region) only **suggest** the country at sign-up, for the person to confirm, and choose a
  guest's display currency; they never set an entity's currency. Changing one's country later
  re-prices nothing that exists.
- **Base currency = GBP** (`security.platform_params.base_currency`) for system accounts, fees, and
  cross-currency bridging. `PLATFORM_BASE_CURRENCY` (`packages/types/finance/fx.ts`) mirrors it, pinned
  by a contract test (FA C16).
- **Every stored currency is an ISO-4217 code**: each currency column carries a `^[A-Z]{3}$` CHECK,
  and an amount in a sentence is printed with its code's ISO decimals (`finance.fn_currency_exponent`:
  JPY and ISK none, KWD three), never a hard-coded list (FA C10, C14; FINANCE DB8). That one list is
  `currencyExponent` in TypeScript, mirrored by the UI's currency store, the three pinned to each
  other for every three-letter code (`currency.contract.test.ts`, FBP SV5). An amount sent to Stripe
  follows Stripe's currency rules in one place (`toStripeAmount`): ISK and UGX ×100, a three-decimal
  currency floored to a multiple of 10, the nine settlement currencies unchanged (FA C11).
- **Snapshot-at-commit, on a conversion.** A row moved through a conversion captures the rate it used
  (`fx_rate`, `fx_base`, `fx_as_of` on `finance.transactions`/`escrows`), sourced from
  `finance.fx_rates`, so a statement reprints the rate applied, never today's. Every leg of a
  conversion (below) writes them, and so does every escrow a converted purchase funds, together with
  `fx_conversion_id` and `fx_source_minor`, what the escrow cost the payer in their own currency
  (Decision #435). The escrow columns are therefore written, no longer reserved (Decision #337, ruling
  Q0.2 (d), FA C7). A row in its own currency carries no rate.
- **Display conversion is read-time only.** Balances/prices are shown in the viewer's
  `org.user_preferences.preferred_display_currency` using the latest `finance.fx_rates` row; this
  **never** mutates stored amounts or affects settlement. Rates come from an **hourly FX feed** (ruling
  M5 (f); Decision #471; hourly since Decision #577): the `finance-fx-hourly` job records the 12 display
  currencies against GBP all or none, and a refused or failed feed records nothing, so the last rates stand. The provider is Open
  Exchange Rates (Decision #573; its paid plan is still the owner's to name); until its key is
  configured (`FX_FEED_URL`, `FX_FEED_API_KEY`), every converted figure uses the seed rate dated
  2026-08-01. Every converted figure carries a **staleness mark** naming its rate's date
  once that rate is older than `fx_rate_max_age_hours` (24) **market hours**, the age at which a
  conversion quote refuses it (ruling M5 (f)). A rate ages only while the market is open: the weekly
  closure, Friday 22:00 to Sunday 22:00 UTC, does not count (Decision #577, ruling #539 (a) B + C;
  `finance.fn_fx_market_hours`, mirrored by `fxMarketAgeMs`). The quote door and FxService age a rate
  this way now. Each quote ages on its own: a rate is read newest per currency, and a figure converted
  through two quotes is as old as the older. Every converted figure carries the mark from the server
  (its origin's `asOf`, `stale` and `provider`; FBP SV5), and every money surface renders it: the figure
  opens with `≈`, and its rate's date follows, "At stale rates from 1 Aug 2026" once stale (`MoneyView`,
  Decision #337, ruling M5 (f); FBP UI5).
- **Which display currency a page is drawn in: GBP-first** (Decision #674; `resolveDisplayPreferences`,
  `apps/web/utils/currency-resolution.ts`). Resolved on the server before the first figure, in this
  order, the first that answers winning:
  1. the signed-in viewer's `preferred_display_currency` (the JWT claim);
  2. a choice made on this device, the `pj.currency` cookie (the footer's currency control, the
     checkout band, Settings);
  3. the country the edge says the request comes from (`x-vercel-ip-country`, `cf-ipcountry`,
     `x-country-code`), mapped to that country's display currency;
  4. the country this browser's time zone, then languages, suggested on an earlier visit (the
     `pj.region` cookie, written by the client on a visit the order answered from step 5 or 6, which
     also re-draws that visit's figures once);
  5. the first `Accept-Language` tag that names a region (a bare language never picks a currency,
     Decision #207);
  6. **GBP**, never USD.

  The locale follows the account's, then `pj.locale`, then `en-GB`; a guest's `Accept-Language`
  never picks it. A reader shown pounds sees a plan's price alone; any other reader sees the converted
  estimate with the GBP charge beneath it. None of this moves a stored amount, a settlement currency
  or what Stripe bills.
- **A total over several currencies is an estimate that says so** (FA C13; ruling M5 (f); FBP SV5).
  A balance, the "All accounts" hero, a month's spend or a window's totals sums each currency exactly
  where it is held and converts that sum once, never each line. It carries `estimated` (anything was
  converted), `asOf` (the oldest rate used), `stale` (any rate used is stale) and `excluded`: a
  currency no rate converts is never added to the figure and never silently dropped from it, but
  named. A checkout states every origin currency's rate, at four significant figures (`1 NGN =
  0.0005051 GBP`, FA C9), and every figure is written in the viewer's locale (FA C12).
- **Paying in one's own currency** (rulings M5 (c), (d); Decision #435) — **built, switched off**
  (`fx_checkout_enabled` = false until counsel and a live feed). A purchase priced in another
  currency (a checkout, or since Decision #436 funding a stage or a paid revision round from its
  dialog) is converted between the payer's OWN wallets: their billing-currency wallet pays the
  quote's `from_minor` (`fx_conversion` principal + `fx_spread` margin), their wallet in the order's
  currency is credited exactly the order's figure (`fx_conversion`), and the order, the escrow and
  every payout then run in the seller's currency, unchanged.
  - **The conversion fee is 2.5%, and only a conversion is charged it** (Decision #764). A buyer may
    always pay in the currency the work is priced in instead, from a card or a wallet in that currency:
    nothing converts and there is no conversion fee. The choice is shown before the payer confirms.

  The numbers:
  - **Billing currency** = the billing country's currency (`currencyForCountry`), when it is one of
    the nine settlement currencies (`settlement_currencies`, Decision #423), else GBP. Never the
    display preference (ruling M5 (b)).
  - **Quote** (`finance.quote_fx_conversion`): the newest GBP-pivot rates, refused when older than
    `fx_rate_max_age_hours` (24); usable for `fx_quote_ttl_minutes` (30) and only once, for the one
    purchase it names (`checkout` · `escrow_lock` · `funding`). A page shows the figure as a preview
    (`finance.preview_fx_conversion`, which records nothing); the payer's press locks the quote at
    exactly the figure shown, in the same request as the charge, or refuses `price_changed` with the
    new figure for a second press (Decision #730). Money moves exactly as before.
  - **Margin** (the conversion fee) = `fx_spread_bp`, a per-currency map (`{"default": 250}`, 2.5%); a
    quote takes the higher of its two currencies' values, and the margin is disclosed before the payer
    confirms.
  - **Rounding** (Decision #187): principal = ⌊delivered × r_from × 10^e_from ÷ (r_to × 10^e_to)⌋ on
    the rates' ten decimal places; margin = ⌊principal × bp ÷ 10 000⌋; charge = principal + margin.
    `quoteConversionMinor` mirrors it exactly (pinned to the database's vectors).
  - **Refund** of converted escrow: its pro-rata share of what it cost the payer, ⌈refund × source ÷
    hold⌉, where the hold is the price, its deadline bonus and the service fee (`hold_total_cents`),
    never above what was paid — a whole refund returns exactly the charge, margin included —
    credited to the wallet that paid, in the payer's currency (an `unwind` conversion). The platform
    carries any rate drift.
  - **Never converts**: an automatic hold (a claim, the Chain Reaction, the auto-fund queue) or a
    payout. A balance converts only when its holder asks, below.
- **Converting between one's own wallets** (rulings M5 (c), (d); FBP DB18) — **built, switched off**
  behind the same `fx_checkout_enabled` until counsel answers #435 (a). A wallet holder sends an
  amount of Available money (the balance less active pots) and receives the other currency in their
  own wallet. The numbers:
  - **Pairs**: the nine settlement currencies only (`settlement_currencies`, Decision #423).
  - **Rate**: the newest GBP-pivot rates, refused when older than `fx_rate_max_age_hours` (24) market
    hours: never on a stale rate. No quote is locked: the figure is priced as the conversion runs and
    must still equal the amount received the holder was shown, else it is refused (`rate_changed`).
  - **Margin** = `fx_spread_bp` (the higher of the two currencies', `{"default": 250}`), paid by whoever
    converts, out of the amount sent: margin = ⌊sent × bp ÷ (10 000 + bp)⌋, so it is never more than bp
    of what is converted (Decision #187).
  - **Received** = ⌊(sent − margin) × r_to × 10^e_to ÷ (r_from × 10^e_from)⌋, floored in the target's
    minor units; `ownConversionMinor` mirrors it exactly. Example: £100.00 at 1 GBP = 1.17 EUR sends
    £2.43 margin and £97.57 at mid-market, and €114.15 arrives.
  - **Who**: the owner of a personal wallet; on a shared wallet a member who may `distribute`; a
    business passes the spend gate (active, KYB-verified, its envelope and approval threshold).
  - **Treasury**: money in each currency moves between the platform's Stripe balances only by an ops
    act; `finance.v_fx_own_conversion_net` is its per-currency read, shown on `/admin/ledger`'s
    Conversions section.

---

## 12. Payment Methods (spend vs earn)

Schema: `finance.payment_methods` (`method_role ∈ funding | payout | both`). Card data is **never**
stored — only an opaque Stripe reference + safe display fragments (`brand`, `last4`).

- **Funding** methods back a Stripe **PaymentMethod** (the client tap-and-pay / business top-up).
- **Payout** methods back a Stripe **Connect external account** (the freelancer/team withdrawal
  destination) — complements the pre-existing `finance.payout_accounts`.
- One default per role (`is_default_funding` / `is_default_payout`).

---

## 13. Money-Movement Rules

- **Recurring deposits** (`finance.deposit_rules`): standing top-ups (weekly/monthly, or `below_floor` — a
  business **floor top-up** that runs each time its default-currency wallet crosses below
  `low_balance_floor_cents`, Decision #172) from a funding
  method; consecutive failures increment `failure_count` (drives dunning / auto-pause).
- **Withdrawals** (`finance.begin_payout`, Decision #202): the wallet is debited, then a Stripe
  Transfer leaves for the owner's verified Connect account, which pays their bank on Stripe's schedule.
  - **Minimum: £50** (`security.platform_params.min_withdrawal_minor`, per currency in its minor units,
    roughly £50 each, Decision #764): GBP 50.00; USD 65.00; EUR · CHF 60.00; CAD · SGD 90.00; AUD
    100.00; JPY ¥10,000; INR ₹5,500; ZAR R1,200; NGN ₦100,000; AED 240.00; any other currency 5000 minor
    units.
  - **No withdrawal fee**, at any size or frequency (Decision #764).
  - **No minimum when a person's account is closing** (Decision #764). Once a person has scheduled their
    account's deletion (or their freelancer side's, for a freelancer wallet), that wallet may withdraw
    its **whole** balance whatever its size (`finance.fn_wallet_closing`). A balance below the minimum
    does not stop the closure being scheduled, but the erasure itself waits until the wallet is empty. It
    covers **person wallets only**: a team's or a business's vault is never closed by a person, and its
    last balance moves by a transfer (`finance.transfer_funds`).
  - **Destination:** a named payout method must be the owner's own and active; it is recorded on the
    payout. The Transfer always goes to the Connect account.
  - **Reversal** (`transfer.reversed`): the reversed part returns to the wallet (`payout_reversal`);
    a full reversal makes the payout `reversed`.
  - **Bank outcome** (Connect `payout.paid` / `payout.failed`): recorded beside the payout, and
    the people §8 names are told; nothing moves in the ledger (§8, Failed Withdrawal).
  - **Stuck payouts:** one still `pending` after `payout_stale_minutes` (**15**) is reconciled by a
    sweep every 10 minutes: completed from its Stripe transfer, re-sent under the same idempotency key
    within 23 hours, or returned to the wallet after that.
- **Payout schedules** (`finance.payout_schedules`, Decision #337, ruling M6): a standing withdrawal
  per owner and currency — `manual` · `scheduled_weekly` (each Monday, 00:00 UTC) ·
  `scheduled_monthly` (the 1st, 00:00 UTC) · `threshold` (whenever Available ≥ `threshold_cents`,
  which must be at least the currency's minimum). Saving one takes a withdrawal's authority (the
  owner, or `withdraw` on that currency's vault), and the saver becomes its **author**. Each due run
  pays out the **whole of Available** as a withdrawal by the author — the same gates, minimum and
  debit as a manual one, re-checked at the run — and a run below the minimum is skipped. A missed
  slot is skipped, never paid in a burst. A run that is refused (the author can no longer withdraw,
  is not payout-ready, the business is not verified, Stripe refused the transfer) moves nothing;
  **three in a row pause the schedule** and tell the author, and it runs again once somebody saves
  it. No retry loop. **Instant Payout** (`instant = true`) would charge
  `security.platform_params.instant_payout_fee_bp` to bypass the standard Stripe clearing window
  (§1.4) — **Planned** (ruling P3): the fee is unset (`null`) until priced, and a schedule cannot
  opt in.
- **The fee and minimum dials** (Decision #764; §1). Each is a `security.platform_params` row, per
  currency in its minor units, with a `default` for any currency it does not list. The table gives major
  units, each about the GBP figure at the seeded reference rates, to two significant figures. INR, NGN
  and AED are display-only (§11) and are listed for completeness.

  | Currency | 12% up to (`platform_fee_tiers`) | 10% up to (`platform_fee_tiers`) | Smallest commission (`min_platform_fee_minor`) | Service fee cap (`client_fee_cap_minor`) | Lowest stage price (`min_stage_price_minor`) | Smallest card charge (`min_card_payment_minor`) |
  | :------- | -------: | -------: | ----: | -----: | ----: | -----: |
  | GBP      | 1,000    | 4,000    | 1.00  | 50.00  | 5.00  | 20.00  |
  | USD      | 1,300    | 5,200    | 1.30  | 64.00  | 6.40  | 25.00  |
  | EUR      | 1,200    | 4,800    | 1.20  | 59.00  | 5.90  | 23.00  |
  | CHF      | 1,100    | 4,400    | 1.10  | 56.00  | 5.60  | 22.00  |
  | CAD      | 1,700    | 6,800    | 1.70  | 87.00  | 8.70  | 35.00  |
  | AUD      | 1,900    | 7,600    | 1.90  | 97.00  | 9.70  | 39.00  |
  | SGD      | 1,700    | 6,800    | 1.70  | 85.00  | 8.50  | 34.00  |
  | JPY      | 190,000  | 760,000  | 190   | 9,600  | 960   | 3,800  |
  | ZAR      | 23,000   | 92,000   | 23.00 | 1,200.00 | 120.00 | 460.00 |
  | INR      | 110,000  | 440,000  | 110.00 | 5,300.00 | 530.00 | 2,100.00 |
  | NGN      | 2,000,000 | 8,000,000 | 2,000.00 | 99,000.00 | 9,900.00 | 40,000.00 |
  | AED      | 4,700    | 18,800   | 4.70  | 230.00 | 23.00 | 93.00  |
  | `default` (minor units) | — | — | 100 | 5,000 | 500 | 2,000 |

  The dials that are one figure, or not per currency:

  | Dial                    | Value                | What it sets                                                                                  |
  | :---------------------- | :------------------- | :-------------------------------------------------------------------------------------------- |
  | `platform_fee_tiers`    | 12% · 10% · 8%       | The commission brackets above. Above the second bound the rate is 8%                          |
  | `platform_fee_bp`       | `1200` (12%)         | The first bracket's rate: what a surface quotes before it knows the client, and the flat rate in a currency `platform_fee_tiers` does not list |
  | `client_fee_bp`         | `350` (3.5%)         | The client's service fee                                                                      |
  | `bank_first_minor`      | GBP 250.00 · EUR 290.00 | The payment from which Pay by Bank is offered first (§1.4). No `default`                   |
  | `earned_placement_days` | `7`                  | How long one earned Promoted placement runs (§16.7)                                           |

- **Income Smoother** (`finance.income_smoothing`): buffers earning peaks and tops up troughs into a
  salary-like monthly figure. **Fee ~0.5%** (`income_smoother_fee_bp = 50`). **Eligibility gate:**
  `income_smoother_min_months = 3` months of earnings history **and** ≥
  `income_smoother_min_volume_cents` lifetime volume (the volume floor defaults to `0` pending
  pricing sign-off — set a concrete figure when the economics land). **Planned** (ruling M6): it
  needs a `PRODUCT_SPEC.md` entry and a disbursement design before its engine is built, and
  enrolment is locked meanwhile.
- **Pots** (`finance.wallet_pots`) are **earmarks inside the wallet**, never a separate balance
  (Decision #337, ruling M6): named (`tax` / `savings` / `goal` / `general`, with an optional goal
  amount), each labels part of the wallet's own money, so the wallet's balance stays the total and
  **Available to spend = balance − Σ active pots**. A pot with `auto_allocate_bp > 0` earmarks that
  share, floored, of each income credit as it matures (an escrow release, a team share or finder
  fee, a vault cut, a fair-exit payout, a product sale; never a top-up, refund or transfer), and the
  dust stays Available — the **tax-pot auto-set-aside** (a new tax pot's suggested share is
  `tax_pot_default_bp`, opt-in, `0` by default). A wallet's active pots together earmark at most 100%
  (Σ bp ≤ 10000). The owner of a personal wallet, or a `distribute` holder on a shared one, saves
  pots and moves Available money into or out of them; a pot is archived only when empty, never
  deleted. A spend, payout, transfer or distribution never reaches earmarked money; a chargeback or
  refund recovery can, and then shrinks the pots newest first. An earmark moves no money, so the
  conservation identity is unchanged. The wallet's Pots dialog (FBP UI3) saves pots and moves money
  into and out of them, and the wallet states **Available** (balance − Σ active pots) and
  **Earmarked** (Σ active pots) side by side; its total balance still sums every state. Clients read
  pots and write them only through the doors.
- **Deadline bonus** (Decision #337, ruling M7 (A); Decisions #468 (A), #572; FBP DB13): a client
  may offer a bonus for delivery by a stage's due date, on one-off and pipeline projects alike, of
  **+10%** of the ticket's price in that stage, floored to the minor unit (`deadline_bonus_bp =
  1000`, the starting dial; `DEADLINE_BONUS_RATE = 0.1` is pinned to it). A ticket on a project with
  the bonus terms on, whose stage (else the ticket) has a due date, holds **price + bonus + service fee
  in one hold**: one debit, one escrow row recording all three, and every quote (stage funding, a ticket
  line, a card lock, a conversion) and the payer's spend gate and approval count the whole hold. The
  bonus carries no service fee and no commission (§1.1).
  - **Met** ⇔ the submission the release settles (the one approved, or the one still awaiting review
    when the whole stage is approved) was **sent before 00:00 UTC on the day after the due date**
    the escrow is judged against: that stage's own date, else the ticket's (#572 (a), (b)). The
    client's review time never counts. The date is fixed when the escrow is bound to its payee at
    the claim (#572 (c)); a ticket date cleared before the claim gives the bonus back at once.
  - **Paid:** the payee is credited `amount + bonus − commission`, the commission on the amount alone.
  - **Missed**, or **any other exit** (Fair Exit, a dispute ruling, a refund of the escrow — removal
    before work, the claim TTL, the prepaid sweep, a cancelled project): the payee gets what that
    exit pays on the amount, and the bonus goes back to the payer at once, whole, as a
    `deadline_bonus_refund` credit.
  - A held bonus counts in the conservation identity's `held_escrows` until it is paid or refunded.
  - **A bought One-Off or Task** (Decision #468 (B), #582): the buyer may add the bonus at checkout
    beside a target date; each funded milestone's escrow holds its own floored bonus and the line
    charges exactly the holds (`marketplace.fn_scoped_service_bonus`). A target date alone holds none.
    An accepted quote offer takes the same choice on accepting (#582 (a), ruled A): the offer's one
    milestone holds `fn_deadline_bonus_minor` of its price, judged against its delivery date.

### 13.1 AML monitoring and the Safety Hold (Decision #529; #336 ruling I1 ⚖️, pending counsel)

The rules are `PRODUCT_SPEC.md` §Identity, Taxes & Compliance 3; these are the owner's starting dials,
each a `security.platform_params` row.

| Dial                       | Starting value                                                                                                                                                                                               | What it decides                                                                                                                                                                                |
| :------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aml_churn_min_minor`      | roughly £1,000 per currency: GBP · USD · EUR · CHF 1,000.00; CAD · SGD 1,500.00; AUD 2,000.00; JPY ¥200,000; INR ₹100,000; ZAR R20,000; NGN ₦2,000,000; AED 4,500.00; any other currency 100,000 minor units | A withdrawal of at least this, after at least this much settled card money (top-ups and card-funded escrow) the person put in, or that came into the wallet, inside the window, is rapid churn |
| `aml_churn_window_hours`   | **72**                                                                                                                                                                                                       | How far back that card money is counted                                                                                                                                                        |
| `aml_new_account_days`     | **30**                                                                                                                                                                                                       | An account younger than this is new                                                                                                                                                            |
| `aml_safety_hold_hours`    | **72**                                                                                                                                                                                                       | How long each trigger holds, from its own event                                                                                                                                                |
| `aml_safety_hold_triggers` | `sign_in_change`, `rapid_churn`, `round_trip`, `new_account`                                                                                                                                                 | Which events start a hold                                                                                                                                                                      |
| `aml_safety_hold_enabled`  | **false** ⚖️                                                                                                                                                                                                 | The switch. Off, nothing about money changes and only the signals are recorded. The owner turns it on, per environment, after counsel                                                          |

**The hold** (`finance.begin_payout`): with the switch on, a withdrawal is refused until the latest
end among its triggers. A sign-in change holds for 72 hours from the change; rapid churn from the
newest card payment behind it; a round trip from the signal; a new account from its newest card
payment, whatever its size. A held withdrawal moves nothing: no payout, no debit, no attempt key. The
person is told when they can withdraw, and retrying after then withdraws. A held scheduled run is
skipped, never counted against the schedule. The hold never touches `pending_release_days` or a
release's clock, so it neither shortens nor lengthens the escrow holding period (PRD-F15). Released
earnings already wait at least 3 days before they are Available (§7), as long as the hold itself, so in
practice the hold bites only money that is Available at once: top-ups, refunds and transfers in.

**The two-step reset hold** (Decision #612 (B); PRODUCT_SPEC §Authentication, a lost authenticator).
After an operator resets a person's two-step verification, their withdrawals wait
`mfa_reset_hold_hours` (**72**) from the reset's `user.mfa_reset` audit row, **whatever
`aml_safety_hold_enabled` says**. It is an account-takeover guard, not AML, so it is not ⚖️ and has
its own dial. A held withdrawal behaves as above, and its `safety_hold` signal names the trigger
`mfa_reset`. `finance.fn_safety_hold` applies it before it reads the switch (IDENTITY MFA3).

---

## 14. Vault Permissions, Caps & Approvals

Governs shared wallets (Business / Team / Enterprise).

- **Capability grants** (`finance.vault_permissions`, not a single role): `view` · `add_funds` ·
  `spend` · `distribute` · `withdraw` · `manage_members` · `manage_billing` · `approve_spend`.
  Enforced in-DB by `finance.fn_has_vault_capability`. **Reconciled 2026-09-28 (Decision #61):** the
  grants are a PROJECTION of the workspace capabilities (`org.workspace_capability` — contribute →
  `add_funds`, spend → `spend`, manage finances → `distribute`, withdraw → `withdraw`, approve spend →
  `approve_spend`, the owner → `manage_members` + `manage_billing`, and on a business a named
  admin's owner-granted `manage_billing` → `manage_billing`, Decision #238), rewritten on every membership
  change and on every change of owner; the per-kind `org.business_permission` / `org.team_permission` enums are retired. Deciding an
  over-limit spend needs `approve_spend`, not `manage_members` (which also carries `withdraw`). Moving
  your own money into a shared wallet (`finance.transfer_funds`) needs `add_funds`; belonging to it is
  not enough (FINANCE_AUDIT V4).
- **Spending caps** (`finance.spending_limits`, existing): per-member `cap_cents` per `weekly` /
  `monthly` / `total` period and an optional per-transaction ceiling; `spent_cents` tracked,
  `fn_check_spending_limit` enforced in the transaction that moves the money. A cap row, and a spend
  request, is read by the member it binds and by holders of `distribute` or `approve_spend` (the owner
  included) — `finance.fn_reads_wallet_envelopes`, Decision #238. **Changing a member's period**
  (Decision #246) carries over what the current window counted — `spent_cents` is never reset by a
  period change, unless that window had already lapsed, when there is nothing to carry — and the new
  window ends at the next weekly or monthly boundary (`total` never resets). Setting it on a row with
  a ceiling is Business Pro's, like the ceiling itself (§16.1).
- **One spend gate for business money** (`finance.fn_assert_business_spend`, BUSINESSES_AUDIT BF19 /
  BF21 / BF22): every door that moves a business's pooled money — the basket, paying on account, a
  transfer out, funding a stage, ticket or paid revision, the card escrow lock, and the escrow holds —
  requires an **active** business (`org.fn_assert_business_active`, `55000 business_not_active`,
  Decision #236) that is **KYB-verified**, counts the spend against the envelope of the **member who
  acts** (never the project owner's, unless no person acts: a claim, the Chain Reaction or the
  auto-fund drain spends as the project owner) **once** per spend (a basket's ticket line, and its
  One-Off or Task line (Decision #751), counts against the buyer at the basket, not again at its
  hold), and applies the approval threshold. The
  threshold is the wallet's own `approval_threshold_cents`, else the platform's
  `vault_approval_threshold_cents` in the wallet's currency — one resolver, `fn_business_threshold`,
  for every reader. The platform default is a **per-currency map** in each currency's minor units,
  like `min_withdrawal_minor` (§13), with a `default` for any currency it does not list (Decision
  #337, ruling M5 (e)); it is seeded `{"default": 0}`, no threshold in any currency. Team and
  personal spending are not governed by this gate.
- **Approval thresholds** (`finance.spend_approvals`): a spend at/above the threshold above (or
  over a member's cap) is refused (`PA403 needs_approval` / `over_limit`) until a request for that
  same thing is approved by a member holding `approve_spend` who is not the requester — the owner's
  own spend included (#239 (e)). The member files it at checkout, and the auto-fund drain files one
  for a ticket. A request is bound to the one thing it approves — a basket at checkout, a ticket,
  stage or paid revision to fund, a transfer's destination (an invoice ref is accepted but never
  needed: paying an invoice settles debt and reads no envelope or threshold) — at the amount it was
  filed for, and is **spent exactly once**: the charge for that same thing, at or under that
  amount, by the member who asked (any spender for a ticket's automatic hold), redeems it in the
  same transaction as the money movement. A charge above the approved amount needs a new approval. A request lives
  **7 days** from filing, deciding and spending included; there is one open request per thing. An
  hourly sweep expires every request still waiting past its 7 days (`finance.fn_expire_spend_approvals`).
  The member who asked may **withdraw** it while it waits (`finance.withdraw_spend_approval`,
  Decision #246): it becomes `withdrawn` — never decided, never spent, nothing moves — and the thing
  it named is free for a new request.
  **Business wallets only** — a team has nobody holding `approve_spend` to decide one. The request's
  states — pending → approved → consumed · rejected · expired · withdrawn — are
  `PRODUCT_MANAGEMENT.md` §3.5 (Spend approval).
- **Audit** (`finance.ledger_audit`): immutable who/when/amount for every
  add/spend/distribute/withdraw.
- **Team smart-splits** (`finance.split_rules` template → `finance.contribution_agreements`
  per-member, §5): **Co-op** `(100% − Vault%) / N` · **Finder's Fee** (fixed % to originator,
  remainder split) · **Benevolent Dictator** (100% to Team Vault); Finder's Fee and Benevolent
  Dictator are Pro Team templates (§5). **Deterministic remainder
  rounding:** after integer division, any leftover minor unit(s) go to the **Team Vault**, so a
  split always sums back to the released total (the ledger nets to zero).
- **Agency treasury** (Decision #337, ruling M10 (c)): an agency runs **per-engagement contribution
  agreements** on its one split rule. There are no squads or nested treasuries (master vault →
  department → squad) and no `nested_split_rules` key.
- **Two remainder rules — money and stake — kept apart on purpose:**
  - **Money dust → the Team Vault.** A release divides minor units: every cut is floored, and the
    leftover (under one minor unit per staked member) is credited to the vault with its cut
    (`finance.fn_team_split_plan`). The same inputs always give the same ledger, and member credits +
    finder's fee + vault = the release less the stage commission, exactly.
  - **Stake remainder → the largest absorber.** When a member leaves, their basis points are
    redistributed across the remaining (unheld) stakes by the team's split rule (confirmed by
    Decision #337, ruling M10 (b)) and the rounding remainder goes to the member absorbing the most
    (`org.fn_rebalance_departed_stake`). It cannot go to the vault: stakes must total 10000 bp and
    the vault holds no stake — its share is the rule's `vault_bp`, taken off the top before stakes
    divide the rest.

---

## 15. Invoicing, Statements, Refunds, Reconciliation & Idempotency

- **Intervaled invoicing** (`finance.invoices`, existing) — see `PRODUCT_SPEC.md` §Escrow, Wallets &
  Finance #4 (Business Invoicing & Intervaled Billing): per-payout lines consolidated into a
  `consolidated_monthly` invoice, issued on the business's `org.business_profiles.billing_day`
  (1–28, set through `finance.set_invoicing_terms`; the 1st when NULL) — Decision #168. One invoice
  per currency, Projective as issuer, escrows selected by `released_at`; total = escrow (the share
  released, after anything a ruling took back) + bonus + service fee (the part earned) +
  tax (the seller's commission is shown, already inside; the tax is the period's stored order tax, §9.1); **due 14 days after issue** (`invoice_due_days`);
  idempotent per business, period and currency. Run daily by `finance.fn_run_billing_cycle` (pg_cron
  02:20 UTC), which also marks overdue invoices — Decision #172.
- **Paying on account** (Decision #172): `finance.place_on_account_order` credits the business
  wallet (`on_account_credit`) and pays the order from it; the period's credit is the invoice's
  amount due, settled by `finance.pay_invoice` (`invoice_payment`); an overdue invoice withdraws the
  route. **Limit per currency** (`on_account_limit_cents`, a per-currency map in each currency's
  minor units, Decision #337, ruling M5 (e)): **GBP 25,000.00** owed (product owner 2026-10-10), and
  about £25,000 in each other display currency — £25,000 at the seeded reference rates, rounded to
  two significant figures, pending product sign-off: USD 32,000.00; EUR 29,000.00; CHF 28,000.00;
  CAD · SGD 43,000.00; AUD 48,000.00; JPY ¥4,800,000; INR ₹2,700,000; ZAR R580,000; NGN ₦50,000,000;
  AED 120,000.00. The map has no default: a currency it does not list cannot be bought on account
  (`PF402 limit_not_configured`) rather than be judged by one flat figure.
- **Auto-funding & low balance** (Decision #172): `auto_fund_mode` (`off` · `add_to_basket` ·
  `from_wallet`) per business, `projects.auto_fund_override` per project; `low_balance_floor_cents`
  warns once per crossing (`wallet.low_balance`).
- **Statements** (`finance.statements`): a monthly consolidated statement over the calendar month,
  issued on the **1st** for every wallet by `finance.fn_generate_statement`, PDF-ready
  (`opening`/`closing`/`total_in`/`total_out`/`total_fees`).
- **Refunds & chargebacks:** recorded as **negative** `finance.transactions` lines
  (`reason ∈ refund | chargeback | escrow_refund | fair_exit_refund | service_fee_refund`); the chargeback
  **case** (Stripe dispute) is tracked in `finance.chargebacks`.
  - **A card refund made at Stripe** (the Dashboard or the API, `charge.refunded`) is taken back from
    the wallet the card payment credited, by the newly refunded amount only (Stripe reports a running
    total, so a partial refund twice debits each part once). What that wallet can no longer cover —
    the payer spent it, or an escrow now holds it — is recorded on the payment as unrecovered, the
    platform's loss, and sent to ops; the balance never goes negative and no escrow is unwound
    automatically.
  - **An operator's card refund** (FBP MR3; Decision #464 (A)): only a platform operator starts one,
    from `/admin/ledger`, after a sign-in in the last 10 minutes, for (i) a payment on
    `finance.v_ops_unledgered_payments` or (ii) a top-up support agrees to return while its wallet
    still holds it (never more than the balance now). `finance.begin_card_refund` records who, why and
    how much (`finance.card_refunds`) BEFORE Stripe is asked, and refuses an amount above what is
    refundable (what Stripe received, less what is refunded, less what is already asked), a payment
    with an open chargeback and one from the other Stripe mode. Stripe's `refunds.create` runs under
    the row's own idempotency key and the `re_…` is bound once. **The money still moves only in the
    webhook**: `charge.refunded` takes the newly refunded part back as above and attributes it to the
    refund it belongs to (`applied_minor`: what the wallet gave back, what the platform carried). A
    payment the ledger never credited (a settlement held for reconciliation) is refunded with nothing
    debited and no loss, and once all that arrived is refunded it leaves the ops list. A refund that
    fails or is canceled (`refund.failed`) gives exactly what it took back, once: the wallet is
    credited `card_refund_reversal` and the platform's loss lifted, and ops is told to return the money
    another way. A converted payment (#435) was charged and credited in the payer's own currency, so it
    is refunded in it and the debit is the payer's pinned share, from the wallet it was paid into. A
    refund made in the Stripe Dashboard is recorded from its `refund.*` event (`origin = 'stripe'`,
    no operator). Payers withdraw to their bank; there is no self-serve refund to card (ruling B was
    rejected: Stripe keeps the processing fee, so each would be a platform loss).
  - **A digital product** (Decision #337, ruling M8) is not refunded after its first download,
    except for non-delivery or a defective file, through a dispute; recovery comes from the seller's
    pending row first (§7). **While the sale clears** the buyer may cancel the line instead (FBP DB21,
    `finance.cancel_order_line`): what they paid comes back to the wallet that paid, at once
    (`order_refund`); the seller's still-clearing credit is taken back in full; the line's fee, and a
    promo share the platform funded, stop counting; and the purchase stops downloading. ⚖️ A
    delivered line is refused only once `finance.delivered_refund_refusal` is on. **After a download,**
    still inside the window, a missing or faulty file is a dispute (FBP DB21,
    `finance.open_order_line_dispute`): the seller's clearing credit is frozen (`on_hold`) and an
    operator rules. Upheld, the buyer is refunded from that credit as a cancel would; dismissed, it
    clears to the seller. Never split; one report per line; once the sale has cleared, support
    handles it.
  - **An escrow refund** is recorded on the order line it bought (ruling M8; Decision #469): partial
    refunds accumulate on the line, its service fee included, and refunded in full it is `cancelled` when
    no delivery had begun and `refunded` when it had. The order is `cancelled` when every line is, and `refunded`
    when every line is refunded or cancelled with at least one refunded. A refund of an escrow no
    order paid for touches no order. **Built** (FBP DB19; `PRODUCT_MANAGEMENT.md` §3.5, Checkout
    order).
- **Promo codes** (ruling M8): the code is recorded on the order, and by default an account redeems
  a code once, configurable per code (`max_redemptions_per_account`; none means no limit). Every
  order of the account counts, refunded or not, so a refund gives no redemption back; the basket
  refuses the code before checkout does. **Built** (FBP DB19).
- **Who issues a code, and who pays for it** (Decision #485): a **seller's** code (`promo_codes.issuer_*`:
  a person, or a team through a `publish_listings` holder) discounts only that seller's product lines,
  narrowed to the listings it names (`listing_ids`), and the seller funds it: the line's commission
  base is what the buyer paid (§1.2). A **platform** code (no issuer; operator-only, no door yet)
  discounts every product line and the platform funds it: each seller is credited and charged
  commission as if it had not applied, and the share, recorded on the line
  (`order_lines.promo_funded_by = 'platform'`), is the platform's cost, a `losses_promos` term of
  `finance.v_conservation_identity`. That cost may exceed the line's commission. No code discounts an
  escrow line. **Built** (MARKETPLACE CK2, Decision #536).
- **Reconciliation:** internal self-consistency via `finance.v_wallet_reconciliation` (materialised
  balance vs ledger sum → `drift_cents` must be 0), checked nightly with the running balance by
  `finance.fn_reconcile_wallets`, which reports drift to ops and never corrects it; the ledger
  itself is append-only (Decision #186). After it runs the per-currency
  conservation identity (§6; Decision #337, ruling M2 (A); `finance.fn_check_conservation`, one
  `ops.log_entries` row per currency per night, `error` for any imbalance), which also never
  corrects; operators read both, and the escrow-age figures (MR7), on `/admin/ledger`. An `error`
  row from either, or a night with no row at all, alerts a person by webhook and email within minutes
  (MR4, Decision #461). **The external reconciliation** (FBP MR5, Decisions #460, #600) runs once a
  day after both, because both compare the ledger with itself and cannot see a lost or misapplied
  webhook. It reads the platform's Stripe balance and every balance transaction since its last run
  through a port with no write method, matches each line to its ledger fact by id (a charge to its
  payment, a refund to `finance.card_refunds`, a dispute to its chargeback, a transfer to its payout)
  and checks, per balance currency: (a) the last run's balance plus the window's activity is
  Stripe's balance at the window's end, so the list is whole; (b) Stripe's balance now is
  `finance.v_stripe_expected_balance` (card money in, less refunds, lost chargebacks and transfers;
  a withdrawal not yet sent still counts, the funds of an open dispute do not), a ledger currency
  carried at the rate Stripe settled it at, plus Stripe's fees, the platform's own bank payouts and
  its adjustments, none of which is ledgered. A gap writes one `finance.stripe_reconciliation`
  error, which MR4 routes; a line it cannot account for is an item an operator resolves with a note
  on `/admin/ledger`. Nothing is corrected. A conversion
  (§11, Decision #435) is reconciled on its own too: `finance.v_fx_conversion_reconciliation` sets
  each `finance.fx_conversions` row against its ledger legs (principal, margin and credit; every
  drift must be 0), and `finance.v_fx_exposure` totals the platform's net position per currency
  pair.
- **Converted refunds and invoices** (Decision #435): a refund of converted escrow returns the
  payer's pinned share in their own currency (§11). An on-account order paid through a quote is
  credited, limited and invoiced in the business's billing currency, so a business sees one
  invoice currency however its sellers price.
- **Idempotency** (`finance.idempotency_keys`): every money-mutating request presents a key; a retry
  replays the stored response rather than re-executing — retries **never double-move money**.
- **Tax docs:** any form Stripe makes available stays in the seller's Stripe Express dashboard, which
  Settings → Verification & payouts → Tax documents points to (§9). Projective stores no tax number,
  only the payout-account reference to Stripe's record, and the residence certificate a seller
  chooses to upload and show to one client (Decision #527).
- **Notifications:** finance events route through `comms.fn_notify` — low balance, escrow funded,
  payout cleared, deposit failed, invoice due, cap exceeded, approval requested.

---

## 16. Subscriptions, Entitlements & the Standing Ladder

Schema: `finance.plans` / `plan_prices` (SBP S2) / `plan_entitlements` / `subscriptions` / `entitlement_grants` /
`standing_commission_tiers` / `negotiated_rates` / `allowance_periods` / `allowance_ledger`
(migrations `20260724112000`, `20260724113000`) and `org.standing_levels` / `entity_standing` /
`create_mastery` / `achievements` / `quality_streaks` (migration `20260724111000`). Zod SSOT:
`@projective/types/finance` (`plans.ts`, `entitlements.ts`) and `@projective/types/org/standing.ts`.
Abstract rules live in `PRODUCT_SPEC.md` §Standing, Mastery & Progression; the numbers live here.

**The governing design constraint** (product owner, 2026-07-24):

> _"A user should never feel suffocated by the tier they are on. It should feel like the features
> they have are plentiful, and upgrading to a higher tier just makes sense."_

Every magnitude below is held against that constraint — the free tier is generous by intent, and
each ceiling exists for anti-spam or shared-resource fairness, not as a toll.

### 16.1 The entitlement matrix (starting dials)

**Individuals** — the freelancer plan _contains_ the client plan, because a freelancer is a
superset of a client. There is no separate buyer plan to reconcile.

| Lever                              | Free                 | Pro (£12.99/mo · £99/yr) |
| :--------------------------------- | :------------------- | :-------------------- |
| Private draft projects             | **Unlimited**        | Unlimited             |
| Active public projects             | 3 concurrent         | 15 concurrent         |
| Published listings (seller)        | rung base: 10 → 50 | **2×** the rung base |
| Weekly proposals                   | 50 + rung bonus      | 150 + rung bonus      |
| Proposal buffer                    | 3 per 10h            | 5 per 10h             |
| Teams owned                        | 3                    | 6                     |
| Businesses owned                   | 1                    | 3                     |
| Teams / businesses **joined**      | **Uncapped**         | Uncapped              |
| Stored assets (`storage_megabytes`) | **25 GiB** (25 600) | **150 GiB** (153 600) |
| Plan's Promoted placement, full analytics | —           | ✅                   |

**Entities** — attached to the team/business itself, not to its owner.

| Lever                      | Team Free | Pro Team (£29/mo · £280/yr) |   | Lever                      | Business Free | Business Pro (£39/mo · £380/yr) |
| :------------------------- | :-------- | :-------------- | - | :------------------------- | :------------ | :----------- |
| Members / seats            | 3         | 10 included, then £3.50/seat/mo |   | Concurrent public projects | 3             | 25           |
| Concurrent public projects | 2         | 15              |   | Managers (admins + `manage_projects` holders) | 2 | 10 included, then £4.00/manager/mo |
| Proposal pool              | 50/wk shared | 150/wk dedicated |   | Pooled wallet              | basic (KYB to operate) | full + caps  |
| Stored assets              | 25 GiB    | **500 GiB**     |   | Stored assets              | 25 GiB        | **500 GiB**  |
| Advanced vault splits      | —       | ✅             |   | Intervaled invoicing       | —           | ✅          |
| Plan's Promoted placement  | —       | ✅             |   | Departments                | 0             | 5            |

**Standing earns Promoted placements beside the plan's slot**, on every plan, Free included (§16.3,
§16.7; Decision #764). No plan changes the stage commission, the product commission or the client's
service fee (§1.1, §1.2).

**Advanced vault splits** are the Finder's Fee and Benevolent Dictator templates (Decision #226 (d)).
They are enforced from day one, with no switch: `finance.save_split_rule` refuses a team whose plan
lacks the template's `split_template_<type>` flag (§5).

**Business Pro gates** (Decision #230 (e)): monthly intervaled invoicing
(`intervaled_invoicing`) and the full pooled wallet (`pooled_wallet_full`: per-member caps, an
approval threshold) refuse a Business without Business Pro while the switch over them —
`security.platform_params.business_plan_gates_enforced` — is on; off, nothing is refused. Each
environment sets its own, and a missing row reads as on. **The switch is seeded on** since
`/pricing` sells Business Pro (Decision #472; SBP S4, `86c9048c`); an environment that sells no plan
sets it off. It is not one of the fail-open family in §16.2, and the split templates above stay
enforced. The manager cap (`business_managers`)
counts admins plus every member whose role or own grant may manage projects, and the pending
invitations that offer such a role (Decision #230 (b)); a downgrade removes nobody, it refuses the
next manager. Business Free allows 2; Business Pro includes 10 and bills each further manager at
£4.00 a month (Decision #252, ruling S2). Clearing a cap or a threshold, and returning to
per-transaction invoicing, are never refused. Each refusal is `PK402` naming the entitlement, which
the console answers with an upgrade notice (`database/finance/Functions.md` § Business plan gates).
The ownership cap (`businesses_owned`: 1 Free / 3 Pro, Decision #230 (f)) is a personal-plan limit,
always enforced when a Business is created — no switch governs it (`org.create_workspace`,
`55000 plan:`).

A team must hold **≥ 2 members** before it may send proposals.

**Seeded** (Decision #252, ruling S2; SBP S2): Team Free caps 3 seats and draws on a 50/wk team pool;
Pro Team's `team_seats` and Business Pro's `business_managers` are uncapped, with 10 included
(`finance.plans.included_seats`). A seat or manager past the included number is never capped, only
billed: the seats held when the plan was bought are billed with it, and a job keeps the billed count
in step every 5 minutes (SBP S4, `581d193a`; #618 (4)) — the owner's choice over a cap (Decision #252 flag (a), ruled
2026-11-30). S4 bills each seat past `included_seats` at `per_seat_cents`.

**Agency and Enterprise** — two plans with one price (Decision #252, ruling S2): **£89/mo** base
with 15 seats included, then **£6.00 per seat a month**; annual by custom contract.

| Lever                      | Agency (`team_agency`, a team plan)                  | Enterprise (`enterprise`)                          |
| :------------------------- | :--------------------------------------------------- | :------------------------------------------------- |
| Seats                      | 15 included, then £6.00/seat/mo                      | 15 included, then £6.00/seat/mo                    |
| Concurrent public projects | Unlimited                                            | Unlimited                                          |
| Proposal pool              | 300/wk + 18 per 10h — finite, never seat-scaled (S3) | — (a buyer)                                        |
| Stored assets              | 2 000 GiB (2 048 000 MiB)                            | 2 000 GiB (2 048 000 MiB)                          |
| Departments                | — (a team has none)                                  | Unlimited, with nested businesses                  |
| SSO                        | —                                                    | SAML first — **Planned**, hidden (#336, ruling S7) |
| Audit-log retention        | 730 days                                             | 730 days                                           |
| Custom treasury export     | ✅ (`custom_treasury_export`, else 402 — ruling S4)  | —                                                  |
| API access                 | **Planned**                                          | **Planned**                                        |
| Account manager            | Dedicated                                            | Dedicated                                          |
| Stage commission           | 12%, 10%, then 8% per client (§1.1), as on every plan; a flat rate only by contract (§16.4) | Its sellers pay 12%, 10%, then 8% (§1.1); a flat rate only by contract (§16.4) |
| Client service fee         | 3.5%, at most £50 a stage, paid by its clients       | 3.5%, at most £50 a stage                          |

Enterprise keeps consolidated cross-department invoicing. **Seeded** (SBP S2): the `team_agency`
row and its entitlements, and Enterprise at £89 + £6.00 a seat with 2 048 000 MiB of storage, both
with uncapped seats and no annual price row (annual is a contract); probe `agency_plan.sql`.

**Uncapped joining is deliberate.** Owning entities is metered; _joining_ them is not. Joining is
the viral motion of the platform, and capping it would suppress exactly the behaviour that grows
supply.

### 16.2 Proposal allowances (distribution, not a paywall)

- **Weekly allowance** — 50 (Free) / 150 (Pro), plus the earned rung bonus (up to +40). Both
  figures are chosen to be comfortably above real usage: 50 is enough for a freelancer to thrive
  without ever subscribing, and most will not spend it.
- **The buffer** — a rolling drip of 3 (Free) / 5 (Pro) proposals returned every 10 hours, capped
  at `proposal_buffer_hold_multiple` × the drip. A spend needs **both** weekly headroom and a
  buffer token, so a week's allowance can never be dumped into one hour of spam.
- **Team pools** (Decision #252, rulings S2, S3): Team Free draws on a **50/wk shared** team pool,
  Pro Team on a **150/wk** dedicated pool, and Agency on **300/wk** with a buffer of **18 per 10h**
  (`proposal_buffer_per_10h`) — finite, and never scaled by seats. A team's application spends the
  team's own pool, never a member's (`projects.fn_meter_application_allowance`); the pools are
  seeded (SBP S2).
- **Withdrawing a proposal refunds the unit.** Selectivity should never be punished twice.
- **Never sold à la carte.** A paid tier _raises_ the ceiling; it never removes it. The moment deep
  pockets can buy raw proposal volume, the anti-spam promise — the entire point of the mechanism
  — is broken, and the platform has rebuilt Upwork Connects.

**Enforcement is fail-open until tuned.** `security.platform_params.proposal_allowance_enforced` and
`footprint_caps_enforced` both default to `false`: the caps are **metered** from day one but refuse
nothing until a human flips them. Every magnitude on this page is a dial to be re-fitted against
`analytics.events` (`allowance.*`, `entitlement.denied`) — see
`documentation/database/analytics/`.

### 16.3 The Standing ladder (earned, never purchasable)

Standing is the discretised rung of the Reliability Index ($R_i$) — see `PRODUCT_SPEC.md`
§Reputation & Discovery. Two paths up the same mountain: **earn it** (rung) or **accelerate it**
(Pro), and they stack.

| Rung               | Min score | Min stages | Free listings | Proposal bonus | Discovery weight | Days to clear after the client's Approve | Earned placements a quarter |
| :----------------- | --------: | ---------: | ------------: | -------------: | ---------------: | ---------------------------------------: | --------------------------: |
| **L1 New**         |         0 |          0 |            10 |            — |           1.00× |                                        7 |                           0 |
| **L2 Established** |        55 |          5 |            15 |            +10 |           1.05× |                                        7 |                           0 |
| **L3 Trusted**     |        70 |         20 |            20 |            +20 |           1.10× |                                        5 |                           1 |
| **L4 Expert**      |        82 |         50 |            30 |            +30 |           1.15× |                                        4 |                           2 |
| **L5 Elite**       |        92 |        120 |            50 |            +40 |           1.20× |                                        3 |                           3 |

**A rung changes no price** (Decision #764). The commission taper ended: products pay 8% at every rung
(§1.2), and the stage commission falls only with what one client has paid one seller (§1.1). What a rung
earns is more listings and proposals, discovery weight, faster clearing of stages the client approved
themselves (§7), and Promoted placements each calendar quarter (§16.7).

Pro **doubles the listing column at every rung** — it multiplies what was earned rather than
replacing it, so a high-rung free user feels rewarded and Pro reads as an accelerant, not a gate.

**Score inputs** (all client-valued; every weight is a `security.platform_params` dial, below, and
each term's points are exposed in `org.entity_standing.components`): stage completion 25 · on-time
delivery 25 · client reviews 20 (`client_rating_avg / 5`: the Bayesian mean of the subject's revealed
client reviews, §16.7's prior of 5 reviews at the provider-track mean, 0 until the first; the peer
track is reserved and not scored, Decision #489) · dispute-free rate 15 (0 until the first escrow) ·
$W_i$ reliability 10 · tenure 5 · estimate accuracy 0 · load resilience 0, minus active
`security.penalties` severity. A term's points are its weight's share of all the weights, times 100,
times its 0–1 figure: while the weights sum to 100 that is the weight itself, and raising one dial
scales the others down rather than lifting the 100-point ceiling the rung floors assume (owner, #597
flag (c), Decision #609). A review change recomputes only the subject it rates
(`org.fn_refresh_standing_reviews`); a perfect record past the minimum history scores 100, over
Elite's 92. **Never raw earnings and never raw proposal counts** — ranking by spend or by volume is
the pay-to-win trap this ladder exists to avoid.

**Courtesy-call no-shows** (Decision #343, ruling C6 D7; the weight is Decision #419). A
presence-verified no-show on a free call is one `security.penalties` row against the absent person.
Its dials are platform parameters:

| Dial                            | Value    | Meaning                                                         |
| :------------------------------ | :------- | :-------------------------------------------------------------- |
| `call_no_show_penalty_points`   | 2 points | Taken off the score while the penalty is active                 |
| `call_no_show_penalty_days`     | 90 days  | How long it stays active before it lapses                       |
| `call_no_show_pair_window_days` | 30 days  | At most one penalty per marker and marked person in this window |

Low on purpose. One mark moves the score by two points, so it costs a rung only to a seller already
within two points of that rung's floor, and the 30-day window holds any one counterparty to about
six points a quarter. A paid call's no-show is answered by money (§4), never by Standing.

**Workload-report penalties** (PRODUCT_SPEC §Dispute Mechanism: Workload Intensity Reporting;
Decision #597 (A)). A lapsed report penalises both sides, and a moderator's bad-faith flag penalises
the reporter. Each is one `security.penalties` row on the 0–10 scale; its dials are platform
parameters:

| Dial                           | Value   | Meaning                                                                    |
| :----------------------------- | :------ | :------------------------------------------------------------------------- |
| `client_no_adjust_penalty`     | 2       | The client who lets the window lapse, on trust                             |
| `reporter_no_response_penalty` | 1       | The reporter on the same lapse, on trust (Standing; Decision #629)         |
| `freelancer_bad_faith_penalty` | 3       | A moderator's bad-faith flag, on the reporter's rank (PROJECTS EX4)        |
| `workload_report_penalty_days` | 90 days | How long each stays active before it lapses                                |

A trust penalty reaches the subject's Standing when it holds one; a rank penalty (the bad-faith flag)
reaches only the discovery rank, through its profile's cached severity (Decision #629). A business client holds no Standing, so its trust penalty is recorded and
read by nothing yet (Decision #597 flag (a)).

**Delivery efficiency** (Decision #338, ruling P4; ruled #597 (B), (C); built #609). Three terms
measure how efficiently a provider delivers, each from their settled tickets:

- **On-time delivery** (deadline adherence; the on-time input above, not a twin): a delivered
  ticket's first sent submission on or before its deadline (its own due date, else its stage's),
  over the delivered tickets that had one. A ticket with no deadline counts neither way.
- **Estimate accuracy**: the freelancer's optional date at claim against the first sent submission,
  1 − min(1, |delivered − estimated| ÷ (estimated − claimed)), averaged. A claim with no estimate
  counts neither way.
- **Load resilience**: the median hours per unit of $W_i$ from claim to delivery while they held
  nothing on another project, divided by the same while they did, capped at 1.

Below the minimum history each term reads the platform median of the providers who have it (the
baseline), so a newcomer scores mid-field, never zero. The same three, at their weights, are the
`reliability_efficiency` composite search ranks on (§16.7; on-time alone while the other two weigh
0). A settled ticket or a completed stage marks its providers, and a sweep every 15 minutes refreshes
their inputs and recomputes them (`org-refresh-standing`): no money door runs Standing math
(Decision #489). The dials:

| Dial                                  | Value | Meaning                                                              |
| :------------------------------------ | :---- | :------------------------------------------------------------------- |
| `standing_weight_completion`          | 25    | Stage completion                                                     |
| `standing_weight_on_time`             | 25    | On-time delivery (deadline adherence)                                |
| `standing_weight_reviews`             | 20    | Client reviews                                                       |
| `standing_weight_dispute_free`        | 15    | Dispute-free rate                                                    |
| `standing_weight_workload`            | 10    | $W_i$ reliability                                                    |
| `standing_weight_tenure`              | 5     | Tenure, full at a year                                               |
| `standing_weight_estimate_accuracy`   | 0     | Estimate accuracy, until the owner raises it                         |
| `standing_weight_load_resilience`     | 0     | Load resilience, until the owner raises it                           |
| `standing_min_delivery_history`       | 5     | Delivered tickets before the efficiency terms read a provider's own  |
| `standing_efficiency_baseline`        | 0.5   | The baseline while no provider has the minimum history               |

$W_i$ itself stays a ticket's load, takes no CREATE-category weight, and is never this score.

The `min_stages` column is a volume floor: a flawless single engagement must not vault a subject to
the top of the ladder.

### 16.4 The stage commission and where it may flex

The stage commission (§1.1) falls only with what one client has already released to one seller. It does
**not** depend on Standing and is **not** bundled into any plan. The
one sanctioned exception (owner decision, 2026-07-24; Decision #252, ruling S2; kept by Decision #764)
is a **volume contract** — an Enterprise, Agency or Business commitment — recorded as an explicit,
admin-approved, time-boxed `finance.negotiated_rates` row with its `minimum_volume_cents` commitment and
`contract_ref`. It is one flat rate that replaces the brackets **and** the £1 minimum for that payer. It
is agreed by contract, never bought with a plan: `/pricing` says "volume terms on
request", never that a plan lowers the fee. `finance.fn_fee_terms` resolves the terms a release is
charged by: the payer's contract, else `platform_fee_tiers` in the escrow's currency, else
`platform_fee_bp` flat for a currency it does not list. `finance.fn_effective_platform_fee_bp` gives the
one headline rate (the contract's, else the first bracket's 12%) that an order is stamped with; with
neither set it refuses (`platform_fee_not_configured`) rather than charge no fee (FINANCE_AUDIT S4).

**What an Agency's contract covers** (Decision #252, ruled 2026-10-31). A contract on the stage
commission is always the payer's (below), so an Agency — a team, and so a payee — has none of its own.
Its contract sets the marketplace commission on its own product sales instead (§1.2; read by
`finance.fn_effective_commission_bp` before the published 8%), and its payer fee when it buys.
Decision #187 is unchanged, and a buyer's contract never changes what an unrelated seller pays. A
team funds no escrow today (an escrow's payer is a business or a person), so its payer fee is only
stamped on the orders it places.

Keeping the flex in a contract table rather than a plan entitlement means the fee can never drift
downward as a silent side effect of someone upgrading a subscription.

**Whose terms, and how they round (Decisions #187, #764).** The terms are the **payer's** (their contract,
else the published brackets), the position in the brackets is the **pair's**, and the seller pays. A
product sale pays the seller's
commission instead (§1.2; Decision #337, ruling M1 scopes #187 to escrow fees), recorded on its
order line. Every fee
is computed in integer minor units and **truncated**, never rounded: `fee = ⌊amount × bp / 10000⌋`. 12% of
£10.50 is £1.26. 10% of £10.55 is £1.05, never £1.06. 8% of £40.99 is £3.27, never £3.28. A share over two
brackets adds both parts before it truncates once. One function in each layer holds the rule
(`finance.fn_stage_fee_minor`, `stageFeeFor`). A preview prices a release from where the pair stands now,
so it is the fee charged unless the pair's total moves first.

### 16.5 What the platform deliberately does not do

- **No pay-to-win rank.** Pro accelerates capacity, never reputation. If clients suspect a rung can
  be bought, the signal collapses and the ladder is worthless to everyone.
- **No public earnings leaderboards.** They trigger race-to-the-bottom pricing and reward spam.
- **No vanity points** detached from something a client independently values.
- **No login or attendance streaks.** Streaks celebrate delivered quality (on-time delivery, fast
  response, dispute-free runs), never presence. Guilt mechanics are hostile to freelancer wellbeing
  and attract the wrong behaviour.
- **No metering of execution capacity.** Ever. See §1.1.
- **No telling a client how much they have paid a seller, or where they stand in the brackets.** A pair's
  released total (`finance.client_seller_totals`) sets the seller's commission, so it is the **seller's**
  figure: the person, or the team's active members, read it, and no one else does, the client and the
  public included (Decision #764). Two exceptions: an operator, and the two parties of a ticket dispute,
  whose offer preview must price the split.

### 16.6 Storage (the asset-management footprint lever)

Schema: `finance.plan_entitlements` key **`storage_megabytes`** (seeded in
`00005030_seed_billing_plans_entitlements.sql`), metered by `files.storage_usage`, gated by
`files.fn_check_storage_quota`. Docs: `documentation/database/files/`.

Stored bytes are the **third footprint lever**, alongside published listings and active public
projects. It is a footprint, not a capability: it caps how much of a **shared, genuinely metered
resource** one tenant occupies, which is the only category of thing this platform prices. It is
**never** execution capacity (§1.1) and it can **never** buy reputation (§16.5).

#### The ladder

| Plan                | Limit (MiB) | Human   | Rationale                                                                 |
| :------------------ | ----------: | :------ | :------------------------------------------------------------------------- |
| `individual_free`   |      25 600 | 25 GiB  | Generous by intent — a freelancer's whole working library for years.       |
| `individual_pro`    |     153 600 | 150 GiB | **6×** Free. Raises the ceiling; never removes it.                        |
| `team_free`         |      25 600 | 25 GiB  | The team vault gets its **own** 25 GiB — see the metering rule below.      |
| `team_pro`          |     512 000 | 500 GiB | Shared production assets: video, source files, delivery archives.         |
| `business_free`     |      25 600 | 25 GiB  | The business pool gets its own 25 GiB, metered against the business.      |
| `business_pro`      |     512 000 | 500 GiB | Matches Pro Team — a buyer accumulates briefs and deliverables comparably. |
| `team_agency`       |   2 048 000 | 2 000 GiB | 4× Pro Team: an agency's shared production archive (Decision #252, ruling S2, 2026-11-27; seeded, SBP S2). |
| `enterprise_free` |      25 600 | 25 GiB  | Draft tier: enough to configure and evaluate.                             |
| `enterprise`      |   2 048 000 | 2 000 GiB | Agency's figure: two plans with one price keep one footprint (Decision #252, ruling S2, 2026-11-27; seeded, SBP S2). |

#### Five rules that make those numbers mean something

1. **Storage is metered per PRINCIPAL, not per person.** A user's personal library, each of their
   teams, and each of their businesses hold **separate** allowances against their **own** plans. So a
   freelancer on Free who belongs to three Pro teams has 25 GiB of their own and 500 GiB in each team
   vault — and none of it borrows from the others. This is the same "ownership ≠ power" split that
   governs seats: joining is uncapped, and each entity pays for its own muscle.
2. **Only bytes WE store count.** A mounted Google Drive / Dropbox / S3 / Frame.io file consumes the
   **provider's** quota, and an attached **link** consumes none at all. A 2 TB connected Drive can
   therefore sit inside a 25 GiB plan without touching it — the alternative would charge a user twice
   for storage they already pay someone else for, which is indefensible and would kill the connectors.
3. **Nothing is hard-deleted, but a deleted asset stops counting.** The rollup sums only
   `deleted_at IS NULL`, so freeing space is immediate for the user while the row survives for audit
   and restore (§Nothing is hard-deleted, `PRODUCT_MANAGEMENT.md` §5.4).
4. **Enforcement is fail-open until tuned** — `security.platform_params.storage_quota_enforced`
   defaults to **`false`**, exactly like `proposal_allowance_enforced` and `footprint_caps_enforced`.
   Every figure above is a **dial to be re-fitted against real usage** before anyone is ever refused,
   and flipping the param starts **rejecting uploads on a live tenant**: a deliberate human decision,
   never a migration side effect.
5. **The unit is MEBIBYTES, never bytes** — `plan_entitlements.limit_value` is `integer`, and 25 GB in
   bytes (26 843 545 600) overflows `int4`. See `documentation/database/finance/Tables.md`.

**Overage is refusal, not a bill.** When enforcement is on, exceeding the cap **rejects the upload**
with a message naming the ceiling; it never silently charges the wallet. Surprise storage invoices are
how hosting products lose trust, and this platform's wallet moves **client money into escrow** — the
one place a surprise platform-initiated debit would be least forgivable.

Storage is deliberately **not sold à la carte**, for the same reason proposals are not (§16.2): the
moment bytes can be topped up per-gigabyte, the plan ladder stops describing the product and starts
describing a meter.

### 16.7 Discovery ranking dials

The concrete numbers behind `PRODUCT_SPEC.md` §Reputation & Discovery 2 (Decision #178). The
COEFFICIENTS live in `search.search_weights` and are tuned live by an admin (`search.fn_set_weight`),
with no deploy; the thresholds are code constants in `packages/backend/services/explore/ranking.ts`
and `personalise.ts`.

| Dial                     | Value                                                                       |
| :----------------------- | :-------------------------------------------------------------------------- |
| Coefficients (seeded)    | `review_sentiment` 1.75 · `review_count` 1.00 · `workload` 1.50 · `reliability_efficiency` 1.75 · `discovery_boost` 1.25 · `penalty` 2.50 · `interest_history` 1.25 · `text_relevance` 6.00 (Best match) · `context_affinity` 0.25 (context ranking, at most 1) |
| Cold-start prior         | 5 pseudo-reviews at the track's corpus mean (delivery reviews and client reviews kept apart) |
| Review volume            | Logarithmic, saturating at 50 reviews                                       |
| Availability             | The free share of the Global Intensity Cap; zero at the cap                 |
| Discovery Boost          | Joined ≤ 90 days **or** still on L1 · nothing claimed against the cap · no active penalty · no rating below 4.0 |
| Standing multiplier      | The rung's discovery weight, §16.3 (1.00× – 1.20×); never applied to a penalty |
| Trust penalty            | Active `discovery_rank` severity, at full strength from 10                  |
| Client trust warning     | `client_trust` 2.50 (scope `opportunity`, the `penalty` term's): subtracted from a warned client's project opening, unscaled by Standing (Decision #486 (C)) |
| Trending                 | 7-day window · views count 1, saves 2 · at least 3 distinct people per item |
| New on Projective        | Published in the last 30 days                                               |
| Personal rails           | 3 items to show, 12 at most · "Because you viewed" anchors on the last 3 views |
| Topic affinity           | +1 per opening, decaying with a 14-day half-life                            |
| Semantic blend           | Weight 0.5 · floor 0.30 · relative 0.8 · at most 12 extra results (Decision #339, ruling N4); it re-ranks Best match and Recommended alike |
| Context ranking          | `context_affinity` 0.25 (Decision #585): a signed-in viewer's own context re-ranks their personal rails, Home's sections and Recommended lists, and an Explore browse with no words in the Recommended order, by the semantic blend's position formula (an item without a vector keeps its place) · from 5 interest events in 90 days (click, view, save, hire, apply, message) · each by its event weight, halving every 14 days · never a typed search, a guest or a promoted slot · the viewer's own entities never return |
| Best match               | A typed search's default order: quality score + `text_relevance` × a 0–1 word match, an exact title first. The match: a BM25 (k1 1.2) over title 3 · skills and category 2 · description 1 · seller name 0.5, weighted 50%; title coverage 35%; the words in the order typed 15% (half inside one skill); a word a longer word begins earns ½, a word inside another 0 (Decision #459) |
| Load and reliability     | Decision #338, ruling P4; coefficients ruled #587, built #615: a freelancer's current load ($W_i$, through Availability) and the Reliability Index's efficiency composite (§16.3) each carry a large weight: `workload` 1.50 and `reliability_efficiency` 1.75, as strong as reviews. The efficiency term is `reliability_efficiency` × one 0–1 number per subject, §16.3's efficiency terms at their Standing weights, at §16.3's baseline below its minimum history (a newcomer scores mid-field, never zero), a team at its active members' mean. A freelancer's, a team's and their services' scores carry it; scaled by Standing, never applied to a penalty, which at full strength (2.50) still outweighs its widest gap at Elite (2.10) |
| Promoted placement: the plan's | A subject holding `promoted_placement` (Pro, Pro Team, Agency) runs **1** live flight at a time (Decision #454) · **7 days** from start (`marketplace.fn_promotion_flight`) · on `explore_home` or `explore_results` · stoppable any time · charged **0** |
| Promoted placement: earned | The seller's Standing rung gives **0 · 0 · 1 · 2 · 3** placements each **calendar quarter**, UTC (`org.standing_levels.earned_placements`, Decision #764) · **1** live at a time, beside the plan's slot, on another listing · **7 days** each (`earned_placement_days`) · the plan's slot is used first · spent when it starts, stopped early or not, and never carried over · a team's listing uses the team's Standing · never sold · the same Promoted label and slot rules, charged **0** |
| Promoted slot            | One per services / products rail, at its head; several live flights for one rail share it, rotating **hourly** · results: drawn only from listings matching the search, first page only · never for a 13–17 viewer |

**What never moves the score:** verification (discovery weight comes from Standing alone, §16.5) and
any plan or payment. Paid visibility is the labelled "Promoted" slot (§1.4), never rank, and never a
mark on a listing's organic card. Pro's former `discovery_boost` entitlement is retired, unread
(Decision #454). Verification does decide one thing, and it is not the score: with a verified payout
account it is part of the curated people rails' gate (Discovery Score, below).

**Client Trust Score v1** (Decision #486 (B); PRODUCT_SPEC §Reputation 3). One score per client
party, a person or a business, kept in `reviews.client_trust_scores`.

| Dial            | Value                                                                                                    |
| :-------------- | :------------------------------------------------------------------------------------------------------- |
| Base            | (k·m + Σ ratings) / (k + n): n the party's revealed, visible provider reviews, m the client track's corpus mean, k = 5 |
| Lost disputes   | −0.25 for each dispute the party opened and lost (`resolved_release`) in the trailing 12 months, capped at −1.00; a split or refund costs nothing |
| Ghosting        | −0.10 per submission approved by the 14-day ghosting auto-approve (#599, a `ticket_history` `auto_approved` row) on an engagement the party is the client of, capped at −0.50; no window, so every one counts; picked up by the daily recompute (RV2, #644) |
| Floor           | 1.00                                                                                                     |
| Shown           | From 3 reviews; below that the score is hidden                                                           |
| Warning         | A shown score below 3.00: the `client_trust` demotion above, and the Informed Consent before a proposal or a hire |
| Recomputed      | On every reveal, edit, withdrawal or hiding of a revealed review, every dispute ruling, and daily        |

**Discovery Score** (Decisions #670, #675, rescaled to 0–100 on 2026-12-03; PRODUCT_SPEC §Reputation
& Discovery 2). One earned 0–100 score per seller, computed by
`search.fn_compute_freelancer_discovery_score` and
`search.fn_compute_team_discovery_score`, cached in `search.discovery_readiness` with a daily row in
`search.discovery_score_history`. It never enters the quality score above; it only decides, with the
gate, whom the curated people rails may show.

| Dial                 | Value                                                                                                    |
| :------------------- | :------------------------------------------------------------------------------------------------------- |
| Scale and tiers      | 0–100 · Foundation 0–49 · Emerging 50–74 · Established 75–89 · Top Tier 90–100 (tier keys `foundation` · `emerging` · `established` · `top_tier`) |
| Phases               | Setup 40 in steps · growth 60 in four factors, counted only once setup is complete (every required step, and any one first offer); a finished setup alone is Foundation. The owner meets them as four journey phases (Decision #690): 1 Account · 2 Profile & trust · 3 Go live (setup) · 4 Optimization (growth). A phase never changes what a step earns |
| Whole points         | Every step and signal earns whole points. A count signal worth half a point or less per unit (reviews, stages, skills) rounds **down**, so it is full exactly at the count its title names; a share-based signal (covers, rated services, average, repeat buyers, Standing, delivery, shown work) rounds to the nearest point. Each split that does not divide evenly is named in its row below |
| Freelancer setup     | Phase 1: email & account details 5 (a confirmed email 3 · full name and date of birth 2) · Phase 2: profile 10 (photo · headline · bio · catalogue skills · published working hours, 2 each) · identity 6 (KYC verified) · payout account 6 (a verified payout account; identity and payout together unlock Explore, Decision #690) · Phase 3, the first offers (Decision #689; any one completes setup): a published service 5 · a published digital product 4 · a proposal sent 4 |
| Team setup           | Introduce & publish 5 (headline and story **3** · active and public **2**: five points do not halve) · roster 12 (4 per member through the gate, at most 2 · 4 for two distinct roles; unlocks Explore) · identity 10 (a cover 3 · showcase **3**, round(1.5 × pieces, at most 2): 2 for the first piece, 3 for two · an active payout split 4) · first offer 13 (a published team listing, or a team proposal sent) |
| Catalogue (20)       | Live listings 8 (2 each, at most 4) · shown work 5 (round(5 × pieces ÷ 3), at most 3: 2 · 3 · 5; public portfolio items, or a team's showcase) · covers 4 (the share of live listings with a cover, rounded) · rated services 3 (the share of services with a rating, rounded) |
| Ratings (18)         | Average 9: a Bayesian mean with 3 phantom 4.0★ reviews, 0 at 4.0 rising to full at 4.8, rounded · volume 5 (**1 per two visible reviews, rounded down**: full at 10) · repeat buyers 4 (buyers with released escrow on 2+ projects, full at a 30% share, rounded) |
| Standing (14)        | Standing score 6 (pro rata, rounded; 0 while a trust penalty is active) · delivery 5 (½ on-time rate · ¼ estimate accuracy, or on-time without estimates · ¼ the efficiency composite, rounded; from `standing_min_delivery_history`) · completed stages 3 (**3 × stages ÷ 10, rounded down**, at most 10: 1 at four, 2 at seven, 3 at ten) |
| Search (8)           | Catalogue skills 3 (**1 per two skills, rounded down**: full at 6; a team's members' and listings' together) · available 2 (limited 1; a team's best member) · replying 3 (a 90-day median first reply under 24 h, or no messages yet; **2** under 48 h, half of 3 rounded up; a team's members' median) |
| Rail bar             | The gate passed **and** a score of at least **50** (`discovery_rail_min_score`, a platform param): the Emerging floor, so setup's 40 and ten growth points. Setup alone never reaches the rails |
| Rails it gates       | The Explore Home's "Freelancers to watch out for", its team shelves and the people it recommends from them; never browse, search, the personal rails, Trending or a direct link |
| Freelancer gate      | Identity verified · a verified payout account · availability neither unavailable nor hidden · a public profile |
| Team gate            | Active · public · at least 2 active members through the freelancer gate                                  |
| Growth actions shown | At most 3: the most points still open first, a signal with nowhere to act never offered                 |
| Week's change        | The score now minus the latest daily score at least 7 days old (else the earliest before today); history kept 35 days |
| Freshness            | Recomputed by triggers on the facts it reads and swept daily at 03:41 for the time-based ones; the rails read the catalogue cache, so a change shows within its 5-minute lifetime |
| Never counts         | Any plan, entitlement, subscription, wallet balance, payment or promotion: Free and Pro score the same      |

### 16.8 Asset protection (Decision #393)

**Not built yet, and these are proposed starting dials, not ruled figures** (ruling B2,
`ANTI_PIRACY_ENGINE.md` §13). The owner's rule is that automated crawling and leak detection belong
to premium seller plans. No plan carries that name, so this maps it onto the plans sellers already
hold. A product is owned by a person or a team (`catalogue.products.owner_user_id` /
`owner_team_id`), so the plan that counts is the team's when a team owns it, otherwise the person's.
Business Pro and Enterprise are buyer plans and carry none of this.

| Lever                                                | Free · Team Free | Pro      | Pro Team | Agency   |
| :--------------------------------------------------- | :--------------- | :------- | :------- | :------- |
| Private originals, proxied delivery, upload scanning | ✅               | ✅       | ✅       | ✅       |
| Fingerprinting, creator controls, preview and diff   | ✅               | ✅       | ✅       | ✅       |
| Automated leak monitoring (`leak_monitoring`)        | —                | ✅       | ✅       | ✅       |
| Monitored files (`leak_monitored_files`)             | —                | 50       | 250      | 1 000    |
| Scan interval (`leak_scan_interval_hours`)           | —                | 168      | 168      | 24       |
| Takedown packs from a match                          | —                | Uncapped | Uncapped | Uncapped |

**The baseline is universal.** Protecting a seller's file is the marketplace's trust promise, so it
is never an upsell, in keeping with the design constraint at the head of §16. Only the crawl is
gated.

**Why this gate fits §16.** Each scan spends paid external search and compute, so it is a shared,
genuinely metered resource (§16.6). It is not execution capacity (§1.1), and it buys no reputation
(§16.5). It is not sold à la carte, for the reason in §16.2.

**Enforced from day one.** The fail-open family in §16.2 exists because those caps refuse work
people already do. This gate sits over a new paid feature, so like `business_plan_gates_enforced` it
is seeded on. A refusal is `PK402` naming the entitlement. A downgrade pauses scans above the new
cap, and past matches and open takedown cases stay readable.

**Costs are not passed to sellers.** Rendering and delivery come out of the marketplace commission
(§1.2). They are not measured yet, and they must be before launch, because a commission of 8%, at least
£1, on a low-priced product may not cover a large render.

### 16.9 The client's royalty on a project-derived product (Decision #493)

A product minted from a client's grant to sell work made on their project (MARKETPLACE SC7) pays
the client a royalty on every sale. **Built.**

- **The rate** is the maker's offer, which the client approves or declines and never counters: 0–5000
  basis points of the seller's net (`catalogue.sale_requests.royalty_bp`; the ceiling is
  `sale_royalty_max_bp`, 5000, which may only be lowered). It is fixed at the grant.
- **The cuts, in order** (`finance.place_wallet_order`): the seller's marketplace commission on what
  was paid (§1.2), floored and at least £1; then the royalty, floored, from what is left; the seller keeps the rest,
  so the dust of both cuts is the seller's. A platform-funded promo pays the royalty on the same
  as-if net the seller is credited on, so the platform funds the client's share too (#493 flag (a)).
- **Where it goes:** the client party's wallet (the person, or the business), as `product_royalty`,
  through the pending window beside the seller's credit (§7), recorded on the line
  (`order_lines.royalty_minor`). A cancel or an upheld product dispute takes both back
  (`finance.fn_refund_product_line`); a report holds both (FBP DB21).
- **Conservation:** it moves money between two held parties inside one sale, so it adds no term to
  `finance.v_conservation_identity`.
- **Erasure:** a person client whose account is erased is paid nothing from then on, and the seller
  keeps it (#493 (C); §17).
- A shared-ownership asset carries no royalty. ⚖️ No grant is recorded until counsel has written its
  licence (`sale_grants_enabled`, off).

---

## 17. Record Retention & Erasure Windows

Ruled with the erasure model (Decision #336, rulings I1 (a), (b)); ⚖️ **pending counsel**, who
confirm the periods and Projective's AML posture. Projective operates as not AML-obliged, but every
AML record must exist and be deployable, so each record class is kept for the longest period any
obligation could require. Every period is a `security.platform_params` dial with a per-jurisdiction
override, never a constant. **Built (IDENTITY ERA2, Decision #620):** each dial is
`{"default": n, "by_country": {"XX": n}}` in the unit its key ends in, seeded in `00005001`
`[erasure_retention]` with the values below, and `security.fn_retention_period(class, country)` reads
it; the values stay ⚖️ until counsel confirms them. The keys: `retention_ledger_years` (DE and FR
10), `retention_legal_hold_years`, `retention_tax_reporting_years` (the 27 EU member states 10),
`retention_dispute_years`, `retention_consent_years`, `retention_security_log_months` and
`retention_search_query_log_days`. **Built (IDENTITY ERA4, Decision #631):** the legal-hold purge
reads the ledger, hold, tax and dispute periods with the hold's jurisdiction. A hold is captured at
the account erasure for a person with money or verification records, and `security-legal-hold-purge`
destroys it daily once the latest period that applies has passed: 5 years after the relationship ends;
the ledger period from the end of the last ledger row's financial year (a calendar year until counsel
says otherwise, #631 flag (a)); for a seller, the tax-reporting period; and the dispute period from the
last close. An unusable dial keeps the hold.

| Record class                                                                                 | Retain for                                                          | Basis                                                                          |
| :------------------------------------------------------------------------------------------- | :------------------------------------------------------------------ | :----------------------------------------------------------------------------- |
| Ledger, escrow, payouts, invoices, orders, fees                                              | 7 years after the end of the financial year                         | UK statutory 6 years, plus a buffer; stricter where required (DE/FR: 10 years) |
| Legal-hold identity set (legal name, DoB, country, Stripe/KYC references)                    | 5 years after the relationship ends, or the ledger period if longer. Built: one Vault secret per hold, destroyed by `security-legal-hold-purge` (ERA4, #631) | MLR 2017 reg. 40 (AML-ready)                                                   |
| AML monitoring signals (`finance.aml_signals`, Decision #529; append-only, HOLD under erasure) | 5 years after the relationship ends, or the ledger period if longer. Recorded; no deletion job yet | MLR 2017 reg. 40 (AML-ready): the monitoring half of the transaction record     |
| Seller tax-reporting data (platform reporting)                                               | 6 years (UK), 10 years (EU sellers, DAC7)                           | Digital-platform reporting rules                                               |
| Dispute record and its evidence (Evidence Vault, the messages attached to it, presence data) | 6 years after the dispute closes                                    | UK limitation period for contract claims                                       |
| Presence with no dispute (a room's join and leave records)                                   | 13 months, `presence_retention_days` (Decision #383, ruling R8). Built: `scheduling-presence-retention` | Proof of attendance if a payment is disputed late                              |
| Unmatched room participants (no Projective account behind them)                              | 30 days, `presence_unmatched_retention_days`. Built, same job       | Minimisation                                                                   |
| Webhook delivery ledger                                                                      | 90 days                                                             | Replay protection only                                                         |
| Consent and terms-acceptance records (sign-up acceptances, and the IP Transfer Deed and Escrow Terms accepted at a first claim or funding: `org.legal_acceptances`, Decisions #446, #534; append-only, never cascaded with the person) | Life of the account, plus 6 years                                   | Proof of lawful basis                                                          |
| Security and auth logs                                                                       | 12 months, `retention_security_log_months`. Built: `security-log-retention` blanks the IP and device on older `security.audit_logs` rows (a consent or lifecycle record stays) and deletes older `auth.audit_log_entries` (ERA2, #620), deletes older `ops.log_entries`, `integrations.connection_audit` and `integrations.plugin_audit` rows and blanks the person on older `scheduling.call_audit` rows (PRD-C41, #741) | Incident investigation                                                         |
| Messages, files and profiles not under a hold                                                | Erased with the account, a message's earlier versions included (owner ruling, Decision #616). Built: `org.fn_erase_account` (ERA1), the files' bytes by the erasure sweep | No obligation                                                                  |
| Search query logs and embeddings                                                             | 90 days, and erased with the account. Query logs: `retention_search_query_log_days`. Built: `search-query-log-retention` (OPS4); the erasure (ERA1, #616) | Minimisation                                                                   |
| A person's data-export archive (Decision #450; the request row is kept as the record)        | 7 days after it is ready, or until the account is erased. Built: `account-data-exports`, a constant for now | Minimisation: a full copy of one person's data, held only to be downloaded     |

**Erasure windows** (ruling I1 (b)): giving up a freelancer profile ("switch to client") waits **90
days**, `erasure_freelancer_profile_days`, and an explicit erasure request (an account deletion, or an
explicit erasure of the freelancer data) waits **30 days**, `erasure_account_days`, never longer.
Both are `security.platform_params` dials with the person's confirmed country as the override key;
a missing or invalid one gives 30 days (IDENTITY ERA2, Decision #620; `PRODUCT_MANAGEMENT.md` §3.5,
Scheduled removal). The legal-hold
vault that keeps the identity set above is `PRODUCT_SPEC.md` §Identity, Taxes & Compliance's (built,
ERA4, Decision #631).

**Data export windows** (Decision #450; `PRODUCT_SPEC.md` §Settings — Downloading your data): an
archive downloads for **7 days**; a person asks at most **once per 24 hours** (a failed copy does not
count); the session must have signed in within **10 minutes**; one download link works for **60
seconds**. Constants in `00001061` mirrored by `DATA_EXPORT_POLICY`, not yet `security.platform_params`
dials.
