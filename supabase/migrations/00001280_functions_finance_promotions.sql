-- ============================================================================
-- 00001280 functions finance — paid promotions (Decision #770)
--
-- A `paid` promotion's money, from the seller's wallet to platform revenue. Escrow is never involved.
--   1. Starting one sets its whole budget aside in a `promotion` pot on the seller's GBP wallet: cleared,
--      Available money only, never an overdraft and never topped up by itself. The pot is an earmark
--      (Decision #337, M6): the money stays the seller's and in the wallet's balance.
--   2. Once a day the clicks older than promo_fraud_hold_hours are charged: out of the pot, then one
--      `promotion_spend` debit, one finance.promotion_charges row and one journal entry on
--      `promotion_revenue`.
--   3. When the flight is over and its last click is past the hold, whatever is left goes back to
--      Available and the pot is archived. Nothing is refunded, because nothing unspent was ever taken.
-- A recovery (a chargeback, a card refund) can shrink the pot like any other: the flight pauses
-- (marketplace.fn_scan_promotions) and the clicks it can no longer cover are written off.
-- The flight and its clicks are 00001176 and 00001178. Probe: `supabase/probes/promotion_billing.sql`.
-- ============================================================================

-- #region The budget
CREATE OR REPLACE FUNCTION finance.fn_reserve_promotion_budget(
    p_owner_team uuid, p_owner_user uuid, p_amount bigint, p_title text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_type text := CASE WHEN p_owner_team IS NULL THEN finance.fn_person_wallet_type(p_owner_user) ELSE 'team' END;
    v_wallet finance.wallets;
    v_available bigint;
    v_pot uuid;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'A promotion''s budget is an amount above zero' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_wallet FROM finance.wallets w
     WHERE w.owner_type = v_type AND w.owner_id = COALESCE(p_owner_team, p_owner_user) AND w.currency = 'GBP'
       FOR UPDATE;
    IF v_wallet.id IS NOT NULL AND NOT finance.fn_can_move_wallet_funds(v_wallet.id) THEN
        RAISE EXCEPTION 'You can''t spend this team''s money' USING ERRCODE = '42501';
    END IF;
    v_available := COALESCE(finance.fn_available_cents(v_wallet.id), 0);
    IF v_available < p_amount THEN
        RAISE EXCEPTION 'This promotion needs GBP % and GBP % is available',
            finance.fn_minor_units_text(p_amount, 'GBP'), finance.fn_minor_units_text(GREATEST(v_available, 0), 'GBP')
            USING ERRCODE = 'PF402', DETAIL = pg_catalog.jsonb_build_object(
                'amount_minor', p_amount, 'available_minor', GREATEST(v_available, 0))::text;
    END IF;
    INSERT INTO finance.wallet_pots (wallet_id, purpose, name, currency, balance_cents)
    VALUES (v_wallet.id, 'promotion', pg_catalog.left('Promotion: ' || p_title, 120), v_wallet.currency, p_amount)
    RETURNING id INTO v_pot;
    INSERT INTO finance.pot_movements (pot_id, wallet_id, direction, amount_cents, currency, reason,
                                       balance_after_cents, actor_user_id)
    VALUES (v_pot, v_wallet.id, 'in', p_amount, v_wallet.currency, 'move_in', p_amount, v_uid);
    RETURN v_pot;
END;
$$;

COMMENT ON FUNCTION finance.fn_reserve_promotion_budget(uuid, uuid, bigint, text) IS
'Set a paid promotion''s whole budget aside in a `promotion` pot on its seller''s GBP wallet, and return the
pot (Decision #770). Refusals: PF402 less than that is Available · 42501 the caller may not spend the
team''s money. Internal to marketplace.promote_listing, which has checked who manages the listing.';
-- #endregion

-- #region The daily settlement
-- Charge the clicks past their hold, then close every flight that is over with nothing left to decide.
-- One flight that fails is logged and left for tomorrow, so it never stops the rest. Wallet, pot, flight
-- is the lock order. Returns `{charged, amount_minor, closed, failed}`.
CREATE OR REPLACE FUNCTION finance.fn_settle_promotions(p_limit integer DEFAULT 500)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_due timestamp with time zone := pg_catalog.now()
        - pg_catalog.make_interval(hours => marketplace.fn_promotion_dial('promo_fraud_hold_hours', 48)::integer);
    f record;
    v_wallet finance.wallets;
    v_pot finance.wallet_pots;
    v_flight marketplace.promoted_placements;
    v_ids uuid[];
    v_sum bigint;
    v_take bigint;
    v_charge uuid;
    v_charged integer := 0;
    v_amount bigint := 0;
    v_closed integer := 0;
    v_failed integer := 0;
BEGIN
    FOR f IN
        SELECT pp.id, pp.pot_id, pot.wallet_id
          FROM marketplace.promoted_placements pp
          JOIN finance.wallet_pots pot ON pot.id = pp.pot_id
         WHERE pp.settled_at IS NULL
           AND (marketplace.fn_promotion_state(pp) IN ('stopped', 'delivered', 'ended')
                OR EXISTS (SELECT 1 FROM marketplace.promotion_events e
                            WHERE e.placement_id = pp.id AND e.charge_cents > 0 AND e.charge_id IS NULL
                              AND e.reversed_at IS NULL AND e.occurred_at <= v_due))
         ORDER BY pot.wallet_id, pp.id
         LIMIT GREATEST(COALESCE(p_limit, 500), 1)
    LOOP
        BEGIN
            SELECT * INTO v_wallet FROM finance.wallets WHERE id = f.wallet_id FOR UPDATE;
            SELECT * INTO v_pot FROM finance.wallet_pots WHERE id = f.pot_id FOR UPDATE;
            SELECT * INTO v_flight FROM marketplace.promoted_placements WHERE id = f.id FOR UPDATE;

            SELECT pg_catalog.array_agg(e.id), COALESCE(pg_catalog.sum(e.charge_cents), 0) INTO v_ids, v_sum
              FROM marketplace.promotion_events e
             WHERE e.placement_id = f.id AND e.charge_cents > 0 AND e.charge_id IS NULL
               AND e.reversed_at IS NULL AND e.occurred_at <= v_due;
            IF v_sum > 0 THEN
                v_take := LEAST(v_sum, v_pot.balance_cents);
                INSERT INTO finance.promotion_charges (placement_id, wallet_id, clicks, amount_cents, shortfall_cents, currency)
                VALUES (f.id, v_wallet.id, pg_catalog.cardinality(v_ids), v_take, v_sum - v_take, v_wallet.currency)
                RETURNING id INTO v_charge;
                UPDATE marketplace.promotion_events SET charge_id = v_charge WHERE id = ANY (v_ids);
                IF v_take > 0 THEN
                    UPDATE finance.wallet_pots SET balance_cents = balance_cents - v_take
                     WHERE id = v_pot.id RETURNING * INTO v_pot;
                    INSERT INTO finance.pot_movements (pot_id, wallet_id, direction, amount_cents, currency, reason,
                                                       ref_table, ref_id, balance_after_cents)
                    VALUES (v_pot.id, v_wallet.id, 'out', v_take, v_pot.currency, 'move_out',
                            'promotion_charges', v_charge, v_pot.balance_cents);
                    PERFORM finance.fn_wallet_debit(v_wallet.owner_id, v_wallet.owner_type, v_wallet.currency, v_take,
                        'promotion_spend', 'promotion_charges', v_charge);
                    -- Advertising is a supply the platform makes to the seller, with its own tax base.
                    PERFORM finance.fn_request_fee_tax('promotion', v_charge, v_take, v_wallet.currency,
                        CASE WHEN v_wallet.owner_type = 'team' THEN 'team' ELSE 'person' END, v_wallet.owner_id);
                    UPDATE marketplace.promoted_placements
                       SET spend_cents = spend_cents + v_take, updated_at = pg_catalog.now()
                     WHERE id = f.id;
                END IF;
                v_charged := v_charged + 1;
                v_amount := v_amount + v_take;
            END IF;

            IF marketplace.fn_promotion_state(v_flight) IN ('stopped', 'delivered', 'ended')
               AND NOT EXISTS (SELECT 1 FROM marketplace.promotion_events e
                                WHERE e.placement_id = f.id AND e.counted > 0 AND e.charge_id IS NULL
                                  AND e.reversed_at IS NULL AND e.occurred_at > v_due) THEN
                IF v_pot.balance_cents > 0 THEN
                    INSERT INTO finance.pot_movements (pot_id, wallet_id, direction, amount_cents, currency, reason,
                                                       balance_after_cents)
                    VALUES (v_pot.id, v_wallet.id, 'out', v_pot.balance_cents, v_pot.currency, 'move_out', 0);
                END IF;
                UPDATE finance.wallet_pots SET balance_cents = 0, active = false, archived_at = pg_catalog.now()
                 WHERE id = v_pot.id;
                UPDATE marketplace.promoted_placements
                   SET settled_at = pg_catalog.now(), updated_at = pg_catalog.now()
                 WHERE id = f.id;
                v_closed := v_closed + 1;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            v_failed := v_failed + 1;
            RAISE WARNING 'finance.fn_settle_promotions: flight % was not settled: % (%)', f.id, SQLERRM, SQLSTATE;
        END;
    END LOOP;
    RETURN pg_catalog.jsonb_build_object('charged', v_charged, 'amount_minor', v_amount,
        'closed', v_closed, 'failed', v_failed);
END;
$$;

COMMENT ON FUNCTION finance.fn_settle_promotions(integer) IS
'Daily (finance-promotion-settle): charge each paid promotion''s clicks past promo_fraud_hold_hours from its
pot, and give back what a finished one did not spend (Decision #770). Returns
`{charged, amount_minor, closed, failed}`.';
-- #endregion
