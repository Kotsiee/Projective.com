-- =============================================================================================
-- Probe: an archived team holds no money rights and strands no money (IW-M5, ARC1).
--
--   A. Archive is refused while money sits in or is on its way to the team's wallets, each with its
--      `status:` sentence and every blocker in DETAIL, in org.fn_team_archive_blockers' order:
--      `wallet_balance` (a team wallet above 0, in any currency), `pending_funds` (a release still
--      clearing into one: finance.pending_releases `pending` or `on_hold`; an `available` one is not),
--      `pending_payouts` (a withdrawal from one still in flight).
--   B. Archived through org.set_workspace_status, every member holds `view` alone on every team wallet,
--      and every team money door refuses: the money-in doors (card top-up, its replay, a transfer in
--      from a member's own wallet — the contribution — a recurring deposit, the simulator) with 55000
--      `team_not_active: this team is archived — restore it first`, a due recurring run is paused and
--      charged nothing; the money-out doors (spend, distribute, withdraw by transfer and by payout) for
--      want of the right, before any balance is read.
--   C. A restore re-projects every member's rights from the capabilities, exactly as before the
--      archive, and money goes in again.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/team_archive_money.sql
--
-- Fixture (seeded data, adjusted inside the transaction): the seeded team `studiofern` — owner L
-- (holds archive_entity and every money right), member M — with no escrow or assignment, its wallets
-- emptied with triggers off. L's own wallet in the team's currency is the transfer source; a saved card
-- on a Stripe Customer funds L's recurring deposit into the team. A failing check prints `FAIL …` and
-- the run ends in an error.
-- =============================================================================================

BEGIN;

-- @prelude

-- #region Helpers
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);
CREATE TEMP SEQUENCE probe_fails;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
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

-- Act as a user: auth.uid() reads the claims, a deposit run's author swap reads claim.sub.
CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', pg_temp.step_up_claims(p_user)::text, true),
           set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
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

-- Run p_sql as p_actor in a subtransaction that is always rolled back: 'ok', or '<SQLSTATE> <message>'.
CREATE FUNCTION pg_temp.try(p_actor uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_msg text;
BEGIN
    BEGIN
        PERFORM pg_temp.act(p_actor);
        EXECUTE p_sql;
        RAISE EXCEPTION USING ERRCODE = 'PX000', MESSAGE = 'probe_rollback';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    END;
    PERFORM pg_temp.act(NULL);
    RETURN CASE WHEN v_state = 'PX000' THEN 'ok' ELSE v_state || ' ' || v_msg END;
END $$;

CREATE FUNCTION pg_temp.expect_archived(p_label text, p_actor uuid, p_sql text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v text := pg_temp.try(p_actor, p_sql);
BEGIN
    PERFORM pg_temp.check(v = '55000 team_not_active: this team is archived — restore it first',
        p_label, 'expected 55000 team_not_active (archived), got ' || v);
END $$;

CREATE FUNCTION pg_temp.expect_ok(p_label text, p_actor uuid, p_sql text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v text := pg_temp.try(p_actor, p_sql);
BEGIN
    PERFORM pg_temp.check(v = 'ok', p_label, 'expected the door to accept, got ' || v);
END $$;

-- Archive the team as L in a subtransaction that is always rolled back: the refusal, or 'accepted'.
CREATE FUNCTION pg_temp.attempt(OUT state text, OUT message text, OUT detail text) LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        PERFORM pg_temp.act(pg_temp.id('lead'));
        PERFORM org.set_workspace_status('team', pg_temp.id('team'), 'archived');
        RAISE EXCEPTION USING ERRCODE = 'PX000', MESSAGE = 'probe_rollback';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE, message = MESSAGE_TEXT, detail = PG_EXCEPTION_DETAIL;
    END;
    PERFORM pg_temp.act(NULL);
    IF state = 'PX000' THEN
        state := 'accepted';
        message := NULL;
        detail := NULL;
    END IF;
END $$;

-- Every member's projected rights on every team wallet, as one comparable value.
CREATE FUNCTION pg_temp.caps() RETURNS jsonb LANGUAGE sql AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_array(vp.wallet_id, vp.member_user_id,
                    (SELECT array_agg(c ORDER BY c) FROM unnest(vp.capabilities) c))
                    ORDER BY vp.wallet_id, vp.member_user_id), '[]'::jsonb)
      FROM finance.vault_permissions vp
      JOIN finance.wallets w ON w.id = vp.wallet_id
     WHERE w.owner_type = 'team' AND w.owner_id = pg_temp.id('team');
$$;

-- With triggers off: the fixture's money, written straight onto the rows the blockers read.
CREATE FUNCTION pg_temp.set_balance(p_cents bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    SET LOCAL session_replication_role = replica;
    UPDATE finance.wallets SET balance_cents = p_cents WHERE owner_type = 'team' AND owner_id = pg_temp.id('team');
    SET LOCAL session_replication_role = origin;
END $$;

CREATE FUNCTION pg_temp.add_release(p_state finance.fund_state) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    SET LOCAL session_replication_role = replica;
    INSERT INTO finance.pending_releases (escrow_id, wallet_id, reason, amount_cents, currency, available_at,
                                          state, matured_at, hold_dispute_id)
    VALUES (gen_random_uuid(), pg_temp.id('wallet'), 'escrow_release', 1200,
            (SELECT currency FROM finance.wallets WHERE id = pg_temp.id('wallet')), now() + interval '7 days',
            p_state, CASE WHEN p_state = 'available' THEN now() END,
            CASE WHEN p_state = 'on_hold' THEN gen_random_uuid() END);
    SET LOCAL session_replication_role = origin;
END $$;

CREATE FUNCTION pg_temp.add_payout() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    SET LOCAL session_replication_role = replica;
    INSERT INTO finance.payouts (wallet_id, amount_cents, currency, status)
    VALUES (pg_temp.id('wallet'), 1300, (SELECT currency FROM finance.wallets WHERE id = pg_temp.id('wallet')), 'pending');
    SET LOCAL session_replication_role = origin;
END $$;

CREATE FUNCTION pg_temp.blocked(p_label text, p_codes text[], p_sentence text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    a record;
    v_listed text[] := ARRAY(SELECT b ->> 'code' FROM jsonb_array_elements(org.fn_team_archive_blockers(pg_temp.id('team'))) b);
BEGIN
    SELECT * INTO a FROM pg_temp.attempt();
    PERFORM pg_temp.check(v_listed = p_codes, p_label || ': listed',
        format('fn_team_archive_blockers listed %s', v_listed));
    PERFORM pg_temp.check(a.state = '55000' AND a.message = p_sentence, p_label || ': the door refuses with its sentence',
        format('refused %s "%s"', a.state, a.message));
    PERFORM pg_temp.check(
        ARRAY(SELECT b ->> 'code' FROM jsonb_array_elements(COALESCE(NULLIF(a.detail, ''), '{}')::jsonb -> 'blockers') b) = p_codes,
        p_label || ': every blocker in DETAIL', format('DETAIL %s', a.detail));
END $$;
-- #endregion

-- #region Fixture
DO $$
DECLARE
    v_team uuid;
    v_lead uuid;
    v_member uuid;
    v_wallet uuid;
BEGIN
    SELECT t.id, t.owner_user_id INTO v_team, v_lead FROM org.teams t WHERE t.slug = 'studiofern';
    SELECT m.user_id INTO v_member FROM org.team_members m
     WHERE m.team_id = v_team AND m.status = 'active' AND m.user_id <> v_lead
     ORDER BY m.user_id LIMIT 1;
    SELECT w.id INTO v_wallet FROM finance.wallets w
     WHERE w.owner_type = 'team' AND w.owner_id = v_team ORDER BY w.created_at, w.id LIMIT 1;
    IF v_team IS NULL OR v_member IS NULL OR v_wallet IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture (team %, member %, wallet %) — deno task db:reset', v_team, v_member, v_wallet;
    END IF;
    IF EXISTS (SELECT 1 FROM finance.escrows e WHERE e.status = 'held' AND e.payee_type = 'team' AND e.payee_id = v_team)
        OR EXISTS (SELECT 1 FROM projects.stage_assignments sa WHERE sa.team_id = v_team) THEN
        RAISE EXCEPTION 'FAIL fixture: studiofern holds an escrow or an assignment, so it cannot archive';
    END IF;
    IF EXISTS (SELECT 1 FROM finance.pending_releases pr JOIN finance.wallets w ON w.id = pr.wallet_id
                WHERE w.owner_type = 'team' AND w.owner_id = v_team AND pr.state <> 'available')
        OR EXISTS (SELECT 1 FROM finance.payouts po JOIN finance.wallets w ON w.id = po.wallet_id
                    WHERE w.owner_type = 'team' AND w.owner_id = v_team AND po.status = 'pending') THEN
        RAISE EXCEPTION 'FAIL fixture: studiofern already has money clearing in or a withdrawal in flight';
    END IF;
    INSERT INTO probe_ids VALUES ('team', v_team), ('lead', v_lead), ('member', v_member), ('wallet', v_wallet);
END $$;

INSERT INTO probe_ids VALUES
    ('personal', finance.fn_ensure_wallet('freelancer', pg_temp.id('lead'),
                    (SELECT currency FROM finance.wallets WHERE id = pg_temp.id('wallet'))));
SELECT finance.fn_wallet_credit(pg_temp.id('lead'), 'freelancer', w.currency, 50000, 'topup', NULL, NULL)
  FROM finance.wallets w WHERE w.id = pg_temp.id('personal');

INSERT INTO finance.payment_methods (owner_type, owner_id, method_role, external_ref, brand, last4)
VALUES ('user', pg_temp.id('lead'), 'funding', 'pm_probe_arc1', 'visa', '4242');
INSERT INTO probe_ids VALUES ('card', (SELECT id FROM finance.payment_methods WHERE external_ref = 'pm_probe_arc1'));
INSERT INTO finance.processor_customers (owner_type, owner_id, customer_ref)
VALUES ('user', pg_temp.id('lead'), 'cus_probe_arc1')
ON CONFLICT (provider, owner_type, owner_id) DO NOTHING;
-- A weekly rule into the team wallet that fell due a minute ago, stamped as the door would.
INSERT INTO finance.deposit_rules (wallet_id, source_method_id, amount_cents, currency, interval, next_run_at, created_by)
SELECT w.id, pg_temp.id('card'), 2500, w.currency, 'weekly', now() - interval '1 minute', pg_temp.id('lead')
  FROM finance.wallets w WHERE w.id = pg_temp.id('wallet');
UPDATE finance.deposit_rules SET created_by = pg_temp.id('lead')
 WHERE wallet_id = pg_temp.id('wallet') AND created_by IS NULL;
INSERT INTO probe_ids VALUES
    ('rule', (SELECT id FROM finance.deposit_rules WHERE wallet_id = pg_temp.id('wallet') ORDER BY created_at LIMIT 1));

-- The developer simulator is fail-closed; switched on for this transaction only.
UPDATE security.platform_params SET value = to_jsonb(true) WHERE key = 'finance_simulation_enabled';

-- Every right the workspace capabilities project today, kept to compare the restore against.
CREATE TEMP TABLE probe_caps AS SELECT pg_temp.caps() AS before;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM probe_ids WHERE id IS NULL) THEN
        RAISE EXCEPTION 'fixture missing: %', (SELECT string_agg(k, ', ') FROM probe_ids WHERE id IS NULL);
    END IF;
    IF NOT finance.fn_has_vault_capability(pg_temp.id('wallet'), pg_temp.id('lead'), 'add_funds')
       OR NOT finance.fn_has_vault_capability(pg_temp.id('wallet'), pg_temp.id('lead'), 'withdraw') THEN
        RAISE EXCEPTION 'fixture: studiofern''s owner should hold add_funds and withdraw before the archive';
    END IF;
END $$;

-- The SQL of each money door, against the team wallet. Each amount clears its door's minimum (a card
-- payment 25.00 USD, a withdrawal 65.00 USD), so what decides is the team's status or the missing right.
CREATE FUNCTION pg_temp.sql_begin(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT finance.begin_card_payment(%L, %L::uuid, NULL, NULL, 2500, %L, %L)',
                  'wallet_topup', pg_temp.id('wallet'), (SELECT currency FROM finance.wallets WHERE id = pg_temp.id('wallet')), p_key);
$$;
CREATE FUNCTION pg_temp.sql_transfer_in(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT finance.transfer_funds(%L::uuid, %L::uuid, 700, %L, %L)',
                  pg_temp.id('personal'), pg_temp.id('wallet'), 'probe', p_key);
$$;
CREATE FUNCTION pg_temp.sql_transfer_out(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT finance.transfer_funds(%L::uuid, %L::uuid, 700, %L, %L)',
                  pg_temp.id('wallet'), pg_temp.id('personal'), 'probe', p_key);
$$;
CREATE FUNCTION pg_temp.sql_rule() RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT finance.create_deposit_rule(%L::uuid, 2500, %L, %L::finance.deposit_interval, %L::uuid)',
                  pg_temp.id('wallet'), (SELECT currency FROM finance.wallets WHERE id = pg_temp.id('wallet')),
                  'monthly', pg_temp.id('card'));
$$;
CREATE FUNCTION pg_temp.sql_simulate() RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT finance.simulate_wallet_transaction(NULL, %L::uuid, 900, %L, %L)',
                  pg_temp.id('wallet'), (SELECT currency FROM finance.wallets WHERE id = pg_temp.id('wallet')), 'top_up');
$$;
CREATE FUNCTION pg_temp.sql_distribute(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT finance.distribute_vault(%L::uuid, 1000, %L)', pg_temp.id('wallet'), p_key);
$$;
CREATE FUNCTION pg_temp.sql_payout(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT finance.begin_payout(%L::uuid, 7000, %L, false, %L)',
                  pg_temp.id('wallet'), (SELECT currency FROM finance.wallets WHERE id = pg_temp.id('wallet')), p_key);
$$;
-- #endregion

-- #region A. Money in or on its way to the team's wallets refuses the archive
SELECT pg_temp.blocked('A1 a team wallet holding money', ARRAY['wallet_balance'],
    'status: the team wallet still holds money — distribute or withdraw it first');

SELECT pg_temp.set_balance(0);
DO $$
DECLARE
    a record;
BEGIN
    PERFORM pg_temp.check(org.fn_team_archive_blockers(pg_temp.id('team')) = '[]'::jsonb,
        'A2 emptied, nothing blocks', format('listed %s', org.fn_team_archive_blockers(pg_temp.id('team'))));
    SELECT * INTO a FROM pg_temp.attempt();
    PERFORM pg_temp.check(a.state = 'accepted', 'A2 … and the archive would go through', format('refused %s "%s"', a.state, a.message));
END $$;

SAVEPOINT s_pending;
SELECT pg_temp.add_release('pending');
SELECT pg_temp.blocked('A3 a release still clearing into the team wallet', ARRAY['pending_funds'],
    'status: money is still clearing into the team wallet — let it clear, then move it out first');
ROLLBACK TO SAVEPOINT s_pending;

SAVEPOINT s_on_hold;
SELECT pg_temp.add_release('on_hold');
SELECT pg_temp.blocked('A4 a release frozen by a dispute', ARRAY['pending_funds'],
    'status: money is still clearing into the team wallet — let it clear, then move it out first');
ROLLBACK TO SAVEPOINT s_on_hold;

SAVEPOINT s_available;
SELECT pg_temp.add_release('available');
SELECT pg_temp.check(org.fn_team_archive_blockers(pg_temp.id('team')) = '[]'::jsonb,
    'A5 a release that has matured blocks nothing', format('listed %s', org.fn_team_archive_blockers(pg_temp.id('team'))));
ROLLBACK TO SAVEPOINT s_available;

SAVEPOINT s_payout;
SELECT pg_temp.add_payout();
SELECT pg_temp.blocked('A6 a withdrawal still in flight', ARRAY['pending_payouts'],
    'status: a withdrawal from the team wallet is still in flight — let it settle first');
ROLLBACK TO SAVEPOINT s_payout;

SAVEPOINT s_all;
SELECT pg_temp.set_balance(500);
SELECT pg_temp.add_release('pending');
SELECT pg_temp.add_payout();
SELECT pg_temp.blocked('A7 all three, in order', ARRAY['wallet_balance', 'pending_funds', 'pending_payouts'],
    'status: the team wallet still holds money — distribute or withdraw it first');
ROLLBACK TO SAVEPOINT s_all;

-- A kept card top-up attempt, begun while the team is active, for B to replay.
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.id('lead'));
    EXECUTE pg_temp.sql_begin('probe-arc1-replay');
    PERFORM pg_temp.act(NULL);
END $$;
-- #endregion

-- #region B. Archived: `view` only, and every team money door refuses
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.id('lead'));
    PERFORM org.set_workspace_status('team', pg_temp.id('team'), 'archived');
    PERFORM pg_temp.act(NULL);
END $$;

SELECT pg_temp.check(
    NOT EXISTS (
        SELECT 1 FROM finance.vault_permissions vp
          JOIN finance.wallets w ON w.id = vp.wallet_id
          JOIN org.team_members m ON m.team_id = w.owner_id AND m.user_id = vp.member_user_id AND m.status = 'active'
         WHERE w.owner_type = 'team' AND w.owner_id = pg_temp.id('team')
           AND vp.capabilities <> ARRAY['view']::finance.vault_capability[])
    AND EXISTS (
        SELECT 1 FROM finance.vault_permissions vp
         WHERE vp.wallet_id = pg_temp.id('wallet') AND vp.member_user_id = pg_temp.id('member')
           AND vp.capabilities = ARRAY['view']::finance.vault_capability[]),
    'B1 every active member holds view alone on every team wallet', format('rights %s', pg_temp.caps()));
SELECT pg_temp.check(
    finance.fn_has_vault_capability(pg_temp.id('wallet'), pg_temp.id('lead'), 'view')
    AND NOT finance.fn_has_vault_capability(pg_temp.id('wallet'), pg_temp.id('lead'), 'add_funds')
    AND NOT finance.fn_has_vault_capability(pg_temp.id('wallet'), pg_temp.id('lead'), 'spend')
    AND NOT finance.fn_has_vault_capability(pg_temp.id('wallet'), pg_temp.id('lead'), 'distribute')
    AND NOT finance.fn_has_vault_capability(pg_temp.id('wallet'), pg_temp.id('lead'), 'withdraw'),
    'B2 the owner keeps view, and manage_members no longer implies the rest', format('rights %s', pg_temp.caps()));

SELECT pg_temp.expect_archived('B3 card top-up refused at begin', pg_temp.id('lead'), pg_temp.sql_begin('probe-arc1-archived-begin'));
SELECT pg_temp.expect_archived('B4 a replayed, still-payable top-up attempt is refused', pg_temp.id('lead'), pg_temp.sql_begin('probe-arc1-replay'));
SELECT pg_temp.expect_archived('B5 a contribution from the owner''s own wallet is refused', pg_temp.id('lead'), pg_temp.sql_transfer_in('probe-arc1-in'));
SELECT pg_temp.expect_archived('B6 a recurring deposit is refused', pg_temp.id('lead'), pg_temp.sql_rule());
SELECT pg_temp.expect_archived('B7 a simulated top-up is refused', pg_temp.id('lead'), pg_temp.sql_simulate());
SELECT pg_temp.check(
    (SELECT t.refusal = 'Paused: this team is archived — restore it before money is added again.'
            AND t.customer_ref IS NULL AND t.payment_method_ref IS NULL
       FROM finance.fn_deposit_charge_target((SELECT r FROM finance.deposit_rules r WHERE r.id = pg_temp.id('rule'))) t),
    'B8 a due deposit run is not charged',
    (SELECT format('answered %s', to_jsonb(t))
       FROM finance.fn_deposit_charge_target((SELECT r FROM finance.deposit_rules r WHERE r.id = pg_temp.id('rule'))) t));

SAVEPOINT s_claim;
DO $$
DECLARE
    v_claim jsonb := finance.claim_due_deposit_rules(500);
    v_rule finance.deposit_rules;
BEGIN
    SELECT * INTO v_rule FROM finance.deposit_rules WHERE id = pg_temp.id('rule');
    PERFORM pg_temp.check(
        NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_claim) e WHERE e ->> 'rule_id' = pg_temp.id('rule')::text)
        AND NOT EXISTS (SELECT 1 FROM finance.inbound_payments p WHERE p.deposit_rule_id = pg_temp.id('rule'))
        AND NOT v_rule.active AND v_rule.last_error LIKE 'Paused: this team is archived%',
        'B9 the scheduler pauses the rule and charges nothing',
        format('active %s, last_error %s', v_rule.active, v_rule.last_error));
END $$;
ROLLBACK TO SAVEPOINT s_claim;

-- Money out: even with money in the wallet (written straight onto the row), nobody may move it.
SAVEPOINT s_out;
SELECT pg_temp.set_balance(10000);
SELECT pg_temp.check(
    pg_temp.try(pg_temp.id('lead'), pg_temp.sql_transfer_out('probe-arc1-out')) = '42501 You can''t move money out of that wallet',
    'B10 a transfer out (withdraw) is refused for want of the right',
    pg_temp.try(pg_temp.id('lead'), pg_temp.sql_transfer_out('probe-arc1-out')));
SELECT pg_temp.check(
    pg_temp.try(pg_temp.id('lead'), pg_temp.sql_distribute('probe-arc1-dist')) = '42501 Only a member who may distribute can pay out this vault',
    'B11 a distribution is refused for want of the right',
    pg_temp.try(pg_temp.id('lead'), pg_temp.sql_distribute('probe-arc1-dist')));
SELECT pg_temp.check(
    pg_temp.try(pg_temp.id('lead'), pg_temp.sql_payout('probe-arc1-payout')) = '42501 auth: you can''t withdraw from this wallet',
    'B12 a payout is refused for want of the right',
    pg_temp.try(pg_temp.id('lead'), pg_temp.sql_payout('probe-arc1-payout')));
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.id('lead'));
    PERFORM pg_temp.check(NOT finance.fn_can_move_wallet_funds(pg_temp.id('wallet')),
        'B13 nobody may spend from it (finance.fn_can_move_wallet_funds)', 'the owner may still spend');
    PERFORM pg_temp.act(pg_temp.id('member'));
    PERFORM pg_temp.check(NOT finance.fn_can_move_wallet_funds(pg_temp.id('wallet')),
        'B13 … nor a member', 'a member may still spend');
    PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK TO SAVEPOINT s_out;

-- A member row written while archived is re-projected by the backstop trigger, still to view alone:
-- the member's vault row is first widened by hand, then the write puts it back.
SAVEPOINT s_backstop;
UPDATE finance.vault_permissions SET capabilities = ARRAY['view', 'spend', 'withdraw']::finance.vault_capability[]
 WHERE wallet_id = pg_temp.id('wallet') AND member_user_id = pg_temp.id('member');
UPDATE org.team_members SET granted_capabilities = granted_capabilities
 WHERE team_id = pg_temp.id('team') AND user_id = pg_temp.id('member');
SELECT pg_temp.check(
    (SELECT vp.capabilities FROM finance.vault_permissions vp
      WHERE vp.wallet_id = pg_temp.id('wallet') AND vp.member_user_id = pg_temp.id('member'))
      = ARRAY['view']::finance.vault_capability[],
    'B14 a member row written while archived still projects to view', format('rights %s', pg_temp.caps()));
ROLLBACK TO SAVEPOINT s_backstop;
-- #endregion

-- #region C. A restore gives the rights back and money goes in again
DO $$
BEGIN
    PERFORM pg_temp.act(pg_temp.id('lead'));
    PERFORM org.set_workspace_status('team', pg_temp.id('team'), 'restore');
    PERFORM pg_temp.act(NULL);
END $$;
SELECT pg_temp.check(pg_temp.caps() = (SELECT before FROM probe_caps),
    'C1 every member''s rights are re-projected exactly as before the archive',
    format('before %s, after %s', (SELECT before FROM probe_caps), pg_temp.caps()));
SELECT pg_temp.expect_ok('C2 a card top-up begins again', pg_temp.id('lead'), pg_temp.sql_begin('probe-arc1-restored-begin'));
SELECT pg_temp.expect_ok('C3 a contribution lands again', pg_temp.id('lead'), pg_temp.sql_transfer_in('probe-arc1-restored-in'));
SELECT pg_temp.check(
    (SELECT t.refusal IS NULL AND t.payment_method_ref = 'pm_probe_arc1'
       FROM finance.fn_deposit_charge_target((SELECT r FROM finance.deposit_rules r WHERE r.id = pg_temp.id('rule'))) t),
    'C4 a due deposit run is charged again',
    (SELECT format('answered %s', to_jsonb(t))
       FROM finance.fn_deposit_charge_target((SELECT r FROM finance.deposit_rules r WHERE r.id = pg_temp.id('rule'))) t));
-- #endregion

DO $$
DECLARE
    v_fails bigint;
BEGIN
    SELECT CASE WHEN is_called THEN last_value ELSE 0 END INTO v_fails FROM probe_fails;
    IF v_fails > 0 THEN
        RAISE EXCEPTION 'team_archive_money: % check(s) failed', v_fails;
    END IF;
    RAISE NOTICE 'team_archive_money: every check passed';
END $$;

ROLLBACK;
