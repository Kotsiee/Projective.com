-- =============================================================================================
-- Probe: what a promotion costs — the budget set aside, the charge for its clicks, what comes back, and
-- the commission of a pay-when-it-sells promotion (00001176, 00001178, 00001280 and
-- finance.place_wallet_order, Decision #770; finance-model.md §16.10).
--
--   1. A paid promotion needs the posted price the seller saw, 10 to 200 clicks, and that much Available
--      in GBP. Its whole budget goes into a `promotion` pot: the wallet's balance does not move, and the
--      seller can neither use nor rename the pot.
--   2. Nothing is charged inside the 48-hour hold. After it, each counted click costs the posted price,
--      half of it from a related search: one `promotion_spend` debit, one charge row, the journal on
--      `promotion_revenue`, one tax request, and every tie and the conservation identity where they were.
--   3. A second run charges nothing more. A stopped flight gives back what it did not spend once its last
--      click is past the hold, and its pot is archived.
--   4. A pot a recovery shrank pauses the flight; the clicks it cannot cover are written off, never an
--      overdraft.
--   5. The weekly price follows the budgets open and the clicks delivered, between its floor and ceiling.
--   6. A purchase within 30 days of a click on a pay-when-it-sells promotion pays the seller's 20% all-in;
--      the same click on a plan's promotion pays the ordinary 8%, as do another buyer and a late purchase.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/promotion_billing.sql
-- =============================================================================================
\set ON_ERROR_STOP on
BEGIN;

-- #region Helpers and fixture
CREATE FUNCTION pg_temp.ok(p_cond boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', p_what; END IF;
    RAISE NOTICE 'PASS %', p_what;
END $$;
CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('probe.' || p_key)::uuid $$;
CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           set_config('request.jwt.claims', CASE WHEN p_uid IS NULL THEN ''
               ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;
-- The refusal a call raises as `SQLSTATE hint`, or its `allocation state`.
CREATE FUNCTION pg_temp.ask(p_user uuid, p_listing uuid, p_funding text, p_clicks integer, p_price bigint) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_out jsonb;
    v_hint text;
BEGIN
    PERFORM pg_temp.act(p_user);
    BEGIN
        v_out := marketplace.promote_listing(p_listing, 'explore_results', p_funding, p_clicks, p_price);
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
        PERFORM pg_temp.act(NULL);
        RETURN btrim(SQLSTATE || ' ' || COALESCE(v_hint, ''));
    END;
    PERFORM pg_temp.act(NULL);
    PERFORM set_config('probe.flight', v_out ->> 'placement_id', true);
    RETURN (v_out ->> 'allocation') || ' ' || (v_out ->> 'state');
END $$;
CREATE FUNCTION pg_temp.click(p_flight uuid, p_viewer uuid, p_tier text DEFAULT 'match') RETURNS void LANGUAGE sql AS $$
    SELECT marketplace.record_promotion_events(p_viewer, 'probe-session', jsonb_build_array(jsonb_build_object(
        'placement_id', p_flight, 'kind', 'click', 'tier', p_tier, 'surface', 'explore_results', 'niche', 'probe:niche',
        'nonce', replace(gen_random_uuid()::text, '-', ''))));
$$;
-- The journal ties that do not close and the conservation identity, in GBP.
CREATE FUNCTION pg_temp.books() RETURNS text LANGUAGE sql AS $$
    SELECT concat_ws('/',
        (SELECT string_agg(t.tie || ':' || t.gap_minor, ',' ORDER BY t.tie) FROM finance.v_journal_ties t WHERE t.currency = 'GBP' AND t.gap_minor <> 0),
        (SELECT c.imbalance_minor::text FROM finance.v_conservation_identity c WHERE c.currency = 'GBP'));
$$;
CREATE FUNCTION pg_temp.revenue() RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE(sum(l.credit_minor - l.debit_minor), 0)::bigint FROM finance.journal_lines l
      JOIN finance.journal_accounts a ON a.id = l.account_id WHERE a.code = 'promotion_revenue';
$$;
CREATE FUNCTION pg_temp.wallet() RETURNS finance.wallets LANGUAGE sql AS $$
    SELECT w FROM finance.wallets w WHERE w.owner_id = pg_temp.id('seller') AND w.currency = 'GBP' AND w.owner_type IN ('user', 'freelancer');
$$;

DO $$
DECLARE
    v_listing catalogue.listings;
    v_people uuid[];
    i integer;
BEGIN
    DELETE FROM marketplace.promoted_placements;
    SELECT l.* INTO v_listing FROM catalogue.listings l JOIN catalogue.products p ON p.id = l.product_id
     WHERE l.status = 'published' AND l.owner_team_id IS NULL AND p.price_cents >= 1000 AND upper(p.currency) = 'USD'
     ORDER BY l.id LIMIT 1;
    SELECT array_agg(x.user_id) INTO v_people FROM (SELECT u.user_id FROM org.users_public u
         WHERE NOT org.fn_is_minor(u.user_id) AND u.user_id <> v_listing.owner_user_id ORDER BY u.user_id LIMIT 6) x;
    PERFORM set_config('probe.listing', v_listing.id::text, true), set_config('probe.product', v_listing.product_id::text, true),
            set_config('probe.seller', v_listing.owner_user_id::text, true);
    FOR i IN 1..6 LOOP PERFORM set_config('probe.v' || i, v_people[i]::text, true); END LOOP;
    UPDATE security.platform_params SET value = 'true'::jsonb WHERE key IN ('promo_paid_enabled', 'promo_sale_share_enabled',
        'platform_fee_tax_enabled');
    UPDATE org.entity_standing SET reliability_efficiency = 0.5 WHERE subject_id = v_listing.owner_user_id;
    DELETE FROM finance.entitlement_grants WHERE subject_id = v_listing.owner_user_id;
    IF EXISTS (SELECT 1 FROM finance.wallets w WHERE w.owner_id = v_listing.owner_user_id AND w.currency = 'GBP') THEN
        RAISE EXCEPTION 'FAIL fixture: the seller already holds a GBP wallet';
    END IF;
END $$;
-- #endregion

-- #region 1. The budget
DO $$
DECLARE
    v_seller uuid := pg_temp.id('seller');
    v_listing uuid := pg_temp.id('listing');
    v_type text := finance.fn_person_wallet_type(pg_temp.id('seller'));
    v_before finance.wallets;
    v_available bigint;
    v_pot finance.wallet_pots;
    v_sql text;
BEGIN
    PERFORM pg_temp.ok(pg_temp.ask(v_seller, v_listing, 'paid', 20, 15) = 'PF402', '1 a seller with no GBP wallet has nothing to spend');
    INSERT INTO finance.wallets (owner_type, owner_id, currency) VALUES (v_type, v_seller, 'GBP');
    PERFORM finance.fn_wallet_credit(v_seller, v_type, 'GBP', 299, 'topup', 'inbound_payments', gen_random_uuid());
    PERFORM pg_temp.ok(finance.fn_available_cents((pg_temp.wallet()).id) = 299, 'fixture: the seller holds GBP 2.99 Available');
    PERFORM pg_temp.ok(pg_temp.ask(v_seller, v_listing, 'paid', 20, 14) = 'PC409 price_changed', '1 a price other than the posted one is refused');
    PERFORM pg_temp.ok(pg_temp.ask(v_seller, v_listing, 'paid', 9, 15) = '22023'
        AND pg_temp.ask(v_seller, v_listing, 'paid', 201, 15) = '22023'
        AND pg_temp.ask(v_seller, v_listing, 'paid', NULL, 15) = '22023', '1 fewer than 10 or more than 200 clicks is refused');
    PERFORM pg_temp.ok(pg_temp.ask(v_seller, v_listing, 'paid', 20, 15) = 'PF402', '1 a penny short of the budget is refused');
    PERFORM finance.fn_wallet_credit(v_seller, v_type, 'GBP', 701, 'topup', 'inbound_payments', gen_random_uuid());
    v_before := pg_temp.wallet();
    v_available := finance.fn_available_cents(v_before.id);
    PERFORM set_config('probe.books', pg_temp.books(), true);
    PERFORM set_config('probe.revenue', pg_temp.revenue()::text, true);
    PERFORM pg_temp.ok(pg_temp.ask(v_seller, v_listing, 'paid', 20, 15) = 'paid live', '1 20 clicks at 15p starts');
    PERFORM pg_temp.ok((pg_temp.wallet()).balance_cents = v_before.balance_cents AND finance.fn_available_cents(v_before.id) = v_available - 300,
        '1 300 is set aside: Available falls, the balance does not');
    SELECT pot.* INTO v_pot FROM finance.wallet_pots pot JOIN marketplace.promoted_placements pp ON pp.pot_id = pot.id WHERE pp.id = pg_temp.id('flight');
    PERFORM pg_temp.ok(v_pot.purpose = 'promotion' AND v_pot.balance_cents = 300 AND v_pot.currency = 'GBP', '1 in a promotion pot of its own');
    PERFORM set_config('probe.pot', v_pot.id::text, true);
    PERFORM pg_temp.act(v_seller);
    FOREACH v_sql IN ARRAY ARRAY[format('SELECT finance.move_pot_funds(%L, 100, ''out'')', v_pot.id), format('SELECT finance.move_pot_funds(%L, 100, ''in'')', v_pot.id),
        format('SELECT finance.save_wallet_pot(%L, %L, ''savings'', ''Mine'', 0, NULL, false)', v_before.id, v_pot.id),
        format('SELECT finance.save_wallet_pot(%L, NULL, ''promotion'', ''Mine'', 0, NULL, false)', v_before.id)] LOOP
        BEGIN
            EXECUTE v_sql;
            RAISE EXCEPTION 'FAIL 1 the seller changed a promotion pot: %', v_sql;
        EXCEPTION WHEN SQLSTATE 'PC409' THEN NULL;
        END;
    END LOOP;
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(true, '1 the seller can neither empty, fill, rename nor make one (PC409)');
END $$;
-- #endregion

-- #region 2 and 3. The charge, and what comes back
DO $$
DECLARE
    f uuid := pg_temp.id('flight');
    v_before finance.wallets := pg_temp.wallet();
    v_out jsonb;
    v_charge finance.promotion_charges;
    v_tax uuid;
BEGIN
    PERFORM pg_temp.click(f, pg_temp.id('v1')), pg_temp.click(f, pg_temp.id('v2')), pg_temp.click(f, pg_temp.id('v3'), 'related'), pg_temp.click(f, pg_temp.id('v1')),
            pg_temp.click(f, pg_temp.id('seller')), pg_temp.click(f, NULL);
    PERFORM pg_temp.ok((SELECT array_agg(charge_cents ORDER BY charge_cents) FROM marketplace.promotion_events WHERE placement_id = f AND counted > 0) = ARRAY[7, 15, 15]::bigint[]
        AND NOT EXISTS (SELECT 1 FROM marketplace.promotion_events WHERE placement_id = f AND counted = 0 AND charge_cents <> 0),
        '2 two clicks at 15p, a related one at half rounded down, and a repeat, the seller''s own and a guest''s at nothing');
    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '47 hours 59 minutes' WHERE placement_id = f;
    v_out := finance.fn_settle_promotions();
    PERFORM pg_temp.ok(v_out = '{"charged": 0, "amount_minor": 0, "closed": 0, "failed": 0}'::jsonb, '2 nothing is charged inside the hold: ' || v_out::text);
    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '48 hours' WHERE placement_id = f;
    v_out := finance.fn_settle_promotions();
    PERFORM pg_temp.ok(v_out = '{"charged": 1, "amount_minor": 37, "closed": 0, "failed": 0}'::jsonb, '2 after it, 37p is: ' || v_out::text);
    SELECT * INTO v_charge FROM finance.promotion_charges WHERE placement_id = f;
    PERFORM pg_temp.ok(v_charge.clicks = 3 AND v_charge.amount_cents = 37 AND v_charge.shortfall_cents = 0, '2 one charge row for three clicks');
    PERFORM pg_temp.ok((pg_temp.wallet()).balance_cents = v_before.balance_cents - 37
        AND (SELECT balance_cents FROM finance.wallet_pots WHERE id = pg_temp.id('pot')) = 263
        AND (SELECT count(*) = 1 AND max(t.amount_cents) = 37 AND max(t.direction::text) = 'debit' FROM finance.transactions t
              WHERE t.reason = 'promotion_spend' AND t.ref_table = 'promotion_charges' AND t.ref_id = v_charge.id),
        '2 the wallet paid it once, out of the pot');
    PERFORM pg_temp.ok(pg_temp.revenue() = current_setting('probe.revenue')::bigint + 37, '2 the journal booked it as promotion revenue');
    PERFORM pg_temp.ok(pg_temp.books() = current_setting('probe.books'), '2 every journal tie and the conservation identity held: ' || pg_temp.books());
    SELECT ft.id INTO v_tax FROM finance.fee_taxes ft
     WHERE ft.promotion_charge_id = v_charge.id AND ft.source = 'promotion' AND ft.kind = 'charge' AND ft.fee_minor = 37
       AND ft.customer_kind = 'person' AND ft.customer_id = pg_temp.id('seller');
    PERFORM pg_temp.ok(v_tax IS NOT NULL, '2 the platform''s tax on it is asked for, as a supply to the seller');
    PERFORM finance.record_fee_tax(v_tax, 6, 20, 'United Kingdom VAT 20%', false, 'taxcalc_probe_promo', 'GB', NULL, 'txcd_10000000');
    PERFORM pg_temp.ok(pg_temp.revenue() = current_setting('probe.revenue')::bigint + 31 AND pg_temp.books() = current_setting('probe.books')
        AND (pg_temp.wallet()).balance_cents = v_before.balance_cents - 37,
        '2 6p of VAT comes out of the platform''s revenue, not the seller''s wallet, and the books hold');
    PERFORM pg_temp.ok(finance.fn_settle_promotions() ->> 'charged' = '0' AND (SELECT count(*) FROM finance.promotion_charges WHERE placement_id = f) = 1, '3 a second run charges nothing');

    PERFORM pg_temp.click(f, pg_temp.id('v4'));
    PERFORM pg_temp.act(pg_temp.id('seller'));
    PERFORM marketplace.stop_listing_promotion(pg_temp.id('listing'));
    PERFORM pg_temp.act(NULL);
    PERFORM pg_temp.ok(finance.fn_settle_promotions() ->> 'closed' = '0', '3 a stopped flight waits for its last click''s hold');
    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '3 days' WHERE placement_id = f;
    v_out := finance.fn_settle_promotions();
    PERFORM pg_temp.ok(v_out = '{"charged": 1, "amount_minor": 15, "closed": 1, "failed": 0}'::jsonb, '3 then charges it and closes: ' || v_out::text);
    PERFORM pg_temp.ok((SELECT NOT active AND balance_cents = 0 AND archived_at IS NOT NULL FROM finance.wallet_pots WHERE id = pg_temp.id('pot'))
        AND (pg_temp.wallet()).balance_cents = v_before.balance_cents - 52 AND finance.fn_available_cents(v_before.id) = v_before.balance_cents - 52,
        '3 the 248 left is Available again and the pot is archived');
    PERFORM pg_temp.ok((SELECT spend_cents = 52 AND settled_at IS NOT NULL FROM marketplace.promoted_placements WHERE id = f)
        AND pg_temp.books() = current_setting('probe.books'), '3 the flight records 52p spent, and the books still balance');
    PERFORM pg_temp.ok((SELECT COALESCE(sum(CASE WHEN m.direction = 'in' THEN m.amount_cents ELSE -m.amount_cents END), 0) = 0 FROM finance.pot_movements m WHERE m.pot_id = pg_temp.id('pot')),
        '3 the pot''s own ledger nets to nothing');
END $$;
-- #endregion

-- #region 4. A recovery takes the pot
DO $$
DECLARE
    f uuid;
    v_out jsonb;
    v_balance bigint;
BEGIN
    UPDATE marketplace.promoted_placements SET starts_at = now() - interval '9 days', cancelled_at = now() - interval '8 days';
    PERFORM pg_temp.ok(pg_temp.ask(pg_temp.id('seller'), pg_temp.id('listing'), 'paid', 20, 15) = 'paid live', '4 a second paid flight, a week later');
    f := pg_temp.id('flight');
    PERFORM pg_temp.click(f, pg_temp.id('v5')), pg_temp.click(f, pg_temp.id('v6'));
    UPDATE finance.wallet_pots SET balance_cents = 20 WHERE id = (SELECT pot_id FROM marketplace.promoted_placements WHERE id = f);
    PERFORM marketplace.fn_scan_promotions();
    PERFORM pg_temp.ok((SELECT marketplace.fn_promotion_state(pp) = 'paused' AND pp.paused_reason = 'budget' FROM marketplace.promoted_placements pp WHERE id = f), '4 a pot short of the budget pauses the flight');
    v_balance := (pg_temp.wallet()).balance_cents;
    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '49 hours' WHERE placement_id = f;
    v_out := finance.fn_settle_promotions();
    PERFORM pg_temp.ok(v_out ->> 'amount_minor' = '20' AND (SELECT amount_cents = 20 AND shortfall_cents = 10 FROM finance.promotion_charges WHERE placement_id = f)
        AND (pg_temp.wallet()).balance_cents = v_balance - 20, '4 only what is left is charged, and 10p is written off: ' || v_out::text);
    UPDATE marketplace.promoted_placements SET starts_at = now() - interval '9 days', cancelled_at = now() - interval '8 days' WHERE id = f;
    PERFORM finance.fn_settle_promotions();
END $$;
-- #endregion

-- #region 5. The posted price
DO $$
DECLARE
    v_seller uuid := pg_temp.id('seller');
    f uuid;
    v_niche text;
    v_monday date := pg_catalog.date_trunc('week', now() AT TIME ZONE 'UTC')::date;
BEGIN
    UPDATE marketplace.promoted_placements SET starts_at = now() - interval '40 days';
    PERFORM finance.fn_wallet_credit(v_seller, finance.fn_person_wallet_type(v_seller), 'GBP', 5000, 'topup', 'inbound_payments', gen_random_uuid());
    PERFORM pg_temp.ok(pg_temp.ask(v_seller, pg_temp.id('listing'), 'paid', 40, 15) = 'paid live', '5 a 600p budget');
    f := pg_temp.id('flight');
    SELECT niche INTO v_niche FROM marketplace.promoted_placements WHERE id = f;
    DELETE FROM marketplace.promotion_events;
    PERFORM pg_temp.ok(marketplace.fn_set_promotion_rates(v_monday + 1) = 0
        AND NOT EXISTS (SELECT 1 FROM marketplace.promotion_rate_cards WHERE niche = v_niche), '5 only a Monday sets prices');
    PERFORM marketplace.fn_set_promotion_rates(v_monday);
    PERFORM pg_temp.ok(marketplace.fn_promotion_price(v_niche) = 60, '5 budgets with no clicks to spend them on set the ceiling');
    INSERT INTO marketplace.promotion_events (placement_id, kind, viewer_user_id, session_id, tier, surface, niche, nonce, counted, charge_cents, occurred_at)
    SELECT f, 'click', pg_temp.id('v1'), 'probe-session', 'match', 'explore_results', v_niche, 'probe-rate-' || n, 1, 0, now() - interval '1 day' FROM generate_series(1, 25) n;
    PERFORM marketplace.fn_set_promotion_rates(v_monday);
    PERFORM pg_temp.ok(marketplace.fn_promotion_price(v_niche) = 24, '5 600p over 25 clicks a week is 24p');
    PERFORM pg_temp.ok((SELECT price_per_click_cents FROM marketplace.promoted_placements WHERE id = f) = 15, '5 a running flight keeps the price it bought at');
    UPDATE marketplace.promoted_placements SET starts_at = now() - interval '9 days', cancelled_at = now() - interval '8 days' WHERE id = f;
    PERFORM marketplace.fn_set_promotion_rates(v_monday);
    PERFORM pg_temp.ok(marketplace.fn_promotion_price(v_niche) = 15, '5 with nobody paying it is back at the floor');
    DELETE FROM marketplace.promotion_events;
    PERFORM finance.fn_settle_promotions();
END $$;
-- #endregion

-- #region 6. Pay when it sells
-- One purchase of the listing's product by one person from their USD wallet: the commission rate recorded.
CREATE FUNCTION pg_temp.buy(p_buyer uuid) RETURNS finance.order_lines LANGUAGE plpgsql AS $$
DECLARE
    v_type text := finance.fn_person_wallet_type(p_buyer);
    v_basket uuid;
    v_line uuid;
    v_price bigint := (SELECT price_cents FROM catalogue.products WHERE id = pg_temp.id('product'));
    v_out jsonb;
    v_row finance.order_lines;
BEGIN
    PERFORM finance.fn_wallet_credit(p_buyer, v_type, 'USD', v_price, 'topup', 'inbound_payments', gen_random_uuid());
    INSERT INTO finance.baskets (owner_type, owner_id, name) VALUES (v_type, p_buyer, 'Probe promotion') RETURNING id INTO v_basket;
    INSERT INTO finance.basket_items (basket_id, item_type, item_id, title, unit_price_minor, currency, destination_email, metadata)
    SELECT v_basket, 'digital_product', p.id, p.title, p.price_cents, p.currency, 'probe@example.com', '{"deliveryTermsAccepted": true}'
      FROM catalogue.products p WHERE p.id = pg_temp.id('product') RETURNING id INTO v_line;
    PERFORM pg_temp.act(p_buyer);
    v_out := finance.place_wallet_order(v_basket, ARRAY[v_line], 'USD', jsonb_build_object(v_line::text, v_price), NULL, 'probe-' || v_line, v_price);
    PERFORM pg_temp.act(NULL);
    SELECT * INTO v_row FROM finance.order_lines WHERE order_id = (v_out ->> 'order_id')::uuid LIMIT 1;
    RETURN v_row;
END $$;

DO $$
DECLARE
    f uuid;
    v_line finance.order_lines;
    v_price bigint := (SELECT price_cents FROM catalogue.products WHERE id = pg_temp.id('product'));
BEGIN
    PERFORM pg_temp.ok(pg_temp.ask(pg_temp.id('seller'), pg_temp.id('listing'), 'sale_share', NULL, NULL) = 'sale_share live', '6 a pay-when-it-sells flight costs nothing to start');
    f := pg_temp.id('flight');
    PERFORM pg_temp.ok((SELECT pot_id IS NULL AND budget_cents IS NULL FROM marketplace.promoted_placements WHERE id = f), '6 and sets nothing aside');
    PERFORM pg_temp.click(f, pg_temp.id('v1')), pg_temp.click(f, pg_temp.id('v2'));
    v_line := pg_temp.buy(pg_temp.id('v1'));
    PERFORM pg_temp.ok(v_line.platform_fee_bp = 2000 AND v_line.platform_fee_minor = div(v_price * 2000, 10000)
        AND v_line.promotion_click_id = (SELECT id FROM marketplace.promotion_events WHERE placement_id = f AND viewer_user_id = pg_temp.id('v1')),
        format('6 the person who clicked buys: %s of %s is the platform''s, and the line names the click', v_line.platform_fee_minor, v_price));
    v_line := pg_temp.buy(pg_temp.id('v3'));
    PERFORM pg_temp.ok(v_line.platform_fee_bp = 800 AND v_line.promotion_click_id IS NULL, '6 a buyer who never clicked costs the ordinary 8%');
    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '30 days 1 minute' WHERE placement_id = f AND viewer_user_id = pg_temp.id('v2');
    v_line := pg_temp.buy(pg_temp.id('v2'));
    PERFORM pg_temp.ok(v_line.platform_fee_bp = 800 AND v_line.promotion_click_id IS NULL, '6 so does one who clicked more than 30 days ago');
    UPDATE marketplace.promoted_placements SET allocation = 'plan', clicks_quota = 10 WHERE id = f;
    PERFORM pg_temp.click(f, pg_temp.id('v4'));
    v_line := pg_temp.buy(pg_temp.id('v4'));
    PERFORM pg_temp.ok(v_line.platform_fee_bp = 800 AND v_line.promotion_click_id IS NOT NULL, '6 and a click on a plan''s promotion, though the sale is counted as its result');
END $$;
-- #endregion

ROLLBACK;
