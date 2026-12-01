-- =============================================================================================
-- Probe: the tax inside the platform's own fees (LEGAL_COMPLIANCE LG8, Decisions #626, #649;
-- finance-model.md §9; PRD-M7). Tax-inclusive: where tax is due on a fee it sits inside the fee, so
-- no payout changes, on or off.
--
--   1  shape: finance.fee_taxes has RLS on, no policy and no client grant; the job's doors are the
--      service role's, the statement authenticated's, the internals nobody's; the switch is seeded off
--      and the tax code unset; every door that earns or gives back a fee calls its hook.
--   2  off: a release requests nothing and pays exactly what it paid before.
--   3  on: the same release pays the same, and requests one charge for the payee, once.
--   4  the job: with no tax code it claims nothing; with one it hands out the charge with the payee's
--      billing country; recording a tax inside the fee moves it from fee_revenue to tax_payable, and
--      the journal ties and the conservation identity do not move; a replay changes nothing.
--   5  reversals: a fee given back gives its tax back pro rata, the last part exactly what is left; a
--      reversal before the charge is recorded waits and settles with it.
--   6  no tax due, or no billing country: `not_due` and `unlocated`, nothing moved.
--   7  the statement: the payee reads their month, each fee with the tax inside it; a stranger is
--      refused.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/fee_taxes.sql
-- Fixtures (seeded): a held ticket escrow paid by a business to a freelancer, one held escrow on its
-- ticket. The payee's GB billing record is inserted as postgres. Sections between a SAVEPOINT and a
-- ROLLBACK TO, each switching the param on inside the transaction only.
-- =============================================================================================
\set ON_ERROR_STOP on

BEGIN;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers + fixtures (as postgres)
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: %', p_what; END IF;
    RAISE NOTICE 'ok  %', p_what;
END $$;

CREATE FUNCTION pg_temp.s(p_key text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.current_setting('probe.' || p_key);
$$;

CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_user IS NULL THEN
        PERFORM set_config('role', 'postgres', true);
        PERFORM set_config('request.jwt.claims', '', true);
        PERFORM set_config('request.jwt.claim.sub', '', true);
    ELSE
        PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
        PERFORM set_config('role', 'authenticated', true);
    END IF;
END $$;

CREATE FUNCTION pg_temp.param(p_key text, p_value jsonb) RETURNS void LANGUAGE sql AS $$
    UPDATE security.platform_params SET value = p_value WHERE key = p_key;
$$;

-- What the payee is paid for the escrow: every clearing row it wrote, and the wallet credit at once.
CREATE FUNCTION pg_temp.paid(p_escrow uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE((SELECT pg_catalog.sum(r.amount_cents) FROM finance.pending_releases r WHERE r.escrow_id = p_escrow), 0)
         + COALESCE((SELECT pg_catalog.sum(t.amount_cents) FROM finance.transactions t
                      WHERE t.ref_table = 'escrows' AND t.ref_id = p_escrow AND t.direction = 'credit'), 0);
$$;

-- The journal on one account for the fee-tax rows, net (credit - debit).
CREATE FUNCTION pg_temp.journal(p_code text) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE(pg_catalog.sum(l.credit_minor - l.debit_minor), 0)::bigint
      FROM finance.journal_lines l
      JOIN finance.journal_entries e ON e.id = l.entry_id
      JOIN finance.journal_accounts a ON a.id = l.account_id
     WHERE e.source_kind = 'fee_taxes' AND a.code = p_code;
$$;

-- The sum of every non-zero journal tie gap and the identity's imbalance, per currency.
CREATE FUNCTION pg_temp.books(p_currency text) RETURNS text LANGUAGE sql AS $$
    SELECT pg_catalog.concat_ws('/',
        (SELECT pg_catalog.string_agg(t.tie || ':' || t.gap_minor, ',' ORDER BY t.tie)
           FROM finance.v_journal_ties t WHERE t.currency = p_currency AND t.gap_minor <> 0),
        (SELECT c.imbalance_minor::text FROM finance.v_conservation_identity c WHERE c.currency = p_currency));
$$;

DO $$
DECLARE
    v_e finance.escrows;
    v_stranger uuid;
BEGIN
    SELECT * INTO v_e FROM finance.escrows e
     WHERE e.status = 'held' AND e.ticket_id IS NOT NULL AND e.revision_id IS NULL AND e.payer_business_id IS NOT NULL
       AND e.payee_type = 'freelancer'::assignment_type AND e.cohort_membership_id IS NULL AND e.amount_cents >= 1000
       AND NOT EXISTS (SELECT 1 FROM finance.escrows o WHERE o.ticket_id = e.ticket_id AND o.status = 'held' AND o.id <> e.id)
       AND NOT EXISTS (SELECT 1 FROM finance.pending_releases r WHERE r.escrow_id = e.id)
     ORDER BY e.id LIMIT 1;
    IF v_e.id IS NULL THEN
        RAISE EXCEPTION 'PROBE FAIL: fixtures: need a held freelancer ticket escrow (run deno task db:reset)';
    END IF;
    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE u.user_id <> v_e.payee_id AND NOT EXISTS (SELECT 1 FROM ops.admin_users a WHERE a.user_id = u.user_id)
     ORDER BY u.username LIMIT 1;
    -- The payee bills as a GB consumer.
    DELETE FROM finance.buyer_details WHERE owner_id = v_e.payee_id;
    INSERT INTO finance.buyer_details (context_id, context_kind, owner_type, owner_id, personal_name,
        personal_address_line_1, personal_address_city, personal_address_postcode, personal_address_country)
    VALUES ('personal', 'personal', 'user', v_e.payee_id, 'Probe Payee', '1 Probe Street', 'London', 'EC1A 1BB', 'GB');
    PERFORM pg_catalog.set_config('probe.escrow', v_e.id::text, true);
    PERFORM pg_catalog.set_config('probe.ticket', v_e.ticket_id::text, true);
    PERFORM pg_catalog.set_config('probe.payee', v_e.payee_id::text, true);
    PERFORM pg_catalog.set_config('probe.currency', pg_catalog.upper(v_e.currency), true);
    PERFORM pg_catalog.set_config('probe.stranger', v_stranger::text, true);
END $$;
-- #endregion

-- #region 1. Shape
DO $$
DECLARE
    v_door text;
BEGIN
    PERFORM pg_temp.ok((SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'finance.fee_taxes'::regclass)
                       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = 'finance' AND tablename = 'fee_taxes'),
        '1 RLS on, no policy');
    PERFORM pg_temp.ok(NOT has_table_privilege('authenticated', 'finance.fee_taxes', 'SELECT')
                       AND NOT has_table_privilege('anon', 'finance.fee_taxes', 'SELECT')
                       AND NOT has_table_privilege('authenticated', 'finance.fee_taxes', 'INSERT'),
        '1 no client grant');
    PERFORM pg_temp.ok(has_function_privilege('service_role', 'finance.claim_fee_taxes(integer)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'finance.claim_fee_taxes(integer)', 'EXECUTE')
                       AND has_function_privilege('service_role', 'finance.record_fee_tax(uuid, bigint, numeric, text, boolean, text, text, text, text)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'finance.record_fee_tax(uuid, bigint, numeric, text, boolean, text, text, text, text)', 'EXECUTE')
                       AND has_function_privilege('authenticated', 'finance.get_fee_statement(text, uuid, date)', 'EXECUTE')
                       AND NOT has_function_privilege('anon', 'finance.get_fee_statement(text, uuid, date)', 'EXECUTE'),
        '1 the job''s doors are the service role''s, the statement authenticated''s');
    PERFORM pg_temp.ok(NOT has_function_privilege('authenticated', 'finance.fn_request_fee_tax(text, uuid, bigint, text, text, uuid)', 'EXECUTE')
                       AND NOT has_function_privilege('service_role', 'finance.fn_reverse_fee_tax(text, uuid, bigint)', 'EXECUTE')
                       AND NOT has_function_privilege('authenticated', 'finance.fn_fee_tax_customer(text, uuid)', 'EXECUTE'),
        '1 the internals are nobody''s');
    PERFORM pg_temp.ok((SELECT value = 'false'::jsonb FROM security.platform_params WHERE key = 'platform_fee_tax_enabled')
                       AND (SELECT value = 'null'::jsonb FROM security.platform_params WHERE key = 'platform_fee_tax_code')
                       AND NOT finance.fn_fee_tax_on() AND finance.fn_fee_tax_code() IS NULL,
        '1 the switch is seeded off and the tax code unset');
    FOREACH v_door IN ARRAY ARRAY['finance.fn_release_ticket_escrow(uuid)', 'finance.fn_fair_exit_release(uuid,integer)',
                                  'finance.fn_release_seat_escrow(uuid,text)', 'finance.fn_split_seat_escrow(uuid,integer)']
    LOOP
        PERFORM pg_temp.ok(pg_catalog.pg_get_functiondef(v_door::regprocedure) LIKE '%fn_request_fee_tax(''escrow''%',
            pg_catalog.format('1 %s requests the tax inside the fee it earns', v_door));
    END LOOP;
    PERFORM pg_temp.ok((SELECT pg_catalog.pg_get_functiondef(p.oid) LIKE '%fn_request_fee_tax(''order_line''%'
                          FROM pg_catalog.pg_proc p WHERE p.proname = 'place_wallet_order' AND p.pronamespace = 'finance'::regnamespace
                          LIMIT 1),
        '1 the wallet order requests the tax inside each product line''s commission');
    PERFORM pg_temp.ok(pg_catalog.pg_get_functiondef('finance.fn_refund_product_line(uuid,uuid)'::regprocedure) LIKE '%fn_reverse_fee_tax(''order_line''%'
                       AND pg_catalog.pg_get_functiondef('finance.refund_session_forfeit(uuid)'::regprocedure) LIKE '%fn_reverse_fee_tax(''escrow''%'
                       AND (SELECT pg_catalog.pg_get_functiondef(p.oid) LIKE '%fn_reverse_fee_tax(''escrow''%'
                              FROM pg_catalog.pg_proc p WHERE p.proname = 'fn_settle_ticket_dispute' AND p.pronamespace = 'finance'::regnamespace
                              LIMIT 1),
        '1 every door that gives a fee back gives its tax back');
END $$;
-- #endregion

-- #region 2–3. Off, then on: the same payout either way
SAVEPOINT s_on;
DO $$
DECLARE
    v_t finance.fee_taxes;
    v_fee bigint;
    v_before text;
    v_claims jsonb;
    v_out jsonb;
    v_tax bigint;
    v_paid_off bigint;
    v_none_off boolean;
BEGIN
    -- 2. Off: release, read what was paid, then undo it in a subtransaction (its figures survive).
    BEGIN
        PERFORM finance.fn_release_ticket_escrow(pg_temp.s('ticket')::uuid);
        v_paid_off := pg_temp.paid(pg_temp.s('escrow')::uuid);
        v_none_off := NOT EXISTS (SELECT 1 FROM finance.fee_taxes WHERE escrow_id = pg_temp.s('escrow')::uuid);
        RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'undo the off release';
    EXCEPTION WHEN SQLSTATE 'P0099' THEN
        NULL;
    END;
    PERFORM pg_temp.ok(v_paid_off > 0, '2 fixture: the release paid the payee');
    PERFORM pg_temp.ok(v_none_off, '2 off: nothing is requested');
    PERFORM pg_catalog.set_config('probe.paid_off', v_paid_off::text, true);

    -- 3. On.
    PERFORM pg_temp.param('platform_fee_tax_enabled', 'true'::jsonb);
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('ticket')::uuid);
    v_before := pg_temp.books(pg_temp.s('currency'));
    PERFORM pg_temp.ok(pg_temp.paid(pg_temp.s('escrow')::uuid) = v_paid_off,
        '3 on: the payout is exactly what it is with the switch off');
    SELECT platform_fee_cents INTO v_fee FROM finance.escrows WHERE id = pg_temp.s('escrow')::uuid;
    SELECT * INTO v_t FROM finance.fee_taxes WHERE escrow_id = pg_temp.s('escrow')::uuid;
    PERFORM pg_temp.ok(v_t.kind = 'charge' AND v_t.state = 'requested' AND v_t.fee_minor = v_fee
                       AND v_t.customer_kind = 'person' AND v_t.customer_id = pg_temp.s('payee')::uuid
                       AND v_t.tax_minor = 0,
        '3 on: one charge requested, for the payee, on the whole fee');
    PERFORM finance.fn_request_fee_tax('escrow', pg_temp.s('escrow')::uuid, v_fee, pg_temp.s('currency'), 'freelancer', pg_temp.s('payee')::uuid);
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM finance.fee_taxes WHERE escrow_id = pg_temp.s('escrow')::uuid) = 1,
        '3 a second request for the same fee adds none');

    -- 4. The job.
    PERFORM set_config('role', 'service_role', true);
    v_claims := finance.claim_fee_taxes(20);
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.ok(v_claims ->> 'tax_code' IS NULL AND v_claims -> 'claims' = '[]'::jsonb,
        '4 with no tax code chosen, the job claims nothing');
    PERFORM pg_temp.param('platform_fee_tax_code', '"txcd_10000000"'::jsonb);
    PERFORM set_config('role', 'service_role', true);
    v_claims := finance.claim_fee_taxes(20);
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.ok(v_claims ->> 'tax_code' = 'txcd_10000000'
                       AND v_claims -> 'claims' @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
                               'id', v_t.id, 'fee_minor', v_fee, 'customer', pg_catalog.jsonb_build_object('country', 'GB', 'postcode', 'EC1A 1BB'))),
        '4 the job hands out the charge with the payee''s GB billing address');
    -- A 20% tax inside the fee: fee / 6, as Stripe rounds it.
    v_tax := (v_fee + 3) / 6;
    PERFORM set_config('role', 'service_role', true);
    v_out := finance.record_fee_tax(v_t.id, v_tax, 20, 'United Kingdom VAT 20%', false, 'taxcalc_probe_lg8', 'GB', NULL, 'txcd_10000000');
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.ok(v_out ->> 'state' = 'recorded'
                       AND (SELECT state = 'recorded' AND tax_minor = v_tax AND rate_percent = 20 AND customer_country = 'GB'
                              FROM finance.fee_taxes WHERE id = v_t.id),
        pg_catalog.format('4 recorded: %s of the %s fee is tax', v_tax, v_fee));
    PERFORM pg_temp.ok(pg_temp.journal('tax_payable') = v_tax AND pg_temp.journal('fee_revenue') = -v_tax,
        '4 the tax moved from fee_revenue to tax_payable');
    PERFORM pg_temp.ok(pg_temp.books(pg_temp.s('currency')) IS NOT DISTINCT FROM v_before,
        '4 the journal ties and the conservation identity did not move');
    PERFORM pg_temp.ok(pg_temp.paid(pg_temp.s('escrow')::uuid) = pg_temp.s('paid_off')::bigint,
        '4 and the payout is still what it was');
    PERFORM set_config('role', 'service_role', true);
    v_out := finance.record_fee_tax(v_t.id, 1, 20, 'x', false, 'taxcalc_probe_lg8b', 'GB', NULL, 'txcd_10000000');
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.ok((v_out ->> 'replayed')::boolean AND (SELECT tax_minor FROM finance.fee_taxes WHERE id = v_t.id) = v_tax,
        '4 a replay changes nothing');

    -- 5. Reversals: half, then the rest.
    PERFORM finance.fn_reverse_fee_tax('escrow', pg_temp.s('escrow')::uuid, v_fee / 2);
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) = 1 AND pg_catalog.bool_and(tax_minor = (v_tax * (v_fee / 2)) / v_fee)
                          FROM finance.fee_taxes WHERE charge_id = v_t.id),
        '5 half the fee given back gives back its share of the tax');
    PERFORM finance.fn_reverse_fee_tax('escrow', pg_temp.s('escrow')::uuid, v_fee);
    PERFORM pg_temp.ok((SELECT pg_catalog.sum(fee_minor) = v_fee AND pg_catalog.sum(tax_minor) = v_tax
                          FROM finance.fee_taxes WHERE charge_id = v_t.id),
        '5 the rest gives back exactly what is left, capped at the fee');
    PERFORM pg_temp.ok(pg_temp.journal('tax_payable') = 0 AND pg_temp.journal('fee_revenue') = 0,
        '5 the journal is back where it was');
    PERFORM pg_temp.ok(pg_temp.books(pg_temp.s('currency')) IS NOT DISTINCT FROM v_before,
        '5 the ties and the identity still did not move');
    PERFORM finance.fn_reverse_fee_tax('escrow', pg_temp.s('escrow')::uuid, 1);
    PERFORM pg_temp.ok((SELECT pg_catalog.count(*) FROM finance.fee_taxes WHERE charge_id = v_t.id) = 2,
        '5 nothing more can be given back');

    -- 7. The statement.
    PERFORM pg_temp.act(pg_temp.s('payee')::uuid);
    v_out := finance.get_fee_statement('user', pg_temp.s('payee')::uuid, pg_catalog.now()::date);
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok((v_out ->> 'enabled')::boolean AND pg_catalog.jsonb_array_length(v_out -> 'rows') = 3
                       AND v_out -> 'rows' -> 0 ->> 'kind' = 'charge' AND (v_out -> 'rows' -> 0 ->> 'tax_minor')::bigint = v_tax
                       AND (v_out -> 'totals' -> 0 ->> 'fee_minor')::bigint = 0
                       AND (v_out -> 'totals' -> 0 ->> 'tax_minor')::bigint = 0,
        '7 the payee reads their month: the fee, its tax, and both given back');
    PERFORM pg_temp.act(pg_temp.s('stranger')::uuid);
    BEGIN
        v_out := finance.get_fee_statement('user', pg_temp.s('payee')::uuid, pg_catalog.now()::date);
        RAISE EXCEPTION 'PROBE FAIL: 7 a stranger read the payee''s statement';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    PERFORM pg_temp.act(NULL);
    RAISE NOTICE 'ok  7 a stranger is refused';
END $$;
ROLLBACK TO s_on;

SAVEPOINT s_wait;
DO $$
DECLARE
    v_t finance.fee_taxes;
    v_tax bigint;
BEGIN
    PERFORM pg_temp.param('platform_fee_tax_enabled', 'true'::jsonb);
    PERFORM pg_temp.param('platform_fee_tax_code', '"txcd_10000000"'::jsonb);
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('ticket')::uuid);
    SELECT * INTO v_t FROM finance.fee_taxes WHERE escrow_id = pg_temp.s('escrow')::uuid;
    -- 5. A reversal before the charge is recorded waits for it.
    PERFORM finance.fn_reverse_fee_tax('escrow', pg_temp.s('escrow')::uuid, v_t.fee_minor);
    PERFORM pg_temp.ok((SELECT state FROM finance.fee_taxes WHERE charge_id = v_t.id) = 'requested',
        '5 a reversal before the charge is recorded waits');
    v_tax := (v_t.fee_minor + 3) / 6;
    PERFORM set_config('role', 'service_role', true);
    PERFORM finance.record_fee_tax(v_t.id, v_tax, 20, 'United Kingdom VAT 20%', false, 'taxcalc_probe_lg8c', 'GB', NULL, 'txcd_10000000');
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.ok((SELECT state = 'recorded' AND tax_minor = v_tax FROM finance.fee_taxes WHERE charge_id = v_t.id)
                       AND pg_temp.journal('tax_payable') = 0,
        '5 and settles with it: the whole tax back, nothing left payable');
END $$;
ROLLBACK TO s_wait;

SAVEPOINT s_none;
DO $$
DECLARE
    v_t finance.fee_taxes;
BEGIN
    PERFORM pg_temp.param('platform_fee_tax_enabled', 'true'::jsonb);
    PERFORM finance.fn_release_ticket_escrow(pg_temp.s('ticket')::uuid);
    SELECT * INTO v_t FROM finance.fee_taxes WHERE escrow_id = pg_temp.s('escrow')::uuid;
    -- 6. No tax due.
    PERFORM set_config('role', 'service_role', true);
    PERFORM finance.record_fee_tax(v_t.id, 0, NULL, 'Reverse charge', true, 'taxcalc_probe_lg8d', 'IE', 'IE6388047V', 'txcd_10000000');
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.ok((SELECT state = 'not_due' AND tax_minor = 0 AND reverse_charge FROM finance.fee_taxes WHERE id = v_t.id)
                       AND pg_temp.journal('tax_payable') = 0,
        '6 no tax due (a reverse charge): not_due, nothing moved');
    UPDATE finance.fee_taxes SET state = 'requested', recorded_at = NULL, reverse_charge = false WHERE id = v_t.id;
    BEGIN
        PERFORM set_config('role', 'service_role', true);
        PERFORM finance.record_fee_tax(v_t.id, v_t.fee_minor + 1, 20, 'x', false, NULL, 'GB', NULL, NULL);
        RAISE EXCEPTION 'PROBE FAIL: 6 a tax above the fee was recorded';
    EXCEPTION WHEN invalid_parameter_value THEN
        PERFORM set_config('role', 'postgres', true);
    END;
    RAISE NOTICE 'ok  6 a tax above the fee it sits in is refused';
    PERFORM set_config('role', 'service_role', true);
    PERFORM finance.mark_fee_tax_unlocated(v_t.id);
    PERFORM set_config('role', 'postgres', true);
    PERFORM pg_temp.ok((SELECT state = 'unlocated' AND tax_minor = 0 FROM finance.fee_taxes WHERE id = v_t.id),
        '6 no billing country: unlocated, nothing moved');
    PERFORM pg_temp.ok(finance.fn_fee_tax_customer('person', pg_temp.s('stranger')::uuid) ? 'country',
        '6 a customer with no billing record is located by their profile, or not at all');
END $$;
ROLLBACK TO s_none;
-- #endregion

ROLLBACK;
