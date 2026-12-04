-- =============================================================================================
-- Probe: the Analytics tab's two new reads (Decision #680).
--   * org.get_my_profile_reach: the owner's own profile reach. Covers the floor of three, the
--     caller-only subject, the window, and the returning definition.
--   * finance.ledger_income_sources: the revenue mix. Every earned line is classed once, and
--     nothing is read past finance.fn_can_view_wallet.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated, seeded
-- local DB (from PowerShell):
--   deno task test:probes home_analytics
-- or
--   Get-Content -Encoding UTF8 supabase/probes/home_analytics.sql |
--     docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1
--
-- Reads the seeded world by name: `renkoda` (the profile owner), `marisdelacroix` (a seller with
-- cleared income), and the first five other people by username as viewers. Inside the transaction
-- it replaces the owner's view history, and the first viewer's, so it carries no ids. Every time is
-- relative to now(), which both reads also use, so no boundary depends on the clock. A clean run
-- prints only PASS.
-- =============================================================================================

BEGIN;

DO $$
DECLARE
    v_owner uuid;
    v_maris uuid;
    v_wallet uuid;
    v_v uuid[];
    v_row record;
    v_expected bigint;
    v_products bigint;
    v_got bigint;
    v_total bigint;
    v_n integer;
    v_project uuid;
    v_project_cents bigint;
    v_blueprint uuid;
BEGIN
    -- #region Fixture
    SELECT u.user_id INTO v_owner FROM org.users_public u WHERE u.username = 'renkoda';
    SELECT u.user_id INTO v_maris FROM org.users_public u WHERE u.username = 'marisdelacroix';
    SELECT w.id INTO v_wallet
      FROM finance.wallets w
     WHERE w.owner_type = 'freelancer' AND w.owner_id = v_maris
     ORDER BY w.id
     LIMIT 1;
    SELECT array_agg(x.user_id ORDER BY x.username) INTO v_v
      FROM (
          SELECT u.user_id, u.username
            FROM org.users_public u
           WHERE u.user_id NOT IN (v_owner, v_maris)
           ORDER BY u.username
           LIMIT 5
      ) x;
    IF v_owner IS NULL OR v_maris IS NULL OR v_wallet IS NULL OR coalesce(array_length(v_v, 1), 0) < 5 THEN
        RAISE EXCEPTION 'FAIL fixture: renkoda / marisdelacroix / her wallet / five viewers missing (deno task db:reset)';
    END IF;
    DELETE FROM org.recent_views rv
     WHERE rv.entity_type IN ('freelancer', 'user') AND rv.entity_id IN (v_owner, v_v[1]);
    -- #endregion

    -- #region 1. Who may call, and with what
    IF has_function_privilege('anon', 'org.get_my_profile_reach(integer)', 'EXECUTE')
        OR has_function_privilege('anon', 'finance.ledger_income_sources(uuid[], date, text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL a guest may execute a Home analytics read';
    END IF;
    IF NOT has_function_privilege('authenticated', 'org.get_my_profile_reach(integer)', 'EXECUTE')
        OR NOT has_function_privilege('authenticated', 'finance.ledger_income_sources(uuid[], date, text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL a signed-in person may not execute a Home analytics read';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_proc p
         WHERE p.oid = 'org.get_my_profile_reach(integer)'::regprocedure
           AND 'uuid'::regtype::oid = ANY (p.proargtypes::oid[])
    ) THEN
        RAISE EXCEPTION 'FAIL org.get_my_profile_reach takes a subject: it must answer only for auth.uid()';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_proc p
         WHERE p.oid IN ('org.get_my_profile_reach(integer)'::regprocedure,
                         'finance.ledger_income_sources(uuid[], date, text)'::regprocedure)
           AND NOT (p.prosecdef AND p.provolatile = 's' AND 'search_path=""' = ANY (p.proconfig))
    ) THEN
        RAISE EXCEPTION 'FAIL a Home analytics read is not a STABLE definer pinned to an empty search_path';
    END IF;
    RAISE NOTICE 'PASS grants: authenticated only; reach takes no subject; both STABLE definers';
    -- #endregion

    -- #region 2. The floor, and the owner's own views
    INSERT INTO org.recent_views (user_id, entity_type, entity_id, view_count, first_viewed_at, viewed_at) VALUES
        (v_v[1], 'freelancer', v_owner, 2, now() - interval '3 days', now() - interval '1 hour'),
        (v_v[2], 'freelancer', v_owner, 1, now() - interval '2 days', now() - interval '2 days'),
        (v_owner, 'freelancer', v_owner, 9, now() - interval '5 days', now());
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_row FROM org.get_my_profile_reach(30);
    EXECUTE 'RESET ROLE';
    IF v_row.window_days IS DISTINCT FROM 30 OR v_row.floored IS DISTINCT FROM true
        OR v_row.viewers IS NOT NULL OR v_row.returning_viewers IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL two viewers plus the owner''s own view must be floored with NULL figures (got %)', row_to_json(v_row);
    END IF;
    RAISE NOTICE 'PASS floor: two viewers are floored, and the owner''s own view does not count toward three';

    INSERT INTO org.recent_views (user_id, entity_type, entity_id, view_count, first_viewed_at, viewed_at) VALUES
        (v_v[5], 'freelancer', v_owner, 3, now() - interval '60 days', now() - interval '40 days');
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_row FROM org.get_my_profile_reach(30);
    EXECUTE 'RESET ROLE';
    IF v_row.floored IS DISTINCT FROM true OR v_row.viewers IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL a viewer whose latest view is before the window must not count (got %)', row_to_json(v_row);
    END IF;
    RAISE NOTICE 'PASS window: a viewer last seen 40 days ago is outside a 30-day window';
    -- #endregion

    -- #region 3. Returning, and one person across both entity types
    INSERT INTO org.recent_views (user_id, entity_type, entity_id, view_count, first_viewed_at, viewed_at) VALUES
        (v_v[3], 'user', v_owner, 4, now() - interval '45 days', now() - interval '2 hours');
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_row FROM org.get_my_profile_reach(30);
    EXECUTE 'RESET ROLE';
    IF v_row.floored IS DISTINCT FROM false OR v_row.viewers IS DISTINCT FROM 3
        OR v_row.returning_viewers IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'FAIL exactly three viewers must clear the floor with one returning (got %)', row_to_json(v_row);
    END IF;
    RAISE NOTICE 'PASS floor: exactly three viewers clear it (3 viewers, 1 returning)';

    INSERT INTO org.recent_views (user_id, entity_type, entity_id, view_count, first_viewed_at, viewed_at) VALUES
        (v_v[1], 'user', v_owner, 1, now() - interval '50 days', now() - interval '10 days');
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_row FROM org.get_my_profile_reach(30);
    EXECUTE 'RESET ROLE';
    IF v_row.viewers IS DISTINCT FROM 3 OR v_row.returning_viewers IS DISTINCT FROM 2 THEN
        RAISE EXCEPTION 'FAIL one person under both entity types is one viewer, returning by their earliest view (got %)', row_to_json(v_row);
    END IF;
    RAISE NOTICE 'PASS returning: a person under both entity types counts once, returning by their earliest first view';

    INSERT INTO org.recent_views (user_id, entity_type, entity_id, view_count, first_viewed_at, viewed_at) VALUES
        (v_v[4], 'freelancer', v_owner, 2, now() - interval '10 days', now() - interval '3 days');
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_row FROM org.get_my_profile_reach(30);
    EXECUTE 'RESET ROLE';
    IF v_row.viewers IS DISTINCT FROM 4 OR v_row.returning_viewers IS DISTINCT FROM 2 THEN
        RAISE EXCEPTION 'FAIL a viewer whose first view is inside the window is new, not returning (got %)', row_to_json(v_row);
    END IF;
    RAISE NOTICE 'PASS returning: a first view inside the window is a new viewer (4 viewers, 2 returning)';
    -- #endregion

    -- #region 4. The window's clamp
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_row FROM org.get_my_profile_reach(1);
    IF v_row.window_days IS DISTINCT FROM 1 OR v_row.floored IS DISTINCT FROM true OR v_row.viewers IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL a one-day window holds two viewers and must be floored (got %)', row_to_json(v_row);
    END IF;
    SELECT * INTO v_row FROM org.get_my_profile_reach(0);
    IF v_row.window_days IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'FAIL p_days 0 must clamp to one day (got %)', row_to_json(v_row);
    END IF;
    SELECT * INTO v_row FROM org.get_my_profile_reach(365);
    IF v_row.window_days IS DISTINCT FROM 30 OR v_row.viewers IS DISTINCT FROM 4 THEN
        RAISE EXCEPTION 'FAIL p_days 365 must clamp to thirty days (got %)', row_to_json(v_row);
    END IF;
    SELECT * INTO v_row FROM org.get_my_profile_reach(NULL);
    IF v_row.window_days IS DISTINCT FROM 30 THEN
        RAISE EXCEPTION 'FAIL p_days NULL must read thirty days (got %)', row_to_json(v_row);
    END IF;
    EXECUTE 'RESET ROLE';
    RAISE NOTICE 'PASS window: 1 day floors, 0 clamps to 1, 365 and NULL read 30';
    -- #endregion

    -- #region 5. Caller-only scope
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_v[1], 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_row FROM org.get_my_profile_reach(30);
    SELECT count(*) INTO v_n FROM org.recent_views rv WHERE rv.entity_id = v_owner;
    EXECUTE 'RESET ROLE';
    IF v_row.floored IS DISTINCT FROM true OR v_row.viewers IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL a viewer of the owner reads the owner''s reach instead of their own (got %)', row_to_json(v_row);
    END IF;
    IF v_n <> 2 THEN
        RAISE EXCEPTION 'FAIL org.recent_views is not read-own: a viewer sees % rows of the owner''s profile, expected their own 2', v_n;
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_row FROM org.get_my_profile_reach(30);
    EXECUTE 'RESET ROLE';
    IF v_row.floored IS DISTINCT FROM true OR v_row.viewers IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL a caller with no identity reads someone''s reach (got %)', row_to_json(v_row);
    END IF;
    RAISE NOTICE 'PASS scope: another person reads only their own profile, and no identity reads nothing';
    -- #endregion

    -- #region 6. The revenue mix: every earned line once, only for a viewable wallet
    SELECT coalesce(sum(t.amount_cents), 0),
           coalesce(sum(t.amount_cents) FILTER (WHERE t.reason IN ('product_sale', 'product_royalty')), 0)
      INTO v_expected, v_products
      FROM finance.transactions t
     WHERE t.wallet_id = v_wallet AND t.direction = 'credit' AND finance.fn_is_income_reason (t.reason)
       AND t.created_at >= (current_date - 365)::timestamp AT TIME ZONE 'UTC';
    IF v_expected <= 0 THEN
        RAISE EXCEPTION 'FAIL fixture: marisdelacroix has no cleared income in the last year (deno task db:reset)';
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_maris, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT sum(r.total_cents) INTO v_got
      FROM finance.ledger_income_sources(ARRAY[v_wallet], current_date - 365, 'UTC') r;
    IF v_got IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION 'FAIL the sources sum to % but the wallet earned %', v_got, v_expected;
    END IF;
    SELECT sum(r.total_cents) INTO v_got
      FROM finance.ledger_income_sources(ARRAY[v_wallet, v_wallet], current_date - 365, 'UTC') r;
    IF v_got IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION 'FAIL a wallet named twice is counted twice (% vs %)', v_got, v_expected;
    END IF;
    SELECT coalesce(sum(r.total_cents), 0) INTO v_got
      FROM finance.ledger_income_sources(ARRAY[v_wallet], current_date - 365, 'UTC') r
     WHERE r.source = 'digital_products';
    IF v_got IS DISTINCT FROM v_products THEN
        RAISE EXCEPTION 'FAIL digital_products is % but the product sales and royalties are %', v_got, v_products;
    END IF;
    SELECT count(*) INTO v_n FROM finance.ledger_income_sources(ARRAY[v_wallet], current_date + 1, 'UTC');
    EXECUTE 'RESET ROLE';
    IF v_n <> 0 THEN
        RAISE EXCEPTION 'FAIL a window opening tomorrow returns % rows', v_n;
    END IF;
    RAISE NOTICE 'PASS mix: the sources sum to the wallet''s earned total, once, with product sales as digital_products';

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT count(*) INTO v_n FROM finance.ledger_income_sources(ARRAY[v_wallet], current_date - 365, 'UTC');
    EXECUTE 'RESET ROLE';
    IF v_n <> 0 THEN
        RAISE EXCEPTION 'FAIL a person who may not view the wallet reads % income rows from it', v_n;
    END IF;
    RAISE NOTICE 'PASS mix: a wallet the caller may not view contributes nothing';
    -- #endregion

    -- #region 7. The revenue mix: classed by what the record says
    SELECT p.id, sum(t.amount_cents) INTO v_project, v_project_cents
      FROM finance.transactions t
      JOIN finance.escrows e ON t.ref_table = 'escrows' AND e.id = t.ref_id
      JOIN projects.project_stages s ON s.id = e.project_stage_id
      JOIN projects.projects p ON p.id = s.project_id
     WHERE t.wallet_id = v_wallet AND t.direction = 'credit' AND finance.fn_is_income_reason (t.reason)
       AND t.created_at >= (current_date - 365)::timestamp AT TIME ZONE 'UTC'
       AND p.source_blueprint_id IS NULL AND p.session_kind <> 'consultation'
     GROUP BY p.id
     ORDER BY p.id
     LIMIT 1;
    SELECT b.id INTO v_blueprint FROM marketplace.service_blueprints b ORDER BY b.id LIMIT 1;
    IF v_project IS NULL OR v_blueprint IS NULL THEN
        RAISE EXCEPTION 'FAIL fixture: no staged release on the wallet, or no blueprint, to reclass';
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_maris, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT coalesce(sum(r.total_cents), 0) INTO v_got
      FROM finance.ledger_income_sources(ARRAY[v_wallet], current_date - 365, 'UTC') r
     WHERE r.source = 'services';
    EXECUTE 'RESET ROLE';
    IF v_got <> 0 THEN
        RAISE EXCEPTION 'FAIL fixture: the wallet already has % of service income', v_got;
    END IF;

    UPDATE projects.projects SET source_blueprint_id = v_blueprint WHERE id = v_project;
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT coalesce(sum(r.total_cents) FILTER (WHERE r.source = 'services'), 0), sum(r.total_cents)
      INTO v_got, v_total
      FROM finance.ledger_income_sources(ARRAY[v_wallet], current_date - 365, 'UTC') r;
    EXECUTE 'RESET ROLE';
    IF v_got IS DISTINCT FROM v_project_cents OR v_total IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION 'FAIL a project bought from a listing must move its % to services, total unchanged (got % of %)',
            v_project_cents, v_got, v_total;
    END IF;
    RAISE NOTICE 'PASS mix: a release whose project came from a listing is services, and the total holds';

    UPDATE projects.projects SET session_kind = 'consultation' WHERE id = v_project;
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT coalesce(sum(r.total_cents) FILTER (WHERE r.source = 'other'), 0),
           coalesce(sum(r.total_cents) FILTER (WHERE r.source = 'services'), 0)
      INTO v_got, v_products
      FROM finance.ledger_income_sources(ARRAY[v_wallet], current_date - 365, 'UTC') r;
    EXECUTE 'RESET ROLE';
    IF v_got < v_project_cents OR v_products <> 0 THEN
        RAISE EXCEPTION 'FAIL a paid-call release must be other, not services (other %, services %)', v_got, v_products;
    END IF;
    RAISE NOTICE 'PASS mix: a paid-call release is other';
    -- #endregion
END;
$$;

-- #region 8. Both reads run in a read-only transaction, as PostgREST runs a STABLE door
SET LOCAL transaction_read_only = on;

DO $$
DECLARE
    v_owner uuid;
    v_maris uuid;
    v_row record;
    v_n integer;
BEGIN
    SELECT u.user_id INTO v_owner FROM org.users_public u WHERE u.username = 'renkoda';
    SELECT u.user_id INTO v_maris FROM org.users_public u WHERE u.username = 'marisdelacroix';

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT * INTO v_row FROM org.get_my_profile_reach(30);
    EXECUTE 'RESET ROLE';
    IF v_row.viewers IS DISTINCT FROM 4 OR v_row.returning_viewers IS DISTINCT FROM 2 THEN
        RAISE EXCEPTION 'FAIL the reach read differs under a read-only transaction (got %)', row_to_json(v_row);
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_maris, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT count(*) INTO v_n
      FROM finance.ledger_income_sources(
          ARRAY(SELECT w.id FROM finance.wallets w WHERE w.owner_type = 'freelancer' AND w.owner_id = v_maris),
          current_date - 365, 'UTC');
    EXECUTE 'RESET ROLE';
    IF v_n = 0 THEN
        RAISE EXCEPTION 'FAIL the income read returns nothing under a read-only transaction';
    END IF;
    RAISE NOTICE 'PASS read-only: both reads answer inside a read-only transaction';
END;
$$;
-- #endregion

ROLLBACK;
