# Outbound messaging

Email, push and the delivery webhooks.

Part of [`external-providers.md`](../external-providers.md). Section numbers never change, so cite `external-providers.md §<n>`. The status marks (Shipped, Wired, Stub, Planned, Proposed) are defined there.

## 8. Outbound messaging

**Authority:** `SYSTEM_ARCHITECTURE.md` §The Notification Engine; Decision #57 (f);
`PRODUCT_SPEC.md` §Notifications; [`database/comms/`](../../database/comms/Tables.md).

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
   moves `pending → queued → sent` within a minute (build-prompts/comms.md CD2's `smoke:delivery`).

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

| Answer | Action |
| :-- | :-- |
| 201 | Delivered |
| 404 / 410 | Set `revoked_at` and `revoked_reason = 'gone'`; never retry |
| 413 | A payload-construction bug; log it |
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

| Answer | Action |
| :-- | :-- |
| 410 `Unregistered` · 400 `BadDeviceToken` | Revoke the device |
| 403 (credentials) | Raise an ops alarm |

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

| Answer | Action |
| :-- | :-- |
| 404 `UNREGISTERED` · 400 invalid token | Revoke the device |
| 429 / 503 | Exponential backoff |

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

| Criterion | Resend | Postmark | Amazon SES |
| :-- | :-- | :-- | :-- |
| Transactional deliverability | Good | Excellent (its whole business) | Good once warmed; you own the reputation |
| Transactional vs marketing separation | Separate domains / API keys | Native **message streams** | Configuration sets |
| SMTP for GoTrue | Yes | Yes | Yes |
| Signed webhooks | Svix (`svix-*` headers) | Basic auth / IP allow-list | SNS (signed messages) |
| Already in Projective's vocabulary | **Yes**: the `NotificationDelivery.provider` JSDoc names `resend` (the column is free text) | No | No |
| Operational burden | Low | Low | Higher: leave the sandbox, SNS plumbing, suppression list |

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
     Marketing only (build-prompts/comms.md CD2's `--send` cases).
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

| Environment | GoTrue mail | App mail |
| :-- | :-- | :-- |
| Local | **Mailpit** at `http://127.0.0.1:54324`. If a `kong reload` drops the template server, run `docker restart supabase_kong_<project_id>` | `delivery: "logged"`: the verify link prints as `[dev mail] …` in the server console |
| Staging | The provider, on a staging subdomain | The provider |
| Production, no provider | GoTrue's built-in sender: rate-limited, **not acceptable** | `delivery: "unavailable"`; the address is saved unverified. **A go-live blocker** |

### 8.6 SMS: Twilio (Growth; Level 1 phone verification)

- **Phone OTP through GoTrue.** `[auth.sms.twilio]` (`account_sid`, `message_service_sid`,
  `auth_token = "env(SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN)"`) is already scaffolded. Level 1 phone
  verification (`PRODUCT_SPEC.md` §Identity) uses it.
- **The notification SMS channel** goes through the dispatcher (`POST /api/comms/dispatch`, NT5) → the Messaging Service. Status
  callbacks are verified with `X-Twilio-Signature` and written to `comms.delivery_events`.
- **Fraud.** Restrict SMS geo-permissions to launch markets, and consider Twilio Verify's
  SMS-pumping protection for OTP.
