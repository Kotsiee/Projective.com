# External Providers & Infrastructure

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

| Mark | Meaning |
| :-- | :-- |
| **Shipped** | A live code path that has been verified by a test, a probe or the smoke test. |
| **Wired · gated off** | The code exists behind a `*_BACKEND_LIVE` gate or a feature flag that defaults to off. |
| **Stub** | A seam exists, but it refuses, mocks or logs. It makes no provider call. |
| **Planned (SSOT)** | Designed in `SYSTEM_ARCHITECTURE.md` or `PRODUCT_SPEC.md`, with no code yet. |
| **Proposed** | First specified here. It needs a ruling (Decision #335) before it lands in the env contract or the schema. |

| § | Section | File |
| :-- | :-- | :-- |
| 1, 11, 12 | Executive summary · Rollout sequence and go-live checklist · Open decisions (Decision #335) | this file |
| 2, 3 | Topology, trust zones and the network edge · Cross-cutting contracts | [topology-and-contracts](external-providers/topology-and-contracts.md) |
| 4 | Stripe | [stripe](external-providers/stripe.md) |
| 5, 6 | Voyage AI · the safety node | [ai-and-safety](external-providers/ai-and-safety.md) |
| 7 | Calendar, conferencing and storage connectors | [connectors](external-providers/connectors.md) |
| 8 | Outbound messaging | [outbound-messaging](external-providers/outbound-messaging.md) |
| 9, 10 | Security, storage and edge compute · the variable register | [storage-and-edge](external-providers/storage-and-edge.md) |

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

| # | Provider | Category | Phase | Status | Gate / switch | Fat seam (under `packages/backend/`) |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| 1 | Stripe Payments + Connect Express (Accounts v2) | Financial rails | MVP | **Shipped** in test mode; live mode never exercised | `FINANCE_BACKEND_LIVE` | `core/stripe.ts` · `services/finance/{PaymentBackendService,stripe-rails,stripe-webhook}.ts` |
| 2 | Stripe Identity (Level 2 KYC) | Identity | MVP | **Shipped** (test) | same + `security.platform_params.identity_sessions_per_day` | `PaymentBackendService.createIdentitySession` |
| 3 | Stripe Connect onboarding as KYB (Level 3) | Identity | MVP | **Shipped** (test) | same | `PaymentBackendService.startKybOnboarding` |
| 4 | Voyage AI `voyage-4` (`api.voyageai.com` only, T5) | AI / embeddings | MVP (off by default) | **Wired · gated off** | `EMBEDDINGS_ENABLED` (+ `pj.dev.embeddings` in development) | `services/search/{EmbeddingBackendService,voyage-client,embedding-sync}.ts` |
| 5 | Microsoft Presidio Analyzer + Anonymizer | Content safety | MVP (Tier 3) | **Built · gated off** (T&S SN6, #653): Tier 3 drains after commit, once `MODERATION_BACKEND_LIVE` is on | `MODERATION_BACKEND_LIVE` (SN3) · `MODERATION_CRON_SECRET` (SN6) | `services/moderation/ModerationBackendService.ts`, `packages/types/comms/pii-recognizers.ts` |
| 6 | NudeNet + Presidio Image Redactor | Content safety | MVP (public media) | **Built · gated off** (T&S SN3, #645): every public picture | `MODERATION_BACKEND_LIVE` (+ `pj.dev.moderation` in development) | `services/media/publication-gate.ts` (+ `files/public-copy.ts`) |
| 7 | ClamAV | Upload hygiene | MVP | **Built · gated off** (T&S SN1, #621): every promote scanned | `MALWARE_SCAN_LIVE` (+ `pj.dev.malware` in development) | `services/files/malware-scan.ts` (+ `av-rescan.ts`), `core/safety-node.ts` |
| 8 | VirusTotal | Upload hygiene | Growth, optional | **Stub**: an unused key in a defective Edge Function | none | none (see §6.4) |
| 9 | Google Web Risk (§6.5; replaced Safe Browsing v4, T5) | Link safety | MVP | **Wired · gated off**; unchecked is `unscannable` (#624) | `FILES_BACKEND_LIVE` | `services/files/link-reputation.ts` |
| 10 | Google Calendar + Meet | Connector | MVP | **Wired · gated off**: consent and refresh; no room or sync | `INTEGRATIONS_BACKEND_LIVE` + `integrations.providers.is_enabled` | `services/integrations/IntegrationsBackendService.ts` |
| 11 | Google Drive | Connector | Growth | **Wired · gated off**: consent, listing and the tree (#394) | same | `services/integrations/adapters/GoogleDriveAdapter.ts` |
| 12 | Microsoft Graph (Outlook, Teams, OneDrive / SharePoint) | Connector | MVP / Growth | **Wired · gated off**: consent and refresh; no room or sync | same | `IntegrationsBackendService.ts` · `adapters/OneDriveAdapter.ts` |
| 13 | Zoom (OAuth + presence webhooks) | Conferencing | MVP | Presence webhook **Shipped**; OAuth **Wired · gated off** | `ZOOM_WEBHOOK_SECRET` present | `services/sessions/presence/zoom.ts` |
| 14 | Web Push (VAPID) | Outbound | MVP | **Built (COMMS NT4), no keys yet** | the three VAPID keys well formed + `security.feature_flags['comms.dispatch_webhook']` | `services/comms/transport-webpush.ts` (the dispatcher's push transport) · `PushDeviceBackendService.ts` · `static/sw.js` |
| 15 | Apple Push Notification service | Outbound | Growth (native app) | **Planned (SSOT)** | same | same |
| 16 | Firebase Cloud Messaging (HTTP v1) | Outbound | Growth (native app) | **Planned (SSOT)** | same | same |
| 17 | Transactional email | Outbound | **MVP blocker** | GoTrue → Mailpit locally; the app's transport is built (Resend, Decision #391) and has no key in any environment yet | none | `services/mail/transport.ts` `configuredTransport()` |
| 18 | Twilio SMS | Outbound / Level 1 KYC | Growth | Config scaffold only (`[auth.sms.twilio]`) | GoTrue config | none |
| 19 | Cloudflare Turnstile | Bot mitigation | MVP | **Built** (#447): GoTrue CAPTCHA + `/join` verified | none | `core/turnstile.ts` · `CaptchaField` · `@projective/ui` `Captcha` |
| 20 | Supabase Storage (12 buckets) | Storage | MVP | **Shipped** | `FILES_BACKEND_LIVE` for the hub | `core/storage-*.ts` · `services/files/*` · `services/media/*` |
| 21 | Supabase Vault | Secrets | MVP | **Shipped**; secrets provisioned nowhere yet (#203 (b)) | none | `ops.fn_dispatch_http_job` |
| 22 | The `ENCRYPTION_KEY` token vault | Key management | Growth | **Built**: the envelope (§9.4, ruling C4 (c)) | `INTEGRATIONS_BACKEND_LIVE` | `services/integrations/token-vault.ts` |
| 23 | AWS STS (S3 platform principal) | Connector infra | Growth | **Wired · gated off** | `INTEGRATIONS_BACKEND_LIVE` | `adapters/{aws,sigv4,S3Adapter}.ts` |
| 24 | Supabase Edge Functions | Compute | MVP | `scan-file` is a legacy mock (**defect**, §9.5) | per function | `supabase/functions/` |
| 25 | An edge: Cloudflare CDN + Workers, or equivalent | Edge | Marketplace launch | **Proposed** (Decision #393): the storage edge host and the sandbox origin | **Proposed** `ASSET_SANDBOX_ORIGIN` | Stateless; the app is its origin (`architecture/asset-delivery.md` §7) |
| 26 | Protection worker (self-hosted, Zone D) | Asset protection | Marketplace launch | **Proposed** (Decision #393): rendering, signatures, extraction | **Proposed** `PROTECTION_BACKEND_LIVE` | `services/protection/` (`architecture/anti-piracy.md` §6.1) |
| 27 | Reverse image search: Google Cloud Vision Web Detection; TinEye and others to assess | Asset protection | Growth | **Proposed** (Decision #393): public previews only, never private content | same | `services/protection/` (`architecture/anti-piracy.md` §7.4) |
| 28 | Sightengine (`api.sightengine.com`; ruling T2 (b), (c)) | Content safety | MVP (public media and text) | **Built · gated off** (T&S SN4, #651): violence and hate symbols on every public picture the node passed, hate, abuse and threats in public copy; Glass Front material only. Off until a human signs its data-processing terms | `HOSTED_MODERATION_LIVE` + `SIGHTENGINE_API_USER` / `SIGHTENGINE_API_SECRET` (+ `pj.dev.moderation` in development) | `services/moderation/sightengine.ts` · `public-text-screen.ts` · `media/publication-gate.ts` |
| 29 | A known-image hash list (PhotoDNA Cloud Service or an equivalent; counsel's choice, ruling T5 ⚖️) | Content safety | Before public launch, pending counsel | **Built · gated off** (T&S H1, #731): every picture an upload admits, in both zones, meets the matcher before it leaves quarantine; only the `none` matcher is wired, and a match holds the file for preservation (`files.item_holds`) | `HASH_MATCH_LIVE` (off until counsel rules) | `services/files/known-image-match.ts` · `services/files/admission.ts` |
| 30 | DigitalOcean Managed Caching (Valkey; LON1, VPC; #757) | Shared cache tier | Second app instance | **Built · unset** (RT2): the shared tier's adapter | `SHARED_STORE_URL` (a `rediss://` URL) | `core/shared-store-valkey.ts` (picked in `core/kv.ts`) |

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

| Provider | Cost driver | Control that already exists or is proposed |
| :-- | :-- | :-- |
| Stripe Identity | One billed check per started session | `identity_sessions_per_day` (5) in `security.platform_params`, enforced by `finance.begin_identity_verification` |
| Stripe Connect | Active connected accounts and payout volume | Accounts are created only at onboarding; withdrawals have a `min_withdrawal_minor` floor (Decision #202) |
| Voyage | Tokens per query and per document | A two-level query cache (LRU + the shared tier), a token bucket, a circuit breaker, and skip-on-unchanged-hash re-embeds (§5) |
| Safety node | One VM, flat cost | CPU only. The proactive screen is spent only on the public zone (Decision #148) |
| Web Risk | Lookups per month, beyond a free tier | A per-URL verdict cache (safe 1 h, flagged 24 h); lookups happen only for posted links, never on page loads |
| Email | Messages per month | The digest cadence and the collapse rules in `comms.notification_types` |
| Turnstile | Free tier | n/a |
| Push (VAPID / APNs / FCM) | Free at the gateway | Revoke dead devices: at once on 404/410, and after a day of failures (`fn_reap_dead_devices`, #567) |

---

## 11. Rollout sequence and go-live checklist

Each step lands as its own change, with its code, migration, Zod schema, docs and Dev Context
Switcher control together.

| Phase | Step | Depends on | Proven by |
| :-- | :-- | :-- | :-- |
| **MVP-0: blockers** | 1. Disable and delete `scan-file` (flag (d)) | A go-ahead | `config.toml` diff; `supabase functions list` on every project |
| | 2. Email: domain + DNS + GoTrue SMTP + the app transport (§8.5) | Flag (f) ruling | A confirmation from `/join` arrives with DKIM pass; `/settings` secondary email verifies |
| | 3. Turnstile keys per environment (§9.1; the code is built, #447) | Keys | A bot sign-up via `/auth/v1/signup` without a token is refused; the dummy "fail" key refuses in the UI |
| | 4. Stripe live configuration (§4.3) + the Vault cron secrets (§9.3) | Stripe account review | SSOT §1.3 manual checklist in the sandbox; one live end-to-end, refunded |
| | 5. Web Risk in `link-reputation.ts` (§6.5): built (ruling T5) | A GCP project, a restricted key | `link-scan.test.ts` against a stubbed Web Risk; the Safe Browsing test host still `blocked` offline |
| | 6. Safety node: ClamAV + the publication gate (§6.1, §6.3, §6.4) | Flag (g) sizing, a VM | EICAR → `quarantined`; a flagged fixture image → 422; node down → 503 (built: SN1, SN3; a hosted node pending) |
| **MVP-1: trust** | 7. Presidio Tier 3: queue, worker, review sink (§6.2; built: SN6, #653; a hosted node pending) | Flag (g) schema ruling | A seeded obfuscated message produces one automated review row; latency on send unchanged |
| | 8. Web Push on the built dispatcher (§8.1, §8.2; the bearer and the sweep are built, NT2) | VAPID keys | An unauthenticated POST to `/api/comms/dispatch` → 404; a 410 revokes the device |
| | 9. Voyage on (§5) | DPA + written no-training terms (T5) | `x-discovery-ranking: semantic`; breaker test; backfill idempotent |
| **Growth** | 10. The `ENCRYPTION_KEY` envelope + the schema fix (§9.4): built | Decision #343, ruling C4 (c) | `token-vault.test.ts`; `integrations_runtime.sql`; the boot refuses a missing or short key |
| | 11. Connectors: Google, then Microsoft, then Zoom OAuth (§7) | Step 10, flag (a), flag (i) | Consent → callback → `v_my_connections` active; refresh job; channel renewal; erasure revokes |
| | 12. APNs / FCM with the native apps (§8.3, §8.4) | Native apps | Device registration → delivery → revocation on `Unregistered` / `UNREGISTERED` |
| | 13. SMS / Level 1 phone verification (§8.6) | Twilio account | GoTrue phone OTP; geo-permissions limited |

**The go-live gate:** every MVP-0 row is proven, every `*_BACKEND_LIVE` gate in production is set
deliberately (none is left at its default by accident), and the §3.4 register is reflected in the
privacy notice.

---

## 12. Open decisions (Decision #335)

These are logged in [`decisions-122-126.md`](../reference/decisions/decisions-122-126.md) as
**#335**. Each needs a human. This document recommends; it does not choose.

| Flag | Contradiction or gap | Recommendation |
| :-- | :-- | :-- |
| (a) | Calendar strategy: the seed + SSOT §3.2 say Nylas; this brief says direct Google / Graph / Zoom | **Ruled: direct** (Decision #383, ruling R1; §7.2) |
| (b) | `connection_secrets` cannot store an envelope: no wrapped-DEK column, one nonce for two ciphertexts, no S3 key-pair column | **Built:** the columns + CHECK in §9.4. **Ruled** against a dev-only `ENCRYPTION_KEY`: it is the vault's key everywhere (Decision #343, ruling C4 (c)) |
| (c) | Decision #128 names the Safe Browsing Lookup API v4, which Google licenses for non-commercial use | Move `link-reputation.ts` to Web Risk `uris:search`; keep the env name (§6.5) |
| (d) | `scan-file` is public (`verify_jwt = false`), service-role, writes non-existent statuses and a column, and bypasses the in-process pipeline | Disable and delete it now; ClamAV goes into `completeUpload` (§6.4, §9.5) |
| (e) | The comms dispatch trigger calls its Edge Function with no authentication | **Built** (NT2, Decision #344 (a)): a Vault-held `COMMS_DISPATCH_SECRET` bearer, read like `ops.fn_dispatch_http_job`, on a Fresh route (§8.1) |
| (f) | No email provider is chosen; `config.toml` sketches SendGrid while the documented `comms` gateway vocabulary names Resend | Resend for the MVP; SES as the cost path behind the same transport (§8.5) |
| (g) | Safety-node sizing (SSOT: one 2 GB box for Presidio) and the automated-finding sink (`ops.reports.reporter_user_id` is a person) | One 4 vCPU / 8 GB node (or two nodes); a `source` column with a nullable reporter for `automated` rows, or a separate findings table (§6.1, §6.2) |
| (h) | Turnstile on `/contact` vs PUBLIC_ROUTES P3 "No CAPTCHA dependency"; `security.turnstile_verifications.ip` has no retention | Keep `/contact` CAPTCHA-free; protect GoTrue, the newsletter and community writes. **The retention half is moot:** the table is dropped (Decision #336, ruling Q0.2 (b); #614), so no IP is kept (§9.1) |
| (i) | Seeded scopes: Google `drive.readonly` is restricted (an annual CASA assessment); Zoom `meeting:write` may be a classic scope; the Outlook row lacks `offline_access` / `User.Read` | **Done** for Zoom and Outlook (Decision #383, rulings applied in SCH-WP4a). **Open** for Drive: `drive.file` + Picker (§7.3) |
| (j) | PRODUCT_SPEC §AML says users are sanctions-screened "during Level 2 and Level 3"; Stripe Identity does not screen | Record that the screen is Stripe Connect's, reached through the payout-ready gate's account half; a dedicated screening vendor only on enterprise demand (§4.4) |
| (k) | SYSTEM_ARCHITECTURE §Runtime says keys "are stored in Supabase Vault and accessed via environment variables in Edge Functions", conflating Vault with Edge secrets; the app reads Stripe from its own env | Reword that sentence to the §3.1 table |

---

_Change log: 2026-10-29. Created from the external-providers brief: a register of 24 providers, the
safety-node reference configuration, the connector handshake, the dispatch pipeline, the KMS
envelope, the env register, and Decision #335 flags (a)–(k)._
