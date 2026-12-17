# Subscriptions, entitlements and the Standing ladder

Plans, dials, allowances, Standing, storage, ranking dials and asset protection.

Part of [`finance-model.md`](../finance-model.md). Section numbers never change, so cite `finance-model.md §<n>`.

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

| Lever | Free | Pro (£12.99/mo · £99/yr) |
| :-- | :-- | :-- |
| Private draft projects | **Unlimited** | Unlimited |
| Active public projects | 3 concurrent | 15 concurrent |
| Published listings (seller) | rung base: 10 → 50 | **2×** the rung base |
| Weekly proposals | 15 + rung bonus | 45 + rung bonus |
| Proposals in each 10-hour cycle | 2 | 5 |
| Teams owned | 3 | 6 |
| Businesses owned | 1 | 3 |
| Teams / businesses **joined** | **Uncapped** | Uncapped |
| Stored assets (`storage_megabytes`) | **25 GiB** (25 600) | **150 GiB** (153 600) |
| Plan's Promoted placement, full analytics | — | ✅ |

**Entities** — attached to the team/business itself, not to its owner.

| Lever | Team Free | Pro Team (£29/mo · £280/yr) | | Lever | Business Free | Business Pro (£39/mo · £380/yr) |
| :-- | :-- | :-- | --- | :-- | :-- | :-- |
| Members / seats | 3 | 10 included, then £3.50/seat/mo | | Concurrent public projects | 3 | 25 |
| Concurrent public projects | 2 | 15 | | Managers (admins + `manage_projects` holders) | 2 | 10 included, then £4.00/manager/mo |
| Proposal pool | 15/wk shared, 2 a cycle | 45/wk dedicated, 5 a cycle | | Pooled wallet | basic (KYB to operate) | full + caps |
| Stored assets | 25 GiB | **500 GiB** | | Stored assets | 25 GiB | **500 GiB** |
| Advanced vault splits | — | ✅ | | Intervaled invoicing | — | ✅ |
| Plan's Promoted placement | — | ✅ | | Departments | 0 | 5 |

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

**Seeded** (Decision #252, ruling S2; SBP S2): Team Free caps 3 seats and draws on a 15/wk team pool
(Decision #772); Pro Team's `team_seats` and Business Pro's `business_managers` are uncapped, with 10 included
(`finance.plans.included_seats`). A seat or manager past the included number is never capped, only
billed: the seats held when the plan was bought are billed with it, and a job keeps the billed count
in step every 5 minutes (SBP S4, `581d193a`; #618 (4)) — the owner's choice over a cap (Decision #252 flag (a), ruled
2026-11-30). S4 bills each seat past `included_seats` at `per_seat_cents`.

**Agency and Enterprise** — two plans with one price (Decision #252, ruling S2): **£89/mo** base
with 15 seats included, then **£6.00 per seat a month**; annual by custom contract.

| Lever | Agency (`team_agency`, a team plan) | Enterprise (`enterprise`) |
| :-- | :-- | :-- |
| Seats | 15 included, then £6.00/seat/mo | 15 included, then £6.00/seat/mo |
| Concurrent public projects | Unlimited | Unlimited |
| Proposal pool | 300/wk + 18 per 10h — finite, never seat-scaled (S3) | — (a buyer) |
| Stored assets | 2 000 GiB (2 048 000 MiB) | 2 000 GiB (2 048 000 MiB) |
| Departments | — (a team has none) | Unlimited, with nested businesses |
| SSO | — | SAML first — **Planned**, hidden (#336, ruling S7) |
| Audit-log retention | 730 days | 730 days |
| Custom treasury export | ✅ (`custom_treasury_export`, else 402 — ruling S4) | — |
| API access | **Planned** | **Planned** |
| Account manager | Dedicated | Dedicated |
| Stage commission | 12%, 10%, then 8% per client (§1.1), as on every plan; a flat rate only by contract (§16.4) | Its sellers pay 12%, 10%, then 8% (§1.1); a flat rate only by contract (§16.4) |
| Client service fee | 3.5%, at most £50 a stage, paid by its clients | 3.5%, at most £50 a stage |

Enterprise keeps consolidated cross-department invoicing. **Seeded** (SBP S2): the `team_agency`
row and its entitlements, and Enterprise at £89 + £6.00 a seat with 2 048 000 MiB of storage, both
with uncapped seats and no annual price row (annual is a contract); probe `agency_plan.sql`.

**Uncapped joining is deliberate.** Owning entities is metered; _joining_ them is not. Joining is
the viral motion of the platform, and capping it would suppress exactly the behaviour that grows
supply.

### 16.2 Proposal allowances (distribution, not a paywall)

- **Weekly allowance** — 15 (Free) / 45 (Pro), plus the earned rung bonus (up to +40), reset each Monday
  at 00:00 UTC. The figures come from the marketplace simulation
  (`business/models/newcomer-mobility-simulation-2026-12.py`): at 50 and 150 nobody reached the limit, and
  about three proposals in four were low-effort or outside the sender's field (Decision #772).
- **The 10-hour cycle** (the buffer) — at most 2 (Free) / 5 (Pro) proposals in each cycle. The clock starts
  with the first one sent; 10 hours later the cycle is full again. It holds one cycle's worth and no more
  (`proposal_buffer_hold_multiple` 1), so idle days bank nothing, and Monday's reset leaves it running. A
  spend needs **both** weekly headroom and room in the cycle.
- **A raised limit counts at once.** An upgrade or an earned rung lifts the open week and cycle at the next
  read; a lowered one waits for Monday.
- **Team pools** (Decisions #252, rulings S2, S3, and #772): Team Free draws on a **15/wk shared** team pool
  with 2 a cycle, Pro Team on a **45/wk** dedicated pool with 5, and Agency on **300/wk** with **18 per
  cycle** (`proposal_buffer_per_10h`) — finite, and never scaled by seats. A team's application spends the
  team's own pool, never a member's (`projects.fn_meter_application_allowance`); the pools are
  seeded (SBP S2).
- **Withdrawing a proposal refunds the unit.** Selectivity should never be punished twice.
- **Never sold à la carte.** A paid tier _raises_ the ceiling; it never removes it. The moment deep
  pockets can buy raw proposal volume, the anti-spam promise — the entire point of the mechanism
  — is broken, and the platform has rebuilt Upwork Connects.

**The proposal limits refuse** (Decision #772): `security.platform_params.proposal_allowance_enforced` is
seeded `true`. An application past a limit is refused with the limit it reached and when the next proposal
opens. Turning the switch off goes back to metering only. `footprint_caps_enforced` stays `false`: those caps
are metered and refuse nothing until a human flips it. Every magnitude here is a dial: the weekly and
per-cycle figures are `finance.plan_entitlements` rows, and the cycle's length
(`proposal_buffer_window_hours`, 10) and how many cycles it can hold are platform parameters. The pricing
page writes "every 10 hours" in words, so changing that length means changing its label too. Re-fit them against
`analytics.events` (`allowance.*`, `entitlement.denied`) — see
`documentation/database/analytics/`.

### 16.3 The Standing ladder (earned, never purchasable)

Standing is the discretised rung of the Reliability Index ($R_i$) — see `PRODUCT_SPEC.md`
§Reputation & Discovery. Two paths up the same mountain: **earn it** (rung) or **accelerate it**
(Pro), and they stack.

| Rung | Min score | Min stages | Free listings | Proposal bonus | Discovery weight | Days to clear after the client's Approve | Earned placements a quarter |
| :-- | --: | --: | --: | --: | --: | --: | --: |
| **L1 New** | 0 | 0 | 10 | — | 1.00× | 7 | 0 |
| **L2 Established** | 55 | 5 | 15 | +10 | 1.05× | 7 | 0 |
| **L3 Trusted** | 70 | 20 | 20 | +20 | 1.10× | 5 | 1 |
| **L4 Expert** | 82 | 50 | 30 | +30 | 1.15× | 4 | 2 |
| **L5 Elite** | 92 | 120 | 50 | +40 | 1.20× | 3 | 3 |

**A rung changes no price** (Decision #764). The commission taper ended: products pay 8% at every rung
(§1.2), and the stage commission falls only with what one client has paid one seller (§1.1). What a rung
earns is more listings and proposals, discovery weight, faster clearing of stages the client approved
themselves (§7), and Promoted placements each calendar quarter (§16.7).

**Min stages counts team work** (Decision #772). A person's count is the completed stages they held a seat
on, plus the completed stages they delivered work on through a team, each once. A teammate who delivered
nothing on a stage gains nothing from it, and a member who leaves keeps what they delivered. Only the count
crosses over: a team's disputes, escrows and reviews
stay on the team's own index, and the team's count does not change. The two 50-stage trust signals still ask
for 50 stages in the person's own seat.

Pro **doubles the listing column at every rung** — it multiplies what was earned rather than
replacing it, so a high-rung free user feels rewarded and Pro reads as an accelerant, not a gate.

**Score inputs** (all client-valued; every weight is a `security.platform_params` dial, below, and
each term's points are exposed in `org.entity_standing.components`): stage completion 25 · on-time
delivery 35 · client reviews 20 (`client_rating_avg / 5`: the Bayesian mean of the subject's revealed
client reviews, §16.7's prior of 5 reviews at the provider-track mean, 0 until the first; the peer
track is reserved and not scored, Decision #489) · dispute-free rate 15 (0 until the first escrow) ·
tenure 5 · estimate accuracy 0 · load resilience 0, minus active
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

| Dial | Value | Meaning |
| :-- | :-- | :-- |
| `call_no_show_penalty_points` | 2 points | Taken off the score while the penalty is active |
| `call_no_show_penalty_days` | 90 days | How long it stays active before it lapses |
| `call_no_show_pair_window_days` | 30 days | At most one penalty per marker and marked person in this window |

Low on purpose. One mark moves the score by two points, so it costs a rung only to a seller already
within two points of that rung's floor, and the 30-day window holds any one counterparty to about
six points a quarter. A paid call's no-show is answered by money (§4), never by Standing.

**Delivery efficiency** (Decision #338, ruling P4; ruled #597 (B), (C); built #609). Three terms
measure how efficiently a provider delivers, each from their settled tickets:

- **On-time delivery** (deadline adherence; the on-time input above, not a twin): the weighted mean of
  each delivery's credit, 1 when its first submission was sent by the end of its due day, else
  1 ÷ (1 + days late ÷ √days promised), overdue work not yet sent included (Decision #767; the rules
  are PRODUCT_SPEC §Reputation 1). A delivery with no due day counts neither way.
- **Estimate accuracy**: the freelancer's optional date at claim against the first sent submission,
  1 − min(1, |delivered − estimated| ÷ (estimated − claimed)), averaged. A claim with no estimate
  counts neither way.
- **Load resilience**: the median hours per promised day from claim to delivery while they held
  nothing on another project, divided by the same while they did, capped at 1.

**Recency** (Decision #767). In on-time delivery and in completion (delivered ÷ (delivered + dropped +
lapsed claims)), an event weighs max(floor, ½^(days before the provider's latest delivery ÷ half-life)).
Anything since the latest delivery, and overdue work not yet sent, weighs 1. Reviews, the dispute-free
rate and the other two efficiency terms do not fade.

Below the minimum history each term reads the platform median of the providers who have it (the
baseline), so a newcomer scores mid-field, never zero. The same three, at their weights, are the
`reliability_efficiency` composite search ranks on (§16.7; on-time alone while the other two weigh
0). A settled ticket or a completed stage marks its providers, and a sweep every 15 minutes refreshes
their inputs and recomputes them (`org-refresh-standing`): no money door runs Standing math
(Decision #489). Once a day the holders of overdue work are marked too (`org-mark-overdue-standing`).
The dials:

| Dial | Value | Meaning |
| :-- | :-- | :-- |
| `standing_weight_completion` | 25 | Stage completion |
| `standing_weight_on_time` | 35 | On-time delivery (deadline adherence) |
| `standing_weight_reviews` | 20 | Client reviews |
| `standing_weight_dispute_free` | 15 | Dispute-free rate |
| `standing_weight_tenure` | 5 | Tenure, full at a year |
| `standing_weight_estimate_accuracy` | 0 | Estimate accuracy, until the owner raises it |
| `standing_weight_load_resilience` | 0 | Load resilience, until the owner raises it |
| `standing_lapsed_claim_weight` | 0.25 | What a claim that lapsed before work started counts against completion, beside 1 for dropped work |
| `standing_recency_half_life_days` | 180 | Days before the latest delivery at which past work counts half; 0 counts all work equally |
| `standing_recency_floor` | 0.25 | The least past work ever counts |
| `standing_min_delivery_history` | 5 | Deliveries, or overdue work not yet sent, before the efficiency terms read a provider's own |
| `standing_efficiency_baseline` | 0.5 | The baseline while no provider has the minimum history |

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
neither set it refuses (`platform_fee_not_configured`) rather than charge no fee (audits/finance.md S4).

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

| Plan | Limit (MiB) | Human | Rationale |
| :-- | --: | :-- | :-- |
| `individual_free` | 25 600 | 25 GiB | Generous by intent — a freelancer's whole working library for years. |
| `individual_pro` | 153 600 | 150 GiB | **6×** Free. Raises the ceiling; never removes it. |
| `team_free` | 25 600 | 25 GiB | The team vault gets its **own** 25 GiB — see the metering rule below. |
| `team_pro` | 512 000 | 500 GiB | Shared production assets: video, source files, delivery archives. |
| `business_free` | 25 600 | 25 GiB | The business pool gets its own 25 GiB, metered against the business. |
| `business_pro` | 512 000 | 500 GiB | Matches Pro Team — a buyer accumulates briefs and deliverables comparably. |
| `team_agency` | 2 048 000 | 2 000 GiB | 4× Pro Team: an agency's shared production archive (Decision #252, ruling S2, 2026-11-27; seeded, SBP S2). |
| `enterprise_free` | 25 600 | 25 GiB | Draft tier: enough to configure and evaluate. |
| `enterprise` | 2 048 000 | 2 000 GiB | Agency's figure: two plans with one price keep one footprint (Decision #252, ruling S2, 2026-11-27; seeded, SBP S2). |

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
   defaults to **`false`**, exactly like `footprint_caps_enforced`.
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

| Dial | Value |
| :-- | :-- |
| Coefficients (seeded) | `review_sentiment` 1.75 · `review_count` 1.00 · `reliability_efficiency` 1.75 · `deadline_fit` 0.15 (only when the client gives a date) · `discovery_boost` 1.25 · `starter_boost` 0.75 · `penalty` 2.50 · `interest_history` 1.25 · `text_relevance` 6.00 (Best match) · `context_affinity` 0.25 (context ranking, at most 1) |
| Cold-start prior | 5 pseudo-reviews at the track's corpus mean (delivery reviews and client reviews kept apart) |
| Review volume | Logarithmic, saturating at 50 reviews |
| Needed within | 1, 2, 3, 7, 14 or 30 days (`?delivery=`); none is the default and changes nothing (Decision #769) |
| Deadline fit | A late result's score × max(0.2, 1 − `deadline_fit` × days late × √(2 ÷ the client's days)), text match included; a score at or under 0 stands. Applied to Recommended and Best match, never to Price, Rating or Newest. 0 switches the re-ordering off and keeps the dates |
| Likely delivery | max(job × ratio, queue + job ÷ pace) days, rounded up, at least 1. Queue: days until `org.entity_standing.busy_until`. Pace (`delivery_pace`, 0.25–10): promised days delivered ÷ days spent, shared days once. Ratio (`delivery_ratio`, 0.25–4): the median of days taken ÷ days promised. Both over the last 20 dated deliveries (`delivery_forecast_sample`), and 1 below 5 |
| A job's length | A service's `turnaround_days`, a Pipeline's stages added up, 7 where none is stated; a profile's shortest listed service, or only its queue with none listed. An open job with no due day counts 5 days from its start (`delivery_undated_work_days`) |
| Discovery Boost | Joined ≤ 90 days **or** still on L1 · no active penalty · no rating below 4.0 |
| Starter boost | `starter_boost` 0.75 on top of the Discovery Boost, for a person who earns that boost and has a **verified portfolio**: identity check passed and at least 3 public pieces with a picture (`starter_boost_min_pieces`). Fades by an equal step with each review the seller has had and ends at 5 (`starter_boost_fade_reviews`), so a new listing does not restart it. Teams have no portfolio and never get it. `starter_boost_requires_verified` (true) turns the requirement off (Decision #772) |
| Discovery turns | Every 6 hours (`discovery_turn_hours`; 0 is off) each of those sellers gets between none and twice the starter boost, the same on average, worked out from the seller and the turn, so everybody sees one order until the next. The Discovery Boost never takes turns (Decision #772) |
| Standing multiplier | The rung's discovery weight, §16.3 (1.00× – 1.20×); never applied to a penalty |
| Trust penalty | Active `discovery_rank` severity, at full strength from 10 |
| Client trust warning | `client_trust` 2.50 (scope `opportunity`, the `penalty` term's): subtracted from a warned client's project opening, unscaled by Standing (Decision #486 (C)) |
| Trending | 7-day window · views count 1, saves 2 · at least 3 distinct people per item |
| New on Projective | Published in the last 30 days |
| Personal rails | 3 items to show, 12 at most · "Because you viewed" anchors on the last 3 views |
| Topic affinity | +1 per opening, decaying with a 14-day half-life |
| Semantic blend | Weight 0.5 · floor 0.30 · relative 0.8 · at most 12 extra results (Decision #339, ruling N4); it re-ranks Best match and Recommended alike |
| Context ranking | `context_affinity` 0.25 (Decision #585): a signed-in viewer's own context re-ranks their personal rails, Home's sections and Recommended lists, and an Explore browse with no words in the Recommended order, by the semantic blend's position formula (an item without a vector keeps its place) · from 5 interest events in 90 days (click, view, save, hire, apply, message) · each by its event weight, halving every 14 days · never a typed search, a guest or a promoted slot · the viewer's own entities never return |
| Best match | A typed search's default order: quality score + `text_relevance` × a 0–1 word match, an exact title first. The match: a BM25 (k1 1.2) over title 3 · skills and category 2 · description 1 · seller name 0.5, weighted 50%; title coverage 35%; the words in the order typed 15% (half inside one skill); a word a longer word begins earns ½, a word inside another 0 (Decision #459) |
| Reliability | Decision #338, ruling P4; coefficient ruled #587, built #615: the Reliability Index's efficiency composite (§16.3) carries a large weight, `reliability_efficiency` 1.75, as strong as reviews. The efficiency term is `reliability_efficiency` × one 0–1 number per subject, §16.3's efficiency terms at their Standing weights, at §16.3's baseline below its minimum history (a newcomer scores mid-field, never zero), a team at its active members' mean. A freelancer's, a team's and their services' scores carry it; scaled by Standing, never applied to a penalty, which at full strength (2.50) still outweighs its widest gap at Elite (2.10) |
| Promoted placements | §16.10 |

**What never moves the score:** any plan or payment, and verification by itself (discovery weight comes
from Standing alone, §16.5). A verified portfolio opens one thing, the starter boost above, and only while a
newcomer has fewer than 5 reviews (Decision #772). Paid visibility is the labelled "Promoted" slot (§1.4),
never rank, and never a mark on a listing's organic card. Pro's former `discovery_boost` entitlement is retired, unread
(Decision #454). Verification also decides something outside the score: with a verified payout
account it is part of the curated people rails' gate (Discovery Score, below).

**Client Trust Score v1** (Decision #486 (B); PRODUCT_SPEC §Reputation 3). One score per client
party, a person or a business, kept in `reviews.client_trust_scores`.

| Dial | Value |
| :-- | :-- |
| Base | (k·m + Σ ratings) / (k + n): n the party's revealed, visible provider reviews, m the client track's corpus mean, k = 5 |
| Lost disputes | −0.25 for each dispute the party opened and lost (`resolved_release`) in the trailing 12 months, capped at −1.00; a split or refund costs nothing |
| Ghosting | −0.10 per submission approved by the 14-day ghosting auto-approve (#599, a `ticket_history` `auto_approved` row) on an engagement the party is the client of, capped at −0.50; no window, so every one counts; picked up by the daily recompute (RV2, #644) |
| Floor | 1.00 |
| Shown | From 3 reviews; below that the score is hidden |
| Warning | A shown score below 3.00: the `client_trust` demotion above, and the Informed Consent before a proposal or a hire |
| Recomputed | On every reveal, edit, withdrawal or hiding of a revealed review, every dispute ruling, and daily |

**Discovery Score** (Decisions #670, #675, rescaled to 0–100 on 2026-12-03; PRODUCT_SPEC §Reputation
& Discovery 2). One earned 0–100 score per seller, computed by
`search.fn_compute_freelancer_discovery_score` and
`search.fn_compute_team_discovery_score`, cached in `search.discovery_readiness` with a daily row in
`search.discovery_score_history`. It never enters the quality score above; it only decides, with the
gate, whom the curated people rails may show.

| Dial | Value |
| :-- | :-- |
| Scale and tiers | 0–100 · Foundation 0–49 · Emerging 50–74 · Established 75–89 · Top Tier 90–100 (tier keys `foundation` · `emerging` · `established` · `top_tier`) |
| Phases | Setup 40 in steps · growth 60 in four factors, counted only once setup is complete (every required step, and any one first offer); a finished setup alone is Foundation. The owner meets them as four journey phases (Decision #690): 1 Account · 2 Profile & trust · 3 Go live (setup) · 4 Optimization (growth). A phase never changes what a step earns |
| Whole points | Every step and signal earns whole points. A count signal worth half a point or less per unit (reviews, stages, skills) rounds **down**, so it is full exactly at the count its title names; a share-based signal (covers, rated services, average, repeat buyers, Standing, delivery, shown work) rounds to the nearest point. Each split that does not divide evenly is named in its row below |
| Freelancer setup | Phase 1: email & account details 5 (a confirmed email 3 · full name and date of birth 2) · Phase 2: profile 10 (photo · headline · bio · catalogue skills · published working hours, 2 each) · identity 6 (KYC verified) · payout account 6 (a verified payout account; identity and payout together unlock Explore, Decision #690) · Phase 3, the first offers (Decision #689; any one completes setup): a published service 5 · a published digital product 4 · a proposal sent 4 |
| Team setup | Introduce & publish 5 (headline and story **3** · active and public **2**: five points do not halve) · roster 12 (4 per member through the gate, at most 2 · 4 for two distinct roles; unlocks Explore) · identity 10 (a cover 3 · showcase **3**, round(1.5 × pieces, at most 2): 2 for the first piece, 3 for two · an active payout split 4) · first offer 13 (a published team listing, or a team proposal sent) |
| Catalogue (20) | Live listings 8 (2 each, at most 4) · shown work 5 (round(5 × pieces ÷ 3), at most 3: 2 · 3 · 5; public portfolio items, or a team's showcase) · covers 4 (the share of live listings with a cover, rounded) · rated services 3 (the share of services with a rating, rounded) |
| Ratings (18) | Average 9: a Bayesian mean with 3 phantom 4.0★ reviews, 0 at 4.0 rising to full at 4.8, rounded · volume 5 (**1 per two visible reviews, rounded down**: full at 10) · repeat buyers 4 (buyers with released escrow on 2+ projects, full at a 30% share, rounded) |
| Standing (14) | Standing score 6 (pro rata, rounded; 0 while a trust penalty is active) · delivery 5 (½ on-time rate · ¼ estimate accuracy, or on-time without estimates · ¼ the efficiency composite, rounded; from `standing_min_delivery_history`) · completed stages 3 (**3 × stages ÷ 10, rounded down**, at most 10: 1 at four, 2 at seven, 3 at ten) |
| Search (8) | Catalogue skills 3 (**1 per two skills, rounded down**: full at 6; a team's members' and listings' together) · available 2 (limited 1; a team's best member) · replying 3 (a 90-day median first reply under 24 h, or no messages yet; **2** under 48 h, half of 3 rounded up; a team's members' median) |
| Rail bar | The gate passed **and** a score of at least **50** (`discovery_rail_min_score`, a platform param): the Emerging floor, so setup's 40 and ten growth points. Setup alone never reaches the rails |
| Rails it gates | The Explore Home's "Freelancers to watch out for", its team shelves and the people it recommends from them; never browse, search, the personal rails, Trending or a direct link |
| Freelancer gate | Identity verified · a verified payout account · availability neither unavailable nor hidden · a public profile |
| Team gate | Active · public · at least 2 active members through the freelancer gate |
| Growth actions shown | At most 3: the most points still open first, a signal with nowhere to act never offered |
| Week's change | The score now minus the latest daily score at least 7 days old (else the earliest before today); history kept 35 days |
| Freshness | Recomputed by triggers on the facts it reads and swept daily at 03:41 for the time-based ones; the rails read the catalogue cache, so a change shows within its 5-minute lifetime |
| Never counts | Any plan, entitlement, subscription, wallet balance, payment or promotion: Free and Pro score the same |

### 16.8 Asset protection (Decision #393)

**Not built yet, and these are proposed starting dials, not ruled figures** (ruling B2,
`architecture/anti-piracy.md` §13). The owner's rule is that automated crawling and leak detection belong
to premium seller plans. No plan carries that name, so this maps it onto the plans sellers already
hold. A product is owned by a person or a team (`catalogue.products.owner_user_id` /
`owner_team_id`), so the plan that counts is the team's when a team owns it, otherwise the person's.
Business Pro and Enterprise are buyer plans and carry none of this.

| Lever | Free · Team Free | Pro | Pro Team | Agency |
| :-- | :-- | :-- | :-- | :-- |
| Private originals, proxied delivery, upload scanning | ✅ | ✅ | ✅ | ✅ |
| Fingerprinting, creator controls, preview and diff | ✅ | ✅ | ✅ | ✅ |
| Automated leak monitoring (`leak_monitoring`) | — | ✅ | ✅ | ✅ |
| Monitored files (`leak_monitored_files`) | — | 50 | 250 | 1 000 |
| Scan interval (`leak_scan_interval_hours`) | — | 168 | 168 | 24 |
| Takedown packs from a match | — | Uncapped | Uncapped | Uncapped |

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

### 16.10 Promoted placements (Decisions #454, #764, #770)

The rules are `PRODUCT_SPEC.md` §Reputation & Discovery 2. Every number below is a
`security.platform_params` row, changed live with no deploy, and each is a reasoned starting point: no
real click has been measured yet. `/admin/promotions` is where they are read against what happens.

**What pays for one.** One unit for all four: the counted click.

| Promotion | What it costs | What it delivers | State |
| :-- | :-- | :-- | :-- |
| The plan's (`promoted_placement`: Pro, Pro Team, Agency) | Nothing | 10 clicks (`promo_included_clicks`) · one at a time · the next may start 7 days after the last one did (`promo_plan_interval_days`) | On |
| Earned by Standing | Nothing | 10 clicks · **0 · 0 · 1 · 2 · 3** a calendar quarter, UTC, by rung (`org.standing_levels.earned_placements`) · one at a time, beside the plan's · spent when it starts · a team's listing uses the team's Standing | On |
| Bought | The category's posted price a click, £0.15 to £0.60 (`promo_price_min_minor`, `promo_price_max_minor`) · 10 to 200 clicks | What was bought | **Off** (`promo_paid_enabled`) |
| Pay when it sells, products only | 20% of a sale in place of the 8%, all in (`promo_sale_share_bp`), when the buyer clicked the promotion in the 30 days before (`promo_attribution_days`) · nothing otherwise | Slots no other promotion wants | **Off** (`promo_sale_share_enabled`) |

A plan's or an earned promotion never raises a commission. A service never pays a higher one.

**What a slot may show.**

| Why | When | Counts as |
| :-- | :-- | :-- |
| It matches the search | It passes every filter, and its own words match or its similarity is at least 0.34 (`promo_t1_min_similarity`) | 1 click |
| It is related to the search | Same category, similarity at least 0.30 (`promo_t2_min_similarity`) and at least 0.80 of the best organic result's (`promo_t2_relative`) | ½ a click, at half the price (`promo_t2_price_factor`) |
| It is close to what the viewer looks at | Explore home only · at least 5 interest events in 90 days · in the nearest 10% of their own listings of that kind (`promo_personal_top_share`) · not opted out | 1 click. **Off** (`promo_personal_enabled`) until counsel has checked profiling and consent; while off, Home has no promoted slot |
| Nothing | No organic result, or the best one's similarity is under 0.30 | No slot |

With no similarity to read (embeddings off), only a listing whose words match is shown.

**Who shares a slot.** One promoted card a rail, first page only (`promo_slots_per_rail`). Among those that
may show, one is drawn with a chance in proportion to relevance × (0.5 + Reliability Index) × how far it is
behind an even seven-day pace (`promo_target_days`). Price never enters it.

| Dial | Value |
| :-- | :-- |
| Reliability floor | 0.40 (`promo_quality_floor`); a newcomer stands at 0.50 |
| Seen by one person | 2 a day, 5 a week (`promo_cap_day`, `promo_cap_week`) |
| Not shown again after | a click 7 days · a purchase 30 · a hide 90 (`promo_mute_*_days`) |
| Room in a category | 40 slots a day for each promotion it runs (`promo_min_daily_views`), never under 3 running (`promo_min_live_per_niche`); a third is kept for plan and earned ones while any wait (`promo_included_room`) |
| Share of a category | Past 15% of its clicks in a week, only the slots nobody else wants (`promo_share_cap`) |
| Daily ceiling | 1.5 × an even day's share (`promo_pace_ceiling`) |
| Longest run | 28 days from when it starts to show (`promo_flight_max_days`) |
| Same listing again | 7 days after a run that delivered a click (`promo_cooldown_days`) |

**What counts.** A click counts once per person per promotion in 7 days, from a signed-in adult. A guest's, a
repeat, the seller's own and their team's never count and never cost. The card carries a signed token, so
a click nobody was shown is refused. Above a click rate of 25% on 8 clicks or more
(`promo_ctr_limit`, `promo_ctr_min_clicks`) the promotion pauses for 24 hours (`promo_review_hours`) and
the clicks of the last 48 are given back.

**Money, for bought clicks.** The budget is set aside from Available money in the seller's GBP wallet as a pot
(§7): never escrow, never an overdraft, never topped up by itself. Each day the clicks older than 48
hours (`promo_fraud_hold_hours`) are charged to `promotion_revenue`. What is left when the promotion ends
goes back to Available. If a recovery shrinks the pot the promotion pauses, and clicks the pot can no longer
cover are written off.

**The posted price** is set each Monday for a category somebody is buying in: the budgets still to be spent ÷
the clicks it delivered in the last 7 days, held between the two limits. A promotion keeps the price it
started at.

**When to turn the two paid kinds on:** orders above about £67,000 a month for three months. Below that a
category cannot deliver enough clicks to be worth buying. An auction is not planned until categories are
dense. The working is `models/promoted-placements-simulation-2026-12.py`.
