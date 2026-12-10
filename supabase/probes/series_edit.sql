-- Probe: editing a repeating entry (Decision #712). scheduling.write_series writes a planned edit whole,
-- as the caller, under RLS, and holds a plan to the one series it names.
--
--   1  series      every kept row takes the fields and its new times, the master its rule, and a new
--                  occurrence is a copy of the edited one (schedule, routine, behaviour)
--   2  detach      the occurrence leaves with its edit; the master keeps a gap on its date
--   3  isolation   a later series edit cannot name the detached entry, and does not touch it
--   4  rls         someone else's series is not theirs to edit, whatever the plan says
--   5  master      a master that detaches hands its series to an archived copy, keeping its id
--   6  stop        from an occurrence: it stays, alone, and the rest go; from a master, the rule comes
--                  off once every occurrence is unlinked
--   7  first       a standalone entry takes its first cadence; one with a guest is refused
--   8  gaps        only a master keeps gaps
--
-- Run: docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/series_edit.sql
\set ON_ERROR_STOP on

BEGIN;
-- The pg_temp helpers below run as authenticated, and 00002500 gives a new function no PUBLIC EXECUTE;
-- this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

CREATE FUNCTION pg_temp.ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
END;
$$;

/** Act as `p_user` under RLS, or (NULL) go back to the table owner. */
CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_catalog.set_config('request.jwt.claims',
        CASE WHEN p_user IS NULL THEN '' ELSE
            pg_catalog.json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
    PERFORM pg_catalog.set_config('role', CASE WHEN p_user IS NULL THEN 'postgres' ELSE 'authenticated' END, true);
END;
$$;

/** One kept row as a plan names it. */
CREATE FUNCTION pg_temp.slot(p_id uuid, p_start timestamptz, p_minutes integer) RETURNS jsonb
LANGUAGE sql AS $$
    SELECT pg_catalog.jsonb_build_object('id', p_id, 'starts_at', p_start,
        'ends_at', p_start + pg_catalog.make_interval(mins => p_minutes));
$$;

/** The SQLSTATE `write_series` raises for this plan, or 'none'. Runs as whoever is acting. */
CREATE FUNCTION pg_temp.refusal(p_event uuid, p_plan jsonb) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    PERFORM scheduling.write_series(p_event, p_plan);
    RETURN 'none';
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE;
END;
$$;

DO $probe$
DECLARE
    v_host uuid;
    v_other uuid;
    v_schedule uuid;
    v_routine uuid;
    v_base timestamptz := pg_catalog.date_trunc('day', pg_catalog.now()) + interval '14 days 9 hours';
    v_m uuid;
    v_c1 uuid;
    v_c2 uuid;
    v_c3 uuid;
    v_new uuid;
    v_copy uuid;
    v_lone uuid;
    v_answer jsonb;
    v_n integer;
    v_tz text;
BEGIN
    SELECT (array_agg(p.user_id))[1], (array_agg(p.user_id))[2] INTO v_host, v_other
      FROM (SELECT user_id FROM org.users_public ORDER BY user_id LIMIT 2) p;
    PERFORM pg_temp.ok(v_other IS NOT NULL, 'the seed has two people');
    SELECT id, timezone INTO v_schedule, v_tz FROM scheduling.schedules
     WHERE owner_type = 'user' AND owner_id = v_host;
    IF v_schedule IS NULL THEN
        INSERT INTO scheduling.schedules (owner_type, owner_id) VALUES ('user', v_host)
        RETURNING id, timezone INTO v_schedule, v_tz;
    END IF;
    INSERT INTO scheduling.routines (schedule_id, name) VALUES (v_schedule, 'Probe routine')
    RETURNING id INTO v_routine;

    -- A weekly series of four, in the routine, holding no time.
    INSERT INTO scheduling.events (schedule_id, kind, title, starts_at, ends_at, created_by,
                                   recurrence_rule, routine_id, availability_behavior)
    VALUES (v_schedule, 'general', 'Standup', v_base, v_base + interval '1 hour', v_host,
            'FREQ=WEEKLY;COUNT=4', v_routine, 'passive')
    RETURNING id INTO v_m;
    INSERT INTO scheduling.events (schedule_id, kind, title, starts_at, ends_at, created_by,
                                   recurrence_parent_id, routine_id, availability_behavior)
    SELECT v_schedule, 'general', 'Standup', v_base + i * interval '7 days',
           v_base + i * interval '7 days' + interval '1 hour', v_host, v_m, v_routine, 'passive'
      FROM pg_catalog.generate_series(1, 3) i;
    SELECT (array_agg(id ORDER BY starts_at))[1], (array_agg(id ORDER BY starts_at))[2],
           (array_agg(id ORDER BY starts_at))[3]
      INTO v_c1, v_c2, v_c3
      FROM scheduling.events WHERE recurrence_parent_id = v_m;

    -- #region 1. The whole series
    PERFORM pg_temp.act(v_host);
    v_answer := scheduling.write_series(v_c1, pg_catalog.jsonb_build_object(
        'mode', 'series', 'anchor', v_m,
        'fields', pg_catalog.jsonb_build_object('title', 'Sync', 'location', 'Room 4'),
        'rule', 'FREQ=WEEKLY;COUNT=5', 'exdates', '[]'::jsonb,
        'keep', pg_catalog.jsonb_build_array(
            pg_temp.slot(v_m, v_base + interval '1 hour', 90),
            pg_temp.slot(v_c1, v_base + interval '7 days 1 hour', 90),
            pg_temp.slot(v_c2, v_base + interval '14 days 1 hour', 90),
            pg_temp.slot(v_c3, v_base + interval '21 days 1 hour', 90)),
        'archive', '[]'::jsonb, 'unlink', '[]'::jsonb,
        'insert', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'starts_at', v_base + interval '28 days 1 hour',
            'ends_at', v_base + interval '28 days 2 hours 30 minutes'))));
    PERFORM pg_temp.act(NULL);
    v_new := (v_answer -> 'inserted' ->> 0)::uuid;
    PERFORM pg_temp.ok((v_answer ->> 'anchor')::uuid = v_m, 'the answer names the master');
    PERFORM pg_temp.ok(
        (SELECT count(*) = 5 AND bool_and(title = 'Sync' AND location = 'Room 4')
                AND bool_and(ends_at - starts_at = interval '90 minutes')
                AND bool_and(pg_catalog.date_part('hour', starts_at - v_base)::int % 24 = 1)
           FROM scheduling.events WHERE id = v_m OR recurrence_parent_id = v_m),
        'every occurrence took the title, the place, the time and the length');
    PERFORM pg_temp.ok(
        (SELECT recurrence_rule = 'FREQ=WEEKLY;COUNT=5' FROM scheduling.events WHERE id = v_m),
        'the master took the rule');
    PERFORM pg_temp.ok(
        (SELECT recurrence_parent_id = v_m AND schedule_id = v_schedule AND routine_id = v_routine
                AND availability_behavior = 'passive' AND created_by = v_host AND title = 'Sync'
                AND archived_at IS NULL
           FROM scheduling.events WHERE id = v_new),
        'a new occurrence is a copy of the edited one');
    -- #endregion

    -- #region 2. Detaching one occurrence
    PERFORM pg_temp.act(v_host);
    PERFORM scheduling.write_series(v_c2, pg_catalog.jsonb_build_object(
        'mode', 'detach', 'anchor', v_m,
        'fields', pg_catalog.jsonb_build_object('title', 'One-off'),
        'exdates', pg_catalog.jsonb_build_array(
            ((v_base + interval '14 days 1 hour') AT TIME ZONE v_tz)::date),
        'keep', pg_catalog.jsonb_build_array(
            pg_temp.slot(v_c2, v_base + interval '15 days 3 hours', 60))));
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(
        (SELECT recurrence_parent_id IS NULL AND title = 'One-off' AND archived_at IS NULL
                AND starts_at = v_base + interval '15 days 3 hours'
           FROM scheduling.events WHERE id = v_c2),
        'the occurrence left with its edit');
    PERFORM pg_temp.ok(
        (SELECT recurrence_exdates = ARRAY[((v_base + interval '14 days 1 hour') AT TIME ZONE v_tz)::date]
           FROM scheduling.events WHERE id = v_m),
        'the master keeps a gap on its date');
    PERFORM pg_temp.ok(
        (SELECT count(*) = 4 AND bool_and(title = 'Sync')
           FROM scheduling.events WHERE id = v_m OR recurrence_parent_id = v_m),
        'the rest of the series is as it was');
    -- #endregion

    -- #region 3. Isolation
    PERFORM pg_temp.act(v_host);
    PERFORM pg_temp.ok(
        pg_temp.refusal(v_c1, pg_catalog.jsonb_build_object(
            'mode', 'series', 'anchor', v_m, 'fields', '{}'::jsonb, 'rule', 'FREQ=WEEKLY;COUNT=5',
            'keep', pg_catalog.jsonb_build_array(
                pg_temp.slot(v_c2, v_base + interval '14 days', 60)))) = '22023',
        'a series edit cannot name the detached entry');
    PERFORM pg_temp.ok(
        pg_temp.refusal(v_c2, pg_catalog.jsonb_build_object(
            'mode', 'series', 'anchor', v_m, 'fields', '{}'::jsonb, 'rule', 'FREQ=WEEKLY;COUNT=5',
            'keep', '[]'::jsonb)) = '22023',
        'nor be asked from it');
    PERFORM scheduling.write_series(v_c1, pg_catalog.jsonb_build_object(
        'mode', 'series', 'anchor', v_m,
        'fields', pg_catalog.jsonb_build_object('title', 'Weekly sync'),
        'rule', 'FREQ=WEEKLY;COUNT=5',
        'exdates', pg_catalog.jsonb_build_array(
            ((v_base + interval '14 days 1 hour') AT TIME ZONE v_tz)::date),
        'keep', pg_catalog.jsonb_build_array(
            pg_temp.slot(v_m, v_base, 60), pg_temp.slot(v_c1, v_base + interval '7 days', 60),
            pg_temp.slot(v_c3, v_base + interval '21 days', 60),
            pg_temp.slot(v_new, v_base + interval '28 days', 60)),
        'archive', '[]'::jsonb, 'unlink', '[]'::jsonb, 'insert', '[]'::jsonb));
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(
        (SELECT title = 'One-off' AND starts_at = v_base + interval '15 days 3 hours'
           FROM scheduling.events WHERE id = v_c2),
        'a later series edit leaves the detached entry alone');
    PERFORM pg_temp.ok(
        (SELECT count(*) = 4 AND bool_and(title = 'Weekly sync')
           FROM scheduling.events WHERE id = v_m OR recurrence_parent_id = v_m),
        'and reaches the rest');
    -- #endregion

    -- #region 4. RLS
    PERFORM pg_temp.act(v_other);
    PERFORM pg_temp.ok(
        pg_temp.refusal(v_c1, pg_catalog.jsonb_build_object(
            'mode', 'series', 'anchor', v_m, 'fields', pg_catalog.jsonb_build_object('title', 'Mine'),
            'rule', 'FREQ=DAILY', 'keep', '[]'::jsonb)) = '42501',
        'someone else''s series is not theirs to edit');
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(
        (SELECT title = 'Weekly sync' FROM scheduling.events WHERE id = v_c1),
        'and nothing was written');
    -- #endregion

    -- #region 5. The master detaches
    PERFORM pg_temp.act(v_host);
    v_answer := scheduling.write_series(v_m, pg_catalog.jsonb_build_object(
        'mode', 'detach', 'anchor', v_m,
        'fields', pg_catalog.jsonb_build_object('title', 'Kick-off'),
        'exdates', pg_catalog.jsonb_build_array(
            ((v_base + interval '14 days 1 hour') AT TIME ZONE v_tz)::date),
        'keep', pg_catalog.jsonb_build_array(pg_temp.slot(v_m, v_base, 120))));
    PERFORM pg_temp.act(NULL);
    v_copy := (v_answer ->> 'anchor')::uuid;
    PERFORM pg_temp.ok(v_copy <> v_m, 'the series has a new master');
    PERFORM pg_temp.ok(
        (SELECT recurrence_rule IS NULL AND recurrence_exdates = '{}' AND title = 'Kick-off'
                AND archived_at IS NULL
           FROM scheduling.events WHERE id = v_m),
        'the master left with its id and its edit');
    PERFORM pg_temp.ok(
        (SELECT archived_at IS NOT NULL AND status = 'cancelled' AND recurrence_rule = 'FREQ=WEEKLY;COUNT=5'
                AND starts_at = v_base AND cardinality(recurrence_exdates) = 1
           FROM scheduling.events WHERE id = v_copy),
        'an archived copy holds the rule, the gaps and the first date');
    PERFORM pg_temp.ok(
        (SELECT count(*) = 3 FROM scheduling.events WHERE recurrence_parent_id = v_copy
            AND archived_at IS NULL),
        'the occurrences name the copy');
    -- #endregion

    -- #region 6. Stopping
    PERFORM pg_temp.act(v_host);
    PERFORM scheduling.write_series(v_c1, pg_catalog.jsonb_build_object(
        'mode', 'stop', 'anchor', v_copy, 'fields', '{}'::jsonb,
        'keep', pg_catalog.jsonb_build_array(pg_temp.slot(v_c1, v_base + interval '7 days', 60)),
        'archive', pg_catalog.jsonb_build_array(v_c3, v_new),
        'unlink', pg_catalog.jsonb_build_array(v_c1)));
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(
        (SELECT recurrence_parent_id IS NULL AND archived_at IS NULL FROM scheduling.events WHERE id = v_c1),
        'stopping from an occurrence keeps it, alone');
    PERFORM pg_temp.ok(
        (SELECT count(*) = 2 AND bool_and(status = 'cancelled' AND archived_at IS NOT NULL)
           FROM scheduling.events WHERE id IN (v_c3, v_new)),
        'and takes the rest off');
    -- #endregion

    -- #region 7. A first cadence, then stopping it from its master
    PERFORM pg_temp.act(v_host);
    v_answer := scheduling.write_series(v_c1, pg_catalog.jsonb_build_object(
        'mode', 'series', 'anchor', v_c1, 'fields', '{}'::jsonb, 'rule', 'FREQ=DAILY;COUNT=2',
        'exdates', '[]'::jsonb,
        'keep', pg_catalog.jsonb_build_array(pg_temp.slot(v_c1, v_base + interval '7 days', 60)),
        'archive', '[]'::jsonb, 'unlink', '[]'::jsonb,
        'insert', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'starts_at', v_base + interval '8 days', 'ends_at', v_base + interval '8 days 1 hour'))));
    PERFORM pg_temp.act(NULL);
    v_new := (v_answer -> 'inserted' ->> 0)::uuid;
    PERFORM pg_temp.ok(
        (SELECT recurrence_rule = 'FREQ=DAILY;COUNT=2' FROM scheduling.events WHERE id = v_c1)
        AND (SELECT recurrence_parent_id = v_c1 FROM scheduling.events WHERE id = v_new),
        'a standalone entry takes its first cadence');

    PERFORM pg_temp.act(v_host);
    PERFORM scheduling.write_series(v_c1, pg_catalog.jsonb_build_object(
        'mode', 'stop', 'anchor', v_c1, 'fields', '{}'::jsonb,
        'keep', pg_catalog.jsonb_build_array(pg_temp.slot(v_c1, v_base + interval '7 days', 60)),
        'archive', pg_catalog.jsonb_build_array(v_new), 'unlink', pg_catalog.jsonb_build_array(v_new)));
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(
        (SELECT recurrence_rule IS NULL FROM scheduling.events WHERE id = v_c1)
        AND (SELECT recurrence_parent_id IS NULL AND archived_at IS NOT NULL
               FROM scheduling.events WHERE id = v_new),
        'stopping from the master unlinks first, so the rule comes off');

    INSERT INTO scheduling.events (schedule_id, kind, title, starts_at, ends_at, created_by)
    VALUES (v_schedule, 'general', 'With a guest', v_base + interval '2 days',
            v_base + interval '2 days 1 hour', v_host)
    RETURNING id INTO v_lone;
    INSERT INTO scheduling.event_attendees (event_id, user_id, role) VALUES (v_lone, v_other, 'participant');
    PERFORM pg_temp.act(v_host);
    PERFORM pg_temp.ok(
        pg_temp.refusal(v_lone, pg_catalog.jsonb_build_object(
            'mode', 'series', 'anchor', v_lone, 'fields', '{}'::jsonb, 'rule', 'FREQ=DAILY;COUNT=2',
            'keep', pg_catalog.jsonb_build_array(pg_temp.slot(v_lone, v_base + interval '2 days', 60)),
            'insert', '[]'::jsonb)) = '55000',
        'an entry with a guest takes no cadence');
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(
        (SELECT recurrence_rule IS NULL FROM scheduling.events WHERE id = v_lone),
        'and keeps none');
    -- #endregion

    -- #region 8. Only a master keeps gaps
    BEGIN
        UPDATE scheduling.events SET recurrence_exdates = ARRAY[CURRENT_DATE] WHERE id = v_lone;
        RAISE EXCEPTION 'PROBE FAIL: a one-off took a gap';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
    -- #endregion
END;
$probe$;

ROLLBACK;
