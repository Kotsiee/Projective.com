# PM Build Prompts — Claude Code Work Orders for Projects & Execution (Track P)

> **Status: WORK ORDERS, not binding.** Track **P** of
> [`FOUNDER_QUESTIONNAIRE.md`](FOUNDER_QUESTIONNAIRE.md) Part B §B.3: the stage guards, the money
> exits, workload, stage state, the dependency engine and the board's addresses. The prompts close
> the open findings of
> [`PROJECT_MANAGEMENT_COMPLETENESS_AUDIT.md`](PROJECT_MANAGEMENT_COMPLETENESS_AUDIT.md) (`F*`,
> `X*`, and the merged design log's `S*`, `C*`, `W*`, `D*`; "DL §n" is the audit's §n+8) under the
> owner's rulings on Decision #338 (#337 for the ghosting auto-approve). The USER_FLOWS PJ rows they
> move are mapped in [`PROJECTS_BUILD_PROMPTS.md`](../readiness/PROJECTS_BUILD_PROMPTS.md) §0.1.
>
> **Verified against code 2026-11-23 at `f2e25929`.** 3 open, 2 partly done, 15 done (§0 ledger).
> Runnable now: PM-P6, PM-WP5b and PM-WP6 (PM-WP5a has landed, #606).
>
> **This file holds open work only.** A session that runs a prompt prunes it here when it finishes
> (§1's closing duty; [`build-prompts.md`](../reference/build-prompts.md) §2).

Every prompt cites its evidence by finding ID and its ruling as `(Decision #338, ruling X)`, the
OWNER RULINGS on row #338 of `reference/decisions/decisions-122-126.md`. Paste each prompt into its
**own fresh session**, after the standard header (§1). A prompt marked **🧑 DECISION** stops at the
named question and puts it to a human, with the options and a recommendation; it still builds every
step the question does not touch. **Migrations are edited in place** (root `CLAUDE.md` §1): every
prompt names the category file to edit, and the only new migration file allowed is a trailing
`00000###_tables_fk_*.sql` for a true circular foreign key. The file:line cites inside the prompts
were last checked on 2026-11-19 at `e1ff027b`; re-check each one before you rely on it.

---

## 0. Run order & dependencies

### 0.0 Done

The Wave 0 rows' text is a line each in `FOUNDER_QUESTIONNAIRE.md` Part A
(`git show 667bfc41:documentation/architecture/FOUNDER_QUESTIONNAIRE.md`).

| ID      | What landed                                                                                            | Commit                    | Text at    |
| :------ | :----------------------------------------------------------------------------------------------------- | :------------------------ | :--------- |
| PM-WP1  | The claim-TTL sweep locks, re-checks, logs, notifies, re-arms a prepaid escrow, and runs every 15 min  | `07d853f6` (+ `b530a895`) | `f2e25929` |
| PM-WP2  | Seat lock guard, `fn_holds_live_seat`, capacity counts `reported_hidden` (X4, X8, W7); D12 is PM-WP6's | `3fcf2d54`                | `667bfc41` |
| PM-WP3  | W_i CHECK, unique submission number, stage delete detaches dependants; the D7 guard is PM-D7a's        | `3fcf2d54`                | `667bfc41` |
| PM-WP4a | Fair Exit pays at least the work's floor (stage clock), per stage, ticket or cancel; 48 h to contest   | `4d00df2d` (#602)         | `ed5ed72c` |
| PM-WP4b | Removal and deletion follow the work: refund before work, the Fair Exit floor after; history archives, never deletes | `6ea1c942` (#605)         | `e3e3bd37` |
| PM-WP5a | The workload report reaches the product: the doors granted, any reviewer answers, both sides penalised, a settlement closes it, no move lifts it; W_i difficulty-only | `b00e49b2` (#606)         | `bfc60d06` |
| PM-WP7  | `apply_write_batch` one-transaction writes; `move_ticket(…, p_expected_updated_at)`; S3 is PM-S3's     | `3fcf2d54`                | `667bfc41` |
| PM-WP8  | Type-absent views 303 from one table; the board's view is its URL; Copy link is `?tkv=tkt-…`           | `52bbb3b3` (#601)          | `df998764` |
| PM-WP9  | A draft is its submitter's and their team's (RLS, realtime, explorer); numbered at insert; `stg-`·handle·number | `17279158` (#604)        | `9f7c3e8b` |
| PM-WP10 | The projects row schemas in `@projective/types`, under the contract test                               | `4c9482a2`                | `667bfc41` |
| PM-WP11 | The projects design-gate hygiene                                                                       | `e30b4111`                | `667bfc41` |
| PM-WP13 | `deno task test:probes` and `test:probes:fresh`; no CI, since the repo has none                        | `f9c4fc31`                | `667bfc41` |
| PM-D7a  | Dependency and route guards; "the stage above" stored by id; the Chain Reaction asks seat and capacity | `eac7c0c2`                | `ff2156be` |
| PM-S3   | A stage's status derives from its work (§3.4 rollup, SQL twin, one truth table); stored one door-only  | `55334241` (#603)         | `5027f684` |
| PM-GH1  | The 14-day ghosting auto-approve: one Accept body, an hourly sweep, 7/13-day reminders, on `sent_at`   | `d40c108e` (#599)     | `35670a39` |

### 0.1 Readiness rows

[`PROJECTS_BUILD_PROMPTS.md`](../readiness/PROJECTS_BUILD_PROMPTS.md) §0.1 maps every USER_FLOWS PJ
row to its prompt and says when it flips. Each prompt below ends with a **READINESS** line naming
the rows its session updates (§1's readiness duty).

### 0.2 Order

| Phase                                              | Prompts                          | Why this order                                                                                                                                                                                                                                                                                                                                                                             |
| :------------------------------------------------- | :------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1 — Guards**                                     | D7a ✅ (#593)                    | The DL §2 cycle guard, which both answers to D7 needed, and the Chain Reaction's capacity and seat check. Landed; S3 and D7b no longer wait on it.                                                                                                                                                                                                                                                                 |
| **2 — Money exits (the money lane)**               | GH1 ✅ (#599) → WP4a ✅ (#602) → WP4b ✅ (#605) | They took turns in [`FINANCE_BUILD_PROMPTS.md`](FINANCE_BUILD_PROMPTS.md) §0.1's serial SQL lane, never beside a prompt that held `00001200` or `00001240`. All three have landed (#599, #602, #605; DB6 ran first, #532): WP4b settles a removal or a deletion through WP4a's ticket-level door. |
| **3 — Workload & reliability**                     | WP5a ✅ (#606) → WP5b             | WP5a has landed (#606): a settlement closes its report, and no move lifts a suspension. WP5b measures delivery from `stage_submissions.sent_at` (DB13's column, GH1's clock) and WP4a's stage clock.                                                                                                                                                                                                                                                           |
| **4 — Price, stage state & the dependency engine** | P6 (partly); S3 ✅ (#603) → D7b  | P6 no longer edits `00001200`, so it left the money lane for the second SQL slot. S3 landed (#603): a stage's display status derives from its work. D7b follows D7a (the guard, landed), P6 (each stage's own price) and GH1 (`00001150`, landed: #599).                                                                                                                                                                     |
| **5 — Board & addresses**                          | WP8 ✅ (#601) → WP9 ✅ (#604); WP6 (partly) | WP8 and WP9 have landed (#601, #604): a view a type does not answer is a 303, and a submission's address is its stage, handle and number. WP6's wait on WP5a is met (#606, `00001110`); O·WP5b and O·WP6 follow WP6.                                                                                                               |
| **Last**                                           | Z1                               | The docs sweep and the audit's Status column.                                                                                                                                                                                                                                                                                                                                              |

### 0.3 Cross-track waits

| Prompt                                      | Waits for                                | Why                                                                                                                                                                                                                                                                                                                                |
| :------------------------------------------ | :--------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O·WP5b, O·WP6                               | WP6                                      | WP6 owns the move matrix end to end (RED L-03): the SQL rule, its TS mirror in `board.ts` with the parity test, and the board's `canMove` flag. O·WP5b (`fn_is_work_status`, `00001110` / `00001140`) and O·WP6 (claimable, the funding rollup, walletCovers) share its files and reuse its rule.                                  |
| M·search (the load and reliability weights) | WP5b                                     | finance-model §16.7's "Load and reliability" row needs the efficiency terms; ranking reads them as one 0–1 composite at this track's Standing weights and baseline (#587)                                                                                                                                                          |
| T·P2 hardening triggers                     | WP4b ✅ (#605)                            | they touch ticket text (B.3); WP4b has landed, so the wait is met                                                                                                                                                                                                                                                                  |
| I·IW-M13                                    | every SQL prompt here                    | it touches the project readers (B.3)                                                                                                                                                                                                                                                                                               |
| F·N4 (the deadline bonus, ruling M7)        | WP6                                      | the bonus keys on a ticket's due date, which after WP6 changes only by agreement. A Fair Exit already refunds a held bonus fee-free when its escrow settles (DB13's `finance.tg_escrow_bonus_exit`, #602 (f)).                                                                                                                     |

### 0.4 These cannot run in parallel (same files)

The §B.0 hot files:

- `00001240` (finance money) and `00001200`: no open prompt here (WP4b landed, #605).
- `00005060` (jobs): D7b. It owns it only while it runs,
  and never beside an F, M, C, T, OPS or PROJECTS prompt that adds a job.
- `00002510` (grants): WP6 and D7b. One writer at a time across every track.
- `features/devtools` + `apps/web/utils/dev-seam.ts`: WP5b, WP6 and D7b,
  beside FBP SV4 and UI3, SBP S4 and S6, and IDG F6.
- `00001155` (sessions), `00001020` (workspaces), `00001060` (erasure), `00001300` (comms),
  `stripe-webhook.ts` + `00001230`, and `live-wallet.ts` / `wallet-scope.ts`: no prompt here touches
  them. A session that finds it must stops and says so.

Shared beyond §B.0: `00005001` platform params (WP5b); `00005010` notification catalogue
(WP6, D7b; M's notify engine);
`packages/backend/services/finance/funding-state.ts` (the finance track). PROJECTS §0.2's
hot-file table lists that file's writers of the same files.

Inside this track:

- `00000015`: WP5b, D7b, WP6.
- `00001150`: P6's callers, D7b.
- `00001130`: D7b.
- `00001120`: P6, D7b, WP6.
- `00001110`: WP6.
- `00001140`: D7b.
- `00001100`: D7b. `00001850`: WP5b.
- The board files (`packages/types/projects/board.ts`, `live-board.ts`, `ProjectBoard.island.tsx`,
  `board-state.ts`): P6, D7b and WP6; O·WP6 follows WP6. `00001110` and
  `00001140` are also O·WP5b's, which follows WP6 too.
- `ProjectBackendService.ts`: WP6. `live-writes.ts`: P6 and D7b.

### 0.5 Open decisions (🧑)

The prompts stop at these. #4 (#344 (e)) is ruled by #598; #8 and #10 were ruled by #596 (PM-WP6,
2026-11-28); #2 (#344 (d)) and #9, PM-D7a's, by #593 (Option A: "the stage above" is stored by id;
the Chain Reaction onto a stage its assignee cannot take enters it unassigned and claimable).
(#1, the CREATE category label, was ruled by #416 and #417; #3, how a
Fair Exit contest holds money, by #594: a 48-hour contest window, on a project cancel too; PM-WP4a built it, #602.)

| #  | Question                                                                                                                                                                                                                                                                                | Stops         | Recommendation                                                                              |
| :- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------ | :------------------------------------------------------------------------------------------ |
| 7  | A negative delay, and a predecessor that never completes                                                                                                                                                                                                                                | D7b steps 4–5 | Open before the predecessor's deadline; a manual open door                                  |

#5 and #6, the workload-report penalties and the delivery-efficiency inputs, were ruled by #597
(PM-WP5a, PM-WP5b, 2026-11-28): 2 / 1 / 3 lapsing after 90 days, an optional estimate at claim,
and every Standing weight a dial with the new terms at 0.

The other items still open touch no prompt here: the FX
conversion margin (#337 M5), the fee an Agency's contract rate applies to (#252), and every ⚖️ item.

### 0.6 Roadmap — no build prompt

- **Round robin and parallel stream** (DL D6, audit X6; ruling P3: **Planned**). `open_pull` and
  manual assignment ship (PROJECTS ST3, Decision #547: the client pins, the freelancer accepts by
  claiming). When the Agency tier needs team fairness: grant `auto_assign_round_robin` and
  `assign_parallel_stream` (each already checks `can_review_project`), lift
  `set_stage_assignment_mode`'s `feature_not_supported` refusal of them, add them to
  `ShippingAssignmentMode` and the inspector's Routing control with their Dev axis, and lift
  PRODUCT_SPEC's Planned markers.
- **The Global Workload Kanban** (DL D15; ruling P3: **Planned**): a read-only board over
  `check_ticket_capacity`'s sums and `get_workload_capacity`, on `@projective/ui/kanban`.
- **Kanban column windowing** (DL D8; ruling P3: keep the DOM). Measure first; Z1 records the
  largest seeded column. Window inside `@projective/ui/kanban` once a column passes the threshold,
  so every board inherits it.
- **The project-manager freelancer** (ruling P5 (b)): a **Planned** persona, not yet specified. When
  specified, it joins the client side of the move rule through an explicit permission, with its Dev
  axis.
- **Found here, outside track P's rulings:** W8, a moderator's verdict and the client's "keep"
  answer on a workload report (PRODUCT_SPEC §Dispute Mechanism 4), now PROJECTS EX4's appeal; the
  Reliability Index's other inputs (completion, reviews, dispute-free rate, $W_i$ reliability,
  tenure), which only the seeds write; and the `fixed_date` and `on_hire_confirmed` start triggers,
  which drive nothing (PM-D7b takes them only on the owner's word).

---

## 1. Standard header — paste above EVERY prompt

```text
You are working in the Projective monorepo (Deno 2.x; apps/web Fresh 2 + Vite + Preact islands
with @preact/signals; packages/ui the pure-CSS BEM design system @projective/ui; packages/types the
Zod SSOT @projective/types; packages/backend fat services @server/services/*; supabase/migrations
Postgres with RLS everywhere; Stripe Separate Charges & Transfers).

Before writing code:
  1. Read the root CLAUDE.md and every sub-directory CLAUDE.md on the paths you touch (at least
     documentation/CLAUDE.md, packages/ui/CLAUDE.md, and documentation/database/CLAUDE.md when SQL
     changes), then documentation/reference/guardrails.md and pr-checklist.md.
  2. Read documentation/architecture/PROJECT_MANAGEMENT_COMPLETENESS_AUDIT.md (the finding IDs
     cited below; "DL §n" is its §n+8), the OWNER RULINGS on Decision #338 (grep -n '^| 338 |'
     documentation/reference/decisions/decisions-122-126.md), FOUNDER_QUESTIONNAIRE.md Part C (the
     ruling table), PM_BUILD_PROMPTS.md §0 and PROJECTS_BUILD_PROMPTS.md §0.2 (the run order and
     hot files across the PJ path). If you touch 00001200, 00001240, 00000017 or 00001210, read
     FINANCE_BUILD_PROMPTS.md §0.1 first: its serial SQL lane decides when you run.
  3. Grep documentation/reference/decisions/README.md for the surface you touch and read the
     decision files it names. At minimum read #10, #61, #88, #94, #144, #163, #165, #188, #191,
     #197, #198, #210, #212, #213, #290, #291, #293, #294 and #341 (n).
  4. Read PRODUCT_SPEC.md (Resource Allocation & Ticketing; Stage Management; Escrow),
     PRODUCT_MANAGEMENT.md §3.4-§3.8 and §5.4, documentation/flows/Projects.md, finance-model.md §3
     and §8, and documentation/database/projects/{Tables,Functions,Policies}.md for the objects you
     change.
  5. The file:line cites below were checked at main @ e1ff027b on 2026-11-19. Re-check each one
     against the current tree; report any premise that no longer holds, never work around it.

Hard rules (merge gates; reject your own diff if any of these fails):
  Money
  - Integer minor units; the fee falls on the earned share only. Every escrow moves through its
    finance door (fn_hold_ticket_escrow, fn_release_ticket_escrow, fn_refund_ticket_escrow,
    fn_fair_exit_release). Never UPDATE finance.escrows or finance.wallets directly.
  - No hold, no work (#165). Released and Refunded are reached exactly once per escrow (#188): lock
    the escrow, and flip it only while it is still held.
  - Never drop columns/FKs of escrows, wallets or project_stages without asking me.
  SSOT & architecture
  - Migrations are consolidated and EDITED IN PLACE (supabase/migrations/vvvvtooo_type_purpose.sql).
    Never append ALTER TABLE ADD COLUMN / ALTER TYPE ADD VALUE patches or a new "fix" file. Each
    statement goes in its category file: 0 enums/tables · 1 functions/triggers · 2 policies/grants
    · 3 views · 4 indexes · 5 seed (incl. 00005060 scheduled jobs, 00005010 notification types,
    00005001 platform params).
  - SECURITY DEFINER functions pin search_path = '' and schema-qualify every name. Function
    EXECUTE is deny-by-default (#477): grant each callable function by name in 00002510.
  - A schema change lands with its Zod row schema (packages/types/projects/rows.ts; the contract
    test projects-tables.contract.test.ts stays green) and documentation/database/* in the SAME
    change. A lifecycle change updates documentation/PRODUCT_MANAGEMENT.md; a business rule updates
    PRODUCT_SPEC.md or finance-model.md. When you build a rule marked **Not built yet** (Decision
    #NNN, ruling X), remove that marker in the same change.
  - Thin routes (apps/web/routes/api/projects/*): HTTP parse + Zod + auth guard ONLY. Logic lives
    in packages/backend/services/projects/* and returns ServiceResult<T> (#10). The stub path uses
    the same pure predicates as the live one (stub-parity.test.ts).
  - Authority lives in the SQL door (can_review_project, is_ticket_manager,
    fn_assert_business_actor, fn_assert_ticket_move); the service mirrors it only to decide what to
    offer. Pure rules are mirrored in TS with a SQL parity test; state-dependent rules reach the
    client as server DTO flags; never a permissive client on a money path (Decision #338, ruling
    P5 (e); #341 (n)).
  - Route slugs are prj-/stg-/tkt-; uuids do not route (#88). A Response returned from a
    define.page component is dead code: return redirects from define.handlers (#61).
  - Islands never import Supabase or @server/*; they fetch /api/*. Signal-first; no useState;
    useEffect only for external DOM/browser APIs. Path aliases only; folders components/ islands/
    styles/ hooks/ wrappers/ types/ core/; no src/. JSDoc on exports; // #region [Name] …
    // #endregion; no meta-comments.
  UI (DESIGN_SYSTEM.md; root CLAUDE.md §3)
  - Token-only pure CSS + strict BEM: no literal colour, radius, duration, shadow or weight; no
    inline style= except packages/ui styleVars().
  - Anti-tag: metadata (dates, a floor's basis, who proposed what) is MetaLine --text-secondary
    middot text; a Tag only for a lifecycle status. Headings never reach --fw-bold. Every amount,
    date, percentage and countdown is tabular-nums.
  - Button matrix (#157): one filled button per decision region; money movement tier 1; workflow
    commits tier 3; utilities tier 4; text tier 5. Press = transform: scale(), removed under BOTH
    reduced-motion channels.
  - One dialog at a time, replaced in place; a bottom sheet on mobile. A control that renders must
    do something (§3.11): a control whose engine is not running opens LockedDialog with its reason.
  - A new or changed packages/ui component updates the DESIGN_SYSTEM.md §C.1 roster in the same
    change.
  Product
  - Every new simulatable axis (persona, role, capability gate, lifecycle state, data-dev-* flag)
    gets its Dev Context Switcher control in the same change: DevOverrides + DEV_DEFAULTS, DevOption
    list, DevContextPanel control, reflect() set AND delete (apps/web/features/devtools/, seam
    apps/web/utils/dev-seam.ts).
  - No bespoke statuses. Nothing is hard-deleted except a ticket or stage never claimed, funded or
    submitted against (Decision #338, ruling P2 (b)); everything else archives.
  - A NEW contradiction between source docs: do not pick a side. Add a decision row (the newest
    documentation/reference/decisions/decisions-*.md + a README index line) and ask me.

Verification: reproduce the defect first (a SQL probe under supabase/probes/ wrapped in
BEGIN … ROLLBACK, or a Deno unit test), then fix it.
  - SQL: there is ONE local Supabase DB. At most 2 SQL sessions run at once, on disjoint migration
    files; announce every `deno task db:reset` to the concurrent sessions before you run it.
    Iterate with `deno task test:probes`, and finish with your own clean
    `deno task test:probes:fresh` (a reset, then every probe, committing ones included). A probe
    that COMMITS follows supabase/probes/seat_fill_concurrency.sql: it refuses the shared database
    unless probe.allow_commit is on, and it runs in the --disposable pass.
  - Then `deno task check`, `deno task lint`, `deno task test:unit`, and `deno fmt` on the files you
    touched only (never a directory). Four theme-engine.test.ts failures are pre-existing (Decision
    #96(a)). Docs are CRLF in the working tree: edit them with the Edit tool or a
    newline-preserving script, never sed.
  - UI: run `deno task dev` (or dev:mock), sign in as the seeded personas
    (documentation/database/Seed.md), and capture screenshots at 1440, 900 and 390 px in light,
    dark, data-contrast="high" and data-motion="reduced".
This checkout is shared with other sessions: never switch branch, never stash, stage only your own
hunks. Commit on the branch you were given with a clear message; do not open a PR unless I ask.

READINESS (Decision #444): in the same change, update documentation/readiness/USER_FLOWS.md for the
rows your prompt's READINESS line names (Status and "What's missing", with evidence naming your
commit and decision), recompute the PJ cluster line, the Scoreboard's three tier rows and the
"Critical flows not yet ✅" list, and add one §Score history line. Update the PRD- rows it names in
documentation/readiness/PRODUCTION_READINESS.md the same way. Use 🟡 when a hosted or human step is
left, and name it; never flip a row on a test you did not run. Other sessions edit these files:
re-read right before you edit, and change only your rows and the computed lines.

When you finish, do the closing duty (documentation/reference/build-prompts.md §2) in the same
commit as the work:
  - In documentation/architecture/PM_BUILD_PROMPTS.md: a done prompt leaves the file. Delete its
    section and add its row to §0's Done ledger (ID · what landed · commit · text at <commit>^). A
    partly done prompt keeps only its open steps, with their numbers unchanged, under one rewritten
    Status line. A ruled 🧑 stop becomes the ruled step, with its decision number.
  - Treat any step you built for another prompt the same way, in the file that holds it.
  - Run git grep -n "<ID>" documentation/ and update every place that still calls it open: the
    PRODUCTION_READINESS / USER_FLOWS Track cells, the audit's Status column, other prompts' waits,
    and this file's row in documentation/reference/build-prompts.md §3.
  - If the file has no prompts left, delete it, log it in build-prompts.md §4 and repoint its links.
```

---

## 2. Phase 1 — Guards

PM-D7a landed (§0.0 ledger, Decision #593); nothing in this phase is open.

---

## 3. Phase 2 — Money exits

PM-WP4a landed (§0.0 ledger, Decision #602).

### PM-P6 — Every stage holds escrow at its own price

> **Status 2026-11-28:** step 1 is reproduced (rolled back, Decision #598 (1)) and the 🧑 is ruled
> (Decision #598: Option B, a ticket carries no price of its own). Step 2's single pricing function
> landed with #414 (`44382c08`). Steps 2–4 are open; the owner ruled that this prompt waits for a
> second-slot SQL turn (PM-GH1 has landed, #599, and never edited `00001120`).

```text
PROMPT PM-P6: Every stage holds escrow at its own price

ROLE: Postgres engineer.

CONTEXT: DL S11 (its second half); audit X13; #338 flag (k) (Decision #338, ruling P6: "per stage —
each stage holds escrow at its own price"); Decision #598 (RULES #344 (e), Option B). Since #414 one
function prices every hold: projects.fn_ticket_stage_price (00001120:31-79), called from
00001200:961 and :1300; 00001150:727, :850, :864, :873, :1209 and :2308; 00001210:2124;
00001230:374; 00001240:3021; 00001250:128, :177 and :243; 00001175:244; and 00001120:245 and :393
(cites at 8d00b3b1). Its base (:48) is still COALESCE(p_ticket_price, p_stage.unit_price_cents), so
tickets.unit_price_cents overrides every stage price in its Chain Reaction. No product path sets a
ticket price that differs from its stages': the composer has no price field, and
resolveTicketStages (live-writes.ts:2537-2593) writes the stages' shared rate, else NULL; only a
direct PostgREST write by a ticket manager can (#598 (3)). The board's "ticket rate wins"
(live-board.ts:876-878) feeds the TS mirror stageCostCents (packages/types/projects/board.ts:180),
and live-basket.ts:793 and funding-state.ts read the column too. The probe intensity_pricing.sql
exists. A live reservation (#430) keeps the price it was bought at: never reprice one (ruled #556
(c); stage_funding_prepaid.sql §10 pins the rule, so keep it green). Second SQL slot, not the money
lane.

RULED (Decision #598, 2026-11-28): what a ticket-level price still means (was PM §0.5 #4; #344
(e)). PRODUCT_SPEC.md:2030-2033 (ruling P6) says a price set on the ticket never overrides the
stages it passes through; PRODUCT_SPEC.md:3009-3011 (Purchase Methods, as built) holds a ticket "at
its own price (else its stage's)". The owner chose Option B, over a ticket price on a one-stage
ticket only (A) and on its first stage only (C): a ticket carries no price of its own, and every
hold is at its stage's price under the intensity terms as built. tickets.unit_price_cents stays (the
Additive Rule) and prices nothing. The run order is ruled too (#598 ruling 2): this prompt waits for
a second-slot SQL turn (PM-GH1 has landed, #599).

FILES:
  - supabase/migrations/00001120_functions_projects_ticket_lifecycle.sql (fn_ticket_stage_price's
    base, :48, and its stage-less branch, :45-47; get_ticket_finance's installments, :393, follow
    through the function)
  - grep the migrations for COALESCE(t.unit_price_cents and COALESCE(tk.unit_price_cents to catch
    any copy that bypasses the function (none at 8d00b3b1)
  - packages/types/projects/board.ts (stageCostCents :180, the pure mirror) + a parity test against
    a SQL probe (ruling P5 (e))
  - packages/backend/services/projects/live-board.ts (:876-878, and the funding override at :1396),
    live-writes.ts (resolveTicketStages :2537-2593), finance/live-basket.ts (:793) and
    finance/funding-state.ts
  - supabase/probes/stage_own_price.sql (new), or extend intensity_pricing.sql; chain_reaction.sql
    (its fixture, #598 (a))
  - supabase/seeds/06_projects.sql (the tickets' unit_price_cents: clear them, or leave them inert)

STEPS:
  2. fn_ticket_stage_price stays the one pricing rule. Its base becomes the stage's
     unit_price_cents, and it no longer reads p_ticket_price for a real stage (keep the signature,
     so no caller changes); the intensity terms are unchanged. Its stage-less branch (:45-47, today
     RETURN p_ticket_price) answers NULL: a ticket off any stage has no price; check that each
     caller reads NULL as unpriced. Re-fixture chain_reaction.sql (#598 (a)): case A sizes the payer
     wallet to the next stage's own price, and case B refuses the hold without a ticket price (the
     stage's price above the wallet). Prove a live reservation is never repriced. Write
     stage_own_price.sql red before the fix: a two-stage ticket priced 50 000 on stages priced
     30 000 and 80 000 holds stage two at 50 000 today (reproduced, #598 (1)).
  3. resolveTicketStages writes unit_price_cents NULL, and every TS reader prices from the stage
     (the board's rate, live-basket.ts, funding-state.ts); the parity test pins stageCostCents to
     the SQL rule, and the mirror serves display only. The claimed-terms freeze is unchanged.
  4. The seeds load (deno task db:reset), and tkt-rj58w3hrg2's next stage is held at its own
     1 600 000 or waits Needs funding.

SAME CHANGE: database/projects/Functions.md. PRODUCT_SPEC.md:2030-2033 loses its **Not built yet**,
and :3009-3011 says "at its stage's price". PRODUCT_MANAGEMENT.md §3.6 loses its marker (:577-578).
flows/Projects.md §4.5 follows if it states the rule. No schema change; no Dev axis.

DB LANE: one local DB. At most 2 SQL sessions run at once, on disjoint migration files; announce
each `deno task db:reset`. Run probes with `deno task test:probes` while you iterate, and finish
with your own clean `deno task test:probes:fresh`.

ACCEPTANCE: stage_own_price.sql holds stage two at 80 000, a one-stage ticket at its stage's price
whatever its own column says, and a live reservation at its bought price; chain_reaction.sql,
stage_funding_prepaid.sql and finance_invariants.sql pass; the parity test is green.

READINESS: PJ-29 → ✅ (PM-D7a's half landed, #593); PJ-22's note clears.
```

---

## 4. Phase 3 — Workload & reliability

### PM-WP5b — The Reliability Index measures delivery efficiency

> **Status 2026-11-28:** both 🧑 inputs were ruled (#597 (B), (C)), and step 4 and step 5 are now
> buildable. Nothing is built. Its waits are met: PM-WP5a (#606) and PM-GH1 (#599) have landed.

```text
PROMPT PM-WP5b: The Reliability Index measures how efficiently someone delivers

ROLE: Postgres + backend engineer (org standing).

CONTEXT: Decision #338, ruling P4: two numbers. W_i stays the per-ticket load. The owner's
data-based measure (estimated against actual time, the client's requested deadline against
delivery, the slow-down across concurrent projects) extends the Reliability Index, at a baseline
until enough data exists, and both weigh heavily in search. DL D9 and W9 were rejected in its
favour. PRODUCT_SPEC.md:2766-2773; finance-model.md §16.3 (:758-762). Verified 2026-10-30: nothing
in the product writes org.entity_standing's inputs or calls org.fn_recompute_standing (only
supabase/seeds/11_standing.sql does), and its weights are literals (00001030:69-77) although §16.3
calls them dials. So the efficiency terms need their data AND a recompute. "Deadline adherence" is
the on-time input that already exists (on_time_rate, 25 points): make it real rather than adding a
twin (rollup, not restatement). It follows PM-WP5a (landed, #606; PM-GH1 has landed, #599; it reads `stage_submissions.sent_at`, DB13's column and GH1's clock).
Cross-track: M·search's "Load and reliability" weights (finance-model §16.7) wait for it. They
are ruled (COMMS SR4, Decision #587): workload 1.50, reliability_efficiency 1.75. Ranking reads
the efficiency terms as one 0..1 composite per subject, at the weights (b) sets and with this
prompt's baseline, so expose it (or the weighted terms) on org.entity_standing where SR4 can read
it.

RULED — the two inputs (Decision #597 (B), (C), 2026-11-28; was PM §0.5 #6). Build every step.
  (a) The estimate is an optional date at claim, tickets.estimated_delivery_at. claim_ticket
      (00001120) takes it as an optional argument, and it must fall after the claim. The client
      sees it. After the claim it changes only through PM-WP6's agreement door, so until PM-WP6
      lands it is fixed at claim. A ticket claimed with no estimate counts neither way.
  (b) Every Standing weight is a security.platform_params dial, defaulting to today's literals
      (25/25/20/15/10/5). The two new terms start at weight 0, so no score moves. The minimum
      history is 5 delivered tickets. Below it, a term (deadline adherence included) reads the
      platform median of the subjects that have that much history, 0.5 when there are none. These
      weights also set search's efficiency composite, so at 0 ranking reads on-time delivery alone
      (#587 (a)). Before step 5, ask the owner how a raised weight keeps the 100-point total
      (#597 flag (c)): another weight falls, or the sum is divided by the weights' total.

FILES:
  - supabase/migrations/00000011_tables_org.sql (entity_standing: load_resilience,
    estimate_accuracy, delivery_samples, in place)
  - supabase/migrations/00001030_functions_org_standing.sql (fn_recompute_standing :44;
    fn_refresh_delivery_inputs new)
  - supabase/migrations/00001850_triggers_projects_tickets.sql (the recompute trigger)
  - supabase/migrations/00005001_seed_platform_params.sql (the dials, per (b))
  - supabase/migrations/00000015_tables_projects.sql (estimated_delivery_at, per (a))
  - supabase/migrations/00001120_functions_projects_ticket_lifecycle.sql (claim_ticket's optional
    estimate, per (a)) and the claim dialog
  - packages/types (the entity_standing row schema; projects rows.ts per the rulings)
  - packages/backend/services/finance/wallet-standing.ts (:19-25, the weights it restates) and the
    profile readers of the components (00001040:466)
  - the profile's Standing breakdown component
  - apps/web/features/devtools/*, apps/web/utils/dev-seam.ts (reliabilityHistory axis)
  - supabase/probes/reliability_inputs.sql (new)

STEPS:
  1. Deadline adherence → on_time_rate. A delivered ticket (its first sent submission,
     COALESCE(stage_submissions.sent_at, created_at), DB13's and PM-GH1's clock) on or before its deadline (the agreed ticket
     due_date, else the stage deadline from PM-WP4a's clock) is on time. A ticket with no deadline
     counts neither way.
  2. Load resilience, per freelancer: the median delivery time (claimed_at → first sent
     submission) per unit of W_i while they held tickets on two or more projects, against the same
     while they held one; resilience = min(1, single ÷ concurrent). It comes from tickets and
     stage_submissions; nothing new is captured.
  3. Recompute on settlement: when a ticket completes, or is settled by Fair Exit or removal, an
     AFTER trigger calls org.fn_refresh_delivery_inputs(subject) and then org.fn_recompute_standing
     for the payee (and for the team, when the seat is a team's). Event-driven; no job.
  4. (Per (a).) Estimate accuracy = 1 − min(1, |actual − estimated| ÷ estimated duration), and
     the claim dialog's optional estimate field.
  5. (Per (b).) The weights become dials that fn_recompute_standing reads; the baseline applies
     below the minimum history.
  6. The CREATE mastery track (ruled: Decisions #416 and #417): project_stages.create_category is
     stored as a nullable label that weighs nothing (00000015:329), set in the stage form. Call
     org.fn_record_mastery for it at stage settlement.
  7. The profile's Standing breakdown names each term, with "Not enough history yet" as Meta text
     at the baseline. Dev Context Switcher: reliabilityHistory (auto · baseline · measured).
     DevOverrides + DEV_DEFAULTS, DevOption list, DevContextPanel control, reflect() set AND delete.

SAME CHANGE: the entity_standing columns → the org row schema and
documentation/database/org/{Tables,Functions}.md. finance-model.md §16.3 (:758-762) loses its
**Not built yet**, names deadline adherence as the on-time input, and lists the dials.
PRODUCT_SPEC.md:2766-2773 loses its marker; :2794-2795 stays for M·search.

DB LANE: one local DB. At most 2 SQL sessions run at once, on disjoint migration files; announce
each `deno task db:reset`. Run probes with `deno task test:probes` while you iterate, and finish
with your own clean `deno task test:probes:fresh`.

ACCEPTANCE: reliability_inputs.sql (ROLLBACK): six deliveries, four of them on time → on_time_rate
0.6667 and a standing_events row; three deliveries → the baseline; resilience from a fixture of
single and concurrent deliveries; with the new weights at 0, every seeded score is unchanged; a
settled stage with a create_category records its mastery.

READINESS: moves no USER_FLOWS row (PROJECTS_BUILD_PROMPTS.md §0.4).
```

---

## 5. Phase 4 — Stage state & the dependency engine

### PM-D7b — A waiting stage opens when its predecessor completes

```text
PROMPT PM-D7b: A stage that waits for another opens when it completes, and funds under the Chain
Reaction

ROLE: Postgres + backend engineer.

CONTEXT: DL D7 and C3; #338 flag (g) (Decision #338, ruling P3: the owner chose the engine, read as
"a stage opens, and with chain_reaction funds, when its predecessor completes", built after the
cycle guard and priced per ruling P6); PRODUCT_SPEC.md:3037-3041; PRODUCT_MANAGEMENT.md §3.6
(:475-477). Today the form collects a dependency and a delay per stage, and nothing reads them
(C3). A stage completes when approve_stage (00001150:2329) marks it paid and stamps completed_at
(:2444).
It follows PM-D7a (the guard, landed: #593), PM-P6 (each stage's own price) and PM-GH1 (00001150, landed: #599).
PM-S3 (landed, #603) derives a stage's display status: projects.fn_stage_display_status and
get_stage_display_statuses (00001100 §4) say when a stage's work is completed before it is paid, and
fn_guard_stage_status keeps project_stages.status for the definer doors, so the engine writes it
from a definer.

🧑 DECISION — two runtime gaps no source covers (PM §0.5 #7). STOP before steps 4 and 5; build
1-3, 6 and 7 now.
  (a) A negative delay. setup.ts:277-281 calls it "the overlap a real schedule has", but a
      completion cannot be anticipated. Recommended: a delay of 0 or more opens that many days
      after the predecessor completes; a negative delay opens that many days before the
      predecessor's deadline when it has one and has started (PM-WP4a's clock), else at its
      completion. Alternative: a negative delay opens at completion, and the Timeline alone shows
      the planned overlap.
  (b) A predecessor that never completes (ended under Fair Exit, or archived). Recommended: the
      dependant keeps waiting, and review authority may open it by hand (projects.open_stage),
      which is also how a client opens a stage early; its seats are told. Alternative: a cancelled
      predecessor opens its dependants at once.

FILES:
  - supabase/migrations/00000015_tables_projects.sql (project_stages.opened_at, set once)
  - supabase/migrations/00001130_functions_projects_stages.sql (fn_stage_is_open,
    fn_open_due_stages, open_stage)
  - supabase/migrations/00001150_functions_projects_stage_funding_submissions.sql (approve_stage
    :2329 schedules its dependants)
  - supabase/migrations/00001120_functions_projects_ticket_lifecycle.sql (claim_ticket :687)
  - supabase/migrations/00001140_functions_projects_automation_workload.sql (fn_assign_ticket_core)
  - supabase/migrations/00001100_functions_projects_read_access.sql (set_project_status stamps
    opened_at at publish)
  - supabase/migrations/00005060_seed_scheduled_jobs.sql (projects-open-due-stages)
  - supabase/migrations/00005010_seed_notification_catalog.sql (stage.opened)
  - supabase/migrations/00002510_permissions_function_grants.sql (open_stage → authenticated)
  - packages/types/projects/{rows.ts, board.ts, timeline.ts} (opensAt, waitingFor)
  - packages/backend/services/projects/{live-board.ts, live-detail.ts, live-writes.ts} and the
    timeline read + tests; the setup form's "Starts with" copy
  - apps/web/features/devtools/*, apps/web/utils/dev-seam.ts (stageStart axis)
  - supabase/probes/stage_dependency_engine.sql (new)

STEPS:
  1. Waiting: a stage whose start_trigger_type is dependent_on_stage waits until opened_at is set.
     Staffing (seats, invitations, applications) and prepayment work as today. A claim, an
     assignment and any entry into work on it are refused (claim_ticket and fn_assign_ticket_core:
     55000 'This stage starts when <predecessor> completes.'). Every other stage is open from
     publish (set_project_status stamps opened_at); fixed_date and on_hire_confirmed keep today's
     behaviour (PM_BUILD_PROMPTS §0.6); take them here only if the owner says so.
  2. Opening: when approve_stage completes a stage, each live dependant gets its opening time
     (completed_at + its delay, per (a)). projects.fn_open_due_stages(p_now, p_limit), registered
     every 15 minutes, opens each due stage once: it stamps opened_at and tells the stage's seats
     and the client (stage.opened). When the dependant's chain_reaction is on, it holds escrow for
     each ticket waiting there at that stage's own price (fn_ticket_stage_price, PM-P6) through the
     hold path fund_stage uses, prepaid when unclaimed (#197), and marks a refused hold Needs
     funding (fn_mark_needs_funding, trigger 'dependency_open'). With chain_reaction off they wait
     as Draft.
  3. A multi-stage ticket the Chain Reaction (force_complete_stage) carries onto a waiting stage
     arrives and waits there; its work starts when the stage opens.
  4. (After (a).) The negative delay.
  5. (After (b).) projects.open_stage(p_project_id, p_stage_id): review authority plus `hire`; it
     opens the stage now and funds it as in step 2.
  6. The stage header and the Timeline say "Starts when <stage> completes" or "Opens <date>" as
     MetaLine text from the DTO's waitingFor and opensAt, never derived in the island. The setup
     form's dependency copy promises what the engine now does.
  7. Dev Context Switcher: stageStart (auto · open · waiting · opening_scheduled). DevOverrides +
     DEV_DEFAULTS, DevOption list, DevContextPanel control, reflect() set AND delete.

SAME CHANGE: opened_at → rows.ts + Tables.md; Functions.md. PRODUCT_SPEC.md:3037-3041 and
PRODUCT_MANAGEMENT.md :475-477 lose their **Not built yet**; PRODUCT_MANAGEMENT.md §3.5 gains a
Stage opening row (waiting → open). flows/Projects.md §4's Starts and Delay rows follow.
SYSTEM_ARCHITECTURE.md §Scheduled jobs lists the job.

DB LANE: one local DB. At most 2 SQL sessions run at once, on disjoint migration files; announce
each `deno task db:reset`. Run probes with `deno task test:probes` while you iterate, and finish
with your own clean `deno task test:probes:fresh`.

ACCEPTANCE:
  - stage_dependency_engine.sql (ROLLBACK): B waits for A with a 2-day delay; a claim on B is
    refused while A runs; approving A schedules B; after backdating, the sweep opens B once; with
    chain_reaction on, B's waiting tickets are held at B's own price or marked Needs funding; with
    it off they stay Draft; a second sweep holds nothing twice.
  - stage_dependency_guard.sql and finance_invariants.sql pass.

READINESS: PJ-10 → ✅ (a waiting stage opens).
```

---

## 6. Phase 5 — Board & addresses

### PM-WP6 — Board authority and the due-date agreement

> **Status 2026-11-28:** step 2's second clause landed in MR1 (`47f493c6`, #474: a PF402 gate,
> `00001110:414-425`, refuses an unclaimed ticket entering claimed, in_progress or in_review). Both
> 🧑 stops are ruled (#596: Option A; a proposal moves one stage's date). Steps 1, 2's first clause
> and 3–8 below are open. Its wait on PM-WP5a is met (#606): `fn_assert_ticket_move` now refuses every
> move out of `reported_hidden` first, so the payee and review-authority branches below it are WP6's to rebuild.

```text
PROMPT PM-WP6: Only people who may move a ticket can drag it; a claimed ticket's due date changes
by agreement

ROLE: Full-stack engineer.

CONTEXT: DL D12, D16-b; audit X11; RED L-03, SC-4; ADC Q14; #293 (b), (c), (d); #294 (b);
#291 (c) (Decision #338, rulings P5 (a), (b), (c), (e); #341 (n)). Today any participant can move
an unclaimed ticket: fn_assert_ticket_move (00001110:117) returns at once for a ticket with no
assignee (:131-137), and move_ticket (00001120:542) asks only has_project_access (:577). That
includes moving a paid ticket into an unpaid stage, which hides it from everyone. canDrag is true
for every client-side viewer and for every provider on a stage board
(ProjectBoard.island.tsx:328-333), and the board's context menu passes canMove: canDrag (:1009), so
the board offers drops the database refuses (L-03). Since #414 a ticket's due date derives from its
stages' dates, required_stages[].due_at (fn_enforce_ticket_due_date, 00001110:9-27), and
required_stages freezes at claim (:342); a ticket with no stage dates keeps a due_date either side
may still edit alone. This prompt owns the
move matrix end to end (RED L-03, agreed with the O track): the SQL rule, its pure TS mirror in
packages/types/projects/board.ts with the SQL-probe parity test, and the board's canMove flag
replacing canDrag. O·WP5b (fn_is_work_status in 00001110 / 00001140) and O·WP6 (claimable, the
funding rollup, walletCovers on the same board files) run after it merges and reuse it. PM-WP5a has
landed (#606, 00001110): keep its refusal of a move out of reported_hidden ahead of the matrix.
Answering a workload report is not a move: it stays with review authority (#606 flag (b), ruled
2026-11-30), so leave projects.answer_workload_report's can_review_project check as it is.

RULED (Decision #596 (a), PM §0.5 #8: Option A) — who on the client side moves a claimed ticket.
PRODUCT_SPEC §Who Moves a Claimed Ticket (ruling P5 (b): "the project's owner or an admin with
explicit permission") wins over PRODUCT_MANAGEMENT.md §3.6 rule (8) and fn_assert_ticket_move,
which admit any review authority (can_review_project: ANY active member of the paying business).
On a claimed ticket the client side is projects.fn_business_actor_can(p_project,
'manage_projects'): the owner, or a member of the paying business holding manage_projects (the
admin and lead presets, or a grant, less a revocation). Step 5 builds it, and rule (8) says so.
Unclaimed moves stay with review authority plus granted ticket managers (ruling P5 (a)).

RULED (Decision #596 (b), PM §0.5 #10) — a due-date proposal moves one stage's date, and the
ticket's date stays derived (#414). A ticket dated only as a whole (no stage dates) gets a
proposal that names no stage and moves that date. On the client's side a proposal is made and
answered by the same set as a claimed move (#596 (c)). Step 6 builds it.

FILES:
  - supabase/migrations/00001110_functions_projects_ticket_guards.sql (fn_assert_ticket_move :117;
    fn_ticket_immutability_guard :217, its claimed terms and its unclaimed early return :315)
  - supabase/migrations/00001120_functions_projects_ticket_lifecycle.sql (propose_ticket_due_date
    and answer_ticket_due_date new)
  - supabase/migrations/00000015_tables_projects.sql (tickets.due_date_proposed,
    due_date_proposed_by, due_date_proposed_at, and the stage the proposal names, per #596 (b))
  - supabase/migrations/00002510_permissions_function_grants.sql;
    00005010_seed_notification_catalog.sql (ticket.due_date_proposed, ticket.due_date_answered)
  - packages/types/projects/{board.ts (ticketMoveAllowed and its parity test; BoardCard.canMove,
    moveTargets), rows.ts}
  - packages/backend/services/projects/{live-board.ts (viewerIsClientOf, :1464, stops gating
    moves), ProjectBackendService.ts (the stub move, :3181)} + tests
  - apps/web/routes/api/projects/ticket/due-date.ts (new)
  - apps/web/features/projects/islands/ProjectBoard.island.tsx (canDrag :328-333; the menu's
    canMove :1009);
    components/ticket/TicketView.tsx and its Details tab
  - apps/web/features/devtools/*, apps/web/utils/dev-seam.ts (dueDateProposal axis)
  - supabase/probes/ticket_move_authority.sql (extend); ticket_due_date_agreement.sql (new);
    ticket_move_matrix.sql (new: the matrix the parity test reads)

STEPS:
  1. Reproduce D12 (a seated freelancer moves an unclaimed, funded ticket to another stage through
     move_ticket: it succeeds today) and L-03 (a viewer drags a card the database then refuses).
  2. SQL: an unclaimed ticket moves only for review authority or projects.is_ticket_manager (ruling
     P5 (a)), and no move carries an unclaimed ticket into claimed, in_progress or in_review (those
     take a claim). The second clause is MR1's PF402 gate: reuse it and UNCLAIMED_WORK_MESSAGE
     (board.ts:1398), and add no second refusal (#428 also refuses a stage the ticket does not
     list, 00001120:625-633). The table path asks the same: fn_ticket_immutability_guard calls the
     assertion for an anon or authenticated statement on an unclaimed ticket too.
  3. The pure rule ticketMoveAllowed({viewer: {isReviewer, isTicketManager, isAssignee, isAdmin},
     ticket: {assigned, status}, move: {toStatus, stageChange}}) is status × role only, with no
     balances. The parity test runs the full truth table against fn_assert_ticket_move through
     ticket_move_matrix.sql (ADC Q14 A).
  4. The flag: BoardCard.canMove and moveTargets (the columns the card may enter), computed in
     live-board.ts from the pure rule and the viewer's server-known authority. canDrag reads them,
     and the stub move uses the same rule (stub parity).
  5. (Ruled A, #596 (a).) Narrow the client side of a claimed ticket's move to
     fn_business_actor_can(p_project, 'manage_projects') in the SQL, the pure rule (its viewer
     gains the flag that predicate answers) and the canMove flag together, and amend
     PRODUCT_MANAGEMENT §3.6 rule (8).
  6. (Ruled, #596 (b): one stage's date.) The due date (ruling P5 (c)). A claimed
     ticket's stage dates are already frozen with required_stages; a ticket with no stage dates
     gets due_date added to the claimed terms fn_ticket_immutability_guard freezes, for both sides.
     propose_ticket_due_date(p_ticket, p_stage, p_due_date, p_note) targets a (ticket, stage) pair
     and is for the assignee or the client side below on a claimed, in_progress or in_review ticket,
     with one live proposal per ticket. answer_ticket_due_date(p_ticket, p_accept) is for the
     OTHER side only; accepting writes required_stages[i].due_at through a definer, the only path
     the freeze guard admits, and the ticket's date stays derived. On a ticket with no stage dates
     p_stage is null and accepting writes due_date itself. Either outcome writes a
     ticket_history row (due_date_agreed or
     due_date_declined) and a notice; a proposal lapses when the ticket leaves those states.
     fn_enforce_ticket_due_date's deadline-bonus rule still applies, and an unclaimed ticket's date
     stays the client's to edit. Accepting also re-stamps the held bonus (#572 (c); #578 flag (b)):
     PERFORM finance.fn_stamp_bonus_deadline(e.id) for each held escrow of the ticket on that
     stage (every one, on a ticket with no stage dates). The door exists and is internal, so no
     finance file changes. The client side of propose and answer is the same set as a claimed
     move, fn_business_actor_can(p_project, 'manage_projects'), not review authority (#596 (c)):
     a plain member reads a proposal but neither makes nor answers one.
  7. Service, route and island: proposeDueDate and answerDueDate (ServiceResult); POST
     /api/projects/ticket/due-date {action: 'propose' | 'answer'}; the ticket's Details tab shows
     the agreed date and a pending proposal as MetaLine text ("Proposed 12 Nov by <name>"), with
     Accept (tier 3) and Decline (tier 5) for the other side.
  8. Dev Context Switcher: dueDateProposal (auto · none · proposed_by_viewer ·
     proposed_to_viewer). DevOverrides + DEV_DEFAULTS, DevOption list, DevContextPanel control,
     reflect() set AND delete.

SAME CHANGE: the proposal columns → rows.ts + Tables.md; Functions.md. PRODUCT_SPEC.md's P5 (a),
P5 (b) (§Who Moves a Claimed Ticket, as ruled by #596 (a)) and P5 (c) (§Editing & Reordering
Restrictions) lose their **Not built yet**.
PRODUCT_MANAGEMENT.md §3.6 rules (10) and (11) (:541-546) lose theirs, and §3.5 gains a Due-date
change row (proposed → agreed | declined | lapsed). DESIGN_SYSTEM.md §C.1 only if a packages/ui
component changes.

DB LANE: one local DB. At most 2 SQL sessions run at once, on disjoint migration files; announce
each `deno task db:reset`. Run probes with `deno task test:probes` while you iterate, and finish
with your own clean `deno task test:probes:fresh`.

ACCEPTANCE: the parity test is green over the whole matrix. ticket_move_authority.sql: a seated
freelancer's move of an unclaimed ticket → 42501; a ticket manager's → allowed. A direct UPDATE of
a claimed ticket's due_date from either side is refused; propose then accept applies the date; the
proposer cannot answer their own proposal. A board unit test: canMove false → the card is not
draggable.

READINESS: PJ-26 → ✅ (only the move matrix's roles move a ticket; canMove is a server flag); PJ-32
→ ✅ (a stage's date moves only by an accepted proposal), and its "either side edits alone" text
is corrected (true today only of a ticket with no stage dates).
```

---

## 7. Last — Docs

### PM-Z1 — Projects docs sweep and audit status

```text
PROMPT PM-Z1: Projects documentation sweep and audit status

ROLE: Documentation steward. Runs after every prompt above has merged.

FILES: documentation/database/projects/*; business/PRODUCT_SPEC.md (Resource Allocation &
Ticketing; Stage Management; Project Creation 2; Escrow); business/finance-model.md (§3, §8,
§16.3); PRODUCT_MANAGEMENT.md (§3.4-§3.8, §5.4); flows/Projects.md (§4, §7);
architecture/ROUTING.md; architecture/SYSTEM_ARCHITECTURE.md (§Scheduled jobs);
architecture/PROJECT_MANAGEMENT_COMPLETENESS_AUDIT.md (its Status column: Fixed (<prompt>, <sha>)
· Planned · Open, with an owner; X7, S1, S2 and D1 are Fixed (PM-WP1, 07d853f6)); the #338
decision row (each flag Resolved with its prompt, or Open with an owner).

STEPS: rollup, not restatement (documentation/CLAUDE.md rule 2). Measure the largest seeded Kanban
column and record it beside DL D8's windowing threshold.

ACCEPTANCE: grep -rn "Not built yet" documentation/ | grep "338" lists only rulings still open,
each with its owner; every Planned marker PM_BUILD_PROMPTS §0.6 left stays; every function and
trigger the prompts name appears in database/projects/Functions.md; the audit's Status column has
no blank cell.

READINESS: none of its own; PROJECTS PJZ does the PJ rows.
```
