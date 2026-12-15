# Product Management — Projective

> **Status:** Living single source of truth for how Projective work is decomposed, tracked, and
> closed out. **Authority:** subordinate to [`business/PRODUCT_SPEC.md`](business/PRODUCT_SPEC.md)
> (business rules) and [`architecture/SYSTEM_ARCHITECTURE.md`](architecture/SYSTEM_ARCHITECTURE.md)
> (technical rules). If a lifecycle rule here ever contradicts those, they win and this file must be
> corrected in the same change. **Scope:** this governs _our delivery of the platform_ (the build
> backlog) using the exact same status vocabulary the _product itself_ uses for tickets, stages, and
> sessions — one language, two altitudes.

[toc]

---

## 0. Why one vocabulary

Projective is unusual: the thing we build (a stage-based work platform) and the way we build it
share a shape. A client's Project decomposes into Stages, which decompose into Tickets or Sessions;
our engineering Epics decompose into Features, Stories, and Tasks. Rather than invent a second,
parallel set of statuses for the build tracker, this document deliberately **reuses the product's
own lifecycle states** (`Ready`, `Claimed`, `In Progress`, `Review/Escrow-Locked`, `Complete`,
`Disputed`, …). This keeps the team fluent in the domain and makes the tracker itself a dogfooding
exercise.

Two delivery modes are tracked with the **same** state machine:

- **Asynchronous delivery** — Deliverable-Based work (Pipelines & One-Offs): tickets with
  checklists, artifacts, and client approval. Maps to engineering Stories/Tasks that produce a
  merged artifact.
- **Synchronous sessions** — Session-Based work (Services): time-bound, attendance-verified events.
  Maps to engineering work that is a live event (design review, pairing session, spec walkthrough)
  where "done" means "it happened and was verified," not "a file was merged."

---

## 1. The Work Hierarchy (Cascading Relationships)

Work cascades through **four fixed tiers**. Each tier has exactly one parent tier and rolls its
status up to it. The tiers map cleanly onto the platform's own domain objects so a contributor never
has to translate between "the tracker" and "the product."

```text
EPIC            (a platform capability area — e.g. "Escrow & Wallets")
└─ FEATURE      (a shippable slice — e.g. "Just-In-Time ticket escrow lock")
   └─ STORY     (one user-visible behavior — e.g. "Freelancer claims a Ready ticket")
      └─ TASK   (one atomic unit of execution — e.g. "Add claim_ttl sweep RPC")
```

### 1.1 Tier definitions

| Tier        | Product-domain analogue                                                                  | Definition                                                                                                                                 | Owns                                                                                                                                        | Sizing signal |
| :---------- | :--------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ | :------------ |
| **Epic**    | A `PRODUCT_SPEC.md` capability section (Escrow, Hiring, Reputation, Marketplace, Comms…) | A durable area of platform capability. Rarely "done"; it accumulates Features over releases.                                               | The acceptance theme, the owning domain(s), the release phase (MVP / Phase 2 / Phase 3 per [`business/features.md`](business/features.md)). | Quarters      |
| **Feature** | A `Project` / `Service` archetype                                                        | A vertically-sliced, independently shippable increment that delivers observable value and can be demoed end-to-end.                        | A definition-of-done, the DB/type/route/UI surfaces it touches, its RLS impact.                                                             | Weeks         |
| **Story**   | A `Stage`                                                                                | One user-visible behavior with a clear actor and outcome ("As a Client, I release escrow on approval"). The unit of estimation and review. | Acceptance criteria (Gherkin-style), the `CREATE`-framework category, a Workload-Intensity estimate.                                        | Days          |
| **Task**    | A `Ticket` (async) **or** a `Session` (sync)                                             | The smallest independently-claimable unit of execution. Has a single assignee, a single artifact or event, and a single approval.          | The actual diff / migration / event, its checklist, its evidence.                                                                           | Hours         |

### 1.2 Cascade rules (non-negotiable)

1. **No orphans.** Every Task has a Story; every Story a Feature; every Feature an Epic. A Task with
   no parent is a tracking bug — resolve it before work starts.
2. **A Task belongs to exactly one Story.** If a Task serves two Stories, it is mis-scoped: split
   it, or promote the shared part to its own Story consumed by both (mirrors the product's
   Multi-Stage ticket rule — a ticket may _require_ several stages but is _owned_ by one).
3. **Status rolls up, never down.** A parent's status is **derived** from its children (see §3.4),
   never set directly. You move a Task; the Story/Feature/Epic recompute.
4. **Estimates roll up additively** using Workload Intensity ($W_i$, §4), the same metric the
   platform uses for freelancer capacity — so our sprint load is measured in the platform's own
   unit.
5. **Definition-of-Done is inherited and tightened.** A Task cannot be `Complete` under looser
   criteria than its Story's DoD; a Story cannot be `Complete` under looser criteria than its
   Feature's DoD.

---

## 2. Delivery Modes

Every Task is one of two modes. The mode determines which **evidence** closes it and which subset of
the state machine (§3) it traverses.

### 2.1 Asynchronous — Deliverable-Based Tasks

Mirrors the product's Deliverable-Based stage format.

- **Evidence of done:** a merged artifact (PR, migration, doc) **or** proof-of-action (screenshot,
  green CI run) attached to the Task.
- **Approval:** a reviewer moves the Task from `Review` → `Complete`, or requests revision (→ back
  to `In Progress`). This is the internal analogue of a Client approving a stage submission.
- **Escrow analogue:** the "lock" is the reviewer's committed time — a Task in `Review` holds a
  reviewer slot the way an escrowed ticket holds capital (see §3.3, the Escrow-Locked substate).

### 2.2 Synchronous — Session-Based Tasks

Mirrors the product's Session-Based service format. Used for design reviews, architecture
advisories, pairing, spec walkthroughs, user-testing sessions.

- **Evidence of done:** verified attendance + a recorded outcome (decisions log, action items),
  analogous to the product's **Digital Handshake** (both required parties present within the first
  15 minutes → `Successful`).
- **Approval:** **Negative consent** — if no objection is logged within an agreed window after the
  session, it auto-completes, exactly like the product's 24-hour session payout rule.
- **No-show handling:** if the owning party never joins, the Session Task returns to `Backlog` (the
  build analogue of a client refund) and is re-scheduled.

| Aspect         | Async (Deliverable)        | Sync (Session)                       |
| :------------- | :------------------------- | :----------------------------------- |
| Unit           | Ticket-Task                | Session-Task                         |
| "Done" means   | Artifact merged & approved | Event occurred & verified            |
| Closing signal | Reviewer approval          | Attendance + negative-consent window |
| Board home     | Kanban / Timeline          | Calendar                             |
| Reopen trigger | Revision requested         | No-show / objection logged           |

---

## 3. The Unified Status State-Machine

Every Task moves through the **same** finite state machine regardless of mode; Session-Tasks simply
interpret `Review/Escrow-Locked` as "verification window" rather than "reviewer hold." Stories,
Features, and Epics do **not** have their own states — they carry a **derived rollup** (§3.4).

### 3.1 States

| #  | State                           | Meaning                                                                                                                                                               | Async reading                                                     | Sync reading                                                 |
| :- | :------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------- | :----------------------------------------------------------- |
| 1  | **Draft**                       | Captured but not yet shaped. Title only is enough to exist (mirrors "a ticket needs only a Title to be created").                                                     | Idea / placeholder; not sellable-equivalent — no description yet. | Session idea; no time/location proposed.                     |
| 2  | **Backlog**                     | Shaped enough to be prioritized, but not yet refined to actionable. Has a description (mirrors the product's "purchasing gate": no description → not claimable).      | Awaiting refinement.                                              | Awaiting scheduling proposal.                                |
| 3  | **Ready / Refined**             | Meets Definition-of-Ready: description, acceptance criteria, $W_i$ estimate, dependencies clear. Visible in the claim pool.                                           | In the sprint backlog, claimable.                                 | Time/location proposed; awaiting the handshake.              |
| 4  | **Claimed**                     | Soft-locked to one owner. Capacity checked against caps (§4). Has a **TTL** — an unstarted claim auto-releases to the pool (mirrors `claim_ttl_minutes`, default 24h). The claimant may give an optional expected delivery date, after the claim: the client sees it, it is fixed once given (until PM-WP6's agreement door) and it leaves with the claim (Decision #597 (B), PM-WP5b). | Assignee committed, not yet started.                              | Attendees approved the slot (handshake complete); scheduled. |
| 5  | **In Progress**                 | Active execution. The commitment step; the analogue of escrow _locking_ at claim.                                                                                     | Coding / writing.                                                 | Session is live (or imminent within its window).             |
| 6  | **Review / Escrow-Locked**      | Work submitted; awaiting verification. Holds a reviewer/verification slot.                                                                                            | In code review / QA.                                              | Post-session verification / negative-consent window running. |
| 7  | **Complete**                    | Verified and accepted. Rolls up. Enters the (short) post-merge watch analogous to the 24h payout window.                                                              | Merged & approved.                                                | Attendance verified & window elapsed with no objection.      |
| 8  | **Disputed**                    | A blocking disagreement (scope, correctness, or — in product terms — a $W_i$/no-show claim). Work suspended; evidence frozen.                                         | Reviewer ↔ author deadlock, or a Workload-Intensity report.       | No-show claim or contested outcome.                          |
| —  | **Blocked** _(orthogonal flag)_ | Not a state — a **flag** any active Task can carry (waiting on a dependency, an external answer, an env). Preserves the underlying state so it resumes cleanly.       |                                                                   |                                                              |
| —  | **Archived** _(terminal)_       | Won't-do / superseded / duplicate. Terminal, non-reopenable; kept for audit (never hard-deleted — see §5.4).                                                          |                                                                   |                                                              |

### 3.2 Legal transitions

```text
Draft ──────────► Backlog ──────────► Ready/Refined ──────────► Claimed
  │                  ▲                     ▲   │                    │
  │                  │                     │   │ (TTL expiry /       │ (start work)
  │                  │                     │   │  un-claim)          ▼
  │                  │                     └───┴──────────────  In Progress
  │                  │                                               │
  ▼                  │                                               ▼
Archived ◄───────────┴───────────────────────────────  Review / Escrow-Locked
  ▲                                                          │    │
  │                                          (approve) ──────┘    │ (revision requested)
  │                                               ▼               ▼
  └──────────────────────  Complete           In Progress ◄───────┘

Disputed  ◄────► (may be raised from In Progress, Review/Escrow-Locked, or Complete)
                 Resolves to exactly one of: In Progress (rework), Complete (upheld), or
                 Backlog (reset & re-pool — the build analogue of a full refund).

Blocked   =  orthogonal flag on any of {Ready, Claimed, In Progress, Review}. Clearing it
             returns the Task to the exact state it held.
```

### 3.3 The `Review / Escrow-Locked` substates

This state is where the product's escrow semantics map most directly, so it is modeled with explicit
substates for auditability:

- **`awaiting-review`** — submitted, no reviewer assigned. (Capital locked, no auditor yet.)
- **`in-review`** — reviewer actively evaluating. (Auditor engaged.)
- **`changes-requested`** — bounced; transitions out to `In Progress`. (Revision requested.)
- **`approved`** — transitions out to `Complete`. (Escrow releases.)
- **`window`** _(sync only)_ — negative-consent countdown; auto-`Complete` on elapse.

### 3.4 Rollup derivation (parent status)

A parent's derived status is the **least-advanced meaningful state** of its children, with dispute
and block taking precedence:

1. If **any** child is `Disputed` → parent shows **Disputed**.
2. Else if **all** children `Archived`/`Complete` (and ≥1 `Complete`) → **Complete**.
3. Else if **any** child `In Progress`/`Review` → **In Progress**.
4. Else if **any** child `Claimed` → **Claimed**.
5. Else if **any** child `Ready` → **Ready/Refined**.
6. Else if **any** child `Backlog` → **Backlog**.
7. Else → **Draft**.
8. The **Blocked** flag rolls up if any non-terminal child is blocked (parent shows a blocked
   badge).

> Rollup is computed, not stored authoritatively at the parent — the same "source of truth lives at
> the leaf" discipline the platform uses for ticket→stage→project state.

**A stage's display status** (PM-S3; audit X19, DL S3). A stage is a parent whose children are its
tickets: the ones on it now, and the ones that passed through it (an escrow of theirs for the stage was
released), which count as **Complete** there. It reads this rollup, with three rules of its own:

- Its stored settlement wins when it is terminal (§3.5): `paid` reads **Complete** and `cancelled`
  reads **Cancelled**, whatever its tickets say.
- **Disputed** means an open dispute on one of the stage's escrows (§3.8).
- **Blocked** is set on an unsettled stage while a child still standing is suspended by a workload
  report (`reported_hidden`) or its hold was refused (`needs_funding`, §3.6).

A ticket in review or suspended counts as **In Progress**, and a stage whose every ticket was cancelled
reads **Draft** (rule 7). The vocabulary is `draft` · `backlog` · `ready` · `claimed` · `in_progress`
· `completed` · `disputed` · `cancelled` (`StageDisplayStatus`, `packages/types/projects/stage-status.ts`),
shown in the board's words: Draft · New · Ready · Claimed · In progress · Completed · Disputed ·
Cancelled. The rule is `deriveStageDisplayStatus`, mirrored in SQL as `projects.fn_stage_display_status`,
with one truth table run through both (`supabase/probes/stage_display_status.sql`; Decision #338,
ruling P5 (e)). The server reads it with `projects.get_stage_display_statuses`, and every surface that
shows a stage's status shows it: the board's stage columns and inspector, the lane, the channel
details, the timeline, the overview's and the feed's progress, the submissions tree and the showcase.
The stored `project_stages.status` is never shown.

### 3.5 Domain lifecycles are NOT build-tracker states (finance, verification, scheduling, comms & assets)

The §3.1 state-machine governs **build Tasks** on the delivery tracker. The 2026-07-23 Wallet &
Finance foundation, the 2026-07-24 Availability & Discovery Calls foundation, the 2026-07-24
Notification Engine, the 2026-08-04 Asset Management foundation, the 2026-08-26 Service Booking
pass, the 2026-09-28 Teams & Businesses console (root `CLAUDE.md` §8 Decision #61), the
2026-09-29 Stripe fiat rails (Decision #125) and the 2026-09-30 money movement on those rails
(Decision #126) add several
**product domain lifecycles** — these are **separate** finite state machines that live at the
schema/business layer, and they are recorded here **only so nobody mints a bespoke build-board
column for them.** Their canonical definitions are the enum + doc listed:

| Domain lifecycle           | States                                                     | Canonical home                                       |
| :------------------------- | :--------------------------------------------------------- | :--------------------------------------------------- |
| **KYC / KYB verification** | `unverified → pending → verified` (`rejected` / `expired`) | `finance.kyc_status` · `finance-model.md` §10        |
| **Verification stamp** (Decision #155) | A DERIVED projection, never a stored transition: a person's `none → id_verified → vault_verified` follows their KYC status and payout readiness (a lapse moves it back down), re-derived by trigger on every KYC/payout write and on every Standing recompute; a business's or enterprise's `corporate_verified` is read live from its KYB | `org.entity_standing.verification_stamp` · `org.fn_verification_stamp` · `packages/types/org/standing.ts` |
| **Trust signals** (Decision #155) | DERIVED, not a lifecycle: earned and lost with the delivery record at each Standing recompute; at most one per dimension | `org.entity_standing.active_adornments` · `org.fn_refresh_active_adornments` |
| **Fund state** (Decision #191) | `locked → pending → available`; `pending → on_hold` (a payment dispute) → `pending` (won: the row's original `available_at` restored) or recovered (lost: the frozen rows pay first, then the payer, then a platform loss) — only inside its clearing window, never once `available` (Decision #337, ruling M3; FBP DB6: `finance.fn_open_chargeback` freezes the rows the disputed payment funded, keyed by `hold_chargeback_id`, for the part of the disputed amount its still-held escrows do not cover; the sweep skips `on_hold`; a frozen row a lost recovery does not empty returns to `pending` at its own date). Earned credits (releases, team shares, fair-exit and seat payouts, product sales) enter `pending` (a `finance.pending_releases` row) and move to `available` only by the hourly sweep once the row's window passes: `pending_release_days` (7) days, or 7 · 7 · 5 · 4 · 3 by the payee's Standing rung (`org.standing_levels.clearing_days`) when the client explicitly approved the work (`finance.fn_clearing_days`, Decision #764); an automatic approval, a sweep, a ruling, a Fair Exit and a product sale always take 7; a lost chargeback can close a pending row early with no credit (`recovered_cents = amount_cents`). Top-ups, refunds, transfers and returned payouts go straight to `available`. Only `available` can be spent or withdrawn | `finance.fund_state` · `finance.pending_releases` · `finance-model.md` §7 |
| **Payment & work-start** (per ticket — Decisions #165–#167) | `Draft → Needs funding → Payment processing → Funded → In progress → In review → Released`; `Failed` (retryable) · `Refunded` (terminal per escrow). No hold, no work | §3.6 · `PRODUCT_SPEC.md` §Escrow, Wallets & Finance #2 · §Purchase Methods |
| **Invoice**                | `draft → issued → paid`; `overdue` / `void`                | `finance.invoices.status` · `finance-model.md` §15   |
| **Statement**              | `draft → issued → final`                                   | `finance.statement_status` · `finance-model.md` §15  |
| **Dispute** (Decision #212) | `open → awaiting_response → under_review → resolved_release` / `resolved_refund` / `resolved_split`; never deleted, terminal once resolved — the full machine is §3.8 | `dispute_status` · `finance.disputes` · `database/finance/Functions.md` § Platform disputes |
| **Request to sell** (MARKETPLACE SC7, Decision #493) | `requested → approved` / `declined` / `withdrawn`; a shared-ownership request is `approved` as it is made; never deleted, terminal once decided — the full machine is §3.11 | `catalogue.sale_requests.status` · `database/catalogue/Tables.md` |
| **Spend approval**         | `pending → approved → consumed` · `pending → rejected` (the TypeScript projection reads it as `declined`) · `pending → expired` · `pending → withdrawn`. **consumed** is the terminal spent state. It is DERIVED from `consumed_at` + `consumed_ref_*`, which `finance.fn_redeem_spend_approval` stamps in the charging transaction, and is shown as "Used" on the Spend module. It is not an enum value: `finance.approval_status` stays pending · approved · rejected · expired · withdrawn. Filed by `finance.request_spend_approval` only when the spend genuinely needs one (over the per-transaction ceiling, over the remaining cap, or at/above the business threshold — the wallet's own, else the platform's, `finance.fn_business_threshold`), with the wallet's currency and **`expires_at = now() + 7 days`** set by the server; decided by a member holding **`approve_spend`** who is not the requester; **withdrawn** only by its requester while `pending` (`finance.withdraw_spend_approval`, Decision #246 — terminal, `decided_at` stamped, no approver, nothing moves; a lapsed one is marked `expired` instead). Business wallets only, one open request per ref; what a request is bound to and how an approved one is spent once are `finance-model.md` §14 (Approval thresholds). A consumed, rejected, expired or withdrawn request is never re-decided, and only an approved, unconsumed, unexpired one is ever spent. `pending → expired` is written by the hourly sweep `finance.fn_expire_spend_approvals` (job `finance-expire-spend-approvals`, FINANCE_AUDIT A16) for every `pending` row past `expires_at`, and in between by any decision, withdrawal, new request for the same ref or auto-fund drain that meets one first; an approved-but-unspent request past `expires_at` can no longer be spent. At a business checkout a waiting or approved request bears on Pay exactly as `PRODUCT_SPEC.md` §Escrow, Wallets & Finance #5 ("A purchase that needs a sign-off…") says; RLS shows a member only their own requests, so filing while another member's waits is refused `PC409` (Decision #243) | `finance.approval_status` · `finance.spend_approvals.consumed_at` · `database/finance/Functions.md` § Workspace money governance · `finance-model.md` §14 |
| **Workspace membership** (team / business seat) | `active → left`. A departure is a status with `left_at`, never a `DELETE`; a former member is **reactivated** by accepting a new invitation, never inserted twice. **Scheduling an erasure is a departure too**: the seats its scope reaches (every seat for the account, team seats for the freelancer profile) are left in the scheduling transaction with a self-leave's effects and no notification, audited `<kind>.member_left` with reason `erasure_scheduled`, and a cancel does not reactivate them (IDENTITY ERA3, Decision #623; ruling I1 (c), #610 (A)). Exactly **one** active owner per entity, who can never leave or be removed — ownership moves only by **transfer** (`org.transfer_workspace_ownership`) to another active member — for a team, one who is a freelancer account and payout-ready (Decisions #196, #228 (A)), since the team's withdrawer and verification follow the owner — after which the former owner holds the Admin preset or, in the same act, leaves. A business's **managers** — admins and holders of `manage_projects`, pending invitations to such a role included — are capped by its plan's `business_managers` (2 free / 15 Pro): inviting, accepting, a role change or grant that would pass it is refused `PK402` while `business_plan_gates_enforced` is on (Decision #230 (b), (e)); a downgrade removes nobody. An invitation is **not** a member state (the former `invited` member status is gone) | `org.team_members` / `org.business_members` `status` (`CHECK IN ('active','left')`) · `packages/types/workspace` `MembershipState` · `database/org/Tables.md` § Workspace membership |
| **Workspace invitation**   | `pending → accepted` / `declined` (the invitee) / `revoked` (the inviting side). Each has its own timestamp (`responded_at` / `revoked_at`), pinned by `ck_org_invitation_lifecycle`. **14-day expiry, DERIVED from `expires_at`, never a stored status** — a lapsed `pending` row stays in the queue and **resend renews** it (a fresh token and `expires_at = now() + 14 days`); an answered row cannot be resent or revoked. At most one pending invitation per entity per person or per address; up to ten are issued per send, each at its own role (Decision #318). An invitation still names one person or one address — somebody holding the entity's invite link ASKS instead (Workspace join request, below; the 2026-09-28 cut of links and requests is reversed by #318). Accepting a TEAM invitation needs the invitee payout-ready, as does creating a team (Decision #196); before then the roster shows a pending invitee's readiness, and the refusal stays at accept (Decision #337, ruling M4 — the roster half **Not built yet**) | `org.org_invitations.status` · `packages/types/workspace` `WorkspaceInvite` · `database/org/Functions.md` §12 |
| **Workspace invite link** | `active → revoked` (**terminal**). At most one `active` link per team or business, naming the role a request asks for (changeable while active); a reset revokes it and mints a replacement in one transaction, so the old URL stops working first. Redeeming files a pending join request and never seats anyone; refused on an archived entity. Nothing is deleted | `org.org_invite_links.status` · `packages/types/workspace/invite-links.ts` (`OrgInviteLinkState`) · `PRODUCT_SPEC.md` §Teams · Decision #318 |
| **Workspace join request** | `pending → accepted` (an `invite_members` holder approved it — seated at the request's role or another they may grant, through every guard an accepted invitation runs) / `declined` (the inviting side) / `withdrawn` (the asker). All three are **terminal**; only `pending` moves. At most one pending request per entity per person. Holds no seat and counts toward no cap until accepted | `org.org_join_requests.status` · `packages/types/workspace/invite-links.ts` (`WorkspaceJoinRequest`) · `PRODUCT_SPEC.md` §Teams · Decision #318 |
| **Workspace entity** (team / business) | `draft → active → archived`; **restore leaves `archived` for `active` if the entity was ever published, else for `draft`** (Decision #250 (c); a business's by #236 (d)) — the server decides it (`org.fn_workspace_restore_target`, read from the `{kind}.status_changed` audit trail; an entity with no trail restores to `draft`), a client asks to `restore` and a request naming the other target is refused `restore_target`, so a published entity never returns to `draft` and a never-published one cannot skip publishing. Created `draft` (Draft-First) and `invite_only` — a team and a business alike, so publishing alone opens neither page nor listing. A business's visibility has no surface yet: its Settings is a placeholder (Decision #244 (d), #261 (c)). Publishing needs `manage_settings` and a complete profile — the score's profile parts, refused `publish_incomplete` while `org.fn_publish_blocker` names one; Publish opens that part's editor, else asks to confirm (Decision #720) — archive/restore needs `archive_entity`, and a published entity never returns to `draft`. **An archived entity's files library is read-only**: its rows stay readable, but the database refuses every client write into or out of it, from uploads and new folders to renames, moves, re-shares and deletes (`files.fn_library_archived` in both files guards, Decision #314, closing #306 (h)); a restore lifts it. Where Publish is offered: `PRODUCT_SPEC.md` §Clients & Businesses (Draft-First Creation) for a business, §Freelancers & Teams (Settings and the lifecycle) for a team (Decision #248). **Archive is refused while an escrow is held** owed to the team — also a held escrow on a stage it is assigned to (not declined / cancelled / released) that is not bound yet or is bound to one of its members (TEAMS_AUDIT S3) — **or while the team holds a live stage assignment** on an active / on-hold project, **or while money is in its wallets, still clearing into them, or leaving them** (IW-M5); a team's five are `org.fn_team_archive_blockers` (`escrow_held` · `live_assignments` · `wallet_balance` · `pending_funds` · `pending_payouts`), listed in the console detail (`archiveBlockers`) to an `archive_entity` holder, so Settings shows them in place of the Archive control before any confirm and the header band withholds Archive… (Teams C6, Decision #261). **A business is refused archive on every blocker `org.fn_business_archive_blockers` lists** — `escrow_held` · `live_projects` (active / on-hold) · `pending_approvals` · `unpaid_invoices` (issued / overdue) · `on_account_owed` · `wallet_balance` (> 0 in any currency) · `pending_payouts` — refused `55000` with the first one's code, and the console detail lists them all (`archiveBlockers`) to an `archive_entity` holder before the confirm (BB5). **Only an `active` business transacts** — a draft or archived business is refused `55000 business_not_active` on creating a project, buying, every spend through `finance.fn_assert_business_spend`, filing a spend request (Decision #299 (5)), hiring, paying an invoice and changing its invoicing terms (`org.fn_assert_business_active`, BB5). **An `archived` business takes no money in** — a card top-up, a transfer into its wallet, a recurring deposit (set up or charged) and the simulator are refused `55000 business_not_active` (`org.fn_assert_business_not_archived`), and a card captured after it was archived is held for reconciliation, never credited; a **draft** still takes money in, so its setup can ask for it before Publish (Decision #248 (k)). **An `archived` team takes no money in either** — the same doors refuse `55000 team_not_active` (`org.fn_assert_team_not_archived`, IW-M5). **An archived entity's vault is read-only**: every member holds `view` alone on its wallets, re-projected by `org.set_workspace_status` on the archive, and a restore gives the rights back (`org.fn_vault_capabilities_for`, IW-M5). **Only an `active` team applies** — a draft or archived team, or one under two active members, is refused on every apply door (`projects.fn_assert_team_can_apply`, `team_not_active` / `team_too_small`; Decision #228 (E)). **A team's or business's `/@handle` follows its state** — `draft` · `archived` · `invite_only` → missing to outsiders (`org.fn_profile_visible`); `unlisted` opens by link and is never listed (Decision #244 (a)). The page, its member note and the team's Settings link: `PRODUCT_SPEC.md` §Clients & Businesses (Visibility) and §Freelancers & Teams (The public page) (BP1, #244; Teams P1 / C6, #257, #261). Nothing is hard-deleted | `org.teams.status` / `org.business_profiles.status` · `org.set_workspace_status` · `packages/types/workspace` `WorkspaceStatus` |
| **Scheduled removal** (a freelancer profile given up, or the whole account — Decision #156) | `scheduled → cancelled` (the person cancels inside the window, or becomes a freelancer again) **or** `scheduled → completed` (the erasure sweep, once `scheduled_for` passes and nothing blocks it — a request whose blockers came back stays `scheduled`, its deferral recorded). Scheduling requires the typed confirmation and refuses while money is held in escrow, work is live, a wallet holds enough to withdraw (and, for the account, while the person owns live projects or workspaces). A balance below the withdrawal minimum does not stop it: once the closure is scheduled that wallet may withdraw its whole balance whatever its size (`finance.fn_wallet_closing`), and the erasure waits until it is empty (Decision #764). A switch to client (`freelancer_profile`) waits the `erasure_freelancer_profile_days` dial (**90 days**); an `account` deletion, and an **explicit erasure of the freelancer data** (`freelancer_profile` with `metadata.explicit`, `p_explicit`), wait `erasure_account_days` (**30**, never longer). Both are `security.platform_params` dials keyed by the person's confirmed country; a missing or invalid one gives 30 days and the request records `window_fallback` (Decision #336, ruling I1 (b); `finance-model.md` §17; IDENTITY ERA2, Decision #620). **Scheduling an `account` erasure leaves every team, business and enterprise seat at once** — the person's split share redistributes by each team's rule (ruling I1 (c)); a `freelancer_profile` give-up leaves team seats only, and is refused `owns_teams` while the person owns a team (Decision #610 (A)). Built: `org.fn_leave_all_seats`, in the scheduling transaction; a cancel does not restore a seat (IDENTITY ERA3, Decision #623). Terminal states are kept — the row is the record that the erasure ran. `completed` means the erasure reached every personal row (Decision #616): what is the person's own and kept for no obligation is deleted or blanked (each lawful delete named in `database/org/Functions.md` § Account lifecycle; GoTrue's credentials ⚠️ flagged against §5.4, Decision #156(a)), search forgets them (embeddings nulled, query logs and affinity deleted; ruling I1 (d)), and what a retention class holds stays, linked only to the tombstone (ruling I1 (a); ⚖️ pending counsel). The erased files' bytes go in the same sweep, a file Storage does not confirm gone being retried on the next run; it never reopens the request. An `account` erasure first captures the **legal hold**, a service-role-only Vault secret of the minimal identity set the retained money and verification rows need (none for a person without them), destroyed by `security-legal-hold-purge` once every period it serves has passed; each completed request writes a PII-free tombstone (`security.erasure_log`) that the sweep copies off the database, and after a restore `security.replay_erasures` re-applies the erasures the restore undid and moves a request it brought back `scheduled → completed` again (IDENTITY ERA4, Decision #631; ⚖️ pending counsel) | `org.deletion_requests` · `org.schedule_freelancer_removal` · `org.schedule_account_deletion` · `org.cancel_deletion_request` · `org.fn_purge_due_deletions` · `packages/types/org/account-lifecycle.ts` · `database/org/Functions.md` § Account lifecycle |
| **Data export request** (a person's copy of their own data — Decision #450) | `pending → building → ready → expired`, or `pending`/`building → failed`. The job claims a `pending` request (`building`, one attempt counted); a build that throws returns it to `pending`, and the third failed attempt — or an archive over the bucket's 50 MiB — makes it `failed`. `ready` lasts **7 days**, then the job removes the archive and marks it `expired`; an account erasure fails an open request (`account_erased`) and brings a ready one's expiry forward to now. Filing one needs a sign-in in the last 10 minutes and is refused while one is `pending`/`building`, within 24 hours of a request that did not fail, or while an account erasure is scheduled. `failed` and `expired` are terminal; a new request is a new row. Nothing is deleted — an expired row outlives its archive | `org.data_export_requests` · `org.request_data_export` · `security.claim_data_exports` / `complete_data_export` / `release_data_export` / `expire_data_export` · `packages/types/org/data-export.ts` · `database/org/Functions.md` § Data export |
| **Terms acceptance** (a person's acceptance of the Terms and the Acceptable Use Policy — Decision #446) | Derived, never stored: `current` → `due` once a version marked material takes effect and the person has accepted only older versions, or none → `current` when they accept it on `/join?complete=terms`. A non-material version leaves them `current` (the continued-use clause). Every sign-up starts `current`: the final step's consent box is required and its record is written with the profile. The evidence is append-only — rows are added (surface `join` · `join_oauth` · `join_enterprise` · `reaccept`), never updated or deleted, and kept for the life of the account plus 6 years. A `due` person is held off the app by the dashboard guard; no door refuses on it | `org.legal_acceptances` · `org.legal_document_versions.material` · `org.fn_needs_reacceptance` · `public.accept_current_terms` · `@projective/types/legal` · `database/org/Functions.md` § Legal acceptance |
| **Commit-document acceptance** (a maker's acceptance of the IP Transfer Deed, a payer's of the Escrow Terms — Decision #534) | Derived, never stored, per document: `unaccepted` → `accepted` when a claim that holds escrow (deed) or a funding (Escrow Terms) commits carrying the version in effect; any new version, material or not, makes it `unaccepted` again. While `unaccepted`, every client claim and funding door refuses 409 `legal_acceptance_required` once its own gates pass, and the dialog's retry records the acceptance inside the commit. A 13–17 account and checkout are never asked. The evidence is the same append-only table (surface `claim` · `fund`), kept as long | `org.legal_acceptances` · `org.fn_require_legal_acceptance` · `org.fn_legal_commit_surface` · `CommitAcceptanceDialog` · `database/org/Functions.md` § Legal acceptance |
| **Handle change window** (a person's `@handle` — Decision #156) | Derived, never stored: `open` (2 changes left) → `correcting` (1 left, for 3 days after a change) → `locked` (0 left, for 90 days after the window's second change) → `open`. A window whose 3 days pass with one change closes back to `open`. A released handle is **held** for its previous owner for 90 days | `org.handle_changes` · `org.fn_handle_change_policy` · `org.change_username` · `HANDLE_POLICY` |
| **Account age bracket** (a person's date of birth — Decision #190) | Derived, never stored: `restricted` (13–17 — explore and build a profile, no buying or selling) → `full` on the 18th birthday, with nothing to run. Under 13 is never provisioned | `users_public.dob` · `org.fn_check_dob` (`PM422`) · `org.fn_is_minor` · `org.fn_assert_adult` (`PM403`) · `MIN_AGE` / `ADULT_AGE` |
| **Personal project** (any account's choice; always a minor's — Decisions #192, #208) | A permanent ATTRIBUTE, not a lifecycle: `is_personal` is chosen at creation (and forced when the owner is under 18) and never cleared. Never published, it stays `draft` and is labelled "Personal". It moves through the ordinary §3 states (its tickets need no escrow to enter work), but has no Needs funding / Payment processing (§3.6) and no paid revision rounds (§3.7) — there is no money to hold | `projects.projects.is_personal` · `projects.trg_projects_personal_guard` · `fn_ticket_escrow_sync` |
| **Email address** (a person's secondary address — Decision #151) | `unverified → verified`, only by redeeming a single-use, 24-hour, hash-stored token mailed to the address (`org.confirm_user_email` for the signed-in owner), **never by a client write**; a verified address may become **primary** (`org.set_primary_email` — exactly one per person, the old one cleared in the same act). The sign-in address is verified by GoTrue (`public.handle_email_confirmed`). Tokens are `issued → consumed`, or expired by TTL or by a reissue — derived from `expires_at`, never a stored status. Removal (`org.remove_user_email`) is a hard `DELETE` of a secondary address — never the primary or the sign-in one ⚠️ flagged against §5.4 (Decision #151(b)). Max 5 addresses | `org.user_emails.verified_at` / `is_primary` · `org.email_verification_tokens` · `packages/types/org/user-emails.ts` · `database/org/Functions.md` § Email addresses |
| **Chargeback**             | `opened → under_review → won` / `lost` / `refunded`. Opened by the signed `charge.dispute.created` webhook, which also moves the escrows the disputed card payment funded from `held` to `disputed`. `opened → under_review` when `charge.dispute.updated` reports Stripe's review (`finance.record_dispute_updated`); never back, never on a resolved case; `charge.dispute.funds_withdrawn` / `funds_reinstated` are recorded on the case (`funds_withdrawn_at` / `funds_reinstated_at`) and move no money. Closed by `charge.dispute.closed` (`finance.record_dispute_closed`, Decision #126): **won** returns those escrows to `held` — one whose ticket was funded again meanwhile stays `disputed`, noted on the case (`resolution_note`) and sent to ops for a human; **lost** refunds each still-frozen escrow to the payer's wallet, then debits the disputed amount from it (`chargeback`) as far as the balance covers — the uncovered rest is `unrecovered_cents`, the platform's loss. **Any delivery order** (FINANCE_AUDIT H4): the first event of a dispute records the case — an open one with the freeze, a closed one already resolved — so a late `.created` never freezes a resolved case. **Ruling M3** (Decision #337, FBP DB6): an open dispute also freezes the payee's still-pending rows the payment funded (Fund state `on_hold`); **lost** recovers from those rows first (after the refunded escrows), then the payer, and only the rest is the platform's loss; **won** returns the rows to `pending` with their original `available_at`. `refunded` still has no writer | `finance.chargeback_status` · `finance-model.md` §15 · `database/finance/Functions.md` § Money movement |
| **Inbound card payment**   | `requires_payment → processing → succeeded` **or** `→ settled_unapplied` (Decision #200 — the money arrived and is credited, but the escrow lock or checkout order it was for was refused after the credit; `unapplied_reason` says why and the payer is told the funds are in their wallet; terminal, like `succeeded`, and both always carry their ledger row); `failed` (**not** final — the payer may retry and a later success still settles it) · `canceled` (terminal). Only the signed Stripe webhook moves it past `requires_payment`; a payment Stripe refused to create is closed `canceled` by the payer's own request. A payment whose PaymentIntent still waits on its payer (`requires_payment_method` / `requires_confirmation` / `requires_action`) 24 hours after Stripe created it is abandoned: the card-payment recovery sweep cancels the intent at Stripe (re-read first, keyed on the intent), and the `payment_intent.canceled` webhook closes the payment `canceled` — the webhook stays its one writer (FINANCE_AUDIT CO15). A success whose amount / currency does not match the payment moves it nowhere: it keeps its unsettled status (`requires_payment` for a browser payment, `processing` for a scheduled deposit, or `failed` after a declined attempt), the webhook is acknowledged into reconciliation (one ops row, `finance.v_ops_unledgered_payments` → `settlement_mismatch`) and a human settles or closes it — there is no bespoke status for it. A success for a business wallet whose business is now archived does the same (`business_archived`; an archived business takes no money in — Decision #248 (k)). An **escrow-lock** payment carries a second, subordinate state — `lock_status`: `pending → locked` / `failed` (`not_applicable` for a top-up) — because the money can arrive while the lock is refused (the stage moved on, the payer lost the right to spend): a failed lock keeps the money in the paying wallet and records why. A **checkout top-up** (Decision #153) carries a subordinate ORDER outcome instead: on `succeeded` the order is placed as the payer (`order_id`), or refused with the money kept in the wallet (`order_error`) — never a second order, because the browser and the webhook place it under one key. A settled payment refunded at Stripe (`charge.refunded`, `finance.record_charge_refunded`) keeps its status: `refunded_cents` follows Stripe's cumulative total and each new part is debited from the wallet (`refund`), the uncovered rest is `refund_unrecovered_cents` — a running amount, not a state. Neither is a build-board column | `finance.inbound_payment_status` + `finance.inbound_payments.lock_status` · `packages/types/finance/payments.ts` · `database/finance/Tables.md` §10 |
| **Card refund** (FBP MR3, Decision #464) | `requested → succeeded` / `failed` / `canceled`; `succeeded → failed` / `canceled` (the bank returned it); `failed` and `canceled` are terminal. An operator's refund is born `requested` by `finance.begin_card_refund` (who, why, how much, before Stripe is asked) and bound once to its `re_…` (`record_card_refund_attempt`, which also closes it `failed` when Stripe refuses the request outright); a refund made at Stripe is born from its `refund.*` event (`origin = 'stripe'`). Every later status is Stripe's, from `refund.created` / `.updated` / `.failed` (`finance.record_refund_event`), forward only (`trg_card_refunds_guard`). The money is not on this state: `charge.refunded` takes it back from the wallet and attributes it to the refund (`applied_minor`), and a refund that fails or is canceled gives exactly that back once (`card_refund_reversal`, `reversed_at`). Never deleted, never rewritten. |
| **Stripe reconciliation** (FBP MR5, Decision #460) | A **run** is recorded once, `clean` (both identities hold in every balance currency and nothing was itemised), `items` (they hold, with lines to read) or `gaps` (an identity does not hold), by `finance.record_stripe_reconciliation`, and never changes; a window starts where the mode's last one ended and is taken once (a retry replays it). An **item** is born open (`stripe_only` · `ledger_only` · `amount_mismatch` · `unclassified`) and is resolved once, with a note, who and when, by `finance.resolve_stripe_reconciliation_item`, which moves no money. Nothing is deleted or rewritten (`trg_stripe_reconciliation_*_guard`). | `finance.stripe_reconciliation_runs.status` · `finance.stripe_reconciliation_items.resolved_at` |
| **FX conversion quote** (Decision #435) | Derived from two columns, never a status: `open` (unused, inside `expires_at`) → `consumed` (executed once, by the purchase it names, in the same transaction as its conversion) **or** `expired` (past `expires_at`: a payment naming it is refused `quote_expired`, and the page re-quotes). A succeeded card payment bound to the quote is still honoured after expiry when it settles, and so is a checkout retried from the wallet on it while the wallet still holds that money (Decision #436; such a quote never starts a second card payment). Nothing but `consumed_at`, once, may change (`trg_fx_quotes_guard`, PL403). Its conversion is append-only (`trg_fx_conversions_append_only`): `purchase`, and `unwind` for each refunded share. Paying in one's own currency is off until `fx_checkout_enabled`. | `finance.fx_quotes` · `finance.fx_conversions` · `packages/types/finance/ledger.ts` · `database/finance/Tables.md` |
| **Checkout order** (DB7, DB19) | Written once, at payment — an order is the immutable record of what was bought, never a draft; afterwards only its lines' refunds move its status. `confirmed` — paid from the wallet now (`finance.place_wallet_order`; a card checkout's order is placed only once its top-up settles, so there is no pending-card order). `invoiced` — paid on account (`finance.place_on_account_order`): "On account", nothing charged now (`charged_minor` 0), `total_minor` billed on the monthly invoice. The order is refused, never written short, when the re-priced net is not the total the buyer saw (`price_changed`), when its promo code reached `max_redemptions` under a concurrent order (`promo_exhausted`; the code and its redemption are recorded on the order), when this account has already used the code as often as it allows (`promo_already_used`: `max_redemptions_per_account`, one by default, counted from the account's orders in every status, so a refund gives no redemption back; the basket's preview refuses it first), or when the buyer owns the listing (theirs, or an active team's of theirs); a second card checkout for the same lines is refused while the first payment is live (`payment_in_progress`) and resumes it. **Each LINE** (Decision #337, ruling M8; Decision #469; FBP DB19): `confirmed → refunded \| cancelled`, written only by an escrow refund (`finance.fn_record_order_line_refund`, from `fn_refund_escrow_to_payer`). Partial refunds accumulate in `refunded_minor` (a Fair Exit split) and leave the line `confirmed`; refunded in full, it is `cancelled` when no delivery had begun (no sitting held or joined, its ticket never at `in_progress` or later, the paid revision not resolved) and `refunded` when it had. **The order rolls up** (`finance.fn_roll_up_order_status`): `cancelled` when every line is cancelled, `refunded` when every line is refunded or cancelled and at least one is refunded; otherwise it keeps `confirmed` or `invoiced`. A refund of an escrow no line paid for (a stage funded from the Finance tab) touches no order. A digital product line is cancelled by its buyer while its sale clears (`finance.cancel_order_line`, FBP DB21: `cancelled` before a delivery, `refunded` after one, through the line-keyed `finance.fn_record_line_refund`), and a session forfeit given back refunds its seat line (`finance.refund_session_forfeit`); a buyer's upheld product report refunds its line the same way (`finance.fn_refund_product_line`, FBP DB21), and a card refund is MR3's. **`processing` and `awaiting_payment` are retired**: they stay in the enum with no writer, retired in its comment, never dropped (ruling Q0.2 (e)). Not a build-board column | `finance.order_status` · `finance.orders` · `finance.order_lines` (`status`, `refunded_minor`, `refunded_at`) · `packages/types/finance/order.ts` (`OrderLineStatus`) · `database/finance/Tables.md` §9 |
| **Promo code** (CK2) | `live` → `archived`, terminal: a code is never edited and never deleted. A seller issues it over their own product listings (`finance.save_promo_code`, Decision #485 / #536) and archives it (`archive_promo_code` stamps `deactivated_at`); a platform code is an operator's, archived the same way. While live it applies only inside its own window (`starts_at`, `expires_at`, both optional) and under its caps (`max_redemptions`; `max_redemptions_per_account`, once per account by default). `redemption_count` moves only at checkout, and a refund gives no use back. An archived code stays listed with its archive instant and redemptions. | `finance.promo_codes` (`00000017`); `PRODUCT_SPEC.md` §Digital Marketplace 6; `finance-model.md` §15 |
| **Connect payout account** | `pending_verification → verified`; `restricted` (Stripe needs more) ⇄ `verified`; `disabled` (terminal). Written only from what Stripe reports about the `stripe_transfers` capability (`payoutAccountStatusFor`), never by a client — at the return URL, on `account.updated`, or on a v2 thin event re-read from Stripe. A business's verified account is ALSO its Level-3 KYB (`org.business_profiles.kyb_status`) | `finance.payout_accounts.status` · `packages/types/finance/payments.ts` |
| **Payout (withdrawal)**    | `pending → paid`; `failed` (Stripe refused — the money is credited back, `payout_reversal`); `cancelled` has no writer. The wallet is DEBITED when the payout begins, so money in flight cannot be spent twice. `paid` means the Stripe Transfer to the owner's Connect account exists; Stripe pays the bank on its own schedule. A transient failure leaves it `pending` for `transfer.created` to settle, or for the stale sweep (Decision #202), which after `payout_stale_minutes` moves it to `paid` (transfer found or re-sent under its key) or `failed` (refused, or none made after 23 h). `paid → reversed` when the platform reverses the whole transfer (`transfer.reversed`, money credited back); a partial reversal stays `paid`. Beside the status, `bank_status` (`paid` / `failed` / `canceled`) records the connected account's own bank payout; a bank failure or cancellation is final for that bank payout, and a later one that re-pays it moves it to `paid`. Neither moves the ledger: the money waits in the connected account's Stripe balance (Decision #337, ruling M9). **Minimum:** £50 or its equivalent per currency, no fee (`finance-model.md` §13, Decision #764); a closing person's wallet may go below it with its whole balance | `finance.payout_status` · `finance.begin_payout` / `complete_payout` / `fail_payout` / `record_transfer_reversed` / `record_bank_payout` / `fn_claim_stale_payouts` · Decisions #126, #202 |
| **Recurring deposit rule** | `active` ⇄ paused (`active = false`) → archived (`archived_at`, set once by `update_deposit_rule(p_archive => true)`, the wallet's Remove: final, never charged again; rules are never deleted). Each due period is charged ONCE, off-session, as an inbound payment keyed `deposit:<rule>:<period>`; missed periods are skipped, never charged in a burst. Three consecutive failed runs, or a card / author / authority that is gone, pause the rule. A RUN whose charge never reached a PaymentIntent (processor unreachable, answer lost) stays `requires_payment` and unbound and is re-sent as the same payment under the same Stripe idempotency key by later sweeps, so the period is neither skipped nor charged twice; after 23 h unbound it is closed `failed` (an ops row asks a human to check Stripe), and a run whose rule was stopped first is closed `canceled`. Neither counts as a failed run; only a declined card / required authentication does | `finance.deposit_rules` · `finance.claim_due_deposit_rules` · Decision #126 |
| **Payout schedule** | `active` ⇄ paused (`active = false`). Saving (`finance.save_payout_schedule`, a withdrawal's authority) makes the saver its author and starts it clean and active; `manual` is the off switch, and a schedule is never deleted. Each due run — weekly at the Monday slot, monthly at the 1st, threshold whenever Available reaches it — pays the whole of Available as a withdrawal BY the author (`begin_payout`, attempt key `payout_schedule:<schedule>:<run_at>`), or is skipped below the minimum; a missed slot is skipped, never paid in a burst. A refused run (author gone or without `withdraw`, not payout-ready, no KYB, Stripe refused the transfer) moves nothing and counts; three in a row pause it and tell the author (`payout.schedule_paused`), and only a save resumes it. No retry loop | `finance.payout_schedules` · `finance.fn_claim_due_payout_schedules` · Decision #337, ruling M6 |
| **Wallet pot** (Decision #337, ruling M6) | `active → archived` (`archived_at`, set once by `save_wallet_pot(p_archive => true)` and only at a zero balance: final, an archived pot takes no money and is never changed again; pots are never deleted). A pot is an earmark inside its wallet, not a balance: its own `balance_cents` moves only by a `finance.pot_movements` row (`allocation` of matured income, `move_in` / `move_out` by the owner or a `distribute` holder, `recovery` when a chargeback or refund takes earmarked money, newest pot first) | `finance.wallet_pots` · `finance.pot_movements` · `finance-model.md` §13 |
| **Discovery call**         | `proposed → confirmed → completed`; `declined` / `expired` / `cancelled` / `no_show`. **Expiry** (Decision #343, ruling C3; Q0.3): the `scheduling-expire-discovery-calls` job (`scheduling.fn_expire_discovery_calls`, every 15 min) moves `proposed → expired` once a request has gone unanswered for `discovery_call_proposal_ttl_hours` (72 h) or its proposed start has come, and tells both parties; an expired call no longer holds free/busy. **Doors** (ruling C3; `/api/scheduling/calls`): the counterparty of the last proposal confirms (Decision #383); the host declines; either side proposes a new time outside the lockout, which returns a confirmed call to `proposed`; either cancels a confirmed call and a requester may withdraw a proposed one, with lateness derived; a no-show is claimed from start + 15 min, refused where attendance contradicts it; the same job completes a courtesy call past its end time. **Paid calls** (ruling C1, Option C; SCH-WP6): born only through checkout, which holds the fee on the host's hidden _Consultations_ engagement before the call row is written, so a paid call is `proposed` with the money held, or born `confirmed` under auto-confirm (`ck_call_paid_has_sitting`: never one with nothing held). `declined`, `expired`, and a requester's withdrawal while `proposed`, refund in full (`finance-model.md` §4). An agreed one follows its sitting (`projects.trg_call_follows_sitting`): `completed` when it ends, `no_show` naming the absent side when the room's record or a decided no-show claim says so, `cancelled` under the session's cancel terms; a new agreed time moves the sitting. Its no-show is the session's: the requester's report opens `projects.claim_session_no_show`, and the host's is refused (`paid_no_show_is_a_claim`). `request_discovery_call` still refuses `paid_unavailable`. Paid calls are offered only while the host is payout-ready (`scheduling.get_paid_call_quote`), and switching them on needs it | `scheduling.call_status` · `PRODUCT_SPEC.md` §Discovery & Courtesy Calls |
| **Event reschedule (per round)** | `none → collecting → awaiting_counterparty` \| `voting`; then `resolved` (a time carried) / `lapsed` (asked, no majority) / `withdrawn` (pulled). All three endings are terminal **for that round**; proposing again opens round `n + 1`. A **session sitting's** calendar entry takes a round only as a 1-1 `counterparty`; a **group** sitting takes none until ruling D2 — now made (Decision #343, ruling C2 (b), below) — is built (`trg_sitting_round_guard`, since 2026-10-30) | `RescheduleStatus` · `packages/types/scheduling/coordination.ts` · `PRODUCT_SPEC.md` §The Proactive Calendar |
| **Personal calendar entry** (a host's own `/calendar` entry — Decision #328 (a)) | `live → archived`, terminal; no restore. Created at any time, a start in the past included — the composer warns rather than refuses (Decision #403); edited by its host past or not; **removed** by its host past or not, which sets `status = 'cancelled'` (the time leaves free/busy and the booking gate) and `archived_at` (it leaves every calendar read). Never deleted. An entry with people seated on it cannot be removed through a client role (`trg_guard_rostered_event`, `409`), so removing one first withdraws its invitations, which tells each person (Decision #390) | `scheduling.events.archived_at` · `packages/backend/services/scheduling/live-entries.ts` · `/api/scheduling/events` |
| **Routine** (a person's named group of recurring entries — Decision #389) | `active → archived` (`is_active`), terminal in the product; never deleted. Archiving leaves its entries on the calendar exactly as they are and ungrouped, and an archived routine takes nobody new. No check-off, completion or streak: it has no other state. | `RoutineSchema` · `packages/types/scheduling/routines.ts` |
| **Calendar alert** (one person's reminder on one entry — Decision #388) | `unqueued → scheduled → sent`; `cancelled` (the entry moved, was cancelled, or the person dropped the alert or stopped holding it). At most 5 per entry, at most a week ahead, one per lead; an alert set to In-app & Email (`both`) is queued as one row per channel (Decision #711) | `comms.notification_queue`, `scheduling.fn_enqueue_due_reminders`, cap in `REMINDERS_MAX` · `fn_reminder_rows` |
| **Event invitation (per seat, Decision #390)** | `pending` until answered (the row below); withdrawn by the host (`archived_at`), which ends the seat for every reader; inviting the person again restores the row as `pending`. Only a host's own upcoming entry with a length takes guests: not a series, a connected entry or a moment. Nobody joins or leaves while a round is open, because its mode and electorate are counted from the roster. At most 50 seats, the host's included (`EVENT_ROSTER_MAX`). **Not built yet**: a guest with no account, because nothing can reach them | `scheduling.event_attendees` · `scheduling.invite_to_event` / `withdraw_invitation` · `packages/types/scheduling/invitations.ts` |
| **Event guest (per seat, Decision #391)** | An address rather than an account: `pending ⇄ accepted` / `tentative` / `rejected`, answered through the link mailed to it, until the entry ends. A new time returns it to `pending` and asks again. Withdrawn like any seat, and its links die with it. **Claimed:** the seat takes an account (`user_id` set, `email` cleared, links dead) by that person's own act with the address verified on it, and is an ordinary seat from then on. **Forgotten:** `email` is blanked 30 days after the entry ends, and the seat stays, nameless, with its answer. A guest holds no vote: a round neither waits for nor counts them, and an entry with only guests moves without one. A status change still needs a withdrawal, so nobody is left untold. |
| **Guest email (per message, Decision #391)** | `queued → sent`, or after five refusals `failed`, which the host sees as "Email not delivered". Written in the transaction of the move it announces and sent straight after it, with what could not go swept every minute. A new time past its address's daily limit is held a day, and further moves add nothing, so it says the latest time when it goes. Dropped if the address opts out, or if it had not started to leave when the seat ended. Hard-deleted once moot, because a queue row is no record of anything: what is spent is counted in `guest_mail_quota`, which a deletion does not touch. |
| **Event RSVP (per attendee)** | `pending ⇄ accepted` / `tentative` / `rejected`, freely revisable until the event starts. A declined invitation leaves the reader's grid and list; its link still opens it, so the answer can change | `RsvpResponse` · `packages/types/scheduling/coordination.ts` |
| **Session seat** (a cohort membership — a group seat, or a 1-1 booking as a one-seat cohort, Decision #211) | `active → completed` (paid out) / `cancelled` (refunded or forfeited; a seat claimed through a seat link holds no money and is handed back to its sharer, `returned`, Decision #522 (e) — `cancelled_at` set); never deleted. A group seat holds ONE escrow and settles after the cohort's last sitting; a 1-1 seat holds one escrow PER SITTING and ends only when nothing is left held — `completed` if any sitting paid the provider, else `cancelled` (`projects.fn_settle_membership_state`) | `projects.cohort_memberships.status` · `00001155` · `PRODUCT_SPEC.md` §Session-Based C |
| **Group cohort** (one run of a group-session listing — Decisions #171, #498) | Opened by the seller (`projects.open_cohort`: the listing's manager, one taking bookings per listing at a time) as `enrolling`, with its sittings, its seats, an optional minimum and an enrolment close at or before its first sitting (before it with a minimum). `enrolling → active` at the close, by its instant: every door refuses a seat from then on, and the waitlist job's sweep (`fn_close_cohort_enrolment`) writes the status, puts an invite it held back to `waiting` in its place, and tells the seller when it closed below its minimum. `enrolling` / `active → cancelled` only by the seller before the first sitting starts (`projects.cancel_cohort`): every seat `cancelled` and refunded in full, every sitting `cancelled_by_freelancer`, invites and the refunded buyers' converted places back to `waiting` at their original `queued_at` (the one way a `converted` place reopens), `cancelled_at` and `cancel_reason` (`under_filled` when the close passed below the minimum, else `provider`) set. `enrolling` / `active → completed` once its run is over (`projects.fn_complete_cohorts`, the last step of the session sweep `auto-release-session-escrow`; MK-58, Decision #752): at least one sitting held and ended, none still `scheduled`. A sitting in progress or moved later is still `scheduled`, so the cohort waits for it; a cancelled sitting counts for neither side; a held escrow or an open dispute settles its seat, not the run (the seat stays `active` until its money moves). Idempotent; a completed cohort never reopens. A 1-1 booking's one-seat cohort is born `active` and ends `cancelled` with its seat (`cancel_cohort_membership`). Never deleted | `projects.cohort_status` · `projects.cohorts` · `00001155` §4d · `packages/types/projects/sessions.ts` `CohortStatusSchema` · `PRODUCT_SPEC.md` §The Entity View ("A seller opens each cohort") |
| **Seat link** (a buyer's shared seats on a group session — Decision #522) | `open → revoked` (the buyer turns it off, their own seat leaves `active`, or whoever reads an address it was mailed to reports it reached the wrong person, `projects.act_on_seat_link_mail`, Decision #752 (G)). One open link per membership. A claim moves one seat from the buyer's membership to a new one-seat membership sponsored by it (`sponsor_membership_id`), first come first served under a row lock, while the buyer holds 2+ seats and the cohort's first sitting has not started. A sponsored seat follows its sponsor's status (`cancelled` / `completed`); one cancelled on its own returns its seat to the sponsor. No bespoke status: memberships keep `active` · `cancelled` · `completed`; nothing is deleted. The buyer may also send the link to an address (MK-61, Decision #752; ⚖️ under invitation mail's switch, `project_invite_mail_enabled`, on by #753): one `projects.cohort_seat_mail` row per address, ten a link, none for an address sent the cohort's link in the last 14 days. An `email` row waits → `sent_at` (mailed) or `failed_at` (refused a fifth time, or dropped because the link can no longer take a claim or the address may no longer get invitation mail, `comms.fn_invite_mail_blocked`), its address cleared either way; an `in_app` row is born `sent_at` (the holder told) or `failed_at` (told nothing). Definer-written only | `projects.cohort_seat_invites` · `projects.cohort_seat_mail` · `projects.tg_cohort_sponsored_seats` · `packages/types/projects/sessions.ts` `SeatInviteState` · `PRODUCT_SPEC.md` §The Entity View ("A buyer can book seats for other people") |
| **Cohort waitlist place** (a buyer queued on a group-session listing — Decisions #424, #455) | `waiting → invited` (the `cohort-waitlist-invites` job, every minute: one invite per seat nobody holds on the listing's enrolling cohort, first in, first out by `queued_at`; the invite is a one-seat hold for `waitlist_invite_hold_hours` (48) that blocks everyone else) `→ converted` (the seat is bought — `fn_confirm_seat`; a `waiting` place converts too when its buyer buys directly) or `→ expired` (the hold lapsed unused: the hold is released, the buyer is told, the next person is invited). `expired → waiting` only by the buyer joining again, which re-queues them at the back (a fresh `queued_at`). `converted` is terminal, but for one case: a refunded buyer of a cohort its seller cancelled goes back to `waiting` at their original `queued_at` (Decision #498). An `invited` place goes back to `waiting`, in its place, when its cohort closes or is cancelled under it. Until the job reaches a freed seat it is fenced from anyone outside the queue (`fn_cohort_seats_owed`). Definer-written only; a buyer may leave (`DELETE`) a place that holds no seat ⚠️ a hard delete against §5.4, inherited from #424 | `projects.waitlist_status` · `projects.waitlists` · `projects.fn_waitlist_dispatch` · `packages/types/projects/sessions.ts` `WaitlistStatusSchema` · `PRODUCT_SPEC.md` §The Entity View ("A waitlist is served in order") |
| **Session escrow** (per sitting on a 1-1 — Decision #211) | `held → released` (`session_payout_hours` (24) after ITS sitting ended, no open dispute — negative consent; that wait is the sitting's **review window**, and the release then spends the 7 days of Fund state `pending` — two steps, named apart, Decision #343, ruling C2 (c), and the product names them so; a sitting with no presence data stays `held`, ruling C5 (a): its attendee is asked once, a yes is evidence the sweep releases on, a no is a claim, and `session_review_hold_days` (7) of silence opens an operator case, Decision #383, ruling R6; a link the host adds themselves reports nothing, so its sitting always takes this path, ruling R7, and so does a room the host lets people into when the host was in it and an attendee who pressed join in time was not, Decision #392) / `refunded` (provider no-show of any age; the provider cancelling a sitting not yet started; the client cancelling more than `session_cancel_notice_hours` before it, or inside it within `session_late_booking_grace_minutes` of a hold made inside it, or after a host-proposed move decided inside it that they did not back — Decision #343, ruling C2 (b), `projects.fn_cancel_terms`). The client cancelling inside the notice otherwise **forfeits** it (`released`). A sitting that has started is never cancelled — it settles on its window or its dispute | `finance.escrows` (`session_event_id`) · `finance.auto_release_session_escrow` · `projects.cancel_cohort_membership` |
| **Set-session scheduling handshake** (the sittings of a block the buyer left to book later — Decisions #211, #411; a sitting given a time at booking is confirmed and opens none) | One **Event reschedule** round per provisional sitting (the row above), opened by the system at payment as round 0 `counterparty` / `collecting` with `resolves_at` = payment + `set_session_schedule_hours` (72), never later than `session_cancel_notice_hours` before the provisional start. Ends `resolved` (a time agreed — the sitting moves with it) / `lapsed` (deadline passed — `projects.fn_lapse_session_handshakes`; the pencilled-in weekly time stands) / `withdrawn` (the booking was cancelled). Either ending confirms the sitting's calendar entry; one reminder fires 24h before the earliest deadline | `scheduling.event_reschedules` · `projects.fn_book_session_slot` · job `session-scheduling-handshakes` |
| **Integration connection** | `active ⇄ degraded` (three failed refreshes, channel renewals or calendar reads; a good refresh or read heals it); `active → expired`, written only by the `integrations-refresh-tokens` job on `invalid_grant` (`integrations.fn_record_refresh_failure`), which tells the owner to reconnect; `revoked` by the owner or by the provider's `app_deauthorized` (`integrations.fn_revoke_connection`). A fresh consent reopens an `expired` or `revoked` row. `error` has no writer | `integrations.connection_status` · `SYSTEM_ARCHITECTURE.md` §Conferencing 2.1 · providers spec §7.6 |
| **Subscription**           | `trialing → active`; `active ⇄ past_due` / `paused`; `cancelled` / `expired` (terminal). **What keeps the plan** (Decision #252, ruling S6): `trialing`, `active`, and `past_due` for `subscription_grace_days` (7); `paused` falls back to the free plan. The grace counts from `current_period_end`, and `trialing` / `active` keep the plan until it. A downgrade takes effect at the end of the paid period (ruling S5). One rule in SQL and TS: `finance.fn_active_plan` and its twin `HELD_PLAN_STATES` + `holdsPlan` (SBP S1). **Who moves it** (SBP S4): Stripe only, through `finance.apply_subscription_event` — `customer.subscription.*` sets the state Stripe reports (`unpaid` reads `past_due`, `incomplete` records nothing yet, `incomplete_expired` reads `expired`, `canceled` reads `cancelled`), a cycle's `invoice.paid` records `renewed`, `invoice.payment_failed` records `payment_failed`; a cancellation from the portal keeps `active` with `cancel_at_period_end` until the period ends | `finance.subscription_state` · `finance-model.md` §1.3, §16 |
| **Standing rung**          | `L1 New → L2 Established → L3 Trusted → L4 Expert → L5 Elite` (bidirectional — a rung can be lost) | `org.standing_levels` · `finance-model.md` §16.3 |
| **Allowance period**       | Rolls weekly; `granted → consumed`, buffer drips back on a timer   | `finance.allowance_periods` · `finance-model.md` §16.2 |
| **Notification delivery**  | `pending → queued → sent → delivered`; `failed` / `suppressed` (policy said no) / `skipped` (nothing to send to). **Writers** (Decision #344 (a)): `comms.fn_notify` writes `pending` (and `delivered` for in-app, `skipped` `no_target` for push with no device); `fn_escalate_unread` adds a `pending` email. `comms.fn_claim_deliveries`, the dispatcher's claim, writes `queued` (attempts + 1), `skipped` (`no_target`, or `expired` past 24 hours unsent) and `suppressed` (`suppressed_destination`). `comms.fn_record_delivery_result` writes `sent`, `delivered` and `failed`, forward only. A `failed` row is claimed again after `2^attempts` minutes up to 5 attempts, and a `queued` one after a 15-minute lease; past that `failed` is final. The email provider's signed webhook (`comms.fn_record_delivery_event`, COMMS NT3) writes `delivered`, and `failed` on a provider refusal; a hard bounce writes a final `failed` (`hard_bounce`, never retried, even after `delivered`) | `comms.delivery_status` · `database/comms/Functions.md` §The dispatch webhook |
| **Notification digest** (PROJECTS NO2) | `pending → sent`; `skipped` / `failed`, all final. **Writers:** `comms.fn_build_digests` writes `pending`, or `skipped` for an empty window. `comms.fn_claim_digests` leases a `pending` one for 15 minutes (`claimed_until`, `attempts + 1`; it stays `pending`), or closes it `skipped` with a `skipped_reason`: `expired` past 24 hours, `no_target`, `suppressed_destination`, `snoozed`, or `no_items` once what the person has since archived, turned off or muted drops out. It closes `failed` (`lease_lapsed`) a fifth lease that lapsed. `comms.fn_record_digest_result` writes `sent`, or keeps a failure `pending` for `2^attempts` minutes, the fifth `failed`. Nothing moves back | `comms.notification_digests` (`status`, `skipped_reason`) · `database/comms/Functions.md` §Scheduled jobs |
| **Email suppression (per address, COMMS NT3)** | One active row per (channel, address). `active (marketing only)` from an unsubscribe or a complaint · `active (every category)` from a hard bounce, which also widens a marketing-only row · `lifted` (`lifted_at`, `lifted_reason = 'reverified'`) only when the owner confirms a hard-bounced address again, or (`lifted_reason = 'resubscribed'`) an unsubscribe on the person's primary verified address when they turn Marketing email back on in Settings → Notifications (Decision #627; a complaint stays). A marketing-only row is never lifted by re-verifying, and nothing is deleted. Decision #339, ruling N3 (b) | `comms.channel_suppressions` · `comms.fn_record_delivery_event` · `comms.fn_unsubscribe_marketing` · `comms.tg_lift_marketing_unsubscribe` · `org.confirm_user_email` · `database/comms/Functions.md` §Email |
| **Newsletter subscription (per address, CD1)** | `captured` (unconfirmed, `confirmed_at` NULL) → `subscribed` (the confirm link, within 7 days of its mail) → `unsubscribed` (`unsubscribed_reason`: `link` · `one_click` · `provider` · `complaint`). A public re-subscribe or a new topic on a confirmed address is only `pending` (`resubscribe_topics`) until its owner confirms it; an opt-out ends only through a confirmed request. The mail provider may move an address to `unsubscribed` or take one topic off it, never the other way (Decisions #480, #502). Nothing is deleted | `community.newsletter_subscriptions` · `subscribe_newsletter` · `confirm_newsletter` · `unsubscribe_newsletter` · `record_newsletter_provider_event` · `database/community/Functions.md` §Newsletter |
| **Scheduled notification** | `scheduled → processing → sent`; `cancelled` (the reason went away) / `failed` (3 attempts) | `comms.queue_status` · `database/comms/Tables.md` |
| **Project (any engagement — a brief, a bought service, a One-Off or Task)** (Decisions #456, #467) | `draft → active` (publish — which the project service refuses `422` `contract_missing` while a custom contract has no PDF attached, Decision #671 — or the first held escrow on a bought Pipeline) · `active ⇄ on_hold` · `active` / `on_hold → completed` (every ticket terminal, nothing held or reserved, and every live stage paid or cancelled; written only by `projects.fn_complete_project`, EX1, Decision #546, owner ruling 1): **on its own**, inside the door that settles the last money (`projects.approve_stage` on the last unsettled stage; and PM-GH1's auto-approve, which settles a stage once nobody's work is left on it and so completes a ghosted engagement, Decision #599 (a)), or **by the client's Complete** (`projects.complete_project`, offered only while `projects.can_complete_project` is true), which first closes the open tickets nobody funded as `cancelled` and each open stage as `paid` (work on it was paid) or `cancelled`, refused `PF409` while anything is held or reserved and `PD409` under a live dispute; completing opens the engagement's reviews and tells the other side (`project.completed`) · `completed → active` only by the client's **Reopen** (`projects.reopen_project`, history-logged), which is how a finished engagement is extended (owner ruling 2) · `draft` / `active` / `on_hold → cancelled` · `draft` / `active` / `on_hold → archived`. **Neither `cancelled` nor `archived` is reachable while any escrow on the project is `held` or `reserved`** (`set_project_status` refuses `PF409`, HINT `cancel`): money settles first, through **Cancel** (`projects.cancel_project` → `projects.fn_settle_project_escrow`, Decision #467, owner ruling A) — every unclaimed ticket's escrow and every later-stage reservation back to the client whole, each stage holding claimed work (a ticket with an assignee, in progress or in review) ended under Fair Exit at the higher of the tier the client picks and each ticket's floor, its escrow held in a contest window (Decision #594 ruling 2), the open tickets and stages closed `cancelled`, then `cancelled`. An open dispute on held money refuses the cancel (`PD409`) until its ruling settles that money; a session's sitting escrow refuses it (`PF409` `sittings`) until each sitting settles. So `cancelled` and `archived` always mean settled, or held only inside a 48-hour Fair Exit contest window that settles on its own (Decision #594 ruling 2; PM-WP4a: `set_project_status`, `fn_project_held_tickets` and `fn_project_cancel_blocked` count money a live window owns as settled). `cancelled` and `archived` are terminal, and `completed` is terminal for money: none of the three takes new escrow (`trg_escrows_ended_project_guard`), so a completed engagement is extended by reopening it first; `set_project_status` moves none of them, and `cancelled` keeps every seat and record. Only review authority (the client side) moves a project's status. | `project_status` · `projects.set_project_status` · `projects.cancel_project` · `projects.complete_project` · `projects.reopen_project` · `database/projects/Functions.md` § Lifecycle, § Cancelling an engagement, § Completing and reopening an engagement |
| **Linked project** (Decision #678) | **No lifecycle of its own, and no rollup.** A standalone project born linked to a pipeline (and optionally one of its tickets) runs the **Project** machine above, as its own row, from `draft`. Its pipeline's status never moves it, nor it the pipeline's: archiving or cancelling the pipeline, or archiving the ticket, leaves it as it is. Its escrow, stage opening and completion are its own, and never wait on, release with or settle with the pipeline's. The link is written once, by `projects.create_project`, and changes only when a source row is hard-deleted: a deleted ticket clears the ticket pointer, and a cleared pipeline pointer clears both (`ON DELETE SET NULL`, `trg_projects_provenance`). Neither change moves any status. The ticket's history records `spawned_project`, by id and type, never by title. Files cross only by the client's hand and move no status either (Decision #679): ticked files carried in at creation, and an `accepted` submission's files copied back onto the ticket (`deliverables_copied` on the ticket's history), which neither the submission's acceptance nor the stage's approval triggers, and which releases nothing | `projects.projects.source_project_id` / `source_ticket_id` · `projects.fn_assert_link_source` · `projects.copy_deliverables_to_source` · `PRODUCT_SPEC.md` §Project Creation 3 |
| **Service draft (instantiated pipeline)** | `draft → active` at its first held escrow (`trg_escrows_activate_funded_service`, Decision #456: a bought service has no Publish, and its seller never sets its status) \| `archived` (removed by the buyer, or swept after `service_draft_idle_days` idle with nothing funded). **Cancelling a bought service** (Decision #456): `draft` / `active` / `on_hold → cancelled` is the client's, and while anything is held or reserved it happens only through Cancel (`projects.cancel_service`, a thin wrapper of the every-kind `projects.cancel_project`, Decision #467), which settles first: every unclaimed ticket's escrow and every later-stage reservation back to the client whole, each stage holding claimed work (a ticket with an assignee, in progress or in review) ended under Fair Exit at the higher of the tier the client picks for it and each ticket's floor, its escrow held in a 48-hour contest window (Decision #594 ruling 2), the open tickets and stages closed `cancelled`. `cancelled` is terminal, keeps every seat and record, and takes no new escrow; a `completed` service takes none either until its client reopens it (extension, Decision #546). `archived` is terminal and is SOFT — never a delete, and deliberately distinct from `cancelled`, which records a decision about live work where this records that nothing ever happened. **A One-Off or Task bought at checkout is never a draft anyone sees** (Decision #457): the order's transaction creates it `draft`, holds milestone 1 (or prepays every milestone) and moves it `draft → active` through `set_project_status`, so it is `active` and funded when the order exists, and a refused payment leaves no project. Nothing sweeps it: it is funded | `project_status` · `projects.fn_archive_stale_service_drafts` · `marketplace.fn_buy_scoped_service` · `database/projects/Tables.md` |
| **Catalogue listing** (Decisions #217, #221, #494) | `draft` · `published` · `paused` · `archived` — the seller moves between them through one door, and only through it: a direct write to `status` or `published_at`, or an INSERT that is not a `draft`, is refused `42501`; archive is a status and the removal for anything with history. **Hard delete** (`catalogue.delete_listing`) only for a listing with **no buyer history** (no inquiry, quote, discovery call, instantiated project, waitlist place, basket or order line, review or paid placement) — the owner's #163 carve-out from §5.4 applied to listings; refused `PE409` otherwise. `paused` means the seller intends to return. **Publishing** passes the gate: a title, a price, an image in showcase slot 1, for a Pipeline at least one stage and for a product a library file to deliver (MK-60) (`PG422`, `DETAIL` lists what is missing); a **published** listing keeps its cover and a published Pipeline its last stage (`PG422`; pause it first, #494 (d)); a **first** publish tells the seller's followers (#494 (C)); a seller under 18 is refused `PM403` (Decision #190); a product or session listing whose seller is not payout-ready — for a team, any shareholder — is refused `PK403` `payout_not_ready`, a resume from `paused` included (`catalogue.trg_listings_publish_payout_gate`, Decision #337, ruling M4), while a Pipeline, one-off or direct-deliverable service binds no seller and is not. The batch door applies the same move per listing and reports each outcome. **Takedown hold** (MARKETPLACE SC8, Decision #496 (B)): an operator's takedown on a copyright claim pauses the listing and holds it; while it stands `published` is refused `PT423` (and a CHECK refuses it for every writer), the listing cannot be copied or deleted, and draft, paused and archived stay the seller's. Only an operator lifts it (a lift with notes, or dismissing the claim); the listing stays paused for its seller. No new status. The delivery model changes only while `draft`; a live listing is archived and recreated instead. **Caps:** 6 showcase slots (slot 1 an image), 10 tags, 12 stages. A duplicate always starts as a `draft`, and is the copier's. **Who** (Decision #500 (A)): a personal listing's owner; a team's, any active `publish_listings` holder, whoever created it, each refusal (`42501`) saying who may; a hard delete is the creator's while still a holder, or an admin's or owner's | `catalogue.listing_status` · `catalogue.set_listing_status` / `set_listings_status` / `save_listing` / `duplicate_listing` · `packages/types/catalogue/catalogue.ts` (`publishReadiness`) · `database/catalogue/Functions.md` |
| **Editorial article** (Decision #271) | `draft → published → archived`. Shown to readers only while `published` AND its `published_at` has passed (a published article dated ahead is scheduled, not live); `archived` is a retraction — the row stays (nothing is hard-deleted, and the generated seed never prunes) and its address answers 404. A rename is a NEW row under a new slug that lists the old one in `former_slugs`, with the old row archived — never a slug change (`editorial.fn_guard_slug_immutable`) — and the old address answers 308 to the new one. Authored in the content source, never by a client | `editorial.articles.status` · `database/editorial/Tables.md` § Articles |
| **Catalogue client lane** (Decision #217) | `inquiries` · `active` · `action_required` · `closed` — **derived, never stored and never moved by hand**. Each engagement's lane is read from its source's own recorded status (`laneOf`: any action reason → `action_required`; a closed source status → `closed`; an inquiry or quote with no order → `inquiries`; otherwise `active`), and a buyer sits in the most urgent lane among their engagements. The board is read-only (no drag) and the RPC returns source statuses verbatim, so no bespoke status exists to drift from the order, booking, quote or inquiry it describes | `catalogue.get_client_pipeline` · `packages/types/catalogue/clients.ts` (`laneOf` / `clientLaneOf`) · `database/catalogue/Functions.md` |
| **Availability preset** (Decision #217) | `live → archived` (`archived_at`, terminal and SOFT: never a delete). Archiving unbinds every listing that booked against it (they fall back to the schedule's default), and a default preset hands the default to the most recently edited live library preset, so it cannot be archived while it is the only one. Archived presets stop compiling occurrences; history keeps the row | `scheduling.availability_presets.archived_at` · `scheduling.archive_availability_preset` · `database/scheduling/Functions.md` |
| **Portfolio piece** (a freelancer's "Selected work" tile — Decision #439) | `live → archived` (`archived_at`, set once by `org.archive_portfolio_piece`: terminal and SOFT, never a delete; the piece leaves the profile and its cover rendition is retired, while the library original stays). A live piece is public or private (`is_public`, a visibility, not a state): a private one shows only on its owner's page, marked as theirs. Created and edited only through `org.save_portfolio_piece` (a new piece needs a cover), at most 60 live per freelancer | `org.portfolios` · `database/org/Tables.md` · `database/org/Functions.md` |
| **Changelog release** (Decision #278) | DERIVED visibility, never a stored status and never moved by hand: `scheduled` (its `released_on` day, UTC, has not come) → `public` on that day; `withdrawn` (a boolean the content source sets) hides it for good — a retraction, never a delete. The SELECT policy and the content source's `visible` predicate state the same rule; the version is permanent (`23514` on change) | `editorial.changelog_releases` · `database/editorial/Tables.md` § Changelog |
| **Custom quote request** (Decision #458) | `sent` (waits on the host) → `answered` (the host sent an offer; `answered_at`) → `accepted` (the buyer took an offer). `declined` by the host from `sent` or `answered`, with an optional reason; `withdrawn` by the buyer from `sent`, `answered` or an unpaid `accepted`. The last three stamp `closed_at` and are terminal. One open (`sent` / `answered`) request per buyer per listing. A seller's own quote (`origin = 'host'`, `issue_quote`, Decision #522) enters at `answered`. Every move is a door in 00001177; there is no client write. Each move appends one `marketplace.quote_events` row (`requested` · `issued` · `offer_sent` · `offer_revised` · `offer_withdrawn` · `request_declined` · `offer_accepted` · `offer_declined` · `request_withdrawn` · `paid`) carrying the offer's terms and SHA-256 hash: the evidence is append-only for every role, an offer's terms are frozen once written, and a move is never deleted (Decision #522). Top-of-funnel: it creates no project, stage, ticket or escrow, and never enters the §3.1 delivery machine; a paid accepted offer runs as a One-Off project linked to the offer (`finance.order_lines.quote_offer_id`) | `packages/types/services/quotes.ts` · `marketplace.quote_events` · `PRODUCT_SPEC.md` §The Entity View (custom quote) |
| **Quote offer** (Decision #458) | Stored `pending` → `accepted` (the buyer, before `expires_at`) / `declined` (the buyer, before `expires_at`) / `withdrawn` (the host; or superseded by the host's next offer, `superseded_by`; or swept by a declined request). `expired` is derived, never stored: `pending` past `expires_at`, accepted and declined by nobody; and `accepted` but not yet paid for past `expires_at` (Decision #491: the seller's expiry bounds payment too), which checkout refuses and `accept_quote_offer` no longer re-adds to a basket, so the buyer's only move is to withdraw the request and ask again. At most one `pending` and one `accepted` per request. A buyer withdrawing the request declines a `pending` offer and removes an accepted one's basket line. `decided_at` stamps the move out of `pending` | `packages/types/services/quotes.ts` · `PRODUCT_SPEC.md` §The Entity View (custom quote) |
| **Promoted placement** (a seller's labelled "Promoted" slot — Decision #454) | DERIVED from its window, never a stored status: `live` (`starts_at <= now() < ends_at`, no `cancelled_at`) → `ended` (its 7-day `ends_at` passed) or `stopped` (`cancelled_at`, set by the seller's stop; the row is never deleted, its window is the record). **Caps**, per seller subject — the team for a team listing, else the person — across every listing and surface (Decision #764): one `live` on the plan's slot (`allocation = 'plan'`) and one on the slot Standing earns (`'earned'`). Earned placements are 0 · 0 · 1 · 2 · 3 per calendar quarter (UTC) by rung, spent when they start, stopped early or not; the plan's slot is used first | `marketplace.promoted_placements` · `marketplace.promote_listing` / `stop_listing_promotion` · `database/marketplace/Functions.md` |
| **Contact request** (a `/contact` submission — Decision #276) | The unified machine's own states, stored as is (no bespoke status): `Backlog` (arrived) → `In Progress` (an operator took it) → `Complete` (answered); `Archived` (spam, a duplicate, nothing to do) from `Backlog`, `In Progress` or `Complete`, and terminal. Never deleted, and nothing about a request but its status changes once it exists — enforced for every role by `ops.fn_guard_contact_request`; operators move it through `ops.set_contact_request_status`. Its attachments are part of the record once it is sent; a file taken back before sending (Remove) or left on a form that was never sent (swept after six hours) never was part of one — its `files.items` row is soft-deleted, not archived or hard-deleted, and only its bytes are removed, so nobody (operators included) can read a file its sender withdrew. Like a quote request it creates no project, stage, ticket or escrow and never appears on a delivery board | `ops.contact_requests.status` · `CONTACT_STATUS_TRANSITIONS` (`@projective/types/contact`) · `database/ops/Tables.md` |
| **Report** (a person's report, a detector finding or a copyright notice — T&S R1; Decisions #148, #340 T4, #496, #533) | `pending → dismissed` (no violation) / `actioned` (violation verified), once and terminal; leaving `pending` needs the reviewer's notes. Filed `pending` by `ops.file_report` (a person; one pending report per reporter and subject, 20 a day), `ops.file_automated_finding` (a detector; it penalises nobody until actioned) or a rights-holder's notice (`ops.file_copyright_notice`, MARKETPLACE SC8, #496; service role, behind the public form, shut until counsel). A pending copyright claim may take its listing down and takes the seller's one counter-notice (recorded on the report, never rewritten); dismissing it lifts the hold. Resolved only through the reviewer's door at `/admin/reports` (`ops.resolve_report`, T&S R3, #632), which sets the notes, the reviewer and the time together; an `actioned` report writes R4's penalty and tells its author (mandatory, never who reported), and a person who reported is told it was reviewed. The snapshot, the notice and who/what was reported never change; nothing deletes a report but the erasure chain | `ops.reports.status` · `database/ops/Tables.md` |
| **Penalty** (Standing, discovery rank, money or access — Decisions #148, #340 T4, #597, #625) | `active → expired` (its `expires_at` passed: every sum already ignores a lapsed penalty, and the daily `penalty-expiry` job, `security.fn_expire_penalties`, writes the status; T&S R5, #629) / `reversed` (an operator through `security.fn_reverse_penalty`, with a note, audited in `security.audit_logs`); both terminal. Issued only by definers: the workload report, the courtesy no-show and an actioned report (`security.fn_issue_content_penalty`, one per report, T&S R4). Never deleted | `security.penalties.status` · `PenaltyStatus` (`@projective/types/security`) · `database/security/Tables.md` |
| **Due-date change** (a claimed ticket's date, agreed by both sides — Decision #338, ruling P5 (c); Decision #596 (b), (c); PM-WP6) | `proposed → agreed` (the other side accepts: the stage's `required_stages[].due_at`, or a whole-dated ticket's `due_date`, takes the proposed date, and a held deadline bonus is re-judged against it) / `declined` (the other side declines; nothing moves) / `lapsed` (the ticket leaves To do, Claimed, In progress and In review, or changes hands, before an answer). One proposal per ticket at a time, held on the ticket itself (`due_date_proposed*`); made by the assignee or the client side that manages the project, never by one person on both sides, and answered only by the other side. `agreed` and `declined` write a `ticket_history` row and tell the proposer; nothing is stored once it ends | `projects.tickets.due_date_proposed*` · `projects.propose_ticket_due_date` / `answer_ticket_due_date` · `packages/types/projects/board.ts` `DueDateProposalSchema` |
| **Workload report** (a freelancer's contest of one ticket's $W_i$ — Decisions #290, #519, #552) | `open → adjusted` (any of the client's reviewers raises the ticket's $W_i$ through `answer_workload_report`; trigger `fn_adjust_workload_report`) / `expired_penalized` (the 48-hour window lapses unanswered; the expiry sweep penalises both sides, Decision #597 (A)) / `acknowledged` / `dismissed_bad_faith` (a moderator's bad-faith verdict, `fn_flag_bad_faith_report`: the reporter's Explore ranking reduction). **`acknowledged` means closed with the $W_i$ unchanged and nobody penalised**, reached two ways: the ticket was settled while the report was open (`trg_close_settled_workload_report` at once, PM-WP5a; the sweep for a report left open before it, #519), which is terminal; or the client answered **keep** (#552 (a)), which resumes the work at the original $W_i$ and refers the report to a moderator as an `ops.reports` row on the `workload_report` subject. Only that referral moves a kept report `acknowledged → dismissed_bad_faith`. `adjusted`, `expired_penalized` and `dismissed_bad_faith` are terminal; a bad-faith verdict can be appealed once, within 7 days, to a different operator, and a successful appeal reverses its penalty (#552 (B), (C)). One report is open per ticket (`uq_workload_reports_open`). **Not built yet:** the keep door, its referral, the moderator door (the flag is service-role only today) and the appeal (PROJECTS EX4) | `projects.workload_report_status` · `database/projects/Tables.md` |
| **Asset**                  | `pending_upload → scanning → uploaded → archived → deleted`; `error` / `quarantined` (terminal-until-resolved off `scanning`). Its owner cannot move a file to `deleted` while an open quote request, hire invitation, engagement or session seat carries it as a buyer's answer (MARKETPLACE SC13, Decision #648 (1c); `trg_files_items_guard_answer_file`); once that work ends it deletes as any file | `files.file_status` + `files.items.is_archived` / `deleted_at` · `database/files/Tables.md` |
| **Entitlement** (a bought product line — Decision #488; designed in #393) | `active` (written by `finance.place_wallet_order` with its order line) → `refunded` (the line refunded, written by the refund doors of FINANCE_BUILD_PROMPTS DB21 and MR3) / `revoked` (an operator withdraws access); both terminal, and both only close future access — a delivered file cannot be recalled. Never deleted. Two facts ride it, never states: `first_delivered_at` (the first whole-file delivery, ruling A8) and `delivery_terms_accepted_at` (the buyer's tick before Pay). No client write | `catalogue.entitlements.status` · `EntitlementStatus` (`@projective/types/catalogue`) · `database/catalogue/Tables.md` |
| **Product version** (a published product's frozen files — Decision #488, ruling A6) | Not a lifecycle: a version is written once by a publish and never edited, `ready_at` stamped once when its copy into `originals` lands. A publish with changed files writes the next version; nothing moves an existing one | `catalogue.product_versions` · `database/catalogue/Tables.md` |
| **Registry token** (a source-code purchase's npm and licence token — Decision #656) | `live` (made by the purchase's holder; its secret shown once) → `revoked` (by the holder; terminal). No status column: `revoked_at` is the move, and the row is never deleted. **Cap:** 10 live per purchase (`54000` past it). A refunded or withdrawn purchase silences every token without revoking it. `last_used_at` is a fact, not a state | `catalogue.licence_tokens` · `create_licence_token` / `revoke_licence_token` · `database/catalogue/Tables.md` |
| **Session plan file** (a file a session's plan hands its buyer — MARKETPLACE SC12, Decision #638) | DERIVED at request time, never stored but for the reveal: `shut` → `open` (On booking at once; At session start from its sitting's start; After session from its end; Manual once the host's Reveal now writes `projects.session_file_reveals`, one row per sitting, never undone) → `closed` once its sitting's escrow reads `refunded` (terminal, revealed or not). The frozen copy is a `catalogue.session_plan_versions` row, written once by a publish like a product version | `projects.fn_session_file_states` · `database/projects/Functions.md` |
| **Delivery** (Planned, Decision #393) | `queued → rendering → ready → expired`; `failed` retries, then serves unmarked | Proposed `catalogue.delivery_status`, not migrated · `ANTI_PIRACY_ENGINE.md` §6 |
| **Leak match** (Planned, Decision #393) | `awaiting_creator → mine` / `not_mine` / `unauthorized` | Proposed `marketplace.leak_match_status`, not migrated · `ANTI_PIRACY_ENGINE.md` §8.2 |
| **Takedown case** (Planned, Decision #393) | `pack_ready → sent → resolved` / `countered` / `no_response` | Proposed `marketplace.takedown_status`, not migrated · `ANTI_PIRACY_ENGINE.md` §8.2 |
| **Stage / project room retirement** (a type switch — Decision #163) | `live → archived` (`archived_at`, terminal) or a hard delete. When a save leaves the project a **Task**, every stage but the root (lowest `sort_order`) retires with its rooms; when it leaves it a **Session**, its stages stay (they are its sessions) and every stage-bound room retires. The project-wide room never retires. A row with **no history** at all is hard-deleted; anything with history (tickets, submissions, seats, invitations, money, messages, files, events) is archived — the owner's carve-out from §5.4 for this path only. Product reads skip an archived row; history keeps it | `projects.sanitize_single_room_topology` · `projects.project_stages.archived_at` / `comms.project_channels.archived_at` · `database/projects/Functions.md` § Stages |
| **Legal document version** (Decision #270) | `draft → reviewed`, DERIVED from `reviewedAt` (null = draft: a visible "Draft — pending legal review" disclosure, `noindex`); and, by effective date, `upcoming → current → superseded` — the current version is the newest one whose effective date has arrived. Versions are append-only and never removed: every one stays readable (`?v=`) and comparable (`?compare=`) | `LegalDocSchema` (`@projective/types/content/legal.ts`) · `apps/web/features/legal/core/{versions,view}.ts` |
| **Share link**             | `active → expired` (time) / `revoked` (**terminal**); also `exhausted` (download limit) | `files.share_links` (`expires_at` / `revoked_at` / `download_limit`) · `database/files/Functions.md` |
| **Help article** (editorial — P2, Decision #274) | DERIVED from authored dates, never a stored status: `scheduled` (`published_on` in the future) → `published` → `archived` (`archived_on` reached), each a UTC date. A help category is never hidden. Nothing is deleted: an article is retracted by authoring `archived_on`, and a moved article keeps its permanent slug (a `308` from the old address) | `editorial.help_articles` · `isHelpCentreArticleVisible` · `help_articles_select_published` · `database/editorial/Tables.md` §Help |
| **Stage settlement** (Decision #188) | `open` · `assigned` · `in_progress` · `submitted` · `revisions` are **unsettled**; `approve_stage` moves one to `paid` (so does the ghosting auto-approve, once nobody's work is left on the stage after it approved its last open ticket: `projects.fn_settle_stage_if_finished`, Decision #599 (a)) and `cancel_stage_fair_exit` to `cancelled`, both **terminal**. `approved` may still be approved (paid out) but not cancelled. `approve_stage` first completes every ticket still holding escrow on the stage through the guarded status path, so each lands `completed` with `payment_status` `released`, and a stage whose tickets were all paid on acceptance still settles (Decision #194). A prepaid escrow nobody has claimed (payee unbound, Decision #197) is never settled as work: `approve_stage` refuses (`55000`, "Nobody has been hired on this stage") a stage with no bound escrow, held or released, and on a stage that did hire it refunds each still-unclaimed ticket to its payer and leaves the ticket's status where it stands (`payment_status` back to `unpaid`), reporting `released_count` and `refunded_count` separately (Decision #213). `cancel_stage_fair_exit` settles every held escrow through the split first, then closes each ticket still standing on the stage (not `completed` / `cancelled` / `reported_hidden`) as `cancelled` — terminal, its assignee kept for the record, a `ticket_history` row with reason `fair_exit` — and cancels any paid revision round still `awaiting_payment`; the reviewer confirms against a server-computed preview of every tier (`projects.preview_stage_fair_exit`, Decision #198). The server derives each ticket's floor (`projects.fn_fair_exit_floor`, from the stage clock `started_at` and the deadline, else the submissions; `finance-model.md` §3) and the reviewer's tier (0, 25, 50, 75 or 100) may only raise it (Decision #338, ruling P1; PM-WP4a). The work stops at once, but each escrow the exit ends stays `held` in a contest window (`projects.fair_exit_windows`, 48 hours) and settles at its tier when the window closes (`projects.fn_settle_fair_exit_windows`), unless the payee contests it through the Evidence Vault (§3.8), when only the dispute settles it (Decision #594). A prepaid escrow nobody claimed comes back whole at once. One ticket can be ended alone the same way (`projects.cancel_ticket_fair_exit`), its stage left open. Each door locks the stage row first and refuses (`55000`) a stage outside its set, so a second or racing settlement moves no money. **The stored status is the money doors' record alone** (PM-S3): `open` (a new stage), `assigned` (the hire doors), `in_progress` (`fund_stage`), `paid` (`approve_stage` through `fn_settle_stage`, and `complete_project`) and `cancelled` (the Fair Exit and the project cancel) are written only by SECURITY DEFINER doors, and `projects.fn_guard_stage_status` refuses a client's direct write (an UPDATE that changes it, or an INSERT past `open`). `approved`, `submitted` and `revisions` are reserved: kept in the enum, never written, never dropped. What a stage shows is its display status, derived from its work (§3.4) | `stage_status` · `projects.approve_stage` / `projects.cancel_stage_fair_exit` · `database/projects/Functions.md` § escrow settlement doors |
| **Stage opening** (PM-D7b; Decision #338 ruling P3, Decision #608) | `waiting → open`, once, never back (`opened_at`). Only a stage that waits for another waits: it opens when its predecessor completes plus its delay, or with a negative delay that many days before the predecessor's deadline once that has started (`fn_open_due_stages` every 15 minutes, or at once on the approval), and review authority may open it early or after a predecessor that will never complete (`open_stage`). While it waits it takes staffing and prepayment but no claim, assignment or work (`55000 stage_waiting`). Every other stage is open from publish | `projects.project_stages.opened_at` · `projects.fn_stage_is_open` · `database/projects/Functions.md` § The dependency engine |
| **Stage assignment**       | `pending_funding` (parked, nobody committed) → `assigned` → `accepted` → `completed`; `released` / `cancelled` / `declined` end it. `pending_funding → assigned` happens on publish (`set_project_status` draft → active) for every seat accepted while the project was a draft; a blueprint-instantiated draft's seats stay parked until funded (Decision #139). A seat is created by an accepted invitation or application — one stage per acceptance, never every stage — with one exception: a service's SELLER is seated `accepted` on every stage of the engagement "Add to Projects" makes, and on any stage added to it later, because the seller owns and delivers what the client bought (`marketplace.instantiate_service_blueprint`, `projects.create_stage`; Decision #427). **A taken seat never returns** — once a seat is past `declined` / `pending_funding` it only moves forward, never back to either, never to another stage or holder, and is never deleted (released instead), so the shape and price locks that read it cannot be lifted (`trg_stage_assignment_lock_guard`, audit X8). **Text under a CHECK, not an enum** — `projects.stage_assignments.status` has no default and `ck_stage_assignments_status` bounds it to the seven values above; consumers still read it through a named guard rather than matching a literal, and an unrecognised value must fall to the SAFE side of whatever it gates | `projects.stage_assignments.status` · `packages/types/projects/setup.ts` (`countsAsOnboarded`) · `PRODUCT_SPEC.md` §Stage Management #4 |
| **Ticket funding scope**   | `unpaid` · `per_stage` (a set of paid stage ids) · `full` — an ATTRIBUTE the client's purchase sets, not a state machine: it never transitions on a move. What moves is the ticket, and "paid here" is RE-DERIVED from the stage it sits in (`ticketPaidHere`), so a per-stage ticket dragged into an unpaid stage reads Unpaid and leaves every freelancer's board with no write, and reads Paid again on the way back. Freelancers see a ticket only when it is paid where it sits AND they are onboarded to that stage (`providerCanSeeCard`, applied on the READ). The client's drag is locked while a claimed ticket is `claimed` / `in_progress` (`ticketWorkLocked` on the board, `projects.fn_assert_ticket_move` in the database, Decision #293) — a gate over the §3.1 ticket states, not a new state. A freelancer never moves a claimed ticket between stages — its assignee or anyone else on the project — and the database refuses it on every path (`trg_ticket_immutability_guard`, Decision #291). Between status columns a claimed ticket is moved only by its assignee (To do · In progress · In review) or its client, and no move enters `claimed`, `cancelled` or `reported_hidden` (#293, §3.6 rule 8) | `TicketPaymentScope` · `packages/types/projects/board.ts` · `PRODUCT_SPEC.md` §Ticket Movement · root CLAUDE.md §8 Decision #94 |
| **Project invitation**     | `pending → accepted` (the seat is taken; a `freelancer` invitation only once the invitee is payout-ready, else it stays `pending` — Decision #196) / `declined` (the invitee's answer) / `expired` (time) / `revoked` (the inviter's act). A `revoked` or `expired` emailed invitation whose reader reported that it reached the wrong person carries `wrong_recipient_at` (an attribute, set only by `projects.act_on_invitation_mail`; Decision #753) and stays on the Invitations list as **Wrong address** (`InviteStatus` `wrong_recipient`, derived) until it is dismissed. `declined` starts a **48-day re-invitation cooldown** for that `(project, invitee)` pair, counted from `declined_at` — the fat service refuses a new invitation to that person on that project until it lifts, and the profile's Add-to-project rows render it locked with the date. `revoked` starts none. Outbound invitations are further capped per acting identity at 10 per sliding 10 minutes (`HIRE_RATE_LIMIT`) | `projects.project_invitations.status` / `declined_at` · `packages/types/projects/hire.ts` (`activeInviteCooldown`, `hireInvitationRefusal`) · `PRODUCT_SPEC.md` §The Hiring Process |
| **Project application**    | `pending → accepted` (the managing side confirmed the seat — `projects.assign_from_application`; an open seat moves `open → filled` only from `open`, so of two candidates accepted for one seat exactly one is seated and the other is refused `seat_filled`; a `closed` seat cannot be filled) / `rejected` (the managing side declined it — `projects.reject_application`, from the Members tab's Requests section — or another applicant filled that seat) / `withdrawn` (the applicant took it back — `projects.withdraw_application`, by the filer or a member who may bind the applying team; refunds one weekly proposal unit, never the buffer token, Decision #154). All three are **terminal**; only `pending` moves. Each application is metered against the applicant's proposal allowance on insert (the person's, or the team's when a team applies — `bind_seat`, two members). The managing side is staffing authority: the owner, the client business, or an appointed admin or manager (`can_manage_project_members`, Decision #145). Created by `projects.apply_to_project` against one stage, role or open seat, or by `projects.redeem_invite_link` against the link's stage (`invite_link_id` set — provenance, never a different state); a freelancer holds at most ONE pending application per target, and cannot apply to their own project or, through the listing, to one that is not `active` and listed. Applying, asking through a link and being accepted each need the payee payout-ready — KYC verified and a verified payout account; a team, every member with a share — re-checked at acceptance and refused `PK403 payout_not_ready` (Decision #196). The cover note opens the pair's DM in the owner's Requests folder (row below) |
| **Stage invite link**      | `active → revoked` (**terminal**). At most one `active` link per stage; a reset revokes it and mints a replacement in one transaction, so the old URL stops working first. Redeeming files a `pending` project application (row above) and never seats anyone; the link is refused on a closed project or a finished stage. Nothing is deleted | `projects.stage_invite_links.status` · `packages/types/projects/invite-links.ts` (`InviteLinkState`) · `PRODUCT_SPEC.md` §The Hiring Process · Decision #145 | `projects.project_applications.status` (`projects.application_status`) · `packages/types/projects/apply.ts` · `PRODUCT_SPEC.md` §The Hiring Process |
| **Inbox folder** (per participant) | `primary` ⇄ `requests` ⇄ `archived`, held on EACH participant's row, so the two people in a DM file it independently. A hiring request opens the thread in the recipient's `requests` (in `primary` when the two follow each other) and the sender's `primary` (`comms.send_request_message`); the recipient's own reply moves THEIR row `requests → primary` (`comms.fn_promote_thread_on_reply`), while the requester's follow-ups move nothing; the viewer moves their row freely (`comms.set_dm_inbox_folder`). `is_archived` is GENERATED from it, so the two cannot disagree | `comms.dm_participants.inbox_folder` · `packages/types/messaging/folders.ts` (`folderAfterSend`, `requestRouting`) · `PRODUCT_SPEC.md` §E. Direct & Group Conversations |
| **Conversation, deleted for me** (per participant; COMMS MS5, Decision #595) | `present → deleted` by the person (`comms.set_dm_deleted`: their own `deleted_at`, which ends their access; nobody else's row changes; never hard-deleted). `deleted → present` only: for a dm or service inquiry, the other person's next message (`comms.tg_dm_thread_summary`), the person opening it again (`comms.get_or_create_dm_thread`, `comms.send_request_message`) or `set_dm_deleted(false)`; for a group, a member adding them back (`comms.add_dm_thread_members`, `joined_at` kept); an entity channel is never deleted this way (leaving it is leaving the workspace, `comms.fn_sync_channel_member`). Separate from the inbox folder: an archived conversation is not deleted | `comms.dm_participants.deleted_at` · `packages/types/messaging/folders.ts` (`ConversationDeleted`) · `PRODUCT_SPEC.md` §E. Direct & Group Conversations |
| **Link verdict**           | `pending → safe` / `suspicious` / `blocked` / `unscannable`. A completed scan is never `pending`; `unscannable` ("we could not check it") is deliberately not `suspicious` ("we found something"). A verdict is remembered per URL — an hour when safe, a day when flagged, ten minutes when unscannable — then checked again; only `safe` releases a page's title, description and icon | `LinkScanStatus` (`packages/types/files/assets.ts`) · `packages/backend/services/files/link-scan.ts` · `PRODUCT_SPEC.md` §E. Direct & Group Conversations |
| **Outgoing message delivery** (the sender's own page only; Decision #684) | `sending → sent` (the send door stored it, or a poll brought the stored row back first; the stored row replaces the local copy and its check fades after 2.4 s) / `failed` (any failure but a block: **Retry** → `sending`; **Edit** hands the draft back to an empty composer and removes the entry; **Remove** removes it) / `flagged` (an attachment was blocked: explicit media before a hire, suggestive media on a first contact, either with someone under 18 in the conversation, or an unsafe file: **Remove** only, never Retry). Client state, never persisted: nobody else ever sees `sending`, `failed` or `flagged`, and a send that was not stored leaves nothing in the conversation | `DeliveryStatus` (`apps/web/features/projects/core/chat-outbox.ts`) · `PRODUCT_SPEC.md` §E. Direct & Group Conversations **Sending** |

> **A placeholder assignment is an ATTRIBUTE of a pending project invitation, not a state** — so
> it has no row either. A seller added to an UNPUBLISHED project from their profile is attached to
> the chosen stage(s) — at whatever those stages are priced at today, or at no stated price
> (`MemberInvite.placeholder`, `HireOffer.placeholder`);
> the invitation stays `pending` and expires like any other, and the terms are settled when the
> client prices and publishes. It is derived from the brief by `resolveHireOffer`
> (`packages/types/projects/hire.ts`) — never chosen by the caller — and a PUBLISHED project with
> an unpriced stage is refused rather than staged (root CLAUDE.md §8 Decision #108).
>
> **A dismissed record is likewise an ATTRIBUTE, not a state** (2026-09-21). `dismissed_at` records
> that the client took a `declined`/`expired` record off their Invitations list, or that
> `remove_project_member` retired an `accepted` one whose member was removed. The status underneath
> is untouched — a dismissed decline still starts its cooldown, because the cooldown read consults
> `declined_at` and never the dismissal (`ck_project_invitations_dismissed` keeps it off a `pending`
> row: an open offer is cancelled, never dismissed). The client's three acts on a record are decided
> by its status alone (`inviteActionFor`): cancel a pending offer (`→ revoked`), dismiss an answered
> or lapsed one, remove the freelancer an accepted one brought in. An invitee's answer has ONE
> implementation, `projects.fn_apply_invitation_decision`, reached by the invitee's own RPC and — in
> development only — by the Dev Tools Invites window, so a forced answer writes the same rows a real
> one does. Both grains of invitation emit `stage.invite` to the invitee; the answer emits
> `invitation.accepted` / `invitation.declined` to the inviter; an application emits
> `application.received` to the owner and, once its seat is confirmed, `application.accepted` to the
> applicant; a decline, including the automatic one a filled seat gives its other applicants
> (`reason: 'seat_filled'`), emits `application.declined` to the applicant, and a withdrawal emits
> `application.withdrawn` to the owner — all through `comms.fn_notify`, so the recipient's channel, quiet-hours, mute and
> digest preferences are the router's to honour. A refused re-invitation inside the cooldown names
> the instant it lifts (`details.reopensAt`, from the RPC's `reopens_at=` DETAIL).
>
> **An email-addressed invitation reaches its answer by its link** (PROJECTS NO1, Decision #566). No
> new state: it is `pending` until answered like any other. Its `/invite/<token>` answers only for an
> account holding the invited address verified, and answering an open one first BINDS it to that
> account (`target_user_id` set, `target_email` cleared), so the 48-day cooldown after a decline
> counts against that person. The one email an address with no verified account is owed
> (`projects.invitation_mail`, behind `project_invite_mail_enabled`, on since #753) is a delivery
> record, not a lifecycle: queued with the invitation, sent once, dropped unsent if the invitation
> stops being an open offer first or its address stops invitation email.
>
> **Post-onboarding immutability is a CONSTRAINT over the stage-assignment row above, not a
> lifecycle of its own** — which is why it has no row. Once a seat has genuinely been taken, the
> engagement's **project type** freezes project-wide and each stage's **ticket price** freezes with
> that stage; a flat engagement freezes its single price on the first onboarding anywhere. Nothing
> else about a staffed stage locks. The rule is stated in `PRODUCT_SPEC.md` §Stage Management #4 and
> implemented once in `packages/types/projects/setup.ts`, which the form, the publish dialog and the
> write guard all read — a second copy is how a disabled control and a server refusal come to
> disagree about the same field. The shape half is also backstopped in the database
> (`projects.fn_project_shape_lock`, the same deny-list), so a write that bypasses the service is
> refused too (Decision #139). Note the deliberate asymmetry with the row above: `released`,
> `cancelled` and `completed` all END an assignment and all KEEP the lock, because the agreement
> existed and escrow may already have moved against it.
>
> **The discovery call is the sharpest illustration of why this section exists.** A booked call is
> not a unit of delivery: it creates no Project, Stage or Ticket, never appears on a board, and does
> **not** count toward Workload Intensity (§4). For a CALL a **reschedule is not a state** — it
> returns the row to `proposed` and increments a counter, so a call that moved three times is still
> one call, not three. Enforced by `scheduling.fn_enforce_call_transition`; mirrored for the client in
> `packages/types/scheduling/calls.ts` (`CALL_TRANSITIONS`), where **the trigger is the authority**.
>
> **For an EVENT it is, and the two rows above are not a contradiction of that sentence but its
> complement.** A call has exactly one proposed slot and one person to accept it, so "proposed" says
> everything there is to say. Moving a booked group session does not: the host assembles several
> alternatives before anyone is asked (`collecting`), the cohort is then asked (`voting`) with a
> deadline they can read, and the question has to be able to END — carried, lapsed for want of a
> majority, or pulled. There is no single field on the event that could carry that, and a surface
> cannot draw a countdown, a ballot or a refusal without it. The reschedule state therefore lives
> **beside** the event, on `EventReschedule`, and moving a session still does not create a second
> session — the same "one row, many attempts" discipline the call's counter expresses, kept per round
> in `EventReschedule.round`.
>
> **A paid group-session sitting carries one more rule.** A seat is refunded or forfeited against
> the cohort's first sitting, so once a cohort has held it, an attendee who voted against a carried
> move could not cancel without forfeiting. The window rule below protects every seat that can still
> be cancelled; a STARTED cohort's seat-holder who did not back a carried host-proposed move takes the
> **dissent exit** (Decision #344 (f), Option A): they may leave until its new start, refunded the
> share of the sittings not yet held (`projects.fn_cancel_terms`, `finance.fn_split_seat_escrow`). A
> group sitting's calendar mirror is seated with the provider and every seat-holder
> (`projects.fn_sync_sitting_mirrors`), so each of them sees it and votes on it. A 1-1 sitting is agreed
> 1-on-1, never by vote (`trg_sitting_round_guard`).
>
> **The caps come in two classes of event, and they are policy, not implementation details**
> (pinned by `coordination.test.ts` and, against SQL, `coordination.contract.test.ts`). The lockout
> and the vote lead are per class (`lockoutHoursFor`, `voteLeadHoursFor`; the window rule below): a
> **money-bearing** event uses the money window `session_cancel_notice_hours` (24) for both; every
> other event uses `RESCHEDULE_LOCKOUT_HOURS = 12` — inside it nothing moves, because the other party
> has arranged their day around the slot — and `VOTE_RESOLUTION_LEAD_HOURS = 12` — a vote closes that
> far before the EARLIEST slot on the ballot, so a ballot can never elect a time that has itself
> become unmovable, **or at the event's own lockout if that comes first**, so a vote on slots
> after the meeting is always decided while the meeting can still be moved (a ballot-only deadline
> let a round sit `voting` past the meeting and then move a session that had already happened);
> `MIN_VOTE_PROPOSALS = 2` — one option is an announcement, not a vote;
> `RESCHEDULE_PROPOSALS_MAX = 12` — a round holds at most twelve slots, approved or not, and a
> thirteenth is refused (`ballot_full`) until the round closes;
> `RESCHEDULE_ATTENDEE_PROPOSALS_MAX = 3` — one attendee may have at most three slots waiting on the
> host's approval, and a fourth is refused (`proposer_quota`) until the host answers one; the host's
> own slots are outside it (Decision #343, ruling C6 D8). The last two are also held by the database
> (`scheduling.fn_cap_reschedule_proposals`, pinned to the constants by
> `coordination.contract.test.ts`), because a cap the table did not hold let a slot be stored that
> no reader would show. A replacement also keeps the event's length (`duration_changed`), and
> `ck_proposal_span` backs that rule with a 24-hour ceiling (`RESCHEDULE_SLOT_MAX_HOURS`,
> `slot_too_long`).
>
> **A change of time needs a MAJORITY, not a plurality** (`PRODUCT_SPEC.md` §The Proactive
> Calendar). The threshold is strictly more than half of everyone ENTITLED to vote — the roster
> minus the host, who authored the options, with optional seats counted and guests not (a guest
> cannot reach a ballot) — never more than half of those who happened to answer. The session
> workspace counts the same seats (`eligibleVoterCount`; Decision #343, ruling C6 D5), and only those
> seats' ballots count towards the majority: a withdrawn seat's, a guest's or the host's does not
> (`votesOfVoters`, Decision #513). Abstaining is
> therefore a vote against moving, deliberately: the default outcome of an unanswered question is
> that nothing changes. A vote that closes without one **lapses** and the original time stands;
> `lapsed` is a separate state from `resolved` precisely so that "decided" can never be read off a
> null winner. The transition is applied by one pure function (`settleVote`) on every read and before
> every action, and on a timer: the TypeScript layer has no cron, so the `scheduling-settle-votes`
> job runs its SQL twin, `scheduling.fn_settle_votes`, every 15 minutes and closes every vote past its
> deadline that nobody has read, through the same door (Decision #513). A deadline nothing observes
> is not a deadline.
>
> **On a 1-on-1 the party who did NOT offer a time is the one who accepts it**
> (`counterpartyAcceptRefusal`): the attendee accepts a host's slot once the host has put it to them
> (`awaiting_counterparty`), and the host accepts an attendee's slot directly, in either open state —
> the host's acceptance IS the approval that slot would otherwise wait for. Any slot is refused
> (`slot_inside_lockout`) once it has drifted inside its own notice period while waiting, and a stale
> attendee slot is never approved onto a live vote, where it would drag the deadline into the past.
>
> **The window rule** (Decision #343, ruling C2 (b)). A **money-bearing** event — a sitting
> (`scheduling.events.source_session_event_id`) or a paid call; `isMoneyBearing` and
> `scheduling.fn_event_is_money_bearing` — locks at the money window: its lockout and its vote lead
> both equal `session_cancel_notice_hours` (24; `scheduling.fn_vote_deadline`, the planner and the
> Event Modal), so nothing can be moved once it can no longer be cancelled without forfeit, and a
> carried move is decided while every attendee can still cancel against either time. Every other
> event keeps the 12-hour caps. A booking made inside the window gets a 60-minute grace
> (`session_late_booking_grace_minutes`). A host-proposed move decided inside the window counts as a
> **provider cancellation**, a full refund until the new start, for every attendee who neither voted
> for it nor confirmed it (`projects.fn_cancel_terms`, from the round's `decided_at` and
> `decided_by_user_id`).

> **The two asset lifecycles, and why neither is a build state.** An **asset** is a file somebody
> uploaded; a **share link** is a capability URL somebody minted. Neither is a unit of work: neither
> creates a Project, Stage or Ticket, neither appears on a board, and neither counts toward Workload
> Intensity (§4). An uploaded file is an *input to* or an *output of* delivery — never delivery
> itself. The nearest confusable thing is a **submission**, which _is_ tracked, and the distinction is
> exactly the point: a stage submission moves a Ticket through §3.1 and releases escrow; the bytes it
> carries move through the asset lifecycle underneath it, independently.
>
> **The asset lifecycle spans three columns, not one enum, and that is deliberate.**
> `pending_upload → scanning → uploaded` are members of the closed `files.file_status` enum (plus the
> two off-ramps `error` and `quarantined`, which are where a failed AV/MIME check parks a file rather
> than deleting it). **`archived`** is `files.items.is_archived`, and **`deleted`** is
> `deleted_at IS NOT NULL` — a *soft* delete. Folding archived/deleted into the status enum was
> rejected because they are orthogonal to it: an archived file is still `uploaded` (its bytes are
> intact and it can be restored), and a soft-deleted row must keep its last real status so the quota
> rollup, the download audit and any share link that pointed at it stay explicable. **Nothing here is
> ever hard-deleted** (§5.4) — `deleted` is a terminal *state*, not a `DELETE`.
>
> **A share link's states are computed, not stored.** There is no `share_status` column: `expired` is
> `expires_at <= now()`, `revoked` is `revoked_at IS NOT NULL`, `exhausted` is
> `download_count >= download_limit`. One predicate — `files.fn_resolve_share(slug)` — evaluates all
> three, so no route can resurrect a revoked link by forgetting a check. **Revocation is terminal**: a
> revoked slug is never re-armed, because a URL that came back to life would be un-un-forwardable.
> And although the service distinguishes the four failure modes to log and meter them, the **route
> maps all four to the same 404** — telling an anonymous caller *"this link expired"* rather than
> *"no such link"* confirms a link existed, which is the fact a scanner is probing for.

> **The Project Creation wizard (2026-09-02) introduces no new lifecycle, and that is a finding
> rather than an omission.** Its five-tier field taxonomy — T1 Blocker · T2 Required-to-post · T3
> Recommended · T4 Nice-to-have · T5 Conditional, in `packages/types/projects/create.ts` — is **form
> logic**. It drives step progression, the publish gate and hint copy, and nothing else: it is not a
> status, no board column maps to it, and it is never rendered as five colours (the theme backs two
> gate ramps, not five). `hasStages` is derived (`structure_variation !== 'single_task'`) and never
> stored, so it cannot drift from the stage list a status gate actually counts. `nda_mode` is a
> contractual **term** with no transitions — an engagement does not move through
> `none → platform_standard → custom`; it is set, and it can be changed.
>
> **The one state rule it does add is a projection, not a machine.** An engagement's STORED
> visibility is `effectiveVisibility(requested, steps)`: the author's `public` request is honoured
> only once every `required` readiness step is done, and until then the row stays `unlisted` —
> reachable by its owner and by anyone holding the link, absent from Explore. It is recomputed on
> every write rather than transitioned, it is decided server-side (never on the client, which would
> be a client deciding its own reach), and a freshly created project has satisfied nothing, so it is
> never public whatever its control said. §3.1 is untouched and the two axes are orthogonal: a
> `draft` that is `unlisted` and an `active` that is `unlisted` are both legal, and visibility is not
> a delivery state. Canonical home: `packages/types/projects/setup.ts` (`effectiveVisibility`,
> beside the ladder it reads) · `documentation/flows/Projects.md` §5.

**Rules:** (1) these never appear as delivery-board columns (§6 maps only §3.1 states); (2) nothing
is hard-deleted — a retired verification/invoice/dispute goes to a terminal state, never a `DELETE`
(§5.4); (3) a change to any of these transitions updates its canonical home **and** this row in the
same change (§5.1). The build state-machine's own **Disputed** state and **Review/Escrow-Locked**
substates (§3.3) _mirror_ the product's escrow semantics but remain build-tracker states, not these.

### 3.6 Payment & work-start lifecycle (per ticket)

A product domain lifecycle in the §3.5 sense — **not** a board column, and its `Draft` is not the
§3.1 `Draft` nor `project_status = 'draft'`. It answers one question per ticket: _is the money held,
and may work start?_ The rule it encodes is root CLAUDE.md §8 Decision #165: **no hold, no work.**
Single-ticket funding is Decision #166, paid revisions #167. Canonical business text:
`PRODUCT_SPEC.md` §Escrow, Wallets & Finance #2 and §Purchase Methods.

```text
Draft ──(lock trigger, hold made)──────────────────────────────► Funded (escrow held)
Draft ──(lock trigger, hold refused)───────────────────────────► Needs funding
Draft ──(client prepays the ticket or its stage, no payee yet)─► Funded   (Decision #197)
Needs funding ──(wallet hold — payee now, or bound at claim)───► Funded
Needs funding ──(card Buy Now / stage card payment started)────► Payment processing
Needs funding ──(auto-fund: wallet credit covers it)───────────► Funded   (Decision #172)
Payment processing ──(webhook succeeded + lock locked)─────────► Funded
Payment processing ──(payment failed / lock refused)───────────► Failed
Payment processing ──(payer abandons)──────────────────────────► Needs funding
Failed ──(retry card)──────────────────────────────────────────► Payment processing
Failed ──(hold from the wallet the failed lock credited)───────► Funded
Funded ──(payee starts work)───────────────────────────────────► In progress
In progress ──(payee submits)──────────────────────────────────► In review
In review ──(changes requested)────────────────────────────────► In progress
In review ──(client approves)──────────────────────────────────► Released   (terminal per escrow)
In review ──(14 days, no verdict: ghosting auto-approve)───────► Released   (terminal per escrow)

Funded · In progress · In review ──(claim TTL expiry · cancellation · dispute refund ·
                                    fair exit's refund share)───► Refunded   (terminal per escrow)
Funded ──(payee removed or ticket deleted before work starts)──► Refunded   (Decision #605)
Funded, prepaid ──(nobody claims it: 5 days a service, 7 days a project)──► Refunded   (Decision #428)
Refunded ──(client re-pools the ticket)────────────────────────► Draft

Later stage ──(client prepays it with the ticket's purchase)───► Reserved   (that stage's escrow, Decision #430)
Reserved ──(ticket arrives in the stage, any way)──────────────► Funded     (no second charge)
Reserved ──(ticket completed · cancelled · deleted · stage dropped from it ·
            the stage at work refunded unclaimed · ticket sent back to New ·
            the stage becomes a New ticket's funding stage ·
            the payer takes it back)───────────────────────────► Refunded   (terminal per escrow, Decision #556)

Released ──(Chain Reaction: next required stage, hold made)────► Funded → In progress   (next stage's escrow)
Released ──(next required stage prepaid: its reservation held)─► Funded → In progress   (whatever chain_reaction says)
Released ──(Chain Reaction: next required stage, hold refused)─► Needs funding           (next stage's escrow)
Released ──(next required stage, Fund on arrival off)──────────► Draft                   (next stage's escrow)
Released ──(next stage: its payee has no seat or no room there)► Ready, unassigned       (held prepaid · Needs funding · Draft; Decision #593)
```

**Lock triggers** (when `Draft` is left): **One-Off / Task** — when the project or its first stage
begins (its seat is hired by then, so the escrow has a payee); **Pipeline** — at **claim**
(`PRODUCT_SPEC.md` §Escrow Lifecycle for Tickets is authoritative over the older "In Progress"
wording); **Sessions** — when the booking is confirmed. **Any ticket, earlier (Decision #197):** the
client may prepay a ticket or a whole stage (open, assigned or in progress) — the escrow is held with
no payee and the claim or assignment binds one (`finance.fn_bind_ticket_escrow`) without a second
charge. That holds on every kind of project, whatever seat the stage has (Decision #466): a team
seller's bought service and a brief whose stage hired a team bind the team at a member's claim, never
at the hold (`finance.fn_ticket_payee`). And **Funded, prepaid → In progress only through a claim**:
`trg_ticket_escrow_sync` refuses a ticket nobody holds entering a work status (`PF402`, reason
`unclaimed`). **No ticket is born in work** (FCA N6, FBP DB14): `trg_ticket_insert_work_gate` refuses a
ticket written straight into `claimed`, `in_progress` or `in_review` on a project that carries money,
with the same `PF402` (`unclaimed`, or `not_held` when someone is named), for every role, so every way
into work is one of the transitions above; nor one born `completed` or `reported_hidden` (`42501`,
Decision #574 (d)): Released comes only through the approval, and a suspension only through a workload
report. A whole-stage funding holds at the figure the payer
confirmed: `fund_stage` refuses `PC409 price_changed` when a ticket was added or re-priced since the
quote, and nothing leaves `Needs funding`. A prepaid escrow nobody claimed is refunded, never released — and nobody claiming it within
its window refunds it too (Decision #428): the hold stamps `finance.escrows.expires_at`
(`finance.fn_prepaid_escrow_ttl_hours`: 120h a productised service, 168h a client project), the bind
clears it, and `finance.fn_sweep_expired_prepaid_escrows` (every 15 minutes) returns an expired one to
the payer's wallet, the ticket reading Draft (`refunded`, fundable again) where it stands. A ticket funded from **New**
(`backlog`) moves to Ready (`todo`) in the same act, placed first in the first stage it runs through
when it sat in the stage-less lane (`projects.fn_ticket_funding_stage`). A ticket that runs through
several stages is bought stage by stage (Decision #430, `projects.fund_ticket`'s `p_stage_ids`, one
basket line per stage): the stage it is funded in is held, and each later stage chosen is prepaid —
a **Reserved** escrow (`finance.fn_reserve_ticket_stage_escrow`: debited now, bound to nobody, no
refund window) that every way into that stage turns into its held escrow
(`finance.fn_activate_ticket_reservation`, from `fn_hold_ticket_escrow` and `trg_ticket_prepay_sync`)
and that comes back whole if the ticket never gets there (`finance.fn_refund_ticket_reservations`):
also when the ticket is sent back to New, when it becomes a New ticket's funding stage, and when the
payer takes that one stage back while the ticket has not reached it
(`projects.refund_ticket_stage_reservation`, Decision #556). It keeps the amount it was bought at.
The release, bind, sweep and settlement doors read `held` only, so the stage at work and the stages
prepaid after it never touch. Whether a stage can be bought is one rule,
`projects.fn_ticket_stage_fundable`. **Each later required stage of a
multi-stage ticket — the Chain Reaction (Decision #210):** when the client approves the ticket's
current stage (an accepted submission or `approve_stage`, both through
`projects.fn_settle_ticket_stage` → `projects.force_complete_stage`), that stage's escrow is
**Released**, the ticket moves to its next required stage, and the lock trigger fires there at once
when that stage's `project_stages.chain_reaction` is on (the default): a hold from the paying
wallet's live balance → **Funded**, the ticket stays `in_progress` with its payee — or, for a stage
the client prepaid, its reservation, held with no second charge whether `chain_reaction` is on or off
(Decision #430);
a refused hold → **Needs funding** (`todo`, `fn_mark_needs_funding` with `trigger: chain_reaction`,
auto-funding as usual). With `chain_reaction` off the lock trigger does not fire: the ticket waits
`todo` / `unpaid` (**Draft**) for the client to fund it (`fund_ticket` / `fund_stage`). The approved
stage is paid in every case. Either wait tells the payee (`ticket.awaiting_funding`); each outcome
is one `ticket_history` row (`chain_held` · `chain_needs_funding` · `chain_off`, read as funding
entries). The next stage is the next **live** stage of the ticket's own project on its route, and
the payee carries on there only with a live seat on it and room for the ticket's $W_i$ under their
global and stage caps, the claim door's own gates (Decision #593, PM §0.5 #9). Without either the
ticket enters that stage **unassigned in Ready** (`todo`, open to claim): held as a prepayment for
whoever claims it (Decision #197) when the hold is made, else Needs funding, or Draft with
`chain_reaction` off. The history row carries `unassigned` (`no_seat` · `capacity`), and the
previous payee and the client are told (`ticket.chain_unassigned`). **Each stage's hold is priced at that stage's own price** (Decision #338, ruling P6),
and a ticket carries no price of its own (Decision #598). **Stage
dependencies** (ruling P3 / DL D7; Decision #608): a stage that waits for another opens when it
completes, after its delay (§3.5 Stage opening), and with `chain_reaction` on funds the same way: each
ticket waiting there is held at that stage's own price, as a prepayment when unclaimed, or marked Needs
funding (`trigger: dependency_open`); off, they stay Draft. A ticket the Chain Reaction carries onto a
stage still waiting arrives in Ready with nothing held (`chain_waiting`) and starts when it opens. A
dependency never loops or leaves its project (Decision #593).

**The ghosting auto-approve** (Decision #337, ruling P3; built, Decision #599): a submission the
client neither approves nor disputes for 14 days after it was sent (`stage_submissions.sent_at`) is
accepted through the reviewer's own Accept body, so the ticket is released (or chained to its next
stage) exactly as on a reviewer's Accept, with `reviewed_by` NULL, a `ticket_history`
`auto_approved` row and `submission.auto_approved` to both sides. Whoever may approve it is
reminded at 7 and 13 days (`submission.awaiting_review`, queued at send, cancelled when the
submission leaves review; `finance-model.md` §8). A held escrow under an open dispute is left to the
dispute. Once nobody's work is left on the stage (no open ticket on it or routed through it,
nothing held or reserved on it), the hourly sweep (`projects-auto-approve-submissions`) settles it
`paid` through `approve_stage`'s own body, so the handover unlocks and the engagement completes as on
a client's approval (Decision #599 (a), owner ruling).

**Column lock (Decision #210)** — a DERIVED rule, never a stored column or a board column of its own:
the board refuses a drop that would carry a **claimed** ticket into a work column (`claimed` /
`in_progress` / `in_review`) from outside work while its escrow is not held (`workColumnLocked` in
`@projective/types/projects`, read from `BoardCard.funding.canStart`). It mirrors the work-start gate
on `trg_ticket_escrow_sync` (rule 1 below), which still refuses on the server. An unclaimed ticket is
never locked out — its drop is the claim, which is the lock trigger. While such a card is dragged the
refusing columns read locked with the reason (`KanbanBoard`'s `itemDropRefusal`); the Dev Context
Switcher's **Funding state** axis drives it.

**New lane (Decision #421)** — the board's New bookend is the stage-less backlog, and a move there
takes the ticket out of its stage (`projects.move_ticket`'s `p_clear_stage`). Only a ticket nobody
has claimed or delivered against (`ticketLeavesStage`) may make that move, whatever its funding — a
`full` purchase stays paid there and a `per_stage` one reads unpaid (the funding-scope row above);
for claimed work New reads locked like a work column without a hold. It is a placement rule, not a
state: the payment lifecycle does not move, the status becomes `backlog`, and the ticket can be
dragged back into any stage it runs through. The drop refusals as a whole (`boardDropRefusal`: the
column lock, the client-only Done and project board, the claim-only In Progress, Review reached by a
submission, this lane, and — Decision #428 — a stage the ticket does not include, `ticketIncludesStage`
/ `STAGE_NOT_INCLUDED_MESSAGE`, open to a ticket that lists none) are read while the card is in
flight, and `move_ticket` re-checks each on the write.

**Auto-funding** (Decision #172, `PRODUCT_SPEC.md` §Escrow, Wallets & Finance #4): on a business
project in `from_wallet` mode a ticket entering Needs funding joins the auto-fund queue, and the
**system** moves it on the next wallet credit that covers it — held as the project owner (a spend
approval for the ticket first when it is over their spending limit or at or above the threshold,
spent once by the hold) — prepaid when nobody holds the
ticket yet (Decision #197).
In `add_to_basket` mode it is added to the business basket instead. Each act is a `ticket_history`
entry (`auto_fund_*`).

| State | Meaning | Who can act | What unlocks the next state | Stored as (today / planned) |
| :-- | :-- | :-- | :-- | :-- |
| **Draft** | No escrow is owed yet: the lock trigger has not fired and the client has not prepaid. | **Client side** (owner, admin, manager): price, publish, fund ahead (on a business project, whoever holds the right to spend from its wallet — Decision #237 (a)) — one ticket, or the whole stage (Decision #197). **Freelancer**: claim a ticket on their board (only paid, onboarded tickets are visible). | The client prepays, or the lock trigger fires. If the hold is made → **Funded**; if it cannot be made (no price, no payer wallet in the project currency, payer cannot cover it, and for a business payer: an unverified business, the project owner's spending limit, or the approval threshold without an approval — `finance.fn_assert_business_spend`) → **Needs funding**. A draft or archived business payer's automatic hold is instead refused `55000 business_not_active` (Decision #236) and marks nothing Needs funding — rare in practice, since only an `active` business creates a project and an active or on-hold project blocks archive (§3.5 Workspace entity). | `payment_status = 'unpaid'` |
| **Needs funding** | The lock trigger fired and the hold was refused. The claim did **not** succeed; the ticket is off every freelancer's board. | **Client side only** — whoever may spend from the paying wallet (a business member funding it spends against their OWN envelope, through the business spend gate — KYB, envelope, threshold; the owner's own wallet for an individual client). Freelancers cannot act. | **Wallet hold** (top-up, then hold — prepaid when nobody holds the ticket, Decision #197) → **Funded**, on freelancers' boards again. **Card Buy Now** or a stage card payment started → **Payment processing**. | `payment_status = 'needs_funding'` — written by `projects.fn_mark_needs_funding` when a claim's or a chain's hold is refused; cleared by the next successful hold |
| **Payment processing** | A card payment (`inbound_payments`, purpose `escrow_lock`, scoped to this ticket by `ticket_id` under #166) is in flight. | **Nobody in the app**: only the signed Stripe webhook moves it. The payer may abandon. | Webhook `succeeded` **and** `lock_status = 'locked'` → **Funded**. Payment `failed`, or settled with `lock_status = 'failed'` → **Failed**. Abandoned → **Needs funding**. | `inbound_payment_status` `requires_payment` / `processing`; `lock_status = 'pending'` |
| **Failed** | The card payment failed, or it settled but the lock was refused (the money stays in the paying wallet, `lock_error` says why). **Not terminal.** | **Client side**: retry the card, or hold from the wallet the failed lock already credited. | Retry → **Payment processing**. Wallet hold → **Funded**. | `inbound_payment_status = 'failed'` or `lock_status = 'failed'` |
| **Funded (escrow held)** | Escrow is held for this ticket — with its payee, or PREPAID with none until a claim binds one (Decision #197). A prepaid ticket is on freelancers' boards; claiming it charges nothing more. | **Freelancer / team (payee)**: start work. **Client side**: may no longer drag the ticket (`ticketWorkLocked`; refused in the database too, rule 8). **System**: the claim TTL; for a prepaid hold, the prepaid TTL (Decision #428). | Payee starts → **In progress**. An unstarted claim past `claim_ttl_minutes` (`fn_release_expired_claims`, every 15 minutes, `FOR UPDATE SKIP LOCKED`, Decision #516) is settled by when the money was paid: an escrow held at the claim → **Refunded** (`fn_refund_ticket_escrow` and `fn_refund_ticket_reservations`, ticket reset to `backlog` / `unpaid`, `escrow.refunded` to the client); a PREPAID escrow → stays **Funded**, re-armed (unbound again, a fresh prepaid `expires_at`, its reservations kept, ticket back to `todo`, still `escrow_funded`, `ticket.claim_expired` to the client). Either way one `ticket_history` `claim_expired` row (actor = the lapsed claimant) and `ticket.claim_expired` to the claimant. A prepaid hold nobody claimed by its `expires_at` (120h / 168h) → **Refunded** (`fn_sweep_expired_prepaid_escrows` → `fn_refund_ticket_escrow`, the ticket left where it is, `unpaid`; `ticket_history` `prepaid_ttl_expired`, `escrow.refunded`). | `finance.escrows.status = 'held'`; `payment_status = 'escrow_funded'`; `ticket_status` `claimed` |
| **In progress** | Work under way against held money. | **Payee**: deliver, submit, or file a workload report — the ticket is suspended (`reported_hidden`) with its escrow still held, and nothing moves until the client answers (rule 7). A dispute waits for the submission (Decision #548 ruling 2). | Submit → **In review**. Cancellation / fair exit → **Refunded** (the refund share) and **Released** (the payee's share); a fair exit also closes the ticket as `cancelled` (Decision #198). | `ticket_status = 'in_progress'` |
| **In review** | Delivered; awaiting the client's verdict. A **paid revision** (#167) bought here adds its own held escrow to the ticket, at the stage's frozen extra-round price, only after the free rounds are used (§3.7). | **Client side** (review authority): accept, request changes, buy a paid revision. **Payee**: wait / respond. **Either side**: raise a dispute on the held money (`finance.open_ticket_dispute`, Decision #548); while it stands the ticket neither moves nor is claimed (Decision #549), and an accepted offer or a ruling settles it. | Submission accepted → **Released**: the ticket moves to `completed` through the guarded status path and its held escrow is released (Decision #194); approving the stage does the same for every ticket still held. Changes requested → **In progress** (escrow stays held). Dispute settled: a release → **Released** (the submission accepted, the ticket waiting for the client to move it on); a refund → **Refunded**, a split → **Released** (the share) and **Refunded** (the rest), either ending the ticket `cancelled`. | `ticket_status = 'in_review'` |
| **Released** | Escrow paid to the payee less the stage commission, worked out now from what this client had already released to this payee (`finance.fn_charge_escrow_fee`, `finance-model.md` §1.1); the client's service fee is earned by the platform. The payee's money then follows the §3.5 Fund state (`locked → pending → available`). Terminal for this escrow. A Pipeline approval locks the escrow for the ticket's NEXT required stage (the Chain Reaction, Decision #210), which starts **that** escrow's lifecycle — Funded, Needs funding, or Draft when the next stage's Fund on arrival is off. | Nobody (terminal). | — | `escrows.status = 'released'`; `payment_status` `released` (a completed ticket — every acceptance and stage approval completes the ticket first, #194) / `partially_released` (an earlier installment of a multi-stage ticket, or a payee removed mid-work) |
| **Refunded** | The held amount, the client's service fee included (or the fair exit's refund share, with the same proportion of the service fee), is back in the payer wallet; no fee is charged on a refund. Terminal for this escrow. | Nobody (terminal). The client may re-pool the ticket. | A re-pooled ticket starts again at **Draft**: every funding door funds a ticket that holds nothing, whatever its payment history (`projects.fn_payment_status_fundable`). | `escrows.status = 'refunded'`; `payment_status = 'refunded'` (Decision #338, ruling P2 (c); written by every refund path since Decision #605) |

**Rules.** (1) A claim never succeeds on an unheld ticket: `fn_hold_ticket_escrow` refuses with
`PF402` (`needs_funding` + reason + amount), and no path enters `claimed` / `in_progress` /
`in_review` from outside work without a held escrow (the gate on `trg_ticket_escrow_sync`, #165).
A hold is the price, its deadline bonus and the client's service fee in one debit, and a price below £5 is refused with the reason `below_minimum` (Decision #764).
(2) The money that funds a hold always comes from a wallet; a card payment tops the wallet up first
(Decision #125). (3) `Failed` is never terminal; `Released` and `Refunded` are terminal **per
escrow**, not per ticket. (4) A dispute is not a state of this machine (Decision #549): the escrow
stays held, or, for money already released, its clearing earnings `on_hold` (§3.5 Fund state), until the
dispute settles; while it stands the ticket's moves and claims are refused (`PD409`) and the board derives
a Disputed tag from the dispute row. (5) Nothing here is hard-deleted (§5.4). (6) **Released** and **Refunded** are
reached **exactly once** per escrow (Decision #188): every release, refund and fair-exit split locks
the escrow and flips it only while it is still `held`, so two concurrent settlements never pay or
refund twice. (7) **A workload report never moves money** (Decision #290): filing one suspends a
`claimed` / `in_progress` ticket as `reported_hidden` with its payee and its held escrow kept — the
escrow stays **Funded** — and the payee cannot lift the suspension. The suspended ticket still
counts toward the payee's $W_i$ load and caps, so a report cannot free capacity to claim more (audit
X4). Any of the client's reviewers raising the ticket's $W_i$ (`answer_workload_report`), the report
window lapsing, or an audit dismissing the report returns it to `in_progress`, or to `todo` when it
is on a project that carries money and holds no escrow (no hold, no work); approval, Fair Exit and the owner's removal of the payee settle it
as they settle any held ticket, and each closes the report `acknowledged` with nobody penalised. No
move lifts it, the client's included: it leaves Hidden only through its report or a settlement
(PM-WP5a). The lapse is the expiry sweep's (`projects-resolve-workload-reports`, every 15 minutes,
Decision #519): it penalises both sides (the client 2 on trust, the reporter 1 on ranking, each
lapsing in 90 days, Decision #597 (A)). The payee files through the ticket view's **Report workload**
(`projects.file_workload_report`).
(8) **A move is not a claim,
a cancellation or a report** (Decision #293). A claimed ticket is moved only by its payee, between
`todo`, `in_progress` and `in_review`, or by the client side rule (10) names, and that side not while it is `claimed` /
`in_progress` (#94). No move enters `claimed`, `cancelled` or `reported_hidden`, and none leaves
`reported_hidden` (PM-WP5a). A move into
`claimed` would restamp the claim, and the TTL refund above would then return the money for work
already delivered to the client (`projects.fn_assert_ticket_move`, called by `move_ticket` and by
the ticket guard for a direct statement). (9) **A claim takes only Ready work, by somebody hired on
its stage** (Decisions #338, #744): the ticket is Ready (`todo`). New is not open to claim: a
removal or a claim that lapsed unfunded returns a ticket there unfunded, and funding it promotes it
to Ready for the next freelancer. The claimant holds a live
seat (`assigned` / `accepted`, their own or an active team's) on the ticket's stage. Every routing
door asks for Ready work through `fn_assign_ticket_core`; nobody writes an assignee onto a ticket
directly, though the owner's removal still clears one. On a **Manual** stage (Decision #547) a
claim is also the acceptance of the client's pin: only the freelancer the ticket is pinned to may
make it, and until they do the pin binds nothing (no escrow, no claim window, no $W_i$). A pin is
a reservation, not a status: the ticket stays Ready, and the pin clears on a decline, when the
ticket leaves its stage or when the stage leaves Manual. (10) **An unclaimed ticket is moved only by
review authority and granted ticket managers** (#294), the set that may write it; a claimed one only
by its payee or, on the client's side, by the project's owner or a member of the paying business
holding `manage_projects` (`projects.fn_business_actor_can`; a narrowing of rule (8)'s "the
client", Decision #596 (a)), and the board drags nothing else (Decision #338, rulings P5 (a), (b)):
one rule, `projects.fn_assert_ticket_move`, mirrored by `ticketMoveAllowed` and stamped on each card
as `canMove` / `moveTargets` (PM-WP6, the truth table `supabase/probes/ticket_move_matrix.sql`). (11) **After a claim, a ticket's
due date changes only by agreement**: one side proposes, the other accepts (ruling P5 (c)); a
proposal moves one stage's `due_at`, or the date of a ticket dated only as a whole, and is made and
answered on the client's side by rule (10)'s claimed-ticket set (Decision #596 (b), (c)), through
`projects.propose_ticket_due_date` and `projects.answer_ticket_due_date` (PM-WP6). A claimed ticket's
`due_date` and every `required_stages[].due_at` are frozen to both sides; the accepted date is the one
write the freeze admits, and the ticket's own date stays derived from its stages (Decision #414). (12) **Removing the payee, or deleting the
ticket, before `in_progress` refunds the client in full**, as the claim TTL does; from
`in_progress`, the Fair Exit split applies to that ticket alone (ruling P2 (a)), through the
ticket-level door PM-WP4a built (`projects.fn_ticket_fair_exit_settle`, `repool` for a removal,
`archive` for a deletion), at the ticket's floor after its contest window (Decision #605). Every door
settles before it clears the assignee, so a write that would clear it over a bound, held escrow no
Fair Exit window owns is refused `55000` (`fn_ticket_escrow_sync`): nothing pays the payee 100 %.

**How it is built (#165).** One pure derivation, `deriveFundingState(ticket, escrow, inboundPayment)`
(`packages/backend/services/finance/funding-state.ts`, schema `FundingStatusSchema` in
`@projective/types/finance`), returns `{state, amountMinor, currency, amountLabel, canStart, nextAction,
reason}` and is stamped server-side on the board card (`BoardCard.funding`), each stage
(`BoardStageRef.funding`, a roll-up), the overview's assignments and roll-up, and the project detail —
so every surface reads one answer. `canStart` is true only in **Funded**. A pending card payment is
polled at `GET /api/finance/payments/[id]/status`. Notifications: a refused hold tells the client
(`escrow.needs_funding`, with the reason and amount); a hold tells the payee "Funded — you can start"
and the client (`escrow.funded`). Since Decision #197 a hold needs no payee: funding an
unclaimed ticket or a whole stage holds the escrow prepaid (`finance.escrows.payee_id` NULL) and the
claim binds it, so the former **Needs funding → Draft** edge is gone. A stage card payment covers every
unfunded ticket in its stage, so the board reads it as **Payment processing** for each of them. The Dev Context Switcher's **Funding
state** axis (`fundingState`) substitutes the rendered state.

### 3.7 Revision round lifecycle (per round)

A product domain lifecycle in the §3.5 sense (Decision #167), stored as
`projects.stage_revision_requests.status` under a CHECK. One row per round a client sends back; the
submission's own `stage_submissions.status` keeps its four states and the mapper below names them.

```text
(free round requested, allotment left)  ───────────────────────► Open
(round past the allotment — "Buy a revision") ─────────────────► Awaiting payment
Awaiting payment ──(Buy Now settles: escrow held on the ticket)─► Open
Awaiting payment ──(the submission is accepted or a free round opens)► Cancelled (terminal)
Open ──(the freelancer resubmits on the ticket)────────────────► Resolved (terminal)
```

| State | Meaning | Who can act | What unlocks the next state |
| :-- | :-- | :-- | :-- |
| **Awaiting payment** | A paid round is raised at the stage's frozen extra-round price; nothing has been sent back. The submission stays `pending_review`. | **Client side** (review authority): pay — from the wallet or by card straight from the review, or through the basket's `paid_revision` line (Decision #199) — or decide the submission instead. | Payment holds the round's escrow → **Open**. A verdict on the submission → **Cancelled**. |
| **Open** | The work is back with the freelancer (`revisions_requested`, ticket `in_progress`). A paid one is funded: "Paid revision, funded, you can start." | **Payee**: revise and resubmit. | `submit_deliverable` (or `send_submission_draft`) on the ticket → **Resolved** (`resolved_at` set; the new submission's `revision_of` names the one sent back). |
| **Resolved** | Revised work was resubmitted. Terminal. | Nobody. | — |
| **Cancelled** | A paid round abandoned before payment. Terminal; no money moved. | Nobody. | — |

**The cap.** A stage's free rounds are `project_stages.file_revisions_allowed` (`NULL` = unlimited;
copied from the blueprint and frozen on a blueprint engagement); `revisions_used` counts the free
rounds taken, inside `review_submission` under the stage's row lock. A round is free while the
allotment is unlimited, not used up, or the extra-round price is `0`; past it `review_submission`
refuses with `PR402 paid_revision_required` and the price. A bought round never consumes the
allotment. **Spelling:** the submission status is stored `revisions_requested` and spoken
`revision_requested` in Zod; the one mapper (`toSubmissionStatus`, `live-support.ts`) translates,
and the database spelling is kept (renaming it would touch the CHECK, the standing and nav-activity
functions and the seeds for no behaviour change).

**A submission never outlives its review.** `stage_submissions.status` (`NOT NULL`) leaves
`pending_review` by `review_submission`'s verdict — or, when the ticket **leaves Review** by a move,
`complete_ticket` or a stage settlement, by `trg_ticket_review_submission`: into Done
(`completed`) it becomes `accepted`, anywhere else `revisions_requested`, with `reviewed_by` /
`reviewed_at` stamped if unset (DL S4). Without it a ticket pulled out of Review left its delivery
"awaiting review" forever in the explorer and the card summary.

**An unsent draft is its submitter's** (Decision #338, ruling P5 (d)): only the submitter and the
active members of the team whose seat on the stage they work under see it until it is sent;
reviewers never read a draft — not through the table ("View submissions",
`projects.fn_shares_submitter_team`), not through realtime, and not in the explorer. A client
INSERT is a **Draft** with no send time and no review fields, on its ticket's current stage, by the
ticket's assignee or a member of that seat's team ("Insert own submissions"); **Sent** is only the
review door's (`submit_deliverable` · `send_submission_draft`). Every submission is numbered at
INSERT, drafts included (`trg_assign_submission_number`), and sending keeps the number; a draft
and its file links are one write (`projects.apply_write_batch`). PM-WP9.

### 3.8 Dispute lifecycle (per dispute)

A product domain lifecycle in the §3.5 sense (Decision #212), stored as `finance.disputes.status`
(the `dispute_status` enum). One row contests ONE held escrow, one digital product line whose sale
still clears, or a ticket's money on one stage (`subject_kind`, FBP DB21, PROJECTS EX2). Three doors
open one: a session attendee's **no-show claim** (`projects.claim_session_no_show`); a buyer's
**product report** (`finance.open_order_line_dispute`), which freezes the seller's clearing earnings,
opens straight in **Under review** (no room to audit) and is ruled release or refund, never split; and
either side's **ticket dispute** (`finance.open_ticket_dispute`, Decisions #548, #549): the client or
the freelancer, on the stage money held while the work is in review, or released into the pending
window (its clearing earnings frozen). It opens in **Awaiting response** with the 48-hour deadline,
inside which, and until a ruling, either side may offer the freelancer's share and the other may accept
it, which resolves the case at once with no operator (`finance.dispute_offers`). A payee contesting a
Fair Exit tier through the Evidence Vault (Decision #338, ruling P1) is the second: the exit holds each
escrow for a 48-hour contest window (`projects.fair_exit_windows`), and a contest inside it
(`projects.contest_fair_exit`) opens a ticket dispute on those escrows through the same body
(`finance.fn_raise_ticket_dispute`), the payee as claimant; the window then settles only with the case
(Decision #594; PM-WP4a). It is not the §3.1 `Disputed` build state and not a card chargeback (§3.5 Chargeback).
Canonical business text: `PRODUCT_SPEC.md` §Dispute Resolution (Evidence Vault, the 48-hour
cooling-off, the auditor, the session attendance audit) and §Session-Based B/D.

```text
(attendee reports a no-show, sitting started, seat escrow held) ───────────► Open
(buyer reports a downloaded product, sale clearing; earnings frozen) ───────► Under review
(either side disputes a ticket's stage money, held or clearing) ────────────► Awaiting response
Awaiting response | Under review ──(the other side accepts the standing offer)► Resolved — release | refund | split
Open ──(sitting ends: logs show the provider never joined in time)──────────► Resolved — refund
Open ──(sitting ends: both in a tracked room > 80 % of it — claim dismissed)► Resolved — release
Open ──(sitting ends: logs ambiguous or the room untracked)─────────────────► Awaiting response
Awaiting response ──(the provider responds with their account/evidence)────► Under review
Awaiting response ──(either party escalates)────────────────────────────────► Under review
Awaiting response ──(respond_by passes — 48 h, the auto-escalation)─────────► Under review
Open | Awaiting response | Under review ──(a platform operator rules)───────► Resolved — release | refund | split
Open | Awaiting response | Under review ──(the escrow settled on another path)► Resolved — as it settled
```

| State | Meaning | Who can act | What unlocks the next state |
| :-- | :-- | :-- | :-- |
| **Open** | The claim is raised and the seat's payment is held; the room's logs are not complete until the sitting ends. | **Either party**: add statements and evidence. **Operator**: rule. | The sitting ends → the attendance audit (`finance.fn_advance_dispute`, at once on a claim after the end, else the 15-minute sweep). |
| **Awaiting response** | The logs did not settle it, or a ticket dispute was raised. The respondent is asked to respond by `respond_by` (`dispute_response_hours`, 48; for a ticket case this is Phase 1, #548 ruling 4). | **Respondent** (the provider — owner or active team member; on a ticket case the other side from the one that raised it): respond. **Either party**: escalate; on a ticket case, offer the freelancer's share, or accept the other side's standing offer. **Operator**: rule. | The respondent's statement, an escalation, or the deadline (the sweep) → **Under review**; an accepted offer → a Resolved state. |
| **Under review** | A Projective auditor (an `ops.admin_users` operator) reviews the Evidence Vault from the operator desk (`/admin/disputes`). The payment stays held; on a ticket case an offer can still be made and accepted. Entering it stamps the review SLA `review_by` (`dispute_review_hours`, 72) — a target, never a transition: past it the case is **not** ruled; the sweep alerts ops and every operator (`dispute.review_overdue`, at most once a day) until somebody rules. | **Either party**: add evidence. **Operator**: rule. | `finance.resolve_dispute` → a Resolved state. Nothing else — not the SLA. |
| **Resolved — release** | The claim was dismissed (by the audit or the auditor): the provider is paid. A whole-cohort seat with sittings still ahead is NOT paid early — it follows its normal release after the last sitting. Terminal. | Nobody. | — |
| **Resolved — refund** | The claim was upheld: the payment went back to the attendee (a product report: what the buyer paid, from the seller's frozen earnings). Terminal. | Nobody. | — |
| **Resolved — split** | An auditor divided the payment: the provider's share (less the stage commission on it) and the rest refunded, with that proportion of the client's service fee. Terminal. | Nobody. | — |

**The audit's thresholds** (Decision #343, rulings C5 (b), (c)): a claim is dismissed only when both
were in a tracked room for **more than** 80 % of the sitting, measured as time actually in the room
rather than first join to last leave (Decision #383 (b)), and a participant with no "left" event is
not counted present to the end.

**Rules.** A dispute is **never deleted** and a resolved one is **final** — enforced by trigger for
every role (§5.4); statements and evidence are append-only, and an evidence file cannot be deleted
while its case is live. A ticket case's **Evidence Vault** (PROJECTS EX3, `finance.dispute_vaults`) is
frozen by the raise itself and has two states of its own, no more: **Pending** (the manifest and its
hash are fixed; the files' bytes are being copied) → **Ready** (every file copied, stamped once by the
dispute service as the service role). Neither its manifest nor its hash ever changes, and it is never
deleted. At most one live dispute per escrow. While a dispute is live the escrow is
not released by any path (`finance.fn_escrow_has_open_dispute`). The seat follows its money: a refund
ends it `cancelled`, a release or split `completed`, once nothing else is held on it. A provider
cannot open a no-show claim: an attendee who does not come is paid out to the provider anyway
(PRODUCT_SPEC §Session-Based C, Time Protection), so the provider's side of the lifecycle is the
response.

### 3.9 Feedback idea lifecycle (per idea)

A public feedback-board idea (`/feedback` and the `?feedback=open` drawer, Decision #272) moves on
the **§3.1 state-machine itself** — owner ruling (d), 2026-10-17 — not on a domain lifecycle of its
own, so no new status exists: the board stores the unified state and only its **label** differs.
Stored as `community.feedback_ideas.status` (a CHECK over the five values), with every move appended
to `community.feedback_status_events`. Canonical rules: `documentation/database/community/`.

| Stored state (§3.1) | Board label | Who sees it | Votes |
| :-- | :-- | :-- | :-- |
| **Backlog** | Under review | Its author and platform operators only | Open (the author's own vote is cast with it) |
| **Ready / Refined** | Planned | Everyone, guests included | Open |
| **In Progress** | In progress | Everyone | Open |
| **Complete** | Shipped | Everyone | Closed |
| **Archived** | — (never listed) | Platform operators only | Closed |

```text
(a signed-in person suggests an idea) ───────────────────────────────────────► Backlog
Backlog ──(an operator accepts it onto the roadmap — it becomes public)──────► Ready
Backlog ──(declined, a duplicate, or withdrawn)──────────────────────────────► Archived
Ready ──(work starts)────────────────────────────────────────────────────────► In Progress
Ready ──(sent back for review)───────────────────────────────────────────────► Backlog
In Progress ──(it ships)─────────────────────────────────────────────────────► Complete
In Progress ──(paused before shipping)───────────────────────────────────────► Ready
Ready | In Progress | Complete ──(retired)────────────────────────────────────► Archived
```

**Rules.** Draft, Claimed, Review and Disputed are not used — an idea has no owner to claim it and no
deliverable to review — so three moves have no §3.2 edge: Ready → In Progress (§3.2 goes through
Claimed), In Progress → Complete (through Review) and Ready → Backlog (none). The owner confirmed all three on 2026-10-18
(Decision #272 (l)): an idea carries its own edge set on the unified states. Only an operator (`ops.admin_users`) moves an idea, through
`community.set_feedback_idea_status`, and only along the moves above (`fn_feedback_move_legal`);
**Archived is terminal and non-reopenable**, and a shipped idea that regresses is a new idea. Nothing
is hard-deleted (§5.4): an idea refuses `DELETE`, and its history is append-only. Every move
notifies the author and everyone who voted (`feedback.status_changed`), never the operator who made
it. Content screening (Decision #148) is not built, so Backlog is the publication gate: a new idea is
public only once an operator moves it to Ready.

### 3.10 Review lifecycle (per review)

A review (Decisions #487, #486; PRODUCT_SPEC §Reputation 3) is a **domain lifecycle** (§3.5), not a
build-tracker state: `reviews.entity_reviews` carries no status column, only the timestamps below, and
the one derived flag `is_visible` (`withdrawn_at IS NULL AND hidden_at IS NULL AND revealed_at IS NOT
NULL`) that every reader and average obeys. Canonical rules: `documentation/database/reviews/`.

| State | Recorded as | Who moves it | Readers and averages |
| :-- | :-- | :-- | :-- |
| **Blind** | the row, with `window_closes_at` = anchor completion + 30 days and `revealed_at` NULL: an engagement review (either side's) waiting for the other side's | its author, through `reviews.submit_review`, once per (anchor, party, target) | read by its author alone; not counted; nobody told |
| **Submitted** (revealed) | `revealed_at`: at submit for a session or product review; on an engagement at the counterpart's submit or the window's close | the second side's submit (`fn_reveal` both), or the hourly `reviews-reveal` job | counted and shown; the target is told |
| **Edited** | `edited_at` | its author (`edit_review`), until the window closes or the target replies | counted and shown |
| **Withdrawn** | `withdrawn_at` | its author (`withdraw_review`), at any time | gone from every reader and average; kept |
| **Hidden** | `hidden_at`, `hidden_reason`, `hidden_by` | an operator (`hide_review`) | gone from every reader and average; kept |

The **reply** is a second track on the same row: none → **replied** (`reply_comment`, `replied_at`,
by whoever answers for the target, once) → **reply edited** (`reply_edited_at`, for 7 days). A reply
fixes the review: it can no longer be edited, only withdrawn.

```text
(the anchor completes: an engagement, a released seat, a sitting or a cohort membership)
   ──(within 30 days, a session's attendee writes it)─────────────────────────► Submitted
   ──(within 30 days, the client party or a provider writes an engagement's)──► Blind
Blind ──(the other side's review of its author arrives, or the window closes)──► Submitted
Blind ──(the author edits or withdraws; an operator hides it)── as below, still unread
Submitted ──(the author edits, window open, no reply yet)──────────────────────► Edited
Submitted | Edited ──(the author withdraws)────────────────────────────────────► Withdrawn
Submitted | Edited ──(an operator hides it)────────────────────────────────────► Hidden
Submitted | Edited ──(the target replies)── reply: none → replied (→ edited, 7 days)
```

**Rules.** Withdrawn and Hidden are terminal and never reopen: a party that withdrew a review does not
get a second one on the same anchor (`uq_entity_reviews_one_per_party` counts it). Nothing is
hard-deleted (§5.4). A 13–17 account never writes one. A product review waits for CK1's delivery
record. Each person is asked once per anchor (`review.reminder`, `reviews.review_reminders`), never
on the sitting's `review_asked_at`, which is Decision #383 R6's attendance question. A revealed
review of a client party moves its Client Trust Score (Decision #486 (B)), and so does its edit,
withdrawal or hiding.

---

### 3.11 Request to sell lifecycle (per request)

A product domain lifecycle in the §3.5 sense (MARKETPLACE SC7, Decision #493), stored as
`catalogue.sale_requests.status`. It is not a board state. Canonical business text: `PRODUCT_SPEC.md`
§Digital Marketplace & IP Governance 1, 3, 5; the royalty is `finance-model.md` §16.9.

```text
(the paid maker of a released exclusive_transfer or licensed_use stage asks) ──► Requested
(the paid maker of a released shared_ownership stage asks) ────────────────────► Approved (at once)
Requested ──(the client grants some or all of the files, ⚖️ grants switched on)──► Approved
Requested ──(the client declines, optionally saying why) ────────────────────────► Declined
Requested ──(the maker withdraws) ───────────────────────────────────────────────► Withdrawn
```

| State | Meaning | Who can act | What unlocks the next state |
| :-- | :-- | :-- | :-- |
| **Requested** | The maker asked to sell an asset made of named delivered files, for a royalty to the client. One open request per stage and maker. | **Client** (the person, or a business member holding `manage_projects`): grant or decline. **Maker**: withdraw. | The client's decision, or the maker's withdrawal. |
| **Approved** | Granted (or, for shared ownership, needing no grant): a draft product naming the request is minted for the maker, delivering only the granted files. Terminal. | **Maker**: price and publish the draft through the normal gate. | — |
| **Declined** | The client said no, as proposed. Terminal; the maker may ask again. | Nobody. | — |
| **Withdrawn** | The maker took it back. Terminal; the maker may ask again. | Nobody. | — |

⚖️ A grant is refused while `sale_grants_enabled` is off (counsel writes the licence it creates). A
13–17 account can neither ask nor grant. Nothing is deleted.

### 3.12 Transfer record lifecycle (per ticket escrow)

A legal domain lifecycle in the §3.5 sense (LEGAL LG4, Decisions #530, #643), stored as
`projects.ip_transfer_deeds.state`. It is not a board state. Canonical business text: `PRODUCT_SPEC.md`
§Identity, Taxes & Compliance 4. Code says "deed"; every reader-facing word is "Transfer record" until
counsel rules (#530 (d)).

```text
(a ticket escrow's last clearing row matures, none on hold or recovered by a lost dispute;
 or the zero-day credit pays it out at once) ──────────────────────────────► Requested
Requested ──(the issue job hashes the stored files, signs, and the database accepts it) ──► Issued
Requested ──(the job's claim finds the escrow did not finally release after all) ───────► Withdrawn
```

| State | Meaning | Who can act | What unlocks the next state |
| :-- | :-- | :-- | :-- |
| **Requested** | The escrow's money has finally cleared to its payee; one request per escrow, never for a refund, a lost dispute, a Fair Exit or a split ruling. Read by nobody. | **The `legal-issue-deeds` job** (service role). | Every stored file hashed and the signed payload matching the database. A failure keeps it here and retries after a backoff. |
| **Issued** | Signed and final: the files with their hashes, the project, both parties, the IP setting as at issue, the deed version and the maker's acceptance by reference. Terminal; it never changes. | **Its parties** read it, its PDF and its signed JSON; **anyone** checks its address and hash at `/legal/verify`. | — |
| **Withdrawn** | The claim found the escrow had not finally released (a split settled at the zero-day credit). Terminal; never issued. | Nobody. | — |

A 13–17 account never reads one. Nothing is deleted, and an issued or withdrawn record never changes
(`projects.trg_ip_transfer_deeds_guard`). The record is HOLD under an account erasure.

### 3.13 Audit pack lifecycle (per request)

A legal domain lifecycle in the §3.5 sense (LEGAL LG5, Decisions #530 (B), #646), stored as
`projects.audit_packs.status`, on the data export's pattern (#450). It is not a board state. Canonical
business text: `PRODUCT_SPEC.md` §Identity, Taxes & Compliance 4 (who gets which pack).

```text
(a party requests one at /legal/workspace/audit-packs, or an operator for a dispute) ──► Pending
Pending ──(the legal-audit-packs job claims it) ──────────────────────────────────────────► Building
Building ──(every part read, the manifest signed, the ZIP stored) ─────────────────────────► Ready
Building ──(the build throws, attempts left) ───────────────────────────────────────────────► Pending
Pending / Building ──(three attempts used, too large, or the account erased) ───────────────► Failed
Ready ──(7 days on, or an erasure, and the job has removed the archive) ────────────────────► Expired
```

| State | Meaning | Who can act | What unlocks the next state |
| :-- | :-- | :-- | :-- |
| **Pending** | Filed: one open per requester and project, one a day. | **The job** (service role). | A claim. |
| **Building** | Claimed; its parts are being read, as its side allows. | **The job.** | A settled ZIP, or a failure. |
| **Ready** | Stored for 7 days; its requester is told. | **Its requester** downloads it (still its party, never 13–17). | 7 days, or an erasure. |
| **Expired** | The archive removed; the row stays as the record. Terminal. | Nobody. | — |
| **Failed** | Out of attempts, too large to store, or overtaken by an erasure. Terminal; a new request may be filed. | Nobody. | — |

Nothing is deleted. A 13–17 account files none and downloads none.

### 3.14 Fee tax lifecycle (per platform fee)

A finance domain lifecycle in the §3.5 sense (LEGAL LG8, Decisions #626, #649), stored as
`finance.fee_taxes.state`; only while `platform_fee_tax_enabled` is on. Canonical text:
`finance-model.md` §9.2.

```text
(a money door earns a fee while the switch is on) ───────────────────────────────► Requested
Requested ──(Stripe Tax returns a tax inside the fee) ─────────────────────────────► Recorded
Requested ──(Stripe returns none: no registration, zero rated, a reverse charge) ───► Not due
Requested ──(the customer has no billing country) ─────────────────────────────────► Unlocated
```

| State | Meaning | Who can act | What unlocks the next state |
| :-- | :-- | :-- | :-- |
| **Requested** | The fee is earned; its tax is not yet known. | **The `finance-fee-tax` job.** | A calculation; a failure backs off and retries. |
| **Recorded** | The tax inside the fee is held to remit (`tax_payable`). Terminal. | **The owner** reads it on their fee statement. | — |
| **Not due** | No tax inside this fee. Terminal. | — | — |
| **Unlocated** | Nothing could be calculated. Terminal. | — | — |

A fee given back writes a reversal row through the same states, taking the charge's tax back pro
rata. Nothing is deleted, and no payout or balance ever changes.

## 4. Estimation & Capacity (Workload Intensity)

We estimate build work in the platform's own **Workload Intensity ($W_i$)** unit so the tracker and
the product speak the same language.

$$W_i = \text{Difficulty multiplier}$$

- **No category weight** (Decision #338, ruling P4): $W_i$ is a ticket's load, and its CREATE
  category no longer weights it — in the product or here. A build Story may still carry the category
  that best describes it as a label (a new component = _Create_; a refactor/infra = _Run_; a
  spike/audit = _Test_; docs/enablement = _Empower_).
- **Difficulty multiplier:** Low 0.5× · Standard 1.0× · High 2.0×. This is the bandwidth scale only;
  a ticket's PRICE reads the same intensity on its own scale (Low 0.75× · Standard 1.0× · High 1.5×,
  or a seller's tier prices — PRODUCT_SPEC §The Weighting Engine, Decision #414), and an estimate in
  $W_i$ never moves a price.
- **Caps:** a contributor's summed active $W_i$ is bounded per-initiative and globally, exactly as
  `projects.check_ticket_capacity` bounds a freelancer. Exceeding a cap blocks new claims until
  current work submits — no silent overload.
- **Rollup:** Story $W_i$ = Σ Task $W_i$; Feature = Σ Story; Epic = Σ Feature. Sprint capacity is a
  team-level $W_i$ budget.

---

## 5. Governance — Keeping This a Living Source of Truth

These rules make the difference between a document that decays and one that stays trustworthy. They
are enforced as **pull-request validation parameters** (see root [`CLAUDE.md`](../CLAUDE.md)).

### 5.1 The Same-Change Rule

Any change to lifecycle behavior — a new status, a new transition, a changed cap, a new evidence
requirement — **must** land in this file in the **same** change as the code/migration that
implements it. A lifecycle rule that exists only in code, a chat, or a commit message is
**undocumented and therefore not done.** This mirrors the business-rule discipline already enforced
in [`business/CLAUDE.md`](business/CLAUDE.md).

### 5.2 One vocabulary, enforced

New status names are **not** invented ad hoc. If a genuinely new state is needed, it is added here
first (with its transitions and its async/sync readings) and only then referenced in code, board
tooling, or the `projects` enums. Board columns must map 1:1 to §3.1 states — no bespoke columns.

### 5.3 Rollup, not restatement

This document defines _mechanics_. It must **not** restate feature definitions (those live in
`PRODUCT_SPEC.md`) or schema detail (that lives in [`database/`](database/README.md)). When a rule
here depends on a concrete number the product spec leaves abstract, cross-reference — don't fork the
number. (Cf. the flagged fee-percentage conflict tracked in `business/CLAUDE.md`.)

### 5.4 Nothing is hard-deleted

`Archived` is terminal but retained. Completed and disputed items are **evidence** — they feed the
Reliability-Index analogue we use to review our own delivery (velocity, accuracy, rework rate).
Never purge history; this parallels the product's immutable audit-log and Evidence-Vault principles.
One owner-approved carve-out: a stage or project room retired by a type switch to a Task or Session
is hard-deleted only when it carries no history at all, and is otherwise archived (`archived_at`) —
Decision #163 (§3.5 row "Stage / project room retirement").

**The carve-out, extended to tickets and stages** (Decision #338, ruling P2 (b); Decision #605). A
ticket or stage that was never claimed, funded or submitted against may be hard-deleted
(`projects.fn_ticket_has_history`, `fn_stage_has_history`); anything else archives: a ticket through
`tickets.archived_at` (cancelled, or completed, and terminal — `ck_tickets_archived_terminal`), a
stage through `project_stages.archived_at` with every ticket on it archived. Both settle their money
first, as §3.6 rule 12 says. A project is never hard-deleted (`archived` is its soft delete: it has no
DELETE policy), no client statement deletes a stage, a ticket or a calendar event (their policies are
SELECT, INSERT and UPDATE), and a calendar event is removed by cancelling and archiving it. The
backstops (`fn_ticket_delete_protocol`, `fn_stage_delete_cascade`) refuse a DELETE of anything with
history for every role. `ticket_history`, `ticket_workload_reports` and submissions stay with an
archived ticket, and every board reader leaves it out.

**Both entry points read the server's answer:** the board's right-click menu and the ticket view's
menu offer **Delete ticket** where the card's `deletable` flag is set (`projects.ticket_deletability`,
the TS mirror `ticketHasHistory` on the stub) and **Archive ticket** everywhere else; the door asks
the database again either way. The setup form's Remove asks the client to confirm an archive of a
touched stage before `projects.delete_stage` archives it.

### 5.5 Refinement cadence

- **Definition-of-Ready gate:** nothing enters `Ready/Refined` without a description, acceptance
  criteria, a $W_i$ estimate, and resolved dependencies. (Product parallel: the purchasing gate — no
  description, not claimable.)
- **Weekly refinement** promotes `Backlog` → `Ready` and re-estimates drift.
- **Stale-claim sweep:** any `Claimed` Task past its TTL with no `In Progress` transition
  auto-returns to `Ready` — no parking. (Product parallel: `fn_release_expired_claims`.)
- **Dispute SLA:** a `Disputed` item has a fixed cooling-off window for mutual resolution before it
  escalates to the owning Epic lead, mirroring the product's 48-hour Phase-1 dispute window.

### 5.6 Living-document audit

At each release cut, the Epic owners verify that every §3.1 state, §3.2 transition, and §4 weight in
this file still matches the shipped `projects` enums and RPCs. Drift found here is a release
blocker, not a backlog item.

---

## 6. Board Views (how the states render)

| View                 | Used for                                                        | State columns shown                                                  |
| :------------------- | :-------------------------------------------------------------- | :------------------------------------------------------------------- |
| **Kanban**           | Pipelines / async Task flow                                     | Backlog · Ready · Claimed · In Progress · Review · Complete          |
| **Timeline (Gantt)** | One-Off Features with a delivery date & Deadline-Bonus analogue | Stories laid on a time axis; state as bar fill                       |
| **Calendar**         | Session-Tasks                                                   | Scheduled slots; state via slot color (Claimed→Complete)             |
| **Global Workload**  | Per-contributor capacity                                        | Aggregated active $W_i$ vs. cap (Ready/In-Progress/Complete buckets) |

Column definitions are **frozen to §3.1** — see §5.2.

> **Product board vs this tracker (Decision #35, 2026-07-20).** The columns above are the states of
> **this dogfooding tracker**. The _product's_ Kanban — the client-facing board at
> `/projects/[id]/board` and the stage Tasks board — renders the canonical Postgres
> **`ticket_status`** enum, which is a distinct (shorter) vocabulary and MUST NOT be conflated with
> the tracker's states. The product board's five column ↔ `ticket_status` mapping is fixed (per
> `0121_kanban_sync.sql`), and the product relabels two of them for display: **New = `backlog`** ·
> **Ready = `todo`** · **In Progress = `in_progress`** (with `claimed` folded in — there is no
> separate Claimed _column_ on the product board) · **Review = `in_review`** · **Completed =
> `completed`**. `cancelled` and `reported_hidden` are card **overlays**, never columns. Both
> vocabularies still obey §5.2 (columns map 1:1 to a frozen state machine — no bespoke columns);
> they are simply two machines at two altitudes. A card's right-click **Move to** (Decision #409)
> asks for the same transition a drop does, through the same refusals, column locks and warnings.

---

## 7. Appendix — Worked example

> **Epic:** Escrow & Wallets → **Feature:** JIT ticket escrow → **Story:** "Freelancer claims a
> Ready ticket and escrow locks" ($W_i$ = High 2.0; category _Create_) → **Tasks:** `claim_ticket`
> RPC + advisory lock (async, In Progress → Review), `fn_release_expired_claims` sweep (async),
> "Escrow-lock design review with Finance" (sync Session-Task; closes on attendance +
> negative-consent window).
>
> When both async Tasks reach `Complete` and the Session-Task's window elapses, the Story rolls up
> to `Complete`; the Feature rolls up once all its Stories do. If code review deadlocks, the
> affected Task goes `Disputed`, freezing the Story's rollup until resolved.

---

_Related: [`PRODUCT_SPEC.md`](business/PRODUCT_SPEC.md) ·
[`SYSTEM_ARCHITECTURE.md`](architecture/SYSTEM_ARCHITECTURE.md) ·
[`design-system/DESIGN_SYSTEM.md`](design-system/DESIGN_SYSTEM.md) · root
[`CLAUDE.md`](../CLAUDE.md)_
