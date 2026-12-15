# Connectors: calendar, conferencing and storage

Google, Microsoft, Zoom and the cloud drives.

Part of [`external-providers.md`](../external-providers.md). Section numbers never change, so cite `external-providers.md §<n>`. The status marks (Shipped, Wired, Stub, Planned, Proposed) are defined there.

## 7. Third-party connectors: calendar, conferencing and storage

**Authority:** `SYSTEM_ARCHITECTURE.md` §Integration Blueprints 2 and 3 (the substrate, the
four-system boundary, deferred Edge parts), §Asset Management → the connector adapter interface and
the token vault; Decisions #59, #313 and #314;
[`database/integrations/`](../../database/integrations/Tables.md).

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

| Option | For | Against |
| :-- | :-- | :-- |
| **Direct** (Google, Graph, Zoom) | No extra sub-processor holding every connected calendar. No per-connected-account fee. MVP scope is small: read-only inbound free/busy + create one meeting. Zoom is direct regardless | Google push-channel and Graph subscription renewal, recurrence and timezone edge cases, and app verification at two vendors are owned in-house |
| **Nylas** (seeded today) | One API for Google, Microsoft, iCloud (the only practical route for Apple CalDAV), with recurrence and renewal solved | A per-account cost that scales with sellers. Every connected calendar's tokens are held by a third party, which weakens the "tokens are KMS-enveloped" trust claim. A broker for meeting creation is still optional |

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

  | Room | `approval_type` | `join_before_host` | `waiting_room` | A copied plain link |
  | :-- | :-- | :-- | :-- | :-- |
  | Free, licensed host | `0` | `true` | `false` | Gets in |
  | Free, Basic host | `2` | `true` | `false` | Gets in |
  | Paid, licensed host, batch scope granted | `1` | `true` | `false` | A form nobody approves |
  | Paid, Basic host, or a licensed host without the scope | `2` | `false` | `true` | The waiting room, then the host |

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

| Job | Cadence (UTC) | Runs | Secret | Idempotency |
| :-- | :-- | :-- | :-- | :-- |
| `integrations-refresh-tokens` | every 10 min | `POST /api/integrations/cron/refresh?limit=100` | `INTEGRATIONS_CRON_SECRET` | Claims `active`/`degraded` connections whose access token expires within 15 min **and** that synced or connected in the last 7 days (a use writes `last_synced_at`), plus a **keep-alive** for any connection not refreshed in 30 days. That keep-alive defeats Google's ~6-month idle lapse and finds revoked grants early. `SKIP LOCKED` and a 5-minute lease; one refresh per connection per run |
| `integrations-renew-channels` | hourly :35 | `POST /api/integrations/cron/channels?limit=100` | `INTEGRATIONS_CRON_SECRET` | Renews `webhook_subscriptions` whose `expires_at < now() + 24 h`. A failed renewal increments `failure_count`; at 3 the connection becomes `degraded` |
| `integrations-rewrap-secrets` | hourly :56 | `POST /api/integrations/cron/rewrap?limit=100` | `INTEGRATIONS_CRON_SECRET` | Re-seals each `connection_secrets` row whose `key_id` is not the active key's, under the refresh's own 5-minute lease (`SKIP LOCKED`), so a refresh and a re-seal never hold one row at once; a commit lands only over the envelope it read. With every row on the active key it claims nothing (§9.4) |
| `integrations-calendar-sync` | every 5 min | `POST /api/integrations/cron/sync?limit=50` | `INTEGRATIONS_CRON_SECRET` | Claims each calendar a push marked due or an hour unread, under a 10-minute lease (`SKIP LOCKED`). A read lands in one SQL call, only while its claim is held. It opens a push channel where there is none. Three failed reads degrade the connection, and a good one heals it |
| `integrations-outbound-sync` | every 5 min, :02 | `POST /api/integrations/cron/sync?task=outbound&limit=100` | `INTEGRATIONS_CRON_SECRET` | Claims each dirty copy under a 10-minute lease (`SKIP LOCKED`), so no copy goes out twice at once, and writes it idempotently (Decision #383, ruling R3). A refusal backs off from 5 minutes, doubling, and the eighth stops until the event next changes |
| `integrations-consent-sweep` | daily 03:25 | `integrations.fn_sweep_consent_states()` | none | Deletes only spent or expired CSRF bindings. The DDL comment already says "a spent row is swept" |

A refresh that fails with `invalid_grant` sets the connection to `expired` and emits
`integration.reconnect_required`, a `comms.notification_types` row (category Account, not
mandatory). The settings UI's **reconnect** action follows (SSOT §3.2).

A rotated refresh token cannot be persisted in the transaction that read the old one, because the
exchange between them is a network call. The claim's lease keeps a second run off the token, and
`fn_commit_refresh` lands only over the token that run read (`database/integrations/Functions.md`).

### 7.7 Development and production fallbacks

| Condition | Behaviour |
| :-- | :-- |
| `INTEGRATIONS_BACKEND_LIVE=false` | The catalogue and the caller's connections are read live (`v_my_connections`). `startConnection` refuses (409 or 503). `seal()`/`unseal()` refuse. **No fixture corpus, ever** (Decision #313) |
| Gate on, provider row disabled | 409, "<Provider> isn't available to connect yet." |
| Gate on, no `ENCRYPTION_KEY` | The server refuses to boot, in production too. A placeholder or short key counts as none (§9.4) |
| Local consent | Per-developer test OAuth clients: Google in Testing (7-day refresh tokens), a personal Microsoft account, Zoom in development mode (usable by the app owner's account) |
| Local vault key | `openssl rand -hex 32` into `.env.local`. Never share one between environments (§9.4) |
| Zoom presence locally | Point a tunnel at `/api/integrations/webhooks/zoom` and set `ZOOM_WEBHOOK_SECRET` to the dev app's Secret Token |
