-- =============================================================================================
-- Probe: the Discovery Score (Decisions #670, #675, #687, #689, #690) — search.discovery_readiness and
-- search.discovery_score_history, the two compute functions, the triggers that keep the cache
-- current, the week's change, the owner's door, the privacy walls, the earned-only rule, the
-- profile step's atomic parts, the first offers as alternatives, and the journey's phases.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded
-- local DB (from PowerShell):
--   Get-Content -Encoding UTF8 supabase/probes/discovery_score.sql |
--     docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1
--
-- Reads the seeded world by name — `renkoda` (a ready freelancer), the `northloop` team, and the two
-- Pro subscribers `marisdelacroix` (individual_pro) and `ateliernova` (team_pro) — so it carries no
-- ids. A clean run prints only PASS.
-- =============================================================================================

BEGIN;

DO $$
DECLARE
    v_ren uuid;
    v_team uuid;
    v_owner uuid;
    v_outsider uuid;
    v_maris uuid;
    v_atelier uuid;
    v_row search.discovery_readiness%ROWTYPE;
    v_doc jsonb;
    v_before jsonb;
    v_score integer;
    v_setup integer;
    v_today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
    -- #region Fixture
    SELECT u.user_id INTO v_ren FROM org.users_public u WHERE u.username = 'renkoda';
    SELECT u.user_id INTO v_maris FROM org.users_public u WHERE u.username = 'marisdelacroix';
    SELECT t.id, t.owner_user_id INTO v_team, v_owner FROM org.teams t WHERE t.slug = 'northloop';
    SELECT t.id INTO v_atelier FROM org.teams t WHERE t.slug = 'ateliernova';
    IF v_ren IS NULL OR v_team IS NULL OR v_maris IS NULL OR v_atelier IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: renkoda / northloop / marisdelacroix / ateliernova missing (deno task db:reset)';
    END IF;
    SELECT u.user_id INTO v_outsider
    FROM org.users_public u
    WHERE u.is_freelancer AND u.user_id <> v_owner
        AND NOT EXISTS (
            SELECT 1 FROM org.team_members m
            WHERE m.team_id = v_team AND m.user_id = u.user_id AND m.status = 'active'
        )
    ORDER BY u.username
    LIMIT 1;
    -- #endregion

    -- #region 1. Privacy walls
    IF has_table_privilege('anon', 'search.discovery_readiness', 'SELECT')
        OR has_table_privilege('authenticated', 'search.discovery_readiness', 'SELECT')
        OR has_table_privilege('anon', 'search.discovery_score_history', 'SELECT')
        OR has_table_privilege('authenticated', 'search.discovery_score_history', 'SELECT') THEN
        RAISE EXCEPTION 'FAIL a client role may SELECT the score cache or its history';
    END IF;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'search.discovery_readiness'::regclass)
        OR NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'search.discovery_score_history'::regclass) THEN
        RAISE EXCEPTION 'FAIL RLS is off on the score cache or its history';
    END IF;
    RAISE NOTICE 'PASS no client role reads the score cache or its history, and RLS is on for both';

    IF has_function_privilege('anon', 'search.get_discovery_readiness(text,uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL anon may call search.get_discovery_readiness';
    END IF;
    IF NOT has_function_privilege('authenticated', 'search.get_discovery_readiness(text,uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL authenticated may not call search.get_discovery_readiness';
    END IF;
    IF has_function_privilege('authenticated', 'search.fn_compute_freelancer_discovery_score(uuid)', 'EXECUTE')
        OR has_function_privilege('authenticated', 'search.fn_compute_team_discovery_score(uuid)', 'EXECUTE')
        OR has_function_privilege('authenticated', 'search.fn_refresh_discovery_readiness(search.profile_entity_type,uuid)', 'EXECUTE')
        OR has_function_privilege('authenticated', 'search.fn_discovery_week_delta(search.profile_entity_type,uuid,integer)', 'EXECUTE')
        OR has_function_privilege('authenticated', 'search.fn_sweep_discovery_readiness()', 'EXECUTE')
        OR has_function_privilege('authenticated', 'search.fn_discovery_ratings_factor(text,uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL a compute, refresh, history or sweep function is a client door';
    END IF;
    RAISE NOTICE 'PASS only the owner''s door is executable by a signed-in client, and never by a guest';
    -- #endregion

    -- #region 2. The seeded cache: shape, phases, tiers
    IF NOT EXISTS (SELECT 1 FROM search.discovery_readiness r WHERE r.subject_type = 'freelancer' AND r.subject_id = v_ren)
        OR NOT EXISTS (SELECT 1 FROM search.discovery_readiness r WHERE r.subject_type = 'team' AND r.subject_id = v_team) THEN
        RAISE EXCEPTION 'FAIL the seed left renkoda or northloop without a score row (14_discovery_readiness.sql)';
    END IF;
    IF EXISTS (
        SELECT 1 FROM search.discovery_readiness r
        WHERE (SELECT sum((i ->> 'points')::integer) FROM jsonb_array_elements(r.discovery_breakdown -> 'checklist') i) <> 40
            OR (SELECT sum((f ->> 'points')::integer) FROM jsonb_array_elements(r.discovery_breakdown -> 'factors') f) <> 60
            -- A freelancer's first offer is three alternative steps (Decision #689) and identity and
            -- payout are two (Decision #690); a team's first offer is one step, and its payout split
            -- and publishing are a step each (Decision #719).
            OR jsonb_array_length(r.discovery_breakdown -> 'checklist')
                <> CASE r.subject_type WHEN 'freelancer' THEN 7 ELSE 5 END
            OR jsonb_array_length(r.discovery_breakdown -> 'factors') <> 4
    ) THEN
        RAISE EXCEPTION 'FAIL a seller''s setup does not total 40 in seven (freelancer) or five (team) steps, or growth 60 in four factors';
    END IF;
    -- A team's profile is scored part by part, as a freelancer's is (Decision #719).
    IF (
        SELECT string_agg(p ->> 'id', ',' ORDER BY o) <> 'photo,headline,bio,showcase'
            OR sum((p ->> 'points')::integer) <> (s ->> 'points')::integer
        FROM search.discovery_readiness r
        CROSS JOIN LATERAL jsonb_array_elements(r.discovery_breakdown -> 'checklist') s
        CROSS JOIN LATERAL jsonb_array_elements(s -> 'parts') WITH ORDINALITY AS e(p, o)
        WHERE r.subject_type = 'team' AND r.subject_id = v_team AND s ->> 'id' = 'setup_team_profile'
        GROUP BY s
    ) IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'FAIL a team''s profile is not photo, headline, story and showcase, summing to its points';
    END IF;
    RAISE NOTICE 'PASS a team''s profile is four parts whose points are the step''s';
    IF EXISTS (
        SELECT 1 FROM search.discovery_readiness r
        WHERE r.discovery_score <> (r.discovery_breakdown ->> 'score')::integer
            OR (r.discovery_breakdown ->> 'setup_points')::integer <> (
                SELECT sum((i ->> 'earned')::integer) FROM jsonb_array_elements(r.discovery_breakdown -> 'checklist') i)
            OR r.discovery_score <> LEAST(100, (r.discovery_breakdown ->> 'setup_points')::integer
                + CASE WHEN r.discovery_breakdown ->> 'phase' = 'growth'
                    THEN (r.discovery_breakdown ->> 'growth_points')::integer ELSE 0 END)
            -- Growth once every set is done: a step with no group is its own set, a group needs one.
            OR (r.discovery_breakdown ->> 'phase' = 'growth') IS DISTINCT FROM (NOT EXISTS (
                SELECT 1 FROM jsonb_array_elements(r.discovery_breakdown -> 'checklist') i
                GROUP BY COALESCE(i ->> 'group', 'step:' || (i ->> 'id'))
                HAVING NOT bool_or((i ->> 'completed')::boolean)))
            OR r.discovery_breakdown ->> 'tier' <> search.fn_discovery_tier(r.discovery_score)
    ) THEN
        RAISE EXCEPTION 'FAIL a stored score is not setup + (growth once setup is complete), or its phase or tier is wrong';
    END IF;
    IF EXISTS (
        SELECT 1 FROM search.discovery_readiness r
        WHERE r.discovery_breakdown ->> 'phase' = 'setup' AND r.discovery_score >= 40
    ) THEN
        RAISE EXCEPTION 'FAIL a seller still in setup scores 40 or more';
    END IF;
    IF EXISTS (
        SELECT 1 FROM search.discovery_readiness r
        WHERE r.rail_eligible AND (NOT r.is_marketplace_eligible OR r.discovery_score < search.fn_discovery_rail_min_score())
    ) THEN
        RAISE EXCEPTION 'FAIL a rail-eligible row is below the bar or fails the gate';
    END IF;
    IF search.fn_discovery_rail_min_score() <> 50 THEN
        RAISE EXCEPTION 'FAIL the rail bar is not the Emerging floor, 50 (discovery_rail_min_score)';
    END IF;
    IF search.fn_discovery_tier(0) <> 'foundation' OR search.fn_discovery_tier(49) <> 'foundation'
        OR search.fn_discovery_tier(50) <> 'emerging' OR search.fn_discovery_tier(74) <> 'emerging'
        OR search.fn_discovery_tier(75) <> 'established' OR search.fn_discovery_tier(89) <> 'established'
        OR search.fn_discovery_tier(90) <> 'top_tier' OR search.fn_discovery_tier(100) <> 'top_tier' THEN
        RAISE EXCEPTION 'FAIL the tiers are not Foundation 0–49, Emerging 50–74, Established 75–89, Top Tier 90–100';
    END IF;
    IF EXISTS (
        SELECT 1 FROM search.discovery_readiness r
        WHERE NOT EXISTS (
            SELECT 1 FROM search.discovery_score_history h
            WHERE h.subject_type = r.subject_type AND h.subject_id = r.subject_id
                AND h.day = (r.computed_at AT TIME ZONE 'UTC')::date AND h.score = r.discovery_score)
    ) THEN
        RAISE EXCEPTION 'FAIL a cached score has no matching history row for the day it was computed';
    END IF;
    SELECT * INTO v_row FROM search.discovery_readiness r
    WHERE r.subject_type = 'freelancer' AND r.subject_id = v_ren;
    IF v_row.discovery_breakdown ->> 'phase' <> 'growth' OR NOT v_row.rail_eligible THEN
        RAISE EXCEPTION 'FAIL renkoda (seeded ready) is not in growth on the rails: %', v_row.discovery_score;
    END IF;
    RAISE NOTICE 'PASS every seller: 40 + 60 points, score = setup + growth once setup is done, tier and phase agree, the day is in the history';
    -- #endregion

    -- #region 3. The owner's door
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ren, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_doc := search.get_discovery_readiness('freelancer', v_team);
    EXECUTE 'RESET ROLE';
    IF (v_doc ->> 'subject_id')::uuid IS DISTINCT FROM v_ren OR (v_doc ->> 'score')::integer <> v_row.discovery_score
        OR (v_doc ->> 'rail_min_score')::integer <> 50 OR NOT (v_doc ->> 'rail_eligible')::boolean
        OR NOT (v_doc ? 'week_delta') OR NOT (v_doc ? 'checklist') OR NOT (v_doc ? 'factors') THEN
        RAISE EXCEPTION 'FAIL the freelancer door did not answer the caller''s own score: %', v_doc;
    END IF;
    RAISE NOTICE 'PASS a freelancer reads their own score (with the rail bar and the week''s change), and the door takes no one else''s id';

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_outsider, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
        v_doc := search.get_discovery_readiness('team', v_team);
        RAISE EXCEPTION 'FAIL a non-member read a team''s score';
    EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
    END;
    BEGIN
        v_doc := search.get_discovery_readiness('team', gen_random_uuid());
        RAISE EXCEPTION 'FAIL a team that does not exist answered differently from a refusal';
    EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
    END;
    EXECUTE 'RESET ROLE';
    RAISE NOTICE 'PASS a non-member is refused a team''s score (42501), worded as for a team that does not exist';

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_doc := search.get_discovery_readiness('team', v_team);
    EXECUTE 'RESET ROLE';
    IF (v_doc ->> 'subject_id')::uuid IS DISTINCT FROM v_team OR v_doc ->> 'handle' <> 'northloop' THEN
        RAISE EXCEPTION 'FAIL the team owner could not read the team''s score: %', v_doc;
    END IF;
    RAISE NOTICE 'PASS the team''s owner reads the team''s score';
    -- #endregion

    -- #region 4. History and the week's change
    INSERT INTO search.discovery_score_history (subject_type, subject_id, day, score)
    VALUES ('freelancer', v_ren, v_today - 8, 30), ('freelancer', v_ren, v_today - 40, 10);
    IF search.fn_discovery_week_delta('freelancer', v_ren, v_row.discovery_score) <> v_row.discovery_score - 30 THEN
        RAISE EXCEPTION 'FAIL the week''s change is not measured against the latest score a week or more old';
    END IF;
    IF search.fn_discovery_week_delta('freelancer', gen_random_uuid(), 50) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL a subject with no history has a week''s change';
    END IF;
    PERFORM search.fn_sweep_discovery_readiness();
    IF EXISTS (
        SELECT 1 FROM search.discovery_score_history h
        WHERE h.subject_type = 'freelancer' AND h.subject_id = v_ren AND h.day = v_today - 40
    ) OR NOT EXISTS (
        SELECT 1 FROM search.discovery_score_history h
        WHERE h.subject_type = 'freelancer' AND h.subject_id = v_ren AND h.day = v_today - 8
    ) THEN
        RAISE EXCEPTION 'FAIL the sweep did not prune history past 35 days, or pruned a recent day';
    END IF;
    RAISE NOTICE 'PASS the week''s change reads the history, and the sweep keeps 35 days of it';
    -- #endregion

    -- #region 5. Triggers keep the cache current; Phase 2 waits for Phase 1
    SELECT (r.discovery_breakdown ->> 'setup_points')::integer INTO v_setup
    FROM search.discovery_readiness r
    WHERE r.subject_type = 'freelancer' AND r.subject_id = v_ren;
    UPDATE org.users_public SET headline = '' WHERE user_id = v_ren;
    SELECT * INTO v_row FROM search.discovery_readiness r
    WHERE r.subject_type = 'freelancer' AND r.subject_id = v_ren;
    IF v_row.discovery_breakdown ->> 'phase' <> 'setup' OR v_row.discovery_score <> v_setup - 2
        OR v_row.rail_eligible THEN
        RAISE EXCEPTION 'FAIL clearing the headline did not drop renkoda back to setup at % - 2: % (%)',
            v_setup, v_row.discovery_score, v_row.discovery_breakdown ->> 'phase';
    END IF;
    RAISE NOTICE 'PASS a profile edit refreshes the cache in the same transaction, and an unfinished setup holds growth back';

    UPDATE org.freelancer_profiles SET availability_status = 'unavailable' WHERE user_id = v_ren;
    SELECT * INTO v_row FROM search.discovery_readiness r
    WHERE r.subject_type = 'freelancer' AND r.subject_id = v_ren;
    IF v_row.is_marketplace_eligible OR v_row.rail_eligible
        OR v_row.discovery_breakdown -> 'blockers' <> '["availability"]'::jsonb THEN
        RAISE EXCEPTION 'FAIL switching availability off did not close the gate: %', row_to_json(v_row);
    END IF;
    RAISE NOTICE 'PASS availability off closes the gate (ruling (c)) and takes the person off the rails';

    UPDATE org.teams SET visibility = 'invite_only' WHERE id = v_team;
    SELECT * INTO v_row FROM search.discovery_readiness r WHERE r.subject_type = 'team' AND r.subject_id = v_team;
    IF v_row.rail_eligible OR NOT (v_row.discovery_breakdown -> 'blockers' ? 'visibility')
        OR v_row.discovery_breakdown ->> 'phase' <> 'setup' THEN
        RAISE EXCEPTION 'FAIL an invite-only team stayed on the rails or in growth: %', row_to_json(v_row);
    END IF;
    UPDATE finance.split_rules SET active = false WHERE team_id = v_team;
    SELECT * INTO v_row FROM search.discovery_readiness r WHERE r.subject_type = 'team' AND r.subject_id = v_team;
    IF (
        SELECT (i ->> 'earned')::integer FROM jsonb_array_elements(v_row.discovery_breakdown -> 'checklist') i
        WHERE i ->> 'id' = 'setup_team_payout'
    ) <> 0 THEN
        RAISE EXCEPTION 'FAIL retiring the split rule left its 4 points';
    END IF;
    UPDATE org.teams SET avatar_file_id = NULL WHERE id = v_team;
    SELECT * INTO v_row FROM search.discovery_readiness r WHERE r.subject_type = 'team' AND r.subject_id = v_team;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_row.discovery_breakdown -> 'checklist') s
        CROSS JOIN LATERAL jsonb_array_elements(s -> 'parts') p
        WHERE s ->> 'id' = 'setup_team_profile' AND p ->> 'id' = 'photo' AND (p ->> 'done')::boolean
    ) THEN
        RAISE EXCEPTION 'FAIL removing the team photo did not refresh the team''s row';
    END IF;
    RAISE NOTICE 'PASS team visibility, the split rule and the team photo refresh the team''s row';
    -- #endregion

    -- #region 6. Earned only: Free vs Pro moves nothing
    v_before := search.fn_compute_freelancer_discovery_score(v_maris);
    v_doc := search.fn_compute_team_discovery_score(v_atelier);
    UPDATE finance.subscriptions SET state = 'cancelled', plan = 'free'
    WHERE subject_id IN (v_maris, v_atelier);
    UPDATE org.teams SET subscription_tier = 'free' WHERE id = v_atelier;
    IF search.fn_compute_freelancer_discovery_score(v_maris) IS DISTINCT FROM v_before
        OR search.fn_compute_team_discovery_score(v_atelier) IS DISTINCT FROM v_doc THEN
        RAISE EXCEPTION 'FAIL ending a Pro subscription changed a score';
    END IF;
    INSERT INTO finance.subscriptions (profile_id, plan, subject_type, subject_id)
    VALUES (v_ren, 'individual_pro', 'user', v_ren);
    v_before := search.fn_compute_freelancer_discovery_score(v_ren);
    UPDATE org.teams SET subscription_tier = 'pro' WHERE id = v_team;
    IF search.fn_compute_freelancer_discovery_score(v_ren) IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION 'FAIL a plan changed a freelancer''s score';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'search'
            AND (p.proname LIKE 'fn\_discovery\_%' OR p.proname LIKE 'fn\_compute\_%discovery%'
                OR p.proname IN ('fn_refresh_discovery_readiness', 'fn_median_first_response_hours',
                    'get_discovery_readiness', 'fn_sweep_discovery_readiness'))
            AND regexp_replace(pg_get_functiondef(p.oid), '--[^\n]*', '', 'g')
                ~* '(subscription|entitlement|billing|promot|boost|finance\.wallets|finance\.plans)'
    ) THEN
        RAISE EXCEPTION 'FAIL a Discovery Score function reads a plan, billing, a wallet or a promotion';
    END IF;
    RAISE NOTICE 'PASS the score reads no plan, entitlement, billing, wallet or promotion, and Free vs Pro moves nothing';
    -- #endregion

    -- #region 7. Atomic parts (Decision #687): the profile step's five parts are its points, part for part
    UPDATE org.users_public SET headline = '' WHERE user_id = v_ren;
    v_doc := search.fn_compute_freelancer_discovery_score(v_ren);
    SELECT i INTO v_before FROM jsonb_array_elements(v_doc -> 'checklist') i WHERE i ->> 'id' = 'setup_profile';
    IF (
        SELECT array_agg(x.p ->> 'id' ORDER BY x.n)
        FROM jsonb_array_elements(v_before -> 'parts') WITH ORDINALITY AS x(p, n)
    ) IS DISTINCT FROM ARRAY['photo', 'headline', 'bio', 'skills', 'hours'] THEN
        RAISE EXCEPTION 'FAIL the profile step''s parts are not photo, headline, bio, skills, hours: %', v_before -> 'parts';
    END IF;
    IF (SELECT sum((p ->> 'points')::integer) FROM jsonb_array_elements(v_before -> 'parts') p)
            <> (v_before ->> 'points')::integer
        OR (
            SELECT COALESCE(sum((p ->> 'points')::integer) FILTER (WHERE (p ->> 'done')::boolean), 0)
            FROM jsonb_array_elements(v_before -> 'parts') p
        ) <> (v_before ->> 'earned')::integer THEN
        RAISE EXCEPTION 'FAIL the parts do not add up to the step: %', v_before;
    END IF;
    IF (SELECT (p ->> 'done')::boolean FROM jsonb_array_elements(v_before -> 'parts') p WHERE p ->> 'id' = 'headline')
        OR (SELECT p ->> 'href' FROM jsonb_array_elements(v_before -> 'parts') p WHERE p ->> 'id' = 'headline')
            NOT LIKE '/@renkoda#headline'
        OR (SELECT p ->> 'href' FROM jsonb_array_elements(v_before -> 'parts') p WHERE p ->> 'id' = 'bio')
            NOT LIKE '/@renkoda#story' THEN
        RAISE EXCEPTION 'FAIL a cleared headline left its part done, or the headline and bio do not open #headline and #story (Decision #689): %', v_before -> 'parts';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_doc -> 'checklist') i
        WHERE i ->> 'id' <> 'setup_profile' AND jsonb_array_length(COALESCE(i -> 'parts', '[]'::jsonb)) > 0
    ) OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(search.fn_compute_team_discovery_score(v_team) -> 'checklist') i
        WHERE i ->> 'id' <> 'setup_team_profile' AND jsonb_array_length(COALESCE(i -> 'parts', '[]'::jsonb)) > 0
    ) THEN
        RAISE EXCEPTION 'FAIL a step other than a profile step (the freelancer''s, the team''s) carries parts';
    END IF;
    RAISE NOTICE 'PASS the profile step''s five parts sum to its points and earn as its facts do';
    -- #endregion

    -- #region 8. The first offers (Decision #689): three alternatives, any one finishes setup
    v_doc := search.fn_compute_freelancer_discovery_score(v_ren);
    IF (
        SELECT array_agg(ARRAY[x.i ->> 'id', x.i ->> 'points', COALESCE(x.i ->> 'group', '')] ORDER BY x.n)
        FROM jsonb_array_elements(v_doc -> 'checklist') WITH ORDINALITY AS x(i, n)
        WHERE x.i ->> 'id' LIKE 'setup_first_%'
    ) IS DISTINCT FROM ARRAY[
        ARRAY['setup_first_service', '5', 'first_offer'],
        ARRAY['setup_first_product', '4', 'first_offer'],
        ARRAY['setup_first_proposal', '4', 'first_offer']
    ] THEN
        RAISE EXCEPTION 'FAIL a freelancer''s first offers are not service 5 · product 4 · proposal 4 in the first_offer group: %', v_doc -> 'checklist';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_doc -> 'checklist') i
        WHERE i ->> 'id' NOT LIKE 'setup_first_%' AND i ->> 'group' IS NOT NULL
    ) OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(search.fn_compute_team_discovery_score(v_team) -> 'checklist') i
        WHERE i ->> 'group' IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'FAIL a step other than a freelancer''s first offers is an alternative';
    END IF;
    -- The rule itself, on a synthetic checklist: two required steps done and one of three offers.
    v_before := jsonb_build_array(
        search.fn_discovery_step('a', 'A', '', 10, 10, '/a'),
        search.fn_discovery_step('b', 'B', '', 17, 17, '/b'),
        search.fn_discovery_step('s', 'S', '', 5, 0, '/s', NULL, '[]'::jsonb, 'first_offer'),
        search.fn_discovery_step('p', 'P', '', 4, 4, '/p', NULL, '[]'::jsonb, 'first_offer'),
        search.fn_discovery_step('q', 'Q', '', 4, 0, '/q', NULL, '[]'::jsonb, 'first_offer')
    );
    v_doc := search.fn_discovery_doc('freelancer', v_ren, 'renkoda', ARRAY[]::text[], v_before,
        jsonb_build_array(jsonb_build_object('earned', 20)));
    IF v_doc ->> 'phase' <> 'growth' OR (v_doc ->> 'setup_points')::integer <> 31
        OR (v_doc ->> 'score')::integer <> 51 THEN
        RAISE EXCEPTION 'FAIL one first offer did not finish setup, or its points were miscounted: %', v_doc;
    END IF;
    v_before := jsonb_set(v_before, '{3,completed}', 'false'::jsonb);
    v_before := jsonb_set(v_before, '{3,earned}', '0'::jsonb);
    v_doc := search.fn_discovery_doc('freelancer', v_ren, 'renkoda', ARRAY[]::text[], v_before,
        jsonb_build_array(jsonb_build_object('earned', 20)));
    IF v_doc ->> 'phase' <> 'setup' OR (v_doc ->> 'score')::integer <> 27 THEN
        RAISE EXCEPTION 'FAIL setup finished with no first offer, or growth counted during setup: %', v_doc;
    END IF;
    v_before := jsonb_set(v_before, '{1,completed}', 'false'::jsonb);
    v_before := jsonb_set(v_before, '{4,completed}', 'true'::jsonb);
    v_doc := search.fn_discovery_doc('freelancer', v_ren, 'renkoda', ARRAY[]::text[], v_before,
        jsonb_build_array(jsonb_build_object('earned', 20)));
    IF v_doc ->> 'phase' <> 'setup' THEN
        RAISE EXCEPTION 'FAIL an offer stood in for a required step: %', v_doc;
    END IF;
    RAISE NOTICE 'PASS a freelancer''s first offers are three alternatives with their own points; any one finishes setup, none stands in for a required step';
    -- #endregion

    -- #region 9. The journey (Decision #690): every step names its phase, in the journey's order, and
    -- identity and payout are two steps that earn apart
    v_doc := search.fn_compute_freelancer_discovery_score(v_ren);
    IF (
        SELECT array_agg(ARRAY[x.i ->> 'id', x.i ->> 'points', COALESCE(x.i ->> 'stage', '')] ORDER BY x.n)
        FROM jsonb_array_elements(v_doc -> 'checklist') WITH ORDINALITY AS x(i, n)
    ) IS DISTINCT FROM ARRAY[
        ARRAY['setup_account', '5', 'account'],
        ARRAY['setup_profile', '10', 'trust'],
        ARRAY['setup_identity', '6', 'trust'],
        ARRAY['setup_payout', '6', 'trust'],
        ARRAY['setup_first_service', '5', 'go_live'],
        ARRAY['setup_first_product', '4', 'go_live'],
        ARRAY['setup_first_proposal', '4', 'go_live']
    ] THEN
        RAISE EXCEPTION 'FAIL a freelancer''s steps are not account · profile · identity · payout · three offers with their phases: %', v_doc -> 'checklist';
    END IF;
    IF (
        SELECT array_agg(ARRAY[x.i ->> 'id', x.i ->> 'points', x.i ->> 'stage'] ORDER BY x.n)
        FROM jsonb_array_elements(search.fn_compute_team_discovery_score(v_team) -> 'checklist')
            WITH ORDINALITY AS x(i, n)
    ) IS DISTINCT FROM ARRAY[
        ARRAY['setup_team_profile', '8', 'trust'],
        ARRAY['setup_roster', '12', 'trust'],
        ARRAY['setup_team_payout', '4', 'trust'],
        ARRAY['setup_team_publish', '3', 'go_live'],
        ARRAY['setup_first_offer', '13', 'go_live']
    ] THEN
        RAISE EXCEPTION 'FAIL a team''s steps are not profile · roster · payout split (Profile & trust) · publish · first offer (Go live) with their points (Decision #719)';
    END IF;
    UPDATE org.freelancer_profiles
    SET kyc_status = 'verified'::finance.kyc_status, payout_ready = false
    WHERE user_id = v_ren;
    v_doc := search.fn_compute_freelancer_discovery_score(v_ren);
    IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_doc -> 'checklist') i
        WHERE i ->> 'id' = 'setup_identity' AND (i ->> 'earned')::integer = 6 AND (i ->> 'completed')::boolean
    ) OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_doc -> 'checklist') i
        WHERE i ->> 'id' = 'setup_payout' AND (i ->> 'earned')::integer = 0
            AND i ->> 'href' = '/settings/verification#payouts'
    ) OR (
        SELECT count(*) FROM jsonb_array_elements(v_doc -> 'checklist') i WHERE i ->> 'unlocks' = 'explore'
    ) <> 2 OR NOT (v_doc -> 'blockers') ? 'payout' OR (v_doc -> 'blockers') ? 'identity' THEN
        RAISE EXCEPTION 'FAIL a verified identity with no payout account did not split 6 · 0, or the gate disagrees: %', v_doc;
    END IF;
    RAISE NOTICE 'PASS every step names its journey phase in order; identity and payout earn apart and each opens Explore';
    -- #endregion
END $$;

ROLLBACK;
