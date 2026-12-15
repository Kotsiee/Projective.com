-- =============================================================================================
-- Probe: which subscription states keep a plan, the guest-readable plan catalogue, and the business
-- plan gates switched off for UAT (audits/subscriptions.md L13, L14, L15; Decision #252 (m), ruling S6;
-- Decision #472; build-prompts/subscriptions.md S1).
--
--   1. finance.fn_active_plan keeps a subscription's plan while it is `trialing` or `active` and its
--      period has not ended, and while it is `past_due` for
--      security.platform_params.subscription_grace_days (7) after `current_period_end`. `paused`,
--      `cancelled` and `expired` fall back to the audience's free default. A missing grace row
--      grants no grace. `HELD_PLAN_STATES` (@projective/types/finance, plans.ts) is the TS twin.
--   2. finance.get_public_plan_catalogue() is a guest's one door onto the price list: `anon` and
--      `authenticated` may execute it, PUBLIC may not, and `anon` still cannot SELECT finance.plans
--      or finance.plan_entitlements. It returns every public plan (9 seeded since SBP S2), audience
--      then sort_order, each with its active prices and its entitlements, and nothing about a
--      subscription, grant or subject (agency_plan.sql checks the prices themselves).
--   3. business_plan_gates_enforced is seeded true (#472; SBP S4: /pricing sells Business Pro): a
--      Business Free entity is refused PK402 for monthly invoicing.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/plan_held_states.sql
--
-- Fixture (seeded data): one adult user U with no subscription row, who therefore holds Individual
-- Free; the seeded individual_pro plan; one active, KYB-verified business on Business Free with no
-- grant, and its owner. A clean run prints only PASS notices.
-- =============================================================================================

\set ON_ERROR_STOP on

BEGIN;

-- #region Helpers
CREATE TEMP TABLE probe_ids (k text PRIMARY KEY, id uuid);

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$
    SELECT id FROM probe_ids WHERE k = p_key;
$$;

-- Give U exactly one subscription to Individual Pro in p_state, its period ending at p_period_end;
-- p_state NULL leaves U with none.
CREATE FUNCTION pg_temp.sub(p_state finance.subscription_state, p_period_end timestamptz) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM finance.subscriptions WHERE subject_type = 'user' AND subject_id = pg_temp.id('U');
    IF p_state IS NOT NULL THEN
        INSERT INTO finance.subscriptions (profile_id, subject_type, subject_id, plan_id, state, current_period_end)
        VALUES (pg_temp.id('U'), 'user', pg_temp.id('U'), pg_temp.id('PRO'), p_state, p_period_end);
    END IF;
END $$;

CREATE FUNCTION pg_temp.expect_plan(p_label text, p_code text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_got text;
BEGIN
    SELECT p.code INTO v_got FROM finance.plans p WHERE p.id = finance.fn_active_plan('user', pg_temp.id('U'));
    IF v_got IS DISTINCT FROM p_code THEN
        RAISE EXCEPTION 'FAIL % — fn_active_plan is % (expected %)', p_label, v_got, p_code;
    END IF;
    RAISE NOTICE 'PASS % → %', p_label, v_got;
END $$;

CREATE FUNCTION pg_temp.act(p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
-- #endregion

-- #region Fixture
DO $$
DECLARE
    v_user uuid;
    v_business uuid;
    v_owner uuid;
BEGIN
    SELECT u.user_id INTO v_user
      FROM org.users_public u
     WHERE u.username IS NOT NULL
       AND NOT org.fn_is_minor(u.user_id)
       AND NOT EXISTS (SELECT 1 FROM finance.subscriptions s
                        WHERE s.profile_id = u.user_id OR (s.subject_type IN ('user', 'freelancer') AND s.subject_id = u.user_id))
       AND NOT EXISTS (SELECT 1 FROM finance.entitlement_grants g
                        WHERE g.subject_type IN ('user', 'freelancer') AND g.subject_id = u.user_id)
     ORDER BY u.user_id
     LIMIT 1;
    SELECT b.id, b.owner_user_id INTO v_business, v_owner
      FROM org.business_profiles b
     WHERE b.status = 'active' AND b.kyb_status = 'verified'
       AND finance.fn_active_plan('business', b.id) = (SELECT p.id FROM finance.plans p WHERE p.code = 'business_free')
       AND NOT EXISTS (SELECT 1 FROM finance.entitlement_grants g WHERE g.subject_type = 'business' AND g.subject_id = b.id)
     ORDER BY b.slug
     LIMIT 1;
    IF v_user IS NULL OR v_business IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture (user %, business %) — deno task db:reset', v_user, v_business;
    END IF;
    INSERT INTO probe_ids (k, id) VALUES
        ('U', v_user),
        ('PRO', (SELECT p.id FROM finance.plans p WHERE p.code = 'individual_pro')),
        ('H', v_business),
        ('O', v_owner);
    IF pg_temp.id('PRO') IS NULL THEN
        RAISE EXCEPTION 'FAIL no individual_pro plan — deno task db:reset';
    END IF;
    IF (SELECT (p.value #>> '{}')::integer FROM security.platform_params p WHERE p.key = 'subscription_grace_days')
       IS DISTINCT FROM 7 THEN
        RAISE EXCEPTION 'FAIL subscription_grace_days is not seeded 7';
    END IF;
    RAISE NOTICE 'fixture: user %, business % (owner %)', v_user, v_business, v_owner;
END $$;
-- #endregion

-- #region 1. Which states keep the plan (ruling S6)
SELECT pg_temp.sub(NULL, NULL);
SELECT pg_temp.expect_plan('1a no subscription holds the free default', 'individual_free');
SELECT pg_temp.sub('active', now() + interval '10 days');
SELECT pg_temp.expect_plan('1b active inside its period keeps Pro', 'individual_pro');
SELECT pg_temp.sub('active', NULL);
SELECT pg_temp.expect_plan('1c active with no period end keeps Pro', 'individual_pro');
SELECT pg_temp.sub('trialing', now() + interval '10 days');
SELECT pg_temp.expect_plan('1d trialing inside its period keeps Pro', 'individual_pro');
SELECT pg_temp.sub('active', now() - interval '1 hour');
SELECT pg_temp.expect_plan('1e active past its period end falls back (no grace outside past_due)', 'individual_free');
SELECT pg_temp.sub('past_due', now() + interval '2 days');
SELECT pg_temp.expect_plan('1f past_due before its period end keeps Pro', 'individual_pro');
SELECT pg_temp.sub('past_due', now() - interval '3 days');
SELECT pg_temp.expect_plan('1g past_due 3 days after its period end (inside the 7-day grace) keeps Pro', 'individual_pro');
SELECT pg_temp.sub('past_due', now() - interval '6 days 23 hours');
SELECT pg_temp.expect_plan('1h past_due an hour before the grace ends keeps Pro', 'individual_pro');
SELECT pg_temp.sub('past_due', now() - interval '8 days');
SELECT pg_temp.expect_plan('1i past_due 8 days after its period end (outside the grace) falls back', 'individual_free');
SELECT pg_temp.sub('paused', now() + interval '10 days');
SELECT pg_temp.expect_plan('1j paused falls back, even inside its period', 'individual_free');
SELECT pg_temp.sub('cancelled', now() + interval '10 days');
SELECT pg_temp.expect_plan('1k cancelled falls back', 'individual_free');
SELECT pg_temp.sub('expired', now() - interval '1 day');
SELECT pg_temp.expect_plan('1l expired falls back', 'individual_free');
-- #endregion

-- #region 2. The grace is the platform param, not a constant
UPDATE security.platform_params SET value = '2'::jsonb WHERE key = 'subscription_grace_days';
SELECT pg_temp.sub('past_due', now() - interval '3 days');
SELECT pg_temp.expect_plan('2a grace set to 2: past_due 3 days after its period end falls back', 'individual_free');
SELECT pg_temp.sub('past_due', now() - interval '1 day');
SELECT pg_temp.expect_plan('2b grace set to 2: past_due 1 day after its period end keeps Pro', 'individual_pro');
DELETE FROM security.platform_params WHERE key = 'subscription_grace_days';
SELECT pg_temp.expect_plan('2c a missing grace row grants no grace', 'individual_free');
SELECT pg_temp.sub('past_due', now() + interval '1 day');
SELECT pg_temp.expect_plan('2d a missing grace row still keeps past_due before its period end', 'individual_pro');
SELECT pg_temp.sub(NULL, NULL);
-- #endregion

-- #region 3. The public catalogue — the definer, its grants, and the tables anon still cannot read
DO $$
DECLARE
    v_proc pg_proc%ROWTYPE;
BEGIN
    SELECT p.* INTO v_proc FROM pg_proc p
     WHERE p.oid = to_regprocedure('finance.get_public_plan_catalogue()');
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FAIL 3a finance.get_public_plan_catalogue() does not exist';
    END IF;
    IF NOT v_proc.prosecdef OR v_proc.provolatile <> 's'
       OR NOT ('search_path=""' = ANY (COALESCE(v_proc.proconfig, '{}'))) THEN
        RAISE EXCEPTION 'FAIL 3a the catalogue must be SECURITY DEFINER, STABLE, search_path='''' (definer %, volatility %, config %)',
            v_proc.prosecdef, v_proc.provolatile, v_proc.proconfig;
    END IF;
    IF EXISTS (SELECT 1 FROM aclexplode(v_proc.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 3a PUBLIC holds EXECUTE on the catalogue';
    END IF;
    IF NOT has_function_privilege('anon', 'finance.get_public_plan_catalogue()', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'finance.get_public_plan_catalogue()', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL 3a anon and authenticated must both execute the catalogue';
    END IF;
    IF has_table_privilege('anon', 'finance.plans', 'SELECT')
       OR has_table_privilege('anon', 'finance.plan_entitlements', 'SELECT') THEN
        RAISE EXCEPTION 'FAIL 3a anon may SELECT finance.plans or finance.plan_entitlements (no table grant to anon)';
    END IF;
    RAISE NOTICE 'PASS 3a definer, STABLE, search_path=''''; EXECUTE to anon + authenticated, not PUBLIC; no anon table read';
END $$;

-- A plan that is not public never reaches the catalogue.
INSERT INTO finance.plans (code, label, audience, tier, price_cents, is_public, sort_order)
VALUES ('probe_hidden_plan', 'Probe hidden plan', 'individual', 'pro', 100, false, -1);

SET LOCAL ROLE anon;
DO $$
DECLARE
    v_denied boolean := false;
BEGIN
    BEGIN
        PERFORM 1 FROM finance.plans LIMIT 1;
    EXCEPTION WHEN insufficient_privilege THEN
        v_denied := true;
    END;
    IF NOT v_denied THEN
        RAISE EXCEPTION 'FAIL 3b anon read finance.plans';
    END IF;
    RAISE NOTICE 'PASS 3b anon cannot SELECT finance.plans (42501)';
END $$;
DO $$
BEGIN
    PERFORM set_config('probe.catalogue', finance.get_public_plan_catalogue()::text, true);
END $$;
RESET ROLE;

DO $$
DECLARE
    v_cat jsonb := current_setting('probe.catalogue')::jsonb;
    v_codes text[];
    v_expected text[];
    v_plan jsonb;
    v_ent jsonb;
BEGIN
    IF jsonb_typeof(v_cat) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'FAIL 3c the catalogue is %, not an array', jsonb_typeof(v_cat);
    END IF;
    SELECT array_agg(e ->> 'code' ORDER BY o) INTO v_codes FROM jsonb_array_elements(v_cat) WITH ORDINALITY x(e, o);
    SELECT array_agg(p.code ORDER BY p.audience, p.sort_order, p.code) INTO v_expected
      FROM finance.plans p WHERE p.is_public;
    IF v_codes IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION 'FAIL 3c the catalogue lists % (expected the public plans by audience, sort_order: %)', v_codes, v_expected;
    END IF;
    IF cardinality(v_codes) <> 9 THEN
        RAISE EXCEPTION 'FAIL 3c % public plans (9 are seeded)', cardinality(v_codes);
    END IF;
    IF 'probe_hidden_plan' = ANY (v_codes) THEN
        RAISE EXCEPTION 'FAIL 3c a non-public plan reached the catalogue';
    END IF;
    RAISE NOTICE 'PASS 3c anon reads the 9 public plans, audience then sort_order: %', v_codes;

    FOR v_plan IN SELECT e FROM jsonb_array_elements(v_cat) e LOOP
        IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_plan) k) IS DISTINCT FROM
           ARRAY['audience', 'billing_interval', 'code', 'currency', 'entitlements', 'included_seats',
                 'is_custom_priced', 'label', 'per_seat_cents', 'price_cents', 'prices', 'pricing_note', 'tier'] THEN
            RAISE EXCEPTION 'FAIL 3d plan % carries keys % (a catalogue, nothing more)',
                v_plan ->> 'code', (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_plan) k);
        END IF;
        IF jsonb_array_length(v_plan -> 'entitlements') <>
           (SELECT count(*) FROM finance.plan_entitlements e JOIN finance.plans p ON p.id = e.plan_id
             WHERE p.code = v_plan ->> 'code') THEN
            RAISE EXCEPTION 'FAIL 3d plan % lists % entitlements (expected every plan_entitlements row)',
                v_plan ->> 'code', jsonb_array_length(v_plan -> 'entitlements');
        END IF;
        FOR v_ent IN SELECT e FROM jsonb_array_elements(v_plan -> 'entitlements') e LOOP
            IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_ent) k) IS DISTINCT FROM
               ARRAY['entitlement_key', 'flag_value', 'is_unlimited', 'kind', 'limit_value', 'multiplier_bp', 'scaling'] THEN
                RAISE EXCEPTION 'FAIL 3d an entitlement of % carries keys %',
                    v_plan ->> 'code', (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_ent) k);
            END IF;
        END LOOP;
    END LOOP;
    RAISE NOTICE 'PASS 3d each plan carries the catalogue fields and every one of its entitlements, and no ids';

    SELECT e INTO v_plan FROM jsonb_array_elements(v_cat) e WHERE e ->> 'code' = 'individual_pro';
    IF (v_plan ->> 'price_cents')::bigint IS DISTINCT FROM (SELECT p.price_cents FROM finance.plans p WHERE p.code = 'individual_pro')
       OR v_plan ->> 'currency' IS DISTINCT FROM 'GBP' THEN
        RAISE EXCEPTION 'FAIL 3e individual_pro reads % % (expected its GBP minor-unit price)',
            v_plan ->> 'price_cents', v_plan ->> 'currency';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_plan -> 'entitlements') e
                    WHERE e ->> 'entitlement_key' = 'weekly_proposals' AND e ->> 'kind' = 'limit'
                      AND (e ->> 'is_unlimited')::boolean = false AND (e ->> 'limit_value') IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL 3e individual_pro has no finite weekly_proposals limit in the catalogue';
    END IF;
    RAISE NOTICE 'PASS 3e individual_pro: % % minor units, a finite weekly_proposals ceiling',
        v_plan ->> 'price_cents', v_plan ->> 'currency';
END $$;

-- Signed in, the same door answers the same catalogue.
SELECT pg_temp.act(pg_temp.id('U'));
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    IF finance.get_public_plan_catalogue() IS DISTINCT FROM current_setting('probe.catalogue')::jsonb THEN
        RAISE EXCEPTION 'FAIL 3f a signed-in caller reads a different catalogue';
    END IF;
    RAISE NOTICE 'PASS 3f authenticated reads the same catalogue';
END $$;
RESET ROLE;
-- #endregion

-- #region 4. The business plan gates are on now that a page sells the plan (#472, SBP S4)
DO $$
BEGIN
    IF (SELECT (p.value #>> '{}')::boolean FROM security.platform_params p WHERE p.key = 'business_plan_gates_enforced')
       IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'FAIL 4a business_plan_gates_enforced is not seeded true (Decision #472, SBP S4)';
    END IF;
    IF NOT finance.fn_business_plan_gates_enforced() THEN
        RAISE EXCEPTION 'FAIL 4a the gates read as off';
    END IF;
    RAISE NOTICE 'PASS 4a business_plan_gates_enforced is seeded true';
END $$;

SELECT pg_temp.act(pg_temp.id('O'));
SELECT set_config('probe.business', pg_temp.id('H')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_state text;
    v_msg text;
BEGIN
    BEGIN
        PERFORM finance.set_invoicing_terms('business', current_setting('probe.business')::uuid, 'intervaled_monthly', 5);
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    END;
    IF v_state IS DISTINCT FROM 'PK402' OR v_msg NOT LIKE 'entitlement: intervaled_invoicing:%' THEN
        RAISE EXCEPTION 'FAIL 4b a Business Free owner was not refused monthly invoicing PK402: % "%"', v_state, v_msg;
    END IF;
    RAISE NOTICE 'PASS 4b a Business Free entity is refused monthly invoicing (PK402): it is Business Pro''s';
END $$;
RESET ROLE;
-- #endregion

ROLLBACK;
