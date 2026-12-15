# Deployment runbook — staging and production

> **What this is.** The steps that take Projective from a commit to a hosted environment and back:
> first bring-up, release, rollback, restore and secret rotation. It is written to be followed in
> order without reading the work order that produced it (OPERATIONS_BUILD_PROMPTS.md OPS6). OPS7
> executes it on staging and fills in §9.
>
> **What decided it.** Decision #512, ruled by the owner on 2026-12-11: DigitalOcean App Platform in
> London (a); a staging project now and a production project at the PROD gate, both in London (b);
> a reviewed release delta for every schema change that reaches a hosted database (c); the apex
> domain serves the app (d); 7-day point-in-time recovery on production (e); an explicit Deno
> permission set (f). The binding rules are in SYSTEM_ARCHITECTURE.md §Deployment & environments;
> this file is how they are carried out.
>
> **Who runs what.** Every step marked 🧑 is the owner's: creating an account or a project, typing or
> pasting a secret, changing a hosted setting, deploying. An agent may read this file, run the
> offline checks (`deploy:check`, `release:guard`, `deploy:spec`'s tests) and read output the owner
> pastes; it never reads or prints a secret value. Every script below prints key names, counts and
> booleans, never a value.
>
> **The domain is not named yet.** `<domain>` stands for the registered domain wherever it appears
> (#512 (d)). Naming it is the first owner step (§1).

## 1. What the owner needs before OPS7 starts

In this order. Each item is an account or a value only you can create; nothing here is an agent's.

| #  | What                                                                                                                                                                                                                                                    | For                       |
| :- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------ |
| 1  | **The domain.** Name it (or buy it). Decide where its DNS is hosted (DigitalOcean DNS, or your registrar's). Staging is `staging.<domain>`; production is `<domain>` with `www.<domain>` redirecting to it; transactional mail sends from `notify.<domain>`, the newsletter from `news.<domain>` (EPI §8.5 setup 1).            | APP_URL, every URL below  |
| 2  | **DigitalOcean**: a team with billing, `doctl` installed and authorised (`doctl auth init`, a token scoped to apps, registry, VPC and droplets), and a Container Registry (`doctl registry create <name> --subscription-tier basic`; the image is too big for the free tier). | The app host, the node    |
| 3  | **Supabase**: an organisation, and a personal access token for the CLI (`SUPABASE_ACCESS_TOKEN`, in your shell or `.env.staging.operator`, never in a host's env). Staging runs on the Free plan until it moves to Pro (Decision #762); production is on Pro (§6). | The database              |
| 4  | **Stripe**: the existing account in test mode for staging. Its keys and three webhook signing secrets are made in §3 step 9.                                                                                                                             | Money paths               |
| 5  | **Resend**: an account; the `notify.<domain>` sending domain is added in §3 step 8.                                                                                                                                                                       | Email (PRD-E6, PJ-60)     |
| 6  | **Cloudflare Turnstile**: a widget whose hostnames are `staging.<domain>` (and later `<domain>`).                                                                                                                                                         | Bot checks (PRD-C15)      |
| 7  | **OAuth clients** for Google (sign-in and the integration), Microsoft and Zoom, each able to take the redirect URIs in §3 step 10.                                                                                                                       | Sign-in, integrations     |
| 8  | **The alert channels** OPS5 sends to (`OPS_ALERT_*`; SYSTEM_ARCHITECTURE.md §Alerting & health) and an uptime monitor that can send a bearer header.                                                                                                     | PRD-G7                    |
| 9  | **The safety node's accounts** (TRUST_SAFETY_BUILD_PROMPTS.md §8.3 H1): the Web Risk key, Sightengine under data-processing terms, a GitHub token with `read:packages` for the node's image.                                                             | PJ-49, PJ-56, PJ-63 (§7)  |
| 10 | **The operator's tools**: Docker Desktop (it builds the image, and runs the CLI's shadow database and the hosted probes' psql), `doctl`, and the Supabase CLI the repo pins (`npx supabase`, `package.json`). `psql` on the machine is needed only to apply a release delta (§4 step 4). | Every step below          |

**Run the commands from PowerShell.** Deno in Git Bash cannot spawn `docker` here (#514 (h)), and
Windows PowerShell 5.1 drops the `--` in `npm run <script> -- <flags>`, so npm takes the flags as its
own and the script never sees them. Every command below is the Deno form for that reason.

**Work orders that must land first.** Two app-side changes are not OPS6's to make (OPS6 changes no
app behaviour) and gate what testers can do on staging:

- **OPS8, the client address behind App Platform's edge** (Decision #296 (F)). Every per-IP limit
  keys on the socket's peer and trusts no forwarded header. Behind App Platform every caller's peer
  is the platform's router, so the auth throttle, `/contact` and the other guest limits would become
  one bucket for everyone, and GoTrue would count every sign-in as one address. Staging may be
  brought up without it; **testers are not invited until it has landed and §3 step 12's two-address
  check passes.**
- **OPS10, the release-delta tool** (`deno task release:delta`, Decision #512 (c)). Bring-up needs no
  delta (§3 step 2). The first release that changes `supabase/migrations/` after testers have data
  needs it (§4 step 4).

OPS9 (the nightly copy of the private Storage buckets) is needed before production, not for staging
(§6).

## 2. Environments

| Environment | Database (Supabase)                                    | App (DigitalOcean App Platform)                           | Safety node                                   | Stripe    | Origin (`APP_URL`)        | Backups                                                         | Exists                    |
| :---------- | :----------------------------------------------------- | :-------------------------------------------------------- | :-------------------------------------------- | :-------- | :------------------------ | :-------------------------------------------------------------- | :------------------------ |
| development | the local stack (`supabase start`), seeds and personas | `deno task dev` on the developer's machine                | `../Projective-Safety` on `127.0.0.1:8443`    | test mode | `http://localhost:<PORT>` | none                                                            | always                    |
| staging     | `projective-staging`, Free, eu-west-2 (London) (#762)  | `projective-staging`, `lon`, `apps-s-1vcpu-2gb` × 1       | a Droplet, 4 vCPU / 8 GB, in the staging VPC  | test mode | `https://staging.<domain>` | none on Free; Pro's daily backups (7 days) once it moves (§6)   | from OPS7 (UAT, PRD-G9)   |
| production  | `projective-production`, Pro + Small compute, eu-west-2 | `projective-production`, `lon`, `apps-d-1vcpu-2gb` × 1    | a Droplet, 4 vCPU / 8 GB, in the production VPC | live mode | `https://<domain>`        | PITR, 7 days (≤ 30, ERA4); the nightly Storage copy (OPS9)       | at the PROD gate          |

- **Never one database for two environments.** Each hosted environment has its own Supabase
  project, Vault, keys, webhook endpoints, VPC and safety node.
- **One image for every environment.** The image holds nothing environment-specific: a release is
  promoted from staging to production by its digest, never rebuilt.
- **Files on the operator's machine, per environment** (all git- and docker-ignored by their
  `.env.` prefix; none is ever committed or uploaded whole to a host):
  - `.env.<target>`: the app's environment, held to `deploy:check`'s rules. It reaches the host only
    through `deploy:spec`.
  - `.env.<target>.operator`: `CRON_VAULT_DB_URL` (the direct or session-pooler connection string)
    and `CRON_VAULT_DB_CA`, which `cron:vault` reads (Decision #514 (j)).
  - `.env.<target>.app.json`: the rendered App Platform spec. It holds values: delete it once `doctl`
    has applied it.
- **Staging's Supabase plan is Free until the owner moves it to Pro** (Decision #762, 2026-12-14). Free
  keeps no backup you can restore, so the restore drill waits for Pro (§5), and it pauses a project
  after a week without activity: a paused staging shows as the heartbeat's 503 and the scheduler's
  silence. Its direct connection is IPv6-only, so the operator file names the session pooler (§3
  step 2).
- **Monthly cost on the 2026-12 price lists**, before tax: staging ≈ $78 (App Platform $25, the node's
  Droplet $48 once §7 runs, Container Registry $5; Supabase Free, $0, and Pro's $25 with Micro compute
  in its credit once it moves, #762). Production
  adds ≈ $207 at launch (App Platform dedicated $39, a Droplet $48, Small compute ≈ $15 with no
  credit left, PITR 7 days ≈ $100, Spaces for the Storage copy $5). The fallback weighed for (a),
  two self-managed Hetzner VMs at ≈ $45 for staging, was declined: no UK region, and every OS
  patch, TLS renewal and rollback would be ours.

## 3. First bring-up, per environment

Run it for staging in OPS7, and again for production at the PROD gate. `<target>` is `staging` or
`production`. Run each step from a clean checkout of the release commit, never from a working tree
with uncommitted edits.

**Forbidden on a hosted project, always** (#512 (h)): `supabase db reset` against a linked project
(it drops every user's data and runs the seed personas), `supabase db push --include-seed`, and
`supabase seed buckets`. No check can see these; this line is the guard.

1. 🧑 **The project and the network.**
   - Supabase: create `projective-<target>`, region **eu-west-2 (London)**: staging on the Free plan,
     production on Pro (#762). Note its project ref. Production only: add the Small compute and PITR
     with 7 days (§6).
   - DigitalOcean: create the VPC the app and the node share,
     `doctl vpcs create --name projective-<target>-lon1 --region lon1`, and note its UUID
     (`doctl vpcs list`).
2. 🧑 **The schema.** From the clean checkout of the release commit (never the shared working tree:
   `supabase link` writes `supabase/.temp`, and a stray file in `supabase/migrations/` would be
   pushed with the chain), on the new, empty project, apply the consolidated chain once:
   `npx supabase link --project-ref <ref>`, then `npx supabase db push --linked --skip-vault`
   (`cron:vault` owns the hosted Vault, step 7). This is the only time `db push` runs against a
   hosted project: from now on a schema change arrives only as a release delta (§4 step 4; Decision
   #512 (c)). Note the release's commit as the project's schema baseline (§9). Then:
   - **The operator file.** Write `.env.<target>.operator` (§2): `CRON_VAULT_DB_URL`, the project's
     session-pooler connection string (port 5432, never the transaction pooler's 6543; on Free the
     direct host is IPv6-only and Docker's network is IPv4), and `CRON_VAULT_DB_CA`, the path of the
     CA file from Database settings → SSL configuration. Step 7 reads the same file.
   - **The re-diff.** `npx supabase db diff --linked` builds a shadow database from
     `supabase/migrations/` in Docker and compares the project with it: it must find no schema
     change. OPS10's `release:delta --verify` takes this over once it is built.
   - **The probes that are safe there.**
     `deno run --allow-run=docker --allow-read --allow-env=PROBES_DB_CONTAINER scripts/probes.ts --operator-file .env.<target>.operator`
     runs only `supabase/probes/hosted-safe.txt`'s probes (each rolls back and needs no seed persona;
     the list says how it was made), never a committing one, and prints probe names and pass or fail.
     Every one passes. Its first line names the hosted database: a run that names a local container
     lost its flag and proves nothing.
3. **Reference data only.** `db push` applied the `00005xxx` seed migrations, which hold reference
   rows and the job registry, never a persona (verified in #512). Check it held: in the SQL editor,
   `select count(*) from auth.users` is 0 and `select count(*) from ops.scheduled_jobs` is not.
4. **Storage buckets.** The bucket rows came with the reference data. Check
   `select id, public from storage.buckets` against the bucket matrix
   (EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md §9.2). Upload nothing:
   `supabase/seed-assets/` is development data.
5. 🧑 **Auth.** The hosted auth runbook (SYSTEM_ARCHITECTURE.md §Security, "Hosted auth runbook,
   once per hosted environment", SAC6): the Site URL is `APP_URL`, the redirect allow-list holds
   `<origin>/api/auth/callback`, the SMTP sender is Resend's `notify.<domain>`. Apply it by that
   runbook's "Apply path", in its order: the release commit carries a `[remotes.<target>]` block in
   `supabase/config.toml` (the project ref and the origin), and
   `npx supabase config diff --project-ref <ref>` shows the origin, never localhost, before
   `npx supabase config push --project-ref <ref>`. A bare `supabase config push` sends
   `config.toml`'s localhost `site_url`. It ends with `deno task auth:parity` green.
6. 🧑 **The app's environment.** Write `.env.<target>` from `.env.example`: `DENO_ENV=production`,
   `APP_URL`, the project's URL and keys, every scheduler bearer (`openssl rand -hex 32` each, all
   different), the vault key (`ENCRYPTION_KEY`, 64 hex; never rotated before CFG2, §8), every gate as
   `deploy/release-gates.json` declares it for the target. Then:

   ```bash
   deno task deploy:check --env-file .env.<target> --target <target>
   ```

   It must exit 0. It prints rule ids and key names only. `requiredIn` is an architect default you
   review with each release (#512 (k)).
7. 🧑 **Vault**, through OPS1: `deno task cron:vault --env-file .env.<target> --operator-file
   .env.<target>.operator`. It writes `CRON_APP_URL` and every registry bearer in one transaction.
   The scheduler's http jobs call the app from now on and fail until step 11 deploys it; that is
   expected. `--check` runs in step 12.
8. 🧑 **DNS, mail and bot checks.**
   - Resend: add `notify.<domain>` (and `news.<domain>` once the newsletter goes live, EPI §8.5
     setup 8), publish its SPF, DKIM and DMARC records (EPI §8.5 setups 1–3), wait for "verified"
     (PRD-E6). Register the webhook `https://<origin>/api/comms/webhooks/resend` and put its signing
     secret in `RESEND_WEBHOOK_SECRET`.
   - Turnstile: add the origin's hostname to the widget (PRD-C15).
   - The app's own DNS record comes in step 11, once App Platform names its target.
9. 🧑 **Stripe.** The keys in `.env.<target>` (test mode on staging, live on production;
   `deploy:check`'s `stripe-mode` rule holds them apart). The three endpoints and their events are
   SYSTEM_ARCHITECTURE.md §Stripe 1.4 (the go-live runbook, MR6):
   `https://<origin>/api/finance/webhooks/stripe` for the account's events and, as a second
   destination, for connected accounts' events (`STRIPE_WEBHOOK_SECRET`,
   `STRIPE_CONNECT_WEBHOOK_SECRET`), and `https://<origin>/api/finance/webhooks/stripe-v2` for the
   thin v2 events (`STRIPE_THIN_WEBHOOK_SECRET`). Then `deno task stripe:preflight` in a shell that
   holds exactly the host's env (§Stripe 1.4).
10. 🧑 **OAuth and provider notifications.** Register, per client:
    - Google sign-in goes through GoTrue: its redirect URI is the Supabase project's
      `https://<ref>.supabase.co/auth/v1/callback`; One Tap needs the origin among the client's
      Authorized JavaScript origins.
    - The integrations (Google, Microsoft, Zoom, Dropbox, Frame.io): `https://<origin>/api/integrations/callback`.
    - Provider notifications (PROJECTS LP1; Graph subscriptions and Google watch channels need a
      public https URL): `https://<origin>/api/integrations/webhooks/<provider>`; Zoom's meeting
      events: `https://<origin>/api/sessions/webhooks/zoom`.
11. 🧑 **Build, push and deploy.** From a clean checkout at the release commit `<sha>`:

    ```bash
    docker build --platform linux/amd64 -t registry.digitalocean.com/<registry>/projective-web:<sha> .
    doctl registry login
    docker push registry.digitalocean.com/<registry>/projective-web:<sha>
    docker inspect --format '{{index .RepoDigests 0}}' registry.digitalocean.com/<registry>/projective-web:<sha>
    ```

    The last line prints the digest (`…@sha256:<64 hex>`). Render the spec, validate it, apply it,
    delete it:

    ```bash
    deno task deploy:spec --env-file .env.<target> --target <target> --digest sha256:<hex> --vpc-id <uuid> --out .env.<target>.app.json
    doctl apps spec validate .env.<target>.app.json
    doctl apps create --spec .env.<target>.app.json --wait
    ```

    `deploy:spec` refuses to write unless `.env.<target>` passes `deploy:check`. Note the app's id
    (`doctl apps list`). Then point DNS at the app: App Platform's Settings → Domains shows the record
    to create for `staging.<domain>` (production: `<domain>` and `www.<domain>`). Production only: if
    `spec validate` refuses the www redirect rule (App Platform's limits page says redirects are not
    directly supported), drop the rule and redirect `www` at the DNS provider instead.
12. **The smoke list.** Each line passes before anyone else is told the environment exists.
    - `curl -fsS https://<origin>/api/healthz` prints `{"ok":true}` (the liveness answer; #512 (g)).
    - The app's boot log (`doctl apps logs <app-id> --type run`) holds LD4's report with every domain
      on its live road (#738), and no `NotCapable` error (a permission the image smoke missed, #512
      (f)).
    - `curl -sI -H 'accept-encoding: br, gzip' https://<origin>/` answers 200 with a
      `content-encoding`: the app compresses its own answers (#735); record whether App Platform's
      edge passed it through or re-encoded it (PRD-A8).
    - Sign up on the origin with a real inbox: Turnstile passes, the confirmation mail arrives from
      `notify.<domain>`, the link signs you in.
    - `deno task auth:parity` green; `deno task stripe:preflight` green.
    - `deno task cron:vault --env-file .env.<target> --operator-file .env.<target>.operator --check`
      exits 0 once the jobs have dispatched against the deployed app (PRD-G6). The dispatch it reads
      is the scheduler's own, in `ops.http_job_dispatches`: wait for each http job's natural run.
      `deno task cron:run <job>` is no proof here: it calls the app from your machine, with what your
      shell and `.env.local` hold, and writes no dispatch row.
    - `curl -fsS -H 'authorization: Bearer <OPS_HEALTH_TOKEN>' https://<origin>/api/ops/health`
      answers 200 once `ops-watch-jobs` has run (OPS5).
    - Two addresses, two buckets: sign in wrongly ten times from one network, then once from another
      (a phone off Wi-Fi); the second is not throttled. **Fails until OPS8 lands; no tester is
      invited before it passes.**
    - CD2's `deno task smoke:delivery --check` prints no ✗ (sms excepted) once CD2 has built it
      (COMMS_BUILD_PROMPTS.md CD2).
13. 🧑 **The uptime monitor** polls `GET https://<origin>/api/ops/health` with the `OPS_HEALTH_TOKEN`
    bearer every 5 minutes and alerts on anything but 200 (SYSTEM_ARCHITECTURE.md §Alerting &
    health). It polls the heartbeat, never `/api/healthz`: the liveness answer says only that the
    process answers. App Platform already polls `/api/healthz` itself (readiness and liveness checks
    in the spec) and mails the team on a failed deployment or domain.
14. **The safety node**: §7.

## 3a. The zero-cost first pass on staging (OPS7a, Decision #763)

Until the owner pays for hosting, OPS7 runs §3 for staging with two changes. The database is the
Free project (#762), and the app is the release image on the operator's machine, published by a
Cloudflare Quick Tunnel. What this pass cannot prove waits for OPS7b (#763 (D)). Each change below
is keyed to its §3 step; a step not named runs as written.

- **Before step 2: the tunnel.** Install `cloudflared` (`winget install --id Cloudflare.cloudflared`)
  and start it in a terminal of its own, left running for the whole pass:
  `cloudflared tunnel --url http://localhost:3300`. Port 3300, not the image's 3000, because a
  development server already on 3000 (`deno task dev`) would be published instead; check first
  that nothing listens on 3300 (`Get-NetTCPConnection -State Listen -LocalPort 3300` finds nothing).
  It needs no account and no domain. The
  `https://<words>.trycloudflare.com` origin it prints is `APP_URL` from here on. Cloudflare gives it
  no uptime guarantee, and it changes whenever `cloudflared` restarts (swapping the container behind
  it does not restart it). After a restart, repeat with the new origin: step 5's Site URL and redirect
  URL, `APP_URL` in `.env.staging` and step 6's `deploy:check`, step 7's `cron:vault`, step 8's
  Resend webhook and Turnstile hostname, step 9's three Stripe endpoints, and step 11's container.
- **Step 1:** no VPC.
- **Step 5:** the tunnel origin is never committed, because it changes on a restart. Set the Site URL
  and the redirect URL by the auth runbook's dashboard path, then run `deno task auth:parity`. The
  `[remotes.staging]` block waits for OPS7b's stable origin.
- **Step 8:** there is no domain. `MAIL_FROM` and GoTrue's SMTP sender are `onboarding@resend.dev`,
  which delivers only to the Resend account's own address; use that address for the sign-up and as
  `OPS_ALERT_EMAIL`. The Turnstile widget's hostname is the tunnel's.
- **Step 11, in place of the registry and App Platform.** From the clean checkout:

  ```powershell
  docker build --platform linux/amd64 -t projective-web:<sha> .
  docker inspect --format '{{.Id}}' projective-web:<sha>
  docker run -d --name projective-staging --env-file .env.staging -p 127.0.0.1:3300:3000 projective-web:<sha>
  ```

  The image id stands in for the registry digest. Write `.env.staging`'s values unquoted:
  `docker run --env-file` keeps quotes as part of the value. Publish the port on `127.0.0.1` only; the
  tunnel is the one public way in.
- **Step 12:** the boot log is `docker logs projective-staging`. The compression line records what the
  tunnel's edge did, not App Platform's. The two-address check fails behind the tunnel for the same
  reason it fails behind App Platform (OPS8).
- **Step 13:** the monitor must send the bearer header. UptimeRobot's free plan cannot; use Better
  Stack's free plan if it can, otherwise Uptime Kuma in Docker on the operator's machine.
- **Step 14 and §7:** not in this pass. The node's gates stay off, as `deploy/release-gates.json`
  declares them.
- **§5:** the rollback is a timed swap of two local images (A → B → A) on the same port, recorded as a
  rehearsal; the drill by registry digest is OPS7b's. The restore drill waits for Pro (#762).
- **Keep the machine awake** while the scheduler and the alerts are proven. Free pauses the project
  after a week without activity, so finish the pass within a week of starting it.

## 4. Release

Every release, staging first, then production with the same digest.

1. **The commit.** `main` at the release commit is green: `deno task check`, `deno task lint`,
   `deno task test:unit` (some theme-engine failures are pre-existing, root CLAUDE.md).
2. 🧑 **The image.** Build and push it from a clean checkout as in §3 step 11, and note the digest.
   Production reuses staging's digest; it never builds its own.
3. **The environment.** `deno task deploy:check --env-file .env.<target> --target <target>` exits 0.
   A release that changes a gate changes `deploy/release-gates.json` in the same commit, and says why.
4. **The schema** (Decision #512 (c)). If `git diff <deployed sha> <release sha> -- supabase/migrations`
   is empty, skip to step 5. Otherwise:
   - 🧑 **Back up first.** Production: note the time; PITR restores to any second of the last 7 days.
     Staging: confirm today's daily backup is listed (Dashboard → Database → Backups). Never dump a
     hosted database's data to your own disk: it holds people's data and ERA4's 30 days.
   - **The delta.** OPS10's `deno task release:delta` diffs the hosted schema against a fresh build of
     the release's migrations, adds the release's changes to the `00005xxx` reference rows as upserts
     (a schema diff cannot see data), and writes `supabase/releases/<yyyy-mm-dd>-<sha>.sql`. A human
     reviews it, and it is committed. Until OPS10 lands, a release that changes the schema cannot
     reach a hosted database that holds testers' data.
   - `deno task release:guard supabase/releases/<file>.sql` exits 0. A refusal (a DROP, a renamed
     column, any change to `finance.escrows`, `finance.wallets` or `projects.project_stages`) passes
     only with a `-- additive-rule-approved: Decision #NNN by <name> on <date>` line naming a ruled
     decision (the Additive Rule).
   - 🧑 Apply it in one transaction, `psql "$CRON_VAULT_DB_URL" --single-transaction -v ON_ERROR_STOP=1 -f <file>`,
     then diff again: the hosted schema equals the release's (OPS10's `--verify`, expect empty).
   - Never `supabase db push` after bring-up: it applies only versions it has not recorded, so an
     edited file never reaches the project, and a new one would arrive outside the reviewed delta.
5. 🧑 **Deploy.** `deploy:spec` with the new digest, `doctl apps spec validate`, then
   `doctl apps update <app-id> --spec .env.<target>.app.json --wait`, and delete the rendered file.
   App Platform starts the new instance and moves traffic once its readiness check passes.
6. **Smoke.** §3 step 12's first three lines, plus the flows the release touched.
7. **Watch for 30 minutes**: the OPS5 channels, App Platform's alerts (restarts, memory over 85%),
   `doctl apps logs <app-id> --type run`. Anything new is a rollback (§5) unless it is understood.
8. **Record it**: an annotated tag `release/<target>/<yyyy-mm-dd>` on the commit, with the digest and
   the delta file in its message, and the line in §9.

## 5. Rollback

**The app.** Redeploy the previous image by its digest, which never changes: find it in the previous
release tag's message, or in `doctl apps list-deployments <app-id>` and
`doctl apps spec get <app-id> --deployment <deployment-id>`. Then §4 step 5 with that digest. A
rollback needs no build and touches no data. A first bring-up has no previous digest, so the first
drill needs a second release: bring the environment up with release A, deploy release B by §4, then
roll back to A and forward to B, timing both (OPS7).

**Keep what a rollback needs.** A digest can be redeployed only while the registry still holds it.
The image measured 3.9 GB unpacked at OPS6 (most of it `node_modules`), so the Basic registry's
5 GiB holds only a few releases. Keep the live release's tag and the previous one; delete older tags
(`doctl registry repository delete-tag projective-web <sha>`) and then run
`doctl registry garbage-collection start`. Never delete the live or the previous release's tag.

**The database: forward-fix by default.** A bad delta is corrected by the next delta, reviewed the
same way. An app rollback across a schema change is safe only while the previous app still reads
the new schema: deltas are additive (the Additive Rule), so it usually does; `release:guard`'s
refusals are exactly the cases where it may not.

**Restore only for corruption**, and say first what it undoes: every write after the restore point
(sign-ups, messages, ledger lines that mirror Stripe events Stripe will not resend, consents), while
Storage objects are not restored at all (§6). Then:

1. 🧑 Restore (production: PITR to the second before the damage; staging: the last daily backup).
2. 🧑 Replay every erasure that completed after the restore point before the system serves anyone:
   ERA4's tombstone replay, SYSTEM_ARCHITECTURE.md §Backups, restores and the erasure replay.
3. 🧑 Re-run `cron:vault --check`: a restore brings back the Vault of the restore point.

**A restore into a new project fires its pg_cron and pg_net jobs at once** (#512 (i)): its http jobs
call whatever `CRON_APP_URL` the restored Vault names, with valid bearers. So restore drills run on
**staging only**, and the scratch project's first step is to replace its Vault entries
(`cron:vault --env-file <a scratch env whose CRON_APP_URL is unroutable, with fresh bearers>
--operator-file <the scratch project's operator file>`) before anything else. The drill (OPS7):
restore staging's latest backup into a new project, replace its Vault, prove the restored rows and
the erasure replay, delete the project. On the Free plan there is no backup to restore (#762): the
drill waits until staging is on Pro. The scratch project's re-diff and probes are §3 step 2's, with
its own operator file.

## 6. Backups (Decision #512 (e))

- **Production:** PITR with a 7-day window, which needs the Small compute add-on (≈ $100 + $15 a
  month). ERA4's statement caps any backup at 30 days kept; 7 is inside it.
- **Staging:** none while it is on the Free plan (Decision #762); Pro's daily backups, kept 7 days,
  once it moves to Pro. Testers' data on staging is real people's data under the same 30-day cap,
  and on Free it has no backup: #762 asks the owner to move staging to Pro before testers are
  invited.
- **Storage is not in either.** PITR and the daily backups cover Postgres only
  (EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md §9.2, Operations). Before production, OPS9 copies
  the private buckets nightly to a DigitalOcean Spaces bucket in `lon1` with a 30-day lifecycle rule
  (an App Platform scheduled job, its Spaces and Supabase S3 keys held only by that job).
- **A restore drill on staging before launch** (§5; OPS7).

## 7. The safety node, and the four flows waiting on a hosted environment

PJ-56 and PJ-63 (the malware scan, PRD-D3) and PJ-49 (group-photo screening, PRD-D10) need the
safety node on the environment's private network with its gates on; PJ-60 (a hosted notification
email, PRD-E4/E6) needs COMMS CD2's run. In order:

1. 🧑 **The node's secrets** (TRUST_SAFETY_BUILD_PROMPTS.md §8.3 H1): `SAFETY_NODE_TOKEN`
   (`openssl rand -hex 32`, the same value in `.env.safety` on the node and in `.env.<target>`),
   `LINK_SAFETY_API_KEY` (Web Risk), and for PJ-49 the Sightengine pair
   (`SIGHTENGINE_API_USER`, `SIGHTENGINE_API_SECRET`) once its data-processing terms, retention and
   no-training options are set.
2. 🧑 **The Droplet**, in the environment's VPC (TRUST §8.3 H3; ruling T5's size):
   `doctl compute droplet create projective-safety-<target> --region lon1 --size s-4vcpu-8gb --image ubuntu-24-04-x64 --vpc-uuid <uuid> --ssh-keys <key id> --enable-monitoring`.
   Add a DigitalOcean Cloud Firewall: inbound SSH from your address only, and the gateway's port
   (8443) from the VPC's range only. No other inbound rule. The app reaches it over the VPC with no
   tunnel: TRUST N8's link option (a).
3. 🧑 **The node**: `../Projective-Safety/deploy/README.md` §1 (the host) and §2 (a release by its
   digest: `deploy/deploy.sh up sha256:<digest>`, which smoke-tests it, then
   `deploy/check-egress.sh`). `SAFETY_NODE_BIND_IP` is the Droplet's private VPC address.
4. 🧑 **From the app's side of the VPC.** `doctl apps console <app-id> web` opens a shell in the
   running container; prove the node answers there without printing the token:
   `deno eval 'console.log((await fetch(Deno.env.get("SAFETY_NODE_URL") + "/healthz")).status)'`
   prints 200 once step 5 has deployed the URL.
5. **The app's side, as a release** (§4):
   - `.env.<target>`: `SAFETY_NODE_URL=http://<private address>:8443` (plain HTTP inside the VPC
     with the bearer; TRUST N8 adds TLS and a rotating bearer before production) and
     `SAFETY_NODE_TOKEN`.
   - `deploy/release-gates.json` for the target, in a commit that says why, in TRUST §8.3 H4's order:
     `MALWARE_SCAN_LIVE` true (PJ-56, PJ-63), then `MODERATION_BACKEND_LIVE` true (PJ-49's
     `/screen/image`), and `HOSTED_MODERATION_LIVE` true only once Sightengine's terms are signed.
     The same values in `.env.<target>`; then `deploy:check`, `deploy:spec` and the deploy.
6. **The walks.** Upload a file in a chat and in `/files` (scanned, admitted; EICAR refused), and set
   a group photo (screened before it publishes). The session that walks them flips PJ-49, PJ-56 and
   PJ-63 and PRD-D3/D10 with the staging evidence.
7. **Watch the first scan after an idle spell.** App Platform drops an idle connection into a VPC
   after a few minutes (its VPC page). If a first upload after a quiet hour fails and the next one
   passes, the safety client needs a fresh connection per request or one retry on a reset: a fix for
   TRUST N8, not a host setting.
8. **PJ-60, the hosted email send** (COMMS CD2, Decision #484): NT5 lands first (runnable now). Then
   staging needs `RESEND_API_KEY`, `MAIL_FROM` on `notify.<domain>` and `RESEND_WEBHOOK_SECRET` in
   `.env.staging` with the webhook registered (§3 step 8), `COMMS_DISPATCH_SECRET` in the app and in
   Vault (step 7 writes it), `comms.dispatch_webhook` on, and the VAPID pair for push. CD2 then
   builds `smoke:delivery` and the bearer-guarded `GET /api/comms/dispatch`, and you run its sends;
   case (b) proves PJ-60's email.

## 8. Secret rotation

- **Scheduler bearers.** A new value in `.env.<target>`, `deploy:check`, deploy (§4 step 5); then
  `cron:vault --env-file … --operator-file …`; then `--check`. Between the deploy and the Vault write
  the jobs answer 401 for a few minutes; `--check` proves the pair.
- **`ENCRYPTION_KEY`: only by CFG2's runbook** (Decision #754, PRD-H2), SYSTEM_ARCHITECTURE.md
  §The token vault, "Rotating the key: the runbook": the new key in `ENCRYPTION_KEY` and the old one
  in `ENCRYPTION_KEY_PREVIOUS` in `.env.<target>`, deploy, let the re-seal sweep empty the old key's
  census, then remove `ENCRYPTION_KEY_PREVIOUS` and deploy again. Changing the key any other way
  leaves every sealed integration token unreadable.
- **Stripe keys.** Roll the key in the Dashboard with an expiry on the old one, put the new key in
  `.env.<target>`, deploy, run `stripe:preflight`, then let the old key expire. A webhook signing
  secret rolls the same way, on its endpoint.
- **Resend.** A new API key, deploy, `smoke:delivery --check`, then revoke the old key.
- **`SAFETY_NODE_TOKEN`.** Until TRUST N8 builds the two-token rotation, a change is a short outage of
  scans and screening (both fail closed): the node's `.env.safety`, then the app's env and a deploy.
- **`SUPABASE_SERVICE_ROLE_KEY`, the JWT secret.** Rotating them is a Supabase project operation that
  signs every session out; plan it as a release with its own notice.

## 9. Last executed

| Environment | Bring-up | Schema baseline | Last release (tag · digest) | Restore drill | By |
| :---------- | :------- | :-------------- | :-------------------------- | :------------ | :- |
| staging     | —        | —               | —                           | —             | —  |
| production  | —        | —               | —                           | —             | —  |
