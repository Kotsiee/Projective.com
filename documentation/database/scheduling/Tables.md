# scheduling Schema: Tables

The `scheduling` schema owns **time**: when an entity is generally available, when it will take a
call, and the pre-engagement **discovery call** itself. Added 2026-07-24 by migrations
`20260724100000` (schema + availability), `20260724102000` (events) and `20260724103000` (discovery
calls).

> **Zod SSOT:** `packages/types/scheduling/rows.ts` mirrors the availability/event rows (and, since
> Decision #217, the preset, rule, band and occurrence rows), `packages/types/scheduling/routines.ts`
> the routine row and `packages/types/scheduling/calls.ts` the call rows;
> `packages/types/scheduling/scheduling.ts`
> remains the READ PROJECTION the calendar engine renders. **Additive Rule:** this schema is new —
> nothing existing was altered (root `CLAUDE.md` §1). This file documents the **real migrated schema
> only** (`database/CLAUDE.md`).

## Why a new schema (read first)

`0001_init_schemas.sql` created eleven schemas; `scheduling` was **not** among them, even though
`@projective/types/scheduling` has described itself as a read projection "over the eventual
`scheduling.*` tables" since Decision #37. This materialises that layer. It is deliberately not
folded into `projects` (a `@handle`'s availability is not project-scoped) nor `org` (a schedule is
not identity).

**Boundaries with what already exists — nothing is forked:**

| Concern                               | Owner                                                               | Status                                          |
| :------------------------------------ | :------------------------------------------------------------------ | :---------------------------------------------- |
| A **paid Session Service's** delivery | `projects.session_events` / `cohorts` / `session_attendance` (0007) | Untouched; still authoritative for money + work |
| Coarse discovery signal ("available") | `org.freelancer_profiles.availability_status` (0003)                | Untouched; a ranking cache, not a calendar      |
| **When** someone is bookable          | `scheduling.schedules` + `availability_rules` + `blackout_dates`    | New                                             |
| **Pre-engagement** calls (no project) | `scheduling.discovery_calls`                                        | New                                             |

A `scheduling.events` row may **mirror** a `projects.session_events` row for calendar rendering via
`source_session_event_id`; the projects row stays the source of truth. Every sitting is mirrored
when it is written — a 1-1's by `projects.fn_book_session_slot`, a group's by
`projects.schedule_sitting` (since 2026-10-30, audit S-05) — so every sitting occupies its
provider's free/busy.

---

## 1. Availability (`20260724100000`)

### `scheduling.schedules`

One owner-level header. Everything below it is expressed in **this row's timezone**.

| Column                 | Type                    | Notes                                                                                        |
| :--------------------- | :---------------------- | :------------------------------------------------------------------------------------------- |
| `id`                   | uuid                    | PK.                                                                                          |
| `owner_type`           | `scheduling.owner_type` | `user` / `freelancer` / `team` / `business` / `enterprise` — mirrors `wallets.owner_type`. |
| `owner_id`             | uuid                    | The owning entity.                                                                           |
| `timezone`             | text                    | IANA id, default `Europe/London`. Every minute-of-day column resolves in this zone. Must be a name in `pg_catalog.pg_timezone_names` — `trg_check_schedule_timezone` (BEFORE INSERT / UPDATE OF `timezone`, every role) refuses anything else with `22023` `timezone: not a recognised time zone`. |
| `is_published`         | boolean                 | Whether `/[handle]/availability` renders to a visitor at all. Default `false`.               |
| `mask_external_events` | boolean                 | When true a synced block shows only its status label, never its title. Default `true`.       |
| UNIQUE                 | —                       | `(owner_type, owner_id)`.                                                                    |

A **team's or business's** schedule carries the entity's hours **and its own entries** (Decision
#725): private events and reminders in `scheduling.events` with this `schedule_id` and no
`project_id`, which only the entity's active members read and only a `manage_calendar` holder writes
([Policies.md](Policies.md#-shared-authorization-helpers)). Its first entry opens it through
`scheduling.open_entity_schedule` ([Functions.md](Functions.md)) when it has none yet. An entry
there that is not `passive` is busy time on the entity's own schedule, as any row on it is.

### `scheduling.availability_rules`

One weekly-recurring band of **working hours**. Availability is one layer (Decision #408): a
discovery call is booked anywhere inside these bands, and a session listing on the weekly fallback
too. The default availability template's mirror is the one writer of these rows; the profile and
Settings save the schedule without them.

| Column                              | Type                           | Notes                                                                                                                           |
| :---------------------------------- | :----------------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| `id`                                | uuid                           | PK.                                                                                                                             |
| `schedule_id`                       | uuid                           | FK → `schedules` (CASCADE).                                                                                                     |
| `kind`                              | `scheduling.availability_kind` | Always `working_hours` (the default; `save_owner_availability` refuses anything else). A `call_window` row predates #408: nothing reads it, and the next mirror save replaces it. |
| `weekday`                           | smallint                       | 0 = Sunday … 6 = Saturday (`CHECK 0–6`).                                                                                        |
| `start_minute` `end_minute`         | integer                        | Minutes from local midnight (`CHECK 0–1440`).                                                                                   |
| `label` · `is_active`               | text · boolean                 | Optional caption; soft-disable without deleting.                                                                                |
| `fee_amount_minor` · `fee_currency` | bigint · char(3)               | Decision #408: the price of a paid call that STARTS in this band, carried from the template rule it mirrors; NULL charges `call_settings`' fee. `CHECK > 0` · `CHECK ~ '^[A-Z]{3}$'`. Read by `fn_resolved_slot_fee` ([Functions.md](Functions.md) §2b). |
| `color_token`                       | text                           | Decision #698: the colour of the template rule this band mirrors, as on `recurrence_rules.color_token`: a stored `--swatch-*` name, or a picked lower-case `#rrggbb` (Decision #701); NULL is the default fill. The owner's `/calendar` draws the band's working-hours wash and edge in it. `CHECK (~ '^--[a-z][a-z0-9-]{0,58}$' OR ~ '^#[0-9a-f]{6}$')`; a reader maps an unknown name to the default (`pickedAccent`). |
| CHECK                               | —                              | `end_minute > start_minute` · `ck_availability_rule_fee`: both price columns or neither.                                        |

> **Touching bands are one span.** The mirror splits a working day where its price or its colour
> (Decision #698) changes, so two
> bands of a day may touch (09:00–12:00 and 12:00–17:00). The booking gate joins every run of
> touching bands before it asks whether a slot fits (`fn_band_covers`, [Functions.md](Functions.md)
> §2), and so do the slot grid and every reader that shows hours (`joinTouchingBands`), so the split
> moves no booking and no displayed hour. Bands of a day never OVERLAP (`save_owner_availability`).

> ⚠️ **A band cannot cross local midnight** (that CHECK). A provider taking calls 23:00–01:00
> expresses it as two bands, and a call must fit inside one. Deliberate: midnight-spanning bands
> would materially complicate every downstream free/busy query for a case no surface needs yet. A
> band may still END at midnight (`end_minute = 1440`), and since 2026-09-28 the booking gate
> accepts a slot that ends exactly there (`fn_band_covers`, [Functions.md](Functions.md) §3) — the
> slot grid (`slot-grid.ts`) had always offered a slot ending at 24:00, and the gate refused it.

### `scheduling.blackout_dates`

An absolute span overriding every band beneath it.

| Column                  | Type        | Notes                                         |
| :---------------------- | :---------- | :-------------------------------------------- |
| `id` · `schedule_id`    | uuid        | PK · FK → `schedules` (CASCADE).              |
| `starts_at` · `ends_at` | timestamptz | `CHECK ends_at > starts_at`.                  |
| `label`                 | text        | Owner-authored, default `'Unavailable'`.      |
| `label_is_public`       | boolean     | Default `false` — see the privacy note below. |

> **Privacy.** A published schedule's blackout **spans** are public (a visitor must see the gaps),
> but a label can be intimate ("Surgery", "Bereavement"), so `label_is_public` defaults to false.
> Since 2026-09-28 the rows themselves are readable by the schedule's own members only, and a visitor
> reads the spans through `scheduling.get_public_blackouts` ([Functions.md](Functions.md) §7), which
> returns `label` where `label_is_public` (or the caller may view the schedule) and the generic
> `Unavailable` otherwise. Before that the mask was a render-time convention, and a guest reading
> the table through PostgREST received the private label. See [Policies.md](Policies.md).

---

## 2. Events (`20260724102000`)

### `scheduling.events`

One positioned calendar entry — the persisted backing for the `CalendarEvent` projection.

| Column                            | Type                      | Notes                                                                                 |
| :-------------------------------- | :------------------------ | :------------------------------------------------------------------------------------ |
| `id`                              | uuid                      | PK.                                                                                   |
| `schedule_id`                     | uuid                      | Owner anchor → `schedules` (CASCADE).                                                 |
| `project_id` · `channel_id`       | uuid                      | Project anchor → `projects.projects` (CASCADE) · `comms.project_channels` (SET NULL). |
| `kind`                            | `scheduling.event_kind`   | Mirrors `CalendarEventKind` value-for-value.                                          |
| `status`                          | `scheduling.event_status` | Mirrors `CalendarEventStatus`.                                                        |
| `title` · `starts_at` · `ends_at` | text · timestamptz        | `ck_event_span`: `ends_at >= starts_at` — equal is a deadline, a point in time.       |
| `all_day` · `is_masked`           | boolean                   | `is_masked` → render `status` only, never `title`.                                    |
| `accent`                          | text                      | A CSS custom-property **name** (`--primary`, or a swatch its host picked, `--swatch-teal` — Decision #408), or a colour of the host's own as lower-case `#rrggbb` (Decision #701). `ck_event_accent` checks both shapes: the calendar paints a name through a probe and a hex as itself, with its ink from `getContrastForeground`. The composer writes a swatch or a hex (`EntryFieldsSchema.accent`, lower-cased on the way in); NULL takes the kind's colour. |
| `location` · `meta` · `href`      | text                      | Presentational.                                                                       |
| `description`                     | text                      | The agenda: rich-text HTML a host writes for attendees. Stored only after `sanitizeRichText` (`@projective/types/richtext`) rebuilds it from the editor's attribute-free tags, and rendered only through it again; `NULL` when it holds no prose. Withheld from a non-party by the privacy allow-list (`PUBLIC_EVENT_FIELDS`). |
| `meeting_provider` · `meeting_provider_label` · `meeting_pending` | text · text · boolean | The online room's provider (a slug, or `custom`; deliberately no FK), its display label, and "still to be minted". Readable wherever the row is. |
| `meeting_url` · `meeting_passcode` · `meeting_details` | text      | **The room.** Withheld from every client role at the COLUMN level (`00002520`, since 2026-09-28): a party — the creator, or someone seated — reads them through `scheduling.get_event_rooms`. See [Policies.md](Policies.md). `meeting_url` is https only (`ck_event_meeting_url_https`, since 2026-10-29): a schedule's manager writes the row directly and every party is shown it as a join link, so a `javascript:` URL was stored script. |
| `attendee_count` · `capacity`     | integer                   | Group-session counters (`CHECK >= 0`). On a group sitting's mirror, `capacity` is the cohort's `max_seats` and `attendee_count` its paid seats, kept current by `projects.fn_sync_sitting_mirrors` whenever a seat starts or ends. |
| `source_connection_id`            | uuid                      | → `integrations.user_connections` (SET NULL) when mirrored in.                        |
| `external_event_id`               | text                      | The provider's own id.                                                                |

| `external_sync`                   | boolean                   | Default `true`. `false` is the host's Projective-only: it keeps the entry off every person's Projective calendar, and takes it off if it is there (Decision #383, ruling R3). |
| `source_session_event_id`         | uuid                      | → `projects.session_events` (CASCADE) when mirroring a delivered session. Written by `fn_book_session_slot` (a 1-1: host + client on the roster) and `schedule_sitting` (a group sitting: **no roster**, so it blocks free/busy and both booking gates but is never put to a reschedule round, `trg_sitting_round_guard`). Either mirror is also anchored to the engagement (`project_id`), so no client policy writes it. |
| `recurrence_rule`                 | text                      | RFC 5545 RRULE, on a series **master** only (since 2026-11-03, Decision #375). The master is itself the first occurrence: its `starts_at` is DTSTART. Shape-only CHECK (≤ 400 characters, starts `FREQ=`), the same as `recurrence_rules.rrule`; a writer stores `serialiseRRule(parseRRule(x))`, never raw input. |
| `recurrence_parent_id`            | uuid                      | → `scheduling.events` (CASCADE): the master a later occurrence belongs to. Every occurrence is its own row, so the conflict gate, free/busy and coordination read concrete rows and the database never expands an RRULE. Indexed `idx_events_recurrence_parent` (`00004007`). |
| `recurrence_exdates`              | date[]                    | `NOT NULL`, default `'{}'`. A master's gaps (RFC 5545 EXDATE, Decision #712): the civil dates, in the schedule's zone, on which the series lays nothing because the occurrence there was detached to stand alone. A date rather than an instant, so a gap survives the series' time changing; the planner (`@projective/types` `series-edit.ts`) moves it when the series' days move. An occurrence taken off on its own stays linked and archived, and is folded in here at the series' next edit. Written only by `write_series`. |
| `routine_id`                      | uuid                      | The routine this entry is organised under (Decision #389). Composite FK `fk_event_routine` `(routine_id, schedule_id)` → `routines (id, schedule_id)`, `ON DELETE SET NULL (routine_id)`, so it can name a routine on its own schedule only. |
| `availability_behavior`           | text                      | `NOT NULL`, default `disruptive`, `CHECK IN ('disruptive', 'passive', 'tentative', 'out_of_office')` (Decision #701). Shown as Busy · Available · Tentative · Not working ⁄ Out of office. What every busy reader reads: `passive` gives the time away. `tentative` is a hold: the booking readers (`fn_has_conflicting_event`, `get_free_busy`) refuse a paid call or a service over it, but the owner's own clash check (`fn_detect_event_clashes`) lets a meeting with their teams through. `out_of_office` refuses every booking, as time off, and reads as Out of office in the owner's status (`org.fn_presence_calendar_now`). Set per entry, inherited on joining a routine, and held at `disruptive` for a commitment (`fn_guard_event_behavior`). |
| `created_by`                      | uuid                      | → `auth.users` (SET NULL).                                                            |
| `archived_at`                     | timestamptz               | Taken off the calendar by its host (Decision #328 (a)); never a delete. The same write sets `status = 'cancelled'`, which releases the time from free/busy and the booking gate. Readers skip archived rows. |
| CHECK                             | —                         | `schedule_id IS NOT NULL OR project_id IS NOT NULL` (always anchored).                |
| CHECK                             | —                         | `ck_event_recurrence_shape`: an occurrence (`recurrence_parent_id` set) carries no rule of its own · `ck_event_recurrence_not_self`: it never names itself. |
| CHECK                             | —                         | `ck_event_recurrence_exdates`: at most 500 gaps, and only a row with a rule (a master) keeps any (Decision #712). |
| CHECK                             | —                         | `ck_event_routine_anchor`: a routine needs a schedule and no project, so an engagement's meeting never joins one, and MATCH SIMPLE cannot let a NULL `schedule_id` past the FK. |
| UNIQUE                            | —                         | `(source_connection_id, external_event_id)` — the re-sync upsert key.                 |

> ⚠️ **A discovery call is not a new `kind`.** It is projected as a `booking`. A tenth kind would
> break the shipped calendar engine's exhaustive `Record<CalendarEventKind, …>` label/accent maps,
> turning a data change into a design-system change (root `CLAUDE.md` §3).

**A rostered event moves only through its negotiation.** `trg_guard_rostered_event` (BEFORE UPDATE
OR DELETE, since 2026-09-28) refuses a **client** role (`anon` / `authenticated`) deleting an event
that has any `event_attendees` row, or changing its `status` or `schedule_id`, or its `starts_at`
or `ends_at` while anybody seated can vote (`55000`) — so a schedule owner cannot step round the
12-hour lockout and the majority rule, or cascade a roster, its rounds and its log away (root
`CLAUDE.md` §5). A guest holds no vote, so an entry with only guests moves freely (Decision #391). The
service role is not refused. See [Functions.md](Functions.md) §9.

**Who made an entry is a fact, not a field.** `trg_event_creator` (BEFORE INSERT OR UPDATE OF
`created_by`) stamps a client role's insert with `auth.uid()` and holds the value on an update
(Decision #391). A client could write the column, which put somebody else's name on an invitation.

**A recurring series is one level deep and on one anchor.** `trg_guard_event_recurrence` (BEFORE
INSERT OR UPDATE OF `recurrence_rule`, `recurrence_parent_id`, `schedule_id`, `project_id`, since
2026-11-03) refuses (`23514`) an occurrence whose parent is not a master on the same `schedule_id`
and `project_id`, and a master that drops its rule or moves anchor while it still has occurrences.
It applies to every role. Since Decision #389 the composer writes one: a batch whose first entry
carries a rule lands as a master and its occurrences in ONE insert (`createEntries`), at most
`ENTRY_BATCH_MAX` of them, which is how far a series runs, because nothing yet extends one over a
horizon. `/calendar` import still expands series client-side (Decision #325). Both fields are
party-only (not in `PUBLIC_EVENT_FIELDS`).

**An entry can give its time away** (Decision #389). `passive` takes it out of
`fn_has_conflicting_event` and `get_free_busy`, so it stops blocking discovery calls, session bookings
and the `busy` auto-reply, and its copy at a provider goes out transparent. A commitment somebody else
relies on can never be passive: `trg_guard_event_behavior` refuses it (`55000`), for every role.

**A host's own entries are written as the host.** `/calendar` creates, edits and removes the
caller's entries through `POST` · `PATCH` · `DELETE /api/scheduling/events`
(`packages/backend/services/scheduling/live-entries.ts`), under the caller's JWT and the `Manage
scheduling events` policy — never the service role. A create, an edit or a removal may touch an
entry whatever its time; a new entry may start in the past (Decision #403, amending #328 (A)). A
removal is `status = 'cancelled'` + `archived_at = now()`; the first create on an account with no
schedule opens an unpublished one in the profile's zone.

---

### `scheduling.routines`

A person's named group of recurring entries (the gym, focused work, language study), so a cadence
reads as one thing on their agenda rather than as forty disconnected rows (Decision #389). A private
organising layer and nothing else: its members are ordinary rows of `scheduling.events`, so every
reader of concrete rows stays correct, and a routine never leaves Projective. There is no check-off,
completion or streak here, by rule (`PRODUCT_SPEC.md` §5).

| Column            | Type        | Notes                                                                                                                                                         |
| :---------------- | :---------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`              | uuid        | PK. `uq_routine_in_schedule (id, schedule_id)` is what the events' composite FK lands on.                                                                     |
| `schedule_id`     | uuid        | → `schedules` (CASCADE).                                                                                                                                      |
| `name`            | text        | 1–60 after trimming, `ROUTINE_NAME_MAX` in Zod.                                                                                                               |
| `slug`            | text        | `rtn-…` (Decision #88), minted by `security.fn_slug_guard('rtn')` and frozen. Global `UNIQUE (slug)`, which makes it unique per schedule too.                 |
| `color_token`     | text        | Default `--primary`. A CSS custom-property **name**, never a literal colour (CHECK on the shape).                                                              |
| `is_active`       | boolean     | `false` is archived. A routine is never deleted (root `CLAUDE.md` §5, no `DELETE` grant); its entries stay on the calendar and simply stop being grouped.     |
| `behavior`        | text        | Default `passive`, `CHECK IN ('disruptive', 'passive')`. What an entry takes on joining, and follows while it agrees (`trg_routine_behavior`). No busy reader reads this column. |
| `recurrence_rule` | text        | RFC 5545, shape-checked as `events.recurrence_rule` is. The cadence a NEW entry in this routine repeats on. Nothing is laid down from it alone.                 |
| `metadata`        | jsonb       | Default `{}`. Nothing authors it yet, and no client role may write it.                                                                                         |
| `created_at` · `updated_at` | timestamptz | `trg_routines_touch`.                                                                                                                              |

**A series moves whole.** A series lists once, so a half-moved one would list twice. `organise_event`
is the one door that puts an entry in or out of a routine, and it reaches every row of the series,
including a connected calendar's, through `connected_event_details.series_id`. A new occurrence a
provider rolls forward joins its siblings in `fn_apply_busy_sync`.

## 2b. Event coordination (`00000022`, FK in `00000031`)

`scheduling.events` positions an occurrence on a grid; these six tables record the negotiation
around it — who is coming, how a time gets moved, what has happened to it, and what was attached.
They are the persisted backing for the `@projective/types/scheduling` `coordination.ts` shapes
(`EventAttendee`, `EventReschedule`, `RescheduleProposal`, `EventHistoryEntry`).

**Read by the parties, written only by the service.** Every one of them is readable through
`scheduling.fn_can_see_event_coordination` ([Functions.md](Functions.md) §9) and carries **no client
write policy**: the 12-hour lockout, who may put a slot on the ballot, one vote per attendee per
round and the majority rule have one implementation
(`packages/backend/services/scheduling/coordination-plan.ts` over the SSOT's pure predicates), and a
direct PostgREST write would bypass every one of them. The scheduling service writes as the service
role after those rules have run (`live-coordination-writes.ts`).

### `scheduling.event_attendees`

| Column         | Type                       | Notes                                                                                           |
| :------------- | :------------------------- | :---------------------------------------------------------------------------------------------- |
| `id`           | uuid                       | PK — the key a vote and a per-attendee write address.                                           |
| `event_id`     | uuid                       | → `events` (CASCADE).                                                                           |
| `user_id`      | uuid                       | → `org.users_public` (SET NULL). Nullable, so an invitee with no account is still a seat.       |
| `role`         | `scheduling.attendee_role` | `host` · `participant` · `optional`. `optional` changes the RSVP, never the vote: a reschedule's majority is counted over every seat with an account except the host's, optional seats included (`eligibleVoterCount`, `fn_event_has_voters`, `get_session_workspace`; Decision #343, ruling C6 D5). |
| `response`     | `scheduling.rsvp_response` | `pending` is a real answer ("has not replied"), not the absence of one.                         |
| `responded_at` | timestamptz                | `ck_attendee_pending_unanswered`: `pending` ⇒ `NULL`, so clearing an answer clears its instant. |
| `note`         | text                       | ≤ 280.                                                                                          |
| `email`        | text                       | ≤ 320, always lower case. The address of a seat with no account (a guest, Decision #391). Withheld from client roles, because every party reads this table; a host reads it through `get_guest_addresses`. "Required when `user_id` is NULL" holds at `invite_to_event`, not in a CHECK, because `ON DELETE SET NULL` would then refuse a profile teardown. Cleared on a claim, and 30 days after the entry ends. |
| `archived_at`  | timestamptz                | Set when the host withdraws the invitation, never deleted (root CLAUDE.md §5). An archived seat is no seat: every predicate and read skips it, and inviting the person again restores the row. |
| UNIQUE         | —                          | `(event_id, user_id)` — a registered user holds one seat, so cannot vote twice.                 |

`uq_event_attendee_email` (`00004007`) holds one seat per address on an entry, on
`(event_id, lower(email)) WHERE email IS NOT NULL`. It keeps archived seats, so inviting a withdrawn
address restores the row.

`isViewer` is deliberately not a column: it is a fact about who is ASKING, resolved per request by
identity (`live-calendar.ts` seats a reader where `user_id = auth.uid()`).

### Guests (Decision #391)

A guest is a seat held by an address. They have no session, so they hear by mail and act through a
link. All four tables are definer-only: RLS on, no policy, no client grant, because a host who could
read or write them could answer for their own guests.

**`scheduling.guest_links`** is every link mailed to a guest, one per email, so a link in use says
which message it came from. `token_hash` is UNIQUE and holds only the SHA-256, like
`org.email_verification_tokens`: the raw value lives in that email alone. `revoked_at` is set when
the seat is withdrawn or claimed, and a guest asked again gets a new link. The code that proves the
inbox before a call sits here too: `code_hash`, `code_expires_at` (the entry's end), `code_sent_at`,
and two brakes on whoever holds a link, `code_sends` (10) and `code_misses` (5, reset by a new code).

**`scheduling.guest_mail`** is what still has to reach a guest's inbox, written in the transaction
of the move it announces. It names a seat rather than copying an address. `kind` is `invite`,
`moved` or `withdrawn`. `due_at` holds back a new time that is over its address's limit.
`claimed_at` and `attempts` are the sweep's; `sent_at` ends a row, and `failed_at` is what the host
sees as "Email not delivered": five refusals, an address the suppression list refuses, or a hard
bounce. `provider_ref` is Resend's message id for the send (unique while set), which its webhook
quotes, so `comms.fn_record_delivery_event` finds the row and its address (Decision #391 (o)).

**`scheduling.guest_mail_quota`** is what each person and each address has used today, PK
`(subject, day)`, `subject` being a user's id or an address's hash. A row of its own rather than a
count of the queue, because a count cannot see another transaction's rows and forgets whatever is
deleted. `fn_spend_guest_quota`'s upsert serialises on it, and a refused invitation raises, which takes
its spending back with it.

**`scheduling.guest_mail_opt_outs`** is the addresses that asked for no more, as `email_hash` alone,
so an opt-out does not keep the address it refuses.

### `scheduling.event_reschedules`

One ROUND of a negotiation. `round` counts from **zero**; `resolved`, `lapsed` and `withdrawn` all
end a round, and a fresh proposal opens round `n + 1` with an empty ballot, which is what stops a
withdrawn round becoming a dead end.

| Column                            | Type               | Notes                                                                                              |
| :-------------------------------- | :----------------- | :------------------------------------------------------------------------------------------------- |
| `event_id` · `round`              | uuid · integer     | UNIQUE together (`uq_reschedule_round`).                                                           |
| `mode`                            | text               | `counterparty` (two people) · `vote` (three or more) — a property of the head count, never chosen. |
| `status`                          | text               | `none` · `collecting` · `awaiting_counterparty` · `voting` · `resolved` · `lapsed` · `withdrawn`.  |
| `opened_by_user_id` · `opened_at` | uuid · timestamptz | `ck_reschedule_opened`: only `none` has no opening instant.                                        |
| `resolves_at`                     | timestamptz        | The vote deadline, capped at the event's own lockout; maintained by trigger. `NULL` once `withdrawn`. |
| `resolved_proposal_id`            | uuid               | `ck_reschedule_resolved_names_winner`: set **iff** `resolved`. FK below.                           |
| `decided_at` · `decided_by_user_id` | timestamptz · uuid | Stamped by `close_reschedule_round` on every ending; the decider is `NULL` when nobody decided by hand (a deadline, a last ballot). `ck_reschedule_decided`: only an ending has one. The provider-move backstop reads both (`projects.fn_cancel_terms`, Decision #343, ruling C2 (b)). |

**The winner's FK is composite, in `00000031_tables_fk_scheduling.sql`.** `reschedule_proposals`
references this table back, so the pair is circular and the constraint lives in the trailing FK file
(root `CLAUDE.md` §1): `(resolved_proposal_id, id) → reschedule_proposals (id, reschedule_id)`. A
single-column key would prove the winner is _a_ proposal; the composite one proves it is a proposal
**on this round**.

### `scheduling.reschedule_proposals`

A slot offered on a round. `ck_proposal_span` (`ends_at > starts_at`, strict — a replacement meeting
is not an instant — and at most 24 hours long, `RESCHEDULE_SLOT_MAX_HOURS`), `ck_proposal_role`
(`host` · `attendee`), `ck_proposal_host_preapproved` (a host's own slot is on the ballot on
arrival; an attendee's waits for the host's approval), `uq_proposal_slot` (the same slot twice would
split the vote), and `uq_proposal_in_reschedule (id, reschedule_id)` — the target the composite FKs
point at. The `trg_cap_reschedule_proposals` trigger ([Functions §9](Functions.md)) holds what a
CHECK cannot, because it has to read the event and count sibling rows (Decision #343, ruling C6 D8):
a slot keeps its event's length, a round holds at most twelve rows (`RESCHEDULE_PROPOSALS_MAX`), and
one attendee has at most three unapproved rows on it (`RESCHEDULE_ATTENDEE_PROPOSALS_MAX`; the
host's are outside the quota). A row is written, or approved, only while its round is open
(`trg_guard_reschedule_proposal_write`), and on a live vote the same statement re-stamps the round's
`resolves_at` (`fn_vote_deadline`). An attendee's slot the host ACCEPTED on a 1-on-1 is marked
approved as the round closes on it.

### `scheduling.proposal_votes`

One ballot. `reschedule_id` is denormalised so
`uq_one_vote_per_attendee_per_round
(reschedule_id, attendee_id)` can hold the rule — one vote per
attendee per NEGOTIATION, not per slot — and the composite FK
`(proposal_id, reschedule_id) → reschedule_proposals (id, reschedule_id)` makes the copy
unfalsifiable. Immutable once cast (no `updated_at`). Cast only on a round that is `voting`
(`trg_guard_reschedule_vote_write`, [Functions §9](Functions.md)).

### `scheduling.event_history`

The append-only log (`kind`: `created` · `edited` · `rescheduled` · `proposal` · `vote` · `rsvp` ·
`attachment` · `meeting_link` · `cancelled`). `actor_user_id` → `auth.users` (SET NULL) — `NULL` is
the honest actor for a vote that closed on its own deadline. `target_id` is a flat id (a proposal,
an attendee), never a path. `unread` is deliberately not a column: it is a fact about a reader, so
the live read reports every line as read until a per-viewer marker exists.

### `scheduling.event_attachments`

A JOIN onto `files.items` (CASCADE), not a copy — one asset, one owner, many anchors.

### `scheduling.event_reminders`

One person's own alerts for one entry, overriding their default (Decision #388). Primary key
`(event_id, user_id)`, both CASCADE. `reminders` is `jsonb NOT NULL`, shaped by `EntryRemindersSchema`
(`@projective/types/scheduling`): at most 5 of `{ minutes, channel }`, `minutes` 0–10080 and `channel`
`in_app`, `email` or `both`. A `both` ("In-app & Email") is stored as written and is one of the 5;
`fn_reminder_rows` expands it into an in-app alert and an email alert. `normalizeReminders` keeps one
alert per lead, so `in_app` and `email` at one lead are written as one `both`. `[]` switches the
entry's alerts off for them; no row follows their default
(`org.user_preferences.ui_settings.calendar_reminders`). A table, not a list on the event: two people
on one meeting want different leads, an attendee cannot write the event row, and a project's events
take no client write at all. Only entries `fn_event_takes_reminders` admits are given one. Written by
the person themselves, and read back through `fn_reminder_rows`, which skips a malformed element, so a
write straight through PostgREST cannot fail the sweep for everyone.

---

## 3. Discovery calls (`20260724103000`)

A discovery call is a **top-of-funnel conversion tool, not a deliverable**: it creates no project,
stage, or ticket, never enters the `PRODUCT_MANAGEMENT.md` §3.1 delivery state-machine, and is not
work in hand for the delivery forecast. See `PRODUCT_SPEC.md` §Discovery & Courtesy Calls.

### `scheduling.call_settings`

The provider's booking configuration, one row per schedule (PK is `schedule_id`).

| Column                                             | Type             | Notes                                                                            |
| :------------------------------------------------- | :--------------- | :------------------------------------------------------------------------------- |
| `accepts_calls`                                    | boolean          | Master switch, default `false`.                                                  |
| `courtesy_enabled` · `courtesy_duration_minutes`   | boolean · int    | Free calls. Duration `CHECK 5–240`, default 15.                                  |
| `courtesy_max_per_week` · `courtesy_cooldown_days` | integer          | Anti-abuse. `0` = unlimited / no cooldown.                                       |
| `paid_enabled` · `paid_duration_minutes`           | boolean · int    | Paid consultations. Duration `CHECK 5–480`, default 30.                          |
| `fee_amount_minor` · `fee_currency`                | bigint · char(3) | The `(amount_minor, currency)` pair — same money model as `finance`, not a fork; `fee_currency` CHECK `^[A-Z]{3}$`. |
| `buffer_before_minutes` · `buffer_after_minutes`   | integer          | The burnout guard (`CHECK 0–240`; after defaults to 10).                         |
| `min_notice_minutes` · `max_advance_days`          | integer          | How close / how far ahead a request may land (default 720 min / 60 days).        |
| `auto_confirm`                                     | boolean          | True → a request inside the working hours skips host approval.                   |
| `agenda_required`                                  | boolean          | The anti-tyre-kicker field. Default `true`.                                      |
| `preferred_provider_slug`                          | text             | → `integrations.providers` (SET NULL); null falls back to the active connection. |
| CHECK `ck_paid_call_priced`                        | —                | `paid_enabled` ⇒ a positive fee **and** a currency.                              |

### `scheduling.call_platforms`

The conferencing platforms a host OFFERS for a call, in their preferred order (Decision #108).

| Column          | Type     | Notes                                                                 |
| :-------------- | :------- | :-------------------------------------------------------------------- |
| `schedule_id`   | uuid     | FK → `scheduling.schedules` (CASCADE). PK with `provider_slug`.       |
| `provider_slug` | text     | FK → `integrations.providers` (CASCADE). A slug naming no provider is |
|                 |          | unrepresentable, which is why this is a table and not a `text[]`.     |
| `position`      | smallint | NOT NULL `DEFAULT 0`, `CHECK >= 0`. The host's preference order.      |

An **allow-list, not the truth about what can be minted**: a row offers nothing unless the host also
holds an ACTIVE `integrations.user_connections` row for that provider carrying the `conferencing`
capability, and the public offer (`PublicCallOffer.platforms`) is the INTERSECTION of the two. No
rows at all means "every connected conferencing provider" — what a host who never visited the
setting gets. `call_settings.preferred_provider_slug` stays the default pick within the offered set.
The Consultation modal's platform selector is bound to that resolved list and the booking write
refuses anything outside it (`platform_not_offered`). Zod: `CallPlatformSchema` /
`UpdateCallPlatformsSchema`.

### `scheduling.discovery_calls`

The booking record.

| Group        | Columns                                                                                                                                                                              |
| :----------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parties      | `host_schedule_id` · `host_user_id` · `requester_user_id` (`CHECK` host ≠ requester)                                                                                                 |
| Kind/state   | `call_type` (`courtesy`/`paid`) · `status` (see [the lifecycle](#the-discovery-call-lifecycle))                                                                                      |
| Slots        | `proposed_start`/`_end` (kept after a reschedule) · `proposed_by` (who made the proposal on the table; its counterparty accepts it) · `confirmed_start`/`_end` (null until confirmed, and cleared again by a reschedule) · `requester_timezone`                        |
| Intent       | `agenda` · `service_blueprint_id` → `marketplace.service_blueprints` (SET NULL) — the listing the call was booked ABOUT, or NULL for a call booked from the seller's profile         |
| Conferencing | `provider_slug` · `connection_id` · `meeting_url` · `meeting_external_id`                                                                                                            |
| Calendar     | `event_id` → `scheduling.events` (SET NULL)                                                                                                                                          |
| Money        | `fee_amount_minor` · `fee_currency` (CHECK `^[A-Z]{3}$`) · `payment_ref` · `escrow_id` · `session_event_id` → `projects.session_events` (RESTRICT) · `refund_amount_minor` · `penalty_amount_minor` |
| Lifecycle    | `proposed_at` · `responded_at` · `confirmed_at` · `cancelled_at` · `cancelled_by` · `cancellation_reason` · `is_late_cancel` · `completed_at` · `no_show_party` · `reschedule_count` |

Constraints worth knowing: `ck_call_confirmed_has_slot` (a confirmed call must have an agreed slot),
`ck_call_fee_matches_type` — **a paid call must carry its price and a courtesy call must not**
(free means free, enforced in-DB) — `ck_call_paid_has_sitting` — **a paid call names the sitting its
fee is held on**, unless it was declined or expired (its hold refunded), so no paid call is born or
confirmed with nothing behind it — and `ck_call_meeting_url_https` (the room is an https address
or nothing, as on `events`). `uq_discovery_calls_session_event` (partial, where set): one sitting
settles at most one call, and the call is found by its sitting.

**A paid call's money** (Decision #343, ruling C1, Option C; SCH-WP6). `session_event_id` is the
sitting on the host's hidden _Consultations_ engagement (`projects.projects.session_kind =
'consultation'`, [projects/Tables.md](../projects/Tables.md)) and `escrow_id` its one escrow, both
written by checkout (`finance.place_wallet_order` → `projects.fn_book_consultation`) before the call
row: a CHECK cannot be deferred, so the money exists before the row that needs it. The call is the
funnel record; the sitting and its escrow are released, refunded and disputed as any 1-1 sitting's.
`refund_amount_minor` records what a decline, an expiry or a withdrawal gave back.

> **Resolved — a paid call rides `finance.escrows` through its sitting** (scheduling (c); FDD X2).
> `finance.escrows.project_stage_id` is NOT NULL, so a standalone call could hold no escrow; the
> ruled path (Decision #343, ruling C1, Option C) is built (SCH-WP6): one hidden "Consultations"
> engagement per host on #211's session rail, whose stage the sitting's escrow names. A paid call is
> born only through checkout; `request_discovery_call` still refuses a paid request
> (`paid_unavailable`).

> ⚠️ **FLAGGED — cancellation economics.** `finance-model.md` §4 says a late session cancel forfeits
> 50%; `PRODUCT_SPEC.md` §Sessions says full forfeit (and wins per the hierarchy). That conflict is
> already logged and is **not** re-resolved here: the schema stores `refund_amount_minor` /
> `penalty_amount_minor` as recorded **outcomes**, so whichever rule a human ratifies is expressible
> without another migration. The **courtesy** rules are new and deliberate: a free call has no
> money, so a late cancel or no-show carries **no financial consequence** — it is a reliability
> signal only. Whether that signal feeds `security.penalties` / discovery rank is also flagged.
> **Both are now ruled** (Decision #375): a late cancel forfeits 100% (ruling C2 (a)), which is what
> the code already does (#171), and courtesy-call reliability feeds Standing at low weight, from
> presence-verified no-shows only, at most one mark per counterparty per 30 days (ruling C6, D7),
> which is not built yet.

#### The discovery-call lifecycle

```
proposed  → confirmed → completed
proposed  → declined            (host says no)
proposed  → expired             (unanswered for the proposal TTL, or until the slot began)
confirmed → cancelled           (either party; cancelled_by + is_late_cancel record which/when)
confirmed → no_show             (no_show_party records who)
```

A **reschedule is not a state**: it returns the row to `proposed`, increments `reschedule_count`,
and appends a `call_audit` line. Leaving `confirmed` for `proposed` also clears `confirmed_at`,
`confirmed_start` and `confirmed_end` (since 2026-09-28): free/busy, both parties' agendas and the
booking gate read `COALESCE(confirmed_*, proposed_*)`, so a stale confirmed pair kept the OLD time
occupied and left the new one bookable by somebody else. `declined` / `cancelled` / `completed` /
`no_show` / `expired` are terminal — nothing is hard-deleted (root `CLAUDE.md` §5). Enforced by
`scheduling.fn_enforce_call_transition` and mirrored in `PRODUCT_MANAGEMENT.md` §3.5.

> ⚠️ **Only the first arrow has a client door today.** A client creates a courtesy call through
> `request_discovery_call` (`proposed`, or `confirmed` under `auto_confirm`; a paid request is
> refused `paid_unavailable`), and a paid one through checkout (`finance.place_wallet_order`'s
> `discovery_call` line), which writes it the same way with its fee already held. A paid call then
> follows its sitting to `completed`, `no_show` or `cancelled` ([projects/Functions.md](../projects/Functions.md)). The client `UPDATE` policy and grant were
> removed on 2026-09-28 because either party could rewrite any column of the row
> ([Policies.md](Policies.md)). Every later move goes through a definer door that names who may make
> it ([Functions.md](Functions.md) §7c).
>
> **`proposed → expired` has its writer** (audit S-11): `scheduling.fn_expire_discovery_calls`, the
> `scheduling-expire-discovery-calls` job every 15 minutes, expires a request once it has waited
> `discovery_call_proposal_ttl_hours` (72) since `proposed_at` or once its proposed start has come,
> so an unanswered request stops holding the host's free/busy. It tells both people
> (`call.expired`). See [Functions.md](Functions.md) §7b.

### `scheduling.call_attendance`

The **"Digital Handshake"** presence log, fed by server-to-server conferencing webhooks
(`SYSTEM_ARCHITECTURE.md` §Conferencing). The evidence a call actually happened — the same role
`projects.session_attendance` plays for a delivered Session Service.

| Column                                             | Type        | Notes                                                         |
| :------------------------------------------------- | :---------- | :------------------------------------------------------------ |
| `call_id`                                          | uuid        | FK → `discovery_calls` (CASCADE).                             |
| `user_id`                                          | uuid        | SET NULL — the provider may report an unmappable participant. |
| `joined_at` · `left_at`                            | timestamptz | `CHECK left_at >= joined_at`.                                 |
| `source_provider_slug` · `external_participant_id` | text        | Which webhook asserted this, and its participant id.          |

One row per person per call (`uq_call_attendance_user`), kept in line with
`scheduling.presence_events` by `fn_sync_attendance_row`.

### `scheduling.call_audit`

One append-only line per transition, reschedule, or link generation: `action`, `actor_user_id`,
`from_status` → `to_status`, the slot as of that line, and a free-text `detail`. This is where a
reschedule lives, since it has no status of its own.

---

## 3b. Rooms and attendance (`00000022`; Decision #343, ruling C4; Decision #383)

All three tables are definer-only: RLS on, no policy, no client grant. A person reaches a room through
`scheduling.room_join` and the party reads ([Functions.md](Functions.md) §7d, §7e).

### `scheduling.rooms`

One row per meeting at a provider, whatever it belongs to: exactly one of `event_id`,
`session_event_id` or `call_id` (`ck_room_one_anchor`). `session_event_id` and `call_id` are each
UNIQUE. `event_id` is not, since Decision #700: a host who regenerates an entry's link retires the old
row and opens a new one, so an entry has at most one LIVE room (`uq_rooms_live_event`, partial on
`status NOT IN ('closing','closed')`) and keeps its retired ones, whose `/meet` addresses then answer
`replaced`. It is the mint queue, the record of whose meeting is whose, and the key attendance is
matched on. It holds no URL: a join link stays in the column its owner already withholds from
clients, so a bearer link has one home.

| Column                | Type        | Notes                                                                                   |
| :-------------------- | :---------- | :-------------------------------------------------------------------------------------- |
| `slug`                | text        | `rom-…`, minted by `fn_slug_guard('rom')` (Decision #88). What `/meet/[roomSlug]` takes. |
| `provider`            | text        | The meeting vocabulary, as on `events.meeting_provider`, `custom` included.             |
| `connection_id`       | uuid        | The connection it was minted on (SET NULL).                                             |
| `provider_meeting_id` | text        | Zoom meeting id, Meet space name or Graph onlineMeeting id. UNIQUE with `provider`.     |
| `provider_host_id`    | text        | The host's account at the provider, frozen at mint. Attendance matches the host on it.  |
| `registration`        | boolean     | People can hold personal links on this meeting: a licensed Zoom host only.              |
| `guarded`             | boolean     | The provider's own answer confirmed that holding this room's link is not enough to get in: registration Projective approves, a waiting room, a knock or a lobby (Decision #392). Never assumed. A manual link is never guarded. A record for an operator's case: no join and no money reads it. |
| `status`              | text        | `pending → minting → ready`; `failed`; `closing → closed`. A manual link is born `ready`. |
| `attempts` · `last_error` | smallint · text | Mint tries, capped by `room_mint_max_attempts`.                                     |
| `moved_at`            | timestamptz | The time changed after minting, so the provider's copy needs updating.                  |
| `regenerated`         | boolean     | NOT NULL DEFAULT false. Opened by `regenerate_entry_room` in place of a retired room (Decision #700); what its limits count. |
| `reconciled_at`       | timestamptz | The provider's own attendance record was read back. A failed read leaves this empty.    |

### `scheduling.room_registrants`

A person's own join link and the id their provider knows them by (ruling C4 (b)). Held by somebody
with an account (`user_id`) or a guest's seat (`attendee_id`), exactly one (`ck_room_registrant_holder`),
and one row each per room (`uq_room_registrant_holder`, on `(room_id, COALESCE(user_id, attendee_id))`).
UNIQUE `(room_id, registrant_id)`. Registration needs a licensed host at Zoom and has no twin at Meet
or Teams, so a room may have no rows here.

### `scheduling.presence_events`

Every join and leave, as reported (Decision #383 (b)). Append-only, and the source of truth for time
in the room: `session_attendance` and `call_attendance` keep one row per person, first join to last
leave, which is a span and not attendance. Holds no email, display name or IP. `attendee_id` names a
guest's seat, where the person has no account (`matched_by` `guest_link`), and for a guest's own press
`participant_key` is a device key: a hash salted by their link, so it means nothing anywhere else.

| Column              | Type        | Notes                                                                                                |
| :------------------ | :---------- | :---------------------------------------------------------------------------------------------------- |
| `room_id`           | uuid        | FK → `rooms` (RESTRICT): evidence outlives a cancellation.                                           |
| `idempotency_key`   | text        | UNIQUE with `room_id`. The provider's event id, a reconcile's key or a click's.                      |
| `action`            | text        | `joined` · `left` · `waiting` · `join_click` (pressing join in Projective: evidence, never presence). |
| `occurred_at`       | timestamptz | When it happened at the provider. `recorded_at` is when it arrived.                                  |
| `source`            | text        | `webhook` · `reconcile` · `platform`.                                                                |
| `matched_by`        | text        | `host_account` · `registrant` · `email` (weaker evidence) · `sole_attendee` · `session` · `unmatched`. |
| `user_id`           | uuid        | SET NULL. Empty exactly when `unmatched`.                                                            |
| `participant_key`   | text        | A hash, enough to tell one unmatched participant from another.                                       |

---

## 3c. Outbound mirrors (`00000022`; Decision #383, ruling R3)

Calendar sync is two one-way flows. Busy time comes in as `scheduling.events` of kind `busy`, with no
title. A person's Projective events go out to a separate Projective calendar at their provider, one
row here per copy. So does an agreed discovery call, to each party who publishes. A call anchors its
rows itself and has no `scheduling.events` row, because one would hold the call's own slot against
its move (`fn_has_conflicting_event` has no `p_exclude_call`) and be editable as an entry. A
recurring series goes out as its materialised occurrences, so a row is always one occurrence. A copy
is written and never read back: an edit made at the provider is overwritten by the next change here.
Definer-only: RLS on, no policy, no client grant. Zod: `EventMirrorRowSchema`.

### `scheduling.connected_event_details`

What an entry mirrored in from a connected calendar says (Decision #387). Its owner's alone: the
`scheduling.events` row keeps only the masked span, because an events row is also read by platform
admins and by projections built for other people. RLS on, no policy and no client grant; the owner
reads it through `get_own_event_details`, and the sync writes it in `fn_apply_busy_sync`. A row goes
when its entry is archived, so disconnecting leaves nothing here.

| Column            | Type | Notes                                                                                     |
| :---------------- | :--- | :---------------------------------------------------------------------------------------- |
| `event_id`        | uuid | PK → `scheduling.events` (CASCADE).                                                       |
| `title`           | text | `CHECK` ≤ 200.                                                                            |
| `location`        | text | `CHECK` ≤ 160.                                                                            |
| `description`     | text | `CHECK` ≤ 8000. Can hold HTML, so it reaches the DOM only through `sanitizeRichText`.     |
| `series_id`       | text | `CHECK` ≤ 1024. The provider's id for the series this is one occurrence of.               |
| `recurrence_rule` | text | `CHECK` ≤ 400, `^FREQ=`. The series' repeat. Nothing expands it: each occurrence is a row. |
| `join_url`        | text | `CHECK` ≤ 600, `^https://`. The entry's own meeting at the provider. A link is its own access control, so it stays here with the rest. |

### `scheduling.event_mirrors`

| Column              | Type        | Notes                                                                                                     |
| :------------------ | :---------- | :---------------------------------------------------------------------------------------------------------- |
| `event_id`          | uuid        | FK → `events` (**SET NULL**, not CASCADE: an event gone from here still has a copy to remove there).      |
| `call_id`           | uuid        | FK → `discovery_calls` (**SET NULL**, for the same reason). `ck_mirror_one_anchor`: at most one of the two, and neither once the anchor is deleted. |
| `connection_id`     | uuid        | FK → `integrations.user_connections` (CASCADE). UNIQUE with `event_id` (`uq_event_mirror`) and with `call_id` (`uq_call_mirror`). |
| `external_event_id` | text        | The provider's id for its copy. NULL until the first write lands.                                         |
| `version`           | text        | Google's etag, Graph's changeKey. Stored, never compared.                                                 |
| `dirty_at`          | timestamptz | The queue: when the copy went out of date, or a later instant while a failure backs off. NULL is settled, or given up on after eight failures until the event next changes. |
| `claimed_at`        | timestamptz | A run holding the row, a 10-minute lease, so no copy goes out twice at once.                              |
| `attempts`          | smallint    | Failures since the last success or change.                                                                |
| `last_error`        | text        | A provider's status, ≤ 200 characters.                                                                    |

Indexes `idx_event_mirrors_due` (partial, `dirty_at`) and `idx_event_mirrors_connection`.

---

## 4. Presets & recurrence (`00000022`, FK in `00000031`, Decision #217)

The weekly bands above (`availability_rules`) say "Mondays 09:00–17:00". A seller with more than one
rhythm, such as split shifts, a fortnightly Saturday, "the 2nd Tuesday", "skip the 12th unless it's a
Thursday" or a different pattern for one service, needs **named rule sets**. These are
`availability_presets`, under the owner's one schedule (`UNIQUE (owner_type, owner_id)` is
unchanged), each holding RFC 5545 recurrence rules with up to six bands apiece.

### The TypeScript evaluator is the authority

A rule's meaning lives in **one** place: `@projective/types/scheduling` (`rrule.ts` parses and
serialises the RFC 5545 subset, `recurrence.ts` compiles an authored draft to an RRULE, and
`evaluate.ts` turns a preset into absolute spans per local date: add, then replace by priority, then
subtract, then blackouts — one layer, working hours, Decision #408). The database **never expands an
RRULE**. A second implementation in SQL would drift from the first. So:

- **`recurrence_rules.rrule`** stores the normalised rule. The database checks only its shape
  (`FREQ=` prefix, at most 400 characters). The service re-validates every rule with the TypeScript
  parser before `scheduling.save_availability_preset` stores it (Decision #217 flag (d)).
- **`availability_occurrences`** stores what the evaluator produced: absolute `timestamptz` spans of
  working hours, each naming the rules whose bands drew it. The scheduling service compiles a preset
  after every save and writes the spans through the service-role door
  `scheduling.replace_preset_occurrences` ([Functions.md](Functions.md) §10).
- **The booking gate reads the spans, not the rules.** `fn_band_covers` with a blueprint answers
  from the occurrences when the blueprint's preset has been compiled over the slot's dates, and from
  the weekly bands otherwise ([Functions.md](Functions.md) §3).

### The horizon

Compilation covers a rolling window, from today to **+120 days**. `compiled_from` and
`compiled_through` are the preset-local dates the spans cover. Both are NULL until the first
compile, and they are reset to NULL whenever a rule, a band or the schedule's time zone changes
(`trg_invalidate_preset_compilation`), because the old spans no longer describe the rules. A nightly
job (`scheduling-availability-horizon`, 03:05 UTC, #203 registry; owned by the service layer, C7)
recompiles any preset whose `compiled_through` falls before today + 90 days. A slot outside the
compiled window (not compiled yet, past the horizon, or invalidated and awaiting recompile) falls
back to the weekly bands. It is never refused only because the compile has not caught up.

**Discovery calls and `/[handle]/availability` stay on the weekly bands** (ruling (d)). The default
preset's weekly-expressible rules are mirrored into `availability_rules` by the service when it is
saved, split where a rule's price changes, the higher price where two rules overlap (`pricedBands`,
Decision #408). Retiring the weekly model is a follow-up.

### `scheduling.availability_presets`

| Column                              | Type                      | Notes                                                                                                                                                                         |
| :---------------------------------- | :------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                | uuid                      | PK.                                                                                                                                                                           |
| `schedule_id`                       | uuid                      | FK → `schedules` (CASCADE). The preset is evaluated in **this schedule's** time zone; it has none of its own.                                                                 |
| `scope`                             | `scheduling.preset_scope` | `library` (shared; edits flow to every bound service) or `service` (a fork for one service). Default `library`.                                                               |
| `blueprint_id`                      | uuid                      | FK → `marketplace.service_blueprints` (CASCADE): the service a fork belongs to. `CHECK (scope = 'service') = (blueprint_id IS NOT NULL)`; `trg_preset_guard` requires a service sold from this schedule. |
| `slug`                              | text                      | The opaque, permanent `avp-` address (Decision #88; since 2026-11-03, Decision #375). `NOT NULL`, no DEFAULT: `trg_availability_presets_slug` (`security.fn_slug_guard('avp')`, `00001890`) mints it on insert and refuses a change. `ck_availability_presets_slug_shape` · `availability_presets_slug_key UNIQUE (slug)`, which also makes it unique within a schedule. Never derived from `name`. |
| `name` · `description`              | text                      | 1–60 characters (trimmed) · up to 200.                                                                                                                                        |
| `is_default`                        | boolean                   | `CHECK (NOT is_default OR scope = 'library')`. At most one live default per schedule (`uq_availability_presets_one_default`, `00004007`).                                      |
| `compiled_from` · `compiled_through` | date                      | The compiled window (both NULL, or both set with `through >= from`). Written only by `replace_preset_occurrences`; a client holds no UPDATE grant on them.                    |
| `archived_at`                       | timestamptz               | Presets are archived, never deleted (no DELETE grant).                                                                                                                       |
| `created_at` · `updated_at`         | timestamptz               | `trg_availability_presets_touch`.                                                                                                                                             |

A live library preset's name is unique per schedule, case-insensitively
(`uq_availability_presets_library_name`). A fork may carry its origin's name.

### `scheduling.recurrence_rules`

| Column                      | Type                           | Notes                                                                                                         |
| :-------------------------- | :----------------------------- | :------------------------------------------------------------------------------------------------------------ |
| `id` · `preset_id`          | uuid                           | PK · FK → `availability_presets` (CASCADE).                                                                   |
| `kind`                      | `scheduling.availability_kind` | Always `working_hours` (Decision #408): `save_availability_preset` refuses a call window, and a stored one predating it is left out on read. |
| `effect`                    | `scheduling.rule_effect`       | `add` · `replace` (the day's bands become this rule's) · `subtract` (no bands = the whole day off).           |
| `rrule`                     | text                           | Normalised RRULE, DTSTART carried as `starts_on`. `CHECK` length ≤ 400 and `~ '^FREQ='` (shape only).          |
| `starts_on` · `ends_on`     | date                           | DTSTART (fixes bi-weekly parity) · UNTIL, inclusive, NULL open-ended. `CHECK ends_on >= starts_on`.           |
| `priority`                  | smallint                       | 0–99, default 50. Breaks ties between `replace` rules on one date.                                             |
| `unless_weekdays`           | smallint[]                     | The authored "unless it is …" weekdays (0 = Sunday), at most six. Already compiled into the RRULE's `BYDAY`.   |
| `label` · `is_active`       | text · boolean                 | Up to 80 characters · soft-disable.                                                                            |
| `position`                  | smallint                       | 0–63: the rule's order in the editor (64 rules per preset at most).                                           |
| `fee_amount_minor` · `fee_currency` | bigint · char(3)       | Decision #408: a paid call's price inside this rule's bands, overriding `call_settings`' fee; NULL inherits it. `CHECK > 0` · `CHECK ~ '^[A-Z]{3}$'` · `ck_recurrence_rule_fee` (both or neither). A `subtract` rule carries none (`ck_recurrence_rule_subtract_fee`, `AvailabilityRuleDraftSchema`). Drawn in the editor only once paid calls are live. |
| `color_token`               | text                           | Decision #408: the swatch the rule is drawn in, a token NAME (`--swatch-teal`, `packages/types/scheduling/swatches.ts`), or a colour the owner picked as lower-case `#rrggbb` (Decision #701); `CHECK` on both shapes. NULL is the default hours fill. |
| `created_at` · `updated_at` | timestamptz                    | `trg_recurrence_rules_touch`.                                                                                 |

### `scheduling.recurrence_rule_bands`

`(rule_id, position)` PK, `position` 0–5 (six bands per rule), `start_minute` · `end_minute` in
minutes from local midnight with the same span CHECK as `availability_rules`: a band never crosses
midnight. FK → `recurrence_rules` (CASCADE).

### `scheduling.availability_occurrences`

| Column                  | Type                           | Notes                                                                                  |
| :---------------------- | :----------------------------- | :------------------------------------------------------------------------------------- |
| `preset_id`             | uuid                           | FK → `availability_presets` (CASCADE).                                                 |
| `kind`                  | `scheduling.availability_kind` | Always `working_hours` (`replace_preset_occurrences` refuses anything else).          |
| `starts_at` · `ends_at` | timestamptz                    | `CHECK ends_at > starts_at`. The evaluator joins touching spans, across midnight too. |
| `rule_ids`              | uuid[]                         | The rules whose bands drew the span (the day's `replace` winner alone); checked to be this preset's on write. |
| PK                      | —                              | `(preset_id, kind, starts_at)`, which is also the gate's lookup.                       |

Read-only to the client (the schedule's own side reads it); written only by
`replace_preset_occurrences`.

### Binding a service: `marketplace.service_blueprints.availability_preset_id`

The column lives on the blueprint (`00000014`). Its FK →
`availability_presets` `ON DELETE SET NULL` is in `00000031`, because the two tables reference each
other. **NULL means the schedule's default preset.** `trg_blueprint_preset_binding` adds what an FK
cannot say: the bound preset is live (not archived), sits on the blueprint owner's schedule (the
team's for a team listing, else the seller's own `user` or `freelancer` schedule), and, when it is a
`service` fork, is this blueprint's. `scheduling.fn_preset_for_blueprint` resolves the effective
preset: the bound one, else the default, else NULL.

**Seeds.** Every seeded schedule has one default library preset copied from the "general" template
of `SCHEDULE_TEMPLATES` (generated by `supabase/seeds/gen/emit-scheduling.ts`, never hand-copied),
and every seeded Session and Group Session blueprint is bound to its owner's. None is compiled, so
the gate reads the seeded weekly bands until the scheduling service compiles them.

---

## Enums added

```sql
CREATE TYPE scheduling.owner_type        AS ENUM ('user', 'freelancer', 'team', 'business', 'enterprise');
CREATE TYPE scheduling.availability_kind AS ENUM ('working_hours', 'call_window');   -- one layer since #408: only working_hours is written
CREATE TYPE scheduling.event_kind        AS ENUM ('deadline','milestone','sync','session','booking','availability','busy','holiday','general');
CREATE TYPE scheduling.event_status      AS ENUM ('confirmed','tentative','busy','available','cancelled');
CREATE TYPE scheduling.call_type         AS ENUM ('courtesy', 'paid');
CREATE TYPE scheduling.call_status       AS ENUM ('proposed','confirmed','declined','cancelled','completed','no_show','expired');
CREATE TYPE scheduling.call_party        AS ENUM ('host', 'requester', 'both');
CREATE TYPE scheduling.call_action       AS ENUM ('requested','confirmed','declined','rescheduled','cancelled','completed','marked_no_show','expired','link_generated','reminder_sent');
CREATE TYPE scheduling.rule_effect       AS ENUM ('add', 'replace', 'subtract');   -- Decision #217
CREATE TYPE scheduling.preset_scope      AS ENUM ('library', 'service');           -- Decision #217
```

See [Policies.md](Policies.md) for RLS and [Functions.md](Functions.md) for the booking gate.
