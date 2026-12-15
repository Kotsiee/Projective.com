# Elastic Triage Pipelines — Audit & Specification (Internal Ops + Enterprise)

> **Status: PLAN, not binding. Nothing here is built or ruled.** This document audits what the
> platform already has for a "Forked Triage" capability and specifies how it could land additively.
> It was written on 2026-12-14 against branch `hono` @ `d7c85243`. No application code, SQL or UI
> was changed. Where the brief contradicts a source document, a logged decision or the code, this
> plan proposes an answer and does **not** choose a side. Every such point is listed in §2, and the
> canonical-doc changes in §10 are drafted, **not applied**.
>
> The §2 flags will be logged as **Decision #NNN (PROPOSED)** when the first ruling is recorded.
> The number is claimed at write time, not before, because concurrent sessions take numbers within
> minutes. Building stops until a human has ruled on each flag (root `CLAUDE.md` §8).
>
> **Naming.** The feature is called **Triage Pipelines** in code and docs, not "support". The
> Enterprise plan already carries an entitlement named `dedicated_support` (Projective's support to
> its customers), and `isOperator` in the access token means *operator mode* (a freelancer acting as
> a client, Decision #228), not platform staff. In this plan, **operator** always means a row in
> `ops.admin_users` (`security.is_admin()`), and **agency** always means an external team seated on a
> stage.
>
> **What I read before writing this:**
> - `PRODUCT_SPEC.md` §Stage-Based Projects (CREATE, Deliverable workflow), §Escrow, Wallets & Finance
>   (the Chain Reaction, #210), §Resource Allocation & Ticketing (claims, TTL, assignment modes,
>   frozen terms), §Project Creation (dependencies, NDA, contract), §Stage Management (Fair Exit),
>   §Messaging (Protected Phase, the three-tier leakage pipeline), §Dispute Resolution (Evidence
>   Vault, the Auditor), §Screen Sharing & Privacy Mode, Enterprise onboarding.
> - `finance-model.md` §1.3, §3, §6, §10, §13, §14, §15, §16.1, §16.4.
> - `PRODUCT_MANAGEMENT.md` §1.1, §3.1–§3.8, §5, §6.
> - `DESIGN_SYSTEM.md` §A.4, §B.4, §B.8, §B.9.7, §B.11, §B.14, §C.1, §D.7, and the admin desks
>   (§4826–4851).
> - `SYSTEM_ARCHITECTURE.md` (leakage tiers, Screen Share, sub-processors, erasure),
>   `ROUTING.md` (route groups, the workspace console, the operator area, query state).
> - Migrations `00000003`, `00000004`, `00000011`, `00000013`, `00000015`–`00000017`, `00001001`,
>   `00001110`–`00001150`, `00001200`–`00001260`, `00001300`, `00001655`, `00001665`, `00002510`,
>   `00004005`, `00005001`, `00005030`, `00005060`.
> - `packages/types/finance/{plans,entitlements,plan-gate,spend-gate}.ts`,
>   `apps/web/features/workspaces/core/module-registry.tsx`, `apps/web/features/admin/**`,
>   `apps/web/utils/dev-seam.ts`, `packages/ui` (DataTable, ActionMenu, CommitReview, MetaLine,
>   MoneyView, Obscure, screen-share), and `Projective-Safety/README.md`.
> - `PRODUCTION_READINESS.md` (PRD-A7, PRD-D7, PRD-D9, PRD-D13, PRD-M1) and
>   `LEGAL_COMPLIANCE_BUILD_PROMPTS.md`.
> - Decisions #88, #94, #147, #148, #163, #165, #189, #192, #196, #197, #198, #210, #212, #213,
>   #216, #228, #231, #236, #240, #252, #276, #291, #297, #336, #338, #428, #430, #466, #472, #496,
>   #516, #528, #529, #533, #540, #569, #593, #594, #596, #599, #602, #605, #607, #608, #612, #622,
>   #628, #632, #653, #678, #683, #729, #744 and #756.

---

## Contents

0. [Verdict](#0-verdict)
1. [Audit: what exists, what is missing](#1-audit-what-exists-what-is-missing)
2. [Collisions you must rule on](#2-collisions-you-must-rule-on)
3. [Domain model & lifecycles](#3-domain-model--lifecycles)
4. [Database & RPC blueprint](#4-database--rpc-blueprint)
5. [Security, compliance & counsel flags](#5-security-compliance--counsel-flags)
6. [Enterprise entitlements & ingress](#6-enterprise-entitlements--ingress)
7. [UI/UX plan](#7-uiux-plan)
8. [Routing](#8-routing)
9. [Phased rollout](#9-phased-rollout)
10. [Proposed canonical-doc changes (drafted, not applied)](#10-proposed-canonical-doc-changes-drafted-not-applied)
11. [Open questions for founder sign-off](#11-open-questions-for-founder-sign-off)

---

## 0. Verdict

The idea is commercially sound, and most of it can be built on primitives that already exist:
pipeline stages, stage seats, prepaid unbound escrow (#197), the one business spend gate (#240),
ticket-level Fair Exit, typed submissions and the operator desks. But **four premises in the brief do
not hold against the code**, and the design that does hold differs from the brief in seven places:

| #  | The brief assumes | What is true | What this plan proposes |
| :- | :---------------- | :----------- | :---------------------- |
| 1 | Tier 1 is a stage that runs without per-ticket escrow | No paid stage runs without a hold. *No hold, no work* (#165) is enforced in the ticket guards. A zero price is refused as `no_price`. Assigning anyone requires a payout-ready earner (#196). | **Tier 1 is not a stage.** It is the client side of the project: the buyer's own members, with a new `triage_cases` capability. They create and route work, as a client already does. Per-ticket escrow starts at the first specialist stage, so #165 is untouched. |
| 2 | A `parent_ticket_id` on the ticket | A ticket has one `current_stage_id`, one assignee, one status and one held base escrow (`uq_escrows_ticket_base_held`, #189). PM §1.1 defines a ticket as "a single assignee, a single artifact or event, and a single approval". | **A Case** (a new intake record) **owns 1..N ordinary child tickets.** Children keep every ticket invariant. `forked_from_ticket_id` records lineage only. |
| 3 | Agencies can be given PII by overriding `comms.mask_pii` | `mask_pii` is destructive at write: the original words are never stored, so nothing can be unmasked. The raw material an agency might need (report subjects, contact payloads, vault snapshots) lives behind operator doors. | **Clearance governs one audited, redacted projection, the case brief**, served by one definer door. Messaging masking is not touched. |
| 4 | "Enterprise-plan businesses" | Enterprise is a separate buyer entity kind (#231). A business tops out at Business Pro (`NEXT_PLAN`). An enterprise **cannot pay escrow** (`ck_escrows_one_payer`), and its spend gate skips envelopes and thresholds. | **Phase 1 runs on a Projective Ops *Business*.** It can fund escrow today and is gated by a pilot allowlist. **Phase 2 gates on the Enterprise entity**, after three prerequisites that are gaps today regardless of this feature (§2 (a)–(c)). |
| 5 | SLA timers sit alongside the standard TTLs | The Fair Exit floor is derived from elapsed time against the deadline, and >75% of the duration pays in full (finance-model §3). Used as a deadline, a missed SLA would **pay the agency in full**. | **An SLA clock is never a deadline.** SLA stages take the submission-based floor, so a breach with nothing submitted floors at 0%. |
| 6 | A triage pipeline behaves like a delivery pipeline | The hourly ghosting sweep settles a stage once nobody's work is left on it (#599 (a)), and an engagement completes when nothing is left to settle (#569). | **A `triage` pipeline kind is continuous**: it is exempt from auto-settle and auto-complete, and its specialist stages open on project start. |
| 7 | Agencies submit verdicts, and admins keep the privileged writes | Operator power is one binary (`security.is_admin()` over `ops.admin_users`; its `role` column is never read). There is no proposal concept. | **Agencies propose, operators execute.** Verdicts are typed submission payloads. Execution doors stay operator-only and record the case as provenance. **No user is ever both an operator and an agency seat-holder** (§5.1, I2). |

**Hard exclusions.** These are never routed to an external stage at any clearance (§5.6): child-safety
reports, AML signals (tipping-off risk), KYC/KYB material, legal notices while counsel's text is
pending (#528), raw ledger and payment data, and MFA reset requests.

### 0.1 Pros / Cons

| Lens | Pros | Cons / risks |
| :--- | :--- | :----------- |
| **Technical feasibility** | Seats, prepaid escrow, the spend gate, approvals, Fair Exit, submissions, the admin desks and `DataTable` all exist. The case/child model needs no change to the Chain Reaction. | The continuous-pipeline exemption touches the settle and complete paths (`fn_settle_stage_if_finished`, `fn_complete_project`). Enterprise-as-payer touches the money core and the journal (#607). |
| **Database impact** | Purely additive: new tables, nullable columns and new enum values. No drops. | `finance.escrows` (a protected table) gains `payer_enterprise_id` and a widened `ck_escrows_one_payer` in Phase 2. That needs your explicit approval (§2 (b)). |
| **UX** | Tier 1 gets one queue. Agencies work in the existing board and ticket view. SLA uses the existing `MetaLine` + `useNowTick` pattern. | New surfaces: an `/admin/triage` desk (Phase 1) and an enterprise module (Phase 2). The enterprise console route does not exist yet. |
| **Commercial** | A new, recurring GMV and TVL class through per-ticket escrow, at the published fees (a commission of 12%, 10%, then 8% per client and agency, and the client's 3.5% service fee: `finance-model.md` §1.1, Decision #764). Enterprise seat revenue, since Tier 1 members are seats. Dogfooding closes most of PRD-A7 (the operator back-office ❌). | Per-ticket micro-work risks turning micro-agencies into the disposable gig labour the pitch rejects (mitigation in §0.2). The fee on small tickets is small (at least £1 each, and no ticket may be priced under £5). Projective acting as a buyer in its own marketplace creates a conflict when it rules on its agencies' disputes (§2 (r)). |

### 0.2 Commercial test (against the micro-agency thesis)

The pitch sells **structured, stage-based teams**, not task gigs (`investor-summary.md` §1, §3). A
support pipeline passes only if agencies are engaged as **standing pods on a stage, not as anonymous
per-ticket bidders**:

- **Seat-based staffing.** An agency holds the stage seat as a team (the existing stage-assignment
  model), and only seated agencies can claim. There is no open marketplace bidding per ticket, so no
  proposal spam.
- **Swapping an agency is a stage-level act.** A buyer removes a seat through the existing removal
  path (removal follows the work, #605), not by churning tickets.
- **Outcome-neutral pay.** Pay is per accepted submission and is never conditioned on what the verdict
  says (§2 (q)). A T&S agency paid more for "actioned" than "dismissed" would bias moderation.
- **A price floor per specialist stage** (open question Q18), above the platform's own £5 minimum
  (Decision #764), keeps the commission meaningful and stops a
  race to the bottom.
- **Funding comes from the wallet, so there is no card fee per ticket.** Stripe processing is absorbed
  at top-up (#531 (A)), and each child hold is a wallet debit.

This is where the feature differs from a generic freelance help-desk offer: an **escrow-backed,
SLA-timed, structured handoff to a vetted team**, with the buyer's spend controls and a Fair Exit
when the team fails.

---

## 1. Audit: what exists, what is missing

### 1.1 Pipelines, stages, tickets, Chain Reaction

| Area | Exists (cite) | Gap for triage |
| :--- | :------------ | :------------- |
| Project types | Task / One-off / Pipeline (SPEC:3812–3834). `project_format` × `structure_variation`; Pipeline = `pipeline`+`standard`, uncapped (M/00000015:244–248, M/00001130:241–275). | No marker for a **continuous** pipeline. |
| Route | `tickets.required_stages` jsonb `[{stage_id, order, intensity?, due_at?}]` (M/00000015:539). `fn_guard_ticket_route` requires unique stage ids and orders, inside the project (M/00001110:854, 910–926). | Linear by construction. Fine for a child ticket; wrong for a fan-out. |
| Next stage | `fn_complete_ticket_stage` picks the lowest live `order` above the current one (M/00001130:1224–1240), then releases and holds or marks Needs funding (Chain Reaction, #210). | No "choose the successor" door. **Not needed**: routing happens at intake (§3). |
| Frozen terms | The route, terms and price freeze at claim (#291, SPEC:3708–3712). A claimed ticket's stage moves only for the client's `manage_projects` holders (M/00001110:250–256, #596). | Mid-flight re-routing would break #291. **Use a new child instead** (§2 (g)). |
| Ticket shape | One `current_stage_id`, one `current_assignee_id`, one `status` (M/00000015:492–529). One held base escrow per ticket (`uq_escrows_ticket_base_held`, M/00004005:15–16). | No parent/child concept anywhere. The nearest is Linked projects: "a peer, never a child" (#678, SPEC:3950–3954). |
| Dependencies | One predecessor, `start_dependency_stage_id` (M/00000015:366); acyclic (#338 P3); opening rules (#608). | A continuously fed Tier-1 "stage" would never complete. Specialist stages must open on project start. |
| Auto-settle | The ghosting sweep (`fn_auto_approve_stale_submissions`, hourly, 14 days) settles a stage once nobody's work is left (`fn_settle_stage_if_finished`, M/00001150:4066–4114, #599 (a)), and completes the engagement when nothing is left (#569). | **A triage project closes itself during its first lull.** Needs the continuous exemption (§2 (h)). |
| Claim TTL | `claim_ttl_minutes` = 1440, global (M/00005001:10). `fn_release_expired_claims` every 15 minutes (M/00005060:339, #516). | No per-stage override. |
| Auto-approve | `submission_auto_approve_days` = 14 (M/00005001:510, #599). | No per-stage policy (none proposed, §2 (l)). |
| Assignment modes | `open_pull` and `manual` ship. `round_robin` and `parallel_stream` exist but are ungranted (M/00001140:1049, 1111; SPEC:3451–3456). | `parallel_stream` fans *existing* tickets across a roster; it is not a fork. |
| Unused shapes | `project_stages.parallel` (M/00000015:317) and `timeline_preset='simultaneous'` are written by setup and read by no engine. | Do not reuse them for forking; their meaning is unspecified. |

### 1.2 Money and entitlements

| Area | Exists (cite) | Gap for triage |
| :--- | :------------ | :------------- |
| Spend gate | `finance.fn_assert_business_spend(p_wallet, p_actor, p_amount, p_ref_table, p_ref_id, p_count_envelope)`: active business, KYB, envelope, threshold → approval (M/00001210:279–371; FM §14). | **An enterprise wallet returns straight after KYB, with no envelope and no threshold** (M/00001210:318–320). |
| Ticket hold | `finance.fn_hold_ticket_escrow(p_ticket_id)`: the payer is `client_business_id`, else a person (M/00001200:1303–1481). It refuses with `no_price`, `no_wallet`, `insufficient_funds`, `kyb_required`, `needs_approval` or `spending_limit`. | **There is no enterprise payer.** `ck_escrows_one_payer` admits a business or a user only (M/00000017:266). `fn_fee_terms` resolves for a business or a user only. Projects carry `owner_enterprise_id`, but no escrow door reads it. |
| Idempotency | `finance.idempotency_keys` (M/00000017:865–873). Keyed doors include `begin_payout`, `transfer_funds` and conversions. The ticket hold is idempotent by state, not by key. | A routing door that funds N children needs a key (the FM:1120 rule). |
| Approvals | `finance.spend_approvals`: bound to the thing approved, spent once, 7 days, decided by a non-requester. `ref_table` includes `tickets` (M/00000017:683–714). | Reusable as-is for a child above the threshold. |
| Plans | `plan_tier` free/pro/enterprise; `plan_audience` individual/team/business/enterprise. The seeded `enterprise` plan (£89 + £6 per seat over 15) unlocks `pooled_wallet_full`, `api_access`, `sso_enabled`, `dedicated_support`, `negotiated_platform_fee` and more (M/00005030:198–220). | No `triage_*` entitlement key. **No server-side enterprise entitlement assertion**: `fn_assert_business_entitlement` covers businesses only (M/00001220:850–888). |
| Platform entity | — | **No platform-owned business or wallet exists** (FM:556–559). |
| Paying without escrow | — | **None exists.** `projects.maintenance_contracts` is retainer-shaped, but no function uses it (Maintenance cycles are Planned, FM §4). |

### 1.3 Privilege, PII, disputes, ingress

| Area | Exists (cite) | Gap for triage |
| :--- | :------------ | :------------- |
| Operators | `ops.admin_users(user_id, role DEFAULT 'admin', granted_by)`, seed-filled only (M/00000013:7–15). `security.is_admin()` is a definer EXISTS on `auth.uid()` (M/00001001:132–144). Desks: `/admin/{reports,disputes,ledger,two-step}`; a non-operator gets a 404. | Binary power over money, moderation, MFA and audit packs. `role` is never read. **No agency principal and no propose/execute split.** |
| Missing privileged doors | There is no ban/suspension door, no manual payout, no escrow override and no KYC review door. Money moves only through dispute rulings and refunds (operator). | Good news: fewer doors to protect. **Every future door of this kind must be operator-only from day one.** |
| PII masking | `comms.mask_pii` and its twins, ten passes, destructive at write (M/00001300:719; Tables.md:615). Tier 1 `pii-detect.ts` refuses at the send door (PRD-D7). Tier 3 Presidio files findings, ids and scores only (PRD-D13). | Operator reads return raw material: contact payloads, `ops.read_report_subject`, message revisions, vault snapshots and dispute party names. **There is no per-reader redaction layer.** The safety node's Presidio **anonymizer route is specified but has no caller** (`Projective-Safety/contract/openapi.yaml:450–468`). |
| Screen sharing | `:root[data-screen-share="active"]`, the `ui-obscure` tiers mask/solid/blur/omit, and `<Obscure>` (DS §B.14). | It is "a pre-paint overlay, not a permission" (SA:170). `DataTable` text and person cells do not mask. |
| Moderation sink | `ops.reports` is the one review sink, with 15 subject types, 12 reasons, immutable rows, filing doors and the `/admin/reports` desk (#533, #632; M/00001665). | Exactly the Phase 1b intake source. Its subjects exclude contact requests and disputes. |
| Disputes | `finance.disputes`, evidence, offers, vaults (sealed manifest, sha256); operator-only rulings (`finance.resolve_dispute`, M/00001260:2116); the desk SLA (#216). | SPEC's "Projective Auditor … neutral third party … has the authority" (SPEC:4866–4873) versus as-built operator-only rulings (§2 (m)). |
| Agreements | `org.legal_document_versions` (slug CHECK: terms, acceptable-use, privacy, ip-transfer-deed, escrow-terms) and the append-only `org.legal_acceptances` (M/00000011:1273–1306). The project NDA is per project with a per-stage override (SPEC:3847–3850). | No agency DPA or agency NDA document, and no acceptance surface at seating. **The DPA waits for the first business that asks** (#540). The data controller's identity is still yours to supply (PRD-M1, #270 (h)). |
| Ingress | `/contact` → `ops.submit_contact_request` → `ops.contact_requests` (intent sales/support/dispute/security). Nothing calls `ops.set_contact_request_status` (PRD-A7 ❌, USER_FLOWS:498). | No inbound email, no signed inbound webhook, and no unified case across contacts, reports, disputes and chargebacks. |

### 1.4 Design system and routes

All five primitives the brief names exist and are in the §C.1 roster: `DataTable`
(packages/ui/display/islands/DataTable.tsx:234), `ActionMenu` (navigation/islands/ActionMenu.tsx:226),
`CommitReview` (feedback/islands/CommitReview.tsx:68, scoped to money moves), `MetaLine`
(display/components/MetaLine.tsx:20) and `MoneyView` (display/core/money-view.tsx:256, which masks
itself). What is missing: a countdown primitive, PII masking inside `DataTable` cells, a `support`
or `triage` workspace module (the `ModuleKey` union, module-registry.tsx:95–113), **any enterprise
console route** (only `/teams/*` and `/businesses/*` exist), and Dev Context Switcher axes for
clearance, SLA state or the Enterprise plan.

### 1.5 Pre-existing drift found in passing (not this feature's to fix)

- `00001220:754` and `packages/types/finance/plan-gate.ts:7` say the business plan gates are "seeded
  off". The seed is `true` (M/00005001:459, #472).
- `USER_FLOWS.md:499` (MW-61) says reports R1–R5 are not started. The desk is built (#632).
- `PRODUCT_MANAGEMENT.md:596` says `fn_settle_ticket_stage` calls `force_complete_stage`. It calls the
  shared body `fn_complete_ticket_stage`.
- An enterprise-owned project cannot hold escrow from the enterprise's wallet (§1.2), and **no
  readiness row tracks it**. This is a launch gap for Enterprise buyers in its own right.

---

## 2. Collisions you must rule on

Each flag names the conflict, the proposed answer and the alternatives. They are logged together as
Decision #NNN (PROPOSED) once rulings begin.

| Flag | Conflict | Proposed answer | Alternatives |
| :--- | :------- | :-------------- | :----------- |
| **(a)** | "Enterprise-tier business" does not exist. Enterprise is a buyer entity kind (#231); a business's top rung is Business Pro (`plans.ts:74–92`). | **Phase 2 gates on the Enterprise entity** (`fn_has_entitlement('enterprise', id, 'triage_pipelines')`). It matches the roadmap's "Phase 3 (Enterprise): departmental scoping". | **B:** an add-on entitlement on Business Pro (contradicts the brief and #252's catalogue). **C:** link businesses to enterprises first (`enterprise_businesses` usage is hard-coded 0, "Phase 2") and fund through the business. |
| **(b)** | An enterprise cannot pay escrow (`ck_escrows_one_payer`; `fn_hold_ticket_escrow` payer derivation; `fn_fee_terms`; the pair key of `finance.client_seller_totals`). | Add a nullable `finance.escrows.payer_enterprise_id` FK and widen the CHECK to `num_nonnulls(business, enterprise, user) = 1`. Teach the hold, the fee resolver, the payer wallet type, the journal postings (#607) and `v_conservation_identity` the third payer. **Additive, but on a protected table: needs your explicit approval.** It should land as its own work order, since every enterprise-owned project needs it. | Route enterprise money through a linked business (alternative C above). |
| **(c)** | The enterprise spend gate skips envelopes and thresholds (M/00001210:318–320). Elastic forking from an enterprise wallet would have **no budget control**. | Give enterprise wallets the same envelope, threshold and approval path as businesses, with enterprise roles projected into vault capabilities. Today the vault sync covers teams and businesses only (M/00001200:1198). This is a prerequisite for Phase 2. | Keep the skip and cap each triage project with its own budget. That builds a second spend gate and contradicts #240 ("the one spend gate"). |
| **(d)** | There is no platform-owned entity or wallet (FM:556–559). "Unlocked internally for Projective Ops" has nothing to attach to. | **Projective Ops is an ordinary Business**, owned by the company's founder account, KYB'd as Projective's own legal entity, funded by real top-ups, and admitted through a fail-closed pilot allowlist. It pays the commission and the service fee to itself. That is a wash, and it keeps the money core free of special cases. **Accountant flag:** intra-company fee revenue, VAT on Projective's own fee (LG8), and self-billing. | A new `owner_type = 'platform'`. **Rejected**: it collides with the `owner_type` CHECK, the conservation identity and KYB, and it puts a special case in the money core. |
| **(e)** | Tier 1 without escrow versus *No hold, no work* (#165) and payout-ready assignment (#196). | Tier 1 is client-side and unpaid on-platform (§3.1); its pay is the buyer's own payroll. **In Phases 1–2, Tier 1 is the buyer's own staff only.** A contracted retainer Tier 1 on-platform waits for Maintenance cycles (FM §4, a recurring escrowed Run stage). That keeps #165, the fees and the journal intact. | Seat an external retainer team as client-side members paid off-platform. That is **disintermediation of a team the buyer found on Projective**, and it carries an employment-status (IR35) question. Not recommended. |
| **(f)** | `parent_ticket_id` versus one-ticket-one-stage-one-escrow (PM §1.1; #189). | **Case + child tickets** (§3, §4). The case is the aggregate root; children are ordinary tickets. `forked_from_ticket_id` records lineage, with peer semantics and no cascade, as for Linked projects (#678). | A parent ticket with no stage and no price. **Impossible**: it collides with #165, `no_price` and the ticket guards. |
| **(g)** | Conditional routing mid-flight versus frozen claimed terms (#291) and the move matrix (#596). | **Routing happens at intake** (Tier 1 picks the stage, the first paid stage). A Tier-2 escalation is a `recommended_routes` field in the verdict. Tier 1 accepts it by routing a **new child** with `forked_from_ticket_id`. No route-tail rewrite, no matrix change. | A sanctioned rewrite of an unclaimed route tail plus a successor-edge table. It adds a move-matrix row and a parity-test change, for no capability the child model lacks. |
| **(h)** | Triage projects self-complete and their stages self-settle (#569, #599 (a)). | `projects.projects.pipeline_kind` (`delivery` default, `triage`). A `triage` project is exempt from `fn_settle_stage_if_finished` and auto-complete. It stays `active` until its owner archives it, and its stages close only by an explicit stage act. | Reopen stages on demand. Fragile: a `paid` stage is terminal (PM:312). |
| **(i)** | Single-predecessor dependencies (M/00000015:366). | Specialist stages in a `triage` project open on project start. No dependency on Tier 1, which is not a stage. | — |
| **(j)** | **SLA versus the Fair Exit floor.** The floor is time-based against the ticket's due date, else the stage's, and >75% elapsed pays 100% (FM §3; `fn_fair_exit_floor`). | **An SLA due time is stored in its own column and never written to `due_at`, a stage deadline or a duration.** Tickets on a stage with an SLA policy take the submission-based floor: nothing on file → 0%, one on file → 50%, accepted → 100%. This is a rule change to finance-model §3 and `fn_fair_exit_floor`. | Keep time-based floors with the SLA as the deadline. That rewards breaching. **Rejected.** |
| **(k)** | `claim_ttl_minutes` is global (1440). | A per-stage override, **shorter only**, bounded 15–1440, read where `fn_release_expired_claims` reads the param. It freezes per ticket at claim, as other terms do (#291). | A separate SLA-only release. Duplicates #516. |
| **(l)** | The 14-day auto-approve (#599) on support stages. | **Unchanged in Phases 1–2.** It protects payees from a ghosting buyer, and a buyer who wants it faster simply reviews faster. | A shorter per-stage window (favours payees, needs a ruling). A longer one is **never** allowed. |
| **(m)** | SPEC's "Projective Auditor … neutral third party … has the authority to release, refund or split" (SPEC:4866–4873) versus operator-only rulings as built, and the brief's "agencies never override escrow". | **An agency is an evidence preparer, never the Auditor of record.** The Auditor of record is an operator (`security.is_admin()`). Amend SPEC §Dispute Resolution to say so. | Seat a vetted external Auditor with ruling power. That contradicts the privileged boundary (§5.1) and needs counsel. |
| **(n)** | "Override `comms.mask_pii` when authorised". | **Not possible and not proposed**: masking is destructive at write. Clearance applies only to the case-brief projection (§5.2). Messaging stays as #147, #628 and #683 define it. | — |
| **(o)** | "Screen Sharing Mode compliance" as a control. | Screen sharing is a UX courtesy (SA:170). **Compliance never relies on `ui-obscure`.** The server never sends an agency what its clearance excludes. The UI also obscures what it does send. | — |
| **(p)** | Name collisions: `dedicated_support`; `isOperator` (operator mode). | The feature is **Triage Pipelines**, with keys `triage_*`. Agency members are never called operators in code or copy. | — |
| **(q)** | Pay per "resolved" ticket can bias verdicts. | **Outcome-neutral pricing**: the price is per accepted submission, set on the stage, never varied by the verdict's direction. Acceptance judges completeness, not agreement. | — |
| **(r)** | Projective as a buyer: a dispute between Projective Ops and its own agency is ruled by Projective's operators. | A dispute where Projective Ops is a party is ruled by an operator who is **not** a Projective Ops business member, and the ruling records that. Counsel to say whether an independent reviewer is needed. | Bar such disputes from the desk and settle them by offer only. |
| **(s)** | The brief includes Legal/DMCA and Billing reconciliation as external categories. | The **hard exclusions** in §5.6. Legal/DMCA and billing reconciliation stay internal until counsel rules. **Bugs go first.** | — |

---

## 3. Domain model & lifecycles

### 3.1 Concepts

- **Triage project.** A Pipeline project with `pipeline_kind = 'triage'`, owned and paid by one
  workspace (Phase 1: the Projective Ops business; Phase 2: an enterprise). It is continuous (§2 (h)).
- **Tier 1 (intake).** The paying workspace's members who hold `triage_cases`. They are the client
  side, exactly as a client creates and funds tickets today. They are never payees on the project, so
  they never claim, hold escrow or submit.
- **Specialist stage (Tier 2+).** An ordinary stage with a **triage policy**: an output kind, a PII
  clearance, an SLA policy and an optional claim-TTL override. It is staffed by agency seats, and
  only seated agencies claim (`open_pull` among seats, or `manual`).
- **Case.** One inbound issue, `cse-…`. It carries the source reference, the Tier-1 summary,
  priority, the case SLA and its status. **It is never visible to an agency as a row.**
- **Child ticket.** An ordinary ticket with `case_id` set, normally a single-stage route
  `[{stage_id, order: 0}]`. Its title and brief are written by Tier 1 and screened by Tier 1
  leakage on stages below `identified` clearance.
- **Routing.** One door that creates 1..N children from a case and funds each one. N = 1 is
  conditional routing; N ≥ 2 is a fork.
- **Verdict.** A typed payload on the child's stage submission (§3.5). Accepting the submission pays
  the agency. **Executing** the verdict is a separate operator act (Phase 1) or a Tier-1 act
  (Phase 2: inside the enterprise's own domain, never platform powers).

### 3.2 Case lifecycle (per case) — a domain lifecycle in the PM §3.5 sense

```text
(Tier 1 opens a case, by hand or from a source row) ───────────────────────► New
(an inbound email or webhook lands, Phase 2) ──────────────────────────────► New
New ──(Tier 1 starts triage)─────────────────────────────────────────────────► Triaging
Triaging ──(route_case: 1..N children created)───────────────────────────────► Routed
Triaging ──(Tier 1 resolves it without routing)──────────────────────────────► Resolved
Triaging ──(not actionable: duplicate, spam, out of scope)──────────────────► Closed — no action
Routed ──(every child terminal: completed or cancelled)─────────────────────► Awaiting decision
Routed | Awaiting decision ──(route_case again: escalation or a new fork)────► Routed
Awaiting decision ──(Tier 1 or an operator executes or declines the verdicts)► Resolved
Resolved | Closed — no action ──(owner archives)─────────────────────────────► Archived
```

- A case **never resolves itself**. Paid children finishing is not the issue being resolved, so the
  buyer decides.
- Closing a case with a child still open is refused (`case_has_open_work`). Tier 1 ends the child
  first, through ticket Fair Exit or by cancelling an unclaimed prepaid child.
- Nothing is hard-deleted: `Archived` (PM §5.4).

### 3.3 Child ticket — the existing machine plus one entry edge

A child runs the unchanged ticket machine (PM §3.1, §3.6). Routing adds **one entry edge**, the
triage analogue of creating and prepaying a ticket:

```text
(route_case, spend gate passes) ─────────► Ready — funded, unassigned (prepaid unbound escrow, #197)
(route_case, over threshold) ────────────► Ready — Needs funding (a spend approval request is raised)
(route_case, balance or envelope short) ─► Ready — Needs funding (auto-fund may take it)
```

- **Fund on route** is a prepayment (#197), not the Chain Reaction's "arrival". The first stage is
  never arrived at (SPEC:2494–2495), so the Chain Reaction is not involved unless a child's route
  has a second stage (for example Investigate → Fix), where it behaves as today.
- An **unclaimed** prepaid child that Tier 1 cancels comes back whole at once, with no window
  (FM §3). A **claimed** child ends only through ticket Fair Exit (`cancel_ticket_fair_exit`), with
  the submission-based floor on SLA stages (§2 (j)) and `p_then = 'repool'` when Tier 1 wants another
  agency to take it.

### 3.4 SLA clock (per child ticket; the case shows the worst of its children)

The state is **derived, never stored** (only due times and the breach stamp are stored):

```text
(child enters Ready, funded) ─────────────────────► Response clock running
Response clock ──(claimed before response due)────► Resolution clock running   [response: Met]
Response clock ──(due passes, still unclaimed)────► Response breached (flag, notify Tier 1)
Resolution clock ──(first submission sent in time)► Met
Resolution clock ──(≥ 75 % of the window elapsed)─► At risk
Resolution clock | At risk ──(due passes)─────────► Resolution breached (flag, notify both sides)
Any running clock ──(ticket is Needs funding)─────► Paused (the buyer's wait, not the agency's)
Met ──(revision requested)────────────────────────► Resolution clock running (a fresh window)
```

**Consequences (Phase 1: manual, never automatic money).**

- A **response breach** flags the child and offers Tier 1 *Re-route*: cancel the unclaimed child
  (full refund) and route a new one.
- A **resolution breach** offers *End & re-queue*: ticket Fair Exit at the submission-based floor
  (0% when nothing is on file), repooled for another seat, with the 48-hour contest window (#594).
- **No Standing penalty in Phase 1** (Q8). Breach counts are shown to the buyer only.
- The **claim TTL** (#516), per-stage when overridden (§2 (k)), still releases a claimed child nobody
  started.

### 3.5 Verdict handoff — propose, accept, execute

| Step | Who | Door | Money |
| :--- | :-- | :--- | :---- |
| 1. Propose | Agency (child assignee or their team) | The existing submission door, plus a typed `output` payload validated against the stage's `output_kind` | — |
| 2. Accept / request revision | Tier 1 (client side) | The existing `review_submission` | Accept releases the child's escrow less the stage commission, into the pending window (#191): 7 days, or fewer by the agency's Standing, because a reviewer's Accept is an explicit approval (#764) |
| 3. Execute | **Operator** (Projective Ops), or Tier 1 within the enterprise's own domain (Phase 2) | Existing operator doors (`ops.resolve_report`, `ops.take_down_listing`, `finance.resolve_dispute`, …) with an added optional `p_case_id` for provenance | Only as those doors already move it |

**Output kinds** (Zod discriminated union in `@projective/types`; a CHECK on the stage column):

| `output_kind` | Payload (summary) | Phase |
| :------------ | :---------------- | :---- |
| `bug_report` | Reproduction steps, environment, severity (S1–S4), suspected area, PR URL (optional, an external link only), test notes | 1a |
| `moderation_recommendation` | A #533 reason code, recommended action (`dismiss` · `action` · `escalate`), rationale, evidence ids cited (ids only) | 1b |
| `dispute_brief` | Timeline, an evidence index (vault manifest ids), the requirement each item speaks to, an advisory outcome (`release` · `refund` · `split` + bp) clearly labelled advisory | 1b |
| `redaction_proposal` | Spans by evidence id and offset, with category | 1b |
| `case_note` | Free-text findings plus `recommended_routes` (stage ids and why) | 1a |

Every payload may carry `recommended_routes`, and Tier 1 may route them as new children
(§2 (g)). A payload never carries an executable instruction: the operator door takes its own
arguments, and the operator reads the verdict.

### 3.6 Rollup

The case shows the children's counts by derived display status (PM §3.4), the worst SLA state and
the money held, released and refunded across children. It is a **view**, never stored totals,
using a `MoneyAggregate` per currency (PRD-F20).

---

## 4. Database & RPC blueprint

All of this follows root `CLAUDE.md` §1. **Edit-in-place** category files: enums in `00000003` and
`00000004`, tables in `00000015`, functions in the `00001xxx` projects files, policies in `00002xxx`,
grants in `00002510`, cron in `00005060` and params in `00005001`. Each lands with its Zod schema in
`packages/types/triage/` and `documentation/database/projects/*` in the same change. **No drops,
anywhere.**

### 4.1 Enums (new values or new types)

```sql
CREATE TYPE public.pipeline_kind      AS ENUM ('delivery', 'triage');
CREATE TYPE public.case_status        AS ENUM ('new', 'triaging', 'routed', 'awaiting_decision',
                                               'resolved', 'closed_no_action', 'archived');
CREATE TYPE public.case_source        AS ENUM ('manual', 'contact_request', 'report', 'dispute',
                                               'inbound_email', 'inbound_webhook');
CREATE TYPE public.case_priority      AS ENUM ('p1', 'p2', 'p3', 'p4');
CREATE TYPE public.pii_clearance      AS ENUM ('redacted', 'pseudonymous', 'identified');
CREATE TYPE public.triage_output_kind AS ENUM ('bug_report', 'moderation_recommendation',
                                               'dispute_brief', 'redaction_proposal', 'case_note');
-- New values on existing types
--   org.workspace_capability        + 'triage_cases'
--   finance.entitlement_key          + 'triage_pipelines', 'triage_inbound_endpoints'
--   org.legal_acceptance_surface    + 'seat'
--   org.legal_document_versions.slug CHECK + 'agency-dpa', 'agency-nda'
```

### 4.2 Tables and columns

```sql
-- projects.projects (additive column)
pipeline_kind public.pipeline_kind NOT NULL DEFAULT 'delivery'
  -- CHECK (pipeline_kind = 'delivery' OR (format = 'pipeline' AND structure_variation = 'standard'))

-- projects.project_stages (additive columns; the stage's triage policy)
pii_clearance        public.pii_clearance NOT NULL DEFAULT 'redacted',
output_kind          public.triage_output_kind,           -- NULL on delivery stages
sla_policy_id        uuid REFERENCES projects.sla_policies(id),
claim_ttl_minutes    integer CHECK (claim_ttl_minutes BETWEEN 15 AND 1440)

-- projects.sla_policies (new)
id uuid PK, project_id uuid NOT NULL FK, name text NOT NULL,
response_minutes integer NOT NULL CHECK (response_minutes BETWEEN 15 AND 10080),
resolution_minutes integer NOT NULL CHECK (resolution_minutes BETWEEN 30 AND 20160),
clock text NOT NULL DEFAULT 'continuous' CHECK (clock = 'continuous'),  -- business hours: Phase 3
created_at, archived_at

-- projects.cases (new; the aggregate root)
id uuid PK, slug text UNIQUE CHECK (slug ~ '^cse-[a-z0-9]{10,}$'),         -- Decision #88 shape
project_id uuid NOT NULL FK → projects.projects (pipeline_kind = 'triage', trigger-checked),
status public.case_status NOT NULL DEFAULT 'new',
priority public.case_priority NOT NULL DEFAULT 'p3',
source_kind public.case_source NOT NULL,
source_contact_request_id uuid FK → ops.contact_requests,
source_report_id          uuid FK → ops.reports,
source_dispute_id         uuid FK → finance.disputes,
source_inbound_event_id   uuid FK → integrations.inbound_events,          -- Phase 2
  -- CHECK num_nonnulls(the four source ids) <= 1, and = 0 only for 'manual'
title text NOT NULL, summary text,                                          -- Tier-1 written
response_due_at timestamptz, resolution_due_at timestamptz,                 -- the case SLA
opened_by uuid NOT NULL, triaged_by uuid, resolved_by uuid,
resolution text, resolved_at timestamptz,
external_ref text,                                                          -- ingress idempotency
created_at timestamptz NOT NULL DEFAULT now(), archived_at timestamptz,
UNIQUE (project_id, external_ref)

-- projects.case_requesters (new, Phase 2; an external requester's contact details, Tier 1 only)
case_id uuid PK FK, display_name text, email text, phone text, locale text,
retention_until timestamptz NOT NULL          -- §5.5; erasure tombstones as for #610

-- projects.tickets (additive columns)
case_id               uuid REFERENCES projects.cases(id),
forked_from_ticket_id uuid REFERENCES projects.tickets(id),   -- lineage only, no cascade
route_key             text,                                   -- per-case idempotency
sla_response_due_at   timestamptz,                            -- never due_at (§2 (j))
sla_resolution_due_at timestamptz,
sla_breached_at       timestamptz,
  -- UNIQUE (case_id, route_key) WHERE case_id IS NOT NULL
  -- CHECK (route_key IS NULL OR case_id IS NOT NULL)

-- projects.stage_submissions (additive columns)
output_kind public.triage_output_kind,
output      jsonb      -- validated in the door against the Zod union; NULL on delivery stages

-- Phase 2 only
-- finance.escrows: payer_enterprise_id uuid FK → org.enterprises; ck_escrows_one_payer widened (§2 (b))
-- integrations.inbound_endpoints(id, enterprise_id, project_id, kind email|webhook, address_or_slug,
--   secret_ref (Vault, not plaintext), status, created_at, revoked_at)
-- integrations.inbound_events(id, endpoint_id, provider_message_id, received_at, status, case_id,
--   UNIQUE (endpoint_id, provider_message_id))
```

### 4.3 Doors (all `SECURITY DEFINER`, `SET search_path = ''`, EXECUTE granted by name per SAC1)

```sql
-- Tier 1 (client side). Caller: triage_cases on the paying workspace. Ops sources also need
-- security.is_admin(). Refuses hard-excluded sources (§5.6).
projects.open_case(p_project_id uuid, p_source_kind public.case_source, p_source_id uuid,
                   p_title text, p_summary text, p_priority public.case_priority,
                   p_idempotency_key text) RETURNS uuid;

-- Creates 1..8 children and funds each through the existing prepaid hold path, with the Tier-1 member
-- as the spend actor (their envelope counts; over threshold → spend_approvals ref 'tickets').
-- One transaction for the rows; each child's funding outcome is independent and reported.
projects.route_case(p_case_id uuid,
                    p_routes jsonb,  -- [{route_key, stage_id, title, brief, intensity, forked_from?}]
                    p_idempotency_key text)
  RETURNS jsonb;  -- [{route_key, ticket_slug, funding: 'held'|'needs_funding'|'needs_approval'}]

projects.close_case(p_case_id uuid, p_outcome text, p_resolution text) RETURNS void;

-- Owner only. Raising clearance above 'redacted' needs step-up (#729), a DPA in force and the
-- current agency documents accepted by every seated member. It applies to tickets claimed after it.
projects.set_stage_triage_policy(p_stage_id uuid, p_policy jsonb) RETURNS void;

-- Agency door (the only one). Caller: the live assignee, or their team, on a child in
-- claimed | in_progress | in_review. Checks: acceptances current, no conflict (fn_case_conflict).
-- Returns the redacted projection at the stage's clearance. Writes security.audit_logs
-- 'case.brief_read'.
projects.read_case_brief(p_ticket_id uuid) RETURNS jsonb;

-- Internal
projects.fn_case_conflict(p_case_id uuid, p_user uuid, p_team uuid) RETURNS boolean;
projects.fn_case_brief_project(p_case_id uuid, p_clearance public.pii_clearance) RETURNS jsonb;
projects.fn_sweep_triage_sla(p_now timestamptz DEFAULT now(), p_limit integer DEFAULT 200)
  RETURNS integer;  -- service_role; cron 'triage-sla-sweep' every 5 min; stamps and notifies only

-- Phase 2
finance.fn_assert_enterprise_entitlement(p_enterprise uuid, p_key finance.entitlement_key,
                                         p_extra integer DEFAULT 0) RETURNS void;  -- PK402
integrations.ingest_inbound_case(p_endpoint_id uuid, p_provider_message_id text,
                                 p_payload jsonb) RETURNS uuid;  -- service_role only
```

**Changed (additive behaviour):**

- `projects.fn_settle_stage_if_finished` and the auto-complete path return early for
  `pipeline_kind = 'triage'` (§2 (h)).
- `projects.fn_fair_exit_floor` takes the submission-based branch for tickets on a stage with
  `sla_policy_id` (§2 (j)).
- `projects.fn_release_expired_claims` reads `COALESCE(stage.claim_ttl_minutes, param)` (§2 (k)).
- The operator doors gain an optional trailing `p_case_id uuid DEFAULT NULL`, recorded in their
  audit row. Signatures stay backward compatible.

### 4.4 RLS

- `projects.cases`, `projects.sla_policies` and `projects.case_requesters`: **no agency policy**.
  The paying workspace's `triage_cases` holders select through a predicate helper; writes happen only
  through doors.
- `projects.tickets` on a `triage` project: a seat-holder sees only tickets on stages they are
  seated on. **To verify against #94's funding-scope visibility before Phase 1a.** A child's title
  must never leak another stage's case.
- `ops.reports`, `ops.contact_requests` and `finance.disputes*` gain **no** new policy. Agencies reach
  them only through `read_case_brief`.

### 4.5 Idempotency, concurrency, audit

- `open_case` and `route_case` take `p_idempotency_key` into `finance.idempotency_keys` (scope
  `triage.open_case` / `triage.route_case`, request hash, stored response). A retry returns the
  first answer.
- `route_case` locks the case row `FOR UPDATE`. `UNIQUE (case_id, route_key)` is the arbiter against
  a double fork.
- Child holds reuse the hold path's state idempotency and `uq_escrows_ticket_base_held` (#189).
- Audit events: `case.opened`, `case.routed` (children and funding outcomes), `case.brief_read`
  (ticket, clearance, fields returned), `case.policy_changed`, `case.closed`, `case.executed`.
- Retention follows the security-log period (PRD-C41).

### 4.6 Service and types

```ts
// packages/backend/services/triage/TriageBackendService.ts — the fat service; routes stay thin.
export interface TriageBackendService {
  queue(actor: Actor, filter: CaseQueueFilter): Promise<ServiceResult<Page<CaseRow>>>;
  openCase(actor: Actor, input: OpenCaseInput): Promise<ServiceResult<CaseRef>>;
  routeCase(actor: Actor, input: RouteCaseInput): Promise<ServiceResult<RouteOutcome[]>>;
  closeCase(actor: Actor, input: CloseCaseInput): Promise<ServiceResult<CaseRef>>;
  readCaseBrief(actor: Actor, ticket: TicketSlug): Promise<ServiceResult<CaseBrief>>;
  setStageTriagePolicy(actor: Actor, input: StageTriagePolicy): Promise<ServiceResult<void>>;
}

// packages/types/triage/route.ts
export const RouteCaseInput = z.object({
  caseSlug: CaseSlug,
  routes: z.array(z.object({
    routeKey: z.string().min(1).max(40),
    stageSlug: StageSlug,
    title: z.string().min(3).max(140),
    brief: z.string().max(8000),
    intensity: WorkloadIntensity,
    forkedFrom: TicketSlug.optional(),
  })).min(1).max(8),
  idempotencyKey: z.string().uuid(),
});

// packages/types/triage/output.ts — one union, mirrored by the stage CHECK.
export const TriageOutput = z.discriminatedUnion("kind", [
  BugReportOutput, ModerationRecommendationOutput, DisputeBriefOutput,
  RedactionProposalOutput, CaseNoteOutput,
]);
```

---

## 5. Security, compliance & counsel flags

### 5.1 The privileged-execution boundary (invariants)

| ID | Invariant | Enforced by |
| :- | :-------- | :---------- |
| **I1** | An agency can call exactly one new door (`read_case_brief`) plus the existing payee doors (claim, submit, contest). | Grants (`00002510`), a probe that lists every door EXECUTE-able by a seat-holder |
| **I2** | **No user is both an operator and an agency seat-holder** on a triage project, directly or through a team. | Triggers on `ops.admin_users` insert and on seat acceptance, refusing either side |
| **I3** | A verdict never executes itself. Operator doors take their own arguments; `p_case_id` is provenance only. | Door signatures; no function reads `stage_submissions.output` for execution |
| **I4** | Agencies never read a raw source. No RLS policy admits them to `ops.*`, `finance.disputes*` or the `evidence` bucket. | Policies, the policy-less bucket, a probe |
| **I5** | Ops-only powers stay ops-only: a ban, suspension, manual payout, escrow override or KYC review door, when built, is `security.is_admin()` and never delegable. | A guardrail line in SYSTEM_ARCHITECTURE (§10) and the pr-checklist |
| **I6** | A Tier-1 member of an enterprise gets **no platform power**. Executing an enterprise's verdict acts only inside its own domain (its own tickets, messages, refunds to its own customers off-platform). | No triage door calls an operator door for an enterprise case |

`ops.admin_users.role` stays unread. **This feature introduces no operator tiers** (open question:
whether tiering operators is wanted, separately).

### 5.2 PII clearance (per stage; applies to the case brief only)

| Level | The agency receives | Never, at any level |
| :---- | :------------------ | :------------------ |
| `redacted` (default) | Tier-1 text and source text run through `comms.fn_pii_scan` / `mask_pii` **and** the safety node's Presidio anonymizer; parties as role labels (Reporter, Subject, Client, Payee); relative dates; no attachments except Tier-1-curated derivatives | Contact details; bank, card, IBAN or crypto identifiers; KYC/KYB documents; AML signals; IPs and device ids; precise location; MFA data; raw `evidence` objects; another case's data |
| `pseudonymous` | As above, plus stable per-case pseudonyms (an HMAC of the user id with a per-case salt) and coarse context (country, account-age band, Standing rung, plan) | (same) |
| `identified` | As above, plus handles and display names of the parties | (same) |

- Raising clearance requires the owner, step-up (#729), a DPA in force (§5.3) and every seated
  member's acceptance of the current agency documents. It is audited (`case.policy_changed`) and
  applies only to tickets **claimed after** the change, the way other terms freeze (#291).
- Child-ticket text on stages below `identified` passes the Tier 1 leakage pre-filter
  (`pii-detect.ts`, PRD-D7) at write and refuses contact details with a 422, nothing stored.
- **Screen sharing** (§2 (o)): the brief panel wraps names and handles in `<Obscure tier="solid">`
  and money in `MoneyView`. That is courtesy, not control.

### 5.3 DPA, NDA and the seat gate

- **Documents.** Two new `org.legal_document_versions` slugs: `agency-dpa` (processing terms) and
  `agency-nda` (confidentiality). Both are **counsel-drafted**; no engineering text stands in for
  them.
- **Gate.** Seating a team on a stage with `output_kind` set requires every member's current
  acceptance (`org.legal_acceptances`, surface `seat`). A version bump suspends `read_case_brief` for
  that member until they re-accept, as `termsDue` does for the platform terms.
- **Counsel brief items:**
  1. Is Projective's relationship with an agency on Projective Ops cases controller → processor, and
     who is the processor when the payee is a team (several individuals, often not a legal entity)?
  2. For Enterprise cases, the enterprise is the controller, Projective a processor, and the agency a
     sub-processor. Does Art. 28(2) prior authorisation and the sub-processor register (EPI §3.4)
     need a per-enterprise agency list?
  3. Restricted transfers: agency members outside the UK or adequacy countries. Proposed default:
     **personal-data clearance above `redacted` is limited to members located in the UK or an
     adequacy country**, using the project's existing location requirement. A transfer instrument
     (IDTA or addendum) is needed otherwise.
  4. The DPA is held until the first business asks (#540). **Phase 2 ingress is that first ask**: no
     enterprise ingress opens without an executed DPA.
  5. The data controller's identity (PRD-M1, #270 (h)) must exist before any agency DPA can name it.

### 5.4 Conflict of interest

`fn_case_conflict` refuses a brief read, and offers Tier 1 a re-route, when any member of the
assignee's team:

- is a party to the source (the reporter or subject of a report, either side of a dispute, or the
  requester), or
- shares a team, business or enterprise with a party.

Phase 3 may add "had an engagement with a party in the last 12 months".

### 5.5 Retention, erasure, legal hold

- Cases follow their source's retention. A case opened from a report or dispute inherits that row's
  window and legal hold (#610, #631).
- `case_requesters` carries its own `retention_until`, and erasure tombstones it.
- Briefs are computed per read, never stored, so an erasure needs nothing from agencies beyond their
  own copies. The agency DPA must require deletion on ticket close.

### 5.6 Hard exclusions (refused by `open_case` / `route_case` for external stages)

| Excluded | Why |
| :------- | :-- |
| Child-safety reports (the #533 child-safety reason) | Statutory reporting duties and evidence handling stay with the platform; staff-only by nature |
| AML signals (`finance.aml_signals`, #529) | Never visible to the subject; disclosure risks tipping-off (counsel ⚖️) |
| KYC/KYB material | Stripe Identity data; no door exposes it, by design |
| Legal and copyright notices while counsel's text is pending (#528) | Statutory deadlines and the designated agent |
| Raw ledger and payment data (`/admin/ledger` reads, card refunds, reconciliation) | Money and PII together; reconciliation stays internal until a pseudonymised extract is specified |
| MFA reset requests (#612) | Account takeover risk |

---

## 6. Enterprise entitlements & ingress

### 6.1 The gate

- **Phase 1:** the platform param `triage_pipelines_pilot` (a jsonb list of `{subject_type,
  subject_id}`) is fail-closed and holds Projective Ops. `projects.fn_triage_allowed(project)`
  answers from it. Nothing else unlocks the feature.
- **Phase 2:** `fn_triage_allowed` = pilot allowlist **or**
  `finance.fn_has_entitlement('enterprise', owner_enterprise_id, 'triage_pipelines')`.
  `finance.fn_assert_enterprise_entitlement` raises `PK402 entitlement:triage_pipelines`. **It is
  always enforced**, not behind `business_plan_gates_enforced`, because no existing customer depends
  on a new feature.
- **Entitlement rows** (finance-model §16.1, proposed):

  | Key | Enterprise | Enterprise (draft) | Every other plan |
  | :-- | :--------- | :----------------- | :--------------- |
  | `triage_pipelines` | Unlimited | 0 | 0 |
  | `triage_inbound_endpoints` | 10 | 0 | 0 |

- **Seats.** Tier-1 members are enterprise members, so they are billed per seat (£6 over 15). Seats
  are billed, never capped (FM:1201–1206). Agencies are payees, not seats.
- **The fees.** The stage commission on every child's release and the client's service fee on every hold,
  as for any ticket (`finance-model.md` §1.1). Work with one agency counts towards the same total, so
  the commission falls to 8% as it adds up. `negotiated_platform_fee` applies
  only by contract (#252), and needs §2 (b)'s `fn_fee_terms` change to reach an enterprise payer.

### 6.2 Ingress

- **Phase 1 (Ops):** cases open from rows that already exist. *Open case* on an `ops.contact_requests`
  row, an `ops.reports` row or a `finance.disputes` row, or by hand. This gives PRD-A7 its
  back-office: the case desk is where contact requests finally get worked.
- **Phase 2 (Enterprise):**
  - **Email:** one inbound address per triage project on a Projective subdomain. The provider is an
    open question; the current mail provider handles outbound events only. A parsed message becomes
    `integrations.inbound_events` (unique provider message id), then `ingest_inbound_case`. The
    requester's address goes into `case_requesters`, never into case text.
  - **Webhook:** `POST /api/triage/inbound/:endpointSlug` with an HMAC-SHA256 signature over the
    timestamp and body, a per-endpoint secret held in Vault, a ±5-minute tolerance, `external_ref`
    idempotency, and the existing client-key rate limiter.
  - **Both:** attachments pass the safety node (`/scan/file`), and text is screened by Tier 1 leakage
    before Tier 1 sees it.
  - **Out of scope until ruled:** replying to requesters from the platform. That means outbound
    processing of an enterprise's customers' data, and it needs the DPA's scope.

---

## 7. UI/UX plan

All of it is `@projective/ui`, token-only BEM, under the merge gates.

| Need | Primitive | Notes |
| :--- | :-------- | :---- |
| Tier-1 case queue | `DataTable` (`status`, `date` relative, `money`, `person` columns; `rowActions`; server `dataMode`) + `TabMenu` counts | The admin desks' layout: hairline rows, no cards (gate 6) |
| Route / fork | `ActionMenu` (row kebab), and a route dialog with one row per child (stage `Select`, title, brief, intensity `SelectButton`) | A fork is "Add another route" in the same dialog: one act, N children |
| Funding the routes | **`CommitReview`**: one row per child with `MoneyView`, the total, the consequence ("Held from Projective Ops' wallet now"), the commit as the tier-1 accent pill | It moves money, so it is tier 1 (DS:1775–1786) |
| SLA countdown | **Missing as a primitive.** Compose `useNowTick` + `MetaLine` (tabular), as `TicketWorkloadLine` does | Proposed shared `SlaLine` in `@projective/ui` → §C.1 roster (gate 5) |
| SLA breach | `Tag` danger "Overdue" | The precedent is the dispute desk's review SLA (a required disclosure, §B.11.3) |
| Case and child status | `Tag` (lifecycle status) / the DataTable `status` column | Priority is middot meta text, not a chip (gate 7) |
| Case facts | `MetaLine` ("P2 · Contact request · opened 14m ago · 3 children") | — |
| Children's money | `MoneyView` + `MoneyNote`, which mask themselves under screen share | — |
| Requester PII in the queue | `<Obscure tier="solid">` in a `custom` column | **Proposed:** a `DataTable` column option `obscure: 'solid' \| 'omit'`, a component change with a §C.1 update |
| Case detail | A dialog over the queue (the operator-area rule: "a case is never a URL") | Phase 2's enterprise module may take `?case=cse-…` (§8) |
| Agency's view | The existing board + `TicketView` (`?tkv=`) + a **Case brief** section that loads `read_case_brief` lazily | No new agency surface. The verdict form is the submission form plus a typed output section |
| Verdict review (Tier 1) | The existing submission review. Execution in Ops is on the existing desk (`/admin/reports`, `/admin/disputes`) with the verdict shown read-only beside the ruling dialog | A non-money ruling uses `Dialog` + `SelectButton` + an in-place confirm, not `CommitReview` |
| Empty queue | `EmptyState` (`sm`) | — |

The conversion lane (gate 10) does not apply: these are dashboard surfaces, not entity-view routes.

**Dev Context Switcher** (root §5; each axis gets `DevOverrides` + `DEV_DEFAULTS`, a `DevOption`
list, a `DevContextPanel` control and `reflect()` set and delete):

- `triagePilot` (auto · allowed · refused)
- `caseState` (auto · new · routed · awaiting_decision · resolved)
- `slaState` (auto · on_track · at_risk · breached · paused)
- `piiClearance` (auto · redacted · pseudonymous · identified)
- `agencyAcceptance` (auto · current · due)
- Phase 2: `enterprisePlanGates` (auto · enforced · free)

Measure the panel's Segment width after adding them (the 286px clip).

---

## 8. Routing

| Surface | Route | Phase | Notes |
| :------ | :---- | :---- | :---- |
| Ops case desk | `/admin/triage` | 1a | The operator area: a 404 for non-operators, a bare `/admin` stays a 404. Controller in `apps/web/features/admin/routes/TriageDeskScreen.tsx`, and the route file re-exports it |
| Ops triage project | `/projects/prj-…/board`, `?tkv=tkt-…` | 1a | Unchanged; the agency's view |
| API | `/api/triage/cases` (GET queue, POST open), `/api/triage/cases/:caseSlug/route`, `/api/triage/cases/:caseSlug/close`, `/api/triage/tickets/:ticketSlug/brief`, `/api/triage/stages/:stageSlug/policy` | 1a | Thin; each maps to one service method. Handler files and URLs survive the Hono move unchanged (#756) |
| Enterprise console | `/enterprises/:enterpriseHandle/:module` | 2 | **Does not exist.** A prerequisite with its own route-table rows. Module key `triage` appended to the registry |
| Case deep link (enterprise) | `?case=cse-…` on the triage module, one owner host | 2 | New query state; ROUTING.md row. The operator desk keeps "never a URL" |
| Inbound webhook | `POST /api/triage/inbound/:endpointSlug` | 2 | `ine-…` slug (opaque, #88) |

**New slug prefixes:** `cse-` (case) and `ine-` (inbound endpoint), each with a shape CHECK.

---

## 9. Phased rollout

| Phase | Scope | Exit criteria |
| :---- | :---- | :------------ |
| **0. Rulings** (no code) | Rule on §2 and §11; counsel brief (§5.3, §5.6, §2 (r)); accountant brief (§2 (d)); decide the first category | Decision #NNN resolved; counsel's agency DPA/NDA drafts commissioned |
| **1a. Ops bridge: Bugs** | Projective Ops business + pilot allowlist; `pipeline_kind` and the continuous exemption; cases from contact requests and by hand; route and fork with fund on route; `bug_report` and `case_note`; SLA policies, sweep and display; `redacted` only; the seat gate with agency documents; `/admin/triage`; the dev axes | Cases routed end to end on staging; zero agency reads outside `read_case_brief` (audit + probe); conservation identity clean; the I1–I4 probes green; PRD-A7 narrows |
| **1b. Ops: T&S and dispute prep** | Cases from `ops.reports` (excluding child safety) and `finance.disputes`; `moderation_recommendation`, `dispute_brief` and `redaction_proposal`; `pseudonymous` clearance; `fn_case_conflict`; the operator doors' `p_case_id` provenance | Agency verdicts cited on executed rulings; no excluded source routable (probe); counsel sign-off on 5.3 items 1 and 3 |
| **2-pre. Enterprise prerequisites** (each its own work order; valuable without triage) | (b) enterprise escrow payer; (c) enterprise envelopes, thresholds and approvals; the enterprise entitlement assertion; the `/enterprises/:h/:module` console | Enterprise-owned projects fund from the enterprise wallet under the one spend gate |
| **2. Enterprise self-serve** | `triage_pipelines` gating; the `triage` module; `case_requesters`; inbound email and webhook; `identified` clearance; the enterprise DPA | The first enterprise live under an executed DPA |
| **3. Scale** | Business-hours SLA clocks; opt-in automatic re-queue on breach; QA sampling of verdicts; Maintenance-cycle retainers for an outsourced Tier 1; SLA and cost-per-case analytics | — |

**Each phase's work order lands under the same-change rule:** PRODUCT_SPEC or finance-model, PM
lifecycles, `database/projects/*` + Zod, DESIGN_SYSTEM §C.1, ROUTING rows, the Dev Context Switcher
axes, and the readiness rows and scoreboard, edited **at landing** (#444).

---

## 10. Proposed canonical-doc changes (drafted, not applied)

These are the edits each phase would make. **None is applied.** The text below is the proposed
substance, to be worded in each doc's register at landing.

**`business/PRODUCT_SPEC.md`**

- **New §Triage Pipelines** (after §Stage Management):
  - Tier 1 is the client side.
  - Cases and child tickets; routing and forking as one act; fund on route as a prepayment.
  - Verdicts: propose → accept → execute, with outcome-neutral pricing.
  - Specialist stages and their triage policy.
  - The continuous pipeline kind.
  - SLA clocks are not deadlines.
  - The hard exclusions.
  - Projective Ops as a buyer, with §2 (r).
- **§Dispute Resolution, Phase 2 (the Auditor):** "The Auditor of record is a Projective operator. An
  external team may prepare an evidence brief for a case; it never rules and never moves money."
- **§Sitemap:** `/admin/triage`; Phase 2 `/enterprises/:handle/triage`.

**`business/finance-model.md`**

- **§3 Fair Exit, a new paragraph:** "A ticket on a stage with an SLA policy has no duration for the
  floor. The SLA's due times are not deadlines, and the floor comes from the submissions (none 0%,
  one 50%, accepted 100%)."
- **§14:** the triage spend actor (the routing Tier-1 member; their envelope counts per child).
  Phase 2: enterprise wallets join envelopes, thresholds and approvals (§2 (c)).
- **§16.1:** the `triage_pipelines` and `triage_inbound_endpoints` rows (§6.1).
- **§6, Phase 2:** an enterprise as an escrow payer (§2 (b)).

**`PRODUCT_MANAGEMENT.md`**

- **§3.15 Case lifecycle** (§3.2 above), as a §3.5 domain lifecycle.
- **§3.16 SLA clock**: derived states, never a build-tracker state (§3.4).
- **§3.6:** the three fund-on-route entry edges (§3.3).
- **§1.1:** "A case is not a tier. It groups tickets of one triage project and never cascades."

**`design-system/DESIGN_SYSTEM.md`**

- **§C.1:** `SlaLine` (new), and the `DataTable` column `obscure` option (changed).
- **§B.14:** case-brief surfaces honour tiers B and D. A reminder that screen share is not a
  permission.
- **The admin desks section:** the triage desk follows the reports and disputes desk pattern.

**`architecture/SYSTEM_ARCHITECTURE.md`**

- **§Security:** invariants I1–I6 as a guardrail; "every privileged door is `security.is_admin()`
  and never delegable".
- **The leakage tiers:** the Presidio anonymizer's first caller (`fn_case_brief_project`). It needs a
  hosted node; it fails **closed** for briefs: no anonymizer, no brief.
- **Env contract:** none new in Phase 1. Phase 2 adds the inbound provider keys as planned manifest
  entries (#759).

**`architecture/ROUTING.md`:** the §8 rows; the `cse-` and `ine-` prefixes; `?case=` (Phase 2).

**`database/projects/*`, `database/finance/*`, `database/integrations/*`, `database/org/*`:** every
§4 table, column, function and policy, in the same change as its migration.

**`readiness/PRODUCTION_READINESS.md`** (at landing only):

- PRD-A7 narrows in 1a.
- New rows: the enterprise escrow payer (pre-existing, §1.5), enterprise spend envelopes, the agency
  DPA/NDA (counsel), and the triage I1–I4 probes.

**`reference/decisions/`:** Decision #NNN (PROPOSED) with §2's flags (a)–(s), claimed at write time.

---

## 11. Open questions for founder sign-off

| #   | Question | Recommendation |
| :-- | :------- | :------------- |
| Q1  | Phase 2 audience: the Enterprise entity (A), a Business Pro add-on (B), or businesses linked under enterprises (C)? | **A** |
| Q2  | May `finance.escrows` gain `payer_enterprise_id` with a widened one-payer CHECK (a protected table)? | **Yes**, as its own work order. Enterprise projects need it regardless |
| Q3  | Projective Ops as an ordinary Business owned by the company, paying the fees to itself? | **Yes**, pending the accountant |
| Q4  | Tier 1 is the buyer's own staff only until Maintenance-cycle retainers exist? | **Yes** |
| Q5  | Case + child tickets instead of `parent_ticket_id`? | **Yes** |
| Q6  | Mid-flight re-routing only by a new child ticket (no route rewrites)? | **Yes** |
| Q7  | SLA due times are never deadlines; SLA stages take the submission-based Fair Exit floor? | **Yes** |
| Q8  | Breach consequences are manual in Phase 1, with no Standing penalty? | **Yes**. Revisit with data |
| Q9  | Per-stage claim-TTL override, shorter only, 15–1440 minutes? | **Yes** |
| Q10 | The 14-day auto-approve stays unchanged on support stages? | **Yes** |
| Q11 | An agency is an evidence preparer, never the Auditor of record (amend SPEC)? | **Yes** |
| Q12 | The §5.6 hard-exclusion list as drafted? | **Yes** |
| Q13 | Outcome-neutral pricing as a rule? | **Yes** |
| Q14 | Clearance above `redacted` only for members in the UK or adequacy countries? | **Yes**, pending counsel |
| Q15 | Entitlement shape: `triage_pipelines` unlimited on Enterprise, `triage_inbound_endpoints` = 10? | **Yes**. Numbers are dials |
| Q16 | Disputes where Projective Ops is a party: ruled by an operator outside Projective Ops, or an independent reviewer? | **The former**, pending counsel |
| Q17 | The first category is Bugs; billing reconciliation and Legal/DMCA stay internal until counsel? | **Yes** |
| Q18 | A minimum price per specialist stage on triage projects, and its value? | **Yes, a floor.** The value is your call |
| Q19 | Should operator tiering (`ops.admin_users.role`) be pursued separately? | Not in this feature. Open a separate gap if wanted |
