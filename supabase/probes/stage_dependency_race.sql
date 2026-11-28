-- =============================================================================================
-- Probe: two opposite stage dependencies written at once (PM-D7a, Decision #593; audit C1).
--
-- Two real sessions (dblink 'a' and 'b'), both the project's owner under RLS. A makes One wait for
-- Two and holds its transaction open; B makes Two wait for One and must block on A's per-project lock
-- (`projects.fn_guard_stage_dependency` takes pg_advisory_xact_lock before it walks); A commits; B's
-- walk then sees A's edge and is refused 23514 `dependency_cycle`. Exactly one edge is stored, and no
-- loop. Without the lock both would pass, each walk reading the other's edge as not yet there.
--
-- COMMITS. A race needs both sessions to commit, so this probe cannot run inside a rolled-back
-- transaction. It refuses the shared dev database `postgres` unless probe.allow_commit is on (the
-- `--disposable` pass of `deno task test:probes:fresh`, right after a reset); run it by hand against a
-- disposable copy, as seat_fill_concurrency.sql's header shows, as `supabase_admin` (dblink needs a
-- superuser). Its fixture project is written with triggers off and deleted at the end. A clean run
-- prints only PASS notices and exits 0; any FAIL exits non-zero.
-- =============================================================================================

-- #region 0. Guard, extension, fixture
DO $$
BEGIN
    IF current_database() = 'postgres' AND current_setting('probe.allow_commit', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'stage_dependency_race COMMITS — run it against a disposable copy (see header), not the shared dev DB';
    END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SET search_path = public, extensions;

CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);
CREATE TEMP TABLE probe_verdict (fails text);
INSERT INTO probe_ids
SELECT 'owner', p.owner_user_id
  FROM projects.projects p
 WHERE p.client_business_id IS NULL AND NOT p.is_personal AND NOT org.fn_is_minor(p.owner_user_id)
 ORDER BY p.created_at, p.id
 LIMIT 1;
INSERT INTO probe_ids VALUES ('project', gen_random_uuid()), ('one', gen_random_uuid()), ('two', gen_random_uuid());

CREATE FUNCTION pg_temp.pid(p_k text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_k;
$$;

DO $$
BEGIN
    IF pg_temp.pid('owner') IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: need an adult individual project owner (deno task db:reset)';
    END IF;
END $$;

-- A draft project of the owner's with two stages that start with the project, written with triggers
-- off so nothing else (rooms, caps, slugs' retries) is part of the fixture.
SET session_replication_role = replica;
INSERT INTO projects.projects (id, owner_user_id, title, slug, status, visibility, currency)
VALUES (pg_temp.pid('project'), pg_temp.pid('owner'), 'D7a race probe', security.mint_slug('prj'),
        'draft', 'unlisted', 'USD');
INSERT INTO projects.project_stages (id, project_id, name, slug, sort_order)
VALUES (pg_temp.pid('one'), pg_temp.pid('project'), 'One', security.mint_slug('stg'), 0),
       (pg_temp.pid('two'), pg_temp.pid('project'), 'Two', security.mint_slug('stg'), 1);
SET session_replication_role = origin;
-- #endregion

-- #region 1. Helpers (coordinator session only)
CREATE FUNCTION pg_temp.probe_open(p_conn text, p_sub uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM dblink_connect(p_conn, 'dbname=' || current_database());
    PERFORM dblink_exec(p_conn, $q$
        CREATE FUNCTION pg_temp.try_sql(q text) RETURNS text LANGUAGE plpgsql AS $f$
        DECLARE d text;
        BEGIN
            EXECUTE q;
            RETURN 'ok';
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL;
            RETURN 'refused ' || SQLSTATE || ' ' || COALESCE(NULLIF(d, ''), '-') || ' ' || SQLERRM;
        END $f$ $q$);
    -- A function postgres creates gets no PUBLIC EXECUTE (00002500), and this session runs it as
    -- authenticated; the grant dies with the temporary function.
    PERFORM dblink_exec(p_conn, 'GRANT EXECUTE ON FUNCTION pg_temp.try_sql(text) TO PUBLIC');
    PERFORM dblink_exec(p_conn, format('SET request.jwt.claims TO %L',
        json_build_object('sub', p_sub, 'role', 'authenticated')::text));
    PERFORM dblink_exec(p_conn, 'SET ROLE authenticated');
    PERFORM dblink_exec(p_conn, 'BEGIN');
END $$;

CREATE FUNCTION pg_temp.probe_close() RETURNS void
LANGUAGE plpgsql AS $$
DECLARE c text;
BEGIN
    FOREACH c IN ARRAY ARRAY['a', 'b'] LOOP
        IF c = ANY (COALESCE(dblink_get_connections(), '{}')) THEN
            PERFORM dblink_disconnect(c);
        END IF;
    END LOOP;
END $$;

CREATE FUNCTION pg_temp.edge(p_stage text, p_waits_for text) RETURNS text LANGUAGE sql AS $$
    SELECT format(
        'UPDATE projects.project_stages SET start_trigger_type = ''dependent_on_stage'', '
        || 'start_dependency_stage_id = %L WHERE id = %L',
        pg_temp.pid(p_waits_for), pg_temp.pid(p_stage));
$$;
-- #endregion

-- #region 2. One waits for Two (A) against Two waits for One (B), at once
DO $$
DECLARE
    ra text;
    rb text;
    v_pid int;
    v_tries int := 0;
    v_blocked boolean := false;
    v_edges int;
    v_fails text := '';
BEGIN
    PERFORM pg_temp.probe_open('a', pg_temp.pid('owner'));
    PERFORM pg_temp.probe_open('b', pg_temp.pid('owner'));

    SELECT r INTO ra FROM dblink('a', format('SELECT pg_temp.try_sql(%L)', pg_temp.edge('one', 'two'))) AS t(r text);
    SELECT p INTO v_pid FROM dblink('b', 'SELECT pg_backend_pid()') AS t(p int);
    PERFORM dblink_send_query('b', format('SELECT pg_temp.try_sql(%L)', pg_temp.edge('two', 'one')));

    LOOP
        v_blocked := cardinality(pg_blocking_pids(v_pid)) > 0;
        EXIT WHEN v_blocked OR dblink_is_busy('b') = 0 OR v_tries >= 200;
        v_tries := v_tries + 1;
        PERFORM pg_sleep(0.05);
    END LOOP;

    PERFORM dblink_exec('a', 'COMMIT');
    SELECT r INTO rb FROM dblink_get_result('b') AS t(r text);
    PERFORM * FROM dblink_get_result('b') AS t(r text);
    PERFORM dblink_exec('b', 'COMMIT');
    PERFORM pg_temp.probe_close();

    SELECT count(*) INTO v_edges FROM projects.project_stages
     WHERE project_id = pg_temp.pid('project') AND start_dependency_stage_id IS NOT NULL;

    IF ra = 'ok' THEN RAISE NOTICE 'PASS A: One waits for Two'; ELSE v_fails := v_fails || ' A: ' || ra; END IF;
    IF v_blocked THEN
        RAISE NOTICE 'PASS B queued on A''s per-project lock';
    ELSE
        v_fails := v_fails || ' B never blocked on A;';
    END IF;
    IF rb LIKE 'refused 23514 dependency_cycle %' THEN
        RAISE NOTICE 'PASS B: Two waiting for One is refused once A has committed (%)', rb;
    ELSE
        v_fails := v_fails || ' B: ' || COALESCE(rb, '<null>') || ';';
    END IF;
    IF v_edges = 1 AND (SELECT start_dependency_stage_id FROM projects.project_stages WHERE id = pg_temp.pid('one'))
                       = pg_temp.pid('two') THEN
        RAISE NOTICE 'PASS exactly one edge is stored, and no loop';
    ELSE
        v_fails := v_fails || format(' %s edges stored;', v_edges);
    END IF;

    INSERT INTO probe_verdict VALUES (v_fails);
EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.probe_close();
    RAISE;
END $$;
-- #endregion

-- #region 3. The fixture goes, whatever the verdict; then the verdict
SET session_replication_role = replica;
DELETE FROM projects.project_stages WHERE project_id = pg_temp.pid('project');
DELETE FROM projects.projects WHERE id = pg_temp.pid('project');
SET session_replication_role = origin;

DO $$
BEGIN
    IF (SELECT fails FROM probe_verdict) <> '' THEN
        RAISE EXCEPTION 'FAIL%', (SELECT fails FROM probe_verdict);
    END IF;
END $$;
-- #endregion
