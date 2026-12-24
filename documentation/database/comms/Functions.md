# comms: Functions

**`EXECUTE` is deny by default (Decision #477).** The first region of `00002510` revokes it from
`PUBLIC`, `anon` and `authenticated` on every function here and `00002500` closes the default for
functions created later, so a client role holds only what `00002510` grants by name. `anon` may
execute none of them. The full allowlist, one reason per line, is in
`supabase/probes/function_grants.sql`.

Functions and scheduled jobs for the `comms` schema. Tables: [Tables.md](Tables.md) · Policies:
[Policies.md](Policies.md).

---

## The pipeline

```
Event (RPC / trigger / cron)
  └─ comms.fn_notify ──┬─ fn_resolve_type_key   (alias → canonical key)
                       ├─ collapse into a recent same-group row?
                       ├─ fn_resolve_channels   (catalog ∩ preferences ∩ quiet hours ∩ digest)
                       ├─ INSERT comms.notifications        ──► inbox summary poll (in-app, #173)
                       │     └─ AFTER INSERT on_notification_created_dispatch
                       │           → fn_dispatch_notification ──pg_net──► POST /api/comms/dispatch
                       │                 (Bearer COMMS_DISPATCH_SECRET)    └─ fn_claim_deliveries
                       │                                                      → transport → fn_record_delivery_result
                       ├─ INSERT comms.notification_deliveries (one per channel, per device)
                       └─ security.audit_logs               (catalog rows flagged `audit`)
```

The dispatch hook hangs off `comms.notifications`, not `notification_deliveries` (#339 (i)). It is
off by default (`security.feature_flags` `comms.dispatch_webhook`) and posts with a Vault-held bearer
(#339 ruling N3 (c) = #335 (e)) to the app's dispatcher (Decision #344 (a)); see §The dispatch
webhook.

Time-based flows go the other way round: a scheduler calls `comms.fn_enqueue`, and
`comms.fn_process_queue` turns each due promise into a real notification through the same
`fn_notify`. It runs every minute as the `comms-process-queue` job (`00005060`).

---

## The writer

### `comms.fn_notify(...) → uuid`

**Compatible superset** of the six-argument signature introduced in migration 0305. The original
parameters — `(p_user_id, p_type, p_title, p_body, p_entity_table, p_entity_id)` — keep their order
and meaning; eight optional ones follow (`p_payload`, `p_actor_user_id`, `p_context_type`,
`p_context_id`, `p_group_key`, `p_action_url`, `p_urgency`, `p_expires_at`). Every existing
six-argument call site therefore resolves to the new function **unchanged**. `EXECUTE`:
`service_role` only — `comms` is deny-by-default (`00002510` region "comms"), so no client can write
a notification into another user's inbox.

> It is replaced with `DROP` + `CREATE`, not `CREATE OR REPLACE`, because adding parameters changes
> the signature — leaving both in place would make a six-argument call ambiguous (_"function is not
> unique"_).

What it does, in order: resolve the catalog key (aliases included) → auto-register an unknown key →
collapse into a recent same-`group_key` row if the catalog defines a window → resolve the channel
fan-out → insert the notification → resolve the deep link → materialise one delivery row per channel
(and per device for push) → write `security.audit_logs` when the catalog says `audit`.

The collapse first takes `pg_advisory_xact_lock(hashtextextended(user_id::text || group_key, 0))`,
held to the end of the caller's transaction, so a concurrent event with the same recipient and
`group_key` waits and then refreshes the row: two at once end as one row with `group_count` 2 (CAS
N3). The refresh rewrites the title, body and payload, and the link when the event passes one
(`p_action_url`), so a folded notice opens what its newest line names (Decision #494 (C)). `fn_notify_many` takes its recipients in id order, so two fan-outs over one key cannot deadlock
on those locks.

**⚠️ It never raises.** The whole body is wrapped in an exception handler that returns `NULL`. It is
called from inside escrow and stage RPCs — a notification problem must never roll back a money
movement. The audit write and the auto-registration have their own inner handlers for the same
reason. Each handler first raises a `WARNING` naming the type key and the SQLSTATE, never the
payload, so a lost notification or audit row shows in the database log (CAS N1).

### `comms.fn_notify_many(p_user_ids uuid[], …) → integer`

Fan-out helper. Recipients are de-duplicated (a user who is both stage lead and team member is told
once) and **the actor is never notified about their own action**.

---

## The router

### `comms.fn_resolve_channels(p_user_id, p_type_key) → comms.notification_channel[]`

The routing matrix in one function. **Under 16, Marketing goes nowhere** (Decision #336, ruling
I4): a `marketing`-category type resolves to no channel when `comms.fn_marketing_barred` holds,
before every rule below (a Marketing type is never mandatory, by the catalog's CHECK). Otherwise,
precedence, highest first:

1. **catalog `mandatory`** — returns `default_channels`, ignoring every preference and the snooze;
   inside quiet hours it drops `push`/`sms` unless the type sets `overrides_quiet_hours` (Decision
   #339, ruling N3 (a)).
2. **global snooze** (`muted_until`) — silences everything except `critical`.
3. **per-type mute** — total, or narrowed to specific transports.
4. **per-category toggles** — the category's own value, else the global toggle
   (`comms.fn_category_channel_on`). **Marketing has no global fallback:** it is opt-in, so a
   Marketing channel with no explicit yes is off whatever the global toggle says (CK5, Decision
   #492).
5. **global toggles**.
6. **quiet hours** — drops `push`/`sms` only (the inbox and email still land), unless the catalog
   row sets `overrides_quiet_hours`. The same rule holds a mandatory type's push and SMS (item 1).
7. **digest deferral** — a digestible, `low`/`medium` event's **email** is rolled up instead of
   sent. The in-app row is unaffected; the inbox is always real time.

An empty result is meaningful: the notification is still recorded, just delivered nowhere.

### `comms.fn_is_quiet_hours(p_user_id, p_at) → boolean`

Timezone-aware and midnight-crossing aware (`start > end` means the window wraps). Honours the
legacy absolute `quiet_hours tstzrange` as an additional window. An invalid IANA zone degrades to
UTC rather than raising.

### `comms.fn_is_suppressed(p_channel, p_destination, p_category) → boolean`

Destination-level suppression. A `marketing_only` suppression (an unsubscribe) blocks **only** the
`marketing` category, so it can never silence a security or money-movement email.

### `comms.fn_invite_mail_hash(p_email) → text` · `comms.fn_invite_mail_blocked(p_email) → boolean` · `comms.fn_record_invite_mail_opt_out(p_email, p_reason, p_kind, p_mail) → boolean` · `comms.fn_record_invite_mail_opt_out_hash(p_email_hash, p_reason, p_kind, p_mail) → boolean`

`00001310` §13 (PJ-17, Decision #753). The hash is sha256 hex of `lower(btrim(p_email))`. The gate is
what every invitation email reads (`projects.invite_by_email`, `projects.claim_invitation_mail`): true
when the address is suppressed for `work` (`fn_is_suppressed`, so a hard bounce), is on
`comms.invite_mail_opt_outs`, or opted out of calendar guest invitations
(`scheduling.guest_mail_opt_outs`). The recorder writes one row per (kind, mail, reason) and
answers whether it was new; `22023` for a blank address or a NULL mail. Its hash form is the list's
one writer: the address form hashes and calls it, and a queue that keeps only the hash once its mail
has gone calls it directly (MK-61's seat-link mail, `projects.act_on_seat_link_mail`, Decision #752
(G)); `22023` for anything but 64 hex characters. Definers, `search_path = ''`;
no role executes them, so they are reached only through the definer doors (`00002510`).

### `comms.fn_category_channel_on(p_category, p_category_value, p_master) → boolean`

The one opt-in rule (CK5, Decision #492): a category's own value for a channel wins; with none, the
channel's global toggle decides — except **Marketing**, which is off without an explicit yes, so no
default and no global toggle ever opts anyone in. `IMMUTABLE`, `search_path = ''`. Read by the
router (item 4 above), the unread escalation and the digests; Settings → Notifications draws its
switches through the same rule (`categoryChannelOn`, `apps/web/features/settings/core/`). A global
toggle clears every category's value for its channel (`resetChannels`), so it withdraws a Marketing
yes rather than granting one.

### `comms.fn_marketing_barred(p_user_id uuid) → boolean`

Whether Marketing must not reach a person: true unless their age is provably 16 or over
(`org.fn_age_years(dob, timezone) >= 16` on `org.users_public`), so an unknown person or a missing
date of birth is barred too. The one global rule of Decision #336, ruling I4 (no marketing email
under 16, on a non-consent lawful basis), read at every point the engine decides a channel: the
router (above), the unread escalation, the digest build and the digest claim; and by
`community.fn_newsletter_age_barred` for the newsletter. A 16th birthday lifts it on the person's
own date, as every age turns over. `STABLE`, `search_path = ''`, invoker, no grant: only those
definers call it. Settings → Notifications hides the Marketing row under 16 and refuses a save that
turns it on (`isUnder16`, `packages/backend/services/user/marketing-age.ts`). Pinned by
`supabase/probes/under16_marketing.sql` and `notify_engine.sql` §6.

### `comms.fn_resolve_type_key(p_key) → text`

Maps a canonical or legacy alias key to its canonical form. **Total** — an unregistered key resolves
to itself, so an emit site can never fail on catalog data.

### `comms.fn_resolve_action_url(template, id, entity_id, context_id) → text`

Substitutes `{id}` / `{entity_id}` / `{context_id}`. Returns `NULL` when a required id is missing or
an unknown placeholder remains — **better no link than a broken one** (`/projects/{context_id}` with
no context would otherwise render as `/projects/`).

---

## Scheduling

| Function                                                                | Purpose                                                                                                                                                       |
| :---------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `comms.fn_enqueue(…) → uuid`                                            | Schedules a future notification. A deterministic `dedupe_key` makes re-running a scheduler a no-op and upserts a moved reminder in place.                     |
| `comms.fn_cancel_queued(dedupe_key, entity_table, entity_id) → integer` | Cancels by key (the session was cancelled) or by entity (the project ended).                                                                                  |
| `comms.fn_process_queue(p_limit) → integer`                             | Cron worker. Claims due rows `FOR UPDATE SKIP LOCKED` so two overlapping ticks cannot double-send; three failures park a row as `failed` with linear backoff. |

`fn_enqueue` never raises either: a failed write logs a `WARNING` (type key and SQLSTATE) and
returns `NULL`. Each caller belongs to the track that owns the reason for the reminder:

| Caller                                                                         | Track                                                                                    |
| :----------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- |
| Session reminders and calendar alerts (`scheduling.fn_enqueue_due_reminders`)  | Scheduling (`00001510` §7b; SCH-WP3, Decision #388)                                      |
| The abandoned-basket nudge (`comms.fn_enqueue_basket_nudges`, below)           | This file (CK5, Decision #492); built, and switched off until counsel confirms                  |
| The 7- and 13-day ghosting auto-approve notices (`projects.fn_arm_submission_reminders`) | Projects (`00001150`; PM-GH1, Decision #599, building #337 ruling P3): `submission.awaiting_review`, queued at send, cancelled when the submission leaves review |

### `comms.fn_enqueue_basket_nudges(p_limit integer DEFAULT 500) → integer`

The daily abandoned-basket finder (`comms-basket-nudges`, CK5; owner ruling A, Decision #492: the
nudge is **Marketing**). `SECURITY DEFINER`, `search_path = ''`; service role only. It queues one
`basket.abandoned` (Marketing · low · email · opens `/checkout`) through `fn_enqueue` for each
basket that passes every test:

- a **personal default** basket (`owner_type = 'user'`, `is_default`) — never a wishlist, nor a
  team, business or enterprise basket, which has no one person to remind;
- at least one **live** line: not removed, not bought, not saved for later;
- **idle**: neither the basket nor any line touched (`updated_at`) for the catalogue's
  `default_lead_time` (1 day);
- **no order since**: its owner has placed no `finance.orders` row since that touch;
- **one reminder per idle spell, none twice in a window**: no `basket.abandoned` for the basket
  queued, processing or sent since that touch, nor inside the catalogue's `group_window` (3 days);
- an **adult** owner (`NOT org.fn_is_minor`, which fails closed on an unknown date of birth);
- **reachable within consent**: the router's answer for the type (so only someone who turned
  Marketing on, never a muted type or a snooze), less email when the primary verified address is
  missing or suppressed for Marketing (a one-click unsubscribe or a complaint).

The notice names up to five lines (`payload.lines`, `line_count`) and **never a price**, which may
have moved: the link opens `/checkout`, which reprices every line. It is due at once, so
`comms-process-queue` sends it within the minute through `fn_notify`, and NT3's email carries the
RFC 8058 one-click unsubscribe. The `dedupe_key` and `group_key` are `basket.abandoned:<basket id>`.
Returns how many it queued. **Off** until counsel confirms the consent basis:
`security.feature_flags['comms.basket_nudge'].enabled` is `false` in every seed, and while it is off
the finder returns `0`. Probe: `supabase/probes/basket_nudge.sql`.

---

## Inbox RPCs (`SECURITY INVOKER` — RLS is the guard)

| Function                                       | Returns   | Notes                                                                              |
| :--------------------------------------------- | :-------- | :--------------------------------------------------------------------------------- |
| `comms.mark_notifications_read(uuid[])`        | `integer` | Also sets `seen_at` if unset.                                                      |
| `comms.mark_all_notifications_read(category?)` | `integer` | Omit the category to clear everything.                                             |
| `comms.mark_notifications_seen()`              | `integer` | Clears the **badge** without marking anything read — what opening the drawer does. |
| `comms.archive_notifications(uuid[])`          | `integer` | Dismiss = archive. Nothing is hard-deleted.                                        |
| `comms.get_notification_summary()`             | `jsonb`   | `{ unread, unseen, total, by_category }` — the shell badge in one round trip.      |
| `comms.register_device(…)`                     | `uuid`    | Upserts the caller's live row for a browser; resets `failure_count` and `failing_since`. A browser belongs to whoever turned alerts on in it last (COMMS NT4): another account's live row for the same token is first revoked (`revoked_reason = 'reassigned'`, keys dropped), so a shared browser never shows the previous person's notifications. That release is why it is `SECURITY DEFINER` (`search_path = ''`, every write pinned to `auth.uid()`; no caller, no write). Called by `POST /api/notifications/devices` (`PushDeviceBackendService`) under the caller's JWT, with `token = endpoint`, `provider 'web_push'`, `platform 'web'`, after the service checks the endpoint is a known push service. |
| `comms.revoke_device(id, reason)`              | `boolean` | Soft-revokes and clears the Web Push keys. Called by `DELETE /api/notifications/devices`: "Stop on this device", and signing out on that browser (`AuthService.logout`). |

These run as the caller (`register_device` excepted, above), so the policies in
[Policies.md](Policies.md) are the real boundary; the explicit `auth.uid()` predicates are
belt-and-braces. They write only `read_at` / `seen_at` /
`archived_at`, the three columns `authenticated` holds `UPDATE` on (`00002520` §2). The app reaches
the first five through `NotificationInboxBackendService` (`/api/notifications/*`).

**Not granted to `authenticated`:** `fn_notify`, `fn_notify_many`, `fn_enqueue`, `fn_cancel_queued`,
`fn_process_queue`, `fn_resolve_channels`, `fn_is_quiet_hours`, `fn_is_suppressed`,
`fn_category_channel_on`, `fn_marketing_barred`, `fn_enqueue_basket_nudges`. A client that could
call `fn_notify` could
spoof any notification to any user; one that could call `fn_process_queue` could force-send every
pending reminder.

---

## Scheduled jobs (`pg_cron`)

> Every job below is a row of `ops.scheduled_jobs` in `00005060` (Decision #203 flag (a), ruled as
> audits/rulings.md Q0.3), which is the source of truth for its minute; the minutes avoid ticks
> other jobs use. Each runs in every environment and can be run by hand with
> `npm run cron:run <job>`. See `SYSTEM_ARCHITECTURE.md` §Scheduled jobs.

| Job                     | Schedule     | Function                       | What it does                                                                                       |
| :---------------------- | :----------- | :----------------------------- | :------------------------------------------------------------------------------------------------- |
| `comms-process-queue`   | every minute | `fn_process_queue(500)`        | Materialises due reminders (session T-60/T-15/T-5, basket nudges, ghosting timers).                |
| `comms-escalate-unread` | every 5 min  | `fn_escalate_unread(500)`      | Unread `critical`/`high` past the user's `escalate_after` → email fallback.                        |
| `comms-digest-daily`    | hourly (:02) | `fn_build_digests('daily')`    | Builds the digest for users whose **local** clock just hit `digest_hour`.                          |
| `comms-digest-weekly`   | hourly (:08) | `fn_build_digests('weekly')`   | Same, gated additionally on the local ISO weekday.                                                 |
| `comms-sweep-expired`   | hourly (:35) | `fn_sweep_expired()`           | Archives (never deletes) notifications past `expires_at`.                                          |
| `comms-reap-devices`    | daily 03:32  | `fn_reap_dead_devices()`       | Soft-revokes tokens with ≥5 consecutive failures whose first is ≥24 h old (#567), or unseen for 180 days. |
| `comms-compact-events`  | daily 03:47  | `fn_compact_delivery_events()` | Empties the `raw` body of callbacks older than 30 days; keeps the row (it is the idempotency key). |
| `comms-dispatch-sweep`  | every minute | http: `POST /api/comms/cron/dispatch?limit=200` (`COMMS_DISPATCH_SECRET`) | The dispatcher's retry sweep: sends what the trigger's post missed and retries failures past their backoff, through `fn_claim_deliveries`. Claims nothing while `comms.dispatch_webhook` is off. |
| `comms-basket-nudges`   | daily 10:17  | `fn_enqueue_basket_nudges(500)` | Queues one `basket.abandoned` per idle personal basket, within consent (CK5). Queues nothing while `comms.basket_nudge` is off. |
| `comms-digest-send`     | every 10 min from :03 | http: `POST /api/comms/cron/digests?limit=50` (`COMMS_DISPATCH_SECRET`) | Mails each built digest once through `fn_claim_digests` and `DigestMailService` (PROJECTS NO2). Claims nothing while `comms.dispatch_webhook` is off. |

`fn_escalate_unread` is idempotent by construction: a `NOT EXISTS` guard on an existing `email`
delivery row is what stops every tick sending another copy. It adds the email only where the
person's email channel for that type is on, read in the router's order: a snooze withholds it unless
the event is `critical`, then a live mute of the type that covers email, then the category's email
toggle, else the global one — Marketing only by its own yes (CAS N9; `fn_category_channel_on`),
and never for a person under 16 (`fn_marketing_barred`).
`fn_build_digests` is idempotent by the unique index on
`(user_id, period, window_start)`. It picks every person whose cadence for some category is this
period — the category row's `digest_frequency`, else the global one, as the router defers on — and
rolls up the digestible rows of only those categories whose email is on (read through
`fn_category_channel_on`, so Marketing joins a digest only by its own yes, and never under 16 by
`fn_marketing_barred`), so a per-category digest is no longer lost (CAS N10).

**The digest is mailed (PROJECTS NO2, PRD-E15).** Two service-role definers (`search_path = ''`)
behind the `comms-digest-send` job:

- `comms.fn_claim_digests(p_limit integer DEFAULT 50) → TABLE (digest_id, user_id, period,
  window_start, window_end, status, reason, attempts, address, total, counts, items, marketing)`.
  While `comms.dispatch_webhook` is on, it takes up to `p_limit` (≤ 500) `pending` digests whose
  `claimed_until` has passed, `FOR UPDATE SKIP LOCKED`, and decides each again, because the person
  may have changed something since the build. It closes `skipped` with a `skipped_reason`: `expired`
  (built more than 24 hours ago), `no_target` (no primary verified address), `suppressed_destination`
  (a hard bounce, ruling N3 (b)), `snoozed` (`muted_until` ahead), or `no_items`. It first drops each
  notice since archived, of a category whose email is now off (`fn_category_channel_on`), of a type
  now muted for email, Marketing for an address that unsubscribed, and Marketing for a person
under 16 (`fn_marketing_barred`). A sender that died holding the
  fifth lease closes it `failed` (`lease_lapsed`). Otherwise it leases the digest for 15 minutes
  (`attempts + 1`) and returns its address, its `counts` by category and up to 50 `items`
  (`title`, `action_url`, `category`). It never returns a body or a payload, and `marketing` says a
  one-click unsubscribe is owed. Quiet hours do not hold it: they withhold push and SMS only
  (PRODUCT_SPEC rule 2).
- `comms.fn_record_digest_result(p_digest uuid, p_ok boolean, p_provider_ref text, p_error text) →
  boolean`. It moves only a leased digest: sent (`sent_at`, Resend's id), or a failure kept
  `pending` with its code and held 2^attempts minutes, the fifth closing it `failed`. It answers
  false for anything else, so a replay changes nothing.

`DigestMailService.send` (`packages/backend/services/comms/`) mails each leased digest through the
dispatcher's Resend transport: counts, titles and absolute same-origin links, the digest id as the
Idempotency-Key, and the RFC 8058 pair when Marketing is listed. It sends nothing without a mail
transport. Probes: `digest_claim.sql` and `digest_claim_race.sql` (two senders, one lease).

`comms.fn_local_now(timezone, at)` is the safe local-clock helper the digest gate uses — a bad IANA
zone degrades to UTC instead of aborting the run for every other user.

---

## Triggers

| Trigger                                      | Table                    | Function                                                                  |
| :------------------------------------------- | :----------------------- | :------------------------------------------------------------------------ |
| `on_users_public_created_notification_prefs` | `org.users_public`       | `comms.seed_notification_prefs()`                                         |
| `on_notification_created_dispatch`           | `comms.notifications`    | `comms.fn_dispatch_notification()`                                        |
| `trg_*_touch`                                | every engine table       | `comms.fn_touch_updated_at()`                                             |
| `trg_notification_category_prefs_marketing_resubscribe` (AFTER) | `comms.notification_category_prefs` | `comms.tg_lift_marketing_unsubscribe()` (Marketing email on; #627) |
| `trg_mask_message_pii`                       | `comms.project_messages` | `comms.tg_mask_message_pii()`                                             |
| `trg_project_messages_guard_reply`           | `comms.project_messages` | `comms.tg_guard_message_reply()`                                          |
| `trg_dm_messages_mask_pii`                   | `comms.dm_messages`      | `comms.tg_mask_dm_message_pii()`                                          |
| `trg_project_messages_enqueue_tier3` (AFTER) | `comms.project_messages` | `comms.tg_enqueue_tier3()` (INSERT and UPDATE OF body; T&S SN6)          |
| `trg_dm_messages_enqueue_tier3` (AFTER)      | `comms.dm_messages`      | `comms.tg_enqueue_tier3()` (INSERT and UPDATE OF body; T&S SN6)          |
| `trg_dm_messages_promote_on_reply`           | `comms.dm_messages`      | `comms.fn_promote_thread_on_reply()`                                      |
| `trg_dm_messages_guard_reply`                | `comms.dm_messages`      | `comms.tg_guard_dm_message_reply()`                                       |
| `trg_dm_messages_bind_project`               | `comms.dm_messages`      | `comms.tg_bind_dm_project()`                                              |
| `trg_dm_messages_thread_summary` (AFTER)     | `comms.dm_messages`      | `comms.tg_dm_thread_summary()`                                            |
| `trg_dm_messages_zz_notify` (AFTER)          | `comms.dm_messages`      | `comms.tg_notify_message()`                                               |
| `trg_project_messages_zz_notify` (AFTER)     | `comms.project_messages` | `comms.tg_notify_message()`                                               |
| `trg_message_reactions_notify` (AFTER)       | `comms.message_reactions` | `comms.tg_notify_reaction()`                                             |
| `trg_message_reactions_stamp_change` (AFTER) | `comms.message_reactions` | `comms.tg_stamp_reaction_change()` (INSERT and DELETE; #627)             |
| `trg_dm_threads_derived`                     | `comms.dm_threads`       | `security.fn_guard_derived_columns('last_message_at', 'last_message_id', 'marketplace_window_armed_at', 'marketplace_window_until')` |
| `trg_dm_participants_arm_window` (AFTER)     | `comms.dm_participants`  | `comms.tg_arm_dm_window()` (T&S P2b)                                      |
| `trg_dm_threads_mask_protected`              | `comms.dm_threads`       | `comms.tg_mask_protected_surface()` (INSERT and UPDATE OF title; T&S P2c) |
| `trg_dm_participants_mask_title` (AFTER, statement) | `comms.dm_participants` | `comms.tg_dm_participants_mask_title()` (T&S P2c)                    |
| `trg_message_attachments_enqueue_tier3` (AFTER) | `comms.message_attachments` | `comms.tg_enqueue_tier3_file()` (T&S P2c)                          |
| `trg_dm_threads_ref` (`00001890`)            | `comms.dm_threads`       | `security.fn_ref_guard('cht')`                                            |

Every message trigger is `BEFORE` (`00001840`) except `trg_dm_messages_thread_summary`, the
auto-reply and the two message notices (§Message notices), which run `AFTER INSERT`, and Tier 3's two
enqueues, which run `AFTER INSERT OR UPDATE OF body`: `comms.tg_enqueue_tier3` (SECURITY DEFINER,
internal; T&S SN6, #653) queues a message with a body into `ops.moderation_queue` where the one
protected predicate holds (`projects.is_protected_phase` for a room, `comms.fn_dm_is_protected` for a
DM), as `near_miss` when Tier 2 masked it and `unmasked` otherwise; an edit that changes the body
queues it again from the start, and nothing else is written. The mask and promotion triggers fire on `INSERT` and are
documented under §Inbox folders, hiring requests & the DM contact filter below; the two reply guards
fire on `INSERT` and on `UPDATE OF reply_to_id` plus the room column, and are documented under
§Replies stay in their room; the project stamp, the thread summary and the ref under §The inbox read
model and project-stamped DMs. Triggers of one timing fire in name order, which is why
`trg_dm_messages_bind_project` sorts before `trg_dm_messages_mask_pii`.

`seed_notification_prefs` mirrors `org.seed_user_preferences` (Decision #47) — a focused
`AFTER INSERT` trigger under a **separate name**, so the existing `on_users_public_created` trigger
is untouched. It calls `comms.fn_seed_notification_prefs(p_user_id uuid, p_meta jsonb)` with the
sign-up metadata (`org.fn_signup_meta`), which inserts the row and, only when it is new, sets
`timezone` to the profile's zone, else the sign-up `timezone` hint — only a zone Postgres resolves,
because quiet hours and digests run `AT TIME ZONE` it, otherwise the `UTC` default — and `locale` to
the supported sign-up locale (`org.fn_supported_locale`), else `NULL` (Decision #207). An invoker
function: a client calling it directly meets the INSERT-own policy. An enterprise owner is seeded by
the same trigger, since `public.create_enterprise` gives them a profile row
([org/Functions.md](../org/Functions.md)).
`comms.fn_ensure_notification_prefs(user_id)` is the callable defaults-only equivalent.

### The dispatch webhook

The dispatcher is an app route, `POST /api/comms/dispatch`, thin over
`@server/services/comms/NotificationDispatchService` (Decision #344 (a); ruling C4 (a) of #343 for
the runtime), and `supabase/functions/` stays empty. Two doors reach it, and both end in
`fn_claim_deliveries`, so the one flag governs both:

- **The trigger.** `fn_dispatch_notification` (`AFTER INSERT` on `comms.notifications`) posts
  `{notification_id}` and nothing else to `<CRON_APP_URL>/api/comms/dispatch` with
  `Authorization: Bearer <COMMS_DISPATCH_SECRET>`, both read from `vault.decrypted_secrets` exactly as
  `ops.fn_dispatch_http_job` reads them. pg_net sends it when the emitting transaction commits, so the
  dispatcher finds the delivery rows `fn_notify` wrote. It checks, in order: the flag
  (`fn_dispatch_enabled()`; **off in every seed**), an outbound channel (`email`, `push` or `sms`;
  an in-app-only row is already delivered), pg_net, Vault, an http(s) `CRON_APP_URL` and a bearer of
  32+ characters. Each missing piece logs in the scheduler's style
  (`ops.fn_log_scheduler_event('comms-dispatch', <reason>, 'warn', …)`: a `WARNING` every time and one
  `ops.log_entries` row per reason a day, naming the secret, never its value) and posts nothing; the
  deliveries stay `pending` for the sweep. It never raises, so it can never roll back the transaction
  that emitted the notification.
- **The sweep.** The `comms-dispatch-sweep` http job (every minute, same bearer) calls
  `POST /api/comms/cron/dispatch?limit=200`, one pass over every due delivery.

Both routes compare the bearer in constant time and answer 404 otherwise. `/api/comms/dispatch` is a
named server-to-server door in `apps/web/utils/csrf.ts`, since the database sends no `Origin`. The
service claims only the channels its transport registry (`dispatch-transports.ts`) can send. Email
is registered (COMMS NT3, `email-transport.ts`, Resend) while `RESEND_API_KEY` and `MAIL_FROM` are
well formed; NT4 adds push and NT5 SMS. Every other channel's deliveries wait `pending` and are not
claimed. Each payload carries the title, the absolute deep link
(`APP_URL` + `action_url`, a same-origin path, else `/notifications`) and the notification id,
never the body or the payload (EPI §3.5 rules 2 and 4). The runbook for turning the flag on is EPI
§8.1.

#### `comms.fn_dispatch_enabled() → boolean`

The switch: `security.feature_flags['comms.dispatch_webhook'].enabled`, `false` when the row is
missing. Read by the trigger, by the claim, and by the app's channel liveness
(`NotificationDispatchService.isRunning`, which also requires a well-formed `COMMS_DISPATCH_SECRET`
and caches the read for 30 s). `SECURITY DEFINER`, `search_path = ''`; service role only.

#### `comms.fn_claim_deliveries(p_channels notification_channel[], p_notification uuid DEFAULT NULL, p_limit integer DEFAULT 200) → TABLE (delivery_id, notification_id, user_id, channel, status, attempts, suppressed_reason, destination jsonb, title, action_url, type, category, urgency, group_key)`

Hands up to `p_limit` due deliveries of `p_channels` (one notification's, or any) to exactly one
caller (`FOR UPDATE SKIP LOCKED`), and nothing while the flag is off. A row of any other channel stays
`pending`, untouched, so no attempt is burned on a transport that is not configured yet. A row is
due when it is younger than 24 hours and one of:

- `pending`;
- `failed` with `attempts < 5` and `updated_at` older than `2^attempts` minutes (the backoff);
- `queued` with `attempts < 5` and `queued_at` older than 15 minutes (a lapsed lease: the dispatcher
  died mid-send).

A `pending` row older than 24 hours is never sent and is closed `skipped` with
`suppressed_reason = 'expired'`: a notification is not news a day later, and the in-app row is the
record. Each claimed row is resolved to its destination: for email the primary verified
`org.user_emails` address; for SMS the confirmed `auth.users.phone` (`phone_confirmed_at`); for push
the unrevoked `comms.device_tokens` row (endpoint and keys). In the same statement a row with no
destination becomes `skipped` (`no_target`), one `fn_is_suppressed` refuses becomes `suppressed`
(`suppressed_destination`; a hard bounce blocks every category, an unsubscribe Marketing only, CAS
N8), and the rest become `queued` with `attempts + 1` and `queued_at`. Returns every claimed row with
its status, and the destination on a `queued` row only. The title and action URL come with it, and
so do the notification's `urgency` and `group_key` (COMMS NT4: the push `Urgency` header, and the
`Topic` that lets a newer push of the same group replace an undelivered older one); the body and
payload never do. A destination never leaves the dispatch service and is never logged.
`SECURITY DEFINER`, `search_path = ''`; service role only.

#### `comms.fn_record_delivery_result(p_delivery uuid, p_status delivery_status, p_provider text DEFAULT NULL, p_provider_ref text DEFAULT NULL, p_error text DEFAULT NULL) → boolean`

Records one send's outcome: `sent` (`sent_at`), `delivered` (`delivered_at`) or `failed`
(`failed_at`, the error cut to 500 characters), with the provider and its message id. Anything else
raises `22023`. It only moves a row forward: `sent` needs `queued`, and `delivered` and `failed` need
`queued` or `sent`. A late or replayed answer returns `false` and changes nothing. For push,
`p_error = 'gone'` revokes the device (`comms.revoke_device`'s semantics: `revoked_at`,
`revoked_reason = 'gone'`, keys cleared), and the row's next claim closes it `skipped`. Any other push
failure counts against the device (`failure_count + 1`, and `failing_since` set on the first one of
a run), and a success resets both and refreshes `last_seen_at`. `fn_reap_dead_devices` reads them
(PROJECTS NO3, #567). `SECURITY DEFINER`, `search_path = ''`; service role only.

Probes: `supabase/probes/comms_dispatch.sql` (rolled back) and `comms_dispatch_race.sql` (two
sessions claim at once; commits, so it runs only under `--disposable`).

### Email: provider callbacks and the account unsubscribe (COMMS NT3; Decision #339, ruling N3 (b))

The email transport sends a notification's title as the subject, one sentence for its category, an
"Open in Projective" link and a link to Settings → Notifications. It never sends the body or the
payload. Each send carries the delivery id as Resend's Idempotency-Key, and records Resend's message
id as the delivery's `provider_ref`. Marketing mail also carries the RFC 8058 pair
(`List-Unsubscribe: <…/api/comms/unsubscribe?token=…>`, `List-Unsubscribe-Post`) and is refused
(`no_unsubscribe_link`) rather than sent without one. The token names the person, never an address.

Suppression has one active row per (channel, address) (`idx_channel_suppressions_active`), so every
writer below takes a per-address transaction lock (`hashtext('comms-suppression:email:' || address)`)
and then inserts, widens or leaves that row.

#### `comms.fn_record_delivery_event(p_provider, p_provider_event_id, p_event_type, p_provider_ref DEFAULT NULL, p_recipient DEFAULT NULL, p_bounce_kind DEFAULT NULL, p_occurred_at DEFAULT NULL) → text`

Applies one verified provider event. `POST /api/comms/webhooks/resend` (`DeliveryEventService`)
checks the Svix signature first. The `(provider, provider_event_id)` claim on
`comms.delivery_events` (`ON CONFLICT DO NOTHING`) and every effect share one transaction, so a
replay answers `replayed` and changes nothing (EPI §3.3). The delivery is found by
`(provider, provider_ref)`.

| Event                                      | Effect                                                                                                                                                                                                                                                                                                                                             | Answers       |
| :----------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------ |
| `email.delivered`                          | The delivery is `delivered` (forward only, through `fn_record_delivery_result`).                                                                                                                                                                                                                                                                  | `delivered`   |
| `email.bounced`, `bounce.type = Permanent` | The delivery fails for good (`error = 'hard_bounce'`, `attempts ≥ 5`, never retried, even after `delivered`). The ADDRESS is suppressed for email in every category (`marketing_only = false`, `reason = 'hard_bounce'`, `source_event_id`), widening an unsubscribe or complaint row. The first time, its owner receives the mandatory in-app `account.email_undeliverable`. With no delivery, the same `provider_ref` finds a calendar guest's `scheduling.guest_mail` row (Decision #391 (o)): it fails (`failed_at`, the host's "Email not delivered"), and its seat names the address when the event gives no recipient. | `hard_bounce` |
| `email.complained`                         | The address is suppressed for Marketing only (`reason = 'complaint'`), unless a row already covers it: a complaint is not a bounce.                                                                                                                                                                                                              | `complaint`   |
| `email.failed`, `email.suppressed`         | The delivery fails (the provider refused or skipped the send).                                                                                                                                                                                                                                                                                    | `failed`      |
| anything else                              | Recorded only (a `Temporary` bounce, `delivery_delayed`, `sent`, `opened`).                                                                                                                                                                                                                                                                      | `recorded`    |

The owner is the delivery's person, or else the account holding the address verified. The event row
keeps no payload beyond the bounce kind; the address is stored only on the suppression row.
`SECURITY DEFINER`, `search_path = ''`; service role only.

#### `comms.fn_unsubscribe_marketing(p_user uuid) → text`

The account's one-click marketing unsubscribe (`POST /api/comms/unsubscribe`, after
`MarketingUnsubscribeService` verifies the signed link). It first turns the person's Marketing email
switch off (`comms.notification_category_prefs`, `marketing.email = false`, for an account that still
exists, whatever its address; Decision #627), so Settings → Notifications shows what the click did.
Then it suppresses their primary verified address for email, Marketing only
(`reason = 'unsubscribe'`), so security and money mail still reaches it. Answers `unsubscribed`,
`already` (an active row covers it) or `no_address` (the switch is still turned off). Service role
only.

**Lifting.** A hard bounce is lifted only by the owner confirming the address again: Settings →
Account's **Confirm again** re-issues a token for a verified but undeliverable address
(`security.issue_email_verification`), and `org.confirm_user_email` lifts it
(`lifted_reason = 'reverified'`). An unsubscribe or a complaint is never lifted by re-verifying.
Changing the primary address leaves the old address's row in place. Turning Marketing email back on
in Settings → Notifications lifts an unsubscribe on the primary verified address
(`comms.tg_lift_marketing_unsubscribe`, below; `lifted_reason = 'resubscribed'`); a complaint stays.

#### `comms.tg_lift_marketing_unsubscribe()` — trigger

`AFTER INSERT OR UPDATE OF email ON comms.notification_category_prefs`, only when the row is
`marketing` and leaves `email` true (`trg_notification_category_prefs_marketing_resubscribe`,
`00001840`; PRD-E16, Decision #627). The person, signed in, has just asked for Marketing again, so an
active `reason = 'unsubscribe'`, `marketing_only` row on their primary verified address is lifted
(`lifted_at`, `lifted_reason = 'resubscribed'`; kept, never deleted), under the per-address lock every
suppression writer takes. A complaint (made at the mailbox provider), a hard bounce (only **Confirm
again** lifts it) and an unsubscribe on any other address stay. A master toggle writes `NULL` into
every category, so it never fires this: Marketing is opt-in (Decision #492). `SECURITY DEFINER`,
`search_path = ''`; no client grant (a trigger function).

Probe: `supabase/probes/email_bounce.sql` (rolled back).

---

## Messaging helpers (pre-existing)

| Function                                   | Migration | Purpose                                   |
| :----------------------------------------- | :-------- | :---------------------------------------- |
| `comms.can_access_scope(p_project_id uuid, p_stage_id uuid, p_visibility text, p_team_id uuid DEFAULT NULL)` | 0311      | Private-channel scope check. A stage scope needs `projects.has_stage_access` first. `business_private`: review authority (`projects.can_review_project`). `team_private`: an active member of `p_team_id` while that team holds a seat on the stage outside `released` / `cancelled` / `declined` — one team's room, so another team or a solo freelancer on the stage never reads it, and no team means nobody (Decision #561). `EXECUTE` to `authenticated`. |
| `comms.has_channel_access(uuid)`           | 0311      | Channel membership predicate used by RLS. Resolves the room's project, stage, scope and `team_id` and asks `can_access_scope`. |
| `comms.get_stage_channels(uuid)`           | 0311      | Channels visible for a stage. Opens the stage's `stage_all` room and calls `open_private_rooms` (the lazy path for anything older than its triggers); skips an archived stage or room and never provisions a Session's stage rooms (Decision #163). Each row's `accessible` passes the room's `team_id`. |
| `comms.open_private_rooms(p_stage_id uuid) → void` | CH2 | `SECURITY DEFINER`, `search_path = ''`, no caller grant (#477). Opens one `team_private` room per team holding an `assigned` / `accepted` seat on the stage and, when the project's client is a business, one `business_private` room, `INSERT … ON CONFLICT DO NOTHING` on `uq_project_channels_private_room`. Nothing for an archived stage, a Session or a Task. Decision #561. |
| `comms.trg_open_private_rooms()` | CH2 | The trigger body (00001820): `trg_stage_assignments_open_rooms` (AFTER INSERT OR UPDATE OF status, a team seat going live), `trg_project_stages_open_rooms` (AFTER INSERT), `trg_projects_open_business_rooms` (AFTER UPDATE OF `client_business_id` to a business), each calling `open_private_rooms` in the same transaction. Probe: `supabase/probes/private_rooms.sql`. |
| `comms.get_or_create_project_channel(...)` | 0112      | Idempotent project-channel provisioning.  |
| `comms.get_or_create_dm_thread(target_user_id, p_subject_listing DEFAULT NULL)` | 0113      | Idempotent DM-thread provisioning. Excludes `group` threads since Decision #102 — a group holding both people is not their DM. With `p_subject_listing` (Decision #217(g)) the listing must be PUBLISHED and owned by the recipient (`22023` otherwise); a thread this call opens is a `service_inquiry` with that `subject_listing_id`, an existing inquiry without a subject gains it, and a thread already under way keeps its kind (one record per pair). Takes the pair lock (`comms.fn_lock_dm_pair`, CAS M5) before the lookup, so two first messages racing each other find one thread instead of minting two; refuses `42501` with no acting user and `22023 recipient: invalid` for oneself (a self-DM would be one participant row twice, which `dm_participants_thread_user_key` refuses). An existing thread the caller had deleted for themselves (`comms.set_dm_deleted`) comes back for the caller only: opening it again is their own act (COMMS MS5, Decision #595). The pair's thread is its oldest `dm` / `service_inquiry`, ties broken by id. A pair with a block between them and no thread yet is refused `PB403` (`message`, Decision #749); their existing thread still opens, to be read, and `comms.trg_dm_block_shield` refuses a new message in it. A Contact (`p_subject_listing`) that reuses the pair's thread re-arms its marketplace window when the two are not connected (`comms.fn_rearm_dm_window`, T&S P2b); a plain call never does, and a thread this call opens is armed as its people join (`comms.tg_arm_dm_window`). **Returns `jsonb` `{ thread_id, thread_ref }`** (Decision #339, ruling N1): the thread and its `cht-` address, so a caller builds the conversation's URL without a second read. Zod: `OpenedDmThreadSchema`; the backend reads it through `openedThreadId` (`services/messaging/live-writes.ts`). |

## Who reads which DM messages (`00001300`, PRD-C33, Decision #509)

Being in a thread is not the same as reading all of it. Someone added to a **group** reads its
messages from their own `dm_participants.joined_at`, never what was said before they arrived (owner
ruling, Decision #482 (b); PRODUCT_SPEC §Messaging 2.E). An entity channel keeps its whole history
for a member who joins it, and a DM or a service inquiry holds only its two founding people (#482
(a)).

### `comms.dm_readable_from(p_thread_id uuid) → timestamptz`

The earliest `created_at` the caller may read in the thread: their own `joined_at` in a `group`,
`-infinity` in a `dm`, `service_inquiry` or `entity_channel`, and `NULL` when they are not an
undeleted participant. So `created_at >= comms.dm_readable_from(thread_id)` is the whole DM read
predicate: a comparison with `NULL` is never true, so a non-member reads nothing without a second
membership call. A message written at the instant someone joins is theirs (`>=`; `now()` is the
transaction's start, so the two can be equal). The founders of a group (`create_group_thread`), and
the pair of a DM that a newcomer turns into one, joined when the thread was minted, so they read it
whole; a member restored by `add_dm_thread_members` keeps their first `joined_at`. It is
`SECURITY DEFINER`, `STABLE`, `search_path = ''`, with `EXECUTE` to `authenticated` only
(`00002510`), because the read policies on `dm_messages`, `message_attachments`, `channel_files`
and the `messages` storage bucket call it as the invoking role ([Policies.md](Policies.md)).

### `comms.can_read_message(p_message_table text, p_message_id uuid) → boolean`

The one predicate behind reactions, pins, favourites and `files.fn_can_read`'s message-attachment
arm. A project message: `comms.has_channel_access` on its room. A DM message: undeleted, and
`created_at >= comms.dm_readable_from(thread_id)`, so a group newcomer can neither see nor add a
reaction, pin or favourite on a message from before they joined, nor open a file attached to one.
Until PRD-C33 the DM arm asked `comms.is_dm_participant` alone. `SECURITY DEFINER`, so the
interaction tables' policies never re-enter the message tables' own.

Verified by `supabase/probes/dm_newcomer_history.sql`: before the change, a newcomer added to a
group read its earlier messages, their reactions and pins, their attachment rows, Files entries,
files and stored bytes, a reply's quoted original and the inbox preview, and could react to, unpin
and favourite them (17 failures). After it, all of that starts at their joining; the founders, a
restored member, the pair of a DM turned group, and every member of the seeded entity channels
(synced in after their channels' messages) read their threads whole.

## Group conversations (`00001300`, Decision #102)

Both are `SECURITY DEFINER` with `search_path = public, comms, org, auth`, `EXECUTE` granted to
`authenticated` only (`REVOKE … FROM public, anon` in `00002510`), and both refuse a `NULL`
`auth.uid()` explicitly. They exist because `comms.dm_threads` / `comms.dm_participants` carry no
client `INSERT` policy on purpose (`00002012`): who may open a thread and who may be put into one is
decided **here**, once, exactly as `comms.get_or_create_dm_thread` already decides it for a DM. A
client `INSERT` policy on `dm_participants` would have to admit "a participant may add a row for
somebody else", which is the shape that lets anyone be added to anything.

### `comms.create_group_thread(p_title text, p_member_ids uuid[]) → uuid`

Mints a `kind = 'group'` thread containing the caller plus the given people in one transaction.
Members are de-duplicated, the caller is never listed twice, and an id naming no `org.users_public`
row is **dropped** rather than left to fail the FK — the picker offers only real people, so a
phantom id is a stale client, not a request. A blank/whitespace title is stored as `NULL` (a group
may be unnamed; the inbox titles it after its members). Raises `22023` when fewer than one other
person survives resolution. Once its members are seated, a name the surface mask would change is
refused (a financial detail in any phase, a contact detail while the group is protected): `22023` with
HINT `protected_copy` and the categories the mask took in DETAIL (§Protected surfaces, T&S P2c;
Decision #742 (a)).

### `comms.set_group_photo(p_thread_id uuid, p_file_id uuid) → jsonb`

Sets — or, with `NULL`, clears — a **group** thread's `photo_file_id`. Also an **entity channel's** (Decision #308), where only the channel's creator or a `manage_settings` holder may (`comms.fn_can_manage_entity_channel`; `42501 channel:` otherwise) — a channel's image is part of its identity, edited with its name. `SECURITY DEFINER`,
`search_path = ''`, `EXECUTE` to `authenticated` only. Any undeleted participant may (a group's
picture is shared furniture, like its name). Refuses `42501` for a stranger, `22023` for a thread that
is not `kind = 'group'`, and `22023` unless the file is a processed public rendition the CALLER owns
(`purpose = 'avatar'`, `bucket_id = 'avatars'`, `visibility = 'public'`, `status = 'uploaded'`, not
deleted) — the same proof `org.set_profile_avatar` demands, so a client cannot point a thread at
somebody else's file. The photo it replaces is soft-deleted. Returns `{ ok, file_id, previous }`.
The rendition itself is cut server-side from the caller's library still
(`packages/backend/services/messaging/live-group-photo.ts`, reusing `writeRendition` from
`packages/backend/services/media/showcase-rendition.ts`).

**Verified by execution** inside `BEGIN … ROLLBACK` as real roles: a member sets their own file and
replaces it (previous soft-deleted); another member clears it; somebody else's file, a DM and a
stranger are each refused; `anon` holds no `EXECUTE`.

### `comms.add_dm_thread_members(p_thread_id uuid, p_member_ids uuid[]) → integer`

Adds people to a thread the caller is an **undeleted participant** of (`comms.is_dm_participant`),
returning how many were actually added. Already-present members are skipped; a member who had
soft-deleted the conversation for themselves is **restored** (`deleted_at = NULL`) and counted —
being added back by somebody is the one event that should bring a conversation back into a person's
inbox. A restored member keeps their first `joined_at`, so they read the group from when they first
joined; a newly added one reads it from now (`comms.dm_readable_from`, PRD-C33). A plain `dm` thread
that ends up with more than two participants is flipped to `group`. Raises `42501` ("Not a
participant of this conversation") for a stranger, and `22023` for an entity channel (its people are
its workspace's) and for a **`service_inquiry`** ("An inquiry is only between its buyer and its
seller. Start a group to bring someone else in.", PRD-C27, Decision #482). An inquiry cannot become
a group, which carries no listing (`ck_dm_threads_subject_inquiry`), and before #482 it was widened
in place: a `service_inquiry` with three people, which the pair lookups in `get_or_create_dm_thread`
/ `send_request_message` (and the TypeScript `findExistingDmThread`, `pairThread`) — all joined on
two people only — then returned for ANY two of its members. So a stranger who opened an inquiry on a
seller's listing and added C read every later "message this person" and hiring request between the
seller and C. Since #482 every `dm` and `service_inquiry` holds exactly its pair, the invariant
those lookups rely on. `SECURITY DEFINER`, `search_path = ''` (was `public, comms, org, auth`). The
backend maps the refusal to `422` (`INQUIRY_CLOSED_MESSAGE`, `live-conversation-writes.ts`); the
fixture path refuses in the same words and no longer offers Add members on an inquiry
(`canAddMembers`). Verified by `supabase/probes/dm_pair_isolation.sql`: seven failures before the
fix (the widen accepted, the request and both "message this person" doors landing in the stranger's
inquiry, the newcomer reading its history, a three-person inquiry), green after, with a DM still
becoming a group that no pair lookup returns.

**Verified by execution** against the local Postgres (inside `BEGIN … ROLLBACK`, then applied): a
named group with three participants; a blank title → `NULL`; the DM lookup no longer returning the
group that holds both people, and idempotent; a third person converting a DM to a group with a
repeat adding nobody; a self-deletion restored; a phantom uuid dropped; a stranger refused; `anon`
holding no `EXECUTE` on either.

## Inbox folders, hiring requests & the DM contact filter (`00001300` / `00001840`, Decision #128)

The folder is a column of the PARTICIPANT row (`comms.dm_participants.inbox_folder`, see Tables),
so these doors write only the caller's own row — or, for a request, file both rows once, when the
request opens the thread. The TypeScript twins of both rules are `folderAfterSend` /
`requestRouting` in `packages/types/messaging/folders.ts`, pinned to this SQL by
`folders.test.ts`.

### `comms.set_dm_inbox_folder(p_thread_id uuid, p_folder text) → text`

`SECURITY DEFINER`, `EXECUTE` to `authenticated`. Moves the caller's own undeleted participant row
to `primary` / `requests` / `archived` and returns the folder. Raises `42501` for a caller who is
not a participant (or not signed in) and `22023 'folder: not_a_folder'` for anything else.

### `comms.send_request_message(p_recipient uuid, p_body text, p_project_id uuid) → jsonb`

`SECURITY DEFINER`, `EXECUTE` to `authenticated`. Posts a hiring request's opening message — an
invitation's intro or an application's cover note — into the pair's DM. It refuses (`42501`) unless
an OPEN invitation or a PENDING application on `p_project_id` stands between the caller and the
recipient, so it cannot be used to cold-message anybody; the body is required and at most 4,000
characters. It finds the pair's non-group thread or creates one — under the same pair lock as
`get_or_create_dm_thread` (CAS M5), so the two doors cannot each mint a thread — restores a participant row the
recipient had deleted, and — only when the request OPENS the thread (created, empty, or restored
from the recipient's deletion) — files it: the recipient's row in `requests` unless the two follow
each other (`org.profile_follows` both ways), the sender's in `primary`. An existing conversation is
never re-filed. The message is inserted with `project_id`, so the contact filter applies to it; the
project stamp keeps it, because a pending invitee or applicant is a party to the project. A request
on the pair's existing thread re-arms its marketplace window when the two are not connected
(`comms.fn_rearm_dm_window`, T&S P2b).
Returns `{ thread_id, thread_ref, message_id, opened, routed_to }` (`thread_ref` is the thread's
`cht-` address, Decision #339 ruling N1).

### `comms.fn_promote_thread_on_reply()` — trigger

`BEFORE INSERT ON comms.dm_messages`. A reply accepts a request: the SENDER's own row moves
`requests → primary`. No other participant's folder is touched, so a requester's follow-ups can
never pull a thread out of the recipient's Requests, and a reply into an archived thread leaves it
archived. An automatic reply (`auto_response_id` set) is not the person answering and promotes
nothing.

## Auto-replies (`00001300` / `00001840`, Decision #156)

### `comms.tg_dm_auto_reply()` — trigger

`AFTER INSERT ON comms.dm_messages` (`trg_dm_messages_auto_reply`). For a human message in a two-person
thread whose recipient has `auto_responses_enabled`, it posts the recipient's best matching enabled
rule as the recipient, marked with `auto_response_id` and carrying the rule's `message_delta` as its
`body_delta` (Decision #691; the mask trigger below keeps it only while it spells the body). Most specific first: a keyword in the body → a
named service → a pending hiring invitation from the sender (`project_invitation`) → any service
inquiry (the thread is a `service_inquiry` or the message names a service) → a `status` → `any`
(only while the recipient has never replied in the thread). Each rule fires at most once per thread
per 24 hours, only inside its `starts_at`/`ends_at` window, and never in answer to an automatic
message. `product` rules match nothing yet. Best effort: a failure is a `WARNING` and the person's own
message stands. `SECURITY DEFINER`; `REVOKE`d from the client roles (`00002510`).

### `comms.fn_auto_reply_status(p_user, p_status, p_at) → boolean`

Each status is DERIVED, never chosen (Decision #149(C)): `away` — notifications paused
(`notification_prefs.muted_until > p_at`); `busy` — inside an event or blackout on the person's own
schedule (`scheduling.fn_has_conflicting_event` / `fn_is_blacked_out`); `out_of_hours` — a published
schedule with working-hours bands that do not cover `p_at` (`scheduling.fn_band_covers`); `holiday` —
true, the rule's own window having already applied. `REVOKE`d from `PUBLIC`/`anon`/`authenticated`: a
person's availability is theirs (the comms schema does not revoke PUBLIC by default, Decision #151(c)).

### `comms.tg_mask_dm_message_pii()` · `comms.fn_dm_protected_project(thread, sender, project) → uuid` · `comms.fn_dm_is_protected(thread, sender, project) → boolean`

`BEFORE INSERT OR UPDATE OF body, body_delta ON comms.dm_messages` (no client `UPDATE` door exists;
the trigger covers one anyway, with categories sticky as on a stage message). Applies
`comms.mask_pii_financial` in every phase (Decision #683). It applies the whole `comms.mask_pii`,
the same rules as the stage-message filter (PRODUCT_SPEC §3 "Handover"), when
`comms.fn_dm_is_protected` holds (T&S P2b, below). While the thread is pre-engagement it then masks
profanity, as the room filter does (`comms.fn_is_pre_engagement`, "Pre-engagement" below). The
protected phase holds when: the message falls under a protected engagement (`comms.fn_dm_protected_project`: the project
the message names, while it is protected, or else a protected project the sender and the thread's
other participant are both engaged in), or the conversation is inside its marketplace window or a
cooling-off. "Protected" is `projects.fn_dm_engagement_protected`: the stage rooms' own predicate
(`projects.is_protected_phase`), save that a cancelled project lifts once the cooling-off has run
from its cancellation; cancelling never lifts the mask at once (SEC L4 (c)). "Engaged" is
`projects.fn_engaged_projects`: owner, participant, an active member of the client business (SEC
L4 (a)), live assignee or team member,
pending/accepted invitee or applicant). Sets `pii_masked` / `pii_categories`, and — like the stage
filter `comms.tg_mask_message_pii` — sets `body_delta` to `NULL` whenever it rewrites the body: the
Delta spells the unmasked words, and masking it run by run would miss a contact detail split across
formatting runs, so a masked message renders plain. The helper and
`projects.fn_engaged_projects` are executable by NO client role — only the definer trigger reaches
them. `packages/types/comms/pii.ts` is the TypeScript twin; the shared corpus proves the two agree
(`supabase/probes/pii_corpus.sql`, below).

**Verified by execution** inside `BEGIN … ROLLBACK` against the local Postgres as real roles: the
request routing with and without a mutual follow, an existing thread never re-filed, a deleted row
restored and re-filed, the reply promotion for the sender only, the folder door's two refusals, the
cold-message refusal, masking in a protected pair's DM and none in an unrelated one.

## Editing and deleting a message (`00001300` / `00001840`, PROJECTS CH1)

Decision #562 (the owner's rule, 2026-11-24; PRODUCT_SPEC §Messaging, "Editing and deleting a
message"). The author edits within `message_edit_window_minutes` (`00005001`, 15) of sending, any
number of times, and deletes for everyone at any time. Nothing in an archived room or thread changes,
nor in a stage's rooms (every visibility) or the project's General room while a dispute on that stage
is live. These two doors are the only writers of a sent message's words: neither message table has a
client `UPDATE` policy or privilege (`00002012`, `00002520`). Both keep the text they replace in
`comms.message_revisions` first, in the same transaction.

Every door is `SECURITY DEFINER` on `search_path = ''`. SQLSTATEs: `P0002` no such message, or one
the caller cannot read (room access through `comms.has_channel_access`, a thread through
`comms.is_dm_participant`) · `42501` not its author, or signed out · `22023` an empty or
over-8,000-character body · `PM409` already deleted, or a quote card (Decision #522) · `PM410` past the
edit window · `PM423` the room is frozen. The service (`MessagingBackendService.editMessage` /
`deleteMessage`, `live-message-edits.ts`) answers them as 404 · 403 · 422 · 409, in the doors' words.

### `comms.edit_message(p_message_id uuid, p_body text, p_body_delta jsonb DEFAULT NULL) → jsonb`

Granted to `authenticated`. Finds the message by id in either table (`comms.fn_message_for_change`,
locked), checks the window against its `created_at`, drops a Delta that does not spell `p_body` (as
the mask trigger would), and writes nothing for an edit that changes nothing. Otherwise inserts an
`edit` revision of the current words, then sets `body`, `body_delta` and `edited_at`; the
`BEFORE UPDATE OF body` mask trigger re-masks the new words. Returns `{id, body, body_delta,
pii_masked, edited_at, deleted_at}` (`comms.fn_message_change_result`).

### `comms.delete_message(p_message_id uuid) → jsonb`

Granted to `authenticated`. The same checks, no window. Inserts a `delete` revision of the current
words, sets `deleted_at` and empties `body` and `body_delta` (a tombstone no reader sees the words
of), and removes the message's pins (`comms.message_pins`, a toggle table). Attachment links stay as
history; every read drops a deleted message's files. Returns the same shape.

### `comms.message_edit_rules(p_room_id uuid) → jsonb`

Granted to `authenticated`. What a room's reader is told before Edit and Delete are offered:
`{frozen: 'archived' | 'dispute' | null, edit_window_minutes}` for a project room or a thread the
caller reads, else `P0002`. Read with every message page (`permissions.edits`); the doors re-check.

### `comms.get_message_revisions(p_message_id uuid) → TABLE (message_table, action, body, body_delta, pii_masked, authored_at, revised_at, revised_by)`

Granted to `authenticated`, operators only inside (`security.is_admin()`, else `42501`). A message's
whole history: its revisions in order, then its current text (`action = 'current'`) unless it was
deleted.

### Internal (no client grant, `00002510`)

- `comms.fn_message_room_freeze(p_message_table, p_room_id) → text`: `archived`, `dispute` or NULL. A
  dispute's stage is its own (`finance.disputes.stage_id`, a ticket escrow's) or its escrow's
  (`finance.escrows.project_stage_id`); an order-line dispute has neither and freezes nothing.
- `comms.fn_message_edit_window_minutes() → integer`: the dial, 15 when unset. Mirrored in TS as
  `MESSAGE_EDIT_WINDOW_MINUTES` (`packages/types/messaging/message-edits.ts`) under
  `message-edits.contract.test.ts`.
- `comms.fn_message_for_change(p_message_id)`: the doors' shared lookup, lock and checks.
- `comms.fn_message_change_result(p_message_table, p_message_id) → jsonb`: what a door answers.
- `comms.tg_message_revisions_append_only()`: the trigger function behind
  `trg_message_revisions_append_only` (BEFORE UPDATE OR DELETE) and
  `trg_message_revisions_no_truncate` (BEFORE TRUNCATE) on `comms.message_revisions` (`00001840`).
  It refuses every change but one (owner ruling, Decision #616): an account erasure empties `body`
  and `body_delta` and clears `pii_masked` on a revision of the erased person's own message that no
  dispute holds, while `org.fn_erase_messages` has set `org.erasure_subject` to that person for its
  transaction. Any other column, anyone else's message, a held message, a DELETE or a TRUNCATE still
  refuses (`42501`). Probe: `account_erasure_scope.sql` region 6.

The Evidence Vault (`finance.fn_dispute_vault_manifest`, version 2, `database/finance/Functions.md`)
adds each captured room message's revision trail: act, times, author and the SHA-256 of the words,
never the words, which the parties would read. Probe: `supabase/probes/message_edit.sql`.

## The protected-phase contact filter (`00001300` / `00001840`, Decision #147)

Tier 2 — the authoritative tier — of the leakage-prevention pipeline (`SYSTEM_ARCHITECTURE.md`
§Messaging services → Contact & financial leakage prevention; `PRODUCT_SPEC.md` §Messaging 1.A).

### `comms.mask_pii(p_text text) → TABLE (masked text, categories text[])` · `comms.fn_pii_categories(p_text text) → text[]`

The masker every Tier 2 trigger and door calls, and the shared categoriser (T&S P1d; SEC L8, L9):
both `STABLE` `LANGUAGE sql` over `comms.fn_pii_scan`, read no table, know nothing about phases, and
are executable by **no client role** (`00002510`): the database masks, it is not an oracle to test
evasions against. `NULL` or `''` comes back unchanged with `'{}'`; text with no match comes back
**exactly as written**; text with a match comes back normalised with every match replaced.
`fn_pii_categories` answers only the categories (P2a's public-copy refusal reads it).

**Normalisation** (`comms.fn_pii_normalize`), in order: `normalize(…, NFKC)` (full-width digits and
`＠` become ASCII); every format character (`\p{Cf}`: zero-width joiners, bidi marks, the soft hyphen)
stripped; Arabic-Indic digits and the ideographic full stop `。` folded; the vendored confusables
subset (Cyrillic, Greek and Latin lookalikes, `translate`) folded inside any whitespace-delimited token
that carries an ASCII letter, digit or `@`, so a Russian sentence keeps its letters while `pаypal.me`
reads as `paypal.me`; then the `at` / `dot` spellings collapse into an address: a bracketed `(at)` /
`[dot]` always, a spaced `@`, and a spaced `at` only beside a spelled `dot` and a listed top-level
domain (`name at gmail dot com`, `name at company dot co dot uk`) or a listed mail provider
(`name at gmail.com`) — so "the build is at staging.example.com" stays a sentence.

**Passes** (`comms.fn_pii_scan`), in this order, each replacing its matches and appending its category
once. Every pattern is ASCII and spelled out — never a POSIX class, `\s` or `\w`, whose meaning moves
with the locale:

| #  | Category        | Matches                                                                                                                                                                                                                    | Placeholder       |
| :- | :-------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------- |
| 1  | `email`         | `local@domain.tld`                                                                                                                                                                                                         | `[email hidden]`  |
| 2  | `payment_link`  | a link to PayPal, Venmo, Zelle, Revolut, Monzo, Payoneer, Skrill, Patreon, Buy Me a Coffee, Ko-fi, Cash App, Gumroad or TransferWise by its own label on any suffix (`paypal.co.uk`), or `cash.app` · `cash.me` · `wise.com`, with any subdomain, scheme and path | `[link hidden]`   |
| 3  | `contact_link`  | the same for Instagram, Messenger, WhatsApp, Telegram, Facebook, LinkedIn, Snapchat, Calendly, Discord, Twitter, WeChat, TikTok, Signal, Skype, Viber, or `wa.me` · `wa.link` · `t.me` · `m.me` · `fb.me` · `ig.me` · `line.me` · `threads.net` · `x.com` | `[link hidden]`   |
| 4  | `social_handle` | an `@handle` beside its platform's name: "@hannah on instagram", "my ig is @hannah" (two patterns); or, Decision #683, a handle without the `@` right after a platform word and `:` / `=` / "is" (`IG: ahmed.kotwal`, `Twitter: ahmed.k`), the handle marked by a `.`, `_` or digit so "Instagram: reels and stories" stays a sentence | `[handle hidden]` |
| 5  | `handle`        | the same three forms beside a payment service's name ("venmo @hannah", `Venmo: hannah-cole`, `Revolut tag is anna_01`; Decision #683), or a `$cashtag` (`$` + letter + 1+ word characters)                                 | `[handle hidden]` |
| 6  | `crypto`        | an Ethereum `0x` address; a `bc1` / `ltc1` bech32 address; a base58 address (`1` `3` `L` `M` `T` + 25–34) holding a digit and a letter (three patterns)                                                                    | `[wallet hidden]` |
| 7  | `iban`          | two capitals, two digits and 11–30 more, single spaces allowed; the longest leading run of groups that passes ISO 13616 mod-97 (`comms.fn_pii_iban_valid`)                                                                 | `[iban hidden]`   |
| 8  | `bank_account`  | Decision #683, four patterns: a UK sort code beside an 8-digit account number (`01-04-35 32644353`); 6–17 digits after a bank word (bank details, sort code, account number, acc no, routing, `a/c`, IBAN, ABA, BSB), unless they read as a full date; 6–17 digits after "account" / "acct" / "acc"; a SWIFT/BIC code (8 or 11, upper case) after SWIFT or BIC. A bank word alone is never a match, nor a placeholder that names one: the digits right after `[bank details hidden]` or `[iban hidden]` are read afresh (PRD-D25, Decision #750 (E)) | `[bank details hidden]` |
| 9  | `card`          | 13–19 digits with single spaces or hyphens; the longest leading run of groups that passes Luhn (`comms.fn_pii_luhn_valid`), so "4111 1111 1111 1111 12/28" still finds the card                                            | `[card hidden]`   |
| 10 | `phone`         | a run of digits and `space ( ) . / _ -`, optional leading `+` or `(`: without a date written at either end, not a dotted IP, a decimal amount or a range like `15000-20000`, and 9–15 digits once separators are stripped | `[phone hidden]`  |

Order is load-bearing: a link or an address can contain digits a later pass would otherwise read. The
bare words "paypal" and "zelle" are not links; an ISO date (`2026-10-29`) is not a phone, and a
16-digit reference that fails Luhn is neither a card nor a phone (Decision #147 flag (e), closed).
The validating passes go through `comms.fn_pii_mask_pass` and `comms.fn_pii_span` (which part of a
match is the detail: a bank pass masks from the first digit and rejects a full date; a BIC pass masks
only the code). None of the helpers has a client grant.

**Two kinds (Decision #683).** `comms.fn_pii_scan(p_text, p_only text[])` runs only the passes whose
category `p_only` names; the one-argument form runs them all. The categories fall in two kinds,
`PII_FINANCIAL_CATEGORIES` and `PII_CONTACT_CATEGORIES` in `pii.ts`:

- **financial**: `payment_link` · `handle` · `crypto` · `iban` · `bank_account` · `card`. Masked in
  chat in every phase.
- **contact**: `email` · `contact_link` · `social_handle` · `phone`. Masked only while the
  conversation is protected.

### `comms.mask_pii_financial(p_text text) → TABLE (masked text, categories text[])`

The financial kind only: what both message triggers mask outside the protected phase, because chat
never unlocks a bank or payment detail. `STABLE` `LANGUAGE sql`, no client grant. Its twin is
`maskPii(text, PII_FINANCIAL_CATEGORIES)`, held to it by the same corpus (`pii_corpus.sql`).

### `comms.mask_profanity(p_text text, OUT masked text, OUT words integer)`

The pre-engagement profanity mask (Decision #683), the twin of
`packages/types/comms/profanity.ts#maskProfanity`. `IMMUTABLE` plpgsql, no client grant; the word list
is spelled in the function. It takes every token, a run of ASCII letters, digits and `@ $ ! |`, without
its trailing `!` / `|`. It folds the token: lower case, the leet table `@431!|0$57` → `aaeiiiosst`,
every run of one letter to one. A folded token that matches the list whole is masked: its first
character stays as written and the rest become `*`. Lengths, punctuation and other words never change,
so `Scunthorpe` and `assess` pass. A masked text masks to itself. The shared corpus is
`profanity.fixtures.ts`, run here by `pii_corpus.sql`.

### `comms.fn_delta_respell(p_delta jsonb, p_text text) → jsonb`

`IMMUTABLE`, no client grant. A Delta respelt over a text of the length it spells: each op keeps its
marks and takes the next `length(insert)` characters of `p_text`. The profanity mask keeps every
length, so a message it masks keeps its formatting; a PII placeholder changes the length and drops
the Delta instead. `NULL` for a `NULL` Delta and for a length it does not spell. The TS twin is
`respellRuns` (`outbound.ts`), which also counts in code points.

**One corpus, two implementations.** `packages/types/comms/pii.ts` (`maskPii`, `piiCategories`) is the
TypeScript twin and Tier 1's categoriser, holding the same patterns character for character.
`packages/types/comms/pii.fixtures.ts` is the one corpus: `pii.test.ts` and `pii-detect.test.ts` run it
in TypeScript, and `supabase/probes/pii_corpus.sql`, generated from it by `npm run pii:probe`,
requires this function to answer every case exactly as `maskPii` does — so Tier 2 masks every case
Tier 1 refuses and leaves every negative case alone. `pii.contract.test.ts` fails while the committed
probe differs from the generator's output.

### `comms.fn_send_is_protected(p_kind text, p_container uuid, p_project uuid DEFAULT NULL) → boolean` — Tier 1's phase question

`SECURITY DEFINER`, `STABLE`, `search_path = ''`, granted to `authenticated` (T&S P1d). The send
doors' pre-filter (`packages/backend/services/messaging/send-screen.ts`) refuses a contact detail
only where Tier 2 would mask it, and never derives the phase itself: it asks here, and only when the
text carries a detail. Answers for `auth.uid()` only, and only about a conversation the caller may
send into:

| `p_kind`  | `p_container`                                                              | Protected when                                                                                                                                                                                       |
| :-------- | :------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `room`    | a `comms.project_channels` id the caller can see (`comms.has_channel_access`) | `projects.is_protected_phase(channel's project)`, `comms.tg_mask_message_pii`'s own question                                                                                                          |
| `thread`  | a `comms.dm_threads` id the caller is an undeleted participant of          | `comms.fn_dm_is_protected(thread, caller, comms.fn_dm_bound_project(thread, caller, p_project))`: an engagement on the project `tg_bind_dm_project` would file the message under, the conversation's marketplace window, or a cooling-off, as `tg_mask_dm_message_pii` reads it (T&S P2b) |
| `request` | the project a hiring request is about                                       | `projects.is_protected_phase(project)`: the request row's note and the opening DM are both masked then. That predicate is already a client RPC, so this kind reveals nothing new                       |

A conversation the caller cannot reach (or a signed-out caller) is `42501`; an unknown kind `22023`.
T&S P2b widened the DM predicate (`comms.fn_dm_is_protected`); no caller changed. Probe:
`supabase/probes/pii_send_door.sql`. Since Decision #683 the door asks this only for a contact detail:
a financial detail is refused in every phase without asking.

### Pre-engagement (Decision #683)

A conversation is **pre-engagement** while it is not yet a collaboration: the sender and someone in it
are not connected (`comms.fn_dm_pair_connected`: a shared team, business or enterprise, a completed
project, or a mutual follow older than the marketplace window) and have never had an escrow on a
project both are party to. Profanity is masked then; from the first escrow between them it is not.
"Escrow" is any `finance.escrows` row in any status, as `comms.fn_dm_window_open` reads funding. Every
function below is `SECURITY DEFINER`, `STABLE`, `search_path = ''`.

- `comms.fn_project_ever_funded(p_project_id) → boolean`: has the project ever had an escrow on one
  of its stages. Internal.
- `comms.fn_pair_ever_funded(p_a, p_b) → boolean`: has an escrow ever been held on a project both
  are party to (`projects.fn_engaged_projects`). Internal.
- `comms.fn_project_people(p_project_id) → TABLE (user_id)`: `projects.fn_engaged_projects` turned
  around. It returns the owner and client, the client business's owner and active members,
  freelancer participants and the owners and active members of business participants, live stage
  assignees and assigned teams' active members, and pending or accepted invitees and applicants.
  Internal.
- `comms.fn_is_pre_engagement(p_kind, p_container, p_sender) → boolean`: THE predicate, read by both
  mask triggers. `'room'` means the channel's project is not personal, has never had an escrow, and
  is shared with someone the sender is not connected to. `'thread'` means the conversation (never an
  entity channel) holds someone the sender is not connected to and has never had an escrow with. Any
  other kind is `22023`. Internal.
- `comms.fn_send_is_pre_engagement(p_kind text, p_container uuid) → boolean`: the send door's
  question, granted to `authenticated`. It answers for `auth.uid()` about a room it can see or a
  thread it is in, refusing as `fn_send_is_protected` does (`42501`, `22023`). The door
  (`send-screen.ts#maskSendProfanity`) asks it before masking. While `HOSTED_MODERATION_LIVE` is on,
  it asks before sending a message's text to Sightengine's rules mode, which only a pre-engagement
  message may be. A hiring request's intro has no kind of its own: it reaches the other person as
  the pair's opening DM, which the thread mask covers. The pre-hire attachment screen
  (`attachment-screen.ts#threadScreenScope`, Decision #684) asks it too: before a hire a message's
  pictures and videos are screened for explicit media, and on a first contact for suggestive media.
- `comms.fn_send_reaches_minor(p_kind text, p_container uuid) → boolean`: the send door's minor
  question, granted to `authenticated`: whether somebody in the room or thread who is not provably
  18 (`org.fn_is_minor`, failing closed) would see the message, the caller included. Same access
  check and refusals as `fn_send_is_pre_engagement`; it names nobody. While it holds, the attachment
  screen runs both tiers in every phase and every kind of conversation, a project room and an entity
  channel too (Decision #684: explicit or suggestive media is never shown to a minor). Probe:
  `supabase/probes/minor_media_scope.sql`.

Probes: `supabase/probes/pre_engagement_mask.sql` (the triggers, end to end) and `pii_corpus.sql`
(the twins, the grants and the respeller).

### `comms.tg_mask_message_pii()` — trigger

`BEFORE INSERT OR UPDATE OF body, body_delta ON comms.project_messages` (`trg_mask_message_pii`),
`SECURITY DEFINER`. An edit is masked like an insert (the sender's column grant reaches `body`), and
an edit's categories are added to the row's, never replacing them. Phase check:
resolves the channel's `project_id` from `comms.project_channels` and masks with `comms.mask_pii`
while `projects.is_protected_phase(project)` holds. Once `projects.projects.handover_unlocked_at` is
set (the final stage settling through `projects.approve_stage`, or
`projects.tg_project_handover_on_complete` on a force-completion), or with no project, it masks with
`comms.mask_pii_financial`: financial details are masked in every phase (Decision #683).
`is_protected_phase` defaults to **true** for an unknown id, so a missing project fails toward
masking. Then, while `comms.fn_is_pre_engagement('room', channel, sender)` holds, it applies
`comms.mask_profanity` and respells the Delta over it (`comms.fn_delta_respell`). The DM equivalent
is `comms.tg_mask_dm_message_pii` above, which resolves the phase through
`comms.fn_dm_is_protected` and asks `fn_is_pre_engagement('thread', …)`.

### `comms.fn_delta_text(p_delta jsonb) → text` — Delta agreement (SEC L2)

`IMMUTABLE`, `search_path = ''`, no client `EXECUTE` (the comms schema-wide revoke). The plain text a
stored Delta spells — its `ops` runs' `insert`s joined in order, the SQL twin of `messageDeltaText`
(`packages/types/projects/message-rich.ts`) — or `NULL` for anything that is not the normalised
shape `MessageDeltaSchema` admits: an `{ ops }` envelope and nothing else, each op an object with a
string `insert` and at most an `attributes` object of the four marks set to `true`.

Both mask triggers run it FIRST, on every write and in every phase: a `body_delta` beside an empty
body, or one whose text is not exactly `body`, is set to `NULL`. Before this, the mask read only
`body` and returned early on an empty one, so `body: "hi"` beside a Delta spelling a phone number
was stored verbatim and readable over PostgREST and realtime (Delta smuggling). Strict shape on
purpose: a key the renderer ignores is still stored and readable. Every writer already sends an
agreeing Delta and every read drops a disagreeing one, so the only Delta this removes is one no
reader would render.

**Masking contract (both triggers).** On any category hit, in one row write:

- `body` := the masked text — the original words are never stored;
- `body_delta` := `NULL` — the Delta spells the original, so the message renders plain;
- `pii_masked` := `true`, `pii_categories` := the categories in pass order.

No hit → the row is stored exactly as sent with `pii_masked = false`. The triggers never raise: a
protected-phase message is masked, not refused. Masking is one-way; nothing restores the original,
and the Projective Unlock does not unmask rows written before it.

**Other callers.** `projects.invite_to_project`, `projects.apply_to_project` and
`projects.redeem_invite_link` pass a request's free-text message through `comms.mask_pii` while the
project is protected, before it is stored on the request row or quoted in the owner's
notification.

**Edits are masked.** Both triggers fire `BEFORE INSERT OR UPDATE OF body, body_delta`, and the only
writers of a sent message's words are `comms.edit_message` and `comms.delete_message` (PROJECTS CH1):
no client holds `UPDATE` on either message table, so neither a body nor `pii_masked` can be rewritten
behind the mask. Decision #147 flag (c) is closed (Decision #562).

## Protected surfaces (`00001300` / `00001820`–`00001860`, T&S P2c, Decision #742)

Beside messages, every text one side of a protected engagement writes for the other to read is masked
while the phase holds (PRODUCT_SPEC §Messaging 1.A: Tier 2 is the floor; SEC L7; Decision #340, ruling
T2), and its financial details in every phase, the Unlock included, as a message's are (Decision #742
(a), the owner's ruling of 2026-12-11 extending #683's "Financial always, contact unlocks" beyond chat).
Outside the phase a contact detail is stored as written. A text masked inside it stays masked after the
Unlock, as a message's does: the stored text is what was masked. Since PRD-D19 and PRD-D21 (Decision
#750) the text around the engagement is a surface too: an entry on someone's own schedule once a
counterparty is seated on it, the terms, a service's brief, an application, an invitation, a sale
request, a status change, an entry's notes, and a quote or a discovery call between
a buyer and a seller. One `BEFORE` trigger per table runs `comms.tg_mask_protected_surface()`:

| Surface | Columns masked | Trigger (`BEFORE INSERT OR UPDATE OF` them) | Asked about | Tier 3 kind |
| :------ | :------------- | :------------------------------------------ | :---------- | :---------- |
| A group conversation's name | `comms.dm_threads.title` of a `group` (never an `entity_channel`) | `trg_dm_threads_mask_protected` (`00001840`), asked again by `trg_dm_participants_mask_title` once members are seated | the thread, its creator (`comms.fn_dm_is_protected`) | `conversation` |
| A ticket | `title`, `text_description`, `due_date_proposed_note`, every string of `description` and `tasks` | `trg_ticket_mask_protected` (`00001850`) | its project | `ticket` |
| A submission and its review | `title`, `notes`, `description`; `feedback` | `trg_submission_mask_protected` (`00001820`) | its stage's project | `stage_submission`; `submission_feedback` (two writers, queued apart) |
| A revision request | `reason` | `trg_revision_request_mask_protected` (`00001820`) | its stage's project | `revision_request` |
| A cohort sitting | `projects.session_events.title` | `trg_session_event_mask_protected` (`00001820`) | its cohort's project | none: its calendar entry is queued |
| A calendar entry | `scheduling.events.title`, `description` (markup), `location` | `trg_event_mask_protected` (`00001860`, also on `project_id`, `channel_id`), asked again by `trg_event_seat_mask_entry` when a seat is taken | `comms.fn_event_mask_scope`: an engagement's entry (`project_id`, else its room's) as its project; one on someone's own schedule as its writer and everyone on it are (PRD-D19) | `scheduling_event` |
| A seat's note, a proposed time's note, the history line that repeats one | `scheduling.event_attendees.note`, `reschedule_proposals.note`, `event_history.detail` | `trg_event_attendee_note_mask`, `trg_reschedule_proposal_note_mask`, `trg_event_history_detail_mask` (`00001860`, when set) | its entry, for its writer (`comms.fn_event_mask_scope`) | none |
| A status change | `projects.project_status_history.reason` | `trg_status_history_mask_protected` (`00001820`) | its project | none |
| The terms | `projects.project_terms.contract_addendum` | `trg_project_terms_mask_protected` (`00001820`) | its project | none |
| A service's brief | `projects.service_instantiations.brief`, every string of `intake_answers` | `trg_service_instantiation_mask_protected` (`00001820`) | its project | none |
| An application | `projects.project_applications.message` | `trg_application_mask_protected` (`00001820`; every door, `apply_to_seat` included) | its project | none |
| An invitation | `projects.project_invitations.message`, every string of `answers` | `trg_project_invitations_mask_message` (`projects.tg_mask_invitation_message`, `00001135`) | its project | none |
| A sale request | `catalogue.sale_requests.title`, `note`, `scope_note`, `decision_note` | `trg_sale_request_mask_protected` (`00001820`) | its project | none |
| A quote and its offer | `marketplace.quote_requests.scope`, `timeline`, `decline_reason`, every string of `answers`; `quote_offers.scope` and each `deliverables` line (an offer is written once) | `trg_quote_requests_mask_protected`, `trg_quote_offers_mask_protected` (`00001840`; an offer's runs before `trg_quote_offers_stamp`, so its terms are hashed as masked) | its buyer and seller as a marketplace pair (`comms.fn_pair_mask_scope(…, true)`) | none |
| A discovery call | `scheduling.discovery_calls.agenda`, `cancellation_reason` | `trg_discovery_call_mask_protected` (`00001860`) | its requester and host as a marketplace pair | none |

Not here: an entity channel (a team's own room is no engagement; a topic and an emoji exist only on
one), reactions (COMMS MS5, #595), public copy (refused, never masked: T&S P2a, Decision #634; since
PRD-D21 a brief's stages, staffing roles, open seats and budget notes, a cohort's name and its
curriculum too, Decision #750 (C)) and a personal project (Decision #192): nobody else reads them, so
not even a financial detail is masked there. The engagement text left as written on purpose (a
dispute's statements, a buyer's own order, closed-list reasons, provider data, server-written fields)
is argued column by column in Decision #750 (D).

### `comms.fn_surface_is_protected(p_project uuid, p_thread uuid, p_actor uuid, p_reader uuid DEFAULT NULL) → boolean` · `comms.fn_surface_mask_scope(p_project, p_thread, p_actor, p_reader) → text` · `comms.fn_mask_scoped(p_text, p_scope) → TABLE (masked text, categories text[])` · `comms.fn_mask_protected(p_project, p_thread, p_actor, p_text) → text`

The one predicate. A conversation answers as its messages do (`comms.fn_dm_is_protected(thread,
actor, project)`, T&S P2b), and an entity channel never; a project as its stage rooms do
(`projects.is_protected_phase`: only the Unlock ends it), except a personal project. Naming neither,
text `p_actor` writes for one reader, `p_reader`, answers as that pair does (PRD-D19, below); naming
none of them, `false`.

`comms.fn_surface_mask_scope` is what Tier 2 masks there (Decision #742 (a)): `all` while the predicate
holds; `financial` on any other surface a counterparty reads, in every phase (a conversation that is
not an entity channel, one not yet stored included, and a project that is not personal); `none`
otherwise. `comms.fn_mask_scoped` masks a text as a scope says: `comms.mask_pii` for `all`,
`comms.mask_pii_financial` for `financial`, the text exactly as written for `none`, with the
categories that fired. `comms.fn_mask_protected` is the masker the work order names: `p_text` masked
as its surface's scope says. Each is `search_path = ''` and internal; the predicate and the scope are
`SECURITY DEFINER`.

### The pair: `comms.fn_pair_is_protected(p_a uuid, p_b uuid) → boolean` · `comms.fn_pair_mask_scope(p_actor uuid, p_reader uuid, p_marketplace boolean DEFAULT false) → text`

Text one person writes for another outside any one engagement's surfaces (an entry on their own
schedule, a quote, a discovery call; PRD-D19, PRD-D21, Decision #750) asks about the two of them.
`comms.fn_pair_is_protected` reads P2b's three arms for the pair, as a conversation between the two
alone would: a protected engagement both are party to (`projects.fn_dm_engagement_protected` over
`projects.fn_engaged_projects`, never a personal project); a cooling-off one of them owes the other's
project (`projects.fn_cooling_off_projects`); or, when they were never connected
(`comms.fn_dm_pair_connected`), a conversation both are in that is inside its marketplace window
(`comms.fn_dm_window_open`). `comms.fn_pair_mask_scope` answers `all` while that holds, and for a
marketplace act (`p_marketplace`: a quote, its offer, a discovery call) whenever the two were never
connected, since such an act is what opens their window (T&S P2b, #622 (C)); `financial` while they
are counterparties anywhere (a project that is not personal, a conversation that is not an entity
channel), as #683 masks their messages; `none` otherwise, and for one person. Both are
`STABLE SECURITY DEFINER`, `search_path = ''` and internal.

### `comms.fn_event_mask_scope(p_event scheduling.events, p_writer uuid) → text` · `comms.fn_masked(p_text text, p_scope text, p_max integer DEFAULT NULL) → text`

`comms.fn_event_mask_scope` is what a calendar entry's text is masked as, for its writer: an
engagement's entry (its `project_id`, else its room's project) as that project's surfaces are; an
entry on someone's own schedule as the widest `comms.fn_pair_mask_scope` between `p_writer` and
everyone else on it, its host (who wrote it, else its schedule's person) and each person seated (an
archived seat is not). With nobody else on it, `none`: the entry is asked again once a seat is taken
(`comms.tg_event_seat_mask_entry`, below). It covers the entry's title, agenda and location, a seat's
note, a proposed time's note and the history line that repeats one. `comms.fn_masked` is
`comms.fn_mask_scoped`'s text alone, cut to `p_max` characters where its column holds no more (a
placeholder can be longer than what it hides). Both internal.

### `comms.tg_mask_protected_surface()` — trigger

`SECURITY DEFINER`, one body branched on `TG_TABLE_NAME`. It resolves the project (a stage's, a
cohort's, an entry's room's), asks the scope once (`comms.fn_surface_mask_scope`; `none` leaves the row
as written), and masks what the scope says:

- **Plain text** through `comms.fn_mask_scoped`.
- **Markup** (a ticket description's `html`, an entry's agenda) through
  `comms.fn_mask_markup(p_html, p_scope) → text`: masked as stored, which reaches a detail written whole, in
  the text or in a link's address. When what the markup shows (`comms.fn_markup_shown_text`: a
  block's end read as a line break, tags removed, character references decoded, P2a's
  `security.fn_public_copy_text`) or a link it carries still holds a category, such as a number split
  across formatting runs, its formatting cannot be kept. It becomes its shown text, masked and
  escaped, one `<p>` a line.
- **JSON** (a ticket's `description` and `tasks`) through `comms.fn_mask_jsonb(p_value, p_key, p_scope)`: every
  string at any depth, its keys and shape kept, an `html` string as markup, except the strings under
  an identifier key (`comms.fn_jsonb_is_identifier`: `id`, `…_id`, `…Id`, a list of them, `…_by`,
  `…By`). Those are looked up, never shown (a checklist resolves `completed_by` to faces), and a
  random UUID reads as a phone number about one time in seven. `comms.fn_jsonb_text` is the text a
  reader sees in such a value, one string a line, which Tier 3 scores.

Inside the phase (`all`) it then queues the row for Tier 3 with
`comms.fn_enqueue_tier3_surface(p_kind, p_id, p_masked)`, as
`comms.tg_enqueue_tier3` queues a message: `near_miss` when the mask changed it, `unmasked`
otherwise, and back to the start on an edit. Only an insert, or an edit that changes what a reader
sees, queues it. A sitting's title is masked but not queued, because the calendar entry that mirrors
it is. The surfaces PRD-D21 added (the rows above with no Tier 3 kind) are masked and not queued
(Decision #750 (G)).

### `comms.tg_dm_participants_mask_title()` — trigger

`trg_dm_participants_mask_title`, `AFTER INSERT` on `comms.dm_participants`, once per statement
(`REFERENCING NEW TABLE`). `comms.create_group_thread` names a group before anyone is seated, when
`comms.fn_dm_is_protected` cannot yet see the pair. Once members are seated, here and in
`comms.add_dm_thread_members`, it sets each such group's name to itself, so
`trg_dm_threads_mask_protected` asks again. Row triggers run before statement triggers, so
`comms.tg_arm_dm_window` has armed the window by then.

### `comms.tg_event_seat_mask_entry()` — trigger

`trg_event_seat_mask_entry` (`00001860`), `AFTER INSERT OR UPDATE OF user_id, archived_at` on
`scheduling.event_attendees`, for a seat that is not the host's (PRD-D19). An entry on someone's own
schedule is written before anyone is seated on it, so it is asked about again whenever a seat is
taken: an invitation, a guest claiming theirs with an account, a withdrawn invitation restored. When
the host and the seat's person are counterparties (`comms.fn_pair_mask_scope` wider than `none`), it
sets the entry's title to itself, so `comms.tg_mask_protected_surface` masks its title, agenda and
location as everyone seated reads them (and queues it inside the phase); the touch carries the masked
title to every calendar copy (`trg_event_mirrors`), and `scheduling.invite_to_event` reads it back for
its notice. An engagement's entry was asked about when it was written.

### Tier 1: `comms.fn_write_mask_scope(p_kind text, p_container uuid) → text`

`SECURITY DEFINER`, granted to `authenticated` (`00002510`). It is the surfaces' twin of
`comms.fn_send_is_protected`, answers for `auth.uid()` only, and answers what Tier 2 masks there:
`all`, `financial` or `none` (Decision #742 (a); it replaced `comms.fn_write_is_protected`):

| `p_kind` | `p_container` | Answers |
| :-------- | :------------ | :------ |
| `project` · `stage` · `ticket` · `cohort` · `sitting` | the project, or one of its stages, tickets, cohorts or sittings (`projects.session_events`) | `comms.fn_surface_mask_scope(project, NULL, caller)`, for a caller with `projects.has_project_access` or an engagement on it (`projects.fn_engaged_projects`) |
| `thread` | a conversation the caller is in (`comms.is_dm_participant`) | `comms.fn_surface_mask_scope(NULL, thread, caller)` |
| `person` | a person the caller writes to as a marketplace pair: a quote, its offer or its answer, a discovery call (PRD-D21) | `comms.fn_pair_mask_scope(caller, person, true)` |
| `blueprint` | a service the caller is buying: its brief and intake answers | `all`: a new engagement starts inside its protected phase |
| `event` | a calendar entry the caller can see (`scheduling.fn_can_see_event_coordination`) or reaches through its project: its title, agenda and location, a seat's note, a proposed time's note | `comms.fn_event_mask_scope(entry, caller)` |

A container the caller is not party to, or no session, is `42501`; an unknown kind is `22023`. Its
caller is `services/messaging/surface-screen.ts` (`screenSurface`), which asks only when the
pre-filter finds a detail and refuses what the scope masks (a financial detail in every phase, a
contact detail only for `all`), at the ticket writer (title, description, each checklist item), the
due-date note, a submission (title, description), a review's notes, a paid revision request and a
sitting's title. A refusal is a `422` naming the field, counted once per surface in
`ops.fn_count_refusal` (`ticket` · `submission` · `revision` · `event`). Since PRD-D21 (Decision #750
(F)) it also runs at a status change's reason on archive,
cancel, complete and reopen (`status_change`), the terms' addendum (`project_terms`), a service's brief
and intake answers (`service_intake`), a sale request and its decision (`sale_request`), a quote
request, an offer and a decline (`quote`), a discovery call's agenda and a decline's or cancellation's
reason (`discovery_call`), an entry's edit and a seat's or a proposed time's note (`event`), and a
hire's intake answers beside its intro (`request`). When the door does not answer, the write goes
through and Tier 2 still masks it.

A group's name has no container before the group exists. `comms.create_group_thread` therefore
refuses a name the mask would change, inside the door, after seating its members: `22023` with HINT
`protected_copy` and the categories the mask took in DETAIL. `live-conversation-writes` answers it as a `422` on
`groupName` and counts surface `conversation`.

### Attachment names: `comms.attachment_names(p_file_ids uuid[]) → TABLE (file_id uuid, display_name text, original_name text)` · `comms.fn_attachment_display_name(p_file uuid) → text`

A file shared into an engagement stays in its owner's library under the name they gave it. Its name
is masked in what anyone but the owner's side reads, never in the `files.items` row:

- `comms.fn_file_shared_scope(p_file) → text`: the widest `comms.fn_surface_mask_scope` of every place
  the file was shared into. `all` once it is attached to a message in a stage room of a protected
  project, or in a direct message while `comms.fn_dm_is_protected` holds for its sender, or to a ticket
  (`projects.ticket_attachments`) or a submission (`projects.submission_files`) of a protected project;
  `financial` once it is shared into any other engagement, in every phase (Decision #742 (a)); `none`
  otherwise.
- `comms.fn_mask_file_name(p_name, p_scope) → text`: masked as the scope says (`all` unless named) with
  its extension kept ("Invoice [email hidden].pdf"); the whole name is masked when the extension carried
  part of the detail.
- `comms.fn_reader_file_name(p_item files.items, p_name) → text`: as written to its filer
  (`owner_user_id = auth.uid()`) or a member of the entity library it sits in
  (`files.fn_owns_library`); masked to anyone else as `comms.fn_file_shared_scope` says (`none` reads as
  written).

`comms.attachment_names` answers up to 200 files (`22023` past that), a row only for a file the caller
can read (`files.fn_can_read`). `comms.fn_attachment_display_name` answers one file and backs
`comms.message_file_details.display_name` (`00003002`). Both are granted to `authenticated`
(`00002510`). After the Unlock a name's contact details read as written and its financial details stay
masked. The services lay these names over every reader
of a shared file's row (`services/messaging/attachment-names.ts` `applyReaderNames`: a message's
tiles, the Files tabs, a ticket's attachments, a submission's files, the chat's assets panel). That
overlay fails closed: when the door does not answer, each name reads "Attachment" with its extension.

`comms.tg_enqueue_tier3_file()` (`AFTER INSERT` on `comms.message_attachments` (`00001840`),
`projects.ticket_attachments` (`00001850`) and `projects.submission_files` (`00001820`)) queues a file
shared where the predicate holds as Tier 3 kind `file`, scored on the name its reader is shown,
`near_miss` when that name is masked.

Every function above but the three granted doors is internal: no client role executes it
(`00002510`'s deny-by-default). Probe:
[`supabase/probes/protected_surfaces.sql`](../../../supabase/probes/protected_surfaces.sql).

## Replies stay in their room (`00001300` / `00001840`)

### `comms.tg_guard_message_reply()` · `comms.tg_guard_dm_message_reply()` — triggers

`reply_to_id` is a self-referencing foreign key ([Tables.md](Tables.md)), so the original is
guaranteed to exist and to be a message of the same table. What a key cannot say is that it sits in
the reply's own **channel** (`project_messages`) or **thread** (`dm_messages`) — and a reply quoting a
message from another room would show that room's words to readers who may not be cleared for it.

- `BEFORE INSERT OR UPDATE OF reply_to_id, channel_id` on `comms.project_messages` (`thread_id` on
  `comms.dm_messages`). The `UPDATE` arm stays although no client may update a message any more
  (PROJECTS CH1, [Policies.md](Policies.md)): the edit doors never touch either column, and a future
  writer that does is held by it.
- A `NULL` `reply_to_id` passes. Otherwise the original must exist in the same room and must not be
  the row itself, or the trigger raises **`check_violation` — "That message can't be replied to
  here."** — one sentence for every cause, so it cannot be used to probe which ids exist where.
  `refusalFrom` (`packages/backend/services/projects/live-writes.ts`) matches those words and reports
  a `422` on the `replyToId` field — the same refusal the fat services return from their own
  pre-check before inserting (`services/projects/message-replies.ts#replyRefusal`).
- A soft-deleted original is NOT refused: it still exists and is still in the room, and the reply's
  quote renders as unavailable.
- `SECURITY DEFINER`, `search_path = public, comms`: the rule is structural, so its lookup does not
  depend on what the inserting role's `SELECT` policy admits. `EXECUTE` is revoked from every client
  role (`00002510`) — a trigger function's `EXECUTE` is checked once, at `CREATE TRIGGER`.

**Not yet verified by execution** against a local Postgres (no database was run for this change):
the guard's refusal of a cross-room reply and of a self-reply, an `UPDATE` moving a reply out of its
room, a soft-deleted original accepted, and `body_delta` nulled by both mask triggers.

## The send throttle (`00001300` / `00001840`, T&S P2d, SEC G6, Decision #630)

The send door limits a sender to thirty messages a minute (`MESSAGE_SEND_RULE`), but per process,
and a client holding its own JWT can insert into either message table over PostgREST without
passing the door at all (#508 (h)). So the database bounds a sender too.

### `comms.tg_limit_send_rate()` — trigger

`trg_project_messages_rate_limit` and `trg_dm_messages_rate_limit`, BEFORE INSERT (`00001840`).
`SECURITY DEFINER`, `search_path = ''`. A message a signed-in client sends as itself, directly or
through a door it called (`comms.send_message`, a quote door), is refused `PR429` ("You're sending
messages too quickly. Wait a moment, then try again.") once its sender already has
`message_rate_per_minute` messages in the last 60 seconds, room messages and DMs counted together,
auto-replies excluded. DETAIL is the instant the oldest of them leaves the window (ISO 8601, UTC),
which the send door returns as `details.retryAt` with the same 429 its own limiter gives
(`sendRefusalFrom`, `services/projects/live-writes.ts`).

- **Who is held.** A send whose executing session `role` is `authenticated` or `anon` and whose
  sender is `auth.uid()`. A definer keeps the session's `role` while it runs as its owner, so a door
  a client calls is held, while a seed, a migration, a job or the service role (`none`,
  `service_role`) and an auto-reply (sent as the recipient) never are.
- **A count, not a bucket.** It counts the sender's own rows (`idx_project_messages_sender_recent`,
  `idx_dm_messages_sender_recent`, `00004006`) rather than keeping a token bucket: no person-keyed
  store for an account erasure to classify and reach (#616), and the count is exact for every
  window. A per-sender transaction advisory lock makes two concurrent sends by one person count
  each other.
- **INSERT only.** An edit is not a send; the 8,000-character CHECK holds an edit
  ([Tables.md](Tables.md#commsproject_messages)).

Internal (no client grant; `comms` is deny-by-default in `00002510`):
`comms.fn_message_rate_per_minute() → integer`, the dial (`00005001`), 60 when it is missing, not
a whole number, or outside 1–999,999. Probe: `supabase/probes/trust_p2_grants.sql`.

## The send: a message and its files in one write (`00001300`, CAS M15, M18; PROJECTS CH4)

### `comms.send_message(p_kind text, p_target_id uuid, p_body text, p_body_delta jsonb, p_reply_to_id uuid, p_project_id uuid, p_copies uuid[], p_links uuid[], p_audio jsonb) → uuid`

The one send door's write (`MessagingBackendService.sendMessage`, #508), for a stage room
(`p_kind 'room'` → `comms.project_messages` in room `p_target_id`) and a DM (`'dm'` →
`comms.dm_messages` in thread `p_target_id`, with `p_project_id` when the thread was opened inside a
project). In ONE transaction it writes the message, a `comms.message_attachments` row per file
(`p_copies` then `p_links`, in the order attached, a microsecond apart) and a `comms.channel_files`
row per file. It used to be three PostgREST calls whose second and third answers were never read, so a
refused link left a delivered message with nothing attached, reported as sent.

- **SECURITY INVOKER** (`search_path = ''`): it adds no authority. The INSERT policies of the four
  tables ([Policies.md](Policies.md)), the column grants (`00002520`), the DM shield, the reply guards
  and the PII mask all run as the caller, exactly as for the separate inserts. Granted to
  `authenticated` only (`00002510`).
- **Any refused link fails the whole send:** `PA422` "A file could not be attached to this message, so
  nothing was sent.", with the cause in DETAIL. The send door answers 422 with
  `errors.attachmentIds = "not_attached"`, and the composer keeps the draft.
- **The voice memo** (`p_audio` = `{attachmentId, durationMs, peaks}`): its file must be one of
  `p_copies`; a whole-millisecond length ≥ 0; at most 512 samples, each a number in 0..1. A malformed
  memo is refused `22023` `audio: …` before anything is written. Its length and envelope land on that
  file's own link row (`audio_duration_ms`, `audio_peaks`, [Tables.md](Tables.md)), which the feed
  rebuilds the player from after a reload. The message's `is_audio` and `has_attachments` are set
  from the arguments.
- Returns the new message id; the door reads the stored row back (the mask may have rewritten it).
- Probe: `supabase/probes/message_send.sql`.

## Message notices (`00001300` / `00001840`, COMMS MS4; CAS §2.1, N7, D1; Decision #339, ruling N3 (d))

A message tells the people who can read it through the engine's own writer, so the catalog's routing,
the per-type mutes and category toggles of Settings → Messaging, quiet hours and the snooze all apply
as they do to every other notice (ruling N3 (a)). No message text reaches any transport (EPI §3.5
rule 4): a notice's title names the sender, its body is empty (`''`, because
`comms.notifications.body` is NOT NULL; owner ruling, 2026-11-27) and its payload is `{}`.
Probe: `supabase/probes/message_notifications.sql`.

### `comms.tg_notify_message()` — trigger

`AFTER INSERT` on `comms.dm_messages` (`trg_dm_messages_zz_notify`) and `comms.project_messages`
(`trg_project_messages_zz_notify`); `SECURITY DEFINER`, `search_path = ''`. Each trigger is named to
fire after the table's other `AFTER INSERT` triggers, so the notice reads the conversation as its
message left it.

- **Who is told.** A conversation's (DM, group, service inquiry, entity channel) undeleted
  participants other than the sender, minus anyone whose participant row `is_muted`: muting a chat
  (`comms.set_dm_muted`) silences it on every device (ruling N3 (d)). A project room's readers
  (`comms.fn_channel_reader_ids`) other than the sender; a room has no mute.
- **What.** `message.new`, collapsed per conversation: group key `chat:` and the thread's `cht-` ref,
  or `chat:` and the room's id, inside the catalog's 5-minute window, titled "New message from
  {name}", its entity and context the conversation (`comms.dm_threads` + `conversation`, a channel's
  `team`/`business`, or `comms.project_channels` + `project`). A recipient whose `@handle` the body
  names as a whole token gets `message.mention` instead, for that message: "{name} mentioned you",
  group key `mention:` and the message id, the message its entity. The match is case-insensitive
  against the recipients' own `org.users_public.username`: no handle character or `@` before the `@`
  (so `x@handle.io` is an address, not a mention), and nothing after the handle that continues it
  (a handle character, or a `.` followed by one).
- **The link.** `/messages/{cht-}` for a conversation; an entity channel's console address,
  `/teams/{slug}/channels/{name}` or the `/businesses/` twin; a room's `comms.fn_room_chat_path`
  — all through `comms.fn_chat_notice_route`, which the reaction notice shares. The catalog's
  `message.*` templates are NULL ([Tables.md](Tables.md)).
- **A service inquiry**'s first message to its seller is a `message.new` like any other: the catalog
  has no inquiry type. An auto-reply notifies like any message.
- **Not told:** a quote card (its `quote.*` notice went with it, `00001177`), a message inserted
  deleted, and a message written with a `created_at` before the transaction's `now()` — a seed or an
  import of history, not something said now (every send takes the default).
- **Never raises.** One handler logs `RAISE WARNING` with the message id and SQLSTATE, and the insert
  stands; `comms.fn_notify` never raises either.
- **Every mute is honoured.** Since COMMS MS5 (Decision #595) the `/messages` header and inbox rows
  write `is_muted` through `comms.set_dm_muted`, as the entity channel header already did; nothing
  keeps a mute in the browser.

### `comms.fn_message_notice(p_user_id, p_type, p_title, p_actor_user_id, p_entity_table, p_entity_id, p_context_type, p_context_id, p_group_key, p_action_url) → uuid`

`comms.fn_notify` with the message kept out of it: an empty body and `{}` payload, the caller's type,
title, link and collapse key. Every message-born notice goes through it (the message notices and the
reaction notice), and `catalog.contract.test.ts` reads its calls as emitters. PL/pgSQL because
`comms.fn_notify` is created after `00001300`. Never raises. No client grant.

### `comms.fn_read_message_notices(p_user_id uuid, p_conversation_table text, p_conversation uuid) → void`

Reading a conversation reads what the engine said about it (Decision #803). Marks one person's unread
`message.new` about a thread (`comms.dm_threads`) or a project room (`comms.project_channels`) read and
seen, with the `message.mention` and `message.reaction` notices about messages in it, which name the
message and so are matched through it. The rest of the `messages` category (`channel.invited`,
`message.brought_into_project`) is not about what was said there and stays unread. A later message
inside the collapse window makes the same row unread again (`comms.fn_notify`). Called by
`comms.mark_dm_read` and `comms.mark_room_read` once they have checked the caller; `SECURITY INVOKER`,
`search_path = ''`, **no client `EXECUTE`**, because it takes the person as an argument. Probe:
`supabase/probes/message_notifications.sql` §9.

### `comms.fn_chat_notice_route(p_conversation_table text, p_conversation uuid, OUT chat_key, OUT context_type, OUT context_id, OUT action_url)`

Where a message-born notice points and what it is about, in one place for every emitter
(`tg_notify_message`, `tg_notify_reaction`; COMMS MS5). For `comms.dm_threads`: the thread's `cht-`
ref as the chat key, `/messages/{cht-}` about the `conversation`, or an entity channel's console
address about its `team`/`business`. For `comms.project_channels`: the room's id as the chat key,
`comms.fn_room_chat_path` about its `project`. NULLs for a conversation that does not exist.
PL/pgSQL, `STABLE`, `SECURITY DEFINER`, `search_path = ''`. No client grant.

### `comms.tg_notify_reaction()` — trigger

`AFTER INSERT ON comms.message_reactions` (`trg_message_reactions_notify`, `00001840`; COMMS MS5,
Decision #595); `SECURITY DEFINER`, `search_path = ''`. A reaction to someone else's message tells
its author with `message.reaction` — in-app only by the catalog, collapsed per message (group key
`reaction:` and the message id, inside the catalog's 15-minute window) — titled "{name} reacted {emoji}
to your message", with an empty body and payload (EPI §3.5 rule 4). The emoji is one of
`REACTION_EMOJI` (`message_reactions_emoji_set`), never anything typed. Its entity is the message, its
context and link the conversation's (`fn_chat_notice_route`). **Not told:** the reactor about their
own message; an author who can no longer read the conversation (an undeleted participant of the thread,
or one of the room's `fn_channel_reader_ids`); an author who muted the thread (ruling N3 (d)); a
deleted message; and a reaction inserted with a past `created_at` (a seed). A toggle that re-adds an
existing reaction inserts nothing (`ON CONFLICT DO NOTHING`), so it tells nobody again. **Never
raises:** one handler logs `RAISE WARNING` with the reaction id and SQLSTATE, and the reaction stands.
Probe: `supabase/probes/chat_actions.sql`.

### `comms.tg_stamp_reaction_change()` — trigger

`AFTER INSERT OR DELETE ON comms.message_reactions` (`trg_message_reactions_stamp_change`,
`00001840`; PRD-E20, Decision #627); `SECURITY DEFINER`, `search_path = ''`. Upserts the message's
row of `comms.message_reaction_changes` with its chat (the thread or room the message is in) and
`changed_at` = the transaction's `now()`, never moved back (`GREATEST`) and never taken from the
reaction's `created_at`, which a client may write. The live-update long-poll reads reaction changes by
this stamp (`live-changes.ts`), a removal included: taking a reaction back deletes its row, so only
the stamp remembers it. A reaction whose message no longer exists is not stamped. **Never raises:**
one handler logs `RAISE WARNING` with the message id and SQLSTATE, and the reaction stands. Probe:
`supabase/probes/chat_actions.sql` §7.

### `comms.fn_channel_reader_ids(p_channel uuid) → TABLE (user_id uuid)`

Everyone who may read a project room: the set-returning twin of `comms.has_channel_access`, which
judges only the current user. It applies `comms.can_access_scope`'s rules, over
`projects.has_project_access`, `has_stage_access` and `can_review_project`, to every person: a
whole-project room's owner, client, participants (a business participant's owner), live seats (a
team's active members) and cohort members; a stage room's paying side (the client person, the paying
business's active members) and its live seats; a business room's paying side only; a team room's
active members of that one team while it holds a live seat. `message_notifications.sql` compares the
two on every seeded room and person, so a rule added to one gate and not the other fails there.
`SQL`, `STABLE`, `SECURITY DEFINER`, `search_path = ''`. No client grant: it lists a room's readers.

### `comms.fn_room_chat_path(p_channel uuid) → text`

A project room's chat address ([ROUTING.md](../../architecture/ROUTING.md) §Conversations):
`/projects/{prj-}/discussion` for the engagement's discussion (a Task's root stage room, else the
earliest project-wide room, the rule `projects.get_nav_activity` counts the Discussion by),
`/projects/{prj-}/{stg-}` for a stage's shared room, and `/projects/{prj-}/{room id}` for a private
team or business room or a second project-wide room (the exception flagged on Decision #162 (h)).
NULL for an unknown room. No client grant.

## Conversation stars (`00001300`, Decision #180)

### `comms.set_dm_starred(p_thread_id uuid, p_starred boolean) → boolean`

`SECURITY DEFINER`, modelled on `comms.set_dm_inbox_folder`: `comms.dm_participants` has no client
`UPDATE` policy (a policy wide enough to write `is_starred` would also reach `last_read_at` and
`deleted_at`), so this door writes exactly the caller's own undeleted participant row and exactly
that column and its `starred_at` (stamped on a new star, kept on a repeat, cleared on un-star —
Decision #370). Idempotent. `42501` when there is no acting user or the caller is not a participant
(the service answers 404); `22023 starred: required` for a `NULL`. Granted to `authenticated` only.
Called by `MessagingBackendService.setStarred`, which `SavedBackendService` dispatches the
conversation kind to; the inbox reads the star back through `is_starred` as before.

### `comms.set_dm_muted(p_thread_id uuid, p_muted boolean) → boolean`

The mute twin of `set_dm_starred` (Decision #308): writes exactly the caller's own undeleted
participant row's `is_muted`. Idempotent. `42501` when there is no acting user or the caller is not
a participant (the service answers 404); `22023 muted: required` for a `NULL`. Granted to
`authenticated` only. Called by `MessagingBackendService.setMuted` (`POST
/api/messaging/conversations/[id]/mute`) from the `/messages` header and inbox rows and the entity
channel header (COMMS MS5: nothing keeps a mute in the browser). A muted conversation sends its
participant no message or reaction notice (`comms.tg_notify_message`, `comms.tg_notify_reaction`,
ruling N3 (d)).

### `comms.set_dm_deleted(p_thread_id uuid, p_deleted boolean) → boolean`

Delete-for-me (COMMS MS5, Decision #595; CAS M12): the twin of `set_dm_muted`, writing exactly the
caller's own participant row's `deleted_at` — `now()` to delete (idempotent: a second delete keeps
the first time), `NULL` to restore. Nothing is hard-deleted and nobody else's row changes. Because
`deleted_at` also ends access (it is how a departed member loses a channel), coming back is narrow
(PRODUCT_SPEC §Messaging E):

- **dm, service_inquiry**: back with the other person's next message (`comms.tg_dm_thread_summary`),
  when the deleter opens it again (`comms.get_or_create_dm_thread`, or a hiring request through
  `comms.send_request_message`), or with `p_deleted = false`.
- **group**: back only when a member adds them back (`comms.add_dm_thread_members`, which keeps
  `joined_at`, Decision #509); `p_deleted = false` is refused (`22023`).
- **entity_channel**: never deleted or restored here (`22023`): leaving a channel means leaving its
  team or business (Decision #306), and its membership is `comms.fn_sync_channel_member`'s alone.

`42501` with no acting user or for a caller with no participant row in the thread, deleted or not;
`22023 deleted: required` for a `NULL`. `SECURITY DEFINER`, `search_path = ''`; granted to
`authenticated` only (`00002510`). Called by `MessagingBackendService.deleteConversation` (`POST
/api/messaging/conversations/[id]/delete`), which only deletes: once deleted the caller can no longer
resolve the thread under RLS. Probe: `supabase/probes/chat_actions.sql`.

### `comms.mark_dm_read(p_thread_id uuid) → boolean`

CAS M10. `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` to `authenticated` only. Advances the
caller's own undeleted participant row's `last_read_at` to `now()` — the watermark the inbox's
`unread` compares the latest message against, which had no writer before, so every live thread
with a message was unread forever. It moves only when there is something to read past it (never
opened, or a message newer than the mark) and returns whether it moved, so the service drops the
tenant's inbox cache only then. Moved or not, it reads the caller's message notices about the thread
(`comms.fn_read_message_notices`), which is what puts the Messages dot out. `42501` with no acting user or for a caller who is not an undeleted
participant. Called by `MessagingBackendService.markRead` from `POST
/api/messaging/conversations/[id]/read`, which the chat island sends once the thread has painted in a
visible tab; the `/messages/[conversationId]` page's GET never calls it (PRD-C11). The live inbox projection also never counts the
viewer's own latest message as unread.

### Room read marks and the project's Private Messages (`00001300`, PROJECTS CH3; Decision #560)

| Function | Security | What it does |
| :------- | :------- | :----------- |
| `comms.mark_room_read(p_channel_id uuid) → boolean` | `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` to `authenticated` | The room twin of `mark_dm_read` (PRD-E13). Moves the caller's own `comms.project_channel_reads` mark to `now()` in a room they can read (`comms.has_channel_access`), only when there is something to read past it (never opened, or a message newer than the mark); true when it moved, so the service drops the reader's cached project reads only then. Reads the caller's message notices about the room too (`comms.fn_read_message_notices`). `42501` with no acting user or for a room the caller cannot read. Called by `MessagingBackendService.markChatRead` from `POST /api/projects/messages/read`, which the project chat island sends once the room has painted in a visible tab; no GET calls it (PRD-C11). |
| `comms.unread_rooms(p_project_id uuid) → SETOF uuid` | `SECURITY INVOKER`, `search_path = ''` | The project's rooms the caller can read that hold news for them: an undeleted message by somebody else newer than their mark in the room, or, in a room they never opened, newer than their first lane mark on the engagement (`projects.view_reads`, the `get_nav_activity` baseline: no lane mark, no news yet). RLS on rooms, messages and marks is the guard, so an unreadable or archived room never answers. The tree's per-room unread dot (`live-detail.ts` `withRoomUnread`). |
| `comms.project_dm_threads(p_project_id uuid) → TABLE (thread_id, ref, kind, title, last_stamped_at)` | `SECURITY INVOKER`, `search_path = ''` | The project's Private Messages group (#508 (e)–(g)): every undeleted thread of the caller's (dm · service_inquiry · group) holding an undeleted message stamped with the project **or** brought into it, and not taken out (`comms.dm_thread_projects`), one row per thread with its newest stamped or brought-in instant, newest first. Read thread by thread from the caller's own participant rows (one index probe each), replacing a scan capped at 500 stamped messages. `live-detail.ts` `fetchProjectDms`. |
| `comms.fn_dm_in_project(p_thread_id uuid, p_project_id uuid) → boolean` | `SECURITY DEFINER`, `search_path = ''`, **no client `EXECUTE`** | The rule the two doors below share with `project_dm_threads`: a stamped undeleted message or a bring-in, and no take-out. |
| `comms.bring_dm_into_project(p_project_id uuid, p_target_user_id uuid) → jsonb` | `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` to `authenticated` | The owner's ruling on stop 23: either participant brings their one-to-one conversation with another party to the project into its group. Refuses `42501` when the caller is not a party (`projects.fn_engaged_projects`), as if the project did not exist; `CH409` (a sentence the roster shows) when the other is not. The pair's thread is found or opened by `comms.get_or_create_dm_thread`, so the pair lock, the DM shield (`PM403`) and the self-DM refusal (`22023`) hold; a DM the caller had deleted for themselves comes back for them (opening it is their own act, and the project would otherwise open a thread they cannot see). A thread already in the group answers `moved: false` and tells nobody; otherwise the link is written (a past take-out cleared) and the other person gets `message.brought_into_project`, linking `/projects/<prj-slug>/<cht-ref>`. Answers `{ thread_id, thread_ref, moved }`. `MessagingBackendService.bringDmIntoProject`, `POST /api/projects/messages/dm` (the Members "Message" action). |
| `comms.take_dm_out_of_project(p_thread_id uuid, p_project_id uuid) → boolean` | `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` to `authenticated` | Either participant takes a one-to-one conversation out of the group, for both people; the stamps stay (no `dm_messages` write). True when it left the group, false when it was not in it. `42501` for a non-participant; `22023` for a group, which the pair door could not bring back. `MessagingBackendService.takeDmOutOfProject`, `DELETE /api/projects/messages/dm` (the room header's "Take out of this project"). |

### `comms.fn_lock_dm_pair(p_a uuid, p_b uuid) → void`

CAS M5. `pg_advisory_xact_lock` on a key derived from the ORDERED pair, held to the caller's
transaction end. `comms.get_or_create_dm_thread` and `comms.send_request_message` take it before
their select-then-insert, so two first messages between the same two people serialise and the second
finds the first one's thread; unrelated pairs never contend. No client `EXECUTE`. The row-level half
is `dm_participants_thread_user_key UNIQUE (thread_id, user_id)` ([Tables.md](Tables.md)).

## The inbox read model and project-stamped DMs (`00001300` / `00001840` / `00001890`, Decision #339 ruling N1)

One conversation per pair, drawn the same in the inbox and in its project (CAS §6.1). The two
message stores stay separate; what unifies them is the thread's `cht-` address (`dm_threads.ref`), a
summary of each thread's newest message that the inbox reads instead of every thread's messages (RED
D-04), and the project a DM is about, written on the message. Proven by
`supabase/probes/comms_thread_refs.sql`.

### `comms.inbox_tails(p_thread_ids uuid[], p_k integer DEFAULT 1) → TABLE (thread_id, id, sender_user_id, body, has_attachments, is_audio, created_at)`

`SECURITY INVOKER`, `STABLE`, `EXECUTE` to `authenticated` only (`00002510`). The newest `p_k`
undeleted messages of each listed thread, newest first by `(created_at, id)`, threads in the order
given; RLS on `dm_threads` / `dm_messages` is the guard, so a thread the caller is not in returns
nothing. `p_k` is clamped to 1..20, the list to its first 200 ids, and a repeated id is read once.
With `p_k = 1` it reads through `dm_threads.last_message_id` (a primary-key lookup), falling back to
the thread's own newest message when that one has been deleted since; a larger `p_k` walks
`idx_dm_messages_thread_recent`. The summary is the thread's, not the reader's: for a group newcomer
it can name a message from before they joined, which the message policy hides (PRD-C33), so the same
fallback reads their newest readable message, or none. Zod: `InboxTailRowSchema`
(`@projective/types/messaging`).

### `comms.tg_dm_thread_summary()` — trigger

`AFTER INSERT ON comms.dm_messages` (`trg_dm_messages_thread_summary`). Points the thread's
`last_message_at` / `last_message_id` at the new message when `(created_at, id)` is newer than the
recorded pair, so seeds and out-of-order inserts never move it back; a message inserted already
deleted is skipped. `SECURITY DEFINER`, `search_path = ''`: the sender's role holds no `UPDATE` on
`comms.dm_threads` and `trg_dm_threads_derived` refuses it these columns, and the owner passes both.
One extra row update per message, on the thread's own row.

It also brings a deleted one-to-one conversation back (COMMS MS5, Decision #595): in a `dm` or a
`service_inquiry`, every participant but the sender who had deleted it for themselves
(`comms.set_dm_deleted`) is restored. Never in a group (a member comes back by being added back) or an
entity channel (`deleted_at` is how a departed member loses it), and never for a message with a past
`created_at` (a seed or an import of history). The trigger sorts before `trg_dm_messages_zz_notify`,
so the restored person is told about the message that brought them back.

### `comms.tg_bind_dm_project()` — trigger

`BEFORE INSERT ON comms.dm_messages` (`trg_dm_messages_bind_project`, sorting before
`trg_dm_messages_mask_pii` so the mask reads the project settled here). A supplied `project_id` is
kept only when the sender **and every other undeleted participant** are parties to it
(`projects.fn_engaged_projects`, the predicate `comms.fn_dm_protected_project` derives with).
Otherwise it is derived with `comms.fn_dm_protected_project(thread, sender, NULL)`, a protected
project the sender and another member share, else left `NULL`, so no client can file a DM under a
project it is not on. An entity-channel message carries none: a channel is its entity's room, not a
project's conversation. `SECURITY DEFINER`, `search_path = ''`; neither lookup it makes is
client-executable. The mask functions are unchanged; a forged id now reaches them already replaced.
The rule itself is `comms.fn_dm_bound_project(thread, sender, project) → uuid` (`STABLE`, definer, no
client grant; T&S P1d), which the trigger assigns and the send door's phase question
(`comms.fn_send_is_protected`) reads, so Tier 1 asks about exactly the project the mask will read.

### `security.fn_ref_guard()` — trigger (`00001001`)

`trg_dm_threads_ref` (`00001890`): `BEFORE INSERT OR UPDATE ON comms.dm_threads` with
`TG_ARGV[0] = 'cht'`. `security.fn_slug_guard`'s contract on a column named `ref`, with one
difference: the insert **always** mints (`security.mint_slug`) and replaces a supplied value, so no
caller chooses a conversation's address; an update that moves it raises `23514`. `SECURITY DEFINER`
for the slug guard's reason (it calls the revoked `mint_slug`), revoked from `PUBLIC`. A second
small function rather than a column-name argument to the shared guard, whose closed body is what
makes it safe as a definer.

## Message favourites and pins (Decision #180)

No new function: `comms.message_favorites` (the caller's own, listed on `/saved`) and
`comms.message_pins` (room-wide) are written directly under the caller's JWT through their existing
policies (`user_id = auth.uid() AND comms.can_read_message(...)` and `pinned_by_user_id = auth.uid()
AND comms.can_read_message(...)`). `packages/backend/services/messaging/live-message-marks.ts` first
finds which message table holds the id, as the caller, so a message they cannot read is a 404.

## Direct-message shielding for under-18 accounts (`00001300`, Decision #208)

| Function | Bound as | Rule |
| :------- | :------- | :--- |
| `comms.fn_is_mutual_follow(p_a uuid, p_b uuid) → boolean` | — | Both `org.profile_follows` edges exist (`target_entity_type = 'user'`). |
| `comms.fn_dm_allowed(p_a uuid, p_b uuid) → boolean` | — | Always, unless either person is a minor — then only between mutual follows. |
| `comms.trg_dm_shield()` | `trg_dm_shield` BEFORE INSERT on `dm_participants` and `dm_messages` (`00001840`) | A participant joins a direct thread only if allowed with every participant already there; a message is sent only while its sender is allowed with every other participant, so an unfollow ends it. `PM403` otherwise — every thread-creating RPC (`get_or_create_dm_thread`, `create_group_thread`, `add_dm_thread_members`, `send_request_message`) and the direct insert alike. |

All `SECURITY DEFINER`, `search_path = ''`, granted to no client. The services map `PM403` to
`DM_SHIELD_REFUSAL` (403). Project and stage channels are a different table and unaffected. An
**entity channel** (Decision #306) is exempt: `trg_dm_shield` returns early for a thread of kind
`entity_channel`, because its people are the entity's roster, decided when they joined the entity.

## Entity channels (`00001300` / `00001840`, Decision #306)

A team's or business's named rooms are `comms.dm_threads` rows of kind `entity_channel` (columns in
[Tables.md](Tables.md#entity-channels-decision-306)). Every function below pins `search_path = ''`.
The doors follow the workspace refusal convention (`'<field>: <reason>'`, mapped by `refusalFrom` in
`packages/backend/services/workspace/live-support.ts`).

**Why the two doors are `SECURITY DEFINER`.** `dm_threads` / `dm_participants` carry no client write
policy on purpose (`00002012`), and creating a channel writes participant rows for OTHER people —
every active member — which no `INSERT` policy may admit without becoming "anyone may add anyone to
anything". The created row is also not readable to its creator (the `RETURNING` the door needs)
until the participant trigger has run. So, like `create_group_thread`, the membership decision is
made here, once: each door re-checks the caller's active seat (`org.fn_member_seat`).

### `comms.create_entity_channel(p_entity_type text, p_entity_id uuid, p_name text, p_topic text DEFAULT NULL) → jsonb`

Any **active member** of a team or business that is not archived. The name is normalised by
`comms.fn_channel_slug` (trimmed, a leading `#` dropped, lowercased) and then held to the slug rule.
Refusals, in order: `42501 auth:` (signed out) · `22023 kind:` · `P0002 workspace: not found` ·
`42501 workspace: only its members can add a channel` · `55000 workspace: restore it before adding a
channel` · `22023 name:` (the rule) · `22023 topic:` (> 200) · `23505 name: there is already a #… channel`
(a live duplicate) · `55000 channel: a workspace holds at most 30 channels …` (`CHANNEL_LIVE_CAP`). The
duplicate and cap checks run under `pg_advisory_xact_lock` on the entity, so two concurrent creates
cannot both take the last place. Returns `{ id, slug, topic, is_default: false, unread: 0,
last_activity_at: null }`. Participants come from `trg_entity_channel_seed_members`. `EXECUTE`:
`authenticated`, `service_role`.

### `comms.archive_entity_channel(p_channel_id uuid) → jsonb`

Sets `archived_at`. The channel's **creator**, or a member holding `manage_settings`. A channel the
caller cannot see — not an active member of its entity, already archived, or not a channel — is one
answer, `P0002 channel: not found`, so the door cannot probe ids. `55000` for the default channel;
`42501 channel:` for anybody else. Returns `{ id, owner_type, owner_entity_id, archived_at }`.
`EXECUTE`: `authenticated`, `service_role`.

### `comms.update_entity_channel(p_channel_id uuid, p_name text, p_topic text, p_emoji text) → jsonb`

Decision #308. Replaces a channel's display name (`title`, ≤ 60), topic (≤ 200) and emoji (≤ 16); a
blank or `NULL` field clears it. The **slug never changes**, so a rename breaks no link. The channel's
creator or a `manage_settings` holder (`comms.fn_can_manage_entity_channel`), on an entity that is not
archived; the default channel may be renamed like any other. Refusals: `42501 auth:` · `P0002 channel:
not found` (not a member, archived, not a channel — one answer, as on archive) · `42501 channel:` (no
edit right) · `55000 workspace: restore it before editing a channel` · `22023 name:` / `topic:` /
`emoji:`. Returns `{ id, slug, name, topic, emoji }`. `EXECUTE`: `authenticated`, `service_role`.

**Verified by execution** inside `BEGIN … ROLLBACK` as real roles (2026-10-20): the owner renames,
sets a topic and an emoji, mutes and stars; the list projection carries all five; a member of another
team is `P0002`; `anon` holds no `EXECUTE`; a 61-character name is `22023`; blanks clear every field.

### Internals (granted to no client)

| Function | Role |
| :------- | :--- |
| `comms.fn_channel_slug(p_name text) → text` | IMMUTABLE normaliser; TS twin `channelSlugOf` (pinned by `workspace.contract.test.ts`). Granted to `authenticated` (pure). |
| `comms.fn_entity_member_ids(p_kind text, p_entity uuid) → SETOF uuid` | The entity's active members who have an `org.users_public` row (the participant FK). |
| `comms.fn_entity_channel_list(p_kind text, p_entity uuid, p_viewer uuid) → jsonb` | The live channels for one viewer — default first, then by slug — each `{ id, slug, topic, is_default, unread, last_activity_at, name, emoji, photo_file_id, starred, muted, can_manage }`: `unread` counts other people's undeleted messages after the viewer's `last_read_at` (all of them while it is NULL). Read only by `org.get_workspace_detail` (`channels`), which has already decided the viewer is an active member. |
| `comms.fn_can_manage_entity_channel(p_channel_id uuid, p_user uuid) → boolean` | Decision #308. Whether a user may edit or archive a LIVE entity channel: an active member who created it, or one holding `manage_settings`. STABLE DEFINER; read by `update_entity_channel`, `set_group_photo` and `fn_entity_channel_list` (`can_manage`). |
| `comms.fn_ensure_default_channel(p_kind, p_entity, p_creator) → uuid` | The entity's `general`, created when missing (DEFINER). NULL, creating nothing, when the creator has no `org.users_public` row — the entity's own insert is never refused for it. The seed backfill calls it for every entity. |
| `comms.fn_sync_channel_member(p_kind, p_entity, p_user, p_active boolean)` | Joining: restores a soft-deleted participation and inserts the missing ones, on LIVE channels. Leaving: soft-deletes the participation on EVERY channel of the entity, archived included. |
| `comms.tg_entity_channel_seed_members()` | `trg_entity_channel_seed_members` AFTER INSERT ON `comms.dm_threads` `WHEN (NEW.kind = 'entity_channel')`: every active member joins. |
| `comms.tg_entity_member_channels()` | `trg_team_member_channels` / `trg_business_member_channels` AFTER INSERT OR UPDATE OF `status` on `org.team_members` / `org.business_members` (`TG_ARGV[0]` = the kind): a membership becoming active joins, one leaving active leaves. |
| `comms.tg_entity_default_channel()` | `trg_team_default_channel` / `trg_business_default_channel` AFTER INSERT on `org.teams` / `org.business_profiles`: the `general` channel. |

### What an entity channel is excluded from

| Path | Change |
| :--- | :----- |
| `comms.get_or_create_dm_thread`, `comms.send_request_message` | The pair lookup reads `kind IN ('dm', 'service_inquiry')` (was `<> 'group'`), so two co-members' channel is never "their DM" and a hiring request never lands in a channel. |
| `comms.fn_promote_thread_on_reply` | Returns early for a channel (no request folder to promote). |
| `comms.tg_dm_auto_reply` | Answers only `dm` / `service_inquiry` threads. |
| `comms.trg_dm_shield` | Exempt (above). |
| `comms.add_dm_thread_members` | Refuses a channel (`22023`) — joining the entity is the only way in — and, since Decision #482, a `service_inquiry` too. `comms.set_group_photo` accepts a channel only from its editors (Decision #308). |
| `comms.tg_mask_dm_message_pii` | **Unchanged**: a channel message is masked when the sender and another member share a protected engagement (`comms.fn_dm_protected_project`) — the same rule as a DM. Flagged on Decision #306. |

## The protected phase beyond an engagement (`00001300` / `00001840`, T&S P2b, Decision #636)

PRODUCT_SPEC §Messaging 1, ruling T1 (#340) and Decision #622 (B), (C). A direct message is
protected while its people work together on a protected engagement (`comms.fn_dm_protected_project`)
and in two more cases. The one predicate is `comms.fn_dm_is_protected`, read by the DM mask, by the
send door's phase question and by Tier 3's enqueue (`comms.tg_enqueue_tier3`, T&S SN6), so Tier 1 refuses exactly where
Tier 2 masks. A stage room's phase is unchanged (`projects.is_protected_phase`).

- `comms.fn_dm_is_protected(p_thread_id, p_sender, p_project_id) → boolean` — the one predicate:
  `fn_dm_protected_project(…)` is not NULL, or `fn_dm_window_open`, or `fn_dm_cooling_off`.
- `comms.fn_dm_window_open(p_thread_id, p_sender) → boolean` — the marketplace window: until
  `dm_threads.marketplace_window_until`, unless the sender and another person in the conversation
  are both parties to a project (`projects.fn_engaged_projects`) one of whose stages had an escrow
  funded after `marketplace_window_armed_at`. From that funding the engagement holds the phase until
  the Unlock.
- `comms.fn_dm_cooling_off(p_thread_id, p_sender) → boolean` — an application or invitation between
  the sender and another person in the conversation ended without the work going ahead inside
  `protected_cooling_off_days`: one of them made or received it (`projects.fn_cooling_off_projects`)
  and the other is a party to its project. Never an entity channel.
- `comms.fn_dm_pair_connected(p_a, p_b, p_at DEFAULT now()) → boolean` — were two people connected
  at an instant: a shared active team, business or enterprise (as a member or its owner), a project
  completed together, or a mutual follow whose BOTH follows are at least
  `protected_marketplace_window_days` older than the instant. Memberships and projects are read as
  they stand.
- `comms.fn_dm_has_unconnected(p_thread_id, p_user, p_at) → boolean` — someone in the conversation
  other than `p_user` was not connected to them at `p_at`.
- `comms.fn_arm_dm_window(p_thread_id, p_at)` — arms the window at `p_at`:
  `marketplace_window_armed_at` moves forward to it, and `marketplace_window_until` to `p_at` plus
  the window unless it already reaches further (`GREATEST(existing, p_at + dial)`). Never an entity
  channel.
- `comms.tg_arm_dm_window()` — `trg_dm_participants_arm_window`,
  `AFTER INSERT ON
  comms.dm_participants`: a person joining a conversation, at their `joined_at`
  (a seeded history keeps its own; a live join is now), arms its window when they and someone
  already in it were not connected then. A DM's two rows, a new group's members and a member added
  later all pass here, so no opener skips it, and a group with a stranger in it is held like a cold
  DM.
- `comms.fn_rearm_dm_window(p_thread_id, p_actor)` — re-arms now when the actor and someone in the
  conversation are not connected now. Called by the openers that reuse a pair's thread for a
  marketplace reason: `comms.get_or_create_dm_thread` with `p_subject_listing` (a Contact on a live
  listing), `comms.send_request_message` and `marketplace.fn_quote_thread`. A plain Message from a
  profile never re-arms.
- `comms.fn_marketplace_window_days() → integer` — `security.platform_params`
  `protected_marketplace_window_days` (`00005001`, 30); 30 when it is missing, not a whole number,
  or out of 1..9999.

The window's columns are derived (`trg_dm_threads_derived`), and every one of these functions is
internal: no client role executes them (the deny-by-default region of `00002510`). The openers pick
the pair's oldest `dm` / `service_inquiry`, ties broken by id, so two lookups in one transaction
answer the same thread. Probe:
[`supabase/probes/protected_scope.sql`](../../../supabase/probes/protected_scope.sql): each case
asks the send door and the mask together.
