-- =============================================================================================
-- Probe: buying a plan through Stripe Billing (build-prompts/subscriptions.md S4; Decision #252 (f),
-- Decision #618; Decision #472).
--
--   1. finance.begin_plan_checkout authorises the buyer (a team's owner; a member without the billing
--      right is refused 42501), refuses a plan the subject cannot buy (free, another audience: 22023)
--      or already holds (55000 `already_on_plan`), and answers the Stripe Price, the seats past the
--      plan's included ones and the tax switch for one it can.
--   2. finance.record_billing_customer pairs one Customer per billing owner: a second pairing returns
--      the first.
--   3. finance.apply_subscription_event records a subscription from the re-read Stripe facts: a new live
--      one retires the subject's seeded plan and starts the bought one; a replay of the same event id is
--      `replayed` and writes nothing more (one subscription_events row); a Customer that is not the
--      subject's is `unmatched`; an `incomplete` subscription records nothing.
--   4. invoice.paid records the invoice once and posts it to the journal (debit stripe_platform_cash,
--      credit subscription_revenue); the journal ties and the conservation identity move by nothing, and
--      finance.stripe_reconciliation_ledger names the payment by its PaymentIntent.
--   5. A plan change with seats reads `downgraded` and records the billed seats; invoice.payment_failed
--      records `payment_failed`; customer.subscription.deleted cancels, and the team falls back to
--      Team Free.
--   6. Seat sync: the worklist names a Stripe-billed seat plan whose seats past the included ones differ
--      from the recorded count, until finance.record_subscription_seats records what the job set.
--   7. Read-only, as PostgREST runs a STABLE door: a business owner gets an answer from
--      finance.plan_billing_customer and finance.begin_plan_checkout, never 25006 (no row lock).
--
-- Rollback-safe: two transactions, each ending in ROLLBACK. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/plan_checkout.sql
--
-- Fixture (seeded data): the Atelier Nova team (owner Inês Duarte, admin Lena Müller) on Pro Team
-- (`sub_seed_ateliernova`, no Stripe Customer). The probe sets probe-only Stripe Price refs on Pro Team
-- and Agency inside its transaction. A clean run prints only PASS notices.
-- =============================================================================================

\set ON_ERROR_STOP on

BEGIN;

-- #region Helpers
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);
INSERT INTO probe_ids VALUES
    ('T', '213dc9f8-3ad7-4f35-ac4b-baa674bf48b3'),
    ('OWNER', '9e4c0d6c-1b26-48ff-ae0f-1202ebcf5a3d'),
    ('PRO', (SELECT id FROM finance.plans WHERE code = 'team_pro')),
    ('AGENCY', (SELECT id FROM finance.plans WHERE code = 'team_agency')),
    ('FREE', (SELECT id FROM finance.plans WHERE code = 'team_free'));
INSERT INTO probe_ids
SELECT 'ADMIN', m.user_id FROM org.team_members m
 WHERE m.team_id = '213dc9f8-3ad7-4f35-ac4b-baa674bf48b3' AND m.role = 'admin' AND m.status = 'active'
 LIMIT 1;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;

CREATE FUNCTION pg_temp.claims(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

CREATE FUNCTION pg_temp.check(p_label text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'FAIL % — %', p_label, COALESCE(p_detail, 'condition false');
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

-- The re-read subscription facts the webhook hands the door.
CREATE FUNCTION pg_temp.facts(p_sub text, p_customer text, p_status text, p_items jsonb) RETURNS jsonb
LANGUAGE sql AS $$
    SELECT jsonb_build_object(
        'id', p_sub, 'customer', p_customer, 'status', p_status, 'cancel_at_period_end', false,
        'canceled_at', NULL, 'ended_at', NULL, 'trial_end', NULL,
        'subject_type', 'team', 'subject_id', pg_temp.id('T'), 'items', p_items);
$$;

CREATE FUNCTION pg_temp.item(p_price text, p_quantity integer) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('price', p_price, 'quantity', p_quantity,
        'current_period_start', extract(epoch FROM now())::bigint,
        'current_period_end', extract(epoch FROM now() + interval '30 days')::bigint);
$$;

CREATE TEMP TABLE probe_before AS
SELECT
    (SELECT COALESCE(sum(gap_minor), 0) FROM finance.v_journal_ties WHERE currency = 'GBP') AS ties_gap,
    (SELECT COALESCE(sum(imbalance_minor), 0) FROM finance.v_conservation_identity WHERE currency = 'GBP') AS imbalance,
    (SELECT COALESCE(sum(expected_minor), 0) FROM finance.v_stripe_expected_balance WHERE currency = 'GBP') AS expected;

GRANT SELECT ON probe_ids, probe_before TO PUBLIC;
GRANT EXECUTE ON FUNCTION pg_temp.id(text), pg_temp.claims(uuid), pg_temp.check(text, boolean, text),
    pg_temp.facts(text, text, text, jsonb), pg_temp.item(text, integer) TO PUBLIC;

-- Probe-only Stripe Prices (the real ones are set by scripts/stripe-plan-prices.ts per environment).
UPDATE finance.plan_prices SET provider_price_ref = 'price_probe_pro_m', seat_price_ref = 'price_probe_pro_m_seat'
 WHERE plan_id = pg_temp.id('PRO') AND billing_interval = 'monthly' AND is_active;
UPDATE finance.plan_prices SET provider_price_ref = 'price_probe_agency_m', seat_price_ref = 'price_probe_agency_m_seat'
 WHERE plan_id = pg_temp.id('AGENCY') AND billing_interval = 'monthly' AND is_active;
-- #endregion

-- #region 1. Who may buy, and what
SELECT pg_temp.check('fixture: the team has an admin', pg_temp.id('ADMIN') IS NOT NULL);

SELECT pg_temp.claims(pg_temp.id('ADMIN'));
SET LOCAL ROLE authenticated;
DO $$ BEGIN
    PERFORM finance.begin_plan_checkout('team_agency', 'monthly', 'team', pg_temp.id('T'));
    RAISE EXCEPTION 'FAIL 1a — an admin without the billing right started a checkout';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS 1a an admin without the billing right is refused 42501';
END $$;

SELECT pg_temp.claims(pg_temp.id('OWNER'));
DO $$
DECLARE v jsonb;
BEGIN
    v := finance.begin_plan_checkout('team_agency', 'monthly', 'team', pg_temp.id('T'));
    PERFORM pg_temp.check('1b the owner may buy Agency for the team',
        v ->> 'price_ref' = 'price_probe_agency_m' AND v ->> 'subject_type' = 'team'
        AND (v ->> 'extra_seats')::int = GREATEST((v ->> 'seats_used')::int - 15, 0)
        AND (v ->> 'automatic_tax')::boolean = false AND v ->> 'customer_ref' IS NULL, v::text);
END $$;
DO $$ BEGIN
    PERFORM finance.begin_plan_checkout('team_pro', 'monthly', 'team', pg_temp.id('T'));
    RAISE EXCEPTION 'FAIL 1c — the plan the team holds was offered again';
EXCEPTION WHEN SQLSTATE '55000' THEN RAISE NOTICE 'PASS 1c the plan the team holds is 55000 already_on_plan';
END $$;
DO $$ BEGIN
    PERFORM finance.begin_plan_checkout('team_free', 'monthly', 'team', pg_temp.id('T'));
    RAISE EXCEPTION 'FAIL 1d — a free plan was offered for sale';
EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'PASS 1d a free plan is not for sale (22023)';
END $$;
DO $$ BEGIN
    PERFORM finance.begin_plan_checkout('individual_pro', 'monthly', 'team', pg_temp.id('T'));
    RAISE EXCEPTION 'FAIL 1e — a person''s plan was offered to a team';
EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'PASS 1e another audience''s plan is not for sale (22023)';
END $$;
DO $$ BEGIN
    PERFORM finance.plan_billing_customer('team', pg_temp.id('T'));
    RAISE EXCEPTION 'FAIL 1f — the portal opened for a team nothing was bought for';
EXCEPTION WHEN SQLSTATE '55000' THEN RAISE NOTICE 'PASS 1f no portal before a purchase (55000 no_billing_customer)';
END $$;
RESET ROLE;
-- #endregion

-- #region 2. One Customer per billing owner
SET LOCAL ROLE service_role;
SELECT pg_temp.check('2a the first pairing is kept',
    finance.record_billing_customer('team', pg_temp.id('T'), 'cus_probeA') = 'cus_probeA');
SELECT pg_temp.check('2b a second pairing returns the first',
    finance.record_billing_customer('team', pg_temp.id('T'), 'cus_probeB') = 'cus_probeA');
RESET ROLE;
SELECT pg_temp.claims(pg_temp.id('OWNER'));
SET LOCAL ROLE authenticated;
SELECT pg_temp.check('2c the owner''s portal opens on that Customer',
    finance.plan_billing_customer('team', pg_temp.id('T')) = 'cus_probeA');
SELECT pg_temp.claims(pg_temp.id('ADMIN'));
DO $$ BEGIN
    PERFORM finance.plan_billing_customer('team', pg_temp.id('T'));
    RAISE EXCEPTION 'FAIL 2d — an admin without the billing right opened the portal';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS 2d an admin without the billing right is refused the portal (42501)';
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
-- #endregion

-- #region 3. The subscription, once
SELECT pg_temp.check('3a a subscription starts from the re-read facts',
    finance.apply_subscription_event('evt_probe_1', 'customer.subscription.created',
        pg_temp.facts('sub_probe_1', 'cus_probeA', 'active', jsonb_build_array(pg_temp.item('price_probe_agency_m', 1))),
        NULL, false) ->> 'outcome' = 'applied');
SELECT pg_temp.check('3b the team now holds Agency',
    finance.fn_active_plan('team', pg_temp.id('T')) = pg_temp.id('AGENCY'));
SELECT pg_temp.check('3c the seeded Pro Team row was retired',
    (SELECT state FROM finance.subscriptions WHERE provider_ref = 'sub_seed_ateliernova') = 'cancelled');
SELECT pg_temp.check('3d a replay is replayed',
    finance.apply_subscription_event('evt_probe_1', 'customer.subscription.created',
        pg_temp.facts('sub_probe_1', 'cus_probeA', 'active', jsonb_build_array(pg_temp.item('price_probe_agency_m', 1))),
        NULL, false) ->> 'outcome' = 'replayed');
SELECT pg_temp.check('3e the replay wrote one subscription_events row, not two',
    (SELECT count(*) FROM finance.subscription_events e
       JOIN finance.subscriptions s ON s.id = e.subscription_id
      WHERE s.provider_ref = 'sub_probe_1') = 1);
SELECT pg_temp.check('3f a Customer that is not the subject''s is unmatched',
    finance.apply_subscription_event('evt_probe_2', 'customer.subscription.updated',
        pg_temp.facts('sub_probe_1', 'cus_someone_else', 'active', jsonb_build_array(pg_temp.item('price_probe_agency_m', 1))),
        NULL, false) ->> 'outcome' = 'unmatched');
SELECT pg_temp.check('3g an incomplete subscription records nothing',
    finance.apply_subscription_event('evt_probe_3', 'customer.subscription.created',
        pg_temp.facts('sub_probe_2', 'cus_probeA', 'incomplete', jsonb_build_array(pg_temp.item('price_probe_pro_m', 1))),
        NULL, false) ->> 'outcome' = 'ignored');
SELECT pg_temp.check('3g'' and writes no row',
    NOT EXISTS (SELECT 1 FROM finance.subscriptions WHERE provider_ref = 'sub_probe_2'));
-- #endregion

-- #region 4. A paid invoice: the journal and the reconciliation
SELECT pg_temp.check('4a a paid invoice is applied',
    finance.apply_subscription_event('evt_probe_4', 'invoice.paid',
        pg_temp.facts('sub_probe_1', 'cus_probeA', 'active', jsonb_build_array(pg_temp.item('price_probe_agency_m', 1))),
        jsonb_build_object('id', 'in_probe_1', 'status', 'paid', 'amount_paid', 8900, 'amount_due', 8900,
            'currency', 'gbp', 'billing_reason', 'subscription_cycle', 'payment_intent', 'pi_probe_1'),
        false) ->> 'outcome' = 'applied');
SELECT pg_temp.check('4b the invoice is recorded once',
    (SELECT count(*) FROM finance.subscription_invoices WHERE invoice_ref = 'in_probe_1' AND amount_minor = 8900
        AND currency = 'GBP' AND payment_intent_ref = 'pi_probe_1') = 1);
SELECT pg_temp.check('4c it posted one balanced entry: cash in, subscription revenue',
    (SELECT count(*) FROM finance.journal_entries je
       JOIN finance.journal_lines jl ON jl.entry_id = je.id
       JOIN finance.journal_accounts ja ON ja.id = jl.account_id
      WHERE je.source_kind = 'subscription_invoices'
        AND je.source_id = (SELECT id FROM finance.subscription_invoices WHERE invoice_ref = 'in_probe_1')
        AND ((ja.code = 'stripe_platform_cash' AND jl.debit_minor = 8900)
          OR (ja.code = 'subscription_revenue' AND jl.credit_minor = 8900))) = 2);
SELECT pg_temp.check('4d a cycle''s paid invoice reads renewed',
    EXISTS (SELECT 1 FROM finance.subscription_events WHERE provider_ref = 'evt_probe_4' AND event_type = 'renewed'
             AND amount_cents = 8900));
SELECT pg_temp.check('4e the journal ties moved by nothing',
    (SELECT COALESCE(sum(gap_minor), 0) FROM finance.v_journal_ties WHERE currency = 'GBP') = (SELECT ties_gap FROM probe_before),
    (SELECT string_agg(tie || '=' || gap_minor, ', ') FROM finance.v_journal_ties WHERE currency = 'GBP' AND gap_minor <> 0));
SELECT pg_temp.check('4f the conservation identity moved by nothing',
    (SELECT COALESCE(sum(imbalance_minor), 0) FROM finance.v_conservation_identity WHERE currency = 'GBP') = (SELECT imbalance FROM probe_before));
SELECT pg_temp.check('4g the expected Stripe balance holds the invoice',
    (SELECT COALESCE(sum(expected_minor), 0) FROM finance.v_stripe_expected_balance WHERE currency = 'GBP') = (SELECT expected FROM probe_before) + 8900);
SELECT pg_temp.check('4h the reconciliation names the payment by its PaymentIntent',
    (finance.stripe_reconciliation_ledger(false, now() - interval '1 day', now() + interval '1 day',
        jsonb_build_object('payment_intents', jsonb_build_array('pi_probe_1'))) -> 'subscription_payments' -> 0 ->> 'amount_minor')::bigint = 8900);
-- #endregion

-- #region 5. Change, failure and cancellation
SELECT pg_temp.check('5a a move to Pro Team with 3 billed seats reads downgraded',
    finance.apply_subscription_event('evt_probe_5', 'customer.subscription.updated',
        pg_temp.facts('sub_probe_1', 'cus_probeA', 'active',
            jsonb_build_array(pg_temp.item('price_probe_pro_m', 1), pg_temp.item('price_probe_pro_m_seat', 3))),
        NULL, false) ->> 'event' = 'downgraded');
SELECT pg_temp.check('5a'' the billed seats are recorded and the team holds Pro Team',
    (SELECT seats FROM finance.subscriptions WHERE provider_ref = 'sub_probe_1') = 3
    AND finance.fn_active_plan('team', pg_temp.id('T')) = pg_temp.id('PRO'));
SELECT pg_temp.check('5b a failed invoice reads payment_failed',
    finance.apply_subscription_event('evt_probe_6', 'invoice.payment_failed',
        pg_temp.facts('sub_probe_1', 'cus_probeA', 'past_due',
            jsonb_build_array(pg_temp.item('price_probe_pro_m', 1), pg_temp.item('price_probe_pro_m_seat', 3))),
        jsonb_build_object('id', 'in_probe_2', 'status', 'open', 'amount_paid', 0, 'amount_due', 3950,
            'currency', 'gbp', 'billing_reason', 'subscription_cycle', 'payment_intent', NULL),
        false) ->> 'outcome' = 'applied');
SELECT pg_temp.check('5b'' the failure is recorded',
    EXISTS (SELECT 1 FROM finance.subscription_events WHERE provider_ref = 'evt_probe_6' AND event_type = 'payment_failed'));
SELECT pg_temp.check('5c a deleted subscription is cancelled and the team falls back to Team Free',
    finance.apply_subscription_event('evt_probe_7', 'customer.subscription.deleted',
        pg_temp.facts('sub_probe_1', 'cus_probeA', 'canceled',
            jsonb_build_array(pg_temp.item('price_probe_pro_m', 1))),
        NULL, false) ->> 'event' = 'cancelled');
SELECT pg_temp.check('5c'' the team falls back to Team Free',
    finance.fn_active_plan('team', pg_temp.id('T')) = pg_temp.id('FREE'));
RESET ROLE;
-- #endregion



-- #region 6. Seat sync (#618 (4)): the worklist names a Stripe-billed plan whose seats past the included
-- ones differ from the recorded count, until the job records what it set
UPDATE finance.plans SET included_seats = 1 WHERE id = pg_temp.id('PRO');
SET LOCAL ROLE service_role;
SELECT pg_temp.check('6a a new Pro Team subscription with no seat item',
    finance.apply_subscription_event('evt_probe_8', 'customer.subscription.created',
        pg_temp.facts('sub_probe_3', 'cus_probeA', 'active', jsonb_build_array(pg_temp.item('price_probe_pro_m', 1))),
        NULL, false) ->> 'outcome' = 'applied');
SELECT pg_temp.check('6b the worklist names it, with the seats to bill past the one included',
    EXISTS (SELECT 1 FROM jsonb_array_elements(finance.claim_subscription_seat_syncs(50)) w
             WHERE w ->> 'provider_ref' = 'sub_probe_3' AND (w ->> 'billed')::int = 0
               AND (w ->> 'wanted')::int = finance.fn_footprint_usage('team', pg_temp.id('T'), 'team_seats') - 1
               AND w ->> 'seat_price_ref' = 'price_probe_pro_m_seat' AND w ->> 'price_ref' = 'price_probe_pro_m'));
SELECT finance.record_subscription_seats(
    (SELECT id FROM finance.subscriptions WHERE provider_ref = 'sub_probe_3'),
    finance.fn_footprint_usage('team', pg_temp.id('T'), 'team_seats') - 1);
SELECT pg_temp.check('6c once recorded, it leaves the worklist',
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(finance.claim_subscription_seat_syncs(50)) w
                 WHERE w ->> 'provider_ref' = 'sub_probe_3'));
RESET ROLE;
-- #endregion

ROLLBACK;

-- #region 7. Through the API the plan doors run read-only
-- PostgREST runs a STABLE function in a read-only transaction, so for a business both doors must answer
-- without a row lock (25006 otherwise). Fixture: Helia Finance (owner Priya Raman), Business Free.
BEGIN;
SELECT set_config('probe.b', (SELECT id::text FROM org.business_profiles WHERE slug = 'heliafinance'), true);
SELECT set_config('request.jwt.claims', json_build_object(
    'sub', (SELECT user_id FROM org.users_public WHERE username = 'priyaraman'), 'role', 'authenticated')::text, true);
SET LOCAL transaction_read_only = on;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_state text;
    v_msg text;
BEGIN
    BEGIN
        PERFORM finance.plan_billing_customer('business', current_setting('probe.b')::uuid);
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    END;
    IF v_state IN ('25006', '42501') THEN
        RAISE EXCEPTION 'FAIL 7a the portal door refused a business owner read-only: % %', v_state, v_msg;
    END IF;
    RAISE NOTICE 'PASS 7a the portal door answers a business owner in a read-only transaction';
    v_state := NULL;
    BEGIN
        PERFORM finance.begin_plan_checkout('business_pro', 'monthly', 'business', current_setting('probe.b')::uuid);
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    END;
    IF v_state IN ('25006', '42501') THEN
        RAISE EXCEPTION 'FAIL 7b the checkout door refused a business owner read-only: % %', v_state, v_msg;
    END IF;
    RAISE NOTICE 'PASS 7b the checkout door answers a business owner in a read-only transaction';
END $$;
RESET ROLE;
ROLLBACK;
-- #endregion
