# Projects and execution: open findings

> **Evaluation, not binding.** What the 2026-10 and 2026-11 audit of the three project types, stages, tickets, the claim protocol, Workload Intensity, the Chain Reaction, Fair Exit and the Submissions explorer found and nobody has
> closed yet. Work orders: [`build-prompts/projects.md`](../build-prompts/projects.md).
> Rulings: #338, #344, indexed in [`rulings.md`](rulings.md).
>
> Cited elsewhere as **PMA, DL**. Short names and file codes: [`README.md`](README.md). Findings: `F1`–`F5`, `X1`–`X19`, `S1`–`S13`, `C1`–`C6`, `W1`–`W10`; decisions `D1`–`D16`. `(I)` marks a finding inferred from reading, never run.
>
> The full audit, with its evidence, option analyses and fixed findings: `git show d684ae86:documentation/architecture/PROJECT_MANAGEMENT_COMPLETENESS_AUDIT.md`.
> Section numbers below are that text's.

## Open findings

### 0. Premise corrections

| Brief assumed | Actual (source) | Status |
| :-- | :-- | :-- |
| `database/projects/Functions.md` lists RPCs that are missing | **None is missing.** Every documented RPC exists in SQL. The drift runs the other way: nine session functions exist with no entry (§5.4). | §5.4: Open → PM-Z1 |

### 1.1 Shape and storage

| # | Capability | DB schema | Zod (`@projective/types`) | Fat service | Route / island | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| F2 | Task = exactly one stage and one ticket | ⚠️ `fn_enforce_structure_variation` (F1130:113-151) caps ≤ 1 / ≤ 1 **on INSERT only** (TR1850:61-69). An UPDATE to `single_task` re-checks nothing. Legacy `one_off`+`single_stage` reads as a Task but allows unlimited tickets | ⚠️ `types/setup.ts:941` says "exactly one"; SQL enforces "at most one", at insert | ⚠️ a type switch trims stages (LW:2096-2100 + `sanitize_single_room_topology`) and leaves extra tickets | — | Partly fixed (PM-WP3, `3fcf2d54`: a deferred constraint trigger re-checks the caps on a shape switch, = S6); the legacy `single_stage` and "exactly one" halves Unverified |
| F3 | One-off = one master ticket carried across milestone stages | ⚠️ ≤ 1 ticket per project, insert-only (same trigger) | ✅ | ✅ | ⚠️ no seeded one-off has more than one stage, so the multi-milestone path is exercised by no fixture (`flows/project-creation.md:210`) | Partly fixed (the shape-switch re-check, PM-WP3, `3fcf2d54`); the fixture: Open (no prompt) |

### 1.2 Views per type (PS §The Three Work Flows; Decisions #121, #134, #164)

| View | Task | One-off | Pipeline | How it is enforced | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Timeline `/timeline` | ✅ 303 to the project (`F/core/task-view-guard.ts:23-35`) | ✅ | ⚠️ the lane drops Timeline (Decision #134) but stage rooms carry a Timeline tab (`F/core/channel-view.ts:89-92`) | server 303 for a Task; nav-only otherwise | Task: No defect · the Pipeline room tab: Open (no prompt) |

### 1.3 Execution rules

| # | Rule (source) | DB | Zod | Service | Island | Verdict | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| X6 | Assignment modes, chosen in the stage's Staffing tab: round robin, manual, parallel stream (PS:2046-2069) | ⚠️ the RPCs exist, but only `assign_ticket_manual` is granted to `authenticated` (G2510:93). `set_stage_assignment_mode`, `auto_assign_round_robin` and `assign_parallel_stream` are service-role only and each requires `can_review_project(auth.uid())`, which a service-role call cannot satisfy | — | ❌ no caller | ❌ no control | ❌ three of the four modes are unreachable (DL D6) | Ruled → P3: round robin and parallel stream Planned (D6), roadmap; **manual ✅** PROJECTS ST3 (#547): the routing door granted, a pin the freelancer accepts by claiming, the Routing control |
| X10 | A claimed ticket's terms bind both parties (#291) | ✅ `fn_ticket_immutability_guard` freezes title, description, text, price, `required_stages` and $W_i$ (F1110:304-322) | ✅ | ⚠️ the stub `commitTicket` does not mirror it (PBS:2963-3010) | ✅ | ✅ live · ⚠️ stub | Fixed (stub parity, PM-WP7, `3fcf2d54`; = S9) |
| X11 | Who moves a claimed ticket (#293) | ✅ `fn_assert_ticket_move` on `move_ticket` and on the direct-statement guard (F1110:281-300) | ✅ | ⚠️ the stub move checks funding only (PBS:3050) | ⚠️ `canDrag` is true for every visible card on the stage Tasks board (#293 (b), still open) | ⚠️ | Partly fixed (stub move on the shared predicates, PM-WP7, `3fcf2d54`); `canDrag`: Fixed (PM-WP6, `4be0dc3e`: the board drags by the server's `canMove`) |

### 2.1 Route inventory (`R/`)

| Route | Renders | Guard | Verdict | Status |
| :-- | :-- | :-- | :-- | :-- |
| `submissions/[...path].tsx` (both levels) | Submissions explorer | none at the route (§3) | ⚠️ | Guard Fixed (PM-WP8, #601); Fixed (PM-WP9, #604) |

### 2.5 Design-gate defect log (task and stage views)

| Gate | Instances | Verdict | Status |
| :-- | :-- | :-- | :-- |
| §3 no inline styles | 28 in `F/` TSX. Direct properties at `ProjectCard.tsx:224`, `ChannelDetailBody.tsx:85`, `GroupSessionPanel.tsx:117`; `z-index` at `TicketView.tsx:345`, `SubmissionReviewModal.tsx:257`, `PreSubmitModal.tsx:129`, `ProjectCreateModal.tsx:438`. The rest set custom properties (`styleVars`), for which `guardrails.md:83` states no exception | ⚠️ | Partly fixed (direct inline styles removed, PM-WP11, `e30b4111`); the `styleVars` half: Open (no prompt) — `build-prompts/HEADER.md` allows `packages/ui styleVars()` (§13) |
| §3.9 `backdrop-filter` | `project-showcase.css:585` applies a literal `blur(8px)` directly, not on a `::before` underlay. `members.css:58` and `message-interactions.css:39` not checked against the pinned-bar exception | ⚠️ | Partly fixed (PM-WP11, `e30b4111`: "no backdrop-filter on the save bar"); the two unchecked sheets Unverified |
| §3.11 a control does something | Delete Submission, Upload Files and Submit without a draft (§3.2) | ❌ | Partly fixed (Submit, Add Files; P0 pass, `660c9658`); Delete Submission withdrawn: Open (no prompt) |

### 3.1 Route, resolution and access

| Check | Finding | Verdict | Status |
| :-- | :-- | :-- | :-- |
| One parser | The project route uses `pathSegmentsAfter(ctx.url, 3)`, which decodes each segment (`F/core/explorer-header-slot.tsx:21-29`; `R/[projectSlug]/submissions/[...path].tsx:23`). The room route uses `ctx.params.path.split("/")` (`R/[projectSlug]/[channelId]/submissions/[...path].tsx:20`) | ⚠️ two parsers | Fixed (PM-WP9, #604) |
| Zod at the trust boundary (root `CLAUDE.md` §2) | the raw path reaches `ProjectBackendService.submissions` through `F/core/submissions-ssr.ts:21-33` without `SubmissionListParamsSchema` (12 segments × 120 chars, `types/submissions.ts:207-212`) | ⚠️ | Fixed (PM-WP9, #604) |
| Server resolution | `fetchSubmissionPage` (`svc/live-submissions.ts:1301`) builds the tree from RLS-filtered reads; `resolveChain` (`:608`) walks the segments; an unknown trailing segment shortens the path rather than 404ing (`live-submissions.test.ts:410-413`) | ✅ · ⚠️ silent truncation | Fixed (PM-WP9, #604) |
| Access | prospects are stopped by `[projectSlug]/_middleware.ts:24-49`; a project the viewer cannot see resolves to null and 404s; a non-reviewer is narrowed by `.eq("submitted_by")` inside the query (`resolveIsolation`, `:763`); reviewers see other people's unsent drafts, which the code marks as an open product decision | ✅ · DL D10 | Ruled → P5 (d) (D10); Fixed (PM-WP9, #604) |
| Type guard | none: a Session's tree resolves although its lane hides Submissions | ⚠️ | The 303: Fixed (PM-WP8, #601); Fixed (PM-WP9, #604) |
| Addressing | uuid segments (§2.2) | ❌ | Ruled → P7 (D14); Fixed (PM-WP9, #604) |

### 3.2 Review actions

| Action | Control | Endpoint | Server door | Verdict | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| **Delete submission** | `SubmissionActionBar.tsx:160-169` | **none** | — | ❌ for a server-side draft it navigates to the parent and calls nothing (`SubmissionExplorer.island.tsx:828-836`), though its comment says "removal persists with the backend" | Withdrawn (P0 pass, `660c9658`) until D4; D4 Ruled → P2 (b); no prompt restores it: Open (no prompt) |

### 5.1 Constraint gaps on the five audited tables

| Table | Gap | Source | Status |
| :-- | :-- | :-- | :-- |
| `projects.project_stages` | no CREATE category column; `sort_order` not unique per project; `start_trigger_type = 'dependent_on_stage'` does not require `start_dependency_stage_id` (= C6); the dependency may name another project's stage (= C2, §10) | T15:216-391; `00004003` | category: Ruled → P4 (🧑 the label) · `sort_order`: Fixed (PM-WP3, `3fcf2d54`) · C6, C2: Fixed (PM-D7a, #593) |

### 5.3 Direct-write paths under RLS

| Policy | What it allows beyond the RPC doors | Source | Status |
| :-- | :-- | :-- | :-- |
| "Insert own submissions" | an `accepted` or NULL status; another ticket's id (§3.2) | P2011:316-325 | Fixed (PM-WP9, #604) |
| "Users can insert their own activity" | forging another project's feed (`project_activity.project_id` has no FK) — already open in `database/projects/Policies.md:469-471` | P2011:41-44 | Open (no prompt) |

### 7. Probes for the (I) findings

| Finding | Probe | Status |
| :-- | :-- | :-- |
| §3.2 forged acceptance | as an assignee, INSERT a `stage_submissions` row with `status = 'accepted'` | Fixed (PM-WP9, #604) |
| §2.2 projectId mismatch | `POST /api/projects/ticket/move` with a valid ticket and another project's slug | Unverified (no prompt) |
| §2.4 move rollback race | two quick drags, the first refused by the server | Fixed (PM-WP7, `3fcf2d54`; S8) |

### 8. Remediation map

| # | ID(s) | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- | :-- |
| 5 | §3.2 (Submit, Add Files, Delete Submission) | P0 | P0 pass | Partly fixed (Submit, Add Files; `660c9658`); Delete Submission: Open (no prompt) |
| 8 | §3.2 integrity, §5.3 "Insert own submissions" | P1 | PM-WP9 | Fixed (PM-WP9, #604) |
| 13 | X6, D6; X18, §11, D5 | P1 | — (roadmap); PM-WP5a | Routing: Ruled → P3: Planned · reporting: Fixed (PM-WP5a, #606) |
| 14 | §2.5 | P2 | PM-WP11 | Partly fixed (`e30b4111`; `styleVars`, two sheets and the out-of-scope durations remain) |
| 15 | §2.4 (board URL, D13; the `tkv` strip; effects), §3.1 (one parser, Zod) | P2 | PM-WP8; PM-WP9; PM-WP11 | Effects Fixed (`e30b4111`); board URL and `tkv` strip Fixed (PM-WP8, #601); the rest Fixed (PM-WP9, #604) |
| 17 | §6 | P2 | PM-WP13 | Partly fixed (`f9c4fc31`; no CI exists) |
| 18 | §5.4 | P2 | PM-Z1; PM-WP4b (PM:490 = S13) | S13 Fixed (PM-WP4b, #605); Open → PM-Z1 |
| — | C3, D7 | not ranked (DL) | PM-D7b | Fixed (PM-D7b, #617); its 🧑 ruled by #608 |
| — | D10, D14 | not ranked (DL) | PM-WP9 | Fixed (PM-WP9, #604) |
| — | D8, D15, D6 | not ranked (DL) | — (roadmap) | Ruled → P3 (keep DOM; Planned; Planned) |
| — | W8 | not ranked (DL) | — | Closed: workload reports were withdrawn (#769) |
| — | the projects docs sweep; both audits' status columns; #338's flags marked Resolved or Open | — | PM-Z1 | Open → PM-Z1 |

### 9. Ticket state synchronisation gaps (was DL §1)

| # | Gap | Where | What a user sees | Recommendation | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| S4 | **Submissions are orphaned.** Nothing closes a `pending_review` submission when its ticket leaves review through `move_ticket` or `complete_ticket`; the placeholder trigger skips when a pending one exists | F1120:261-326 | a stale "awaiting review" in the explorer and in `get_project_card_summary.pending_submissions` | close the open submission (`superseded`, or the existing `revisions_requested`) in the same trigger that files the placeholder | Fixed (PM-WP7, `3fcf2d54`) |
| S7 | **Partial commits from TS** (= §4.1 multi-statement writes) | LW:2025-2117, 2480-2509 | "Saved" over a half-applied form | one transactional RPC per save, as LW:1715-1718 already proposes | Fixed (PM-WP7, `3fcf2d54`) |
| S8 | **Last writer wins** on moves; the board's rollback can undo a second in-flight move (= §4.1, §2.4) | PBS:3015; `ProjectBoard.island.tsx:648-672` | a card that jumps back after a refused drag elsewhere | send `updated_at` with each move and refuse a stale one (409); queue moves per card in the island | Fixed (PM-WP7, `3fcf2d54`) |
| S9 | **Stub ≠ live** for claim, move and ticket commit (= §4.1 stub parity) | PBS:2963-3110 | `dev:mock` demos rules the product does not hold | route the stub through the same pure predicates the SQL mirrors (`isSelfClaimable`, `ticketWorkLocked`) | Fixed (PM-WP7, `3fcf2d54`) |

### 11. Workload Intensity reporting — dispute resolution (was DL §3)

| # | Gap | Source | Spec it breaks | Status |
| :-- | :-- | :-- | :-- | :-- |
| W8 | **No moderator.** PS:2263 lets "a moderator or the client" dismiss a report; `fn_flag_bad_faith_report` is service-role only and the operator desk (`/admin/disputes`) handles `finance.disputes` alone | `features/admin` | PS:2263-2265 | Open (no prompt; a follow-up, out of PM-WP5a's scope) |

### 12.1 Ruling table

| ID | Question | Ruling (FQ Part C) | Decision # | Status |
| :-- | :-- | :-- | :-- | :-- |
| D6 = (f) | Assignment routing in the MVP | P3 ⭐ Planned; `open_pull` plus manual ship | #338 | Ruled → P3: Planned (roadmap, no prompt) |
| D8 = (n) | Kanban at scale | P3 ⭐ keep the DOM; window once measured | #338 | Ruled → P3: roadmap; PM-Z1 measures |
| D10 | Who sees an unsent draft | P5 (d) ⭐ | #338 | Fixed (PM-WP9, #604) |
| D14 | Addresses inside the Submissions tree | P7 ⭐ | #338 | Fixed (PM-WP9, #604) |
| D15 | The Global Workload Kanban | P3 ⭐ Planned | #338 | Ruled → P3: Planned (roadmap) |

### 12.4 Cross-domain topics this file owns

| Topic (FQ) | Here | Absorbed from other audits (IDs are aliases; unique facts kept above) | Status |
| :-- | :-- | :-- | :-- |
| Board authority (P5) | X11, D10, D12, D16-b | ADC Q14 (the doctrine, now in RED); RED L-03, SC-4 | PM-WP6 Fixed (`4be0dc3e`); PM-WP9 Fixed (#604) |
| Addressable board state and URLs (P7) | §1.2, §2.2, §2.4, §3.1, D11, D13, D14 | SCA S-31 (calendar URL state, the scheduling track); `/files` URL state (not track P) | PM-WP8 Fixed (#601); PM-WP9 Fixed (#604) |

### 13. Contradictions register

| # | Contradiction | Sides | Status |
| :-- | :-- | :-- | :-- |
| §2.3 | The Board tab inside every stage | PS:289-297 vs `CHANNEL_TAB_MATRIX` (#134), which narrows it to pipeline stages | Open (no prompt) |
| §2.5 | `styleVars` custom properties | `guardrails.md:83` (no inline styles, no exception stated) vs `build-prompts/HEADER.md` (no inline `style=` except `styleVars()`) | Open (no prompt) |

## The work order has landed, the finding is not re-checked

The last sweep left these open, waiting on a prompt that has since landed. Check the code before you
rely on either state; the track's docs sweep closes them.

- §1.3: X7, X13
- §5.1: projects.tickets
- §9: S2, S11
- §12.1: D5 = (e), P5 (e)
- §12.4: Claim-TTL sweep
- §13: PMBP §0.5 #8

## Closed

Fixed, ruled with nothing to build, superseded, or compliant when audited.

- §0: Fair Exit is a "25/50/75 basis points" split, Kanban and Gantt are both immediate-mode Canvas2D, /projects/[slug] is a role dispatcher, ProjectBackendService may not exist under that name, Post-onboarding immutability freezes ticket prices and the project format, $W_i$ = CREATE weight × difficulty multiplier, /submissions is one page
- §1.1: F1, F4, F5
- §1.2: Overview, Board /board, Calendar /calendar, Stage room tasks board, Submissions, GET /api/projects/timeline
- §1.3: X1, X2, X3, X4, X5, X8, X9, X12, X14, X15, X16, X17, X18, X19
- §2.1: index.tsx, create.tsx, [projectSlug]/_middleware.ts, [projectSlug]/index.tsx, preview.tsx, details.tsx, edit.tsx, settings.tsx, attachments.tsx, board.tsx, timeline.tsx, calendar.tsx, discussion.tsx, [channelId]/_middleware.ts, [channelId]/tasks.tsx, [channelId]/details.tsx, [channelId]/calendar.tsx
- §2.3: @projective/ui/gantt, @projective/ui/kanban
- §2.5: §3.8 headings never ≥ --fw-bold, §3.2 accessibility, §3.7 anti-tagification, §3 token-only, §3.6 anti-card, solid regions
- §3.2: Accept, Request revision, Paid revision, Approve stage, End stage, Reject, Upload files, Submit
- §5.1: projects.projects, projects.stage_assignments, projects.stage_submissions
- §5.3: "Manage tickets" FOR ALL, "Users can manage stages of own projects" FOR ALL, "Owner manage assignments" FOR ALL, "Users can delete own projects"
- §7: X3 seat-less claim, X4 concurrent capacity, X7 sweep race, X8 shape-lock lift, X12 direct claim
- §8: 1, 2, 3, 4, 6, 7, 9, 10, 11, 12, 16
- §9: S1, S3, S5, S6, S10, S12, S13
- §10: C1, C2, C3, C4, C5, C6
- §11: W1, W2, W3, W4, W5, W6, W7, W9, W10
- §12.1: D1 = (a), D2 = (b), D3 = (c), D4 = (d), D7 = (g), D9 = (h), D11 = (l), D12, D13, D16-a, D16-b, D16-c, (k) / S11, FDD D-9 (a)
- §12.4: Fair Exit, Removal, deletion and archive, Ghosting auto-approve
- §13: D4, #344 (d), #344 (e)
