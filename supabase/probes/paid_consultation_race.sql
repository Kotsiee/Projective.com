-- =============================================================================================
-- Probe: two concurrent first paid requests to one host mint ONE Consultations engagement
-- (projects.fn_consultation_engagement_for, SCH-WP6; Decision #343, ruling C1, Option C).
--
-- Two real sessions (dblink 'a' and 'b') ask for the same schedule's engagement while none exists.
-- A runs first and holds the per-schedule advisory lock with its new engagement uncommitted; B is
-- sent and the probe waits until B is blocked on that lock; A commits; B finishes and commits.
--   1. B queued on A's advisory lock (not on a row lock, and not after A had committed).
--   2. Both answer the SAME engagement, and the host owns exactly one Consultations engagement.
-- Cleanup removes the engagement it minted, so later probes see the seed as it was.
--
-- COMMITS. A race needs both sessions to commit, so this probe cannot run inside a rolled-back
-- transaction. It refuses the shared dev database `postgres` unless `probe.allow_commit` is on, as
-- `deno task test:probes:fresh` sets it right after a reset; run it as `supabase_admin` (dblink
-- needs a superuser). A clean run prints only PASS notices and exits 0; any FAIL exits non-zero.
-- =============================================================================================

-- #region 0. Guard, extension, fixture
DO $$
BEGIN
    IF current_database() = 'postgres' AND current_setting('probe.allow_commit', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'paid_consultation_race COMMITS — run it against a disposable database, not the shared dev DB';
    END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SET search_path = public, extensions;

-- A public personal schedule offering paid calls, whose payout-ready host has no engagement yet.
CREATE TEMP TABLE probe_fix AS
SELECT s.id AS schedule, s.owner_id AS host, upper(cs.fee_currency) AS cur
  FROM scheduling.schedules s
  JOIN scheduling.call_settings cs ON cs.schedule_id = s.id
 WHERE s.owner_type = 'user' AND cs.paid_enabled AND cs.accepts_calls
   AND scheduling.fn_schedule_is_public(s.id) AND finance.fn_freelancer_payout_ready(s.owner_id)
   AND NOT EXISTS (SELECT 1 FROM projects.projects p
                    WHERE p.owner_user_id = s.owner_id AND p.session_kind = 'consultation')
 ORDER BY s.id
 LIMIT 1;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM probe_fix) THEN
        RAISE EXCEPTION 'FAIL no fixture: need a paid-call host with no Consultations engagement yet (deno task db:reset)';
    END IF;
END $$;
-- #endregion

-- #region 1–2. The race
DO $$
DECLARE
    f record;
    v_ask text;
    v_b_pid integer;
    v_blocked boolean := false;
    v_tries integer := 0;
    v_a uuid;
    v_b uuid;
    v_count integer;
BEGIN
    SELECT * INTO f FROM probe_fix;
    v_ask := format('SELECT (projects.fn_consultation_engagement_for(%L::uuid, %L)).o_project_id::text',
        f.schedule, f.cur);

    PERFORM dblink_connect('a', 'dbname=' || current_database());
    PERFORM dblink_connect('b', 'dbname=' || current_database());
    SELECT pid INTO v_b_pid FROM dblink('b', 'SELECT pg_backend_pid()') AS t(pid integer);

    PERFORM dblink_exec('a', 'BEGIN');
    SELECT r::uuid INTO v_a FROM dblink('a', v_ask) AS t(r text);

    PERFORM dblink_exec('b', 'BEGIN');
    PERFORM dblink_send_query('b', v_ask);
    LOOP
        SELECT EXISTS (SELECT 1 FROM pg_locks l
                        WHERE l.pid = v_b_pid AND l.locktype = 'advisory' AND NOT l.granted)
          INTO v_blocked;
        EXIT WHEN v_blocked OR dblink_is_busy('b') = 0 OR v_tries >= 200;
        v_tries := v_tries + 1;
        PERFORM pg_sleep(0.05);
    END LOOP;

    PERFORM dblink_exec('a', 'COMMIT');
    SELECT r::uuid INTO v_b FROM dblink_get_result('b') AS t(r text);
    PERFORM * FROM dblink_get_result('b') AS t(r text);
    PERFORM dblink_exec('b', 'COMMIT');
    PERFORM dblink_disconnect('a');
    PERFORM dblink_disconnect('b');

    IF NOT v_blocked THEN
        RAISE EXCEPTION 'FAIL 1: the second request did not queue on the first''s advisory lock';
    END IF;
    RAISE NOTICE 'PASS 1: the second first-request queued on the per-schedule advisory lock';

    SELECT count(*) INTO v_count FROM projects.projects
     WHERE owner_user_id = f.host AND session_kind = 'consultation';
    IF v_a IS NULL OR v_a IS DISTINCT FROM v_b OR v_count <> 1 THEN
        RAISE EXCEPTION 'FAIL 2: concurrent first requests minted % engagements (a=%, b=%)', v_count, v_a, v_b;
    END IF;
    RAISE NOTICE 'PASS 2: two concurrent first requests share ONE Consultations engagement';

    PERFORM set_config('probe.minted', v_a::text, false);
END $$;
-- #endregion

-- #region Cleanup
DELETE FROM projects.project_stages WHERE project_id = current_setting('probe.minted')::uuid;
DELETE FROM projects.projects WHERE id = current_setting('probe.minted')::uuid;
-- #endregion
