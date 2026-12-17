# Topology and cross-cutting contracts

Trust zones, the network edge, and the rules every provider call keeps.

Part of [`external-providers.md`](../external-providers.md). Section numbers never change, so cite `external-providers.md §<n>`. The status marks (Shipped, Wired, Stub, Planned, Proposed) are defined there.

## 2. Topology, trust zones and the network edge

```text
                     ┌─────────────────────────── Zone A: public internet ───────────────────────────┐
Browser / PWA ──────►│ Web app (Node)    thin routes → fat services (@server/services/*)              │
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

| Zone | What runs there | Holds credentials for | Never holds |
| :-- | :-- | :-- | :-- |
| A: browser | Islands, Stripe.js, the Turnstile widget, the service worker | Publishable or site keys only, each delivered by a server response | Any secret or env value (islands never read env) |
| B: app (Node.js) | Thin routes, fat services, the media decoder pool | The Stripe secret, Voyage, Web Risk, OAuth clients, cron bearers, the VAPID private key, STS, the vault key | Plaintext DEKs beyond one request |
| C: Supabase | Postgres, GoTrue, Storage, Edge Functions, Vault | Vault cron and dispatch secrets, GoTrue SMTP/captcha (no Edge secrets: the dispatcher reads the app env, #344 (a)) | OAuth tokens in clear (envelope only) |
| D: safety node | Presidio, NudeNet/OCR, ClamAV, a gateway | One inbound bearer or mTLS identity | Any payload after scoring (no volumes) |
| E: SaaS | Third parties | n/a | Private-zone content (§3.5) |

### 2.1 Inbound endpoints

Every inbound endpoint follows the webhook standard in §3.3. A new route lands in
[`ROUTING.md`](../ROUTING.md) in the same change as its handler.

| Endpoint | Caller | Verification | Secret | Idempotency | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| `POST /api/finance/webhooks/stripe` | Stripe, from the account and Connect destinations | `Stripe-Signature` (HMAC-SHA256 over the raw body, 300 s tolerance, Web Crypto), checked against either secret | `STRIPE_WEBHOOK_SECRET` · `STRIPE_CONNECT_WEBHOOK_SECRET` | `finance.idempotency_keys` `stripe:<evt>`, claimed with the effects | **Shipped** |
| `POST /api/finance/webhooks/stripe-v2` | Stripe thin events (Accounts v2) | same | `STRIPE_THIN_WEBHOOK_SECRET` | Re-reads the account; `sync_payout_account` is idempotent | **Shipped** |
| `POST /api/integrations/webhooks/zoom` | Zoom Event Subscription | `x-zm-signature` `v0` HMAC, 300 s; the URL-validation challenge is answered only after verification | `ZOOM_WEBHOOK_SECRET` | `integrations.webhook_deliveries (provider_slug, external_delivery_id)` | **Shipped**; `/api/sessions/webhooks/zoom` re-exports it until the app is re-pointed |
| `GET /api/integrations/callback` | OAuth providers, via a browser redirect | `integrations.consent_states.state` (≥ 22 chars, single use, ~10 min) + PKCE verifier | per-provider client secret | `consent_states.consumed_at` | **Shipped**; no provider enabled |
| `POST /api/integrations/webhooks/[provider]` | Google channels, Graph subscriptions | `X-Goog-Channel-Token` / Graph `clientState` against `webhook_subscriptions.verification_token` | per channel | `integrations.webhook_deliveries (provider_slug, external_delivery_id)` | **Shipped**; pushes are acknowledged until calendar sync lands |
| `POST /api/comms/webhooks/resend` (Twilio's is NT5) | The email provider (Svix) | Svix `svix-signature`: an HMAC-SHA256 over `${svix-id}.${svix-timestamp}.${body}`, 300 s, constant time, before parsing | `RESEND_WEBHOOK_SECRET` | `comms.delivery_events (provider, provider_event_id)`, claimed with the effect (`fn_record_delivery_event`) | **Shipped** (COMMS NT3) |
| `POST /api/comms/dispatch` | pg_net, from the `comms.notifications` trigger (`fn_dispatch_notification`) | A Vault-held bearer of ≥ 32 chars, compared in constant time; anything else gets 404 (#339 N3 (c)) | `COMMS_DISPATCH_SECRET` | `comms.fn_claim_deliveries` (`SKIP LOCKED`) and forward-only results | **Shipped** (NT2, #344 (a)); no transport yet |
| `POST {SUPABASE_URL}/functions/v1/scan-file` | Anyone (`verify_jwt = false`) | **None** | none | none | **Defect** (§9.5) |
| `POST /api/{finance,user,scheduling,contact,integrations,comms}/cron/*` | pg_net (`ops.fn_dispatch_http_job`) | A bearer of ≥ 32 chars; anything else gets 404 | `*_CRON_SECRET` · `COMMS_DISPATCH_SECRET` | Per job (`SYSTEM_ARCHITECTURE.md` §Scheduled jobs) | **Shipped** |

### 2.2 Outbound egress

These are the hosts each runtime must reach. The table feeds the production firewall. The server's
own `--allow-net` grant cannot be a list (`SYSTEM_ARCHITECTURE.md` §Runtime & API Security).

| Runtime | Hosts |
| :-- | :-- |
| App (Zone B) | `api.stripe.com` · `api.voyageai.com` · `webrisk.googleapis.com` · `challenges.cloudflare.com` · `oauth2.googleapis.com` · `www.googleapis.com` · `login.microsoftonline.com` · `graph.microsoft.com` · `zoom.us` · `api.zoom.us` · `api.resend.com` · the Web Push services (NT4's allowlist, `isPushEndpoint`: `fcm.googleapis.com`, `android.googleapis.com`, `push.services.mozilla.com`, `notify.windows.com`, `push.apple.com` and their subdomains, https only) · `api.dropboxapi.com` · `content.dropboxapi.com` · `sts.{region}.amazonaws.com` · `kms.{region}.amazonaws.com` · the email API host · `api.sightengine.com` (T&S SN4: Glass Front pictures and public copy only) · the safety node's private address · the Supabase origin |
| App, exception | **Arbitrary hosts.** The link scanner (`link-fetch.ts`) and custom S3-compatible endpoints connect to a host a person chose, through a pinned, guarded socket. The app's egress therefore cannot be a closed list while those paths are live. The guards (§6.5) are the control, not the permission flag. |
| Edge Functions | `api.push.apple.com` · `fcm.googleapis.com` · `oauth2.googleapis.com` (APNs and FCM, Growth, if they ever run here). Web Push no longer needs this row: the dispatcher is an app route (#344 (a)), and its push transport (NT4) dials only the push services in the app row's allowlist, so a crafted subscription cannot make the server POST to an arbitrary host. |
| Safety node | `database.clamav.net` (freshclam) only. Everything else is denied. Models are baked into the images at build time. |
| Monitor (**Proposed**, Decision #393) | **Arbitrary hosts**, through guarded sockets, plus the search providers. It cannot live on the safety node, whose egress is closed, so it runs apart and holds no seeds, originals or storage credentials (`architecture/anti-piracy.md` §7.4). |

---

## 3. Cross-cutting contracts

### 3.1 Where each secret lives

| Store | Holds | Read by | Provisioned by | Rotation |
| :-- | :-- | :-- | :-- | :-- |
| App env (`.env.local` locally; the host's secret manager when deployed) | Stripe, Voyage, link safety, OAuth clients, cron bearers, the S3 principal, the vault key, Turnstile (#447), email (NT3), the VAPID keys (NT4), the shared tier's Valkey URL (#757), (**Proposed**) the safety-node bearer | `packages/backend/core/env.ts` → fat services | Operator, per environment | Redeploy |
| Supabase Vault (`vault.secrets`) | `CRON_APP_URL`, `*_CRON_SECRET`, `COMMS_DISPATCH_SECRET` (#344 (a)) | pg_net dispatchers inside Postgres | `SELECT vault.create_secret('<value>', '<NAME>')` per environment | `vault.update_secret(id, '<value>')` |
| Edge Function secrets | None planned: the dispatcher and its transports read the app env (#344 (a)); `scan-file` is a defect (§9.5) | Edge Functions (`Deno.env.get`) | `supabase secrets set` | Set again with `supabase secrets set` |
| Enveloped rows (`integrations.connection_secrets`) | Per-user OAuth access and refresh tokens; S3-compatible key pairs | `token-vault.ts`, service role only | The consent callback | Two-key ring, then a re-seal (§9.4) |
| GoTrue configuration | The Google **sign-in** client, SMTP credentials, the captcha secret, Twilio | GoTrue | `supabase/config.toml` `env(...)` locally; the dashboard when hosted | Dashboard / CLI |
| Browser-visible, served by a route | The Stripe publishable key, the Turnstile site key, the VAPID public key | Islands, through `/api/*` responses | App env | With their secret pair |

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

| Provider | When it is unavailable | Direction |
| :-- | :-- | :-- |
| Stripe | 503, "not connected here"; no money moves | Fail closed |
| Voyage | Heuristic ranking for that request, plus one `[embeddings]` log line | Fail open (harmless) |
| Link reputation | `unavailable`; the guards still run; the link is `unscannable`, not `safe`, behind `/exit` (#624) | Fail safe |
| Publication gate | 503, retryable; nothing is published unscreened (Decision #148) | Fail closed |
| Hosted classifier (Sightengine) | **Built** (SN4): 503, retryable; no public picture published and no public copy saved unscreened. Production with `HOSTED_MODERATION_LIVE` off refuses the same way | Fail closed |
| Malware scan | **Built** (SN1): 503 and the row returns to `pending_upload` so the client can retry; production with the gate off refuses the same way (#621 (A)) | Fail closed |
| Presidio Tier 3 | The queue backs up; Tier 2 still masks | Fail open (the floor holds) |
| Turnstile | **Built** for `/join` (#447): production refuses (503); development with no secret skips and logs | Fail closed (prod) |
| Email | `logged` in development; `unavailable` in production, and the UI says no mail went out | Surfaced |
| Push | Deliveries stay pending: `fn_process_queue` runs (`00005060`), no push transport yet | Deferred |
| Connectors | 409 / 503 refusal in words; a manual link is the fallback | Fail closed |

### 3.3 The webhook standard

The Stripe and Zoom handlers set the house pattern. Every new inbound endpoint copies it:

1. **Read the raw body, under a cap.** The app applies it before the handler runs, on
   `Content-Length` and on the bytes counted (Decision #771): 1 MiB, or the route's own `bodyLimit`
   (Zoom and Resend: 256 KiB). A signature covers bytes, so never parse before verifying.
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

| Provider | Personal data it receives | Zone | Basis | Before go-live |
| :-- | :-- | :-- | :-- | :-- |
| Stripe (Payments, Connect, Identity) | Collected **by Stripe directly**: card, bank, legal name, date of birth, ID document, selfie. Projective stores opaque ids only. | Money | Contract; legal obligation (KYC/AML) | Stripe DPA; Identity data-retention settings; list Stripe in the privacy notice |
| Voyage AI (`api.voyageai.com` only, T5) | Public catalogue text, plus **search queries**, which can contain whatever a person types | Public | Legitimate interest | DPA. Confirm no-training and retention terms in writing, and keep `EMBEDDINGS_ENABLED=false` until then |
| Google Web Risk | Full URLs posted in messages and attachments | Private metadata | Legitimate interest (security) | Google Cloud DPA. Disclosed in Decision #128 |
| Cloudflare Turnstile | IP address and browser signals | Public | Legitimate interest | Cloudflare DPA. Projective also stores `ip` + `token_prefix` and must purge them (§9.1) |
| Email provider | Recipient address and name, a guest's with no account included; message content (links, notification text) | Account | Contract | DPA, EU region if offered, provider log retention configured |
| Push gateways (Apple, Google, Mozilla, Microsoft) | Device endpoint or token; payload (end-to-end encrypted for Web Push, readable by the gateway for APNs/FCM) | Account | Contract | The payload-minimisation rule (§3.5, rule 4) |
| Google / Microsoft / Zoom | The connection owner's account id and email; the meeting metadata Projective creates | Private | Contract (user-initiated) | The attendee rule (§3.5, rule 5); revoke on disconnect and on erasure |
| Twilio | Phone number, OTP | Account | Contract | DPA; SMS-pumping geo permissions |
| AWS STS | None | n/a | n/a | CloudTrail on |
| Safety node (self-hosted) | Message text, images and file bytes, **inside Projective's own infrastructure** | Private | Legitimate interest | Not a sub-processor. No volumes, no payload logging (§6.1) |
| DigitalOcean Managed Caching (Valkey; #757) | Session ids (the session guard's 30 s answers) and query vectors; search text only as a SHA-256; the rest is public data | Account | Legitimate interest | Only once `SHARED_STORE_URL` is set. Confirm the host's DPA covers it; LON1, the app's VPC, `rediss://` |
| Sightengine (T&S SN4; ruling T2 (b), (c)) | **Glass Front material only:** a picture bound for a public surface (the screened still and the frames the node sampled) and public copy (a headline, a bio, listing, product, article and service copy, a project's brief). Never a private file, a message or a submission (§3.5 rule 2) | Public | Legitimate interest (platform safety) | Data-processing terms signed, retention and no-training options set, before `HOSTED_MODERATION_LIVE` is turned on; listed in the privacy notice |
| A known-image hash list (T&S H1, if counsel names one) | **None yet:** every picture uploaded, private files included, or its hash, as the provider's contract says | Private | To be set by counsel (likely legal obligation) | Counsel names the provider, the reporting body and who may open held material; a signed agreement; the privacy notice names it; `HASH_MATCH_LIVE` stays false until then |
| VirusTotal (if ever enabled) | **SHA-256 hashes only** | Private metadata | Legitimate interest | A Premium licence. Never upload bytes (§6.4) |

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

| Cookie | Values | Drives |
| :-- | :-- | :-- |
| `pj.dev.moderation` | `auto` · `clean` · `flagged` · `unavailable` | **Built** (SN3, SN4): the publication gate's verdict without the safety node or Sightengine (§6.3), and the public-copy text screen's |
| `pj.dev.malware` | `auto` · `clean` · `infected` · `macros` · `encrypted` · `unavailable` | **Built** (SN1; `macros` and `encrypted` by #662): the upload scan's verdict without ClamAV (§6.4), for all three upload pipelines; `macros` and `encrypted` answer `clean` with that flag |
| `pj.dev.captcha` | `auto` · `pass` · `fail` · `interactive` | **Built** (#447): which of Cloudflare's test pairs the widget and `/join`'s verifier use (§9.1) |
