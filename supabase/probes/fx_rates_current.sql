-- =============================================================================================
-- Probe: the newest rate per pair (FA C20, Decision #588 flag (a)) — finance.v_fx_rates_current, the
-- one read FxService makes for its rate table. Each (base, quote) pair answers with its own newest
-- finance.fx_rates row, exactly what the eleven one-row reads it replaces computed (`base`, `quote`,
-- newest `as_of` first, one row), and a quote refreshed less often keeps its own newest row however
-- many newer rows the others gained (the global 500-row window C20 found let it fall out). Read as
-- `anon`, the role FxService reads with, the view reaches what the table's policy admits; the `base`
-- filter reaches idx_fx_rates_pair_asof under the DISTINCT ON.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/fx_rates_current.sql
-- =============================================================================================

\set ON_ERROR_STOP on

BEGIN;

-- Fails the probe with its message unless `p_ok`.
CREATE FUNCTION pg_temp.ok(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
END $$;

-- #region Shape: a security_invoker view, read-only to clients
SELECT pg_temp.ok(EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'finance' AND c.relname = 'v_fx_rates_current' AND c.relkind = 'v'
       AND 'security_invoker=true' = ANY (c.reloptions)),
    'finance.v_fx_rates_current is a security_invoker view');
SELECT pg_temp.ok(pg_catalog.has_table_privilege('anon', 'finance.v_fx_rates_current', 'SELECT')
    AND pg_catalog.has_table_privilege('authenticated', 'finance.v_fx_rates_current', 'SELECT')
    AND pg_catalog.has_table_privilege('service_role', 'finance.v_fx_rates_current', 'SELECT'),
    'anon, authenticated and service_role read it');
SELECT pg_temp.ok(NOT pg_catalog.has_table_privilege('anon', 'finance.v_fx_rates_current', 'INSERT, UPDATE, DELETE, TRUNCATE')
    AND NOT pg_catalog.has_table_privilege('authenticated', 'finance.v_fx_rates_current', 'INSERT, UPDATE, DELETE, TRUNCATE'),
    'no client writes through it');
-- #endregion

-- #region Fixtures, all after the newest observation already held, so the probe owns "newest"
CREATE TEMP TABLE probe_fx ON COMMIT DROP AS
SELECT pg_catalog.max(as_of) AS top FROM finance.fx_rates;

-- 50 hourly observations for ten GBP quotes (500 rows: the old global window), none for NGN.
INSERT INTO finance.fx_rates (base, quote, rate, as_of, provider)
SELECT 'GBP', q, 1.1 + h / 1000.0, p.top + pg_catalog.make_interval(hours => h), 'probe'
  FROM probe_fx p,
       pg_catalog.unnest(ARRAY['AED', 'AUD', 'CAD', 'CHF', 'EUR', 'INR', 'JPY', 'SGD', 'USD', 'ZAR']) AS q,
       pg_catalog.generate_series(1, 50) AS h;
-- A late backfill of an OLDER USD observation: recorded last, it must not win.
INSERT INTO finance.fx_rates (base, quote, rate, as_of, provider)
SELECT 'GBP', 'USD', 9.99, p.top - interval '30 days', 'probe-backfill' FROM probe_fx p;
-- Another base: its own pair, never mixed into GBP's.
INSERT INTO finance.fx_rates (base, quote, rate, as_of, provider)
SELECT 'USD', 'EUR', 0.9123, p.top + interval '7 days', 'probe' FROM probe_fx p;
-- #endregion

-- #region Every pair, every base: the view is each pair's own newest row, once
DO $$
DECLARE
    v_pairs bigint;
    v_rows bigint;
    v_wrong bigint;
BEGIN
    SELECT pg_catalog.count(*) INTO v_pairs FROM (SELECT DISTINCT base, quote FROM finance.fx_rates) p;
    SELECT pg_catalog.count(*) INTO v_rows FROM finance.v_fx_rates_current;
    IF v_rows <> v_pairs THEN
        RAISE EXCEPTION 'PROBE FAIL: one row per pair: % pairs, % rows', v_pairs, v_rows;
    END IF;

    -- The one-row read per pair FxService made before (`base`, `quote`, newest first, limit 1).
    SELECT pg_catalog.count(*) INTO v_wrong
      FROM (SELECT DISTINCT base, quote FROM finance.fx_rates) p
      CROSS JOIN LATERAL (
          SELECT f.rate, f.as_of, f.provider FROM finance.fx_rates f
           WHERE f.base = p.base AND f.quote = p.quote ORDER BY f.as_of DESC LIMIT 1) o
      LEFT JOIN finance.v_fx_rates_current v ON v.base = p.base AND v.quote = p.quote
     WHERE v.base IS NULL OR v.rate IS DISTINCT FROM o.rate OR v.as_of IS DISTINCT FROM o.as_of
        OR v.provider IS DISTINCT FROM o.provider;
    IF v_wrong <> 0 THEN
        RAISE EXCEPTION 'PROBE FAIL: % pair(s) differ from their own newest row', v_wrong;
    END IF;
    RAISE NOTICE 'PASS one row per pair (%), each its own newest observation', v_rows;
END $$;

SELECT pg_temp.ok((SELECT v.provider = 'probe' AND v.rate = 1.15 AND v.as_of = p.top + interval '50 hours'
                     FROM finance.v_fx_rates_current v, probe_fx p WHERE v.base = 'GBP' AND v.quote = 'USD'),
    'GBP→USD answers with its newest observation, not the backfill recorded after it');
SELECT pg_temp.ok((SELECT v.as_of = o.as_of AND v.rate = o.rate
                     FROM finance.v_fx_rates_current v
                     JOIN LATERAL (SELECT f.as_of, f.rate FROM finance.fx_rates f
                                    WHERE f.base = 'GBP' AND f.quote = 'NGN' ORDER BY f.as_of DESC LIMIT 1) o ON true
                    WHERE v.base = 'GBP' AND v.quote = 'NGN'),
    'GBP→NGN keeps its own newest row behind 500 newer rows of other quotes (C20)');
SELECT pg_temp.ok(NOT EXISTS (
    SELECT 1 FROM (SELECT quote FROM finance.fx_rates WHERE base = 'GBP' AND quote <> 'GBP'
                    ORDER BY as_of DESC LIMIT 500) w WHERE w.quote = 'NGN'),
    'control: the old global newest-first window of 500 rows drops NGN');
SELECT pg_temp.ok((SELECT v.rate = 0.9123 FROM finance.v_fx_rates_current v WHERE v.base = 'USD' AND v.quote = 'EUR')
    AND (SELECT v.provider = 'probe' AND v.rate = 1.15 FROM finance.v_fx_rates_current v
          WHERE v.base = 'GBP' AND v.quote = 'EUR'),
    'a pair is keyed on its base too: USD→EUR and GBP→EUR answer apart');
-- #endregion

-- #region As anon, FxService's read: base GBP, every quote, in one query
SET LOCAL ROLE anon;
DO $$
DECLARE
    v_quotes bigint;
    v_rows bigint;
    v_wrong bigint;
BEGIN
    SELECT pg_catalog.count(DISTINCT quote) INTO v_quotes FROM finance.fx_rates WHERE base = 'GBP';
    SELECT pg_catalog.count(*) INTO v_rows FROM finance.v_fx_rates_current WHERE base = 'GBP';
    SELECT pg_catalog.count(*) INTO v_wrong
      FROM finance.v_fx_rates_current v
      CROSS JOIN LATERAL (
          SELECT f.rate, f.as_of, f.provider FROM finance.fx_rates f
           WHERE f.base = v.base AND f.quote = v.quote ORDER BY f.as_of DESC LIMIT 1) o
     WHERE v.base = 'GBP'
       AND (v.rate IS DISTINCT FROM o.rate OR v.as_of IS DISTINCT FROM o.as_of OR v.provider IS DISTINCT FROM o.provider);
    IF v_quotes = 0 OR v_rows <> v_quotes OR v_wrong <> 0 THEN
        RAISE EXCEPTION 'PROBE FAIL: as anon, base GBP: % quotes, % rows, % differing', v_quotes, v_rows, v_wrong;
    END IF;
    RAISE NOTICE 'PASS as anon: base GBP reads % quotes in one query, each its newest', v_rows;
END $$;
RESET ROLE;
-- #endregion

-- #region The base filter reaches the pair index under the DISTINCT ON
DO $$
DECLARE
    v_line text;
    v_plan text := '';
BEGIN
    SET LOCAL enable_seqscan = off;
    FOR v_line IN EXECUTE 'EXPLAIN (COSTS OFF) SELECT * FROM finance.v_fx_rates_current WHERE base = ''GBP''' LOOP
        v_plan := v_plan || v_line || E'\n';
    END LOOP;
    SET LOCAL enable_seqscan = on;
    IF v_plan NOT LIKE '%idx_fx_rates_pair_asof%' OR v_plan LIKE '%Subquery Scan%' THEN
        RAISE EXCEPTION 'PROBE FAIL: the base filter is not pushed onto idx_fx_rates_pair_asof:%', E'\n' || v_plan;
    END IF;
    RAISE NOTICE 'PASS the base filter is pushed under the DISTINCT ON onto idx_fx_rates_pair_asof';
END $$;
-- #endregion

ROLLBACK;
