-- =============================================================================================
-- Probe: the two-step hold (PRD-C40, Decision #736) — a token GoTrue mints before its session has
-- given the two-step code carries a role that reads nothing.
--
-- A person with a VERIFIED authenticator who signs in with the password (or Google) gets an `aal1`
-- token. The access-token hook (public.custom_access_token_hook → security.fn_two_step_hold) puts
-- `two_step_pending` in its `role` claim in place of `authenticated`, so PostgREST and Storage, which
-- switch to the token's role, are refused everything until the code upgrades the session to `aal2`.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/two_step_token_role.sql
--
--   1  the role: it exists, cannot log in, PostgREST's `authenticator` (and so Storage) may become
--      it, and it holds no privilege of its own on any schema, table, sequence or function
--   2  the hook: an `aal1` token of a person with a verified factor carries `two_step_pending`; the
--      same person at `aal2`, a person with only an unverified factor, and a person with none keep
--      `authenticated`; an `anon` token is left alone; the chrome claims are still stamped
--   3  the error path: the hook's EXCEPTION branch returns the event through the hold too, and the
--      hold itself never raises on a malformed `user_id`
--   4  what the role reads: as PostgREST would run it (authenticator → two_step_pending), two
--      tables, a door and a storage object are all 42501; the same person as `authenticated` at
--      `aal2` reads their own profile row
--   5  what Realtime sends the role: its per-change filter (realtime.apply_rls) gives a held
--      subscriber an update as `Error 401: Unauthorized` with no row and a delete with no column
-- A clean run prints only PASS notices; any failure raises `FAIL …` and aborts.
-- =============================================================================================

BEGIN;

DO $$
DECLARE
    v_with uuid := gen_random_uuid();
    v_unverified uuid := gen_random_uuid();
    v_without uuid := gen_random_uuid();
    v_tag text := substr(md5(random()::text), 1, 8);
    v_role oid;
    v_out jsonb;
    v_n integer;
    v_sub uuid := gen_random_uuid();
    v_stage uuid;
    v_wal jsonb;
    v_action text;
    v_rls record;
BEGIN
    -- #region Fixture: three onboarded adults; one verified authenticator, one unverified, none
    INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, email_confirmed_at)
    SELECT u, 'two-step-probe-' || u || '@projective.invalid', 'authenticated', 'authenticated', '{}'::jsonb, now()
      FROM unnest(ARRAY[v_with, v_unverified, v_without]) AS u;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_with, 'role', 'authenticated')::text, true);
    PERFORM public.complete_onboarding(jsonb_build_object(
        'legal_acceptance', jsonb_build_object(
            'terms', org.fn_current_legal_version('terms'),
            'acceptable-use', org.fn_current_legal_version('acceptable-use'),
            'privacy', org.fn_current_legal_version('privacy')),
        'username', 'twostep_probe_' || v_tag, 'dob', (CURRENT_DATE - interval '30 years')::date, 'timezone', 'UTC'));
    PERFORM set_config('request.jwt.claims', NULL, true);
    INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
    VALUES (gen_random_uuid(), v_with, 'probe', 'totp', 'verified', now(), now(), 'PROBESECRET'),
           (gen_random_uuid(), v_unverified, 'probe', 'totp', 'unverified', now(), now(), 'PROBESECRET');
    -- #endregion

    -- #region 1. The role
    SELECT r.oid INTO v_role FROM pg_catalog.pg_roles r WHERE r.rolname = 'two_step_pending' AND NOT r.rolcanlogin;
    IF v_role IS NULL THEN
        RAISE EXCEPTION 'FAIL no two_step_pending role that cannot log in';
    END IF;
    IF NOT pg_catalog.pg_has_role('authenticator', 'two_step_pending', 'MEMBER')
       OR NOT pg_catalog.pg_has_role('supabase_storage_admin', 'two_step_pending', 'MEMBER') THEN
        RAISE EXCEPTION 'FAIL PostgREST or Storage cannot become two_step_pending';
    END IF;
    SELECT count(*) INTO v_n FROM (
        SELECT 1 FROM pg_catalog.pg_class c, LATERAL pg_catalog.aclexplode(c.relacl) a WHERE a.grantee = v_role
        UNION ALL
        SELECT 1 FROM pg_catalog.pg_proc p, LATERAL pg_catalog.aclexplode(p.proacl) a WHERE a.grantee = v_role
        UNION ALL
        SELECT 1 FROM pg_catalog.pg_namespace n, LATERAL pg_catalog.aclexplode(n.nspacl) a WHERE a.grantee = v_role
    ) g;
    IF v_n > 0 THEN
        RAISE EXCEPTION 'FAIL two_step_pending holds % privilege(s) of its own', v_n;
    END IF;
    RAISE NOTICE 'PASS two_step_pending cannot log in, PostgREST and Storage may become it, and it holds no privilege';
    -- #endregion

    -- #region 2. The hook
    v_out := public.custom_access_token_hook(jsonb_build_object('user_id', v_with,
        'claims', jsonb_build_object('sub', v_with, 'role', 'authenticated', 'aal', 'aal1')));
    IF v_out #>> '{claims,role}' IS DISTINCT FROM 'two_step_pending' THEN
        RAISE EXCEPTION 'FAIL an aal1 token of a person with a verified factor carries role %', v_out #>> '{claims,role}';
    END IF;
    IF (v_out #> '{claims,app_metadata,active_context,twoStep}') IS DISTINCT FROM 'true'::jsonb
       OR v_out #>> '{claims,aal}' IS DISTINCT FROM 'aal1' THEN
        RAISE EXCEPTION 'FAIL the held token lost its chrome claims or its aal: %', v_out -> 'claims';
    END IF;
    RAISE NOTICE 'PASS an aal1 token of a person with a verified factor carries two_step_pending, its claims intact';

    v_out := public.custom_access_token_hook(jsonb_build_object('user_id', v_with,
        'claims', jsonb_build_object('sub', v_with, 'role', 'authenticated', 'aal', 'aal2')));
    IF v_out #>> '{claims,role}' IS DISTINCT FROM 'authenticated' THEN
        RAISE EXCEPTION 'FAIL an aal2 token carries role %', v_out #>> '{claims,role}';
    END IF;
    v_out := public.custom_access_token_hook(jsonb_build_object('user_id', v_unverified,
        'claims', jsonb_build_object('sub', v_unverified, 'role', 'authenticated', 'aal', 'aal1')));
    IF v_out #>> '{claims,role}' IS DISTINCT FROM 'authenticated' THEN
        RAISE EXCEPTION 'FAIL an unverified factor held the token: role %', v_out #>> '{claims,role}';
    END IF;
    v_out := public.custom_access_token_hook(jsonb_build_object('user_id', v_without,
        'claims', jsonb_build_object('sub', v_without, 'role', 'authenticated', 'aal', 'aal1')));
    IF v_out #>> '{claims,role}' IS DISTINCT FROM 'authenticated' THEN
        RAISE EXCEPTION 'FAIL a person with no factor got role %', v_out #>> '{claims,role}';
    END IF;
    v_out := security.fn_two_step_hold(jsonb_build_object('user_id', v_with,
        'claims', jsonb_build_object('sub', v_with, 'role', 'anon', 'aal', 'aal1')));
    IF v_out #>> '{claims,role}' IS DISTINCT FROM 'anon' THEN
        RAISE EXCEPTION 'FAIL the hold rewrote a non-authenticated role to %', v_out #>> '{claims,role}';
    END IF;
    RAISE NOTICE 'PASS aal2, an unverified factor, no factor and an anon token keep their role';
    -- #endregion

    -- #region 3. The error path
    IF pg_catalog.pg_get_functiondef('public.custom_access_token_hook(jsonb)'::regprocedure)
       !~ 'EXCEPTION\s+WHEN OTHERS THEN(.|\n)*RETURN security\.fn_two_step_hold\(event\);' THEN
        RAISE EXCEPTION 'FAIL the hook''s error path does not return the event through the hold';
    END IF;
    v_out := security.fn_two_step_hold(jsonb_build_object('user_id', 'not-a-uuid',
        'claims', jsonb_build_object('sub', 'not-a-uuid', 'role', 'authenticated', 'aal', 'aal1')));
    IF v_out #>> '{claims,role}' IS DISTINCT FROM 'authenticated' THEN
        RAISE EXCEPTION 'FAIL a malformed user_id was held: role %', v_out #>> '{claims,role}';
    END IF;
    RAISE NOTICE 'PASS the hook''s error path holds too, and the hold never raises on a malformed user_id';
    -- #endregion

    -- #region 4. What the role reads
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_with, 'role', 'two_step_pending', 'aal', 'aal1')::text, true);
    PERFORM set_config('role', 'two_step_pending', true);
    BEGIN
        PERFORM 1 FROM org.users_public u WHERE u.user_id = v_with;
        RAISE EXCEPTION 'FAIL the held token read org.users_public';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM 1 FROM comms.messages LIMIT 1;
        RAISE EXCEPTION 'FAIL the held token read comms.messages';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM org.get_handle_policy();
        RAISE EXCEPTION 'FAIL the held token ran a door';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM 1 FROM storage.objects LIMIT 1;
        RAISE EXCEPTION 'FAIL the held token read storage.objects';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('role', 'postgres', true);
    RAISE NOTICE 'PASS as two_step_pending a table, a door and a storage object are all refused (42501)';

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_with, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT count(*) INTO v_n FROM org.users_public u WHERE u.user_id = v_with;
    PERFORM set_config('role', 'postgres', true);
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'FAIL after the code the person cannot read their own profile row';
    END IF;
    RAISE NOTICE 'PASS after the code (aal2, authenticated) the person reads their own profile row';
    -- #endregion

    -- #region 5. What Realtime sends the role
    -- Realtime accepts the held token's subscription; its per-change filter (realtime.apply_rls) is
    -- what must send it no row. A held subscriber to a published table gets an update as
    -- `Error 401: Unauthorized` with no record, and a delete with no column.
    IF pg_catalog.to_regprocedure('realtime.apply_rls(jsonb,integer)') IS NULL THEN
        RAISE NOTICE 'SKIP 5: no realtime.apply_rls in this database';
    ELSE
        SELECT s.id INTO v_stage FROM projects.project_stages s LIMIT 1;
        IF v_stage IS NULL THEN
            RAISE NOTICE 'SKIP 5: no project stage to change';
        ELSE
            INSERT INTO realtime.subscription (subscription_id, entity, claims) VALUES
                (v_sub, 'projects.project_stages'::regclass,
                 jsonb_build_object('sub', v_with, 'role', 'two_step_pending', 'aal', 'aal1', 'exp', 4102444800));
            FOREACH v_action IN ARRAY ARRAY['U', 'D'] LOOP
                SELECT jsonb_build_object(
                    'action', v_action, 'schema', 'projects', 'table', 'project_stages', 'timestamp', now()::text,
                    'pk', jsonb_build_array(jsonb_build_object('name', 'id', 'type', 'uuid')),
                    'columns', CASE WHEN v_action = 'D' THEN '[]'::jsonb ELSE c.cols END,
                    'identity', c.cols)
                  INTO v_wal
                  FROM (
                    SELECT jsonb_agg(jsonb_build_object(
                               'name', a.attname, 'type', pg_catalog.format_type(a.atttypid, NULL),
                               'typeoid', a.atttypid, 'value', to_jsonb(s) -> a.attname) ORDER BY a.attnum) AS cols
                      FROM projects.project_stages s
                      JOIN pg_catalog.pg_attribute a
                        ON a.attrelid = 'projects.project_stages'::regclass AND a.attnum > 0 AND NOT a.attisdropped
                      JOIN pg_catalog.pg_type t ON t.oid = a.atttypid AND t.typcategory <> 'A'
                     WHERE s.id = v_stage) c;
                v_n := 0;
                FOR v_rls IN SELECT * FROM realtime.apply_rls(v_wal) LOOP
                    CONTINUE WHEN NOT (v_sub = ANY (v_rls.subscription_ids));
                    v_n := v_n + 1;
                    IF v_action = 'U' AND (v_rls.errors IS DISTINCT FROM ARRAY['Error 401: Unauthorized']
                                           OR v_rls.wal ? 'record' OR v_rls.wal ? 'old_record') THEN
                        RAISE EXCEPTION 'FAIL Realtime sent a held subscriber an update: errors % keys %',
                            v_rls.errors, (SELECT array_agg(k) FROM jsonb_object_keys(v_rls.wal) k);
                    END IF;
                    IF v_action = 'D' AND (COALESCE(jsonb_typeof(v_rls.wal -> 'old_record'), 'null') <> 'null'
                                           OR COALESCE(jsonb_typeof(v_rls.wal -> 'columns'), 'null') <> 'null') THEN
                        RAISE EXCEPTION 'FAIL Realtime sent a held subscriber a deleted row''s columns: %',
                            v_rls.wal -> 'old_record';
                    END IF;
                END LOOP;
                IF v_n <> 1 THEN
                    RAISE EXCEPTION 'FAIL Realtime addressed the held subscriber % time(s) for %', v_n, v_action;
                END IF;
            END LOOP;
            RAISE NOTICE 'PASS Realtime sends a held subscriber an update as 401 with no row, a delete with no column';
        END IF;
    END IF;
    -- #endregion
END
$$;

ROLLBACK;
