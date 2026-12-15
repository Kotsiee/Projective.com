-- =============================================================================================
-- Probe: paying on account credits exactly what the order charges (audits/finance.md CO20).
--
-- finance.place_on_account_order credits the business wallet with `p_amount` (`on_account_credit`)
-- and then lets place_wallet_order debit the order's own server-priced total. The function is granted
-- to `authenticated`, so `p_amount` is caller input: before the guard an inflated amount left the
-- surplus in the wallet as Available, withdrawable balance (invoiced later as if it had been spent),
-- and a short amount quietly took the rest from money already in the wallet. Now any amount that is
-- not the order's charge is refused PC409 (the checkout's "price changed") and the credit goes with
-- it. A replayed idempotency key still replays the order and credits nothing, whatever amount it
-- carries.
--
-- The limit holds under concurrency (N5): the order takes a transaction-scoped advisory lock keyed on
-- the business and currency before it reads what the business owes, so two baskets bought at once
-- are serialised and the second reads the first's credit. Asserted by the lock being held after an
-- order, and by an order that would pass the limit (counting every earlier basket) being refused PF402.
--
-- The limit is per currency (audits/finance.md C15; Decision #337, ruling M5 (e)): `on_account_limit_cents`
-- is a map in each currency's minor units, read through finance.fn_param_minor, so a CHF order is
-- judged against the CHF entry, never GBP's figure or the default; a currency with no entry and no
-- default is refused PF402 `limit_not_configured`, and its standing offers no headroom.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 \
--     < supabase/probes/on_account_amount.sql
--
-- Fixture (seeded): the first open business pipeline project owned by a member other than the
-- business's owner; the owner (who holds `purchase` and `spend`) buys one priced ticket line per case.
-- The business is made KYB-verified and switched to monthly invoicing inside the transaction. A clean
-- run prints only PASS notices; any failure ends the run in an error listing every failed case.
-- =============================================================================================

BEGIN;

-- #region Helpers
CREATE TEMP SEQUENCE probe_sort;
CREATE FUNCTION pg_temp.act(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT pg_catalog.set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true),
           pg_catalog.set_config('request.jwt.claims',
               CASE WHEN p_uid IS NULL THEN ''
                    ELSE pg_catalog.json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
$$;

-- A fresh business basket holding one priced ticket line on a new stage of the project; the line id.
CREATE FUNCTION pg_temp.line(p_project uuid, p_biz uuid, p_currency text, p_price bigint) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
    v_n int := nextval('pg_temp.probe_sort')::int;
    v_stage uuid;
    v_ticket uuid;
    v_basket uuid;
    v_line uuid;
BEGIN
    INSERT INTO projects.project_stages (project_id, name, sort_order, status, unit_price_cents)
    VALUES (p_project, 'Probe OA ' || v_n, 900 + v_n, 'open', p_price) RETURNING id INTO v_stage;
    INSERT INTO projects.tickets (project_id, current_stage_id, title, description, text_description)
    VALUES (p_project, v_stage, 'Probe OA T' || v_n, '{"t":"x"}', 'A description.') RETURNING id INTO v_ticket;
    INSERT INTO finance.baskets (owner_type, owner_id, name) VALUES ('business', p_biz, 'Probe OA ' || v_n)
    RETURNING id INTO v_basket;
    INSERT INTO finance.basket_items (basket_id, item_type, item_id, stage_id, ticket_id, title, unit_price_minor, currency)
    VALUES (v_basket, 'project_ticket', p_project, v_stage, v_ticket, 'Probe line', p_price, p_currency)
    RETURNING id INTO v_line;
    RETURN v_line;
END $$;

CREATE FUNCTION pg_temp.basket_of(p_line uuid) RETURNS uuid LANGUAGE sql AS $$
    SELECT basket_id FROM finance.basket_items WHERE id = p_line;
$$;

-- Every on-account credit ever written against one basket.
CREATE FUNCTION pg_temp.credited(p_basket uuid) RETURNS bigint LANGUAGE sql AS $$
    SELECT COALESCE(sum(amount_cents), 0)::bigint FROM finance.transactions
     WHERE reason = 'on_account_credit' AND ref_table = 'baskets' AND ref_id = p_basket;
$$;
-- #endregion

DO $$
DECLARE
    c_price constant bigint := 15000;
    -- What the order costs: the price and the client's 3.5% service fee (Decision #764).
    c_total constant bigint := 15525;
    v_project uuid;
    v_biz uuid;
    v_owner uuid;
    v_currency text;
    v_wallet uuid;
    v_line uuid;
    v_basket uuid;
    v_b0 bigint;
    v_owed bigint;
    v_out jsonb;
    v_fail text[] := '{}';
    v_case text;
BEGIN
    -- #region Fixture (as postgres)
    SELECT p.id, p.client_business_id, bp.owner_user_id, upper(COALESCE(p.currency, 'USD'))
      INTO v_project, v_biz, v_owner, v_currency
      FROM projects.projects p
      JOIN org.business_profiles bp ON bp.id = p.client_business_id
     WHERE p.owner_user_id <> bp.owner_user_id
       AND p.format = 'pipeline' AND p.structure_variation = 'standard'
       AND p.status NOT IN ('completed', 'cancelled', 'archived')
     ORDER BY p.id LIMIT 1;
    IF v_project IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: no business pipeline project owned by a member other than the business owner — run deno task db:reset';
    END IF;
    INSERT INTO projects.project_participants (project_id, profile_type, profile_id, role)
    SELECT v_project, 'business', v_biz, 'client'
     WHERE NOT EXISTS (SELECT 1 FROM projects.project_participants pp
                        WHERE pp.project_id = v_project AND pp.profile_type = 'business' AND pp.profile_id = v_biz);
    UPDATE org.business_profiles SET kyb_status = 'verified', invoicing_mode = 'intervaled_monthly' WHERE id = v_biz;
    IF EXISTS (SELECT 1 FROM finance.invoices i
                WHERE i.issue_to_business_id = v_biz
                  AND (i.status = 'overdue' OR (i.status = 'issued' AND i.due_date < now()))) THEN
        RAISE EXCEPTION 'FAIL fixture: the business has an overdue invoice';
    END IF;
    v_wallet := finance.fn_ensure_wallet('business', v_biz, v_currency);
    UPDATE finance.wallets SET approval_threshold_cents = NULL WHERE id = v_wallet;
    UPDATE security.platform_params SET value = '{"default": 0}'::jsonb WHERE key = 'vault_approval_threshold_cents';
    DELETE FROM finance.spending_limits WHERE wallet_id = v_wallet AND member_user_id = v_owner;
    -- Money already in the wallet: what a short `p_amount` used to take the rest from.
    PERFORM finance.fn_wallet_credit(v_biz, 'business', v_currency, 100000, 'topup', 'inbound_payments', gen_random_uuid());
    RAISE NOTICE 'fixture project=% business=% buyer(owner)=% wallet=% %', v_project, v_biz, v_owner, v_wallet, v_currency;
    -- #endregion

    PERFORM pg_temp.act(v_owner);

    -- #region 1. An inflated amount is refused, and no credit survives
    v_case := '1 inflated amount refused';
    v_line := pg_temp.line(v_project, v_biz, v_currency, c_price);
    v_basket := pg_temp.basket_of(v_line);
    v_b0 := (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet);
    BEGIN
        PERFORM finance.place_on_account_order(v_basket, ARRAY[v_line], v_currency,
            jsonb_build_object(v_line::text, c_price), NULL, 'probe-oa-1', c_total + 500000);
        v_fail := v_fail || format('%s: accepted — wallet %s, on-account credit %s', v_case,
            (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet) - v_b0, pg_temp.credited(v_basket));
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = 'PC409' THEN
            RAISE NOTICE 'PASS %: % %', v_case, SQLSTATE, SQLERRM;
        ELSE
            v_fail := v_fail || format('%s: refused %s %s (expected PC409)', v_case, SQLSTATE, SQLERRM);
        END IF;
    END;
    IF pg_temp.credited(v_basket) <> 0 OR EXISTS (SELECT 1 FROM finance.orders WHERE idempotency_key = 'probe-oa-1') THEN
        v_fail := v_fail || format('%s: left a credit of %s or an order behind', v_case, pg_temp.credited(v_basket));
    END IF;
    -- #endregion

    -- #region 2. A short amount is refused rather than topped up from the wallet's own money
    v_case := '2 short amount refused';
    v_line := pg_temp.line(v_project, v_biz, v_currency, c_price);
    v_basket := pg_temp.basket_of(v_line);
    v_b0 := (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet);
    BEGIN
        PERFORM finance.place_on_account_order(v_basket, ARRAY[v_line], v_currency,
            jsonb_build_object(v_line::text, c_price), NULL, 'probe-oa-2', c_total - 10000);
        v_fail := v_fail || format('%s: accepted — wallet %s', v_case,
            (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet) - v_b0);
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = 'PC409' THEN
            RAISE NOTICE 'PASS %: % %', v_case, SQLSTATE, SQLERRM;
        ELSE
            v_fail := v_fail || format('%s: refused %s %s (expected PC409)', v_case, SQLSTATE, SQLERRM);
        END IF;
    END;
    -- #endregion

    -- #region 3. The exact amount pays: credit = total, the wallet's own money untouched, and the order
    -- is written `invoiced`, "On account", with nothing charged now (DB7)
    v_case := '3 exact amount pays';
    v_line := pg_temp.line(v_project, v_biz, v_currency, c_price);
    v_basket := pg_temp.basket_of(v_line);
    v_b0 := (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet);
    BEGIN
        v_out := finance.place_on_account_order(v_basket, ARRAY[v_line], v_currency,
            jsonb_build_object(v_line::text, c_price), NULL, 'probe-oa-3', c_total);
        IF EXISTS (SELECT 1 FROM finance.orders WHERE idempotency_key = 'probe-oa-3' AND total_minor = c_total
                      AND charged_minor = 0 AND status = 'invoiced' AND payment_method_label = 'On account')
           AND v_out ->> 'status' = 'invoiced'
           AND pg_temp.credited(v_basket) = c_total
           AND (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet) = v_b0 THEN
            RAISE NOTICE 'PASS %: invoiced on account for %, credited %, wallet unchanged', v_case, c_total, c_total;
        ELSE
            v_fail := v_fail || format('%s: order %s, credited %s, wallet %s', v_case,
                (SELECT row_to_json(o)::text FROM (SELECT status, payment_method_label, total_minor, charged_minor
                   FROM finance.orders WHERE idempotency_key = 'probe-oa-3') o),
                pg_temp.credited(v_basket), (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet) - v_b0);
        END IF;
    EXCEPTION WHEN OTHERS THEN v_fail := v_fail || format('%s: refused %s %s', v_case, SQLSTATE, SQLERRM);
    END;
    -- #endregion

    -- #region 4. A replayed key replays the order and credits nothing, whatever amount it carries
    v_case := '4 replay credits nothing';
    v_b0 := (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet);
    BEGIN
        v_out := finance.place_on_account_order(v_basket, ARRAY[v_line], v_currency,
            jsonb_build_object(v_line::text, c_price), NULL, 'probe-oa-3', c_total + 999999);
        IF pg_temp.credited(v_basket) = c_total
           AND (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet) = v_b0
           AND (SELECT count(*) FROM finance.orders WHERE idempotency_key = 'probe-oa-3') = 1 THEN
            RAISE NOTICE 'PASS %: one order, credit still %', v_case, c_total;
        ELSE
            v_fail := v_fail || format('%s: credited %s, wallet %s', v_case, pg_temp.credited(v_basket),
                (SELECT balance_cents FROM finance.wallets WHERE id = v_wallet) - v_b0);
        END IF;
    EXCEPTION WHEN OTHERS THEN v_fail := v_fail || format('%s: refused %s %s', v_case, SQLSTATE, SQLERRM);
    END;
    -- #endregion

    -- #region 5. The order took the per-(business, currency) lock and holds it to commit (N5)
    v_case := '5 on-account lock held';
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_locks l
         WHERE l.locktype = 'advisory' AND l.pid = pg_catalog.pg_backend_pid() AND l.granted
           AND l.objsubid = 1
           AND l.classid::bigint = (pg_catalog.hashtextextended('finance.on_account:' || v_biz::text || ':' || v_currency, 0) >> 32) & 4294967295
           AND l.objid::bigint = pg_catalog.hashtextextended('finance.on_account:' || v_biz::text || ':' || v_currency, 0) & 4294967295
    ) THEN
        RAISE NOTICE 'PASS %: a concurrent on-account order for this business and currency waits for this one', v_case;
    ELSE
        v_fail := v_fail || format('%s: no advisory lock keyed on the business and currency', v_case);
    END IF;
    -- #endregion

    -- #region 6. An order that would pass the limit is refused, the owed figure counting every basket
    v_case := '6 limit counts every basket';
    UPDATE security.platform_params
       SET value = jsonb_build_object(v_currency, finance.fn_on_account_owed(v_biz, v_currency) + c_total - 1)
     WHERE key = 'on_account_limit_cents';
    v_line := pg_temp.line(v_project, v_biz, v_currency, c_price);
    v_basket := pg_temp.basket_of(v_line);
    BEGIN
        PERFORM finance.place_on_account_order(v_basket, ARRAY[v_line], v_currency,
            jsonb_build_object(v_line::text, c_price), NULL, 'probe-oa-6', c_total);
        v_fail := v_fail || format('%s: accepted past the limit', v_case);
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = 'PF402' AND SQLERRM NOT LIKE 'limit_not_configured%' THEN
            RAISE NOTICE 'PASS %: % %', v_case, SQLSTATE, SQLERRM;
        ELSE
            v_fail := v_fail || format('%s: refused %s %s (expected PF402 past the limit)', v_case, SQLSTATE, SQLERRM);
        END IF;
    END;
    -- #endregion

    -- #region 7. A CHF order is judged against the CHF limit, never GBP's figure or the default (C15; CHF, because INR is display-only, #423 (B))
    v_case := '7 CHF judged against the CHF limit';
    UPDATE projects.projects SET currency = 'CHF' WHERE id = v_project;
    v_owed := finance.fn_on_account_owed(v_biz, 'CHF');
    -- One minor unit past the CHF entry, while GBP's figure and the default would both allow it.
    UPDATE security.platform_params
       SET value = jsonb_build_object('GBP', 2500000, 'default', 999999999999, 'CHF', v_owed + c_total - 1)
     WHERE key = 'on_account_limit_cents';
    v_line := pg_temp.line(v_project, v_biz, 'CHF', c_price);
    v_basket := pg_temp.basket_of(v_line);
    BEGIN
        PERFORM finance.place_on_account_order(v_basket, ARRAY[v_line], 'CHF',
            jsonb_build_object(v_line::text, c_price), NULL, 'probe-oa-7a', c_total);
        v_fail := v_fail || format('%s: accepted one unit past the CHF entry', v_case);
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = 'PF402' AND SQLERRM NOT LIKE 'limit_not_configured%' THEN
            RAISE NOTICE 'PASS %: one unit past the CHF entry is refused % %', v_case, SQLSTATE, SQLERRM;
        ELSE
            v_fail := v_fail || format('%s: refused %s %s (expected PF402 past the limit)', v_case, SQLSTATE, SQLERRM);
        END IF;
    END;
    -- Exactly the CHF entry, while GBP's figure and the default would both refuse it.
    UPDATE security.platform_params
       SET value = jsonb_build_object('GBP', 1, 'default', 1, 'CHF', v_owed + c_total)
     WHERE key = 'on_account_limit_cents';
    v_line := pg_temp.line(v_project, v_biz, 'CHF', c_price);
    v_basket := pg_temp.basket_of(v_line);
    BEGIN
        v_out := finance.place_on_account_order(v_basket, ARRAY[v_line], 'CHF',
            jsonb_build_object(v_line::text, c_price), NULL, 'probe-oa-7b', c_total);
        IF v_out ->> 'status' = 'invoiced'
           AND (finance.get_on_account_standing(v_biz, 'CHF') ->> 'limit_minor')::bigint = v_owed + c_total
           AND (finance.get_on_account_standing(v_biz, 'CHF') ->> 'headroom_minor')::bigint = 0 THEN
            RAISE NOTICE 'PASS %: up to the CHF entry pays, and the standing reads the CHF limit', v_case;
        ELSE
            v_fail := v_fail || format('%s: answered %s, standing %s', v_case, v_out,
                finance.get_on_account_standing(v_biz, 'CHF'));
        END IF;
    EXCEPTION WHEN OTHERS THEN v_fail := v_fail || format('%s: refused %s %s', v_case, SQLSTATE, SQLERRM);
    END;
    -- #endregion

    -- #region 8. A currency with no entry and no default is refused, never judged by a flat figure
    v_case := '8 no entry and no default refused';
    UPDATE security.platform_params SET value = '{"GBP": 2500000}'::jsonb WHERE key = 'on_account_limit_cents';
    v_line := pg_temp.line(v_project, v_biz, 'CHF', c_price);
    v_basket := pg_temp.basket_of(v_line);
    BEGIN
        PERFORM finance.place_on_account_order(v_basket, ARRAY[v_line], 'CHF',
            jsonb_build_object(v_line::text, c_price), NULL, 'probe-oa-8', c_total);
        v_fail := v_fail || format('%s: accepted with no CHF limit set', v_case);
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE = 'PF402' AND SQLERRM LIKE 'limit_not_configured:%' THEN
            RAISE NOTICE 'PASS %: % %', v_case, SQLSTATE, SQLERRM;
        ELSE
            v_fail := v_fail || format('%s: refused %s %s (expected PF402 limit_not_configured)', v_case, SQLSTATE, SQLERRM);
        END IF;
    END;
    IF (finance.get_on_account_standing(v_biz, 'CHF') ->> 'headroom_minor')::bigint <> 0 THEN
        v_fail := v_fail || format('%s: the standing offers headroom (%s)', v_case,
            finance.get_on_account_standing(v_biz, 'CHF'));
    END IF;
    -- #endregion

    -- #region 9. The resolver: the currency's own entry, else the default, else NULL; definer-only
    v_case := '9 fn_param_minor';
    UPDATE security.platform_params SET value = '{"INR": 270000000, "default": 7}'::jsonb
     WHERE key = 'on_account_limit_cents';
    v_out := jsonb_build_object(
        'inr', finance.fn_param_minor('on_account_limit_cents', ' inr '),
        'jpy', finance.fn_param_minor('on_account_limit_cents', 'JPY'));
    UPDATE security.platform_params SET value = '{"INR": 270000000}'::jsonb WHERE key = 'on_account_limit_cents';
    v_out := v_out || jsonb_build_object('unset', finance.fn_param_minor('on_account_limit_cents', 'JPY'));
    -- A bare number, the flat shape before the maps, reads as {"default": n}.
    UPDATE security.platform_params SET value = '2500000'::jsonb WHERE key = 'on_account_limit_cents';
    v_out := v_out || jsonb_build_object(
        'bare', finance.fn_param_minor('on_account_limit_cents', 'INR'),
        'missing', finance.fn_param_minor('probe_no_such_param', 'GBP'),
        'client', has_function_privilege('authenticated', 'finance.fn_param_minor(text, text)', 'EXECUTE')
               OR has_function_privilege('anon', 'finance.fn_param_minor(text, text)', 'EXECUTE'));
    IF v_out = '{"inr": 270000000, "jpy": 7, "unset": null, "bare": 2500000, "missing": null, "client": false}'::jsonb THEN
        RAISE NOTICE 'PASS %: own entry, else the default (a bare number is one), else NULL; no client may call it', v_case;
    ELSE
        v_fail := v_fail || format('%s: read %s', v_case, v_out);
    END IF;
    -- #endregion

    PERFORM pg_temp.act(NULL);
    IF cardinality(v_fail) > 0 THEN
        RAISE EXCEPTION 'FAIL %', array_to_string(v_fail, E'\n     ');
    END IF;
END $$;

ROLLBACK;
