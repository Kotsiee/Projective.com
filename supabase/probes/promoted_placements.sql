-- =============================================================================================
-- Probe: promoted placements — marketplace.promote_listing, stop_listing_promotion,
-- get_listing_promotion and the retired discovery_boost entitlement (00001176, Decision #454), the
-- placements a seller's Standing earns each quarter beside the plan's slot (Decision #764), and the gates
-- a flight passes: quality, cooldown, the plan's interval, the niche's queue and the switches (Decision
-- #770). What a flight delivers is promotion_delivery.sql; what it costs, promotion_billing.sql.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/promoted_placements.sql
--
-- Every expected refusal is asserted by its SQLSTATE. Fixtures are discovered from the seed
-- (npm run db:reset); no ids are hard-coded.
-- =============================================================================================

BEGIN;

CREATE FUNCTION pg_temp.stand(p_type text, p_subject uuid, p_level integer) RETURNS void LANGUAGE sql AS $$
    INSERT INTO org.entity_standing (subject_type, subject_id, level) VALUES (p_type::org.standing_subject, p_subject, p_level)
    ON CONFLICT (subject_type, subject_id) DO UPDATE SET level = EXCLUDED.level;
$$;

-- #region 0. Fixtures (as postgres)
-- An adult entitled person with two published personal listings; an adult unentitled person with one;
-- an adult stranger who manages neither; an entitled team with two published listings and the member
-- who created them.
DO $$
DECLARE
    v_pro uuid;
    v_pro_a uuid;
    v_pro_b uuid;
    v_free uuid;
    v_free_listing uuid;
    v_stranger uuid;
    v_team uuid;
    v_team_member uuid;
    v_team_a uuid;
    v_team_b uuid;
BEGIN
    SELECT l.owner_user_id INTO v_pro
      FROM catalogue.listings l
     WHERE l.owner_team_id IS NULL AND l.status = 'published'
       AND finance.fn_has_entitlement('user', l.owner_user_id, 'promoted_placement')
       AND NOT org.fn_is_minor(l.owner_user_id)
     GROUP BY l.owner_user_id HAVING count(*) >= 2
     ORDER BY l.owner_user_id LIMIT 1;
    SELECT l.id INTO v_pro_a FROM catalogue.listings l
     WHERE l.owner_user_id = v_pro AND l.owner_team_id IS NULL AND l.status = 'published' ORDER BY l.id LIMIT 1;
    SELECT l.id INTO v_pro_b FROM catalogue.listings l
     WHERE l.owner_user_id = v_pro AND l.owner_team_id IS NULL AND l.status = 'published' AND l.id <> v_pro_a
     ORDER BY l.id LIMIT 1;

    SELECT l.owner_user_id, l.id INTO v_free, v_free_listing
      FROM catalogue.listings l
     WHERE l.owner_team_id IS NULL AND l.status = 'published'
       AND NOT finance.fn_has_entitlement('user', l.owner_user_id, 'promoted_placement')
       AND NOT org.fn_is_minor(l.owner_user_id)
     ORDER BY l.owner_user_id, l.id LIMIT 1;

    SELECT u.user_id INTO v_stranger FROM org.users_public u
     WHERE u.user_id NOT IN (v_pro, v_free) AND NOT org.fn_is_minor(u.user_id)
       AND NOT EXISTS (SELECT 1 FROM catalogue.listings l WHERE l.owner_user_id = u.user_id)
       AND NOT EXISTS (SELECT 1 FROM org.team_members tm WHERE tm.user_id = u.user_id)
     ORDER BY u.user_id LIMIT 1;

    SELECT l.owner_team_id, l.owner_user_id INTO v_team, v_team_member
      FROM catalogue.listings l
     WHERE l.owner_team_id IS NOT NULL AND l.status = 'published'
       AND finance.fn_has_entitlement('team', l.owner_team_id, 'promoted_placement')
       AND NOT org.fn_is_minor(l.owner_user_id)
     GROUP BY l.owner_team_id, l.owner_user_id HAVING count(*) >= 2
     ORDER BY l.owner_team_id LIMIT 1;
    SELECT l.id INTO v_team_a FROM catalogue.listings l
     WHERE l.owner_team_id = v_team AND l.status = 'published' ORDER BY l.id LIMIT 1;
    SELECT l.id INTO v_team_b FROM catalogue.listings l
     WHERE l.owner_team_id = v_team AND l.status = 'published' AND l.id <> v_team_a ORDER BY l.id LIMIT 1;

    IF v_pro_b IS NULL OR v_free_listing IS NULL OR v_stranger IS NULL OR v_team_b IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: pro=% pro_b=% free=% stranger=% team=% team_b=%',
            v_pro, v_pro_b, v_free, v_stranger, v_team, v_team_b;
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_team_member, 'role', 'authenticated')::text, true);
    IF NOT catalogue.fn_manages_listing(v_team_a) THEN
        RAISE EXCEPTION 'FAIL fixture: the team listing''s creator % cannot manage it', v_team_member;
    END IF;
    PERFORM set_config('request.jwt.claims', '', true);

    -- Regions 1 to 5 are about the plan's slot, so nobody has earned one of their own.
    PERFORM pg_temp.stand('freelancer', v_pro, 1);
    PERFORM pg_temp.stand('freelancer', v_free, 1);
    PERFORM pg_temp.stand('team', v_team, 1);

    -- Forget any click already delivered on this database: a plan waits only after one that delivered.
    UPDATE marketplace.promoted_placements SET clicks_delivered = 0 WHERE clicks_delivered > 0;

    -- Start the person's slot empty; the team keeps whatever the seed left live.
    UPDATE marketplace.promoted_placements pp SET cancelled_at = now()
      FROM catalogue.listings l
     WHERE l.owner_user_id = v_pro AND l.owner_team_id IS NULL
       AND pp.entity_id = COALESCE(l.service_blueprint_id, l.product_id)
       AND pp.cancelled_at IS NULL AND pp.starts_at <= now() AND pp.ends_at > now();

    PERFORM set_config('probe.pro', v_pro::text, true);
    PERFORM set_config('probe.pro_a', v_pro_a::text, true);
    PERFORM set_config('probe.pro_b', v_pro_b::text, true);
    PERFORM set_config('probe.free', v_free::text, true);
    PERFORM set_config('probe.free_listing', v_free_listing::text, true);
    PERFORM set_config('probe.stranger', v_stranger::text, true);
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.team_member', v_team_member::text, true);
    PERFORM set_config('probe.team_a', v_team_a::text, true);
    PERFORM set_config('probe.team_b', v_team_b::text, true);
    RAISE NOTICE 'fixture pro=% free=% stranger=% team=% member=%', v_pro, v_free, v_stranger, v_team, v_team_member;
END $$;
-- #endregion

-- #region 1. Grants — no guest door, no client call to the internals
SET LOCAL ROLE anon;
DO $$
DECLARE
    v_sql text;
BEGIN
    FOREACH v_sql IN ARRAY ARRAY[
        format('SELECT marketplace.promote_listing(%L, ''explore_results'')', current_setting('probe.pro_a')),
        format('SELECT marketplace.stop_listing_promotion(%L)', current_setting('probe.pro_a')),
        format('SELECT marketplace.get_listing_promotion(%L)', current_setting('probe.pro_a'))
    ] LOOP
        BEGIN
            EXECUTE v_sql;
            RAISE EXCEPTION 'FAIL anon executed: %', v_sql;
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS anon refused: %', v_sql;
        END;
    END LOOP;
    BEGIN
        INSERT INTO marketplace.promoted_placements (sponsor_user_id, entity_type, entity_id, ends_at)
        VALUES (current_setting('probe.pro')::uuid, 'product', gen_random_uuid(), now() + interval '1 day');
        RAISE EXCEPTION 'FAIL anon wrote the ledger';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS anon cannot write the ledger';
    END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.pro'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM marketplace.fn_open_listing_promotions(NULL, current_setting('probe.pro')::uuid);
        RAISE EXCEPTION 'FAIL authenticated called the live lookup';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS the live lookup is internal';
    END;
    BEGIN
        PERFORM marketplace.fn_promotion_flight();
        RAISE EXCEPTION 'FAIL authenticated called the flight length';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS the flight length is internal';
    END;
    BEGIN
        PERFORM marketplace.fn_earned_promotions(NULL, current_setting('probe.pro')::uuid);
        RAISE EXCEPTION 'FAIL authenticated read a seller''s earned promotions';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS the earned count is internal';
    END;
    BEGIN
        PERFORM marketplace.fn_promotion_allocation(NULL, current_setting('probe.pro')::uuid);
        RAISE EXCEPTION 'FAIL authenticated asked what a seller would spend';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS the allocation lookup is internal';
    END;
    BEGIN
        INSERT INTO marketplace.promoted_placements (sponsor_user_id, entity_type, entity_id, ends_at)
        VALUES (current_setting('probe.pro')::uuid, 'product', gen_random_uuid(), now() + interval '1 day');
        RAISE EXCEPTION 'FAIL a seller wrote the ledger directly';
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS a seller cannot write the ledger directly';
    END;
END $$;
RESET ROLE;
-- #endregion

-- #region 2. Refusals
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.free'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM marketplace.promote_listing(current_setting('probe.free_listing')::uuid, 'explore_results');
        RAISE EXCEPTION 'FAIL a seller without the entitlement promoted';
    EXCEPTION WHEN SQLSTATE 'PK402' THEN
        RAISE NOTICE 'PASS no entitlement refused PK402 (%)', SQLERRM;
    END;
    IF (marketplace.get_listing_promotion(current_setting('probe.free_listing')::uuid) ->> 'entitled')::boolean THEN
        RAISE EXCEPTION 'FAIL the read calls an unentitled seller entitled';
    END IF;
    RAISE NOTICE 'PASS the read reports entitled=false';
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.stranger'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM marketplace.promote_listing(current_setting('probe.pro_a')::uuid, 'explore_results');
        RAISE EXCEPTION 'FAIL a stranger promoted someone else''s listing';
    EXCEPTION WHEN SQLSTATE '42501' THEN
        RAISE NOTICE 'PASS a stranger refused 42501';
    END;
    BEGIN
        PERFORM marketplace.get_listing_promotion(current_setting('probe.pro_a')::uuid);
        RAISE EXCEPTION 'FAIL a stranger read another seller''s promotion';
    EXCEPTION WHEN SQLSTATE '42501' THEN
        RAISE NOTICE 'PASS a stranger cannot read it';
    END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.pro'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_surface text;
BEGIN
    FOREACH v_surface IN ARRAY ARRAY['view_rail', 'sidebar', NULL] LOOP
        BEGIN
            PERFORM marketplace.promote_listing(current_setting('probe.pro_a')::uuid, v_surface);
            RAISE EXCEPTION 'FAIL surface % accepted', v_surface;
        EXCEPTION WHEN SQLSTATE '22023' THEN
            RAISE NOTICE 'PASS surface % refused 22023', v_surface;
        END;
    END LOOP;
    BEGIN
        PERFORM marketplace.promote_listing(gen_random_uuid(), 'explore_results');
        RAISE EXCEPTION 'FAIL an unknown listing promoted';
    EXCEPTION WHEN SQLSTATE 'PB404' THEN
        RAISE NOTICE 'PASS unknown listing refused PB404';
    END;
    BEGIN
        PERFORM marketplace.stop_listing_promotion(current_setting('probe.pro_a')::uuid);
        RAISE EXCEPTION 'FAIL stopped a promotion that is not running';
    EXCEPTION WHEN SQLSTATE 'PC409' THEN
        RAISE NOTICE 'PASS nothing to stop refused PC409';
    END;
END $$;
RESET ROLE;

UPDATE catalogue.listings SET status = 'paused' WHERE id = current_setting('probe.pro_b')::uuid;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.pro'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM marketplace.promote_listing(current_setting('probe.pro_b')::uuid, 'explore_results');
        RAISE EXCEPTION 'FAIL an unpublished listing promoted';
    EXCEPTION WHEN SQLSTATE 'PG422' THEN
        RAISE NOTICE 'PASS unpublished refused PG422';
    END;
END $$;
RESET ROLE;
UPDATE catalogue.listings SET status = 'published' WHERE id = current_setting('probe.pro_b')::uuid;
-- #endregion

-- #region 3. One flight of up to 28 days and 10 clicks, charged nothing; stop; promote again
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.pro'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_out jsonb;
    v_row marketplace.promoted_placements;
    v_read jsonb;
BEGIN
    v_out := marketplace.promote_listing(current_setting('probe.pro_a')::uuid, 'explore_results');
    PERFORM set_config('probe.placement_a', v_out ->> 'placement_id', true);
    SELECT * INTO v_row FROM marketplace.promoted_placements WHERE id = (v_out ->> 'placement_id')::uuid;
    IF v_row.id IS NULL THEN
        RAISE EXCEPTION 'FAIL the promoted placement is not readable by its sponsor';
    END IF;
    IF v_row.ends_at - v_row.starts_at <> interval '28 days' OR v_row.spend_cents <> 0 OR v_row.clicks_quota <> 10
        OR v_row.admitted_at IS NULL
        OR v_row.surface <> 'explore_results' OR v_row.sponsor_user_id <> current_setting('probe.pro')::uuid THEN
        RAISE EXCEPTION 'FAIL the placement row is wrong: %', row_to_json(v_row);
    END IF;
    RAISE NOTICE 'PASS a 10-click explore_results flight of up to 28 days, spend 0, sponsored by the caller';

    v_read := marketplace.get_listing_promotion(current_setting('probe.pro_a')::uuid);
    IF NOT (v_read ->> 'entitled')::boolean OR v_read -> 'live' ->> 'placement_id' <> v_out ->> 'placement_id'
        OR (v_read ->> 'max_days')::integer <> 28 OR v_read -> 'live' ->> 'state' <> 'live' OR v_read -> 'elsewhere' <> 'null'::jsonb THEN
        RAISE EXCEPTION 'FAIL the read of the promoted listing: %', v_read;
    END IF;
    v_read := marketplace.get_listing_promotion(current_setting('probe.pro_b')::uuid);
    IF v_read -> 'live' <> 'null'::jsonb OR (v_read -> 'elsewhere' ->> 'listing_id')::uuid <> current_setting('probe.pro_a')::uuid THEN
        RAISE EXCEPTION 'FAIL the other listing does not see the live slot elsewhere: %', v_read;
    END IF;
    RAISE NOTICE 'PASS the read reports the live slot here and elsewhere';

    BEGIN
        PERFORM marketplace.promote_listing(current_setting('probe.pro_b')::uuid, 'explore_results');
        RAISE EXCEPTION 'FAIL a second live placement for one seller';
    EXCEPTION WHEN SQLSTATE 'PC409' THEN
        RAISE NOTICE 'PASS one live placement per seller: PC409 (%)', SQLERRM;
    END;
    BEGIN
        PERFORM marketplace.promote_listing(current_setting('probe.pro_a')::uuid, 'explore_results');
        RAISE EXCEPTION 'FAIL the same listing promoted twice';
    EXCEPTION WHEN SQLSTATE 'PC409' THEN
        RAISE NOTICE 'PASS the same listing cannot stack a second surface';
    END;
END $$;
RESET ROLE;

DO $$
BEGIN
    IF NOT (SELECT promoted FROM catalogue.listings WHERE id = current_setting('probe.pro_a')::uuid) THEN
        RAISE EXCEPTION 'FAIL the console flag was not set';
    END IF;
    RAISE NOTICE 'PASS the console flag follows the promotion';
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.stranger'), 'role', 'authenticated')::text, true);
DO $$
BEGIN
    BEGIN
        PERFORM marketplace.stop_listing_promotion(current_setting('probe.pro_a')::uuid);
        RAISE EXCEPTION 'FAIL a stranger stopped someone else''s promotion';
    EXCEPTION WHEN SQLSTATE '42501' THEN
        RAISE NOTICE 'PASS a stranger cannot stop it';
    END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.pro'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_out jsonb;
BEGIN
    v_out := marketplace.stop_listing_promotion(current_setting('probe.pro_a')::uuid);
    IF (v_out ->> 'stopped')::integer <> 1 THEN
        RAISE EXCEPTION 'FAIL stop answered %', v_out;
    END IF;
    v_out := marketplace.promote_listing(current_setting('probe.pro_b')::uuid, 'explore_results');
    IF v_out ->> 'placement_id' IS NULL THEN
        RAISE EXCEPTION 'FAIL the slot did not free after a stop';
    END IF;
    RAISE NOTICE 'PASS a stopped slot frees for another listing';
END $$;
RESET ROLE;

DO $$
DECLARE
    v_row marketplace.promoted_placements;
BEGIN
    SELECT * INTO v_row FROM marketplace.promoted_placements WHERE id = current_setting('probe.placement_a')::uuid;
    IF v_row.cancelled_at IS NULL THEN
        RAISE EXCEPTION 'FAIL the stopped placement was not kept with its cancellation';
    END IF;
    IF (SELECT promoted FROM catalogue.listings WHERE id = current_setting('probe.pro_a')::uuid) THEN
        RAISE EXCEPTION 'FAIL the console flag outlived the stop';
    END IF;
    RAISE NOTICE 'PASS a stop keeps the row and clears the console flag';
END $$;
-- #endregion

-- #region 4. A team's one slot is the team's, across its listings
UPDATE marketplace.promoted_placements pp SET cancelled_at = now()
  FROM catalogue.listings l
 WHERE l.owner_team_id = current_setting('probe.team')::uuid
   AND pp.entity_type = l.kind::text AND pp.entity_id = COALESCE(l.service_blueprint_id, l.product_id)
   AND pp.cancelled_at IS NULL AND pp.starts_at <= now() AND pp.ends_at > now();

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.team_member'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_read jsonb;
BEGIN
    v_read := marketplace.get_listing_promotion(current_setting('probe.team_a')::uuid);
    IF v_read ->> 'subject' <> 'team' OR NOT (v_read ->> 'entitled')::boolean OR v_read -> 'live' <> 'null'::jsonb THEN
        RAISE EXCEPTION 'FAIL the team listing read: %', v_read;
    END IF;
    PERFORM marketplace.promote_listing(current_setting('probe.team_a')::uuid, 'explore_results');
    BEGIN
        PERFORM marketplace.promote_listing(current_setting('probe.team_b')::uuid, 'explore_results');
        RAISE EXCEPTION 'FAIL a team ran two live placements';
    EXCEPTION WHEN SQLSTATE 'PC409' THEN
        RAISE NOTICE 'PASS a team holds one live placement across its listings';
    END;
END $$;
RESET ROLE;
-- #endregion

-- #region 5. A comped entitlement allocates the slot; discovery_boost is retired
INSERT INTO finance.entitlement_grants (subject_type, subject_id, entitlement_key, flag_value, reason)
VALUES ('user', current_setting('probe.free')::uuid, 'promoted_placement', true, 'probe');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.free'), 'role', 'authenticated')::text, true);
DO $$
DECLARE
    v_out jsonb;
BEGIN
    v_out := marketplace.promote_listing(current_setting('probe.free_listing')::uuid, 'explore_results');
    IF v_out ->> 'placement_id' IS NULL THEN
        RAISE EXCEPTION 'FAIL a granted entitlement did not allocate the slot';
    END IF;
    RAISE NOTICE 'PASS an entitlement grant allocates the slot';
END $$;
RESET ROLE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM finance.plan_entitlements
         WHERE entitlement_key = 'discovery_boost' AND flag_value IS TRUE
    ) THEN
        RAISE EXCEPTION 'FAIL a plan still grants the retired discovery_boost flag';
    END IF;
    RAISE NOTICE 'PASS no plan grants discovery_boost';
END $$;
-- #endregion

-- #region 6. The promotions a Standing rung earns (Decision #764)
-- finance-model.md §16.10: none below Trusted (L3), then 1, 2 and 3 a calendar quarter, beside the plan's
-- own flight and spent after it.

-- The next quarter's first instant (UTC), worked out from the calendar.
CREATE FUNCTION pg_temp.next_quarter() RETURNS timestamp with time zone LANGUAGE sql AS $$
    SELECT make_timestamptz(q.y + (q.n / 4), CASE WHEN q.n = 4 THEN 1 ELSE q.n * 3 + 1 END, 1, 0, 0, 0, 'UTC')
      FROM (SELECT EXTRACT(YEAR FROM now() AT TIME ZONE 'UTC')::integer AS y,
                   (EXTRACT(MONTH FROM now() AT TIME ZONE 'UTC')::integer + 2) / 3 AS n) q;
$$;

-- Promote a listing as its seller would: read the control, press it, read it again. The read has to have
-- said what the press then did. Returns `plan`, `earned`, or the refusal's SQLSTATE and hint.
CREATE FUNCTION pg_temp.press(p_user uuid, p_listing uuid, p_label text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_before jsonb;
    v_after jsonb;
    v_out jsonb;
    v_got text;
    v_hint text;
    v_row marketplace.promoted_placements;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    v_before := marketplace.get_listing_promotion(p_listing);
    BEGIN
        v_out := marketplace.promote_listing(p_listing, 'explore_results');
        v_got := v_out ->> 'allocation';
    EXCEPTION WHEN SQLSTATE 'PC409' OR SQLSTATE 'PK402' THEN
        GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
        v_got := SQLSTATE || ' ' || v_hint;
    END;
    v_after := marketplace.get_listing_promotion(p_listing);
    PERFORM set_config('role', 'none', true);

    IF v_before -> 'live' = 'null'::jsonb AND v_before ->> 'allocation' IS DISTINCT FROM v_out ->> 'allocation' THEN
        RAISE EXCEPTION 'FAIL %: the control offered %, the promotion answered %', p_label,
            COALESCE(v_before ->> 'allocation', 'nothing'), v_got;
    END IF;
    IF (v_before -> 'earned' ->> 'renews_at')::timestamptz IS DISTINCT FROM pg_temp.next_quarter() THEN
        RAISE EXCEPTION 'FAIL %: the quarter renews %, expected %', p_label, v_before -> 'earned' ->> 'renews_at', pg_temp.next_quarter();
    END IF;
    IF (v_after -> 'earned' ->> 'used')::integer <> (v_before -> 'earned' ->> 'used')::integer + (v_got = 'earned')::integer THEN
        RAISE EXCEPTION 'FAIL %: % spent, used went from % to %', p_label, v_got, v_before -> 'earned' ->> 'used', v_after -> 'earned' ->> 'used';
    END IF;
    IF v_out IS NULL THEN
        IF v_after IS DISTINCT FROM v_before THEN
            RAISE EXCEPTION 'FAIL %: a refused promotion changed the control: %', p_label, v_after;
        END IF;
        RETURN v_got;
    END IF;
    SELECT * INTO v_row FROM marketplace.promoted_placements WHERE id = (v_out ->> 'placement_id')::uuid;
    IF v_row.allocation <> v_got OR v_row.spend_cents <> 0
        OR v_row.ends_at - v_row.starts_at <> make_interval(days => (v_before ->> 'max_days')::integer)
        OR v_after -> 'live' ->> 'placement_id' <> v_out ->> 'placement_id' OR v_after -> 'live' ->> 'allocation' <> v_got THEN
        RAISE EXCEPTION 'FAIL %: the placement %, the control before % and after %', p_label, row_to_json(v_row), v_before, v_after;
    END IF;
    RETURN v_got || ' ' || EXTRACT(DAY FROM v_row.ends_at - v_row.starts_at) || 'd';
END $$;

CREATE FUNCTION pg_temp.stop(p_user uuid, p_listing uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    PERFORM marketplace.stop_listing_promotion(p_listing);
    PERFORM set_config('role', 'none', true);
END $$;

CREATE FUNCTION pg_temp.expect(p_got text, p_want text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, expected %', p_label, p_got, p_want; END IF;
    RAISE NOTICE 'PASS % (%)', p_label, p_got;
END $$;

-- The sellers start the quarter with nothing promoted, and the person without a plan loses the grant above.
DELETE FROM finance.entitlement_grants WHERE subject_id = current_setting('probe.free')::uuid AND reason = 'probe';
DELETE FROM marketplace.promoted_placements pp
 USING catalogue.listings l
 WHERE pp.entity_type = l.kind::text AND pp.entity_id = COALESCE(l.service_blueprint_id, l.product_id)
   AND (l.owner_team_id = current_setting('probe.team')::uuid
        OR (l.owner_team_id IS NULL AND l.owner_user_id IN (current_setting('probe.pro')::uuid, current_setting('probe.free')::uuid)));

DO $$
DECLARE
    v_free uuid := current_setting('probe.free')::uuid;
    v_one uuid := current_setting('probe.free_listing')::uuid;
    v_pro uuid := current_setting('probe.pro')::uuid;
    v_a uuid := current_setting('probe.pro_a')::uuid;
    v_b uuid := current_setting('probe.pro_b')::uuid;
    v_team uuid := current_setting('probe.team')::uuid;
    v_member uuid := current_setting('probe.team_member')::uuid;
    v_team_a uuid := current_setting('probe.team_a')::uuid;
    v_team_b uuid := current_setting('probe.team_b')::uuid;
    c record;
    v_n integer;
BEGIN
    IF (SELECT array_agg(l.earned_placements::integer ORDER BY l.level) FROM org.standing_levels l) IS DISTINCT FROM ARRAY[0, 0, 1, 2, 3] THEN
        RAISE EXCEPTION 'FAIL the rungs earn %, expected 0/0/1/2/3',
            (SELECT array_agg(l.earned_placements ORDER BY l.level) FROM org.standing_levels l);
    END IF;

    -- #region No plan: each rung's number a quarter, and no more
    FOR c IN SELECT * FROM (VALUES (1, 0), (2, 0), (3, 1), (4, 2), (5, 3)) AS v(level, quarterly) LOOP
        BEGIN
            PERFORM pg_temp.stand('freelancer', v_free, c.level);
            FOR v_n IN 1..c.quarterly LOOP
                IF pg_temp.press(v_free, v_one, format('L%s earned %s', c.level, v_n)) <> 'earned 28d' THEN
                    RAISE EXCEPTION 'FAIL an L% seller''s earned promotion % did not start', c.level, v_n;
                END IF;
                IF v_n = 1 THEN
                    PERFORM pg_temp.expect(pg_temp.press(v_free, v_one, 'again'), 'PC409 promotion_live',
                        format('L%s: the running one has to end first', c.level));
                END IF;
                PERFORM pg_temp.stop(v_free, v_one);
            END LOOP;
            PERFORM pg_temp.expect(pg_temp.press(v_free, v_one, format('L%s after %s', c.level, c.quarterly)),
                CASE WHEN c.quarterly = 0 THEN 'PK402 promoted_placement' ELSE 'PC409 earned_used' END,
                format('L%s without a plan: %s earned a quarter, each stopped one still counted', c.level, c.quarterly));
            -- Only this quarter's count: last quarter's leave the rung's whole number free again.
            UPDATE marketplace.promoted_placements SET starts_at = starts_at - interval '100 days' WHERE sponsor_user_id = v_free;
            IF c.quarterly > 0 THEN
                PERFORM pg_temp.expect(pg_temp.press(v_free, v_one, 'next quarter'), 'earned 28d',
                    format('L%s: a new quarter earns again', c.level));
            END IF;
            RAISE EXCEPTION USING ERRCODE = 'PR0BE';
        EXCEPTION WHEN SQLSTATE 'PR0BE' THEN NULL;
        END;
    END LOOP;
    -- #endregion

    -- #region With a plan: its slot first, then an earned one beside it
    PERFORM pg_temp.stand('freelancer', v_pro, 3);
    PERFORM pg_temp.expect(pg_temp.press(v_pro, v_a, 'plan first'), 'plan 28d', 'L3 on a plan: the plan''s slot is spent first');
    PERFORM pg_temp.expect(pg_temp.press(v_pro, v_a, 'same listing'), 'PC409 promotion_live', 'one listing never runs two');
    PERFORM pg_temp.expect(pg_temp.press(v_pro, v_b, 'beside'), 'earned 28d', 'the earned one runs beside it on another listing');
    IF (SELECT array_agg(f.allocation ORDER BY f.allocation) FROM marketplace.fn_open_listing_promotions(NULL, v_pro) f)
        IS DISTINCT FROM ARRAY['earned', 'plan'] THEN
        RAISE EXCEPTION 'FAIL the plan''s and the earned promotion are not both live';
    END IF;
    PERFORM pg_temp.stop(v_pro, v_b);
    PERFORM pg_temp.expect(pg_temp.press(v_pro, v_b, 'spent'), 'PC409 promotion_live',
        'with the quarter spent and the plan''s running, nothing is free');
    PERFORM pg_temp.stop(v_pro, v_a);
    PERFORM pg_temp.expect(pg_temp.press(v_pro, v_b, 'plan again'), 'plan 28d', 'the plan''s slot frees on a stop, and is not the earned one');
    -- #endregion

    -- #region A team spends its own Standing, never its member's
    PERFORM pg_temp.stand('freelancer', v_member, 5);
    PERFORM pg_temp.stand('team', v_team, 1);
    PERFORM pg_temp.expect(pg_temp.press(v_member, v_team_a, 'team plan'), 'plan 28d', 'an L1 team on a plan: the plan''s slot');
    PERFORM pg_temp.expect(pg_temp.press(v_member, v_team_b, 'team L1'), 'PC409 promotion_live', 'its L5 member''s earned ones are not the team''s');
    PERFORM pg_temp.stand('team', v_team, 3);
    PERFORM pg_temp.expect(pg_temp.press(v_member, v_team_b, 'team L3'), 'earned 28d', 'an L3 team earns one');
    -- #endregion
END $$;
-- #endregion

-- #region 7. The gates a flight passes (Decision #770)
CREATE FUNCTION pg_temp.ask(p_user uuid, p_listing uuid, p_surface text, p_funding text, p_clicks integer, p_price bigint)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_out jsonb;
    v_hint text;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    BEGIN
        v_out := marketplace.promote_listing(p_listing, p_surface, p_funding, p_clicks, p_price);
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
        PERFORM set_config('role', 'none', true);
        RETURN btrim(SQLSTATE || ' ' || COALESCE(v_hint, ''));
    END;
    PERFORM set_config('role', 'none', true);
    RETURN (v_out ->> 'allocation') || ' ' || (v_out ->> 'state');
END $$;

DO $$
DECLARE
    v_pro uuid := current_setting('probe.pro')::uuid;
    v_a uuid := current_setting('probe.pro_a')::uuid;
    v_b uuid := current_setting('probe.pro_b')::uuid;
    v_niche text;
    v_placement uuid;
    v_read jsonb;
    v_today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
    DELETE FROM marketplace.promoted_placements;
    DELETE FROM marketplace.promotion_slots;
    PERFORM pg_temp.stand('freelancer', v_pro, 1);

    -- Switched off as seeded, and said so.
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_home', 'included', NULL, NULL), 'PC409 surface_off', 'Explore Home is closed while personal placements are off');
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_results', 'paid', 20, 15), 'PC409 funding_off', 'paid clicks are off');
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_results', 'sale_share', NULL, NULL), 'PC409 funding_off', 'pay when it sells is off');
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_results', 'free money', NULL, NULL), '22023', 'an unknown funding');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pro, 'role', 'authenticated')::text, true);
    v_read := marketplace.get_listing_promotion(v_a);
    IF v_read -> 'surfaces' <> '["explore_results"]'::jsonb OR v_read -> 'paid' <> 'null'::jsonb OR v_read -> 'sale_share' <> 'null'::jsonb THEN
        RAISE EXCEPTION 'FAIL the control offers what is switched off: %', v_read;
    END IF;
    UPDATE security.platform_params SET value = 'true'::jsonb WHERE key = 'promo_personal_enabled';
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_home', 'included', NULL, NULL), 'plan live', 'Explore Home opens with its switch');
    PERFORM pg_temp.stop(v_pro, v_a);
    UPDATE security.platform_params SET value = 'false'::jsonb WHERE key = 'promo_personal_enabled';

    -- The quality floor: just under it refuses, at it runs.
    UPDATE org.entity_standing SET reliability_efficiency = 0.39 WHERE subject_id = v_pro AND subject_type = 'freelancer';
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_results', 'included', NULL, NULL), 'PC409 quality', 'a seller under the reliability floor');
    UPDATE org.entity_standing SET reliability_efficiency = 0.40 WHERE subject_id = v_pro AND subject_type = 'freelancer';
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_results', 'included', NULL, NULL), 'plan live', 'a seller at the floor');

    -- A flight that delivered a click and was stopped: the plan's next waits its week, and so does the listing.
    UPDATE marketplace.promoted_placements SET clicks_delivered = 1, starts_at = now() - interval '1 day' WHERE cancelled_at IS NULL;
    PERFORM pg_temp.stop(v_pro, v_a);
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_b, 'explore_results', 'included', NULL, NULL), 'PC409 plan_wait', 'the plan''s next flight waits a week from the last one''s start');
    UPDATE marketplace.promoted_placements SET starts_at = now() - interval '8 days' WHERE sponsor_user_id = v_pro AND clicks_delivered > 0;
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_results', 'included', NULL, NULL), 'PC409 cooldown', 'the same listing rests a week after it ended');
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_b, 'explore_results', 'included', NULL, NULL), 'plan live', 'another of their listings need not');
    UPDATE marketplace.promoted_placements SET cancelled_at = now() - interval '7 days 1 minute' WHERE sponsor_user_id = v_pro AND clicks_delivered > 0;
    PERFORM pg_temp.stop(v_pro, v_b);
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_results', 'included', NULL, NULL), 'plan live', 'after its week it runs again');
    SELECT pp.niche INTO v_niche FROM marketplace.promoted_placements pp WHERE pp.cancelled_at IS NULL;
    IF v_niche IS DISTINCT FROM (SELECT marketplace.fn_promotion_niche(l.kind::text, COALESCE(b.category, p.category))
                                   FROM catalogue.listings l LEFT JOIN marketplace.service_blueprints b ON b.id = l.service_blueprint_id
                                   LEFT JOIN catalogue.products p ON p.id = l.product_id WHERE l.id = v_a) THEN
        RAISE EXCEPTION 'FAIL the flight''s niche is %', v_niche;
    END IF;
    PERFORM pg_temp.stop(v_pro, v_a);

    -- A full niche queues; traffic opens it. Three always run; a fourth needs the slots for it.
    DELETE FROM marketplace.promoted_placements;
    INSERT INTO marketplace.promoted_placements (sponsor_user_id, entity_type, entity_id, surface, niche, ends_at)
    SELECT v_pro, 'service', gen_random_uuid(), 'explore_results', v_niche, now() + interval '9 days' FROM generate_series(1, 3);
    PERFORM pg_temp.expect(pg_temp.ask(v_pro, v_a, 'explore_results', 'included', NULL, NULL), 'plan queued', 'a fourth flight in a niche with no traffic waits');
    IF (SELECT promoted FROM catalogue.listings WHERE id = v_a) THEN
        RAISE EXCEPTION 'FAIL a queued flight set the console flag';
    END IF;
    UPDATE marketplace.promoted_placements SET queued_at = now() - interval '2 days', starts_at = now() - interval '2 days',
           ends_at = now() + interval '1 day' WHERE admitted_at IS NULL RETURNING id INTO v_placement;
    INSERT INTO marketplace.promotion_slots (day, surface, niche, outcome, slots) VALUES
        (v_today - 2, 'explore_results', v_niche, 'match', 200), (v_today - 1, 'explore_results', v_niche, 'no_supply', 119),
        (v_today - 1, 'explore_results', v_niche, 'suppressed', 5000), (v_today, 'explore_results', v_niche, 'match', 5000);
    PERFORM pg_temp.expect(marketplace.fn_admit_promotions()::text, '0', '159 slots a day is one short of four flights'' worth; today and suppressed searches do not count');
    UPDATE marketplace.promotion_slots SET slots = 120 WHERE outcome = 'no_supply';
    PERFORM pg_temp.expect(marketplace.fn_admit_promotions()::text, '1', '160 a day admits the fourth');
    IF NOT EXISTS (SELECT 1 FROM marketplace.promoted_placements pp WHERE pp.id = v_placement AND pp.admitted_at = now()
                      AND pp.starts_at = now() AND pp.ends_at = now() + interval '28 days')
       OR NOT (SELECT promoted FROM catalogue.listings WHERE id = v_a) THEN
        RAISE EXCEPTION 'FAIL admission did not restart the flight''s clock or set the console flag';
    END IF;
    RAISE NOTICE 'PASS admission restarts the clock, so waiting costs the seller nothing';

    -- A third of the room is the plan and earned flights'' while any wait; the rest is paid.
    DELETE FROM marketplace.promoted_placements;
    INSERT INTO marketplace.promoted_placements (sponsor_user_id, entity_type, entity_id, surface, niche, ends_at, admitted_at,
           allocation, price_per_click_cents, budget_cents, queued_at)
    SELECT v_pro, l.kind::text, COALESCE(l.service_blueprint_id, l.product_id), 'explore_results', v_niche, now() + interval '9 days', NULL,
           CASE WHEN l.rn <= 4 THEN 'paid' ELSE 'plan' END, CASE WHEN l.rn <= 4 THEN 15 END, CASE WHEN l.rn <= 4 THEN 150 END,
           now() - make_interval(hours => 20 - l.rn::integer)
      FROM (SELECT x.*, row_number() OVER (ORDER BY x.id) AS rn FROM catalogue.listings x WHERE x.status = 'published') l WHERE l.rn <= 8;
    PERFORM marketplace.fn_admit_promotions(v_niche);
    IF (SELECT array_agg(x.n ORDER BY x.allocation) FROM (SELECT allocation, count(*) AS n FROM marketplace.promoted_placements
         WHERE admitted_at IS NOT NULL GROUP BY allocation) x) IS DISTINCT FROM ARRAY[2, 2]::bigint[] THEN
        RAISE EXCEPTION 'FAIL four rooms split as %', (SELECT jsonb_object_agg(x.allocation, x.n) FROM (SELECT allocation, count(*) AS n
            FROM marketplace.promoted_placements WHERE admitted_at IS NOT NULL GROUP BY allocation) x);
    END IF;
    RAISE NOTICE 'PASS with both waiting, a third of the room (rounded up) is kept for plan and earned flights';
END $$;
-- #endregion

ROLLBACK;
