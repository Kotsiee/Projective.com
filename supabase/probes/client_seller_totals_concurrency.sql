-- =============================================================================================
-- Probe: two releases for one client and seller at the same moment (finance.fn_charge_escrow_fee,
-- Model 1B-A, Decision #764). The commission brackets depend on what the pair released before, so two
-- transactions that each read the old total would both be charged at the first bracket and one release
-- would be missing from the total.
--
-- Two real sessions (dblink 'a' and 'b') each charge a DIFFERENT escrow of the same pair. A runs first
-- and stays open; B is sent and must block on the pair's row (finance.client_seller_totals, FOR UPDATE);
-- A commits; B finishes from A's total. The fixture is two $1,300 escrows from a pair that has released
-- nothing, and $1,300 is exactly the first USD bracket: A pays 12% ($156), B pays 10% ($130), and the
-- pair stands at $2,600. A stale read shows as two fees of $156 and a total of $1,300.
--
-- COMMITS. A race needs both sessions to commit, so this probe cannot run inside a rolled-back
-- transaction. It refuses the shared dev database `postgres`; run it against a disposable copy as
-- `supabase_admin` (only a superuser may open a passwordless dblink session), or through
-- `deno task test:probes --disposable`, which passes `-c probe.allow_commit=on`.
-- A clean run prints only PASS notices and exits 0.
-- =============================================================================================
\set ON_ERROR_STOP on

DO $$
BEGIN
    IF current_database() = 'postgres' AND current_setting('probe.allow_commit', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'client_seller_totals_concurrency COMMITS — run it against a disposable copy (see header), not the shared dev DB';
    END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SET search_path = public, extensions;

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', p_what; END IF;
    RAISE NOTICE 'PASS %', p_what;
END $$;

-- #region Fixture: two held $1,300 escrows of one client and seller, nothing released before
CREATE TEMP TABLE pair AS
SELECT e.payer_business_id AS client, e.payee_id AS seller, e.project_stage_id AS stage, NULL::uuid[] AS escrows,
       ARRAY(SELECT to_jsonb(t) FROM finance.client_seller_totals t
              WHERE t.client_id = e.payer_business_id AND t.seller_id = e.payee_id) AS totals
  FROM finance.escrows e
 WHERE e.status = 'held' AND e.payee_type = 'freelancer' AND e.payer_business_id IS NOT NULL
 ORDER BY e.id LIMIT 1;
SELECT pg_temp.ok((SELECT count(*) = 1 FROM pair), 'fixture: a business and a freelancer with held work (deno task db:reset)');
DELETE FROM finance.client_seller_totals t USING pair p WHERE t.client_id = p.client AND t.seller_id = p.seller;
WITH made AS (
    INSERT INTO finance.escrows (project_stage_id, payer_business_id, payee_type, payee_id, amount_cents, client_fee_cents, currency, status)
    SELECT p.stage, p.client, 'freelancer', p.seller, 130000, 4550, 'USD', 'held' FROM pair p, generate_series(1, 2)
    RETURNING id
)
UPDATE pair SET escrows = (SELECT array_agg(id) FROM made);
-- #endregion

-- #region The race
DO $$
DECLARE
    v_escrows uuid[] := (SELECT escrows FROM pair);
    v_pid integer;
    v_blocked boolean := false;
    v_tries integer := 0;
BEGIN
    PERFORM dblink_connect('a', 'dbname=' || current_database());
    PERFORM dblink_connect('b', 'dbname=' || current_database());
    PERFORM dblink_exec('a', 'BEGIN');
    PERFORM dblink_exec('b', 'BEGIN');
    PERFORM * FROM dblink('a', format('SELECT finance.fn_charge_escrow_fee(%L, 130000)', v_escrows[1])) AS t(fee bigint);
    SELECT p INTO v_pid FROM dblink('b', 'SELECT pg_backend_pid()') AS t(p integer);
    PERFORM dblink_send_query('b', format('SELECT finance.fn_charge_escrow_fee(%L, 130000)', v_escrows[2]));
    LOOP
        v_blocked := cardinality(pg_blocking_pids(v_pid)) > 0;
        EXIT WHEN v_blocked OR dblink_is_busy('b') = 0 OR v_tries >= 200;
        v_tries := v_tries + 1;
        PERFORM pg_sleep(0.05);
    END LOOP;
    PERFORM dblink_exec('a', 'COMMIT');
    PERFORM * FROM dblink_get_result('b') AS t(fee bigint);
    PERFORM * FROM dblink_get_result('b') AS t(fee bigint);
    PERFORM dblink_exec('b', 'COMMIT');
    PERFORM dblink_disconnect('a');
    PERFORM dblink_disconnect('b');
    PERFORM pg_temp.ok(v_blocked, 'the second release waited for the first');
END $$;

SELECT pg_temp.ok((SELECT array_agg(e.platform_fee_cents ORDER BY e.fee_position_minor) = ARRAY[15600, 13000]::bigint[]
                     FROM finance.escrows e WHERE e.id = ANY (SELECT unnest(escrows) FROM pair)),
    'the first pays 12% ($156) and the second 10% ($130)');
SELECT pg_temp.ok((SELECT t.released_total_minor = 260000 FROM finance.client_seller_totals t JOIN pair p
                    ON t.client_id = p.client AND t.seller_id = p.seller AND t.currency = 'USD'),
    'and both are counted: the pair stands at $2,600');
-- #endregion

-- #region Put the pair back as it was found, for the probes that run after this one
DELETE FROM finance.escrows WHERE id = ANY (SELECT unnest(escrows) FROM pair);
DELETE FROM finance.client_seller_totals t USING pair p WHERE t.client_id = p.client AND t.seller_id = p.seller;
INSERT INTO finance.client_seller_totals
SELECT r.* FROM pair p, unnest(p.totals) AS j(x), jsonb_populate_record(NULL::finance.client_seller_totals, j.x) AS r;
-- #endregion
