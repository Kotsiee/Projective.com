# Operations build prompts

Deployment, the scheduler, alerts, backups and releases. Readiness: PRODUCTION_READINESS §B, §G and
§H. Rulings: #512 (the deployment), #762 and #763 (the free staging pass). The runbook:
[`deployment-runbook.md`](../architecture/deployment-runbook.md). Read [`HEADER.md`](HEADER.md) first.

## Order and waits

| Prompt | Holds | When |
| :-- | :-- | :-- |
| **OPS7** | — (the owner and a session) | Started as OPS7a (#763). OPS7b waits for paid hosting and a domain |
| **OPS8** | `apps/web/utils/client-key.ts`, `env.ts`, `env-manifest.ts`, `.env.example`, the env contract | Now. Before testers reach staging; its last step runs there. It flips the planned `CLIENT_ADDRESS_HEADER` to live |
| **OPS10** | `scripts/release-delta.ts`, `package.json`, the runbook §4 | Now. Before the first release that changes `supabase/migrations/` after testers have data |
| **OPS9** | `deploy/digitalocean/app-spec.ts`, `scripts/storage-copy.ts`, the runbook §6 | Any time before the PROD gate. No migration |

## Stops

1. **The owner holds every hosted credential.** No agent types or reads a secret value, changes a
   hosted setting, or moves live money. Scripts read files the owner points them at and print names and
   booleans only.
2. 🧑 **The domain is not named yet** (#512 (d)). Naming it is OPS7b's first step.
3. 🧑 **PRD-B9** (#734 (b)): whether the money switch also stops the board's own escrow side effects. No
   prompt until the owner rules.
4. 🧑 **#759 (D):** whether COMMS NT5's `env(TWILIO_AUTH_TOKEN)` in `config.toml` may break the rule that
   `config.toml` reads only Supabase CLI names.

## Track rules

**Scheduler**

- A job exists only as a row of `ops.scheduled_jobs` seeded in `00005060`; never call `cron.schedule`.
  A row whose function may not exist yet is guarded by `to_regproc`, like its neighbours.
- Every sweep is safe to run twice and to overlap itself: candidates locked `FOR UPDATE SKIP LOCKED` and
  re-checked under the lock, a `p_limit`, and an injectable `p_now`. Every argument has a default,
  because the job calls the function bare.
- Nothing is silent: a skip or a failure raises a `WARNING` and writes an `ops.log_entries` row.
- An http job's route is guarded by `packages/backend/core/bearer.ts` (≥ 32 characters, constant time,
  404 otherwise); its `secret_name` equals the app's env key.
- Locally the money sweeps stay on `npm run cron:run`. Never put `FINANCE_CRON_SECRET` or
  `ACCOUNT_CRON_SECRET` into the shared local Vault.

**Secrets**

- No secret value in a migration, seed, probe, fixture, test, log, commit or tool output, ever. Scripts
  read secrets from a file or the environment, never from argv.
- Never change the shared `.env.local`: every session reads it, and its `ENCRYPTION_KEY` seals their
  rows. Prove anything key-related on a throwaway database with a throwaway env.
- A key or plaintext token is zeroed after use, and never logged, returned to a route or attached to an
  error.

## Readiness rows

| Row | Gate · Crit | Work order | Flips when |
| :-- | :-- | :-- | :-- |
| PRD-G6 | UAT · Critical | OPS7 | `cron:vault --check` is green against the hosted project |
| PRD-G7 | PROD · High | OPS7 | A hosted test alert reaches every chosen channel, and the heartbeat drill trips the monitor |
| PRD-G8 | PROD · Critical | OPS7 | The runbook has been executed once on staging, rollback and restore drills included |
| PRD-G9 | UAT · Critical | OPS7, and OPS8 before testers | Testers reach `https://staging.<domain>`, and each one's address is their own |
| PRD-B8 | UAT · Normal | None yet (#495) | A project page whose read fails says so, instead of redirecting as "Project does not exist" |
| PRD-B9 | PROD · Normal | 🧑 above | The ruling is built |
| PRD-G10 | PROD · Normal | None yet (#518 (a)) | A channel says when an alert's condition has cleared |

PRD-M3's hosted half (the data export's dispatch) flips with OPS7.

## Prompts

### OPS7 — Staging brought up by the runbook, with the scheduler, alerts, rollback and a restore proved

Closes PRD-G6, G7, G8 and G9. It runs with you at the keyboard.

> **Status 2026-12-15:** open, and split by Decision #763. **OPS7a**, the zero-cost pass, runs first:
> the release image on the owner's machine behind a Cloudflare Quick Tunnel, against the Supabase Free
> project `projective-staging` ([`deployment-runbook.md`](../architecture/deployment-runbook.md) §3a).
> It covers steps 3 to 6 and a rehearsal of step 7. **OPS7b**, once hosting is paid for, covers the
> domain, App Platform, the rollback by digest (step 7), the restore drill (step 8, after staging
> moves to Pro, #762) and Node.js proved on a real host (step 10, moved here from RT11 by #768).
> OPS8 lands before testers are invited.

```text
PROMPT OPS7: Bring up staging by the runbook; prove the scheduler, the alerts, a rollback and a
restore; record the evidence

ROLE: Release engineer working beside me. I hold every credential. You never type, paste, print or
read a secret value. You never change a hosted setting yourself, and you never move live money. You
tell me the next command, and I run it, or I approve your running a script that reads a file I
named. You read the output, which is names and booleans. Stripe stays in test mode on staging.

PREREQUISITES: OPS6 on main (Decision #512 ruled 2026-12-11), and architecture/deployment-runbook.md §1 in hand:
the domain named, the DigitalOcean and Supabase accounts, Stripe test mode, Resend, Turnstile, the
OAuth clients, the alert channels and the uptime monitor.

STEPS:
  1. Walk architecture/deployment-runbook.md's first bring-up for staging, step by step, ticking each step. Stop
     at any step the runbook gets wrong, fix the runbook in this change, then continue.
  2. `npm run deploy:check -- --env-file <my env file> --target staging`: green.
  3. The schema, per the (c) ruling: one `supabase db push` on the empty project (runbook §3
     step 2). Then the re-diff: empty. Then the probes that are safe on a
     hosted database: none that commits, none that needs seed personas. List which ones you ran.
  4. `npm run cron:vault -- --env-file <host env> --operator-file <operator env>`, then the same
     with `--check` (#514 (j)). Every enabled http job is ready, each value equals the app env's (by
     digest), and CRON_APP_URL is the public origin.
  5. Prove the scheduler. Run the non-money jobs first: wait for one natural run of each http job,
     or `npm run cron:run <job>` against staging. Confirm a 2xx per job in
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
  10. Prove Node.js on the real host (OPS7b; #768: the page layer and the runtime were proved on one
     machine only). Before step 7, push the last Deno image (projective-web:9ec8e092, runbook §5)
     beside the release.
     - The page layer: runbook §3 step 12's two walks, page:parity --url on every page route and
       hydration:walk --url, the second also with a saved session for the five signed-in routes and
       the five Partials.
     - Deno against Node, the same commit's pages on the same instance size: TTFB p50/p95 on /,
       /explore, /pricing, a service page and a profile; requests per second; memory idle and under
       load; Lighthouse on /, /explore and a profile. #768 (C) has the local figures. Compare raw
       JS bytes, never gzip: the runtimes deflate differently.
     - Failed reads: none of the walks above may log "fetch failed". Node opens more connections to
       Supabase than Deno did (#768 (E)(4)). If one times out here, keep connections open longer for
       the Supabase origin only, and walk again.
     - Step 7's drill is Node → the last Deno image's digest → Node, timed both ways.
     Anything slower by more than the spread of the samples stops here for the owner. Production
     starts on Node only on the owner's word.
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

Gates PRD-G9: testers are not invited to staging until it lands (architecture/deployment-runbook.md §1).

> **Status 2026-12-16:** steps 1 to 4 are open; step 5 landed with #768. No migration.

```text
PROMPT OPS8: Every per-IP limit sees each caller behind DigitalOcean App Platform's edge

ROLE: Platform engineer. App lane: no migration. CFG1 has landed (#759): env-contract.contract.test.ts
holds env.ts, env-manifest.ts, .env.example and SA's contract equal, so rebase right before you commit.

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
     validated as IPv4 or IPv6) and falls back to the peer when it is missing or malformed. Read it in
     env.ts and flip the manifest's planned CLIENT_ADDRESS_HEADER entry (reader app, kind config,
     required in staging and production) to live, renamed if you settle on another name; its
     .env.example line and its SA entry leave their Planned lists in the same change. Give
     deploy:check a rule that it is set on both hosted targets.
  3. Tests: unset → the peer; set → the header; a malformed or absent header → the peer; a forged
     X-Forwarded-For never wins; the dev placeholder path unchanged.
  4. On staging, with the owner (OPS7): two testers on two networks each sign in wrongly until the
     throttle trips; the second is not throttled by the first. Record it in architecture/deployment-runbook.md
     §3 step 12.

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
    (architecture/external-providers.md §9.2; architecture/deployment-runbook.md §6).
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
PROMPT OPS10: npm run release:delta writes the reviewed delta a hosted database needs, and
--verify proves it empty after

ROLE: Platform engineer. Tooling and docs: no migration, no change to app behaviour, and never a
hosted write. The tool reads a hosted schema through the operator file; it never prints a value.

CONTEXT:
  - Decision #512 (c), ruled A: root CLAUDE.md §1 and guardrails §1. A hosted project is built by
    one db push at bring-up; after that a schema change reaches it only as
    supabase/releases/<yyyy-mm-dd>-<sha>.sql, held by release:guard, applied after a backup in one
    transaction and re-diffed to empty (architecture/deployment-runbook.md §4 step 4).
  - A schema diff cannot see data: the release's changes to the 00005xxx reference rows (params
    and flags, plans and tiers, the job registry, alert rules, …) must be written as upserts.
  - Hosted projects never run supabase/seeds/*.sql or the seed assets (#512 (h)).

STEPS:
  1. Pick the diff engine (supabase db diff, migra, or another) and prove its DIRECTION on a
     throwaway pair: the output turns the hosted schema into the release's, never the reverse.
  2. npm run release:delta -- --operator-file <file> --release <sha> builds the release's
     migrations into a throwaway database, diffs the hosted schema against it, adds the 00005xxx
     changes between the deployed sha and the release as upserts, and writes the file with a
     header naming both shas. It refuses to write if release:guard would refuse it.
  3. --verify re-diffs after apply and exits 1 unless empty.
  4. Tests on two throwaway databases: an added column, an added function and a changed reference
     row each appear; a dropped column is refused by the guard; --verify is empty after apply.

ACCEPTANCE: check, lint, test:unit green; architecture/deployment-runbook.md §4 names the command.
```

Readiness rows: none; PRD-G8 stays OPS7's.
