-- =============================================================================================
-- Probe: FX quotes (Decision #435) — finance.quote_fx_conversion refuses before writing anything while
-- paying in another currency is off (PX503 fx_unavailable), with no margin (PX500), for a currency
-- outside settlement_currencies (PX422, Decision #423), on a stale rate (PX503 fx_rate_stale, aged in
-- market hours since Decision #577), for the
-- same currency (22023) and for someone else's basket (42501); it prices the principal and margin as
-- fn_fx_quote_minor does, at the seeded 2.5%, charges the higher of the two currencies' margins, and
-- the quote row is frozen except for its use (PL403). The development header (Decision #436) switches
-- it off from any caller, and on only where `dev_overrides_honoured` is set.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/fx_quote_guards.sql
--
-- Fixture: two seeded people, each with a basket of their own; fresh GBP-based rates inserted inside the
-- transaction (the seed's are dated 2026-08-01, so a pair without one is stale). A clean run prints only
-- PASS notices; any failure ends the run in an error listing every failed case.
-- =============================================================================================

BEGIN;

CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               CASE WHEN p_uid IS NULL THEN ''
                    ELSE pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;

CREATE FUNCTION pg_temp.try_as(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_msg text;
BEGIN
    PERFORM pg_temp.act(p_uid);
    EXECUTE p_sql;
    PERFORM pg_temp.act(NULL);
    RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.act(NULL);
    RETURN v_state || ': ' || v_msg;
END $$;

CREATE FUNCTION pg_temp.quote_sql(p_owner uuid, p_basket uuid, p_from text, p_to text, p_minor bigint) RETURNS text
LANGUAGE sql AS $$
    SELECT pg_catalog.format(
        'SELECT finance.quote_fx_conversion(%L, %L, %L, %L, %s, %L, %L, %L)',
        'user', p_owner, p_from, p_to, p_minor, 'checkout', 'baskets', p_basket);
$$;

DO $$
DECLARE
    v_buyer uuid;
    v_other uuid;
    v_basket uuid;
    v_other_basket uuid;
    v_q jsonb;
    v_r text;
    v_fail text[] := '{}';
    v_at_23 timestamptz;
    v_at_25 timestamptz;
BEGIN
    -- #region Fixture (as postgres)
    SELECT u.id INTO v_buyer FROM auth.users u
      JOIN org.users_public up ON up.user_id = u.id
     ORDER BY u.id LIMIT 1;
    SELECT u.id INTO v_other FROM auth.users u
      JOIN org.users_public up ON up.user_id = u.id
     WHERE u.id <> v_buyer ORDER BY u.id LIMIT 1;
    IF v_buyer IS NULL OR v_other IS NULL THEN RAISE EXCEPTION 'FAIL fixture: two seeded people are needed'; END IF;
    INSERT INTO finance.baskets (owner_type, owner_id, name) VALUES ('user', v_buyer, 'Probe FX') RETURNING id INTO v_basket;
    INSERT INTO finance.baskets (owner_type, owner_id, name) VALUES ('user', v_other, 'Probe FX other') RETURNING id INTO v_other_basket;
    INSERT INTO finance.fx_rates (base, quote, rate, as_of, provider) VALUES
        ('GBP', 'EUR', 1.1700000000, pg_catalog.now(), 'probe'),
        ('GBP', 'USD', 1.2700000000, pg_catalog.now(), 'probe'),
        ('GBP', 'JPY', 192.0000000000, pg_catalog.now(), 'probe'),
        ('GBP', 'ZAR', 23.1000000000, pg_catalog.now(), 'probe'),
        ('GBP', 'AED', 4.6600000000, pg_catalog.now(), 'probe');
    -- #endregion

    -- #region 1. Switched off by default
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'EUR', 9000));
    IF v_r NOT LIKE 'PX503: fx_unavailable%' THEN v_fail := v_fail || ('off: ' || v_r); END IF;
    UPDATE security.platform_params SET value = 'true'::jsonb WHERE key = 'fx_checkout_enabled';
    -- #endregion

    -- #region 2. The price: principal and margin truncated, the pair's mid rate, 30 minutes
    -- 9000 / 1.17 = 7692.3 -> 7692; 2.5% of it = 192.3 -> 192; 7692 + 192 = 7884.
    PERFORM pg_temp.act(v_buyer);
    v_q := finance.quote_fx_conversion('user', v_buyer, 'gbp', 'eur', 9000, 'checkout', 'baskets', v_basket);
    PERFORM pg_temp.act(NULL);
    IF (v_q ->> 'principal_minor')::bigint <> 7692 OR (v_q ->> 'spread_minor')::bigint <> 192
       OR (v_q ->> 'from_minor')::bigint <> 7884 OR (v_q ->> 'spread_bp')::int <> 250
       OR (v_q ->> 'mid_rate')::numeric <> 1.17 OR v_q ->> 'from_currency' <> 'GBP' OR v_q ->> 'to_currency' <> 'EUR'
       OR (v_q ->> 'expires_at')::timestamptz <> pg_catalog.now() + interval '30 minutes'
       OR (v_q ->> 'created_by')::uuid <> v_buyer OR v_q ->> 'rate_provider' <> 'probe' THEN
        v_fail := v_fail || ('price: ' || v_q::text);
    END IF;
    -- ¥10000 / 192 = £52.083 -> 5208; 2.5% = 130.2 -> 130; 5208 + 130 = 5338.
    PERFORM pg_temp.act(v_buyer);
    v_q := finance.quote_fx_conversion('user', v_buyer, 'GBP', 'JPY', 10000, 'checkout', 'baskets', v_basket);
    PERFORM pg_temp.act(NULL);
    IF (v_q ->> 'from_minor')::bigint <> 5338 THEN v_fail := v_fail || ('JPY exponent: ' || v_q::text); END IF;
    -- 9000 × 1.27 / 1.17 = 9769.2 -> 9769; 2.5% = 244.2 -> 244; 9769 + 244 = 10013.
    PERFORM pg_temp.act(v_buyer);
    v_q := finance.quote_fx_conversion('user', v_buyer, 'USD', 'EUR', 9000, 'checkout', 'baskets', v_basket);
    PERFORM pg_temp.act(NULL);
    IF (v_q ->> 'from_minor')::bigint <> 10013 OR (v_q ->> 'mid_rate')::numeric <> 0.9212598425 THEN
        v_fail := v_fail || ('cross rate: ' || v_q::text);
    END IF;
    -- #endregion

    -- #region 3. The higher of the two currencies' margins
    -- 100000 / 23.1 = 4329.004 -> 4329; 3% = 129.9 -> 129; 4329 + 129 = 4458.
    UPDATE security.platform_params SET value = '{"default": 250, "ZAR": 300}'::jsonb WHERE key = 'fx_spread_bp';
    PERFORM pg_temp.act(v_buyer);
    v_q := finance.quote_fx_conversion('user', v_buyer, 'GBP', 'ZAR', 100000, 'checkout', 'baskets', v_basket);
    PERFORM pg_temp.act(NULL);
    IF (v_q ->> 'spread_bp')::int <> 300 OR (v_q ->> 'from_minor')::bigint <> 4458 THEN
        v_fail := v_fail || ('higher margin: ' || v_q::text);
    END IF;
    UPDATE security.platform_params SET value = 'null'::jsonb WHERE key = 'fx_spread_bp';
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'EUR', 9000));
    IF v_r NOT LIKE 'PX500: fx_spread_not_configured%' THEN v_fail := v_fail || ('no margin: ' || v_r); END IF;
    UPDATE security.platform_params SET value = '{"default": 250}'::jsonb WHERE key = 'fx_spread_bp';
    -- #endregion

    -- #region 4. Refusals
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'AED', 9000));
    IF v_r NOT LIKE 'PX422: currency_not_settled%' THEN v_fail := v_fail || ('display-only currency: ' || v_r); END IF;
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'CAD', 9000));
    IF v_r NOT LIKE 'PX503: fx_rate_stale%' THEN v_fail := v_fail || ('stale rate: ' || v_r); END IF;
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'GBP', 9000));
    IF v_r NOT LIKE '22023:%' THEN v_fail := v_fail || ('same currency: ' || v_r); END IF;
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_other, v_other_basket, 'GBP', 'EUR', 9000));
    IF v_r NOT LIKE '42501:%' THEN v_fail := v_fail || ('another''s basket: ' || v_r); END IF;
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'EUR', 0));
    IF v_r NOT LIKE '22023:%' THEN v_fail := v_fail || ('nothing to convert: ' || v_r); END IF;
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'EUR', 1));
    IF v_r NOT LIKE '22023:%' THEN v_fail := v_fail || ('too small: ' || v_r); END IF;
    v_r := pg_temp.try_as(NULL, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'EUR', 9000));
    IF v_r NOT LIKE '42501:%' THEN v_fail := v_fail || ('signed out: ' || v_r); END IF;
    -- #endregion

    -- #region 4b. A rate ages in market hours (Decision #577): the weekend closure does not count
    -- The newest instant 23 and 25 market hours ago, found minute by minute, so the case holds on any day;
    -- over a weekend the 23-hour rate is more than 24 wall-clock hours old and must still quote.
    SELECT a INTO v_at_23 FROM pg_catalog.generate_series(pg_catalog.now() - interval '23 hours',
        pg_catalog.now() - interval '80 hours', interval '-1 minute') AS a
     WHERE finance.fn_fx_market_hours(a, pg_catalog.now()) >= 23 ORDER BY a DESC LIMIT 1;
    SELECT a INTO v_at_25 FROM pg_catalog.generate_series(pg_catalog.now() - interval '25 hours',
        pg_catalog.now() - interval '80 hours', interval '-1 minute') AS a
     WHERE finance.fn_fx_market_hours(a, pg_catalog.now()) >= 25 ORDER BY a DESC LIMIT 1;
    INSERT INTO finance.fx_rates (base, quote, rate, as_of, provider) VALUES
        ('GBP', 'AUD', 1.9400000000, v_at_23, 'probe'),
        ('GBP', 'SGD', 1.7000000000, v_at_25, 'probe');
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'AUD', 9000));
    IF v_r <> 'ok' THEN v_fail := v_fail || ('23 market hours old: ' || v_r); END IF;
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'SGD', 9000));
    IF v_r NOT LIKE 'PX503: fx_rate_stale%' THEN v_fail := v_fail || ('25 market hours old: ' || v_r); END IF;
    IF v_at_23 < pg_catalog.now() - interval '24 hours' THEN
        RAISE NOTICE 'fx_quote_guards: the weekend case ran (a rate % wall-clock hours old quoted)',
            pg_catalog.round(EXTRACT(EPOCH FROM pg_catalog.now() - v_at_23) / 3600, 1);
    END IF;
    -- #endregion

    -- #region 5. A quote is frozen except for its use
    PERFORM pg_temp.act(v_buyer);
    v_q := finance.quote_fx_conversion('user', v_buyer, 'GBP', 'EUR', 9000, 'checkout', 'baskets', v_basket);
    PERFORM pg_temp.act(NULL);
    v_r := pg_temp.try_as(NULL, pg_catalog.format('UPDATE finance.fx_quotes SET to_minor = 1 WHERE id = %L', v_q ->> 'id'));
    IF v_r NOT LIKE 'PL403:%' THEN v_fail := v_fail || ('rewrite: ' || v_r); END IF;
    v_r := pg_temp.try_as(NULL, pg_catalog.format('DELETE FROM finance.fx_quotes WHERE id = %L', v_q ->> 'id'));
    IF v_r NOT LIKE 'PL403:%' THEN v_fail := v_fail || ('delete: ' || v_r); END IF;
    v_r := pg_temp.try_as(NULL, pg_catalog.format('UPDATE finance.fx_quotes SET consumed_at = now() WHERE id = %L', v_q ->> 'id'));
    IF v_r <> 'ok' THEN v_fail := v_fail || ('record its use: ' || v_r); END IF;
    v_r := pg_temp.try_as(NULL, pg_catalog.format('UPDATE finance.fx_quotes SET consumed_at = now() + interval ''1 hour'' WHERE id = %L', v_q ->> 'id'));
    IF v_r NOT LIKE 'PL403:%' THEN v_fail := v_fail || ('use recorded twice: ' || v_r); END IF;
    -- #endregion

    -- #region 6. The development switch (Decision #436): off from any caller, on only where the database honours it
    PERFORM pg_catalog.set_config('request.headers', '{"x-pj-dev-fx-checkout": "off"}', true);
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'EUR', 9000));
    IF v_r NOT LIKE 'PX503: fx_unavailable%' THEN v_fail := v_fail || ('dev off over a switch that is on: ' || v_r); END IF;
    UPDATE security.platform_params SET value = 'false'::jsonb WHERE key = 'fx_checkout_enabled';
    UPDATE security.platform_params SET value = 'false'::jsonb WHERE key = 'dev_overrides_honoured';
    PERFORM pg_catalog.set_config('request.headers', '{"x-pj-dev-fx-checkout": "on"}', true);
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'EUR', 9000));
    IF v_r NOT LIKE 'PX503: fx_unavailable%' THEN v_fail := v_fail || ('dev on where it is not honoured: ' || v_r); END IF;
    UPDATE security.platform_params SET value = 'true'::jsonb WHERE key = 'dev_overrides_honoured';
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'EUR', 9000));
    IF v_r <> 'ok' THEN v_fail := v_fail || ('dev on where it is honoured: ' || v_r); END IF;
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'CAD', 9000));
    IF v_r <> 'ok' THEN v_fail := v_fail || ('dev on quotes the newest rate whatever its age: ' || v_r); END IF;
    PERFORM pg_catalog.set_config('request.headers', '', true);
    v_r := pg_temp.try_as(v_buyer, pg_temp.quote_sql(v_buyer, v_basket, 'GBP', 'EUR', 9000));
    IF v_r NOT LIKE 'PX503: fx_unavailable%' THEN v_fail := v_fail || ('an honouring database without the header: ' || v_r); END IF;
    -- #endregion

    IF pg_catalog.cardinality(v_fail) > 0 THEN
        RAISE EXCEPTION 'PROBE FAIL: %', pg_catalog.array_to_string(v_fail, ' | ');
    END IF;
    RAISE NOTICE 'PASS quote_fx_conversion: off by default, priced and truncated, higher margin, every refusal, market-hours age, frozen row, the development switch';
END $$;

ROLLBACK;
