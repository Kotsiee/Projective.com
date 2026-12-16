# Database

Migrations, search, storage lifecycle, edge functions and the notification engine. The exact tables are in [`documentation/database/`](../../database/README.md).

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Database

The Projective database layer is built on PostgreSQL via Supabase, emphasizing Row-Level Security
(RLS), high-performance vector search, and a strict quarantine-based storage lifecycle.

### Migrations

Migration files follow a strictly categorized numbering system to ensure predictable deployment and
prevent schema conflicts. Each range represents a specific layer of the database architecture:

- **0000 - 0099: Core Structure** (Enums, Schemas, Tables).
- **0100 - 0199: Logic Layer** (Functions, Stored Procedures, RPCs).
- **0200 - 0299: Security Layer** (RLS Policies, User Permissions).
- **0300 - 0399: Analytics Layer** (Views, Materialized Views).
- **0400+: Data Layer** (Seed data, initial population, lookups).

Remeber to utilise indexes and other PostgresQl features.

While in MVP development these can be edited manually.

### Searching & Recommender System

To achieve low-latency, high-relevance search, we utilize a **Triggered Search Table** pattern
combined with `pgvector`.

#### Search Architecture

- **Performance:** We avoid searching across complex JOIN views. Instead, dedicated search tables
  are populated via DB triggers whenever source records change.
- **Vector Encoding:** `pgvector` columns hold Voyage AI `voyage-4` embeddings — 1024 dimensions,
  unit length, so the HNSW indexes use `vector_ip_ops` and inner product ranks as cosine (Decision
  #179). Every public discovery entity has one, in `search.profiles_index` · `projects_index` ·
  `services_index` · `catalogue_index` (products and articles). **Write path:** `npm run
  embeddings:backfill` and the post-commit re-embed → `search.fn_set_embedding` (service role only),
  skipping a text whose SHA-256 and model are unchanged. **Read path:** `search.fn_nearest` (a query
  vector) and `search.fn_nearest_to_entity` (an item's stored vector) answer ids and scores over public
  rows; `anon` and `authenticated` cannot select a vector column. **Gate:** `isEmbeddingsLive(req?)` —
  see §Discovery (Explore) services.
- **Context-Aware Ranking** (Decision #585, as built): a signed-in viewer's interaction history (their
  own `search.interest_events` over 90 days) becomes one context vector inside
  `search.fn_nearest_for_viewer`, which answers ids and scores only. It re-ranks their personal
  rails and, at the `context_affinity` weight, their Home sections and Recommended lists and a
  no-words browse; it never re-ranks a typed search, which keeps the query blend (Decision #339,
  ruling N4). Work context (the delivery record search dates a seller by) and professional context
  (Standing, reviews) stay in the quality score (`services/explore/ranking.ts`), which the context only re-ranks. See §Discovery
  (Explore) services.

### Storage Lifecycle

All file uploads follow a "Quarantine-First" protocol to protect the platform from malware and
viruses.

1. **Ingestion:** Files are initially uploaded to a `quarantine` bucket via a signed upload URL,
   under the uploader's own id prefix. It is the only bucket a client writes: no `authenticated`
   storage policy grants a write on any other, so the service role writes every other object
   (Decision #340, Q0.2 (a)).
2. **Validation:** The fat media service (service role) claims the row, sniffs the magic bytes and
   fully decodes the file (see §Backend Services → The Public Profile). Between the sniff and the
   promote, every pipeline that leaves quarantine (`live-uploads.ts` `completeUpload`, the media
   picker's `media/library.ts` and `/contact`'s `live-attachments.ts`) sends the bytes it already
   holds to **ClamAV on the self-hosted safety node** (`Projective-Safety`, not a third-party
   provider; `services/files/malware-scan.ts`, EPI §6.4; T&S SN1, #340 (h), #335 (d)). `infected`
   refuses the file as hostile; a macro-bearing Office file is admitted with the `macros` flag
   (AV-5); the engine, signature database, verdict, signature and flags are kept on the row as
   `metadata.av` (AV-2), which only the server writes. The scan fails closed: with
   `MALWARE_SCAN_LIVE` on, a node that does not answer leaves the row `pending_upload` behind a 503
   for a retry; production with the gate off (or the node not configured) refuses every promote the
   same way, the object kept in quarantine, and development skips the scan with one log line
   (Decision #621 (A)). The daily `files-av-rescan` job rescans originals scanned within
   `av_rescan_days` under an older signature database, and `npm run files:av-backfill` scans those
   admitted before the scan existed (AV-3); a hit tells the file's owner, once, with the mandatory
   `file.quarantined` notice (`files.quarantine_rescanned_file`; PRD-D16, Decision #732). Both read
   the node's current database from `/healthz`'s `details.clamd`, from a `503` too while only a
   Presidio service is down (contract 0.5.0, PRD-D22). Signatures older than 48 h write one
   `files.malware_scan` warn row an hour (Decision #345).
   **One admission contract (T&S SN2, Decision #637; #339 (m)).** The three pipelines run one
   sequence, `services/files/admission.ts` `admitUpload`: sniff (the leading magic, then the
   container: PDF, ZIP, OOXML with its kind and any `vbaProject.bin`, OLE2) → the purpose's policy,
   each with its size cap (`library_any` for the `/files` hub: anything but a program;
   `library_media` for the media picker: processable stills and showcase videos; `contact`: pictures,
   PDFs and plain text; `intake` for a buyer question's file: pictures, PDFs, text, Office and ZIP,
   10 MB, MARKETPLACE SC13, Decision #639 (1b)) → the scan → the decode (media only, in a bounded queue: 8 waiting jobs, 30 s
   each, a header that cannot be read refused) → the known-image match (T&S H1, Decision #731: built, `HASH_MATCH_LIVE` off pending counsel; §Content moderation) → the
   server's own envelope. Each pipeline keeps only its claim and its promote. A file the node flags
   `macros`, or whose container carries a VBA project, is admitted with `metadata.macros`, may be
   shared privately or by link, and is never Public: the visibility route answers 422 and
   `files.fn_guard_macros_private` refuses the row for every writer. An upload that never finishes
   is swept hourly (`files-upload-sweep`: `pending_upload` past 24 h and `scanning` past 30 min
   become `error` and lose their quarantine objects), and a person may have 20 waiting at most.
   In the `/files` hub markup is admitted rather than refused (Decision #396): an SVG is sanitised
   on the server (`svg-sanitize.ts`), HTML, XML and JS are stored byte-exact and only ever served as
   inert text, and markup under a binary format's name is refused. See `database/files/Storage.md`.
3. **Promotion:** A file that passes is admitted to its destination (a person's private library in
   `personal`, with its WebP tiers) and the database record is updated; a public copy only ever
   reaches `avatars` / `showcase` as a pipeline-cut rendition. A file that fails is deleted from
   quarantine and its row marked `quarantined` (a hostile file) or `error`. A picture the
   known-image match holds is the one exception (T&S H1, Decision #731): its object stays in
   quarantine for preservation, its row is `quarantined`, and a server-only `files.item_holds` row
   keeps every sweep that deletes bytes away from it.
4. **Publication gate (planned, Decision #148):** before any object is written to a **public**
   bucket (`avatars`, `showcase`, `catalogue`, `public_assets`), the moderation classifier must
   return a clean verdict. The gate sits at publication, not in quarantine: a quarantined upload
   always lands in a **private** library first, and screening there would scan the private zone the
   Two-Zone model exempts. See §Backend Services → Content moderation.

**Planned: sale originals and buyer delivery (Decision #393).** A proposed design adds a private
`originals` bucket, entitlement-gated delivery, a sandboxed public plane and the retirement of public
buckets: [`architecture/asset-delivery.md`](../asset-delivery.md) and
[`architecture/anti-piracy.md`](../anti-piracy.md). Nothing is built, and the lifecycle above stands
until its rulings are made.

## Edge Functions & Webhooks

Edge Functions act as the serverless orchestration layer for the platform, handling event-driven
logic. The connector runtime is not one of them: consent, token refresh, channel renewal and provider
webhooks are app routes plus pg_cron `http` jobs (Decision #343, ruling C4 (a); §3.3 below).

### Core Functions

- **Virus Scanning:** Automated scanning of quarantined storage files.
- **Notifications:** Triggering push notifications, emails, or internal alerts based on database
  webhooks (e.g., a new project bid).
- **Background Tasks:** Handling heavy processing that exceeds the standard request-response timeout
  of an app route.

### Webhook Standards

- **Authenticity:** All incoming webhooks must verify signatures (e.g., from Stripe or Supabase)
  before processing. A provider that signs nothing proves a delivery with its channel's stored secret
  instead, and Graph's `validationToken` handshake is echoed unsigned (providers spec §3.3).
- **Idempotency:** Functions must be designed to handle duplicate events without corrupting data or
  double-sending notifications. A delivery is claimed in the same SQL call as its effect, so a replay
  is a 2xx no-op: `finance.fn_claim_stripe_event` for Stripe, `integrations.webhook_deliveries` for
  every connector, on the one route `POST /api/integrations/webhooks/[provider]`. A calendar push
  claims no row: all it does is mark its calendar due, so a replay repeats that and nothing else.

## The Notification Engine

Migrations `00000016` (tables), `00001310` (functions), `00001840` (triggers), `00002012`
(policies), `00003003` (views), `00004006` (indexes) and `00005010` (the catalog seed) (#339 (k)).
Zod SSOT `@projective/types/comms`; schema reference
[`database/comms/`](../../database/comms/Tables.md).

**Routing policy is data, not code.** `comms.notification_types` holds one row per event key (112
seeded) declaring its category, urgency, default channel fan-out, mute-ability, quiet-hours
override, dedupe window and audit flag. `comms.fn_resolve_channels` intersects that with the
recipient's global / per-category / per-type preferences, their quiet hours and their digest cadence.
Adding an event is a catalog row, not a code change in every emit site.

```
Event (RPC / trigger / cron)
  └─ comms.fn_notify ─┬─ INSERT comms.notifications ──► inbox summary poll     (in-app, #173)
                      │     └─ AFTER INSERT trigger ──pg_net──► POST /api/comms/dispatch (push · email · SMS;
                      │          Bearer COMMS_DISPATCH_SECRET from Vault;      flag off by default — #344 (a))
                      ├─ INSERT comms.notification_deliveries (per channel/device)
                      └─ security.audit_logs                                    (financial/security events)
pg_cron ─ fn_process_queue · fn_escalate_unread · fn_build_digests · sweeps   (registered in 00005060 — §Scheduled jobs)
        └ comms-dispatch-sweep (http, every minute) ──► POST /api/comms/cron/dispatch   (re-drives and retries)
        └ comms-digest-send (http, every 10 min) ──► POST /api/comms/cron/digests       (mails built digests)
```

**Boundaries that matter:**

- **The engine never raises.** `fn_notify` is invoked from inside escrow and stage RPCs; its body is
  wrapped so a notification problem can never roll back a money movement.
- **A row is always written; delivery is separate.** `comms.notifications.channels` records what the
  router decided — an empty array means "recorded, delivered nowhere". The in-app inbox reads the
  `comms.notification_feed` view, which filters on `in_app` membership.
- **Clients cannot write notifications.** There is no `INSERT` policy; rows come from the
  SECURITY DEFINER writer or the service role, so _"Payout sent"_ cannot be spoofed. The only client
  write is flipping read/seen/archived on your own row — a column-scoped `UPDATE` grant
  (`00002520` §2), since an own-row policy cannot stop a rewrite of the row's title or link. The app
  goes through the inbox RPCs via `NotificationInboxBackendService` (`/api/notifications/*`).
- **No browser holds a Realtime socket.** The header drawer and `/notifications` poll
  `/api/notifications/summary` (30 s, visible tabs only, one poller per page) and re-read the list
  head when it rises — Decision #173. comms is not in the Realtime publication (Decision #339,
  ruling N2; `00002600`, probe `comms_realtime_publication.sql`); live chat is an ETag long-poll
  (`GET /api/messaging/since`, §Caching Strategy "Messaging version keys and the chat long-poll");
  an SSE stream is **Planned**.
- **`mandatory` types bypass preferences and the snooze** — security, money-movement, legal and
  moderation events are not suppressible, and a `marketing_only` unsubscribe can never silence them.
  Quiet hours still hold back their push and SMS unless the type overrides them (#339, ruling N3
  (a)).
- **Webhook idempotency is a unique index.** `comms.delivery_events (provider, provider_event_id)`
  is the concrete implementation of the standard above: a replayed gateway callback can never
  double-apply. Its row is never deleted — only its `raw` body is compacted after 30 days.
- **Deferred work is durable and cancellable.** `comms.notification_queue` holds promises of future
  notifications (session T-60/T-15/T-5 reminders, abandoned-basket nudges, ghosting/auto-approve
  timers) keyed by a deterministic `dedupe_key`, so re-running a scheduler is a no-op and the event
  that invalidates a reminder cancels it by key. The abandoned-basket nudge is its daily
  `comms.fn_enqueue_basket_nudges` (CK5, Decision #492): Marketing, email, behind the
  `comms.basket_nudge` flag, which stays off until counsel confirms.
- **Marketing is opt-in at the root.** `comms.fn_category_channel_on` is the one rule the router,
  the unread escalation and the digests read: a category's own value, else the global toggle — but
  a Marketing channel with no explicit yes is off (Decision #492).

**Where people change it.** Settings → Notifications edits preferences through `GET`/`PUT
/api/user/notifications` (`NotificationCenterBackendService`, caller's JWT). Because the router reads
the category's value before the global one, a channel MASTER is saved together with a
`resetChannels` entry that sets that channel back to `null` on every category row — otherwise an
older per-category value would outrank the master. A reset Marketing value reads off, so a master
never opts anyone into Marketing; the grid draws every switch through `categoryChannelOn`, the TS
mirror of the SQL rule. Mandatory catalog types are shown as locked "always on" rows summarised
from the catalog (`RequiredAlerts`), never as switches. Settings → Messaging writes the same
`notification_prefs` row (receipts, typing, sound, away replies) through `POST /api/messaging/settings`;
quiet hours and the global pause are edited only under Notifications, so one column has one editor.

**Away replies are sent by the database (Decision #156).** `comms.tg_dm_auto_reply` (`AFTER INSERT ON
comms.dm_messages`) answers a human message in a one-to-one thread with the recipient's best matching
`comms.auto_responses` rule — keyword, named service, hiring invitation, any service inquiry, a status,
then a first-contact greeting — at most once per rule per thread per day, inside the rule's optional
window, marking the reply `auto_response_id` so it never answers itself or accepts a request. Statuses
are derived (`comms.fn_auto_reply_status`): away = notifications paused, busy = in a calendar event or
blackout, out of hours = outside published working hours, holiday = the rule's own dates. A failure is a
`WARNING`, never the loss of the person's message.

**The dispatcher is an app route, not an Edge Function (Decision #344 (a)).** This follows ruling C4
(a) of #343: app routes plus pg_cron `http` jobs carry integration work, so `supabase/functions/`
stays empty. `POST /api/comms/dispatch` is thin over `@server/services/comms/NotificationDispatchService`:

- **Two doors.** The trigger above posts `{notification_id}` to it through pg_net with
  `Bearer COMMS_DISPATCH_SECRET` (Vault, beside `CRON_APP_URL`, the origin every http job uses; #339
  ruling N3 (c)). The `comms-dispatch-sweep` job calls `POST /api/comms/cron/dispatch` every minute
  for what that post missed and for retries. Both check the bearer in constant time and answer 404
  otherwise.
- **The claim.** `comms.fn_claim_deliveries` hands each due delivery to one caller
  (`FOR UPDATE SKIP LOCKED`): pending, failed past a `2^attempts`-minute backoff (5 attempts), or
  queued past a 15-minute lease. It covers only rows from the last 24 hours, and only of the channels
  the transport registry (`dispatch-transports.ts`) can send. It resolves each destination
  (primary verified email, confirmed phone, live device), and marks rows with none `skipped` and
  suppressed ones `suppressed` (`fn_is_suppressed`, CAS N8).
- **The payload.** Each one carries the title, the absolute same-origin deep link and the
  notification id, never the body or payload (EPI §3.5 rule 4).
- **The result.** `comms.fn_record_delivery_result` records each outcome, forward only.
- **The switch.** The `comms.dispatch_webhook` flag gates both doors through the claim, and it is
  off in every seed. Channel liveness reads the flag, a well-formed bearer and the registry, so
  Settings promises a channel only once it sends.

**Email is built (COMMS NT3).** `email-transport.ts` sends through Resend while `RESEND_API_KEY` and
`MAIL_FROM` are well formed. Each message carries:
- the title and one sentence for its category;
- an "Open in Projective" link;
- the delivery id as Idempotency-Key;
- for Marketing, the RFC 8058 one-click pair to `POST /api/comms/unsubscribe`.

Resend's signed webhook (`POST /api/comms/webhooks/resend`, `DeliveryEventService`) feeds
`comms.fn_record_delivery_event`, which applies Decision #339 ruling N3 (b):
- **A hard bounce** suppresses the address for every category and tells its owner once
  (`account.email_undeliverable`; Settings → Account offers **Confirm again**, which lifts it).
- **A complaint** suppresses Marketing only.

**Calendar guest mail** (Decision #391) leaves through the same transport and honours the same list
(PROJECTS NO4, #391 (o) closed):
- `scheduling.claim_guest_mail` mails no address `fn_is_suppressed` refuses for `schedule`; that
  message stops, and its host sees "Email not delivered". `guest_request_code` mints no code for one.
- Each send keeps Resend's id (`deliverMailWithReceipt` → `scheduling.guest_mail.provider_ref`). The
  webhook matches it, so a guest's hard bounce suppresses the address and tells the host, though no
  delivery row exists.

**Push is built (COMMS NT4).** `transport-webpush.ts` sends to a browser's push service while the
three VAPID keys are well formed (§Environment Variable Contract):
- an ES256 VAPID JWT for the endpoint's origin, 12 hours long;
- the payload `{ title, url, id, tag }`, never the body, encrypted with RFC 8291 `aes128gcm`;
- `TTL` one day, `Urgency` from the notification's urgency, and `Topic` from its `group_key` (the
  claim hands both over), so a newer push of a group replaces an undelivered older one;
- an endpoint allowlist of the known push services, checked at registration and again at send,
  so a crafted subscription cannot make the server POST elsewhere.

A 404 or 410 records `gone`, which revokes the device; 429 and 5xx fail for the sweep's back-off.
Device health (PROJECTS NO3, Decision #567): every other failure counts against the device
(`failure_count`, with `failing_since` marking when the run began), a success resets both and
refreshes `last_seen_at`, and the daily `fn_reap_dead_devices` revokes a device only after 5
consecutive failures whose first is at least 24 hours old (`gateway_failures`), or after 180 days
with nothing delivered (`stale`). One push-service outage's retries never drop a working browser.
A browser Projective turned off reads `stopped` from the status read, and Settings offers Turn on
again.
A person turns alerts on per browser in Settings → Notifications → This device
(`PushDeviceBackendService` through `POST`/`DELETE /api/notifications/devices`, the caller's JWT on
`comms.register_device`/`revoke_device`). Permission is asked only on that press. A browser
belongs to whoever turned alerts on in it last: registering releases another account's row for
the same endpoint, "on" needs the caller's own live row (`/api/notifications/devices/status`),
and signing out revokes and unsubscribes this browser first. `static/sw.js`
shows the notification and opens only a same-origin path on a click. The web app manifest lets
iOS deliver to a Home-Screen app.

**Still to build:** SMS (NT5, Twilio), a transport in the same registry with its provider
credentials; and reading a push service's `Retry-After` (the sweep's back-off governs).
