# Routing & Folder Conventions (`apps/web`)

> Companion to [`SYSTEM_ARCHITECTURE.md`](SYSTEM_ARCHITECTURE.md) §2 and to
> [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) §Sitemap. It documents the file-based routes under
> `apps/web/routes/`. **This file is the index** and holds the conventions; the route tables are in the
> parts below.

| Section | File |
| :-- | :-- |
| Route groups · Special files · Reserved-handle precedence · A GET writes nothing · Thin controllers · Feature folders & islands · Aliases | this file |
| Dynamic segments: every signed-in page | [routes-app](routing/routes-app.md) |
| Dynamic segments: public, auth, profile and standalone pages | [routes-public](routing/routes-public.md) |
| Global routing rules (canonical link shapes, query state, redirects) | [link-shapes](routing/link-shapes.md) |
| Auth, profile and media, settings, Saved | [api-account](routing/api-account.md) |
| Help, newsletter, feedback, public metrics, reviews | [api-public](routing/api-public.md) |
| Teams and businesses | [api-workspaces](routing/api-workspaces.md) |
| Messaging, hiring handshake, links, notifications | [api-messaging](routing/api-messaging.md) |
| Projects, stage settlement | [api-projects](routing/api-projects.md) |
| Scheduling, sessions, booking | [api-scheduling](routing/api-scheduling.md) |
| Operator desks | [api-operator](routing/api-operator.md) |

## Route groups (URL-transparent)

Parenthesized folders group routes **without** adding a URL segment:

| Group | Purpose | Auth |
| :-- | :-- | :-- |
| `routes/(public)/` | Marketing + auth (landing, about, explore, help, view, login/join/…) | none |
| `routes/(public)/(auth)/` | Auth screens `/join` · `/login` · `/verify` · `/verify/confirm` · `/forgot-password`, rendered bare in their own full-window chrome (`AUTH_PATHS` in `(public)/_layout.tsx`) | **inverse guard** (a valid session is sent on, §Special files) |
| `routes/(dashboard)/` | Authenticated app (home, projects, businesses, teams, messages, wallet, settings, services, …) | **guarded** |
| `routes/[handle]/` | Public profile namespace — users, teams, corporations by `@handle`. Every top-level segment the other groups serve is a reserved handle (the namespace guard, §Reserved-handle precedence) | none |
| `routes/(standalone)/` | Shell-free pages — the file inspector (`/inspect/:fileSlug`), a guest's invitation (`/rsvp/:token`), an invitation email's stop and wrong-recipient pages (`/mail/stop`, `/mail/wrong-recipient`, Decision #753) and the outbound-link interstitial (`/exit`, Decision #682). **No `_layout.tsx`**: only `_app.tsx` wraps them (tokens, a11y, DevMount), so no `UserShell`/`GuestShell` renders (Decision #161(C)) | none (session renewed) |

## Special files

- `routes/_app.tsx` — root `<html>` shell + pre-paint theme + corner-curve app frame. It writes the
  `<head>` from request state: `state.title`, `state.description`, and — for a public page whose
  handler called `applyPageMeta(ctx.state, pageMeta({…, origin: ctx.url.origin}))`
  (`features/marketing/core/seo.ts`) — `state.meta`'s canonical link, robots, Open Graph block and
  Twitter card. Structured data is not head state: a page renders `<JsonLd graph={…} />`
  (`features/marketing/components/JsonLd.tsx`).
- `routes/_middleware.ts` — global security headers (no auth).
- `/api/*` — **served by the Hono layer** (`apps/web/features/http/core/`, Decision #756 (C)(2),
  RT5) over the same handler files and the same `_middleware.ts` chain. The layer is mounted in
  `main.ts` after `trailingSlashes()` and before Fresh's file router, and `HONO_API_PREFIXES`
  (`api-prefixes.ts`) is `["/api/"]`, so Fresh's router serves no `routes/api` file. The chain is
  `routes/_middleware.ts`, then each `routes/api/**/_middleware.ts` from the outside in. Every answer
  stays as Fresh gave it. A path no file answers goes on to Fresh's router untouched, so it gets
  today's answer. A method a file has no handler for is Fresh's 404. A thrown error reaches
  `routes/_error.tsx`. `route-table.ts` reads the file names as Fresh does: statics first, then a
  literal before a `[param]` before a `[...rest]`. `api-routing.contract.test.ts` holds that to
  Fresh's own router for every file, and `deno task api:parity` compares the two routers' answers on
  a dev server (the `x-projective-dev-api-router` header, honoured in development only). The handler
  files stay where they are.
- **Pages under a `PAGE_RENDERER=own` build** (Decision #756 (C)(3), RT9; the default build keeps
  Fresh's router): `apps/web/server.ts` serves them from the same `routes/` files through
  `@projective/render`, on the Hono app that serves `/api`. Each page runs the same `_middleware.ts`
  chain from the outside in, renders inside its layouts and `_app`, and `_error.tsx` answers an
  `HttpError`. The page table reads the file names as `route-table.ts` does, dot folders
  (`/.well-known/`) included. `page-routing.contract.test.ts` holds it to Fresh's own router, and
  `deno task page:parity` compares every page's answer from both builds. No URL changes.
- `routes/_error.tsx` — the root error route for every uncaught `HttpError` or exception. A 404
  renders "This page doesn’t exist", a 5xx renders "Something went wrong" and is recorded through
  `LogBackendService.recordServerError` (the console with its stack, plus an `ops.log_entries` row
  when `LOGGING_BACKEND_LIVE` is on). It renders inside `_app` only, with no group shell. Under
  `/api/*` it answers the JSON failure envelope `{ ok: false, message }` instead of a page.
- Telemetry beacons, all `POST`, guest-reachable, written to with `navigator.sendBeacon`:
  `/api/logs` (the logger's production `warn`/`error` batches), `/api/logs/vitals` (one page view's
  CLS · LCP · INP from the shell's `WebVitalsBridge`) and `/api/explore/events` (the
  `ImpressionTracker`'s `discovery.*` batches, and a service or product page's one `discovery.view`
  from `ListingViewBeacon`; a crawler or headless client is answered `202` with nothing stored). See
  SYSTEM_ARCHITECTURE §Discovery telemetry.
- `/api/explore/views` — `POST { id }`, SIGNED-IN only (a guest gets 401): the results drawer's
  in-place open, recorded as a view by a background beacon (`ExploreService.recordView`). A page a
  reader navigates to — `/view/[entity]`, `/[handle]/view/[item]`, `/[handle]` — records itself
  server-side instead. `/explore` renews a lapsed session in its handler (the `[handle]` model) because
  its Home feed is personalised. See SYSTEM_ARCHITECTURE §Discovery (Explore) services, Decision #178.
- **The discovery query contract (COMMS SR2, CAS S37).** `/explore` and `GET /api/explore/search`
  read their query through one door (`features/explore/core/explore-state.ts`
  `inspectExploreQuery`) into `ExploreParamsSchema`: `q` at most 512 characters; `sort` one of
  `best_match` · `recommended` · `rating` · `price_asc` · `newest`; `dir` `asc` or `desc`, read only
  where it reverses a field order's natural direction and otherwise read as absent (Decision #696);
  `category` a discovery category
  (`?type=` is its legacy alias); facets only under `EXPLORE_FACET_KEYS` (the ids the sidebar's
  facet lists declare), at most 20 values of at most 64 characters each, as repeated keys or comma
  lists; on the API only, `offset` 0–10,000 and `limit` 1–60. The page also carries `item` (the
  results drawer), `settings`, `feedback` and `utm_*` for their own owners. Anything else, and any
  value out of bounds, is corrected: `/explore` answers **308** to the canonical address (those
  carried keys kept), and the API answers **422** naming each key. The front page `/` still hands a
  search to `/explore` with its query (303, `front-page.ts`), and renders its Home in place for
  anything else, so a campaign link to it keeps its address. No other key reaches the search or `search.query_logs.filters_applied`.
  A search embeds its query within the caller's budget (30 query embeddings a minute, keyed by the
  signed-in user or the client address); past it the search ranks heuristically (development
  header `x-discovery-ranking-reason: client_budget`) and is never a 429.
- **A refinement is a same-document entry, and Back returns to it in place.** The results dashboard
  (`SearchDashboard`) pushes each search, facet and sort onto the history with `pushInPlaceEntry`
  (`features/explore/core/history-entry.ts`). The page's own entry is re-stamped `fClientNav: false`
  first and the pushed one carries `false`: the `?tkv=` recipe (Decision #95), without which the last
  Back reloaded `/explore`. `popstate` re-runs the search from the address, and the fetch drives the
  top progress line (Decision #672). Signed in, a move into or out of "All" is a real navigation,
  because the shell's filter lane exists only while a scope is picked.
- `routes/_middleware.ts` — stamps `isAuthenticated` / `userContext` on every request from the
  `sb-access-token` cookie only once it **verifies** (`session.ts` `resolveRequestViewer` →
  `AuthBackendService.verifyAccessToken`: signature against the project JWKS or the HS256
  `SUPABASE_JWT_SECRET`, expiry, `sub` + `aud: authenticated`; local, cached keys, Decision #205). A
  tampered or expired cookie is a guest here; it never renews.
- `routes/(dashboard)/_middleware.ts` — **auth guard**, three gates read from the token: (1) a
  verified access token passes; an invalid or expired one with a refresh cookie renews in place;
  with none it is cleared and sent (`302`) to `/login?redirectTo=`; unobtainable signing keys or an
  unreachable GoTrue answer `503` with the cookies kept. (2) **Onboarding bounce:** a federated
  sign-up with no `org.users_public` row yet is sent back (`302`) to `/join` to finish, and an
  enterprise owner with none (an account from before step 1.6 asked for the owner; its
  `user_metadata.objective` is `enterprise`) to `/join?complete=owner`
  (`resolveOnboardingBounce`, `features/auth/core/auth-routing.ts`). (2b) **Terms bounce:** an
  onboarded account whose token says `termsDue` (a material new version of the Terms or the Acceptable
  Use Policy is in effect and not yet accepted, Decision #446) is sent (`302`) to
  `/join?complete=terms&redirectTo=…` (`resolveTermsBounce`), after one renewal re-reads a stale
  claim. (3) **Who may see the page:** a
  restricted (13–17) account is sent `303` to `/home` from every `isRestrictedPath` surface, and
  `/teams*` is freelancer-only: a client, or an operator-mode account not acting as a team, is sent
  `303` to `/home?notice=teams-freelancer` (Decision #228 (A);
  `features/shell/core/restricted-surfaces.ts`). An unconfirmed email has no gate of its own:
  `enable_confirmations = true` means GoTrue issues no session before confirmation (#336, IDG §4).
- `routes/(public)/(auth)/_middleware.ts` — the **inverse guard**: a visitor with a VALID session on
  `/login` or `/join` is returned to their captured `redirectTo` (or `/home`) instead of being asked
  to authenticate again or walked back through onboarding. A tampered or expired cookie is not
  bounced, so no loop forms with the guard above (`safeRedirect` also refuses auth paths, and every
  `/api` door but the two download doors a signed-out navigation returns to,
  `/api/downloads/[entitlement]/[fileId]` and `/api/sessions/[slug]/files/[fileId]`; IDENTITY LOW1
  item 7).
  `/join?oauth=…` is exempt — the OAuth callback signs a NEW identity in and then sends them there
  to create their profile — and so are `/join?complete=owner`, where the dashboard guard sends a
  signed-in, profile-less enterprise owner, and `/join?complete=terms`, where it sends a person whose
  acceptance is due (Decision #446).
- `routes/(standalone)/_middleware.ts` — renews the session without redirecting (the
  `[handle]/_middleware.ts` model: `ensureSession`, then `accessToken`, `isAuthenticated` and a
  refreshed `userContext`, and the set/clear cookies appended to the response), so an expired access
  token does not read a signed-in viewer as anonymous. Never a guard: a guest and a share-link holder
  pass, and the page's own read decides what they see.
- `_layout.tsx` per group — shell chrome; `(dashboard)` mounts the dual-nav + Splitter. `(standalone)`
  deliberately has none — the only route group that renders no shell at all (Decision #161(C); its
  members are the inspector, `/rsvp` (#391), `/mail/*` (#753) and `/exit` (#682)).
- `(public)/_layout.tsx` resolves the public shell by auth state — `GuestShell` for a guest,
  `UserShell` for a signed-in visitor — with two path exemptions, checked in order:
  - `AUTH_PATHS` (`/join`, `/login`, `/forgot-password`, `/verify`, `/verify/confirm`) render bare;
    the auth screens own their full-window chrome.
  - `LANDING_PATHS` (`/features` alone — `/` is the Explore Home in the guest shell and sends a
    signed-in visitor to `/explore`, Decision #349) render in **`LandingShell`**
    (`features/landing/components/LandingShell.tsx`) for guests **and** signed-in visitors alike —
    never a redirect; `/home` is untouched (Decision #284 (8)). The shell is the landing's
    off-system canvas (`.lp-root`, Decision #280): a skip link to `#main-content`
    (`PAGE_CANVAS_MAIN_ID`, Decision #285 (C)), its own header bar (the "Main" links, the theme
    control, then "Sign in" + "Get started" for a guest or "Open app" → `/home` for a signed-in
    visitor; below 768px a menu sheet), the `<main id="main-content">`, and the unchanged
    `PublicFooter` (Decision #13) rendered after `.lp-root`, outside it (#285 (B)). Also mounted for
    these paths, outside `.lp-root`, for a signed-in visitor only: `LazyChatHost`
    (`features/landing/islands/`), which renders nothing and loads the global `ChatPopoutHost` only
    once the tab has a floating chat open (its `sessionStorage` state, or `openPopout` on the page),
    so a chat opened elsewhere stays open on the landing without the host's weight on every landing
    view (Decision #286 (A)). No ticket host is mounted: the landing routes strip a `?tkv=` on the
    server with a `303` before they render (below). **Not mounted** there, against the
    shell a path would otherwise get: `SiteHeader` and its search, `ShareHost` and the guest aside
    (GuestShell); the sidebar, middle nav, `NavSearchBar`, bottom nav, `ShareHost`,
    `SettingsModalHost` (so `?settings=` opens nothing on `/`) and `MilestoneCelebration`
    (UserShell). The bar's links are the ones whose destination exists
    (`features/landing/core/header.ts`): "How it works" (`/features#demo`), "Explore" (from
    1024px), "Pricing" (`/features#pricing`) and, since L5, "Features" (`/features`); the anchors
    are written with their page (Decision #349 moved the sections off `/`), so they work from any
    page, and the link to the page being viewed carries `aria-current="page"` (on `/features`,
    "Features"; on `/`, none).

## Reserved-handle precedence

Static routes win over `[handle]`. `/about`, `/explore`, `/login`, `/help/*`, `/view/*`, `/share/*`
resolve to their `(public)` routes and `/inspect/*`, `/rsvp/*`, `/mail/*` and `/exit` to their `(standalone)`
routes; anything else falls through to `/:handle`.

**`files` and `share` are both in the denylist**, and each is there for a different reason, which is
why the denylist is not merely a duplicate of the route table:

- **`files`** has no `(public)` route at all — `/files` lives under `(dashboard)`, so a signed-out
  visitor asking for `/files` never meets a static route and would otherwise fall through to
  `/:handle` and be answered with a fabricated profile for a word that is a section of the product.
  The denylist is what makes that a 404 instead.
- **`share`** does have a static route, so precedence already covers `/share/abc`. It is denied
  anyway because precedence protects the PATH, not the NAME: without the entry, `@share` remains
  claimable as a handle, and a handle that shadows the one route on the platform that hands out read
  access to private files is a phishing primitive rather than a routing curiosity.
- **`exit`** (Decision #128) is denied for the same reason as `share`: `/exit` is the page that
  vouches for leaving the platform, and an `@exit` profile would borrow that voice.
- **`workspace` under `/legal`** (Decision #270) is a reserved LEGAL segment rather than a handle:
  `/legal/workspace/*` is the signed-in IP workspace, so `LEGAL_RESERVED_SLUGS`
  (`@projective/types/content/legal.ts`) keeps it out of the document slugs — `isLegalSlug` refuses it
  and the document resolver answers it with a `404` — even though the static route already outranks
  `[slug]`. `verify` is reserved the same way for the public check of a transfer record (`/legal/verify`,
  LEGAL LG4, Decision #643), and `notice` for the copyright notice form (`/legal/notice`, MARKETPLACE SC8,
  Decision #496 (D)). `legal` itself was already a reserved handle.
- **`inspect`** (Decision #161(G)) is denied for both reasons at once: `/inspect/:fileSlug` opens
  private files, so an `@inspect` profile would borrow its voice the way `@share` would; and a bare
  `/inspect` (no id) meets no static route and falls through to `/:handle`, which the denylist turns
  into a 404. It is listed in `RESERVED_HANDLES` and `org.fn_is_reserved_handle`.
- **`rsvp`** (Decision #391): `/rsvp/:token` is a guest's capability address, so an `@rsvp` profile
  would borrow its voice, and a bare `/rsvp` would fall through to `/:handle`. It is listed in
  `RESERVED_HANDLES` and `org.fn_is_reserved_handle`.
- **`changelog`**, **`feedback`** and **`features`** (the public-routes build, 2026-10-17) are
  denied ahead of their routes. `/changelog` and `/feedback` are public editorial surfaces that
  speak for the platform — an `@changelog` or `@feedback` profile would borrow that voice the way
  `@share` would borrow the share route's — and `/features` is the landing track's feature
  catalogue. `/changelog` (P5) and `/feedback` (P7) now have their routes; `/features` has none until
  the landing track lands it, so a bare request meets no static route and falls through to
  `/:handle`, which the denylist turns into a 404 rather than a fabricated profile. All three are in
  `RESERVED_HANDLES` and `org.fn_is_reserved_handle` (pinned by
  `supabase/probes/reserved_handles.sql` as well as the contract test).
- **`newsletter`** (PRD-E11, Decision #480): `/newsletter/confirm` and `/newsletter/unsubscribe` take
  a mailed link's token, so an `@newsletter` profile would borrow the list's voice the way `@rsvp`
  would borrow the invitation's. CD1 reserved it with its routes, among the route words of
  `RESERVED_HANDLES` and `org.fn_is_reserved_handle` (pinned by `reserved_handles.sql` too).
- **`mail`** (PJ-17, Decision #753): `/mail/stop` and `/mail/wrong-recipient` take an invitation
  email's signed link, so an `@mail` profile would borrow their voice. Held since the sign-up form's
  old list (#257 flag (d)), it moved from `PLANNED_SEGMENTS` to the route words of
  `RESERVED_HANDLES` with its routes; `org.fn_is_reserved_handle` already listed it.
- **`robots.txt`** and **`sitemap.xml`** were reserved before they were served; since P8 (Decision
  #279) they are routes of their own (`(public)/robots.txt.ts`, `(public)/sitemap.xml.ts`), and the
  namespace guard below counts them as the top-level segments they are.

- **Planned segments** (`PLANNED_SEGMENTS` in `@projective/types/profile`, Decision #444 flag (c),
  ruled 2026-11-18) are reserved before any route file exists, because the namespace guard below
  sees only `apps/web/routes/`. `reserved.ts` gives each word's source. There are four sources:
  - **Sitemap rows with no file:** `analytics`, `connections`, `disputes` and `reset`, from the
    PRODUCT_SPEC §Sitemap rows with no route file.
  - **Paths served outside the routes tree:** `vendor` (`/vendor/<lib>/<version>/…`,
    `vendorAssets()`, #161) and `email` (`static/email/`).
  - **The sign-up form's old list:** `root`, `support`, `projective` and `www` (#257 flag (d);
    `mail` has had its route since #753). That form now reads `RESERVED_HANDLES` and keeps no list
    of its own.
  - **Speculative words:** 57 of them. They are platform voices (`security`, `trust`, `staff`, …),
    plausible surfaces (`docs`, `developers`, `integrations`, `marketplace`, …), infrastructure and
    sign-in paths (`auth`, `sso`, `webhooks`, …) and placeholder words (`null`, `guest`, …).

  When a planned word's route ships, the contract test asks for it to move out of
  `PLANNED_SEGMENTS`, because the route now reserves it.

All are enforced through the one SSOT guard (`isReservedHandle`) and its SQL twin
`org.fn_is_reserved_handle` (pinned by `workspace.contract.test.ts`), so a future "claim your
handle" flow validating against it inherits every entry without knowing why any is listed. Every
door that mints a handle reads it:

- the team, business and enterprise create doors and the username change, through
  `org.fn_handle_refusal`;
- both doors that mint a person (the GoTrue sign-up trigger and `complete_onboarding`), through
  `public.provision_user_profile`;
- `/api/auth/join` and the sign-up form, through `IndividualJoinSchema` and `usernameError`, which
  both say `USERNAME_RESERVED`.

Both doors that mint a person also ask the whole namespace through `org.fn_handle_taken`, under the
create doors' per-handle lock. A handle any person (in any case), team, business or enterprise
holds, or one released in the last 90 days, is taken (PRD-C25). The refusal stays the generic
`JOIN_REFUSED` / `ONBOARDING_REFUSED`, so sign-up is no oracle for who holds a handle. Only the
shape still differs: a person's username keeps `USERNAME_RE` (which allows `.`, `_` and capitals),
while the rest of the namespace keeps its stricter pattern. The owner left that for a later
decision (2026-11-18).

**The namespace guard (Teams P1).** Every top-level URL segment `apps/web/routes/` serves — route
groups `(…)` descended (they add no segment), `[params]`, `_`-prefixed files and `index` skipped, as
are files that are no route module (`*.test.*`, `*.spec.*`, `*.d.ts`) and `.`-prefixed entries
(`.well-known`, which no handle can spell: every handle starts with a letter or digit); a dotted route module claims
its whole stem (`feed.xml.ts` → `feed.xml`, as `robots.txt` and `sitemap.xml` are reserved) — must
be a reserved handle. `workspace.contract.test.ts` enumerates the routes tree and fails, naming the
segment, when one is missing from `RESERVED_HANDLES`; the same test pins `RESERVED_HANDLES` to
`org.fn_is_reserved_handle`, so **a new top-level route is reserved in both in the same change**
(`reference/pr-checklist.md`). Its first run found `invite` (`/invite/:token`, Decision #145) and
`saved` (`/saved`, Decision #180) unreserved — both are now in the two lists — so nobody can claim
`@saved` and shadow the page by name.

## A GET writes nothing (PRD-C11)

A page or a `GET` endpoint is fetched by more than the person reading it: a prefetch, a link
unfurler or mail scanner, a retry, and a cross-site top-level navigation, which carries the
`SameSite=Lax` session cookie. So a `GET` never changes what the person will see. A write the person
causes is their `POST`, behind the origin guard (`utils/csrf.ts`). Page routes, `features/*/routes`
screens and the loaders they reach on every render are pinned by `apps/web/utils/get-side-effects.test.ts`.

**Moved behind a POST.**

| Was | Now |
| :-- | :-- |
| A project room's read mark (none existed; PRD-E13) | The project chat island's `POST /api/projects/messages/read`, once the room or project DM has painted in a visible tab (PROJECTS CH3) |
| `/messages/:id` rendering → `comms.mark_dm_read` | The chat island's `POST /api/messaging/conversations/[id]/read`, once the thread has painted in a visible tab (SAC3) |
| `GET /api/user/emails/verify` → `org.confirm_user_email` | The `GET` forwards the token to `/settings/account?email-token=…`; the person's Confirm sends `POST /api/user/emails/verify` (SAC3) |
| `GET /api/auth/confirm` → GoTrue `verifyOtp` | `POST /api/auth/confirm` from `/verify/confirm` (#445) |
| `/meet/[roomSlug]` rendering → `scheduling.room_join` (#383, kept by #478 (a)) | The lobby's Join sends `POST /api/scheduling/rooms/[slug]/join`; the page and its poll read `scheduling.room_lobby`, which records nothing (#703, PRD-C30) |
| The checkout pages, `GET /api/checkout/session`, `GET /api/finance/escrow/quote` and the paid-revision quote → `finance.quote_fx_conversion` (PRD-C31) | They price through `finance.preview_fx_conversion`, which writes nothing, and show the figure as indicative. The person's commit `POST` (the checkout order, wallet funding, the card payment's begin, the paid revision) sends the figure it showed and locks the quote at exactly it in the same request as the charge, or refuses `price_changed` naming the new one (#730). Driven through the real quote doors by the FX gate in `get-side-effects.test.ts` and `CheckoutBackendService.test.ts` |

**Accepted GET telemetry.** These record that a request happened. Nothing the person acts on reads them back as state:

- **Search query log.** `/explore?q=…` and the first page of `GET /api/explore/search` →
  `search.fn_log_query` → `search.query_logs`.
- **Views.** `/[handle]`, `/[handle]/view/[item]` and `/view/[entity]` → `recordViewInBackground`
  (signed in only, fire-and-forget) → `search.record_view` (`org.recent_views` count,
  `search.user_affinity`). The affinity also orders the viewer's own "Because you viewed" rail.
- **Server errors.** A `5xx` rendered by `routes/_error.tsx` → `LogBackendService.recordServerError`
  → `ops.log_entries`.

**Accepted GET doors.** These are not telemetry, but nothing in the request decides what they write:

- **OAuth callbacks** (`/api/auth/callback`, `/api/integrations/callback`). The provider returns by
  `GET` and they spend a single-use code or state bound to the browser that started the flow.
  `/api/integrations/callback` spends a consent `state` only for the browser signed in as the
  person who opened it: the caller is a filter of the one `UPDATE` that spends it, so a signed-out
  or cross-site `GET` carrying someone else's state spends nothing (PRD-C32, #478 (e)).
- **Stripe Connect return** (`GET /api/finance/connect/return`, and `GET /api/finance/connect/status`
  with `?sync=1`). Stripe returns by `GET`. `finance.sync_payout_account` copies Stripe's own account
  state (`payout_ready`, KYB), never a value from the request.
- **Connected-drive reads** (`/files/drive/…`, `GET /api/files/{list,tree,drive-thumbnail}`,
  `GET /api/integrations/browse`). `integrations.fn_claim_connection_token` stamps `last_used_at`
  and refreshes an expiring provider token. This is operational bookkeeping.
- **Lazy materialisation.** These insert the row the read would compute anyway, idempotently. The
  week's proposal-allowance row (`finance.fn_current_allowance`) is written through
  `org.get_workspace_detail` on every `/teams/*` and `/catalogue*` render, and through
  `GET /api/user/allowance`. The default notification-preferences row is written by
  `/settings/notifications`, `GET /api/user/notifications` and `GET /api/settings/notifications`.

## Thin controllers / fat services

Routes only parse + validate + guard, then delegate. The handler → service → `page(data)` pattern is
shown in `projects/[projectSlug]/index.tsx`. Islands never fetch — data is hydrated via props
(SYSTEM_ARCHITECTURE §State Hydration).

## Feature folders & islands

Route controllers may grow into `apps/web/features/[group]/[sub]/` (per PRODUCT_SPEC §Directory
Structure); `routes/` then re-exports them. Islands live in a `features/**/islands/` folder and are
auto-discovered by `vite.config.ts` (`discoverFeatureIslands` → `islandSpecifiers`). Example:
`features/projects/islands/WorkloadGauge.island.tsx`. Path aliases: `@web/*`, `@features/*`,
`@ui/*`, `@projective/ui`, `@server/services/*` — never `../../../` across boundaries.

## Aliases in use

`@web/` → `apps/web/` (routes import `@web/utils/state.ts`, `@web/components/…`). Declared in the
root `deno.json` import map alongside `@features/`, `@ui/`, `@server/services/`.
