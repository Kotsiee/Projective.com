-- =============================================================================================
-- Probe: the per-client stage commission, the client's service fee and the minimums around them
-- (Model 1B-A, Decision #764; finance-model.md §1.1, §7, §13).
--
--   1. The commission arithmetic at the bracket bounds: £1,000 and £4,000 exactly, a penny either side,
--      a release that starts partway through a bracket, one that spans all three, the £1 minimum, a
--      share smaller than the minimum, and a negotiated flat rate that replaces brackets and minimum.
--   2. The client's service fee: 3.5% truncated, the £50 cap from £1,428.58 up.
--   3. Every currency the platform settles in has brackets, a minimum, a cap and a lowest stage price.
--   4. The running total moves on a RELEASE only. Holding and refunding leave it alone; each release
--      starts where the last one ended; releasing the same escrow twice charges and counts it once; a
--      second client, a second seller and a second currency each start from nothing.
--   5. A whole release earns the whole service fee and pays the seller price less commission.
--   6. The seller reads their own total; the client, another person and anon do not; nobody writes it.
--   7. A client's own Approve clears in the seller's Standing days (3 at Elite); the automatic approval of
--      the same submission clears in 7.
--   8. Nothing is held below the lowest stage price.
--   9. A withdrawal below the minimum is refused, until its owner's account is closing: then the whole
--      balance leaves, free, and a part of it is still refused.
--  10. A release that paid half reads as half everywhere: the client's monthly invoice bills the released
--      share and the service fee it earned, and the stage's Finances show the released share.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/client_seller_tiers.sql
-- Two releases racing on one pair are in client_seller_totals_concurrency.sql, which commits.
-- =============================================================================================
\set ON_ERROR_STOP on
\set QUIET on

BEGIN;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region Helpers
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.refused(p_sql text, p_state text, p_like text, p_what text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_state text; v_message text;
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    END;
    PERFORM pg_temp.ok(v_state = p_state AND v_message LIKE p_like,
        format('%s (want %s %s, got %s %s)', p_what, p_state, p_like, COALESCE(v_state, 'success'), COALESCE(v_message, '')));
END $$;

CREATE FUNCTION pg_temp.step_up_claims(p_user uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_sid uuid;
BEGIN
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

CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claim.sub', p_user::text, true),
           set_config('request.jwt.claims', pg_temp.step_up_claims(p_user)::text, true);
$$;

-- What a client has released to a seller, or -1 when the pair has no row.
CREATE FUNCTION pg_temp.total(p_client uuid, p_seller uuid, p_currency text) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE((SELECT released_total_minor FROM finance.client_seller_totals
                      WHERE client_id = p_client AND seller_id = p_seller AND currency = p_currency), -1);
$$;

-- A held escrow in p_currency on an open seeded stage, with its service fee.
CREATE FUNCTION pg_temp.hold(p_business uuid, p_seller uuid, p_amount bigint, p_currency text) RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO finance.escrows (project_stage_id, payer_business_id, payee_type, payee_id, amount_cents, client_fee_cents, currency, status)
    SELECT (SELECT e.project_stage_id FROM finance.escrows e JOIN projects.project_stages s ON s.id = e.project_stage_id
             WHERE e.status = 'held' AND s.status = 'in_progress' ORDER BY e.id LIMIT 1),
           p_business, 'freelancer', p_seller, p_amount, finance.fn_client_fee_minor(p_amount, p_currency), p_currency, 'held'
    RETURNING id;
$$;
-- #endregion

-- #region 1. The commission at the bracket bounds
DO $$
DECLARE
    gbp jsonb := finance.fn_fee_terms(NULL, NULL, 'GBP');
    flat jsonb := jsonb_build_object('negotiated', true, 'min_minor', 0, 'tiers', jsonb_build_array(jsonb_build_array(NULL, 300)));
    c record;
BEGIN
    PERFORM pg_temp.ok(gbp = '{"negotiated": false, "min_minor": 100, "tiers": [[100000, 1200], [400000, 1000], [null, 800]]}'::jsonb,
        '1 the published GBP terms are 12% to £1,000, 10% to £4,000, 8% above, at least £1');
    FOR c IN SELECT * FROM (VALUES
        -- amount, already released, fee, the single rate it was charged at (NULL when there is none)
        (500::bigint,   0::bigint,   100::bigint, NULL::integer, 'a £5 stage pays the £1 minimum (12% is 60p)'),
        (833,           0,           100,   NULL, '£8.33 is the last price the minimum decides (12% is 99.96p)'),
        (834,           0,           100,   1200, '£8.34 pays 12% (100.08p, truncated)'),
        (60,            0,           60,    NULL, 'a 60p share pays no more than itself'),
        (5000,          0,           600,   1200, '£50 from a new client pays £6'),
        (5000,          400000,      400,   800,  '£50 from a client past £4,000 pays £4'),
        (25000,         0,           3000,  1200, '£250 from a new client pays £30'),
        (99999,         0,           11999, 1200, '£999.99 is all at 12% (11,999.88)'),
        (100000,        0,           12000, 1200, '£1,000 exactly is all at 12%'),
        (100001,        0,           12000, NULL, 'the penny past £1,000 pays 10% (12,000.1)'),
        (100000,        100000,      10000, 1000, 'the second £1,000 is all at 10%'),
        (50000,         75000,       5500,  NULL, '£500 from £750 is £250 at 12% and £250 at 10%'),
        (300000,        100000,      30000, 1000, '£1,000 to £4,000 exactly is all at 10%'),
        (300001,        100000,      30000, NULL, 'the penny past £4,000 pays 8% (30,000.08)'),
        (100000,        400000,      8000,  800,  '£1,000 past £4,000 is all at 8%'),
        (500000,        0,           50000, NULL, '£5,000 from a new client is £120 + £300 + £80'),
        (500000,        400000,      40000, 800,  '£5,000 past £4,000 is £400')
    ) AS t(amount, position, fee, bp, what) LOOP
        PERFORM pg_temp.ok(finance.fn_stage_fee_minor(c.amount, c.position, gbp) = c.fee,
            format('1 %s (got %s)', c.what, finance.fn_stage_fee_minor(c.amount, c.position, gbp)));
        PERFORM pg_temp.ok(finance.fn_stage_fee_bp(c.amount, c.position, gbp) IS NOT DISTINCT FROM c.bp,
            format('1 its rate label is %s (got %s)', COALESCE(c.bp::text, 'none'),
                   COALESCE(finance.fn_stage_fee_bp(c.amount, c.position, gbp)::text, 'none')));
    END LOOP;
    PERFORM pg_temp.ok(finance.fn_stage_fee_minor(0, 0, gbp) = 0 AND finance.fn_stage_fee_minor(NULL, 0, gbp) = 0,
        '1 nothing released, nothing charged');
    PERFORM pg_temp.ok(finance.fn_stage_fee_minor(500, 0, flat) = 15 AND finance.fn_stage_fee_minor(500000, 0, flat) = 15000,
        '1 a negotiated 3% is flat, with no minimum');
END $$;
-- #endregion

-- #region 2. The client's service fee and its cap
DO $$
DECLARE c record;
BEGIN
    FOR c IN SELECT * FROM (VALUES
        (500::bigint, 17::bigint, '£5 adds 17p (17.5 truncated)'),
        (5000,        175,        '£50 adds £1.75'),
        (25000,       875,        '£250 adds £8.75'),
        (100000,      3500,       '£1,000 adds £35'),
        (142857,      4999,       '£1,428.57 adds £49.99 (4,999.995 truncated)'),
        (142858,      5000,       '£1,428.58 is the first price at £50'),
        (142900,      5000,       '£1,429 is capped (5,001.5 uncapped)'),
        (500000,      5000,       '£5,000 is capped at £50'),
        (0,           0,          'a free stage adds nothing')
    ) AS t(price, fee, what) LOOP
        PERFORM pg_temp.ok(finance.fn_client_fee_minor(c.price, 'GBP') = c.fee,
            format('2 %s (got %s)', c.what, finance.fn_client_fee_minor(c.price, 'GBP')));
    END LOOP;
    PERFORM pg_temp.ok(finance.fn_client_fee_earned(5000, 250000, 500000) = 2500
            AND finance.fn_client_fee_earned(17, 250, 500) = 8
            AND finance.fn_client_fee_earned(5000, 500000, 500000) = 5000
            AND finance.fn_client_fee_earned(5000, 0, 500000) = 0,
        '2 half a release earns half the fee, the odd penny back to the client');
END $$;
-- #endregion

-- #region 3. Every settlement currency is priced
DO $$
DECLARE v_missing text;
BEGIN
    SELECT string_agg(c.code, ', ') INTO v_missing
      FROM (SELECT DISTINCT upper(j.x #>> '{}') AS code
              FROM security.platform_params p, jsonb_array_elements(p.value) AS j(x) WHERE p.key = 'settlement_currencies') c
      JOIN security.platform_params t ON t.key = 'platform_fee_tiers'
     WHERE (t.value -> c.code) IS NULL
        OR (t.value -> c.code -> 2 ->> 0) IS NOT NULL
        OR NOT ((t.value -> c.code -> 0 ->> 0)::bigint < (t.value -> c.code -> 1 ->> 0)::bigint)
        OR EXISTS (SELECT 1 FROM security.platform_params m
                    WHERE m.key IN ('min_platform_fee_minor', 'client_fee_cap_minor', 'min_stage_price_minor', 'min_card_payment_minor', 'min_withdrawal_minor')
                      AND (m.value -> c.code) IS NULL);
    PERFORM pg_temp.ok(v_missing IS NULL, format('3 every settlement currency has its own brackets and minimums (missing: %s)', COALESCE(v_missing, 'none')));
    PERFORM pg_temp.ok(finance.fn_fee_terms(NULL, NULL, 'XTS') ->> 'tiers' = '[[null, 1200]]',
        '3 a currency with no brackets is charged the first rate flat');
END $$;
-- #endregion

-- #region Fixtures
SELECT set_config('probe.seller', '6ce1906f-caab-4708-a19e-df3d8960666e', true),
       set_config('probe.other_seller', '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd', true),
       set_config('probe.client', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', true),
       set_config('probe.other_client', '4cfa4f66-9aa2-496b-a93d-994caac019c1', true);
SELECT current_setting('probe.seller') AS seller, current_setting('probe.other_seller') AS other_seller,
       current_setting('probe.client') AS client, current_setting('probe.other_client') AS other_client \gset
SELECT pg_temp.ok(pg_temp.total(:'client', :'seller', 'GBP') = -1, 'fixture: this client and seller have released nothing in GBP');
-- #endregion

-- #region 4. The running total moves on a release only, and the next release starts where it ended
SAVEPOINT totals;
DO $$
DECLARE
    client uuid := current_setting('probe.client')::uuid;
    client2 uuid := current_setting('probe.other_client')::uuid;
    seller uuid := current_setting('probe.seller')::uuid;
    seller2 uuid := current_setting('probe.other_seller')::uuid;
    e1 uuid; e2 uuid; e3 uuid; e4 uuid;
BEGIN
    e1 := pg_temp.hold(client, seller, 100000, 'GBP');
    e2 := pg_temp.hold(client, seller, 300000, 'GBP');
    e3 := pg_temp.hold(client, seller, 100000, 'GBP');
    PERFORM pg_temp.ok(pg_temp.total(client, seller, 'GBP') = -1, '4 three holds add nothing to the pair''s total');
    PERFORM pg_temp.ok((SELECT platform_fee_cents = 0 AND released_cents IS NULL AND hold_total_cents = 103500
                          FROM finance.escrows WHERE id = e1), '4 a £1,000 hold is £1,035 and has no commission yet');

    PERFORM pg_temp.ok(finance.fn_charge_escrow_fee(e1, 100000) = 12000, '4 the first £1,000 pays £120');
    PERFORM pg_temp.ok(pg_temp.total(client, seller, 'GBP') = 100000, '4 the pair stands at £1,000');
    PERFORM pg_temp.ok(finance.fn_charge_escrow_fee(e1, 100000) = 12000 AND pg_temp.total(client, seller, 'GBP') = 100000,
        '4 charging the same escrow again answers its fee and counts nothing');
    PERFORM pg_temp.ok(finance.fn_charge_escrow_fee(e2, 300000) = 30000, '4 the next £3,000 pays £300');
    PERFORM pg_temp.ok(finance.fn_charge_escrow_fee(e3, 100000) = 8000, '4 the £1,000 after that pays £80');
    PERFORM pg_temp.ok(pg_temp.total(client, seller, 'GBP') = 500000, '4 the pair stands at £5,000');
    PERFORM pg_temp.ok((SELECT array_agg(fee_position_minor ORDER BY fee_position_minor) = ARRAY[0, 100000, 400000]::bigint[]
                          FROM finance.escrows WHERE id IN (e1, e2, e3)), '4 each escrow keeps where its commission started');

    PERFORM pg_temp.ok(finance.fn_charge_escrow_fee(pg_temp.hold(client2, seller, 100000, 'GBP'), 100000) = 12000,
        '4 another client of the same seller starts at 12%');
    PERFORM pg_temp.ok(finance.fn_charge_escrow_fee(pg_temp.hold(client, seller2, 100000, 'GBP'), 100000) = 12000,
        '4 another seller of the same client starts at 12%');
    PERFORM pg_temp.ok(finance.fn_charge_escrow_fee(pg_temp.hold(client, seller, 100000, 'EUR'), 100000) = 12000,
        '4 another currency starts at 12%');
    PERFORM pg_temp.ok(pg_temp.total(client, seller, 'GBP') = 500000, '4 and none of them moved this pair''s GBP total');

    -- A recovery takes its share back out, and the commission falls to what is left of that release.
    e4 := pg_temp.hold(client, seller2, 400000, 'GBP');
    PERFORM finance.fn_charge_escrow_fee(e4, 400000);  -- from £1,000: £3,000 at 10% and £1,000 at 8%
    UPDATE finance.escrows SET status = 'released', released_at = now() WHERE id = e4;
    PERFORM pg_temp.ok((SELECT r.fee_back_cents = 8000 AND r.client_fee_back_cents = 1250
                          FROM finance.fn_return_released_share(e4, 300000) r),
        '4 taking back £1,000 of a £4,000 release returns its £80 and a quarter of the £50 fee');
    PERFORM pg_temp.ok(pg_temp.total(client, seller2, 'GBP') = 400000, '4 and the pair''s total comes down to £4,000');
END $$;
ROLLBACK TO totals;

-- A refund never reaches the total.
SAVEPOINT refund;
DO $$
DECLARE
    v record;
    v_before bigint;
    v_wallet bigint;
BEGIN
    SELECT e.ticket_id, e.payer_business_id AS client, e.payee_id AS seller, e.currency, e.hold_total_cents INTO v
      FROM finance.escrows e WHERE e.status = 'held' AND e.ticket_id IS NOT NULL
       AND e.payee_id = current_setting('probe.seller')::uuid ORDER BY e.amount_cents LIMIT 1;
    v_before := pg_temp.total(v.client, v.seller, v.currency);
    SELECT balance_cents INTO v_wallet FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v.client;
    PERFORM finance.fn_refund_ticket_escrow(v.ticket_id);
    PERFORM pg_temp.ok(pg_temp.total(v.client, v.seller, v.currency) = v_before, '4 a refund leaves the pair''s total alone');
    PERFORM pg_temp.ok((SELECT balance_cents FROM finance.wallets WHERE owner_type = 'business' AND owner_id = v.client)
                       = v_wallet + v.hold_total_cents, '4 and the client has the whole hold back, service fee included');
END $$;
ROLLBACK TO refund;
-- #endregion

-- #region 5. A whole release through the ticket door
SAVEPOINT whole;
DO $$
DECLARE
    v record;
    v_after record;
    v_paid bigint;
BEGIN
    SELECT e.* INTO v FROM finance.escrows e WHERE e.status = 'held' AND e.ticket_id IS NOT NULL
       AND e.payee_id = current_setting('probe.seller')::uuid ORDER BY e.amount_cents LIMIT 1;
    UPDATE finance.client_seller_totals SET released_total_minor = 0
     WHERE client_id = v.payer_business_id AND seller_id = v.payee_id AND currency = 'USD';
    UPDATE finance.escrows SET amount_cents = 650000, client_fee_cents = 6400 WHERE id = v.id;
    PERFORM finance.fn_release_ticket_escrow(v.ticket_id);
    SELECT * INTO v_after FROM finance.escrows WHERE id = v.id;
    -- USD brackets: $1,300 at 12% + $3,900 at 10% + $1,300 at 8% = 15,600 + 39,000 + 10,400.
    PERFORM pg_temp.ok(v_after.status = 'released' AND v_after.platform_fee_cents = 65000,
        format('5 a $6,500 release from a new client pays $650 (got %s)', v_after.platform_fee_cents));
    PERFORM pg_temp.ok(v_after.client_fee_earned_cents = 6400, '5 and earns the whole $64 service fee');
    SELECT sum(amount_cents) INTO v_paid FROM finance.pending_releases WHERE escrow_id = v.id;
    PERFORM pg_temp.ok(v_paid = 585000, format('5 the seller is paid $5,850 (got %s)', v_paid));
    PERFORM pg_temp.ok(pg_temp.total(v.payer_business_id, v.payee_id, 'USD') = 650000, '5 and the pair stands at $6,500');
    PERFORM finance.fn_release_ticket_escrow(v.ticket_id);
    PERFORM pg_temp.ok(pg_temp.total(v.payer_business_id, v.payee_id, 'USD') = 650000
        AND (SELECT sum(amount_cents) FROM finance.pending_releases WHERE escrow_id = v.id) = 585000,
        '5 releasing it again pays and counts nothing');
END $$;
ROLLBACK TO whole;
-- #endregion

-- #region 6. Who reads the total
SAVEPOINT reads;
SELECT user_id AS client_person FROM org.business_members
 WHERE business_id = :'client' AND status = 'active' AND user_id <> :'seller' ORDER BY user_id LIMIT 1 \gset
SELECT pg_temp.act(:'seller');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) = 1 AND bool_and(client_id = :'client') FROM finance.client_seller_totals WHERE seller_id = :'seller'),
    '6 the seller reads their own total');
SELECT pg_temp.ok((SELECT count(*) = 0 FROM finance.client_seller_totals WHERE seller_id <> :'seller'
                    AND NOT org.is_active_team_member(seller_id)), '6 and no other seller''s');
SELECT pg_temp.refused(format('UPDATE finance.client_seller_totals SET released_total_minor = 0 WHERE seller_id = %L', :'seller'),
    '42501', '%', '6 and cannot write it');
RESET ROLE;
SELECT pg_temp.act(:'client_person');
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok((SELECT count(*) = 0 FROM finance.client_seller_totals WHERE client_id = :'client' AND seller_id = :'seller'),
    '6 the client does not see what they are charged by');
SELECT pg_temp.refused(format('SELECT finance.fn_fee_position(%L, %L, ''USD'')', :'client', :'seller'), '42501', '%',
    '6 nor through the function');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.refused('SELECT count(*) FROM finance.client_seller_totals', '42501', '%', '6 anon has no access at all');
RESET ROLE;
ROLLBACK TO reads;
-- #endregion

-- #region 7. Clearing days: the client's own Approve, and the automatic one
\set sub '90f3f6a2-d375-42b5-ad62-1dbc6815571f'
\set e_review '7db54224-7d35-488f-a6ea-faf62685e4a1'
SELECT payee_id AS team FROM finance.escrows WHERE id = :'e_review' \gset
SELECT p.owner_user_id AS owner FROM projects.stage_submissions ss JOIN projects.project_stages s ON s.id = ss.project_stage_id
  JOIN projects.projects p ON p.id = s.project_id WHERE ss.id = :'sub' \gset
SELECT pg_temp.ok((SELECT array_agg(clearing_days::integer ORDER BY level) = ARRAY[7, 7, 5, 4, 3] FROM org.standing_levels),
    '7 the rungs clear in 7, 7, 5, 4 and 3 days');

SAVEPOINT approve;
UPDATE org.entity_standing SET level = 5 WHERE subject_type = 'team' AND subject_id = :'team';
SELECT pg_temp.act(:'owner');
SET LOCAL ROLE authenticated;
SELECT projects.review_submission(:'sub', 'accept', NULL) IS NOT NULL AS accepted \gset
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) > 0 AND bool_and(available_at = released_at + interval '3 days')
                     FROM finance.pending_releases WHERE escrow_id = :'e_review'),
    '7 an Elite seller''s work, approved by the client, clears in 3 days');
SELECT pg_temp.ok(COALESCE(current_setting('finance.client_approval', true), '') = '', '7 and the approval is closed behind it');
ROLLBACK TO approve;

SAVEPOINT automatic;
UPDATE org.entity_standing SET level = 5 WHERE subject_type = 'team' AND subject_id = :'team';
UPDATE projects.stage_submissions SET sent_at = now() - interval '15 days' WHERE id = :'sub';
SET LOCAL ROLE service_role;
SELECT projects.fn_auto_approve_stale_submissions() AS swept \gset
RESET ROLE;
SELECT pg_temp.ok(:'swept'::integer >= 1 AND (SELECT count(*) > 0 AND bool_and(available_at = released_at + interval '7 days')
                     FROM finance.pending_releases WHERE escrow_id = :'e_review'),
    '7 the same work, approved automatically, clears in 7 days');
ROLLBACK TO automatic;

SAVEPOINT newcomer;
UPDATE org.entity_standing SET level = 1 WHERE subject_type = 'team' AND subject_id = :'team';
SELECT pg_temp.act(:'owner');
SET LOCAL ROLE authenticated;
SELECT projects.review_submission(:'sub', 'accept', NULL) IS NOT NULL AS accepted \gset
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) > 0 AND bool_and(available_at = released_at + interval '7 days')
                     FROM finance.pending_releases WHERE escrow_id = :'e_review'),
    '7 an approval of a newcomer''s work still clears in 7 days');
ROLLBACK TO newcomer;
-- #endregion

-- #region 8. The lowest stage price
SELECT pg_temp.ok(finance.fn_min_stage_price_minor('GBP') = 500, '8 the lowest stage price is £5');
SELECT pg_temp.refused($q$SELECT finance.fn_assert_min_stage_price(499, 'GBP')$q$, 'PC409', 'below_minimum:%5.00 GBP%', '8 £4.99 is refused');
SELECT finance.fn_assert_min_stage_price(500, 'GBP');
-- #endregion

-- #region 9. Leaving with the last of a balance
DO $$
DECLARE
    r record;
    v jsonb;
BEGIN
    SELECT w.id AS wallet, w.owner_id AS payee INTO r FROM finance.wallets w
      JOIN org.freelancer_profiles fp ON fp.user_id = w.owner_id
     WHERE w.owner_type = 'freelancer' AND NOT org.fn_is_minor(w.owner_id) AND w.currency = 'USD' ORDER BY w.id LIMIT 1;
    UPDATE org.freelancer_profiles SET kyc_status = 'verified', payout_ready = true WHERE user_id = r.payee;
    DELETE FROM finance.payout_accounts WHERE owner_id = r.payee;
    INSERT INTO finance.payout_accounts (owner_type, owner_id, provider, account_id, status)
    VALUES ('freelancer', r.payee, 'stripe', 'acct_probe_tiers', 'verified');
    INSERT INTO finance.payment_methods (owner_type, owner_id, method_role, provider, external_ref, label, status)
    VALUES ('freelancer', r.payee, 'payout', 'stripe', 'ba_probe_tiers', 'Probe bank', 'active');
    UPDATE finance.wallets SET balance_cents = 1234 WHERE id = r.wallet;
    PERFORM set_config('probe.wallet', r.wallet::text, true);
    PERFORM pg_temp.act(r.payee);

    PERFORM pg_temp.refused(format($q$SELECT finance.begin_payout(%L, 1234, 'USD', false, 'probe-tiers-1')$q$, r.wallet),
        '22023', 'amountMinor: the smallest withdrawal is 65.00 USD', '9 $12.34 is below the $65 minimum');
    INSERT INTO org.deletion_requests (user_id, scope, scheduled_for) VALUES (r.payee, 'account', now() + interval '30 days');
    PERFORM pg_temp.refused(format($q$SELECT finance.begin_payout(%L, 1000, 'USD', false, 'probe-tiers-2')$q$, r.wallet),
        '22023', 'amountMinor: the smallest withdrawal is%', '9 a closing account still cannot take out a part below it');
    v := finance.begin_payout(r.wallet, 1234, 'USD', false, 'probe-tiers-3');
    PERFORM pg_temp.ok((v ->> 'amount_cents')::bigint = 1234
            AND (SELECT balance_cents FROM finance.wallets WHERE id = r.wallet) = 0,
        '9 a closing account takes out the whole $12.34, and no fee is charged');
END $$;
-- #endregion

-- #region 10. A half release on the invoice and the stage's own figures
SAVEPOINT half;
DO $$
DECLARE
    client uuid := current_setting('probe.client')::uuid;
    seller uuid := current_setting('probe.seller')::uuid;
    e uuid := pg_temp.hold(client, seller, 100000, 'GBP');
    v record;
    v_before jsonb;
    v_after jsonb;
    v_invoice finance.invoices;
BEGIN
    SELECT s.id AS stage, s.project_id AS project, p.owner_user_id AS owner INTO v
      FROM finance.escrows x JOIN projects.project_stages s ON s.id = x.project_stage_id
      JOIN projects.projects p ON p.id = s.project_id WHERE x.id = e;
    PERFORM pg_temp.act(v.owner);
    v_before := projects.get_stage_finance(v.project, v.stage);

    PERFORM finance.fn_charge_escrow_fee(e, 50000);
    PERFORM finance.fn_refund_escrow_to_payer(e, 50000, 'fair_exit_refund');
    UPDATE finance.escrows SET status = 'released', released_at = '2031-01-10' WHERE id = e;
    PERFORM pg_temp.ok((SELECT client_fee_earned_cents = 1750 AND platform_fee_cents = 6000 FROM finance.escrows WHERE id = e),
        '10 half of a £1,000 stage earns £17.50 of its £35 and pays £60 commission');

    v_after := projects.get_stage_finance(v.project, v.stage);
    PERFORM pg_temp.ok((v_after ->> 'total_released_cents')::bigint - (v_before ->> 'total_released_cents')::bigint = 44000
        AND (v_after ->> 'platform_fee_cents')::bigint - (v_before ->> 'platform_fee_cents')::bigint = 6000
        AND (v_before ->> 'total_escrowed_cents')::bigint - (v_after ->> 'total_escrowed_cents')::bigint = 100000,
        format('10 the stage shows £440 paid and £60 commission, not the whole price (got %s)', v_after ->> 'total_released_cents'));

    PERFORM finance.fn_generate_consolidated_invoice(client, '2031-01-01', '2031-02-01');
    SELECT * INTO v_invoice FROM finance.invoices
     WHERE issue_to_business_id = client AND billing_period_start = '2031-01-01' AND currency = 'GBP';
    PERFORM pg_temp.ok(v_invoice.subtotal_cents = 51750 AND v_invoice.platform_fee_cents = 6000,
        format('10 the invoice bills the £500 and £17.50 spent, not the £1,035 held (got %s)', v_invoice.subtotal_cents));
    PERFORM pg_temp.ok((SELECT jsonb_object_agg(li.ref_type, li.amount_cents) = '{"escrow": 50000, "service_fee": 1750, "platform_fee": 6000}'::jsonb
                          FROM finance.invoice_line_items li WHERE li.invoice_id = v_invoice.id),
        '10 one line each for the released share, the service fee and the commission inside it');
END $$;
ROLLBACK TO half;
-- #endregion

ROLLBACK;
