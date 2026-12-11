# Identity Build Prompts — Claude Code Work Orders for Identity, Privacy, Workspaces & Access Control

> **Status: WORK ORDERS, not binding.** Self-contained Claude Code prompts for track I of
> `FOUNDER_QUESTIONNAIRE.md` Part B §B.3: the identity, privacy and workspace rulings of Decision
> #336 (I1–I4, S7, Q0.2 (b) and (c)), the findings they settle in
> [`IDENTITY_AND_WORKSPACES_AUDIT.md`](IDENTITY_AND_WORKSPACES_AUDIT.md) (`IW-*`, `K*`, `F*`) and
> SEC G16 from [`SECURITY_MODERATION_AND_AI_GAPS.md`](SECURITY_MODERATION_AND_AI_GAPS.md). It also
> owns the open rows of [`PRODUCTION_READINESS.md`](../readiness/PRODUCTION_READINESS.md) §C
> (Security & access control); §0.6 maps each row to its prompt.
>
> **Verified against code 2026-11-23 at `f2e25929`.** 4 open, 21 done (§0 ledger).
> Runnable now: X2 (its 🧑 ruled A, #529); X1 stops at its 🧑 at once. RLS1 waits on the F, P and C
> SQL steps and RED WP2 (§0.4).
>
> **This file holds open work only.** A session that runs a prompt prunes it here when it finishes
> (§1's closing duty; [`build-prompts.md`](../reference/build-prompts.md) §2).

**How to run them:** in the §0 order, each in its **own fresh session**, after the standard header
(§1). Every prompt cites its evidence by finding ID and its ruling as `(Decision #336, ruling X)`. A
prompt marked **🧑 DECISION** stops and puts the named question to a human before it changes
behaviour, with options and a recommendation. ⚖️ marks a ruling that stands pending counsel: build
it behind a dial or a flag that stays off, and never switch it on. **Migrations are edited in
place** (root `CLAUDE.md` §1); every prompt names the category file it edits. File:line anchors were
re-checked at `f2e25929`.

Fixed outside these prompts, for Z1's status columns: IW-C1's column half and IW-H1 (`660c9658`);
IW-H3, IW-M1/K10, IW-M2, IW-M3 and IW-H8 (`12a80862`); IW-H7, IW-M6 (RLS on, nothing dropped),
IW-M8, IW-H4/IW-M4/K6, IW-L1, IW-L2, the `teams.visibility` CHECK and `org.fn_is_minor` failing
closed (`81a108f0`); IW-M9 (`4c9482a2`); IW-D1–D5 (`e30b4111`). HK1 finished IW-M6 and
IW-M10 (§0.0).

---

## 0. Run order & dependencies

### 0.0 Done

| ID   | What landed                                                                                        | Commit                                                 | Text at                                                   |
| :--- | :------------------------------------------------------------------------------------------------- | :----------------------------------------------------- | :-------------------------------------------------------- |
| OWN1 | `create_enterprise` provisions the owner's profile in the same transaction (IW-H2, IW-M7, K3, F4)  | `96599cea`                                             | `f2e25929`                                                |
| OWN2 | Step 1.6 asks for the owner; a profile-less owner completes it at the next sign-in                 | `aaaeab07`                                             | `f2e25929`                                                |
| SAC1 | Deny-by-default `EXECUTE` in every schema; `function_grants.sql` covers them all (C6, C7, C9, C10) | `36b25912` (+ `6c44320a` C26/C28/C29, `b9477d96` #477) | `f2e25929` (`readiness/SECURITY_ACCESS_BUILD_PROMPTS.md`) |
| SAC2 | `search.fn_log_query` takes no user id and is `query_logs`' only writer (C8, #462)                 | `67d9c9d2`                                             | `f2e25929` (`readiness/SECURITY_ACCESS_BUILD_PROMPTS.md`) |
| SAC3 | A person's POST marks a conversation read; no GET writes, pinned by a test (C11, #478)             | `f52a8502` (+ `919bb0ef` #478 (a))                     | `f2e25929` (`readiness/SECURITY_ACCESS_BUILD_PROMPTS.md`) |
| SAC4 | The root middleware origin-checks every page form post by construction (C12, #475)                 | `68396ea9`                                             | `f2e25929` (`readiness/SECURITY_ACCESS_BUILD_PROMPTS.md`) |
| SAC5 | 68 planned segments reserved in TS and SQL, pinned by an equality test (C22, #444 (c))             | `c062b5ab` (+ `4e5bfc33` C25)                          | `f2e25929` (`readiness/SECURITY_ACCESS_BUILD_PROMPTS.md`) |
| SAC6 | `deno task auth:parity` and the hosted auth runbook, the tooling for C13–C16 (#465)                | `6cc5611f`                                             | `f2e25929` (`readiness/SECURITY_ACCESS_BUILD_PROMPTS.md`) |
| HK1  | IW-M6's two dead `security` tables dropped; the seven split-table CASCADEs and `enterprise_members.user_id` are ON DELETE RESTRICT (IW-M10, K11, IW-L7; #614) | `ea2765cf` | `ea2765cf^` |
| SSO1 | The SSO entry exists only behind `AUTH_SSO_ENABLED` (off); `/api/auth/sso` answers 404 while off (IW-M11's panel, K8, F6; #613) | `67bd9e6e` | `67bd9e6e^` |
| MFA1 | Opt-in TOTP for everyone: Settings enrolment (a backup offered), the sign-in code step that holds the session, `StepUpDialog`, the `aal` claim and dev axis, recovery by an operator reset after re-verification (IW-M12; #612) | `9e1f5ccc` | `9e1f5ccc^` |
| ERA1 | An account erasure reaches every personal row: every person foreign key classified ERASE · HOLD · KEEP-ANONYMISED in `account_erasure_scope.sql`; revisions emptied outside a dispute hold; the erased files' bytes swept and confirmed (IW-H6, K1, SEC G16 = CAS S17; #616) | `daafc08b` | `daafc08b^` |
| ERA2 | Both erasure windows and every §17 retention period are dials read by `security.fn_retention_period`; an explicit freelancer erasure waits ≤ 30 days beside the 90-day switch, both wordings in Settings; `security-log-retention` blanks old audit-log network detail and deletes GoTrue's old trail; Privacy Policy 1.2 DRAFT (K2, F2, audit §6.5; OPS4 had built step 3; #620) | `ecca30ec` | `ecca30ec^` |
| ERA3 | Scheduling an erasure leaves every seat (`org.fn_leave_all_seats`), a switch to client and the explicit erasure the team seats only, behind an `owns_teams` blocker; the stake redistributes by the split rule; Settings lists the seats before CONFIRM; a cancel restores none (IW-H5, K7, F3; #610 (A), #623) | `1f5c2e86` | `1f5c2e86^` |
| ERA4 | The account erasure first captures a legal hold (the identity set as one Vault secret, service role only), destroyed by `security-legal-hold-purge` once its classes pass under the current dials; `security.erasure_log` takes a PII-free tombstone per completed erasure, which the erasure sweep PUTs to the `ERASURE_TOMBSTONE_*` bucket and confirms; `security.replay_erasures` and the SYSTEM_ARCHITECTURE restore runbook; Privacy Policy 1.3 DRAFT (K1, F1; #610 (B), #631) | `ERA4SHA` | `ERA4SHA^` |
| LOW1 | The Low identity findings: IW-L3's comments, IW-L4's switch tests, IW-L5's restricted Settings refusal, the shared `readUserSession`, IW-L6's enterprise arm recorded (items 1–3, 8, 9); then `/join` reads its OAuth pre-fill from the verified session and its under-13 lock from the server's cookie, `/register` · `/onboarding` · `/reset` answer 308, and `safeRedirect` refuses every `/api` door but the two download doors (items 4–7; C24) | `75b39a6d`, `e8b563b8`, `6b4cf32b`, `77b44320` (+ `78b2ea3b` items 4–7) | `78b2ea3b^` |
| MIN1 | Under 16, no Marketing on any channel and no newsletter, one global rule: `comms.fn_marketing_barred` at the notify engine's channel resolution, its unread escalation and both digest steps; the newsletter door refuses an address a person under 16 holds (`PM403`) and the service a signed-in account under 16, with the sentence Settings shows in place of its Marketing switches (hidden from a server-read age); every cookie classed essential or preference by a test; the dev axis's 13–15 position (K9, F8 (ii); #336 ruling I4) | `2153d99a` | `2153d99a` |
| ARC1 | An archived team or business projects every member to `view`, re-synced on archive and restore; a team's archive waits for `wallet_balance`, `pending_funds` and `pending_payouts`; an archived team takes no money in (`org.fn_assert_team_not_archived` in the top-up, its replay, the transfer in, the deposit-rule doors and the simulator); probe `team_archive_money.sql` (IW-M5). One finance follow-up: §0.4 | `580a4a89` | `580a4a89^` |
| MFA2 | The six sensitive actions ask for a code from the last 10 minutes (`step_up_window_minutes`) and a live session: the route guard with its 30-second session check and the step-up dialog on each action, and `security.fn_assert_step_up` inside the doors (ownership transfer, a reserved right added, erasure, the sign-in change); erasure and the sign-in change admit a person without an authenticator at `aal1`, the sign-in change behind its current-password re-check and an erasure behind a typed CONFIRM only, its #729 (B) password re-check not built (PRD-C43) (IW-M12, F9; #729) | `22b3a386` (app) + `94da491d` (SQL) | `22b3a386^` |
| MFA3 | `finance.begin_payout` and `finance.record_payout_account` ask the step-up themselves (the service role passes: the payout-schedule sweep, the webhook's account sync); a two-step reset holds withdrawals `mfa_reset_hold_hours` (72) outside the ⚖️ AML switch, its wait named in the notice, the reset message, the operator console and the recovery panel (IW-M12; #336 I3 (a), #612 (B)) | `34e5c526` | `34e5c526^` |
| MIN2 | The adult-proxy model behind `org.minor_workspace_proxy`, seeded off (⚖️ pending counsel): on, a minor takes only a business member's seat, on a business with an adult owner and a verified vault, with no money right (`org.fn_money_capabilities`) and `view` on the vault, through the invitation and invite-link doors too; team and enterprise seats stay refused (#336 I4, #611 (A)) | `5dc3eac9` | `5dc3eac9^` |

### 0.1 Run order

| Phase                     | Prompts                   | Lane                   | Why this order                                                                                                                                                      |
| :------------------------ | :------------------------ | :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **2 — Approved hygiene**  | ✅ HK1 (#614)             | SQL                    | Landed (§0.0).                                                                                                                                                      |
| **3 — The erasure chain** | ✅ ERA1 (#616) → ✅ ERA2 (#620) → ✅ ERA3 (#623) → ✅ ERA4 (#631) | SQL | Landed (§0.0): scope, windows, seats, then the vault, which captures the identity set before ERA1's erasure blanks it. |
| **4 — SSO hidden**        | ✅ SSO1 (#613)            | app                    | Landed (§0.0).                                                                                                                                                      |
| **5 — Archive**           | ✅ ARC1                   | SQL                    | Landed (§0.0).                                                                                                                                                                    |
| **6 — MFA and the guard** | ✅ MFA1 → ✅ MFA2 → ✅ MFA3    | app · SQL+app · SQL    | Landed (§0.0; #612, #729).                                                                                                                             |
| **7 — Minors**            | ✅ MIN1; ✅ MIN2 (§0.0)    | app (+1 SQL step); SQL | Landed (§0.0). MIN2's flag stays off until counsel approves it (⚖️).                                                                                                     |
| **8 — Last**              | RLS1                      | SQL                    | It breaks every invoker reader of other people's names, so every other track's readers move first.                                                                  |
| **Any time**              | ✅ LOW1                   | app                    | Landed (§0.0).                                                                                                                                                      |
| **Any time (you)**        | The hosted auth runbook   | —                      | Not a prompt. SAC6 built `deno task auth:parity` and the runbook; you apply it once per hosted environment (PRD-G8). No agent changes a hosted setting. C13–C16.    |
| **Roadmap**               | X1, X2                    | docs · SQL             | X1 stops at its 🧑. X2's 🧑 is ruled A (#529): LG7 built the signals and the hold; X2 builds the dormant flags and queue. |
| **Last**                  | Z1                        | docs                   | Docs sweep and the audit status columns.                                                                                                                            |

- **Part B names.** §B.3's steps map onto this file as:
  - the erasure chain = ERA1 → ERA4 (all done, §0.0);
  - the F6 SSO-panel flag = SSO1 (done, §0.0);
  - IW-M5 = ARC1 (done, §0.0);
  - MFA + session guard = MFA1 → MFA2 → MFA3 (all done, §0.0);
  - IW-M13 = RLS1.
  - Not in §B.3: HK1, LOW1, MIN1 and MIN2 (done, §0.0), X1 and X2.
- **One identity SQL session at a time.** The SQL chain (✅ ARC1 →
  ✅ MFA2 → ✅ MIN2 → RLS1) is serial, so the track holds at most one of the two shared-DB slots (§B.0
  rule 1). App-lane prompts (MIN1's app half) run beside it.

### 0.2 May not run in parallel (same files)

- None left: MFA2, MFA3 and MIN2 landed (§0.0). A later prompt that edits `00002510` still runs
  alone, across **all** tracks.

### 0.3 Cross-track conflicts (§B.0 hot files)

| Hot file                             | Identity prompts                       | Other writers (§B.0)                              | Rule                                                                                                                                        |
| :----------------------------------- | :------------------------------------- | :------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `00001240` (finance money)           | none open (MFA3 landed, §0.0)          | FBP DB1–DB8, PM-WP4                               | —                                                                                                                                           |
| `00005060` (jobs)                    | none open (ERA2's and ERA4's rows landed, #620, #631) | finance, comms, PM, scheduling, security | One writer at a time. Use the `to_regproc` dormant-row guard jobs-sql uses. `search-query-log-retention`, `security-log-retention` and `security-legal-hold-purge` are seeded: no edit. |
| `00001155` (sessions)                | —                                      | every SCH work package                            | No identity prompt touches it.                                                                                                              |
| `00001020` (workspaces)              | none open (ERA3, ARC1, MFA2 and MIN2 landed) | SA G4 = F's payout gate (M4); also F·splits (M10) | Never at the same time as F's payout-gate or splits prompt.                                                                                 |
| `00001060` (erasure)                 | none open (ERA1–ERA4 and MFA2 landed)  | SEC G16 (landed with ERA1, #616); T&S P1d's arm (landed with ERA4, #631) | The T track never writes this file: P1d's `ops.refusal_counts` arm landed in this chain.                                    |
| `00001300` (comms)                   | none open (ERA1 landed one exception, #616) | SEC L2/L4–L8, CAS messaging                  | The erasure's message clause lives in `00001060` and reads comms tables; ERA1 allowed it one change in `tg_message_revisions_append_only`. Its probe is the contract (§0.4). MIN1 edited `00001310`, M's notify file (landed, §0.0). |
| `00002510` (grants)                  | none open (MFA2, MFA3, MIN2 landed)    | many                                              | One writer at a time; rebase on the latest main before editing.                                                                             |
| `stripe-webhook.ts` + `00001230`     | none open (MFA3 landed, §0.0)          | SBP S4 (FBP DB6 landed, #532)                     | —                                                                                                                                        |
| `live-wallet.ts` / `wallet-scope.ts` | RLS1 (its `users_public` reads)        | RED WP2 (FBP SV5 merged, #588)                    | RLS1 after both.                                                                                                                            |
| `features/devtools` + `dev-seam.ts`  | none open (MIN1 landed)                | FBP UI3; SBP S4, S6                               | One writer at a time.                                                                                                                       |

Shared files outside §B.0 that still collide:

- `00001210`: RLS1's `finance.list_ledger` move, against any open F·DB prompt on that file.
- `00001400`: avoided on purpose. The retention sweeps live in `00001060` §7 (OPS4's
  `search.fn_prune_query_logs`, ERA2's `security.fn_prune_security_logs` and `fn_retention_period`,
  #620), because M·search (CAS S11/S14, RED WP14) edits `00001400`.
- `00005001`: each prompt adds its own `#region` with its own statement (Decision #274), so these
  writes are parallel-safe.
- `features/wallet/` dialogs: MFA2's withdrawal hook landed (`22b3a386`); F·UI2/UI3 build on it.

### 0.4 Cross-track waits

- **Every schema window ↔ `account_erasure_scope.sql`** (ERA1 landed, #616). The probe fails on any
  foreign key onto a person that its lists do not classify, MS1's tables included: a later window
  that adds one classifies it there and in `database/org/Functions.md` § Account lifecycle, and makes
  the erasure reach it if it is ERASE. T&S P1d's `ops.refusal_counts` joins it the same way.
- **ERA3 ↔ F·splits (M10).** Met: ERA3 landed (#623) and reaches the split rule only through
  `org.fn_rebalance_departed_stake`; a later change to that rule keeps `erasure_seats.sql` and
  `workspace_member_stakes.sql` green.
- **ARC1 → F (one door left).** ARC1 wrote the helper and, with no F window open, the callers too:
  the top-up and its replay, the transfer in, the deposit-rule doors and the simulator refuse
  an archived team. `finance.settle_card_payment` (`00001230`) is F's: it credits a team card top-up
  captured after the archive, where a business's is held for reconciliation (`business_archived`,
  #248 (k)). The team's twin needs its reconciliation code in the ops view, the refund door and
  `ledger-health.ts`.
- **MFA2 → F·UI2/UI3.** Met: MFA2 wired the step-up into the withdrawal dialog (`WalletDialogs.tsx`,
  `22b3a386`).
- **MFA3.** Landed (`34e5c526`) on `00001240` and `00001230`.
- **F·E1 ← MFA2/MFA3 (both landed).** The money-lifecycle E2E must step up before it withdraws
  (TOTP codes generated from the secret enrolled in the test).
- **MIN1 and the notify engine.** Landed (§0.0): the rule sits at the engine's channel resolution
  (`comms.fn_marketing_barred`, `00001310`).
- **RLS1 ⏳** the F, P and C SQL steps, and RED WP2 (`live-wallet.ts`; F·SV5 merged, #588).

### 0.5 Open decisions and contradictions

**⚖️ pending counsel on this track:** I1's retention values (dials built, ERA2, #620), the PITR
statement and the legal hold's contents (built, ERA4, #631), the AML "No" (X2), and I4's proxy
(built off, MIN2, §0.0).

**🧑 stops in this file:**

1. **HK1 (conditional).** Done (#614) without a stop: #335 (h) was still unruled, so the table was
   dropped as Q0.2 (b) rules.
2. **ERA3.** Which seats the freelancer-profile scope leaves. **Ruled (#610 (A)):** team seats only,
   plus an `owns_teams` blocker on that scope. Built (#623).
3. **ERA4.** Where the PII-free erasure tombstone lives outside the database. **Ruled (#610 (B),
   A′):** export it before any restore, and the erasure sweep writes each tombstone to an external
   write-only bucket in the run that completes it. Built (#631), with a confirmation-marker table
   for #610 flag (a).
4. **MFA1.** Recovery when an authenticator is lost. **Ruled A (#612)** and built: a second
   authenticator, plus an operator reset after re-verification; the reset's 72-hour withdrawal hold
   is its own live dial, which MFA3 built (§0.0).
5. **MIN2.** Proxied minors on teams. **Ruled A (#611):** business seats only until counsel designs
   team work. Built (MIN2, `5dc3eac9`).
6. **X1.** When the verified-domain, SAML and JIT build starts. Recommended: when the first
   Enterprise customer asks.
7. **X2.** Who builds the dormant AML programme. **Ruled A (#529):** LEGAL_COMPLIANCE LG7 built
   the signals, their reader and the Safety Hold; this track builds the flags.

**Contradictions logged in Decision #344, unruled:**

- (a) **Q0.2 (b) vs the providers spec** (#344 (h)). The owner approved dropping
  `security.turnstile_verifications`. `EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md`
  §Turnstile steps 4 and 6 (Proposed, Decision #335 flag (h), unruled) write app-side Turnstile
  verifications into it and propose a 30-day purge. **CLOSED 2026-11-30 (#614):** #335 (h) stayed
  unruled, so HK1 dropped the table, and the spec's steps 4 and 6 record the drop.
- (b) **Team seats on a freelancer-profile give-up** (#344 (n)). Ruling I1 (c), PRODUCT_SPEC and
  `PRODUCT_MANAGEMENT.md` §3.5 cover the account erasure: it leaves every team and business seat.
  What switching to client does to a person's team seats was not ruled (ERA3's 🧑). **RULED
  2026-11-30 (#610 (A)):** team seats only, plus an `owns_teams` blocker. Built (#623).
- (c) **The proxy model vs the persona rules** (#344 (i)). PRODUCT_SPEC lets a proxied
  13–17-year-old "contribute within a Team or Business". Decision #228 (A) makes Teams the
  freelancer side (`org.fn_assert_team_persona`), and #190/#192 give nobody under 18 a freelancer
  persona (MIN2's 🧑). **RULED 2026-11-30 (#611 (A)):** business seats only; PRODUCT_SPEC narrowed.

**Architect defaults** (confirm or override before the prompt runs; none blocks):

- **ERA4 (built as the default, #631).** The hold stores the dates its classes run from and the
  jurisdiction, never a computed purge date, so a changed dial applies at the next purge.
- **MFA2 (built as the default, `94da491d`).** The SQL step-up helper also checks that the session
  is live.
- **ARC1 (built as the default).** A `pending_funds` team-archive blocker sits beside
  `wallet_balance`; ARC1 also added `pending_payouts`, the business's twin.

### 0.6 PRODUCTION_READINESS §C — row → work order

The rows of [`PRODUCTION_READINESS.md`](../readiness/PRODUCTION_READINESS.md) §C that are still
open. A prompt's session updates the rows named against it here (§1, READINESS).

| Row     | Gate | Crit     | Work order                                | The row flips to ✅ when                                                          |
| :------ | :--- | :------- | :---------------------------------------- | :-------------------------------------------------------------------------------- |
| PRD-C13 | UAT  | High     | You: the hosted auth runbook (SAC6, #465) | `deno task auth:parity` is green against the hosted project                       |
| PRD-C14 | UAT  | High     | You: the hosted auth runbook              | Parity green, and one dated live Google sign-in recorded                          |
| PRD-C15 | PROD | High     | You: the hosted auth runbook              | Parity green; the hosted widget, keys and secret set; a dated refused token, live |
| PRD-C16 | PROD | Normal   | You: the hosted auth runbook              | Parity green                                                                      |
| PRD-C21 | PROD | Normal   | RLS1 (§9), last of all                    | RLS1 lands                                                                        |
| PRD-C24 | PROD | Normal   | ✅ LOW1 items 4–7 (`78b2ea3b`)             | Landed: ✅                                                                        |

- **Done:** C6, C7, C9, C10, C26, C28, C29 (SAC1; C6's other claimant,
  [`TRUST_SAFETY_BUILD_PROMPTS.md`](TRUST_SAFETY_BUILD_PROMPTS.md) P2d step 4, is done with it), C8
  (SAC2), C11 (SAC3), C12 (SAC4), C22 and C25 (SAC5), C27 (`18e51318`, #482), C23 (HK1, #614),
  C18 (SSO1, #613), C19 (ERA1–ERA4, #616, #620, #623, #631), C34
  (MARKETPLACE SC6, #655), C17 (MFA1–MFA3, #612, #729), C20 (MIN1, MIN2 and LOW1 item 3, #336 I4),
  C31 (#478 (d), #730, `b1139724`), C32 (#478 (e), `462650a8`) and C41 (#741, `5546a7f7`).
- **No work order yet** (no prompt in their Track cells at `f2e25929`): C33 (#482 (b)), C35 and
  C36. C30 is ⏸ (#478 (a)). C42, a payout schedule saved without a code (found by MFA3), waits for
  an owner ruling. C43, the password re-check #729 (B) keeps for an erasure without an
  authenticator (found by MFA2's app half), is MFA2's follow-up.
- **What UAT needs from §C:** the hosted runbook for C13 and C14; outside this file, C35.
- **Hosted rows (C13–C16)** need a hosted Supabase project (PRD-G8). Each goes to ✅ with that
  environment's parity output; C14's evidence also needs a dated live Google sign-in, and C15's a
  dated refused-token check.

---

## 1. Standard header — paste above EVERY prompt

```text
You are working in the Projective monorepo (Deno 2.x; apps/web Fresh 2 + Vite + Preact islands
with @preact/signals; packages/ui the pure-CSS BEM design system @projective/ui; packages/types the
Zod SSOT @projective/types; packages/backend fat services @server/services/*; supabase/migrations
Postgres with RLS everywhere; Supabase Auth (GoTrue) with public.custom_access_token_hook; Stripe
Connect Express).

Before writing code:
  1. Read the root CLAUDE.md and every sub-directory CLAUDE.md on the paths you touch (at least
     documentation/CLAUDE.md; documentation/database/CLAUDE.md when SQL changes;
     packages/ui/CLAUDE.md for UI), then documentation/reference/guardrails.md and
     documentation/reference/pr-checklist.md.
  2. Read documentation/architecture/IDENTITY_AND_WORKSPACES_AUDIT.md (finding IDs IW-*, conflicts
     K1-K12, questions F1-F9), and the documentation/readiness/PRODUCTION_READINESS.md rows that
     IDENTITY_BUILD_PROMPTS.md §0.6 maps to your prompt. Then read Decision #336 in
     documentation/reference/decisions/decisions-122-126.md (grep -n '^| 336 |'): its OWNER
     RULINGS are the law here. The ruling table is FOUNDER_QUESTIONNAIRE.md Part C, and this
     file's §0 lists the open stops.
  3. Grep documentation/reference/decisions/README.md for the surface you touch and read the
     decision files it names. At minimum: #87, #150, #151, #156, #185, #190, #192, #193, #196,
     #201, #205, #207, #208, #226, #228, #230, #231, #238, #270, #274, #318, and #337 (ruling
     M10) wherever splits move.
  4. Read documentation/database/{org,security}/{Tables,Functions,Policies}.md for every object you
     change. Read PRODUCT_SPEC.md §Authentication, onboarding and the age guardrails, and
     §Identity, Taxes & Compliance. Read finance-model.md §17 (retention) and
     PRODUCT_MANAGEMENT.md §3.5.
  5. The verified state in IDENTITY_BUILD_PROMPTS.md is as of main @ f2e25929. Re-check every
     file:line against the current tree before you rely on it: another track may have landed since.

Hard rules (merge gates; reject your own diff if any fails):
  Identity & privacy
  - Age is DERIVED from users_public.dob at every call (org.fn_age_years, fn_is_minor,
    fn_assert_adult). Never store an age or trust a client flag. fn_is_minor fails CLOSED: an
    auth.users identity with no profile row is not provably adult. Never loosen that.
  - The acting context is a preference, never a grant. No RLS policy reads JWT claims, and every
    write RPC re-checks fn_member_can or a current seat. Claims drive chrome and scoping only.
  - Identity writes go through SECURITY DEFINER doors with search_path = '' and an explicit grant
    in 00002510. No client INSERT/UPDATE/DELETE policy on an org or security identity table.
  - EXECUTE is deny-by-default in every schema (Decision #477): a new function runs only for the
    roles you grant it to by name in 00002510. An anon grant joins supabase/probes/
    function_grants.sql's allowlist with a reason line, and a definer that takes a user or actor
    uuid joins its reviewed list.
  - The service role is used only before a session exists, or inside a definer or cron door (the
    AuthBackendService precedent). A signed-in request runs under the user's JWT.
  - Nothing is hard-deleted (archive, status or tombstone) EXCEPT what erasure must destroy by law,
    after the Decision #156(a) precedent for GoTrue identities and sessions. Name each such DELETE
    in documentation/database/*/Functions.md with its retention class (finance-model.md §17).
  - ⚖️ items are built behind dials or flags; their values are counsel's: retention periods, the
    AML posture, the PITR statement, the minors proxy. Never switch a ⚖️ flag on. Legal copy in
    features/legal/core/content/ stays a DRAFT version pending legal review (Decision #270).
  SSOT & architecture
  - Migrations are consolidated and EDITED IN PLACE (vvvvtooo_type_purpose.sql). Never append an
    ALTER patch or a new "fix" file. Each statement goes in its category file:
      0 tables: 00000011 org, 00000012 security;
      1 functions: 00001001 security context, 00001010 onboarding, 00001020 workspaces,
        00001040 profiles, 00001060 account lifecycle, 00001700 token hook, 00001810 auth triggers;
      2 policies and grants: 00002001, 00002010, 00002019, 00002510, 00002520;
      4 indexes: 00004001, 00004002;
      5 seed: 00005001 params and flags (your own #region, Decision #274), 00005060 jobs.
  - The Additive Rule: never drop a table, column or FK without the owner's approval. The only
    approved drops and FK changes on this track, Q0.2 (b) and (c), landed in HK1 (#614).
  - A schema or RPC-contract change lands in the SAME change with: its Zod schema
    (packages/types/org/identity.ts and friends; identity-tables.contract.test.ts pins every
    identity column), the backend mapper, and documentation/database/*. Also in the same change:
      a lifecycle change → PRODUCT_MANAGEMENT.md;
      a business rule → PRODUCT_SPEC.md (numbers in finance-model.md);
      a route or URL state → ROUTING.md;
      an env key → SYSTEM_ARCHITECTURE.md §Environment Variable Contract and .env.example.
    A prompt that builds a rule marked **Not built yet** or **Planned** removes that marker.
  - Thin routes: HTTP parse + Zod + auth guard only. Logic lives in packages/backend/services/*
    and returns ServiceResult<T> (Decision #10). Islands never import Supabase or @server/*; they
    fetch /api/*.
  - Signal-first state; useEffect only for external DOM or browser APIs; no useState. Path aliases
    only; folders components/ islands/ styles/ hooks/ wrappers/ types/ core/; no src/. JSDoc on
    exports; // #region [Name] … // #endregion; no meta-comments.
  UI (DESIGN_SYSTEM.md; root CLAUDE.md §3)
  - Token-only pure CSS and strict BEM: no hex, rgb, or literal radius, duration or shadow; no
    inline style=. apps/web/features/auth/styles/styles.gate.test.ts polices the auth sheets (Wave
    0); keep it green. /join stays fixed, viewport-height and non-scrolling (PRODUCT_SPEC).
  - Headings never ≥ --fw-bold; changing figures use tabular-nums; anti-card and anti-tag rules
    hold. Press feedback is transform: scale(), removed under BOTH reduced-motion channels. A
    control that renders must do something (§3.11). A new or changed @projective/ui component
    updates the DESIGN_SYSTEM.md §C.1 roster.
  Product
  - Every new simulatable axis gets its Dev Context Switcher control in the same change:
    DevOverrides + DEV_DEFAULTS, the DevOption list, the DevContextPanel control, and reflect()'s
    set AND delete (apps/web/features/devtools/, seam apps/web/utils/dev-seam.ts). A dev override
    is honoured only when DENO_ENV is development by name (Wave 0, IW-M1).
  - A NEW contradiction between source docs: do not pick a side. Add a decision row (the newest
    decisions-*.md plus a README index line; re-check the next free number right before writing)
    and ask me.
  - READINESS (Decision #444): in the same change, update documentation/readiness/
    PRODUCTION_READINESS.md: the rows §0.6 names for your prompt — status, and evidence naming your
    commit and decision; recompute your area's line and the three tier rows of the Scoreboard
    (score = Σ weight × credit / Σ weight; ✅ 1 · 🟡 0.5 · ❌ 0; Critical 3 · High 2 · Normal 1; ⏸
    rows excluded); add one line to §Score history. Update USER_FLOWS.md if a flow's status
    changes. A gap you find and do not fix gets a new row at the end of its area, never silence.

Verification: reproduce the defect first, then fix. Use a rollback-safe probe under
supabase/probes/ (BEGIN … ROLLBACK) or a Deno unit test.
  SQL prompts: run probes with `deno task test:probes`. At most 2 SQL sessions run at once on the
  one local DB, on disjoint migration files; announce each reset before you run it. Finish with
  your own clean `deno task test:probes:fresh` (db:reset plus every probe).
  Every prompt: then run `deno task check`, `deno task lint`, `deno task test:unit`, and `deno fmt`
  on the files you touched only, never a directory. Edit docs with an editor tool, never sed.
  Compare any red unit test with main before calling it yours (theme-engine failures are
  pre-existing, Decisions #96 (a) and #157 (m)).
  UI prompts: also run `deno task dev`, sign in as the seeded personas
  (documentation/database/Seed.md), and capture 1440, 900 and 390 px in light, dark,
  data-contrast="high" and data-motion="reduced".
This checkout may be shared with other sessions: never switch branch, never stash, stage only your
own hunks. Commit on the branch you were given. Do not push or open a PR unless I ask.

When you finish, do the closing duty (documentation/reference/build-prompts.md §2) in the same
commit as the work:
  - In documentation/architecture/IDENTITY_BUILD_PROMPTS.md: a done prompt leaves the file. Delete
    its section and add its row to §0's Done ledger (ID · what landed · commit · text at
    <commit>^). A partly done prompt keeps only its open steps, with their numbers unchanged, under
    one rewritten Status line. A ruled 🧑 stop becomes the ruled step, with its decision number.
  - Treat any step you built for another prompt the same way, in the file that holds it.
  - Run git grep -n "<ID>" documentation/ and update every place that still calls it open: the
    PRODUCTION_READINESS / USER_FLOWS Track cells, the audit's Status column, other prompts' waits,
    §0.6's row map, and this file's row in documentation/reference/build-prompts.md §3.
  - If the file has no prompts left, delete it, log it in build-prompts.md §4 and repoint its links.
```

---

## 9. Phase 8 — Last: the `users_public` row policy (IW-M13)

### RLS1 — `org.users_public` rows follow profile visibility

```text
PROMPT RLS1: org.users_public rows follow profile visibility

ROLE: Postgres RLS engineer and backend-services engineer. SQL lane, LAST in the track.
⏳ the F, P and C SQL steps; RED WP2 (live-wallet.ts; F·SV5 merged, #588): §0.4.

CONTEXT:
  Findings: IW-M13. The users_public SELECT policy admits every signed-in account to every row
  (00002010:10-13). So the names, handles, headlines and interests of PRIVATE profiles, minors'
  included, are enumerable. IW-C1's column half is already fixed (00002520).
  The rule restored: PRODUCT_SPEC's 13-17 rules 3 and 5, and SA:2788. No ruling is needed. It runs
  last because it breaks every invoker reader of other people's names.

FILES:
  - supabase/migrations/00002010_policies_org.sql: the policy at :10-13 becomes own row OR
    org.fn_profile_visible('user', user_id).
  - The invoker readers, each moved to a definer or onto org.get_party_cards (00001040:1067).
    Since #481 that card answers only people org.fn_party_visible admits (visible, or a shared
    conversation, notification, workspace or project), so a reader moved onto it inherits that
    rule: check that each surface's people share one of those contexts with the viewer.
    - org.view_business_staff (00003001:7);
    - projects.get_dashboard_projects (00001100:550);
    - catalogue.get_client_pipeline (00001170:1760);
    - finance.list_ledger (00001210:4024);
    - the service reads of other people's rows in packages/backend/services/**. Grep
      users_public: finance/live-wallet.ts and wallet-ledger.ts, messaging/live-*.ts,
      projects/live-*.ts, files/live-library.ts, explore/*, editorial,
      user/SettingsBackendService.ts, and others.
  - supabase/probes/users_public_rows.sql (new). Keep users_public_private_columns.sql green.
  - Docs: documentation/database/org/Policies.md, and Functions.md for each moved reader.

STEPS:
  1. Probe first. As an unrelated signed-in account, SELECT a private profile's row: 1 row today,
     0 after the change. The owner still reads their own, and fn_profile_visible's public and
     unlisted rules still hold.
  2. List every invoker read of another person's users_public row, in SQL and in TypeScript. Move
     each onto a definer projection that returns only the columns its surface shows; use party
     cards first.
  3. Flip the policy. Run every probe and the unit suites. Then walk the seeded personas through
     the wallet ledger, a project board, messaging, the business staff list and the client
     pipeline.

SQL SESSION RULES: run probes with `deno task test:probes`. At most 2 SQL sessions on the one
local DB at once, on disjoint migration files; announce each reset first. Finish with your own
clean `deno task test:probes:fresh`.

SAME CHANGE: migrations in place; database/org/Policies.md. Nothing else changes shape.

ACCEPTANCE:
  - users_public_rows.sql green, and every other probe green.
  - The persona walk shows every name it showed before.
  - `deno task test:probes` green; your own clean `deno task test:probes:fresh`.
```

---

## 10. Any time — the remaining Low findings

LOW1 landed (§0.0 ledger): every Low finding it owned is closed.

---

## 11. Roadmap (not buildable yet)

### X1 — Verified domains, SAML and JIT seats; domain-colleague alerts

```text
PROMPT X1: Verified domains, SAML and JIT seats, and domain-colleague alerts (roadmap)

ROLE: Product architect. Docs only until the 🧑 stop is answered.

CONTEXT:
  Findings:
  - IW-H1 / K12: fixed by deletion on 2026-10-29.
  - IW-M11 / K8: the dead SSO control.
  - Audit §6.6: there is no domain table.
  Ruled (Decision #336, ruling S7):
  - (a) the alerts return later, on DNS-verified domains, with a free-mail denylist;
  - (b) the SSO roadmap is verified domains → SAML through GoTrue → JIT seats;
  - (c) on the Enterprise plan only.
  The plan table's "SAML/OIDC" means this roadmap, not OIDC first.

🧑 DECISION — STOP. Put this to me: when does the build start?
  Option A (recommended): when the first Enterprise customer asks. Supabase SSO needs a paid
  project tier and a registration per identity provider (`supabase sso add`). Build verified
  domains first, since they also unlock the alerts; then SAML; then JIT seats.
  Option B: build verified domains now, and SAML on demand.

SPEC TO RECORD (no code):
  - org.enterprise_domains (domain, txt token, verified_at, status), checked by a DNS TXT lookup,
    with a free-mail denylist.
  - An alert goes out only after the colleague confirms their address. It names no address and
    offers "invite your colleagues" instead.
  - SAML per verified domain, and a JIT seat into enterprise_members at a default role.
  - Every SSO identity still passes the DoB and profile step (IW-M11). Today callback.ts:67 routes
    a new SSO identity as provider "google" and never returns it to onboarding, so the JIT build
    must route it through /join completion.
  - All of it is gated by the Enterprise plan's entitlement (#252).
  Land these as **Planned** entries in PRODUCT_SPEC §Authentication, SYSTEM_ARCHITECTURE
  §Authentication, and the SSO row of finance-model §16.1 (already Planned). Check that they say
  exactly this, and no more.

ACCEPTANCE: the three docs agree, and no code changed.
```

### X2 — The AML-ready programme, dormant behind flags (⚖️)

> **Status 2026-11-23:** stop ruled **A** (Decision #529 (a)). The monitoring signals, their operator
> reader and the Safety Hold landed in LEGAL_COMPLIANCE LG7 (`9329d713`); X2 builds only the dormant
> programme, and is runnable.

```text
PROMPT X2: The AML-ready programme, dormant behind flags (roadmap; ⚖️)

ROLE: Compliance architect. SQL + docs.

CONTEXT: Ruled, pending counsel (Decision #336, ruling I1 ⚖️; PRODUCT_SPEC §Identity, Taxes &
Compliance 3 "Posture": the programme half is not built yet):
  - Projective operates as not AML-obliged, but every AML function, record and process exists and
    is deployable.
  - The data half runs from day one. The monitoring signals are built (LG7, Decision #529):
    finance.aml_signals (append-only, never visible to the subject, HOLD under erasure), read by
    operators through finance.read_aml_signals on /admin/ledger, and the Safety Hold in
    finance.begin_payout behind aml_safety_hold_enabled (off). ERA2 built the retention dials
    (#620); ERA4 built the AML-grade identity set, the legal hold (#631).
  - The programme half stays dormant behind flags: an MLRO role, a suspicious-activity review
    queue, regulator registration, and reporting exports.

STEPS (ruled, Decision #529 (a): LG7 built the signals, their reader and the hold; X2 builds only
the dormant programme):
  1. security.feature_flags aml.* = false, an operator role row for the MLRO, and a review-queue
     table over finance.aml_signals with no writer. Counsel's sign-off switches nothing on.

ACCEPTANCE: the flags exist and are false, the queue has no writer, and PRODUCT_SPEC's marker names
X2 as what builds the programme half.
```

---

## 12. Last — Docs

### Z1 — Identity docs sweep and the audit status columns

```text
PROMPT Z1: Identity documentation sweep and the audit status columns

ROLE: Documentation steward. Runs after every prompt above has merged.

FILES:
  - documentation/database/{org,security}/*.
  - business/PRODUCT_SPEC.md: §Authentication, onboarding, the age guardrails, and §Identity,
    Taxes & Compliance.
  - business/finance-model.md §17 and PRODUCT_MANAGEMENT.md §3.5.
  - architecture/SYSTEM_ARCHITECTURE.md: §Authentication, §Security, the env contract and the
    restore runbook.
  - architecture/ROUTING.md and design-system/DESIGN_SYSTEM.md §C.1.
  - architecture/IDENTITY_AND_WORKSPACES_AUDIT.md: add a Status
    column, reading "Fixed by <prompt or Wave 0 commit>" or "Open, owner <track>".
  - The #336 row (each flag resolved, with its ruling and prompt), and #87 (b), (c), which OWN1
    closed (96599cea).

SPEC: rollup, not restatement (documentation/CLAUDE.md rule 2).
  - Every IW-*, K* and F* item ends Fixed, or Open with an owner.
  - Every "Not built yet (Decision #336 …)" marker is gone, or names the prompt that still owes it.
  - ⚖️ items stay marked pending counsel.

ACCEPTANCE:
  - grep -n "Decision #336" in documentation/business and documentation/PRODUCT_MANAGEMENT.md
    shows no "Not built yet" without an owner.
  - The status columns have no blank cell.
```

---

## 13. Map of merged files

`readiness/SECURITY_ACCESS_BUILD_PROMPTS.md` (the PRODUCTION_READINESS §C rollup) merged here on
2026-11-23 and was deleted. Read it with
`git show f2e25929:documentation/readiness/SECURITY_ACCESS_BUILD_PROMPTS.md`.

| Old §                            | Went                                                                                                                                                              |
| :------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header (scope, rollup note)      | The header block's scope sentence                                                                                                                                 |
| §0.1 Row → work order            | §0.6 (open rows in the table; done rows in its first bullet)                                                                                                      |
| §0.2 Run order, score projection | §0.1's "Any time (you)" row for the hosted runbook; every SAC slot is done; the score projection is dropped (PRODUCTION_READINESS's Scoreboard is the live score) |
| §0.3 Human stops                 | §0.5 (HK1, ERA3, ERA4, MFA1, MIN2, ⚖️); SAC5's stop ruled (#444 (c)), done; "no agent changes a hosted setting" in §0.1                                           |
| §1.1 Standard header             | §1: the deny-by-default EXECUTE rule, the shared-checkout line and the red-unit-test line                                                                         |
| §1.2 Readiness addendum          | §1, the READINESS rule                                                                                                                                            |
| §2 Deltas                        | Folded into HK1, ERA1, SSO1, MFA1, MIN1, RLS1 and LOW1; ERA2–ERA4, MFA2, MFA3 and MIN2 had none; P2d's went to `TRUST_SAFETY_BUILD_PROMPTS.md`                    |
| §3 SAC1–SAC6                     | Done, §0.0                                                                                                                                                        |
