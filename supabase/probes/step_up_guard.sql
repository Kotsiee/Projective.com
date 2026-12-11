-- =============================================================================================
-- Probe: the sensitive-action guard in SQL (IDENTITY MFA2, Decision #729; ruling I3, #451).
--
--   A. security.fn_session_is_live: the token's session_id names a live auth.sessions row of the
--      caller — not deleted, not past not_after, the person neither banned nor deleted; a token with
--      no session_id is not live; the service role is.
--   B. security.fn_assert_step_up: PT401 session_revoked first; then PT401 two_step_required for a
--      person with no VERIFIED factor (an unverified one does not count) unless p_factorless_ok; then
--      PT401 step_up_required unless the token is aal2 with an amr `totp` entry inside
--      step_up_window_minutes (10; the dial moves it, a malformed one reads 10). DETAIL is the bare
--      reason. The service role passes, also when it acts for a person (security.fn_assume_actor).
--   C. The doors ask it last, after their own refusals: org.transfer_workspace_ownership, a reserved
--      right ADDED through org.update_workspace_member (giving one up asks nothing),
--      org.schedule_account_deletion and org.schedule_freelancer_removal(explicit) (through
--      security.fn_assert_erasure_reauth: a person without an authenticator needs a `password` or
--      `oauth` sign-in inside the window, else P0001 reauth_required; Decision #743),
--      org.prepare_sign_in_change (factorless admitted).
--   D. Grants: authenticated may execute fn_session_is_live and nothing else of the guard; anon none.
--   E. The payout doors ask it first, right after the adult check and before the wallet or the
--      account is read (IDENTITY MFA3): finance.begin_payout and finance.record_payout_account
--      refuse a person with no authenticator (two_step_required), aal1 and a stale code
--      (step_up_required) and a token with no live session (session_revoked); a fresh code goes
--      through, and so does the service role acting for the person (the payout schedules).
--   F. org.get_account_lifecycle's erasure_check (Decision #743): `code` for a person with a verified
--      authenticator, else `password` for one with a password, else `google` for one who only signs
--      in with Google, else `password`.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/step_up_guard.sql
--
-- Fixtures (seeded data; sessions, factors and one address added inside the transaction): a business
-- with an owner O and an active admin A; a person E whom account erasure does not block; a
-- freelancer F whom the explicit erasure does not block; a person S with a password, given a confirmed
-- second address; a payout-ready freelancer P with a verified Connect account and money in their
-- wallet. Each acts through a real auth.sessions row and the claims GoTrue mints. A failing
-- check prints `FAIL …` and the run ends in an error.
-- =============================================================================================

BEGIN;

-- @prelude

-- #region Helpers
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);
CREATE TEMP SEQUENCE probe_fails;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text, p_why text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS TRUE THEN
        RAISE NOTICE 'ok   %', p_label;
    ELSE
        PERFORM nextval('probe_fails');
        RAISE NOTICE 'FAIL % — %', p_label, p_why;
    END IF;
END $$;

-- A live auth.sessions row for p_user, as GoTrue writes one at sign-in.
CREATE FUNCTION pg_temp.new_session(p_user uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO auth.sessions (id, user_id, created_at, updated_at, aal)
    VALUES (v_id, p_user, now(), now(), 'aal2');
    RETURN v_id;
END $$;

-- A VERIFIED (or not) TOTP factor for p_user; returns its id.
CREATE FUNCTION pg_temp.add_factor(p_user uuid, p_status text DEFAULT 'verified') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    v_id uuid := gen_random_uuid();
BEGIN
    EXECUTE format(
        'INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
         VALUES (%L, %L, %L, ''totp'', %L, now(), now(), ''probe'')',
        v_id, p_user, 'probe ' || v_id::text, p_status);
    RETURN v_id;
END $$;

-- The claims a token carries: p_aal, an amr of a password an hour ago and, when p_totp_age is given,
-- a totp that many seconds ago; p_session NULL leaves session_id out.
CREATE FUNCTION pg_temp.act(p_user uuid, p_session uuid, p_aal text, p_totp_age integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_now double precision := extract(epoch FROM now());
    v_amr jsonb := jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', floor(v_now - 3600)::bigint));
    v_claims jsonb;
BEGIN
    IF p_user IS NULL THEN
        PERFORM set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
        RETURN;
    END IF;
    IF p_totp_age IS NOT NULL THEN
        v_amr := jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', floor(v_now - p_totp_age)::bigint)) || v_amr;
    END IF;
    v_claims := jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal, 'amr', v_amr);
    IF p_session IS NOT NULL THEN
        v_claims := v_claims || jsonb_build_object('session_id', p_session);
    END IF;
    PERFORM set_config('request.jwt.claims', v_claims::text, true),
            set_config('request.jwt.claim.sub', p_user::text, true);
END $$;

-- The claims of a factorless session that signed in p_age seconds ago by p_method (`password`, `oauth`
-- for Google, `otp` for an emailed code): aal1, that one amr entry.
CREATE FUNCTION pg_temp.signed_in(p_user uuid, p_session uuid, p_method text, p_age integer) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims', jsonb_build_object(
                'sub', p_user, 'role', 'authenticated', 'aal', 'aal1', 'session_id', p_session,
                'amr', jsonb_build_array(jsonb_build_object(
                    'method', p_method, 'timestamp', floor(extract(epoch FROM now()) - p_age)::bigint))
            )::text, true),
            set_config('request.jwt.claim.sub', p_user::text, true);
END $$;

-- Run p_sql under the claims last set by act(), in a subtransaction always rolled back:
-- 'ok', or '<SQLSTATE> <message> [<detail>]'.
CREATE FUNCTION pg_temp.try(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_msg text;
    v_detail text;
BEGIN
    BEGIN
        EXECUTE p_sql;
        RAISE EXCEPTION USING ERRCODE = 'PX000', MESSAGE = 'probe_rollback';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    END;
    RETURN CASE
        WHEN v_state = 'PX000' THEN 'ok'
        WHEN v_state = 'PT401' THEN v_state || ' ' || split_part(v_msg, ':', 1) || ' [' || COALESCE(v_detail, '') || ']'
        ELSE v_state || ' ' || v_msg
    END;
END $$;

CREATE FUNCTION pg_temp.expect(p_label text, p_sql text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v text := pg_temp.try(p_sql);
BEGIN
    PERFORM pg_temp.check(v = p_want, p_label, 'expected ' || p_want || ', got ' || v);
END $$;

-- The bare reason a PT401 carries, both in the message and the detail.
CREATE FUNCTION pg_temp.pt401(p_reason text) RETURNS text LANGUAGE sql AS $$
    SELECT 'PT401 ' || p_reason || ' [' || p_reason || ']';
$$;
-- #endregion

-- #region Fixture
DO $$
DECLARE
    v_biz uuid;
    v_owner uuid;
    v_admin_member uuid;
    v_admin uuid;
    v_eraser uuid;
    v_freelancer uuid;
    v_mover uuid;
    v_mover_email text;
    v_email_id uuid;
BEGIN
    SELECT b.id, b.owner_user_id, m.id, m.user_id INTO v_biz, v_owner, v_admin_member, v_admin
      FROM org.business_profiles b
      JOIN org.business_members m ON m.business_id = b.id AND m.status = 'active' AND m.role = 'admin'
                                 AND m.user_id <> b.owner_user_id
     WHERE b.status = 'active'
       AND NOT (m.granted_capabilities && org.fn_reserved_capabilities('business'))
     ORDER BY b.slug, m.user_id
     LIMIT 1;

    SELECT up.user_id INTO v_eraser
      FROM org.users_public up
     WHERE cardinality(org.fn_account_blockers(up.user_id, 'account')) = 0
       AND NOT EXISTS (SELECT 1 FROM org.deletion_requests d WHERE d.user_id = up.user_id AND d.status = 'scheduled')
     ORDER BY up.user_id
     LIMIT 1;

    SELECT up.user_id INTO v_freelancer
      FROM org.users_public up
     WHERE up.is_freelancer
       AND cardinality(org.fn_account_blockers(up.user_id, 'freelancer_profile')) = 0
       AND NOT EXISTS (SELECT 1 FROM org.deletion_requests d WHERE d.user_id = up.user_id AND d.status = 'scheduled')
     ORDER BY up.user_id
     LIMIT 1;

    SELECT u.id, u.email INTO v_mover, v_mover_email
      FROM auth.users u
      JOIN org.users_public up ON up.user_id = u.id
     WHERE COALESCE(u.encrypted_password, '') <> '' AND u.email IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM org.deletion_requests d WHERE d.user_id = u.id AND d.status = 'scheduled')
     ORDER BY u.id
     LIMIT 1;

    IF v_biz IS NULL OR v_eraser IS NULL OR v_freelancer IS NULL OR v_mover IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture (business %, eraser %, freelancer %, mover %) — deno task db:reset',
            v_biz, v_eraser, v_freelancer, v_mover;
    END IF;

    -- Every fixture person starts with no factor: each case adds the one it needs.
    DELETE FROM auth.mfa_factors WHERE user_id IN (v_owner, v_admin, v_eraser, v_freelancer, v_mover);

    INSERT INTO probe_ids VALUES
        ('biz', v_biz), ('owner', v_owner), ('admin_member', v_admin_member), ('admin', v_admin),
        ('eraser', v_eraser), ('freelancer', v_freelancer), ('mover', v_mover),
        ('owner_session', pg_temp.new_session(v_owner)), ('admin_session', pg_temp.new_session(v_admin)),
        ('eraser_session', pg_temp.new_session(v_eraser)),
        ('freelancer_session', pg_temp.new_session(v_freelancer)),
        ('mover_session', pg_temp.new_session(v_mover));

    SET LOCAL session_replication_role = replica;
    INSERT INTO org.user_emails (id, user_id, email, is_primary, verified_at, created_at)
    VALUES (gen_random_uuid(), v_mover, 'probe-step-up-' || left(v_mover::text, 8) || '@example.test', false, now(), now())
    RETURNING id INTO v_email_id;
    SET LOCAL session_replication_role = origin;
    INSERT INTO probe_ids VALUES ('mover_email', v_email_id);
END $$;
-- #endregion

-- #region A. Is the session live?
DO $$
DECLARE
    v_owner uuid := pg_temp.id('owner');
    v_sid uuid := pg_temp.id('owner_session');
BEGIN
    PERFORM pg_temp.act(v_owner, v_sid, 'aal1', NULL);
    PERFORM pg_temp.check(security.fn_session_is_live(), 'A1 a live session is live', 'false');

    PERFORM pg_temp.act(v_owner, NULL, 'aal1', NULL);
    PERFORM pg_temp.check(NOT security.fn_session_is_live(), 'A2 a token with no session_id is not live', 'true');

    PERFORM pg_temp.act(v_owner, pg_temp.id('admin_session'), 'aal1', NULL);
    PERFORM pg_temp.check(NOT security.fn_session_is_live(), 'A3 another person''s session is not the caller''s', 'true');

    PERFORM pg_temp.act(v_owner, v_sid, 'aal1', NULL);
    UPDATE auth.sessions SET not_after = now() - interval '1 minute' WHERE id = v_sid;
    PERFORM pg_temp.check(NOT security.fn_session_is_live(), 'A4 a session past not_after is not live', 'true');
    UPDATE auth.sessions SET not_after = now() + interval '1 day' WHERE id = v_sid;
    PERFORM pg_temp.check(security.fn_session_is_live(), 'A4b a session before not_after is live', 'false');
    UPDATE auth.sessions SET not_after = NULL WHERE id = v_sid;

    UPDATE auth.users SET banned_until = now() + interval '1 day' WHERE id = v_owner;
    PERFORM pg_temp.check(NOT security.fn_session_is_live(), 'A5 a banned person''s session is not live', 'true');
    UPDATE auth.users SET banned_until = now() - interval '1 day' WHERE id = v_owner;
    PERFORM pg_temp.check(security.fn_session_is_live(), 'A5b a lapsed ban leaves the session live', 'false');
    UPDATE auth.users SET banned_until = NULL WHERE id = v_owner;

    DELETE FROM auth.sessions WHERE id = v_sid;
    PERFORM pg_temp.check(NOT security.fn_session_is_live(), 'A6 a signed-out (deleted) session is not live', 'true');
    INSERT INTO auth.sessions (id, user_id, created_at, updated_at, aal) VALUES (v_sid, v_owner, now(), now(), 'aal2');

    PERFORM pg_temp.act(NULL, NULL, NULL, NULL);
    PERFORM pg_temp.check(security.fn_session_is_live(), 'A7 the service role (no sub) is live', 'false');
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true),
            set_config('request.jwt.claim.sub', v_owner::text, true);
    PERFORM pg_temp.check(security.fn_session_is_live(), 'A8 the service role acting for a person is live', 'false');
    PERFORM pg_temp.act(NULL, NULL, NULL, NULL);
END $$;
-- #endregion

-- #region B. The step-up itself
DO $$
DECLARE
    v_owner uuid := pg_temp.id('owner');
    v_sid uuid := pg_temp.id('owner_session');
    v_factor uuid;
BEGIN
    -- No factor yet.
    PERFORM pg_temp.act(v_owner, v_sid, 'aal1', NULL);
    PERFORM pg_temp.expect('B1 no authenticator: two_step_required', 'SELECT security.fn_assert_step_up()', pg_temp.pt401('two_step_required'));
    PERFORM pg_temp.expect('B2 no authenticator, factorless admitted', 'SELECT security.fn_assert_step_up(true)', 'ok');

    v_factor := pg_temp.add_factor(v_owner, 'unverified');
    PERFORM pg_temp.expect('B3 an unverified factor is no authenticator', 'SELECT security.fn_assert_step_up()', pg_temp.pt401('two_step_required'));
    DELETE FROM auth.mfa_factors WHERE id = v_factor;

    v_factor := pg_temp.add_factor(v_owner);
    PERFORM pg_temp.expect('B4 enrolled, aal1: step_up_required', 'SELECT security.fn_assert_step_up()', pg_temp.pt401('step_up_required'));
    PERFORM pg_temp.expect('B4b factorless admission does not excuse an enrolled person', 'SELECT security.fn_assert_step_up(true)', pg_temp.pt401('step_up_required'));

    PERFORM pg_temp.act(v_owner, v_sid, 'aal2', 60);
    PERFORM pg_temp.expect('B5 enrolled, aal2, a code a minute ago: passes', 'SELECT security.fn_assert_step_up()', 'ok');

    PERFORM pg_temp.act(v_owner, v_sid, 'aal2', 11 * 60);
    PERFORM pg_temp.expect('B6 a code 11 minutes ago is stale (dial 10)', 'SELECT security.fn_assert_step_up()', pg_temp.pt401('step_up_required'));

    PERFORM pg_temp.act(v_owner, v_sid, 'aal2', NULL);
    PERFORM pg_temp.expect('B7 aal2 with no totp in amr: step_up_required', 'SELECT security.fn_assert_step_up()', pg_temp.pt401('step_up_required'));

    PERFORM pg_temp.act(v_owner, v_sid, 'aal1', 60);
    PERFORM pg_temp.expect('B8 a fresh totp on an aal1 token: step_up_required', 'SELECT security.fn_assert_step_up()', pg_temp.pt401('step_up_required'));

    -- The dial moves the window; a malformed dial reads 10.
    PERFORM pg_temp.act(v_owner, v_sid, 'aal2', 11 * 60);
    UPDATE security.platform_params SET value = '30'::jsonb WHERE key = 'step_up_window_minutes';
    PERFORM pg_temp.expect('B9 dial 30: a code 11 minutes ago passes', 'SELECT security.fn_assert_step_up()', 'ok');
    UPDATE security.platform_params SET value = '"30"'::jsonb WHERE key = 'step_up_window_minutes';
    PERFORM pg_temp.expect('B10 a malformed dial reads 10', 'SELECT security.fn_assert_step_up()', pg_temp.pt401('step_up_required'));
    UPDATE security.platform_params SET value = '0'::jsonb WHERE key = 'step_up_window_minutes';
    PERFORM pg_temp.check(security.fn_step_up_window_minutes() = 10, 'B11 a dial out of 1–60 reads 10', security.fn_step_up_window_minutes()::text);
    DELETE FROM security.platform_params WHERE key = 'step_up_window_minutes';
    PERFORM pg_temp.check(security.fn_step_up_window_minutes() = 10, 'B12 a missing dial reads 10', security.fn_step_up_window_minutes()::text);

    -- Revocation comes first, even before the factor question.
    PERFORM pg_temp.act(v_owner, v_sid, 'aal2', 60);
    DELETE FROM auth.sessions WHERE id = v_sid;
    PERFORM pg_temp.expect('B13 a signed-out session: session_revoked', 'SELECT security.fn_assert_step_up()', pg_temp.pt401('session_revoked'));
    PERFORM pg_temp.expect('B13b factorless admission does not excuse a revoked session', 'SELECT security.fn_assert_step_up(true)', pg_temp.pt401('session_revoked'));
    INSERT INTO auth.sessions (id, user_id, created_at, updated_at, aal) VALUES (v_sid, v_owner, now(), now(), 'aal2');

    PERFORM pg_temp.act(NULL, NULL, NULL, NULL);
    PERFORM pg_temp.expect('B14 the service role passes', 'SELECT security.fn_assert_step_up()', 'ok');
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true),
            set_config('request.jwt.claim.sub', v_owner::text, true);
    PERFORM pg_temp.expect('B15 the service role acting for a person passes', 'SELECT security.fn_assert_step_up()', 'ok');
    PERFORM pg_temp.act(NULL, NULL, NULL, NULL);

    DELETE FROM auth.mfa_factors WHERE id = v_factor;
END $$;
-- #endregion

-- #region C. The doors
DO $$
DECLARE
    v_owner uuid := pg_temp.id('owner');
    v_osid uuid := pg_temp.id('owner_session');
    v_admin uuid := pg_temp.id('admin');
    v_transfer text := format('SELECT org.transfer_workspace_ownership(''business'', %L, %L)', pg_temp.id('biz'), pg_temp.id('admin_member'));
    v_grant text := format('SELECT org.update_workspace_member(''business'', %L, %L::jsonb)', pg_temp.id('admin_member'),
                           '{"granted": ["withdraw_funds"], "confirm": "CONFIRM"}');
    v_factor uuid;
BEGIN
    -- Ownership transfer: the step-up is asked last.
    PERFORM pg_temp.act(v_admin, pg_temp.id('admin_session'), 'aal1', NULL);
    PERFORM pg_temp.expect('C1 a non-owner meets the owner refusal, not the step-up', v_transfer,
        '42501 owner: only the owner can transfer ownership');
    PERFORM pg_temp.act(v_owner, v_osid, 'aal1', NULL);
    PERFORM pg_temp.expect('C2 transfer by an owner with no authenticator: two_step_required', v_transfer, pg_temp.pt401('two_step_required'));
    v_factor := pg_temp.add_factor(v_owner);
    PERFORM pg_temp.expect('C3 transfer at aal1: step_up_required', v_transfer, pg_temp.pt401('step_up_required'));
    PERFORM pg_temp.act(v_owner, v_osid, 'aal2', 11 * 60);
    PERFORM pg_temp.expect('C4 transfer with a stale code: step_up_required', v_transfer, pg_temp.pt401('step_up_required'));
    PERFORM pg_temp.act(v_owner, v_osid, 'aal2', 60);
    PERFORM pg_temp.expect('C5 transfer with a fresh code goes through', v_transfer, 'ok');

    -- A reserved right added asks for the step-up; one taken away does not.
    PERFORM pg_temp.act(v_owner, v_osid, 'aal1', NULL);
    PERFORM pg_temp.expect('C6 a co-owner grant at aal1: step_up_required', v_grant, pg_temp.pt401('step_up_required'));
    PERFORM pg_temp.act(v_owner, v_osid, 'aal2', 60);
    PERFORM pg_temp.expect('C7 a co-owner grant with a fresh code goes through', v_grant, 'ok');
    UPDATE org.business_members SET granted_capabilities = ARRAY['withdraw_funds']::org.workspace_capability[]
     WHERE id = pg_temp.id('admin_member');
    PERFORM pg_temp.act(v_owner, v_osid, 'aal1', NULL);
    PERFORM pg_temp.expect('C8 taking a reserved right away asks for no code',
        format('SELECT org.update_workspace_member(''business'', %L, %L::jsonb)', pg_temp.id('admin_member'), '{"granted": []}'), 'ok');
    UPDATE org.business_members SET granted_capabilities = '{}' WHERE id = pg_temp.id('admin_member');
    DELETE FROM auth.mfa_factors WHERE id = v_factor;

    -- Account erasure: factorless needs a password or Google sign-in inside the window, which the
    -- route makes when the person confirms (Decision #743); enrolled needs the code.
    PERFORM pg_temp.act(pg_temp.id('eraser'), pg_temp.id('eraser_session'), 'aal1', NULL);
    PERFORM pg_temp.expect('C9 account erasure, no authenticator, signed in an hour ago: reauth_required',
        'SELECT org.schedule_account_deletion(''CONFIRM'')', 'P0001 reauth_required');
    PERFORM pg_temp.signed_in(pg_temp.id('eraser'), pg_temp.id('eraser_session'), 'password', 30);
    PERFORM pg_temp.expect('C9b account erasure, no authenticator, password just checked: admitted',
        'SELECT org.schedule_account_deletion(''CONFIRM'')', 'ok');
    PERFORM pg_temp.signed_in(pg_temp.id('eraser'), pg_temp.id('eraser_session'), 'oauth', 30);
    PERFORM pg_temp.expect('C9c account erasure, no authenticator, Google sign-in just made: admitted',
        'SELECT org.schedule_account_deletion(''CONFIRM'')', 'ok');
    PERFORM pg_temp.signed_in(pg_temp.id('eraser'), pg_temp.id('eraser_session'), 'password', 11 * 60);
    PERFORM pg_temp.expect('C9d account erasure, no authenticator, password 11 minutes ago: reauth_required',
        'SELECT org.schedule_account_deletion(''CONFIRM'')', 'P0001 reauth_required');
    PERFORM pg_temp.signed_in(pg_temp.id('eraser'), pg_temp.id('eraser_session'), 'otp', 30);
    PERFORM pg_temp.expect('C9e an emailed code is neither a password nor Google: reauth_required',
        'SELECT org.schedule_account_deletion(''CONFIRM'')', 'P0001 reauth_required');
    PERFORM pg_temp.signed_in(pg_temp.id('eraser'), NULL, 'password', 30);
    PERFORM pg_temp.expect('C9f a fresh sign-in on a token with no live session: session_revoked first',
        'SELECT org.schedule_account_deletion(''CONFIRM'')', pg_temp.pt401('session_revoked'));
    PERFORM pg_temp.act(pg_temp.id('eraser'), pg_temp.id('eraser_session'), 'aal1', NULL);
    PERFORM pg_temp.expect('C10 a wrong confirmation is refused before any step-up', 'SELECT org.schedule_account_deletion(''nope'')',
        'P0001 confirmation_mismatch');
    v_factor := pg_temp.add_factor(pg_temp.id('eraser'));
    PERFORM pg_temp.expect('C11 account erasure, enrolled at aal1: step_up_required', 'SELECT org.schedule_account_deletion(''CONFIRM'')',
        pg_temp.pt401('step_up_required'));
    PERFORM pg_temp.act(pg_temp.id('eraser'), pg_temp.id('eraser_session'), 'aal2', 60);
    PERFORM pg_temp.expect('C12 account erasure, enrolled with a fresh code', 'SELECT org.schedule_account_deletion(''CONFIRM'')', 'ok');
    DELETE FROM auth.mfa_factors WHERE id = v_factor;
    PERFORM pg_temp.act(pg_temp.id('eraser'), NULL, 'aal1', NULL);
    PERFORM pg_temp.expect('C13 account erasure from a token with no live session: session_revoked',
        'SELECT org.schedule_account_deletion(''CONFIRM'')', pg_temp.pt401('session_revoked'));

    -- The freelancer erasure: only the explicit one is sensitive.
    v_factor := pg_temp.add_factor(pg_temp.id('freelancer'));
    PERFORM pg_temp.act(pg_temp.id('freelancer'), pg_temp.id('freelancer_session'), 'aal1', NULL);
    PERFORM pg_temp.expect('C14 the explicit freelancer erasure at aal1: step_up_required',
        'SELECT org.schedule_freelancer_removal(''CONFIRM'', true)', pg_temp.pt401('step_up_required'));
    PERFORM pg_temp.expect('C15 switching to client asks for no code', 'SELECT org.schedule_freelancer_removal(''CONFIRM'', false)', 'ok');
    PERFORM pg_temp.act(pg_temp.id('freelancer'), pg_temp.id('freelancer_session'), 'aal2', 60);
    PERFORM pg_temp.expect('C16 the explicit freelancer erasure with a fresh code', 'SELECT org.schedule_freelancer_removal(''CONFIRM'', true)', 'ok');
    DELETE FROM auth.mfa_factors WHERE id = v_factor;
    PERFORM pg_temp.act(pg_temp.id('freelancer'), pg_temp.id('freelancer_session'), 'aal1', NULL);
    PERFORM pg_temp.expect('C16b the explicit freelancer erasure, no authenticator, stale sign-in: reauth_required',
        'SELECT org.schedule_freelancer_removal(''CONFIRM'', true)', 'P0001 reauth_required');
    PERFORM pg_temp.expect('C16c switching to client, no authenticator, stale sign-in: asks nothing',
        'SELECT org.schedule_freelancer_removal(''CONFIRM'', false)', 'ok');
    PERFORM pg_temp.signed_in(pg_temp.id('freelancer'), pg_temp.id('freelancer_session'), 'password', 30);
    PERFORM pg_temp.expect('C16d the explicit freelancer erasure, no authenticator, password just checked',
        'SELECT org.schedule_freelancer_removal(''CONFIRM'', true)', 'ok');

    -- The sign-in address change.
    PERFORM pg_temp.act(pg_temp.id('mover'), pg_temp.id('mover_session'), 'aal1', NULL);
    PERFORM pg_temp.expect('C17 sign-in change, no authenticator: admitted',
        format('SELECT * FROM org.prepare_sign_in_change(%L)', pg_temp.id('mover_email')), 'ok');
    PERFORM pg_temp.expect('C18 an unknown address is refused before any step-up',
        format('SELECT * FROM org.prepare_sign_in_change(%L)', gen_random_uuid()), 'P0001 email_not_found');
    v_factor := pg_temp.add_factor(pg_temp.id('mover'));
    PERFORM pg_temp.expect('C19 sign-in change, enrolled at aal1: step_up_required',
        format('SELECT * FROM org.prepare_sign_in_change(%L)', pg_temp.id('mover_email')), pg_temp.pt401('step_up_required'));
    PERFORM pg_temp.act(pg_temp.id('mover'), pg_temp.id('mover_session'), 'aal2', 60);
    PERFORM pg_temp.expect('C20 sign-in change, enrolled with a fresh code',
        format('SELECT * FROM org.prepare_sign_in_change(%L)', pg_temp.id('mover_email')), 'ok');
    DELETE FROM auth.mfa_factors WHERE id = v_factor;

    PERFORM pg_temp.act(NULL, NULL, NULL, NULL);
END $$;
-- #endregion

-- #region E. The payout doors ask first (IDENTITY MFA3)
-- A payout-ready adult freelancer P with a verified Connect account and money in a freelancer wallet.
-- Each door asks for the step-up right after the adult check, before the wallet or the account is read.
DO $$
DECLARE
    r record;
BEGIN
    SELECT w.id AS wallet, w.owner_id AS payee, upper(w.currency) AS currency
      INTO r
      FROM finance.wallets w
      JOIN org.freelancer_profiles fp ON fp.user_id = w.owner_id
     WHERE w.owner_type = 'freelancer' AND NOT org.fn_is_minor(w.owner_id)
       AND w.owner_id NOT IN (SELECT id FROM probe_ids)
     ORDER BY w.id
     LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FAIL no adult freelancer wallet — deno task db:reset';
    END IF;
    UPDATE org.freelancer_profiles SET kyc_status = 'verified', payout_ready = true WHERE user_id = r.payee;
    DELETE FROM finance.payout_accounts WHERE owner_id = r.payee;
    INSERT INTO finance.payout_accounts (owner_type, owner_id, provider, account_id, status)
    VALUES ('freelancer', r.payee, 'stripe', 'acct_probesu' || substr(md5(r.payee::text), 1, 10), 'verified');
    PERFORM finance.fn_wallet_credit(r.payee, 'freelancer', (SELECT currency FROM finance.wallets WHERE id = r.wallet),
        2000000, 'topup', 'probe', NULL);
    DELETE FROM auth.mfa_factors WHERE user_id = r.payee;
    -- Nothing holds P's withdrawals: no reset, no sign-in change inside any window.
    UPDATE security.audit_logs SET created_at = now() - interval '400 days'
     WHERE user_id = r.payee AND action IN ('user.mfa_reset', 'user.sign_in_changed');
    INSERT INTO probe_ids VALUES ('payee', r.payee), ('wallet', r.wallet), ('payee_session', pg_temp.new_session(r.payee));
    PERFORM set_config('probe.currency', r.currency, true);
    PERFORM set_config('probe.amount', finance.fn_min_withdrawal_minor(r.currency)::text, true);
END $$;

CREATE FUNCTION pg_temp.payout_sql(p_wallet uuid, p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT finance.begin_payout(%L, %s, %L, false, %L, NULL)',
        p_wallet, current_setting('probe.amount'), current_setting('probe.currency'), p_key);
$$;

DO $$
DECLARE
    v_payee uuid := pg_temp.id('payee');
    v_sid uuid := pg_temp.id('payee_session');
    v_account text := (SELECT account_id FROM finance.payout_accounts WHERE owner_id = pg_temp.id('payee'));
    v_payout text := pg_temp.payout_sql(pg_temp.id('wallet'), 'probe-step-up-payout');
    v_record text := format('SELECT finance.record_payout_account(''personal'', NULL, %L)', v_account);
BEGIN
    PERFORM pg_temp.act(v_payee, v_sid, 'aal1', NULL);
    PERFORM pg_temp.expect('E1 a withdrawal with no authenticator: two_step_required, asked before the wallet is read',
        pg_temp.payout_sql(gen_random_uuid(), 'probe-step-up-nowallet'), pg_temp.pt401('two_step_required'));
    PERFORM pg_temp.expect('E2 a payout-account change with no authenticator: two_step_required',
        v_record, pg_temp.pt401('two_step_required'));

    PERFORM pg_temp.add_factor(v_payee);
    PERFORM pg_temp.act(v_payee, v_sid, 'aal1', NULL);
    PERFORM pg_temp.expect('E3 a withdrawal at aal1: step_up_required', v_payout, pg_temp.pt401('step_up_required'));
    PERFORM pg_temp.expect('E4 a payout-account change at aal1: step_up_required', v_record, pg_temp.pt401('step_up_required'));

    PERFORM pg_temp.act(v_payee, v_sid, 'aal2', 660);
    PERFORM pg_temp.expect('E5 a withdrawal with a stale code: step_up_required', v_payout, pg_temp.pt401('step_up_required'));

    PERFORM pg_temp.act(v_payee, NULL, 'aal2', 60);
    PERFORM pg_temp.expect('E6 a withdrawal from a token with no live session: session_revoked',
        v_payout, pg_temp.pt401('session_revoked'));

    PERFORM pg_temp.act(v_payee, v_sid, 'aal2', 60);
    PERFORM pg_temp.expect('E7 a withdrawal with a fresh code goes through', v_payout, 'ok');
    PERFORM pg_temp.expect('E8 a payout-account change with a fresh code goes through', v_record, 'ok');

    PERFORM set_config('request.jwt.claims',
        jsonb_build_object('sub', v_payee, 'role', 'service_role')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_payee::text, true);
    PERFORM pg_temp.expect('E9 the service role acting for the person withdraws (the payout schedules)', v_payout, 'ok');
    PERFORM pg_temp.act(NULL, NULL, NULL, NULL);
END $$;
-- #endregion

-- #region D. Grants
DO $$
BEGIN
    PERFORM pg_temp.check(has_function_privilege('authenticated', 'security.fn_session_is_live()', 'EXECUTE'),
        'D1 authenticated may ask whether its session is live', 'no EXECUTE');
    PERFORM pg_temp.check(NOT has_function_privilege('anon', 'security.fn_session_is_live()', 'EXECUTE'),
        'D2 anon may not', 'anon has EXECUTE');
    PERFORM pg_temp.check(NOT has_function_privilege('authenticated', 'security.fn_assert_step_up(boolean)', 'EXECUTE'),
        'D3 the gate is internal', 'authenticated has EXECUTE');
    PERFORM pg_temp.check(NOT has_function_privilege('authenticated', 'security.fn_step_up_window_minutes()', 'EXECUTE'),
        'D4 the dial reader is internal', 'authenticated has EXECUTE');
    PERFORM pg_temp.check(NOT has_function_privilege('authenticated', 'security.fn_assert_erasure_reauth()', 'EXECUTE'),
        'D6 the erasure gate is internal', 'authenticated has EXECUTE');
    PERFORM pg_temp.check(NOT has_function_privilege('anon', 'security.fn_assert_erasure_reauth()', 'EXECUTE'),
        'D7 and anon may not run it', 'anon has EXECUTE');
END $$;

-- The client role itself, through the grant.
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.id('mover'), pg_temp.id('mover_session'), 'aal1', NULL);
END $$;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    IF NOT security.fn_session_is_live() THEN
        RAISE EXCEPTION 'FAIL D5 authenticated reads its own live session as not live';
    END IF;
    RAISE NOTICE 'ok   D5 authenticated reads its own session as live';
END $$;
RESET ROLE;
-- #endregion

-- #region F. How an erasure asks the person to confirm it is them (Decision #743)
DO $$
DECLARE
    v_mover uuid := pg_temp.id('mover');
    v_factor uuid;
    v_check text;
BEGIN
    PERFORM pg_temp.act(v_mover, pg_temp.id('mover_session'), 'aal1', NULL);
    v_check := org.get_account_lifecycle() ->> 'erasure_check';
    PERFORM pg_temp.check(v_check = 'password', 'F1 a person with a password and no authenticator: password', 'got ' || COALESCE(v_check, 'null'));
    v_factor := pg_temp.add_factor(v_mover, 'unverified');
    v_check := org.get_account_lifecycle() ->> 'erasure_check';
    PERFORM pg_temp.check(v_check = 'password', 'F2 an unverified factor does not count', 'got ' || COALESCE(v_check, 'null'));
    UPDATE auth.mfa_factors SET status = 'verified' WHERE id = v_factor;
    v_check := org.get_account_lifecycle() ->> 'erasure_check';
    PERFORM pg_temp.check(v_check = 'code', 'F3 a verified authenticator: code', 'got ' || COALESCE(v_check, 'null'));
    DELETE FROM auth.mfa_factors WHERE id = v_factor;

    UPDATE auth.users SET encrypted_password = '' WHERE id = v_mover;
    DELETE FROM auth.identities WHERE user_id = v_mover AND provider = 'google';
    v_check := org.get_account_lifecycle() ->> 'erasure_check';
    PERFORM pg_temp.check(v_check = 'password', 'F4 no password and no Google identity: password (the fallback)', 'got ' || COALESCE(v_check, 'null'));
    INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    VALUES ('probe-google-' || v_mover::text, v_mover,
            jsonb_build_object('sub', 'probe-google-' || v_mover::text, 'email', 'probe@example.test'), 'google', now(), now());
    v_check := org.get_account_lifecycle() ->> 'erasure_check';
    PERFORM pg_temp.check(v_check = 'google', 'F5 only Google: google', 'got ' || COALESCE(v_check, 'null'));

    PERFORM pg_temp.act(NULL, NULL, NULL, NULL);
END $$;
-- #endregion

DO $$
DECLARE
    v_fails bigint := (SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM probe_fails);
BEGIN
    IF v_fails > 0 THEN
        RAISE EXCEPTION 'step_up_guard: % check(s) failed', v_fails;
    END IF;
    RAISE NOTICE 'PASS step_up_guard';
END $$;

ROLLBACK;
