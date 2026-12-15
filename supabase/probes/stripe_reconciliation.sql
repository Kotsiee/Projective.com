-- =============================================================================================
-- Probe: the external reconciliation's doors and view (build-prompts/finance.md MR5; Decision #460).
--
--   1  the three tables have RLS on and no client privilege; the service doors are service role only
--   2  finance.v_stripe_expected_balance is DB16's terms: card money in, less refunds, lost chargebacks
--      and what was transferred; a withdrawal not yet sent stays in the balance, and the funds Stripe
--      withdrew for an open dispute do not
--   3  the window door starts a mode's first run at the epoch, and the next where the last one ended
--   4  the ledger door finds a payment by its PaymentIntent, lists the ledger's Stripe facts inside the
--      window, carries the view, and refuses a window that does not move forward
--   5  the record door writes a run, its snapshots and its heartbeat; the same window replays and
--      writes nothing; a window that skips or overlaps is refused (`window_gap`); a gap writes one
--      finance.stripe_reconciliation error per currency, and its items; a connected account's open
--      mismatch is not itemised twice
--   6  the operator doors: a member is refused (42501); an operator reads the latest run and the open
--      items, and resolves one with a note (required), once; the resolution moves no money
--   7  runs and snapshots are never rewritten or deleted, and an item changes only by its resolution
--   8  the conservation identity is unchanged in every currency
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/stripe_reconciliation.sql
--
-- Fixtures: the first seeded platform operator (ops.admin_users), the first seeded `user` wallet of
-- someone who is not one, and a card payment inserted and settled through finance.settle_card_payment
-- as the webhook would. The probe's runs are LIVE-mode runs, so a test-mode run already recorded on the
-- local database (the cron's) never collides with them. A clean run prints only PASS lines.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;
-- The pg_temp helpers below run as authenticated and service_role, and 00002500 gives a new function
-- no PUBLIC EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers + fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'PASS %', p_what;
END $$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key);
$$;

-- Act as p_user (authenticated); 'service' as service_role; NULL as postgres with no JWT.
CREATE FUNCTION pg_temp.act(p_who text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_who IS NULL THEN
        PERFORM set_config('role', 'postgres', true);
        PERFORM set_config('request.jwt.claims', '', true);
        PERFORM set_config('request.jwt.claim.sub', '', true);
    ELSIF p_who = 'service' THEN
        PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
        PERFORM set_config('request.jwt.claim.sub', '', true);
        PERFORM set_config('role', 'service_role', true);
    ELSE
        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_who, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', p_who, true);
        PERFORM set_config('role', 'authenticated', true);
    END IF;
END $$;

CREATE FUNCTION pg_temp.attempt(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;
END $$;

CREATE FUNCTION pg_temp.expected(p_currency text) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE((SELECT e.expected_minor FROM finance.v_stripe_expected_balance e WHERE e.currency = p_currency), 0);
$$;

-- A run payload: one balance currency, the window, whether it balanced, and its items.
CREATE FUNCTION pg_temp.run(p_start timestamptz, p_end timestamptz, p_balanced boolean, p_items jsonb)
RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object(
        'livemode', true, 'window_start', p_start, 'window_end', p_end,
        'activity_count', 3, 'matched_count', 2,
        'identities', jsonb_build_array(jsonb_build_object(
            'currency', 'GBP', 'balanced', p_balanced, 'opening_minor', 0, 'activity_net_minor', 1000,
            'stripe_end_minor', 1000, 'completeness_gap_minor', 0,
            'expected_minor', CASE WHEN p_balanced THEN 1000 ELSE 900 END,
            'expected_gap_minor', CASE WHEN p_balanced THEN 0 ELSE 100 END)),
        'positions', jsonb_build_object('currencies', jsonb_build_object('GBP', jsonb_build_object('stripe_end_minor', 1000))),
        'snapshots', jsonb_build_array(jsonb_build_object(
            'as_of', p_end + interval '1 hour', 'account', NULL, 'currency', 'gbp',
            'available_minor', 800, 'pending_minor', 250, 'tail_net_minor', 50)),
        'items', p_items);
$$;

CREATE TEMP TABLE probe_baseline ON COMMIT DROP AS
SELECT currency, imbalance_minor FROM finance.v_conservation_identity;
GRANT SELECT ON probe_baseline TO PUBLIC;

DO $$
DECLARE
    v_op uuid := (SELECT au.user_id FROM ops.admin_users au ORDER BY au.created_at, au.user_id LIMIT 1);
    v_w finance.wallets;
    v_pay uuid;
    v_out jsonb;
BEGIN
    SELECT w.* INTO v_w
      FROM finance.wallets w
     WHERE w.owner_type = 'user'
       AND NOT EXISTS (SELECT 1 FROM ops.admin_users au WHERE au.user_id = w.owner_id)
     ORDER BY w.created_at, w.id
     LIMIT 1;
    IF v_op IS NULL OR v_w.id IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixture: a seeded operator and a seeded user wallet — deno task db:reset';
    END IF;
    INSERT INTO finance.inbound_payments (purpose, wallet_id, amount_cents, currency, provider_ref, idempotency_key, created_by)
    VALUES ('wallet_topup', v_w.id, 4200, v_w.currency, 'pi_probe_mr5_topup', 'probe-mr5-topup', v_w.owner_id)
    RETURNING id INTO v_pay;
    v_out := finance.settle_card_payment('evt_probe_mr5_settle', 'pi_probe_mr5_topup', 4200, v_w.currency, true);
    PERFORM pg_temp.ok(v_out ->> 'outcome' = 'applied', '0 a card top-up settles (credited 4200)');
    PERFORM set_config('probe.op', v_op::text, false);
    PERFORM set_config('probe.user', v_w.owner_id::text, false);
    PERFORM set_config('probe.wallet', v_w.id::text, false);
    PERFORM set_config('probe.cur', v_w.currency, false);
    PERFORM set_config('probe.pay', v_pay::text, false);
END $$;
-- #endregion

-- #region 1. Tables and grants
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['finance.stripe_reconciliation_runs', 'finance.stripe_balance_snapshots',
                             'finance.stripe_reconciliation_items'] LOOP
        PERFORM pg_temp.ok((SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = t::regclass),
            '1 ' || t || ' has RLS on');
        PERFORM pg_temp.ok(NOT has_table_privilege('authenticated', t, 'SELECT')
                           AND NOT has_table_privilege('anon', t, 'SELECT')
                           AND NOT has_table_privilege('authenticated', t, 'INSERT'),
            '1 ' || t || ' is held by no client role');
        PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p
                                        WHERE p.schemaname || '.' || p.tablename = t),
            '1 ' || t || ' has no client policy');
    END LOOP;
    PERFORM pg_temp.ok(
        NOT has_function_privilege('authenticated', 'finance.record_stripe_reconciliation(jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'finance.stripe_reconciliation_ledger(boolean,timestamptz,timestamptz,jsonb)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'finance.stripe_reconciliation_window(boolean)', 'EXECUTE')
        AND has_function_privilege('service_role', 'finance.record_stripe_reconciliation(jsonb)', 'EXECUTE'),
        '1 the window, ledger and record doors are the service''s alone');
    PERFORM pg_temp.ok(
        NOT has_table_privilege('authenticated', 'finance.v_stripe_expected_balance', 'SELECT')
        AND has_table_privilege('service_role', 'finance.v_stripe_expected_balance', 'SELECT'),
        '1 the expected-balance view is service role only');
END $$;
-- #endregion

-- #region 2. The expected-balance view
DO $$
DECLARE
    v_cur text := pg_temp.s('cur');
    v_before bigint;
    v_bad integer;
BEGIN
    SELECT pg_catalog.count(*) INTO v_bad
      FROM finance.v_stripe_expected_balance e
      JOIN finance.v_conservation_identity c ON c.currency = e.currency
     WHERE e.in_cash_minor <> c.in_cash_minor OR e.in_subscriptions_minor <> c.in_subscriptions_minor
        OR e.out_card_refunds_minor <> c.out_card_refunds_minor
        OR e.out_chargebacks_minor <> c.out_chargebacks_minor OR e.out_payouts_minor <> c.out_payouts_minor
        OR e.held_minor <> c.held_wallets_minor + c.held_escrows_minor + c.held_pending_minor + c.tax_payable_minor
        OR e.expected_minor <> e.in_cash_minor + e.in_subscriptions_minor - e.out_card_refunds_minor - e.out_chargebacks_minor
                              - (e.out_payouts_minor - e.payouts_unsent_minor) - e.disputes_withdrawn_minor;
    PERFORM pg_temp.ok(v_bad = 0, '2 every currency''s expected balance is DB16''s card money in (a plan''s paid invoices too, SBP S4), less refunds, lost chargebacks and transfers');

    v_before := pg_temp.expected(v_cur);
    PERFORM pg_temp.ok(v_before >= 4200, '2 the settled top-up is in the expected balance');

    -- A withdrawal begun but not yet sent (no transfer id) is still in the Stripe balance.
    INSERT INTO finance.payouts (wallet_id, amount_cents, currency, status)
    VALUES (pg_temp.s('wallet')::uuid, 700, v_cur, 'pending');
    PERFORM pg_temp.ok(pg_temp.expected(v_cur) = v_before, '2 an unsent withdrawal leaves the expected balance where it was');
    -- Sent: the transfer took it out of the platform balance.
    UPDATE finance.payouts SET provider_ref = 'tr_probe_mr5_sent', destination_account = 'acct_probeMr5'
     WHERE wallet_id = pg_temp.s('wallet')::uuid AND provider_ref IS NULL AND amount_cents = 700;
    PERFORM pg_temp.ok(pg_temp.expected(v_cur) = v_before - 700, '2 a sent transfer takes its amount out');

    -- An open dispute whose funds Stripe withdrew is not in the balance; reinstated, it is again.
    INSERT INTO finance.chargebacks (wallet_id, provider_ref, amount_cents, currency, status, funds_withdrawn_at)
    VALUES (pg_temp.s('wallet')::uuid, 'du_probe_mr5', 300, v_cur, 'opened', now());
    PERFORM pg_temp.ok(pg_temp.expected(v_cur) = v_before - 1000, '2 an open dispute''s withdrawn funds are out');
    UPDATE finance.chargebacks SET funds_reinstated_at = now() WHERE provider_ref = 'du_probe_mr5';
    PERFORM pg_temp.ok(pg_temp.expected(v_cur) = v_before - 700, '2 reinstated, they are back');
END $$;
-- #endregion

-- #region 3–5. The service doors (as service_role)
DO $$
DECLARE
    v_w jsonb;
    v_l jsonb;
    v_r1 jsonb;
    v_r2 jsonb;
    v_r3 jsonb;
    v_r4 jsonb;
    v_got text;
    v_t0 timestamptz := '2026-01-01T00:00:00Z';
    v_t1 timestamptz := '2026-01-02T00:00:00Z';
    v_t2 timestamptz := '2026-01-03T00:00:00Z';
    v_t3 timestamptz := '2026-01-04T00:00:00Z';
    v_rows bigint;
    v_items bigint;
    v_logs bigint;
    v_pay_at timestamptz := (SELECT succeeded_at FROM finance.inbound_payments WHERE id = pg_temp.s('pay')::uuid);
    v_conn jsonb := jsonb_build_array(jsonb_build_object(
        'kind', 'amount_mismatch', 'detail', 'connected_account', 'stripe_object_id', 'acct_probeMr5',
        'stripe_amount_minor', 0, 'stripe_currency', 'GBP', 'ledger_amount_minor', 700, 'ledger_currency', 'GBP'));
BEGIN
    PERFORM pg_temp.act('service');
    v_w := finance.stripe_reconciliation_window(true);
    PERFORM pg_temp.ok(v_w ->> 'run_id' IS NULL AND (v_w ->> 'window_end')::timestamptz = to_timestamp(0),
        '3 a mode''s first run starts at the epoch');

    v_l := finance.stripe_reconciliation_ledger(true, v_pay_at - interval '1 minute', v_pay_at + interval '1 minute',
        jsonb_build_object('payment_intents', jsonb_build_array('pi_probe_mr5_topup')));
    PERFORM pg_temp.ok(jsonb_array_length(v_l -> 'payments') = 1
        AND v_l -> 'payments' -> 0 ->> 'id' = pg_temp.s('pay')
        AND (v_l -> 'payments' -> 0 ->> 'received_minor')::bigint = 4200
        AND (v_l -> 'payments' -> 0 ->> 'credited')::boolean,
        '4 the ledger door finds the payment by its PaymentIntent');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(v_l -> 'window_facts') f
                                WHERE f ->> 'ref' = 'pi_probe_mr5_topup' AND (f ->> 'amount_minor')::bigint = 4200),
        '4 and lists it among the ledger''s Stripe facts in the window');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(v_l -> 'window_facts') f
                                WHERE f ->> 'ref' = 'tr_probe_mr5_sent' AND (f ->> 'amount_minor')::bigint = -700),
        '4 a sent transfer begun in the window is a ledger fact too, signed as the balance moves');
    PERFORM pg_temp.ok(jsonb_array_length(v_l -> 'expected') >= 1, '4 it carries the expected-balance view');
    v_l := finance.stripe_reconciliation_ledger(false, v_pay_at - interval '1 minute', v_pay_at + interval '1 minute', '{}'::jsonb);
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_l -> 'window_facts') f
                                    WHERE f ->> 'ref' = 'pi_probe_mr5_topup'),
        '4 a live payment is not a test-mode window''s fact');
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.stripe_reconciliation_ledger(true, %L, %L)', v_t1, v_t0));
    PERFORM pg_temp.ok(v_got LIKE '22023%', '4 a window that does not move forward is refused: ' || v_got);

    -- A balanced first run from the epoch.
    v_r1 := finance.record_stripe_reconciliation(pg_temp.run(to_timestamp(0), v_t1, true, '[]'::jsonb));
    PERFORM pg_temp.ok(NOT (v_r1 ->> 'replayed')::boolean AND v_r1 ->> 'status' = 'clean'
        AND (v_r1 ->> 'gap_count')::int = 0 AND (v_r1 ->> 'item_count')::int = 0,
        '5 a balanced run is recorded clean');
    PERFORM pg_temp.ok((SELECT available_minor = 800 AND pending_minor = 250 AND tail_net_minor = 50
                               AND account IS NULL AND currency = 'GBP' AND livemode
                          FROM finance.stripe_balance_snapshots WHERE run_id = (v_r1 ->> 'run_id')::uuid),
        '5 its snapshot is recorded per currency, upper-cased, with its tail');
    PERFORM pg_temp.ok((SELECT count(*) FROM ops.log_entries
                         WHERE scope = 'finance.stripe_reconciliation' AND level = 'metric'
                           AND data ->> 'run_id' = v_r1 ->> 'run_id') = 1,
        '5 a run writes one heartbeat');
    v_w := finance.stripe_reconciliation_window(true);
    PERFORM pg_temp.ok((v_w ->> 'window_end')::timestamptz = v_t1 AND v_w ->> 'run_id' = v_r1 ->> 'run_id'
        AND v_w -> 'positions' -> 'currencies' -> 'GBP' ->> 'stripe_end_minor' = '1000',
        '3 the next window starts where the last ended, with its positions');

    -- The same window again: replayed, nothing written.
    SELECT count(*) INTO v_rows FROM finance.stripe_balance_snapshots;
    SELECT count(*) INTO v_items FROM finance.stripe_reconciliation_items;
    SELECT count(*) INTO v_logs FROM ops.log_entries WHERE scope = 'finance.stripe_reconciliation';
    v_r2 := finance.record_stripe_reconciliation(pg_temp.run(to_timestamp(0), v_t1, false, v_conn));
    PERFORM pg_temp.ok((v_r2 ->> 'replayed')::boolean AND v_r2 ->> 'run_id' = v_r1 ->> 'run_id'
        AND (SELECT count(*) FROM finance.stripe_balance_snapshots) = v_rows
        AND (SELECT count(*) FROM finance.stripe_reconciliation_items) = v_items
        AND (SELECT count(*) FROM ops.log_entries WHERE scope = 'finance.stripe_reconciliation') = v_logs,
        '5 re-running a window replays the first run and adds nothing');

    -- A window that skips, or overlaps, the last one.
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.record_stripe_reconciliation(%L::jsonb)',
        pg_temp.run(v_t2, v_t3, true, '[]'::jsonb)));
    PERFORM pg_temp.ok(v_got LIKE 'P0001%window_gap%', '5 a window that skips is refused: ' || v_got);
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.record_stripe_reconciliation(%L::jsonb)',
        pg_temp.run(v_t0, v_t2, true, '[]'::jsonb)));
    PERFORM pg_temp.ok(v_got LIKE 'P0001%window_gap%', '5 and one that overlaps: ' || v_got);
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.record_stripe_reconciliation(%L::jsonb)',
        pg_temp.run(v_t2, v_t1, true, '[]'::jsonb)));
    PERFORM pg_temp.ok(v_got LIKE '22023%', '5 and one that ends before it starts');

    -- A run with a gap: a lost payment_intent.succeeded (stripe_only) and a connected account short.
    v_r3 := finance.record_stripe_reconciliation(pg_temp.run(v_t1, v_t2, false,
        jsonb_build_array(jsonb_build_object(
            'kind', 'stripe_only', 'detail', 'no_ledger_payment', 'stripe_object_id', 'ch_probe_mr5_lost',
            'balance_transaction_id', 'txn_probe_mr5_lost', 'stripe_type', 'charge',
            'stripe_amount_minor', 100, 'stripe_currency', 'gbp')) || v_conn));
    PERFORM pg_temp.ok(v_r3 ->> 'status' = 'gaps' AND (v_r3 ->> 'gap_count')::int = 1 AND (v_r3 ->> 'item_count')::int = 2,
        '5 a run with a gap is recorded as gaps, with its two items');
    PERFORM pg_temp.ok((SELECT count(*) FROM ops.log_entries
                         WHERE scope = 'finance.stripe_reconciliation' AND level = 'error'
                           AND data ->> 'run_id' = v_r3 ->> 'run_id' AND data ->> 'currency' = 'GBP'
                           AND (data ->> 'expected_gap_minor')::bigint = 100) = 1,
        '5 the gap writes one finance.stripe_reconciliation error, with its figures');
    PERFORM pg_temp.ok((SELECT kind = 'stripe_only' AND stripe_currency = 'GBP' AND stripe_amount_minor = 100
                          FROM finance.stripe_reconciliation_items WHERE stripe_object_id = 'ch_probe_mr5_lost'),
        '5 the lost charge is a stripe_only item');

    -- The connected account's mismatch, still open with the same figures, is not itemised again.
    v_r4 := finance.record_stripe_reconciliation(pg_temp.run(v_t2, v_t3, true, v_conn));
    PERFORM pg_temp.ok(v_r4 ->> 'status' = 'clean' AND (v_r4 ->> 'item_count')::int = 0
        AND (SELECT count(*) FROM finance.stripe_reconciliation_items WHERE stripe_object_id = 'acct_probeMr5') = 1,
        '5 an open connected-account mismatch is not itemised twice');
    PERFORM set_config('probe.item', (SELECT id::text FROM finance.stripe_reconciliation_items
                                       WHERE stripe_object_id = 'ch_probe_mr5_lost'), false);
    PERFORM set_config('probe.run', v_r3 ->> 'run_id', false);
    PERFORM pg_temp.act(NULL);
END $$;
-- #endregion

-- #region 6. The operator doors
DO $$
DECLARE
    v_got text;
    v_read jsonb;
    v_item jsonb;
    v_balances bigint := (SELECT sum(balance_cents) FROM finance.wallets);
BEGIN
    PERFORM pg_temp.act(pg_temp.s('user'));
    v_got := pg_temp.attempt('SELECT finance.read_stripe_reconciliation()');
    PERFORM pg_temp.ok(v_got LIKE '42501%', '6 a member cannot read the reconciliation (42501)');
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.resolve_stripe_reconciliation_item(%L, %L)', pg_temp.s('item'), 'mine'));
    PERFORM pg_temp.ok(v_got LIKE '42501%', '6 nor resolve an item (42501)');
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.record_stripe_reconciliation(%L::jsonb)', '{}'));
    PERFORM pg_temp.ok(v_got LIKE '42501%', '6 nor reach the record door (42501)');

    PERFORM pg_temp.act(pg_temp.s('op'));
    v_read := finance.read_stripe_reconciliation();
    PERFORM pg_temp.ok((v_read -> 'latest' ->> 'livemode')::boolean
        AND jsonb_typeof(v_read -> 'latest' -> 'identities') = 'array'
        AND jsonb_array_length(v_read -> 'runs') >= 3
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_read -> 'items') i WHERE i ->> 'id' = pg_temp.s('item'))
        AND (v_read ->> 'open_count')::int >= 2,
        '6 an operator reads the latest run, the runs and the open items');
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.resolve_stripe_reconciliation_item(%L, %L)', pg_temp.s('item'), '   '));
    PERFORM pg_temp.ok(v_got LIKE '22023%', '6 a resolution needs a note: ' || v_got);
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.resolve_stripe_reconciliation_item(%L, %L)',
        gen_random_uuid(), 'nothing'));
    PERFORM pg_temp.ok(v_got LIKE 'P0002%', '6 an unknown item is refused');
    v_item := finance.resolve_stripe_reconciliation_item(pg_temp.s('item')::uuid, '  Test-mode charge from before go-live.  ');
    PERFORM pg_temp.ok(v_item ->> 'note' = 'Test-mode charge from before go-live.'
        AND v_item ->> 'resolved_by' = pg_temp.s('op') AND v_item ->> 'resolved_at' IS NOT NULL,
        '6 an operator resolves an item with a note, as themselves');
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.resolve_stripe_reconciliation_item(%L, %L)', pg_temp.s('item'), 'again'));
    PERFORM pg_temp.ok(v_got LIKE 'P0001%already_resolved%', '6 once: ' || v_got);
    v_read := finance.read_stripe_reconciliation();
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_read -> 'items') i WHERE i ->> 'id' = pg_temp.s('item'))
        AND (v_read ->> 'resolved_count')::int >= 1,
        '6 a resolved item leaves the open list');
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok((SELECT sum(balance_cents) FROM finance.wallets) = v_balances,
        '6 resolving moved no money');
END $$;
-- #endregion

-- #region 7. Append-only
DO $$
DECLARE
    v_got text;
BEGIN
    v_got := pg_temp.attempt(pg_catalog.format('UPDATE finance.stripe_reconciliation_runs SET gap_count = 0 WHERE id = %L', pg_temp.s('run')));
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 a run is never rewritten');
    v_got := pg_temp.attempt(pg_catalog.format('DELETE FROM finance.stripe_balance_snapshots WHERE run_id = %L', pg_temp.s('run')));
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 a snapshot is never deleted');
    v_got := pg_temp.attempt(pg_catalog.format('UPDATE finance.stripe_reconciliation_items SET note = %L WHERE id = %L', 'rewritten', pg_temp.s('item')));
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 a resolved item is never resolved again');
    v_got := pg_temp.attempt(pg_catalog.format(
        'UPDATE finance.stripe_reconciliation_items SET stripe_amount_minor = 1, note = %L, resolved_at = now(), resolved_by = %L WHERE detail = %L',
        'x', pg_temp.s('op'), 'connected_account'));
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 a resolution changes nothing but the note, who and when');
    v_got := pg_temp.attempt(pg_catalog.format('DELETE FROM finance.stripe_reconciliation_items WHERE id = %L', pg_temp.s('item')));
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 an item is never deleted');
    v_got := pg_temp.attempt('TRUNCATE finance.stripe_reconciliation_items CASCADE');
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 nor truncated');
END $$;
-- #endregion

-- #region 8. Conservation
DO $$
BEGIN
    -- The fixture's own payout and chargeback move the identity by design (they were inserted directly);
    -- every other currency is exactly as it was.
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM finance.v_conservation_identity c
          LEFT JOIN probe_baseline b ON b.currency = c.currency
         WHERE c.currency <> pg_temp.s('cur')
           AND c.imbalance_minor IS DISTINCT FROM COALESCE(b.imbalance_minor, 0)),
        '8 every other currency''s imbalance is what it was before the probe');
END $$;
-- #endregion

ROLLBACK;
