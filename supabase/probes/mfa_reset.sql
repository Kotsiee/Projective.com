-- =============================================================================================
-- Probe: the two-step reset when an authenticator is lost (Decision #612 (A), IDENTITY MFA1) —
-- security.record_mfa_reset_request, security.list_mfa_reset_requests and security.record_mfa_reset
-- (00001001), their grants (00002510), the account.mfa_reset catalogue row (00005010) and the
-- access-token hook's `twoStep` claim (00001700, Decision #612 (C)).
--
--   * A request is the SERVICE ROLE's to record: neither client role executes it, it needs both
--     proofs the app checks (the password, the code mailed to the sign-in address), and one request
--     is open at a time.
--   * The list and the reset refuse anyone but a platform operator (security.is_admin()).
--   * The reset's method follows the person: payout_kyc with a VERIFIED personal payout account,
--     sign_in_address otherwise; anything else is method_mismatch. A person with no open request is
--     no_open_request. A reset writes ONE user.mfa_reset row (method + operator; the row MFA3's
--     withdrawal hold reads) and ONE critical account.mfa_reset notice, closes the request, and a
--     repeat within the hour records nothing.
--   * The hook stamps twoStep from a VERIFIED auth.mfa_factors row, and keeps GoTrue's aal, amr and
--     session_id claims untouched.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/mfa_reset.sql
--
-- Fixture: three seeded adults with a profile and no two-step history; the third is made an operator
-- and the second given a verified payout account, inside the transaction. A clean run prints only
-- PASS notices.
-- =============================================================================================

\set ON_ERROR_STOP on

BEGIN;

CREATE FUNCTION pg_temp.check(p_label text, p_ok boolean, p_got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'PROBE FAIL % — got %', p_label, p_got;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- The refusal `p_sql` raises (SQLSTATE: message), or 'none' when it succeeds.
CREATE FUNCTION pg_temp.refusal(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN 'none';
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ': ' || SQLERRM;
END $$;

CREATE TEMP TABLE probe_fixture AS
WITH adults AS (
    SELECT u.id
      FROM auth.users u
      JOIN org.users_public p ON p.user_id = u.id
     WHERE NOT org.fn_is_minor(u.id)
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM security.audit_logs a WHERE a.user_id = u.id AND a.action LIKE 'user.mfa_reset%')
       AND NOT EXISTS (SELECT 1 FROM finance.payout_accounts pa
                        WHERE pa.owner_type IN ('user', 'freelancer') AND pa.owner_id = u.id)
     ORDER BY u.id
     LIMIT 3
)
SELECT (array_agg(id ORDER BY id))[1] AS x,
       (array_agg(id ORDER BY id))[2] AS k,
       (array_agg(id ORDER BY id))[3] AS op
  FROM adults;

DO $$
DECLARE f probe_fixture%ROWTYPE;
BEGIN
    SELECT * INTO f FROM probe_fixture;
    PERFORM pg_temp.check('three seeded adults with no two-step history',
        f.x IS NOT NULL AND f.k IS NOT NULL AND f.op IS NOT NULL, row_to_json(f)::text);
    INSERT INTO ops.admin_users (user_id) VALUES (f.op);
    INSERT INTO finance.payout_accounts (owner_type, owner_id, provider, account_id, status)
    VALUES ('freelancer', f.k, 'stripe', 'acct_mfa_probe_kyc', 'verified');
END $$;

-- #region Grants and catalogue
DO $$ BEGIN
    PERFORM pg_temp.check('a request is the service role''s alone',
        has_function_privilege('service_role', 'security.record_mfa_reset_request(uuid, text[])', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'security.record_mfa_reset_request(uuid, text[])', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'security.record_mfa_reset_request(uuid, text[])', 'EXECUTE'), 'grants');
    PERFORM pg_temp.check('the list and the reset: authenticated executes (the door checks the operator), anon does not',
        has_function_privilege('authenticated', 'security.list_mfa_reset_requests()', 'EXECUTE')
        AND has_function_privilege('authenticated', 'security.record_mfa_reset(uuid, text)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'security.list_mfa_reset_requests()', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'security.record_mfa_reset(uuid, text)', 'EXECUTE'), 'grants');
    PERFORM pg_temp.check('the two helpers are internal',
        NOT has_function_privilege('authenticated', 'security.fn_mfa_reset_method(uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'security.fn_open_mfa_reset_request(uuid)', 'EXECUTE'), 'grants');
    PERFORM pg_temp.check('account.mfa_reset is critical, required, in-app',
        EXISTS (SELECT 1 FROM comms.notification_types
                 WHERE key = 'account.mfa_reset' AND urgency = 'critical' AND mandatory
                   AND default_channels = ARRAY['in_app']::comms.notification_channel[]), 'catalogue row');
END $$;
-- #endregion

-- #region A request: the service's, with both proofs, one open at a time
-- Who may execute it is the grant check above; these run as the migration role, as the service does.
DO $$
DECLARE
    f probe_fixture%ROWTYPE;
    v_first timestamptz;
    v_again timestamptz;
BEGIN
    SELECT * INTO f FROM probe_fixture;
    PERFORM pg_temp.check('a request missing a proof is refused',
        pg_temp.refusal(format('SELECT security.record_mfa_reset_request(%L, ARRAY[''password''])', f.x))
            = '22023: proofs_missing', 'refusal');
    v_first := security.record_mfa_reset_request(f.x, ARRAY['password', 'sign_in_address']);
    v_again := security.record_mfa_reset_request(f.x, ARRAY['password', 'sign_in_address']);
    PERFORM pg_temp.check('a repeat while one is open records nothing',
        v_first IS NOT NULL AND v_first = v_again
        AND (SELECT count(*) FROM security.audit_logs WHERE user_id = f.x AND action = 'user.mfa_reset_requested') = 1,
        v_first::text || ' / ' || v_again::text);
    PERFORM security.record_mfa_reset_request(f.k, ARRAY['password', 'sign_in_address']);
END $$;
-- #endregion

-- #region The operator doors (each run as the caller its claims name)
DO $$
DECLARE f probe_fixture%ROWTYPE;
BEGIN
    SELECT * INTO f FROM probe_fixture;
    PERFORM pg_temp.act(f.x);
    PERFORM pg_temp.check('a non-operator cannot list requests',
        pg_temp.refusal('SELECT * FROM security.list_mfa_reset_requests()') = '42501: not_operator', 'refusal');
    PERFORM pg_temp.check('a non-operator cannot reset anyone, themselves included',
        pg_temp.refusal(format('SELECT security.record_mfa_reset(%L, ''sign_in_address'')', f.x))
            = '42501: not_operator', 'refusal');
END $$;

DO $$
DECLARE
    f probe_fixture%ROWTYPE;
    r record;
BEGIN
    SELECT * INTO f FROM probe_fixture;
    PERFORM pg_temp.act(f.op);
    SELECT * INTO r FROM security.list_mfa_reset_requests() l WHERE l.user_id = f.x;
    PERFORM pg_temp.check('the operator lists the request: handle, proofs and the sign-in-address method',
        r.user_id = f.x AND r.handle IS NOT NULL AND r.method = 'sign_in_address'
        AND r.proofs = '["password", "sign_in_address"]'::jsonb, row_to_json(r)::text);
    PERFORM pg_temp.check('a person with a verified payout account needs the KYC method',
        (SELECT l.method FROM security.list_mfa_reset_requests() l WHERE l.user_id = f.k) = 'payout_kyc', 'method');

    PERFORM pg_temp.check('the wrong method is refused',
        pg_temp.refusal(format('SELECT security.record_mfa_reset(%L, ''payout_kyc'')', f.x))
            = 'P0001: method_mismatch', 'refusal');
    PERFORM pg_temp.check('a person with no request cannot be reset',
        pg_temp.refusal(format('SELECT security.record_mfa_reset(%L, ''sign_in_address'')', f.op))
            = 'P0001: no_open_request', 'refusal');

    PERFORM security.record_mfa_reset(f.x, 'sign_in_address');
    PERFORM security.record_mfa_reset(f.x, 'sign_in_address');
    PERFORM pg_temp.check('the reset is recorded with method and operator — once, a repeat within the hour is a no-op',
        (SELECT count(*) FROM security.audit_logs
          WHERE user_id = f.x AND action = 'user.mfa_reset'
            AND metadata ->> 'method' = 'sign_in_address' AND (metadata ->> 'operator_id')::uuid = f.op) = 1
        AND (SELECT count(*) FROM security.audit_logs WHERE user_id = f.x AND action = 'user.mfa_reset') = 1,
        'audit rows');
    PERFORM pg_temp.check('the request is closed',
        NOT EXISTS (SELECT 1 FROM security.list_mfa_reset_requests() l WHERE l.user_id = f.x), 'still listed');

    -- With the hold switched off (mfa_reset_hold_hours 0) the notice promises no wait.
    UPDATE security.platform_params SET value = '0'::jsonb WHERE key = 'mfa_reset_hold_hours';
    PERFORM pg_temp.check('the payout holder''s reset by KYC is recorded',
        pg_temp.refusal(format('SELECT security.record_mfa_reset(%L, ''sign_in_address'')', f.k))
            = 'P0001: method_mismatch'
        AND pg_temp.refusal(format('SELECT security.record_mfa_reset(%L, ''payout_kyc'')', f.k)) = 'none',
        'refusal');
    PERFORM pg_temp.check('with mfa_reset_hold_hours at 0 the notice speaks of no wait',
        EXISTS (SELECT 1 FROM comms.notifications WHERE user_id = f.k AND type = 'account.mfa_reset')
        AND NOT EXISTS (SELECT 1 FROM comms.notifications
                         WHERE user_id = f.k AND type = 'account.mfa_reset' AND body LIKE '%withdrawals wait%'),
        'body');
    UPDATE security.platform_params SET value = '72'::jsonb WHERE key = 'mfa_reset_hold_hours';
END $$;

DO $$
DECLARE f probe_fixture%ROWTYPE;
BEGIN
    SELECT * INTO f FROM probe_fixture;
    PERFORM pg_temp.check('the person gets one critical account.mfa_reset notice',
        (SELECT count(*) FROM comms.notifications
          WHERE user_id = f.x AND type = 'account.mfa_reset' AND urgency = 'critical') = 1, 'notifications');
    PERFORM pg_temp.check('the notice states the withdrawal wait, mfa_reset_hold_hours (IDENTITY MFA3)',
        EXISTS (SELECT 1 FROM comms.notifications
                 WHERE user_id = f.x AND type = 'account.mfa_reset'
                   AND body LIKE '%As a precaution, withdrawals wait 72 hours from now.%'), 'body');
    -- An hour later the reset is history: the same person needs a new request.
    UPDATE security.audit_logs SET created_at = created_at - interval '2 hours'
     WHERE user_id = f.x AND action IN ('user.mfa_reset', 'user.mfa_reset_requested');
END $$;

DO $$
DECLARE f probe_fixture%ROWTYPE;
BEGIN
    SELECT * INTO f FROM probe_fixture;
    PERFORM pg_temp.act(f.op);
    PERFORM pg_temp.check('after the hour, a stale reset needs a new request',
        pg_temp.refusal(format('SELECT security.record_mfa_reset(%L, ''sign_in_address'')', f.x))
            = 'P0001: no_open_request', 'refusal');
END $$;
-- #endregion

-- #region The token hook's twoStep claim
DO $$
DECLARE
    f probe_fixture%ROWTYPE;
    v_event jsonb;
    v_before jsonb;
    v_after jsonb;
BEGIN
    SELECT * INTO f FROM probe_fixture;
    v_event := jsonb_build_object('user_id', f.x, 'authentication_method', 'totp', 'claims', jsonb_build_object(
        'sub', f.x, 'aal', 'aal2', 'session_id', '00000000-0000-4000-8000-00000000a11d',
        'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', 1800000000)),
        'app_metadata', '{}'::jsonb));
    v_before := public.custom_access_token_hook(v_event) -> 'claims';
    INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
    VALUES (gen_random_uuid(), f.x, 'Probe phone', 'totp', 'unverified', now(), now(), 'JBSWY3DPEHPK3PXP');
    PERFORM pg_temp.check('an unverified factor does not turn twoStep on',
        (public.custom_access_token_hook(v_event) #> '{claims,app_metadata,active_context,twoStep}') = 'false'::jsonb,
        'claim');
    UPDATE auth.mfa_factors SET status = 'verified' WHERE user_id = f.x;
    v_after := public.custom_access_token_hook(v_event) -> 'claims';
    PERFORM pg_temp.check('twoStep is false, then true once a factor is verified',
        (v_before #> '{app_metadata,active_context,twoStep}') = 'false'::jsonb
        AND (v_after #> '{app_metadata,active_context,twoStep}') = 'true'::jsonb,
        (v_before #> '{app_metadata,active_context}')::text);
    PERFORM pg_temp.check('the hook keeps GoTrue''s aal, amr and session_id',
        v_after ->> 'aal' = 'aal2' AND v_after ->> 'session_id' = '00000000-0000-4000-8000-00000000a11d'
        AND v_after -> 'amr' = v_event #> '{claims,amr}', v_after::text);
END $$;
-- #endregion

ROLLBACK;
