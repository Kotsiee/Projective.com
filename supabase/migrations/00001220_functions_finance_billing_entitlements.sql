-- ============================================================================
-- 00001220 functions finance billing entitlements
-- Consolidated verbatim from: 20260724112000_billing_plans_entitlements.sql, 20260724113000_entitlements_allowances_enforcement.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION finance.fn_sync_legacy_subscription_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = finance, public
AS $$
BEGIN
    IF NEW.plan_id IS NOT NULL THEN
        SELECT p.code INTO NEW.plan FROM finance.plans p WHERE p.id = NEW.plan_id;
    END IF;
    -- The legacy `profile_id` is NOT NULL with no default; NOT NULL is checked AFTER this BEFORE
    -- trigger, so mirroring the subject here keeps new subject-scoped rows insertable unchanged.
    NEW.profile_id := COALESCE(NEW.profile_id, NEW.subject_id);
    NEW.status := NEW.state::text;
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

-- =============================================================================================
-- 20260724113000_entitlements_allowances_enforcement.sql
-- Subscriptions, Standing & Gamification foundation (4/4) — resolution, metering & enforcement.
--
-- ADDITIVE ONLY. New finance tables, new resolver/metering functions, new PARAM-GATED triggers on
-- existing project tables. No existing table, column, FK, function or trigger is dropped or altered.
-- Authored, NOT applied to any live database.
--
-- ⚠️ EACH CAP BLOCKS ONLY WHILE ITS SWITCH IS ON. The two triggers below METER unconditionally and
-- BLOCK when their platform param is true: `proposal_allowance_enforced`, seeded `true` since Decision
-- #772, and `footprint_caps_enforced`, still seeded `false` (fail-open). Turning either one changes
-- user-visible behaviour on a live marketplace and is a deliberate human decision.
--
-- ⚠️ KNOWN LIMIT of that design (verified by execution, documented rather than papered over): while a
-- param is OFF the `entitlement.denied` event is committed normally, but once it is ON the RAISE
-- aborts the transaction — which rolls back the analytics row that was written moments earlier.
-- Postgres has no autonomous transactions, so a denial under active enforcement is recorded by the APP
-- layer: `finance.record_proposal_denial`, called for a pre-flight refusal and for this trigger's.
--
-- ⚠️ EXECUTION CAPACITY IS NEVER METERED HERE. Nothing in this file limits how much work a freelancer
-- may hold, and nothing else does either (Decision #769).
-- =============================================================================================

-- #region 1. Audience + active-plan resolution
-- Which plan catalogue does this subject shop from?
CREATE OR REPLACE FUNCTION finance.fn_audience_for(p_subject_type text)
RETURNS finance.plan_audience
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT CASE p_subject_type
        WHEN 'user' THEN 'individual'
        WHEN 'freelancer' THEN 'individual'
        WHEN 'team' THEN 'team'
        WHEN 'business' THEN 'business'
        WHEN 'enterprise' THEN 'enterprise'
    END::finance.plan_audience;
$$;

-- The subject's live plan, falling back to its audience's default free plan. Every subject therefore
-- ALWAYS resolves to a plan — there is no unentitled state.
--
-- Which states keep the plan (Decision #252 (m), ruling S6): `trialing` and `active` until
-- `current_period_end`, and `past_due` for `security.platform_params.subscription_grace_days` (7)
-- after it, so a failed renewal keeps the plan while the card is retried. `paused`, `cancelled` and
-- `expired` fall back. A missing grace row grants no grace. The TS twin is `HELD_PLAN_STATES` and
-- `holdsPlan` in @projective/types/finance (plans.ts), which PlanBackendService reads.
CREATE OR REPLACE FUNCTION finance.fn_active_plan(p_subject_type text, p_subject_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, public
AS $$
    SELECT COALESCE(
        (SELECT s.plan_id
         FROM finance.subscriptions s
         WHERE s.subject_type = p_subject_type
           AND s.subject_id = p_subject_id
           AND s.plan_id IS NOT NULL
           AND s.state IN ('trialing', 'active', 'past_due')
           AND (s.current_period_end IS NULL
                OR s.current_period_end
                   + CASE WHEN s.state = 'past_due'
                          THEN make_interval(days => GREATEST(COALESCE(
                              (SELECT (pp.value #>> '{}')::integer FROM security.platform_params pp
                                WHERE pp.key = 'subscription_grace_days'),
                              0), 0))
                          ELSE interval '0'
                     END
                   > now())
         ORDER BY s.created_at DESC
         LIMIT 1),
        (SELECT p.id FROM finance.plans p
         WHERE p.audience = finance.fn_audience_for (p_subject_type) AND p.is_default
         LIMIT 1)
    );
$$;

-- The subject's earned rung, for the two scaling modes. Business/enterprise subjects do not carry
-- Standing (they are buyers, ranked by the separate Client Trust Score) → they resolve to rung 1.
--
-- A PERSON is metered as `user` (the proposal trigger spends the applicant's own allowance) but earns
-- Standing as a `freelancer` — `org.entity_standing` keys a seller by user id under that type, and no
-- recompute writes a `user` row. Both name the same person, so `user` reads the freelancer rung;
-- reading `user` literally found nothing and pinned every individual at rung 1, which silently
-- dropped the earned weekly-proposal bonus the ladder promises.
CREATE OR REPLACE FUNCTION finance.fn_subject_standing_level(p_subject_type text, p_subject_id uuid)
RETURNS smallint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, public
AS $$
    SELECT CASE
        WHEN p_subject_type IN ('user', 'freelancer')
            THEN org.fn_standing_level ('freelancer'::org.standing_subject, p_subject_id)
        WHEN p_subject_type = 'team'
            THEN org.fn_standing_level ('team'::org.standing_subject, p_subject_id)
        ELSE 1::smallint
    END;
$$;

-- #endregion

-- #region 2. finance.fn_effective_limit — plan × standing × grant
-- Returns the numeric ceiling for a limit-kind entitlement.
--   NULL  = UNLIMITED
--   0     = not granted by this subject's plan
-- A grant may only RAISE the result, never lower it — a misconfigured comp can never suffocate a
-- paying subject.
CREATE OR REPLACE FUNCTION finance.fn_effective_limit(
    p_subject_type text,
    p_subject_id uuid,
    p_key finance.entitlement_key
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = finance, org, public
AS $$
DECLARE
    v_plan uuid;
    v_ent finance.plan_entitlements%ROWTYPE;
    v_level smallint;
    v_lvl org.standing_levels%ROWTYPE;
    v_base integer;
    v_unlimited boolean := false;
    v_grant_unlimited boolean := false;
    v_grant integer;
BEGIN
    v_plan := finance.fn_active_plan (p_subject_type, p_subject_id);

    SELECT * INTO v_ent FROM finance.plan_entitlements e
    WHERE e.plan_id = v_plan AND e.entitlement_key = p_key;

    IF FOUND THEN
        IF v_ent.is_unlimited THEN
            v_unlimited := true;
        ELSE
            v_level := finance.fn_subject_standing_level (p_subject_type, p_subject_id);
            SELECT * INTO v_lvl FROM org.standing_levels l WHERE l.level = v_level;

            v_base := CASE v_ent.scaling
                WHEN 'standing_base'  THEN ((COALESCE(v_lvl.listing_base, 0)::numeric * v_ent.multiplier_bp) / 10000)::integer
                WHEN 'standing_bonus' THEN COALESCE(v_ent.limit_value, 0) + COALESCE(v_lvl.proposal_bonus, 0)
                ELSE COALESCE(v_ent.limit_value, 0)
            END;
        END IF;
    ELSE
        v_base := 0;   -- deny by default: an entitlement a plan does not name is not granted
    END IF;

    SELECT bool_or(g.is_unlimited), max(g.limit_value)
    INTO v_grant_unlimited, v_grant
    FROM finance.entitlement_grants g
    WHERE g.subject_type = p_subject_type
      AND g.subject_id = p_subject_id
      AND g.entitlement_key = p_key
      AND g.starts_at <= now()
      AND (g.expires_at IS NULL OR g.expires_at > now());

    IF v_unlimited OR COALESCE(v_grant_unlimited, false) THEN
        RETURN NULL;
    END IF;

    RETURN GREATEST(COALESCE(v_base, 0), COALESCE(v_grant, 0));
END;
$$;

-- Boolean capability resolution (flag-kind entitlements).
CREATE OR REPLACE FUNCTION finance.fn_has_entitlement(
    p_subject_type text,
    p_subject_id uuid,
    p_key finance.entitlement_key
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, public
AS $$
    SELECT COALESCE(
        (SELECT bool_or(g.flag_value)
         FROM finance.entitlement_grants g
         WHERE g.subject_type = p_subject_type AND g.subject_id = p_subject_id
           AND g.entitlement_key = p_key AND g.flag_value IS TRUE
           AND g.starts_at <= now() AND (g.expires_at IS NULL OR g.expires_at > now())),
        (SELECT e.flag_value FROM finance.plan_entitlements e
         WHERE e.plan_id = finance.fn_active_plan (p_subject_type, p_subject_id)
           AND e.entitlement_key = p_key),
        false
    );
$$;

-- #endregion

-- #region 3. Effective rates — the product commission and the negotiated fee flex
-- The commission on a product sale: the seller's negotiated rate, else their rung's row in
-- finance.standing_commission_tiers, which holds one flat 8% for every rung (finance-model.md §1.2;
-- Decision #764 ended the taper, so Standing never changes a price), else 8%.
CREATE OR REPLACE FUNCTION finance.fn_effective_commission_bp(p_subject_type text, p_subject_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = finance, org, public
AS $$
    SELECT COALESCE(
        (SELECT n.marketplace_commission_bp FROM finance.negotiated_rates n
         WHERE n.subject_type = p_subject_type AND n.subject_id = p_subject_id
           AND n.status = 'active' AND n.starts_at <= now()
           AND (n.ends_at IS NULL OR n.ends_at > now())
           AND n.marketplace_commission_bp IS NOT NULL
         ORDER BY n.starts_at DESC LIMIT 1),
        (SELECT t.marketplace_commission_bp FROM finance.standing_commission_tiers t
         WHERE t.level = finance.fn_subject_standing_level (p_subject_type, p_subject_id)),
        800
    );
$$;

-- The commission a product sale of `p_paid` pays (Decision #764): the seller's rate, truncated, raised to
-- `min_platform_fee_minor` in the sale's currency and never above the sale itself. A negotiated
-- marketplace rate replaces the published rate and its minimum, as a negotiated stage rate does. 0 for a
-- free product. Internal.
CREATE OR REPLACE FUNCTION finance.fn_sale_commission_minor(
    p_subject_type text, p_subject_id uuid, p_paid bigint, p_currency text
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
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
$$;

-- A payer's active negotiated stage rate (finance.negotiated_rates: an admin-approved volume commitment,
-- owner decision 2026-07-24), or NULL when they pay the published price. Internal.
CREATE OR REPLACE FUNCTION finance.fn_negotiated_platform_fee_bp(p_subject_type text, p_subject_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT n.platform_fee_bp FROM finance.negotiated_rates n
     WHERE n.subject_type = p_subject_type AND n.subject_id = p_subject_id
       AND n.status = 'active' AND n.starts_at <= pg_catalog.now()
       AND (n.ends_at IS NULL OR n.ends_at > pg_catalog.now())
     ORDER BY n.starts_at DESC LIMIT 1;
$$;

-- The stage commission as ONE rate: the payer's negotiated rate, else `platform_fee_bp`, the first
-- bracket of `platform_fee_tiers` (12%). It is what an order is stamped with and what the purchase owner
-- and the public metrics quote; what a release is charged is the bracketed price
-- (finance.fn_charge_escrow_fee, Decision #764). Never a function of Standing or a plan. With neither
-- rate set it RAISES (PX500 `platform_fee_not_configured`, FINANCE_AUDIT S4): a silent 0 would waive the
-- fee until somebody noticed.
CREATE OR REPLACE FUNCTION finance.fn_effective_platform_fee_bp(p_subject_type text, p_subject_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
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
$$;

-- #endregion

-- #region 5. Allowance metering functions

-- Open (or roll) the current weekly period, applying the drip to the buffer. Returns the live row.
--
-- The buffer is the rolling cycle: it holds one drip (`proposal_buffer_per_10h` x
-- `proposal_buffer_hold_multiple`, 1 since Decision #772) and refills every
-- `proposal_buffer_window_hours`. A spend needs a weekly unit AND a buffer token.
--
-- * The week resets on Monday; the cycle does not. A new week opens with what the last one left in the
--   buffer, on the same clock, or two full cycles could be sent either side of midnight.
-- * A RAISED limit (an upgrade, an earned rung, a grant) reaches the open week at the next read, and
--   lifts the buffer by the difference. A lowered one waits for Monday, so nobody loses proposals they
--   were shown.
CREATE OR REPLACE FUNCTION finance.fn_current_allowance(
    p_subject_type text,
    p_subject_id uuid,
    p_key finance.entitlement_key DEFAULT 'weekly_proposals'
)
RETURNS finance.allowance_periods
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = finance, org, security, analytics, public
AS $$
DECLARE
    v_row finance.allowance_periods%ROWTYPE;
    v_start timestamptz := date_trunc('week', now());
    v_granted integer;
    v_base integer;
    v_bonus integer;
    v_drip integer;
    v_multiple integer;
    v_cap integer;
    v_units integer;
    v_clock timestamptz := now();
    v_prev finance.allowance_periods%ROWTYPE;
    v_id uuid;
    v_elapsed integer;
    v_windows integer;
    v_plan uuid;
BEGIN
    v_granted := COALESCE(finance.fn_effective_limit (p_subject_type, p_subject_id, p_key), 2147483647);
    v_plan := finance.fn_active_plan (p_subject_type, p_subject_id);

    SELECT COALESCE(e.limit_value, 0) INTO v_base FROM finance.plan_entitlements e
    WHERE e.plan_id = v_plan AND e.entitlement_key = p_key;
    v_base := COALESCE(v_base, 0);
    v_bonus := GREATEST(v_granted - v_base, 0);

    v_drip := COALESCE(finance.fn_effective_limit (p_subject_type, p_subject_id, 'proposal_buffer_per_10h'), 0);
    SELECT (value #>> '{}')::integer INTO v_multiple
    FROM security.platform_params WHERE key = 'proposal_buffer_hold_multiple';
    v_cap := v_drip * GREATEST(COALESCE(v_multiple, 1), 1);

    SELECT * INTO v_row FROM finance.allowance_periods a
    WHERE a.subject_type = p_subject_type AND a.subject_id = p_subject_id
      AND a.entitlement_key = p_key AND a.period_start = v_start;

    IF NOT FOUND THEN
        -- What last week's buffer was short of stays short of it, on the clock it was running.
        v_units := v_cap;
        SELECT * INTO v_prev FROM finance.allowance_periods a
        WHERE a.subject_type = p_subject_type AND a.subject_id = p_subject_id
          AND a.entitlement_key = p_key AND a.period_start = v_start - interval '7 days';
        IF FOUND AND v_prev.buffer_units < v_prev.buffer_cap THEN
            v_units := GREATEST(v_cap - (v_prev.buffer_cap - v_prev.buffer_units), 0);
            v_clock := v_prev.buffer_refreshed_at;
        END IF;

        INSERT INTO finance.allowance_periods (
            subject_type, subject_id, entitlement_key, period_start, period_end,
            granted_units, base_units, standing_bonus_units, buffer_units, buffer_cap, buffer_refreshed_at
        ) VALUES (
            p_subject_type, p_subject_id, p_key, v_start, v_start + interval '7 days',
            v_granted, v_base, v_bonus, v_units, v_cap, v_clock
        )
        ON CONFLICT (subject_type, subject_id, entitlement_key, period_start) DO NOTHING;

        SELECT * INTO v_row FROM finance.allowance_periods a
        WHERE a.subject_type = p_subject_type AND a.subject_id = p_subject_id
          AND a.entitlement_key = p_key AND a.period_start = v_start;

        PERFORM analytics.fn_emit (
            'allowance.period_rolled',
            CASE WHEN p_subject_type IN ('user', 'freelancer', 'team')
                 THEN p_subject_type::analytics.subject_kind ELSE 'user'::analytics.subject_kind END,
            p_subject_id,
            jsonb_build_object('key', p_key, 'granted', v_granted, 'base', v_base, 'standing_bonus', v_bonus),
            v_granted, NULL, 'allowance'
        );
    ELSIF v_granted > v_row.granted_units OR v_cap > v_row.buffer_cap THEN
        -- `a.*` on the right-hand side is the pre-update row, so a concurrent lift adds nothing twice.
        UPDATE finance.allowance_periods a
        SET base_units = CASE WHEN v_granted > a.granted_units THEN v_base ELSE a.base_units END,
            standing_bonus_units = CASE WHEN v_granted > a.granted_units THEN v_bonus ELSE a.standing_bonus_units END,
            granted_units = GREATEST(a.granted_units, v_granted),
            buffer_units = a.buffer_units + GREATEST(v_cap - a.buffer_cap, 0),
            buffer_cap = GREATEST(a.buffer_cap, v_cap)
        WHERE a.id = v_row.id
        RETURNING * INTO v_row;
    END IF;

    -- Lazy drip: top the buffer up for every whole replenish window elapsed since the last refresh.
    --
    -- The clock ADVANCES by the windows it paid out rather than jumping to now(): a read that lands
    -- seven hours into the next window must leave those seven hours on the clock, or every late read
    -- would quietly stretch the drip and the "next token in" countdown would move backwards. It only
    -- runs while the buffer is below its cap; a full buffer's clock is restarted by the spend that
    -- takes it below the cap (`fn_consume_allowance`), so idle time never banks extra tokens.
    SELECT (value #>> '{}')::integer INTO v_elapsed
    FROM security.platform_params WHERE key = 'proposal_buffer_window_hours';
    v_elapsed := COALESCE(v_elapsed, 10);

    IF v_row.buffer_units < v_row.buffer_cap
        AND now() >= v_row.buffer_refreshed_at + make_interval(hours => v_elapsed) THEN

        v_id := v_row.id;
        v_windows := GREATEST(1, floor(EXTRACT(EPOCH FROM (now() - v_row.buffer_refreshed_at)) / (v_elapsed * 3600))::integer);

        -- Only the read that still sees the clock it measured pays the windows out: a concurrent one
        -- would push the clock a second time, into the future.
        UPDATE finance.allowance_periods a
        SET buffer_units = LEAST(a.buffer_cap, a.buffer_units + v_drip * v_windows),
            buffer_refreshed_at = a.buffer_refreshed_at + make_interval(hours => v_elapsed * v_windows)
        WHERE a.id = v_id AND a.buffer_refreshed_at = v_row.buffer_refreshed_at
        RETURNING * INTO v_row;
        IF NOT FOUND THEN
            SELECT * INTO v_row FROM finance.allowance_periods a WHERE a.id = v_id;
            RETURN v_row;
        END IF;

        PERFORM analytics.fn_emit (
            'allowance.buffer_replenished',
            CASE WHEN p_subject_type IN ('user', 'freelancer', 'team')
                 THEN p_subject_type::analytics.subject_kind ELSE 'user'::analytics.subject_kind END,
            p_subject_id,
            jsonb_build_object('key', p_key, 'units', v_row.buffer_units, 'buffer_cap', v_row.buffer_cap),
            v_row.buffer_units, NULL, 'allowance'
        );
    END IF;

    RETURN v_row;
END;
$$;

-- Spend allowance units. Returns TRUE when the spend was permitted. Records consumption either way so
-- the denial rate — the upgrade signal — is measurable. The week's row is locked before it is checked:
-- two applications sent at once spend one after the other, so the last unit is never spent twice.
CREATE OR REPLACE FUNCTION finance.fn_consume_allowance(
    p_subject_type text,
    p_subject_id uuid,
    p_units integer DEFAULT 1,
    p_key finance.entitlement_key DEFAULT 'weekly_proposals',
    p_reason text DEFAULT 'proposal',
    p_ref_table text DEFAULT NULL,
    p_ref_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = finance, analytics, public
AS $$
DECLARE
    v_row finance.allowance_periods%ROWTYPE;
    v_kind analytics.subject_kind;
    v_remaining integer;
    v_from_buffer boolean;
BEGIN
    v_row := finance.fn_current_allowance (p_subject_type, p_subject_id, p_key);
    SELECT * INTO v_row FROM finance.allowance_periods a WHERE a.id = v_row.id FOR UPDATE;
    v_kind := CASE WHEN p_subject_type IN ('user', 'freelancer', 'team')
                   THEN p_subject_type::analytics.subject_kind ELSE 'user'::analytics.subject_kind END;

    v_remaining := v_row.granted_units - v_row.consumed_units;
    v_from_buffer := v_row.buffer_cap > 0;

    IF v_remaining < p_units OR (v_from_buffer AND v_row.buffer_units < p_units) THEN
        PERFORM analytics.fn_emit (
            'allowance.exhausted', v_kind, p_subject_id,
            jsonb_build_object('key', p_key, 'granted', v_row.granted_units, 'period_start', v_row.period_start),
            v_row.granted_units, NULL, 'allowance'
        );
        RETURN false;
    END IF;

    -- A spend that takes a FULL buffer below its cap starts the drip clock now: the bucket was not
    -- dripping while it was full, so the first window is counted from the moment it had room. (Without
    -- this a buffer that sat full for a day refilled the instant after its first spend.) `a.*` on the
    -- right-hand side is the pre-update row.
    UPDATE finance.allowance_periods a
    SET consumed_units = a.consumed_units + p_units,
        buffer_units = CASE WHEN v_from_buffer THEN GREATEST(a.buffer_units - p_units, 0) ELSE a.buffer_units END,
        buffer_refreshed_at = CASE
            WHEN v_from_buffer AND a.buffer_units >= a.buffer_cap THEN now()
            ELSE a.buffer_refreshed_at
        END
    WHERE a.id = v_row.id
    RETURNING * INTO v_row;

    INSERT INTO finance.allowance_ledger (period_id, subject_type, subject_id, entitlement_key, units, reason, ref_table, ref_id)
    VALUES (v_row.id, p_subject_type, p_subject_id, p_key, p_units, p_reason, p_ref_table, p_ref_id);

    PERFORM analytics.fn_emit (
        'allowance.consumed', v_kind, p_subject_id,
        jsonb_build_object(
            'key', p_key, 'units', p_units,
            'remaining', v_row.granted_units - v_row.consumed_units,
            'from_buffer', v_from_buffer, 'period_start', v_row.period_start
        ),
        p_units, NULL, 'allowance'
    );

    RETURN true;
END;
$$;

-- Refuse a spend the allowance could not cover (Decision #772), naming the limit that stopped it and
-- when it opens again. Called by the metering trigger only while `proposal_allowance_enforced` is on.
--
--   weekly_exhausted   the week's total is spent; opens at the reset, or at the next cycle after it when
--                      the cycle is spent too
--   buffer_exhausted   this cycle's proposals are spent and the week still has some; opens at the next cycle
--
-- SQLSTATE 23514, MESSAGE `<reason>: <sentence>`, DETAIL one JSON object the app answers from
-- (`ProposalLimitDetailSchema`, packages/types/finance/allowance.ts). Raises nothing when a unit can be
-- spent after all. Internal: no client role executes it (00002510).
CREATE OR REPLACE FUNCTION finance.fn_refuse_proposal(p_subject_type text, p_subject_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = finance, security, public
AS $$
DECLARE
    v_row finance.allowance_periods%ROWTYPE;
    v_window integer;
    v_drip integer;
    v_next timestamptz;
    v_reason text;
    v_retry timestamptz;
    v_sentence text;
BEGIN
    v_row := finance.fn_current_allowance (p_subject_type, p_subject_id, 'weekly_proposals');
    SELECT (p.value #>> '{}')::integer INTO v_window
    FROM security.platform_params p WHERE p.key = 'proposal_buffer_window_hours';
    v_window := COALESCE(v_window, 10);
    v_drip := COALESCE(finance.fn_effective_limit (p_subject_type, p_subject_id, 'proposal_buffer_per_10h'), 0);
    IF v_row.buffer_units < v_row.buffer_cap THEN
        v_next := v_row.buffer_refreshed_at + make_interval(hours => v_window);
    END IF;

    IF v_row.consumed_units >= v_row.granted_units THEN
        v_reason := 'weekly_exhausted';
        v_retry := CASE WHEN v_row.buffer_cap > 0 AND v_row.buffer_units <= 0
                        THEN GREATEST(v_row.period_end, v_next) ELSE v_row.period_end END;
        v_sentence := format('All %s of this week''s proposals are used. The next can be sent from %s UTC.',
            v_row.granted_units, to_char(v_retry AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'));
    ELSIF v_row.buffer_cap > 0 AND v_row.buffer_units <= 0 THEN
        v_reason := 'buffer_exhausted';
        v_retry := v_next;
        v_sentence := format('Only %s proposals can be sent every %s hours. The next cycle opens at %s UTC.',
            v_drip, v_window, to_char(v_retry AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'));
    ELSE
        RETURN;
    END IF;

    RAISE EXCEPTION USING ERRCODE = 'check_violation',
        MESSAGE = v_reason || ': ' || v_sentence,
        DETAIL = jsonb_build_object(
            'block_reason', v_reason,
            'retry_at', v_retry,
            'weekly_granted', v_row.granted_units,
            'weekly_consumed', v_row.consumed_units,
            'weekly_resets_at', v_row.period_end,
            'buffer_units', v_row.buffer_units,
            'buffer_cap', v_row.buffer_cap,
            'buffer_drip', v_drip,
            'buffer_window_hours', v_window,
            'next_buffer_refill_at', v_next,
            'server_now', now()
        )::text;
END;
$$;

-- Return units to the current period (a withdrawn proposal should not cost the week's allowance).
CREATE OR REPLACE FUNCTION finance.fn_refund_allowance(
    p_subject_type text,
    p_subject_id uuid,
    p_units integer DEFAULT 1,
    p_key finance.entitlement_key DEFAULT 'weekly_proposals',
    p_reason text DEFAULT 'withdrawn',
    p_ref_table text DEFAULT NULL,
    p_ref_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = finance, public
AS $$
DECLARE
    v_row finance.allowance_periods%ROWTYPE;
BEGIN
    v_row := finance.fn_current_allowance (p_subject_type, p_subject_id, p_key);

    UPDATE finance.allowance_periods a
    SET consumed_units = GREATEST(a.consumed_units - p_units, 0)
    WHERE a.id = v_row.id;

    INSERT INTO finance.allowance_ledger (period_id, subject_type, subject_id, entitlement_key, units, reason, ref_table, ref_id)
    VALUES (v_row.id, p_subject_type, p_subject_id, p_key, -p_units, p_reason, p_ref_table, p_ref_id);

    RETURN true;
END;
$$;

-- The CALLER's proposal allowance — the one door the app reads it through.
--
-- The subject is derived, never accepted: the signed-in user, or a team the caller is an active member
-- of. That is why `fn_current_allowance` itself stays service-role only — it takes any subject id. Opening
-- the week and paying out the lazy drip are writes, so this is VOLATILE, and reading it is also what keeps
-- the buffer current. Everything the meter, the countdown and the pre-flight gate need comes back in one
-- object: the period, the drip dials, the plan, the earned rung, the enforcement switch, and — for a team —
-- its lifecycle status, the active head-count and whether the caller may bind the team to work
-- (`bind_seat`). It is a report: `projects.fn_assert_team_can_apply` is what refuses.
CREATE OR REPLACE FUNCTION finance.get_proposal_allowance(p_team_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = finance, org, security, public
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_subject_type text;
    v_subject_id uuid;
    v_row finance.allowance_periods%ROWTYPE;
    v_window integer;
    v_enforced boolean;
    v_plan finance.plans%ROWTYPE;
    v_members integer;
    v_can_bind boolean;
    v_team_status text;
    v_up_code text;
    v_up_label text;
    v_up_weekly integer;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to see your proposal allowance.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_team_id IS NULL THEN
        v_subject_type := 'user';
        v_subject_id := v_actor;
    ELSE
        IF NOT org.is_active_team_member (p_team_id) THEN
            RAISE EXCEPTION 'You are not an active member of that team.' USING ERRCODE = 'insufficient_privilege';
        END IF;
        v_subject_type := 'team';
        v_subject_id := p_team_id;
        SELECT count(*)::integer INTO v_members
        FROM org.team_members m
        WHERE m.team_id = p_team_id AND m.status = 'active';
        v_can_bind := org.is_team_lead (p_team_id);
        SELECT t.status INTO v_team_status FROM org.teams t WHERE t.id = p_team_id;
    END IF;

    v_row := finance.fn_current_allowance (v_subject_type, v_subject_id, 'weekly_proposals');

    SELECT (value #>> '{}')::integer INTO v_window
    FROM security.platform_params WHERE key = 'proposal_buffer_window_hours';
    SELECT (value #>> '{}')::boolean INTO v_enforced
    FROM security.platform_params WHERE key = 'proposal_allowance_enforced';
    SELECT * INTO v_plan FROM finance.plans p
    WHERE p.id = finance.fn_active_plan (v_subject_type, v_subject_id);

    -- What upgrading would give — the same audience's public Pro plan, its weekly base and its code —
    -- so the "upgrade for N a week" offer reads the catalogue rather than repeating a number, and its
    -- link names the plan it offers (`/pricing?target=<code>`, SBP S5). Free tiers only.
    IF v_plan.tier = 'free' THEN
        SELECT p.code, p.label, e.limit_value INTO v_up_code, v_up_label, v_up_weekly
        FROM finance.plans p
        JOIN finance.plan_entitlements e ON e.plan_id = p.id AND e.entitlement_key = 'weekly_proposals'
        WHERE p.audience = v_plan.audience AND p.tier = 'pro' AND p.is_public
        ORDER BY p.sort_order
        LIMIT 1;
    END IF;

    RETURN jsonb_build_object(
        'subject_type', v_subject_type,
        'subject_id', v_subject_id,
        'period_start', v_row.period_start,
        'period_end', v_row.period_end,
        'granted_units', v_row.granted_units,
        'consumed_units', v_row.consumed_units,
        'base_units', v_row.base_units,
        'standing_bonus_units', v_row.standing_bonus_units,
        'buffer_units', v_row.buffer_units,
        'buffer_cap', v_row.buffer_cap,
        'buffer_refreshed_at', v_row.buffer_refreshed_at,
        'buffer_window_hours', COALESCE(v_window, 10),
        'buffer_drip', COALESCE(finance.fn_effective_limit (v_subject_type, v_subject_id, 'proposal_buffer_per_10h'), 0),
        'plan_code', v_plan.code,
        'plan_label', v_plan.label,
        'plan_tier', v_plan.tier,
        'plan_audience', v_plan.audience,
        'upgrade_plan_code', v_up_code,
        'upgrade_plan_label', v_up_label,
        'upgrade_weekly_units', v_up_weekly,
        'standing_level', finance.fn_subject_standing_level (v_subject_type, v_subject_id),
        'enforced', COALESCE(v_enforced, false),
        'team_status', v_team_status,
        'team_member_count', v_members,
        'can_bind_seat', v_can_bind,
        'server_now', now()
    );
END;
$$;

-- Record a proposal the app's pre-flight gate refused.
--
-- The gate refuses BEFORE `apply_to_project` inserts, so the metering trigger never runs and its
-- `entitlement.denied` row is never written — the denial funnel (the upgrade signal) would go dark while
-- enforcement is on. This writes it instead, for the caller's own subject only. It is also called when the
-- trigger itself refused, because that refusal rolled its own row back. While enforcement is off nothing
-- is refused and the trigger records the over-cap attempt, so a denial is never counted twice.
CREATE OR REPLACE FUNCTION finance.record_proposal_denial(
    p_reason text,
    p_team_id uuid DEFAULT NULL,
    p_project text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = finance, org, analytics, public
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_project uuid;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Sign in to apply to a project.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF p_reason NOT IN ('weekly_exhausted', 'buffer_exhausted', 'team_too_small', 'team_not_active', 'missing_permission') THEN
        RAISE EXCEPTION 'Unknown proposal denial reason %.', p_reason USING ERRCODE = '22023';
    END IF;
    IF p_team_id IS NOT NULL AND NOT org.is_active_team_member (p_team_id) THEN
        RAISE EXCEPTION 'You are not an active member of that team.' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_project IS NOT NULL THEN
        SELECT p.id INTO v_project FROM projects.projects p
        WHERE p.slug = p_project OR p.id::text = p_project;
    END IF;

    PERFORM analytics.fn_emit (
        'entitlement.denied',
        CASE WHEN p_team_id IS NULL THEN 'user' ELSE 'team' END::analytics.subject_kind,
        COALESCE(p_team_id, v_actor),
        jsonb_build_object('key', 'weekly_proposals', 'attempted', 1, 'reason', p_reason, 'gate', 'preflight'),
        1, v_project, 'allowance'
    );
END;
$$;

-- #endregion

-- #region 6. Footprint usage — live counts against the marketplace-footprint caps
-- Live public postings held by a subject. Drafts are NEVER counted: unlimited private drafting is the
-- baseline promise (the "Figma model" — you are never charged to think).
CREATE OR REPLACE FUNCTION finance.fn_footprint_usage(
    p_subject_type text,
    p_subject_id uuid,
    p_key finance.entitlement_key
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = finance, projects, org, public
AS $$
DECLARE
    v_count integer := 0;
BEGIN
    IF p_key IN ('active_public_projects', 'business_public_projects', 'team_public_projects') THEN
        SELECT count(*) INTO v_count
        FROM projects.projects p
        WHERE p.status IN ('active'::project_status, 'on_hold'::project_status)
          AND p.visibility = 'public'::visibility
          AND (
              (p_subject_type = 'business' AND p.client_business_id = p_subject_id)
              OR (p_subject_type IN ('user', 'freelancer') AND p.owner_user_id = p_subject_id AND p.client_business_id IS NULL)
          );

    -- An ARCHIVED entity no longer occupies a slot: org.create_workspace's refusal tells an owner at
    -- their limit to "archive one or upgrade", which is only true if archiving frees one.
    ELSIF p_key = 'teams_owned' THEN
        SELECT count(*) INTO v_count FROM org.teams t
         WHERE t.owner_user_id = p_subject_id AND t.status <> 'archived';

    ELSIF p_key = 'businesses_owned' THEN
        SELECT count(*) INTO v_count FROM org.business_profiles b
         WHERE b.owner_user_id = p_subject_id AND b.status <> 'archived';

    ELSIF p_key = 'team_seats' THEN
        SELECT count(*) INTO v_count FROM org.team_members m
        WHERE m.team_id = p_subject_id AND m.status = 'active';

    ELSIF p_key = 'enterprise_seats' THEN
        SELECT count(*) INTO v_count FROM org.enterprise_members m
        WHERE m.enterprise_id = p_subject_id AND m.status = 'active';

    -- A business's managers (Decision #230 (b)): every active member but the owner who sits as an
    -- admin or whose EFFECTIVE capabilities hold `manage_projects` — a per-member grant counts, or the
    -- override would be a way round the cap — plus the pending, unexpired invitations that offer such a
    -- role, so an over-invite cannot have its acceptances refused (the team seat rule).
    ELSIF p_key = 'business_managers' THEN
        SELECT count(*) INTO v_count FROM org.business_members m
        WHERE m.business_id = p_subject_id AND m.status = 'active'
          AND org.fn_business_member_is_manager(p_subject_id, m.user_id);
        v_count := v_count + (
            SELECT count(*) FROM org.org_invitations i
            WHERE i.business_id = p_subject_id AND i.status = 'pending'
              AND (i.expires_at IS NULL OR i.expires_at > now())
              AND org.fn_business_role_is_manager(p_subject_id, i.business_role_id));

    ELSIF p_key = 'enterprise_businesses' THEN
        -- Businesses are not yet FK-linked to an enterprise (Phase 2); counted as 0 until they are.
        v_count := 0;

    ELSIF p_key = 'storage_megabytes' THEN
        -- Stored bytes, read from the materialised rollup rather than summed from files.items: this
        -- function is called on the upload path and a live sum over a growing library is exactly the
        -- cost that only appears once a tenant succeeds. files.fn_recompute_usage keeps it true.
        --
        -- UNITS: the rollup is BYTES (bigint, the honest unit for a byte total) and this function
        -- returns `integer` MEBIBYTES, because that is the unit the whole entitlement ladder is
        -- denominated in — 25 GB expressed in bytes is 26,843,545,600 and overflows int4. Integer
        -- division floors, so a subject is never reported as having consumed a MiB they have not.
        SELECT COALESCE((u.bytes_used / 1048576)::integer, 0) INTO v_count
        FROM files.storage_usage u
        WHERE u.owner_type = (
                CASE p_subject_type
                    WHEN 'freelancer' THEN 'user'
                    ELSE p_subject_type
                END
            )::files.owner_kind
          AND u.owner_id = p_subject_id;

    -- `published_listings` intentionally returns 0: the catalogue.* listing tables are deferred
    -- (Decision #53 keeps /catalogue on fixtures). The cap RESOLVES today via fn_effective_limit;
    -- its live usage count lands with those tables.
    END IF;

    RETURN COALESCE(v_count, 0);
END;
$$;

-- Headroom left, or NULL when the entitlement is unlimited.
CREATE OR REPLACE FUNCTION finance.fn_footprint_remaining(
    p_subject_type text,
    p_subject_id uuid,
    p_key finance.entitlement_key
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = finance, public
AS $$
DECLARE
    v_limit integer;
BEGIN
    v_limit := finance.fn_effective_limit (p_subject_type, p_subject_id, p_key);
    IF v_limit IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN GREATEST(v_limit - finance.fn_footprint_usage (p_subject_type, p_subject_id, p_key), 0);
END;
$$;
-- #endregion

-- #region 7. Business plan gates — behind one switch (Decision #230 (e)), seeded OFF for UAT (#472)
-- Business Pro's paid acts — monthly invoicing (`intervaled_invoicing`), per-member ceilings and an
-- approval threshold (`pooled_wallet_full`) and managers past the free plan's (`business_managers`) —
-- are refused without the entitlement, `PK402` with MESSAGE `entitlement: <key>: <reason>` and the key
-- again in HINT. One `security.platform_params` switch, `business_plan_gates_enforced`, decides
-- whether they refuse at all, set per environment. It is SEEDED FALSE for UAT (Decision #472):
-- nothing can be bought until SBP S4, which switches it back on in the change that makes a plan
-- buyable. It is not one of the fail-open family (`proposal_allowance_enforced`,
-- `footprint_caps_enforced`, `storage_quota_enforced`): a missing row reads as on. The split
-- templates are not behind it and are always enforced (`finance.save_split_rule`).
--
-- The Dev Context Switcher's `businessPlanGates` axis reaches these functions as the request header
-- `x-pj-dev-plan-gates` (PostgREST's `request.headers`), which the app sends only in development. It
-- can only make a gate STRICTER — `enforced` turns the gates on where the environment has them off,
-- `free` also resolves the business as on Business Free — so honouring it from any caller grants
-- nothing: a client who sends it only refuses itself.

-- The development simulation the request carries: 'enforced', 'free', or NULL for none.
CREATE OR REPLACE FUNCTION finance.fn_dev_plan_gates()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT CASE lower(COALESCE(
               (NULLIF(pg_catalog.current_setting('request.headers', true), '')::json) ->> 'x-pj-dev-plan-gates',
               ''))
        WHEN 'enforced' THEN 'enforced'
        WHEN 'free' THEN 'free'
    END;
$$;

-- Do the business plan gates refuse here? The switch (absent = on), or a development simulation.
CREATE OR REPLACE FUNCTION finance.fn_business_plan_gates_enforced()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT finance.fn_dev_plan_gates() IS NOT NULL
        OR COALESCE(
               (SELECT (p.value #>> '{}')::boolean FROM security.platform_params p
                 WHERE p.key = 'business_plan_gates_enforced'),
               true);
$$;

-- The business's ceiling for a limit-kind gate (NULL = unlimited): its live plan's, or Business Free's
-- under the `free` simulation (grants ignored — the simulation is of the bare free plan).
CREATE OR REPLACE FUNCTION finance.fn_business_gate_limit(p_business uuid, p_key finance.entitlement_key)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ent finance.plan_entitlements%ROWTYPE;
BEGIN
    IF finance.fn_dev_plan_gates() IS DISTINCT FROM 'free' THEN
        RETURN finance.fn_effective_limit('business', p_business, p_key);
    END IF;
    SELECT e.* INTO v_ent
      FROM finance.plan_entitlements e
      JOIN finance.plans p ON p.id = e.plan_id
     WHERE p.audience = 'business'::finance.plan_audience AND p.is_default AND e.entitlement_key = p_key
     LIMIT 1;
    IF NOT FOUND THEN
        RETURN 0;
    END IF;
    RETURN CASE WHEN v_ent.is_unlimited THEN NULL ELSE COALESCE(v_ent.limit_value, 0) END;
END;
$$;

-- The business's answer for a flag-kind gate: its live plan's (and grants), or Business Free's under
-- the `free` simulation.
CREATE OR REPLACE FUNCTION finance.fn_business_gate_flag(p_business uuid, p_key finance.entitlement_key)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN finance.fn_dev_plan_gates() IS DISTINCT FROM 'free'
            THEN finance.fn_has_entitlement('business', p_business, p_key)
        ELSE COALESCE(
            (SELECT e.flag_value
               FROM finance.plan_entitlements e
               JOIN finance.plans p ON p.id = e.plan_id
              WHERE p.audience = 'business'::finance.plan_audience AND p.is_default
                AND e.entitlement_key = p_key
              LIMIT 1),
            false)
    END;
$$;

-- Refuse a paid act a business's plan does not include. A flag gate (`intervaled_invoicing`,
-- `pooled_wallet_full`) refuses outright; `business_managers` refuses when the managers counted
-- (finance.fn_footprint_usage, invitations included) plus `p_extra` would pass the ceiling. A no-op
-- while the switch is off.
CREATE OR REPLACE FUNCTION finance.fn_assert_business_entitlement(
    p_business uuid,
    p_key finance.entitlement_key,
    p_extra integer DEFAULT 0
)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_limit integer;
BEGIN
    IF NOT finance.fn_business_plan_gates_enforced() THEN
        RETURN;
    END IF;
    IF p_key = 'business_managers' THEN
        v_limit := finance.fn_business_gate_limit(p_business, p_key);
        IF v_limit IS NULL
           OR finance.fn_footprint_usage('business', p_business, p_key) + COALESCE(p_extra, 0) <= v_limit THEN
            RETURN;
        END IF;
        RAISE EXCEPTION USING ERRCODE = 'PK402', HINT = 'business_managers',
            MESSAGE = 'entitlement: business_managers: this business''s plan allows ' || v_limit
                || CASE WHEN v_limit = 1 THEN ' manager' ELSE ' managers' END
                || ' (admins and roles that manage projects), and they are all taken or offered — upgrade to Business Pro for more';
    END IF;
    IF finance.fn_business_gate_flag(p_business, p_key) THEN
        RETURN;
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'PK402', HINT = p_key::text,
        MESSAGE = 'entitlement: ' || p_key::text || ': ' || CASE p_key
            WHEN 'intervaled_invoicing' THEN 'monthly invoicing is part of Business Pro — upgrade the business to settle on a monthly statement'
            WHEN 'pooled_wallet_full' THEN 'spending limits and an approval threshold are part of Business Pro — upgrade the business to set them'
            ELSE 'this is part of Business Pro — upgrade the business to use it'
        END;
END;
$$;
-- #endregion

-- #region 8. The public plan catalogue — a guest's one read of the price list (SBP S1, audit L13)
-- Every public plan, audience then sort_order, each with its active prices (one per billing interval,
-- monthly then annual: SBP S2) and its entitlements: what `/pricing` draws
-- (`PublicPlanCatalogueSchema`, @projective/types/finance). It is a catalogue and nothing more — no
-- plan id, no Stripe Price, and nothing about a subscription, a grant or a subject. A definer, so
-- `anon` reads it with no table grant on finance.plans, finance.plan_prices or
-- finance.plan_entitlements, whose RLS reads stay `TO authenticated`; EXECUTE goes to anon and
-- authenticated in 00002510. Prices are GBP minor units, never converted here; a price row with a
-- NULL `price_cents`, or no row for an interval, means that interval is not offered.
CREATE OR REPLACE FUNCTION finance.get_public_plan_catalogue()
RETURNS pg_catalog.jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
                'code', p.code,
                'label', p.label,
                'audience', p.audience,
                'tier', p.tier,
                'price_cents', p.price_cents,
                'currency', p.currency,
                'billing_interval', p.billing_interval,
                'is_custom_priced', p.is_custom_priced,
                'per_seat_cents', p.per_seat_cents,
                'included_seats', p.included_seats,
                'pricing_note', p.pricing_note,
                'prices', COALESCE(
                    (SELECT pg_catalog.jsonb_agg(
                                pg_catalog.jsonb_build_object(
                                    'billing_interval', pp.billing_interval,
                                    'price_cents', pp.price_cents,
                                    'currency', pp.currency)
                                ORDER BY pp.billing_interval)
                       FROM finance.plan_prices pp
                      WHERE pp.plan_id = p.id AND pp.is_active),
                    '[]'::pg_catalog.jsonb),
                'entitlements', COALESCE(
                    (SELECT pg_catalog.jsonb_agg(
                                pg_catalog.jsonb_build_object(
                                    'entitlement_key', e.entitlement_key,
                                    'kind', e.kind,
                                    'limit_value', e.limit_value,
                                    'is_unlimited', e.is_unlimited,
                                    'flag_value', e.flag_value,
                                    'scaling', e.scaling,
                                    'multiplier_bp', e.multiplier_bp)
                                ORDER BY e.entitlement_key)
                       FROM finance.plan_entitlements e
                      WHERE e.plan_id = p.id),
                    '[]'::pg_catalog.jsonb))
            ORDER BY p.audience, p.sort_order, p.code),
        '[]'::pg_catalog.jsonb)
      FROM finance.plans p
     WHERE p.is_public;
$$;
-- #endregion
