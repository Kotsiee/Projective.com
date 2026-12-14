# External Providers & Infrastructure Specification

> **Status: operational specification. Binding only where it repeats a source of truth.** This is a
> satellite of [`SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md) (the technical
> authority) and [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) (the business authority). A
> statement about what is **built** is a description: if it drifts from the code or a
> source-of-truth doc, the code and the source of truth win. A statement marked **Proposed** is a
> recommendation and binds nothing until a human rules on it in **Decision #335**
> ([`decisions-122-126.md`](../reference/decisions/decisions-122-126.md)). Written 2026-10-29
> against `main` @ `a1017c09`.

**Scope.** This document covers every external API, SaaS provider, self-hosted microservice and
platform primitive that Projective's MVP and Growth phases depend on. For each one it gives the
provider's role, its wiring in the monorepo, its data contract, the setup runbook, and how it
behaves in development and production. Business rules are linked, never restated (documentation
`CLAUDE.md` rule 2).

**Status legend.** Every provider and every proposal carries one of these marks.

| Mark                  | Meaning                                                                                                    |
| :-------------------- | :--------------------------------------------------------------------------------------------------------- |
| **Shipped**           | A live code path that has been verified by a test, a probe or the smoke test.                              |
| **Wired · gated off** | The code exists behind a `*_BACKEND_LIVE` gate or a feature flag that defaults to off.                     |
| **Stub**              | A seam exists, but it refuses, mocks or logs. It makes no provider call.                                   |
| **Planned (SSOT)**    | Designed in `SYSTEM_ARCHITECTURE.md` or `PRODUCT_SPEC.md`, with no code yet.                               |
| **Proposed**          | First specified here. It needs a ruling (Decision #335) before it lands in the env contract or the schema. |

## Contents

1. [Executive summary](#1-executive-summary)
2. [Topology, trust zones and the network edge](#2-topology-trust-zones-and-the-network-edge)
3. [Cross-cutting contracts](#3-cross-cutting-contracts)
4. [Financial and identity rails: Stripe](#4-financial-and-identity-rails-stripe)
5. [AI and search: Voyage AI](#5-ai-and-search-voyage-ai)
6. [Content moderation and upload safety: the safety node](#6-content-moderation-and-upload-safety-the-safety-node)
7. [Third-party connectors: calendar, conferencing and storage](#7-third-party-connectors-calendar-conferencing-and-storage)
8. [Outbound messaging](#8-outbound-messaging)
9. [Security, storage and edge compute](#9-security-storage-and-edge-compute)
10. [Environment variable register](#10-environment-variable-register)
11. [Rollout sequence and go-live checklist](#11-rollout-sequence-and-go-live-checklist)
12. [Open decisions (Decision #335)](#12-open-decisions-decision-335)

---

## 1. Executive summary

Projective follows one provider rule, implicit in the source of truth and made explicit here: **rent
SaaS where the data is money or already public, and self-host where the data is private
collaboration.**

- Stripe holds the fiat rails and the identity verdicts.
- Voyage sees only public catalogue text.
- Google sees only the URLs a person chose to post.
- Message bodies, private files and dispute evidence never leave Projective's own infrastructure. A
  self-hosted **safety node** (Presidio, NudeNet, ClamAV) screens them.

This split carries the commercial argument as well as the technical one. The trust claim ("your
client work is never shipped to a third-party classifier") survives due diligence. Moderation cost
stays flat as message volume grows (Decision #147, "Why self-hosted"). Neither is true of a Fiverr-
or Upwork-style platform that pipes every message through a hosted trust-and-safety API.

### 1.1 Provider register

| #  | Provider                                                | Category               | Phase                | Status                                                       | Gate / switch                                                     | Fat seam (under `packages/backend/`)                                                         |
| :- | :------------------------------------------------------ | :--------------------- | :------------------- | :----------------------------------------------------------- | :---------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| 1  | Stripe Payments + Connect Express (Accounts v2)         | Financial rails        | MVP                  | **Shipped** in test mode; live mode never exercised          | `FINANCE_BACKEND_LIVE`                                            | `core/stripe.ts` · `services/finance/{PaymentBackendService,stripe-rails,stripe-webhook}.ts` |
| 2  | Stripe Identity (Level 2 KYC)                           | Identity               | MVP                  | **Shipped** (test)                                           | same + `security.platform_params.identity_sessions_per_day`       | `PaymentBackendService.createIdentitySession`                                                |
| 3  | Stripe Connect onboarding as KYB (Level 3)              | Identity               | MVP                  | **Shipped** (test)                                           | same                                                              | `PaymentBackendService.startKybOnboarding`                                                   |
| 4  | Voyage AI `voyage-4` (`api.voyageai.com` only, T5)      | AI / embeddings        | MVP (off by default) | **Wired · gated off**                                        | `EMBEDDINGS_ENABLED` (+ `pj.dev.embeddings` in development)       | `services/search/{EmbeddingBackendService,voyage-client,embedding-sync}.ts`                  |
| 5  | Microsoft Presidio Analyzer + Anonymizer                | Content safety         | MVP (Tier 3)         | **Built · gated off** (T&S SN6, #653): Tier 3 drains after commit, once `MODERATION_BACKEND_LIVE` is on | `MODERATION_BACKEND_LIVE` (SN3) · `MODERATION_CRON_SECRET` (SN6) | `services/moderation/ModerationBackendService.ts`, `packages/types/comms/pii-recognizers.ts` |
| 6  | NudeNet + Presidio Image Redactor                       | Content safety         | MVP (public media)   | **Built · gated off** (T&S SN3, #645): every public picture   | `MODERATION_BACKEND_LIVE` (+ `pj.dev.moderation` in development)  | `services/media/publication-gate.ts` (+ `files/public-copy.ts`)                                       |
| 7  | ClamAV                                                  | Upload hygiene         | MVP                  | **Built · gated off** (T&S SN1, #621): every promote scanned   | `MALWARE_SCAN_LIVE` (+ `pj.dev.malware` in development)           | `services/files/malware-scan.ts` (+ `av-rescan.ts`), `core/safety-node.ts`                   |
| 8  | VirusTotal                                              | Upload hygiene         | Growth, optional     | **Stub**: an unused key in a defective Edge Function         | none                                                              | none (see §6.4)                                                                              |
| 9  | Google Web Risk (§6.5; replaced Safe Browsing v4, T5)   | Link safety            | MVP                  | **Wired · gated off**; unchecked is `unscannable` (#624)     | `FILES_BACKEND_LIVE`                                              | `services/files/link-reputation.ts`                                                          |
| 10 | Google Calendar + Meet                                  | Connector              | MVP                  | **Wired · gated off**: consent and refresh; no room or sync  | `INTEGRATIONS_BACKEND_LIVE` + `integrations.providers.is_enabled` | `services/integrations/IntegrationsBackendService.ts`                                        |
| 11 | Google Drive                                            | Connector              | Growth               | **Wired · gated off**: consent, listing and the tree (#394)  | same                                                              | `services/integrations/adapters/GoogleDriveAdapter.ts`                                       |
| 12 | Microsoft Graph (Outlook, Teams, OneDrive / SharePoint) | Connector              | MVP / Growth         | **Wired · gated off**: consent and refresh; no room or sync  | same                                                              | `IntegrationsBackendService.ts` · `adapters/OneDriveAdapter.ts`                              |
| 13 | Zoom (OAuth + presence webhooks)                        | Conferencing           | MVP                  | Presence webhook **Shipped**; OAuth **Wired · gated off**    | `ZOOM_WEBHOOK_SECRET` present                                     | `services/sessions/presence/zoom.ts`                                                         |
| 14 | Web Push (VAPID)                                        | Outbound               | MVP                  | **Built (COMMS NT4), no keys yet**                           | the three VAPID keys well formed + `security.feature_flags['comms.dispatch_webhook']` | `services/comms/transport-webpush.ts` (the dispatcher's push transport) · `PushDeviceBackendService.ts` · `static/sw.js` |
| 15 | Apple Push Notification service                         | Outbound               | Growth (native app)  | **Planned (SSOT)**                                           | same                                                              | same                                                                                         |
| 16 | Firebase Cloud Messaging (HTTP v1)                      | Outbound               | Growth (native app)  | **Planned (SSOT)**                                           | same                                                              | same                                                                                         |
| 17 | Transactional email                                     | Outbound               | **MVP blocker**      | GoTrue → Mailpit locally; the app's transport is built (Resend, Decision #391) and has no key in any environment yet | none                                                              | `services/mail/transport.ts` `configuredTransport()`                               |
| 18 | Twilio SMS                                              | Outbound / Level 1 KYC | Growth               | Config scaffold only (`[auth.sms.twilio]`)                   | GoTrue config                                                     | none                                                                                         |
| 19 | Cloudflare Turnstile                                    | Bot mitigation         | MVP                  | **Built** (#447): GoTrue CAPTCHA + `/join` verified          | none                                                              | `core/turnstile.ts` · `CaptchaField` · `@projective/ui` `Captcha`                            |
| 20 | Supabase Storage (12 buckets)                           | Storage                | MVP                  | **Shipped**                                                  | `FILES_BACKEND_LIVE` for the hub                                  | `core/storage-*.ts` · `services/files/*` · `services/media/*`                                |
| 21 | Supabase Vault                                          | Secrets                | MVP                  | **Shipped**; secrets provisioned nowhere yet (#203 (b))      | none                                                              | `ops.fn_dispatch_http_job`                                                                   |
| 22 | The `ENCRYPTION_KEY` token vault                        | Key management         | Growth               | **Built**: the envelope (§9.4, ruling C4 (c))                | `INTEGRATIONS_BACKEND_LIVE`                                       | `services/integrations/token-vault.ts`                                                       |
| 23 | AWS STS (S3 platform principal)                         | Connector infra        | Growth               | **Wired · gated off**                                        | `INTEGRATIONS_BACKEND_LIVE`                                       | `adapters/{aws,sigv4,S3Adapter}.ts`                                                          |
| 24 | Supabase Edge Functions                                 | Compute                | MVP                  | `scan-file` is a legacy mock (**defect**, §9.5)              | per function                                                      | `supabase/functions/`                                                                        |
| 25 | An edge: Cloudflare CDN + Workers, or equivalent        | Edge                   | Marketplace launch   | **Proposed** (Decision #393): the storage edge host and the sandbox origin | **Proposed** `ASSET_SANDBOX_ORIGIN`                               | Stateless; the app is its origin (`ASSET_DELIVERY_ARCHITECTURE.md` §7)                |
| 26 | Protection worker (self-hosted, Zone D)                 | Asset protection       | Marketplace launch   | **Proposed** (Decision #393): rendering, signatures, extraction | **Proposed** `PROTECTION_BACKEND_LIVE`                            | `services/protection/` (`ANTI_PIRACY_ENGINE.md` §6.1)                                 |
| 27 | Reverse image search: Google Cloud Vision Web Detection; TinEye and others to assess | Asset protection       | Growth               | **Proposed** (Decision #393): public previews only, never private content | same                                                              | `services/protection/` (`ANTI_PIRACY_ENGINE.md` §7.4)                                 |
| 28 | Sightengine (`api.sightengine.com`; ruling T2 (b), (c))  | Content safety         | MVP (public media and text) | **Built · gated off** (T&S SN4, #651): violence and hate symbols on every public picture the node passed, hate, abuse and threats in public copy; Glass Front material only. Off until a human signs its data-processing terms | `HOSTED_MODERATION_LIVE` + `SIGHTENGINE_API_USER` / `SIGHTENGINE_API_SECRET` (+ `pj.dev.moderation` in development) | `services/moderation/sightengine.ts` · `public-text-screen.ts` · `media/publication-gate.ts` |
| 29 | A known-image hash list (PhotoDNA Cloud Service or an equivalent; counsel's choice, ruling T5 ⚖️) | Content safety         | Before public launch, pending counsel | **Built · gated off** (T&S H1, #731): every picture an upload admits, in both zones, meets the matcher before it leaves quarantine; only the `none` matcher is wired, and a match holds the file for preservation (`files.item_holds`) | `HASH_MATCH_LIVE` (off until counsel rules) | `services/files/known-image-match.ts` · `services/files/admission.ts` |
| 30 | DigitalOcean Managed Caching (Valkey; LON1, VPC; #757)  | Shared cache tier      | Second app instance  | **Built · unset** (RT2): the shared tier's adapter           | `SHARED_STORE_URL` (a `rediss://` URL)                            | `core/shared-store-valkey.ts` (picked in `core/kv.ts`)                                       |

### 1.2 What blocks an MVP go-live

In order of risk:

1. **Transactional email.** The transport is built, and until it has a key, in production
   `services/mail/transport.ts` reports
   `delivery:
   "unavailable"`. GoTrue's auth mail also needs a production SMTP block, because the
   built-in sender is rate-limited and is not meant for production. No account can be confirmed
   reliably without it. See §8.5.
2. **Malware scanning.** The Storage Lifecycle promises a scan between quarantine and promotion
   (`SYSTEM_ARCHITECTURE.md` §Storage Lifecycle). The only check today is a magic-byte sniff. See
   §6.4.
3. **The publication gate.** Decision #148 makes automated screening **required** before anything
   reaches a public bucket. Built (T&S SN3, #645) and gated by `MODERATION_BACKEND_LIVE`: until a
   hosted target's node answers `/screen/*`, every publication there answers 503. See §6.3.
4. **CAPTCHA on GoTrue.** The anon key is public by design, so `/auth/v1/signup` is reachable
   without going through the app at all. Built locally (Decision #447); each deployed environment
   still needs its own widget, its keys and the dashboard secret. See §9.1.
5. **Stripe live configuration.** The event destinations, the restricted key, Identity activation
   and the Connect platform profile are not set up, and the manual test-mode run is still
   outstanding (`SYSTEM_ARCHITECTURE.md` §1.3: hosted onboarding, the 3-D Secure UI and live
   `stripe listen` were "not exercised"). See §4.
6. **Link safety.** The Safe Browsing Lookup API v4 is licensed for non-commercial use, so
   `link-reputation.ts` calls Google Web Risk (ruling T5). Each environment still needs a Google
   Cloud project and a key restricted to Web Risk. See §6.5.
7. **Presidio Tier 3.** This is desirable but can trail the others. Tier 2 (`comms.mask_pii`) is the
   guarantee. Tier 3 supplies evidence for the Consequences ladder. See §6.2.

Connectors (§7) and the token vault (§9.4) **do not** block the MVP. No connector is enabled, and a
NULL `fn_conferencing_provider` is a normal answer: the session falls back to a manual link
(`SYSTEM_ARCHITECTURE.md` §3.2).

### 1.3 Cost drivers and controls

This section lists what drives each provider's cost and the control that bounds it. Unit prices
change and belong in the finance model, not here.

| Provider                  | Cost driver                                            | Control that already exists or is proposed                                                                            |
| :------------------------ | :----------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- |
| Stripe Identity           | One billed check per started session                   | `identity_sessions_per_day` (5) in `security.platform_params`, enforced by `finance.begin_identity_verification`      |
| Stripe Connect            | Active connected accounts and payout volume            | Accounts are created only at onboarding; withdrawals have a `min_withdrawal_minor` floor (Decision #202)              |
| Voyage                    | Tokens per query and per document                      | A two-level query cache (LRU + the shared tier), a token bucket, a circuit breaker, and skip-on-unchanged-hash re-embeds (§5) |
| Safety node               | One VM, flat cost                                      | CPU only. The proactive screen is spent only on the public zone (Decision #148)                                       |
| Web Risk                  | Lookups per month, beyond a free tier                  | A per-URL verdict cache (safe 1 h, flagged 24 h); lookups happen only for posted links, never on page loads           |
| Email                     | Messages per month                                     | The digest cadence and the collapse rules in `comms.notification_types`                                               |
| Turnstile                 | Free tier                                              | n/a                                                                                                                   |
| Push (VAPID / APNs / FCM) | Free at the gateway                                    | Revoke dead devices: at once on 404/410, and after a day of failures (`fn_reap_dead_devices`, #567)                                                               |

---

## 2. Topology, trust zones and the network edge

```text
                     ┌─────────────────────────── Zone A: public internet ───────────────────────────┐
Browser / PWA ──────►│ Fresh app (Deno)  thin routes → fat services (@server/services/*)              │
 Stripe.js ◄────────►│   │                                                                            │
 Turnstile widget    │   ├── Zone C: Supabase ── Postgres (RLS) · GoTrue · Storage · Realtime          │
                     │   │        │  pg_cron + pg_net ──(bearer from Vault)──► /api/*/cron/* (Zone B)    │
                     │   │        │  comms trigger ──pg_net──► /api/comms/dispatch (Zone B, #344 (a))    │
                     │   │        └─ Vault (cron + dispatch secrets)                                    │
                     │   │                                                                            │
                     │   ├── Zone D: safety node (private link only) ── Presidio · NudeNet/OCR · ClamAV  │
                     │   │                                                                            │
                     │   └── Zone E: SaaS ── Stripe · Voyage · Web Risk · Turnstile siteverify ·        │
                     │                      Google / Microsoft / Zoom APIs · email · push gateways ·   │
                     │                      AWS STS                                                    │
                     └────────────────────────────────────────────────────────────────────────────────┘
Inbound webhooks: Stripe ─► /api/finance/webhooks/* · Zoom, Google, Graph ─► /api/integrations/webhooks/* ·
                  (Proposed) email ─► /api/comms/webhooks/*
```

| Zone           | What runs there                                              | Holds credentials for                                                                        | Never holds                                      |
| :------------- | :----------------------------------------------------------- | :------------------------------------------------------------------------------------------- | :----------------------------------------------- |
| A: browser     | Islands, Stripe.js, the Turnstile widget, the service worker | Publishable or site keys only, each delivered by a server response                           | Any secret or env value (islands never read env) |
| B: app (Deno)  | Thin routes, fat services, the media worker pool             | The Stripe secret, Voyage, Web Risk, OAuth clients, cron bearers, the VAPID private key, STS, the vault key | Plaintext DEKs beyond one request                |
| C: Supabase    | Postgres, GoTrue, Storage, Edge Functions, Vault             | Vault cron and dispatch secrets, GoTrue SMTP/captcha (no Edge secrets: the dispatcher reads the app env, #344 (a)) | OAuth tokens in clear (envelope only)            |
| D: safety node | Presidio, NudeNet/OCR, ClamAV, a gateway                     | One inbound bearer or mTLS identity                                                          | Any payload after scoring (no volumes)           |
| E: SaaS        | Third parties                                                | n/a                                                                                          | Private-zone content (§3.5)                      |

### 2.1 Inbound endpoints

Every inbound endpoint follows the webhook standard in §3.3. A new route lands in
[`ROUTING.md`](../architecture/ROUTING.md) in the same change as its handler.

| Endpoint                                             | Caller                                            | Verification                                                                                                   | Secret                                                    | Idempotency                                                             | Status                    |
| :--------------------------------------------------- | :------------------------------------------------ | :------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------- | :---------------------------------------------------------------------- | :------------------------ |
| `POST /api/finance/webhooks/stripe`                  | Stripe, from the account and Connect destinations | `Stripe-Signature` (HMAC-SHA256 over the raw body, 300 s tolerance, Web Crypto), checked against either secret | `STRIPE_WEBHOOK_SECRET` · `STRIPE_CONNECT_WEBHOOK_SECRET` | `finance.idempotency_keys` `stripe:<evt>`, claimed with the effects     | **Shipped**               |
| `POST /api/finance/webhooks/stripe-v2`               | Stripe thin events (Accounts v2)                  | same                                                                                                           | `STRIPE_THIN_WEBHOOK_SECRET`                              | Re-reads the account; `sync_payout_account` is idempotent               | **Shipped**               |
| `POST /api/integrations/webhooks/zoom`               | Zoom Event Subscription                           | `x-zm-signature` `v0` HMAC, 300 s; the URL-validation challenge is answered only after verification            | `ZOOM_WEBHOOK_SECRET`                                     | `integrations.webhook_deliveries (provider_slug, external_delivery_id)` | **Shipped**; `/api/sessions/webhooks/zoom` re-exports it until the app is re-pointed |
| `GET /api/integrations/callback`                     | OAuth providers, via a browser redirect           | `integrations.consent_states.state` (≥ 22 chars, single use, ~10 min) + PKCE verifier                          | per-provider client secret                                | `consent_states.consumed_at`                                            | **Shipped**; no provider enabled |
| `POST /api/integrations/webhooks/[provider]`         | Google channels, Graph subscriptions              | `X-Goog-Channel-Token` / Graph `clientState` against `webhook_subscriptions.verification_token`                | per channel                                               | `integrations.webhook_deliveries (provider_slug, external_delivery_id)` | **Shipped**; pushes are acknowledged until calendar sync lands |
| `POST /api/comms/webhooks/resend` (Twilio's is NT5) | The email provider (Svix)                         | Svix `svix-signature`: an HMAC-SHA256 over `${svix-id}.${svix-timestamp}.${body}`, 300 s, constant time, before parsing | `RESEND_WEBHOOK_SECRET`                                   | `comms.delivery_events (provider, provider_event_id)`, claimed with the effect (`fn_record_delivery_event`) | **Shipped** (COMMS NT3)    |
| `POST /api/comms/dispatch`    | pg_net, from the `comms.notifications` trigger (`fn_dispatch_notification`)      | A Vault-held bearer of ≥ 32 chars, compared in constant time; anything else gets 404 (#339 N3 (c))                                | `COMMS_DISPATCH_SECRET`                                   | `comms.fn_claim_deliveries` (`SKIP LOCKED`) and forward-only results                            | **Shipped** (NT2, #344 (a)); no transport yet        |
| `POST {SUPABASE_URL}/functions/v1/scan-file`         | Anyone (`verify_jwt = false`)                     | **None**                                                                                                       | none                                                      | none                                                                    | **Defect** (§9.5)         |
| `POST /api/{finance,user,scheduling,contact,integrations,comms}/cron/*` | pg_net (`ops.fn_dispatch_http_job`)               | A bearer of ≥ 32 chars; anything else gets 404                                                                 | `*_CRON_SECRET` · `COMMS_DISPATCH_SECRET`                                           | Per job (`SYSTEM_ARCHITECTURE.md` §Scheduled jobs)                      | **Shipped**               |

### 2.2 Outbound egress

These are the hosts each runtime must reach. The table feeds the production firewall and the Deno
`--allow-net` manifest (`SYSTEM_ARCHITECTURE.md` §Runtime: "never `--allow-all` in production").

| Runtime        | Hosts                                                                                                                                                                                                                                                                                                                                                                                                                            |
| :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App (Zone B)   | `api.stripe.com` · `api.voyageai.com` · `webrisk.googleapis.com` · `challenges.cloudflare.com` · `oauth2.googleapis.com` · `www.googleapis.com` · `login.microsoftonline.com` · `graph.microsoft.com` · `zoom.us` · `api.zoom.us` · `api.resend.com` · the Web Push services (NT4's allowlist, `isPushEndpoint`: `fcm.googleapis.com`, `android.googleapis.com`, `push.services.mozilla.com`, `notify.windows.com`, `push.apple.com` and their subdomains, https only) · `api.dropboxapi.com` · `content.dropboxapi.com` · `sts.{region}.amazonaws.com` · `kms.{region}.amazonaws.com` · the email API host · `api.sightengine.com` (T&S SN4: Glass Front pictures and public copy only) · the safety node's private address · the Supabase origin |
| App, exception | **Arbitrary hosts.** The link scanner (`link-fetch.ts`) and custom S3-compatible endpoints connect to a host a person chose, through a pinned, guarded socket. The app's `--allow-net` therefore cannot be a closed list while those paths are live. The guards (§6.5) are the control, not the permission flag.                                                                                                                 |
| Edge Functions | `api.push.apple.com` · `fcm.googleapis.com` · `oauth2.googleapis.com` (APNs and FCM, Growth, if they ever run here). Web Push no longer needs this row: the dispatcher is a Fresh route (#344 (a)), and its push transport (NT4) dials only the push services in the app row's allowlist, so a crafted subscription cannot make the server POST to an arbitrary host.                                                                                                                                                                                           |
| Safety node    | `database.clamav.net` (freshclam) only. Everything else is denied. Models are baked into the images at build time.                                                                                                                                                                                                                                                                                                               |
| Monitor (**Proposed**, Decision #393) | **Arbitrary hosts**, through guarded sockets, plus the search providers. It cannot live on the safety node, whose egress is closed, so it runs apart and holds no seeds, originals or storage credentials (`ANTI_PIRACY_ENGINE.md` §7.4). |

---

## 3. Cross-cutting contracts

### 3.1 Where each secret lives

| Store                                                                   | Holds                                                                                                                                                         | Read by                                       | Provisioned by                                                       | Rotation                               |
| :---------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------- | :------------------------------------------------------------------- | :------------------------------------- |
| App env (`.env.local` locally; the host's secret manager when deployed) | Stripe, Voyage, link safety, OAuth clients, cron bearers, the S3 principal, the vault key, Turnstile (#447), email (NT3), the VAPID keys (NT4), the shared tier's Valkey URL (#757), (**Proposed**) the safety-node bearer | `packages/backend/core/env.ts` → fat services | Operator, per environment                                            | Redeploy                               |
| Supabase Vault (`vault.secrets`)                                        | `CRON_APP_URL`, `*_CRON_SECRET`, `COMMS_DISPATCH_SECRET` (#344 (a))                                                                                   | pg_net dispatchers inside Postgres            | `SELECT vault.create_secret('<value>', '<NAME>')` per environment    | `vault.update_secret(id, '<value>')`   |
| Edge Function secrets                                                   | None planned: the dispatcher and its transports read the app env (#344 (a)); `scan-file` is a defect (§9.5)                                                 | Edge Functions (`Deno.env.get`)               | `supabase secrets set`                                               | Set again with `supabase secrets set`  |
| Enveloped rows (`integrations.connection_secrets`)                      | Per-user OAuth access and refresh tokens; S3-compatible key pairs                                                                                             | `token-vault.ts`, service role only           | The consent callback                                                 | Two-key ring, then a re-seal (§9.4)    |
| GoTrue configuration                                                    | The Google **sign-in** client, SMTP credentials, the captcha secret, Twilio                                                                                   | GoTrue                                        | `supabase/config.toml` `env(...)` locally; the dashboard when hosted | Dashboard / CLI                        |
| Browser-visible, served by a route                                      | The Stripe publishable key, the Turnstile site key, the VAPID public key                                                                                      | Islands, through `/api/*` responses           | App env                                                              | With their secret pair                 |

> **Terminology flag (Decision #335 (k)).** `SYSTEM_ARCHITECTURE.md` §Runtime & API Security says
> sensitive keys "are stored in **Supabase Vault** and accessed via environment variables in Edge
> Functions". Supabase Vault (`vault.secrets`, read by SQL) and Edge Function secrets
> (`supabase secrets set`, read by `Deno.env`) are two different stores. The app reads the Stripe
> key from its own env, not from either of them. The table above is what the code does. The sentence
> needs a human-approved rewording.

### 3.2 Gate and placeholder semantics

These rules come from the Environment Variable Contract and are summarised here only so each
provider section can refer to them:

- A secret whose value is `XXXX-XXXX` or the wrong shape **counts as absent** at its reader (for
  example `core/stripe.ts` key-shape validation, `linkSafetyKey()`, `usableSecret()`).
- Every `*_BACKEND_LIVE` gate is a boolean that defaults to the literal `false`.
- A provider is **on** only when its gate is true **and** its key is well formed. A connector also
  needs its `integrations.providers.is_enabled` row, which ships on for Google, Microsoft and Zoom
  (Decision #386), so credentials are what offer one. Production never honours a `pj.dev.*` cookie.

Each provider fails in a fixed direction:

| Provider         | When it is unavailable                                                                             | Direction                   |
| :--------------- | :------------------------------------------------------------------------------------------------- | :-------------------------- |
| Stripe           | 503, "not connected here"; no money moves                                                          | Fail closed                 |
| Voyage           | Heuristic ranking for that request, plus one `[embeddings]` log line                               | Fail open (harmless)        |
| Link reputation  | `unavailable`; the guards still run; the link is `unscannable`, not `safe`, behind `/exit` (#624)  | Fail safe                   |
| Publication gate | 503, retryable; nothing is published unscreened (Decision #148)                                    | Fail closed                 |
| Hosted classifier (Sightengine) | **Built** (SN4): 503, retryable; no public picture published and no public copy saved unscreened. Production with `HOSTED_MODERATION_LIVE` off refuses the same way | Fail closed                 |
| Malware scan     | **Built** (SN1): 503 and the row returns to `pending_upload` so the client can retry; production with the gate off refuses the same way (#621 (A)) | Fail closed                 |
| Presidio Tier 3  | The queue backs up; Tier 2 still masks                                                             | Fail open (the floor holds) |
| Turnstile        | **Built** for `/join` (#447): production refuses (503); development with no secret skips and logs  | Fail closed (prod)          |
| Email            | `logged` in development; `unavailable` in production, and the UI says no mail went out             | Surfaced                    |
| Push             | Deliveries stay pending: `fn_process_queue` runs (`00005060`), no push transport yet               | Deferred                    |
| Connectors       | 409 / 503 refusal in words; a manual link is the fallback                                          | Fail closed                 |

### 3.3 The webhook standard

The Stripe and Zoom handlers set the house pattern. Every new inbound endpoint copies it:

1. **Read the raw body with a cap** (Zoom: 256 KiB, checked on `Content-Length` and again on the
   bytes read). A signature covers bytes, so never parse before verifying.
2. **Verify the signature with a timing-safe comparison**, with a 300 s tolerance on the signed
   timestamp. Answer any challenge or handshake only **after** verification. An unsigned challenge
   answer is a signing oracle (`presence/zoom.ts`). Two providers cannot meet this as written
   (Decision #383 (e)). Graph's `validationToken` handshake is unsigned by design: it is echoed back
   as `text/plain` and signs nothing, so it is no oracle. A Google Calendar push has no signature:
   the credential is the per-channel `X-Goog-Channel-Token`, compared in constant time with the
   stored row, so the adapter looks its secret up per channel.
3. **Claim an idempotency key in the same transaction as the effects.** The keys are `stripe:<evt>`
   in `finance.idempotency_keys`, `comms.delivery_events (provider, provider_event_id)` and
   `integrations.webhook_deliveries (provider_slug, external_delivery_id)`. A calendar push claims
   none: its one effect is to mark a calendar due, so a replay changes nothing and a ledger row per
   push would only grow.
4. **Status codes:** 2xx for handled, replayed **and** ignored events. 400 for a forged or stale
   delivery. 5xx **only** to ask for a redelivery, for example when a settlement has no ledger row
   yet (`requireLedgerRow`, Decision #200).
5. **Log the event id and type only**, never the payload.
6. **Thin events carry ids, not state.** Re-read the object from the provider before acting
   (Accounts v2; Graph change notifications without resource data).

### 3.4 Sub-processor and GDPR register

| Provider                                          | Personal data it receives                                                                                                        | Zone             | Basis                                | Before go-live                                                                                          |
| :------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------- | :--------------- | :----------------------------------- | :------------------------------------------------------------------------------------------------------ |
| Stripe (Payments, Connect, Identity)              | Collected **by Stripe directly**: card, bank, legal name, date of birth, ID document, selfie. Projective stores opaque ids only. | Money            | Contract; legal obligation (KYC/AML) | Stripe DPA; Identity data-retention settings; list Stripe in the privacy notice                         |
| Voyage AI (`api.voyageai.com` only, T5)           | Public catalogue text, plus **search queries**, which can contain whatever a person types                                        | Public           | Legitimate interest                  | DPA. Confirm no-training and retention terms in writing, and keep `EMBEDDINGS_ENABLED=false` until then |
| Google Web Risk                                   | Full URLs posted in messages and attachments                                                                                     | Private metadata | Legitimate interest (security)       | Google Cloud DPA. Disclosed in Decision #128                                                            |
| Cloudflare Turnstile                              | IP address and browser signals                                                                                                   | Public           | Legitimate interest                  | Cloudflare DPA. Projective also stores `ip` + `token_prefix` and must purge them (§9.1)                 |
| Email provider                                    | Recipient address and name, a guest's with no account included; message content (links, notification text)                                                           | Account          | Contract                             | DPA, EU region if offered, provider log retention configured                                            |
| Push gateways (Apple, Google, Mozilla, Microsoft) | Device endpoint or token; payload (end-to-end encrypted for Web Push, readable by the gateway for APNs/FCM)                      | Account          | Contract                             | The payload-minimisation rule (§3.5, rule 4)                                                            |
| Google / Microsoft / Zoom                         | The connection owner's account id and email; the meeting metadata Projective creates                                             | Private          | Contract (user-initiated)            | The attendee rule (§3.5, rule 5); revoke on disconnect and on erasure                                   |
| Twilio                                            | Phone number, OTP                                                                                                                | Account          | Contract                             | DPA; SMS-pumping geo permissions                                                                        |
| AWS STS                                           | None                                                                                                                             | n/a              | n/a                                  | CloudTrail on                                                                                           |
| Safety node (self-hosted)                         | Message text, images and file bytes, **inside Projective's own infrastructure**                                                  | Private          | Legitimate interest                  | Not a sub-processor. No volumes, no payload logging (§6.1)                                              |
| DigitalOcean Managed Caching (Valkey; #757)       | Session ids (the session guard's 30 s answers) and query vectors; search text only as a SHA-256; the rest is public data         | Account          | Legitimate interest                  | Only once `SHARED_STORE_URL` is set. Confirm the host's DPA covers it; LON1, the app's VPC, `rediss://` |
| Sightengine (T&S SN4; ruling T2 (b), (c))         | **Glass Front material only:** a picture bound for a public surface (the screened still and the frames the node sampled) and public copy (a headline, a bio, listing, product, article and service copy, a project's brief). Never a private file, a message or a submission (§3.5 rule 2) | Public           | Legitimate interest (platform safety) | Data-processing terms signed, retention and no-training options set, before `HOSTED_MODERATION_LIVE` is turned on; listed in the privacy notice |
| A known-image hash list (T&S H1, if counsel names one) | **None yet:** every picture uploaded, private files included, or its hash, as the provider's contract says | Private | To be set by counsel (likely legal obligation) | Counsel names the provider, the reporting body and who may open held material; a signed agreement; the privacy notice names it; `HASH_MATCH_LIVE` stays false until then |
| VirusTotal (if ever enabled)                      | **SHA-256 hashes only**                                                                                                          | Private metadata | Legitimate interest                  | A Premium licence. Never upload bytes (§6.4)                                                            |

### 3.5 PII exclusion rules

These rules are normative for every integration in this document:

1. **KYC and KYB: opaque references only.** Never store names, dates of birth, document numbers,
   selfies or bank numbers. Store `vs_…`, `acct_…`, `pm_…` and their statuses
   (`SYSTEM_ARCHITECTURE.md` §1).
2. **No private-zone content goes to any SaaS.** That means message bodies, private files, stage
   submissions and dispute evidence. Never send them to Voyage, never to a hosted moderation
   fallback, and never upload them to VirusTotal. The only external call a private item may cause is
   a reputation lookup of a **URL** someone posted.
3. **Credentials never appear in logs, errors, `ServiceResult`s or analytics.** An adapter error
   names the provider and the HTTP status only (`StorageAdapterError` sets the precedent). A token
   is unsealed for one request and never returned.
4. **Push and email previews carry no protected content.** A push payload holds a title, a deep link
   and a notification id. The body is fetched in-app after authentication. A protected-phase message
   never appears in a push or email preview, masked or not.
5. **Calendar attendees are the connection owner only.** An event Projective creates in someone's
   Google, Outlook or Zoom account carries the session title and a Projective link. A counterpart's
   email address is added as an attendee only if that counterpart opted in. Otherwise the room link
   reaches them through Projective.
6. **Minors never reach a provider through discovery.** A minor's profile cannot be `public`
   (`trg_users_public_minor_visibility`), and only public rows are embedded, so a minor's text never
   reaches Voyage. A minor cannot publish hours or accept calls, so no connector creates an event
   for one (Decision #208).
7. **Raw search text is never a cache key.** The embeddings KV key is `sha256Hex(normalised)`.
8. **Erasure reaches the providers (Proposed).** `AccountLifecycleBackendService.sweepDue` also:
   - revokes every OAuth grant at the provider (Google `revoke`, Microsoft and Zoom deauthorize),
     then deletes `connection_secrets`;
   - deletes `comms.device_tokens`;
   - asks the email provider to delete the contact, keeping only the suppression entry the law
     requires.

   Stripe keeps its KYC records under its own legal-retention duty. That is disclosed, not erased.

### 3.6 Dev Context Switcher obligations

Root `CLAUDE.md` §5: every new simulatable axis gets its switcher control in the **same change**
(`DevOverrides` + `DEV_DEFAULTS`, the `DevOption` list, the `DevContextPanel` control, and
`reflect()` set **and** delete, in `apps/web/features/devtools/` and `apps/web/utils/dev-seam.ts`).
Existing provider axes: `pj.dev.embeddings` (semantic ranking), `pj.dev.payout` (the earning gate,
with `POST /api/finance/verify/force`).

These **Proposed** axes land with their providers. Each is a cookie honoured only under
`DENO_ENV=development` and forwarded by routes only under `IS_DEV`, following `pj.dev.embeddings`:

| Cookie              | Values                                        | Drives                                                                                          |
| :------------------ | :-------------------------------------------- | :---------------------------------------------------------------------------------------------- |
| `pj.dev.moderation` | `auto` · `clean` · `flagged` · `unavailable`  | **Built** (SN3, SN4): the publication gate's verdict without the safety node or Sightengine (§6.3), and the public-copy text screen's |
| `pj.dev.malware`    | `auto` · `clean` · `infected` · `macros` · `encrypted` · `unavailable` | **Built** (SN1; `macros` and `encrypted` by #662): the upload scan's verdict without ClamAV (§6.4), for all three upload pipelines; `macros` and `encrypted` answer `clean` with that flag |
| `pj.dev.captcha`    | `auto` · `pass` · `fail` · `interactive`      | **Built** (#447): which of Cloudflare's test pairs the widget and `/join`'s verifier use (§9.1) |

---

## 4. Financial and identity rails: Stripe

**Authority:** `SYSTEM_ARCHITECTURE.md` §Integration Blueprints 1, 1.1, 1.2 and 1.3; Decisions #125,
#126, #186, #191, #200 and #202; [`finance-model.md`](../business/finance-model.md) for fees and
thresholds. This section covers operations. It does not restate the money rules.

### 4.1 Architectural role and wiring

Stripe is the fiat rail. **Projective is the ledger of record** (`finance.transactions`, append-only
for every role). The pattern is **Separate Charges & Transfers** on an **Accounts v2** platform:
connected accounts are `dashboard: "express"` with the **recipient** configuration, and the platform
is the fees and losses collector.

| Concern                                                                              | File                                                                                                                                                     |
| :----------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lazy client, key-shape validation, live-key boot guard, signature check              | `packages/backend/core/stripe.ts` (`STRIPE_API_VERSION = "2026-08-26.dahlia"`, `npm:stripe@22`, `assertStripeKeyAllowed` called from `apps/web/main.ts`) |
| Object builders (PaymentIntent, Transfer, v2 Account, AccountLink, Identity session) | `packages/backend/services/finance/stripe-rails.ts`                                                                                                      |
| Orchestration                                                                        | `services/finance/PaymentBackendService.ts` · `live-payments.ts`                                                                                         |
| Webhooks                                                                             | `services/finance/stripe-webhook.ts` ← `apps/web/routes/api/finance/webhooks/{stripe,stripe-v2}.ts`                                                      |
| Sweeps                                                                               | `payout-sweep.ts` · `scheduled-deposits.ts` ← `/api/finance/cron/{payouts,deposits}`                                                                     |
| Browser                                                                              | `apps/web/features/payments/core/stripe-js.ts` (Stripe.js loaded on demand) · CSP in `apps/web/utils/csp.ts`                                             |
| Zod SSOT                                                                             | `@projective/types/finance` (`payments.ts`)                                                                                                              |
| Database doors                                                                       | `00001230`, `00001240` → [`database/finance/Functions.md`](../database/finance/Functions.md)                                                             |
| Proof                                                                                | `deno task smoke:stripe` · `supabase/probes/{ledger_immutability,pending_window,identity_payout_doors}.sql`                                              |

### 4.2 Data contract

Projective stores **only opaque processor references**. Every money-moving call is keyed twice: by a
`finance.idempotency_keys` row, and by Stripe's own `Idempotency-Key`, which is derived from that
row.

| Table · column                                                  | Holds                                                    | Shape               |
| :-------------------------------------------------------------- | :------------------------------------------------------- | :------------------ |
| `finance.inbound_payments.provider_ref`                         | PaymentIntent id                                         | `pi_XXXX-XXXX`      |
| `finance.processor_customers.customer_ref`                      | Customer id                                              | `cus_XXXX-XXXX`     |
| `finance.saved_cards.stripe_payment_method_id`                  | PaymentMethod id (never a PAN, expiry or CVC)            | `pm_XXXX-XXXX`      |
| `finance.payment_methods.external_ref`                          | Funding PaymentMethod, or Connect external account id    | `pm_…` / `ba_…`     |
| `finance.verification_cases.provider_ref`                       | Identity VerificationSession id, or a Connect account id | `vs_…` / `acct_…`   |
| `finance.payouts.provider_ref` · `bank_payout_ref`              | Transfer id · the connected account's Payout id          | `tr_…` · `po_…`     |
| `finance.chargebacks.provider_ref`                              | Dispute id                                               | `du_…` / `dp_…`     |
| `finance.idempotency_keys`                                      | `stripe:<evt>` event claims and request keys             | text                |
| `org.freelancer_profiles.kyc_*` · `org.business_profiles.kyb_*` | Verdict **caches**, written only by processor doors      | status + timestamps |

**Encryption.** None of these columns is a secret, so none is enveloped. Their protection is RLS
plus processor-only write doors (`apply_identity_event`, `sync_payout_account`, …). **Excluded by
rule:** any card data (PCI scope stays with Stripe Elements), any identity document or biometric,
and any bank number.

### 4.3 Setup runbook

**A. Environments.**

- Use one **Stripe sandbox** per non-production environment (`stripe sandbox create`) and live mode
  for production only.
- Never share a sandbox between staging and a developer machine: webhook destinations are
  per-account.
- Store test keys only in `.env.local` (Decision #125 (i)).

**B. Connect platform profile** (Dashboard → Connect → Settings):

1. Platform profile: **marketplace**, funds flow **Separate charges and transfers**, connected
   account type **Express**. Accounts v2 are created by API with `dashboard: "express"`,
   `configuration.recipient` requesting `stripe_balance.stripe_transfers`, and
   `defaults.responsibilities.{fees_collector,losses_collector} = "application"`. Never use the v1
   `type: "express"`.
2. Branding (name, icon, brand colour) for hosted onboarding and the Express dashboard.
3. Connected-account payouts: **automatic**. The bank-payout reconciliation reads balance
   transactions with the `payout` filter, which covers automatic payouts only (Decision #202).
4. Supported countries, matching `finance-model.md`'s launch markets.
5. The support email, phone and statement descriptor that Express onboarding shows.

**C. Identity** (Dashboard → Identity): activate it (an application review). Configure the session
builder (`identitySessionParams` in `stripe-rails.ts`) for **document + matching selfie with live
capture** (Level 2 liveness, `PRODUCT_SPEC.md` §Identity Verification). Set the shortest
verification-data retention that compliance allows. Stripe holds the images and Projective never
does.

**D. A restricted API key** (`rk_…`; Dashboard → Developers → API keys → Create restricted key). The
permissions below are derived from the SDK calls in `services/finance/*`. Grant nothing else.

| Resource                            | Access                                      | Used by                                                                    |
| :---------------------------------- | :------------------------------------------ | :------------------------------------------------------------------------- |
| PaymentIntents                      | Write                                       | `paymentIntents.create` / `retrieve` (escrow, top-up, checkout, recurring) |
| SetupIntents                        | Write                                       | `setupIntents.create` / `retrieve` (save a card)                           |
| Customers                           | Write                                       | `customers.create`                                                         |
| PaymentMethods                      | Read                                        | `paymentMethods.retrieve`                                                  |
| Transfers                           | Write                                       | `transfers.create` / `list` (payouts, the stale sweep)                     |
| Balance transactions                | Read                                        | `balanceTransactions.list` with `Stripe-Account` (bank payout resolution)  |
| Identity verification sessions      | Write                                       | `identity.verificationSessions.create`                                     |
| Accounts (v2) and Account Links     | Write                                       | `v2.core.accounts.create` / `retrieve` · `v2.core.accountLinks.create`     |
| Connect (act on connected accounts) | As required by the balance-transaction read | `Stripe-Account` header calls                                              |

**E. Event destinations.** Three destinations, each pinned to API version `2026-08-26.dahlia`:

| #  | Destination       | Events from        | URL                                              | Events                                                                 | Secret → env                    |
| :- | :---------------- | :----------------- | :----------------------------------------------- | :--------------------------------------------------------------------- | :------------------------------ |
| 1  | Snapshot: account | Your account       | `{APP_URL}/api/finance/webhooks/stripe`          | exactly `HANDLED_STRIPE_EVENTS` (`packages/types/finance/payments.ts`) | `STRIPE_WEBHOOK_SECRET`         |
| 2  | Snapshot: Connect | Connected accounts | the same URL (it verifies against either secret) | `account.updated` and the `payout.*` events of that list               | `STRIPE_CONNECT_WEBHOOK_SECRET` |
| 3  | Thin events (v2)  | Your account       | `{APP_URL}/api/finance/webhooks/stripe-v2`       | exactly `HANDLED_STRIPE_THIN_EVENTS`                                   | `STRIPE_THIN_WEBHOOK_SECRET`    |

The lists are not restated here. `deno task stripe:preflight` prints them and checks a hosted
account against them: one destination per row, or rows 1 and 2 as one destination with events from
both (`SYSTEM_ARCHITECTURE.md` §1.4, Decision #476).

**F. Payment method domains and the express-pay proof (CK6).** Apple Pay, Google Pay, Link and
PayPal appear in the checkout's Express Checkout Element only on a **registered payment method
domain**, in test mode as in live. Register every host that serves `/checkout/payment`: the apex,
`www` and every staging host (each subdomain separately). Checkout charges on the **platform**
account (Separate Charges & Transfers, Decision #125), so no domain is registered per connected
account. Stripe performs Apple's merchant validation itself, so there is no Apple Merchant ID or
CSR.

1. **Name the hosts.** Set `STRIPE_PAYMENT_METHOD_DOMAINS` to a comma-separated list. Unset, the
   task reads the host of `APP_URL`. Stripe cannot verify `localhost`, `*.localhost`, `*.test` or an
   IP: to test from a developer machine, use an HTTPS tunnel host.
2. **Dry run:** `deno task stripe:domains`. It lists each host, whether Stripe holds it, and each
   wallet's status (`active` / `inactive`, with Stripe's own `error_message`). It makes GET requests
   only and prints no key.
3. **Register (test mode):** `deno task stripe:domains --apply`. This registers a missing host and
   re-validates one whose wallet is inactive. It never re-enables a domain someone disabled, never
   deletes one, and a second run changes nothing. The task refuses a live key everywhere.
4. **Register (live), before go-live:** in the Dashboard (Settings → Payment method domains), add
   the same hosts. Stripe registers live domains in test mode too.
5. **Apple Pay's association file, only if Stripe asks.** The current API verifies Apple Pay
   without one. If a host's Apple Pay status stays `inactive` and its message asks for the file:
   1. Set `STRIPE_APPLE_PAY_DOMAIN_ASSOCIATION` to the body Stripe gives.
   2. Check that `/.well-known/apple-developer-merchantid-domain-association` answers it as
      `text/plain` with no redirect. It answers 404 while the key is unset.
   3. Run `--apply` again to re-validate.
6. **Prove each wallet on a hosted test-mode deployment** (`FINANCE_BACKEND_LIVE=true`, test keys,
   the event destinations of row E pointed at that host). Use a real card in each device wallet:
   Stripe returns a test token for it and charges nothing.
   - **iPhone, Safari, Apple Pay:** buy a product line at `/checkout/payment`. The page lands on
     `/checkout/confirmation?order=…` once, and the order appears in recent orders.
   - **Android, Chrome, Google Pay:** the same purchase, the same landing.
   - **PayPal** (offered only where the account and currency allow it): a desktop browser. Approve
     on Stripe's test page; the browser returns to `/checkout/payment` and lands on the confirmation
     once. Locally the same journey is
     `E2E_STRIPE_PAYPAL=1 deno test … apps/web/tests/e2e/express-return.spec.ts`, with `stripe listen`
     forwarding to the webhook route. The suite's stubbed journeys prove the return's race without a
     key.
7. **Record each run** as a row of the table below (date, host, device and browser, wallet, order
   id, result, who ran it). USER_FLOWS MK-23 flips to ✅ once each of the three wallets has a passing
   row on a hosted domain.

| Date | Host | Device · browser | Wallet | Order | Result | By |
| :--- | :--- | :--------------- | :----- | :---- | :----- | :- |
| —    | —    | —                | —      | —     | —      | —  |

**G. Platform balance.** Transfers need **available** platform balance (`SYSTEM_ARCHITECTURE.md`
§1.3, step 5). Set the platform's own payout schedule to **manual** (Settings → Payouts; Decision
#476 (a), ruled 2026-11-18). An automatic schedule pays out the whole available balance, and that
balance holds escrow longer than any settlement delay, so it would starve a later Transfer. Retained
fees are paid out by hand. `deno task stripe:preflight` fails any other schedule.

**H. Runtime.**

1. Set `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, the three webhook secrets and
   `FINANCE_BACKEND_LIVE=true`.
2. Set `DENO_ENV=production` before a live key. The server refuses to boot otherwise.
3. Provision the Vault secrets `CRON_APP_URL` and `FINANCE_CRON_SECRET`, so that
   `finance-sweep-stale-payouts` and `finance-recurring-deposits` run (§9.3).

**I. Verification.**

1. Run the manual checklist in `SYSTEM_ARCHITECTURE.md` §1.3 against the sandbox.
2. In live mode, run one end-to-end path: a team-owned card funds a stage, a team member's real
   connected account approves and withdraws, then refund it. Record the run in the decision log.

### 4.4 Identity (Level 2) and KYB (Level 3)

- **Level 2.** `POST /api/finance/identity/session` → `begin_identity_verification` (refused after
  `identity_sessions_per_day`) → a Stripe VerificationSession → the client secret goes to Stripe.js
  → the webhook runs `apply_identity_event` → the `kyc_status` / `kyc_verified_at` / `payout_ready`
  cache. A verified case never regresses.
- **Level 3.** `POST /api/finance/verify/kyb` → `startKybOnboarding` → Connect onboarding for the
  business → `account.updated` → `org.business_profiles.kyb_*`. KYB gates **spending** from a
  Business Wallet, never top-ups (Decision #248 (k)).
- **Sanctions screening (PRODUCT_SPEC §AML).** Stripe Identity verifies a document and a face. **It
  is not a sanctions screen.** Screening happens in Stripe's **Connect** onboarding. The
  payout-ready gate (`finance.fn_freelancer_payout_ready`) requires **both** a verified Identity
  case **and** a verified payout account, so every earner and every KYB'd business passes Stripe's
  Connect screening. Individual clients are exempt by rule. This control belongs to Stripe. If
  enterprise buyers need Projective-side screening evidence, a dedicated screening vendor is a
  Growth decision.

### 4.5 Development and production fallbacks

| Condition                                                           | Behaviour                                                                                                                                                                                                |
| :------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FINANCE_BACKEND_LIVE=false`                                        | `/wallet` answers deterministic fixtures and an in-module store. Nothing calls Stripe                                                                                                                    |
| Gate on, key absent, malformed or `XXXX-XXXX`                       | 503, "payments are not connected here"                                                                                                                                                                   |
| A live key (`sk_live_` / `rk_live_`) with `DENO_ENV` ≠ `production` | The server refuses to boot                                                                                                                                                                               |
| `STRIPE_API_BASE` set, a **test** key, not production               | Requests go to **stripe-mock**. stripe-mock has no `/v2/core/accounts`, so the smoke records Connect through the database doors                                                                          |
| `stripe listen`                                                     | One `whsec_` per session. Put the same value in `STRIPE_WEBHOOK_SECRET` and `STRIPE_THIN_WEBHOOK_SECRET`                                                                                                 |
| Development earning gate                                            | Dev Context Switcher → Money → Earning gate → `POST /api/finance/verify/force` (404 unless `DENO_ENV=development`). It writes synthetic `vs_dev_…` / `evt_dev_…` / `acct_DEV…`, which withdrawals refuse |
| A test-mode event on a live deployment, or the reverse              | Acknowledged and ignored                                                                                                                                                                                 |

```bash
docker run -d --name stripe-mock -p 12111:12111 stripe/stripe-mock
deno task smoke:stripe
stripe listen --forward-to localhost:3000/api/finance/webhooks/stripe --forward-thin-to localhost:3000/api/finance/webhooks/stripe-v2 --thin-events "v2.core.account[configuration.recipient].capability_status_updated,v2.core.account.updated"
```

---

## 5. AI and search: Voyage AI

**Authority:** `SYSTEM_ARCHITECTURE.md` §Discovery (Explore) services → "Semantic ranking" and
§Searching & Recommender System; Decision #179.

### 5.1 Architectural role and wiring

Voyage `voyage-4` produces 1024-dimension, unit-length vectors. Discovery blends them into its
heuristic ranking (`SEMANTIC_BLEND_WEIGHT`) and serves the `/view` "Similar" rail from them.

| Concern                         | File                                                                                                      |
| :------------------------------ | :-------------------------------------------------------------------------------------------------------- |
| The single switch               | `isEmbeddingsLive(req?)` in `packages/backend/core/supabase.ts` (gate logic in `core/embeddings-gate.ts`) |
| HTTP client (Voyage only, T5)   | `services/search/voyage-client.ts` (`VOYAGE_PLATFORM_EMBEDDINGS_URL`)                                     |
| Query embedding, cache, breaker | `services/search/EmbeddingBackendService.ts`                                                              |
| Text to embed                   | `packages/backend/core/embedding-text.ts`                                                                 |
| Post-commit re-embed            | `services/search/embedding-sync.ts` (30 s settle, `REEMBED_SETTLE_MS`)                                    |
| Backfill                        | `scripts/embeddings-backfill.ts` (`deno task embeddings:backfill`)                                        |
| Scheduled backfill              | `services/search/embedding-sync.ts` `runScheduledBackfill` (job `search-embeddings-backfill`)             |
| Per-caller query budget         | `services/search/EmbeddingBackendService.ts` (30 a minute per caller, `client` from the route)            |
| Re-rank                         | `services/explore/semantic.ts` · `similarity-cache.ts`                                                    |

### 5.2 Data contract

- **Sent to the provider:**
  - for documents: the public projection only (`embedding-text.ts`): type label · title · category ·
    skills · tags · summary · search description, capped at 2,000 characters;
  - for queries: the normalised search text. A query shorter than 3 characters, or with no letter,
    is never sent.
  - Every call sends `model: "voyage-4"`, `input_type: "query" | "document"` and
    `output_dimension: 1024`.
- **Stored:** `embedding vector(1024)`, `embedding_model`, `embedding_hash` (the SHA-256 of the
  text) and `embedded_at`, in `search.profiles_index`, `projects_index`, `services_index` and
  `catalogue_index`.
- **Indexes:** HNSW `vector_ip_ops` on all four (`00004004_indexes_search.sql`). Inner product ranks
  as cosine because the vectors are unit length.
- **Doors:**
  - writes go through `search.fn_set_embedding`, service role only;
  - reads go through `search.fn_nearest` and `fn_nearest_to_entity`, which return ids and scores
    over public rows;
  - `anon` and `authenticated` cannot select a vector column.
- **Cache:** a per-isolate LRU (512 entries, 6 h), then the shared tier (7 days; SA §The shared
  tier), under
  `["cache","embeddings",model,dims,"query",sha256(normalised)]`.
- **Excluded by rule:** private projects, messages and any non-public row. Minors are excluded
  structurally (§3.5).

### 5.3 Setup runbook

1. **The host is Voyage AI.** Every call goes to `https://api.voyageai.com` with a Voyage platform
   key (`pa-…`) (Decision #340, ruling T5; #339 (d)). A key of any other shape, an Atlas key
   included, counts as absent, so discovery ranks heuristically and nothing is sent (Decision #412
   (d)). MongoDB Atlas is not a processor. Set `VOYAGE_API_BASE` only to point the client at a mock.
2. Put `VOYAGE_API_KEY` in the host's secret store. It is server-only and never logged.
3. Run `deno task db:reset` (local) or apply the migrations (hosted) so that pgvector and the HNSW
   indexes exist.
4. Run **`deno task embeddings:backfill`**: once per environment, and again after every `db:reset`,
   which empties every vector. After that, the hourly `search-embeddings-backfill` job catches up on
   any item whose text changed while its re-embed was lost: put `SEARCH_CRON_SECRET` (at least 32
   characters) in the host's secret store and in Vault under the same name, beside `CRON_APP_URL`.
   It embeds at most 50 items a run and does nothing while `EMBEDDINGS_ENABLED` is false.
5. Optional: share the query cache between processes through the shared tier (SA §The shared tier):
   Deno KV under `--unstable-kv` (`deno task serve` passes it), or Valkey through
   `SHARED_STORE_URL`. With no store, `openSharedStore` answers `null` and only the memory layer
   runs.
6. Once Voyage's written no-training and retention terms are on file (ruling T5), set
   `EMBEDDINGS_ENABLED=true`.
7. Verify. In development, responses carry `x-discovery-ranking: semantic`, and
   `GET /api/explore/ranking` shows the effective state (404 in production).

**HNSW tuning.**

- The indexes use pgvector's default build parameters.
- `search.fn_nearest` and `search.fn_nearest_to_entity` set `hnsw.ef_search = 200` and
  `hnsw.iterative_scan = relaxed_order` on themselves (Decision #339 ruling N4). The image ships
  pgvector 0.8.2. HNSW post-filters, so at the default of 40 candidates a narrow category starved.
  The iterative scan keeps walking the graph until each branch fills its limit, up to
  `hnsw.max_scan_tuples` (default 20,000). `supabase/probes/search_recall.sql` proves it at 1,000
  and 2,000 rows.
- If a filtered search still returns too few neighbours, raise `hnsw.max_scan_tuples` on those two
  functions before rebuilding anything.
- Measure recall with the `/view` "Similar" rail before and after any change.

**Changing the model or the width.** Change `EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS`, edit the
`vector(n)` columns in place, then reset and backfill. The KV namespace includes the model and
width, so stale cached vectors are never read.

### 5.4 Resilience

The full behaviour is in the SSOT. In outline:

- a timeout and a deadline;
- up to two retries on 5xx or network errors, and on 429 for documents only;
- a 429 on a query is returned at once with its `Retry-After`;
- a circuit breaker opens after 3 transient failures for 30 s (up to 5 min after a 429);
- a token bucket allows a burst of 20 and refills at 5 per second;
- an open breaker or an empty bucket refuses without touching the network, and the search ranks
  heuristically.

### 5.5 Development and production fallbacks

| Condition                                                   | Behaviour                                                                |
| :---------------------------------------------------------- | :----------------------------------------------------------------------- |
| `EMBEDDINGS_ENABLED=false`, or the key absent / placeholder | Byte-for-byte heuristic ranking. Nothing calls Voyage                    |
| Development, with `pj.dev.embeddings=on` / `off`            | Overrides the gate per browser. Production ignores the cookie            |
| `USE_MOCKS=true`                                            | Never live                                                               |
| Any Voyage or database failure                              | Heuristic ranking for that request, plus one `[embeddings]` log line     |
| Missing vectors (after `db:reset`)                          | The heuristic "Similar" rail; search ranks heuristically for those items |

---

## 6. Content moderation and upload safety: the safety node

> **As built (2026-10-30; Decision #345).** The node is its own repository, `Projective-Safety`
> ([`TRUST_SAFETY_BUILD_PROMPTS.md`](../architecture/TRUST_SAFETY_BUILD_PROMPTS.md) §8).
> Its route contract is that repo's `contract/openapi.yaml`: `GET /healthz`, `POST /scan/file`,
> `POST /scan/large` (a file sold as a product, up to 2147483645 bytes, one at a time; #659),
> `POST /screen/image`, `POST /screen/video`, `POST /presidio/analyzer/analyze`, and the
> `POST /remux/video` its N3 adds. Where this section's examples say `/v1/…`, the contract wins.
> Every verdict carries `{verdict, scores, model, version, ms}`; an engine failure is a typed `503`,
> as is a route whose slots are all taken (`busy`, retryable; contract 0.5.0, TRUST N7), and a
> missing or wrong bearer a typed `401`, never a verdict. That repo's `compose.yaml`,
> `gateway/Caddyfile`, `clamav/clamd.conf` and `safety-api/Dockerfile` are the node's
> configuration; §6.1 keeps the design and does not restate them. The app side is
> `TRUST_SAFETY_BUILD_PROMPTS.md` (Decision #340).

**Authority:** `SYSTEM_ARCHITECTURE.md` §Contact & financial leakage prevention (Decision #147),
§Content moderation: the Two-Zone model (Decision #148) and §Storage Lifecycle; `PRODUCT_SPEC.md`
§Messaging 1.A–1.C. Both decisions say the queue, the review table, the worker and the env keys are
**not yet designed**. Everything in §6 below is therefore **Proposed** unless it is marked
otherwise.

### 6.1 Topology, sizing and the node's configuration

**Proposal: one private VM** that runs every self-hosted classifier behind **one authenticated
internal endpoint**, as Decision #148 asks. No inference container is reachable from the internet,
and none keeps a payload after it answers.

| Service               | Image                                                                              | RAM (steady)                                                                         | CPU  | Internal port | Egress                 |
| :-------------------- | :--------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- | :--- | :------------ | :--------------------- |
| `gateway`             | `caddy:2`, pinned by digest                                                        | < 100 MB                                                                             | 0.25 | 8443          | none                   |
| `presidio-analyzer`   | `mcr.microsoft.com/presidio-analyzer`, pinned by digest                            | ~1.5–2 GB (spaCy `en_core_web_lg`)                                                   | 1–2  | 3000          | none                   |
| `presidio-anonymizer` | `mcr.microsoft.com/presidio-anonymizer`, pinned by digest                          | ~200 MB                                                                              | 0.5  | 3000          | none                   |
| `safety-api`          | Projective-built: FastAPI + NudeNet + Presidio Image Redactor + Tesseract + ffmpeg | ~1–1.5 GB                                                                            | 1–2  | 8080          | none (models baked in) |
| `clamav`              | `clamav/clamav:stable`, pinned by digest                                           | ~1.2 GB; about double during a signature reload unless `ConcurrentDatabaseReload no` | 1    | 3310          | `database.clamav.net`  |

**Sizing: 4 vCPU and 8 GB RAM.** The SSOT budget ("a 2 GB RAM VPS, ~$10–15/month") was set for
Presidio alone. Adding image screening, OCR and ClamAV does not fit in it. That is a cost-line
change for a human (flag (g)). The alternative is two nodes: text (Presidio) and media (safety-api
plus ClamAV). On the VM, the memory caps add up to 7040 MiB (gateway 128, presidio-analyzer 2048,
presidio-anonymizer 256, safety-api 2048, clamav 2560), each above its service's peak as TRUST N7
measured it under a burst and a signature reload, so the host keeps 1152 MiB (`Projective-Safety`
README, Capacity). A further service needs its own host or a larger one (Decision #580). The committed
`compose.yaml` gives clamav 7168 MiB and a 5 GB tmpfs, so a development machine can spool a
2 GiB file in RAM (#659); on the VM, `compose.vm.yaml` binds that spool to the encrypted scratch
volume `deploy/encrypted-spool.sh` mounts at boot (#660, #661) and returns clamav to 2560 MiB (N7).

**Network and authentication.**

- The app reaches the node over a private link only: the cloud VPC, or WireGuard / Tailscale when
  the app runs elsewhere.
- The gateway binds the private interface, never `0.0.0.0`.
- Every request needs `Authorization: Bearer ${SAFETY_NODE_TOKEN}`. **mTLS is preferred** wherever
  the app's host can present a client certificate.
- clamd's TCP port is **not** exposed. Only `safety-api` reaches it, on the internal Docker network,
  so the node offers one HTTP surface.

**The node's configuration** lives in `Projective-Safety`, not here (Decision #345):

- `compose.yaml`: the five services, every image pinned by digest, their memory caps, and the
  `safety_internal` · `edge` · `updates` networks;
- `gateway/Caddyfile`: the only HTTP surface, with the bearer check through `forward_auth`, the
  per-route body caps and timeouts the contract's `x-gateway` block sets, and typed errors;
- `safety-api/Dockerfile` and `requirements.txt`: Tesseract, ffmpeg and NudeNet, every package
  pinned with `==`, models fetched at build time. OCR text goes to the `presidio-analyzer`
  service, so the image carries no in-process Presidio Image Redactor and no second spaCy model;
- `clamav/clamd.conf`: clamd's limits and the AV-5 macro flag (§6.4).

That repo's README, "Where this differs from the EPI §6.1 reference", lists every departure from
this section's design, including the gateway's outbound access through `edge`, which the host's
firewall closes at deploy (TRUST §8.3 H3). The reference compose, Caddyfile and Dockerfile that
used to stand here were drafts of those files and are in git history.

**Data-handling rules for the node.**

- No volume holds content, with one exception (#660): on a production node clamd spools a
  scanned file on an encrypted scratch volume whose key is made at boot and never written down,
  wiped after each scan and holding one large scan at a time, so nothing on it is readable once
  the node restarts. Built (#661): `deploy/encrypted-spool.sh`, its systemd unit and
  `compose.vm.yaml`; a missing volume leaves an immutable mount point, so every scan fails closed.
  In development the spool is a tmpfs. `clamav_db` holds signatures only.
- uvicorn's access log is off, and Presidio's log level stays at `WARNING`, so request text never
  reaches a log.
- `safety-api` writes temporary frames to `tmpfs` and deletes them before it answers.
- Images are rebuilt monthly for spaCy, NudeNet and Tesseract updates. A model upgrade is a deploy,
  not a runtime download.

### 6.2 Presidio: Tier 3 leakage scoring (asynchronous, review-only)

**Role.** Score obfuscated contact and payment intent that the regular expressions in Tier 2 miss:
spelled-out numerals, "name at domain dot com", split handles, payment handles, and confusables.
Tier 3 **never edits, deletes or delays a message**. Its output is evidence for the Consequences
ladder (`PRODUCT_SPEC.md` §Messaging 1).

**Wiring (built, T&S SN6, #653).** This reuses the one scheduler, so no new runtime is added (Decision #203):

```text
comms.project_messages / comms.dm_messages
  └─ AFTER INSERT OR UPDATE OF body trigger (protected phase only: same predicate as Tier 2)
       └─ INSERT ops.moderation_queue (message_kind, message_id, reason: 'unmasked' | 'near_miss')
pg_cron ── ops.scheduled_jobs 'moderation-drain' (every minute, http)
  └─ POST /api/ops/cron/moderation?limit=100   Authorization: Bearer MODERATION_CRON_SECRET
       └─ ModerationBackendService.drainQueue()        (services/moderation/, service role)
            1. lease rows: FOR UPDATE SKIP LOCKED, leased_until = now() + 2 min
            2. read the stored body (already Tier-2 masked) and the sender's fragmentation
               window through ops.tier3_window (service role)
            3. normalise as P1d does (normalizePii); the window's join keeps an offset map from
               each character to its message
            4. POST {SAFETY_NODE_URL}/presidio/analyzer/analyze
            5. score (below) → over threshold: one review row (source 'automated') + evidence;
               then the window joined, a finding across messages → one evasion_fragmentation row
            6. delete the queue row, or record the attempt and back off on failure
```

**Schema.** Built (T&S SN6, #653), with its Zod schema (`@projective/types/ops` `tier3.ts`) and
[`database/ops/*`](../database/ops/Tables.md):

- `ops.moderation_queue`: `id`, `message_kind`, `message_id`, `reason`, `enqueued_at`, `attempts`,
  `leased_until`, `last_error` (`00000013`); its doors `ops.lease_moderation_queue`,
  `ops.complete_moderation_queue`, `ops.retry_moderation_queue` and `ops.tier3_window`
  (`00001665`) are the service role's alone, and no role reads the table.
- **The review sink.** Built (T&S R1; flag (g) ruled by Decision #340 T4): `ops.reports.source` is
  `user` · `automated` · `notice` (#496 (A)), and `reporter_user_id` is set exactly on a `user` row.
  A detector files through `ops.file_automated_finding` (service role) with ids, categories and
  scores only ([`database/ops/Functions.md`](../database/ops/Functions.md)).

**The analyzer request contract.** Projective's recognisers travel per request as
`ad_hoc_recognizers`. They are version-controlled in TypeScript next to `comms.mask_pii`'s patterns,
and no custom analyzer image is needed. Built: `packages/types/comms/pii-recognizers.ts` holds the six
the node was tuned with, twelve entities in all; the example below is abridged.

```json
{
	"text": "<normalised message body>",
	"language": "en",
	"score_threshold": 0.35,
	"entities": [
		"EMAIL_ADDRESS",
		"PHONE_NUMBER",
		"URL",
		"CREDIT_CARD",
		"IBAN_CODE",
		"CRYPTO",
		"PJ_OBFUSCATED_EMAIL",
		"PJ_SPELLED_NUMBER",
		"PJ_PAYMENT_HANDLE"
	],
	"ad_hoc_recognizers": [
		{
			"name": "pj_obfuscated_email",
			"supported_language": "en",
			"supported_entity": "PJ_OBFUSCATED_EMAIL",
			"patterns": [{
				"name": "at-dot",
				"regex": "\\b[\\w.+-]{2,}\\s*[\\[(]?\\s*(?:at|@)\\s*[\\])]?\\s*[\\w-]{2,}\\s*[\\[(]?\\s*(?:dot|\\.)\\s*[\\])]?\\s*[a-z]{2,}\\b",
				"score": 0.6
			}],
			"context": ["email", "mail", "reach", "contact", "write"]
		},
		{
			"name": "pj_spelled_number",
			"supported_language": "en",
			"supported_entity": "PJ_SPELLED_NUMBER",
			"patterns": [{
				"name": "seven-plus-words",
				"regex": "\\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)[\\s,.-]*){7,}\\b",
				"score": 0.55
			}],
			"context": ["call", "text", "whatsapp", "phone", "number", "signal", "telegram"]
		},
		{
			"name": "pj_payment_handle",
			"supported_language": "en",
			"supported_entity": "PJ_PAYMENT_HANDLE",
			"patterns": [
				{ "name": "cashtag", "regex": "(?<![\\w$])\\$[A-Za-z][A-Za-z0-9_]{2,19}\\b", "score": 0.5 },
				{
					"name": "pay-link",
					"regex": "\\b(?:paypal\\.me|venmo\\.com|cash\\.app|wise\\.com/pay|revolut\\.me|ko-fi\\.com)/\\S+",
					"score": 0.85
				}
			],
			"context": ["pay", "send", "transfer", "invoice", "outside", "direct"]
		}
	]
}
```

The response is an array of `{ entity_type, start, end, score }`. The worker maps each span back
through the offset map and stores the **category and score**, not the span text. The evidence
snapshot is built server-side from the stored row (the SSOT reporting workflow).

**Scoring.** `leakage = max over findings of (score × category_weight)`. A row goes to review when
`leakage ≥ moderation_tier3_review_threshold`. Thresholds and weights live in
`security.platform_params` (seeded in `00005001`: `moderation_tier3_review_threshold` `0.65`,
`moderation_tier3_category_weights`, 1 for each entity and 0.5 for a bare `URL`, and
`moderation_fragment_window`, 5 minutes and 8 messages). They are tunable configuration, not code (Decision
#148).

**Languages.** The official analyzer image is English only. Projective supports RTL locales and
global currencies. Before launching a non-English market:

- build a derived analyzer image with an NLP config that adds a spaCy model per launch language (or
  a multilingual model);
- send the sender's locale (`org.user_preferences`) as the `language` hint.

Until then, a non-English message is scored by the pattern recognisers only: a known gap, recorded
in SA §Tier 3.

**The Anonymizer's role** is narrow and optional. It produces a **redacted excerpt** wherever a
flagged message is shown to someone who is not a trust-and-safety operator: the "your message was
flagged" notice, and any sample exported for threshold tuning. Operators see the server-built
evidence snapshot, never the anonymised one.

```json
{
	"text": "<excerpt>",
	"analyzer_results": [
		{ "entity_type": "PJ_OBFUSCATED_EMAIL", "start": 14, "end": 39, "score": 0.82 }
	],
	"anonymizers": { "DEFAULT": { "type": "replace", "new_value": "[contact hidden]" } }
}
```

### 6.3 NudeNet and image OCR: the publication gate

**Role.** Screen every object **before** it is written to a public bucket (`avatars`, `showcase`,
`catalogue`, `public_assets`). Screening happens at publication, never in quarantine, so the private
zone stays exempt (Decision #148).

**Hook points:**

- the rendition cut into `avatars` / `showcase` (`services/media/showcase-rendition.ts` `writeRendition`:
  avatars, showcase slots, group photos) and the copy a library picture made Public is served as
  (`services/files/public-copy.ts`, ruling T3 (a));
- the catalogue media writes (`/api/catalogue/media*`), which go through `cutShowcaseRendition` since
  T·E8 (Decision #148 flag (b));
- every `public_assets` write except re-hosted favicons, which are already image-sniffed and capped
  at 64 KiB.

The gate runs on the **decoded** still from `image-worker.ts`. For a video (T&S SN5, #654) it runs on
the poster, screened as a picture of its own, plus the frames `/screen/video` samples from the video
as `POST /remux/video` rewrote it (every tag, chapter and extra stream gone; the answer hash-checked
and re-sniffed in the app), so what is screened is exactly what is published; the poster's tiers are
cut from the screened decode.

**The contract (`safety-api`).**

```http
POST /screen/image HTTP/1.1
Authorization: Bearer XXXX-XXXX
Content-Type: multipart/form-data; boundary=…

image=<decoded PNG/WebP of the original, longest edge ≤ 1280 px>
purpose=avatar|showcase|catalogue|public_asset
moderation_image_thresholds=<optional JSON: the platform_params value; absent → the node's env defaults>
```

A video or GIF goes to `POST /screen/video` (`video`, `purpose`, the same optional
`moderation_image_thresholds`) instead; the node samples its frames per ruling T2 (Decision #340).
Both answer the same envelope:

```json
{
	"verdict": "flagged",
	"scores": {
		"frames": 1,
		"categories": [{ "label": "FEMALE_BREAST_EXPOSED", "score": 0.81, "frame": 0 }],
		"text_entities": [{ "entity_type": "PHONE_NUMBER", "score": 0.74, "frame": 0 }]
	},
	"model": "nudenet+ocr",
	"version": { "nudenet": "3.x / 320n", "ocr": "presidio-image-redactor x.y + tesseract z" },
	"ms": 412
}
```

**Policy.** Thresholds live in `security.platform_params` `moderation_image_thresholds`
(`00005001`, T&S SN3). The app sends them with each request, and the node decides with them; the node's env
holds the table below as the fallback when the field is absent (Decision #345 (e)). A starting
point:

| Signal                                                                                                       | Default threshold | Verdict                                                     |
| :----------------------------------------------------------------------------------------------------------- | :---------------- | :---------------------------------------------------------- |
| `FEMALE_GENITALIA_EXPOSED` · `MALE_GENITALIA_EXPOSED` · `ANUS_EXPOSED`                                       | 0.45              | `flagged`                                                   |
| `FEMALE_BREAST_EXPOSED` · `BUTTOCKS_EXPOSED`                                                                 | 0.60              | `flagged`                                                   |
| Any covered or face label                                                                                    | n/a               | ignored                                                     |
| OCR text entity `EMAIL_ADDRESS` · `PHONE_NUMBER` · `URL` · `CREDIT_CARD` · `IBAN_CODE` · `PJ_PAYMENT_HANDLE` | 0.60              | `flagged` (the public-copy contact ban, Decision #147 §1.B) |

**Outcomes** follow `SYSTEM_ARCHITECTURE.md` §Content moderation, steps 1–4:

- **clean:** cut the tiers, write the object, attach it;
- **flagged:** write no public object, answer 422 with the category, send a correction notice (a
  `comms.fn_notify` type added to the catalog seed), and leave the library original `uploaded`;
- **unavailable:** answer 503, retryable. Nothing publishes unscreened.

**Verdict record (built, T&S SN3).** `files.publication_screenings`: `id`, `item_id`, `purpose`,
`verdict`, `scores jsonb` (Zod-typed; the response's `scores` plus `tier1`, the PII category names
the app's Tier 1 found in `ocr_text`), `model_versions jsonb` (its `version`), `decided_at`,
`actor_user_id`. Every verdict is kept so that a disputed refusal can be audited (Decision #148),
written by `files.record_publication_screening`, which also sends the `publication.refused` notice.
The app's purposes map onto the contract's four: a group photo is screened as `avatar`, a Public
library copy as `public_asset`. `PJ_PAYMENT_HANDLE` in the table above joins once the app sends its
recognisers (T&S SN6): the node refuses a threshold no recogniser in the request supplies.

**The hosted classifier (built, T&S SN4; Decision #340, ruling T2 (b), (c)).** Sightengine is the
ruled stack's second half, not a fallback: it screens what the node does not, and nudity never falls
back to it. A picture the node passed goes to its `check.json` with `models=violence,offensive-2.0`:
the same 1280 px still and, for an animation or a video, the very frames `/screen/video` sampled (its
`return_frames=webp`, contract 0.2.0). Public copy goes to `text/check.json` in ML mode
(`models=general`): a headline, a bio, listing, product, article and service copy and a project's
brief, before it is saved (`services/moderation/public-text-screen.ts`). The thresholds are
`security.platform_params` `moderation_hosted_thresholds` (`00005001`): per class of each model; a
class left out is ignored (a combat sport, a temple's swastika, a raised finger), and `textLanguages`
is sent as the `lang`. A flagged picture is the same 422, notice and automated finding as the node's
(detector `sightengine`, reasons `violence` and `hate`); flagged text is a 422 on the field. A picture
the node refused is not sent. Unavailable, or `HOSTED_MODERATION_LIVE` off in production, is a 503;
development lets it through with one log line and `pj.dev.moderation` decides there. A request can
only be built from a Glass Front target (`glassFrontImage`, `glassFrontText`), so a private file, a
message or a submission cannot reach it (§3.5 rule 2). Sightengine is a sub-processor (§3.4): its
data-processing terms, retention and no-training options are a human's to sign and set before the gate
is turned on.

### 6.4 ClamAV (and VirusTotal): upload hygiene

**Role.** Run a real anti-virus scan between the magic-byte sniff and promotion out of quarantine.

> **As built (T&S SN1, Decision #621).** `services/files/malware-scan.ts` `scanForMalware` is the one
> scan, called by all three hooks below on the bytes they already hold; `core/safety-node.ts` is the
> app's one client of the node (URL, bearer, timeouts, the placeholder rule); the contract's
> `FileScanVerdict` is copied as Zod in `@projective/types/files` (`malware.ts`). The verdict lands on
> the row as `files.items.metadata.av = { engine, db_version, verdict, signature?, flags?, at }`
> (AV-2), which only the server writes. The daily `files-av-rescan` job (`00005060`,
> `FILES_CRON_SECRET`) rescans originals scanned within `av_rescan_days` (`00005001`, 7) under an
> older signature database, and `deno task files:av-backfill` scans those admitted before the scan
> existed (AV-3); a hit tells the file's owner with the mandatory `file.quarantined` notice, once
> per file (PRD-D16, Decision #732). Both read the node's current database from `/healthz`'s
> `details.clamd`, from a `503` too while only a Presidio service is down (contract 0.5.0,
> PRD-D22). SN2 folded the three hooks into one admission sequence (`services/files/admission.ts`,
> #637), where the scan has its one call site.

**Hook points:**

- `services/files/live-uploads.ts` `completeUpload`: after `sniffBytes(...)` refuses executables and
  before the promote;
- `services/contact/live-attachments.ts`: after `classifyContactBytes`;
- `services/media/library.ts` (library originals).

The bytes are already in memory (`downloadObject("quarantine", …)`), so the scan adds one internal
request and no extra storage read.

**The contract.**

```http
POST /scan/file HTTP/1.1
Authorization: Bearer XXXX-XXXX
Content-Type: application/octet-stream
X-Content-SHA256: <hex>
Content-Length: <n>

<file bytes>
```

```json
{
	"verdict": "infected",
	"signature": "Eicar-Test-Signature",
	"flags": [],
	"scores": {},
	"model": "clamav",
	"version": { "clamav": "1.x", "db_version": "27xxx", "db_time": "2026-10-29T03:12:00Z" },
	"ms": 38
}
```

`safety-api` streams the body to clamd with the `zINSTREAM` command: 4-byte big-endian
length-prefixed chunks, ended by a zero-length chunk. It maps `stream: OK` to `clean` and `… FOUND`
to `infected`. `INSTREAM size limit exceeded` answers a typed `413` and a socket error a typed
`503`; neither is a verdict (Decision #345).

**Status mapping.** Use the existing helpers and the real enum (`files.file_status`:
`pending_upload` · `scanning` · `uploaded` · `error` · `quarantined`):

| Verdict                                       | Action                                                                                                                             |
| :-------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| `clean`                                       | Continue to the promote                                                                                                            |
| `infected`                                    | `refuse(row, hostile = true, …)`: the quarantine object is deleted and the row becomes `quarantined` with a person-readable reason |
| `503` / unreachable, `MALWARE_SCAN_LIVE=true` | `markRow(id, "pending_upload")` and answer 503. The client retries `uploadComplete`                                                |
| `MALWARE_SCAN_LIVE=false`                     | Development: skip, with one log line per upload. Production: 503 and nothing promoted; the object stays in quarantine (#621 (A))     |
| `413` (past clamd's stream limit)             | `refuse(row, hostile = false, …)`: nothing unscanned is promoted                                                                   |

**`clamd.conf` essentials.**

- `StreamMaxLength 2048M` and `MaxFileSize 2048M`: a file sold as a product (#659). clamd clamps
  the file limit to 2147483645 bytes, the node's `/scan/large` limit; `/scan/file` keeps 64 MiB in
  safety-api.
- `MaxScanSize 4000M`, `MaxFiles 20000`, `MaxRecursion 16` and `MaxScanTime 840000`: the app's
  archive bounds, and under `/scan/large`'s 870 s.
- `AlertExceedsMax yes`: a file past any limit is `Heuristics.Limits.Exceeded.*`, answered 413, never
  `clean`.
- `ConcurrentDatabaseReload yes` (TRUST N7; was `no`). With `no`, a signature reload paused every scan
  for 131 s on the measured node, and a burst of uploads got 503s meanwhile. With `yes`, clamd keeps
  scanning on the old database while it loads the new one, holding a second copy (about 1 GiB)
  until it is done: 1892 MiB measured, inside clamav's 2560 MiB.
- `AlertEncrypted yes` (Decision #662; was `no`). Password-protected archives are a normal creative
  deliverable, so they are admitted, but never as a plain `clean`: clamd read nothing inside one. It
  raises `Heuristics.Encrypted.*`, the node answers `clean` with `flags: ["encrypted"]`, the row gets
  `metadata.encrypted = true`, and a download of it asks first (`downloadRisk`). The app also marks a
  ZIP with an encrypted entry, a password-saved Office file and an encrypted PDF itself
  (`isPasswordProtected`), so the mark survives a development build that skips the node. **Deploy the
  app first:** it reads a flag it does not know as a broken answer and fails closed.
- freshclam runs inside the image. Alert when `db_time` is older than 48 h: the app writes an
  `ops.log_entries` `warn` row with `scope = 'files.malware_scan'`. Not 24 h: the daily database is
  published about once a day, so a healthy node's `db_time` is already past 24 h just before the
  next release (Decision #345).

**VirusTotal: hash lookups only, and only under a Premium licence.**

- The public VirusTotal API is licensed for non-commercial use and rate-limited.
- **Uploading** a file shares it with VirusTotal's community, which would publish a client's private
  file. Never call `POST /files`.
- If a second opinion is ever wanted, call `GET https://www.virustotal.com/api/v3/files/{sha256}`
  with `x-apikey`, which sends a hash only, and only under a Premium agreement. Recommendation:
  **leave it off for the MVP.** `VIRUSTOTAL_API_KEY` stays out of the env contract.

**Development.** Upload the EICAR test file and expect `quarantined`. Set `pj.dev.malware` to
exercise each branch without the node.

### 6.5 Link safety: Google Web Risk

**Built (Decision #128, #314):**

- `link-guards.ts`: refuses IP literals, credentials in the URL, look-alike hosts, non-standard
  ports, and loopback, link-local (including `169.254.169.254`), private, CGNAT, unique-local,
  multicast, reserved and unspecified ranges, including mapped, NAT64, 6to4 and Teredo forms.
- `link-fetch.ts`: `https:` only. Resolves DNS first and refuses the whole host if **any** answer is
  forbidden (the DNS-rebinding guard). Then connects to the **pinned, checked address** with
  `node:tls` (`pinnedTlsOptions`), so SNI and certificate checks still name the host. Re-validates
  every redirect (2 at most), has a 5 s deadline and a stream-enforced 512 KiB cap.
- `link-favicon.ts`: **re-hosts** the favicon into `public_assets` (the same guarded fetch, an image
  sniff, 64 KiB) so viewers' IP addresses never reach the link author's host.
- Verdict cache: safe 1 h · flagged 24 h, never past the listing's `expireTime` · unscannable 10
  min. A link stays `pending` behind `/exit` until the service role writes its verdict.
- **No check, no `safe` (Decision #624, LK1).** A page that answers is `safe` only when Web Risk
  answered `clean`. With no key, a placeholder, a timeout or an error it is `unscannable` ("We
  couldn't check this site's reputation"), titled from its URL, and its pictures are never fetched.
  A stored `unscannable` verdict in `/files` is rescanned by the next read once it is 30 minutes old
  (`link-rescan.ts`). Production with no key prints one boot warning, and a key Web Risk refuses
  (401 / 403) is logged once, by its status alone; links still open, through `/exit`.

**Why Web Risk (flag (c), ruling T5).** Google licenses the Safe Browsing APIs for
**non-commercial** use and points commercial users to the **Web Risk API**. Projective is
commercial, so `services/files/link-reputation.ts` calls Web Risk. The env name
`LINK_SAFETY_API_KEY` is provider-neutral and stayed.

| Item     | Before (Safe Browsing v4)                                        | Built (Web Risk)                                                                                                                               |
| :------- | :--------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| Endpoint | `POST https://safebrowsing.googleapis.com/v4/threatMatches:find` | `GET https://webrisk.googleapis.com/v1/uris:search?uri=<enc>&threatTypes=MALWARE&threatTypes=SOCIAL_ENGINEERING&threatTypes=UNWANTED_SOFTWARE` |
| Auth     | `?key=` query                                                    | `x-goog-api-key` header (keeps the key out of URL logs)                                                                                        |
| Clean    | `{}`                                                             | `{}`                                                                                                                                           |
| Listed   | `{ matches: [{ threatType }] }`                                  | `{ threat: { threatTypes: [...], expireTime } }`; the flagged-verdict TTL is capped at it                                                      |
| Timeout  | 2.5 s → `unavailable`                                            | unchanged                                                                                                                                      |

**Setup.**

1. Create a Google Cloud project per environment and enable billing (Web Risk has a free monthly
   tier; check current pricing).
2. Enable the **Web Risk API**.
3. Create an API key **restricted to the Web Risk API** and to the app's egress IPs. Store it in
   `LINK_SAFETY_API_KEY`.
4. Set `FILES_BACKEND_LIVE=true` for the live fetch path.

**Development.** With `FILES_BACKEND_LIVE=false` the scan is offline: the Safe Browsing test host is
`blocked`, a suspicious shape is `suspicious`, and anything else is `unscannable` ("link checks are
off in this environment"), never `safe`. No network is touched.

### 6.6 Development and production summary for the safety node

| Environment            | Presidio Tier 3                                              | Publication gate                            | Malware scan                            |
| :--------------------- | :----------------------------------------------------------- | :------------------------------------------ | :-------------------------------------- |
| `dev:mock` / gates off | No queue drained                                             | `pj.dev.moderation` decides; `auto` = unscreened, one log line | `pj.dev.malware` decides; `auto` = skip |
| `dev` + local node     | `docker compose up`; `SAFETY_NODE_URL=http://127.0.0.1:8443` | Real verdicts                               | Real clamd, EICAR test                  |
| Staging                | Real node, shadow mode (reviews created, nobody notified)    | Enforced                                    | Enforced                                |
| Production             | Enforced                                                     | Enforced, fail closed                       | Enforced, fail closed                   |

---

## 7. Third-party connectors: calendar, conferencing and storage

**Authority:** `SYSTEM_ARCHITECTURE.md` §Integration Blueprints 2 and 3 (the substrate, the
four-system boundary, deferred Edge parts), §Asset Management → the connector adapter interface and
the token vault; Decisions #59, #313 and #314;
[`database/integrations/`](../database/integrations/Tables.md).

### 7.1 The consent handshake

`IntegrationsBackendService.startConnection` / `completeConnection`, with the provider's half in
`services/integrations/oauth.ts` and everything a provider differs on in `providers.auth_config`:

```text
1. POST /api/integrations/start { providerSlug, kinds[], returnTo }
     → refuse unless INTEGRATIONS_BACKEND_LIVE, providers.is_enabled, and the client id/secret are well formed
       (the catalogue read applies the same test, so a provider that would refuse is never offered)
     → state = base64url(32 random bytes); verifier = base64url(32 random bytes); challenge = S256(verifier)
     → integrations.fn_open_consent(state, provider_slug, code_verifier, requested_kinds, return_to)
          under the caller's JWT, so the row binds to auth.uid(); it sets expires_at = now() + 10 min
     → 200 { authorizeUrl, state, expiresAt }
2. The provider's consent screen → GET /api/integrations/callback?code=…&state=…
3. completeConnection
     a. UPDATE consent_states SET consumed_at = now()
          WHERE state = $1 AND consumed_at IS NULL AND expires_at > now() RETURNING *   -- single use
        and refuse unless this browser is signed in as consent_states.user_id           -- state binds no browser
     b. exchange the code (+ verifier) at the token endpoint                            -- network, before any DB write
     c. read the account identity (external_account_id, email) and the GRANTED scopes; record a narrowed consent
     d. token-vault.seal(...) the row's tokens                                          -- §9.4
     e. integrations.fn_store_connection: one transaction, user_connections (status 'active')
        + connection_secrets + connection_audit 'connected'
     f. if (c), (d) or (e) fails: revoke the just-issued grant at the provider (best effort) so no orphan grant outlives us
4. 302 → consent_states.return_to (CHECK-constrained same-origin path), else /settings, with ?connect=connected|failed
```

Each ciphertext's AAD names the connection, so its id must exist before the seal. Step (d) seals under
a new id, and when the account is already linked `fn_store_connection` writes nothing and answers the
row's id, for one more pass under it. A fresh consent therefore reopens an `expired` or `revoked` row.

**The redirect URI** registered at every provider is `{APP_URL}/api/integrations/callback`. There is
one URI for every provider, because the `state` row identifies the provider. Locally that is
`http://localhost:3000/api/integrations/callback`. Zoom may insist on an HTTPS redirect. If it does,
use a tunnel (`cloudflared tunnel` or similar) for local Zoom consent.

### 7.2 Calendar strategy: direct (ruled, Decision #383 R1)

The provider seed (`00005050_seed_reference_data.sql`) set `broker = 'nylas'` for `google`,
`outlook` and `apple`, and `SYSTEM_ARCHITECTURE.md` §3.2 said "Calendar → a unified API (Nylas)".
This brief asked for **direct** Google Calendar / Meet, Microsoft Graph and Zoom integrations.

| Option                           | For                                                                                                                                                                                    | Against                                                                                                                                                                                                             |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Direct** (Google, Graph, Zoom) | No extra sub-processor holding every connected calendar. No per-connected-account fee. MVP scope is small: read-only inbound free/busy + create one meeting. Zoom is direct regardless | Google push-channel and Graph subscription renewal, recurrence and timezone edge cases, and app verification at two vendors are owned in-house                                                                      |
| **Nylas** (seeded today)         | One API for Google, Microsoft, iCloud (the only practical route for Apple CalDAV), with recurrence and renewal solved                                                                  | A per-account cost that scales with sellers. Every connected calendar's tokens are held by a third party, which weakens the "tokens are KMS-enveloped" trust claim. A broker for meeting creation is still optional |

**Ruled: direct (Decision #383, ruling R1).** Sync is two one-way flows (ruling R3), so the
recurrence and conflict work that would pay for a broker never arises. Apple (`app_password`,
CalDAV) stays deferred, and keeps its seeded `nylas`. `google` and `outlook` are `direct`; a later
switch is per-provider data with no schema change.

### 7.3 Google (Calendar, Meet, Drive)

**Setup.**

1. Create a dedicated Google Cloud project, `projective-integrations-<env>`. It is **separate from
   the sign-in client** (`GOOGLE_CLIENT_ID`), because sign-in and integrations never share a client
   or a token store (SSOT §3.1).
2. Enable the **Google Calendar API**, the **Google Meet REST API** and the **Google Drive API**, and
   the **Google Picker API** in the Growth phase. Without the Meet API a connection works and every
   Meet room fails. Without the Drive API a connection works and every read of it answers 403
   `accessNotConfigured`, which the hub words as browsing not being available here yet.
3. OAuth consent screen: External; the app name, logo, support email, authorised domains, and
   privacy policy and terms URLs; the scopes below.
4. Credentials → OAuth client ID → Web application. Add one redirect URI per environment. Store the
   pair in `GOOGLE_INTEGRATION_CLIENT_ID` / `GOOGLE_INTEGRATION_CLIENT_SECRET`.
5. **Verification:**
   - `calendar.events.owned.readonly` is a **sensitive** scope. It needs brand and scope verification
     before the consent screen leaves testing.
   - `drive.readonly`, which is seeded today, is a **restricted** scope. It needs an annual
     third-party security assessment (CASA).
   - **Recommendation (flag (i)):** use `drive.file` with the **Google Picker**, so a person grants
     the specific files they pick. That avoids the restricted tier entirely and fits the hub's "find
     and attach what you already have" purpose (Decision #313). It cannot list a person's folders, so
     the `/files` tree (Decision #394) ships on `drive.readonly` until the owner rules (flag (b)).
6. **While the consent screen is in Testing**, refresh tokens expire after 7 days and only listed
   test users can consent. Plan development around that.

**Scopes** (Decisions #383, #387): `openid` and `email` (to set `external_account_id`),
`calendar.events.owned.readonly` to read busy time and each entry's details from the calendars a
person owns, `calendar.app.created` to write the separate
Projective calendar, `meetings.space.created` to mint rooms, and `meetings.space.readonly` if
reading attendance needs it. Request `access_type=offline` and
`prompt=consent` on the first connection so a refresh token is issued, and
`include_granted_scopes=true`. Drive is its own connection (`google_drive`) on the same client, not
an addition to this grant: one client, two connections (Decision #394 (a), ruled in PROJECTS FL2).
Its consent omits `include_granted_scopes`, so its token reaches files only.

**Meet rooms** (Decision #383, rulings R3 and R5; Decision #392). Call
`POST https://meet.googleapis.com/v2/spaces` with `config.accessType = OPEN` on a free room, so an
attendee can enter without the host, and `RESTRICTED` on a paid one: only invitees skip the knock and
Projective adds none, so everyone knocks and the host admits them. A paid room reads `guarded` only
if the `config` in Google's answer says `RESTRICTED`. This writes nothing to
the host's calendar, so nothing comes back through inbound sync. No idempotency key is documented:
store `name` and `meetingUri` as soon as they return, and treat a stray duplicate space as harmless,
because only the stored one is ever used. Store the join link in `scheduling.events.meeting_url`,
which the column grants withhold from every client role; parties read it through
`scheduling.get_event_rooms`. How `OPEN`, `RESTRICTED` and conference records behave on a personal
Gmail account is not documented, so test it before promising it.

**Push and sync.**

1. `events.watch` → a `webhook_subscriptions` row: `external_channel_id`, `external_resource_id`,
   `verification_token` = 32 random bytes, and `expires_at` from the response's `expiration`. The
   sync job opens one for a calendar that has none. A plain http `APP_URL` opens none, and that
   calendar is read hourly.
2. An inbound `X-Goog-Channel-Token` must equal the stored token.
3. A verified push marks the calendar due, and the job makes an incremental `events.list` with the
   `syncToken` kept in `connection_sync_state`. A `410 Gone` runs a full read, which replaces
   everything it does not see. `fields` asks for the title, location, description, meeting link
   (`hangoutLink`, else the video entry of `conferenceData`, which is where an add-on such as Zoom
   writes it) and `recurringEventId`, and leaves attendees off the wire. `singleEvents=true` brings recurring series
   expanded, so an occurrence does not carry its `recurrence`, and `events.get` reads it once per
   series from the master (at most 100 a read; a miss costs that sentence, never the read).
4. `timeMin`/`timeMax` cannot go with a `syncToken`, so only a full read has a window: a day back and
   372 ahead, which passes the longest `max_advance_days`. A full read comes round weekly, because an
   old event enters the window with no change to report.

**The Projective calendar** (ruling R3). `calendars.insert` makes it under `calendar.app.created`, a
scope that reaches only calendars the app created, so deleting it on disconnect cannot touch anything
else. That scope cannot list calendars, so a lost response leaves one stray empty calendar. The event
id is the mirror row's uuid without its hyphens (hex is inside Google's base32hex alphabet), so a
retried `events.insert` answers `409` and becomes an update, and a person's deletion answers `404` on
the next update and becomes an insert.

**Tokens.**

- Refresh with `grant_type=refresh_token`.
- `invalid_grant` sets the connection to `expired` and raises a reconnect notification.
- Revoke with `POST https://oauth2.googleapis.com/revoke?token=…` on disconnect and on erasure. A
  revoke ends the person's whole grant to the client, so disconnecting `google` or `google_drive`
  skips it while the other stands (`sharesGoogleGrant`, Decision #394).

### 7.4 Microsoft Graph (Outlook calendar, Teams, OneDrive / SharePoint)

**Setup.**

1. Microsoft Entra admin centre → App registrations → New registration: "Projective Integrations
   (<env>)". Supported account types: **any organisational directory and personal Microsoft
   accounts** (authority `common`).
2. Add a Web redirect URI per environment.
3. Credentials: prefer a **certificate**. Otherwise create a client secret and put a calendar
   reminder before it expires (24 months at most). Store them in `MICROSOFT_INTEGRATION_CLIENT_ID` /
   `MICROSOFT_INTEGRATION_CLIENT_SECRET`.
4. Delegated API permissions: `User.Read`, `offline_access`, `Calendars.ReadBasic` (busy time, titles,
   locations, `onlineMeeting` and `seriesMasterId`; a body is outside it, and a series states no
   pattern yet),
   `Calendars.ReadWrite` (the Projective calendar), `OnlineMeetings.ReadWrite`,
   `OnlineMeetingArtifact.Read.All` (attendance reports), and `Files.Read.All` (OneDrive, Growth).
   Without `offline_access` no refresh token is issued.
5. Complete **Publisher verification** (a Microsoft Partner ID). Many tenants block user consent to
   unverified multi-tenant apps.
6. Admin consent: if a tenant requires it, surface `consent_required` / `AADSTS65001` as "ask your
   IT admin", with the tenant admin-consent URL.

**Graph specifics.**

- **Refresh tokens rotate on every refresh.** Persist the new token in the same transaction that
  reads the old one, or a concurrent refresh strands the connection (SSOT §3.3).
- **Teams rooms** (Decision #383, rulings R3 and R4; Decision #392).
  `POST /me/onlineMeetings/createOrGet` with `externalId` set to the room id: a retry returns the same
  meeting, and the meeting does not appear on the host's calendar. `createOrGet` takes no lobby
  setting, so a `PATCH` then sets `lobbyBypassSettings`. A free room gets `scope: everyone` so an
  attendee can enter without the host (ruling R5). A paid room gets `scope: organizer` with
  `isDialInBypassEnabled: false`, because dial-in would otherwise skip the lobby. A tenant may forbid
  the `PATCH`, which leaves the room working and the attendee's join click as their evidence, and a
  paid room then does not read `guarded`. Work and school accounts only: a personal account gets no
  Teams room, and the picker says so.
- **Teams attendance.** After the meeting, read `attendanceReports` as the organizer
  (`OnlineMeetingArtifact.Read.All`). Personal accounts are not supported and there is no live feed,
  so Teams evidence arrives only after the meeting (Decision #383 (c)).
- **Subscriptions.**
  1. `POST /subscriptions` on `/me/events` with `clientState` (32 random bytes, stored as
     `verification_token`), a `notificationUrl` and a `lifecycleNotificationUrl`. Graph documents no
     narrower path for events, so a write to the Projective calendar can push too: it only marks a
     read of the primary calendar due, and that finds nothing. Subscribing wants `Calendars.Read` or
     better, so a grant of `Calendars.ReadBasic` alone stays on the hourly read.
  2. Answer the `validationToken` handshake by echoing it as `text/plain` within Graph's deadline.
  3. Renew by `PATCH`ing `expirationDateTime` before `expires_at`. Graph caps the lifetime per
     resource type, so store whatever it returns. A `404` means Graph dropped it, so a new one opens
     on the same row.
  4. A delivery may batch several subscriptions, each with its own `clientState`, so it is judged per
     subscription. `reauthorizationRequired` and `subscriptionRemoved` bring the renewal forward, and
     `missed` only marks the calendar due, like any push.
- **Busy time.** `GET /me/calendarView/delta` on the primary calendar, the window fixed by the first
  call, with `@odata.deltaLink` kept in `connection_sync_state` and followed only to Graph's origin.
  It takes no `$select`, so a title does arrive here, and goes no further than the adapter's mapping
  (`graphChange`). `isCancelled`, `@removed` and a `showAs` of `free` or `workingElsewhere` remove the
  row. A `410` runs a full read.
- **The Projective calendar** (ruling R3). `POST /me/calendars`. A name already taken makes a
  `Projective events` calendar instead: a person's own calendar is never adopted, because disconnect
  deletes the calendar it holds. `transactionId` on the create makes a retry land on the same event,
  and `changeKey` is stored as the version. A copy deleted at the provider answers `404` on the next
  `PATCH` and is made again under a new `transactionId`.
- **OneDrive.** The adapter exists. A cursor is the `@odata.nextLink` **path**, followed only
  against Graph's fixed origin (Decision #313).

### 7.5 Zoom

**Setup.**

1. Zoom App Marketplace → Develop → Build App → **General app** (OAuth), user-managed.
2. Add the OAuth redirect URL and the allow list. Store the credentials in `ZOOM_CLIENT_ID` /
   `ZOOM_CLIENT_SECRET`.
3. **Scopes.** Add Zoom's granular `meeting:write:meeting`, `meeting:read:meeting`,
   `meeting:update:meeting`, `meeting:delete:meeting`, `meeting:write:registrant`,
   `meeting:write:batch_registrants`, `meeting:read:list_past_participants` and `user:read:user` to
   the Marketplace app. Zoom takes scopes from the app and answers "Invalid scope" to any in the
   authorize URL, so the seed sets `send_scopes: false`. Only `meeting:write:meeting` is required to
   connect: without the others a room still works, with a best-effort sync, the shared link, and
   sittings held for review. Without `meeting:write:batch_registrants`, which also means any connection
   made before the app gained it until its host reconnects, a paid room on a licensed host gets a
   waiting room instead of approved registrants.
4. **Event Subscriptions**:
   - endpoint: `{APP_URL}/api/integrations/webhooks/zoom`. The old
     `{APP_URL}/api/sessions/webhooks/zoom` re-exports the same handler until the app is re-pointed;
   - events: `meeting.participant_joined`, `meeting.participant_left`,
     `meeting.participant_jbh_waiting` (Pro or above) and
     `meeting.participant_joined_waiting_room`, plus `app_deauthorized`
     (revokes the connection and deletes its secrets, which Marketplace review requires);
   - copy the Secret Token into `ZOOM_WEBHOOK_SECRET` and run the URL validation. The handler
     answers the challenge only after a verified signature.
5. **Before external users can install:** submit for Marketplace review (privacy policy, data
   retention, deauthorisation handling, a security questionnaire).

**Rooms and presence.**

- `POST https://api.zoom.us/v2/users/me/meetings` with
  `{ topic, type: 2, start_time, duration, timezone, settings }`. What `settings` holds depends on
  whether money turns on the room (`scheduling.fn_room_facts`) and on the host:

  | Room                                                 | `approval_type` | `join_before_host` | `waiting_room` | A copied plain link            |
  | :--------------------------------------------------- | :-------------- | :----------------- | :------------- | :----------------------------- |
  | Free, licensed host                                  | `0`             | `true`             | `false`        | Gets in                        |
  | Free, Basic host                                     | `2`             | `true`             | `false`        | Gets in                        |
  | Paid, licensed host, batch scope granted             | `1`             | `true`             | `false`        | A form nobody approves         |
  | Paid, Basic host, or a licensed host without the scope | `2`           | `false`            | `true`         | The waiting room, then the host |

  A free room lets an attendee in without the host (Decision #383, ruling R5). A paid room keeps out
  whoever merely holds its link (Decision #392). Zoom documents that an enabled waiting room disables
  `join_before_host`, so nobody enters that room until the host does. An approving room also sets
  `allow_multiple_devices: false`, so a personal link passed on is in the room on one device at a
  time. A room reads `guarded` only if the `settings` in Zoom's answer confirm it, because an account's
  own locks can overrule a request.
- **Approving a registrant.** At a person's first join, `POST /meetings/{id}/batch_registrants` with
  `{ auto_approve: true, registrants_confirmation_email: false, registrants: [{ email, first_name }] }`.
  `POST /meetings/{id}/registrants` takes `auto_approve` too, but its answer leaves out `join_url` on
  a manual-approval meeting, so the batch endpoint is the one call that approves and gives the link.
  It needs a licensed host and a scheduled meeting, and its rate-limit label is `HEAVY`. If no personal
  link can be made, `/meet` answers try again rather than the room's plain link (`link_required`); the
  press of join is already on record by then.
- **Reading attendance after a meeting.** `GET /past_meetings/{id}/participants` needs Pro or above.
  Basic answers `400` with code `200`, a failed read, so a Basic host's room is never stamped as read
  and a no-show there holds for review (ruling R5; Decision #392). `404` with code `3001` is a meeting
  that never ran. `GET /past_meetings/{id}/instances` lists no plan limit but is no way round this:
  Zoom's staff report that it omits one-person meetings, so a host alone would read as absent. The
  participants call also omits one-person meetings by default (Decision #392, flag (j)).
- Store the `join_url` and the passcode in `scheduling.events.meeting_url` / `meeting_passcode`.
  Never store `start_url`: it is a host credential that expires two hours after creation. Read a
  fresh one when the host clicks join.
- Presence events are attributed by **meeting id** (`p_meeting_id` in
  `SessionBackendService.handlePresenceWebhook`), so the room record must keep the Zoom meeting id.
- Zoom refresh tokens are **single-use**. Persist the new one atomically, as with Graph.

### 7.6 Scheduled work for connectors

These rows are in `00005060_seed_scheduled_jobs.sql`, with the cadence held only in the registry row
(Decision #203).

| Job                           | Cadence (UTC) | Runs                                                                                  | Secret                     | Idempotency                                                                                                                                                                                                                                                                                                                                    |
| :---------------------------- | :------------ | :------------------------------------------------------------------------------------ | :------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `integrations-refresh-tokens` | every 10 min  | `POST /api/integrations/cron/refresh?limit=100`                                       | `INTEGRATIONS_CRON_SECRET` | Claims `active`/`degraded` connections whose access token expires within 15 min **and** that synced or connected in the last 7 days (a use writes `last_synced_at`), plus a **keep-alive** for any connection not refreshed in 30 days. That keep-alive defeats Google's ~6-month idle lapse and finds revoked grants early. `SKIP LOCKED` and a 5-minute lease; one refresh per connection per run |
| `integrations-renew-channels` | hourly :35    | `POST /api/integrations/cron/channels?limit=100`                                      | `INTEGRATIONS_CRON_SECRET` | Renews `webhook_subscriptions` whose `expires_at < now() + 24 h`. A failed renewal increments `failure_count`; at 3 the connection becomes `degraded`                                                                                                                                                                                          |
| `integrations-rewrap-secrets` | hourly :56    | `POST /api/integrations/cron/rewrap?limit=100`                                        | `INTEGRATIONS_CRON_SECRET` | Re-seals each `connection_secrets` row whose `key_id` is not the active key's, under the refresh's own 5-minute lease (`SKIP LOCKED`), so a refresh and a re-seal never hold one row at once; a commit lands only over the envelope it read. With every row on the active key it claims nothing (§9.4)                                         |
| `integrations-calendar-sync`  | every 5 min   | `POST /api/integrations/cron/sync?limit=50`                                           | `INTEGRATIONS_CRON_SECRET` | Claims each calendar a push marked due or an hour unread, under a 10-minute lease (`SKIP LOCKED`). A read lands in one SQL call, only while its claim is held. It opens a push channel where there is none. Three failed reads degrade the connection, and a good one heals it |
| `integrations-outbound-sync`  | every 5 min, :02 | `POST /api/integrations/cron/sync?task=outbound&limit=100`                         | `INTEGRATIONS_CRON_SECRET` | Claims each dirty copy under a 10-minute lease (`SKIP LOCKED`), so no copy goes out twice at once, and writes it idempotently (Decision #383, ruling R3). A refusal backs off from 5 minutes, doubling, and the eighth stops until the event next changes |
| `integrations-consent-sweep`  | daily 03:25   | `integrations.fn_sweep_consent_states()`                                              | none                       | Deletes only spent or expired CSRF bindings. The DDL comment already says "a spent row is swept"                                                                                                                                                                                                                                               |

A refresh that fails with `invalid_grant` sets the connection to `expired` and emits
`integration.reconnect_required`, a `comms.notification_types` row (category Account, not
mandatory). The settings UI's **reconnect** action follows (SSOT §3.2).

A rotated refresh token cannot be persisted in the transaction that read the old one, because the
exchange between them is a network call. The claim's lease keeps a second run off the token, and
`fn_commit_refresh` lands only over the token that run read (`database/integrations/Functions.md`).

### 7.7 Development and production fallbacks

| Condition                         | Behaviour                                                                                                                                                                                      |
| :-------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INTEGRATIONS_BACKEND_LIVE=false` | The catalogue and the caller's connections are read live (`v_my_connections`). `startConnection` refuses (409 or 503). `seal()`/`unseal()` refuse. **No fixture corpus, ever** (Decision #313) |
| Gate on, provider row disabled    | 409, "<Provider> isn't available to connect yet."                                                                                                                                              |
| Gate on, no `ENCRYPTION_KEY`      | The server refuses to boot, in production too. A placeholder or short key counts as none (§9.4)                                                                                                |
| Local consent                     | Per-developer test OAuth clients: Google in Testing (7-day refresh tokens), a personal Microsoft account, Zoom in development mode (usable by the app owner's account)                         |
| Local vault key                   | `openssl rand -hex 32` into `.env.local`. Never share one between environments (§9.4)                                                                                                          |
| Zoom presence locally             | Point a tunnel at `/api/integrations/webhooks/zoom` and set `ZOOM_WEBHOOK_SECRET` to the dev app's Secret Token                                                                                |

---

## 8. Outbound messaging

**Authority:** `SYSTEM_ARCHITECTURE.md` §The Notification Engine; Decision #57 (f);
`PRODUCT_SPEC.md` §Notifications; [`database/comms/`](../database/comms/Tables.md).

### 8.1 The dispatch pipeline

**Built (COMMS NT2, Decision #344 (a)).** The dispatcher is a Fresh route, `POST /api/comms/dispatch`,
thin over `@server/services/comms/NotificationDispatchService`, not an Edge Function. Ruling C4 (a)
(#343) put integration work on Fresh routes plus pg_cron `http` jobs, and #344 (a) applies it here,
so `supabase/functions/` gets no dispatcher and the transports run under `deno task test:unit`.

```text
comms.fn_notify ─► comms.notifications (in-app; the inbox polls /api/notifications/summary)
               └─► comms.notification_deliveries (per channel / device, status pending)
comms.notifications AFTER INSERT ─ fn_dispatch_notification (00001310), only while
     comms.fn_dispatch_enabled() (security.feature_flags['comms.dispatch_webhook']) and the row has an
     email, push or sms channel:
     pg_net POST {notification_id} ─► <Vault CRON_APP_URL>/api/comms/dispatch
                                       Authorization: Bearer <Vault COMMS_DISPATCH_SECRET>
pg_cron comms-dispatch-sweep (http, every minute) ─► POST /api/comms/cron/dispatch?limit=200 (same bearer)
     both ─► NotificationDispatchService.dispatch
               ├─ comms.fn_claim_deliveries(channels the registry serves)  FOR UPDATE SKIP LOCKED
               │     destination resolved here; skipped (no target) · suppressed (fn_is_suppressed)
               ├─ payload: title · absolute same-origin link · notification id (never body or payload)
               ├─ transport registry (dispatch-transports.ts), empty until:
               │     email → the email API (§8.5, NT3) · web → Web Push (§8.2, NT4) · sms → Twilio (§8.6, NT5)
               │     ios → APNs (§8.3) · android → FCM (§8.4)  (Growth)
               └─ comms.fn_record_delivery_result → notification_deliveries (forward only; push gone → revoke)
                  provider callbacks → comms.delivery_events (NT3, NT5)
```

**The authentication gap (flag (e)) is closed.** The trigger reads `CRON_APP_URL` and
`COMMS_DISPATCH_SECRET` from `vault.decrypted_secrets` exactly as `ops.fn_dispatch_http_job` does, and
sends `Authorization: Bearer …` (#339 ruling N3 (c) = #335 (e)). Both routes compare the bearer in
constant time and answer 404 otherwise, like the cron routes. `/api/comms/dispatch` is a named
server-to-server door in the `/api` origin guard (`utils/csrf.ts`), since the database sends no
`Origin`. The body is the id alone, so no title or recipient sits in pg_net's request log. A missing
pg_net, Vault, origin or bearer logs a scheduler warning (`ops.fn_log_scheduler_event`, once a day
per reason) and posts nothing, and the sweep sends those deliveries.

**Retries and the window.** A failed delivery is retried after `2^attempts` minutes, at most 5
attempts. A queued one whose dispatcher died is offered again after a 15-minute lease. A delivery
older than 24 hours is never sent: a pending one is closed `skipped` (`expired`), and the in-app row
is the record. A channel with no registered transport is not claimed at all, so its deliveries wait
(deferred, §3.2) and a provider turned on later still sends what is inside the window.

**Runbook: turning outbound delivery on, per environment (staging, then production).**

1. Generate `COMMS_DISPATCH_SECRET` (≥ 32 characters, e.g. `openssl rand -hex 32`) once per
   environment. Set it in the app's secret store **and** in Vault under the same name
   (`SELECT vault.create_secret('<value>', 'COMMS_DISPATCH_SECRET')`), beside `CRON_APP_URL` (the
   public origin when hosted; §9.3). Locally, `deno task db:reset` copies a well-formed one from
   `.env.local` (`cron:vault`).
2. Configure at least one transport: NT3's email (§8.5), NT4's push (§8.2) or NT5's SMS (§8.6).
   Until one is registered, the dispatcher claims nothing and the flag changes nothing.
3. Turn the flag on:
   `UPDATE security.feature_flags SET enabled = true WHERE key = 'comms.dispatch_webhook'`. It is off
   in every seed. The trigger and the sweep both obey it through the claim, so turning it off stops
   all outbound delivery at once.
4. Prove it: a POST to `/api/comms/dispatch` without the bearer answers 404; with it,
   `POST /api/comms/cron/dispatch` answers 200 with its counts; a mandatory notice's email delivery
   moves `pending → queued → sent` within a minute (COMMS_BUILD_PROMPTS CD2's `smoke:delivery`).

**One entry point.** The SSOT named `dispatch-push` and `send-email`. One dispatcher fans out to one
transport per channel instead, and those two names are now its transports. This is an
implementation choice, not a contract change.

**Retries and housekeeping.** These depend on the comms sweeps that no migration has scheduled yet:
`fn_process_queue`, `fn_reap_dead_devices` and `fn_compact_delivery_events` (Decision #203 flag
(a)). Register them in the same change that turns `comms.dispatch_webhook` on.

### 8.2 Web Push (VAPID)

**Built (COMMS NT4); sends once the VAPID keys are set and the dispatcher is on.** The transport is
`services/comms/transport-webpush.ts`, registered with the dispatcher's registry as `push` while
all three keys are well formed (a placeholder counts as absent; unconfigured, push deliveries stay
`pending`, NT2). The device routes are `GET /api/notifications/push/config` and
`POST`/`DELETE /api/notifications/devices` (`PushDeviceBackendService`); the control is Settings →
Notifications → This device.

**Setup.**

1. Generate a P-256 keypair, for example with `npx web-push generate-vapid-keys` or a Web Crypto
   script that exports the raw public key and the PKCS#8 private key as base64url.
2. All three are app env (`packages/backend/core/env.ts`; the dispatcher is a Fresh route, #344
   (a)). `VAPID_PRIVATE_KEY` is the base64url private scalar (`d`, 32 bytes) and stays on the
   server. `VAPID_PUBLIC_KEY` is the base64url raw uncompressed point (65 bytes), served to the
   browser by `GET /api/notifications/push/config` (404 while push is unconfigured).
   `VAPID_SUBJECT` = `mailto:` an operator mailbox (or an `https:` URL).
3. Never rotate the keypair casually. Every existing subscription is bound to the public key, so a
   rotation means re-subscribing every device.

**Browser flow.**

1. Ask for permission only from an explicit control in **Settings → Notifications → This device**
   ("Turn on alerts"), never on page load. The control renders only when push is configured and
   the browser has the Push API.
2. `registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`.
3. `POST /api/notifications/devices` writes `comms.device_tokens` through `comms.register_device`
   (pinned to `auth.uid()`; a narrow definer, see below) under the caller's JWT: `platform 'web'`, `provider
   'web_push'`, `token` = `endpoint`, `p256dh`, `auth_key`, `label`, `user_agent`. The service
   first refuses (422) an endpoint that is not one of the allowlisted push services, since the
   server will POST to it. "Stop on this device" is `DELETE` → `comms.revoke_device`, then
   `unsubscribe()`.
4. `apps/web/static/sw.js` has a `push` handler (`showNotification` with the title, a generic
   body, `tag` = the Topic, `data.url`) and a `notificationclick` handler that focuses a window
   already at the path or opens **only a same-origin path starting with a single `/`**; anything
   else opens `/`, so a crafted payload cannot open a redirect. In development the shell worker is
   off, so the device control registers `/sw.js?mode=push`, a push-only worker that handles no
   `fetch` and caches nothing (`ServiceWorkerBridge` keeps it).
**A shared browser** belongs to whoever turned alerts on in it last, so the previous person's
notification titles never reach the next person's screen:
- Registering an endpoint revokes any other account's live row for it (`revoked_reason =
  'reassigned'`, keys dropped). That release is why `register_device` is `SECURITY DEFINER`:
  another account's row is invisible under RLS.
- Settings shows "on" only when `POST /api/notifications/devices/status` says this subscription
  is the caller's own live device. A subscription alone is not "on".
- Signing out (`AuthService.logout`) first revokes the caller's device for this browser and
  unsubscribes it. A session that simply expires leaves the row until someone turns alerts on in
  that browser, or the push service drops the subscription (404/410 → `gone`).

**A browser Projective turned off** (PROJECTS NO3, Decision #567): when the caller's newest row for
this endpoint was revoked by the system (`gone`, `gateway_failures` or `stale`, never
`user_revoked` or `reassigned`), the status read answers `stopped: true`. Settings says "This
browser stopped receiving notifications" and offers **Turn on again**, which unsubscribes the old
subscription first (`subscribe()` would hand the dead one back unchanged), then registers a fresh
one. The Dev Context Switcher's Push permission axis draws it as **Stopped**.

5. `apps/web/static/manifest.webmanifest` (linked from `_app.tsx`): `start_url` and `scope` `/`,
   `display: standalone`, the 192 and 512 icons. A manifest is JSON and cannot read a CSS variable,
   so its colours are copies of the default theme's light-mode tokens: `theme_color` = `--primary`
   (`#007680`), `background_color` = `--bg` (`#fafdfd`), both from the seed `#288690`.
   `manifest.test.ts` recomputes them from the theme engine, so a token change fails the test.

**Sending.**

- VAPID JWT: ES256, `aud` = the endpoint's origin, `exp` ≤ 24 h, `sub` = `VAPID_SUBJECT`.
- Payload: `{ title, url, id, tag }` (never the body), `aes128gcm` (RFC 8291) in one record, ≤ 4 KB;
  `transport-webpush.test.ts` reproduces the RFC 8291 §5 test vector byte for byte.
- Headers: `TTL: 86400`, `Urgency` (critical and high → `high`, medium → `normal`, low → `low`),
  and `Topic` as the collapse key: the SHA-256 of the notification's `group_key` (base64url, 32
  characters), else its id. `fn_claim_deliveries` hands the transport both (NT4).

| Answer    | Action                                                      |
| :-------- | :---------------------------------------------------------- |
| 201       | Delivered                                                   |
| 404 / 410 | Set `revoked_at` and `revoked_reason = 'gone'`; never retry |
| 413       | A payload-construction bug; log it                          |
| 429 / 5xx | `failed` (`push_<status>`), retried by the sweep's `2^attempts` back-off (NT2); counted against the device (Device health, below) |

**iOS.** Safari supports Web Push only for a web app that has been added to the Home Screen (iOS
16.4 and later), and only with a valid web app manifest. Tell the person so in Settings rather than
showing a dead switch (root `CLAUDE.md` §3.11). Built: on an iPhone or iPad outside a Home-Screen
app, Settings → This device says how to add Projective to the Home Screen instead of offering the
control.

**Device health** (PROJECTS NO3, Decision #567; PRD-E18). A 404 or 410 revokes the device at once.
Every other failed send counts against it in `fn_record_delivery_result`: `failure_count + 1`,
and `failing_since` set on the first failure of a run. A success resets both and refreshes
`last_seen_at`. The daily `fn_reap_dead_devices` (03:32) revokes a device only after 5 consecutive
failures whose first is at least 24 hours old (`gateway_failures`), so the five retries of one
notification in a ~30-minute outage never drop a working browser; and it revokes one that nothing
has reached for 180 days (`stale`). Probe: `supabase/probes/push_device_health.sql`.

**Not built.** `Retry-After` is not read (the sweep's back-off governs).

### 8.3 Apple Push Notification service (Growth: native iOS app)

**Setup.**

1. Apple Developer → Certificates, IDs & Profiles → Keys → create a key with **APNs** enabled. You
   get a `.p8` file and its Key ID.
2. Note the Team ID. Give the App ID (the bundle id) the Push Notifications capability.
3. Use **token-based authentication**. A token key does not expire, serves every app on the team and
   can be revoked. Prefer it over certificates.
4. Edge secrets: `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRIVATE_KEY` (the `.p8` PEM)
   and `APNS_ENVIRONMENT` (`sandbox` | `production`).

**Sending.**

- HTTP/2 `POST https://api.push.apple.com/3/device/<token>` (`api.sandbox.push.apple.com` for
  development builds).
- Headers: `authorization: bearer <JWT ES256 { iss: team, iat }, header kid>`, `apns-topic`,
  `apns-push-type: alert`, `apns-priority: 10` (`5` for low urgency), `apns-expiration` and
  `apns-collapse-id`.
- Reuse the JWT for 20–60 minutes. Apple rejects tokens that are refreshed too often or are too old.

| Answer                                    | Action             |
| :---------------------------------------- | :----------------- |
| 410 `Unregistered` · 400 `BadDeviceToken` | Revoke the device  |
| 403 (credentials)                         | Raise an ops alarm |

**Runtime check.** APNs requires HTTP/2. Confirm that the Supabase Edge Runtime's `fetch` negotiates
HTTP/2 to `api.push.apple.com` before you commit to it. If it does not, the APNs leg runs from the
app server.

### 8.4 Firebase Cloud Messaging, HTTP v1 (Growth: native Android app)

**Setup.**

1. Create a Firebase project and add the Android app (the package name).
2. Create a service account with the **Firebase Cloud Messaging API Admin** role. Prefer Workload
   Identity Federation over a JSON key wherever the host supports it.
3. Edge secrets: `FCM_PROJECT_ID` and `FCM_SERVICE_ACCOUNT_JSON`.
4. Use the **HTTP v1 API only**. The legacy server-key API has been shut down.

**Sending.**

1. Mint an access token: sign a JWT with RS256 using the service-account key, then call
   `POST https://oauth2.googleapis.com/token` with
   `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer` and the scope
   `https://www.googleapis.com/auth/firebase.messaging`. Cache the token for its lifetime.
2. Call `POST https://fcm.googleapis.com/v1/projects/{FCM_PROJECT_ID}/messages:send` with
   `{ message: { token, notification: { title, body }, data: { url, id }, android: { priority,
   collapse_key, ttl } } }`.

| Answer                                 | Action              |
| :------------------------------------- | :------------------ |
| 404 `UNREGISTERED` · 400 invalid token | Revoke the device   |
| 429 / 503                              | Exponential backoff |

### 8.5 Transactional email

**Two senders, one domain reputation.**

- GoTrue sends the auth mail: confirmation, recovery, reauthentication, the magic-link and
  email-change notices, and the password, identity and MFA security notifications. Its branded
  templates are in `supabase/templates/`; the set, and what reaches each, is SYSTEM_ARCHITECTURE
  §Authentication & Identity (Decision #448).
- The app sends secondary-email verification (`verification-mailer.ts`) and notification email
  (the dispatcher's email transport, `POST /api/comms/dispatch`, NT3).

Both must use **one provider** and **one sending subdomain**.

**Provider choice (flag (f)).**

| Criterion                             | Resend                                                                                      | Postmark                       | Amazon SES                                                |
| :------------------------------------ | :------------------------------------------------------------------------------------------ | :----------------------------- | :-------------------------------------------------------- |
| Transactional deliverability          | Good                                                                                        | Excellent (its whole business) | Good once warmed; you own the reputation                  |
| Transactional vs marketing separation | Separate domains / API keys                                                                 | Native **message streams**     | Configuration sets                                        |
| SMTP for GoTrue                       | Yes                                                                                         | Yes                            | Yes                                                       |
| Signed webhooks                       | Svix (`svix-*` headers)                                                                     | Basic auth / IP allow-list     | SNS (signed messages)                                     |
| Already in Projective's vocabulary    | **Yes**: the `NotificationDelivery.provider` JSDoc names `resend` (the column is free text) | No                             | No                                                        |
| Operational burden                    | Low                                                                                         | Low                            | Higher: leave the sandbox, SNS plumbing, suppression list |

**Recommendation: Resend for the MVP.** The documented `comms` gateway vocabulary already names it.
The `provider` column is free text, so this is about consistency, not a migration. Its HTTP API and
SMTP cover both senders. Svix gives signed, replayable webhooks that match the house standard. SES
is the cost path at scale, behind the same `MailTransport`. The commented SendGrid block in
`config.toml` is scaffolding; replace it.

**Setup.**

1. **Domains.** Send transactional mail from `notify.<domain>`. Keep marketing and newsletter mail
   on a different subdomain (`news.<domain>`), so a marketing complaint cannot hurt a password
   reset. The newsletter's **confirmation** mail leaves from the platform param
   `newsletter_mail_from` (CD1 step 5, Decision #480 flag (a), PRD-E14; no env key), e.g.
   `Projective <news@news.<domain>>`; while it is unset it falls back to `MAIL_FROM` and the server
   logs that once. Its broadcasts go out from `news.<domain>` (setup 8). Verify `news.<domain>` in
   Resend with its own SPF, DKIM, Return-Path and DMARC (setup 2) before setting the param.
2. **DNS.**
   - SPF (the provider's include);
   - DKIM (the provider's records);
   - a custom Return-Path / MAIL FROM;
   - DMARC at `v=DMARC1; p=quarantine; rua=mailto:dmarc@<domain>`, then `p=reject` after 30 clean
     days.
3. **An API key** scoped to sending, restricted to the domain → `RESEND_API_KEY` (app env **and**
   Edge secret). `MAIL_FROM` = `Projective <no-reply@notify.<domain>>`.
4. **GoTrue SMTP.** Built in `supabase/config.toml` (Decision #448), declared off so local mail
   stays in Mailpit:

   ```toml
   [auth.email.smtp]
   enabled = false
   host = "smtp.resend.com"
   port = 465
   user = "resend"
   pass = "env(SUPABASE_AUTH_SMTP_PASS)"
   admin_email = "env(SUPABASE_AUTH_SMTP_ADMIN_EMAIL)"
   sender_name = "Projective"
   ```

   **Hosted runbook, per project (staging, then production):**
   1. Dashboard → Authentication → SMTP Settings: enable custom SMTP with the values above, the
      password = the Resend sending key (`SUPABASE_AUTH_SMTP_PASS`, the same value as
      `RESEND_API_KEY`), the sender email = the bare address inside `MAIL_FROM`
      (`SUPABASE_AUTH_SMTP_ADMIN_EMAIL`), sender name `Projective`.
   2. Dashboard → Authentication → URL Configuration: **Site URL = the app's public origin**. The
      reauthentication email and every security notification build their logo and links on
      `{{ .SiteURL }}`; GoTrue passes them no `RedirectTo`.
   3. Templates, subjects, the five notifications and the 30 s minimum interval (equal to the app's
      Resend cooldown): either paste each `supabase/templates/*.html` body and its subject from
      `config.toml` into Dashboard → Authentication → Email Templates, or run
      `SUPABASE_AUTH_EMAIL_SMTP_ENABLED=true supabase config push --project-ref <ref>` with both
      secrets in the environment. Without that variable the push sends `enabled = false`, which
      switches hosted SMTP **off**. Verified locally: the variable turns the same block on.
   4. Rate limits: raise `email_sent` (Dashboard → Authentication → Rate Limits) to the provider
      plan. Re-check `enable_confirmations = true`.
   5. Prove it: request a reset from `/forgot-password` and change a password, then confirm both
      emails arrive branded, with DKIM pass, a reset link of `/forgot-password?step=reset` (no
      address) and the logo loading. Only then is PRD-E6 ✅.
5. **App transport.** Built (Decision #391): `configuredTransport()` returns a Resend HTTP transport
   when `RESEND_API_KEY` is well formed (`re_…`; the placeholder counts as absent) and `MAIL_FROM` is
   an address. A guest's message sends no `Idempotency-Key`, because each retry carries a new link,
   and Resend refuses a reused key with a different body. A timed-out send can therefore arrive
   twice, which is harmless: both links work.
6. **Webhooks: built (COMMS NT3), `POST /api/comms/webhooks/resend`.**
   - **Events:** `email.delivered`, `email.bounced`, `email.complained` and `email.delivery_delayed`;
     `email.failed` and `email.suppressed` fail the delivery, and the rest are only recorded.
   - **Verification:** the Svix headers are checked before the body is parsed: an HMAC-SHA256 over
     `${svix-id}.${svix-timestamp}.${body}`, keyed with the base64 secret after `whsec_`
     (`RESEND_WEBHOOK_SECRET`). The comparison is constant time against every `v1,` signature, with a
     300 s tolerance. The body is capped at 256 KiB.
   - **Recording:** `comms.fn_record_delivery_event` claims `comms.delivery_events` with
     `provider = 'resend'` and `provider_event_id = svix-id`, and applies the effect in the same
     transaction, so a replay is a 2xx no-op. It finds the delivery by Resend's message id, which
     the send recorded as `provider_ref`. Every send also carries the delivery id as Resend's
     `Idempotency-Key`.
   - **The newsletter's share (CD1 step 5).** After the claim, a new delivery or a replay alike,
     `contact.created`, `contact.updated`, `contact.deleted`, `contact.topics.updated` and
     `email.complained` go to `community.record_newsletter_provider_event` (setup 8). Its failure is a
     503, so Resend sends the event again.
   - **Runbook, per environment:** in Resend → Webhooks, add
     `https://<origin>/api/comms/webhooks/resend` with those four events plus `email.failed`, and
     the four `contact.*` events above, and put its signing secret in the app's secret store as
     `RESEND_WEBHOOK_SECRET`. Prove it with
     Resend's test recipients: `delivered@resend.dev` leads to `delivered`; `bounced@resend.dev`
     suppresses the address for every category; `complained@resend.dev` suppresses it for
     Marketing only (COMMS_BUILD_PROMPTS CD2's `--send` cases).
7. **Suppression follows PRODUCT_SPEC §Notifications rule 3 and Decision #339, ruling N3 (b).**
   - **A hard bounce** (`bounce.type = Permanent`) suppresses the address for email in **every**
     category, because it cannot receive mail. Its owner is told once, in the app
     (`account.email_undeliverable`), and Settings → Account shows the address as undeliverable
     with **Confirm again**. Confirming the address lifts the block
     (`lifted_reason = 'reverified'`).
   - **A complaint or an unsubscribe** suppresses Marketing only: the address works and the person
     objects, so transactional and security mail still goes out. The unsubscribe also turns the
     person's Marketing email off; turning it back on in Settings → Notifications lifts it
     (`lifted_reason = 'resubscribed'`). A complaint stays (Decision #627).
   - **A temporary bounce** is only recorded.
   - **Unsubscribing:** every Marketing-category email carries a one-click `List-Unsubscribe`
     (RFC 8058) to `POST /api/comms/unsubscribe`. Its signed token names the person, never an
     address.
8. **The newsletter (Decision #480, PRD-E11).** Postgres is the record
   (`community.newsletter_subscriptions`) and the opt-in is double:
   - **Built.** A subscribe that leaves something awaiting confirmation mails a link
     (`newsletter-mailer.ts`, through `deliverMail`, at most once every 10 minutes per address, never
     to an address `comms.fn_is_suppressed` refuses for marketing). Every newsletter mail carries
     `List-Unsubscribe: <https://<origin>/api/newsletter/unsubscribe?token=…>` and
     `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058; `MailMessage.headers`). The link
     opens `/newsletter/confirm`, whose button confirms; the link works for 7 days.
   - **Built (CD1 step 5): the provider's copy.** Resend **contacts** are global to the account,
     grouped by Segments, with Topics a contact can leave one by one. The `newsletter-provider-sync`
     http job (every 5 minutes, `POST /api/newsletter/cron/sync`, the dispatcher's
     `COMMS_DISPATCH_SECRET`) keeps exactly one contact in the newsletter segment for each address that
     is confirmed, not unsubscribed and not suppressed. It creates the contact subscribed with every topic set
     explicitly (`opt_in` for what the row holds, `opt_out` for the rest), sets the topics of a known
     one, and deletes the contact of an address that left or is suppressed. The address and its
     topics are the only data sent. It never re-subscribes a contact Resend shows as unsubscribed
     unless its owner has just confirmed again through Projective. It makes at most 5 calls a second
     (half the team's limit, which transactional mail shares) and ends a pass at a 429.
   - **Built: the provider's events.** Through setup 6's webhook (one endpoint, one Svix secret):
     Resend's unsubscribe, a topic opt-out (only for a topic Resend had opted in, so the sync's own
     echo changes nothing), a contact deleted in the dashboard, or a spam complaint takes the address
     or the topic off the row (`unsubscribed_reason` `provider` / `complaint`). An opt-in made at
     Resend is not consent: the row is re-synced, so Projective's topics win. The provider can take
     an address off the list, never put one on.
   - **Runbook, per environment (CD2):** create the segment, and the topics `General` and
     `Changelog` with a **default subscription of opt_out**. Set `newsletter_provider_segment_id`,
     `newsletter_provider_topic_ids` (`{"general": "<id>", "changelog": "<id>"}`) and
     `newsletter_mail_from` in `security.platform_params`, then turn the `newsletter.provider_sync`
     flag on. Always send a broadcast to the segment **with one topic**, so it reaches only the
     contacts opted in to it. Use the account's contacts for the newsletter alone: the sync deletes a
     contact it finds for an address that is not send-eligible.

**Development and production.**

| Environment             | GoTrue mail                                                                                                                            | App mail                                                                             |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| Local                   | **Mailpit** at `http://127.0.0.1:54324`. If a `kong reload` drops the template server, run `docker restart supabase_kong_<project_id>` | `delivery: "logged"`: the verify link prints as `[dev mail] …` in the server console |
| Staging                 | The provider, on a staging subdomain                                                                                                   | The provider                                                                         |
| Production, no provider | GoTrue's built-in sender: rate-limited, **not acceptable**                                                                             | `delivery: "unavailable"`; the address is saved unverified. **A go-live blocker**    |

### 8.6 SMS: Twilio (Growth; Level 1 phone verification)

- **Phone OTP through GoTrue.** `[auth.sms.twilio]` (`account_sid`, `message_service_sid`,
  `auth_token = "env(SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN)"`) is already scaffolded. Level 1 phone
  verification (`PRODUCT_SPEC.md` §Identity) uses it.
- **The notification SMS channel** goes through the dispatcher (`POST /api/comms/dispatch`, NT5) → the Messaging Service. Status
  callbacks are verified with `X-Twilio-Signature` and written to `comms.delivery_events`.
- **Fraud.** Restrict SMS geo-permissions to launch markets, and consider Twilio Verify's
  SMS-pumping protection for OTP.

---

## 9. Security, storage and edge compute

### 9.1 Cloudflare Turnstile

**Role.** Turnstile works in two layers.

1. **GoTrue's native CAPTCHA** protects the auth API that the public anon key exposes. Without it, a
   bot can call `/auth/v1/signup` directly and bypass every app-side control. GoTrue skips the check
   for admin (service-role) credentials.
2. **App-verified Turnstile** protects the anonymous write routes the app owns, and the one auth
   write GoTrue cannot see: `/join` creates its account with `auth.admin.createUser` (Decision #447).

| Surface                                                                        | Layer  | Status                                                                                                                                                      |
| :----------------------------------------------------------------------------- | :----- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/login` and the sign-in dialog, `/forgot-password`, `/verify` resend          | GoTrue | **Built** (Decision #447): the token rides the password grant, recover and resend                                                                           |
| `/join` (password and enterprise sign-up)                                      | App    | **Built** (Decision #447): `/api/auth/join` verifies before `createUser`; the confirmation that follows goes through the service role                       |
| Direct `/auth/v1/signup`, `/otp`, `/magiclink`, `/sso` with the anon key       | GoTrue | **Built**: refused without a token. `/sso` forwards none yet (flag (b) of #447)                                                                             |
| Newsletter opt-in (`POST /api/newsletter/subscribe`)                           | App    | **Built** (Decision #480): action `newsletter`, verified before the write; the footer form loads the widget on its first focus                             |
| Feedback board and help-vote writes (`community`, open to signed-out visitors) | App    | **Proposed**                                                                                                                                                |
| `/contact`                                                                     | none   | **Excluded.** PUBLIC_ROUTES P3 rules "No CAPTCHA dependency" (honeypot + per-IP and per-email ceilings, Decision #276). Revisit only by a ruling (flag (h)) |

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

**Authority:** [`database/files/Storage.md`](../database/files/Storage.md) (paths, policies, the
upload pipeline) and `00005040_seed_storage_buckets.sql`. The twelve buckets the brief's pass found
are listed, including `workspace`, `contact` and `showcase`, which the brief did not name, and
`evidence` (T&S R1); `data_exports` and `originals` are in Storage.md.

| Bucket          | Visibility                 | Size limit | Written by                                              | AV scan (**Proposed**, §6.4) | Publication gate (§6.3)         | Notes                                                                                            |
| :-------------- | :------------------------- | :--------- | :------------------------------------------------------ | :--------------------------- | :------------------------------ | :----------------------------------------------------------------------------------------------- |
| `quarantine`    | Private                    | 50 MiB     | The uploader, by a signed upload URL under `{user_id}/` | Runs on the claim            | n/a                             | Objects leave on promote or refuse. **Abandoned uploads are never swept** (Storage.md §Deferred) |
| `personal`      | Private                    | 50 MiB     | The service role (promote)                              | Yes                          | Private zone: none              | Library originals + WebP tiers                                                                   |
| `workspace`     | Private                    | 50 MiB     | The service role (promote)                              | Yes                          | none                            | Team / business libraries                                                                        |
| `project`       | Private                    | 50 MiB     | The service role (promote)                              | Yes                          | none                            | Stage files and submissions                                                                      |
| `messages`      | Private                    | 50 MiB     | The service role (promote)                              | Yes                          | none                            | Chat attachments                                                                                 |
| `contact`       | Private; operator read     | 10 MiB     | The contact pipeline only                               | Yes                          | none                            | Swept hourly when unsent (`contact-attachment-sweep`)                                            |
| `invoices`      | Private                    | 20 MiB     | Service-generated                                       | n/a                          | n/a                             | PDFs are rendered per request today; stored PDFs are not built                                   |
| `verification`  | Private, service role only | 20 MiB     | The service role                                        | Yes                          | n/a                             | **Never** Stripe Identity images: Stripe holds those                                             |
| `evidence`      | Private, service role only | 50 MiB     | `ReportsBackendService` (a reported file's copy)        | Upstream (library)           | n/a                             | `{report_id}/{file_id}`; kept for the reviewer, retention per the I1 table (T&S R1)             |
| `avatars`       | **Public**                 | 5 MiB      | `MediaBackendService` rendition cut                     | Upstream (library)           | **Required**                    | Served from `SUPABASE_PUBLIC_URL`                                                                |
| `showcase`      | **Public**                 | 50 MiB     | The rendition cut                                       | Upstream                     | **Required** (frames for video) |                                                                                                  |
| `catalogue`     | **Public**                 | 10 MiB     | The service role (catalogue media writes)               | Upstream                     | **Required**                    |                                                                                                  |
| `public_assets` | **Public**                 | 10 MiB     | The service role (favicons, platform assets)            | Upstream                     | **Required** (except favicons)  |                                                                                                  |

**Operations.**

- Database point-in-time recovery does **not** cover Storage objects. The private buckets need their
  own backup and retention policy before any client deliverable is entrusted to them.
- The streaming proxy (`/api/media/proxy/[fileId]`) has no CDN in front of it (Storage.md
  §Deferred).

### 9.3 Supabase Vault: the secret registry

Vault holds the secrets that **Postgres itself** must present (pg_net). It is not a store for OAuth
tokens (those go in `connection_secrets`, §9.4) or for the app's env.

| Vault name                 | Value                                                                                         | Consumer                          | Status                                          |
| :------------------------- | :-------------------------------------------------------------------------------------------- | :-------------------------------- | :---------------------------------------------- |
| `CRON_APP_URL`             | The origin the **database** reaches the app on (`http://host.docker.internal:<PORT>` locally) | `ops.fn_dispatch_http_job`        | **Shipped**; provisioned nowhere yet (#203 (b)) |
| `FINANCE_CRON_SECRET`      | The same value as the app env key                                                             | finance http jobs                 | same                                            |
| `ACCOUNT_CRON_SECRET`      | same                                                                                          | `account-erasures`                | same                                            |
| `SCHEDULING_CRON_SECRET`   | same                                                                                          | `scheduling-availability-horizon` | same                                            |
| `CONTACT_CRON_SECRET`      | same                                                                                          | `contact-attachment-sweep`        | same                                            |
| `COMMS_DISPATCH_SECRET`    | ≥ 32 chars; also app env                                                                      | the comms dispatch trigger and `comms-dispatch-sweep` | **Shipped** (NT2, #344 (a)); local via `cron:vault` |
| `INTEGRATIONS_CRON_SECRET` | ≥ 32 chars; also app env                                                                      | the §7.6 jobs                     | **Shipped**; provisioned nowhere yet            |
| `MODERATION_CRON_SECRET`   | ≥ 32 chars; also app env                                                                      | `moderation-drain`                | **Shipped** (SN6, #653)                        |

```sql
-- Per environment, by an operator. Never in a migration or a seed.
SELECT vault.create_secret('https://app.example.com', 'CRON_APP_URL');
SELECT vault.create_secret('XXXX-XXXX', 'FINANCE_CRON_SECRET');
-- Rotate: update Vault and the app env in one change window, because the route compares the two.
SELECT vault.update_secret((SELECT id FROM vault.secrets WHERE name = 'FINANCE_CRON_SECRET'), 'XXXX-XXXX');
```

Verify the registry with `deno task cron:run --list`. Until the secrets exist, each http job skips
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

**Boot.** `assertVaultKeyAllowed()` (called from `apps/web/main.ts`, the same pattern as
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

| Function                                                | Status                               | `verify_jwt`             | Secrets                                                                                      | Invoked by                    |
| :------------------------------------------------------ | :----------------------------------- | :----------------------- | :------------------------------------------------------------------------------------------- | :---------------------------- |
| `scan-file`                                             | **Legacy mock; a defect (flag (d))** | `false`                  | `VIRUSTOTAL_API_KEY` (read, unused)                                                          | Nothing in the codebase       |
| ~~`comms-dispatch`~~ (SSOT: `dispatch-push` + `send-email`) | **Not an Edge Function** (Decision #344 (a)): the Fresh route `POST /api/comms/dispatch` (§8.1) | n/a | app env | pg_net from the comms trigger |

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

| Key                                                                                                            | Status                            | Read by                                                       | Kind                   |
| :------------------------------------------------------------------------------------------------------------- | :-------------------------------- | :------------------------------------------------------------ | :--------------------- |
| `STRIPE_SECRET_KEY` · `STRIPE_WEBHOOK_SECRET` · `STRIPE_THIN_WEBHOOK_SECRET` · `STRIPE_CONNECT_WEBHOOK_SECRET` | In contract                       | `core/stripe.ts`                                              | secret                 |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`                                                                           | In contract                       | served by `GET /api/finance/cards/setup`                      | public                 |
| `STRIPE_API_BASE`                                                                                              | In contract (dev)                 | `core/stripe.ts`                                              | config                 |
| `STRIPE_PAYMENT_METHOD_DOMAINS`                                                                                | **In contract** (CK6)             | `scripts/stripe-domains.ts`                                   | config                 |
| `STRIPE_APPLE_PAY_DOMAIN_ASSOCIATION`                                                                          | **In contract** (CK6), unset      | the `/.well-known/apple-developer-merchantid-domain-association` route | public                 |
| `EMBEDDINGS_ENABLED` · `VOYAGE_API_KEY` · `VOYAGE_API_BASE`                                                    | In contract                       | `isEmbeddingsLive`, `voyage-client.ts`                        | gate · secret · config |
| `LINK_SAFETY_API_KEY`                                                                                          | In contract                       | `link-reputation.ts`                                          | secret                 |
| `GOOGLE_INTEGRATION_*` · `MICROSOFT_INTEGRATION_*` · `ZOOM_CLIENT_*` · `DROPBOX_*` · `FRAMEIO_*`               | In contract                       | `integrations/oauth.ts`                                       | secret                 |
| `ZOOM_WEBHOOK_SECRET`                                                                                          | In contract                       | `presence/zoom.ts`                                            | secret                 |
| `S3_ACCESS_KEY_ID` · `S3_SECRET_ACCESS_KEY`                                                                    | In contract                       | `adapters/aws.ts`                                             | secret                 |
| `ENCRYPTION_KEY`                                                                                               | In contract                       | `token-vault.ts`                                              | secret                 |
| `*_CRON_SECRET` (finance, account, scheduling, contact, integrations, search)                                  | In contract                       | cron routes                                                   | secret                 |
| `COMMS_DISPATCH_SECRET`                                                                                        | In contract (NT2, #344 (a))       | `NotificationDispatchService` (both dispatch routes) + Vault  | secret                 |
| `INTEGRATIONS_BACKEND_LIVE` · `FILES_BACKEND_LIVE` · `FINANCE_BACKEND_LIVE` · …                                | In contract                       | `core/supabase.ts`                                            | gate                   |
| `MODERATION_BACKEND_LIVE`                                                                                      | **In contract** (SN3)              | the publication gate                                          | gate                   |
| `HOSTED_MODERATION_LIVE` · `SIGHTENGINE_API_USER` · `SIGHTENGINE_API_SECRET`                                   | **In contract** (SN4)              | `services/moderation/sightengine.ts` (the publication gate and the public-copy text screen) | gate · config · secret |
| `MALWARE_SCAN_LIVE`                                                                                            | **In contract** (SN1, #621)       | `services/files/malware-scan.ts`                              | gate                   |
| `HASH_MATCH_LIVE`                                                                                              | **In contract** (H1, #731), off pending counsel | `services/files/known-image-match.ts`                   | gate                   |
| `SAFETY_NODE_URL` · `SAFETY_NODE_TOKEN`                                                                        | **In contract** (SN1)             | `core/safety-node.ts` (the upload scan; SN3, SN6)             | url · secret           |
| `FILES_CRON_SECRET`                                                                                            | **In contract** (SN1)             | `POST /api/files/cron/av-rescan` + Vault                      | secret                 |
| `MODERATION_CRON_SECRET`                                                                                       | **In contract** (SN6, #653)      | `POST /api/ops/cron/moderation` + Vault                       | secret                 |
| `TURNSTILE_SITE_KEY` · `TURNSTILE_SECRET_KEY`                                                                  | **In contract** (#447)            | `core/turnstile.ts`; site key served by a route               | public · secret        |
| `SUPABASE_AUTH_CAPTCHA_SECRET`                                                                                 | **In contract** (#447)            | `supabase/config.toml` `env(...)`                             | secret                 |
| `SUPABASE_AUTH_SMTP_PASS` · `SUPABASE_AUTH_SMTP_ADMIN_EMAIL`                                                   | **Built** (#448), off locally     | `supabase/config.toml` `env(...)`                             | secret · config        |
| `RESEND_API_KEY` · `MAIL_FROM` · `RESEND_WEBHOOK_SECRET` (NT3)                                                 | **Built, no key yet**             | `services/mail/transport.ts`, the dispatcher's email transport (NT3), the webhook route | secret · config        |
| `VAPID_PUBLIC_KEY`                                                                                             | **Built, no key yet** (NT4)       | app (served by `/api/notifications/push/config`)              | public                 |
| `VAPID_PRIVATE_KEY` · `VAPID_SUBJECT`                                                                          | **Built, no key yet** (NT4)       | app env (the dispatcher's push transport, NT4)                | secret · config        |
| `APNS_KEY_ID` · `APNS_TEAM_ID` · `APNS_BUNDLE_ID` · `APNS_PRIVATE_KEY` · `APNS_ENVIRONMENT`                    | **Proposed** (Growth)             | app env (the dispatcher)                                      | secret · config        |
| `FCM_PROJECT_ID` · `FCM_SERVICE_ACCOUNT_JSON`                                                                  | **Proposed** (Growth)             | app env (the dispatcher)                                      | config · secret        |
| `MICROSOFT_INTEGRATION_TENANT`                                                                                 | In contract                       | the Microsoft identity URLs (`common` by default)             | config                 |
| `SHARED_STORE_URL`                                                                                             | **In contract** (RT2, #757), unset | `core/kv.ts` (`openSharedStore`)                              | secret                 |

```env
# PROPOSED additions. Not in .env.example until their code lands (same-change rule, Decision #335).

# Safety node (§6). MALWARE_SCAN_LIVE, SAFETY_NODE_URL and SAFETY_NODE_TOKEN (SN1),
# MODERATION_BACKEND_LIVE (SN3) and MODERATION_CRON_SECRET (SN6) are in the contract.

# Transactional email (§8.5)
RESEND_API_KEY=XXXX-XXXX
RESEND_WEBHOOK_SECRET=XXXX-XXXX
MAIL_FROM=XXXX-XXXX                     # Projective <no-reply@notify.<domain>>

```

---

## 11. Rollout sequence and go-live checklist

Each step lands as its own change, with its code, migration, Zod schema, docs and Dev Context
Switcher control together.

| Phase               | Step                                                                         | Depends on                           | Proven by                                                                                              |
| :------------------ | :--------------------------------------------------------------------------- | :----------------------------------- | :----------------------------------------------------------------------------------------------------- |
| **MVP-0: blockers** | 1. Disable and delete `scan-file` (flag (d))                                 | A go-ahead                           | `config.toml` diff; `supabase functions list` on every project                                         |
|                     | 2. Email: domain + DNS + GoTrue SMTP + the app transport (§8.5)              | Flag (f) ruling                      | A confirmation from `/join` arrives with DKIM pass; `/settings` secondary email verifies               |
|                     | 3. Turnstile keys per environment (§9.1; the code is built, #447)            | Keys                                 | A bot sign-up via `/auth/v1/signup` without a token is refused; the dummy "fail" key refuses in the UI |
|                     | 4. Stripe live configuration (§4.3) + the Vault cron secrets (§9.3)          | Stripe account review                | SSOT §1.3 manual checklist in the sandbox; one live end-to-end, refunded                               |
|                     | 5. Web Risk in `link-reputation.ts` (§6.5): built (ruling T5)                | A GCP project, a restricted key      | `link-scan.test.ts` against a stubbed Web Risk; the Safe Browsing test host still `blocked` offline    |
|                     | 6. Safety node: ClamAV + the publication gate (§6.1, §6.3, §6.4)             | Flag (g) sizing, a VM                | EICAR → `quarantined`; a flagged fixture image → 422; node down → 503 (built: SN1, SN3; a hosted node pending)                                  |
| **MVP-1: trust**    | 7. Presidio Tier 3: queue, worker, review sink (§6.2; built: SN6, #653; a hosted node pending) | Flag (g) schema ruling               | A seeded obfuscated message produces one automated review row; latency on send unchanged               |
|                     | 8. Web Push on the built dispatcher (§8.1, §8.2; the bearer and the sweep are built, NT2) | VAPID keys                             | An unauthenticated POST to `/api/comms/dispatch` → 404; a 410 revokes the device                            |
|                     | 9. Voyage on (§5)                                                            | DPA + written no-training terms (T5) | `x-discovery-ranking: semantic`; breaker test; backfill idempotent                                     |
| **Growth**          | 10. The `ENCRYPTION_KEY` envelope + the schema fix (§9.4): built             | Decision #343, ruling C4 (c)         | `token-vault.test.ts`; `integrations_runtime.sql`; the boot refuses a missing or short key             |
|                     | 11. Connectors: Google, then Microsoft, then Zoom OAuth (§7)                 | Step 10, flag (a), flag (i)          | Consent → callback → `v_my_connections` active; refresh job; channel renewal; erasure revokes          |
|                     | 12. APNs / FCM with the native apps (§8.3, §8.4)                             | Native apps                          | Device registration → delivery → revocation on `Unregistered` / `UNREGISTERED`                         |
|                     | 13. SMS / Level 1 phone verification (§8.6)                                  | Twilio account                       | GoTrue phone OTP; geo-permissions limited                                                              |

**The go-live gate:** every MVP-0 row is proven, every `*_BACKEND_LIVE` gate in production is set
deliberately (none is left at its default by accident), and the §3.4 register is reflected in the
privacy notice.

---

## 12. Open decisions (Decision #335)

These are logged in [`decisions-122-126.md`](../reference/decisions/decisions-122-126.md) as
**#335**. Each needs a human. This document recommends; it does not choose.

| Flag | Contradiction or gap                                                                                                                                                                                      | Recommendation                                                                                                                                                  |
| :--- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a)  | Calendar strategy: the seed + SSOT §3.2 say Nylas; this brief says direct Google / Graph / Zoom                                                                                                           | **Ruled: direct** (Decision #383, ruling R1; §7.2)                                                            |
| (b)  | `connection_secrets` cannot store an envelope: no wrapped-DEK column, one nonce for two ciphertexts, no S3 key-pair column                                                                                | **Built:** the columns + CHECK in §9.4. **Ruled** against a dev-only `ENCRYPTION_KEY`: it is the vault's key everywhere (Decision #343, ruling C4 (c))           |
| (c)  | Decision #128 names the Safe Browsing Lookup API v4, which Google licenses for non-commercial use                                                                                                         | Move `link-reputation.ts` to Web Risk `uris:search`; keep the env name (§6.5)                                                                                   |
| (d)  | `scan-file` is public (`verify_jwt = false`), service-role, writes non-existent statuses and a column, and bypasses the in-process pipeline                                                               | Disable and delete it now; ClamAV goes into `completeUpload` (§6.4, §9.5)                                                                                       |
| (e)  | The comms dispatch trigger calls its Edge Function with no authentication                                                                                                                                 | **Built** (NT2, Decision #344 (a)): a Vault-held `COMMS_DISPATCH_SECRET` bearer, read like `ops.fn_dispatch_http_job`, on a Fresh route (§8.1)                                                                        |
| (f)  | No email provider is chosen; `config.toml` sketches SendGrid while the documented `comms` gateway vocabulary names Resend                                                                                 | Resend for the MVP; SES as the cost path behind the same transport (§8.5)                                                                                       |
| (g)  | Safety-node sizing (SSOT: one 2 GB box for Presidio) and the automated-finding sink (`ops.reports.reporter_user_id` is a person)                                                                          | One 4 vCPU / 8 GB node (or two nodes); a `source` column with a nullable reporter for `automated` rows, or a separate findings table (§6.1, §6.2)               |
| (h)  | Turnstile on `/contact` vs PUBLIC_ROUTES P3 "No CAPTCHA dependency"; `security.turnstile_verifications.ip` has no retention                                                                               | Keep `/contact` CAPTCHA-free; protect GoTrue, the newsletter and community writes. **The retention half is moot:** the table is dropped (Decision #336, ruling Q0.2 (b); #614), so no IP is kept (§9.1) |
| (i)  | Seeded scopes: Google `drive.readonly` is restricted (an annual CASA assessment); Zoom `meeting:write` may be a classic scope; the Outlook row lacks `offline_access` / `User.Read`                       | **Done** for Zoom and Outlook (Decision #383, rulings applied in SCH-WP4a). **Open** for Drive: `drive.file` + Picker (§7.3)                                    |
| (j)  | PRODUCT_SPEC §AML says users are sanctions-screened "during Level 2 and Level 3"; Stripe Identity does not screen                                                                                         | Record that the screen is Stripe Connect's, reached through the payout-ready gate's account half; a dedicated screening vendor only on enterprise demand (§4.4) |
| (k)  | SYSTEM_ARCHITECTURE §Runtime says keys "are stored in Supabase Vault and accessed via environment variables in Edge Functions", conflating Vault with Edge secrets; the app reads Stripe from its own env | Reword that sentence to the §3.1 table                                                                                                                          |

---

_Change log: 2026-10-29. Created from the external-providers brief: a register of 24 providers, the
safety-node reference configuration, the connector handshake, the dispatch pipeline, the KMS
envelope, the env register, and Decision #335 flags (a)–(k)._
