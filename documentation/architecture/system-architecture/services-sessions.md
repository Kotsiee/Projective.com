# Backend services: sessions and Google OAuth

Session tokens, the silent refresh, Google sign-in and the account chooser.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Sessions & Google OAuth

- **Session cookies.** A successful sign-in (password grant, verified email OTP) returns the GoTrue
  tokens on the `ServiceResult.session` envelope — never in the JSON body. The route mints canonical
  HttpOnly cookies `sb-access-token` / `sb-refresh-token` (the names the `(dashboard)` middleware
  checks) via `apps/web/utils/auth-cookies.ts`, folded in by `toAuthResponse`. Islands `fetch` the
  route, the browser stores the cookies, and the island's `location.href` navigation is
  authenticated. Every builder takes the request (Decision #201). `Secure` is set in production,
  on an `https:` request, or when `X-Forwarded-Proto` reports `https` from a TLS-terminating
  proxy. Plain `http://localhost` stays insecure for development.
- **Session lifetime ("Keep me signed in").** `LoginSchema.remember` reaches
  `AuthBackendService.authenticate`, which stamps it on `SessionTokens.remember`. Remembered, the
  refresh cookie lives 30 days. Not remembered, it has no `Max-Age` and ends with the browser
  session, and an HttpOnly browser-session flag `pj_session_transient=1` is set beside it. A renewal
  leaves `remember` unset and inherits the flag, so the lifetime survives every refresh. A browser
  with no flag is a remembered session. Sign-out clears the flag.
- **Session lifecycle & silent refresh.** The access token is short-lived (~1h, GoTrue
  `expires_in`); the refresh token lives 30 days when remembered, or the browser session otherwise. A session must be **renewed**, not dropped, when
  the access cookie expires. The single renewal primitive is fat
  `AuthBackendService.refreshSession(refreshToken)` (live GoTrue `refreshSession({ refresh_token })`
  → rotated tokens; stub re-mints so the path is testable without a wired GoTrue — it grants no
  access, and is only reachable when a refresh cookie is actually presented). It feeds two consumers
  via `apps/web/utils/session.ts` `ensureSession(req)` — fast path (access cookie **verified**, see
  "Access-token verification" below) → **refresh-before-redirect** (access gone, or present but
  invalid or expired, + refresh present → renew in place; an invalid access cookie with no refresh
  cookie → clear both and bounce) → **fail-closed on a refusal only** (a refused grant — spent/revoked refresh token, GoTrue `400`/`401`/`403` → clear both
  cookies; an unreachable or failing GoTrue → `503`, cookies kept, so an outage never signs anyone out;
  `services/auth/refresh-outcome.ts`, Decision #193):
  - **Server (the `(dashboard)` guard).** `routes/(dashboard)/_middleware.ts` calls `ensureSession`,
    re-mints the renewed `sb-*` cookies onto the proceeding response, re-derives
    `ctx.state.userContext` from the fresh token (so a just-renewed request never paints guest
    chrome), and — only for a genuinely dead session — redirects to `/login` capturing the **full**
    target (`pathname + search`) as `redirectTo` for a loss-free return. When GoTrue cannot answer
    (`ensureSession` → `unavailable`) it throws a `503` instead: `_error.tsx` offers "Try again" on
    the same URL, and the cookies are kept.
  - **Client (the 401 interceptor).** `POST /api/auth/refresh` (thin, NOT behind the guard — it must
    be reachable when the access token has expired) renews the cookies via `toAuthResponse`; it
    answers `401` and clears the cookies only on a refused grant, `503` with the cookies kept
    otherwise. The shared `apps/web/utils/api-client.ts` `apiFetch()` wraps `fetch`: on a `401` it
    triggers a single shared refresh, retries the original request, and routes to
    `/login?redirectTo=<path>` only when the refresh answered `401` (a `503` or a dropped connection
    hands the original `401` back instead) and the request is not background work: one marked
    `x-pj-background`, a `keepalive` send or a background path gets the `401` back and its surface
    degrades, because a read nobody asked for must not navigate the page (Decision #374 — the basket
    badge's mount-time read). Feature `api.ts` transports adopt it by swapping `fetch`→`apiFetch`
    (done for `features/projects/core/api.ts`).
  - **Claim-changing mutations re-issue the session themselves.** `POST /api/context/switch`,
    `POST /api/user/freelancer`, `POST /api/user/handle`, a freelancer-profile `POST`/`DELETE
    /api/user/lifecycle`, and a `PATCH /api/user/preferences` touching locale · display currency ·
    date format · layout direction (`touchesTokenClaims`) change what the access-token hook stamps,
    so after a successful mutation the route renews the session server-side (`session.ts`
    `respondWithReissuedSession`, over `renewSession`) and mints the rotated cookies onto the same
    response. A failed renewal keeps the old cookies and answers `claimsStale: true`. The clients
    never call `/api/auth/refresh` themselves: `useContextSwitch` and `partner-service` report a
    stale answer and do not navigate; Settings says the old value may show for up to an hour (the
    access token's lifetime) and skips its reload. Any caller of these routes, not just the app's
    clients, leaves with fresh claims (Decision #193).
  - **A `/join` completion is one of them (Decision #666).** A Google sign-up is signed in before
    its profile exists, so its token carries `onboarded: false` and no persona, which the chrome
    draws as a client's. `POST /api/auth/join` from someone already signed in (an OAuth sign-up's
    `complete_onboarding`, a profile-less owner's completion, a terms re-acceptance) answers a
    success through `toReissuedAuthResponse` (`features/auth/core/respond.ts`, over
    `renewSession`), so the first page after `/join` is drawn from the new claims wherever it is,
    not only behind the dashboard guard's renewal of a stale `onboarded: false` (#87 (C)). A
    password sign-up never renews: it has no session until its confirmation mints one.

  See Decision #46.
- **Access-token verification (Decision #205).** The `sb-access-token` cookie is never trusted by
  presence. `AuthBackendService.verifyAccessToken(token)` checks it locally
  (`packages/backend/core/access-token.ts`): the key is chosen strictly by the token's `alg` —
  `ES256` / `RS256` against the project's public JWKS (`{SUPABASE_URL}/auth/v1/.well-known/jwks.json`,
  matched by `kid`), `HS256` against `SUPABASE_JWT_SECRET` — then `exp` (30 s leeway), and a user
  session's claims (`sub`, `aud` `authenticated`, which refuses a legacy anon/service key). The local
  CLI stack signs `ES256`. The JWKS is cached 10 minutes; an unknown `kid` refetches at most once per
  30 s (rotation); a failed refetch keeps the keys already held; never having obtained them is an
  outage (`503`), not a verdict. `session.ts` `verifyAccessCookie` runs it once per request (a
  `WeakMap` on the `Request`), shared by the global middleware (`resolveRequestViewer`: a tampered or
  expired cookie paints guest chrome and `isAuthenticated: false`, so the auth-screen guard bounces
  only a valid session) and `ensureSession`. **Stub mode** — the auth backend not live, outside
  `DENO_ENV=production` (an unset `DENO_ENV` counts as production, so it verifies) — trusts presence (`verified: false`): `dev:mock` and stub sessions are opaque
  or hand-made tokens with no issuer to check. Production always verifies. **Residual:** local
  verification cannot see revocation — an access token whose session was revoked elsewhere (a global
  sign-out, a copied cookie) passes until its `exp` (≤ 1 h); its refresh token is dead, so the
  session ends there, and RLS remains the backstop for data in between.
- **Sign-out & the account projection (Decision #47).** `AuthService.logout()` →
  `POST /api/auth/logout` (thin) → fat `AuthBackendService.signOut(accessToken)` (live: best-effort
  GoTrue **global** revocation; stub: no-op) → the route **unconditionally clears** both `sb-*`
  cookies (`sessionClearCookies`). Cookie clearing is the authoritative sign-out; revocation is
  defence-in-depth, so a failed revocation never blocks logout. The header `UserActions` island then
  applies a **route-aware redirect**: a protected `(dashboard)` route leaves for the public landing
  (`/`); a public route reloads in place as a guest — the route GROUP that renders the shell is the
  public/protected source of truth (threaded `protectedRoute` → `UserShell` → `UserActions`, set
  only by the `(dashboard)` layout). The account popover binds **live account data** via
  `GET /api/user/me` (thin) → fat `services/user/UserBackendService.me({ context, accessToken })`,
  which composes the chrome `UserContext` (role badge + active workspace) with the identity (name /
  email / avatar) and the display preferences read from the claims of the token the middleware
  verified: no `auth.getUser` round trip, and no `org.user_preferences` select unless the token
  predates the presentation claim (Decision #341, ruling E1 Q9). Without a verified live session it
  degrades to the context projection (it only 401s a genuine guest). Shape: the Zod SSOT
  **`@projective/types/user`** (`CurrentUser`, `resolveAccountRole`). The thin client
  `AccountService.current()` is chrome-safe — a failed load resolves to `null` (→ the SSR-hydrated
  context fallback), never a sign-in redirect. In an entity context `workspace.name` is the entity's
  display name, read through `org.get_acting_context_details` (which answers only for an entity the
  caller holds an active seat in — an RLS read could not see `org.business_profiles`, which has no
  client SELECT policy, so a business showed its slug; Decision #150), falling back to its slug. A second read, `GET /api/user/setup` → `UserBackendService.setup`, returns the
  PERSON's `AccountSetup`: the setup PROGRESS, the verification stamp, the published working hours
  and the Standing rung, composed from the person's handle (the token's claim in a personal context,
  else `org.get_party_cards`) → `org.get_profile_view` (stamp · hours
  · standing) and `UserBackendService.getSetupProgress` (`services/user/setup-progress.ts`) →
  `org.fn_compute_profile_setup_progress`. **The completeness rule lives in that SQL function
  alone** (Decision #155, reversing #149(A)'s TypeScript rule): weights account 20 · email 10 ·
  skills/interests 10 — the 40 a finished sign-up reads — then photo 20 · headline + story 20 ·
  published hours 20, plus the single `next_suggested_action` (a seller's KYC and payout first). The
  popover only names and routes what it answered (`shell/core/account-setup.ts`); at 100% the
  percentage gives way to the verification status, and the next action is one filled call to action
  (`AccountSetupNudge`). Unreadable → `setup: null` → no ring.
- **Milestone celebrations (Decision #155).** A verification stamp landing or setup reaching 100% is
  celebrated IN PLACE, never with a blocking modal: the popover publishes the setup it renders
  (`shell/core/milestones.ts` · `accountSetupSnapshot`), the `MilestoneCelebration` island (mounted
  by `UserShell`) compares it with the last mark this device saw (`LocalKeys.SEEN_MILESTONES`) and,
  on a raise, plays a one-shot stamp (`transform: scale()` on `--spring-snappy`, none under either
  reduced-motion channel) on the header ring and the popover crest, plus one transient `Toast` that
  states only what the milestone unlocks. A first visit records the baseline and celebrates nothing.
- **Trust signals (Decision #155).** `org.get_profile_view` carries `verification_stamp` and a
  seller's `adornments`; `mapProfileView` (`services/profile/live-profile.ts`) ranks them with
  `rankAdornments` and caps them at `PUBLIC_ADORNMENT_LIMIT` (3) before they reach `ProfileView`.
  Both are written only by definers in the Standing sweep and the KYC/payout trigger
  (`database/org/Functions.md` §Trust signals).
- **Proposal allowance (Decision #154).** One caller-scoped definer, `finance.get_proposal_allowance`,
  is the only door: it derives the subject from `auth.uid()` (or an active team membership), so
  `finance.fn_current_allowance` — which takes ANY subject id — stays service-role. `GET
  /api/user/allowance` (thin) → `WalletBackendService.getProposalAllowanceStatus` (logic in
  `services/finance/proposal-allowance.ts`, an in-memory twin with finance off) →
  `resolveProposalAllowance` (`@projective/types/finance`), which owns the one refusal rule: the
  metered reasons refuse only while `proposal_allowance_enforced` is on (seeded on since Decision #772), the eligibility reasons
  (no `bind_seat`, an unpublished team, a team under two members — `projects.fn_assert_team_can_apply`'s
  order, Decision #228 (E)) always. `ProjectBackendService.apply` runs the same read as
  a **pre-flight gate** for the subject the application will be metered against and, when it refuses,
  records `entitlement.denied` through `finance.record_proposal_denial` — the app-layer emission
  #58 called for, since the insert trigger never runs. A gate read that FAILS lets the application
  through; the trigger still meters and, when enforced, still refuses, and that refusal (two sends at once,
  or a gate that could not read) carries the same message, `blockReason` and `retryAt` as the gate's, parsed
  from `finance.fn_refuse_proposal`'s DETAIL (`proposalLimitRefusal`, `apply-gate.ts`). On the client, one module-level
  store (`features/proposals/core/allowance-state.ts`) feeds the popover meter, the lane disclosure,
  the apply modal and the `/projects` proposal list, so a write re-reads it once and every meter
  moves with no reload; countdowns are measured on the server's clock (`serverNow` + the receipt
  skew), and the Dev Context Switcher's `proposalAllowance` axis is applied there, client-side only.
- **Persona unlock ("Become a Partner").** `/become-partner` → `POST /api/user/freelancer` (thin,
  `EnableFreelancerInputSchema`) → `UserBackendService.enableFreelancer` →
  `org.enable_freelancer_profile` in the caller's JWT, which creates the freelancer profile with its
  starter skills, flips `is_freelancer`, and switches the acting context to the freelancer persona
  through `security.fn_set_session_context` (clearing any team or enterprise slot). The claims
  then lag the database exactly as after a context switch, so the route re-issues the session on
  the same response (the hook re-mints `active_context.isFreelancer`; Decision #193) and the client
  hard-navigates to the person's profile on its About block (`/@handle#about`, edited in place,
  Decision #439) so the server-painted chrome (sidebar Services/Teams, the
  Create menu's seller items, the popover's role) re-derives from the new token. A `claimsStale`
  answer is reported, never navigated past (Decision #150).
- **Google OAuth (PKCE).** `/api/auth/oauth/google` begins the Supabase handshake and persists the
  PKCE **code-verifier** in a short-lived cookie (a `CookieStore` storage adapter on the anon
  client); `/api/auth/callback` exchanges the `code` for a session, mints the `sb-*` cookies, clears
  the verifier, and routes — a **new** Google identity (no `org.users_public` yet) to `/join`
  pre-filled to finish onboarding via `complete_onboarding`, an existing user to their return path.
  `/join` is only for a **confirmed** brand-new identity: a `users_public` lookup failure defaults
  to _existing_ (route to the return path), so a transient error never re-onboards a returning user
  (Decision #46). All gated by `AUTH_BACKEND_LIVE`; non-live, the start route simulates the
  pre-filled-`/join` branch.
- **Google One Tap (the ID-token grant, Decision #665).** On `/login` and `/join` a signed-out
  guest is offered Google Identity Services' prompt (`components/GoogleOneTap.tsx`, mounted in the
  `LoginForm` and `JoinExperience` islands; the GIS client loads only there, `core/gis-js.ts`). The
  page handlers decide placement (`oneTapConfigFor`: never a signed-in person, `/join`'s completion
  states, the two-step step or the under-13 lock); the islands withdraw the prompt live on the
  enterprise path (`/join`'s enterprise account type, `/login`'s open SSO panel). Each prompt
  begins with `GET /api/auth/oauth/one-tap` (`AuthBackendService.beginGoogleOneTap`): a raw nonce
  in `pj_one_tap_nonce` (`HttpOnly`, `SameSite=Strict`, path-scoped to that route, 20 minutes,
  reused across tabs while in its first half-life) and only its SHA-256 hex to GIS. The credential
  comes back to `POST` on the same route (`exchangeGoogleIdToken`): a token whose `nonce` claim is
  not the hash is refused before GoTrue is asked; otherwise `signInWithIdToken` with the raw nonce,
  GoTrue verifying the signature, audience and nonce. The cookie is spent either way. It lands as
  the PKCE callback does (`oneTapLanding`): the session held for a two-step code, a new identity
  on `/join?oauth=google` (pre-fill from the verified claims), else the sanitised return path; on
  `/join` the press saves the reader's place first (`saveJoinResume`). No Turnstile (GoTrue never
  applies its CAPTCHA to the ID-token grant) but the `one_tap` throttle. Off, with no prompt and a
  `404` route, under stub or mock auth or without `GOOGLE_ONE_TAP_CLIENT_ID` (§Environment Variable
  Contract). Each environment's One Tap client lists the app origin among its Authorized
  JavaScript origins in the Google Cloud console, and GoTrue's Google provider accepts that client
  id (locally the `[auth.external.google]` client; hosted, its Client IDs field).
- **Enterprise SSO (SAML/OIDC).** `/api/auth/sso` calls `signInWithSSO({ domain })`; a resolved
  provider returns an IdP authorize URL that the login panel navigates to (carried as the external
  `AuthResult.ssoUrl`, distinct from the same-origin `redirectTo`). SSO reuses the OAuth PKCE
  machinery — the verifier cookie is set on the POST response and the IdP → GoTrue → **the same
  `/api/auth/callback`** completes the exchange. Enabling SAML needs `[auth.sso.saml]` +
  `SAML_PRIVATE_KEY` and a per-domain provider registered via the CLI (see `supabase/config.toml`);
  with none configured the panel shows a friendly "no provider" note. **Behind `AUTH_SSO_ENABLED`**
  (default off; IDENTITY SSO1, Decision #336 ruling S7 (b)): `isSsoEnabled(req)`
  (`packages/backend/core/sso-gate.ts`, the pure `resolveSsoGate` in `@projective/types/auth`)
  decides per request. Off, the `/login` handler and the `[handle]` layout pass `ssoEnabled: false`
  to `LoginForm` and `SignInPrompt`, which render no `SsoPanel`, and `POST /api/auth/sso` answers 404
  before it reads the body (`resolveSso` refuses too). In development the Dev Context Switcher's
  `pj.dev.sso` cookie (`on` | `off`) overrides the env; production never reads it.
- **No corporate-domain member signal (removed 2026-10-29, Decision #336 (e)).** Sign-up used to
  notify the owners and admins of every enterprise whose free-text `org.enterprises.website` matched
  the new address's domain, naming the address. Nothing verified that domain: anyone could register
  an enterprise with `website = gmail.com` and receive every new Gmail sign-up's address, a minor's
  included, before confirmation (`audits/identity.md` IW-H1). It returns, if the
  founder rules for it (F5), only over DNS-verified domains, after the colleague confirms, and
  without naming them. The `enterprise.domain_colleague` catalogue row stays seeded and nothing
  sends it.
