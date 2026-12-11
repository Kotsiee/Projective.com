-- =============================================================================================
-- Probe: the adult-proxy model for contributors aged 13 to 17, behind a flag that stays off
-- (IDENTITY MIN2; Decision #336, ruling I4 ⚖️; #611 (A); PRODUCT_SPEC §Age guardrails).
--
--   F0  the flag `org.minor_workspace_proxy` is seeded OFF, and org.fn_minor_proxy_enabled() reads it.
--   F1  off: every way a minor joins a team, a business or an enterprise is refused PM403 — a seat, an
--       invitation, a join request.
--   F2  on: a minor may take a member's seat on a business whose adult owner holds a verified vault;
--       the seat carries no money capability (the member preset's contribute_funds included) and the
--       vault projection is `view` alone; no contribution_agreements share names them.
--   F3  on: still refused PM403 — a team seat, an enterprise seat, a team invitation or join request,
--       a business whose vault is not verified, an admin's role (an invitation, a request), a granted money right, and a role edit that raises the minor past member.
--   F4  on: an adult's seat keeps every money right its role grants.
--   F5  on, through the doors: a minor asks through a business's invite link and is approved, and accepts
--       an invitation; each seat carries no money right. Off, the invitation door refuses them.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/minor_proxy_flag.sql
--
-- Fixtures (seeded data, changed inside the transaction): a person M with no seat, invitation or
-- request anywhere, made 15 years old; an active business B with an adult owner, its vault verified
-- for the run, with its member and admin preset roles; a second business U whose vault is not
-- verified; a team T and its member role; an enterprise E, made here (none is seeded); an adult A with no seat on B. A failing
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

-- Run p_sql in a subtransaction always rolled back: 'ok', or '<SQLSTATE> <message>'.
CREATE FUNCTION pg_temp.try(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_msg text;
BEGIN
    BEGIN
        EXECUTE p_sql;
        RAISE EXCEPTION USING ERRCODE = 'PX000', MESSAGE = 'probe_rollback';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    END;
    RETURN CASE WHEN v_state = 'PX000' THEN 'ok' ELSE v_state || ' ' || v_msg END;
END $$;

-- PM403 with its message, or 'ok'.
CREATE FUNCTION pg_temp.expect(p_label text, p_sql text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v text := pg_temp.try(p_sql);
BEGIN
    PERFORM pg_temp.check(
        CASE WHEN p_want = 'ok' THEN v = 'ok' ELSE v LIKE 'PM403 %' || p_want || '%' END,
        p_label, 'expected ' || p_want || ', got ' || v);
END $$;

CREATE FUNCTION pg_temp.flag(p_on boolean) RETURNS void LANGUAGE sql AS $$
    UPDATE security.feature_flags SET enabled = p_on WHERE key = 'org.minor_workspace_proxy';
$$;

-- The statements a way in runs, as the doors write them.
CREATE FUNCTION pg_temp.seat_sql(p_business uuid, p_user uuid, p_role uuid, p_granted text DEFAULT '{}')
RETURNS text LANGUAGE sql AS $$
    SELECT format(
        'INSERT INTO org.business_members (business_id, user_id, role_id, status, granted_capabilities, joined_at)
         VALUES (%L, %L, %L, ''active'', %L::org.workspace_capability[], now())', p_business, p_user, p_role, p_granted);
$$;

CREATE FUNCTION pg_temp.invite_sql(p_business uuid, p_role uuid, p_team uuid DEFAULT NULL, p_team_role uuid DEFAULT NULL)
RETURNS text LANGUAGE sql AS $$
    SELECT format(
        'INSERT INTO org.org_invitations (inviter_user_id, target_user_id, team_id, business_id, team_role_id,
                                          business_role_id, token, expires_at)
         VALUES (%L, %L, %L, %L, %L, %L, %L, now() + interval ''7 days'')',
        pg_temp.id('owner'), pg_temp.id('minor'), p_team, p_business, p_team_role, p_role,
        'probe-min2-' || gen_random_uuid());
$$;

CREATE FUNCTION pg_temp.request_sql(p_business uuid, p_role uuid, p_team uuid DEFAULT NULL, p_team_role uuid DEFAULT NULL)
RETURNS text LANGUAGE sql AS $$
    SELECT format(
        'INSERT INTO org.org_join_requests (team_id, business_id, requester_user_id, team_role_id, business_role_id)
         VALUES (%L, %L, %L, %L, %L)', p_team, p_business, pg_temp.id('minor'), p_team_role, p_role);
$$;
-- #endregion

-- #region Fixture
DO $$
DECLARE
    v_biz uuid;
    v_owner uuid;
    v_unverified uuid;
    v_team uuid;
    v_team_member_role uuid;
    v_enterprise uuid;
    v_minor uuid;
    v_adult uuid;
BEGIN
    SELECT b.id, b.owner_user_id INTO v_biz, v_owner
      FROM org.business_profiles b
     WHERE b.status = 'active' AND NOT org.fn_is_minor(b.owner_user_id)
       AND EXISTS (SELECT 1 FROM org.business_roles r WHERE r.business_id = b.id AND r.preset = 'member')
       AND EXISTS (SELECT 1 FROM org.business_roles r WHERE r.business_id = b.id AND r.preset = 'admin')
     ORDER BY b.slug
     LIMIT 1;
    SELECT b.id INTO v_unverified FROM org.business_profiles b
     WHERE b.status = 'active' AND b.id <> v_biz
       AND EXISTS (SELECT 1 FROM org.business_roles r WHERE r.business_id = b.id AND r.preset = 'member')
     ORDER BY b.slug
     LIMIT 1;
    SELECT t.id, r.id INTO v_team, v_team_member_role
      FROM org.teams t JOIN org.team_roles r ON r.team_id = t.id AND r.preset = 'member'
     WHERE t.status = 'active'
     ORDER BY t.slug
     LIMIT 1;

    -- M: nobody's member, owner, inviter or requester; not an operator.
    SELECT u.user_id INTO v_minor
      FROM org.users_public u
     WHERE NOT EXISTS (SELECT 1 FROM org.team_members m WHERE m.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.business_members m WHERE m.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.enterprise_members m WHERE m.user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.org_invitations i WHERE i.target_user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.org_join_requests j WHERE j.requester_user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = u.user_id)
     ORDER BY u.user_id
     LIMIT 1;
    SELECT u.user_id INTO v_adult
      FROM org.users_public u
     WHERE NOT org.fn_is_minor(u.user_id) AND u.user_id NOT IN (v_minor, v_owner)
       AND NOT EXISTS (SELECT 1 FROM org.business_members m WHERE m.user_id = u.user_id AND m.business_id = v_biz)
     ORDER BY u.user_id
     LIMIT 1;

    IF v_biz IS NULL OR v_unverified IS NULL OR v_team IS NULL OR v_minor IS NULL OR v_adult IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture (business %, unverified %, team %, minor %, adult %) — deno task db:reset',
            v_biz, v_unverified, v_team, v_minor, v_adult;
    END IF;

    -- Fixture writes only: the DOB guard and the vault's KYB doors are not what this probe tests.
    SET LOCAL session_replication_role = replica;
    UPDATE org.users_public SET dob = (current_date - interval '15 years')::date WHERE user_id = v_minor;
    UPDATE org.business_profiles SET kyb_status = 'verified' WHERE id = v_biz;
    UPDATE org.business_profiles SET kyb_status = 'unverified' WHERE id = v_unverified;
    -- No enterprise is seeded: E is made here, owned by B's owner.
    INSERT INTO org.enterprises (owner_user_id, legal_name, handle, corporate_email, default_currency)
    VALUES (v_owner, 'Probe Enterprise', 'probe-min2-' || substr(md5(v_owner::text), 1, 8), 'probe@example.test', 'GBP')
    RETURNING id INTO v_enterprise;
    SET LOCAL session_replication_role = origin;

    INSERT INTO probe_ids VALUES
        ('biz', v_biz), ('owner', v_owner), ('unverified', v_unverified), ('team', v_team),
        ('team_member_role', v_team_member_role), ('enterprise', v_enterprise), ('minor', v_minor),
        ('adult', v_adult),
        ('member_role', (SELECT r.id FROM org.business_roles r WHERE r.business_id = v_biz AND r.preset = 'member')),
        ('admin_role', (SELECT r.id FROM org.business_roles r WHERE r.business_id = v_biz AND r.preset = 'admin')),
        ('unverified_member_role',
            (SELECT r.id FROM org.business_roles r WHERE r.business_id = v_unverified AND r.preset = 'member'));

    IF NOT org.fn_is_minor(v_minor) THEN
        RAISE EXCEPTION 'FAIL fixture: M is not a minor';
    END IF;
END $$;
-- #endregion

-- #region F0. The flag
DO $$
BEGIN
    PERFORM pg_temp.check(
        EXISTS (SELECT 1 FROM security.feature_flags WHERE key = 'org.minor_workspace_proxy' AND NOT enabled),
        'F0 org.minor_workspace_proxy is seeded off', 'missing or on');
    PERFORM pg_temp.check(NOT org.fn_minor_proxy_enabled(), 'F0b fn_minor_proxy_enabled reads it off', 'on');
    PERFORM pg_temp.flag(true);
    PERFORM pg_temp.check(org.fn_minor_proxy_enabled(), 'F0c switched on, it reads on', 'off');
    PERFORM pg_temp.flag(false);
END $$;
-- #endregion

-- #region F1. Off: every way in is refused
DO $$
BEGIN
    PERFORM pg_temp.expect('F1 off: a business member''s seat',
        pg_temp.seat_sql(pg_temp.id('biz'), pg_temp.id('minor'), pg_temp.id('member_role')),
        'cannot join a team, business or enterprise');
    PERFORM pg_temp.expect('F1b off: a team seat',
        format('INSERT INTO org.team_members (team_id, user_id, role_id, status) VALUES (%L, %L, %L, ''active'')',
            pg_temp.id('team'), pg_temp.id('minor'), pg_temp.id('team_member_role')),
        'cannot join a team, business or enterprise');
    PERFORM pg_temp.expect('F1c off: an enterprise seat',
        format('INSERT INTO org.enterprise_members (enterprise_id, user_id) VALUES (%L, %L)',
            pg_temp.id('enterprise'), pg_temp.id('minor')),
        'cannot join a team, business or enterprise');
    PERFORM pg_temp.expect('F1d off: a business invitation',
        pg_temp.invite_sql(pg_temp.id('biz'), pg_temp.id('member_role')), 'cannot join a team, business or enterprise');
    PERFORM pg_temp.expect('F1e off: a business join request',
        pg_temp.request_sql(pg_temp.id('biz'), pg_temp.id('member_role')), 'cannot join a team, business or enterprise');
END $$;
-- #endregion

-- #region F5. On: through the doors — an invite link and its join request, then an invitation
-- Each flow runs in a subtransaction rolled back at its end, so M is never left seated. Off, the
-- invitation door refuses as before.
CREATE FUNCTION pg_temp.as_user(p_user uuid) RETURNS void LANGUAGE sql AS $f$
    SELECT set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true),
           set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN ''
               ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
$f$;

DO $$
DECLARE
    v_link jsonb;
    v_req jsonb;
    v_inv jsonb;
    v_caps org.workspace_capability[];
    v_state text;
    v_msg text;
    v_handle text := (SELECT u.username FROM org.users_public u WHERE u.user_id = pg_temp.id('minor'));
BEGIN
    PERFORM pg_temp.flag(true);
    BEGIN
        PERFORM pg_temp.as_user(pg_temp.id('owner'));
        v_link := org.get_workspace_invite_link('business', pg_temp.id('biz'), pg_temp.id('member_role'));
        PERFORM pg_temp.as_user(pg_temp.id('minor'));
        v_req := org.redeem_workspace_invite_link(v_link ->> 'token', NULL);
        PERFORM pg_temp.check(v_req ->> 'status' = 'pending',
            'F5 on: a minor asks to join a business through its invite link (redeem_workspace_invite_link)', v_req::text);
        PERFORM pg_temp.as_user(pg_temp.id('owner'));
        PERFORM org.respond_to_join_request((v_req ->> 'id')::uuid, true);
        v_caps := org.fn_member_capabilities('business', pg_temp.id('biz'), pg_temp.id('minor'));
        PERFORM pg_temp.check(cardinality(v_caps) > 0 AND NOT (v_caps && org.fn_money_capabilities()),
            'F5b the owner approves it (respond_to_join_request): a member''s seat with no money right',
            COALESCE(v_caps::text, 'no seat'));
        RAISE EXCEPTION USING ERRCODE = 'PX000', MESSAGE = 'probe_rollback';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
        IF v_state <> 'PX000' THEN
            PERFORM pg_temp.check(false, 'F5 the invite-link flow', v_state || ' ' || v_msg);
        END IF;
    END;
    BEGIN
        PERFORM pg_temp.as_user(pg_temp.id('owner'));
        v_inv := org.invite_workspace_member('business', pg_temp.id('biz'), v_handle, NULL, pg_temp.id('member_role'));
        PERFORM pg_temp.as_user(pg_temp.id('minor'));
        PERFORM org.respond_to_workspace_invitation((v_inv ->> 'id')::uuid, true);
        v_caps := org.fn_member_capabilities('business', pg_temp.id('biz'), pg_temp.id('minor'));
        PERFORM pg_temp.check(cardinality(v_caps) > 0 AND NOT (v_caps && org.fn_money_capabilities()),
            'F5c on: a minor accepts a business invitation (respond_to_workspace_invitation): a member''s seat with no money right',
            COALESCE(v_caps::text, 'no seat'));
        RAISE EXCEPTION USING ERRCODE = 'PX000', MESSAGE = 'probe_rollback';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
        IF v_state <> 'PX000' THEN
            PERFORM pg_temp.check(false, 'F5c the invitation flow', v_state || ' ' || v_msg);
        END IF;
    END;
    PERFORM pg_temp.flag(false);
    PERFORM pg_temp.as_user(pg_temp.id('owner'));
    PERFORM pg_temp.expect('F5d off: the invitation door refuses the minor',
        format('SELECT org.invite_workspace_member(%L, %L, %L, NULL, %L)', 'business', pg_temp.id('biz'), v_handle,
            pg_temp.id('member_role')),
        'cannot join a team, business or enterprise');
    PERFORM pg_temp.as_user(NULL);
END $$;
-- #endregion

-- #region F2. On: a business member's seat, with no money right
DO $$
DECLARE
    v_caps org.workspace_capability[];
    v_vault finance.vault_capability[];
BEGIN
    PERFORM pg_temp.flag(true);
    PERFORM pg_temp.expect('F2 on: an invitation to a verified business at a member''s role',
        pg_temp.invite_sql(pg_temp.id('biz'), pg_temp.id('member_role')), 'ok');
    PERFORM pg_temp.expect('F2b on: a join request to a verified business at a member''s role',
        pg_temp.request_sql(pg_temp.id('biz'), pg_temp.id('member_role')), 'ok');

    EXECUTE pg_temp.seat_sql(pg_temp.id('biz'), pg_temp.id('minor'), pg_temp.id('member_role'));
    PERFORM pg_temp.check(true, 'F2c on: a member''s seat on a verified business is admitted', '');

    v_caps := org.fn_member_capabilities('business', pg_temp.id('biz'), pg_temp.id('minor'));
    PERFORM pg_temp.check(NOT (v_caps && org.fn_money_capabilities())
            AND 'contribute_funds' = ANY (org.fn_preset_capabilities('member', 'business')),
        'F2d the seat carries no money right, the member preset''s contribute_funds included', v_caps::text);
    v_vault := org.fn_vault_capabilities_for('business', pg_temp.id('biz'), pg_temp.id('minor'));
    PERFORM pg_temp.check(v_vault = ARRAY['view']::finance.vault_capability[],
        'F2e the vault projection is view alone', v_vault::text);
    PERFORM pg_temp.check(NOT EXISTS (
            SELECT 1 FROM finance.vault_permissions vp
              JOIN finance.wallets w ON w.id = vp.wallet_id
             WHERE vp.member_user_id = pg_temp.id('minor')
               AND vp.capabilities <> ARRAY['view']::finance.vault_capability[]),
        'F2f every vault grant written for them is view alone', 'a money grant');
    PERFORM pg_temp.check(NOT EXISTS (
            SELECT 1 FROM finance.contribution_agreements ca WHERE ca.member_user_id = pg_temp.id('minor')),
        'F2g no contribution_agreements share names them', 'a share');
END $$;
-- #endregion

-- #region F3. On: still refused
DO $$
BEGIN
    PERFORM pg_temp.expect('F3 on: a team seat',
        format('INSERT INTO org.team_members (team_id, user_id, role_id, status) VALUES (%L, %L, %L, ''active'')',
            pg_temp.id('team'), pg_temp.id('minor'), pg_temp.id('team_member_role')),
        'business only, never a team or an enterprise');
    PERFORM pg_temp.expect('F3b on: an enterprise seat',
        format('INSERT INTO org.enterprise_members (enterprise_id, user_id) VALUES (%L, %L)',
            pg_temp.id('enterprise'), pg_temp.id('minor')),
        'business only, never a team or an enterprise');
    PERFORM pg_temp.expect('F3c on: a team invitation',
        pg_temp.invite_sql(NULL, NULL, pg_temp.id('team'), pg_temp.id('team_member_role')),
        'business only, never a team or an enterprise');
    PERFORM pg_temp.expect('F3d on: a team join request',
        pg_temp.request_sql(NULL, NULL, pg_temp.id('team'), pg_temp.id('team_member_role')),
        'business only, never a team or an enterprise');
    PERFORM pg_temp.expect('F3e on: a business whose vault is not verified',
        pg_temp.seat_sql(pg_temp.id('unverified'), pg_temp.id('minor'), pg_temp.id('unverified_member_role')),
        'adult owner holds a verified vault');
    PERFORM pg_temp.expect('F3f on: an invitation to a business whose vault is not verified',
        pg_temp.invite_sql(pg_temp.id('unverified'), pg_temp.id('unverified_member_role')),
        'adult owner holds a verified vault');
    PERFORM pg_temp.expect('F3g on: an invitation at an admin''s role',
        pg_temp.invite_sql(pg_temp.id('biz'), pg_temp.id('admin_role')), 'holds a member''s seat');
    PERFORM pg_temp.expect('F3h on: a join request at an admin''s role',
        pg_temp.request_sql(pg_temp.id('biz'), pg_temp.id('admin_role')), 'holds a member''s seat');
    PERFORM pg_temp.expect('F3i on: a role edit raising the minor to admin',
        format('UPDATE org.business_members SET role_id = %L WHERE business_id = %L AND user_id = %L',
            pg_temp.id('admin_role'), pg_temp.id('biz'), pg_temp.id('minor')),
        'holds a member''s seat');
    PERFORM pg_temp.expect('F3j on: granting the minor a money right',
        format('UPDATE org.business_members SET granted_capabilities = ''{spend_funds}'' WHERE business_id = %L AND user_id = %L',
            pg_temp.id('biz'), pg_temp.id('minor')),
        'never granted a money right');
    PERFORM pg_temp.expect('F3k on: granting the minor a right that moves no money is allowed',
        format('UPDATE org.business_members SET granted_capabilities = ''{manage_calendar}'' WHERE business_id = %L AND user_id = %L',
            pg_temp.id('biz'), pg_temp.id('minor')),
        'ok');
END $$;
-- #endregion

-- #region F4. An adult is untouched
DO $$
DECLARE
    v_caps org.workspace_capability[];
BEGIN
    EXECUTE pg_temp.seat_sql(pg_temp.id('biz'), pg_temp.id('adult'), pg_temp.id('admin_role'));
    v_caps := org.fn_member_capabilities('business', pg_temp.id('biz'), pg_temp.id('adult'));
    PERFORM pg_temp.check(
        v_caps @> ARRAY['contribute_funds', 'spend_funds', 'approve_spend', 'purchase', 'hire']::org.workspace_capability[],
        'F4 on: an adult admin keeps the money rights the admin preset grants', v_caps::text);
    PERFORM pg_temp.flag(false);
END $$;
-- #endregion

DO $$
DECLARE
    v_fails bigint := (SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM probe_fails);
BEGIN
    IF v_fails > 0 THEN
        RAISE EXCEPTION 'minor_proxy_flag: % check(s) failed', v_fails;
    END IF;
    RAISE NOTICE 'PASS minor_proxy_flag';
END $$;

ROLLBACK;
