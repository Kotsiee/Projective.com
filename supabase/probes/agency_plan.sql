-- =============================================================================================
-- Probe: the Agency tier, annual prices and the re-seeded plan dials (audits/subscriptions.md L3, L4,
-- L5, §1.3, M2, M3, §2.2; Decision #252 rulings S1–S4 and the 2026-11-27 storage ruling;
-- build-prompts/subscriptions.md S2).
--
--   1. The catalogue rows: nine plans; `team_agency` "Agency" (audience team, tier enterprise) and
--      the paid `enterprise` plan share one price — £89 a month, 15 seats included, then £6.00 a
--      seat — and Pro Team (10 + £3.50), Business Pro (£39, 10 managers + £4.00) and Individual
--      Pro (£12.99) carry the ruled figures. A plan names `included_seats` exactly when it names
--      `per_seat_cents`.
--   2. On an agency team: `team_seats` resolves NULL (unlimited, every seat past 15 billed),
--      `weekly_proposals` is finite (300 + the rung bonus, never seat-scaled), the buffer drips
--      18 per 10 h, storage is 2 000 GiB, audit retention 730 days, public projects unlimited,
--      `custom_treasury_export` and every Pro Team entitlement are held, and
--      `fn_effective_limit(… 'discovery_boost')` is 0 — the plan names no such row, so ranking
--      stays unpurchasable (Decision #178 (a), #454).
--   3. Enterprise storage is 2 048 000 MiB, finite (the seeded `is_unlimited` row is gone); the
--      seat-priced plans (Pro Team, Business Pro, Agency, Enterprise) never cap their seat count,
--      and the free plans keep theirs (Team Free 3, Business Free 2).
--   4. `finance.plan_prices`: RLS on, authenticated may read and anon may not; one active monthly
--      row per plan equal to `finance.plans.price_cents` (the parity this probe holds, since no
--      trigger writes either); annual rows only where ruled (Individual Pro £99, Pro Team £280,
--      Business Pro £380); one active row per plan and interval; no `custom` interval.
--   5. `finance.get_public_plan_catalogue()` carries each plan's `included_seats` and its active
--      `prices[]` (billing_interval, price_cents, currency), monthly then annual, and never an
--      inactive price.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/agency_plan.sql
--
-- Fixture (seeded data): one active team with no subscription row (put on Agency for the run), and
-- the seeded Atelier Nova team on Pro Team. A clean run prints only PASS notices.
-- =============================================================================================

\set ON_ERROR_STOP on

BEGIN;

-- #region Helpers
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;

CREATE FUNCTION pg_temp.plan(p_code text) RETURNS finance.plans LANGUAGE sql AS $$
    SELECT * FROM finance.plans WHERE code = p_code;
$$;

-- One entitlement row of a plan, or NULL when the plan names no such key.
CREATE FUNCTION pg_temp.ent(p_code text, p_key text) RETURNS finance.plan_entitlements LANGUAGE sql AS $$
    SELECT e.* FROM finance.plan_entitlements e JOIN finance.plans p ON p.id = e.plan_id
     WHERE p.code = p_code AND e.entitlement_key::text = p_key;
$$;

CREATE FUNCTION pg_temp.check(p_label text, p_ok boolean, p_detail text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL % — %', p_label, p_detail;
    END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

-- Does the seat cap refuse p_extra more seats on the team? (org.fn_assert_seat raises 55000.)
CREATE FUNCTION pg_temp.seat_refused(p_team uuid, p_extra integer) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    PERFORM org.fn_assert_seat('team', p_team, p_extra);
    RETURN false;
EXCEPTION WHEN SQLSTATE '55000' THEN
    RETURN true;
END $$;
-- #endregion

-- #region 1. The catalogue rows
DO $$
DECLARE
    v_agency finance.plans;
    v_ent finance.plans;
    v_pro finance.plans;
    v_team_pro finance.plans;
    v_biz_pro finance.plans;
BEGIN
    v_agency := pg_temp.plan('team_agency');
    PERFORM pg_temp.check('1a team_agency is seeded', v_agency.id IS NOT NULL, 'no team_agency plan');
    PERFORM pg_temp.check('1b Agency is a public team plan of the enterprise tier, labelled "Agency", after Pro Team',
        v_agency.label = 'Agency' AND v_agency.audience = 'team' AND v_agency.tier = 'enterprise'
            AND v_agency.is_public AND NOT v_agency.is_default
            AND v_agency.sort_order > (pg_temp.plan('team_pro')).sort_order,
        format('label %s, audience %s, tier %s, public %s, default %s, sort %s',
            v_agency.label, v_agency.audience, v_agency.tier, v_agency.is_public, v_agency.is_default, v_agency.sort_order));
    PERFORM pg_temp.check('1c Agency is £89 a month, 15 seats included, then £6.00 a seat, GBP, not custom-priced',
        v_agency.price_cents = 8900 AND v_agency.included_seats = 15 AND v_agency.per_seat_cents = 600
            AND v_agency.currency = 'GBP' AND v_agency.billing_interval = 'monthly' AND NOT v_agency.is_custom_priced,
        format('%s %s %s, included %s, per seat %s, custom %s', v_agency.price_cents, v_agency.currency,
            v_agency.billing_interval, v_agency.included_seats, v_agency.per_seat_cents, v_agency.is_custom_priced));

    v_ent := pg_temp.plan('enterprise');
    PERFORM pg_temp.check('1d Enterprise carries Agency''s price and seats (two plans, one price)',
        v_ent.price_cents = v_agency.price_cents AND v_ent.included_seats = v_agency.included_seats
            AND v_ent.per_seat_cents = v_agency.per_seat_cents AND v_ent.currency = 'GBP'
            AND v_ent.billing_interval = 'monthly' AND NOT v_ent.is_custom_priced,
        format('%s %s, included %s, per seat %s, custom %s', v_ent.price_cents, v_ent.billing_interval,
            v_ent.included_seats, v_ent.per_seat_cents, v_ent.is_custom_priced));

    v_pro := pg_temp.plan('individual_pro');
    v_team_pro := pg_temp.plan('team_pro');
    v_biz_pro := pg_temp.plan('business_pro');
    PERFORM pg_temp.check('1e Individual Pro £12.99; Pro Team £29 with 10 seats + £3.50; Business Pro £39 with 10 managers + £4.00',
        v_pro.price_cents = 1299 AND v_pro.included_seats IS NULL AND v_pro.per_seat_cents IS NULL
            AND v_team_pro.price_cents = 2900 AND v_team_pro.included_seats = 10 AND v_team_pro.per_seat_cents = 350
            AND v_biz_pro.price_cents = 3900 AND v_biz_pro.included_seats = 10 AND v_biz_pro.per_seat_cents = 400,
        format('pro %s; team_pro %s/%s/%s; business_pro %s/%s/%s', v_pro.price_cents,
            v_team_pro.price_cents, v_team_pro.included_seats, v_team_pro.per_seat_cents,
            v_biz_pro.price_cents, v_biz_pro.included_seats, v_biz_pro.per_seat_cents));

    PERFORM pg_temp.check('1f nine plans are seeded, every one GBP and priced (a free plan at 0)',
        (SELECT count(*) FROM finance.plans) = 9
            AND NOT EXISTS (SELECT 1 FROM finance.plans WHERE currency <> 'GBP' OR price_cents IS NULL),
        format('%s plans; unpriced or non-GBP: %s', (SELECT count(*) FROM finance.plans),
            (SELECT string_agg(code, ', ') FROM finance.plans WHERE currency <> 'GBP' OR price_cents IS NULL)));
    PERFORM pg_temp.check('1g a plan names included_seats exactly when it names per_seat_cents',
        NOT EXISTS (SELECT 1 FROM finance.plans WHERE (included_seats IS NULL) <> (per_seat_cents IS NULL)),
        (SELECT string_agg(code, ', ') FROM finance.plans WHERE (included_seats IS NULL) <> (per_seat_cents IS NULL)));

    BEGIN
        INSERT INTO finance.plans (code, label, audience, tier, price_cents, per_seat_cents, sort_order)
        VALUES ('probe_seat_half', 'Probe', 'team', 'pro', 100, 100, -1);
        RAISE EXCEPTION 'FAIL 1h a plan with a seat price and no included seats was stored';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'PASS 1h a seat price without its included seats is refused (check_violation)';
    END;
END $$;
-- #endregion

-- #region Fixture
DO $$
DECLARE
    v_team uuid;
    v_pro_team uuid;
BEGIN
    SELECT t.id INTO v_team FROM org.teams t
     WHERE t.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM finance.subscriptions s WHERE s.subject_type = 'team' AND s.subject_id = t.id)
     ORDER BY t.slug LIMIT 1;
    SELECT s.subject_id INTO v_pro_team FROM finance.subscriptions s JOIN finance.plans p ON p.id = s.plan_id
     WHERE s.subject_type = 'team' AND p.code = 'team_pro' AND s.state = 'active'
     ORDER BY s.created_at LIMIT 1;
    IF v_team IS NULL OR v_pro_team IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture (an unsubscribed active team %, a Pro Team %) — npm run db:reset', v_team, v_pro_team;
    END IF;
    INSERT INTO probe_ids VALUES ('T', v_team), ('PT', v_pro_team);
    INSERT INTO finance.subscriptions (profile_id, subject_type, subject_id, plan_id, state, billing_interval,
                                       current_period_start, current_period_end, price_cents, currency)
    VALUES (v_team, 'team', v_team, (pg_temp.plan('team_agency')).id, 'active', 'monthly',
            now() - interval '1 day', now() + interval '29 days', 8900, 'GBP');
    IF finance.fn_active_plan('team', v_team) IS DISTINCT FROM (pg_temp.plan('team_agency')).id THEN
        RAISE EXCEPTION 'FAIL the fixture team does not hold Agency';
    END IF;
    RAISE NOTICE 'fixture: team % on Agency, team % on Pro Team', v_team, v_pro_team;
END $$;
-- #endregion

-- #region 2. An agency team's effective entitlements
DO $$
DECLARE
    v_team uuid := pg_temp.id('T');
    v_weekly integer := finance.fn_effective_limit('team', v_team, 'weekly_proposals');
    v_row finance.plan_entitlements := pg_temp.ent('team_agency', 'weekly_proposals');
    v_missing text;
BEGIN
    PERFORM pg_temp.check('2a team_seats resolves NULL (unlimited) on an agency team',
        finance.fn_effective_limit('team', v_team, 'team_seats') IS NULL,
        format('team_seats = %s', finance.fn_effective_limit('team', v_team, 'team_seats')));
    PERFORM pg_temp.check('2b the seat cap never refuses an agency seat',
        NOT pg_temp.seat_refused(v_team, 1000), 'fn_assert_seat refused 1000 more seats');
    PERFORM pg_temp.check('2c weekly_proposals is finite: 300 + the rung bonus, never unlimited, never seat-scaled',
        v_weekly IS NOT NULL AND v_weekly >= 300
            AND v_weekly <= 300 + (SELECT max(l.proposal_bonus) FROM org.standing_levels l)
            AND v_row.limit_value = 300 AND NOT v_row.is_unlimited AND v_row.scaling = 'standing_bonus',
        format('effective %s; row %s unlimited %s scaling %s', v_weekly, v_row.limit_value, v_row.is_unlimited, v_row.scaling));
    PERFORM pg_temp.check('2d the buffer drips 18 every 10 hours',
        finance.fn_effective_limit('team', v_team, 'proposal_buffer_per_10h') = 18,
        format('proposal_buffer_per_10h = %s', finance.fn_effective_limit('team', v_team, 'proposal_buffer_per_10h')));
    PERFORM pg_temp.check('2e storage is 2 000 GiB (2 048 000 MiB), finite',
        finance.fn_effective_limit('team', v_team, 'storage_megabytes') = 2048000
            AND NOT (pg_temp.ent('team_agency', 'storage_megabytes')).is_unlimited,
        format('storage_megabytes = %s', finance.fn_effective_limit('team', v_team, 'storage_megabytes')));
    PERFORM pg_temp.check('2f public projects are unlimited and audit retention is 730 days',
        finance.fn_effective_limit('team', v_team, 'team_public_projects') IS NULL
            AND finance.fn_effective_limit('team', v_team, 'audit_log_retention_days') = 730,
        format('team_public_projects %s, audit_log_retention_days %s',
            finance.fn_effective_limit('team', v_team, 'team_public_projects'),
            finance.fn_effective_limit('team', v_team, 'audit_log_retention_days')));
    PERFORM pg_temp.check('2g custom_treasury_export, the three split templates, promoted placement and advanced analytics are held',
        finance.fn_has_entitlement('team', v_team, 'custom_treasury_export')
            AND finance.fn_has_entitlement('team', v_team, 'split_template_co_op')
            AND finance.fn_has_entitlement('team', v_team, 'split_template_finders_fee')
            AND finance.fn_has_entitlement('team', v_team, 'split_template_benevolent_dictator')
            AND finance.fn_has_entitlement('team', v_team, 'promoted_placement')
            AND finance.fn_has_entitlement('team', v_team, 'advanced_analytics'),
        'a ruled Agency flag is not held');
    PERFORM pg_temp.check('2h discovery_boost: no Agency row, and fn_effective_limit is 0 (ranking is never bought)',
        (pg_temp.ent('team_agency', 'discovery_boost')).id IS NULL
            AND finance.fn_effective_limit('team', v_team, 'discovery_boost') = 0
            AND NOT finance.fn_has_entitlement('team', v_team, 'discovery_boost'),
        format('row %s, effective %s', (pg_temp.ent('team_agency', 'discovery_boost')).id,
            finance.fn_effective_limit('team', v_team, 'discovery_boost')));

    SELECT string_agg(e.entitlement_key::text, ', ') INTO v_missing
      FROM finance.plan_entitlements e
     WHERE e.plan_id = (pg_temp.plan('team_pro')).id
       AND NOT EXISTS (SELECT 1 FROM finance.plan_entitlements a
                        WHERE a.plan_id = (pg_temp.plan('team_agency')).id AND a.entitlement_key = e.entitlement_key);
    PERFORM pg_temp.check('2i Agency carries every Pro Team entitlement', v_missing IS NULL, 'missing: ' || v_missing);
    PERFORM pg_temp.check('2j no capacity or Planned lever is sold on Agency (no capacity key exists; no api_access, dedicated_support or negotiated_platform_fee row)',
        (pg_temp.ent('team_agency', 'api_access')).id IS NULL
            AND (pg_temp.ent('team_agency', 'dedicated_support')).id IS NULL
            AND (pg_temp.ent('team_agency', 'negotiated_platform_fee')).id IS NULL
            AND NOT EXISTS (SELECT 1 FROM unnest(enum_range(NULL::finance.entitlement_key)) k
                             WHERE k::text ~ '(capacity|concurren|standing)'),
        'Agency names a lever it must not');
END $$;
-- #endregion

-- #region 3. Enterprise storage and the seat ladder
DO $$
BEGIN
    PERFORM pg_temp.check('3a Enterprise storage is 2 048 000 MiB, finite (no plan stores unlimited bytes)',
        (pg_temp.ent('enterprise', 'storage_megabytes')).limit_value = 2048000
            AND NOT (pg_temp.ent('enterprise', 'storage_megabytes')).is_unlimited
            AND NOT EXISTS (SELECT 1 FROM finance.plan_entitlements WHERE entitlement_key = 'storage_megabytes' AND is_unlimited),
        format('enterprise storage %s unlimited %s', (pg_temp.ent('enterprise', 'storage_megabytes')).limit_value,
            (pg_temp.ent('enterprise', 'storage_megabytes')).is_unlimited));
    PERFORM pg_temp.check('3b a seat-priced plan never caps its seat count (team_pro, team_agency team_seats; business_pro business_managers; enterprise enterprise_seats)',
        (pg_temp.ent('team_pro', 'team_seats')).is_unlimited
            AND (pg_temp.ent('team_agency', 'team_seats')).is_unlimited
            AND (pg_temp.ent('business_pro', 'business_managers')).is_unlimited
            AND (pg_temp.ent('enterprise', 'enterprise_seats')).is_unlimited,
        'a seat-priced plan caps its seats');
    PERFORM pg_temp.check('3c the free plans keep their caps: Team Free 3 seats, Business Free 2 managers, Enterprise draft 3 seats',
        (pg_temp.ent('team_free', 'team_seats')).limit_value = 3 AND NOT (pg_temp.ent('team_free', 'team_seats')).is_unlimited
            AND (pg_temp.ent('business_free', 'business_managers')).limit_value = 2
            AND (pg_temp.ent('enterprise_free', 'enterprise_seats')).limit_value = 3,
        format('team_free %s, business_free %s, enterprise_free %s', (pg_temp.ent('team_free', 'team_seats')).limit_value,
            (pg_temp.ent('business_free', 'business_managers')).limit_value, (pg_temp.ent('enterprise_free', 'enterprise_seats')).limit_value));
    PERFORM pg_temp.check('3d Team Free draws on a 15/wk shared team pool, 2 a cycle; Pro Team on 45/wk, 5 a cycle (#772)',
        (pg_temp.ent('team_free', 'weekly_proposals')).limit_value = 15
            AND (pg_temp.ent('team_free', 'proposal_buffer_per_10h')).limit_value = 2
            AND (pg_temp.ent('team_pro', 'weekly_proposals')).limit_value = 45
            AND (pg_temp.ent('team_pro', 'proposal_buffer_per_10h')).limit_value = 5,
        format('team_free %s, team_pro %s', (pg_temp.ent('team_free', 'weekly_proposals')).limit_value,
            (pg_temp.ent('team_pro', 'weekly_proposals')).limit_value));
    PERFORM pg_temp.check('3e the seeded Pro Team resolves its seats NULL and is never refused a seat',
        finance.fn_effective_limit('team', pg_temp.id('PT'), 'team_seats') IS NULL
            AND NOT pg_temp.seat_refused(pg_temp.id('PT'), 1000),
        format('team_seats %s', finance.fn_effective_limit('team', pg_temp.id('PT'), 'team_seats')));
END $$;
-- #endregion

-- #region 4. finance.plan_prices
DO $$
DECLARE
    v_mismatch text;
    v_annual text;
BEGIN
    PERFORM pg_temp.check('4a plan_prices has RLS on, authenticated reads it and anon does not',
        (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'finance.plan_prices'::regclass)
            AND has_table_privilege('authenticated', 'finance.plan_prices', 'SELECT')
            AND NOT has_table_privilege('anon', 'finance.plan_prices', 'SELECT')
            AND NOT has_table_privilege('authenticated', 'finance.plan_prices', 'INSERT')
            AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'finance' AND tablename = 'plan_prices'
                         AND policyname = 'Read plan prices' AND cmd = 'SELECT' AND roles = '{authenticated}'),
        'RLS, grants or the read policy are not as ruled');

    SELECT string_agg(p.code || ' ' || COALESCE(p.price_cents::text, 'NULL') || ' vs ' || COALESCE(pp.price_cents::text, 'none'), '; ')
      INTO v_mismatch
      FROM finance.plans p
      LEFT JOIN finance.plan_prices pp ON pp.plan_id = p.id AND pp.billing_interval = 'monthly' AND pp.is_active
     WHERE pp.id IS NULL OR pp.price_cents IS DISTINCT FROM p.price_cents OR pp.currency <> p.currency;
    PERFORM pg_temp.check('4b every plan has one active monthly price equal to plans.price_cents',
        v_mismatch IS NULL, v_mismatch);

    SELECT string_agg(p.code || ' ' || pp.price_cents, ', ' ORDER BY p.code) INTO v_annual
      FROM finance.plan_prices pp JOIN finance.plans p ON p.id = pp.plan_id
     WHERE pp.billing_interval = 'annual' AND pp.is_active;
    PERFORM pg_temp.check('4c annual prices only where ruled: Business Pro £380, Individual Pro £99, Pro Team £280',
        v_annual = 'business_pro 38000, individual_pro 9900, team_pro 28000', v_annual);
    PERFORM pg_temp.check('4d no price row is custom, inactive or unpriced in the seed, and none names a Stripe Price yet',
        NOT EXISTS (SELECT 1 FROM finance.plan_prices WHERE billing_interval = 'custom' OR NOT is_active
                       OR price_cents IS NULL OR provider_price_ref IS NOT NULL),
        'a seeded price row is custom, inactive, unpriced or carries a provider ref');

    BEGIN
        INSERT INTO finance.plan_prices (plan_id, billing_interval, price_cents)
        VALUES ((pg_temp.plan('team_agency')).id, 'monthly', 7900);
        RAISE EXCEPTION 'FAIL 4e a second active monthly price was stored';
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'PASS 4e one active price per plan and interval (unique_violation)';
    END;
    BEGIN
        INSERT INTO finance.plan_prices (plan_id, billing_interval, price_cents)
        VALUES ((pg_temp.plan('team_agency')).id, 'custom', NULL);
        RAISE EXCEPTION 'FAIL 4f a custom-interval price was stored';
    EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'PASS 4f a price is monthly or annual (check_violation on custom)';
    END;
END $$;
-- #endregion

-- #region 5. The catalogue carries included seats and the active prices
-- An inactive annual Agency price (a retired offer) must not reach the catalogue.
INSERT INTO finance.plan_prices (plan_id, billing_interval, price_cents, is_active)
VALUES ((pg_temp.plan('team_agency')).id, 'annual', 90000, false);

SET LOCAL ROLE anon;
DO $$
BEGIN
    PERFORM set_config('probe.catalogue', finance.get_public_plan_catalogue()::text, true);
END $$;
RESET ROLE;

DO $$
DECLARE
    v_cat jsonb := current_setting('probe.catalogue')::jsonb;
    v_plan jsonb;
    v_bad text;
BEGIN
    SELECT e INTO v_plan FROM jsonb_array_elements(v_cat) e WHERE e ->> 'code' = 'team_agency';
    PERFORM pg_temp.check('5a a guest reads Agency in the catalogue with its included seats and seat price',
        v_plan IS NOT NULL AND (v_plan ->> 'included_seats')::integer = 15 AND (v_plan ->> 'per_seat_cents')::bigint = 600,
        coalesce(v_plan::text, 'absent'));
    PERFORM pg_temp.check('5b Agency lists one price, monthly £89 GBP; the inactive annual row is not offered',
        v_plan -> 'prices' = '[{"billing_interval": "monthly", "price_cents": 8900, "currency": "GBP"}]'::jsonb,
        (v_plan -> 'prices')::text);

    SELECT e INTO v_plan FROM jsonb_array_elements(v_cat) e WHERE e ->> 'code' = 'team_pro';
    PERFORM pg_temp.check('5c Pro Team lists monthly then annual',
        v_plan -> 'prices' = '[{"billing_interval": "monthly", "price_cents": 2900, "currency": "GBP"},
                               {"billing_interval": "annual", "price_cents": 28000, "currency": "GBP"}]'::jsonb,
        (v_plan -> 'prices')::text);

    SELECT string_agg(e ->> 'code', ', ') INTO v_bad
      FROM jsonb_array_elements(v_cat) e
     WHERE jsonb_typeof(e -> 'prices') IS DISTINCT FROM 'array'
        OR jsonb_array_length(e -> 'prices') <> (SELECT count(*) FROM finance.plan_prices pp JOIN finance.plans p ON p.id = pp.plan_id
                                                  WHERE p.code = e ->> 'code' AND pp.is_active)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(e -> 'prices') x
                    WHERE (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(x) k)
                          IS DISTINCT FROM ARRAY['billing_interval', 'currency', 'price_cents']);
    PERFORM pg_temp.check('5d every catalogue plan lists exactly its active prices, each billing_interval · price_cents · currency',
        v_bad IS NULL, v_bad);
END $$;
-- #endregion

ROLLBACK;
