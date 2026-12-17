# Security

Guards, row-level security, EXECUTE grants, the runtime and the API edge.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

Projective employs a multi-layered security architecture designed to enforce data isolation and
runtime integrity. By combining Node.js's permission model with PostgreSQL's Row-Level Security, we
ensure that security is not an afterthought but a core architectural constraint.

## Authentication & Authorization

The platform utilizes Supabase Auth for identity management, integrated directly into the app's
request lifecycle.

- **Auth Guards:** The global `routes/_middleware.ts` verifies the session JWT (signature, expiry,
  session claims) before any handler runs and resolves a tampered or expired one to a guest; the
  `(dashboard)` guard admits only a verified session, renewing or clearing the rest (§Sessions,
  "Access-token verification", Decision #205).
- **Role-Based Access Control (RBAC):** Authority lives in SQL: `org.fn_member_can` (`00001020`) and
  the RLS helpers decide what an acting context may do, re-checked inside every door. The JWT's
  claims (`active_context` and its `role`) are chrome and scoping only. They pick what the shell
  shows and which entity a request acts for, never what it may do, and no RLS policy reads them (K5;
  #336 (C)).
- **Session Integrity:** We use secure, HTTP-only cookies for session persistence to mitigate
  XSS-based token theft. A signed-out session stops refreshing at once, but GoTrue's access token
  is self-contained and lives out its hour. The six sensitive actions close that window: their
  routes ask `security.fn_session_is_live` (the token's `session_id` still in `auth.sessions`) under
  the person's token, through `SessionGuardService` (`services/auth/session-guard.ts`). The answer
  is held in the shared tier for 30 s (`SESSION_LIVE_TTL_MS`), keyed by session id, so a session
  signed out elsewhere is refused within 30 s on those routes. Without a shared store nothing is
  held and every
  call asks. A check that cannot run is never held and answers `503`; `/api/auth/logout` deletes the
  key. Everywhere else the hour remains (§Authentication & Identity, Decision #729).
- **A door that acts for someone (T&S SN4):** a write service that calls a service-role door with an
  acting user takes that user from their own access token, verified locally (`core/acting-user.ts`),
  never from the unverified chrome decode a `ReadActor` carries.
- **Sub-processors that see content:** Sightengine (T&S SN4, EPI §3.4) receives Glass Front material
  only, a picture on its way to a public surface and public copy, and only while
  `HOSTED_MODERATION_LIVE` is on. Google Web Risk receives a URL alone. The safety node is
  Projective's own and not a sub-processor.

## Row-Level Security (RLS)

RLS is mandatory for all database tables to prevent cross-tenant data leakage.

- **Tenant Isolation:** Every table containing user or entity data includes an
  owning-entity id or `user_id` column.
- **Policies:** `00002001`–`00002021` (RLS enabled in `00002001`, then one file per schema family)
  define strict `USING` and `WITH CHECK` clauses that verify the user's `auth.uid()` against the
  row, through the RLS helpers. No policy reads an `auth.jwt()` claim (K5).
- **Bypassing:** Only the service-role key can bypass RLS. The server holds it for privileged paths
  such as the upload pipeline's promote; no Edge Function holds it today (`supabase/functions/` is
  gone, #340 (h)).

## Function `EXECUTE` grants (deny by default)

Every schema in `supabase/config.toml` `[api].schemas` is an RPC surface: PostgREST serves any
function a role may execute at `/rpc/<name>`. Postgres grants `EXECUTE` to `PUBLIC` on every new
function, and Supabase additionally grants every `postgres`-created function in `public` to `anon`
and `authenticated`, so an ungranted `SECURITY DEFINER` is a door anybody can open, signed out
included.

- **Deny by default, in every schema (Decision #477).** The first region of
  `00002510_permissions_function_grants.sql` runs after every function exists, on every reset. It
  loops over every routine the migration role (`postgres`) owns, in every schema, skips extension
  members (`pg_depend` deptype `e`, owned by `supabase_admin`), revokes `EXECUTE` from `PUBLIC`,
  `anon` and `authenticated`, and grants `service_role`. No schema list exists to go stale. A
  client role then reaches a function only where it is **granted by name**, below that region, with
  its reason beside it. A grant written beside its function in a category-1 file runs before the
  region and is reset by it, so it must be restated in `00002510`.
- **What gets a grant.** `authenticated`: a door the app calls with the user's JWT, which resolves
  the caller from `auth.uid()` and checks its own authority. `anon`: a guest read the public site
  needs (e.g. `projects.get_cohort_offer`). Both client roles: a predicate an RLS policy, a view or
  a column default calls, because that expression runs as the invoking role
  (`projects.has_project_access`, `org.is_active_team_member`, …). Nothing else: an internal helper,
  a primitive that trusts its arguments (`projects.fn_assign_ticket_core`,
  `public.provision_user_profile`, the ledger primitives), a reader that answers for any user id
  (`search.is_admin(uuid)`, `integrations.fn_has_capability`) or a trigger function gets no client
  grant. Its definer callers run it as its owner.
- **A new function is unreachable until granted.** `00002500` revokes `PUBLIC` from the migration
  role's GLOBAL default privileges (`ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON
  FUNCTIONS FROM PUBLIC`, no `IN SCHEMA`: a per-schema default can only add to the global one), and
  takes Supabase's own `anon` / `authenticated` default off `public`. A function created after the
  chain, by a later migration or by hand, starts with no client grant in any schema. That includes a
  probe's `pg_temp` helper: a probe that calls one as `anon` or `authenticated` restores `PUBLIC` for
  it with `ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC` inside
  its own rolled-back transaction.
- **Pinned `search_path`.** A `SECURITY DEFINER` sets `search_path` (`''` or an explicit list of the
  schemas it reads), so a caller's `search_path` cannot redirect an unqualified name. Every definer
  in every exposed schema does; `security.is_admin()`, the last exception, was pinned and taken off
  `PUBLIC` on 2026-10-30 (IW-M8).
- **An INVOKER calling a revoked function fails.** Its body, and an INVOKER trigger's, runs as the
  invoking role, so a call it makes to a revoked function raises `permission denied` for that role.
  Make the caller a definer rather than granting the callee (see `security.fn_slug_guard`), unless
  the callee is pure or answers only about `auth.uid()`: the INVOKER catalogue doors keep their
  policies as the gate and grant their shape validators (Decision #477 (a), the owner's ruling).
- **Verified by** `supabase/probes/function_grants.sql`, over every app schema (`config.toml`'s
  exposed schemas, passed by `npm run test:probes` as `api_schemas`, plus every schema holding a
  migration-owned function): (a) `PUBLIC` executes no app function; (b) `anon` executes exactly an
  allowlist kept in the probe, one reason per line; (c) every definer pins its `search_path`; (d) a
  definer that takes a person's id and is executable by `authenticated` is on a reviewed list that
  says why it is safe (or which readiness row tracks it); (e) every function an RLS policy, a
  column default, a `CHECK`, a view or an INVOKER body runs is executable by every client role that
  reaches it; (f) no default privilege hands `EXECUTE` to a client role. It also creates a function
  in every app schema and proves no client role can run it, and checks the self-claim rule of
  `projects.claim_ticket` and the `search.is_admin` / `integrations` refusals at runtime.

## Runtime & API Security

The server runs under Node.js's permission model (`node --permission`), which refuses what a flag
does not grant.

- **The permission set (Decision #512 (f), as #768 amends it).** `npm run serve` and the image's CMD
  run `deploy/server.ts` with exactly `--permission --allow-fs-read=<the app> --allow-net
  --allow-child-process`. Read is scoped to the app (the image's `/app`, the checkout under `npm run
  serve`). The network stays open: the link scanner and the S3-compatible endpoints cannot be a
  closed list (providers spec §2.2). `--allow-child-process` lets the media decoder fork under its
  narrower read (§The Public Profile); without it no decoder starts (`decoderSandboxProblem` names
  the grant). There is no write, worker, addon, WASI or inspector grant.
  `scripts/deploy-image.test.ts` holds the script and the CMD equal; a new permission changes both,
  with its reason here.
- **What the model does not cover.** It has no environment scope, so the process reads any name: the
  env contract (`core/env.ts`, `deploy:check`) is what keeps a wrong key out. Nor does it bound a
  child process, which is why the decoder's fork passes flags of its own. It is a guard against a
  mistake or a bad dependency reading outside the app, not a sandbox for hostile code (Node's own
  documentation says so); the container is the outer wall.
- **At boot Node prints two notices** (`PERM0002` for the child process grant, an
  `ExperimentalWarning` for `--allow-net`). They are expected. `DEP0040` alone is silenced: a package
  bundled in `supabase-js` imports Node's deprecated `punycode`.
- **Runtime-neutral code (Decision #756):** runtime code under `packages/` and `apps/web/` calls
  Web-standard APIs first (`fetch`, `URL`, `crypto.subtle`, streams) and `node:` built-ins second
  (`node:fs`, `node:path`, `node:process`, `node:dns/promises`, `node:tls`). No source file names
  the `Deno` global, which does not exist here. The link scanner's
  pinned socket (`services/files/link-fetch.ts`, shared by the S3 adapter through `pinnedRequest`
  and `resolveAddresses`) is the security-sensitive case. It resolves A and AAAA through
  `node:dns`'s resolver, with the system resolver's bounds on a name no server answers: one try at
  each server inside the scan's deadline, and 15 s at each server for an S3 endpoint. The guard
  refuses the hop if any answer is forbidden. It then opens `node:tls` to the checked address, with
  the URL's host as SNI (none for an IP literal) and as the certificate identity
  (`pinnedTlsOptions`), under one deadline that destroys the socket.
  `link-fetch.test.ts` pins each of these. `packages/backend/core/runtime-neutral.contract.test.ts`
  fails when any file under `packages`, `apps/web`, `deploy`, `scripts` or `supabase` names it,
  tests included (comments and string text stripped).
- **Input Validation:** Every API route handler uses Zod schemas from `@projective/types` to parse
  and validate request bodies before calling any Service. This prevents SQL injection and malformed
  data from reaching the logic layer. Every free-text field of a public write (contact, newsletter,
  help feedback, feedback ideas) also refines with `isStorableText`
  (`@projective/types/content/text`): a NUL, another C0 control or an unpaired UTF-16 surrogate is a
  422 field error, never a 503 from Postgres (`22P05`) or PostgREST (`PGRST102`); a service that
  still meets either code answers 422 (`isUnstorableInputError`, `packages/backend/core/text.ts`) —
  Decision #296 (A).
- **Request size (Decision #771):** every `/api` request body is read in one place, before its
  handler runs, and one over the limit is a **413** (`apps/web/features/http/core/body-limit.ts`,
  called by `handlerLayer`). `Content-Length` refuses it before a byte is read; the bytes are counted
  too, because the header can be missing or false. A body that stops part-way is a 400.
  - The limit is **1 MiB** (`API_BODY_LIMIT`). A route that needs another exports `bodyLimit` beside
    its handler, with the reason: `projects/[id]` and `projects/board/ticket` 4 MiB,
    `scheduling/events` and `messaging/settings` 2 MiB, and the Resend and connector webhooks
    256 KiB. A new route is covered with nothing to register.
  - The handler runs only on a body that arrived whole. Several read an unreadable body as an empty
    one, and an empty `DELETE /api/projects/:id` archives the project.
  - **Every array in a request schema has a `.max()`,** taken from a real limit. Zod checks the length
    first only when there is one: a 1.9 MiB list of a million bad items kept 353 MB of memory without
    it.
  - Page routes outside `/api` are not covered.
- **Per-IP rate-limit keys:** one helper, `apps/web/utils/client-key.ts` `clientKey(remoteAddr,
  headers)`. The key is the socket's peer. The Vite dev server passes no connection info
  (its placeholder `localhost:1234` for every caller), so the serve-only
  `projective:dev-client-address` plugin overwrites `x-projective-dev-remote` with the TCP peer and
  the helper reads it only for that placeholder — never in production, where `deploy/listen.ts` passes the
  real peer. **No forwarded header is trusted:** behind a reverse proxy every caller is the proxy
  and a per-IP limit becomes one bucket per proxy, so such a deployment must wire the proxy's own
  client-address header into this one function (Decision #296 (F)).
- **Auth rate limits (IW-H3):** every `POST /api/auth/*` (login, join, verify, confirm, resend,
  forgot-password, reset, sso, refresh, logout) is counted by
  `packages/backend/services/auth/auth-throttle.ts` before it reaches GoTrue, on the sliding-window
  limiter in `packages/backend/core/rate-limit.ts` (`takeAll` counts a request against every bucket
  or none). Two buckets per action: per client address (`clientKey`) and per identifier (the email,
  username or SSO domain, lowercased). Credential guesses (login, verify, reset) count every attempt
  per address but only **failed** attempts per identifier (10 in 15 minutes), so a correct sign-in
  is never slowed by its own history; mail senders (join, resend, forgot-password) count every
  attempt per identifier, so one address cannot be mail-bombed; refresh, logout, sso and confirm
  count per address only (a confirmation link's `token_hash` hides its account). A refusal is a
  uniform `429` with `Retry-After` and the same copy whether or not the account exists; a throttled
  sign-out still clears the cookies (it skips only the GoTrue revocation), and a throttled confirm
  returns to `/verify/confirm` with the token unspent. The `/api/auth/*` middleware also forwards
  the same client address to GoTrue as `X-Forwarded-For` (`runWithClientAddress` in
  `core/supabase.ts`, read by the anon and OAuth clients), so GoTrue's own per-IP limits count the
  client, not this server. Per process, like every limiter here.
- **Cross-site write guard (IW-M2):** `routes/api/_middleware.ts` runs `apps/web/utils/csrf.ts`
  `refuseCrossSiteWrite` on every `/api/*` POST, PUT, PATCH and DELETE before a handler reads the
  body. The `Origin` must be the request's own origin or `APP_URL`'s (a browser that sends no
  `Origin`, or the opaque `Origin: null` it sends for a form posted from a `no-referrer` page, must
  send `Sec-Fetch-Site: same-origin`, which an opaque initiator never gets; Decision #445), else
  `403`; a body must be declared `application/json`, else `415` (a bodiless write passes). That is
  what stops login CSRF: another site can post a form or a `text/plain` body without a preflight,
  but not JSON, and it cannot forge `Origin`. Exempt: webhooks (`/api/…/webhooks/…`) and scheduler
  endpoints (`/api/…/cron/…`), which are server-to-server and authenticate with a signature or a
  bearer secret; `/api/contact`, `/api/help/feedback` and `/api/auth/confirm` additionally accept
  their plain HTML form bodies, still same-origin only. A `pj_csrf` double-submit cookie is unnecessary
  under this check, so none is set (its unused key left the catalogue with LG1).
- **Page form posts are origin-checked too (PRD-C12, Decision #475):** the global
  `routes/_middleware.ts` runs `csrf.ts` `refuseCrossSitePageWrite` first, before it resolves the
  viewer, on every POST, PUT, PATCH and DELETE to a route outside `/api`: the same `Origin` /
  `Sec-Fetch-Site` rule, else a plain-text `403`; a body must be a form
  (`application/x-www-form-urlencoded`, `multipart/form-data`) or JSON, else `415`. So a page that
  grows a write handler is covered by construction, with nothing to register — today that is
  `/rsvp/:token`, a capability URL a form on another site could otherwise press. There is no
  exemption: the webhook and scheduler doors exist only on `/api`. Which guard a write meets is
  decided by the route the router matched (`ctx.route`), not the path: the page guard stands aside only
  when the path **and** the matched route are under `/api/`, exactly when the `/api` guard runs, so
  an `/api/…` URL that falls through to a page pattern (`/:handle/:tab`) is still guarded.
  `apps/web/utils/page-write-routes.test.ts` lists every page route that answers a write and pins
  that the guard covers it.
- **Content Security Policy (CSP):** every response gets one policy, built by the pure
  `apps/web/utils/csp.ts` and set by the global `routes/_middleware.ts` (only when the response has
  none of its own). Third-party origins are exactly the ones a page talks to: **Stripe** —
  `script-src` `js.stripe.com` + `*.js.stripe.com` (the versioned `dahlia` Stripe.js, loaded on demand
  by `features/payments/core/stripe-js.ts`, never in every page's head), `frame-src` the same plus
  `hooks.stripe.com` (the Payment Element and 3-D Secure challenges), `connect-src api.stripe.com`;
  **Google Identity Services** (One Tap on `/login` and `/join`, Decision #665) — only the
  `accounts.google.com/gsi/` paths Google lists: `script-src …/gsi/client`, `style-src
  …/gsi/style`, and `frame-src` / `connect-src …/gsi/` (the prompt's frames and the FedCM fetches),
  so no other `accounts.google.com` page can be scripted, framed or fetched;
  **Supabase** — the public storage origin (`SUPABASE_PUBLIC_URL`, else `SUPABASE_URL`) on
  `img-src`/`media-src`/`connect-src`, which is `http://127.0.0.1:54321` locally; the no-cookie
  YouTube frame; and the **provider frames** of the file preview's second rung (Decision #401):
  `frame-src` `drive.google.com`, `docs.google.com`, `player.vimeo.com`, `www.loom.com` and
  `www.figma.com`, exactly `EMBED_FRAME_ORIGINS` in `@projective/types/files` (`embed.ts`), which is
  also the only list `embedFor` builds a frame for, in every profile because `FilePreview` draws on
  app pages (`/messages`, `/projects`) as well as `/files`. Each frame is rebuilt from a matched id,
  sandboxed without top navigation, and never opened on a link whose scan is suspicious or blocked;
  no other host is framed, because a frame reports its reader's IP to a host the sender chose.
  `object-src 'none'`, `frame-ancestors 'none'`, `base-uri`/`form-action 'self'`, and
  `upgrade-insecure-requests` outside development. The policy is built on the FIRST request, not at
  import — the Supabase origin comes from `.env`, which is loaded after the module graph (built at
  import it silently blocked every local storage image). **`'unsafe-inline'` remains on `script-src`
  and `style-src`** (the inline boot module and the theme pre-paint carry no nonce; the design
  system writes custom properties through `style`); a nonce-based policy is a separate change
  (§8 Decision #126). There is **no `'unsafe-eval'`**: the client entry's first import
  (`utils/zod-jitless.ts`) puts Zod 4 in `jitless` mode, because its `new Function` eval probe — run
  as the first `z.object` is built — otherwise reported a `securitypolicyviolation` on every hydrated
  page. The header is cached per **profile** (`cspHeaderFor(profile)`): `app` is the
  policy above, set by the middleware; **`inspector`** has its own **`viewer`** base (Decision #563,
  F26): no Stripe, Turnstile or Google Identity Services in `script-src`, `style-src`,
  `connect-src` or `frame-src`, and `frame-src`
  holding only the preview ladder's provider origins (`EMBED_FRAME_ORIGINS`, Decision #401: Drive,
  Docs, YouTube no-cookie, Vimeo, Loom, Figma), plus `'wasm-unsafe-eval'` in `script-src`
  (WebAssembly compilation only — pdf.js image decoders, Draco / Basis / meshopt — never JS `eval`)
  and `blob:` in `connect-src` (a GLB's embedded textures). Only the `/inspect/[fileSlug]` page and
  the `/files/*` hub (Decision #396: its previews and thumbnails draw 3D models) send it, on their
  own responses, which the middleware then leaves alone. Neither page mounts a payment or bot-check
  island. Its wasm and `blob:` are the one sanctioned LOOSENING of the platform policy — every other
  route may only tighten — flagged against #126 in Decision #161(D). `x-frame-options: DENY`, `object-src 'none'` and
  `frame-ancestors 'none'` still hold there, which is why a PDF is drawn on a canvas, never framed.
  The second sanctioned loosening is **`framed`** (Decision #217 (j)): the platform policy with
  `frame-ancestors 'self'` and nothing else changed. It is sent only by the catalogue's buyer
  simulation, `/catalogue/[id]/simulate`, on every one of its answers (the 404 too), because the item
  workspace's Preview tab frames that page. The middleware pairs it with `x-frame-options:
  SAMEORIGIN` (`frameOptionsFor`), and only when the response's policy is EXACTLY the `framed`
  header. Every other response, a route-written `frame-ancestors 'self'` included, still gets
  `DENY`, so a route cannot earn framing by writing a header of its own. Inside the frame, a link
  that leaves the simulation opens in a new tab (`PreviewFrameBridge`). Every other page still
  refuses to be framed.
  The streaming proxy's non-inline-safe responses carry their own `default-src 'none'; sandbox`.
- **Secrets Management:** The app reads its keys (Stripe, storage connectors, providers) from its
  own environment: `.env.local` first, then `.env`, per §Environment Variable Contract. No Edge
  Function holds them (FA (d); #335 (k)). **Supabase Vault** holds only what the `pg_cron` /
  `pg_net` jobs need: `CRON_APP_URL` and each http job's bearer (`secret_name`, §Scheduled jobs).
  Nothing is hardcoded in the repository.

## Cryptography & WASM Integrity

For high-sensitivity operations, we utilize the `@projective/wasm` package for client-side
cryptographic tasks.

- **SubtleCrypto Wrappers:** We provide a standard interface for AES-GCM encryption for private chat
  messages and sensitive attachments.
- **WASM Isolation:** Rust-compiled WASM modules provide a predictable, memory-safe execution
  environment for handling file decryption and sensitive hashing, minimizing the risk of
  memory-unsafe operations in the browser.

## Audit & Compliance

- **Logging:** All mutations (INSERT, UPDATE, DELETE) are captured via PostgreSQL Audit Triggers to
  a non-deletable audit log.
- **Edge Monitoring:** Webhooks and Edge Functions log their execution status and integrity checks
  to a centralized monitoring service.
- **Legal acceptance (Decisions #446, #534):** `org.legal_acceptances` is append-only contract
  evidence, read-own, with no IP address or user agent. Sign-up records the Terms, the Acceptable Use
  Policy and the Privacy Policy at versions the server stamps (`currentLegalVersions()`) and the
  database re-checks. A first paid claim records the IP Transfer Deed, and a first funding the Escrow
  Terms, once per version: every client claim and funding door ends with
  `org.fn_require_legal_acceptance`, which answers `PN409` `legal_acceptance_required` with
  `{document, version}` until the caller accepts. The services map it to a 409, the shared
  `CommitAcceptanceDialog` names that version beside an unticked box, and the retry carries it as
  `legalAcceptance` (`LegalCommitStampSchema`). The database records only the version in effect, inside
  the commit it guards. Checkout and card settlement call the internal doors and are never asked.
