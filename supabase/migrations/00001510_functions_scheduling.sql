-- ============================================================================
-- 00001510 functions scheduling
-- Consolidated verbatim from: 20260724100000_scheduling_schema_availability.sql, 20260724102000_scheduling_events.sql, 20260724103000_scheduling_discovery_calls.sql, 20260724104000_scheduling_booking_engine.sql
-- ============================================================================

-- #endregion

-- #region 3. Visibility & management helpers
-- Mirrors `finance.fn_owner_visible` / `fn_can_view_wallet`: SECURITY DEFINER so a policy can read
-- the membership tables without RLS recursion.

-- May the caller SEE this owner's schedule internals (unmasked)?
CREATE OR REPLACE FUNCTION scheduling.fn_owner_visible(
    p_owner_type scheduling.owner_type, p_owner_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = scheduling, org, security, public
AS $$
    SELECT
        security.is_admin ()
        OR (p_owner_type IN ('user', 'freelancer') AND p_owner_id = auth.uid ())
        OR (p_owner_type = 'team' AND org.is_active_team_member (p_owner_id))
        OR (p_owner_type = 'business' AND org.is_active_business_member (p_owner_id))
        OR (p_owner_type = 'enterprise' AND org.is_enterprise_member (p_owner_id));
$$;

-- May the caller MUTATE this owner's schedule? Deliberately narrower than visibility: an individual
-- owns their own schedule outright, while a team's or business's schedule — its hours and its own
-- private entries, which only its active members read (fn_owner_visible) — is managed by whoever
-- holds the `manage_calendar` capability on it (owner ruling, Decision #725; the admin and lead
-- presets carry it, a custom role or an override may grant it). An enterprise member still manages
-- an enterprise's.
CREATE OR REPLACE FUNCTION scheduling.fn_owner_manages(
    p_owner_type scheduling.owner_type, p_owner_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = scheduling, org, security, public
AS $$
    SELECT
        security.is_admin ()
        OR (p_owner_type IN ('user', 'freelancer') AND p_owner_id = auth.uid ())
        OR (p_owner_type = 'team' AND org.fn_member_can ('team', p_owner_id, 'manage_calendar'))
        OR (p_owner_type = 'business' AND org.fn_member_can ('business', p_owner_id, 'manage_calendar'))
        OR (p_owner_type = 'enterprise' AND org.is_enterprise_member (p_owner_id));
$$;

-- Resolve a schedule id to its owner then defer to the two predicates above.
CREATE OR REPLACE FUNCTION scheduling.fn_can_view_schedule(p_schedule uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = scheduling, public
AS $$
    SELECT COALESCE((
        SELECT scheduling.fn_owner_visible (s.owner_type, s.owner_id)
        FROM scheduling.schedules s WHERE s.id = p_schedule
    ), false);
$$;

CREATE OR REPLACE FUNCTION scheduling.fn_can_manage_schedule(p_schedule uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = scheduling, public
AS $$
    SELECT COALESCE((
        SELECT scheduling.fn_owner_manages (s.owner_type, s.owner_id)
        FROM scheduling.schedules s WHERE s.id = p_schedule
    ), false);
$$;

-- Is this schedule publicly readable at all? Drives the anonymous/visitor path on
-- `/[handle]/availability` — a visitor may read a PUBLISHED schedule's shape (bands, blackout spans,
-- call terms) so the booking grid can render, but never an unpublished one, and never the schedule of
-- a profile the reader may not see (a `private` individual, a suspended team): publishing a schedule
-- does not publish a profile its owner has hidden.
-- #region Scheduling and under-18 accounts (Decision #208)
-- A restricted (13–17) account schedules nothing with other people: it never publishes working hours,
-- never takes discovery calls, and never books one or holds a session seat (request_discovery_call /
-- projects.reserve_seat). Its private calendar is untouched. The schedule tables are written directly
-- under RLS (`save_owner_availability` is an invoker), so publishing is refused by a trigger, and
-- fn_schedule_is_public never answers true for a minor's schedule whatever the row says.
CREATE OR REPLACE FUNCTION scheduling.trg_schedule_age_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type text;
    v_owner uuid;
    v_offers boolean;
BEGIN
    IF TG_TABLE_NAME = 'schedules' THEN
        v_type := NEW.owner_type::text;
        v_owner := NEW.owner_id;
        v_offers := NEW.is_published;
    ELSE
        SELECT s.owner_type::text, s.owner_id INTO v_type, v_owner
          FROM scheduling.schedules s WHERE s.id = NEW.schedule_id;
        v_offers := NEW.accepts_calls;
    END IF;
    IF v_offers AND v_type IN ('user', 'freelancer') AND org.fn_is_minor(v_owner) THEN
        RAISE EXCEPTION 'scheduling: publishing hours and taking calls unlock at 18' USING ERRCODE = 'PM403';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

CREATE OR REPLACE FUNCTION scheduling.fn_schedule_is_public(p_schedule uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = scheduling, public
AS $$
    SELECT COALESCE((
        SELECT s.is_published
           AND org.fn_profile_visible (
               CASE WHEN s.owner_type IN ('user', 'freelancer') THEN 'user' ELSE s.owner_type::text END,
               s.owner_id
           )
           -- A minor's schedule is never public (Decision #208).
           AND NOT (s.owner_type IN ('user', 'freelancer') AND org.fn_is_minor (s.owner_id))
          FROM scheduling.schedules s WHERE s.id = p_schedule
    ), false);
$$;

-- #endregion

-- #region 6. updated_at maintenance
CREATE OR REPLACE FUNCTION scheduling.fn_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

-- #endregion

-- #region 4. Free/busy predicate
-- Does the owner already have something occupying this window? The booking gate in migration 5/5
-- composes this with the working-hours / call-window / blackout / buffer checks. `cancelled` rows
-- never occupy time, and neither does a `passive` one, which its host left open to be booked over
-- (Decision #389). `<>` rather than `= 'disruptive'`, so a value this does not know yet holds time:
-- a `tentative` hold and `out_of_office` time off both refuse a booking (Decision #701).
CREATE OR REPLACE FUNCTION scheduling.fn_has_conflicting_event(
    p_schedule uuid, p_starts_at timestamptz, p_ends_at timestamptz
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = scheduling, public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM scheduling.events e
        WHERE e.schedule_id = p_schedule
          AND COALESCE(e.status, 'confirmed'::scheduling.event_status) <> 'cancelled'::scheduling.event_status
          AND e.kind <> 'availability'::scheduling.event_kind
          AND e.availability_behavior <> 'passive'
          AND e.starts_at < p_ends_at
          AND e.ends_at > p_starts_at
    );
$$;

-- Is the window inside a blackout span?
CREATE OR REPLACE FUNCTION scheduling.fn_is_blacked_out(
    p_schedule uuid, p_starts_at timestamptz, p_ends_at timestamptz
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = scheduling, public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM scheduling.blackout_dates b
        WHERE b.schedule_id = p_schedule
          AND b.starts_at < p_ends_at
          AND b.ends_at > p_starts_at
    );
$$;

-- #endregion

-- #region 6. Party predicate
-- Is the caller one of the two people on this call? Used by every policy below. SECURITY DEFINER so
-- it reads `discovery_calls` without recursing into that table's own policy.
CREATE OR REPLACE FUNCTION scheduling.fn_is_call_party(p_call uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = scheduling, security, public
AS $$
    SELECT COALESCE((
        SELECT security.is_admin ()
            OR c.host_user_id = auth.uid ()
            OR c.requester_user_id = auth.uid ()
        FROM scheduling.discovery_calls c
        WHERE c.id = p_call
    ), false);
$$;

-- #endregion

-- #region 6b. Event coordination party predicate
-- Who may read an event's coordination: its roster, its reschedule rounds with their proposals and
-- votes, its history and its attachments. It is the database half of the per-viewer projection in
-- @projective/types/scheduling privacy.ts (`isEventParty`), so it names the same people:
--
--   · someone seated on the roster;
--   · the event's creator (the host of an entry with no host seat);
--   · whoever manages the schedule the event is anchored to (fn_can_manage_schedule).
--
-- NOT every participant of the engagement (2026-09-28). This used to admit anybody with project
-- access, which made the projection a presentation layer only: a member who was not on a meeting's
-- roster — or a freelancer who had DECLINED a stage — could read its roster with other people's
-- private notes, the proposals and who voted for what, and the log, straight through PostgREST. A
-- project member still sees a meeting's time and title (the events policy); its coordination is its
-- parties' business.
--
-- SECURITY DEFINER so the roster lookup does not recurse into event_attendees' own policy, which calls
-- this function.
CREATE OR REPLACE FUNCTION scheduling.fn_can_see_event_coordination (p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT EXISTS (
                SELECT 1 FROM scheduling.event_attendees a
                WHERE a.event_id = e.id AND a.user_id = auth.uid () AND a.archived_at IS NULL
            )
            OR e.created_by = auth.uid ()
            OR (e.schedule_id IS NOT NULL AND scheduling.fn_can_manage_schedule (e.schedule_id))
        FROM scheduling.events e
        WHERE e.id = p_event_id
    ), false);
$$;

-- Is the caller seated on this event? The events policy's roster arm: an attendee of a meeting on
-- somebody else's schedule could read its coordination but not the event row itself, so the meeting
-- vanished from their agenda and every RSVP or vote on it answered 404. DEFINER, like the predicate
-- above, so the lookup does not recurse into event_attendees' policy.
CREATE OR REPLACE FUNCTION scheduling.fn_is_event_attendee (p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid () IS NOT NULL AND EXISTS (
        SELECT 1 FROM scheduling.event_attendees a
        WHERE a.event_id = p_event_id AND a.user_id = auth.uid () AND a.archived_at IS NULL
    );
$$;

-- When a host may next swap an entry's generated room for a new one (Decision #700); NULL when they
-- may now. room_regenerate_cooldown_minutes after the last swap, and no more than
-- room_regenerate_hourly_max swaps in any hour, both counted from the rooms a swap opened.
CREATE OR REPLACE FUNCTION scheduling.fn_room_regenerate_after(p_event uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH recent AS (
        SELECT r.created_at
          FROM scheduling.rooms r
         WHERE r.event_id = p_event AND r.regenerated
           AND r.created_at > pg_catalog.now() - interval '1 hour'
    ), gates AS (
        SELECT (SELECT pg_catalog.max(x.created_at) FROM recent x)
                   + pg_catalog.make_interval(
                       mins => projects.fn_session_param('room_regenerate_cooldown_minutes', 15)) AS cooled,
               (SELECT x.created_at FROM recent x ORDER BY x.created_at DESC
                 OFFSET GREATEST(projects.fn_session_param('room_regenerate_hourly_max', 3), 1) - 1 LIMIT 1)
                   + interval '1 hour' AS capped
    )
    SELECT CASE WHEN GREATEST(g.cooled, g.capped) > pg_catalog.now() THEN GREATEST(g.cooled, g.capped) END
      FROM gates g;
$$;

-- The meeting room — join URL, passcode, dial-in details — for the events the caller is a PARTY to
-- (their creator, or seated and not having declined or left it unanswered: a link reaches only
-- somebody who is coming), and nothing for any other. These three columns are withheld from every
-- client role at the column level (00002520), because RLS is row-level: a member of a project may
-- see that a meeting exists and when, and a meeting link IS the access control for most providers.
-- The scheduling service reads the rest of the row under the caller's RLS and merges the room from
-- here, so the projection and the database can no longer disagree about who holds a link.
CREATE OR REPLACE FUNCTION scheduling.get_event_rooms (p_event_ids uuid[])
RETURNS TABLE (
    event_id uuid, meeting_url text, meeting_passcode text, meeting_details text, room_slug text,
    regenerate_after timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT e.id, e.meeting_url, e.meeting_passcode, e.meeting_details,
           (SELECT r.slug FROM scheduling.rooms r
             WHERE r.status = 'ready'
               AND (r.session_event_id = e.source_session_event_id
                    OR (r.event_id = e.id AND r.provider <> 'custom'))
             LIMIT 1),
           -- When its host may next press Regenerate (Decision #700); nobody else is told.
           CASE WHEN e.created_by = auth.uid () THEN scheduling.fn_room_regenerate_after(e.id) END
      FROM scheduling.events e
     WHERE e.id = ANY (p_event_ids)
       AND auth.uid () IS NOT NULL
       AND cardinality(p_event_ids) <= 500
       AND (
           e.created_by = auth.uid ()
           OR EXISTS (
               SELECT 1 FROM scheduling.event_attendees a
               WHERE a.event_id = e.id AND a.user_id = auth.uid () AND a.archived_at IS NULL
                 AND a.response IN (
                     'accepted'::scheduling.rsvp_response, 'tentative'::scheduling.rsvp_response
                 )
           )
       );
$$;

-- What the caller's connected calendars say about their own entries (Decision #387).
-- connected_event_details has no client grant, so this door is its only way out, and it answers the
-- schedule's owner alone: not a platform admin, who may read the row itself.
CREATE OR REPLACE FUNCTION scheduling.get_own_event_details (p_event_ids uuid[])
RETURNS TABLE (
    event_id uuid, title text, location text, description text, series_id text, recurrence_rule text,
    join_url text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT d.event_id, d.title, d.location, d.description, d.series_id, d.recurrence_rule, d.join_url
      FROM scheduling.connected_event_details d
      JOIN scheduling.events e ON e.id = d.event_id
      JOIN scheduling.schedules s ON s.id = e.schedule_id
     WHERE d.event_id = ANY (p_event_ids)
       AND cardinality(p_event_ids) <= 500
       AND s.owner_type = 'user'
       AND s.owner_id = auth.uid ()
       AND e.archived_at IS NULL;
$$;

-- The rooms of the caller's own confirmed calls, by their address. A call's URL is withheld from
-- clients at the column level (00002520), like an event's, and a party joins through /meet.
CREATE OR REPLACE FUNCTION scheduling.get_call_rooms (p_call_ids uuid[])
RETURNS TABLE (call_id uuid, room_slug text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT c.id, r.slug
      FROM scheduling.discovery_calls c
      JOIN scheduling.rooms r ON r.call_id = c.id AND r.status = 'ready'
     WHERE c.id = ANY (p_call_ids)
       AND auth.uid () IN (c.host_user_id, c.requester_user_id)
       AND c.status = 'confirmed'::scheduling.call_status
       AND cardinality(p_call_ids) <= 500;
$$;

-- #endregion

-- #region 6c. Closing a reschedule round
-- The one transition in the negotiation that moves TWO rows — the round comes to rest, and when it
-- carried, the event itself moves to the winning slot — so it is one function rather than two
-- PostgREST writes. Done as two, a failure between them leaves a round that says "moved to Thursday"
-- beside an event that is still on Tuesday, and nothing afterwards can tell which of the two to
-- believe.
--
-- The RULES are not here. Whether a vote has carried, whether a counterparty may confirm, whether the
-- deadline has arrived — those are the pure predicates in `@projective/types/scheduling`
-- (`settleVote`, `majorityProposal`, `canReschedule`), applied by the scheduling service before it
-- calls this. What this function owns is the part a rule cannot: that the round is still open when it
-- is closed (so a second reader settling the same vote a moment later is a no-op, not a second move),
-- that the winner belongs to THIS round, and that the round, the event and the log line land
-- together or not at all.
--
-- Returns the new history line's id, or NULL when the round was already closed — the caller treats
-- NULL as "somebody else got there first" and re-reads.
--
-- The round is LOCKED before anything else is looked at, so the open-status test and the writes that
-- follow it see one state: the proposal/vote guard (6e) takes the same lock, and a vote arriving
-- while a reader closes the round now waits and is then refused, rather than landing on a question
-- that had already been answered.
--
-- A 1-on-1 may be closed on an ATTENDEE's slot: the host accepts it directly
-- (`counterpartyAcceptRefusal`), and that acceptance is the approval such a slot otherwise waits for —
-- so the winner is marked approved in the same transaction, and a resolved round never names a slot
-- the table still describes as off the ballot.
--
-- INVOKER and service-role only (00002510): there is no client write path into coordination at all.
CREATE OR REPLACE FUNCTION scheduling.close_reschedule_round (
    p_reschedule_id uuid,
    p_status text,
    p_resolved_proposal_id uuid,
    p_actor uuid,
    p_summary text,
    p_detail text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_event uuid;
    v_status text;
    v_start timestamptz;
    v_end timestamptz;
    v_line uuid;
    v_sitting uuid;
BEGIN
    IF p_status NOT IN ('resolved', 'lapsed') THEN
        RAISE EXCEPTION 'close_reschedule_round: % is not an ending', p_status USING ERRCODE = '22023';
    END IF;
    IF p_status = 'resolved' AND p_resolved_proposal_id IS NULL THEN
        RAISE EXCEPTION 'close_reschedule_round: a resolved round names its winner' USING ERRCODE = '22023';
    END IF;

    SELECT r.event_id, r.status INTO v_event, v_status
    FROM scheduling.event_reschedules r
    WHERE r.id = p_reschedule_id
    FOR UPDATE;

    IF NOT FOUND OR v_status NOT IN ('collecting', 'awaiting_counterparty', 'voting') THEN
        RETURN NULL;
    END IF;

    IF p_status = 'resolved' THEN
        SELECT p.starts_at, p.ends_at INTO v_start, v_end
        FROM scheduling.reschedule_proposals p
        WHERE p.id = p_resolved_proposal_id AND p.reschedule_id = p_reschedule_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'close_reschedule_round: proposal % is not on round %',
                p_resolved_proposal_id, p_reschedule_id USING ERRCODE = '22023';
        END IF;

        UPDATE scheduling.reschedule_proposals
        SET approved = true
        WHERE id = p_resolved_proposal_id AND NOT approved;
    END IF;

    -- The decision's instant and its decider are what a seat's provider-move backstop judges by
    -- (projects.fn_escrow_cancel_terms): a host-proposed move decided inside the money window.
    UPDATE scheduling.event_reschedules
    SET status = p_status,
        resolved_proposal_id = CASE WHEN p_status = 'resolved' THEN p_resolved_proposal_id END,
        decided_at = now(),
        decided_by_user_id = p_actor,
        updated_at = now()
    WHERE id = p_reschedule_id;

    IF p_status = 'resolved' THEN
        UPDATE scheduling.events SET starts_at = v_start, ends_at = v_end WHERE id = v_event
        RETURNING source_session_event_id INTO v_sitting;
    END IF;

    INSERT INTO scheduling.event_history (event_id, kind, actor_user_id, summary, detail, target_id)
    VALUES (
        v_event,
        CASE WHEN p_status = 'resolved' THEN 'rescheduled' ELSE 'vote' END,
        p_actor,
        p_summary,
        p_detail,
        p_resolved_proposal_id::text
    )
    RETURNING id INTO v_line;

    -- A meeting that moved tells everyone on it, here because every ending comes through this door,
    -- a vote settled by somebody's page load included. A sitting has its own session notices.
    IF p_status = 'resolved' AND v_sitting IS NULL THEN
        PERFORM scheduling.fn_notify_event_seats(
            v_event, 'everyone', 'New time', 'A new time was agreed, and it is on your calendar.', p_actor
        );
    END IF;

    RETURN v_line;
END;
$$;

COMMENT ON FUNCTION scheduling.close_reschedule_round(uuid, text, uuid, uuid, text, text) IS
    'Close an open reschedule round (resolved | lapsed) atomically: the round, the event move and the '
    'history line together. NULL when the round was already closed. Service role only.';

-- #endregion

-- #region 6d. Capping a round's ballot
-- Three bounds on what one round may hold. The planner applies the same rules before it writes
-- (`@projective/types/scheduling`); this makes them true of the TABLE rather than of one code path,
-- and `coordination.contract.test.ts` pins every literal below to its constant.
--
--   * A replacement keeps the event's length (`slotRefusal`, `duration_changed`): a move is a move,
--     never an extension (Decision #343, ruling C6 D8). ck_proposal_span adds a 24-hour ceiling.
--   * At most twelve slots, approved or not (RESCHEDULE_PROPOSALS_MAX, `ballot_full`). Without it a
--     thirteenth slot was stored, dropped by the read's `proposals.slice(0, 12)`, and then answered
--     "already proposed" when offered again — a time nobody could see and nobody could offer.
--   * At most three unapproved slots from one attendee (RESCHEDULE_ATTENDEE_PROPOSALS_MAX,
--     `proposer_quota`), so one person cannot fill the ballot with times waiting on the host. The
--     host's own slots are outside the quota (ruling C6 D8).
--
-- Each refusal is 23514 with the planner's reason as its HINT, which the writer maps back to it.
--
-- The counts run under a lock on the round's own row, so two offers made at once against an
-- eleven-slot round cannot both count eleven and both take the last place: the second waits for the
-- first to commit, and its count (a fresh snapshot under READ COMMITTED) then includes it.
--
-- DEFINER so the invariant does not depend on which role is writing — `FOR UPDATE` needs UPDATE on
-- the parent, which a future writer might hold under a policy the lock would then have to satisfy.
-- It only reads and locks; a trigger function cannot be called directly.
CREATE OR REPLACE FUNCTION scheduling.fn_cap_reschedule_proposals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_count integer;
    v_mine integer;
    v_length interval;
BEGIN
    PERFORM 1 FROM scheduling.event_reschedules WHERE id = NEW.reschedule_id FOR UPDATE;

    SELECT e.ends_at - e.starts_at INTO v_length
    FROM scheduling.event_reschedules r
    JOIN scheduling.events e ON e.id = r.event_id
    WHERE r.id = NEW.reschedule_id;

    IF NEW.ends_at - NEW.starts_at IS DISTINCT FROM v_length THEN
        RAISE EXCEPTION 'a replacement slot on round % must keep the event''s length (%)',
            NEW.reschedule_id, v_length
            USING ERRCODE = 'check_violation', HINT = 'duration_changed';
    END IF;

    SELECT count(*) INTO v_count
    FROM scheduling.reschedule_proposals
    WHERE reschedule_id = NEW.reschedule_id;

    IF v_count >= 12 THEN
        RAISE EXCEPTION 'reschedule round % already holds % proposals', NEW.reschedule_id, v_count
            USING ERRCODE = 'check_violation', HINT = 'ballot_full';
    END IF;

    IF NEW.proposed_by_role = 'attendee' AND NOT NEW.approved THEN
        SELECT count(*) INTO v_mine
        FROM scheduling.reschedule_proposals p
        WHERE p.reschedule_id = NEW.reschedule_id
          AND p.proposed_by_role = 'attendee'
          AND NOT p.approved
          AND p.proposed_by_user_id IS NOT DISTINCT FROM NEW.proposed_by_user_id;

        IF v_mine >= 3 THEN
            RAISE EXCEPTION 'reschedule round % already holds % unapproved slots from this attendee',
                NEW.reschedule_id, v_mine
                USING ERRCODE = 'check_violation', HINT = 'proposer_quota';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION scheduling.fn_cap_reschedule_proposals() IS
    'BEFORE INSERT on reschedule_proposals, under a lock on the round: refuse (23514, the reason as '
    'HINT) a slot whose length is not the event''s, a thirteenth slot, or a fourth unapproved slot '
    'from one attendee.';

-- #endregion

-- #region 6e. Guarding a round's writes, and keeping its deadline
-- The money predicate (Decision #343, ruling C2 (b), Option C): an event has money behind it when it
-- mirrors a session sitting, or is a paid discovery call. The SQL twin of `isMoneyBearing`
-- (`@projective/types/scheduling`), pinned by `coordination.contract.test.ts`. INVOKER: internal to the
-- definers below. A missing event has no money behind it.
CREATE OR REPLACE FUNCTION scheduling.fn_event_is_money_bearing(p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM scheduling.events e
         WHERE e.id = p_event_id
           AND (
               e.source_session_event_id IS NOT NULL
               OR EXISTS (
                   SELECT 1 FROM scheduling.discovery_calls c
                    WHERE c.event_id = e.id AND c.call_type = 'paid'::scheduling.call_type
               )
           )
    );
$$;

COMMENT ON FUNCTION scheduling.fn_event_is_money_bearing(uuid) IS
    'Whether an event has money behind it: it mirrors a session sitting, or is a paid discovery call. '
    'Mirrors isMoneyBearing. Internal to the reschedule windows.';

-- The two reschedule windows, in hours, by class of event: a money-bearing event's lockout and vote
-- lead are both the money window, `session_cancel_notice_hours`; every other event keeps 12 and 12.
-- The SQL twins of `lockoutHoursFor` and `voteLeadHoursFor`; `coordination.contract.test.ts` pins the
-- literal 12s to RESCHEDULE_LOCKOUT_HOURS and VOTE_RESOLUTION_LEAD_HOURS and the parameter's name.
CREATE OR REPLACE FUNCTION scheduling.fn_reschedule_lockout_hours(p_money_bearing boolean)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT CASE WHEN p_money_bearing
        THEN projects.fn_session_param('session_cancel_notice_hours', 24)
        ELSE 12
    END;
$$;

CREATE OR REPLACE FUNCTION scheduling.fn_vote_lead_hours(p_money_bearing boolean)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT CASE WHEN p_money_bearing
        THEN projects.fn_session_param('session_cancel_notice_hours', 24)
        ELSE 12
    END;
$$;

COMMENT ON FUNCTION scheduling.fn_reschedule_lockout_hours(boolean) IS
    'The reschedule lockout in hours: session_cancel_notice_hours for a money-bearing event, 12 otherwise. '
    'Mirrors lockoutHoursFor.';
COMMENT ON FUNCTION scheduling.fn_vote_lead_hours(boolean) IS
    'How far ahead of the earliest ballot slot a vote is decided, in hours: session_cancel_notice_hours '
    'for a money-bearing event, 12 otherwise. Mirrors voteLeadHoursFor.';

-- The vote deadline, as a function of a round's ballot and the event it would move: the EARLIER of
-- the earliest ballot slot less the vote lead, and the event's own start less its lockout, both by the
-- event's class (fn_vote_lead_hours, fn_reschedule_lockout_hours): the money window on a sitting or a
-- paid call, so a carried move is decided while every attendee can still cancel against either time
-- for a full refund; 12 hours on anything else. The same rule as `voteResolvesAt` in
-- `@projective/types/scheduling` with the event's `windowsFor`; `coordination.contract.test.ts` pins it.
--
-- The lockout term is what stops a vote outliving the meeting it is about. Every slot on a ballot may
-- lie after the event (moving Tuesday's crit to next week is the ordinary case), and without it the
-- round stayed `voting` for days after the event could no longer be moved, until the first read past
-- that deadline settled it and moved a session that had already taken place.
--
-- `p_also` counts one more slot as on the ballot — the row a BEFORE trigger is about to write, which
-- is not in the table yet (an insert) or not yet approved in it (an approval). NULL when the ballot is
-- empty, matching the TypeScript. INVOKER: called only from the definer triggers below.
CREATE OR REPLACE FUNCTION scheduling.fn_vote_deadline(
    p_reschedule_id uuid,
    p_also timestamptz DEFAULT NULL
)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN b.earliest IS NULL THEN NULL
        ELSE LEAST(
            b.earliest - pg_catalog.make_interval(hours => scheduling.fn_vote_lead_hours(m.money)),
            e.starts_at - pg_catalog.make_interval(hours => scheduling.fn_reschedule_lockout_hours(m.money))
        )
    END
    FROM scheduling.event_reschedules r
    JOIN scheduling.events e ON e.id = r.event_id
    CROSS JOIN LATERAL (SELECT scheduling.fn_event_is_money_bearing(e.id) AS money) m
    CROSS JOIN LATERAL (
        SELECT LEAST(min(p.starts_at), p_also) AS earliest
        FROM scheduling.reschedule_proposals p
        WHERE p.reschedule_id = r.id
          AND (p.proposed_by_role = 'host' OR p.approved)
    ) b
    WHERE r.id = p_reschedule_id;
$$;

COMMENT ON FUNCTION scheduling.fn_vote_deadline(uuid, timestamptz) IS
    'The vote deadline for a round: LEAST(earliest ballot slot - lead, event start - lockout), both by '
    'the event''s class (the money window on a sitting or a paid call, 12 h otherwise); NULL on an empty '
    'ballot. Mirrors voteResolvesAt. Internal to the reschedule triggers and fn_settle_votes.';

-- BEFORE INSERT / UPDATE OF approved on reschedule_proposals, and BEFORE INSERT on proposal_votes.
--
-- The planner refuses a move on a closed round, but it plans against a READ, and the round can close
-- between that read and this write: a host withdraws while an attendee is voting, or a reader settles
-- a decided vote a moment before somebody else's ballot lands. Without this the vote was stored on a
-- round that had already been answered — or a proposal on a withdrawn one — and the writer's own
-- follow-up then failed and reported the whole move as refused while its row stayed committed. So the
-- round is locked (the same lock the cap and `close_reschedule_round` take) and its status tested
-- here, in the statement that writes the row: a proposal or approval needs an open round, a vote a
-- round that is `voting`. Refused as 55000 (object_not_in_prerequisite_state), which the writer
-- answers with a 409.
--
-- On a live vote the deadline is re-stamped in the same statement from the ballot as it will stand,
-- so a proposal or an approval that brings the earliest option forward cannot commit without its
-- deadline, and two of them racing cannot leave the stamp computed from the ballot the loser read.
CREATE OR REPLACE FUNCTION scheduling.fn_guard_reschedule_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_status text;
BEGIN
    SELECT r.status INTO v_status
    FROM scheduling.event_reschedules r
    WHERE r.id = NEW.reschedule_id
    FOR UPDATE;

    IF TG_TABLE_NAME = 'proposal_votes' THEN
        IF v_status IS DISTINCT FROM 'voting' THEN
            RAISE EXCEPTION 'reschedule round % is not taking votes (%)', NEW.reschedule_id, v_status
                USING ERRCODE = 'object_not_in_prerequisite_state';
        END IF;
        RETURN NEW;
    END IF;

    IF v_status IS NULL OR v_status NOT IN ('collecting', 'awaiting_counterparty', 'voting') THEN
        RAISE EXCEPTION 'reschedule round % is not open (%)', NEW.reschedule_id, v_status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    IF v_status = 'voting' AND (NEW.proposed_by_role = 'host' OR NEW.approved) THEN
        UPDATE scheduling.event_reschedules
        SET resolves_at = scheduling.fn_vote_deadline(NEW.reschedule_id, NEW.starts_at)
        WHERE id = NEW.reschedule_id;
    END IF;

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION scheduling.fn_guard_reschedule_write() IS
    'BEFORE write on reschedule_proposals / proposal_votes: refuse a row on a round that is not open '
    '(55000) under a lock on the round, and re-stamp a live vote''s deadline in the same statement.';

-- BEFORE UPDATE OF status on event_reschedules, as a round turns `voting`: stamp the deadline from the
-- ballot it holds at that instant rather than from whatever ballot the opening request read.
CREATE OR REPLACE FUNCTION scheduling.fn_stamp_vote_deadline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    NEW.resolves_at := scheduling.fn_vote_deadline(NEW.id);
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION scheduling.fn_stamp_vote_deadline() IS
    'BEFORE UPDATE OF status on event_reschedules, entering voting: stamp resolves_at from the ballot.';

-- #endregion

-- #region 6f. Settling a vote nobody reads (audit S-13; OPS2)
-- A slot's name in a PERSISTED history line, "Thu 17 Sep, 15:00 BST": the SQL side of the read path's
-- `slotLabel` (live-calendar.ts), which a line written with nobody reading needs. The zone's
-- abbreviation is part of it, because every party reads the one line in their own zone. `to_char`
-- prints an abbreviation only for the session's zone, so the zone is set for this call alone: the
-- function's own SET clause restores it at exit. A zone the database does not know prints in UTC
-- rather than costing the line.
CREATE OR REPLACE FUNCTION scheduling.fn_slot_label(p_at timestamptz, p_tz text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
SET "TimeZone" = 'UTC'
AS $$
BEGIN
    BEGIN
        PERFORM pg_catalog.set_config('TimeZone', COALESCE(NULLIF(pg_catalog.btrim(p_tz), ''), 'UTC'), true);
    EXCEPTION WHEN invalid_parameter_value THEN
        NULL;
    END;
    RETURN pg_catalog.to_char(p_at, 'Dy FMDD Mon, HH24:MI TZ');
END;
$$;

COMMENT ON FUNCTION scheduling.fn_slot_label(timestamptz, text) IS
    'A slot as a persisted history line names it ("Thu 17 Sep, 15:00 BST") in p_tz, UTC for an unknown '
    'zone. The SQL side of slotLabel; internal to fn_settle_votes.';

-- The vote-settlement sweep. A vote is decided at its deadline whether or not anybody is looking
-- (`settleVote`), but until now only a read or a write recorded the decision, so a deadline nobody
-- read moved nothing and told nobody, and the event sat at its old time in every mirror, reminder and
-- free/busy answer. This records it on a timer, through the same door the read path uses.
--
--   * Candidates: `vote` rounds still `voting` whose deadline (`fn_vote_deadline`, the ballot's own,
--     as the read path re-derives it) is at or before p_now, or whose ballot is empty, which
--     `settleVote` settles at once. Earliest deadline first, at most p_limit, taken FOR UPDATE SKIP
--     LOCKED on the round row: the lock the read path, the write guard and the ballot cap take first,
--     so this queues behind none of them and two overlapping runs never take one round.
--   * Under the lock the round is re-read, and dropped unless it is still a `voting` vote past its
--     deadline. A reader that closed it first wins; this run neither moves nor tells anyone again.
--   * The tally is `settleVote`'s, counted from the table. The electorate is
--     `eligibleVoterCount`'s: every live seat with an account except the host's, optional seats in,
--     guests out (Decision #343, ruling C6 D5; #391). A ballot counts only from a seat in that
--     electorate (`votesOfVoters`): a withdrawn seat's, a guest's or the host's would carry a slot
--     with no more than half of the people entitled to decide. The leader is the ballot slot (a
--     host's, or an attendee's the host approved) with the most such votes, the earlier slot first on
--     a tie, and it carries with STRICTLY more than half of the electorate.
--   * A winner closes the round `resolved` through `close_reschedule_round`, which moves the event
--     and tells everyone on it (`fn_notify_event_seats`; a guest's mail follows the move,
--     `trg_guest_moved`; a sitting follows its mirror, `trg_sitting_follows_calendar`). No winner
--     closes it `lapsed` and the original time stands, which tells nobody, as on the read path. The
--     history line is the read path's own wording, the slot named in the entry's schedule zone.
--   * A round whose close raises is rolled back alone, raises a WARNING and writes an ops.log_entries
--     row (`ops.fn_log_scheduler_event`, reason `settle_failed`), and the run goes on; it is retried
--     next run, still `voting`.
--
-- Returns how many rounds it closed. A second run finds nothing left and returns 0. Every argument has
-- a default, because the job calls it bare. Registered by name as `scheduling-settle-votes` (00005060),
-- every 15 minutes; `deno task cron:run scheduling-settle-votes` runs it by hand.
CREATE OR REPLACE FUNCTION scheduling.fn_settle_votes(
    p_now timestamptz DEFAULT pg_catalog.now(),
    p_limit integer DEFAULT 200
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r record;
    v_status text;
    v_mode text;
    v_deadline timestamptz;
    v_voters integer;
    v_winner uuid;
    v_start timestamptz;
    v_top integer;
    v_tz text;
    v_line uuid;
    v_state text;
    v_message text;
    v_count integer := 0;
BEGIN
    FOR r IN
        SELECT x.id, x.event_id
          FROM scheduling.event_reschedules x
         WHERE x.mode = 'vote'
           AND x.status = 'voting'
           AND COALESCE(scheduling.fn_vote_deadline(x.id) <= p_now, true)
         ORDER BY scheduling.fn_vote_deadline(x.id) NULLS FIRST, x.id
         LIMIT GREATEST(COALESCE(p_limit, 200), 1)
           FOR UPDATE OF x SKIP LOCKED
    LOOP
        BEGIN
            SELECT x.status, x.mode INTO v_status, v_mode
              FROM scheduling.event_reschedules x
             WHERE x.id = r.id;
            v_deadline := scheduling.fn_vote_deadline(r.id);
            CONTINUE WHEN v_status IS DISTINCT FROM 'voting' OR v_mode IS DISTINCT FROM 'vote'
                       OR v_deadline > p_now;

            SELECT count(*)::integer INTO v_voters
              FROM scheduling.event_attendees a
             WHERE a.event_id = r.event_id
               AND a.archived_at IS NULL
               AND a.user_id IS NOT NULL
               AND a.role <> 'host'::scheduling.attendee_role;

            v_winner := NULL;
            v_top := 0;
            SELECT p.id, p.starts_at, t.votes INTO v_winner, v_start, v_top
              FROM scheduling.reschedule_proposals p
             CROSS JOIN LATERAL (
                 SELECT count(*)::integer AS votes
                   FROM scheduling.proposal_votes v
                   JOIN scheduling.event_attendees a ON a.id = v.attendee_id
                  WHERE v.proposal_id = p.id
                    AND a.event_id = r.event_id
                    AND a.archived_at IS NULL
                    AND a.user_id IS NOT NULL
                    AND a.role <> 'host'::scheduling.attendee_role
             ) t
             WHERE p.reschedule_id = r.id
               AND (p.proposed_by_role = 'host' OR p.approved)
             ORDER BY t.votes DESC, p.starts_at, p.id
             LIMIT 1;

            IF v_winner IS NOT NULL AND v_top * 2 > v_voters THEN
                SELECT COALESCE(s.timezone, hs.timezone, 'Europe/London') INTO v_tz
                  FROM scheduling.events e
                  LEFT JOIN scheduling.schedules s ON s.id = e.schedule_id
                  LEFT JOIN scheduling.event_attendees h
                    ON h.event_id = e.id AND h.role = 'host'::scheduling.attendee_role
                   AND h.archived_at IS NULL AND h.user_id IS NOT NULL
                  LEFT JOIN scheduling.schedules hs
                    ON hs.owner_type = 'user'::scheduling.owner_type AND hs.owner_id = h.user_id
                 WHERE e.id = r.event_id
                 LIMIT 1;
                v_line := scheduling.close_reschedule_round(
                    r.id, 'resolved', v_winner, NULL,
                    'Moved to ' || scheduling.fn_slot_label(v_start, v_tz),
                    'Carried by a majority of the attendees.'
                );
            ELSE
                v_line := scheduling.close_reschedule_round(
                    r.id, 'lapsed', NULL, NULL,
                    'Vote closed without a majority',
                    'The original time stands.'
                );
            END IF;

            IF v_line IS NULL THEN
                PERFORM ops.fn_log_scheduler_event(
                    'scheduling-settle-votes', 'already_closed', 'warn',
                    pg_catalog.format('round %s closed under the sweep''s own lock; nothing was settled', r.id),
                    pg_catalog.jsonb_build_object('reschedule_id', r.id, 'event_id', r.event_id)
                );
            ELSE
                v_count := v_count + 1;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
            PERFORM ops.fn_log_scheduler_event(
                'scheduling-settle-votes', 'settle_failed', 'error',
                pg_catalog.format('round %s could not be settled: %s (%s)', r.id, v_message, v_state),
                pg_catalog.jsonb_build_object('reschedule_id', r.id, 'event_id', r.event_id, 'sqlstate', v_state)
            );
        END;
    END LOOP;

    RETURN v_count;
END;
$$;

COMMENT ON FUNCTION scheduling.fn_settle_votes(timestamptz, integer) IS
    'The vote-settlement sweep (audit S-13): closes every vote round still voting past its deadline '
    '(fn_vote_deadline) through close_reschedule_round — resolved when one ballot slot holds strictly '
    'more than half of the entitled voters (eligibleVoterCount''s seats, counting only their ballots), '
    'lapsed otherwise. FOR UPDATE SKIP LOCKED batches of at most p_limit; a failure is logged and the '
    'run goes on. Returns the rounds closed; idempotent. Service role / pg_cron only.';

-- #endregion

-- #region 2. Timezone-aware primitives
-- Minutes from LOCAL midnight in the given IANA zone. `AT TIME ZONE` converts the timestamptz to
-- wall-clock time in that zone, so DST is handled by Postgres rather than by hand.
CREATE OR REPLACE FUNCTION scheduling.fn_local_minute_of_day(p_at timestamptz, p_tz text)
RETURNS integer
LANGUAGE sql
STABLE
AS $$
    SELECT (EXTRACT(HOUR FROM (p_at AT TIME ZONE p_tz)) * 60
          + EXTRACT(MINUTE FROM (p_at AT TIME ZONE p_tz)))::integer;
$$;

-- 0 = Sunday … 6 = Saturday, matching the `weekday` column and JS `Date#getDay`.
CREATE OR REPLACE FUNCTION scheduling.fn_local_weekday(p_at timestamptz, p_tz text)
RETURNS smallint
LANGUAGE sql
STABLE
AS $$
    SELECT EXTRACT(DOW FROM (p_at AT TIME ZONE p_tz))::smallint;
$$;

-- Is the whole span inside the owner's availability of the given kind?
--
-- With a blueprint whose resolved preset (fn_preset_for_blueprint) has been compiled over the span's
-- local dates, the answer is "inside ONE compiled occurrence of that layer" (Decision #217 (d)). In
-- every other case — no blueprint, no preset, a preset not compiled yet, a span outside the compiled
-- window — it is "inside one run of touching active weekly bands of that kind" (Decision #408).
--
-- ⚠️ Known bound (weekly branch): because `end_minute > start_minute` is a table constraint, a band
-- cannot cross local midnight, and therefore neither can a call booked against one. A provider who
-- takes calls from 23:00 to 01:00 must express it as two bands and the call must fit inside one of
-- them. This is a deliberate simplification, not an oversight — modelling midnight-spanning bands
-- would make every downstream free/busy query materially harder for a case no fixture needs yet.
-- Compiled occurrences have no such bound: the evaluator joins touching spans across midnight.
CREATE OR REPLACE FUNCTION scheduling.fn_band_covers(
    p_schedule uuid,
    p_kind scheduling.availability_kind,
    p_starts_at timestamptz,
    p_ends_at timestamptz,
    p_blueprint uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = scheduling, public
AS $$
DECLARE
    v_preset uuid;
    v_tz text;
    v_start_minute integer;
    v_end_minute integer;
    v_same_day boolean;
    v_to_midnight boolean;
BEGIN
    IF p_blueprint IS NOT NULL THEN
        v_preset := scheduling.fn_preset_for_blueprint (p_blueprint);
        IF v_preset IS NOT NULL AND EXISTS (
            SELECT 1
              FROM scheduling.availability_presets p
              JOIN scheduling.schedules s ON s.id = p.schedule_id
             WHERE p.id = v_preset
               AND p.compiled_from <= (p_starts_at AT TIME ZONE s.timezone)::date
               AND p.compiled_through >= (p_ends_at AT TIME ZONE s.timezone)::date
        ) THEN
            RETURN scheduling.fn_occurrence_covers (v_preset, p_kind, p_starts_at, p_ends_at);
        END IF;
    END IF;

    SELECT s.timezone INTO v_tz FROM scheduling.schedules s WHERE s.id = p_schedule;
    IF v_tz IS NULL THEN
        RETURN false;
    END IF;
    v_start_minute := scheduling.fn_local_minute_of_day (p_starts_at, v_tz);
    v_end_minute := scheduling.fn_local_minute_of_day (p_ends_at, v_tz);
    v_same_day := scheduling.fn_local_weekday (p_ends_at, v_tz) = scheduling.fn_local_weekday (p_starts_at, v_tz);
    -- A band that runs to 24:00 covers a slot ending at the NEXT local midnight — minute 0 of the
    -- following day — which the slot grid offers (slot-grid.ts) and the editor allows (end_minute <=
    -- 1440).
    v_to_midnight := v_end_minute = 0
        AND (p_ends_at AT TIME ZONE v_tz)::date = (p_starts_at AT TIME ZONE v_tz)::date + 1;

    -- Bands of one day that TOUCH read as one span, so a booking may run from one into the next: the
    -- default template's mirror splits a working day where its price changes (Decision #408). Bands of
    -- a kind and day never overlap (save_owner_availability refuses it), so each run of touching bands
    -- is one island, and the span must sit inside one island. gateCovers (slot-grid.ts) is the same.
    RETURN EXISTS (
        WITH day_bands AS (
            SELECT r.start_minute,
                   r.end_minute,
                   max(r.end_minute) OVER (
                       ORDER BY r.start_minute, r.end_minute
                       ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                   ) AS prior_end
              FROM scheduling.availability_rules r
             WHERE r.schedule_id = p_schedule
               AND r.kind = p_kind
               AND r.is_active
               AND r.weekday = scheduling.fn_local_weekday (p_starts_at, v_tz)
        ), runs AS (
            SELECT d.start_minute,
                   d.end_minute,
                   sum(CASE WHEN d.start_minute <= d.prior_end THEN 0 ELSE 1 END)
                       OVER (ORDER BY d.start_minute, d.end_minute) AS run
              FROM day_bands d
        )
        SELECT 1
          FROM runs
         GROUP BY runs.run
        HAVING min(runs.start_minute) <= v_start_minute
           AND (
               (v_same_day AND max(runs.end_minute) >= v_end_minute)
               OR (v_to_midnight AND max(runs.end_minute) = 1440)
           )
    );
END;
$$;

-- Is this span inside the hours a call may be booked in? Availability is one layer (Decision #408),
-- so those are the working hours. The name, and the 'outside_call_window' refusal it backs, predate
-- the ruling and are kept for the callers that know them.
CREATE OR REPLACE FUNCTION scheduling.fn_call_window_covers(
    p_schedule uuid, p_starts_at timestamptz, p_ends_at timestamptz
)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
    SELECT scheduling.fn_band_covers (p_schedule, 'working_hours'::scheduling.availability_kind, p_starts_at, p_ends_at);
$$;

-- The price of a PAID call starting at p_starts_at (Decision #408): the price of the active weekly
-- band the start falls in, when that band carries one, else call_settings' fee. A band carries the
-- price of the default template rule it mirrors (save_owner_availability). Always one row, NULL
-- columns when no price is set at all; no row for a schedule the caller may not read — a visitor reads
-- a published schedule's prices, as its call offer already shows its fee. Paid calls are off (Decision
-- #343, ruling C1), so nothing charges this yet: it is the price the paid path holds when built.
CREATE OR REPLACE FUNCTION scheduling.fn_resolved_slot_fee(p_schedule_id uuid, p_starts_at timestamptz)
RETURNS TABLE (fee_amount_minor bigint, fee_currency char(3))
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tz text;
    v_minute integer;
    v_weekday smallint;
BEGIN
    IF NOT (scheduling.fn_schedule_is_public (p_schedule_id) OR scheduling.fn_can_manage_schedule (p_schedule_id)) THEN
        RETURN;
    END IF;
    SELECT s.timezone INTO v_tz FROM scheduling.schedules s WHERE s.id = p_schedule_id;
    v_minute := scheduling.fn_local_minute_of_day (p_starts_at, v_tz);
    v_weekday := scheduling.fn_local_weekday (p_starts_at, v_tz);

    RETURN QUERY
    SELECT COALESCE(band.amount, cs.fee_amount_minor),
           CASE WHEN band.amount IS NOT NULL THEN band.currency ELSE cs.fee_currency END
      FROM (SELECT 1) AS one
      LEFT JOIN LATERAL (
          -- Bands of a day never overlap, so at most one holds the minute; the order only settles a tie.
          SELECT r.fee_amount_minor AS amount, r.fee_currency AS currency
            FROM scheduling.availability_rules r
           WHERE r.schedule_id = p_schedule_id
             AND r.kind = 'working_hours'::scheduling.availability_kind
             AND r.is_active
             AND r.weekday = v_weekday
             AND r.start_minute <= v_minute
             AND v_minute < r.end_minute
             AND r.fee_amount_minor IS NOT NULL
           ORDER BY r.fee_amount_minor DESC
           LIMIT 1
      ) AS band ON true
      LEFT JOIN scheduling.call_settings cs ON cs.schedule_id = p_schedule_id;
END;
$$;

-- A paid call as a buyer or a visitor may buy it (SCH-WP6; Decision #343, ruling C1): whether the
-- schedule sells paid calls (`offered`), whether it can take this one now (`payable`: offered, priced,
-- and its earner payout-ready by the booking door's own rule, finance.fn_assert_seller_payout_ready —
-- every shareholder of a team's, read as a yes or no, so a buyer is never told who still has to act),
-- the price at p_starts_at (fn_resolved_slot_fee; the schedule's own fee when no start is named) and
-- the paid length. The one read the public call offer, the basket and checkout price a paid call by,
-- so none shows a call finance.place_wallet_order would refuse. NULL for a schedule the caller may not
-- read, or one with no call settings. A business or enterprise calendar sells no paid call: its money
-- would name no earner (projects.fn_consultation_engagement_for).
CREATE OR REPLACE FUNCTION scheduling.get_paid_call_quote(p_schedule uuid, p_starts_at timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_s scheduling.schedules;
    cs scheduling.call_settings;
    v_host uuid;
    v_earner boolean;
    v_ready boolean := false;
    v_fee bigint;
    v_cur text;
BEGIN
    IF NOT (scheduling.fn_schedule_is_public (p_schedule) OR scheduling.fn_can_manage_schedule (p_schedule)) THEN
        RETURN NULL;
    END IF;
    SELECT * INTO v_s FROM scheduling.schedules WHERE id = p_schedule;
    SELECT * INTO cs FROM scheduling.call_settings WHERE schedule_id = p_schedule;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_earner := v_s.owner_type IN ('user'::scheduling.owner_type, 'freelancer'::scheduling.owner_type,
                                   'team'::scheduling.owner_type);
    v_host := scheduling.fn_schedule_host (p_schedule);
    IF v_s.owner_type = 'team'::scheduling.owner_type THEN
        v_ready := NOT EXISTS (
            SELECT 1 FROM finance.fn_team_shareholders (v_s.owner_id) AS s(uid)
             WHERE NOT finance.fn_freelancer_payout_ready (s.uid)
        );
    ELSIF v_earner AND v_host IS NOT NULL THEN
        v_ready := finance.fn_freelancer_payout_ready (v_host);
    END IF;

    IF p_starts_at IS NULL THEN
        v_fee := cs.fee_amount_minor;
        v_cur := cs.fee_currency;
    ELSE
        SELECT f.fee_amount_minor, f.fee_currency INTO v_fee, v_cur
          FROM scheduling.fn_resolved_slot_fee (p_schedule, p_starts_at) f;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'offered', cs.accepts_calls AND cs.paid_enabled AND v_earner,
        'payable', cs.accepts_calls AND cs.paid_enabled AND v_earner AND v_ready AND COALESCE(v_fee, 0) > 0,
        'fee_amount_minor', v_fee,
        'fee_currency', pg_catalog.upper(v_cur),
        'duration_minutes', cs.paid_duration_minutes
    );
END;
$$;

-- #endregion

-- #region 3. Slot availability (buffers + blackouts + existing events + confirmed calls)
-- The span is widened by the provider's configured buffers BEFORE any conflict test, so two calls
-- can never be stacked back-to-back and a call can never butt against an existing commitment.
CREATE OR REPLACE FUNCTION scheduling.fn_slot_is_free(
    p_schedule uuid, p_starts_at timestamptz, p_ends_at timestamptz,
    -- A call moving its own time must not be refused for overlapping itself.
    p_exclude_call uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = scheduling, security, public
AS $$
DECLARE
    v_before  integer;
    v_after   integer;
    v_pad     integer;
    v_start   timestamptz;
    v_end     timestamptz;
BEGIN
    SELECT cs.buffer_before_minutes, cs.buffer_after_minutes
      INTO v_before, v_after
      FROM scheduling.call_settings cs
     WHERE cs.schedule_id = p_schedule;

    -- No settings row yet → fall back to the platform default buffer on the trailing edge.
    IF v_before IS NULL THEN
        v_before := 0;
        v_after  := COALESCE((
            SELECT (pp.value #>> '{}')::integer
              FROM security.platform_params pp
             WHERE pp.key = 'discovery_call_default_buffer_minutes'
        ), 10);
    END IF;

    -- Buffers belong to EVERY commitment, not just the one being requested: an existing call at
    -- 14:00–14:15 with a 10-minute trailing buffer must block a 14:15 request. Comparing two spans
    -- each widened by (before, after) is algebraically identical to widening only the requested
    -- span by (before + after) on BOTH edges and comparing against the raw stored span — which is
    -- what this does, so the stored rows need no per-row buffer lookup.
    v_pad   := v_before + v_after;
    v_start := p_starts_at - make_interval(mins => v_pad);
    v_end   := p_ends_at   + make_interval(mins => v_pad);

    -- The blackout test uses the RAW span: a blackout is an absolute boundary, and a call that ends
    -- exactly when time-off begins is legitimate. Buffers protect against back-to-back CALLS.
    IF scheduling.fn_is_blacked_out (p_schedule, p_starts_at, p_ends_at) THEN
        RETURN false;
    END IF;

    IF scheduling.fn_has_conflicting_event (p_schedule, v_start, v_end) THEN
        RETURN false;
    END IF;

    -- A call that is proposed or confirmed already holds the slot; declined/cancelled/expired ones
    -- release it.
    RETURN NOT EXISTS (
        SELECT 1
          FROM scheduling.discovery_calls c
         WHERE c.host_schedule_id = p_schedule
           AND c.status IN ('proposed'::scheduling.call_status, 'confirmed'::scheduling.call_status)
           AND COALESCE(c.confirmed_start, c.proposed_start) < v_end
           AND COALESCE(c.confirmed_end,   c.proposed_end)   > v_start
           AND c.id IS DISTINCT FROM p_exclude_call
    );
END;
$$;

-- #endregion

-- #region 4. The booking gate
-- Returns NULL when the request is allowed, or a short machine-readable reason code when it is not.
-- Returning a REASON rather than a bare boolean lets the UI explain the refusal ("outside call
-- hours", "too soon") without re-deriving the rules client-side.
CREATE OR REPLACE FUNCTION scheduling.fn_call_request_refusal(
    p_schedule uuid,
    p_requester uuid,
    p_type scheduling.call_type,
    p_starts_at timestamptz,
    p_ends_at timestamptz,
    -- The call being moved (scheduling.propose_call_time): it is judged without counting itself.
    p_exclude_call uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = scheduling, security, public
AS $$
DECLARE
    s   scheduling.call_settings%ROWTYPE;
    v_minutes  integer;
    v_expected integer;
    v_max      integer;
    v_hosted   integer;
    v_recent   timestamptz;
    v_tz       text;
    v_week     timestamptz;
BEGIN
    SELECT * INTO s FROM scheduling.call_settings WHERE schedule_id = p_schedule;
    SELECT sc.timezone INTO v_tz FROM scheduling.schedules sc WHERE sc.id = p_schedule;

    IF NOT FOUND OR NOT s.accepts_calls THEN
        RETURN 'calls_not_offered';
    END IF;

    IF p_type = 'courtesy'::scheduling.call_type AND NOT s.courtesy_enabled THEN
        RETURN 'courtesy_not_offered';
    END IF;

    IF p_type = 'paid'::scheduling.call_type AND NOT s.paid_enabled THEN
        RETURN 'paid_not_offered';
    END IF;

    v_minutes := (EXTRACT(EPOCH FROM (p_ends_at - p_starts_at)) / 60)::integer;

    -- The duration is the provider's, not the requester's: a booking must match the configured
    -- length exactly so the grid and the calendar agree.
    -- (The CASE is assigned to a variable rather than inlined into the IF: plpgsql scans an IF
    -- condition for the terminating THEN without tracking CASE/END, so an inline CASE swallows it.)
    v_expected := CASE p_type
        WHEN 'courtesy'::scheduling.call_type THEN s.courtesy_duration_minutes
        ELSE s.paid_duration_minutes
    END;

    IF v_minutes <> v_expected THEN
        RETURN 'duration_mismatch';
    END IF;

    v_max := COALESCE((
        SELECT (pp.value #>> '{}')::integer
          FROM security.platform_params pp
         WHERE pp.key = 'discovery_call_max_duration_minutes'
    ), 240);

    IF v_minutes > v_max THEN
        RETURN 'duration_exceeds_platform_max';
    END IF;

    IF p_starts_at < now() + make_interval(mins => s.min_notice_minutes) THEN
        RETURN 'inside_minimum_notice';
    END IF;

    IF p_starts_at > now() + make_interval(days => s.max_advance_days) THEN
        RETURN 'beyond_booking_horizon';
    END IF;

    IF NOT scheduling.fn_call_window_covers (p_schedule, p_starts_at, p_ends_at) THEN
        RETURN 'outside_call_window';
    END IF;

    IF NOT scheduling.fn_slot_is_free (p_schedule, p_starts_at, p_ends_at, p_exclude_call) THEN
        RETURN 'slot_unavailable';
    END IF;

    -- Anti-abuse, courtesy calls only. A paid call is self-limiting.
    IF p_type = 'courtesy'::scheduling.call_type THEN
        IF s.courtesy_max_per_week > 0 THEN
            -- The provider's own week (Monday 00:00 in their time zone), not the database session's
            -- UTC one: a London call at 00:30 on a Monday belongs to that Monday's week.
            v_week := date_trunc('week', p_starts_at AT TIME ZONE COALESCE(v_tz, 'UTC')) AT TIME ZONE COALESCE(v_tz, 'UTC');
            SELECT count(*) INTO v_hosted
              FROM scheduling.discovery_calls c
             WHERE c.host_schedule_id = p_schedule
               AND c.call_type = 'courtesy'::scheduling.call_type
               AND c.status IN (
                   'proposed'::scheduling.call_status,
                   'confirmed'::scheduling.call_status,
                   'completed'::scheduling.call_status
               )
               AND COALESCE(c.confirmed_start, c.proposed_start) >= v_week
               AND COALESCE(c.confirmed_start, c.proposed_start) <  v_week + interval '7 days'
               AND c.id IS DISTINCT FROM p_exclude_call;

            IF v_hosted >= s.courtesy_max_per_week THEN
                RETURN 'weekly_courtesy_cap_reached';
            END IF;
        END IF;

        IF s.courtesy_cooldown_days > 0 THEN
            SELECT max(COALESCE(c.confirmed_start, c.proposed_start)) INTO v_recent
              FROM scheduling.discovery_calls c
             WHERE c.host_schedule_id = p_schedule
               AND c.requester_user_id = p_requester
               AND c.call_type = 'courtesy'::scheduling.call_type
               AND c.status IN (
                   'proposed'::scheduling.call_status,
                   'confirmed'::scheduling.call_status,
                   'completed'::scheduling.call_status
               )
               AND c.id IS DISTINCT FROM p_exclude_call;

            IF v_recent IS NOT NULL
               AND v_recent > now() - make_interval(days => s.courtesy_cooldown_days) THEN
                RETURN 'requester_in_cooldown';
            END IF;
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

-- The boolean face of the same gate, for a pre-flight UI check.
CREATE OR REPLACE FUNCTION scheduling.fn_can_request_call(
    p_schedule uuid,
    p_requester uuid,
    p_type scheduling.call_type,
    p_starts_at timestamptz,
    p_ends_at timestamptz
)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
    SELECT scheduling.fn_call_request_refusal (p_schedule, p_requester, p_type, p_starts_at, p_ends_at) IS NULL;
$$;

-- #endregion

-- #region 5. Enforcement triggers
-- A trusted backend path (service-role, webhooks, sweeps) has no `auth.uid()`; those callers own
-- the rules in their own layer and are not re-gated here — the trigger guards the CLIENT path.

CREATE OR REPLACE FUNCTION scheduling.fn_enforce_call_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = scheduling, public
AS $$
DECLARE
    v_reason text;
BEGIN
    IF auth.uid () IS NULL THEN
        RETURN NEW;
    END IF;

    v_reason := scheduling.fn_call_request_refusal (
        NEW.host_schedule_id, NEW.requester_user_id, NEW.call_type, NEW.proposed_start, NEW.proposed_end
    );

    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION 'Discovery call refused: %', v_reason
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

-- The legal-transition matrix + the derived lifecycle stamps. Documented in
-- PRODUCT_MANAGEMENT.md §3.5 as a DOMAIN lifecycle (never a delivery-board column).
CREATE OR REPLACE FUNCTION scheduling.fn_enforce_call_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = scheduling, security, public
AS $$
DECLARE
    v_legal   boolean;
    v_window  integer;
    v_slot    timestamptz;
BEGIN
    IF NEW.status = OLD.status THEN
        RETURN NEW;
    END IF;

    v_legal := CASE OLD.status
        WHEN 'proposed'::scheduling.call_status THEN
            NEW.status IN (
                'proposed'::scheduling.call_status,   -- reschedule: back to proposed with a new slot
                'confirmed'::scheduling.call_status,
                'declined'::scheduling.call_status,
                'cancelled'::scheduling.call_status,
                'expired'::scheduling.call_status
            )
        WHEN 'confirmed'::scheduling.call_status THEN
            NEW.status IN (
                'proposed'::scheduling.call_status,   -- reschedule of an agreed call
                'cancelled'::scheduling.call_status,
                'completed'::scheduling.call_status,
                'no_show'::scheduling.call_status
            )
        ELSE false   -- declined / cancelled / completed / no_show / expired are terminal
    END;

    IF NOT v_legal AND auth.uid () IS NOT NULL THEN
        RAISE EXCEPTION 'Illegal discovery-call transition % → %', OLD.status, NEW.status
            USING ERRCODE = 'check_violation';
    END IF;

    -- Derived stamps, so a client cannot forge them.
    IF NEW.status = 'confirmed'::scheduling.call_status THEN
        NEW.confirmed_at := COALESCE(NEW.confirmed_at, now());
        NEW.responded_at := COALESCE(NEW.responded_at, now());
    END IF;

    IF NEW.status = 'declined'::scheduling.call_status THEN
        NEW.responded_at := COALESCE(NEW.responded_at, now());
    END IF;

    IF NEW.status = 'completed'::scheduling.call_status THEN
        NEW.completed_at := COALESCE(NEW.completed_at, now());
    END IF;

    IF NEW.status = 'cancelled'::scheduling.call_status THEN
        NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());

        v_window := COALESCE((
            SELECT (pp.value #>> '{}')::integer
              FROM security.platform_params pp
             WHERE pp.key = 'discovery_call_cancellation_window_hours'
        ), 24);

        v_slot := COALESCE(NEW.confirmed_start, NEW.proposed_start);
        NEW.is_late_cancel := v_slot IS NOT NULL
            AND NEW.cancelled_at > v_slot - make_interval(hours => v_window);
    END IF;

    -- A reschedule is a return to `proposed`, not a status of its own.
    IF NEW.status = 'proposed'::scheduling.call_status
       AND OLD.status <> 'proposed'::scheduling.call_status THEN
        NEW.reschedule_count := OLD.reschedule_count + 1;
        -- The agreed slot is released with the agreement: free/busy, both agendas and the booking
        -- gate read COALESCE(confirmed_*, proposed_*), so a stale confirmed pair kept the OLD time
        -- occupied and left the new one bookable by somebody else.
        NEW.confirmed_at := NULL;
        NEW.confirmed_start := NULL;
        NEW.confirmed_end := NULL;
    END IF;

    RETURN NEW;
END;
$$;

-- A rostered event moves only through its negotiation. A schedule owner may manage the entries on
-- their own calendar directly (the events policy), but once people are SEATED on one the 12-hour
-- lockout, the host-approval gate and the majority rule are what move it: a direct change of its
-- time or status is refused, and it is never deleted (root CLAUDE.md §5) — the delete would cascade
-- the roster, the rounds, the votes and the log away. Client roles only; the scheduling service
-- (service role, after the SSOT's rules) closes rounds through close_reschedule_round.
--
-- INVOKER on purpose: inside a SECURITY DEFINER function `current_user` is the function's owner, so
-- the client-role test below would never match and the guard would wave everything through. The
-- roster lookup it needs is the definer helper, so the answer does not depend on the caller's RLS.
CREATE OR REPLACE FUNCTION scheduling.fn_event_has_roster(p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM scheduling.event_attendees a
        WHERE a.event_id = p_event_id AND a.archived_at IS NULL
    );
$$;

-- Does anybody on this entry hold a vote? A guest answers by link and cannot reach a round, so a host
-- whose only company is guests moves the entry freely, and the guests are told (trg_guest_moved).
CREATE OR REPLACE FUNCTION scheduling.fn_event_has_voters(p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM scheduling.event_attendees a
        WHERE a.event_id = p_event_id AND a.archived_at IS NULL
          AND a.user_id IS NOT NULL AND a.role <> 'host'::scheduling.attendee_role
    );
$$;

-- Who made an entry is a fact, not a field. A client could write this column, which put somebody else's
-- name on an invitation, seated them as its host and spent their limits. INVOKER for the same reason
-- as the guard below: inside a definer `current_user` is the owner, and a door may write it.
CREATE OR REPLACE FUNCTION scheduling.fn_stamp_event_creator()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated') THEN
        NEW.created_by := CASE TG_OP WHEN 'INSERT' THEN auth.uid () ELSE OLD.created_by END;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION scheduling.fn_guard_rostered_event()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user NOT IN ('anon', 'authenticated') THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    IF scheduling.fn_event_has_roster(OLD.id) THEN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: people are booked on this event — cancel or reschedule it instead';
        END IF;
        -- Ending an entry still needs a withdrawal first, or it could go with its guests never told.
        IF NEW.status IS DISTINCT FROM OLD.status OR NEW.schedule_id IS DISTINCT FROM OLD.schedule_id
           OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
           OR ((NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at)
               AND scheduling.fn_event_has_voters(OLD.id)) THEN
            RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: people are booked on this event — propose a new time instead';
        END IF;
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- A recurring series (scheduling.events recurrence_rule / recurrence_parent_id) is one level deep and
-- lives on one anchor: an occurrence names a MASTER (a row with a rule) on the same schedule and
-- project, and a master that still has occurrences keeps its rule and its anchor. The table's CHECKs
-- state the rest (an occurrence carries no rule, and never names itself). FOR SHARE holds the master
-- while an occurrence attaches, so a concurrent edit dropping its rule waits and then sees the child.
--
-- SECURITY DEFINER so neither lookup depends on the caller's RLS: a manager editing a master must not
-- pass the occurrence check because an occurrence is hidden from them. The body is two key lookups on
-- scheduling.events; nothing a caller supplies reaches dynamic SQL.
CREATE OR REPLACE FUNCTION scheduling.fn_guard_event_recurrence()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.recurrence_parent_id IS NOT NULL THEN
        PERFORM 1 FROM scheduling.events m
         WHERE m.id = NEW.recurrence_parent_id
           AND m.recurrence_rule IS NOT NULL
           AND m.schedule_id IS NOT DISTINCT FROM NEW.schedule_id
           AND m.project_id IS NOT DISTINCT FROM NEW.project_id
           FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'recurrence_parent_id: not a recurring event on this calendar';
        END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.recurrence_rule IS NOT NULL
       AND (NEW.recurrence_rule IS NULL OR NEW.schedule_id IS DISTINCT FROM OLD.schedule_id
            OR NEW.project_id IS DISTINCT FROM OLD.project_id)
       AND EXISTS (SELECT 1 FROM scheduling.events o WHERE o.recurrence_parent_id = OLD.id) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'recurrence_rule: this series still has occurrences';
    END IF;
    RETURN NEW;
END;
$$;

-- #region 5a. Editing a series (Decision #712)
-- One edit to a repeating entry, written whole. The scheduling service plans it (series-edit.ts in
-- @projective/types: the database never expands a rule) and this door writes the plan in ONE
-- transaction, so a series is never left half moved. SECURITY INVOKER: it runs as the caller under the
-- same `Add` / `Edit scheduling events` policies as every other write a host makes to their own entries
-- (live-entries.ts), so RLS is the gate, and it reads only columns the caller is granted. Its own
-- checks hold a plan to the one series it names.
--
-- p_event is the occurrence the edit was made on. p_plan:
--   mode      'series' (every occurrence alike; a first cadence when the entry has no rule yet),
--             'stop' (the edited occurrence stays, alone, and the rest go) or
--             'detach' (the edited occurrence leaves to stand alone)
--   anchor    the series' master
--   fields    what every written row takes: title, kind, all_day, location, description, and
--             external_sync and accent when present
--   rule      the master's rule ('series')        exdates   its gaps ('series', 'detach')
--   keep      [{id, starts_at, ends_at}], the rows written ('series': the master first)
--   archive   rows taken off the calendar         unlink    rows no longer linked to the master
--   insert    [{starts_at, ends_at}], new occurrences ('series')
-- Answers {"anchor": the series' master afterwards, "inserted": [ids]}. A master that detaches hands
-- its series to an archived copy of itself, whose own date the series then never lays, so the entry
-- that left keeps its id, its room and its alerts.
CREATE OR REPLACE FUNCTION scheduling.write_series(p_event uuid, p_plan jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_mode text := p_plan ->> 'mode';
    v_fields jsonb := COALESCE(p_plan -> 'fields', '{}'::jsonb);
    v_keep jsonb := COALESCE(p_plan -> 'keep', '[]'::jsonb);
    v_anchor uuid;
    v_exdates date[];
    v_archive uuid[];
    v_unlink uuid[];
    v_named uuid[];
    v_inserted uuid[] := '{}';
    v_rule text;
    v_parent uuid;
BEGIN
    IF v_mode IS NULL OR v_mode NOT IN ('series', 'stop', 'detach')
       OR pg_catalog.jsonb_typeof(v_keep) <> 'array' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'plan: not a plan this door writes';
    END IF;
    v_anchor := (p_plan ->> 'anchor')::uuid;
    v_exdates := ARRAY(SELECT d::date FROM pg_catalog.jsonb_array_elements_text(COALESCE(p_plan -> 'exdates', '[]'::jsonb)) AS d);
    v_archive := ARRAY(SELECT i::uuid FROM pg_catalog.jsonb_array_elements_text(COALESCE(p_plan -> 'archive', '[]'::jsonb)) AS i);
    v_unlink := ARRAY(SELECT i::uuid FROM pg_catalog.jsonb_array_elements_text(COALESCE(p_plan -> 'unlink', '[]'::jsonb)) AS i);

    -- The master first, then the occurrence, so two edits to one series queue rather than deadlock.
    -- A row RLS hides is simply not found: someone else's entry reads as not the caller's to edit.
    SELECT x.recurrence_rule INTO v_rule FROM scheduling.events x
     WHERE x.id = v_anchor AND x.project_id IS NULL AND x.source_connection_id IS NULL
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'event: not yours to edit';
    END IF;
    SELECT x.recurrence_parent_id INTO v_parent FROM scheduling.events x
     WHERE x.id = p_event AND x.archived_at IS NULL
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'event: not yours to edit';
    END IF;
    IF NOT (p_event = v_anchor OR v_parent IS NOT DISTINCT FROM v_anchor)
       OR (v_rule IS NULL AND NOT (v_mode = 'series' AND p_event = v_anchor)) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'plan: that entry is not in this series';
    END IF;
    v_named := ARRAY(SELECT (k.value ->> 'id')::uuid FROM pg_catalog.jsonb_array_elements(v_keep) AS k(value))
        || v_archive || v_unlink;
    IF EXISTS (
        SELECT 1 FROM pg_catalog.unnest(v_named) AS n(id)
         WHERE n.id IS DISTINCT FROM v_anchor
           AND NOT EXISTS (
               SELECT 1 FROM scheduling.events x WHERE x.id = n.id AND x.recurrence_parent_id = v_anchor
           )
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'plan: a row outside this series';
    END IF;

    IF v_mode = 'detach' THEN
        IF p_event = v_anchor THEN
            INSERT INTO scheduling.events (
                schedule_id, kind, status, title, starts_at, ends_at, all_day, accent, location,
                description, external_sync, recurrence_rule, recurrence_exdates, routine_id,
                availability_behavior, archived_at
            )
            SELECT x.schedule_id, x.kind, 'cancelled', x.title, x.starts_at, x.ends_at, x.all_day,
                   x.accent, x.location, x.description, x.external_sync, x.recurrence_rule, v_exdates,
                   x.routine_id, x.availability_behavior, pg_catalog.now()
              FROM scheduling.events x
             WHERE x.id = p_event
            RETURNING id INTO v_anchor;
            UPDATE scheduling.events x SET recurrence_parent_id = v_anchor
             WHERE x.recurrence_parent_id = p_event;
            UPDATE scheduling.events x SET recurrence_rule = NULL, recurrence_exdates = '{}'
             WHERE x.id = p_event;
        ELSE
            UPDATE scheduling.events x SET recurrence_parent_id = NULL WHERE x.id = p_event;
            UPDATE scheduling.events x SET recurrence_exdates = v_exdates WHERE x.id = v_anchor;
        END IF;
    ELSIF v_mode = 'stop' THEN
        UPDATE scheduling.events x SET status = 'cancelled', archived_at = pg_catalog.now()
         WHERE x.id = ANY (v_archive) AND x.archived_at IS NULL;
        UPDATE scheduling.events x SET recurrence_parent_id = NULL
         WHERE x.id = ANY (v_unlink) AND x.recurrence_parent_id = v_anchor;
        IF p_event = v_anchor THEN
            UPDATE scheduling.events x SET recurrence_rule = NULL, recurrence_exdates = '{}'
             WHERE x.id = v_anchor;
        END IF;
    ELSE
        IF NULLIF(p_plan ->> 'rule', '') IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'plan: a series needs its rule';
        END IF;
        -- An entry with people on it never becomes a series: a seat is one row, and a series lists
        -- once (scheduling.fn_invitable_event).
        IF v_rule IS NULL AND EXISTS (
            SELECT 1 FROM scheduling.event_attendees g
             WHERE g.event_id = v_anchor AND g.role <> 'host' AND g.archived_at IS NULL
        ) THEN
            RAISE EXCEPTION USING ERRCODE = '55000',
                MESSAGE = 'event: people are invited to this entry, so it can''t repeat yet';
        END IF;
        UPDATE scheduling.events x
           SET recurrence_rule = p_plan ->> 'rule', recurrence_exdates = v_exdates
         WHERE x.id = v_anchor;
        UPDATE scheduling.events x SET recurrence_parent_id = NULL
         WHERE x.id = ANY (v_unlink) AND x.recurrence_parent_id = v_anchor;
        UPDATE scheduling.events x SET status = 'cancelled', archived_at = pg_catalog.now()
         WHERE x.id = ANY (v_archive) AND x.archived_at IS NULL;
    END IF;

    UPDATE scheduling.events x
       SET title = COALESCE(v_fields ->> 'title', x.title),
           kind = COALESCE((v_fields ->> 'kind')::scheduling.event_kind, x.kind),
           all_day = COALESCE((v_fields ->> 'all_day')::boolean, x.all_day),
           location = CASE WHEN v_fields ? 'location' THEN v_fields ->> 'location' ELSE x.location END,
           description = CASE WHEN v_fields ? 'description' THEN v_fields ->> 'description' ELSE x.description END,
           external_sync = COALESCE((v_fields ->> 'external_sync')::boolean, x.external_sync),
           accent = CASE WHEN v_fields ? 'accent' THEN v_fields ->> 'accent' ELSE x.accent END,
           starts_at = (k.value ->> 'starts_at')::timestamptz,
           ends_at = (k.value ->> 'ends_at')::timestamptz
      FROM pg_catalog.jsonb_array_elements(v_keep) AS k(value)
     WHERE x.id = (k.value ->> 'id')::uuid;

    IF v_mode = 'series' THEN
        WITH made AS (
            INSERT INTO scheduling.events (
                schedule_id, kind, status, title, starts_at, ends_at, all_day, accent, location,
                description, external_sync, recurrence_parent_id, routine_id, availability_behavior
            )
            SELECT e.schedule_id, e.kind, e.status, e.title, (s.value ->> 'starts_at')::timestamptz,
                   (s.value ->> 'ends_at')::timestamptz, e.all_day, e.accent, e.location, e.description,
                   e.external_sync, v_anchor, e.routine_id, e.availability_behavior
              FROM scheduling.events e
             CROSS JOIN pg_catalog.jsonb_array_elements(COALESCE(p_plan -> 'insert', '[]'::jsonb)) AS s(value)
             WHERE e.id = p_event
            RETURNING id
        )
        SELECT COALESCE(pg_catalog.array_agg(made.id), '{}') INTO v_inserted FROM made;
    END IF;
    RETURN pg_catalog.jsonb_build_object('anchor', v_anchor, 'inserted', pg_catalog.to_jsonb(v_inserted));
END;
$$;
-- #endregion

-- #region 5b. Routines and availability behaviour (Decision #389)
-- Does somebody else rely on this entry holding its time? A paid sitting, a booking, an engagement's
-- meeting or anything with people seated on it: letting a client book over one would double-book a
-- commitment, so none of them can be passive. Everything else is its host's own time to give away.
CREATE OR REPLACE FUNCTION scheduling.fn_event_holds_time(e scheduling.events)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT e.project_id IS NOT NULL
        OR e.source_session_event_id IS NOT NULL
        OR e.kind IN ('session'::scheduling.event_kind, 'booking'::scheduling.event_kind)
        OR scheduling.fn_event_has_roster(e.id);
$$;

-- The table's half of that rule, for every role and every path to the column, so the service-role
-- doors and a direct PostgREST write are held to the same line. It fires only on a row that is not
-- `disruptive` (Available, Tentative or Not working; Decision #701), and on what could turn one into a
-- commitment: somebody relying on an entry needs it Busy, not a hold a free meeting can book over.
CREATE OR REPLACE FUNCTION scheduling.fn_guard_event_behavior()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF scheduling.fn_event_holds_time(NEW) THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: this is a commitment, so it has to hold its time';
    END IF;
    RETURN NEW;
END;
$$;

-- Seating somebody makes an entry a commitment, so one that is not Busy takes its time back. Here on the table
-- rather than in each door that seats people, because the time has to hold whichever way a seat
-- arrived. Asks the roster helper, so a seat that does not count changes nothing.
CREATE OR REPLACE FUNCTION scheduling.trg_seat_holds_time()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE scheduling.events e
       SET availability_behavior = 'disruptive'
     WHERE e.id = NEW.event_id
       AND e.availability_behavior <> 'disruptive'
       AND scheduling.fn_event_has_roster (e.id);
    RETURN NULL;
END;
$$;

-- A routine's behaviour moves the entries that agree with it. One its host set apart keeps its own,
-- and a commitment stays where it is. A DEFINER, because the predicate reads the whole row and the
-- room's columns are withheld from every client role (00002520), so as the invoker this refused the
-- owner their own routine. The routine's RLS has already passed by now, and fk_event_routine puts
-- every row this can reach on that routine's own schedule.
CREATE OR REPLACE FUNCTION scheduling.trg_routine_behavior()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE scheduling.events e
       SET availability_behavior = NEW.behavior
     WHERE e.routine_id = NEW.id
       AND e.availability_behavior = OLD.behavior
       AND NOT scheduling.fn_event_holds_time(e);
    RETURN NULL;
END;
$$;

-- Organise one entry, and with it its whole series, because a series lists once and a half-moved one
-- would list twice. `p_changes` names what moves: `routine_id` (null takes it out) and
-- `availability_behavior`. A key left out stays as it is, and joining a routine takes on the routine's
-- behaviour unless the same call names one. Leaving a routine changes nothing else: the entry keeps
-- what it was doing, and says so on its row.
--
-- A definer for one reason: an entry read from a connected calendar finds its series through
-- connected_event_details, which no client role may read. Its only two writes are these columns, so a
-- provider never hears of it, and a row already saying this is not written at all, which keeps a save
-- from queueing a provider write per occurrence (trg_event_mirrors fires on the column, changed or not).
-- Answers the rows it wrote, for the agenda's re-read.
CREATE OR REPLACE FUNCTION scheduling.organise_event(p_event uuid, p_changes jsonb)
RETURNS uuid[]
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    e scheduling.events;
    v_join uuid := p_changes ->> 'routine_id';
    v_behavior text := p_changes ->> 'availability_behavior';
    v_inherited text;
    v_root uuid;
    v_series text;
    v_ids uuid[];
BEGIN
    SELECT * INTO e FROM scheduling.events x WHERE x.id = p_event AND x.archived_at IS NULL;
    IF NOT FOUND OR e.schedule_id IS NULL OR e.project_id IS NOT NULL
       OR NOT scheduling.fn_can_manage_schedule (e.schedule_id) THEN
        RAISE EXCEPTION 'event: not yours to organise' USING ERRCODE = '42501';
    END IF;
    IF v_behavior IS NOT NULL AND v_behavior <> 'disruptive' AND scheduling.fn_event_holds_time (e) THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: this is a commitment, so it has to hold its time';
    END IF;
    -- A routine it is already in is no join, or a save would be refused once that routine is archived.
    IF v_join IS NOT NULL AND v_join IS DISTINCT FROM e.routine_id THEN
        SELECT r.behavior INTO v_inherited FROM scheduling.routines r
         WHERE r.id = v_join AND r.schedule_id = e.schedule_id AND r.is_active;
        IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: that routine is no longer on this calendar';
        END IF;
    END IF;

    v_root := COALESCE(e.recurrence_parent_id, e.id);
    SELECT d.series_id INTO v_series
      FROM scheduling.connected_event_details d WHERE d.event_id = e.id;

    WITH series AS (
        SELECT x.* FROM scheduling.events x
         WHERE x.schedule_id = e.schedule_id
           AND (x.id = v_root OR x.recurrence_parent_id = v_root
                OR (v_series IS NOT NULL AND x.source_connection_id = e.source_connection_id
                    AND EXISTS (SELECT 1 FROM scheduling.connected_event_details d
                                 WHERE d.event_id = x.id AND d.series_id = v_series)))
    ), target AS (
        SELECT s.id,
               CASE WHEN p_changes ? 'routine_id' THEN v_join ELSE s.routine_id END AS routine_id,
               CASE WHEN scheduling.fn_event_holds_time (s) THEN s.availability_behavior
                    ELSE COALESCE(v_behavior, v_inherited, s.availability_behavior) END AS availability_behavior
          FROM series s
    ), moved AS (
        UPDATE scheduling.events x
           SET routine_id = t.routine_id, availability_behavior = t.availability_behavior
          FROM target t
         WHERE x.id = t.id
           AND (x.routine_id, x.availability_behavior) IS DISTINCT FROM (t.routine_id, t.availability_behavior)
        RETURNING x.id
    )
    SELECT COALESCE(pg_catalog.array_agg(moved.id), '{}') INTO v_ids FROM moved;
    RETURN v_ids;
END;
$$;
-- #endregion

-- #region 5b2. A team's or business's own calendar (Decision #725)
-- The schedule a team's or business's own entries go on, addressed by the handle its calendar's URL
-- names, and opened on its first entry as an individual's is (live-entries `openSchedule`):
-- unpublished, in the business's own zone, or the caller's for a team, which keeps none. Only a member
-- holding `manage_calendar` gets an answer (fn_owner_manages, the predicate the schedule's own write
-- policy asks). Anyone else is refused alike: a plain member, an outsider, a handle that names
-- nothing. So the door never says whether a handle exists. A definer for one reason: a client reads
-- no business row (Decision #150), so neither the handle nor the zone resolves under RLS. The entries
-- themselves are then written as the caller, under `Add scheduling events`.
CREATE OR REPLACE FUNCTION scheduling.open_entity_schedule(p_kind text, p_handle text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_handle text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_handle, '')));
    v_entity uuid;
    v_tz text;
    v_schedule uuid;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
    END IF;
    IF p_kind = 'team' THEN
        SELECT t.id INTO v_entity FROM org.teams t WHERE pg_catalog.lower(t.slug) = v_handle;
    ELSIF p_kind = 'business' THEN
        SELECT b.id, NULLIF(pg_catalog.btrim(b.timezone), '') INTO v_entity, v_tz
          FROM org.business_profiles b WHERE pg_catalog.lower(b.slug) = v_handle;
    ELSE
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'calendar: only a team or a business keeps one';
    END IF;
    IF v_entity IS NULL OR NOT scheduling.fn_owner_manages (p_kind::scheduling.owner_type, v_entity) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'calendar: not yours to manage';
    END IF;

    SELECT s.id INTO v_schedule FROM scheduling.schedules s
     WHERE s.owner_type = p_kind::scheduling.owner_type AND s.owner_id = v_entity;
    IF v_schedule IS NOT NULL THEN
        RETURN v_schedule;
    END IF;
    IF v_tz IS NULL THEN
        SELECT NULLIF(pg_catalog.btrim(u.timezone), '') INTO v_tz
          FROM org.users_public u WHERE u.user_id = auth.uid();
    END IF;
    -- No zone anywhere leaves the column's default, as an individual's first entry does.
    IF v_tz IS NULL THEN
        INSERT INTO scheduling.schedules (owner_type, owner_id)
        VALUES (p_kind::scheduling.owner_type, v_entity)
        ON CONFLICT ON CONSTRAINT uq_schedule_owner DO NOTHING
        RETURNING id INTO v_schedule;
    ELSE
        INSERT INTO scheduling.schedules (owner_type, owner_id, timezone)
        VALUES (p_kind::scheduling.owner_type, v_entity, v_tz)
        ON CONFLICT ON CONSTRAINT uq_schedule_owner DO NOTHING
        RETURNING id INTO v_schedule;
    END IF;
    -- Two first entries at once: the other one opened it.
    IF v_schedule IS NULL THEN
        SELECT s.id INTO v_schedule FROM scheduling.schedules s
         WHERE s.owner_type = p_kind::scheduling.owner_type AND s.owner_id = v_entity;
    END IF;
    RETURN v_schedule;
END;
$$;
-- #endregion

-- #region 5c. Invitations
-- The entry behind an invitation, locked, or the reason there is none to make. Only a host's own
-- entry takes one: an engagement's meeting and a paid sitting have rosters their own doors seat, an
-- entry from a connected calendar is its provider's, and a moment has no time to meet in. Nobody joins
-- or leaves while a round is open, because the round's mode and electorate are counted from the roster.
-- shortcut: a series takes no invitees, because a seat is one row and a series lists once; lift this
-- when a seat can span occurrences.
CREATE OR REPLACE FUNCTION scheduling.fn_invitable_event(p_event uuid)
RETURNS scheduling.events
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    e scheduling.events;
BEGIN
    SELECT * INTO e FROM scheduling.events x WHERE x.id = p_event FOR UPDATE;
    IF NOT FOUND OR e.schedule_id IS NULL OR NOT scheduling.fn_can_manage_schedule (e.schedule_id) THEN
        RAISE EXCEPTION 'event: not yours to invite people to' USING ERRCODE = '42501';
    END IF;
    IF e.project_id IS NOT NULL OR e.source_session_event_id IS NOT NULL
       OR e.source_connection_id IS NOT NULL
       OR e.recurrence_rule IS NOT NULL OR e.recurrence_parent_id IS NOT NULL
       OR e.ends_at <= e.starts_at
       OR e.kind IN (
           'session'::scheduling.event_kind, 'booking'::scheduling.event_kind,
           'availability'::scheduling.event_kind, 'busy'::scheduling.event_kind,
           'deadline'::scheduling.event_kind, 'holiday'::scheduling.event_kind
       )
       OR EXISTS (SELECT 1 FROM scheduling.discovery_calls c WHERE c.event_id = e.id) THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: this entry can''t take invitations';
    END IF;
    IF e.archived_at IS NOT NULL OR e.ends_at <= pg_catalog.now()
       OR e.status IS NOT DISTINCT FROM 'cancelled'::scheduling.event_status THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: this entry is over, so its guest list is too';
    END IF;
    IF EXISTS (
        SELECT 1 FROM scheduling.event_reschedules r
         WHERE r.event_id = e.id AND r.status IN ('collecting', 'awaiting_counterparty', 'voting')
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
            MESSAGE = 'event: a new time is being agreed, so the guest list can''t change until that closes';
    END IF;
    RETURN e;
END;
$$;

-- Seat people on the caller's own entry, and tell them. One transaction, so a seat cannot exist that
-- nobody was told about. Someone already seated keeps their answer and hears nothing, and someone whose
-- invitation was withdrawn is asked afresh. The host takes a seat too, with the first guest, because
-- a negotiation's mode and majority are counted from the roster.
--
-- An address is a seat with no account (a guest), told by email instead of a notice. It is only ever
-- an address: whether an account holds it is never looked up, so nothing here can tell a host who owns
-- one. A seat with no user_id needs an address, and this is where that holds.
--
-- 50 seats is the one brake on an invitation being a doorbell: it costs nothing to send and each one
-- reaches somebody's phone. An email reaches a stranger's inbox under Projective's name, so it has two
-- more: GUEST_INVITES_DAILY_MAX a day for whoever asks, and GUEST_ADDRESS_MAILS_DAILY_MAX for an address,
-- whoever asks. All three figures are pinned to their Zod twins by coordination.contract.test.ts. Answers
-- how many people were newly asked.
CREATE OR REPLACE FUNCTION scheduling.invite_to_event(
    p_event uuid,
    p_users uuid[] DEFAULT '{}',
    p_emails text[] DEFAULT '{}'
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    e scheduling.events;
    v_host uuid;
    v_user uuid;
    v_caller uuid := auth.uid ();
    v_seats integer;
    v_asked uuid[];
    v_emails text[];
    v_guests uuid[];
    v_total integer;
    v_hash text;
BEGIN
    e := scheduling.fn_invitable_event(p_event);
    v_host := COALESCE(e.created_by, auth.uid ());

    SELECT pg_catalog.array_agg(DISTINCT p.user_id) INTO v_asked
      FROM org.users_public p
     WHERE p.user_id = ANY (COALESCE(p_users, '{}')) AND p.user_id <> v_host;
    SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(pg_catalog.btrim(x))) INTO v_emails
      FROM pg_catalog.unnest(COALESCE(p_emails, '{}')) AS x;
    IF v_asked IS NULL AND v_emails IS NULL THEN
        RETURN 0;
    END IF;

    IF v_emails IS NOT NULL THEN
        IF org.fn_is_minor(v_caller) THEN
            RAISE EXCEPTION USING ERRCODE = '55000',
                MESSAGE = 'event: people under 18 can only invite people on Projective';
        END IF;
        IF EXISTS (
            SELECT 1 FROM pg_catalog.unnest(v_emails) AS x
             WHERE x IS NULL OR x !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
                OR pg_catalog.char_length(x) > 320
        ) THEN
            RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: that email address doesn''t look right';
        END IF;
        IF EXISTS (
            SELECT 1 FROM scheduling.guest_mail_opt_outs o
             WHERE o.email_hash IN (
                 SELECT scheduling.fn_guest_hash(x) FROM pg_catalog.unnest(v_emails) AS x
             )
        ) THEN
            RAISE EXCEPTION USING ERRCODE = '55000',
                MESSAGE = 'event: this person has asked not to receive invitations';
        END IF;
    END IF;

    SELECT pg_catalog.count(*) INTO v_seats FROM (
        SELECT COALESCE(a.user_id::text, a.email, a.id::text) FROM scheduling.event_attendees a
         WHERE a.event_id = e.id AND a.archived_at IS NULL
        UNION
        SELECT pg_catalog.unnest(COALESCE(v_asked, '{}') || v_host)::text
        UNION
        SELECT pg_catalog.unnest(COALESCE(v_emails, '{}'))
    ) s;
    IF v_seats > 50 THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: an entry takes at most 50 people';
    END IF;

    INSERT INTO scheduling.event_attendees AS a (event_id, user_id, role, response, responded_at)
    VALUES (
        e.id, v_host, 'host'::scheduling.attendee_role,
        'accepted'::scheduling.rsvp_response, pg_catalog.now()
    )
    ON CONFLICT (event_id, user_id) DO UPDATE
        SET archived_at = NULL, updated_at = pg_catalog.now()
      WHERE a.archived_at IS NOT NULL;

    WITH seated AS (
        INSERT INTO scheduling.event_attendees AS a (event_id, user_id)
        SELECT e.id, u FROM pg_catalog.unnest(v_asked) AS u
        ON CONFLICT (event_id, user_id) DO UPDATE
            SET archived_at = NULL, response = 'pending'::scheduling.rsvp_response,
                responded_at = NULL, updated_at = pg_catalog.now()
          WHERE a.archived_at IS NOT NULL
        RETURNING a.user_id
    )
    SELECT pg_catalog.array_agg(s.user_id) INTO v_asked FROM seated s;

    WITH seated AS (
        INSERT INTO scheduling.event_attendees AS a (event_id, email)
        SELECT e.id, x FROM pg_catalog.unnest(COALESCE(v_emails, '{}')) AS x
        ON CONFLICT (event_id, pg_catalog.lower(email)) WHERE email IS NOT NULL DO UPDATE
            SET archived_at = NULL, response = 'pending'::scheduling.rsvp_response,
                responded_at = NULL, updated_at = pg_catalog.now()
          WHERE a.archived_at IS NOT NULL
        RETURNING a.id
    )
    SELECT pg_catalog.array_agg(s.id) INTO v_guests FROM seated s;

    IF v_guests IS NOT NULL THEN
        INSERT INTO scheduling.guest_mail (attendee_id, kind)
        SELECT pg_catalog.unnest(v_guests), 'invite';
        IF NOT scheduling.fn_spend_guest_quota(v_caller::text, pg_catalog.cardinality(v_guests), 50) THEN
            RAISE EXCEPTION USING ERRCODE = '55000',
                MESSAGE = 'event: that''s today''s limit for email invitations, so try again tomorrow';
        END IF;
        -- In order, so two invitations naming the same addresses cannot deadlock on their rows.
        FOR v_hash IN
            SELECT scheduling.fn_guest_hash(a.email) AS h FROM scheduling.event_attendees a
             WHERE a.id = ANY (v_guests) ORDER BY h
        LOOP
            IF NOT scheduling.fn_spend_guest_quota(v_hash, 1, 10) THEN
                RAISE EXCEPTION USING ERRCODE = '55000',
                    MESSAGE = 'event: that''s today''s limit for email invitations, so try again tomorrow';
            END IF;
        END LOOP;
    END IF;

    v_total := COALESCE(pg_catalog.cardinality(v_asked), 0) + COALESCE(pg_catalog.cardinality(v_guests), 0);
    IF v_total = 0 THEN
        RETURN 0;
    END IF;

    -- A seat can mask the entry's title (comms.tg_event_seat_mask_entry, PRD-D19): the notice names the
    -- entry as its invitees will read it, never as it stood before they were seated.
    SELECT x.title INTO e.title FROM scheduling.events x WHERE x.id = e.id;

    FOREACH v_user IN ARRAY COALESCE(v_asked, '{}') LOOP
        PERFORM comms.fn_notify(
            v_user, 'schedule.event_invite',
            pg_catalog.format('You''re invited: %s', COALESCE(NULLIF(e.title, ''), 'an event')),
            'Accept, decline or propose another time from your calendar.',
            'scheduling.events', e.id,
            pg_catalog.jsonb_build_object('starts_at', e.starts_at, 'ends_at', e.ends_at),
            auth.uid ()
        );
    END LOOP;

    INSERT INTO scheduling.event_history (event_id, kind, actor_user_id, summary)
    VALUES (
        e.id, 'edited', auth.uid (),
        CASE v_total
            WHEN 1 THEN 'Invited someone'
            ELSE pg_catalog.format('Invited %s people', v_total)
        END
    );
    RETURN v_total;
END;
$$;

-- Tell the seats a move on a negotiation concerns: its `host`, its `guests`, or `everyone`, the actor
-- apart. A DEFINER, like fn_notify_call, because the writers of a round run as the service role, which
-- holds no USAGE on `comms`: called directly, this refused the round it was announcing. fn_notify never
-- raises, so a notice cannot cost a move. Service role only, or a client could ping a whole roster.
CREATE OR REPLACE FUNCTION scheduling.fn_notify_event_seats(
    p_event uuid,
    p_who text,
    p_lead text,
    p_body text,
    p_actor uuid
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    e scheduling.events;
BEGIN
    SELECT * INTO e FROM scheduling.events x WHERE x.id = p_event;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    PERFORM comms.fn_notify_many(
        ARRAY(
            SELECT a.user_id FROM scheduling.event_attendees a
             WHERE a.event_id = e.id AND a.archived_at IS NULL
               AND (p_who = 'everyone' OR (a.role = 'host'::scheduling.attendee_role) = (p_who = 'host'))
        ),
        'schedule.event_reschedule',
        pg_catalog.format('%s: %s', p_lead, COALESCE(NULLIF(e.title, ''), 'an event')),
        p_body,
        'scheduling.events', e.id,
        pg_catalog.jsonb_build_object('starts_at', e.starts_at, 'ends_at', e.ends_at),
        p_actor
    );
END;
$$;

-- Withdraw one invitation, or with no attendee named every guest's, which is how a host cancels an
-- entry people are on. The seat is archived and its person told. With the last guest gone the host's
-- seat goes too, so the entry is private again and moves like any other. Answers how many were withdrawn.
CREATE OR REPLACE FUNCTION scheduling.withdraw_invitation(p_event uuid, p_attendee uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    e scheduling.events;
    v_user uuid;
    v_seat uuid;
    v_count integer := 0;
BEGIN
    e := scheduling.fn_invitable_event(p_event);

    FOR v_user, v_seat IN
        UPDATE scheduling.event_attendees a
           SET archived_at = pg_catalog.now(), updated_at = pg_catalog.now()
         WHERE a.event_id = e.id
           AND a.role <> 'host'::scheduling.attendee_role
           AND a.archived_at IS NULL
           AND (p_attendee IS NULL OR a.id = p_attendee)
        RETURNING a.user_id, a.id
    LOOP
        v_count := v_count + 1;
        IF v_user IS NULL THEN
            PERFORM scheduling.fn_retire_guest_seat(v_seat, true);
            CONTINUE;
        END IF;
        PERFORM comms.fn_notify(
            v_user, 'schedule.event_invite_withdrawn',
            pg_catalog.format('Invitation withdrawn: %s', COALESCE(NULLIF(e.title, ''), 'an event')),
            'The host withdrew this invitation, so it has left your calendar.',
            'scheduling.events', e.id,
            pg_catalog.jsonb_build_object('starts_at', e.starts_at, 'ends_at', e.ends_at),
            auth.uid ()
        );
    END LOOP;
    IF v_count = 0 AND p_attendee IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: that person is no longer invited';
    END IF;

    UPDATE scheduling.event_attendees a
       SET archived_at = pg_catalog.now(), updated_at = pg_catalog.now()
     WHERE a.event_id = e.id
       AND a.role = 'host'::scheduling.attendee_role
       AND a.archived_at IS NULL
       AND NOT EXISTS (
           SELECT 1 FROM scheduling.event_attendees g
            WHERE g.event_id = e.id AND g.role <> 'host'::scheduling.attendee_role
              AND g.archived_at IS NULL
       );

    IF v_count > 0 THEN
        INSERT INTO scheduling.event_history (event_id, kind, actor_user_id, summary)
        VALUES (
            e.id, 'edited', auth.uid (),
            CASE v_count
                WHEN 1 THEN 'Withdrew an invitation'
                ELSE pg_catalog.format('Withdrew %s invitations', v_count)
            END
        );
    END IF;
    RETURN v_count;
END;
$$;
-- #endregion

-- #region 5d. Guests
-- A guest is a seat held by an address (Decision #391). They have no session, so all they do comes
-- through the link mailed to them and the doors below, each service role only: a host who could reach
-- these could answer for their own guests. The answer to any dead link is the same, because why a link
-- is dead is nobody's business but the host's.

-- SHA-256 as hex, for a token, a code and an address. pg_catalog's own, so nothing here needs pgcrypto.
CREATE OR REPLACE FUNCTION scheduling.fn_guest_hash(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_text, 'UTF8')), 'hex');
$$;

-- Text a host wrote, about to leave the platform under Projective's name to somebody who never asked
-- for it. comms.mask_pii takes contact details and payment links; this adds every other link, because
-- a mail client makes a link of anything that looks like one, and an event title is not a place for it.
-- One line of at most 200 characters, because a client writing the column directly meets no Zod bound
-- and could otherwise put a message of its own in the middle of ours.
CREATE OR REPLACE FUNCTION scheduling.fn_guest_safe_text(p_text text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
            m.masked,
            '(https?://|www\.)[^[:space:]]+|[[:alnum:]-]+(\.[[:alnum:]-]+)*\.[[:alpha:]]{2,}(/[^[:space:]]*)?',
            '[link hidden]',
            'gi'
        ),
        '[[:space:]]+', ' ', 'g'
    )), 200)
      FROM comms.mask_pii(p_text) m;
$$;

-- Spend from today's allowance, and say whether it was there to spend. The upsert takes the row's lock,
-- so parallel invitations queue here instead of each counting what the others have not committed yet,
-- and a refused invitation raises, which takes its spending back with it.
CREATE OR REPLACE FUNCTION scheduling.fn_spend_guest_quota(p_subject text, p_count integer, p_max integer)
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    INSERT INTO scheduling.guest_mail_quota AS q (subject, day, spent)
    VALUES (p_subject, (pg_catalog.now() AT TIME ZONE 'UTC')::date, p_count)
    ON CONFLICT (subject, day) DO UPDATE SET spent = q.spent + EXCLUDED.spent
    RETURNING q.spent <= p_max;
$$;

-- The live link behind a token, or NULL. A link dies with its seat and its entry.
CREATE OR REPLACE FUNCTION scheduling.fn_guest_link(p_token text)
RETURNS scheduling.guest_links
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT l.*
      FROM scheduling.guest_links l
      JOIN scheduling.event_attendees a ON a.id = l.attendee_id
      JOIN scheduling.events e ON e.id = a.event_id
     WHERE l.token_hash = scheduling.fn_guest_hash(p_token)
       AND l.revoked_at IS NULL
       AND a.archived_at IS NULL AND a.user_id IS NULL AND a.email IS NOT NULL
       AND e.archived_at IS NULL
       AND e.status IS DISTINCT FROM 'cancelled'::scheduling.event_status
       AND e.ends_at > pg_catalog.now();
$$;

-- Where a guest stands with an entry's room, in scheduling.room_join's words for an invitee, or NULL
-- for an entry with no room. A link only reaches this while the entry is live, so `ended` and
-- `cancelled` never arise, and the code is asked for on top of `open`.
CREATE OR REPLACE FUNCTION scheduling.fn_guest_room_state(a scheduling.event_attendees, e scheduling.events)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN NOT EXISTS (
            SELECT 1 FROM scheduling.rooms r WHERE r.event_id = e.id AND r.status NOT IN ('closing', 'closed')
        ) THEN NULL
        WHEN a.response = 'pending'::scheduling.rsvp_response THEN 'needs_rsvp'
        WHEN a.response = 'rejected'::scheduling.rsvp_response THEN 'not_party'
        WHEN pg_catalog.now() < e.starts_at - pg_catalog.make_interval(
            mins => projects.fn_session_param('session_join_lead_minutes', 10)) THEN 'upcoming'
        WHEN e.meeting_url IS NULL THEN 'no_room'
        ELSE 'open'
    END;
$$;

-- A guest's seat coming to an end: its links stop working and whatever had not left is dropped. Told
-- only if something did reach them, or a withdrawal would be the first they had heard of it. A message
-- being sent right now counts as having reached them, and stays, because it is about to.
CREATE OR REPLACE FUNCTION scheduling.fn_retire_guest_seat(p_seat uuid, p_tell boolean)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE scheduling.guest_links l SET revoked_at = pg_catalog.now()
     WHERE l.attendee_id = p_seat AND l.revoked_at IS NULL;
    DELETE FROM scheduling.guest_mail m
     WHERE m.attendee_id = p_seat AND m.sent_at IS NULL
       AND (m.claimed_at IS NULL OR m.claimed_at < pg_catalog.now() - interval '5 minutes');
    IF p_tell AND EXISTS (SELECT 1 FROM scheduling.guest_mail m WHERE m.attendee_id = p_seat) THEN
        INSERT INTO scheduling.guest_mail (attendee_id, kind) VALUES (p_seat, 'withdrawn');
    END IF;
END;
$$;

-- A guest has no ballot, so a new time reaches them as news. Their answer was to the old time, so it
-- goes back to unanswered and the email asks again. On the table, because a time moves from several
-- places and a round can close from a page read.
CREATE OR REPLACE FUNCTION scheduling.trg_guest_moved()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    WITH seats AS (
        UPDATE scheduling.event_attendees a
           SET response = 'pending'::scheduling.rsvp_response, responded_at = NULL,
               updated_at = pg_catalog.now()
         WHERE a.event_id = NEW.id AND a.email IS NOT NULL AND a.archived_at IS NULL
        RETURNING a.id
    )
    INSERT INTO scheduling.guest_mail (attendee_id, kind)
    SELECT s.id, 'moved' FROM seats s
     WHERE NOT EXISTS (
         SELECT 1 FROM scheduling.guest_mail m
          WHERE m.attendee_id = s.id AND m.sent_at IS NULL AND m.failed_at IS NULL
            AND m.claimed_at IS NULL
     );
    RETURN NULL;
END;
$$;

-- The email addresses on the caller's own entries, and whether each could not be reached. The roster
-- is read by every party, so the address comes to a host through here and to nobody else.
CREATE OR REPLACE FUNCTION scheduling.get_guest_addresses(p_events uuid[])
RETURNS TABLE (attendee_id uuid, email text, undelivered boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT a.id, a.email, COALESCE((
        SELECT m.failed_at IS NOT NULL FROM scheduling.guest_mail m
         WHERE m.attendee_id = a.id ORDER BY m.created_at DESC LIMIT 1
    ), false)
      FROM scheduling.event_attendees a
      JOIN scheduling.events e ON e.id = a.event_id
     WHERE a.event_id = ANY (p_events) AND a.email IS NOT NULL AND a.archived_at IS NULL
       AND e.schedule_id IS NOT NULL AND scheduling.fn_can_manage_schedule (e.schedule_id);
$$;

-- Take what is due to go out, minting a fresh link for each message and handing back its raw value,
-- which is stored nowhere. A withdrawal's link is dead on arrival and exists to stop further email.
-- Nothing goes to an address that opted out. A claim a crashed run left behind, or a send that failed,
-- is taken again after five minutes. A new time over its address's limit waits a day, and because
-- it is still queued, further moves add nothing and it says the latest time when it goes.
-- Nor does anything go to an address the suppression list refuses (a hard bounce, #391 (o)): that
-- message stops for good, so its host is told.
CREATE OR REPLACE FUNCTION scheduling.claim_guest_mail(p_limit integer DEFAULT 50)
RETURNS TABLE (
    mail_id uuid, kind text, email text, token text, title text, starts_at timestamptz,
    ends_at timestamptz, all_day boolean, timezone text, host_name text
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    m scheduling.guest_mail;
    a scheduling.event_attendees;
    e scheduling.events;
    v_token text;
BEGIN
    DELETE FROM scheduling.guest_mail x
     USING scheduling.event_attendees s
     WHERE s.id = x.attendee_id AND x.sent_at IS NULL
       AND EXISTS (
           SELECT 1 FROM scheduling.guest_mail_opt_outs o
            WHERE o.email_hash = scheduling.fn_guest_hash(s.email)
       );

    FOR m IN
        UPDATE scheduling.guest_mail u
           SET claimed_at = pg_catalog.now(), attempts = u.attempts + 1
         WHERE u.id IN (
             SELECT x.id FROM scheduling.guest_mail x
              WHERE x.sent_at IS NULL AND x.failed_at IS NULL AND x.due_at <= pg_catalog.now()
                AND (x.claimed_at IS NULL OR x.claimed_at < pg_catalog.now() - interval '5 minutes')
              ORDER BY x.created_at
              LIMIT GREATEST(p_limit, 1)
                FOR UPDATE SKIP LOCKED
         )
        RETURNING u.*
    LOOP
        SELECT * INTO a FROM scheduling.event_attendees s WHERE s.id = m.attendee_id;
        SELECT * INTO e FROM scheduling.events x WHERE x.id = a.event_id;
        IF a.email IS NULL OR e.ends_at <= pg_catalog.now()
           OR (a.archived_at IS NOT NULL AND m.kind <> 'withdrawn') THEN
            DELETE FROM scheduling.guest_mail x WHERE x.id = m.id;
            CONTINUE;
        END IF;
        IF comms.fn_is_suppressed('email', a.email, 'schedule') THEN
            UPDATE scheduling.guest_mail x SET failed_at = pg_catalog.now() WHERE x.id = m.id;
            CONTINUE;
        END IF;
        IF m.kind = 'moved' AND NOT scheduling.fn_spend_guest_quota(scheduling.fn_guest_hash(a.email), 1, 10) THEN
            UPDATE scheduling.guest_mail x
               SET due_at = pg_catalog.now() + interval '1 day', claimed_at = NULL, attempts = 0
             WHERE x.id = m.id;
            CONTINUE;
        END IF;

        v_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
        INSERT INTO scheduling.guest_links (attendee_id, token_hash, revoked_at)
        VALUES (
            a.id, scheduling.fn_guest_hash(v_token),
            CASE WHEN m.kind = 'withdrawn' THEN pg_catalog.now() END
        );

        mail_id := m.id;
        kind := m.kind;
        email := a.email;
        token := v_token;
        title := scheduling.fn_guest_safe_text(COALESCE(NULLIF(e.title, ''), 'An event'));
        starts_at := e.starts_at;
        ends_at := e.ends_at;
        all_day := e.all_day;
        SELECT s.timezone INTO timezone FROM scheduling.schedules s WHERE s.id = e.schedule_id;
        SELECT scheduling.fn_guest_safe_text(COALESCE(
            NULLIF(pg_catalog.btrim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''),
            u.username
        )) INTO host_name
          FROM org.users_public u WHERE u.user_id = e.created_by;
        RETURN NEXT;
    END LOOP;
END;
$$;

-- Record how a claimed message went, with the provider's message id for its bounce to find. Five
-- refusals in a row and it stops, so the host can be told.
CREATE OR REPLACE FUNCTION scheduling.finish_guest_mail(p_mail uuid, p_sent boolean, p_provider_ref text)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE scheduling.guest_mail m
       SET sent_at = CASE WHEN p_sent THEN pg_catalog.now() END,
           failed_at = CASE WHEN NOT p_sent AND m.attempts >= 5 THEN pg_catalog.now() END,
           provider_ref = CASE WHEN p_sent THEN NULLIF(pg_catalog.btrim(p_provider_ref), '') END
     WHERE m.id = p_mail;
$$;

-- What a link shows. The title, time and host are all a link alone gets. The place waits until they
-- have said they are coming, like a room, and a dead link learns nothing at all.
CREATE OR REPLACE FUNCTION scheduling.guest_invitation(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    l scheduling.guest_links;
    a scheduling.event_attendees;
    e scheduling.events;
    v_state text;
    v_host text;
    v_zone text;
BEGIN
    l := scheduling.fn_guest_link(p_token);
    IF l.id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('state', 'dead');
    END IF;
    SELECT * INTO a FROM scheduling.event_attendees x WHERE x.id = l.attendee_id;
    SELECT * INTO e FROM scheduling.events x WHERE x.id = a.event_id;
    v_state := scheduling.fn_guest_room_state(a, e);
    SELECT s.timezone INTO v_zone FROM scheduling.schedules s WHERE s.id = e.schedule_id;
    SELECT scheduling.fn_guest_safe_text(COALESCE(
        NULLIF(pg_catalog.btrim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''),
        u.username
    )) INTO v_host
      FROM org.users_public u WHERE u.user_id = e.created_by;

    RETURN pg_catalog.jsonb_build_object(
        'state', 'live',
        'title', scheduling.fn_guest_safe_text(COALESCE(NULLIF(e.title, ''), 'An event')),
        'host', v_host,
        'starts_at', e.starts_at,
        'ends_at', e.ends_at,
        'all_day', e.all_day,
        'timezone', v_zone,
        'response', a.response,
        'location', CASE WHEN a.response IN (
            'accepted'::scheduling.rsvp_response, 'tentative'::scheduling.rsvp_response
        ) THEN e.location END,
        'room_state', v_state,
        'opens_at', e.starts_at - pg_catalog.make_interval(
            mins => projects.fn_session_param('session_join_lead_minutes', 10)),
        'code_sent', l.code_hash IS NOT NULL AND l.code_expires_at > pg_catalog.now(),
        'address_hint', pg_catalog.left(a.email, 1) || '•••' || pg_catalog.substring(a.email, '@.*$')
    );
END;
$$;

-- A guest's answer. Restating the one already given writes no log line, and the line never names the
-- address, because every party reads the log. Answers whether the link was live.
CREATE OR REPLACE FUNCTION scheduling.guest_answer(p_token text, p_response scheduling.rsvp_response)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    l scheduling.guest_links;
    v_event uuid;
BEGIN
    IF p_response = 'pending'::scheduling.rsvp_response THEN
        RAISE EXCEPTION 'guest: pending is not an answer' USING ERRCODE = '22023';
    END IF;
    l := scheduling.fn_guest_link(p_token);
    IF l.id IS NULL THEN
        RETURN false;
    END IF;
    UPDATE scheduling.event_attendees a
       SET response = p_response, responded_at = pg_catalog.now(), updated_at = pg_catalog.now()
     WHERE a.id = l.attendee_id AND a.response IS DISTINCT FROM p_response
    RETURNING a.event_id INTO v_event;
    IF v_event IS NOT NULL THEN
        INSERT INTO scheduling.event_history (event_id, kind, summary, target_id)
        VALUES (
            v_event, 'rsvp',
            CASE p_response
                WHEN 'accepted'::scheduling.rsvp_response THEN 'A guest marked Going'
                WHEN 'tentative'::scheduling.rsvp_response THEN 'A guest marked Maybe'
                ELSE 'A guest marked Not going'
            END,
            l.attendee_id::text
        );
    END IF;
    RETURN true;
END;
$$;

-- Mint the code that proves a guest reads the invited inbox, to be mailed by the caller and stored
-- only as a hash. It lasts until the room closes, so somebody who drops out can come back with it.
-- `wait` and `limit` are the brakes on using a link to fill a guest's inbox; `undeliverable` is an
-- address the suppression list refuses (#391 (o)).
CREATE OR REPLACE FUNCTION scheduling.guest_request_code(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    l scheduling.guest_links;
    a scheduling.event_attendees;
    e scheduling.events;
    v_code text;
BEGIN
    l := scheduling.fn_guest_link(p_token);
    IF l.id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('state', 'dead');
    END IF;
    SELECT * INTO l FROM scheduling.guest_links x WHERE x.id = l.id FOR UPDATE;
    SELECT * INTO a FROM scheduling.event_attendees x WHERE x.id = l.attendee_id;
    SELECT * INTO e FROM scheduling.events x WHERE x.id = a.event_id;
    IF comms.fn_is_suppressed('email', a.email, 'schedule') THEN
        RETURN pg_catalog.jsonb_build_object('state', 'undeliverable');
    END IF;
    IF scheduling.fn_guest_room_state(a, e) IS DISTINCT FROM 'open' THEN
        RETURN pg_catalog.jsonb_build_object('state', 'closed');
    END IF;
    IF l.code_sent_at > pg_catalog.now() - interval '60 seconds' THEN
        RETURN pg_catalog.jsonb_build_object('state', 'wait');
    END IF;
    IF l.code_sends >= 10 THEN
        RETURN pg_catalog.jsonb_build_object('state', 'limit');
    END IF;

    v_code := pg_catalog.lpad(
        (('x' || pg_catalog.encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text,
        6, '0'
    );
    UPDATE scheduling.guest_links x
       SET code_hash = scheduling.fn_guest_hash(x.id::text || ':' || v_code),
           code_expires_at = e.ends_at,
           code_sent_at = pg_catalog.now(),
           code_sends = x.code_sends + 1,
           code_misses = 0
     WHERE x.id = l.id;
    RETURN pg_catalog.jsonb_build_object(
        'state', 'sent', 'code', v_code, 'email', a.email,
        'title', scheduling.fn_guest_safe_text(COALESCE(NULLIF(e.title, ''), 'An event'))
    );
END;
$$;

-- Into a room, as a guest: scheduling.room_join's event branch, with the code standing in for a
-- session. Every press with a good code is recorded against the seat, the link and the device key,
-- which is the trail an investigation reads. `p_device` is a keyed hash, so no address is kept.
CREATE OR REPLACE FUNCTION scheduling.guest_room_join(p_token text, p_code text, p_device text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    l scheduling.guest_links;
    a scheduling.event_attendees;
    e scheduling.events;
    r scheduling.rooms;
    v_now timestamptz := pg_catalog.now();
    v_state text;
    v_personal text;
    v_register jsonb;
BEGIN
    l := scheduling.fn_guest_link(p_token);
    IF l.id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('state', 'dead');
    END IF;
    SELECT * INTO l FROM scheduling.guest_links x WHERE x.id = l.id FOR UPDATE;
    IF l.code_hash IS NULL OR l.code_expires_at <= v_now THEN
        RETURN pg_catalog.jsonb_build_object('state', 'no_code');
    END IF;
    IF l.code_misses >= 5 THEN
        RETURN pg_catalog.jsonb_build_object('state', 'locked');
    END IF;
    IF scheduling.fn_guest_hash(l.id::text || ':' || COALESCE(p_code, '')) <> l.code_hash THEN
        UPDATE scheduling.guest_links x SET code_misses = x.code_misses + 1 WHERE x.id = l.id;
        RETURN pg_catalog.jsonb_build_object('state', 'wrong_code');
    END IF;

    SELECT * INTO a FROM scheduling.event_attendees x WHERE x.id = l.attendee_id;
    SELECT * INTO e FROM scheduling.events x WHERE x.id = a.event_id;
    v_state := scheduling.fn_guest_room_state(a, e);
    IF v_state IS DISTINCT FROM 'open' THEN
        RETURN pg_catalog.jsonb_build_object('state', COALESCE(v_state, 'no_room'));
    END IF;

    SELECT * INTO r FROM scheduling.rooms x
     WHERE x.event_id = e.id AND x.status NOT IN ('closing', 'closed');
    SELECT g.join_url INTO v_personal
      FROM scheduling.room_registrants g WHERE g.room_id = r.id AND g.attendee_id = a.id;
    IF v_personal IS NULL AND r.registration THEN
        v_register := pg_catalog.jsonb_build_object(
            'room_id', r.id, 'attendee_id', a.id, 'email', a.email, 'first_name', 'Guest', 'approve', false
        );
    END IF;

    INSERT INTO scheduling.presence_events (
        room_id, idempotency_key, action, occurred_at, source, matched_by, attendee_id, participant_key
    ) VALUES (
        r.id, pg_catalog.format('click:%s:%s:%s', l.id, p_device, pg_catalog.date_trunc('minute', v_now)),
        'join_click', v_now, 'platform', 'guest_link', a.id, p_device
    )
    ON CONFLICT (room_id, idempotency_key) DO NOTHING;

    RETURN pg_catalog.jsonb_build_object(
        'state', 'open',
        'url', COALESCE(v_personal, e.meeting_url),
        'provider', r.provider,
        'register', v_register,
        'connection_id', CASE WHEN v_register IS NOT NULL THEN r.connection_id END,
        'provider_meeting_id', CASE WHEN v_register IS NOT NULL THEN r.provider_meeting_id END
    );
END;
$$;

-- A guest asking for no more invitations, from anybody. It takes any link ever mailed, dead or not,
-- because otherwise inviting and withdrawing again and again would leave somebody with no way to stop
-- it. What had not gone out is dropped, and from here scheduling.invite_to_event refuses the address.
-- It answers nothing, so a page says the same whatever the token was.
CREATE OR REPLACE FUNCTION scheduling.guest_opt_out(p_token text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_email text;
BEGIN
    SELECT a.email INTO v_email
      FROM scheduling.guest_links l
      JOIN scheduling.event_attendees a ON a.id = l.attendee_id
     WHERE l.token_hash = scheduling.fn_guest_hash(p_token);
    IF v_email IS NULL THEN
        RETURN;
    END IF;
    INSERT INTO scheduling.guest_mail_opt_outs (email_hash)
    VALUES (scheduling.fn_guest_hash(v_email))
    ON CONFLICT (email_hash) DO NOTHING;
    DELETE FROM scheduling.guest_mail m
     USING scheduling.event_attendees a
     WHERE a.id = m.attendee_id AND a.email = v_email AND m.sent_at IS NULL;
END;
$$;

-- Does the signed-in reader hold the address this link went to, verified? org.user_emails.verified_at
-- is what makes this safe: anybody can file an unverified address.
CREATE OR REPLACE FUNCTION scheduling.guest_seat_is_mine(p_token text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM scheduling.event_attendees a
          JOIN org.user_emails u ON pg_catalog.lower(u.email) = a.email
         WHERE a.id = (scheduling.fn_guest_link(p_token)).attendee_id
           AND u.user_id = auth.uid () AND u.verified_at IS NOT NULL
    );
$$;

-- A person taking their seat onto their account, by their own act. Never automatic, because it shows
-- their name to the host and the other guests, and org.user_emails keeps who owns an address private.
-- Somebody already seated keeps their seat with this answer, which restores it if it was withdrawn.
-- Nobody joins while a round is open, as at scheduling.fn_invitable_event, because this adds a voter.
-- Answers the entry, for the calendar to open on.
CREATE OR REPLACE FUNCTION scheduling.claim_guest_seat(p_token text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    l scheduling.guest_links;
    a scheduling.event_attendees;
    v_host uuid;
    v_own uuid;
BEGIN
    IF v_uid IS NULL OR NOT scheduling.guest_seat_is_mine(p_token) THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
            MESSAGE = 'event: sign in with a verified account that holds this address';
    END IF;
    l := scheduling.fn_guest_link(p_token);
    SELECT * INTO a FROM scheduling.event_attendees x WHERE x.id = l.attendee_id FOR UPDATE;
    -- Looked at again under the lock, because a second press waits above for the first to finish.
    IF a.user_id IS NOT NULL OR a.archived_at IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: this invitation is no longer active';
    END IF;
    SELECT e.created_by INTO v_host FROM scheduling.events e WHERE e.id = a.event_id;
    IF v_host = v_uid THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'event: this is your own event';
    END IF;
    IF EXISTS (
        SELECT 1 FROM scheduling.event_reschedules r
         WHERE r.event_id = a.event_id AND r.status IN ('collecting', 'awaiting_counterparty', 'voting')
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '55000',
            MESSAGE = 'event: a new time is being agreed, so this can''t be added until that closes';
    END IF;

    SELECT x.id INTO v_own FROM scheduling.event_attendees x
     WHERE x.event_id = a.event_id AND x.user_id = v_uid;
    IF v_own IS NULL THEN
        UPDATE scheduling.event_attendees x
           SET user_id = v_uid, email = NULL, updated_at = pg_catalog.now()
         WHERE x.id = a.id;
    ELSE
        UPDATE scheduling.event_attendees x
           SET archived_at = NULL, response = a.response, responded_at = a.responded_at,
               updated_at = pg_catalog.now()
         WHERE x.id = v_own AND x.archived_at IS NOT NULL;
        UPDATE scheduling.event_attendees x
           SET archived_at = pg_catalog.now(), email = NULL, updated_at = pg_catalog.now()
         WHERE x.id = a.id;
    END IF;
    PERFORM scheduling.fn_retire_guest_seat(a.id, false);
    -- Their own provider link comes with them, or the provider's id for them would clash on the next join.
    UPDATE scheduling.room_registrants g SET user_id = v_uid, attendee_id = NULL
     WHERE g.attendee_id = a.id
       AND NOT EXISTS (
           SELECT 1 FROM scheduling.room_registrants o WHERE o.room_id = g.room_id AND o.user_id = v_uid
       );

    INSERT INTO scheduling.event_history (event_id, kind, actor_user_id, summary)
    VALUES (a.event_id, 'edited', v_uid, 'A guest joined with their Projective account');
    RETURN a.event_id;
END;
$$;

-- An address is somebody who never joined, so it is kept no longer than the event needs it. The seat
-- stays, as a nameless guest, because who answered what is the host's record.
CREATE OR REPLACE FUNCTION scheduling.fn_forget_guest_addresses()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_count integer;
BEGIN
    UPDATE scheduling.event_attendees a
       SET email = NULL, updated_at = pg_catalog.now()
      FROM scheduling.events e
     WHERE e.id = a.event_id AND a.email IS NOT NULL
       AND (e.ends_at < pg_catalog.now() - interval '30 days'
            OR a.archived_at < pg_catalog.now() - interval '30 days');
    GET DIAGNOSTICS v_count = ROW_COUNT;
    DELETE FROM scheduling.guest_mail_quota q
     WHERE q.day < (pg_catalog.now() AT TIME ZONE 'UTC')::date - 2;
    RETURN v_count;
END;
$$;
-- #endregion

-- A schedule's time zone must be one Postgres knows. save_owner_availability checked it, but a direct
-- update did not, and an unknown zone made every booking against the schedule raise instead of refusing
-- with a reason (while the slot grid silently fell back to UTC and kept offering slots).
CREATE OR REPLACE FUNCTION scheduling.fn_check_schedule_timezone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = NEW.timezone) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'timezone: not a recognised time zone';
    END IF;
    RETURN NEW;
END;
$$;

-- #endregion

-- #region 6. Audit trail
-- Every request and every transition appends a line, so `scheduling.call_audit` reconstructs the
-- whole negotiation including reschedules (which have no status of their own).
CREATE OR REPLACE FUNCTION scheduling.fn_log_call_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = scheduling, public
AS $$
DECLARE
    v_action scheduling.call_action;
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO scheduling.call_audit (
            call_id, action, actor_user_id, from_status, to_status, slot_start, slot_end
        ) VALUES (
            NEW.id, 'requested'::scheduling.call_action, auth.uid (), NULL, NEW.status,
            NEW.proposed_start, NEW.proposed_end
        );
        RETURN NEW;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
        v_action := CASE
            WHEN NEW.status = 'confirmed'::scheduling.call_status THEN 'confirmed'::scheduling.call_action
            WHEN NEW.status = 'declined'::scheduling.call_status  THEN 'declined'::scheduling.call_action
            WHEN NEW.status = 'cancelled'::scheduling.call_status THEN 'cancelled'::scheduling.call_action
            WHEN NEW.status = 'completed'::scheduling.call_status THEN 'completed'::scheduling.call_action
            WHEN NEW.status = 'no_show'::scheduling.call_status   THEN 'marked_no_show'::scheduling.call_action
            WHEN NEW.status = 'expired'::scheduling.call_status   THEN 'expired'::scheduling.call_action
            ELSE 'rescheduled'::scheduling.call_action
        END;

        INSERT INTO scheduling.call_audit (
            call_id, action, actor_user_id, from_status, to_status, slot_start, slot_end, detail
        ) VALUES (
            NEW.id, v_action, auth.uid (), OLD.status, NEW.status,
            COALESCE(NEW.confirmed_start, NEW.proposed_start),
            COALESCE(NEW.confirmed_end, NEW.proposed_end),
            NEW.cancellation_reason
        );
    ELSIF NEW.proposed_start IS DISTINCT FROM OLD.proposed_start THEN
        -- A new time on a call still `proposed` is a move with no change of status.
        INSERT INTO scheduling.call_audit (
            call_id, action, actor_user_id, from_status, to_status, slot_start, slot_end
        ) VALUES (
            NEW.id, 'rescheduled'::scheduling.call_action, auth.uid (), OLD.status, NEW.status,
            NEW.proposed_start, NEW.proposed_end
        );
    ELSIF NEW.meeting_url IS DISTINCT FROM OLD.meeting_url AND NEW.meeting_url IS NOT NULL THEN
        INSERT INTO scheduling.call_audit (
            call_id, action, actor_user_id, from_status, to_status, detail
        ) VALUES (
            NEW.id, 'link_generated'::scheduling.call_action, auth.uid (), OLD.status, NEW.status,
            NEW.provider_slug
        );
    END IF;

    RETURN NEW;
END;
$$;
-- #endregion

-- #region 7. Expiring unanswered requests (audit S-11; Decision #343, ruling C3)
-- A `proposed` call holds its slot: free/busy, the booking gate and both agendas count it until it is
-- answered. Nothing used to answer for the host who never did, so a request held the time for good,
-- and one account could hold every slot of a calendar out to its booking horizon. This sweep moves a
-- request to `expired` once it has waited `discovery_call_proposal_ttl_hours` since `proposed_at`, or
-- once its proposed start has come, whichever is first, and tells both people.
--
-- The transition trigger checks nothing for a writer without `auth.uid()`, and the job has none, so
-- the WHERE clause is the only guard: still `proposed`, and past one of the two times. The candidate
-- rows are taken FOR UPDATE SKIP LOCKED, so two overlapping runs never take one call and a call being
-- answered right now waits for the next run; a row that changed before its lock is re-read and dropped
-- if it no longer qualifies. A run takes at most `p_limit` calls and returns how many expired. A
-- second run finds nothing left to expire and tells nobody again.
--
-- Registered by name as the `scheduling-expire-discovery-calls` job (00005060), every 15 minutes.
CREATE OR REPLACE FUNCTION scheduling.fn_expire_discovery_calls(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ttl integer;
    v_now timestamptz := pg_catalog.now();
    r record;
    v_count integer := 0;
BEGIN
    v_ttl := COALESCE((
        SELECT (pp.value #>> '{}')::integer
          FROM security.platform_params pp
         WHERE pp.key = 'discovery_call_proposal_ttl_hours'
    ), 72);

    FOR r IN
        SELECT c.id, c.host_user_id, c.requester_user_id, c.proposed_start, c.proposed_end
          FROM scheduling.discovery_calls c
         WHERE c.status = 'proposed'::scheduling.call_status
           AND (c.proposed_at + pg_catalog.make_interval(hours => v_ttl) <= v_now
                OR c.proposed_start <= v_now)
         ORDER BY c.proposed_start, c.id
         LIMIT GREATEST(COALESCE(p_limit, 500), 1)
           FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE scheduling.discovery_calls
           SET status = 'expired'::scheduling.call_status
         WHERE id = r.id
           AND status = 'proposed'::scheduling.call_status;
        CONTINUE WHEN NOT FOUND;

        PERFORM comms.fn_notify(
            r.requester_user_id, 'call.expired', 'Your call request expired',
            'It wasn''t confirmed in time. You can request another time.',
            'scheduling.discovery_calls', r.id,
            pg_catalog.jsonb_build_object('starts_at', r.proposed_start, 'ends_at', r.proposed_end, 'party', 'requester')
        );
        PERFORM comms.fn_notify(
            r.host_user_id, 'call.expired', 'A call request expired',
            'It wasn''t answered in time, so that time is open on your calendar again.',
            'scheduling.discovery_calls', r.id,
            pg_catalog.jsonb_build_object('starts_at', r.proposed_start, 'ends_at', r.proposed_end, 'party', 'host')
        );
        PERFORM comms.fn_cancel_queued(NULL, 'scheduling.discovery_calls', r.id);
        v_count := v_count + 1;
    END LOOP;

    -- A courtesy call past its end is over (Decision #343, ruling C3). A paid call never completes
    -- here: it completes through its sitting.
    FOR r IN
        SELECT c.id
          FROM scheduling.discovery_calls c
         WHERE c.status = 'confirmed'::scheduling.call_status
           AND c.call_type = 'courtesy'::scheduling.call_type
           AND c.confirmed_end <= v_now
         ORDER BY c.confirmed_end, c.id
         LIMIT GREATEST(COALESCE(p_limit, 500), 1)
           FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE scheduling.discovery_calls
           SET status = 'completed'::scheduling.call_status
         WHERE id = r.id
           AND status = 'confirmed'::scheduling.call_status;
        CONTINUE WHEN NOT FOUND;
        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

COMMENT ON FUNCTION scheduling.fn_expire_discovery_calls(integer) IS
'The discovery-call sweep (audit S-11, ruling C3): completes each courtesy call past its end, and moves each proposed call past discovery_call_proposal_ttl_hours or its proposed start to expired, and tells both parties (call.expired). SKIP LOCKED batches of at most p_limit; idempotent. Service role / pg_cron only.';
-- #endregion

-- #region 7b. The discovery-call doors (audit S-10; Decision #343, ruling C3)
-- There is no client write on this table (00002015), so each door below is the only way to make its
-- move. A door locks the call and names who may act and from which state; the change of state stays
-- with fn_enforce_call_transition, the legality authority, which stamps everything derived. A refusal
-- is the 'Discovery call refused: <code>' shape BookingBackendService turns into a sentence.

-- The call a door acts on, locked. A stranger and a missing call are refused alike, so an id cannot
-- be probed.
CREATE OR REPLACE FUNCTION scheduling.fn_lock_call(p_call uuid)
RETURNS scheduling.discovery_calls
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    c scheduling.discovery_calls;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Discovery call refused: not_signed_in' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO c FROM scheduling.discovery_calls WHERE id = p_call FOR UPDATE;
    IF NOT FOUND OR v_uid NOT IN (c.host_user_id, c.requester_user_id) THEN
        RAISE EXCEPTION 'Discovery call refused: call_not_found' USING ERRCODE = 'check_violation';
    END IF;
    RETURN c;
END;
$$;

-- Tell one party, with the slot the notice is about. The caller is recorded as the actor rather than
-- named in the text.
CREATE OR REPLACE FUNCTION scheduling.fn_notify_call(
    p_call scheduling.discovery_calls,
    p_to uuid,
    p_type text,
    p_title text,
    p_body text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM comms.fn_notify(
        p_to, p_type, p_title, p_body, 'scheduling.discovery_calls', p_call.id,
        pg_catalog.jsonb_build_object(
            'starts_at', COALESCE(p_call.confirmed_start, p_call.proposed_start),
            'ends_at', COALESCE(p_call.confirmed_end, p_call.proposed_end),
            'party', CASE WHEN p_to = p_call.host_user_id THEN 'host' ELSE 'requester' END
        ),
        auth.uid()
    );
END;
$$;

-- The counterparty of the last proposal accepts it (Decision #383, SCH-WP3): the host a request or
-- the requester's new time, the requester the host's new time.
CREATE OR REPLACE FUNCTION scheduling.confirm_discovery_call(p_call uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    c scheduling.discovery_calls;
    v_accepter uuid;
    v_other uuid;
BEGIN
    c := scheduling.fn_lock_call(p_call);
    IF c.status <> 'proposed'::scheduling.call_status THEN
        RAISE EXCEPTION 'Discovery call refused: not_open' USING ERRCODE = 'check_violation';
    END IF;
    v_accepter := CASE WHEN c.proposed_by = 'requester'::scheduling.call_party
        THEN c.host_user_id ELSE c.requester_user_id END;
    IF v_uid <> v_accepter THEN
        RAISE EXCEPTION 'Discovery call refused: not_your_move' USING ERRCODE = 'check_violation';
    END IF;
    IF c.proposed_start <= pg_catalog.now() THEN
        RAISE EXCEPTION 'Discovery call refused: slot_passed' USING ERRCODE = 'check_violation';
    END IF;

    UPDATE scheduling.discovery_calls
       SET status = 'confirmed'::scheduling.call_status,
           confirmed_start = c.proposed_start,
           confirmed_end = c.proposed_end
     WHERE id = p_call
    RETURNING * INTO c;

    v_other := CASE WHEN v_uid = c.host_user_id THEN c.requester_user_id ELSE c.host_user_id END;
    PERFORM scheduling.fn_notify_call(c, v_other, 'call.confirmed', 'Your call is confirmed',
        'The time is agreed, and it is on your calendar.');
    RETURN pg_catalog.jsonb_build_object('id', c.id, 'status', c.status);
END;
$$;

-- The host says no, at any time while the call is proposed. A paid call's hold is refunded in full by
-- scheduling.trg_paid_call_settles as the status lands (projects.fn_unwind_consultation).
CREATE OR REPLACE FUNCTION scheduling.decline_discovery_call(p_call uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    c scheduling.discovery_calls;
BEGIN
    c := scheduling.fn_lock_call(p_call);
    IF c.status <> 'proposed'::scheduling.call_status THEN
        RAISE EXCEPTION 'Discovery call refused: not_open' USING ERRCODE = 'check_violation';
    END IF;
    IF v_uid <> c.host_user_id THEN
        RAISE EXCEPTION 'Discovery call refused: not_your_move' USING ERRCODE = 'check_violation';
    END IF;

    UPDATE scheduling.discovery_calls
       SET status = 'declined'::scheduling.call_status,
           cancellation_reason = NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_reason, '')), 280), '')
     WHERE id = p_call
    RETURNING * INTO c;

    PERFORM comms.fn_cancel_queued(NULL, 'scheduling.discovery_calls', p_call);
    PERFORM scheduling.fn_notify_call(c, c.requester_user_id, 'call.declined',
        'Your call request was declined', 'You can request another time.');
    RETURN pg_catalog.jsonb_build_object('id', c.id, 'status', c.status);
END;
$$;

-- Either side moves a proposed or confirmed call, outside the lockout at both ends. The lockout is the
-- call's class (fn_reschedule_lockout_hours): 12 hours on a courtesy call, the money window on a paid
-- one (Decision #343, ruling C2 (b)), the same rule as `lockoutHoursFor`. The new slot keeps the call's
-- length and passes the request gate again, judged without the call itself. A moved call waits for its
-- counterparty, so it leaves `confirmed` and the old slot is free the moment this commits.
CREATE OR REPLACE FUNCTION scheduling.propose_call_time(
    p_call uuid,
    p_starts_at timestamptz,
    p_ends_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_lockout interval;
    v_limit timestamptz;
    c scheduling.discovery_calls;
    v_party scheduling.call_party;
    v_other uuid;
    v_start timestamptz;
    v_end timestamptz;
    v_reason text;
BEGIN
    c := scheduling.fn_lock_call(p_call);
    IF c.status NOT IN ('proposed'::scheduling.call_status, 'confirmed'::scheduling.call_status) THEN
        RAISE EXCEPTION 'Discovery call refused: not_open' USING ERRCODE = 'check_violation';
    END IF;
    v_lockout := pg_catalog.make_interval(
        hours => scheduling.fn_reschedule_lockout_hours(c.call_type = 'paid'::scheduling.call_type));
    v_limit := pg_catalog.now() + v_lockout;
    v_start := COALESCE(c.confirmed_start, c.proposed_start);
    v_end := COALESCE(c.confirmed_end, c.proposed_end);
    IF v_start <= v_limit OR p_starts_at <= v_limit THEN
        RAISE EXCEPTION 'Discovery call refused: inside_lockout' USING ERRCODE = 'check_violation';
    END IF;
    IF p_ends_at - p_starts_at <> v_end - v_start THEN
        RAISE EXCEPTION 'Discovery call refused: duration_mismatch' USING ERRCODE = 'check_violation';
    END IF;

    -- The lock every booking of this schedule takes, so a move and a request cannot land on one slot.
    PERFORM 1 FROM scheduling.schedules WHERE id = c.host_schedule_id FOR UPDATE;
    v_reason := scheduling.fn_call_request_refusal(
        c.host_schedule_id, c.requester_user_id, c.call_type, p_starts_at, p_ends_at, c.id
    );
    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION 'Discovery call refused: %', v_reason USING ERRCODE = 'check_violation';
    END IF;

    v_party := CASE WHEN v_uid = c.host_user_id
        THEN 'host'::scheduling.call_party ELSE 'requester'::scheduling.call_party END;
    v_other := CASE WHEN v_uid = c.host_user_id THEN c.requester_user_id ELSE c.host_user_id END;

    -- A confirmed call's count moves in fn_enforce_call_transition; a proposed one changes no status.
    UPDATE scheduling.discovery_calls
       SET status = 'proposed'::scheduling.call_status,
           proposed_start = p_starts_at,
           proposed_end = p_ends_at,
           proposed_by = v_party,
           proposed_at = pg_catalog.now(),
           reschedule_count = c.reschedule_count
               + CASE WHEN c.status = 'proposed'::scheduling.call_status THEN 1 ELSE 0 END
     WHERE id = p_call
    RETURNING * INTO c;

    PERFORM comms.fn_cancel_queued(NULL, 'scheduling.discovery_calls', p_call);
    PERFORM scheduling.fn_notify_call(c, v_other, 'call.time_proposed',
        'A new time was proposed for your call', 'Confirm it or propose another from your calendar.');
    RETURN pg_catalog.jsonb_build_object('id', c.id, 'status', c.status);
END;
$$;

-- Either side cancels a confirmed call, and a requester may withdraw a proposed one. Whether it was
-- late is derived by fn_enforce_call_transition, never claimed here.
CREATE OR REPLACE FUNCTION scheduling.cancel_discovery_call(p_call uuid, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    c scheduling.discovery_calls;
    v_party scheduling.call_party;
    v_other uuid;
BEGIN
    c := scheduling.fn_lock_call(p_call);
    v_party := CASE WHEN v_uid = c.host_user_id
        THEN 'host'::scheduling.call_party ELSE 'requester'::scheduling.call_party END;
    v_other := CASE WHEN v_uid = c.host_user_id THEN c.requester_user_id ELSE c.host_user_id END;
    IF NOT (
        c.status = 'confirmed'::scheduling.call_status
        OR (c.status = 'proposed'::scheduling.call_status AND v_party = 'requester'::scheduling.call_party)
    ) THEN
        RAISE EXCEPTION 'Discovery call refused: not_open' USING ERRCODE = 'check_violation';
    END IF;
    IF COALESCE(c.confirmed_end, c.proposed_end) <= pg_catalog.now() THEN
        RAISE EXCEPTION 'Discovery call refused: slot_passed' USING ERRCODE = 'check_violation';
    END IF;

    UPDATE scheduling.discovery_calls
       SET status = 'cancelled'::scheduling.call_status,
           cancelled_by = v_party,
           cancellation_reason = NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_reason, '')), 280), '')
     WHERE id = p_call
    RETURNING * INTO c;

    PERFORM comms.fn_cancel_queued(NULL, 'scheduling.discovery_calls', p_call);
    PERFORM scheduling.fn_notify_call(c, v_other, 'call.cancelled', 'Your call was cancelled',
        'That time is open on your calendar again.');
    RETURN pg_catalog.jsonb_build_object('id', c.id, 'status', c.status);
END;
$$;

-- A courtesy no-show the room itself verified costs the absent person a little Standing (Decision
-- #343, ruling C6 D7; the weight is Decision #419): one security.penalties row of
-- `call_no_show_penalty_points` that lapses after `call_no_show_penalty_days`. Verified means the room
-- recorded the marker there inside the presence window; the absent person's own join inside it has
-- already refused the mark (attendance_contradicts). So a mark no presence backs, from an untracked
-- room or a manual link, costs nothing. A paid call answers a no-show with money, never with this. At
-- most one penalty per marker and marked person in `call_no_show_pair_window_days`, under a lock on
-- the pair, which caps retaliation. A free call stays free of money, not of honesty.
--
-- The aggregates trigger (security.fn_recalc_penalty_aggregates) moves the marked person's Standing,
-- when they have a Standing row; a client with none keeps the penalty on record (T&S R5, Decision
-- #629). Returns the penalty, or NULL when none was written. Internal to mark_call_no_show.
CREATE OR REPLACE FUNCTION scheduling.fn_charge_call_no_show(
    c scheduling.discovery_calls,
    p_marker uuid,
    p_named uuid,
    p_window_closes timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_subject text;
    v_penalty uuid;
BEGIN
    IF c.call_type <> 'courtesy'::scheduling.call_type THEN
        RETURN NULL;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM scheduling.call_attendance a
         WHERE a.call_id = c.id AND a.user_id = p_marker AND a.joined_at <= p_window_closes
    ) THEN
        RETURN NULL;
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('call_no_show:' || p_marker::text || ':' || p_named::text, 0));
    IF EXISTS (
        SELECT 1
          FROM security.penalties p
          JOIN scheduling.discovery_calls dc ON dc.id = p.source_id
         WHERE p.source_type = 'no_show'
           AND p.subject_id = p_named
           AND p_marker IN (dc.host_user_id, dc.requester_user_id)
           AND p.issued_at > pg_catalog.now() - pg_catalog.make_interval(
               days => projects.fn_session_param('call_no_show_pair_window_days', 30))
    ) THEN
        RETURN NULL;
    END IF;

    v_subject := CASE
        WHEN EXISTS (SELECT 1 FROM org.freelancer_profiles fp WHERE fp.user_id = p_named) THEN 'freelancer'
        ELSE 'user'
    END;
    INSERT INTO security.penalties (
        subject_type, subject_id, penalty_type, source_type, source_id, severity, reason, expires_at
    ) VALUES (
        v_subject, p_named, 'trust_score', 'no_show', c.id,
        projects.fn_session_param('call_no_show_penalty_points', 2),
        'Did not join a confirmed courtesy call that the other person joined.',
        pg_catalog.now() + pg_catalog.make_interval(
            days => projects.fn_session_param('call_no_show_penalty_days', 90))
    )
    RETURNING id INTO v_penalty;
    RETURN v_penalty;
END;
$$;

-- A party reports the other as a no-show, from session_presence_minutes after the start. Where the
-- room reported attendance, a mark that evidence contradicts is refused: "where the call is tracked"
-- (ruling C3). A party never marks themselves. A courtesy mark the room verified is charged to the
-- absent person's Standing (fn_charge_call_no_show), and the notice says so. A PAID call's no-show is
-- its sitting's (Decision #343, ruling C1; SCH-WP6), because the money and the attendance audit are on
-- the session rail: the requester's report that the host never came opens the sitting's no-show claim
-- (projects.claim_session_no_show), which the room's own record and the dispute flow decide, and the
-- call follows its sitting; the host's is refused `paid_no_show_is_a_claim`, since the session sweep
-- already pays a host whose attendee never joined.
CREATE OR REPLACE FUNCTION scheduling.mark_call_no_show(p_call uuid, p_party scheduling.call_party)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    c scheduling.discovery_calls;
    v_named uuid;
    v_opens timestamptz;
BEGIN
    c := scheduling.fn_lock_call(p_call);
    IF c.status <> 'confirmed'::scheduling.call_status THEN
        RAISE EXCEPTION 'Discovery call refused: not_open' USING ERRCODE = 'check_violation';
    END IF;
    v_named := CASE p_party
        WHEN 'host'::scheduling.call_party THEN c.host_user_id
        WHEN 'requester'::scheduling.call_party THEN c.requester_user_id
    END;
    IF v_named IS NULL OR v_named = v_uid THEN
        RAISE EXCEPTION 'Discovery call refused: not_your_move' USING ERRCODE = 'check_violation';
    END IF;
    v_opens := c.confirmed_start + pg_catalog.make_interval(
        mins => projects.fn_session_param('session_presence_minutes', 15));
    IF pg_catalog.now() < v_opens THEN
        RAISE EXCEPTION 'Discovery call refused: too_early' USING ERRCODE = 'check_violation';
    END IF;
    IF c.call_type = 'paid'::scheduling.call_type THEN
        IF p_party <> 'host'::scheduling.call_party THEN
            RAISE EXCEPTION 'Discovery call refused: paid_no_show_is_a_claim' USING ERRCODE = 'check_violation';
        END IF;
        RETURN pg_catalog.jsonb_build_object('id', c.id, 'status', c.status)
            || projects.claim_session_no_show(c.session_event_id, 'The host did not join the paid consultation.');
    END IF;
    IF EXISTS (
        SELECT 1 FROM scheduling.call_attendance a
         WHERE a.call_id = c.id AND a.user_id = v_named AND a.joined_at <= v_opens
    ) THEN
        RAISE EXCEPTION 'Discovery call refused: attendance_contradicts' USING ERRCODE = 'check_violation';
    END IF;

    UPDATE scheduling.discovery_calls
       SET status = 'no_show'::scheduling.call_status,
           no_show_party = p_party
     WHERE id = p_call
    RETURNING * INTO c;

    PERFORM comms.fn_cancel_queued(NULL, 'scheduling.discovery_calls', p_call);
    IF scheduling.fn_charge_call_no_show(c, v_uid, v_named, v_opens) IS NOT NULL THEN
        PERFORM scheduling.fn_notify_call(c, v_named, 'call.no_show', 'You were reported as a no-show',
            'The room shows the other person joined and you did not, so your Standing takes a small mark that lapses in time.');
    ELSE
        PERFORM scheduling.fn_notify_call(c, v_named, 'call.no_show', 'You were reported as a no-show',
            'The other person says you did not join the call.');
    END IF;
    RETURN pg_catalog.jsonb_build_object('id', c.id, 'status', c.status);
END;
$$;

-- The owner's Availability editor reads its whole row here (audit S-16): the client grant covers only
-- what a call offer shows, so a signed-in stranger cannot read the caps, the cooldown or auto_confirm.
CREATE OR REPLACE FUNCTION scheduling.get_own_call_settings(p_schedule uuid)
RETURNS SETOF scheduling.call_settings
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT s.*
      FROM scheduling.call_settings s
     WHERE s.schedule_id = p_schedule
       AND scheduling.fn_can_manage_schedule(p_schedule);
$$;
-- #endregion

-- #region 7b2. A paid call's money follows the call (Decision #343, ruling C1; SCH-WP6)
-- AFTER UPDATE OF status on discovery_calls (00001860), for a PAID call only (it names a sitting). The
-- call doors keep their rules (fn_enforce_call_transition stays the legality authority); this moves the
-- money and the sitting the call settles on, whichever door moved the call:
--   * confirmed — the sitting's calendar mirror takes the agreed time and is confirmed (the sitting
--     follows its mirror, projects.trg_sitting_follows_calendar), and the requester's seat is accepted;
--   * declined or expired — the hold is refunded in full and the sitting ends
--     (projects.fn_unwind_consultation);
--   * cancelled — a request withdrawn before it was agreed refunds in full, as a decline does; an
--     agreed call cancelled by either party ends through the session's own cancel rule
--     (projects.cancel_cohort_membership, as the caller: the host's refunds, the requester's is judged
--     by the money windows, the grace and the 24-hour notice).
-- A move to `proposed` changes no money: the mirror keeps the agreed time until the new one is.
CREATE OR REPLACE FUNCTION scheduling.trg_paid_call_settles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_membership uuid;
BEGIN
    IF NEW.session_event_id IS NULL OR NEW.status = OLD.status THEN
        RETURN NULL;
    END IF;

    IF NEW.status = 'confirmed'::scheduling.call_status THEN
        UPDATE scheduling.events
           SET starts_at = NEW.confirmed_start, ends_at = NEW.confirmed_end,
               status = 'confirmed'::scheduling.event_status, updated_at = pg_catalog.now()
         WHERE id = NEW.event_id
           AND (starts_at, ends_at, status) IS DISTINCT FROM
               (NEW.confirmed_start, NEW.confirmed_end, 'confirmed'::scheduling.event_status);
        UPDATE scheduling.event_attendees
           SET response = 'accepted'::scheduling.rsvp_response, responded_at = pg_catalog.now()
         WHERE event_id = NEW.event_id AND user_id = NEW.requester_user_id
           AND response <> 'accepted'::scheduling.rsvp_response;
    ELSIF NEW.status IN ('declined'::scheduling.call_status, 'expired'::scheduling.call_status)
          OR (NEW.status = 'cancelled'::scheduling.call_status
              AND OLD.status = 'proposed'::scheduling.call_status) THEN
        PERFORM projects.fn_unwind_consultation(NEW.id);
    ELSIF NEW.status = 'cancelled'::scheduling.call_status THEN
        SELECT cm.id INTO v_membership
          FROM projects.session_events se
          JOIN projects.cohort_memberships cm ON cm.cohort_id = se.cohort_id
         WHERE se.id = NEW.session_event_id AND cm.status = 'active';
        IF v_membership IS NOT NULL THEN
            PERFORM projects.cancel_cohort_membership(v_membership);
        END IF;
    END IF;
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION scheduling.trg_paid_call_settles() IS
    'AFTER UPDATE OF status on discovery_calls, paid calls only: confirmed moves and confirms the '
    'sitting''s mirror; declined, expired or a withdrawn request refunds in full '
    '(projects.fn_unwind_consultation); an agreed call cancelled ends through '
    'projects.cancel_cohort_membership as the caller.';
-- #endregion

-- #region 7c. Reminders (audit S-18)
-- The producer behind the session.reminder_* and call.reminder notices: everything starting soon is
-- queued through comms.fn_enqueue, and comms-process-queue delivers it. The dedupe key names the
-- person as well as the entity, because each recipient holds a row of their own and the queue's
-- unique index is on the key alone, so a second pass adds nothing. A promise the entity no longer
-- keeps (moved, cancelled) is withdrawn first and queued again at the new time if it is still due;
-- the door that cancels does this at once, so this is the backstop for any other writer.

-- Whether an entry takes a person's alerts at all (Decision #388); `takesReminders` in
-- @projective/types/scheduling is this rule in TypeScript. A connected calendar's row already alerts
-- through its provider, a sitting has its own T-60, T-15 and T-5 below, and an open slot, a busy block
-- or leave has nobody to remind.
CREATE OR REPLACE FUNCTION scheduling.fn_event_takes_reminders(e scheduling.events)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT e.source_connection_id IS NULL
       AND e.source_session_event_id IS NULL
       AND e.archived_at IS NULL
       AND COALESCE(e.status, 'confirmed'::scheduling.event_status) <> 'cancelled'::scheduling.event_status
       AND e.kind NOT IN (
           'availability'::scheduling.event_kind,
           'busy'::scheduling.event_kind,
           'holiday'::scheduling.event_kind
       );
$$;

-- A stored list of alerts as rows. Clients write both stores through PostgREST, so a malformed element
-- is skipped here rather than failing the sweep for everyone; Zod refuses one on the normal path. The
-- inner query tests the text before anything casts it, and DISTINCT keeps the planner from moving the
-- cast above that test. The cap counts alerts as the person set them, so it is taken first; a `both`
-- is then expanded into an `in_app` row and an `email` row (REMINDER_CHANNEL_DELIVERIES, held equal by
-- reminders.test.ts), and the outer DISTINCT folds a `both` and an `in_app` at one lead into one
-- `in_app` row and one `email` row. Only `in_app` and `email` leave here, so fn_enqueue_due_reminders'
-- catalog type, dedupe key, payload and withdrawal sweep take a `both` as its two deliveries, unchanged.
CREATE OR REPLACE FUNCTION scheduling.fn_reminder_rows(p_reminders jsonb)
RETURNS TABLE (minutes integer, channel text)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT DISTINCT a.m, d.c
      FROM (
          SELECT s.m, s.c
            FROM (
                SELECT DISTINCT (r ->> 'minutes')::integer AS m, r ->> 'channel' AS c
                  FROM pg_catalog.jsonb_array_elements(
                           CASE WHEN pg_catalog.jsonb_typeof(p_reminders) = 'array'
                                THEN p_reminders ELSE '[]'::jsonb END
                       ) AS r
                 WHERE r ->> 'minutes' ~ '^[0-9]{1,5}$'
                   AND r ->> 'channel' IN ('in_app', 'email', 'both')
            ) s
           WHERE s.m <= 10080
           ORDER BY s.m, s.c
           LIMIT 5
      ) a
     CROSS JOIN LATERAL pg_catalog.unnest(
         CASE a.c WHEN 'both' THEN ARRAY['in_app', 'email'] ELSE ARRAY[a.c] END
     ) AS d(c)
     ORDER BY a.m, d.c;
$$;

-- One person's alerts for one entry: their own list for it, else their default, else the platform's.
-- That last list is DEFAULT_ENTRY_REMINDERS, held equal by reminders.test.ts. DEFINER, because the sweep
-- reads every person's preferences and answers for nobody.
CREATE OR REPLACE FUNCTION scheduling.fn_event_alerts(p_event uuid, p_user uuid)
RETURNS TABLE (minutes integer, channel text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT a.minutes, a.channel
      FROM scheduling.fn_reminder_rows(COALESCE(
               (SELECT er.reminders FROM scheduling.event_reminders er
                 WHERE er.event_id = p_event AND er.user_id = p_user),
               (SELECT up.ui_settings -> 'calendar_reminders' FROM org.user_preferences up
                 WHERE up.user_id = p_user),
               '[{"minutes":10,"channel":"in_app"}]'::jsonb
           )) AS a;
$$;

-- "In 10 minutes", in the largest whole unit, for a notification that goes out in no particular zone.
CREATE OR REPLACE FUNCTION scheduling.fn_reminder_words(p_minutes integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_minutes <= 0 THEN 'Now'
        WHEN p_minutes % 1440 = 0 THEN pg_catalog.format(
            'In %s %s', p_minutes / 1440, CASE WHEN p_minutes = 1440 THEN 'day' ELSE 'days' END)
        WHEN p_minutes % 60 = 0 THEN pg_catalog.format(
            'In %s %s', p_minutes / 60, CASE WHEN p_minutes = 60 THEN 'hour' ELSE 'hours' END)
        ELSE pg_catalog.format(
            'In %s %s', p_minutes, CASE WHEN p_minutes = 1 THEN 'minute' ELSE 'minutes' END)
    END;
$$;

CREATE OR REPLACE FUNCTION scheduling.fn_enqueue_due_reminders()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_now timestamptz := pg_catalog.now();
    v_call_lead interval;
    v_horizon timestamptz;
    v_at timestamptz;
    v_count integer := 0;
    -- An entry's alert is queued this far ahead, so a move has little to withdraw.
    v_ahead interval := interval '15 minutes';
    -- How late an alert may still go: one sweep, the worst a tick can fall behind a new entry.
    v_late interval := interval '5 minutes';
    v_key text;
    r record;
    t record;
    u uuid;
BEGIN
    v_call_lead := pg_catalog.make_interval(mins => COALESCE((
        SELECT (pp.value #>> '{}')::integer
          FROM security.platform_params pp
         WHERE pp.key = 'discovery_call_reminder_lead_minutes'
    ), 60));
    v_horizon := v_now + GREATEST(interval '2 hours', v_call_lead + interval '10 minutes');

    PERFORM comms.fn_cancel_queued(q.dedupe_key)
       FROM comms.notification_queue q
      WHERE q.status = 'scheduled'
        AND q.dedupe_key LIKE 'sitting:%'
        AND NOT EXISTS (
            SELECT 1 FROM projects.session_events e
             WHERE e.id = q.entity_id
               AND e.status = 'scheduled'::projects.session_event_status
               AND e.start_time = (q.payload ->> 'starts_at')::timestamptz
        );
    PERFORM comms.fn_cancel_queued(q.dedupe_key)
       FROM comms.notification_queue q
      WHERE q.status = 'scheduled'
        AND q.dedupe_key LIKE 'call:%'
        AND NOT EXISTS (
            SELECT 1 FROM scheduling.discovery_calls c
             WHERE c.id = q.entity_id
               AND c.status = 'confirmed'::scheduling.call_status
               AND c.confirmed_start = (q.payload ->> 'starts_at')::timestamptz
        );

    FOR r IN
        SELECT e.id, e.title, e.start_time, e.cohort_id, c.project_id, p.owner_user_id
          FROM projects.session_events e
          JOIN projects.cohorts c ON c.id = e.cohort_id
          JOIN projects.projects p ON p.id = c.project_id
         WHERE e.status = 'scheduled'::projects.session_event_status
           AND e.start_time > v_now
           AND e.start_time <= v_horizon
         ORDER BY e.start_time, e.id
    LOOP
        FOR t IN
            SELECT nt.key, nt.default_lead_time
              FROM comms.notification_types nt
             WHERE nt.key IN ('session.reminder_60m', 'session.reminder_15m', 'session.reminder_5m')
               AND nt.default_lead_time IS NOT NULL
        LOOP
            v_at := r.start_time - t.default_lead_time;
            CONTINUE WHEN v_at <= v_now;
            FOR u IN
                SELECT r.owner_user_id WHERE r.owner_user_id IS NOT NULL
                UNION
                SELECT cm.user_id
                  FROM projects.cohort_memberships cm
                 WHERE cm.cohort_id = r.cohort_id AND cm.status = 'active'
            LOOP
                -- The title says when, because it is also an email's subject (S-18), and the
                -- sitting's own title stays in the body, which never leaves Projective.
                PERFORM comms.fn_enqueue(
                    u, t.key,
                    pg_catalog.format('Your session starts %s', pg_catalog.lower(scheduling.fn_reminder_words(
                        (EXTRACT(EPOCH FROM t.default_lead_time) / 60)::integer
                    ))),
                    pg_catalog.format('"%s" starts at the time on your calendar.', r.title),
                    v_at, pg_catalog.format('sitting:%s:%s:%s', r.id, t.key, u),
                    'projects.session_events', r.id,
                    pg_catalog.jsonb_build_object('starts_at', r.start_time),
                    'project', r.project_id, NULL, NULL, 'reminder'
                );
                v_count := v_count + 1;
            END LOOP;
        END LOOP;
    END LOOP;

    FOR r IN
        SELECT c.id, c.host_user_id, c.requester_user_id, c.confirmed_start
          FROM scheduling.discovery_calls c
         WHERE c.status = 'confirmed'::scheduling.call_status
           AND c.confirmed_start > v_now
           AND c.confirmed_start <= v_horizon
         ORDER BY c.confirmed_start, c.id
    LOOP
        v_at := r.confirmed_start - v_call_lead;
        CONTINUE WHEN v_at <= v_now;
        FOREACH u IN ARRAY ARRAY[r.host_user_id, r.requester_user_id] LOOP
            PERFORM comms.fn_enqueue(
                u, 'call.reminder',
                pg_catalog.format('Your call starts %s', pg_catalog.lower(scheduling.fn_reminder_words(
                    (EXTRACT(EPOCH FROM v_call_lead) / 60)::integer
                ))),
                'It is at the time on your calendar.',
                v_at, pg_catalog.format('call:%s:%s', r.id, u),
                'scheduling.discovery_calls', r.id,
                pg_catalog.jsonb_build_object('starts_at', r.confirmed_start),
                NULL, NULL, NULL, NULL, 'reminder'
            );
            v_count := v_count + 1;
        END LOOP;
    END LOOP;

    -- An entry's alerts (Decision #388), one row per person per alert, and one catalog type per
    -- channel so `email` and `in_app` each stay narrowed by the person's own preferences. The start is
    -- in the key, so an entry moved after its alert went out alerts again. An alert the sweep reaches
    -- late (an entry made inside its own lead) still goes, once: the sent row is the proof it did.
    -- shortcut: each sweep expands every entry of the coming week per person; store a next-alert time
    -- on a row if this job's runtime ever shows in ops.scheduled_jobs.
    PERFORM comms.fn_cancel_queued(q.dedupe_key)
       FROM comms.notification_queue q
      WHERE q.status = 'scheduled'
        AND q.dedupe_key LIKE 'entry:%'
        AND NOT EXISTS (
            SELECT 1
              FROM scheduling.events e
             CROSS JOIN LATERAL scheduling.fn_event_alerts(e.id, q.user_id) AS a
             WHERE e.id = q.entity_id
               AND scheduling.fn_event_takes_reminders(e)
               AND e.starts_at = (q.payload ->> 'starts_at')::timestamptz
               AND a.minutes = (q.payload ->> 'minutes')::integer
               AND a.channel = q.payload ->> 'channel'
               AND q.user_id IN (SELECT scheduling.fn_event_holders(e.id))
        );

    FOR r IN
        SELECT e.id, e.title, e.starts_at, e.project_id, h.user_id, a.minutes, a.channel,
               e.starts_at - pg_catalog.make_interval(mins => a.minutes) AS fire_at
          FROM scheduling.events e
         CROSS JOIN LATERAL scheduling.fn_event_holders(e.id) AS h(user_id)
         CROSS JOIN LATERAL scheduling.fn_event_alerts(e.id, h.user_id) AS a
         WHERE e.archived_at IS NULL
           AND e.starts_at > v_now - v_late
           AND e.starts_at <= v_now + v_ahead + interval '7 days'
           AND scheduling.fn_event_takes_reminders(e)
           AND e.starts_at - pg_catalog.make_interval(mins => a.minutes) <= v_now + v_ahead
           -- A call drawn from this row alerts as the call, above.
           AND NOT EXISTS (SELECT 1 FROM scheduling.discovery_calls c WHERE c.event_id = e.id)
         ORDER BY e.starts_at, e.id
    LOOP
        v_key := pg_catalog.format(
            'entry:%s:%s:%s:%s:%s', r.id, r.user_id, r.minutes, r.channel,
            EXTRACT(EPOCH FROM r.starts_at)::bigint
        );
        CONTINUE WHEN r.fire_at <= v_now AND EXISTS (
            SELECT 1 FROM comms.notification_queue q
             WHERE q.entity_table = 'scheduling.events' AND q.entity_id = r.id
               AND q.dedupe_key = v_key
               AND q.status IN ('sent'::comms.queue_status, 'failed'::comms.queue_status)
        );
        v_at := GREATEST(r.fire_at, v_now);
        PERFORM comms.fn_enqueue(
            r.user_id,
            CASE r.channel WHEN 'email' THEN 'event.reminder_email' ELSE 'event.reminder' END,
            COALESCE(NULLIF(r.title, ''), 'Your calendar entry'),
            scheduling.fn_reminder_words(
                CEIL(EXTRACT(EPOCH FROM r.starts_at - v_at) / 60)::integer
            ),
            v_at, v_key, 'scheduling.events', r.id,
            pg_catalog.jsonb_build_object(
                'starts_at', r.starts_at, 'minutes', r.minutes, 'channel', r.channel
            ),
            CASE WHEN r.project_id IS NULL THEN NULL ELSE 'project' END, r.project_id,
            NULL, NULL, 'reminder'
        );
        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

COMMENT ON FUNCTION scheduling.fn_enqueue_due_reminders() IS
'The reminder producer (audit S-18, Decision #388): queues the reminders of every scheduled sitting, confirmed call and calendar entry coming up, one row per person per alert, and withdraws any the entity no longer keeps. Safe to repeat: a row is keyed on the entity, the reminder and the person.';
-- #endregion

-- #region 7d. Rooms (Decision #343, ruling C4; Decision #383)
-- Whatever creates a sitting or confirms a call queues its room here, so no booking door has to know
-- about rooms. The app mints (it holds the tokens): it claims what is due, calls the provider and
-- attaches the answer, all through the service-role doors below. Nothing here is client-readable.

-- A new sitting carries its listing's provider, else the host's connected default.
CREATE OR REPLACE FUNCTION scheduling.fn_sitting_provider()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.meeting_provider IS NULL THEN
        SELECT COALESCE(b.meeting_provider, integrations.fn_conferencing_provider(
                   COALESCE(p.owner_user_id, scheduling.fn_schedule_host(projects.fn_session_host_schedule(p.id)))
               ))
          INTO NEW.meeting_provider
          FROM projects.cohorts c
          JOIN projects.projects p ON p.id = c.project_id
          LEFT JOIN marketplace.service_blueprints b ON b.id = p.source_blueprint_id
         WHERE c.id = NEW.cohort_id;
        -- A Microsoft connection makes Teams rooms.
        IF NEW.meeting_provider = 'outlook' THEN
            NEW.meeting_provider := 'microsoft_teams';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- A sitting's room follows the sitting: queued with it, closed with it, updated when it moves. A room
-- that arrives already named (a manual link, a probe's fixture) has nothing to mint.
CREATE OR REPLACE FUNCTION scheduling.fn_sync_sitting_room()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.meeting_provider IS NOT NULL THEN
            INSERT INTO scheduling.rooms (session_event_id, provider, provider_meeting_id, status)
            VALUES (
                NEW.id, NEW.meeting_provider, NEW.provider_meeting_id,
                CASE WHEN NEW.provider_meeting_id IS NOT NULL OR NEW.meeting_provider = 'custom'
                     THEN 'ready' ELSE 'pending' END
            );
        END IF;
    ELSIF NEW.status IS DISTINCT FROM OLD.status
          AND NEW.status::text IN ('cancelled_by_freelancer', 'cancelled_by_client') THEN
        UPDATE scheduling.rooms
           SET status = CASE WHEN status = 'ready' AND provider <> 'custom' THEN 'closing' ELSE 'closed' END
         WHERE session_event_id = NEW.id AND status NOT IN ('closing', 'closed');
    ELSIF NEW.start_time IS DISTINCT FROM OLD.start_time OR NEW.end_time IS DISTINCT FROM OLD.end_time THEN
        UPDATE scheduling.rooms SET moved_at = pg_catalog.now()
         WHERE session_event_id = NEW.id AND status = 'ready' AND provider <> 'custom';
    END IF;
    RETURN NULL;
END;
$$;

-- A call gets its room when it is confirmed, and a confirmed call that moved updates the room it has.
CREATE OR REPLACE FUNCTION scheduling.fn_sync_call_room()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.status = 'confirmed'::scheduling.call_status
       AND NEW.provider_slug IN ('google', 'outlook', 'zoom', 'microsoft_teams', 'discord') THEN
        INSERT INTO scheduling.rooms (call_id, provider)
        VALUES (NEW.id, NEW.provider_slug)
        ON CONFLICT (call_id) DO UPDATE
           SET moved_at = pg_catalog.now()
         WHERE scheduling.rooms.status = 'ready';
    ELSIF NEW.status IN (
        'declined'::scheduling.call_status, 'cancelled'::scheduling.call_status,
        'expired'::scheduling.call_status
    ) THEN
        UPDATE scheduling.rooms
           SET status = CASE WHEN status = 'ready' THEN 'closing' ELSE 'closed' END
         WHERE call_id = NEW.id AND status NOT IN ('closing', 'closed');
    END IF;
    RETURN NULL;
END;
$$;

-- The active connection a room is minted on. A Teams room mints through the `outlook` connection:
-- one Entra app, one consent (Decision #383).
-- An entry's room follows the entry once it exists: moved, it is updated; cancelled, it is closed.
-- What room an entry has at all is its host's call, through set_entry_room.
CREATE OR REPLACE FUNCTION scheduling.fn_sync_entry_room()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'cancelled' THEN
        UPDATE scheduling.rooms
           SET status = CASE WHEN status = 'ready' AND provider <> 'custom' THEN 'closing' ELSE 'closed' END
         WHERE event_id = NEW.id AND status NOT IN ('closing', 'closed');
    ELSIF NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at THEN
        UPDATE scheduling.rooms SET moved_at = pg_catalog.now()
         WHERE event_id = NEW.id AND status = 'ready' AND provider <> 'custom';
    END IF;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION scheduling.fn_room_connection(p_host uuid, p_provider text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT c.id
      FROM integrations.user_connections c
     WHERE c.user_id = p_host
       AND c.status = 'active'::integrations.connection_status
       AND 'conferencing'::integrations.provider_kind = ANY (c.granted_kinds)
       AND c.provider_slug = CASE p_provider WHEN 'microsoft_teams' THEN 'outlook' ELSE p_provider END
     ORDER BY c.updated_at DESC
     LIMIT 1;
$$;

-- What a provider needs to know about a room, whichever anchor it has. `o_paid` says money turns on
-- who gets in (Decision #392): every sitting, and a paid consultation once one can be booked. They
-- are refused today (Decision #343, ruling C1), so no call reads true yet.
CREATE OR REPLACE FUNCTION scheduling.fn_room_facts(
    r scheduling.rooms,
    OUT o_host uuid,
    OUT o_title text,
    OUT o_starts_at timestamptz,
    OUT o_ends_at timestamptz,
    OUT o_paid boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF r.session_event_id IS NOT NULL THEN
        -- A team's sitting is hosted through the accountable person behind its schedule.
        SELECT COALESCE(p.owner_user_id, scheduling.fn_schedule_host(projects.fn_session_host_schedule(p.id))),
               e.title, e.start_time, e.end_time
          INTO o_host, o_title, o_starts_at, o_ends_at
          FROM projects.session_events e
          JOIN projects.cohorts c ON c.id = e.cohort_id
          JOIN projects.projects p ON p.id = c.project_id
         WHERE e.id = r.session_event_id;
        o_paid := true;
    ELSIF r.call_id IS NOT NULL THEN
        SELECT c.host_user_id, 'A call on Projective',
               COALESCE(c.confirmed_start, c.proposed_start), COALESCE(c.confirmed_end, c.proposed_end),
               c.call_type = 'paid'::scheduling.call_type
          INTO o_host, o_title, o_starts_at, o_ends_at, o_paid
          FROM scheduling.discovery_calls c
         WHERE c.id = r.call_id;
    ELSE
        SELECT e.created_by, e.title, e.starts_at, e.ends_at
          INTO o_host, o_title, o_starts_at, o_ends_at
          FROM scheduling.events e
         WHERE e.id = r.event_id;
        o_paid := false;
    END IF;
END;
$$;

-- Take the rooms due to be minted. A mint a crashed run left behind is taken again after ten minutes;
-- a stray duplicate at the provider is harmless, because only the attached id is ever used. `paid` and
-- the connection's scopes decide how a room keeps out whoever merely holds its link (Decision #392).
-- p_event_ids narrows the claim to those entries' rooms, for the save that just queued them (#700).
CREATE OR REPLACE FUNCTION scheduling.claim_rooms_to_mint(
    p_limit integer DEFAULT 50,
    p_event_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
    room_id uuid, provider text, connection_id uuid, host_user_id uuid, host_account text, title text,
    starts_at timestamptz, ends_at timestamptz, paid boolean, granted_scopes text[]
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r scheduling.rooms;
    f record;
BEGIN
    FOR r IN
        UPDATE scheduling.rooms u
           SET status = 'minting', attempts = u.attempts + 1
         WHERE u.id IN (
             SELECT x.id FROM scheduling.rooms x
              WHERE (x.status = 'pending'
                     OR (x.status = 'minting' AND x.updated_at < pg_catalog.now() - interval '10 minutes'))
                AND (p_event_ids IS NULL OR x.event_id = ANY (p_event_ids))
              ORDER BY x.created_at, x.id
              LIMIT GREATEST(COALESCE(p_limit, 50), 1)
                FOR UPDATE SKIP LOCKED
         )
        RETURNING u.*
    LOOP
        f := scheduling.fn_room_facts(r);
        room_id := r.id;
        provider := r.provider;
        connection_id := scheduling.fn_room_connection(f.o_host, r.provider);
        host_user_id := f.o_host;
        SELECT c.external_account_id, c.granted_scopes INTO host_account, granted_scopes
          FROM integrations.user_connections c WHERE c.id = connection_id;
        title := f.o_title;
        starts_at := f.o_starts_at;
        ends_at := f.o_ends_at;
        paid := COALESCE(f.o_paid, false);
        RETURN NEXT;
    END LOOP;
END;
$$;

-- Record what the provider answered, on the room and on the column its owner already withholds. A
-- room no longer `minting` (another run got there) is left alone, so a second attach is a no-op.
CREATE OR REPLACE FUNCTION scheduling.attach_room(
    p_room uuid,
    p_connection uuid,
    p_meeting_id text,
    p_host_id text,
    p_join_url text,
    p_passcode text DEFAULT NULL,
    p_registration boolean DEFAULT false,
    p_guarded boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r scheduling.rooms;
BEGIN
    UPDATE scheduling.rooms
       SET status = 'ready',
           connection_id = p_connection,
           provider_meeting_id = p_meeting_id,
           provider_host_id = p_host_id,
           registration = COALESCE(p_registration, false),
           guarded = COALESCE(p_guarded, false),
           last_error = NULL
     WHERE id = p_room AND status = 'minting'
    RETURNING * INTO r;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF r.session_event_id IS NOT NULL THEN
        UPDATE projects.session_events
           SET attendee_join_url = p_join_url, provider_meeting_id = p_meeting_id
         WHERE id = r.session_event_id;
        -- The calendar shows a room only on an entry that says it has one. The link stays behind /meet.
        UPDATE scheduling.events
           SET meeting_provider = r.provider, meeting_pending = false
         WHERE source_session_event_id = r.session_event_id;
    ELSIF r.call_id IS NOT NULL THEN
        UPDATE scheduling.discovery_calls
           SET meeting_url = p_join_url, meeting_external_id = p_meeting_id, connection_id = p_connection
         WHERE id = r.call_id;
    ELSE
        UPDATE scheduling.events
           SET meeting_url = p_join_url, meeting_passcode = p_passcode, meeting_pending = false
         WHERE id = r.event_id;
    END IF;
    RETURN true;
END;
$$;

-- A host who connects an account gets the rooms that were waiting for one (Decision #386): a sitting
-- booked before they had one has no room at all, and a mint that failed for want of it stopped trying.
CREATE OR REPLACE FUNCTION scheduling.fn_queue_waiting_rooms(p_host uuid, p_provider_slug text)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_provider text := CASE p_provider_slug WHEN 'outlook' THEN 'microsoft_teams' ELSE p_provider_slug END;
    v_failed integer;
    v_waiting integer;
BEGIN
    UPDATE scheduling.rooms r
       SET status = 'pending', attempts = 0, last_error = NULL
     WHERE r.status = 'failed'
       AND r.provider IN (p_provider_slug, v_provider)
       AND EXISTS (
           SELECT 1 FROM scheduling.fn_room_facts(r) f
            WHERE f.o_host = p_host AND f.o_ends_at > pg_catalog.now()
       );
    GET DIAGNOSTICS v_failed = ROW_COUNT;

    WITH waiting AS (
        UPDATE projects.session_events e
           SET meeting_provider = v_provider
          FROM projects.cohorts c
          JOIN projects.projects p ON p.id = c.project_id
         WHERE c.id = e.cohort_id
           AND e.status = 'scheduled' AND e.end_time > pg_catalog.now()
           AND COALESCE(p.owner_user_id, scheduling.fn_schedule_host(projects.fn_session_host_schedule(p.id))) = p_host
           AND NOT EXISTS (SELECT 1 FROM scheduling.rooms r WHERE r.session_event_id = e.id)
        RETURNING e.id
    )
    INSERT INTO scheduling.rooms (session_event_id, provider, status)
    SELECT w.id, v_provider, 'pending' FROM waiting w;
    GET DIAGNOSTICS v_waiting = ROW_COUNT;

    RETURN v_failed + v_waiting;
END;
$$;

-- A host setting the room on their own /calendar entries (Decision #383 (f)): a provider to mint on,
-- a link of their own, or none. A room is queued only on an account that can mint it, so a pick with
-- nothing behind it leaves no room rather than a failure, and the same provider again is a no-op. A
-- room that changes keeps its row, and with it the /meet address already sent to its attendees.
-- shortcut: a replaced minted room stays unused at the provider; close it there if hosts notice.
CREATE OR REPLACE FUNCTION scheduling.set_entry_room(
    p_events uuid[],
    p_provider text,
    p_link text DEFAULT NULL,
    p_passcode text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_mint boolean;
    e scheduling.events;
    r scheduling.rooms;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
    END IF;
    v_mint := p_link IS NULL AND p_provider IS NOT NULL
        AND scheduling.fn_room_connection(v_uid, p_provider) IS NOT NULL;

    FOR e IN
        SELECT x.* FROM scheduling.events x
         WHERE x.id = ANY (p_events) AND x.created_by = v_uid AND x.project_id IS NULL
           AND x.source_session_event_id IS NULL AND x.archived_at IS NULL
         ORDER BY x.id
           FOR UPDATE
    LOOP
        SELECT * INTO r FROM scheduling.rooms x
         WHERE x.event_id = e.id AND x.status NOT IN ('closing', 'closed')
           FOR UPDATE;
        CONTINUE WHEN v_mint AND r.provider = p_provider AND r.status IN ('pending', 'minting', 'ready');
        -- Nobody can meet in the past, so an edit to an old entry mints nothing.
        CONTINUE WHEN v_mint AND e.ends_at <= pg_catalog.now();

        UPDATE scheduling.events
           SET meeting_provider = CASE WHEN v_mint OR p_link IS NOT NULL THEN p_provider END,
               meeting_provider_label = NULL,
               meeting_url = p_link,
               meeting_passcode = CASE WHEN p_link IS NOT NULL THEN p_passcode END,
               meeting_pending = v_mint
         WHERE id = e.id;

        IF v_mint OR p_link IS NOT NULL THEN
            INSERT INTO scheduling.rooms (event_id, provider, status)
            VALUES (e.id, CASE WHEN v_mint THEN p_provider ELSE 'custom' END,
                    CASE WHEN v_mint THEN 'pending' ELSE 'ready' END)
            ON CONFLICT (event_id) WHERE status NOT IN ('closing', 'closed') DO UPDATE
               SET provider = EXCLUDED.provider, status = EXCLUDED.status, connection_id = NULL,
                   provider_meeting_id = NULL, provider_host_id = NULL, attempts = 0, last_error = NULL,
                   moved_at = NULL, reconciled_at = NULL;
        ELSE
            UPDATE scheduling.rooms
               SET status = CASE WHEN status = 'ready' AND provider <> 'custom' THEN 'closing' ELSE 'closed' END
             WHERE id = r.id AND status NOT IN ('closing', 'closed');
        END IF;
    END LOOP;
END;
$$;

-- A host swapping their entry's generated room for a new one (Decision #700). The old room closes: its
-- /meet address stops answering (room_join) and the sync sweep ends the meeting at its provider. A new
-- room is queued with a new address and minted on the host's own account. A pasted link has nothing to
-- regenerate, and the swap is limited by fn_room_regenerate_after, whose answer comes back either way.
CREATE OR REPLACE FUNCTION scheduling.regenerate_entry_room(p_event uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_after timestamptz;
    e scheduling.events;
    r scheduling.rooms;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
    END IF;
    SELECT x.* INTO e FROM scheduling.events x
     WHERE x.id = p_event AND x.created_by = v_uid AND x.project_id IS NULL
       AND x.source_session_event_id IS NULL AND x.archived_at IS NULL
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only the entry''s host can give it a new meeting link' USING ERRCODE = '42501';
    END IF;
    IF e.ends_at <= pg_catalog.now() THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'ended');
    END IF;
    SELECT x.* INTO r FROM scheduling.rooms x
     WHERE x.event_id = e.id AND x.status NOT IN ('closing', 'closed')
       FOR UPDATE;
    IF NOT FOUND OR r.provider = 'custom' THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'no_room');
    END IF;
    v_after := scheduling.fn_room_regenerate_after(e.id);
    IF v_after IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object('ok', false, 'reason', 'cooldown', 'after', v_after);
    END IF;

    UPDATE scheduling.rooms
       SET status = CASE WHEN status = 'ready' THEN 'closing' ELSE 'closed' END
     WHERE id = r.id;
    INSERT INTO scheduling.rooms (event_id, provider, status, regenerated)
    VALUES (e.id, r.provider, 'pending', true);
    UPDATE scheduling.events
       SET meeting_url = NULL, meeting_passcode = NULL, meeting_pending = true
     WHERE id = e.id;
    RETURN pg_catalog.jsonb_build_object('ok', true, 'after', scheduling.fn_room_regenerate_after(e.id));
END;
$$;

-- DEVELOPMENT ONLY (Decision #700). The scheduling service calls this as service_role, and only when
-- DENO_ENV is development, in place of set_entry_room for a generated provider: a host with no
-- conferencing account still gets a room on the provider they picked, which the mint sweep makes with
-- its development adapter (or on their account, when they have one). As set_entry_room does, the same
-- provider again is a no-op and a changed one keeps the room's row and its /meet address. Production
-- never calls it: no client role may execute it, and the service checks the environment first.
CREATE OR REPLACE FUNCTION scheduling.dev_queue_entry_room(p_event uuid, p_host uuid, p_provider text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    e scheduling.events;
BEGIN
    IF p_provider IS NULL OR p_provider NOT IN ('google', 'zoom', 'microsoft_teams') THEN
        RETURN;
    END IF;
    SELECT x.* INTO e FROM scheduling.events x
     WHERE x.id = p_event AND x.created_by = p_host AND x.project_id IS NULL
       AND x.source_session_event_id IS NULL AND x.archived_at IS NULL AND x.ends_at > pg_catalog.now()
       FOR UPDATE;
    IF NOT FOUND OR EXISTS (
        SELECT 1 FROM scheduling.rooms r
         WHERE r.event_id = e.id AND r.provider = p_provider
           AND r.status IN ('pending', 'minting', 'ready')
    ) THEN
        RETURN;
    END IF;
    UPDATE scheduling.events
       SET meeting_provider = p_provider, meeting_provider_label = NULL, meeting_url = NULL,
           meeting_passcode = NULL, meeting_pending = true
     WHERE id = e.id;
    INSERT INTO scheduling.rooms (event_id, provider, status)
    VALUES (e.id, p_provider, 'pending')
    ON CONFLICT (event_id) WHERE status NOT IN ('closing', 'closed') DO UPDATE
       SET provider = EXCLUDED.provider, status = EXCLUDED.status, connection_id = NULL,
           provider_meeting_id = NULL, provider_host_id = NULL, attempts = 0, last_error = NULL,
           moved_at = NULL, reconciled_at = NULL;
END;
$$;

-- A mint that failed goes back in the queue, up to room_mint_max_attempts, then stops and tells the
-- host. p_final stops at once, for a failure no retry can cure (no connection, a refused account).
CREATE OR REPLACE FUNCTION scheduling.fail_room(p_room uuid, p_error text, p_final boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_max integer := projects.fn_session_param('room_mint_max_attempts', 5);
    r scheduling.rooms;
    f record;
BEGIN
    UPDATE scheduling.rooms
       SET status = CASE WHEN p_final OR attempts >= v_max THEN 'failed' ELSE 'pending' END,
           last_error = pg_catalog.left(p_error, 200)
     WHERE id = p_room AND status = 'minting'
    RETURNING * INTO r;
    IF NOT FOUND OR r.status <> 'failed' THEN
        RETURN;
    END IF;
    f := scheduling.fn_room_facts(r);
    IF f.o_host IS NULL THEN
        RETURN;
    END IF;
    PERFORM comms.fn_notify(
        f.o_host, 'room.failed', 'We could not create your meeting room',
        pg_catalog.format('"%s" has no room yet. Connect your account again, or add a link yourself.', f.o_title),
        'scheduling.rooms', r.id,
        pg_catalog.jsonb_build_object('starts_at', f.o_starts_at, 'provider', r.provider)
    );
END;
$$;

-- Take the rooms whose provider copy is out of date: moved, or waiting to be closed.
CREATE OR REPLACE FUNCTION scheduling.claim_rooms_to_sync(p_limit integer DEFAULT 50)
RETURNS TABLE (
    room_id uuid, provider text, connection_id uuid, provider_meeting_id text, closing boolean,
    title text, starts_at timestamptz, ends_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r scheduling.rooms;
    f record;
BEGIN
    FOR r IN
        SELECT x.* FROM scheduling.rooms x
         WHERE x.status = 'closing' OR (x.status = 'ready' AND x.moved_at IS NOT NULL)
         ORDER BY x.updated_at, x.id
         LIMIT GREATEST(COALESCE(p_limit, 50), 1)
           FOR UPDATE SKIP LOCKED
    LOOP
        f := scheduling.fn_room_facts(r);
        room_id := r.id;
        provider := r.provider;
        connection_id := r.connection_id;
        provider_meeting_id := r.provider_meeting_id;
        closing := r.status = 'closing';
        title := f.o_title;
        starts_at := f.o_starts_at;
        ends_at := f.o_ends_at;
        RETURN NEXT;
    END LOOP;
END;
$$;

-- The provider's copy is settled, or as settled as best effort gets: this never blocks a booking.
CREATE OR REPLACE FUNCTION scheduling.room_synced(p_room uuid, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE scheduling.rooms
       SET status = CASE WHEN status = 'closing' THEN 'closed' ELSE status END,
           moved_at = NULL,
           last_error = pg_catalog.left(p_error, 200)
     WHERE id = p_room;
$$;
-- #endregion

-- #region 7e. Attendance (Decision #383 (b), rulings C4 (b), C5, R5)
-- Who a room's attendees are: the people who may be reported as in it, the host apart.
CREATE OR REPLACE FUNCTION scheduling.fn_room_attendees(r scheduling.rooms)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(array_agg(a.user_id), '{}')
      FROM (
          SELECT cm.user_id
            FROM projects.session_events e
            JOIN projects.cohort_memberships cm ON cm.cohort_id = e.cohort_id
           WHERE e.id = r.session_event_id AND projects.fn_seated_on(e.id, cm.user_id)
          UNION
          SELECT c.requester_user_id
            FROM scheduling.discovery_calls c
           WHERE c.id = r.call_id
          UNION
          SELECT ea.user_id
            FROM scheduling.event_attendees ea
           WHERE ea.event_id = r.event_id AND ea.user_id IS NOT NULL AND ea.role <> 'host'
             AND ea.archived_at IS NULL
      ) a;
$$;

-- Bring the one-row-per-person summary into line with the ledger. It is derived from everything that
-- has arrived, so the order the provider delivered events in cannot change the answer: a redelivered
-- `left` after a rejoin no longer marks somebody out of the room.
CREATE OR REPLACE FUNCTION scheduling.fn_sync_attendance_row(r scheduling.rooms, p_user uuid, p_source text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_first timestamptz;
    v_last timestamptz;
    v_last_action text;
BEGIN
    SELECT min(p.occurred_at) INTO v_first
      FROM scheduling.presence_events p
     WHERE p.room_id = r.id AND p.user_id = p_user AND p.action IN ('joined', 'left');
    IF v_first IS NULL THEN
        RETURN;
    END IF;
    SELECT p.occurred_at, p.action INTO v_last, v_last_action
      FROM scheduling.presence_events p
     WHERE p.room_id = r.id AND p.user_id = p_user AND p.action IN ('joined', 'left')
     ORDER BY p.occurred_at DESC, (p.action = 'left') DESC
     LIMIT 1;

    IF r.session_event_id IS NOT NULL THEN
        INSERT INTO projects.session_attendance (session_event_id, user_id, joined_at, left_at, source)
        VALUES (r.session_event_id, p_user, v_first, CASE WHEN v_last_action = 'left' THEN v_last END, p_source)
        ON CONFLICT (session_event_id, user_id) DO UPDATE
           SET joined_at = EXCLUDED.joined_at, left_at = EXCLUDED.left_at, source = EXCLUDED.source;
    ELSIF r.call_id IS NOT NULL THEN
        INSERT INTO scheduling.call_attendance (call_id, user_id, joined_at, left_at, source_provider_slug)
        VALUES (r.call_id, p_user, v_first, CASE WHEN v_last_action = 'left' THEN v_last END, r.provider)
        ON CONFLICT (call_id, user_id) DO UPDATE
           SET joined_at = EXCLUDED.joined_at, left_at = EXCLUDED.left_at;
    END IF;
END;
$$;

-- One participant joining, leaving or waiting, as a provider reported it, from a verified webhook or a
-- post-meeting read. Service-role only, and it never refuses with an error, because a webhook that
-- fails is redelivered forever: it answers recorded · replayed · unmatched · outside_window.
--
-- Who it was, strongest first: the host by their account at the provider, a person by their own
-- registrant id, then the email a provider reported, which is weaker evidence and never matches
-- somebody who holds a personal link on this room (ruling C4 (b)). In a room with one attendee, a
-- participant nobody can name who is not the host is that attendee, by elimination. Anybody else is
-- recorded unmatched, because an unknown participant in a room is still a fact.
CREATE OR REPLACE FUNCTION scheduling.record_presence(
    p_provider text,
    p_meeting_id text,
    p_action text,
    p_at timestamptz,
    p_event_key text,
    p_participant_key text,
    p_email text DEFAULT NULL,
    p_registrant_id text DEFAULT NULL,
    p_account_id text DEFAULT NULL,
    p_source text DEFAULT 'webhook'
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r scheduling.rooms;
    f record;
    v_attendees uuid[];
    v_user uuid;
    v_seat uuid;
    v_by text;
    v_id uuid;
    v_key text;
BEGIN
    IF p_action NOT IN ('joined', 'left', 'waiting') OR p_at IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('outcome', 'unmatched', 'detail', 'unknown presence action');
    END IF;
    SELECT * INTO r FROM scheduling.rooms
     WHERE provider = p_provider AND provider_meeting_id = p_meeting_id;
    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('outcome', 'unmatched', 'detail', 'no room has this meeting');
    END IF;
    f := scheduling.fn_room_facts(r);
    -- A room is often opened early and closed late; anything an hour either side is not this meeting.
    IF p_at < f.o_starts_at - interval '60 minutes' OR p_at > f.o_ends_at + interval '60 minutes' THEN
        RETURN pg_catalog.jsonb_build_object('outcome', 'outside_window', 'room_id', r.id);
    END IF;
    v_attendees := scheduling.fn_room_attendees(r);
    -- Enough to tell two strangers apart in this room, and nothing that identifies them outside it.
    v_key := pg_catalog.left(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
        r.id::text || ':' || p_participant_key, 'UTF8')), 'hex'), 40);

    IF p_account_id IS NOT NULL AND p_account_id = r.provider_host_id THEN
        v_user := f.o_host;
        v_by := 'host_account';
    END IF;
    IF v_user IS NULL AND p_registrant_id IS NOT NULL THEN
        SELECT g.user_id, g.attendee_id INTO v_user, v_seat FROM scheduling.room_registrants g
         WHERE g.room_id = r.id AND g.registrant_id = p_registrant_id;
        IF FOUND THEN
            v_by := CASE WHEN v_seat IS NULL THEN 'registrant' ELSE 'guest_link' END;
        END IF;
    END IF;
    IF v_by IS NULL AND NULLIF(pg_catalog.btrim(COALESCE(p_email, '')), '') IS NOT NULL THEN
        SELECT u.id INTO v_user FROM auth.users u
         WHERE pg_catalog.lower(u.email) = pg_catalog.lower(pg_catalog.btrim(p_email))
         LIMIT 1;
        IF v_user IS NOT NULL AND (v_user = f.o_host OR v_user = ANY (v_attendees))
           AND NOT EXISTS (
               SELECT 1 FROM scheduling.room_registrants g WHERE g.room_id = r.id AND g.user_id = v_user
           ) THEN
            v_by := 'email';
        ELSE
            v_user := NULL;
        END IF;
    END IF;
    -- By elimination only with nobody else it could be: a guest has no place in v_attendees.
    IF v_by IS NULL AND pg_catalog.cardinality(v_attendees) = 1 AND NOT EXISTS (
        SELECT 1 FROM scheduling.event_attendees a
         WHERE a.event_id = r.event_id AND a.user_id IS NULL AND a.archived_at IS NULL
    ) THEN
        v_user := v_attendees[1];
        v_by := 'sole_attendee';
    END IF;

    INSERT INTO scheduling.presence_events (
        room_id, idempotency_key, action, occurred_at, source, matched_by, user_id, attendee_id,
        participant_key
    ) VALUES (
        r.id, p_event_key, p_action, p_at, p_source, COALESCE(v_by, 'unmatched'), v_user, v_seat, v_key
    )
    ON CONFLICT (room_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('outcome', 'replayed', 'room_id', r.id);
    END IF;

    IF v_user IS NOT NULL THEN
        PERFORM scheduling.fn_sync_attendance_row(
            r, v_user, CASE WHEN v_by = 'email' THEN 'webhook_email' ELSE 'webhook' END
        );
    END IF;
    RETURN pg_catalog.jsonb_build_object(
        'outcome', CASE WHEN v_user IS NULL THEN 'unmatched' ELSE 'recorded' END,
        'room_id', r.id, 'user_id', v_user, 'matched_by', COALESCE(v_by, 'unmatched')
    );
END;
$$;

-- Time actually in the room, one row per person, from the ledger. Several devices at once count once.
-- Time is clipped to the meeting. A join with no `left` adds nothing after it (ruling C5 (c)), so
-- `open_span` says the figure may be short, and the reconcile job is what closes it.
CREATE OR REPLACE FUNCTION scheduling.fn_room_presence(p_room uuid)
RETURNS TABLE (
    user_id uuid,
    participant_key text,
    matched_by text,
    is_host boolean,
    first_join_at timestamptz,
    last_leave_at timestamptz,
    total_seconds integer,
    reconnect_count integer,
    in_presence_window boolean,
    open_span boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r scheduling.rooms;
    f record;
    v_window timestamptz;
    v_read boolean;
    w record;
    e record;
    v_depth integer;
    v_since timestamptz;
    v_seconds numeric;
    v_sessions integer;
BEGIN
    SELECT * INTO r FROM scheduling.rooms x WHERE x.id = p_room;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    f := scheduling.fn_room_facts(r);
    v_window := f.o_starts_at + pg_catalog.make_interval(
        mins => projects.fn_session_param('session_presence_minutes', 15));
    -- Once a provider's own record has been read it is the whole story. Added to the webhooks, a join
    -- both report and a leave only one reports would read as somebody still in the room.
    v_read := EXISTS (
        SELECT 1 FROM scheduling.presence_events p
         WHERE p.room_id = p_room AND p.source = 'reconcile' AND p.action IN ('joined', 'left')
    );

    FOR w IN
        SELECT DISTINCT COALESCE(p.user_id::text, p.participant_key) AS who
          FROM scheduling.presence_events p
         WHERE p.room_id = p_room AND p.action IN ('joined', 'left')
           AND (NOT v_read OR p.source = 'reconcile')
    LOOP
        v_depth := 0;
        v_since := NULL;
        v_seconds := 0;
        v_sessions := 0;
        user_id := NULL;
        first_join_at := NULL;
        last_leave_at := NULL;
        FOR e IN
            SELECT p.user_id AS uid, p.participant_key AS pkey, p.matched_by AS how, p.action, p.occurred_at
              FROM scheduling.presence_events p
             WHERE p.room_id = p_room AND p.action IN ('joined', 'left')
               AND (NOT v_read OR p.source = 'reconcile')
               AND COALESCE(p.user_id::text, p.participant_key) = w.who
             ORDER BY p.occurred_at, (p.action = 'left')
        LOOP
            user_id := COALESCE(user_id, e.uid);
            participant_key := e.pkey;
            matched_by := e.how;
            IF e.action = 'joined' THEN
                IF v_depth = 0 THEN
                    v_since := e.occurred_at;
                    v_sessions := v_sessions + 1;
                    first_join_at := COALESCE(first_join_at, e.occurred_at);
                END IF;
                v_depth := v_depth + 1;
            ELSE
                last_leave_at := GREATEST(last_leave_at, e.occurred_at);
                IF v_depth = 1 THEN
                    v_seconds := v_seconds + GREATEST(EXTRACT(epoch FROM
                        LEAST(e.occurred_at, f.o_ends_at) - GREATEST(v_since, f.o_starts_at)), 0);
                END IF;
                v_depth := GREATEST(v_depth - 1, 0);
            END IF;
        END LOOP;
        is_host := user_id IS NOT DISTINCT FROM f.o_host;
        total_seconds := pg_catalog.floor(v_seconds)::integer;
        reconnect_count := GREATEST(v_sessions - 1, 0);
        in_presence_window := first_join_at IS NOT NULL AND first_join_at <= v_window;
        open_span := v_depth > 0;
        RETURN NEXT;
    END LOOP;
END;
$$;

-- How many people were in a room with no seat behind them, as far as the room can tell (Decision
-- #392). Nothing names them: a key is a hash, and this returns a count. It reads what fn_room_presence
-- reads, so a provider's own record replaces the webhooks once it has been read. record_presence gives
-- a participant nobody can name in a one-seat room to that seat's attendee, so `unmatched` alone would
-- read nought on exactly the rooms a copied link is likeliest to reach. Every such key past the first
-- counts too, and the first as well once somebody on that seat was named another way. This is evidence
-- for a person to weigh and it moves no money: a seat holder on a second device reads the same.
CREATE OR REPLACE FUNCTION scheduling.fn_room_unmatched(p_room uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH ledger AS (
        SELECT p.matched_by, p.participant_key
          FROM scheduling.presence_events p
         WHERE p.room_id = p_room AND p.action IN ('joined', 'left')
           AND (p.source = 'reconcile' OR NOT EXISTS (
               SELECT 1 FROM scheduling.presence_events x
                WHERE x.room_id = p_room AND x.source = 'reconcile' AND x.action IN ('joined', 'left')
           ))
    )
    SELECT (
        count(DISTINCT l.participant_key) FILTER (WHERE l.matched_by = 'unmatched')
        + GREATEST(
            count(DISTINCT l.participant_key) FILTER (WHERE l.matched_by = 'sole_attendee')
                - CASE WHEN COALESCE(bool_or(l.matched_by IN ('registrant', 'email')), false) THEN 0 ELSE 1 END,
            0
        )
    )::integer
      FROM ledger l;
$$;

-- Where the signed-in caller stands with a room, as room_join answers it but with nothing recorded:
-- the state, their part, the room's own link while it is open, and its window. The same answers
-- session_join_link gives (`state` says why there is no URL), for every kind of room: a sitting asks
-- that door, a call needs to be confirmed, and an event's attendee must have said they are coming.
-- The host of an entry or a call may open their own room before the window (Decision #703); a
-- sitting's window stays session_join_link's to judge. Every branch carries `url`, because
-- RoomJoinAnswerSchema needs the key. Shared by room_join and room_lobby, so the two cannot disagree.
CREATE OR REPLACE FUNCTION scheduling.fn_room_standing(r scheduling.rooms)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_now timestamptz := pg_catalog.now();
    f record;
    v_link jsonb;
    v_opens timestamptz;
    v_role text;
    v_state text;
    v_url text;
    v_status scheduling.call_status;
    v_response scheduling.rsvp_response;
    v_archived timestamptz;
BEGIN
    IF v_uid IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('state', 'not_party', 'url', NULL);
    END IF;
    -- A room its host regenerated is replaced, not cancelled: its entry still has a room, and this
    -- address must not lead to it (Decision #700).
    IF r.event_id IS NOT NULL AND r.status IN ('closing', 'closed') AND EXISTS (
        SELECT 1 FROM scheduling.rooms x
         WHERE x.event_id = r.event_id AND x.id <> r.id AND x.status NOT IN ('closing', 'closed')
    ) THEN
        RETURN pg_catalog.jsonb_build_object('state', 'replaced', 'url', NULL);
    END IF;
    f := scheduling.fn_room_facts(r);
    v_opens := f.o_starts_at - pg_catalog.make_interval(
        mins => projects.fn_session_param('session_join_lead_minutes', 10));

    IF r.session_event_id IS NOT NULL THEN
        v_link := projects.session_join_link(r.session_event_id);
        v_state := v_link ->> 'state';
        v_role := v_link ->> 'role';
        v_url := v_link ->> 'url';
    ELSE
        IF r.call_id IS NOT NULL THEN
            SELECT CASE v_uid WHEN c.host_user_id THEN 'host' WHEN c.requester_user_id THEN 'attendee' END,
                   c.meeting_url, c.status
              INTO v_role, v_url, v_status
              FROM scheduling.discovery_calls c WHERE c.id = r.call_id;
            v_state := CASE
                WHEN v_status = 'cancelled'::scheduling.call_status THEN 'cancelled'
                WHEN v_status <> 'confirmed'::scheduling.call_status THEN 'unconfirmed'
            END;
        ELSE
            SELECT CASE WHEN e.created_by = v_uid THEN 'host'
                        WHEN a.response IN ('accepted'::scheduling.rsvp_response, 'tentative'::scheduling.rsvp_response) THEN 'attendee'
                   END,
                   e.meeting_url, a.response, e.archived_at
              INTO v_role, v_url, v_response, v_archived
              FROM scheduling.events e
              LEFT JOIN scheduling.event_attendees a
                ON a.event_id = e.id AND a.user_id = v_uid AND a.archived_at IS NULL
             WHERE e.id = r.event_id;
            -- A seat that has not said yes is asked to, whether it has not answered or said no: either
            -- way it is still on the entry, and its lobby offers the answer (Decision #703).
            v_state := CASE
                WHEN v_archived IS NOT NULL THEN 'cancelled'
                WHEN v_role IS NULL AND v_response IN (
                    'pending'::scheduling.rsvp_response, 'rejected'::scheduling.rsvp_response
                ) THEN 'needs_rsvp'
            END;
        END IF;
        IF v_role IS NULL AND v_state IS DISTINCT FROM 'needs_rsvp' THEN
            RETURN pg_catalog.jsonb_build_object('state', 'not_party', 'url', NULL);
        END IF;
        v_state := COALESCE(v_state, CASE
            WHEN v_now >= f.o_ends_at THEN 'ended'
            WHEN v_now < v_opens AND v_role IS DISTINCT FROM 'host' THEN 'upcoming'
            ELSE 'open'
        END);
        v_url := CASE WHEN v_state = 'open' THEN v_url END;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'state', v_state,
        'role', v_role,
        'url', v_url,
        'title', f.o_title,
        'starts_at', f.o_starts_at,
        'opens_at', v_opens,
        'closes_at', f.o_ends_at,
        'paid', COALESCE(f.o_paid, false)
    );
END;
$$;

-- Into a room, as a signed-in person: fn_room_standing's answer, and while the room is open the
-- caller's own link and a record of the press. Pressing join is the one piece of evidence that an
-- attendee came which does not depend on a provider. The lobby (`/meet/rom-…`) presses it with a
-- POST; reading the room is room_lobby, which records nothing (Decision #703).
CREATE OR REPLACE FUNCTION scheduling.room_join(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_now timestamptz := pg_catalog.now();
    r scheduling.rooms;
    v_standing jsonb;
    v_role text;
    v_state text;
    v_url text;
    v_paid boolean;
    v_personal text;
    v_register jsonb;
BEGIN
    SELECT * INTO r FROM scheduling.rooms WHERE slug = p_slug;
    IF NOT FOUND OR v_uid IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('state', 'not_party', 'url', NULL);
    END IF;
    v_standing := scheduling.fn_room_standing(r);
    v_state := v_standing ->> 'state';
    IF v_state IN ('not_party', 'replaced') THEN
        RETURN v_standing;
    END IF;
    v_role := v_standing ->> 'role';
    v_url := v_standing ->> 'url';
    v_paid := COALESCE((v_standing ->> 'paid')::boolean, false);

    -- A person's own link, where the provider gives one.
    IF v_state = 'open' THEN
        SELECT g.join_url INTO v_personal
          FROM scheduling.room_registrants g WHERE g.room_id = r.id AND g.user_id = v_uid;
        v_url := COALESCE(v_personal, v_url);
        -- The first time an attendee joins a room that can give them one, the service makes it.
        IF v_personal IS NULL AND r.registration AND v_role = 'attendee' THEN
            SELECT pg_catalog.jsonb_build_object(
                       'room_id', r.id, 'user_id', v_uid, 'email', a.email,
                       'first_name', COALESCE(NULLIF(pg_catalog.btrim(u.first_name), ''), 'Guest'),
                       -- A paid room's people are approved by Projective, at this press.
                       'approve', v_paid
                   )
              INTO v_register
              FROM auth.users a
              LEFT JOIN org.users_public u ON u.user_id = a.id
             WHERE a.id = v_uid AND a.email IS NOT NULL;
        END IF;
        IF v_url IS NULL THEN
            v_state := 'no_room';
        ELSE
            INSERT INTO scheduling.presence_events (
                room_id, idempotency_key, action, occurred_at, source, matched_by, user_id, participant_key
            ) VALUES (
                r.id, pg_catalog.format('click:%s:%s', v_uid, pg_catalog.date_trunc('minute', v_now)),
                'join_click', v_now, 'platform', 'session', v_uid, v_uid::text
            )
            ON CONFLICT (room_id, idempotency_key) DO NOTHING;
        END IF;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'state', v_state,
        'role', v_role,
        'opens_at', v_standing -> 'opens_at',
        'closes_at', v_standing -> 'closes_at',
        'provider', r.provider,
        'url', CASE WHEN v_state = 'open' THEN v_url END,
        -- The service reads a fresh host link or makes a personal one with these; they never leave it.
        'register', v_register,
        -- A paid room that registers people approves them itself, so its plain link leads to a form
        -- nobody answers, and the service never falls back on it (Decision #392).
        'link_required', v_personal IS NULL AND r.registration AND v_paid,
        'connection_id', CASE WHEN v_role = 'host' OR v_register IS NOT NULL THEN r.connection_id END,
        'provider_meeting_id', CASE WHEN v_role = 'host' OR v_register IS NOT NULL THEN r.provider_meeting_id END
    );
END;
$$;

-- The lobby at `/meet/rom-…` (Decision #703): where the signed-in caller stands with a room, read
-- with nothing recorded and never with a link (only room_join hands one out), plus what the page
-- joins it to: what the room belongs to, and each party's first sign that they came, their own press
-- of Join or the provider's record of them, keyed by the seat the roster draws them in (an entry's
-- attendee row, and `side` for its host, who may hold no row, or a call's two sides). A refusal
-- carries its state alone, so a stranger learns nothing.
CREATE OR REPLACE FUNCTION scheduling.room_lobby(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r scheduling.rooms;
    v_standing jsonb;
    v_check_ins jsonb;
BEGIN
    SELECT * INTO r FROM scheduling.rooms WHERE slug = p_slug;
    IF NOT FOUND OR auth.uid() IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('state', 'not_party', 'url', NULL);
    END IF;
    v_standing := scheduling.fn_room_standing(r);
    IF v_standing ->> 'state' IN ('not_party', 'replaced') THEN
        RETURN pg_catalog.jsonb_build_object('state', v_standing ->> 'state', 'url', NULL);
    END IF;

    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'attendee_id', s.attendee_id, 'side', s.side, 'at', s.at
           ) ORDER BY s.at)
      INTO v_check_ins
      FROM (
          SELECT seat.attendee_id, seat.side, pg_catalog.min(p.occurred_at) AS at
            FROM scheduling.presence_events p
           CROSS JOIN LATERAL (
               SELECT CASE WHEN r.event_id IS NOT NULL THEN COALESCE(p.attendee_id, (
                          SELECT a.id FROM scheduling.event_attendees a
                           WHERE a.event_id = r.event_id AND a.user_id = p.user_id AND a.archived_at IS NULL
                           ORDER BY a.created_at
                           LIMIT 1
                      )) END AS attendee_id,
                      CASE
                          WHEN r.call_id IS NOT NULL THEN (
                              SELECT CASE p.user_id WHEN c.host_user_id THEN 'host' WHEN c.requester_user_id THEN 'requester' END
                                FROM scheduling.discovery_calls c WHERE c.id = r.call_id
                          )
                          WHEN r.event_id IS NOT NULL THEN (
                              SELECT 'host' FROM scheduling.events e WHERE e.id = r.event_id AND e.created_by = p.user_id
                          )
                      END AS side
           ) seat
           WHERE p.room_id = r.id
             AND p.action IN ('join_click', 'joined')
             AND (seat.attendee_id IS NOT NULL OR seat.side IS NOT NULL)
           GROUP BY seat.attendee_id, seat.side
      ) s;

    RETURN pg_catalog.jsonb_build_object(
        'state', v_standing ->> 'state',
        'url', NULL,
        'role', v_standing ->> 'role',
        'kind', CASE
            WHEN r.session_event_id IS NOT NULL THEN 'sitting'
            WHEN r.call_id IS NOT NULL THEN 'call'
            ELSE 'event'
        END,
        'provider', r.provider,
        'title', v_standing ->> 'title',
        'starts_at', v_standing -> 'starts_at',
        'opens_at', v_standing -> 'opens_at',
        'closes_at', v_standing -> 'closes_at',
        'event_id', r.event_id,
        'call_id', r.call_id,
        'session_event_id', r.session_event_id,
        'check_ins', COALESCE(v_check_ins, '[]'::jsonb)
    );
END;
$$;

-- A person's own way into a room, once the provider has given them one (service role only). A guest
-- is named by their seat. plpgsql, because the index this conflicts on comes later in the build.
CREATE OR REPLACE FUNCTION scheduling.save_room_registrant(
    p_room uuid,
    p_user uuid,
    p_registrant_id text,
    p_join_url text,
    p_attendee uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO scheduling.room_registrants (room_id, user_id, attendee_id, registrant_id, join_url)
    VALUES (p_room, p_user, p_attendee, p_registrant_id, p_join_url)
    ON CONFLICT (room_id, COALESCE(user_id, attendee_id)) DO UPDATE
       SET registrant_id = EXCLUDED.registrant_id, join_url = EXCLUDED.join_url;
END;
$$;

-- The rooms whose provider's own record is due a read: ended a quarter of an hour ago, so the provider
-- has written it, and for three days, tried hourly, because a record can arrive late. Past that a
-- sitting that needed it stays held (ruling R5), which is the point of not stamping a failed read.
CREATE OR REPLACE FUNCTION scheduling.claim_rooms_to_reconcile(p_limit integer DEFAULT 50)
RETURNS TABLE (
    room_id uuid, provider text, connection_id uuid, provider_meeting_id text, title text,
    starts_at timestamptz, ends_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_now timestamptz := pg_catalog.now();
    c record;
BEGIN
    FOR c IN
        SELECT x.id, x.provider, x.connection_id, x.provider_meeting_id, f.o_title, f.o_starts_at, f.o_ends_at
          FROM scheduling.rooms x
         CROSS JOIN LATERAL scheduling.fn_room_facts(x) f
         WHERE x.status = 'ready' AND x.provider <> 'custom' AND x.reconciled_at IS NULL
           AND x.connection_id IS NOT NULL AND x.provider_meeting_id IS NOT NULL
           AND x.updated_at < v_now - interval '1 hour'
           AND f.o_ends_at < v_now - interval '15 minutes'
           AND f.o_ends_at > v_now - interval '3 days'
         ORDER BY f.o_ends_at, x.id
         LIMIT GREATEST(COALESCE(p_limit, 50), 1)
           FOR UPDATE OF x SKIP LOCKED
    LOOP
        room_id := c.id;
        provider := c.provider;
        connection_id := c.connection_id;
        provider_meeting_id := c.provider_meeting_id;
        title := c.o_title;
        starts_at := c.o_starts_at;
        ends_at := c.o_ends_at;
        RETURN NEXT;
    END LOOP;
END;
$$;

-- How that read went. Only a read that worked is stamped: the verdict treats a stamped room as a
-- record that was read, and a room that is not as evidence still missing.
CREATE OR REPLACE FUNCTION scheduling.room_reconciled(p_room uuid, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE scheduling.rooms
       SET reconciled_at = CASE WHEN p_error IS NULL THEN pg_catalog.now() END,
           last_error = pg_catalog.left(p_error, 200)
     WHERE id = p_room;
$$;
-- #endregion

-- #region 7f. Attendance retention (finance-model.md §17; Decision #383, ruling R8)
-- What a sitting's records must outlive. A dispute keeps them as its evidence, and §17's six years is
-- the dispute record's to enforce. A seat's money still held keeps them too, because the sweep reads
-- attendance and a deleted record must never read as no record.
CREATE OR REPLACE FUNCTION scheduling.fn_sitting_evidence_held(p_event uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_event IS NOT NULL AND (
        EXISTS (SELECT 1 FROM finance.disputes d WHERE d.session_event_id = p_event)
        OR EXISTS (
            SELECT 1
              FROM projects.session_events se
              JOIN projects.cohort_memberships cm ON cm.cohort_id = se.cohort_id
              JOIN finance.escrows e ON e.cohort_membership_id = cm.id AND e.status = 'held'
             WHERE se.id = p_event
        )
    );
$$;

-- Records go when their period ends, in both the ledger and its one-row summaries: a person's after
-- presence_retention_days, a participant with no account behind them after
-- presence_unmatched_retention_days.
CREATE OR REPLACE FUNCTION scheduling.fn_prune_presence()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_keep timestamptz := pg_catalog.now() - pg_catalog.make_interval(
        days => projects.fn_session_param('presence_retention_days', 395));
    v_unmatched timestamptz := pg_catalog.now() - pg_catalog.make_interval(
        days => projects.fn_session_param('presence_unmatched_retention_days', 30));
    v_ledger integer;
    v_sittings integer;
    v_calls integer;
BEGIN
    DELETE FROM scheduling.presence_events p
     USING scheduling.rooms r
     WHERE r.id = p.room_id
       AND p.occurred_at < CASE WHEN p.matched_by = 'unmatched' THEN v_unmatched ELSE v_keep END
       AND NOT scheduling.fn_sitting_evidence_held(r.session_event_id);
    GET DIAGNOSTICS v_ledger = ROW_COUNT;

    DELETE FROM projects.session_attendance a
     WHERE a.joined_at < v_keep
       AND NOT scheduling.fn_sitting_evidence_held(a.session_event_id);
    GET DIAGNOSTICS v_sittings = ROW_COUNT;

    DELETE FROM scheduling.call_attendance a WHERE a.joined_at < v_keep;
    GET DIAGNOSTICS v_calls = ROW_COUNT;

    RETURN pg_catalog.jsonb_build_object(
        'ledger', v_ledger, 'session_attendance', v_sittings, 'call_attendance', v_calls);
END;
$$;
-- #endregion

-- #region 7g. Outbound mirrors (Decision #383, ruling R3)
-- A person's Projective events and agreed discovery calls go out to a separate calendar at their
-- provider, one row of scheduling.event_mirrors per copy. Triggers mark a row dirty and the app does
-- the rest: it claims what is dirty, writes or removes the copy and reports back through the doors
-- below. What a copy should say is read at claim time, so a burst of edits is one write. Only
-- service-role doors.

-- Whether an event goes out at all. A busy row read from a provider never does, which is why nothing
-- can loop, and neither does a point in time: a deadline has no span to hold.
CREATE OR REPLACE FUNCTION scheduling.fn_event_goes_out(e scheduling.events)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT e.source_connection_id IS NULL
       AND e.external_sync
       AND e.archived_at IS NULL
       AND COALESCE(e.status, 'confirmed'::scheduling.event_status) <> 'cancelled'::scheduling.event_status
       AND e.kind NOT IN ('availability'::scheduling.event_kind, 'busy'::scheduling.event_kind)
       AND e.ends_at > e.starts_at;
$$;

-- Who holds an event on their calendar: everyone seated who said they are coming, or for an event with
-- no roster its creator and, on a group sitting, its seat-holders.
CREATE OR REPLACE FUNCTION scheduling.fn_event_holders(p_event uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT a.user_id
      FROM scheduling.event_attendees a
     WHERE a.event_id = p_event AND a.user_id IS NOT NULL AND a.archived_at IS NULL
       AND a.response IN ('accepted'::scheduling.rsvp_response, 'tentative'::scheduling.rsvp_response)
    UNION
    SELECT e.created_by
      FROM scheduling.events e
     WHERE e.id = p_event AND e.created_by IS NOT NULL
       AND NOT scheduling.fn_event_has_roster(e.id)
    UNION
    SELECT cm.user_id
      FROM scheduling.events e
      JOIN projects.session_events se ON se.id = e.source_session_event_id
      JOIN projects.cohort_memberships cm ON cm.cohort_id = se.cohort_id
     WHERE e.id = p_event
       AND NOT scheduling.fn_event_has_roster(e.id)
       AND projects.fn_seated_on(se.id, cm.user_id);
$$;

-- Whether a call goes out at all. Only an agreed time does: a request, or a move waiting on its
-- counterparty, holds no copy. A call that took place keeps its copy, as a past event does. One drawn
-- from an events row goes out as that row, so its external_sync is never gone round.
CREATE OR REPLACE FUNCTION scheduling.fn_call_goes_out(dc scheduling.discovery_calls)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT dc.event_id IS NULL
       AND dc.status IN (
           'confirmed'::scheduling.call_status, 'completed'::scheduling.call_status,
           'no_show'::scheduling.call_status
       );
$$;

-- An event changed: mark what copies it has, and open one on every connection that should now hold it.
-- A copy that should no longer exist stays marked, and the job removes it.
CREATE OR REPLACE FUNCTION scheduling.fn_queue_event_mirrors(p_event uuid)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE scheduling.event_mirrors m
       SET dirty_at = pg_catalog.now(), attempts = 0
     WHERE m.event_id = p_event;
    INSERT INTO scheduling.event_mirrors (event_id, connection_id, dirty_at)
    SELECT e.id, c.id, pg_catalog.now()
      FROM scheduling.events e
      JOIN integrations.user_connections c
        ON c.user_id IN (SELECT scheduling.fn_event_holders(e.id))
     WHERE e.id = p_event
       AND scheduling.fn_event_goes_out(e)
       AND c.status IN ('active', 'degraded')
       AND 'calendar'::integrations.provider_kind = ANY (c.granted_kinds)
       AND c.sync_direction IN ('outbound', 'bidirectional')
    ON CONFLICT ON CONSTRAINT uq_event_mirror DO NOTHING;
$$;

-- The same for a call, whose holders are its two parties.
CREATE OR REPLACE FUNCTION scheduling.fn_queue_call_mirrors(p_call uuid)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE scheduling.event_mirrors m
       SET dirty_at = pg_catalog.now(), attempts = 0
     WHERE m.call_id = p_call;
    INSERT INTO scheduling.event_mirrors (call_id, connection_id, dirty_at)
    SELECT dc.id, c.id, pg_catalog.now()
      FROM scheduling.discovery_calls dc
      JOIN integrations.user_connections c ON c.user_id IN (dc.host_user_id, dc.requester_user_id)
     WHERE dc.id = p_call
       AND scheduling.fn_call_goes_out(dc)
       AND c.status IN ('active', 'degraded')
       AND 'calendar'::integrations.provider_kind = ANY (c.granted_kinds)
       AND c.sync_direction IN ('outbound', 'bidirectional')
    ON CONFLICT ON CONSTRAINT uq_call_mirror DO NOTHING;
$$;

-- Queue a connection's owner's upcoming events and calls: a Projective calendar just turned on, or one
-- that has to be made again. Past ones stay out. The candidates are a superset, fn_event_holders decides.
CREATE OR REPLACE FUNCTION scheduling.fn_open_event_mirrors(p_connection uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    c integrations.user_connections;
    v_count integer;
    v_calls integer;
BEGIN
    SELECT * INTO c FROM integrations.user_connections u
     WHERE u.id = p_connection AND u.status IN ('active', 'degraded')
       AND 'calendar'::integrations.provider_kind = ANY (u.granted_kinds)
       AND u.sync_direction IN ('outbound', 'bidirectional');
    IF NOT FOUND THEN
        RETURN 0;
    END IF;
    INSERT INTO scheduling.event_mirrors AS m (event_id, connection_id, dirty_at)
    SELECT e.id, c.id, pg_catalog.now()
      FROM scheduling.events e
     WHERE e.ends_at > pg_catalog.now()
       AND scheduling.fn_event_goes_out(e)
       AND e.id IN (
           SELECT a.event_id FROM scheduling.event_attendees a
            WHERE a.user_id = c.user_id AND a.archived_at IS NULL
           UNION
           SELECT x.id FROM scheduling.events x WHERE x.created_by = c.user_id
           UNION
           SELECT x.id
             FROM projects.cohort_memberships cm
             JOIN projects.session_events se ON se.cohort_id = cm.cohort_id
             JOIN scheduling.events x ON x.source_session_event_id = se.id
            WHERE cm.user_id = c.user_id
       )
       AND c.user_id IN (SELECT scheduling.fn_event_holders(e.id))
    ON CONFLICT ON CONSTRAINT uq_event_mirror DO UPDATE
       SET dirty_at = EXCLUDED.dirty_at, attempts = 0;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    INSERT INTO scheduling.event_mirrors AS m (call_id, connection_id, dirty_at)
    SELECT dc.id, c.id, pg_catalog.now()
      FROM scheduling.discovery_calls dc
     WHERE dc.confirmed_end > pg_catalog.now()
       AND c.user_id IN (dc.host_user_id, dc.requester_user_id)
       AND scheduling.fn_call_goes_out(dc)
    ON CONFLICT ON CONSTRAINT uq_call_mirror DO UPDATE
       SET dirty_at = EXCLUDED.dirty_at, attempts = 0;
    GET DIAGNOSTICS v_calls = ROW_COUNT;
    RETURN v_count + v_calls;
END;
$$;

-- A deleted event opens nothing: it only marks the copies it has, which the job then removes.
CREATE OR REPLACE FUNCTION scheduling.trg_event_mirrors()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        UPDATE scheduling.event_mirrors m
           SET dirty_at = pg_catalog.now(), attempts = 0
         WHERE m.event_id = OLD.id;
        RETURN OLD;
    END IF;
    PERFORM scheduling.fn_queue_event_mirrors(NEW.id);
    RETURN NEW;
END;
$$;

-- The same for a call.
CREATE OR REPLACE FUNCTION scheduling.trg_call_mirrors()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        UPDATE scheduling.event_mirrors m
           SET dirty_at = pg_catalog.now(), attempts = 0
         WHERE m.call_id = OLD.id;
        RETURN OLD;
    END IF;
    PERFORM scheduling.fn_queue_call_mirrors(NEW.id);
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION scheduling.trg_attendee_mirrors()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM scheduling.fn_queue_event_mirrors(COALESCE(NEW.event_id, OLD.event_id));
    RETURN NULL;
END;
$$;

-- A copy carries its room's address, so it follows the room's coming and going.
CREATE OR REPLACE FUNCTION scheduling.trg_room_mirrors()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM scheduling.fn_queue_event_mirrors(e.id)
       FROM scheduling.events e
      WHERE e.id = NEW.event_id OR e.source_session_event_id = NEW.session_event_id;
    IF NEW.call_id IS NOT NULL THEN
        PERFORM scheduling.fn_queue_call_mirrors(NEW.call_id);
    END IF;
    RETURN NULL;
END;
$$;

-- Take the copies due. A run that died leaves its rows claimable again after ten minutes, and no copy
-- goes out twice at once, so a late write cannot land over a newer one. `event` is what the copy should
-- say, and NULL means it should not exist: the event went, was opted out, or its person stopped holding
-- it. An external calendar gets a title, the time and the room's own /meet address, and nothing else:
-- no agenda, no location, no attendees and never a provider's join link. A call's title is the one its
-- room carries at the provider (fn_room_facts), because naming the other party would be an attendee.
CREATE OR REPLACE FUNCTION scheduling.claim_event_mirrors(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_rows jsonb;
BEGIN
    WITH due AS (
        SELECT m.id
          FROM scheduling.event_mirrors m
          JOIN integrations.user_connections c ON c.id = m.connection_id
         WHERE m.dirty_at <= pg_catalog.now()
           AND (m.claimed_at IS NULL OR m.claimed_at < pg_catalog.now() - interval '10 minutes')
           AND c.status IN ('active', 'degraded')
           AND 'calendar'::integrations.provider_kind = ANY (c.granted_kinds)
         ORDER BY m.dirty_at
         LIMIT GREATEST(LEAST(COALESCE(p_limit, 100), 500), 1)
           FOR UPDATE OF m SKIP LOCKED
    ), claimed AS (
        UPDATE scheduling.event_mirrors m
           SET claimed_at = pg_catalog.now()
          FROM due
         WHERE m.id = due.id
        RETURNING m.*
    )
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'mirror_id', x.id,
               'connection_id', x.connection_id,
               'provider_slug', c.provider_slug,
               'calendar_id', c.config ->> 'outbound_calendar_id',
               'external_event_id', x.external_event_id,
               'version', x.version,
               'dirty_at', x.dirty_at,
               'claimed_at', x.claimed_at,
               'event', CASE WHEN e.id IS NOT NULL THEN pg_catalog.jsonb_build_object(
                   'title', CASE WHEN e.is_masked THEN '' ELSE e.title END,
                   'tentative', e.status IS NOT DISTINCT FROM 'tentative'::scheduling.event_status
                       OR e.availability_behavior = 'tentative',
                   'transparent', e.availability_behavior = 'passive',
                   'out_of_office', e.availability_behavior = 'out_of_office',
                   'all_day', e.all_day,
                   'starts_at', e.starts_at,
                   'ends_at', e.ends_at,
                   'start_date', (e.starts_at AT TIME ZONE COALESCE(s.timezone, 'UTC'))::date,
                   'end_date', ((e.ends_at - interval '1 millisecond') AT TIME ZONE COALESCE(s.timezone, 'UTC'))::date + 1,
                   'room_slug', (
                       SELECT r.slug FROM scheduling.rooms r
                        WHERE (r.event_id = e.id OR r.session_event_id = e.source_session_event_id)
                          AND r.status NOT IN ('failed', 'closing', 'closed')
                        LIMIT 1
                   )
               ) WHEN dc.id IS NOT NULL THEN pg_catalog.jsonb_build_object(
                   'title', 'A call on Projective',
                   'tentative', false,
                   'transparent', false,
                   'all_day', false,
                   'starts_at', dc.confirmed_start,
                   'ends_at', dc.confirmed_end,
                   'start_date', (dc.confirmed_start AT TIME ZONE COALESCE(s.timezone, 'UTC'))::date,
                   'end_date', ((dc.confirmed_end - interval '1 millisecond') AT TIME ZONE COALESCE(s.timezone, 'UTC'))::date + 1,
                   'room_slug', (
                       SELECT r.slug FROM scheduling.rooms r
                        WHERE r.call_id = dc.id AND r.status NOT IN ('failed', 'closing', 'closed')
                   )
               ) END
           )), '[]'::jsonb)
      INTO v_rows
      FROM claimed x
      JOIN integrations.user_connections c ON c.id = x.connection_id
      LEFT JOIN scheduling.events e
        ON e.id = x.event_id
       AND scheduling.fn_event_goes_out(e)
       AND c.sync_direction IN ('outbound', 'bidirectional')
       AND c.user_id IN (SELECT scheduling.fn_event_holders(e.id))
      LEFT JOIN scheduling.discovery_calls dc
        ON dc.id = x.call_id
       AND scheduling.fn_call_goes_out(dc)
       AND c.sync_direction IN ('outbound', 'bidirectional')
       AND c.user_id IN (dc.host_user_id, dc.requester_user_id)
      LEFT JOIN scheduling.schedules s ON s.id = COALESCE(e.schedule_id, dc.host_schedule_id);
    RETURN v_rows;
END;
$$;

-- What the provider answered, for a claim still held. p_external_event_id NULL means the copy is gone,
-- and so is the row, unless the event changed while the call was out: it then stays dirty and the next
-- run starts a new copy. p_dirty_at is the stamp the claim read, so the same goes for a write.
CREATE OR REPLACE FUNCTION scheduling.finish_event_mirror(
    p_mirror uuid,
    p_claimed_at timestamptz,
    p_dirty_at timestamptz,
    p_external_event_id text DEFAULT NULL,
    p_version text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_external_event_id IS NULL THEN
        DELETE FROM scheduling.event_mirrors m
         WHERE m.id = p_mirror AND m.claimed_at = p_claimed_at AND m.dirty_at = p_dirty_at;
        IF FOUND THEN
            RETURN;
        END IF;
    END IF;
    UPDATE scheduling.event_mirrors m
       SET external_event_id = p_external_event_id,
           version = p_version,
           dirty_at = CASE WHEN m.dirty_at = p_dirty_at THEN NULL ELSE m.dirty_at END,
           claimed_at = NULL,
           attempts = 0,
           last_error = NULL
     WHERE m.id = p_mirror AND m.claimed_at = p_claimed_at;
END;
$$;

-- A write the provider refused: back off, doubling from five minutes, and after eight tries stop until
-- the event next changes. p_error carries a provider's status and nothing else.
CREATE OR REPLACE FUNCTION scheduling.fail_event_mirror(
    p_mirror uuid,
    p_claimed_at timestamptz,
    p_error text
)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE scheduling.event_mirrors m
       SET attempts = m.attempts + 1,
           last_error = pg_catalog.left(p_error, 200),
           claimed_at = NULL,
           dirty_at = CASE WHEN m.attempts + 1 >= 8 THEN NULL
                           ELSE pg_catalog.now() + pg_catalog.make_interval(mins => 5 * (1 << m.attempts)) END
     WHERE m.id = p_mirror AND m.claimed_at = p_claimed_at;
$$;
-- #endregion

-- #region 9. scheduling.save_owner_availability — the owner's Availability editor, in one call
-- The profile owner's Availability surface (`/[handle]/edit/availability`) writes three tables — the
-- schedule (timezone + published), its weekly bands, and the discovery-call settings — and they
-- must land together: a timezone saved without the bands it is expressed in re-times every band.
-- So this is ONE function call, which is one transaction.
--
-- SECURITY INVOKER on purpose. The existing policies ("Manage own schedule", "Manage availability
-- rules", "Manage call settings") already decide who may write, via scheduling.fn_owner_manages;
-- this adds atomicity, not authority. The explicit fn_owner_manages check up front only turns a
-- silent zero-row write into a named refusal.
--
-- An individual's schedule is `owner_type = 'user'` — ONE schedule per human, whatever their
-- freelancer flag — so turning freelancer on or off can never strand a second calendar.
--
-- `rules` REPLACES the weekly bands, and only the default template's mirror sends it (Decision
-- #408): every band is working hours, with the price a paid call starting in it costs, or none, and
-- the colour its rule is drawn in (`color_token`: a swatch name, or a picked `#rrggbb` stored
-- lower-case, Decisions #698 and #701), or none.
-- Overlapping bands on the same weekday are refused rather than merged: the mirror never makes one,
-- so receiving one means the request did not come from it. Bands that touch stay apart where their
-- prices differ. `call` is optional; absent leaves the call settings as they are.
-- The call settings' upsert assigns from the row variable `v_cs`, never from `EXCLUDED`: reading
-- `EXCLUDED.<col>` needs SELECT on that column, and `authenticated` is deliberately not granted the
-- anti-abuse columns (courtesy_max_per_week, courtesy_cooldown_days, auto_confirm — 00002520), so an
-- `EXCLUDED` upsert refused every owner's save with 42501.
-- Errors are SQLSTATE 22023 with `<field>: <reason>` messages, like org.save_profile. Switching paid calls
-- on for a host who cannot be paid is refused PK403 by the call_settings trigger (§9b, Decision #337,
-- ruling M4).
CREATE OR REPLACE FUNCTION scheduling.save_owner_availability (
    p_owner_type scheduling.owner_type,
    p_owner_id uuid,
    p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_payload jsonb := COALESCE(p_payload, '{}'::jsonb);
    v_tz text := NULLIF(btrim(COALESCE(p_payload ->> 'timezone', '')), '');
    v_schedule uuid;
    v_rule jsonb;
    v_call jsonb := p_payload -> 'call';
    v_cs scheduling.call_settings%ROWTYPE;
    v_i integer := 0;
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in to edit availability';
    END IF;
    IF NOT scheduling.fn_owner_manages (p_owner_type, p_owner_id) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'owner: you cannot edit this schedule';
    END IF;
    IF v_tz IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = v_tz) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'timezone: choose a time zone';
    END IF;

    INSERT INTO scheduling.schedules AS s (owner_type, owner_id, timezone, is_published)
    VALUES (p_owner_type, p_owner_id, v_tz, COALESCE((v_payload ->> 'published')::boolean, false))
    ON CONFLICT (owner_type, owner_id) DO UPDATE SET
        timezone = EXCLUDED.timezone,
        is_published = EXCLUDED.is_published,
        updated_at = now()
    RETURNING s.id INTO v_schedule;

    IF v_payload ? 'rules' THEN
        IF jsonb_typeof(v_payload -> 'rules') <> 'array' OR jsonb_array_length(v_payload -> 'rules') > 42 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'rules: up to six bands per day';
        END IF;
        DELETE FROM scheduling.availability_rules r WHERE r.schedule_id = v_schedule;
        FOR v_rule IN SELECT * FROM jsonb_array_elements(v_payload -> 'rules') LOOP
            IF COALESCE(v_rule ->> 'weekday', '') !~ '^[0-6]$'
               OR COALESCE(v_rule ->> 'start_minute', '') !~ '^[0-9]{1,4}$'
               OR COALESCE(v_rule ->> 'end_minute', '') !~ '^[0-9]{1,4}$'
               OR (v_rule ->> 'start_minute')::integer > 1439
               OR (v_rule ->> 'end_minute')::integer > 1440
               OR (v_rule ->> 'end_minute')::integer <= (v_rule ->> 'start_minute')::integer THEN
                RAISE EXCEPTION USING ERRCODE = '22023',
                    MESSAGE = format('rules.%s: a band needs a day and an end after its start', v_i);
            END IF;
            IF COALESCE(v_rule ->> 'kind', 'working_hours') <> 'working_hours' THEN
                RAISE EXCEPTION USING ERRCODE = '22023',
                    MESSAGE = format('rules.%s.kind: every band is working hours', v_i);
            END IF;
            IF (NULLIF(v_rule ->> 'fee_amount_minor', '') IS NULL) <> (NULLIF(v_rule ->> 'fee_currency', '') IS NULL)
               OR COALESCE(NULLIF(v_rule ->> 'fee_amount_minor', ''), '1') !~ '^[1-9][0-9]{0,14}$'
               OR COALESCE(NULLIF(v_rule ->> 'fee_currency', ''), 'GBP') !~ '^[A-Za-z]{3}$' THEN
                RAISE EXCEPTION USING ERRCODE = '22023',
                    MESSAGE = format('rules.%s.fee_amount_minor: a price is a whole number of minor units above 0, with its currency', v_i);
            END IF;
            IF COALESCE(NULLIF(v_rule ->> 'color_token', ''), '--swatch-default') !~ '^--[a-z][a-z0-9-]{0,58}$'
               AND (v_rule ->> 'color_token') !~* '^#[0-9a-f]{6}$' THEN
                RAISE EXCEPTION USING ERRCODE = '22023',
                    MESSAGE = format('rules.%s.color_token: a colour is a swatch name or a #rrggbb colour', v_i);
            END IF;
            INSERT INTO scheduling.availability_rules (
                schedule_id, kind, weekday, start_minute, end_minute, fee_amount_minor, fee_currency,
                color_token
            )
            VALUES (
                v_schedule,
                'working_hours'::scheduling.availability_kind,
                (v_rule ->> 'weekday')::smallint,
                (v_rule ->> 'start_minute')::integer,
                (v_rule ->> 'end_minute')::integer,
                NULLIF(v_rule ->> 'fee_amount_minor', '')::bigint,
                upper(NULLIF(v_rule ->> 'fee_currency', '')),
                lower(NULLIF(v_rule ->> 'color_token', ''))
            );
            v_i := v_i + 1;
        END LOOP;

        IF EXISTS (
            SELECT 1
            FROM scheduling.availability_rules a
            JOIN scheduling.availability_rules b
              ON b.schedule_id = a.schedule_id AND b.kind = a.kind AND b.weekday = a.weekday
             AND b.id <> a.id
             AND a.start_minute < b.end_minute AND b.start_minute < a.end_minute
            WHERE a.schedule_id = v_schedule
        ) THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'rules: two bands on the same day overlap';
        END IF;
    END IF;

    IF v_call IS NOT NULL AND jsonb_typeof(v_call) = 'object' THEN
        v_cs.accepts_calls := COALESCE((v_call ->> 'accepts_calls')::boolean, false);
        v_cs.courtesy_enabled := COALESCE((v_call ->> 'courtesy_enabled')::boolean, false);
        v_cs.courtesy_duration_minutes := COALESCE((v_call ->> 'courtesy_duration_minutes')::integer, 15);
        v_cs.courtesy_max_per_week := COALESCE((v_call ->> 'courtesy_max_per_week')::integer, 0);
        v_cs.courtesy_cooldown_days := COALESCE((v_call ->> 'courtesy_cooldown_days')::integer, 0);
        v_cs.paid_enabled := COALESCE((v_call ->> 'paid_enabled')::boolean, false);
        v_cs.paid_duration_minutes := COALESCE((v_call ->> 'paid_duration_minutes')::integer, 30);
        v_cs.fee_amount_minor := NULLIF(v_call ->> 'fee_amount_minor', '')::bigint;
        v_cs.fee_currency := upper(NULLIF(v_call ->> 'fee_currency', ''));
        v_cs.buffer_before_minutes := COALESCE((v_call ->> 'buffer_before_minutes')::integer, 0);
        v_cs.buffer_after_minutes := COALESCE((v_call ->> 'buffer_after_minutes')::integer, 10);
        v_cs.min_notice_minutes := COALESCE((v_call ->> 'min_notice_minutes')::integer, 720);
        v_cs.max_advance_days := COALESCE((v_call ->> 'max_advance_days')::integer, 60);
        v_cs.auto_confirm := COALESCE((v_call ->> 'auto_confirm')::boolean, false);
        v_cs.agenda_required := COALESCE((v_call ->> 'agenda_required')::boolean, true);

        INSERT INTO scheduling.call_settings AS c (
            schedule_id, accepts_calls, courtesy_enabled, courtesy_duration_minutes, courtesy_max_per_week,
            courtesy_cooldown_days, paid_enabled, paid_duration_minutes, fee_amount_minor, fee_currency,
            buffer_before_minutes, buffer_after_minutes, min_notice_minutes, max_advance_days,
            auto_confirm, agenda_required
        ) VALUES (
            v_schedule, v_cs.accepts_calls, v_cs.courtesy_enabled, v_cs.courtesy_duration_minutes,
            v_cs.courtesy_max_per_week, v_cs.courtesy_cooldown_days, v_cs.paid_enabled,
            v_cs.paid_duration_minutes, v_cs.fee_amount_minor, v_cs.fee_currency,
            v_cs.buffer_before_minutes, v_cs.buffer_after_minutes, v_cs.min_notice_minutes,
            v_cs.max_advance_days, v_cs.auto_confirm, v_cs.agenda_required
        )
        ON CONFLICT (schedule_id) DO UPDATE SET
            accepts_calls = v_cs.accepts_calls,
            courtesy_enabled = v_cs.courtesy_enabled,
            courtesy_duration_minutes = v_cs.courtesy_duration_minutes,
            courtesy_max_per_week = v_cs.courtesy_max_per_week,
            courtesy_cooldown_days = v_cs.courtesy_cooldown_days,
            paid_enabled = v_cs.paid_enabled,
            paid_duration_minutes = v_cs.paid_duration_minutes,
            fee_amount_minor = v_cs.fee_amount_minor,
            fee_currency = v_cs.fee_currency,
            buffer_before_minutes = v_cs.buffer_before_minutes,
            buffer_after_minutes = v_cs.buffer_after_minutes,
            min_notice_minutes = v_cs.min_notice_minutes,
            max_advance_days = v_cs.max_advance_days,
            auto_confirm = v_cs.auto_confirm,
            agenda_required = v_cs.agenda_required,
            updated_at = now();
    END IF;

    RETURN jsonb_build_object('ok', true, 'schedule_id', v_schedule);
END;
$$;
-- #endregion

-- #region 9b. Paid calls need a payout-ready host (Decision #337, ruling M4)
-- Switching paid calls on (`paid_enabled` false → true, or a new row born with it on) needs the
-- schedule's owner to pass finance.fn_assert_payout_ready: a person's schedule (`user`, `freelancer`)
-- for that person, a team's for every shareholder. A business or enterprise schedule names no earner
-- here; where its paid calls' money lands is SCH-WP6's. On the table rather than in
-- scheduling.save_owner_availability, because the "Manage call settings" policy lets the owner write the
-- row directly too. Keeping paid calls on, or switching them off, is never refused. An
-- `INSERT … ON CONFLICT DO UPDATE` (the editor's upsert) fires the BEFORE INSERT for the proposed row
-- first, so a row whose paid calls are already on passes there and is judged as the UPDATE it becomes.
-- PK403 `payout_not_ready:` with HINT `self` (the owner) or `team`.
CREATE OR REPLACE FUNCTION scheduling.trg_call_settings_paid_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_schedule scheduling.schedules;
BEGIN
    IF NOT NEW.paid_enabled THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.paid_enabled THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' AND EXISTS (
        SELECT 1 FROM scheduling.call_settings c WHERE c.schedule_id = NEW.schedule_id AND c.paid_enabled
    ) THEN
        RETURN NEW;
    END IF;
    SELECT * INTO v_schedule FROM scheduling.schedules WHERE id = NEW.schedule_id;
    IF v_schedule.owner_type IN ('user'::scheduling.owner_type, 'freelancer'::scheduling.owner_type) THEN
        PERFORM finance.fn_assert_payout_ready('freelancer', v_schedule.owner_id);
    ELSIF v_schedule.owner_type = 'team'::scheduling.owner_type THEN
        PERFORM finance.fn_assert_payout_ready('team', v_schedule.owner_id);
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region 10. Availability presets & recurrence (Decision #217)
-- Named rule sets under the owner's schedule (00000022). The TypeScript evaluator
-- (@projective/types/scheduling evaluate.ts) is the only thing that knows what a rule MEANS; nothing
-- here parses an RRULE. The database stores the rules, stores the spans the service compiled from
-- them, and lets the booking gate read those spans (fn_band_covers, §2).

-- The schedule a preset / a rule belongs to. SECURITY DEFINER so the policies on rules, bands and
-- occurrences can hand fn_can_manage_schedule / fn_can_view_schedule a parent the caller may not
-- be able to read itself (00002015).
CREATE OR REPLACE FUNCTION scheduling.fn_preset_schedule(p_preset uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p.schedule_id FROM scheduling.availability_presets p WHERE p.id = p_preset;
$$;

CREATE OR REPLACE FUNCTION scheduling.fn_rule_schedule(p_rule uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p.schedule_id
      FROM scheduling.recurrence_rules r
      JOIN scheduling.availability_presets p ON p.id = r.preset_id
     WHERE r.id = p_rule;
$$;

-- Is this the schedule a blueprint with this owner books into — its team's when team-owned, else
-- its seller's own (an individual's `user` or `freelancer` schedule)? Takes the owner columns rather
-- than a blueprint id so a BEFORE trigger can ask about the row being written.
CREATE OR REPLACE FUNCTION scheduling.fn_is_owner_schedule(
    p_schedule uuid, p_owner_team uuid, p_owner_person uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM scheduling.schedules s
         WHERE s.id = p_schedule
           AND (
               (p_owner_team IS NOT NULL
                AND s.owner_type = 'team'::scheduling.owner_type AND s.owner_id = p_owner_team)
               OR (p_owner_team IS NULL
                   AND s.owner_type IN ('user'::scheduling.owner_type, 'freelancer'::scheduling.owner_type)
                   AND s.owner_id = p_owner_person)
           )
    );
$$;

-- The preset a blueprint's bookings are judged against: its bound preset, else its owner schedule's
-- default, else NULL (no preset — the weekly bands decide). An archived preset never answers, so a
-- binding that outlived its preset falls back to the default exactly as a NULL binding does. Between
-- an individual's two possible schedules the `freelancer` one wins, as in
-- projects.fn_session_host_schedule.
CREATE OR REPLACE FUNCTION scheduling.fn_preset_for_blueprint(p_blueprint uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        (SELECT p.id
           FROM marketplace.service_blueprints b
           JOIN scheduling.availability_presets p ON p.id = b.availability_preset_id
          WHERE b.id = p_blueprint
            AND p.archived_at IS NULL),
        (SELECT p.id
           FROM marketplace.service_blueprints b
           JOIN scheduling.schedules s
             ON scheduling.fn_is_owner_schedule (s.id, b.owner_team_id, b.freelancer_profile_id)
           JOIN scheduling.availability_presets p
             ON p.schedule_id = s.id AND p.is_default AND p.archived_at IS NULL
          WHERE b.id = p_blueprint
          ORDER BY (s.owner_type = 'freelancer'::scheduling.owner_type) DESC
          LIMIT 1)
    );
$$;

-- Is the whole span inside ONE compiled occurrence of that layer? Says nothing about whether the
-- preset was compiled over the span — fn_band_covers asks that first.
CREATE OR REPLACE FUNCTION scheduling.fn_occurrence_covers(
    p_preset uuid,
    p_kind scheduling.availability_kind,
    p_from timestamptz,
    p_to timestamptz
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM scheduling.availability_occurrences o
         WHERE o.preset_id = p_preset
           AND o.kind = p_kind
           AND o.starts_at <= p_from
           AND o.ends_at >= p_to
    );
$$;

-- BEFORE INSERT OR UPDATE on availability_presets. Two rules the table cannot state:
--   * a restricted (13–17) caller, or a minor's own schedule, holds no preset — the same
--     org.fn_is_minor predicate trg_schedule_age_gate uses (Decision #208). This is how
--     save_availability_preset (an invoker) refuses a minor, and it holds for a direct table write too;
--   * a service fork names a blueprint sold from this schedule.
-- SECURITY DEFINER: org.fn_is_minor reads a stored date of birth and is service-role only.
CREATE OR REPLACE FUNCTION scheduling.trg_preset_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_type scheduling.owner_type;
    v_owner uuid;
BEGIN
    SELECT s.owner_type, s.owner_id INTO v_type, v_owner
      FROM scheduling.schedules s WHERE s.id = NEW.schedule_id;
    IF org.fn_is_minor(auth.uid())
       OR (v_type IN ('user'::scheduling.owner_type, 'freelancer'::scheduling.owner_type) AND org.fn_is_minor(v_owner)) THEN
        RAISE EXCEPTION 'scheduling: availability presets unlock at 18' USING ERRCODE = 'PM403';
    END IF;
    IF NEW.blueprint_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
          FROM marketplace.service_blueprints b
         WHERE b.id = NEW.blueprint_id
           AND scheduling.fn_is_owner_schedule (NEW.schedule_id, b.owner_team_id, b.freelancer_profile_id)
    ) THEN
        RAISE EXCEPTION 'blueprint_id: that service is not sold from this schedule' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

-- BEFORE INSERT OR UPDATE OF availability_preset_id, owner_team_id, freelancer_profile_id on
-- marketplace.service_blueprints (the CHECK half of the FK in 00000031): a bound preset is live, sits
-- on the blueprint owner's schedule, and — when it is a service fork — is THIS blueprint's fork. A
-- dangling id is left to the FK itself.
CREATE OR REPLACE FUNCTION scheduling.trg_blueprint_preset_binding()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_preset scheduling.availability_presets;
BEGIN
    IF NEW.availability_preset_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT * INTO v_preset FROM scheduling.availability_presets p WHERE p.id = NEW.availability_preset_id;
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;
    IF v_preset.archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'availability_preset_id: that preset is archived' USING ERRCODE = '23514';
    END IF;
    IF NOT scheduling.fn_is_owner_schedule (v_preset.schedule_id, NEW.owner_team_id, NEW.freelancer_profile_id) THEN
        RAISE EXCEPTION 'availability_preset_id: that preset belongs to another schedule' USING ERRCODE = '23514';
    END IF;
    IF v_preset.scope = 'service'::scheduling.preset_scope AND v_preset.blueprint_id IS DISTINCT FROM NEW.id THEN
        RAISE EXCEPTION 'availability_preset_id: that preset is another service''s' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

-- AFTER a write to recurrence_rules / recurrence_rule_bands, or AFTER UPDATE OF timezone on
-- schedules: the compiled spans no longer describe the rules (or the zone they were placed in), so
-- the preset is marked not compiled and the gate falls back to the weekly bands until the service
-- recompiles. Definer: compiled_from / compiled_through carry no client UPDATE grant (00002520).
CREATE OR REPLACE FUNCTION scheduling.trg_invalidate_preset_compilation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_preset uuid;
BEGIN
    IF TG_TABLE_NAME = 'schedules' THEN
        UPDATE scheduling.availability_presets p
           SET compiled_from = NULL, compiled_through = NULL
         WHERE p.schedule_id = NEW.id AND p.compiled_through IS NOT NULL;
        RETURN NULL;
    END IF;

    IF TG_TABLE_NAME = 'recurrence_rules' THEN
        v_preset := CASE WHEN TG_OP = 'DELETE' THEN OLD.preset_id ELSE NEW.preset_id END;
    ELSE
        SELECT r.preset_id INTO v_preset
          FROM scheduling.recurrence_rules r
         WHERE r.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.rule_id ELSE NEW.rule_id END;
    END IF;

    UPDATE scheduling.availability_presets p
       SET compiled_from = NULL, compiled_through = NULL
     WHERE p.id = v_preset AND p.compiled_through IS NOT NULL;
    RETURN NULL;
END;
$$;

-- scheduling.save_availability_preset — the preset editor's one write, in one transaction.
--
-- SECURITY INVOKER, like save_owner_availability: the preset, rule and band policies
-- (fn_can_manage_schedule, 00002015) decide who may write; the explicit check up front turns a silent
-- zero-row write into a named refusal. A restricted caller is refused by trg_preset_guard (PM403) on
-- the preset write, before any rule is touched.
--
-- Payload (snake_case, mapped from @projective/types/scheduling SavePresetInputSchema by the service):
--   { id?, name, description?, is_default?, scope?, blueprint_id?, rules: [{ id?, kind?, effect,
--     rrule, starts_on, ends_on?, priority?, unless_weekdays?, label?, is_active?,
--     fee_amount_minor?, fee_currency?, color_token?, bands: [{ start_minute, end_minute }] }] }
-- `kind` is working hours or absent: availability is one layer (Decision #408). A rule's price
-- overrides call_settings' fee for a paid call inside its bands; its colour is a swatch token or a picked
-- `#rrggbb`, stored lower-case (Decision #701).
-- `id` absent creates; present updates that live preset, which keeps its scope and service. `rules`
-- REPLACES the preset's rules and bands (a rule's uuid `id` is kept, anything else is minted). Only
-- the RRULE's shape is checked — at most 400 characters, starting `FREQ=`; the TypeScript parser
-- re-validated it before the call and is the authority on its meaning (Decision #217 (d)).
--
-- The single default: saving with `is_default` moves the default here; a library preset saved onto a
-- schedule with no default becomes it. A default is moved, never cleared — saving the default with
-- `is_default: false` leaves it the default.
--
-- Errors are SQLSTATE 42501 for the caller and 22023 with `<field>: <reason>` for the input.
CREATE OR REPLACE FUNCTION scheduling.save_availability_preset(p_schedule uuid, p_preset jsonb)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
    v_date_re constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
    v_in jsonb := COALESCE(p_preset, '{}'::jsonb);
    v_id uuid;
    v_name text := btrim(COALESCE(p_preset ->> 'name', ''));
    v_description text := COALESCE(p_preset ->> 'description', '');
    v_scope text := COALESCE(NULLIF(p_preset ->> 'scope', ''), 'library');
    v_blueprint_text text := NULLIF(p_preset ->> 'blueprint_id', '');
    v_blueprint uuid;
    v_default boolean;
    v_rules jsonb := COALESCE(p_preset -> 'rules', '[]'::jsonb);
    v_existing scheduling.availability_presets;
    v_rule jsonb;
    v_band jsonb;
    v_rule_id uuid;
    v_starts date;
    v_ends date;
    v_bands jsonb;
    v_unless smallint[];
    v_i integer := 0;
    v_j integer;
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in to edit availability';
    END IF;
    IF NOT scheduling.fn_can_manage_schedule (p_schedule) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'schedule: you cannot edit this schedule';
    END IF;

    -- #region Validate the preset
    IF jsonb_typeof(v_in) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'preset: expected an object';
    END IF;
    IF char_length(v_name) NOT BETWEEN 1 AND 60 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'name: give the preset a name of up to 60 characters';
    END IF;
    IF char_length(v_description) > 200 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'description: up to 200 characters';
    END IF;
    IF v_scope NOT IN ('library', 'service') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'scope: library or service';
    END IF;
    IF (v_scope = 'service') <> (v_blueprint_text IS NOT NULL)
       OR (v_blueprint_text IS NOT NULL AND v_blueprint_text !~ v_uuid_re) THEN
        RAISE EXCEPTION USING ERRCODE = '22023',
            MESSAGE = 'blueprint_id: a service preset belongs to exactly one service; a library preset to none';
    END IF;
    v_blueprint := v_blueprint_text::uuid;
    IF COALESCE(p_preset ->> 'is_default', 'false') NOT IN ('true', 'false') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'is_default: true or false';
    END IF;
    v_default := (COALESCE(p_preset ->> 'is_default', 'false'))::boolean;
    IF v_default AND v_scope <> 'library' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'is_default: only a library preset can be the default';
    END IF;
    IF jsonb_typeof(v_rules) <> 'array' OR jsonb_array_length(v_rules) > 64 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'rules: up to 64 rules';
    END IF;
    IF NULLIF(v_in ->> 'id', '') IS NOT NULL THEN
        IF (v_in ->> 'id') !~ v_uuid_re THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'id: not a preset id';
        END IF;
        v_id := (v_in ->> 'id')::uuid;
    END IF;
    IF v_scope = 'library' AND EXISTS (
        SELECT 1
          FROM scheduling.availability_presets p
         WHERE p.schedule_id = p_schedule
           AND p.scope = 'library'::scheduling.preset_scope
           AND p.archived_at IS NULL
           AND lower(p.name) = lower(v_name)
           AND p.id IS DISTINCT FROM v_id
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'name: another preset in this library has that name';
    END IF;
    -- #endregion

    -- #region Write the preset
    IF v_id IS NOT NULL THEN
        SELECT * INTO v_existing
          FROM scheduling.availability_presets p
         WHERE p.id = v_id AND p.schedule_id = p_schedule
           FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'id: that preset is not on this schedule';
        END IF;
        IF v_existing.archived_at IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'id: that preset is archived';
        END IF;
        IF v_existing.scope::text <> v_scope OR v_existing.blueprint_id IS DISTINCT FROM v_blueprint THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'scope: a saved preset keeps its scope and service';
        END IF;
        UPDATE scheduling.availability_presets p
           SET name = v_name, description = v_description
         WHERE p.id = v_existing.id
        RETURNING p.id INTO v_id;
    ELSE
        INSERT INTO scheduling.availability_presets (schedule_id, scope, blueprint_id, name, description)
        VALUES (p_schedule, v_scope::scheduling.preset_scope, v_blueprint, v_name, v_description)
        RETURNING id INTO v_id;
    END IF;

    IF v_default THEN
        UPDATE scheduling.availability_presets p
           SET is_default = false
         WHERE p.schedule_id = p_schedule AND p.is_default AND p.id <> v_id;
        UPDATE scheduling.availability_presets p SET is_default = true WHERE p.id = v_id AND NOT p.is_default;
    ELSIF v_scope = 'library' AND NOT EXISTS (
        SELECT 1 FROM scheduling.availability_presets p
         WHERE p.schedule_id = p_schedule AND p.is_default AND p.archived_at IS NULL
    ) THEN
        UPDATE scheduling.availability_presets p SET is_default = true WHERE p.id = v_id;
    END IF;
    -- #endregion

    -- #region Replace the rules
    DELETE FROM scheduling.recurrence_rules r WHERE r.preset_id = v_id;

    FOR v_rule IN SELECT value FROM jsonb_array_elements(v_rules) LOOP
        IF jsonb_typeof(v_rule) <> 'object'
           OR COALESCE(v_rule ->> 'effect', '') NOT IN ('add', 'replace', 'subtract') THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s: a rule needs an effect', v_i);
        END IF;
        IF COALESCE(v_rule ->> 'kind', 'working_hours') <> 'working_hours' THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.kind: every rule is working hours', v_i);
        END IF;
        IF char_length(COALESCE(v_rule ->> 'rrule', '')) > 400 OR COALESCE(v_rule ->> 'rrule', '') !~ '^FREQ=' THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.rrule: a recurrence starts with FREQ= and is at most 400 characters', v_i);
        END IF;
        IF COALESCE(v_rule ->> 'starts_on', '') !~ v_date_re
           OR (NULLIF(v_rule ->> 'ends_on', '') IS NOT NULL AND (v_rule ->> 'ends_on') !~ v_date_re) THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.starts_on: dates are YYYY-MM-DD', v_i);
        END IF;
        v_starts := (v_rule ->> 'starts_on')::date;
        v_ends := NULLIF(v_rule ->> 'ends_on', '')::date;
        IF v_ends IS NOT NULL AND v_ends < v_starts THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.ends_on: a rule ends on or after it starts', v_i);
        END IF;
        IF COALESCE(v_rule ->> 'priority', '50') !~ '^[0-9]{1,2}$' THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.priority: 0 to 99', v_i);
        END IF;
        IF char_length(COALESCE(v_rule ->> 'label', '')) > 80 THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.label: up to 80 characters', v_i);
        END IF;
        IF COALESCE(v_rule ->> 'is_active', 'true') NOT IN ('true', 'false') THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.is_active: true or false', v_i);
        END IF;
        IF jsonb_typeof(COALESCE(v_rule -> 'unless_weekdays', '[]'::jsonb)) <> 'array'
           OR jsonb_array_length(COALESCE(v_rule -> 'unless_weekdays', '[]'::jsonb)) > 6
           OR EXISTS (
               SELECT 1 FROM jsonb_array_elements_text(COALESCE(v_rule -> 'unless_weekdays', '[]'::jsonb)) d
                WHERE d !~ '^[0-6]$'
           ) THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.unless_weekdays: up to six weekdays, 0 (Sunday) to 6', v_i);
        END IF;
        SELECT COALESCE(array_agg(d::smallint ORDER BY d::smallint), '{}')
          INTO v_unless
          FROM (SELECT DISTINCT d FROM jsonb_array_elements_text(COALESCE(v_rule -> 'unless_weekdays', '[]'::jsonb)) d) x;
        IF (NULLIF(v_rule ->> 'fee_amount_minor', '') IS NULL) <> (NULLIF(v_rule ->> 'fee_currency', '') IS NULL)
           OR COALESCE(NULLIF(v_rule ->> 'fee_amount_minor', ''), '1') !~ '^[1-9][0-9]{0,14}$'
           OR COALESCE(NULLIF(v_rule ->> 'fee_currency', ''), 'GBP') !~ '^[A-Za-z]{3}$' THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.fee_amount_minor: a price is a whole number of minor units above 0, with its currency', v_i);
        END IF;
        IF v_rule ->> 'effect' = 'subtract' AND NULLIF(v_rule ->> 'fee_amount_minor', '') IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.fee_amount_minor: a rule that removes hours has no price', v_i);
        END IF;
        IF NULLIF(v_rule ->> 'color_token', '') IS NOT NULL
           AND (v_rule ->> 'color_token') !~ '^--[a-z][a-z0-9-]{0,58}$'
           AND (v_rule ->> 'color_token') !~* '^#[0-9a-f]{6}$' THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.color_token: a colour is a token name such as --swatch-blue, or #rrggbb', v_i);
        END IF;

        v_bands := COALESCE(v_rule -> 'bands', '[]'::jsonb);
        IF jsonb_typeof(v_bands) <> 'array' OR jsonb_array_length(v_bands) > 6 THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = format('rules.%s.bands: up to six bands per rule', v_i);
        END IF;

        v_rule_id := CASE WHEN COALESCE(v_rule ->> 'id', '') ~ v_uuid_re THEN (v_rule ->> 'id')::uuid END;
        INSERT INTO scheduling.recurrence_rules (
            id, preset_id, kind, effect, rrule, starts_on, ends_on, priority, unless_weekdays, label,
            is_active, position, fee_amount_minor, fee_currency, color_token
        ) VALUES (
            COALESCE(v_rule_id, gen_random_uuid()),
            v_id,
            'working_hours'::scheduling.availability_kind,
            (v_rule ->> 'effect')::scheduling.rule_effect,
            v_rule ->> 'rrule',
            v_starts,
            v_ends,
            COALESCE(v_rule ->> 'priority', '50')::smallint,
            v_unless,
            COALESCE(v_rule ->> 'label', ''),
            COALESCE(v_rule ->> 'is_active', 'true')::boolean,
            v_i,
            NULLIF(v_rule ->> 'fee_amount_minor', '')::bigint,
            upper(NULLIF(v_rule ->> 'fee_currency', '')),
            lower(NULLIF(v_rule ->> 'color_token', ''))
        )
        RETURNING id INTO v_rule_id;

        v_j := 0;
        FOR v_band IN SELECT value FROM jsonb_array_elements(v_bands) LOOP
            IF COALESCE(v_band ->> 'start_minute', '') !~ '^[0-9]{1,4}$'
               OR COALESCE(v_band ->> 'end_minute', '') !~ '^[0-9]{1,4}$'
               OR (v_band ->> 'start_minute')::integer > 1439
               OR (v_band ->> 'end_minute')::integer > 1440
               OR (v_band ->> 'end_minute')::integer <= (v_band ->> 'start_minute')::integer THEN
                RAISE EXCEPTION USING ERRCODE = '22023',
                    MESSAGE = format('rules.%s.bands.%s: a band ends after it starts, within one day', v_i, v_j);
            END IF;
            INSERT INTO scheduling.recurrence_rule_bands (rule_id, position, start_minute, end_minute)
            VALUES (v_rule_id, v_j, (v_band ->> 'start_minute')::integer, (v_band ->> 'end_minute')::integer);
            v_j := v_j + 1;
        END LOOP;

        v_i := v_i + 1;
    END LOOP;
    -- #endregion

    RETURN v_id;
END;
$$;

-- scheduling.archive_availability_preset — presets are archived, never deleted. Every blueprint bound
-- to the preset is unbound (it falls back to the schedule's default) and its id returned, so the
-- caller can name the services that moved. Archiving the default hands the default to the most
-- recently edited live library preset; the default cannot be archived while it is the only one.
--
-- SECURITY DEFINER: unbinding writes marketplace.service_blueprints, whose own write policies are not
-- the schedule's. The authority is fn_can_manage_schedule on the preset's schedule; a call with no
-- auth.uid() can only come from the service role (the grants in 00002510). Idempotent: an archived
-- preset returns an empty array.
CREATE OR REPLACE FUNCTION scheduling.archive_availability_preset(p_preset uuid)
RETURNS uuid[]
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_preset scheduling.availability_presets;
    v_next uuid;
    v_unbound uuid[];
BEGIN
    SELECT * INTO v_preset FROM scheduling.availability_presets p WHERE p.id = p_preset FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'preset: no such preset';
    END IF;
    IF auth.uid () IS NOT NULL AND NOT scheduling.fn_can_manage_schedule (v_preset.schedule_id) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'schedule: you cannot edit this schedule';
    END IF;
    IF v_preset.archived_at IS NOT NULL THEN
        RETURN '{}'::uuid[];
    END IF;

    IF v_preset.is_default THEN
        SELECT p.id INTO v_next
          FROM scheduling.availability_presets p
         WHERE p.schedule_id = v_preset.schedule_id
           AND p.scope = 'library'::scheduling.preset_scope
           AND p.archived_at IS NULL
           AND p.id <> p_preset
         ORDER BY p.updated_at DESC, p.id
         LIMIT 1;
        IF v_next IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = 'preset: the default preset cannot be archived while it is the only one';
        END IF;
    END IF;

    WITH unbound AS (
        UPDATE marketplace.service_blueprints b
           SET availability_preset_id = NULL
         WHERE b.availability_preset_id = p_preset
        RETURNING b.id
    )
    SELECT COALESCE(array_agg(u.id ORDER BY u.id), '{}'::uuid[]) INTO v_unbound FROM unbound u;

    UPDATE scheduling.availability_presets p
       SET archived_at = now(), is_default = false
     WHERE p.id = p_preset;
    IF v_next IS NOT NULL THEN
        UPDATE scheduling.availability_presets p SET is_default = true WHERE p.id = v_next;
    END IF;

    RETURN v_unbound;
END;
$$;

-- scheduling.replace_preset_occurrences — the service-role door the compiler writes through
-- (ScheduleBackendService.compileOccurrences, plan §5.6). Replaces every occurrence of the preset that
-- overlaps [p_from, p_to) with p_spans — OccurrenceSpanSchema elements: { kind, startsAt, endsAt,
-- ruleIds } — and stamps the compiled window: the preset-local dates wholly inside [p_from, p_to),
-- joined to the previous window when the two touch (a horizon extension), else replacing it.
--
-- Checks only what the database can know: each span is working hours (one layer, Decision #408),
-- ends after it starts, lies inside the
-- window, and names only this preset's rules. Whether the spans are RIGHT is the evaluator's word.
-- SECURITY DEFINER and executable by service_role alone (00002510): there is no client write path to
-- availability_occurrences. Returns the number of spans written.
CREATE OR REPLACE FUNCTION scheduling.replace_preset_occurrences(
    p_preset uuid,
    p_from timestamptz,
    p_to timestamptz,
    p_spans jsonb
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tz text;
    v_cf date;
    v_ct date;
    v_from date;
    v_through date;
    v_count integer;
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from OR p_to - p_from > interval '400 days' THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'window: a compile window ends after it starts, within 400 days';
    END IF;
    IF p_spans IS NULL OR jsonb_typeof(p_spans) <> 'array' OR jsonb_array_length(p_spans) > 10000 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'spans: expected an array of at most 10000 spans';
    END IF;

    SELECT s.timezone, p.compiled_from, p.compiled_through INTO v_tz, v_cf, v_ct
      FROM scheduling.availability_presets p
      JOIN scheduling.schedules s ON s.id = p.schedule_id
     WHERE p.id = p_preset AND p.archived_at IS NULL
       FOR UPDATE OF p;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'preset: no live preset to compile';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM jsonb_array_elements(p_spans) e
         WHERE jsonb_typeof(e) <> 'object'
            OR COALESCE(e ->> 'kind', '') <> 'working_hours'
            OR jsonb_typeof(e -> 'startsAt') IS DISTINCT FROM 'string'
            OR jsonb_typeof(e -> 'endsAt') IS DISTINCT FROM 'string'
            OR jsonb_typeof(COALESCE(e -> 'ruleIds', '[]'::jsonb)) <> 'array'
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'spans: each span needs kind, startsAt, endsAt and ruleIds';
    END IF;
    IF EXISTS (
        SELECT 1
          FROM jsonb_array_elements(p_spans) e
         WHERE (e ->> 'endsAt')::timestamptz <= (e ->> 'startsAt')::timestamptz
            OR (e ->> 'startsAt')::timestamptz < p_from
            OR (e ->> 'endsAt')::timestamptz > p_to
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'spans: each span ends after it starts, inside the window';
    END IF;

    DELETE FROM scheduling.availability_occurrences o
     WHERE o.preset_id = p_preset AND o.starts_at < p_to AND o.ends_at > p_from;

    INSERT INTO scheduling.availability_occurrences (preset_id, kind, starts_at, ends_at, rule_ids)
    SELECT p_preset,
           (e ->> 'kind')::scheduling.availability_kind,
           (e ->> 'startsAt')::timestamptz,
           (e ->> 'endsAt')::timestamptz,
           ARRAY(SELECT r::uuid FROM jsonb_array_elements_text(COALESCE(e -> 'ruleIds', '[]'::jsonb)) r)
      FROM jsonb_array_elements(p_spans) e;
    GET DIAGNOSTICS v_count = ROW_COUNT;

    IF EXISTS (
        SELECT 1
          FROM scheduling.availability_occurrences o
          CROSS JOIN LATERAL unnest(o.rule_ids) AS rid
         WHERE o.preset_id = p_preset
           AND o.starts_at >= p_from AND o.ends_at <= p_to
           AND NOT EXISTS (
               SELECT 1 FROM scheduling.recurrence_rules r WHERE r.id = rid AND r.preset_id = p_preset
           )
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'spans: a span names a rule of another preset';
    END IF;

    v_from := (p_from AT TIME ZONE v_tz)::date
        + CASE WHEN (p_from AT TIME ZONE v_tz)::time = time '00:00' THEN 0 ELSE 1 END;
    v_through := (p_to AT TIME ZONE v_tz)::date - 1;
    IF v_through >= v_from THEN
        IF v_cf IS NOT NULL AND v_from <= v_ct + 1 AND v_through >= v_cf - 1 THEN
            v_from := LEAST(v_from, v_cf);
            v_through := GREATEST(v_through, v_ct);
        END IF;
        UPDATE scheduling.availability_presets p
           SET compiled_from = v_from, compiled_through = v_through
         WHERE p.id = p_preset;
    END IF;

    RETURN v_count;
END;
$$;
-- #endregion
