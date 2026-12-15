-- =============================================================================================
-- Probe: the shadow double-entry journal (Decision #337, ruling M2 (B); Decision #463; FBP MR8a, MR8b).
-- Every movement is posted twice, as one entry that balances per currency, by the money primitives
-- and the doors that move money without a wallet leg, in the same transaction; an unbalanced entry is
-- refused at commit (trg_journal_lines_balanced, PL422). finance.v_trial_balance and
-- finance.v_journal_ties (00003004) prove the journal against the single-entry books.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/journal_balance.sql
--
-- A clean run prints only PASS notices; any failure raises `PROBE FAIL: …` and aborts.
--
--   1  shape: the three tables have RLS on and no client privilege; the posting core and the nightly
--      check are not a client's to call; the journal is append-only (PL403); the chart refuses an
--      account it does not hold; a subledger line names its wallet and no other line does; every
--      ledger reason but the simulator's is placed by finance.fn_journal_contra
--   2  the seeded database: the trial balance nets to zero per currency, every tie to the books is 0,
--      no wallet drifts from its subledger, every entry balances
--   3  an unbalanced entry is refused when its transaction commits; a balanced one is not
--   4  the primitives: a credit, a debit, a pending credit and a conversion leg each post ONE entry,
--      the wallet's line and its counterpart; a transfer named as one source is one entry
--   5  the escrow doors: a hold (price and the client's service fee), a release (commission and service
--      fee both into fee_revenue), a refund, a Fair Exit split (the unearned service fee back to the
--      payer as `service_fee_refund`) and the pending window's sweep each post one balanced entry per
--      escrow, and no tie moves
--   6  the remaining doors: a card refund (and its uncovered part), a lost chargeback, and a payout
--      from its debit through its transfer, a partial reversal and a refused transfer, each balanced,
--      no tie moved
--   7  the nightly check logs one row per currency (scope finance.journal) and corrects nothing; the
--      operator read carries the journal; and every entry this transaction posted balances
-- =============================================================================================

\set ON_ERROR_STOP on

BEGIN;
-- The pg_temp helpers below run as authenticated, and 00002500 gives a new function no PUBLIC
-- EXECUTE; this hands it back to the helpers alone, and rolls back with them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers (as postgres)
CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'PROBE FAIL: %', p_label;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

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

CREATE FUNCTION pg_temp.as_user(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    PERFORM set_config('request.jwt.claims', pg_temp.step_up_claims(p_user)::text, true);
    PERFORM set_config('role', 'authenticated', true);
END $$;

CREATE FUNCTION pg_temp.as_postgres() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('role', 'postgres', true);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;

-- Every tie's gap now, as {"<currency>/<tie>": gap}, zero gaps left out.
CREATE FUNCTION pg_temp.gaps() RETURNS jsonb LANGUAGE sql AS $$
    SELECT COALESCE(jsonb_object_agg(t.currency || '/' || t.tie, t.gap_minor), '{}'::jsonb)
      FROM finance.v_journal_ties t WHERE t.gap_minor <> 0;
$$;

-- The entries this transaction posted that do not balance in some currency.
CREATE FUNCTION pg_temp.unbalanced() RETURNS bigint LANGUAGE sql AS $$
    SELECT count(*) FROM (
        SELECT l.entry_id
          FROM finance.journal_lines l
          JOIN finance.journal_entries e ON e.id = l.entry_id
          JOIN finance.journal_accounts a ON a.id = l.account_id
         WHERE e.txid = txid_current()
         GROUP BY l.entry_id, a.currency
        HAVING sum(l.debit_minor) <> sum(l.credit_minor)) x;
$$;

-- How many entries this transaction posted for a source, and its lines as [code:debit:credit] sorted.
CREATE FUNCTION pg_temp.entries(p_kind text, p_id uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT count(*) FROM finance.journal_entries e
     WHERE e.txid = txid_current() AND e.source_kind = p_kind AND e.source_id = p_id;
$$;
CREATE FUNCTION pg_temp.lines(p_kind text, p_id uuid) RETURNS text[] LANGUAGE sql AS $$
    SELECT COALESCE(array_agg(a.code || ':' || l.debit_minor || ':' || l.credit_minor ORDER BY a.code, l.debit_minor, l.credit_minor), '{}')
      FROM finance.journal_lines l
      JOIN finance.journal_entries e ON e.id = l.entry_id
      JOIN finance.journal_accounts a ON a.id = l.account_id
     WHERE e.txid = txid_current() AND e.source_kind = p_kind AND e.source_id = p_id;
$$;

-- A settled card payment into a wallet, credited through fn_wallet_credit as settle_card_payment
-- credits one, so the cash it brings in is in the books (in_cash) and in the journal alike.
CREATE FUNCTION pg_temp.settled(p_key text, p_wallet uuid, p_amount bigint) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
    w finance.wallets;
    v_id uuid;
    v_tx uuid;
BEGIN
    SELECT * INTO w FROM finance.wallets WHERE id = p_wallet;
    INSERT INTO finance.inbound_payments (purpose, wallet_id, amount_cents, currency, status, lock_status,
        provider, provider_ref, idempotency_key, created_by)
    VALUES ('wallet_topup', p_wallet, p_amount, upper(w.currency), 'processing', 'not_applicable',
        'stripe', 'pi_probe_jb_' || p_key, 'probe-jb-' || p_key,
        COALESCE((SELECT u.user_id FROM org.users_public u WHERE u.user_id = w.owner_id),
                 (SELECT b.owner_user_id FROM org.business_profiles b WHERE b.id = w.owner_id),
                 (SELECT u.user_id FROM org.users_public u ORDER BY u.user_id LIMIT 1)))
    RETURNING id INTO v_id;
    PERFORM finance.fn_wallet_credit(w.owner_id, w.owner_type, w.currency, p_amount, 'topup', 'inbound_payments', v_id);
    SELECT t.id INTO v_tx FROM finance.transactions t
     WHERE t.ref_table = 'inbound_payments' AND t.ref_id = v_id ORDER BY t.created_at DESC LIMIT 1;
    UPDATE finance.inbound_payments
       SET status = 'succeeded', succeeded_at = now(), transaction_id = v_tx, amount_received_cents = p_amount
     WHERE id = v_id;
    RETURN v_id;
END $$;

CREATE TEMP TABLE gaps_before AS SELECT pg_temp.gaps() AS g;
-- #endregion

-- #region 1. Shape and guards
DO $$
DECLARE
    v_role text;
    v_table text;
    v_reason text;
    v_reasons text[];
    v_placed boolean;
    v_wallet uuid := (SELECT id FROM finance.wallets ORDER BY id LIMIT 1);
    v_entry uuid;
BEGIN
    FOREACH v_table IN ARRAY ARRAY['journal_accounts', 'journal_entries', 'journal_lines'] LOOP
        PERFORM pg_temp.check((SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = ('finance.' || v_table)::regclass),
            '1 finance.' || v_table || ' has RLS on');
        FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
            PERFORM pg_temp.check(NOT has_table_privilege(v_role, 'finance.' || v_table, 'SELECT')
                AND NOT has_table_privilege(v_role, 'finance.' || v_table, 'INSERT'),
                '1 ' || v_role || ' can neither read nor write finance.' || v_table);
        END LOOP;
    END LOOP;
    PERFORM pg_temp.check(NOT has_function_privilege('authenticated', 'finance.fn_journal_post(uuid, text, text, uuid, bigint, bigint)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'finance.fn_journal_move(text, uuid, text, text, text, bigint, uuid, uuid)', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'finance.fn_journal_begin(text, uuid)', 'EXECUTE'),
        '1 the posting core is internal: authenticated can call none of it');
    PERFORM pg_temp.check(has_function_privilege('service_role', 'finance.fn_check_journal()', 'EXECUTE')
        AND NOT has_function_privilege('authenticated', 'finance.fn_check_journal()', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'finance.fn_check_journal()', 'EXECUTE'),
        '1 the nightly check is the service role''s only');

    BEGIN
        UPDATE finance.journal_lines SET debit_minor = debit_minor WHERE id = (SELECT id FROM finance.journal_lines LIMIT 1);
        RAISE EXCEPTION 'PROBE FAIL: 1 a journal line was updated';
    EXCEPTION WHEN SQLSTATE 'PL403' THEN NULL;
    END;
    BEGIN
        DELETE FROM finance.journal_entries WHERE id = (SELECT id FROM finance.journal_entries LIMIT 1);
        RAISE EXCEPTION 'PROBE FAIL: 1 a journal entry was deleted';
    EXCEPTION WHEN SQLSTATE 'PL403' THEN NULL;
    END;
    BEGIN
        TRUNCATE finance.journal_accounts CASCADE;
        RAISE EXCEPTION 'PROBE FAIL: 1 the chart was truncated';
    EXCEPTION WHEN SQLSTATE 'PL403' THEN NULL;
    END;
    BEGIN
        UPDATE finance.journal_accounts SET code = code WHERE id = (SELECT id FROM finance.journal_accounts LIMIT 1);
        RAISE EXCEPTION 'PROBE FAIL: 1 an account was updated';
    EXCEPTION WHEN SQLSTATE 'PL403' THEN NULL;
    END;
    PERFORM pg_temp.check(true, '1 the journal is append-only: UPDATE, DELETE and TRUNCATE refused PL403');

    BEGIN
        INSERT INTO finance.journal_accounts (code, currency, kind, system) VALUES ('suspense', 'USD', 'liability', true);
        RAISE EXCEPTION 'PROBE FAIL: 1 an account outside the chart was created';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        PERFORM finance.fn_journal_account('suspense', 'USD');
        RAISE EXCEPTION 'PROBE FAIL: 1 a door invented an account';
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
    PERFORM pg_temp.check(true, '1 the chart refuses an account it does not hold (CHECK and door, 22023)');

    v_entry := finance.fn_journal_entry('probe', gen_random_uuid());
    BEGIN
        PERFORM finance.fn_journal_post(v_entry, 'wallet_liability', 'USD', NULL, 1, 0);
        RAISE EXCEPTION 'PROBE FAIL: 1 a wallet_liability line named no wallet';
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
    BEGIN
        PERFORM finance.fn_journal_post(v_entry, 'fee_revenue', 'USD', v_wallet, 1, 0);
        RAISE EXCEPTION 'PROBE FAIL: 1 a fee_revenue line named a wallet';
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
    PERFORM pg_temp.check(true, '1 a subledger line names its wallet and no other line does (22023)');
    PERFORM pg_temp.check(NOT EXISTS (
        SELECT 1 FROM finance.journal_lines l JOIN finance.journal_accounts a ON a.id = l.account_id
         WHERE (l.wallet_id IS NULL) = (a.code IN ('wallet_liability', 'pending_liability'))),
        '1 every stored line keeps that rule');

    SELECT array_agg(m[1]) INTO v_reasons
      FROM regexp_matches((SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
                             WHERE c.conrelid = 'finance.transactions'::regclass AND c.contype = 'c'
                               AND pg_get_constraintdef(c.oid) LIKE '%escrow_hold%'), '''([a-z_]+)''', 'g') AS m;
    FOREACH v_reason IN ARRAY v_reasons LOOP
        v_placed := false;
        BEGIN
            PERFORM finance.fn_journal_contra('credit', v_reason, NULL, false);
            v_placed := true;
        EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
        END;
        BEGIN
            PERFORM finance.fn_journal_contra('debit', v_reason, NULL, false);
            v_placed := true;
        EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
        END;
        IF v_placed = (v_reason LIKE 'simulated\_%') THEN
            RAISE EXCEPTION 'PROBE FAIL: 1 % is % by finance.fn_journal_contra', v_reason,
                CASE WHEN v_placed THEN 'placed (a simulated move mints money)' ELSE 'not placed' END;
        END IF;
    END LOOP;
    PERFORM pg_temp.check(cardinality(v_reasons) > 30,
        '1 every one of the ' || cardinality(v_reasons) || ' ledger reasons is placed in the chart, the simulator''s refused');
END $$;
-- #endregion

-- #region 2. The seeded database
DO $$
BEGIN
    PERFORM pg_temp.check(EXISTS (SELECT 1 FROM finance.journal_entries WHERE txid < 0),
        '2 the seed posted its journal (negative txids)');
    PERFORM pg_temp.check(NOT EXISTS (
        SELECT 1 FROM finance.v_trial_balance GROUP BY currency HAVING sum(debit_minor) <> sum(credit_minor)),
        '2 the trial balance nets to zero in every currency');
    PERFORM pg_temp.check((SELECT g FROM gaps_before) = '{}'::jsonb,
        '2 every tie to the books is 0 (wallets, escrows, pending, tax, fees, spread, losses, external, Stripe cash): '
        || (SELECT g FROM gaps_before)::text);
    PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM finance.v_journal_subledger_drift),
        '2 every wallet''s subledger equals its balance and its money still clearing');
    PERFORM pg_temp.check(NOT EXISTS (
        SELECT 1 FROM finance.journal_lines l JOIN finance.journal_accounts a ON a.id = l.account_id
         GROUP BY l.entry_id, a.currency HAVING sum(l.debit_minor) <> sum(l.credit_minor)),
        '2 every stored entry balances');
    PERFORM pg_temp.check(
        (SELECT balance_minor FROM finance.v_trial_balance WHERE currency = 'USD' AND code = 'escrow_liability')
        = (SELECT sum(e.amount_cents + e.client_fee_cents
                      + CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END)
             FROM finance.escrows e WHERE e.currency = 'USD' AND e.status NOT IN ('released', 'refunded')),
        '2 escrow_liability equals the escrows held, their clients'' service fees included');
END $$;
-- #endregion

-- #region 3. An unbalanced entry is refused at commit
SAVEPOINT s3;
DO $$
DECLARE v_entry uuid := finance.fn_journal_entry('probe', gen_random_uuid());
BEGIN
    PERFORM finance.fn_journal_post(v_entry, 'fee_revenue', 'USD', NULL, 0, 100);
    BEGIN
        -- What COMMIT runs: the deferred constraint trigger, fired now.
        SET CONSTRAINTS finance.trg_journal_lines_balanced IMMEDIATE;
        RAISE EXCEPTION 'PROBE FAIL: 3 an entry with 100 credited and nothing debited was accepted';
    EXCEPTION WHEN SQLSTATE 'PL422' THEN
        RAISE NOTICE 'PASS 3 an unbalanced entry is refused at commit (PL422: %)', SQLERRM;
    END;
END $$;
ROLLBACK TO SAVEPOINT s3;
SAVEPOINT s3b;
DO $$
BEGIN
    PERFORM finance.fn_journal_move('probe', gen_random_uuid(), 'USD', 'platform_loss', 'fee_revenue', 100);
    SET CONSTRAINTS finance.trg_journal_lines_balanced IMMEDIATE;
    SET CONSTRAINTS finance.trg_journal_lines_balanced DEFERRED;
    RAISE NOTICE 'PASS 3 a balanced entry commits';
END $$;
ROLLBACK TO SAVEPOINT s3b;
-- #endregion

-- #region 4. The primitives
SAVEPOINT s4;
DO $$
DECLARE
    w finance.wallets;
    v_ref uuid := gen_random_uuid();
    v_esc uuid := (SELECT e.id FROM finance.escrows e WHERE e.status = 'held' ORDER BY e.id LIMIT 1);
    v_other finance.wallets;
    v_before text;
    v_source uuid := gen_random_uuid();
BEGIN
    SELECT * INTO w FROM finance.wallets WHERE owner_type = 'freelancer' AND balance_cents > 10000 ORDER BY id LIMIT 1;
    PERFORM finance.fn_wallet_credit(w.owner_id, w.owner_type, w.currency, 700, 'topup', 'inbound_payments', v_ref);
    PERFORM pg_temp.check(pg_temp.entries('inbound_payments', v_ref) = 1
        AND pg_temp.lines('inbound_payments', v_ref) = ARRAY['stripe_platform_cash:700:0', 'wallet_liability:0:700'],
        '4 a top-up credit is one entry: cash in, the wallet owed it');
    PERFORM finance.fn_wallet_debit(w.owner_id, w.owner_type, w.currency, 300, 'escrow_hold', 'escrows', v_esc);
    PERFORM pg_temp.check(pg_temp.entries('escrows', v_esc) = 1
        AND pg_temp.lines('escrows', v_esc) = ARRAY['escrow_liability:0:300', 'wallet_liability:300:0'],
        '4 an escrow hold debit moves the wallet''s money into escrow_liability');
    PERFORM finance.fn_wallet_credit_pending(w.owner_id, w.owner_type, w.currency, 250, 'escrow_release', 'escrows', v_esc);
    PERFORM pg_temp.check(pg_temp.entries('escrows', v_esc) = 1
        AND pg_temp.lines('escrows', v_esc) = ARRAY['escrow_liability:0:300', 'escrow_liability:250:0',
            'pending_liability:0:250', 'wallet_liability:300:0'],
        '4 a pending credit joins its escrow''s entry: out of escrow, into pending_liability under the wallet');
    PERFORM finance.fn_wallet_debit_fx(w.owner_id, w.owner_type, w.currency, 90, 'fx_conversion', 'fx_conversions', v_ref,
        'GBP', 1.25, now());
    PERFORM pg_temp.check(pg_temp.lines('fx_conversions', v_ref) = ARRAY['fx_position:0:90', 'wallet_liability:90:0'],
        '4 a conversion leg posts against fx_position');

    SELECT * INTO v_other FROM finance.wallets
     WHERE currency = w.currency AND id <> w.id ORDER BY id LIMIT 1;
    v_before := finance.fn_journal_begin('wallet_transfers', v_source);
    PERFORM finance.fn_wallet_debit(w.owner_id, w.owner_type, w.currency, 40, 'transfer_out', 'wallets', v_other.id);
    PERFORM finance.fn_wallet_credit(v_other.owner_id, v_other.owner_type, v_other.currency, 40, 'transfer_in', 'wallets', w.id);
    PERFORM finance.fn_journal_end(v_before);
    PERFORM pg_temp.check(pg_temp.entries('wallet_transfers', v_source) = 1
        AND pg_temp.lines('wallet_transfers', v_source) = ARRAY['wallet_liability:0:40', 'wallet_liability:40:0']
        AND pg_temp.entries('wallets', v_other.id) = 0 AND pg_temp.entries('wallets', w.id) = 0,
        '4 a transfer named as one source is one entry, wallet to wallet');
    PERFORM pg_temp.check(pg_temp.unbalanced() = 0, '4 every entry the primitives posted balances');
END $$;
ROLLBACK TO SAVEPOINT s4;
-- #endregion

-- #region 5. The escrow doors
DO $$
DECLARE
    r record;
    v_ticket uuid;
    v_escrow uuid;
    v_held integer := 0;
    v_ids uuid[];
BEGIN
    -- A hold: the first unfunded seeded ticket the hold door accepts, its client's wallet funded by a
    -- settled card payment (so the cash is in both books) and its approval threshold out of the way
    -- (configuration, not money).
    FOR r IN
        SELECT t.id, w.id AS wallet FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
          JOIN finance.wallets w ON w.owner_type = 'business' AND w.owner_id = p.client_business_id AND w.currency = 'USD'
         WHERE t.payment_status = 'unpaid' AND p.client_business_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = t.id)
         ORDER BY t.id
    LOOP
        UPDATE finance.wallets SET approval_threshold_cents = 1000000000000 WHERE id = r.wallet;
        PERFORM pg_temp.settled('hold-' || r.id::text, r.wallet, 5000000);
        BEGIN
            v_escrow := finance.fn_hold_ticket_escrow(r.id);
        EXCEPTION WHEN OTHERS THEN
            v_escrow := NULL;
        END;
        IF v_escrow IS NOT NULL THEN
            v_ticket := r.id;
            EXIT;
        END IF;
    END LOOP;
    PERFORM pg_temp.check(v_escrow IS NOT NULL, '5 fixture: a seeded unfunded ticket the hold door funds');
    PERFORM pg_temp.check(pg_temp.entries('escrows', v_escrow) = 1 AND pg_temp.unbalanced() = 0
        AND (SELECT e.client_fee_cents > 0 AND pg_temp.lines('escrows', v_escrow)
                    = ARRAY['escrow_liability:0:' || (e.amount_cents + e.client_fee_cents),
                            'wallet_liability:' || (e.amount_cents + e.client_fee_cents) || ':0']
               FROM finance.escrows e WHERE e.id = v_escrow),
        '5 a hold is one balanced entry: the price and the service fee, from the payer''s wallet into escrow_liability');
    PERFORM pg_temp.check(pg_temp.gaps() = (SELECT g FROM gaps_before), '5 a hold moves no tie');

    -- A release, a refund and a Fair Exit split, each on a seeded held escrow of its own ticket.
    SELECT array_agg(x.ticket_id ORDER BY x.ticket_id) INTO v_ids FROM (
        SELECT DISTINCT e.ticket_id FROM finance.escrows e
         WHERE e.status = 'held' AND e.payee_id IS NOT NULL AND e.ticket_id IS NOT NULL
           AND e.ticket_id IS DISTINCT FROM v_ticket
           AND NOT EXISTS (SELECT 1 FROM finance.disputes d WHERE d.escrow_id = e.id)) x;
    PERFORM pg_temp.check(cardinality(v_ids) >= 3, '5 fixture: three seeded tickets with a bound held escrow');

    PERFORM finance.fn_release_ticket_escrow(v_ids[1]);
    FOR r IN SELECT e.id, e.platform_fee_cents, e.client_fee_cents FROM finance.escrows e WHERE e.ticket_id = v_ids[1] AND e.status = 'released'
                AND e.released_at = now() LOOP
        v_held := v_held + 1;
        PERFORM pg_temp.check(pg_temp.entries('escrows', r.id) = 1 AND r.platform_fee_cents > 0 AND r.client_fee_cents > 0
            AND ('fee_revenue:0:' || r.platform_fee_cents) = ANY (pg_temp.lines('escrows', r.id))
            AND ('fee_revenue:0:' || r.client_fee_cents) = ANY (pg_temp.lines('escrows', r.id)),
            '5 a release is one entry per escrow: the payee''s pending credit, the commission and the service fee, out of escrow');
    END LOOP;
    PERFORM pg_temp.check(v_held > 0 AND pg_temp.unbalanced() = 0 AND pg_temp.gaps() = (SELECT g FROM gaps_before),
        '5 the release balances and moves no tie');

    PERFORM finance.fn_refund_ticket_escrow(v_ids[2]);
    PERFORM pg_temp.check(pg_temp.unbalanced() = 0 AND pg_temp.gaps() = (SELECT g FROM gaps_before)
        AND (SELECT bool_and(pg_temp.entries('escrows', e.id) = 1 AND e.client_fee_cents > 0
                             AND NOT EXISTS (SELECT 1 FROM unnest(pg_temp.lines('escrows', e.id)) x WHERE x LIKE 'fee\_revenue:%')
                             AND (SELECT sum(split_part(x, ':', 2)::bigint) FROM unnest(pg_temp.lines('escrows', e.id)) x
                                   WHERE x LIKE 'escrow\_liability:%') = e.amount_cents + e.client_fee_cents)
               FROM finance.escrows e WHERE e.ticket_id = v_ids[2] AND e.status = 'refunded'),
        '5 a refund is one balanced entry per escrow: the whole hold back to the payer, no fee earned, no tie moved');

    PERFORM finance.fn_fair_exit_release(v_ids[3], 5000);
    PERFORM pg_temp.check(pg_temp.unbalanced() = 0 AND pg_temp.gaps() = (SELECT g FROM gaps_before),
        '5 a Fair Exit split (half earned, the commission on that half, the rest refunded) balances and moves no tie');
    -- Half the service fee is earned; the other half is the payer's again, on its own line.
    PERFORM pg_temp.check((SELECT bool_and(pg_temp.entries('escrows', e.id) = 1 AND e.client_fee_cents > 1
                             AND ('fee_revenue:0:' || e.platform_fee_cents) = ANY (pg_temp.lines('escrows', e.id))
                             AND ('fee_revenue:0:' || e.client_fee_cents / 2) = ANY (pg_temp.lines('escrows', e.id))
                             AND (SELECT sum(t.amount_cents) FROM finance.transactions t
                                   WHERE t.ref_id = e.id AND t.reason = 'service_fee_refund' AND t.direction = 'credit')
                                 = e.client_fee_cents - e.client_fee_cents / 2
                             AND (SELECT sum(split_part(x, ':', 2)::bigint) FROM unnest(pg_temp.lines('escrows', e.id)) x
                                   WHERE x LIKE 'escrow\_liability:%') = e.amount_cents + e.client_fee_cents)
               FROM finance.escrows e WHERE e.ticket_id = v_ids[3] AND e.status = 'released' AND e.released_at = now()),
        '5 its entry takes the whole hold out of escrow: half the service fee to fee_revenue, half back as service_fee_refund');

    -- The pending window's sweep: the releases above mature now.
    UPDATE finance.pending_releases
       SET released_at = now() - interval '8 days', available_at = now() - interval '1 day'
     WHERE state = 'pending' AND released_at = now();
    PERFORM pg_temp.check(finance.fn_mature_pending_releases() > 0 AND pg_temp.unbalanced() = 0
        AND pg_temp.gaps() = (SELECT g FROM gaps_before)
        AND NOT EXISTS (SELECT 1 FROM finance.v_journal_subledger_drift),
        '5 the sweep moves each matured row from pending_liability to the wallet, subledgers intact');
END $$;
-- #endregion

-- #region 6. The remaining doors: card refunds, a lost chargeback, payouts
SAVEPOINT s6a;
DO $$
DECLARE
    w finance.wallets;
    v_pay uuid;
    v_pay2 uuid;
    v_out jsonb;
BEGIN
    SELECT * INTO w FROM finance.wallets WHERE owner_type = 'business' AND currency = 'USD' ORDER BY balance_cents DESC LIMIT 1;

    -- A card refund the wallet covers, then one it covers only in part (the rest the platform's loss).
    v_pay := pg_temp.settled('refund', w.id, 50000);
    v_out := finance.record_charge_refunded('evt_probe_jb_ref1', 'pi_probe_jb_refund', 20000, 'USD', 're_probe_jb_1', false);
    PERFORM pg_temp.check(v_out ->> 'outcome' = 'applied' AND (v_out ->> 'debited_cents')::bigint = 20000
        AND pg_temp.unbalanced() = 0 AND pg_temp.gaps() = (SELECT g FROM gaps_before),
        '6 a card refund the wallet covers: one balanced entry, cash out, no tie moved');
    v_pay2 := pg_temp.settled('short', w.id, 30000);
    PERFORM finance.fn_wallet_debit(w.owner_id, w.owner_type, w.currency,
        (SELECT balance_cents FROM finance.wallets WHERE id = w.id) - 10000, 'escrow_hold', 'escrows',
        (SELECT e.id FROM finance.escrows e WHERE e.status = 'held' ORDER BY e.id LIMIT 1));
    -- (The drain above is a fixture, so this case reads the refund's own entry, not the ties; the
    -- savepoint undoes both.)
    v_out := finance.record_charge_refunded('evt_probe_jb_ref2', 'pi_probe_jb_short', 30000, 'USD', 're_probe_jb_2', false);
    PERFORM pg_temp.check(v_out ->> 'outcome' = 'applied' AND (v_out ->> 'unrecovered_cents')::bigint = 20000
        AND pg_temp.lines('inbound_payments', v_pay2) @> ARRAY['platform_loss:20000:0', 'stripe_platform_cash:0:20000', 'stripe_platform_cash:0:10000']
        AND pg_temp.unbalanced() = 0,
        '6 a refund the wallet covers in part: the uncovered 20000 is the platform''s loss, out of cash');
END $$;
ROLLBACK TO SAVEPOINT s6a;
-- #endregion

-- #region 6b. A lost chargeback and a payout, on fresh money
SAVEPOINT s6b;
DO $$
DECLARE
    w finance.wallets;
    v_pay uuid;
    v_out jsonb;
    v_before jsonb := pg_temp.gaps();
BEGIN
    SELECT * INTO w FROM finance.wallets WHERE owner_type = 'business' AND currency = 'USD' ORDER BY balance_cents DESC LIMIT 1;
    v_pay := pg_temp.settled('dispute', w.id, 40000);
    PERFORM finance.fn_open_chargeback('du_probe_jb_1', 'pi_probe_jb_dispute', 40000, 'USD', 'fraudulent', true);
    v_out := finance.record_dispute_closed('evt_probe_jb_cb1', 'du_probe_jb_1', 'lost', false);
    PERFORM pg_temp.check(v_out ->> 'outcome' = 'applied' AND v_out ->> 'status' = 'lost'
        AND pg_temp.unbalanced() = 0 AND pg_temp.gaps() = v_before
        AND pg_temp.entries('chargebacks', (v_out ->> 'chargeback_id')::uuid) = 1,
        '6 a lost chargeback is one balanced entry: the bank took the cash, the payer''s wallet covers it, no tie moved');
END $$;
ROLLBACK TO SAVEPOINT s6b;

SAVEPOINT s6c;
DO $$
DECLARE
    w finance.wallets;
    v_payee uuid;
    v_acct text;
    v_method uuid;
    v_p1 uuid;
    v_p2 uuid;
    v_before jsonb := pg_temp.gaps();
BEGIN
    SELECT x.* INTO w FROM finance.wallets x JOIN org.freelancer_profiles fp ON fp.user_id = x.owner_id
     WHERE x.owner_type = 'freelancer' AND x.balance_cents >= 100000 AND NOT org.fn_is_minor(x.owner_id)
     ORDER BY x.balance_cents DESC LIMIT 1;
    PERFORM pg_temp.check(w.id IS NOT NULL, '6 fixture: an adult freelancer holding at least 100000');
    v_payee := w.owner_id;
    v_acct := 'acct_probejb' || substr(md5(v_payee::text), 1, 10);
    UPDATE org.freelancer_profiles SET kyc_status = 'verified', payout_ready = true WHERE user_id = v_payee;
    DELETE FROM finance.payout_accounts WHERE owner_id = v_payee;
    INSERT INTO finance.payout_accounts (owner_type, owner_id, provider, account_id, status)
    VALUES ('freelancer', v_payee, 'stripe', v_acct, 'verified');
    INSERT INTO finance.payment_methods (owner_type, owner_id, method_role, provider, external_ref, label, status)
    VALUES ('freelancer', v_payee, 'payout', 'stripe', 'ba_probe_jb', 'Probe bank', 'active')
    RETURNING id INTO v_method;

    PERFORM pg_temp.as_user(v_payee);
    v_p1 := (finance.begin_payout(w.id, 30000, upper(w.currency), false, 'probe-jb-po1', v_method) ->> 'id')::uuid;
    v_p2 := (finance.begin_payout(w.id, 20000, upper(w.currency), false, 'probe-jb-po2', v_method) ->> 'id')::uuid;
    PERFORM pg_temp.as_postgres();
    PERFORM pg_temp.check(pg_temp.lines('payouts', v_p1) = ARRAY['connected_in_transit:0:30000', 'wallet_liability:30000:0']
        AND pg_temp.gaps() = v_before,
        '6 a withdrawal: the wallet''s money is connected_in_transit until its transfer, no tie moved');

    PERFORM finance.complete_payout(v_p1, 'tr_probe_jb_1');
    PERFORM pg_temp.check(pg_temp.lines('payouts', v_p1) @> ARRAY['connected_in_transit:30000:0', 'stripe_platform_cash:0:30000']
        AND pg_temp.gaps() = v_before,
        '6 the transfer leaves the platform''s Stripe balance; Stripe cash still ties to MR5''s expectation');

    PERFORM finance.record_transfer_reversed('evt_probe_jb_rev', 'tr_probe_jb_1', v_acct, 30000, 12000, upper(w.currency), v_p1, false);
    PERFORM pg_temp.check(pg_temp.unbalanced() = 0 AND pg_temp.gaps() = v_before
        AND pg_temp.entries('payouts', v_p1) = 1,
        '6 a partial reversal returns 12000 through the platform''s balance to the wallet, balanced');

    PERFORM finance.fail_payout(v_p2, 'probe: account closed');
    PERFORM pg_temp.check(pg_temp.lines('payouts', v_p2) = ARRAY['connected_in_transit:0:20000', 'connected_in_transit:20000:0',
            'wallet_liability:0:20000', 'wallet_liability:20000:0']
        AND pg_temp.gaps() = v_before AND NOT EXISTS (SELECT 1 FROM finance.v_journal_subledger_drift),
        '6 a refused transfer returns the money from connected_in_transit, subledgers intact');
END $$;
ROLLBACK TO SAVEPOINT s6c;
-- #endregion

-- #region 7. The nightly check and the operator read
DO $$
DECLARE
    v_bad integer;
    v_before bigint := (SELECT count(*) FROM finance.journal_lines);
    v_admin uuid := (SELECT au.user_id FROM ops.admin_users au ORDER BY au.user_id LIMIT 1);
    v_health jsonb;
BEGIN
    v_bad := finance.fn_check_journal();
    PERFORM pg_temp.check((SELECT count(*) FROM ops.log_entries l WHERE l.scope = 'finance.journal'
                            AND l.created_at = now()) = (SELECT count(DISTINCT currency) FROM finance.v_journal_ties)
        AND v_bad = (SELECT count(*) FROM ops.log_entries l WHERE l.scope = 'finance.journal'
                      AND l.created_at = now() AND l.level = 'error'),
        '7 the nightly check logs one row per currency under scope finance.journal (' || v_bad || ' not tied)');
    PERFORM pg_temp.check((SELECT count(*) FROM finance.journal_lines) = v_before, '7 the check corrects nothing');
    IF v_admin IS NOT NULL THEN
        PERFORM pg_temp.as_user(v_admin);
        v_health := finance.get_ledger_health();
        PERFORM pg_temp.as_postgres();
        PERFORM pg_temp.check(jsonb_array_length(v_health -> 'journal' -> 'ties') = (SELECT count(*) FROM finance.v_journal_ties)
            AND jsonb_array_length(v_health -> 'journal' -> 'trial_balance') = (SELECT count(*) FROM finance.v_trial_balance),
            '7 the operator read carries the trial balance and every tie');
    ELSE
        RAISE NOTICE 'SKIP 7 no platform operator in the seed';
    END IF;
    PERFORM pg_temp.check(pg_temp.unbalanced() = 0, '7 every entry this transaction posted balances');
END $$;
-- #endregion

ROLLBACK;
