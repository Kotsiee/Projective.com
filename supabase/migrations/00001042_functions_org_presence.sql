-- =============================================================================================
-- 00001042_functions_org_presence.sql — a person's status: its one read and its one write
-- (Category 1: functions, Decision #701). Zod SSOT: packages/types/org/presence.ts.
--
-- A status is one of five — available, busy, tentative, focus, not working (Decision #718) — with an
-- optional short note. `auto_from_calendar` (on by default) makes it follow the person's working hours
-- and calendar, reading Available when neither says anything. A status picked by hand stands over the
-- sync until its clear time; picked with no clear time it turns the sync off and stands until changed.
-- Other people see it only while `show_availability_status` is on: the read below then
-- withholds the WHOLE document (status, note, the calendar's answer), not a field of it, so a hidden
-- status is not merely blank but absent. A minor's status is never shown to anyone else, as their
-- location and local time are not (Decision #208).
--
-- The calendar's answer is what holds the person's time NOW, read with the rule
-- scheduling.fn_detect_event_clashes uses (their schedule's entries, the meetings they said they are
-- coming to, their discovery calls, their time off), reduced to a state and the moment it ends.
-- Never a title, an id or a kind: a visitor learns "busy until 3pm" and nothing about what with.
-- =============================================================================================

-- #region The calendar's answer
-- What holds `p_user_id`'s time at this moment, as `{state, until}`, or NULL when nothing does.
-- Time off (a blackout, an out-of-office entry) outranks a busy entry, which outranks a tentative one;
-- within a state the span that runs longest wins, so `until` is the earliest moment the state could
-- change. Internal: only the definers in this file call it (EXECUTE is deny-by-default, 00002510).
CREATE OR REPLACE FUNCTION org.fn_presence_calendar_now(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH own AS (
        SELECT s.id FROM scheduling.schedules s
         WHERE s.owner_type = 'user'::scheduling.owner_type AND s.owner_id = p_user_id
    ), seats AS (
        SELECT a.event_id, a.response FROM scheduling.event_attendees a
         WHERE a.user_id = p_user_id AND a.archived_at IS NULL
           AND a.response IN ('accepted'::scheduling.rsvp_response, 'tentative'::scheduling.rsvp_response)
    ), held AS (
        SELECT CASE
                   WHEN e.availability_behavior = 'out_of_office' THEN 'not_working'
                   WHEN e.availability_behavior = 'tentative'
                     OR EXISTS (
                         SELECT 1 FROM seats st
                          WHERE st.event_id = e.id AND st.response = 'tentative'::scheduling.rsvp_response
                     ) THEN 'tentative'
                   ELSE 'busy'
               END AS state,
               e.ends_at
          FROM scheduling.events e
         WHERE e.starts_at <= pg_catalog.now()
           AND e.ends_at > pg_catalog.now()
           AND e.archived_at IS NULL
           AND COALESCE(e.status, 'confirmed'::scheduling.event_status) <> 'cancelled'::scheduling.event_status
           AND e.kind NOT IN ('availability'::scheduling.event_kind, 'deadline'::scheduling.event_kind)
           AND e.availability_behavior <> 'passive'
           AND (
               e.schedule_id IN (SELECT o.id FROM own o)
               OR e.id IN (SELECT st.event_id FROM seats st)
               OR (e.project_id IS NOT NULL AND e.created_by = p_user_id)
           )
           AND NOT EXISTS (SELECT 1 FROM scheduling.discovery_calls c WHERE c.event_id = e.id)
        UNION ALL
        SELECT 'busy', COALESCE(c.confirmed_end, c.proposed_end)
          FROM scheduling.discovery_calls c
         WHERE (c.host_user_id = p_user_id OR c.requester_user_id = p_user_id)
           AND c.status = 'confirmed'::scheduling.call_status
           AND COALESCE(c.confirmed_start, c.proposed_start) <= pg_catalog.now()
           AND COALESCE(c.confirmed_end, c.proposed_end) > pg_catalog.now()
        UNION ALL
        SELECT 'not_working', b.ends_at
          FROM scheduling.blackout_dates b
         WHERE b.schedule_id IN (SELECT o.id FROM own o)
           AND b.starts_at <= pg_catalog.now()
           AND b.ends_at > pg_catalog.now()
    )
    SELECT pg_catalog.jsonb_build_object('state', h.state, 'until', h.ends_at)
      FROM held h
     ORDER BY CASE h.state WHEN 'not_working' THEN 0 WHEN 'busy' THEN 1 ELSE 2 END, h.ends_at DESC
     LIMIT 1;
$$;

COMMENT ON FUNCTION org.fn_presence_calendar_now(uuid) IS
'What holds a person''s time now, as {state: not_working|busy|tentative, until}; NULL when nothing does. Never a title, id or kind. Internal to the presence definers.';
-- #endregion

-- #region The presence document
-- A person's status as `p_viewer_is_owner` may see it. The owner gets their stored settings as they
-- stand (a lapsed status included, so the picker can show what lapsed) with `show_publicly`. Anyone
-- else gets NULL while the status is hidden or the person is a minor; otherwise the status, with a
-- lapsed hand-set status (and its note) already folded away — to Available with no clear time, which
-- the sync then reads over when it is on — and no visibility flag.
-- `get_profile_view` (00001040) carries it as `presence` on a person's profile.
CREATE OR REPLACE FUNCTION org.fn_profile_presence(p_user_id uuid, p_viewer_is_owner boolean)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_viewer_is_owner THEN pg_catalog.jsonb_build_object(
            'status', COALESCE(p.availability_status, 'available'),
            'note', p.availability_note,
            'until', p.availability_until,
            'auto_from_calendar', COALESCE(p.auto_from_calendar, true),
            'show_publicly', COALESCE(p.show_availability_status, true),
            'calendar_now', org.fn_presence_calendar_now(p_user_id)
        )
        WHEN COALESCE(p.show_availability_status, true) AND NOT org.fn_is_minor(p_user_id) THEN
            CASE WHEN p.availability_until IS NOT NULL AND p.availability_until <= pg_catalog.now()
                THEN pg_catalog.jsonb_build_object(
                    'status', 'available', 'note', NULL, 'until', NULL,
                    'auto_from_calendar', COALESCE(p.auto_from_calendar, true),
                    'calendar_now', org.fn_presence_calendar_now(p_user_id)
                )
                ELSE pg_catalog.jsonb_build_object(
                    'status', COALESCE(p.availability_status, 'available'),
                    'note', p.availability_note,
                    'until', p.availability_until,
                    'auto_from_calendar', COALESCE(p.auto_from_calendar, true),
                    'calendar_now', org.fn_presence_calendar_now(p_user_id)
                )
            END
    END
      FROM (SELECT p_user_id AS user_id) subject
      LEFT JOIN org.user_presence p ON p.user_id = subject.user_id;
$$;

COMMENT ON FUNCTION org.fn_profile_presence(uuid, boolean) IS
'A person''s status document: everything for its owner; for anyone else NULL while hidden or a minor, else status · note · until (a lapsed status folded to available) · auto_from_calendar · calendar_now. Internal to get_profile_view and set_my_presence.';
-- #endregion

-- #region The one write
-- Change the caller's status: a key left out of `p_changes` stays as it is, so the visibility switch
-- and the status picker write through the same door without overwriting each other. Keys: `status`
-- (available · busy · tentative · focus · not_working), `note` (≤ 80 characters; blank or null
-- clears it), `until` (a future moment within 30 days, or null for "until I change it"),
-- `auto_from_calendar` and `show_publicly` (Decision #718). Turning the sync on hands the status back
-- to the calendar (it clears `until`). A hand-set status left with no clear time — picked without
-- one, or a standing one told "Don't clear" — turns the sync off, so it stands until changed. Returns
-- the owner's document. Raises check_violation "Status refused: <reason>".
CREATE OR REPLACE FUNCTION org.set_my_presence(p_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_row org.user_presence;
    v_status text;
    v_note text;
    v_until timestamptz;
    v_sync boolean;
    v_show boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Status refused: sign in to set your status' USING ERRCODE = '42501';
    END IF;
    IF p_changes IS NULL OR pg_catalog.jsonb_typeof(p_changes) <> 'object' THEN
        RAISE EXCEPTION 'Status refused: nothing to change' USING ERRCODE = '23514';
    END IF;

    SELECT * INTO v_row FROM org.user_presence p WHERE p.user_id = v_uid FOR UPDATE;

    v_status := CASE WHEN p_changes ? 'status'
        THEN p_changes ->> 'status' ELSE COALESCE(v_row.availability_status, 'available') END;
    IF v_status IS NULL
        OR v_status NOT IN ('available', 'busy', 'tentative', 'focus', 'not_working') THEN
        RAISE EXCEPTION 'Status refused: unknown status' USING ERRCODE = '23514';
    END IF;

    v_note := CASE WHEN p_changes ? 'note'
        THEN NULLIF(pg_catalog.btrim(p_changes ->> 'note'), '') ELSE v_row.availability_note END;
    IF v_note IS NOT NULL AND pg_catalog.char_length(v_note) > 80 THEN
        RAISE EXCEPTION 'Status refused: a note is at most 80 characters' USING ERRCODE = '23514';
    END IF;

    v_until := CASE WHEN p_changes ? 'until'
        THEN (p_changes ->> 'until')::timestamptz ELSE v_row.availability_until END;
    IF p_changes ? 'until' AND v_until IS NOT NULL THEN
        IF v_until <= pg_catalog.now() THEN
            RAISE EXCEPTION 'Status refused: the clear time has passed' USING ERRCODE = '23514';
        END IF;
        IF v_until > pg_catalog.now() + interval '30 days' THEN
            RAISE EXCEPTION 'Status refused: a status clears within 30 days' USING ERRCODE = '23514';
        END IF;
    END IF;

    v_sync := CASE WHEN p_changes ? 'auto_from_calendar'
        THEN (p_changes ->> 'auto_from_calendar')::boolean
        ELSE COALESCE(v_row.auto_from_calendar, true) END;
    IF v_sync IS NULL THEN
        RAISE EXCEPTION 'Status refused: say whether the status follows the calendar' USING ERRCODE = '23514';
    END IF;
    IF p_changes ? 'auto_from_calendar' THEN
        -- Turned on, the sync reads the calendar now: any hand-set status ends.
        IF v_sync THEN
            v_until := NULL;
        END IF;
    ELSIF v_until IS NULL AND (
        p_changes ? 'status'
        OR (p_changes ? 'until' AND v_row.availability_until > pg_catalog.now())
    ) THEN
        -- A hand-set status with no clear time stands until changed, so the sync goes off under it.
        v_sync := false;
    END IF;

    v_show := CASE WHEN p_changes ? 'show_publicly'
        THEN (p_changes ->> 'show_publicly')::boolean
        ELSE COALESCE(v_row.show_availability_status, true) END;
    IF v_show IS NULL THEN
        RAISE EXCEPTION 'Status refused: say whether the status is shown' USING ERRCODE = '23514';
    END IF;

    INSERT INTO org.user_presence AS p (
        user_id, availability_status, availability_note, availability_until, auto_from_calendar,
        show_availability_status
    )
    VALUES (v_uid, v_status, v_note, v_until, v_sync, v_show)
    ON CONFLICT (user_id) DO UPDATE
       SET availability_status = EXCLUDED.availability_status,
           availability_note = EXCLUDED.availability_note,
           availability_until = EXCLUDED.availability_until,
           auto_from_calendar = EXCLUDED.auto_from_calendar,
           show_availability_status = EXCLUDED.show_availability_status,
           updated_at = pg_catalog.now();

    RETURN org.fn_profile_presence(v_uid, true);
END;
$$;

COMMENT ON FUNCTION org.set_my_presence(jsonb) IS
'Change the caller''s status (Decisions #701, #718): keys status · note · until · auto_from_calendar · show_publicly, a key left out stays; a hand-set status with no clear time turns the sync off. Returns the owner''s presence document. Raises check_violation "Status refused: <reason>".';
-- #endregion
