-- =============================================================================================
-- Probe: the legal-hold vault, the erasure tombstone and the restore replay (IDENTITY ERA4, Decision
-- #631; Decision #336 ruling I1 (a) and the backup statement, ⚖️ pending counsel; Decision #610 (B)).
--
--   1. An erased payee with ledger rows gets one hold, captured before the erasure blanks the profile:
--      its Vault secret decrypts, as the service role, to exactly the identity set (legal name, date of
--      birth, country, the payout-account and verification references), and its dates are the ones the
--      classes run from. A second erasure captures nothing new.
--   2. A person with no money or KYC records leaves no hold.
--   3. No client role reads a hold, a tombstone or the decrypted secret.
--   4. The purge removes a hold only once every class it serves has run out under the current dials,
--      deletes its Vault secret with it, and shortening a dial brings the purge forward; an unusable dial
--      never purges.
--   5. The sweep (org.fn_purge_due_deletions) writes one tombstone per completed erasure and nothing
--      else; the bucket copy's doors claim it until it is confirmed.
--   6. security.replay_erasures re-erases a "restored" profile from its tombstone, completes the
--      request the restore brought back, and a second replay changes nothing.
--   7. The doors are the service role's alone, and security-legal-hold-purge is registered daily at 05:03.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing (the Vault secrets it creates roll
-- back with it). Run against a migrated, seeded local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/legal_hold_vault.sql
-- The payee is the first seeded person with ledger rows on their own wallet and a payout account; the
-- person with no records is the first seeded profile security.fn_has_retained_records says has none.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL timezone = 'UTC';
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Fixtures (as postgres)
SELECT set_config('probe.lh_payee', COALESCE((
    SELECT u.user_id::text FROM org.users_public u
     WHERE EXISTS (SELECT 1 FROM finance.wallets w JOIN finance.transactions t ON t.wallet_id = w.id
                    WHERE w.owner_type IN ('user', 'freelancer') AND w.owner_id = u.user_id)
       AND EXISTS (SELECT 1 FROM finance.payout_accounts a WHERE a.owner_type IN ('user', 'freelancer') AND a.owner_id = u.user_id)
     ORDER BY u.username LIMIT 1), ''), true);
SELECT set_config('probe.lh_none', COALESCE((
    SELECT u.user_id::text FROM org.users_public u
     WHERE NOT security.fn_has_retained_records(u.user_id)
     ORDER BY u.username LIMIT 1), ''), true);

DO $$
BEGIN
    IF current_setting('probe.lh_payee') = '' THEN
        RAISE EXCEPTION 'FAIL 0: no seeded person has ledger rows and a payout account';
    END IF;
    IF current_setting('probe.lh_none') = '' THEN
        RAISE EXCEPTION 'FAIL 0: every seeded person has money or KYC records';
    END IF;
END $$;

CREATE FUNCTION pg_temp.lh_payee() RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('probe.lh_payee')::uuid; $$;
CREATE FUNCTION pg_temp.lh_none() RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('probe.lh_none')::uuid; $$;
CREATE FUNCTION pg_temp.lh_dial(p_key text, p_value jsonb) RETURNS void LANGUAGE sql AS $$
    UPDATE security.platform_params SET value = p_value WHERE key = p_key;
$$;

-- The identity set as the probe computes it from the source rows, BEFORE the erasure.
CREATE TEMP TABLE lh_expected (subject_id uuid PRIMARY KEY, identity jsonb) ON COMMIT DROP;
INSERT INTO lh_expected
SELECT u.user_id, jsonb_build_object(
    'subject_id', u.user_id,
    'legal_name', NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), ''),
    'date_of_birth', u.dob,
    'country', COALESCE((SELECT p.country FROM org.user_preferences p WHERE p.user_id = u.user_id), u.country),
    'stripe', COALESCE((SELECT jsonb_agg(jsonb_build_object('provider', a.provider, 'account_id', a.account_id, 'owner_type', a.owner_type) ORDER BY a.account_id)
                          FROM finance.payout_accounts a WHERE a.owner_type IN ('user', 'freelancer') AND a.owner_id = u.user_id), '[]'::jsonb),
    'kyc', COALESCE((SELECT jsonb_agg(jsonb_build_object('provider', v.provider, 'reference', v.provider_ref, 'status', v.status, 'subject_type', v.subject_type) ORDER BY v.provider, v.provider_ref)
                       FROM finance.verification_cases v WHERE v.subject_type IN ('user', 'freelancer') AND v.subject_id = u.user_id), '[]'::jsonb))
  FROM org.users_public u WHERE u.user_id = pg_temp.lh_payee();
GRANT SELECT ON lh_expected TO PUBLIC;
-- #endregion

-- #region 1. The payee's hold
DO $$
DECLARE
    v_hold security.legal_hold_identities;
    v_last timestamptz;
BEGIN
    IF EXISTS (SELECT 1 FROM security.legal_hold_identities h WHERE h.subject_id = pg_temp.lh_payee()) THEN
        RAISE EXCEPTION 'FAIL 1: the payee had a hold before any erasure';
    END IF;
    PERFORM org.fn_erase_account(pg_temp.lh_payee());
    SELECT * INTO v_hold FROM security.legal_hold_identities h WHERE h.subject_id = pg_temp.lh_payee();
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FAIL 1: an erased payee with ledger rows left no hold';
    END IF;
    IF (SELECT count(*) FROM security.legal_hold_identities h WHERE h.subject_id = pg_temp.lh_payee()) <> 1 THEN
        RAISE EXCEPTION 'FAIL 1: more than one hold';
    END IF;
    SELECT max(t.created_at) INTO v_last FROM finance.wallets w JOIN finance.transactions t ON t.wallet_id = w.id
     WHERE w.owner_type IN ('user', 'freelancer') AND w.owner_id = pg_temp.lh_payee();
    IF v_hold.relationship_ended_at <> now()
       OR v_hold.ledger_year_ended_at IS DISTINCT FROM (date_trunc('year', v_last AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '1 year')
       OR v_hold.jurisdiction::text IS DISTINCT FROM (SELECT CASE WHEN e.identity ->> 'country' ~ '^[A-Z]{2}$' THEN e.identity ->> 'country' END FROM lh_expected e) THEN
        RAISE EXCEPTION 'FAIL 1: the hold''s dates or jurisdiction are wrong: %', row_to_json(v_hold);
    END IF;
    -- The erasure blanked the profile, so the set must have been read before it.
    IF (SELECT NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), '') FROM org.users_public u WHERE u.user_id = pg_temp.lh_payee()) IS NOT DISTINCT FROM
       (SELECT e.identity ->> 'legal_name' FROM lh_expected e) THEN
        RAISE EXCEPTION 'FAIL 1: the profile still carries the legal name after the erasure';
    END IF;
    PERFORM org.fn_erase_account(pg_temp.lh_payee());
    IF (SELECT count(*) FROM security.legal_hold_identities h WHERE h.subject_id = pg_temp.lh_payee()) <> 1
       OR (SELECT h.vault_secret_id FROM security.legal_hold_identities h WHERE h.subject_id = pg_temp.lh_payee()) <> v_hold.vault_secret_id THEN
        RAISE EXCEPTION 'FAIL 1: a second erasure captured a second hold';
    END IF;
    PERFORM set_config('probe.lh_secret', v_hold.vault_secret_id::text, true);
    RAISE NOTICE 'PASS 1a: one hold, captured before the profile was blanked, with its dates and jurisdiction; a second erasure adds none';
END $$;

SET LOCAL ROLE service_role;
DO $$
DECLARE
    v_set jsonb;
BEGIN
    SELECT s.decrypted_secret::jsonb INTO v_set FROM vault.decrypted_secrets s
     WHERE s.id = current_setting('probe.lh_secret')::uuid;
    IF v_set IS DISTINCT FROM (SELECT e.identity FROM lh_expected e) THEN
        RAISE EXCEPTION 'FAIL 1: the secret decrypts to %, not %', v_set, (SELECT e.identity FROM lh_expected e);
    END IF;
    IF v_set ->> 'legal_name' IS NULL OR v_set ->> 'date_of_birth' IS NULL OR jsonb_array_length(v_set -> 'stripe') = 0 THEN
        RAISE EXCEPTION 'FAIL 1: the identity set is missing its name, date of birth or Stripe reference: %', v_set;
    END IF;
    RAISE NOTICE 'PASS 1b: as the service role the secret decrypts to exactly the identity set';
END $$;
RESET ROLE;
-- #endregion

-- #region 2. No records, no hold
DO $$
BEGIN
    PERFORM org.fn_erase_account(pg_temp.lh_none());
    IF EXISTS (SELECT 1 FROM security.legal_hold_identities h WHERE h.subject_id = pg_temp.lh_none()) THEN
        RAISE EXCEPTION 'FAIL 2: a person with no money or KYC records was given a hold';
    END IF;
    RAISE NOTICE 'PASS 2: a person with no money or KYC records leaves no hold';
END $$;
-- #endregion

-- #region 3. No client role reads it
SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.lh_payee(), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    r text;
BEGIN
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF has_table_privilege(r, 'security.legal_hold_identities', 'SELECT')
           OR has_table_privilege(r, 'security.erasure_log', 'SELECT')
           OR has_table_privilege(r, 'security.erasure_log_exports', 'SELECT')
           OR has_table_privilege(r, 'vault.decrypted_secrets', 'SELECT') THEN
            RAISE EXCEPTION 'FAIL 3: % can select a hold, a tombstone or a decrypted secret', r;
        END IF;
    END LOOP;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'security.legal_hold_identities'::regclass)
       OR NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'security.erasure_log'::regclass) THEN
        RAISE EXCEPTION 'FAIL 3: RLS is off on the hold or the tombstone';
    END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM 1 FROM security.legal_hold_identities;
    RAISE EXCEPTION 'FAIL 3: a signed-in person read the holds';
EXCEPTION WHEN insufficient_privilege THEN
    NULL;
END $$;
DO $$
BEGIN
    PERFORM 1 FROM vault.decrypted_secrets;
    RAISE EXCEPTION 'FAIL 3: a signed-in person read Vault';
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS 3: no client role reads a hold, a tombstone or a decrypted secret, and RLS is on';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
-- #endregion

-- #region 4. The purge follows the current dials
SAVEPOINT s4;
DO $$
DECLARE
    v_hold uuid := (SELECT h.id FROM security.legal_hold_identities h WHERE h.subject_id = pg_temp.lh_payee());
    v_secret uuid := current_setting('probe.lh_secret')::uuid;
    v_due timestamptz;
BEGIN
    v_due := security.fn_legal_hold_due_at(v_hold);
    IF v_due IS NULL OR v_due < now() + interval '5 years' THEN
        RAISE EXCEPTION 'FAIL 4: with the seeded dials the hold falls due at %', v_due;
    END IF;
    IF security.fn_purge_legal_holds(now()) <> 0 OR security.fn_purge_legal_holds(v_due - interval '1 day') <> 0 THEN
        RAISE EXCEPTION 'FAIL 4: a hold was purged before its classes ran out';
    END IF;

    -- An unusable dial never purges.
    PERFORM pg_temp.lh_dial('retention_legal_hold_years', '{"default": 0, "by_country": {}}');
    IF security.fn_legal_hold_due_at(v_hold) IS NOT NULL OR security.fn_purge_legal_holds(now() + interval '100 years') <> 0 THEN
        RAISE EXCEPTION 'FAIL 4: an unusable dial purged the hold';
    END IF;

    -- Shortening every dial to a year brings it forward: not yet now, but within two years.
    PERFORM pg_temp.lh_dial(k, '{"default": 1, "by_country": {}}')
       FROM unnest(ARRAY['retention_legal_hold_years', 'retention_ledger_years', 'retention_tax_reporting_years', 'retention_dispute_years']) k;
    IF security.fn_legal_hold_due_at(v_hold) > now() + interval '2 years' THEN
        RAISE EXCEPTION 'FAIL 4: one-year dials still put the purge at %', security.fn_legal_hold_due_at(v_hold);
    END IF;
    IF security.fn_purge_legal_holds(now()) <> 0 THEN
        RAISE EXCEPTION 'FAIL 4: one-year dials purged a hold captured today';
    END IF;
    IF security.fn_purge_legal_holds(now() + interval '2 years') < 1 THEN
        RAISE EXCEPTION 'FAIL 4: shortened dials did not bring the purge forward';
    END IF;
    IF EXISTS (SELECT 1 FROM security.legal_hold_identities h WHERE h.id = v_hold)
       OR EXISTS (SELECT 1 FROM vault.secrets s WHERE s.id = v_secret) THEN
        RAISE EXCEPTION 'FAIL 4: the purge left the hold or its Vault secret';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM security.audit_logs a WHERE a.action = 'security.legal_hold_purged' AND a.entity_id = v_hold) THEN
        RAISE EXCEPTION 'FAIL 4: the purge wrote no audit row';
    END IF;
    RAISE NOTICE 'PASS 4: the purge waits for every class (due %), an unusable dial never purges, shortened dials bring it forward, and the secret goes with the row', v_due;
END $$;
ROLLBACK TO SAVEPOINT s4;
-- #endregion

-- #region 5. One tombstone per completed erasure, and the bucket copy's doors
SAVEPOINT s5;
DO $$
DECLARE
    v_person uuid;
    v_before integer := (SELECT count(*) FROM security.erasure_log);
    v_rows jsonb;
BEGIN
    -- Someone the sweep will erase, not only someone who may ask: a wallet holding less than the minimum
    -- withdrawal does not stop the request, but it does defer the erasure (Decision #764).
    SELECT u.user_id INTO v_person FROM org.users_public u
     WHERE pg_catalog.cardinality(org.fn_account_blockers(u.user_id, 'account', true)) = 0
       AND u.user_id <> pg_temp.lh_none() AND u.user_id <> pg_temp.lh_payee()
       AND NOT EXISTS (SELECT 1 FROM org.deletion_requests d WHERE d.user_id = u.user_id AND d.status = 'scheduled')
     ORDER BY u.username LIMIT 1;
    IF v_person IS NULL THEN
        RAISE EXCEPTION 'FAIL 5: no seeded person can be erased';
    END IF;
    INSERT INTO org.deletion_requests (user_id, scope, requested_at, scheduled_for)
    VALUES (v_person, 'account', now() - interval '40 days', now() - interval '1 day');
    PERFORM org.fn_purge_due_deletions(100);
    IF (SELECT count(*) FROM security.erasure_log) <> v_before + 1
       OR NOT EXISTS (SELECT 1 FROM security.erasure_log l WHERE l.subject_id = v_person AND l.scope = 'account' AND l.erased_at = now()) THEN
        RAISE EXCEPTION 'FAIL 5: the completed erasure wrote % tombstones, not one', (SELECT count(*) FROM security.erasure_log) - v_before;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'security' AND c.table_name = 'erasure_log'
                AND c.column_name NOT IN ('subject_id', 'scope', 'erased_at')) THEN
        RAISE EXCEPTION 'FAIL 5: the tombstone holds more than subject_id, scope and erased_at';
    END IF;

    SELECT jsonb_agg(to_jsonb(t)) INTO v_rows FROM security.claim_unexported_tombstones(1000) t WHERE t.subject_id = v_person;
    IF jsonb_array_length(COALESCE(v_rows, '[]')) <> 1 THEN
        RAISE EXCEPTION 'FAIL 5: the bucket claim offered % tombstones for the person', jsonb_array_length(COALESCE(v_rows, '[]'));
    END IF;
    IF security.confirm_tombstones_exported(v_rows) <> 1 OR security.confirm_tombstones_exported(v_rows) <> 0 THEN
        RAISE EXCEPTION 'FAIL 5: a confirmation did not record once';
    END IF;
    IF EXISTS (SELECT 1 FROM security.claim_unexported_tombstones(1000) t WHERE t.subject_id = v_person) THEN
        RAISE EXCEPTION 'FAIL 5: a confirmed tombstone is still claimed';
    END IF;
    RAISE NOTICE 'PASS 5: one tombstone (three columns) per completed erasure; claimed until the bucket confirms it, once';
END $$;
ROLLBACK TO SAVEPOINT s5;
-- #endregion

-- #region 6. The replay
SAVEPOINT s6;
DO $$
DECLARE
    v_person uuid;
    v_req uuid;
BEGIN
    -- A "restored" profile: a person the log says was erased, whose rows the restore brought back.
    SELECT u.user_id INTO v_person FROM org.users_public u
     WHERE u.user_id NOT IN (pg_temp.lh_none(), pg_temp.lh_payee()) AND u.username NOT LIKE 'deleted-%'
       AND NOT EXISTS (SELECT 1 FROM org.deletion_requests d WHERE d.user_id = u.user_id AND d.status = 'scheduled')
     ORDER BY u.username DESC LIMIT 1;
    INSERT INTO org.deletion_requests (user_id, scope, requested_at, scheduled_for)
    VALUES (v_person, 'account', now() - interval '40 days', now() - interval '1 day') RETURNING id INTO v_req;
    INSERT INTO security.erasure_log (subject_id, scope, erased_at) VALUES (v_person, 'account', now());

    IF security.replay_erasures(now() + interval '1 second') <> 0 THEN
        RAISE EXCEPTION 'FAIL 6: a replay from after the tombstone replayed it';
    END IF;
    IF security.replay_erasures(now() - interval '1 hour') < 1 THEN
        RAISE EXCEPTION 'FAIL 6: the replay found no tombstone';
    END IF;
    IF (SELECT u.username FROM org.users_public u WHERE u.user_id = v_person) NOT LIKE 'deleted-%'
       OR (SELECT d.status FROM org.deletion_requests d WHERE d.id = v_req) <> 'completed' THEN
        RAISE EXCEPTION 'FAIL 6: the replay did not re-erase the profile or complete its request';
    END IF;
    PERFORM security.replay_erasures(now() - interval '1 hour');
    IF (SELECT u.username FROM org.users_public u WHERE u.user_id = v_person) NOT LIKE 'deleted-%' THEN
        RAISE EXCEPTION 'FAIL 6: a second replay changed the tombstone';
    END IF;
    BEGIN
        PERFORM security.replay_erasures(NULL);
        RAISE EXCEPTION 'FAIL 6: a replay with no restore point ran';
    EXCEPTION WHEN invalid_parameter_value THEN
        NULL;
    END;
    RAISE NOTICE 'PASS 6: the replay re-erases a restored profile from its tombstone, completes its request, and repeats safely';
END $$;
ROLLBACK TO SAVEPOINT s6;
-- #endregion

-- #region 7. Grants and the job
DO $$
DECLARE
    f regprocedure;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'security.fn_purge_legal_holds(timestamptz)'::regprocedure, 'security.replay_erasures(timestamptz)'::regprocedure,
        'security.claim_unexported_tombstones(integer)'::regprocedure, 'security.confirm_tombstones_exported(jsonb)'::regprocedure] LOOP
        IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
           OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'FAIL 7: % is not service_role only', f;
        END IF;
    END LOOP;
    FOREACH f IN ARRAY ARRAY[
        'security.fn_capture_legal_hold(uuid)'::regprocedure, 'security.fn_has_retained_records(uuid)'::regprocedure,
        'security.fn_legal_hold_due_at(uuid)'::regprocedure] LOOP
        IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'FAIL 7: a client role can execute the internal %', f;
        END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM ops.scheduled_jobs s WHERE s.name = 'security-legal-hold-purge' AND s.enabled
                    AND s.schedule = '3 5 * * *' AND s.command = 'SELECT security.fn_purge_legal_holds();')
       OR NOT EXISTS (SELECT 1 FROM cron.job c WHERE c.jobname = 'security-legal-hold-purge' AND c.active AND c.schedule = '3 5 * * *') THEN
        RAISE EXCEPTION 'FAIL 7: security-legal-hold-purge is not registered daily at 05:03';
    END IF;
    RAISE NOTICE 'PASS 7: the four doors are service_role''s, the helpers nobody''s, and the purge runs daily at 05:03';
END $$;
-- #endregion

ROLLBACK;
