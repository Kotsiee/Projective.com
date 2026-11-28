-- =============================================================================================
-- Probe: two submissions inserted at once on one stage get distinct numbers (PM-WP9; Decision #338
-- ruling P7, audit D14). A submission's number is its address inside the stage
-- (`/submissions/stg-…/<handle>/<number>`), so it is assigned at INSERT, drafts included, by
-- trg_assign_submission_number under the stage's numbering lock (projects.fn_next_submission_number).
--
-- Two real sessions (dblink 'a' and 'b') act as the stage's assignee. A inserts a draft and keeps its
-- transaction open; B inserts a draft on the same stage and must wait on A's numbering lock; A commits;
-- B completes and commits. Both rows exist, and their numbers differ by one.
--   Control: a third draft sent through projects.send_submission_draft keeps its insert number.
--
-- COMMITS. A race needs both sessions to commit, so this probe cannot run inside a rolled-back
-- transaction. It refuses the shared dev database `postgres` unless `probe.allow_commit` is on (the
-- --disposable pass of `deno task test:probes`), and removes the rows it committed at the end. To run
-- it alone against a disposable copy, as `supabase_admin` (dblink needs a superuser) with ACLs kept:
--   docker exec supabase_db_Projective sh -c "psql -U postgres -c 'DROP DATABASE IF EXISTS sub_probe' \
--     -c 'CREATE DATABASE sub_probe' && pg_dump -U supabase_admin -d postgres --no-owner \
--     | psql -U supabase_admin -d sub_probe -q >/dev/null 2>&1"
--   docker exec -i supabase_db_Projective psql -U supabase_admin -d sub_probe -v ON_ERROR_STOP=1 \
--     < supabase/probes/submission_number_concurrency.sql
--   docker exec supabase_db_Projective psql -U postgres -c 'DROP DATABASE sub_probe'
-- =============================================================================================

-- #region 0. Guard, extension, fixture
DO $$
BEGIN
    IF current_database() = 'postgres' AND current_setting('probe.allow_commit', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'submission_number_concurrency COMMITS — run it in the --disposable pass or on a copy (see header)';
    END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SET search_path = public, extensions;

-- A solo-assigned ticket in progress, on a stage no team holds.
CREATE TEMP TABLE probe_fixture AS
SELECT ps.id AS stage, t.id AS ticket, t.current_assignee_id AS assignee
  FROM projects.tickets t
  JOIN projects.project_stages ps ON ps.id = t.current_stage_id
  JOIN projects.projects p ON p.id = t.project_id
 WHERE t.current_assignee_id IS NOT NULL AND t.current_assignee_id <> p.owner_user_id
   AND t.status = 'in_progress'
   AND NOT EXISTS (SELECT 1 FROM projects.stage_assignments sa
                    WHERE sa.project_stage_id = ps.id AND sa.assignee_type = 'team'
                      AND sa.status IN ('assigned', 'accepted'))
 ORDER BY t.id LIMIT 1;

DO $$
BEGIN
    IF (SELECT count(*) FROM probe_fixture) <> 1 THEN
        RAISE EXCEPTION 'FAIL no fixture: need a solo-assigned ticket in progress (deno task db:reset)';
    END IF;
END $$;

CREATE TEMP TABLE probe_results (n serial, scenario text, verdict text, detail text);

CREATE FUNCTION pg_temp.fx(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT CASE p_key WHEN 'stage' THEN stage WHEN 'ticket' THEN ticket ELSE assignee END FROM probe_fixture;
$$;
-- #endregion

-- #region 1. Helpers (coordinator session only)
-- Open a session acting as p_sub inside an open transaction. `try_sql` returns its query's first
-- column as text, or 'refused <SQLSTATE> <message>'.
CREATE FUNCTION pg_temp.probe_open(p_conn text, p_sub uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM dblink_connect(p_conn, 'dbname=' || current_database());
    PERFORM dblink_exec(p_conn, $q$
        CREATE FUNCTION pg_temp.try_sql(q text) RETURNS text LANGUAGE plpgsql AS $f$
        DECLARE r text;
        BEGIN
            EXECUTE q INTO r;
            RETURN COALESCE(r, 'ok');
        EXCEPTION WHEN OTHERS THEN
            RETURN 'refused ' || SQLSTATE || ' ' || SQLERRM;
        END $f$ $q$);
    PERFORM dblink_exec(p_conn, 'GRANT EXECUTE ON FUNCTION pg_temp.try_sql(text) TO PUBLIC');
    PERFORM dblink_exec(p_conn, format('SET request.jwt.claims TO %L',
        json_build_object('sub', p_sub, 'role', 'authenticated')::text));
    PERFORM dblink_exec(p_conn, format('SET request.jwt.claim.sub TO %L', p_sub));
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

CREATE FUNCTION pg_temp.probe_record(p_scenario text, p_ok boolean, p_detail text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO probe_results (scenario, verdict, detail)
    VALUES (p_scenario, CASE WHEN p_ok THEN 'PASS' ELSE 'FAIL' END, p_detail);
    RAISE NOTICE '% %: %', CASE WHEN p_ok THEN 'PASS' ELSE 'FAIL' END, p_scenario, p_detail;
END $$;

-- A draft INSERT, returning the new row's id.
CREATE FUNCTION pg_temp.draft_sql(p_title text) RETURNS text LANGUAGE sql AS $$
    SELECT format(
        'INSERT INTO projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status) '
        || 'VALUES (%L, %L, %L, %L, %L) RETURNING id::text',
        pg_temp.fx('stage'), pg_temp.fx('ticket'), pg_temp.fx('assignee'), p_title, 'draft');
$$;
-- #endregion

-- #region 2. Two drafts inserted at once on one stage
DO $$
DECLARE
    ra text;
    rb text;
    v_pid int;
    v_tries int := 0;
    v_blocked boolean := false;
    na int;
    nb int;
BEGIN
    PERFORM pg_temp.probe_open('a', pg_temp.fx('assignee'));
    PERFORM pg_temp.probe_open('b', pg_temp.fx('assignee'));

    SELECT r INTO ra FROM dblink('a', format('SELECT pg_temp.try_sql(%L)', pg_temp.draft_sql('Race draft A'))) AS t(r text);
    SELECT p INTO v_pid FROM dblink('b', 'SELECT pg_backend_pid()') AS t(p int);
    PERFORM dblink_send_query('b', format('SELECT pg_temp.try_sql(%L)', pg_temp.draft_sql('Race draft B')));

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

    SELECT number INTO na FROM projects.stage_submissions WHERE id::text = ra;
    SELECT number INTO nb FROM projects.stage_submissions WHERE id::text = rb;
    PERFORM pg_temp.probe_record('race: both drafts are filed',
        ra NOT LIKE 'refused%' AND rb NOT LIKE 'refused%',
        format('A=%s; B=%s', ra, rb));
    PERFORM pg_temp.probe_record('race: B waited on A''s numbering lock', v_blocked,
        CASE WHEN v_blocked THEN 'blocked on A' ELSE 'never blocked' END);
    PERFORM pg_temp.probe_record('race: the two numbers are distinct and consecutive',
        na IS NOT NULL AND nb IS NOT NULL AND nb = na + 1,
        format('A numbered %s, B numbered %s', na, nb));
EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.probe_close();
    RAISE;
END $$;
-- #endregion

-- #region 3. Control: sending keeps the number
DO $$
DECLARE
    rc text;
    v_before int;
    v_after int;
    v_sent text;
BEGIN
    PERFORM pg_temp.probe_open('a', pg_temp.fx('assignee'));
    SELECT r INTO rc FROM dblink('a', format('SELECT pg_temp.try_sql(%L)', pg_temp.draft_sql('Race draft C'))) AS t(r text);
    PERFORM dblink_exec('a', 'COMMIT');
    SELECT number INTO v_before FROM projects.stage_submissions WHERE id::text = rc;
    PERFORM dblink_exec('a', 'BEGIN');
    SELECT r INTO v_sent FROM dblink('a', format('SELECT pg_temp.try_sql(%L)',
        format('SELECT (projects.send_submission_draft(%L) ->> %L)', rc, 'number'))) AS t(r text);
    PERFORM dblink_exec('a', 'COMMIT');
    PERFORM pg_temp.probe_close();
    SELECT number INTO v_after FROM projects.stage_submissions WHERE id::text = rc;
    PERFORM pg_temp.probe_record('send: the number given at insert is kept',
        v_before IS NOT NULL AND v_after = v_before AND v_sent = v_before::text,
        format('inserted %s, sent %s (door answered %s)', v_before, v_after, v_sent));
EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.probe_close();
    RAISE;
END $$;
-- #endregion

-- #region 4. Clean-up and verdict
-- The committed rows, and what the send left behind (the ticket's move into Review and its history,
-- the review clock's queued reminders): the fixture ticket goes back to where it was.
DO $$
DECLARE v_ids uuid[];
BEGIN
    SELECT array_agg(id) INTO v_ids FROM projects.stage_submissions
     WHERE ticket_id = pg_temp.fx('ticket') AND title IN ('Race draft A', 'Race draft B', 'Race draft C');
    SET LOCAL session_replication_role = replica;
    DELETE FROM comms.notification_queue WHERE entity_table = 'projects.stage_submissions' AND entity_id = ANY (v_ids);
    DELETE FROM projects.submission_files WHERE submission_id = ANY (v_ids);
    DELETE FROM projects.stage_submissions WHERE id = ANY (v_ids);
    UPDATE projects.tickets SET status = 'in_progress' WHERE id = pg_temp.fx('ticket');
    SET LOCAL session_replication_role = origin;
END $$;

SELECT n, verdict, scenario, detail FROM probe_results ORDER BY n;

DO $$
DECLARE v_fail int;
BEGIN
    SELECT count(*) INTO v_fail FROM probe_results WHERE verdict = 'FAIL';
    IF v_fail > 0 THEN
        RAISE EXCEPTION 'FAIL % of % scenarios', v_fail, (SELECT count(*) FROM probe_results);
    END IF;
    RAISE NOTICE 'PASS all % scenarios', (SELECT count(*) FROM probe_results);
END $$;
-- #endregion
