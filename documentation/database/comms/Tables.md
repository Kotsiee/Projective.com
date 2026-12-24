# comms Schema: Tables

The `comms` schema handles all real-time and asynchronous communication within the platform. It is
split between project-specific collaboration (Channels) and personal messaging (DMs), supported by a
robust notification delivery system.

## 🔔 The Notification Engine

Migrations `20260724090000`–`20260724094000`. Zod SSOT:
[`@projective/types/comms`](../../../packages/types/comms/mod.ts). Policies:
[Policies.md](Policies.md) · Functions: [Functions.md](Functions.md).

**The routing contract, in one place:**

1. A notification **row is always written** (unless the recipient is NULL). It is the ledger.
2. `comms.notifications.channels` records what the router decided to deliver over. An **empty array
   means "recorded, delivered nowhere"** — the user muted it.
3. The in-app inbox shows a row only when `in_app` is among its channels (the
   `comms.notification_feed` view filters on exactly that). No comms table is in the Realtime
   publication (`00002600`, Decision #339 ruling N2): the inbox polls its summary (Decision #173),
   and an open chat long-polls `GET /api/messaging/since`.
4. `mandatory` catalog types **ignore every user preference and the global snooze** — security,
   money-movement, legal and moderation events are not suppressible.
5. `critical` urgency pierces a global snooze. Quiet hours hold back push and SMS for **every**
   type, mandatory ones included, unless the catalog row sets `overrides_quiet_hours` (Decision
   #339, ruling N3 (a)); the inbox and email still land.
6. **Nothing in the engine ever raises.** `comms.fn_notify` is called from inside escrow and stage
   RPCs — a notification problem must never roll back a money movement. A handler logs a `WARNING`
   with the type key and the SQLSTATE (never the payload) and returns `NULL`.

### `comms.notification_types`

The routing matrix **as data**: one row per event key declaring how that event is delivered. 146 keys
are seeded (money · work · messages · schedule · discovery · account · system · marketing).
`packages/types/comms/catalog.contract.test.ts` fails when a `comms.fn_notify` call in a migration,
or an `rpc("fn_notify")` in a backend service, emits a key (or alias) the seed does not carry, and
when `KNOWN_NOTIFICATION_TYPES` drifts from the seed.

**Added 2026-12-11 (PRD-D16, Decision #732):** `file.quarantined` (system · high · in_app + email,
mandatory, not digestible, audited; action URL `/files`) — sent by `files.quarantine_rescanned_file`
to the person who uploaded a stored file that the daily `files-av-rescan`, or
`npm run files:av-backfill`, found infected under newer signatures: its bytes are gone and it left
their files, so they are told (Decision #147 (d)). Once per file, because only the row's flip from
`uploaded` sends it. The body names the file, never the signature. Seeded in its own `[files]`
region of `00005010`.

**Changed 2026-11-28 (COMMS MS4; CAS N7):** the three `message.*` rows' `action_url_template` is
NULL, where it was `/messages/{entity_id}`, a uuid link that does not route (Decision #88). Their
emitter, `comms.tg_notify_message`, passes each notice its conversation's own address
([Functions.md](Functions.md) §Message notices); the collapse windows are kept. The contract test
pins the three NULLs and reads `comms.fn_message_notice` calls as emitters.

**Changed 2026-11-27 (FBP SV8):** `payout.failed` opens the payout details,
`/settings/verification#payouts`, where it opened `/wallet/payouts`, which lands on the wallet's
Upcoming list. `finance.record_bank_payout` passes its own link for a team's, business's or
enterprise's account, and tells that entity's owner and every member who may withdraw.

**Added 2026-11-19 (OPS5):** `ops.alert` (system · high · in_app only, mandatory, not digestible,
audited; one-day group window; action URL `/admin/ledger`) — the alert sweep's third channel, sent by
`ops.fn_deliver_alert_in_app` to every `ops.admin_users` row for each `in_app` alert delivery (a money
error, a failed, stalled or misconfigured job, a failing webhook, a silent nightly check, a drill). A
repeat of the same alert group within a day refreshes the notice (`group_key = 'ops.alert:<group>'`).
The body is figures, short ids and codes only. Seeded in its own `[ops]` region of `00005010`.

**Added 2026-11-04 (SCH-WP4a; Decision #343, ruling C4):** `integration.reconnect_required` (account ·
high · in_app + email, not mandatory, not digestible; opens `/settings/integrations`) — sent by
`integrations.fn_record_refresh_failure` when a refresh answers `invalid_grant`, so the connection is
`expired` and only its owner can consent again. Seeded in its own `[integrations]` region of
`00005010`.

**Added 2026-10-31 (audit S-11; Decision #343, ruling C3):** `call.expired` (schedule · medium ·
in_app + email, not mandatory, not digestible; no action URL — an expired call leaves both calendars)
— sent by `scheduling.fn_expire_discovery_calls` to the requester and the host of a discovery-call
request nobody answered within `discovery_call_proposal_ttl_hours` or before its start. Seeded in its
own `[scheduling]` region of `00005010`.

**Added 2026-10-17 (Decision #276):** `contact.received` (system · medium · in_app + email, not
mandatory, digestible; no action URL — there is no operator contact desk yet) — sent by
`ops.submit_contact_request` to every `ops.admin_users` row when a `/contact` request arrives; the body
names the intent and the `CT-…` reference, never the sender's words. Seeded in its own `[contact]`
region of `00005010`.

**Added 2026-10-13 (Decision #202):** `payout.paid` (money · medium · in_app, digestible) — a
connected account's bank payout landed; `payout.reversed` (money · high · in_app + email, mandatory) —
a sent payout was reversed back to the wallet. `payout.failed`, seeded long before, now has senders
(`fail_payout`, `record_bank_payout`).

**Added 2026-10-10:** `chargeback.won` (money · high · in_app + email, mandatory) and
`chargeback.lost` (money · critical · in_app + email, mandatory, pierces quiet hours), emitted by the
chargeback-resolution RPCs in `00001240`. Until then both auto-registered as `system`/`medium` on
first use, i.e. a money outcome routed as a mutable system notice.

**The eight added 2026-09-28 (Teams & Businesses, root `CLAUDE.md` §8 Decision #61)**, each
emitted by a workspace or money RPC. `spend.approved` / `spend.rejected` were already emitted by
`finance.decide_spend_approval` before they were seeded, so until now they auto-registered as
`system`/`medium` at first use — they now route as the money events they are:

| Key                               | Category · urgency · channels              | Mandatory | Emitted by                                                         |
| :-------------------------------- | :----------------------------------------- | :-------- | :----------------------------------------------------------------- |
| `spend.approved` / `spend.rejected` | money · high · in_app + email            | yes       | `finance.decide_spend_approval`, to the requester                  |
| `team.member_removed` / `business.member_removed` | account · medium · in_app + email | yes | `org.update_workspace_member` (`remove`), to the removed member (not on self-leave) |
| `team.ownership_transferred` / `business.ownership_transferred` | account · high · in_app + email | yes | `org.transfer_workspace_ownership`, to the successor |
| `business.invite`                 | account · high · in_app + push + email     | no        | `org.invite_workspace_member` / `resend_workspace_invitation`      |
| `business.member_joined`          | account · low · in_app (1-hour collapse)   | no        | `org.respond_to_workspace_invitation`, to the inviter              |
| `stage.opened`                    | work · high · in_app + push + email        | no        | `projects.fn_open_stage` (the sweep, an approval, or `open_stage`), to the stage's seats and the client (PM-D7b) |
| `application.withdrawn`           | work · low · in_app (digestible)           | no        | `projects.withdraw_application`, to the project owner (DM link to the applicant) |
| `catalogue.listing_published`     | discovery · low · in_app (digestible, 1-day collapse) | no | `catalogue.set_listing_status` on a listing's **first** publish, to the owning party's followers (never the publisher), grouped per seller and linked to `/view/<slug>`; the template is NULL (Decision #494 (C)) |

`team.invite` and `team.member_joined` already existed; their `action_url_template` moved from
`/settings` to `/teams`, the new business keys point at `/businesses`, and
`business.permission_changed` (emitted by `org.update_workspace_member`) moved from `/settings` to
`/businesses`. The RPCs pass an explicit link where they know one (acceptance links the inviter to
`/{teams|businesses}/{handle}/members`). The two added 2026-09-21 are
`invitation.accepted` / `invitation.declined`, the inviter's side of
`stage.invite`, emitted by `projects.fn_apply_invitation_decision` with an explicit slug-addressed
link (their `action_url_template` is NULL because the router cannot address a project by slug).
`stage.invite` itself is emitted by `projects.invite_to_project` for BOTH grains — a whole-project
invitation is the same product event addressed to the whole engagement — with the inviter's DM
(`/messages/dm-{username}`) as its link, since the catalog's `/projects/{context_id}` template mints
a uuid address the router no longer serves.
`projects.invite_by_email` emits it too, to the verified holder of the invited address only, and
links to the invitation's own `/invite/<token>`, where the holder answers it; an address with no
verified account is mailed that link once instead, outside this catalog, through
`projects.invitation_mail` (PROJECTS NO1, Decision #566). `application.received` carries the email
channel since #566: in a daily or weekly digest for whoever has one, else sent with the notice.
`file.shared` (`work`, digestible, no template: the emitter passes `/inspect/{slug}`, Decision #563) is
written by `files.set_item_access` to the
person a file is newly shared with by name, never for a team, business or project grant (PROJECTS FL4,
Decision #570).

⚠️ **Deliberately NOT referenced by a foreign key** from `comms.notifications.type`. An unregistered
key must never raise inside a money-movement RPC — `fn_notify` auto-registers it as
`system`/`medium` and carries on. The catalog is policy, not a gate.

| Column                  | Type                           | Notes                                                                           |
| :---------------------- | :----------------------------- | :------------------------------------------------------------------------------ |
| `key`                   | text                           | PK. Canonical dotted `domain.event` form, enforced by CHECK.                    |
| `aliases`               | text[]                         | Legacy keys resolving here (see the conflict note below). GIN-indexed.          |
| `category`              | `comms.notification_category`  | The preference-centre / inbox-tab grouping.                                     |
| `urgency`               | `comms.notification_urgency`   | `critical` pierces a global snooze.                                             |
| `default_channels`      | `comms.notification_channel[]` | Fan-out **before** preferences. Preferences may only narrow it.                 |
| `mandatory`             | boolean                        | User cannot mute. Preference centre renders these read-only.                    |
| `overrides_quiet_hours` | boolean                        | Push/SMS still fire inside quiet hours.                                         |
| `digestible`            | boolean                        | May be rolled into a daily/weekly digest.                                       |
| `audit`                 | boolean                        | Also writes a `security.audit_logs` row.                                        |
| `group_window`          | interval                       | Collapse window; a same-`group_key` event inside it refreshes rather than adds. |
| `action_url_template`   | text                           | `{id}` / `{entity_id}` / `{context_id}` substituted server-side.                |
| `default_lead_time`     | interval                       | Suggested lead time for reminder-style events.                                  |
| `enabled`               | boolean                        | `false` retires an event without deleting the row (root CLAUDE.md §5).          |

⚠️ **Flagged conflict (root CLAUDE.md §8, Decision #56).** Two key conventions exist: this file has
always documented **dotted** keys (`message.new`), while the live callers in migrations 0305 / 0311
emit **underscored** ones (`stage_funded`, `stage_approved`, `stage_cancelled`, `project_handover`).
Resolved non-destructively — dotted is canonical, and the four legacy keys are carried in
`aliases[]` so those call sites keep working byte-for-byte unchanged. Rewriting the escrow/stage
RPCs needs human sign-off.

### `comms.notifications`

The central ledger of all system-generated alerts. In-app delivery is the inbox's summary poll
(`/api/notifications/summary`, Decision #173). The table is not in the Realtime publication, and
neither is any other comms table (`00002600`, Decision #339 ruling N2;
`supabase/probes/comms_realtime_publication.sql`). The 0008 columns are unchanged; everything below
the rule is additive.

| Column          | Type                           | Notes                                                                      |
| :-------------- | :----------------------------- | :------------------------------------------------------------------------- |
| `id`            | uuid                           | PK.                                                                        |
| `user_id`       | uuid                           | Recipient.                                                                 |
| `type`          | text                           | Canonical event key, e.g. `stage.funded`.                                  |
| `title`/`body`  | text                           | Rendered copy. A message notice (`message.*`) carries a title only: its body is `''` and its payload `{}`, so no message text reaches a transport (EPI §3.5 rule 4). |
| `entity_table`  | text                           | Source table for the event.                                                |
| `entity_id`     | uuid                           | Specific row ID related to the alert.                                      |
| `read_at`       | timestamptz                    | Null if unread. Set by the inbox RPCs, and for a chat's message notices by reading that chat (`comms.fn_read_message_notices`, #803). |
| —               |                                | _additive from `20260724090000`_                                           |
| `category`      | `comms.notification_category`  | Denormalised at write time, so a re-classification never rewrites history. |
| `urgency`       | `comms.notification_urgency`   | Denormalised likewise.                                                     |
| `actor_user_id` | uuid                           | Who caused it. NULL = the platform (cron, webhook, system).                |
| `context_type`  | text                           | `personal`/`project`/`team`/`business`/`enterprise`/`conversation`.      |
| `context_id`    | uuid                           | Scopes the inbox to the active context (Decision #16).                     |
| `action_url`    | text                           | Resolved deep link, or NULL — never a broken one. An in-app path only: `notifications_action_url_relative` CHECK (`^/[^/\\]`), since the inbox renders it as an `href`. |
| `payload`       | jsonb                          | Render/localization data only. **Never PII, never secrets.**               |
| `group_key`     | text                           | Collapse key for the catalog's `group_window`.                             |
| `group_count`   | integer                        | How many source events this row represents (1 = not collapsed).            |
| `channels`      | `comms.notification_channel[]` | What the router resolved. **Empty = recorded, delivered nowhere.**         |
| `seen_at`       | timestamptz                    | Badge cleared. **Distinct from `read_at`** — do not conflate.              |
| `archived_at`   | timestamptz                    | Dismissed. Nothing is hard-deleted.                                        |
| `expires_at`    | timestamptz                    | Stops surfacing in the live inbox; swept to archived by cron.              |

Nine partial indexes back the feed, the badge, category tabs, collapse lookup, entity
back-references, context scoping, the expiry sweep and the escalation job.

### `comms.notification_prefs`

Per-user delivery configuration. One row per user, seeded on signup by
`comms.seed_notification_prefs` — in the person's zone and supported locale (Decision #207).

| Column                              | Type                     | Notes                                                                  |
| :---------------------------------- | :----------------------- | :--------------------------------------------------------------------- |
| `user_id`                           | uuid                     | PK, FK → `org.users_public.user_id`.                                   |
| `email` / `push` / `in_app` / `sms` | boolean                  | Transport master switches. `sms` is additive.                          |
| `digest_frequency`                  | `comms.digest_frequency` | Authoritative cadence. `off` = deliver in real time.                   |
| `digest_hour` / `digest_weekday`    | smallint                 | Local delivery time; weekday is ISO (1 = Mon … 7 = Sun).               |
| `timezone`                          | text                     | IANA zone the local-time columns are evaluated in.                     |
| `quiet_hours_enabled`               | boolean                  | Master switch for the recurring window.                                |
| `quiet_hours_start` / `_end`        | time                     | Local wall clock. `start > end` = the window crosses midnight.         |
| `muted_until`                       | timestamptz              | Global snooze. `critical` still pierces it.                            |
| `locale`                            | text                     | Email/push copy language; falls back to `org.user_preferences.locale`. |
| `escalate_after`                    | interval                 | Unread wait before the email fallback (default 15 min).                |
| `quiet_hours`                       | tstzrange                | ⚠️ **Legacy** (0008) — see below.                                      |
| `digest`                            | boolean                  | ⚠️ **Legacy** (0008) — see below.                                      |

⚠️ **Flagged supersessions (Decision #56).** Both legacy columns are **kept** under the Additive
Rule but are no longer the source of truth:

- `quiet_hours tstzrange` is an **absolute** instant range — it can say "quiet from 22:00 tonight to
  07:00 tomorrow" but not "quiet 22:00–07:00 every night in Europe/London". Superseded by the
  recurring `quiet_hours_*` + `timezone` columns; still honoured as an extra absolute window so an
  existing row keeps working.
- `digest boolean` is superseded by `digest_frequency`, which is **backfilled** from it (`true` →
  `daily`) so nobody silently loses an opted-in digest.

`email` / `push` here are the platform's **only** email/push toggles. The coarser copy that
`org.user_preferences` used to carry (`notification_email` / `notification_push`, flagged by #57(d))
was removed in place; Settings → Notifications (`PUT /api/user/notifications`) is the one writer
(Decision #204).

### `comms.notification_category_prefs`

Sparse per-category narrowing — a freelancer muting `discovery` while keeping every `money` and
`work` alert. PK `(user_id, category)`. A **NULL column inherits** the corresponding global toggle;
an **absent row inherits everything**, so the table stays sparse and a new category needs no
backfill. **Marketing is the exception:** it is opt-in, so its NULL column (or absent row) reads
**off**, and only an explicit `true` lets a Marketing notice through on that channel
(`comms.fn_category_channel_on`, CK5, Decision #492). A global toggle clears every category's value
for its channel, so it can withdraw a Marketing yes but never grant one.

### `comms.notification_type_mutes`

The finest grain: mute exactly one noisy event (`message.reaction`), optionally **until** a date,
optionally only on **some transports**. PK `(user_id, type_key)`. A mute on a `mandatory` catalog
type is stored but **ignored** by the router. Lapsed mutes are kept, not deleted.

### `comms.device_tokens`

Push registration. The 0008 shape stored a string; these additive columns make it possible to
actually send.

| Column                   | Type                    | Notes                                                    |
| :----------------------- | :---------------------- | :------------------------------------------------------- |
| `platform`               | `comms.device_platform` | `web` (VAPID) · `ios` (APNs) · `android` (FCM).          |
| `endpoint`               | text                    | Web Push subscription endpoint.                          |
| `p256dh` / `auth_key`    | text                    | Web Push subscription keys — see the note below.         |
| `label` / `user_agent`   | text                    | For the device list in settings.                         |
| `last_seen_at`           | timestamptz             | Refreshed by registration and by every successful push (#567 (b)); drives the 180-day `stale` reap. |
| `revoked_at` / `_reason` | timestamptz / text      | Soft retirement; the router skips revoked tokens. Reasons: `user_revoked` (Stop on this device, or sign-out), `gone` (the push service answered 404/410), `reassigned` (another account turned alerts on in this browser, COMMS NT4), `gateway_failures` and `stale` (the reaper). Settings reads the last three as "This browser stopped receiving notifications" (PROJECTS NO3). |
| `failure_count`          | smallint                | Consecutive gateway failures; a success or a re-registration resets it. |
| `failing_since`          | timestamptz             | When the current run of failures began; NULL while healthy. The reaper revokes at 5 failures only once this is 24 hours old, so one outage's retries never drop a working device (#567 (a)). |

A partial unique index on `(user_id, token) WHERE revoked_at IS NULL` means re-registering a browser
**updates** rather than accumulating duplicates that each cost a push request.

⚠️ `p256dh` / `auth_key` are **browser-generated, per-subscription transport credentials** — not
user PII and not a platform secret. They are useless without the server's VAPID private key, which
lives in the Edge Function environment and never in the database. Both are cleared on revocation and
are never returned by a read endpoint.

### `comms.notification_deliveries`

One row per **(notification, channel, device)**. A notification is one event but many sends; without
this table nothing can answer "did the push arrive?", "has the email fallback already fired?" (the
unread-escalation job would double-send on every cron tick) or "why was this user not told?".

`status` distinguishes **`suppressed`** (policy said no — muted, quiet hours, suppressed
destination) from **`skipped`** (nothing to send to — no device, no email on file). Unique on
`(notification_id, channel, COALESCE(device_token_id, <nil uuid>))` so the dispatcher is idempotent.

### `comms.notification_queue`

A **promise** of a notification, not a notification. Backs every time-based flow: session
T-60/T-15/T-5 reminders, the abandoned-basket nudge (`basket.abandoned:{basket id}`,
`comms.fn_enqueue_basket_nudges`), ghosting/auto-approve timers, and quiet-hours
deferral. A deterministic `dedupe_key` (e.g. `session:{id}:reminder_15m`) makes re-running a
scheduler a no-op and lets the event that invalidates the reminder cancel it **by key** — enforced
by a partial unique index over live rows only.

### `comms.notification_digests`

The rolled-up delivery a `digest_frequency` user gets instead of N individual sends. Unique on
`(user_id, period, window_start)`, so a double cron tick produces one email. `status = 'skipped'`
records an empty window, making the job provably idempotent rather than silently absent.

**The send (PROJECTS NO2, 2026-11-25).** `comms.fn_claim_digests` leases a `pending` digest to one
sender and `comms.fn_record_digest_result` records the outcome; `status` keeps its four values (a
leased digest stays `pending`):

| Column           | Type        | Notes                                                                                              |
| :--------------- | :---------- | :------------------------------------------------------------------------------------------------- |
| `attempts`       | smallint    | Sends tried, `≥ 0`. The fifth failure closes the digest `failed`.                                  |
| `claimed_until`  | timestamptz | The 15-minute lease; after a failed try, the end of its 2^attempts-minute backoff. Not claimable before it. |
| `provider_ref`   | text        | Resend's message id once `sent`.                                                                   |
| `last_error`     | text        | The last failed send's code (`lease_lapsed` when a sender died holding the fifth lease); never an address or a body. |
| `skipped_reason` | text        | Why a digest closed unsent: `expired`, `no_target`, `suppressed_destination`, `snoozed` or `no_items`. |

Owner-read (`Users view own digests`); written only by the two definers and the builder.

### `comms.delivery_events`

Inbound gateway callbacks (delivered / bounced / complaint / device unregistered).
**`UNIQUE (provider, provider_event_id)` IS the platform's webhook idempotency guarantee**
(`SYSTEM_ARCHITECTURE.md` §Webhook Standards) — a replayed event can never double-apply. The `raw`
body is emptied after 30 days by `comms.fn_compact_delivery_events`; the row itself is never
deleted, because the row is the idempotency key.

### `comms.channel_suppressions`

Destinations that must never be contacted again (hard bounce, spam complaint, unsubscribe). Held
here rather than only on `org.user_emails` because a suppression must survive the user changing the
address and must apply even if no account currently owns it.

`marketing_only = true` suppresses **only** the `marketing` category — an unsubscribe can never
silence a security or money-movement email. Lifting sets `lifted_at` and `lifted_reason`; nothing is
deleted. `lifted_reason` is `reverified` (the owner confirmed a hard-bounced address again,
`org.confirm_user_email`) or `resubscribed` (the person turned Marketing email back on in Settings →
Notifications, which lifts an unsubscribe on their primary verified address,
`comms.tg_lift_marketing_unsubscribe`; Decision #627). A complaint is never lifted.

### `comms.invite_mail_opt_outs`

Addresses that stopped invitation email (PJ-17, Decision #753): a reader pressed an invitation
email's **Stop these emails** (`stop`) or **Not meant for me** (`wrong_recipient`). Narrower than a
suppression on purpose: it stops invitation email to the address (a project invitation, a seat
link) and nothing else, so an account's security mail and a newsletter consent never read it. One
row per press of one mail's link (`uq_invite_mail_opt_outs_mail`), so a second press writes nothing.
Written only by `comms.fn_record_invite_mail_opt_out_hash`: through `comms.fn_record_invite_mail_opt_out`
inside `projects.act_on_invitation_mail`, and directly inside `projects.act_on_seat_link_mail`;
read only by `comms.fn_invite_mail_blocked`. RLS is on with no policy, and `00002520` revokes the
schema's default grant from `anon` and `authenticated`. Operators count reports with
`SELECT reason, mail_kind, count(*) FROM comms.invite_mail_opt_outs GROUP BY 1, 2`. Zod:
`InviteMailOptOutSchema`.

| Column       | Type        | Notes |
| :----------- | :---------- | :---- |
| `id`         | uuid PK     | `gen_random_uuid()`. |
| `email_hash` | text        | NOT NULL. sha256 hex of the trimmed, lower-cased address (`comms.fn_invite_mail_hash`; `ck_invite_mail_opt_outs_hash`). The address itself is never stored. Indexed (`idx_invite_mail_opt_outs_hash`). |
| `reason`     | text        | NOT NULL. `stop` · `wrong_recipient` (`ck_invite_mail_opt_outs_reason`). |
| `mail_kind`  | text        | NOT NULL. The queue the mail left from: `project_invitation` (`projects.invitation_mail`) · `seat_share` (MK-61) (`ck_invite_mail_opt_outs_kind`). |
| `mail_id`    | uuid        | NOT NULL. The queue row whose signed link was pressed. No FK: the list outlives the queue. |
| `created_at` | timestamptz | NOT NULL, default `now()`. |

---

## 💬 Direct Messaging (DMs)

### `comms.dm_threads`

Containers for 1:1 or group conversations separate from project work.

| Column               | Type                     | Notes |
| :------------------- | :----------------------- | :---- |
| `kind`               | `comms.conversation_kind` | `dm` · `group` · `service_inquiry` · `entity_channel` (Decision #306 — a team's or business's named room; see [Entity channels](#entity-channels-decision-306) below). |
| `title`              | text                     | A group's name; NULL for a DM (the counterparty's own name is the title). An entity channel's **display name** (Decision #308), 1–60 (`ck_dm_threads_channel_title`), edited through `comms.update_entity_channel`; NULL reads as the slug. A rename never touches `slug`, so the address is stable. |
| `photo_file_id`      | uuid                     | FK → `files.items.id` `ON DELETE SET NULL`. A **group's** own photo — or an **entity channel's** image (Decision #308), which wins over its emoji — a processed public `avatars` rendition, written only through `comms.set_group_photo` (no client `UPDATE` policy). NULL for a DM (its picture is the counterparty's) and for a group with none; the inbox then paints the group fallback. |
| `created_by_user_id` | uuid                     | The starter. The inbox LIST shows an empty thread to its starter only (everyone else once it holds a message). |
| `subject_listing_id` | uuid                     | The listing a service inquiry was opened from (Decision #217(g)) — "new inquiries for this item". FK → `catalogue.listings.id` `ON DELETE SET NULL`, added in the trailing `00000033_tables_fk_comms_catalogue.sql` (the listings table is created after this file). `ck_dm_threads_subject_inquiry`: only a `service_inquiry` carries one. Written by `comms.get_or_create_dm_thread(…, p_subject_listing)`. Partial index `idx_dm_threads_subject_listing`. |
| `owner_type`         | text                     | An entity channel's owner kind: `team` · `business` (`ck_dm_threads_owner_type`). NULL on every other kind. |
| `owner_entity_id`    | uuid                     | The owning `org.teams.id` / `org.business_profiles.id` — the `(owner_type, owner_entity_id)` pair `files.items` uses. **No FK**: one column cannot point at two parents. NULL on every other kind. |
| `slug`               | text                     | An entity channel's name as typed after `#` (`general`, `delivery-sync`). `ck_dm_threads_channel_slug`: 2–40 of `[a-z0-9-]`, no hyphen at either end (TS twin `CHANNEL_NAME_PATTERN`, pinned by `workspace.contract.test.ts`). Unique among the entity's LIVE channels (`uq_dm_threads_channel_slug`), so an archived channel frees its name. |
| `topic`              | text                     | One line saying what the channel is for; ≤ 200 (`ck_dm_threads_channel_topic`). |
| `emoji`              | text                     | An entity channel's emoji mark (Decision #308), drawn in place of the `#`; ≤ 16 code units (`ck_dm_threads_channel_emoji`; TS twin `CHANNEL_EMOJI_MAX`). NULL on every other kind (`ck_dm_threads_entity_channel`). |
| `is_default`         | boolean                  | The `general` channel every entity is created with (`comms.tg_entity_default_channel`). One per entity (`uq_dm_threads_channel_default`), never archivable (`ck_dm_threads_default_live`, and `comms.archive_entity_channel` refuses it). |
| `archived_at`        | timestamptz              | A retired channel (nothing is hard-deleted): out of the console list, refuses new messages (`send_dm_messages_if_participant`); history and participants stay. |
| `ref`                | text NOT NULL            | **Decision #339, ruling N1.** The conversation's route address: `cht-` + 10 symbols, opaque, prefixed and permanent (Decision #88). In `ref`, not `slug`, because `slug` holds an entity channel's `#` name (#306). `trg_dm_threads_ref` (`00001890`) → `security.fn_ref_guard('cht')` **always** mints it on insert (a supplied value is replaced, so no caller chooses an address) and refuses any change (`23514`). `ck_dm_threads_ref_shape` = the `@projective/types/slugs` pattern (`SLUG_PREFIXES.thread`), pinned by `slug.contract.test.ts`; `dm_threads_ref_key UNIQUE (ref)`. No DEFAULT. Zod: `ThreadRefSchema`, `DmThreadSummaryRowSchema` (`@projective/types/messaging`). |
| `last_message_at`    | timestamptz              | **Derived** (CAS §6.1.1): the thread's newest undeleted message's `created_at`; NULL until the first message. Advanced by `comms.tg_dm_thread_summary` (`trg_dm_messages_thread_summary`, AFTER INSERT on `dm_messages`) only when `(created_at, id)` is newer than the recorded pair, so seeds and out-of-order inserts never move it back. A client write is refused (`trg_dm_threads_derived` → `security.fn_guard_derived_columns`; `authenticated` holds no `INSERT`/`UPDATE` on the table, `00002520`). |
| `last_message_id`    | uuid                     | **Derived**, with `last_message_at`: that message's id. **No FK** (the pointer is derived, and `dm_messages` already references this table). An empty thread is `last_message_id IS NULL`; `ck_dm_threads_last_message_pair` keeps the two NULL together. `comms.inbox_tails(…, 1)` reads through it, and so does the chat long-poll's newest-id check (`GET /api/messaging/since`, Decision #339 ruling N2). A delete for everyone never moves it back: the tombstone keeps its place. |
| `marketplace_window_armed_at` | timestamptz              | **Derived** (T&S P2b, Decision #622 (C)): when the conversation's marketplace window was last armed. Someone joined it who was not connected to someone already in it (`comms.tg_arm_dm_window`, at their `joined_at`), or a Contact on a live listing, a hiring request or a quote reopened it between unconnected people (`comms.fn_rearm_dm_window`). The early close reads a funding after it. NULL on a conversation between connected people. A client write is refused (`trg_dm_threads_derived`). |
| `marketplace_window_until` | timestamptz              | **Derived**, with `marketplace_window_armed_at`: the conversation is protected until then (`comms.fn_dm_window_open`), `protected_marketplace_window_days` (30) after it was armed and never moved back (`GREATEST`), closing early at the pair's first escrow funding after the arming. `ck_dm_threads_window_pair` keeps the two NULL together and the bound after the arming; `ck_dm_threads_window_kind`: never on an entity channel. Zod: `DmThreadMarketplaceWindowRowSchema` (`@projective/types/messaging`). |

`ck_dm_threads_entity_channel`: `owner_type`, `owner_entity_id` and `slug` are set **exactly when**
`kind = 'entity_channel'`, and every other kind carries no topic, no default flag and no archive
stamp, and no emoji (Decision #308).

`ck_dm_threads_window_pair`: the two marketplace-window columns are NULL together, and the bound is
after the arming. `ck_dm_threads_window_kind`: an entity channel never has a window (T&S P2b).

**No client write** (`00002520`): every thread is opened, renamed, photographed and archived by a
definer door (`00001300`) and there is no `INSERT`/`UPDATE` policy, so `authenticated` holds neither
privilege on the table and a client write naming any column is refused (`42501`). There is no
`message_count`: nothing reads one, and an empty thread is `last_message_id IS NULL`.

#### Entity channels (Decision #306)

A team's or business's named rooms reuse the DM thread machinery, so the `/messages` chat stack (the
feed, `/api/messaging/messages/send`, read state, attachments, reactions, every policy built on
`comms.is_dm_participant`) serves them with no second implementation. What differs is membership:
a channel's `dm_participants` are **the entity's active members**, kept equal by triggers
(`00001840`): a channel created → every active member joins; a membership becoming `active` → joins
every live channel (a prior participation is restored); a membership leaving `active` → its
participation on every channel of the entity is soft-deleted (`deleted_at`), so history stays and
access ends. Channels are excluded from the personal inbox list and contact picker
(`live-queries.ts` / `live-contacts.ts`), from the DM lookup (`get_or_create_dm_thread`,
`send_request_message`, `findExistingDmThread`), the under-18 shield, auto-replies and request
promotion, and from add-members. Indexes (`00004006`): `uq_dm_threads_channel_slug (owner_type,
owner_entity_id, slug) WHERE kind = 'entity_channel' AND archived_at IS NULL`,
`uq_dm_threads_channel_default (owner_type, owner_entity_id) WHERE is_default`,
`idx_dm_threads_entity_channels (owner_type, owner_entity_id) WHERE kind = 'entity_channel'`.
Zod: `EntityChannelSchema` (`@projective/types/workspace` `channels.ts`); `ConversationKind` gains
`entity_channel`.

### `comms.dm_participants`

Join table mapping users to threads. Only users in this table can access thread history. Every
per-viewer state lives HERE, on the participant row, because two people in one conversation read,
star, mute and file it independently.

| Column         | Type        | Notes |
| :------------- | :---------- | :---- |
| `last_read_at` | timestamptz | NULL = never opened (distinct from "opened, read nothing"). Written only by `comms.mark_dm_read` (CAS M10), through `POST /api/messaging/conversations/[id]/read`, which the chat island sends once the thread has painted in a visible tab. The conversation page's GET never writes it (PRD-C11). |
| `is_starred`   | boolean     | |
| `starred_at`   | timestamptz | When the star was set; NULL while unstarred. `comms.set_dm_starred` keeps it with `is_starred` (a repeat star keeps its time). Orders starred conversations newest-first on `/saved` and in the rail's Messages preview (Decision #370). |
| `inbox_folder` | text        | `'primary'` (default) · `'requests'` · `'archived'` — `dm_participants_inbox_folder_check`. A hiring request files the recipient's row in `requests` (`comms.send_request_message`); their own reply moves it to `primary` (`comms.fn_promote_thread_on_reply`); the participant's moves go through `comms.set_dm_inbox_folder` (no client `UPDATE` policy). |
| `is_archived`  | boolean     | **GENERATED** `(inbox_folder = 'archived') STORED` — the folder and the flag cannot disagree. |
| `is_muted`     | boolean     | Written only by `comms.set_dm_muted`, from the `/messages` header and inbox rows and the entity channel header (COMMS MS5: nothing keeps a mute in the browser). A muted conversation sends this participant no message or reaction notice (`comms.tg_notify_message`, `comms.tg_notify_reaction`, Decision #339 ruling N3 (d)). |
| `deleted_at`   | timestamptz | Delete-for-me: this participant only; separate from Archive on purpose. Written by `comms.set_dm_deleted` (COMMS MS5, Decision #595) and, for an entity channel, `comms.fn_sync_channel_member` (leaving the workspace). It ends access, so a deleted participant reads nothing and is sent no notice. Cleared for a dm or service inquiry by the other person's next message (`comms.tg_dm_thread_summary`) or the deleter opening it again (`comms.get_or_create_dm_thread`, `send_request_message`); for a group only by `comms.add_dm_thread_members`; for a channel only by rejoining the workspace. |

Constraint `dm_participants_thread_user_key UNIQUE (thread_id, user_id)` (`00000016`, CAS M5): one row
per person per thread — every door that adds a person already skips or restores an existing row, so
a race between two of them now fails loudly instead of doubling the roster. Its index serves the
per-message participant lookups the two `BEFORE INSERT` triggers on `dm_messages` make. Index
(`00004006`): `idx_dm_participants_folder (user_id, inbox_folder)` — the folder tabs.

### `comms.dm_thread_projects`

A thread's place in one project's Private Messages group beyond its stamped messages (PROJECTS CH3,
Decision #560, the owner's ruling on stop 23). A thread is in the group when it holds an undeleted
message stamped with the project (`dm_messages.project_id`) **or** a participant brought it in, and
nobody has taken it out since. Either participant brings their one-to-one conversation in while both
are parties to the project, and the other is told (`message.brought_into_project`); either takes it
out, which hides it from the group for **both** people and never touches a stamp, which stays as
evidence. Bringing it back clears the take-out on the same row, so nothing is deleted. Written only by
`comms.bring_dm_into_project` and `comms.take_dm_out_of_project` ([Functions.md](Functions.md)); read
by the thread's participants ([Policies.md](Policies.md)). Zod: `DmThreadProjectRowSchema`
(`@projective/types/messaging` `project-dms.ts`, `project-dms.contract.test.ts`).

| Column          | Type        | Notes |
| :-------------- | :---------- | :---- |
| `thread_id`     | uuid        | PK with `project_id`. FK → `comms.dm_threads.id`. |
| `project_id`    | uuid        | FK → `projects.projects.id`. |
| `brought_in_by` | uuid        | Who last brought the thread in; NULL on a stamped thread that was only ever taken out. FK → `org.users_public`. |
| `brought_in_at` | timestamptz | With `brought_in_by` (`ck_dm_thread_projects_brought_pair`). |
| `taken_out_by`  | uuid        | Who took it out; NULL while it is in the group. FK → `org.users_public`. |
| `taken_out_at`  | timestamptz | With `taken_out_by` (`ck_dm_thread_projects_taken_pair`). |

`ck_dm_thread_projects_says_something`: a row records a bring-in, a take-out or both.

### `comms.auto_responses`

A person's away-reply rules (Settings → Messaging; Decisions #151, #156). Own rows only
([Policies.md](Policies.md)); read and replace-set by `live-settings.ts` / `live-settings-write.ts`; sent
by `comms.tg_dm_auto_reply` ([Functions.md](Functions.md#auto-replies-00001300--00001840-decision-156))
while `comms.notification_prefs.auto_responses_enabled` is on. Zod: `AutoResponseRuleSchema`.

| Column             | Type        | Notes                                                                                                                                   |
| :----------------- | :---------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | uuid        | PK.                                                                                                                                     |
| `user_id`          | uuid        | FK → `org.users_public.user_id` `ON DELETE CASCADE`.                                                                                     |
| `enabled`          | boolean     | Per-rule switch (the master is `notification_prefs.auto_responses_enabled`).                                                            |
| `name` · `message` | text        | The rule's label, and the reply sent verbatim.                                                                                           |
| `trigger`          | text        | `any` (first contact) · `keyword` · `service` · `product` · `project_invitation` · `status` (`auto_responses_trigger_check`).          |
| `service_id`       | uuid        | FK → `marketplace.service_blueprints`; `service` only; `NULL` = every service inquiry.                                                |
| `product_id`       | uuid        | No FK; `product` only; `NULL` = every product inquiry. Matches nothing yet — inquiries carry no product.                                |
| `keyword`          | text        | Required for `keyword`, otherwise `NULL`.                                                                                                |
| `status_condition` | text        | `away` · `busy` · `out_of_hours` · `holiday`; required for `status`, otherwise `NULL`. `auto_responses_scope_check` pins every column to its trigger. |
| `starts_at` · `ends_at` | timestamptz | Optional live window (`auto_responses_window_check`: ends after it starts); a `holiday` rule needs both (`auto_responses_holiday_window_check`). |
| `message_delta`    | jsonb       | The reply's inline marks as a normalised message Delta (the four marks of `projects/message-rich.ts`) that spells `message` exactly, or `NULL` for plain text (Decision #691). `object` CHECK. `comms.tg_dm_auto_reply` copies it onto the sent `dm_messages.body_delta`, whose mask trigger keeps it only while it spells the body; the reader drops one that does not, and the writer refuses one that does not. |
| `ai_assist`        | boolean     | The plug-in point for a future drafter; inert.                                                                                          |
| `created_at` · `updated_at` | timestamptz |                                                                                                                                  |

### `comms.dm_messages`

The individual message entries for DMs.

| Column            | Type    | Notes                       |
| :---------------- | :------ | :-------------------------- |
| `thread_id`       | uuid    | FK → `comms.dm_threads.id`. |
| `sender_user_id`  | uuid    | FK → `org.users_public.user_id`. |
| `project_id`      | uuid    | The project the DM is about (Decision #339, ruling N1), so the project's Private Messages group draws the same thread the inbox opens. **Settled by `comms.tg_bind_dm_project`** (`trg_dm_messages_bind_project`, BEFORE INSERT, sorting before the PII mask): a supplied id is kept only when the sender and every other undeleted participant are parties to it (`projects.fn_engaged_projects`); otherwise it is derived (`comms.fn_dm_protected_project(thread, sender, NULL)`, a protected project the sender and another member share) or NULL. An entity-channel message carries none. A hiring request keeps its project (a pending invitee or applicant is a party). No FK. Read by the PII filter. |
| `body`            | text    | Message content — stored masked while the pair's engagement is protected. The one source of words: search, previews and the PII mask read it. At most 8,000 characters (`dm_messages_body_length`, SEC G6). |
| `body_delta`      | jsonb   | NULL, or the body's inline formatting as a Quill Delta (`MessageDeltaSchema` in `packages/types/projects/message-rich.ts`: runs of text with Bold · Italic · Underline · Strikethrough). Its runs, joined, spell `body` exactly — see [`comms.project_messages`](#commsproject_messages). `dm_messages_body_delta_object`: `NULL` or a JSON object. Nulled by `comms.tg_mask_dm_message_pii` when it rewrites the body, and on every write where it does not spell the body (`comms.fn_delta_text`, SEC L2). |
| `reply_to_id`     | uuid    | NULL, or the message this one answers. **Self-FK** `dm_messages_reply_to_id_fkey` → `comms.dm_messages.id` `ON DELETE SET NULL`; must be in the same **thread** (`comms.tg_guard_dm_message_reply`). |
| `has_attachments` | boolean | Flag for UI optimization. Advisory (no trigger maintains it); read only for a reply quote's `media` label. |
| `is_audio`        | boolean | The message is a voice memo. Advisory, like `has_attachments`. |
| `pii_masked`      | boolean | Set by `comms.tg_mask_dm_message_pii` when the body was masked. Semantics as on [`comms.project_messages`](#commsproject_messages). |
| `pii_categories`  | text[]  | Which contact categories were masked (`email` · `phone` · `payment_link` · `handle`). |
| `auto_response_id` | uuid  | **Decision #156.** Set only on a message `comms.tg_dm_auto_reply` sent for its author: the rule that fired it. Stops an auto-reply answering an auto-reply, dedupes a rule per thread per day and keeps an automatic message from accepting a request. No FK (a deleted rule leaves its past messages marked). A client write may not set it (`trg_dm_messages_derived` → `security.fn_guard_derived_columns`). |
| `quote_event_id` | uuid  | **Decision #522.** Set only by the quote doors (`marketplace.fn_quote_event`): the `marketplace.quote_events` move this message records, which the thread renders as a quote card over its plain `body`. FK `ON DELETE SET NULL`; partial index `idx_dm_messages_quote_event`. A client write may not set it (`trg_dm_messages_derived`), and an auto-reply never answers it. A quote card is never edited or deleted (`comms.edit_message` / `comms.delete_message` refuse it `PM409`). |
| `edited_at`      | timestamptz | When the author last edited the words (PROJECTS CH1, Decision #562). Written only by `comms.edit_message`; the bubble then reads "Edited". |
| `deleted_at`     | timestamptz | The author deleted it for everyone (Decision #562). Written only by `comms.delete_message`, which empties `body` and `body_delta` in the same statement: the row stays as a "Message deleted" tombstone and its words are kept in [`comms.message_revisions`](#commsmessage_revisions). No client `UPDATE` privilege exists on this table (`00002520`). |

Indexes (`00004006`): `idx_dm_messages_thread_recent (thread_id, created_at DESC)` — the latest page
of a thread, its preview row and `comms.inbox_tails`' k > 1 walk;
`idx_dm_messages_sender_recent (sender_user_id, created_at DESC)` — a sender's last minute, which
the send throttle counts (see `comms.project_messages`), and an erasure's search by sender;
`idx_dm_messages_reply_to
(reply_to_id) WHERE reply_to_id IS NOT NULL` — the replies to a message,
and the self-FK's `ON DELETE
SET NULL` lookup;
`idx_dm_messages_project (project_id, thread_id) WHERE project_id IS NOT NULL` — a project's Private
Messages group (the threads holding a message stamped with it);
`idx_dm_messages_thread_edited (thread_id, edited_at, id) WHERE edited_at IS NOT NULL` and
`idx_dm_messages_thread_deleted (thread_id, deleted_at, id) WHERE deleted_at IS NOT NULL` — a
thread's messages changed in place after a mark, which the chat long-poll asks at every look
(`services/messaging/live-changes.ts`, Decision #339 ruling N2). Only changed rows are indexed.

Triggers (`00001840`) besides the mask, reply guard, promotion, shield and auto-reply:
`trg_dm_messages_bind_project` (BEFORE INSERT, `project_id` above),
`trg_dm_messages_rate_limit` (BEFORE INSERT, the send throttle; see `comms.project_messages`) and
`trg_dm_messages_thread_summary` (AFTER INSERT, the thread's `last_message_at` / `last_message_id`).

---

## 🧱 Project Collaboration

### `comms.project_channels`

Themed chat rooms within a project workspace. Channels can be global to the project or restricted to
specific stages.

| Column        | Type        | Notes                                                                                   |
| :------------ | :---------- | :-------------------------------------------------------------------------------------- |
| `project_id`  | uuid        | FK → `projects.projects.id`.                                                            |
| `stage_id`    | uuid        | Optional FK → `projects.project_stages.id`.                                             |
| `visibility`  | text        | `project_all` or restricted.                                                            |
| `archived_at` | timestamptz | Nullable. Soft removal set by `projects.sanitize_single_room_topology` (Decision #163). |
| `team_id`     | uuid        | FK → `org.teams.id`. The one team a `team_private` room belongs to; NULL on every other scope (`ck_project_channels_team_room`). Decision #561. |

**Private rooms (PROJECTS CH2, Decision #561).** A stage's `team_private` room belongs to ONE hired
team (`team_id`): a second team on the same stage gets its own, and a solo freelancer gets none. A
`business_private` room is the business client's, one per stage of a project whose client is a
business. Both are opened eagerly by `comms.open_private_rooms` from three triggers (00001820): a team
seat going live (`assigned` / `accepted`), a stage inserted, and a project re-pointed at a business.
`uq_project_channels_private_room` (`stage_id`, `visibility`, `team_id` NULLS NOT DISTINCT, private
scopes only, archived rows included) keeps it to one room each, so the opener is idempotent and a
retired room is never re-opened. A Session's stages and a Task (one conversation, Decision #121)
get none. Who reads them is `comms.can_access_scope` ([Functions](Functions.md)).

**`archived_at`: a retired room that carries history (Decision #163).** When a save leaves the
project a Task (every non-root stage's rooms) or a Session (every stage-bound room),
`projects.sanitize_single_room_topology` hard-deletes a room with no history
(`projects.fn_room_has_history`: messages, channel files, scheduled events) and archives the rest.
The `view_channels_if_member` SELECT policy hides an archived room, but the filter is not in
`comms.has_channel_access`, so its messages and files stay readable as history. The project-wide
room is never retired. See [Policies](Policies.md).

The **project-wide room** — no `stage_id`, `visibility = 'project_all'` — is at most one per project
(`comms.get_or_create_project_channel` dedupes on project + stage + visibility). It is what
`/projects/[slug]/discussion` opens on every engagement that is not a Task (a Task's discussion is
its root stage's `stage_all` room), and the app's create path (`insertProject`) opens it through
that definer RPC at creation, beside the root stage's rooms that `projects.create_stage` opens, and
`projects.create_project` opens it too (step 7b). A project with none has no Discussion link; the
one local project created before either path opened it was backfilled (Decisions #133 / #135).

### `comms.project_messages`

Stage-aware communication between clients and freelancers.

```sql
CREATE TABLE comms.project_messages (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    channel_id uuid NOT NULL,
    sender_user_id uuid NOT NULL,
    body text NOT NULL,
    has_attachments boolean NOT NULL DEFAULT false,
    is_audio boolean NOT NULL DEFAULT false,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    edited_at timestamp with time zone,
    deleted_at timestamp with time zone,
    pii_masked boolean NOT NULL DEFAULT false,
    pii_categories text[] NOT NULL DEFAULT '{}'::text[],
    body_delta jsonb NULL,
    reply_to_id uuid NULL,
    CONSTRAINT project_messages_pkey PRIMARY KEY (id),
    CONSTRAINT project_messages_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES comms.project_channels (id),
    CONSTRAINT project_messages_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES org.users_public (user_id),
    CONSTRAINT project_messages_body_delta_object
        CHECK (body_delta IS NULL OR jsonb_typeof(body_delta) = 'object'),
    CONSTRAINT project_messages_body_length CHECK (char_length(body) <= 8000),
    CONSTRAINT project_messages_reply_to_id_fkey
        FOREIGN KEY (reply_to_id) REFERENCES comms.project_messages (id) ON DELETE SET NULL
);
```

**Formatting — `body` and `body_delta` must agree.** `body` is the plain text and stays the one
source of words (search, notification and inbox previews, link previews, the PII mask).
`body_delta` is NULL for an unformatted message, otherwise a Quill Delta `{ ops }` reduced to runs
of text carrying only Bold · Italic · Underline · Strikethrough (`MessageDeltaSchema`,
`packages/types/projects/message-rich.ts`). The runs, joined, spell `body` exactly. The database
holds it: both mask triggers drop a Delta that does not spell the body or is not the normalised shape
(`comms.fn_delta_text`, SEC L2 — a disagreeing Delta was a place to store a contact detail the mask
never read). So do both sides of the column — the send schemas refuse a disagreeing payload, and every
read drops a Delta that does not spell the body it shows (`messageDeltaFor`) — so formatting can be
lost but a word the body lacks can never render. `comms.tg_mask_message_pii` nulls it whenever it
rewrites the body. The CHECK pins only the
envelope (a JSON object).

**`pii_masked` / `pii_categories` — the protected-phase contact filter (Decision #147).** Same
semantics on `comms.project_messages` and `comms.dm_messages`; written only by their `BEFORE INSERT`
mask triggers (`comms.tg_mask_message_pii` / `comms.tg_mask_dm_message_pii`, see
[Functions.md](Functions.md#the-protected-phase-contact-filter-00001300--00001840-decision-147)).

- `pii_masked = true` ⇔ the row was inserted while its engagement was protected
  (`projects.projects.handover_unlocked_at IS NULL`) **and** `comms.mask_pii` matched at least one
  category. `body` then holds the masked text (`[email hidden]` · `[link hidden]` · `[handle hidden]`
  · `[phone hidden]`), `body_delta` is `NULL`, and `pii_categories` lists the categories that fired,
  in pass order. The original words are not stored anywhere.
- `pii_masked = false` with `pii_categories = '{}'` ⇔ nothing was masked: no match, an unlocked
  engagement, or no protected engagement at all. It is **not** a claim the body is free of contact
  details — a message sent after the Projective Unlock may legitimately carry them.
- The flags record the insert, and every edit since: an edit goes through `comms.edit_message` (the
  only writer of a sent message's words, PROJECTS CH1), whose `UPDATE OF body` re-runs the same mask
  and adds any new categories to `pii_categories`. They are not recomputed when the project unlocks
  (masked rows stay masked). No client may write them (no `UPDATE` privilege on either message table,
  `00002520`), which closes Decision #147 flag (c).
- No read projects either column yet (the placeholders in `body` are what renders). They are the
  evidence record review and enforcement tooling is to read for the Consequences ladder
  (`PRODUCT_SPEC.md` §Messaging 1).

**Replies — a self-reference, kept in the channel.** `reply_to_id` names the message this one
answers. It is a self-FK rather than the polymorphic `(message_table, message_id)` pair the
interaction tables use, because a reply has exactly one possible parent table (a channel message
quotes a channel message). The key cannot say "in the same channel"; `comms.tg_guard_message_reply`
does, on `INSERT` and on `UPDATE OF reply_to_id, channel_id` (see [Functions.md](Functions.md)).
`ON DELETE SET NULL` never fires in the product — a delete is `deleted_at`, and a soft-deleted
original keeps the link and quotes as unavailable — it exists so a privacy purge of an original is
never blocked by a reply.

**The send cap and the send throttle (SEC G6, T&S P2d, Decision #630).**
`project_messages_body_length` and `dm_messages_body_length` hold a body to 8,000 characters, the
send door's own limit (`MESSAGE_TEXT_MAX`), on insert and on edit, so a direct PostgREST write is
bounded like a send. A signed-in client's message whose sender already has
`message_rate_per_minute` (`00005001`, 60) messages in the last 60 seconds, the two tables counted
together, is refused `PR429` by `comms.tg_limit_send_rate` (`trg_project_messages_rate_limit` /
`trg_dm_messages_rate_limit`, BEFORE INSERT; [Functions.md](Functions.md) § The send throttle),
which the send door answers as its own 429. Seeds, jobs, the service role and auto-replies are
never held to it.

Indexes (`00004006`): `idx_project_messages_channel_recent (channel_id, created_at DESC)` — the
feed's keyset walk; `idx_project_messages_sender_recent (sender_user_id, created_at DESC)` — the
send throttle's window and an erasure's search by sender; `idx_project_messages_reply_to (reply_to_id) WHERE reply_to_id IS NOT NULL` —
the replies to a message, and the self-FK's `ON DELETE SET NULL` lookup;
`idx_project_messages_channel_edited (channel_id, edited_at, id) WHERE edited_at IS NOT NULL` and
`idx_project_messages_channel_deleted (channel_id, deleted_at, id) WHERE deleted_at IS NOT NULL` —
the room's messages changed in place after a mark, for the chat long-poll (as on `dm_messages`).

**Roadmap — who (or what) wrote a message (NOT MIGRATED; Decision #155).** Agent-written messages are
not built: no autonomous actor, workflow or agent identity exists in code or schema, and every row
today is written by the human `sender_user_id` names. When they land, the planned extension is one
additive column, edited in place in `00000016` like every other column:

```sql
actor_kind text NOT NULL DEFAULT 'human'
    CHECK (actor_kind IN ('human', 'agent_assisted', 'autonomous_agent'))
```

- `human` — typed and sent by the person (every existing row; the default makes the backfill a no-op).
- `agent_assisted` — drafted by an assistant and sent by the person, who stays `sender_user_id` and
  stays accountable for the words.
- `autonomous_agent` — sent by an agent acting for the person without a per-message confirmation;
  `sender_user_id` is still the delegating person, never a synthetic user.

The agents themselves are `integrations.plugins` rows with `runtime = 'headless'` (the runtime value
already exists in `integrations.plugin_runtime`) — e.g. a procurement bot posting stage updates — so
an agent message is attributable to a delegating person AND to an installed, permission-scoped
plugin; a nullable `actor_plugin_id → integrations.plugins(id)` is the expected companion column.
Every reader of a message (the feed, inbox previews, notifications) is to render a non-`human` row
with a Meta-register indicator ("Sent by an assistant") rather than a pill (DESIGN_SYSTEM §B.11), and
the PII mask, reply guard and edit window apply unchanged. `comms.dm_messages` takes the same pair.

**Editing and deleting (PROJECTS CH1, Decision #562).** `edited_at` and `deleted_at` are written
only by `comms.edit_message` and `comms.delete_message` (definers, [Functions.md](Functions.md#editing-and-deleting-a-message-00001300--00001840-projects-ch1)),
on this table and `comms.dm_messages` alike. A delete empties `body` and `body_delta` in the same
statement, so a deleted message is a tombstone row that every reader, a direct PostgREST read
included, sees without its words; the words are kept in [`comms.message_revisions`](#commsmessage_revisions).
The feeds read deleted rows on purpose and draw them as tombstones; the pinned set, the count and the
reply quotes leave them out.

### `comms.message_revisions`

Every text a message stopped showing (PROJECTS CH1, Decision #562): the words an edit replaced, or
the words a delete for everyone removed. Written only by `comms.edit_message` and
`comms.delete_message`, in the same transaction as the change, so a message's history is its
revisions in `(revised_at, id)` order and then its current row (a deleted message's last revision is
its `delete`, holding the words). The first revision is the original as it was stored, after the
protected phase's mask, which never kept unmasked words.

| Column          | Type        | Notes |
| :-------------- | :---------- | :---- |
| `id`            | uuid        | PK. |
| `message_table` | text        | `'comms.project_messages'` or `'comms.dm_messages'`, the interaction tables' convention (no FK on `message_id`). |
| `message_id`    | uuid        | The message. |
| `action`        | text        | What replaced this text: `edit` or `delete`. |
| `body`          | text        | The words, as stored. |
| `body_delta`    | jsonb       | Their formatting, or NULL. CHECK: NULL or a JSON object. |
| `pii_masked`    | boolean     | The mask state the text carried, so evidence shows a masked original as masked. |
| `authored_at`   | timestamptz | When the text was written: the message's `created_at` for the original, else the edit that put it there. |
| `revised_at`    | timestamptz | `clock_timestamp()` of the edit or delete that replaced it. |
| `revised_by`    | uuid        | FK → `org.users_public.user_id`: the author. |

**Evidence, not chat.** RLS on with no policy, and `REVOKE ALL` from `anon` and `authenticated`
(`00002520`): no client reads or writes a revision, its own included. The Evidence Vault's manifest
(`finance.fn_dispute_vault_manifest`, version 2) records each revision of a disputed stage's room
messages by its act, times, author and the SHA-256 of its words, never the words; an operator reads
the words through `comms.get_message_revisions`. **Append-only**: `trg_message_revisions_append_only`
(BEFORE UPDATE OR DELETE, each row) and `trg_message_revisions_no_truncate` (BEFORE TRUNCATE) refuse
every change, the table owner's included (`00001840`), save one: an account erasure empties the words
of the erased person's own revisions outside a dispute hold (owner ruling, Decision #616;
`comms/Functions.md`). ⚖️ How long a deleted message's words are otherwise kept is with counsel
(readiness/counsel-brief.md E2.6); nothing else purges the table until that is ruled.

Index (`00004006`): `idx_message_revisions_message (message_id, revised_at)`, one message's history in order.

### `comms.project_channel_reads`

A person's read watermark in one project room (PROJECTS CH3, PRD-E13): the room twin of
`comms.dm_participants.last_read_at`. Its own table because a room has no per-person row:
access is derived from the project, the stage and the seat (`comms.can_access_scope`), and
`project_channel_participants` is keyed by profile. Written only by `comms.mark_room_read`, through
`POST /api/projects/messages/read`, which the project chat island sends once the room has painted in
a visible tab (CAS M10; the page's GET never writes it, PRD-C11); it moves forward, and only past a
newer message. Read as one's own row only ([Policies.md](Policies.md)); no client write policy or
grant. Zod: `ProjectChannelReadRowSchema` (`@projective/types/messaging` `read-marks.ts`,
`read-marks.contract.test.ts`).

| Column         | Type        | Notes |
| :------------- | :---------- | :---- |
| `channel_id`   | uuid        | PK with `user_id`. FK → `comms.project_channels.id`. |
| `user_id`      | uuid        | The reader. FK → `org.users_public`. |
| `last_read_at` | timestamptz | When they last read the room. **No row = never opened**: `comms.unread_rooms` then counts from the reader's first lane mark on the engagement (`projects.view_reads`, the `projects.get_nav_activity` baseline), so a person arriving on a project is not shown every room's history as news. |

---

### `comms.message_reactions`

One reader's reaction to one message, in a conversation (`comms.dm_messages`) or a project room
(`comms.project_messages`) — polymorphic on `(message_table, message_id)`, so there is no FK on
`message_id` and the `message_table` CHECK keeps the discriminator honest. A toggle, not a record:
taking a reaction back deletes its row (no user-authored content is lost).

| Column          | Type        | Notes |
| :-------------- | :---------- | :---- |
| `id`            | uuid        | PK. |
| `message_table` | text        | `'comms.project_messages'` · `'comms.dm_messages'`. |
| `message_id`    | uuid        | The message reacted to. |
| `user_id`       | uuid        | FK → `org.users_public.user_id` `ON DELETE CASCADE`. The reactor; the policies admit only the caller. |
| `emoji`         | text        | One of six — 👍 ❤️ 😂 🎉 👀 ✅ — by `message_reactions_emoji_set CHECK (emoji = ANY (ARRAY[…]::text[]))` (COMMS MS5, Decision #595; SEC L7's reaction half): never free text, so the column cannot carry words past the mask. TS twin `REACTION_EMOJI` (`@projective/types/messaging` `reactions.ts`), pinned in order by `reactions.contract.test.ts`. |
| `created_at`    | timestamptz | |

`message_reactions_unique UNIQUE (message_table, message_id, user_id, emoji)`: one person, one of each
emoji, so a chip's count is a fold over rows and means "how many people". Written only by
`MessagingBackendService.setReaction` (`/api/messages/[id]/reactions`) under the caller's JWT, through
the policies in [Policies.md](Policies.md); read with each page of messages (`live-queries.ts`,
`projects/live-messages.ts`). `trg_message_reactions_notify` tells the message's author
(`comms.tg_notify_reaction`, [Functions.md](Functions.md)), and `trg_message_reactions_stamp_change`
stamps the message in `comms.message_reaction_changes` on every add and removal. Probe:
`supabase/probes/chat_actions.sql`.

### `comms.message_reaction_changes`

One row per message whose reactions changed (PRD-E20, Decision #627): the stamp the live-update
long-poll (`GET /api/messaging/since`, `services/messaging/live-changes.ts`) reads a chat's reaction
changes by. Taking a reaction back deletes its row, so the reactions keep no trace of a removal; this
table does. Polymorphic like the reactions, so no FK on `message_id` or `chat_id`, and no person in
it, so account erasure has nothing here to scrub.

| Column          | Type        | Notes |
| :-------------- | :---------- | :---- |
| `message_table` | text        | `'comms.project_messages'` · `'comms.dm_messages'`. PK with `message_id`. |
| `message_id`    | uuid        | The message reacted to. |
| `chat_id`       | uuid        | The message's conversation: its thread (`dm_messages.thread_id`) or room (`project_messages.channel_id`), the column the long-poll asks by. |
| `changed_at`    | timestamptz | The transaction's `now()` at the last add or removal; it never moves back, and never comes from a reaction's client-writable `created_at`. |

Written only by `comms.tg_stamp_reaction_change` ([Functions.md](Functions.md)); no client writes
(`REVOKE INSERT, UPDATE, DELETE, TRUNCATE`, `00002520`). Read as the reactions are, by whoever can read
the message ([Policies.md](Policies.md)). Index `idx_message_reaction_changes_chat (chat_id,
changed_at, message_id)`. Wire twin: `ReactionChange` in `ChatSince.reactions`
(`@projective/types/messaging` `since.ts`), the message's buckets as they now stand for the reader.
Probe: `supabase/probes/chat_actions.sql` §7.

## 📎 Attachments & Shared Files

### `comms.message_attachments`

Poly-morphic link table connecting messages to `files.items`.

| Column          | Type        | Notes                                                                     |
| :-------------- | :---------- | :------------------------------------------------------------------------ |
| `id`            | uuid        | PK — the link row; a chat tile and a channel/DM file row are keyed by it. |
| `message_table` | text        | `comms.project_messages` or `comms.dm_messages` (CHECK).                  |
| `message_id`    | uuid        | ID from the specified message table (no FK — two possible parents).       |
| `attachment_id` | uuid        | FK → `files.items.id` — the asset the proxy and the inspector address.    |
| `mode`          | `comms.attachment_mode` | `copy` (default) · `link` (Decision #401). A `link` row is the sender's own file shared in place: drawn as a link card, readable through `files.fn_can_read` only while the file is not `private`. No UPDATE policy, so a mode is never rewritten. |
| `created_at`    | timestamptz | When the link was written. `comms.send_message` writes a send's links a microsecond apart, so `(created_at, id)` is the order they were attached. |
| `audio_duration_ms` | integer NULL | The voice memo's length (CAS M18, PROJECTS CH4). Set only on the one `copy` row whose file is the message's recorded memo, by `comms.send_message`; ≥ 0. |
| `audio_peaks`   | real[] NULL | The memo's amplitude envelope: newest last, each sample 0..1, at most 512 (`MessageAudioSchema.peaks`). Set together with `audio_duration_ms`. |

CHECKs: `message_attachments_audio_pair` (both memo columns or neither), `_audio_copy` (only a `copy`
row is a memo), `_audio_duration` (≥ 0) and `_audio_peaks` (one dimension, ≤ 512 samples, no NULL,
each 0..1). There is no UPDATE policy, so a memo's facts are written once. The read side
(`fetchMessageAttachments`) turns the memo row into the message's `audio` player and leaves it out of
the tile list. Zod: `MessageAttachmentRowSchema` (`@projective/types/messaging`, held to this table by
`messaging-tables.contract.test.ts`).

Indexes (`00004006`): `idx_message_attachments_message (message_table, message_id)` — the files of a
page of messages; `idx_message_attachments_attachment (attachment_id)` — the reverse lookup, the
messages one file was posted in (`MessagingBackendService.attachmentSource`, the preview modal's
source message and "Go to message", Decision #162); `uq_message_attachments_one_memo (message_table,
message_id) WHERE audio_duration_ms IS NOT NULL` — at most one voice memo per message.

### `comms.channel_files`

Aggregates all files shared within a channel for easy gallery browsing.

---

## 🚩 Refactor Notes & Suggestions

- **Message Retention**: `deleted_at` columns exist for soft-deletion. Ensure a background cron job
  handles permanent purging for privacy compliance if required.
- **Presence Tracking**: While table-based notifications are implemented, ephemeral user presence
  (typing indicators, "online" status) should not be database writes. There is no browser Realtime
  client (Decision #339, ruling N2), so it would ride the **Planned** SSE stream rather than
  Supabase Realtime Broadcast.
- **Attachment Logic**: The `message_attachments` table uses a text-based `message_table` reference.
  This prevents hard foreign keys at the DB level.
  - _Suggestion_: Consider using a database view or function for unified attachment retrieval to
    simplify frontend queries.
