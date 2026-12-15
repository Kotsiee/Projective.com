# Backend services: the contract and the small services

The thin-frontend, fat-backend contract, the package layout, live against stub, and the services too small for a file of their own.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Backend Services (the Thin-Frontend / Fat-Backend contract)

This concretises §2's "Thin Routes, Fat Services." The system splits **transport** from **business
logic** along a hard line, with a symmetrical service on each side of the network boundary:

- **Thin frontend services** (client) — e.g. `apps/web/features/auth/core/AuthService.ts`. They
  gather inputs, manage local UI state (signals), and make one structured HTTP request per action to
  an internal `/api/*` route, returning a typed result. **No business logic, no DB, no `fetch`
  scattered through islands** — one module owns the endpoint map. Islands stay dumb (§2).
- **Thin routes** (`apps/web/routes/api/**`) — HTTP parse + Zod validation (schemas that will
  consolidate into `@projective/types`) + auth guarding + return-path sanitising only. They call a
  fat service and map its result to a `Response`; they hold **no** business decisions.
- **Fat backend services** — the **`@projective/backend`** package, imported app-side via the
  **`@server/services/*`** alias. They own business logic, encryption, DB transactions, session
  minting, and security policy, and are the **only** layer that touches the Supabase client. They
  are transport-agnostic: every method returns a **`ServiceResult<T>`** (`ok`, suggested HTTP
  `status`, `data`, `message`, field `errors`) that the thin route folds into its response — so a
  route, a cron job, or another service can all reuse the same method.

### `@projective/backend` layout

Follows the standard seven-folder shape; populated as needed:

- `core/env.ts` — the single, lazy, typed reader of the Environment Variable Contract (never throws
  at import; reads only the canonical contract names — the old `.env.development` aliases were
  renamed, Decision #11). It asks `Deno.env` on Deno until RT11, and `process.env` on Node.js.
- `core/supabase.ts` — on-demand client provisioning: `getUserClient(jwt)` (RLS-scoped, the default)
  vs `getServiceClient()` (service-role, RLS-bypassing, narrow/audited use only), gated by
  `isSupabaseConfigured()` / `isAuthBackendLive()`.
- `core/access-token.ts` — local access-token verification (`createAccessTokenVerifier`: JWKS or
  HS256 by `alg`, expiry, session claims, a cached JWKS), reached only through
  `AuthBackendService.verifyAccessToken` (Decision #205).
- `services/ServiceResult.ts` — the uniform result envelope + `ok()` / `fail()` builders.
- `services/<domain>/<Name>BackendService.ts` — the fat services. Reference implementations:
  `services/auth/AuthBackendService.ts` (mutating, session-bearing),
  `services/explore/ExploreBackendService.ts` (read-only discovery), and
  `services/newsletter/NewsletterBackendService.ts` (a minimal write — the public opt-in capture).

### Live vs stub, and the guard boundary

Fat services ship **stub-first**: each method returns the safe MVP outcome until the real Supabase /
GoTrue calls are implemented and verified, at which point the environment flips
**`AUTH_BACKEND_LIVE=true`** (default off) to enable the live paths. This keeps a half-wired query
from firing against a real project and keeps the app runnable without a backend. Input **guarding**
that depends on feature-local pure helpers (the DoB age-gate, password-required-unless-OAuth) stays
in the route per §2; it consolidates into `@projective/types` with the Zod schemas when that package
lands. Everything downstream of a validated request belongs to the service.

**A live gate never serves fixtures (PRD-B1, Decision #495).** The gate alone picks the road. With
it off, the fixture road answers in development (`dev:mock`, tests) and production refuses (LD4,
"Production never serves fixtures" below). With it on, a read answers from Postgres
under the caller's JWT or refuses: no access token (a guest, or a lapsed session not yet refreshed)
is a `401`, so `apiFetch` can renew and retry; a query that throws is a `503`; a row RLS withholds
is a `404`. A live failure never falls through to the fixture corpus, because that shows a real
person someone else's invented projects as their own. Writes keep the same rule: `401` without a
token, `502` on a thrown write, never the stub store. The projects domain carries this as
`ProjectBackendService`'s three-valued `liveRead` (`{ road: "off" }` · `live` · `refused`), and
`live-gate.test.ts` holds every public read and write to it. Messaging has carried the same rule
since CAS M24. A load-bearing query that fails must **throw** for this to work. Answering `null`
would turn a stopped database into a 404, so the shared resolvers in
`services/projects/live-support.ts` throw on a query error and answer `null` only for a miss.
Degrading to a **neutral** value (an empty list, `QUIET_NAV_ACTIVITY`, `{}` cooldowns) is not a
fixture and stays allowed for secondary lookups. Surfaces render the refusal. The projects lane
and `/projects` show the reason with Try again in place of "Nothing here yet"; the board shows the
same notice above its empty columns. A project's own lane says "This project can't be loaded" for
a `401` / `503` and keeps "Project not found" for a `404`. The project pages behind
`readProjectAccess` answer a failed read in place, with its own status and Sign in again or Try again, and keep the `project-not-found` redirect for a real miss (PRD-B8). A bearer PostgREST refuses as expired reads as a `401` on reads and writes alike (`services/projects/stale-bearer.ts`).

**Optimistic concurrency on project writes (DL S8; ST1, Decision #551).** A write made from a copy
of a row names the version that copy was read at, and a stale one is refused, never merged. A board
move carries the ticket's `updated_at` (`move_ticket`'s `p_expected_updated_at` → `PS409`). A setup
save (`PATCH | PUT /api/projects/:id`, the Details and stage-details forms) carries
`expectedUpdatedAt`, the `ProjectSetup.updatedAt` (`projects.projects.updated_at`) of the last copy
the server acknowledged. `projects.apply_write_batch`'s first op, `version`, locks the project row,
compares the two to the millisecond and advances the version in the save's own transaction, so a
stage-only save moves it too. A stale save is a `409` with `errors.form = "stale_write"` and
`details.current`. A save with no version is a `428`. The form keeps the owner's unsaved values on
screen, stops auto-saving and offers Reload, which replaces them with the server's copy. The stub
road applies the same `isStaleSetupWrite` rule. A stage created from the board, the timeline or the
lane (`create_stage`) overwrites nothing and carries no version; the ticket composer's
`commitTicketRow` is not yet versioned.

## Public metrics service (Decision #277)

The public site's live figures — money protected in escrow, stages delivered, the median time from
funding to approval and the published fees (`fees`: the commission brackets, the £1 minimum, the client
service fee and its cap, per currency), printed by `/about` and the landing page's live numbers —
come from one fat read: `services/marketing/PublicMetricsService.ts` → `ServiceResult<PublicMetrics>`
(Zod SSOT **`@projective/types/marketing`**), served raw to SSR and as `GET /api/public/metrics`
(thin, `defineReadRoute`, `public-metadata`). It calls ONE aggregate, `finance.public_metrics()`
(SECURITY DEFINER, service role only), which returns counts, per-currency sums and a median and
applies the publication threshold itself — `security.platform_params.public_metrics_min_n`, 10 when
the row is absent (the service logs the fallback) — each figure by its own count; the per-currency
parts reach only the service role; the service holds every figure to the same threshold again.
Escrow in several currencies is converted into the base currency through `FxService` (read-time,
finance-model.md §11) and withheld if any currency has no rate or a code is malformed; the published
total is floored to two significant figures, so two hourly reads never difference to one escrow.
Cached one hour in its own `ArcCache` (`core/cache.ts`) under the anonymous tenant — the answer is
the same for everyone; concurrent misses share one read; a failure is held 30 s, never cached for the
hour. The counted figures publish only from the live database on a server holding a live Stripe key
(Decision #733): on a test key, with none, or on the fixture road the service publishes the fee alone and
sets `testMoney`, so `/about` says the server runs on test payments rather than blaming the threshold.
Behind
**`FINANCE_BACKEND_LIVE`**; off, the same fold runs over an aggregate frozen from the seeded database
(`public-metrics-fixtures.ts`).

## Newsletter services

The public footer's "stay updated" capture is the third implementation of the contract, and the
smallest write: `NewsletterService` (client) → `POST /api/newsletter/subscribe` (thin) →
`services/newsletter/NewsletterBackendService.ts` (fat) → `ServiceResult<T>`. The subscribe shape is
the Zod SSOT at **`@projective/types/community`** (`NewsletterSubscribeSchema`; the old
`@projective/types/newsletter` path re-exports it), validated in three places without drift: the
client service (before the round-trip), the thin route (the request body), and the fat service
(defence in depth). A submission carries an optional **topic** (`general` by default, `changelog`
for the changelog's capture). Behind **`NEWSLETTER_BACKEND_LIVE`** (default off, gated by
`isNewsletterBackendLive()`) the service calls `community.subscribe_newsletter` with the service
role — the table's one writer, which adds a topic idempotently and, for an unsubscribed address,
only records a pending re-subscribe: the opt-out stays on record and in force until the confirm link
applies it (Decision #274); off, it stores nothing — in development it answers the same plan, and in
production it answers **503** ("Subscriptions can't be saved right now"), never a "you're on the list"
for a write it skipped (the contact intake's rule; Decision #279). An address is at most
254 characters at every layer, and a 429 carries `details.retryAt` and `Retry-After`. The
email-provider sync and the confirmation mail are still to come. The `NewsletterForm` island (with
optional `topic` / `source` props) is the only client touchpoint — it `fetch`es the route and never
reaches the service.

## Editorial & community services

Two schemas carry the public surfaces (Decision #274). **`editorial`** holds platform-authored
content — the help centre, the changelog, Projective's articles — authored as Zod-validated
TypeScript in `services/editorial/content/<surface>.ts` and emitted by
`deno task db:editorial:generate` into one category-5 migration per surface, so it exists in every
environment. `services/editorial/editorial-source.ts` is the one shared module: the
**`EDITORIAL_BACKEND_LIVE`** gate (`isEditorialBackendLive()`), `defineEditorialTable` (a table's
row schema, natural key and both mapping directions, `core/row-mapper.ts`) and `readEditorialTable`,
which reads the table through the anon client when live and otherwise pushes the same authored
records through the same row parse and mapping — so a fixture cannot drift from the database. A
table's `visible` predicate (drafts, future-dated releases, retractions) is applied to the mapped
records on both roads, and its SELECT policy states the same rule; the generator seeds every record
and never prunes, so content is retracted by hiding it, never by deleting its record. The sitemap
(`/sitemap.xml`) lists the three surfaces through the same services
(`HelpBackendService.snapshot`, `ChangelogBackendService.releases`,
`EditorialArticlesBackendService.listed`), so it names exactly the pages a reader can open, on
either road (Decision #279).
**`community`** holds what people do: the newsletter, helpfulness votes and the feedback board.
`services/community/community-source.ts` is its shared module: the **`COMMUNITY_BACKEND_LIVE`**
gate, `defineCommunityTable`, `readCommunityTable` (the caller's client live, declared fixtures
otherwise, both through one row parse) and `communityRpc` for the schema's definer doors. Surface
services are built on these by their own work orders; the newsletter keeps its own gate.
The feedback board's `services/community/FeedbackBackendService.ts` (Decision #272) is the first:
it reads as the caller (RLS decides who sees an idea under review), writes only through
the board's definer doors, and with the gate off runs the same code over a per-process fixture
store (`feedback-store.ts`) that mirrors every door — the seed's own sixteen ideas.

**The help centre (P2)** is the first surface on both. `services/editorial/HelpBackendService.ts`
reads `editorial.help_categories` / `help_articles` through `readEditorialTable`, organises them
into a library (`help-library.ts`: topics, reading order, neighbours, related reads, role columns,
the FAQ) and builds an in-memory search index (`help-search.ts`: folded terms, title > headings >
summary > category > body weighting, prefix matching and a one- or two-edit typo fallback, AND with
an OR fallback, sentence snippets and `[start, end)` highlight runs — pure, no search dependency),
cached five minutes and never cached on failure. `services/community/HelpFeedbackBackendService.ts`
writes "Was this helpful?" through the definer door `community.submit_help_feedback` as the caller
(their JWT when signed in, anon otherwise), behind per-process `SlidingWindowLimiter`s (10 per signed-in voter
per 10 minutes, 20 per guest address a minute) in front of the door's durable limits; with `COMMUNITY_BACKEND_LIVE` off it validates
and answers without storing. Routes: `/help/[...path]`, `GET /api/help/search`,
`POST /api/help/feedback` (ROUTING.md).

**Changelog (P5, Decision #278).** `services/editorial/ChangelogBackendService.ts` reads
`editorial.changelog_releases` through `readEditorialTable` (the table's `visible` predicate has
already dropped withdrawn and future-dated releases on either road) and orders, filters and pages
the whole table in TypeScript with the pure `changelog-feed.ts` (newest first by day then semver
precedence; a category filter matching ANY selected category; ten to a page; a release's
neighbours): `releases()`, `feed({ categories, page })` (404 past the last page) and
`release(version)` (one 404 for unknown, withdrawn or future). The routes `/changelog`,
`/changelog/[version]` and `/changelog/rss.xml` are thin controllers in `features/changelog/routes/`;
the RSS document is the pure `features/changelog/core/rss.ts`, every URL absolute on `siteOrigin`.
