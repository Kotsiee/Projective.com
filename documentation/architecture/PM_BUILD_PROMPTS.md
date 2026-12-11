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
> **Verified against code 2026-11-23 at `f2e25929`.** 1 open, 19 done (§0 ledger).
> Runnable now: PM-Z1, the docs sweep (every other prompt has landed; PM-WP6, `4be0dc3e`).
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
| PM-WP5b | The Reliability Index measures delivery: deadline adherence live, estimate accuracy (a date at claim), load resilience, every weight a dial over their total, a baseline below 5 deliveries, `reliability_efficiency` for search; a 15-minute Standing sweep | `d5c6b21f` (#609)         | `73dd4c18` |
| PM-WP7  | `apply_write_batch` one-transaction writes; `move_ticket(…, p_expected_updated_at)`; S3 is PM-S3's     | `3fcf2d54`                | `667bfc41` |
| PM-WP8  | Type-absent views 303 from one table; the board's view is its URL; Copy link is `?tkv=tkt-…`           | `52bbb3b3` (#601)          | `df998764` |
| PM-WP9  | A draft is its submitter's and their team's (RLS, realtime, explorer); numbered at insert; `stg-`·handle·number | `17279158` (#604)        | `9f7c3e8b` |
| PM-WP10 | The projects row schemas in `@projective/types`, under the contract test                               | `4c9482a2`                | `667bfc41` |
| PM-WP11 | The projects design-gate hygiene                                                                       | `e30b4111`                | `667bfc41` |
| PM-WP13 | `deno task test:probes` and `test:probes:fresh`; no CI, since the repo has none                        | `f9c4fc31`                | `667bfc41` |
| PM-D7a  | Dependency and route guards; "the stage above" stored by id; the Chain Reaction asks seat and capacity | `eac7c0c2`                | `ff2156be` |
| PM-S3   | A stage's status derives from its work (§3.4 rollup, SQL twin, one truth table); stored one door-only  | `55334241` (#603)         | `5027f684` |
| PM-GH1  | The 14-day ghosting auto-approve: one Accept body, an hourly sweep, 7/13-day reminders, on `sent_at`   | `d40c108e` (#599)     | `35670a39` |
| PM-P6   | Every stage holds escrow at its own price; a ticket carries no price of its own (Option B)             | `f8c334fe` (#598)     | `b3be553d` |
| PM-D7b  | A waiting stage opens on its predecessor's completion plus its delay, funds under the Chain Reaction, and opens by hand; closed to work until then | `ad1fa620` (#617)     | `1bda944e` |
| PM-WP6  | One move rule, status × stage × role (`fn_assert_ticket_move` = `ticketMoveAllowed`, the truth table `ticket_move_matrix.sql`): an unclaimed ticket is the client's to move, a claimed one its freelancer's and the client's project managers'; the board drags by the server's `canMove`; a claimed ticket's dates move only by an agreed proposal (`propose_ticket_due_date` / `answer_ticket_due_date`) | `4be0dc3e` (#596) | `4be0dc3e^` |

### 0.1 Readiness rows

[`PROJECTS_BUILD_PROMPTS.md`](../readiness/PROJECTS_BUILD_PROMPTS.md) §0.1 maps every USER_FLOWS PJ
row to its prompt and says when it flips. Each prompt below ends with a **READINESS** line naming
the rows its session updates (§1's readiness duty).

### 0.2 Order

| Phase                                              | Prompts                          | Why this order                                                                                                                                                                                                                                                                                                                                                                             |
| :------------------------------------------------- | :------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1 — Guards**                                     | D7a ✅ (#593)                    | The DL §2 cycle guard, which both answers to D7 needed, and the Chain Reaction's capacity and seat check. Landed; S3 and D7b no longer wait on it.                                                                                                                                                                                                                                                                 |
| **2 — Money exits (the money lane)**               | GH1 ✅ (#599) → WP4a ✅ (#602) → WP4b ✅ (#605) | They took turns in [`FINANCE_BUILD_PROMPTS.md`](FINANCE_BUILD_PROMPTS.md) §0.1's serial SQL lane, never beside a prompt that held `00001200` or `00001240`. All three have landed (#599, #602, #605; DB6 ran first, #532): WP4b settles a removal or a deletion through WP4a's ticket-level door. |
| **3 — Workload & reliability**                     | WP5a ✅ (#606) → WP5b ✅ (#609)   | Both landed: a settlement closes its report and no move lifts a suspension (#606); the Reliability Index measures delivery from `stage_submissions.sent_at` (DB13's column, GH1's clock) and the stage deadline, refreshed by a 15-minute Standing sweep (#609).                                                                                                                                                                                                                 |
| **4 — Price, stage state & the dependency engine** | P6 ✅ (#598); S3 ✅ (#603) → D7b ✅ (#617) | All three landed: every stage holds escrow at its own price (#598), a stage's display status derives from its work (#603), and a waiting stage opens when its predecessor completes and funds under the Chain Reaction (#617).                                                                                                                                                                                 |
| **5 — Board & addresses**                          | WP8 ✅ (#601) → WP9 ✅ (#604); WP6 ✅ (#596) | WP8 and WP9 have landed (#601, #604): a view a type does not answer is a 303, and a submission's address is its stage, handle and number. WP6 has landed too (`4be0dc3e`), and so have O·WP5b and O·WP6 (`fd93578f`), which followed it.                                                                                                               |
| **Last**                                           | Z1                               | The docs sweep and the audit's Status column.                                                                                                                                                                                                                                                                                                                                              |

### 0.3 Cross-track waits

| Prompt                                      | Waits for                                | Why                                                                                                                                                                                                                                                                                                                                |
| :------------------------------------------ | :--------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O·WP5b ✅ (`df23f51a`), O·WP6 ✅             | WP6 ✅ (`4be0dc3e`)                         | WP6 owns the move matrix end to end (RED L-03): the SQL rule, its TS mirror in `board.ts` with the parity test, and the board's `canMove` flag. O·WP5b (`fn_is_work_status` and its two siblings, `00001110` / `00001140`, landed) and O·WP6 (`claimable`, the server's `fundingAsk`, `walletCovers`; `fd93578f`) share its files and reuse its rule.     |
| M·search (the load and reliability weights) | WP5b ✅ (#609)                            | finance-model §16.7's "Load and reliability" row reads `org.entity_standing.reliability_efficiency`, the one 0–1 composite at this track's Standing weights and baseline (#587); the wait is met                                                                                                                                  |
| T·P2 hardening triggers                     | WP4b ✅ (#605)                            | they touch ticket text (B.3); WP4b has landed, so the wait is met                                                                                                                                                                                                                                                                  |
| I·IW-M13                                    | every SQL prompt here                    | it touches the project readers (B.3)                                                                                                                                                                                                                                                                                               |
| F·N4 (the deadline bonus, ruling M7)        | WP6 ✅ (`4be0dc3e`)                         | the bonus keys on a ticket's due date, which after WP6 changes only by agreement. A Fair Exit already refunds a held bonus fee-free when its escrow settles (DB13's `finance.tg_escrow_bonus_exit`, #602 (f)).                                                                                                                     |

### 0.4 These cannot run in parallel (same files)

The §B.0 hot files:

- `00001240` (finance money) and `00001200`: no open prompt here (WP4b landed, #605).
- `00005060` (jobs): no open prompt here (D7b landed, #617).
- `00002510` (grants): no open prompt here (WP6 landed). One writer at a time across every track.
- `features/devtools` + `apps/web/utils/dev-seam.ts`: no open prompt here (WP6 landed);
  beside FBP SV4 and UI3, SBP S4 and S6, and IDG F6.
- `00001155` (sessions), `00001020` (workspaces), `00001060` (erasure), `00001300` (comms),
  `stripe-webhook.ts` + `00001230`, and `live-wallet.ts` / `wallet-scope.ts`: no prompt here touches
  them. A session that finds it must stops and says so.

Shared beyond §B.0: `00005010` notification catalogue
(M's notify engine);
`packages/backend/services/finance/funding-state.ts` (the finance track). PROJECTS §0.2's
hot-file table lists that file's writers of the same files.

Inside this track:

- `00000015`, `00001120`, `00001110`: no open prompt here (WP6 landed).
- The board files (`packages/types/projects/board.ts`, `live-board.ts`, `ProjectBoard.island.tsx`,
  `board-state.ts`): no open prompt here; O·WP6 landed too (`fd93578f`). O·WP5b's predicates are in
  `00001110` and `00001140` (`df23f51a`).
- `ProjectBackendService.ts`: no open prompt here (WP6 landed).

### 0.5 Open decisions (🧑)

The prompts stop at these. #4 (#344 (e)) is ruled by #598; #8 and #10 were ruled by #596 (PM-WP6,
2026-11-28); #2 (#344 (d)) and #9, PM-D7a's, by #593 (Option A: "the stage above" is stored by id;
the Chain Reaction onto a stage its assignee cannot take enters it unassigned and claimable); #7,
PM-D7b's, by #608 (2026-11-30, both as recommended).
(#1, the CREATE category label, was ruled by #416 and #417; #3, how a
Fair Exit contest holds money, by #594: a 48-hour contest window, on a project cancel too; PM-WP4a built it, #602.)

None is open: every 🧑 stop in this file has been ruled.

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
  which drive nothing (PM-D7b, #617, left them as they were; a later prompt takes them only on the
  owner's word).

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

PM-WP4a landed (§0.0 ledger, Decision #602), and PM-P6 (Decision #598); nothing in this phase is
open.

---

## 4. Phase 3 — Workload & reliability

PM-WP5a (Decision #606) and PM-WP5b (Decision #609) have landed (§0.0 ledger); nothing in this phase is
open.

---

## 5. Phase 4 — Stage state & the dependency engine

PM-P6 (#598), PM-S3 (#603) and PM-D7b (#617) have landed (§0.0 ledger); nothing in this phase is
open.

---

## 6. Phase 5 — Board & addresses

PM-WP8 (#601), PM-WP9 (#604) and PM-WP6 (#596, `4be0dc3e`) have landed (§0.0 ledger); nothing in this phase
is open.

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
