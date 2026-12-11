-- =============================================================================================
-- Probe: a rate's age in market hours (Decision #539 (a), ruled B + C; Decision #577) —
-- finance.fn_fx_market_hours against fixed vectors. The elapsed time less every weekly closure,
-- Friday 22:00 to Sunday 22:00 UTC, so a rate published before the weekend has not aged by Monday. The
-- same vectors pin `fxMarketAgeMs` in packages/types/finance/fx.ts (fx-market-age.test.ts reads the
-- VALUES rows below), so the stale mark FxService shows and the quote door's refusal are one rule.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/fx_market_age.sql
-- =============================================================================================

\set ON_ERROR_STOP on

BEGIN;

-- Fails the probe with its message unless `p_ok`.
CREATE FUNCTION pg_temp.ok(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
END $$;

DO $$
DECLARE
    v_fail text[] := '{}';
    r record;
BEGIN
    FOR r IN
        SELECT v.*, finance.fn_fx_market_hours(v.from_at::timestamptz, v.to_at::timestamptz) AS got
          FROM (VALUES
            -- (from, to, market hours)
            ('2026-11-25T12:00:00Z', '2026-11-26T12:00:00Z', 24),
            ('2026-11-27T16:00:00Z', '2026-11-30T16:00:00Z', 24),
            ('2026-11-27T16:00:00Z', '2026-11-29T22:00:00Z', 6),
            ('2026-11-28T10:00:00Z', '2026-11-29T21:00:00Z', 0),
            ('2026-11-28T10:00:00Z', '2026-11-30T00:00:00Z', 2),
            ('2026-11-27T21:30:00Z', '2026-11-27T22:30:00Z', 0.5),
            ('2026-11-29T21:30:00Z', '2026-11-29T22:30:00Z', 0.5),
            ('2026-11-20T22:00:00Z', '2026-11-27T22:00:00Z', 120),
            ('2026-11-19T12:00:00Z', '2026-12-01T12:00:00Z', 192),
            ('2026-07-03T21:00:00Z', '2026-07-06T01:00:00Z', 4),
            ('2026-11-26T12:00:00Z', '2026-11-25T12:00:00Z', 0),
            ('2026-11-26T12:00:00Z', '2026-11-26T12:00:00Z', 0)
          ) AS v (from_at, to_at, hours)
    LOOP
        IF r.got IS DISTINCT FROM r.hours::numeric THEN
            v_fail := v_fail || pg_catalog.format('%s → %s: expected %s, got %s', r.from_at, r.to_at, r.hours, r.got);
        END IF;
    END LOOP;
    IF pg_catalog.cardinality(v_fail) > 0 THEN
        RAISE EXCEPTION 'PROBE FAIL: fn_fx_market_hours vectors: %', pg_catalog.array_to_string(v_fail, '; ');
    END IF;
    RAISE NOTICE 'PASS fn_fx_market_hours matches every vector';
END $$;

-- The session time zone does not move the closure.
SET LOCAL TIME ZONE 'America/New_York';
SELECT pg_temp.ok(finance.fn_fx_market_hours('2026-11-27T16:00:00Z', '2026-11-30T16:00:00Z') = 24,
    'the closure is fixed in UTC, whatever the session time zone');
SELECT pg_temp.ok(finance.fn_fx_market_hours(NULL, pg_catalog.now()) = 0, 'a missing instant is 0 hours');

-- A client cannot call it (deny by default, Decision #477); the quote door, a definer, can.
SELECT pg_temp.ok(NOT pg_catalog.has_function_privilege('authenticated',
    'finance.fn_fx_market_hours(timestamptz, timestamptz)', 'EXECUTE'), 'authenticated cannot execute it');
SELECT pg_temp.ok(NOT pg_catalog.has_function_privilege('anon',
    'finance.fn_fx_market_hours(timestamptz, timestamptz)', 'EXECUTE'), 'anon cannot execute it');
SELECT pg_temp.ok(pg_catalog.pg_get_functiondef('finance.fn_price_fx_conversion(text, uuid, text, text, bigint, text, text, uuid)'::regprocedure)
    LIKE '%finance.fn_fx_market_hours(v_as_of, pg_catalog.now()) > v_max_age%',
    'the quote doors'' shared pricing (fn_price_fx_conversion, Decision #730) ages its rate in market hours');

DO $$ BEGIN RAISE NOTICE 'PASS fn_fx_market_hours: UTC closure, no client grant, used by the quote door'; END $$;

ROLLBACK;
