-- =============================================================================================
-- Probe: the write services are the only writers of public copy (T&S SN4; Decisions #621 (C), #650).
--   1. No client role inserts or updates a listing's, product's, article's or service card's copy, or
--      inserts a project or writes its brief: the table and column grants are gone, and so are the
--      INSERT policies. What clients still write is named: a listing's updated_at, a blueprint's cover,
--      preset and updated_at, and every project column but the brief.
--   2. No client role executes a public-copy door, its body, or the acting-user helpers; the service
--      role executes the doors.
--   3. Each door acts for the user it is passed and checks them inside: a stranger is refused (42501),
--      a NULL actor is nobody (the body's own sign-in refusal), a team listing needs an active member,
--      and the acting user does not outlive the call.
--   4. projects.save_project_brief: a non-editor writes nothing (PW403), a stale copy is refused
--      (PS409, the stored version in DETAIL), only the four brief keys are taken (22023), an archived
--      project is refused (55000), and a good write answers its new version.
--   5. The refusal notice names Sightengine's categories: violence and a hate symbol (00001160).
--   6. moderation_hosted_thresholds is seeded in its shape.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/public_copy_doors.sql
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;
-- The probe's pg_temp helpers run under SET LOCAL ROLE service_role too (rolled back).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers and fixtures (as postgres)
/** The SQLSTATE and DETAIL a statement raises, or NULL when it succeeds. */
CREATE FUNCTION pg_temp.state_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    v_detail text;
BEGIN
    EXECUTE p_sql;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    RETURN pg_catalog.btrim(SQLSTATE || ' ' || COALESCE(v_detail, ''));
END $$;

CREATE FUNCTION pg_temp.ok(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL %', p_label; END IF;
    RAISE NOTICE 'PASS %', p_label;
END $$;

DO $$
DECLARE
    v_listing uuid; v_owner uuid; v_stranger uuid;
    v_team_listing uuid; v_team_owner uuid; v_team uuid;
    v_project uuid; v_project_owner uuid; v_item uuid;
BEGIN
    SELECT l.id, l.owner_user_id INTO v_listing, v_owner FROM catalogue.listings l
     WHERE l.owner_team_id IS NULL ORDER BY l.id LIMIT 1;
    SELECT u.user_id INTO v_stranger FROM org.users_public u WHERE u.user_id <> v_owner ORDER BY u.user_id LIMIT 1;
    SELECT l.id, l.owner_user_id, l.owner_team_id INTO v_team_listing, v_team_owner, v_team
      FROM catalogue.listings l
      JOIN org.team_members tm ON tm.team_id = l.owner_team_id AND tm.user_id = l.owner_user_id
     WHERE l.owner_team_id IS NOT NULL AND tm.status = 'active' AND tm.role <> 'owner'
     ORDER BY l.id LIMIT 1;
    SELECT p.id, p.owner_user_id INTO v_project, v_project_owner FROM projects.projects p
     WHERE p.session_kind IS DISTINCT FROM 'consultation' AND p.archived_at IS NULL AND p.owner_team_id IS NULL
       AND p.client_business_id IS NULL
     ORDER BY p.id LIMIT 1;
    SELECT i.id INTO v_item FROM files.items i WHERE i.owner_user_id = v_owner ORDER BY i.id LIMIT 1;
    IF v_listing IS NULL OR v_stranger IS NULL OR v_project IS NULL OR v_item IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: a seeded surface is missing (deno task db:reset)';
    END IF;
    PERFORM set_config('probe.listing', v_listing::text, true);
    PERFORM set_config('probe.owner', v_owner::text, true);
    PERFORM set_config('probe.stranger', v_stranger::text, true);
    PERFORM set_config('probe.team_listing', COALESCE(v_team_listing::text, ''), true);
    PERFORM set_config('probe.team_owner', COALESCE(v_team_owner::text, ''), true);
    PERFORM set_config('probe.team', COALESCE(v_team::text, ''), true);
    PERFORM set_config('probe.project', v_project::text, true);
    PERFORM set_config('probe.project_owner', v_project_owner::text, true);
    PERFORM set_config('probe.item', v_item::text, true);
END $$;
-- #endregion

-- #region 1. No client writes public copy
DO $$
DECLARE
    r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('catalogue.listings'), ('catalogue.products'), ('catalogue.articles'),
        ('marketplace.service_blueprints'), ('projects.projects')
    ) AS t (tbl) LOOP
        PERFORM pg_temp.ok(NOT has_table_privilege('authenticated', r.tbl, 'INSERT')
            AND NOT has_table_privilege('anon', r.tbl, 'INSERT'), format('1 no client inserts into %s', r.tbl));
    END LOOP;
    FOR r IN SELECT * FROM (VALUES
        ('catalogue.listings', 'title'), ('catalogue.listings', 'description'),
        ('catalogue.listings', 'description_text'), ('catalogue.listings', 'seo_title'),
        ('catalogue.listings', 'seo_description'), ('catalogue.listings', 'delivery_label'),
        ('catalogue.listings', 'currency'),
        ('catalogue.products', 'title'), ('catalogue.products', 'description'), ('catalogue.products', 'specs'),
        ('catalogue.articles', 'title'), ('catalogue.articles', 'body'), ('catalogue.articles', 'body_text'),
        ('marketplace.service_blueprints', 'title'), ('marketplace.service_blueprints', 'description'),
        ('marketplace.service_blueprints', 'stage_template'), ('marketplace.service_blueprints', 'team_roles'),
        ('marketplace.service_blueprints', 'deliverables'), ('marketplace.service_blueprints', 'session_plan'),
        ('marketplace.service_blueprints', 'intake_fields'),
        ('projects.projects', 'title'), ('projects.projects', 'description'),
        ('projects.projects', 'description_text'), ('projects.projects', 'screening_questions')
    ) AS t (tbl, col) LOOP
        PERFORM pg_temp.ok(NOT has_column_privilege('authenticated', r.tbl, r.col, 'UPDATE')
            AND NOT has_column_privilege('anon', r.tbl, r.col, 'UPDATE'),
            format('1 no client updates %s.%s', r.tbl, r.col));
    END LOOP;
    FOR r IN SELECT * FROM (VALUES
        ('catalogue.listings', 'updated_at'),
        ('marketplace.service_blueprints', 'cover_file_id'),
        ('marketplace.service_blueprints', 'availability_preset_id'),
        ('projects.projects', 'status'), ('projects.projects', 'budget_amount_cents'),
        ('projects.projects', 'language_requirement')
    ) AS t (tbl, col) LOOP
        PERFORM pg_temp.ok(has_column_privilege('authenticated', r.tbl, r.col, 'UPDATE'),
            format('1 a client still writes %s.%s', r.tbl, r.col));
    END LOOP;
    PERFORM pg_temp.ok(NOT has_any_column_privilege('authenticated', 'catalogue.products', 'UPDATE')
        AND NOT has_any_column_privilege('authenticated', 'catalogue.articles', 'UPDATE'),
        '1 a product and an article take no client UPDATE at all');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM pg_policy p
         WHERE p.polrelid IN ('catalogue.listings'::regclass, 'catalogue.products'::regclass,
                              'catalogue.articles'::regclass, 'marketplace.service_blueprints'::regclass,
                              'projects.projects'::regclass)
           AND p.polcmd = 'a'),
        '1 no INSERT policy is left on the five tables');
    PERFORM pg_temp.ok(NOT EXISTS (
        SELECT 1 FROM pg_policy p
         WHERE p.polrelid IN ('catalogue.products'::regclass, 'catalogue.articles'::regclass) AND p.polcmd = 'w'),
        '1 nor an UPDATE policy on products and articles');
END $$;
-- #endregion

-- #region 2. The doors are the service role's
DO $$
DECLARE
    r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('org.save_profile(uuid,text,uuid,jsonb)', true),
        ('org.update_workspace(uuid,text,uuid,jsonb)', true),
        ('catalogue.create_listing(uuid,text,text,text,uuid,text,text)', true),
        ('catalogue.save_listing(uuid,uuid,jsonb)', true),
        ('catalogue.duplicate_listing(uuid,uuid)', true),
        ('catalogue.request_sale(uuid,uuid,text,uuid[],integer,text)', true),
        ('projects.create_project(uuid,jsonb)', true),
        ('projects.save_project_brief(uuid,uuid,jsonb,timestamp with time zone)', true),
        ('marketplace.instantiate_service_blueprint(uuid,uuid,jsonb,text,text,text,text)', true),
        ('org.fn_save_profile(text,uuid,jsonb)', false),
        ('org.fn_update_workspace(text,uuid,jsonb)', false),
        ('catalogue.fn_create_listing(text,text,text,uuid,text,text)', false),
        ('catalogue.fn_save_listing(uuid,jsonb)', false),
        ('catalogue.fn_duplicate_listing(uuid)', false),
        ('catalogue.fn_request_sale(uuid,text,uuid[],integer,text)', false),
        ('projects.fn_create_project(jsonb)', false),
        ('marketplace.fn_instantiate_service_blueprint(uuid,jsonb,text,text,text,text)', false),
        ('security.fn_assume_actor(uuid,boolean)', false),
        ('security.fn_release_actor(text)', false)
    ) AS t (sig, door) LOOP
        PERFORM pg_temp.ok(
            NOT has_function_privilege('authenticated', r.sig::regprocedure, 'EXECUTE')
            AND NOT has_function_privilege('anon', r.sig::regprocedure, 'EXECUTE')
            AND (NOT r.door OR has_function_privilege('service_role', r.sig::regprocedure, 'EXECUTE')),
            format('2 %s: no client executes it%s', r.sig, CASE WHEN r.door THEN '; the service role does' ELSE '' END));
    END LOOP;
END $$;
-- #endregion

-- #region 3. Each door acts for the user it is passed (as the write service calls it: service_role)
DO $$
DECLARE
    v_listing uuid := current_setting('probe.listing')::uuid;
    v_owner uuid := current_setting('probe.owner')::uuid;
    v_stranger uuid := current_setting('probe.stranger')::uuid;
    v_prior text := pg_catalog.current_setting('request.jwt.claim.sub', true);
    v_state text;
BEGIN
    -- Each door is called as the write service calls it (service_role); each check reads as the probe.
    PERFORM set_config('role', 'service_role', true);
    v_state := pg_temp.state_of(format(
        'SELECT catalogue.save_listing(%L, %L, %L)', v_stranger, v_listing, '{"title": "Not mine"}'));
    PERFORM pg_temp.ok(v_state = '42501', '3 a stranger acting on a seller''s listing is refused (42501)');
    v_state := pg_temp.state_of(format(
        'SELECT catalogue.save_listing(NULL, %L, %L)', v_listing, '{"title": "Nobody"}'));
    PERFORM pg_temp.ok(v_state = '42501', '3 nobody (a NULL actor) is refused as not signed in (42501)');
    v_state := pg_temp.state_of(format(
        'SELECT catalogue.save_listing(%L, %L, %L)', v_owner, v_listing, '{"title": "Probe doors title"}'));
    PERFORM set_config('role', 'none', true);
    PERFORM pg_temp.ok(v_state IS NULL
        AND (SELECT l.title FROM catalogue.listings l WHERE l.id = v_listing) = 'Probe doors title',
        '3 the seller, passed in, saves their listing');
    PERFORM pg_temp.ok(
        pg_catalog.current_setting('request.jwt.claim.sub', true) IS NOT DISTINCT FROM COALESCE(v_prior, '')
        AND COALESCE(pg_catalog.current_setting('projective.client_write', true), '') = '',
        '3 the acting user and the client-write marker end with the call');

    PERFORM set_config('role', 'service_role', true);
    v_state := pg_temp.state_of(format(
        'SELECT org.save_profile(%L, %L, %L, %L)', v_stranger, 'user', v_owner, '{"headline": "Not mine"}'));
    PERFORM pg_temp.ok(v_state LIKE '42501%', '3 a stranger acting on someone''s profile is refused (42501)');
    v_state := pg_temp.state_of(format(
        'SELECT org.save_profile(%L, %L, %L, %L)', v_owner, 'user', v_owner, '{"headline": "Probe doors headline"}'));
    PERFORM set_config('role', 'none', true);
    PERFORM pg_temp.ok(v_state IS NULL
        AND (SELECT u.headline FROM org.users_public u WHERE u.user_id = v_owner) = 'Probe doors headline',
        '3 the person, passed in, saves their own headline');
END $$;

-- A team listing needs an active member, as its UPDATE policy's WITH CHECK held it.
DO $$
DECLARE
    v_listing uuid := NULLIF(current_setting('probe.team_listing'), '')::uuid;
    v_member uuid := NULLIF(current_setting('probe.team_owner'), '')::uuid;
    v_team uuid := NULLIF(current_setting('probe.team'), '')::uuid;
    v_role uuid;
    v_state text;
BEGIN
    IF v_listing IS NULL THEN
        -- No seeded team listing by a plain member: a member joins a team and lists a product for it.
        SELECT t.id, tr.id INTO v_team, v_role
          FROM org.teams t JOIN org.team_roles tr ON tr.team_id = t.id
         WHERE t.status = 'active' ORDER BY t.created_at, tr.id LIMIT 1;
        SELECT u.user_id INTO v_member FROM org.users_public u
         WHERE NOT EXISTS (SELECT 1 FROM org.team_members m WHERE m.team_id = v_team AND m.user_id = u.user_id)
         ORDER BY u.user_id LIMIT 1;
        INSERT INTO org.team_members (team_id, user_id, role_id, role, status)
        VALUES (v_team, v_member, v_role, 'member', 'active');
        PERFORM set_config('role', 'service_role', true);
        v_listing := (catalogue.create_listing(v_member, 'product', 'Probe team product', NULL, v_team, 'USD')
                      ->> 'listing_id')::uuid;
        PERFORM set_config('role', 'none', true);
    END IF;
    UPDATE org.team_members SET status = 'left', left_at = now() WHERE team_id = v_team AND user_id = v_member;
    PERFORM set_config('role', 'service_role', true);
    v_state := pg_temp.state_of(format(
        'SELECT catalogue.save_listing(%L, %L, %L)', v_member, v_listing, '{"title": "Gone"}'));
    PERFORM pg_temp.ok(v_state = '42501', '3 a seller who left the team no longer edits its listing (42501)');
    v_state := pg_temp.state_of(format(
        'SELECT catalogue.create_listing(%L, %L, %L, NULL, %L, %L)', v_member, 'product', 'Probe again', v_team, 'USD'));
    PERFORM pg_temp.ok(v_state = '42501', '3 nor lists for it (42501)');
    PERFORM set_config('role', 'none', true);
END $$;
-- #endregion

-- #region 4. projects.save_project_brief
DO $$
DECLARE
    v_project uuid := current_setting('probe.project')::uuid;
    v_owner uuid := current_setting('probe.project_owner')::uuid;
    v_stranger uuid := current_setting('probe.stranger')::uuid;
    v_version timestamptz := (SELECT p.updated_at FROM projects.projects p WHERE p.id = v_project);
    v_out jsonb;
BEGIN
    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT projects.save_project_brief(%L, %L, %L)', v_stranger, v_project, '{"title": "Not mine"}')) = 'PW403',
        '4 someone who may not edit the project writes nothing (PW403)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT projects.save_project_brief(%L, %L, %L)', v_owner, v_project, '{"status": "active"}')) = '22023',
        '4 only the four brief keys are taken (22023)');
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT projects.save_project_brief(%L, %L, %L, %L)', v_owner, v_project, '{"title": "Stale"}',
        v_version - interval '1 minute')) LIKE 'PS409 %',
        '4 a stale copy is refused with the stored version (PS409)');
    v_out := projects.save_project_brief(v_owner, v_project,
        jsonb_build_object('title', 'Probe brief', 'description', jsonb_build_object('html', '<p>Probe</p>'),
                           'description_text', 'Probe'), v_version);
    PERFORM pg_temp.ok((v_out ->> 'updated_at')::timestamptz >= v_version
        AND (SELECT p.title = 'Probe brief' AND p.description_text = 'Probe' FROM projects.projects p WHERE p.id = v_project),
        '4 the owner writes the brief and is answered its new version');
    PERFORM set_config('role', 'none', true);
    UPDATE projects.projects SET status = 'archived', archived_at = now() WHERE id = v_project;
    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.ok(pg_temp.state_of(format(
        'SELECT projects.save_project_brief(%L, %L, %L)', v_owner, v_project, '{"title": "Archived"}')) = '55000',
        '4 an archived project''s brief is not written (55000)');
    PERFORM set_config('role', 'none', true);
END $$;
-- #endregion

-- #region 5. The refusal notice names Sightengine's categories
DO $$
DECLARE
    v_owner uuid := current_setting('probe.owner')::uuid;
    v_body text;
BEGIN
    PERFORM files.record_publication_screening(current_setting('probe.item')::uuid, 'showcase', 'flagged',
        '{"frames": 1, "categories": [{"label": "nazi", "score": 0.9, "frame": 0}], "text_entities": []}'::jsonb,
        '{"sightengine": "violence+offensive-2.0"}'::jsonb, v_owner, ARRAY['violence', 'hate_symbols']);
    -- Both notices are written in this one transaction, so each is found by its own words, not its order.
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM comms.notifications n
         WHERE n.user_id = v_owner AND n.type = 'publication.refused' AND n.created_at = now()
           AND n.body LIKE '%appears to contain violence and a hate symbol, so it wasn''t added to your showcase.%'),
        '5 the notice names violence and a hate symbol');
    PERFORM files.record_publication_screening(current_setting('probe.item')::uuid, 'avatar', 'flagged',
        '{"frames": 1, "categories": [], "text_entities": []}'::jsonb, '{"nudenet": "x"}'::jsonb, v_owner,
        ARRAY['contact_details']);
    PERFORM pg_temp.ok(EXISTS (
        SELECT 1 FROM comms.notifications n
         WHERE n.user_id = v_owner AND n.type = 'publication.refused' AND n.created_at = now()
           AND n.body LIKE '%contact details (an email, phone number, link or payment detail), so it wasn''t used as your profile photo.%'),
        '5 contact details alone still say what counts');
END $$;
-- #endregion

-- #region 6. The hosted thresholds are seeded in their shape
DO $$
DECLARE
    v jsonb := (SELECT p.value FROM security.platform_params p WHERE p.key = 'moderation_hosted_thresholds');
BEGIN
    PERFORM pg_temp.ok(jsonb_typeof(v -> 'image') = 'object' AND jsonb_typeof(v -> 'text') = 'object'
        AND v -> 'textLanguages' = '["en"]'::jsonb AND (v -> 'image' ->> 'nazi')::numeric = 0.75
        AND NOT (v -> 'image' ? 'combat_sport') AND NOT (v -> 'image' ? 'asian_swastika'),
        '6 moderation_hosted_thresholds: image and text classes, English, the benign classes left out');
END $$;
-- #endregion

ROLLBACK;
