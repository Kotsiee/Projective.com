-- =============================================================================================
-- Probe: an operator refunds a card payment from inside Projective, recorded with who and why, and
-- the money still moves only in the signed webhook (build-prompts/finance.md MR3; Decision #464).
--
--   1  the gate: a member is refused (42501), an operator whose sign-in is stale or absent is asked to
--      sign in again (`reauth_required`), and a payment from the other Stripe mode is refused
--   2  a settlement_mismatch payment: the door records the row first (who, why, how much, in the
--      currency Stripe received); its key replays it; a second ask above what is left is refused; the
--      simulated charge.refunded debits nothing, records no loss, links the row and resolves the ops
--      item; its replay changes nothing; refund.created marks the row succeeded
--   3  a credited top-up: a partial refund debits the wallet by that part and links its row; a request
--      above what is refundable is refused; a replayed event changes nothing
--   4  a payment with an open chargeback is refused
--   5  refund.failed gives back exactly what the refund took (card_refund_reversal), once
--   6  a refund made in the Stripe Dashboard is recorded from its event (`origin = 'stripe'`) and takes
--      its part of a refunded total that arrived before it
--   7  the row is never rewritten or deleted
--   8  the conservation identity is unchanged in every currency the probe touched
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/card_refund.sql
--
-- Fixtures: the first seeded platform operator (ops.admin_users) and the first seeded `user` wallet of
-- someone who is not one. Card payments are inserted as postgres and settled through
-- finance.settle_card_payment, as the webhook would. A clean run prints only PASS lines.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;
-- The pg_temp helpers below run as authenticated, and 00002500 gives a new function no PUBLIC EXECUTE;
-- this hands it back to the helpers alone, and rolls back with them.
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

-- Act as p_user (authenticated), signed in p_minutes ago (NULL: a token with no `amr`); with p_user
-- NULL, as postgres with no JWT.
CREATE FUNCTION pg_temp.act(p_user uuid, p_minutes integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_user IS NULL THEN
        PERFORM set_config('role', 'postgres', true);
        PERFORM set_config('request.jwt.claims', '', true);
        PERFORM set_config('request.jwt.claim.sub', '', true);
        RETURN;
    END IF;
    PERFORM set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
        'sub', p_user, 'role', 'authenticated',
        'amr', CASE WHEN p_minutes IS NOT NULL THEN jsonb_build_array(jsonb_build_object(
            'method', 'password',
            'timestamp', floor(extract(epoch FROM now() - make_interval(mins => p_minutes)))::bigint)) END))::text, true);
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('role', 'authenticated', true);
END $$;

-- What a statement raises, as `SQLSTATE message`, or `ok`.
CREATE FUNCTION pg_temp.attempt(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;
END $$;

CREATE FUNCTION pg_temp.bal(p_wallet uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT balance_cents FROM finance.wallets WHERE id = p_wallet;
$$;

CREATE FUNCTION pg_temp.refund(p_id uuid) RETURNS finance.card_refunds LANGUAGE sql AS $$
    SELECT * FROM finance.card_refunds WHERE id = p_id;
$$;

CREATE FUNCTION pg_temp.listed(p_payment uuid) RETURNS boolean LANGUAGE sql AS $$
    SELECT EXISTS (SELECT 1 FROM finance.v_ops_unledgered_payments WHERE payment_id = p_payment);
$$;

-- The identity's imbalance per currency now, to compare with the snapshot taken at the start.
CREATE FUNCTION pg_temp.imbalance(p_currency text) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE((SELECT imbalance_minor FROM finance.v_conservation_identity WHERE currency = p_currency), 0);
$$;

CREATE TEMP TABLE probe_baseline AS
    SELECT currency, imbalance_minor FROM finance.v_conservation_identity;

DO $$
DECLARE
    v_op uuid := (SELECT au.user_id FROM ops.admin_users au ORDER BY au.created_at, au.user_id LIMIT 1);
    v_w finance.wallets;
    v_other text;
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
    v_other := CASE WHEN v_w.currency = 'EUR' THEN 'USD' ELSE 'EUR' END;
    PERFORM set_config('probe.op', v_op::text, false);
    PERFORM set_config('probe.user', v_w.owner_id::text, false);
    PERFORM set_config('probe.wallet', v_w.id::text, false);
    PERFORM set_config('probe.cur', v_w.currency, false);
    PERFORM set_config('probe.other', v_other, false);
END $$;

-- A credited top-up of 10000 and a settlement held for reconciliation (it arrived as 5000 in another
-- currency), both settled through finance.settle_card_payment as the webhook would.
DO $$
DECLARE
    v_out jsonb;
    v_top uuid;
    v_mis uuid;
BEGIN
    INSERT INTO finance.inbound_payments (purpose, wallet_id, amount_cents, currency, provider_ref, idempotency_key, created_by)
    VALUES ('wallet_topup', pg_temp.s('wallet')::uuid, 10000, pg_temp.s('cur'), 'pi_probe_mr3_topup', 'probe-mr3-topup',
            pg_temp.s('user')::uuid)
    RETURNING id INTO v_top;
    v_out := finance.settle_card_payment('evt_probe_mr3_settle_top', 'pi_probe_mr3_topup', 10000, pg_temp.s('cur'), false);
    PERFORM pg_temp.ok(v_out ->> 'outcome' = 'applied', '0 the top-up settles (credited 10000)');

    INSERT INTO finance.inbound_payments (purpose, wallet_id, amount_cents, currency, provider_ref, idempotency_key, created_by)
    VALUES ('wallet_topup', pg_temp.s('wallet')::uuid, 5000, pg_temp.s('cur'), 'pi_probe_mr3_mismatch', 'probe-mr3-mismatch',
            pg_temp.s('user')::uuid)
    RETURNING id INTO v_mis;
    v_out := finance.settle_card_payment('evt_probe_mr3_settle_mis', 'pi_probe_mr3_mismatch', 5000, pg_temp.s('other'), false);
    PERFORM pg_temp.ok(v_out ->> 'reconciliation' = 'settlement_mismatch' AND pg_temp.listed(v_mis),
        '0 the mismatch is held for reconciliation and listed on v_ops_unledgered_payments');
    PERFORM set_config('probe.top', v_top::text, false);
    PERFORM set_config('probe.mis', v_mis::text, false);
    PERFORM set_config('probe.bal0', pg_temp.bal(pg_temp.s('wallet')::uuid)::text, false);
END $$;
-- #endregion

-- #region 1. The gate
DO $$
DECLARE
    v_got text;
BEGIN
    PERFORM pg_temp.act(pg_temp.s('user')::uuid, 1);
    v_got := pg_temp.attempt(pg_catalog.format(
        'SELECT finance.begin_card_refund(%L, 100, %L, %L, false)', pg_temp.s('top'), 'mine', 'probe-mr3-key-member'));
    PERFORM pg_temp.ok(v_got LIKE '42501%', '1 a member cannot start a card refund (42501): ' || v_got);
    v_got := pg_temp.attempt(pg_catalog.format('SELECT finance.quote_card_refund(%L)', pg_temp.s('top')));
    PERFORM pg_temp.ok(v_got LIKE '42501%', '1 nor read its quote (42501)');
    v_got := pg_temp.attempt('SELECT finance.read_unledgered_payments()');
    PERFORM pg_temp.ok(v_got LIKE '42501%', '1 nor read the unledgered payments (42501)');

    PERFORM pg_temp.act(pg_temp.s('op')::uuid, 30);
    v_got := pg_temp.attempt(pg_catalog.format(
        'SELECT finance.begin_card_refund(%L, 100, %L, %L, false)', pg_temp.s('top'), 'support agreed', 'probe-mr3-key-stale'));
    PERFORM pg_temp.ok(v_got = 'P0001 reauth_required', '1 an operator signed in 30 minutes ago is asked to sign in again: ' || v_got);
    PERFORM pg_temp.act(pg_temp.s('op')::uuid, NULL);
    v_got := pg_temp.attempt(pg_catalog.format(
        'SELECT finance.begin_card_refund(%L, 100, %L, %L, false)', pg_temp.s('top'), 'support agreed', 'probe-mr3-key-noamr'));
    PERFORM pg_temp.ok(v_got = 'P0001 reauth_required', '1 so is one whose token carries no sign-in time');

    PERFORM pg_temp.act(pg_temp.s('op')::uuid, 1);
    v_got := pg_temp.attempt(pg_catalog.format(
        'SELECT finance.begin_card_refund(%L, 100, %L, %L, true)', pg_temp.s('top'), 'support agreed', 'probe-mr3-key-live'));
    PERFORM pg_temp.ok(v_got LIKE 'PC409%other Stripe mode%', '1 a test-mode payment refused from live mode: ' || v_got);
    v_got := pg_temp.attempt(pg_catalog.format(
        'SELECT finance.begin_card_refund(%L, 100, %L, %L, false)', pg_temp.s('top'), '   ', 'probe-mr3-key-noreason'));
    PERFORM pg_temp.ok(v_got LIKE '22023 reason:%', '1 a refund needs a reason: ' || v_got);
    PERFORM pg_temp.act(NULL, NULL);
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM finance.card_refunds), '1 no refused request left a row');
END $$;
-- #endregion

-- #region 2. A settlement_mismatch payment
DO $$
DECLARE
    v_mis uuid := pg_temp.s('mis')::uuid;
    v_wallet uuid := pg_temp.s('wallet')::uuid;
    v_quote jsonb;
    v_row jsonb;
    v_again jsonb;
    v_got text;
    v_out jsonb;
    v_r finance.card_refunds;
    v_lines bigint;
BEGIN
    PERFORM pg_temp.act(pg_temp.s('op')::uuid, 1);
    v_quote := finance.quote_card_refund(v_mis::text);
    PERFORM pg_temp.ok(v_quote ->> 'refund_case' = 'unledgered' AND v_quote ->> 'problem' = 'settlement_mismatch'
        AND (v_quote ->> 'ledgered')::boolean = false AND (v_quote ->> 'refundable_minor')::bigint = 5000
        AND v_quote ->> 'currency' = pg_temp.s('other') AND (v_quote ->> 'sign_in_fresh')::boolean,
        '2 the quote: unledgered, 5000 refundable in the currency Stripe received, sign-in fresh');
    v_row := finance.begin_card_refund(v_mis, 5000, 'Settled in the wrong currency; returned to the card', 'probe-mr3-key-mis', false);
    PERFORM set_config('probe.rmis', v_row ->> 'id', false);
    v_again := finance.begin_card_refund(v_mis, 5000, 'Settled in the wrong currency; returned to the card', 'probe-mr3-key-mis', false);
    PERFORM pg_temp.ok((v_again ->> 'replayed')::boolean AND v_again ->> 'id' = v_row ->> 'id',
        '2 the same key replays the row it made');
    v_got := pg_temp.attempt(pg_catalog.format(
        'SELECT finance.begin_card_refund(%L, 4000, %L, %L, false)', v_mis, 'x', 'probe-mr3-key-mis'));
    PERFORM pg_temp.ok(v_got LIKE 'PC409 idempotencyKey:%', '2 the same key with a different amount is refused');
    v_got := pg_temp.attempt(pg_catalog.format(
        'SELECT finance.begin_card_refund(%L, 1, %L, %L, false)', v_mis, 'again', 'probe-mr3-key-mis-2'));
    PERFORM pg_temp.ok(v_got LIKE '22023 amountMinor:%', '2 a second ask above what is left (0) is refused: ' || v_got);
    v_row := finance.record_card_refund_attempt((v_row ->> 'id')::uuid, 're_probe_mr3_mis', NULL);
    PERFORM pg_temp.act(NULL, NULL);

    v_r := pg_temp.refund(pg_temp.s('rmis')::uuid);
    PERFORM pg_temp.ok(v_r.origin = 'operator' AND v_r.refund_case = 'unledgered' AND v_r.amount_minor = 5000
        AND v_r.currency = pg_temp.s('other') AND v_r.requested_by = pg_temp.s('op')::uuid
        AND v_r.reason LIKE 'Settled in the wrong currency%' AND v_r.status = 'requested'
        AND v_r.provider_ref = 're_probe_mr3_mis' AND v_r.applied_minor = 0
        AND (SELECT pg_catalog.count(*) FROM finance.card_refunds WHERE payment_id = v_mis) = 1
        AND EXISTS (SELECT 1 FROM security.audit_logs a WHERE a.entity_id = v_r.id AND a.action = 'finance.card_refund_requested'),
        '2 the row is recorded first: who, why, 5000, the received currency, bound to its re_, audited');

    v_lines := (SELECT pg_catalog.count(*) FROM finance.transactions WHERE wallet_id = v_wallet);
    v_out := finance.record_charge_refunded('evt_probe_mr3_mis_refunded', 'pi_probe_mr3_mismatch', 5000, pg_temp.s('other'), NULL, false);
    SELECT * INTO v_r FROM finance.card_refunds WHERE id = pg_temp.s('rmis')::uuid;
    PERFORM pg_temp.ok(v_out ->> 'outcome' = 'unmatched' AND (v_out ->> 'debited_cents')::bigint = 0
        AND pg_temp.bal(v_wallet) = pg_temp.s('bal0')::bigint
        AND (SELECT pg_catalog.count(*) FROM finance.transactions WHERE wallet_id = v_wallet) = v_lines
        AND (SELECT refund_unrecovered_cents FROM finance.inbound_payments WHERE id = v_mis) = 0
        AND (SELECT refunded_cents FROM finance.inbound_payments WHERE id = v_mis) = 0
        AND (SELECT refunded_unledgered_cents FROM finance.inbound_payments WHERE id = v_mis) = 5000,
        '2 its charge.refunded debits nothing and records no loss; the refund is recorded as unledgered');
    PERFORM pg_temp.ok(v_r.applied_minor = 5000 AND v_r.debited_minor = 0 AND v_r.unrecovered_minor = 0,
        '2 the refund links to its row (5000 applied, none debited, none lost)');
    PERFORM pg_temp.ok(NOT pg_temp.listed(v_mis), '2 the ops item is resolved: the payment leaves v_ops_unledgered_payments');

    v_out := finance.record_charge_refunded('evt_probe_mr3_mis_refunded', 'pi_probe_mr3_mismatch', 5000, pg_temp.s('other'), NULL, false);
    PERFORM pg_temp.ok(v_out ->> 'outcome' = 'replayed' AND pg_temp.bal(v_wallet) = pg_temp.s('bal0')::bigint
        AND (SELECT refunded_unledgered_cents FROM finance.inbound_payments WHERE id = v_mis) = 5000
        AND pg_temp.refund(pg_temp.s('rmis')::uuid) = v_r,
        '2 the replayed charge.refunded changes nothing');

    v_out := finance.record_refund_event('evt_probe_mr3_mis_created', 'refund.created', 're_probe_mr3_mis', 'pi_probe_mr3_mismatch',
        5000, pg_temp.s('other'), 'succeeded', NULL, pg_temp.s('rmis')::uuid, false);
    PERFORM pg_temp.ok(v_out ->> 'outcome' = 'applied' AND (pg_temp.refund(pg_temp.s('rmis')::uuid)).status = 'succeeded'
        AND (pg_temp.refund(pg_temp.s('rmis')::uuid)).settled_at IS NOT NULL,
        '2 refund.created marks it succeeded');
    PERFORM pg_temp.ok(pg_temp.imbalance(pg_temp.s('other'))
        = COALESCE((SELECT imbalance_minor FROM probe_baseline WHERE currency = pg_temp.s('other')), 0),
        '2 the conservation identity in the received currency is unchanged');
END $$;
-- #endregion

-- #region 3. A credited top-up, refunded in part
DO $$
DECLARE
    v_top uuid := pg_temp.s('top')::uuid;
    v_wallet uuid := pg_temp.s('wallet')::uuid;
    v_quote jsonb;
    v_row jsonb;
    v_got text;
    v_out jsonb;
    v_r finance.card_refunds;
BEGIN
    PERFORM pg_temp.act(pg_temp.s('op')::uuid, 1);
    v_quote := finance.quote_card_refund('pi_probe_mr3_topup');
    PERFORM pg_temp.ok(v_quote ->> 'refund_case' = 'topup_return' AND (v_quote ->> 'ledgered')::boolean
        AND (v_quote ->> 'refundable_minor')::bigint = 10000 AND v_quote ->> 'payment_id' = v_top::text,
        '3 the quote finds the top-up by its PaymentIntent: a top-up return, 10000 refundable');
    v_row := finance.begin_card_refund(v_top, 3000, 'Support agreed to return part of an unspent top-up', 'probe-mr3-key-top-1', false);
    PERFORM set_config('probe.rtop', v_row ->> 'id', false);
    v_got := pg_temp.attempt(pg_catalog.format(
        'SELECT finance.begin_card_refund(%L, 7001, %L, %L, false)', v_top, 'the rest and one', 'probe-mr3-key-top-2'));
    PERFORM pg_temp.ok(v_got LIKE '22023 amountMinor:%', '3 a request above the refundable 7000 is refused: ' || v_got);
    PERFORM pg_temp.ok((finance.quote_card_refund(v_top::text) ->> 'refundable_minor')::bigint = 7000,
        '3 the quote counts what is already asked (10000 − 3000)');
    PERFORM finance.record_card_refund_attempt((v_row ->> 'id')::uuid, 're_probe_mr3_top_1', NULL);
    PERFORM pg_temp.act(NULL, NULL);

    v_out := finance.record_charge_refunded('evt_probe_mr3_top_refunded', 'pi_probe_mr3_topup', 3000, pg_temp.s('cur'), NULL, false);
    v_r := pg_temp.refund(pg_temp.s('rtop')::uuid);
    PERFORM pg_temp.ok(v_out ->> 'outcome' = 'applied' AND (v_out ->> 'debited_cents')::bigint = 3000
        AND pg_temp.bal(v_wallet) = pg_temp.s('bal0')::bigint - 3000
        AND (SELECT refunded_cents FROM finance.inbound_payments WHERE id = v_top) = 3000,
        '3 the partial refund debits the wallet by that part (3000)');
    PERFORM pg_temp.ok(v_r.applied_minor = 3000 AND v_r.debited_minor = 3000 AND v_r.unrecovered_minor = 0,
        '3 and links to the row Projective asked for');
    v_out := finance.record_charge_refunded('evt_probe_mr3_top_refunded', 'pi_probe_mr3_topup', 3000, pg_temp.s('cur'), NULL, false);
    PERFORM pg_temp.ok(v_out ->> 'outcome' = 'replayed' AND pg_temp.bal(v_wallet) = pg_temp.s('bal0')::bigint - 3000
        AND pg_temp.refund(pg_temp.s('rtop')::uuid) = v_r,
        '3 a replayed event changes nothing');
    v_out := finance.record_charge_refunded('evt_probe_mr3_top_refunded_dup', 'pi_probe_mr3_topup', 3000, pg_temp.s('cur'), NULL, false);
    PERFORM pg_temp.ok((v_out ->> 'debited_cents')::bigint = 0 AND pg_temp.bal(v_wallet) = pg_temp.s('bal0')::bigint - 3000,
        '3 another event with the same running total debits nothing');
    PERFORM pg_temp.ok(pg_temp.imbalance(pg_temp.s('cur'))
        = COALESCE((SELECT imbalance_minor FROM probe_baseline WHERE currency = pg_temp.s('cur')), 0),
        '3 the conservation identity is unchanged');
END $$;
-- #endregion

-- #region 4. An open chargeback refuses
SAVEPOINT s_chargeback;
DO $$
DECLARE
    v_got text;
BEGIN
    PERFORM finance.record_dispute_opened('evt_probe_mr3_dispute', 'dp_probe_mr3', 'pi_probe_mr3_topup', 1000,
        pg_temp.s('cur'), 'fraudulent', false);
    PERFORM pg_temp.act(pg_temp.s('op')::uuid, 1);
    PERFORM pg_temp.ok((finance.quote_card_refund(pg_temp.s('top')) ->> 'chargeback_open')::boolean,
        '4 the quote sees the open chargeback');
    v_got := pg_temp.attempt(pg_catalog.format(
        'SELECT finance.begin_card_refund(%L, 1000, %L, %L, false)', pg_temp.s('top'), 'support agreed', 'probe-mr3-key-cb'));
    PERFORM pg_temp.ok(v_got LIKE 'PC409%chargeback%', '4 a payment with an open chargeback is refused: ' || v_got);
    PERFORM pg_temp.act(NULL, NULL);
END $$;
ROLLBACK TO SAVEPOINT s_chargeback;
-- #endregion

-- #region 5. A refund that fails is given back, once
DO $$
DECLARE
    v_top uuid := pg_temp.s('top')::uuid;
    v_wallet uuid := pg_temp.s('wallet')::uuid;
    v_out jsonb;
    v_r finance.card_refunds;
BEGIN
    v_out := finance.record_refund_event('evt_probe_mr3_top_failed', 'refund.failed', 're_probe_mr3_top_1', 'pi_probe_mr3_topup',
        3000, pg_temp.s('cur'), 'failed', 'lost_or_stolen_card', NULL, false);
    v_r := pg_temp.refund(pg_temp.s('rtop')::uuid);
    PERFORM pg_temp.ok(v_out ->> 'outcome' = 'applied' AND (v_out ->> 'reversed_minor')::bigint = 3000
        AND v_r.status = 'failed' AND v_r.failure_reason = 'lost_or_stolen_card' AND v_r.reversed_at IS NOT NULL,
        '5 refund.failed marks the row failed and gives its 3000 back');
    PERFORM pg_temp.ok(pg_temp.bal(v_wallet) = pg_temp.s('bal0')::bigint
        AND EXISTS (SELECT 1 FROM finance.transactions t WHERE t.wallet_id = v_wallet AND t.reason = 'card_refund_reversal'
                     AND t.direction = 'credit' AND t.amount_cents = 3000 AND t.ref_id = v_r.id)
        AND (SELECT refunded_cents FROM finance.inbound_payments WHERE id = v_top) = 0,
        '5 the wallet is credited card_refund_reversal 3000; the payment reads nothing refunded');
    PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM ops.log_entries l
                                WHERE l.scope = 'finance.record_refund_event' AND l.client_id = 'stripe:evt_probe_mr3_top_failed'
                                  AND l.level = 'error'),
        '5 ops is told to return the money another way');
    v_out := finance.record_refund_event('evt_probe_mr3_top_failed', 'refund.failed', 're_probe_mr3_top_1', 'pi_probe_mr3_topup',
        3000, pg_temp.s('cur'), 'failed', 'lost_or_stolen_card', NULL, false);
    v_out := finance.record_refund_event('evt_probe_mr3_top_failed_again', 'refund.updated', 're_probe_mr3_top_1', 'pi_probe_mr3_topup',
        3000, pg_temp.s('cur'), 'succeeded', NULL, NULL, false);
    PERFORM pg_temp.ok(pg_temp.bal(v_wallet) = pg_temp.s('bal0')::bigint AND (pg_temp.refund(pg_temp.s('rtop')::uuid)).status = 'failed'
        AND (SELECT pg_catalog.count(*) FROM finance.transactions WHERE wallet_id = v_wallet AND reason = 'card_refund_reversal') = 1,
        '5 a replay, or a later event claiming success, gives nothing back twice and never revives it');
    PERFORM pg_temp.ok(pg_temp.imbalance(pg_temp.s('cur'))
        = COALESCE((SELECT imbalance_minor FROM probe_baseline WHERE currency = pg_temp.s('cur')), 0),
        '5 the conservation identity is unchanged');
END $$;
-- #endregion

-- #region 6. A refund made in the Stripe Dashboard
DO $$
DECLARE
    v_top uuid := pg_temp.s('top')::uuid;
    v_wallet uuid := pg_temp.s('wallet')::uuid;
    v_out jsonb;
    v_r finance.card_refunds;
BEGIN
    -- The refunded total arrives before the refund's own event.
    v_out := finance.record_charge_refunded('evt_probe_mr3_dash_refunded', 'pi_probe_mr3_topup', 1000, pg_temp.s('cur'), NULL, false);
    PERFORM pg_temp.ok((v_out ->> 'debited_cents')::bigint = 1000 AND pg_temp.bal(v_wallet) = pg_temp.s('bal0')::bigint - 1000,
        '6 a Dashboard refund of 1000 debits the wallet 1000');
    v_out := finance.record_refund_event('evt_probe_mr3_dash_created', 'refund.created', 're_probe_mr3_dash', 'pi_probe_mr3_topup',
        1000, pg_temp.s('cur'), 'succeeded', NULL, NULL, false);
    SELECT * INTO v_r FROM finance.card_refunds WHERE provider_ref = 're_probe_mr3_dash';
    PERFORM pg_temp.ok(v_r.origin = 'stripe' AND v_r.requested_by IS NULL AND v_r.reason IS NULL AND v_r.status = 'succeeded'
        AND v_r.applied_minor = 1000 AND v_r.debited_minor = 1000 AND v_r.payment_id = v_top,
        '6 its event records it (origin stripe, no operator) and it takes its 1000 of the total');
    PERFORM pg_temp.ok(pg_temp.imbalance(pg_temp.s('cur'))
        = COALESCE((SELECT imbalance_minor FROM probe_baseline WHERE currency = pg_temp.s('cur')), 0),
        '6 the conservation identity is unchanged');
END $$;
-- #endregion

-- #region 7. Never rewritten, never deleted
DO $$
DECLARE
    v_got text;
BEGIN
    v_got := pg_temp.attempt(pg_catalog.format('UPDATE finance.card_refunds SET amount_minor = 1 WHERE id = %L', pg_temp.s('rmis')));
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 the amount asked never changes');
    v_got := pg_temp.attempt(pg_catalog.format('UPDATE finance.card_refunds SET provider_ref = %L WHERE id = %L', 're_other', pg_temp.s('rmis')));
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 the processor id is bound once');
    v_got := pg_temp.attempt(pg_catalog.format('UPDATE finance.card_refunds SET status = %L WHERE id = %L', 'requested', pg_temp.s('rtop')));
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 a failed refund stays failed');
    v_got := pg_temp.attempt(pg_catalog.format('DELETE FROM finance.card_refunds WHERE id = %L', pg_temp.s('rmis')));
    PERFORM pg_temp.ok(v_got LIKE '55000%', '7 a refund is never deleted');
    PERFORM pg_temp.act(pg_temp.s('op')::uuid, 1);
    v_got := pg_temp.attempt('SELECT 1 FROM finance.card_refunds');
    PERFORM pg_temp.ok(v_got LIKE '42501%', '7 no client role reads the table, an operator included');
    PERFORM pg_temp.act(NULL, NULL);
END $$;
-- #endregion

-- #region 8. Conservation
DO $$
BEGIN
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM finance.v_conservation_identity c
          LEFT JOIN probe_baseline b ON b.currency = c.currency
         WHERE c.imbalance_minor IS DISTINCT FROM COALESCE(b.imbalance_minor, 0)),
        '8 every currency''s imbalance is what it was before the probe');
END $$;
-- #endregion

ROLLBACK;
