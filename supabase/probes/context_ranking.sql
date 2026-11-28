-- =============================================================================================
-- Probe: context-aware ranking for signed-in viewers (COMMS SR3; Decision #585; Decision #339, the
-- P3 row on flag (c); CAS S25). search.fn_nearest_for_viewer averages the stored vectors of what the
-- signed-in caller clicked, saved, viewed, hired, applied to and messaged about in the last 90 days
-- (event weight × a 14-day half-life) into one normalised vector, inside the database, and answers
-- the nearest public rows as ids and scores. Below 5 such events it answers nothing; the caller's
-- own entities are never in it; anon may not call it; no column of its result is a vector.
--
-- Rollback-safe: one transaction, ends in ROLLBACK. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/context_ranking.sql
--
-- Fixture: every stored vector is set aside, then the published services are embedded on two axes,
-- the three newest as "design" (near e1) and the rest as "other" (near e2). Two adult seeded people
-- with no listing among those services stand in as viewers A and B; their own interest events are
-- set aside, A is given 6 clicks on two design services and B 2 clicks. Every case runs and reports;
-- any FAIL aborts at the end.
-- =============================================================================================

BEGIN;

-- #region Helpers
CREATE TEMP TABLE probe_fails (label text);
CREATE TEMP TABLE probe_design (service_id uuid PRIMARY KEY);
CREATE TEMP TABLE probe_viewers (label text PRIMARY KEY, user_id uuid NOT NULL);

CREATE FUNCTION pg_temp.check(p_label text, p_ok boolean, p_why text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF COALESCE(p_ok, false) THEN
        RAISE NOTICE 'PASS %', p_label;
    ELSE
        INSERT INTO probe_fails VALUES (p_label);
        RAISE NOTICE 'FAIL % — %', p_label, p_why;
    END IF;
END $$;

-- A unit vector leaning on axis p_axis (1-based), with a small tilt on axis 3 so no two are equal.
CREATE FUNCTION pg_temp.leaning(p_axis int, p_tilt double precision) RETURNS public.vector LANGUAGE sql IMMUTABLE AS $$
    SELECT public.l2_normalize(array_agg(
               CASE WHEN g = p_axis THEN 1.0 WHEN g = 3 THEN p_tilt ELSE 0.0 END ORDER BY g
           )::public.vector(1024))
      FROM generate_series(1, 1024) g;
$$;

-- Act as a signed-in person: their claims, then the client role PostgREST would use.
CREATE FUNCTION pg_temp.as_viewer(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
END $$;
-- #endregion

-- #region Fixture
UPDATE search.profiles_index SET embedding = NULL WHERE embedding IS NOT NULL;
UPDATE search.projects_index SET embedding = NULL WHERE embedding IS NOT NULL;
UPDATE search.services_index SET embedding = NULL WHERE embedding IS NOT NULL;
UPDATE search.catalogue_index SET embedding = NULL WHERE embedding IS NOT NULL;

INSERT INTO probe_design (service_id)
SELECT si.service_id FROM search.services_index si WHERE si.is_public
 ORDER BY si.service_id DESC LIMIT 3;

UPDATE search.services_index si
   SET embedding = CASE WHEN d.service_id IS NOT NULL
                        THEN pg_temp.leaning(1, 0.05 * (row_number_tilt.n))
                        ELSE pg_temp.leaning(2, 0.05 * (row_number_tilt.n)) END
  FROM (SELECT s.service_id, row_number() OVER (ORDER BY s.service_id) AS n
          FROM search.services_index s WHERE s.is_public) row_number_tilt
  LEFT JOIN probe_design d ON d.service_id = row_number_tilt.service_id
 WHERE si.service_id = row_number_tilt.service_id;

-- Two adults who own no listing, team listing or project among the fixture services.
INSERT INTO probe_viewers (label, user_id)
SELECT CASE WHEN rn = 1 THEN 'A' ELSE 'B' END, user_id
  FROM (
    SELECT u.user_id, row_number() OVER (ORDER BY u.user_id) AS rn
      FROM org.users_public u
     WHERE NOT org.fn_is_minor(u.user_id)
       AND NOT EXISTS (SELECT 1 FROM catalogue.listings l
                        WHERE l.owner_user_id = u.user_id
                           OR l.owner_team_id IN (SELECT tm.team_id FROM org.team_members tm
                                                   WHERE tm.user_id = u.user_id))
  ) people
 WHERE rn <= 2;

DELETE FROM search.interest_events e USING probe_viewers v WHERE e.user_id = v.user_id;

-- A: 6 clicks on the two newest design services, spread over the last fortnight.
INSERT INTO search.interest_events (user_id, event_type, entity_type, entity_id, weight, created_at)
SELECT (SELECT user_id FROM probe_viewers WHERE label = 'A'), 'click', 'service', d.service_id, 1.0,
       now() - (g || ' days')::interval
  FROM (SELECT service_id FROM probe_design ORDER BY service_id DESC LIMIT 2) d
 CROSS JOIN generate_series(1, 3) g;

-- B: 2 clicks, under the minimum of 5.
INSERT INTO search.interest_events (user_id, event_type, entity_type, entity_id, weight, created_at)
SELECT (SELECT user_id FROM probe_viewers WHERE label = 'B'), 'click', 'service', d.service_id, 1.0, now()
  FROM (SELECT service_id FROM probe_design ORDER BY service_id DESC LIMIT 2) d;

-- A's old history: 9 clicks on an "other" service four months ago count for nothing.
INSERT INTO search.interest_events (user_id, event_type, entity_type, entity_id, weight, created_at)
SELECT (SELECT user_id FROM probe_viewers WHERE label = 'A'), 'click', 'service',
       (SELECT si.service_id FROM search.services_index si
         WHERE si.is_public AND si.service_id NOT IN (SELECT service_id FROM probe_design)
         ORDER BY si.service_id LIMIT 1), 1.0, now() - interval '120 days'
  FROM generate_series(1, 9);

DO $$
BEGIN
    PERFORM pg_temp.check('the fixture has two viewers, three design services and at least two others',
        (SELECT count(*) FROM probe_viewers) = 2
        AND (SELECT count(*) FROM probe_design) = 3
        AND (SELECT count(*) FROM search.services_index WHERE is_public AND embedding IS NOT NULL) >= 5,
        'seed too small: run deno task db:reset');
END $$;
-- #endregion

-- #region The function's shape and settings
DO $$
DECLARE
    v_cfg text[];
    v_vector_cols int;
BEGIN
    SELECT p.proconfig INTO v_cfg FROM pg_proc p
     WHERE p.oid = 'search.fn_nearest_for_viewer(text[],uuid[],integer)'::regprocedure;
    PERFORM pg_temp.check('fn_nearest_for_viewer pins search_path = '''' and carries SR1''s HNSW settings',
        'search_path=""' = ANY (v_cfg) AND 'hnsw.ef_search=200' = ANY (v_cfg)
        AND 'hnsw.iterative_scan=relaxed_order' = ANY (v_cfg), format('proconfig %s', v_cfg));
    SELECT count(*) INTO v_vector_cols
      FROM pg_proc p, unnest(p.proallargtypes, p.proargmodes) AS a(t, m)
     WHERE p.oid = 'search.fn_nearest_for_viewer(text[],uuid[],integer)'::regprocedure
       AND m = 't' AND t = 'public.vector'::regtype;
    PERFORM pg_temp.check('no column of its result is a vector', v_vector_cols = 0,
        format('%s vector columns', v_vector_cols));
    PERFORM pg_temp.check('anon may not execute it',
        NOT has_function_privilege('anon', 'search.fn_nearest_for_viewer(text[],uuid[],integer)', 'EXECUTE'),
        'anon holds EXECUTE');
    PERFORM pg_temp.check('PUBLIC may not execute it',
        NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
                     WHERE p.oid = 'search.fn_nearest_for_viewer(text[],uuid[],integer)'::regprocedure
                       AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
        'PUBLIC holds EXECUTE');
    PERFORM pg_temp.check('authenticated may execute it',
        has_function_privilege('authenticated', 'search.fn_nearest_for_viewer(text[],uuid[],integer)', 'EXECUTE'),
        'authenticated lacks EXECUTE');
END $$;
-- #endregion

-- #region Viewer A: 6 clicks on design services
CREATE TEMP TABLE probe_a AS SELECT * FROM search.fn_nearest_for_viewer(NULL, NULL, 1) WITH NO DATA;
GRANT ALL ON probe_a TO authenticated;
SELECT pg_temp.as_viewer((SELECT user_id FROM probe_viewers WHERE label = 'A'));
INSERT INTO probe_a SELECT * FROM search.fn_nearest_for_viewer(ARRAY['service_blueprint'], '{}'::uuid[], 10);
RESET role;
SELECT set_config('request.jwt.claims', '', true);

DO $$
DECLARE
    v_top3 int;
    v_rows int;
    v_kinds text[];
BEGIN
    SELECT count(*) INTO v_rows FROM probe_a;
    SELECT count(*) INTO v_top3
      FROM (SELECT entity_id FROM probe_a ORDER BY score DESC LIMIT 3) t
      JOIN probe_design d ON d.service_id = t.entity_id;
    SELECT array_agg(DISTINCT entity_type) INTO v_kinds FROM probe_a;
    PERFORM pg_temp.check('A gets the services nearest their context', v_rows >= 5,
        format('%s rows', v_rows));
    PERFORM pg_temp.check('A''s nearest rows lean to design: the three design services lead',
        v_top3 = 3, format('%s of the top 3 are design services', v_top3));
    PERFORM pg_temp.check('A''s rows are only the kind asked for', v_kinds = ARRAY['service_blueprint'],
        format('kinds %s', v_kinds));
    PERFORM pg_temp.check('the 120-day-old clicks on an other service count for nothing',
        (SELECT max(score) FROM probe_a a WHERE a.entity_id NOT IN (SELECT service_id FROM probe_design))
        < (SELECT min(score) FROM probe_a a JOIN probe_design d ON d.service_id = a.entity_id),
        'an other service outscored a design one');
END $$;
-- #endregion

-- #region Viewer B (2 events), anon, and the caller's own entities
DO $$
DECLARE
    v_rows int;
    v_state text := 'ok';
BEGIN
    PERFORM pg_temp.as_viewer((SELECT user_id FROM probe_viewers WHERE label = 'B'));
    SELECT count(*) INTO v_rows FROM search.fn_nearest_for_viewer(NULL, '{}'::uuid[], 10);
    PERFORM set_config('role', 'postgres', true);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM pg_temp.check('a viewer with 2 events gets no rows', v_rows = 0, format('%s rows', v_rows));

    PERFORM set_config('role', 'anon', true);
    BEGIN
        PERFORM * FROM search.fn_nearest_for_viewer(NULL, '{}'::uuid[], 10);
    EXCEPTION WHEN insufficient_privilege THEN
        v_state := SQLSTATE;
    END;
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.check('anon is refused (42501)', v_state = '42501', format('state %s', v_state));
END $$;

-- A owns one design service now: it leaves A's context answer, the rest still lead.
UPDATE catalogue.listings l
   SET owner_user_id = (SELECT user_id FROM probe_viewers WHERE label = 'A'), owner_team_id = NULL
 WHERE l.service_blueprint_id = (SELECT service_id FROM probe_design ORDER BY service_id LIMIT 1);

DO $$
DECLARE
    v_listing uuid := (SELECT service_id FROM probe_design ORDER BY service_id LIMIT 1);
    v_own int;
    v_rows int;
BEGIN
    PERFORM pg_temp.as_viewer((SELECT user_id FROM probe_viewers WHERE label = 'A'));
    SELECT count(*), count(*) FILTER (WHERE n.entity_id = v_listing)
      INTO v_rows, v_own
      FROM search.fn_nearest_for_viewer(ARRAY['service_blueprint'], '{}'::uuid[], 10) n;
    PERFORM set_config('role', 'postgres', true);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM pg_temp.check('the viewer''s own listing is never in their answer', v_own = 0 AND v_rows > 0,
        format('%s rows, own listing %s times', v_rows, v_own));
END $$;
-- #endregion

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM probe_fails) THEN
        RAISE EXCEPTION 'context_ranking: % check(s) failed: %',
            (SELECT count(*) FROM probe_fails), (SELECT string_agg(label, '; ') FROM probe_fails);
    END IF;
END $$;

ROLLBACK;
