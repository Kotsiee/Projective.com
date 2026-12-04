-- =============================================================================================
-- Probe: the owner's Availability editor saves its discovery-call settings
-- (scheduling.save_owner_availability, 00001510 §9) without anyone reading the anti-abuse columns.
--
-- `authenticated` holds column-level SELECT on scheduling.call_settings WITHOUT
-- courtesy_max_per_week, courtesy_cooldown_days and auto_confirm (00002520). The door is SECURITY
-- INVOKER, so an upsert that read `EXCLUDED.<col>` needed SELECT on those columns and refused every
-- owner's save with 42501 ("You can't edit this profile." in the app). This probe holds both halves:
--   1  the owner's first save with a `call` object creates the row, every value as sent
--   2  a second save (the ON CONFLICT path) replaces them, the anti-abuse three included
--   3  a save without `call` leaves the call settings as they were
--   4  the three columns stay unreadable to a client; the owner reads them through
--      get_own_call_settings
--   5  a signed-in stranger is refused 42501 `owner:` and changes nothing; no session is `auth:`
--   6  the door stays SECURITY INVOKER, runnable by `authenticated` and not by `anon`
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded
-- local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/owner_availability_save.sql
--
-- A clean run prints only PASS notices; any failure raises `FAIL …` and aborts. The owner is the
-- seeded freelancer `chloewinters` (documentation/database/Seed.md), the persona the refusal was
-- found on; the stranger is any other adult who is not an operator. No ids are hard-coded.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;
-- The pg_temp helpers below run as authenticated, and 00002500 gives a new function no PUBLIC
-- EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers and fixtures (as postgres)
CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_user IS NULL THEN
        PERFORM set_config('role', 'postgres', true);
        PERFORM set_config('request.jwt.claims', '', true);
    ELSE
        PERFORM set_config('request.jwt.claims',
            json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
        PERFORM set_config('role', 'authenticated', true);
    END IF;
END $$;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %', p_label;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

-- Save as p_user (NULL: a session with no user) and return the door's answer; a refusal is raised
-- through to the caller with the role handed back first.
CREATE FUNCTION pg_temp.save(p_user uuid, p_owner uuid, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
    v_out jsonb;
BEGIN
    IF p_user IS NULL THEN
        PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
        PERFORM set_config('role', 'authenticated', true);
    ELSE
        PERFORM pg_temp.act(p_user);
    END IF;
    BEGIN
        v_out := scheduling.save_owner_availability('user', p_owner, p_payload);
    EXCEPTION WHEN OTHERS THEN
        PERFORM pg_temp.act(NULL);
        RAISE;
    END;
    PERFORM pg_temp.act(NULL);
    RETURN v_out;
END $$;

-- Save as p_user and require a 42501 whose message starts with p_prefix.
CREATE FUNCTION pg_temp.refused(p_user uuid, p_owner uuid, p_payload jsonb, p_prefix text, p_label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        PERFORM pg_temp.save(p_user, p_owner, p_payload);
    EXCEPTION WHEN insufficient_privilege THEN
        IF SQLERRM NOT LIKE p_prefix || '%' THEN
            RAISE EXCEPTION 'FAIL % answered [%], wanted %…', p_label, SQLERRM, p_prefix;
        END IF;
        RAISE NOTICE 'PASS % [%]', p_label, SQLERRM;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL % was allowed', p_label;
END $$;

DO $$
DECLARE
    v_owner uuid;
    v_stranger uuid;
BEGIN
    SELECT p.user_id INTO v_owner FROM org.users_public p WHERE p.username = 'chloewinters';
    IF v_owner IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: the seeded freelancer chloewinters (deno task db:reset)';
    END IF;
    SELECT p.user_id INTO v_stranger FROM org.users_public p
     WHERE p.user_id <> v_owner AND NOT org.fn_is_minor(p.user_id)
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = p.user_id)
     ORDER BY p.user_id LIMIT 1;
    IF v_stranger IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: a second adult who is not an operator';
    END IF;

    -- Start from no call settings at all, so section 1 takes the INSERT path and section 2 the
    -- ON CONFLICT path whatever the seed gave this schedule.
    DELETE FROM scheduling.call_settings cs
     USING scheduling.schedules s
     WHERE cs.schedule_id = s.id AND s.owner_type = 'user' AND s.owner_id = v_owner;

    PERFORM set_config('probe.owner', v_owner::text, true);
    PERFORM set_config('probe.stranger', v_stranger::text, true);
END $$;
-- #endregion

-- #region 1. The owner's first save creates the row
DO $$
DECLARE
    v_owner uuid := current_setting('probe.owner')::uuid;
    v_out jsonb;
    c scheduling.call_settings;
BEGIN
    v_out := pg_temp.save(v_owner, v_owner, jsonb_build_object(
        'timezone', 'Europe/London',
        'published', true,
        'rules', jsonb_build_array(
            jsonb_build_object('weekday', 1, 'start_minute', 540, 'end_minute', 1020)),
        'call', jsonb_build_object(
            'accepts_calls', true, 'courtesy_enabled', true, 'courtesy_duration_minutes', 20,
            'courtesy_max_per_week', 3, 'courtesy_cooldown_days', 7, 'paid_enabled', false,
            'buffer_before_minutes', 5, 'buffer_after_minutes', 15, 'min_notice_minutes', 1440,
            'max_advance_days', 30, 'auto_confirm', true, 'agenda_required', false)));
    PERFORM pg_temp.check((v_out ->> 'ok')::boolean, 'the owner saves hours with a call object');
    PERFORM set_config('probe.schedule', v_out ->> 'schedule_id', true);

    SELECT * INTO c FROM scheduling.call_settings WHERE schedule_id = (v_out ->> 'schedule_id')::uuid;
    PERFORM pg_temp.check(c.schedule_id IS NOT NULL AND c.accepts_calls AND c.courtesy_enabled
        AND c.courtesy_duration_minutes = 20 AND NOT c.paid_enabled AND c.buffer_before_minutes = 5
        AND c.buffer_after_minutes = 15 AND c.min_notice_minutes = 1440 AND c.max_advance_days = 30
        AND NOT c.agenda_required,
        'the call settings row is created as sent');
    PERFORM pg_temp.check(c.courtesy_max_per_week = 3 AND c.courtesy_cooldown_days = 7 AND c.auto_confirm,
        'the weekly cap, cooldown and auto-confirm are written though the owner cannot SELECT them');
    PERFORM pg_temp.check((SELECT s.is_published FROM scheduling.schedules s WHERE s.id = c.schedule_id)
        AND (SELECT count(*) FROM scheduling.availability_rules r WHERE r.schedule_id = c.schedule_id) = 1,
        'the schedule is published with its one band, in the same call');
END $$;
-- #endregion

-- #region 2. A second save replaces them (the ON CONFLICT path)
DO $$
DECLARE
    v_owner uuid := current_setting('probe.owner')::uuid;
    v_schedule uuid := current_setting('probe.schedule')::uuid;
    v_out jsonb;
    c scheduling.call_settings;
BEGIN
    v_out := pg_temp.save(v_owner, v_owner, jsonb_build_object(
        'timezone', 'Europe/London',
        'published', true,
        'call', jsonb_build_object(
            'accepts_calls', true, 'courtesy_enabled', false, 'courtesy_max_per_week', 5,
            'courtesy_cooldown_days', 2, 'auto_confirm', false, 'max_advance_days', 45)));
    PERFORM pg_temp.check((v_out ->> 'schedule_id')::uuid = v_schedule, 'a second save keeps the one schedule');

    SELECT * INTO c FROM scheduling.call_settings WHERE schedule_id = v_schedule;
    PERFORM pg_temp.check(c.courtesy_max_per_week = 5 AND c.courtesy_cooldown_days = 2 AND NOT c.auto_confirm
        AND NOT c.courtesy_enabled AND c.max_advance_days = 45,
        'the existing row takes the new values, the anti-abuse three included');
    PERFORM pg_temp.check(c.courtesy_duration_minutes = 15 AND c.buffer_after_minutes = 10
        AND c.min_notice_minutes = 720 AND c.agenda_required,
        'a field the save leaves out returns to its default, as before');
END $$;
-- #endregion

-- #region 3. A save without `call` leaves the call settings alone
DO $$
DECLARE
    v_owner uuid := current_setting('probe.owner')::uuid;
    v_schedule uuid := current_setting('probe.schedule')::uuid;
    c scheduling.call_settings;
BEGIN
    PERFORM pg_temp.save(v_owner, v_owner, jsonb_build_object('timezone', 'Europe/Paris', 'published', false));
    SELECT * INTO c FROM scheduling.call_settings WHERE schedule_id = v_schedule;
    PERFORM pg_temp.check(c.courtesy_max_per_week = 5 AND c.courtesy_cooldown_days = 2 AND c.max_advance_days = 45,
        'a save with no call object keeps the call settings');
    PERFORM pg_temp.check((SELECT s.timezone = 'Europe/Paris' AND NOT s.is_published
                             FROM scheduling.schedules s WHERE s.id = v_schedule),
        'and still moves the schedule');
END $$;
-- #endregion

-- #region 4. The anti-abuse columns stay unreadable to a client
DO $$
DECLARE
    v_owner uuid := current_setting('probe.owner')::uuid;
    v_schedule uuid := current_setting('probe.schedule')::uuid;
    v_col text;
    n integer;
BEGIN
    FOREACH v_col IN ARRAY ARRAY['courtesy_max_per_week', 'courtesy_cooldown_days', 'auto_confirm'] LOOP
        PERFORM pg_temp.check(
            NOT has_column_privilege('authenticated', 'scheduling.call_settings', v_col, 'SELECT')
            AND NOT has_column_privilege('anon', 'scheduling.call_settings', v_col, 'SELECT'),
            format('no client role is granted SELECT on call_settings.%s', v_col));
    END LOOP;

    PERFORM pg_temp.act(v_owner);
    BEGIN
        PERFORM courtesy_max_per_week FROM scheduling.call_settings WHERE schedule_id = v_schedule;
        PERFORM pg_temp.act(NULL);
        RAISE EXCEPTION 'FAIL the owner read the weekly cap straight from the table';
    EXCEPTION WHEN insufficient_privilege THEN
        PERFORM pg_temp.act(NULL);
        RAISE NOTICE 'PASS even the owner reads the weekly cap only through the door (42501 on the table)';
    END;

    PERFORM pg_temp.act(v_owner);
    SELECT count(*) INTO n FROM scheduling.get_own_call_settings(v_schedule) g
     WHERE g.courtesy_max_per_week = 5 AND g.courtesy_cooldown_days = 2 AND NOT g.auto_confirm;
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.check(n = 1, 'the owner reads back what they saved through get_own_call_settings');
END $$;
-- #endregion

-- #region 5. A stranger is refused and changes nothing
DO $$
DECLARE
    v_owner uuid := current_setting('probe.owner')::uuid;
    v_stranger uuid := current_setting('probe.stranger')::uuid;
    v_schedule uuid := current_setting('probe.schedule')::uuid;
    v_payload jsonb := jsonb_build_object(
        'timezone', 'Europe/London', 'published', true,
        'call', jsonb_build_object('accepts_calls', false, 'courtesy_max_per_week', 0,
            'courtesy_cooldown_days', 0, 'auto_confirm', true));
    c scheduling.call_settings;
BEGIN
    PERFORM pg_temp.refused(v_stranger, v_owner, v_payload, 'owner:',
        'a signed-in stranger saving onto the owner''s schedule is refused');
    PERFORM pg_temp.refused(NULL, v_owner, v_payload, 'auth:', 'a session with no user is refused');

    SELECT * INTO c FROM scheduling.call_settings WHERE schedule_id = v_schedule;
    PERFORM pg_temp.check(c.accepts_calls AND c.courtesy_max_per_week = 5 AND c.courtesy_cooldown_days = 2
        AND NOT c.auto_confirm,
        'the refused saves changed nothing');
    PERFORM pg_temp.check((SELECT s.timezone = 'Europe/Paris' AND NOT s.is_published
                             FROM scheduling.schedules s WHERE s.id = v_schedule),
        'and left the schedule as the owner saved it');
END $$;
-- #endregion

-- #region 6. The door's mode and grants
DO $$
DECLARE
    v_sig text := 'scheduling.save_owner_availability(scheduling.owner_type,uuid,jsonb)';
BEGIN
    PERFORM pg_temp.check(NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = v_sig::regprocedure),
        'the door stays SECURITY INVOKER: RLS on the three tables is still the gate');
    PERFORM pg_temp.check(has_function_privilege('authenticated', v_sig, 'EXECUTE')
        AND NOT has_function_privilege('anon', v_sig, 'EXECUTE'),
        'a signed-in caller may run it; a visitor may not');
END $$;
-- #endregion

ROLLBACK;
