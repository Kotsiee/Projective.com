-- =============================================================================================
-- Probe: the two-step reset hold (IDENTITY MFA3, Decision #612 (B); PRODUCT_SPEC §Authentication,
-- a lost authenticator; finance-model.md §13.1).
--
-- finance.fn_safety_hold holds a person's withdrawals for `mfa_reset_hold_hours` (72) from their
-- latest `user.mfa_reset` audit row (security.record_mfa_reset), as the trigger `mfa_reset`,
-- WHATEVER `aml_safety_hold_enabled` says: it is an account-takeover guard, not AML. Every case runs
-- with the switch off unless it says otherwise.
--   H1  the dial is seeded at 72, and mfa_reset is no listed AML trigger
--   H2  no reset: no hold
--   H3  a reset an hour ago: held until the reset + 72 h, as mfa_reset, the switch off
--   H4  finance.begin_payout answers held and moves nothing: no payout, no debit, one safety_hold
--       signal naming mfa_reset
--   H5  at the reset + 72 h the hold has ended, and a reset 73 hours ago holds nothing
--   H6  someone else's reset holds nothing
--   H7  the switch on: the reset and a sign-in change both hold; the later end wins, both named
--   H8  the dial: 24 shortens it, 0 turns it off, a malformed or missing one reads 72
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/mfa_reset_hold.sql
--
-- Fixture: a payout-ready adult freelancer P with a verified Connect account, money in a freelancer
-- wallet, an old account and no card money in (so no AML trigger holds them by accident), a verified
-- authenticator and a live session, withdrawing with a fresh code. A failing check prints `FAIL …` and
-- the run ends in an error.
-- =============================================================================================

BEGIN;

-- @prelude

-- #region Helpers
CREATE TEMP SEQUENCE probe_fails;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text, p_why text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS TRUE THEN
        RAISE NOTICE 'ok   %', p_label;
    ELSE
        PERFORM nextval('probe_fails');
        RAISE NOTICE 'FAIL % — %', p_label, p_why;
    END IF;
END $$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key);
$$;

CREATE FUNCTION pg_temp.set_param(p_key text, p_value jsonb) RETURNS void LANGUAGE sql AS $$
    UPDATE security.platform_params SET value = p_value WHERE key = p_key;
$$;

-- When fn_safety_hold lets p_user withdraw the fixture amount again, judged at p_now, and why.
CREATE FUNCTION pg_temp.held_until(p_user uuid, p_now timestamptz) RETURNS timestamptz LANGUAGE sql AS $$
    SELECT h.held_until
      FROM finance.fn_safety_hold(p_user, pg_temp.s('wallet')::uuid, pg_temp.s('amount')::bigint,
                                  pg_temp.s('currency'), p_now) h;
$$;

CREATE FUNCTION pg_temp.triggers(p_user uuid, p_now timestamptz) RETURNS text[] LANGUAGE sql AS $$
    SELECT h.triggers
      FROM finance.fn_safety_hold(p_user, pg_temp.s('wallet')::uuid, pg_temp.s('amount')::bigint,
                                  pg_temp.s('currency'), p_now) h;
$$;

-- An audit row of p_action for p_user, p_ago before now.
CREATE FUNCTION pg_temp.audit(p_user uuid, p_action text, p_ago interval) RETURNS timestamptz LANGUAGE sql AS $$
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata, created_at)
    VALUES (p_user, p_action, 'auth.users', p_user, '{"probe": "mfa_reset_hold"}'::jsonb, now() - p_ago)
    RETURNING created_at;
$$;

-- Withdraw the fixture amount as P with a fresh code: the door's answer, or `{"refused": <message>}`.
CREATE FUNCTION pg_temp.withdraw(p_key text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v jsonb;
BEGIN
    PERFORM set_config('request.jwt.claims', jsonb_build_object(
        'sub', pg_temp.s('payee'), 'role', 'authenticated', 'aal', 'aal2',
        'session_id', pg_temp.s('session'),
        'amr', jsonb_build_array(jsonb_build_object(
            'method', 'totp', 'timestamp', floor(extract(epoch FROM now()))::bigint))
    )::text, true);
    PERFORM set_config('request.jwt.claim.sub', pg_temp.s('payee'), true);
    BEGIN
        v := finance.begin_payout(pg_temp.s('wallet')::uuid, pg_temp.s('amount')::bigint,
                                  pg_temp.s('currency'), false, p_key, NULL);
    EXCEPTION WHEN OTHERS THEN
        v := jsonb_build_object('refused', SQLERRM);
    END;
    PERFORM set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
    RETURN v;
END $$;
-- #endregion

-- #region Fixture
DO $$
DECLARE
    r record;
    v_other uuid;
    v_session uuid := gen_random_uuid();
BEGIN
    SELECT w.id AS wallet, w.owner_id AS payee, upper(w.currency) AS currency
      INTO r
      FROM finance.wallets w
      JOIN org.freelancer_profiles fp ON fp.user_id = w.owner_id
     WHERE w.owner_type = 'freelancer' AND NOT org.fn_is_minor(w.owner_id)
     ORDER BY w.id
     LIMIT 1;
    SELECT u.user_id INTO v_other FROM org.users_public u WHERE u.user_id <> r.payee ORDER BY u.user_id LIMIT 1;
    IF r.wallet IS NULL OR v_other IS NULL THEN
        RAISE EXCEPTION 'FAIL no adult freelancer wallet — deno task db:reset';
    END IF;
    PERFORM set_config('probe.wallet', r.wallet::text, true);
    PERFORM set_config('probe.payee', r.payee::text, true);
    PERFORM set_config('probe.other', v_other::text, true);
    PERFORM set_config('probe.currency', r.currency, true);
    PERFORM set_config('probe.amount', finance.fn_min_withdrawal_minor(r.currency)::text, true);
    PERFORM set_config('probe.session', v_session::text, true);

    UPDATE org.freelancer_profiles SET kyc_status = 'verified', payout_ready = true WHERE user_id = r.payee;
    DELETE FROM finance.payout_accounts WHERE owner_id = r.payee;
    INSERT INTO finance.payout_accounts (owner_type, owner_id, provider, account_id, status)
    VALUES ('freelancer', r.payee, 'stripe', 'acct_probe_mrh' || substr(md5(r.payee::text), 1, 10), 'verified');
    UPDATE auth.users SET created_at = now() - interval '400 days' WHERE id = r.payee;
    UPDATE finance.inbound_payments SET succeeded_at = now() - interval '400 days', created_at = now() - interval '400 days'
     WHERE (created_by = r.payee OR wallet_id = r.wallet) AND succeeded_at IS NOT NULL;
    UPDATE security.audit_logs SET created_at = now() - interval '400 days'
     WHERE user_id IN (r.payee, v_other) AND action IN ('user.mfa_reset', 'user.sign_in_changed');
    PERFORM finance.fn_wallet_credit(r.payee, 'freelancer', (SELECT currency FROM finance.wallets WHERE id = r.wallet),
        2000000, 'topup', 'probe', NULL);

    DELETE FROM auth.mfa_factors WHERE user_id = r.payee;
    INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
    VALUES (gen_random_uuid(), r.payee, 'probe mfa_reset_hold', 'totp', 'verified', now(), now(), 'probe');
    INSERT INTO auth.sessions (id, user_id, created_at, updated_at, aal)
    VALUES (v_session, r.payee, now(), now(), 'aal2');

    PERFORM pg_temp.set_param('aml_safety_hold_enabled', 'false'::jsonb);
END $$;
-- #endregion

-- #region H1. The dial
DO $$
BEGIN
    PERFORM pg_temp.check(
        (SELECT value FROM security.platform_params WHERE key = 'mfa_reset_hold_hours') = '72'::jsonb,
        'H1 mfa_reset_hold_hours is seeded at 72', 'not 72');
    PERFORM pg_temp.check(
        NOT ((SELECT value FROM security.platform_params WHERE key = 'aml_safety_hold_triggers') ? 'mfa_reset'),
        'H1b mfa_reset is no listed AML trigger', 'listed');
END $$;
-- #endregion

-- #region H2–H6. The hold with the switch off
DO $$
DECLARE
    v_payee uuid := pg_temp.s('payee')::uuid;
    v_reset timestamptz;
    v_out jsonb;
    v_bal bigint;
    v_payouts bigint;
    v_signal finance.aml_signals;
BEGIN
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) IS NULL AND pg_temp.triggers(v_payee, now()) = '{}',
        'H2 no reset: no hold', 'held');
    v_out := pg_temp.withdraw('probe-mrh-free');
    PERFORM pg_temp.check(v_out ? 'id' AND NOT (v_out ? 'held'),
        'H2b no reset: the withdrawal goes through', v_out::text);

    v_reset := pg_temp.audit(v_payee, 'user.mfa_reset', interval '1 hour');
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) = v_reset + interval '72 hours'
            AND pg_temp.triggers(v_payee, now()) = ARRAY['mfa_reset'],
        'H3 a reset an hour ago holds until the reset + 72 h as mfa_reset, the switch off',
        format('%s %s', pg_temp.held_until(v_payee, now()), pg_temp.triggers(v_payee, now())));

    SELECT balance_cents INTO v_bal FROM finance.wallets WHERE id = pg_temp.s('wallet')::uuid;
    SELECT count(*) INTO v_payouts FROM finance.payouts WHERE wallet_id = pg_temp.s('wallet')::uuid;
    v_out := pg_temp.withdraw('probe-mrh-held');
    SELECT * INTO v_signal FROM finance.aml_signals
     WHERE kind = 'safety_hold' AND subject_user_id = v_payee ORDER BY created_at DESC, id DESC LIMIT 1;
    PERFORM pg_temp.check(
        (v_out ->> 'held')::boolean IS TRUE
        AND (v_out ->> 'held_until')::timestamptz = v_reset + interval '72 hours'
        AND (SELECT balance_cents FROM finance.wallets WHERE id = pg_temp.s('wallet')::uuid) = v_bal
        AND (SELECT count(*) FROM finance.payouts WHERE wallet_id = pg_temp.s('wallet')::uuid) = v_payouts
        AND NOT EXISTS (SELECT 1 FROM finance.idempotency_keys WHERE key = 'probe-mrh-held'),
        'H4 begin_payout answers held and moves nothing', v_out::text);
    PERFORM pg_temp.check(v_signal.facts -> 'triggers' = '["mfa_reset"]'::jsonb
            AND (v_signal.facts ->> 'held_until')::timestamptz = v_reset + interval '72 hours',
        'H4b one safety_hold signal names mfa_reset', COALESCE(v_signal.facts::text, 'no signal'));

    PERFORM pg_temp.check(pg_temp.held_until(v_payee, v_reset + interval '72 hours') IS NULL,
        'H5 at the reset + 72 h the hold has ended', 'still held');
    UPDATE security.audit_logs SET created_at = now() - interval '73 hours'
     WHERE user_id = v_payee AND action = 'user.mfa_reset' AND metadata ->> 'probe' = 'mfa_reset_hold';
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) IS NULL, 'H5b a reset 73 hours ago holds nothing', 'held');

    PERFORM pg_temp.audit(pg_temp.s('other')::uuid, 'user.mfa_reset', interval '1 hour');
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) IS NULL, 'H6 someone else''s reset holds nothing', 'held');
END $$;
-- #endregion

-- #region H7. The switch on: the later end wins, both named
DO $$
DECLARE
    v_payee uuid := pg_temp.s('payee')::uuid;
    v_reset timestamptz;
    v_moved timestamptz;
BEGIN
    PERFORM pg_temp.set_param('aml_safety_hold_enabled', 'true'::jsonb);
    PERFORM pg_temp.set_param('aml_safety_hold_triggers', '["sign_in_change"]'::jsonb);
    v_reset := pg_temp.audit(v_payee, 'user.mfa_reset', interval '1 hour');
    v_moved := pg_temp.audit(v_payee, 'user.sign_in_changed', interval '10 minutes');
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) = v_moved + interval '72 hours'
            AND pg_temp.triggers(v_payee, now()) = ARRAY['mfa_reset', 'sign_in_change'],
        'H7 the switch on: a later sign-in change wins, both named',
        format('%s %s', pg_temp.held_until(v_payee, now()), pg_temp.triggers(v_payee, now())));
    UPDATE security.audit_logs SET created_at = now() - interval '2 hours'
     WHERE user_id = v_payee AND action = 'user.sign_in_changed' AND metadata ->> 'probe' = 'mfa_reset_hold';
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) = v_reset + interval '72 hours'
            AND pg_temp.triggers(v_payee, now()) = ARRAY['mfa_reset', 'sign_in_change'],
        'H7b the switch on: a later reset wins, both named',
        format('%s %s', pg_temp.held_until(v_payee, now()), pg_temp.triggers(v_payee, now())));
    UPDATE security.audit_logs SET created_at = now() - interval '400 days'
     WHERE user_id = v_payee AND action = 'user.sign_in_changed' AND metadata ->> 'probe' = 'mfa_reset_hold';
    PERFORM pg_temp.set_param('aml_safety_hold_enabled', 'false'::jsonb);
END $$;
-- #endregion

-- #region H8. The dial
DO $$
DECLARE
    v_payee uuid := pg_temp.s('payee')::uuid;
    v_reset timestamptz := (SELECT max(created_at) FROM security.audit_logs
                             WHERE user_id = pg_temp.s('payee')::uuid AND action = 'user.mfa_reset');
    v_out jsonb;
BEGIN
    PERFORM pg_temp.set_param('mfa_reset_hold_hours', '24'::jsonb);
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) = v_reset + interval '24 hours',
        'H8 a dial of 24 holds 24 hours', COALESCE(pg_temp.held_until(v_payee, now())::text, 'not held'));
    PERFORM pg_temp.set_param('mfa_reset_hold_hours', '0'::jsonb);
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) IS NULL, 'H8b a dial of 0 turns it off', 'held');
    v_out := pg_temp.withdraw('probe-mrh-off');
    PERFORM pg_temp.check(v_out ? 'id' AND NOT (v_out ? 'held'),
        'H8c with the dial at 0 the withdrawal goes through', v_out::text);
    PERFORM pg_temp.set_param('mfa_reset_hold_hours', '"72 hours"'::jsonb);
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) = v_reset + interval '72 hours',
        'H8d a malformed dial reads 72', COALESCE(pg_temp.held_until(v_payee, now())::text, 'not held'));
    DELETE FROM security.platform_params WHERE key = 'mfa_reset_hold_hours';
    PERFORM pg_temp.check(pg_temp.held_until(v_payee, now()) = v_reset + interval '72 hours',
        'H8e a missing dial reads 72', COALESCE(pg_temp.held_until(v_payee, now())::text, 'not held'));
END $$;
-- #endregion

DO $$
DECLARE
    v_fails bigint := (SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM probe_fails);
BEGIN
    IF v_fails > 0 THEN
        RAISE EXCEPTION 'mfa_reset_hold: % check(s) failed', v_fails;
    END IF;
    RAISE NOTICE 'PASS mfa_reset_hold';
END $$;

ROLLBACK;
