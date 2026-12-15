# Integration blueprints: conferencing, connectors and calls

Conferencing, the integration and plugin platform, and discovery calls.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Integration Blueprints

"Integrations" must be structurally defined to prevent autonomous agents from hallucinating
incorrect API flows.

The per-provider operational runbook (setup steps, data contracts, dev/prod fallbacks, the
proposed safety node and env additions) is
[`architecture/external-providers.md`](../external-providers.md).
It is a satellite of this section: where they differ, this section wins, and its proposals wait on
§8 Decision #335.

## 2. Conferencing (Session Engine)

- **Architecture:** Freelancers connect their preferred conferencing tools via **OAuth** (e.g.,
  Google Calendar/Meet API, Zoom API) from their profile settings.
- **Room Generation:** Anything that creates a sitting or confirms a call queues one
  `scheduling.rooms` row, and `RoomBackendService` mints it on the host's connected account, writing
  nothing to a calendar (Decision #383, ruling R3). A person joins through `/meet/rom-…`, so a
  provider's link stays on the server until the moment of joining. A paid room's provider settings
  keep out whoever merely holds that link once it has left the server, and `rooms.guarded` records
  what the provider confirmed, which nothing but an operator's case reads (Decision #392).
- **Verification:** The system listens to server-to-server Webhooks (e.g., Zoom's
  `participant_joined`) to power the "Digital Handshake" attendance logs, and reads the provider's
  own record after the meeting. Every join and leave goes into `scheduling.presence_events`, and
  `fn_room_presence` derives time in the room from it (Decision #383 (b)).

## 3. The Integration & Plugin Platform (`integrations` schema)

Conferencing above is one consumer of a general **connector + plugin substrate**: the `integrations`
schema, redesigned 2026-07-25 from a calendar-only connection store into a generic
provider / consent / sync framework plus a plugin ecosystem. Full schema in
[`documentation/database/integrations/`](../../database/integrations/Tables.md) and shapes in
`@projective/types/integrations`. This is a durable architectural spine, so its rules are pinned
here.

### 3.1 Four systems, not one — the boundary that must never blur

The word "integration" spans four subsystems with **irreconcilable runtime and trust models**.
Conflating them (one "integrations" module for all four) is the mistake that cannot be undone
cheaply, so the boundary is drawn on **capability shape**, not on which vendor is involved:

| System | What | Runtime | Home |
| :-- | :-- | :-- | :-- |
| **Auth** | SSO / OAuth login | Identity federation, no token retained | **GoTrue** (`apps/web/features/auth/`) — _not_ this schema |
| **Infra** | Payments, geocoding | Server-to-server, platform-owned keys | Behind the service layer — _not_ this schema |
| **Connectors** | A user's stored authorization to act at a third party | Per-user OAuth, token vault, sync, webhooks | `integrations` (§3.2) |
| **Plugins** | Third-party code injected into the app | Sandboxed, capability-scoped | `integrations` (§3.4) |

The same vendor spans tiers (Google is Auth **and** a Calendar connector **and**, later, a plugin) —
so the **`(provider, capability)` pair**, not the provider, is the unit of architecture.
**Authentication ≠ authorization**: a user signed in "with Google" still grants a Google Calendar
**connection** separately, and that connection's token lives in the vault — never shared with the
sign-in flow.

### 3.2 The connector substrate — designed so a 50th connector is a seed row

A generic framework, not per-vendor tables (`integrations.providers` + `user_connections` +
`connection_secrets` + `connection_sync_state` + `webhook_subscriptions` + `webhook_deliveries` +
`connection_audit`). The variability lives in `providers.auth_config` and adapter code, not the
schema.

- **Category vs. capability are two axes.** `providers.category` is the coarse UI family (one value);
  `providers.capabilities` (`provider_kind[]`) is the fine-grained thing a connection may _do_ and
  the **unit of consent** — a user may grant `calendar` but not `storage` at one vendor. Calendar
  sync and conferencing stay distinct (`INTEGRATION_SOURCES` vs. `CONFERENCING_PROVIDERS` in
  `@projective/types/scheduling`).
- **The connection is a state machine, not a token.** `pending → active → degraded → expired /
  revoked / disconnected`. The settings UI surfaces **reconnect** for recoverable states — a dead
  token that silently stops syncing is the classic connector-platform support fire.
- **Multiple accounts per vendor.** The unit is `(user, provider, external_account_id)`, so a user
  can connect a personal and a work Google without a later migration.
- **The token vault is split and enveloped.** Secrets live in `connection_secrets` (a separate
  table, **no policy, no view, service-role only**) under **envelope encryption** — a per-row data
  key wrapped by the `ENCRYPTION_KEY` env, which `key_id` names (Decision #343, ruling C4 (c)).
  A rotation re-seals every row under the new key while the old one still opens (§The token vault).
  `user_connections` itself is definer-only; clients read `v_my_connections`, which cannot project a
  token. Safety is **structural, not a policy**.
- **Webhooks are a distributed-systems problem.** Provider push channels are registered rows with a
  first-class `expires_at` a cron re-registers before it lapses; inbound pushes dedupe on
  `webhook_deliveries (provider_slug, external_delivery_id)` and record signature verification. Same
  idempotency discipline as `comms.delivery_events`. A calendar push only marks its calendar due, so
  a replay is harmless with no row.
- **Integration strategy is recorded per provider (`broker`).** **Calendar and conferencing →
  direct** (Decision #383, ruling R1): Google Calendar and Meet, Microsoft Graph and Zoom, with no
  third party holding a connected calendar's tokens. **Storage/developer → direct** (a unified file
  API is too leaky). **CRM long tail → a unified broker (Merge)** where adapter-per-vendor stops
  paying off. A broker is **always wrapped behind our own adapter interface**, so it stays a
  replaceable implementation detail.
- **Sync is two one-way flows (Decision #383, ruling R3).** `sync_direction` defaults `inbound`:
  busy time read from a person's primary calendar. `bidirectional` adds a separate Projective
  calendar holding their published events. The calendar read and the calendar written never overlap,
  so there is no echo to suppress and no conflict to resolve, and an edit made at a provider never
  moves a Projective event. A time moves only through the reschedule negotiation.
- **Capability checks never touch credentials.** `fn_has_capability(user, kind)` /
  `fn_conferencing_provider(user)` return a boolean / a slug. A NULL provider is a **normal** answer —
  a user who connected nothing is still bookable (falls back to a manual link; there is no platform
  room, Decision #383, ruling R2).

### 3.3 The connector runtime: Fresh routes plus pg_cron `http` jobs

The schema is the durable half. The runtime runs in the app, not in Edge Functions (Decision #343,
ruling C4 (a)): `IntegrationsBackendService` behind Fresh routes, `http` jobs in
`ops.scheduled_jobs`, and one definer in `00001500` per transaction, because each of these has a
network call in it that no database transaction can hold open.

- **The consent handshake** (`/api/integrations/start`, `/callback`): authorize → callback → envelope
  encrypt → one transaction for `user_connections`, `connection_secrets` and the audit line.
- **A proactive token-refresh scheduler** (`integrations-refresh-tokens`): refresh _before_ expiry,
  not lazily on 401 — Google tokens lapse if unused ~6 months, Microsoft and Zoom rotate on every
  refresh. A lease keeps a second run off a refresh token in flight, and the commit lands only over
  the token that run read, so a rotated token is stored atomically or not at all. `invalid_grant`
  moves the connection to `expired` and tells its owner.
- **Channel renewal** (`integrations-renew-channels`): each push channel is renewed a day before it
  lapses, and a third failure degrades its connection.
- **Key rotation** (`integrations-rewrap-secrets`): re-seals each vault row still under another key,
  under the refresh's own lease, so no refresh loses its tokens (§The token vault, CFG2).
- **One webhook route** (`POST /api/integrations/webhooks/[provider]`): verify, then dispatch, with
  the delivery claimed in `webhook_deliveries` inside the same SQL call as its effect. Presence goes
  to `SessionBackendService.handlePresenceWebhook`. A calendar push only marks its calendar due: no
  webhook ever calls a provider.
- **Calendar sync** (`CalendarSyncBackendService`; Decision #383, ruling R3). `integrations-calendar-sync`
  reads busy time from each calendar due: a full read of the window (a day back, 372 ahead), then
  incremental reads on the provider's cursor, and a full read again weekly, because an old event comes
  into the window with no change to report. A lapsed cursor (410) starts over from a full read. Busy
  rows are masked `scheduling.events` of kind `busy` with an empty `title`, which `get_free_busy` and
  both booking gates already read. What the entry says sits apart in
  `scheduling.connected_event_details`, which has no client grant: `scheduling.get_own_event_details`
  answers the schedule's owner alone, the personal calendar folds it in, and a row with a
  `source_connection_id` refuses every host write (Decision #387). A provider's series stays one row
  per occurrence, as the provider expands it, so nothing that reads busy time changes; the read groups
  them into a master and its occurrences, the shape Projective's own series has.
  `integrations-outbound-sync` writes `scheduling.event_mirrors`, a `dirty_at`
  queue the triggers fill, to a separate Projective calendar made the first time a connection has
  something to put there. A copy carries a title, the time, the room's own `/meet` address and whether
  it blocks time (RFC 5545 TRANSP: Google's `transparency`, Graph's `showAs`; Decision #389), and
  nothing else: no agenda, location, attendee or provider link. An agreed discovery call goes out on
  the same queue, anchored on the call: an events row would hold its own slot against a move and be
  editable as an entry.
- **Revocation** (`integrations.fn_revoke_connection`, which account erasure also calls): the secret
  row, the channels, the connection's busy rows and their details, its read cursor and its mirror queue in one
  transaction. The provider is told after it commits, best effort: its channels stop, the Projective
  calendar goes, and the grant is revoked.

Per-user and global rate limiting are still to come. See
[`integrations/Functions.md`](../../database/integrations/Functions.md).

### 3.4 The plugin ecosystem — "Projective OS" (post-MVP, schema laid now)

Third-party code (Shopify/Figma/Obsidian-class) injected into governed extension points. Deferred by
roadmap, but the schema + the three retrofit-killing **seams** are laid down now so the later build
is not a rewrite (`extension_points`, `plugin_scopes`, `plugins`, `plugin_versions`,
`plugin_installations`, `plugin_grants`, `plugin_audit`).

- **The trust model is adversarial — Figma/Shopify, not Obsidian.** A plugin touches other people's
  client data and money, so third-party code **never runs in the host origin**. UI injects via a
  **sandboxed cross-origin iframe** (`plugin_versions.bundle_url` on a separate origin, SRI-pinned by
  `bundle_integrity`) talking to the host over a typed `postMessage` bridge, or via a **declarative
  (Block-Kit-style) descriptor** the host renders with `@projective/ui`. **Shadow DOM is a styling
  boundary, not a security one** — it is never the isolation mechanism.
- **Every data touch is capability-scoped.** `plugin_scopes` is the permission vocabulary (as data),
  a version's manifest requests a subset, the user consents (`plugin_installations.granted_scopes`),
  and a server-side **Plugin-API mediator** enforces it via `fn_plugin_has_scope` on every call — a
  plugin never touches the DB directly. This is the **same consent machinery as connection scopes**:
  a plugin is a first-party OAuth client with extra UI rights.
- **The three seams that make it retrofittable are already true today.** (1) The thin-routes /
  fat-services boundary — an island calling `/api/*` is indistinguishable from a plugin calling
  `/api/*`, so **anything a plugin could call already goes through the HTTP API**, never a direct
  service import. (2) `extension_points` mirrors the app's own URL-keyed slot resolvers
  (`channelHeaderFor`, `laneFor`, `middleNavFooterFor`) — first-party and plugin slots share one
  registry. (3) The token-only, BEM design-system contract is what makes the declarative plugin-UI
  tier possible (plugins emit `@projective/ui` descriptors, not arbitrary CSS).
- **Not built now:** the SDK/CLI, GitHub-repo plugin loading, the review/publish pipeline, the
  marketplace, revenue share. All post-PMF. **AI workflows/automation agents** ride the _same_
  capability-scoped Plugin API — an agent is a `headless` plugin with programmatic scopes.

### 3.5 Agent-authored messages — the roadmap (NOT BUILT; Decision #155)

No autonomous agent, agent workflow or agent identity exists in code or schema, and none is to be
built ahead of this plan. When agents arrive they act FOR a person and are attributable to them:

- **One actor axis on a message.** `comms.project_messages` (and `comms.dm_messages`) gain
  `actor_kind text NOT NULL DEFAULT 'human' CHECK (actor_kind IN ('human', 'agent_assisted',
  'autonomous_agent'))`, edited in place in `00000016` with its `@projective/types` schema and
  `database/comms/Tables.md` in the same change (root `CLAUDE.md` §1). `sender_user_id` stays the
  accountable, delegating PERSON in every case — there is no synthetic agent user — and a nullable
  `actor_plugin_id → integrations.plugins(id)` names the agent.
- **Agents are `headless` plugins.** A procurement bot or a delegated assistant is an
  `integrations.plugins` row with `runtime = 'headless'` (the enum value exists today), installed
  and consented like any plugin, its every write mediated by `fn_plugin_has_scope` — never a direct
  database client.
- **Indicated, never disguised.** Every message reader (the feed, inbox previews, notifications)
  renders a non-`human` row with a Meta-register indicator ("Sent by an assistant", with the plugin's
  name on demand) — never a pill (DESIGN_SYSTEM §B.11) and never omitted. The PII mask, the reply
  guard and the edit window apply unchanged, because they govern the words, not the author.

_The `integrations` connection store was originally described under Conferencing §2.1 (2026-07-24);
this §3 supersedes and generalises it — Conferencing is now one consumer of §3._

## 4. Discovery & courtesy calls (`scheduling` schema, 2026-07-24)

Migrations `20260724100000`–`20260724104000` add the twelfth schema, `scheduling`, and with it the
pre-engagement booking layer. See [`PRODUCT_SPEC.md`](../../business/PRODUCT_SPEC.md) §Discovery &
Courtesy Calls for the business rules and
[`documentation/database/scheduling/`](../../database/scheduling/Tables.md) for the schema.

- **Why a new schema.** `@projective/types/scheduling` has described itself as a read projection
  "over the eventual `scheduling.*` tables" since 2026-07-21, but the schema did not exist. This
  materialises it. `projects.session_events` / `cohorts` / `session_attendance` remain the SSOT for
  a **paid Session Service's delivery** and are untouched; a `scheduling.events` row may *mirror*
  one for calendar rendering via `source_session_event_id`.
- **The booking rules live in the database.** They protect a person's calendar and (for a paid
  call) their money, so they are enforced where RLS is. `scheduling.fn_call_request_refusal` returns
  **NULL or a reason code**, and the *same* function backs both the pre-flight UI check and the
  `BEFORE INSERT` trigger — so the two can never drift, and a hand-rolled PostgREST insert cannot
  bypass the gate. The legal-transition matrix is likewise a trigger, not a policy.
- **Enforcement skips service-role.** Both triggers no-op when `auth.uid()` is NULL: webhooks,
  sweeps and backfills own the rules in their own layer. The triggers guard the *client* path.
- **Shape is public, content is not.** A published schedule exposes its bands, blackout **spans**
  and occupied **spans** to `anon` — a visitor must see when someone is free to book them — and
  nothing else about what occupies it. Since 2026-09-28 a visitor reads no `scheduling.events` or
  `blackout_dates` row at all: occupancy comes only through the definer `scheduling.get_free_busy`
  (bare start/end pairs) and blackouts through `scheduling.get_public_blackouts`, which masks a
  label to `Unavailable` unless the owner opted in (`label_is_public`) — because a row policy cannot
  mask a column, and the one that stood there handed a guest every busy block's title and every
  private label. A schedule is public only while its owner's profile is visible too
  (`fn_schedule_is_public`), and an event's meeting room is withheld from every client role at the
  column level and read by its parties through `scheduling.get_event_rooms`. See
  [`documentation/database/scheduling/Policies.md`](../../database/scheduling/Policies.md).
- **A discovery call is a `booking`, not a tenth `CalendarEventKind`.** Adding a kind would break
  the shipped calendar engine's exhaustive `Record<CalendarEventKind, …>` maps, turning a data
  change into a design-system change (root `CLAUDE.md` §3).
- **⚠️ Paid calls have no escrow path yet.** `finance.escrows` requires `project_stage_id` NOT NULL,
  so a standalone 1-1 paid call between an individual client and a freelancer has no legal escrow
  row. (The payer is no longer the blocker: since Decision #126 `payer_business_id` is nullable and
  `ck_escrows_one_payer` admits an individual `payer_user_id` instead — re-confirmed in Decision #165.) `discovery_calls.escrow_id` is nullable and set only when a
  call attaches to an already-funded stage. Relaxing those columns (a **protected** table) or
  auto-provisioning a session-format micro-project both need human sign-off — flagged, not chosen.
