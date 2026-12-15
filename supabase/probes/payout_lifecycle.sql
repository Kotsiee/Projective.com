-- =============================================================================================
-- Probe: the withdrawal lifecycle after the Stripe Transfer (Decision #202) — the minimum
-- withdrawal (£50 or its currency's own, no fee, and waived for the last of a closing account's balance,
-- Decision #764), a validated and recorded destination, `transfer.reversed` (finance.record_transfer_reversed),
-- connected-account `payout.paid` / `payout.failed` (finance.record_bank_payout), who a team account's
-- bank failure tells (FBP SV8) and the stale-pending sweep's claim (finance.fn_claim_stale_payouts).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/payout_lifecycle.sql
--
-- A check that does not hold raises `FAIL …` and aborts the run (non-zero exit under ON_ERROR_STOP).
-- A clean run prints only PASS notices. Fixtures come from the seed (deno task db:reset).
-- =============================================================================================

BEGIN;
-- The pg_temp helpers below run as anon and authenticated, and 00002500 gives a new function no PUBLIC
-- EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers + fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', p_what; END IF;
    RAISE NOTICE 'PASS %', p_what;
END $$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key);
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

CREATE FUNCTION pg_temp.act(p_uid text) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', p_uid, true),
           pg_catalog.set_config('request.jwt.claims', pg_temp.step_up_claims(NULLIF(p_uid, '')::uuid)::text, true);
$$;

CREATE FUNCTION pg_temp.bal() RETURNS bigint LANGUAGE sql AS $$
    SELECT balance_cents FROM finance.wallets WHERE id = pg_temp.s('wallet')::uuid;
$$;

CREATE FUNCTION pg_temp.payout(p_id text) RETURNS finance.payouts LANGUAGE sql AS $$
    SELECT * FROM finance.payouts WHERE id = p_id::uuid;
$$;

-- Begin a withdrawal as the fixture freelancer; answers `ok:<payout id>` or `refused:<message>`.
CREATE FUNCTION pg_temp.withdraw(p_amount bigint, p_key text, p_destination uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
    v := finance.begin_payout(
        pg_temp.s('wallet')::uuid, p_amount, pg_temp.s('currency'), false, p_key, p_destination
    );
    RETURN 'ok:' || (v ->> 'id');
EXCEPTION WHEN OTHERS THEN
    RETURN 'refused:' || SQLERRM;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.withdraw(bigint, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.s(text) TO authenticated;

-- An adult freelancer with a freelancer wallet, made payout-ready with a verified Connect account and
-- an active payout method; a second person's method is the foreign destination.
DO $$
DECLARE r record; v_method text;
BEGIN
    SELECT w.id AS wallet, w.owner_id AS payee, pg_catalog.upper(w.currency) AS currency
      INTO r
      FROM finance.wallets w
      JOIN org.freelancer_profiles fp ON fp.user_id = w.owner_id
     WHERE w.owner_type = 'freelancer' AND NOT org.fn_is_minor(w.owner_id)
     ORDER BY w.id LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FAIL fixtures: no adult freelancer wallet (run deno task db:reset)';
    END IF;

    PERFORM pg_catalog.set_config('probe.wallet', r.wallet::text, true);
    PERFORM pg_catalog.set_config('probe.payee', r.payee::text, true);
    PERFORM pg_catalog.set_config('probe.currency', r.currency, true);
    PERFORM pg_catalog.set_config('probe.acct', 'acct_probe' || pg_catalog.substr(pg_catalog.md5(r.payee::text), 1, 12), true);
    PERFORM pg_catalog.set_config('probe.min', finance.fn_min_withdrawal_minor(r.currency)::text, true);

    UPDATE org.freelancer_profiles SET kyc_status = 'verified', payout_ready = true WHERE user_id = r.payee;
    DELETE FROM finance.payout_accounts WHERE owner_id = r.payee;
    INSERT INTO finance.payout_accounts (owner_type, owner_id, provider, account_id, status)
    VALUES ('freelancer', r.payee, 'stripe', pg_temp.s('acct'), 'verified');

    INSERT INTO finance.payment_methods (owner_type, owner_id, method_role, provider, external_ref, label, status)
    VALUES ('freelancer', r.payee, 'payout', 'stripe', 'ba_probe_own', 'Probe bank', 'active')
    RETURNING id::text INTO STRICT v_method;
    PERFORM pg_catalog.set_config('probe.method_own', v_method, true);
    INSERT INTO finance.payment_methods (owner_type, owner_id, method_role, provider, external_ref, label, status)
    VALUES ('freelancer', r.payee, 'payout', 'stripe', 'ba_probe_old', 'Closed bank', 'inactive')
    RETURNING id::text INTO STRICT v_method;
    PERFORM pg_catalog.set_config('probe.method_inactive', v_method, true);
    INSERT INTO finance.payment_methods (owner_type, owner_id, method_role, provider, external_ref, label, status)
    SELECT 'freelancer', fp.user_id, 'payout', 'stripe', 'ba_probe_foreign', 'Someone else', 'active'
      FROM org.freelancer_profiles fp WHERE fp.user_id <> r.payee ORDER BY fp.user_id LIMIT 1
    RETURNING id::text INTO STRICT v_method;
    PERFORM pg_catalog.set_config('probe.method_foreign', v_method, true);

    PERFORM finance.fn_wallet_credit(r.payee, 'freelancer', (SELECT currency FROM finance.wallets WHERE id = r.wallet),
        200000, 'topup', 'probe', NULL);
    RAISE NOTICE 'fixture wallet=% payee=% currency=% min=%', r.wallet, r.payee, r.currency, pg_temp.s('min');
END $$;

SELECT pg_temp.ok(pg_temp.s('min')::bigint > 0, 'min_withdrawal_minor is seeded for the fixture currency');
SELECT pg_temp.ok(finance.fn_min_withdrawal_minor('GBP') = 5000 AND finance.fn_min_withdrawal_minor('EUR') = 6000
    AND finance.fn_min_withdrawal_minor('USD') = 6500, 'the minimum withdrawal is £50, €60 or $65');
-- #endregion

-- #region 1. begin_payout: the minimum and the destination
SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.out', pg_temp.withdraw(pg_temp.s('min')::bigint - 1, 'probe-payout-below-min', NULL), true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') LIKE 'refused:amountMinor:%smallest withdrawal%', 'a withdrawal below the minimum is refused: ' || pg_temp.s('out'));

SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.out', pg_temp.withdraw(10000, 'probe-payout-foreign', pg_temp.s('method_foreign')::uuid), true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') LIKE 'refused:destinationId:%', 'another person''s payout method is refused: ' || pg_temp.s('out'));

SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.out', pg_temp.withdraw(10000, 'probe-payout-inactive', pg_temp.s('method_inactive')::uuid), true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') LIKE 'refused:destinationId:%', 'an inactive payout method is refused: ' || pg_temp.s('out'));
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM finance.payouts WHERE wallet_id = pg_temp.s('wallet')::uuid AND status = 'pending'),
    'a refused withdrawal leaves no payout behind');

SELECT pg_catalog.set_config('probe.b0', pg_temp.bal()::text, true);
SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.out', pg_temp.withdraw(10000, 'probe-payout-one', pg_temp.s('method_own')::uuid), true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') LIKE 'ok:%', 'the caller''s own active payout method is accepted: ' || pg_temp.s('out'));
SELECT pg_catalog.set_config('probe.p1', pg_catalog.substr(pg_temp.s('out'), 4), true);
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('p1'))).destination_method_id = pg_temp.s('method_own')::uuid,
    'the payout records the chosen destination');
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('p1'))).destination_account = pg_temp.s('acct'),
    'the payout records the connected account it is sent to');
SELECT pg_temp.ok(pg_temp.bal() = pg_temp.s('b0')::bigint - 10000, 'the wallet is debited once, by the amount and no fee');

SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.out', pg_temp.withdraw(10000, 'probe-payout-one', NULL), true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') LIKE 'refused:idempotencyKey:%',
    'the attempt key binds the destination: the same key with another destination is refused');
-- #endregion

-- #region 1b. The minimum is inclusive, and a closing account takes out the whole of what is left below it
SAVEPOINT s_min;
SELECT pg_catalog.set_config('probe.bm', pg_temp.bal()::text, true);
SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.out', pg_temp.withdraw(pg_temp.s('min')::bigint, 'probe-payout-at-min', NULL), true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') LIKE 'ok:%' AND pg_temp.bal() = pg_temp.s('bm')::bigint - pg_temp.s('min')::bigint,
    'exactly the minimum is withdrawn, and only it leaves the wallet: ' || pg_temp.s('out'));

-- Down to 1,000 minor units, which is below the minimum in every listed currency.
SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.out', pg_temp.withdraw(
    pg_temp.s('bm')::bigint - pg_temp.s('min')::bigint - 1000, 'probe-payout-drain', NULL), true);
SELECT pg_catalog.set_config('probe.out2', pg_temp.withdraw(1000, 'probe-payout-last-open', NULL), true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') LIKE 'ok:%' AND pg_temp.bal() = 1000
    AND pg_temp.s('out2') LIKE 'refused:amountMinor:%smallest withdrawal%',
    'an open account keeps a balance below the minimum: ' || pg_temp.s('out2'));

INSERT INTO org.deletion_requests (user_id, scope, scheduled_for)
VALUES (pg_temp.s('payee')::uuid, 'account', pg_catalog.now() + interval '30 days');
SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.out', pg_temp.withdraw(999, 'probe-payout-part-closing', NULL), true);
SELECT pg_catalog.set_config('probe.out2', pg_temp.withdraw(1000, 'probe-payout-last-closing', NULL), true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') LIKE 'refused:amountMinor:%smallest withdrawal%',
    'a closing account still cannot take part of it: ' || pg_temp.s('out'));
SELECT pg_temp.ok(pg_temp.s('out2') LIKE 'ok:%' AND pg_temp.bal() = 0,
    'a closing account withdraws the whole of what is left, with no fee: ' || pg_temp.s('out2'));
ROLLBACK TO SAVEPOINT s_min;

SAVEPOINT s_min_cancelled;
INSERT INTO org.deletion_requests (user_id, scope, status, scheduled_for, cancelled_at)
VALUES (pg_temp.s('payee')::uuid, 'account', 'cancelled', pg_catalog.now() + interval '30 days', pg_catalog.now());
SELECT pg_temp.ok(NOT finance.fn_wallet_closing(w), 'a closure that was cancelled waives nothing')
  FROM finance.wallets w WHERE w.id = pg_temp.s('wallet')::uuid;
ROLLBACK TO SAVEPOINT s_min_cancelled;
-- #endregion

-- #region 2. transfer.reversed — idempotent by value, partial then full
SET LOCAL ROLE service_role;
SELECT finance.complete_payout(pg_temp.s('p1')::uuid, 'tr_probe_one');
SELECT pg_catalog.set_config('probe.out', finance.record_transfer_reversed('evt_probe_rev_1', 'tr_probe_one',
    pg_temp.s('acct'), 10000, 4000, pg_temp.s('currency'), pg_temp.s('p1')::uuid, false) ->> 'outcome', true);
SELECT pg_catalog.set_config('probe.out2', finance.record_transfer_reversed('evt_probe_rev_1', 'tr_probe_one',
    pg_temp.s('acct'), 10000, 4000, pg_temp.s('currency'), pg_temp.s('p1')::uuid, false) ->> 'outcome', true);
SELECT pg_catalog.set_config('probe.out3', finance.record_transfer_reversed('evt_probe_rev_dup', 'tr_probe_one',
    pg_temp.s('acct'), 10000, 4000, pg_temp.s('currency'), pg_temp.s('p1')::uuid, false) ->> 'outcome', true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') = 'applied' AND pg_temp.s('out2') = 'replayed',
    'transfer.reversed: applied, then replayed by event id');
SELECT pg_temp.ok(pg_temp.bal() = pg_temp.s('b0')::bigint - 6000,
    'a partial reversal credits only the reversed amount, once (a second event at the same total credits nothing)');
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('p1'))).status = 'paid' AND (pg_temp.payout(pg_temp.s('p1'))).reversed_cents = 4000,
    'a partially reversed payout stays paid with reversed_cents');

SET LOCAL ROLE service_role;
SELECT finance.record_transfer_reversed('evt_probe_rev_2', 'tr_probe_one',
    pg_temp.s('acct'), 10000, 10000, pg_temp.s('currency'), pg_temp.s('p1')::uuid, false);
SELECT finance.record_transfer_reversed('evt_probe_rev_stale', 'tr_probe_one',
    pg_temp.s('acct'), 10000, 4000, pg_temp.s('currency'), pg_temp.s('p1')::uuid, false);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.bal() = pg_temp.s('b0')::bigint, 'a full reversal returns the whole amount, and a late lower total credits nothing');
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('p1'))).status = 'reversed', 'a fully reversed payout is reversed');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM comms.notifications WHERE user_id = pg_temp.s('payee')::uuid
    AND type = 'payout.reversed' AND entity_id = pg_temp.s('p1')::uuid), 'the owner is told the payout came back');

SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('probe.out', finance.record_transfer_reversed('evt_probe_rev_wrong', 'tr_probe_other',
    pg_temp.s('acct'), 10000, 10000, pg_temp.s('currency'), pg_temp.s('p1')::uuid, false) ->> 'outcome', true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') = 'unmatched', 'a reversal of a different transfer than the payout''s is unmatched');
-- #endregion

-- #region 3. Connected-account payout.failed / payout.paid
SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.p2', pg_catalog.substr(pg_temp.withdraw(8000, 'probe-payout-two', NULL), 4), true);
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT finance.complete_payout(pg_temp.s('p2')::uuid, 'tr_probe_two');
SELECT pg_catalog.set_config('probe.out', finance.record_bank_payout('evt_probe_po_failed', 'payout.failed',
    pg_temp.s('acct'), 'po_probe_1', 'failed', 'account_closed', ARRAY['tr_probe_two'], ARRAY[]::text[], false) ->> 'outcome', true);
SELECT finance.record_bank_payout('evt_probe_po_paid_late', 'payout.paid',
    pg_temp.s('acct'), 'po_probe_1', 'paid', NULL, ARRAY['tr_probe_two'], ARRAY[]::text[], false);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') = 'applied', 'payout.failed for a connected account is applied');
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('p2'))).bank_status = 'failed'
    AND (pg_temp.payout(pg_temp.s('p2'))).bank_failure_code = 'account_closed'
    AND (pg_temp.payout(pg_temp.s('p2'))).status = 'paid',
    'the bank failure is recorded beside a still-paid payout (the money sits in the connected account)');
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM comms.notifications WHERE user_id = pg_temp.s('payee')::uuid
    AND type = 'payout.failed'), 'the owner is told the bank payout failed');
SELECT pg_temp.ok((SELECT pg_catalog.bool_and(action_url = '/settings/verification#payouts') FROM comms.notifications
        WHERE user_id = pg_temp.s('payee')::uuid AND type = 'payout.failed' AND entity_id = pg_temp.s('p2')::uuid),
    'a person''s bank failure links to the payout details in Settings, not the wallet''s Upcoming list');
SELECT pg_temp.ok(pg_temp.bal() = pg_temp.s('b0')::bigint - 8000, 'a bank failure moves nothing in the ledger');

SET LOCAL ROLE service_role;
SELECT finance.record_bank_payout('evt_probe_po_repaid', 'payout.paid',
    pg_temp.s('acct'), 'po_probe_2', 'paid', NULL, ARRAY[]::text[], ARRAY['po_probe_1'], false);
SELECT pg_catalog.set_config('probe.out', finance.record_bank_payout('evt_probe_po_unknown', 'payout.paid',
    'acct_probe_nobody', 'po_probe_9', 'paid', NULL, ARRAY[]::text[], ARRAY[]::text[], false) ->> 'outcome', true);
RESET ROLE;
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('p2'))).bank_status = 'paid'
    AND (pg_temp.payout(pg_temp.s('p2'))).bank_payout_ref = 'po_probe_2',
    'a later payout that re-pays the failed one marks it paid');
SELECT pg_temp.ok(pg_temp.s('out') = 'unmatched', 'a payout for an account Projective does not know is unmatched');
-- #endregion

-- #region 3b. Stripe refused the Transfer: fail_payout returns the money and tells the owner once
SELECT pg_catalog.set_config('probe.b1', pg_temp.bal()::text, true);
SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.p5', pg_catalog.substr(pg_temp.withdraw(7500, 'probe-payout-refused', NULL), 4), true);
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT finance.fail_payout(pg_temp.s('p5')::uuid, 'account_invalid');
SELECT pg_catalog.set_config('probe.out', finance.fail_payout(pg_temp.s('p5')::uuid, 'account_invalid') ->> 'replayed', true);
RESET ROLE;
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('p5'))).status = 'failed' AND pg_temp.s('out') = 'true',
    'a refused withdrawal fails, and a second fail_payout is a replay');
SELECT pg_temp.ok(pg_temp.bal() = pg_temp.s('b1')::bigint, 'the refused withdrawal is credited back to the wallet, once');
SELECT pg_temp.ok((SELECT pg_catalog.count(*) = 1 FROM comms.notifications WHERE user_id = pg_temp.s('payee')::uuid
        AND type = 'payout.failed' AND entity_id = pg_temp.s('p5')::uuid
        AND (payload ->> 'amount_cents')::bigint = 7500),
    'the owner is told the withdrawal could not be sent, once, with its amount');
-- #endregion

-- #region 3c. A team account's bank failure tells its owner and every member who may withdraw, once (FBP SV8)
-- A seeded team with two active members besides its owner: one is granted `withdraw_funds` (projected
-- onto the vault by the membership trigger), the other has it revoked; a person who is not a member
-- keeps a stale vault row that still names `withdraw`, which authorises nothing.
DO $$
DECLARE r record; v_withdrawer uuid; v_plain uuid; v_stranger uuid; v_payout text;
BEGIN
    SELECT t.id AS team, t.slug, t.owner_user_id AS owner, w.id AS wallet, pg_catalog.upper(w.currency) AS currency
      INTO r
      FROM org.teams t
      JOIN finance.wallets w ON w.owner_type = 'team' AND w.owner_id = t.id
     WHERE (SELECT pg_catalog.count(*) FROM org.team_members m
             WHERE m.team_id = t.id AND m.status = 'active' AND m.user_id <> t.owner_user_id) >= 2
       AND t.slug IS NOT NULL
     ORDER BY t.id, w.id LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FAIL fixtures: no team with a wallet and two members besides its owner (run deno task db:reset)';
    END IF;
    SELECT m.user_id INTO STRICT v_withdrawer FROM org.team_members m
     WHERE m.team_id = r.team AND m.status = 'active' AND m.user_id <> r.owner ORDER BY m.user_id LIMIT 1;
    SELECT m.user_id INTO STRICT v_plain FROM org.team_members m
     WHERE m.team_id = r.team AND m.status = 'active' AND m.user_id NOT IN (r.owner, v_withdrawer) ORDER BY m.user_id LIMIT 1;
    SELECT up.user_id INTO STRICT v_stranger FROM org.users_public up
     WHERE NOT EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = r.team AND m.user_id = up.user_id)
       AND up.user_id <> r.owner ORDER BY up.user_id LIMIT 1;

    UPDATE org.team_members
       SET granted_capabilities = pg_catalog.array_append(
               pg_catalog.array_remove(granted_capabilities, 'withdraw_funds'::org.workspace_capability), 'withdraw_funds'),
           revoked_capabilities = pg_catalog.array_remove(revoked_capabilities, 'withdraw_funds'::org.workspace_capability)
     WHERE team_id = r.team AND user_id = v_withdrawer;
    UPDATE org.team_members
       SET granted_capabilities = pg_catalog.array_remove(granted_capabilities, 'withdraw_funds'::org.workspace_capability),
           revoked_capabilities = pg_catalog.array_append(
               pg_catalog.array_remove(revoked_capabilities, 'withdraw_funds'::org.workspace_capability), 'withdraw_funds')
     WHERE team_id = r.team AND user_id = v_plain;
    INSERT INTO finance.vault_permissions (wallet_id, member_user_id, capabilities, granted_by)
    VALUES (r.wallet, v_stranger, ARRAY['view', 'withdraw']::finance.vault_capability[], r.owner)
    ON CONFLICT (wallet_id, member_user_id) DO UPDATE SET capabilities = EXCLUDED.capabilities;

    DELETE FROM finance.payout_accounts WHERE owner_type = 'team' AND owner_id = r.team;
    INSERT INTO finance.payout_accounts (owner_type, owner_id, provider, account_id, status)
    VALUES ('team', r.team, 'stripe', 'acct_probe_team_sv8', 'verified');
    INSERT INTO finance.payouts (wallet_id, amount_cents, currency, status, provider, provider_ref, settled_at, destination_account)
    VALUES (r.wallet, 5000, r.currency, 'paid', 'stripe', 'tr_probe_team_sv8', pg_catalog.now(), 'acct_probe_team_sv8')
    RETURNING id::text INTO STRICT v_payout;

    PERFORM pg_catalog.set_config('probe.team', r.team::text, true);
    PERFORM pg_catalog.set_config('probe.team_slug', r.slug, true);
    PERFORM pg_catalog.set_config('probe.team_wallet', r.wallet::text, true);
    PERFORM pg_catalog.set_config('probe.team_owner', r.owner::text, true);
    PERFORM pg_catalog.set_config('probe.team_withdrawer', v_withdrawer::text, true);
    PERFORM pg_catalog.set_config('probe.team_plain', v_plain::text, true);
    PERFORM pg_catalog.set_config('probe.team_stranger', v_stranger::text, true);
    PERFORM pg_catalog.set_config('probe.team_payout', v_payout, true);
END $$;

CREATE FUNCTION pg_temp.told(p_user text, p_type text) RETURNS bigint LANGUAGE sql AS $$
    SELECT pg_catalog.count(*) FROM comms.notifications
     WHERE user_id = pg_temp.s(p_user)::uuid AND type = p_type AND entity_id = pg_temp.s('team_payout')::uuid;
$$;

SELECT pg_temp.ok(
    finance.fn_has_vault_capability(pg_temp.s('team_wallet')::uuid, pg_temp.s('team_owner')::uuid, 'withdraw')
    AND finance.fn_has_vault_capability(pg_temp.s('team_wallet')::uuid, pg_temp.s('team_withdrawer')::uuid, 'withdraw')
    AND NOT finance.fn_has_vault_capability(pg_temp.s('team_wallet')::uuid, pg_temp.s('team_plain')::uuid, 'withdraw')
    AND NOT finance.fn_has_vault_capability(pg_temp.s('team_wallet')::uuid, pg_temp.s('team_stranger')::uuid, 'withdraw'),
    'fixture: the owner and the granted member may withdraw; the revoked member and the stale row may not');

SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('probe.out', finance.record_bank_payout('evt_probe_team_failed', 'payout.failed',
    'acct_probe_team_sv8', 'po_probe_team_1', 'failed', 'account_closed', ARRAY['tr_probe_team_sv8'], ARRAY[]::text[], false) ->> 'outcome', true);
SELECT pg_catalog.set_config('probe.out2', finance.record_bank_payout('evt_probe_team_failed', 'payout.failed',
    'acct_probe_team_sv8', 'po_probe_team_1', 'failed', 'account_closed', ARRAY['tr_probe_team_sv8'], ARRAY[]::text[], false) ->> 'outcome', true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('out') = 'applied' AND pg_temp.s('out2') = 'replayed',
    'a team account''s payout.failed is applied, then replayed by event id: ' || pg_temp.s('out') || ', ' || pg_temp.s('out2'));
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('team_payout'))).bank_status = 'failed'
    AND (pg_temp.payout(pg_temp.s('team_payout'))).status = 'paid',
    'the team''s bank failure is recorded beside its still-paid payout');
SELECT pg_temp.ok(pg_temp.told('team_owner', 'payout.failed') = 1, 'the team''s owner is told, once');
SELECT pg_temp.ok(pg_temp.told('team_withdrawer', 'payout.failed') = 1, 'a member who may withdraw is told, once');
SELECT pg_temp.ok(pg_temp.told('team_plain', 'payout.failed') = 0, 'a member who may not withdraw is not told');
SELECT pg_temp.ok(pg_temp.told('team_stranger', 'payout.failed') = 0, 'a stale vault row for a non-member tells nobody');
SELECT pg_temp.ok((SELECT pg_catalog.count(*) = 2 FROM comms.notifications
        WHERE type = 'payout.failed' AND entity_id = pg_temp.s('team_payout')::uuid),
    'the failure and its replay told two people in all, once each');
SELECT pg_temp.ok((SELECT pg_catalog.bool_and(action_url = '/teams/' || pg_temp.s('team_slug') || '/verification'
            AND payload ->> 'owner_type' = 'team' AND payload ->> 'owner_id' = pg_temp.s('team'))
        FROM comms.notifications WHERE type = 'payout.failed' AND entity_id = pg_temp.s('team_payout')::uuid),
    'each links to the team''s Verification page and names the team');

SET LOCAL ROLE service_role;
SELECT finance.record_bank_payout('evt_probe_team_repaid', 'payout.paid',
    'acct_probe_team_sv8', 'po_probe_team_2', 'paid', NULL, ARRAY[]::text[], ARRAY['po_probe_team_1'], false);
SELECT finance.record_bank_payout('evt_probe_team_repaid', 'payout.paid',
    'acct_probe_team_sv8', 'po_probe_team_2', 'paid', NULL, ARRAY[]::text[], ARRAY['po_probe_team_1'], false);
RESET ROLE;
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('team_payout'))).bank_status = 'paid',
    'a later bank payout that re-pays the team''s failed one marks it paid');
SELECT pg_temp.ok(pg_temp.told('team_owner', 'payout.paid') = 1 AND pg_temp.told('team_withdrawer', 'payout.paid') = 1
        AND pg_temp.told('team_plain', 'payout.paid') = 0 AND pg_temp.told('team_stranger', 'payout.paid') = 0,
    'the re-payment tells the same two people, once each, replay included');
SELECT pg_temp.ok((SELECT pg_catalog.bool_and(action_url = '/wallet?w=team:' || pg_temp.s('team'))
        FROM comms.notifications WHERE type = 'payout.paid' AND entity_id = pg_temp.s('team_payout')::uuid),
    'the landed payout links to the team''s wallet');
-- #endregion

-- #region 4. The stale-pending sweep's claim
SELECT pg_temp.act(pg_temp.s('payee')); SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('probe.p3', pg_catalog.substr(pg_temp.withdraw(7000, 'probe-payout-three', NULL), 4), true);
SELECT pg_catalog.set_config('probe.p4', pg_catalog.substr(pg_temp.withdraw(7000, 'probe-payout-four', NULL), 4), true);
RESET ROLE;
UPDATE finance.payouts SET initiated_at = pg_catalog.now() - interval '2 hours' WHERE id = pg_temp.s('p3')::uuid;

SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('probe.claim', finance.fn_claim_stale_payouts(50)::text, true);
SELECT pg_catalog.set_config('probe.claim2', finance.fn_claim_stale_payouts(50)::text, true);
RESET ROLE;
SELECT pg_temp.ok(pg_temp.s('claim')::jsonb @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id', pg_temp.s('p3'), 'destination_account', pg_temp.s('acct'))),
    'a pending payout older than the window is claimed with its destination');
SELECT pg_temp.ok(NOT pg_temp.s('claim')::jsonb @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', pg_temp.s('p4'))),
    'a fresh pending payout is not claimed');
SELECT pg_temp.ok(NOT pg_temp.s('claim2')::jsonb @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', pg_temp.s('p3'))),
    'a claimed payout is leased: an immediate second sweep skips it');
SELECT pg_temp.ok((pg_temp.payout(pg_temp.s('p3'))).sweep_attempts = 1, 'the claim counts the attempt');
-- #endregion

-- #region 5. Who may call the doors
SELECT pg_temp.ok(
    has_function_privilege('authenticated', 'finance.begin_payout(uuid, bigint, text, boolean, text, uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'finance.begin_payout(uuid, bigint, text, boolean, text, uuid)', 'EXECUTE'),
    'begin_payout (with its destination) is a user door');
SELECT pg_temp.ok(
    NOT has_function_privilege('authenticated', 'finance.record_transfer_reversed(text, text, text, bigint, bigint, text, uuid, boolean)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'finance.record_bank_payout(text, text, text, text, text, text, text[], text[], boolean)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'finance.fn_claim_stale_payouts(integer)', 'EXECUTE')
    AND has_function_privilege('service_role', 'finance.record_transfer_reversed(text, text, text, bigint, bigint, text, uuid, boolean)', 'EXECUTE')
    AND has_function_privilege('service_role', 'finance.record_bank_payout(text, text, text, text, text, text, text[], text[], boolean)', 'EXECUTE')
    AND has_function_privilege('service_role', 'finance.fn_claim_stale_payouts(integer)', 'EXECUTE'),
    'the reversal, bank-payout and sweep doors are the service role''s only');
SELECT pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'finance' AND p.proname = 'begin_payout' AND p.pronargs <> 6),
    'begin_payout has one signature');
-- #endregion

-- #region 6. Reconciliation
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM finance.v_wallet_reconciliation
    WHERE wallet_id = pg_temp.s('wallet')::uuid AND drift_cents <> 0), 'the fixture wallet reconciles');
-- #endregion

ROLLBACK;
