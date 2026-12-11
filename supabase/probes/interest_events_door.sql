-- interest_events_door.sql — probe: discovery telemetry is written only through its door (PRD-C36).
--
-- search.interest_events feeds a seller's listing analytics (MK-43) and catalogue.listings.view_count,
-- so no client role writes it: anon and authenticated hold no INSERT (00002520) and the table has no
-- INSERT policy (00002014). Its one writer is search.fn_record_interest_events, which only
-- service_role may execute (00002510) and which InterestBackendService calls after the events route's
-- rate limit, with the viewer it proved from their token as p_actor. The door stamps user_id and
-- created_at itself, ignores any other key, checks each event's type, entity, session and weight, and
-- refuses a malformed batch whole (22023); the BEFORE INSERT triggers still drop a minor's events, a
-- seller's own view and a repeat view within 30 minutes. Fixtures come from the seed; every probe row
-- carries a session key starting 'c36-'. One transaction, ROLLED BACK. Run after `deno task db:reset`:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q < supabase/probes/interest_events_door.sql
\set ON_ERROR_STOP on
\set QUIET on
BEGIN;

-- #region Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key);
$$;

-- One event as InterestBackendService sends it (toInterestRows' row shape), plus any extra keys.
CREATE FUNCTION pg_temp.ev(p_type text, p_entity text, p_session text, p_extra jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE sql AS $$
    SELECT pg_catalog.jsonb_build_object(
               'session_id', p_session,
               'event_type', p_type,
               'entity_id', p_entity,
               'entity_type', CASE WHEN p_entity IS NULL THEN NULL ELSE 'service' END,
               'query', NULL,
               'weight', CASE p_type WHEN 'impression' THEN 0.1 WHEN 'rail_depth' THEN 0 ELSE 1 END,
               'context', pg_catalog.jsonb_build_object('surface', 'explore.results')) || p_extra;
$$;

-- The door, called as the service role (how the app reaches it); answers the rows the triggers kept.
CREATE FUNCTION pg_temp.door(p_actor text, p_events jsonb) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_role text := pg_catalog.current_setting('role'); v integer;
BEGIN
    PERFORM pg_catalog.set_config('role', 'service_role', true);
    v := search.fn_record_interest_events(p_actor::uuid, p_events);
    PERFORM pg_catalog.set_config('role', v_role, true);
    RETURN v;
END $$;

-- The probe's own rows.
CREATE FUNCTION pg_temp.rows(p_session text DEFAULT NULL) RETURNS bigint LANGUAGE sql AS $$
    SELECT pg_catalog.count(*) FROM search.interest_events e
     WHERE e.session_id LIKE 'c36-%' AND (p_session IS NULL OR e.session_id = p_session);
$$;

-- A batch the door must refuse whole with 22023, leaving no row behind.
CREATE FUNCTION pg_temp.refused(p_events jsonb, p_what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_before bigint := pg_temp.rows();
BEGIN
    BEGIN
        PERFORM pg_temp.door(NULL, p_events);
        RAISE EXCEPTION 'PROBE FAIL: the door stored %', p_what;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    PERFORM pg_temp.ok(pg_temp.rows() = v_before, p_what || ' is refused whole (22023)');
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.s(text), pg_temp.ok(boolean, text),
    pg_temp.ev(text, text, text, jsonb) TO anon, authenticated, service_role;
-- #endregion

-- #region Fixture: a published personal service, its seller, an adult viewer, an adult to make 16
DO $$
DECLARE r record; v_viewer uuid; v_teen uuid;
BEGIN
    SELECT l.owner_user_id AS seller, l.service_blueprint_id AS entity INTO r
      FROM catalogue.listings l
     WHERE l.kind = 'service' AND l.status = 'published' AND l.owner_team_id IS NULL
     ORDER BY l.id LIMIT 1;
    IF r.entity IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: no published personal service — run `deno task db:reset`';
    END IF;
    SELECT u.user_id INTO v_viewer FROM org.users_public u
     WHERE u.user_id <> r.seller AND NOT org.fn_is_minor(u.user_id)
     ORDER BY u.username LIMIT 1;
    SELECT u.user_id INTO v_teen FROM org.users_public u
     WHERE u.user_id NOT IN (r.seller, v_viewer) AND NOT org.fn_is_minor(u.user_id)
     ORDER BY u.username DESC LIMIT 1;
    IF v_viewer IS NULL OR v_teen IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: the seed has too few adults — run `deno task db:reset`';
    END IF;
    PERFORM pg_catalog.set_config('probe.entity', r.entity::text, true);
    PERFORM pg_catalog.set_config('probe.seller', r.seller::text, true);
    PERFORM pg_catalog.set_config('probe.viewer', v_viewer::text, true);
    PERFORM pg_catalog.set_config('probe.teen', v_teen::text, true);
END $$;
-- #endregion

-- #region 1. No client role writes the table or runs the door
SELECT pg_temp.ok(NOT has_table_privilege('anon', 'search.interest_events', 'INSERT')
                  AND NOT has_table_privilege('authenticated', 'search.interest_events', 'INSERT')
                  AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(
                                      (SELECT c.relacl FROM pg_catalog.pg_class c
                                        WHERE c.oid = 'search.interest_events'::regclass)) a
                                   WHERE a.grantee = 0 AND a.privilege_type = 'INSERT'),
                  'PUBLIC, anon and authenticated hold no INSERT on search.interest_events');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p
                               WHERE p.schemaname = 'search' AND p.tablename = 'interest_events'
                                 AND p.cmd IN ('INSERT', 'ALL')),
                  'search.interest_events has no INSERT policy');
SELECT pg_temp.ok(has_table_privilege('authenticated', 'search.interest_events', 'SELECT')
                  AND EXISTS (SELECT 1 FROM pg_catalog.pg_policies p
                               WHERE p.schemaname = 'search' AND p.tablename = 'interest_events'
                                 AND p.cmd = 'SELECT'),
                  'a signed-in reader still reads their own events');
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'search.fn_record_interest_events(uuid,jsonb)', 'EXECUTE')
                  AND NOT has_function_privilege('authenticated', 'search.fn_record_interest_events(uuid,jsonb)', 'EXECUTE')
                  AND has_function_privilege('service_role', 'search.fn_record_interest_events(uuid,jsonb)', 'EXECUTE'),
                  'only service_role may execute search.fn_record_interest_events');
SELECT pg_temp.ok((SELECT NOT p.prosecdef AND 'search_path=""' = ANY (p.proconfig)
                     FROM pg_catalog.pg_proc p
                    WHERE p.oid = 'search.fn_record_interest_events(uuid,jsonb)'::regprocedure),
                  'the door is INVOKER with an empty search_path');

SELECT pg_catalog.set_config('request.jwt.claims',
           pg_catalog.json_build_object('sub', pg_temp.s('viewer'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    INSERT INTO search.interest_events (user_id, session_id, event_type, entity_id, entity_type, created_at)
    VALUES (pg_temp.s('viewer')::uuid, 'c36-direct-signed-in', 'view', pg_temp.s('entity')::uuid, 'service',
            '2001-01-01 00:00Z');
    RAISE EXCEPTION 'PROBE FAIL: a signed-in reader inserted an interest event directly';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  a signed-in reader''s direct INSERT is refused (42501)';
END $$;
DO $$
BEGIN
    PERFORM search.fn_record_interest_events(pg_temp.s('viewer')::uuid,
        pg_catalog.jsonb_build_array(pg_temp.ev('click', pg_temp.s('entity'), 'c36-rpc-signed-in')));
    RAISE EXCEPTION 'PROBE FAIL: a signed-in reader executed the door';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  a signed-in reader cannot execute the door (42501)';
END $$;
RESET ROLE;

SELECT pg_catalog.set_config('request.jwt.claims', '', true);
SET LOCAL ROLE anon;
DO $$
BEGIN
    INSERT INTO search.interest_events (session_id, event_type, entity_id, entity_type, created_at)
    VALUES ('c36-direct-guest', 'impression', pg_temp.s('entity')::uuid, 'service', '2001-01-01 00:00Z');
    RAISE EXCEPTION 'PROBE FAIL: a guest inserted an interest event directly';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  a guest''s direct INSERT is refused (42501)';
END $$;
DO $$
BEGIN
    PERFORM search.fn_record_interest_events(NULL,
        pg_catalog.jsonb_build_array(pg_temp.ev('impression', pg_temp.s('entity'), 'c36-rpc-guest')));
    RAISE EXCEPTION 'PROBE FAIL: a guest executed the door';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  a guest cannot execute the door (42501)';
END $$;
RESET ROLE;
SELECT pg_temp.ok(pg_temp.rows() = 0, 'nothing a client sent was stored');
-- #endregion

-- #region 2. The door writes as the proven viewer, on the server's clock
SELECT pg_catalog.set_config('probe.kept', pg_temp.door(pg_temp.s('viewer'), pg_catalog.jsonb_build_array(
    pg_temp.ev('impression', pg_temp.s('entity'), 'c36-viewer-tab',
               pg_catalog.jsonb_build_object('created_at', '2001-01-01T00:00:00Z', 'user_id', pg_temp.s('seller'),
                                             'id', '00000000-0000-4000-8000-00000000c036')),
    pg_temp.ev('click', pg_temp.s('entity'), 'c36-viewer-tab', '{"context": {"surface": "explore.results", "rail": "trending", "position": 3}}'),
    pg_temp.ev('rail_depth', NULL, 'c36-viewer-tab',
               '{"query": "logo", "context": {"surface": "explore.home", "rail": "trending", "depth": 0.5, "items": 12}}'),
    pg_temp.ev('view', pg_temp.s('entity'), 'c36-viewer-tab', '{"context": {"surface": "view.entity"}}')
))::text, true);
SELECT pg_temp.ok(pg_temp.s('kept') = '4' AND pg_temp.rows('c36-viewer-tab') = 4,
                  'a batch of an impression, a click, a rail depth and a view stores four rows');
SELECT pg_temp.ok((SELECT pg_catalog.bool_and(e.user_id = pg_temp.s('viewer')::uuid AND e.created_at = now())
                     FROM search.interest_events e WHERE e.session_id = 'c36-viewer-tab'),
                  'each row is the viewer''s, stamped now(): a supplied user_id or created_at is ignored');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM search.interest_events e
                               WHERE e.id = '00000000-0000-4000-8000-00000000c036'),
                  'a supplied id is ignored');
SELECT pg_temp.ok((SELECT pg_catalog.string_agg(e.event_type || ':' || e.weight::text, ',' ORDER BY e.event_type)
                     FROM search.interest_events e WHERE e.session_id = 'c36-viewer-tab')
                  = 'click:1.00,impression:0.10,rail_depth:0.00,view:1.00',
                  'each row carries its type''s weight');
SELECT pg_temp.ok((SELECT e.context = '{"surface": "explore.results", "rail": "trending", "position": 3}'::jsonb
                     FROM search.interest_events e WHERE e.session_id = 'c36-viewer-tab' AND e.event_type = 'click')
                  AND (SELECT e.entity_id IS NULL AND e.query = 'logo'
                         FROM search.interest_events e WHERE e.session_id = 'c36-viewer-tab' AND e.event_type = 'rail_depth'),
                  'context, query and a rail depth''s missing entity are stored as sent');
-- #endregion

-- #region 3. The triggers still keep the counts honest behind the door
SELECT pg_temp.ok(pg_temp.door(pg_temp.s('viewer'), pg_catalog.jsonb_build_array(
                      pg_temp.ev('view', pg_temp.s('entity'), 'c36-viewer-tab-2'))) = 0,
                  'the viewer''s repeat view inside 30 minutes is dropped, even from another tab');
SELECT pg_temp.ok(pg_temp.door(pg_temp.s('seller'), pg_catalog.jsonb_build_array(
                      pg_temp.ev('view', pg_temp.s('entity'), 'c36-seller-tab'))) = 0
                  AND pg_temp.rows('c36-seller-tab') = 0,
                  'the seller''s own view is dropped');
-- Written, then read in a statement of its own: a statement does not see rows its own call inserted.
SELECT pg_catalog.set_config('probe.guest_kept', pg_temp.door(NULL, pg_catalog.jsonb_build_array(
           pg_temp.ev('view', pg_temp.s('entity'), 'c36-guest-tab')))::text, true);
SELECT pg_temp.ok(pg_temp.s('guest_kept') = '1'
                  AND (SELECT e.user_id IS NULL FROM search.interest_events e WHERE e.session_id = 'c36-guest-tab'),
                  'a guest''s view is stored unattributed');
SELECT pg_temp.ok(pg_temp.door(NULL, pg_catalog.jsonb_build_array(
                      pg_temp.ev('view', pg_temp.s('entity'), 'c36-guest-tab'))) = 0,
                  'the guest''s repeat in the same session is dropped');

UPDATE org.users_public SET dob = (CURRENT_DATE - INTERVAL '16 years')::date
 WHERE user_id = pg_temp.s('teen')::uuid;
SELECT pg_temp.ok(org.fn_is_minor(pg_temp.s('teen')::uuid), 'fixture: the second adult is now 16');
SELECT pg_temp.ok(pg_temp.door(pg_temp.s('teen'), pg_catalog.jsonb_build_array(
                      pg_temp.ev('impression', pg_temp.s('entity'), 'c36-teen-tab'),
                      pg_temp.ev('click', pg_temp.s('entity'), 'c36-teen-tab'))) = 0
                  AND pg_temp.rows('c36-teen-tab') = 0,
                  'a 16-year-old''s events are dropped (Decision #208)');
-- #endregion

-- #region 4. A malformed batch is refused whole
SELECT pg_temp.refused('{}', 'a batch that is not an array');
SELECT pg_temp.refused('[]', 'an empty batch');
SELECT pg_temp.refused((SELECT pg_catalog.jsonb_agg(pg_temp.ev('impression', pg_temp.s('entity'), 'c36-bulk-tab'))
                          FROM pg_catalog.generate_series(1, 51)), 'a batch of 51 events');
SELECT pg_temp.refused('[1]', 'an event that is not an object');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('hire', pg_temp.s('entity'), 'c36-bad-tab')),
                       'an event type the route never writes (hire)');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('search', pg_temp.s('entity'), 'c36-bad-tab')),
                       'a reserved event type (search)');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('click', pg_temp.s('entity'), 'c36-bad-tab', '{"weight": 50}')),
                       'a click weighted 50');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('impression', pg_temp.s('entity'), 'c36-bad-tab', '{"weight": 1}')),
                       'an impression weighted as a click');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('view', pg_temp.s('entity'), 'c36-bad-tab', '{"entity_type": "article"}')),
                       'a view of an article');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('click', pg_temp.s('entity'), 'c36-bad-tab', '{"entity_type": "wallet"}')),
                       'a click on an unknown entity type');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('click', NULL, 'c36-bad-tab')), 'a click with no entity');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('rail_depth', pg_temp.s('entity'), 'c36-bad-tab')),
                       'a rail depth naming an entity');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('click', pg_temp.s('entity'), NULL)), 'an event with no session key');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('click', pg_temp.s('entity'), 'c36-x')), 'a session key under 8 characters');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(pg_temp.ev('click', pg_temp.s('entity'), 'c36-bad-tab', '{"context": "x"}')),
                       'a context that is not an object');
SELECT pg_temp.refused(pg_catalog.jsonb_build_array(
                           pg_temp.ev('click', pg_temp.s('entity'), 'c36-mixed-tab'),
                           pg_temp.ev('click', pg_temp.s('entity'), 'c36-mixed-tab', '{"weight": 2}')),
                       'a good event beside a malformed one');
-- #endregion

ROLLBACK;
