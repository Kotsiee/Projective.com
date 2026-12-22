# Fees, payout triggers, exits and team splits

What Projective charges, when a stage pays, and what an early end costs each side.

Part of [`finance-model.md`](../finance-model.md). Section numbers never change, so cite `finance-model.md §<n>`.

## 1. Revenue Streams (Phase 2+)

### 1.1 Stage Commission & Client Service Fee

Two charges on one stage price (Decision #764). The seller pays a commission out of what is released to
them; the client pays a service fee on top of the price, inside the total they are shown.

**The seller's stage commission** is charged in marginal brackets on what one client has already
released to one seller, in one currency:

| What this client has already released to this seller | Commission on the part in this bracket |
| :-- | :-- |
| Up to £1,000 | **12%** |
| £1,000 to £4,000 | **10%** |
| Above £4,000 | **8%** |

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
  has no limit (`PRODUCT_SPEC.md` §Resource Allocation & Ticketing 3), and no subscription tier
  changes that. **Distribution** (outbound proposals) and **marketplace footprint** (live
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
- **The 20% rate is for one thing only** (Decision #770): a product whose seller chose to pay when it
  sells, on a sale that followed a click on that promotion. It is the whole commission, in place of the
  8%. A plan's or an earned promotion never starts it. It is built and switched off (§16.10).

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

| Plan | Audience | Price | What it raises |
| :-- | :-- | :-- | :-- |
| **Free** | Everyone (buyer+seller) | £0 | The universal baseline. A freelancer is a superset of a client, so there is **no separate client plan**. |
| **Pro** | Individuals | **£12.99/mo** · £99/yr | Proposals 15 → 45/wk, 2 → 5 in each 10-hour cycle, live public projects 3 → 15, listings ×2, teams owned 3 → 6, businesses owned 1 → 3, storage 25 → 150 GiB, promoted placement, full analytics. |
| **Pro Team** | Micro-agencies | **£29/mo** · £280/yr | 10 seats included (Team Free: 3), then **£3.50 per seat a month**; team public projects 2 → 15; a dedicated 45/wk proposal pool, 5 in each 10-hour cycle (Team Free: a 15/wk shared pool, 2 a cycle); advanced vault splits; promoted placement; storage 25 → 500 GiB. |
| **Business Pro** | SMB buyers | **£39/mo** · £380/yr | 10 managers included (Business Free: 2), then **£4.00 per manager a month**; public projects 3 → 25; full pooled wallet + spending caps; monthly intervaled invoicing; 5 departments; storage 25 → 500 GiB. |
| **Agency** (`team_agency`) | Agencies (a team plan) | **£89/mo** base · annual by contract | 15 seats included, then **£6.00 per seat a month**; unlimited public projects; a 300/wk proposal pool with an 18-per-10h buffer, finite and never seat-scaled; storage 2 000 GiB; custom treasury export; 730-day audit-log retention; API access (**Planned**); a dedicated account manager. |
| **Enterprise** (`enterprise`) | Enterprise/procurement | **£89/mo** base · annual by contract | 15 seats included, then **£6.00 per seat a month**; unlimited nested businesses, departments and public projects; full departmental isolation; SSO, SAML first (**Planned** — hidden until built, Decision #336, ruling S7); API access (**Planned**); storage 2 000 GiB; 730-day audit-log retention; consolidated invoicing; a dedicated account manager. |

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
  **Built** for a seller's services and products. A plan gives them (`promoted_placement`) and Standing
  earns them (Decision #764). Buying clicks at a posted price, and paying 20% on a sale a promotion led
  to, are built and **switched off** (Decision #770). Every number is in §16.10. Promotion of profiles,
  and in hiring suggestions, is **not built**.

### 1.5 Entity Limits (The Scale Ladder)

- Team/Business profile count per user.
- Seat limits within a Team/Business entity (Phase 3).
- Active project volume per Business without an upgrade.

Concrete magnitudes for all three now live in §16.1 and in `finance.plan_entitlements`.

### 1.6 Medium GMV Hiring Gates

Payroll follows paid stage value, never the other way round (Decision #764). **GMV** here is what
clients actually pay for stages in a month. Each gate must hold for **3 consecutive months** before
the payroll it covers is committed:

| GMV a month, 3 months in a row | Payroll it allows |
| :-- | :-- |
| **£67,000** | Up to £3,500 a month |
| **£100,000** | Up to £7,000 a month |

One month below the gate starts the count again. The figures come from the approved pricing simulation
(`business/models/pricing-simulation-2026-12.xlsx`, sheet "Hiring gate"): the strictest case it ran, a mature client mix
at £700 paid per earning seller a month, with £1,000 a month to spare. They assume the planned cost cuts
are made; without them the second gate is £116,000.

---

## 2. Payout Triggers by Stage Type (CREATE Framework)

| Stage Type | CREATE Category | Payout Trigger (Proof of Work) |
| :-- | :-- | :-- |
| **File-Based** | Create, Run | Final submission made and client clicks "Approve" |
| **Session-Based** | Educate, Advise | Scheduled session duration completed and logged |
| **Maintenance** | Run, Test | Completion of the `MaintenanceCycleInterval` (Weekly/Monthly) with no open dispute |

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
  pair's released total comes down by it, so a payment given back buys nobody a lower commission. A seat
  split by the dissent or provider exit is not a forfeit: its payer already has the rest back.
- **Freelancer cancels:** client is issued a 100% refund for all remaining sessions. A group seat is one
  escrow, so once its cohort has started it splits (the provider exit, below).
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
- **The provider exit** (Decision #795 (c)): a provider who cancels one seat in a started cohort splits
  its escrow by the same arithmetic. It is refused while a sitting so far is running, inside its 24-hour
  review, or unconfirmed by an attendance record, the attendee or a ruling, and while a claim on the
  seat is open. A sitting the provider missed refunds the whole seat.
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
