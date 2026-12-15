# Scheduling, calendar and sessions: open findings

> **Evaluation, not binding.** What the 2026-10 and 2026-11 audit of the `scheduling` schema, the booking gate, the reschedule engine, the session money path, the conferencing and calendar integrations, and their surfaces found and nobody has
> closed yet. Work orders: [`build-prompts/scheduling.md`](../build-prompts/scheduling.md).
> Rulings: #343, #383, indexed in [`rulings.md`](rulings.md).
>
> Cited elsewhere as **SCA, SDG**. Short names and file codes: [`README.md`](README.md). Findings `S-01`–`S-41`; decisions `D0`–`D9`.
>
> The full audit, with its evidence, option analyses and fixed findings: `git show d684ae86:documentation/architecture/SCHEDULING_COMPLETENESS_AUDIT.md`.
> Section numbers below are that text's.

## Open findings

### 10. Finding register

| ID | Sev | Finding | Fix / ruling | Status |
| :-- | :-- | :-- | :-- | :-- |
| S-02 (= FCA N2; FDD X2) | **P0** | Paid discovery calls are bookable and auto-confirmable unpaid, uncapped, never expiring (§4.1) | D1: refuse `paid` now (interim); Option C | Partly fixed (the interim: `paid_unavailable`, `PAID_CALLS_LIVE = false`; SCH-WP2, `6882e0be`). Ruled → C1. Option C Fixed (SCH-WP6, `a6fe17fe`, #581) |
| S-05 | P1 | Group sittings are never mirrored to `scheduling.events`: invisible to free/busy and both gates, and unmovable by the majority engine | Mirror at sitting creation (the D0 door), as `fn_book_session_slot` does | Fixed: the SQL half (SCH-WP1, `942c8dde`); the app half (SCH-WP7, `267b449e`: the sitting routes, the provider's Sessions list, the mirror seated with its seat-holders); the group vote (SCH-WP7 step 6, #576) |
| S-12 | P2 | The 12h lockout and the majority are TS-only; the service role is trusted (`close_reschedule_round`) | Acceptable; record it in Functions.md §9 | Fixed (SCH-WP7, `267b449e`: the trust note in Functions.md §9; the windows are now SQL as well, `fn_vote_deadline`) |
| S-13 | P2 | Vote settlement is lazy (read path), so deadline notifications never fire; GET reads persist through the service role (`live-calendar.ts:858`) | A `scheduling-settle-votes` sql job | Fixed (OPS2, `dd1ee9a2`, Decision #513: `scheduling.fn_settle_votes` under `scheduling-settle-votes`; a money-bearing round settles at its 24 h deadline, SCH-WP7) |
| S-14 (= #343 (a)) | P2 | Three majority denominators: TS, the enum comment, and the `get_session_workspace` count | D5 | Fixed → SCH-WP9 (#419) |
| S-15 | P2 | One attendee can fill the 12-slot ballot; no maximum slot length | D8 | Fixed → SCH-WP9 (#419) |
| S-17 | P2 | Courtesy reliability signal is unwired (flag since #56) | D7 | Fixed → SCH-WP9; weight ruled in #419 (2 points, 90 days) |
| S-18 | P1 | No reminder producer, and no queue worker (#203 (a)) | D9 | Fixed (the worker, Q0.3, `e18489d4`; the producer, SCH-WP3, `ac19de8f`: `scheduling-reminders` → `fn_enqueue_due_reminders`; the email, #755: a call's reminder and a sitting's T-60 also email, proven locally in Mailpit through the dispatcher). Push waits on PRD-E7 and the hosted send on CD2 |
| S-22 | P1 | No UI calls `SessionService.cancelSeat`, so the cancel and refund rules are API-only | Surface the cancel in the session workspace | Fixed (SCH-WP7, `267b449e`: the seat's Cancel in the session sidebar, stating its outcome before the press) |

### 12.0 The decision table

| ID | Question | Findings | Ruling (FQ Part C) | Decision # | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| D0 | Who may write a session sitting's time and status | S-01, S-05 | A fix, not a ruling: nobody directly; client writes are revoked, and the owner gets doors | #343 (built before the rulings) | Fixed (the revocation, 2026-10-29, `660c9658`; the doors `schedule_sitting` and `retitle_sitting` with S-05's mirror, SCH-WP1's SQL half, `942c8dde`; the app half, SCH-WP7) |
| D2 | The 24h cancellation window versus the 12h reschedule lockout | S-05 (latent), S-12 | C2 ⭐ (a) 100% forfeit; (b) Option C, a 60-minute grace, a provider move counts as a cancellation; (c) a 24h review window, then 7 days pending (= FDD D-1, D-4; X1, X5) | #343; #337 D-1, D-4; #71 (a), #72 (b), #211 (c) | Fixed (SCH-WP7, `267b449e`: the money window, the 60-minute grace, the provider-move backstop, the review-window name; step 6, #576: the group vote and a started cohort's dissent exit, #344 (f) Option A) |
| D5 | The majority denominator | S-14 | C6 ⭐ the TS rule; the enum comment corrected; the workspace read excludes the host | #343 (a) | Fixed → SCH-WP9 (#419) |
| D7 | Whether courtesy-call reliability feeds Standing | S-17 | C6 ⭐ low weight, presence-verified no-shows only, one mark per counterparty per 30 days | #343 | Fixed → SCH-WP9. The weight is ruled in #419 (SCHBP §0.3 stop 6) |
| D8 | Ballot quota and the maximum replacement-slot length | S-15 | C6 ⭐ 3 unapproved attendee slots; a replacement keeps the original duration; a 24h span backstop | #343 | Fixed → SCH-WP9 (#419) |

### 13. Contradictions register

| ID | Contradiction | Finding | Ruling | Status |
| :-- | :-- | :-- | :-- | :-- |
| #343 (a) | Three majority denominators (§12.3.3) | S-14 | C6 (D5) | Fixed → SCH-WP9 (#419) |
| #344 (f) | A started cohort's dissenters against the Reschedule row (§12.2) | D2 | — | Ruled (Option A, the dissent exit, 2026-11-27); built (SCH-WP7 step 6, #576) |

### 14. Remediation map

| ID(s) | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- |
| S-05 (with D0's doors) | P1 | SCH-WP1 | Fixed: SQL half `942c8dde`; the app half SCH-WP7 `267b449e` |
| S-12, S-13, S-22; D2; S-05 (the app half) | P2, P2, P1 | SCH-WP7 | Fixed (SCH-WP7, `267b449e` and step 6, #576; S-13 by OPS2, `dd1ee9a2`) |
| The docs and this Status column | — | SCH-Z1 | Open |

## The work order has landed, the finding is not re-checked

The last sweep left these open, waiting on a prompt that has since landed. Check the code before you
rely on either state; the track's docs sweep closes them.

- §12.0: D1

## Closed

Fixed, ruled with nothing to build, superseded, or compliant when audited.

- §10: S-01, S-03, S-04, S-06, S-07, S-08, S-09, S-10, S-11, S-16, S-19, S-20, S-21, S-23, S-24, S-25, S-26, S-27, S-28, S-29, S-30, S-31, S-32, S-33, S-34, S-35, S-36, S-37, S-38, S-39, S-40, S-41
- §12.0: D3, D4, D6, D9
- §13: #343 (b), #343 (c), #343 (d), #343 (e), FDD X1, FDD X2, FDD X5, #383 (b), SDG §4 step 5
- §14: S-01, S-26, S-30, S-06, S-07, S-02, S-16, S-34, S-35, S-36, S-37, S-41, S-23, S-18, S-10, S-27, S-19, S-03, S-08, S-09, S-21, S-14, S-15, S-17, S-25, S-28, S-29, S-31, S-33, S-38, S-39, S-40
