-- =============================================================================================
-- Probe: a team's billing right (SBP S4; Decision #618 (5)). On a team, `manage_billing` is the
-- owner's and reserved: the owner (and only the owner) grants it to a named admin seat with the typed
-- CONFIRM, and the holder may then buy and manage the team's plan. It never goes to a lesser seat, the
-- holder cannot pass it on, no role carries it, a holder may give it up, a demotion takes it away and
-- an ownership transfer clears it. It reaches the plan only: the team's vault and payout account stay
-- the owner's (§16).
--
--   1. The kind and the presets: a team renders manage_billing, its owner preset holds it, its admin
--      preset does not, and it is the team's only reserved right.
--   2. Granting: refused to an admin who does not hold it, to a member seat, and without CONFIRM;
--      the owner's grant with CONFIRM lands, and the holder may then bill the team's plan
--      (finance.fn_plan_billing_subject) but gains no vault right and cannot set up payouts.
--   3. Holding: nobody passes it on, no role carries it, the holder gives it up, a demotion drops it.
--   4. An ownership transfer clears every grant of it.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/team_billing_right.sql
--
-- Fixture (seeded): team T `ateliernova` — owner I `inesduarte`, admin L `lenamueller`, member K
-- `aikotanaka`. A clean run prints only PASS.
-- =============================================================================================

BEGIN;

-- #region 0. Fixtures (as postgres)
DO $$
DECLARE
    v_t uuid;
BEGIN
    SELECT id INTO STRICT v_t FROM org.teams WHERE slug = 'ateliernova';
    PERFORM set_config('probe.t', v_t::text, true);
    PERFORM set_config('probe.wallet', (SELECT w.id FROM finance.wallets w
        WHERE w.owner_type = 'team' AND w.owner_id = v_t ORDER BY w.created_at LIMIT 1)::text, true);
    PERFORM set_config('probe.admin_role',
        (SELECT r.id FROM org.team_roles r WHERE r.team_id = v_t AND r.preset = 'admin')::text, true);
    PERFORM set_config('probe.member_role',
        (SELECT r.id FROM org.team_roles r WHERE r.team_id = v_t AND r.preset = 'member')::text, true);
END $$;

CREATE FUNCTION pg_temp.uid(p_username text) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT user_id FROM org.users_public WHERE username = p_username;
$$;
CREATE FUNCTION pg_temp.seat(p_username text) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT m.id FROM org.team_members m
     WHERE m.team_id = current_setting('probe.t')::uuid AND m.user_id = pg_temp.uid(p_username) AND m.status = 'active';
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

CREATE FUNCTION pg_temp.act(p_username text) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claim.sub', pg_temp.uid(p_username)::text, true),
           set_config('request.jwt.claims', pg_temp.step_up_claims(pg_temp.uid(p_username))::text, true);
$$;
CREATE FUNCTION pg_temp.caps(p_username text) RETURNS org.workspace_capability[] LANGUAGE sql STABLE AS $$
    SELECT org.fn_member_capabilities('team', current_setting('probe.t')::uuid, pg_temp.uid(p_username));
$$;
CREATE FUNCTION pg_temp.vault(p_username text) RETURNS finance.vault_capability[] LANGUAGE sql STABLE AS $$
    SELECT COALESCE(capabilities, '{}') FROM finance.vault_permissions
     WHERE wallet_id = current_setting('probe.wallet')::uuid AND member_user_id = pg_temp.uid(p_username);
$$;
-- Run a member patch as p_actor; 'ok', or the refusal's SQLSTATE and message.
CREATE FUNCTION pg_temp.patch(p_actor text, p_target text, p_patch jsonb) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.act(p_actor);
    PERFORM org.update_workspace_member('team', pg_temp.seat(p_target), p_patch);
    RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;
END;
$$;
-- Whether p_actor may bill the team's plan: the subject, or the refusal.
CREATE FUNCTION pg_temp.bill(p_actor text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_temp.act(p_actor);
    RETURN finance.fn_plan_billing_subject('team', current_setting('probe.t')::uuid) ->> 'subject_type';
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;
END;
$$;
CREATE FUNCTION pg_temp.expect(p_label text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %: %', p_label, COALESCE(p_detail, '(no detail)');
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END;
$$;
-- #endregion

-- #region 1. The kind and the presets
DO $$
BEGIN
    PERFORM pg_temp.expect('1a a team renders manage_billing and reserves only it',
        'manage_billing' = ANY (org.fn_kind_capabilities('team'))
        AND org.fn_reserved_capabilities('team') = ARRAY['manage_billing']::org.workspace_capability[]);
    PERFORM pg_temp.expect('1b the owner preset holds it; the admin preset does not',
        'manage_billing' = ANY (org.fn_preset_capabilities('owner', 'team'))
        AND NOT ('manage_billing' = ANY (org.fn_preset_capabilities('admin', 'team'))));
    PERFORM pg_temp.expect('1c the owner bills the plan; the admin, without the grant, does not',
        pg_temp.bill('inesduarte') = 'team' AND pg_temp.bill('lenamueller') LIKE '42501%',
        pg_temp.bill('lenamueller'));
END $$;
-- #endregion

-- #region 2. Granting
DO $$
DECLARE
    v_out text;
BEGIN
    v_out := pg_temp.patch('lenamueller', 'aikotanaka', '{"granted":["manage_billing"],"confirm":"CONFIRM"}');
    PERFORM pg_temp.expect('2a an admin who does not hold it cannot grant it', v_out LIKE '42501%', v_out);

    v_out := pg_temp.patch('inesduarte', 'aikotanaka', '{"granted":["manage_billing"],"confirm":"CONFIRM"}');
    PERFORM pg_temp.expect('2b it never goes to a member seat', v_out LIKE '22023%only to an admin%', v_out);

    v_out := pg_temp.patch('inesduarte', 'lenamueller', '{"granted":["manage_billing"]}');
    v_out := v_out || ' / ' || pg_temp.patch('inesduarte', 'lenamueller', '{"granted":["manage_billing"],"confirm":"confirm"}');
    PERFORM pg_temp.expect('2c the owner''s grant needs the typed CONFIRM',
        v_out LIKE '22023%confirm:%/ 22023%confirm:%', v_out);

    v_out := pg_temp.patch('inesduarte', 'lenamueller', '{"granted":["manage_billing"],"confirm":"CONFIRM"}');
    PERFORM pg_temp.expect('2d the owner grants it to the admin with CONFIRM',
        v_out = 'ok' AND 'manage_billing' = ANY (pg_temp.caps('lenamueller')), v_out);

    PERFORM pg_temp.expect('2e the holder bills the team''s plan', pg_temp.bill('lenamueller') = 'team',
        pg_temp.bill('lenamueller'));

    PERFORM pg_temp.act('lenamueller');
    BEGIN
        PERFORM finance.fn_payout_owner('team', current_setting('probe.t')::uuid);
        v_out := 'ok';
    EXCEPTION WHEN OTHERS THEN
        v_out := SQLSTATE || ' ' || SQLERRM;
    END;
    PERFORM pg_temp.expect('2f it reaches the plan only: no vault billing right, no payout set-up',
        NOT ('manage_billing' = ANY (pg_temp.vault('lenamueller'))) AND v_out LIKE '42501%',
        format('vault %s, payouts %s', pg_temp.vault('lenamueller'), v_out));
END $$;
-- #endregion

-- #region 3. Holding
DO $$
DECLARE
    v_out text;
BEGIN
    -- Holding it is not handing it on: a member seat never takes it, and a fellow admin is refused by
    -- the rank rule before the reserved-rights check.
    v_out := pg_temp.patch('lenamueller', 'aikotanaka', '{"granted":["manage_billing"],"confirm":"CONFIRM"}');
    v_out := v_out || ' / ' || pg_temp.patch('inesduarte', 'aikotanaka', jsonb_build_object('role_id', current_setting('probe.admin_role')));
    v_out := v_out || ' / ' || pg_temp.patch('lenamueller', 'aikotanaka', '{"granted":["manage_billing"],"confirm":"CONFIRM"}');
    PERFORM pg_temp.expect('3a the holder cannot pass it on', v_out LIKE '22023%/ ok / 42501%', v_out);

    PERFORM pg_temp.act('inesduarte');
    BEGIN
        PERFORM org.upsert_workspace_role('team', current_setting('probe.t')::uuid, NULL, 'Probe billing',
            'Carries the billing right.', ARRAY['manage_billing']::org.workspace_capability[], 'member');
        v_out := 'ok';
    EXCEPTION WHEN OTHERS THEN
        v_out := SQLSTATE || ' ' || SQLERRM;
    END;
    PERFORM pg_temp.expect('3b no role carries it, not even at the owner''s hand', v_out LIKE '22023%never a role%', v_out);

    v_out := pg_temp.patch('lenamueller', 'lenamueller', '{"relinquish":["spend_funds"]}');
    v_out := v_out || ' / ' || pg_temp.patch('inesduarte', 'lenamueller', '{"relinquish":["manage_billing"]}');
    PERFORM pg_temp.expect('3c only the holder gives up, and only a reserved right',
        v_out LIKE '22023%/ 42501%', v_out);
    v_out := pg_temp.patch('lenamueller', 'lenamueller', '{"relinquish":["manage_billing"]}');
    PERFORM pg_temp.expect('3d the holder gives it up',
        v_out = 'ok' AND NOT ('manage_billing' = ANY (pg_temp.caps('lenamueller')))
        AND pg_temp.bill('lenamueller') LIKE '42501%', v_out);
    PERFORM pg_temp.expect('3e giving it up is audited as the team''s',
        EXISTS (SELECT 1 FROM security.audit_logs a WHERE a.action = 'team.reserved_relinquished'
                   AND a.entity_table = 'org.team_members' AND a.entity_id = pg_temp.seat('lenamueller')));

    v_out := pg_temp.patch('inesduarte', 'lenamueller', '{"granted":["manage_billing"],"confirm":"CONFIRM"}');
    v_out := v_out || ' / ' || pg_temp.patch('inesduarte', 'lenamueller', jsonb_build_object('role_id', current_setting('probe.member_role')));
    PERFORM pg_temp.expect('3f a demoted admin loses it',
        v_out = 'ok / ok' AND NOT ('manage_billing' = ANY (pg_temp.caps('lenamueller'))), v_out);
END $$;
-- #endregion

-- #region 4. An ownership transfer clears it
DO $$
DECLARE
    v_out text;
BEGIN
    v_out := pg_temp.patch('inesduarte', 'lenamueller', jsonb_build_object('role_id', current_setting('probe.admin_role')));
    v_out := v_out || ' / ' || pg_temp.patch('inesduarte', 'lenamueller', '{"granted":["manage_billing"],"confirm":"CONFIRM"}');
    v_out := v_out || ' / ' || pg_temp.patch('inesduarte', 'aikotanaka', '{"granted":["manage_billing"],"confirm":"CONFIRM"}');
    PERFORM pg_temp.expect('4a fixture: two billing admins', v_out = 'ok / ok / ok', v_out);

    PERFORM pg_temp.act('inesduarte');
    PERFORM org.transfer_workspace_ownership('team', current_setting('probe.t')::uuid, pg_temp.seat('lenamueller'), false);
    PERFORM pg_temp.expect('4b after a transfer no member holds a billing grant',
        NOT EXISTS (SELECT 1 FROM org.team_members m
                     WHERE m.team_id = current_setting('probe.t')::uuid AND m.status = 'active'
                       AND m.granted_capabilities && org.fn_reserved_capabilities('team')),
        (SELECT string_agg(m.granted_capabilities::text, ', ') FROM org.team_members m
          WHERE m.team_id = current_setting('probe.t')::uuid));
    PERFORM pg_temp.expect('4c the new owner bills the plan; the old owner and the other admin do not',
        pg_temp.bill('lenamueller') = 'team' AND pg_temp.bill('inesduarte') LIKE '42501%'
        AND pg_temp.bill('aikotanaka') LIKE '42501%',
        format('%s / %s / %s', pg_temp.bill('lenamueller'), pg_temp.bill('inesduarte'), pg_temp.bill('aikotanaka')));
END $$;
-- #endregion

ROLLBACK;
