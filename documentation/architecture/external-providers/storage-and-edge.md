# Security, storage, edge compute and the variable register

Supabase storage, edge functions, Turnstile, Web Risk and the provider variables.

Part of [`external-providers.md`](../external-providers.md). Section numbers never change, so cite `external-providers.md §<n>`. The status marks (Shipped, Wired, Stub, Planned, Proposed) are defined there.

## 9. Security, storage and edge compute

### 9.1 Cloudflare Turnstile

**Role.** Turnstile works in two layers.

1. **GoTrue's native CAPTCHA** protects the auth API that the public anon key exposes. Without it, a
   bot can call `/auth/v1/signup` directly and bypass every app-side control. GoTrue skips the check
   for admin (service-role) credentials.
2. **App-verified Turnstile** protects the anonymous write routes the app owns, and the one auth
   write GoTrue cannot see: `/join` creates its account with `auth.admin.createUser` (Decision #447).

| Surface | Layer | Status |
| :-- | :-- | :-- |
| `/login` and the sign-in dialog, `/forgot-password`, `/verify` resend | GoTrue | **Built** (Decision #447): the token rides the password grant, recover and resend |
| `/join` (password and enterprise sign-up) | App | **Built** (Decision #447): `/api/auth/join` verifies before `createUser`; the confirmation that follows goes through the service role |
| Direct `/auth/v1/signup`, `/otp`, `/magiclink`, `/sso` with the anon key | GoTrue | **Built**: refused without a token. `/sso` forwards none yet (flag (b) of #447) |
| Newsletter opt-in (`POST /api/newsletter/subscribe`) | App | **Built** (Decision #480): action `newsletter`, verified before the write; the footer form loads the widget on its first focus |
| Feedback board and help-vote writes (`community`, open to signed-out visitors) | App | **Proposed** |
| `/contact` | none | **Excluded.** PUBLIC_ROUTES P3 rules "No CAPTCHA dependency" (honeypot + per-IP and per-email ceilings, Decision #276). Revisit only by a ruling (flag (h)) |

**Setup.**

1. Cloudflare dashboard → Turnstile → Add widget, one per environment.
   - Hostnames: the production and staging domains. Development uses the dummy keys.
   - Mode: **Managed**. Pre-clearance: off.
2. Copy the **site key** (public) and the **secret key**.
3. **GoTrue**, locally:

   ```toml
   [auth.captcha]
   enabled = true
   provider = "turnstile"
   secret = "env(SUPABASE_AUTH_CAPTCHA_SECRET)"
   ```

   When hosted: Dashboard → Authentication → Bot and Abuse Protection.

   **The same change** must:
   - add `captchaToken` to the auth Zod schemas (`@projective/types/auth`: `JoinSchema`,
     `LoginSchema`, and the recovery and resend inputs);
   - make `AuthBackendService` forward it as `options.captchaToken` on `signUp`,
     `signInWithPassword`, `resetPasswordForEmail`, `resend` and `signInWithOtp`.

   Turning GoTrue's CAPTCHA on without forwarding the token breaks every sign-in.
4. **App verification (Proposed `packages/backend/core/turnstile.ts`).**
   - `POST https://challenges.cloudflare.com/turnstile/v0/siteverify`, form-encoded: `secret`,
     `response`, `remoteip` (from `clientKey`), and `idempotency_key` (a uuid). Timeout: 3 s.
   - Accept only when `success` is true, `hostname` is in the allowed list, `action` matches the
     surface (`join`, `login`, `newsletter`, `feedback`), and `challenge_ts` is within 300 s.
   - ~~Write one `security.turnstile_verifications` row (`user_id`, `ip`, `token_prefix` = the first 8
     characters, `success`).~~ **Dropped:** the table is gone (Decision #336, ruling Q0.2 (b); built
     in IDENTITY HK1, Decision #614), and the built layer-2 surfaces (`/join`, the newsletter) keep
     no verification row. A store, if one is ever adopted, lands with its own code and step 6's purge.
5. **The widget.**
   - `@projective/ui` `Captcha` stays a dumb mount.
   - An app island loads `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` on
     demand, the same way `stripe-js.ts` loads Stripe.js.
   - It calls
     `turnstile.render(mount, { sitekey, action, theme: "auto", appearance:
     "interaction-only", callback })`.
     The site key comes from a server response.
   - **CSP:** add `https://challenges.cloudflare.com` to `script-src` and `frame-src` in
     `apps/web/utils/csp.ts`.
6. **Privacy.** ~~`security.turnstile_verifications.ip` is personal data. Purge rows after 30 days
   with a **Proposed** `security-turnstile-purge` sql job (daily 04:25), or store a truncated prefix
   (/24 for IPv4, /48 for IPv6).~~ **Dropped with the table** (Decision #336, ruling Q0.2 (b);
   #614): no verification IP is stored. Any future store of one carries the 30-day purge or the
   truncated prefix from the day it lands.

**Development.** Cloudflare publishes dummy site and secret key pairs that always pass, always fail,
or force an interactive challenge. `pj.dev.captcha` picks one. With no secret configured under
`DENO_ENV=development`, app verification is skipped with one log line. In production, a missing
secret refuses the protected write (503), and Cloudflare's test keys count as missing. GoTrue's
`[auth.captcha]` is **on** locally with the always-pass test secret from `.env.local` (owner
ruling, Decision #447). A probe that signs in through GoTrue's password grant sends any non-empty
`gotrue_meta_security.captcha_token`; seeds use the admin API and need none.

### 9.2 Supabase Storage: the bucket matrix

**Authority:** [`database/files/Storage.md`](../../database/files/Storage.md) (paths, policies, the
upload pipeline) and `00005040_seed_storage_buckets.sql`. The twelve buckets the brief's pass found
are listed, including `workspace`, `contact` and `showcase`, which the brief did not name, and
`evidence` (T&S R1); `data_exports` and `originals` are in Storage.md.

| Bucket | Visibility | Size limit | Written by | AV scan (**Proposed**, §6.4) | Publication gate (§6.3) | Notes |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| `quarantine` | Private | 50 MiB | The uploader, by a signed upload URL under `{user_id}/` | Runs on the claim | n/a | Objects leave on promote or refuse. **Abandoned uploads are never swept** (Storage.md §Deferred) |
| `personal` | Private | 50 MiB | The service role (promote) | Yes | Private zone: none | Library originals + WebP tiers |
| `workspace` | Private | 50 MiB | The service role (promote) | Yes | none | Team / business libraries |
| `project` | Private | 50 MiB | The service role (promote) | Yes | none | Stage files and submissions |
| `messages` | Private | 50 MiB | The service role (promote) | Yes | none | Chat attachments |
| `contact` | Private; operator read | 10 MiB | The contact pipeline only | Yes | none | Swept hourly when unsent (`contact-attachment-sweep`) |
| `invoices` | Private | 20 MiB | Service-generated | n/a | n/a | PDFs are rendered per request today; stored PDFs are not built |
| `verification` | Private, service role only | 20 MiB | The service role | Yes | n/a | **Never** Stripe Identity images: Stripe holds those |
| `evidence` | Private, service role only | 50 MiB | `ReportsBackendService` (a reported file's copy) | Upstream (library) | n/a | `{report_id}/{file_id}`; kept for the reviewer, retention per the I1 table (T&S R1) |
| `avatars` | **Public** | 5 MiB | `MediaBackendService` rendition cut | Upstream (library) | **Required** | Served from `SUPABASE_PUBLIC_URL` |
| `showcase` | **Public** | 50 MiB | The rendition cut | Upstream | **Required** (frames for video) | |
| `catalogue` | **Public** | 10 MiB | The service role (catalogue media writes) | Upstream | **Required** | |
| `public_assets` | **Public** | 10 MiB | The service role (favicons, platform assets) | Upstream | **Required** (except favicons) | |

**Operations.**

- Database point-in-time recovery does **not** cover Storage objects. The private buckets need their
  own backup and retention policy before any client deliverable is entrusted to them.
- The streaming proxy (`/api/media/proxy/[fileId]`) has no CDN in front of it (Storage.md
  §Deferred).

### 9.3 Supabase Vault: the secret registry

Vault holds the secrets that **Postgres itself** must present (pg_net). It is not a store for OAuth
tokens (those go in `connection_secrets`, §9.4) or for the app's env.

| Vault name | Value | Consumer | Status |
| :-- | :-- | :-- | :-- |
| `CRON_APP_URL` | The origin the **database** reaches the app on (`http://host.docker.internal:<PORT>` locally) | `ops.fn_dispatch_http_job` | **Shipped**; provisioned nowhere yet (#203 (b)) |
| `FINANCE_CRON_SECRET` | The same value as the app env key | finance http jobs | same |
| `ACCOUNT_CRON_SECRET` | same | `account-erasures` | same |
| `SCHEDULING_CRON_SECRET` | same | `scheduling-availability-horizon` | same |
| `CONTACT_CRON_SECRET` | same | `contact-attachment-sweep` | same |
| `COMMS_DISPATCH_SECRET` | ≥ 32 chars; also app env | the comms dispatch trigger and `comms-dispatch-sweep` | **Shipped** (NT2, #344 (a)); local via `cron:vault` |
| `INTEGRATIONS_CRON_SECRET` | ≥ 32 chars; also app env | the §7.6 jobs | **Shipped**; provisioned nowhere yet |
| `MODERATION_CRON_SECRET` | ≥ 32 chars; also app env | `moderation-drain` | **Shipped** (SN6, #653) |

```sql
-- Per environment, by an operator. Never in a migration or a seed.
SELECT vault.create_secret('https://app.example.com', 'CRON_APP_URL');
SELECT vault.create_secret('XXXX-XXXX', 'FINANCE_CRON_SECRET');
-- Rotate: update Vault and the app env in one change window, because the route compares the two.
SELECT vault.update_secret((SELECT id FROM vault.secrets WHERE name = 'FINANCE_CRON_SECRET'), 'XXXX-XXXX');
```

Verify the registry with `npm run cron:run -- --list`. Until the secrets exist, each http job skips
and writes an `ops.log_entries` row (`secret_missing` / `app_url_missing`).

### 9.4 Envelope encryption: the `ENCRYPTION_KEY` token vault (`token-vault.ts`)

**The ruling (Decision #343, ruling C4 (c), which resolves Decision #59).** The vault's key is the
`ENCRYPTION_KEY` env, not a KMS. That overrides Decision #335 (b)'s proposal to make it a
development-only key that production refuses. #335 (b)'s envelope columns stand.

**The schema (`00000020_tables_integrations.sql`, built):**

```sql
-- integrations.connection_secrets: the envelope columns
key_id               text  NOT NULL,  -- env: + the first 8 hex of sha256(the key)
wrapped_dek          bytea NOT NULL,  -- the DEK under the KEK, GCM tag included
wrapped_dek_nonce    bytea NOT NULL,
access_token_cipher  bytea,
nonce                bytea,           -- the ACCESS token's nonce
refresh_token_cipher bytea,
refresh_token_nonce  bytea,
api_secret_cipher    bytea,           -- S3-compatible secret access key / API key
api_secret_nonce     bytea,
CONSTRAINT ck_secret_nonces CHECK (
    (access_token_cipher  IS NULL OR nonce               IS NOT NULL)
AND (refresh_token_cipher IS NULL OR refresh_token_nonce IS NOT NULL)
AND (api_secret_cipher    IS NULL OR api_secret_nonce    IS NOT NULL))
```

**The algorithm (normative for `seal` / `unseal`):**

1. **The key:** 32 bytes as 64 hex characters. `key_id` = `env:` + the first 8 hex of sha256(the raw
   key).
2. **DEK:** each write of a row mints a fresh 256-bit DEK, wrapped by the key with AES-256-GCM under
   its own 96-bit nonce. A refresh rewrites the whole row under a new DEK.
3. **Encrypt each secret:** Web Crypto AES-256-GCM under the DEK with a fresh 96-bit random nonce per
   ciphertext and AAD = `utf8("<connection_id>|<kind>|<key_id>")`, where `kind` is `access_token`,
   `refresh_token` or `api_secret`. A ciphertext moved to another row or column fails its tag. Web
   Crypto appends the 16-byte tag to the ciphertext, so no tag column exists.
4. **Zero the DEK** (`fill(0)`) once the call ends. Never log it, return it or cache it.
5. **Unseal:** take the ring key the row's `key_id` names (`ENCRYPTION_KEY`, or during a rotation
   `ENCRYPTION_KEY_PREVIOUS`), and refuse any other row before any decryption. Unwrap the DEK and open
   with the nonce and AAD. A tag failure is a tamper signal and fails loudly.

**Boot.** `assertVaultKeyAllowed()` (called from `apps/web/server.ts`, the same pattern as
`assertStripeKeyAllowed`) refuses to start with a missing, placeholder or short key whenever
`INTEGRATIONS_BACKEND_LIVE` is on, in production too. It also refuses a malformed
`ENCRYPTION_KEY_PREVIOUS`, one equal to the active key, and two keys whose `key_id`s collide.

**Generating and keeping a key.** `openssl rand -hex 32`, once per environment, in the host's secret
manager and never in a file that is committed. Environments never share a key.

**Rotation (OPERATIONS CFG2, Decision #754).** A two-key ring: `ENCRYPTION_KEY` seals, and
`ENCRYPTION_KEY_PREVIOUS` still opens while the job `integrations-rewrap-secrets` (§7.6) re-seals
every row under the new key with a fresh DEK and fresh nonces. The AAD binds `key_id`, so a rotation
is always a full re-seal, never a re-wrap of the DEK. The sweep takes the refresh's own lease, so it
never discards a rotated refresh token. The steps, the check and the compromise response are the
runbook in SYSTEM_ARCHITECTURE.md §The token vault.

### 9.5 Edge Functions

| Function | Status | `verify_jwt` | Secrets | Invoked by |
| :-- | :-- | :-- | :-- | :-- |
| `scan-file` | **Legacy mock; a defect (flag (d))** | `false` | `VIRUSTOTAL_API_KEY` (read, unused) | Nothing in the codebase |
| ~~`comms-dispatch`~~ (SSOT: `dispatch-push` + `send-email`) | **Not an Edge Function** (Decision #344 (a)): the app route `POST /api/comms/dispatch` (§8.1) | n/a | app env | pg_net from the comms trigger |

**The `scan-file` defect.** `supabase/functions/scan-file/index.ts`:

- is enabled in `config.toml` with `verify_jwt = false` and CORS `*`;
- runs with the **service role**;
- accepts any `fileId`;
- "scans" with a mock;
- streams the quarantine object to `target_bucket/target_path` with `x-upsert: true`;
- deletes the quarantine copy;
- then writes `status = 'clean'` / `'infected'` and `scan_notes`, values and a column that do not
  exist (`files.file_status` has no `clean` or `infected`).

The only writer of `target_bucket` is the contact pipeline (`'contact'`, with no `target_path`). So
a caller holding a contact attachment's id could push its unsniffed bytes to `contact/null` and
delete the quarantined original, before the function fails. Locally the function is always served.
When hosted, it is reachable only if it was deployed.

**Remediation (needs a go-ahead):** set `[functions.scan-file] enabled = false`, delete the function
from every hosted project, and remove the directory once ClamAV (§6.4) lands in the in-process
pipeline. That pipeline is the promoter now.

```bash
supabase link --project-ref XXXX-XXXX
supabase secrets set --env-file supabase/functions/.env.production
supabase functions delete scan-file
supabase functions serve --env-file supabase/functions/.env.local
```

`supabase/functions/.env.*` files are git-ignored. Only `.env.example` is committed (Decision #125
(i)).

### 9.6 AWS STS for S3 connections (built, Decision #314)

The platform principal (`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`) only ever assumes a customer's
role. Its whole policy:

```json
{
	"Version": "2012-10-17",
	"Statement": [{ "Effect": "Allow", "Action": "sts:AssumeRole", "Resource": "*" }]
}
```

The customer's role trusts Projective's account only with the derived, immutable external id (the
confused-deputy guard):

```json
{
	"Version": "2012-10-17",
	"Statement": [{
		"Effect": "Allow",
		"Principal": { "AWS": "arn:aws:iam::XXXX-XXXX:root" },
		"Action": "sts:AssumeRole",
		"Condition": { "StringEquals": { "sts:ExternalId": "projective-<user_connection_id>" } }
	}]
}
```

**The credential form (PROJECTS FL2).** S3 ships for UAT beside Google Drive; Dropbox, OneDrive &
SharePoint and Frame.io stay off (Planned) until their apps exist. Settings → Integrations → Cloud
storage opens the person's connection `pending` first (`POST /api/integrations/s3/open`,
`integrations.fn_open_s3_connection`), so the form can show the account (`S3_PLATFORM_ACCOUNT_ID`,
the `XXXX-XXXX` above) and the ExternalId before the role exists. Saving
(`POST /api/integrations/s3/save`) lists the bucket once with what was typed and stores nothing if it
refuses; an S3-compatible key pair is sealed into `access_token` + `api_secret`, an AWS row holds no
secret. The role needs only `s3:ListBucket` on the bucket (with the prefix) and `s3:GetObject` under it.

---

## 10. Environment variable register

**In contract** keys are in `SYSTEM_ARCHITECTURE.md` §Environment Variable Contract and
`.env.example`. **Proposed** keys are **not** added to `.env.example` or `core/env.ts` until their
code lands. That is the same-change rule: a contract key with no reader is the drift Decision #11
removed.

| Key | Status | Read by | Kind |
| :-- | :-- | :-- | :-- |
| `STRIPE_SECRET_KEY` · `STRIPE_WEBHOOK_SECRET` · `STRIPE_THIN_WEBHOOK_SECRET` · `STRIPE_CONNECT_WEBHOOK_SECRET` | In contract | `core/stripe.ts` | secret |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | In contract | served by `GET /api/finance/cards/setup` | public |
| `STRIPE_API_BASE` | In contract (dev) | `core/stripe.ts` | config |
| `STRIPE_PAYMENT_METHOD_DOMAINS` | **In contract** (CK6) | `scripts/stripe-domains.ts` | config |
| `STRIPE_APPLE_PAY_DOMAIN_ASSOCIATION` | **In contract** (CK6), unset | the `/.well-known/apple-developer-merchantid-domain-association` route | public |
| `EMBEDDINGS_ENABLED` · `VOYAGE_API_KEY` · `VOYAGE_API_BASE` | In contract | `isEmbeddingsLive`, `voyage-client.ts` | gate · secret · config |
| `LINK_SAFETY_API_KEY` | In contract | `link-reputation.ts` | secret |
| `GOOGLE_INTEGRATION_*` · `MICROSOFT_INTEGRATION_*` · `ZOOM_CLIENT_*` · `DROPBOX_*` · `FRAMEIO_*` | In contract | `integrations/oauth.ts` | secret |
| `ZOOM_WEBHOOK_SECRET` | In contract | `presence/zoom.ts` | secret |
| `S3_ACCESS_KEY_ID` · `S3_SECRET_ACCESS_KEY` | In contract | `adapters/aws.ts` | secret |
| `ENCRYPTION_KEY` | In contract | `token-vault.ts` | secret |
| `*_CRON_SECRET` (finance, account, scheduling, contact, integrations, search) | In contract | cron routes | secret |
| `COMMS_DISPATCH_SECRET` | In contract (NT2, #344 (a)) | `NotificationDispatchService` (both dispatch routes) + Vault | secret |
| `INTEGRATIONS_BACKEND_LIVE` · `FILES_BACKEND_LIVE` · `FINANCE_BACKEND_LIVE` · … | In contract | `core/supabase.ts` | gate |
| `MODERATION_BACKEND_LIVE` | **In contract** (SN3) | the publication gate | gate |
| `HOSTED_MODERATION_LIVE` · `SIGHTENGINE_API_USER` · `SIGHTENGINE_API_SECRET` | **In contract** (SN4) | `services/moderation/sightengine.ts` (the publication gate and the public-copy text screen) | gate · config · secret |
| `MALWARE_SCAN_LIVE` | **In contract** (SN1, #621) | `services/files/malware-scan.ts` | gate |
| `HASH_MATCH_LIVE` | **In contract** (H1, #731), off pending counsel | `services/files/known-image-match.ts` | gate |
| `SAFETY_NODE_URL` · `SAFETY_NODE_TOKEN` | **In contract** (SN1) | `core/safety-node.ts` (the upload scan; SN3, SN6) | url · secret |
| `FILES_CRON_SECRET` | **In contract** (SN1) | `POST /api/files/cron/av-rescan` + Vault | secret |
| `MODERATION_CRON_SECRET` | **In contract** (SN6, #653) | `POST /api/ops/cron/moderation` + Vault | secret |
| `TURNSTILE_SITE_KEY` · `TURNSTILE_SECRET_KEY` | **In contract** (#447) | `core/turnstile.ts`; site key served by a route | public · secret |
| `SUPABASE_AUTH_CAPTCHA_SECRET` | **In contract** (#447) | `supabase/config.toml` `env(...)` | secret |
| `SUPABASE_AUTH_SMTP_PASS` · `SUPABASE_AUTH_SMTP_ADMIN_EMAIL` | **Built** (#448), off locally | `supabase/config.toml` `env(...)` | secret · config |
| `RESEND_API_KEY` · `MAIL_FROM` · `RESEND_WEBHOOK_SECRET` (NT3) | **Built, no key yet** | `services/mail/transport.ts`, the dispatcher's email transport (NT3), the webhook route | secret · config |
| `VAPID_PUBLIC_KEY` | **Built, no key yet** (NT4) | app (served by `/api/notifications/push/config`) | public |
| `VAPID_PRIVATE_KEY` · `VAPID_SUBJECT` | **Built, no key yet** (NT4) | app env (the dispatcher's push transport, NT4) | secret · config |
| `APNS_KEY_ID` · `APNS_TEAM_ID` · `APNS_BUNDLE_ID` · `APNS_PRIVATE_KEY` · `APNS_ENVIRONMENT` | **Proposed** (Growth) | app env (the dispatcher) | secret · config |
| `FCM_PROJECT_ID` · `FCM_SERVICE_ACCOUNT_JSON` | **Proposed** (Growth) | app env (the dispatcher) | config · secret |
| `MICROSOFT_INTEGRATION_TENANT` | In contract | the Microsoft identity URLs (`common` by default) | config |
| `SHARED_STORE_URL` | **In contract** (RT2, #757), unset | `core/kv.ts` (`openSharedStore`) | secret |

```env
# PROPOSED additions. Not in .env.example until their code lands (same-change rule, Decision #335).

# Safety node (§6). MALWARE_SCAN_LIVE, SAFETY_NODE_URL and SAFETY_NODE_TOKEN (SN1),
# MODERATION_BACKEND_LIVE (SN3) and MODERATION_CRON_SECRET (SN6) are in the contract.

# Transactional email (§8.5)
RESEND_API_KEY=XXXX-XXXX
RESEND_WEBHOOK_SECRET=XXXX-XXXX
MAIL_FROM=XXXX-XXXX                     # Projective <no-reply@notify.<domain>>

```
