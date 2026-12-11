-- =============================================================================================
-- Probe: the token vault's key rotation (OPERATIONS CFG2, PRD-H2; Decision #343, ruling C4 (c)).
--
--   1. The claim takes rows under any key but the active one, skips a row a refresh has leased and a
--      row already on the active key, and leases what it answers; a second claim gets none of them;
--      a malformed active key id is refused.
--   2. The race: a refresh claim skips a row the re-seal leased, an on-demand token claim answers
--      `busy` on it, and the re-seal claim skips a row a refresh leased.
--   3. The commit: lands the new envelope with the row's own expiries, stamps rotated_at, clears the
--      lease and writes one `rewrapped` line; a commit whose lease went to a refresh after it ran out
--      answers false, writes nothing and leaves the refresh's lease and its commit alone; a row that
--      changed under the claim (a reconnect, a revoke) answers false and writes nothing; a NULL secret
--      only releases this claim's lease, never another's.
--   4. The census counts both sealed tables per key.
--   5. Grants and the job: the three doors are the service role's alone; integrations-rewrap-secrets
--      is registered hourly.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/vault_rewrap.sql
--
-- A clean run prints only PASS notices; any failure raises `FAIL …` and aborts (non-zero exit under
-- ON_ERROR_STOP). The envelope bytes mean nothing to SQL, only their columns do; the app's crypto is
-- proven by token-vault.test.ts and the rotation drill. now() is fixed inside the transaction, so time
-- passing is played by moving a lease back.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;

-- #region 0. Helpers
CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %', p_label;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

-- The old key A and the active key B, as token-vault.ts names them.
CREATE FUNCTION pg_temp.key_a() RETURNS text LANGUAGE sql AS $$ SELECT 'env:aaaaaaaa' $$;
CREATE FUNCTION pg_temp.key_b() RETURNS text LANGUAGE sql AS $$ SELECT 'env:bbbbbbbb' $$;

-- An envelope as token-vault.ts hands it over, under p_key with the data key p_dek.
CREATE FUNCTION pg_temp.secret(p_key text, p_dek text, p_refresh text DEFAULT '\xbb') RETURNS jsonb
LANGUAGE sql AS $$
    SELECT jsonb_build_object(
        'key_id', p_key, 'wrapped_dek', p_dek, 'wrapped_dek_nonce', '\xd1',
        'access_token_cipher', '\xaa', 'nonce', '\xa1',
        'refresh_token_cipher', p_refresh, 'refresh_token_nonce', CASE WHEN p_refresh IS NULL THEN NULL ELSE '\xb1' END
    );
$$;

CREATE FUNCTION pg_temp.user_at(p_offset integer) RETURNS uuid LANGUAGE sql AS $$
    SELECT p.user_id FROM org.users_public p ORDER BY p.user_id OFFSET p_offset LIMIT 1;
$$;

-- A connection under key A through the real door. Its access token ends in 5 minutes, so a refresh
-- finds it due; its refresh token expires in 60 days.
CREATE FUNCTION pg_temp.connect(p_account text, p_key text DEFAULT 'env:aaaaaaaa') RETURNS uuid
LANGUAGE sql AS $$
    SELECT integrations.fn_store_connection(
        gen_random_uuid(), pg_temp.user_at(2), 'google', p_account, NULL,
        ARRAY['calendar']::integrations.provider_kind[], ARRAY['s'],
        now() + interval '5 minutes', now() + interval '60 days', pg_temp.secret(p_key, '\xd0')
    );
$$;

-- The ids a claim answered.
CREATE FUNCTION pg_temp.ids(p_claim jsonb) RETURNS text[] LANGUAGE sql AS $$
    SELECT COALESCE(array_agg(e -> 'secret' ->> 'connection_id'), '{}') FROM jsonb_array_elements(p_claim) e;
$$;

CREATE FUNCTION pg_temp.lease(p_id uuid) RETURNS timestamptz LANGUAGE sql AS $$
    SELECT refresh_claimed_at FROM integrations.user_connections WHERE id = p_id;
$$;

CREATE FUNCTION pg_temp.refused(p_sql text, p_state text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
        RETURN v_state = p_state;
    END;
    RETURN false;
END $$;

CREATE TEMP TABLE probe_ids (name text PRIMARY KEY, id uuid NOT NULL) ON COMMIT DROP;
CREATE FUNCTION pg_temp.id(p_name text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE name = p_name;
$$;
-- #endregion

-- #region 1. The claim
DO $$
DECLARE
    v_user uuid := pg_temp.user_at(2);
    v_claim jsonb;
    v_ids text[];
    v_s3 uuid;
BEGIN
    INSERT INTO probe_ids VALUES
        ('due', pg_temp.connect('probe-rewrap-due')),
        ('refreshing', pg_temp.connect('probe-rewrap-refreshing')),
        ('stale-lease', pg_temp.connect('probe-rewrap-stale-lease')),
        ('expired', pg_temp.connect('probe-rewrap-expired')),
        ('on-b', pg_temp.connect('probe-rewrap-on-b', pg_temp.key_b())),
        ('raced', pg_temp.connect('probe-rewrap-raced')),
        ('in-flight', pg_temp.connect('probe-rewrap-in-flight')),
        ('reconnected', pg_temp.connect('probe-rewrap-reconnected')),
        ('revoked', pg_temp.connect('probe-rewrap-revoked')),
        ('unopenable', pg_temp.connect('probe-rewrap-unopenable'));
    -- An S3 key pair: an access key and an API secret, no refresh token, never refreshed.
    INSERT INTO integrations.user_connections (user_id, provider_slug, status, external_account_id)
    VALUES (v_user, 's3', 'active', 'probe-rewrap-s3') RETURNING id INTO v_s3;
    INSERT INTO integrations.connection_secrets (
        connection_id, key_id, wrapped_dek, wrapped_dek_nonce, access_token_cipher, nonce,
        api_secret_cipher, api_secret_nonce
    ) VALUES (v_s3, pg_temp.key_a(), '\xd0', '\xd1', '\xaa', '\xa1', '\xcc', '\xc1');
    INSERT INTO probe_ids VALUES ('s3', v_s3);

    -- A refresh holds one; another's lease ran out six minutes ago; one connection has expired.
    UPDATE integrations.user_connections SET refresh_claimed_at = now() WHERE id = pg_temp.id('refreshing');
    UPDATE integrations.user_connections SET refresh_claimed_at = now() - interval '6 minutes'
     WHERE id = pg_temp.id('stale-lease');
    UPDATE integrations.user_connections SET status = 'expired' WHERE id = pg_temp.id('expired');
    -- Kept out of this section's claim, for the race below.
    UPDATE integrations.user_connections SET refresh_claimed_at = now()
     WHERE id IN (pg_temp.id('raced'), pg_temp.id('in-flight'), pg_temp.id('reconnected'),
                  pg_temp.id('revoked'), pg_temp.id('unopenable'));

    v_claim := integrations.fn_claim_secrets_for_rewrap(pg_temp.key_b(), 500);
    v_ids := pg_temp.ids(v_claim);
    PERFORM pg_temp.check(pg_temp.id('due')::text = ANY (v_ids), '1 a row under the old key is claimed');
    PERFORM pg_temp.check(pg_temp.id('s3')::text = ANY (v_ids), '1 an S3 key pair, which no refresh ever re-seals, is claimed');
    PERFORM pg_temp.check(pg_temp.id('expired')::text = ANY (v_ids), '1 an expired connection''s row is claimed too');
    PERFORM pg_temp.check(pg_temp.id('stale-lease')::text = ANY (v_ids), '1 a lease that ran out does not keep it off');
    PERFORM pg_temp.check(NOT pg_temp.id('refreshing')::text = ANY (v_ids), '1 a row a refresh holds is skipped');
    PERFORM pg_temp.check(NOT pg_temp.id('on-b')::text = ANY (v_ids), '1 a row already on the active key is skipped');
    PERFORM pg_temp.check(
        (SELECT bool_and(pg_temp.lease((e -> 'secret' ->> 'connection_id')::uuid) = now()
                         AND (e ->> 'claimed_at')::timestamptz = now())
           FROM jsonb_array_elements(v_claim) e),
        '1 every claimed row is leased, and the claim answers that lease');
    PERFORM pg_temp.check(
        (SELECT e -> 'secret' ->> 'wrapped_dek' FROM jsonb_array_elements(v_claim) e
          WHERE e -> 'secret' ->> 'connection_id' = pg_temp.id('due')::text) = '\xd0'
        AND (SELECT e -> 'secret' ->> 'key_id' FROM jsonb_array_elements(v_claim) e
          WHERE e -> 'secret' ->> 'connection_id' = pg_temp.id('due')::text) = pg_temp.key_a(),
        '1 the claim answers the envelope, bytea as \x hex');
    PERFORM pg_temp.check(
        NOT (pg_temp.ids(integrations.fn_claim_secrets_for_rewrap(pg_temp.key_b(), 500)) && v_ids),
        '1 a second claim gets none of them');
    PERFORM pg_temp.check(
        pg_temp.refused($q$SELECT integrations.fn_claim_secrets_for_rewrap('k', 10)$q$, '22023')
        AND pg_temp.refused($q$SELECT integrations.fn_claim_secrets_for_rewrap(NULL, 10)$q$, '22023'),
        '1 a malformed active key id is refused');
END $$;
-- #endregion

-- #region 2. The race: one lease between a refresh and a re-seal
DO $$
DECLARE
    v_refresh jsonb;
    v_fresh uuid := pg_temp.connect('probe-rewrap-fresh');
BEGIN
    -- 'due' is leased by the re-seal above, and its access token ends in 5 minutes.
    v_refresh := integrations.fn_claim_connections_for_refresh(500);
    PERFORM pg_temp.check(
        NOT pg_temp.id('due')::text = ANY (pg_temp.ids(v_refresh)),
        '2 the refresh claim skips a row the re-seal leased');
    UPDATE integrations.connection_secrets SET access_token_expires_at = now() + interval '1 minute'
     WHERE connection_id = pg_temp.id('due');
    PERFORM pg_temp.check(
        (integrations.fn_claim_connection_token(pg_temp.id('due')) ->> 'busy')::boolean,
        '2 an on-demand token that needs a refresh answers busy while the re-seal holds the row');
    UPDATE integrations.connection_secrets SET access_token_expires_at = now() + interval '5 minutes'
     WHERE connection_id = pg_temp.id('due');

    PERFORM pg_temp.check(
        v_fresh::text = ANY (pg_temp.ids(v_refresh)),
        '2 the refresh claim leased a fresh row under the old key');
    PERFORM pg_temp.check(
        NOT v_fresh::text = ANY (pg_temp.ids(integrations.fn_claim_secrets_for_rewrap(pg_temp.key_b(), 500))),
        '2 and the re-seal claim skips it');
END $$;
-- #endregion

-- #region 3. The commit
DO $$
DECLARE
    v_id uuid := pg_temp.id('due');
    v_before integrations.connection_secrets;
    v_after integrations.connection_secrets;
    v_old timestamptz := now() - interval '6 minutes';
    v_refresh jsonb;
    v_waiting uuid;
BEGIN
    -- Lands: the new envelope, the row's own expiries, rotated_at, the lease cleared, one line.
    SELECT * INTO v_before FROM integrations.connection_secrets WHERE connection_id = v_id;
    PERFORM pg_temp.check(
        integrations.fn_commit_rewrap(v_id, now(), pg_temp.key_a(), '\xd0', pg_temp.secret(pg_temp.key_b(), '\xe0', '\xbe')),
        '3 a commit over the envelope it read, under its own lease, lands');
    SELECT * INTO v_after FROM integrations.connection_secrets WHERE connection_id = v_id;
    PERFORM pg_temp.check(
        v_after.key_id = pg_temp.key_b() AND v_after.wrapped_dek = '\xe0' AND v_after.refresh_token_cipher = '\xbe',
        '3 the row now holds the envelope under the active key');
    PERFORM pg_temp.check(
        v_after.access_token_expires_at = v_before.access_token_expires_at
        AND v_after.refresh_token_expires_at = v_before.refresh_token_expires_at,
        '3 the row''s expiries pass through unchanged');
    PERFORM pg_temp.check(v_after.rotated_at = now() AND v_before.rotated_at IS NULL, '3 rotated_at is stamped');
    PERFORM pg_temp.check(pg_temp.lease(v_id) IS NULL, '3 the lease is cleared');
    PERFORM pg_temp.check(
        (SELECT count(*) FROM integrations.connection_audit WHERE connection_id = v_id AND action = 'rewrapped') = 1,
        '3 one rewrapped line');
    PERFORM pg_temp.check(
        NOT integrations.fn_commit_rewrap(v_id, now(), pg_temp.key_a(), '\xd0', pg_temp.secret(pg_temp.key_b(), '\xe1')),
        '3 the same commit twice answers false');

    -- THE RACE. The re-seal claimed 'raced' six minutes ago and stalled; its lease ran out, a refresh
    -- claimed the row, spent the token and committed a rotated one. The stale re-seal must not land.
    UPDATE integrations.user_connections SET refresh_claimed_at = v_old WHERE id = pg_temp.id('raced');
    v_refresh := integrations.fn_claim_connections_for_refresh(500);
    PERFORM pg_temp.check(pg_temp.id('raced')::text = ANY (pg_temp.ids(v_refresh)), '3 the refresh claims a row whose re-seal lease ran out');
    PERFORM pg_temp.check(
        integrations.fn_commit_refresh(pg_temp.id('raced'), '\xbb', pg_temp.secret(pg_temp.key_b(), '\xf0', '\xf1'),
                                       now() + interval '1 hour', NULL),
        '3 the refresh commits its rotated token');
    PERFORM pg_temp.check(
        NOT integrations.fn_commit_rewrap(pg_temp.id('raced'), v_old, pg_temp.key_a(), '\xd0', pg_temp.secret(pg_temp.key_b(), '\xe2', '\xbb')),
        '3 a re-seal commit after a concurrent refresh answers false');
    PERFORM pg_temp.check(
        (SELECT refresh_token_cipher = '\xf1' AND wrapped_dek = '\xf0' FROM integrations.connection_secrets
          WHERE connection_id = pg_temp.id('raced')),
        '3 and writes nothing: the refresh''s rotated token stands');
    PERFORM pg_temp.check(
        NOT EXISTS (SELECT 1 FROM integrations.connection_audit WHERE connection_id = pg_temp.id('raced') AND action = 'rewrapped'),
        '3 and leaves no rewrapped line');

    -- The refresh is still in flight when the stalled re-seal commits: its lease is left alone, and
    -- its own commit still lands.
    UPDATE integrations.user_connections SET refresh_claimed_at = v_old WHERE id = pg_temp.id('in-flight');
    v_refresh := integrations.fn_claim_connections_for_refresh(500);
    PERFORM pg_temp.check(pg_temp.id('in-flight')::text = ANY (pg_temp.ids(v_refresh)), '3 a refresh takes another row whose re-seal lease ran out');
    PERFORM pg_temp.check(
        NOT integrations.fn_commit_rewrap(pg_temp.id('in-flight'), v_old, pg_temp.key_a(), '\xd0', pg_temp.secret(pg_temp.key_b(), '\xe3')),
        '3 a re-seal commit under a lease a refresh now holds answers false');
    PERFORM pg_temp.check(
        pg_temp.lease(pg_temp.id('in-flight')) = now()
        AND (SELECT key_id = pg_temp.key_a() AND wrapped_dek = '\xd0' FROM integrations.connection_secrets
              WHERE connection_id = pg_temp.id('in-flight')),
        '3 and leaves the refresh''s lease and the row alone');
    PERFORM pg_temp.check(
        integrations.fn_commit_refresh(pg_temp.id('in-flight'), '\xbb', pg_temp.secret(pg_temp.key_b(), '\xf2', '\xf3'),
                                       now() + interval '1 hour', NULL),
        '3 so the refresh''s own commit still lands');

    -- A reconnect while the re-seal holds the row: a fresh envelope, the lease reset by the consent.
    PERFORM integrations.fn_store_connection(
        pg_temp.id('reconnected'), pg_temp.user_at(2), 'google', 'probe-rewrap-reconnected', NULL,
        ARRAY['calendar']::integrations.provider_kind[], ARRAY['s'], now() + interval '1 hour', NULL,
        pg_temp.secret(pg_temp.key_b(), '\xa0', '\xa2'));
    PERFORM pg_temp.check(
        NOT integrations.fn_commit_rewrap(pg_temp.id('reconnected'), now(), pg_temp.key_a(), '\xd0', pg_temp.secret(pg_temp.key_b(), '\xe4')),
        '3 a row a reconnect rewrote answers false');
    PERFORM pg_temp.check(
        (SELECT wrapped_dek = '\xa0' FROM integrations.connection_secrets WHERE connection_id = pg_temp.id('reconnected')),
        '3 and the reconnect''s envelope stands');

    -- The compare-and-swap on the envelope itself: the lease is this claim's, the row is not.
    UPDATE integrations.connection_secrets SET wrapped_dek = '\xd9' WHERE connection_id = pg_temp.id('revoked');
    PERFORM pg_temp.check(
        NOT integrations.fn_commit_rewrap(pg_temp.id('revoked'), now(), pg_temp.key_a(), '\xd0', pg_temp.secret(pg_temp.key_b(), '\xe5')),
        '3 a row whose envelope changed answers false');
    PERFORM pg_temp.check(
        (SELECT key_id = pg_temp.key_a() AND wrapped_dek = '\xd9' FROM integrations.connection_secrets
          WHERE connection_id = pg_temp.id('revoked'))
        AND pg_temp.lease(pg_temp.id('revoked')) IS NULL,
        '3 writes nothing, and releases this claim''s lease');
    -- A revoke deletes the row under a held lease.
    UPDATE integrations.user_connections SET refresh_claimed_at = now() WHERE id = pg_temp.id('revoked');
    PERFORM integrations.fn_revoke_connection(pg_temp.id('revoked'), 'probe');
    PERFORM pg_temp.check(
        NOT integrations.fn_commit_rewrap(pg_temp.id('revoked'), now(), pg_temp.key_a(), '\xd9', pg_temp.secret(pg_temp.key_b(), '\xe6'))
        AND NOT EXISTS (SELECT 1 FROM integrations.connection_secrets WHERE connection_id = pg_temp.id('revoked')),
        '3 a revoked row answers false and is not brought back');

    -- A row the app could not open: nothing written, this claim's lease released. It had waited longest
    -- (updated_at a century back, ahead of 'waiting'); the release touches it, so the next claim takes
    -- the row behind it first and an unopenable row never blocks the queue. The touch trigger is
    -- stepped out of the way to backdate the two rows.
    v_waiting := pg_temp.connect('probe-rewrap-waiting');
    ALTER TABLE integrations.user_connections DISABLE TRIGGER trg_user_connections_touch;
    UPDATE integrations.user_connections SET updated_at = now() - interval '100 years' WHERE id = pg_temp.id('unopenable');
    UPDATE integrations.user_connections SET updated_at = now() - interval '99 years' WHERE id = v_waiting;
    ALTER TABLE integrations.user_connections ENABLE TRIGGER trg_user_connections_touch;
    PERFORM pg_temp.check(
        NOT integrations.fn_commit_rewrap(pg_temp.id('unopenable'), now(), pg_temp.key_a(), '\xd0', NULL),
        '3 a release answers false');
    PERFORM pg_temp.check(
        pg_temp.lease(pg_temp.id('unopenable')) IS NULL
        AND (SELECT key_id = pg_temp.key_a() AND rotated_at IS NULL FROM integrations.connection_secrets
              WHERE connection_id = pg_temp.id('unopenable')),
        '3 writes nothing and frees the row for a refresh');
    PERFORM pg_temp.check(
        pg_temp.ids(integrations.fn_claim_secrets_for_rewrap(pg_temp.key_b(), 1)) = ARRAY[v_waiting::text],
        '3 a released row goes behind one that waited, so it never blocks the queue');
    -- A release never frees a lease another run holds.
    UPDATE integrations.user_connections SET refresh_claimed_at = now() WHERE id = pg_temp.id('unopenable');
    PERFORM pg_temp.check(
        NOT integrations.fn_commit_rewrap(pg_temp.id('unopenable'), v_old, pg_temp.key_a(), '\xd0', NULL)
        AND pg_temp.lease(pg_temp.id('unopenable')) = now(),
        '3 a release under someone else''s lease leaves it alone');

    -- The S3 row re-seals with no refresh token and no expiry.
    PERFORM pg_temp.check(
        integrations.fn_commit_rewrap(pg_temp.id('s3'), now(), pg_temp.key_a(), '\xd0',
            jsonb_build_object('key_id', pg_temp.key_b(), 'wrapped_dek', '\xe7', 'wrapped_dek_nonce', '\xd1',
                               'access_token_cipher', '\xab', 'nonce', '\xa2',
                               'api_secret_cipher', '\xcd', 'api_secret_nonce', '\xc2')),
        '3 an S3 key pair re-seals');
    PERFORM pg_temp.check(
        (SELECT key_id = pg_temp.key_b() AND api_secret_cipher = '\xcd' AND refresh_token_cipher IS NULL
                AND access_token_expires_at IS NULL
           FROM integrations.connection_secrets WHERE connection_id = pg_temp.id('s3')),
        '3 and keeps its API secret and no refresh token');
END $$;
-- #endregion

-- #region 4. The census
DO $$
DECLARE
    v_census jsonb;
    v_expected jsonb;
BEGIN
    INSERT INTO integrations.erased_grants (connection_id, provider_slug, access_token_cipher, nonce,
        key_id, encryption_alg, wrapped_dek, wrapped_dek_nonce)
    VALUES (gen_random_uuid(), 'google', '\xaa', '\xa1', pg_temp.key_a(), 'aes-256-gcm', '\xd0', '\xd1');

    SELECT jsonb_agg(jsonb_build_array(c.table_name, c.key_id, c.row_count) ORDER BY c.table_name, c.key_id)
      INTO v_census FROM integrations.fn_vault_key_census() c;
    SELECT jsonb_agg(jsonb_build_array(t, k, n) ORDER BY t, k) INTO v_expected FROM (
        SELECT 'connection_secrets' AS t, key_id AS k, count(*) AS n FROM integrations.connection_secrets GROUP BY key_id
        UNION ALL
        SELECT 'erased_grants', key_id, count(*) FROM integrations.erased_grants GROUP BY key_id
    ) x;
    PERFORM pg_temp.check(v_census = v_expected, '4 the census is the row count per key of both sealed tables');
    PERFORM pg_temp.check(
        EXISTS (SELECT 1 FROM integrations.fn_vault_key_census() c
                 WHERE c.table_name = 'connection_secrets' AND c.key_id = pg_temp.key_b() AND c.row_count >= 6)
        AND EXISTS (SELECT 1 FROM integrations.fn_vault_key_census() c
                 WHERE c.table_name = 'erased_grants' AND c.key_id = pg_temp.key_a() AND c.row_count >= 1),
        '4 it shows the rows this probe moved to B, and the erased grant still under A');
END $$;
-- #endregion

-- #region 5. Grants and the job
DO $$
DECLARE
    v_door text;
BEGIN
    FOREACH v_door IN ARRAY ARRAY[
        'integrations.fn_claim_secrets_for_rewrap(text,integer)',
        'integrations.fn_commit_rewrap(uuid,timestamptz,text,bytea,jsonb)',
        'integrations.fn_vault_key_census()'
    ] LOOP
        PERFORM pg_temp.check(
            has_function_privilege('service_role', v_door, 'EXECUTE')
            AND NOT has_function_privilege('authenticated', v_door, 'EXECUTE')
            AND NOT has_function_privilege('anon', v_door, 'EXECUTE'),
            format('5 %s is the service role''s alone', split_part(v_door, '(', 1)));
    END LOOP;
    PERFORM pg_temp.check(
        EXISTS (SELECT 1 FROM ops.scheduled_jobs
                 WHERE name = 'integrations-rewrap-secrets' AND kind = 'http' AND schedule = '56 * * * *'
                   AND path = '/api/integrations/cron/rewrap?limit=100'
                   AND secret_name = 'INTEGRATIONS_CRON_SECRET' AND enabled),
        '5 integrations-rewrap-secrets runs hourly at :56 on the integrations bearer');
END $$;
-- #endregion

ROLLBACK;
