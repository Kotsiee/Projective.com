# scheduling Schema: Policies

RLS is **always on** for `scheduling`. The schema's posture differs from `finance`'s hidden ledger:
a schedule is meant to be **partly public** — a visitor must be able to see when someone is free in
order to book them — so the model is **shape is public, content is not**.

## The visibility tiers

| Tier                    | Who                                                                                             | Sees                                                                                                                                                                  |
| :---------------------- | :---------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Visitor** (`anon`)    | Anyone, only when `fn_schedule_is_public` — the schedule is published **and** its owner's profile is visible | Bands, blackout **spans** (`get_public_blackouts`, label masked), free/busy **spans** (`get_free_busy`), the public call offer — never an event row, never a blackout row |
| **Owner side**          | `fn_owner_visible` — self / team / business / enterprise                                      | Everything on the schedule, except an event's **room** unless they created it or are seated on it                                                                    |
| **Project participant** | `projects.has_project_access` on the event's engagement                                         | A project event's row — its time, title and kind — but not its room, and not its coordination unless they are a party                                                |
| **Event party**         | Seated on the event, or its creator (coordination also admits whoever manages its schedule)     | That event's row, its room (`get_event_rooms`), its roster, negotiation, log and attachments                                                                         |
| **Call party**          | The two people on a `discovery_calls` row (+ admins)                                            | That call, its attendance log, its audit trail                                                                                                                        |

Availability presets, their rules and bands are **managers only**, and compiled occurrences are
read by the owner side (Decision #217, below). Neither is visitor-readable, and nor are routines
(Decision #389, below).

A discovery call is **never** readable by `anon` — there is deliberately no visitor policy on
`discovery_calls`, `call_attendance`, or `call_audit`. `rooms`, `room_registrants`, `presence_events`,
`guest_links`, `guest_mail`, `guest_mail_opt_outs`, `guest_mail_quota`, `event_mirrors` and
`connected_event_details` have no client grant at all. `discovery_calls.meeting_url` and
`meeting_external_id` are withheld at the column level, and a party joins through `/meet`. Since
2026-09-28 the same holds for
`scheduling.events` and `blackout_dates` rows: a visitor's whole view of a schedule is two definer
reads (`get_free_busy`, `get_public_blackouts`) and four visitor-readable configuration tables
(`schedules`, `availability_rules`, `call_settings`, `call_platforms`).

## 🛡️ Shared authorization helpers

All `SECURITY DEFINER` (so a policy reads membership tables without RLS recursion) — mirroring the
`finance.fn_owner_visible` / `fn_can_view_wallet` pattern rather than inventing a second one.

- **`scheduling.fn_owner_visible(owner_type, owner_id)`** — may the caller see this owner's schedule
  internals? Self for `user`/`freelancer`; `org.is_active_team_member` /
  `org.is_active_business_member` / `org.is_enterprise_member` for the shared kinds; or
  `security.is_admin()`.
- **`scheduling.fn_owner_manages(owner_type, owner_id)`** — may the caller **mutate** it?
  Deliberately narrower: an individual owns their schedule outright; a team's or a business's is
  managed by a member holding the **`manage_calendar`** workspace capability
  (`org.fn_member_can(kind, id, 'manage_calendar')`; the owner, admin and lead presets carry it, and a
  custom role or a per-member override may grant it); an enterprise's by any enterprise member.
  Owner ruling, Decision #725, which settled the flag this note carried: until then a team's was
  managed by a `bind_seat` holder (`org.is_team_lead`) and a business's by **any** active member.
  Managing covers the schedule's hours and the entity's own private entries alike.
- **`scheduling.fn_can_view_schedule(schedule_id)`** / **`fn_can_manage_schedule(schedule_id)`** —
  resolve a schedule to its owner then defer to the two above. Reused by every child table's policy.
- **`scheduling.fn_schedule_is_public(schedule_id)`** — `is_published` **and**
  `org.fn_profile_visible` of the schedule's owner (a `user` / `freelancer` schedule is checked as
  the `user` profile, the shared kinds as themselves). Since 2026-09-28: publishing a schedule does
  not publish a profile its owner has hidden (a `private` individual, a suspended team), and before
  this a visitor could list a private profile's published schedule through PostgREST while the
  profile's own availability page answered 404. Granted to `anon` as well, because it gates every
  visitor read path — the `schedules`, `availability_rules`, `call_settings` and `call_platforms`
  SELECT policies, `get_free_busy`, `get_public_blackouts` and `request_discovery_call` all key on it.
- **`scheduling.fn_is_event_attendee(event_id)`** — is the caller seated on this event? The roster
  arm of the `events` SELECT policy (below). `EXECUTE` to `authenticated` and `service_role` only.
- **`scheduling.fn_is_call_party(call_id)`** — is the caller the host or the requester? Gates the
  call attendance/audit reads.

## 📅 Availability (`20260724100000`)

`scheduling.schedules` and `availability_rules` each carry the same pair: a **visitor-or-owner
SELECT** and an **owner-only ALL**.

```sql
CREATE POLICY "View published or own schedule" ON scheduling.schedules FOR SELECT TO anon, authenticated
USING (scheduling.fn_schedule_is_public (id) OR scheduling.fn_owner_visible (owner_type, owner_id));

CREATE POLICY "Manage own schedule" ON scheduling.schedules FOR ALL TO authenticated
USING (scheduling.fn_owner_manages (owner_type, owner_id))
WITH CHECK (scheduling.fn_owner_manages (owner_type, owner_id));
```

`availability_rules` substitutes
`fn_schedule_is_public (schedule_id) OR fn_can_view_schedule
(schedule_id)` and
`fn_can_manage_schedule (schedule_id)` respectively. (The schedules policy read bare `is_published`
until 2026-09-28; it now asks `fn_schedule_is_public`, so a hidden profile's schedule header is not
listable either.)

**`blackout_dates` is the schedule's own members' only** (2026-09-28):

```sql
CREATE POLICY "View blackout dates" ON scheduling.blackout_dates FOR SELECT TO authenticated
USING (scheduling.fn_can_view_schedule (schedule_id));
```

> **A policy cannot mask a column.** This table used to carry the visitor arm too
> (`fn_schedule_is_public (schedule_id) OR …`, `TO anon, authenticated`), and "protected by data"
> turned out to mean protected by every reader remembering: `label_is_public = false` was honoured by
> the app's render and by nothing else, so a guest querying PostgREST read the private label
> ("Travelling") beside its span. A visitor now reads a published schedule's spans only through
> `scheduling.get_public_blackouts` ([Functions.md](Functions.md) §7), which returns the label where
> `label_is_public` (or the caller may view the schedule) and `Unavailable` otherwise — the mask is
> applied in the one place a visitor can reach. The table-level `GRANT SELECT … TO anon` remains, but
> with no `anon` policy it answers nothing.

## 🗓 Events (`20260724102000`)

`scheduling.events` is the one table with a genuinely compound policy, because a row can be anchored
two different ways and seated on by people who hold neither anchor:

```sql
CREATE POLICY "View scheduling events" ON scheduling.events FOR SELECT TO authenticated USING (
    (schedule_id IS NOT NULL AND scheduling.fn_can_view_schedule (schedule_id))
 OR (project_id IS NOT NULL AND projects.has_project_access (project_id))
 OR scheduling.fn_is_event_attendee (id)
);
```

**No visitor arm (2026-09-28).** The policy used to be `TO anon, authenticated` with a middle clause
admitting any row of kind `availability` · `busy` · `holiday` on a published schedule. It was meant
to expose free/busy **overlays**, but RLS is row-level, so it exposed every **column** of those rows
to a guest with the anon key: a busy block's private title ("Client workshop"), `created_by`, and a
masked block's external-calendar provenance (`source_connection_id`, `external_event_id`). That
defeated both `get_free_busy` and `schedules.mask_external_events`. A visitor's view of occupancy is
now `scheduling.get_free_busy` ([Functions.md](Functions.md) §7) alone — bare `(starts_at, ends_at)`
spans, never a title, an id or a kind — and `anon` reads no event row at all (no policy, and the
table grant below is `authenticated` only).

**The roster arm** (`fn_is_event_attendee`) is new with it: an attendee of a meeting on somebody
else's schedule could read the meeting's coordination but not the event row itself, so the meeting
vanished from their agenda and every RSVP or vote on it answered 404. Project-anchored rows still
reuse `projects.has_project_access` — a project's meetings are on its calendar — which since the same
date ignores a `declined` / `cancelled` / `released` stage assignment
([projects Functions](../projects/Functions.md#access-predicates)).

### The room is withheld at the column level (`00002520`)

A project member may see that a meeting exists and when; that is not the same as holding its link,
and for most providers **a meeting link is the access control**. RLS cannot draw that line, so the
table grant does: `authenticated` is granted `SELECT` on every column of `scheduling.events`
**except** `meeting_url`, `meeting_passcode` and `meeting_details`. A party reads those three through
`scheduling.get_event_rooms(event_ids)` ([Functions.md](Functions.md) §9), a definer that answers
only for events the caller created or is seated on. Before this, any project member — including a
freelancer who had **declined** a stage — could read every project meeting's join URL and passcode
through PostgREST while the service's privacy projection withheld them.

A consequence for anyone querying the table directly: a column list that names a withheld column —
including `select=*`, which expands to all of them — is refused (`42501`), so a reader must name its
columns. `live-calendar.ts` selects an explicit list and merges the room in from `get_event_rooms`.

`Manage scheduling events` (`SELECT`), `Add scheduling events` (`INSERT`) and `Edit scheduling events`
(`UPDATE`) cover **only a schedule owner's own entries**, each on the same predicate:

```sql
-- SELECT (USING), INSERT (WITH CHECK), UPDATE (USING and WITH CHECK):
schedule_id IS NOT NULL AND project_id IS NULL AND scheduling.fn_can_manage_schedule (schedule_id)
```

**A team's or business's own entries** (Decision #725) take the same three policies and no new one:
a row on the entity's schedule with no `project_id` is read by its **active members alone**
(`fn_can_view_schedule` → `fn_owner_visible`; publishing the schedule for bookings publishes no
event row — a visitor sees its occupancy only through `get_free_busy`), and added, edited or removed
by a member holding **`manage_calendar`** (`fn_can_manage_schedule` → `fn_owner_manages`), whoever
first made it. The schedule a first entry needs is opened by `scheduling.open_entity_schedule`
([Functions.md](Functions.md) §5b2), because a client reads no business row to resolve its handle.

**No DELETE** (Decision #338 ruling P2 (b); Decision #605): a calendar event is never destroyed. The
owner removes one by cancelling and archiving it (`status = 'cancelled'`, `archived_at`, #328 (a);
`live-entries.ts` `removeEntry`), which the UPDATE admits; a direct DELETE matches no row. The three were
one `FOR ALL` policy until then.

A **project's** events have no client write path. The policy used to admit any participant of the
engagement (`has_project_access`), which let one member move a meeting's `starts_at` straight
through PostgREST — skipping the 12-hour lockout, the host-approval gate and the majority rule the
reschedule negotiation exists to apply — or hard-delete it together with its roster and history
(root `CLAUDE.md` §5). A project event now moves only when the scheduling service closes a round
through `scheduling.close_reschedule_round` ([Functions.md](Functions.md) §9), as the service role.
The `project_id IS NULL` guard sits on **both** halves so a schedule owner cannot re-anchor their
own entry onto somebody else's engagement.

**A rostered schedule event is guarded by a trigger, not by this policy** (2026-09-28). The policy
still let a schedule's manager — its owner, or a `manage_calendar` holder on a team's — `PATCH` a group
session's `starts_at` inside the 12-hour lockout while a vote was open, or `DELETE` it and cascade
away its roster, rounds, votes and log. A policy cannot compare a row's old values with its new
ones, so the rule lives in `trg_guard_rostered_event`
([Functions.md](Functions.md) §9): for a **client** role, an event with any `event_attendees` row
cannot be deleted, and cannot have its `starts_at`, `ends_at`, `status` or `schedule_id` changed
(`55000`). Its other columns (a title, a location) stay the manager's to edit, an event with nobody
seated on it is unaffected, and the service role — which moves a rostered event through
`close_reschedule_round` after the negotiation's rules have run — is not refused.

## 🔔 A person's alerts (`00000022`; Decision #388)

`event_reminders` has the one client write path among an event's tables, `Own event reminders`:
`user_id = auth.uid ()` on both halves, and `WITH CHECK` also requires
`scheduling.fn_can_see_event_coordination (event_id)`, so a person sets alerts only on an entry they
are a party to. Nobody else's rule is at stake, only when one person hears about their own meeting, so
any seat may write it where the event row itself is the host's. `SELECT, INSERT, UPDATE, DELETE` to
`authenticated` (`00002520`).

## 🤝 Invitations

A guest's row grants them nothing to write: `invite_to_event` and `withdraw_invitation` are the
host's doors, and an answer goes through `/api/scheduling/rsvp`, under the "no client write" rule
below. `archived_at` ends a seat for every predicate here, so a withdrawn guest stops seeing the
entry, its roster and its room at once. `event_attendees` is granted to `authenticated` by column,
every column but `email`, because RLS admits every party to the row and one guest's address is not
another's to read. A host reads it through `get_guest_addresses`, which answers only for entries they
manage, and everybody else's roster says "Guest" (Decision #391).

A guest has no session, so no policy can admit one. Their link is their authority, the doors that
take it are service role only, and the service that calls them holds no rule of its own. That is
also why a host cannot reach them: one who could would be able to answer for their own guests.

## 🤝 Event coordination (`00000022`)

`event_attendees`, `event_reschedules`, `reschedule_proposals`, `proposal_votes`, `event_history`
and `event_attachments` are each readable by `authenticated` through one predicate,
`scheduling.fn_can_see_event_coordination (event_id)` (proposals and votes reach it through their
round), and carry **no write policy at all** — `GRANT SELECT` to `authenticated`, `ALL` to
`service_role` only (`00002520`). Every write is the scheduling service's, as the service role,
after the SSOT's rules have run; a client write policy would be a second, weaker implementation of
the negotiation.

The predicate admits someone **seated** on the event, the event's **creator**, and whoever
**manages** the schedule it is anchored to — the database half of the service's per-viewer
projection (`isEventParty` / `redactEventForViewer` in `packages/types/scheduling/privacy.ts`).

> ✅ **Resolved 2026-09-28 (was flagged here): the database disclosed more than the service did.**
> The predicate also admitted any participant of the engagement (`projects.has_project_access`), so a
> project member who was **not on a meeting's roster** — or a freelancer who had **declined** a stage
> — could read its roster with other attendees' private notes, the proposals and who voted for what,
> and the log, straight through PostgREST, while the projection withheld them. That arm is gone: a
> project member still sees a meeting's time and title (the `events` policy), and its coordination is
> its parties' business. The room, which the `events` row used to carry to the same audience, is
> withheld at the column level (above).

## 📞 Discovery calls (`20260724103000`)

| Table             | SELECT                                                                | Write                                                                                                               |
| :---------------- | :-------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------ |
| `call_settings`   | `anon` when `fn_schedule_is_public` (public columns only, below), else owner side | `fn_can_manage_schedule` (ALL)                                                                          |
| `call_platforms`  | Same as `call_settings` — a booker picks a platform BEFORE signing in | `fn_can_manage_schedule` (ALL). Discloses only which providers are offered; never a connection, token or account id |
| `discovery_calls` | Host **or** requester **or** admin — never `anon`                     | **No client `INSERT` or `UPDATE` policy**, and `SELECT` is the only table grant — `scheduling.request_discovery_call` is the only door |
| `call_attendance` | `fn_is_call_party`                                                    | None — webhooks write as service-role                                                                               |
| `call_audit`      | `fn_is_call_party`                                                    | None — the audit trigger writes it                                                                                  |

`call_settings` is visitor-readable on purpose: someone must be able to learn **whether** calls are
offered, **how long** they run, and **what a paid one costs** before signing in, and the slot grid
needs the buffers, notice and horizon it is drawn under. The anti-abuse settings do not need to be
public, and a visitor or a signed-in stranger cannot read them (audit S-16).

**Column-level grant for `anon` and `authenticated` (`00002520`, the `events` technique).** A caller may SELECT
`schedule_id`, `accepts_calls`, `courtesy_enabled`, `courtesy_duration_minutes`, `paid_enabled`,
`paid_duration_minutes`, `fee_amount_minor`, `fee_currency`, `buffer_before_minutes`,
`buffer_after_minutes`, `min_notice_minutes`, `max_advance_days` and `agenda_required`, and nothing
else. `courtesy_max_per_week`, `courtesy_cooldown_days`, `auto_confirm` and `preferred_provider_slug`
are withheld: a cap and a cooldown tell a requester exactly how to game them. The public readers ask
for no more. `readPublicCallOffer` selects `PUBLIC_CALL_COLUMNS` (`live-owner-availability.ts`), and
the slot grid selects its four guards (`live-slots.ts`). The booking gate is a definer and reads the
whole row.

The owner's Availability editor reads the whole row through `scheduling.get_own_call_settings`, a
definer behind `fn_can_manage_schedule`.

### Why there is no insert or update policy, and why the rules are in a trigger

There used to be one: _"you are requesting as yourself, in the `proposed` state."_ It was removed
(`00002015`) because it proved identity and nothing else — the requester wrote every OTHER column of
the row too, so they chose the host the request notifies, the fee a paid call is charged at, and the
meeting link the host would click. A request now goes through `scheduling.request_discovery_call`
([Functions.md](Functions.md) §7), a definer function that takes only what is the requester's to say
(the schedule, the flavour, the time, an agenda, a platform from the host's list) and derives the
rest from the schedule and its settings.

Everything about the SLOT — working hours (one layer, Decision #408), minimum notice, booking
horizon, buffers, weekly caps, per-requester cooldowns, whether calls are offered at all — is still
enforced by the **BEFORE INSERT** trigger `scheduling.fn_enforce_call_request`, which fires inside
the function because the insert runs with the caller's `auth.uid()`. A `WITH CHECK` expression
cannot express that much logic, and a trigger cannot be skipped by the function that performs the
insert — so the request door and any future client path are held to the same gate. The same applies
to the legal-transition matrix on UPDATE (`fn_enforce_call_transition`).

**There is no client UPDATE path either** (2026-09-28). The `Update own discovery calls` policy
checked only that the caller was a party, on both `USING` and `WITH CHECK`, and the transition
trigger returns early when the status is unchanged — so either party could rewrite any column of a
call without moving its status, and the matrix never asked WHICH party was moving it. Probed as the
requester: a paid fee cut from 7500 to 1; a paid call turned courtesy, past the courtesy caps; the
host's `meeting_url` replaced with a phishing link (then logged as `link_generated` in the
requester's name); times inside the notice window or outside every call window (since #408, the
working hours); a requester confirming their own proposed call; a false `no_show` against the host;
`event_id` pointed at an unrelated event, which the personal agenda then drops as "mirrored" for
both parties; and `host_schedule_id` re-pointed at an unrelated provider's schedule, which painted a
busy span onto that provider's free/busy and counted toward their weekly courtesy cap. The policy
was dropped, and the table grant is now `SELECT` only. Nothing in the app wrote through it.

> ⚠️ **Still open: no client door for the rest of the lifecycle.** A client can only CREATE a call
> (`request_discovery_call`, `proposed` or — under `auto_confirm` — `confirmed`). Confirming,
> declining, rescheduling, cancelling and recording a completion or no-show have **no client write
> path today**; each is to be a definer RPC that names who may make which move (the host answers,
> either party cancels, and so on), running with the caller's `auth.uid()` so the transition trigger
> still applies. None of those RPCs exists yet.

Both triggers **skip enforcement when `auth.uid()` is NULL** — a service-role caller (webhook,
sweep, backfill) owns the rules in its own layer. The triggers guard the _client_ path.

See [Functions.md](Functions.md) for the gate itself.

## 🔁 Routines (`00002015`, Decision #389)

```sql
CREATE POLICY "View routines" ON scheduling.routines FOR SELECT TO authenticated
USING (scheduling.fn_can_view_schedule (schedule_id));

CREATE POLICY "Manage routines" ON scheduling.routines FOR ALL TO authenticated
USING (scheduling.fn_can_manage_schedule (schedule_id)) WITH CHECK (scheduling.fn_can_manage_schedule (schedule_id));
```

- **No visitor reads one, on purpose.** The brief asked for a public read on a published schedule. A
  routine's name says what a person does with their time ("Therapy", "Job hunt") and its rule says
  when, and a visitor's whole allowance is that a time is taken (`PRODUCT_SPEC.md` §The Proactive
  Calendar, Part 1.4). Decision #375 (b) refused presets a public `SELECT` for the same reason, and no
  public surface reads a routine. The owner ruled it so on 2026-11-06 (Decision #389).
- **Column grants narrow the write (`00002520`).** `authenticated` may INSERT `schedule_id, name,
  color_token, behavior, recurrence_rule` and UPDATE `name, color_token, behavior, recurrence_rule,
  is_active`. Nobody moves a routine to another schedule or writes `metadata`, and there is **no
  DELETE**: a routine is archived.
- **`routine_id` and `availability_behavior` are in the column-level `SELECT` on `scheduling.events`.** A
  column missing from that grant refuses every `/calendar` read.

## 🧩 Availability presets & recurrence (`00002015`, Decision #217)

A preset is the owner's **working draft** of their availability, not a published fact. Visitors see
its result through the booking grid, never the rules. So none of the four tables has an `anon`
policy, and only the schedule's **managers** read or write presets, rules and bands:

```sql
CREATE POLICY "Manage availability presets" ON scheduling.availability_presets FOR ALL TO authenticated
USING (scheduling.fn_can_manage_schedule (schedule_id)) WITH CHECK (scheduling.fn_can_manage_schedule (schedule_id));

CREATE POLICY "Manage recurrence rules" ON scheduling.recurrence_rules FOR ALL TO authenticated
USING (scheduling.fn_can_manage_schedule (scheduling.fn_preset_schedule (preset_id))) WITH CHECK (…same…);

CREATE POLICY "Manage recurrence rule bands" ON scheduling.recurrence_rule_bands FOR ALL TO authenticated
USING (scheduling.fn_can_manage_schedule (scheduling.fn_rule_schedule (rule_id))) WITH CHECK (…same…);

CREATE POLICY "View availability occurrences" ON scheduling.availability_occurrences FOR SELECT TO authenticated
USING (scheduling.fn_can_view_schedule (scheduling.fn_preset_schedule (preset_id)));
```

- **`fn_preset_schedule` / `fn_rule_schedule`** are definer helpers ([Functions.md](Functions.md)
  §10). Through them, a rule's or band's policy reaches the schedule without depending on the
  caller being able to read the parent row.
- **No client write policy on `availability_occurrences`.** The spans are written only by
  `replace_preset_occurrences`, a service-role definer. A client able to write a span could open
  hours its owner never set to every buyer of the service, because the booking gate trusts the spans.
- **Column grants narrow the preset further (`00002520`).** `authenticated` may INSERT
  `schedule_id, scope, blueprint_id, name, description, is_default` and UPDATE only `name`,
  `description`, `is_default`. The compiled window is stamped by the occurrence door. Archiving goes
  through `archive_availability_preset`, which unbinds the services first. There is **no DELETE**:
  presets are archived. Rules and bands carry full DML, since `save_availability_preset` (an
  invoker) replaces them wholesale.
- **Minors.** RLS cannot read a date of birth, so the restriction is the definer trigger
  `trg_preset_guard` (`PM403`), not a policy.

## ⚠️ Still open (2026-09-28)

Closed on that date: the room and coordination disclosure to non-parties, the visitor read of every
busy block's columns and every blackout label, a hidden profile's published schedule, and the
discovery-call UPDATE path (all above), plus the rostered-event guard, the reschedule's stale
confirmed slot, the midnight band edge, the provider-local courtesy week and the timezone check
([Functions.md](Functions.md)). **Not** closed, and recorded rather than silently accepted:

- **One attendee can fill a round's twelve-slot cap** with unapproved slots and lock the host out
  of proposing ([Functions.md](Functions.md) §9).
- **A reschedule proposal has no maximum length** ([Functions.md](Functions.md) §9).
