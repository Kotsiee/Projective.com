-- =============================================================================================
-- Probe: no FX quote is locked by a read (Decision #730, PRD-C31). finance.preview_fx_conversion prices
-- a conversion through the same finance.fn_price_fx_conversion that finance.quote_fx_conversion locks
-- on, writes no finance.fx_quotes row however often it is read, and its figure is the figure the lock
-- then writes. The lock, called by a person's commit with the charge they confirmed
-- (`p_expected_from_minor`), refuses PC409 `price_changed` when that figure has moved, naming the new
-- charge in its DETAIL, and writes nothing; the confirmed figure locks. The preview refuses exactly as
-- the lock refuses, is STABLE (PostgREST runs it read-only), and only a signed-in caller may run it.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/fx_quote_preview.sql
--
-- Fixture: a seeded adult person as the buyer, a published single-owner product repriced to €90.00, a
-- basket line for it, a fresh GBP-based rate (1 GBP = 1.17 EUR), a 1.5% margin and the feature switched
-- on: €90.00 costs £76.92 + £1.15 = £78.07. A second seeded person stands in for someone else.
-- A clean run prints only PASS notices; any failure ends the run in an error listing every failed case.
-- =============================================================================================

BEGIN;

CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               CASE WHEN p_uid IS NULL THEN ''
                    ELSE pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;

-- Run `p_sql` as `p_uid` and answer 'ok', or the refusal's SQLSTATE, message and DETAIL.
CREATE FUNCTION pg_temp.try_as(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_msg text;
    v_detail text;
BEGIN
    PERFORM pg_temp.act(p_uid);
    EXECUTE p_sql;
    PERFORM pg_temp.act(NULL);
    RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    PERFORM pg_temp.act(NULL);
    RETURN v_state || ': ' || v_msg || COALESCE(' | ' || NULLIF(v_detail, ''), '');
END $$;

CREATE FUNCTION pg_temp.preview(p_uid uuid, p_basket uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v jsonb;
BEGIN
    PERFORM pg_temp.act(p_uid);
    v := finance.preview_fx_conversion('user', p_uid, 'GBP', 'EUR', 9000, 'checkout', 'baskets', p_basket);
    PERFORM pg_temp.act(NULL);
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.quotes() RETURNS bigint LANGUAGE sql AS $$
    SELECT pg_catalog.count(*) FROM finance.fx_quotes;
$$;

DO $$
DECLARE
    v_buyer uuid;
    v_other uuid;
    v_type text;
    v_product uuid;
    v_basket uuid;
    v_before bigint;
    v_p jsonb;
    v_q jsonb;
    v_r text;
    v_args text;
    v_fail text[] := '{}';
BEGIN
    -- #region Fixture (as postgres)
    SELECT up.user_id INTO v_buyer
      FROM org.users_public up
      JOIN auth.users u ON u.id = up.user_id
     WHERE NOT EXISTS (SELECT 1 FROM org.business_members bm WHERE bm.user_id = up.user_id)
       AND up.dob <= current_date - interval '18 years'
     ORDER BY up.user_id LIMIT 1;
    SELECT up.user_id INTO v_other
      FROM org.users_public up
      JOIN auth.users u ON u.id = up.user_id
     WHERE up.user_id <> v_buyer
       AND NOT EXISTS (SELECT 1 FROM org.business_members bm WHERE bm.user_id = up.user_id)
       AND up.dob <= current_date - interval '18 years'
     ORDER BY up.user_id LIMIT 1;
    SELECT p.id INTO v_product
      FROM catalogue.products p
      JOIN catalogue.listings l ON l.product_id = p.id AND l.status = 'published'
     WHERE p.owner_team_id IS NULL AND p.owner_user_id NOT IN (v_buyer, v_other)
     ORDER BY p.id LIMIT 1;
    IF v_buyer IS NULL OR v_other IS NULL OR v_product IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: two people and a published product are needed';
    END IF;
    UPDATE catalogue.products SET price_cents = 9000, currency = 'EUR' WHERE id = v_product;
    v_type := finance.fn_person_wallet_type(v_buyer);
    INSERT INTO finance.baskets (owner_type, owner_id, name) VALUES (v_type, v_buyer, 'Probe FX preview') RETURNING id INTO v_basket;
    INSERT INTO finance.basket_items (basket_id, item_type, item_id, title, unit_price_minor, currency, destination_email)
    VALUES (v_basket, 'digital_product', v_product, 'Probe FX product', 9000, 'EUR', 'probe@example.com');
    INSERT INTO finance.fx_rates (base, quote, rate, as_of, provider) VALUES
        ('GBP', 'EUR', 1.1700000000, pg_catalog.now(), 'probe');
    UPDATE security.platform_params SET value = 'true'::jsonb WHERE key = 'fx_checkout_enabled';
    UPDATE security.platform_params SET value = '{"default": 150}'::jsonb WHERE key = 'fx_spread_bp';
    v_args := pg_catalog.format('%L, %L::uuid, %L, %L, 9000, %L, %L, %L::uuid', 'user', v_buyer, 'GBP', 'EUR',
        'checkout', 'baskets', v_basket);
    -- #endregion

    -- #region 1. A read prices the conversion and writes nothing, however often it is read
    v_before := pg_temp.quotes();
    v_p := pg_temp.preview(v_buyer, v_basket);
    PERFORM pg_temp.preview(v_buyer, v_basket);
    PERFORM pg_temp.preview(v_buyer, v_basket);
    IF pg_temp.quotes() <> v_before THEN
        v_fail := v_fail || ('1 the preview wrote ' || (pg_temp.quotes() - v_before) || ' quote rows')::text;
    END IF;
    IF (v_p ->> 'from_minor')::bigint IS DISTINCT FROM 7807 OR (v_p ->> 'principal_minor')::bigint IS DISTINCT FROM 7692
       OR (v_p ->> 'spread_minor')::bigint IS DISTINCT FROM 115 OR (v_p ->> 'to_minor')::bigint IS DISTINCT FROM 9000
       OR v_p ->> 'from_currency' IS DISTINCT FROM 'GBP' OR v_p ->> 'to_currency' IS DISTINCT FROM 'EUR'
       OR (v_p ->> 'created_by')::uuid IS DISTINCT FROM v_buyer OR v_p ? 'id' OR (v_p ->> 'expires_at') IS NULL THEN
        v_fail := v_fail || ('1 preview: ' || v_p::text);
    END IF;
    IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'finance' AND p.proname IN ('preview_fx_conversion', 'fn_price_fx_conversion')
           AND p.provolatile = 's') <> 2 THEN
        v_fail := v_fail || '1 the preview and its pricing are not both STABLE'::text;
    END IF;
    -- #endregion

    -- #region 2. The figure moved since the person confirmed it: price_changed, and nothing is written
    v_before := pg_temp.quotes();
    v_r := pg_temp.try_as(v_buyer, 'SELECT finance.quote_fx_conversion(' || v_args || ', 7800)');
    IF v_r NOT LIKE 'PC409: price_changed:%' OR v_r NOT LIKE '%"amount_minor": 7807%'
       OR v_r NOT LIKE '%"expected_minor": 7800%' OR v_r NOT LIKE '%"currency": "GBP"%' THEN
        v_fail := v_fail || ('2 moved figure: ' || v_r);
    END IF;
    IF pg_temp.quotes() <> v_before THEN
        v_fail := v_fail || '2 a refused lock wrote a quote row'::text;
    END IF;
    -- #endregion

    -- #region 3. The confirmed figure locks, and the lock is the preview's figure
    PERFORM pg_temp.act(v_buyer);
    v_q := finance.quote_fx_conversion('user', v_buyer, 'GBP', 'EUR', 9000, 'checkout', 'baskets', v_basket, 7807);
    PERFORM pg_temp.act(NULL);
    IF pg_temp.quotes() <> v_before + 1 THEN
        v_fail := v_fail || ('3 the lock wrote ' || (pg_temp.quotes() - v_before) || ' rows')::text;
    END IF;
    IF (v_q ->> 'id') IS NULL OR (v_q ->> 'consumed_at') IS NOT NULL
       OR (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(v_p) k
            WHERE k NOT IN ('expires_at') AND (v_q -> k) IS DISTINCT FROM (v_p -> k)
              AND NOT (k IN ('from_rate', 'to_rate', 'mid_rate')
                       AND (v_q ->> k)::numeric = (v_p ->> k)::numeric)
              AND NOT (k = 'rate_as_of' AND (v_q ->> k)::timestamptz = (v_p ->> k)::timestamptz)) <> 0
       OR (v_q ->> 'expires_at')::timestamptz <> (v_p ->> 'expires_at')::timestamptz THEN
        v_fail := v_fail || ('3 lock ' || v_q::text || ' differs from preview ' || v_p::text);
    END IF;
    -- Without an expected figure (a caller that confirms nothing) the lock still writes the same figure.
    PERFORM pg_temp.act(v_buyer);
    v_q := finance.quote_fx_conversion('user', v_buyer, 'GBP', 'EUR', 9000, 'checkout', 'baskets', v_basket);
    PERFORM pg_temp.act(NULL);
    IF (v_q ->> 'from_minor')::bigint IS DISTINCT FROM 7807 OR pg_temp.quotes() <> v_before + 2 THEN
        v_fail := v_fail || ('3 lock without an expected figure: ' || v_q::text);
    END IF;
    -- #endregion

    -- #region 4. The preview refuses as the lock refuses
    v_before := pg_temp.quotes();
    v_r := pg_temp.try_as(v_other, pg_catalog.format(
        'SELECT finance.preview_fx_conversion(%L, %L::uuid, %L, %L, 9000, %L, %L, %L::uuid)',
        'user', v_other, 'GBP', 'EUR', 'checkout', 'baskets', v_basket));
    IF v_r NOT LIKE '42501: auth:%' THEN
        v_fail := v_fail || ('4 someone else''s basket: ' || v_r);
    END IF;
    v_r := pg_temp.try_as(NULL, 'SELECT finance.preview_fx_conversion(' || v_args || ')');
    IF v_r NOT LIKE '42501: auth:%' THEN
        v_fail := v_fail || ('4 signed out: ' || v_r);
    END IF;
    UPDATE security.platform_params SET value = 'false'::jsonb WHERE key = 'fx_checkout_enabled';
    v_r := pg_temp.try_as(v_buyer, 'SELECT finance.preview_fx_conversion(' || v_args || ')');
    IF v_r NOT LIKE 'PX503: fx_unavailable:%' THEN
        v_fail := v_fail || ('4 switched off, preview: ' || v_r);
    END IF;
    v_r := pg_temp.try_as(v_buyer, 'SELECT finance.quote_fx_conversion(' || v_args || ', 7807)');
    IF v_r NOT LIKE 'PX503: fx_unavailable:%' THEN
        v_fail := v_fail || ('4 switched off, lock: ' || v_r);
    END IF;
    UPDATE security.platform_params SET value = 'true'::jsonb WHERE key = 'fx_checkout_enabled';
    IF pg_temp.quotes() <> v_before THEN
        v_fail := v_fail || '4 a refusal wrote a quote row'::text;
    END IF;
    -- #endregion

    -- #region 5. Who may run it
    IF NOT pg_catalog.has_function_privilege('authenticated',
            'finance.preview_fx_conversion(text, uuid, text, text, bigint, text, text, uuid)', 'EXECUTE')
       OR pg_catalog.has_function_privilege('anon',
            'finance.preview_fx_conversion(text, uuid, text, text, bigint, text, text, uuid)', 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('authenticated',
            'finance.quote_fx_conversion(text, uuid, text, text, bigint, text, text, uuid, bigint)', 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated',
            'finance.fn_price_fx_conversion(text, uuid, text, text, bigint, text, text, uuid)', 'EXECUTE') THEN
        v_fail := v_fail || '5 grants: the preview and the lock are authenticated doors, the pricing internal'::text;
    END IF;
    -- #endregion

    IF pg_catalog.cardinality(v_fail) > 0 THEN
        RAISE EXCEPTION 'PROBE FAIL fx_quote_preview: %', pg_catalog.array_to_string(v_fail, E'\n  ');
    END IF;
    RAISE NOTICE 'PASS fx_quote_preview: a read writes no quote, its figure is the lock''s, and a moved figure is price_changed';
END $$;

ROLLBACK;
