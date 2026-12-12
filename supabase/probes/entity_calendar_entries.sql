-- Probe: a team's or business's own calendar (Decision #725).
--
--   1  gate       fn_owner_manages admits a team's owner and lead and a business's owner; it refuses a
--                 plain member and an outsider; a member granted manage_calendar is admitted
--   2  bind_seat  a lead whose manage_calendar is revoked still binds seats, and no longer manages
--   3  door       open_entity_schedule answers a manager the entity's one schedule (opening a business's,
--                 unpublished, in its zone) and refuses a plain member, an outsider and a handle that
--                 names nothing alike (42501); a kind that keeps none is 22023
--   4  entries    a manager adds the entity's own entry as themselves, and another manager edits and
--                 archives it; a plain member reads it and writes nothing; an outsider reads nothing
--
-- Run: docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/entity_calendar_entries.sql
\set ON_ERROR_STOP on

BEGIN;
-- The pg_temp helpers below run as authenticated, and 00002500 gives a new function no PUBLIC
-- EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

CREATE FUNCTION pg_temp.ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
END;
$$;

-- Raises unless `p_sql` is refused with `p_code`.
CREATE FUNCTION pg_temp.refused(p_sql text, p_code text, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = p_code THEN RETURN; END IF;
        RAISE EXCEPTION 'PROBE FAIL: % answered % (%), not %', p_what, SQLSTATE, SQLERRM, p_code;
    END;
    RAISE EXCEPTION 'PROBE FAIL: % was allowed', p_what;
END;
$$;

CREATE FUNCTION pg_temp.as_user(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- #region Fixtures
DO $$
DECLARE
    v_team uuid;
    v_business uuid;
    v_outsider uuid;
BEGIN
    -- A team with an active owner, lead and plain member, none of whom holds an override on the calendar.
    SELECT t.id INTO v_team
      FROM org.teams t
     WHERE EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = t.id AND m.status = 'active' AND m.role = 'owner')
       AND EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = t.id AND m.status = 'active' AND m.role = 'lead'
                      AND NOT 'manage_calendar' = ANY (m.revoked_capabilities))
       AND EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = t.id AND m.status = 'active' AND m.role = 'member'
                      AND NOT 'manage_calendar' = ANY (m.granted_capabilities))
     ORDER BY t.id LIMIT 1;
    PERFORM pg_temp.ok(v_team IS NOT NULL, 'fixture: a team with an owner, a lead and a member');
    -- A business with an active owner and a member whose seat does not manage the calendar.
    SELECT b.id INTO v_business
      FROM org.business_profiles b
     WHERE EXISTS (SELECT 1 FROM org.business_members m WHERE m.business_id = b.id AND m.status = 'active' AND m.role = 'owner')
       AND EXISTS (SELECT 1 FROM org.business_members m WHERE m.business_id = b.id AND m.status = 'active'
                      AND NOT 'manage_calendar' = ANY (org.fn_member_capabilities('business', b.id, m.user_id)))
     ORDER BY b.id LIMIT 1;
    PERFORM pg_temp.ok(v_business IS NOT NULL, 'fixture: a business with an owner and a plain member');
    SELECT u.user_id INTO v_outsider FROM org.users_public u
     WHERE NOT EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = v_team AND m.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.business_members m WHERE m.business_id = v_business AND m.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;

    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.team_handle', (SELECT t.slug FROM org.teams t WHERE t.id = v_team), true);
    PERFORM set_config('probe.team_owner', (SELECT m.user_id FROM org.team_members m
        WHERE m.team_id = v_team AND m.status = 'active' AND m.role = 'owner' ORDER BY m.user_id LIMIT 1)::text, true);
    PERFORM set_config('probe.team_lead', (SELECT m.user_id FROM org.team_members m
        WHERE m.team_id = v_team AND m.status = 'active' AND m.role = 'lead'
          AND NOT 'manage_calendar' = ANY (m.revoked_capabilities) ORDER BY m.user_id LIMIT 1)::text, true);
    PERFORM set_config('probe.team_member', (SELECT m.user_id FROM org.team_members m
        WHERE m.team_id = v_team AND m.status = 'active' AND m.role = 'member'
          AND NOT 'manage_calendar' = ANY (m.granted_capabilities) ORDER BY m.user_id LIMIT 1)::text, true);
    PERFORM set_config('probe.business', v_business::text, true);
    PERFORM set_config('probe.business_handle', (SELECT b.slug FROM org.business_profiles b WHERE b.id = v_business), true);
    PERFORM set_config('probe.business_owner', (SELECT m.user_id FROM org.business_members m
        WHERE m.business_id = v_business AND m.status = 'active' AND m.role = 'owner' ORDER BY m.user_id LIMIT 1)::text, true);
    PERFORM set_config('probe.business_member', (SELECT m.user_id FROM org.business_members m
        WHERE m.business_id = v_business AND m.status = 'active'
          AND NOT 'manage_calendar' = ANY (org.fn_member_capabilities('business', v_business, m.user_id))
        ORDER BY m.user_id LIMIT 1)::text, true);
    PERFORM set_config('probe.outsider', v_outsider::text, true);
END $$;
-- #endregion

-- #region 1-2 The gate
DO $$
DECLARE
    v_team uuid := current_setting('probe.team')::uuid;
    v_business uuid := current_setting('probe.business')::uuid;
    v_member uuid := current_setting('probe.team_member')::uuid;
    v_lead uuid := current_setting('probe.team_lead')::uuid;
BEGIN
    PERFORM pg_temp.ok('manage_calendar' = ANY (org.fn_preset_capabilities('admin', 'business')),
        '1 the admin preset carries manage_calendar on a business');
    PERFORM pg_temp.ok(NOT 'manage_calendar' = ANY (org.fn_preset_capabilities('member', 'team')),
        '1 the member preset does not');

    PERFORM pg_temp.as_user(current_setting('probe.team_owner')::uuid);
    PERFORM pg_temp.ok(scheduling.fn_owner_manages('team', v_team), '1 a team''s owner manages its calendar');
    PERFORM pg_temp.as_user(v_lead);
    PERFORM pg_temp.ok(scheduling.fn_owner_manages('team', v_team), '1 a team''s lead manages its calendar');
    PERFORM pg_temp.as_user(v_member);
    PERFORM pg_temp.ok(NOT scheduling.fn_owner_manages('team', v_team), '1 a team''s plain member does not');
    PERFORM pg_temp.as_user(current_setting('probe.outsider')::uuid);
    PERFORM pg_temp.ok(NOT scheduling.fn_owner_manages('team', v_team), '1 an outsider does not');
    PERFORM pg_temp.as_user(current_setting('probe.business_owner')::uuid);
    PERFORM pg_temp.ok(scheduling.fn_owner_manages('business', v_business), '1 a business''s owner manages its calendar');
    PERFORM pg_temp.as_user(current_setting('probe.business_member')::uuid);
    PERFORM pg_temp.ok(NOT scheduling.fn_owner_manages('business', v_business),
        '1 a business member without manage_calendar no longer manages it (any member did before #725)');

    UPDATE org.team_members SET granted_capabilities = granted_capabilities || 'manage_calendar'::org.workspace_capability
     WHERE team_id = v_team AND user_id = v_member;
    PERFORM pg_temp.as_user(v_member);
    PERFORM pg_temp.ok(scheduling.fn_owner_manages('team', v_team), '1 a member granted manage_calendar manages it');
    UPDATE org.team_members SET granted_capabilities = array_remove(granted_capabilities, 'manage_calendar'::org.workspace_capability)
     WHERE team_id = v_team AND user_id = v_member;

    UPDATE org.team_members SET revoked_capabilities = revoked_capabilities || 'manage_calendar'::org.workspace_capability
     WHERE team_id = v_team AND user_id = v_lead;
    PERFORM pg_temp.as_user(v_lead);
    PERFORM pg_temp.ok(org.is_team_lead(v_team), '2 a lead revoked the calendar still binds seats');
    PERFORM pg_temp.ok(NOT scheduling.fn_owner_manages('team', v_team), '2 and no longer manages the calendar');
    UPDATE org.team_members SET revoked_capabilities = array_remove(revoked_capabilities, 'manage_calendar'::org.workspace_capability)
     WHERE team_id = v_team AND user_id = v_lead;
END $$;
-- #endregion

-- #region 3 The door
SELECT pg_temp.as_user(current_setting('probe.team_member')::uuid);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.refused(format('SELECT scheduling.open_entity_schedule(%L, %L)', 'team', current_setting('probe.team_handle')),
        '42501', '3 a plain member opening the team''s calendar');
    PERFORM pg_temp.refused(format('SELECT scheduling.open_entity_schedule(%L, %L)', 'team', 'no-such-team-probe'),
        '42501', '3 a handle that names nothing, refused as a plain member is');
    PERFORM pg_temp.refused(format('SELECT scheduling.open_entity_schedule(%L, %L)', 'enterprise', current_setting('probe.team_handle')),
        '22023', '3 a kind that keeps no entity calendar');
END $$;
RESET ROLE;

SELECT pg_temp.as_user(current_setting('probe.outsider')::uuid);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.refused(format('SELECT scheduling.open_entity_schedule(%L, %L)', 'business', current_setting('probe.business_handle')),
        '42501', '3 an outsider opening the business''s calendar');
END $$;
RESET ROLE;

SELECT pg_temp.as_user(current_setting('probe.team_lead')::uuid);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_schedule uuid := scheduling.open_entity_schedule('team', upper(current_setting('probe.team_handle')));
BEGIN
    PERFORM pg_temp.ok(v_schedule IS NOT NULL, '3 a lead opens the team''s calendar, its handle in any case');
    PERFORM pg_temp.ok(scheduling.open_entity_schedule('team', current_setting('probe.team_handle')) = v_schedule,
        '3 the same schedule every time');
    PERFORM set_config('probe.team_schedule', v_schedule::text, true);
END $$;
RESET ROLE;

DO $$
DECLARE
    v_n integer;
BEGIN
    SELECT count(*) INTO v_n FROM scheduling.schedules s
     WHERE s.owner_type = 'team' AND s.owner_id = current_setting('probe.team')::uuid;
    PERFORM pg_temp.ok(v_n = 1, '3 a team keeps one schedule');
    PERFORM pg_temp.ok((SELECT s.owner_id FROM scheduling.schedules s WHERE s.id = current_setting('probe.team_schedule')::uuid)
        = current_setting('probe.team')::uuid, '3 the schedule answered is the team''s');
    -- Whether the business had one, so the probe can tell what a first open writes.
    PERFORM set_config('probe.business_had', EXISTS (SELECT 1 FROM scheduling.schedules s
        WHERE s.owner_type = 'business' AND s.owner_id = current_setting('probe.business')::uuid)::text, true);
END $$;

SELECT pg_temp.as_user(current_setting('probe.business_owner')::uuid);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM set_config('probe.business_schedule',
        scheduling.open_entity_schedule('business', current_setting('probe.business_handle'))::text, true);
END $$;
RESET ROLE;

DO $$
DECLARE
    s scheduling.schedules;
    v_zone text;
BEGIN
    SELECT * INTO s FROM scheduling.schedules x WHERE x.id = current_setting('probe.business_schedule')::uuid;
    PERFORM pg_temp.ok(s.owner_type = 'business' AND s.owner_id = current_setting('probe.business')::uuid,
        '3 the owner opens the business''s own schedule');
    IF current_setting('probe.business_had')::boolean THEN
        RAISE NOTICE '3 the business already kept a schedule, so its first open is not checked';
        RETURN;
    END IF;
    PERFORM pg_temp.ok(NOT s.is_published, '3 a first open is unpublished');
    SELECT COALESCE(NULLIF(btrim(b.timezone), ''), NULLIF(btrim(u.timezone), ''), 'Europe/London') INTO v_zone
      FROM org.business_profiles b
      LEFT JOIN org.users_public u ON u.user_id = current_setting('probe.business_owner')::uuid
     WHERE b.id = s.owner_id;
    PERFORM pg_temp.ok(s.timezone = v_zone,
        format('3 in the business''s zone, else the opener''s (%s, not %s)', s.timezone, v_zone));
END $$;
-- #endregion

-- #region 4 The entries
SELECT pg_temp.as_user(current_setting('probe.team_lead')::uuid);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_event uuid;
BEGIN
    INSERT INTO scheduling.events (schedule_id, kind, status, title, starts_at, ends_at, created_by)
    VALUES (current_setting('probe.team_schedule')::uuid, 'general', 'confirmed', 'Probe team retro',
            date_trunc('hour', pg_catalog.now()) + interval '9 days',
            date_trunc('hour', pg_catalog.now()) + interval '9 days 1 hour',
            current_setting('probe.team_lead')::uuid)
    RETURNING id INTO v_event;
    PERFORM set_config('probe.event', v_event::text, true);
END $$;
RESET ROLE;

SELECT pg_temp.as_user(current_setting('probe.team_member')::uuid);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_n integer;
BEGIN
    SELECT count(e.id) INTO v_n FROM scheduling.events e WHERE e.id = current_setting('probe.event')::uuid;
    PERFORM pg_temp.ok(v_n = 1, '4 a plain member reads the team''s own entry');
    UPDATE scheduling.events SET title = 'Hijacked' WHERE id = current_setting('probe.event')::uuid;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    PERFORM pg_temp.ok(v_n = 0, '4 a plain member edits nothing');
    PERFORM pg_temp.refused(format(
        $sql$INSERT INTO scheduling.events (schedule_id, kind, title, starts_at, ends_at, created_by)
             VALUES (%L, 'general', 'Probe member entry', now(), now() + interval '1 hour', %L)$sql$,
        current_setting('probe.team_schedule'), current_setting('probe.team_member')),
        '42501', '4 a plain member adding to the team''s calendar');
END $$;
RESET ROLE;

SELECT pg_temp.as_user(current_setting('probe.outsider')::uuid);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_n integer;
BEGIN
    SELECT count(e.id) INTO v_n FROM scheduling.events e WHERE e.id = current_setting('probe.event')::uuid;
    PERFORM pg_temp.ok(v_n = 0, '4 an outsider reads nothing of the team''s own calendar');
END $$;
RESET ROLE;

SELECT pg_temp.as_user(current_setting('probe.team_owner')::uuid);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_n integer;
BEGIN
    UPDATE scheduling.events SET title = 'Probe team retro, moved' WHERE id = current_setting('probe.event')::uuid;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    PERFORM pg_temp.ok(v_n = 1, '4 another manager edits the entry the lead made');
    UPDATE scheduling.events SET status = 'cancelled', archived_at = pg_catalog.now()
     WHERE id = current_setting('probe.event')::uuid AND archived_at IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    PERFORM pg_temp.ok(v_n = 1, '4 and archives it');
END $$;
RESET ROLE;

DO $$
BEGIN
    PERFORM pg_temp.ok((SELECT e.title = 'Probe team retro, moved' AND e.archived_at IS NOT NULL
                          FROM scheduling.events e WHERE e.id = current_setting('probe.event')::uuid),
        '4 the row stays, edited and archived');
END $$;
-- #endregion

ROLLBACK;

\echo 'PASS entity_calendar_entries'
