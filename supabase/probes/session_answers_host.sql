-- =============================================================================================
-- Probe: the people who deliver a session engagement read each booking's intake answers (USER_FLOWS
-- MK-55, Decision #752; projects.get_session_answers, 00001155 region 13b).
--
-- THE DEFECT (2026-12-11): a buyer's answers to a session listing's questions were kept on their order
-- line (`finance.order_lines.intake_answers`, Decision #453), which RLS shows to the buyer alone. The
-- seller who runs the session never saw what they were asked to prepare for.
--
-- What is asserted:
--   1. Grants: the door is `authenticated` only; its projection helper nobody's.
--   2. The engagement's owner and an active member of the team that owns it read the listing's
--      questions and one entry per live or finished seat-holder, in booking order; the buyer, a
--      stranger and a former team member read NULL, as does anyone on a project that is not a session.
--   3. Free text is masked as Tier 2 masks counterparty text on the engagement (Decision #742): an
--      address and a phone number never reach the host. A choice among the seller's own options passes
--      as given, plain or `{value}`-shaped, alone or in a list; a choice outside them is masked like
--      text; a number passes; an answer to a question the listing no longer asks is masked like text.
--   4. A file answer keeps a well-formed id, drops one that is not, and has its name masked with its
--      extension kept.
--   5. A seat claimed through the buyer's seat link (Decision #522) is listed under its sponsor and
--      answers nothing of its own; a cancelled booking is not listed; a booking with no order line
--      reads `{}`.
--   6. A seat-holder who reads as under 18 has their answers withheld (`withheld`, `{}`).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/session_answers_host.sql
-- Fixtures are discovered from the seed; the engagement, its seats and their order lines are written
-- inside the transaction. A clean run prints only `ok`.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;

-- #region 0. Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.u(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT NULLIF(pg_catalog.current_setting('probe.' || p_key, true), '')::uuid;
$$;

CREATE FUNCTION pg_temp.put(p_key text, p_value text) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('probe.' || p_key, COALESCE(p_value, ''), true);
$$;

-- The door's answer for p_project as p_uid, through the signed-in role; NULL while the door is missing.
CREATE FUNCTION pg_temp.read_as(p_uid uuid, p_project uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    IF pg_catalog.to_regprocedure('projects.get_session_answers(uuid)') IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: projects.get_session_answers(uuid) does not exist';
    END IF;
    PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_uid::text, true),
            pg_catalog.set_config('request.jwt.claims',
                pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT projects.get_session_answers($1)' INTO v USING p_project;
    RESET ROLE;
    RETURN v;
END $$;

-- One seat-holder's entry in a read.
CREATE FUNCTION pg_temp.entry(p_read jsonb, p_membership uuid) RETURNS jsonb LANGUAGE sql AS $$
    SELECT b FROM pg_catalog.jsonb_array_elements(p_read -> 'bookings') AS b
     WHERE (b ->> 'membership_id')::uuid = p_membership;
$$;

GRANT EXECUTE ON FUNCTION pg_temp.ok(boolean, text), pg_temp.u(text) TO authenticated;
-- #endregion

-- #region 1. Fixtures (as postgres)
-- A team with an owner and another active member; a group-session listing whose questions are pinned
-- here; a session engagement the team owns on it, with a cohort and a sitting; four adults outside the
-- team (the buyer, a friend who claims one of the buyer's seats, a buyer who cancelled, a buyer who
-- will read as a minor) and a stranger.
DO $$
DECLARE
    v_team uuid; v_owner uuid; v_member uuid; v_group uuid;
    v_project uuid; v_stage uuid; v_cohort uuid; v_other uuid; v_order uuid;
    v_people uuid[];
BEGIN
    SELECT o.team_id, o.user_id, m.user_id INTO v_team, v_owner, v_member
      FROM org.team_members o
      JOIN org.team_members m ON m.team_id = o.team_id AND m.user_id <> o.user_id
     WHERE o.status = 'active' AND o.role = 'owner' AND m.status = 'active' AND m.role <> 'owner'
       AND NOT org.fn_is_minor(o.user_id) AND NOT org.fn_is_minor(m.user_id)
     ORDER BY o.team_id, m.user_id LIMIT 1;
    PERFORM pg_temp.ok(v_team IS NOT NULL AND v_owner <> v_member, 'the seed holds a team with two active adult members');

    SELECT id INTO v_group FROM marketplace.service_blueprints
     WHERE delivery_model = 'group_session' AND is_published ORDER BY id LIMIT 1;
    PERFORM pg_temp.ok(v_group IS NOT NULL, 'the seed holds a published group-session listing');
    UPDATE marketplace.service_blueprints
       SET intake_fields = '[{"id": "goal", "kind": "text", "label": "What do you want from it?"},
                             {"id": "level", "kind": "select", "label": "Your level", "options": ["new", "practising"]},
                             {"id": "tracks", "kind": "checkboxes", "label": "Tracks",
                              "options": [{"value": "audio", "label": "Audio"}, {"value": "video", "label": "Video"}]},
                             {"id": "hours", "kind": "number", "label": "Hours a week"},
                             {"id": "brief", "kind": "file", "label": "Your brief"}]'::jsonb
     WHERE id = v_group;

    INSERT INTO projects.projects (owner_user_id, owner_team_id, title, format, session_kind, status, visibility,
                                   publish_visibility, currency, source_blueprint_id)
    VALUES (v_owner, v_team, 'Probe answers engagement', 'session', 'group', 'active', 'unlisted', 'unlisted',
            'USD', v_group)
    RETURNING id INTO v_project;
    INSERT INTO projects.project_stages (project_id, name, sort_order) VALUES (v_project, 'Sessions', 0)
    RETURNING id INTO v_stage;
    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project, v_stage, 'Probe answers cohort', 10, 'enrolling') RETURNING id INTO v_cohort;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
    VALUES (v_cohort, 'Probe sitting', now() + interval '45 days', now() + interval '45 days 90 minutes');

    SELECT p.id INTO v_other FROM projects.projects p
     WHERE p.format IS DISTINCT FROM 'session' AND p.owner_user_id = v_owner ORDER BY p.id LIMIT 1;

    SELECT array_agg(u.user_id ORDER BY u.user_id) INTO v_people
      FROM (SELECT u.user_id FROM org.users_public u
             WHERE NOT org.fn_is_minor(u.user_id)
               AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.team_id = v_team AND tm.user_id = u.user_id)
             ORDER BY u.user_id LIMIT 5) u;
    PERFORM pg_temp.ok(pg_catalog.cardinality(v_people) = 5, 'the seed holds five adults outside the team');

    SELECT l.order_id INTO v_order FROM finance.order_lines l ORDER BY l.created_at LIMIT 1;
    PERFORM pg_temp.ok(v_order IS NOT NULL, 'the seed holds an order to hang the probe''s lines on');

    PERFORM pg_temp.put('team', v_team::text);
    PERFORM pg_temp.put('owner', v_owner::text);
    PERFORM pg_temp.put('member', v_member::text);
    PERFORM pg_temp.put('project', v_project::text);
    PERFORM pg_temp.put('other', v_other::text);
    PERFORM pg_temp.put('cohort', v_cohort::text);
    PERFORM pg_temp.put('order', v_order::text);
    PERFORM pg_temp.put('buyer', v_people[1]::text);
    PERFORM pg_temp.put('friend', v_people[2]::text);
    PERFORM pg_temp.put('quitter', v_people[3]::text);
    PERFORM pg_temp.put('young', v_people[4]::text);
    PERFORM pg_temp.put('stranger', v_people[5]::text);
    PERFORM pg_temp.put('file', gen_random_uuid()::text);
END $$;

-- The seats, as the order and the seat link write them.
DO $$
DECLARE
    v_line uuid; v_seat uuid; v_quit_line uuid; v_young_line uuid; v_m uuid;
BEGIN
    INSERT INTO finance.order_lines (order_id, item_type, item_id, title, line_total_minor, currency, fulfilment,
                                     seats, intake_answers)
    VALUES (pg_temp.u('order'), 'course_group_session', gen_random_uuid(), 'Probe seats', 0, 'USD', 'session', 3,
            pg_catalog.jsonb_build_object(
                'goal', 'Ship it. Mail me at probe.buyer@example.com or ring 07700 900123',
                'level', 'practising',
                'tracks', pg_catalog.jsonb_build_array('audio', 'reach me on probe.buyer@example.com'),
                'hours', 6,
                'retired', 'call 07700 900123',
                'brief', pg_catalog.jsonb_build_array(
                    pg_catalog.jsonb_build_object('fileId', pg_temp.u('file'), 'name', 'probe.buyer@example.com.pdf'),
                    pg_catalog.jsonb_build_object('fileId', 'not-a-uuid', 'name', 'Brief.pdf'))))
    RETURNING id INTO v_line;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id, joined_at)
    VALUES (pg_temp.u('cohort'), pg_temp.u('buyer'), 2, 'active', v_line, now() - interval '3 days')
    RETURNING id INTO v_seat;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id, sponsor_membership_id,
                                             joined_at)
    VALUES (pg_temp.u('cohort'), pg_temp.u('friend'), 1, 'active', v_line, v_seat, now() - interval '2 days')
    RETURNING id INTO v_m;
    PERFORM pg_temp.put('seat', v_seat::text);
    PERFORM pg_temp.put('claimed', v_m::text);

    INSERT INTO finance.order_lines (order_id, item_type, item_id, title, line_total_minor, currency, fulfilment,
                                     intake_answers)
    VALUES (pg_temp.u('order'), 'course_group_session', gen_random_uuid(), 'Probe quit', 0, 'USD', 'session',
            '{"goal": "Left early"}'::jsonb)
    RETURNING id INTO v_quit_line;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id, cancelled_at, joined_at)
    VALUES (pg_temp.u('cohort'), pg_temp.u('quitter'), 1, 'cancelled', v_quit_line, now(), now() - interval '1 day')
    RETURNING id INTO v_m;
    PERFORM pg_temp.put('quit', v_m::text);

    INSERT INTO finance.order_lines (order_id, item_type, item_id, title, line_total_minor, currency, fulfilment,
                                     intake_answers)
    VALUES (pg_temp.u('order'), 'course_group_session', gen_random_uuid(), 'Probe young', 0, 'USD', 'session',
            '{"goal": "My school is Probe Academy"}'::jsonb)
    RETURNING id INTO v_young_line;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id, joined_at)
    VALUES (pg_temp.u('cohort'), pg_temp.u('young'), 1, 'active', v_young_line, now() - interval '12 hours')
    RETURNING id INTO v_m;
    PERFORM pg_temp.put('young_seat', v_m::text);
END $$;
-- #endregion

-- #region 1. Grants
DO $$
BEGIN
    PERFORM pg_temp.ok(NOT has_function_privilege('anon', 'projects.get_session_answers(uuid)', 'EXECUTE'),
        '1 a guest cannot run projects.get_session_answers');
    PERFORM pg_temp.ok(has_function_privilege('authenticated', 'projects.get_session_answers(uuid)', 'EXECUTE'),
        '1 the signed-in role runs projects.get_session_answers');
    PERFORM pg_temp.ok(NOT has_function_privilege('anon', 'projects.fn_host_session_answers(jsonb, jsonb, text)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'projects.fn_host_session_answers(jsonb, jsonb, text)', 'EXECUTE')
        AND NOT has_function_privilege('service_role', 'projects.fn_host_session_answers(jsonb, jsonb, text)', 'EXECUTE'),
        '1 nobody runs the projection helper projects.fn_host_session_answers');
END $$;
-- #endregion

-- #region 2. Who reads
DO $$
DECLARE
    v_owner jsonb := pg_temp.read_as(pg_temp.u('owner'), pg_temp.u('project'));
    v_member jsonb := pg_temp.read_as(pg_temp.u('member'), pg_temp.u('project'));
BEGIN
    PERFORM pg_temp.ok(v_owner IS NOT NULL AND pg_catalog.jsonb_array_length(v_owner -> 'questions') = 5,
        '2 the engagement''s owner reads the listing''s five questions');
    PERFORM pg_temp.ok(v_member = v_owner, '2 an active member of the owning team reads the same');
    PERFORM pg_temp.ok(
        (SELECT pg_catalog.array_agg((b ->> 'membership_id')::uuid ORDER BY n)
           FROM pg_catalog.jsonb_array_elements(v_owner -> 'bookings') WITH ORDINALITY AS e (b, n))
        = ARRAY[pg_temp.u('seat'), pg_temp.u('claimed'), pg_temp.u('young_seat')],
        '2 one entry per live seat-holder, in booking order; the cancelled booking is not listed');
    PERFORM pg_temp.ok(pg_temp.read_as(pg_temp.u('buyer'), pg_temp.u('project')) IS NULL,
        '2 the buyer reads NULL (their own answers are theirs under RLS)');
    PERFORM pg_temp.ok(pg_temp.read_as(pg_temp.u('stranger'), pg_temp.u('project')) IS NULL,
        '2 a stranger reads NULL');
    PERFORM pg_temp.ok(pg_temp.u('other') IS NULL
        OR pg_temp.read_as(pg_temp.u('owner'), pg_temp.u('other')) IS NULL,
        '2 a project that is not a session reads NULL, even to its owner');
END $$;

-- A member who leaves the team stops reading.
UPDATE org.team_members SET status = 'left', left_at = now()
 WHERE team_id = pg_temp.u('team') AND user_id = pg_temp.u('member');
DO $$
BEGIN
    PERFORM pg_temp.ok(pg_temp.read_as(pg_temp.u('member'), pg_temp.u('project')) IS NULL,
        '2 a former team member reads NULL');
END $$;
-- #endregion

-- #region 3–4. What the host reads of the buyer's answers
DO $$
DECLARE
    v jsonb := pg_temp.entry(pg_temp.read_as(pg_temp.u('owner'), pg_temp.u('project')), pg_temp.u('seat'));
    a jsonb := v -> 'answers';
BEGIN
    PERFORM pg_temp.ok((v ->> 'seats')::integer = 2 AND v ->> 'status' = 'active' AND NOT (v ->> 'withheld')::boolean
        AND v ->> 'name' IS NOT NULL AND v -> 'sponsor_membership_id' = 'null'::jsonb,
        '3 the buyer''s entry carries their seats, status and name');
    PERFORM pg_temp.ok(a ->> 'goal' LIKE 'Ship it.%' AND a ->> 'goal' NOT LIKE '%probe.buyer@example.com%'
        AND a ->> 'goal' NOT LIKE '%07700 900123%',
        '3 free text reaches the host with the address and the phone number masked [' || (a ->> 'goal') || ']');
    PERFORM pg_temp.ok(a -> 'level' = '"practising"'::jsonb, '3 a choice among the seller''s options passes as given');
    PERFORM pg_temp.ok(a -> 'tracks' -> 0 = '"audio"'::jsonb
        AND a -> 'tracks' ->> 1 NOT LIKE '%probe.buyer@example.com%',
        '3 in a list, a {value}-shaped option passes and an answer outside the options is masked');
    PERFORM pg_temp.ok(a -> 'hours' = '6'::jsonb, '3 a number passes');
    PERFORM pg_temp.ok(a ->> 'retired' NOT LIKE '%07700 900123%',
        '3 an answer to a question the listing no longer asks is masked like text');
    PERFORM pg_temp.ok((a -> 'brief' -> 0 ->> 'fileId')::uuid = pg_temp.u('file')
        AND a -> 'brief' -> 0 ->> 'name' NOT LIKE '%probe.buyer@example.com%',
        '4 a file answer keeps its id and has its name masked [' || (a -> 'brief' -> 0 ->> 'name') || ']');
    PERFORM pg_temp.ok(a -> 'brief' -> 1 -> 'fileId' = 'null'::jsonb AND a -> 'brief' -> 1 ->> 'name' = 'Brief.pdf',
        '4 a file answer whose id is not a uuid loses it; a plain name passes');
END $$;
-- #endregion

-- #region 5. The claimed seat; a booking with no order line
DO $$
DECLARE
    v jsonb := pg_temp.entry(pg_temp.read_as(pg_temp.u('owner'), pg_temp.u('project')), pg_temp.u('claimed'));
BEGIN
    PERFORM pg_temp.ok((v ->> 'sponsor_membership_id')::uuid = pg_temp.u('seat') AND v -> 'answers' = '{}'::jsonb
        AND (v ->> 'seats')::integer = 1,
        '5 a seat claimed through the seat link is listed under its sponsor and answers nothing of its own');
END $$;

UPDATE projects.cohort_memberships SET order_line_id = NULL WHERE id = pg_temp.u('young_seat');
DO $$
DECLARE
    v jsonb := pg_temp.entry(pg_temp.read_as(pg_temp.u('owner'), pg_temp.u('project')), pg_temp.u('young_seat'));
BEGIN
    PERFORM pg_temp.ok(v -> 'answers' = '{}'::jsonb AND NOT (v ->> 'withheld')::boolean,
        '5 a booking with no order line reads {}');
END $$;
-- #endregion

-- #region 6. A holder who reads as a minor
UPDATE projects.cohort_memberships
   SET order_line_id = (SELECT l.id FROM finance.order_lines l WHERE l.title = 'Probe young'
                         AND l.order_id = pg_temp.u('order') ORDER BY l.created_at DESC LIMIT 1)
 WHERE id = pg_temp.u('young_seat');
UPDATE org.users_public SET dob = (CURRENT_DATE - interval '15 years')::date WHERE user_id = pg_temp.u('young');
DO $$
DECLARE
    v jsonb := pg_temp.entry(pg_temp.read_as(pg_temp.u('owner'), pg_temp.u('project')), pg_temp.u('young_seat'));
BEGIN
    PERFORM pg_temp.ok(org.fn_is_minor(pg_temp.u('young')), '6 the holder now reads as under 18');
    PERFORM pg_temp.ok((v ->> 'withheld')::boolean AND v -> 'answers' = '{}'::jsonb,
        '6 their answers are withheld from the host');
END $$;
-- #endregion

ROLLBACK;
