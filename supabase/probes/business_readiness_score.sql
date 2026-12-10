-- Decision #715 — a business's Readiness Score. org.fn_compute_business_setup_score(id) answers
-- {subject_id, score, max_score, phase, delta_week, steps}: six steps in four phases whose points
-- sum to 100, in personal onboarding's order since Decision #719 — the business profile scored part by
-- part (its parts' points sum to its own), then KYB. The score is the sum of what is earned, the phase
-- the lowest with an open step (4 when none is), KYB the owner's step, spend rules auto-credited where
-- the plan does not offer them.
-- org.get_workspace_detail carries it as `readiness` for a business and NULL for a team, and no
-- client role may call the function itself.
-- Run on a reset DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/probes/business_readiness_score.sql
-- Everything runs in one transaction and is rolled back.
BEGIN;
CREATE FUNCTION pg_temp.act(p_username text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v uuid;
BEGIN
    SELECT u.user_id INTO v FROM org.users_public u WHERE u.username = p_username;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v::text, true);
END $f$;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAILED: %', p_what; END IF;
    RAISE NOTICE 'ok — %', p_what;
END $f$;

CREATE FUNCTION pg_temp.score(p_slug text) RETURNS jsonb LANGUAGE sql AS $f$
    SELECT org.fn_compute_business_setup_score(b.id) FROM org.business_profiles b WHERE b.slug = p_slug;
$f$;

CREATE FUNCTION pg_temp.step(p_slug text, p_key text) RETURNS jsonb LANGUAGE sql AS $f$
    SELECT s FROM jsonb_array_elements(pg_temp.score(p_slug)->'steps') s WHERE s->>'key' = p_key;
$f$;

GRANT EXECUTE ON FUNCTION pg_temp.act(text), pg_temp.check(boolean, text) TO authenticated;

-- #region Shape
SELECT pg_temp.check(org.fn_compute_business_setup_score(gen_random_uuid()) IS NULL,
    'an unknown business answers NULL');
SELECT pg_temp.check(
    (SELECT jsonb_array_length(d->'steps') = 6 AND (d->>'max_score')::int = 100
        AND d->'delta_week' = 'null'::jsonb
        AND (SELECT sum((s->>'points')::int) FROM jsonb_array_elements(d->'steps') s) = 100
       FROM (SELECT pg_temp.score('heliafinance') d) x),
    'six steps whose points sum to 100; no weekly change is claimed');
SELECT pg_temp.check(
    (SELECT string_agg(p->>'key', ',' ORDER BY ord) = 'brand_mark,headline,description,location'
        AND sum((p->>'points')::int) = (pg_temp.step('heliafinance', 'profile')->>'points')::int
       FROM jsonb_array_elements(pg_temp.step('heliafinance', 'profile')->'parts') WITH ORDINALITY AS e(p, ord)),
    'the profile''s four parts, whose points sum to the step''s');
SELECT pg_temp.check(
    (SELECT bool_and(jsonb_array_length(s->'parts') = 0) FROM jsonb_array_elements(pg_temp.score('heliafinance')->'steps') s
      WHERE s->>'key' <> 'profile'),
    'every other step has no parts');
SELECT pg_temp.check(
    (SELECT string_agg(s->>'key', ',' ORDER BY ord) FROM jsonb_array_elements(pg_temp.score('heliafinance')->'steps')
        WITH ORDINALITY AS e(s, ord))
      = 'profile,kyb,invite_colleague,fund_wallet,spend_rules,publish',
    'the steps in phase order');
SELECT pg_temp.check(pg_temp.step('heliafinance', 'kyb')->>'required_capability' = 'owner',
    'KYB is the owner''s step');
SELECT pg_temp.check(
    NOT has_function_privilege('authenticated', 'org.fn_compute_business_setup_score(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'org.fn_compute_business_setup_score(uuid)', 'EXECUTE'),
    'no client role may call it directly');
-- #endregion

-- #region The score follows the facts
SELECT pg_temp.check(
    (SELECT (d->>'score')::int = 100 AND (d->>'phase')::int = 4 FROM (SELECT pg_temp.score('heliafinance') d) x),
    'helia, every step done: 100, phase Go live');
UPDATE org.business_profiles SET kyb_status = 'pending' WHERE slug = 'heliafinance';
SELECT pg_temp.check(
    (SELECT (d->>'score')::int = 70 AND (d->>'phase')::int = 1 FROM (SELECT pg_temp.score('heliafinance') d) x),
    'KYB reopened: 70, back to phase Profile & trust');
SELECT pg_temp.check((pg_temp.step('heliafinance', 'kyb')->>'earned')::int = 0, 'an open step earns nothing');
UPDATE org.business_profiles SET logo_file_id = NULL WHERE slug = 'heliafinance';
SELECT pg_temp.check(
    (SELECT (d->>'score')::int = 60 AND (d->>'phase')::int = 1 FROM (SELECT pg_temp.score('heliafinance') d) x),
    'the brand mark removed too: 60');
SELECT pg_temp.check(
    (pg_temp.step('heliafinance', 'profile')->>'earned')::int = 15
    AND pg_temp.step('heliafinance', 'profile')->>'completed' = 'false'
    AND (SELECT p->>'completed' = 'false' FROM jsonb_array_elements(pg_temp.step('heliafinance', 'profile')->'parts') p
          WHERE p->>'key' = 'brand_mark'),
    'a profile missing a part earns the rest of its parts and stays open');
UPDATE org.business_profiles SET headline = '' WHERE slug = 'heliafinance';
SELECT pg_temp.check((pg_temp.step('heliafinance', 'profile')->>'earned')::int = 10,
    'a cleared headline takes its 5 points');
UPDATE org.business_profiles SET status = 'draft' WHERE slug = 'heliafinance';
SELECT pg_temp.check(pg_temp.step('heliafinance', 'publish')->>'completed' = 'false', 'a draft has not published');
-- #endregion

-- #region Spend rules follow the plan
UPDATE security.platform_params SET value = to_jsonb(false) WHERE key = 'business_plan_gates_enforced';
UPDATE finance.wallets SET approval_threshold_cents = 0
 WHERE owner_type = 'business' AND owner_id = (SELECT id FROM org.business_profiles WHERE slug = 'heliafinance');
SELECT pg_temp.check(
    pg_temp.step('heliafinance', 'spend_rules')->>'completed' = 'false'
    AND pg_temp.step('heliafinance', 'spend_rules')->>'auto_credited' = 'false',
    'spend rules offered and unset: an open step');
UPDATE security.platform_params SET value = to_jsonb(true) WHERE key = 'business_plan_gates_enforced';
SELECT pg_temp.check(
    NOT finance.fn_business_gate_flag((SELECT id FROM org.business_profiles WHERE slug = 'heliafinance'), 'pooled_wallet_full'::finance.entitlement_key)
    AND pg_temp.step('heliafinance', 'spend_rules')->>'completed' = 'true'
    AND pg_temp.step('heliafinance', 'spend_rules')->>'auto_credited' = 'true',
    'not offered on the plan: credited, and marked as such');
-- #endregion

-- #region The console's detail carries it for a business only
SELECT pg_temp.act('priyaraman');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check(
    (SELECT d->'readiness'->>'subject_id' = d->>'id' FROM (SELECT org.get_workspace_detail('business', 'heliafinance') d) x),
    'a business''s detail carries its readiness');
RESET ROLE;
SELECT pg_temp.act('kwamemensah');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check(
    (SELECT d->'readiness' = 'null'::jsonb FROM (SELECT org.get_workspace_detail('team', 'northloop') d) x),
    'a team''s detail has none: its pill is the Discovery Score');
RESET ROLE;
-- #endregion

ROLLBACK;
