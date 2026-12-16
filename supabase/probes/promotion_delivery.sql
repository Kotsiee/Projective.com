-- =============================================================================================
-- Probe: what a promotion delivers — the server's board and viewer state, the one writer of shown,
-- clicked and hidden cards, the attributed click, the hourly scan, the daily rollup, the weekly price
-- and the operator's report (00001178, Decision #770; finance-model.md §16.10).
--
--   1. Only the service role reads the board or a viewer's state or records an event; the report is an
--      operator's.
--   2. A shown card is one view per visitor; a seller's own view is not recorded; nothing about a
--      13-17 account is.
--   3. A click counts once per signed-in adult per week, half of one from a related search; a guest's,
--      the seller's own, a repeat and one on a paused or finished flight are kept with the reason.
--   4. A flight ends at its tenth counted click.
--   5. The caps, the click and hide mutes, and the viewer's own listings reach the viewer state.
--   6. The board says how far behind a flight is, holds it at its daily ceiling, steps a dominant one
--      back, and leaves out a seller under the floor.
--   7. An abnormal click rate pauses a flight, credits its clicks and lifts itself; a low one does not.
--   8. The rollup totals a day once however often it runs, and the seller's read survives the sweep.
--   9. A page opened from a promoted card is not the viewer's taste.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/promotion_delivery.sql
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

-- A live plan flight of `p_quota` clicks on a listing, started `p_days` ago.
CREATE FUNCTION pg_temp.flight(p_listing uuid, p_quota integer, p_days numeric) RETURNS uuid LANGUAGE sql AS $$
    INSERT INTO marketplace.promoted_placements (sponsor_user_id, entity_type, entity_id, surface, niche, starts_at, ends_at, clicks_quota)
    SELECT l.owner_user_id, l.kind::text, COALESCE(l.service_blueprint_id, l.product_id), 'explore_results', 'probe:niche',
           now() - p_days * interval '1 day', now() + interval '20 days', p_quota
      FROM catalogue.listings l WHERE l.id = p_listing
    RETURNING id;
$$;
-- One event through the writer, with a nonce of its own unless given. NULL viewer = a guest.
CREATE FUNCTION pg_temp.send(p_flight uuid, p_kind text, p_viewer uuid, p_nonce text DEFAULT NULL, p_tier text DEFAULT 'match')
RETURNS jsonb LANGUAGE sql AS $$
    SELECT marketplace.record_promotion_events(p_viewer, 'probe-session', jsonb_build_array(jsonb_build_object(
        'placement_id', p_flight, 'kind', p_kind, 'tier', p_tier, 'surface', 'explore_results', 'niche', 'probe:niche',
        'similarity', 0.41, 'position', 0, 'nonce', COALESCE(p_nonce, replace(gen_random_uuid()::text, '-', '')))));
$$;
CREATE FUNCTION pg_temp.last_reason(p_flight uuid) RETURNS text LANGUAGE sql AS $$
    SELECT COALESCE(e.uncounted_reason, 'counted ' || e.counted) FROM marketplace.promotion_events e
     WHERE e.placement_id = p_flight AND e.kind = 'click' ORDER BY e.ctid DESC LIMIT 1;
$$;

DO $$
DECLARE
    v_people uuid[];
    v_listing catalogue.listings;
    v_member uuid;
    v_i integer := 0;
BEGIN
    DELETE FROM marketplace.promoted_placements;
    -- A team listing with a second active member, so "the seller's own" reaches the whole team.
    SELECT l.* INTO v_listing FROM catalogue.listings l
     WHERE l.status = 'published' AND l.owner_team_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.team_id = l.owner_team_id AND tm.status = 'active' AND tm.user_id <> l.owner_user_id)
     ORDER BY l.id LIMIT 1;
    SELECT tm.user_id INTO v_member FROM org.team_members tm
     WHERE tm.team_id = v_listing.owner_team_id AND tm.status = 'active' AND tm.user_id <> v_listing.owner_user_id ORDER BY tm.user_id LIMIT 1;
    PERFORM set_config('probe.listing', v_listing.id::text, true), set_config('probe.owner', v_listing.owner_user_id::text, true),
            set_config('probe.member', v_member::text, true), set_config('probe.team', v_listing.owner_team_id::text, true),
            set_config('probe.entity', COALESCE(v_listing.service_blueprint_id, v_listing.product_id)::text, true);
    -- A personal listing of another seller.
    PERFORM set_config('probe.other', (SELECT l.id::text FROM catalogue.listings l
        WHERE l.status = 'published' AND l.owner_team_id IS NULL AND l.owner_user_id <> v_listing.owner_user_id ORDER BY l.id LIMIT 1), true);
    -- Twelve adults who sell neither listing and are not on the team.
    SELECT array_agg(x.user_id) INTO v_people FROM (
        SELECT u.user_id FROM org.users_public u
         WHERE NOT org.fn_is_minor(u.user_id)
           AND u.user_id <> v_listing.owner_user_id
           AND u.user_id <> (SELECT l.owner_user_id FROM catalogue.listings l WHERE l.id = pg_temp.id('other'))
           AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.user_id = u.user_id AND tm.team_id = v_listing.owner_team_id)
         ORDER BY u.user_id LIMIT 12) x;
    IF cardinality(v_people) < 12 OR v_member IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: % adults, member %', cardinality(v_people), v_member;
    END IF;
    FOR v_i IN 1..12 LOOP PERFORM set_config('probe.v' || v_i, v_people[v_i]::text, true); END LOOP;
    -- v12 is 15 for the length of this probe.
    UPDATE org.users_public SET dob = (now() - interval '15 years')::date WHERE user_id = v_people[12];
    PERFORM pg_temp.ok(org.fn_is_minor(v_people[12]), 'fixture: a 15-year-old viewer');
END $$;
-- #endregion

-- #region 1. Who may call what
DO $$
DECLARE
    v_sql text;
    v_role text;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        FOREACH v_sql IN ARRAY ARRAY['SELECT marketplace.promotion_board()', 'SELECT marketplace.promotion_viewer_state(gen_random_uuid())',
            'SELECT marketplace.record_promotion_events(gen_random_uuid(), ''probe-session'', ''[{}]'')', 'SELECT marketplace.record_promotion_slots(''[]'')',
            'SELECT marketplace.fn_scan_promotions()', 'SELECT marketplace.fn_sale_share_bp(gen_random_uuid())', 'SELECT finance.fn_settle_promotions()',
            'SELECT 1 FROM marketplace.promotion_events', 'SELECT 1 FROM marketplace.promotion_mutes', 'SELECT 1 FROM marketplace.promotion_rate_cards',
            'SELECT 1 FROM finance.promotion_charges', 'INSERT INTO marketplace.promotion_slots DEFAULT VALUES'] LOOP
            BEGIN
                EXECUTE format('SET LOCAL ROLE %I', v_role);
                EXECUTE v_sql;
                RESET ROLE;
                RAISE EXCEPTION 'FAIL % ran: %', v_role, v_sql;
            EXCEPTION WHEN insufficient_privilege THEN RESET ROLE;
            END;
        END LOOP;
    END LOOP;
    PERFORM pg_temp.ok(true, '1 no client role reads the board, a viewer or an event, or records one');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('v1'), 'role', 'authenticated')::text, true);
    BEGIN
        PERFORM marketplace.read_promotion_report(28);
        RAISE EXCEPTION 'FAIL 1 a person who is no operator read the report';
    EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok(true, '1 the report is an operator''s (42501)');
    END;
    PERFORM set_config('request.jwt.claims', '', true);
    FOREACH v_sql IN ARRAY ARRAY['NULL', '''{}''', '''[]'''] LOOP
        BEGIN
            EXECUTE format('SELECT marketplace.record_promotion_events(NULL, ''probe-session'', %s::jsonb)', v_sql);
            RAISE EXCEPTION 'FAIL 1 a malformed batch was taken: %', v_sql;
        EXCEPTION WHEN invalid_parameter_value THEN NULL;
        END;
    END LOOP;
    PERFORM pg_temp.ok(true, '1 a malformed batch is refused whole (22023)');
END $$;
-- #endregion

-- #region 2 and 3. What is recorded and what counts
DO $$
DECLARE
    f uuid := pg_temp.flight(pg_temp.id('listing'), 10, 1);
    v_state jsonb;
BEGIN
    PERFORM set_config('probe.f', f::text, true);
    PERFORM pg_temp.ok(pg_temp.send(f, 'view', pg_temp.id('v1'), 'nonce-one') ->> 'stored' = '1'
        AND pg_temp.send(f, 'view', pg_temp.id('v1'), 'nonce-one') ->> 'stored' = '0', '2 one shown card is one view');
    PERFORM pg_temp.ok(pg_temp.send(f, 'view', NULL) ->> 'stored' = '1', '2 a guest''s view is recorded');
    PERFORM pg_temp.ok(pg_temp.send(f, 'view', pg_temp.id('owner')) ->> 'stored' = '0'
        AND pg_temp.send(f, 'view', pg_temp.id('member')) ->> 'stored' = '0', '2 the seller''s team does not inflate its own views');
    PERFORM pg_temp.ok(pg_temp.send(f, 'view', pg_temp.id('v12')) ->> 'stored' = '0' AND pg_temp.send(f, 'click', pg_temp.id('v12')) ->> 'stored' = '0'
        AND pg_temp.send(f, 'hide', pg_temp.id('v12')) ->> 'stored' = '0', '2 nothing a 13-17 account sends is stored');
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM marketplace.promotion_mutes WHERE viewer_user_id = pg_temp.id('v12'))
        AND NOT EXISTS (SELECT 1 FROM marketplace.promotion_events WHERE viewer_user_id = pg_temp.id('v12')), '2 nothing about a 13-17 account is recorded');
    v_state := marketplace.promotion_viewer_state(pg_temp.id('v12'));
    PERFORM pg_temp.ok((v_state ->> 'restricted')::boolean, '2 and they are shown nothing');

    PERFORM pg_temp.send(f, 'click', pg_temp.id('v1'), 'nonce-one');
    PERFORM pg_temp.ok(pg_temp.last_reason(f) = 'counted 1.00', '3 a signed-in adult''s click counts one');
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v1'));
    PERFORM pg_temp.ok(pg_temp.last_reason(f) = 'repeat', '3 their second within a week does not');
    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '7 days 1 minute' WHERE viewer_user_id = pg_temp.id('v1') AND kind = 'click';
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v1'));
    PERFORM pg_temp.ok(pg_temp.last_reason(f) = 'counted 1.00', '3 but one a week later does');
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v2'), NULL, 'related');
    PERFORM pg_temp.ok(pg_temp.last_reason(f) = 'counted 0.50', '3 a click on a related search counts half');
    PERFORM pg_temp.send(f, 'click', NULL);
    PERFORM pg_temp.ok(pg_temp.last_reason(f) = 'guest', '3 a guest''s click is free');
    PERFORM pg_temp.send(f, 'click', pg_temp.id('member'));
    PERFORM pg_temp.ok(pg_temp.last_reason(f) = 'own', '3 a teammate''s click is free');
    UPDATE marketplace.promoted_placements SET paused_at = now(), paused_reason = 'click_rate' WHERE id = f;
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v3'));
    PERFORM pg_temp.ok(pg_temp.last_reason(f) = 'paused', '3 a click on a paused flight is free');
    UPDATE marketplace.promoted_placements SET paused_at = NULL, paused_reason = NULL WHERE id = f;
    PERFORM pg_temp.ok((SELECT clicks_delivered FROM marketplace.promoted_placements WHERE id = f) = 2.5, '3 the flight has delivered 2.5 clicks');

    -- 5. What each of them is not shown again.
    v_state := marketplace.promotion_viewer_state(pg_temp.id('v1'));
    PERFORM pg_temp.ok(v_state -> 'muted' ? pg_temp.id('entity')::text, '5 a click mutes the listing for a week');
    PERFORM pg_temp.ok(marketplace.promotion_viewer_state(pg_temp.id('v4')) -> 'capped' = '[]'::jsonb, '5 a new viewer is capped on nothing');
    PERFORM pg_temp.send(f, 'view', pg_temp.id('v4')), pg_temp.send(f, 'view', pg_temp.id('v4'));
    PERFORM pg_temp.ok(marketplace.promotion_viewer_state(pg_temp.id('v4')) -> 'capped' ? f::text, '5 two views in a day cap the flight for them');
    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '25 hours' WHERE viewer_user_id = pg_temp.id('v4');
    PERFORM pg_temp.ok(NOT marketplace.promotion_viewer_state(pg_temp.id('v4')) -> 'capped' ? f::text, '5 and free it a day later');
    PERFORM pg_temp.send(f, 'view', pg_temp.id('v4')) FROM generate_series(1, 3);
    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '30 hours' WHERE viewer_user_id = pg_temp.id('v4');
    PERFORM pg_temp.ok(marketplace.promotion_viewer_state(pg_temp.id('v4')) -> 'capped' ? f::text, '5 five in a week cap it again');
    PERFORM pg_temp.send(f, 'hide', pg_temp.id('v5'));
    PERFORM pg_temp.ok((SELECT reason = 'hide' AND muted_until = now() + interval '90 days' FROM marketplace.promotion_mutes WHERE viewer_user_id = pg_temp.id('v5')),
        '5 "Hide this" lasts 90 days');
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v5'));
    PERFORM pg_temp.ok((SELECT muted_until = now() + interval '90 days' FROM marketplace.promotion_mutes WHERE viewer_user_id = pg_temp.id('v5')),
        '5 and a later click never shortens it');
    v_state := marketplace.promotion_viewer_state(pg_temp.id('member'));
    PERFORM pg_temp.ok(v_state -> 'owners' ? ('team:' || pg_temp.id('team')) AND v_state -> 'owners' ? ('user:' || pg_temp.id('member')),
        '5 a person''s own and their teams'' listings are named as theirs');
END $$;
-- #endregion

-- #region 4. The tenth click
DO $$
DECLARE
    f uuid := pg_temp.flight(pg_temp.id('other'), 10, 1);
BEGIN
    UPDATE marketplace.promoted_placements SET clicks_delivered = 9 WHERE id = f;
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v1'));
    PERFORM pg_temp.ok((SELECT marketplace.fn_promotion_state(pp) = 'delivered' AND pp.clicks_delivered = 10 FROM marketplace.promoted_placements pp WHERE id = f),
        '4 the tenth counted click ends the flight');
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v2'));
    PERFORM pg_temp.ok(pg_temp.last_reason(f) = 'ended', '4 an eleventh is free');
    DELETE FROM marketplace.promoted_placements WHERE id = f;
END $$;
-- #endregion

-- #region 6. The board
CREATE FUNCTION pg_temp.on_board(p_flight uuid) RETURNS jsonb LANGUAGE sql AS $$
    SELECT e FROM jsonb_array_elements(marketplace.promotion_board() -> 'flights') e WHERE e ->> 'id' = p_flight::text;
$$;
DO $$
DECLARE
    f uuid := pg_temp.id('f');
    g uuid := pg_temp.flight(pg_temp.id('other'), 10, 5);
    v_board jsonb := marketplace.promotion_board();
BEGIN
    PERFORM pg_temp.ok(v_board -> 'dials' ->> 'match_min' = '0.34' AND v_board -> 'dials' -> 'personal' = 'false'::jsonb, '6 the board carries the dials, with personal placements off');
    -- Five days into seven with nothing delivered: 10 / (2/7 x 10) = 3.5 times even.
    PERFORM pg_temp.ok((pg_temp.on_board(g) ->> 'need')::numeric BETWEEN 3.49 AND 3.51, '6 a flight behind its week needs more: ' || (pg_temp.on_board(g) ->> 'need'));
    UPDATE marketplace.promoted_placements SET clicks_delivered = 9.5 WHERE id = g;
    PERFORM pg_temp.ok((pg_temp.on_board(g) ->> 'need')::numeric = 0.25, '6 one nearly done needs least');
    UPDATE marketplace.promoted_placements SET clicks_delivered = 0 WHERE id = g;
    -- f took 1.5 counted clicks today: 10 a week at 1.5 times even is 3 a day.
    PERFORM pg_temp.ok(pg_temp.on_board(f) -> 'held' = 'false'::jsonb, '6 under its daily ceiling a flight runs');
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v6')), pg_temp.send(f, 'click', pg_temp.id('v7'));
    PERFORM pg_temp.ok(pg_temp.on_board(f) -> 'held' = 'true'::jsonb, '6 at three clicks in a day it is held');
    PERFORM pg_temp.ok((pg_temp.on_board(f) ->> 'turn')::integer = 1 AND (pg_temp.on_board(g) ->> 'turn')::integer = 0, '6 past its share of the niche''s clicks it gives way');
    INSERT INTO org.entity_standing (subject_type, subject_id, level, reliability_efficiency) VALUES ('team', pg_temp.id('team'), 1, 0.39)
    ON CONFLICT (subject_type, subject_id) DO UPDATE SET reliability_efficiency = 0.39;
    PERFORM pg_temp.ok(pg_temp.on_board(f) IS NULL, '6 a seller under the floor leaves the board');
    UPDATE org.entity_standing SET reliability_efficiency = 0.5 WHERE subject_id = pg_temp.id('team');
    UPDATE catalogue.listings SET status = 'paused' WHERE id = pg_temp.id('listing');
    PERFORM pg_temp.ok(pg_temp.on_board(f) IS NULL, '6 so does an unpublished listing');
    UPDATE catalogue.listings SET status = 'published' WHERE id = pg_temp.id('listing');
    PERFORM pg_temp.ok(pg_temp.on_board(f) ->> 'owner' = 'team:' || pg_temp.id('team'), '6 and the board names the seller, for one card a seller a rail');
    DELETE FROM marketplace.promoted_placements WHERE id = g;
END $$;
-- #endregion

-- #region 7. The click-rate scan
DO $$
DECLARE
    f uuid := pg_temp.flight(pg_temp.id('other'), 40, 1);
    i integer;
BEGIN
    UPDATE catalogue.listings SET promoted = true WHERE id = pg_temp.id('other');
    FOR i IN 1..8 LOOP
        PERFORM pg_temp.send(f, 'view', pg_temp.id('v' || i)) FROM generate_series(1, 4);
        PERFORM pg_temp.send(f, 'click', pg_temp.id('v' || i));
    END LOOP;
    PERFORM marketplace.fn_scan_promotions();
    PERFORM pg_temp.ok((SELECT paused_at IS NULL AND clicks_delivered = 8 FROM marketplace.promoted_placements WHERE id = f), '7 8 clicks on 32 views, exactly a quarter, is left alone');
    -- Guests pressing it cannot pause a rival: they are not in the rate.
    PERFORM marketplace.record_promotion_events(NULL, 'probe-guest-' || n, jsonb_build_array(jsonb_build_object('placement_id', f, 'kind', 'click',
        'tier', 'match', 'surface', 'explore_results', 'niche', 'probe:niche', 'nonce', 'guest-nonce-' || n))) FROM generate_series(1, 50) n;
    PERFORM marketplace.fn_scan_promotions();
    PERFORM pg_temp.ok((SELECT paused_at IS NULL FROM marketplace.promoted_placements WHERE id = f), '7 fifty guest clicks do not pause it');
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v9'));
    PERFORM pg_temp.ok(marketplace.fn_scan_promotions() ->> 'paused' = '1', '7 one more signed-in click, over a quarter, does');
    PERFORM pg_temp.ok((SELECT marketplace.fn_promotion_state(pp) = 'paused' AND paused_reason = 'click_rate' AND clicks_delivered = 0 FROM marketplace.promoted_placements pp WHERE id = f)
        AND NOT EXISTS (SELECT 1 FROM marketplace.promotion_events WHERE placement_id = f AND kind = 'click' AND reversed_at IS NULL AND counted > 0),
        '7 and every click in the hold is credited');
    UPDATE marketplace.promoted_placements SET paused_at = now() - interval '24 hours' WHERE id = f;
    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '49 hours' WHERE placement_id = f;
    PERFORM pg_temp.ok(marketplace.fn_scan_promotions() ->> 'resumed' = '1', '7 the scan resumes it after a day');
    PERFORM pg_temp.ok((SELECT marketplace.fn_promotion_state(pp) = 'live' AND ends_at = now() + interval '21 days' FROM marketplace.promoted_placements pp WHERE id = f),
        '7 and it runs again, with the day added back');
    UPDATE marketplace.promoted_placements SET cancelled_at = now() WHERE id = f;
    PERFORM marketplace.fn_scan_promotions();
    PERFORM pg_temp.ok(NOT (SELECT promoted FROM catalogue.listings WHERE id = pg_temp.id('other')), '7 the scan clears a stale console flag');
END $$;
-- #endregion

-- #region 8. The rollup, the sweep and the report
DO $$
DECLARE
    f uuid := pg_temp.id('f');
    v_before jsonb;
    v_after jsonb;
    v_report jsonb;
    v_totals text;
BEGIN
    DELETE FROM marketplace.promotion_slots;
    PERFORM marketplace.record_promotion_slots('[{"surface":"explore_results","niche":"probe:niche","outcome":"match","slots":3},
        {"surface":"explore_results","niche":"probe:niche","outcome":"no_supply","slots":2}]');
    PERFORM marketplace.record_promotion_slots('[{"surface":"explore_results","niche":"probe:niche","outcome":"match","slots":4}]');
    PERFORM pg_temp.ok((SELECT slots FROM marketplace.promotion_slots WHERE outcome = 'match') = 7, '8 slot counts add up');
    SELECT marketplace.fn_promotion_view(pp) INTO v_before FROM marketplace.promoted_placements pp WHERE id = f;
    PERFORM marketplace.fn_roll_up_promotions();
    SELECT string_agg(d::text, ',' ORDER BY d.day, d.tier) INTO v_totals FROM marketplace.promotion_daily d;
    PERFORM marketplace.fn_roll_up_promotions();
    PERFORM pg_temp.ok(v_totals = (SELECT string_agg(d::text, ',' ORDER BY d.day, d.tier) FROM marketplace.promotion_daily d), '8 the rollup can run twice');
    SELECT marketplace.fn_promotion_view(pp) INTO v_after FROM marketplace.promoted_placements pp WHERE id = f;
    -- v1's first click was moved 7 days back, past the rollup's four days: only its own day is missing.
    PERFORM pg_temp.ok((v_after ->> 'views') = (v_before ->> 'views') AND (v_after ->> 'clicks')::integer >= (v_before ->> 'clicks')::integer - 2,
        format('8 the seller reads the same totals from the rollup (%s views, %s clicks)', v_after ->> 'views', v_after ->> 'clicks'));

    INSERT INTO ops.admin_users (user_id) VALUES (pg_temp.id('v11')) ON CONFLICT DO NOTHING;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('v11'), 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    v_report := marketplace.read_promotion_report(90);
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM pg_temp.ok((SELECT (e ->> 'slots')::integer FROM jsonb_array_elements(v_report -> 'slots') e WHERE e ->> 'outcome' = 'match') = 7
        AND v_report -> 'uncounted' @> '[{"reason": "guest"}]' AND v_report::text NOT LIKE '%' || pg_temp.id('v1') || '%', '8 an operator reads counts, and no person');

    UPDATE marketplace.promotion_events SET occurred_at = now() - interval '91 days' WHERE placement_id = f;
    PERFORM marketplace.fn_roll_up_promotions();
    PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM marketplace.promotion_events WHERE placement_id = f AND kind <> 'click')
        AND EXISTS (SELECT 1 FROM marketplace.promotion_events WHERE placement_id = f AND kind = 'click'), '8 views are swept after 90 days; clicks, what was charged, are kept');
    UPDATE catalogue.listings SET status = 'paused' WHERE id = pg_temp.id('listing');
    PERFORM marketplace.fn_roll_up_promotions();
    PERFORM pg_temp.ok((SELECT marketplace.fn_promotion_state(pp) = 'stopped' FROM marketplace.promoted_placements pp WHERE id = f), '8 an unpublished listing''s flight stops');
END $$;
-- #endregion

-- #region 9. Paying for a click never shapes organic results
DO $$
DECLARE
    f uuid := pg_temp.flight(pg_temp.id('other'), 10, 0);
    v_entity uuid := (SELECT entity_id FROM marketplace.promoted_placements WHERE id = f);
BEGIN
    PERFORM pg_temp.send(f, 'click', pg_temp.id('v10'));
    PERFORM pg_temp.ok(marketplace.fn_is_promoted_view(pg_temp.id('v10'), 'view', v_entity, now() - interval '5 seconds')
        AND NOT marketplace.fn_is_promoted_view(pg_temp.id('v10'), 'view', v_entity, now() + interval '31 minutes')
        AND NOT marketplace.fn_is_promoted_view(pg_temp.id('v10'), 'save', v_entity, now())
        AND NOT marketplace.fn_is_promoted_view(pg_temp.id('v11'), 'view', v_entity, now()), '9 only the page that click opened is left out, and only for that viewer');
    PERFORM pg_temp.ok(pg_get_functiondef('search.fn_nearest_for_viewer(text[],uuid[],integer)'::regprocedure) LIKE '%fn_is_promoted_view%fn_is_promoted_view%',
        '9 and the viewer''s nearest listings leave it out of both counts');
END $$;
-- #endregion

ROLLBACK;
