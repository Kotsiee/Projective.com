-- =============================================================================================
-- supabase/releases/2026-12-15-4d125390.sql
--
-- Model 1B-A pricing (Decision #764), for a database that already exists: it takes the schema of
-- commit 4d125390, which staging runs, to this release's. A database built from supabase/migrations
-- already has all of it and never runs this file (Decision #512 (c), DEPLOYMENT_RUNBOOK.md §4 step 4).
--
--   deno task release:guard supabase/releases/2026-12-15-4d125390.sql
--   psql "$CRON_VAULT_DB_URL" --single-transaction -v ON_ERROR_STOP=1 -f <this file>
--
-- WHAT THE GUARD SAYS. It refuses this file until the product owner has read it, because it alters
-- finance.escrows (six columns and five checks ADDED, nothing dropped or renamed) and swaps four CHECK
-- constraints for wider ones on finance.transactions, finance.invoice_line_items and
-- finance.order_lines. To approve it, add a line of its own naming who approved it and when, in the
-- form `release:guard --help` prints, for Decision 764.
--
-- WHEN. Straight before the new image: until the image is live, the old one calls functions this file
-- drops (a team's payout preview) and quotes 5%.
--
-- WHAT IT DOES TO MONEY ALREADY THERE. A released escrow keeps the fee it was charged. What each client
-- has released so far counts towards that seller's brackets (section 2). Money still HELD was funded
-- when the fee was 5%, and its release would be charged the new brackets, so the file stops if any is
-- held: let those stages finish or cancel them first, or have the owner rule on them.
--
-- Apart from this header and section 2, the text is taken from a build of the release's migrations.
-- =============================================================================================

SET LOCAL lock_timeout = '10s';
SET LOCAL check_function_bodies = off;

DO $$
DECLARE
    v_open bigint;
BEGIN
    IF to_regclass('finance.client_seller_totals') IS NOT NULL THEN
        RAISE EXCEPTION 'This database already has Model 1B-A pricing (Decision #764); nothing was changed';
    END IF;
    SELECT count(*) INTO v_open FROM finance.escrows WHERE status IN ('held', 'reserved', 'disputed');
    IF v_open > 0 THEN
        RAISE EXCEPTION '% escrow(s) are still held at the old 5%% fee', v_open
            USING HINT = 'Let them finish or cancel them, or have the owner rule on their fee, then run this again.';
    END IF;
END;
$$;

-- #region 1. Functions whose signature changed
-- Dropped first: an overload left behind would still be callable, at the old fee.
DROP FUNCTION finance.fn_escrow_bonus_returned(uuid);
DROP FUNCTION finance.fn_escrow_fee_bp(uuid,uuid);
DROP FUNCTION finance.fn_fair_exit_split(bigint,integer,integer);
DROP FUNCTION finance.fn_split_team_payout(uuid,uuid,bigint,text,text);
DROP FUNCTION finance.fn_wallet_credit_pending(uuid,text,text,bigint,text,text,uuid);
DROP FUNCTION finance.preview_team_split(uuid,bigint);
DROP FUNCTION marketplace.fn_live_listing_promotions(uuid,uuid);
DROP FUNCTION org.fn_account_blockers(uuid,text);
-- #endregion

-- #region 2. Tables
-- The client's service fee, and what a release charged and counted (finance-model.md §1.1). Added only.
ALTER TABLE finance.escrows
    ADD COLUMN client_fee_cents bigint NOT NULL DEFAULT 0
        CONSTRAINT ck_escrows_client_fee_nonneg CHECK (client_fee_cents >= 0),
    ADD COLUMN client_fee_earned_cents bigint,
    ADD COLUMN released_cents bigint,
    ADD COLUMN fee_position_minor bigint CHECK (fee_position_minor IS NULL OR fee_position_minor >= 0),
    ADD COLUMN commission_returned_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE finance.escrows
    ADD COLUMN hold_total_cents bigint GENERATED ALWAYS AS (amount_cents + deadline_bonus_cents + client_fee_cents) STORED,
    ADD CONSTRAINT ck_escrows_client_fee_earned CHECK (
        client_fee_earned_cents IS NULL
        OR (client_fee_earned_cents BETWEEN 0 AND client_fee_cents AND status IN ('released', 'refunded'))
    ),
    ADD CONSTRAINT ck_escrows_commission_returned CHECK (commission_returned_cents BETWEEN 0 AND platform_fee_cents),
    ADD CONSTRAINT ck_escrows_released_share CHECK (
        released_cents IS NULL OR released_cents BETWEEN 0 AND amount_cents
    );

CREATE TABLE finance.client_seller_totals (
    client_id uuid NOT NULL,
    seller_id uuid NOT NULL,
    currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    released_total_minor bigint NOT NULL DEFAULT 0 CHECK (released_total_minor >= 0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (client_id, seller_id, currency)
);
CREATE INDEX idx_client_seller_totals_seller ON finance.client_seller_totals (seller_id, currency);
ALTER TABLE finance.client_seller_totals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Sellers view their own client totals" ON finance.client_seller_totals FOR
SELECT TO authenticated USING (
        seller_id = (SELECT auth.uid ())
        OR org.is_active_team_member (seller_id)
        OR security.is_admin ()
    );
REVOKE ALL ON TABLE finance.client_seller_totals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE finance.client_seller_totals TO authenticated;
GRANT ALL ON TABLE finance.client_seller_totals TO service_role;

-- What each client has released to each seller so far: every released price, less what went back to the
-- payer from it. A refund paid out in another currency is left in the total, in the seller's favour.
INSERT INTO finance.client_seller_totals (client_id, seller_id, currency, released_total_minor)
SELECT COALESCE(e.payer_business_id, e.payer_user_id), e.payee_id, upper(e.currency),
       SUM(GREATEST(e.amount_cents - COALESCE((
           SELECT SUM(t.amount_cents) FROM finance.transactions t
            WHERE t.ref_table = 'escrows' AND t.ref_id = e.id AND t.direction = 'credit'
              AND t.reason IN ('escrow_refund', 'fair_exit_refund') AND t.currency = e.currency), 0), 0))
  FROM finance.escrows e
 WHERE e.status = 'released' AND e.payee_id IS NOT NULL
 GROUP BY 1, 2, 3;

ALTER TABLE finance.orders
    ADD COLUMN client_fee_minor bigint NOT NULL DEFAULT 0 CHECK (client_fee_minor >= 0);
ALTER TABLE finance.order_lines
    ADD COLUMN client_fee_minor bigint NOT NULL DEFAULT 0 CHECK (client_fee_minor >= 0),
    DROP CONSTRAINT ck_order_lines_refund_within_charge,
    DROP CONSTRAINT ck_order_lines_refund_state;
ALTER TABLE finance.order_lines
    ADD CONSTRAINT ck_order_lines_refund_within_charge
        CHECK (refunded_minor <= GREATEST(line_total_minor - promo_discount_minor, 0) + client_fee_minor),
    ADD CONSTRAINT ck_order_lines_refund_state CHECK (
        status = 'confirmed' OR refunded_minor = GREATEST(line_total_minor - promo_discount_minor, 0) + client_fee_minor
    );
ALTER TABLE finance.inbound_payments
    ADD COLUMN topup_remainder_cents bigint NOT NULL DEFAULT 0
        CONSTRAINT ck_inbound_payments_remainder CHECK (topup_remainder_cents >= 0 AND topup_remainder_cents < amount_cents);
ALTER TABLE finance.invoice_line_items DROP CONSTRAINT invoice_line_items_ref_type_check;
ALTER TABLE finance.invoice_line_items ADD CONSTRAINT invoice_line_items_ref_type_check
    CHECK (ref_type IN ('escrow', 'bonus', 'service_fee', 'platform_fee', 'refund', 'tax', 'on_account'));
ALTER TABLE finance.transactions DROP CONSTRAINT transactions_reason_check;
ALTER TABLE finance.transactions ADD CONSTRAINT transactions_reason_check CHECK (reason IN (
    -- debits: the voluntary spends, then the involuntary recoveries (team_distribution and
    -- fx_conversion also credit the other side)
    'escrow_hold', 'order_payment', 'invoice_payment', 'transfer_out', 'team_distribution', 'payout',
    'fx_conversion', 'fx_spread', 'chargeback', 'refund', 'forfeit_refund',
    -- earned credits, through the pending window
    'escrow_release', 'escrow_release_vault_retention', 'fair_exit_release',
    'fair_exit_release_vault_retention', 'team_split', 'team_finder_fee', 'product_sale', 'product_royalty',
    -- money in, and the payer's own money back
    'topup', 'transfer_in', 'escrow_refund', 'fair_exit_refund', 'order_refund', 'payout_reversal',
    'on_account_credit', 'deadline_bonus_refund', 'service_fee_refund', 'card_refund_reversal',
    -- the developer simulator (finance.simulate_wallet_transaction), never a real movement
    'simulated_escrow_lock', 'simulated_escrow_release', 'simulated_platform_fee',
    'simulated_split_payout', 'simulated_top_up', 'simulated_refund'
));

ALTER TABLE org.standing_levels
    ADD COLUMN clearing_days smallint NOT NULL DEFAULT 7 CHECK (clearing_days BETWEEN 0 AND 60),
    ADD COLUMN earned_placements smallint NOT NULL DEFAULT 0 CHECK (earned_placements BETWEEN 0 AND 50);
ALTER TABLE marketplace.promoted_placements
    ADD COLUMN allocation text NOT NULL DEFAULT 'plan'::text CONSTRAINT promoted_placements_allocation_check
        CHECK (allocation IN ('plan', 'earned'));
-- #endregion

-- #region 3. Functions
-- Every function this release adds or changes, as a build of the release's migrations defines it.

CREATE OR REPLACE FUNCTION finance.fn_client_fee_earned(p_client_fee bigint, p_share bigint, p_amount bigint)
 RETURNS bigint
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
    SELECT CASE WHEN COALESCE(p_amount, 0) <= 0 OR COALESCE(p_client_fee, 0) <= 0 THEN 0
                ELSE pg_catalog.div(p_client_fee::numeric * LEAST(GREATEST(COALESCE(p_share, 0), 0), p_amount), p_amount)::bigint
           END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_escrow_returned(p_escrow_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT COALESCE(pg_catalog.sum(t.amount_cents), 0)::bigint
      FROM finance.transactions t
     WHERE t.ref_table = 'escrows' AND t.ref_id = p_escrow_id AND t.direction = 'credit'
       AND t.reason IN ('escrow_refund', 'fair_exit_refund', 'deadline_bonus_refund', 'service_fee_refund');
$function$;

CREATE OR REPLACE FUNCTION finance.fn_fair_exit_split(p_amount_cents bigint, p_bp integer, p_client_fee_cents bigint, p_position bigint, p_terms jsonb, OUT share_cents bigint, OUT fee_cents bigint, OUT payout_cents bigint, OUT refund_cents bigint, OUT client_fee_earned_cents bigint)
 RETURNS record
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
    SELECT f.share, f.fee, GREATEST(f.share - f.fee, 0),
           GREATEST(p_amount_cents - f.share, 0) + COALESCE(p_client_fee_cents, 0) - f.earned, f.earned
      FROM (SELECT s.share, finance.fn_stage_fee_minor(s.share, p_position, p_terms) AS fee,
                   finance.fn_client_fee_earned(p_client_fee_cents, s.share, p_amount_cents) AS earned
              FROM (SELECT (p_amount_cents * p_bp) / 10000 AS share) s) f
$function$;

CREATE OR REPLACE FUNCTION finance.fn_fee_position(p_client_id uuid, p_seller_id uuid, p_currency text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT COALESCE((
        SELECT x.released_total_minor FROM finance.client_seller_totals x
         WHERE x.client_id = p_client_id AND x.seller_id = p_seller_id
           AND x.currency = pg_catalog.upper(p_currency)), 0);
$function$;

CREATE OR REPLACE FUNCTION finance.fn_min_card_payment_minor(p_currency text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT GREATEST(COALESCE(finance.fn_param_minor('min_card_payment_minor', p_currency), 0), 0);
$function$;

CREATE OR REPLACE FUNCTION finance.fn_min_stage_price_minor(p_currency text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT GREATEST(COALESCE(finance.fn_param_minor('min_stage_price_minor', p_currency), 0), 0);
$function$;

CREATE OR REPLACE FUNCTION finance.fn_negotiated_platform_fee_bp(p_subject_type text, p_subject_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT n.platform_fee_bp FROM finance.negotiated_rates n
     WHERE n.subject_type = p_subject_type AND n.subject_id = p_subject_id
       AND n.status = 'active' AND n.starts_at <= pg_catalog.now()
       AND (n.ends_at IS NULL OR n.ends_at > pg_catalog.now())
     ORDER BY n.starts_at DESC LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_sale_commission_minor(p_subject_type text, p_subject_id uuid, p_paid bigint, p_currency text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT CASE WHEN COALESCE(p_paid, 0) <= 0 THEN 0
                ELSE LEAST(p_paid, GREATEST(
                    pg_catalog.div(p_paid::numeric * finance.fn_effective_commission_bp(p_subject_type, p_subject_id), 10000)::bigint,
                    CASE WHEN EXISTS (
                             SELECT 1 FROM finance.negotiated_rates n
                              WHERE n.subject_type = p_subject_type AND n.subject_id = p_subject_id
                                AND n.status = 'active' AND n.starts_at <= pg_catalog.now()
                                AND (n.ends_at IS NULL OR n.ends_at > pg_catalog.now())
                                AND n.marketplace_commission_bp IS NOT NULL)
                         THEN 0
                         ELSE COALESCE(finance.fn_param_minor('min_platform_fee_minor', p_currency), 0) END))
           END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_stage_fee_bp(p_amount bigint, p_position bigint, p_terms jsonb)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
    SELECT CASE WHEN pg_catalog.count(*) = 1
                     AND finance.fn_stage_fee_minor(p_amount, p_position, p_terms)
                         = pg_catalog.div(p_amount::numeric * pg_catalog.min(b.rate_bp), 10000)::bigint
                THEN pg_catalog.min(b.rate_bp) END
      FROM (
            SELECT (t.tier ->> 0)::bigint AS upper_minor,
                   (t.tier ->> 1)::integer AS rate_bp,
                   COALESCE(pg_catalog.lag((t.tier ->> 0)::bigint) OVER (ORDER BY t.place), 0) AS lower_minor
              FROM pg_catalog.jsonb_array_elements(p_terms -> 'tiers') WITH ORDINALITY AS t(tier, place)
       ) b
     WHERE COALESCE(p_amount, 0) > 0
       AND p_position + p_amount > b.lower_minor
       AND (b.upper_minor IS NULL OR p_position < b.upper_minor);
$function$;

CREATE OR REPLACE FUNCTION finance.fn_stage_fee_minor(p_amount bigint, p_position bigint, p_terms jsonb)
 RETURNS bigint
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
    SELECT CASE
        WHEN COALESCE(p_amount, 0) <= 0 THEN 0
        ELSE LEAST(p_amount, GREATEST(
            COALESCE((p_terms ->> 'min_minor')::bigint, 0),
            (SELECT pg_catalog.div(COALESCE(pg_catalog.sum(
                        GREATEST(LEAST(p_position + p_amount, COALESCE(b.upper_minor, p_position + p_amount))
                                 - GREATEST(p_position, b.lower_minor), 0)::numeric * b.rate_bp), 0), 10000)::bigint
               FROM (
                    SELECT (t.tier ->> 0)::bigint AS upper_minor,
                           (t.tier ->> 1)::integer AS rate_bp,
                           COALESCE(pg_catalog.lag((t.tier ->> 0)::bigint) OVER (ORDER BY t.place), 0) AS lower_minor
                      FROM pg_catalog.jsonb_array_elements(p_terms -> 'tiers') WITH ORDINALITY AS t(tier, place)
               ) b)))
    END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_wallet_closing(p_wallet finance.wallets)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT p_wallet.owner_type IN ('user', 'freelancer') AND EXISTS (
        SELECT 1 FROM org.deletion_requests d
         WHERE d.user_id = p_wallet.owner_id AND d.status = 'scheduled'
           AND (d.scope = 'account' OR p_wallet.owner_type = 'freelancer'));
$function$;

CREATE OR REPLACE FUNCTION marketplace.fn_live_listing_promotions(p_owner_team uuid, p_owner_user uuid)
 RETURNS TABLE(placement_id uuid, listing_id uuid, surface text, starts_at timestamp with time zone, ends_at timestamp with time zone, allocation text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT pp.id, l.id, pp.surface, pp.starts_at, pp.ends_at, pp.allocation
      FROM catalogue.listings l
      JOIN marketplace.promoted_placements pp
        ON pp.entity_type = l.kind::text
       AND pp.entity_id = COALESCE (l.service_blueprint_id, l.product_id)
     WHERE CASE
               WHEN p_owner_team IS NOT NULL THEN l.owner_team_id = p_owner_team
               ELSE l.owner_team_id IS NULL AND l.owner_user_id = p_owner_user
           END
       AND pp.cancelled_at IS NULL
       AND pp.starts_at <= pg_catalog.now ()
       AND pp.ends_at > pg_catalog.now ()
     ORDER BY pp.starts_at, pp.id;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_assert_min_card_payment(p_amount bigint, p_currency text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_min bigint := finance.fn_min_card_payment_minor(p_currency);
BEGIN
    IF p_amount < v_min THEN
        RAISE EXCEPTION 'amountMinor: the smallest card payment is % %',
            finance.fn_minor_units_text(v_min, p_currency), pg_catalog.upper(p_currency) USING ERRCODE = '22023';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_assert_min_stage_price(p_amount bigint, p_currency text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_min bigint := finance.fn_min_stage_price_minor(p_currency);
BEGIN
    IF p_amount > 0 AND p_amount < v_min THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PC409',
            MESSAGE = pg_catalog.format('below_minimum: the lowest price that can be paid for is %s %s',
                finance.fn_minor_units_text(v_min, p_currency), pg_catalog.upper(p_currency)),
            DETAIL = pg_catalog.jsonb_build_object('reason', 'below_minimum', 'minimum_minor', v_min,
                'amount_minor', p_amount, 'currency', pg_catalog.upper(p_currency))::text;
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_charge_escrow_fee(p_escrow_id uuid, p_share bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    e finance.escrows;
    v_client uuid;
    v_currency text;
    v_position bigint;
    v_fee bigint := 0;
BEGIN
    SELECT * INTO e FROM finance.escrows x WHERE x.id = p_escrow_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'escrow: % does not exist', p_escrow_id USING ERRCODE = 'P0002';
    END IF;
    IF e.released_cents IS NOT NULL THEN
        RETURN e.platform_fee_cents;
    END IF;
    IF e.payee_id IS NULL THEN
        RAISE EXCEPTION 'escrow: % has nobody to pay', p_escrow_id USING ERRCODE = 'check_violation';
    END IF;
    IF COALESCE(p_share, 0) > 0 THEN
        v_client := COALESCE(e.payer_business_id, e.payer_user_id);
        v_currency := pg_catalog.upper(e.currency);
        INSERT INTO finance.client_seller_totals (client_id, seller_id, currency)
        VALUES (v_client, e.payee_id, v_currency)
        ON CONFLICT (client_id, seller_id, currency) DO NOTHING;
        SELECT x.released_total_minor INTO v_position FROM finance.client_seller_totals x
         WHERE x.client_id = v_client AND x.seller_id = e.payee_id AND x.currency = v_currency
           FOR UPDATE;
        v_fee := finance.fn_stage_fee_minor(p_share, v_position, finance.fn_fee_terms(e.payer_business_id, e.payer_user_id, e.currency));
        UPDATE finance.client_seller_totals x
           SET released_total_minor = v_position + p_share, updated_at = pg_catalog.now()
         WHERE x.client_id = v_client AND x.seller_id = e.payee_id AND x.currency = v_currency;
    END IF;
    UPDATE finance.escrows
       SET released_cents = GREATEST(COALESCE(p_share, 0), 0), platform_fee_cents = v_fee, fee_position_minor = v_position
     WHERE id = e.id;
    RETURN v_fee;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_clearing_days(p_payee_type text, p_payee_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF COALESCE(pg_catalog.current_setting('finance.client_approval', true), '')
       <> pg_catalog.pg_current_xact_id()::text THEN
        RETURN NULL;
    END IF;
    RETURN (
        SELECT LEAST(l.clearing_days::bigint, COALESCE(finance.fn_param_minor('pending_release_days', NULL), 7))::integer
          FROM org.standing_levels l
         WHERE l.level = org.fn_standing_level(
             (CASE WHEN p_payee_type = 'team' THEN 'team' ELSE 'freelancer' END)::org.standing_subject, p_payee_id)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_client_fee_minor(p_amount bigint, p_currency text)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_bp bigint;
    v_cap bigint;
BEGIN
    IF COALESCE(p_amount, 0) <= 0 THEN
        RETURN 0;
    END IF;
    v_bp := finance.fn_param_minor('client_fee_bp', p_currency);
    IF v_bp IS NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PX500',
            MESSAGE = 'client_fee_not_configured: security.platform_params has no client_fee_bp, so nothing can be held',
            HINT = 'Seed client_fee_bp (00005001_seed_platform_params.sql) before any money moves.';
    END IF;
    v_cap := finance.fn_param_minor('client_fee_cap_minor', p_currency);
    RETURN LEAST(pg_catalog.div(p_amount::numeric * v_bp, 10000)::bigint, COALESCE(v_cap, 9223372036854775807));
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_close_client_approval()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    PERFORM pg_catalog.set_config('finance.client_approval', '', true);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_escrow_split_quote(p_escrow_ids uuid[], p_bps integer[])
 RETURNS TABLE(escrow_id uuid, share_cents bigint, fee_cents bigint, payout_cents bigint, refund_cents bigint, client_fee_earned_cents bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    e finance.escrows;
    s record;
    v_positions jsonb := '{}'::jsonb;
    v_key text;
    v_position bigint;
    v_bp integer;
BEGIN
    FOR e IN SELECT * FROM finance.escrows x WHERE x.id = ANY (p_escrow_ids) ORDER BY x.id LOOP
        v_bp := CASE WHEN pg_catalog.cardinality(p_bps) = 1 THEN p_bps[1]
                     ELSE p_bps[pg_catalog.array_position(p_escrow_ids, e.id)] END;
        IF e.status IN ('released', 'refunded') THEN
            escrow_id := e.id;
            share_cents := CASE WHEN e.status = 'refunded' THEN 0
                                ELSE COALESCE(e.released_cents, (e.amount_cents * v_bp) / 10000) END;
            fee_cents := CASE WHEN e.status = 'refunded' THEN 0
                              ELSE e.platform_fee_cents - e.commission_returned_cents END;
            payout_cents := GREATEST(share_cents - fee_cents, 0);
            client_fee_earned_cents := COALESCE(e.client_fee_earned_cents, 0);
            refund_cents := e.amount_cents - share_cents + e.client_fee_cents - client_fee_earned_cents;
            RETURN NEXT;
            CONTINUE;
        END IF;
        v_key := pg_catalog.concat_ws('|', COALESCE(e.payer_business_id, e.payer_user_id), e.payee_id,
                                      pg_catalog.upper(e.currency));
        v_position := COALESCE((v_positions ->> v_key)::bigint,
            finance.fn_fee_position(COALESCE(e.payer_business_id, e.payer_user_id), e.payee_id, e.currency));
        SELECT * INTO s FROM finance.fn_fair_exit_split(e.amount_cents, v_bp, e.client_fee_cents, v_position,
            finance.fn_fee_terms(e.payer_business_id, e.payer_user_id, e.currency));
        v_positions := v_positions || pg_catalog.jsonb_build_object(v_key, v_position + s.share_cents);
        escrow_id := e.id;
        share_cents := s.share_cents;
        fee_cents := s.fee_cents;
        payout_cents := s.payout_cents;
        refund_cents := s.refund_cents;
        client_fee_earned_cents := s.client_fee_earned_cents;
        RETURN NEXT;
    END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_fee_terms(p_payer_business_id uuid, p_payer_user_id uuid, p_currency text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_negotiated integer;
    v_tiers jsonb;
BEGIN
    v_negotiated := CASE WHEN p_payer_business_id IS NOT NULL
        THEN finance.fn_negotiated_platform_fee_bp('business', p_payer_business_id)
        ELSE finance.fn_negotiated_platform_fee_bp('user', p_payer_user_id) END;
    IF v_negotiated IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object('negotiated', true, 'min_minor', 0,
            'tiers', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(NULL, v_negotiated)));
    END IF;
    SELECT pp.value -> pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, ''))) INTO v_tiers
      FROM security.platform_params pp WHERE pp.key = 'platform_fee_tiers';
    RETURN pg_catalog.jsonb_build_object(
        'negotiated', false,
        'min_minor', COALESCE(finance.fn_param_minor('min_platform_fee_minor', p_currency), 0),
        'tiers', COALESCE(v_tiers, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(
            NULL, finance.fn_effective_platform_fee_bp('user', NULL))))
    );
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_lock_fee_positions(p_escrow_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    INSERT INTO finance.client_seller_totals (client_id, seller_id, currency)
    SELECT DISTINCT COALESCE(e.payer_business_id, e.payer_user_id), e.payee_id, pg_catalog.upper(e.currency)
      FROM finance.escrows e
     WHERE e.id = ANY (p_escrow_ids) AND e.payee_id IS NOT NULL
     ORDER BY 1, 2, 3
    ON CONFLICT (client_id, seller_id, currency) DO NOTHING;
    PERFORM 1 FROM finance.client_seller_totals x
      WHERE (x.client_id, x.seller_id, x.currency::text) IN (
          SELECT COALESCE(e.payer_business_id, e.payer_user_id), e.payee_id, pg_catalog.upper(e.currency)
            FROM finance.escrows e WHERE e.id = ANY (p_escrow_ids) AND e.payee_id IS NOT NULL)
      ORDER BY x.client_id, x.seller_id, x.currency
        FOR UPDATE;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_open_client_approval()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    PERFORM pg_catalog.set_config('finance.client_approval', pg_catalog.pg_current_xact_id()::text, true);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_return_released_share(p_escrow_id uuid, p_share bigint, OUT fee_back_cents bigint, OUT client_fee_back_cents bigint)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    e finance.escrows;
    v_terms jsonb;
    v_released bigint;
    v_left bigint;
    v_fee_now bigint;
    v_earned bigint;
BEGIN
    SELECT * INTO e FROM finance.escrows x WHERE x.id = p_escrow_id FOR UPDATE;
    v_released := COALESCE(e.released_cents, e.amount_cents);
    v_fee_now := e.platform_fee_cents - e.commission_returned_cents;
    v_left := LEAST(GREATEST(COALESCE(p_share, 0), 0), v_released);
    IF e.released_cents IS NULL OR e.fee_position_minor IS NULL THEN
        fee_back_cents := v_fee_now
            - CASE WHEN v_released > 0 THEN pg_catalog.div(v_fee_now::numeric * v_left, v_released)::bigint ELSE 0 END;
    ELSE
        v_terms := finance.fn_fee_terms(e.payer_business_id, e.payer_user_id, e.currency);
        fee_back_cents := v_fee_now
            - LEAST(v_fee_now, finance.fn_stage_fee_minor(v_left, e.fee_position_minor, v_terms));
        UPDATE finance.client_seller_totals x
           SET released_total_minor = GREATEST(x.released_total_minor - (v_released - v_left), 0),
               updated_at = pg_catalog.now()
         WHERE x.client_id = COALESCE(e.payer_business_id, e.payer_user_id) AND x.seller_id = e.payee_id
           AND x.currency = pg_catalog.upper(e.currency);
    END IF;
    v_earned := LEAST(COALESCE(e.client_fee_earned_cents, 0),
                      finance.fn_client_fee_earned(e.client_fee_cents, v_left, e.amount_cents));
    client_fee_back_cents := COALESCE(e.client_fee_earned_cents, 0) - v_earned;
    UPDATE finance.escrows
       SET released_cents = v_left,
           commission_returned_cents = commission_returned_cents + fee_back_cents,
           client_fee_earned_cents = CASE WHEN client_fee_earned_cents IS NULL THEN NULL ELSE v_earned END
     WHERE id = e.id;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_split_team_payout(p_escrow_id uuid, p_team_id uuid, p_payout bigint, p_currency text, p_reason text DEFAULT 'escrow_release'::text, p_days integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance'
AS $function$
DECLARE
    v_plan jsonb;
    m jsonb;
    v_user uuid;
    v_amount bigint;
    v_type text;
    v_vault bigint;
BEGIN
    IF p_payout IS NULL OR p_payout <= 0 THEN
        RETURN;
    END IF;
    v_plan := finance.fn_team_split_plan(p_team_id, p_payout);

    FOR m IN SELECT * FROM jsonb_array_elements(v_plan->'members') LOOP
        v_user := (m->>'member_user_id')::uuid;
        v_amount := (m->>'amount_minor')::bigint;
        CONTINUE WHEN v_amount <= 0;
        v_type := finance.fn_person_wallet_type(v_user);
        PERFORM finance.fn_ensure_wallet(v_type, v_user, p_currency);
        INSERT INTO finance.payout_splits (escrow_id, member_user_id, amount_cents, currency)
        VALUES (p_escrow_id, v_user, v_amount, p_currency);
        PERFORM finance.fn_wallet_credit_pending(v_user, v_type, p_currency, v_amount, 'team_split', 'escrows', p_escrow_id, p_days);
    END LOOP;

    IF (v_plan->>'finder_minor')::bigint > 0 THEN
        v_user := (v_plan->>'finder_user_id')::uuid;
        v_type := finance.fn_person_wallet_type(v_user);
        PERFORM finance.fn_ensure_wallet(v_type, v_user, p_currency);
        INSERT INTO finance.payout_splits (escrow_id, member_user_id, amount_cents, currency)
        VALUES (p_escrow_id, v_user, (v_plan->>'finder_minor')::bigint, p_currency);
        PERFORM finance.fn_wallet_credit_pending(v_user, v_type, p_currency, (v_plan->>'finder_minor')::bigint, 'team_finder_fee', 'escrows', p_escrow_id, p_days);
    END IF;

    v_vault := (v_plan->>'vault_total_minor')::bigint;
    IF v_vault > 0 THEN
        PERFORM finance.fn_ensure_wallet('team', p_team_id, p_currency);
        PERFORM finance.fn_wallet_credit_pending(p_team_id, 'team', p_currency, v_vault, p_reason || '_vault_retention', 'escrows', p_escrow_id, p_days);
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_wallet_credit_pending(p_owner_id uuid, p_owner_type text, p_currency text, p_amount bigint, p_reason text, p_ref_table text, p_ref_id uuid, p_days integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_wallet finance.wallets;
    v_days integer;
    v_tx uuid;
    v_entry uuid;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RETURN;
    END IF;
    IF p_ref_table NOT IN ('escrows', 'orders') OR p_ref_id IS NULL THEN
        RAISE EXCEPTION 'pending: an earned credit is keyed to an escrow or an order, not %', COALESCE(p_ref_table, 'nothing')
            USING ERRCODE = '22023';
    END IF;
    IF NOT finance.fn_is_income_reason(p_reason) THEN
        RAISE EXCEPTION 'pending: % is not an earned-credit reason; add it to finance.fn_is_income_reason', COALESCE(p_reason, 'nothing')
            USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_wallet FROM finance.wallets
     WHERE owner_type = p_owner_type AND owner_id = p_owner_id AND currency = p_currency;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'wallet: % % holds no % wallet', p_owner_type, p_owner_id, p_currency USING ERRCODE = 'PW404';
    END IF;

    v_entry := finance.fn_journal_entry(p_ref_table, p_ref_id);
    PERFORM finance.fn_journal_post(v_entry, 'pending_liability', v_wallet.currency, v_wallet.id, 0, p_amount);
    IF p_ref_table = 'escrows' THEN
        PERFORM finance.fn_journal_post(v_entry, 'escrow_liability', v_wallet.currency, NULL, p_amount, 0);
    END IF;

    v_days := GREATEST(COALESCE((
        SELECT (pp.value #>> '{}')::integer FROM security.platform_params pp WHERE pp.key = 'pending_release_days'
    ), 7), 0);
    v_days := GREATEST(LEAST(COALESCE(p_days, v_days), v_days), 0);
    IF v_days = 0 THEN
        PERFORM finance.fn_wallet_credit(p_owner_id, p_owner_type, p_currency, p_amount, p_reason, p_ref_table, p_ref_id);
        SELECT t.id INTO v_tx FROM finance.transactions t
         WHERE t.wallet_id = v_wallet.id AND t.direction = 'credit' AND t.reason = p_reason
           AND t.ref_table = p_ref_table AND t.ref_id = p_ref_id
         ORDER BY t.created_at DESC, t.id DESC LIMIT 1;
        PERFORM finance.fn_apply_pot_allocations(v_wallet.id, p_amount, p_reason, 'transactions', v_tx);
        PERFORM projects.fn_record_ip_transfer_request(CASE WHEN p_ref_table = 'escrows' THEN p_ref_id END, p_reason);
        RETURN;
    END IF;

    INSERT INTO finance.pending_releases (escrow_id, order_id, wallet_id, reason, amount_cents, currency, available_at)
    VALUES (
        CASE WHEN p_ref_table = 'escrows' THEN p_ref_id END,
        CASE WHEN p_ref_table = 'orders' THEN p_ref_id END,
        v_wallet.id, p_reason, p_amount, v_wallet.currency,
        pg_catalog.now() + pg_catalog.make_interval(days => v_days)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION finance.preview_team_split(p_team_id uuid, p_gross_minor bigint DEFAULT NULL::bigint, p_currency text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_escrow record;
    v_terms jsonb;
    v_position bigint := 0;
    v_currency text;
    v_fee bigint;
    v_payout bigint;
    v_finder_bp integer;
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (
        SELECT 1 FROM org.fn_member_seat('team', p_team_id, auth.uid())
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workspace: you are not a member of this team';
    END IF;
    IF NOT org.fn_member_can('team', p_team_id, 'manage_finances') THEN
        RAISE EXCEPTION USING ERRCODE = '42501',
            MESSAGE = 'payout: only members who manage the team''s finances can preview its split';
    END IF;
    SELECT r.finder_bp INTO v_finder_bp
      FROM finance.split_rules r
     WHERE r.team_id = p_team_id AND r.active AND r.rule_type = 'finders_fee';
    IF p_gross_minor IS NOT NULL THEN
        IF p_gross_minor < 1 OR p_gross_minor > 1000000000000 THEN
            RAISE EXCEPTION USING ERRCODE = '22023',
                MESSAGE = 'gross_minor: preview an amount from 1 to 1000000000000 minor units';
        END IF;
        v_currency := pg_catalog.upper(COALESCE(NULLIF(pg_catalog.btrim(p_currency), ''),
            (SELECT w.currency FROM finance.wallets w
              WHERE w.owner_type = 'team' AND w.owner_id = p_team_id
              ORDER BY w.balance_cents DESC, w.created_at, w.id LIMIT 1), 'GBP'));
        IF v_currency !~ '^[A-Z]{3}$' THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'currency: a currency is three letters';
        END IF;
        v_terms := finance.fn_fee_terms(NULL, NULL, v_currency);
        v_fee := finance.fn_stage_fee_minor(p_gross_minor, 0, v_terms);
        v_payout := GREATEST(p_gross_minor - v_fee, 0);
        RETURN jsonb_build_object(
            'escrow_id', NULL,
            'gross_minor', p_gross_minor,
            'currency', v_currency,
            'fee_minor', v_fee,
            'fee_bp', finance.fn_stage_fee_bp(p_gross_minor, 0, v_terms),
            'finder_bp', v_finder_bp,
            'plan', finance.fn_team_split_plan(p_team_id, v_payout)
        );
    END IF;
    SELECT e.id, e.amount_cents, COALESCE(e.deadline_bonus_cents, 0) AS bonus, e.currency,
           e.payer_business_id, e.payer_user_id
      INTO v_escrow
      FROM finance.escrows e
     WHERE e.payee_type = 'team' AND e.payee_id = p_team_id AND e.status = 'held'
     ORDER BY e.created_at, e.id
     LIMIT 1;
    IF v_escrow.id IS NULL THEN
        RETURN jsonb_build_object('gross_minor', NULL, 'currency', NULL, 'fee_minor', NULL, 'fee_bp', NULL,
            'finder_bp', v_finder_bp, 'plan', finance.fn_team_split_plan(p_team_id, 0));
    END IF;
    v_terms := finance.fn_fee_terms(v_escrow.payer_business_id, v_escrow.payer_user_id, v_escrow.currency);
    v_position := finance.fn_fee_position(COALESCE(v_escrow.payer_business_id, v_escrow.payer_user_id),
        p_team_id, v_escrow.currency);
    v_fee := finance.fn_stage_fee_minor(v_escrow.amount_cents, v_position, v_terms);
    v_payout := GREATEST(v_escrow.amount_cents + v_escrow.bonus - v_fee, 0);
    RETURN jsonb_build_object(
        'escrow_id', v_escrow.id,
        'gross_minor', v_escrow.amount_cents + v_escrow.bonus,
        'currency', v_escrow.currency,
        'fee_minor', v_fee,
        'fee_bp', finance.fn_stage_fee_bp(v_escrow.amount_cents, v_position, v_terms),
        'finder_bp', v_finder_bp,
        'plan', finance.fn_team_split_plan(p_team_id, v_payout)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION finance.tg_escrow_client_fee_exit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_earned bigint;
BEGIN
    IF NEW.status NOT IN ('released', 'refunded') OR OLD.status IN ('released', 'refunded')
       OR NEW.client_fee_cents = 0 OR NEW.client_fee_earned_cents IS NOT NULL THEN
        RETURN NULL;
    END IF;
    v_earned := CASE WHEN NEW.status = 'released'
        THEN finance.fn_client_fee_earned(NEW.client_fee_cents, COALESCE(NEW.released_cents, NEW.amount_cents), NEW.amount_cents)
        ELSE 0 END;
    UPDATE finance.escrows SET client_fee_earned_cents = v_earned
     WHERE id = NEW.id AND client_fee_earned_cents IS NULL;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    IF v_earned > 0 THEN
        PERFORM finance.fn_journal_move('escrows', NEW.id, NEW.currency, 'escrow_liability', 'fee_revenue', v_earned);
    END IF;
    PERFORM finance.fn_refund_escrow_to_payer(NEW.id, NEW.client_fee_cents - v_earned, 'service_fee_refund');
    RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION marketplace.fn_earned_promotion_flight()
 RETURNS interval
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    RETURN COALESCE(
        pg_catalog.make_interval(days => NULLIF(GREATEST(finance.fn_param_minor('earned_placement_days', NULL), 0), 0)::integer),
        marketplace.fn_promotion_flight());
END;
$function$;

CREATE OR REPLACE FUNCTION marketplace.fn_earned_promotions(p_owner_team uuid, p_owner_user uuid, OUT per_quarter integer, OUT used integer, OUT renews_at timestamp with time zone)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_from timestamp with time zone := pg_catalog.date_trunc('quarter', pg_catalog.now(), 'UTC');
BEGIN
    renews_at := pg_catalog.date_trunc('quarter', v_from + interval '100 days', 'UTC');
    SELECT COALESCE((
        SELECT l.earned_placements FROM org.standing_levels l
         WHERE l.level = finance.fn_subject_standing_level(
                   CASE WHEN p_owner_team IS NULL THEN 'user' ELSE 'team' END,
                   COALESCE(p_owner_team, p_owner_user))), 0)
      INTO per_quarter;
    SELECT pg_catalog.count(*) INTO used
      FROM catalogue.listings l
      JOIN marketplace.promoted_placements pp
        ON pp.entity_type = l.kind::text
       AND pp.entity_id = COALESCE(l.service_blueprint_id, l.product_id)
     WHERE CASE WHEN p_owner_team IS NOT NULL THEN l.owner_team_id = p_owner_team
                ELSE l.owner_team_id IS NULL AND l.owner_user_id = p_owner_user END
       AND pp.allocation = 'earned' AND pp.starts_at >= v_from;
END;
$function$;

CREATE OR REPLACE FUNCTION marketplace.fn_promotion_allocation(p_owner_team uuid, p_owner_user uuid, OUT allocation text, OUT refusal text, OUT live_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_entitled boolean := finance.fn_has_entitlement(
        CASE WHEN p_owner_team IS NULL THEN 'user' ELSE 'team' END,
        COALESCE(p_owner_team, p_owner_user), 'promoted_placement'::finance.entitlement_key);
    v_plan_live uuid;
    v_earned_live uuid;
    v_earned record;
BEGIN
    SELECT f.placement_id INTO v_plan_live
      FROM marketplace.fn_live_listing_promotions(p_owner_team, p_owner_user) f
     WHERE f.allocation = 'plan' LIMIT 1;
    SELECT f.placement_id INTO v_earned_live
      FROM marketplace.fn_live_listing_promotions(p_owner_team, p_owner_user) f
     WHERE f.allocation = 'earned' LIMIT 1;
    SELECT * INTO v_earned FROM marketplace.fn_earned_promotions(p_owner_team, p_owner_user);

    IF v_entitled AND v_plan_live IS NULL THEN
        allocation := 'plan';
    ELSIF v_earned.used < v_earned.per_quarter AND v_earned_live IS NULL THEN
        allocation := 'earned';
    ELSIF v_plan_live IS NOT NULL OR v_earned_live IS NOT NULL THEN
        refusal := 'promotion_live';
        live_id := COALESCE(v_plan_live, v_earned_live);
    ELSIF v_earned.per_quarter > 0 THEN
        refusal := 'earned_used';
    ELSE
        refusal := 'not_entitled';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION marketplace.fn_scoped_service_client_fee(p_blueprint_id uuid, p_whole boolean)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
BEGIN
    RETURN (
        SELECT CASE WHEN pg_catalog.count(*) = 0 OR pg_catalog.bool_or(t.price IS NULL OR t.price <= 0) THEN NULL
                    ELSE pg_catalog.sum(finance.fn_client_fee_minor(t.price::bigint, sb.currency))::bigint END
          FROM marketplace.service_blueprints sb
         CROSS JOIN LATERAL marketplace.fn_blueprint_stage_terms(sb) t
         WHERE sb.id = p_blueprint_id
           AND sb.delivery_model IN ('one_off', 'direct_deliverable')
           AND (t.ord = 1 OR COALESCE(p_whole, false))
    );
END;
$function$;

CREATE OR REPLACE FUNCTION org.fn_account_blockers(p_user uuid, p_scope text, p_final boolean DEFAULT false)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_out text[] := '{}'::text[];
BEGIN
    IF EXISTS (
        SELECT 1 FROM finance.escrows e
         WHERE e.status IN ('held', 'reserved')
           AND ((e.payee_type = 'freelancer' AND e.payee_id = p_user)
             OR (p_scope = 'account' AND e.payer_user_id = p_user))
    ) THEN
        v_out := array_append(v_out, 'escrow_held');
    END IF;

    IF EXISTS (
        SELECT 1 FROM projects.stage_assignments sa
          JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
          JOIN projects.projects pr ON pr.id = ps.project_id
         WHERE sa.freelancer_profile_id = p_user
           AND sa.status NOT IN ('declined', 'cancelled', 'released', 'completed')
           AND pr.status IN ('active', 'on_hold')
    ) THEN
        v_out := array_append(v_out, 'live_work');
    END IF;

    IF EXISTS (
        SELECT 1 FROM finance.wallets w
         WHERE w.owner_id = p_user AND w.balance_cents > 0
           AND (p_final OR w.balance_cents >= finance.fn_min_withdrawal_minor(w.currency))
           AND (w.owner_type = 'freelancer' OR (p_scope = 'account' AND w.owner_type = 'user'))
    ) THEN
        v_out := array_append(v_out, 'wallet_balance');
    END IF;

    -- A team needs the freelancer persona (Decision #228 (A)) and switching to client drops it at once,
    -- so a team owner hands the team over or archives it first (Decision #610 (A), ERA3). Owning a
    -- business does not block it: a business is the client side.
    IF p_scope = 'freelancer_profile' AND EXISTS (
        SELECT 1 FROM org.team_members tm JOIN org.teams t ON t.id = tm.team_id
         WHERE tm.user_id = p_user AND tm.role = 'owner' AND tm.status = 'active'
           AND t.status <> 'archived'
    ) THEN
        v_out := array_append(v_out, 'owns_teams');
    END IF;

    IF p_scope = 'account' THEN
        IF EXISTS (
            SELECT 1 FROM projects.projects pr
             WHERE (pr.owner_user_id = p_user OR pr.client_user_id = p_user) AND pr.status IN ('active', 'on_hold')
        ) THEN
            v_out := array_append(v_out, 'active_projects');
        END IF;
        IF EXISTS (
            SELECT 1 FROM org.team_members tm JOIN org.teams t ON t.id = tm.team_id
             WHERE tm.user_id = p_user AND tm.role = 'owner' AND tm.status = 'active'
               AND t.status <> 'archived'
        ) OR EXISTS (
            SELECT 1 FROM org.business_members bm JOIN org.business_profiles b ON b.id = bm.business_id
             WHERE bm.user_id = p_user AND bm.role = 'owner' AND bm.status = 'active'
               AND b.status <> 'archived'
        ) OR EXISTS (
            SELECT 1 FROM org.enterprise_members om
             WHERE om.user_id = p_user AND om.role = 'owner' AND om.status = 'active'
        ) THEN
            v_out := array_append(v_out, 'owns_workspaces');
        END IF;
    END IF;

    RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_sittings_client_fee(p_rate bigint, p_unit text, p_minutes integer, p_plan jsonb, p_count integer, p_currency text)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    RETURN (SELECT COALESCE(pg_catalog.sum(finance.fn_client_fee_minor(projects.fn_sitting_price(p_rate, p_unit,
                       projects.fn_sitting_minutes(p_plan, k, p_minutes)), p_currency)), 0)::bigint
              FROM pg_catalog.generate_series(0, p_count - 1) AS k);
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_ticket_stage_client_fee(p_ticket_id uuid, p_amount bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF COALESCE(p_amount, 0) <= 0 THEN
        RETURN 0;
    END IF;
    RETURN finance.fn_client_fee_minor(p_amount, (
        SELECT pg_catalog.upper(COALESCE(p.currency, 'USD'))
          FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
         WHERE t.id = p_ticket_id));
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_ticket_stage_hold(p_ticket_id uuid, p_stage_id uuid, p_amount bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    RETURN p_amount + projects.fn_ticket_stage_bonus(p_ticket_id, p_stage_id, p_amount)
                    + projects.fn_ticket_stage_client_fee(p_ticket_id, p_amount);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.attach_checkout_order(p_payment_id uuid, p_checkout jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_payment finance.inbound_payments;
    v_basket finance.baskets;
    v_checkout jsonb;
    v_key text := p_checkout ->> 'order_key';
    v_other finance.inbound_payments;
    v_quote finance.fx_quotes;
    v_quote_id uuid;
    v_remainder bigint := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to pay' USING ERRCODE = '42501';
    END IF;
    IF p_checkout IS NULL OR pg_catalog.jsonb_typeof(p_checkout) <> 'object'
       OR NOT (p_checkout ?& ARRAY['basket_id', 'item_ids', 'currency', 'units', 'order_key'])
       OR pg_catalog.jsonb_typeof(p_checkout -> 'item_ids') <> 'array'
       OR pg_catalog.jsonb_array_length(p_checkout -> 'item_ids') = 0
       OR pg_catalog.jsonb_typeof(p_checkout -> 'units') <> 'object' THEN
        RAISE EXCEPTION 'checkout: expected basket_id, item_ids, currency, units and order_key'
            USING ERRCODE = '22023';
    END IF;
    IF v_key IS NULL OR pg_catalog.length(v_key) < 8 OR pg_catalog.length(v_key) > 120 THEN
        RAISE EXCEPTION 'checkout: an order key needs between 8 and 120 characters' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_payment FROM finance.inbound_payments WHERE id = p_payment_id FOR UPDATE;
    -- Someone else's payment is answered exactly like a missing one.
    IF NOT FOUND OR v_payment.created_by <> v_uid THEN
        RAISE EXCEPTION 'payment: that payment does not exist' USING ERRCODE = 'P0002';
    END IF;
    IF v_payment.purpose <> 'wallet_topup' THEN
        RAISE EXCEPTION 'payment: only a top-up can pay for a checkout' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_typeof(p_checkout -> 'expected_minor') = 'number' THEN
        v_remainder := v_payment.amount_cents - (p_checkout ->> 'expected_minor')::bigint;
        IF v_remainder < 0 OR (v_remainder > 0
            AND v_payment.amount_cents <> finance.fn_min_card_payment_minor(v_payment.currency)) THEN
            RAISE EXCEPTION 'checkout: the payment does not match the order''s total' USING ERRCODE = '22023';
        END IF;
    END IF;
    IF p_checkout ? 'fx_quote_id' AND pg_catalog.jsonb_typeof(p_checkout -> 'fx_quote_id') <> 'null' THEN
        IF (p_checkout ->> 'fx_quote_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
            RAISE EXCEPTION 'checkout: fx_quote_id must be a quote id' USING ERRCODE = '22023';
        END IF;
        v_quote_id := (p_checkout ->> 'fx_quote_id')::uuid;
    ELSIF pg_catalog.upper(p_checkout ->> 'currency') <> v_payment.currency THEN
        RAISE EXCEPTION 'checkout: the order must be in the payment''s currency' USING ERRCODE = '22023';
    END IF;

    -- FOR UPDATE: two tabs naming the same basket at once are serialised for the check below.
    SELECT * INTO v_basket FROM finance.baskets WHERE id = (p_checkout ->> 'basket_id')::uuid FOR UPDATE;
    IF NOT FOUND OR NOT finance.fn_can_manage_basket(v_basket.owner_type, v_basket.owner_id) THEN
        RAISE EXCEPTION 'checkout: that basket is not one you can pay for' USING ERRCODE = '42501';
    END IF;

    -- A checkout paid in the payer's own currency (Decision #435) names the quote that prices it: for this
    -- basket and account, charging exactly this payment and delivering the order's currency.
    IF v_quote_id IS NOT NULL THEN
        SELECT * INTO v_quote FROM finance.fx_quotes q WHERE q.id = v_quote_id;
        IF NOT FOUND OR v_quote.purpose <> 'checkout' OR v_quote.ref_id IS DISTINCT FROM v_basket.id
           OR v_quote.owner_id IS DISTINCT FROM v_basket.owner_id OR v_quote.created_by IS DISTINCT FROM v_uid THEN
            RAISE EXCEPTION 'checkout: that exchange-rate quote is not for this basket' USING ERRCODE = '22023';
        END IF;
        IF v_quote.from_currency <> v_payment.currency OR v_quote.from_minor <> v_payment.amount_cents - v_remainder
           OR v_quote.to_currency <> pg_catalog.upper(p_checkout ->> 'currency') THEN
            RAISE EXCEPTION 'checkout: the payment does not match its exchange-rate quote' USING ERRCODE = '22023';
        END IF;
        IF v_payment.checkout IS NULL AND (v_quote.consumed_at IS NOT NULL OR v_quote.expires_at <= pg_catalog.now()) THEN
            RAISE EXCEPTION 'quote_expired: the exchange-rate quote expired — review the new total and try again'
                USING ERRCODE = 'PC409';
        END IF;
    END IF;

    v_checkout := pg_catalog.jsonb_build_object(
        'basket_id', v_basket.id,
        'item_ids', p_checkout -> 'item_ids',
        'currency', CASE WHEN v_quote_id IS NOT NULL THEN v_quote.to_currency::text ELSE v_payment.currency::text END,
        'units', p_checkout -> 'units',
        'promo_code', NULLIF(pg_catalog.btrim(COALESCE(p_checkout ->> 'promo_code', '')), ''),
        'order_key', v_key
    ) || CASE WHEN v_quote_id IS NOT NULL THEN pg_catalog.jsonb_build_object('fx_quote_id', v_quote_id)
              ELSE '{}'::jsonb END
      -- The checkout's recorded Stripe Tax calculation (Decision #490), which the order is placed on;
      -- place_wallet_order checks it, so here it is only shaped.
      || CASE WHEN COALESCE(p_checkout ->> 'tax_calculation_ref', '') ~ '^taxcalc_[A-Za-z0-9_]{1,250}$'
              THEN pg_catalog.jsonb_build_object('tax_calculation_ref', p_checkout ->> 'tax_calculation_ref')
              ELSE '{}'::jsonb END;
    IF v_payment.checkout IS NOT NULL THEN
        IF v_payment.checkout = v_checkout THEN
            RETURN pg_catalog.to_jsonb(v_payment);
        END IF;
        RAISE EXCEPTION 'payment: this payment already pays for a different checkout' USING ERRCODE = 'PX409';
    END IF;
    IF v_payment.status <> 'requires_payment' THEN
        RAISE EXCEPTION 'payment: this payment has already moved on' USING ERRCODE = 'PX409';
    END IF;
    -- A second tab paying for lines another live card payment already pays for is refused, naming that
    -- payment (DETAIL) so the caller resumes it instead of charging twice.
    SELECT * INTO v_other FROM finance.inbound_payments p
     WHERE p.id <> v_payment.id
       AND p.purpose = 'wallet_topup'
       AND p.status IN ('requires_payment', 'processing')
       AND p.checkout ->> 'basket_id' = v_basket.id::text
       AND (p.checkout -> 'item_ids') ?| ARRAY(SELECT pg_catalog.jsonb_array_elements_text(v_checkout -> 'item_ids'))
     ORDER BY p.created_at DESC
     LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'payment_in_progress: A payment for these items is already in progress — finish it or wait for it to end'
            USING ERRCODE = 'PC409',
                  DETAIL = pg_catalog.jsonb_build_object('payment_id', v_other.id)::text;
    END IF;

    UPDATE finance.inbound_payments
       SET checkout = v_checkout, fx_quote_id = v_quote_id, topup_remainder_cents = v_remainder,
           updated_at = pg_catalog.now()
     WHERE id = v_payment.id
    RETURNING * INTO v_payment;
    RETURN pg_catalog.to_jsonb(v_payment);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.begin_card_payment(p_purpose text, p_wallet_id uuid, p_project_id uuid, p_stage_id uuid, p_expected_amount bigint, p_currency text, p_idempotency_key text, p_ticket_id uuid DEFAULT NULL::uuid, p_revision_id uuid DEFAULT NULL::uuid, p_fx_quote_id uuid DEFAULT NULL::uuid, p_legal jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_quote finance.fx_quotes;
    v_order_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_order_expected bigint := p_expected_amount;
    v_charge bigint;
    v_purchase bigint;
    v_scope text;
    v_hash text;
    v_prior finance.idempotency_keys;
    v_existing finance.inbound_payments;
    v_wallet finance.wallets;
    v_wallet_id uuid;
    v_payer uuid;
    v_owner uuid;
    v_stage_status public.stage_status;
    v_project_currency text;
    v_amount bigint;
    v_ticket record;
    v_round record;
    v_payment finance.inbound_payments;
    v_need jsonb;
    v_unpriced int;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to pay' USING ERRCODE = '42501';
    END IF;
    PERFORM org.fn_assert_adult(v_uid);
    IF p_purpose IS NULL OR p_purpose NOT IN ('wallet_topup', 'escrow_lock') THEN
        RAISE EXCEPTION 'purpose: expected wallet_topup or escrow_lock' USING ERRCODE = '22023';
    END IF;
    IF p_idempotency_key IS NULL OR pg_catalog.length(p_idempotency_key) < 8
       OR pg_catalog.length(p_idempotency_key) > 120 THEN
        RAISE EXCEPTION 'idempotencyKey: a payment needs an attempt key between 8 and 120 characters'
            USING ERRCODE = '22023';
    END IF;
    IF v_currency !~ '^[A-Z]{3}$' THEN
        RAISE EXCEPTION 'currency: expected a three-letter currency code' USING ERRCODE = '22023';
    END IF;

    v_scope := 'card_payment:' || v_uid::text;
    -- concat_ws skips NULLs, so a stage or top-up attempt hashes exactly as it did before p_ticket_id
    -- and p_revision_id.
    v_hash := pg_catalog.md5(pg_catalog.concat_ws('|',
        p_purpose, p_wallet_id, p_project_id, p_stage_id, p_expected_amount, v_currency, p_ticket_id,
        p_revision_id, p_fx_quote_id));

    SELECT * INTO v_prior FROM finance.idempotency_keys WHERE key = p_idempotency_key;
    IF FOUND THEN
        IF v_prior.scope <> v_scope OR v_prior.request_hash <> v_hash THEN
            RAISE EXCEPTION 'idempotencyKey: that attempt key was used for a different request'
                USING ERRCODE = '22023';
        END IF;
        SELECT * INTO v_existing FROM finance.inbound_payments WHERE idempotency_key = p_idempotency_key;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'idempotencyKey: that attempt key is already in use' USING ERRCODE = 'PX409';
        END IF;
        -- A replay hands back an attempt a card can still pay (`requires_payment`, or `failed`, which a
        -- retry may still pay); into the wallet of a business archived since it began, it is refused
        -- as a new attempt is (Decision #248 (k)), so the replay charges nobody.
        IF v_existing.status IN ('requires_payment', 'failed') THEN
            SELECT * INTO v_wallet FROM finance.wallets WHERE id = v_existing.wallet_id;
            IF v_wallet.owner_type = 'business' THEN
                PERFORM org.fn_assert_business_not_archived(v_wallet.owner_id);
            ELSIF v_wallet.owner_type = 'team' THEN
                PERFORM org.fn_assert_team_not_archived(v_wallet.owner_id);
            END IF;
        END IF;
        RETURN pg_catalog.to_jsonb(v_existing) || pg_catalog.jsonb_build_object('replayed', true);
    END IF;

    IF p_purpose = 'wallet_topup' THEN
        IF p_wallet_id IS NULL THEN
            RAISE EXCEPTION 'walletId: choose the wallet to top up' USING ERRCODE = '22023';
        END IF;
        IF p_project_id IS NOT NULL OR p_stage_id IS NOT NULL OR p_ticket_id IS NOT NULL
           OR p_revision_id IS NOT NULL THEN
            RAISE EXCEPTION 'stageId: a top-up does not fund a stage' USING ERRCODE = '22023';
        END IF;
        IF p_fx_quote_id IS NOT NULL THEN
            RAISE EXCEPTION 'fxQuoteId: a top-up converts nothing; a checkout attaches its quote with its order'
                USING ERRCODE = '22023';
        END IF;
        IF p_expected_amount IS NULL OR p_expected_amount <= 0 THEN
            RAISE EXCEPTION 'amountMinor: enter an amount to add' USING ERRCODE = '22023';
        END IF;
        SELECT * INTO v_wallet FROM finance.wallets WHERE id = p_wallet_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'walletId: that wallet does not exist' USING ERRCODE = 'P0002';
        END IF;
        -- Nobody is charged for money an archived business or team could not take in (Decision #248
        -- (k), IW-M5); a draft is funded before it publishes (#236 (f)). Asked before `add_funds`, which
        -- an archive narrows to `view`, so the refusal says why. Settlement checks a business again.
        IF v_wallet.owner_type = 'business' THEN
            PERFORM org.fn_assert_business_not_archived(v_wallet.owner_id);
        ELSIF v_wallet.owner_type = 'team' THEN
            PERFORM org.fn_assert_team_not_archived(v_wallet.owner_id);
        END IF;
        -- Adding funds is its own capability, distinct from spending: a personal wallet is self-only,
        -- a shared vault needs `add_funds` on THIS wallet (finance-model.md §14).
        IF NOT (
            (v_wallet.owner_type IN ('user', 'freelancer') AND v_wallet.owner_id = v_uid)
            OR (
                v_wallet.owner_type IN ('team', 'business', 'enterprise')
                AND finance.fn_has_vault_capability(v_wallet.id, v_uid, 'add_funds'::finance.vault_capability)
            )
        ) THEN
            RAISE EXCEPTION 'auth: you can''t add funds to this wallet' USING ERRCODE = '42501';
        END IF;
        IF pg_catalog.upper(v_wallet.currency) <> v_currency THEN
            RAISE EXCEPTION 'currency: this wallet holds %', pg_catalog.upper(v_wallet.currency)
                USING ERRCODE = '22023';
        END IF;
        PERFORM finance.fn_assert_min_card_payment(p_expected_amount, v_currency);
        v_wallet_id := v_wallet.id;
        v_amount := p_expected_amount;
    ELSE
        IF p_project_id IS NULL OR p_stage_id IS NULL THEN
            RAISE EXCEPTION 'stageId: choose the stage to fund' USING ERRCODE = '22023';
        END IF;
        IF p_wallet_id IS NOT NULL THEN
            RAISE EXCEPTION 'walletId: an escrow lock is paid into the client''s wallet, not a chosen one'
                USING ERRCODE = '22023';
        END IF;
        -- A business client pays from its wallet; a project with no client business is paid for by its
        -- OWNER as an individual client (PRODUCT_SPEC §Escrow, Wallets & Finance #5 — "zero friction,
        -- no ID verification"), and only that owner may fund it. The funder predicate fund_stage,
        -- fund_ticket and fund_paid_revision ask too (BB2), so nobody is charged for a lock they refuse.
        IF NOT projects.fn_can_fund_project(p_project_id) THEN
            RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this stage'
                USING ERRCODE = 'PK403';
        END IF;
        SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id), p.currency INTO v_payer, v_owner, v_project_currency
          FROM projects.projects p WHERE p.id = p_project_id;
        -- Paying in the payer's own currency (Decision #435): the quote prices exactly what this lock will
        -- hold, in the project's currency, and the card is charged the quote's amount in its currency.
        IF p_fx_quote_id IS NOT NULL THEN
            SELECT * INTO v_quote FROM finance.fx_quotes q WHERE q.id = p_fx_quote_id;
            IF NOT FOUND OR v_quote.purpose <> 'escrow_lock' OR v_quote.created_by IS DISTINCT FROM v_uid
               OR v_quote.owner_id IS DISTINCT FROM COALESCE(v_payer, v_owner)
               OR v_quote.ref_table IS DISTINCT FROM (CASE WHEN p_revision_id IS NOT NULL THEN 'revisions'
                                                         WHEN p_ticket_id IS NOT NULL THEN 'tickets'
                                                         ELSE 'project_stages' END)
               OR v_quote.ref_id IS DISTINCT FROM COALESCE(p_revision_id, p_ticket_id, p_stage_id) THEN
                RAISE EXCEPTION 'fxQuoteId: that exchange-rate quote is not for this payment' USING ERRCODE = '22023';
            END IF;
            IF v_quote.consumed_at IS NOT NULL OR v_quote.expires_at <= pg_catalog.now() THEN
                RAISE EXCEPTION 'quote_expired: the exchange-rate quote expired — review the new total and try again'
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_quote.from_currency <> v_currency OR v_quote.from_minor IS DISTINCT FROM p_expected_amount THEN
                RAISE EXCEPTION 'expectedAmountMinor: the amount to charge is % minor units of %',
                    v_quote.from_minor, v_quote.from_currency USING ERRCODE = 'PC409';
            END IF;
            v_order_currency := v_quote.to_currency;
            v_order_expected := v_quote.to_minor;
        END IF;
        IF p_revision_id IS NOT NULL THEN
            -- ONE paid revision round (Decision #199): projects.fund_paid_revision's gates, evaluated now
            -- so nobody is charged for a round that could not open — and again at settlement.
            IF p_ticket_id IS NOT NULL THEN
                RAISE EXCEPTION 'ticketId: a revision is paid for on its own, not with a ticket'
                    USING ERRCODE = '22023';
            END IF;
            SELECT rv.status, rv.request_type, rv.price_cents, rv.ticket_id,
                   ps.extra_revision_price_cents AS stage_price, ss.status AS submission_status,
                   tk.current_assignee_id AS assignee,
                   EXISTS (
                       SELECT 1 FROM projects.stage_assignments sa
                        WHERE sa.project_stage_id = ps.id AND sa.assignee_type = 'team'
                          AND sa.status = 'accepted' AND sa.team_id IS NOT NULL
                   ) AS team_seated
              INTO v_round
              FROM projects.stage_revision_requests rv
              JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
              JOIN projects.tickets tk ON tk.id = rv.ticket_id
              LEFT JOIN projects.stage_submissions ss ON ss.id = rv.submission_id
             WHERE rv.id = p_revision_id AND ps.id = p_stage_id AND ps.project_id = p_project_id;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'revisionId: that revision is not in this stage' USING ERRCODE = 'P0002';
            END IF;
            IF v_round.status <> 'awaiting_payment' THEN
                RAISE EXCEPTION 'revisionId: this revision is already paid for or was withdrawn' USING ERRCODE = 'PC409';
            END IF;
            IF v_round.submission_status IS DISTINCT FROM 'pending_review' THEN
                RAISE EXCEPTION 'revisionId: the submission this revision was for has already been decided'
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_round.request_type <> 'paid_revision' OR v_round.price_cents IS DISTINCT FROM v_round.stage_price THEN
                RAISE EXCEPTION 'revisionId: this revision''s price no longer matches the stage''s terms — raise it again'
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_round.assignee IS NULL AND NOT v_round.team_seated THEN
                RAISE EXCEPTION 'revisionId: this ticket has nobody to pay for the revision' USING ERRCODE = 'PC409';
            END IF;
            v_amount := COALESCE(v_round.price_cents, 0);
            IF v_amount <= 0 THEN
                RAISE EXCEPTION 'revisionId: this revision isn''t priced' USING ERRCODE = 'PC409';
            END IF;
            PERFORM finance.fn_assert_min_stage_price(v_amount, COALESCE(v_project_currency, 'USD'));
            v_amount := v_amount + finance.fn_client_fee_minor(v_amount, COALESCE(v_project_currency, 'USD'));
            IF pg_catalog.upper(COALESCE(v_project_currency, 'USD')) <> v_order_currency THEN
                RAISE EXCEPTION 'currency: this project is priced in %', pg_catalog.upper(COALESCE(v_project_currency, 'USD'))
                    USING ERRCODE = '22023';
            END IF;
            IF v_order_expected IS DISTINCT FROM v_amount THEN
                RAISE EXCEPTION 'expectedAmountMinor: the amount to fund changed — it is now % minor units of %',
                    v_amount, v_order_currency USING ERRCODE = 'PC409';
            END IF;
        ELSIF p_ticket_id IS NOT NULL THEN
            -- ONE ticket (Decision #166): projects.fund_ticket's gates, evaluated now so nobody is charged
            -- for a hold that could not be made — and again at settlement. Its price in the stage, by the
            -- one rule the hold uses (projects.fn_ticket_stage_price, Decision #414).
            SELECT tk.text_description, tk.payment_status::text AS payment_status,
                   tk.current_assignee_id AS assignee, ps.status::text AS stage_status,
                   projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ps) AS price,
                   projects.fn_ticket_stage_hold(tk.id, ps.id,
                       projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ps)) AS amount
              INTO v_ticket
              FROM projects.tickets tk
              JOIN projects.project_stages ps ON ps.id = projects.fn_ticket_funding_stage(tk.id)
             WHERE tk.id = p_ticket_id AND tk.project_id = p_project_id AND ps.id = p_stage_id;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'ticketId: that ticket is not in this stage' USING ERRCODE = 'P0002';
            END IF;
            IF pg_catalog.btrim(v_ticket.text_description) = '' THEN
                RAISE EXCEPTION 'ticketId: add a description before this ticket can be bought' USING ERRCODE = 'PC409';
            END IF;
            IF v_ticket.payment_status NOT IN ('unpaid', 'needs_funding') OR EXISTS (
                SELECT 1 FROM finance.escrows e
                 WHERE e.ticket_id = p_ticket_id
                   AND (e.status = 'held' OR (e.status = 'reserved' AND e.project_stage_id = p_stage_id))
            ) THEN
                RAISE EXCEPTION 'ticketId: this ticket is already paid for' USING ERRCODE = 'PC409';
            END IF;
            IF v_ticket.stage_status IN ('approved', 'paid', 'cancelled') THEN
                RAISE EXCEPTION 'stageId: that stage has finished' USING ERRCODE = 'PC409';
            END IF;
            v_amount := COALESCE(v_ticket.amount, 0);
            IF v_amount <= 0 THEN
                RAISE EXCEPTION 'ticketId: this ticket has no price yet' USING ERRCODE = 'PC409';
            END IF;
            PERFORM finance.fn_assert_min_stage_price(v_ticket.price, COALESCE(v_project_currency, 'USD'));
            IF pg_catalog.upper(COALESCE(v_project_currency, 'USD')) <> v_order_currency THEN
                RAISE EXCEPTION 'currency: this project is priced in %', pg_catalog.upper(COALESCE(v_project_currency, 'USD'))
                    USING ERRCODE = '22023';
            END IF;
            IF v_order_expected IS DISTINCT FROM v_amount THEN
                RAISE EXCEPTION 'expectedAmountMinor: the amount to fund changed — it is now % minor units of %',
                    v_amount, v_order_currency USING ERRCODE = 'PC409';
            END IF;
        ELSE
        -- The whole stage, unchanged.
        SELECT ps.status INTO v_stage_status
          FROM projects.project_stages ps
         WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'stageId: stage not found for this project' USING ERRCODE = 'P0002';
        END IF;
        IF v_stage_status NOT IN ('open'::public.stage_status, 'assigned'::public.stage_status,
                                  'in_progress'::public.stage_status) THEN
            RAISE EXCEPTION 'stageId: only an open, assigned or in-progress stage can be funded (this one is %)',
                v_stage_status USING ERRCODE = 'PC409';
        END IF;
        IF pg_catalog.upper(COALESCE(v_project_currency, 'USD')) <> v_order_currency THEN
            RAISE EXCEPTION 'currency: this project is priced in %', pg_catalog.upper(COALESCE(v_project_currency, 'USD'))
                USING ERRCODE = '22023';
        END IF;
        -- Exactly what projects.fund_stage will hold — the one definition both read (Decision #197). A
        -- ticket without a price is refused HERE, before anything is charged: fund_stage refuses the same
        -- stage, and a payment it refused at settlement would only land in the wallet.
        v_need := projects.fn_stage_funding_need(p_stage_id);
        v_unpriced := (v_need ->> 'unpriced_count')::int;
        IF v_unpriced > 0 THEN
            RAISE EXCEPTION 'stageId: % — price % before funding the stage',
                CASE WHEN v_unpriced = 1 THEN 'a ticket in this stage has no price yet'
                     ELSE v_unpriced || ' tickets in this stage have no price yet' END,
                CASE WHEN v_unpriced = 1 THEN 'it' ELSE 'them' END
                USING ERRCODE = 'PC409';
        END IF;
        PERFORM finance.fn_assert_min_stage_price((v_need ->> 'lowest_price_cents')::bigint, COALESCE(v_project_currency, 'USD'));
        v_amount := (v_need ->> 'amount_cents')::bigint;
        IF v_amount <= 0 THEN
            RAISE EXCEPTION 'stageId: nothing in this stage is waiting for funding' USING ERRCODE = 'PC409';
        END IF;
        IF v_order_expected IS DISTINCT FROM v_amount THEN
            RAISE EXCEPTION 'expectedAmountMinor: the amount to fund changed — it is now % minor units of %',
                v_amount, v_order_currency USING ERRCODE = 'PC409';
        END IF;
        END IF;
        -- The wallet the hold will debit: the paying business's — or the individual owner's own person
        -- wallet (finance.fn_escrow_payer_wallet_type, the type fn_hold_ticket_escrow debits) — in the
        -- project's currency. Created here if it does not exist yet: settlement credits it, and
        -- fn_wallet_credit refuses a wallet that does not exist (PW404).
        v_wallet_id := finance.fn_ensure_wallet(
            finance.fn_escrow_payer_wallet_type(v_payer, CASE WHEN v_payer IS NULL THEN v_owner END),
            COALESCE(v_payer, v_owner),
            CASE WHEN p_fx_quote_id IS NOT NULL THEN v_quote.from_currency::text ELSE COALESCE(v_project_currency, 'USD') END
        );
        v_charge := CASE WHEN p_fx_quote_id IS NOT NULL THEN v_quote.from_minor ELSE v_amount END;
        -- The business spend gate as a CHECK (BB3): nobody is charged for a lock KYB or the threshold
        -- would refuse. Nothing is counted or consumed here — the settlement's fund_stage / fund_ticket /
        -- fund_paid_revision run the real gate as the payer, and re-check all of it.
        IF v_payer IS NOT NULL THEN
            PERFORM finance.fn_assert_business_spend(
                v_wallet_id, v_uid, v_charge,
                CASE WHEN p_revision_id IS NOT NULL THEN 'revisions'
                     WHEN p_ticket_id IS NOT NULL THEN 'tickets'
                     ELSE 'project_stages' END,
                COALESCE(p_revision_id, p_ticket_id, p_stage_id),
                false
            );
        END IF;
        PERFORM org.fn_require_legal_acceptance('escrow-terms', p_legal);
    END IF;

    v_purchase := COALESCE(v_charge, v_amount);
    v_charge := GREATEST(v_purchase, finance.fn_min_card_payment_minor(v_currency));
    INSERT INTO finance.inbound_payments (
        purpose, wallet_id, project_stage_id, ticket_id, revision_id, amount_cents, currency, lock_status,
        idempotency_key, created_by, fx_quote_id, topup_remainder_cents
    ) VALUES (
        p_purpose,
        v_wallet_id,
        CASE WHEN p_purpose = 'escrow_lock' THEN p_stage_id END,
        p_ticket_id,
        p_revision_id,
        v_charge,
        v_currency,
        CASE WHEN p_purpose = 'escrow_lock' THEN 'pending' ELSE 'not_applicable' END,
        p_idempotency_key,
        v_uid,
        p_fx_quote_id,
        v_charge - v_purchase
    )
    RETURNING * INTO v_payment;

    INSERT INTO finance.idempotency_keys (key, scope, request_hash, status, response, expires_at)
    VALUES (
        p_idempotency_key, v_scope, v_hash, 'in_progress',
        pg_catalog.jsonb_build_object('payment_id', v_payment.id),
        pg_catalog.now() + interval '7 days'
    );

    RETURN pg_catalog.to_jsonb(v_payment) || pg_catalog.jsonb_build_object('replayed', false);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.begin_payout(p_wallet_id uuid, p_amount bigint, p_currency text, p_instant boolean, p_idempotency_key text, p_destination_method_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_scope text;
    v_hash text;
    v_prior finance.idempotency_keys;
    v_wallet finance.wallets;
    v_destination text;
    v_method finance.payment_methods;
    v_min bigint;
    v_payout finance.payouts;
    v_tx uuid;
    v_churn record;
    v_churn_facts jsonb;
    v_held_until timestamptz;
    v_hold_triggers text[];
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to withdraw' USING ERRCODE = '42501';
    END IF;
    PERFORM org.fn_assert_adult(v_uid);
    -- A withdrawal is one of the six sensitive actions (ruling I3 (a), Decision #729; IDENTITY MFA3): a
    -- live session and a code from the last step_up_window_minutes, asked before anything about the
    -- wallet is read, since this door is reachable straight through PostgREST. The service role passes.
    PERFORM security.fn_assert_step_up();
    IF p_idempotency_key IS NULL OR pg_catalog.length(p_idempotency_key) < 8
       OR pg_catalog.length(p_idempotency_key) > 120 THEN
        RAISE EXCEPTION 'idempotencyKey: a withdrawal needs an attempt key between 8 and 120 characters'
            USING ERRCODE = '22023';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'amountMinor: enter an amount to withdraw' USING ERRCODE = '22023';
    END IF;
    IF v_currency !~ '^[A-Z]{3}$' THEN
        RAISE EXCEPTION 'currency: expected a three-letter currency code' USING ERRCODE = '22023';
    END IF;

    v_scope := 'payout:' || v_uid::text;
    v_hash := pg_catalog.md5(pg_catalog.concat_ws(
        '|', p_wallet_id, p_amount, v_currency, COALESCE(p_instant, false), p_destination_method_id
    ));
    SELECT * INTO v_prior FROM finance.idempotency_keys WHERE key = p_idempotency_key;
    IF FOUND THEN
        IF v_prior.scope <> v_scope OR v_prior.request_hash <> v_hash THEN
            RAISE EXCEPTION 'idempotencyKey: that attempt key was used for a different request'
                USING ERRCODE = '22023';
        END IF;
        SELECT * INTO v_payout FROM finance.payouts WHERE id = (v_prior.response ->> 'payout_id')::uuid;
        SELECT * INTO v_wallet FROM finance.wallets WHERE id = v_payout.wallet_id;
        RETURN pg_catalog.to_jsonb(v_payout)
            || pg_catalog.jsonb_build_object('destination', finance.fn_payout_destination(v_wallet), 'replayed', true);
    END IF;

    SELECT * INTO v_wallet FROM finance.wallets WHERE id = p_wallet_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'walletId: that wallet does not exist' USING ERRCODE = 'P0002';
    END IF;
    IF NOT (
        (v_wallet.owner_type IN ('user', 'freelancer') AND v_wallet.owner_id = v_uid)
        OR (
            v_wallet.owner_type IN ('team', 'business', 'enterprise')
            AND finance.fn_has_vault_capability(v_wallet.id, v_uid, 'withdraw'::finance.vault_capability)
        )
    ) THEN
        RAISE EXCEPTION 'auth: you can''t withdraw from this wallet' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.upper(v_wallet.currency) <> v_currency THEN
        RAISE EXCEPTION 'currency: this wallet holds %', pg_catalog.upper(v_wallet.currency) USING ERRCODE = '22023';
    END IF;
    IF v_wallet.owner_type = 'freelancer' AND NOT finance.fn_freelancer_payout_ready(v_uid) THEN
        RAISE EXCEPTION 'verification: verify your identity and set up payouts before withdrawing'
            USING ERRCODE = 'PK403';
    END IF;
    -- Earnings that reached a person's `user` wallet (a team share, a finder's fee) or a team vault
    -- leave only with a verified withdrawer (Decision #196); a buyer's refund balance never needs ID.
    IF v_wallet.owner_type IN ('user', 'team')
       AND finance.fn_wallet_holds_earnings(v_wallet.id)
       AND NOT finance.fn_freelancer_payout_ready(v_uid) THEN
        RAISE EXCEPTION 'verification: verify your identity and set up payouts before withdrawing money you earned'
            USING ERRCODE = 'PK403';
    END IF;
    IF finance.fn_kyb_missing(v_wallet.owner_type, v_wallet.owner_id) THEN
        RAISE EXCEPTION 'verification: this % must be verified (KYB) before its vault can pay out', v_wallet.owner_type
            USING ERRCODE = 'PK403';
    END IF;
    v_destination := finance.fn_payout_destination(v_wallet);
    IF v_destination IS NULL THEN
        RAISE EXCEPTION 'destinationId: set up a verified payout account before withdrawing'
            USING ERRCODE = 'PA403';
    END IF;
    -- A named destination: the wallet owner's own (by the person-type rule fn_payout_destination uses),
    -- and one that can receive payouts. Somebody else's method reads exactly like one that does not exist.
    IF p_destination_method_id IS NOT NULL THEN
        SELECT * INTO v_method FROM finance.payment_methods m
         WHERE m.id = p_destination_method_id
           AND m.owner_id = v_wallet.owner_id
           AND (
                m.owner_type = v_wallet.owner_type
                OR (v_wallet.owner_type IN ('user', 'freelancer') AND m.owner_type IN ('user', 'freelancer'))
           );
        IF NOT FOUND THEN
            RAISE EXCEPTION 'destinationId: choose one of this wallet''s payout accounts' USING ERRCODE = '42501';
        END IF;
        IF v_method.method_role NOT IN ('payout', 'both') OR v_method.status <> 'active' THEN
            RAISE EXCEPTION 'destinationId: that payout account can''t receive payouts — choose another'
                USING ERRCODE = 'PA403';
        END IF;
    END IF;
    -- After the gates, so a person who cannot withdraw at all is told why before being told the amount.
    v_min := finance.fn_min_withdrawal_minor(v_currency);
    IF p_amount < v_min AND NOT (p_amount = v_wallet.balance_cents AND finance.fn_wallet_closing(v_wallet)) THEN
        RAISE EXCEPTION 'amountMinor: the smallest withdrawal is % %', finance.fn_minor_units_text(v_min, v_currency), v_currency
            USING ERRCODE = '22023';
    END IF;
    IF v_wallet.balance_cents < p_amount THEN
        RAISE EXCEPTION 'amountMinor: that is more than this wallet holds' USING ERRCODE = 'PF402';
    END IF;

    SELECT * INTO v_churn FROM finance.fn_aml_churn(v_uid, v_wallet.id, p_amount, v_currency, pg_catalog.now());
    IF FOUND THEN
        v_churn_facts := pg_catalog.jsonb_build_object(
            'in_minor', v_churn.in_minor, 'payments', v_churn.payments, 'last_in_at', v_churn.last_in_at,
            'min_minor', v_churn.min_minor, 'window_hours', v_churn.window_hours
        );
    END IF;
    SELECT h.held_until, h.triggers INTO v_held_until, v_hold_triggers
      FROM finance.fn_safety_hold(v_uid, v_wallet.id, p_amount, v_currency, pg_catalog.now()) h;
    IF v_held_until IS NOT NULL THEN
        INSERT INTO finance.aml_signals (kind, subject_user_id, wallet_id, amount_minor, currency, facts)
        VALUES ('safety_hold', v_uid, v_wallet.id, p_amount, v_currency, pg_catalog.jsonb_strip_nulls(
            pg_catalog.jsonb_build_object(
                'held_until', v_held_until, 'triggers', pg_catalog.to_jsonb(v_hold_triggers),
                'instant', COALESCE(p_instant, false), 'churn', v_churn_facts
            )
        ));
        RETURN pg_catalog.jsonb_build_object(
            'held', true, 'held_until', v_held_until, 'wallet_id', v_wallet.id,
            'amount_cents', p_amount, 'currency', v_currency, 'replayed', false
        );
    END IF;

    INSERT INTO finance.payouts (
        wallet_id, destination_method_id, amount_cents, currency, status, instant, provider, destination_account
    ) VALUES (
        v_wallet.id, p_destination_method_id, p_amount, v_currency, 'pending', COALESCE(p_instant, false), 'stripe',
        v_destination
    )
    RETURNING * INTO v_payout;

    PERFORM finance.fn_wallet_debit(
        v_wallet.owner_id, v_wallet.owner_type, v_wallet.currency, p_amount, 'payout', 'payouts', v_payout.id
    );
    SELECT t.id INTO v_tx FROM finance.transactions t
     WHERE t.wallet_id = v_wallet.id AND t.ref_table = 'payouts' AND t.ref_id = v_payout.id
       AND t.direction = 'debit'
     ORDER BY t.created_at DESC LIMIT 1;
    UPDATE finance.payouts SET transaction_id = v_tx WHERE id = v_payout.id RETURNING * INTO v_payout;

    INSERT INTO finance.idempotency_keys (key, scope, request_hash, status, response, expires_at)
    VALUES (
        p_idempotency_key, v_scope, v_hash, 'in_progress',
        pg_catalog.jsonb_build_object('payout_id', v_payout.id),
        pg_catalog.now() + interval '7 days'
    );

    IF v_churn_facts IS NOT NULL THEN
        INSERT INTO finance.aml_signals (kind, subject_user_id, wallet_id, payout_id, amount_minor, currency, facts)
        VALUES ('rapid_churn', v_uid, v_wallet.id, v_payout.id, p_amount, v_currency, v_churn_facts);
    END IF;

    RETURN pg_catalog.to_jsonb(v_payout)
        || pg_catalog.jsonb_build_object('destination', v_destination, 'replayed', false);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.create_deposit_rule(p_wallet_id uuid, p_amount bigint, p_currency text, p_interval finance.deposit_interval, p_source_method_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_wallet finance.wallets;
    v_method finance.payment_methods;
    v_rule finance.deposit_rules;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to set up a recurring deposit' USING ERRCODE = '42501';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'amountMinor: enter an amount to deposit' USING ERRCODE = '22023';
    END IF;
    IF p_interval IS NULL THEN
        RAISE EXCEPTION 'interval: choose how often' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_wallet FROM finance.wallets WHERE id = p_wallet_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'walletId: that wallet does not exist' USING ERRCODE = 'P0002';
    END IF;
    IF v_wallet.owner_type = 'business' THEN
        PERFORM org.fn_assert_business_not_archived(v_wallet.owner_id);
    ELSIF v_wallet.owner_type = 'team' THEN
        PERFORM org.fn_assert_team_not_archived(v_wallet.owner_id);
    END IF;
    IF NOT (
        (v_wallet.owner_type IN ('user', 'freelancer') AND v_wallet.owner_id = v_uid)
        OR (
            v_wallet.owner_type IN ('team', 'business', 'enterprise')
            AND finance.fn_has_vault_capability(v_wallet.id, v_uid, 'add_funds'::finance.vault_capability)
        )
    ) THEN
        RAISE EXCEPTION 'auth: you can''t add funds to this wallet' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.upper(v_wallet.currency) <> v_currency THEN
        RAISE EXCEPTION 'currency: this wallet holds %', pg_catalog.upper(v_wallet.currency) USING ERRCODE = '22023';
    END IF;
    PERFORM finance.fn_assert_min_card_payment(p_amount, v_currency);
    -- A floor top-up runs when the balance crosses the business's floor (finance.fn_wallet_watch), so
    -- it needs a business wallet in the default currency with a floor set.
    IF p_interval = 'below_floor' AND NOT EXISTS (
        SELECT 1 FROM org.business_profiles b
         WHERE v_wallet.owner_type = 'business' AND b.id = v_wallet.owner_id
           AND b.low_balance_floor_cents IS NOT NULL
           AND pg_catalog.upper(COALESCE(b.default_currency, 'USD')) = pg_catalog.upper(v_wallet.currency)
    ) THEN
        RAISE EXCEPTION 'interval: set a balance floor on this business wallet first' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_method FROM finance.payment_methods WHERE id = p_source_method_id;
    IF NOT FOUND OR v_method.status <> 'active' OR v_method.provider <> 'stripe'
       OR v_method.method_role NOT IN ('funding', 'both') THEN
        RAISE EXCEPTION 'sourceMethodId: choose a saved card to charge' USING ERRCODE = '22023';
    END IF;
    IF NOT (
        (v_method.owner_type = v_wallet.owner_type AND v_method.owner_id = v_wallet.owner_id)
        OR (v_method.owner_type IN ('user', 'freelancer') AND v_method.owner_id = v_uid)
    ) THEN
        RAISE EXCEPTION 'sourceMethodId: that card is not yours to charge' USING ERRCODE = '42501';
    END IF;

    INSERT INTO finance.deposit_rules (
        wallet_id, source_method_id, amount_cents, currency, interval, next_run_at, active, created_by
    ) VALUES (
        v_wallet.id, v_method.id, p_amount, v_currency, p_interval,
        CASE p_interval
            WHEN 'weekly' THEN pg_catalog.now() + interval '1 week'
            WHEN 'below_floor' THEN 'infinity'::timestamptz
            ELSE pg_catalog.now() + interval '1 month'
        END,
        true, v_uid
    )
    RETURNING * INTO v_rule;
    RETURN pg_catalog.to_jsonb(v_rule);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_auto_fund_drain(p_wallet_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'org', 'comms', 'security', 'auth'
AS $function$
DECLARE
    w finance.wallets;
    t record;
    v_budget bigint;
    v_threshold bigint;
    v_escrow uuid;
    v_prev_sub text;
    v_moved integer := 0;
    v_ask boolean;
    v_detail text;
    v_reason text;
    v_approval uuid;
    v_approver uuid;
    v_href text;
BEGIN
    SELECT * INTO w FROM finance.wallets WHERE id = p_wallet_id;
    IF NOT FOUND OR w.owner_type <> 'business' THEN RETURN 0; END IF;
    v_budget := w.balance_cents;
    v_threshold := finance.fn_business_threshold(w.id);

    FOR t IN
        SELECT tk.id, tk.title, tk.slug,
               -- The whole hold: the price there, its deadline bonus (FBP DB13) and the client's service
               -- fee (Decision #764).
               projects.fn_ticket_stage_hold(tk.id, ps.id,
                   projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ps)) AS amount,
               p.id AS project_id, p.slug AS project_slug, p.owner_user_id
          FROM projects.tickets tk
          JOIN projects.projects p ON p.id = tk.project_id
          LEFT JOIN projects.project_stages ps ON ps.id = tk.current_stage_id
         WHERE tk.payment_status = 'needs_funding'::public.payment_status
           AND p.client_business_id = w.owner_id
           AND pg_catalog.upper(COALESCE(p.currency, 'USD')) = pg_catalog.upper(w.currency)
           AND finance.fn_auto_fund_mode(p.id) = 'from_wallet'
         ORDER BY tk.created_at, tk.id
           FOR UPDATE OF tk SKIP LOCKED
    LOOP
        CONTINUE WHEN t.amount IS NULL OR t.amount <= 0 OR t.amount > v_budget;
        v_href := '/projects/' || t.project_slug || '/board?tkv=' || t.slug;
        v_ask := false;

        IF v_threshold > 0 AND t.amount >= v_threshold THEN
            BEGIN
                PERFORM finance.fn_redeem_spend_approval(w.id, t.owner_user_id, t.amount, 'tickets', t.id, false);
            EXCEPTION WHEN SQLSTATE 'PA403' THEN
                v_ask := true;
            END;
        END IF;

        IF NOT v_ask THEN
            -- As the project owner, so the hold's own "Escrow held" notice is not sent to them twice.
            v_prev_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
            PERFORM pg_catalog.set_config('request.jwt.claim.sub', t.owner_user_id::text, true);
            BEGIN
                v_escrow := finance.fn_hold_ticket_escrow(t.id);
                UPDATE finance.escrows SET auto_funded = true WHERE id = v_escrow;
                INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
                VALUES (t.id, t.owner_user_id, 'auto_funded',
                        pg_catalog.jsonb_build_object('escrow_id', v_escrow, 'amount_minor', t.amount, 'currency', w.currency));
                PERFORM comms.fn_notify(
                    t.owner_user_id, 'escrow.funded', 'Auto-funded from wallet',
                    pg_catalog.format('"%s" was funded from the business wallet. Work can begin.', t.title),
                    'projects.tickets', t.id,
                    pg_catalog.jsonb_build_object('escrow_id', v_escrow, 'amount_minor', t.amount, 'currency', w.currency, 'auto_funded', true),
                    NULL, 'project', t.project_id, NULL, v_href
                );
                v_budget := v_budget - t.amount;
                v_moved := v_moved + 1;
            EXCEPTION
                WHEN check_violation THEN
                    -- No payee: the claim that needed this money was rolled back. Back to Draft — the
                    -- money is there now, and the next claim holds it.
                    UPDATE projects.tickets SET payment_status = 'unpaid'::public.payment_status
                     WHERE id = t.id AND payment_status = 'needs_funding'::public.payment_status;
                    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
                    VALUES (t.id, t.owner_user_id, 'auto_fund_returned',
                            pg_catalog.jsonb_build_object('amount_minor', t.amount, 'currency', w.currency));
                    PERFORM comms.fn_notify(
                        t.owner_user_id, 'escrow.needs_funding', 'Back on the board',
                        pg_catalog.format('The business wallet now covers "%s", so it is open to claims again.', t.title),
                        'projects.tickets', t.id, '{}'::jsonb, NULL, 'project', t.project_id, NULL, v_href
                    );
                    -- Not reserved (Decision #165 flag (b)); counted so one credit reopens only what it covers.
                    v_budget := v_budget - t.amount;
                    v_moved := v_moved + 1;
                WHEN SQLSTATE 'PF402' THEN
                    -- Still refused: it stays queued. Refused for want of an approval (over the owner's
                    -- envelope, or the threshold) it also asks for one.
                    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
                    BEGIN
                        v_reason := NULLIF(v_detail, '')::jsonb ->> 'reason';
                    EXCEPTION WHEN OTHERS THEN
                        v_reason := NULL;
                    END;
                    v_ask := v_reason IN ('spending_limit', 'needs_approval');
            END;
            PERFORM pg_catalog.set_config('request.jwt.claim.sub', COALESCE(v_prev_sub, ''), true);
        END IF;

        -- One open request per ticket: a pending one past its expiry is closed and asked again.
        IF v_ask THEN
            UPDATE finance.spend_approvals sa
               SET status = 'expired'::finance.approval_status
             WHERE sa.wallet_id = w.id AND sa.ref_table = 'tickets' AND sa.ref_id = t.id
               AND sa.status = 'pending'::finance.approval_status AND sa.expires_at <= pg_catalog.now();
            IF NOT EXISTS (
                SELECT 1 FROM finance.spend_approvals sa
                 WHERE sa.wallet_id = w.id AND sa.ref_table = 'tickets' AND sa.ref_id = t.id
                   AND sa.status = 'pending'::finance.approval_status)
            THEN
                INSERT INTO finance.spend_approvals (wallet_id, requested_by, amount_cents, currency, reason, ref_table, ref_id, status, expires_at)
                VALUES (w.id, t.owner_user_id, t.amount, w.currency,
                        pg_catalog.left(pg_catalog.format('Auto-fund "%s" from the business wallet', t.title), 400),
                        'tickets', t.id, 'pending', pg_catalog.now() + interval '7 days')
                RETURNING id INTO v_approval;
                FOR v_approver IN
                    SELECT vp.member_user_id FROM finance.vault_permissions vp
                     WHERE vp.wallet_id = w.id AND vp.member_user_id <> t.owner_user_id
                       AND 'approve_spend'::finance.vault_capability = ANY (vp.capabilities)
                LOOP
                    PERFORM comms.fn_notify(
                        v_approver, 'spend_approval.requested', 'A spend needs your approval',
                        pg_catalog.left(pg_catalog.format('Auto-fund "%s" from the business wallet', t.title), 200),
                        'spend_approvals', v_approval, '{}'::jsonb, t.owner_user_id, w.owner_type, w.owner_id
                    );
                END LOOP;
                INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
                VALUES (t.id, t.owner_user_id, 'auto_fund_approval_requested',
                        pg_catalog.jsonb_build_object('approval_id', v_approval, 'amount_minor', t.amount, 'currency', w.currency));
            END IF;
        END IF;
    END LOOP;
    RETURN v_moved;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'auto-fund drain skipped for wallet %: %', p_wallet_id, SQLERRM;
    RETURN v_moved;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_auto_fund_on_needs_funding(p_ticket_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'org', 'comms', 'security', 'auth'
AS $function$
DECLARE
    v record;
    v_mode text;
    v_basket uuid;
    v_wallet finance.wallets;
    v_queued bigint;
BEGIN
    SELECT t.id, t.title, t.current_stage_id, t.project_id,
           -- What a basket line is priced at: the price there and its deadline bonus (FBP DB13).
           projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps)
             + projects.fn_ticket_stage_bonus(t.id, ps.id,
                   projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps)) AS amount,
           -- What the wallet is debited: that and the client's service fee (Decision #764).
           projects.fn_ticket_stage_hold(t.id, ps.id,
               projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps)) AS hold,
           p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id) AS owner_user_id, pg_catalog.upper(COALESCE(p.currency, 'USD')) AS currency,
           p.format::text AS format, p.structure_variation::text AS structure_variation,
           ps.name AS stage_name
      INTO v
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
      LEFT JOIN projects.project_stages ps ON ps.id = t.current_stage_id
     WHERE t.id = p_ticket_id;
    IF NOT FOUND OR v.client_business_id IS NULL THEN RETURN NULL; END IF;

    v_mode := finance.fn_auto_fund_mode(v.project_id);

    IF v_mode = 'add_to_basket' THEN
        IF v.amount IS NULL OR v.amount <= 0 THEN RETURN NULL; END IF;
        INSERT INTO finance.baskets (owner_type, owner_id, is_default)
        VALUES ('business', v.client_business_id, true)
        ON CONFLICT (owner_type, owner_id) WHERE is_default DO NOTHING;
        SELECT b.id INTO v_basket FROM finance.baskets b
         WHERE b.owner_type = 'business' AND b.owner_id = v.client_business_id AND b.is_default;
        INSERT INTO finance.basket_items (
            basket_id, item_type, item_id, stage_id, ticket_id, title, subtitle,
            unit_price_minor, currency, quantity, position, metadata
        )
        SELECT v_basket,
               (CASE WHEN v.format <> 'one_off' THEN 'project_ticket'
                     WHEN v.structure_variation = 'single_task' THEN 'one_off_task'
                     ELSE 'one_off_project' END)::finance.purchasable_item_kind,
               v.project_id, v.current_stage_id, v.id, pg_catalog.left(v.title, 200),
               pg_catalog.left(v.stage_name, 120),
               v.amount, v.currency, 1,
               LEAST(COALESCE((SELECT MAX(bi.position) FROM finance.basket_items bi WHERE bi.basket_id = v_basket), -1) + 1, 32767),
               pg_catalog.jsonb_build_object('auto_fund', true)
        ON CONFLICT DO NOTHING;
        INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
        VALUES (v.id, v.owner_user_id, 'auto_fund_basketed',
                pg_catalog.jsonb_build_object('basket_id', v_basket, 'amount_minor', v.amount, 'currency', v.currency));
        RETURN 'basketed';
    END IF;

    IF v_mode = 'from_wallet' THEN
        INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
        VALUES (v.id, v.owner_user_id, 'auto_fund_queued',
                pg_catalog.jsonb_build_object('amount_minor', v.hold, 'currency', v.currency));
        SELECT * INTO v_wallet FROM finance.wallets w
         WHERE w.owner_type = 'business' AND w.owner_id = v.client_business_id AND w.currency = v.currency;
        IF FOUND THEN
            SELECT COALESCE(SUM(projects.fn_ticket_stage_hold(t.id, ps.id,
                                    projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps))), 0)
              INTO v_queued
              FROM projects.tickets t
              JOIN projects.projects p ON p.id = t.project_id
              LEFT JOIN projects.project_stages ps ON ps.id = t.current_stage_id
             WHERE t.payment_status = 'needs_funding'::public.payment_status
               AND p.client_business_id = v.client_business_id
               AND pg_catalog.upper(COALESCE(p.currency, 'USD')) = v.currency
               AND finance.fn_auto_fund_mode(p.id) = 'from_wallet';
            -- Once per crossing: only the ticket that takes the queue past the balance warns.
            IF v_queued > v_wallet.balance_cents AND v_queued - COALESCE(v.hold, 0) <= v_wallet.balance_cents THEN
                PERFORM finance.fn_warn_low_balance(v_wallet.id, 'queue');
            END IF;
        END IF;
        RETURN 'queued';
    END IF;

    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'auto-fund skipped for ticket %: %', p_ticket_id, SQLERRM;
    RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_dispute_offer_split(p_escrow_ids uuid[], p_bp integer)
 RETURNS TABLE(payee_minor bigint, fee_minor bigint, refund_minor bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    WITH held AS (
        SELECT q.payout_cents, q.fee_cents, q.refund_cents
          FROM finance.fn_escrow_split_quote(
                   ARRAY(SELECT e.id FROM finance.escrows e
                          WHERE e.id = ANY (COALESCE(p_escrow_ids, '{}'::uuid[])) AND e.status = 'held' ORDER BY e.id),
                   ARRAY[p_bp]) q
    ), settled AS (
        SELECT GREATEST(s.share_cents - f.fee, 0) AS payout_cents, f.fee AS fee_cents, s.refund_cents
          FROM finance.escrows e
         CROSS JOIN LATERAL finance.fn_fair_exit_split(e.amount_cents, p_bp, e.client_fee_cents,
             COALESCE(e.fee_position_minor, 0), finance.fn_fee_terms(e.payer_business_id, e.payer_user_id, e.currency)) s
         CROSS JOIN LATERAL (SELECT CASE
             WHEN e.status = 'released' AND e.fee_position_minor IS NULL
             THEN pg_catalog.div(e.platform_fee_cents::numeric * s.share_cents, e.amount_cents)::bigint
             WHEN e.status = 'released' THEN LEAST(s.fee_cents, e.platform_fee_cents)
             ELSE s.fee_cents END AS fee) f
         WHERE e.id = ANY (COALESCE(p_escrow_ids, '{}'::uuid[])) AND e.status <> 'held'
    )
    SELECT COALESCE(pg_catalog.sum(x.payout_cents), 0)::bigint,
           COALESCE(pg_catalog.sum(x.fee_cents), 0)::bigint,
           COALESCE(pg_catalog.sum(x.refund_cents), 0)::bigint
      FROM (SELECT * FROM held UNION ALL SELECT * FROM settled) x;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_dispute_vault_manifest(p_dispute_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT pg_catalog.jsonb_build_object(
        'version', 2,
        'dispute', pg_catalog.jsonb_build_object(
            'id', d.id, 'subject_kind', d.subject_kind, 'reason', d.reason, 'claimant_side', d.claimant_side,
            'opened_by', d.opened_by_profile, 'opened_at', d.created_at),
        'ticket', pg_catalog.to_jsonb(tk),
        'stage', pg_catalog.to_jsonb(ps),
        'escrows', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', e.id, 'amount_cents', e.amount_cents, 'client_fee_cents', e.client_fee_cents,
                       'currency', e.currency, 'status', e.status, 'payee_type', e.payee_type, 'payee_id', e.payee_id, 'created_at', e.created_at)
                   ORDER BY e.id)
              FROM finance.escrows e
             WHERE e.id = ANY (finance.fn_ticket_dispute_escrows(d.id))
        ), '[]'::jsonb),
        'history', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', h.id, 'actor_id', h.actor_id, 'action_type', h.action_type,
                       'previous_stage_id', h.previous_stage_id, 'new_stage_id', h.new_stage_id,
                       'previous_status', h.previous_status, 'new_status', h.new_status,
                       'changes', h.changes, 'created_at', h.created_at)
                   ORDER BY h.created_at, h.id)
              FROM projects.ticket_history h
             WHERE h.ticket_id = d.ticket_id
        ), '[]'::jsonb),
        'submissions', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', ss.id, 'number', ss.number, 'title', ss.title, 'status', ss.status,
                       'notes', ss.notes, 'description', ss.description, 'revision_of', ss.revision_of,
                       'submitted_by', ss.submitted_by, 'created_at', ss.created_at,
                       'reviewed_at', ss.reviewed_at, 'feedback', ss.feedback,
                       'files', COALESCE((
                           SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                      'file_id', i.id, 'name', i.display_name, 'mime_type', i.mime_type,
                                      'size_bytes', i.size_bytes, 'content_hash', i.content_hash,
                                      'hash_algo', i.hash_algo, 'bucket', i.bucket_id, 'path', i.storage_path)
                                  ORDER BY i.id)
                             FROM projects.submission_files sf
                             JOIN files.items i ON i.id = sf.file_id
                            WHERE sf.submission_id = ss.id
                       ), '[]'::jsonb))
                   ORDER BY ss.created_at, ss.id)
              FROM projects.stage_submissions ss
             WHERE ss.ticket_id = d.ticket_id AND ss.project_stage_id = d.stage_id
        ), '[]'::jsonb),
        'messages', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', m.id, 'channel_id', c.id, 'channel', c.name, 'sender_user_id', m.sender_user_id,
                       'body', m.body, 'created_at', m.created_at, 'edited_at', m.edited_at,
                       'deleted_at', m.deleted_at,
                       'revisions', COALESCE((
                           SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                      'action', r.action, 'authored_at', r.authored_at,
                                      'revised_at', r.revised_at, 'revised_by', r.revised_by,
                                      'body_sha256', pg_catalog.encode(pg_catalog.sha256(
                                          pg_catalog.convert_to(r.body, 'UTF8')), 'hex'))
                                  ORDER BY r.revised_at, r.id)
                             FROM comms.message_revisions r
                            WHERE r.message_table = 'comms.project_messages' AND r.message_id = m.id
                       ), '[]'::jsonb))
                   ORDER BY m.created_at, m.id)
              FROM comms.project_channels c
              JOIN comms.project_messages m ON m.channel_id = c.id
             WHERE c.stage_id = d.stage_id
        ), '[]'::jsonb)
    )
      FROM finance.disputes d
      JOIN projects.tickets tk ON tk.id = d.ticket_id
      JOIN projects.project_stages ps ON ps.id = d.stage_id
     WHERE d.id = p_dispute_id AND d.subject_kind = 'ticket_escrow';
$function$;

CREATE OR REPLACE FUNCTION finance.fn_effective_platform_fee_bp(p_subject_type text, p_subject_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_bp integer;
BEGIN
    v_bp := COALESCE(
        finance.fn_negotiated_platform_fee_bp(p_subject_type, p_subject_id),
        (SELECT (pp.value #>> '{}')::integer FROM security.platform_params pp WHERE pp.key = 'platform_fee_bp')
    );
    IF v_bp IS NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PX500',
            MESSAGE = 'platform_fee_not_configured: security.platform_params has no platform_fee_bp, so no fee can be charged',
            HINT = 'Seed platform_fee_bp (00005001_seed_platform_params.sql) before any money moves.';
    END IF;
    RETURN v_bp;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_fair_exit_release(p_ticket_id uuid, p_bp integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'security', 'org'
AS $function$
DECLARE
    r record;
    v_share bigint;
    v_fee bigint;
    v_payout bigint;
    v_payee_wallet text;
    v_flipped uuid;
BEGIN
    -- Nothing was earned on a prepaid escrow nobody claimed (Decision #197): all of it goes back.
    PERFORM 1 FROM projects.tickets WHERE id = p_ticket_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM finance.escrows
                WHERE ticket_id = p_ticket_id AND status = 'held' AND payee_id IS NULL) THEN
        PERFORM finance.fn_refund_ticket_escrow(p_ticket_id);
        RETURN;
    END IF;

    PERFORM 1 FROM projects.tickets WHERE id = p_ticket_id FOR UPDATE;

    FOR r IN
        SELECT * FROM finance.escrows WHERE ticket_id = p_ticket_id AND status = 'held'
        ORDER BY id
        FOR UPDATE
    LOOP
        PERFORM finance.fn_assert_no_open_dispute(r.id);
        v_share := (r.amount_cents * p_bp) / 10000;
        v_fee := finance.fn_charge_escrow_fee(r.id, v_share);
        v_payout := GREATEST(v_share - v_fee, 0);

        UPDATE finance.escrows SET status = 'released', platform_fee_cents = v_fee, released_at = now()
        WHERE id = r.id AND status = 'held'
        RETURNING id INTO v_flipped;
        CONTINUE WHEN v_flipped IS NULL;
        PERFORM finance.fn_journal_move('escrows', r.id, r.currency, 'escrow_liability', 'fee_revenue', v_fee);
        PERFORM finance.fn_request_fee_tax('escrow', r.id, v_fee, r.currency, r.payee_type::text, r.payee_id);

        IF r.payee_type = 'team'::assignment_type THEN
            PERFORM finance.fn_split_team_payout(r.id, r.payee_id, v_payout, r.currency, 'fair_exit_release');
        ELSE
            v_payee_wallet := finance.fn_person_wallet_type(r.payee_id);
            PERFORM finance.fn_ensure_wallet(v_payee_wallet, r.payee_id, r.currency);
            PERFORM finance.fn_wallet_credit_pending(r.payee_id, v_payee_wallet, r.currency, v_payout, 'fair_exit_release', 'escrows', r.id);
        END IF;

        PERFORM finance.fn_refund_escrow_to_payer(r.id, GREATEST(r.amount_cents - v_share, 0), 'fair_exit_refund');

        UPDATE projects.tickets
        SET total_amount_paid = total_amount_paid + v_payout,
            payment_status = 'partially_released'::payment_status
        WHERE id = p_ticket_id;
    END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_generate_consolidated_invoice(p_business_id uuid, p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS uuid[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'org', 'security', 'comms'
AS $function$
DECLARE
    v_ids uuid[] := '{}';
    v_invoice uuid;
    v_due_days integer;
    v_slug text;
    v_member uuid;
    c record;
    r record;
BEGIN
    SELECT (value #>> '{}')::integer INTO v_due_days
      FROM security.platform_params WHERE key = 'invoice_due_days';
    v_due_days := COALESCE(v_due_days, 14);
    SELECT slug INTO v_slug FROM org.business_profiles WHERE id = p_business_id;

    FOR c IN
        WITH spend AS (
            SELECT upper(COALESCE(cv.from_currency, e.currency)) AS currency,
                   -- What the period's releases cost the business: what went back to it was not spent.
                   SUM(COALESCE(e.fx_source_minor, e.hold_total_cents)
                       - finance.fn_escrow_returned(e.id)) AS subtotal,
                   SUM(CASE WHEN cv.id IS NULL THEN e.platform_fee_cents - e.commission_returned_cents
                            ELSE div((e.platform_fee_cents - e.commission_returned_cents)::numeric * e.fx_source_minor,
                                     e.hold_total_cents::numeric)::bigint
                       END) AS fee
              FROM finance.escrows e
              LEFT JOIN finance.fx_conversions cv ON cv.id = e.fx_conversion_id
             WHERE e.payer_business_id = p_business_id AND e.status = 'released'
               AND e.released_at >= p_start AND e.released_at < p_end
             GROUP BY 1
        ), taxed AS (
            SELECT upper(o.currency) AS currency, SUM(finance.fn_order_tax_held(o.id)) AS tax
              FROM finance.orders o
             WHERE o.owner_type = 'business' AND o.owner_id = p_business_id AND o.tax_minor > 0
               AND o.placed_at >= p_start AND o.placed_at < p_end
             GROUP BY 1
        ), credit AS (
            SELECT upper(t.currency) AS currency, SUM(t.amount_cents) AS due
              FROM finance.transactions t
              JOIN finance.wallets w ON w.id = t.wallet_id
             WHERE w.owner_type = 'business' AND w.owner_id = p_business_id
               AND t.direction = 'credit' AND t.reason = 'on_account_credit'
               AND t.created_at >= p_start AND t.created_at < p_end
             GROUP BY 1
        )
        SELECT COALESCE(s.currency, k.currency, x.currency) AS currency,
               COALESCE(s.subtotal, 0)::bigint AS subtotal,
               COALESCE(s.fee, 0)::bigint AS fee,
               COALESCE(k.due, 0)::bigint AS due,
               COALESCE(x.tax, 0)::bigint AS tax
          FROM spend s
          FULL JOIN credit k ON k.currency = s.currency
          FULL JOIN taxed x ON x.currency = COALESCE(s.currency, k.currency)
    LOOP
        CONTINUE WHEN c.subtotal = 0 AND c.due = 0 AND c.tax = 0;
        v_invoice := NULL;
        INSERT INTO finance.invoices (
            project_stage_id, issue_to_business_id, issue_from_profile, invoice_type,
            billing_period_start, billing_period_end, amount_cents, subtotal_cents,
            platform_fee_cents, tax_cents, total_cents, amount_due_cents, currency, status, due_date, paid_at
        )
        VALUES (
            NULL, p_business_id, NULL, 'consolidated_monthly',
            p_start, p_end, c.subtotal + c.tax, c.subtotal,
            c.fee, c.tax, c.subtotal + c.tax, c.due, c.currency,
            CASE WHEN c.due > 0 THEN 'issued' ELSE 'paid' END,
            now() + make_interval(days => v_due_days),
            CASE WHEN c.due > 0 THEN NULL ELSE now() END
        )
        ON CONFLICT ON CONSTRAINT uq_invoices_business_period_currency DO NOTHING
        RETURNING id INTO v_invoice;

        IF v_invoice IS NULL THEN
            SELECT id INTO v_invoice FROM finance.invoices
             WHERE issue_to_business_id = p_business_id AND billing_period_start = p_start AND currency = c.currency;
            v_ids := v_ids || v_invoice;
            CONTINUE;
        END IF;

        FOR r IN
            SELECT e.id, COALESCE(e.released_cents, e.amount_cents) AS released_cents, e.deadline_bonus_cents, e.deadline_bonus_outcome,
                   e.platform_fee_cents - e.commission_returned_cents AS platform_fee_cents,
                   COALESCE(e.client_fee_earned_cents, 0) AS service_fee_cents, e.hold_total_cents,
                   finance.fn_escrow_returned(e.id) AS returned,
                   upper(e.currency) AS origin_currency, e.fx_source_minor, e.fx_rate, e.fx_as_of,
                   cv.id AS conversion_id, upper(COALESCE(cv.from_currency, e.currency)) AS currency
            FROM finance.escrows e
            LEFT JOIN finance.fx_conversions cv ON cv.id = e.fx_conversion_id
            WHERE e.payer_business_id = p_business_id
                AND e.status = 'released'
                AND e.released_at >= p_start AND e.released_at < p_end
                AND upper(COALESCE(cv.from_currency, e.currency)) = c.currency
            ORDER BY e.released_at, e.id
        LOOP
            IF r.conversion_id IS NOT NULL THEN
                INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency,
                                                        origin_minor, origin_currency, fx_rate, fx_as_of)
                VALUES (v_invoice, 'escrow', r.id, 'Released escrow (converted, conversion and service fees included)',
                        r.fx_source_minor - r.returned, r.currency,
                        r.released_cents + CASE WHEN r.deadline_bonus_outcome = 'paid' THEN r.deadline_bonus_cents ELSE 0 END
                            + r.service_fee_cents,
                        r.origin_currency, r.fx_rate, r.fx_as_of);
                IF r.platform_fee_cents > 0 THEN
                    INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency,
                                                            origin_minor, origin_currency, fx_rate, fx_as_of)
                    VALUES (v_invoice, 'platform_fee', r.id, 'Platform fee (included, deducted from the payee)',
                            div(r.platform_fee_cents::numeric * r.fx_source_minor, r.hold_total_cents::numeric)::bigint, r.currency,
                            r.platform_fee_cents, r.origin_currency, r.fx_rate, r.fx_as_of);
                END IF;
                CONTINUE;
            END IF;

            INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency)
            VALUES (v_invoice, 'escrow', r.id, 'Released escrow', r.released_cents, r.currency);

            IF r.deadline_bonus_outcome = 'paid' THEN
                INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency)
                VALUES (v_invoice, 'bonus', r.id, 'Deadline bonus', r.deadline_bonus_cents, r.currency);
            END IF;

            IF r.service_fee_cents > 0 THEN
                INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency)
                VALUES (v_invoice, 'service_fee', r.id, 'Projective service fee', r.service_fee_cents, r.currency);
            END IF;

            IF r.platform_fee_cents > 0 THEN
                INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency)
                VALUES (v_invoice, 'platform_fee', r.id, 'Platform fee (included, deducted from the payee)', r.platform_fee_cents, r.currency);
            END IF;
        END LOOP;

        -- The stored tax lines (Decision #490): one per order, from the calculation it was placed on.
        INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency)
        SELECT v_invoice, 'tax', o.id,
               left('Tax on order ' || o.reference || COALESCE(' · ' || o.tax_jurisdiction, ''), 200),
               finance.fn_order_tax_held(o.id), upper(o.currency)
          FROM finance.orders o
         WHERE o.owner_type = 'business' AND o.owner_id = p_business_id AND o.tax_minor > 0
           AND o.placed_at >= p_start AND o.placed_at < p_end AND upper(o.currency) = c.currency
           AND finance.fn_order_tax_held(o.id) > 0
         ORDER BY o.placed_at, o.id;

        INSERT INTO finance.invoice_line_items (invoice_id, ref_type, ref_id, description, amount_cents, currency)
        SELECT v_invoice, 'on_account', t.id, 'Bought on account', t.amount_cents, upper(t.currency)
          FROM finance.transactions t
          JOIN finance.wallets w ON w.id = t.wallet_id
         WHERE w.owner_type = 'business' AND w.owner_id = p_business_id
           AND t.direction = 'credit' AND t.reason = 'on_account_credit'
           AND t.created_at >= p_start AND t.created_at < p_end
           AND upper(t.currency) = c.currency;

        FOR v_member IN
            SELECT DISTINCT vp.member_user_id FROM finance.vault_permissions vp
              JOIN finance.wallets w ON w.id = vp.wallet_id
             WHERE w.owner_type = 'business' AND w.owner_id = p_business_id
               AND 'manage_billing'::finance.vault_capability = ANY (vp.capabilities)
        LOOP
            PERFORM comms.fn_notify(
                v_member, 'invoice.issued', 'Monthly invoice issued',
                CASE WHEN c.due > 0
                    THEN format('Your %s invoice is ready, with an amount due for what was bought on account.', c.currency)
                    ELSE format('Your %s invoice is ready. Everything on it was paid from the wallet.', c.currency)
                END,
                'invoices', v_invoice,
                jsonb_build_object('total_minor', c.subtotal + c.tax, 'amount_due_minor', c.due, 'currency', c.currency),
                NULL, 'business', p_business_id, NULL,
                '/businesses/' || COALESCE(v_slug, p_business_id::text) || '/billing'
            );
        END LOOP;

        v_ids := v_ids || v_invoice;
    END LOOP;

    RETURN v_ids;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_hold_revision_escrow(p_revision_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'org', 'auth'
AS $function$
DECLARE
    v record;
    v_escrow_id uuid;
    v_team_id uuid;
    v_payee_type assignment_type;
    v_payee_id uuid;
    v_payer_type text;
    v_payer_id uuid;
    v_payer_user uuid;
    v_currency text;
    v_wallet uuid;
    v_balance bigint;
    v_reason text;
    v_gate_msg text;
    v_gate_raw text;
    v_gate_detail jsonb := '{}'::jsonb;
    v_client_fee bigint;
    v_total bigint;
    v_min bigint;
BEGIN
    SELECT rv.id, rv.ticket_id, rv.project_stage_id AS stage_id, rv.price_cents AS amount,
           t.current_assignee_id AS assignee,
           p.client_business_id AS payer, COALESCE(p.client_user_id, p.owner_user_id) AS spender, p.currency
      INTO v
      FROM projects.stage_revision_requests rv
      JOIN projects.tickets t ON t.id = rv.ticket_id
      JOIN projects.projects p ON p.id = t.project_id
     WHERE rv.id = p_revision_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Revision round % not found.', p_revision_id USING ERRCODE = 'no_data_found';
    END IF;

    SELECT sa.team_id INTO v_team_id
      FROM projects.stage_assignments sa
     WHERE sa.project_stage_id = v.stage_id AND sa.assignee_type = 'team'
       AND sa.status = 'accepted' AND sa.team_id IS NOT NULL
     LIMIT 1;
    IF v_team_id IS NOT NULL THEN
        v_payee_type := 'team'::assignment_type;
        v_payee_id := v_team_id;
    ELSE
        v_payee_type := 'freelancer'::assignment_type;
        v_payee_id := v.assignee;
    END IF;
    IF v_payee_id IS NULL THEN
        RAISE EXCEPTION 'A paid revision is held for the ticket''s payee; this ticket has none.'
            USING ERRCODE = 'check_violation';
    END IF;

    v_payer_id := COALESCE(v.payer, v.spender);
    v_payer_user := CASE WHEN v.payer IS NULL THEN v.spender END;
    v_payer_type := finance.fn_escrow_payer_wallet_type(v.payer, v_payer_user);
    v_currency := upper(COALESCE(v.currency, 'USD'));
    v_client_fee := finance.fn_client_fee_minor(v.amount, v_currency);
    v_total := v.amount + v_client_fee;
    v_min := finance.fn_min_stage_price_minor(v_currency);

    IF v.amount IS NULL OR v.amount <= 0 THEN
        v_reason := 'no_price';
    ELSIF v.amount < v_min THEN
        v_reason := 'below_minimum';
    ELSE
        SELECT w.id, w.balance_cents INTO v_wallet, v_balance
          FROM finance.wallets w
         WHERE w.owner_type = v_payer_type AND w.owner_id = v_payer_id AND w.currency = v_currency;
        IF v_wallet IS NULL THEN
            v_reason := 'no_wallet';
        ELSIF v_balance < v_total THEN
            v_reason := 'insufficient_funds';
        ELSIF v_payer_type = 'business' THEN
            -- fund_paid_revision gated this spend for its funder (the gate's cover passes it); a hold
            -- reached any other way spends as the project owner. Refusals read as fn_hold_ticket_escrow's.
            BEGIN
                PERFORM finance.fn_assert_business_spend(v_wallet, v.spender, v_total, 'revisions', p_revision_id);
            EXCEPTION WHEN SQLSTATE 'PA403' OR SQLSTATE 'PK403' THEN
                GET STACKED DIAGNOSTICS v_gate_msg = MESSAGE_TEXT, v_gate_raw = PG_EXCEPTION_DETAIL;
                v_gate_detail := COALESCE(NULLIF(v_gate_raw, '')::jsonb, '{}'::jsonb);
                v_reason := CASE split_part(v_gate_msg, ':', 1)
                    WHEN 'kyb_required' THEN 'kyb_required'
                    WHEN 'needs_approval' THEN 'needs_approval'
                    ELSE 'spending_limit'
                END;
            END;
        END IF;
    END IF;
    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PF402',
            MESSAGE = 'Needs funding — ' || CASE v_reason
                WHEN 'no_price' THEN 'this revision has no price to hold in escrow.'
                WHEN 'below_minimum' THEN 'the lowest price a revision can be funded at is '
                    || finance.fn_minor_units_text(v_min, v_currency) || ' ' || v_currency || '.'
                WHEN 'no_wallet' THEN 'the client has no wallet in ' || v_currency || ' to hold this revision''s escrow from.'
                WHEN 'insufficient_funds' THEN 'the client''s wallet doesn''t hold enough for this revision''s escrow.'
                WHEN 'kyb_required' THEN 'the business must complete verification (KYB) before its wallet can hold escrow.'
                WHEN 'needs_approval' THEN 'this revision''s escrow is at or above the business''s approval threshold and needs an approver.'
                ELSE 'this would exceed the project owner''s spending limit on the business wallet.'
            END,
            DETAIL = (v_gate_detail || jsonb_build_object(
                'state', 'needs_funding', 'reason', v_reason,
                'amount_minor', v_total, 'currency', v_currency
            ))::text;
    END IF;

    INSERT INTO finance.escrows (
        project_stage_id, ticket_id, revision_id, payer_business_id, payer_user_id,
        payee_type, payee_id, amount_cents, client_fee_cents, currency, status
    ) VALUES (
        v.stage_id, v.ticket_id, p_revision_id, v.payer, v_payer_user,
        v_payee_type, v_payee_id, v.amount, v_client_fee, v_currency, 'held'
    )
    RETURNING id INTO v_escrow_id;

    PERFORM finance.fn_wallet_debit(v_payer_id, v_payer_type, v_currency, v_total, 'escrow_hold', 'escrows', v_escrow_id);
    RETURN v_escrow_id;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_hold_ticket_escrow(p_ticket_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'org', 'comms', 'auth'
AS $function$
DECLARE
    v record;
    v_amount bigint;
    v_price bigint;
    v_bonus bigint := 0;
    v_client_fee bigint := 0;
    v_min bigint;
    v_cutoff timestamptz;
    v_escrow_id uuid;
    v_payee_type assignment_type;
    v_payee_id uuid;
    v_payer_type text;
    v_payer_id uuid;
    v_payer_user uuid;
    v_currency text;
    v_wallet uuid;
    v_balance bigint;
    v_reason text;
    v_gate_msg text;
    v_gate_raw text;
    v_gate_detail jsonb := '{}'::jsonb;
    v_href text;
    v_constraint text;
    v_ttl_hours integer;
BEGIN
    SELECT
        t.current_stage_id AS stage_id,
        t.current_assignee_id AS payee_id,
        projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps) AS amount,
        p.client_business_id AS payer,
        -- The client person spends (Decision #427): never a seller-owned service's seller.
        COALESCE(p.client_user_id, p.owner_user_id) AS spender,
        p.currency AS currency,
        p.id AS project_id,
        p.slug AS project_slug,
        t.slug AS ticket_slug,
        t.title AS ticket_title
    INTO v
    FROM projects.tickets t
    JOIN projects.projects p ON p.id = t.project_id
    LEFT JOIN projects.project_stages ps ON ps.id = t.current_stage_id
    WHERE t.id = p_ticket_id;

    v_price := v.amount;
    IF v_price > 0 AND v.stage_id IS NOT NULL THEN
        v_cutoff := projects.fn_ticket_stage_bonus_cutoff(p_ticket_id, v.stage_id);
        IF v_cutoff IS NOT NULL THEN
            v_bonus := projects.fn_deadline_bonus_minor(v_price);
        END IF;
    END IF;
    v_currency := upper(COALESCE(v.currency, 'USD'));
    v_client_fee := finance.fn_client_fee_minor(v_price, v_currency);
    v_amount := v_price + v_bonus + v_client_fee;

    SELECT tp.payee_type, tp.payee_id INTO v_payee_type, v_payee_id
      FROM finance.fn_ticket_payee(v.stage_id, v.payee_id) tp;

    IF EXISTS (SELECT 1 FROM finance.escrows
                WHERE ticket_id = p_ticket_id AND status = 'held' AND revision_id IS NULL) THEN
        RETURN NULL;
    END IF;

    v_escrow_id := finance.fn_activate_ticket_reservation(p_ticket_id);
    IF v_escrow_id IS NOT NULL THEN
        RETURN v_escrow_id;
    END IF;

    IF v.stage_id IS NULL THEN
        RAISE EXCEPTION 'An escrow is held for a ticket on a stage; this ticket has no stage.'
            USING ERRCODE = 'check_violation';
    END IF;

    v_payer_id := COALESCE(v.payer, v.spender);
    v_payer_user := CASE WHEN v.payer IS NULL THEN v.spender END;
    v_payer_type := finance.fn_escrow_payer_wallet_type(v.payer, v_payer_user);
    v_min := finance.fn_min_stage_price_minor(v_currency);

    IF v_amount IS NULL OR v_amount <= 0 THEN
        v_reason := 'no_price';
    ELSIF v_price < v_min THEN
        v_reason := 'below_minimum';
    ELSE
        SELECT w.id, w.balance_cents INTO v_wallet, v_balance
          FROM finance.wallets w
         WHERE w.owner_type = v_payer_type AND w.owner_id = v_payer_id AND w.currency = v_currency;
        IF v_wallet IS NULL THEN
            v_reason := 'no_wallet';
        ELSIF v_balance < v_amount THEN
            v_reason := 'insufficient_funds';
        ELSIF v_payer_type = 'business' THEN
            -- An automatic hold's spender is the project owner who commits the business's money: auth.uid()
            -- here is the freelancer whose claim triggered it, who never has an envelope on the payer's
            -- wallet. A door that gated this spend for its funder has covered it already.
            BEGIN
                PERFORM finance.fn_assert_business_spend(v_wallet, v.spender, v_amount, 'tickets', p_ticket_id);
            EXCEPTION WHEN SQLSTATE 'PA403' OR SQLSTATE 'PK403' THEN
                GET STACKED DIAGNOSTICS v_gate_msg = MESSAGE_TEXT, v_gate_raw = PG_EXCEPTION_DETAIL;
                v_gate_detail := COALESCE(NULLIF(v_gate_raw, '')::jsonb, '{}'::jsonb);
                v_reason := CASE split_part(v_gate_msg, ':', 1)
                    WHEN 'kyb_required' THEN 'kyb_required'
                    WHEN 'needs_approval' THEN 'needs_approval'
                    ELSE 'spending_limit'
                END;
            END;
        END IF;
    END IF;

    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PF402',
            MESSAGE = 'Needs funding — ' || CASE v_reason
                WHEN 'no_price' THEN 'this ticket has no price to hold in escrow yet.'
                WHEN 'below_minimum' THEN 'the lowest price a stage can be funded at is '
                    || finance.fn_minor_units_text(v_min, v_currency) || ' ' || v_currency || '.'
                WHEN 'no_wallet' THEN 'the client has no wallet in ' || v_currency || ' to hold this ticket''s escrow from.'
                WHEN 'insufficient_funds' THEN 'the client''s wallet doesn''t hold enough for this ticket''s escrow.'
                WHEN 'kyb_required' THEN 'the business must complete verification (KYB) before its wallet can hold escrow.'
                WHEN 'needs_approval' THEN 'this ticket''s escrow is at or above the business''s approval threshold and needs an approver.'
                ELSE 'this would exceed the project owner''s spending limit on the business wallet.'
            END,
            DETAIL = (v_gate_detail || jsonb_build_object(
                'state', 'needs_funding', 'reason', v_reason,
                'amount_minor', v_amount, 'currency', v_currency
            ))::text;
    END IF;

    -- A prepaid hold is on the ticket's current stage by construction, so its refund clock starts now
    -- (Decision #428); a bound hold has none. The Chain Reaction's hold into the next stage takes the
    -- same rule, so a later stage's clock starts only when the ticket arrives there.
    IF v_payee_id IS NULL THEN
        v_ttl_hours := finance.fn_prepaid_escrow_ttl_hours(v.project_id);
    END IF;

    BEGIN
        INSERT INTO finance.escrows (
            project_stage_id, ticket_id, payer_business_id, payer_user_id,
            payee_type, payee_id, amount_cents, deadline_bonus_cents, bonus_deadline_at, client_fee_cents,
            currency, status, expires_at
        )
        VALUES (
            v.stage_id, p_ticket_id, v.payer, v_payer_user,
            v_payee_type, v_payee_id, v_price, v_bonus, CASE WHEN v_bonus > 0 THEN v_cutoff END, v_client_fee,
            v_currency, 'held',
            CASE WHEN v_ttl_hours IS NOT NULL THEN now() + make_interval(hours => v_ttl_hours) END
        )
        RETURNING id INTO v_escrow_id;
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint IS DISTINCT FROM 'uq_escrows_ticket_base_held' THEN
            RAISE;
        END IF;
        RETURN NULL;
    END;

    PERFORM finance.fn_wallet_debit(v_payer_id, v_payer_type, v_currency, v_amount, 'escrow_hold', 'escrows', v_escrow_id);

    UPDATE projects.tickets SET payment_status = 'escrow_funded'::payment_status WHERE id = p_ticket_id;

    -- "Funded, you can start" to the payee; the client hears it too unless they made the hold themselves.
    v_href := '/projects/' || v.project_slug || '/board?tkv=' || v.ticket_slug;
    IF v.payee_id IS NOT NULL THEN
        PERFORM comms.fn_notify(
            v.payee_id, 'escrow.funded', 'Funded — you can start',
            format('Escrow is held for "%s". Work can begin.', v.ticket_title),
            'projects.tickets', p_ticket_id,
            jsonb_build_object('escrow_id', v_escrow_id, 'amount_minor', v_price + v_bonus, 'currency', v_currency),
            auth.uid(), 'project', v.project_id, NULL, v_href
        );
    END IF;
    IF v.spender IS DISTINCT FROM auth.uid() THEN
        PERFORM comms.fn_notify(
            v.spender, 'escrow.funded', 'Escrow held',
            format('Escrow for "%s" is held from your wallet. %s', v.ticket_title,
                CASE WHEN v_payee_id IS NULL
                     THEN format('It is paid to whoever claims it, and comes back to your wallet if nobody does within %s.',
                                 CASE WHEN v_ttl_hours % 24 = 0 THEN (v_ttl_hours / 24) || ' days'
                                      ELSE v_ttl_hours || ' hours' END)
                     ELSE 'Work can begin.' END),
            'projects.tickets', p_ticket_id,
            jsonb_build_object('escrow_id', v_escrow_id, 'amount_minor', v_amount, 'currency', v_currency),
            auth.uid(), 'project', v.project_id, NULL, v_href
        );
    END IF;
    RETURN v_escrow_id;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_journal_contra(p_direction text, p_reason text, p_ref_table text, p_fx boolean)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
BEGIN
    IF p_direction = 'credit' THEN
        RETURN CASE
            WHEN p_reason = 'topup' THEN 'stripe_platform_cash'
            WHEN p_reason IN ('transfer_in', 'team_distribution', 'order_refund') THEN NULL
            WHEN p_reason IN ('escrow_refund', 'fair_exit_refund', 'deadline_bonus_refund', 'service_fee_refund')
                THEN CASE WHEN p_fx THEN 'fx_position' ELSE 'escrow_liability' END
            WHEN p_reason = 'payout_reversal' THEN 'connected_in_transit'
            WHEN p_reason = 'on_account_credit' THEN 'receivable_on_account'
            WHEN p_reason = 'card_refund_reversal' THEN 'stripe_platform_cash'
            WHEN p_reason = 'fx_conversion' THEN 'fx_position'
            WHEN finance.fn_is_income_reason(p_reason) THEN 'pending_liability'
            ELSE finance.fn_journal_refuse(pg_catalog.format(
                'journal: a %s credit has no counterpart account; place it in finance.fn_journal_contra', COALESCE(p_reason, 'nothing')))
        END;
    ELSIF p_direction = 'debit' THEN
        RETURN CASE
            WHEN p_reason IN ('escrow_hold', 'forfeit_refund') THEN 'escrow_liability'
            WHEN p_reason IN ('order_payment', 'transfer_out', 'team_distribution', 'chargeback') THEN NULL
            WHEN p_reason = 'invoice_payment' THEN 'receivable_on_account'
            WHEN p_reason = 'payout' THEN 'connected_in_transit'
            WHEN p_reason = 'fx_conversion' THEN 'fx_position'
            WHEN p_reason = 'fx_spread' THEN 'fx_spread_revenue'
            WHEN p_reason = 'refund' THEN 'stripe_platform_cash'
            ELSE finance.fn_journal_refuse(pg_catalog.format(
                'journal: a %s debit has no counterpart account; place it in finance.fn_journal_contra', COALESCE(p_reason, 'nothing')))
        END;
    END IF;
    RAISE EXCEPTION 'journal: % is not a direction', COALESCE(p_direction, 'nothing') USING ERRCODE = '22023';
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_open_chargeback(p_dispute_ref text, p_provider_ref text, p_amount bigint, p_currency text, p_reason text, p_freeze boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_payment finance.inbound_payments;
    v_chargeback uuid;
    v_frozen uuid[] := '{}';
    v_held uuid[] := '{}';
    v_row record;
    v_uncovered bigint;
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
BEGIN
    SELECT * INTO v_payment
      FROM finance.inbound_payments
     WHERE provider = 'stripe' AND provider_ref = p_provider_ref
       FOR UPDATE;

    INSERT INTO finance.chargebacks (wallet_id, transaction_id, payment_intent, escrow_id, provider_ref, amount_cents, currency, status, reason)
    VALUES (
        v_payment.wallet_id,
        v_payment.transaction_id,
        CASE WHEN p_provider_ref ~ '^pi_[A-Za-z0-9_]{1,250}$' THEN p_provider_ref END,
        CASE WHEN pg_catalog.cardinality(v_payment.locked_escrow_ids) = 1 THEN v_payment.locked_escrow_ids[1] END,
        p_dispute_ref,
        p_amount,
        v_currency,
        'opened',
        NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_reason, '')), 400), '')
    )
    ON CONFLICT (provider_ref) WHERE provider_ref IS NOT NULL DO NOTHING
    RETURNING id INTO v_chargeback;
    IF v_chargeback IS NULL THEN
        RETURN NULL;
    END IF;

    IF v_payment.id IS NOT NULL AND p_freeze THEN
        WITH frozen AS (
            UPDATE finance.escrows
               SET status = 'disputed'
             WHERE id = ANY (v_payment.locked_escrow_ids) AND status = 'held'
            RETURNING id
        )
        SELECT COALESCE(pg_catalog.array_agg(id ORDER BY id), '{}') INTO v_frozen FROM frozen;

        v_uncovered := GREATEST(p_amount - COALESCE((
            SELECT pg_catalog.sum(e.hold_total_cents) FROM finance.escrows e
             WHERE e.id = ANY (v_frozen) AND pg_catalog.upper(e.currency) = v_currency), 0), 0);
        FOR v_row IN
            SELECT pr.id, pr.amount_cents - pr.recovered_cents AS left_cents
              FROM finance.pending_releases pr
             WHERE pr.state = 'pending' AND pr.recovered_cents < pr.amount_cents
               AND pg_catalog.upper(pr.currency) = v_currency
               AND (pr.escrow_id = ANY (v_payment.locked_escrow_ids)
                    OR (v_payment.order_id IS NOT NULL AND pr.order_id = v_payment.order_id)
                    OR (v_payment.order_id IS NOT NULL AND pr.escrow_id IS NOT NULL
                        AND pr.released_at >= (SELECT o.created_at FROM finance.orders o WHERE o.id = v_payment.order_id)
                        AND EXISTS (SELECT 1 FROM finance.order_lines l
                                     WHERE l.id = finance.fn_order_line_of_escrow(pr.escrow_id)
                                       AND l.order_id = v_payment.order_id)))
             ORDER BY pr.released_at, pr.id
               FOR UPDATE
        LOOP
            EXIT WHEN v_uncovered <= 0;
            UPDATE finance.pending_releases SET state = 'on_hold', hold_chargeback_id = v_chargeback WHERE id = v_row.id;
            v_held := v_held || v_row.id;
            v_uncovered := v_uncovered - v_row.left_cents;
        END LOOP;

        PERFORM comms.fn_notify(
            v_payment.created_by, 'chargeback.opened', 'Card payment disputed',
            'A card payment you made has been disputed with your bank. Any escrow it funded is on hold while it is resolved.',
            'chargebacks', v_chargeback,
            pg_catalog.jsonb_build_object('amount_cents', p_amount, 'currency', v_currency, 'frozen_escrows', pg_catalog.cardinality(v_frozen)),
            NULL, NULL, NULL, NULL, NULL, 'high'::comms.notification_urgency
        );
        PERFORM comms.fn_notify(
            p.owner_id, 'chargeback.opened', 'Earnings on hold',
            'A card payment for your work has been disputed with the payer''s bank. The part of it still clearing is on hold until the dispute is resolved. Money that has cleared is yours.',
            'chargebacks', v_chargeback,
            pg_catalog.jsonb_build_object('amount_cents', p.held_cents, 'currency', v_currency),
            NULL, NULL, NULL, NULL, NULL, 'high'::comms.notification_urgency
        )
          FROM (
            SELECT w.owner_id, pg_catalog.sum(pr.amount_cents - pr.recovered_cents)::bigint AS held_cents
              FROM finance.pending_releases pr
              JOIN finance.wallets w ON w.id = pr.wallet_id
             WHERE pr.id = ANY (v_held) AND w.owner_type IN ('user', 'freelancer')
             GROUP BY w.owner_id
          ) p;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'chargeback_id', v_chargeback, 'payment_id', v_payment.id,
        'frozen_escrow_ids', pg_catalog.to_jsonb(v_frozen), 'held_release_ids', pg_catalog.to_jsonb(v_held));
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_record_line_refund(p_line_id uuid, p_amount bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_line finance.order_lines;
    v_charge bigint;
    v_total bigint;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RETURN NULL;
    END IF;
    SELECT * INTO v_line FROM finance.order_lines l WHERE l.id = p_line_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_charge := GREATEST(v_line.line_total_minor - v_line.promo_discount_minor, 0) + v_line.client_fee_minor;
    IF v_line.status <> 'confirmed'::finance.order_status OR v_charge = 0 THEN
        RETURN v_line.id;
    END IF;
    v_total := LEAST(v_line.refunded_minor + p_amount, v_charge);
    UPDATE finance.order_lines l
       SET refunded_minor = v_total,
           refunded_at = pg_catalog.clock_timestamp(),
           status = CASE WHEN v_total < v_charge THEN 'confirmed'::finance.order_status
                         WHEN finance.fn_order_line_delivery_began(l.id) THEN 'refunded'::finance.order_status
                         ELSE 'cancelled'::finance.order_status END
     WHERE l.id = v_line.id;
    PERFORM finance.fn_roll_up_order_status(v_line.order_id);
    RETURN v_line.id;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_refund_escrow_to_payer(p_escrow_id uuid, p_amount bigint, p_reason text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    r finance.escrows;
    c finance.fx_conversions;
    w finance.wallets;
    v_payer uuid;
    v_type text;
    v_back bigint;
    v_unwound bigint;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RETURN 0;
    END IF;
    SELECT * INTO r FROM finance.escrows e WHERE e.id = p_escrow_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'escrow: % does not exist', p_escrow_id USING ERRCODE = 'P0002';
    END IF;
    v_payer := COALESCE(r.payer_business_id, r.payer_user_id);
    PERFORM finance.fn_record_order_line_refund(r.id, p_amount);

    IF r.fx_conversion_id IS NULL THEN
        v_type := finance.fn_escrow_payer_wallet_type(r.payer_business_id, r.payer_user_id);
        PERFORM finance.fn_ensure_wallet(v_type, v_payer, r.currency);
        PERFORM finance.fn_wallet_credit(v_payer, v_type, r.currency, p_amount, p_reason, 'escrows', r.id);
        RETURN p_amount;
    END IF;

    SELECT * INTO c FROM finance.fx_conversions x WHERE x.id = r.fx_conversion_id;
    SELECT * INTO w FROM finance.wallets x WHERE x.id = c.from_wallet_id;
    IF w.owner_id IS DISTINCT FROM v_payer THEN
        RAISE EXCEPTION 'escrow: % was funded from a wallet that is not its payer''s', r.id USING ERRCODE = 'PL409';
    END IF;
    SELECT COALESCE(pg_catalog.sum(u.to_minor), 0) INTO v_unwound
      FROM finance.fx_conversions u
     WHERE u.kind = 'unwind' AND u.parent_id = c.id AND u.ref_table = 'escrows' AND u.ref_id = r.id;
    v_back := LEAST(finance.fn_fx_refund_minor(p_amount, r.hold_total_cents, r.fx_source_minor),
                    GREATEST(r.fx_source_minor - v_unwound, 0));
    IF v_back <= 0 THEN
        RETURN 0;
    END IF;
    INSERT INTO finance.fx_conversions (
        kind, parent_id, owner_type, owner_id, from_wallet_id, to_wallet_id, from_currency, to_currency,
        from_minor, principal_minor, to_minor, rate_base, mid_rate, rate_as_of, ref_table, ref_id
    ) VALUES (
        'unwind', c.id, w.owner_type, w.owner_id, NULL, w.id, r.currency, w.currency,
        p_amount, p_amount, v_back, c.rate_base, c.mid_rate, c.rate_as_of, 'escrows', r.id
    );
    -- The escrow's side of the unwind, in its currency; the payer's side is the credit's counterpart.
    PERFORM finance.fn_journal_move('escrows', r.id, r.currency, 'escrow_liability', 'fx_position', p_amount);
    PERFORM finance.fn_wallet_credit_fx(w.owner_id, w.owner_type, w.currency, v_back, p_reason, 'escrows', r.id,
        c.rate_base, c.mid_rate, c.rate_as_of);
    RETURN v_back;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_refund_seat_escrow(p_escrow_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'org', 'auth'
AS $function$
DECLARE
    r finance.escrows;
BEGIN
    SELECT * INTO r FROM finance.escrows WHERE id = p_escrow_id AND status = 'held' FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 0;
    END IF;
    UPDATE finance.escrows SET status = 'refunded' WHERE id = r.id;
    PERFORM finance.fn_refund_escrow_to_payer(r.id, r.amount_cents, 'escrow_refund');
    RETURN r.amount_cents + r.client_fee_cents;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_release_seat_escrow(p_escrow_id uuid, p_reason text DEFAULT 'escrow_release'::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'security', 'org'
AS $function$
DECLARE
    r finance.escrows;
    v_fee bigint;
    v_payout bigint;
    v_wallet text;
BEGIN
    SELECT * INTO r FROM finance.escrows WHERE id = p_escrow_id AND status = 'held' FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 0;
    END IF;
    v_fee := finance.fn_charge_escrow_fee(r.id, r.amount_cents);
    v_payout := GREATEST(r.amount_cents - v_fee, 0);
    UPDATE finance.escrows SET status = 'released', platform_fee_cents = v_fee, released_at = now() WHERE id = r.id;
    PERFORM finance.fn_journal_move('escrows', r.id, r.currency, 'escrow_liability', 'fee_revenue', v_fee);
    PERFORM finance.fn_request_fee_tax('escrow', r.id, v_fee, r.currency, r.payee_type::text, r.payee_id);
    IF r.payee_type = 'team'::assignment_type THEN
        PERFORM finance.fn_split_team_payout(r.id, r.payee_id, v_payout, r.currency, p_reason);
    ELSE
        v_wallet := finance.fn_person_wallet_type(r.payee_id);
        PERFORM finance.fn_ensure_wallet(v_wallet, r.payee_id, r.currency);
        PERFORM finance.fn_wallet_credit_pending(r.payee_id, v_wallet, r.currency, v_payout, p_reason, 'escrows', r.id);
    END IF;
    RETURN v_payout;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_release_ticket_escrow(p_ticket_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'security', 'org'
AS $function$
DECLARE
    r record;
    v_fee bigint;
    v_payout bigint;
    v_days integer;
    v_met boolean;
    v_ticket_status ticket_status;
    v_payee_wallet text;
    v_flipped uuid;
BEGIN
    -- A prepaid escrow nobody claimed has nobody to pay (Decision #197): it goes back to its payer.
    PERFORM 1 FROM projects.tickets WHERE id = p_ticket_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM finance.escrows
                WHERE ticket_id = p_ticket_id AND status = 'held' AND payee_id IS NULL) THEN
        PERFORM finance.fn_refund_ticket_escrow(p_ticket_id);
        RETURN;
    END IF;

    SELECT status INTO v_ticket_status FROM projects.tickets WHERE id = p_ticket_id FOR UPDATE;

    FOR r IN
        SELECT * FROM finance.escrows WHERE ticket_id = p_ticket_id AND status = 'held'
        ORDER BY id
        FOR UPDATE
    LOOP
        PERFORM finance.fn_assert_no_open_dispute(r.id);
        v_fee := finance.fn_charge_escrow_fee(r.id, r.amount_cents);
        v_days := finance.fn_clearing_days(r.payee_type::text, r.payee_id);
        v_met := r.deadline_bonus_cents > 0 AND r.deadline_bonus_outcome IS NULL
                 AND finance.fn_escrow_bonus_met(r.id);
        v_payout := r.amount_cents + CASE WHEN v_met THEN r.deadline_bonus_cents ELSE 0 END - v_fee;
        IF v_payout < 0 THEN v_payout := 0; END IF;

        UPDATE finance.escrows
           SET status = 'released', platform_fee_cents = v_fee, released_at = now(),
               deadline_bonus_outcome = CASE WHEN v_met THEN 'paid' ELSE deadline_bonus_outcome END
        WHERE id = r.id AND status = 'held'
        RETURNING id INTO v_flipped;
        CONTINUE WHEN v_flipped IS NULL;
        PERFORM finance.fn_journal_move('escrows', r.id, r.currency, 'escrow_liability', 'fee_revenue', v_fee);
        PERFORM finance.fn_request_fee_tax('escrow', r.id, v_fee, r.currency, r.payee_type::text, r.payee_id);

        IF r.payee_type = 'team'::assignment_type THEN
            PERFORM finance.fn_split_team_payout(r.id, r.payee_id, v_payout, r.currency, 'escrow_release', v_days);
        ELSE
            v_payee_wallet := finance.fn_person_wallet_type(r.payee_id);
            PERFORM finance.fn_ensure_wallet(v_payee_wallet, r.payee_id, r.currency);
            PERFORM finance.fn_wallet_credit_pending(r.payee_id, v_payee_wallet, r.currency, v_payout, 'escrow_release', 'escrows', r.id, v_days);
        END IF;

        UPDATE projects.tickets
        SET total_amount_paid = total_amount_paid + v_payout,
            payment_status = CASE
                WHEN v_ticket_status = 'completed'::ticket_status THEN 'released'::payment_status
                ELSE 'partially_released'::payment_status
            END
        WHERE id = p_ticket_id;
    END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_reserve_ticket_stage_escrow(p_ticket_id uuid, p_stage_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'org', 'auth'
AS $function$
DECLARE
    v record;
    v_refusal text;
    v_amount bigint;
    v_price bigint;
    v_bonus bigint := 0;
    v_client_fee bigint := 0;
    v_min bigint;
    v_cutoff timestamptz;
    v_payer_type text;
    v_payer_id uuid;
    v_payer_user uuid;
    v_currency text;
    v_wallet uuid;
    v_balance bigint;
    v_reason text;
    v_escrow_id uuid;
    v_constraint text;
BEGIN
    SELECT t.required_stages, t.unit_price_cents,
           p.client_business_id AS payer, COALESCE(p.client_user_id, p.owner_user_id) AS spender,
           p.currency AS currency
      INTO v
      FROM projects.tickets t
      JOIN projects.projects p ON p.id = t.project_id
     WHERE t.id = p_ticket_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ticket not found.' USING ERRCODE = 'no_data_found';
    END IF;
    IF p_stage_id IS NOT DISTINCT FROM projects.fn_ticket_funding_stage(p_ticket_id) THEN
        RAISE EXCEPTION 'The stage a ticket is funded in is held, never reserved.' USING ERRCODE = 'check_violation';
    END IF;

    v_refusal := projects.fn_ticket_stage_fundable(p_ticket_id, p_stage_id);
    IF v_refusal = 'prepaid' THEN
        RETURN NULL;
    ELSIF v_refusal = 'unpriced' THEN
        v_reason := 'no_price';
    ELSIF v_refusal IS NOT NULL THEN
        RAISE EXCEPTION 'This stage can''t be prepaid on this ticket (%).', v_refusal USING ERRCODE = 'check_violation';
    END IF;

    SELECT projects.fn_ticket_stage_price(v.required_stages, v.unit_price_cents, ps) INTO v_price
      FROM projects.project_stages ps WHERE ps.id = p_stage_id;
    -- That stage's deadline bonus is prepaid with it, in the same debit (FBP DB13).
    IF v_price > 0 THEN
        v_cutoff := projects.fn_ticket_stage_bonus_cutoff(p_ticket_id, p_stage_id);
        IF v_cutoff IS NOT NULL THEN
            v_bonus := projects.fn_deadline_bonus_minor(v_price);
        END IF;
    END IF;
    v_currency := upper(COALESCE(v.currency, 'USD'));
    v_client_fee := finance.fn_client_fee_minor(v_price, v_currency);
    v_amount := v_price + v_bonus + v_client_fee;
    v_min := finance.fn_min_stage_price_minor(v_currency);
    IF v_reason IS NULL AND v_price < v_min THEN
        v_reason := 'below_minimum';
    END IF;

    v_payer_id := COALESCE(v.payer, v.spender);
    v_payer_user := CASE WHEN v.payer IS NULL THEN v.spender END;
    v_payer_type := finance.fn_escrow_payer_wallet_type(v.payer, v_payer_user);

    IF v_reason IS NULL THEN
        SELECT w.id, w.balance_cents INTO v_wallet, v_balance
          FROM finance.wallets w
         WHERE w.owner_type = v_payer_type AND w.owner_id = v_payer_id AND w.currency = v_currency;
        IF v_wallet IS NULL THEN
            v_reason := 'no_wallet';
        ELSIF v_balance < v_amount THEN
            v_reason := 'insufficient_funds';
        END IF;
    END IF;

    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PF402',
            MESSAGE = 'Needs funding — ' || CASE v_reason
                WHEN 'no_price' THEN 'this stage has no price for this ticket yet.'
                WHEN 'below_minimum' THEN 'the lowest price a stage can be funded at is '
                    || finance.fn_minor_units_text(v_min, v_currency) || ' ' || v_currency || '.'
                WHEN 'no_wallet' THEN 'the client has no wallet in ' || v_currency || ' to prepay this stage from.'
                ELSE 'the client''s wallet doesn''t hold enough to prepay this stage.'
            END,
            DETAIL = jsonb_build_object(
                'state', 'needs_funding', 'reason', v_reason,
                'amount_minor', v_amount, 'currency', v_currency, 'stage_id', p_stage_id
            )::text;
    END IF;

    BEGIN
        INSERT INTO finance.escrows (
            project_stage_id, ticket_id, payer_business_id, payer_user_id,
            amount_cents, deadline_bonus_cents, bonus_deadline_at, client_fee_cents, currency, status
        )
        VALUES (p_stage_id, p_ticket_id, v.payer, v_payer_user, v_price, v_bonus,
                CASE WHEN v_bonus > 0 THEN v_cutoff END, v_client_fee, v_currency, 'reserved')
        RETURNING id INTO v_escrow_id;
    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint IS DISTINCT FROM 'uq_escrows_ticket_stage_reserved' THEN
            RAISE;
        END IF;
        RETURN NULL;
    END;

    PERFORM finance.fn_wallet_debit(v_payer_id, v_payer_type, v_currency, v_amount, 'escrow_hold', 'escrows', v_escrow_id);

    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, new_stage_id, changes)
    VALUES (p_ticket_id, COALESCE(auth.uid(), v.spender), 'stage_prepaid', p_stage_id,
            jsonb_build_object('escrow_id', v_escrow_id, 'amount_minor', v_price + v_bonus, 'currency', v_currency));
    RETURN v_escrow_id;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_seller_tax_report(p_year integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    WITH per_source AS (
        SELECT w.owner_type, w.owner_id, t.currency, t.ref_table, t.ref_id,
               EXTRACT(quarter FROM t.created_at AT TIME ZONE 'UTC')::integer AS quarter,
               pg_catalog.sum(t.amount_cents)::bigint AS credited
          FROM finance.transactions t
          JOIN finance.wallets w ON w.id = t.wallet_id
         WHERE t.direction = 'credit'
           AND finance.fn_is_income_reason(t.reason)
           AND t.created_at >= pg_catalog.make_timestamptz(p_year, 1, 1, 0, 0, 0, 'UTC')
           AND t.created_at < pg_catalog.make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'UTC')
         GROUP BY w.owner_type, w.owner_id, t.currency, t.ref_table, t.ref_id, 6
    ),
    escrow_fee AS (
        SELECT s.ref_id, e.platform_fee_cents - e.commission_returned_cents AS fee,
               COALESCE((SELECT pg_catalog.sum(t.amount_cents) FROM finance.transactions t
                          WHERE t.ref_table = 'escrows' AND t.ref_id = e.id AND t.direction = 'credit'
                            AND finance.fn_is_income_reason(t.reason)), 0)
             + COALESCE((SELECT pg_catalog.sum(pr.amount_cents - pr.recovered_cents) FROM finance.pending_releases pr
                          WHERE pr.escrow_id = e.id AND pr.state <> 'available'), 0) AS paid_out
          FROM (SELECT DISTINCT ref_id FROM per_source WHERE ref_table = 'escrows') s
          JOIN finance.escrows e ON e.id = s.ref_id
    ),
    with_fees AS (
        SELECT s.*,
               CASE s.ref_table
                   WHEN 'escrows' THEN (
                       SELECT CASE WHEN f.paid_out > 0
                                   THEN pg_catalog.div(f.fee::numeric * s.credited, f.paid_out)::bigint
                                   ELSE 0 END
                         FROM escrow_fee f WHERE f.ref_id = s.ref_id)
                   WHEN 'orders' THEN (
                       SELECT pg_catalog.sum(ol.platform_fee_minor)::bigint
                         FROM finance.order_lines ol
                         JOIN catalogue.products p ON p.id = ol.item_id
                        WHERE ol.order_id = s.ref_id AND ol.item_type = 'digital_product'
                          AND COALESCE(p.owner_team_id, p.owner_user_id) = s.owner_id
                          AND (p.owner_team_id IS NOT NULL) = (s.owner_type = 'team'))
               END AS fee
          FROM per_source s
    ),
    per_quarter AS (
        SELECT owner_type, owner_id, currency, quarter,
               pg_catalog.sum(credited)::bigint AS credited,
               COALESCE(pg_catalog.sum(fee), 0)::bigint AS fees,
               pg_catalog.count(*)::integer AS activities
          FROM with_fees
         GROUP BY owner_type, owner_id, currency, quarter
    )
    SELECT pg_catalog.jsonb_build_object(
        'year', p_year,
        'rows', COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'seller_type', q.owner_type,
            'seller_id', q.owner_id,
            'currency', q.currency,
            'quarter', q.quarter,
            'credited_minor', q.credited,
            'fees_minor', q.fees,
            'gross_minor', q.credited + q.fees,
            'activities', q.activities,
            'profile_country', CASE q.owner_type
                WHEN 'business' THEN (SELECT b.country FROM org.business_profiles b WHERE b.id = q.owner_id)
                WHEN 'enterprise' THEN (SELECT en.address_country FROM org.enterprises en WHERE en.id = q.owner_id)
                WHEN 'team' THEN NULL
                ELSE (SELECT u.country FROM org.users_public u WHERE u.user_id = q.owner_id)
            END,
            'payout_provider', pa.provider,
            'payout_account_id', pa.account_id
        ) ORDER BY q.owner_type, q.owner_id, q.currency, q.quarter), '[]'::jsonb)
    )
      FROM per_quarter q
      LEFT JOIN LATERAL (
          SELECT a.provider, a.account_id FROM finance.payout_accounts a
           WHERE a.owner_id = q.owner_id
             AND CASE WHEN q.owner_type IN ('user', 'freelancer') THEN a.owner_type IN ('user', 'freelancer')
                      ELSE a.owner_type = q.owner_type END
           ORDER BY (a.status <> 'disabled') DESC, a.created_at DESC
           LIMIT 1
      ) pa ON true;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_settle_ticket_dispute(p_dispute_id uuid, p_outcome text, p_bp integer, p_actor uuid, p_notes text, p_offer_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
    v_d finance.disputes;
    tk projects.tickets;
    v_bp integer;
    v_status public.dispute_status;
    v_window text;
    v_escrows uuid[];
    v_currency text;
    v_payee bigint := 0;
    v_fee bigint := 0;
    v_refund bigint := 0;
    v_fee_back bigint := 0;
    v_client_fee_back bigint;
    v_rows bigint;
    v_due bigint;
    v_fee_due bigint;
    v_recover bigint;
    v_left_rows bigint;
    v_left_recover bigint;
    v_take bigint;
    v_settlement jsonb;
    v_ctx record;
    v_how text;
    v_title text;
    v_party uuid;
    e record;
    r record;
BEGIN
    SELECT * INTO v_d FROM finance.disputes WHERE id = p_dispute_id AND subject_kind = 'ticket_escrow' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That dispute does not exist' USING ERRCODE = 'P0002';
    END IF;
    IF v_d.status::text LIKE 'resolved\_%' THEN
        RAISE EXCEPTION 'This dispute is already resolved' USING ERRCODE = 'PS409';
    END IF;
    v_bp := CASE p_outcome WHEN 'release' THEN 10000 WHEN 'refund' THEN 0 WHEN 'split' THEN p_bp END;
    IF p_outcome IS NULL OR p_outcome NOT IN ('release', 'refund', 'split') THEN
        RAISE EXCEPTION 'A ruling is release, refund or split' USING ERRCODE = '22023';
    END IF;
    IF p_outcome = 'split' AND (p_bp IS NULL OR p_bp NOT BETWEEN 1 AND 9999) THEN
        RAISE EXCEPTION 'A split gives the freelancer between 0.01 %% and 99.99 %%' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO tk FROM projects.tickets WHERE id = v_d.ticket_id FOR UPDATE;
    v_window := CASE WHEN EXISTS (SELECT 1 FROM finance.pending_releases pr WHERE pr.hold_dispute_id = v_d.id)
                     THEN 'pending' ELSE 'held' END;
    v_escrows := finance.fn_ticket_dispute_escrows(v_d.id);
    PERFORM 1 FROM finance.escrows x WHERE x.id = ANY (v_escrows) ORDER BY x.id FOR UPDATE;
    SELECT pg_catalog.max(x.currency) INTO v_currency FROM finance.escrows x WHERE x.id = ANY (v_escrows);
    IF (v_window = 'held' AND NOT EXISTS (SELECT 1 FROM finance.escrows x
                                           WHERE x.id = ANY (v_escrows) AND x.status = 'held'))
       OR (v_window = 'pending' AND NOT EXISTS (SELECT 1 FROM finance.pending_releases pr
                                                 WHERE pr.hold_dispute_id = v_d.id AND pr.state = 'on_hold')) THEN
        v_window := 'by_fact';
        v_status := CASE WHEN (SELECT x.status FROM finance.escrows x WHERE x.id = v_d.escrow_id) = 'refunded'
                         THEN 'resolved_refund' ELSE 'resolved_release' END;
    ELSE
        v_status := CASE v_bp WHEN 10000 THEN 'resolved_release' WHEN 0 THEN 'resolved_refund' ELSE 'resolved_split' END;
    END IF;

    UPDATE finance.disputes
       SET status = v_status,
           resolved_at = pg_catalog.now(),
           resolved_by = p_actor,
           resolution_notes = NULLIF(pg_catalog.btrim(COALESCE(p_notes, '')), ''),
           payee_share_bp = CASE WHEN v_status = 'resolved_split' THEN v_bp END,
           updated_at = pg_catalog.now()
     WHERE id = v_d.id;

    IF v_window = 'held' THEN
        IF v_bp = 10000 THEN
            PERFORM finance.fn_release_ticket_escrow(tk.id);
            UPDATE projects.stage_submissions
               SET status = 'accepted', reviewed_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE ticket_id = tk.id AND project_stage_id = v_d.stage_id AND status = 'pending_review';
        ELSE
            IF v_bp = 0 THEN
                PERFORM finance.fn_refund_ticket_escrow(tk.id);
            ELSE
                PERFORM finance.fn_fair_exit_release(tk.id, v_bp);
            END IF;
            UPDATE projects.tickets SET status = 'cancelled'::public.ticket_status, hidden_until = NULL
             WHERE id = tk.id AND status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status);
            IF FOUND AND auth.uid() IS NOT NULL THEN
                INSERT INTO projects.ticket_history
                    (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
                VALUES
                    (tk.id, auth.uid(), 'status_changed', tk.current_stage_id, tk.current_stage_id, tk.status,
                     'cancelled'::public.ticket_status,
                     pg_catalog.jsonb_build_object('from_status', tk.status, 'to_status', 'cancelled',
                         'reason', 'dispute', 'dispute_id', v_d.id, 'payee_share_bp', v_bp));
            END IF;
        END IF;
        SELECT COALESCE(pg_catalog.sum(pr.amount_cents), 0)::bigint INTO v_payee
          FROM finance.pending_releases pr WHERE pr.escrow_id = ANY (v_escrows);
        SELECT COALESCE(pg_catalog.sum(x.platform_fee_cents), 0)::bigint INTO v_fee
          FROM finance.escrows x WHERE x.id = ANY (v_escrows) AND x.status = 'released';
        -- Everything the holds took that neither the freelancer nor the platform kept.
        SELECT COALESCE(pg_catalog.sum(x.hold_total_cents - COALESCE(x.client_fee_earned_cents, 0)), 0)::bigint
               - v_payee - v_fee INTO v_refund
          FROM finance.escrows x WHERE x.id = ANY (v_escrows);
    ELSIF v_window = 'pending' THEN
        FOR e IN SELECT x.* FROM finance.escrows x WHERE x.id = ANY (v_escrows) ORDER BY x.id LOOP
            SELECT COALESCE(pg_catalog.sum(pr.amount_cents - pr.recovered_cents), 0)::bigint INTO v_rows
              FROM finance.pending_releases pr
             WHERE pr.escrow_id = e.id AND pr.hold_dispute_id = v_d.id AND pr.state = 'on_hold';
            IF v_bp = 10000 THEN
                v_due := v_rows;
                v_fee_due := e.platform_fee_cents;
                v_client_fee_back := 0;
            ELSE
                SELECT e.platform_fee_cents - s.fee_back_cents, s.client_fee_back_cents INTO v_fee_due, v_client_fee_back
                  FROM finance.fn_return_released_share(e.id, (e.amount_cents * v_bp) / 10000) s;
                v_due := LEAST(GREATEST((e.amount_cents * v_bp) / 10000 - v_fee_due, 0), v_rows);
            END IF;
            v_recover := v_rows - v_due;
            v_left_rows := v_rows;
            v_left_recover := v_recover;
            FOR r IN
                SELECT pr.id, pr.wallet_id, pr.amount_cents - pr.recovered_cents AS left_cents
                  FROM finance.pending_releases pr
                 WHERE pr.escrow_id = e.id AND pr.hold_dispute_id = v_d.id AND pr.state = 'on_hold'
                 ORDER BY pr.amount_cents - pr.recovered_cents DESC, pr.id
                   FOR UPDATE
            LOOP
                v_take := CASE WHEN v_left_rows <= 0 THEN 0 ELSE (r.left_cents * v_left_recover) / v_left_rows END;
                v_left_rows := v_left_rows - r.left_cents;
                v_left_recover := v_left_recover - v_take;
                UPDATE finance.pending_releases
                   SET recovered_cents = recovered_cents + v_take,
                       state = CASE WHEN recovered_cents + v_take = amount_cents
                                    THEN 'available'::finance.fund_state ELSE 'pending'::finance.fund_state END,
                       matured_at = CASE WHEN recovered_cents + v_take = amount_cents THEN pg_catalog.now() END
                 WHERE id = r.id;
                -- The journal: what is taken back returns to the escrow it was released from (FBP MR8b).
                PERFORM finance.fn_journal_move('escrows', e.id, e.currency, 'pending_liability', 'escrow_liability',
                    v_take, r.wallet_id, NULL);
            END LOOP;
            -- …and so does the fee given back, before the escrow refunds both to the payer.
            PERFORM finance.fn_journal_move('escrows', e.id, e.currency, 'fee_revenue', 'escrow_liability',
                e.platform_fee_cents - v_fee_due);
            PERFORM finance.fn_reverse_fee_tax('escrow', e.id, e.platform_fee_cents - v_fee_due);
            PERFORM finance.fn_refund_escrow_to_payer(e.id, v_recover + e.platform_fee_cents - v_fee_due, 'escrow_refund');
            PERFORM finance.fn_journal_move('escrows', e.id, e.currency, 'fee_revenue', 'escrow_liability', v_client_fee_back);
            PERFORM finance.fn_refund_escrow_to_payer(e.id, v_client_fee_back, 'service_fee_refund');
            v_payee := v_payee + v_due;
            v_fee := v_fee + v_fee_due;
            v_refund := v_refund + v_recover + e.platform_fee_cents - v_fee_due + v_client_fee_back;
            v_fee_back := v_fee_back + e.platform_fee_cents - v_fee_due;
        END LOOP;
    END IF;

    v_settlement := CASE WHEN v_window = 'by_fact' THEN
            pg_catalog.jsonb_build_object('by_fact', true,
                'escrow_status', (SELECT x.status FROM finance.escrows x WHERE x.id = v_d.escrow_id),
                'currency', v_currency)
        ELSE pg_catalog.jsonb_build_object('payee_minor', v_payee, 'fee_minor', v_fee, 'refund_minor', v_refund,
                'currency', v_currency, 'window', v_window)
             || CASE WHEN v_fee_back > 0 THEN pg_catalog.jsonb_build_object('fee_returned_minor', v_fee_back)
                     ELSE '{}'::jsonb END
        END
        || CASE WHEN p_offer_id IS NOT NULL THEN pg_catalog.jsonb_build_object('offer_id', p_offer_id)
                ELSE '{}'::jsonb END;
    UPDATE finance.disputes SET settlement = v_settlement, updated_at = pg_catalog.now() WHERE id = v_d.id;
    -- A contested Fair Exit (PM-WP4a, Decision #594) settles with its dispute, never on its window.
    UPDATE projects.fair_exit_windows
       SET status = 'settled', settled_at = pg_catalog.now(), settled_by = 'dispute'
     WHERE dispute_id = v_d.id AND status = 'contested';

    SELECT * INTO v_ctx FROM finance.fn_dispute_context(v_d.id);
    v_how := CASE WHEN p_offer_id IS NOT NULL THEN 'by agreement'
                  WHEN p_actor IS NOT NULL THEN 'by a Projective auditor'
                  ELSE 'as its payment settled' END;
    v_title := CASE v_status WHEN 'resolved_refund' THEN 'Dispute closed — refunded to the client'
                             WHEN 'resolved_split' THEN 'Dispute settled — payment split'
                             ELSE 'Dispute closed — paid to the freelancer' END;
    FOREACH v_party IN ARRAY ARRAY[v_ctx.claimant, v_ctx.owner_user_id] LOOP
        CONTINUE WHEN v_party IS NULL;
        PERFORM comms.fn_notify(
            v_party, 'dispute.resolved', v_title,
            pg_catalog.format('The dispute about "%s" was settled %s. %s', v_ctx.event_title, v_how, CASE v_status
                WHEN 'resolved_refund' THEN 'The payment went back to the client.'
                WHEN 'resolved_split' THEN pg_catalog.format('The freelancer was paid %s %% of it and the rest went back to the client.',
                    pg_catalog.trim_scale(v_bp / 100.0))
                ELSE 'The payment goes to the freelancer.' END),
            'finance.disputes', v_d.id,
            pg_catalog.jsonb_build_object('status', v_status, 'settlement', v_settlement),
            p_actor, 'project', v_ctx.project_id, NULL, v_ctx.claimant_href
        );
    END LOOP;
    RETURN pg_catalog.jsonb_build_object('dispute_id', v_d.id, 'status', v_status, 'settlement', v_settlement);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_split_seat_escrow(p_escrow_id uuid, p_bp integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'security', 'org', 'auth'
AS $function$
DECLARE
    r finance.escrows;
    v_share bigint;
    v_fee bigint;
    v_payout bigint;
    v_refund bigint;
    v_wallet text;
BEGIN
    IF p_bp IS NULL OR p_bp NOT BETWEEN 1 AND 9999 THEN
        RAISE EXCEPTION 'A split gives the provider between 0.01 %% and 99.99 %%' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO r FROM finance.escrows WHERE id = p_escrow_id AND status = 'held' FOR UPDATE;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_share := (r.amount_cents * p_bp) / 10000;
    v_fee := finance.fn_charge_escrow_fee(r.id, v_share);
    v_payout := GREATEST(v_share - v_fee, 0);
    v_refund := r.amount_cents - v_share;

    UPDATE finance.escrows SET status = 'released', platform_fee_cents = v_fee, released_at = now() WHERE id = r.id;
    PERFORM finance.fn_journal_move('escrows', r.id, r.currency, 'escrow_liability', 'fee_revenue', v_fee);
    PERFORM finance.fn_request_fee_tax('escrow', r.id, v_fee, r.currency, r.payee_type::text, r.payee_id);
    IF v_payout > 0 THEN
        IF r.payee_type = 'team'::assignment_type THEN
            PERFORM finance.fn_split_team_payout(r.id, r.payee_id, v_payout, r.currency, 'escrow_release');
        ELSE
            v_wallet := finance.fn_person_wallet_type(r.payee_id);
            PERFORM finance.fn_ensure_wallet(v_wallet, r.payee_id, r.currency);
            PERFORM finance.fn_wallet_credit_pending(r.payee_id, v_wallet, r.currency, v_payout, 'escrow_release', 'escrows', r.id);
        END IF;
    END IF;
    IF v_refund > 0 THEN
        PERFORM finance.fn_refund_escrow_to_payer(r.id, v_refund, 'escrow_refund');
    END IF;
    RETURN pg_catalog.jsonb_build_object('payee_minor', v_payout, 'fee_minor', v_fee,
        'refund_minor', v_refund + r.client_fee_cents
                        - finance.fn_client_fee_earned(r.client_fee_cents, v_share, r.amount_cents));
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_stamp_escrow_fx(p_conversion_id uuid, p_escrow_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    c finance.fx_conversions;
    v_count integer;
BEGIN
    SELECT * INTO c FROM finance.fx_conversions x WHERE x.id = p_conversion_id AND x.kind = 'purchase';
    IF NOT FOUND OR p_escrow_ids IS NULL OR pg_catalog.cardinality(p_escrow_ids) = 0 THEN
        RETURN 0;
    END IF;
    WITH funded AS (
        SELECT e.id, e.hold_total_cents::numeric AS amount
          FROM finance.escrows e
         WHERE e.id = ANY (p_escrow_ids) AND e.currency = c.to_currency AND e.fx_conversion_id IS NULL
    ), parts AS (
        SELECT f.id, f.amount FROM funded f
        UNION ALL
        SELECT NULL::uuid, GREATEST(c.to_minor - COALESCE((SELECT pg_catalog.sum(f.amount) FROM funded f), 0), 0)
    ), shares AS (
        SELECT p.id,
               pg_catalog.div(c.from_minor::numeric * p.amount, c.to_minor::numeric) AS share,
               pg_catalog.mod(c.from_minor::numeric * p.amount, c.to_minor::numeric) AS remainder
          FROM parts p
    ), ranked AS (
        SELECT s.id, s.share,
               pg_catalog.row_number() OVER (ORDER BY s.remainder DESC, s.id NULLS LAST) AS place,
               c.from_minor - pg_catalog.sum(s.share) OVER () AS shortfall
          FROM shares s
    )
    UPDATE finance.escrows e
       SET fx_conversion_id = c.id,
           fx_source_minor = (r.share + CASE WHEN r.place <= r.shortfall THEN 1 ELSE 0 END)::bigint,
           fx_base = c.rate_base,
           fx_rate = c.mid_rate,
           fx_as_of = c.rate_as_of
      FROM ranked r
     WHERE e.id = r.id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fn_sweep_expired_prepaid_escrows(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'finance', 'projects', 'org', 'comms', 'security', 'auth'
AS $function$
DECLARE
    r record;
    v_escrow record;
    v_count integer := 0;
    v_prepaid integer;
BEGIN
    FOR r IN
        SELECT t.id AS ticket_id, t.title, t.slug AS ticket_slug,
               p.id AS project_id, p.slug AS project_slug,
               COALESCE(p.client_user_id, p.owner_user_id) AS client_person
          FROM finance.escrows e
          JOIN projects.tickets t ON t.id = e.ticket_id
          JOIN projects.projects p ON p.id = t.project_id
         WHERE e.status = 'held' AND e.payee_id IS NULL
           AND e.expires_at IS NOT NULL AND e.expires_at <= p_now
         ORDER BY e.expires_at, e.id
         LIMIT GREATEST(COALESCE(p_limit, 200), 1)
           FOR UPDATE OF t SKIP LOCKED
    LOOP
        SELECT e.id, e.amount_cents, e.hold_total_cents, e.currency, e.project_stage_id, e.expires_at
          INTO v_escrow
          FROM finance.escrows e
         WHERE e.ticket_id = r.ticket_id AND e.status = 'held' AND e.revision_id IS NULL
           AND e.payee_id IS NULL AND e.expires_at IS NOT NULL AND e.expires_at <= p_now
           FOR UPDATE;
        CONTINUE WHEN NOT FOUND;
        CONTINUE WHEN EXISTS (
            SELECT 1 FROM projects.tickets t
             WHERE t.id = r.ticket_id AND (t.current_assignee_id IS NOT NULL OR t.claimed_at IS NOT NULL)
        );

        PERFORM finance.fn_refund_ticket_escrow(r.ticket_id);
        CONTINUE WHEN NOT EXISTS (SELECT 1 FROM finance.escrows WHERE id = v_escrow.id AND status = 'refunded');
        v_count := v_count + 1;
        v_prepaid := finance.fn_refund_ticket_reservations(r.ticket_id, NULL, 'prepaid_ttl_expired');

        INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, changes)
        VALUES (r.ticket_id, r.client_person, 'prepaid_ttl_expired',
                jsonb_build_object('escrow_id', v_escrow.id, 'stage_id', v_escrow.project_stage_id,
                                   'amount_minor', v_escrow.amount_cents, 'currency', v_escrow.currency,
                                   'expired_at', v_escrow.expires_at, 'prepaid_stages_refunded', v_prepaid));

        PERFORM comms.fn_notify(
            r.client_person, 'escrow.refunded', 'Prepaid escrow returned',
            format(CASE WHEN v_prepaid > 0
                        THEN 'Nobody claimed "%s" in time, so its escrow and the later stages you prepaid are back in your wallet. Fund it again whenever you''re ready.'
                        ELSE 'Nobody claimed "%s" in time, so its escrow is back in your wallet. Fund it again whenever you''re ready.' END,
                   r.title),
            'projects.tickets', r.ticket_id,
            jsonb_build_object('escrow_id', v_escrow.id, 'amount_minor', v_escrow.hold_total_cents,
                               'currency', v_escrow.currency, 'reason', 'prepaid_ttl_expired'),
            NULL, 'project', r.project_id, NULL,
            '/projects/' || r.project_slug || '/board?tkv=' || r.ticket_slug
        );
    END LOOP;

    RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION finance.fund_with_conversion(p_fx_quote_id uuid, p_project_id uuid, p_stage_id uuid, p_ticket_id uuid DEFAULT NULL::uuid, p_revision_id uuid DEFAULT NULL::uuid, p_legal jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_ref_table text := CASE WHEN p_revision_id IS NOT NULL THEN 'revisions'
                             WHEN p_ticket_id IS NOT NULL THEN 'tickets'
                             ELSE 'project_stages' END;
    v_ref_id uuid := COALESCE(p_revision_id, p_ticket_id, p_stage_id);
    q finance.fx_quotes;
    v_payer uuid;
    v_person uuid;
    v_currency text;
    v_need bigint;
    v_source finance.wallets;
    c finance.fx_conversions;
    v_result jsonb;
    v_escrows uuid[];
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to pay' USING ERRCODE = '42501';
    END IF;
    IF p_project_id IS NULL OR p_stage_id IS NULL THEN
        RAISE EXCEPTION 'stageId: choose the stage to fund' USING ERRCODE = '22023';
    END IF;
    IF p_ticket_id IS NOT NULL AND p_revision_id IS NOT NULL THEN
        RAISE EXCEPTION 'ticketId: a revision is paid for on its own, not with a ticket' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO q FROM finance.fx_quotes x WHERE x.id = p_fx_quote_id;
    IF NOT FOUND OR q.created_by IS DISTINCT FROM v_uid OR q.purpose <> 'funding'
       OR q.ref_table IS DISTINCT FROM v_ref_table OR q.ref_id IS DISTINCT FROM v_ref_id THEN
        RAISE EXCEPTION 'fxQuoteId: that exchange-rate quote is not for this funding' USING ERRCODE = '22023';
    END IF;
    IF NOT projects.fn_can_fund_project(p_project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this'
            USING ERRCODE = 'PK403';
    END IF;
    SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id), pg_catalog.upper(COALESCE(p.currency, 'USD'))
      INTO v_payer, v_person, v_currency
      FROM projects.projects p WHERE p.id = p_project_id;
    IF COALESCE(v_payer, v_person) IS DISTINCT FROM q.owner_id OR q.to_currency <> v_currency THEN
        RAISE EXCEPTION 'fxQuoteId: that exchange-rate quote is not for this project''s payer and currency'
            USING ERRCODE = '22023';
    END IF;

    IF p_revision_id IS NOT NULL THEN
        SELECT rv.price_cents + finance.fn_client_fee_minor(rv.price_cents, v_currency) INTO v_need
          FROM projects.stage_revision_requests rv
          JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
         WHERE rv.id = p_revision_id AND ps.id = p_stage_id AND ps.project_id = p_project_id;
    ELSIF p_ticket_id IS NOT NULL THEN
        -- The whole hold: the price there, its deadline bonus and the service fee.
        SELECT projects.fn_ticket_stage_hold(tk.id, ps.id,
                   projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ps)) INTO v_need
          FROM projects.tickets tk
          JOIN projects.project_stages ps ON ps.id = projects.fn_ticket_funding_stage(tk.id)
         WHERE tk.id = p_ticket_id AND tk.project_id = p_project_id AND ps.id = p_stage_id;
    ELSE
        v_need := (projects.fn_stage_funding_need(p_stage_id) ->> 'amount_cents')::bigint;
    END IF;
    IF v_need IS NULL OR v_need <> q.to_minor THEN
        RAISE EXCEPTION 'expectedAmountMinor: the amount to fund changed — review it and try again' USING ERRCODE = 'PC409';
    END IF;

    SELECT * INTO v_source FROM finance.wallets w
     WHERE w.owner_id = q.owner_id AND w.currency = q.from_currency
       AND w.owner_type = finance.fn_escrow_payer_wallet_type(v_payer, CASE WHEN v_payer IS NULL THEN v_person END);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Your wallet holds no %', q.from_currency USING ERRCODE = 'PF402';
    END IF;
    PERFORM finance.fn_assert_business_spend(v_source.id, v_uid, q.from_minor, v_ref_table, v_ref_id);
    c := finance.fn_execute_fx_quote(q.id, v_source.id, v_ref_table, v_ref_id, false);
    PERFORM finance.fn_carry_spend_cover(v_source.id, c.to_wallet_id, c.to_minor);

    IF p_revision_id IS NOT NULL THEN
        v_result := projects.fund_paid_revision(p_revision_id);
        v_escrows := ARRAY[(v_result ->> 'escrow_id')::uuid];
    ELSIF p_ticket_id IS NOT NULL THEN
        v_result := projects.fund_ticket(p_project_id, p_ticket_id);
        v_escrows := ARRAY[(v_result ->> 'escrow_id')::uuid];
    ELSE
        -- The quote's figure again, now that fund_stage has locked the tickets it holds (FCA N8).
        v_result := projects.fund_stage(p_project_id, p_stage_id, q.to_minor);
        SELECT COALESCE(pg_catalog.array_agg(e.id ORDER BY e.id), '{}') INTO v_escrows
          FROM finance.escrows e
         WHERE e.project_stage_id = p_stage_id AND e.status = 'held'
           AND e.created_at = pg_catalog.now() AND e.fx_conversion_id IS NULL;
    END IF;
    PERFORM finance.fn_stamp_escrow_fx(c.id, v_escrows);
    PERFORM finance.fn_close_spend_cover(c.to_wallet_id);
    PERFORM org.fn_require_legal_acceptance('escrow-terms', p_legal);
    RETURN COALESCE(v_result, '{}'::jsonb) || pg_catalog.jsonb_build_object(
        'fx_conversion_id', c.id, 'charge_minor', c.from_minor, 'charge_currency', c.from_currency);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.get_dispute(p_dispute_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_d finance.disputes;
    v_e finance.escrows;
    v_l finance.order_lines;
    v_ctx record;
    v_role text;
    v_live boolean;
    v_escrows uuid[];
    v_ticket_minor bigint;
BEGIN
    SELECT * INTO v_d FROM finance.disputes WHERE id = p_dispute_id;
    IF NOT FOUND OR v_uid IS NULL THEN
        RETURN NULL;
    END IF;
    v_role := finance.fn_dispute_party(v_d.id, v_uid);
    IF v_role IS NULL AND security.is_admin() THEN
        v_role := 'operator';
    END IF;
    IF v_role IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT * INTO v_e FROM finance.escrows WHERE id = v_d.escrow_id;
    SELECT * INTO v_l FROM finance.order_lines WHERE id = v_d.order_line_id;
    SELECT * INTO v_ctx FROM finance.fn_dispute_context(v_d.id);
    v_live := v_d.status IN ('open', 'awaiting_response', 'under_review');
    IF v_d.subject_kind = 'ticket_escrow' THEN
        v_escrows := finance.fn_ticket_dispute_escrows(v_d.id);
        SELECT pg_catalog.sum(e.amount_cents)::bigint INTO v_ticket_minor FROM finance.escrows e WHERE e.id = ANY (v_escrows);
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'id', v_d.id,
        'kind', CASE WHEN v_d.subject_kind = 'order_line' THEN 'product'
                     WHEN v_d.subject_kind = 'ticket_escrow' THEN 'ticket'
                     WHEN v_d.session_event_id IS NOT NULL THEN 'no_show' ELSE 'general' END,
        'status', v_d.status,
        'role', v_role,
        'reason', v_d.reason,
        'opened_at', v_d.created_at,
        'respond_by', v_d.respond_by,
        'responded_at', v_d.responded_at,
        'escalated_at', v_d.escalated_at,
        'review_by', v_d.review_by,
        'resolved_at', v_d.resolved_at,
        'resolution_notes', v_d.resolution_notes,
        'resolved_by_operator', v_d.resolved_by IS NOT NULL,
        'payee_share_bp', v_d.payee_share_bp,
        'settlement', v_d.settlement,
        'audit', v_d.audit,
        'room', CASE WHEN v_role = 'operator' THEN (
            SELECT pg_catalog.jsonb_build_object(
                       'guarded', r.guarded, 'unmatched', scheduling.fn_room_unmatched(r.id))
              FROM scheduling.rooms r
             WHERE r.session_event_id = v_d.session_event_id
        ) END,
        -- What is at stake: a ticket case's contested escrows, the escrow, or the product line less its promo.
        'amount_minor', COALESCE(v_ticket_minor, v_e.amount_cents,
            GREATEST(v_l.line_total_minor - v_l.promo_discount_minor, 0)),
        'currency', COALESCE(v_e.currency, v_l.currency),
        'project', CASE WHEN v_ctx.project_id IS NOT NULL THEN
            pg_catalog.jsonb_build_object('id', v_ctx.project_id, 'slug', v_ctx.project_slug) END,
        'purchase', CASE WHEN v_l.id IS NOT NULL THEN
            pg_catalog.jsonb_build_object('line_id', v_l.id, 'title', v_l.title) END,
        -- A ticket case (PROJECTS EX2): the ticket and stage, which side raised it, and whether its
        -- money is still held or was already released into the pending window (frozen there).
        'ticket', CASE WHEN v_d.subject_kind = 'ticket_escrow' THEN (
            SELECT pg_catalog.jsonb_build_object('id', tk.id, 'slug', tk.slug, 'title', tk.title,
                       'stage_id', ps.id, 'stage_name', ps.name, 'claimant_side', v_d.claimant_side,
                       'window', CASE WHEN EXISTS (SELECT 1 FROM finance.pending_releases pr
                                                    WHERE pr.hold_dispute_id = v_d.id) THEN 'pending' ELSE 'held' END,
                       -- What an offer's preview needs to mirror fn_dispute_offer_split: the payer's
                       -- commission terms, and each contested escrow's price, service fee and, once it
                       -- is released, the commission charged. `position_minor` is where this client and
                       -- this seller stand, which only the two of them and an operator read here.
                       'fee_terms', finance.fn_fee_terms(v_e.payer_business_id, v_e.payer_user_id, v_e.currency),
                       'escrows', (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                              'amount_minor', x.amount_cents,
                                              'client_fee_minor', x.client_fee_cents,
                                              'position_minor', CASE WHEN x.status = 'held'
                                                  THEN finance.fn_fee_position(COALESCE(x.payer_business_id, x.payer_user_id), x.payee_id, x.currency)
                                                  ELSE x.fee_position_minor END,
                                              'charged_fee_minor', CASE WHEN x.status = 'held' THEN NULL ELSE x.platform_fee_cents END
                                          ) ORDER BY x.id), '[]'::jsonb)
                                     FROM finance.escrows x WHERE x.id = ANY (v_escrows)))
              FROM projects.tickets tk
              JOIN projects.project_stages ps ON ps.id = v_d.stage_id
             WHERE tk.id = v_d.ticket_id
        ) END,
        -- Phase 1's offers, oldest first, each with what it would move; the newest is the standing one,
        -- and only the other side may accept it.
        'offers', CASE WHEN v_d.subject_kind = 'ticket_escrow' THEN COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'id', o.id, 'party', o.party, 'payee_share_bp', o.payee_share_bp, 'note', o.note,
                       'created_at', o.created_at, 'accepted_at', o.accepted_at, 'mine', o.proposed_by = v_uid,
                       'standing', o.rn = 1 AND o.accepted_at IS NULL AND v_live,
                       'can_accept', o.rn = 1 AND o.accepted_at IS NULL AND v_live
                                     AND v_role IN ('claimant', 'respondent') AND v_role <> o.party,
                       'payee_minor', sp.payee_minor, 'fee_minor', sp.fee_minor, 'refund_minor', sp.refund_minor
                   ) ORDER BY o.created_at, o.id)
              FROM (SELECT x.*, pg_catalog.row_number() OVER (ORDER BY x.created_at DESC, x.id DESC) AS rn
                      FROM finance.dispute_offers x WHERE x.dispute_id = v_d.id) o
              CROSS JOIN LATERAL finance.fn_dispute_offer_split(v_escrows, o.payee_share_bp) sp
        ), '[]'::jsonb) END,
        'sitting', (
            SELECT pg_catalog.jsonb_build_object('id', se.id, 'slug', se.slug, 'title', se.title,
                       'starts_at', se.start_time, 'ends_at', se.end_time)
              FROM projects.session_events se WHERE se.id = v_d.session_event_id
        ),
        'messages', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'id', m.id, 'party', m.party, 'body', m.body, 'created_at', m.created_at,
                'mine', m.sender_user_id = v_uid,
                'files', COALESCE((
                    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                        'id', i.id, 'name', i.display_name, 'mime_type', i.mime_type, 'size_bytes', i.size_bytes
                    ) ORDER BY ev.created_at, i.id)
                      FROM finance.dispute_evidence ev
                      JOIN files.items i ON i.id = ev.file_id
                     WHERE ev.message_id = m.id
                ), '[]'::jsonb)
            ) ORDER BY m.created_at, m.id)
              FROM finance.dispute_messages m WHERE m.dispute_id = v_d.id
        ), '[]'::jsonb),
        -- The custom quote the disputed engagement was bought on (Decision #522): its terms and hash
        -- as both parties agreed them, whether they still hash to that, and when they were accepted and
        -- paid for. NULL when the engagement was not bought on a quote.
        'agreed_terms', (
            SELECT pg_catalog.jsonb_build_object(
                'offer_id', o.id,
                'terms', marketplace.fn_quote_terms(o),
                'terms_hash', o.terms_hash,
                'terms_intact', marketplace.fn_quote_hash(marketplace.fn_quote_terms(o)) = o.terms_hash,
                'accepted_at', (SELECT e.created_at FROM marketplace.quote_events e
                                 WHERE e.quote_offer_id = o.id AND e.kind = 'offer_accepted'
                                 ORDER BY e.created_at LIMIT 1),
                'paid_at', (SELECT e.created_at FROM marketplace.quote_events e
                             WHERE e.quote_offer_id = o.id AND e.kind = 'paid'
                             ORDER BY e.created_at LIMIT 1)
            )
              FROM finance.order_lines ol
              JOIN marketplace.quote_offers o ON o.id = ol.quote_offer_id
             WHERE ol.escrow_id = v_e.id OR (v_ctx.project_id IS NOT NULL AND ol.project_id = v_ctx.project_id)
             ORDER BY ol.created_at
             LIMIT 1
        ),
        'can_respond', v_live AND v_role IN ('claimant', 'respondent'),
        'can_escalate', v_d.status = 'awaiting_response' AND v_role IN ('claimant', 'respondent'),
        -- The Evidence Vault (PROJECTS EX3): its state and hash; the manifest is finance.get_dispute_vault's.
        'vault', (SELECT pg_catalog.jsonb_build_object('status', v.status, 'sha256', v.sha256,
                                                       'created_at', v.created_at)
                    FROM finance.dispute_vaults v WHERE v.dispute_id = v_d.id),
        'can_offer', v_live AND v_d.subject_kind = 'ticket_escrow' AND v_d.status <> 'open'
                     AND v_role IN ('claimant', 'respondent'),
        'can_resolve', v_live AND v_role = 'operator'
    );
END;
$function$;

CREATE OR REPLACE FUNCTION finance.get_seller_commission(p_subject_type text, p_subject_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_level smallint;
    v_next integer;
    v_since timestamptz := pg_catalog.now() - interval '1 year';
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION 'Sign in to see your commission' USING ERRCODE = '42501';
    END IF;
    IF p_subject_type IS NULL OR p_subject_type NOT IN ('user', 'freelancer', 'team') OR p_subject_id IS NULL THEN
        RAISE EXCEPTION 'A marketplace commission is paid by a person or a team that sells'
            USING ERRCODE = '22023';
    END IF;
    IF NOT finance.fn_owner_visible (p_subject_type, p_subject_id) THEN
        RAISE EXCEPTION 'Only the seller can see what their sales paid' USING ERRCODE = '42501';
    END IF;

    v_level := finance.fn_subject_standing_level (p_subject_type, p_subject_id);
    SELECT t.marketplace_commission_bp INTO v_next
      FROM finance.standing_commission_tiers t
     WHERE t.level = v_level + 1
       AND t.marketplace_commission_bp < finance.fn_effective_commission_bp (p_subject_type, p_subject_id);

    RETURN pg_catalog.jsonb_build_object(
        'commission_bp', finance.fn_effective_commission_bp (p_subject_type, p_subject_id),
        'level', v_level,
        'next_commission_bp', v_next,
        'since', v_since,
        'currencies', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'currency', s.currency,
                       'lines', s.lines,
                       'paid_minor', s.paid_minor,
                       'fee_minor', s.fee_minor,
                       'at_next_minor', s.at_next_minor
                   ) ORDER BY s.currency)
              FROM (
                SELECT ol.currency,
                       pg_catalog.count(*) AS lines,
                       pg_catalog.sum(GREATEST(ol.line_total_minor - CASE WHEN ol.promo_funded_by = 'platform' THEN 0 ELSE ol.promo_discount_minor END, 0)) AS paid_minor,
                       pg_catalog.sum(ol.platform_fee_minor) AS fee_minor,
                       CASE WHEN v_next IS NOT NULL THEN pg_catalog.sum(
                           (GREATEST(ol.line_total_minor - CASE WHEN ol.promo_funded_by = 'platform' THEN 0 ELSE ol.promo_discount_minor END, 0) * v_next) / 10000)
                       END AS at_next_minor
                  FROM finance.order_lines ol
                  JOIN finance.orders o ON o.id = ol.order_id
                  JOIN catalogue.products p ON p.id = ol.item_id
                 WHERE ol.item_type = 'digital_product'
                   AND ol.platform_fee_bp IS NOT NULL
                   AND ol.created_at >= v_since
                   AND o.status NOT IN ('refunded', 'cancelled')
                   AND CASE WHEN p_subject_type = 'team'
                            THEN p.owner_team_id = p_subject_id
                            ELSE p.owner_team_id IS NULL AND p.owner_user_id = p_subject_id
                       END
                 GROUP BY ol.currency
              ) s
        ), '[]'::jsonb)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION finance.place_wallet_order(p_basket_id uuid, p_item_ids uuid[], p_currency text, p_units jsonb, p_promo_code text, p_idempotency_key text, p_expected_minor bigint, p_fx_quote_id uuid DEFAULT NULL::uuid, p_tax_calculation_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'finance', 'catalogue', 'org', 'security', 'public'
AS $function$
DECLARE
    v_quote finance.fx_quotes;
    v_source finance.wallets;
    v_conv finance.fx_conversions;
    v_fee_bp integer;
    v_line_bp integer;
    v_uid uuid := auth.uid();
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_wanted uuid[];
    v_basket finance.baskets;
    v_existing finance.orders;
    v_wallet finance.wallets;
    v_promo finance.promo_codes;
    v_order_id uuid := gen_random_uuid();
    v_reference text;
    v_subtotal bigint := 0;
    v_creator bigint := 0;
    v_promo_minor bigint := 0;
    v_net bigint;
    -- Tax (Decision #490): the server's calculation the order is placed on, its tax, and net + tax.
    v_calc finance.tax_calculations;
    v_tax bigint := 0;
    v_total bigint;
    v_fee_total bigint := 0;
    v_promo_platform bigint := 0;
    v_journal uuid;
    v_remaining_promo bigint;
    v_eligible_base bigint;
    v_covered uuid[] := '{}';
    v_covered_left integer := 0;
    v_funder text;
    v_line record;
    v_lines jsonb := '[]'::jsonb;
    v_count integer;
    v_i integer := 0;
    v_share bigint;
    v_paid bigint;
    v_fee bigint;
    v_seller_type text;
    v_seller_id uuid;
    v_grant catalogue.sale_requests;
    v_royalty bigint;
    v_royalty_type text;
    v_royalty_id uuid;
    v_manifest jsonb;
    v_escrow_total bigint := 0;
    -- The client's service fee: this line's, the order's, and what the account's escrows opened in this
    -- transaction came to before the lines were settled (the order's own are the difference).
    v_line_fee bigint := 0;
    v_client_fee bigint := 0;
    v_held_before bigint;
    v_rev record;
    v_seat record;
    v_seat_unit bigint;
    v_order_line uuid;
    v_sess record;
    v_call_cs record;
    v_call_fee record;
    v_call_host uuid;
    v_sess_count integer;
    v_sess_unit bigint;
    v_booking jsonb;
    v_funded jsonb;
    v_scoped record;
    v_scoped_price bigint;
    v_scoped_bonus bigint;
    v_target date;
    v_bought jsonb;
    v_offer marketplace.quote_offers;
    v_request marketplace.quote_requests;
    v_offer_terms jsonb;
    v_version_id uuid;
    v_version_manifest jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to pay' USING ERRCODE = '42501';
    END IF;
    PERFORM org.fn_assert_adult(v_uid);
    IF p_idempotency_key IS NULL OR pg_catalog.length(p_idempotency_key) < 8 OR pg_catalog.length(p_idempotency_key) > 120 THEN
        RAISE EXCEPTION 'A payment attempt needs a key between 8 and 120 characters' USING ERRCODE = '22023';
    END IF;

    -- A repeated attempt answers with the order it already placed rather than charging again.
    SELECT * INTO v_existing FROM finance.orders WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
        IF NOT finance.fn_owner_visible (v_existing.owner_type, v_existing.owner_id) THEN
            RAISE EXCEPTION 'That payment key belongs to another account' USING ERRCODE = '42501';
        END IF;
        SELECT * INTO v_conv FROM finance.fx_conversions WHERE id = v_existing.fx_conversion_id;
        RETURN pg_catalog.jsonb_build_object(
            'order_id', v_existing.id, 'reference', v_existing.reference, 'status', v_existing.status,
            'charged_minor', v_existing.charged_minor, 'currency', v_existing.currency, 'replayed', true,
            'fx_conversion_id', v_existing.fx_conversion_id,
            'charge_minor', COALESCE(v_conv.from_minor, v_existing.charged_minor),
            'charge_currency', COALESCE(v_conv.from_currency::text, v_existing.currency)
        );
    END IF;

    SELECT * INTO v_basket FROM finance.baskets WHERE id = p_basket_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That basket no longer exists' USING ERRCODE = 'PB404';
    END IF;
    -- The same key racing itself: the twin waited on the basket lock above while this order committed,
    -- so it replays now instead of refusing on lines the first attempt already consumed.
    SELECT * INTO v_existing FROM finance.orders WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
        IF NOT finance.fn_owner_visible (v_existing.owner_type, v_existing.owner_id) THEN
            RAISE EXCEPTION 'That payment key belongs to another account' USING ERRCODE = '42501';
        END IF;
        SELECT * INTO v_conv FROM finance.fx_conversions WHERE id = v_existing.fx_conversion_id;
        RETURN pg_catalog.jsonb_build_object(
            'order_id', v_existing.id, 'reference', v_existing.reference, 'status', v_existing.status,
            'charged_minor', v_existing.charged_minor, 'currency', v_existing.currency, 'replayed', true,
            'fx_conversion_id', v_existing.fx_conversion_id,
            'charge_minor', COALESCE(v_conv.from_minor, v_existing.charged_minor),
            'charge_currency', COALESCE(v_conv.from_currency::text, v_existing.currency)
        );
    END IF;
    IF NOT finance.fn_can_manage_basket (v_basket.owner_type, v_basket.owner_id) THEN
        RAISE EXCEPTION 'Only a member who can spend from this account can pay from it'
            USING ERRCODE = '42501';
    END IF;
    -- Buying as the business is its own act (BUSINESSES_AUDIT §4.2, BB2): vault `spend` says whose
    -- money may move, the workspace `purchase` capability says who may buy with it.
    IF v_basket.owner_type = 'business'
        AND NOT security.is_admin ()
        AND NOT org.fn_member_can ('business', v_basket.owner_id, 'purchase') THEN
        RAISE EXCEPTION 'missing_permission: purchase'
            USING ERRCODE = 'PK403',
                  HINT = 'Ask the business owner or an admin for the "purchase" permission.';
    END IF;
    -- Only a published business buys (BB5); the spend gate asserts it again for every line it counts.
    IF v_basket.owner_type = 'business' THEN
        PERFORM org.fn_assert_business_active (v_basket.owner_id);
    END IF;
    IF finance.fn_kyb_missing (v_basket.owner_type, v_basket.owner_id) THEN
        RAISE EXCEPTION 'Complete business verification (KYB) to pay from this account'
            USING ERRCODE = 'PK403';
    END IF;

    -- The submitted lines, exactly: live, selected, not parked, in this basket. A basket changed in
    -- another tab cannot widen or narrow the charge.
    SELECT pg_catalog.array_agg(DISTINCT x) INTO v_wanted FROM pg_catalog.unnest(p_item_ids) AS x;
    IF v_wanted IS NULL OR pg_catalog.cardinality(v_wanted) = 0 THEN
        RAISE EXCEPTION 'Nothing is selected for checkout' USING ERRCODE = 'PC409';
    END IF;
    SELECT pg_catalog.count(*) INTO v_count
      FROM finance.basket_items bi
     WHERE bi.basket_id = v_basket.id
       AND bi.id = ANY (v_wanted)
       AND bi.removed_at IS NULL
       AND bi.purchased_at IS NULL
       AND bi.is_selected_for_checkout
       AND NOT bi.saved_for_later;
    IF v_count <> pg_catalog.cardinality(v_wanted) THEN
        RAISE EXCEPTION 'Your basket changed while you were paying — review it and try again'
            USING ERRCODE = 'PC409';
    END IF;

    -- Re-price every line from the catalogue as it stands now. The stored snapshot is never charged.
    FOR v_line IN
        SELECT bi.id, bi.item_type, bi.item_id, bi.quantity, bi.discount_amount_minor,
               bi.currency AS line_currency, bi.destination_email, bi.title, bi.position, bi.created_at,
               p.id AS product_id, p.title AS product_title, p.price_cents, p.currency AS product_currency,
               p.owner_user_id, p.owner_team_id, p.licence, p.format::text AS format, p.file_manifest,
               bi.ticket_id, bi.stage_id AS line_stage_id, tk.project_id AS ticket_project_id,
               tk.title AS ticket_title, ts.id AS ticket_stage_id,
               CASE WHEN bi.ticket_id IS NOT NULL THEN projects.fn_ticket_stage_fundable(tk.id, ts.id) END
                   AS ticket_stage_refusal,
               -- What the line is priced at: the price there and its deadline bonus (FBP DB13). The client's
               -- service fee is held beside it.
               projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ts)
                 + projects.fn_ticket_stage_bonus(tk.id, ts.id,
                       projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ts)) AS ticket_price,
               projects.fn_ticket_stage_client_fee(tk.id,
                   projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ts)) AS ticket_client_fee,
               pr.currency AS project_currency, pr.client_business_id,
               COALESCE(pr.client_user_id, pr.owner_user_id) AS project_owner,
               bi.seats, bi.metadata, bi.scheduled_at, bi.timezone
          FROM finance.basket_items bi
          LEFT JOIN catalogue.products p ON p.id = bi.item_id AND bi.item_type = 'digital_product'
          LEFT JOIN projects.tickets tk ON tk.id = bi.ticket_id
          -- The stage a ticket line buys (Decision #430): its own, else where the ticket is funded (#428).
          LEFT JOIN projects.project_stages ts
            ON ts.id = CASE WHEN bi.ticket_id IS NOT NULL
                            THEN COALESCE(bi.stage_id, projects.fn_ticket_funding_stage(tk.id)) END
          LEFT JOIN projects.projects pr ON pr.id = tk.project_id
         WHERE bi.basket_id = v_basket.id AND bi.id = ANY (v_wanted)
         ORDER BY bi.position, bi.created_at, bi.id
    LOOP
        -- A paid revision line (Decision #167): priced from its round's snapshot and paid by the project's
        -- own client, held as escrow on the ticket by projects.fund_paid_revision below.
        IF v_line.item_type = 'paid_revision' THEN
            SELECT rv.status, rv.price_cents, pr.currency AS project_currency, pr.client_business_id,
                   COALESCE(pr.client_user_id, pr.owner_user_id) AS project_owner, ps.name AS stage_name
              INTO v_rev
              FROM projects.stage_revision_requests rv
              JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
              JOIN projects.projects pr ON pr.id = ps.project_id
             WHERE rv.id = v_line.item_id;
            IF NOT FOUND OR v_rev.status <> 'awaiting_payment' THEN
                RAISE EXCEPTION '% is no longer waiting for payment', v_line.title USING ERRCODE = 'PC409';
            END IF;
            IF NOT (
                (v_basket.owner_type = 'business' AND v_rev.client_business_id = v_basket.owner_id)
                OR (v_basket.owner_type IN ('user', 'freelancer') AND v_rev.client_business_id IS NULL
                    AND v_rev.project_owner = v_basket.owner_id)
            ) THEN
                RAISE EXCEPTION 'Pay for % from the account that owns its project', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF pg_catalog.upper(COALESCE(v_rev.project_currency, 'USD')) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(COALESCE(v_rev.project_currency, 'USD')), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_rev.price_cents THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := finance.fn_client_fee_minor(v_rev.price_cents, v_currency);
            v_subtotal := v_subtotal + v_rev.price_cents;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_rev.price_cents + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_rev.price_cents,
                'client_fee', v_line_fee,
                'creator', 0,
                'revision_id', v_line.item_id
            );
            CONTINUE;
        END IF;
        -- A One-Off or a Task (Decision #457): bought by a person for themselves, or by a business
        -- (Decision #751), priced NOW from the listing's own milestones (milestone 1, or every one under
        -- the whole-project prepay), and made a funded engagement below by
        -- marketplace.fn_buy_scoped_service as this buyer — for a business, with the business as the
        -- engagement's paying client. A business basket's line is paid like its other lines: the spend
        -- gate counts the buying member ONCE for the whole charge below (KYB, their envelope, the
        -- threshold), and while an approval bound to the basket is pending the line simply waits in the
        -- basket unpaid — nothing is created or held until the approved charge is paid. A team or an
        -- enterprise does not buy one. Checked here in checkout's own words, so the door's refusals are
        -- a backstop a buyer never reads.
        IF v_line.item_type IN ('one_off_service', 'single_service_task') THEN
            IF v_basket.owner_type NOT IN ('user', 'freelancer', 'business') THEN
                RAISE EXCEPTION '% can only be bought from a personal or business account — switch accounts to buy it', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            -- A line that buys an accepted quote offer (Decision #458; CK7): priced from the offer and
            -- made its one-milestone engagement through the offer's own terms. Any listing the seller
            -- sells may be quoted, so the listing's delivery model is not this line's to match. An offer
            -- is made to a person, so a business basket never pays one (Decision #751 (b)).
            IF v_line.metadata ? 'quoteOfferId' AND v_basket.owner_type NOT IN ('user', 'freelancer') THEN
                RAISE EXCEPTION '% is a custom offer made to you — buy it from your personal account', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF v_line.metadata ? 'quoteOfferId' THEN
                v_offer := NULL;
                v_request := NULL;
                IF v_line.item_type = 'one_off_service'
                   AND (v_line.metadata ->> 'quoteOfferId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
                    SELECT qr.* INTO v_request
                      FROM marketplace.quote_requests qr
                     WHERE qr.id = (SELECT qo.quote_request_id FROM marketplace.quote_offers qo
                                     WHERE qo.id = (v_line.metadata ->> 'quoteOfferId')::uuid)
                     FOR UPDATE;
                    SELECT qo.* INTO v_offer
                      FROM marketplace.quote_offers qo
                     WHERE qo.id = (v_line.metadata ->> 'quoteOfferId')::uuid
                     FOR UPDATE;
                END IF;
                IF v_offer.id IS NULL OR v_request.id IS NULL
                   OR v_basket.owner_type <> 'user' OR v_basket.owner_id IS DISTINCT FROM v_uid
                   OR v_request.requester_user_id IS DISTINCT FROM v_uid
                   OR v_request.blueprint_id IS DISTINCT FROM v_line.item_id
                   OR v_offer.status <> 'accepted' OR v_request.status <> 'accepted'
                   OR v_offer.superseded_by IS NOT NULL THEN
                    RAISE EXCEPTION '% is no longer on offer — remove it from your basket', v_line.title
                        USING ERRCODE = 'PC409';
                END IF;
                IF EXISTS (SELECT 1 FROM finance.basket_items bi
                            WHERE bi.metadata ->> 'quoteOfferId' = v_offer.id::text
                              AND bi.purchased_at IS NOT NULL AND bi.id <> v_line.id) THEN
                    RAISE EXCEPTION '% is already paid for — remove it from your basket', v_line.title
                        USING ERRCODE = 'PC409';
                END IF;
                IF v_offer.expires_at <= pg_catalog.now() THEN
                    RAISE EXCEPTION 'The offer for % has expired — ask the seller for a new quote', v_line.title
                        USING ERRCODE = 'PC409';
                END IF;
                SELECT sb.is_published,
                       sb.freelancer_profile_id = v_uid OR (
                           sb.owner_team_id IS NOT NULL AND EXISTS (
                               SELECT 1 FROM org.team_members tm
                                WHERE tm.team_id = sb.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active')
                       ) AS own
                  INTO v_scoped
                  FROM marketplace.service_blueprints sb
                 WHERE sb.id = v_line.item_id;
                IF NOT FOUND OR NOT v_scoped.is_published THEN
                    RAISE EXCEPTION '% is no longer offered', v_line.title USING ERRCODE = 'PC409';
                END IF;
                IF v_scoped.own THEN
                    RAISE EXCEPTION 'You can''t buy your own service — remove % to pay for the rest', v_line.title
                        USING ERRCODE = 'PU422';
                END IF;
                IF pg_catalog.upper(v_offer.currency) <> v_currency THEN
                    RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_offer.currency), v_currency
                        USING ERRCODE = 'PC409';
                END IF;
                v_offer_terms := marketplace.fn_quote_offer_terms(v_offer.id, v_line.id);
                -- A deadline bonus the buyer added on accepting (Decisions #468 (B), #582 (a) ruled A): the
                -- offer's one milestone holds its floored bonus beside the price, judged against the offer's
                -- target date, so the line charges price + bonus and the hold comes to exactly that.
                v_scoped_bonus := CASE
                    WHEN COALESCE(v_line.metadata ->> 'deadlineBonus', '') = 'true'
                         AND NULLIF(v_offer_terms ->> 'target_date', '') IS NOT NULL
                    THEN projects.fn_deadline_bonus_minor(v_offer.price_cents)
                    ELSE 0 END;
                IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
                   OR (p_units ->> v_line.id::text)::bigint <> v_offer.price_cents + v_scoped_bonus THEN
                    RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                        USING ERRCODE = 'PC409';
                END IF;
                v_line_fee := finance.fn_client_fee_minor(v_offer.price_cents, v_currency);
                v_subtotal := v_subtotal + v_offer.price_cents + v_scoped_bonus;
                v_client_fee := v_client_fee + v_line_fee;
                v_escrow_total := v_escrow_total + v_offer.price_cents + v_scoped_bonus + v_line_fee;
                v_lines := v_lines || pg_catalog.jsonb_build_object(
                    'id', v_line.id,
                    'item_id', v_line.item_id,
                    'item_type', v_line.item_type,
                    'title', v_line.title,
                    'quantity', 1,
                    'gross', v_offer.price_cents + v_scoped_bonus,
                    'client_fee', v_line_fee,
                    'creator', 0,
                    'scoped', true,
                    'brief', v_offer_terms ->> 'brief',
                    'answers', CASE WHEN pg_catalog.jsonb_typeof(v_line.metadata -> 'answers') = 'object'
                                    THEN v_line.metadata -> 'answers' ELSE '{}'::jsonb END,
                    'target_date', (v_offer_terms ->> 'target_date')::date,
                    'whole', true,
                    'terms', v_offer_terms -> 'terms',
                    'quote_offer_id', v_offer.id,
                    'deadline_bonus', v_scoped_bonus > 0
                );
                CONTINUE;
            END IF;
            SELECT sb.is_published, sb.delivery_model::text AS model, pg_catalog.upper(sb.currency) AS currency,
                   sb.freelancer_profile_id = v_uid OR (
                       sb.owner_team_id IS NOT NULL AND EXISTS (
                           SELECT 1 FROM org.team_members tm
                            WHERE tm.team_id = sb.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active')
                   ) AS own
              INTO v_scoped
              FROM marketplace.service_blueprints sb
             WHERE sb.id = v_line.item_id;
            IF NOT FOUND OR NOT v_scoped.is_published
               OR v_scoped.model <> (CASE v_line.item_type WHEN 'one_off_service' THEN 'one_off' ELSE 'direct_deliverable' END) THEN
                RAISE EXCEPTION '% is no longer offered', v_line.title USING ERRCODE = 'PC409';
            END IF;
            IF v_scoped.own THEN
                RAISE EXCEPTION 'You can''t buy your own service — remove % to pay for the rest', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF v_scoped.currency <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', v_scoped.currency, v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF pg_catalog.btrim(COALESCE(v_line.metadata ->> 'requirements', '')) = '' THEN
                RAISE EXCEPTION 'Describe what you need for % before paying — reopen it from its listing', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_target := CASE WHEN COALESCE(v_line.metadata ->> 'targetDate', '') ~ '^\d{4}-\d{2}-\d{2}$'
                             THEN (v_line.metadata ->> 'targetDate')::date END;
            IF v_target IS NOT NULL AND v_target < current_date THEN
                RAISE EXCEPTION 'The target date for % has passed — pick a new one from its listing', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_scoped_price := marketplace.fn_scoped_service_price(
                v_line.item_id, v_line.metadata ->> 'fundingScope' = 'whole_project');
            IF v_scoped_price IS NULL THEN
                RAISE EXCEPTION '% has no price for every stage yet — the provider confirms it before you pay', v_line.title
                    USING ERRCODE = 'PS501';
            END IF;
            -- A deadline bonus the buyer added (Decision #468 (B), FBP DB13b), only beside a target date:
            -- each funded milestone's own floored bonus, the figure its hold will take, so the line
            -- charges price + bonus and fn_buy_scoped_service's holds come to exactly that.
            v_scoped_bonus := CASE
                WHEN v_target IS NOT NULL AND COALESCE(v_line.metadata ->> 'deadlineBonus', '') = 'true'
                THEN COALESCE(marketplace.fn_scoped_service_bonus(
                         v_line.item_id, v_line.metadata ->> 'fundingScope' = 'whole_project'), 0)
                ELSE 0 END;
            v_scoped_price := v_scoped_price + v_scoped_bonus;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_scoped_price THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := COALESCE(marketplace.fn_scoped_service_client_fee(
                v_line.item_id, v_line.metadata ->> 'fundingScope' = 'whole_project'), 0);
            v_subtotal := v_subtotal + v_scoped_price;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_scoped_price + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_scoped_price,
                'client_fee', v_line_fee,
                'creator', 0,
                'scoped', true,
                'brief', v_line.metadata ->> 'requirements',
                'answers', CASE WHEN pg_catalog.jsonb_typeof(v_line.metadata -> 'answers') = 'object'
                                THEN v_line.metadata -> 'answers' ELSE '{}'::jsonb END,
                'target_date', v_target,
                'whole', COALESCE(v_line.metadata ->> 'fundingScope', '') = 'whole_project',
                'deadline_bonus', v_scoped_bonus > 0
            );
            CONTINUE;
        END IF;
        -- A ticket line (Decisions #166, #430): ONE stage of the ticket, priced there NOW and paid by the
        -- project's own client, whose wallet the hold — or, for a later stage, the reservation — debits;
        -- the stage passes projects.fn_ticket_stage_fundable here, and fund_ticket's gates below.
        IF v_line.ticket_id IS NOT NULL THEN
            IF v_line.ticket_project_id IS DISTINCT FROM v_line.item_id
               OR v_line.ticket_stage_refusal IN ('passed', 'not_listed') THEN
                RAISE EXCEPTION '% moved since you added it — review your basket and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_line.ticket_stage_refusal IN ('held', 'prepaid') THEN
                RAISE EXCEPTION '% is already paid for in that stage — remove it from your basket', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_line.ticket_stage_refusal = 'stage_finished' THEN
                RAISE EXCEPTION 'That stage of % has finished — remove it from your basket', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF NOT (
                (v_basket.owner_type = 'business' AND v_line.client_business_id = v_basket.owner_id)
                OR (v_basket.owner_type IN ('user', 'freelancer') AND v_line.client_business_id IS NULL
                    AND v_line.project_owner = v_basket.owner_id)
            ) THEN
                RAISE EXCEPTION 'Pay for % from the account that owns its project', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF pg_catalog.upper(COALESCE(v_line.project_currency, 'USD')) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(COALESCE(v_line.project_currency, 'USD')), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_line.ticket_price IS NULL OR p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_line.ticket_price THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := v_line.ticket_client_fee;
            v_subtotal := v_subtotal + v_line.ticket_price;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_line.ticket_price + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', COALESCE(v_line.ticket_title, v_line.title),
                'quantity', 1,
                'gross', v_line.ticket_price,
                'client_fee', v_line_fee,
                'creator', 0,
                'ticket_id', v_line.ticket_id,
                'stage_id', v_line.ticket_stage_id
            );
            CONTINUE;
        END IF;
        -- A cohort seat (Decision #171): priced from its listing NOW (session price × the held seats;
        -- per hour, SC10 #642, one seat is every sitting of the listing at its own length, each
        -- floored and summed, projects.fn_sittings_price, as the basket prices it), and only against the
        -- buyer's own reservation on that listing's cohort. Its share leaves the wallet as the seat's
        -- escrow hold (projects.fn_confirm_seat below), never as a seller credit.
        IF v_line.item_type = 'course_group_session' THEN
            SELECT h.id AS hold_id, h.seats AS hold_seats, h.user_id, h.status, c.project_stage_id,
                   sb.id AS blueprint_id, sb.currency AS listing_currency,
                   sb.freelancer_profile_id, sb.owner_team_id,
                   COALESCE(sb.session_price_cents, sb.price_cents) AS session_price,
                   sb.pricing_unit, sb.session_plan, sb.session_minutes,
                   GREATEST(COALESCE(sb.session_count, 1), 1) AS session_count
              INTO v_seat
              FROM projects.cohort_seat_holds h
              JOIN projects.cohorts c ON c.id = h.cohort_id
              JOIN projects.projects sp ON sp.id = c.project_id
              JOIN marketplace.service_blueprints sb ON sb.id = sp.source_blueprint_id
             WHERE (v_line.metadata ->> 'holdId') ~ '^[0-9a-fA-F-]{36}$'
               AND h.id = (v_line.metadata ->> 'holdId')::uuid;
            IF NOT FOUND OR v_seat.user_id IS DISTINCT FROM v_uid OR v_seat.status <> 'held'
               OR v_seat.blueprint_id IS DISTINCT FROM v_line.item_id
               OR v_seat.hold_seats IS DISTINCT FROM COALESCE(v_line.seats, 1) THEN
                RAISE EXCEPTION 'Your seat reservation for % is no longer held — reserve the seat again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF (v_seat.freelancer_profile_id = v_uid AND v_seat.owner_team_id IS NULL)
               OR EXISTS (SELECT 1 FROM org.team_members tm
                           WHERE tm.team_id = v_seat.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active') THEN
                RAISE EXCEPTION 'You can''t book a seat on your own listing — remove % to pay for the rest', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF pg_catalog.upper(v_seat.listing_currency) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_seat.listing_currency), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF v_seat.pricing_unit = 'per_hour' AND v_seat.session_minutes IS NULL THEN
                RAISE EXCEPTION '% is priced by the hour but states no session length', v_line.title
                    USING ERRCODE = 'PS501';
            END IF;
            v_seat_unit := CASE WHEN v_seat.pricing_unit = 'per_hour'
                                THEN projects.fn_sittings_price(v_seat.session_price, 'per_hour',
                                         v_seat.session_minutes, v_seat.session_plan, v_seat.session_count)
                                ELSE v_seat.session_price END * v_seat.hold_seats;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_seat_unit THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := finance.fn_client_fee_minor(v_seat_unit, v_currency);
            v_subtotal := v_subtotal + v_seat_unit;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_seat_unit + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_seat_unit,
                'client_fee', v_line_fee,
                'creator', 0,
                'hold_id', v_seat.hold_id,
                'seats', v_seat.hold_seats,
                'seat_stage_id', v_seat.project_stage_id,
                'intake_answers', projects.fn_session_intake_answers(v_seat.blueprint_id, v_line.metadata -> 'answers')
            );
            CONTINUE;
        END IF;
        -- A paid discovery call (Decision #343, ruling C1; SCH-WP6): `item_id` is the host's schedule and
        -- `scheduled_at` the slot. Priced NOW at the rule the call starts in
        -- (scheduling.fn_resolved_slot_fee, Decision #408), in that rule's currency, for the host's paid
        -- length; the host must still offer paid calls and the slot must lie ahead. Its share leaves the
        -- wallet as ONE escrow hold on the host's Consultations engagement (projects.fn_book_consultation
        -- below, which also runs the request gate and the host's payout-ready check), never as a seller
        -- credit. It converts nothing of its own: the order is in the call's currency, and a buyer paying
        -- from another currency converts at the order (p_fx_quote_id), as for every line.
        IF v_line.item_type = 'discovery_call' THEN
            SELECT cs.paid_enabled, cs.paid_duration_minutes INTO v_call_cs
              FROM scheduling.call_settings cs
             WHERE cs.schedule_id = v_line.item_id;
            IF NOT FOUND OR NOT v_call_cs.paid_enabled THEN
                RAISE EXCEPTION '% is no longer offered', v_line.title USING ERRCODE = 'PC409';
            END IF;
            IF v_line.scheduled_at IS NULL OR v_line.scheduled_at <= pg_catalog.now() THEN
                RAISE EXCEPTION 'Pick a new time for % — the one you chose has passed', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_call_host := scheduling.fn_schedule_host(v_line.item_id);
            IF v_call_host = v_uid THEN
                RAISE EXCEPTION 'You can''t book a call with yourself — remove % to pay for the rest', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            SELECT f.fee_amount_minor, f.fee_currency INTO v_call_fee
              FROM scheduling.fn_resolved_slot_fee(v_line.item_id, v_line.scheduled_at) f;
            IF v_call_fee.fee_amount_minor IS NULL OR v_call_fee.fee_amount_minor <= 0 THEN
                RAISE EXCEPTION '% has no price to hold in escrow', v_line.title USING ERRCODE = 'PS501';
            END IF;
            IF pg_catalog.upper(v_call_fee.fee_currency) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_call_fee.fee_currency), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_call_fee.fee_amount_minor THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := finance.fn_client_fee_minor(v_call_fee.fee_amount_minor, v_currency);
            v_subtotal := v_subtotal + v_call_fee.fee_amount_minor;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_call_fee.fee_amount_minor + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_call_fee.fee_amount_minor,
                'client_fee', v_line_fee,
                'creator', 0,
                'call_fee', v_call_fee.fee_amount_minor,
                'scheduled_at', v_line.scheduled_at,
                'ends_at', v_line.scheduled_at + pg_catalog.make_interval(mins => v_call_cs.paid_duration_minutes),
                'timezone', v_line.timezone,
                'duration_minutes', v_call_cs.paid_duration_minutes,
                'agenda', v_line.metadata ->> 'agenda',
                'provider_slug', v_line.metadata ->> 'providerSlug',
                'service_blueprint_id', v_line.metadata ->> 'serviceBlueprintId'
            );
            CONTINUE;
        END IF;
        -- A 1-1 session or a set-session block (Decision #211): priced from its listing NOW — the session
        -- price, times the listing's session_count for a block; per hour (SC10, #642), each
        -- sitting at its own length, floored, then summed (projects.fn_sittings_price: exactly what
        -- fn_book_session_slot holds, sitting by sitting) — for the time the buyer picked, which must
        -- still lie ahead. Its share leaves the wallet as one escrow hold PER SITTING
        -- (projects.fn_book_session_slot below), never as a seller credit.
        IF v_line.item_type IN ('service_session', 'set_session') THEN
            SELECT sb.id, sb.currency AS listing_currency, sb.is_published,
                   sb.delivery_model::text AS model, sb.freelancer_profile_id, sb.owner_team_id,
                   sb.session_minutes, sb.pricing_unit, sb.session_plan,
                   COALESCE(sb.session_price_cents, sb.price_cents) AS session_price,
                   GREATEST(COALESCE(sb.session_count, 1), 1) AS session_count
              INTO v_sess
              FROM marketplace.service_blueprints sb
             WHERE sb.id = v_line.item_id;
            IF NOT FOUND OR NOT v_sess.is_published OR v_sess.model <> 'session' THEN
                RAISE EXCEPTION '% is no longer offered', v_line.title USING ERRCODE = 'PC409';
            END IF;
            IF v_sess.session_price IS NULL OR v_sess.session_price <= 0 THEN
                RAISE EXCEPTION '% has no price to hold in escrow', v_line.title USING ERRCODE = 'PS501';
            END IF;
            IF v_line.scheduled_at IS NULL OR v_line.scheduled_at <= pg_catalog.now() THEN
                RAISE EXCEPTION 'Pick a new time for % — the one you chose has passed', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            IF (v_sess.freelancer_profile_id = v_uid AND v_sess.owner_team_id IS NULL)
               OR EXISTS (SELECT 1 FROM org.team_members tm
                           WHERE tm.team_id = v_sess.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active') THEN
                RAISE EXCEPTION 'You can''t book your own session — remove % to pay for the rest', v_line.title
                    USING ERRCODE = 'PU422';
            END IF;
            IF pg_catalog.upper(v_sess.listing_currency) <> v_currency THEN
                RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_sess.listing_currency), v_currency
                    USING ERRCODE = 'PC409';
            END IF;
            v_sess_count := CASE WHEN v_line.item_type = 'set_session' THEN v_sess.session_count ELSE 1 END;
            IF v_sess.pricing_unit = 'per_hour' AND v_sess.session_minutes IS NULL THEN
                RAISE EXCEPTION '% is priced by the hour but states no session length', v_line.title
                    USING ERRCODE = 'PS501';
            END IF;
            v_sess_unit := CASE WHEN v_sess.pricing_unit = 'per_hour'
                                THEN projects.fn_sittings_price(v_sess.session_price, 'per_hour',
                                         v_sess.session_minutes, v_sess.session_plan, v_sess_count)
                                ELSE v_sess.session_price * v_sess_count END;
            IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
               OR (p_units ->> v_line.id::text)::bigint <> v_sess_unit THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                    USING ERRCODE = 'PC409';
            END IF;
            v_line_fee := projects.fn_sittings_client_fee(v_sess.session_price, v_sess.pricing_unit,
                COALESCE(v_sess.session_minutes, 60), v_sess.session_plan, v_sess_count, v_currency);
            v_subtotal := v_subtotal + v_sess_unit;
            v_client_fee := v_client_fee + v_line_fee;
            v_escrow_total := v_escrow_total + v_sess_unit + v_line_fee;
            v_lines := v_lines || pg_catalog.jsonb_build_object(
                'id', v_line.id,
                'item_id', v_line.item_id,
                'item_type', v_line.item_type,
                'title', v_line.title,
                'quantity', 1,
                'gross', v_sess_unit,
                'client_fee', v_line_fee,
                'creator', 0,
                'session_unit', v_sess.session_price,
                'session_count', v_sess_count,
                'scheduled_at', v_line.scheduled_at,
                'timezone', v_line.timezone,
                'duration_minutes', projects.fn_sitting_minutes(v_sess.session_plan, 0,
                                        COALESCE(v_sess.session_minutes, 60)),
                'later_starts', CASE
                    WHEN v_line.item_type = 'set_session'
                         AND pg_catalog.jsonb_typeof(v_line.metadata -> 'laterStarts') = 'array'
                    THEN (SELECT COALESCE(pg_catalog.jsonb_agg(x ORDER BY n), '[]'::jsonb)
                            FROM pg_catalog.jsonb_array_elements(v_line.metadata -> 'laterStarts') WITH ORDINALITY AS t (x, n)
                           WHERE pg_catalog.jsonb_typeof(x) = 'string')
                    ELSE '[]'::jsonb END,
                'intake_answers', projects.fn_session_intake_answers(v_sess.id, v_line.metadata -> 'answers')
            );
            CONTINUE;
        END IF;
        IF v_line.item_type <> 'digital_product' THEN
            RAISE EXCEPTION 'Only digital products can be paid for from the wallet here'
                USING ERRCODE = 'PS501';
        END IF;
        IF v_line.product_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM catalogue.listings l
            WHERE l.product_id = v_line.product_id AND l.status = 'published'
        ) THEN
            RAISE EXCEPTION '% is no longer available', v_line.title USING ERRCODE = 'PC409';
        END IF;
        IF pg_catalog.upper(v_line.product_currency) <> v_currency THEN
            RAISE EXCEPTION 'This order is priced in %, not %', pg_catalog.upper(v_line.product_currency), v_currency
                USING ERRCODE = 'PC409';
        END IF;
        IF v_line.destination_email IS NULL THEN
            RAISE EXCEPTION 'Add the address % should be delivered to', v_line.title
                USING ERRCODE = 'PD422';
        END IF;
        IF (v_line.owner_user_id = v_uid AND v_line.owner_team_id IS NULL)
           OR EXISTS (SELECT 1 FROM org.team_members tm
                       WHERE tm.team_id = v_line.owner_team_id AND tm.user_id = v_uid AND tm.status = 'active') THEN
            RAISE EXCEPTION 'You can''t buy your own listing — remove % to pay for the rest', v_line.title
                USING ERRCODE = 'PU422';
        END IF;
        -- The price the buyer was shown, per line, in the listing's own currency. A listing repriced
        -- between the page and the payment refuses rather than charging a figure nobody saw.
        IF p_units IS NULL OR (p_units ->> v_line.id::text) IS NULL
           OR (p_units ->> v_line.id::text)::bigint <> v_line.price_cents THEN
            RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.title
                USING ERRCODE = 'PC409';
        END IF;

        v_subtotal := v_subtotal + v_line.price_cents * v_line.quantity;
        -- A creator discount is only ever written by a definer (the column is guarded), and it is in
        -- the line's own currency; one in another currency is not applied.
        v_creator := v_creator + CASE
            WHEN pg_catalog.upper(v_line.line_currency) = v_currency
                THEN LEAST(GREATEST(v_line.discount_amount_minor, 0), v_line.price_cents * v_line.quantity)
            ELSE 0
        END;
        v_lines := v_lines || pg_catalog.jsonb_build_object(
            'id', v_line.id,
            'item_id', v_line.item_id,
            'title', COALESCE(v_line.product_title, v_line.title),
            'quantity', v_line.quantity,
            'gross', v_line.price_cents * v_line.quantity,
            'creator', CASE
                WHEN pg_catalog.upper(v_line.line_currency) = v_currency
                    THEN LEAST(GREATEST(v_line.discount_amount_minor, 0), v_line.price_cents * v_line.quantity)
                ELSE 0
            END,
            'owner_user_id', v_line.owner_user_id,
            'owner_team_id', v_line.owner_team_id,
            'licence', v_line.licence,
            'format', v_line.format,
            'manifest', v_line.file_manifest,
            -- The buyer ticked, before Pay, that a file counts as downloaded once delivered in full
            -- (ruling A8, Decision #488): the checkout writes it onto the line as the buyer's own act.
            'terms_accepted', COALESCE(v_line.metadata -> 'deliveryTermsAccepted' = 'true'::jsonb, false)
        );
    END LOOP;

    -- The basket-wide promo the buyer saw APPLIED, re-validated now. None was applied → none is: a code
    -- the page refused applies nothing here either, so a stale code on the basket never blocks a
    -- payment. One was → it must still be the basket's, still valid and still applicable to these
    -- lines, or the payment refuses rather than charging more than the buyer was shown.
    IF NULLIF(pg_catalog.btrim(COALESCE(p_promo_code, '')), '') IS NOT NULL THEN
        -- An escrow is the freelancer's whole price; a promo would be a saving nobody funds.
        IF v_escrow_total > 0 THEN
            RAISE EXCEPTION 'Promo codes don''t apply to project tickets — remove the code to pay for them'
                USING ERRCODE = 'PC409';
        END IF;
        IF pg_catalog.upper(pg_catalog.btrim(p_promo_code))
           IS DISTINCT FROM pg_catalog.upper(pg_catalog.btrim(COALESCE(v_basket.promo_code, ''))) THEN
            RAISE EXCEPTION 'Your promo code changed while you were paying — review the total and try again'
                USING ERRCODE = 'PC409';
        END IF;
        -- FOR UPDATE: a concurrent order on the same code waits here, then reads its committed count.
        SELECT * INTO v_promo FROM finance.promo_codes
         WHERE code = pg_catalog.upper(pg_catalog.btrim(p_promo_code))
         FOR UPDATE;
        IF NOT FOUND
           OR v_promo.deactivated_at IS NOT NULL
           OR (v_promo.starts_at IS NOT NULL AND v_promo.starts_at > pg_catalog.now())
           OR (v_promo.expires_at IS NOT NULL AND v_promo.expires_at <= pg_catalog.now())
        THEN
            RAISE EXCEPTION 'Your promo code is no longer valid — review the total and try again'
                USING ERRCODE = 'PC409';
        END IF;
        -- The lines the code discounts (finance.fn_promo_covers): a seller's code only that seller's
        -- (Decision #485), a platform code every one. Only product lines reach here: a code beside an
        -- escrow line was refused above. The code is valued on those lines alone.
        SELECT COALESCE(pg_catalog.array_agg((l ->> 'id')::uuid), '{}'),
               COALESCE(pg_catalog.sum((l ->> 'gross')::bigint - (l ->> 'creator')::bigint), 0)
          INTO v_covered, v_eligible_base
          FROM pg_catalog.jsonb_array_elements(v_lines) AS l
         WHERE finance.fn_promo_covers (v_promo, (l ->> 'item_id')::uuid);
        v_covered_left := pg_catalog.cardinality(v_covered);
        IF v_promo.kind = 'percent' THEN
            v_promo_minor := (v_eligible_base * v_promo.value_bp + 5000) / 10000;
        ELSIF v_promo.kind = 'flat' AND pg_catalog.upper(v_promo.currency) = v_currency THEN
            v_promo_minor := v_promo.value_minor;
        ELSE
            -- A flat saving is money in one currency; applied to another it would be a conversion the
            -- buyer never saw quoted.
            RAISE EXCEPTION 'That code can''t be applied to items priced in %', v_currency
                USING ERRCODE = 'PC409';
        END IF;
        v_promo_minor := LEAST(GREATEST(v_promo_minor, 0), v_eligible_base);
        IF v_promo_minor > 0 THEN
            -- One account, one redemption by default: counted under the code's row lock, so two of the
            -- account's orders racing for the code are decided one after the other.
            IF v_promo.max_redemptions_per_account IS NOT NULL
               AND finance.fn_promo_uses(v_promo.code, v_basket.owner_type, v_basket.owner_id)
                   >= v_promo.max_redemptions_per_account THEN
                RAISE EXCEPTION 'promo_already_used: You''ve already used this code — remove it to pay the full price'
                    USING ERRCODE = 'PC409';
            END IF;
            UPDATE finance.promo_codes
               SET redemption_count = redemption_count + 1
             WHERE id = v_promo.id
               AND (max_redemptions IS NULL OR redemption_count < max_redemptions);
            IF NOT FOUND THEN
                RAISE EXCEPTION 'promo_exhausted: Your promo code has been used up — remove it to pay the full price'
                    USING ERRCODE = 'PC409';
            END IF;
        END IF;
    END IF;

    v_net := v_subtotal - v_creator - v_promo_minor + v_client_fee;
    -- Tax (Decision #490, CK4): while `tax_collection_enabled` is on, the calculation sent must be the one
    -- the checkout service recorded for THIS basket and account (finance.record_tax_calculation), unused
    -- and unexpired, and the tax comes from that record, never from the caller. Once the lines are
    -- written below, every paid line of a kind the platform collects on must be in it at what the buyer
    -- paid for it (none sent: none may be paid). Switched off, any calculation sent is ignored and no tax
    -- is charged: the order is placed exactly as before.
    IF finance.fn_tax_collection_on() AND p_tax_calculation_ref IS NOT NULL THEN
        SELECT c.* INTO v_calc FROM finance.tax_calculations c
         WHERE c.calculation_ref = p_tax_calculation_ref FOR UPDATE;
        IF NOT FOUND OR v_calc.basket_id IS DISTINCT FROM v_basket.id OR v_calc.owner_id IS DISTINCT FROM v_basket.owner_id
           OR v_calc.owner_type IS DISTINCT FROM v_basket.owner_type OR v_calc.currency IS DISTINCT FROM v_currency
           OR v_calc.order_id IS NOT NULL OR v_calc.expires_at <= pg_catalog.now() THEN
            RAISE EXCEPTION 'price_changed: The tax on this order needs recalculating — review the total and try again'
                USING ERRCODE = 'PC409';
        END IF;
        v_tax := v_calc.tax_minor;
    END IF;
    v_total := v_net + v_tax;
    IF p_expected_minor IS DISTINCT FROM v_total THEN
        RAISE EXCEPTION 'price_changed: The total changed while you were paying — review it and try again'
            USING ERRCODE = 'PC409';
    END IF;

    IF p_fx_quote_id IS NOT NULL THEN
        SELECT * INTO v_quote FROM finance.fx_quotes q WHERE q.id = p_fx_quote_id FOR UPDATE;
        IF NOT FOUND OR v_quote.owner_id IS DISTINCT FROM v_basket.owner_id
           OR NOT (v_quote.owner_type = v_basket.owner_type
                   OR (v_basket.owner_type IN ('user', 'freelancer') AND v_quote.owner_type IN ('user', 'freelancer')))
           OR v_quote.purpose <> 'checkout' OR v_quote.ref_id IS DISTINCT FROM v_basket.id THEN
            RAISE EXCEPTION 'quote_invalid: That exchange-rate quote is not for this order — review the total and try again'
                USING ERRCODE = 'PC409';
        END IF;
        IF v_quote.to_currency <> v_currency OR v_quote.to_minor <> v_total THEN
            RAISE EXCEPTION 'price_changed: The total changed while you were paying — review it and try again'
                USING ERRCODE = 'PC409';
        END IF;
        SELECT w.* INTO v_source
          FROM finance.wallets w
         WHERE w.owner_id = v_basket.owner_id
           AND w.currency = v_quote.from_currency
           AND (w.owner_type = v_basket.owner_type
                OR (v_basket.owner_type IN ('user', 'freelancer') AND w.owner_type IN ('user', 'freelancer')))
         ORDER BY (w.owner_type = v_basket.owner_type) DESC
         LIMIT 1
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Your wallet holds no %', v_quote.from_currency USING ERRCODE = 'PF402';
        END IF;
        IF v_source.balance_cents < v_quote.from_minor THEN
            RAISE EXCEPTION 'Your wallet balance doesn''t cover this order' USING ERRCODE = 'PF402';
        END IF;
        IF v_basket.owner_type = 'business' THEN
            PERFORM finance.fn_assert_business_spend (v_source.id, v_uid, v_quote.from_minor, 'baskets', v_basket.id);
        ELSIF v_basket.owner_type IN ('team', 'enterprise') THEN
            IF COALESCE(v_source.approval_threshold_cents, 0) > 0 AND v_quote.from_minor >= v_source.approval_threshold_cents THEN
                RAISE EXCEPTION 'This purchase needs approval before it can be paid for'
                    USING ERRCODE = 'PA403';
            END IF;
            IF NOT finance.fn_check_spending_limit (v_source.id, v_uid, v_quote.from_minor) THEN
                RAISE EXCEPTION 'This purchase is over your spending limit for this account'
                    USING ERRCODE = 'PA403';
            END IF;
        END IF;
        v_conv := finance.fn_execute_fx_quote(v_quote.id, v_source.id, 'orders', v_order_id,
            EXISTS (SELECT 1 FROM finance.inbound_payments p
                     WHERE p.fx_quote_id = v_quote.id AND p.status IN ('succeeded', 'settled_unapplied')));
        IF v_basket.owner_type = 'business' THEN
            PERFORM finance.fn_carry_spend_cover (v_source.id, v_conv.to_wallet_id, v_conv.to_minor);
        END IF;
        SELECT w.* INTO v_wallet FROM finance.wallets w WHERE w.id = v_conv.to_wallet_id FOR UPDATE;
    ELSE
        -- The paying wallet: the account's wallet in the charge currency. A personal account's wallet may
        -- carry either personal type.
        SELECT w.* INTO v_wallet
          FROM finance.wallets w
         WHERE w.owner_id = v_basket.owner_id
           AND w.currency = v_currency
           AND (w.owner_type = v_basket.owner_type
                OR (v_basket.owner_type IN ('user', 'freelancer') AND w.owner_type IN ('user', 'freelancer')))
         ORDER BY (w.owner_type = v_basket.owner_type) DESC
         LIMIT 1
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Your wallet holds no %', v_currency USING ERRCODE = 'PF402';
        END IF;
        IF v_wallet.balance_cents < v_total THEN
            RAISE EXCEPTION 'Your wallet balance doesn''t cover this order' USING ERRCODE = 'PF402';
        END IF;
        -- A business basket passes the spend gate once for the whole charge (BB3): KYB, the buyer's envelope,
        -- the threshold with the platform fallback, an approval bound to this basket. Its cover lets the
        -- ticket and revision lines below hold without counting the buyer — or anyone — again.
        IF v_basket.owner_type = 'business' THEN
            PERFORM finance.fn_assert_business_spend (v_wallet.id, v_uid, v_total, 'baskets', v_basket.id);
        ELSIF v_basket.owner_type IN ('team', 'enterprise') THEN
            IF COALESCE(v_wallet.approval_threshold_cents, 0) > 0 AND v_total >= v_wallet.approval_threshold_cents THEN
                RAISE EXCEPTION 'This purchase needs approval before it can be paid for'
                    USING ERRCODE = 'PA403';
            END IF;
            IF NOT finance.fn_check_spending_limit (v_wallet.id, v_uid, v_total) THEN
                RAISE EXCEPTION 'This purchase is over your spending limit for this account'
                    USING ERRCODE = 'PA403';
            END IF;
        END IF;
    END IF;

    v_reference := 'PJ-' || pg_catalog.to_char(pg_catalog.now(), 'YYYY') || '-' ||
        pg_catalog.upper(pg_catalog.substr(pg_catalog.md5(v_order_id::text), 1, 6));
    v_fee_bp := COALESCE(finance.fn_effective_platform_fee_bp (v_basket.owner_type, v_basket.owner_id), 0);

    INSERT INTO finance.orders (
        id, reference, status, placed_at, owner_type, owner_id, basket_id, currency, subtotal_minor,
        creator_discount_minor, promo_discount_minor, client_fee_minor, platform_fee_minor, platform_fee_bp,
        platform_fee_mode, tax_minor, processing_contribution_minor, total_minor, charged_minor,
        payment_provider, payment_method_label, idempotency_key, promo_code, fx_conversion_id,
        tax_jurisdiction, tax_calculation_ref, buyer_tax_id
    ) VALUES (
        v_order_id, v_reference, 'confirmed', pg_catalog.now(), v_basket.owner_type, v_basket.owner_id,
        v_basket.id, v_currency, v_subtotal, v_creator, v_promo_minor, v_client_fee, 0, v_fee_bp,
        'seller_deducted', v_tax,
        0, v_total, v_total, 'wallet', 'Projective wallet', p_idempotency_key,
        CASE WHEN v_promo_minor > 0 THEN v_promo.code END, v_conv.id,
        v_calc.jurisdiction, v_calc.calculation_ref, v_calc.buyer_tax_id
    );

    -- The products and the tax are paid here; each escrow line's share, the client's service fee in it,
    -- leaves the wallet as its escrow hold below. The tax is the platform's to remit, never a seller's: it stays out of every credit and
    -- is held as the `tax_payable` term of finance.v_conservation_identity (Decision #490 (B)).
    IF v_total - v_escrow_total > 0 THEN
        PERFORM finance.fn_wallet_debit (v_wallet.owner_id, v_wallet.owner_type, v_currency,
            v_total - v_escrow_total, 'order_payment', 'orders', v_order_id);
    END IF;

    SELECT COALESCE(pg_catalog.sum(e.hold_total_cents), 0) INTO v_held_before
      FROM finance.escrows e
     WHERE (e.payer_business_id = v_basket.owner_id OR e.payer_user_id = v_basket.owner_id)
       AND COALESCE(e.payer_business_id, e.payer_user_id) = v_basket.owner_id
       AND e.created_at = pg_catalog.now() AND e.currency = v_currency;

    -- Each line: its share of the promo (the covered lines only, pro rata by what each costs after
    -- creator discounts, the remainder on the last covered line so the shares sum exactly), its
    -- seller's commission on the sale, and the seller's credit for the rest.
    v_remaining_promo := v_promo_minor;
    FOR v_line IN SELECT value AS l, ordinality AS n FROM pg_catalog.jsonb_array_elements(v_lines) WITH ORDINALITY
    LOOP
        v_i := v_line.n;
        IF v_line.l ? 'revision_id' THEN
            PERFORM projects.fund_paid_revision((v_line.l ->> 'revision_id')::uuid);
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, 'paid_revision', (v_line.l ->> 'item_id')::uuid,
                v_line.l ->> 'title', 'Escrow held', 1, (v_line.l ->> 'gross')::bigint, v_currency,
                'engagement', v_i - 1
            );
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        IF v_line.l ? 'ticket_id' THEN
            v_funded := projects.fund_ticket(
                (v_line.l ->> 'item_id')::uuid, (v_line.l ->> 'ticket_id')::uuid,
                ARRAY[(v_line.l ->> 'stage_id')::uuid]
            );
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, stage_id, ticket_id, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, (v_line.l ->> 'item_type')::finance.purchasable_item_kind,
                (v_line.l ->> 'item_id')::uuid, v_line.l ->> 'title',
                CASE WHEN COALESCE((v_funded ->> 'held')::boolean, true) THEN 'Escrow held' ELSE 'Stage prepaid' END, 1,
                (v_line.l ->> 'gross')::bigint, v_currency, 'engagement',
                (v_line.l ->> 'stage_id')::uuid, (v_line.l ->> 'ticket_id')::uuid, v_i - 1
            );
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        -- A One-Off or a Task: the engagement is created and funded now, in this transaction, so a refused
        -- hold refuses the order and an order never exists without its engagement (Decision #457). A quote
        -- offer's line carries the offer's own terms (CK7); every other line builds from its listing's. A
        -- business basket's engagement has the business as its paying client (Decision #751), so its
        -- hold draws on the business wallet under the cover the basket's count left.
        IF v_line.l ? 'scoped' THEN
            v_bought := marketplace.fn_buy_scoped_service(
                (v_line.l ->> 'item_id')::uuid, v_line.l ->> 'brief', v_line.l -> 'answers',
                (v_line.l ->> 'target_date')::date, (v_line.l ->> 'whole')::boolean,
                'order:' || (v_line.l ->> 'id'),
                v_line.l -> 'terms',
                COALESCE((v_line.l ->> 'deadline_bonus')::boolean, false),
                CASE WHEN v_basket.owner_type = 'business' THEN v_basket.owner_id END
            );
            IF (v_bought ->> 'amount_cents')::bigint
               IS DISTINCT FROM (v_line.l ->> 'gross')::bigint + (v_line.l ->> 'client_fee')::bigint THEN
                RAISE EXCEPTION 'The price of % changed while you were paying — review the total and try again', v_line.l ->> 'title'
                    USING ERRCODE = 'PC409';
            END IF;
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, stage_id, ticket_id, project_id, escrow_id, intake_answers, quote_offer_id, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, (v_line.l ->> 'item_type')::finance.purchasable_item_kind,
                (v_line.l ->> 'item_id')::uuid, v_line.l ->> 'title',
                CASE WHEN v_line.l ? 'quote_offer_id' THEN 'Custom offer · escrow held'
                     WHEN (v_line.l ->> 'whole')::boolean AND pg_catalog.jsonb_array_length(v_bought -> 'stage_ids') > 1
                     THEN 'Every milestone funded' ELSE 'Escrow held' END, 1,
                (v_line.l ->> 'gross')::bigint, v_currency, 'engagement',
                (v_bought -> 'stage_ids' ->> 0)::uuid, (v_bought ->> 'ticket_id')::uuid,
                (v_bought ->> 'project_id')::uuid, (v_bought ->> 'escrow_id')::uuid,
                COALESCE(v_bought -> 'intake_answers', '{}'::jsonb), (v_line.l ->> 'quote_offer_id')::uuid, v_i - 1
            )
            RETURNING id INTO v_order_line;
            -- A custom quote's payment joins its record (Decision #522): the paid event names this line and
            -- the engagement it funded, and posts its card in the pair's conversation.
            IF v_line.l ? 'quote_offer_id' THEN
                PERFORM marketplace.fn_quote_paid(
                    (v_line.l ->> 'quote_offer_id')::uuid, v_order_line,
                    (v_bought ->> 'project_id')::uuid, (v_bought ->> 'escrow_id')::uuid
                );
            END IF;
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        -- A paid discovery call: the order line is its receipt, written first so the seat can name it;
        -- the consultation then names the stage the line fulfils, and the call row points at its sitting.
        IF v_line.l ? 'call_fee' THEN
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, scheduled_at, timezone, duration_minutes, seats, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, 'discovery_call', (v_line.l ->> 'item_id')::uuid,
                v_line.l ->> 'title', 'Paid consultation · escrow held', 1, (v_line.l ->> 'gross')::bigint,
                v_currency, 'session', (v_line.l ->> 'scheduled_at')::timestamptz, v_line.l ->> 'timezone',
                (v_line.l ->> 'duration_minutes')::integer, 1, v_i - 1
            )
            RETURNING id INTO v_order_line;
            v_booking := projects.fn_book_consultation(
                (v_line.l ->> 'item_id')::uuid, v_uid, v_wallet.owner_type, v_wallet.owner_id,
                (v_line.l ->> 'call_fee')::bigint, v_currency,
                (v_line.l ->> 'scheduled_at')::timestamptz, (v_line.l ->> 'ends_at')::timestamptz, v_order_line,
                v_line.l ->> 'agenda', v_line.l ->> 'timezone', v_line.l ->> 'provider_slug',
                NULLIF(v_line.l ->> 'service_blueprint_id', '')::uuid
            );
            UPDATE finance.order_lines SET stage_id = (v_booking ->> 'stage_id')::uuid WHERE id = v_order_line;
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        -- A 1-1 session or block: the order line is its receipt, written first so the seat can name it;
        -- the booking then names the stage the line fulfils.
        IF v_line.l ? 'session_count' THEN
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, scheduled_at, timezone, duration_minutes, seats, intake_answers, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, (v_line.l ->> 'item_type')::finance.purchasable_item_kind,
                (v_line.l ->> 'item_id')::uuid, v_line.l ->> 'title',
                CASE WHEN (v_line.l ->> 'session_count')::integer > 1
                     THEN 'Block booked · escrow held per session' ELSE 'Session booked · escrow held' END,
                1, (v_line.l ->> 'gross')::bigint, v_currency, 'session',
                (v_line.l ->> 'scheduled_at')::timestamptz, v_line.l ->> 'timezone',
                (v_line.l ->> 'duration_minutes')::integer, 1, v_line.l -> 'intake_answers', v_i - 1
            )
            RETURNING id INTO v_order_line;
            v_booking := projects.fn_book_session_slot((v_line.l ->> 'item_id')::uuid, v_uid,
                v_wallet.owner_type, v_wallet.owner_id, (v_line.l ->> 'session_unit')::bigint,
                (v_line.l ->> 'session_count')::integer, v_currency,
                (v_line.l ->> 'scheduled_at')::timestamptz, v_order_line,
                ARRAY(SELECT (s #>> '{}')::timestamptz
                        FROM pg_catalog.jsonb_array_elements(COALESCE(v_line.l -> 'later_starts', '[]'::jsonb))
                             WITH ORDINALITY AS t (s, n)
                       ORDER BY n));
            UPDATE finance.order_lines SET stage_id = (v_booking ->> 'stage_id')::uuid WHERE id = v_order_line;
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        -- A seat: the order line is its receipt, written first so the membership can name it.
        IF v_line.l ? 'hold_id' THEN
            INSERT INTO finance.order_lines (
                order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
                currency, fulfilment, stage_id, seats, intake_answers, position
            ) VALUES (
                v_order_id, (v_line.l ->> 'id')::uuid, 'course_group_session', (v_line.l ->> 'item_id')::uuid,
                v_line.l ->> 'title', 'Seat confirmed · escrow held', 1, (v_line.l ->> 'gross')::bigint,
                v_currency, 'session', (v_line.l ->> 'seat_stage_id')::uuid, (v_line.l ->> 'seats')::integer,
                v_line.l -> 'intake_answers', v_i - 1
            )
            RETURNING id INTO v_order_line;
            PERFORM projects.fn_confirm_seat((v_line.l ->> 'hold_id')::uuid, v_uid, v_wallet.owner_type,
                v_wallet.owner_id, (v_line.l ->> 'gross')::bigint, v_currency, v_order_line);
            UPDATE finance.basket_items
               SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
             WHERE id = (v_line.l ->> 'id')::uuid;
            CONTINUE;
        END IF;
        IF (v_line.l ->> 'id')::uuid = ANY (v_covered) THEN
            v_covered_left := v_covered_left - 1;
            IF v_covered_left = 0 OR v_eligible_base = 0 THEN
                v_share := v_remaining_promo;
            ELSE
                v_share := (v_promo_minor * ((v_line.l ->> 'gross')::bigint - (v_line.l ->> 'creator')::bigint)) / v_eligible_base;
            END IF;
        ELSE
            v_share := 0;
        END IF;
        v_remaining_promo := v_remaining_promo - v_share;
        v_funder := CASE WHEN v_share = 0 THEN NULL WHEN v_promo.issuer_type IS NULL THEN 'platform' ELSE 'seller' END;
        IF v_funder = 'platform' THEN
            v_promo_platform := v_promo_platform + v_share;
        END IF;
        -- The sale the seller is paid on: what the buyer paid, unless the platform funded the share
        -- (#485 (a)), when it is the line before the share and the share is the platform's cost.
        v_paid := (v_line.l ->> 'gross')::bigint - (v_line.l ->> 'creator')::bigint
                  - CASE WHEN v_funder = 'platform' THEN 0 ELSE v_share END;

        IF v_line.l ->> 'owner_team_id' IS NOT NULL THEN
            v_seller_type := 'team';
            v_seller_id := (v_line.l ->> 'owner_team_id')::uuid;
        ELSE
            v_seller_id := (v_line.l ->> 'owner_user_id')::uuid;
            SELECT w.owner_type INTO v_seller_type FROM finance.wallets w
             WHERE w.owner_id = v_seller_id AND w.currency = v_currency AND w.owner_type IN ('freelancer', 'user')
             ORDER BY (w.owner_type = 'freelancer') DESC LIMIT 1;
            v_seller_type := COALESCE(v_seller_type, 'freelancer');
        END IF;
        -- The seller's own rate, so two sellers in one basket each pay theirs, and the sale's minimum.
        v_line_bp := finance.fn_effective_commission_bp (v_seller_type, v_seller_id);
        v_fee := finance.fn_sale_commission_minor (v_seller_type, v_seller_id, v_paid, v_currency);
        v_fee_total := v_fee_total + v_fee;
        -- A seller with no wallet in this currency gets one first: the pending credit refuses a missing
        -- wallet (PW404), which would refuse the buyer's whole order.
        INSERT INTO finance.wallets (owner_type, owner_id, currency)
        VALUES (v_seller_type, v_seller_id, v_currency)
        ON CONFLICT (owner_type, owner_id, currency) DO NOTHING;
        -- The client's royalty on a product sold under their grant (SC7, #493 (A), (C)).
        v_royalty := 0;
        SELECT sr.* INTO v_grant
          FROM catalogue.products p
          JOIN catalogue.sale_requests sr ON sr.id = p.sale_request_id
         WHERE p.id = (v_line.l ->> 'item_id')::uuid AND sr.status = 'approved' AND sr.royalty_bp > 0;
        IF FOUND AND (v_grant.client_business_id IS NOT NULL OR (v_grant.client_user_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM org.deletion_requests d
                                WHERE d.user_id = v_grant.client_user_id AND d.scope = 'account'
                                  AND d.status = 'completed'))) THEN
            v_royalty := (GREATEST(v_paid - v_fee, 0) * v_grant.royalty_bp) / 10000;
        END IF;
        IF v_royalty > 0 THEN
            IF v_grant.client_business_id IS NOT NULL THEN
                v_royalty_type := 'business';
                v_royalty_id := v_grant.client_business_id;
            ELSE
                v_royalty_type := finance.fn_person_wallet_type(v_grant.client_user_id);
                v_royalty_id := v_grant.client_user_id;
            END IF;
            INSERT INTO finance.wallets (owner_type, owner_id, currency)
            VALUES (v_royalty_type, v_royalty_id, v_currency)
            ON CONFLICT (owner_type, owner_id, currency) DO NOTHING;
            PERFORM finance.fn_wallet_credit_pending (v_royalty_id, v_royalty_type, v_currency, v_royalty,
                'product_royalty', 'orders', v_order_id);
        END IF;
        PERFORM finance.fn_wallet_credit_pending (v_seller_id, v_seller_type, v_currency, v_paid - v_fee - v_royalty,
            'product_sale', 'orders', v_order_id);

        -- What this purchase delivers is the newest version publishing froze (Decision #488, ruling A6),
        -- never the seller's draft; a product that attached no library file has none. The receipt names
        -- the file when the bundle is one file, and always carries the bundle's total size.
        v_version_id := NULL;
        v_version_manifest := NULL;
        SELECT pv.id, pv.manifest INTO v_version_id, v_version_manifest
          FROM catalogue.product_versions pv
         WHERE pv.product_id = (v_line.l ->> 'item_id')::uuid
         ORDER BY pv.version DESC
         LIMIT 1;
        v_manifest := COALESCE(v_version_manifest,
            CASE WHEN pg_catalog.jsonb_typeof(v_line.l -> 'manifest') = 'array' THEN v_line.l -> 'manifest' ELSE '[]'::jsonb END);
        INSERT INTO finance.order_lines (
            order_id, basket_item_id, item_type, item_id, title, subtitle, quantity, line_total_minor,
            currency, promo_discount_minor, promo_funded_by, platform_fee_bp, platform_fee_minor, royalty_minor,
            fulfilment, download_name, download_bytes, download_format, licence, position
        ) VALUES (
            v_order_id, (v_line.l ->> 'id')::uuid, 'digital_product', (v_line.l ->> 'item_id')::uuid,
            v_line.l ->> 'title', 'Instant download', (v_line.l ->> 'quantity')::integer,
            (v_line.l ->> 'gross')::bigint - (v_line.l ->> 'creator')::bigint, v_currency,
            v_share, v_funder, v_line_bp, v_fee, v_royalty, 'download',
            CASE WHEN pg_catalog.jsonb_array_length(v_manifest) = 1 THEN v_manifest -> 0 ->> 'name' END,
            (SELECT pg_catalog.sum((x ->> 'bytes')::bigint)
               FROM pg_catalog.jsonb_array_elements(v_manifest) AS x
              WHERE pg_catalog.jsonb_typeof(x -> 'bytes') = 'number'),
            v_line.l ->> 'format', v_line.l ->> 'licence', v_i - 1
        )
        RETURNING id INTO v_order_line;

        -- The line's entitlement, in this transaction (Decision #488): held by whoever owns the order —
        -- a person (a freelancer's wallet is still their own), or the team, business or enterprise.
        INSERT INTO catalogue.entitlements (
            order_line_id, product_id, version_id, holder_type, holder_id, licence, seats,
            delivery_terms_accepted_at
        ) VALUES (
            v_order_line, (v_line.l ->> 'item_id')::uuid, v_version_id,
            (CASE WHEN v_basket.owner_type = 'freelancer' THEN 'user' ELSE v_basket.owner_type END)::files.owner_kind,
            v_basket.owner_id,
            (v_line.l ->> 'licence')::catalogue.product_licence,
            LEAST(GREATEST((v_line.l ->> 'quantity')::integer, 1), 999),
            CASE WHEN v_version_id IS NOT NULL AND (v_line.l ->> 'terms_accepted')::boolean THEN pg_catalog.now() END
        );

        UPDATE finance.basket_items
           SET purchased_at = pg_catalog.now(), updated_at = pg_catalog.now()
         WHERE id = (v_line.l ->> 'id')::uuid;
    END LOOP;

    -- The client's service fee each line paid, and the order's own proof of it: the escrows the lines
    -- opened hold exactly what the buyer was shown for them. A price, a bonus or a fee that moved between
    -- the pricing above and a hold rolls the whole order back.
    UPDATE finance.order_lines ol
       SET client_fee_minor = (x.l ->> 'client_fee')::bigint
      FROM pg_catalog.jsonb_array_elements(v_lines) AS x(l)
     WHERE ol.order_id = v_order_id AND ol.basket_item_id = (x.l ->> 'id')::uuid
       AND COALESCE((x.l ->> 'client_fee')::bigint, 0) > 0;
    IF (SELECT COALESCE(pg_catalog.sum(e.hold_total_cents), 0) FROM finance.escrows e
         WHERE (e.payer_business_id = v_basket.owner_id OR e.payer_user_id = v_basket.owner_id)
           AND COALESCE(e.payer_business_id, e.payer_user_id) = v_basket.owner_id
           AND e.created_at = pg_catalog.now() AND e.currency = v_currency) - v_held_before
       IS DISTINCT FROM v_escrow_total THEN
        RAISE EXCEPTION 'price_changed: The total changed while you were paying — review it and try again'
            USING ERRCODE = 'PC409';
    END IF;

    -- Each paid line the platform collects on is what the calculation was made on: the same lines, each
    -- at what the buyer paid for it. Anything else is a basket that moved since the preview (or a page
    -- that sent no calculation), and the whole order rolls back.
    IF finance.fn_tax_collection_on() AND EXISTS (
        SELECT 1
          FROM (SELECT e.key AS ref, (e.value ->> 'amount')::bigint AS amount
                  FROM pg_catalog.jsonb_each(COALESCE(v_calc.lines, '{}'::jsonb)) e) c
          FULL JOIN (SELECT l.basket_item_id::text AS ref, l.line_total_minor - l.promo_discount_minor AS paid
                       FROM finance.order_lines l
                      WHERE l.order_id = v_order_id AND finance.fn_tax_collected(l.item_type::text)
                        AND l.line_total_minor - l.promo_discount_minor > 0) o
            ON o.ref = c.ref
         WHERE c.ref IS NULL OR o.ref IS NULL OR c.amount IS DISTINCT FROM o.paid
    ) THEN
        RAISE EXCEPTION 'price_changed: The tax on this order needs recalculating — review the total and try again'
            USING ERRCODE = 'PC409';
    END IF;
    IF v_calc.id IS NOT NULL THEN
        UPDATE finance.order_lines l
           SET tax_minor = (v_calc.lines -> l.basket_item_id::text ->> 'tax')::bigint
         WHERE l.order_id = v_order_id AND v_calc.lines ? l.basket_item_id::text;
        UPDATE finance.tax_calculations SET order_id = v_order_id WHERE id = v_calc.id;
    END IF;

    IF v_conv.id IS NOT NULL THEN
        PERFORM finance.fn_stamp_escrow_fx(v_conv.id, ARRAY(
            SELECT e.id FROM finance.escrows e
             WHERE e.created_at = pg_catalog.now()
               AND e.currency = v_currency
               AND e.status IN ('held', 'reserved')
               AND e.fx_conversion_id IS NULL
               AND COALESCE(e.payer_business_id, e.payer_user_id) = v_basket.owner_id));
    END IF;
    IF v_basket.owner_type = 'business' THEN
        PERFORM finance.fn_close_spend_cover (v_wallet.id);
        PERFORM finance.fn_close_spend_cover (v_source.id);
    END IF;
    UPDATE finance.orders SET platform_fee_minor = v_fee_total WHERE id = v_order_id;
    UPDATE finance.baskets SET updated_at = pg_catalog.now(), promo_code = NULL WHERE id = v_basket.id;
    -- The order's journal entry (FBP MR8b): beside the buyer's `order_payment` and the sellers' pending
    -- credits, the commission earned, the tax held to remit, and the promo share the platform funded.
    v_journal := finance.fn_journal_entry('orders', v_order_id);
    PERFORM finance.fn_journal_post(v_journal, 'fee_revenue', v_currency, NULL, 0, v_fee_total);
    PERFORM finance.fn_journal_post(v_journal, 'tax_payable', v_currency, NULL, 0, v_tax);
    PERFORM finance.fn_journal_post(v_journal, 'platform_loss', v_currency, NULL, v_promo_platform, 0);
    -- The tax inside each product line's commission (LEGAL LG8, Decision #649), requested for the line's
    -- seller: a no-op while platform_fee_tax_enabled is off.
    PERFORM finance.fn_request_fee_tax('order_line', fee_line.id, fee_line.platform_fee_minor, fee_line.currency,
                CASE WHEN fee_product.owner_team_id IS NOT NULL THEN 'team' ELSE 'person' END,
                COALESCE(fee_product.owner_team_id, fee_product.owner_user_id))
       FROM finance.order_lines fee_line
       JOIN catalogue.products fee_product ON fee_product.id = fee_line.item_id
      WHERE fee_line.order_id = v_order_id AND fee_line.item_type = 'digital_product'
        AND fee_line.platform_fee_minor > 0;

    RETURN pg_catalog.jsonb_build_object(
        'order_id', v_order_id, 'reference', v_reference, 'status', 'confirmed',
        'charged_minor', v_total, 'currency', v_currency, 'replayed', false,
        'fx_conversion_id', v_conv.id,
        'charge_minor', COALESCE(v_conv.from_minor, v_total),
        'charge_currency', COALESCE(v_conv.from_currency::text, v_currency)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION finance.public_metrics()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_param jsonb;
    v_min_n integer;
    v_min_n_configured boolean := false;
    v_min_n_usable boolean;
    v_fee_bp integer;
    v_base text;
    v_fees jsonb;
    v_protected_count integer;
    v_by_currency jsonb;
    v_delivered integer;
    v_approvals integer;
    v_median double precision;
BEGIN
    -- The threshold. A number >= 1 is used (floored, capped at int4); anything else — a missing
    -- row, a string, zero — falls back to 10, the literal PUBLIC_METRICS_DEFAULT_MIN_N mirrors, and
    -- says so through min_n_configured so the service can log it.
    -- CASE rather than AND: PostgreSQL does not promise to evaluate AND's operands in order, and the
    -- cast must never see a string.
    SELECT p.value INTO v_param FROM security.platform_params p WHERE p.key = 'public_metrics_min_n';
    v_min_n_usable := CASE WHEN pg_catalog.jsonb_typeof(v_param) = 'number'
                           THEN (v_param #>> '{}')::numeric >= 1
                           ELSE false END;
    IF v_min_n_usable THEN
        v_min_n := LEAST(pg_catalog.floor((v_param #>> '{}')::numeric), 2147483647)::integer;
        v_min_n_configured := true;
    ELSE
        v_min_n := 10;
    END IF;

    -- The public fee rate (Decision #2) — the platform param itself, never a negotiated rate.
    SELECT CASE WHEN pg_catalog.jsonb_typeof(p.value) = 'number'
                THEN CASE WHEN (p.value #>> '{}')::numeric BETWEEN 0 AND 10000
                               AND (p.value #>> '{}')::numeric
                                   = pg_catalog.floor((p.value #>> '{}')::numeric)
                          THEN (p.value #>> '{}')::integer END
           END
      INTO v_fee_bp
      FROM security.platform_params p WHERE p.key = 'platform_fee_bp';

    SELECT CASE WHEN pg_catalog.jsonb_typeof(p.value) = 'string'
                     AND (p.value #>> '{}') ~ '^[A-Za-z]{3}$'
                THEN pg_catalog.upper(p.value #>> '{}') END
      INTO v_base
      FROM security.platform_params p WHERE p.key = 'base_currency';

    -- The published fee schedule in the base currency (Decision #764): the stage commission's brackets and
    -- minimum, and the client's service fee and its cap. NULL without brackets in that currency, so the
    -- service falls back to its own constants rather than printing half a schedule.
    SELECT pg_catalog.jsonb_build_object(
               'currency', v_base,
               'tiers', p.value -> v_base,
               'min_fee_minor', COALESCE(finance.fn_param_minor('min_platform_fee_minor', v_base), 0),
               'client_fee_bp', COALESCE(finance.fn_param_minor('client_fee_bp', v_base), 0),
               'client_fee_cap_minor', finance.fn_param_minor('client_fee_cap_minor', v_base))
      INTO v_fees
      FROM security.platform_params p
     WHERE p.key = 'platform_fee_tiers' AND pg_catalog.jsonb_typeof(p.value -> v_base) = 'array';

    -- Value protected: escrowed principal that has not been handed back (PROTECTED_ESCROW_STATUSES).
    -- Per currency — amounts are stored in their origin currency and are never summed across
    -- currencies here; the service converts for display, read-time (finance-model.md §11).
    SELECT pg_catalog.count(*)::integer INTO v_protected_count
      FROM finance.escrows e
     WHERE e.status IN ('held', 'reserved', 'disputed', 'released');

    IF v_protected_count >= v_min_n THEN
        SELECT pg_catalog.jsonb_agg(
                   pg_catalog.jsonb_build_object('currency', c.currency, 'amount_minor', c.amount_minor)
                   ORDER BY c.currency)
          INTO v_by_currency
          FROM (
              SELECT pg_catalog.upper(e.currency) AS currency,
                     pg_catalog.sum(e.amount_cents)::bigint AS amount_minor
                FROM finance.escrows e
               WHERE e.status IN ('held', 'reserved', 'disputed', 'released')
               GROUP BY pg_catalog.upper(e.currency)
          ) c;
    ELSE
        v_protected_count := NULL;
    END IF;

    -- Stages delivered: approved or paid out, all time (an archived stage that was delivered stays
    -- delivered) — and only with MONEY EVIDENCE. A project's owner may write its stages' `status`
    -- and `completed_at` ("Users can manage stages of own projects"), so the stage's own word is
    -- not enough: at least one of its escrows must have been released to a payee, which only the
    -- settlement doors write. A personal project moves no money (Decision #192) and never counts.
    SELECT pg_catalog.count(*)::integer INTO v_delivered
      FROM projects.project_stages s
      JOIN projects.projects p ON p.id = s.project_id
     WHERE s.status IN ('approved', 'paid')
       AND NOT p.is_personal
       AND EXISTS (
           SELECT 1
             FROM finance.escrows e
            WHERE e.project_stage_id = s.id
              AND e.status = 'released'
              AND e.payee_id IS NOT NULL
       );
    IF v_delivered < v_min_n THEN
        v_delivered := NULL;
    END IF;

    -- Funding to approval: for each delivered stage (the same evidence rule), hours from its first
    -- released escrow being created to its LAST release — `released_at`, stamped by the definer
    -- release doors (fn_release_ticket_escrow), never the owner-writable `completed_at`, which is
    -- only the fallback for a released escrow that carries no `released_at` (the seed's do not).
    SELECT pg_catalog.count(*)::integer,
           pg_catalog.percentile_cont(0.5) WITHIN GROUP (ORDER BY d.hours)
      INTO v_approvals, v_median
      FROM (
          SELECT EXTRACT(EPOCH FROM (f.approved_at - f.funded_at)) / 3600.0 AS hours
            FROM projects.project_stages s
            JOIN projects.projects p ON p.id = s.project_id
            JOIN LATERAL (
                SELECT pg_catalog.min(e.created_at) AS funded_at,
                       COALESCE(pg_catalog.max(e.released_at), s.completed_at) AS approved_at
                  FROM finance.escrows e
                 WHERE e.project_stage_id = s.id
                   AND e.status = 'released'
                   AND e.payee_id IS NOT NULL
            ) f ON f.funded_at IS NOT NULL
           WHERE s.status IN ('approved', 'paid')
             AND NOT p.is_personal
             AND f.approved_at IS NOT NULL
             AND f.approved_at >= f.funded_at
      ) d;
    IF v_approvals < v_min_n THEN
        v_approvals := NULL;
        v_median := NULL;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'as_of', pg_catalog.to_jsonb(pg_catalog.now()),
        'min_n', v_min_n,
        'min_n_configured', v_min_n_configured,
        'platform_fee_bp', v_fee_bp,
        'fees', v_fees,
        'base_currency', v_base,
        'protected_count', v_protected_count,
        'protected_by_currency', v_by_currency,
        'stages_delivered', v_delivered,
        'approval_count', v_approvals,
        'median_funding_to_approval_hours', v_median
    );
END;
$function$;

CREATE OR REPLACE FUNCTION finance.record_dispute_closed(p_event_id text, p_dispute_ref text, p_status text, p_livemode boolean, p_provider_ref text DEFAULT NULL::text, p_amount bigint DEFAULT NULL::bigint, p_currency text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
    v_case finance.chargebacks;
    v_payment finance.inbound_payments;
    v_wallet finance.wallets;
    v_escrow finance.escrows;
    v_escrow_ids uuid[] := '{}';
    v_touched uuid[] := '{}';
    v_stuck uuid[] := '{}';
    v_late boolean := false;
    v_note text;
    v_constraint text;
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_recover bigint := 0;
    v_from_pending bigint := 0;
    v_from_payee bigint := 0;
    v_uncovered bigint := 0;
    v_take bigint;
    v_row finance.pending_releases;
    v_unheld integer := 0;
    v_short bigint := 0;
    v_notify uuid;
BEGIN
    IF NOT finance.fn_claim_stripe_event(p_event_id, 'charge.dispute.closed') THEN
        RETURN finance.fn_stripe_event_replay(p_event_id);
    END IF;
    IF p_status IS NULL OR p_status NOT IN ('won', 'lost', 'warning_closed') THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'ignored', 'detail', 'the dispute did not close with a final outcome'));
    END IF;

    SELECT * INTO v_case FROM finance.chargebacks WHERE provider_ref = p_dispute_ref FOR UPDATE;
    IF NOT FOUND THEN
        IF p_dispute_ref IS NULL OR p_dispute_ref !~ '^(du|dp)_[A-Za-z0-9_]{1,250}$'
           OR p_amount IS NULL OR p_amount <= 0 OR v_currency !~ '^[A-Z]{3}$' THEN
            RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
                'outcome', 'unmatched',
                'detail', 'no recorded dispute carries this id, and the event cannot record one'));
        END IF;
        v_late := finance.fn_open_chargeback(p_dispute_ref, p_provider_ref, p_amount, v_currency, p_reason, false)
                  IS NOT NULL;
        SELECT * INTO v_case FROM finance.chargebacks WHERE provider_ref = p_dispute_ref FOR UPDATE;
        IF v_late THEN
            v_note := 'Stripe closed this dispute before it reported it opened, so nothing was frozen for it.';
        END IF;
    END IF;
    IF v_case.status IN ('won', 'lost', 'refunded') THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'replayed', 'detail', 'this dispute is already resolved', 'chargeback_id', v_case.id));
    END IF;

    -- The payment the dispute contests: the one whose ledger credit the case recorded.
    IF v_case.transaction_id IS NOT NULL THEN
        SELECT * INTO v_payment FROM finance.inbound_payments
         WHERE transaction_id = v_case.transaction_id
           FOR UPDATE;
    END IF;
    v_escrow_ids := CASE
        WHEN v_payment.id IS NOT NULL THEN v_payment.locked_escrow_ids
        WHEN v_case.escrow_id IS NOT NULL THEN ARRAY[v_case.escrow_id]
        ELSE '{}'::uuid[]
    END;
    v_notify := v_payment.created_by;

    IF p_status IN ('won', 'warning_closed') THEN
        FOR v_escrow IN
            SELECT * FROM finance.escrows
             WHERE id = ANY (v_escrow_ids) AND status = 'disputed'
             ORDER BY id
               FOR UPDATE
        LOOP
            BEGIN
                UPDATE finance.escrows SET status = 'held' WHERE id = v_escrow.id;
                v_touched := v_touched || v_escrow.id;
            EXCEPTION WHEN unique_violation THEN
                GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
                IF v_constraint IS DISTINCT FROM 'uq_escrows_ticket_base_held' THEN
                    RAISE;
                END IF;
                v_stuck := v_stuck || v_escrow.id;
            END;
        END LOOP;
        IF pg_catalog.cardinality(v_stuck) > 0 THEN
            v_note := pg_catalog.concat_ws(' ', v_note, pg_catalog.format(
                'The dispute was won, but %s escrow(s) stay disputed because their ticket was funded again while it was open: %s. Refund or release each by hand.',
                pg_catalog.cardinality(v_stuck), pg_catalog.array_to_string(v_stuck, ', ')));
            INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
            VALUES (
                'chargeback:' || v_case.id::text, 'error',
                pg_catalog.format('Chargeback %s was won, but %s escrow(s) could not return to held: their ticket already holds a newer escrow', v_case.id, pg_catalog.cardinality(v_stuck)),
                pg_catalog.now(), 'server', 'finance.record_dispute_closed',
                pg_catalog.jsonb_build_object('chargeback_id', v_case.id, 'dispute', p_dispute_ref,
                    'disputed_escrow_ids', pg_catalog.to_jsonb(v_stuck))
            );
        END IF;

        UPDATE finance.pending_releases SET state = 'pending'
         WHERE hold_chargeback_id = v_case.id AND state = 'on_hold';
        GET DIAGNOSTICS v_unheld = ROW_COUNT;
        IF v_unheld > 0 THEN
            PERFORM comms.fn_notify(
                p.owner_id, 'chargeback.won', 'Earnings released from hold',
                'The dispute on a card payment for your work was resolved in the payment''s favour. Your money on hold is clearing again, on its original date.',
                'chargebacks', v_case.id, '{}'::jsonb
            )
              FROM (SELECT DISTINCT w.owner_id
                      FROM finance.pending_releases pr
                      JOIN finance.wallets w ON w.id = pr.wallet_id
                     WHERE pr.hold_chargeback_id = v_case.id AND pr.state = 'pending'
                       AND w.owner_type IN ('user', 'freelancer')) p;
        END IF;

        UPDATE finance.chargebacks
           SET status = 'won', resolved_at = pg_catalog.now(), resolution_note = v_note
         WHERE id = v_case.id;

        IF v_notify IS NOT NULL THEN
            PERFORM comms.fn_notify(
                v_notify, 'chargeback.won', 'Dispute resolved',
                CASE
                    WHEN pg_catalog.cardinality(v_stuck) > 0
                        THEN 'The dispute on your card payment was resolved in the payment''s favour. Part of the escrow it funded stays on hold until our team reviews it.'
                    WHEN v_late
                        THEN 'The dispute on your card payment was resolved in the payment''s favour. Nothing it funded was put on hold.'
                    ELSE 'The dispute on your card payment was resolved in the payment''s favour. Any escrow it funded is released from hold.'
                END,
                'chargebacks', v_case.id,
                pg_catalog.jsonb_build_object('released_escrows', pg_catalog.cardinality(v_touched),
                    'still_disputed_escrows', pg_catalog.cardinality(v_stuck))
            );
        END IF;
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'applied', 'chargeback_id', v_case.id, 'status', 'won', 'late', v_late,
            'unfrozen_escrow_ids', pg_catalog.to_jsonb(v_touched),
            'still_disputed_escrow_ids', pg_catalog.to_jsonb(v_stuck), 'unheld_releases', v_unheld));
    END IF;

    -- LOST. A case this door just recorded froze nothing, so the payment's still-held escrows and
    -- still-pending payee rows stand in for the frozen ones.
    FOR v_escrow IN
        SELECT * FROM finance.escrows
         WHERE id = ANY (v_escrow_ids) AND (status = 'disputed' OR (v_late AND status = 'held'))
           FOR UPDATE
    LOOP
        UPDATE finance.escrows SET status = 'refunded' WHERE id = v_escrow.id;
        PERFORM finance.fn_refund_escrow_to_payer(v_escrow.id, v_escrow.amount_cents, 'escrow_refund');
        -- Refunded to the card's payer, so the ticket reads 'refunded' (S13), fundable again.
        IF v_escrow.ticket_id IS NOT NULL THEN
            UPDATE projects.tickets SET payment_status = 'refunded'::public.payment_status
             WHERE id = v_escrow.ticket_id
               AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.ticket_id = v_escrow.ticket_id AND e.status = 'held');
        END IF;
        v_touched := v_touched || v_escrow.id;
    END LOOP;

    -- What the refunded escrows do not cover comes back first from the payee money still clearing
    -- that the case froze, oldest first; a row it does not empty clears again at its own date.
    v_uncovered := GREATEST(v_case.amount_cents - COALESCE((
        SELECT pg_catalog.sum(e.hold_total_cents) FROM finance.escrows e
         WHERE e.id = ANY (v_touched) AND pg_catalog.upper(e.currency) = pg_catalog.upper(v_case.currency)), 0), 0);
    FOR v_row IN
        SELECT pr.* FROM finance.pending_releases pr
         WHERE (pr.state = 'on_hold' AND pr.hold_chargeback_id = v_case.id)
            OR (v_late AND v_payment.id IS NOT NULL AND pr.state = 'pending' AND pr.recovered_cents < pr.amount_cents
                AND pg_catalog.upper(pr.currency) = pg_catalog.upper(v_case.currency)
                AND (pr.escrow_id = ANY (v_payment.locked_escrow_ids)
                     OR (v_payment.order_id IS NOT NULL AND pr.order_id = v_payment.order_id)
                     OR (v_payment.order_id IS NOT NULL AND pr.escrow_id IS NOT NULL
                         AND pr.released_at >= (SELECT o.created_at FROM finance.orders o WHERE o.id = v_payment.order_id)
                         AND EXISTS (SELECT 1 FROM finance.order_lines l
                                      WHERE l.id = finance.fn_order_line_of_escrow(pr.escrow_id)
                                        AND l.order_id = v_payment.order_id))))
         ORDER BY pr.released_at, pr.id
           FOR UPDATE
    LOOP
        v_take := LEAST(v_uncovered, v_row.amount_cents - v_row.recovered_cents);
        v_uncovered := v_uncovered - v_take;
        v_from_payee := v_from_payee + v_take;
        UPDATE finance.pending_releases
           SET recovered_cents = recovered_cents + v_take,
               state = CASE WHEN recovered_cents + v_take = amount_cents THEN 'available' ELSE 'pending' END::finance.fund_state,
               matured_at = CASE WHEN recovered_cents + v_take = amount_cents THEN pg_catalog.now() END,
               hold_chargeback_id = CASE WHEN v_take > 0 THEN v_case.id ELSE hold_chargeback_id END
         WHERE id = v_row.id;
        -- The journal (FBP MR8b): the bank took the disputed amount out of the platform's Stripe balance;
        -- each part recovered, and the part that is not, stands against it in the case's entry.
        PERFORM finance.fn_journal_move('chargebacks', v_case.id, v_case.currency, 'pending_liability',
            'stripe_platform_cash', v_take, v_row.wallet_id, NULL);
    END LOOP;

    IF v_case.wallet_id IS NOT NULL THEN
        SELECT * INTO v_wallet FROM finance.wallets WHERE id = v_case.wallet_id FOR UPDATE;
    END IF;
    IF v_wallet.id IS NOT NULL AND pg_catalog.upper(v_wallet.currency) = pg_catalog.upper(v_case.currency) THEN
        v_from_pending := finance.fn_recover_from_pending(v_wallet.id, v_case.amount_cents - v_from_payee);
        PERFORM finance.fn_journal_move('chargebacks', v_case.id, v_case.currency, 'pending_liability',
            'stripe_platform_cash', v_from_pending, v_wallet.id, NULL);
        v_recover := LEAST(v_wallet.balance_cents, v_case.amount_cents - v_from_payee - v_from_pending);
        IF v_recover > 0 THEN
            PERFORM finance.fn_wallet_debit(
                v_wallet.owner_id, v_wallet.owner_type, v_wallet.currency, v_recover,
                'chargeback', 'chargebacks', v_case.id
            );
            PERFORM finance.fn_journal_post(finance.fn_journal_entry('chargebacks', v_case.id),
                'stripe_platform_cash', v_case.currency, NULL, 0, v_recover);
        END IF;
    END IF;
    v_short := v_case.amount_cents - v_from_payee - v_from_pending - v_recover;
    PERFORM finance.fn_journal_move('chargebacks', v_case.id, v_case.currency, 'platform_loss',
        'stripe_platform_cash', v_short);

    UPDATE finance.chargebacks
       SET status = 'lost', resolved_at = pg_catalog.now(), unrecovered_cents = v_short, resolution_note = v_note
     WHERE id = v_case.id;

    IF v_notify IS NOT NULL THEN
        PERFORM comms.fn_notify(
            v_notify, 'chargeback.lost', 'Dispute closed against the payment',
            CASE WHEN v_from_pending + v_recover > 0
                 THEN 'Your bank upheld the dispute on a card payment. What the work it paid for had not yet cleared has been taken back, the rest from your wallet, and any stage it funded is no longer paid for.'
                 ELSE 'Your bank upheld the dispute on a card payment. It was recovered from the work it paid for, which had not yet cleared, and any stage it funded is no longer paid for.'
            END,
            'chargebacks', v_case.id,
            pg_catalog.jsonb_build_object('amount_cents', v_case.amount_cents, 'currency', v_case.currency,
                'recovered_cents', v_from_pending + v_recover, 'refunded_escrows', pg_catalog.cardinality(v_touched))
        );
    END IF;
    IF v_from_payee > 0 THEN
        PERFORM comms.fn_notify(
            p.owner_id, 'chargeback.lost', 'Earnings taken back',
            'The payer''s bank upheld a dispute on a card payment for your work. The part of it still clearing has been taken back. Money that had cleared is yours.',
            'chargebacks', v_case.id, '{}'::jsonb
        )
          FROM (SELECT DISTINCT w.owner_id
                  FROM finance.pending_releases pr
                  JOIN finance.wallets w ON w.id = pr.wallet_id
                 WHERE pr.hold_chargeback_id = v_case.id AND pr.recovered_cents > 0
                   AND w.owner_type IN ('user', 'freelancer')) p;
    END IF;

    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied', 'chargeback_id', v_case.id, 'status', 'lost', 'late', v_late,
        'refunded_escrow_ids', pg_catalog.to_jsonb(v_touched),
        'recovered_cents', v_from_payee + v_from_pending + v_recover, 'recovered_payee_cents', v_from_payee,
        'recovered_pending_cents', v_from_pending, 'unrecovered_cents', v_short));
END;
$function$;

CREATE OR REPLACE FUNCTION finance.refund_session_forfeit(p_escrow_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    e finance.escrows;
    r finance.pending_releases;
    w finance.wallets;
    v_left bigint;
    v_take bigint;
    v_from_pending bigint := 0;
    v_back bigint;
    v_fee_back bigint;
    v_client_fee_back bigint;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to refund a session' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO e FROM finance.escrows WHERE id = p_escrow_id FOR UPDATE;
    IF NOT FOUND OR e.payee_id IS DISTINCT FROM v_uid OR e.payee_type = 'team'::public.assignment_type THEN
        RAISE EXCEPTION 'That session payment doesn''t exist' USING ERRCODE = 'P0002';
    END IF;
    IF e.status <> 'released' OR e.cohort_membership_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM projects.cohort_memberships m WHERE m.id = e.cohort_membership_id AND m.status = 'cancelled')
       OR (e.session_event_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM projects.session_events se
             WHERE se.id = e.session_event_id AND se.status = 'cancelled_by_client'::projects.session_event_status)) THEN
        RAISE EXCEPTION 'Only a session the attendee cancelled inside the notice can be refunded here, once'
            USING ERRCODE = 'PO409';
    END IF;

    SELECT s.fee_back_cents, s.client_fee_back_cents INTO v_fee_back, v_client_fee_back
      FROM finance.fn_return_released_share(e.id, 0) s;
    v_left := GREATEST(e.amount_cents - v_fee_back, 0);
    FOR r IN
        SELECT * FROM finance.pending_releases
         WHERE escrow_id = e.id AND state = 'pending' AND recovered_cents < amount_cents
         ORDER BY released_at, id
           FOR UPDATE
    LOOP
        EXIT WHEN v_left = 0;
        v_take := LEAST(v_left, r.amount_cents - r.recovered_cents);
        UPDATE finance.pending_releases
           SET recovered_cents = recovered_cents + v_take,
               state = CASE WHEN recovered_cents + v_take = amount_cents THEN 'available'::finance.fund_state ELSE state END,
               matured_at = CASE WHEN recovered_cents + v_take = amount_cents THEN pg_catalog.now() ELSE matured_at END
         WHERE id = r.id;
        -- The journal (FBP MR8b): what the payee gives back returns to the escrow, which refunds it.
        PERFORM finance.fn_journal_move('escrows', e.id, e.currency, 'pending_liability', 'escrow_liability',
            v_take, r.wallet_id, NULL);
        v_left := v_left - v_take;
        v_from_pending := v_from_pending + v_take;
    END LOOP;
    IF v_left > 0 THEN
        SELECT x.* INTO w FROM finance.wallets x
         WHERE x.id = COALESCE(
            (SELECT pr.wallet_id FROM finance.pending_releases pr WHERE pr.escrow_id = e.id ORDER BY pr.released_at LIMIT 1),
            (SELECT t.wallet_id FROM finance.transactions t
              WHERE t.ref_table = 'escrows' AND t.ref_id = e.id AND t.direction = 'credit' AND t.reason = 'escrow_release'
              ORDER BY t.created_at LIMIT 1));
        IF w.id IS NULL THEN
            RAISE EXCEPTION 'escrow: % paid no wallet this door can find', e.id USING ERRCODE = 'PL409';
        END IF;
        PERFORM finance.fn_wallet_debit(w.owner_id, w.owner_type, w.currency, v_left, 'forfeit_refund', 'escrows', e.id);
    END IF;

    UPDATE finance.escrows SET status = 'refunded' WHERE id = e.id;
    -- …and so do both fees, since the attendee gets back everything they paid.
    PERFORM finance.fn_journal_move('escrows', e.id, e.currency, 'fee_revenue', 'escrow_liability',
        v_fee_back + v_client_fee_back);
    PERFORM finance.fn_reverse_fee_tax('escrow', e.id, v_fee_back);
    v_back := finance.fn_refund_escrow_to_payer(e.id, e.amount_cents, 'escrow_refund')
            + finance.fn_refund_escrow_to_payer(e.id, v_client_fee_back, 'service_fee_refund');
    IF e.payer_user_id IS NOT NULL THEN
        PERFORM comms.fn_notify(
            e.payer_user_id, 'escrow.refunded', 'Session refunded',
            'The provider refunded a session you cancelled inside the notice, in full.',
            'escrows', e.id,
            pg_catalog.jsonb_build_object('amount_minor', v_back, 'currency', e.currency)
        );
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'escrow_id', e.id, 'refunded_minor', v_back, 'currency', e.currency,
        'recovered_pending_cents', v_from_pending, 'debited_cents', v_left);
END;
$function$;

CREATE OR REPLACE FUNCTION finance.settle_card_payment(p_event_id text, p_provider_ref text, p_amount_received bigint, p_currency text, p_livemode boolean, p_payment_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_payment finance.inbound_payments;
    v_wallet finance.wallets;
    v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
    v_tx uuid;
    v_project uuid;
    v_prev_sub text;
    v_lock_status text := 'not_applicable';
    v_lock_error text;
    v_escrows uuid[] := '{}';
    v_order jsonb;
    v_order_id uuid;
    v_order_error text;
    v_unapplied text;
    v_reconciliation text;
    v_business_status text;
    v_quote finance.fx_quotes;
    v_conv finance.fx_conversions;
BEGIN
    IF NOT finance.fn_claim_stripe_event(p_event_id, 'payment_intent.succeeded') THEN
        -- A completed claim. It is answered with the ledger row it produced; one without (an earlier
        -- build acknowledged unmatched settlements) is released and processed now — the payment row's
        -- status below, not the claim, is what stops a second credit.
        SELECT p.transaction_id INTO v_tx
          FROM finance.inbound_payments p
         WHERE p.provider = 'stripe' AND p.provider_ref = p_provider_ref;
        IF v_tx IS NOT NULL THEN
            RETURN finance.fn_stripe_event_replay(p_event_id)
                || pg_catalog.jsonb_build_object('transaction_id', v_tx);
        END IF;
        -- A mismatch (or an archived business's payment) already handed to reconciliation stays there:
        -- replayed and acknowledged, never re-processed (which would log it again on every delivery and
        -- change nothing).
        SELECT k.response ->> 'reconciliation' INTO v_reconciliation
          FROM finance.idempotency_keys k
         WHERE k.key = 'stripe:' || p_event_id
           AND k.status = 'succeeded'
           AND k.response ->> 'reconciliation' IN ('settlement_mismatch', 'business_archived');
        IF v_reconciliation IS NOT NULL THEN
            RETURN finance.fn_stripe_event_replay(p_event_id)
                || pg_catalog.jsonb_build_object('reconciliation', v_reconciliation, 'transaction_id', NULL);
        END IF;
        PERFORM finance.fn_release_stripe_event(p_event_id);
        IF NOT finance.fn_claim_stripe_event(p_event_id, 'payment_intent.succeeded') THEN
            RAISE EXCEPTION 'event: % could not be re-claimed', p_event_id USING ERRCODE = '40001';
        END IF;
    END IF;

    SELECT * INTO v_payment
      FROM finance.inbound_payments
     WHERE provider = 'stripe' AND provider_ref = p_provider_ref
       FOR UPDATE;
    -- Bind by the intent's metadata (FINANCE_COMPLETENESS_AUDIT N1). A saved card is charged at
    -- creation (`confirm: true`) BEFORE attach_card_payment binds the intent, so a bind lost to a
    -- dropped request left money Stripe captured that no delivery could ever match. Every intent
    -- Projective creates names its payment (`metadata.projective_payment_id`, read from the signed
    -- event), so an UNBOUND payment with that id is bound to this intent here and settled below. A
    -- canceled one is bound too: a run canceled before its bind may still have been charged, and money
    -- that arrived is credited, never dropped. Amount and currency are not part of the match — a
    -- mismatch is bound and then handed to reconciliation below, where a human sees it.
    IF NOT FOUND AND p_payment_id IS NOT NULL THEN
        UPDATE finance.inbound_payments
           SET provider_ref = p_provider_ref, updated_at = pg_catalog.now()
         WHERE id = p_payment_id
           AND provider = 'stripe'
           AND provider_ref IS NULL
           AND status IN ('requires_payment', 'processing', 'canceled', 'failed')
        RETURNING * INTO v_payment;
        IF FOUND THEN
            UPDATE finance.idempotency_keys
               SET status = 'succeeded',
                   response = pg_catalog.jsonb_build_object('payment_id', v_payment.id, 'provider_ref', p_provider_ref)
             WHERE key = v_payment.idempotency_key
               AND status <> 'succeeded';
        END IF;
    END IF;
    IF v_payment.id IS NULL THEN
        PERFORM finance.fn_release_stripe_event(p_event_id);
        RETURN pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'no inbound payment is bound to this PaymentIntent yet',
            'transaction_id', NULL);
    END IF;
    IF v_payment.status IN ('succeeded', 'settled_unapplied') THEN
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'replayed', 'detail', 'this payment was already settled', 'payment_id', v_payment.id,
            'status', v_payment.status, 'transaction_id', v_payment.transaction_id));
    END IF;
    -- A settlement in another currency, or of nothing, is a reconciliation case, not a credit: the
    -- ledger records money in the currency it arrived in, and this row does not describe that money.
    -- It is deterministic — every redelivery carries the same figures — so retrying it only repeats
    -- the miss for Stripe's whole retry window. The claim is COMPLETED (redeliveries replay it), one
    -- ops row is written for a human (keyed on the event, so nothing writes it twice), and the payment
    -- is left unsettled for finance.v_ops_unledgered_payments to list (`settlement_mismatch`).
    IF v_currency <> v_payment.currency OR p_amount_received IS NULL OR p_amount_received <= 0 THEN
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        SELECT
            'stripe:' || p_event_id,
            'error',
            pg_catalog.format('Card payment %s settled as %s %s but was started as %s %s; nothing was credited — reconcile it by hand',
                v_payment.id, COALESCE(p_amount_received::text, 'nothing'), v_currency,
                v_payment.amount_cents, v_payment.currency),
            pg_catalog.now(),
            'server',
            'finance.settle_card_payment',
            pg_catalog.jsonb_build_object(
                'event_id', p_event_id,
                'payment_id', v_payment.id,
                'provider_ref', p_provider_ref,
                'amount_received_cents', p_amount_received,
                'currency_received', v_currency,
                'amount_cents', v_payment.amount_cents,
                'currency', v_payment.currency,
                'reconciliation', 'settlement_mismatch'
            )
        WHERE NOT EXISTS (
            SELECT 1 FROM ops.log_entries l
             WHERE l.scope = 'finance.settle_card_payment' AND l.client_id = 'stripe:' || p_event_id
        );
        RAISE WARNING 'finance.settle_card_payment: payment % does not match event % — acknowledged for reconciliation', v_payment.id, p_event_id;
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'settled amount or currency does not match the payment; held for reconciliation',
            'reconciliation', 'settlement_mismatch',
            'payment_id', v_payment.id, 'transaction_id', NULL,
            'amount_received_cents', p_amount_received, 'currency_received', v_currency));
    END IF;

    SELECT * INTO v_wallet FROM finance.wallets WHERE id = v_payment.wallet_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'wallet: payment % names no wallet to credit', v_payment.id USING ERRCODE = 'PW404';
    END IF;
    IF finance.fn_ensure_wallet(v_wallet.owner_type, v_wallet.owner_id, v_payment.currency) IS DISTINCT FROM v_wallet.id THEN
        RAISE EXCEPTION 'wallet: payment % is in % but its wallet is not', v_payment.id, v_payment.currency
            USING ERRCODE = 'PW404';
    END IF;
    -- An archived business takes no money in (Decision #248 (k)): a reconciliation case, as a mismatch
    -- is — nothing credited, the claim completed, one ops row for a human, the payment left unsettled.
    IF v_wallet.owner_type = 'business' THEN
        SELECT b.status INTO v_business_status
          FROM org.business_profiles b WHERE b.id = v_wallet.owner_id FOR SHARE;
    END IF;
    IF v_business_status = 'archived' THEN
        INSERT INTO ops.log_entries (client_id, level, message, occurred_at, source, scope, data)
        SELECT
            'stripe:' || p_event_id,
            'error',
            pg_catalog.format('Card payment %s settled %s %s for business %s, which is archived; nothing was credited — refund it, or settle it by hand once the business is restored',
                v_payment.id, p_amount_received, v_currency, v_wallet.owner_id),
            pg_catalog.now(),
            'server',
            'finance.settle_card_payment',
            pg_catalog.jsonb_build_object(
                'event_id', p_event_id,
                'payment_id', v_payment.id,
                'provider_ref', p_provider_ref,
                'purpose', v_payment.purpose,
                'wallet_id', v_wallet.id,
                'business_id', v_wallet.owner_id,
                'amount_received_cents', p_amount_received,
                'currency_received', v_currency,
                'reconciliation', 'business_archived'
            )
        WHERE NOT EXISTS (
            SELECT 1 FROM ops.log_entries l
             WHERE l.scope = 'finance.settle_card_payment' AND l.client_id = 'stripe:' || p_event_id
        );
        RAISE WARNING 'finance.settle_card_payment: payment % is for archived business % — acknowledged for reconciliation', v_payment.id, v_wallet.owner_id;
        RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
            'outcome', 'unmatched', 'detail', 'the business this payment is for is archived; held for reconciliation',
            'reconciliation', 'business_archived',
            'payment_id', v_payment.id, 'transaction_id', NULL,
            'amount_received_cents', p_amount_received, 'currency_received', v_currency));
    END IF;
    PERFORM finance.fn_wallet_credit(
        v_wallet.owner_id, v_wallet.owner_type, v_wallet.currency, p_amount_received,
        'topup', 'inbound_payments', v_payment.id
    );
    SELECT t.id INTO v_tx
      FROM finance.transactions t
     WHERE t.wallet_id = v_wallet.id
       AND t.ref_table = 'inbound_payments'
       AND t.ref_id = v_payment.id
       AND t.direction = 'credit'
     ORDER BY t.created_at DESC
     LIMIT 1;
    IF v_tx IS NULL THEN
        RAISE EXCEPTION 'ledger: the credit for payment % left no ledger row', v_payment.id USING ERRCODE = 'PL404';
    END IF;
    -- A card top-up of a shared wallet is a contribution, recorded exactly as finance.transfer_funds
    -- records one (`add_funds`, the payer as the actor, what actually arrived) and in the same
    -- transaction as the credit — so the contribution ledger never misses card money (BUSINESSES_AUDIT
    -- BF25). An escrow lock's credit is not a contribution: it is held for the stage at once.
    IF v_payment.purpose = 'wallet_topup' AND v_wallet.owner_type IN ('team', 'business', 'enterprise') THEN
        INSERT INTO finance.ledger_audit (wallet_id, actor_user_id, action, amount_cents, currency, ref_table, ref_id, metadata)
        VALUES (v_wallet.id, v_payment.created_by, 'add_funds', p_amount_received, v_wallet.currency,
                'inbound_payments', v_payment.id, pg_catalog.jsonb_build_object('kind', 'card_topup'));
    END IF;

    UPDATE finance.inbound_payments
       SET status = 'succeeded',
           amount_received_cents = p_amount_received,
           succeeded_at = pg_catalog.now(),
           transaction_id = v_tx,
           failure_reason = NULL,
           livemode = p_livemode,
           updated_at = pg_catalog.now()
     WHERE id = v_payment.id
    RETURNING * INTO v_payment;

    IF v_payment.purpose = 'escrow_lock' THEN
        IF v_payment.project_stage_id IS NULL THEN
            v_lock_status := 'failed';
            v_lock_error := 'The stage this payment was for no longer exists; the money is in the wallet.';
        ELSIF p_amount_received < v_payment.amount_cents THEN
            v_lock_status := 'failed';
            v_lock_error := 'Less arrived than the stage needs; the money is in the wallet.';
        ELSE
            SELECT ps.project_id INTO v_project
              FROM projects.project_stages ps WHERE ps.id = v_payment.project_stage_id;
            v_prev_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
            BEGIN
                PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_payment.created_by::text, true);
                -- Paid in the payer's own currency (Decision #435): the spend gate counts what leaves the
                -- paying wallet, the bound quote converts it, and the lock below holds from the result.
                IF v_payment.fx_quote_id IS NOT NULL THEN
                    SELECT * INTO v_quote FROM finance.fx_quotes q WHERE q.id = v_payment.fx_quote_id;
                    PERFORM finance.fn_assert_business_spend(v_wallet.id, v_payment.created_by, v_quote.from_minor,
                        v_quote.ref_table, v_quote.ref_id);
                    v_conv := finance.fn_execute_fx_quote(v_quote.id, v_wallet.id, 'inbound_payments', v_payment.id, true);
                    PERFORM finance.fn_carry_spend_cover(v_wallet.id, v_conv.to_wallet_id, v_conv.to_minor);
                END IF;
                IF v_payment.revision_id IS NOT NULL THEN
                    -- One paid revision round (Decision #199): its escrow is held and the round opens.
                    v_escrows := ARRAY[(projects.fund_paid_revision(v_payment.revision_id) ->> 'escrow_id')::uuid];
                ELSIF v_payment.ticket_id IS NOT NULL THEN
                    -- One ticket (Decision #166): only its escrow is held; the stage's status is untouched.
                    v_escrows := ARRAY[(projects.fund_ticket(v_project, v_payment.ticket_id) ->> 'escrow_id')::uuid];
                ELSE
                    -- Held at the figure the payment was taken for (FCA N8): the stage's need when the
                    -- intent was made, or what the bound quote converted it to. A stage re-priced since
                    -- refuses (PC409 `price_changed`) and the money stays in the wallet.
                    PERFORM projects.fund_stage(v_project, v_payment.project_stage_id,
                        CASE WHEN v_conv.id IS NOT NULL THEN v_conv.to_minor
                             ELSE v_payment.amount_cents - v_payment.topup_remainder_cents END);
                    -- now() is the transaction's start instant, so equality picks out exactly the escrows
                    -- this settlement created — the ones a chargeback against this payment must freeze.
                    SELECT COALESCE(pg_catalog.array_agg(e.id ORDER BY e.id), '{}') INTO v_escrows
                      FROM finance.escrows e
                     WHERE e.project_stage_id = v_payment.project_stage_id
                       AND e.status = 'held'
                       AND e.created_at = pg_catalog.now();
                END IF;
                IF v_conv.id IS NOT NULL THEN
                    PERFORM finance.fn_stamp_escrow_fx(v_conv.id, v_escrows);
                    PERFORM finance.fn_close_spend_cover(v_conv.to_wallet_id);
                END IF;
                v_lock_status := 'locked';
            EXCEPTION WHEN OTHERS THEN
                v_lock_status := 'failed';
                v_lock_error := pg_catalog.left(SQLERRM, 400);
            END;
            PERFORM pg_catalog.set_config('request.jwt.claim.sub', COALESCE(v_prev_sub, ''), true);
        END IF;
        UPDATE finance.inbound_payments
           SET lock_status = v_lock_status,
               lock_error = CASE WHEN v_lock_status = 'failed' THEN v_lock_error END,
               locked_escrow_ids = v_escrows,
               updated_at = pg_catalog.now()
         WHERE id = v_payment.id
        RETURNING * INTO v_payment;
    END IF;

    -- A top-up that pays for a checkout (Decision #153) places that order now, AS THE PAYER, under the
    -- order key the browser would use — the same claim swap and subtransaction as the escrow lock above.
    -- If the browser placed it first (or places it later), place_wallet_order replays on the key and no
    -- second order exists. The payment's amount, less what the card minimum added, is the expected
    -- total, so an order that now nets to
    -- anything else is refused rather than drawing the difference from the wallet's existing balance.
    -- A refusal (a price that moved, a line no longer for sale, a spending limit)
    -- rolls back only the order: the money stays in the wallet, the reason is recorded, and the
    -- browser's own attempt re-asks under the same key and shows it.
    IF v_payment.purpose = 'wallet_topup' AND v_payment.checkout IS NOT NULL THEN
        v_prev_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
        BEGIN
            PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_payment.created_by::text, true);
            v_order := finance.place_wallet_order(
                (v_payment.checkout ->> 'basket_id')::uuid,
                ARRAY(SELECT pg_catalog.jsonb_array_elements_text(v_payment.checkout -> 'item_ids')::uuid),
                v_payment.checkout ->> 'currency',
                v_payment.checkout -> 'units',
                v_payment.checkout ->> 'promo_code',
                v_payment.checkout ->> 'order_key',
                COALESCE((SELECT q.to_minor FROM finance.fx_quotes q WHERE q.id = v_payment.fx_quote_id),
                    v_payment.amount_cents - v_payment.topup_remainder_cents),
                v_payment.fx_quote_id,
                v_payment.checkout ->> 'tax_calculation_ref'
            );
            v_order_id := (v_order ->> 'order_id')::uuid;
            IF v_order_id IS NULL THEN
                v_order_error := 'The order could not be confirmed.';
            END IF;
        EXCEPTION WHEN OTHERS THEN
            v_order_error := pg_catalog.left(SQLERRM, 400);
        END;
        PERFORM pg_catalog.set_config('request.jwt.claim.sub', COALESCE(v_prev_sub, ''), true);
        UPDATE finance.inbound_payments
           SET order_id = v_order_id,
               order_error = v_order_error,
               updated_at = pg_catalog.now()
         WHERE id = v_payment.id
        RETURNING * INTO v_payment;
    END IF;

    -- A business's From-wallet queue is retried by a top-up made for a purchase only now
    -- (finance.fn_wallet_watch skips its credit): the purchase has had the money first, and what it
    -- left — all of it when the purchase was refused — is then a credit like any other.
    IF v_wallet.owner_type = 'business' AND (v_payment.purpose = 'escrow_lock' OR v_payment.checkout IS NOT NULL) THEN
        PERFORM finance.fn_auto_fund_drain(v_wallet.id);
    END IF;

    v_unapplied := CASE
        WHEN v_lock_status = 'failed' THEN 'The escrow could not be held: ' || COALESCE(v_lock_error, 'unknown reason')
        WHEN v_order_error IS NOT NULL THEN 'The order could not be placed: ' || v_order_error
    END;
    IF v_unapplied IS NOT NULL THEN
        UPDATE finance.inbound_payments
           SET status = 'settled_unapplied',
               unapplied_reason = pg_catalog.left(v_unapplied, 400),
               updated_at = pg_catalog.now()
         WHERE id = v_payment.id
        RETURNING * INTO v_payment;
    END IF;

    PERFORM comms.fn_notify(
        v_payment.created_by,
        CASE WHEN v_lock_status = 'locked' THEN 'escrow.funded' ELSE 'wallet.topup_succeeded' END,
        CASE
            WHEN v_lock_status = 'locked' THEN 'Stage funded'
            WHEN v_unapplied IS NOT NULL THEN 'Payment received — the funds are in your wallet'
            WHEN v_order_id IS NOT NULL THEN 'Payment received — order placed'
            ELSE 'Top-up received'
        END,
        CASE
            WHEN v_lock_status = 'locked' THEN 'Your card payment arrived and the stage''s escrow is secured.'
            WHEN v_lock_status = 'failed' THEN 'Your card payment arrived and the funds are in your wallet, but the escrow could not be held: ' || COALESCE(v_lock_error, 'unknown reason')
            WHEN v_order_error IS NOT NULL THEN 'Your payment arrived and the funds are in your wallet, but the order could not be placed: ' || v_order_error
            WHEN v_order_id IS NOT NULL THEN 'Your payment arrived and your order has been placed.'
            ELSE 'Your card payment has been added to your wallet.'
        END,
        'inbound_payments',
        v_payment.id,
        pg_catalog.jsonb_build_object('amount_cents', p_amount_received, 'currency', v_payment.currency,
            'status', v_payment.status)
    );

    RETURN finance.fn_complete_stripe_event(p_event_id, pg_catalog.jsonb_build_object(
        'outcome', 'applied',
        'payment_id', v_payment.id,
        'transaction_id', v_tx,
        'status', v_payment.status,
        'unapplied_reason', v_payment.unapplied_reason,
        'lock_status', v_payment.lock_status,
        'locked_escrow_ids', pg_catalog.to_jsonb(v_payment.locked_escrow_ids),
        'order_id', v_payment.order_id,
        'order_error', v_payment.order_error
    ));
END;
$function$;

CREATE OR REPLACE FUNCTION finance.update_deposit_rule(p_rule uuid, p_active boolean DEFAULT NULL::boolean, p_amount_cents bigint DEFAULT NULL::bigint, p_archive boolean DEFAULT false)
 RETURNS finance.deposit_rules
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_rule finance.deposit_rules;
    v_before finance.deposit_rules;
    v_wallet finance.wallets;
    v_method finance.payment_methods;
    v_archive boolean := COALESCE(p_archive, false);
    v_reprices boolean;
    v_resumes boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'auth: sign in to change a recurring deposit' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_rule FROM finance.deposit_rules WHERE id = p_rule FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'rule: that recurring deposit does not exist' USING ERRCODE = 'P0002';
    END IF;
    SELECT * INTO v_wallet FROM finance.wallets WHERE id = v_rule.wallet_id;
    IF NOT (
        (v_wallet.owner_type IN ('user', 'freelancer') AND v_wallet.owner_id = v_uid)
        OR (
            v_wallet.owner_type IN ('team', 'business', 'enterprise')
            AND finance.fn_has_vault_capability(v_wallet.id, v_uid, 'add_funds'::finance.vault_capability)
        )
    ) THEN
        RAISE EXCEPTION 'auth: you can''t change recurring deposits on this wallet' USING ERRCODE = '42501';
    END IF;
    IF v_rule.archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'rule: this recurring deposit is archived — set up a new one' USING ERRCODE = '55000';
    END IF;
    IF p_amount_cents IS NOT NULL AND p_amount_cents <= 0 THEN
        RAISE EXCEPTION 'amountMinor: enter an amount to deposit' USING ERRCODE = '22023';
    END IF;
    IF v_archive AND (p_active IS TRUE OR p_amount_cents IS NOT NULL) THEN
        RAISE EXCEPTION 'archive: archiving a recurring deposit changes nothing else' USING ERRCODE = '22023';
    END IF;

    v_reprices := p_amount_cents IS NOT NULL AND p_amount_cents <> v_rule.amount_cents;
    v_resumes := NOT v_archive AND p_active IS TRUE AND NOT v_rule.active;
    IF NOT v_archive AND NOT v_reprices AND NOT v_resumes
       AND (p_active IS NULL OR p_active = v_rule.active) THEN
        RETURN v_rule;
    END IF;

    IF v_reprices THEN
        PERFORM finance.fn_assert_min_card_payment(p_amount_cents, v_wallet.currency);
    END IF;
    IF v_reprices OR v_resumes THEN
        IF v_wallet.owner_type = 'business' THEN
            PERFORM org.fn_assert_business_not_archived(v_wallet.owner_id);
        ELSIF v_wallet.owner_type = 'team' THEN
            PERFORM org.fn_assert_team_not_archived(v_wallet.owner_id);
        END IF;
        SELECT * INTO v_method FROM finance.payment_methods WHERE id = v_rule.source_method_id;
        IF NOT FOUND OR v_method.status <> 'active' OR v_method.provider <> 'stripe'
           OR v_method.method_role NOT IN ('funding', 'both') THEN
            RAISE EXCEPTION 'sourceMethodId: the card this deposit charged is gone — set up a new one'
                USING ERRCODE = '55000';
        END IF;
        IF NOT (
            (v_method.owner_type = v_wallet.owner_type AND v_method.owner_id = v_wallet.owner_id)
            OR (v_method.owner_type IN ('user', 'freelancer') AND v_method.owner_id = v_uid)
        ) THEN
            RAISE EXCEPTION 'sourceMethodId: this deposit charges another member''s card — set up your own instead'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    v_before := v_rule;
    UPDATE finance.deposit_rules d
       SET amount_cents = COALESCE(p_amount_cents, d.amount_cents),
           active = CASE WHEN v_archive THEN false ELSE COALESCE(p_active, d.active) END,
           archived_at = CASE WHEN v_archive THEN pg_catalog.now() END,
           created_by = CASE WHEN v_reprices OR v_resumes THEN v_uid ELSE d.created_by END,
           -- A resumed rule starts clean and is not charged for the periods it sat paused.
           failure_count = CASE WHEN v_resumes THEN 0 ELSE d.failure_count END,
           last_error = CASE WHEN v_resumes THEN NULL ELSE d.last_error END,
           next_run_at = CASE
               WHEN v_resumes AND d.interval <> 'below_floor' AND d.next_run_at <= pg_catalog.now()
                   THEN pg_catalog.now()
                        + CASE d.interval WHEN 'weekly' THEN interval '1 week' ELSE interval '1 month' END
               ELSE d.next_run_at
           END
     WHERE d.id = v_rule.id
    RETURNING * INTO v_rule;

    INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
    VALUES (
        v_uid,
        CASE WHEN v_archive THEN 'deposit_rule.archived' ELSE 'deposit_rule.updated' END,
        'finance.deposit_rules',
        v_rule.id,
        pg_catalog.jsonb_build_object(
            'wallet_id', v_rule.wallet_id,
            'amount_cents', pg_catalog.jsonb_build_object('from', v_before.amount_cents, 'to', v_rule.amount_cents),
            'active', pg_catalog.jsonb_build_object('from', v_before.active, 'to', v_rule.active),
            'created_by', pg_catalog.jsonb_build_object('from', v_before.created_by, 'to', v_rule.created_by)
        )
    );
    RETURN v_rule;
END;
$function$;

CREATE OR REPLACE FUNCTION marketplace.get_listing_promotion(p_listing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_row catalogue.listings;
    v_live record;
    v_elsewhere record;
    v_slot record;
    v_earned record;
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION 'Sign in to see this listing''s promotion' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing (p_listing) THEN
        RAISE EXCEPTION 'Only the listing''s seller can see its promotion' USING ERRCODE = '42501';
    END IF;

    SELECT f.* INTO v_live
      FROM marketplace.fn_live_listing_promotions (v_row.owner_team_id, v_row.owner_user_id) f
     WHERE f.listing_id = p_listing
     LIMIT 1;
    SELECT f.listing_id, f.ends_at, l.title,
           COALESCE (b.slug, p.slug) AS slug
      INTO v_elsewhere
      FROM marketplace.fn_live_listing_promotions (v_row.owner_team_id, v_row.owner_user_id) f
      JOIN catalogue.listings l ON l.id = f.listing_id
      LEFT JOIN marketplace.service_blueprints b ON b.id = l.service_blueprint_id
      LEFT JOIN catalogue.products p ON p.id = l.product_id
     WHERE f.listing_id <> p_listing
     LIMIT 1;
    SELECT * INTO v_slot FROM marketplace.fn_promotion_allocation (v_row.owner_team_id, v_row.owner_user_id);
    SELECT * INTO v_earned FROM marketplace.fn_earned_promotions (v_row.owner_team_id, v_row.owner_user_id);

    RETURN pg_catalog.jsonb_build_object(
        'listing_id', p_listing,
        'entitled', finance.fn_has_entitlement (
            CASE WHEN v_row.owner_team_id IS NULL THEN 'user' ELSE 'team' END,
            COALESCE (v_row.owner_team_id, v_row.owner_user_id),
            'promoted_placement'::finance.entitlement_key
        ),
        'subject', CASE WHEN v_row.owner_team_id IS NULL THEN 'user' ELSE 'team' END,
        'published', v_row.status::text = 'published',
        -- What the next promotion would spend and how long it would run; NULL when no slot is free.
        'allocation', v_slot.allocation,
        'flight_days', EXTRACT(DAY FROM CASE v_slot.allocation
            WHEN 'earned' THEN marketplace.fn_earned_promotion_flight ()
            ELSE marketplace.fn_promotion_flight () END)::integer,
        'earned', pg_catalog.jsonb_build_object(
            'per_quarter', v_earned.per_quarter, 'used', v_earned.used, 'renews_at', v_earned.renews_at),
        'live', CASE WHEN v_live.placement_id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
            'placement_id', v_live.placement_id,
            'surface', v_live.surface,
            'starts_at', v_live.starts_at,
            'ends_at', v_live.ends_at,
            'allocation', v_live.allocation
        ) END,
        'elsewhere', CASE WHEN v_elsewhere.listing_id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
            'listing_id', v_elsewhere.listing_id,
            'slug', v_elsewhere.slug,
            'title', v_elsewhere.title,
            'ends_at', v_elsewhere.ends_at
        ) END
    );
END;
$function$;

CREATE OR REPLACE FUNCTION marketplace.promote_listing(p_listing uuid, p_surface text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid ();
    v_row catalogue.listings;
    v_subject_type text;
    v_subject uuid;
    v_live uuid;
    v_slot record;
    v_id uuid;
    v_starts timestamp with time zone := pg_catalog.now ();
    v_ends timestamp with time zone;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to promote a listing' USING ERRCODE = '42501';
    END IF;
    IF p_surface IS NULL OR p_surface NOT IN ('explore_home', 'explore_results') THEN
        RAISE EXCEPTION 'A listing is promoted on the Explore home or in search results' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing (p_listing) THEN
        RAISE EXCEPTION 'Only the listing''s seller can promote it' USING ERRCODE = '42501';
    END IF;
    PERFORM org.fn_assert_adult (v_uid);
    IF v_row.status::text <> 'published' THEN
        RAISE EXCEPTION 'Publish this listing before promoting it' USING ERRCODE = 'PG422';
    END IF;

    v_subject_type := CASE WHEN v_row.owner_team_id IS NULL THEN 'user' ELSE 'team' END;
    v_subject := COALESCE (v_row.owner_team_id, v_row.owner_user_id);

    PERFORM pg_catalog.pg_advisory_xact_lock (pg_catalog.hashtextextended ('marketplace.promotion:' || v_subject::text, 0));
    SELECT f.placement_id INTO v_live
      FROM marketplace.fn_live_listing_promotions (v_row.owner_team_id, v_row.owner_user_id) f
     WHERE f.listing_id = p_listing
     LIMIT 1;
    SELECT * INTO v_slot FROM marketplace.fn_promotion_allocation (v_row.owner_team_id, v_row.owner_user_id);
    IF v_live IS NOT NULL OR v_slot.refusal = 'promotion_live' THEN
        RAISE EXCEPTION 'A promotion is already running — stop it or let it end first'
            USING ERRCODE = 'PC409', HINT = 'promotion_live', DETAIL = COALESCE (v_live, v_slot.live_id)::text;
    END IF;
    IF v_slot.refusal = 'earned_used' THEN
        RAISE EXCEPTION 'You''ve used this quarter''s earned promotions'
            USING ERRCODE = 'PC409', HINT = 'earned_used';
    END IF;
    IF v_slot.allocation IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'PK402', HINT = 'promoted_placement',
            MESSAGE = CASE v_subject_type
                WHEN 'team' THEN 'Promotion is part of Pro Team, or earned at Trusted Standing'
                ELSE 'Promotion is part of Pro, or earned at Trusted Standing'
            END;
    END IF;

    v_ends := v_starts + CASE v_slot.allocation
        WHEN 'earned' THEN marketplace.fn_earned_promotion_flight ()
        ELSE marketplace.fn_promotion_flight () END;
    INSERT INTO marketplace.promoted_placements
        (sponsor_user_id, entity_type, entity_id, surface, starts_at, ends_at, spend_cents, currency, allocation)
    VALUES
        (v_uid, v_row.kind::text, COALESCE (v_row.service_blueprint_id, v_row.product_id), p_surface,
         v_starts, v_ends, 0, 'GBP', v_slot.allocation)
    RETURNING id INTO v_id;

    UPDATE catalogue.listings SET promoted = true WHERE id = p_listing AND NOT promoted;

    RETURN pg_catalog.jsonb_build_object(
        'placement_id', v_id,
        'listing_id', p_listing,
        'surface', p_surface,
        'starts_at', v_starts,
        'ends_at', v_ends,
        'allocation', v_slot.allocation
    );
END;
$function$;

CREATE OR REPLACE FUNCTION org.fn_export_invoices(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    SELECT jsonb_build_object(
        'issued', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object('id', i.id, 'invoice_type', i.invoice_type,
                       'status', i.status, 'currency', i.currency, 'subtotal_cents', i.subtotal_cents,
                       'platform_fee_cents', i.platform_fee_cents, 'tax_cents', i.tax_cents,
                       'total_cents', i.total_cents, 'amount_due_cents', i.amount_due_cents,
                       'billing_period_start', i.billing_period_start, 'billing_period_end', i.billing_period_end,
                       'due_date', i.due_date, 'paid_at', i.paid_at, 'created_at', i.created_at)
                       ORDER BY i.created_at, i.id), '[]'::jsonb)
              FROM finance.invoices i WHERE i.issue_from_profile = p_user),
        'statements', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object('period_start', s.period_start, 'period_end', s.period_end,
                       'currency', s.currency, 'opening_balance_cents', s.opening_balance_cents,
                       'closing_balance_cents', s.closing_balance_cents, 'total_in_cents', s.total_in_cents,
                       'total_out_cents', s.total_out_cents, 'total_fees_cents', s.total_fees_cents,
                       'status', s.status, 'issued_at', s.issued_at) ORDER BY s.period_start, s.currency), '[]'::jsonb)
              FROM finance.statements s
             WHERE s.owner_type IN ('user', 'freelancer') AND s.owner_id = p_user),
        'orders', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object('reference', o.reference, 'status', o.status,
                       'placed_at', o.placed_at, 'currency', o.currency, 'subtotal_minor', o.subtotal_minor,
                       'creator_discount_minor', o.creator_discount_minor,
                       'promo_discount_minor', o.promo_discount_minor, 'promo_code', o.promo_code,
                       'client_fee_minor', o.client_fee_minor,
                       'platform_fee_minor', o.platform_fee_minor, 'tax_minor', o.tax_minor,
                       'total_minor', o.total_minor, 'charged_minor', o.charged_minor,
                       'payment_method_label', o.payment_method_label, 'created_at', o.created_at)
                       ORDER BY o.created_at, o.reference), '[]'::jsonb)
              FROM finance.orders o WHERE o.owner_type = 'user' AND o.owner_id = p_user));
$function$;

CREATE OR REPLACE FUNCTION org.fn_purge_due_deletions(p_limit integer DEFAULT 100)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_req org.deletion_requests;
    v_blockers text[];
    v_done integer := 0;
BEGIN
    FOR v_req IN
        SELECT * FROM org.deletion_requests d
         WHERE d.status = 'scheduled' AND d.scheduled_for <= now()
         ORDER BY d.scheduled_for
         LIMIT GREATEST(COALESCE(p_limit, 100), 1)
         FOR UPDATE SKIP LOCKED
    LOOP
        v_blockers := org.fn_account_blockers(v_req.user_id, v_req.scope, true);
        IF cardinality(v_blockers) > 0 THEN
            UPDATE org.deletion_requests
               SET metadata = metadata || jsonb_build_object(
                       'deferred_at', now(), 'deferred_by', to_jsonb(v_blockers))
             WHERE id = v_req.id;
            CONTINUE;
        END IF;

        IF v_req.scope = 'freelancer_profile' THEN
            PERFORM org.fn_erase_freelancer_profile(v_req.user_id);
        ELSE
            PERFORM org.fn_erase_account(v_req.user_id);
        END IF;

        UPDATE org.deletion_requests SET status = 'completed', completed_at = now() WHERE id = v_req.id;
        -- The tombstone a restore replays (ERA4): who, which scope, when, and nothing else.
        INSERT INTO security.erasure_log (subject_id, scope, erased_at)
        VALUES (v_req.user_id, v_req.scope, now())
        ON CONFLICT DO NOTHING;
        INSERT INTO security.audit_logs (user_id, action, entity_table, entity_id, metadata)
        VALUES (v_req.user_id, 'account.erasure_completed', 'org.deletion_requests', v_req.id,
                jsonb_build_object('scope', v_req.scope));
        v_done := v_done + 1;
    END LOOP;
    RETURN v_done;
END;
$function$;

CREATE OR REPLACE FUNCTION org.get_workspace_detail(p_kind text, p_handle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_e record;
    v_caps org.workspace_capability[];
    v_member uuid;
    v_rank integer;
    v_member_role_id uuid;
    v_cap_default numeric;
    v_blockers jsonb := '[]'::jsonb;
    -- Business only (BB9).
    v_currency text;
    v_wallet uuid;
    v_active boolean := false;
    v_verified boolean := false;
    v_spender boolean := false;
    v_sees_spend boolean := false;
    v_sees_money boolean := false;
    -- Team only (Decision #337, ruling M4).
    v_sees_ready boolean := false;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    IF p_kind = 'team' THEN
        SELECT t.id, t.name, t.slug, t.avatar_file_id AS avatar, t.banner_file_id AS banner, t.headline,
               t.status, t.owner_user_id, t.created_at, t.treasury_wallet_id, t.visibility,
               NULL::text AS currency, NULL::finance.kyc_status AS kyb_status, NULL::timestamptz AS kyb_verified_at
          INTO v_e FROM org.teams t
         WHERE lower(t.slug) = lower(btrim(COALESCE(p_handle, '')))
            OR t.id = CASE WHEN p_handle ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p_handle::uuid END;
    ELSIF p_kind = 'business' THEN
        SELECT b.id, b.name, b.slug, b.logo_file_id AS avatar, b.banner_file_id AS banner, b.headline,
               b.status, b.owner_user_id, b.created_at, NULL::uuid AS treasury_wallet_id, b.visibility,
               b.default_currency AS currency, b.kyb_status, b.kyb_verified_at
          INTO v_e FROM org.business_profiles b
         WHERE lower(b.slug) = lower(btrim(COALESCE(p_handle, '')))
            OR b.id = CASE WHEN p_handle ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p_handle::uuid END;
    ELSE
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'kind: choose a team or a business';
    END IF;
    IF v_e.id IS NULL THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;
    SELECT s.member_id, s.rank INTO v_member, v_rank FROM org.fn_member_seat(p_kind, v_e.id, v_uid) s;
    IF v_member IS NULL THEN
        RETURN jsonb_build_object('status', 'forbidden', 'id', v_e.id);
    END IF;
    v_caps := org.fn_member_capabilities(p_kind, v_e.id, v_uid);
    v_sees_ready := p_kind = 'team'
        AND v_caps && ARRAY['invite_members', 'bind_seat']::org.workspace_capability[];
    SELECT x.role_id INTO v_member_role_id FROM (
        SELECT m.role_id FROM org.team_members m WHERE m.id = v_member
        UNION ALL SELECT m.role_id FROM org.business_members m WHERE m.id = v_member) x;
    SELECT (p.value #>> '{}')::numeric INTO v_cap_default FROM security.platform_params p WHERE p.key = 'global_workload_cap_default';
    v_cap_default := COALESCE(v_cap_default, 10.00);
    IF p_kind = 'business' THEN
        -- The policy wallet is the one in the business's default currency (save_spend_policy's default).
        v_currency := upper(v_e.currency);
        SELECT w.id INTO v_wallet FROM finance.wallets w
         WHERE w.owner_type = 'business' AND w.owner_id = v_e.id AND upper(w.currency) = v_currency;
        v_active := v_e.status = 'active';
        v_verified := finance.fn_business_kyb_verified(v_e.id);
        -- Vault `spend` is what request_spend_approval and place_wallet_order check; before the wallet
        -- exists, the workspace right it will be projected from.
        v_spender := CASE WHEN v_wallet IS NOT NULL
            THEN finance.fn_has_vault_capability(v_wallet, v_uid, 'spend'::finance.vault_capability)
            ELSE 'spend_funds' = ANY (v_caps) END;
        v_sees_spend := v_caps && ARRAY['spend_funds', 'manage_finances', 'approve_spend']::org.workspace_capability[];
        v_sees_money := v_caps && ARRAY['contribute_funds', 'spend_funds', 'manage_finances']::org.workspace_capability[];
    END IF;
    -- The archive door's own blocker list, for the people it would refuse (Settings lists them first).
    IF 'archive_entity' = ANY (v_caps) THEN
        v_blockers := CASE p_kind
            WHEN 'team' THEN org.fn_team_archive_blockers(v_e.id)
            ELSE org.fn_business_archive_blockers(v_e.id) END;
    END IF;

    RETURN jsonb_build_object(
        'status', 'ok',
        'id', v_e.id,
        'name', v_e.name,
        'handle', v_e.slug,
        'avatar_file_id', v_e.avatar,
        'banner_file_id', v_e.banner,
        'headline', COALESCE(v_e.headline, ''),
        'entity_status', v_e.status,
        'visibility', v_e.visibility,
        'owner_user_id', v_e.owner_user_id,
        'created_at', v_e.created_at,
        'verification', org.fn_workspace_verification(p_kind, v_e.id),
        'viewer', jsonb_build_object('member_id', v_member, 'role_id', v_member_role_id, 'capabilities', to_jsonb(v_caps)),
        'members', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', m.id,
                'user_id', m.user_id,
                'role_id', m.role_id,
                'role', m.role,
                'status', m.status,
                'granted', to_jsonb(m.granted),
                'revoked', to_jsonb(m.revoked),
                'joined_at', m.joined_at,
                'title', m.title,
                'reports_to', m.reports_to,
                'is_self', m.user_id = v_uid,
                'email', CASE WHEN m.user_id = v_uid THEN (
                    SELECT e.email FROM org.user_emails e WHERE e.user_id = v_uid ORDER BY e.is_primary DESC NULLS LAST LIMIT 1) END,
                'wi', (SELECT COALESCE(sum(t.workload_intensity), 0) FROM projects.tickets t
                        WHERE t.current_assignee_id = m.user_id
                          AND t.status::text IN ('claimed', 'in_progress', 'in_review', 'reported_hidden')),
                'wi_cap', COALESCE(fp.max_workload_intensity, v_cap_default),
                'availability', fp.availability_status,
                -- Whether they can be paid (M4): a team's, to whoever invites or seats; else own row only.
                'payout_ready', CASE WHEN p_kind = 'team' AND (v_sees_ready OR m.user_id = v_uid)
                    THEN finance.fn_freelancer_payout_ready(m.user_id) END,
                -- Payout stakes are for the people who run payouts (Decision #233), as the `payout`
                -- block is: everybody else reads none, not merely a hidden column.
                'share_bp', CASE WHEN 'manage_finances' = ANY (v_caps) THEN ca.percent_bp END,
                'share_held', CASE WHEN 'manage_finances' = ANY (v_caps) THEN ca.held END
            ) ORDER BY org.fn_preset_rank(m.role) DESC, m.joined_at), '[]'::jsonb)
            FROM (
                SELECT x.id, x.user_id, x.role_id, x.role, x.status, x.granted_capabilities AS granted,
                       x.revoked_capabilities AS revoked, x.joined_at, x.title, x.reports_to
                  FROM org.team_members x WHERE p_kind = 'team' AND x.team_id = v_e.id AND x.status = 'active'
                UNION ALL
                SELECT x.id, x.user_id, x.role_id, x.role, x.status, x.granted_capabilities, x.revoked_capabilities,
                       x.joined_at, x.title, x.reports_to
                  FROM org.business_members x WHERE p_kind = 'business' AND x.business_id = v_e.id AND x.status = 'active'
            ) m
            LEFT JOIN org.freelancer_profiles fp ON fp.user_id = m.user_id
            LEFT JOIN finance.contribution_agreements ca
                   ON p_kind = 'team' AND ca.team_id = v_e.id AND ca.member_user_id = m.user_id),
        'roles', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', r.id,
                'name', r.name,
                'summary', r.summary,
                'preset', r.preset,
                'base_preset', r.base_preset,
                'capabilities', to_jsonb(org.fn_role_capabilities(p_kind, r.preset, r.capabilities)),
                'member_count', (SELECT count(*) FROM (
                    SELECT 1 FROM org.team_members x WHERE x.role_id = r.id AND x.status = 'active'
                    UNION ALL SELECT 1 FROM org.business_members x WHERE x.role_id = r.id AND x.status = 'active') c),
                -- org.archive_workspace_role's second refusal, counted as it counts: a count, never the
                -- invitees, and only for the people who may archive a role.
                'pending_invites', CASE WHEN 'manage_roles' = ANY (v_caps) THEN (
                    SELECT count(*) FROM org.org_invitations i
                     WHERE (i.team_role_id = r.id OR i.business_role_id = r.id) AND i.status = 'pending') END
            ) ORDER BY r.preset IS NULL, org.fn_preset_rank(r.base_preset) DESC, r.name), '[]'::jsonb)
            FROM (
                SELECT x.id, x.name, x.summary, x.preset, x.base_preset, x.capabilities
                  FROM org.team_roles x WHERE p_kind = 'team' AND x.team_id = v_e.id AND x.archived_at IS NULL
                UNION ALL
                SELECT x.id, x.name, x.summary, x.preset, x.base_preset, x.capabilities
                  FROM org.business_roles x WHERE p_kind = 'business' AND x.business_id = v_e.id AND x.archived_at IS NULL
            ) r),
        -- The outgoing queue is for the people who run invitations; everybody else sees none.
        'invites', CASE WHEN 'invite_members' = ANY (v_caps) THEN (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', i.id,
                'target_user_id', i.target_user_id,
                'target_handle', i.target_handle,
                'target_email', i.target_email,
                'role_id', COALESCE(i.team_role_id, i.business_role_id),
                'note', i.note,
                'created_at', i.created_at,
                'expires_at', i.expires_at,
                -- Whether the invitee could be paid if they accepted (M4); NULL for an address with no
                -- account yet, and for a business.
                'payout_ready', CASE WHEN p_kind = 'team' AND i.target_user_id IS NOT NULL
                    THEN finance.fn_freelancer_payout_ready(i.target_user_id) END
            ) ORDER BY i.created_at DESC), '[]'::jsonb)
            FROM org.org_invitations i
            WHERE COALESCE(i.team_id, i.business_id) = v_e.id AND i.status = 'pending') ELSE '[]'::jsonb END,
        -- The ask-to-join link and the requests it filed (Decision #318), for the same people as the
        -- queue: the link is a capability, so nobody else reads its token.
        'invite_link', CASE WHEN 'invite_members' = ANY (v_caps) THEN (
            SELECT org.fn_invite_link_json(l) FROM org.org_invite_links l
             WHERE COALESCE(l.team_id, l.business_id) = v_e.id AND l.status = 'active') END,
        'join_requests', CASE WHEN 'invite_members' = ANY (v_caps) THEN (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', r.id,
                'requester_user_id', r.requester_user_id,
                'role_id', COALESCE(r.team_role_id, r.business_role_id),
                'message', r.message,
                'via_link', r.invite_link_id IS NOT NULL,
                'created_at', r.created_at
            ) ORDER BY r.created_at), '[]'::jsonb)
            FROM org.org_join_requests r
            WHERE COALESCE(r.team_id, r.business_id) = v_e.id AND r.status = 'pending') ELSE '[]'::jsonb END,
        -- A team's seats as fn_assert_seat counts them, beside its plan's cap (NULL = unlimited). A
        -- business is not seat-capped, so it answers none.
        'seats', CASE WHEN p_kind = 'team' THEN jsonb_build_object(
            'used', org.fn_team_seats_used(v_e.id),
            'limit', finance.fn_effective_limit('team', v_e.id, 'team_seats'::finance.entitlement_key)
        ) END,
        -- A business's managers (Decision #230 (b), BU7) as finance.fn_assert_business_entitlement counts
        -- them — admins and members whose role or grants manage projects, plus the pending, unexpired
        -- invitations that offer such a seat — beside the ceiling it refuses past. `limit` is NULL while
        -- the plan gates are off or the plan is unlimited (nothing would refuse). Answered to every
        -- member, as a team's seats are; a team answers none.
        'managers', CASE WHEN p_kind = 'business' THEN jsonb_build_object(
            'used', finance.fn_footprint_usage('business', v_e.id, 'business_managers'::finance.entitlement_key),
            'limit', CASE WHEN finance.fn_business_plan_gates_enforced()
                THEN finance.fn_business_gate_limit(v_e.id, 'business_managers'::finance.entitlement_key) END
        ) END,
        'standing', (SELECT l.label FROM org.entity_standing s JOIN org.standing_levels l ON l.level = s.level
                      WHERE p_kind = 'team' AND s.subject_type = 'team' AND s.subject_id = v_e.id),
        'projects', CASE p_kind
            WHEN 'team' THEN (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'slug', p.slug, 'title', p.title, 'status', p.status,
                    'client_business_id', p.client_business_id, 'owner_user_id', p.owner_user_id,
                    'stage_name', p.stage_name, 'stage_status', p.stage_status, 'due', p.due,
                    'stages_total', p.stages_total, 'stages_done', p.stages_done,
                    'client', (SELECT jsonb_build_object('name', pi.name, 'avatar_bucket', pi.avatar_bucket,
                                                         'avatar_path', pi.avatar_path)
                                 FROM org.profiles_index pi WHERE pi.entity_id = p.client_business_id)
                ) ORDER BY p.status = 'completed', p.updated_at DESC), '[]'::jsonb)
                FROM (
                    SELECT DISTINCT ON (pr.id) pr.id, pr.slug, pr.title, pr.status, pr.client_business_id, pr.owner_user_id,
                           pr.updated_at, ps.name AS stage_name, ps.status::text AS stage_status,
                           COALESCE(ps.file_due_date::timestamptz, ps.session_end_date::timestamptz) AS due,
                           (SELECT count(*) FROM projects.project_stages s2 WHERE s2.project_id = pr.id) AS stages_total,
                           (SELECT count(*) FROM projects.project_stages s2 WHERE s2.project_id = pr.id AND s2.status IN ('approved', 'paid')) AS stages_done
                      FROM projects.stage_assignments sa
                      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                      JOIN projects.projects pr ON pr.id = ps.project_id
                     WHERE sa.team_id = v_e.id AND sa.status NOT IN ('declined', 'cancelled')
                       -- An archived project leaves a team's list as it leaves a business's (#723).
                       AND pr.status <> 'archived'
                     ORDER BY pr.id, sa.created_at DESC
                ) p)
            ELSE (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'slug', pr.slug, 'title', pr.title, 'status', pr.status,
                    'client_business_id', pr.client_business_id, 'owner_user_id', pr.owner_user_id,
                    'stage_name', NULL, 'stage_status', NULL, 'due', NULL,
                    'stages_total', (SELECT count(*) FROM projects.project_stages s2 WHERE s2.project_id = pr.id),
                    'stages_done', (SELECT count(*) FROM projects.project_stages s2 WHERE s2.project_id = pr.id AND s2.status IN ('approved', 'paid')),
                    -- Who is delivering it: the teams by face, the individual freelancers by user id
                    -- (the service resolves people in its one party-card batch).
                    'provider_user_ids', (SELECT COALESCE(jsonb_agg(DISTINCT sa.freelancer_profile_id), '[]'::jsonb)
                        FROM projects.stage_assignments sa JOIN projects.project_stages s2 ON s2.id = sa.project_stage_id
                       WHERE s2.project_id = pr.id AND sa.team_id IS NULL AND sa.freelancer_profile_id IS NOT NULL
                         AND sa.status NOT IN ('declined', 'cancelled', 'released')),
                    'provider_teams', (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', pi.name,
                            'avatar_bucket', pi.avatar_bucket, 'avatar_path', pi.avatar_path) ORDER BY pi.name), '[]'::jsonb)
                        FROM org.profiles_index pi
                       WHERE pi.entity_id IN (
                           SELECT sa.team_id FROM projects.stage_assignments sa
                             JOIN projects.project_stages s2 ON s2.id = sa.project_stage_id
                            WHERE s2.project_id = pr.id AND sa.team_id IS NOT NULL
                              AND sa.status NOT IN ('declined', 'cancelled', 'released')))
                ) ORDER BY pr.status = 'completed', pr.updated_at DESC), '[]'::jsonb)
                FROM projects.projects pr
                WHERE pr.client_business_id = v_e.id AND pr.status NOT IN ('draft', 'archived')) END,
        -- A team's live stage assignments (not declined, cancelled, released or completed, on an active or
        -- on-hold project), one row per stage, with every active member holding claimed / in-progress /
        -- in-review tickets on it and their W_i there. Slugs address everything; the only ids are the
        -- assignees' user ids, which the service turns into faces and never forwards.
        'engagements', CASE WHEN p_kind = 'team' THEN (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'project_slug', g.project_slug, 'title', g.title,
                    'stage_slug', g.stage_slug, 'stage_title', g.stage_title,
                    'assignment_status', g.assignment_status, 'project_status', g.project_status,
                    'stage_cap', g.stage_cap,
                    'stage_wi', COALESCE(w.stage_wi, 0),
                    'assignees', COALESCE(w.assignees, '[]'::jsonb)
                ) ORDER BY g.updated_at DESC, g.project_slug, g.sort_order), '[]'::jsonb)
                FROM (
                    SELECT DISTINCT ON (ps.id) ps.id AS stage_id, pr.slug AS project_slug, pr.title,
                           ps.slug AS stage_slug, ps.name AS stage_title, sa.status AS assignment_status,
                           pr.status::text AS project_status, ps.max_concurrent_intensity AS stage_cap,
                           pr.updated_at, ps.sort_order
                      FROM projects.stage_assignments sa
                      JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                      JOIN projects.projects pr ON pr.id = ps.project_id
                     WHERE sa.team_id = v_e.id
                       AND sa.status NOT IN ('declined', 'cancelled', 'released', 'completed')
                       AND pr.status::text IN ('active', 'on_hold')
                     ORDER BY ps.id, sa.created_at DESC
                ) g
                LEFT JOIN LATERAL (
                    SELECT jsonb_agg(jsonb_build_object('user_id', a.user_id, 'stage_wi', a.stage_wi)
                               ORDER BY a.stage_wi DESC, a.user_id) AS assignees,
                           sum(a.stage_wi) AS stage_wi
                      FROM (
                          SELECT t.current_assignee_id AS user_id, sum(t.workload_intensity) AS stage_wi
                            FROM projects.tickets t
                            JOIN org.team_members tm ON tm.team_id = v_e.id AND tm.user_id = t.current_assignee_id
                                                    AND tm.status = 'active'
                           WHERE t.current_stage_id = g.stage_id
                             AND t.status::text IN ('claimed', 'in_progress', 'in_review', 'reported_hidden')
                           GROUP BY t.current_assignee_id
                      ) a
                ) w ON true)
            ELSE '[]'::jsonb END,
        -- The split rule, the vault wallet (the treasury wallet, else the fullest) and the projected release
        -- — the Payouts module's facts, for the people who run the team's money and nobody else — plus the
        -- templates the team's plan unlocks (one `split_template_<type>` flag each, the gate
        -- finance.save_split_rule applies, Decision #234) and every active member's vault capabilities
        -- (org.fn_vault_capabilities_for, the projection finance.vault_permissions holds).
        'payout', CASE WHEN p_kind = 'team' AND 'manage_finances' = ANY (v_caps) THEN jsonb_build_object(
                'rule', (SELECT jsonb_build_object('rule_type', r.rule_type, 'vault_bp', r.vault_bp,
                                                   'finder_user_id', r.finder_user_id, 'finder_bp', r.finder_bp)
                           FROM finance.split_rules r WHERE r.team_id = v_e.id AND r.active
                          ORDER BY r.created_at DESC LIMIT 1),
                'unlocked_templates', (SELECT COALESCE(jsonb_agg(t.rule_type ORDER BY t.rule_type), '[]'::jsonb)
                    FROM unnest(enum_range(NULL::finance.split_rule_type)) AS t(rule_type)
                   WHERE finance.fn_has_entitlement('team', v_e.id,
                             ('split_template_' || t.rule_type::text)::finance.entitlement_key)),
                'vault_capabilities', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'user_id', m.user_id,
                        'capabilities', to_jsonb(org.fn_vault_capabilities_for('team', v_e.id, m.user_id)))
                        ORDER BY org.fn_preset_rank(m.role) DESC, m.joined_at, m.user_id), '[]'::jsonb)
                    FROM org.team_members m
                   WHERE m.team_id = v_e.id AND m.status = 'active'),
                'wallet', (SELECT jsonb_build_object('id', w.id, 'currency', upper(w.currency),
                                'available_minor', w.balance_cents,
                                'pending_minor', COALESCE((
                                    SELECT sum(GREATEST(pr.amount_cents - pr.recovered_cents, 0))
                                      FROM finance.pending_releases pr
                                     WHERE pr.wallet_id = w.id AND pr.state = 'pending'), 0))
                             FROM finance.wallets w
                            WHERE w.owner_type = 'team' AND w.owner_id = v_e.id
                            ORDER BY COALESCE(w.id = v_e.treasury_wallet_id, false) DESC, w.balance_cents DESC, w.currency
                            LIMIT 1),
                'preview', finance.preview_team_split(v_e.id)
            ) END,
        'allowance', CASE WHEN p_kind = 'team' THEN finance.get_proposal_allowance(v_e.id) END,
        -- The entity's live channels (Decision #306), default first then by slug, with the viewer's
        -- unread count and the last message's time — every active member reads them.
        'channels', comms.fn_entity_channel_list(p_kind, v_e.id, v_uid),
        -- What would refuse an archive right now, for the people who may archive (Settings lists them
        -- before the confirm); `[]` for everybody else.
        'archive_blockers', v_blockers,
        -- Where a restore would land, while the entity is archived (Settings names it on the control).
        'restore_target', CASE WHEN v_e.status = 'archived' THEN org.fn_workspace_restore_target(p_kind, v_e.id) END,
        -- What a draft must finish before Publish (Decision #720), to every member; NULL once nothing is.
        'publish_blocker', CASE WHEN v_e.status = 'draft' THEN org.fn_publish_blocker(p_kind, v_e.id) END,
        -- A business's pooled-wallet governance, for the people who may open Spend (BB9).
        'spend', CASE WHEN p_kind = 'business' AND v_sees_spend THEN jsonb_build_object(
                'currency', v_currency,
                'approval_threshold_minor', (SELECT w.approval_threshold_cents FROM finance.wallets w WHERE w.id = v_wallet),
                'platform_threshold_minor', NULLIF(finance.fn_param_minor('vault_approval_threshold_cents', v_currency), 0),
                'approver_user_ids', (SELECT COALESCE(jsonb_agg(m.user_id ORDER BY org.fn_preset_rank(m.role) DESC, m.joined_at), '[]'::jsonb)
                    FROM org.business_members m
                   WHERE m.business_id = v_e.id AND m.status = 'active'
                     AND 'approve_spend' = ANY (org.fn_member_capabilities('business', v_e.id, m.user_id))),
                'contributor_user_ids', (SELECT COALESCE(jsonb_agg(m.user_id ORDER BY org.fn_preset_rank(m.role) DESC, m.joined_at), '[]'::jsonb)
                    FROM org.business_members m
                   WHERE m.business_id = v_e.id AND m.status = 'active'
                     AND 'contribute_funds' = ANY (org.fn_member_capabilities('business', v_e.id, m.user_id))),
                -- The members whose limits and grants the viewer may change, by finance.save_spend_policy's
                -- own rules — never the owner, never oneself, only somebody one outranks (BU2, #246).
                'editable_member_ids', CASE WHEN 'manage_finances' = ANY (v_caps) THEN (
                    SELECT COALESCE(jsonb_agg(m.id ORDER BY org.fn_preset_rank(m.role) DESC, m.joined_at), '[]'::jsonb)
                      FROM org.business_members m
                     WHERE m.business_id = v_e.id AND m.status = 'active'
                       AND m.user_id <> v_e.owner_user_id AND m.user_id <> v_uid
                       AND org.fn_preset_rank(m.role) < v_rank) ELSE '[]'::jsonb END,
                -- Nobody besides the owner approves spending, so the owner's own spend over the threshold
                -- or a limit has nobody to decide it (nobody decides their own request — #239 (e)).
                'approver_gap', NOT EXISTS (
                    SELECT 1 FROM org.business_members m
                     WHERE m.business_id = v_e.id AND m.status = 'active' AND m.user_id <> v_e.owner_user_id
                       AND 'approve_spend' = ANY (org.fn_member_capabilities('business', v_e.id, m.user_id))),
                -- Setting a threshold, a ceiling or a capped period is Business Pro's (`pooled_wallet_full`)
                -- and would be refused right now; clearing one never is.
                'limits_plan_gated', finance.fn_business_plan_gates_enforced()
                    AND NOT finance.fn_business_gate_flag(v_e.id, 'pooled_wallet_full'::finance.entitlement_key),
                'limits', finance.fn_business_envelopes(v_e.id, v_wallet, NULL),
                -- Whether `limits` holds every member's envelope or only the viewer's own — exactly
                -- finance.fn_business_envelopes' own v_reads_all, so the Members table shows a Spending
                -- column only to a viewer who reads everyone's (BU7).
                'reads_all_envelopes', CASE WHEN v_wallet IS NOT NULL THEN finance.fn_reads_wallet_envelopes(v_wallet)
                    ELSE org.fn_member_can('business', v_e.id, 'manage_finances')
                      OR org.fn_member_can('business', v_e.id, 'approve_spend') END,
                'contributed', (SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', c.actor_user_id, 'minor', c.total)), '[]'::jsonb)
                    FROM (SELECT la.actor_user_id, sum(la.amount_cents) AS total FROM finance.ledger_audit la
                           WHERE la.wallet_id = v_wallet AND la.action = 'add_funds' AND la.actor_user_id IS NOT NULL
                           GROUP BY la.actor_user_id) c),
                'contributions', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'id', a.id, 'actor_user_id', a.actor_user_id, 'amount_minor', a.amount_cents,
                        'currency', upper(a.currency), 'note', a.metadata->>'note', 'kind', a.metadata->>'kind',
                        'at', a.created_at) ORDER BY a.created_at DESC), '[]'::jsonb)
                    FROM (SELECT la.* FROM finance.ledger_audit la JOIN finance.wallets w ON w.id = la.wallet_id
                           WHERE w.owner_type = 'business' AND w.owner_id = v_e.id AND la.action = 'add_funds'
                           ORDER BY la.created_at DESC LIMIT 40) a),
                'debits', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'id', d.id, 'amount_minor', d.amount_cents, 'currency', upper(d.currency),
                        'reason', d.reason, 'at', d.created_at) ORDER BY d.created_at DESC), '[]'::jsonb)
                    FROM (SELECT tx.* FROM finance.transactions tx JOIN finance.wallets w ON w.id = tx.wallet_id
                           WHERE w.owner_type = 'business' AND w.owner_id = v_e.id AND tx.direction = 'debit'
                             AND tx.reason <> 'transfer_out'
                           ORDER BY tx.created_at DESC LIMIT 40) d),
                -- The requests the viewer may read, as the spend_approvals SELECT policy narrows them (BB6).
                -- Each row names what it is for (`ref`, finance.fn_spend_ref) — resolved only for the rows
                -- answered, never for the whole history.
                'approvals', (SELECT jsonb_build_object(
                        'pending', COALESCE(jsonb_agg(q.row || jsonb_build_object('ref', finance.fn_spend_ref(q.ref_table, q.ref_id)) ORDER BY q.created_at DESC) FILTER (WHERE q.open), '[]'::jsonb),
                        'decided', COALESCE((jsonb_agg(q.row || jsonb_build_object('ref', finance.fn_spend_ref(q.ref_table, q.ref_id)) ORDER BY q.settled_at DESC) FILTER (WHERE NOT q.open)), '[]'::jsonb))
                    FROM (
                        SELECT r.row, r.ref_table, r.ref_id, r.created_at, r.open, r.settled_at,
                               row_number() OVER (PARTITION BY r.open ORDER BY r.settled_at DESC) AS n
                          FROM (
                            SELECT jsonb_build_object(
                                       'id', sa.id, 'requested_by', sa.requested_by, 'amount_minor', sa.amount_cents,
                                       'currency', upper(sa.currency), 'reason', sa.reason, 'status', sa.status,
                                       'approver_user_id', sa.approver_user_id, 'decided_at', sa.decided_at,
                                       'expires_at', sa.expires_at, 'created_at', sa.created_at,
                                       'ref_table', sa.ref_table, 'ref_id', sa.ref_id,
                                       'consumed', sa.consumed_at IS NOT NULL) AS row,
                                   sa.ref_table, sa.ref_id,
                                   sa.created_at,
                                   sa.status = 'pending'::finance.approval_status
                                       AND (sa.expires_at IS NULL OR sa.expires_at > now()) AS open,
                                   COALESCE(sa.decided_at, LEAST(sa.expires_at, now()), sa.created_at) AS settled_at
                              FROM finance.spend_approvals sa JOIN finance.wallets w ON w.id = sa.wallet_id
                             WHERE w.owner_type = 'business' AND w.owner_id = v_e.id
                               AND (sa.requested_by = v_uid OR finance.fn_reads_wallet_envelopes(sa.wallet_id))
                          ) r
                    ) q
                   WHERE q.open OR q.n <= 30)
            ) END,
        -- One currency's tiles per business wallet, summed in that currency, for the people who may open
        -- Finance; `[]` for everybody else and for a team.
        'money_tiles', CASE WHEN p_kind = 'business' AND v_sees_money THEN (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'currency', upper(w.currency),
                    'available_minor', w.balance_cents,
                    'pending_minor', COALESCE((SELECT sum(GREATEST(pr.amount_cents - pr.recovered_cents, 0))
                        FROM finance.pending_releases pr WHERE pr.wallet_id = w.id AND pr.state = 'pending'), 0),
                    'committed_minor', COALESCE((SELECT sum(e.hold_total_cents) FROM finance.escrows e
                        WHERE e.payer_business_id = v_e.id AND e.status IN ('held', 'reserved')
                          AND upper(e.currency) = upper(w.currency)), 0),
                    'awaiting_approval_minor', COALESCE((SELECT sum(sa.amount_cents) FROM finance.spend_approvals sa
                        WHERE sa.wallet_id = w.id AND sa.status = 'pending'::finance.approval_status
                          AND (sa.expires_at IS NULL OR sa.expires_at > now())), 0),
                    'spent_30d_minor', COALESCE((SELECT sum(tx.amount_cents) FROM finance.transactions tx
                        WHERE tx.wallet_id = w.id AND tx.direction = 'debit' AND tx.reason <> 'transfer_out'
                          AND tx.created_at > now() - interval '30 days'), 0)
                ) ORDER BY upper(w.currency) = v_currency DESC, w.balance_cents DESC, w.currency), '[]'::jsonb)
              FROM finance.wallets w WHERE w.owner_type = 'business' AND w.owner_id = v_e.id)
            ELSE '[]'::jsonb END,
        -- What the viewer may do, by the same conditions the doors enforce: the capability, plus an active
        -- business (org.fn_assert_business_active) and KYB (the spend gate, pay_invoice) where they apply.
        'viewer_can', CASE WHEN p_kind = 'business' THEN jsonb_build_object(
                'edit_policy', 'manage_finances' = ANY (v_caps),
                'decide', 'approve_spend' = ANY (v_caps) AND v_verified,
                'request_spend', v_spender AND v_active,
                'pay_invoice', 'manage_billing' = ANY (v_caps) AND v_verified AND v_active,
                'start_kyb', 'manage_billing' = ANY (v_caps),
                'hire', 'hire' = ANY (v_caps) AND v_active,
                'purchase', 'purchase' = ANY (v_caps) AND v_spender AND v_verified AND v_active,
                'manage_projects', 'manage_projects' = ANY (v_caps) AND v_active,
                'archive', 'archive_entity' = ANY (v_caps) AND v_e.status <> 'archived' AND jsonb_array_length(v_blockers) = 0
            ) END,
        -- The business's KYB picture: its status, whether a Connect account exists, and what is still due
        -- (stable codes; the provider's field-level list is not stored).
        'kyb', CASE WHEN p_kind = 'business' THEN (
            SELECT jsonb_build_object(
                'status', v_e.kyb_status,
                'verified_at', v_e.kyb_verified_at,
                'has_account', pa.id IS NOT NULL,
                'requirements_due', CASE
                    WHEN v_e.kyb_status = 'verified' THEN '[]'::jsonb
                    WHEN v_e.kyb_status = 'rejected' THEN jsonb_build_array('kyb_rejected')
                    WHEN v_e.kyb_status = 'expired' THEN jsonb_build_array('kyb_expired')
                    WHEN pa.id IS NULL THEN jsonb_build_array('connect_account')
                    WHEN pa.status IN ('restricted', 'disabled') THEN jsonb_build_array('provider_restricted')
                    ELSE jsonb_build_array('finish_onboarding') END)
              FROM (SELECT 1) one
              LEFT JOIN LATERAL (SELECT x.id, x.status FROM finance.payout_accounts x
                                  WHERE x.owner_type = 'business' AND x.owner_id = v_e.id
                                  ORDER BY x.updated_at DESC LIMIT 1) pa ON true) END,
        -- The 30 most recent events, joins and money movements interleaved by time.
        'activity', (SELECT COALESCE(jsonb_agg(q.a ORDER BY q.at DESC), '[]'::jsonb) FROM (
            SELECT u.a, u.at FROM (
                SELECT jsonb_build_object('kind', 'member', 'event', 'joined', 'actor_user_id', m.user_id, 'at', m.joined_at) AS a,
                       m.joined_at AS at
                  FROM (SELECT x.user_id, x.joined_at FROM org.team_members x WHERE p_kind = 'team' AND x.team_id = v_e.id AND x.status = 'active'
                        UNION ALL SELECT x.user_id, x.joined_at FROM org.business_members x WHERE p_kind = 'business' AND x.business_id = v_e.id AND x.status = 'active') m
                UNION ALL
                SELECT jsonb_build_object('kind', 'money', 'event', la.action::text, 'actor_user_id', la.actor_user_id,
                                          'amount_minor', la.amount_cents, 'currency', la.currency, 'at', la.created_at),
                       la.created_at
                  FROM finance.ledger_audit la JOIN finance.wallets w ON w.id = la.wallet_id
                 WHERE w.owner_type = p_kind AND w.owner_id = v_e.id
            ) u
            ORDER BY u.at DESC
            LIMIT 30
        ) q),
        'setup', jsonb_build_object(
            'logo', v_e.avatar IS NOT NULL,
            'bio', COALESCE(v_e.headline, '') <> '',
            'invite', (SELECT count(*) FROM (
                SELECT 1 FROM org.team_members x WHERE p_kind = 'team' AND x.team_id = v_e.id AND x.status = 'active'
                UNION ALL SELECT 1 FROM org.business_members x WHERE p_kind = 'business' AND x.business_id = v_e.id AND x.status = 'active') c) > 1
                OR EXISTS (SELECT 1 FROM org.org_invitations i WHERE COALESCE(i.team_id, i.business_id) = v_e.id AND i.status = 'pending'),
            'money', CASE p_kind
                WHEN 'team' THEN (SELECT count(*) FROM finance.contribution_agreements ca
                    JOIN org.team_members m3 ON m3.team_id = ca.team_id AND m3.user_id = ca.member_user_id AND m3.status = 'active'
                   WHERE ca.team_id = v_e.id AND ca.percent_bp > 0) > 1
                ELSE EXISTS (SELECT 1 FROM finance.wallets w WHERE w.owner_type = 'business' AND w.owner_id = v_e.id
                              AND COALESCE(w.approval_threshold_cents, 0) > 0) END,
            -- Money was ever added to the business's pooled wallet (any `add_funds` row), so the
            -- Overview's "Add money" step stays done once the wallet is spent.
            'funded', p_kind = 'business' AND EXISTS (SELECT 1 FROM finance.ledger_audit la
                JOIN finance.wallets w ON w.id = la.wallet_id
               WHERE w.owner_type = 'business' AND w.owner_id = v_e.id AND la.action = 'add_funds'),
            -- The plan lets the business set a threshold or member limits: the negation of the Spend
            -- editor's `limits_plan_gated`. Without it the Overview leaves out "Set spending rules".
            'limits_offered', p_kind = 'business' AND NOT (finance.fn_business_plan_gates_enforced()
                AND NOT finance.fn_business_gate_flag(v_e.id, 'pooled_wallet_full'::finance.entitlement_key))),
        -- A business's Readiness Score, to every member (Decision #715): the Overview's pill and the
        -- Profile's owner bar read this one payload.
        'readiness', CASE WHEN p_kind = 'business' THEN org.fn_compute_business_setup_score(v_e.id) END
    );
END;
$function$;

CREATE OR REPLACE FUNCTION org.get_workspace_projects(p_kind text, p_handle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_id uuid;
    v_member uuid;
    v_caps org.workspace_capability[];
    v_sees_money boolean;
    v_sees_drafts boolean;
    v_cap_default numeric;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    IF p_kind = 'team' THEN
        SELECT t.id INTO v_id FROM org.teams t
         WHERE lower(t.slug) = lower(btrim(COALESCE(p_handle, '')))
            OR t.id = CASE WHEN p_handle ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p_handle::uuid END;
    ELSIF p_kind = 'business' THEN
        SELECT b.id INTO v_id FROM org.business_profiles b
         WHERE lower(b.slug) = lower(btrim(COALESCE(p_handle, '')))
            OR b.id = CASE WHEN p_handle ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p_handle::uuid END;
    ELSE
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'kind: choose a team or a business';
    END IF;
    IF v_id IS NULL THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;
    SELECT s.member_id INTO v_member FROM org.fn_member_seat(p_kind, v_id, v_uid) s;
    IF v_member IS NULL THEN
        RETURN jsonb_build_object('status', 'forbidden');
    END IF;
    v_caps := org.fn_member_capabilities(p_kind, v_id, v_uid);
    v_sees_money := CASE WHEN p_kind = 'team' THEN 'manage_finances' = ANY (v_caps)
        ELSE v_caps && ARRAY['contribute_funds', 'spend_funds', 'manage_finances']::org.workspace_capability[] END;
    v_sees_drafts := p_kind = 'business' AND 'manage_projects' = ANY (v_caps);
    SELECT (p.value #>> '{}')::numeric INTO v_cap_default
      FROM security.platform_params p WHERE p.key = 'global_workload_cap_default';
    v_cap_default := COALESCE(v_cap_default, 10.00);

    RETURN jsonb_build_object(
        'status', 'ok',
        'sees_money', v_sees_money,
        'sees_drafts', v_sees_drafts,
        'projects', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'slug', pr.slug,
                       'title', pr.title,
                       'status', pr.status,
                       'format', pr.format,
                       'personal', COALESCE(pr.is_personal, false),
                       'currency', upper(COALESCE(pr.currency, '')),
                       'last_activity_at', COALESCE(pr.last_activity_at, pr.updated_at),
                       'due', st.due,
                       'stages_total', st.total,
                       'stages_done', st.done,
                       'wi', COALESCE(st.wi, 0),
                       'held_minor', CASE WHEN v_sees_money THEN COALESCE(st.held, 0) END,
                       'value_minor', CASE WHEN v_sees_money THEN COALESCE(st.value, 0) END,
                       'stages', COALESCE(st.stages, '[]'::jsonb),
                       'assignees', COALESCE(asg.people, '[]'::jsonb),
                       'counterparties', COALESCE(cp.faces, '[]'::jsonb)
                   ) ORDER BY (pr.status IN ('active', 'on_hold')) DESC,
                              COALESCE(pr.last_activity_at, pr.updated_at) DESC, pr.slug)
              FROM projects.projects pr
              LEFT JOIN LATERAL (
                  SELECT count(*)::int AS total,
                         (count(*) FILTER (WHERE s.display = 'completed'))::int AS done,
                         min(s.due) FILTER (WHERE s.ours AND s.display NOT IN ('completed', 'cancelled')) AS due,
                         sum(s.wi) FILTER (WHERE s.ours) AS wi,
                         sum(s.held) FILTER (WHERE s.ours) AS held,
                         sum(COALESCE(s.price, 0)) FILTER (WHERE s.ours) AS value,
                         jsonb_agg(jsonb_build_object(
                             'slug', s.slug,
                             'name', s.name,
                             'display_status', s.display,
                             'blocked', s.blocked,
                             'ours', s.ours,
                             'due', s.due,
                             'wi', CASE WHEN s.ours THEN s.wi END,
                             'cap', s.cap,
                             'held_minor', CASE WHEN v_sees_money AND s.ours THEN s.held END
                         ) ORDER BY s.sort_order, s.slug) AS stages
                    FROM (
                        SELECT ps.slug, ps.name, ps.sort_order, ps.max_concurrent_intensity AS cap,
                               ps.unit_price_cents AS price,
                               COALESCE(ps.file_due_date, ps.session_end_date) AS due,
                               (p_kind = 'business' OR EXISTS (
                                   SELECT 1 FROM projects.stage_assignments sa
                                    WHERE sa.project_stage_id = ps.id AND sa.team_id = v_id
                                      AND sa.status NOT IN ('declined', 'cancelled'))) AS ours,
                               d.display_status AS display, d.blocked,
                               (SELECT COALESCE(sum(t.workload_intensity), 0) FROM projects.tickets t
                                 WHERE t.current_stage_id = ps.id AND t.archived_at IS NULL
                                   AND t.status::text IN ('claimed', 'in_progress', 'in_review', 'reported_hidden')
                                   AND (p_kind = 'business' OR EXISTS (
                                       SELECT 1 FROM org.team_members tm
                                        WHERE tm.team_id = v_id AND tm.user_id = t.current_assignee_id
                                          AND tm.status = 'active'))) AS wi,
                               -- The buyer's side counts the whole hold; the seller's, the work's price.
                               (SELECT COALESCE(sum(CASE WHEN p_kind = 'business' THEN e.hold_total_cents
                                                         ELSE e.amount_cents END), 0) FROM finance.escrows e
                                 WHERE e.project_stage_id = ps.id AND e.status IN ('held', 'reserved')
                                   AND e.currency = upper(COALESCE(pr.currency, ''))) AS held
                          FROM projects.project_stages ps
                          CROSS JOIN LATERAL (
                              SELECT COALESCE(array_agg(c.status ORDER BY c.ticket_id), '{}') AS statuses,
                                     COALESCE(array_agg(c.unfunded ORDER BY c.ticket_id), '{}') AS unfunded
                                FROM (
                                    SELECT t.id AS ticket_id, t.status,
                                           t.payment_status = 'needs_funding'::public.payment_status AS unfunded
                                      FROM projects.tickets t
                                     WHERE t.current_stage_id = ps.id AND t.archived_at IS NULL
                                    UNION
                                    SELECT t.id, 'completed'::public.ticket_status, false
                                      FROM finance.escrows e
                                      JOIN projects.tickets t ON t.id = e.ticket_id
                                     WHERE e.project_stage_id = ps.id AND e.status = 'released'
                                       AND t.current_stage_id IS DISTINCT FROM ps.id
                                ) c
                          ) ch
                          CROSS JOIN LATERAL projects.fn_stage_display_status(
                              ps.status, ch.statuses, ch.unfunded,
                              EXISTS (SELECT 1 FROM finance.escrows e
                                        JOIN finance.disputes x ON x.escrow_id = e.id
                                       WHERE e.project_stage_id = ps.id
                                         AND x.status IN ('open'::public.dispute_status,
                                                          'awaiting_response'::public.dispute_status,
                                                          'under_review'::public.dispute_status))
                          ) d
                         WHERE ps.project_id = pr.id AND ps.archived_at IS NULL
                    ) s
              ) st ON true
              LEFT JOIN LATERAL (
                  SELECT jsonb_agg(jsonb_build_object(
                             'handle', u.username,
                             'name', btrim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')),
                             'avatar_bucket', fa.bucket_id,
                             'avatar_path', fa.storage_path,
                             'wi', a.wi,
                             'global_wi', CASE WHEN p_kind = 'team' THEN (
                                 SELECT COALESCE(sum(t2.workload_intensity), 0) FROM projects.tickets t2
                                  WHERE t2.current_assignee_id = a.user_id
                                    AND t2.status::text IN ('claimed', 'in_progress', 'in_review', 'reported_hidden')) END,
                             'wi_cap', CASE WHEN p_kind = 'team'
                                 THEN COALESCE(fp.max_workload_intensity, v_cap_default) END
                         ) ORDER BY a.wi DESC, u.username) AS people
                    FROM (
                        SELECT t.current_assignee_id AS user_id, sum(t.workload_intensity) AS wi
                          FROM projects.tickets t
                          JOIN projects.project_stages ps ON ps.id = t.current_stage_id
                         WHERE ps.project_id = pr.id AND ps.archived_at IS NULL AND t.archived_at IS NULL
                           AND t.current_assignee_id IS NOT NULL
                           AND t.status::text IN ('claimed', 'in_progress', 'in_review', 'reported_hidden')
                           AND (p_kind = 'business' OR (
                               EXISTS (SELECT 1 FROM projects.stage_assignments sa
                                        WHERE sa.project_stage_id = ps.id AND sa.team_id = v_id
                                          AND sa.status NOT IN ('declined', 'cancelled'))
                               AND EXISTS (SELECT 1 FROM org.team_members tm
                                            WHERE tm.team_id = v_id AND tm.user_id = t.current_assignee_id
                                              AND tm.status = 'active')))
                         GROUP BY t.current_assignee_id
                    ) a
                    JOIN org.users_public u ON u.user_id = a.user_id
                    LEFT JOIN org.freelancer_profiles fp ON fp.user_id = a.user_id
                    LEFT JOIN files.items fa ON fa.id = u.avatar_file_id
                                            AND fa.visibility = 'public' AND fa.deleted_at IS NULL
              ) asg ON true
              LEFT JOIN LATERAL (
                  SELECT jsonb_agg(f.face ORDER BY f.ord, f.face->>'name') AS faces
                    FROM (
                        -- A team's client: the business by its face, else the client as a person.
                        SELECT 0 AS ord, jsonb_build_object('kind', 'business', 'name', pi.name,
                                   'avatar_bucket', pi.avatar_bucket, 'avatar_path', pi.avatar_path) AS face
                          FROM org.profiles_index pi
                         WHERE p_kind = 'team' AND pi.entity_id = pr.client_business_id
                        UNION ALL
                        SELECT 0, jsonb_build_object('kind', 'person',
                                   'name', btrim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')),
                                   'avatar_bucket', fa.bucket_id, 'avatar_path', fa.storage_path)
                          FROM org.users_public u
                          LEFT JOIN files.items fa ON fa.id = u.avatar_file_id
                                                  AND fa.visibility = 'public' AND fa.deleted_at IS NULL
                         WHERE p_kind = 'team' AND pr.client_business_id IS NULL
                           AND u.user_id = COALESCE(pr.client_user_id, pr.owner_user_id)
                        UNION ALL
                        -- A business's providers: the teams by face, then the freelancers as people.
                        SELECT 1, jsonb_build_object('kind', 'team', 'name', pi.name,
                                   'avatar_bucket', pi.avatar_bucket, 'avatar_path', pi.avatar_path)
                          FROM org.profiles_index pi
                         WHERE p_kind = 'business' AND pi.entity_id IN (
                             SELECT sa.team_id FROM projects.stage_assignments sa
                               JOIN projects.project_stages s2 ON s2.id = sa.project_stage_id
                              WHERE s2.project_id = pr.id AND sa.team_id IS NOT NULL
                                AND sa.status NOT IN ('declined', 'cancelled', 'released'))
                        UNION ALL
                        SELECT 2, jsonb_build_object('kind', 'person',
                                   'name', btrim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')),
                                   'avatar_bucket', fa.bucket_id, 'avatar_path', fa.storage_path)
                          FROM org.users_public u
                          LEFT JOIN files.items fa ON fa.id = u.avatar_file_id
                                                  AND fa.visibility = 'public' AND fa.deleted_at IS NULL
                         WHERE p_kind = 'business' AND u.user_id IN (
                             SELECT sa.freelancer_profile_id FROM projects.stage_assignments sa
                               JOIN projects.project_stages s2 ON s2.id = sa.project_stage_id
                              WHERE s2.project_id = pr.id AND sa.team_id IS NULL
                                AND sa.freelancer_profile_id IS NOT NULL
                                AND sa.status NOT IN ('declined', 'cancelled', 'released'))
                    ) f
                   WHERE COALESCE(f.face->>'name', '') <> ''
              ) cp ON true
             WHERE pr.status <> 'archived'
               AND CASE WHEN p_kind = 'team' THEN EXISTS (
                        SELECT 1 FROM projects.stage_assignments sa
                          JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                         WHERE ps.project_id = pr.id AND sa.team_id = v_id
                           AND sa.status NOT IN ('declined', 'cancelled'))
                    ELSE pr.client_business_id = v_id AND (pr.status <> 'draft' OR v_sees_drafts) END
        ), '[]'::jsonb)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.approve_stage(p_project_id uuid, p_stage_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_result jsonb;
BEGIN
    -- 🚨 Releases every held escrow on the stage, so the guard is review authority, not
    -- `has_project_access`: the assignee has project access and must not approve their own stage.
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to approve a stage.' USING ERRCODE = '42501';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client/owner may approve this stage.' USING ERRCODE = '42501';
    END IF;
    PERFORM projects.fn_assert_business_actor(p_project_id, 'hire');
    -- The client's own approval, so what it releases clears in each payee's Standing days.
    PERFORM finance.fn_open_client_approval();
    v_result := projects.fn_settle_stage(p_project_id, p_stage_id, auth.uid(), false);
    PERFORM finance.fn_close_client_approval();
    RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION projects.collect_audit_pack(p_pack uuid, p_part text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_pack projects.audit_packs;
    v_project projects.projects;
    v_client boolean;
    v_out jsonb;
BEGIN
    SELECT * INTO v_pack FROM projects.audit_packs k WHERE k.id = p_pack;
    IF NOT FOUND OR v_pack.status <> 'building' THEN
        RAISE EXCEPTION 'pack_not_building' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_project FROM projects.projects p WHERE p.id = v_pack.project_id;
    v_client := v_pack.side = 'client';

    IF p_part = 'project' THEN
        RETURN pg_catalog.jsonb_build_object(
            'slug', v_project.slug,
            'title', v_project.title,
            'format', v_project.format,
            'status', v_project.status,
            'createdAt', v_project.created_at,
            'clientPerson', projects.fn_ip_deed_party('person', COALESCE(v_project.client_user_id, v_project.owner_user_id)),
            'clientBusiness', CASE WHEN v_project.client_business_id IS NOT NULL
                                   THEN projects.fn_ip_deed_party('business', v_project.client_business_id) END,
            'ip', pg_catalog.jsonb_build_object(
                'mode', v_project.ip_ownership_mode,
                'portfolioRights', v_project.portfolio_display_rights,
                'stages', COALESCE((
                    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                               'name', s.name,
                               'override', s.ip_ownership_override,
                               'effective', COALESCE(s.ip_ownership_override, v_project.ip_ownership_mode))
                               ORDER BY s.sort_order, s.id)
                      FROM projects.project_stages s WHERE s.project_id = v_project.id), '[]'::jsonb)),
            'nda', pg_catalog.jsonb_build_object(
                'required', v_project.nda_required,
                'source', v_project.nda_source,
                'document', (
                    SELECT pg_catalog.jsonb_build_object(
                               'id', i.id, 'name', i.display_name, 'mime', i.mime_type, 'sizeBytes', i.size_bytes,
                               'stored', (i.source = 'supabase'::files.file_source AND i.status = 'uploaded'::files.file_status),
                               'bucket', i.bucket_id, 'path', i.storage_path)
                      FROM files.items i
                     WHERE v_project.nda_source = 'custom' AND i.id = v_project.nda_document_id)),
            'pack', pg_catalog.jsonb_build_object(
                'slug', v_pack.slug,
                'side', v_pack.side,
                'requestedAt', v_pack.requested_at,
                'requestedBy', projects.fn_ip_deed_party('person', v_pack.requested_by),
                'subject', CASE WHEN v_pack.subject_user_id IS NOT NULL
                                THEN projects.fn_ip_deed_party('person', v_pack.subject_user_id) END,
                'dispute', CASE WHEN v_pack.dispute_id IS NOT NULL
                                THEN pg_catalog.jsonb_build_object('id', v_pack.dispute_id, 'reason', v_pack.operator_reason) END));

    ELSIF p_part = 'records' THEN
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'slug', d.slug, 'issuedAt', d.issued_at, 'payload', d.payload_canonical,
                   'sha256', d.payload_sha256, 'signature', d.signature, 'keyId', d.key_id,
                   'publicKey', d.public_key)
                   ORDER BY d.issued_at, d.slug), '[]'::jsonb)
          INTO v_out
          FROM projects.ip_transfer_deeds d
         WHERE d.project_id = v_project.id AND d.state = 'issued'
           AND (v_client
                OR d.assignor_user_id = v_pack.subject_user_id
                OR (d.assignor_team_id IS NOT NULL
                    AND 'manage_projects'::org.workspace_capability
                        = ANY (org.fn_member_capabilities('team', d.assignor_team_id, v_pack.subject_user_id))));
        RETURN v_out;

    ELSIF p_part = 'agreements' THEN
        WITH esc AS (
            SELECT e.* FROM finance.escrows e
              JOIN projects.project_stages s ON s.id = e.project_stage_id
             WHERE s.project_id = v_project.id
        ), people AS (
            SELECT v_pack.subject_user_id AS user_id, 'payee' AS role WHERE NOT v_client
            UNION SELECT COALESCE(v_project.client_user_id, v_project.owner_user_id), 'client' WHERE v_client
            UNION SELECT e.payer_user_id, 'client' FROM esc e WHERE v_client AND e.payer_user_id IS NOT NULL
            UNION SELECT e.payee_id, 'payee' FROM esc e
                   WHERE v_client AND e.payee_type = 'freelancer'::public.assignment_type AND e.payee_id IS NOT NULL
            UNION SELECT w.owner_id, 'payee' FROM finance.pending_releases r
                    JOIN esc e ON e.id = r.escrow_id
                    JOIN finance.wallets w ON w.id = r.wallet_id
                   WHERE v_client AND w.owner_type IN ('user', 'freelancer')
            UNION SELECT a.user_id, 'payee' FROM projects.ip_transfer_deeds d
                    JOIN org.legal_acceptances a ON a.id = ANY (d.acceptance_ids)
                   WHERE v_client AND d.project_id = v_project.id AND d.state = 'issued'
        ), grouped AS (
            SELECT p.user_id, pg_catalog.array_agg(DISTINCT p.role ORDER BY p.role) AS roles
              FROM people p WHERE p.user_id IS NOT NULL GROUP BY p.user_id
        )
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'party', projects.fn_ip_deed_party('person', g.user_id),
                   'roles', pg_catalog.to_jsonb(g.roles),
                   'acceptances', COALESCE((
                       SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                  'id', a.id, 'document', a.document_slug, 'version', a.version,
                                  'surface', a.surface, 'acceptedAt', a.accepted_at,
                                  'effectiveDate', v.effective_date)
                                  ORDER BY a.accepted_at, a.id)
                         FROM org.legal_acceptances a
                         JOIN org.legal_document_versions v ON v.slug = a.document_slug AND v.version = a.version
                        WHERE a.user_id = g.user_id AND a.kind = 'accepted'::org.legal_acceptance_kind), '[]'::jsonb))
                   ORDER BY g.roles, g.user_id), '[]'::jsonb)
          INTO v_out
          FROM grouped g;
        RETURN v_out;

    ELSIF p_part = 'invoices' THEN
        IF NOT v_client THEN
            RETURN '[]'::jsonb;
        END IF;
        WITH esc AS (
            SELECT e.id FROM finance.escrows e
              JOIN projects.project_stages s ON s.id = e.project_stage_id
             WHERE s.project_id = v_project.id
        ), inv AS (
            SELECT i.* FROM finance.invoices i
             WHERE i.status <> 'draft'
               AND (EXISTS (SELECT 1 FROM finance.invoice_line_items l
                             WHERE l.invoice_id = i.id AND l.ref_type = 'escrow' AND l.ref_id IN (SELECT id FROM esc))
                    OR i.project_stage_id IN (SELECT s.id FROM projects.project_stages s WHERE s.project_id = v_project.id))
        )
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'invoice', pg_catalog.to_jsonb(i) - 'pdf_file_id',
                   'issuedTo', projects.fn_ip_deed_party('business', i.issue_to_business_id),
                   'lines', COALESCE((
                       SELECT pg_catalog.jsonb_agg(
                                  (pg_catalog.to_jsonb(l) - 'invoice_id')
                                  || pg_catalog.jsonb_build_object('on_project',
                                         l.ref_type IN ('escrow', 'platform_fee', 'bonus', 'refund')
                                         AND l.ref_id IN (SELECT id FROM esc))
                                  ORDER BY l.id)
                         FROM finance.invoice_line_items l WHERE l.invoice_id = i.id), '[]'::jsonb))
                   ORDER BY i.created_at, i.id), '[]'::jsonb)
          INTO v_out
          FROM inv i;
        RETURN v_out;

    ELSIF p_part = 'escrows' THEN
        IF NOT v_client THEN
            RETURN '[]'::jsonb;
        END IF;
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'id', e.id,
                   'ticket', CASE WHEN t.id IS NOT NULL THEN pg_catalog.jsonb_build_object('slug', t.slug, 'title', t.title) END,
                   'stage', s.name,
                   'payer', CASE WHEN e.payer_business_id IS NOT NULL
                                 THEN projects.fn_ip_deed_party('business', e.payer_business_id)
                                 ELSE projects.fn_ip_deed_party('person', e.payer_user_id) END,
                   'payee', CASE e.payee_type
                                WHEN 'freelancer'::public.assignment_type THEN projects.fn_ip_deed_party('person', e.payee_id)
                                WHEN 'team'::public.assignment_type THEN projects.fn_ip_deed_party('team', e.payee_id) END,
                   'amountCents', e.amount_cents,
                   'platformFeeCents', e.platform_fee_cents - e.commission_returned_cents,
                   'deadlineBonusCents', e.deadline_bonus_cents,
                   'clientFeeCents', e.client_fee_cents,
                   'currency', e.currency,
                   'status', e.status,
                   'createdAt', e.created_at,
                   'releasedAt', e.released_at)
                   ORDER BY e.created_at, e.id), '[]'::jsonb)
          INTO v_out
          FROM finance.escrows e
          JOIN projects.project_stages s ON s.id = e.project_stage_id
          LEFT JOIN projects.tickets t ON t.id = e.ticket_id
         WHERE s.project_id = v_project.id;
        RETURN v_out;

    ELSIF p_part = 'receipts' THEN
        IF NOT v_client THEN
            RETURN '[]'::jsonb;
        END IF;
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'id', ip.id,
                   'stage', s.name,
                   'amountCents', ip.amount_cents,
                   'receivedCents', ip.amount_received_cents,
                   'refundedCents', ip.refunded_cents,
                   'currency', ip.currency,
                   'status', ip.status,
                   'paidAt', ip.succeeded_at,
                   'createdAt', ip.created_at,
                   'escrowIds', pg_catalog.to_jsonb(ip.locked_escrow_ids))
                   ORDER BY ip.created_at, ip.id), '[]'::jsonb)
          INTO v_out
          FROM finance.inbound_payments ip
          JOIN projects.project_stages s ON s.id = ip.project_stage_id
         WHERE s.project_id = v_project.id AND ip.purpose = 'escrow_lock'
           AND ip.status IN ('succeeded'::finance.inbound_payment_status, 'settled_unapplied'::finance.inbound_payment_status);
        RETURN v_out;

    ELSIF p_part = 'payouts' THEN
        IF v_client THEN
            RETURN '[]'::jsonb;
        END IF;
        SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'id', r.id,
                   'escrowId', r.escrow_id,
                   'ticket', CASE WHEN t.id IS NOT NULL THEN pg_catalog.jsonb_build_object('slug', t.slug, 'title', t.title) END,
                   'stage', s.name,
                   'wallet', CASE WHEN w.owner_type = 'team' THEN projects.fn_ip_deed_party('team', w.owner_id)
                                  ELSE projects.fn_ip_deed_party('person', w.owner_id) END,
                   'reason', r.reason,
                   'amountCents', r.amount_cents,
                   'recoveredCents', r.recovered_cents,
                   'currency', r.currency,
                   'state', r.state,
                   'releasedAt', r.released_at,
                   'availableAt', r.available_at,
                   'clearedAt', r.matured_at)
                   ORDER BY r.released_at, r.id), '[]'::jsonb)
          INTO v_out
          FROM finance.pending_releases r
          JOIN finance.escrows e ON e.id = r.escrow_id
          JOIN projects.project_stages s ON s.id = e.project_stage_id
          JOIN finance.wallets w ON w.id = r.wallet_id
          LEFT JOIN projects.tickets t ON t.id = e.ticket_id
         WHERE s.project_id = v_project.id
           AND r.wallet_id IN (SELECT projects.fn_audit_pack_wallets(v_pack.subject_user_id));
        RETURN v_out;
    END IF;

    RAISE EXCEPTION 'part_invalid' USING ERRCODE = '22023';
END;
$function$;

CREATE OR REPLACE FUNCTION projects.complete_ticket(p_ticket_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'org', 'auth'
AS $function$
DECLARE
  v_actor   uuid := auth.uid();
  v_project uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to complete a ticket.' USING ERRCODE = '42501';
  END IF;

  SELECT t.project_id INTO v_project FROM projects.tickets t WHERE t.id = p_ticket_id FOR UPDATE;
  IF v_project IS NULL THEN
    RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found';
  END IF;

  IF NOT projects.can_review_project(v_project) THEN
    RAISE EXCEPTION 'Only the client/owner may complete a ticket.' USING ERRCODE = '42501';
  END IF;

  PERFORM finance.fn_open_client_approval();
  UPDATE projects.tickets
  SET status = 'completed'::ticket_status, updated_at = now()
  WHERE id = p_ticket_id;

  PERFORM finance.fn_release_ticket_escrow(p_ticket_id);
  PERFORM finance.fn_close_client_approval();
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_archive_stage(p_project_id uuid, p_stage_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_stage record;
  t record;
  v_close jsonb;
  v_closed integer := 0;
  v_refunded bigint := 0;
  v_paid bigint := 0;
  v_windows integer := 0;
  v_currency text;
BEGIN
  SELECT ps.id, ps.archived_at, ps.start_dependency_stage_id INTO v_stage
    FROM projects.project_stages ps
   WHERE ps.id = p_stage_id AND ps.project_id = p_project_id
     FOR UPDATE;
  IF v_stage.id IS NULL THEN
    RAISE EXCEPTION 'Stage % does not belong to project %.', p_stage_id, p_project_id USING ERRCODE = 'check_violation';
  END IF;
  IF v_stage.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This stage is already archived.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  IF EXISTS (
    SELECT 1 FROM finance.escrows e JOIN projects.tickets tk ON tk.id = e.ticket_id
     WHERE e.status IN ('held', 'reserved') AND tk.archived_at IS NULL
       AND (tk.current_stage_id = p_stage_id OR e.project_stage_id = p_stage_id)
  ) THEN
    IF NOT projects.can_review_project(p_project_id) THEN
      RAISE EXCEPTION 'This stage holds funded work, so only the client can archive it.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM projects.fn_assert_business_actor(p_project_id, 'hire');
  END IF;

  FOR t IN
    SELECT tk.id FROM projects.tickets tk
     WHERE tk.current_stage_id = p_stage_id AND tk.archived_at IS NULL
     ORDER BY tk.id
       FOR UPDATE
  LOOP
    v_close := projects.fn_ticket_close_with_history(t.id, 'archive');
    v_closed := v_closed + 1;
    v_refunded := v_refunded + COALESCE((v_close->>'refunded_cents')::bigint, 0);
    v_paid := v_paid + COALESCE((v_close->>'paid_cents')::bigint, 0);
    v_windows := v_windows + CASE WHEN v_close->>'outcome' = 'fair_exit' THEN 1 ELSE 0 END;
    v_currency := COALESCE(v_currency, v_close->>'currency');
  END LOOP;

  FOR t IN
    SELECT DISTINCT tk.id FROM finance.escrows e JOIN projects.tickets tk ON tk.id = e.ticket_id
     WHERE e.project_stage_id = p_stage_id AND e.status = 'held'
       AND tk.current_stage_id IS NULL AND tk.archived_at IS NULL
     ORDER BY tk.id
  LOOP
    v_refunded := v_refunded + COALESCE((SELECT sum(e.hold_total_cents) FROM finance.escrows e
                                           WHERE e.ticket_id = t.id AND e.status = 'held'), 0);
    PERFORM finance.fn_refund_ticket_escrow(t.id);
  END LOOP;

  UPDATE projects.tickets tk
     SET required_stages = COALESCE((
           SELECT pg_catalog.jsonb_agg(elem)
             FROM pg_catalog.jsonb_array_elements(tk.required_stages) elem
            WHERE elem->>'stage_id' <> p_stage_id::text
         ), '[]'::jsonb)
   WHERE tk.project_id = p_project_id
     AND tk.archived_at IS NULL
     AND EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(tk.required_stages) x
                  WHERE x->>'stage_id' = p_stage_id::text);

  UPDATE projects.project_stages ps
     SET start_dependency_stage_id = v_stage.start_dependency_stage_id,
         start_trigger_type = CASE
             WHEN v_stage.start_dependency_stage_id IS NULL
                  AND ps.start_trigger_type = 'dependent_on_stage'::public.start_trigger_type
             THEN 'on_project_start'::public.start_trigger_type
             ELSE ps.start_trigger_type
         END
   WHERE ps.start_dependency_stage_id = p_stage_id AND ps.archived_at IS NULL;

  UPDATE comms.project_channels SET archived_at = pg_catalog.now()
   WHERE stage_id = p_stage_id AND archived_at IS NULL;
  UPDATE projects.project_stages SET archived_at = pg_catalog.now() WHERE id = p_stage_id;

  RETURN pg_catalog.jsonb_build_object(
    'stage_id', p_stage_id, 'outcome', 'archived', 'tickets_closed', v_closed, 'windows_opened', v_windows,
    'refunded_cents', v_refunded, 'paid_cents', v_paid, 'currency', v_currency,
    'contest_hours', projects.fn_fair_exit_contest_hours());
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_book_consultation(p_schedule_id uuid, p_requester uuid, p_payer_type text, p_payer_id uuid, p_amount bigint, p_currency text, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_order_line_id uuid, p_agenda text DEFAULT NULL::text, p_requester_timezone text DEFAULT NULL::text, p_provider_slug text DEFAULT NULL::text, p_service_blueprint_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_currency text := pg_catalog.upper(p_currency);
    v_eng record;
    v_project projects.projects;
    v_payee_type public.assignment_type;
    v_payee_id uuid;
    v_reason text;
    v_cohort uuid;
    v_membership uuid;
    v_sitting uuid;
    v_escrow uuid;
    v_call jsonb;
    v_call_id uuid;
    v_mirror uuid;
    v_client_fee bigint;
BEGIN
    IF p_payer_type NOT IN ('user', 'freelancer', 'business') THEN
        RAISE EXCEPTION 'Book a consultation from your personal or business account' USING ERRCODE = 'PU422';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'This consultation has no price to hold in escrow' USING ERRCODE = 'PF402';
    END IF;
    PERFORM finance.fn_assert_min_stage_price(p_amount, v_currency);
    v_client_fee := finance.fn_client_fee_minor(p_amount, v_currency);
    PERFORM org.fn_assert_adult(p_requester);

    SELECT * INTO v_eng FROM projects.fn_consultation_engagement_for(p_schedule_id, v_currency);
    SELECT * INTO v_project FROM projects.projects WHERE id = v_eng.o_project_id;
    IF v_project.owner_team_id IS NOT NULL THEN
        v_payee_type := 'team'::public.assignment_type;
        v_payee_id := v_project.owner_team_id;
    ELSE
        v_payee_type := 'freelancer'::public.assignment_type;
        v_payee_id := v_project.owner_user_id;
    END IF;
    PERFORM finance.fn_assert_seller_payout_ready(v_payee_type::text, v_payee_id);

    -- The lock every booking of this schedule takes, then the gate the insert below runs again.
    PERFORM 1 FROM scheduling.schedules WHERE id = p_schedule_id FOR UPDATE;
    v_reason := scheduling.fn_call_request_refusal(
        p_schedule_id, p_requester, 'paid'::scheduling.call_type, p_starts_at, p_ends_at
    );
    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION 'Discovery call refused: %', v_reason USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project.id, v_eng.o_stage_id, 'Consultation', 1, 'active'::projects.cohort_status)
    RETURNING id INTO v_cohort;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id)
    VALUES (v_cohort, p_requester, 1, 'active', p_order_line_id)
    RETURNING id INTO v_membership;
    INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
    VALUES (v_cohort, 'Paid consultation', p_starts_at, p_ends_at)
    RETURNING id INTO v_sitting;
    INSERT INTO finance.escrows (
        project_stage_id, cohort_membership_id, session_event_id, payer_business_id, payer_user_id,
        payee_type, payee_id, amount_cents, client_fee_cents, currency, status
    ) VALUES (
        v_eng.o_stage_id, v_membership, v_sitting,
        CASE WHEN p_payer_type = 'business' THEN p_payer_id END,
        CASE WHEN p_payer_type <> 'business' THEN p_payer_id END,
        v_payee_type, v_payee_id, p_amount, v_client_fee, v_currency, 'held'
    )
    RETURNING id INTO v_escrow;
    PERFORM finance.fn_wallet_debit(p_payer_id, p_payer_type, v_currency, p_amount + v_client_fee,
        'escrow_hold', 'escrows', v_escrow);

    v_call := scheduling.fn_insert_call_request(
        p_schedule_id, p_requester, 'paid'::scheduling.call_type, p_starts_at, p_ends_at, p_agenda,
        p_requester_timezone, p_provider_slug, p_service_blueprint_id, v_sitting, v_escrow, p_amount,
        v_currency
    );
    v_call_id := (v_call ->> 'id')::uuid;

    INSERT INTO scheduling.events (
        schedule_id, project_id, kind, status, title, starts_at, ends_at, attendee_count, capacity,
        source_session_event_id, created_by
    ) VALUES (
        p_schedule_id, v_project.id, 'session'::scheduling.event_kind,
        CASE WHEN v_call ->> 'status' = 'confirmed' THEN 'confirmed'::scheduling.event_status
             ELSE 'tentative'::scheduling.event_status END,
        'Paid consultation', p_starts_at, p_ends_at, 1, 1, v_sitting, v_project.owner_user_id
    )
    RETURNING id INTO v_mirror;
    INSERT INTO scheduling.event_attendees (event_id, user_id, role, response, responded_at)
    VALUES
        (v_mirror, v_project.owner_user_id, 'host'::scheduling.attendee_role,
            'accepted'::scheduling.rsvp_response, pg_catalog.now()),
        (v_mirror, p_requester, 'participant'::scheduling.attendee_role,
            'accepted'::scheduling.rsvp_response, pg_catalog.now());
    UPDATE scheduling.discovery_calls SET event_id = v_mirror WHERE id = v_call_id;

    RETURN pg_catalog.jsonb_build_object(
        'call_id', v_call_id, 'status', v_call ->> 'status', 'project_id', v_project.id,
        'stage_id', v_eng.o_stage_id, 'cohort_id', v_cohort, 'membership_id', v_membership,
        'session_event_id', v_sitting, 'calendar_event_id', v_mirror, 'escrow_id', v_escrow
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_book_session_slot(p_blueprint_id uuid, p_buyer uuid, p_payer_type text, p_payer_id uuid, p_unit_amount bigint, p_sittings integer, p_currency text, p_starts_at timestamp with time zone, p_order_line_id uuid, p_later_starts timestamp with time zone[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_bp marketplace.service_blueprints;
    v_chosen integer := COALESCE(pg_catalog.cardinality(p_later_starts), 0);
    v_prev_end timestamptz;
    v_plan_title text;
    v_eng record;
    v_project projects.projects;
    v_schedule uuid;
    v_minutes integer;
    v_len integer;
    v_amount bigint;
    v_client_fee bigint;
    v_total bigint := 0;
    v_cohort uuid;
    v_membership uuid;
    v_payee_type public.assignment_type;
    v_payee_id uuid;
    v_currency text := pg_catalog.upper(p_currency);
    v_window integer := projects.fn_session_param('set_session_schedule_hours', 72);
    v_notice integer := projects.fn_session_param('session_cancel_notice_hours', 24);
    v_deadline timestamptz;
    v_first_deadline timestamptz;
    v_start timestamptz;
    v_end timestamptz;
    v_event uuid;
    v_mirror uuid;
    v_escrow uuid;
    v_title text;
    v_sittings jsonb := '[]'::jsonb;
    k integer;
BEGIN
    IF p_sittings IS NULL OR p_sittings < 1 OR p_sittings > 52 THEN
        RAISE EXCEPTION 'A booking holds between 1 and 52 sessions' USING ERRCODE = '22023';
    END IF;
    IF p_payer_type NOT IN ('user', 'freelancer', 'business') THEN
        RAISE EXCEPTION 'Book a session from your personal or business account' USING ERRCODE = 'PU422';
    END IF;
    IF p_unit_amount IS NULL OR p_unit_amount <= 0 THEN
        RAISE EXCEPTION 'This session has no price to hold in escrow' USING ERRCODE = 'PF402';
    END IF;
    IF p_starts_at IS NULL OR p_starts_at <= pg_catalog.now() THEN
        RAISE EXCEPTION 'The time you picked has passed — pick a new one; nothing was charged'
            USING ERRCODE = 'PC409';
    END IF;
    PERFORM org.fn_assert_adult(p_buyer);
    SELECT * INTO v_bp FROM marketplace.service_blueprints WHERE id = p_blueprint_id;
    IF NOT FOUND OR NOT v_bp.is_published
       OR v_bp.delivery_model <> 'session'::marketplace.service_delivery_model THEN
        RAISE EXCEPTION 'This session is no longer offered — nothing was charged' USING ERRCODE = 'PC409';
    END IF;
    -- The backstop to the publish gate, for a provider whose readiness lapsed after publishing. The
    -- listing's owner owns its engagement (projects.fn_session_engagement_for), so every escrow's payee.
    PERFORM finance.fn_assert_seller_payout_ready(
        CASE WHEN v_bp.owner_team_id IS NOT NULL THEN 'team' ELSE 'freelancer' END,
        COALESCE(v_bp.owner_team_id, v_bp.freelancer_profile_id));
    v_minutes := COALESCE(v_bp.session_minutes, 60);

    IF v_chosen > p_sittings - 1 THEN
        RAISE EXCEPTION 'This booking holds % sessions, and % times were chosen', p_sittings, v_chosen + 1
            USING ERRCODE = '22023';
    END IF;
    v_prev_end := p_starts_at + pg_catalog.make_interval(mins => projects.fn_sitting_minutes(v_bp.session_plan, 0, v_minutes));
    FOR k IN 1 .. v_chosen LOOP
        IF p_later_starts[k] IS NULL OR p_later_starts[k] < v_prev_end THEN
            RAISE EXCEPTION 'Each session has to start after the one before it ends — pick new times; nothing was charged'
                USING ERRCODE = 'PC409';
        END IF;
        v_prev_end := p_later_starts[k] + pg_catalog.make_interval(mins => projects.fn_sitting_minutes(v_bp.session_plan, k, v_minutes));
    END LOOP;

    SELECT * INTO v_eng FROM projects.fn_session_engagement_for(p_blueprint_id);
    SELECT * INTO v_project FROM projects.projects WHERE id = v_eng.o_project_id;
    IF projects.fn_is_session_host(v_project.id, p_buyer) THEN
        RAISE EXCEPTION 'You can''t book your own session' USING ERRCODE = 'PU422';
    END IF;

    v_schedule := projects.fn_session_host_schedule(v_project.id);
    IF v_schedule IS NOT NULL THEN
        PERFORM 1 FROM scheduling.schedules WHERE id = v_schedule FOR UPDATE;
        v_len := projects.fn_sitting_minutes(v_bp.session_plan, 0, v_minutes);
        IF NOT scheduling.fn_band_covers(v_schedule, 'working_hours'::scheduling.availability_kind,
               p_starts_at, p_starts_at + pg_catalog.make_interval(mins => v_len), p_blueprint_id) THEN
            RAISE EXCEPTION 'That time is outside the provider''s hours — pick another; nothing was charged'
                USING ERRCODE = 'PS409';
        END IF;
        -- The discovery-call gate's own predicate: blackouts, events and requested or confirmed calls,
        -- with the schedule's buffers — the rule the slot grid offered the time under.
        IF NOT scheduling.fn_slot_is_free(v_schedule, p_starts_at, p_starts_at + pg_catalog.make_interval(mins => v_len)) THEN
            RAISE EXCEPTION 'That time was just taken — pick another; nothing was charged' USING ERRCODE = 'PS409';
        END IF;
        FOR k IN 1 .. v_chosen LOOP
            v_len := projects.fn_sitting_minutes(v_bp.session_plan, k, v_minutes);
            IF NOT scheduling.fn_band_covers(v_schedule, 'working_hours'::scheduling.availability_kind,
                   p_later_starts[k], p_later_starts[k] + pg_catalog.make_interval(mins => v_len), p_blueprint_id) THEN
                RAISE EXCEPTION 'The time for session % is outside the provider''s hours — pick another; nothing was charged', k + 1
                    USING ERRCODE = 'PS409';
            END IF;
            IF NOT scheduling.fn_slot_is_free(v_schedule, p_later_starts[k],
                   p_later_starts[k] + pg_catalog.make_interval(mins => v_len)) THEN
                RAISE EXCEPTION 'The time for session % was just taken — pick another; nothing was charged', k + 1
                    USING ERRCODE = 'PS409';
            END IF;
        END LOOP;
    END IF;

    IF v_project.owner_team_id IS NOT NULL THEN
        v_payee_type := 'team'::public.assignment_type;
        v_payee_id := v_project.owner_team_id;
    ELSE
        v_payee_type := 'freelancer'::public.assignment_type;
        v_payee_id := v_project.owner_user_id;
    END IF;

    INSERT INTO projects.cohorts (project_id, project_stage_id, name, max_seats, status)
    VALUES (v_project.id, v_eng.o_stage_id, v_bp.title, 1, 'active'::projects.cohort_status)
    RETURNING id INTO v_cohort;
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id)
    VALUES (v_cohort, p_buyer, 1, 'active', p_order_line_id)
    RETURNING id INTO v_membership;

    FOR k IN 0 .. p_sittings - 1 LOOP
        v_start := CASE
            WHEN k = 0 THEN p_starts_at
            WHEN k <= v_chosen THEN p_later_starts[k]
            ELSE COALESCE(p_later_starts[v_chosen], p_starts_at) + pg_catalog.make_interval(days => 7 * (k - v_chosen))
        END;
        v_len := projects.fn_sitting_minutes(v_bp.session_plan, k, v_minutes);
        v_end := v_start + pg_catalog.make_interval(mins => v_len);
        v_amount := projects.fn_sitting_price(p_unit_amount, v_bp.pricing_unit, v_len);
        IF v_amount <= 0 THEN
            RAISE EXCEPTION 'Session % of this booking is too short to price — nothing was charged', k + 1
                USING ERRCODE = 'PS501';
        END IF;
        PERFORM finance.fn_assert_min_stage_price(v_amount, v_currency);
        v_client_fee := finance.fn_client_fee_minor(v_amount, v_currency);
        v_total := v_total + v_amount;
        v_plan_title := CASE WHEN pg_catalog.jsonb_typeof(v_bp.session_plan -> k) = 'object'
                             THEN NULLIF(pg_catalog.btrim(COALESCE(v_bp.session_plan -> k ->> 'title', '')), '') END;
        v_title := CASE WHEN p_sittings = 1 THEN COALESCE(v_bp.title || ' — ' || v_plan_title, v_bp.title)
                        WHEN v_plan_title IS NOT NULL
                        THEN pg_catalog.format('%s — session %s of %s: %s', v_bp.title, k + 1, p_sittings, v_plan_title)
                        ELSE pg_catalog.format('%s — session %s of %s', v_bp.title, k + 1, p_sittings) END;

        INSERT INTO projects.session_events (cohort_id, title, start_time, end_time)
        VALUES (v_cohort, v_title, v_start, v_end)
        RETURNING id INTO v_event;

        INSERT INTO finance.escrows (
            project_stage_id, cohort_membership_id, session_event_id, payer_business_id, payer_user_id,
            payee_type, payee_id, amount_cents, client_fee_cents, currency, status
        ) VALUES (
            v_eng.o_stage_id, v_membership, v_event,
            CASE WHEN p_payer_type = 'business' THEN p_payer_id END,
            CASE WHEN p_payer_type <> 'business' THEN p_payer_id END,
            v_payee_type, v_payee_id, v_amount, v_client_fee, v_currency, 'held'
        )
        RETURNING id INTO v_escrow;
        PERFORM finance.fn_wallet_debit(p_payer_id, p_payer_type, v_currency, v_amount + v_client_fee,
            'escrow_hold', 'escrows', v_escrow);

        INSERT INTO scheduling.events (
            schedule_id, project_id, kind, status, title, starts_at, ends_at, attendee_count, capacity,
            source_session_event_id, created_by
        ) VALUES (
            v_schedule, v_project.id, 'session'::scheduling.event_kind,
            CASE WHEN k <= v_chosen THEN 'confirmed'::scheduling.event_status ELSE 'tentative'::scheduling.event_status END,
            v_title, v_start, v_end, 1, 1, v_event, v_project.owner_user_id
        )
        RETURNING id INTO v_mirror;
        INSERT INTO scheduling.event_attendees (event_id, user_id, role, response, responded_at)
        VALUES
            (v_mirror, v_project.owner_user_id, 'host'::scheduling.attendee_role,
                'accepted'::scheduling.rsvp_response, pg_catalog.now()),
            (v_mirror, p_buyer, 'participant'::scheduling.attendee_role,
                CASE WHEN k <= v_chosen THEN 'accepted'::scheduling.rsvp_response ELSE 'pending'::scheduling.rsvp_response END,
                CASE WHEN k <= v_chosen THEN pg_catalog.now() END);

        v_deadline := NULL;
        IF k > v_chosen THEN
            v_deadline := LEAST(pg_catalog.now() + pg_catalog.make_interval(hours => v_window),
                                v_start - pg_catalog.make_interval(hours => v_notice));
            INSERT INTO scheduling.event_reschedules (event_id, round, mode, status, opened_by_user_id, opened_at, resolves_at)
            VALUES (v_mirror, 0, 'counterparty', 'collecting', v_project.owner_user_id, pg_catalog.now(), v_deadline);
            v_first_deadline := LEAST(COALESCE(v_first_deadline, v_deadline), v_deadline);
        END IF;

        v_sittings := v_sittings || pg_catalog.jsonb_build_object(
            'event_id', v_event, 'calendar_event_id', v_mirror, 'starts_at', v_start, 'ends_at', v_end,
            'escrow_id', v_escrow, 'provisional', k > v_chosen, 'agree_by', v_deadline);
    END LOOP;

    PERFORM comms.fn_notify(
        v_project.owner_user_id, 'session.booked',
        CASE WHEN p_sittings = 1 THEN 'Session booked' ELSE 'Session block booked' END,
        CASE WHEN p_sittings = 1
            THEN pg_catalog.format('"%s" was booked. The payment is held in escrow until after the session.', v_bp.title)
            ELSE pg_catalog.format('A block of %s sessions of "%s" was booked. Each session''s payment is held in escrow until after it.', p_sittings, v_bp.title)
        END,
        'projects.cohort_memberships', v_membership,
        pg_catalog.jsonb_build_object('sittings', p_sittings, 'amount_minor', v_total,
            'currency', v_currency),
        p_buyer, 'project', v_project.id, NULL, '/projects/' || v_project.slug
    );
    IF p_sittings - 1 > v_chosen THEN
        PERFORM comms.fn_notify(
            v_project.owner_user_id, 'session.scheduling_requested', 'Agree the remaining session times',
            pg_catalog.format('%s more sessions of "%s" are pencilled in weekly. Propose the times that suit you both within %s hours, or the pencilled-in times stand.',
                p_sittings - 1 - v_chosen, v_bp.title, v_window),
            'projects.cohorts', v_cohort, pg_catalog.jsonb_build_object('agree_by', v_first_deadline),
            p_buyer, 'project', v_project.id, NULL, '/projects/' || v_project.slug
        );
        PERFORM comms.fn_notify(
            p_buyer, 'session.scheduling_requested', 'Your remaining sessions are pencilled in',
            pg_catalog.format('%s The other %s are pencilled in weekly; your provider will propose times to agree with you within %s hours, or the pencilled-in times stand.',
                CASE WHEN v_chosen = 0
                     THEN pg_catalog.format('Your first session of "%s" is booked.', v_bp.title)
                     ELSE pg_catalog.format('Your first %s sessions of "%s" are booked.', v_chosen + 1, v_bp.title) END,
                p_sittings - 1 - v_chosen, v_window),
            'projects.cohorts', v_cohort, pg_catalog.jsonb_build_object('agree_by', v_first_deadline),
            v_project.owner_user_id, 'project', v_project.id, NULL, '/projects/' || v_project.slug
        );
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'membership_id', v_membership, 'cohort_id', v_cohort, 'project_id', v_project.id,
        'stage_id', v_eng.o_stage_id, 'slug', v_project.slug, 'sittings', v_sittings
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_confirm_seat(p_hold_id uuid, p_buyer uuid, p_payer_type text, p_payer_id uuid, p_amount bigint, p_currency text, p_order_line_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_hold projects.cohort_seat_holds;
    v_cohort projects.cohorts;
    v_project projects.projects;
    v_membership uuid;
    v_escrow uuid;
    v_payee_type public.assignment_type;
    v_payee_id uuid;
    v_client_fee bigint;
BEGIN
    SELECT * INTO v_hold FROM projects.cohort_seat_holds WHERE id = p_hold_id FOR UPDATE;
    IF NOT FOUND OR v_hold.user_id IS DISTINCT FROM p_buyer OR v_hold.status <> 'held' THEN
        RAISE EXCEPTION 'Your seat reservation is no longer held — reserve the seat again'
            USING ERRCODE = 'PC409';
    END IF;
    SELECT * INTO v_cohort FROM projects.cohorts WHERE id = v_hold.cohort_id FOR UPDATE;
    IF v_cohort.status <> 'enrolling'
       OR (v_cohort.enrolment_closes_at IS NOT NULL AND v_cohort.enrolment_closes_at <= pg_catalog.now()) THEN
        RAISE EXCEPTION 'This cohort stopped taking bookings while you were paying' USING ERRCODE = 'PS409';
    END IF;
    IF v_hold.expires_at <= pg_catalog.now()
       AND projects.fn_cohort_seats_taken(v_cohort.id, p_buyer) + projects.fn_cohort_seats_owed(v_cohort.id, p_buyer)
           + v_hold.seats > v_cohort.max_seats THEN
        RAISE EXCEPTION 'Your reservation lapsed and the seat was taken — nothing was charged'
            USING ERRCODE = 'PS409';
    END IF;
    IF p_payer_type NOT IN ('user', 'freelancer', 'business') THEN
        RAISE EXCEPTION 'Book a seat from your personal or business account' USING ERRCODE = 'PU422';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'This seat has no price to hold in escrow' USING ERRCODE = 'PF402';
    END IF;
    PERFORM finance.fn_assert_min_stage_price(p_amount, p_currency);
    v_client_fee := finance.fn_client_fee_minor(p_amount, p_currency);

    SELECT * INTO v_project FROM projects.projects WHERE id = v_cohort.project_id;
    IF v_project.owner_team_id IS NOT NULL THEN
        v_payee_type := 'team'::public.assignment_type;
        v_payee_id := v_project.owner_team_id;
    ELSE
        v_payee_type := 'freelancer'::public.assignment_type;
        v_payee_id := v_project.owner_user_id;
    END IF;
    PERFORM finance.fn_assert_seller_payout_ready(v_payee_type::text, v_payee_id);

    -- A seat given up earlier is taken again on the same row (one row per person per cohort).
    INSERT INTO projects.cohort_memberships (cohort_id, user_id, seats, status, order_line_id)
    VALUES (v_cohort.id, p_buyer, v_hold.seats, 'active', p_order_line_id)
    ON CONFLICT (cohort_id, user_id) DO UPDATE
       SET status = 'active', seats = EXCLUDED.seats, order_line_id = EXCLUDED.order_line_id,
           sponsor_membership_id = NULL, joined_at = pg_catalog.now(), cancelled_at = NULL
     WHERE projects.cohort_memberships.status <> 'active'
    RETURNING id INTO v_membership;
    IF v_membership IS NULL THEN
        RAISE EXCEPTION 'You already have a seat in this cohort' USING ERRCODE = 'PS409';
    END IF;

    INSERT INTO finance.escrows (
        project_stage_id, cohort_membership_id, payer_business_id, payer_user_id,
        payee_type, payee_id, amount_cents, client_fee_cents, currency, status
    ) VALUES (
        v_cohort.project_stage_id, v_membership,
        CASE WHEN p_payer_type = 'business' THEN p_payer_id END,
        CASE WHEN p_payer_type <> 'business' THEN p_payer_id END,
        v_payee_type, v_payee_id, p_amount, v_client_fee, pg_catalog.upper(p_currency), 'held'
    )
    RETURNING id INTO v_escrow;
    PERFORM finance.fn_wallet_debit(p_payer_id, p_payer_type, pg_catalog.upper(p_currency),
        p_amount + v_client_fee, 'escrow_hold', 'escrows', v_escrow);

    UPDATE projects.cohort_seat_holds
       SET status = 'converted', membership_id = v_membership, updated_at = pg_catalog.now()
     WHERE id = v_hold.id;
    UPDATE projects.waitlists
       SET status = 'converted', resolved_at = pg_catalog.now()
     WHERE service_blueprint_id = v_project.source_blueprint_id
       AND user_id = p_buyer
       AND status <> 'converted';
    PERFORM projects.fn_sync_sitting_mirrors(v_cohort.id);

    PERFORM comms.fn_notify(
        v_project.owner_user_id, 'session.booked', 'Seat booked',
        pg_catalog.format('A seat on "%s" was booked. The payment is held in escrow until after the session.', v_cohort.name),
        'projects.cohort_memberships', v_membership,
        pg_catalog.jsonb_build_object('escrow_id', v_escrow, 'seats', v_hold.seats,
            'amount_minor', p_amount, 'currency', pg_catalog.upper(p_currency)),
        p_buyer, 'project', v_project.id, NULL, '/projects/' || v_project.slug
    );
    RETURN v_membership;
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_fair_exit_open_ticket(p_ticket_id uuid, p_stage_id uuid, p_tier integer, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_floor integer;
    v_basis text;
    v_tier integer;
    v_ends timestamptz;
    v_quote jsonb;
    v_refunded bigint;
    v_count integer;
    e record;
BEGIN
    SELECT f.floor_tier, f.basis INTO v_floor, v_basis FROM projects.fn_fair_exit_floor(p_ticket_id, p_stage_id) f;
    v_quote := projects.fn_fair_exit_quote_for(p_stage_id, p_ticket_id, p_tier, false);

    IF v_basis = 'unclaimed_prepaid' THEN
        SELECT COALESCE(sum(x.amount_cents + x.client_fee_cents
                            + CASE WHEN x.deadline_bonus_outcome IS NULL THEN x.deadline_bonus_cents ELSE 0 END), 0)::bigint
          INTO v_refunded
          FROM finance.escrows x WHERE x.ticket_id = p_ticket_id AND x.status = 'held';
        PERFORM finance.fn_refund_ticket_escrow(p_ticket_id);
        RETURN pg_catalog.jsonb_build_object(
            'ticket_id', p_ticket_id, 'mode', 'refunded', 'windows', 0,
            'chosen_tier', p_tier, 'floor_tier', 0, 'basis', v_basis, 'tier', p_tier,
            'freelancer_paid_cents', 0, 'fee_cents', 0, 'client_refunded_cents', v_refunded,
            'refunded_now_cents', v_refunded, 'escrow_ids', '[]'::jsonb, 'ends_at', NULL);
    END IF;

    v_tier := GREATEST(p_tier, v_floor);
    v_ends := pg_catalog.now() + pg_catalog.make_interval(hours => projects.fn_fair_exit_contest_hours());
    v_count := 0;
    FOR e IN
        SELECT x.id FROM finance.escrows x
         WHERE x.ticket_id = p_ticket_id AND x.status = 'held'
         ORDER BY x.id
           FOR UPDATE
    LOOP
        PERFORM finance.fn_assert_no_open_dispute(e.id);
        INSERT INTO projects.fair_exit_windows
            (escrow_id, ticket_id, stage_id, exit_kind, chosen_tier, floor_tier, basis, tier, opened_by, ends_at)
        VALUES (e.id, p_ticket_id, p_stage_id, p_kind, p_tier, v_floor, v_basis, v_tier, auth.uid(), v_ends);
        v_count := v_count + 1;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object(
        'ticket_id', p_ticket_id, 'mode', 'window', 'windows', v_count,
        'chosen_tier', p_tier, 'floor_tier', v_floor, 'basis', v_basis, 'tier', v_tier,
        'freelancer_paid_cents', (v_quote->>'freelancer_paid_cents')::bigint,
        'fee_cents', (v_quote->>'fee_cents')::bigint,
        'client_refunded_cents', (v_quote->>'client_refunded_cents')::bigint,
        'refunded_now_cents', 0,
        'escrow_ids', (SELECT COALESCE(pg_catalog.jsonb_agg(w.escrow_id ORDER BY w.escrow_id), '[]'::jsonb)
                         FROM projects.fair_exit_windows w WHERE w.ticket_id = p_ticket_id AND w.status = 'open'),
        'ends_at', v_ends);
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_fair_exit_quote_for(p_stage_id uuid, p_ticket_id uuid, p_tier integer, p_claimed_only boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    RETURN (
        WITH settled AS (
            SELECT DISTINCT e.ticket_id
              FROM finance.escrows e
              JOIN projects.tickets tk ON tk.id = e.ticket_id
             WHERE e.project_stage_id = p_stage_id AND e.status = 'held' AND e.ticket_id IS NOT NULL
               AND (p_ticket_id IS NULL OR e.ticket_id = p_ticket_id)
               AND (NOT p_claimed_only OR tk.current_assignee_id IS NOT NULL)
               AND NOT projects.fn_ticket_has_live_fair_exit_window(e.ticket_id)
        ), floors AS (
            SELECT s.ticket_id, f.floor_tier, f.basis
              FROM settled s
             CROSS JOIN LATERAL projects.fn_fair_exit_floor(s.ticket_id, p_stage_id) f
        ), held AS (
            SELECT e.id, e.amount_cents::bigint + e.client_fee_cents AS amount,
                   -- A bonus still held goes back to the client whole on every Fair Exit (FBP DB13).
                   CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END::bigint AS bonus,
                   fl.basis = 'unclaimed_prepaid' AS prepaid,
                   GREATEST(p_tier, fl.floor_tier) AS settle_tier
              FROM finance.escrows e
              JOIN floors fl ON fl.ticket_id = e.ticket_id
             WHERE e.status = 'held'
        ), quoted AS (
            SELECT q.* FROM (
                SELECT pg_catalog.array_agg(h.id ORDER BY h.id) AS ids,
                       pg_catalog.array_agg(h.settle_tier * 100 ORDER BY h.id) AS bps
                  FROM held h WHERE NOT h.prepaid) s
             CROSS JOIN LATERAL finance.fn_escrow_split_quote(s.ids, s.bps) q
        ), split AS (
            SELECT h.amount, h.bonus, h.prepaid, x.fee_cents, x.payout_cents, x.refund_cents, x.client_fee_earned_cents
              FROM held h
              LEFT JOIN quoted x ON x.escrow_id = h.id
        )
        SELECT pg_catalog.jsonb_build_object(
            'tier', p_tier,
            'ticket_count', (SELECT count(*) FROM settled),
            'raised_count', (SELECT count(*) FROM floors fl
                              WHERE fl.basis <> 'unclaimed_prepaid' AND fl.floor_tier > p_tier),
            'held_cents', COALESCE(sum(amount + bonus), 0),
            'prepaid_cents', COALESCE(sum(amount + bonus) FILTER (WHERE prepaid), 0),
            'freelancer_paid_cents', COALESCE(sum(payout_cents) FILTER (WHERE NOT prepaid), 0),
            'fee_cents', COALESCE(sum(fee_cents) FILTER (WHERE NOT prepaid), 0),
            'service_fee_cents', COALESCE(sum(client_fee_earned_cents) FILTER (WHERE NOT prepaid), 0),
            'client_refunded_cents', COALESCE(sum(refund_cents + bonus) FILTER (WHERE NOT prepaid), 0)
                                   + COALESCE(sum(amount + bonus) FILTER (WHERE prepaid), 0)
        )
        FROM split
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_project_held_tickets(p_project_id uuid)
 RETURNS TABLE(ticket_id uuid, stage_id uuid, stage_name text, sort_order integer, stage_status stage_status, claimed boolean, held_cents bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance'
AS $function$
    SELECT tk.id, ps.id, COALESCE(NULLIF(btrim(ps.name), ''), 'Untitled stage'), ps.sort_order, ps.status,
           tk.current_assignee_id IS NOT NULL,
           SUM(e.amount_cents + e.client_fee_cents
               + CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END)::bigint
      FROM finance.escrows e
      JOIN projects.tickets tk ON tk.id = e.ticket_id
      JOIN projects.project_stages ps ON ps.id = e.project_stage_id
     WHERE ps.project_id = p_project_id AND e.status = 'held'
       AND NOT projects.fn_escrow_in_fair_exit_window(e.id)
     GROUP BY tk.id, ps.id, ps.name, ps.sort_order, ps.status, tk.current_assignee_id
     ORDER BY ps.sort_order, tk.id;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_release_expired_claims(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'security', 'org', 'auth'
AS $function$
DECLARE
    v_minutes      integer;
    v_count        integer := 0;
    r              record;
    v_t            record;
    v_escrow       record;
    v_prepaid      boolean;
    v_held_before  bigint;
    v_refunded     bigint;
    v_reservations integer;
    v_ttl_hours    integer;
    v_expires      timestamptz;
    v_new_status   ticket_status;
    v_href         text;
    v_state        text;
    v_message      text;
BEGIN
    SELECT (value #>> '{}')::integer INTO v_minutes
    FROM security.platform_params WHERE key = 'claim_ttl_minutes';
    v_minutes := GREATEST(COALESCE(v_minutes, 1440), 1);

    FOR r IN
        SELECT t.id, t.title, t.slug AS ticket_slug, t.current_stage_id AS stage_id,
               p.id AS project_id, p.slug AS project_slug,
               COALESCE(p.client_user_id, p.owner_user_id) AS client_person
          FROM projects.tickets t
          JOIN projects.projects p ON p.id = t.project_id
         WHERE t.status = 'claimed'::ticket_status
           AND t.claimed_at IS NOT NULL
           AND t.claimed_at < p_now - make_interval(mins => v_minutes)
         ORDER BY t.claimed_at, t.id
         LIMIT GREATEST(COALESCE(p_limit, 200), 1)
           FOR UPDATE OF t SKIP LOCKED
    LOOP
        BEGIN
            v_ttl_hours := NULL;
            v_expires := NULL;
            SELECT t.status, t.current_assignee_id AS claimant, t.claimed_at INTO v_t
              FROM projects.tickets t WHERE t.id = r.id;
            IF v_t.status IS DISTINCT FROM 'claimed'::ticket_status OR v_t.claimed_at IS NULL
               OR v_t.claimed_at >= p_now - make_interval(mins => v_minutes) THEN
                PERFORM ops.fn_log_scheduler_event(
                    'projects-release-expired-claims', 'changed_under_lock', 'warn',
                    format('ticket %s was no longer a lapsed claim under the sweep''s lock; nothing was released', r.id),
                    jsonb_build_object('ticket_id', r.id, 'status', v_t.status)
                );
                CONTINUE;
            END IF;

            SELECT e.id, e.hold_total_cents, e.currency, e.created_at INTO v_escrow
              FROM finance.escrows e
             WHERE e.ticket_id = r.id AND e.status = 'held' AND e.revision_id IS NULL
               AND e.cohort_membership_id IS NULL
             ORDER BY e.created_at, e.id
             LIMIT 1
               FOR UPDATE;
            v_prepaid := v_escrow.id IS NOT NULL AND v_escrow.created_at < v_t.claimed_at;
            v_href := '/projects/' || r.project_slug || '/board?tkv=' || r.ticket_slug;

            IF v_prepaid THEN
                v_ttl_hours := finance.fn_prepaid_escrow_ttl_hours(r.project_id);
                v_expires := p_now + make_interval(hours => v_ttl_hours);
                UPDATE finance.escrows
                   SET payee_type = NULL, payee_id = NULL, expires_at = v_expires
                 WHERE id = v_escrow.id AND status = 'held';
                v_refunded := 0;
                v_reservations := 0;
                v_new_status := 'todo'::ticket_status;
            ELSE
                SELECT COALESCE(SUM(e.hold_total_cents), 0) INTO v_held_before
                  FROM finance.escrows e WHERE e.ticket_id = r.id AND e.status = 'held';
                PERFORM finance.fn_refund_ticket_escrow(r.id);
                SELECT v_held_before - COALESCE(SUM(e.hold_total_cents), 0) INTO v_refunded
                  FROM finance.escrows e WHERE e.ticket_id = r.id AND e.status = 'held';
                v_reservations := finance.fn_refund_ticket_reservations(r.id, NULL, 'claim_ttl_expired');
                v_new_status := 'backlog'::ticket_status;
            END IF;

            -- trg_ticket_claim_before sends a ticket whose assignee leaves to New; a re-armed one is
            -- still funded, so it then goes on to Ready.
            UPDATE projects.tickets
               SET current_assignee_id = NULL,
                   status = 'backlog'::ticket_status,
                   claimed_at = NULL,
                   updated_at = now()
             WHERE id = r.id AND status = 'claimed'::ticket_status;
            IF v_new_status = 'todo'::ticket_status THEN
                UPDATE projects.tickets
                   SET status = 'todo'::ticket_status, updated_at = now()
                 WHERE id = r.id AND status = 'backlog'::ticket_status;
            END IF;

            INSERT INTO projects.ticket_history
                (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
            VALUES (
                r.id, COALESCE(v_t.claimant, r.client_person), 'claim_expired', r.stage_id, r.stage_id,
                'claimed'::ticket_status, v_new_status,
                jsonb_build_object(
                    'claimed_at', v_t.claimed_at, 'ttl_minutes', v_minutes,
                    'escrow_id', v_escrow.id, 'prepaid', v_prepaid,
                    'refunded_cents', v_refunded, 'prepaid_stages_refunded', v_reservations,
                    'currency', v_escrow.currency, 'expires_at', v_expires, 'ttl_hours', v_ttl_hours
                )
            );

            IF v_t.claimant IS NOT NULL THEN
                PERFORM comms.fn_notify(
                    v_t.claimant, 'ticket.claim_expired', 'Your claim expired',
                    format('Work on "%s" didn''t start within %s of your claim, so it is back on the board for another freelancer. Nothing was paid for it.',
                           r.title,
                           CASE WHEN v_minutes % 1440 = 0 THEN (v_minutes / 1440) || CASE WHEN v_minutes = 1440 THEN ' day' ELSE ' days' END
                                WHEN v_minutes % 60 = 0 THEN (v_minutes / 60) || ' hours'
                                ELSE v_minutes || ' minutes' END),
                    'projects.tickets', r.id,
                    jsonb_build_object('reason', 'claim_ttl_expired', 'prepaid', v_prepaid),
                    NULL, 'project', r.project_id, NULL, v_href
                );
            END IF;
            IF r.client_person IS NOT NULL AND r.client_person IS DISTINCT FROM v_t.claimant THEN
                IF v_prepaid THEN
                    PERFORM comms.fn_notify(
                        r.client_person, 'ticket.claim_expired', 'A claim expired — still funded',
                        format('The claim on "%s" expired before work started. It is back in Ready, still funded, for the next freelancer to claim; if nobody claims it within %s, its escrow comes back to your wallet.',
                               r.title,
                               CASE WHEN v_ttl_hours % 24 = 0 THEN (v_ttl_hours / 24) || ' days' ELSE v_ttl_hours || ' hours' END),
                        'projects.tickets', r.id,
                        jsonb_build_object('escrow_id', v_escrow.id, 'amount_minor', v_escrow.hold_total_cents,
                                           'currency', v_escrow.currency, 'expires_at', v_expires,
                                           'reason', 'claim_ttl_expired'),
                        NULL, 'project', r.project_id, NULL, v_href
                    );
                ELSIF v_refunded > 0 THEN
                    PERFORM comms.fn_notify(
                        r.client_person, 'escrow.refunded', 'Escrow returned',
                        format(CASE WHEN v_reservations > 0
                                    THEN 'The claim on "%s" expired before work started, so its escrow and the later stages you prepaid are back in your wallet. The ticket is back in New.'
                                    ELSE 'The claim on "%s" expired before work started, so its escrow is back in your wallet. The ticket is back in New.' END,
                               r.title),
                        'projects.tickets', r.id,
                        jsonb_build_object('escrow_id', v_escrow.id, 'amount_minor', v_refunded,
                                           'currency', v_escrow.currency, 'reason', 'claim_ttl_expired'),
                        NULL, 'project', r.project_id, NULL, v_href
                    );
                END IF;
            END IF;

            v_count := v_count + 1;
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
            PERFORM ops.fn_log_scheduler_event(
                'projects-release-expired-claims', 'release_failed', 'error',
                format('ticket %s could not be released: %s (%s)', r.id, v_message, v_state),
                jsonb_build_object('ticket_id', r.id, 'project_id', r.project_id, 'sqlstate', v_state)
            );
        END;
    END LOOP;

    RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_settle_fair_exit_ticket(p_ticket_id uuid, p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'comms'
AS $function$
DECLARE
    v_tier integer;
    v_tiers integer;
    v_escrows uuid[];
    v_extra integer;
    v_quote jsonb;
    v_stage uuid;
    v_project uuid;
    v_slug text;
    v_owner uuid;
    v_title text;
    v_assignee uuid;
    v_currency text;
    v_body text;
BEGIN
    SELECT t.project_id, p.slug, COALESCE(p.client_user_id, p.owner_user_id),
           COALESCE(NULLIF(btrim(t.title), ''), 'Untitled ticket'), t.current_assignee_id
      INTO v_project, v_slug, v_owner, v_title, v_assignee
      FROM projects.tickets t JOIN projects.projects p ON p.id = t.project_id
     WHERE t.id = p_ticket_id
       FOR UPDATE OF t;
    PERFORM 1 FROM projects.fair_exit_windows w
     WHERE w.ticket_id = p_ticket_id AND w.status = 'open' ORDER BY w.id FOR UPDATE;

    UPDATE projects.fair_exit_windows w
       SET status = 'settled', settled_at = now(), settled_by = 'fact'
     WHERE w.ticket_id = p_ticket_id AND w.status = 'open'
       AND NOT EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = w.escrow_id AND e.status = 'held');

    IF NOT EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                    WHERE w.ticket_id = p_ticket_id AND w.status = 'open' AND w.ends_at <= p_now)
       OR EXISTS (SELECT 1 FROM projects.fair_exit_windows w
                   WHERE w.ticket_id = p_ticket_id AND w.status = 'open' AND w.ends_at > p_now) THEN
        RETURN NULL;
    END IF;

    SELECT min(w.tier), count(DISTINCT w.tier), array_agg(w.escrow_id ORDER BY w.escrow_id), min(w.stage_id::text)::uuid
      INTO v_tier, v_tiers, v_escrows, v_stage
      FROM projects.fair_exit_windows w WHERE w.ticket_id = p_ticket_id AND w.status = 'open';
    SELECT count(*) INTO v_extra FROM finance.escrows e
     WHERE e.ticket_id = p_ticket_id AND e.status = 'held' AND NOT (e.id = ANY (v_escrows));
    IF v_tiers <> 1 OR v_extra > 0 THEN
        RAISE EXCEPTION 'Ticket % holds escrow outside its Fair Exit windows, so they cannot settle as one.', p_ticket_id
            USING ERRCODE = 'object_not_in_prerequisite_state',
                  DETAIL = jsonb_build_object('reason', 'fair_exit_mixed', 'ticket_id', p_ticket_id)::text;
    END IF;

    SELECT jsonb_build_object(
               'freelancer_paid_cents', COALESCE(sum(s.payout_cents), 0),
               'fee_cents', COALESCE(sum(s.fee_cents), 0),
               'client_refunded_cents', COALESCE(sum(s.refund_cents
                   + CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END), 0)),
           max(upper(e.currency))
      INTO v_quote, v_currency
      FROM finance.escrows e
      JOIN finance.fn_escrow_split_quote(v_escrows, ARRAY[v_tier * 100]) s ON s.escrow_id = e.id;

    IF v_tier = 0 THEN
        PERFORM finance.fn_refund_ticket_escrow(p_ticket_id);
    ELSE
        PERFORM finance.fn_fair_exit_release(p_ticket_id, v_tier * 100);
    END IF;

    UPDATE projects.fair_exit_windows
       SET status = 'settled', settled_at = now(), settled_by = 'window'
     WHERE ticket_id = p_ticket_id AND status = 'open';

    v_body := format('The Fair Exit contest window on "%s" closed uncontested: %s%% of its escrow was paid to the freelancer and the rest returned to the paying wallet.',
                     v_title, v_tier);
    IF v_tier > 0 THEN
        PERFORM projects.fn_notify_payees(
            v_escrows, ARRAY(SELECT x FROM unnest(ARRAY[v_assignee]) x WHERE x IS NOT NULL),
            'fair_exit.settled', 'Fair Exit settled', v_body,
            'projects.tickets', p_ticket_id, v_project, '/projects/' || v_slug || '/board'
        );
    END IF;
    IF v_owner IS NOT NULL THEN
        PERFORM comms.fn_notify(
            v_owner, 'fair_exit.settled', 'Fair Exit settled', v_body,
            'projects.tickets', p_ticket_id, v_quote || jsonb_build_object('tier', v_tier, 'currency', v_currency),
            NULL, 'project', v_project, NULL, '/projects/' || v_slug || '/board'
        );
    END IF;

    RETURN v_quote || jsonb_build_object('ticket_id', p_ticket_id, 'stage_id', v_stage, 'tier', v_tier,
                                         'currency', v_currency, 'escrow_ids', to_jsonb(v_escrows));
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_settle_project_escrow(p_project_id uuid, p_tiers jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'auth'
AS $function$
DECLARE
    v_tiers jsonb := COALESCE(p_tiers, '{}'::jsonb);
    v_blocked text;
    v_missing jsonb;
    v_currency text;
    v_reason text;
    s record;
    t record;
    v_tier integer;
    v_result jsonb;
    v_stages jsonb := '[]'::jsonb;
    v_paid bigint := 0;
    v_fee bigint := 0;
    v_refunded bigint := 0;
    v_reserved bigint := 0;
    v_closed integer := 0;
    v_windows integer := 0;
    v_settles timestamptz;
BEGIN
    IF jsonb_typeof(v_tiers) <> 'object' THEN
        RAISE EXCEPTION 'Tiers are an object of stage id to 0, 25, 50, 75 or 100.' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    v_blocked := projects.fn_project_cancel_blocked(p_project_id);
    IF v_blocked = 'ended' THEN
        RAISE EXCEPTION 'This project has already ended and can no longer be cancelled.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    ELSIF v_blocked = 'dispute' THEN
        FOR t IN
            SELECT e.id FROM finance.escrows e
              JOIN projects.project_stages ps ON ps.id = e.project_stage_id
             WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
             ORDER BY e.id
        LOOP
            PERFORM finance.fn_assert_no_open_dispute(t.id);
        END LOOP;
    ELSIF v_blocked = 'sittings' THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PF409',
            MESSAGE = 'This engagement holds escrow for booked sittings, which settle through each sitting. Settle or refund them first, then cancel.',
            DETAIL = jsonb_build_object('reason', 'sittings')::text,
            HINT = 'sittings';
    ELSIF v_blocked = 'settling' THEN
        RAISE EXCEPTION 'A stage is being paid out right now. Try again once that settles.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    SELECT jsonb_agg(jsonb_build_object('stage_id', m.stage_id, 'stage_name', m.stage_name) ORDER BY m.sort_order)
      INTO v_missing
      FROM (SELECT DISTINCT h.stage_id, h.stage_name, h.sort_order
              FROM projects.fn_project_held_tickets(p_project_id) h
             WHERE h.claimed AND COALESCE(v_tiers->>(h.stage_id::text), '') NOT IN ('0', '25', '50', '75', '100')) m;
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'Choose how much of the work was delivered on every stage with claimed work.'
            USING ERRCODE = 'invalid_parameter_value',
                  DETAIL = jsonb_build_object('reason', 'tier_required', 'stages', v_missing)::text;
    END IF;

    SELECT CASE WHEN p.client_user_id IS NOT NULL THEN 'service_cancelled' ELSE 'project_cancelled' END,
           upper(COALESCE(p.currency, 'USD'))
      INTO v_reason, v_currency
      FROM projects.projects p WHERE p.id = p_project_id;
    v_currency := COALESCE(
        (SELECT upper(e.currency) FROM finance.escrows e
           JOIN projects.project_stages ps ON ps.id = e.project_stage_id
          WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
          ORDER BY e.id LIMIT 1),
        v_currency
    );

    FOR t IN
        SELECT h.ticket_id, SUM(h.held_cents)::bigint AS held_cents
          FROM projects.fn_project_held_tickets(p_project_id) h
         WHERE NOT h.claimed
         GROUP BY h.ticket_id
         ORDER BY h.ticket_id
    LOOP
        PERFORM finance.fn_refund_ticket_escrow(t.ticket_id);
        v_refunded := v_refunded + t.held_cents;
    END LOOP;

    FOR s IN
        SELECT DISTINCT h.stage_id, h.stage_name, h.sort_order
          FROM projects.fn_project_held_tickets(p_project_id) h
         WHERE h.claimed
         ORDER BY h.sort_order
    LOOP
        v_tier := (v_tiers->>(s.stage_id::text))::integer;
        v_result := projects.fn_fair_exit_end_stage(p_project_id, s.stage_id, v_tier, 'project');
        v_windows := v_windows + COALESCE((v_result->>'windows_opened')::integer, 0);
        v_settles := COALESCE(v_settles, (v_result->>'settles_at')::timestamptz);
        v_paid := v_paid + COALESCE((v_result->>'freelancer_paid_cents')::bigint, 0);
        v_fee := v_fee + COALESCE((v_result->>'fee_cents')::bigint, 0);
        v_refunded := v_refunded + COALESCE((v_result->>'client_refunded_cents')::bigint, 0);
        v_closed := v_closed + COALESCE((v_result->>'tickets_cancelled')::integer, 0);
        v_stages := v_stages || jsonb_build_array(jsonb_build_object(
            'stage_id', s.stage_id,
            'stage_name', s.stage_name,
            'tier', v_tier,
            'freelancer_paid_cents', COALESCE((v_result->>'freelancer_paid_cents')::bigint, 0),
            'fee_cents', COALESCE((v_result->>'fee_cents')::bigint, 0),
            'client_refunded_cents', COALESCE((v_result->>'client_refunded_cents')::bigint, 0)
        ));
    END LOOP;

    SELECT COALESCE(SUM(e.hold_total_cents), 0)::bigint INTO v_reserved
      FROM finance.escrows e
      JOIN projects.project_stages ps ON ps.id = e.project_stage_id
     WHERE ps.project_id = p_project_id AND e.status = 'reserved';
    FOR t IN
        SELECT DISTINCT e.ticket_id
          FROM finance.escrows e
          JOIN projects.project_stages ps ON ps.id = e.project_stage_id
         WHERE ps.project_id = p_project_id AND e.status = 'reserved' AND e.ticket_id IS NOT NULL
         ORDER BY e.ticket_id
    LOOP
        PERFORM finance.fn_refund_ticket_reservations(t.ticket_id, NULL, v_reason);
    END LOOP;

    FOR t IN
        SELECT tk.id, tk.status, tk.current_stage_id
          FROM projects.tickets tk
         WHERE tk.project_id = p_project_id
           AND tk.status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status)
         ORDER BY tk.id
           FOR UPDATE
    LOOP
        UPDATE projects.tickets SET status = 'cancelled'::ticket_status, hidden_until = NULL WHERE id = t.id;
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
        VALUES
            (t.id, auth.uid(), 'status_changed', t.current_stage_id, t.current_stage_id, t.status,
             'cancelled'::ticket_status,
             jsonb_build_object('from_status', t.status, 'to_status', 'cancelled', 'reason', v_reason));
        v_closed := v_closed + 1;
    END LOOP;

    UPDATE projects.project_stages
       SET status = 'cancelled'::stage_status
     WHERE project_id = p_project_id
       AND status IN ('open'::stage_status, 'assigned'::stage_status, 'in_progress'::stage_status,
                      'submitted'::stage_status, 'revisions'::stage_status);

    UPDATE projects.stage_revision_requests r
       SET status = 'cancelled'
      FROM projects.project_stages ps
     WHERE ps.id = r.project_stage_id AND ps.project_id = p_project_id AND r.status = 'awaiting_payment';

    RETURN jsonb_build_object(
        'currency', v_currency,
        'stages', v_stages,
        'freelancer_paid_cents', v_paid,
        'fee_cents', v_fee,
        'client_refunded_cents', v_refunded + v_reserved,
        'tickets_cancelled', v_closed,
        'windows_opened', v_windows,
        'settles_at', v_settles
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_settle_stage(p_project_id uuid, p_stage_id uuid, p_actor uuid, p_auto boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_currency text;
    v_stage_name text;
    v_stage_status public.stage_status;
    t record;
    a record;
    v_released int := 0;
    v_refunded int := 0;
    v_refunded_cents bigint := 0;
    v_ids uuid[] := '{}'::uuid[];
    v_got uuid[];
    v_unbound uuid[];
    v_assignees uuid[];
    v_paid bigint := 0;
    v_fee bigint := 0;
    v_splits jsonb;
    v_unlocked boolean := false;
    v_slug text;
    v_owner uuid;
BEGIN
    SELECT ps.name, ps.status, p.currency INTO v_stage_name, v_stage_status, v_currency
    FROM projects.project_stages ps
    JOIN projects.projects p ON p.id = ps.project_id
    WHERE ps.id = p_stage_id AND ps.project_id = p_project_id
    FOR UPDATE OF ps;

    IF v_stage_name IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;
    IF v_stage_status NOT IN ('open'::public.stage_status, 'assigned'::public.stage_status, 'in_progress'::public.stage_status,
                              'submitted'::public.stage_status, 'revisions'::public.stage_status, 'approved'::public.stage_status) THEN
        RAISE EXCEPTION 'This stage is already % — only an unsettled stage can be approved.', v_stage_status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    -- Approval pays whoever was hired. With no bound escrow on the stage — held or already released —
    -- nobody was hired, and completing its tickets would only hand the prepaid money back. Money a Fair
    -- Exit window owns was ended on its ticket (PM-WP4a) and settles on that window, not here.
    IF NOT EXISTS (
        SELECT 1 FROM finance.escrows
         WHERE project_stage_id = p_stage_id AND ticket_id IS NOT NULL AND payee_id IS NOT NULL
           AND status IN ('held', 'released')
           AND NOT projects.fn_escrow_in_fair_exit_window(id)
    ) THEN
        IF EXISTS (SELECT 1 FROM finance.escrows
                    WHERE project_stage_id = p_stage_id AND status = 'held' AND payee_id IS NULL) THEN
            RAISE EXCEPTION 'Nobody has been hired on this stage — its prepaid escrow waits for a freelancer to claim a ticket, so there is no one to pay yet.'
                USING ERRCODE = 'object_not_in_prerequisite_state';
        END IF;
        RAISE EXCEPTION 'No funded (held) escrow to release for this stage.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    -- Read before settlement: a Pipeline ticket advances to its next stage when this one completes, so
    -- its assignee would no longer be found on this stage afterwards.
    v_assignees := ARRAY(SELECT DISTINCT tk.current_assignee_id FROM projects.tickets tk
                          WHERE tk.current_stage_id = p_stage_id AND tk.current_assignee_id IS NOT NULL);

    -- Settle every hired ticket holding escrow on this stage through the guarded status path: each lands
    -- `completed` (or on its next required stage) with payment_status `released`. fn_release_ticket_escrow
    -- still applies the payer's platform fee and routes team payees through fn_split_team_payout.
    -- A ticket whose held escrow is still unbound goes back to its payer and keeps its status. A ticket
    -- a ticket-level Fair Exit ended is its window's, and is left alone. Every ticket is locked first, then
    -- every seller's fee position (finance.fn_lock_fee_positions), so two stages of one client paying the
    -- same sellers settle one after the other.
    PERFORM 1 FROM projects.tickets tk
      WHERE tk.id IN (SELECT x.ticket_id FROM finance.escrows x
                       WHERE x.project_stage_id = p_stage_id AND x.status = 'held')
      ORDER BY tk.id FOR UPDATE;
    PERFORM finance.fn_lock_fee_positions(ARRAY(
        SELECT x.id FROM finance.escrows x
         WHERE x.project_stage_id = p_stage_id AND x.status = 'held' AND x.payee_id IS NOT NULL));
    FOR t IN
        SELECT DISTINCT ticket_id
        FROM finance.escrows
        WHERE project_stage_id = p_stage_id AND status = 'held' AND ticket_id IS NOT NULL
          AND NOT projects.fn_ticket_has_live_fair_exit_window(ticket_id)
        ORDER BY ticket_id
    LOOP
        v_unbound := ARRAY(SELECT e.id FROM finance.escrows e
                            WHERE e.ticket_id = t.ticket_id AND e.project_stage_id = p_stage_id
                              AND e.status = 'held' AND e.payee_id IS NULL);
        IF cardinality(v_unbound) > 0 THEN
            PERFORM finance.fn_refund_ticket_escrow(t.ticket_id);
            v_refunded_cents := v_refunded_cents + COALESCE((
                SELECT SUM(e.hold_total_cents) FROM finance.escrows e
                 WHERE e.id = ANY (v_unbound) AND e.status = 'refunded'), 0);
            IF EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = ANY (v_unbound) AND e.status = 'refunded') THEN
                v_refunded := v_refunded + 1;
            END IF;
            CONTINUE;
        END IF;

        v_got := projects.fn_settle_ticket_stage(t.ticket_id, p_stage_id, 'stage_approved');
        v_ids := v_ids || v_got;
        IF cardinality(v_got) > 0 THEN
            v_released := v_released + 1;
        END IF;
    END LOOP;

    -- This call's releases only: an escrow an earlier acceptance released is not reported again.
    SELECT COALESCE(SUM(GREATEST(COALESCE(released_cents, amount_cents)
                                 + CASE WHEN deadline_bonus_outcome = 'paid' THEN deadline_bonus_cents ELSE 0 END
                                 - platform_fee_cents, 0)), 0),
           COALESCE(SUM(platform_fee_cents), 0)
    INTO v_paid, v_fee
    FROM finance.escrows
    WHERE id = ANY (v_ids) AND status = 'released';

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'member_user_id', psp.member_user_id,
        'amount_cents', psp.amount_cents,
        'currency', psp.currency)), '[]'::jsonb)
    INTO v_splits
    FROM finance.payout_splits psp
    WHERE psp.escrow_id = ANY (v_ids);

    UPDATE projects.project_stages
    SET status = 'paid'::public.stage_status, completed_at = now()
    WHERE id = p_stage_id;

    -- The stages that wait for this one and are due now open (PM-D7b, #608 (a)); a positive delay is
    -- the opening sweep's (projects.fn_open_due_stages).
    PERFORM projects.fn_open_due_dependants(p_stage_id, p_actor);

    SELECT p.slug, COALESCE(p.client_user_id, p.owner_user_id) INTO v_slug, v_owner FROM projects.projects p WHERE p.id = p_project_id;

    -- Everyone this approval paid (individual payees and every team-split recipient), plus the stage's
    -- assignees as they stood before settlement, whom an earlier acceptance may already have paid.
    PERFORM projects.fn_notify_payees(
        v_ids,
        v_assignees,
        'stage_approved', 'Stage approved & paid',
        CASE WHEN cardinality(v_ids) > 0
             THEN format('"%s" was approved — your payout has been released.', v_stage_name)
             ELSE format('"%s" was approved and closed — its payouts were released on acceptance.', v_stage_name) END,
        'project_stages', p_stage_id, p_project_id, '/projects/' || v_slug
    );

    -- The client side: the project owner and, when another client member approved, that approver.
    FOR a IN
        SELECT DISTINCT u AS uid FROM unnest(ARRAY[v_owner, p_actor]) AS u WHERE u IS NOT NULL
    LOOP
        PERFORM comms.fn_notify(
            a.uid, 'stage_approved', 'Stage settled',
            CASE WHEN p_auto
                 THEN pg_catalog.format('"%s" was settled automatically: every ticket on it was approved and nothing on it is held.', v_stage_name)
                 WHEN v_released > 0
                 THEN format('"%s" is settled — held escrow on %s ticket(s) was released to the freelancers.',
                             v_stage_name, v_released)
                 ELSE format('"%s" is settled — every ticket on it was already paid on acceptance.', v_stage_name) END
            || CASE WHEN v_refunded > 0
                    THEN format(' %s prepaid ticket(s) nobody claimed were refunded to your wallet.', v_refunded)
                    ELSE '' END,
            'project_stages', p_stage_id,
            jsonb_build_object('released_count', v_released, 'total_paid_cents', v_paid, 'fee_cents', v_fee,
                               'refunded_count', v_refunded, 'refunded_cents', v_refunded_cents,
                               'currency', upper(COALESCE(v_currency, 'USD'))),
            p_actor, 'project', p_project_id, NULL, '/projects/' || v_slug
        );
    END LOOP;

    IF p_auto THEN
        INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
        VALUES (
            p_project_id, COALESCE(p_actor, v_owner), 'stage_settled',
            pg_catalog.jsonb_build_object('stage_id', p_stage_id, 'automatic', true, 'reason', 'auto_approve',
                'released_count', v_released, 'refunded_count', v_refunded),
            'projects.project_stages', p_stage_id
        );
    END IF;

    -- ── Projective Unlock (E7 handover) ──────────────────────────────────────────────────────────
    -- If no stage remains unsettled, the final escrow has just been released: lift the protected phase
    -- for the whole project (disables the PII filter, unlocks the full file library — the "Contact
    -- Handover", brain.md §Messaging) and notify everyone who took part.
    IF NOT EXISTS (
        SELECT 1 FROM projects.project_stages
        WHERE project_id = p_project_id
            AND archived_at IS NULL
            AND status NOT IN ('paid'::public.stage_status, 'cancelled'::public.stage_status)
    ) THEN
        UPDATE projects.projects
        SET handover_unlocked_at = now()
        WHERE id = p_project_id AND handover_unlocked_at IS NULL;

        IF FOUND THEN
            v_unlocked := true;
            FOR a IN
                SELECT DISTINCT pm.sender_user_id AS uid
                FROM comms.project_messages pm
                JOIN comms.project_channels pc ON pc.id = pm.channel_id
                WHERE pc.project_id = p_project_id
                UNION
                SELECT p.owner_user_id FROM projects.projects p WHERE p.id = p_project_id
                UNION
                SELECT p.client_user_id FROM projects.projects p
                 WHERE p.id = p_project_id AND p.client_user_id IS NOT NULL
                UNION
                SELECT sa.freelancer_profile_id
                  FROM projects.stage_assignments sa
                  JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                 WHERE ps.project_id = p_project_id AND sa.assignee_type = 'freelancer'
                   AND sa.status IN ('assigned', 'accepted', 'completed')
                UNION
                SELECT tm.user_id
                  FROM projects.stage_assignments sa
                  JOIN projects.project_stages ps ON ps.id = sa.project_stage_id
                  JOIN org.team_members tm ON tm.team_id = sa.team_id AND tm.status = 'active'
                 WHERE ps.project_id = p_project_id AND sa.assignee_type = 'team'
                   AND sa.status IN ('assigned', 'accepted', 'completed')
            LOOP
                CONTINUE WHEN a.uid IS NULL;
                PERFORM comms.fn_notify(
                    a.uid, 'project_handover', 'Projective Unlock',
                    'This project is complete — contact sharing is unlocked and every file is ready to download.',
                    'projects', p_project_id
                );
            END LOOP;
        END IF;

        -- The last money has settled, so the engagement completes when its tickets have all ended (EX1,
        -- Decision #546). Quiet when the handover notice above has just told everyone; a reopened one,
        -- whose handover was already lifted, says `project.completed` instead.
        PERFORM projects.fn_complete_project(p_project_id, p_actor,
            CASE WHEN p_auto THEN 'Every stage settled automatically' ELSE 'Every stage approved and paid' END,
            NOT v_unlocked);
    END IF;

    RETURN jsonb_build_object(
        'released_count', v_released,
        'total_paid_cents', v_paid,
        'fee_cents', v_fee,
        'refunded_count', v_refunded,
        'refunded_cents', v_refunded_cents,
        'splits', v_splits,
        'stage_status', 'paid',
        'handover_unlocked', v_unlocked
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_stage_funding_need(p_stage_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    WITH need AS (
        SELECT q.price, CASE WHEN COALESCE(q.price, 0) > 0
                             THEN projects.fn_ticket_stage_bonus(q.id, p_stage_id, q.price) ELSE 0 END AS bonus,
               projects.fn_ticket_stage_client_fee(q.id, q.price) AS client_fee
          FROM (
            SELECT t.id, projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps) AS price
              FROM projects.tickets t
              JOIN projects.project_stages ps ON ps.id = t.current_stage_id
             WHERE t.current_stage_id = p_stage_id
               -- Whatever its payment history, a ticket holding nothing is fundable (PM-WP4b): the
               -- NOT EXISTS below is what decides, the mirror only rules out held and finished money.
               AND projects.fn_payment_status_fundable(t.payment_status)
               AND t.archived_at IS NULL
               AND t.status NOT IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status,
                                    'reported_hidden'::public.ticket_status)
               AND NOT EXISTS (
                   SELECT 1 FROM finance.escrows e
                    WHERE e.ticket_id = t.id AND e.revision_id IS NULL
                      AND (e.status = 'held' OR (e.status = 'reserved' AND e.project_stage_id = t.current_stage_id))
               )
          ) q
    )
    SELECT pg_catalog.jsonb_build_object(
        'ticket_count', count(*),
        'unpriced_count', count(*) FILTER (WHERE COALESCE(n.price, 0) <= 0),
        'amount_cents', COALESCE(sum(n.price + n.bonus + n.client_fee) FILTER (WHERE COALESCE(n.price, 0) > 0), 0),
        'bonus_cents', COALESCE(sum(n.bonus) FILTER (WHERE COALESCE(n.price, 0) > 0), 0),
        'client_fee_cents', COALESCE(sum(n.client_fee) FILTER (WHERE COALESCE(n.price, 0) > 0), 0),
        'lowest_price_cents', min(n.price) FILTER (WHERE COALESCE(n.price, 0) > 0)
    )
      FROM need n;
$function$;

CREATE OR REPLACE FUNCTION projects.fn_ticket_exit_plan(p_ticket_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    tk record;
    v_held bigint;
    v_prepaid bigint;
    v_currency text;
    v_floor integer;
    v_basis text;
    v_quote jsonb;
    v_outcome text;
BEGIN
    SELECT t.id, t.status, t.current_stage_id INTO tk FROM projects.tickets t WHERE t.id = p_ticket_id;
    IF tk.id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(sum(e.amount_cents + e.client_fee_cents
                        + CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END), 0)::bigint,
           max(pg_catalog.upper(e.currency))
      INTO v_held, v_currency
      FROM finance.escrows e WHERE e.ticket_id = tk.id AND e.status = 'held';
    SELECT COALESCE(sum(e.hold_total_cents), 0)::bigint INTO v_prepaid
      FROM finance.escrows e WHERE e.ticket_id = tk.id AND e.status = 'reserved';

    IF finance.fn_ticket_has_live_dispute(tk.id) THEN
        v_outcome := 'dispute';
    ELSIF tk.status IN ('completed'::public.ticket_status, 'cancelled'::public.ticket_status) THEN
        v_outcome := 'settled';
    ELSIF projects.fn_ticket_has_live_fair_exit_window(tk.id) THEN
        v_outcome := 'window_open';
    ELSIF v_held = 0 THEN
        v_outcome := 'nothing_held';
    ELSIF tk.status IN ('backlog'::public.ticket_status, 'todo'::public.ticket_status, 'claimed'::public.ticket_status)
          OR tk.current_stage_id IS NULL THEN
        v_outcome := 'refund';
    ELSE
        v_outcome := 'fair_exit';
    END IF;

    IF v_outcome = 'fair_exit' THEN
        SELECT f.floor_tier, f.basis INTO v_floor, v_basis FROM projects.fn_fair_exit_floor(tk.id, tk.current_stage_id) f;
        v_quote := projects.fn_fair_exit_quote_for(tk.current_stage_id, tk.id, 0, false);
        RETURN pg_catalog.jsonb_build_object(
            'ticket_id', tk.id, 'outcome', v_outcome, 'status', tk.status, 'currency', v_currency,
            'floor_tier', v_floor, 'basis', v_basis, 'held_cents', v_held,
            'paid_cents', COALESCE((v_quote->>'freelancer_paid_cents')::bigint, 0),
            'refunded_cents', COALESCE((v_quote->>'client_refunded_cents')::bigint, 0),
            'prepaid_cents', 0,
            'contest_hours', projects.fn_fair_exit_contest_hours());
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'ticket_id', tk.id, 'outcome', v_outcome, 'status', tk.status, 'currency', v_currency,
        'floor_tier', NULL, 'basis', NULL, 'held_cents', v_held, 'paid_cents', 0,
        'refunded_cents', CASE WHEN v_outcome = 'refund' THEN v_held ELSE 0 END,
        'prepaid_cents', CASE WHEN v_outcome IN ('refund', 'nothing_held') THEN v_prepaid ELSE 0 END,
        'contest_hours', NULL);
END;
$function$;

CREATE OR REPLACE FUNCTION projects.force_complete_stage(p_ticket_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_project_id uuid;
    v_next uuid;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to complete a stage.' USING ERRCODE = '42501';
    END IF;

    SELECT t.project_id INTO v_project_id
      FROM projects.tickets t
     WHERE t.id = p_ticket_id
       FOR UPDATE;
    IF v_project_id IS NULL THEN
        RAISE EXCEPTION 'Ticket % not found.', p_ticket_id USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.can_review_project(v_project_id) THEN
        RAISE EXCEPTION 'Only the client/owner may complete this stage.' USING ERRCODE = '42501';
    END IF;
    PERFORM projects.fn_assert_business_actor(v_project_id, 'hire');

    -- The client's own confirmation, so what it releases clears in the payee's Standing days.
    PERFORM finance.fn_open_client_approval();
    v_next := projects.fn_complete_ticket_stage(p_ticket_id, auth.uid());
    PERFORM finance.fn_close_client_approval();
    RETURN v_next;
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fund_paid_revision(p_revision_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'org', 'auth'
AS $function$
DECLARE
    v record;
    v_escrow uuid;
    v_wallet uuid;
BEGIN
    PERFORM org.fn_assert_adult(auth.uid());
    SELECT rv.status, rv.reason, rv.requested_by, rv.submission_id, rv.ticket_id, rv.project_stage_id,
           rv.request_type, rv.price_cents, ps.extra_revision_price_cents AS stage_price,
           ps.project_id, p.client_business_id AS payer, COALESCE(p.client_user_id, p.owner_user_id) AS owner, ss.status AS submission_status,
           upper(COALESCE(p.currency, 'USD')) AS currency
      INTO v
      FROM projects.stage_revision_requests rv
      JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
      JOIN projects.projects p ON p.id = ps.project_id
      LEFT JOIN projects.stage_submissions ss ON ss.id = rv.submission_id
     WHERE rv.id = p_revision_id
       FOR UPDATE OF rv;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That revision no longer exists.' USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.fn_can_fund_project(v.project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can pay for this revision'
            USING ERRCODE = 'PK403';
    END IF;
    IF v.status <> 'awaiting_payment' THEN
        RAISE EXCEPTION 'This revision is already paid for or was withdrawn.' USING ERRCODE = 'PC409';
    END IF;
    IF v.submission_status IS DISTINCT FROM 'pending_review' THEN
        RAISE EXCEPTION 'The submission this revision was for has already been decided.' USING ERRCODE = 'PC409';
    END IF;
    -- The escrow holds the round's snapshot, so the snapshot must still be the stage's price: a round
    -- whose price no longer matches is raised again (request_paid_revision re-snapshots), never paid.
    IF v.request_type <> 'paid_revision' OR v.price_cents IS DISTINCT FROM v.stage_price THEN
        RAISE EXCEPTION 'This revision''s price no longer matches the stage''s terms — raise it again.'
            USING ERRCODE = 'PC409';
    END IF;

    -- The business spend gate, for the funder (BB3): KYB, their envelope, the threshold. The hold then
    -- finds this spend covered and does not count it again. Nothing for an individual's own wallet.
    IF v.payer IS NOT NULL THEN
        SELECT w.id INTO v_wallet FROM finance.wallets w
         WHERE w.owner_type = 'business' AND w.owner_id = v.payer AND w.currency = v.currency;
        PERFORM finance.fn_assert_business_spend(v_wallet, auth.uid(),
            v.price_cents + finance.fn_client_fee_minor(v.price_cents, v.currency), 'revisions', p_revision_id);
    END IF;

    v_escrow := finance.fn_hold_revision_escrow(p_revision_id);

    UPDATE projects.stage_revision_requests SET status = 'open' WHERE id = p_revision_id;
    UPDATE projects.stage_submissions
       SET status = 'revisions_requested',
           reviewed_by = v.requested_by,
           reviewed_at = now(),
           feedback = jsonb_build_object('global', v.reason),
           updated_at = now()
     WHERE id = v.submission_id;
    UPDATE projects.tickets
       SET status = 'in_progress'::ticket_status, updated_at = now()
     WHERE id = v.ticket_id AND status = 'in_review'::ticket_status;

    INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
    VALUES (
        v.project_id, auth.uid(), 'submission_reviewed',
        jsonb_build_object('submission_id', v.submission_id, 'decision', 'request_revision',
                           'status', 'revisions_requested', 'paid_revision_id', p_revision_id),
        'projects.stage_submissions', v.submission_id
    );

    PERFORM projects.fn_notify_revision(p_revision_id);

    RETURN jsonb_build_object('revision_id', p_revision_id, 'escrow_id', v_escrow, 'status', 'open');
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fund_stage(p_project_id uuid, p_stage_id uuid, p_expected_minor bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'comms', 'org', 'auth'
AS $function$
DECLARE
    v_status stage_status;
    v_currency text;
    v_stage_name text;
    v_tickets uuid[];
    v_ticket uuid;
    v_escrow uuid;
    v_funded int := 0;
    v_total bigint := 0;
    v_payer uuid;
    v_owner uuid;
    v_needed bigint;
    v_available bigint;
    v_need jsonb;
    v_unpriced int;
    v_wallet uuid;
BEGIN
    PERFORM org.fn_assert_adult(auth.uid());
    -- Funding moves the CLIENT's money into escrow, so project access is not the test — a freelancer on
    -- the project has access too, and a business member holding `spend` may have none (BF23). The
    -- funder predicate is: the owner of a personal project, or a holder of vault `spend` on the paying
    -- business's wallet — the same capability the business checkout asks for (BB2).
    IF NOT projects.fn_can_fund_project(p_project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this stage'
            USING ERRCODE = 'PK403';
    END IF;
    -- `v_owner` is the CLIENT PERSON: the owner, or a seller-owned service's buyer (Decision #427).
    SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id) INTO v_payer, v_owner
      FROM projects.projects p WHERE p.id = p_project_id;

    SELECT ps.status, ps.name, p.currency
    INTO v_status, v_stage_name, v_currency
    FROM projects.project_stages ps
    JOIN projects.projects p ON p.id = ps.project_id
    WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;

    -- AC1, widened by Decision #197: a stage is funded before anyone is hired (open), once hired
    -- (assigned), or while work runs (in_progress — for tickets added since). Nothing later.
    IF v_status NOT IN ('open'::stage_status, 'assigned'::stage_status, 'in_progress'::stage_status) THEN
        RAISE EXCEPTION 'Only an open, assigned or in-progress stage can be funded (this one is %).', v_status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    -- Lock the candidate tickets before any hold, in id order (Decision #189): a concurrent fund_stage or
    -- fund_ticket on the same ticket waits here, then re-reads it as funded and leaves it out. Every
    -- ticket lock is taken before a hold touches the payer's wallet row, so two doors never wait on
    -- each other.
    SELECT COALESCE(array_agg(c.id ORDER BY c.id), '{}') INTO v_tickets
      FROM (
        SELECT tk.id
          FROM projects.tickets tk
         WHERE tk.current_stage_id = p_stage_id
           AND projects.fn_payment_status_fundable(tk.payment_status)
           AND tk.archived_at IS NULL
           AND tk.status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status,
                                 'reported_hidden'::ticket_status)
           -- Holding nothing on it: a re-pooled ticket whose Fair Exit window still owns its old escrow
           -- is settled by that window first (Decision #594), never funded twice.
           AND NOT EXISTS (SELECT 1 FROM finance.escrows e
                            WHERE e.ticket_id = tk.id AND e.status = 'held' AND e.revision_id IS NULL)
         ORDER BY tk.id
           FOR UPDATE
      ) c;

    -- What the locked set needs, by the one definition the card intent charged by (Decision #197). A
    -- ticket with no price refuses the whole stage before anything moves, never funding part of it.
    v_need := projects.fn_stage_funding_need(p_stage_id);
    v_unpriced := (v_need ->> 'unpriced_count')::int;
    IF v_unpriced > 0 THEN
        RAISE EXCEPTION '% — price % before funding the stage.',
            CASE WHEN v_unpriced = 1 THEN 'A ticket in this stage has no price yet'
                 ELSE v_unpriced || ' tickets in this stage have no price yet' END,
            CASE WHEN v_unpriced = 1 THEN 'it' ELSE 'them' END
            USING ERRCODE = 'PC409';
    END IF;

    PERFORM finance.fn_assert_min_stage_price((v_need ->> 'lowest_price_cents')::bigint, COALESCE(v_currency, 'USD'));

    -- The figure the payer confirmed, against what the locked set needs (FCA N8). A stage with nothing
    -- left to fund falls through to the refusal below, which says so.
    IF p_expected_minor IS NULL THEN
        RAISE EXCEPTION 'expectedAmountMinor: say how much you confirmed for this stage' USING ERRCODE = '22023';
    END IF;
    v_needed := (v_need ->> 'amount_cents')::bigint;
    IF v_needed > 0 AND v_needed <> p_expected_minor THEN
        RAISE EXCEPTION USING
            ERRCODE = 'PC409',
            MESSAGE = format('price_changed: the amount to fund this stage changed — it is now %s minor units of %s',
                             v_needed, upper(COALESCE(v_currency, 'USD'))),
            DETAIL = jsonb_build_object('reason', 'price_changed', 'amount_minor', v_needed,
                                        'expected_minor', p_expected_minor,
                                        'currency', upper(COALESCE(v_currency, 'USD')))::text;
    END IF;

    -- A business stage passes the spend gate ONCE, for the whole stage and for the funder (BB3): KYB,
    -- the funder's envelope, the threshold against the stage's total. Its cover then lets each hold
    -- below through without counting again.
    IF v_payer IS NOT NULL THEN
        SELECT w.id INTO v_wallet FROM finance.wallets w
         WHERE w.owner_type = 'business' AND w.owner_id = v_payer AND w.currency = upper(COALESCE(v_currency, 'USD'));
        PERFORM finance.fn_assert_business_spend(v_wallet, auth.uid(), (v_need ->> 'amount_cents')::bigint,
            'project_stages', p_stage_id);
    END IF;

    -- Each hold refuses (PF402) on its own and the transaction makes the stage all or nothing; an
    -- individual's whole stage is checked first so the refusal names the stage, not one ticket.
    IF v_payer IS NULL THEN
        SELECT w.balance_cents INTO v_available
          FROM finance.wallets w
         WHERE w.owner_id = v_owner
           AND w.owner_type = finance.fn_person_wallet_type(v_owner)
           AND w.currency = upper(COALESCE(v_currency, 'USD'));
        IF COALESCE(v_available, 0) < v_needed THEN
            RAISE EXCEPTION 'Your wallet does not hold enough to fund this stage — pay by card instead.'
                USING ERRCODE = 'PF402';
        END IF;
    END IF;

    -- Hold escrow for each not-yet-funded ticket in the stage — prepaid (no payee) where nobody has
    -- claimed it yet, bound at the claim (Decision #197). fn_hold_ticket_escrow
    -- draws on the gate's cover above (AC2), isolates the escrow to project_stage_id (AC3) and
    -- writes the wallet-debit ledger entry (AC6). Each hold also tells its assignee they can start
    -- (AC5, `escrow.funded`).
    FOREACH v_ticket IN ARRAY v_tickets LOOP
        v_escrow := finance.fn_hold_ticket_escrow(v_ticket);
        IF v_escrow IS NOT NULL THEN
            v_funded := v_funded + 1;
        END IF;
    END LOOP;
    PERFORM finance.fn_close_spend_cover(v_wallet);

    IF v_funded = 0 THEN
        RAISE EXCEPTION 'Nothing in this stage is waiting for funding.' USING ERRCODE = 'PC409';
    END IF;

    -- A funded ticket still in New is Ready now, on the stage's freelancers' boards (Decision #428).
    WITH promoted AS (
        UPDATE projects.tickets tk
           SET status = 'todo'::ticket_status, updated_at = now()
         WHERE tk.id = ANY (v_tickets)
           AND tk.status = 'backlog'::ticket_status
           AND tk.payment_status = 'escrow_funded'::payment_status
        RETURNING tk.id
    )
    INSERT INTO projects.ticket_history (ticket_id, actor_id, action_type, previous_status, new_status, changes)
    SELECT pr.id, COALESCE(auth.uid(), v_owner), 'status_changed', 'backlog'::ticket_status, 'todo'::ticket_status,
           jsonb_build_object('from_status', 'backlog', 'to_status', 'todo', 'reason', 'funded')
      FROM promoted pr;

    SELECT COALESCE(SUM(hold_total_cents), 0) INTO v_total
    FROM finance.escrows
    WHERE project_stage_id = p_stage_id AND status = 'held';

    -- AC4: assigned -> active (in_progress). An open stage stays open until it is hired.
    UPDATE projects.project_stages
    SET status = 'in_progress'::stage_status
    WHERE id = p_stage_id AND status = 'assigned'::stage_status;

    RETURN jsonb_build_object(
        'funded_count', v_funded,
        'total_held_cents', v_total,
        'awaiting_claim_count', (SELECT count(*) FROM finance.escrows e
                                  WHERE e.project_stage_id = p_stage_id AND e.status = 'held' AND e.payee_id IS NULL),
        'currency', COALESCE(v_currency, 'USD'),
        'stage_status', CASE WHEN v_status = 'assigned'::stage_status THEN 'in_progress' ELSE v_status::text END
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.fund_ticket(p_project_id uuid, p_ticket_id uuid, p_stage_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'comms', 'org', 'auth'
AS $function$
DECLARE
    v_payer uuid;
    v_owner uuid;
    v_currency text;
    t record;
    v_balance bigint;
    v_escrow uuid;
    v_wallet uuid;
    v_new_status text;
    v_selection uuid[];
    v_stage uuid;
    v_refusal text;
    v_price bigint;
    v_total bigint := 0;
    v_hold boolean := false;
    v_reservation uuid;
    v_reserved uuid[] := '{}'::uuid[];
BEGIN
    PERFORM org.fn_assert_adult(auth.uid());
    IF NOT projects.fn_can_fund_project(p_project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this ticket'
            USING ERRCODE = 'PK403';
    END IF;
    -- `v_owner` is the CLIENT PERSON: the owner, or a seller-owned service's buyer (Decision #427).
    SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id), upper(COALESCE(p.currency, 'USD'))
      INTO v_payer, v_owner, v_currency
      FROM projects.projects p WHERE p.id = p_project_id;

    -- The stage it is funded in: where it sits, else the first stage a New ticket runs through (#428).
    SELECT tk.title, tk.text_description, tk.payment_status::text AS payment_status,
           projects.fn_ticket_funding_stage(tk.id) AS stage_id, tk.current_stage_id AS placed_stage_id,
           tk.status::text AS ticket_status, tk.required_stages, tk.unit_price_cents
      INTO t
      FROM projects.tickets tk
     WHERE tk.id = p_ticket_id AND tk.project_id = p_project_id
       FOR UPDATE OF tk;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ticket not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;
    IF btrim(t.text_description) = '' THEN
        RAISE EXCEPTION '"%" needs a description before it can be bought.', t.title USING ERRCODE = 'PU422';
    END IF;
    IF t.ticket_status IN ('completed', 'cancelled', 'reported_hidden') THEN
        RAISE EXCEPTION '"%" is finished, so there is nothing left to fund.', t.title USING ERRCODE = 'PC409';
    END IF;
    IF t.stage_id IS NULL THEN
        RAISE EXCEPTION 'Move "%" into a stage before buying it.', t.title USING ERRCODE = 'PC409';
    END IF;

    -- The selection, each stage once: the funding stage when none is named.
    v_selection := ARRAY(
        SELECT DISTINCT s FROM unnest(COALESCE(NULLIF(p_stage_ids, '{}'::uuid[]), ARRAY[t.stage_id])) s
    );
    FOREACH v_stage IN ARRAY v_selection LOOP
        v_refusal := projects.fn_ticket_stage_fundable(p_ticket_id, v_stage);
        IF v_refusal IS NOT NULL THEN
            RAISE EXCEPTION '%', CASE
                WHEN v_refusal = 'held' THEN format('"%s" is already paid for.', t.title)
                WHEN v_refusal = 'prepaid' THEN format('That stage of "%s" is already paid for.', t.title)
                WHEN v_refusal = 'passed' THEN format('"%s" has already moved past that stage.', t.title)
                WHEN v_refusal = 'stage_finished' AND v_stage = t.stage_id
                    THEN format('The stage "%s" sits in has finished.', t.title)
                WHEN v_refusal = 'stage_finished' THEN format('That stage of "%s" has finished.', t.title)
                WHEN v_refusal = 'unpriced' AND v_stage = t.stage_id THEN format('"%s" has no price yet.', t.title)
                WHEN v_refusal = 'unpriced' THEN format('"%s" has no price in that stage yet.', t.title)
                ELSE format('"%s" doesn''t run through that stage.', t.title)
            END USING ERRCODE = 'PC409';
        END IF;
        SELECT projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps) INTO v_price
          FROM projects.project_stages ps WHERE ps.id = v_stage;
        -- The whole hold: the price, the deadline bonus (FBP DB13) and the service fee.
        PERFORM finance.fn_assert_min_stage_price(v_price, v_currency);
        v_total := v_total + projects.fn_ticket_stage_hold(p_ticket_id, v_stage, v_price);
        v_hold := v_hold OR v_stage = t.stage_id;
    END LOOP;

    -- An individual is checked up front, as fund_stage does, so the refusal says what to do next.
    IF v_payer IS NULL THEN
        SELECT w.balance_cents INTO v_balance
          FROM finance.wallets w
         WHERE w.owner_id = v_owner
           AND w.owner_type = finance.fn_person_wallet_type(v_owner)
           AND w.currency = v_currency;
        IF COALESCE(v_balance, 0) < v_total THEN
            RAISE EXCEPTION 'Your wallet does not hold enough to fund "%" — pay by card instead.', t.title
                USING ERRCODE = 'PF402';
        END IF;
    ELSE
        -- The business spend gate, for the funder (BB3), counted once for the whole selection. Inside a
        -- basket the basket already counted this line and its cover passes it; on its own (a card lock)
        -- this is the earliest door. The hold below draws on this count; a reservation never re-asks.
        SELECT w.id INTO v_wallet FROM finance.wallets w
         WHERE w.owner_type = 'business' AND w.owner_id = v_payer AND w.currency = v_currency;
        PERFORM finance.fn_assert_business_spend(v_wallet, auth.uid(), v_total, 'tickets', p_ticket_id);
    END IF;

    -- Funded from New (Decision #428): placed in its funding stage and Ready there, so the hold below
    -- puts it on that stage's freelancers' boards. A refused hold rolls the placement back with it.
    IF v_hold AND (t.placed_stage_id IS NULL OR t.ticket_status = 'backlog') THEN
        UPDATE projects.tickets
           SET current_stage_id = t.stage_id,
               status = CASE WHEN status = 'backlog'::ticket_status THEN 'todo'::ticket_status ELSE status END,
               updated_at = now()
         WHERE id = p_ticket_id
        RETURNING status::text INTO v_new_status;
        INSERT INTO projects.ticket_history
            (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, previous_status, new_status, changes)
        VALUES
            (p_ticket_id, COALESCE(auth.uid(), v_owner),
             CASE WHEN t.placed_stage_id IS NULL THEN 'stage_moved' ELSE 'status_changed' END,
             t.placed_stage_id, t.stage_id, t.ticket_status::ticket_status, v_new_status::ticket_status,
             jsonb_build_object('from_status', t.ticket_status, 'to_status', v_new_status, 'reason', 'funded'));
    END IF;

    IF v_hold THEN
        v_escrow := finance.fn_hold_ticket_escrow(p_ticket_id);
        IF v_escrow IS NULL THEN
            RAISE EXCEPTION 'The escrow for "%" could not be held.', t.title USING ERRCODE = 'PF402';
        END IF;
    END IF;

    -- Each later stage chosen, prepaid now and held when the ticket gets there (Decision #430).
    FOREACH v_stage IN ARRAY v_selection LOOP
        CONTINUE WHEN v_stage = t.stage_id;
        v_reservation := finance.fn_reserve_ticket_stage_escrow(p_ticket_id, v_stage);
        IF v_reservation IS NULL THEN
            RAISE EXCEPTION 'That stage of "%" is already paid for.', t.title USING ERRCODE = 'PC409';
        END IF;
        v_reserved := v_reserved || v_stage;
        v_escrow := COALESCE(v_escrow, v_reservation);
    END LOOP;

    RETURN jsonb_build_object(
        'ticket_id', p_ticket_id,
        'escrow_id', v_escrow,
        'stage_id', t.stage_id,
        'amount_cents', v_total,
        'currency', v_currency,
        'held', v_hold,
        'reserved_stage_ids', to_jsonb(v_reserved),
        'prepaid', v_hold AND EXISTS (SELECT 1 FROM finance.escrows e WHERE e.id = v_escrow AND e.payee_id IS NULL),
        'placed', v_hold AND t.placed_stage_id IS NULL,
        'status', COALESCE(v_new_status, t.ticket_status)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.get_session_workspace(p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_project projects.projects;
    v_host boolean;
    v_role text;
    v_member record;
    v_scope uuid[];
    v_next uuid;
    v_price bigint;
    v_client_fee bigint;
    v_currency text;
BEGIN
    SELECT * INTO v_project FROM projects.projects WHERE id = p_project_id;
    IF NOT FOUND OR v_project.format <> 'session' OR v_uid IS NULL THEN
        RETURN NULL;
    END IF;
    v_host := projects.fn_is_session_host(v_project.id, v_uid);
    IF NOT v_host AND NOT projects.has_project_access(v_project.id) THEN
        RETURN NULL;
    END IF;

    SELECT cm.*, (SELECT pg_catalog.jsonb_build_object('status', e.status, 'amount_minor', e.amount_cents,
                         'client_fee_minor', e.client_fee_cents, 'currency', e.currency,
                         'claim_open', finance.fn_escrow_has_open_dispute(e.id))
                    FROM finance.escrows e WHERE e.cohort_membership_id = cm.id
                   ORDER BY e.created_at DESC LIMIT 1) AS escrow
      INTO v_member
      FROM projects.cohort_memberships cm
      JOIN projects.cohorts c ON c.id = cm.cohort_id
     WHERE c.project_id = v_project.id AND cm.user_id = v_uid
     -- Several bookings of one listing: the seat shown is the active one whose sitting comes next.
     ORDER BY (cm.status = 'active') DESC,
              (SELECT pg_catalog.min(se.start_time) FROM projects.session_events se
                WHERE se.cohort_id = cm.cohort_id AND se.status = 'scheduled'
                  AND se.end_time > pg_catalog.now()) ASC NULLS LAST,
              cm.joined_at DESC
     LIMIT 1;

    v_role := CASE WHEN v_host THEN 'host' WHEN v_member.id IS NOT NULL THEN 'attendee' ELSE 'prospect' END;
    v_scope := CASE
        WHEN v_role = 'attendee' THEN ARRAY[v_member.cohort_id]
        ELSE ARRAY(SELECT c.id FROM projects.cohorts c WHERE c.project_id = v_project.id)
    END;

    SELECT se.id INTO v_next
      FROM projects.session_events se
     WHERE se.cohort_id = ANY (v_scope)
       AND se.status = 'scheduled'
       AND se.end_time > pg_catalog.now()
     ORDER BY se.start_time
     LIMIT 1;

    -- One seat's price, as finance.place_wallet_order charges it: per hour (SC10, #642), every
    -- sitting of the listing at its own length, each floored, summed; none while it states no length.
    SELECT CASE WHEN sb.pricing_unit = 'per_hour' AND sb.session_minutes IS NULL THEN NULL
                WHEN sb.pricing_unit = 'per_hour'
                THEN projects.fn_sittings_price(COALESCE(sb.session_price_cents, sb.price_cents), 'per_hour',
                         sb.session_minutes, sb.session_plan, GREATEST(COALESCE(sb.session_count, 1), 1))
                ELSE COALESCE(sb.session_price_cents, sb.price_cents) END,
           sb.currency INTO v_price, v_currency
      FROM marketplace.service_blueprints sb WHERE sb.id = v_project.source_blueprint_id;
    -- The service fee a buyer pays on one seat (a seat is one escrow), so the price shown to them is the
    -- whole of what they pay (Decision #764).
    v_client_fee := finance.fn_client_fee_minor(v_price, COALESCE(v_currency, v_project.currency));

    RETURN pg_catalog.jsonb_build_object(
        'project_id', v_project.id,
        'slug', v_project.slug,
        'session_kind', v_project.session_kind,
        'role', v_role,
        'seat_price_minor', v_price,
        'seat_client_fee_minor', CASE WHEN v_price IS NOT NULL THEN v_client_fee END,
        'currency', COALESCE(v_currency, v_project.currency),
        'terms', pg_catalog.jsonb_build_object(
            'seat_hold_minutes', projects.fn_session_param('seat_hold_minutes', 15),
            'join_lead_minutes', projects.fn_session_param('session_join_lead_minutes', 10),
            'presence_minutes', projects.fn_session_param('session_presence_minutes', 15),
            'cancel_notice_hours', projects.fn_session_param('session_cancel_notice_hours', 24),
            'late_booking_grace_minutes', projects.fn_session_param('session_late_booking_grace_minutes', 60),
            'pending_release_days', projects.fn_session_param('pending_release_days', 7),
            'payout_hours', projects.fn_session_param('session_payout_hours', 24)
        ),
        'cohorts', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'id', c.id, 'name', c.name, 'status', c.status, 'max_seats', c.max_seats,
                'taken', LEAST(projects.fn_cohort_seats_taken(c.id), c.max_seats),
                'joined', EXISTS (SELECT 1 FROM projects.cohort_memberships cm
                                   WHERE cm.cohort_id = c.id AND cm.user_id = v_uid AND cm.status <> 'cancelled'),
                'next_start', (SELECT min(se.start_time) FROM projects.session_events se
                                WHERE se.cohort_id = c.id AND se.status = 'scheduled' AND se.end_time > pg_catalog.now()),
                'next_end', (SELECT se.end_time FROM projects.session_events se
                              WHERE se.cohort_id = c.id AND se.status = 'scheduled' AND se.end_time > pg_catalog.now()
                              ORDER BY se.start_time LIMIT 1)
            ) ORDER BY c.created_at)
              FROM projects.cohorts c WHERE c.project_id = v_project.id
        ), '[]'::jsonb),
        'sittings', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'id', se.id, 'cohort_id', se.cohort_id, 'title', se.title,
                'starts_at', se.start_time, 'ends_at', se.end_time, 'status', se.status
            ) ORDER BY se.start_time)
              FROM projects.session_events se WHERE se.cohort_id = ANY (v_scope)
        ), '[]'::jsonb),
        'membership', CASE WHEN v_member.id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
            'id', v_member.id, 'cohort_id', v_member.cohort_id, 'status', v_member.status,
            'seats', v_member.seats, 'escrow', v_member.escrow,
            'first_start', (SELECT min(se.start_time) FROM projects.session_events se
                             WHERE se.cohort_id = v_member.cohort_id AND se.status IN ('scheduled', 'completed')),
            -- What cancelling the seat now would do, by the rule the cancel door applies (fn_cancel_terms).
            'cancel', projects.fn_cancel_preview(v_member.id, v_host)
        ) END,
        -- The no-show claims the caller is party to (Decision #212): an attendee's own, every claim on the
        -- engagement for the host. The status panel reads the case itself through finance.get_dispute.
        'disputes', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'id', d.id, 'status', d.status, 'session_event_id', d.session_event_id,
                'respond_by', d.respond_by, 'opened_at', d.created_at, 'resolved_at', d.resolved_at,
                'mine', d.opened_by_profile = v_uid
            ) ORDER BY d.created_at DESC)
              FROM finance.disputes d
              JOIN finance.escrows e ON e.id = d.escrow_id
              JOIN projects.cohort_memberships cm ON cm.id = e.cohort_membership_id
              JOIN projects.cohorts c ON c.id = cm.cohort_id
             WHERE c.project_id = v_project.id AND (v_host OR d.opened_by_profile = v_uid)
        ), '[]'::jsonb),
        -- The sitting an attendee may report a no-show on right now: the latest one that has started,
        -- whose own escrow (or the seat's whole-cohort escrow) is still held and carries no claim on it
        -- — exactly what claim_session_no_show would accept. NULL for a host or anyone else.
        'claimable_sitting_id', CASE WHEN v_role = 'attendee' THEN (
            SELECT se.id
              FROM projects.session_events se
              JOIN projects.cohorts c ON c.id = se.cohort_id
              JOIN projects.cohort_memberships cm ON cm.cohort_id = se.cohort_id
               AND cm.user_id = v_uid
              JOIN finance.escrows e ON e.cohort_membership_id = cm.id AND e.status = 'held'
               AND (e.session_event_id = se.id OR (e.session_event_id IS NULL AND cm.status = 'active'))
             WHERE c.project_id = v_project.id
               AND se.status IN ('scheduled', 'completed') AND se.start_time <= pg_catalog.now()
               AND NOT finance.fn_escrow_has_open_dispute(e.id)
               AND NOT EXISTS (SELECT 1 FROM finance.disputes d
                                WHERE d.escrow_id = e.id AND d.session_event_id = se.id)
             ORDER BY se.start_time DESC
             LIMIT 1
        ) END,
        -- The sitting with no evidence this attendee has been asked about (Decision #383, ruling R6):
        -- what answer_session_review would accept. NULL for a host or anyone else.
        'reviewable_sitting_id', CASE WHEN v_role = 'attendee' THEN (
            SELECT se.id
              FROM projects.session_events se
              JOIN projects.cohorts c ON c.id = se.cohort_id
              JOIN projects.cohort_memberships cm ON cm.cohort_id = se.cohort_id AND cm.user_id = v_uid
              JOIN finance.escrows e ON e.cohort_membership_id = cm.id AND e.status = 'held'
               AND (e.session_event_id = se.id OR (e.session_event_id IS NULL AND cm.status = 'active'))
             WHERE c.project_id = v_project.id
               AND se.status = 'completed' AND se.review_asked_at IS NOT NULL
               AND NOT finance.fn_escrow_has_open_dispute(e.id)
               AND (projects.fn_session_presence(se.id) ->> 'outcome') = 'untracked'
             ORDER BY se.start_time
             LIMIT 1
        ) END,
        'hold', (
            SELECT pg_catalog.jsonb_build_object('id', h.id, 'seats', h.seats, 'expires_at', h.expires_at)
              FROM projects.cohort_seat_holds h
              JOIN projects.cohorts c ON c.id = h.cohort_id
             WHERE c.project_id = v_project.id AND h.user_id = v_uid AND h.status = 'held'
               AND h.expires_at > pg_catalog.now()
             LIMIT 1
        ),
        'host_escrows', CASE WHEN v_host THEN (
            SELECT pg_catalog.jsonb_build_object(
                'held_minor', COALESCE(sum(e.amount_cents) FILTER (WHERE e.status = 'held'), 0),
                'held_count', count(*) FILTER (WHERE e.status = 'held'),
                'released_minor', COALESCE(sum(COALESCE(e.released_cents, e.amount_cents) - e.platform_fee_cents + e.commission_returned_cents) FILTER (WHERE e.status = 'released'), 0),
                'currency', min(e.currency)
            )
              FROM finance.escrows e
              JOIN projects.cohort_memberships cm ON cm.id = e.cohort_membership_id
              JOIN projects.cohorts c ON c.id = cm.cohort_id
             WHERE c.project_id = v_project.id
        ) END,
        'curriculum', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'id', m.id, 'title', m.title, 'summary', m.summary, 'starts_at', se.start_time,
                'lessons', COALESCE((
                    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                        'id', l.id, 'title', l.title, 'duration_minutes', l.duration_minutes,
                        'done', CASE WHEN v_role = 'attendee' THEN EXISTS (
                            SELECT 1 FROM projects.lesson_progress lp
                            WHERE lp.lesson_id = l.id AND lp.user_id = v_uid AND lp.completed_at IS NOT NULL
                        ) END
                    ) ORDER BY l.position, l.created_at)
                      FROM projects.curriculum_lessons l WHERE l.module_id = m.id
                ), '[]'::jsonb)
            ) ORDER BY (m.cohort_id IS NOT NULL), se.start_time NULLS LAST, m.position, m.created_at)
              FROM projects.curriculum_modules m
              LEFT JOIN projects.session_events se ON se.id = m.session_event_id
             WHERE m.cohort_id = ANY (v_scope)
                OR m.project_stage_id IN (SELECT c.project_stage_id FROM projects.cohorts c WHERE c.id = ANY (v_scope))
        ), '[]'::jsonb),
        -- The room's address, never the provider's link: joining goes through /meet, which records it.
        'join', CASE WHEN v_next IS NOT NULL AND v_role <> 'prospect' THEN projects.session_join_link(v_next) - 'url' END,
        -- The next sitting with no room on the way, which only a host can do something about.
        'room_wanted_sitting_id', CASE WHEN v_role = 'host' AND v_next IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM scheduling.rooms r
             WHERE r.session_event_id = v_next AND r.status IN ('pending', 'minting', 'ready')
        ) THEN v_next END,
        'reschedule', (
            SELECT pg_catalog.jsonb_build_object(
                'sitting_title', se.title, 'mode', r.mode, 'status', r.status,
                'opened_by_host', projects.fn_is_session_host(v_project.id, r.opened_by_user_id),
                'votes', (SELECT count(*) FROM scheduling.proposal_votes pv WHERE pv.reschedule_id = r.id),
                -- Who holds a vote, by the rule settlement runs (`eligibleVoterCount`): every seat with an
                -- account except the host's, optional seats included (Decision #343, ruling C6 D5).
                'voters', (SELECT count(*) FROM scheduling.event_attendees ea
                            WHERE ea.event_id = ev.id AND ea.archived_at IS NULL
                              AND ea.user_id IS NOT NULL AND ea.role <> 'host'::scheduling.attendee_role)
            )
              FROM scheduling.events ev
              JOIN projects.session_events se ON se.id = ev.source_session_event_id
              JOIN scheduling.event_reschedules r ON r.event_id = ev.id
             WHERE se.id = v_next AND r.status IN ('collecting', 'awaiting_counterparty', 'voting')
             ORDER BY r.round DESC
             LIMIT 1
        )
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.get_stage_finance(p_project_id uuid, p_stage_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'org'
AS $function$
DECLARE
    v_status stage_status;
    v_currency text;
    v_assignment jsonb;
    v_escrowed bigint;
    v_released bigint;
    v_fee bigint;
    v_tickets jsonb;
    v_splits jsonb;
    v_fundable_tickets int;
BEGIN
    IF NOT projects.has_project_access(p_project_id) THEN
        RAISE EXCEPTION 'Not authorized for this project.' USING ERRCODE = '42501';
    END IF;

    SELECT ps.status, p.currency INTO v_status, v_currency
    FROM projects.project_stages ps
    JOIN projects.projects p ON p.id = ps.project_id
    WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;

    SELECT jsonb_build_object(
        'type', sa.assignee_type,
        'name', COALESCE(tm.name, NULLIF(TRIM(COALESCE(up.first_name, '') || ' ' || COALESCE(up.last_name, '')), ''))
    )
    INTO v_assignment
    FROM projects.stage_assignments sa
    LEFT JOIN org.teams tm ON tm.id = sa.team_id
    LEFT JOIN org.users_public up ON up.user_id = sa.freelancer_profile_id
    WHERE sa.project_stage_id = p_stage_id AND sa.status = 'accepted'
    ORDER BY sa.created_at DESC
    LIMIT 1;

    SELECT
        -- A bonus counts while it is held with its escrow, and as paid only when a release found the
        -- deadline met (`deadline_bonus_outcome`, FBP DB13). The client's service fee is not the work's
        -- money, so it is in neither figure; a stage a Fair Exit split, or a ruling cut back, paid its
        -- released share less the commission kept on it.
        COALESCE(SUM(amount_cents + CASE WHEN deadline_bonus_outcome IS NULL THEN deadline_bonus_cents ELSE 0 END)
                     FILTER (WHERE status = 'held'), 0),
        COALESCE(SUM(COALESCE(released_cents, amount_cents)
                     + CASE WHEN deadline_bonus_outcome = 'paid' THEN deadline_bonus_cents ELSE 0 END
                     - platform_fee_cents + commission_returned_cents) FILTER (WHERE status = 'released'), 0),
        COALESCE(SUM(platform_fee_cents - commission_returned_cents) FILTER (WHERE status = 'released'), 0)
    INTO v_escrowed, v_released, v_fee
    FROM finance.escrows
    WHERE project_stage_id = p_stage_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'ticket_id', tk.id,
        'title', tk.title,
        'amount_cents', projects.fn_ticket_stage_price(tk.required_stages, tk.unit_price_cents, ps2),
        'payment_status', tk.payment_status,
        'assignee_id', tk.current_assignee_id
    ) ORDER BY tk.sort_order NULLS LAST, tk.created_at), '[]'::jsonb)
    INTO v_tickets
    FROM projects.tickets tk
    LEFT JOIN projects.project_stages ps2 ON ps2.id = tk.current_stage_id
    WHERE tk.current_stage_id = p_stage_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'member_user_id', psp.member_user_id,
        'amount_cents', psp.amount_cents,
        'name', NULLIF(TRIM(COALESCE(up.first_name, '') || ' ' || COALESCE(up.last_name, '')), '')
    )), '[]'::jsonb)
    INTO v_splits
    FROM finance.payout_splits psp
    JOIN finance.escrows e ON e.id = psp.escrow_id
    LEFT JOIN org.users_public up ON up.user_id = psp.member_user_id
    WHERE e.project_stage_id = p_stage_id;

    SELECT count(*) INTO v_fundable_tickets
    FROM projects.tickets
    WHERE current_stage_id = p_stage_id
      AND current_assignee_id IS NOT NULL
      AND archived_at IS NULL
      AND projects.fn_payment_status_fundable(payment_status)
      AND NOT EXISTS (SELECT 1 FROM finance.escrows e
                       WHERE e.ticket_id = tickets.id AND e.status = 'held' AND e.revision_id IS NULL);

    RETURN jsonb_build_object(
        'stage_id', p_stage_id,
        'stage_status', v_status,
        'currency', COALESCE(v_currency, 'USD'),
        'assignment', v_assignment,
        'total_escrowed_cents', v_escrowed,
        'total_released_cents', v_released,
        'platform_fee_cents', v_fee,
        'tickets', v_tickets,
        'splits', v_splits,
        'fundable', (v_status = 'assigned'::stage_status AND v_fundable_tickets > 0)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.get_stage_funding_quote(p_project_id uuid, p_stage_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'org', 'auth'
AS $function$
DECLARE
    v_payer uuid;
    v_owner uuid;
    v_currency text;
    v_status stage_status;
    v_name text;
    v_wallet_type text;
    v_balance bigint;
BEGIN
    -- The quote is the funder's read, so it asks the funder predicate fund_stage asks (BB2).
    IF NOT projects.fn_can_fund_project(p_project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this stage'
            USING ERRCODE = 'PK403';
    END IF;
    -- `v_owner` is the CLIENT PERSON: the owner, or a seller-owned service's buyer (Decision #427).
    SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id), upper(COALESCE(p.currency, 'USD'))
      INTO v_payer, v_owner, v_currency
      FROM projects.projects p WHERE p.id = p_project_id;

    SELECT ps.status, ps.name INTO v_status, v_name
      FROM projects.project_stages ps
     WHERE ps.id = p_stage_id AND ps.project_id = p_project_id;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Stage not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;

    v_wallet_type := finance.fn_escrow_payer_wallet_type(v_payer, CASE WHEN v_payer IS NULL THEN v_owner END);
    SELECT w.balance_cents INTO v_balance
      FROM finance.wallets w
     WHERE w.owner_type = v_wallet_type AND w.owner_id = COALESCE(v_payer, v_owner) AND w.currency = v_currency;

    RETURN projects.fn_stage_funding_need(p_stage_id) || jsonb_build_object(
        'stage_id', p_stage_id,
        'stage_name', v_name,
        'stage_status', v_status::text,
        'fundable', v_status IN ('open'::stage_status, 'assigned'::stage_status, 'in_progress'::stage_status),
        'currency', v_currency,
        'min_stage_price_cents', finance.fn_min_stage_price_minor(v_currency),
        'min_card_payment_cents', finance.fn_min_card_payment_minor(v_currency),
        'payer_scope', CASE WHEN v_payer IS NOT NULL THEN 'business' ELSE 'personal' END,
        'payer_id', COALESCE(v_payer, v_owner),
        'wallet_balance_cents', COALESCE(v_balance, 0)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.get_ticket_funding_quote(p_project_id uuid, p_ticket_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'org', 'auth'
AS $function$
DECLARE
    v_payer uuid;
    v_owner uuid;
    v_currency text;
    v_blueprint uuid;
    v_wallet_type text;
    v_balance bigint;
    t record;
    v_held boolean;
    v_amount bigint;
    v_stage_name text;
    v_stage_status text;
    v_stages jsonb;
    v_blocked text;
    v_ticket_block text;
    v_any_fundable boolean;
    v_any_unpriced boolean;
BEGIN
    IF NOT projects.fn_can_fund_project(p_project_id) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can fund this ticket'
            USING ERRCODE = 'PK403';
    END IF;
    SELECT p.client_business_id, COALESCE(p.client_user_id, p.owner_user_id), upper(COALESCE(p.currency, 'USD')),
           p.source_blueprint_id
      INTO v_payer, v_owner, v_currency, v_blueprint
      FROM projects.projects p WHERE p.id = p_project_id;

    SELECT tk.id, tk.title, tk.slug, tk.text_description, tk.payment_status::text AS payment_status,
           tk.status::text AS ticket_status, tk.required_stages, tk.unit_price_cents,
           tk.current_assignee_id AS assignee,
           projects.fn_ticket_funding_stage(tk.id) AS funding_stage_id
      INTO t
      FROM projects.tickets tk
     WHERE tk.id = p_ticket_id AND tk.project_id = p_project_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Ticket not found for this project.' USING ERRCODE = 'no_data_found';
    END IF;

    v_held := EXISTS (SELECT 1 FROM finance.escrows e
                       WHERE e.ticket_id = p_ticket_id AND e.status = 'held' AND e.revision_id IS NULL);

    SELECT projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps), ps.name, ps.status::text
      INTO v_amount, v_stage_name, v_stage_status
      FROM projects.project_stages ps WHERE ps.id = t.funding_stage_id;

    -- The gates on the whole ticket, in fund_ticket's order; each stage's own is fn_ticket_stage_fundable.
    v_ticket_block := CASE
        WHEN btrim(t.text_description) = '' THEN 'description'
        WHEN t.ticket_status IN ('completed', 'cancelled', 'reported_hidden') THEN 'finished'
        WHEN t.funding_stage_id IS NULL THEN 'no_stage'
    END;

    WITH listed AS (
        SELECT ps.id, ps.slug, ps.name, ps.status::text AS stage_status, x.i,
               COALESCE((x.e->>'order')::int, 0) AS ord,
               projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps) AS amount,
               projects.fn_ticket_stage_fundable(p_ticket_id, ps.id) AS refusal
          FROM jsonb_array_elements(
                   CASE WHEN jsonb_typeof(t.required_stages) = 'array' THEN t.required_stages
                        ELSE '[]'::jsonb END) WITH ORDINALITY AS x(e, i)
          JOIN projects.project_stages ps ON ps.id::text = x.e->>'stage_id' AND ps.project_id = p_project_id
        UNION ALL
        -- A ticket sitting in a stage it does not list (one listing none, #421) is funded there too.
        SELECT ps.id, ps.slug, ps.name, ps.status::text, 0::bigint, -2147483648,
               projects.fn_ticket_stage_price(t.required_stages, t.unit_price_cents, ps),
               projects.fn_ticket_stage_fundable(p_ticket_id, ps.id)
          FROM projects.project_stages ps
         WHERE ps.id = t.funding_stage_id
           AND NOT EXISTS (
               SELECT 1 FROM jsonb_array_elements(
                        CASE WHEN jsonb_typeof(t.required_stages) = 'array' THEN t.required_stages
                             ELSE '[]'::jsonb END) x
                WHERE x->>'stage_id' = ps.id::text)
    ), ranked AS (
        SELECT l.*, row_number() OVER (ORDER BY l.ord, l.i) AS pos FROM listed l
    ), here AS (
        SELECT r.pos FROM ranked r WHERE r.id = t.funding_stage_id
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'stage_id', r.id,
               'slug', r.slug,
               'name', r.name,
               'order', r.pos - 1,
               'stage_status', r.stage_status,
               -- The whole hold there: the price, the deadline bonus (FBP DB13) and the service fee.
               'amount_cents', projects.fn_ticket_stage_hold(p_ticket_id, r.id, r.amount),
               'price_cents', r.amount,
               'client_fee_cents', projects.fn_ticket_stage_client_fee(p_ticket_id, r.amount),
               'bonus_cents', projects.fn_ticket_stage_bonus(p_ticket_id, r.id, r.amount),
               'bonus_cutoff_at', CASE WHEN projects.fn_ticket_stage_bonus(p_ticket_id, r.id, r.amount) > 0
                                       THEN projects.fn_ticket_stage_bonus_cutoff(p_ticket_id, r.id) END,
               'phase', CASE
                   WHEN r.id = t.funding_stage_id THEN CASE
                       WHEN v_held OR r.refusal = 'held' THEN 'funded'
                       WHEN r.refusal = 'prepaid' THEN 'prepaid'
                       ELSE 'now' END
                   WHEN r.pos < (SELECT h.pos FROM here h) THEN 'done'
                   WHEN r.refusal = 'prepaid' THEN 'prepaid'
                   ELSE 'later' END,
               'fundable', v_ticket_block IS NULL AND r.refusal IS NULL
           ) ORDER BY r.pos), '[]'::jsonb),
           COALESCE(bool_or(r.refusal IS NULL), false),
           COALESCE(bool_or(r.refusal = 'unpriced'), false)
      INTO v_stages, v_any_fundable, v_any_unpriced
      FROM ranked r;

    v_blocked := CASE
        WHEN v_ticket_block IS NOT NULL THEN v_ticket_block
        WHEN v_any_fundable THEN NULL
        WHEN v_stage_status IN ('approved', 'paid', 'cancelled') THEN 'stage_finished'
        WHEN v_any_unpriced THEN 'unpriced'
        ELSE 'paid'
    END;

    v_wallet_type := finance.fn_escrow_payer_wallet_type(v_payer, CASE WHEN v_payer IS NULL THEN v_owner END);
    SELECT w.balance_cents INTO v_balance
      FROM finance.wallets w
     WHERE w.owner_type = v_wallet_type AND w.owner_id = COALESCE(v_payer, v_owner) AND w.currency = v_currency;

    RETURN jsonb_build_object(
        'project_id', p_project_id,
        'ticket_id', t.id,
        'ticket_slug', t.slug,
        'ticket_title', t.title,
        'funding_stage_id', t.funding_stage_id,
        'funding_stage_name', v_stage_name,
        'amount_cents', GREATEST(COALESCE(projects.fn_ticket_stage_hold(p_ticket_id, t.funding_stage_id, v_amount), 0), 0),
        'client_fee_cents', projects.fn_ticket_stage_client_fee(p_ticket_id, v_amount),
        'bonus_cents', projects.fn_ticket_stage_bonus(p_ticket_id, t.funding_stage_id, v_amount),
        'currency', v_currency,
        'blocked', v_blocked,
        'stages', v_stages,
        'engagement', CASE WHEN v_blueprint IS NOT NULL THEN 'service' ELSE 'project' END,
        'ttl_hours', finance.fn_prepaid_escrow_ttl_hours(p_project_id),
        -- Held with no payee (the refund clock runs) when nobody would be paid at the hold.
        'prepaid', (SELECT tp.payee_id IS NULL FROM finance.fn_ticket_payee(t.funding_stage_id, t.assignee) tp),
        'min_stage_price_cents', finance.fn_min_stage_price_minor(v_currency),
        'min_card_payment_cents', finance.fn_min_card_payment_minor(v_currency),
        'payer_scope', CASE WHEN v_payer IS NOT NULL THEN 'business' ELSE 'personal' END,
        'payer_id', COALESCE(v_payer, v_owner),
        'wallet_balance_cents', COALESCE(v_balance, 0)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.preview_project_cancel(p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'finance', 'auth'
AS $function$
DECLARE
    v_status project_status;
    v_client uuid;
    v_currency text;
    v_blocked text;
    v_returned bigint;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to cancel a project.' USING ERRCODE = '42501';
    END IF;
    SELECT p.status, p.client_user_id, upper(COALESCE(p.currency, 'USD'))
      INTO v_status, v_client, v_currency
      FROM projects.projects p
     WHERE p.id = p_project_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Project % not found.', p_project_id USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.can_review_project(p_project_id) THEN
        RAISE EXCEPTION 'Only the client may cancel this project.' USING ERRCODE = '42501';
    END IF;

    v_currency := COALESCE(
        (SELECT upper(e.currency) FROM finance.escrows e
           JOIN projects.project_stages ps ON ps.id = e.project_stage_id
          WHERE ps.project_id = p_project_id AND e.status IN ('held', 'reserved')
          ORDER BY e.id LIMIT 1),
        v_currency
    );
    v_blocked := projects.fn_project_cancel_blocked(p_project_id);

    v_returned := COALESCE((
        SELECT SUM(h.held_cents)::bigint FROM projects.fn_project_held_tickets(p_project_id) h WHERE NOT h.claimed
    ), 0) + COALESCE((
        SELECT SUM(e.hold_total_cents)::bigint
          FROM finance.escrows e
          JOIN projects.project_stages ps ON ps.id = e.project_stage_id
         WHERE ps.project_id = p_project_id AND e.status = 'reserved' AND e.ticket_id IS NOT NULL
    ), 0);

    RETURN jsonb_build_object(
        'project_id', p_project_id,
        'kind', CASE WHEN v_client IS NOT NULL THEN 'service' ELSE 'project' END,
        'status', v_status,
        'currency', v_currency,
        'cancellable', v_blocked IS NULL,
        'blocked', v_blocked,
        'returned_cents', v_returned,
        'tickets_to_cancel', (SELECT count(*) FROM projects.tickets tk
                               WHERE tk.project_id = p_project_id
                                 AND tk.status NOT IN ('completed'::ticket_status, 'cancelled'::ticket_status)),
        'contest_hours', projects.fn_fair_exit_contest_hours(),
        'stages', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'stage_id', s.stage_id,
                       'stage_name', s.stage_name,
                       'floors', s.floors,
                       'lowest_floor', projects.fn_fair_exit_lowest_floor(s.floors),
                       'tiers', (SELECT jsonb_agg(projects.fn_fair_exit_quote_scoped(s.stage_id, t.tier, true) ORDER BY t.tier)
                                   FROM unnest(ARRAY[0, 25, 50, 75, 100]) AS t(tier))
                   ) ORDER BY s.sort_order)
              FROM (SELECT d.stage_id, d.stage_name, d.sort_order,
                           projects.fn_fair_exit_floors(d.stage_id, NULL, true) AS floors
                      FROM (SELECT DISTINCT h.stage_id, h.stage_name, h.sort_order
                              FROM projects.fn_project_held_tickets(p_project_id) h
                             WHERE h.claimed) d) s
        ), '[]'::jsonb)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION projects.refund_ticket_stage_reservation(p_ticket_id uuid, p_stage_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_project uuid;
    v_amount bigint;
    v_currency text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to refund a prepaid stage.' USING ERRCODE = '42501';
    END IF;
    SELECT t.project_id INTO v_project FROM projects.tickets t WHERE t.id = p_ticket_id FOR UPDATE;
    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Ticket not found.' USING ERRCODE = 'no_data_found';
    END IF;
    IF NOT projects.fn_can_fund_project(v_project) THEN
        RAISE EXCEPTION 'not_funder: only a member who can spend from the client''s wallet can refund a prepaid stage'
            USING ERRCODE = 'PK403';
    END IF;
    SELECT e.hold_total_cents, e.currency INTO v_amount, v_currency
      FROM finance.escrows e
     WHERE e.ticket_id = p_ticket_id AND e.project_stage_id = p_stage_id AND e.status = 'reserved';
    IF v_amount IS NULL
        OR finance.fn_refund_ticket_reservations(p_ticket_id, p_stage_id, 'refunded_by_payer') = 0 THEN
        RAISE EXCEPTION 'This stage isn''t prepaid: the ticket has reached it, or its prepayment already came back.'
            USING ERRCODE = 'PF409';
    END IF;
    RETURN jsonb_build_object('ticket_id', p_ticket_id, 'stage_id', p_stage_id,
                              'amount_cents', v_amount, 'currency', v_currency);
END;
$function$;

CREATE OR REPLACE FUNCTION projects.review_submission(p_submission_id uuid, p_decision text, p_feedback jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'projects', 'org', 'auth'
AS $function$
DECLARE
    v_actor      uuid := auth.uid();
    v_project    uuid;
    v_stage      uuid;
    v_ticket     uuid;
    v_new_status text;
    v_sub_status text;
    v_submitter  uuid;
    v_sub_title  text;
    v_stage_status stage_status;
    v_paid       uuid[];
    v_allowed    integer;
    v_used       integer;
    v_price      bigint;
    v_currency   text;
    v_revision   uuid;
    v_started_at timestamptz := clock_timestamp();
BEGIN
    RAISE LOG '[SUBMISSION_MUTATION] review_submission begin ts=% actor=% submission=% decision=%',
        v_started_at, v_actor, p_submission_id, p_decision;

    -- Locked so two concurrent reviews of one submission cannot both land.
    SELECT ps.project_id, ss.project_stage_id, ss.ticket_id, ss.status, ss.submitted_by, ss.title
        INTO v_project, v_stage, v_ticket, v_sub_status, v_submitter, v_sub_title
    FROM projects.stage_submissions ss
    JOIN projects.project_stages ps ON ps.id = ss.project_stage_id
    WHERE ss.id = p_submission_id
    FOR UPDATE OF ss;

    IF v_project IS NULL THEN
        RAISE EXCEPTION 'Submission % not found.', p_submission_id USING ERRCODE = 'no_data_found';
    END IF;

    -- RBAC: only the owner / paying client business may approve or reject a deliverable.
    IF NOT projects.can_review_project(v_project) THEN
        RAISE WARNING '[SUBMISSION_MUTATION] denied actor=% cannot review project=%', v_actor, v_project;
        RAISE EXCEPTION 'You are not authorized to review deliverables on this project.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- Only a submission awaiting review is adjudicated: a reviewer can read an unsent `draft` under RLS,
    -- and re-reviewing an `accepted` / `revisions_requested` one would rewrite a decision already made.
    -- Checked after the RBAC guard so a non-reviewer learns nothing about the submission's state.
    IF v_sub_status IS DISTINCT FROM 'pending_review' THEN
        RAISE EXCEPTION 'Only a submission awaiting review can be reviewed.'
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    IF p_decision NOT IN ('accept', 'request_revision') THEN
        RAISE EXCEPTION 'Unsupported review decision %. Use accept | request_revision.', p_decision
            USING ERRCODE = 'check_violation';
    END IF;
    -- Accepting settles the ticket's escrow, so on a business project it is a `hire` decision; asking
    -- for a revision moves no money and stays review authority.
    IF p_decision = 'accept' THEN
        PERFORM projects.fn_assert_business_actor(v_project, 'hire');
    END IF;

    v_new_status := CASE p_decision WHEN 'accept' THEN 'accepted' ELSE 'revisions_requested' END;

    -- The stage row is locked for either verdict and a settled stage refused, so an acceptance racing
    -- approve_stage or cancel_stage_fair_exit settles the ticket once (Decision #194).
    SELECT ps.status INTO v_stage_status FROM projects.project_stages ps WHERE ps.id = v_stage FOR UPDATE;
    IF v_stage_status IN ('paid'::stage_status, 'cancelled'::stage_status) THEN
        RAISE EXCEPTION 'This stage is already % — its submissions can no longer be reviewed.', v_stage_status
            USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;

    -- The revision allotment (Decision #167), read and consumed under the STAGE's row lock so two
    -- reviewers cannot both take the last free round. Free while the allotment is unlimited (NULL),
    -- not yet used up, or extra rounds cost nothing. Past it the request is refused BEFORE anything is
    -- written, with the price a round can be bought at (projects.request_paid_revision).
    IF p_decision = 'request_revision' THEN
        SELECT ps.file_revisions_allowed, ps.revisions_used, ps.extra_revision_price_cents,
               upper(COALESCE(p.currency, 'USD'))
          INTO v_allowed, v_used, v_price, v_currency
          FROM projects.project_stages ps
          JOIN projects.projects p ON p.id = ps.project_id
         WHERE ps.id = v_stage
           FOR UPDATE OF ps;
        IF NOT (v_allowed IS NULL OR v_used < v_allowed OR v_price = 0) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'PR402',
                MESSAGE = format('All %s free revisions on this stage are used — %s', v_allowed,
                    CASE WHEN v_price IS NULL THEN 'this stage sells no extra rounds.'
                         ELSE 'buy a revision to send it back.' END),
                DETAIL = jsonb_build_object(
                    'code', 'paid_revision_required', 'price_minor', v_price, 'currency', v_currency,
                    'used', v_used, 'allowed', v_allowed
                )::text;
        END IF;
    END IF;

    -- Acceptance is the shared Accept body, which the ghosting auto-approve takes too: it settles the
    -- submission and the ticket's work on this stage, and tells everyone it paid (Decision #194, #599).
    -- It is the client's own approval, so what it releases clears in the payee's Standing days.
    IF p_decision = 'accept' THEN
        PERFORM finance.fn_open_client_approval();
        v_paid := projects.fn_accept_submission(p_submission_id, false, p_feedback);
        PERFORM finance.fn_close_client_approval();
    END IF;

    IF p_decision = 'request_revision' THEN
        UPDATE projects.stage_submissions
        SET status = v_new_status,
            reviewed_by = v_actor,
            reviewed_at = now(),
            feedback = COALESCE(p_feedback, feedback),
            updated_at = now()
        WHERE id = p_submission_id;

        -- Either verdict settles the submission, so a paid round raised on it and never paid is moot.
        UPDATE projects.stage_revision_requests
           SET status = 'cancelled'
         WHERE submission_id = p_submission_id AND status = 'awaiting_payment';

        UPDATE projects.project_stages SET revisions_used = revisions_used + 1 WHERE id = v_stage;

        -- Record a formal revision request and bounce the ticket back into progress.
        INSERT INTO projects.stage_revision_requests
            (project_stage_id, ticket_id, requested_by, request_type, reason, status, submission_id)
        VALUES
            (v_stage, v_ticket, v_actor, 'revision',
             COALESCE(p_feedback->>'global', 'Revision requested'), 'open', p_submission_id)
        RETURNING id INTO v_revision;

        UPDATE projects.tickets
        SET status = 'in_progress'::ticket_status, updated_at = now()
        WHERE id = v_ticket AND status = 'in_review'::ticket_status;

        PERFORM projects.fn_notify_revision(v_revision);

        INSERT INTO projects.project_activity (project_id, actor_user_id, kind, payload, entity_table, entity_id)
        VALUES (
            v_project, v_actor, 'submission_reviewed',
            jsonb_build_object('submission_id', p_submission_id, 'decision', p_decision, 'status', v_new_status,
                'released_count', 0),
            'projects.stage_submissions', p_submission_id
        );
    END IF;

    RAISE LOG '[SUBMISSION_MUTATION] review_submission ok submission=% -> % duration_ms=%',
        p_submission_id, v_new_status,
        round(extract(epoch FROM (clock_timestamp() - v_started_at)) * 1000, 2);

    RETURN projects.fn_serialize_submission(p_submission_id)
        || jsonb_build_object('released_count', COALESCE(cardinality(v_paid), 0));
END;
$function$;

CREATE OR REPLACE FUNCTION projects.ticket_fair_exit_state(p_ticket_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    w projects.fair_exit_windows;
    v_side text;
    v_split record;
    v_currency text;
BEGIN
    IF v_uid IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT * INTO w FROM projects.fair_exit_windows
     WHERE ticket_id = p_ticket_id ORDER BY opened_at DESC, id LIMIT 1;
    IF w.id IS NULL THEN
        RETURN NULL;
    END IF;
    v_side := COALESCE(finance.fn_ticket_escrow_side(w.escrow_id, v_uid),
                       CASE WHEN projects.can_review_project((SELECT t.project_id FROM projects.tickets t
                                                               WHERE t.id = p_ticket_id)) THEN 'payer' END);
    IF v_side IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT COALESCE(pg_catalog.sum(s.payout_cents), 0)::bigint AS paid, COALESCE(pg_catalog.sum(s.fee_cents), 0)::bigint AS fee,
           COALESCE(pg_catalog.sum(s.refund_cents), 0)::bigint AS refund, pg_catalog.max(pg_catalog.upper(e.currency)) AS currency
      INTO v_split
      FROM (SELECT pg_catalog.array_agg(y.escrow_id ORDER BY y.escrow_id) AS ids,
                   pg_catalog.array_agg(y.tier * 100 ORDER BY y.escrow_id) AS bps
              FROM projects.fair_exit_windows y
             WHERE y.ticket_id = p_ticket_id AND y.opened_at = w.opened_at) x
     CROSS JOIN LATERAL finance.fn_escrow_split_quote(x.ids, x.bps) s
      JOIN finance.escrows e ON e.id = s.escrow_id;
    RETURN pg_catalog.jsonb_build_object(
        'window_id', w.id,
        'ticket_id', p_ticket_id,
        'stage_id', w.stage_id,
        'exit_kind', w.exit_kind,
        'status', w.status,
        'tier', w.tier,
        'chosen_tier', w.chosen_tier,
        'floor_tier', w.floor_tier,
        'basis', w.basis,
        'opened_at', w.opened_at,
        'ends_at', w.ends_at,
        'dispute_id', w.dispute_id,
        'side', v_side,
        'can_contest', v_side = 'payee' AND w.status = 'open' AND pg_catalog.now() < w.ends_at,
        'currency', v_split.currency,
        'freelancer_paid_cents', v_split.paid,
        'fee_cents', v_split.fee,
        'client_refunded_cents', v_split.refund
    );
END;
$function$;
-- #endregion

-- #region 4. Who may call them
-- A replaced function keeps its grants. A new one answers nobody until it is named here (Decision #477).
REVOKE ALL ON FUNCTION finance.fn_assert_min_card_payment(bigint,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_assert_min_card_payment(bigint,text) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_assert_min_stage_price(bigint,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_assert_min_stage_price(bigint,text) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_charge_escrow_fee(uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_charge_escrow_fee(uuid,bigint) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_clearing_days(text,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_clearing_days(text,uuid) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_client_fee_earned(bigint,bigint,bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_client_fee_earned(bigint,bigint,bigint) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_client_fee_minor(bigint,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_client_fee_minor(bigint,text) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_close_client_approval() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_escrow_returned(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_escrow_returned(uuid) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_escrow_split_quote(uuid[],integer[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_escrow_split_quote(uuid[],integer[]) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_fair_exit_split(bigint,integer,bigint,bigint,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_fee_position(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_fee_position(uuid,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_fee_terms(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_fee_terms(uuid,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_lock_fee_positions(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_lock_fee_positions(uuid[]) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_min_card_payment_minor(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_min_card_payment_minor(text) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_min_stage_price_minor(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_min_stage_price_minor(text) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_negotiated_platform_fee_bp(text,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_negotiated_platform_fee_bp(text,uuid) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_open_client_approval() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION finance.fn_return_released_share(uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_return_released_share(uuid,bigint) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_sale_commission_minor(text,uuid,bigint,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_sale_commission_minor(text,uuid,bigint,text) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_split_team_payout(uuid,uuid,bigint,text,text,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_split_team_payout(uuid,uuid,bigint,text,text,integer) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_stage_fee_bp(bigint,bigint,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_stage_fee_bp(bigint,bigint,jsonb) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_stage_fee_minor(bigint,bigint,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_stage_fee_minor(bigint,bigint,jsonb) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_wallet_closing(finance.wallets) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_wallet_closing(finance.wallets) TO service_role;
REVOKE ALL ON FUNCTION finance.fn_wallet_credit_pending(uuid,text,text,bigint,text,text,uuid,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.fn_wallet_credit_pending(uuid,text,text,bigint,text,text,uuid,integer) TO service_role;
REVOKE ALL ON FUNCTION finance.preview_team_split(uuid,bigint,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance.preview_team_split(uuid,bigint,text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION finance.tg_escrow_client_fee_exit() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION marketplace.fn_earned_promotion_flight() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION marketplace.fn_earned_promotion_flight() TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_earned_promotions(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION marketplace.fn_earned_promotions(uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_live_listing_promotions(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION marketplace.fn_live_listing_promotions(uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_promotion_allocation(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION marketplace.fn_promotion_allocation(uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION marketplace.fn_scoped_service_client_fee(uuid,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION marketplace.fn_scoped_service_client_fee(uuid,boolean) TO service_role;
REVOKE ALL ON FUNCTION org.fn_account_blockers(uuid,text,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION org.fn_account_blockers(uuid,text,boolean) TO service_role;
REVOKE ALL ON FUNCTION projects.fn_sittings_client_fee(bigint,text,integer,jsonb,integer,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_stage_client_fee(uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION projects.fn_ticket_stage_hold(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION finance.get_purchase_owner(text,uuid) IS 'One purchase owner''s checkout identity for the signed-in caller (see fn_purchase_owner_json), plus
`platform_fee_bp`: the stage commission''s headline rate for a payment from this owner, paid by the seller
(fn_effective_platform_fee_bp: negotiated, else the first bracket''s), or NULL when the caller cannot see
the owner''s finances. NULL for an anonymous caller.';
COMMENT ON FUNCTION finance.get_seller_commission(text,uuid) IS 'The seller''s marketplace commission (Decision #337, ruling M1), for the seller themselves or a member
of the selling team: `commission_bp` (fn_effective_commission_bp, the rate place_wallet_order charges
their next sale), `level`, `next_commission_bp` (the next rung''s tier rate, NULL at the top or when it
is no cheaper), `since`,
and `currencies`: per currency over the last twelve months, `lines`, `paid_minor` (what buyers paid for
those lines), `fee_minor` (the commission recorded on them) and `at_next_minor` (the same lines at
`next_commission_bp`, truncated per line; NULL at the top). Only lines with a recorded rate count.
Refusals: 42501 signed out or not the seller · 22023 not a selling subject.';
COMMENT ON FUNCTION finance.place_wallet_order(uuid,uuid[],text,jsonb,text,text,bigint,uuid,text) IS 'Pay for the submitted basket lines from the caller''s Projective wallet, atomically: re-price every
line from the catalogue against the unit price the buyer was shown, re-validate the promo code they saw
applied (none sent → none applied), debit the wallet, credit each seller net of their own marketplace
commission (fn_sale_commission_minor: 8%, at least min_platform_fee_minor, truncated, recorded on the line
with its rate; Decisions #337 ruling M1, #764), write the order (platform_fee_minor the lines'' sum,
platform_fee_bp the stage commission''s headline rate; client_fee_minor the service fee held with its
escrow lines and part of the total, Decision #764) and its lines, each digital product''s line with its
catalogue.entitlements row (the newest frozen version, held by the order''s owner; Decision #488),
consume the basket lines. Digital products, and one-ticket project lines
(Decision #166), which settle by holding that ticket''s escrow (projects.fund_ticket) instead of a
seller credit, and cohort seats (Decision #171), which settle through the buyer''s seat hold into a
membership and a seat escrow (projects.fn_confirm_seat), and 1-1 sessions and set-session blocks
(Decision #211), which settle into a one-seat cohort with one escrow per sitting
(projects.fn_book_session_slot); a seat, session or block order line keeps the buyer''s intake answers
(projects.fn_session_intake_answers, Decision #453); and One-Offs and Tasks bought by a person for
themselves (Decision #457) or by a business (Decision #751: the business the engagement''s paying client,
under the spend gate''s one count of the basket), priced from the listing''s milestones
(marketplace.fn_scoped_service_price) and settled by creating the funded engagement in this transaction
(marketplace.fn_buy_scoped_service), the line linking its project and held escrow; a team or enterprise
basket is refused PU422; a One-Off line naming an accepted quote offer (Decision
#458; CK7) is priced from the offer — the buyer''s own, accepted, not superseded, unpaid, in this
currency and not past its expiry — and becomes one milestone held at that price through the offer''s
terms (marketplace.fn_quote_offer_terms as p_terms); every other kind is refused. The net must equal p_expected_minor (the
total the buyer saw, in the order''s currency). With p_fx_quote_id (Decision #435) the account pays from
its wallet in the quote''s currency, converted first at the locked quote, which must price exactly this
net; the escrows are stamped with the conversion and the order names it. A promo is redeemed atomically
against its cap and recorded on the order. While tax_collection_enabled is on (Decision #490), an order
with a line of a tax_collected_kinds kind needs p_tax_calculation_ref, the server''s recorded Stripe Tax
calculation for this basket: its tax is added to the net (tax-exclusive), recorded on the order and its
lines, debited with the order and credited to no seller. Off, any calculation is ignored.
Idempotent on the key, re-checked after the basket lock. Refusal SQLSTATEs: 42501 not allowed · PK403
verification · PB404 basket gone · PC409 basket/price/promo/seat hold changed, price_changed (the net is
not p_expected_minor), promo_exhausted (the cap was reached), a session time that passed, or a quote
offer no longer on offer, already paid for or past its expiry · PD422 a
line needs a delivery address · PU422 your own listing (yours, or your team''s), or a ticket not purchasable / not this account''s, or a One-Off or Task in a team or enterprise basket (a custom offer in any but a personal one) · PS409 the cohort filled or closed, or the
session time was taken · PS501 not payable here · PF402 wallet · PA403 spend limit/approval · 22023 bad
attempt key, or a line''s intake answers malformed or over 32 KB.';
COMMENT ON FUNCTION finance.public_metrics() IS 'The public site''s live platform aggregates (Decision #277): escrowed principal per currency
(funded/held/disputed/released), stages delivered (approved/paid, non-personal, with at least one
escrow released to a payee) and the median hours from a delivered stage''s first released escrow''s
creation to its last release (released_at, else completed_at), plus the platform_fee_bp and
base_currency params and the published fee schedule in that currency (`fees`, Decision #764). Every figure whose own underlying count is below public_metrics_min_n
(default 10) is NULL together with its count. SECURITY DEFINER, service role only; read by
PublicMetricsService.';
COMMENT ON FUNCTION marketplace.fn_earned_promotion_flight() IS 'How long one Standing-earned promotion runs (earned_placement_days; Decision #764). Internal.';
COMMENT ON FUNCTION marketplace.fn_earned_promotions(uuid,uuid) IS 'One seller''s Standing-earned promotions this calendar quarter: how many the rung gives, how many were
started, and when the next quarter begins (Decision #764). Internal.';
COMMENT ON FUNCTION marketplace.fn_live_listing_promotions(uuid,uuid) IS 'The live placements on one seller''s listings: the team''s when p_owner_team is set, else the
person''s own (non-team) listings. Internal.';
COMMENT ON FUNCTION marketplace.fn_promotion_allocation(uuid,uuid) IS 'The allocation a seller''s next promotion spends (`plan` before `earned`, each one live at a time), or
why none is free: promotion_live (live_id), earned_used, not_entitled (Decision #764). Internal.';
COMMENT ON FUNCTION marketplace.fn_scoped_service_client_fee(uuid,boolean) IS 'The client''s service fee a bought One-Off or Task holds beside fn_scoped_service_price (Decision #764): each funded milestone''s fee on its own price, capped per milestone; NULL when unpriced. Internal.';
COMMENT ON FUNCTION marketplace.get_listing_promotion(uuid) IS 'What the /catalogue Promote control shows for one listing: whether the owning subject''s plan holds
promoted_placement, the allocation the next promotion would spend (NULL when no slot is free) and its
length, the quarter''s earned placements (Decision #764), whether the listing is published, its live
placement and the seller''s live placement on another listing. Refusals: 42501 · PB404.';
COMMENT ON FUNCTION marketplace.promote_listing(uuid,text) IS 'Start a promotion of a published listing from now on explore_home or explore_results, charged nothing:
the plan''s slot first (one live, 7 days), else one of the Standing rung''s earned placements for the
quarter (one live, earned_placement_days; Decision #764). Refusals: 42501 not signed in or not the
listing''s manager · 22023 unknown surface · PB404 no such listing · PM403 the caller is under 18 ·
PG422 not published · PK402 neither the plan nor the Standing gives one · PC409 promotion_live, this
listing''s or every slot''s promotion is running (DETAIL = its placement id), or earned_used, the
quarter''s earned placements are spent.';
-- #endregion

-- #region 5. Views and triggers
CREATE OR REPLACE VIEW finance.v_fx_exposure AS
SELECT e.fx_base AS paid_currency,
       e.currency AS owed_currency,
       pg_catalog.count(*) AS escrows,
       SUM(e.fx_source_minor)::bigint AS paid_minor,
       SUM(e.hold_total_cents)::bigint AS owed_minor,
       MIN(e.fx_as_of) AS oldest_rate_as_of
  FROM finance.escrows e
 WHERE e.fx_conversion_id IS NOT NULL AND e.status IN ('held', 'reserved', 'disputed')
 GROUP BY e.fx_base, e.currency;

CREATE OR REPLACE VIEW finance.v_conservation_identity AS
WITH terms (currency, term, minor) AS (
    SELECT p.currency::text, 'in_cash', p.amount_received_cents
      FROM finance.inbound_payments p
     WHERE p.transaction_id IS NOT NULL
    UNION ALL
    -- A plan's paid invoice (SBP S4): card money in, and the platform's own revenue on the other side.
    SELECT si.currency::text, 'in_subscriptions', si.amount_minor FROM finance.subscription_invoices si
    UNION ALL
    SELECT si.currency::text, 'fees_subscriptions', si.amount_minor FROM finance.subscription_invoices si
    UNION ALL
    SELECT COALESCE(c.from_currency::text, o.currency), 'in_on_account', COALESCE(c.from_minor, o.total_minor)
      FROM finance.orders o
      LEFT JOIN finance.fx_conversions c ON c.id = o.fx_conversion_id
     WHERE o.status = 'invoiced'
    UNION ALL
    SELECT c.to_currency::text, 'in_fx', c.to_minor FROM finance.fx_conversions c
    UNION ALL
    SELECT po.currency::text, 'out_payouts', po.amount_cents - po.reversed_cents
      FROM finance.payouts po
     WHERE po.status NOT IN ('failed', 'cancelled')
    UNION ALL
    SELECT p.currency::text, 'out_card_refunds', p.refunded_cents
      FROM finance.inbound_payments p
     WHERE p.refunded_cents > 0
    UNION ALL
    SELECT cb.currency::text, 'out_chargebacks', cb.amount_cents
      FROM finance.chargebacks cb
     WHERE cb.status = 'lost'
    UNION ALL
    SELECT i.currency, 'out_invoices', i.amount_due_cents
      FROM finance.invoices i
     WHERE i.status = 'paid' AND i.amount_due_cents > 0
    UNION ALL
    SELECT c.from_currency::text, 'out_fx', c.principal_minor FROM finance.fx_conversions c
    UNION ALL
    SELECT w.currency, 'held_wallets', w.balance_cents FROM finance.wallets w
    UNION ALL
    -- A deadline bonus is held with its escrow from the hold (FBP DB13), so it counts here until it is
    -- paid with the release or refunded to the payer (`deadline_bonus_outcome`), when it is in a pending
    -- row or a wallet instead.
    SELECT e.currency, 'held_escrows',
           e.amount_cents + e.client_fee_cents
               + CASE WHEN e.deadline_bonus_outcome IS NULL THEN e.deadline_bonus_cents ELSE 0 END
      FROM finance.escrows e
     WHERE e.status NOT IN ('released', 'refunded')
    UNION ALL
    SELECT pr.currency::text, 'held_pending', pr.amount_cents - pr.recovered_cents
      FROM finance.pending_releases pr
     WHERE pr.state <> 'available'
    UNION ALL
    -- The tax checkout collected (Decision #490), held for the platform to remit; a line refunded or
    -- cancelled gave its tax back to the buyer with it.
    SELECT o.currency, 'tax_payable', o.tax_minor - COALESCE((
            SELECT pg_catalog.sum(l.tax_minor) FROM finance.order_lines l
             WHERE l.order_id = o.id AND l.status IN ('refunded', 'cancelled')), 0)
      FROM finance.orders o
     WHERE o.tax_minor > 0
    UNION ALL
    SELECT e.currency, 'fees_escrows', e.platform_fee_cents
      FROM finance.escrows e
     WHERE e.status = 'released' AND e.platform_fee_cents > 0
    UNION ALL
    -- The client's service fee, as far as the released share earned it; the rest went back to the payer.
    SELECT e.currency, 'fees_escrows', e.client_fee_earned_cents
      FROM finance.escrows e
     WHERE e.client_fee_earned_cents > 0
    UNION ALL
    -- A ticket dispute ruled on money released into the pending window (PROJECTS EX2) gives the client
    -- back the fee on the share the freelancer is no longer due: that fee is no longer kept.
    SELECT d.settlement ->> 'currency', 'fees_escrows', -((d.settlement ->> 'fee_returned_minor')::bigint)
      FROM finance.disputes d
     WHERE d.subject_kind = 'ticket_escrow' AND d.settlement ? 'fee_returned_minor'
    UNION ALL
    -- A digital product line refunded in full gives its fee back (FBP DB21): it no longer counts.
    SELECT o.currency, 'fees_orders', o.platform_fee_minor - COALESCE((
            SELECT pg_catalog.sum(l.platform_fee_minor) FROM finance.order_lines l
             WHERE l.order_id = o.id AND l.item_type = 'digital_product'
               AND l.status IN ('refunded', 'cancelled')), 0)
      FROM finance.orders o
     WHERE o.platform_fee_minor > 0
    UNION ALL
    -- The tax inside the platform's own fees (LEGAL LG8, Decision #649): a recorded fee tax is held to
    -- remit, so it counts as tax payable and not as fee retained; a reversal gives it back to the fee.
    SELECT t.currency, 'tax_payable', CASE WHEN t.kind = 'charge' THEN t.tax_minor ELSE -t.tax_minor END
      FROM finance.fee_taxes t
     WHERE t.state = 'recorded'
    UNION ALL
    SELECT t.currency, CASE t.source WHEN 'escrow' THEN 'fees_escrows' ELSE 'fees_orders' END,
           CASE WHEN t.kind = 'charge' THEN -t.tax_minor ELSE t.tax_minor END
      FROM finance.fee_taxes t
     WHERE t.state = 'recorded'
    UNION ALL
    SELECT c.from_currency::text, 'fees_fx', c.spread_minor
      FROM finance.fx_conversions c
     WHERE c.spread_minor > 0
    UNION ALL
    SELECT cb.currency::text, 'losses_chargebacks', cb.unrecovered_cents
      FROM finance.chargebacks cb
     WHERE cb.status = 'lost' AND cb.unrecovered_cents > 0
    UNION ALL
    SELECT p.currency::text, 'losses_card_refunds', p.refund_unrecovered_cents
      FROM finance.inbound_payments p
     WHERE p.refund_unrecovered_cents > 0
    UNION ALL
    SELECT ol.currency, 'losses_promos', ol.promo_discount_minor
      FROM finance.order_lines ol
     WHERE ol.promo_funded_by = 'platform'
       AND NOT (ol.item_type = 'digital_product' AND ol.status IN ('refunded', 'cancelled'))
), per_currency AS (
    SELECT pg_catalog.upper(pg_catalog.btrim(t.currency)) AS currency,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'in_cash'), 0)::bigint AS in_cash_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'in_on_account'), 0)::bigint AS in_on_account_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'in_fx'), 0)::bigint AS in_fx_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'in_subscriptions'), 0)::bigint AS in_subscriptions_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'out_payouts'), 0)::bigint AS out_payouts_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'out_card_refunds'), 0)::bigint AS out_card_refunds_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'out_chargebacks'), 0)::bigint AS out_chargebacks_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'out_invoices'), 0)::bigint AS out_invoices_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'out_fx'), 0)::bigint AS out_fx_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'held_wallets'), 0)::bigint AS held_wallets_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'held_escrows'), 0)::bigint AS held_escrows_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'held_pending'), 0)::bigint AS held_pending_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'tax_payable'), 0)::bigint AS tax_payable_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'fees_escrows'), 0)::bigint AS fees_escrows_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'fees_orders'), 0)::bigint AS fees_orders_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'fees_fx'), 0)::bigint AS fees_fx_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'fees_subscriptions'), 0)::bigint AS fees_subscriptions_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'losses_chargebacks'), 0)::bigint AS losses_chargebacks_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'losses_card_refunds'), 0)::bigint AS losses_card_refunds_minor,
           COALESCE(SUM(t.minor) FILTER (WHERE t.term = 'losses_promos'), 0)::bigint AS losses_promos_minor
      FROM terms t
     GROUP BY 1
)
SELECT c.*,
       (c.in_cash_minor + c.in_subscriptions_minor + c.in_on_account_minor + c.in_fx_minor)
         - (c.out_payouts_minor + c.out_card_refunds_minor + c.out_chargebacks_minor + c.out_invoices_minor
            + c.out_fx_minor) AS external_minor,
       (c.held_wallets_minor + c.held_escrows_minor + c.held_pending_minor + c.tax_payable_minor)
         + (c.fees_escrows_minor + c.fees_orders_minor + c.fees_fx_minor + c.fees_subscriptions_minor)
         - (c.losses_chargebacks_minor + c.losses_card_refunds_minor + c.losses_promos_minor) AS accounted_minor,
       ((c.held_wallets_minor + c.held_escrows_minor + c.held_pending_minor + c.tax_payable_minor)
         + (c.fees_escrows_minor + c.fees_orders_minor + c.fees_fx_minor + c.fees_subscriptions_minor)
         - (c.losses_chargebacks_minor + c.losses_card_refunds_minor + c.losses_promos_minor))
       - ((c.in_cash_minor + c.in_subscriptions_minor + c.in_on_account_minor + c.in_fx_minor)
         - (c.out_payouts_minor + c.out_card_refunds_minor + c.out_chargebacks_minor + c.out_invoices_minor
            + c.out_fx_minor)) AS imbalance_minor
  FROM per_currency c;

CREATE TRIGGER trg_escrow_client_fee_exit
    AFTER UPDATE OF status ON finance.escrows
    FOR EACH ROW
    WHEN (NEW.status IN ('released', 'refunded') AND OLD.status NOT IN ('released', 'refunded')
          AND NEW.client_fee_cents > 0 AND NEW.client_fee_earned_cents IS NULL)
    EXECUTE FUNCTION finance.tg_escrow_client_fee_exit ();
-- #endregion

-- #region 6. Reference rows
-- Platform parameters: what this release adds or changes. A value an administrator has set since is
-- overwritten on purpose: these are the approved figures.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('bank_first_minor', '{"EUR": 29000, "GBP": 25000}'::jsonb,
        'The payment from which Pay by Bank is offered first on an eligible checkout, per currency in its minor units: £250 (Model 1B-A, Decision #764; finance-model.md §1.4). No "default": Pay by Bank settles in GBP and EUR only, so no other currency offers it first.'),
    ('client_fee_bp', '350'::jsonb,
        'The client''s service fee in basis points of a stage''s price: 3.5%, held with the escrow on top of the price, earned as the escrow is released and returned pro rata with whatever is refunded (Model 1B-A, Decision #764; finance-model.md §1.1). Never charged on products, and included in every price a buyer is shown (DMCC Act 2024 s.230).'),
    ('client_fee_cap_minor', '{"AED": 23000, "AUD": 9700, "CAD": 8700, "CHF": 5600, "EUR": 5900, "GBP": 5000, "INR": 530000, "JPY": 9600, "NGN": 9900000, "SGD": 8500, "USD": 6400, "ZAR": 120000, "default": 5000}'::jsonb,
        'The most the client''s service fee can be on one escrow (one stage of one ticket, one sitting, one seat), per currency in its minor units: £50 (Model 1B-A, Decision #764; finance-model.md §1.1).'),
    ('earned_placement_days', '7'::jsonb,
        'How many days one earned Promoted placement runs (Decision #764). A seller earns 0/0/1/2/3 a calendar quarter by Standing rung (org.standing_levels.earned_placements); it carries the same Promoted label and slot rules as a plan''s placement, and cannot be bought.'),
    ('fx_spread_bp', '{"default": 250}'::jsonb,
        'The disclosed conversion fee in basis points, 2.5%, paid by whoever converts and only when a conversion happens (Model 1B-A, Decision #764; Decision #337, ruling M5 (d); Decision #435 (C)): an object keyed by ISO code with a "default", shaped like min_withdrawal_minor, and a conversion charges the higher of its two currencies'' values. Taken on the mid-market principal and truncated (Decision #187).'),
    ('min_card_payment_minor', '{"AED": 9300, "AUD": 3900, "CAD": 3500, "CHF": 2200, "EUR": 2300, "GBP": 2000, "INR": 210000, "JPY": 3800, "NGN": 4000000, "SGD": 3400, "USD": 2500, "ZAR": 46000, "default": 2000}'::jsonb,
        'The smallest card charge, per currency in its minor units: £20 (Model 1B-A, Decision #764; finance-model.md §1.4). A smaller purchase charges this much and the rest stays in the buyer''s wallet (finance.begin_card_payment).'),
    ('min_platform_fee_minor', '{"AED": 470, "AUD": 190, "CAD": 170, "CHF": 110, "EUR": 120, "GBP": 100, "INR": 11000, "JPY": 190, "NGN": 200000, "SGD": 170, "USD": 130, "ZAR": 2300, "default": 100}'::jsonb,
        'The smallest commission taken on a released stage share or a product sale, per currency in its minor units: £1, never more than the amount itself (Model 1B-A, Decision #764; finance-model.md §1.1, §1.2). A negotiated rate replaces it along with the brackets.'),
    ('min_stage_price_minor', '{"AED": 2300, "AUD": 970, "CAD": 870, "CHF": 560, "EUR": 590, "GBP": 500, "INR": 53000, "JPY": 960, "NGN": 990000, "SGD": 850, "USD": 640, "ZAR": 12000, "default": 500}'::jsonb,
        'The lowest price a stage, session or paid revision can be funded at, per currency in its minor units: £5 (Model 1B-A, Decision #764; finance-model.md §1.1). Read by finance.fn_min_stage_price_minor at every hold.'),
    ('min_withdrawal_minor', '{"AED": 24000, "AUD": 10000, "CAD": 9000, "CHF": 6000, "EUR": 6000, "GBP": 5000, "INR": 550000, "JPY": 10000, "NGN": 10000000, "SGD": 9000, "USD": 6500, "ZAR": 120000, "default": 5000}'::jsonb,
        'Smallest withdrawal (finance.begin_payout), per currency in that currency''s minor units, with a "default" for any currency not listed: £50, and no fee on any withdrawal (Model 1B-A, Decision #764). An account whose closure is scheduled withdraws the whole of what is left below it (finance.fn_wallet_closing). finance-model.md §13.'),
    ('pending_release_days', '7'::jsonb,
        'Length (days) of the post-escrow-release safety window before funds become Available/withdrawable (finance-model.md §7 "Pending" state). Every release an automatic rule makes waits this long; a client''s own Approve may wait fewer days for a seller at a higher Standing rung (org.standing_levels.clearing_days), never more.'),
    ('platform_fee_bp', '1200'::jsonb,
        'The seller''s stage commission in basis points at the first bracket: 12% (Model 1B-A, Decision #764; finance-model.md §1.1). The rate a surface quotes before it knows the client, and the fallback rate for a currency platform_fee_tiers does not list. Stripe processing fees are absorbed by the platform (Decision #531 (A)). An active finance.negotiated_rates row replaces the whole schedule for its payer (finance.fn_fee_terms).'),
    ('platform_fee_tax_enabled', 'false'::jsonb,
        'Whether the money doors request the tax inside the platform''s own fees (LEGAL LG8, Decision #626 (A), tax-inclusive): the seller''s stage commission and a product line''s commission stay the figures they are, and where tax is due the finance-fee-tax job records it inside them through Stripe Tax and moves it to tax_payable. Off until counsel and an accountant rule (E2.23). The client''s service fee is not requested here: its VAT treatment is the accountant''s open question (Decision #764).'),
    ('platform_fee_tiers', '{"AED": [[470000, 1200], [1880000, 1000], [null, 800]], "AUD": [[190000, 1200], [760000, 1000], [null, 800]], "CAD": [[170000, 1200], [680000, 1000], [null, 800]], "CHF": [[110000, 1200], [440000, 1000], [null, 800]], "EUR": [[120000, 1200], [480000, 1000], [null, 800]], "GBP": [[100000, 1200], [400000, 1000], [null, 800]], "INR": [[11000000, 1200], [44000000, 1000], [null, 800]], "JPY": [[190000, 1200], [760000, 1000], [null, 800]], "NGN": [[200000000, 1200], [800000000, 1000], [null, 800]], "SGD": [[170000, 1200], [680000, 1000], [null, 800]], "USD": [[130000, 1200], [520000, 1000], [null, 800]], "ZAR": [[2300000, 1200], [9200000, 1000], [null, 800]]}'::jsonb,
        'The seller''s stage commission per client (Model 1B-A, Decision #764; finance-model.md §1.1): marginal brackets of what this client has already released to this seller in the currency, each [upper bound in minor units, rate in basis points] with null for no bound. 12% to £1,000, 10% to £4,000, 8% above; every other currency is the same bound at the seeded reference rates to two significant figures. INR, NGN and AED are display-only currencies (settlement_currencies) and are listed for completeness. Read by finance.fn_fee_terms; PLATFORM_FEE_TIERS (@projective/types/finance) is pinned to it.')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, description = EXCLUDED.description;

UPDATE org.standing_levels SET clearing_days = 7, earned_placements = 0,
    description = 'Everyone starts here. Full free footprint — a new subject is never starved.'
 WHERE level = 1;
UPDATE org.standing_levels SET clearing_days = 7, earned_placements = 0,
    description = 'A consistent early track record.'
 WHERE level = 2;
UPDATE org.standing_levels SET clearing_days = 5, earned_placements = 1,
    description = 'Reliably delivers; low dispute exposure. Approved stages clear in 5 days.'
 WHERE level = 3;
UPDATE org.standing_levels SET clearing_days = 4, earned_placements = 2,
    description = 'Sustained high accuracy and on-time delivery. Approved stages clear in 4 days.'
 WHERE level = 4;
UPDATE org.standing_levels SET clearing_days = 3, earned_placements = 3,
    description = 'Top of the ladder. Boosted discovery, approved stages that clear in 3 days, and 3 earned placements a quarter.'
 WHERE level = 5;

UPDATE finance.standing_commission_tiers SET marketplace_commission_bp = 800, note = '8%, the one marketplace commission (finance-model.md §1.2).'
 WHERE level = 1;
UPDATE finance.standing_commission_tiers SET marketplace_commission_bp = 800, note = '8%. Standing does not change the commission (Decision #764).'
 WHERE level = 2;
UPDATE finance.standing_commission_tiers SET marketplace_commission_bp = 800, note = '8%. Standing does not change the commission (Decision #764).'
 WHERE level = 3;
UPDATE finance.standing_commission_tiers SET marketplace_commission_bp = 800, note = '8%. Standing does not change the commission (Decision #764).'
 WHERE level = 4;
UPDATE finance.standing_commission_tiers SET marketplace_commission_bp = 800, note = '8%. Standing does not change the commission (Decision #764).'
 WHERE level = 5;

UPDATE finance.plan_entitlements SET note = 'The ONE place the stage commission may flex — via finance.negotiated_rates, admin-approved.'
 WHERE entitlement_key = 'negotiated_platform_fee' AND note LIKE '%5% service fee%';
-- #endregion

-- #region 7. Help centre and articles
-- The pages whose words changed. The whole set is 00005071 and 00005073.
UPDATE editorial.help_articles SET
    summary = 'When you accept a submission, that ticket''s escrow is released to the freelancer straight away, less Projective''s commission — so Projective asks you to confirm first, because it can''t be undone.'::text,
    sections = '[{"id": "accepting", "body": [{"type": "p", "content": ["Open the submission and review the work against the stage''s checklist. If it is done, choose ", {"text": "Accept & release payment", "type": "strong"}, ". A short confirmation explains that accepting releases this ticket''s escrow to the freelancer now; choose Accept & release to go ahead, or Not yet to keep reviewing."]}, {"type": "p", "content": "The ticket completes and the money goes to the freelancer — or, for a team, is split between its members by their agreement."}], "heading": "Accepting a submission"}, {"id": "not-ready", "body": [{"type": "p", "content": ["Choose Request revision instead and say what needs to change. The ticket goes back to the freelancer and no money moves. ", {"href": "/help/revisions-and-approvals/free-and-paid-revisions", "text": "How many revisions you get", "type": "link"}, " depends on the service you bought."]}], "heading": "If it isn''t ready"}, {"id": "for-the-freelancer", "body": [{"type": "p", "content": "The freelancer is told the work was accepted. Their earnings show as Pending for 7 days, or fewer at a higher Standing, and then become Available to withdraw."}], "heading": "What the freelancer sees"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'accept-and-release-payment';
UPDATE editorial.help_articles SET
    sections = '[{"id": "your-handle", "body": [{"type": "p", "content": "Change it in Settings → Account. You can change it twice within three days — enough to fix a typo — and after the second change it is locked for 90 days. Settings tells you how many changes are left and, once locked, when it unlocks."}, {"type": "p", "content": "A handle you give up is kept for you for 90 days: nobody else can take it, and you can take it back."}], "heading": "Your @handle"}, {"id": "stop-freelancing", "body": [{"type": "p", "content": "A freelancer can switch to client only, after typing CONFIRM. Selling stops at once and your listings are taken down; your freelancer profile is erased after 90 days, and becoming a freelancer again within those 90 days restores everything. Reviews and money records are kept, because other people rely on them."}], "heading": "Going back to hiring only"}, {"id": "close-your-account", "body": [{"type": "p", "content": "Delete your account from Settings → Account, after typing CONFIRM. Your profile is hidden straight away and your personal data is erased after 30 days; until then you can cancel from Settings. If money moved through your account, its records are kept, and so are your legal name, date of birth and payout details, encrypted and locked away, for as long as the law requires; then they are destroyed."}, {"body": [{"type": "p", "content": "You can''t close your account, or stop freelancing, while money is held in escrow for you, you have live work, or your wallet holds enough to withdraw. Once the closure has started you can withdraw anything smaller that is left, with no minimum. Closing your account also waits until no project you own is running and you no longer own a team, business or enterprise."}], "tone": "note", "type": "callout", "title": "Finish up first"}], "heading": "Closing your account"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'change-your-handle-or-close-your-account';
UPDATE editorial.help_articles SET
    sections = '[{"id": "start-a-team", "body": [{"type": "p", "content": "Teams are for freelancers: you need a freelancer profile and to be payout-ready. Create one from Teams with a display name and a unique @handle — that''s all. It starts as a draft, and you add branding, roles, members and the earnings split afterwards in its settings. No company registration or joint bank account is needed."}], "heading": "Start a team"}, {"id": "taking-work", "body": [{"type": "list", "items": ["A team must be published and have at least two members before it can apply to projects.", "It applies through a member who is allowed to commit it to work, and uses the team''s own proposal allowance.", "It is seated on a stage only when every member who receives a share of its earnings is payout-ready."]}], "heading": "Taking work as a team"}, {"id": "splitting-earnings", "body": [{"type": "p", "content": "When a stage''s payment is released to the team, Projective''s commission comes off and the rest is divided at once between the team vault and members'' own wallets, following the team''s split. Each share is then Pending for up to 7 days in its owner''s wallet."}, {"head": ["Split", "How it divides", "Plan"], "rows": [["Co-op", "Equal shares for every member, after the vault''s cut.", "Every team"], ["Finder''s fee", "A fixed percentage to the member who found the project, the rest shared.", "Pro Team"], ["Benevolent dictator", "Everything to the team vault, shared out by an admin.", "Pro Team"]], "type": "table", "rowHeaders": true}, {"type": "p", "content": "Saving a new split replaces the active one and keeps the old one as history. A team that moves back to the free plan keeps using the split it already has until it saves a new one."}], "heading": "Splitting earnings"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'create-a-team';
UPDATE editorial.help_articles SET
    sections = '[{"id": "when-to-use-it", "body": [{"type": "p", "content": "Sometimes a stage can''t be finished — plans change, or the work and the brief have drifted too far apart. Fair Exit closes the stage and divides the money held for it so that the time already put in is paid and the rest is returned."}, {"type": "p", "content": "Whoever reviews the project''s work (the owner, or someone on the client side with that permission) can end a stage, or a single ticket from its menu with End this ticket — its stage stays open. A freelancer who wants to stop should talk to the client first, or contact support."}], "heading": "When to use it"}, {"id": "the-floor", "body": [{"type": "p", "content": "Projective works out a floor for each ticket: the least its work has earned, so ending early never pays less than that. You can only raise it. Where the stage has a start and a deadline, the floor follows the time that has passed:"}, {"head": ["When the stage ends", "The ticket''s floor"], "rows": [["Less than a quarter of its time has passed", "0%"], ["Between a quarter and three quarters of its time has passed", "50%"], ["More than three quarters of its time has passed", "100%"], ["A submission is waiting for your review, or was accepted", "100%"]], "type": "table", "rowHeaders": true}, {"type": "p", "content": "Where a ticket has no start and deadline to measure, its submissions decide: an accepted one 100%, one on file 50%, none 0%. A prepaid ticket nobody claimed comes back to you whole."}], "heading": "What the work has already earned"}, {"id": "how-it-works", "body": [{"type": "list", "items": ["In the stage''s Submissions view, choose End Stage (Fair Exit) — or, for one ticket, End this ticket in its menu.", "Pick how much of the work was delivered. Only the shares at or above the floor are offered (from 0%, 25%, 50%, 75% and 100%), and the dialog names any ticket whose floor is higher than your pick.", "Read the preview: what is paid to the freelancer, the commission on that share, and what is refunded to you.", "Confirm. The work stops at once, and it can''t be undone."], "ordered": true}, {"h": 675, "w": 1200, "alt": "The Fair Exit dialog with the shares the floor leaves open and the amounts paid to the freelancer, kept as commission and refunded to the client.", "src": "https://placehold.co/1200x675?text=Fair+Exit+preview", "type": "image", "caption": "Every figure in the preview is exactly what will move."}], "heading": "How it works"}, {"id": "what-happens-next", "body": [{"type": "list", "items": ["Each payment then waits 48 hours before it settles. In that window the freelancer can contest the share from the ticket''s Finances tab, which opens a dispute on that payment: an offer you both accept, or a Projective auditor, then settles it.", "When the window closes uncontested, the freelancer''s share is paid and your refund arrives.", "The commission is charged only on the freelancer''s share. Your refund includes the service fee on the part that wasn''t earned.", "Money you prepaid for tickets nobody claimed comes back to you whole, at once.", "The stage''s remaining tickets close as cancelled, and both sides are told what moved.", "For a team, the freelancer''s share is split between members by their agreement."]}, {"type": "p", "content": "A stage that is already settled, or that has no money held, can''t be ended this way, nor can a ticket already ended or with a dispute open on its payment; the dialog says so."}], "heading": "What happens next"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'end-a-stage-with-fair-exit';
UPDATE editorial.help_articles SET
    title = 'Fees: the service fee, the commission and card processing'::text,
    summary = 'Clients pay a service fee of 3.5%, up to £50 a stage, already in the price they are shown. Freelancers and teams pay a commission of 12% on the first £1,000 a client pays them, 10% from there to £4,000 and 8% above that. Projective pays the card processing itself.'::text,
    sections = '[{"id": "the-service-fee", "body": [{"type": "p", "content": "A client pays the stage''s price and a service fee of 3.5% of it, up to £50 a stage. Every price a client is shown already has the fee in it, with the fee written out beside it, so nothing is added at checkout. It pays for holding the money, running payments and handling disputes."}], "heading": "What the client pays"}, {"id": "the-commission", "body": [{"type": "p", "content": "When escrow is released, Projective takes a commission out of the stage''s price and the rest goes to the freelancer or team. The rate depends on how much that client has already paid them, so it falls as they keep working together."}, {"head": ["What the client has paid them", "Commission"], "rows": [["The first £1,000", "12%"], ["From £1,000 to £4,000", "10%"], ["Above £4,000", "8%"]], "type": "table", "caption": "The commission, counted for each client on their own", "rowHeaders": true}, {"head": ["Step", "Amount"], "rows": [["The stage''s price", "£1,000.00"], ["Service fee (3.5%)", "£35.00"], ["The client pays into escrow", "£1,035.00"], ["Commission (12%)", "£120.00"], ["The freelancer receives", "£880.00"]], "type": "table", "caption": "A £1,000 stage, the first between a client and a freelancer", "rowHeaders": true}, {"head": ["Stage", "The client pays", "Commission", "The freelancer receives"], "rows": [["First", "£2,050.00", "£220.00", "£1,780.00"], ["Second", "£2,050.00", "£200.00", "£1,800.00"], ["Third", "£2,050.00", "£160.00", "£1,840.00"]], "type": "table", "caption": "Three £2,000 stages, one after another, for the same client", "rowHeaders": true}, {"type": "list", "items": ["The commission is at least £1 a stage, and every fee is worked out in whole pennies and rounded down.", "A deadline bonus is held with the escrow and paid on top of it, with no fee taken from it, when the work the client approves was sent by its due date. Otherwise it goes back to the client in full.", "In a Fair Exit, the commission is charged only on the share the freelancer earned. The rest of the price comes back to the client, with the service fee on that part.", "When a stage is refunded in full, nobody pays a fee: the client gets back everything they paid.", "No plan lowers either fee, and neither does your Standing. Only a volume contract agreed with an enterprise or business changes the commission.", "In another currency, the brackets, the £50 and the £1 are round figures worth about the same."]}], "heading": "What the freelancer or team pays"}, {"id": "product-sales", "body": [{"type": "p", "content": "A digital product has no service fee: the buyer pays the listed price. Projective takes a commission of 8% of the sale from the seller, and at least £1."}], "heading": "Digital products"}, {"id": "card-processing", "body": [{"type": "p", "content": "Card networks charge to process a card payment. Projective pays that cost itself: it is never added to what a client pays or taken from what a freelancer receives. Withdrawing your earnings has no fee either."}], "heading": "Card processing"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'fees';
UPDATE editorial.help_articles SET
    sections = '[{"id": "your-allowance", "body": [{"type": "p", "content": "When a project is created from a freelancer''s service, each stage copies that service''s revision terms: how many free rounds you get, and what an extra round costs. Those terms are then fixed — a later price change on the listing doesn''t affect what you bought."}, {"type": "p", "content": "A stage you wrote yourself, rather than bought from a listing, has unlimited free revisions. On a bought stage each round you ask for is counted, so you can see how many of your free rounds you have used."}], "heading": "Your free rounds"}, {"id": "buying-a-round", "body": [{"type": "p", "content": ["Once the free rounds are used, Request revision becomes ", {"text": "Buy a revision", "type": "strong"}, " with its price, service fee included. You can pay three ways:"]}, {"type": "list", "items": ["Pay from wallet — from your available balance (not money still clearing).", "Pay by card.", "Add to basket, to pay alongside other things."]}, {"type": "p", "content": "The payment is held in escrow on the ticket like any other, and released when you approve the revised work. The work goes back to the freelancer only once the round is paid, and they are told “Paid revision, funded, you can start.” A bought round doesn''t use up a free one."}, {"body": [{"type": "p", "content": "If the listing set the extra-round price to zero, extra rounds stay free. If it never set a price, extra rounds can''t be bought and the work can''t be sent back again after the free rounds."}], "tone": "note", "type": "callout"}], "heading": "Buying an extra round"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'free-and-paid-revisions';
UPDATE editorial.help_articles SET
    sections = '[{"id": "fund-a-stage", "body": [{"type": "p", "content": ["On a stage''s board, a line tells you how many tickets need money to start and how much. Choose ", {"text": "Fund stage", "type": "strong"}, " to pay for every ticket in it that nobody has paid for yet. The total has Projective''s service fee in it, and the fee is written out on its own line. You can fund a stage while it is open, assigned or already in progress."]}, {"h": 675, "w": 1200, "alt": "The Fund stage dialog: the stage name, the total to hold, the number of tickets, and a choice between paying from the wallet or by card.", "src": "https://placehold.co/1200x675?text=Fund+stage+dialog", "type": "image", "caption": "Fund stage shows the exact amount to hold before you pay."}, {"type": "list", "items": ["From wallet — offered when your wallet''s available balance covers the stage.", "By card — always offered. The card payment arrives in your wallet and is held from there. The smallest card payment is £20; anything the stage doesn''t need stays in your wallet."]}, {"type": "p", "content": "Every ticket in the stage needs a price first, of at least £5. If one doesn''t have one, the dialog says so and nothing is charged."}], "heading": "Fund a whole stage"}, {"id": "fund-one-ticket", "body": [{"type": "p", "content": "Buy Now on a ticket pays for that ticket alone, by card or from your wallet. To pay for several at once, add them to your basket — the board''s Checkout button adds every unfunded ticket — and pay in one go."}], "heading": "Fund one ticket"}, {"id": "who-gets-it", "body": [{"type": "p", "content": "Money you pay before anyone is hired is held with no payee yet. The freelancer who claims the ticket becomes its payee, without you being charged again, and they''re told they can start."}, {"body": [{"type": "p", "content": "If a prepaid ticket is completed, removed or cancelled without anyone claiming it — or you approve the stage while it is still unclaimed — its money is refunded to you in full, service fee included. Prepaid escrow is never paid to nobody."}], "tone": "note", "type": "callout", "title": "Prepaid money nobody claimed comes back"}], "heading": "Who the money goes to"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'how-stage-funding-works';
UPDATE editorial.help_articles SET
    sections = '[{"id": "pay-by-card", "body": [{"type": "p", "content": "Buying never needs an identity check or a wallet set-up. Pay by card through Stripe, and save the card for next time if you like. Apple Pay, Google Pay and PayPal appear as quick buttons where your device supports them."}, {"type": "p", "content": "Behind the scenes a card payment is paid into a wallet Projective opens for you, and the purchase is paid from there — so card and wallet payments are one record. If what you paid for can no longer go ahead (the price changed, or the stage moved on), the money stays in your wallet and you''re told why. A payment that arrives is never lost."}, {"type": "p", "content": "The smallest card payment is £20. If what you''re buying costs less, your card is charged £20 and the rest stays in your wallet for next time."}], "heading": "Pay by card with nothing to set up"}, {"id": "currencies", "body": [{"type": "p", "content": "Everything is priced and paid in the currency its creator chose. You can browse in your own currency (Settings → Language & region), and checkout shows both figures — for example, your currency''s total beside the exact amount charged in the seller''s — with the rate used. Your bank converts the charge on your statement."}, {"type": "p", "content": "The rate is captured at the moment money is committed, so a settled amount never drifts with the market afterwards."}, {"type": "p", "content": "Projective charges for a conversion only when it makes one: 2.5%, shown before you confirm. Paying in the currency something is priced in has no conversion fee."}], "heading": "Currencies"}, {"id": "paying-as-a-business", "body": [{"type": "p", "content": ["A business pays from its own wallet or with a card saved to the business — never with a member''s personal card. If the business wallet is short, the payment is refused and members who can add money are offered ", {"text": "Contribute", "type": "strong"}, "."]}], "heading": "Paying as a business"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'paying-by-card-and-currencies';
UPDATE editorial.help_articles SET
    sections = '[{"id": "make-a-submission", "body": [{"type": "list", "items": ["Open the stage''s Submissions view and choose Create New Submission.", "Upload the files that prove the work, or add them from your files. Some stages only need a screenshot or a short note rather than finished files.", "Choose Submit for Review, check what you are sending, then Confirm & Submit to Client."], "ordered": true}, {"h": 675, "w": 1200, "alt": "The submit-for-review confirmation listing the files about to be sent to the client.", "src": "https://placehold.co/1200x675?text=Submit+for+review", "type": "image"}], "heading": "Make a submission"}, {"id": "after-you-submit", "body": [{"type": "dl", "items": [{"term": "In Review", "definition": "The client has it. Nothing more is needed from you yet."}, {"term": "Revision Requested", "definition": "The client asked for changes. The ticket comes back to you with their notes; submit again when it is ready."}, {"term": "Approved", "definition": "The client accepted it and the ticket''s payment was released to you. It is Pending for up to 7 days, then you can withdraw it."}]}], "heading": "After you submit"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'submit-work-for-review';
UPDATE editorial.help_articles SET
    title = 'Why earnings show as Pending, and for how long'::text,
    summary = 'Money you earn is Pending for 7 days as a safety window, then becomes Available to withdraw or spend. When a client approves your work themselves it can be sooner: 5 days at Trusted, 4 at Expert and 3 at Elite. Money you put in yourself is available at once.'::text,
    sections = '[{"id": "pending-and-available", "body": [{"type": "p", "content": "Your wallet shows two figures. Available is money you can withdraw or spend on Projective now. Pending is money you''ve earned that is still in its safety window; it moves to Available on its own when the window ends."}, {"head": ["Money", "How long it is Pending"], "rows": [["Work a client approved, including your share of a team payment", "7 days, or sooner at a higher Standing"], ["Work that was approved automatically", "7 days"], ["A Fair Exit payout, a session payout or a dispute ruling", "7 days"], ["A digital product sale", "7 days"], ["A top-up or card payment you made", "Not at all — available at once"], ["A refund, a transfer or a returned payout", "Not at all — available at once"]], "type": "table", "rowHeaders": true}], "heading": "Pending and Available"}, {"id": "sooner-with-standing", "body": [{"type": "p", "content": "When a client presses approve, your Standing sets how soon the money is yours. Standing is earned through delivered work, and no plan changes it."}, {"head": ["Your Standing", "Pending for"], "rows": [["New · Established", "7 days"], ["Trusted", "5 days"], ["Expert", "4 days"], ["Elite", "3 days"]], "type": "table", "rowHeaders": true}, {"type": "p", "content": "A team has a Standing of its own, and work paid to the team clears by the team''s."}], "heading": "Sooner at a higher Standing"}, {"id": "why", "body": [{"type": "p", "content": "Card payments can be disputed with the bank for a while after they are made. The window gives Projective time to catch problems before money leaves the platform. If a client''s bank wins a dispute, the money is recovered from that client''s wallet — not from your earnings."}], "heading": "Why the window exists"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'the-7-day-pending-window';
UPDATE editorial.help_articles SET
    summary = 'Withdraw your Available balance to your verified payout account from your wallet. There is no fee and the smallest withdrawal is £50, or about the same in another currency. A withdrawal that fails is always returned to your wallet.'::text,
    sections = '[{"id": "how-to-withdraw", "body": [{"type": "p", "content": ["Open your ", {"href": "/wallet", "text": "wallet", "type": "link"}, ", choose Withdraw, enter an amount up to your Available balance and pick which of your payout methods to use. There is no withdrawal fee. Your wallet is debited straight away and the money is sent to your Stripe payout account, which pays your bank on Stripe''s schedule."]}], "heading": "How to withdraw"}, {"id": "minimums", "body": [{"head": ["Currency", "Minimum"], "rows": [["GBP", "50.00"], ["EUR · CHF", "60.00"], ["USD", "65.00"], ["CAD · SGD", "90.00"], ["AUD", "100.00"], ["AED", "240.00"], ["JPY", "¥10,000"], ["INR", "₹5,500"], ["ZAR", "R1,200"], ["NGN", "₦100,000"], ["Any other currency", "5,000 of its smallest unit"]], "type": "table", "caption": "The smallest withdrawal in each currency", "rowHeaders": true}, {"type": "p", "content": ["If you are ", {"href": "/help/account-and-security/change-your-handle-or-close-your-account", "text": "closing your account", "type": "link"}, ", there is no minimum: you can withdraw everything that is left."]}], "heading": "Minimums"}, {"id": "if-something-goes-wrong", "body": [{"type": "list", "items": ["If Stripe refuses the withdrawal, the money is credited straight back to your wallet.", "A withdrawal is never left in limbo: one whose confirmation is lost is finished, re-sent or returned to your wallet within minutes.", "If your bank turns the payout down, you''re told and asked to update your bank details."]}, {"body": [{"type": "p", "content": "Earnings can only be withdrawn by someone who is payout-ready. A client taking out a refund balance needs a payout account but no identity check."}], "tone": "note", "type": "callout"}], "heading": "If something goes wrong"}]'::jsonb,
    updated_on = '2026-12-15'::date
 WHERE slug = 'withdraw-your-earnings';
UPDATE editorial.articles SET
    body = '[{"id": "stopping-is-normal", "body": [{"type": "p", "content": "Projects change shape. A client discovers halfway through a design stage that the product is being renamed; a pilot is cancelled; a freelancer''s circumstances change. None of this is anyone''s fault, and treating every early ending as a dispute poisons a working relationship that might otherwise continue on the next stage."}, {"type": "p", "content": "What makes an early ending fair is not the exact split. It is that the split is chosen in the open, from options both sides can see, and that the money moves the moment it is chosen — no invoices to chase, no refund requests to argue over."}], "heading": "Stopping is normal"}, {"id": "the-three-tiers", "body": [{"type": "p", "content": ["The person reviewing a stage can end it from the stage''s Submissions with ", {"text": "End Stage (Fair Exit)", "type": "strong"}, ". Before confirming, they see a preview of all three settlement tiers, computed by the same server rule that will carry it out, so the figures shown are the figures paid."]}, {"head": ["Tier", "Paid to the freelancer", "Returned to the client"], "rows": [["25%", "A quarter of the stage''s price, less the commission on that share", "The other three quarters, with the service fee on them"], ["50%", "Half of the stage''s price, less the commission on that share", "The other half, with the service fee on it"], ["75%", "Three quarters of the stage''s price, less the commission on that share", "The remaining quarter, with the service fee on it"]], "type": "table", "caption": "What each Fair Exit tier does to the money held on the stage.", "rowHeaders": true}, {"body": [{"type": "p", "content": "A client and a freelancer are on their first stage together. Its price is £1,000, and the client paid £1,035 with the 3.5% service fee in it. It is ended at the 50% tier. The freelancer''s earned share is £500; the 12% commission on it is £60, so £440 reaches them. The client gets back £517.50: the other £500, and £17.50 of the service fee. Both fees are only ever charged on the share that was earned."}], "tone": "note", "type": "callout", "title": "A worked example"}, {"type": "p", "content": "A team''s share is split by its own stored rule, exactly as a normal release would be. A ticket that was prepaid but never claimed comes back to the client whole, because nobody earned any of it. The stage''s remaining tickets close as cancelled, and both sides are told."}], "heading": "The three tiers"}, {"id": "choosing-a-tier-honestly", "body": [{"type": "p", "content": "The tier is the reviewer''s choice, which makes it a judgement, not a formula. A few questions make it a fair one:"}, {"type": "list", "items": ["How far did the work get? Count delivered drafts and checked-off checklist items, not hours.", "What can you keep using? Drafts and files you will build on are value received.", "Whose change of plan was it? An ending caused by the client''s change of direction deserves a more generous tier.", "What did the stage cost the freelancer in time they could have sold elsewhere?"]}, {"type": "p", "content": "Say which tier you intend in the stage''s room before you confirm it. The preview makes the numbers transparent; a sentence of reasoning makes the decision feel like a conversation rather than a verdict."}], "heading": "Choosing a tier honestly"}, {"id": "other-ways-work-ends", "body": [{"type": "p", "content": "A Fair Exit is the deliberate ending. The platform has fixed rules for the others:"}, {"type": "dl", "items": [{"term": "A parked claim", "definition": "A ticket claimed but never started expires after its time limit (24 hours by default), and the freelancer is paid nothing. Escrow held when it was claimed is refunded to the client in full and the ticket returns to the backlog. Escrow the client paid before anyone claimed it stays held, and the ticket goes back on the board, still funded, for the next freelancer."}, {"term": "Removal mid-ticket", "definition": "If a freelancer is removed from a stage while holding a claimed ticket, that ticket''s escrow is released to them in full and the ticket returns to the backlog for someone else."}, {"term": "A deleted ticket", "definition": "Deleting a ticket before it is claimed pays nobody; if the client prepaid it, the escrow comes back to them in full. Deleting one after it is claimed releases its escrow to the freelancer in full."}, {"term": "A cancelled session", "definition": "Cancelled by the client more than 24 hours ahead: refunded. Inside 24 hours: paid to the freelancer for the time they reserved. Cancelled by the freelancer: refunded in full, at any time."}]}], "heading": "Other ways work ends"}, {"id": "when-you-disagree", "body": [{"type": "p", "content": "For a session, disagreement has a defined path. An attendee who reports a no-show opens a dispute, and the sitting''s payment stays held while it runs. The conferencing logs are checked first: if the provider never joined, the attendee is refunded; if both were present for most of the session, the claim is dismissed. When the logs cannot settle it, the provider has 48 hours to respond before the case goes to a Projective reviewer, who can release the payment, refund it or split it."}, {"type": "quote", "content": "A dispute is never deleted, and a ruling is final: the record of what happened stays with the work."}, {"type": "p", "content": "For a deliverable stage, the honest first step is the stage''s own room. Most disagreements about a stage are disagreements about its checklist, and most of those end in a revision or a Fair Exit both sides can live with."}], "heading": "When you disagree"}, {"id": "ending-well", "body": [{"type": "list", "items": ["Decide early. A stage ended at a quarter of the way through costs everyone less than one ended at the deadline.", "Explain the tier in the stage''s room before you confirm it.", "Agree in writing what happens to the drafts already delivered.", "If the relationship is sound, say so — the next stage can start the same day."], "ordered": true}, {"type": "p", "content": ["Ending a stage fairly depends on the money having been held properly from the start. ", {"href": "/articles/no-hold-no-work", "text": "No hold, no work", "type": "link"}, " explains how."]}], "heading": "Ending well"}]'::jsonb,
    updated_at = '2026-12-15 08:00:00+00'::timestamp with time zone
 WHERE slug = 'ending-a-stage-early-fairly';
UPDATE editorial.articles SET
    body = '[{"id": "the-rule-in-one-line", "body": [{"type": "p", "content": ["On Projective, ", {"text": "no work starts on money that is not held", "type": "strong"}, ". A freelancer can claim or start a ticket only once its escrow is in place. While money sits in escrow it belongs to neither side: it is held by the platform''s ledger until the work is approved, refunded or split."]}, {"type": "p", "content": "When the hold cannot be made — the ticket has no price, the paying wallet is short, or the payer cannot cover it — the claim is refused rather than waved through, and the ticket moves to Needs funding. It leaves every freelancer''s board until the client funds it. The client is told why and how much; the freelancer is told \"Funded — you can start\" the moment the money is held."}], "heading": "The rule in one line"}, {"id": "when-money-is-held", "body": [{"head": ["Work", "Escrow is held", "Escrow is released"], "rows": [["Task or one-off", "Up front, when the project or its first stage begins", "When the client approves the deliverable"], ["Pipeline ticket", "When it is claimed at the latest, or earlier if the client prepays", "When the client approves the ticket''s work on a stage"], ["Session", "When the slot is booked", "24 hours after the sitting ends, unless a no-show is claimed"]], "type": "table", "caption": "When escrow is held and released for each kind of work.", "rowHeaders": true}, {"type": "p", "content": "A client may prepay a ticket, or a whole stage, before anyone claims it, from their wallet or by card. That money is held at once with nobody yet to receive it; the claim names the payee without charging again. A prepaid ticket nobody ever claims is never paid out to anyone: if its stage is approved or cancelled, it is refunded in full."}], "heading": "When money is held"}, {"id": "when-money-moves", "body": [{"type": "p", "content": "Approval is the release. Accepting a submission completes the ticket and pays its escrow to the freelancer, less Projective''s commission; approving a stage pays out whatever is still held on it and closes it. Because a release is final, the product asks for one confirmation before it happens."}, {"type": "p", "content": "On a pipeline, approval also moves the ticket to its next stage. With Fund on arrival on, the next stage''s escrow is held straight away from the paying wallet''s current balance; if it cannot be, the approved stage is still paid and the ticket waits as Needs funding."}, {"h": 675, "w": 1200, "alt": "Placeholder for a timeline showing escrow held at the start of a stage, released at approval and then pending for seven days", "src": "https://placehold.co/1200x675?text=Escrow+timeline", "type": "image", "caption": "From hold to release to available: one stage''s money over time."}], "heading": "When money moves"}, {"id": "the-seven-day-window", "body": [{"type": "p", "content": "Money a freelancer earns — a released escrow, a team''s shares, a session payout — shows as Pending for seven days before it becomes Available to withdraw or spend. The window is a safety margin: it gives the platform time to deal with a payment that goes wrong, such as a card the payer''s bank later disputes, before earnings leave the platform. A lost card dispute is recovered from the payer''s wallet first."}, {"type": "p", "content": "When the client approves the work themselves, a higher Standing shortens the wait: five days at Trusted, four at Expert and three at Elite. Work approved automatically, sessions, Fair Exits and product sales always take the full seven."}, {"type": "p", "content": "Money you put in yourself is never held up. A top-up or card payment, a refund, a transfer and a returned payout are Available at once, so paying by card never delays work."}], "heading": "The seven-day window"}, {"id": "payable-before-you-earn", "body": [{"type": "p", "content": "The other half of the rule protects against a quieter failure: money that can never be paid out. A freelancer must have their identity checked and a payout account verified before they can apply for paid work, accept it, claim a ticket or join a team. A team is seated only when everyone with a share of its earnings is ready to be paid."}, {"type": "quote", "content": "Because every earner is payable before any work is accepted, money can never be stuck in an escrow nobody is able to receive."}, {"type": "p", "content": "Clients, by contrast, need no verification to buy: an individual pays by card, and the wallet that records the payment is opened for them automatically."}], "heading": "Payable before you earn"}, {"id": "what-each-side-can-count-on", "body": [{"text": "If you are the client", "type": "h3"}, {"type": "list", "items": ["No money leaves escrow until you approve, or a stage is ended under terms you can see.", "A claim that is parked and never started expires, and its escrow comes back to you in full.", "A card payment you make is credited at once, so funding a stage never waits on the seven-day window."]}, {"text": "If you are the freelancer", "type": "h3"}, {"type": "list", "items": ["You never start on unfunded work: the claim itself fails if the money is not there.", "Once you are working a ticket, the client cannot drag it to another stage under you.", "If you are removed from a stage mid-ticket, or a ticket you hold is deleted, its escrow is released to you in full."]}, {"type": "p", "content": ["Sometimes a stage should stop before it is finished. ", {"href": "/articles/ending-a-stage-early-fairly", "text": "Ending a stage early, fairly", "type": "link"}, " covers what happens to the money then."]}], "heading": "What each side can count on"}]'::jsonb,
    updated_at = '2026-12-15 08:00:00+00'::timestamp with time zone
 WHERE slug = 'no-hold-no-work';
UPDATE editorial.articles SET
    body = '[{"id": "why-there-is-no-hourly-rate", "body": [{"type": "p", "content": "An hourly rate prices the input. It rewards the slow, punishes the expert who solves in an afternoon what takes others a week, and turns every client relationship into a debate about timesheets. It also invites surveillance: if hours are what is bought, hours are what gets tracked."}, {"type": "p", "content": "So a Projective freelancer profile carries skills, not a rate, and the platform never charges for how much work someone can hold at once. Capacity is protected by workload caps measured on the tickets a person holds, not by a meter on their time."}], "heading": "Why there is no hourly rate"}, {"id": "soft-budgets-and-hard-budgets", "body": [{"type": "p", "content": ["Pricing a stage happens in two steps. When a client creates a project they can set a ", {"text": "soft budget", "type": "strong"}, " for each stage: a public signal of what they expect to spend, which binds nobody. It anchors the conversation without ending it."]}, {"type": "p", "content": ["The ", {"text": "hard budget", "type": "strong"}, " is the price both sides agree. The client proposes; the freelancer accepts, rejects or counters; the exchange continues until both say yes, and the agreed figure is what the stage''s escrow will hold. When a stage has several seats, each seat is negotiated separately and privately: a senior architect and a junior implementer on the same stage can agree very different prices without either seeing the other''s."]}], "heading": "Soft budgets and hard budgets"}, {"id": "match-the-price-to-the-shape", "body": [{"head": ["Work", "What is priced", "How the price is set"], "rows": [["One-off", "Each stage", "Negotiated, with counter-offers"], ["Pipeline", "A unit price per ticket in a stage", "Negotiated once for the stage''s tickets"], ["Session", "Each session", "Fixed by the provider; not negotiable"]], "type": "table", "caption": "How each kind of work is priced.", "rowHeaders": true}, {"type": "p", "content": "Sessions are fixed for a reason. When the time itself is the product — advice, tutoring, a regular check-in — haggling over each slot adds friction without adding information. The provider sets a rate they can hold consistently, and the buyer can compare it like any other price."}], "heading": "Match the price to the shape of the work"}, {"id": "productise-what-you-repeat", "body": [{"type": "p", "content": "If you sell the same kind of work again and again, stop negotiating it from scratch. A service lets the freelancer act as the architect: the stages, their checklists and their prices are set up front. When a client buys it, the project is created from that template, ready to run."}, {"type": "p", "content": "A productised service is also where a price becomes honest about its edges. The listing states how many revision rounds are included and what an extra round costs, and both are copied into the stage when the project is created and frozen there. A later change to the listing does not reach into work already bought."}], "heading": "Productise what you repeat"}, {"id": "revisions-are-part-of-the-price", "body": [{"type": "p", "content": "Unlimited revisions are not generous; they are an unpriced risk. When a stage''s free rounds are used, \"Request revision\" becomes \"Buy a revision\" at the stage''s stated price. The client pays for that round before anything is sent back, its escrow is held on the ticket, and only then is the freelancer told the paid revision is funded and they can start."}, {"body": [{"type": "p", "content": "A price of zero makes extra rounds free. If you set free rounds but leave the price blank, an extra round costs the stage''s own price. State the one you mean."}], "tone": "tip", "type": "callout", "title": "Set the extra-round price deliberately"}], "heading": "Revisions are part of the price"}, {"id": "price-in-your-own-currency", "body": [{"type": "p", "content": "Every project, service, ticket and stage is priced in its creator''s currency, and the creator is paid from that exact price, in that currency. A buyer browsing in another currency sees the price converted for reading, beside the exact amount they will be charged, and the rate is captured when the money is committed so the settlement never drifts with the market afterwards."}], "heading": "Price in your own currency"}, {"id": "what-the-fee-is", "body": [{"type": "p", "content": "The price you agree is the freelancer''s price. The client sees it with a service fee already in it: 3.5%, up to £50 a stage. When the escrow is released, a commission comes out of the price: 12% on the first £1,000 that client pays you, 10% from there to £4,000 and 8% above that, and at least £1 a stage. So three £2,000 stages for a new client cost them £2,050 each, and pay you £1,780, then £1,800, then £1,840."}, {"type": "p", "content": "Nothing else comes out of it: Projective pays the card processing costs itself. No plan buys a lower fee, and Standing does not change it either. The only thing that lowers it is more work with the same client, so it is worth knowing where you stand with them before you quote. Fees are worked out in whole minor units and rounded down, and every preview uses the same rule, so the fee you are shown is the fee that is charged."}, {"type": "p", "content": ["Pricing the outcome only works if the outcome is protected. ", {"href": "/articles/no-hold-no-work", "text": "No hold, no work", "type": "link"}, " explains how the agreed price is held before the first hour is spent."]}], "heading": "What the fees are, and are not"}]'::jsonb,
    updated_at = '2026-12-15 08:00:00+00'::timestamp with time zone
 WHERE slug = 'price-the-outcome-not-the-hour';
UPDATE editorial.articles SET
    body = '[{"id": "a-team-without-a-company", "body": [{"type": "p", "content": "Freelancers have always teamed up. What usually stops them is the overhead: someone has to invoice the client, hold the money and pay everyone else, and that person carries the tax, the risk and the awkward conversations. A Projective team removes that role. The team applies, is hired and is paid as one entity, and each payment is split to its members the moment it is released."}, {"type": "p", "content": "Starting one is deliberately light. A team needs a name and a unique @handle, and it begins as a draft. Branding, roles, the split and invitations come afterwards, from the team''s console. It can only apply for work once it is published and has at least two members, and every member with a share of its earnings must be ready to be paid — identity checked and a payout account on file — before the team is seated on a stage."}], "heading": "A team without a company"}, {"id": "decide-the-split-before-the-work", "body": [{"type": "p", "content": "Money arguments inside a team almost never come from a bad split. They come from a split that was never agreed, or was agreed in a chat nobody can find. On Projective the split is a stored rule, and it is applied automatically to every release: part can go to the team''s own vault, and the rest to members'' personal wallets."}, {"head": ["Template", "How a release is divided", "Available on"], "rows": [["Co-op", "An optional vault cut, then the remainder shared equally by every member", "Every team plan"], ["Finder''s fee", "A fixed percentage to the member who brought the work in, the remainder split", "Pro Team"], ["Benevolent dictator", "Everything to the team vault, distributed by an admin", "Pro Team"]], "type": "table", "caption": "The three split templates a team can choose.", "rowHeaders": true}, {"body": [{"type": "p", "content": "A three-person co-op with a 10% vault cut completes a £2,000 stage, its first for this client. Projective''s commission (£220) comes off at release, leaving £1,780. The vault takes £178 and each member receives £534."}], "tone": "note", "type": "callout", "title": "A worked example"}, {"type": "p", "content": "Changing the split does not rewrite history. Saving a new template retires the old one and keeps it on record, so a team always has exactly one active rule and an audit trail of every rule it has had."}], "heading": "Decide the split before the work"}, {"id": "roles-are-permissions-not-titles", "body": [{"type": "p", "content": "Every team has exactly one owner. Others join as admins or members, or under custom roles the team defines. What matters about a role is not its name but what it allows: inviting people, managing the split, or committing the team to paid work."}, {"type": "p", "content": "That last permission deserves the most care. Only someone allowed to commit the team — the owner, an admin, or a lead the team has trusted with it — can apply for a stage on the team''s behalf. An ordinary member cannot sign everyone up for a project, however good it looks."}], "heading": "Roles are permissions, not titles"}, {"id": "staff-stages-not-people", "body": [{"type": "p", "content": "A client builds a stage with seats, each with a role: architecture, implementation, testing. A team can take one seat as a single unit, or several, and decide internally who does what. Three patterns cover most teams:"}, {"type": "list", "items": [{"content": [{"text": "Solo stage", "type": "strong"}, " — one member owns the whole stage."]}, {"content": [{"text": "Sequential handover", "type": "strong"}, " — one member designs, the next builds, the next tests."]}, {"content": [{"text": "Collaborative stage", "type": "strong"}, " — several members work the same stage''s tickets in parallel."]}]}, {"h": 675, "w": 1200, "alt": "Placeholder for a stage with three seats — architecture, implementation and testing — one of them held by a team", "src": "https://placehold.co/1200x675?text=Stage+seats", "type": "image", "caption": "A stage staffed by seat: a team can hold one seat as a unit, or several."}, {"type": "p", "content": "Workload is measured per ticket, not per seat. Being seated on a stage adds nothing to anyone''s workload; the caps on how much a person may hold at once bite only when a ticket is claimed or assigned. So a team can say yes to a stage without anyone overcommitting before the work is actually handed out."}], "heading": "Staff stages, not people"}, {"id": "when-members-change", "body": [{"type": "p", "content": "People leave teams. When they do, their membership is marked as left rather than deleted, so the record of what they worked on and were paid stays intact, and anyone who returns is reactivated by a new invitation rather than added twice."}, {"type": "p", "content": "The owner can never simply walk away: ownership moves only by transfer to another active member. And a team cannot be archived while money is still held in escrow for work it owes, so nobody can dissolve a team to escape a stage in progress."}], "heading": "When members change"}, {"id": "a-structure-to-start-from", "body": [{"type": "list", "items": ["Start as a co-op with a small vault cut for shared costs; move to a finder''s fee only once one person is reliably bringing in the work.", "Give the right to commit the team to one or two people, and say so in the team''s description.", "Agree, in writing inside the team, how members choose tickets on a collaborative stage.", "Make sure every member is ready to be paid before you apply for anything."], "ordered": true}, {"type": "p", "content": ["How the team prices its work is the other half of fairness. ", {"href": "/articles/price-the-outcome-not-the-hour", "text": "Price the outcome, not the hour", "type": "link"}, " covers it."]}], "heading": "A structure to start from"}]'::jsonb,
    updated_at = '2026-12-15 08:00:00+00'::timestamp with time zone
 WHERE slug = 'structuring-a-team-that-shares-fairly';
-- #endregion

-- PostgREST reads the new signatures.
NOTIFY pgrst, 'reload schema';
