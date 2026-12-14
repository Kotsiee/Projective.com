# Operations Build Prompts — closing PRODUCTION_READINESS §B, §G and §H

> **Status: WORK ORDERS, not binding.** Claude Code prompts that close
> [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) §B (live data paths and feature flags), §G
> (scheduled jobs and operations) and §H (secrets and configuration): the hosted deployment (OPS7,
> with OPS8–OPS10 around it) and the env contract and the vault key's rotation (CFG1, CFG2). Decision
> #512 rules the deployment (ruled 2026-12-11); #444 governs the tracker.
>
> **Verified against code 2026-11-23 at `f2e25929`.** 4 open, 1 partly done, 11 done (§0 ledger).
> Runnable now: CFG1, OPS8, OPS9, OPS10; OPS7 once you hold the accounts in §0.3 2.
>
> **This file holds open work only.** A session that runs a prompt prunes it here when it finishes
> (§1's closing duty; [`build-prompts.md`](../reference/build-prompts.md) §2).

**Rollup, not restatement.** PRD-B6 is PM-WP4b and PRD-G11 is PM-WP5a, both in
[PM_BUILD_PROMPTS.md](../architecture/PM_BUILD_PROMPTS.md). MR6's `stripe:preflight`
([FINANCE_BUILD_PROMPTS.md](../architecture/FINANCE_BUILD_PROMPTS.md)), COMMS CD2's hosted delivery
proof ([COMMS_BUILD_PROMPTS.md](../architecture/COMMS_BUILD_PROMPTS.md)) and SAC6's `auth:parity`
([IDENTITY_BUILD_PROMPTS.md](../architecture/IDENTITY_BUILD_PROMPTS.md)) are steps in
[DEPLOYMENT_RUNBOOK.md](../architecture/DEPLOYMENT_RUNBOOK.md) (OPS6), linked and not restated.

**IDs.** The CFG and LD prompts keep the names they had in their own files, which merged here on
2026-11-23 (§Map of merged files).

---

## 0. Map, run order and stops

### 0.0 Done

| ID                       | What landed                                                                                                   | Commit                 | Text at                                   |
| :----------------------- | :------------------------------------------------------------------------------------------------------------ | :--------------------- | :---------------------------------------- |
| OPS1                     | `cron:vault` writes every registry bearer to any Vault; `--check` proves digest parity; `--operator-file`     | `10454e87`, `cdf40c0c` | `f2e25929`                                |
| OPS2                     | `scheduling.fn_settle_votes`; `scheduling-settle-votes` registers; only the electorate's ballots count (#513) | `dd1ee9a2`             | `f2e25929`                                |
| OPS3                     | The workload-report expiry sweep locks, spares settled tickets and runs every 15 minutes (#519)               | `fd0c91aa`             | `f2e25929`                                |
| OPS4                     | `search.fn_prune_query_logs` on `retention_search_query_log_days`; its daily job registers (#515)             | `4a73588e`             | `f2e25929`                                |
| OPS5                     | Stale-job and webhook detectors, the `/api/ops/health` heartbeat, in-app alerts on MR4's pipeline (#518)      | `c93f6a18`             | `f2e25929`                                |
| PM-WP1 deltas (old §2.1) | Folded into PM-WP1: the claim TTL runs, and a prepaid escrow re-arms (D3 ruled A, #516)                       | `07d853f6`             | `f2e25929`                                |
| LD1                      | A three-valued `liveRead`: a projects read under a live gate answers 401 or 503, never fixtures (#495)        | `322c4dc9`             | `f2e25929` (`LIVE_DATA_BUILD_PROMPTS.md`) |
| LD2                      | `money-gate.ts`: every money write refuses 503 with `FINANCE_BACKEND_LIVE` off (#497)                         | `ac7d4348`, `1d9b6dc7` | `f2e25929` (`LIVE_DATA_BUILD_PROMPTS.md`) |
| LD3                      | `MocksForcedError` under `USE_MOCKS`; the registry pinned by a test; `PROFILE_BACKEND_LIVE` retired (#505)    | `322c4dc9`, `b496f1df` | `f2e25929` (`LIVE_DATA_BUILD_PROMPTS.md`) |
| LD4                      | Production never serves fixtures: one rule, a 503 per refusing domain, a boot report (#738)                   | `e4b48571`               | `f72030d2`                                 |
| CFG2                     | The vault key rotates: a two-key ring, a re-seal job under the refresh's own lease, a per-key census, the runbook; drilled (#754) | `fcd2c504` | `d11790c9` |
| OPS6                     | Host ruled (#512): `Dockerfile`, `deploy/server.ts` + `/api/healthz`, `deploy:spec`, `DEPLOYMENT_RUNBOOK.md`  | `f3ba4c3b`, `51415704` | `19fc7356`                                |

### 0.1 Row → work order

PRD-B1–B4, G1–G5, H1 and H3 are ✅. The open rows:

| Row     | Gate | Crit     | Work order                                                                        | The row flips to ✅ when                                                                                                          |
| :------ | :--- | :------- | :-------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- |
| PRD-B5  | PROD | Normal   | ✅ LD4 (#738, `e4b48571`) — a gated-off domain answers 503 in production; three serve by ruling | In production, every gated-off surface refuses instead of serving fixtures, and boot reports each domain's road                   |
| PRD-B6  | UAT  | Normal   | ✅ PM-WP4b (PM, #605) — a worked ticket and a touched stage archive after they settle         | A worked ticket archives (`tickets.archived_at`), and the old refusal is gone; USER_FLOWS PJ-34 moved to ✅ |
| PRD-B7  | PROD | Normal   | ✅ #734 — ruled #497 (a), "Yes, refuse them": the settlement steps that move money answer the money gate's 503 | The owner rules whether the money switch also stops the money a project's lifecycle moves, and that ruling is built               |
| PRD-B8  | UAT  | Normal   | — (found by LD1, #495; no work order)                                             | A project page whose read fails says so, instead of 303ing as "Project does not exist"                                            |
| PRD-B9  | PROD | Normal   | — (🧑 #734 (b))                                                                   | The owner rules whether the money switch also stops the board's escrow side effects, and how, and that ruling is built            |
| PRD-G6  | UAT  | Critical | OPS1 → 🟡 · **OPS7** → ✅                                                         | `cron:vault --check` is green against the hosted project                                                                          |
| PRD-G7  | PROD | High     | MR4 + OPS5 → 🟡 · **OPS7** → ✅                                                   | A hosted test alert reaches every chosen channel, and the heartbeat drill trips the monitor                                       |
| PRD-G8  | PROD | Critical | ✅ OPS6 → 🟡 (#512, `51415704`) · **OPS7** → ✅                                    | The runbook has been executed once on staging, rollback and restore drills included                                               |
| PRD-G9  | UAT  | Critical | **OPS7** · **OPS8** before testers                                                | Testers reach staging at `https://staging.<domain>`, and each one's address is their own (OPS8)                                   |
| PRD-G10 | PROD | Normal   | — (found by OPS5, #518 (a); no work order)                                        | A channel says when an alert's condition has cleared                                                                              |
| PRD-G11 | UAT  | Normal   | ✅ PM-WP5a (PM, #606) — an unfunded suspended ticket resumes to `todo`             | A report's way out resumes an unfunded ticket too                                                                                 |
| PRD-H2  | PROD | High     | ✅ CFG2 (#754) — the vault key rotates by a re-seal under the refresh's own lease; runbook in SA §The token vault | The rotation drill ends with every row re-sealed under the new key, the old one removed, and every row opening                    |
| PRD-H4  | PROD | Normal   | **CFG1**                                                                          | `env-contract.contract.test.ts` is green, and no code under `apps/` or `packages/` reads the env outside `env.ts`                 |
| PRD-H5  | PROD | Normal   | **CFG1** (names them planned)                                                     | Every planned provider key is in the manifest, the contract and `.env.example`, each naming the work order that makes it live     |

Rows outside these sections that move: PRD-M3's remaining half (the data export's hosted dispatch)
flips with OPS7. PRD-F9 stays MR4's; #507 (E)(3) holds it 🟡 until a hosted send.

### 0.2 Run order

| Lane   | Prompt             | Holds                                                                                  | When                                                                                                                       |
| :----- | :----------------- | :------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------- |
| App    | **CFG1**           | `env.ts`, `env-manifest.ts`, `.env.example`, SA's contract, the direct-read files      | Any time. Other prompts add keys to these files, so rebase right before you commit: the new test names any key they added. |
| App    | **OPS8**           | `apps/web/utils/client-key.ts`, `env.ts`, `env-manifest.ts`, `.env.example`, SA's contract | Now; rebase on CFG1 (same files). Before testers reach staging; its last step runs there.                                  |
| Tools  | **OPS10**          | `scripts/release-delta.ts`, `deno.json`, `DEPLOYMENT_RUNBOOK.md` §4                    | Now. Before the first release that changes `supabase/migrations/` after testers have data.                                 |
| Config | **OPS9**           | `deploy/digitalocean/app-spec.ts`, `scripts/storage-copy.ts`, `DEPLOYMENT_RUNBOOK.md` §6 | Any time before the PROD gate. No migration.                                                                               |
| Hosted | **OPS7**           | — (you and a session)                                                                  | Now, with you: OPS6 is on main and #512 is ruled. Needs DEPLOYMENT_RUNBOOK.md §1.                                          |

### 0.3 Human stops on this path

1. **OPS6: Decision #512's six stops were ruled on 2026-12-11**, each as recommended: (a)
   DigitalOcean App Platform in London, with the safety node a Droplet on its VPC; (b) staging now
   and production at the PROD gate, both in London; (c) a reviewed release delta (root `CLAUDE.md`
   §1); (d) the apex is the app; (e) PITR 7 days on production; (f) an explicit permission set. The
   domain is not named yet: naming it is OPS7's first step. #512 (k) still asks the owner to review
   `requiredIn` with each release.
2. **OPS7:** you hold every hosted credential. No agent types or reads a secret value, changes a
   hosted setting, or moves live money. The scripts read files you point them at and print names and
   booleans. What you need before it starts is DEPLOYMENT_RUNBOOK.md §1.
3. **Ruled with #512 (b):** UAT runs on hosted staging, not `deno task share`, so OPS6 added
   **PRD-G9** "A hosted staging environment testers can reach" (Critical, UAT) at the end of §G. It
   lowers the UAT score until OPS7 lands, which is the honest number.
4. **PRD-B7** was ruled 2026-12-11 (#497 (a): yes, refuse them) and built (#734). **PRD-B9**
   (🧑 #734 (b)), the board's own escrow side effects, has no prompt here until the owner rules it.

CFG1 has no stop. Its architect defaults are written in the prompt, for you to confirm or override
(CFG2's were confirmed and built, Decision #754):

- **CFG1:** planned keys sit in `.env.example` as commented lines in a "Planned" block, so a copied
  file sets nothing that nothing reads; tooling variables are listed in the contract, marked as
  tooling.

---

## 1. Standard header — paste above every prompt in this file

Replace `<ROWS>` with the "Readiness rows" line under the prompt.

```text
You are working in the Projective monorepo (Deno 2.x; apps/web Fresh 2 + Vite + Preact islands
with @preact/signals; packages/ui the pure-CSS BEM design system @projective/ui; packages/types
the Zod SSOT @projective/types; packages/backend fat services @server/services/*, with
packages/backend/core/env.ts the one typed reader of the server environment; supabase/migrations
Postgres with RLS everywhere; pg_cron + pg_net + Supabase Vault for scheduled jobs; Supabase CLI
config in supabase/config.toml; Stripe Connect).

Before writing code:
  1. Read the root CLAUDE.md and every sub-directory CLAUDE.md on the paths you touch (always
     documentation/CLAUDE.md; documentation/database/CLAUDE.md when SQL changes;
     packages/ui/CLAUDE.md for UI), then documentation/reference/guardrails.md and
     documentation/reference/pr-checklist.md.
  2. Read the documentation/readiness/PRODUCTION_READINESS.md rows your prompt names (§B, §G or §H)
     and documentation/readiness/OPERATIONS_BUILD_PROMPTS.md §0 (run order, file locks, stops).
     Then, by prompt:
       OPS: SYSTEM_ARCHITECTURE.md §Scheduled jobs, 00001650_functions_ops_scheduler.sql,
         00005060_seed_scheduled_jobs.sql and supabase/probes/scheduled_jobs.sql;
       CFG: SYSTEM_ARCHITECTURE.md §Environment Variable Contract and §The token vault, and
         packages/backend/core/env-manifest.ts;
       LD: SYSTEM_ARCHITECTURE.md's mock and data-source paragraphs, and
         packages/backend/mocks/registry.ts.
  3. Grep documentation/reference/decisions/README.md for the surface you touch and read the
     decision files it names. At minimum: #444 (the readiness tracker); for OPS, #125 (the cron
     bearer guard), #202 and #203 (the job registry), #512 (the deployment), #514 (cron:vault) and
     #518 (alerts); for CFG, #125, #335 and #343 (ruling C4: the token vault and its key) and #447
     (the Turnstile test keys); for LD, #495, #497 and #505. If a decision already rules the
     behaviour you are about to change, stop and ask me.
  4. The CONTEXT below was written at main @ b7280787 (2026-11-18) and spot-checked at f2e25929
     (2026-11-23). Re-check every file:line against the current tree before relying on it; another
     track may have landed since.

Hard rules (merge gates; reject your own diff if any fails):
  Scheduler
  - A job exists only as a row of ops.scheduled_jobs seeded in 00005060; never call
    cron.schedule directly. A row whose function may not exist yet is guarded by to_regproc /
    to_regprocedure, like its neighbours. 00005060 has one writer at a time.
  - Every sweep is safe to run twice and to overlap itself: candidates locked FOR UPDATE SKIP
    LOCKED and re-checked under the lock, a p_limit, and p_now injectable for probes. Every
    argument has a default, because the job calls the function bare.
  - Nothing is silent: a skip or a failure raises a WARNING and writes an ops.log_entries row
    (the ops.fn_log_scheduler_event shape).
  - An http job's route is thin and guarded by packages/backend/core/bearer.ts (≥ 32 chars,
    constant time, 404 otherwise); its secret_name equals the app's env key.
  - Locally the money sweeps stay on `deno task cron:run`: never put FINANCE_CRON_SECRET or
    ACCOUNT_CRON_SECRET into the shared local Vault.
  Secrets
  - No secret value in a migration, seed, probe, fixture, test, log, commit or tool output, ever.
    Scripts read secrets from a file or the environment, never from argv, and print names and
    booleans only. .env.example holds XXXX-XXXX for every secret (Turnstile's published test keys
    are the one exception, Decision #447), and false for every *_BACKEND_LIVE gate.
  - Never change the shared .env.local. Every session in this checkout reads it, and its
    ENCRYPTION_KEY seals their rows. Prove anything key-related on a throwaway database with a
    throwaway env.
  - A key, DEK or plaintext token is zeroed after use, and never logged, returned to a route, or
    attached to an error.
  SSOT & architecture
  - Migrations are consolidated and EDITED IN PLACE (vvvvtooo_type_purpose.sql); never an ALTER
    patch or a "fix" file. Each statement in its category file (0 tables · 1 functions: 00001500
    integrations, 00001650 ops · 2 policies/grants: 00002510 function grants · 3 views · 4
    indexes · 5 seed: 00005001 params in your own #region (Decision #274), 00005010 notification
    types, 00005060 jobs). The Additive Rule: no dropped table, column or FK without my OK.
    00002510 and 00005060 have one writer at a time across ALL tracks.
  - A NEW SECURITY DEFINER function pins search_path = '' and schema-qualifies every name. When you
    edit an existing function that writes projects.tickets, keep its file's established
    search_path: that table's triggers use unqualified names and inherit the caller's path. Every
    sweep is REVOKEd from PUBLIC, anon and authenticated, and granted to service_role.
  - Thin routes; logic lives in packages/backend/services/* and returns ServiceResult<T>
    (Decision #10). Islands never import Supabase or @server/*. Web code imports the env reader as
    @projective/backend/core/env.ts (apps/web/features/marketing/core/site-origin.ts does).
  - These land in the same change as the thing they describe:
      a schema or RPC-contract change → its Zod schema, the backend mapper and
        documentation/database/*;
      a route → ROUTING.md;
      an env key → SYSTEM_ARCHITECTURE.md §Environment Variable Contract, .env.example
        (XXXX-XXXX), packages/backend/core/env.ts and its packages/backend/core/env-manifest.ts
        entry;
      a job → its row in SYSTEM_ARCHITECTURE.md §Scheduled jobs;
      a lifecycle change → PRODUCT_MANAGEMENT.md;
      a business rule → PRODUCT_SPEC.md (numbers in finance-model.md).
    A rule marked **Not built yet** that you build loses its marker.
  - Signal-first state; no useState; useEffect only for browser APIs. Token-only pure CSS + BEM.
    Path aliases only; JSDoc on exports; // #region blocks; no meta-comments.
  - A NEW contradiction between source docs: do not pick a side. Add a decision row (the newest
    decisions-*.md + a README index line; re-check the next free number right before writing,
    because peers number on their branches) and ask me.

Verification: reproduce the defect first (a failing probe or test), then fix it.
  SQL: rollback-safe probes under supabase/probes/ (BEGIN … ROLLBACK); `deno task test:probes`. At
  most two SQL sessions on the one local DB, on disjoint migration files. `deno task db:reset` is
  standing-approved, but announce it to concurrent sessions first. Finish with your own clean
  `deno task test:probes:fresh`. A job you register must show in ops.scheduled_jobs and cron.job
  after the reset, and `deno task cron:run <job>` must run it.
  UI-visible changes: `deno task dev`, sign in as the seeded personas
  (documentation/database/Seed.md), capture 1440 and 390 px.
  Always: `deno task check`, `deno task lint`, `deno task test:unit`, and `deno fmt` on the files
  you touched only (never a directory). Compare any red unit test with main before calling it yours
  (theme-engine failures are pre-existing, Decisions #96 (a) and #157 (m)). Docs and .env.example
  are CRLF in the working tree: edit them with an editor tool, never sed.
This checkout may be shared with other sessions: never switch branch, never stash, stage only your
own hunks. Commit on the branch you were given. Do not push or open a PR unless I ask.

READINESS (Decision #444): in the same change, update documentation/readiness/
PRODUCTION_READINESS.md: the row(s) <ROWS> — status, and evidence naming your commit and
decision; recompute that section's line (§B, §G or §H) and the three tier rows of the Scoreboard
(score = Σ weight × credit / Σ weight; ✅ 1 · 🟡 0.5 · ❌ 0; Critical 3 · High 2 · Normal 1; ⏸ rows
excluded; a row counts toward its Gate tier and every later tier); add one line to §Score history.
Update USER_FLOWS.md if a flow's status changes. A gap you find and do not fix gets a new row at
the end of its section, never silence. Several sessions edit this file each day: re-read it right
before you edit, and change only your rows and the totals.

When you finish, do the closing duty (documentation/reference/build-prompts.md §2) in the same
commit as the work:
  - In documentation/readiness/OPERATIONS_BUILD_PROMPTS.md: a done prompt leaves the file. Delete
    its section and add its row to §0's Done ledger (ID · what landed · commit · text at
    <commit>^). A partly done prompt keeps only its open steps, with their numbers unchanged,
    under one rewritten Status line. A ruled 🧑 stop becomes the ruled step, with its decision
    number.
  - Treat any step you built for another prompt the same way, in the file that holds it.
  - Run git grep -n "<ID>" documentation/ and update every place that still calls it open: the
    PRODUCTION_READINESS / USER_FLOWS Track cells, the audit's Status column, other prompts' waits,
    and this file's row in documentation/reference/build-prompts.md §3.
  - If the file has no prompts left, delete it, log it in build-prompts.md §4 and repoint its links.
```

---

## 2. Open prompts

### OPS7 — Staging brought up by the runbook, with the scheduler, alerts, rollback and a restore proved

Closes PRD-G6, G7, G8 and G9. It runs with you at the keyboard.

> **Status 2026-12-11:** open, and runnable with you: OPS6 is on main (`51415704`) and #512 is
> ruled. It needs the accounts in DEPLOYMENT_RUNBOOK.md §1. OPS8 lands before testers are invited,
> OPS10 before the first release that changes the schema after bring-up.

```text
PROMPT OPS7: Bring up staging by the runbook; prove the scheduler, the alerts, a rollback and a
restore; record the evidence

ROLE: Release engineer working beside me. I hold every credential. You never type, paste, print or
read a secret value. You never change a hosted setting yourself, and you never move live money. You
tell me the next command, and I run it, or I approve your running a script that reads a file I
named. You read the output, which is names and booleans. Stripe stays in test mode on staging.

PREREQUISITES: OPS6 on main (Decision #512 ruled 2026-12-11), and DEPLOYMENT_RUNBOOK.md §1 in hand:
the domain named, the DigitalOcean and Supabase accounts, Stripe test mode, Resend, Turnstile, the
OAuth clients, the alert channels and the uptime monitor.

STEPS:
  1. Walk DEPLOYMENT_RUNBOOK.md's first bring-up for staging, step by step, ticking each step. Stop
     at any step the runbook gets wrong, fix the runbook in this change, then continue.
  2. `deno task deploy:check --env-file <my env file> --target staging`: green.
  3. The schema, per the (c) ruling: one `supabase db push` on the empty project (runbook §3
     step 2). Then the re-diff: empty. Then the probes that are safe on a
     hosted database: none that commits, none that needs seed personas. List which ones you ran.
  4. `deno task cron:vault --env-file <host env> --operator-file <operator env>`, then the same
     with `--check` (#514 (j)). Every enabled http job is ready, each value equals the app env's (by
     digest), and CRON_APP_URL is the public origin.
  5. Prove the scheduler. Run the non-money jobs first: wait for one natural run of each http job,
     or `deno task cron:run <job>` against staging. Confirm a 2xx per job in
     ops.http_job_dispatches and no new scheduler failure row. Run the money jobs only on Stripe
     test mode, and only after I say go.
  6. Prove the alerts:
     - raise ops.fn_raise_alert('test', …): one message arrives in each configured channel, and the
       operators' in-app notice appears;
     - no channel sends a "resolved" message yet (PRD-G10, #518 (a)). If PRD-G10 has landed,
       resolve the alert: one resolved message;
     - point the uptime monitor at the heartbeat: 200;
     - I pause ops-watch-jobs (UPDATE ops.scheduled_jobs SET enabled = false …): the heartbeat turns
       503, and the monitor alerts within its interval. I re-enable it.
  7. Roll back once: redeploy the previous image digest (runbook §5) and back, timing both.
  8. Restore drill: restore staging's latest backup, never production's, into a scratch project
     (or the platform's restore-to-new). Its cron jobs fire at once, so replace its Vault entries
     first (#512 (i)). Run the re-diff and the read-only probes there, and time it. Delete the
     scratch project when I confirm.
  9. Record the evidence in the runbook's "Last executed" line and in the readiness rows: dates,
     the environment, the commands, the outcomes. No secret, token, connection string or personal
     data in any of it.
```

Readiness rows:

- **PRD-G6 → ✅**: the `--check` output.
- **PRD-G7 → ✅**: the test alert and the heartbeat drill.
- **PRD-G8 → ✅**: the bring-up and the rollback and restore drills. Production repeats the same
  runbook at launch.
- **PRD-M3 → ✅** if `account-data-exports` dispatched a 2xx.
- **PRD-G9 → ✅**: testers reach staging, with OPS8 landed and its two-address check passed.
- If you applied their hosted halves in the same sitting, also C13–C16, E6 and F17, each with its
  own evidence.

### OPS8 — The client's address behind App Platform's edge

Gates PRD-G9: testers are not invited to staging until it lands (DEPLOYMENT_RUNBOOK.md §1).

> **Status 2026-12-11:** open, found by OPS6 (#512 (l)). No migration.

```text
PROMPT OPS8: Every per-IP limit sees each caller behind DigitalOcean App Platform's edge

ROLE: Platform engineer. App lane: no migration. env.ts, env-manifest.ts and .env.example are
CFG1's files too, so rebase right before you commit.

CONTEXT:
  - apps/web/utils/client-key.ts: clientKey(remote, headers) keys on the socket's peer and trusts no
    forwarded header (Decision #296 (F)); its header says a proxied deployment must wire the
    proxy's own client-address header into this one function. Its callers: the auth throttle and
    captcha, /api/auth/*'s middleware (which forwards the address to GoTrue as X-Forwarded-For,
    packages/backend/core/supabase.ts), /contact, help feedback, verification status, promo and
    promotion reads, RSVP, discovery ranking.
  - Behind App Platform every request's peer is the platform's router (#512 (a), (l)), so each of
    those limits becomes one bucket for everyone, and GoTrue counts every sign-in as one address.
  - X-Forwarded-For is client-writable: a client can prepend any address to it.

STEPS:
  1. Read DigitalOcean's App Platform documentation for the header its edge sets with the
     connecting client's address, and whether the edge overwrites a client's own copy. Cite the
     page and the date. If it documents none that the edge owns, stop and report.
  2. One env key names that header (for example CLIENT_ADDRESS_HEADER): unset, clientKey keeps
     today's behaviour exactly; set, clientKey reads that header's value (trimmed, one address,
     validated as IPv4 or IPv6) and falls back to the peer when it is missing or malformed. Add it
     to env.ts, the manifest (reader app, kind config, required in staging and production),
     .env.example and SA's contract, and give deploy:check a rule that it is set on both hosted
     targets.
  3. Tests: unset → the peer; set → the header; a malformed or absent header → the peer; a forged
     X-Forwarded-For never wins; the dev placeholder path unchanged.
  4. On staging, with the owner (OPS7): two testers on two networks each sign in wrongly until the
     throttle trips; the second is not throttled by the first. Record it in DEPLOYMENT_RUNBOOK.md
     §3 step 12.
  5. clientKey and isPlaceholderAddr take an address type of their own in place of Deno.Addr
     (apps/web/utils/remote-addr.ts follows clientKey's parameter), and client-key.ts's line
     leaves RT1's allowlist (packages/backend/core/runtime-neutral.contract.test.ts, #756).

ACCEPTANCE: check, lint, test:unit green; deploy:check fails a hosted env without the key.
```

Readiness rows: none flips alone; PRD-G9 → ✅ needs it (OPS7).

### OPS9 — The private Storage buckets copied nightly, kept 30 days

Before the PROD gate (#512 (e)); PRD-G8's production half.

> **Status 2026-12-11:** open, found by OPS6 (#512 (e)). No migration.

```text
PROMPT OPS9: A nightly copy of the private Storage buckets to DigitalOcean Spaces, deleted after
30 days

ROLE: Platform engineer. Config and a script: no migration and no change to app behaviour.

CONTEXT:
  - PITR and Supabase's daily backups cover Postgres only; Storage objects are in neither
    (EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md §9.2; DEPLOYMENT_RUNBOOK.md §6).
  - ERA4 caps any backup at 30 days kept.
  - deploy/digitalocean/app-spec.ts renders the App Platform spec; App Platform runs scheduled jobs
    (a job component of kind SCHEDULED with a cron schedule) from the same image.

STEPS:
  1. scripts/storage-copy.ts: lists every private bucket (EPI §9.2's list, read from the database,
     never hard-coded), copies each object that is new or changed since the last run to a Spaces
     bucket in lon1 through the two S3-compatible APIs, and prints counts and bytes only, never a
     key or an object name that carries personal data.
  2. app-spec.ts: production gains the job (nightly, off-peak), its keys as SECRET envs held by
     the job alone (Supabase's S3 access key, the Spaces key), never by the web service.
  3. The Spaces bucket's lifecycle rule deletes objects after 30 days; the runbook says how the
     owner sets it, and §6 says how to restore one object and a whole bucket.
  4. Tests: the spec renders the job only for production, and its secrets never reach the web
     component; the script's dry run against the local stack's S3 endpoint.

ACCEPTANCE: check, lint, test:unit green; the runbook's §6 restore steps are followable.
```

Readiness rows: PRD-G8's evidence names it; the row's ✅ stays OPS7's.

### OPS10 — The release delta: a hosted schema reaches the release's, reviewed

Before the first release that changes `supabase/migrations/` after testers have data (#512 (c),
(m)).

> **Status 2026-12-11:** open, found by OPS6 (#512 (m)). No migration of its own.

```text
PROMPT OPS10: deno task release:delta writes the reviewed delta a hosted database needs, and
--verify proves it empty after

ROLE: Platform engineer. Tooling and docs: no migration, no change to app behaviour, and never a
hosted write. The tool reads a hosted schema through the operator file; it never prints a value.

CONTEXT:
  - Decision #512 (c), ruled A: root CLAUDE.md §1 and guardrails §1. A hosted project is built by
    one db push at bring-up; after that a schema change reaches it only as
    supabase/releases/<yyyy-mm-dd>-<sha>.sql, held by release:guard, applied after a backup in one
    transaction and re-diffed to empty (DEPLOYMENT_RUNBOOK.md §4 step 4).
  - A schema diff cannot see data: the release's changes to the 00005xxx reference rows (params
    and flags, plans and tiers, the job registry, alert rules, …) must be written as upserts.
  - Hosted projects never run supabase/seeds/*.sql or the seed assets (#512 (h)).

STEPS:
  1. Pick the diff engine (supabase db diff, migra, or another) and prove its DIRECTION on a
     throwaway pair: the output turns the hosted schema into the release's, never the reverse.
  2. deno task release:delta --operator-file <file> --release <sha> builds the release's
     migrations into a throwaway database, diffs the hosted schema against it, adds the 00005xxx
     changes between the deployed sha and the release as upserts, and writes the file with a
     header naming both shas. It refuses to write if release:guard would refuse it.
  3. --verify re-diffs after apply and exits 1 unless empty.
  4. Tests on two throwaway databases: an added column, an added function and a changed reference
     row each appear; a dropped column is refused by the guard; --verify is empty after apply.

ACCEPTANCE: check, lint, test:unit green; DEPLOYMENT_RUNBOOK.md §4 names the command.
```

Readiness rows: none; PRD-G8 stays OPS7's.

### CFG1 — One env manifest, and a contract test that keeps every copy of it equal

Closes PRD-H4 and PRD-H5.

> **Status 2026-11-23:** step 2 landed in `f3ba4c3b` (OPS6, Decision #512): `env-manifest.ts` exists
> in this shape, plus a `confine` field (`development` · `operator`), and step 6 with it
> (`deploy:check` reads `requiredIn` and keeps no list). Steps 1 and 3–5 below are open. The
> manifest still marks `OPS_HEALTH_TOKEN` planned, though OPS5 made it live (#518 (d)).

```text
PROMPT CFG1: A contract test that keeps SYSTEM_ARCHITECTURE's contract, .env.example, env.ts and
config.toml equal to the env manifest

ROLE: Platform engineer. App lane: no migration. packages/backend/core/env.ts and .env.example are
edited by many prompts, so rebase them right before you commit.

CONTEXT (diffed by script on 2026-11-18 at b7280787, spot-checked at f2e25929):
  - packages/backend/core/env-manifest.ts (f3ba4c3b) is the one list: pure data, one entry per name
    (reader, kind, live or planned with its work order, requiredIn, confine), with requiredIn(),
    liveAppGates() and isSchedulerBearer(). deploy:check (scripts/deploy-check.ts) reads it. Keep
    those exports; adopt confine or say why not.
  - SA's contract now names RESEND_API_KEY, MAIL_FROM, USE_MOCKS (LD3's paragraph) and PORT.
  - env.ts reads VITE_USE_MOCKS as an alias of USE_MOCKS. Nothing sets it (deno.json, vite.config.ts,
    scripts and .env* never do), and env.ts's header says "no fallback aliases remain". The
    manifest's MOCK_SWITCHES, deploy:check's use-mocks rule and data-source.test.ts name it too.
    SUPABASE_PUBLIC_URL falling back to SUPABASE_URL is another alias the header does not mention.
  - .env.example carries seven keys env.ts never reads: OPENAI_API_KEY, S3_HOST, S3_REGION,
    S3_ACCESS_KEY, S3_SECRET_KEY, SUPABASE_AUTH_EXTERNAL_APPLE_SECRET and
    SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN. All are env() references in supabase/config.toml (:114,
    :489-495, :416, :384), which the Supabase CLI resolves; the app does not. So are
    GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (:499-500), SUPABASE_AUTH_CAPTCHA_SECRET (:245) and
    SUPABASE_AUTH_SMTP_PASS / SUPABASE_AUTH_SMTP_ADMIN_EMAIL (:277-278). SA names this group only
    as a category ("Google sign-in, Twilio, Apple, S3, GoTrue SMTP, the Turnstile secret"); the
    manifest lists them as supabase-cli entries. SAML_PRIVATE_KEY (:343) and SECRET_VALUE (:53)
    sit in commented examples: check that before listing them.
  - Direct reads that bypass env.ts:
      apps/web/routes/api/_middleware.ts:10: Deno.env.get("APP_URL") into
        refuseCrossSiteWrite(req, appUrl?);
      apps/web/routes/_middleware.ts:45: the same for page writes (SAC4);
      apps/web/utils/csp.ts:150: SUPABASE_PUBLIC_URL ?? SUPABASE_URL;
      apps/web/utils/app-env.ts:13: DENO_ENV, "matching serverEnv().appEnv" (unset means
        production);
      packages/backend/services/ops/ScheduledJobsBackendService.ts:23 (new since the diff):
        readProcessEnv(key) reads a job's bearer by its registry secret_name for cron:run. Route
        it through env.ts, or exempt it by name with the reason.
    CAREFUL: serverEnv().appUrl DEFAULTS to http://localhost:<PORT> when APP_URL is unset, while
    the CSRF guard is handed undefined today. Read refuseCrossSiteWrite and ownOrigins
    (apps/web/utils/csrf.ts:106) before you switch. If undefined means "trust only the request's
    own origin", the default would widen that to localhost on a misconfigured deploy. Keep today's
    behaviour exactly, for example with an accessor that has no default.
  - Tooling variables (PROBES_DB_CONTAINER, SMOKE_DB_CONTAINER, STRIPE_MOCK_URL, the E2E_* names,
    SAC6's SUPABASE_PROJECT_REF and SUPABASE_ACCESS_TOKEN, OPS1's CRON_VAULT_DB_URL and
    CRON_VAULT_DB_CA) are tooling entries in the manifest, and listed nowhere else.
  - PRD-H5: the planned providers' keys. The manifest marks planned only COMMS NT5's
    TWILIO_AUTH_TOKEN, T&S SN6's MODERATION_CRON_SECRET and the stale OPS_HEALTH_TOKEN. NT2, NT3,
    NT4, OPS5, MR4, SAC6, OPS1, SSO1, T&S SN1 (#621) and SN3 (#645) have made theirs live.
    Re-harvest before you trust that list: grep every documentation/architecture/*_BUILD_PROMPTS.md
    and documentation/readiness/*_BUILD_PROMPTS.md for new env keys in FILES and SAME CHANGE
    lines, and record which work order each comes from. Each of those prompts flips its own keys
    to live in the manifest, in its own change.

FILES:
  - packages/backend/core/env-manifest.ts: corrections only (the stale planned entry, any name the
    test finds missing). It stays pure data, with no Deno.env read and never a value.
  - packages/backend/core/env.ts. Reads stay as they are, except:
      USE_MOCKS without the VITE_ alias;
      the accessors the four direct reads need, without defaults where today's code has none;
      the header states which aliases remain, and why.
  - The direct-read files: read through env.ts instead (serverEnv(), or the DENO_ENV reader env.ts
    already has). Each then names no Deno API: delete its line from RT1's allowlist
    (packages/backend/core/runtime-neutral.contract.test.ts, Decision #756).
  - packages/backend/core/env-contract.contract.test.ts (new). Pure file reads, no network; follow
    gotrue-config.contract.test.ts and captcha.contract.test.ts. It fails when any of these hold:
      a name env.ts reads (any firstEnv argument) has no manifest entry, or an 'app' entry that is
        live is not read by env.ts;
      a non-comment env(NAME) in supabase/config.toml has no 'supabase-cli' entry, or vice versa;
      any Deno.env.get(...) or import.meta.env.NAME exists under apps/ or packages/ outside
        env.ts. Tests and scripts are exempt as tooling, and Vite's import.meta.env.DEV is allowed
        by name;
      a manifest name is missing from SA §Environment Variable Contract or from .env.example
        (planned names appear there as commented lines in a "Planned" block);
      .env.example holds a name the manifest does not;
      a secret in .env.example holds anything but XXXX-XXXX (except Turnstile's published test
        keys, #447), or a gate holds anything but false.
    Each failure message names the key and the three places to add it.
  - .env.example: the supabase-cli keys grouped and labelled; a Planned block (commented lines,
    each naming its work order).
  - SYSTEM_ARCHITECTURE.md §Environment Variable Contract: every manifest name, grouped by reader
    (app · Supabase CLI · tooling) and by status (live · planned → its work order).
  - documentation/reference/pr-checklist.md, one line: "A new env key goes in the manifest, SA's
    contract and .env.example in the same change; env-contract.contract.test.ts enforces it. A
    planned key flips to live when its feature lands."

STEPS:
  1. Write the test first, against today's tree. It must fail on exactly the gaps CONTEXT lists,
     plus any a peer has added since; list those in your report.
  3. Route the direct reads through env.ts without changing behaviour. One unit test per site pins
     it: APP_URL unset gives the same guard result as today; SUPABASE_PUBLIC_URL unset falls back
     to SUPABASE_URL's origin; DENO_ENV unset means production.
  4. Remove VITE_USE_MOCKS once you have confirmed nothing sets it, from env.ts, the manifest's
     MOCK_SWITCHES, deploy:check and their tests.
  5. Fix the manifest, the docs and .env.example until the test is green.

ACCEPTANCE:
  - env-contract.contract.test.ts fails on today's tree (step 1, shown in your report) and passes
    after.
  - Adding firstEnv("FOO") with no manifest entry makes it fail, with a message that names FOO and
    the three places to add it.
  - The direct-read sites behave as before (their tests).
  - deploy:check's tests stay green.
  - check, lint, test:unit green.
```

Readiness rows: **PRD-H4 → ✅**. **PRD-H5 → ✅**: every planned provider key is named in the
contract with its work order; making each one live belongs to that prompt.

---

## Map of merged files

`SECRETS_CONFIG_BUILD_PROMPTS.md` and `LIVE_DATA_BUILD_PROMPTS.md` merged here on 2026-11-23. Read
either with `git show f2e25929:documentation/readiness/<file>`.

| Old file §                                                     | Went                                                                                               |
| :------------------------------------------------------------- | :------------------------------------------------------------------------------------------------- |
| OPERATIONS §0.1–§0.3                                           | §0.1–§0.3, without the done rows and the ruled stops                                               |
| OPERATIONS §1.1 + §1.2                                         | §1 (the readiness addendum is inside the header now)                                               |
| OPERATIONS §2 (the carve-out notes for PM-WP5a, SCH-WP7, ERA2) | Dropped: each source prompt carries its own status line                                            |
| OPERATIONS §2.1 (PM-WP1 deltas D0–D8)                          | Done, §0.0                                                                                         |
| OPERATIONS §3 OPS1–OPS5                                        | Done, §0.0                                                                                         |
| OPERATIONS §3 OPS6, OPS7                                       | §2                                                                                                 |
| SECRETS_CONFIG §0.1 (§H row map, PRD-H4's stale evidence)      | §0.1; the stale-evidence list is folded into CFG1's CONTEXT                                        |
| SECRETS_CONFIG §0.2 run order                                  | §0.2                                                                                               |
| SECRETS_CONFIG §0.3 stops (architect defaults)                 | §0.3                                                                                               |
| SECRETS_CONFIG §1.1 + §1.2                                     | §1 (its Secrets rules, its file categories and the §H readiness line)                              |
| SECRETS_CONFIG §2 (the keys other prompts make live)           | CFG1's CONTEXT; NT2–NT4, OPS5, MR4, SAC6 and OPS1 have made theirs live                            |
| SECRETS_CONFIG §3 CFG1, CFG2                                   | §2; CFG2 has since landed (§0.0, #754)                                                             |
| LIVE_DATA §0.1 (§B row map)                                    | §0.1                                                                                               |
| LIVE_DATA §0.2 run order                                       | §0.2 until LD4 landed (`e4b48571`, §0.0)                                                             |
| LIVE_DATA §0.3 stops                                           | Done: #505 ruled LD3's one default                                                                 |
| LIVE_DATA §1 (pasted SECURITY_ACCESS's header)                 | §1                                                                                                 |
| LIVE_DATA §2 (the PM-WP4b delta, PRD-B6)                       | §0.1's PRD-B6 row; PM-WP4b itself is in [PM_BUILD_PROMPTS.md](../architecture/PM_BUILD_PROMPTS.md) |
| LIVE_DATA §3 LD1–LD3                                           | Done, §0.0                                                                                         |
| LIVE_DATA §3 LD4                                               | Done, §0.0 (`e4b48571`)                                                                              |
