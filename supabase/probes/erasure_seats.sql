-- =============================================================================================
-- Probe: scheduling an erasure leaves every seat, and the share redistributes by the split rule
-- (IDENTITY ERA3; Decision #336, ruling I1 (c); Decision #337, ruling M10 (b); Decision #610 (A)).
--
--   1. Before scheduling, the lifecycle read lists the seats each scope would leave: team seats for the
--      freelancer scope, every seat for the account.
--   2. A person in two teams and a business schedules an account deletion: every seat is `left` (its
--      grants cleared), each team's contribution agreements still total 10000 bp without them, their
--      vault permissions are '{}', each workspace's active seat count drops by one, one audit row per
--      seat says `<kind>.member_left` with reason erasure_scheduled, and the request records the seats.
--      A cancel restores the profile and the listings, not the seats.
--   3. Switching to client, and an explicit erasure of the freelancer data, leave the team seats only;
--      the business seat stays active.
--   4. A team owner is refused the switch (`owns_teams`) and the deletion (`owns_workspaces`); owning
--      only a business does not block the switch.
--   5. The two helpers are internal: no client role executes them, and an unknown seat kind is refused.
--
-- Rollback-safe: one transaction, ends in ROLLBACK. Run against a migrated, seeded local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/erasure_seats.sql
--
-- Fixture (seed + this transaction): Tomasz (`tomaszwojcik`, a member of North Loop with 3000 bp) is
-- given a seat in Studio Fern (1000 bp, taken from its owner's stake) and a member seat in Atlas Labs,
-- and his wallet is emptied so nothing blocks him. Kwame owns North Loop; Daniel owns Atlas Labs only.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL timezone = 'UTC';
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Fixtures (as postgres)
CREATE FUNCTION pg_temp.es_user(p_handle text) RETURNS uuid LANGUAGE sql AS $$
    SELECT u.user_id FROM org.users_public u WHERE u.username = p_handle;
$$;
CREATE FUNCTION pg_temp.es_team(p_slug text) RETURNS uuid LANGUAGE sql AS $$
    SELECT t.id FROM org.teams t WHERE t.slug = p_slug;
$$;
CREATE FUNCTION pg_temp.es_business(p_slug text) RETURNS uuid LANGUAGE sql AS $$
    SELECT b.id FROM org.business_profiles b WHERE b.slug = p_slug;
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

CREATE FUNCTION pg_temp.es_as(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', pg_temp.step_up_claims(p_user)::text, true);
$$;
CREATE FUNCTION pg_temp.es_active(p_kind text, p_entity uuid) RETURNS integer LANGUAGE sql AS $$
    SELECT CASE p_kind
        WHEN 'team' THEN (SELECT count(*) FROM org.team_members m WHERE m.team_id = p_entity AND m.status = 'active')
        ELSE (SELECT count(*) FROM org.business_members m WHERE m.business_id = p_entity AND m.status = 'active')
    END::integer;
$$;
CREATE FUNCTION pg_temp.es_total(p_team uuid) RETURNS integer LANGUAGE sql AS $$
    SELECT COALESCE(sum(ca.percent_bp), 0)::integer FROM finance.contribution_agreements ca WHERE ca.team_id = p_team;
$$;

DO $$
DECLARE
    v_tomasz uuid := pg_temp.es_user('tomaszwojcik');
    v_fern uuid := pg_temp.es_team('studiofern');
    v_atlas uuid := pg_temp.es_business('atlaslabs');
BEGIN
    IF v_tomasz IS NULL OR v_fern IS NULL OR v_atlas IS NULL OR pg_temp.es_team('northloop') IS NULL THEN
        RAISE EXCEPTION 'FAIL 0: the seed has no tomaszwojcik, studiofern, northloop or atlaslabs';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = pg_temp.es_team('northloop')
                    AND m.user_id = v_tomasz AND m.status = 'active' AND m.role <> 'owner') THEN
        RAISE EXCEPTION 'FAIL 0: Tomasz is not an active member of North Loop';
    END IF;

    UPDATE finance.wallets SET balance_cents = 0 WHERE owner_id = v_tomasz;

    INSERT INTO org.team_members (team_id, user_id, role_id, role, status)
    SELECT v_fern, v_tomasz, m.role_id, m.role, 'active'
      FROM org.team_members m WHERE m.team_id = v_fern AND m.role = 'member' AND m.status = 'active' LIMIT 1;
    UPDATE finance.contribution_agreements SET percent_bp = percent_bp - 1000
     WHERE team_id = v_fern AND member_user_id = (SELECT t.owner_user_id FROM org.teams t WHERE t.id = v_fern);
    INSERT INTO finance.contribution_agreements (team_id, member_user_id, percent_bp, held)
    VALUES (v_fern, v_tomasz, 1000, false);

    INSERT INTO org.business_members (business_id, user_id, role_id, role, status)
    SELECT v_atlas, v_tomasz, m.role_id, m.role, 'active'
      FROM org.business_members m WHERE m.business_id = v_atlas AND m.role = 'member' AND m.status = 'active' LIMIT 1;

    IF pg_catalog.cardinality(org.fn_account_blockers(v_tomasz, 'account')) <> 0
       OR pg_catalog.cardinality(org.fn_account_blockers(v_tomasz, 'freelancer_profile')) <> 0 THEN
        RAISE EXCEPTION 'FAIL 0: Tomasz is still blocked: %, %', org.fn_account_blockers(v_tomasz, 'account'),
            org.fn_account_blockers(v_tomasz, 'freelancer_profile');
    END IF;
    IF pg_temp.es_total(v_fern) <> 10000 OR pg_temp.es_total(pg_temp.es_team('northloop')) <> 10000 THEN
        RAISE EXCEPTION 'FAIL 0: a fixture split does not total 10000';
    END IF;
END $$;
-- #endregion

-- #region 1. The lifecycle read lists the seats
DO $$
DECLARE
    v jsonb;
BEGIN
    PERFORM pg_temp.es_as(pg_temp.es_user('tomaszwojcik'));
    v := org.get_account_lifecycle() -> 'seats';
    IF (SELECT array_agg(x ->> 'handle' ORDER BY x ->> 'handle') FROM jsonb_array_elements(v -> 'account') x)
         IS DISTINCT FROM ARRAY['atlaslabs', 'northloop', 'studiofern']
       OR (SELECT array_agg(x ->> 'handle' ORDER BY x ->> 'handle') FROM jsonb_array_elements(v -> 'freelancer_profile') x)
         IS DISTINCT FROM ARRAY['northloop', 'studiofern']
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v -> 'account') x WHERE x ->> 'name' IS NULL OR x ->> 'kind' IS NULL) THEN
        RAISE EXCEPTION 'FAIL 1: the lifecycle read lists the seats as %', v;
    END IF;
    RAISE NOTICE 'PASS 1: the read lists every seat for the account, and the team seats for the freelancer scope';
END $$;
-- #endregion

-- #region 2. An account deletion leaves every seat
SAVEPOINT s2;
DO $$
DECLARE
    v_tomasz uuid := pg_temp.es_user('tomaszwojcik');
    v_north uuid := pg_temp.es_team('northloop');
    v_fern uuid := pg_temp.es_team('studiofern');
    v_atlas uuid := pg_temp.es_business('atlaslabs');
    v_counts integer[] := ARRAY[pg_temp.es_active('team', v_north), pg_temp.es_active('team', v_fern),
                                pg_temp.es_active('business', v_atlas)];
    v_req org.deletion_requests;
BEGIN
    PERFORM pg_temp.es_as(v_tomasz);
    PERFORM org.schedule_account_deletion('CONFIRM');

    IF EXISTS (SELECT 1 FROM org.team_members m WHERE m.user_id = v_tomasz AND m.status = 'active')
       OR EXISTS (SELECT 1 FROM org.business_members m WHERE m.user_id = v_tomasz AND m.status = 'active')
       OR EXISTS (SELECT 1 FROM org.enterprise_members m WHERE m.user_id = v_tomasz AND m.status = 'active') THEN
        RAISE EXCEPTION 'FAIL 2: a seat is still active after scheduling the account deletion';
    END IF;
    IF EXISTS (SELECT 1 FROM org.team_members m WHERE m.user_id = v_tomasz
                AND (m.left_at IS NULL OR m.granted_capabilities <> '{}' OR m.revoked_capabilities <> '{}' OR m.reports_to IS NOT NULL))
       OR EXISTS (SELECT 1 FROM org.business_members m WHERE m.user_id = v_tomasz
                AND (m.left_at IS NULL OR m.granted_capabilities <> '{}' OR m.revoked_capabilities <> '{}' OR m.reports_to IS NOT NULL)) THEN
        RAISE EXCEPTION 'FAIL 2: a left seat kept its left_at, grants, revokes or reports_to';
    END IF;
    IF pg_temp.es_total(v_north) <> 10000 OR pg_temp.es_total(v_fern) <> 10000
       OR EXISTS (SELECT 1 FROM finance.contribution_agreements ca WHERE ca.member_user_id = v_tomasz AND ca.percent_bp <> 0) THEN
        RAISE EXCEPTION 'FAIL 2: the splits total % and % with Tomasz''s stake gone', pg_temp.es_total(v_north), pg_temp.es_total(v_fern);
    END IF;
    IF EXISTS (SELECT 1 FROM finance.vault_permissions vp WHERE vp.member_user_id = v_tomasz AND vp.capabilities <> '{}') THEN
        RAISE EXCEPTION 'FAIL 2: Tomasz keeps vault permissions after leaving';
    END IF;
    IF ARRAY[pg_temp.es_active('team', v_north), pg_temp.es_active('team', v_fern), pg_temp.es_active('business', v_atlas)]
       IS DISTINCT FROM ARRAY[v_counts[1] - 1, v_counts[2] - 1, v_counts[3] - 1] THEN
        RAISE EXCEPTION 'FAIL 2: the seat counts did not each drop by one (before %)', v_counts;
    END IF;
    IF (SELECT count(*) FROM security.audit_logs a WHERE a.user_id = v_tomasz AND a.action IN ('team.member_left', 'business.member_left')
          AND a.metadata ->> 'reason' = 'erasure_scheduled') <> 3 THEN
        RAISE EXCEPTION 'FAIL 2: % member_left audit rows, not 3', (SELECT count(*) FROM security.audit_logs a
            WHERE a.user_id = v_tomasz AND a.metadata ->> 'reason' = 'erasure_scheduled');
    END IF;
    SELECT * INTO v_req FROM org.deletion_requests d WHERE d.user_id = v_tomasz AND d.scope = 'account' AND d.status = 'scheduled';
    IF jsonb_array_length(v_req.metadata -> 'seats_left') <> 3 THEN
        RAISE EXCEPTION 'FAIL 2: the request recorded % seats left', v_req.metadata -> 'seats_left';
    END IF;
    IF (SELECT u.has_team OR u.has_business FROM org.users_public u WHERE u.user_id = v_tomasz) THEN
        RAISE EXCEPTION 'FAIL 2: the membership flags still say Tomasz has a team or a business';
    END IF;
    RAISE NOTICE 'PASS 2a: every seat is left, both splits total 10000, the vault and flags are cleared, the counts drop, 3 audit rows';

    PERFORM org.cancel_deletion_request('account');
    IF EXISTS (SELECT 1 FROM org.team_members m WHERE m.user_id = v_tomasz AND m.status = 'active')
       OR EXISTS (SELECT 1 FROM org.business_members m WHERE m.user_id = v_tomasz AND m.status = 'active') THEN
        RAISE EXCEPTION 'FAIL 2: a cancel gave a seat back';
    END IF;
    RAISE NOTICE 'PASS 2b: after a cancel the seats stay left';
END $$;
ROLLBACK TO SAVEPOINT s2;
-- #endregion

-- #region 3. Switching to client leaves team seats only
SAVEPOINT s3a;
DO $$
DECLARE
    v_tomasz uuid := pg_temp.es_user('tomaszwojcik');
BEGIN
    PERFORM pg_temp.es_as(v_tomasz);
    PERFORM org.schedule_freelancer_removal('CONFIRM', false);
    IF EXISTS (SELECT 1 FROM org.team_members m WHERE m.user_id = v_tomasz AND m.status = 'active') THEN
        RAISE EXCEPTION 'FAIL 3: a team seat is still active after a switch (explicit false)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.business_members m WHERE m.user_id = v_tomasz AND m.status = 'active') THEN
        RAISE EXCEPTION 'FAIL 3: a switch to client (explicit false) left the business seat';
    END IF;
    IF pg_temp.es_total(pg_temp.es_team('northloop')) <> 10000 OR pg_temp.es_total(pg_temp.es_team('studiofern')) <> 10000 THEN
        RAISE EXCEPTION 'FAIL 3: a split no longer totals 10000 after a switch (explicit false)';
    END IF;
    IF (SELECT u.has_team FROM org.users_public u WHERE u.user_id = v_tomasz)
       OR NOT (SELECT u.has_business FROM org.users_public u WHERE u.user_id = v_tomasz) THEN
        RAISE EXCEPTION 'FAIL 3: the membership flags are wrong after a switch (explicit false)';
    END IF;
    RAISE NOTICE 'PASS 3a: a switch to client leaves the team seats and keeps the business seat';
END $$;
ROLLBACK TO SAVEPOINT s3a;

SAVEPOINT s3b;
DO $$
DECLARE
    v_tomasz uuid := pg_temp.es_user('tomaszwojcik');
BEGIN
    PERFORM pg_temp.es_as(v_tomasz);
    PERFORM org.schedule_freelancer_removal('CONFIRM', true);
    IF EXISTS (SELECT 1 FROM org.team_members m WHERE m.user_id = v_tomasz AND m.status = 'active') THEN
        RAISE EXCEPTION 'FAIL 3: a team seat is still active after a switch (explicit true)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.business_members m WHERE m.user_id = v_tomasz AND m.status = 'active') THEN
        RAISE EXCEPTION 'FAIL 3: a switch to client (explicit true) left the business seat';
    END IF;
    IF pg_temp.es_total(pg_temp.es_team('northloop')) <> 10000 OR pg_temp.es_total(pg_temp.es_team('studiofern')) <> 10000 THEN
        RAISE EXCEPTION 'FAIL 3: a split no longer totals 10000 after a switch (explicit true)';
    END IF;
    IF (SELECT u.has_team FROM org.users_public u WHERE u.user_id = v_tomasz)
       OR NOT (SELECT u.has_business FROM org.users_public u WHERE u.user_id = v_tomasz) THEN
        RAISE EXCEPTION 'FAIL 3: the membership flags are wrong after a switch (explicit true)';
    END IF;
    RAISE NOTICE 'PASS 3b: an explicit erasure of the freelancer data leaves the team seats and keeps the business seat';
END $$;
ROLLBACK TO SAVEPOINT s3b;
-- #endregion

-- #region 4. Owners
SAVEPOINT s4;
DO $$
DECLARE
    v_kwame uuid := pg_temp.es_user('kwamemensah');
    v_daniel uuid := pg_temp.es_user('danielokafor');
BEGIN
    IF NOT ('owns_teams' = ANY (org.fn_account_blockers(v_kwame, 'freelancer_profile')))
       OR NOT ('owns_workspaces' = ANY (org.fn_account_blockers(v_kwame, 'account'))) THEN
        RAISE EXCEPTION 'FAIL 4: a team owner is not blocked (%, %)', org.fn_account_blockers(v_kwame, 'freelancer_profile'),
            org.fn_account_blockers(v_kwame, 'account');
    END IF;
    PERFORM pg_temp.es_as(v_kwame);
    BEGIN
        PERFORM org.schedule_freelancer_removal('CONFIRM', false);
        RAISE EXCEPTION 'FAIL 4: a team owner switched to client';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'blocked' THEN RAISE; END IF;
    END;
    IF NOT EXISTS (SELECT 1 FROM org.team_members m WHERE m.user_id = v_kwame AND m.status = 'active') THEN
        RAISE EXCEPTION 'FAIL 4: a refused switch still left a seat';
    END IF;
    IF 'owns_teams' = ANY (org.fn_account_blockers(v_daniel, 'freelancer_profile')) THEN
        RAISE EXCEPTION 'FAIL 4: owning only a business blocks a switch to client';
    END IF;
    RAISE NOTICE 'PASS 4: a team owner is refused owns_teams (and owns_workspaces for the account); a business owner is not refused owns_teams';
END $$;
ROLLBACK TO SAVEPOINT s4;
-- #endregion

-- #region 5. Internal helpers
DO $$
DECLARE
    f regprocedure;
BEGIN
    FOREACH f IN ARRAY ARRAY['org.fn_leave_all_seats(uuid, text[])'::regprocedure, 'org.fn_erasure_seats(uuid, text[])'::regprocedure] LOOP
        IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'FAIL 5: a client role can execute %', f;
        END IF;
    END LOOP;
    BEGIN
        PERFORM org.fn_leave_all_seats(pg_temp.es_user('tomaszwojcik'), ARRAY['guild']);
        RAISE EXCEPTION 'FAIL 5: an unknown seat kind was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN
        NULL;
    END;
    RAISE NOTICE 'PASS 5: both helpers are internal, and an unknown seat kind is refused';
END $$;
-- #endregion

ROLLBACK;
