-- =============================================================================================
-- Probe: converting between one's own wallets at a disclosed margin (FBP DB18; Decision #337 ruling
-- M5 (c), (d); Decision #435 (C)) — finance.preview_own_wallet_conversion and
-- finance.convert_between_own_wallets.
--
--   1. With `fx_checkout_enabled` off, the preview and the conversion refuse `conversion_not_priced`.
--   2. Switched on inside this transaction, the preview prices GBP → EUR (the 150 bp margin out of the
--      amount sent, truncated; the rest at mid-market, floored in cents) and writes nothing.
--   3. The conversion moves exactly the quoted amounts: the principal (`fx_conversion`) and the margin
--      (`fx_spread`) out of GBP, the amount received (`fx_conversion`) into EUR, every leg stamped with
--      `fx_base`, `fx_rate` and `fx_as_of`, and one `own_wallet` row in finance.fx_conversions.
--   4. A replay of the same attempt key changes nothing and answers `replayed`; the key reused for
--      another request refuses.
--   5. An expected amount the rate no longer gives refuses PC409 `rate_changed` and moves nothing.
--   6. A stale rate (CHF, the seed's 2026-08-01 row) refuses `fx_rate_stale`.
--   7. An amount reaching earmarked (pot) money refuses PF402 `earmarked`.
--   8. Another person cannot convert this wallet (42501).
--   9. A zero-exponent target (JPY) is floored in whole yen.
--  10. The conservation identity's imbalance is unchanged in GBP, EUR and JPY by the conversions, every
--      touched wallet matches its ledger, finance.v_fx_conversion_reconciliation names none of them, and
--      finance.v_fx_own_conversion_net reports the net per currency.
--  11. The operator's finance.get_ledger_health() carries that read as `conversions_net` (FBP DB18 step
--      4): the GBP converted out and its margin, and the EUR converted in, each in its own currency.
--  12. A 13–17 account is refused at both doors (PM403, org.fn_assert_adult; Decision #190), not only by
--      the route's `isRestricted` claim: a caller straight through PostgREST, with the switch on, fresh
--      rates and money in its own wallet, neither prices nor converts, and nothing moves.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   deno task test:probes wallet_conversion
--
-- Fixture: a seeded adult person, a GBP wallet credited inside the transaction, fresh GBP-based rates for
-- EUR, USD and JPY (CHF keeps its stale seed row), and a 16-year-old provisioned inside the transaction
-- with a credited GBP wallet of their own. A clean run prints only PASS notices.
-- =============================================================================================

\set ON_ERROR_STOP on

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

CREATE FUNCTION pg_temp.assert(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'PROBE FAIL: %', p_label;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

CREATE FUNCTION pg_temp.as_call(p_uid uuid, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v jsonb;
BEGIN
    PERFORM pg_temp.act(p_uid);
    EXECUTE p_sql INTO v;
    PERFORM pg_temp.act(NULL);
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.imbalance(p_currency text) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE((SELECT v.imbalance_minor FROM finance.v_conservation_identity v WHERE v.currency = p_currency), 0);
$$;

CREATE FUNCTION pg_temp.balance(p_wallet uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT w.balance_cents FROM finance.wallets w WHERE w.id = p_wallet;
$$;

DO $$
DECLARE
    v_me uuid;
    v_other uuid;
    v_type text;
    v_gbp uuid;
    v_eur uuid;
    v_jpy uuid;
    v_imb_gbp bigint;
    v_imb_eur bigint;
    v_imb_jpy bigint;
    v_p jsonb;
    v_c jsonb;
    v_r text;
    v_n integer;
    v_gbp_before bigint;
    v_eur_before bigint;
    v_sql text;
    v_op uuid;
    v_h jsonb;
    v_teen uuid := gen_random_uuid();
    v_teen_type text;
    v_teen_gbp uuid;
BEGIN
    -- #region Fixture (as postgres)
    SELECT up.user_id INTO v_me FROM org.users_public up
     WHERE up.dob <= current_date - interval '18 years' ORDER BY up.user_id LIMIT 1;
    SELECT up.user_id INTO v_other FROM org.users_public up
     WHERE up.dob <= current_date - interval '18 years' AND up.user_id <> v_me ORDER BY up.user_id LIMIT 1;
    PERFORM pg_temp.assert(v_me IS NOT NULL AND v_other IS NOT NULL, 'fixture: two adult people in the seed');
    v_type := finance.fn_person_wallet_type(v_me);
    v_gbp := finance.fn_ensure_wallet(v_type, v_me, 'GBP');
    PERFORM finance.fn_wallet_credit(v_me, v_type, 'GBP', 100000, 'topup', 'probe', NULL);
    INSERT INTO finance.fx_rates (base, quote, rate, as_of, provider)
    VALUES ('GBP', 'EUR', 1.1700000000, pg_catalog.now(), 'probe'),
           ('GBP', 'USD', 1.2700000000, pg_catalog.now(), 'probe'),
           ('GBP', 'JPY', 192.0000000000, pg_catalog.now(), 'probe');
    UPDATE security.platform_params SET value = 'false'::jsonb WHERE key = 'fx_checkout_enabled';
    UPDATE security.platform_params SET value = '{"default": 150}'::jsonb WHERE key = 'fx_spread_bp';
    v_imb_gbp := pg_temp.imbalance('GBP');
    v_imb_eur := pg_temp.imbalance('EUR');
    v_imb_jpy := pg_temp.imbalance('JPY');
    -- #endregion

    -- #region 1. Switched off
    v_r := pg_temp.try_as(v_me, format('SELECT finance.preview_own_wallet_conversion(%L, ''EUR'', 10000)', v_gbp));
    PERFORM pg_temp.assert(v_r LIKE 'PX503: conversion_not_priced:%', '1a preview refuses while switched off (' || v_r || ')');
    v_r := pg_temp.try_as(v_me, format(
        'SELECT finance.convert_between_own_wallets(%L, ''EUR'', 10000, 11528, ''probe-db18-off'')', v_gbp));
    PERFORM pg_temp.assert(v_r LIKE 'PX503: conversion_not_priced:%', '1b conversion refuses while switched off');
    PERFORM pg_temp.assert(NOT EXISTS (SELECT 1 FROM finance.fx_conversions c WHERE c.from_wallet_id = v_gbp),
        '1c nothing written while switched off');
    -- #endregion

    UPDATE security.platform_params SET value = 'true'::jsonb WHERE key = 'fx_checkout_enabled';

    -- #region 2. The preview
    v_p := pg_temp.as_call(v_me, format('SELECT finance.preview_own_wallet_conversion(%L, ''EUR'', 10000)', v_gbp));
    -- margin = floor(10000 × 150 / 10150) = 147; principal 9853; 9853 × 1.17 = 11528.01 → 11528
    PERFORM pg_temp.assert((v_p ->> 'spread_minor')::bigint = 147 AND (v_p ->> 'principal_minor')::bigint = 9853
        AND (v_p ->> 'to_minor')::bigint = 11528 AND (v_p ->> 'spread_bp')::integer = 150
        AND (v_p ->> 'mid_rate')::numeric = 1.17 AND v_p ->> 'from_currency' = 'GBP' AND v_p ->> 'to_currency' = 'EUR',
        '2a preview: 10000 GBP minor → margin 147, principal 9853, 11528 EUR minor at 1.17 (' || v_p::text || ')');
    PERFORM pg_temp.assert(pg_temp.balance(v_gbp) = (SELECT balance_cents FROM finance.wallets WHERE id = v_gbp)
        AND NOT EXISTS (SELECT 1 FROM finance.fx_conversions c WHERE c.from_wallet_id = v_gbp)
        AND NOT EXISTS (SELECT 1 FROM finance.wallets w WHERE w.owner_id = v_me AND w.currency = 'EUR'
                         AND w.owner_type = v_type AND w.balance_cents <> 0),
        '2b the preview writes nothing');
    -- #endregion

    -- #region 3. The conversion
    v_gbp_before := pg_temp.balance(v_gbp);
    v_c := pg_temp.as_call(v_me, format(
        'SELECT finance.convert_between_own_wallets(%L, ''EUR'', 10000, 11528, ''probe-db18-k1'')', v_gbp));
    v_eur := (v_c ->> 'to_wallet_id')::uuid;
    PERFORM pg_temp.assert((v_c ->> 'replayed')::boolean = false AND (v_c ->> 'to_minor')::bigint = 11528,
        '3a converted, not a replay');
    PERFORM pg_temp.assert(pg_temp.balance(v_gbp) = v_gbp_before - 10000, '3b GBP wallet down by exactly 10000');
    PERFORM pg_temp.assert(pg_temp.balance(v_eur) = 11528
        AND (SELECT w.owner_id = v_me AND w.owner_type = v_type AND w.currency = 'EUR' FROM finance.wallets w WHERE w.id = v_eur),
        '3c the account''s own EUR wallet holds exactly 11528');
    SELECT pg_catalog.count(*) INTO v_n FROM finance.fx_conversions c
     WHERE c.from_wallet_id = v_gbp AND c.kind = 'own_wallet' AND c.quote_id IS NULL
       AND c.from_minor = 10000 AND c.principal_minor = 9853 AND c.spread_minor = 147 AND c.to_minor = 11528
       AND c.rate_base = 'GBP' AND c.mid_rate = 1.17;
    PERFORM pg_temp.assert(v_n = 1, '3d one own_wallet conversion row with the quoted figures');
    SELECT pg_catalog.count(*) INTO v_n FROM finance.transactions t
     WHERE t.ref_table = 'fx_conversions' AND t.ref_id = (v_c ->> 'conversion_id')::uuid
       AND t.fx_base = 'GBP' AND t.fx_rate = 1.17 AND t.fx_as_of IS NOT NULL
       AND ((t.wallet_id = v_gbp AND t.direction = 'debit' AND t.reason = 'fx_conversion' AND t.amount_cents = 9853)
         OR (t.wallet_id = v_gbp AND t.direction = 'debit' AND t.reason = 'fx_spread' AND t.amount_cents = 147)
         OR (t.wallet_id = v_eur AND t.direction = 'credit' AND t.reason = 'fx_conversion' AND t.amount_cents = 11528));
    PERFORM pg_temp.assert(v_n = 3, '3e three legs, each stamped fx_base GBP, fx_rate 1.17 and fx_as_of');
    -- #endregion

    -- #region 4. Replay
    v_gbp_before := pg_temp.balance(v_gbp);
    v_eur_before := pg_temp.balance(v_eur);
    v_c := pg_temp.as_call(v_me, format(
        'SELECT finance.convert_between_own_wallets(%L, ''EUR'', 10000, 11528, ''probe-db18-k1'')', v_gbp));
    PERFORM pg_temp.assert((v_c ->> 'replayed')::boolean AND (v_c ->> 'to_minor')::bigint = 11528
        AND pg_temp.balance(v_gbp) = v_gbp_before AND pg_temp.balance(v_eur) = v_eur_before
        AND (SELECT pg_catalog.count(*) FROM finance.fx_conversions c WHERE c.from_wallet_id = v_gbp) = 1,
        '4a a replay answers the first result and moves nothing');
    v_r := pg_temp.try_as(v_me, format(
        'SELECT finance.convert_between_own_wallets(%L, ''EUR'', 20000, 23056, ''probe-db18-k1'')', v_gbp));
    PERFORM pg_temp.assert(v_r LIKE '22023: idempotencyKey:%', '4b the key reused for another request refuses');
    -- #endregion

    -- #region 5. The rate changed
    v_r := pg_temp.try_as(v_me, format(
        'SELECT finance.convert_between_own_wallets(%L, ''EUR'', 10000, 11600, ''probe-db18-k2'')', v_gbp));
    PERFORM pg_temp.assert(v_r LIKE 'PC409: rate_changed:%' AND pg_temp.balance(v_gbp) = v_gbp_before
        AND pg_temp.balance(v_eur) = v_eur_before, '5a an expected amount the rate no longer gives refuses, nothing moved');
    -- #endregion

    -- #region 6. A stale rate
    v_r := pg_temp.try_as(v_me, format('SELECT finance.preview_own_wallet_conversion(%L, ''CHF'', 10000)', v_gbp));
    PERFORM pg_temp.assert(v_r LIKE 'PX503: fx_rate_stale:%', '6a a stale rate refuses the preview (' || v_r || ')');
    v_r := pg_temp.try_as(v_me, format(
        'SELECT finance.convert_between_own_wallets(%L, ''CHF'', 10000, 1, ''probe-db18-k3'')', v_gbp));
    PERFORM pg_temp.assert(v_r LIKE 'PX503: fx_rate_stale:%', '6b a stale rate refuses the conversion');
    -- #endregion

    -- #region 7. Earmarked money
    INSERT INTO finance.wallet_pots (wallet_id, name, balance_cents, currency)
    VALUES (v_gbp, 'Probe tax pot', pg_temp.balance(v_gbp) - 5000, 'GBP');
    v_p := pg_temp.as_call(v_me, format('SELECT finance.preview_own_wallet_conversion(%L, ''EUR'', 6000)', v_gbp));
    PERFORM pg_temp.assert((v_p ->> 'available_minor')::bigint = 5000, '7a the preview reports what is Available (5000)');
    v_r := pg_temp.try_as(v_me, format(
        'SELECT finance.convert_between_own_wallets(%L, ''EUR'', 6000, %s, ''probe-db18-k4'')', v_gbp, v_p ->> 'to_minor'));
    PERFORM pg_temp.assert(v_r LIKE 'PF402: earmarked:%' AND pg_temp.balance(v_gbp) = v_gbp_before,
        '7b an amount reaching earmarked money refuses (' || v_r || ')');
    DELETE FROM finance.wallet_pots WHERE wallet_id = v_gbp AND name = 'Probe tax pot';
    -- #endregion

    -- #region 8. Not the caller's wallet
    v_r := pg_temp.try_as(v_other, format('SELECT finance.preview_own_wallet_conversion(%L, ''EUR'', 1000)', v_gbp));
    PERFORM pg_temp.assert(v_r LIKE '42501:%', '8a another person cannot preview this wallet');
    v_r := pg_temp.try_as(v_other, format(
        'SELECT finance.convert_between_own_wallets(%L, ''EUR'', 1000, 1153, ''probe-db18-k5'')', v_gbp));
    PERFORM pg_temp.assert(v_r LIKE '42501:%', '8b another person cannot convert this wallet');
    v_r := pg_temp.try_as(NULL, format('SELECT finance.preview_own_wallet_conversion(%L, ''EUR'', 1000)', v_gbp));
    PERFORM pg_temp.assert(v_r LIKE '42501:%', '8c a signed-out caller is refused');
    -- #endregion

    -- #region 9. A zero-exponent target
    v_c := pg_temp.as_call(v_me, format(
        'SELECT finance.convert_between_own_wallets(%L, ''JPY'', 10000, 18917, ''probe-db18-k6'')', v_gbp));
    v_jpy := (v_c ->> 'to_wallet_id')::uuid;
    -- 9853 pence × 192 = 18917.76 yen → 18917
    PERFORM pg_temp.assert(pg_temp.balance(v_jpy) = 18917 AND (v_c ->> 'spread_minor')::bigint = 147,
        '9a GBP → JPY floors in whole yen (18917)');
    -- #endregion

    -- #region 10. The books
    PERFORM pg_temp.assert(pg_temp.imbalance('GBP') = v_imb_gbp AND pg_temp.imbalance('EUR') = v_imb_eur
        AND pg_temp.imbalance('JPY') = v_imb_jpy,
        format('10a conservation unchanged: GBP %s→%s, EUR %s→%s, JPY %s→%s', v_imb_gbp, pg_temp.imbalance('GBP'),
               v_imb_eur, pg_temp.imbalance('EUR'), v_imb_jpy, pg_temp.imbalance('JPY')));
    PERFORM pg_temp.assert(NOT EXISTS (SELECT 1 FROM finance.v_wallet_drift d WHERE d.wallet_id IN (v_gbp, v_eur, v_jpy)),
        '10b every touched wallet matches its ledger');
    PERFORM pg_temp.assert(NOT EXISTS (
        SELECT 1 FROM finance.v_fx_conversion_reconciliation x
          JOIN finance.fx_conversions c ON c.id = x.conversion_id WHERE c.from_wallet_id = v_gbp),
        '10c the reconciliation view names none of these conversions');
    PERFORM pg_temp.assert(
        (SELECT n.converted_out_minor >= 19706 AND n.margin_minor >= 294 FROM finance.v_fx_own_conversion_net n WHERE n.currency = 'GBP')
        AND (SELECT n.converted_in_minor >= 11528 FROM finance.v_fx_own_conversion_net n WHERE n.currency = 'EUR'),
        '10d the treasury read reports the conversions per currency');
    -- #endregion

    -- #region 11. The operator's ledger page
    SELECT au.user_id INTO v_op FROM ops.admin_users au ORDER BY au.created_at, au.user_id LIMIT 1;
    IF v_op IS NULL THEN
        v_op := v_other;
        INSERT INTO ops.admin_users (user_id) VALUES (v_op) ON CONFLICT DO NOTHING;
    END IF;
    v_h := pg_temp.as_call(v_op, 'SELECT finance.get_ledger_health()');
    PERFORM pg_temp.assert(
        (SELECT (e ->> 'converted_out_minor')::bigint >= 19706 AND (e ->> 'margin_minor')::bigint >= 294
                AND (e ->> 'net_minor')::bigint = (SELECT n.net_minor FROM finance.v_fx_own_conversion_net n WHERE n.currency = 'GBP')
           FROM pg_catalog.jsonb_array_elements(v_h -> 'conversions_net') e WHERE e ->> 'currency' = 'GBP')
        AND (SELECT (e ->> 'converted_in_minor')::bigint >= 11528
           FROM pg_catalog.jsonb_array_elements(v_h -> 'conversions_net') e WHERE e ->> 'currency' = 'EUR'),
        '11a get_ledger_health shows the conversion in both currencies (conversions_net)');
    v_r := pg_temp.try_as(v_me, 'SELECT finance.get_ledger_health()');
    PERFORM pg_temp.assert(v_r LIKE '42501:%' OR EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = v_me),
        '11b a person who is not an operator cannot read it');
    -- #endregion

    -- #region 12. A 13–17 account is refused at the door, whatever its claim says
    -- No personal wallet can be created for a minor (finance.trg_wallet_owner_adult, PRD-C37), so the
    -- minor here is an adult whose wallet predates a corrected date of birth: they hold GBP and EUR.
    INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, email_confirmed_at)
    VALUES (v_teen, 'fx-age-probe-' || v_teen || '@projective.invalid', 'authenticated', 'authenticated', '{}'::jsonb,
            pg_catalog.now());
    PERFORM pg_temp.act(v_teen);
    PERFORM public.complete_onboarding(pg_catalog.jsonb_build_object(
        'legal_acceptance', pg_catalog.jsonb_build_object(
            'terms', org.fn_current_legal_version('terms'),
            'acceptable-use', org.fn_current_legal_version('acceptable-use'),
            'privacy', org.fn_current_legal_version('privacy')),
        'username', 'fxageprobe_' || pg_catalog.substr(pg_catalog.md5(v_teen::text), 1, 8),
        'dob', (current_date - interval '30 years')::date));
    PERFORM pg_temp.act(NULL);
    v_teen_type := finance.fn_person_wallet_type(v_teen);
    v_teen_gbp := finance.fn_ensure_wallet(v_teen_type, v_teen, 'GBP');
    PERFORM finance.fn_ensure_wallet(v_teen_type, v_teen, 'EUR');
    PERFORM finance.fn_wallet_credit(v_teen, v_teen_type, 'GBP', 20000, 'topup', 'probe', NULL);
    UPDATE org.users_public SET dob = (current_date - interval '16 years')::date WHERE user_id = v_teen;
    PERFORM pg_temp.assert(org.fn_is_minor(v_teen) AND pg_temp.balance(v_teen_gbp) = 20000
        AND finance.fn_fx_checkout_enabled(),
        'fixture: a 16-year-old holding 20000 GBP minor and an EUR wallet, with conversion switched on');

    v_r := pg_temp.try_as(v_teen, format(
        'SELECT finance.preview_own_wallet_conversion(%L, ''EUR'', 10000)', v_teen_gbp));
    PERFORM pg_temp.assert(v_r LIKE 'PM403: age:%',
        '12a a 16-year-old calling the preview door is refused PM403 (' || v_r || ')');
    v_r := pg_temp.try_as(v_teen, format(
        'SELECT finance.convert_between_own_wallets(%L, ''EUR'', 10000, 11528, ''probe-db18-minor'')', v_teen_gbp));
    PERFORM pg_temp.assert(v_r LIKE 'PM403: age:%' AND pg_temp.balance(v_teen_gbp) = 20000
        AND NOT EXISTS (SELECT 1 FROM finance.fx_conversions c WHERE c.owner_id = v_teen)
        AND NOT EXISTS (SELECT 1 FROM finance.wallets w WHERE w.owner_id = v_teen AND w.balance_cents <> 0
                         AND w.currency = 'EUR')
        AND NOT EXISTS (SELECT 1 FROM finance.idempotency_keys k WHERE k.key = 'probe-db18-minor'),
        '12b a 16-year-old calling the conversion door is refused PM403, nothing moved (' || v_r || ')');
    -- The door's own gate runs first, before it reads the wallet or prices: a rate too stale to price is
    -- never reached (without it, the pricing's fx_rate_stale answers, to a minor, about their wallet).
    v_r := pg_temp.try_as(v_teen, format(
        'SELECT finance.convert_between_own_wallets(%L, ''CHF'', 10000, 1, ''probe-db18-minor-chf'')', v_teen_gbp));
    PERFORM pg_temp.assert(v_r LIKE 'PM403: age:%',
        '12c the conversion door refuses the minor before pricing (' || v_r || ')');
    -- #endregion
END $$;

ROLLBACK;
