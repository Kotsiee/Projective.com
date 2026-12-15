# Environment variable contract

Every variable the app, the scripts and the functions read. `env-contract.contract.test.ts` reads this file.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Environment Variable Contract

The application relies on a strict set of environment variables. The canonical scaffold is
[`.env.example`](../../../.env.example) at the repository root, which uses exactly these keys.

> **Two value conventions, and they are not interchangeable.** Every secret is `XXXX-XXXX` (root
> `CLAUDE.md` §6 — a real key is never committed). Every `*_BACKEND_LIVE` gate carries its literal
> **default, `false`**, because it is a boolean parsed by `serverEnv()` as
> `(value ?? "false").toLowerCase() === "true"` — an `XXXX-XXXX` there is not a redacted secret, it is
> a value that silently parses as `false` while *looking* configured. One deliberate exception: the
> three Turnstile keys carry Cloudflare's published always-pass **test** keys, because a placeholder
> secret would make the local GoTrue refuse every sign-in; the app refuses test keys outside
> development, so a copied file fails closed (Decision #447).

> **Where real values go.** `apps/web/main.ts` loads exactly two files from the repo root —
> `.env.local` first, then `.env` (`@std/dotenv` `export: true` never overwrites, so the first file
> and the process environment win). The `own` entry, `apps/web/server.ts`, loads the same two by the
> same rules through `exportEnvFiles` (`packages/backend/core/env.ts`), which also runs on Node.js,
> where `@std/dotenv`'s `load` cannot: it calls `Deno`. `.env.development` / `.env.production` are
> **not** loaded by the app. Secrets belong in `.env.local`. **`.env.example` is the only committed env file**: `.env`,
> `.env.local`, `.env.development` and `.env.production` are git-ignored and untracked
> (Decision #125(i)), so a fresh clone starts by copying `.env.example` to `.env.local`. No
> `deno task`, script or CI job reads a tracked env file. The Supabase CLI resolves `env(...)` in `supabase/config.toml`
> (Google sign-in, Twilio, Apple, S3, GoTrue SMTP, the Turnstile secret) from the process environment and the dotenv files it finds in
> `supabase/` and the repo root, `.env.local` included.

> **Share mode (`deno task share`, `scripts/share.ts`).** Serves the production build on loopback
> behind a Cloudflare quick tunnel for external testers. The script passes the server an untracked
> `.env.share` (git-ignored, optional) as process environment, so its keys beat `.env.local` / `.env`
> for that server only, and then sets `APP_URL` to the app tunnel and `SUPABASE_PUBLIC_URL` to a
> second tunnel in front of a storage-only proxy. Browsers reach Supabase only through storage URLs
> (public reads, signed reads, signed uploads); the proxy forwards exactly those routes, strips
> `authorization` / `apikey`, and never exposes Kong, whose local service-role key is a published
> default. `SUPABASE_URL` and every secret stay on 127.0.0.1.

> **Outbound email — Resend, off until it has a key (Decision #57(f), #151, #391).**
> `packages/backend/services/mail/transport.ts` is the only seam mail leaves through. `RESEND_API_KEY`
> (a `re_…` key; the placeholder counts as absent) and `MAIL_FROM` turn on one `fetch` to Resend, with
> no dependency. With no transport, development logs a `[dev mail]` line carrying the link and reports
> `delivery: "logged"`; under `DENO_ENV=production` nothing is sent, a warning is logged WITHOUT the
> address or the token, and `delivery` is `"unavailable"`. `mailCanLeave()` is what a surface asks
> before it offers anything that needs an email, so production with no key offers no such thing.
> `APP_URL` builds every link, so it must be the public origin anywhere deployed. GoTrue's auth mail
> goes through the same provider (Decision #448): `SUPABASE_AUTH_SMTP_PASS` (the Resend sending key)
> and `SUPABASE_AUTH_SMTP_ADMIN_EMAIL` (the bare address inside `MAIL_FROM`) are read only by
> `supabase/config.toml` `[auth.email.smtp]`, which stays off locally; hosted, they are entered in the
> Dashboard (§Authentication & Identity). The same transport is the notification dispatcher's email
> channel (COMMS NT3): `RESEND_WEBHOOK_SECRET` (`whsec_…`, Svix) verifies
> `POST /api/comms/webhooks/resend`, and the route refuses every delivery while it is unset or the
> placeholder. A hard bounce suppresses the address for every category, and a complaint or a
> one-click unsubscribe (`/api/comms/unsubscribe`) suppresses it for Marketing only
> (§The Notification Engine); the unsubscribe also turns the person's Marketing email off, and
> turning it back on in Settings lifts it (Decision #627). `MAIL_FROM_INVITES` is the sender of mail to somebody with no account
> (calendar guests, `inviteTransport()`), on a subdomain of its own such as
> `Projective <invites@invites.<domain>>`, so invitations a host abuses cannot hurt sign-up mail
> (Decision #391 (n)); unset or the placeholder, that mail is from `MAIL_FROM`. Optional everywhere.

> **Web Push — VAPID, off until it has keys (COMMS NT4).** `VAPID_PUBLIC_KEY` (the base64url raw
> P-256 point, 65 bytes), `VAPID_PRIVATE_KEY` (its base64url scalar, 32 bytes) and `VAPID_SUBJECT`
> (`mailto:` an operator mailbox, or an `https:` URL) are app env, read by `core/env.ts`. All three
> well formed (a placeholder counts as absent) register the dispatcher's push transport; otherwise
> push deliveries wait `pending`, `GET /api/notifications/push/config` answers 404 and Settings
> offers no device control. The public key is public by design and served by that route; the
> private key never leaves the server. Never rotate the pair casually: every subscription is bound
> to the public key, so a rotation re-subscribes every device (EPI §8.2).

> **`DENO_ENV` — unset means production (IW-M1 / K10).** `serverEnv().appEnv` and the web layer's
> `apps/web/utils/app-env.ts` (through `denoEnv()`) both read a missing `DENO_ENV` as `production`. Every development-only
> switch (the Dev Context Switcher's server-side cookies, stub token trust, simulations, the
> relaxed CSP, insecure cookies on plain HTTP) therefore needs `DENO_ENV=development` by name, so a
> deploy that forgets the variable fails closed. `deno task dev`, `deno task dev:mock` and
> `deno task test:unit` set it themselves (LD4); `deno task serve` / `start` set nothing and run as
> production.

> **`USE_MOCKS` — no database (LD3, PRD-B4).** The master switch over every `*_BACKEND_LIVE` gate,
> one-way: it can only take a domain off the database. `true` (`deno task dev:mock`) means no
> request reaches Supabase. Every `isXBackendLive()` predicate reads false, so a gated domain takes
> its fixture road, and every client factory in `core/supabase.ts` (`getUserClient`,
> `getServiceClient`, `getAnonClient`, `getOAuthClient`) and the raw storage fetch
> (`core/storage-stream.ts`) throws a typed `MocksForcedError`. A domain with no fixture road (an
> always-live one, or the ungated part of a gated one) answers its own 503 "isn't available in this
> environment", either up front (`useMocks()`, as `saved`, `quotes` and `ops` do) or from its catch.
> `routes/_error.tsx` shows any refusal no service caught as that 503, unlogged, never as a 500. So
> `dev:mock` runs with the database stopped. Which domain does which is
> `packages/backend/mocks/registry.ts`, one entry per service directory that reaches the database:
> its gate (or `null`, always live, and why), what the gate covers (`gated`), what reads live
> regardless (`ungated`: EXPLORE, CATALOGUE and FILES each gate only a slice), and whether it has a
> fixture road. `mocks/registry.test.ts` holds it to the code by scanning each directory for
> database calls and the predicate it consults, and fails on a dead flag. `core/data-source.ts`
> resolves a domain to `live` or one of three mock reasons and says what it then serves (`database`,
> `fixtures` or `unavailable`); `npm run data:where` prints it, every count computed.

> **Production never serves fixtures (LD4, PRD-B5, Decision #738).** A fixture road is for
> development and the tests. In production (`DENO_ENV=production`, or unset, above) a domain whose
> gate is off refuses rather than show demo data as real. `fixtureRoadAllowed()` in
> `core/fixture-road.ts` is the one rule, and each domain's chokepoint answers
> `fixturesRefused(domain)` before any fixture or stub row: a `503` whose `details` carry
> `reason: "fixtures_refused"` and the domain, with the message its registry entry names, so a page
> shows its own unavailable state (`/feedback` shows its board's error, never demo ideas). A helper
> with no result to carry it in throws `FixturesRefusedError`, which `routes/_error.tsx` shows as
> that 503, unlogged. A road a caller pins (a test's `source` or `live` dependency) is taken as
> given. Contact and Newsletter keep their own production refusals, now read from the same rule. A
> neutral empty answer (a `null` or `[]` its caller already reads as "nothing") shows no demo data
> and is left alone. Every registry entry with a fixture road records its ruling in `production`:
> `refuses`, with its message, or `serves`, with why that answer is honest. Three serve: editorial
> (its authored rows are the real content), files (the "not checked" verdict, never a false safe)
> and logging (the console is the host's log drain). Marketing refuses, so `/about` hides its
> figures rather than print the seed's. `mocks/production-roads.test.ts` holds every refusing
> domain to a 503 with `DENO_ENV` production or unset and to no refusal in development, and fails
> on a fixture road with no ruling. `deno task test:unit` runs as development, like the dev tasks;
> a test of production behaviour sets `DENO_ENV` itself, and a bare `deno test` of a fixture test
> without `DENO_ENV=development` is refused.
>
> **The boot report.** In production `apps/web/main.ts` calls `reportDataSourcesAtBoot()`
> (`core/data-source.ts`). It prints `describeDataSources()`'s table, one loud `[data] WARNING`
> per gate that is off (which domains then answer 503 and which still serve an honest answer), and
> a warning when `USE_MOCKS` is on or Supabase is not configured. It never refuses to boot: a gate
> left off is a rollout state, not a fault, and the refusals already keep fixtures off every page.
> Development prints nothing.

**Who reads each name (CFG1, PRD-H4/H5).** `packages/backend/core/env-manifest.ts` lists every name
Projective knows, who reads it (the app, the Supabase CLI or tooling) and whether it is live or
planned by a named work order. `packages/backend/core/env-contract.contract.test.ts` holds
`core/env.ts`, `supabase/config.toml`, this section and `.env.example` to that list. A name one of
them adds or drops fails the test, and the failure names the key and the three places it belongs
in: the manifest, this section and `.env.example`. Runtime code under `apps/` and `packages/` reads
the environment only through `core/env.ts`; tests and scripts are tooling.

- **App, live**: every name the block below assigns, each read by `core/env.ts`. Beside
  `serverEnv()` it has single-fact readers for hot paths and guards: `denoEnv()`, `appUrlEnv()`,
  `supabasePublicUrlEnv()` and `schedulerBearerEnv()`. `appUrlEnv()` has no default, so an unset
  `APP_URL` leaves the CSRF guards trusting only a request's own origin, never `serverEnv()`'s
  localhost default. `schedulerBearerEnv()` reads only a live scheduler bearer, whatever name a
  registry row gives. The one fallback left is `SUPABASE_PUBLIC_URL` → `SUPABASE_URL`, a default
  between two distinct facts rather than an alias.
- **Supabase CLI, live**: `SUPABASE_AUTH_CAPTCHA_SECRET`, `SUPABASE_AUTH_SMTP_PASS`,
  `SUPABASE_AUTH_SMTP_ADMIN_EMAIL`, `SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN`,
  `SUPABASE_AUTH_EXTERNAL_APPLE_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OPENAI_API_KEY`,
  `S3_HOST`, `S3_REGION`, `S3_ACCESS_KEY` and `S3_SECRET_KEY`. Read only by an `env()` in
  `supabase/config.toml`, never by the app; `.env.example` groups them in its Supabase CLI block.
- **Tooling, live**: `SUPABASE_PROJECT_REF`, `SUPABASE_ACCESS_TOKEN`, `STRIPE_PREFLIGHT_KEY`,
  `CRON_APP_URL`, `CRON_VAULT_DB_URL`, `CRON_VAULT_DB_CA`, `PROBES_DB_CONTAINER`,
  `SMOKE_DB_CONTAINER`, `STRIPE_MOCK_URL`, `SHARED_STORE_TEST_URL`, and the browser walks' `E2E_AREAS`,
  `E2E_ARTIFACTS`, `E2E_BASE_URL`, `E2E_CHROMIUM`, `E2E_CONTACT_BASE_URL`, `E2E_DB_CONTAINER`,
  `E2E_DOCKER`, `E2E_IDENTIFIER`, `E2E_LANDING_URL`, `E2E_PASSWORD`, `E2E_PATIENCE_MS`,
  `E2E_PAYPAL_PATH`, `E2E_PUBLIC_BASE_URL`, `E2E_PUBLIC_BUDGET_BASE_URL`, `E2E_PUBLIC_ONLY`,
  `E2E_PUBLIC_VARIANTS`, `E2E_SHOTS`, `E2E_SITE_ORIGIN` and `E2E_STRIPE_PAYPAL`. Read by `deno task`
  scripts and test harnesses, never by the running app. An operator credential among them
  (`confine: "operator"`) stays in the operator's own env, and `deploy:check` refuses it on a host.
- **Planned**: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_MESSAGING_SERVICE_SID` (app,
  COMMS NT5, which also retires the CLI's Twilio token); `CLIENT_ADDRESS_HEADER` (app, required on
  both hosted targets, OPS8, the name its prompt suggests); `DELIVERY_SMOKE_ORIGIN`,
  `DELIVERY_SMOKE_SUPABASE_URL`, `DELIVERY_SMOKE_SERVICE_ROLE_KEY`, `DELIVERY_SMOKE_INBOX`,
  `DELIVERY_SMOKE_PHONE` and `DELIVERY_SMOKE_DISPATCH_SECRET` (tooling, the operator's own shell,
  COMMS CD2). Each sits commented in `.env.example`'s Planned block, naming its work order, and
  moves to the lists above in the change that builds it.

```env
# Application
DENO_ENV=development   # unset = production; the dev tasks set development
APP_URL=http://localhost:3000   # defaults to http://localhost:$PORT
PORT=3000                       # dev server port; per-machine overrides go in the untracked .env.local

# The shared cache tier's Valkey server (Decision #757; §The shared tier):
# rediss://user:password@host:port, DigitalOcean Managed Caching in LON1 on the app's VPC, set once
# the app runs on more than one instance. Unset (or placeholder) is the default and changes nothing:
# the tier is Deno KV where `--unstable-kv` opens it (`deno task serve`), none on the `vite` dev
# server, and an in-process store on Node. Server-only: the URL carries the password.
SHARED_STORE_URL=XXXX-XXXX

# Supabase (Database & Auth)
SUPABASE_URL=XXXX-XXXX
# Optional: the origin a browser reaches Supabase on, when it differs from SUPABASE_URL. Every public
# storage URL (avatars, banners, listing covers) is built from it (`core/storage-url.ts`).
SUPABASE_PUBLIC_URL=XXXX-XXXX
SUPABASE_ANON_KEY=XXXX-XXXX
SUPABASE_SERVICE_ROLE_KEY=XXXX-XXXX
# Legacy HS256 JWT secret, server-only: verifies an HS256 access token (`core/access-token.ts`). A
# project on asymmetric keys (the local CLI stack) verifies against its JWKS and needs none.
SUPABASE_JWT_SECRET=XXXX-XXXX
# Operator tooling only; the app never reads them. `deno task auth:parity` (scripts/auth-parity.ts)
# GETs the hosted project's auth config from the Management API (§Authentication & Identity,
# "Hosted auth runbook"). The ref is the project's 20-letter id. The token is a PERSONAL access token
# that acts as its owner on every project they can reach: an operator's `.env.local` only, never
# `.env` and never a deployed app's secrets. The Supabase CLI reads the same variable.
SUPABASE_PROJECT_REF=XXXX-XXXX
SUPABASE_ACCESS_TOKEN=XXXX-XXXX

# Authentication (OAuth) — SIGN-IN only; GoTrue owns this and retains no API token
GOOGLE_CLIENT_ID=XXXX-XXXX
GOOGLE_CLIENT_SECRET=XXXX-XXXX
# Google One Tap (Decision #665) — PUBLIC: the web client id Google Identity Services prompts with
# on /login and /join, handed to the browser by those page handlers. It must be a client whose ID
# tokens GoTrue's Google provider accepts (the client above, or one listed among its client ids),
# with the app origin among its Authorized JavaScript origins. Unset, the placeholder, stub auth or
# USE_MOCKS: no prompt, and /api/auth/oauth/one-tap answers 404.
GOOGLE_ONE_TAP_CLIENT_ID=XXXX-XXXX

# Bot mitigation — Cloudflare Turnstile (Decision #447). Cloudflare's published always-pass TEST
# keys, not credentials; outside DENO_ENV=development the app treats them as absent. The site key is
# public (served by a route); the secret is server-only, and GoTrue reads the same value as
# SUPABASE_AUTH_CAPTCHA_SECRET through supabase/config.toml [auth.captcha].
TURNSTILE_SITE_KEY=1x00000000000000000000AA
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
SUPABASE_AUTH_CAPTCHA_SECRET=1x0000000000000000000000000000000AA

# Outbound email and Web Push (the two callouts above): off until each has its keys.
RESEND_API_KEY=XXXX-XXXX
MAIL_FROM=XXXX-XXXX
MAIL_FROM_INVITES=XXXX-XXXX      # optional: the sender of mail to someone with no account
RESEND_WEBHOOK_SECRET=XXXX-XXXX
VAPID_PUBLIC_KEY=XXXX-XXXX
VAPID_PRIVATE_KEY=XXXX-XXXX
VAPID_SUBJECT=XXXX-XXXX

# Integrations (connection OAuth) — a SEPARATE consent that stores a long-lived API grant.
# Never share a client or a token store with the sign-in credentials above.
# Calendar sync + conferencing; each provider ships DISABLED until its credentials exist.
GOOGLE_INTEGRATION_CLIENT_ID=XXXX-XXXX
GOOGLE_INTEGRATION_CLIENT_SECRET=XXXX-XXXX
MICROSOFT_INTEGRATION_CLIENT_ID=XXXX-XXXX
MICROSOFT_INTEGRATION_CLIENT_SECRET=XXXX-XXXX
# The Entra tenant in the Microsoft identity URLs. `common` takes work, school and personal accounts.
MICROSOFT_INTEGRATION_TENANT=common
ZOOM_CLIENT_ID=XXXX-XXXX
ZOOM_CLIENT_SECRET=XXXX-XXXX
ZOOM_WEBHOOK_SECRET=XXXX-XXXX
# Optional Twitch app (public reads only): with it a pasted Twitch room is accepted while scheduled,
# not only while live (Decision #700). Unset, live channels only.
TWITCH_CLIENT_ID=XXXX-XXXX
TWITCH_CLIENT_SECRET=XXXX-XXXX

# Storage connectors (asset management) — each is a SEPARATE consent from sign-in and from the
# calendar/conferencing grants above. Google Drive reuses GOOGLE_INTEGRATION_* (one client, two
# connections: `google_drive` for files beside `google`, Decision #394 (a) ruled in FL2); OneDrive /
# SharePoint reuses MICROSOFT_INTEGRATION_*
# (the same Entra app, consenting to `Files.Read.All`); the rest need their own app credentials.
# FRAMEIO_* is an Adobe Developer Console OAuth credential — the V4 API authorizes through Adobe IMS,
# and the legacy developer.frame.io app stops working on 2026-12-01 (Decision #313).
DROPBOX_CLIENT_ID=XXXX-XXXX
DROPBOX_CLIENT_SECRET=XXXX-XXXX
FRAMEIO_CLIENT_ID=XXXX-XXXX
FRAMEIO_CLIENT_SECRET=XXXX-XXXX
# S3 — the PLATFORM principal (Decision #314). It holds no bucket access of its own: it only signs
# sts:AssumeRole into a customer's role (AWS buckets; external id `projective-{connection id}`), so its
# IAM policy should allow sts:AssumeRole and nothing else. An S3-compatible endpoint (R2, B2, MinIO …)
# signs with its own key pair from integrations.connection_secrets instead. XXXX-XXXX = absent: AWS
# buckets answer `unavailable`. Endpoint / region / bucket / prefix / roleArn are NOT secrets and are
# stored per connection in integrations.user_connections.config, never here.
S3_ACCESS_KEY_ID=XXXX-XXXX
S3_SECRET_ACCESS_KEY=XXXX-XXXX
# Projective's own 12-digit AWS account id (not a secret): the principal a customer's role trust policy
# names, shown on the S3 credential form beside the connection's ExternalId. XXXX-XXXX = absent: the
# form says AWS buckets are off here, and S3-compatible endpoints still connect.
S3_PLATFORM_ACCOUNT_ID=XXXX-XXXX

# Link safety — a Google Web Risk API key (files/link-reputation.ts; Decision #340, ruling T5), read
# at call time, sent only in the x-goog-api-key header and never inlined; absent or the placeholder
# → no reputation lookup, so no link is ever `safe`: each reads `unscannable` and opens through /exit
# (Decision #624); production prints one boot warning. The scan's own guards still run. The lookup
# sends the full URL to Google (Decision #128).
LINK_SAFETY_API_KEY=XXXX-XXXX

# Discovery embeddings — Voyage AI voyage-4 (Decision #179). EMBEDDINGS_ENABLED is a boolean, default
# false like the gates below: off, discovery ranks heuristically and nothing calls Voyage. In
# development the Dev Context Switcher overrides it per browser (`pj.dev.embeddings`); production
# never reads that cookie. The key is a secret, server-only: a Voyage platform key (pa-…). Every call
# goes to https://api.voyageai.com, the disclosed processor, whatever the key looks like (Decision
# #340, ruling T5); VOYAGE_API_BASE names another host only to point at a mock. EMBEDDINGS_ENABLED
# stays false until Voyage's written no-training and retention terms are on file. `db:reset` leaves
# every vector empty — run `deno task embeddings:backfill` after it.
EMBEDDINGS_ENABLED=false
VOYAGE_API_KEY=XXXX-XXXX
# VOYAGE_API_BASE=https://api.voyageai.com

# Enterprise SSO (Decision #336, ruling S7 (b); IDENTITY SSO1). AUTH_SSO_ENABLED is a boolean gate,
# default false: off, /login and the sign-in dialog render no SSO panel and POST /api/auth/sso
# answers 404. It stays false until an identity provider can answer a domain (verified domains →
# SAML through GoTrue → JIT seats, Enterprise only; IDENTITY X1). In development the Dev Context
# Switcher overrides it per browser (`pj.dev.sso`); production never reads that cookie.
AUTH_SSO_ENABLED=false

# Stripe (Finance) — read only by packages/backend/core/stripe.ts; a value not shaped like its key
# (sk_/rk_, whsec_, pk_) counts as absent, so the placeholder degrades to "not connected here".
# A LIVE key (sk_live_/rk_live_) with DENO_ENV other than "production" stops the server at boot
# (assertStripeKeyAllowed, called from apps/web/main.ts). Locally, put test keys in .env.local only.
STRIPE_SECRET_KEY=XXXX-XXXX
STRIPE_WEBHOOK_SECRET=XXXX-XXXX
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=XXXX-XXXX
# The signing secret of the SECOND event destination, /api/finance/webhooks/stripe-v2 (Accounts v2 thin
# events). Absent → that endpoint answers 503 and v2 capability changes are picked up by account.updated.
STRIPE_THIN_WEBHOOK_SECRET=XXXX-XXXX
# The signing secret of the CONNECT event destination (events on connected accounts: account.updated
# and the payout.* events). It may share /api/finance/webhooks/stripe, which verifies against
# either secret (Decision #202). Absent → those deliveries are refused as unsigned.
STRIPE_CONNECT_WEBHOOK_SECRET=XXXX-XXXX
# Optional, read ONLY by `deno task stripe:preflight` (§Stripe 1.4, Decision #476), never by the server:
# a restricted key with Read on Webhook Endpoints / Event Destinations, Account, Balance and Connect
# accounts, and nothing else, so the runtime key keeps its least-privilege grants. Absent → the preflight
# reads with STRIPE_SECRET_KEY. Same mode as STRIPE_SECRET_KEY; a live one runs only under
# DENO_ENV=production.
STRIPE_PREFLIGHT_KEY=XXXX-XXXX
# Read ONLY by `deno task stripe:domains` (CK6): the comma-separated hosts registered as Stripe payment
# method domains, so the Express Checkout Element can show Apple Pay, Google Pay, Link and PayPal on them
# (apex, www and every staging host). Absent → the host of APP_URL. Not a secret.
STRIPE_PAYMENT_METHOD_DOMAINS=XXXX-XXXX
# Apple Pay's domain association file, served verbatim at
# /.well-known/apple-developer-merchantid-domain-association. Set it ONLY if a domain's Apple Pay status
# at Stripe asks for the file (`deno task stripe:domains` prints it); Stripe's current registration
# needs none. Not a secret. Absent or placeholder → the path answers 404.
STRIPE_APPLE_PAY_DOMAIN_ASSOCIATION=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/finance/cron/deposits,
# POST /api/finance/cron/payouts, POST /api/finance/cron/payout-schedules and
# POST /api/finance/cron/fx (the hourly FX feed); anything else — including an unset secret — gets a
# 404, so the endpoints do not advertise that they exist.
FINANCE_CRON_SECRET=XXXX-XXXX
# The hourly FX feed's provider (Decision #471; FBP DB17): Open Exchange Rates (Decision #573) on a paid
# plan, quoting the 12 display currencies against GBP, licensed for display and pricing use. Read by
# configuredFxFeed (services/finance/fx-feed.ts). FX_FEED_URL = https://openexchangerates.org/api/latest.json;
# FX_FEED_API_KEY = the App ID, sent only as `Authorization: Token <id>`, never in a URL or a log. Unset
# (or placeholder), or a URL that is not https, and each run records nothing and logs
# `feed_not_configured`. Both are required in production (`deploy:check`, Decision #573 (c)). The key
# is server-only.
FX_FEED_URL=XXXX-XXXX
FX_FEED_API_KEY=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/user/cron/erasures, which runs the
# account and freelancer-profile erasures that have come due (Decision #156); 404 otherwise.
ACCOUNT_CRON_SECRET=XXXX-XXXX
# The erasure tombstones' off-database copy (IDENTITY ERA4, Decisions #610 (B), #631): the erasure sweep
# PUTs each completed erasure's tombstone (subject id, scope, time) to an S3-compatible bucket outside
# the Supabase project, for the restore replay (§Backups, restores and the erasure replay). Read by
# tombstoneBucketConfig (services/user/erasure-tombstone-bucket.ts). BUCKET_URL is the path-style
# https://<endpoint>/<bucket>; REGION is the signing region (`auto` when unset). The key pair is
# PUT-only on that bucket, which keeps versions or a retention lock. Unset (or placeholder), nothing is
# sent and the tombstones wait, reported `pending`. Optional in `deploy:check` until the owner rules
# (Decision #631 flag (f)). Server-only.
ERASURE_TOMBSTONE_BUCKET_URL=XXXX-XXXX
ERASURE_TOMBSTONE_REGION=auto
ERASURE_TOMBSTONE_ACCESS_KEY_ID=XXXX-XXXX
ERASURE_TOMBSTONE_SECRET_ACCESS_KEY=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/scheduling/cron/horizon, which
# recompiles availability presets running short of their occurrence horizon (Decision #217); 404 otherwise.
SCHEDULING_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/contact/cron/attachments, which
# deletes /contact attachments nobody sent (Decision #276); 404 otherwise.
CONTACT_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) the scheduler presents to POST /api/integrations/cron/* (refresh,
# channels, rooms, sync), which act at third parties with stored credentials; 404 otherwise.
INTEGRATIONS_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of the notification dispatcher (Decision #344 (a)): the comms.notifications
# trigger posts to POST /api/comms/dispatch with it, and the comms-dispatch-sweep job calls
# POST /api/comms/cron/dispatch with it; 404 otherwise. Unset, the dispatcher counts as not running.
# A key derived from it signs the stop and wrong-recipient links of an invitation email (#753), so
# unset, no invitation email is sent.
COMMS_DISPATCH_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of the alert sweep (MR4, Decision #461): the ops-deliver-alerts job calls
# POST /api/ops/cron/alerts with it, and the files-soft-delete-purge job POST /api/files/cron/purge
# (PROJECTS FL1, Decision #564); 404 otherwise.
OPS_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of the embedding backfill (COMMS SR2): the search-embeddings-backfill job
# calls POST /api/search/cron/embeddings with it hourly; 404 otherwise. A no-op while embeddings are off.
SEARCH_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of Tier 3's drain (T&S SN6): the moderation-drain job calls
# POST /api/ops/cron/moderation with it every minute; 404 otherwise. Scores nothing while
# MODERATION_BACKEND_LIVE is off.
MODERATION_CRON_SECRET=XXXX-XXXX
# Bearer token (≥ 32 characters) of the legal jobs: legal-issue-deeds presents it to POST
# /api/legal/cron/deeds (LEGAL LG4, Decision #643), and legal-audit-packs to POST /api/legal/cron/audit-packs
# (LEGAL LG5). 404 otherwise.
LEGAL_CRON_SECRET=XXXX-XXXX
# The platform's Ed25519 private key that signs every transfer record (Decision #530 (c)): base64 PKCS#8,
# a PEM PRIVATE KEY block or the bare 32-byte seed. The owner generates it (.env.example has a one-line
# generator) and keeps it in each environment's secrets; no agent sees it. Its key id is the first 16 hex
# of SHA-256 of its raw public key, and every record keeps the public key it was signed with, so rotating
# it is safe; GET /api/legal/transfer-keys publishes them all. Unset (or placeholder), the job issues
# nothing and reports signing_key_missing. Required in production (deploy:check). Server-only.
LEGAL_DEED_SIGNING_KEY=XXXX-XXXX
# The platform's Ed25519 private key for purchased code (MARKETPLACE SC9 phase 6, Decision #656): it
# signs each registry package's LICENCE.projective.json and every /api/licences/verify verdict. Base64
# PKCS#8, a PEM PRIVATE KEY block or the bare 32-byte seed; kept apart from LEGAL_DEED_SIGNING_KEY so
# each rotates alone. GET /api/licences/keys publishes its public half. Unset (or placeholder), the
# registry and the gateway answer 503 and a kit continues unverified. Rotating it changes every
# package's bytes, so a buyer's lockfile then needs a fresh install. Server-only.
LICENCE_SIGNING_KEY=XXXX-XXXX
# Where money, job and webhook alerts go (Decision #461 (A); OPS5): an incoming-webhook URL taking
# Slack-compatible JSON ({ "text": … }; https://, or a localhost receiver in development) and one address
# for the email digest (through RESEND_API_KEY + MAIL_FROM); the in-app operator notice needs no key.
# Unset, that channel is off and its alerts wait pending. Figures, short ids and a /admin/ledger link
# only; the receiver's data-processing terms are the owner's (#461 (d)). Required in production.
OPS_ALERT_WEBHOOK_URL=XXXX-XXXX
OPS_ALERT_EMAIL=XXXX-XXXX
# Bearer token (≥ 32 characters) an outside uptime monitor sends to GET /api/ops/health every 5 minutes
# (OPS5, §Alerting & health): 200 {ok:true} or 503 {ok:false}; 404 otherwise. App-only, NOT a Vault
# secret (nothing in the database reads it). Required in production, optional elsewhere.
OPS_HEALTH_TOKEN=XXXX-XXXX
# Bearer token (≥ 32 characters) of the files jobs: files-av-rescan calls POST /api/files/cron/av-rescan
# with it daily (T&S SN1, AV-3) and files-upload-sweep POST /api/files/cron/upload-sweep hourly (SN2,
# V6); 404 otherwise. Required hosted.
FILES_CRON_SECRET=XXXX-XXXX
# The safety node (Projective-Safety, Decision #345; §Storage Lifecycle step 2). MALWARE_SCAN_LIVE
# switches the upload malware scan on; it needs SAFETY_NODE_URL (the node's origin: the private link's
# https origin hosted, http://127.0.0.1:8443 locally) and SAFETY_NODE_TOKEN (its bearer, ≥ 32
# characters). The placeholder or an ill-shaped value counts as absent. Fails closed: gate on and no
# answer → 503, the row pending_upload; gate off in production → 503, the object kept in quarantine;
# gate off in development → skipped with one log line (Decision #621 (A)). Each hosted target declares
# the gate (deploy/release-gates.json).
MALWARE_SCAN_LIVE=false
# HASH_MATCH_LIVE switches on the known-image hash match (T&S H1, Decision #731; Decision #340, ruling
# T5 ⚖️; §Content moderation): every picture an upload admits, in both zones, is matched before it
# leaves quarantine, and a match is held for preservation. Keep it false: counsel names the provider,
# the reporting body and who may open held material first, and only the `none` matcher is wired. Off,
# the matcher is never called and no picture or hash leaves the platform. Each hosted target declares
# it false (deploy/release-gates.json).
HASH_MATCH_LIVE=false
# MODERATION_BACKEND_LIVE switches on the publication gate on the same node (T&S SN3; §Content
# moderation): every picture bound for a public surface is screened by NudeNet and OCR first. Fails
# closed: gate on and no answer → 503; gate off in production → 503, nothing published unscreened;
# gate off in development → published unscreened with one log line. Each hosted target declares it.
# It also switches on Tier 3 (T&S SN6): off, the drain scores nothing and queued messages wait.
MODERATION_BACKEND_LIVE=false
SAFETY_NODE_URL=XXXX-XXXX
SAFETY_NODE_TOKEN=XXXX-XXXX
# HOSTED_MODERATION_LIVE switches on Sightengine, the hosted classifier (T&S SN4; §Content moderation;
# EPI §3.4, §6.3), a sub-processor sent Glass Front material only: violence and hate symbols in every
# picture the node passed, hate, abuse and threats in public copy before it is saved. Fails closed: gate
# on and no answer → 503; gate off in production → 503, nothing published or saved unscreened; gate off
# in development → let through with one log line. Stays false until a human signs its data-processing
# terms. SIGHTENGINE_API_USER is the account's numeric API user, SIGHTENGINE_API_SECRET its secret
# (≥ 16 characters); the placeholder or an ill-shaped value counts as absent. Each hosted target
# declares the gate (deploy/release-gates.json).
HOSTED_MODERATION_LIVE=false
SIGHTENGINE_API_USER=XXXX-XXXX
SIGHTENGINE_API_SECRET=XXXX-XXXX
# Scheduled jobs (§Scheduled jobs, Decision #203) — these are SUPABASE VAULT secrets, not app env keys.
# pg_net reads them inside the database to call the routes above. `deno task cron:vault` sets them per
# environment, taking the names from the job registry: `--env-file .env.<name>` writes a hosted
# project's from that gitignored file (the env its app host receives), connecting through
# CRON_VAULT_DB_URL and CRON_VAULT_DB_CA in `--operator-file .env.<name>.operator` (operator tooling
# the app never reads, never in a host's env), and `--check` proves each equals the file
# (§Scheduled jobs, Environments). Never in a migration or a seed. Until they exist, each http job
# skips and logs instead of running.
#   CRON_APP_URL         the origin the DATABASE reaches the app on (public APP_URL when hosted;
#                        http://host.docker.internal:<PORT> locally)
#   FINANCE_CRON_SECRET  the same value as the env key above
#   ACCOUNT_CRON_SECRET  the same value as the env key above
#   SCHEDULING_CRON_SECRET  the same value as the env key above
#   CONTACT_CRON_SECRET  the same value as the env key above
#   INTEGRATIONS_CRON_SECRET  the same value as the env key above
#   COMMS_DISPATCH_SECRET  the same value as the env key above (read by the dispatch trigger too)
#   OPS_CRON_SECRET  the same value as the env key above
#   SEARCH_CRON_SECRET  the same value as the env key above
#   FILES_CRON_SECRET  the same value as the env key above
#   LEGAL_CRON_SECRET  the same value as the env key above
#   MODERATION_CRON_SECRET  the same value as the env key above
# Optional, development only: stripe-mock origin; ignored for live keys and under DENO_ENV=production
# STRIPE_API_BASE=http://localhost:12111
# Optional, development only (Decision #691): offer Settings → Verification's mock completions even
# with a usable test key. They are offered anyway when no key is usable; never under production.
# STRIPE_MOCK_MODE=true

# Security
# The token vault's key-encryption key: 32 bytes as 64 hex characters (§Asset Management → The token
# vault). The server refuses to boot with a missing, placeholder or short key while
# INTEGRATIONS_BACKEND_LIVE is on, in production too. Never just change it: rotate it with the
# runbook (§The token vault), which re-seals every row onto the new key.
ENCRYPTION_KEY=XXXX-XXXX
# The key being rotated out (OPERATIONS CFG2), set only while integrations-rewrap-secrets re-seals
# the vault onto ENCRYPTION_KEY. Rows under it still open; remove it once the census shows none.
# Boot refuses one that is malformed, equal to ENCRYPTION_KEY, or sharing its key_id.
ENCRYPTION_KEY_PREVIOUS=XXXX-XXXX

# The master switch over every gate below, one-way: true = no database (`deno task dev:mock`); each
# gated domain serves its fixture road and every other one its 503. mocks/registry.ts says which.
USE_MOCKS=false

# Backend live gates — booleans, default false. Each flips the sub-features it covers from their
# fixtures to their live Supabase path (packages/backend/mocks/registry.ts lists them per domain;
# some domains have no gate and are always live). They are separate switches on purpose: a half-wired query, a
# half-wired money mutation and a half-wired outbound call carrying someone else's token are three
# different kinds of accident.
AUTH_BACKEND_LIVE=false
EXPLORE_BACKEND_LIVE=false
NEWSLETTER_BACKEND_LIVE=false
PROJECTS_BACKEND_LIVE=false
MESSAGING_BACKEND_LIVE=false
CATALOGUE_BACKEND_LIVE=false
LOGGING_BACKEND_LIVE=false
# Money: the kill switch (services/finance/money-gate.ts). Off, every user-initiated money write (a
# project's settlement steps that move money included, #734) and every Stripe rail answers 503 before
# any door; the rails also need the Stripe keys. Reads stay live.
FINANCE_BACKEND_LIVE=false
# (No WORKSPACE_BACKEND_LIVE: the Teams & Businesses console is live-only since 2026-09-28, like the
# profile — there is no fixture branch left for a gate to choose.)
FILES_BACKEND_LIVE=false
INTEGRATIONS_BACKEND_LIVE=false
# Platform-authored content — the help centre, the changelog, Projective's articles (Decision #274).
# Off, each answers from its Zod-validated content source through the same row parse and mapping the
# live read uses (the source is also what `deno task db:editorial:generate` writes into the seed
# migrations), so turning it on changes where the rows are read from, not what they say.
EDITORIAL_BACKEND_LIVE=false
# User-generated community activity — helpfulness votes and the feedback board (Decision #274). A
# write surface open to signed-out visitors; off, development answers fixtures and writes nothing;
# production refuses (503). The newsletter, also in `community`, keeps NEWSLETTER_BACKEND_LIVE.
# Both schemas must be in
# supabase/config.toml [api].schemas (then `supabase stop && supabase start`) or a hosted project's
# Exposed schemas before either gate, or the newsletter's live path, can reach them.
COMMUNITY_BACKEND_LIVE=false
# The /contact intake (Decision #276): ops.contact_requests through ops.submit_contact_request, and
# attachments through the quarantine pipeline into the private `contact` bucket. Off, development
# answers a receipt and stores nothing; PRODUCTION REFUSES (503) rather than acknowledge a message
# nobody will read — set it in every deployed environment.
CONTACT_BACKEND_LIVE=false
```
