# Authentication and identity

Sign-up, sign-in, two-step sign-in, recovery, step-up and identity verification.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Authentication & Identity

Projective utilizes Supabase Auth as the primary identity provider, deeply integrated with
PostgreSQL RLS.

- **MVP Authentication:** The initial release strictly supports **Google OAuth** and standard
  Email/Password authentication. The password sign-in takes ONE identifier field that accepts an
  email **or** a `@handle` username: the thin route validates the shape (`LoginSchema.identifier`,
  the same `isIdentifier` predicate the form's instant check runs), and the fat
  `AuthBackendService.authenticate` tells the two apart and resolves a username to the account's
  email with a service-role read of `org.users_public` + the GoTrue identity before the password
  grant — the caller has no session yet, so an RLS-scoped read would show them nothing. An unknown
  username answers the SAME generic refusal as a wrong password (the form must not be a
  handle-enumeration oracle), and the `requiresVerification` branch returns the resolved `email` so
  a username sign-in can still reach `/verify`.
- **Email-confirmation poll (Decision #185):** `/verify` polls `GET /api/auth/verification-status`,
  which takes **no email**. `POST /api/auth/join` (and a password sign-in GoTrue refuses only for an
  unconfirmed email) sets `pj_pending_verification`: an HttpOnly, `SameSite=Strict`,
  `Path=/api/auth`, one-hour cookie holding `v1.<userId>.<exp>.<HMAC-SHA256>`
  (`packages/backend/core/pending-verification.ts`; key derived from `SUPABASE_SERVICE_ROLE_KEY`
  under a fixed label). The poll answers only for that user id, from GoTrue's `email_confirmed_at`
  (`auth.admin.getUserById`). No cookie, a forged, foreign or expired one, and a still-pending
  account all receive the identical `{ verified: false }`, and every poll is rate-limited (30 a
  minute per pending account, else per client address; 429). The poll never signs anyone in: a
  confirmed answer carries `signedIn` (whether the request holds a session), so the page continues
  in, or shows "Email confirmed — sign in" when the link was opened on another device. Resend and
  forgot-password were already uniform.
- **Email-confirmation link (Decision #445):** the one-time `token_hash` is spent only by a person's
  press, never by a GET, because mail scanners open every link before the recipient does. The email
  links to `/verify/confirm?token_hash=…&type=email`, a server-rendered page
  (`features/auth/routes/confirm-handler.ts`) that shape-checks the token and renders one Confirm
  button. It reads no account, so it reveals nothing about whose link it is (#185), and every answer
  is `noindex`, `no-store` and `no-referrer`. The button is a plain form (`ConfirmEmailForm`)
  posting to `POST /api/auth/confirm`: the `/api` write guard (a form body allowed, same-origin
  only), Zod `ConfirmLinkSchema`, the per-client `confirm` throttle (30 per 10 minutes; a throttled
  press returns to the page with `notice=throttled`, token unspent), then `confirmEmailLink` →
  `verifyOtp`. Success mints the session cookies on the pressing device and lands on `/home`; a
  malformed, expired or spent token lands on `/login?notice=confirm_failed`. Nothing submits the
  form for the person: a scanner that runs scripts must still not spend the token, and the hydrated
  island only refuses a second submit, which would abort the first response and drop its cookies.
  `GET /api/auth/confirm` (the link in emails sent before this change) spends nothing: it `303`s to
  the page with the same query.
- **Environment:** an unset `DENO_ENV` is production, so stub auth, dev overrides and relaxed
  cookies need `DENO_ENV=development` by name (K10, IW-M1; §Environment Variable Contract).
- **One password rule, enforced by GoTrue too (Decision #449).** `PasswordSchema`
  (`@projective/types/auth`, `password.ts`): at least 8 characters, at most 72 UTF-8 bytes (GoTrue's
  bcrypt cap, so an accented letter or an emoji counts double or more), and at least one lower-case
  letter, one capital and one digit, ASCII as GoTrue tests them. `/join`, the reset and the Settings
  change validate with it, and the islands' instant check reads its `passwordIssue`. Sign-in never
  applies it: a password set before the rule still signs in, and GoTrue's `weak_password` note on
  that response is ignored. `supabase/config.toml` drives only the local GoTrue, and
  `packages/types/auth/gotrue-config.contract.test.ts` fails `test:unit` when it drifts. A hosted
  project holds the same values in its dashboard, set by hand (or by the Management API's
  `PATCH /v1/projects/{ref}/config/auth`, field names in brackets):
  - **Password strength:** minimum length 8, required characters "lowercase, uppercase letters and
    digits" (Authentication → Providers → Email; `password_min_length`,
    `password_required_characters` =
    `abcdefghijklmnopqrstuvwxyz:ABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789`).
  - **Secure password change on** (the same page;
    `security_update_password_require_reauthentication`). A change from a session over 24 hours
    old then needs the code GoTrue mails from `/reauthenticate`. No app flow meets it: every change
    is a recovery-code reset (Settings mails the reset, ID-38), and the recovery verify mints a
    fresh session.
  - **Google's "Skip nonce checks" off** (Providers → Google; `external_google_skip_nonce_check`).
    GoTrue reads it only in the ID-token grant (`signInWithIdToken`), which Google One Tap uses
    and which passes a server-held nonce on every exchange (Decision #665); the PKCE redirect
    (`signInWithOAuth` → `exchangeCodeForSession`) never meets it. Turning it on would let a leaked
    One Tap token be exchanged from any browser.
  - **Manual identity linking stays on** (`security_manual_linking_enabled`), reviewed and kept:
    Settings → Account → Connected accounts links and unlinks providers with `linkIdentity` /
    `unlinkIdentity` (ID-39). A link needs a signed-in session and the provider's own consent, and
    the email identity is never unlinked from there.
- **Bot protection: Cloudflare Turnstile on every anonymous auth write (Decision #447).** GoTrue's
  own CAPTCHA (`config.toml` `[auth.captcha]`, `turnstile`, secret
  `env(SUPABASE_AUTH_CAPTCHA_SECRET)`) refuses a token-less signup, password grant, recover, resend,
  otp, magiclink or sso call, including a direct `/auth/v1/*` call with the public anon key. It
  does not apply to the ID-token grant (the local stack refuses a CAPTCHA-less password grant but
  passes a CAPTCHA-less ID-token grant on to token validation): Google One Tap's exchange carries
  no Turnstile token, because a Google-signed token for this client is the proof a person
  signed in, as on the PKCE redirect, and the app's `one_tap` throttle bounds it (Decision #665).
  `AuthBackendService` forwards the widget's token as `options.captchaToken` on
  `signInWithPassword`, `resetPasswordForEmail` and a person's `resend`, and answers GoTrue's
  `captcha_failed` with one retryable `CAPTCHA_REFUSAL` (400). That refusal is decided before any
  account lookup, so recovery and resend stay anti-enumeration. GoTrue skips the check for admin
  credentials, and `/join` creates its account with `auth.admin.createUser`, so
  `POST /api/auth/join` verifies the token itself (`refuseIfCaptchaFails` →
  `packages/backend/core/turnstile.ts`: siteverify, the `APP_URL` hostname, action `join`, 300 s;
  400 on a bad token, 503 when Cloudflare is unreachable or no secret outside development) before
  provisioning, and the confirmation that follows goes through the service client, because the
  token is single-use. The widget (`CaptchaField` in the `@projective/ui` `Captcha` frame,
  `interaction-only`) gets its site key from the page handler or, in the sign-in dialog, from
  `GET /api/auth/captcha`, and resets after every submit. Cloudflare's test keys count only under
  `DENO_ENV=development`; locally GoTrue runs with the always-pass test secret, and the `pj.dev.captcha`
  axis swaps in the always-fail or forced-challenge pair. A hosted project needs its own widget,
  `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` in the app's secrets, and the secret under
  Authentication → Bot and Abuse Protection. `features/auth/core/captcha.contract.test.ts` fails
  `test:unit` while the CAPTCHA is on and a gated call drops the token.
- **Hosted auth runbook, once per hosted environment (SAC6, Decision #465).** A hosted project never
  reads `config.toml`, so each setting above is set in the project and then proved by
  `deno task auth:parity` (`scripts/auth-parity.ts`). The check sends one read-only
  `GET /v1/projects/{ref}/config/auth` to the Management API with `SUPABASE_ACCESS_TOKEN` for
  `SUPABASE_PROJECT_REF`, or `--project-ref <ref>` for another environment (§Environment Variable
  Contract). It prints `key · local · hosted · ok`, exits 1 naming each drifting key and the field to
  set, and shows a secret only as set or unset. Run it first to see what is off. A step is done when
  its rows read `ok`, and the environment is done when the whole table does (exit 0). Paste that table
  (it holds no secret and no token) into the rows' evidence with the environment and the date.
  `supabase config diff` previews the whole file; `auth:parity` is the gate, because it pins exactly
  these keys and never prints a secret. Needs a hosted project (PRD-G8).
  - **Apply path: `supabase config push`.** The installed CLI (2.120.0) has it, and the read-only
    `supabase config diff`. It pushes every property `config.toml` declares, not only auth, and
    resolves each `env()` on the pushing machine. From a development checkout three things are
    wrong: `site_url` and the redirect globs are localhost; `[auth.email.smtp]` is declared off (push
    only with `SUPABASE_AUTH_EMAIL_SMTP_ENABLED=true`, per the auth-email sender bullet below); and
    `.env.local`'s `SUPABASE_AUTH_CAPTCHA_SECRET` and `GOOGLE_CLIENT_*` are development values. So:
    (1) commit a `[remotes.<env>]` block with `project_id = "<ref>"` and that environment's
    `[remotes.<env>.auth]` `site_url` (the app's public origin) and `additional_redirect_urls`;
    (2) export the environment's own `SUPABASE_AUTH_CAPTCHA_SECRET`, `GOOGLE_CLIENT_ID` and
    `GOOGLE_CLIENT_SECRET` (and the SMTP pair) in the shell, which beats the dotenv files;
    (3) run `supabase config diff --project-ref <ref>` and read it: `site_url` must show the
    environment's origin, never localhost, and if the remote block did not apply, stop and use the
    dashboard path; (4) `supabase config push --project-ref <ref>`, which asks before each resource;
    (5) `deno task auth:parity`. A branch deployed by the Supabase GitHub integration resolves `env()`
    from that branch's own secrets instead (`supabase secrets set --env-file …`), so set those first.
    **Dashboard path:** the page named in each step. Supabase renames these pages; the API field is
    authoritative.
  - **C13, password policy:** minimum length 8; required characters "lowercase, uppercase letters
    and digits" (Authentication → Providers → Email; `password_min_length` 8,
    `password_required_characters` as in the password-rule bullet above). Rows
    `auth.minimum_password_length`, `auth.password_requirements`.
  - **C16, password change and linking:** "Secure password change" on (the same page;
    `security_update_password_require_reauthentication` true) and manual linking on, as reviewed
    (`security_manual_linking_enabled` true). Rows `auth.email.secure_password_change`,
    `auth.enable_manual_linking`.
  - **C14, Google:** Providers → Google on, with this environment's own OAuth client (its authorised
    redirect URI is the project's `https://<ref>.supabase.co/auth/v1/callback`), and "Skip nonce
    checks" off (`external_google_enabled` true, `external_google_skip_nonce_check` false). The app's
    origin goes in URL Configuration's redirect URLs, because the callback is built from the
    request's origin (`routes/api/auth/oauth/google.ts`). Rows `auth.external.google.*`. Then one
    real Google sign-in on the environment's own origin (`/login` → Continue with Google → signed in
    on `/home`), recorded in PRD-C14 with the date and the environment.
  - **C15, Turnstile:** in Cloudflare, a Turnstile widget for this environment whose hostnames are
    the app's (the `APP_URL` host, which `/join`'s check also requires). Its site key goes in the
    app's `TURNSTILE_SITE_KEY`. Its secret goes in the app's `TURNSTILE_SECRET_KEY` (`/join`'s own
    siteverify) and in GoTrue: Authentication → Bot and Abuse Protection, CAPTCHA on, provider
    Turnstile, the same secret (`security_captcha_enabled`, `security_captcha_provider`,
    `security_captcha_secret`). Never a test key: the app ignores one outside development, and the
    check reports one in GoTrue as `set: a Cloudflare test secret`. Rows `auth.captcha.*`. Then
    prove that GoTrue itself refuses a failing token, with the public anon key and no real account:

    ```bash
    curl -s -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" -H "apikey: $SUPABASE_ANON_KEY" -H "Content-Type: application/json" -d '{"email":"nobody@example.invalid","password":"x","gotrue_meta_security":{"captcha_token":"invalid"}}'
    ```

    It must answer 400 with `"error_code":"captcha_failed"`; a credentials error instead means the
    CAPTCHA is off. Record the date and the environment in PRD-C15.
  - **TOTP on, five factors (MFA1, Decision #612):** Authentication → Multi-Factor → Authenticator
    app: enrolment and verification on (`mfa_totp_enroll_enabled`, `mfa_totp_verify_enabled` true),
    and at most 5 factors per user (`mfa_max_enrolled_factors`). Phone and WebAuthn stay off. Rows
    `auth.mfa.*`. TOTP is free on every plan.
- **Enterprise SSO is SAML-first and flag-hidden.** The SSO entry (`SsoPanel` on `/login` and in
  the sign-in prompt, and `POST /api/auth/sso`) exists only while `AUTH_SSO_ENABLED` is on, and it
  is off: no identity provider can answer a domain yet (IDENTITY SSO1). The ruled roadmap is verified
  domains → SAML through GoTrue → JIT seats, on the Enterprise plan only. **Not built yet:** that
  roadmap (Decision #336 (f), ruling S7; IDENTITY X1). Whoever builds it must also forward a Turnstile
  token on `signInWithSSO`, because GoTrue's `/sso` is CAPTCHA-gated (Decision #447 flag (b)).
- **Extensibility:** The architecture must be built to support a unified integration model later. As
  traction builds, the platform will expand to include Microsoft (Azure AD), GitHub, and Apple SSO.
- **Database Sync:** A Supabase trigger automatically creates a corresponding public `users` profile
  record whenever a new identity is registered in the `auth.users` schema.
- **Transactional emails:** GoTrue sends branded emails from `supabase/templates/` (wired in
  `config.toml` `[auth.email.template.*]` and `[auth.email.notification.*]`; the full set is the next
  bullet). The **confirmation** and **recovery** templates each
  surface the **6-digit OTP** (`{{ .Token }}`, `otp_length = 6`) _and_ a link, matching the
  `/verify` and `/forgot-password` "type the code or click the link" flows. Every URL hangs off
  `{{ .RedirectTo }}`, which `AuthBackendService` sets to the bare `APP_URL` origin (GoTrue
  substitutes `site_url`, also a bare origin, when it refuses one): the confirmation button opens
  `/verify/confirm?token_hash=…&type=email`, where the person's press of Confirm spends the token
  (Decision #445), and the recovery button opens `/forgot-password?step=reset` on the code step. No
  link carries the address (Decision #448): the code step asks for it when the page didn't send the
  code itself, and the route 303s away any `?email=`. Design follows the design-system palette for
  seed `#288690` resolved to literal hex (no card: one column on the `--bg` tone, the code on a
  `--surface-2` tint, `--primary` / `--on-primary` button, semibold headings, `tabular-nums` code),
  responsive, dark-mode-aware (`prefers-color-scheme`), inline CSS + table layout. GoTrue renders
  through Go's `html/template`, which strips every HTML comment, so the templates' Outlook
  conditional-comment VML buttons never ship; Outlook gets the table button. The one image is
  the self-contained app-icon mark, `apps/web/static/email/logo-mark.png` (rendered from
  `static/logo.svg`), with an empty `alt` because the live-text wordmark follows it. Locally GoTrue
  fetches the bind-mounted templates from Kong's `:8088` server; a `kong reload` drops that server and GoTrue
  silently falls back to its default email (fix: `docker restart supabase_kong_<project_id>`).
  Mail lands in Mailpit (`http://127.0.0.1:54324`).
- **Every email GoTrue can send has a template, and its sender is the production provider**
  (Decision #448; inventory and reasons in `apps/web/features/auth/core/gotrue-mail.test.ts`).

  | Type | Reached by | Built on |
  | :-- | :-- | :-- |
  | `confirmation` · `recovery` | sign-up, `/verify` Resend, `/forgot-password`, Settings → Password | `{{ .RedirectTo }}`, code + link |
  | `reauthentication` | GoTrue's `/reauthenticate` only; the app's resets mint a fresh session | `{{ .SiteURL }}`, code only |
  | `magic_link` · `email_change` | GoTrue's public API only (`/otp`, `PUT /user`); GoTrue cannot switch them off | `{{ .SiteURL }}`, **no link or code** |
  | `password_changed` notification | every recovery reset | `{{ .SiteURL }}` |
  | `identity_linked` · `identity_unlinked` | Settings → Connected accounts | `{{ .SiteURL }}` |
  | `mfa_factor_enrolled` · `_unenrolled` | Settings → Two-step verification (add, remove; MFA1) | `{{ .SiteURL }}` |

  Not wired, so GoTrue keeps its default: `invite` (service role only, no caller), `email_changed`
  (follows a change `email_change.html` never confirms) and `phone_changed` (no SMS). GoTrue passes
  `RedirectTo` only to the link-bearing types, so the rest build their logo and links on
  `{{ .SiteURL }}`, and **`site_url` must be the app's public origin** in every hosted project.
  `magic_link` and `email_change` are notices, not credentials: the app signs in by password or a
  provider and moves the sign-in address only through the admin API (Decision #451, below), so a
  direct API call mails a "nothing has changed" notice rather than a working link. `max_frequency` (30 s) equals the app's Resend cooldown
  (`RESEND_COOLDOWN_S`). Sender: `[auth.email.smtp]` is Resend SMTP (`smtp.resend.com:465`, user
  `resend`, `env(SUPABASE_AUTH_SMTP_PASS)`, `env(SUPABASE_AUTH_SMTP_ADMIN_EMAIL)`, sender name
  `Projective`), declared with `enabled = false` so local mail stays in Mailpit. Hosted, the same
  values go in Dashboard → Authentication → SMTP Settings, plus the subjects and template bodies under
  Email Templates. `supabase config push` sends `enabled = false` as "SMTP off", so push only with
  `SUPABASE_AUTH_EMAIL_SMTP_ENABLED=true` and both secrets in the environment. Runbook: EPI §8.5.
- **Secondary email addresses are verified by token, never by a column write** (Decision #151).
  `org.user_emails.verified_at` unlocks invitations sent to an address (`projects.project_invitations`,
  `org.fn_is_invitee`, `projects.invite_by_email`), so clients have SELECT only on the table and every
  write is a definer: `org.add_user_email` files it unverified; `security.issue_email_verification`
  (service role ONLY — so it never trusts a caller-supplied identity: the function takes an email id
  and mails the row's own address) mints a single-use 24-hour token
  and stores only its SHA-256; `org.confirm_user_email`, called by the signed-in owner holding the
  token, is the one path that stamps `verified_at`; it runs on the owner's press of Confirm
  (`POST /api/user/emails/verify`), never on the link's GET, which only forwards the token to
  `/settings/account` (PRD-C11). An INVOKER guard trigger refuses any client-role
  change to `verified_at` · `email` · `is_primary` · `user_id` even if a policy is ever re-added. The
  sign-in address is still confirmed by GoTrue (`public.handle_email_confirmed`). The link leaves
  through `packages/backend/services/mail/verification-mailer.ts` — see the Environment Variable
  Contract for its no-transport behaviour.
- **The sign-in address moves through GoTrue's admin API, to an address the app's token already
  proved** (Decision #451). `POST /api/user/emails/:id/sign-in` → `EmailsBackendService.makeSignIn`
  (`services/user/sign-in-change.ts`, live ports in `sign-in-change-live.ts`), in this order:
  `org.prepare_sign_in_change` under the caller's token (theirs, confirmed, not already the sign-in,
  not another account's sign-in, account not closing, a password exists, at most 2 moves per rolling 3 days counted from
  `user.sign_in_changed` audit rows); the current password through GoTrue's own anon password grant
  (the Turnstile token passed through, the throwaway session revoked at once, the `reauth`
  auth-throttle bucket per client and per account); then the service role's
  `auth.admin.updateUserById(sub, { email, email_confirm: true })`; then
  `org.record_sign_in_change` under the caller's token, which refuses unless `auth.users.email`
  already IS the address, and writes the one audit row and the required `account.sign_in_changed`
  notice; then `auth.admin.signOut(callerJwt, "others")`; then a notice to the old address
  (`services/mail/sign-in-change-mailer.ts`, masked new address). The service role is safe there
  because the subject is the verified session's, the address is the caller's own confirmed row as
  their own token returned it, and it runs only after the password checked out. `email_confirm`
  because the app's single-use token already proved the inbox; GoTrue's own change flow stays shut
  (`email_change.html` carries no link, Decision #448), and an admin update sends no GoTrue mail. A
  clash with another account's sign-in answers the generic `sign_in_unavailable`, never "taken" (the
  #185 posture): `org.prepare_sign_in_change` checks `auth.users` first, because GoTrue v2.197's
  admin update reports the clash only as an opaque `500 unexpected_failure`, and a failed update
  asks it again to tell a clash that slipped in between from an outage. Revoked sessions stop refreshing at once,
  and their access tokens live out their hour except on the six sensitive actions, whose live-session
  check refuses them within 30 s; this is the sixth step-up action (#336 ruling I3, amended by #451;
  Decision #729).
- **Two-step verification is GoTrue TOTP, opt-in for everyone (Decision #336 ruling I3 (a);
  Decision #612; IDENTITY MFA1).** `[auth.mfa.totp]` enrolment and verification are on and
  `max_enrolled_factors` is 5 (`TWO_STEP_FACTOR_LIMIT`), pinned by `deno task auth:parity`.
  - **Factors.** `MfaBackendService` (`services/auth/mfa.ts` over `mfa-live.ts`) calls GoTrue's
    factor API (`/auth/v1/factors`, `/auth/v1/user`) with plain `fetch` under the person's own access
    token, because supabase-js's MFA methods need a persisted client session. GoTrue therefore
    decides what the session may do: it refuses to remove a verified factor from an `aal1` session,
    which the routes answer `401 { stepUp: true }`. Enrolling first removes an abandoned unverified
    attempt. A verified code returns the `aal2` session GoTrue minted, and `/api/auth/mfa/verify`
    re-issues the cookies from it on the same response. A wrong code counts against the `two_step`
    throttle (every miss per account, IW-H3).
  - **Claims.** `core/access-token.ts` `readSessionAssurance` reads `aal`, `amr` and `session_id` off
    a verified token. The access-token hook edits claims with `jsonb_set`, so it keeps all three
    (proved by `supabase/probes/mfa_reset.sql`). It also stamps `active_context.twoStep`, true when a
    VERIFIED `auth.mfa_factors` row exists. `UserContext` carries `aal` and `twoStep` as chrome; a
    door that needs `aal2` reads the verified token itself (MFA2).
  - **Sign-in (Decision #612 (C)).** A person with a verified factor gives the code after the
    password or after Google, before anything serves them. The `aal1` session GoTrue mints is never
    a session here: `POST /api/auth/login` and `/api/auth/callback` see `twoStep` on a token that is
    not `aal2` (`features/auth/core/two-step-signin.ts` `needsTwoStep`) and HOLD it in
    `pj_two_step_pending` (HttpOnly, `SameSite=Strict`, `Path=/api/auth/mfa`, 10 minutes) instead of
    setting the `sb-*` cookies, answering `twoStep: true` or redirecting to `/login?step=two-step`.
    The factor routes act as the held session (`twoStepActor`); a right code mints the session cookies
    from the `aal2` session GoTrue returns, keeping "Keep me signed in", and drops the hold. Verifying
    a factor makes GoTrue revoke the person's other `aal1` sessions (seen live), so the dashboard
    guard's check for a session that predates enrolment (`owesTwoStep`) is defence in depth.
  - **Step-up UI.** `StepUpDialog` (`features/auth/components/`) takes a factor, runs challenge and
    verify, and resolves its `useStepUp` controller; `runWithStepUp` runs an action, opens the dialog
    on `stepUp` and retries once. With no factor, or on a `two_step_required` answer, it says the
    action needs two-step verification and links to Settings → Account → Two-step verification.
  - **The six sensitive actions (Decision #729; IDENTITY MFA2).** A withdrawal, a payout-account
    change, an ownership transfer, a co-owner grant, an erasure and a sign-in address change need a
    code given within `step_up_window_minutes` (10, `security.platform_params`; an integer 1–60,
    anything else reads as 10), because an `aal2` session can be 30 days old. The route guard
    (`apps/web/utils/sensitive-guard.ts` `requireSensitive`, over `SessionGuardService.check`)
    verifies the token, checks the session is live (§Session Integrity) and reads
    `lastProvedAt(assurance, ["totp"])` against the dial (`core/step-up.ts` `stepUpVerdict`). With no
    factor (no `twoStep`, not `aal2`, no `totp` proof) it answers `two_step_required`, except for an
    erasure and a sign-in change, which admit a factorless caller at `aal1` on a re-check of their
    own (below; the sign-in change's current password, #451). The SQL door asserts the
    same through `security.fn_assert_step_up`, which raises `PT401` (HTTP 401) with
    `step_up_required` · `two_step_required` · `session_revoked`. That is the real gate against a
    token sent straight to PostgREST. Each service's refusal mapper reads it through
    `core/step-up.ts` `stepUpRefusalOf`, so a route answers the same envelope whichever side
    refused: `401 { ok: false, message, reason, stepUp: true }` plus `x-pj-step-up`, which
    `apiFetch` passes through untouched instead of refreshing. A token held at the
    `two_step_pending` role (Decision #736), which PostgREST refuses, is asked for the code without
    asking the database; the code mints an `aal2` session and the retry checks it. The stub backend
    reads the Dev Context Switcher's `aal` axis: `aal1` asks for a code. The payout doors
    (`finance.begin_payout`, `finance.record_payout_account`) ask it themselves too (MFA3).
  - **An erasure without an authenticator (Decision #743, narrowing #729 (B)).** The erasure doors
    call `security.fn_assert_erasure_reauth`: `fn_assert_step_up(true)`, then, for a person with
    no verified factor, an `amr` `password` or `oauth` entry inside `step_up_window_minutes`, else
    `P0001 reauth_required` (403). `POST /api/user/lifecycle` asks `requireSensitiveFactorless`,
    which also reports `factorless` and the VERIFIED token's `subject`. For a factorless erasure the
    body carries `password` (+ `captchaToken`) or `googleCredential`, and
    `services/user/erasure-reauth.ts` `withErasureReauth` reads the account by that subject (its
    sign-in address and Google identity, the admin read). It signs the person in again through
    GoTrue: the password grant, or the ID-token grant with the nonce from `pj_erasure_nonce`
    (`HttpOnly`, `SameSite=Strict`, `Path=/api/user/lifecycle`, minted by
    `GET /api/user/lifecycle/google` through One Tap's nonce rules). A token for another Google
    account (its unverified `sub`) never reaches GoTrue, whose grant would create an identity for
    it. The minted session must be the caller's; the door runs with ITS token and the session is
    revoked whatever the door answered. A refused proof (422, `details.refusal`) counts against
    the `reauth` throttle per account. `org.get_account_lifecycle`'s `erasure_check` (`code` ·
    `password` · `google`) picks what `RemovalDialog` asks: the step-up, a password field with
    the bot check, or Google's own button (`gis-js.ts` `renderButton`). The Dev Context
    Switcher's `erasureCheck` axis previews each.
  - **Recovery (Decision #612 (A)).** A second authenticator is offered while there is only one. A
    person who lost every authenticator proves their password (GoTrue's grant, the sign-in-change
    precedent, its own session revoked) and a six-digit code mailed to the sign-in address
    (`services/mail/two-step-recovery-mailer.ts`). The code is never stored: an HMAC over the
    account, the expiry and the code rides `pj_two_step_recovery` (HttpOnly, `SameSite=Strict`,
    `Path=/api/auth/mfa/recovery`, 10 minutes), keyed by HKDF of `SUPABASE_SERVICE_ROLE_KEY` under its
    own label, the `pj_pending_verification` precedent. Only then does the SERVICE ROLE record the
    request (`security.record_mfa_reset_request`, granted to no client role), so a session calling
    the database directly can open none. An operator lists open requests at `/admin/two-step`
    (`security.list_mfa_reset_requests`) and resets one with `security.record_mfa_reset`. That
    door checks `security.is_admin()`, the open request and the method the account needs (`payout_kyc`
    with a verified personal payout account, otherwise `sign_in_address`). It writes one
    `user.mfa_reset` audit row and a required `account.mfa_reset` notice BEFORE the service removes
    the factors with GoTrue's admin API, so a failed removal leaves the record rather than a silent
    reset; a retry within the hour records nothing again. The 72-hour withdrawal hold that row
    starts (`mfa_reset_hold_hours`, its own dial, live whatever the ⚖️ AML switch says) is
    `finance.fn_safety_hold`'s (MFA3).
  - **A token that has not given the code reads nothing (PRD-C40, Decision #736, closing #612 flag
    (a)).** The sign-in code step guards the app, and the database guards the rest: for a person
    with a verified authenticator, the access-token hook (`security.fn_two_step_hold`) puts the
    role `two_step_pending` in the `role` claim of every token that is not `aal2`. The role holds
    no privilege anywhere (`00000001`; `00002500` lets `authenticator`, and so Storage, become
    it), so a token minted straight from GoTrue with the password alone is refused by PostgREST
    and Storage (`42501`), and Realtime, which accepts its subscription, sends it no row: its
    per-change filter (`realtime.apply_rls`) answers an insert or update with `Error 401` and a
    delete with no column. The code upgrades the session to `aal2`, whose tokens carry
    `authenticated` again. No policy reads a JWT claim.
    The hook applies the hold on its error path too: a chrome claim may fail open, the code step
    may not (`supabase/probes/two_step_token_role.sql`).
- **Age guardrails are enforced in Postgres (Decision #190).** PRODUCT_SPEC §Age guardrails holds on
  every path, not only `/join`: `public.provision_user_profile` runs `org.fn_check_dob` before any
  write, so an under-13 date of birth is refused (`PM422`) whether it arrives through
  `POST /api/auth/join`, a direct GoTrue sign-up (`handle_new_user` aborts the sign-up) or
  `public.complete_onboarding`, and `trg_users_public_dob_guard` + `users_public_dob_check` keep
  every later `dob` plausible. The 13–17 **restriction is derived, never stored**:
  `org.fn_is_minor(uid)` reads `dob` at every call, so it lifts on the 18th birthday with nothing to
  run. One gate, `org.fn_assert_adult`, raises `PM403` in every buy/sell door — become-partner,
  apply, accept (the applicant), ticket assignment, listing publish (a trigger on
  `catalogue.listings`), wallet and on-account orders, card payments, `fund_*` and payouts, and no
  personal wallet row is created for such an account on any path (`trg_wallets_owner_adult`,
  PRD-C37, Decision #736). The
  access-token hook stamps `active_context.isRestricted` (`UserContext.restricted`, chrome only).
  The API routes mirror the gate with `refuseIfRestricted` (`apps/web/utils/age-gate.ts`) and the
  services map `PM403` through `packages/backend/core/age-gate.ts`, so both answer the same 403
  (`RESTRICTED_REFUSAL`, reason `age_restricted`). The `/join` body is the
  `@projective/types/auth` `JoinSchema`, which refuses an under-13 or implausible `dob` with the
  form's own copy; a client-sent `restricted` flag is stripped and never read. The Dev Context
  Switcher's **Age** axis drives the mirror through the `pj.dev.age` cookie, honoured only when
  `DENO_ENV` is explicitly `development` (unset means production; `apps/web/utils/app-env.ts`).
- **Teams are freelancer-only (Decision #228 (A)).** One predicate, `canUseTeams`
  (`apps/web/features/shell/core/restricted-surfaces.ts`): a freelancer outside operator mode, or a
  member acting as a team, never a restricted account. It gates the Teams rail entry (`globalNav`),
  Create Team (`createMenuOptions`), the account popover's Teams section, and `/teams*` in the
  `(dashboard)` guard, which sends a refused request `303` to `/home?notice=teams-freelancer` (the
  restricted-surface fallback; `ProjectNoticeHost` on `/home` says it once). It reads
  `UserContext.isOperator`, which the access-token hook stamps from `users_public.is_operator`. The
  database refuses on its own: `org.fn_assert_team_persona` (`PK403 persona_not_freelancer`) in
  `create_workspace`, `invite_workspace_member` (by handle), `respond_to_workspace_invitation` and
  `respond_to_join_request` (both through `org.fn_admit_workspace_member`, Decision #318) and
  `transfer_workspace_ownership`, ahead of the earning gate (an invite link answers the persona as a
  `persona` state instead of raising); the workspace `refusalFrom` maps it to a
  `403` with `details.reason = 'persona'` (`packages/backend/core/team-persona-gate.ts`). The Dev
  Context Switcher's **Operator mode** axis (`data-dev-operator`) drives the chrome live and the guard
  plus the team create route's mirror through the `pj.dev.operator-mode` cookie, honoured only when
  `DENO_ENV` is explicitly `development` (unset means production; `apps/web/utils/app-env.ts`).
- **Restricted accounts see only what they can use (Decision #192).** Ages are counted on today's date
  in the person's own IANA zone — `computeAge(dob, timeZone)` in `@projective/types/auth` and
  `org.fn_age_years(dob, zone)` in Postgres apply one rule; the join form sends the browser's zone,
  provisioning stores it as `users_public.timezone`, UTC when unknown. The chrome hides every surface
  `isRestrictedPath` names (`apps/web/features/shell/core/restricted-surfaces.ts` — Wallet, Businesses,
  basket/checkout, Catalogue, Services/Products, Teams, Analytics, Become a Freelancer, Settings →
  Billing / Verification, Home's Analytics, every `/invite/:token` landing) from the rail, the create
  menu and the account popover, and the
  `(dashboard)` middleware's third gate 303s a direct visit home. In-page buy/sell controls are
  replaced by one `InlineNotice` (`/view` lane and body block, profile rig, project create modal,
  Settings → Account); islands read the flag through `useEffectiveContext` / `useRestricted`, routes
  through `isRestrictedRequest`. A minor's projects are **personal** (`projects.is_personal`, table
  triggers in `00001130`): one person, no money, never listed, no members; the reads stamp
  `personal` on `ProjectDetail`, `ProjectSetup`, `ProjectWorkspace` and `BoardCard`, and the
  workspace drops Members, Preview, pricing, terms, Publish and every funding line.
- **Age policy v2 (Decision #208).** PRODUCT_SPEC §Age guardrails' tiers, enforced in Postgres first.
  **Under 13** leaves nothing: email sign-ups are refused before any write; an OAuth identity is
  deleted by `public.discard_underage_signup` (the caller's own, profile-less identity, under-13 date
  only) and `/api/auth/join` clears its session cookies; nothing about the attempt is logged; the
  browser session is locked (`SessionKeys.JOIN_AGE_LOCK` client-side, the data-less HttpOnly
  `pj_join_age_lock` cookie server-side). **13–17**: `trg_workspace_member_adult` refuses a minor on
  `team_members` / `business_members` / `enterprise_members` / `org_invitations` / `org_join_requests`
  (the minors' proxy behind `org.minor_workspace_proxy`, off until counsel approves it, would admit a
  business member's seat with no money right; IDENTITY MIN2), and
  `create_workspace`, `respond_to_workspace_invitation` and `finance.record_payout_account` assert an
  adult; `scheduling.trg_schedule_age_gate` refuses published hours and accepted calls, and
  `request_discovery_call` / `reserve_seat` assert an adult; `comms.trg_dm_shield` (on
  `dm_participants` and `dm_messages`) admits a minor only between mutual follows; `search.record_view`
  records nothing, `trg_interest_events_minor` drops interest events and `fn_log_query` logs a minor's
  search anonymously; `get_profile_view` and `org.profiles_index` mask a minor's city, country and time
  zone from everyone but the owner; `trg_users_public_minor_visibility` keeps a minor's profile out of
  `public`. The app hides the matching surfaces (Scheduling settings, the availability editor and
  hours links, the "Public" visibility option) and maps each `PM403` to one sentence
  (`RESTRICTED_REFUSAL`, `DM_SHIELD_REFUSAL`). Any account may create a **personal** project
  (`CreateProject.personal` → `create_project`'s `is_personal`), labelled "Personal" instead of
  Draft. Teams and Businesses stay closed to minors; the 18+ proxy model is specified and disabled.
