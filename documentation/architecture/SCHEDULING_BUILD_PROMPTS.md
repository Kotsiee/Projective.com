# Scheduling Build Prompts — Claude Code Work Orders for Calls, Sessions, Integrations & `/calendar`

> **Status: WORK ORDERS, not binding.** The scheduling track (track C of
> [`FOUNDER_QUESTIONNAIRE.md`](FOUNDER_QUESTIONNAIRE.md) Part B §B.3). These prompts close the open
> findings of [`SCHEDULING_COMPLETENESS_AUDIT.md`](SCHEDULING_COMPLETENESS_AUDIT.md) (`S-nn`, §10;
> rulings D0–D9 in §12, formerly SDG, so SDG §n.m is audit §12.n.m) under the owner's rulings C1–C7
> on **Decision #343**.
>
> **Verified against code 2026-11-23 at `f2e25929`.** 0 open, 1 partly done, 13 done (§0 ledger).
> Runnable now: SCH-Z1 (the docs sweep), last of this track; SCH-WP6 landed (#581).
>
> **This file holds open work only.** A session that runs a prompt prunes it here when it finishes
> (§1's closing duty; [`build-prompts.md`](../reference/build-prompts.md) §2).

Every prompt cites its evidence by finding ID and its ruling as `(Decision #343, ruling Cn)`. Paste
each prompt into its **own fresh session**, after the standard header (§1), and run them in the §0
order. A prompt marked **🧑 DECISION** stops and puts the named question to a human before it
changes that behaviour, with the options and a recommendation; §0.3 lists the open stop.
**Migrations are edited in place** (root `CLAUDE.md` §1): every prompt names the category file it
edits, never a new "fix" file.

- None of the room, sync or presence build has run on a live Microsoft or Zoom account or a real
  Meet room (#386, #392).
- Not placed in any prompt: an `.ics` import door, and the console calendars' address (a team's or
  business's `?view=` belongs to the console). Decision #413's FLAGS (a)–(d) carry both. S-40 is
  superseded by Decision #411.
- Decision #383's amendments (2026-11-04) applied to SCH-WP3, WP4a, WP4b, WP5 and WP8, all done;
  read them at `f2e25929` §0.4.

---

## 0. Run order & dependencies

### 0.0 Done

| ID       | What landed                                                                                                          | Commit                                        | Text at    |
| :------- | :------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------- | :--------- |
| SCH-WP1  | SQL half: the two sitting doors, the group mirror, `trg_sitting_round_guard`; the app half landed in SCH-WP7 step 5  | `942c8dde`                                    | — (Wave 0) |
| SCH-WP2  | Paid discovery calls refused; `fn_expire_discovery_calls` expires unanswered requests                                | `6882e0be`                                    | `f2e25929` |
| SCH-WP3  | The five discovery-call doors, `get_own_call_settings`, call notices and reminders (#383 Option A)                   | `ac19de8f`                                    | `f2e25929` |
| SCH-WP4a | `token-vault.ts` on `ENCRYPTION_KEY`; the OAuth, refresh and webhook runtime as Fresh routes + pg_cron               | `ac19de8f`                                    | `f2e25929` |
| SCH-WP4b | One `scheduling.rooms` row per room on the host's account; direct calendar sync; `/meet/[roomSlug]`                  | `ac19de8f`, `4c15a1b4` (#392)                 | `f2e25929` |
| SCH-WP5  | `scheduling.presence_events`, `fn_room_presence` and one `scheduling.record_presence` door                           | `ac19de8f`, `4c15a1b4` (#392)                 | `f2e25929` |
| SCH-WP8  | A sitting with no presence evidence is held for review; the attendance audit's thresholds (#383 R6)                  | `ac19de8f`, `4c15a1b4` (#392)                 | `f2e25929` |
| SCH-WP7  | The money window, the 60-minute grace and the provider-move backstop (`fn_cancel_terms`, #575); the group vote and the dissent exit (#344 (f), Option A; #576); the sitting routes, the seat's Cancel | `267b449e`, `31836cf8` | `60deef50` |
| SCH-WP6  | Paid consultations paid at request and held on the host's hidden Consultations engagement: a `discovery_call` checkout line, `fn_book_consultation`, refunds on decline, expiry and withdrawal, the call following its sitting, the no-show as the sitting's claim, `get_paid_call_quote` (#581) | `a6fe17fe` | `88164996` |
| SCH-WP9  | One majority denominator, a bounded ballot, courtesy no-shows in Standing (#419)                                     | `44382c08`                                    | `f2e25929` |
| SCH-WP10 | Authoring hidden, `?view=&date=&zoom=&kind=`, windowed reads, Add to a calendar, Month (#413); step 6 by #411        | `44382c08` (built as the unmerged `8851d4dc`) | `f2e25929` |
| SCH-WP11 | S-16's `call_settings` column grant and S-32's `restrictBooking`; the signed-in half in SCH-WP3                      | `942c8dde`, `ac19de8f`                        | — (Wave 0) |
| SCH-WP12 | S-34–S-37 and S-41; S-38 in SCH-WP10; S-40 superseded by #411                                                        | `942c8dde`, `e30b4111`                        | — (Wave 0) |

`44382c08` is a bulk commit with a meaningless message ("hjgj"). SCH-WP1, WP11 and WP12 were Wave 0
packages with no prompt text in this file.

### Run order

| Phase               | Prompts           | Why this order                                                                                                                                                                                                                 |
| :------------------ | :---------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Last**            | SCH-Z1            | The docs sweep and the audit's status column.                                                                                                                                                                                  |

Every SQL prompt of this track has landed: SCH-WP6, the last, on 2026-11-27 (#581).

### 0.1 Cross-track conflicts

None left: SCH-WP6 was the last prompt here to write a migration, a §B.0 hot file or
`live-basket.ts` / `CheckoutBackendService.ts`, and it has landed (#581). SCH-Z1 writes docs only;
pull `DESIGN_SYSTEM.md` and `ROUTING.md` before it edits them.

### 0.2 Cross-track waits

| Step                     | Waits on                                                                                                                                                       | Why                                                                                   |
| :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ |
| Other tracks on this one | I·IW-M13's wait on every SCH SQL step is met (SCH-WP6, the last, landed: #581). FINANCE E3's wait on SCH-WP6 is met. P·WP8 builds on the calendar URL rules SCH-WP10 wrote into `ROUTING.md` (Decision #413), not its own. | Part B §B.3 |

### 0.3 Open decisions (🧑)

No stop is open. The last one, 4 (SCH-WP7 step 6, a started group cohort's dissenters), was ruled on
Decision #344 (f) on 2026-11-27: Option A, a dissent exit refunding the share of the sittings not yet
held, built in SCH-WP7 step 6 (#576). The other stops this file raised are ruled too: 1
(SCH-WP3's re-proposal), 2 and 3 (SCH-WP4b's calendar strategy and platform room) and 5 (SCH-WP8's
held-for-review) on Decision #383; 6 (SCH-WP9's D7 weight) on Decision #419; 7 (SCH-WP10's unmerged
write path, merged 2026-11-03) on Decision #413.

---

## 1. Standard header — paste above EVERY prompt

```text
You are working in the Projective monorepo (Deno 2.x; apps/web Fresh 2 + Vite + Preact islands
with @preact/signals; packages/ui the pure-CSS BEM design system @projective/ui; packages/types the
Zod SSOT @projective/types; packages/backend fat services @server/services/*; supabase/migrations
Postgres with RLS everywhere; Stripe for fiat; calendar and conferencing providers through the
integrations schema).

Before writing code:
  1. Read the root CLAUDE.md and every sub-directory CLAUDE.md on the paths you touch (at least
     documentation/CLAUDE.md, packages/ui/CLAUDE.md, documentation/database/CLAUDE.md when SQL
     changes), then documentation/reference/guardrails.md and
     documentation/reference/pr-checklist.md.
  2. Read documentation/architecture/SCHEDULING_COMPLETENESS_AUDIT.md (§10, the S-nn findings
     cited below; §12, rulings D0-D9 and the shapes they propose) and the
     OWNER RULINGS on Decision #343 (documentation/reference/decisions/decisions-122-126.md;
     grep -n '^| 343 |').
  3. Grep documentation/reference/decisions/README.md for the surface you touch and read the
     decision files it names. At minimum read #56, #71-#75, #171, #203, #208, #211, #212, #217 and
     #343; for money also #126 and #337; for integrations #59, #313, #314 and #335.
  4. Read documentation/database/scheduling/{Tables,Functions,Policies}.md (and
     documentation/database/projects/* for sessions) for the objects you change; PRODUCT_SPEC.md
     §Stage Formats 2 (Session-Based A-D) and §Discovery & Courtesy Calls; finance-model.md §4;
     PRODUCT_MANAGEMENT.md §3.5.

Hard rules (merge gates; reject your own diff if any of these fails):
  Money and time
  - A session's money moves only through the seat primitives (finance.fn_release_seat_escrow,
    fn_refund_seat_escrow, fn_split_seat_escrow) and the wallet primitives behind them. Never UPDATE
    finance.escrows or finance.wallets directly. Integer minor units only. Every sweep is
    idempotent: each money move is guarded on the escrow still being `held`.
  - Never drop columns/FKs of escrows, wallets or stages without asking me.
  - Every window is a security.platform_params row (00005001), read in SQL through
    projects.fn_session_param and passed INTO the pure TS rules
    (packages/types/scheduling/coordination.ts). A value is never a literal in two places; a TS rule
    and its SQL twin are pinned together by coordination.contract.test.ts.
  - Nobody writes a sitting's time or status directly (D0): only the definer doors in 00001155.
    scheduling.fn_enforce_call_transition stays the legality authority for discovery calls, and each
    door names who may make the move. A courtesy call creates no project, stage or ticket and never
    touches W_i.
  - The privacy matrix holds (audit §8): room URLs, passcodes and per-person join links are never
    client-readable except through the party doors (scheduling.get_event_rooms,
    projects.session_join_link). An under-18 viewer books nothing (Decision #208, restrictBooking).
  SSOT & architecture
  - Migrations are consolidated and EDITED IN PLACE (supabase/migrations/vvvvtooo_type_purpose.sql).
    Never append ALTER TABLE ADD COLUMN / ALTER TYPE ADD VALUE patches or a new "fix" file. Each
    statement goes in its category file: 0 enums/tables · 1 functions/triggers · 2 policies/grants
    · 3 views · 4 indexes · 5 seed (00005060 scheduled jobs). A trailing FK file only for a true
    circular dependency.
  - A new table enables RLS (00002001) and states its grants (00002520). The projects schema grants
    ALL on every table to authenticated by default (00002500:116), which is how S-01 happened.
  - A schema or RPC-contract change lands with its Zod schema (packages/types/scheduling/*,
    projects/*, integrations/*), the backend mapper and documentation/database/* in the SAME change.
    A lifecycle change updates PRODUCT_MANAGEMENT.md; a business rule updates PRODUCT_SPEC.md or
    finance-model.md. A prompt that builds a rule marked "Not built yet (Decision #343, ruling X)"
    removes that marker in the same change.
  - Thin routes: HTTP parse + Zod + auth guard ONLY. Logic lives in BookingBackendService,
    ScheduleBackendService, SessionBackendService, IntegrationsBackendService,
    CalendarSyncBackendService and RoomBackendService, and returns ServiceResult<T> (#10). A cron
    route checks its bearer in constant time and answers 404 otherwise
    (apps/web/routes/api/scheduling/cron/horizon.ts is the pattern). Its job is a row in 00005060
    (Decision #203), written only while you own that file.
  - Islands never import Supabase or @server/*; they call /api/* through their feature's core
    service. Signal-first state; useEffect only for external DOM/browser APIs. No useState.
  - Path aliases only; folders components/ islands/ styles/ hooks/ wrappers/ types/ core/; no src/.
  - JSDoc on exports; // #region [Name] … // #endregion; no meta-comments.
  UI (DESIGN_SYSTEM.md; root CLAUDE.md §3)
  - Token-only pure CSS + strict BEM: no hex, no literal radius/duration/shadow/weight, no inline
    style= except packages/ui styleVars(). Anti-card. Anti-tag (§B.11): call and session metadata
    is inline --text-secondary MetaLine text; containers only for controls, lifecycle statuses
    (Tag), required disclosures (InlineNotice) and counts. Headings below --fw-bold; figures that
    change are tabular-nums.
  - Button matrix (§B.8, #157): one filled button per decision region. Press = transform: scale(),
    removed under BOTH reduced-motion channels. Text contrast ≥ 4.5:1 in light, dark and
    data-contrast="high".
  - Gate 10: on an entity-view route the conversion lane IS the transaction; no purchase control in
    the desktop main stage. Gate 11: a control that renders must do something.
  - A new or changed @projective/ui component updates the DESIGN_SYSTEM.md §C.1 roster in the same
    change.
  Product
  - Every new simulatable axis gets its Dev Context Switcher control in the same change:
    DevOverrides + DEV_DEFAULTS, DevOption list, DevContextPanel control, reflect() set AND delete
    (apps/web/features/devtools/, seam apps/web/utils/dev-seam.ts).
  - No bespoke statuses; nothing hard-deleted (archive, active = false, or a terminal status).
  - A NEW contradiction between source docs: do not pick a side. Stop and ask me. If I say to record
    it, re-read documentation/reference/decisions/README.md seconds before writing the row, because
    parallel tracks race for numbers.

Verification:
  - Reproduce the defect first (a SQL probe under supabase/probes/ inside a ROLLBACK transaction, or
    a Deno unit test), then fix. The seed holds ten schedules and four discovery calls
    (documentation/database/Seed.md); a probe builds the rest of its fixture in its own transaction.
  - SQL prompts: see each prompt's VERIFY (SQL) block.
  - Then run `deno task check`, `deno task lint` and `deno task test:unit` (four
    theme-engine.test.ts failures are pre-existing, Decision #96(a)), and `deno fmt` on the files
    you touched only, never a directory. The working tree is CRLF: never sed an existing file.
  - UI prompts: run `deno task dev`, sign in as the seeded personas
    (documentation/database/Seed.md), and capture screenshots at 1440, 900 and 390 px in light,
    dark, data-contrast="high" and data-motion="reduced". Restart the dev server after any
    packages/* edit.
Commit on the branch you were given with a clear message; do not open a PR unless I ask.

When you finish, do the closing duty (documentation/reference/build-prompts.md §2) in the same
commit as the work:
  - In documentation/architecture/SCHEDULING_BUILD_PROMPTS.md: a done prompt leaves the file.
    Delete its section and add its row to §0's Done ledger (ID · what landed · commit · text at
    <commit>^). A partly done prompt keeps only its open steps, with their numbers unchanged, under
    one rewritten Status line. A ruled 🧑 stop becomes the ruled step, with its decision number.
  - Treat any step you built for another prompt the same way, in the file that holds it.
  - Run git grep -n "<ID>" documentation/ and update every place that still calls it open: the
    PRODUCTION_READINESS / USER_FLOWS Track cells, the audit's Status column, other prompts' waits,
    and this file's row in documentation/reference/build-prompts.md §3.
  - If the file has no prompts left, delete it, log it in build-prompts.md §4 and repoint its links.
```

---

## 8. Last — Docs

### SCH-Z1 — Scheduling docs sweep and audit status

> **Status 2026-11-23:** step 3 landed in `8a3fd595` (the consolidated audit carries its title, and
> S-32's sentence sits in its row); steps 1, 2 and 4–6 below are open. Step 6 is SCH-WP8's residue.

```text
PROMPT SCH-Z1: Scheduling documentation sweep

ROLE: Documentation steward. Runs after every prompt above has merged.

FILES:
  - documentation/database/{scheduling,projects,integrations}/*
  - business/PRODUCT_SPEC.md (§Stage Formats 2 Session-Based A-D, §Discovery & Courtesy Calls,
    §Dispute Resolution 3); business/finance-model.md §4 and §16.3; PRODUCT_MANAGEMENT.md §3.5
  - architecture/SYSTEM_ARCHITECTURE.md (§Integration Blueprints 2-3, §Scheduled jobs, §Edge
    Functions & Webhooks, the Environment Variable Contract); architecture/ROUTING.md;
    design-system/DESIGN_SYSTEM.md (§C.1)
  - api/EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md (§3.4, §7, §9.4, §10, §12)
  - architecture/SCHEDULING_COMPLETENESS_AUDIT.md (the §10 Status column: Fixed by <prompt> /
    Open; the banner's status line)
  - supabase/migrations/00001260_functions_finance_disputes.sql (a header comment only, step 6)
  - the decision rows #343 and #59: each ruling marked built by its prompt; #59's flag resolved by
    #343 ruling C4 (c)

STEPS:
  1. Rollup, not restatement (documentation/CLAUDE.md rule 2): each satellite links to the SSOT
     line a prompt wrote, rather than repeating it.
  2. Every "Not built yet (Decision #343, ruling …)" marker is gone where its prompt merged, and is
     still accurate where it did not.
  4. finance-model.md §4 (:192) says a freelancer cancel refunds "all remaining sessions". Align it
     with PRODUCT_SPEC (:130, :352) and Decision #171 (D): a full refund at any time, which on a
     1-1 block means every sitting not yet started.
  5. Every 🧑 in this file's §0.3 ends Resolved (with its ruling) or Open with an owner. A new
     contradiction a prompt found is logged per root §8; re-read the decision index seconds before
     writing the row.
  6. 00001260's header diagram (:10) still says "both in the room ≥ 80 % — dismissed". Since
     SCH-WP8 the attendance audit dismisses strictly above the threshold: correct the comment, in
     place.

ACCEPTANCE:
  - grep -rn "Not built yet" documentation | grep "#343" lists only work that has not merged.
  - Every function, trigger, job and route named in SCH-WP2 to SCH-WP10 (their text at `f2e25929`)
    and in SCH-WP6 and SCH-WP7 appears in documentation/database/* or ROUTING.md.
  - The audit's Status column has no blank cells.
```
