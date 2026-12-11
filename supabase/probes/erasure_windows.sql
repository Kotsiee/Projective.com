-- =============================================================================================
-- Probe: the erasure windows and every retention period are dials, and the security-log sweep runs
-- (IDENTITY ERA2, Decision #620; Decision #336, ruling I1 (b); finance-model.md §17 ⚖️; PRD-C41,
-- Decision #741).
--
--   1. The dials are seeded as the owner's §17 table, each in one shape {"default", "by_country"}.
--   2. security.fn_retention_period reads the default, the country's override (normalised) and the
--      unit the key ends in; an unusable value is NULL, an unknown class raises 22023, and a period
--      past the calendar is clamped, not refused.
--   3. Both windows follow their dials: a switch to client waits erasure_freelancer_profile_days (90),
--      an account deletion erasure_account_days (30), a country override applies, and the lifecycle
--      read answers the same windows. A missing or invalid dial is 30 days and recorded as a fallback.
--   4. An explicit erasure of the freelancer data waits erasure_account_days, never more than 30 days,
--      whatever the dial says, and records metadata.explicit; a signed-in person can ask for it.
--   5. security.fn_prune_security_logs blanks ip and user_agent on security.audit_logs rows past
--      retention_security_log_months and keeps the rows, deletes auth.audit_log_entries past it, and
--      touches nothing younger; the dial and p_now move the boundary; an invalid dial keeps 12 months
--      and warns once; one run stops at 20 batches and says so. The four other logs in the class
--      (PRD-C41): ops.log_entries, integrations.connection_audit and integrations.plugin_audit rows past
--      it are deleted, scheduling.call_audit rows lose actor_user_id and detail and stay; a backlog in
--      any of them is named; a p_now in the future never deletes the run's own warning rows.
--   6. The sweep is service_role's alone, the period reader nobody's, the new schedule signature is a
--      signed-in person's and the old one is gone; security-log-retention is registered daily at 04:58.
--   The search query-log prune, which reads its period through security.fn_retention_period too, is
--   query_log_retention.sql's.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/erasure_windows.sql
--
-- A clean run prints only PASS notices (and the sweep's own WARNINGs from region 5); any failure raises
-- `FAIL …` and aborts. The people come from the seed: the first freelancer whose only blocker to
-- switching to client is a wallet balance (emptied in the transaction), and the first person nothing
-- blocks from deleting their account. Windows are read as
-- scheduled_for − requested_at, which is exact: both are this transaction's now().
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL timezone = 'UTC';
-- pg_temp helpers run after SET LOCAL ROLE; deny-by-default (Decision #477) would refuse them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Fixtures (as postgres)
-- Since ERA3 (#610 (A)) a team owner cannot switch to client, and the seed's unblocked freelancers both
-- own a team; so the freelancer is the first whose only blocker is a wallet balance, emptied here.
SELECT set_config('probe.ew_freelancer', COALESCE((
    SELECT u.user_id::text FROM org.users_public u
     WHERE u.is_freelancer
       AND org.fn_account_blockers(u.user_id, 'freelancer_profile') <@ ARRAY['wallet_balance']
       AND NOT EXISTS (SELECT 1 FROM org.deletion_requests d WHERE d.user_id = u.user_id AND d.status = 'scheduled')
     ORDER BY u.username LIMIT 1), ''), true);
UPDATE finance.wallets SET balance_cents = 0
 WHERE owner_type = 'freelancer' AND owner_id::text = current_setting('probe.ew_freelancer');
SELECT set_config('probe.ew_account', COALESCE((
    SELECT u.user_id::text FROM org.users_public u
     WHERE pg_catalog.cardinality(org.fn_account_blockers(u.user_id, 'account')) = 0
       AND NOT EXISTS (SELECT 1 FROM org.deletion_requests d WHERE d.user_id = u.user_id AND d.status = 'scheduled')
     ORDER BY u.username LIMIT 1), ''), true);

DO $$
BEGIN
    IF current_setting('probe.ew_freelancer') = '' THEN
        RAISE EXCEPTION 'FAIL 0: no seeded freelancer can switch to client (every one is blocked or already scheduled)';
    END IF;
    IF current_setting('probe.ew_account') = '' THEN
        RAISE EXCEPTION 'FAIL 0: no seeded person can delete their account (every one is blocked or already scheduled)';
    END IF;
END $$;

CREATE FUNCTION pg_temp.ew_freelancer() RETURNS uuid LANGUAGE sql AS $$
    SELECT current_setting('probe.ew_freelancer')::uuid;
$$;
CREATE FUNCTION pg_temp.ew_account() RETURNS uuid LANGUAGE sql AS $$
    SELECT current_setting('probe.ew_account')::uuid;
$$;

CREATE FUNCTION pg_temp.ew_dial(p_key text, p_value jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_value IS NULL THEN
        DELETE FROM security.platform_params WHERE key = p_key;
    ELSE
        INSERT INTO security.platform_params (key, value) VALUES (p_key, p_value)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    END IF;
END;
$$;

-- The claims a signed-in person's token carries once they are stepped up (IDENTITY MFA2, Decision
-- #729): a live auth.sessions row, a verified authenticator and a code entered just now, so the doors'
-- security.fn_assert_step_up admits them and this probe tests what it is about.
CREATE FUNCTION pg_temp.step_up_claims(p_user uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_sid uuid;
BEGIN
    IF p_user IS NULL THEN
        RETURN jsonb_build_object('sub', NULL, 'role', 'authenticated');
    END IF;
    SELECT s.id INTO v_sid FROM auth.sessions s WHERE s.user_id = p_user AND s.tag = 'probe-step-up' LIMIT 1;
    IF v_sid IS NULL THEN
        v_sid := gen_random_uuid();
        INSERT INTO auth.sessions (id, user_id, created_at, updated_at, aal, tag)
        VALUES (v_sid, p_user, now(), now(), 'aal2', 'probe-step-up');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = p_user AND f.status = 'verified') THEN
        INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
        VALUES (gen_random_uuid(), p_user, 'probe step-up', 'totp', 'verified', now(), now(), 'probe');
    END IF;
    RETURN jsonb_build_object('sub', p_user, 'role', 'authenticated', 'session_id', v_sid, 'aal', 'aal2',
        'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', floor(extract(epoch FROM now()))::bigint)));
END $$;

-- Act as a signed-in person: the doors read auth.uid() from the claims.
CREATE FUNCTION pg_temp.ew_as(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', pg_temp.step_up_claims(p_user)::text, true);
$$;

-- The person's open request of one scope.
CREATE FUNCTION pg_temp.ew_request(p_user uuid, p_scope text) RETURNS org.deletion_requests LANGUAGE sql AS $$
    SELECT * FROM org.deletion_requests d
     WHERE d.user_id = p_user AND d.scope = p_scope AND d.status = 'scheduled';
$$;

-- Schedule, then answer the request's window in days and its metadata.
CREATE FUNCTION pg_temp.ew_switch(p_explicit boolean) RETURNS org.deletion_requests LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.ew_as(pg_temp.ew_freelancer());
    PERFORM org.schedule_freelancer_removal('CONFIRM', p_explicit);
    RETURN pg_temp.ew_request(pg_temp.ew_freelancer(), 'freelancer_profile');
END;
$$;
CREATE FUNCTION pg_temp.ew_delete() RETURNS org.deletion_requests LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.ew_as(pg_temp.ew_account());
    PERFORM org.schedule_account_deletion('CONFIRM');
    RETURN pg_temp.ew_request(pg_temp.ew_account(), 'account');
END;
$$;

CREATE FUNCTION pg_temp.ew_days(r org.deletion_requests) RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
    IF r.id IS NULL THEN
        RAISE EXCEPTION 'FAIL: no request was scheduled';
    END IF;
    IF r.scheduled_for <= r.requested_at THEN
        RAISE EXCEPTION 'FAIL: deletion_requests_window_check would not hold (% → %)', r.requested_at, r.scheduled_for;
    END IF;
    IF r.scheduled_for - r.requested_at <> pg_catalog.make_interval(days => pg_catalog.date_part('day', r.scheduled_for - r.requested_at)::integer) THEN
        RAISE EXCEPTION 'FAIL: the window % is not a whole number of days', r.scheduled_for - r.requested_at;
    END IF;
    RETURN pg_catalog.date_part('day', r.scheduled_for - r.requested_at)::integer;
END;
$$;

-- Set (or clear) the person's confirmed country, the override key.
CREATE FUNCTION pg_temp.ew_country(p_user uuid, p_country text) RETURNS void LANGUAGE sql AS $$
    INSERT INTO org.user_preferences (user_id, country) VALUES (p_user, p_country)
    ON CONFLICT (user_id) DO UPDATE SET country = EXCLUDED.country;
$$;
-- #endregion

-- #region 1. The dials are the owner's §17 table
DO $$
DECLARE
    v_expected jsonb := jsonb_build_object(
        'erasure_freelancer_profile_days', '{"default": 90, "by_country": {}}'::jsonb,
        'erasure_account_days', '{"default": 30, "by_country": {}}'::jsonb,
        'retention_ledger_years', '{"default": 7, "by_country": {"DE": 10, "FR": 10}}'::jsonb,
        'retention_legal_hold_years', '{"default": 5, "by_country": {}}'::jsonb,
        'retention_dispute_years', '{"default": 6, "by_country": {}}'::jsonb,
        'retention_consent_years', '{"default": 6, "by_country": {}}'::jsonb,
        'retention_security_log_months', '{"default": 12, "by_country": {}}'::jsonb,
        'retention_search_query_log_days', '{"default": 90, "by_country": {}}'::jsonb
    );
    v_eu text[] := ARRAY['AT','BE','BG','CY','CZ','DE','DK','EE','ES','FI','FR','GR','HR','HU','IE','IT',
                         'LT','LU','LV','MT','NL','PL','PT','RO','SE','SI','SK'];
    v_tax jsonb;
    k text;
BEGIN
    FOR k IN SELECT jsonb_object_keys(v_expected) LOOP
        IF (SELECT p.value FROM security.platform_params p WHERE p.key = k) IS DISTINCT FROM v_expected -> k THEN
            RAISE EXCEPTION 'FAIL 1: % is %, not the owner''s %', k,
                (SELECT p.value FROM security.platform_params p WHERE p.key = k), v_expected -> k;
        END IF;
        IF (SELECT p.description FROM security.platform_params p WHERE p.key = k) IS NULL THEN
            RAISE EXCEPTION 'FAIL 1: % has no description', k;
        END IF;
    END LOOP;

    SELECT p.value INTO v_tax FROM security.platform_params p WHERE p.key = 'retention_tax_reporting_years';
    IF v_tax -> 'default' IS DISTINCT FROM '6'::jsonb
       OR (SELECT pg_catalog.array_agg(x ORDER BY x) FROM jsonb_object_keys(v_tax -> 'by_country') x) IS DISTINCT FROM v_eu
       OR EXISTS (SELECT 1 FROM jsonb_each(v_tax -> 'by_country') e WHERE e.value IS DISTINCT FROM '10'::jsonb) THEN
        RAISE EXCEPTION 'FAIL 1: retention_tax_reporting_years is %, not 6 with the 27 EU member states at 10', v_tax;
    END IF;
    RAISE NOTICE 'PASS 1: the nine dials are seeded as the owner''s §17 table (the 27 EU states at 10 for tax reporting)';
END $$;
-- #endregion

-- #region 2. security.fn_retention_period
SAVEPOINT s2;
DO $$
DECLARE
    v_bad jsonb[] := ARRAY[
        '{"default": "7", "by_country": {}}', '{"default": 0, "by_country": {}}',
        '{"default": -1, "by_country": {}}', '{"default": 1.5, "by_country": {}}',
        '{"default": null, "by_country": {}}', '{"by_country": {}}', '7', '[]', '"seven"'
    ]::jsonb[];
    i integer;
BEGIN
    IF security.fn_retention_period('ledger', NULL) IS DISTINCT FROM interval '7 years'
       OR security.fn_retention_period('ledger', 'DE') IS DISTINCT FROM interval '10 years'
       OR security.fn_retention_period('ledger', ' fr ') IS DISTINCT FROM interval '10 years'
       OR security.fn_retention_period('ledger', 'GB') IS DISTINCT FROM interval '7 years'
       OR security.fn_retention_period('ledger', 'Germany') IS DISTINCT FROM interval '7 years' THEN
        RAISE EXCEPTION 'FAIL 2: the ledger period does not read its default and the DE/FR override';
    END IF;
    IF security.fn_retention_period('tax_reporting', 'GR') IS DISTINCT FROM interval '10 years'
       OR security.fn_retention_period('tax_reporting', 'US') IS DISTINCT FROM interval '6 years'
       OR security.fn_retention_period('legal_hold', 'DE') IS DISTINCT FROM interval '5 years'
       OR security.fn_retention_period('dispute', NULL) IS DISTINCT FROM interval '6 years'
       OR security.fn_retention_period('consent', NULL) IS DISTINCT FROM interval '6 years'
       OR security.fn_retention_period('security_log', NULL) IS DISTINCT FROM interval '12 months'
       OR security.fn_retention_period('search_query_log', NULL) IS DISTINCT FROM interval '90 days'
       OR security.fn_retention_period('erasure_freelancer_profile', NULL) IS DISTINCT FROM interval '90 days'
       OR security.fn_retention_period('erasure_account', 'PT') IS DISTINCT FROM interval '30 days' THEN
        RAISE EXCEPTION 'FAIL 2: a class does not read its dial in the unit its key ends in';
    END IF;

    FOR i IN 1 .. pg_catalog.array_length(v_bad, 1) LOOP
        PERFORM pg_temp.ew_dial('retention_ledger_years', v_bad[i]);
        IF security.fn_retention_period('ledger', NULL) IS NOT NULL THEN
            RAISE EXCEPTION 'FAIL 2: the unusable dial % answered %', v_bad[i], security.fn_retention_period('ledger', NULL);
        END IF;
    END LOOP;
    PERFORM pg_temp.ew_dial('retention_ledger_years', NULL);
    IF security.fn_retention_period('ledger', 'DE') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 2: a missing dial answered a period';
    END IF;

    -- An unusable override answers NULL rather than quietly taking the default; a malformed by_country
    -- is no override at all.
    PERFORM pg_temp.ew_dial('retention_ledger_years', '{"default": 7, "by_country": {"DE": "ten", "FR": null}}');
    IF security.fn_retention_period('ledger', 'DE') IS NOT NULL OR security.fn_retention_period('ledger', 'FR') IS NOT NULL
       OR security.fn_retention_period('ledger', 'GB') IS DISTINCT FROM interval '7 years' THEN
        RAISE EXCEPTION 'FAIL 2: an unusable override did not answer NULL, or spoiled another country';
    END IF;
    PERFORM pg_temp.ew_dial('retention_ledger_years', '{"default": 7, "by_country": [10]}');
    IF security.fn_retention_period('ledger', 'DE') IS DISTINCT FROM interval '7 years' THEN
        RAISE EXCEPTION 'FAIL 2: a by_country that is not an object did not leave the default';
    END IF;

    -- Longer than an interval holds: clamped, never an error.
    PERFORM pg_temp.ew_dial('retention_ledger_years', '{"default": 1000000000000, "by_country": {}}');
    IF security.fn_retention_period('ledger', NULL) IS NULL THEN
        RAISE EXCEPTION 'FAIL 2: an enormous period was refused rather than clamped';
    END IF;

    BEGIN
        PERFORM security.fn_retention_period('nope', NULL);
        RAISE EXCEPTION 'FAIL 2: an unknown class answered';
    EXCEPTION WHEN invalid_parameter_value THEN
        NULL;
    END;
    BEGIN
        PERFORM security.fn_retention_period(NULL, NULL);
        RAISE EXCEPTION 'FAIL 2: a NULL class answered';
    EXCEPTION WHEN invalid_parameter_value THEN
        NULL;
    END;
    RAISE NOTICE 'PASS 2: defaults, overrides (normalised), units, % unusable values, a malformed override and unknown classes', pg_catalog.array_length(v_bad, 1);
END $$;
ROLLBACK TO SAVEPOINT s2;
-- #endregion

-- #region 3. The two windows follow their dials
SAVEPOINT s3;
DO $$
DECLARE
    r org.deletion_requests;
    v_life jsonb;
BEGIN
    -- Seeded: 90 days for a switch to client, 30 for an account deletion.
    r := pg_temp.ew_switch(false);
    IF pg_temp.ew_days(r) <> 90 OR (r.metadata ->> 'explicit')::boolean IS DISTINCT FROM false
       OR (r.metadata ->> 'window_days')::integer IS DISTINCT FROM 90
       OR (r.metadata ->> 'window_fallback')::boolean IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'FAIL 3: a switch to client was scheduled % days out with %', pg_temp.ew_days(r), r.metadata;
    END IF;
    IF (org.fn_deletion_request_json(pg_temp.ew_freelancer(), 'freelancer_profile') ->> 'explicit')::boolean IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'FAIL 3: the request read does not say a switch to client is not explicit';
    END IF;
    PERFORM pg_temp.ew_as(pg_temp.ew_freelancer());
    v_life := org.get_account_lifecycle();
    IF v_life -> 'windows' IS DISTINCT FROM '{"freelancer_profile_days": 90, "erasure_days": 30}'::jsonb THEN
        RAISE EXCEPTION 'FAIL 3: the lifecycle read answered the windows %', v_life -> 'windows';
    END IF;

    r := pg_temp.ew_delete();
    IF pg_temp.ew_days(r) <> 30 OR (r.metadata ->> 'window_days')::integer IS DISTINCT FROM 30
       OR r.metadata ->> 'prior_visibility' IS NULL THEN
        RAISE EXCEPTION 'FAIL 3: an account deletion was scheduled % days out with %', pg_temp.ew_days(r), r.metadata;
    END IF;
    RAISE NOTICE 'PASS 3a: seeded, a switch to client waits 90 days and an account deletion 30, and the lifecycle read says so';
END $$;
ROLLBACK TO SAVEPOINT s3;

SAVEPOINT s3b;
DO $$
DECLARE
    r org.deletion_requests;
    v_life jsonb;
BEGIN
    PERFORM pg_temp.ew_dial('erasure_freelancer_profile_days', '{"default": 45, "by_country": {}}');
    PERFORM pg_temp.ew_dial('erasure_account_days', '{"default": 14, "by_country": {}}');
    PERFORM pg_temp.ew_as(pg_temp.ew_freelancer());
    v_life := org.get_account_lifecycle();
    IF v_life -> 'windows' IS DISTINCT FROM '{"freelancer_profile_days": 45, "erasure_days": 14}'::jsonb THEN
        RAISE EXCEPTION 'FAIL 3: after moving the dials the lifecycle read answered %', v_life -> 'windows';
    END IF;
    r := pg_temp.ew_switch(false);
    IF pg_temp.ew_days(r) <> 45 THEN
        RAISE EXCEPTION 'FAIL 3: a 45-day dial scheduled a switch to client % days out', pg_temp.ew_days(r);
    END IF;
    r := pg_temp.ew_delete();
    IF pg_temp.ew_days(r) <> 14 THEN
        RAISE EXCEPTION 'FAIL 3: a 14-day dial scheduled an account deletion % days out', pg_temp.ew_days(r);
    END IF;
    RAISE NOTICE 'PASS 3b: moved dials (45, 14) move both windows and the lifecycle read';
END $$;
ROLLBACK TO SAVEPOINT s3b;

SAVEPOINT s3c;
DO $$
DECLARE
    r org.deletion_requests;
BEGIN
    -- The person's confirmed country picks an override; another country keeps the default.
    PERFORM pg_temp.ew_dial('erasure_freelancer_profile_days', '{"default": 90, "by_country": {"ZZ": 60}}');
    PERFORM pg_temp.ew_country(pg_temp.ew_freelancer(), 'ZZ');
    r := pg_temp.ew_switch(false);
    IF pg_temp.ew_days(r) <> 60 THEN
        RAISE EXCEPTION 'FAIL 3: the ZZ override scheduled a switch to client % days out, not 60', pg_temp.ew_days(r);
    END IF;
END $$;
ROLLBACK TO SAVEPOINT s3c;

SAVEPOINT s3d;
DO $$
DECLARE
    v_bad jsonb[] := ARRAY['{"default": 0, "by_country": {}}', '{"default": "90", "by_country": {}}', NULL]::jsonb[];
    r org.deletion_requests;
    i integer;
BEGIN
    -- An unusable dial never lengthens a window: 30 days, recorded as a fallback.
    FOR i IN 1 .. 3 LOOP
        PERFORM pg_temp.ew_dial('erasure_freelancer_profile_days', v_bad[i]);
        PERFORM pg_temp.ew_dial('erasure_account_days', v_bad[i]);
        r := pg_temp.ew_switch(false);
        IF pg_temp.ew_days(r) <> 30 OR (r.metadata ->> 'window_fallback')::boolean IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'FAIL 3: the dial % scheduled a switch to client % days out (%)', COALESCE(v_bad[i]::text, 'missing'), pg_temp.ew_days(r), r.metadata;
        END IF;
        r := pg_temp.ew_delete();
        IF pg_temp.ew_days(r) <> 30 OR (r.metadata ->> 'window_fallback')::boolean IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'FAIL 3: the dial % scheduled an account deletion % days out (%)', COALESCE(v_bad[i]::text, 'missing'), pg_temp.ew_days(r), r.metadata;
        END IF;
        DELETE FROM org.deletion_requests d
         WHERE d.user_id IN (pg_temp.ew_freelancer(), pg_temp.ew_account()) AND d.status = 'scheduled';
        UPDATE org.users_public SET is_freelancer = true WHERE user_id = pg_temp.ew_freelancer();
    END LOOP;
    RAISE NOTICE 'PASS 3c: a country override applies, and a missing or invalid dial gives 30 days, recorded as a fallback';
END $$;
ROLLBACK TO SAVEPOINT s3d;
-- #endregion

-- #region 4. An explicit freelancer erasure is done within 30 days
SAVEPOINT s4;
DO $$
DECLARE
    v_dials jsonb[] := ARRAY[
        '{"default": 1, "by_country": {}}', '{"default": 14, "by_country": {}}',
        '{"default": 30, "by_country": {}}', '{"default": 31, "by_country": {}}',
        '{"default": 365, "by_country": {}}', '{"default": "x", "by_country": {}}', NULL
    ]::jsonb[];
    v_want integer[] := ARRAY[1, 14, 30, 30, 30, 30, 30];
    r org.deletion_requests;
    i integer;
BEGIN
    -- The switch-to-client dial is left at 90: an explicit erasure never reads it.
    FOR i IN 1 .. pg_catalog.array_length(v_want, 1) LOOP
        PERFORM pg_temp.ew_dial('erasure_account_days', v_dials[i]);
        r := pg_temp.ew_switch(true);
        IF pg_temp.ew_days(r) <> v_want[i] OR pg_temp.ew_days(r) > 30 THEN
            RAISE EXCEPTION 'FAIL 4: with erasure_account_days % an explicit erasure waits % days, not %',
                COALESCE(v_dials[i]::text, 'missing'), pg_temp.ew_days(r), v_want[i];
        END IF;
        IF (r.metadata ->> 'explicit')::boolean IS DISTINCT FROM true
           OR (org.fn_deletion_request_json(pg_temp.ew_freelancer(), 'freelancer_profile') ->> 'explicit')::boolean IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'FAIL 4: an explicit erasure did not record metadata.explicit (%)', r.metadata;
        END IF;
        DELETE FROM org.deletion_requests d WHERE d.user_id = pg_temp.ew_freelancer() AND d.status = 'scheduled';
        UPDATE org.users_public SET is_freelancer = true WHERE user_id = pg_temp.ew_freelancer();
    END LOOP;
    RAISE NOTICE 'PASS 4a: an explicit erasure waits erasure_account_days (1, 14, 30) and never more than 30 (31, 365, invalid, missing)';
END $$;
ROLLBACK TO SAVEPOINT s4;

-- As the signed-in person, through the client grant.
SAVEPOINT s4b;
SELECT pg_temp.ew_as(pg_temp.ew_freelancer());
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v jsonb;
BEGIN
    v := org.schedule_freelancer_removal('CONFIRM', true);
    IF (v ->> 'explicit')::boolean IS DISTINCT FROM true
       OR (v ->> 'scheduled_for')::timestamptz - (v ->> 'requested_at')::timestamptz <> interval '30 days' THEN
        RAISE EXCEPTION 'FAIL 4: a signed-in explicit erasure answered %', v;
    END IF;
    RAISE NOTICE 'PASS 4b: a signed-in person schedules an explicit erasure 30 days out, and the answer says explicit';
END $$;
RESET ROLE;
ROLLBACK TO SAVEPOINT s4b;
-- #endregion

-- #region 5. The security-log sweep
CREATE FUNCTION pg_temp.ew_audit(p_tag text, p_age interval) RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata, ip, user_agent, created_at)
    VALUES (pg_temp.ew_account(), 'probe.ew.' || p_tag, 'probe', gen_random_uuid(), '{}'::jsonb,
            '203.0.113.9'::inet, 'probe-ew-agent', now() - p_age)
    RETURNING id;
$$;
CREATE FUNCTION pg_temp.ew_auth(p_tag text, p_age interval) RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO auth.audit_log_entries (instance_id, id, payload, created_at, ip_address)
    VALUES ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
            json_build_object('action', 'probe-ew-' || p_tag), CASE WHEN p_age IS NULL THEN NULL ELSE now() - p_age END,
            '203.0.113.9')
    RETURNING id;
$$;
-- 'blanked', 'kept' or 'gone'.
CREATE FUNCTION pg_temp.ew_audit_state(p_tag text) RETURNS text LANGUAGE sql AS $$
    SELECT COALESCE((SELECT CASE WHEN a.ip IS NULL AND a.user_agent IS NULL THEN 'blanked' ELSE 'kept' END
                       FROM security.audit_logs a WHERE a.action = 'probe.ew.' || p_tag), 'gone');
$$;
CREATE FUNCTION pg_temp.ew_auth_alive(p_tag text) RETURNS boolean LANGUAGE sql AS $$
    SELECT EXISTS (SELECT 1 FROM auth.audit_log_entries e WHERE e.payload ->> 'action' = 'probe-ew-' || p_tag);
$$;
CREATE FUNCTION pg_temp.ew_due(p_age interval) RETURNS integer LANGUAGE sql AS $$
    SELECT (SELECT count(*) FROM security.audit_logs a
             WHERE a.created_at < now() - p_age AND (a.ip IS NOT NULL OR a.user_agent IS NOT NULL))::integer
         + (SELECT count(*) FROM auth.audit_log_entries e WHERE e.created_at < now() - p_age)::integer;
$$;
CREATE FUNCTION pg_temp.ew_logs(p_reason text) RETURNS integer LANGUAGE sql AS $$
    SELECT count(*)::integer FROM ops.log_entries
     WHERE client_id = 'scheduler:security-log-retention:' || p_reason
       AND scope = 'security.retention' AND level = 'warn' AND source = 'server'
       AND created_at = now();
$$;

SAVEPOINT s5;
DO $$
DECLARE
    v_due integer;
    v jsonb;
BEGIN
    PERFORM pg_temp.ew_audit('13m', interval '13 months');
    PERFORM pg_temp.ew_audit('11m', interval '11 months');
    PERFORM pg_temp.ew_auth('13m', interval '13 months');
    PERFORM pg_temp.ew_auth('11m', interval '11 months');
    PERFORM pg_temp.ew_auth('undated', NULL);
    v_due := pg_temp.ew_due(interval '12 months');

    v := security.fn_prune_security_logs();
    IF pg_temp.ew_audit_state('13m') <> 'blanked' OR pg_temp.ew_audit_state('11m') <> 'kept' THEN
        RAISE EXCEPTION 'FAIL 5: the 13-month audit row is % and the 11-month one %',
            pg_temp.ew_audit_state('13m'), pg_temp.ew_audit_state('11m');
    END IF;
    IF pg_temp.ew_auth_alive('13m') OR NOT pg_temp.ew_auth_alive('11m') OR NOT pg_temp.ew_auth_alive('undated') THEN
        RAISE EXCEPTION 'FAIL 5: GoTrue''s audit trail was not cut at 12 months (13m alive %, 11m %, undated %)',
            pg_temp.ew_auth_alive('13m'), pg_temp.ew_auth_alive('11m'), pg_temp.ew_auth_alive('undated');
    END IF;
    IF (v ->> 'audit_logs_blanked')::integer + (v ->> 'auth_audit_deleted')::integer <> v_due
       OR pg_temp.ew_due(interval '12 months') <> 0 THEN
        RAISE EXCEPTION 'FAIL 5: % rows were due, the sweep answered % and % remain', v_due, v, pg_temp.ew_due(interval '12 months');
    END IF;
    IF (SELECT a.metadata FROM security.audit_logs a WHERE a.action = 'probe.ew.13m') IS NULL THEN
        RAISE EXCEPTION 'FAIL 5: the blanked audit row lost its record';
    END IF;

    v := security.fn_prune_security_logs();
    IF v IS DISTINCT FROM '{"audit_logs_blanked": 0, "auth_audit_deleted": 0, "log_entries_deleted": 0,
                            "connection_audit_deleted": 0, "plugin_audit_deleted": 0, "call_audit_blanked": 0}'::jsonb THEN
        RAISE EXCEPTION 'FAIL 5: a second run answered %', v;
    END IF;
    IF pg_temp.ew_logs('invalid_dial') + pg_temp.ew_logs('backlog') <> 0 THEN
        RAISE EXCEPTION 'FAIL 5: a run on a valid dial with nothing left over wrote a warning row';
    END IF;
    RAISE NOTICE 'PASS 5a: 12 months blank the old audit row (kept) and delete the old GoTrue entry; younger and undated rows stay; a second run does nothing';
END $$;
ROLLBACK TO SAVEPOINT s5;

SAVEPOINT s5b;
DO $$
BEGIN
    PERFORM pg_temp.ew_dial('retention_security_log_months', '{"default": 6, "by_country": {}}');
    PERFORM pg_temp.ew_audit('7m', interval '7 months');
    PERFORM pg_temp.ew_audit('5m', interval '5 months');
    PERFORM pg_temp.ew_auth('7m', interval '7 months');
    PERFORM pg_temp.ew_auth('5m', interval '5 months');
    PERFORM security.fn_prune_security_logs();
    IF pg_temp.ew_audit_state('7m') <> 'blanked' OR pg_temp.ew_audit_state('5m') <> 'kept'
       OR pg_temp.ew_auth_alive('7m') OR NOT pg_temp.ew_auth_alive('5m') THEN
        RAISE EXCEPTION 'FAIL 5: a 6-month dial did not move the boundary';
    END IF;
    -- Two months on, the 5-month rows are 7 months old.
    PERFORM security.fn_prune_security_logs(5000, now() + interval '2 months');
    IF pg_temp.ew_audit_state('5m') <> 'blanked' OR pg_temp.ew_auth_alive('5m') THEN
        RAISE EXCEPTION 'FAIL 5: with p_now two months on, a 6-month dial kept the rows then 7 months old';
    END IF;
    RAISE NOTICE 'PASS 5b: the dial (6 months) and p_now move the boundary';
END $$;
ROLLBACK TO SAVEPOINT s5b;

SAVEPOINT s5c;
DO $$
DECLARE
    v_bad jsonb[] := ARRAY['{"default": 0, "by_country": {}}', '{"default": "12", "by_country": {}}', '12']::jsonb[];
    v_row ops.log_entries;
    i integer;
BEGIN
    FOR i IN 1 .. 4 LOOP
        PERFORM pg_temp.ew_dial('retention_security_log_months', CASE WHEN i <= 3 THEN v_bad[i] END);
        PERFORM pg_temp.ew_audit('13m-' || i, interval '13 months');
        PERFORM pg_temp.ew_audit('11m-' || i, interval '11 months');
        PERFORM security.fn_prune_security_logs();
        IF pg_temp.ew_audit_state('13m-' || i) <> 'blanked' OR pg_temp.ew_audit_state('11m-' || i) <> 'kept' THEN
            RAISE EXCEPTION 'FAIL 5: the dial % did not fall back to 12 months', COALESCE(v_bad[i]::text, 'missing');
        END IF;
        IF pg_temp.ew_logs('invalid_dial') <> i THEN
            RAISE EXCEPTION 'FAIL 5: % unusable dials wrote % warning rows', i, pg_temp.ew_logs('invalid_dial');
        END IF;
    END LOOP;
    SELECT * INTO v_row FROM ops.log_entries l
     WHERE l.client_id = 'scheduler:security-log-retention:invalid_dial' AND l.created_at = now()
     ORDER BY l.id DESC LIMIT 1;
    IF v_row.data ->> 'key' IS DISTINCT FROM 'retention_security_log_months'
       OR (v_row.data ->> 'fallback_months')::integer IS DISTINCT FROM 12
       OR v_row.data ->> 'job' IS DISTINCT FROM 'security-log-retention' THEN
        RAISE EXCEPTION 'FAIL 5: the warning row carries %', v_row.data;
    END IF;
    RAISE NOTICE 'PASS 5c: 3 invalid dials and a missing one each kept 12 months and wrote one warning row';
END $$;
ROLLBACK TO SAVEPOINT s5c;

SAVEPOINT s5d;
DO $$
DECLARE
    v_due integer;
    v jsonb;
    i integer;
BEGIN
    FOR i IN 1 .. 25 LOOP
        PERFORM pg_temp.ew_audit('old-' || i, pg_catalog.make_interval(months => 13, days => i));
    END LOOP;
    v_due := pg_temp.ew_due(interval '12 months');
    v := security.fn_prune_security_logs(1);
    IF (v ->> 'audit_logs_blanked')::integer <> 20 THEN
        RAISE EXCEPTION 'FAIL 5: a run in batches of 1 blanked % audit rows, not 20', v ->> 'audit_logs_blanked';
    END IF;
    IF pg_temp.ew_logs('backlog') <> 1 THEN
        RAISE EXCEPTION 'FAIL 5: a run that stopped at its cap wrote % backlog rows, not one', pg_temp.ew_logs('backlog');
    END IF;
    v := security.fn_prune_security_logs(10);
    IF pg_temp.ew_due(interval '12 months') <> 0 OR pg_temp.ew_logs('backlog') <> 1 THEN
        RAISE EXCEPTION 'FAIL 5: the next run left % due rows or warned again', pg_temp.ew_due(interval '12 months');
    END IF;
    RAISE NOTICE 'PASS 5d: one run stops at 20 batches and logs the backlog; the next run drains it';
END $$;
ROLLBACK TO SAVEPOINT s5d;

-- PRD-C41: the four other logs of the security-log class, one row each side of the boundary.
CREATE FUNCTION pg_temp.ew_four(p_tag text, p_age interval) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_call uuid := (SELECT c.id FROM scheduling.discovery_calls c ORDER BY c.id LIMIT 1);
BEGIN
    IF v_call IS NULL THEN
        RAISE EXCEPTION 'FAIL 5: the seed has no discovery call to hang a call_audit row on';
    END IF;
    INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, user_id, user_agent, created_at)
    VALUES ('probe-ew-' || p_tag, 'error', 'probe ' || p_tag, now() - p_age, 'server', 'probe', pg_temp.ew_account(),
            'probe-ew-agent', now() - p_age);
    INSERT INTO integrations.connection_audit (user_id, provider_slug, action, detail, created_at)
    VALUES (pg_temp.ew_account(), 'google', 'connected', 'probe-ew-' || p_tag, now() - p_age);
    INSERT INTO integrations.plugin_audit (user_id, action, detail, created_at)
    VALUES (pg_temp.ew_account(), 'installed', 'probe-ew-' || p_tag, now() - p_age);
    INSERT INTO scheduling.call_audit (call_id, action, actor_user_id, detail, created_at)
    VALUES (v_call, 'cancelled', pg_temp.ew_account(), 'probe-ew-' || p_tag, now() - p_age);
END;
$$;
-- One letter per table, in order: log_entries, connection_audit, plugin_audit, call_audit. 'k' kept,
-- 'g' gone, 'b' blanked (the call row with its actor and words gone, its call and action kept).
CREATE FUNCTION pg_temp.ew_four_state(p_tag text) RETURNS text LANGUAGE sql AS $$
    SELECT CASE WHEN EXISTS (SELECT 1 FROM ops.log_entries l WHERE l.client_id = 'probe-ew-' || p_tag) THEN 'k' ELSE 'g' END
        || CASE WHEN EXISTS (SELECT 1 FROM integrations.connection_audit a WHERE a.detail = 'probe-ew-' || p_tag) THEN 'k' ELSE 'g' END
        || CASE WHEN EXISTS (SELECT 1 FROM integrations.plugin_audit a WHERE a.detail = 'probe-ew-' || p_tag) THEN 'k' ELSE 'g' END
        || CASE WHEN EXISTS (SELECT 1 FROM scheduling.call_audit a
                              WHERE a.detail = 'probe-ew-' || p_tag AND a.actor_user_id = pg_temp.ew_account()) THEN 'k'
                WHEN EXISTS (SELECT 1 FROM scheduling.call_audit a
                              WHERE a.actor_user_id IS NULL AND a.detail IS NULL AND a.action = 'cancelled'
                                AND a.created_at = now() - CASE p_tag WHEN '13m' THEN interval '13 months'
                                                                       WHEN '11m' THEN interval '11 months' END) THEN 'b'
                ELSE 'g' END;
$$;

SAVEPOINT s5e;
DO $$
DECLARE
    v jsonb;
BEGIN
    PERFORM pg_temp.ew_four('13m', interval '13 months');
    PERFORM pg_temp.ew_four('11m', interval '11 months');
    v := security.fn_prune_security_logs();
    IF pg_temp.ew_four_state('13m') <> 'gggb' OR pg_temp.ew_four_state('11m') <> 'kkkk' THEN
        RAISE EXCEPTION 'FAIL 5: past 12 months the four logs are % (want gggb), and younger %  (want kkkk)',
            pg_temp.ew_four_state('13m'), pg_temp.ew_four_state('11m');
    END IF;
    IF (v ->> 'log_entries_deleted')::integer < 1 OR (v ->> 'connection_audit_deleted')::integer < 1
       OR (v ->> 'plugin_audit_deleted')::integer < 1 OR (v ->> 'call_audit_blanked')::integer < 1 THEN
        RAISE EXCEPTION 'FAIL 5: the sweep did not count the four logs it pruned: %', v;
    END IF;
    IF EXISTS (SELECT 1 FROM ops.log_entries l WHERE l.created_at < now() - interval '12 months')
       OR EXISTS (SELECT 1 FROM integrations.connection_audit a WHERE a.created_at < now() - interval '12 months')
       OR EXISTS (SELECT 1 FROM integrations.plugin_audit a WHERE a.created_at < now() - interval '12 months')
       OR EXISTS (SELECT 1 FROM scheduling.call_audit a WHERE a.created_at < now() - interval '12 months'
                                                        AND (a.actor_user_id IS NOT NULL OR a.detail IS NOT NULL)) THEN
        RAISE EXCEPTION 'FAIL 5: a row past 12 months still holds its person in one of the four logs';
    END IF;
    -- Two months on, the 11-month rows are 13 months old.
    PERFORM security.fn_prune_security_logs(5000, now() + interval '2 months');
    IF pg_temp.ew_four_state('11m') <> 'gggb' THEN
        RAISE EXCEPTION 'FAIL 5: with p_now two months on, the 11-month rows of the four logs are % (want gggb)',
            pg_temp.ew_four_state('11m');
    END IF;
    RAISE NOTICE 'PASS 5e: past 12 months ops.log_entries, connection_audit and plugin_audit rows are deleted and call_audit rows lose their person and words; younger rows stay; p_now moves the boundary';
END $$;
ROLLBACK TO SAVEPOINT s5e;

SAVEPOINT s5f;
DO $$
DECLARE
    v jsonb;
    v_row ops.log_entries;
    i integer;
BEGIN
    FOR i IN 1 .. 25 LOOP
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, created_at)
        VALUES ('probe-ew-old-' || i, 'error', 'probe', now(), 'server', now() - pg_catalog.make_interval(months => 13, days => i));
    END LOOP;
    v := security.fn_prune_security_logs(1);
    SELECT * INTO v_row FROM ops.log_entries l
     WHERE l.client_id = 'scheduler:security-log-retention:backlog' AND l.created_at = now();
    IF (v ->> 'log_entries_deleted')::integer <> 20 OR NOT (v_row.data -> 'tables') ? 'ops.log_entries'
       OR (v_row.data ->> 'log_entries_deleted')::integer <> 20 THEN
        RAISE EXCEPTION 'FAIL 5: a run in batches of 1 deleted % log entries and its backlog row says %', v ->> 'log_entries_deleted', v_row.data;
    END IF;
    PERFORM security.fn_prune_security_logs(10);
    IF EXISTS (SELECT 1 FROM ops.log_entries l WHERE l.client_id LIKE 'probe-ew-old-%') THEN
        RAISE EXCEPTION 'FAIL 5: the next run did not drain the log-entry backlog';
    END IF;

    -- An unusable dial writes its warning first; twenty years on, the run must still not reach it.
    PERFORM pg_temp.ew_dial('retention_security_log_months', '{"default": 0, "by_country": {}}');
    PERFORM security.fn_prune_security_logs(5000, now() + interval '20 years');
    IF pg_temp.ew_logs('invalid_dial') <> 1 THEN
        RAISE EXCEPTION 'FAIL 5: a run with p_now in the future deleted its own warning row';
    END IF;
    RAISE NOTICE 'PASS 5f: a log-entry backlog is named and drained; a future p_now never deletes the run''s own warning';
END $$;
ROLLBACK TO SAVEPOINT s5f;
-- #endregion

-- #region 6. Grants and the job
DO $$
DECLARE
    v_prune regprocedure := 'security.fn_prune_security_logs(integer, timestamptz)'::regprocedure;
    v_period regprocedure := 'security.fn_retention_period(text, text)'::regprocedure;
    v_window regprocedure := 'org.fn_erasure_window(uuid, text)'::regprocedure;
    v_switch regprocedure := 'org.schedule_freelancer_removal(text, boolean)'::regprocedure;
BEGIN
    IF has_function_privilege('anon', v_prune, 'EXECUTE') OR has_function_privilege('authenticated', v_prune, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_prune, 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 6: the security-log sweep is not service_role only';
    END IF;
    IF has_function_privilege('anon', v_period, 'EXECUTE') OR has_function_privilege('authenticated', v_period, 'EXECUTE')
       OR has_function_privilege('anon', v_window, 'EXECUTE') OR has_function_privilege('authenticated', v_window, 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 6: a client can call the period reader or the window helper';
    END IF;
    IF NOT has_function_privilege('authenticated', v_switch, 'EXECUTE') OR has_function_privilege('anon', v_switch, 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 6: schedule_freelancer_removal(text, boolean) is not a signed-in person''s door';
    END IF;
    IF pg_catalog.to_regprocedure('org.schedule_freelancer_removal(text)') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 6: the old one-argument schedule_freelancer_removal(text) still exists';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
                WHERE p.oid IN (v_prune, v_period, v_window, v_switch)
                  AND NOT (p.prosecdef AND 'search_path=""' = ANY (p.proconfig))) THEN
        RAISE EXCEPTION 'FAIL 6: a new or changed function is not a SECURITY DEFINER pinned to search_path = ''''';
    END IF;
    RAISE NOTICE 'PASS 6a: the sweep is service_role''s, the reader and helper nobody''s, the two-argument switch a signed-in person''s';
END $$;

SAVEPOINT s6;
DO $$
BEGIN
    PERFORM pg_temp.ew_audit('run-job-13m', interval '13 months');
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE
    r jsonb;
BEGIN
    r := ops.run_job('security-log-retention');
    IF r ->> 'kind' IS DISTINCT FROM 'sql' OR (r #>> '{result,fn_prune_security_logs,audit_logs_blanked}')::integer < 1 THEN
        RAISE EXCEPTION 'FAIL 6: ops.run_job answered % with a 13-month row due', r;
    END IF;
    RAISE NOTICE 'PASS 6b: the job runs by hand through ops.run_job [%]', r;
END $$;
RESET ROLE;
ROLLBACK TO SAVEPOINT s6;

DO $$
DECLARE
    j ops.scheduled_jobs;
BEGIN
    IF pg_catalog.to_regproc('security.fn_prune_security_logs') IS NULL THEN
        RAISE EXCEPTION 'FAIL 6: to_regproc cannot resolve security.fn_prune_security_logs by name';
    END IF;
    SELECT * INTO j FROM ops.scheduled_jobs s WHERE s.name = 'security-log-retention';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FAIL 6: security-log-retention is not registered; reset the database once the function exists';
    END IF;
    IF NOT j.enabled OR j.kind <> 'sql' OR j.schedule <> '58 4 * * *'
       OR j.command <> 'SELECT security.fn_prune_security_logs();' THEN
        RAISE EXCEPTION 'FAIL 6: the job is registered as % / % / % (enabled %)', j.kind, j.schedule, j.command, j.enabled;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM cron.job c
                    WHERE c.jobname = 'security-log-retention' AND c.active AND c.schedule = '58 4 * * *'
                      AND c.command = ops.fn_job_command('security-log-retention')) THEN
        RAISE EXCEPTION 'FAIL 6: pg_cron does not run security-log-retention at 04:58';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM ops.scheduled_jobs s WHERE s.name = 'search-query-log-retention' AND s.enabled) THEN
        RAISE EXCEPTION 'FAIL 6: search-query-log-retention is no longer registered';
    END IF;
    RAISE NOTICE 'PASS 6c: security-log-retention is registered and pg_cron runs it daily at 04:58, beside search-query-log-retention';
END $$;
-- #endregion

ROLLBACK;
