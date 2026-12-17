-- ============================================================================
-- 00001400 functions search
-- Consolidated verbatim from: 0010_search_tables.sql, 0217_search_engine_pgvector.sql, 0219_search_engine_weights.sql, 0220_search_engine_rpc.sql
-- ============================================================================

-- #region Index visibility = directory visibility (SEC E6 / G12)
-- `is_active` is what makes an index row discoverable: the anon SELECT policies, the column grants and
-- search.fn_nearest / fn_nearest_to_entity all answer from rows where it is true, and promise to
-- answer nothing anon could not already read. So it is the source's own LISTED predicate, the one
-- the public directory (org.profiles_index, 00003001) and the project policies apply, never wider:
--   user, freelancer   users_public.visibility = 'public' (a freelancer row also needs is_freelancer)
--   team, business     status = 'active' AND visibility = 'public'
--   project            status = 'active' AND visibility = 'public'
-- `unlisted` is reachable by handle and never discoverable; a draft, archived, completed or
-- cancelled source is not listed at all. Before this, a team row was always active, a freelancer or
-- business row kept whatever it was born with, and every non-draft public project was listed.

/** Whether a person's freelancer row is listed: a public profile that is a freelancer. */
CREATE OR REPLACE FUNCTION search.fn_freelancer_listed(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT u.visibility = 'public' AND u.is_freelancer
          FROM org.users_public u WHERE u.user_id = p_user_id
    ), false);
$$;
-- #endregion

-- #region The index sync triggers (SEC G18)
-- Eight triggers keep the search indexes in step with their sources (00001800). Each is SECURITY
-- DEFINER: it fires on a write the caller may make and writes a search.*_index row the caller may not
-- (00002500 grants `authenticated` only SELECT on this schema, and every index table has a SELECT-only
-- policy), so an INVOKER sync would refuse the source write itself, from a statement the caller never
-- wrote. The index is derived and internal: the platform maintains it, not whoever triggered it.
--
-- Each one pins `search_path = ''` and names every object by its schema, as the rest of this file
-- does (SEC G18). A definer that resolves bare names through a path beginning with `public` runs
-- whatever a role managed to create there under the same name, with the owner's rights. The index
-- table carries an alias (`AS pi`, `AS ix`) so the ON CONFLICT arm reads the existing row by it.

CREATE OR REPLACE FUNCTION search.sync_team_to_index()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO search.profiles_index AS pi (
        entity_id, entity_type, display_name, fts, metadata,
        rating_average, rating_count, available_since, is_active, updated_at
    )
    VALUES (
        NEW.id, 'team', NEW.slug, pg_catalog.to_tsvector('english'::regconfig, COALESCE(NEW.slug, '')),
        pg_catalog.jsonb_build_object('payout_model', NEW.payout_model),
        NEW.rating_average, NEW.rating_count, NEW.available_since,
        NEW.status = 'active' AND NEW.visibility = 'public', pg_catalog.now()
    )
    ON CONFLICT (entity_id, entity_type) DO UPDATE SET
        display_name = EXCLUDED.display_name, fts = EXCLUDED.fts,
        metadata = pi.metadata || EXCLUDED.metadata,
        rating_average = EXCLUDED.rating_average, rating_count = EXCLUDED.rating_count,
        available_since = EXCLUDED.available_since,
        is_active = EXCLUDED.is_active,
        updated_at = pg_catalog.now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION search.sync_freelancer_to_index()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO search.profiles_index AS pi (
        entity_id, entity_type, display_name, fts, metadata,
        rating_average, rating_count, available_since, is_active, updated_at
    )
    VALUES (
        NEW.user_id, 'freelancer', 'Freelancer Profile',
        pg_catalog.to_tsvector('english'::regconfig, pg_catalog.array_to_string(NEW.skills, ' ')),
        pg_catalog.jsonb_build_object('skills', NEW.skills),
        NEW.rating_average, NEW.rating_count, NEW.available_since,
        search.fn_freelancer_listed(NEW.user_id), pg_catalog.now()
    )
    ON CONFLICT (entity_id, entity_type) DO UPDATE SET
        fts = EXCLUDED.fts, metadata = pi.metadata || EXCLUDED.metadata,
        rating_average = EXCLUDED.rating_average, rating_count = EXCLUDED.rating_count,
        available_since = EXCLUDED.available_since,
        is_active = EXCLUDED.is_active,
        updated_at = pg_catalog.now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION search.sync_project_to_index()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO search.projects_index AS ix (
        project_id, title, fts, industry_category_id, status, target_start_date, is_active, updated_at
    )
    VALUES (
        NEW.id, NEW.title, pg_catalog.to_tsvector('english'::regconfig, NEW.status::text || ' ' || NEW.title),
        NEW.industry_category_id, NEW.status::text, NEW.target_project_start_date,
        NEW.status = 'active' AND NEW.visibility = 'public', pg_catalog.now()
    )
    ON CONFLICT (project_id) DO UPDATE SET
        title = EXCLUDED.title, fts = EXCLUDED.fts,
        industry_category_id = EXCLUDED.industry_category_id,
        status = EXCLUDED.status, target_start_date = EXCLUDED.target_start_date,
        is_active = EXCLUDED.is_active, updated_at = pg_catalog.now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION search.sync_user_to_index()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO search.profiles_index AS pi (
        entity_id, entity_type, display_name, headline, fts, metadata,
        rating_average, rating_count, is_active, updated_at
    )
    VALUES (
        NEW.user_id, 'user', COALESCE(NEW.first_name, '') || ' ' || COALESCE(NEW.last_name, ''), NEW.headline,
        pg_catalog.to_tsvector('english'::regconfig,
            COALESCE(NEW.first_name, '') || ' ' || COALESCE(NEW.last_name, '') || ' ' || COALESCE(NEW.headline, '')),
        pg_catalog.jsonb_build_object('username', NEW.username),
        NEW.rating_average, NEW.rating_count,
        CASE WHEN NEW.visibility = 'public' THEN true ELSE false END, pg_catalog.now()
    )
    ON CONFLICT (entity_id, entity_type) DO UPDATE SET
        display_name = EXCLUDED.display_name, headline = EXCLUDED.headline, fts = EXCLUDED.fts,
        metadata = pi.metadata || EXCLUDED.metadata,
        rating_average = EXCLUDED.rating_average, rating_count = EXCLUDED.rating_count,
        is_active = EXCLUDED.is_active, updated_at = pg_catalog.now();

    -- The person's freelancer row is listed by THIS row's visibility, which sync_freelancer_to_index
    -- reads only when the freelancer profile itself changes. So a profile turned private, or a person
    -- who stops being a freelancer, must take the freelancer row out here (SEC G12).
    UPDATE search.profiles_index pi
       SET is_active = search.fn_freelancer_listed(NEW.user_id), updated_at = pg_catalog.now()
     WHERE pi.entity_type = 'freelancer' AND pi.entity_id = NEW.user_id
       AND pi.is_active IS DISTINCT FROM search.fn_freelancer_listed(NEW.user_id);
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION search.sync_business_to_index()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO search.profiles_index AS pi (
        entity_id, entity_type, display_name, fts, metadata,
        rating_average, rating_count, is_active, updated_at
    )
    VALUES (
        NEW.id, 'business', NEW.name, pg_catalog.to_tsvector('english'::regconfig, COALESCE(NEW.name, '')),
        pg_catalog.jsonb_build_object('plan', NEW.plan),
        NEW.rating_average, NEW.rating_count, NEW.status = 'active' AND NEW.visibility = 'public', pg_catalog.now()
    )
    ON CONFLICT (entity_id, entity_type) DO UPDATE SET
        display_name = EXCLUDED.display_name, fts = EXCLUDED.fts,
        metadata = pi.metadata || EXCLUDED.metadata,
        rating_average = EXCLUDED.rating_average, rating_count = EXCLUDED.rating_count,
        is_active = EXCLUDED.is_active,
        updated_at = pg_catalog.now();
    RETURN NEW;
END;
$$;
-- #endregion

-- #region Listing fts (Decision #217(f))
-- The one fts recipe for a listing's index row: the title at weight A, the seller's tags at B and the
-- body at C, so a tag match outranks a passing mention in the description but never the title.
CREATE OR REPLACE FUNCTION search.fn_listing_fts(p_title text, p_tags text[], p_body text)
RETURNS tsvector
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT pg_catalog.setweight(pg_catalog.to_tsvector('english'::regconfig, COALESCE(p_title, '')), 'A')
        || pg_catalog.setweight(pg_catalog.to_tsvector('english'::regconfig,
               pg_catalog.array_to_string(COALESCE(p_tags, '{}'::text[]), ' ')), 'B')
        || pg_catalog.setweight(pg_catalog.to_tsvector('english'::regconfig, COALESCE(p_body, '')), 'C')
$$;

-- A listing's tags in a stable order, so an unchanged set never rewrites its index row differently.
CREATE OR REPLACE FUNCTION search.fn_listing_tags(p_listing uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.array_agg(t.tag ORDER BY pg_catalog.lower(t.tag)), '{}'::text[])
      FROM catalogue.listing_tags t
     WHERE t.listing_id = p_listing
$$;

-- A tag change re-syncs the listing's index row (`trg_listing_tags_touch`, 00001800): the tags live
-- on `catalogue.listing_tags`, so neither the blueprint nor the listing trigger sees them change.
CREATE OR REPLACE FUNCTION search.fn_listing_tags_touch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_listing catalogue.listings;
    v_tags text[];
BEGIN
    SELECT * INTO v_listing FROM catalogue.listings l
     WHERE l.id = CASE TG_OP WHEN 'DELETE' THEN OLD.listing_id ELSE NEW.listing_id END;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_tags := search.fn_listing_tags(v_listing.id);
    IF v_listing.kind = 'service'::catalogue.listing_kind THEN
        UPDATE search.services_index si
           SET tags = v_tags, fts = search.fn_listing_fts(b.title, v_tags, b.description_text), updated_at = pg_catalog.now()
          FROM marketplace.service_blueprints b
         WHERE b.id = v_listing.service_blueprint_id AND si.service_id = b.id;
    ELSE
        UPDATE search.catalogue_index ci
           SET tags = v_tags,
               fts = search.fn_listing_fts(v_listing.title, v_tags, v_listing.description_text || ' ' || v_listing.category),
               updated_at = pg_catalog.now()
         WHERE ci.entity_type = 'product' AND ci.entity_id = v_listing.product_id;
    END IF;
    RETURN NULL;
END;
$$;
-- #endregion

-- One of the index sync triggers (SEC G18; see their region above): `search_path = ''`.
CREATE OR REPLACE FUNCTION search.sync_service_to_index()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tags text[];
BEGIN
    v_tags := COALESCE((
        SELECT pg_catalog.array_agg(t.tag ORDER BY pg_catalog.lower(t.tag))
          FROM catalogue.listing_tags t
          JOIN catalogue.listings l ON l.id = t.listing_id
         WHERE l.service_blueprint_id = NEW.id
    ), '{}'::text[]);
    INSERT INTO search.services_index AS ix (
        service_id, title, tags, fts, is_public,
        rating_average, rating_count, updated_at
    )
    VALUES (
        NEW.id, NEW.title, v_tags, search.fn_listing_fts(NEW.title, v_tags, NEW.description_text),
        NEW.is_published, NEW.rating_average, NEW.rating_count, pg_catalog.now()
    )
    ON CONFLICT (service_id) DO UPDATE SET
        title = EXCLUDED.title, tags = EXCLUDED.tags, fts = EXCLUDED.fts, is_public = EXCLUDED.is_public,
        rating_average = EXCLUDED.rating_average, rating_count = EXCLUDED.rating_count,
        updated_at = pg_catalog.now();
    RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- search.catalogue_index sync (Decision #179). A product's discovery facts live on
-- its LISTING (title, description, status); an article is its own row. Visibility is
-- the source's `published` status. Definers, for the reason given above the project
-- sync. The embedding columns are left alone: a stale text is caught by its hash. Both pin
-- `search_path = ''` (SEC G18), as the index sync triggers above do.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.sync_product_listing_to_index()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tags text[];
BEGIN
    IF NEW.kind <> 'product' OR NEW.product_id IS NULL THEN
        RETURN NEW;
    END IF;
    v_tags := search.fn_listing_tags(NEW.id);
    INSERT INTO search.catalogue_index AS ix (entity_type, entity_id, title, tags, fts, is_public, updated_at)
    VALUES (
        'product', NEW.product_id, NEW.title, v_tags,
        search.fn_listing_fts(NEW.title, v_tags, COALESCE(NEW.description_text, '') || ' ' || COALESCE(NEW.category, '')),
        NEW.status = 'published', pg_catalog.now()
    )
    ON CONFLICT (entity_type, entity_id) DO UPDATE SET
        title = EXCLUDED.title, tags = EXCLUDED.tags, fts = EXCLUDED.fts, is_public = EXCLUDED.is_public,
        updated_at = pg_catalog.now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION search.sync_article_to_index()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO search.catalogue_index AS ix (entity_type, entity_id, title, fts, is_public, updated_at)
    VALUES (
        'article', NEW.id, NEW.title,
        pg_catalog.to_tsvector('english'::regconfig,
            NEW.title || ' ' || COALESCE(NEW.topic, '') || ' ' || COALESCE(NEW.summary, '')),
        NEW.status = 'published', pg_catalog.now()
    )
    ON CONFLICT (entity_type, entity_id) DO UPDATE SET
        title = EXCLUDED.title, fts = EXCLUDED.fts, is_public = EXCLUDED.is_public,
        updated_at = pg_catalog.now();
    RETURN NEW;
END;
$$;

-- =============================================================================
-- 0215_search_engine_weights.sql
-- Admin-tunable ranking weights + admin guard.
--
-- `search.search_weights` is the single source of truth for every coefficient in
-- the scoring matrix. An admin can monitor and live-adjust individual weights via
-- the admin API (fn_get_weights / fn_set_weight) WITHOUT a code change or deploy —
-- the discovery catalogue reads it through search.ranking_weights().
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Admin guard: reused by weight-management + analytics RPCs. ops.admin_users is
-- an internal (non-exposed) table, so this is SECURITY DEFINER.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.is_admin(p_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ops, public
AS $$
  SELECT EXISTS (SELECT 1 FROM ops.admin_users WHERE user_id = p_user_id);
$$;

-- -----------------------------------------------------------------------------
-- fn_log_query — write search execution telemetry (guest-safe). The row is the
-- caller's: auth.uid(), NULL for a guest. It takes no user id, so nobody can log a
-- search in another person's name, and it is the table's only writer (no client role
-- holds INSERT on search.query_logs). p_query_embedding is the voyage-4 query vector
-- when semantic ranking ran, else NULL.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.fn_log_query(
  p_query       text,
  p_entity_type text,
  p_filters     jsonb,
  p_result_count integer,
  p_duration_ms  integer,
  p_candidate_pool integer DEFAULT NULL,
  p_query_embedding public.vector(1024) DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO search.query_logs
    (user_id, search_query, query_embedding, filters_applied, entity_type, duration_ms, result_count, matched_density)
  VALUES
    -- A minor's searches are logged anonymously, with no query vector (Decision #208).
    (CASE WHEN org.fn_is_minor(auth.uid()) THEN NULL ELSE auth.uid() END, coalesce(p_query, ''),
     CASE WHEN org.fn_is_minor(auth.uid()) THEN NULL ELSE p_query_embedding END,
     coalesce(p_filters, '{}'::jsonb), p_entity_type, p_duration_ms, p_result_count,
     CASE WHEN p_candidate_pool > 0 THEN round(p_result_count::numeric / p_candidate_pool, 4) ELSE NULL END);
$$;

-- -----------------------------------------------------------------------------
-- ADMIN: analytics on query timings, matching density, weight distribution.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.fn_search_analytics(p_window_hours integer DEFAULT 168)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = search, public
AS $$
DECLARE result jsonb;
BEGIN
  IF NOT search.is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'window_hours', p_window_hours,
    'performance', (
      SELECT jsonb_build_object(
        'total_queries', count(*),
        'avg_duration_ms', round(avg(duration_ms), 2),
        'p95_duration_ms', percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms),
        'max_duration_ms', max(duration_ms),
        'avg_result_count', round(avg(result_count), 2),
        'avg_matched_density', round(avg(matched_density), 4)
      )
      FROM search.query_logs
      WHERE created_at > now() - make_interval(hours => p_window_hours)
    ),
    'by_entity_type', (
      SELECT coalesce(jsonb_object_agg(entity_type, cnt), '{}'::jsonb)
      FROM (SELECT coalesce(entity_type, 'all') entity_type, count(*) cnt
            FROM search.query_logs
            WHERE created_at > now() - make_interval(hours => p_window_hours)
            GROUP BY 1) t
    ),
    'top_queries', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('query', search_query, 'count', cnt) ORDER BY cnt DESC), '[]'::jsonb)
      FROM (SELECT search_query, count(*) cnt FROM search.query_logs
            WHERE created_at > now() - make_interval(hours => p_window_hours) AND search_query <> ''
            GROUP BY 1 ORDER BY cnt DESC LIMIT 10) t
    ),
    'weight_distribution', (
      SELECT jsonb_object_agg(scope, jsonb_build_object('factors', cnt, 'total_weight', tw))
      FROM (SELECT scope, count(*) cnt, round(sum(weight), 2) tw
            FROM search.search_weights WHERE is_active GROUP BY scope) t
    ),
    'index_density', jsonb_build_object(
      'profiles', (SELECT count(*) FROM search.profiles_index WHERE is_active),
      'services', (SELECT count(*) FROM search.services_index WHERE is_public),
      'projects', (SELECT count(*) FROM search.projects_index WHERE is_active)
    )
  ) INTO result;

  RETURN result;
END;
$$;

-- -----------------------------------------------------------------------------
-- ADMIN: read + live-adjust weights.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.fn_get_weights()
RETURNS SETOF search.search_weights
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = search, public AS $$
BEGIN
  IF NOT search.is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM search.search_weights ORDER BY scope, key;
END;
$$;

CREATE OR REPLACE FUNCTION search.fn_set_weight(p_key text, p_weight numeric)
RETURNS search.search_weights
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = search, public AS $$
DECLARE row search.search_weights;
BEGIN
  IF NOT search.is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;
  UPDATE search.search_weights
     SET weight = greatest(0, p_weight), updated_at = now(), updated_by = auth.uid()
   WHERE key = p_key
   RETURNING * INTO row;
  IF row IS NULL THEN
    RAISE EXCEPTION 'unknown weight key: %', p_key USING ERRCODE = '22023';
  END IF;
  RETURN row;
END;
$$;

-- =============================================================================
-- Discovery signals — the personalised Home feed and the catalogue's quality score
-- (PRODUCT_SPEC §Reputation & Discovery; packages/backend/services/explore/ranking.ts).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- ranking_weights — the scoring matrix's COEFFICIENTS, for the discovery catalogue.
-- The table stays admin-read (00002014): its rows also name who tuned them. This door
-- projects only what a reader of the ranking needs — the key, the weight, whether the
-- factor is on — and is a definer because the guest catalogue reads it as `anon`.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.ranking_weights()
RETURNS TABLE (key text, weight numeric, is_active boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = search, public
AS $$
  SELECT w.key, w.weight, w.is_active FROM search.search_weights w ORDER BY w.key;
$$;

-- -----------------------------------------------------------------------------
-- fn_starter_boost_inputs — what the catalogue decides the starter boost on (Decision #772): the dials,
-- and the people whose portfolio counts as verified. That is a passed identity check (the same
-- kyc_status the verification stamp reads) and at least starter_boost_min_pieces public pieces, each
-- with a picture a guest can see: the pieces org.get_profile_portfolio shows. It proves who they are, not
-- that the work is theirs. A team has no portfolio, so a team is never on the list. Server only.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.fn_starter_boost_inputs()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH dials AS (
        SELECT
            COALESCE(bool_or((p.value #>> '{}')::boolean) FILTER (WHERE p.key = 'starter_boost_requires_verified'), true) AS requires_verified,
            GREATEST(1, COALESCE(max((p.value #>> '{}')::numeric) FILTER (WHERE p.key = 'starter_boost_min_pieces'), 3)) AS min_pieces,
            GREATEST(1, COALESCE(max((p.value #>> '{}')::numeric) FILTER (WHERE p.key = 'starter_boost_fade_reviews'), 5)) AS fade_reviews,
            GREATEST(0, COALESCE(max((p.value #>> '{}')::numeric) FILTER (WHERE p.key = 'discovery_turn_hours'), 6)) AS turn_hours
        FROM security.platform_params p
        WHERE p.key IN ('starter_boost_requires_verified', 'starter_boost_min_pieces', 'starter_boost_fade_reviews', 'discovery_turn_hours')
    )
    SELECT jsonb_build_object(
        'requires_verified', d.requires_verified,
        'fade_reviews', d.fade_reviews,
        'turn_hours', d.turn_hours,
        'verified_ids', COALESCE((
            SELECT jsonb_agg(fp.user_id ORDER BY fp.user_id)
            FROM org.freelancer_profiles fp
            WHERE fp.kyc_status = 'verified'::finance.kyc_status
              AND (
                  SELECT count(*)
                  FROM org.portfolios pf
                  WHERE pf.user_id = fp.user_id
                    AND pf.is_public
                    AND pf.archived_at IS NULL
                    AND CASE
                        WHEN EXISTS (SELECT 1 FROM org.portfolio_media m WHERE m.portfolio_id = pf.id) THEN EXISTS (
                            SELECT 1 FROM org.portfolio_media m
                            WHERE m.portfolio_id = pf.id AND files.fn_public_media_ref (m.file_id) IS NOT NULL
                        )
                        ELSE files.fn_public_media_ref (pf.cover_file_id) IS NOT NULL
                    END
              ) >= d.min_pieces
        ), '[]'::jsonb)
    )
    FROM dials d;
$$;

-- -----------------------------------------------------------------------------
-- trending_entities — what the marketplace is opening right now: per entity, the
-- distinct people who viewed it (org.recent_views) or saved it (org.user_bookmarks)
-- inside the window, a save counting double. AGGREGATES ONLY, and only past a floor
-- of three distinct people, so no row can be traced back to one person's history —
-- which is what lets it run as a definer for `anon` while both tables stay read-own.
-- The window is clamped to 1..30 days and the answer to 1..100 rows.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.trending_entities(
  p_days  integer DEFAULT 7,
  p_limit integer DEFAULT 24
)
RETURNS TABLE (entity_type text, entity_id uuid, people integer, score numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = org, public
AS $$
  WITH win AS (
    SELECT now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30)) AS since
  ),
  signals AS (
    SELECT rv.user_id, rv.entity_type, rv.entity_id, 1.0 AS weight
      FROM org.recent_views rv, win
     WHERE rv.viewed_at >= win.since
    UNION ALL
    SELECT ub.user_id, ub.entity_type::text, ub.entity_id, 2.0
      FROM org.user_bookmarks ub, win
     WHERE ub.created_at >= win.since
  )
  SELECT s.entity_type, s.entity_id, count(DISTINCT s.user_id)::integer, sum(s.weight)
    FROM signals s
   GROUP BY s.entity_type, s.entity_id
  HAVING count(DISTINCT s.user_id) >= 3
   ORDER BY sum(s.weight) DESC, count(DISTINCT s.user_id) DESC, s.entity_id
   LIMIT least(greatest(coalesce(p_limit, 24), 1), 100);
$$;

-- -----------------------------------------------------------------------------
-- record_view — the SIGNED-IN caller opened a discovery item: move it to the top of
-- their history and lean their affinity toward its topics.
--
-- The only writer of org.recent_views (00002520 revokes the client's INSERT/UPDATE),
-- because it stamps the times itself: a client-written `viewed_at` in the future
-- would hold an item inside the Trending window forever. The person is auth.uid(),
-- never a parameter, so nobody records a view as somebody else. The discovery service
-- resolves the entity from the PUBLISHED catalogue before calling, so the id names a
-- live listing or profile; a direct call can only ever add to the caller's own rows.
--
-- Affinity (search.user_affinity, one row per topic) decays with a 14-day half-life
-- before each +1, so last month's browsing fades instead of outvoting this week's —
-- the reader applies the same decay. At most eight topics of 60 characters count.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.record_view(
  p_entity_type text,
  p_entity_id   uuid,
  p_topics      text[] DEFAULT '{}'::text[]
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = org, search, public
AS $$
DECLARE
  v_user  uuid := auth.uid();
  v_topic text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'record_view: sign in to keep a viewing history' USING ERRCODE = '42501';
  END IF;
  -- No behavioural profile of a minor (UK Children's Code, Decision #208): nothing is recorded.
  IF org.fn_is_minor(v_user) THEN
    RETURN;
  END IF;

  INSERT INTO org.recent_views (user_id, entity_type, entity_id)
  VALUES (v_user, p_entity_type, p_entity_id)
  ON CONFLICT (user_id, entity_type, entity_id) DO UPDATE
     SET viewed_at = now(), view_count = org.recent_views.view_count + 1;

  FOR v_topic IN
    SELECT DISTINCT left(lower(btrim(t)), 60)
      FROM unnest(coalesce(p_topics, '{}'::text[])) AS t
     WHERE btrim(t) <> ''
     LIMIT 8
  LOOP
    INSERT INTO search.user_affinity (user_id, category_slug, affinity_score, updated_at)
    VALUES (v_user, v_topic, 1, now())
    ON CONFLICT (user_id, category_slug) DO UPDATE
       SET affinity_score = search.user_affinity.affinity_score
             * power(0.5, extract(epoch FROM now() - coalesce(search.user_affinity.updated_at, now())) / 1209600.0)
             + 1,
           updated_at = now();
  END LOOP;
END;
$$;

-- =============================================================================
-- Embeddings — voyage-4, 1024 dimensions, unit length (Decision #179). Inner
-- product therefore ranks exactly as cosine similarity; the HNSW indexes use
-- vector_ip_ops (00004004). Vectors are written by fn_set_embedding alone and
-- leave the database only as ids + scores.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- fn_set_embedding — store one entity's vector, the model that made it and the
-- hash of the text it was made from (so an unchanged text is never re-embedded).
-- service_role only (00002510). FALSE when the entity has no index row. A vector
-- off unit length (L2 norm outside 1 ± 1e-3) is refused with its own SQLSTATE,
-- PV422, because inner product ranks as cosine only on unit vectors (CAS S3); the
-- embedding sync logs that refusal and skips the entity.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.fn_set_embedding(
  p_entity_type text,
  p_entity_id   uuid,
  p_embedding   public.vector(1024),
  p_model       text,
  p_hash        text
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_norm double precision;
BEGIN
  IF p_embedding IS NULL OR public.vector_dims(p_embedding) <> 1024 THEN
    RAISE EXCEPTION 'fn_set_embedding: a 1024-dimension vector is required' USING ERRCODE = '22023';
  END IF;
  v_norm := public.vector_norm(p_embedding);
  IF abs(v_norm - 1) > 1e-3 THEN
    RAISE EXCEPTION 'fn_set_embedding: a unit-length vector is required, not norm %', round(v_norm::numeric, 6)
      USING ERRCODE = 'PV422';
  END IF;
  IF coalesce(btrim(p_model), '') = '' OR coalesce(btrim(p_hash), '') = '' THEN
    RAISE EXCEPTION 'fn_set_embedding: the model and the text hash are required' USING ERRCODE = '22023';
  END IF;

  CASE p_entity_type
    WHEN 'service_blueprint' THEN
      UPDATE search.services_index
         SET embedding = p_embedding, embedding_model = p_model, embedding_hash = p_hash, embedded_at = now()
       WHERE service_id = p_entity_id;
    WHEN 'project' THEN
      UPDATE search.projects_index
         SET embedding = p_embedding, embedding_model = p_model, embedding_hash = p_hash, embedded_at = now()
       WHERE project_id = p_entity_id;
    WHEN 'user', 'freelancer', 'team', 'business' THEN
      UPDATE search.profiles_index
         SET embedding = p_embedding, embedding_model = p_model, embedding_hash = p_hash, embedded_at = now()
       WHERE entity_id = p_entity_id AND entity_type = p_entity_type::search.profile_entity_type;
    WHEN 'product', 'article' THEN
      UPDATE search.catalogue_index
         SET embedding = p_embedding, embedding_model = p_model, embedding_hash = p_hash, embedded_at = now()
       WHERE entity_type = p_entity_type AND entity_id = p_entity_id;
    ELSE
      RAISE EXCEPTION 'fn_set_embedding: unknown entity type %', p_entity_type USING ERRCODE = '22023';
  END CASE;
  RETURN FOUND;
END;
$$;

-- -----------------------------------------------------------------------------
-- fn_nearest — the public rows closest to p_embedding, best first, as
-- (entity_type, entity_id, score = cosine similarity). Visibility is each index's
-- own public rule — the USING clause of its anon SELECT policy (00002014) — so it
-- answers nothing anon could not already read, and never a vector. p_types NULL =
-- every type (the discovery vocabulary: service_blueprint · product · article ·
-- project · user · freelancer · team · business); p_limit is clamped to 1..100.
-- HNSW filters AFTER its candidate scan, so a narrow p_types starves at pgvector's
-- default of 40 candidates. The function sets its own: 200 candidates, and an
-- iterative scan that keeps walking the graph until each branch has p_limit rows
-- that pass its filter (Decision #339 ruling N4; CAS S7, S11). relaxed_order may
-- hand a branch its rows slightly out of distance order; the outer ORDER BY ranks
-- them exactly.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.fn_nearest(
  p_embedding public.vector(1024),
  p_types     text[]  DEFAULT NULL,
  p_exclude   uuid[]  DEFAULT '{}'::uuid[],
  p_limit     integer DEFAULT 24
)
RETURNS TABLE (entity_type text, entity_id uuid, score double precision)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET hnsw.ef_search = 200
SET hnsw.iterative_scan = relaxed_order
AS $$
  SELECT n.entity_type, n.entity_id, n.score
    FROM (
      (SELECT 'service_blueprint'::text AS entity_type, si.service_id AS entity_id,
              -(si.embedding OPERATOR(public.<#>) p_embedding) AS score
         FROM search.services_index si
        WHERE p_embedding IS NOT NULL AND si.is_public AND si.embedding IS NOT NULL
          AND (p_types IS NULL OR 'service_blueprint' = ANY (p_types))
          AND si.service_id <> ALL (coalesce(p_exclude, '{}'::uuid[]))
        ORDER BY si.embedding OPERATOR(public.<#>) p_embedding
        LIMIT least(greatest(coalesce(p_limit, 24), 1), 100))
      UNION ALL
      (SELECT 'project'::text, pr.project_id, -(pr.embedding OPERATOR(public.<#>) p_embedding)
         FROM search.projects_index pr
        WHERE p_embedding IS NOT NULL AND pr.is_active AND pr.embedding IS NOT NULL
          AND (p_types IS NULL OR 'project' = ANY (p_types))
          AND pr.project_id <> ALL (coalesce(p_exclude, '{}'::uuid[]))
        ORDER BY pr.embedding OPERATOR(public.<#>) p_embedding
        LIMIT least(greatest(coalesce(p_limit, 24), 1), 100))
      UNION ALL
      (SELECT pi.entity_type::text, pi.entity_id, -(pi.embedding OPERATOR(public.<#>) p_embedding)
         FROM search.profiles_index pi
        WHERE p_embedding IS NOT NULL AND pi.is_active AND pi.embedding IS NOT NULL
          AND (p_types IS NULL OR pi.entity_type::text = ANY (p_types))
          AND pi.entity_id <> ALL (coalesce(p_exclude, '{}'::uuid[]))
        ORDER BY pi.embedding OPERATOR(public.<#>) p_embedding
        LIMIT least(greatest(coalesce(p_limit, 24), 1), 100))
      UNION ALL
      (SELECT ci.entity_type, ci.entity_id, -(ci.embedding OPERATOR(public.<#>) p_embedding)
         FROM search.catalogue_index ci
        WHERE p_embedding IS NOT NULL AND ci.is_public AND ci.embedding IS NOT NULL
          AND (p_types IS NULL OR ci.entity_type = ANY (p_types))
          AND ci.entity_id <> ALL (coalesce(p_exclude, '{}'::uuid[]))
        ORDER BY ci.embedding OPERATOR(public.<#>) p_embedding
        LIMIT least(greatest(coalesce(p_limit, 24), 1), 100))
    ) n
   ORDER BY n.score DESC, n.entity_type, n.entity_id
   LIMIT least(greatest(coalesce(p_limit, 24), 1), 100);
$$;

-- -----------------------------------------------------------------------------
-- fn_nearest_to_entity — fn_nearest seeded with one PUBLIC entity's stored vector
-- (a /view page's "Similar" rail). The vector is read here, inside the database, so
-- it never crosses the wire and the server needs no service-role read on a public
-- page (Decision #178(b)). The entity itself is always excluded; empty when it is
-- not public or has no vector yet. It carries fn_nearest's HNSW settings too.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.fn_nearest_to_entity(
  p_entity_type text,
  p_entity_id   uuid,
  p_types       text[]  DEFAULT NULL,
  p_exclude     uuid[]  DEFAULT '{}'::uuid[],
  p_limit       integer DEFAULT 24
)
RETURNS TABLE (entity_type text, entity_id uuid, score double precision)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET hnsw.ef_search = 200
SET hnsw.iterative_scan = relaxed_order
AS $$
  WITH source AS (
    SELECT CASE
      WHEN p_entity_type = 'service_blueprint' THEN
        (SELECT si.embedding FROM search.services_index si
          WHERE si.service_id = p_entity_id AND si.is_public)
      WHEN p_entity_type = 'project' THEN
        (SELECT pr.embedding FROM search.projects_index pr
          WHERE pr.project_id = p_entity_id AND pr.is_active)
      WHEN p_entity_type IN ('user', 'freelancer', 'team', 'business') THEN
        (SELECT pi.embedding FROM search.profiles_index pi
          WHERE pi.entity_id = p_entity_id AND pi.entity_type::text = p_entity_type AND pi.is_active)
      WHEN p_entity_type IN ('product', 'article') THEN
        (SELECT ci.embedding FROM search.catalogue_index ci
          WHERE ci.entity_type = p_entity_type AND ci.entity_id = p_entity_id AND ci.is_public)
    END AS v
  )
  SELECT n.entity_type, n.entity_id, n.score
    FROM source
   CROSS JOIN LATERAL search.fn_nearest(
     source.v, p_types, array_append(coalesce(p_exclude, '{}'::uuid[]), p_entity_id), p_limit
   ) n
   WHERE source.v IS NOT NULL
   ORDER BY n.score DESC, n.entity_type, n.entity_id;
$$;

-- -----------------------------------------------------------------------------
-- fn_nearest_for_viewer — the public rows closest to the SIGNED-IN caller's own
-- context, best first, as (entity_type, entity_id, score) (Decision #585). The
-- context is one normalised vector: the stored vectors of the public items
-- auth.uid() clicked, saved, viewed, hired, applied to or messaged about in the
-- last 90 days, each weighted by its event's `weight` and a 14-day half-life (the
-- topic-affinity decay, finance-model.md §16.7). It reads only the caller's own
-- search.interest_events, and below 5 such events it answers nothing, so a viewer
-- with almost no history keeps the shared order. A page they opened from a promoted
-- card is left out (Decision #770): paying for a click never moves an organic result. The vector is computed here, is
-- never returned and never stored: what leaves is ids and scores, exactly as
-- fn_nearest answers (anon and authenticated can never read a vector, 00002520).
-- The caller's own profile, teams, businesses, listings and projects are never
-- in it. p_types NULL = every discovery kind; p_limit (1..100) applies PER KIND,
-- so one kind cannot crowd another out of a Home feed. It carries fn_nearest's
-- HNSW settings, and each kind runs through fn_nearest itself.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search.fn_nearest_for_viewer(
  p_types   text[]  DEFAULT NULL,
  p_exclude uuid[]  DEFAULT '{}'::uuid[],
  p_limit   integer DEFAULT 24
)
RETURNS TABLE (entity_type text, entity_id uuid, score double precision)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET hnsw.ef_search = 200
SET hnsw.iterative_scan = relaxed_order
AS $$
DECLARE
  v_user    uuid := auth.uid();
  v_events  integer;
  v_context public.vector(1024);
  v_own     uuid[];
BEGIN
  IF v_user IS NULL THEN
    RETURN;
  END IF;

  SELECT count(*)::integer INTO v_events
    FROM search.interest_events e
   WHERE e.user_id = v_user
     AND e.event_type IN ('click', 'save', 'view', 'hire', 'apply', 'message')
     AND e.entity_id IS NOT NULL
     AND e.weight > 0
     AND e.created_at >= now() - interval '90 days'
     AND NOT marketplace.fn_is_promoted_view(e.user_id, e.event_type, e.entity_id, e.created_at);
  IF v_events < 5 THEN
    RETURN;
  END IF;

  WITH per_entity AS (
    SELECT e.entity_type, e.entity_id,
           sum(e.weight * pg_catalog.power(0.5,
               extract(epoch FROM (now() - e.created_at)) / 1209600.0))::real AS w
      FROM search.interest_events e
     WHERE e.user_id = v_user
       AND e.event_type IN ('click', 'save', 'view', 'hire', 'apply', 'message')
       AND e.entity_id IS NOT NULL
       AND e.weight > 0
       AND e.created_at >= now() - interval '90 days'
       AND NOT marketplace.fn_is_promoted_view(e.user_id, e.event_type, e.entity_id, e.created_at)
     GROUP BY e.entity_type, e.entity_id
  ),
  vectors AS (
    SELECT pe.w, si.embedding
      FROM per_entity pe
      JOIN search.services_index si
        ON pe.entity_type IN ('service', 'service_blueprint') AND si.service_id = pe.entity_id
     WHERE si.is_public AND si.embedding IS NOT NULL
    UNION ALL
    SELECT pe.w, pr.embedding
      FROM per_entity pe
      JOIN search.projects_index pr ON pe.entity_type = 'project' AND pr.project_id = pe.entity_id
     WHERE pr.is_active AND pr.embedding IS NOT NULL
    UNION ALL
    SELECT pe.w, pi.embedding
      FROM per_entity pe
      JOIN search.profiles_index pi
        ON pi.entity_id = pe.entity_id AND pi.entity_type::text = pe.entity_type
     WHERE pi.is_active AND pi.embedding IS NOT NULL
    UNION ALL
    SELECT pe.w, ci.embedding
      FROM per_entity pe
      JOIN search.catalogue_index ci ON ci.entity_type = pe.entity_type AND ci.entity_id = pe.entity_id
     WHERE ci.is_public AND ci.embedding IS NOT NULL
  )
  SELECT public.l2_normalize(public.sum(
           v.embedding OPERATOR(public.*)
           pg_catalog.array_fill(v.w, ARRAY[1024])::public.vector(1024)))
    INTO v_context
    FROM vectors v
   WHERE v.w > 0;
  IF v_context IS NULL OR public.vector_norm(v_context) = 0 THEN
    RETURN;
  END IF;

  v_own := ARRAY(
    SELECT v_user
    UNION
    SELECT tm.team_id FROM org.team_members tm
     WHERE tm.user_id = v_user AND tm.status = 'active'
    UNION
    SELECT bm.business_id FROM org.business_members bm
     WHERE bm.user_id = v_user AND bm.status = 'active'
    UNION
    SELECT coalesce(l.service_blueprint_id, l.product_id)
      FROM catalogue.listings l
     WHERE coalesce(l.service_blueprint_id, l.product_id) IS NOT NULL
       AND (l.owner_user_id = v_user
            OR l.owner_team_id IN (SELECT tm.team_id FROM org.team_members tm
                                    WHERE tm.user_id = v_user AND tm.status = 'active'))
    UNION
    SELECT p.id
      FROM projects.projects p
     WHERE p.owner_user_id = v_user
        OR p.client_user_id = v_user
        OR p.owner_team_id IN (SELECT tm.team_id FROM org.team_members tm
                                WHERE tm.user_id = v_user AND tm.status = 'active')
        OR p.client_business_id IN (SELECT bm.business_id FROM org.business_members bm
                                     WHERE bm.user_id = v_user AND bm.status = 'active')
  );

  RETURN QUERY
    SELECT n.entity_type, n.entity_id, n.score
      FROM pg_catalog.unnest(coalesce(p_types, ARRAY['service_blueprint', 'product', 'article',
             'project', 'user', 'freelancer', 'team', 'business'])) AS k(kind)
     CROSS JOIN LATERAL search.fn_nearest(
       v_context, ARRAY[k.kind], v_own || coalesce(p_exclude, '{}'::uuid[]), p_limit
     ) n
     ORDER BY n.score DESC, n.entity_type, n.entity_id;
END;
$$;

-- #region Profiling off for under-18 accounts (Decision #208)
-- `search.interest_events` is written through search.fn_record_interest_events (PRD-C36, below), with
-- `user_id` the viewer InterestBackendService proved from their token, so a minor's impressions,
-- clicks and page views are dropped here rather than refused — the page never notices.
CREATE OR REPLACE FUNCTION search.trg_interest_events_minor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.user_id IS NOT NULL AND org.fn_is_minor(NEW.user_id) THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region A listing's page views count once per viewer per 30 minutes (MARKETPLACE SC5)
-- The listing page beacons one 'view' when it is shown (`ListingViewBeacon`), through the same door
-- as every discovery event (search.fn_record_interest_events, below; PRD-C36), and the seller's
-- analytics count those rows. So the rules that keep the count honest sit here, where every writer
-- passes, and a view that breaks one is dropped rather than refused, like a minor's event above: a
-- view with no visitor at all; a view by the listing's own seller or an active member of the team
-- that owns it (the row's viewer, which the door takes from the verified token, or auth.uid() when a
-- privileged writer such as a seed sends the row unattributed under someone's claims); and a repeat
-- by the same visitor (the signed-in person, else the guest's session) within 30 minutes either side
-- of one already stored. The door stamps created_at itself, so the window is measured on the server's
-- clock, never the caller's. A definer,
-- because it reads other people's events and the owning team's roster; the advisory lock makes two
-- racing beacons from one visitor one view.
CREATE OR REPLACE FUNCTION search.trg_interest_events_view()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_viewer uuid := COALESCE(NEW.user_id, auth.uid());
    v_visitor text := COALESCE(NEW.user_id::text, NEW.session_id);
BEGIN
    IF NEW.event_type <> 'view' THEN
        RETURN NEW;
    END IF;
    IF NEW.entity_id IS NULL OR v_visitor IS NULL THEN
        RETURN NULL;
    END IF;

    IF v_viewer IS NOT NULL AND EXISTS (
        SELECT 1
          FROM catalogue.listings l
         WHERE ((NEW.entity_type = 'service' AND l.service_blueprint_id = NEW.entity_id)
             OR (NEW.entity_type = 'product' AND l.product_id = NEW.entity_id))
           AND (l.owner_user_id = v_viewer
                OR EXISTS (SELECT 1
                             FROM org.team_members tm
                            WHERE tm.team_id = l.owner_team_id
                              AND tm.user_id = v_viewer
                              AND tm.status = 'active'))
    ) THEN
        RETURN NULL;
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('search.view:' || NEW.entity_id::text || ':' || v_visitor, 0)
    );
    IF EXISTS (
        SELECT 1
          FROM search.interest_events e
         WHERE e.event_type = 'view'
           AND e.entity_id = NEW.entity_id
           AND e.entity_type IS NOT DISTINCT FROM NEW.entity_type
           AND COALESCE(e.user_id::text, e.session_id) = v_visitor
           AND e.created_at > NEW.created_at - interval '30 minutes'
           AND e.created_at < NEW.created_at + interval '30 minutes'
    ) THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION search.trg_interest_events_view() IS
'BEFORE INSERT trigger on search.interest_events for event_type = view: drops a view with no visitor, a view by the listing''s seller or an active member of its owning team, and a repeat by the same visitor (user, else session) within 30 minutes of one already stored. The seller''s listing analytics count what is left.';
-- #endregion

-- #region Discovery telemetry has one writer (PRD-C36)
-- `POST /api/explore/events` hands a beacon batch to InterestBackendService, which rate-limits it,
-- resolves every public id against the public catalogue, proves the viewer from their own access
-- token (`core/acting-user.ts`) and only then calls this door as `service_role`. No client role holds
-- INSERT on search.interest_events (00002520) or EXECUTE here (00002510), so a script holding fresh
-- session keys can no longer write impressions, clicks or page views straight through PostgREST.
-- The door stamps what a caller must not choose: `user_id` is `p_actor` (NULL for a guest) and
-- `created_at` is the transaction's now(); any other key in an element (`id`, `user_id`,
-- `created_at`) is ignored. Each event must be one the route writes, with that type's weight
-- (`v_weight`, the mirror of EVENT_WEIGHT in packages/backend/services/search/interest-rows.ts, which
-- a unit test holds equal), a session key, and an entity only where its type has one; a malformed
-- batch is refused whole (22023). The BEFORE INSERT triggers above still drop a minor's rows and a
-- view that breaks the 30-minute rule, and the count returned is what they kept. INVOKER: the INSERT
-- runs with the caller's own privilege, which only `service_role` holds, so an EXECUTE granted by
-- mistake would still be refused (42501).
CREATE OR REPLACE FUNCTION search.fn_record_interest_events(p_actor uuid, p_events jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    -- The event types the route writes, and the weight of each.
    v_weight CONSTANT jsonb := '{"impression": 0.1, "click": 1, "rail_depth": 0, "view": 1}';
    v_bad bigint;
    v_stored integer;
BEGIN
    IF p_events IS NULL OR pg_catalog.jsonb_typeof(p_events) <> 'array'
       OR pg_catalog.jsonb_array_length(p_events) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'search.fn_record_interest_events: p_events must be an array of 1 to 50 events'
            USING ERRCODE = '22023';
    END IF;

    SELECT pg_catalog.min(r.ord) INTO v_bad
      FROM pg_catalog.jsonb_array_elements(p_events) WITH ORDINALITY AS r(value, ord)
     WHERE pg_catalog.jsonb_typeof(r.value) <> 'object';
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'search.fn_record_interest_events: event % is not an object', v_bad
            USING ERRCODE = '22023';
    END IF;

    SELECT pg_catalog.min(r.ord) INTO v_bad
      FROM pg_catalog.jsonb_array_elements(p_events) WITH ORDINALITY AS r(value, ord)
     CROSS JOIN LATERAL pg_catalog.jsonb_to_record(r.value) AS x(
           session_id text, event_type text, entity_id uuid, entity_type text, query text,
           weight numeric, context jsonb)
     WHERE NOT COALESCE(
           v_weight ? x.event_type
           AND x.weight = (v_weight ->> x.event_type)::numeric
           AND pg_catalog.length(x.session_id) BETWEEN 8 AND 64
           AND (x.query IS NULL OR pg_catalog.length(x.query) <= 200)
           AND (x.context IS NULL OR pg_catalog.jsonb_typeof(x.context) = 'object')
           AND CASE x.event_type
                   WHEN 'rail_depth' THEN x.entity_id IS NULL AND x.entity_type IS NULL
                   WHEN 'view' THEN x.entity_id IS NOT NULL AND x.entity_type IN ('service', 'product')
                   ELSE x.entity_id IS NOT NULL
                        AND x.entity_type IN ('service', 'product', 'article', 'project', 'user',
                                              'freelancer', 'team', 'business')
               END,
           false);
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'search.fn_record_interest_events: event % is malformed', v_bad
            USING ERRCODE = '22023';
    END IF;

    WITH stored AS (
        INSERT INTO search.interest_events
               (user_id, session_id, event_type, entity_id, entity_type, query, weight, context, created_at)
        SELECT p_actor, x.session_id, x.event_type, x.entity_id, x.entity_type, x.query, x.weight,
               COALESCE(x.context, '{}'::jsonb), pg_catalog.now()
          FROM pg_catalog.jsonb_array_elements(p_events) WITH ORDINALITY AS r(value, ord)
         CROSS JOIN LATERAL pg_catalog.jsonb_to_record(r.value) AS x(
               session_id text, event_type text, entity_id uuid, entity_type text, query text,
               weight numeric, context jsonb)
         ORDER BY r.ord
        RETURNING 1
    )
    SELECT pg_catalog.count(*)::integer INTO v_stored FROM stored;
    RETURN v_stored;
END;
$$;

COMMENT ON FUNCTION search.fn_record_interest_events(uuid, jsonb) IS
'The one writer of search.interest_events (PRD-C36): InterestBackendService calls it as service_role after the events route''s rate limit and catalogue check. Writes a batch of 1 to 50 events with user_id = p_actor (the verified viewer, NULL for a guest) and created_at = now(), ignoring any other key; refuses a malformed batch whole (22023). Returns the rows the BEFORE INSERT triggers kept.';
-- #endregion

-- #region Discovery Score (Decisions #670, #675)
-- A seller's Discovery Score: one earned 0–100 number for a freelancer or a team (PRODUCT_SPEC
-- §Reputation & Discovery 2, "Discovery Score"; every weight, tier and threshold is in
-- finance-model.md §16.7). For a seller it replaces the setup checklist, Discovery Readiness's 0–100
-- checklist and the account popover's setup percentage (Decision #675); a buyer-only account keeps
-- org.fn_compute_profile_setup_progress (Decision #155).
--
--   PHASE 1 — SETUP (0–40) is four checklist steps: the account (5), the earning gate's identity
--   and payout checks (12), the profile (10) and a first offer (13). Phase 2's points count only
--   once all four are complete, so a score under 40 always means setup is unfinished.
--
--   PHASE 2 — GROWTH (+60) is four factors, each a set of signals: catalogue & offerings (20),
--   ratings & buyer reviews (18), Standing & delivery (14), search & responsiveness (8).
--
--   Points are whole numbers. A count signal worth half a point or less per unit rounds down, so it
--   earns in full exactly at the count its title names; a share-based signal rounds to the nearest
--   point. Every other split that does not divide evenly is noted where it is scored.
--
--   TIERS: Foundation under 50, Emerging from 50, Established from 75, Top Tier from 90.
--
--   THE GATE (`is_marketplace_eligible`) stays binary (Decision #675 ruling (c)): a freelancer passes
--   the earning gate (KYC verified AND a verified payout account — the two halves
--   finance.fn_freelancer_payout_ready asks on every earning door), keeps availability on and keeps a
--   public profile; a team is active, public, and has two active members through the earning gate.
--   The checklist step that opens it carries its points.
--
-- No item reads a plan, an entitlement, a subscription or a promotion, so no plan buys or boosts a
-- point (Decisions #454, #670, #675). Neither the score nor the gate moves the ranking (Decision #670
-- ruling A): together they decide only `rail_eligible`, which the catalogue reads to fill the curated
-- people rails. The compute functions are internal and STABLE; search.fn_refresh_discovery_readiness
-- writes the cache and the day's history row; the owner reads a fresh computation, with the week's
-- movement, through search.get_discovery_readiness.

-- One atomic part of a composite Phase 1 step (Decision #687): a single thing to do, the points it
-- earns on its own, whether it is done, and the address that opens its one editor. A step scored part
-- by part (a freelancer's profile: photo, headline, bio, skills, working hours) lists them, so the
-- owner's checklist can offer each as its own row instead of one five-part task.
CREATE OR REPLACE FUNCTION search.fn_discovery_part(
    p_id text,
    p_title text,
    p_points integer,
    p_done boolean,
    p_href text
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'id', p_id,
        'title', p_title,
        'points', p_points,
        'done', COALESCE(p_done, false),
        'href', p_href
    );
$$;

-- One Phase 1 checklist step. `earned` is clamped to [0, points] and `completed` is earned = points.
-- `href` is where the step is done (or, once done, where it lives); `unlocks` names what completing it
-- opens (`explore` on the step that opens the eligibility gate), else NULL. `parts` is the step's
-- atomic parts (search.fn_discovery_part) when it is scored part by part, else an empty array.
-- `group` names a set of ALTERNATIVE steps (a freelancer's first service, first product and first
-- proposal are `first_offer`, Decision #689): each earns its own points, and setup needs any one of
-- the set complete, not all of them (search.fn_discovery_doc). NULL for a step setup always needs.
-- `stage` is the journey phase the owner meets the step in (Decision #690): `account` (Phase 1),
-- `trust` (Phase 2, Profile & trust) or `go_live` (Phase 3); growth is Phase 4. It orders and hides
-- steps on the owner's surfaces (Go live waits for every `trust` step) and never changes what a step
-- earns or when setup completes.
CREATE OR REPLACE FUNCTION search.fn_discovery_step(
    p_id text,
    p_title text,
    p_subtitle text,
    p_points integer,
    p_earned integer,
    p_href text,
    p_unlocks text DEFAULT NULL,
    p_parts jsonb DEFAULT '[]'::jsonb,
    p_group text DEFAULT NULL,
    p_stage text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'id', p_id,
        'title', p_title,
        'subtitle', p_subtitle,
        'points', p_points,
        'earned', LEAST(GREATEST(COALESCE(p_earned, 0), 0), p_points),
        'completed', LEAST(GREATEST(COALESCE(p_earned, 0), 0), p_points) = p_points,
        'href', p_href,
        'unlocks', p_unlocks,
        'parts', COALESCE(p_parts, '[]'::jsonb),
        'group', p_group,
        'stage', p_stage
    );
$$;

-- One Phase 2 signal. A NULL `href` is a signal earned only by doing the work (reviews, Standing):
-- the next-best-action queue never offers it.
CREATE OR REPLACE FUNCTION search.fn_discovery_signal(
    p_id text,
    p_title text,
    p_points integer,
    p_earned integer,
    p_href text
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'id', p_id,
        'title', p_title,
        'points', p_points,
        'earned', LEAST(GREATEST(COALESCE(p_earned, 0), 0), p_points),
        'href', p_href
    );
$$;

-- One Phase 2 factor: its signals and their sum, capped at the factor's points.
CREATE OR REPLACE FUNCTION search.fn_discovery_factor(
    p_id text,
    p_title text,
    p_points integer,
    p_signals jsonb
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'id', p_id,
        'title', p_title,
        'points', p_points,
        'earned', LEAST((
            SELECT COALESCE(sum((s ->> 'earned')::integer), 0) FROM jsonb_array_elements(p_signals) AS s
        )::integer, p_points),
        'signals', p_signals
    );
$$;

-- The tier a score sits in.
CREATE OR REPLACE FUNCTION search.fn_discovery_tier(p_score integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_score >= 90 THEN 'top_tier'
        WHEN p_score >= 75 THEN 'established'
        WHEN p_score >= 50 THEN 'emerging'
        ELSE 'foundation'
    END;
$$;

-- The score document both compute functions return: the subject, the score and its tier and phase,
-- the two phases' points, the gate, the checklist and the factors. Phase 2 counts only once setup is
-- complete: every step with no `group` complete, and at least one step of each `group` (Decision
-- #689). `setup_points` is every step's earned points, alternatives included.
CREATE OR REPLACE FUNCTION search.fn_discovery_doc(
    p_subject_type text,
    p_subject_id uuid,
    p_handle text,
    p_blockers text[],
    p_checklist jsonb,
    p_factors jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_setup integer;
    v_growth integer;
    v_done boolean;
    v_score integer;
BEGIN
    SELECT COALESCE(sum((c ->> 'earned')::integer), 0)::integer
    INTO v_setup
    FROM jsonb_array_elements(p_checklist) AS c;
    -- A step with no group is its own set of one; a group is done when any of its steps is.
    SELECT COALESCE(bool_and(g.done), false)
    INTO v_done
    FROM (
        SELECT bool_or((c ->> 'completed')::boolean) AS done
        FROM jsonb_array_elements(p_checklist) AS c
        GROUP BY COALESCE(c ->> 'group', 'step:' || (c ->> 'id'))
    ) g;
    SELECT COALESCE(sum((f ->> 'earned')::integer), 0)::integer
    INTO v_growth
    FROM jsonb_array_elements(p_factors) AS f;
    v_score := LEAST(GREATEST(v_setup + CASE WHEN v_done THEN v_growth ELSE 0 END, 0), 100);
    RETURN jsonb_build_object(
        'subject_type', p_subject_type,
        'subject_id', p_subject_id,
        'handle', p_handle,
        'score', v_score,
        'tier', search.fn_discovery_tier(v_score),
        'phase', CASE WHEN v_done THEN 'growth' ELSE 'setup' END,
        'setup_points', v_setup,
        'growth_points', v_growth,
        'is_marketplace_eligible', cardinality(p_blockers) = 0,
        'blockers', to_jsonb(p_blockers),
        'checklist', p_checklist,
        'factors', p_factors
    );
END;
$$;

-- The score a ready seller needs to appear on the curated rails (`discovery_rail_min_score`, 50: the
-- Emerging floor; Decision #675, re-ruled 2026-12-03). With every first offer in that is Phase 1's
-- 40 and ten growth points; a seller who finished setup on one offer earns the rest in growth.
CREATE OR REPLACE FUNCTION search.fn_discovery_rail_min_score()
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT (p.value #>> '{}')::integer FROM security.platform_params p
        WHERE p.key = 'discovery_rail_min_score'
    ), 50);
$$;

-- A person's median first response, in hours, over the last 90 days of direct and service-inquiry
-- threads somebody else opened: the opener's first message to the person's first reply after it. A
-- thread still unanswered after 24 hours counts as a miss (an hour figure no reply can beat); one
-- under 24 hours old and unanswered is not yet a sample. NULL with no sample — a newcomer nobody has
-- written to yet, whose signal reads earned until the first message arrives.
CREATE OR REPLACE FUNCTION search.fn_median_first_response_hours(p_user_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH threads AS (
        SELECT dp.thread_id
        FROM comms.dm_participants dp
        JOIN comms.dm_threads t ON t.id = dp.thread_id
        WHERE dp.user_id = p_user_id
            AND t.kind IN ('dm'::comms.conversation_kind, 'service_inquiry'::comms.conversation_kind)
    ),
    openers AS (
        SELECT DISTINCT ON (m.thread_id) m.thread_id, m.sender_user_id, m.created_at
        FROM comms.dm_messages m
        JOIN threads th ON th.thread_id = m.thread_id
        WHERE m.deleted_at IS NULL
        ORDER BY m.thread_id, m.created_at, m.id
    ),
    samples AS (
        SELECT
            o.created_at AS opened_at,
            (
                SELECT min(r.created_at)
                FROM comms.dm_messages r
                WHERE r.thread_id = o.thread_id AND r.sender_user_id = p_user_id
                    AND r.created_at >= o.created_at
            ) AS replied_at
        FROM openers o
        WHERE o.sender_user_id <> p_user_id
            AND o.created_at >= now() - interval '90 days'
    )
    SELECT (percentile_cont(0.5) WITHIN GROUP (ORDER BY x.hours))::numeric
    FROM (
        SELECT CASE
            WHEN s.replied_at IS NOT NULL THEN extract(epoch FROM s.replied_at - s.opened_at)::double precision / 3600.0
            ELSE 1000000::double precision
        END AS hours
        FROM samples s
        WHERE s.replied_at IS NOT NULL OR s.opened_at < now() - interval '24 hours'
    ) x;
$$;

-- Catalogue & offerings (20), for a freelancer's own listings (p_team_id NULL) or a team's.
-- `p_work` is the pieces of work the subject shows (a freelancer's public portfolio, a team's
-- showcase); `p_console` is the catalogue console the listings are managed from.
CREATE OR REPLACE FUNCTION search.fn_discovery_catalog_factor(
    p_user_id uuid,
    p_team_id uuid,
    p_work integer,
    p_work_href text,
    p_console text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_listings integer;
    v_covered integer;
    v_services integer;
    v_rated integer;
BEGIN
    SELECT
        count(*)::integer,
        count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM catalogue.listing_media m WHERE m.listing_id = l.id AND m.position = 1
        ))::integer,
        count(*) FILTER (WHERE l.kind = 'service'::catalogue.listing_kind)::integer,
        count(*) FILTER (
            WHERE l.kind = 'service'::catalogue.listing_kind AND COALESCE(l.rating_count, 0) > 0
        )::integer
    INTO v_listings, v_covered, v_services, v_rated
    FROM catalogue.listings l
    WHERE l.status = 'published'::catalogue.listing_status
        AND CASE
            WHEN p_team_id IS NULL THEN l.owner_user_id = p_user_id AND l.owner_team_id IS NULL
            ELSE l.owner_team_id = p_team_id
        END;

    RETURN search.fn_discovery_factor('catalog', 'Catalogue & offerings', 20, jsonb_build_array(
        search.fn_discovery_signal('catalog_listings', 'Publish four services or digital products', 8,
            2 * LEAST(v_listings, 4), p_console || '?create=1'),
        -- 2 for one piece, 3 for two, 5 for three.
        search.fn_discovery_signal('catalog_portfolio', 'Show three pieces of work', 5,
            round(5 * LEAST(COALESCE(p_work, 0), 3) / 3.0)::integer, p_work_href),
        search.fn_discovery_signal('catalog_media', 'Give every listing a cover image', 4,
            CASE WHEN v_listings = 0 THEN 0 ELSE round(4.0 * v_covered / v_listings)::integer END,
            CASE WHEN v_listings = 0 THEN NULL ELSE p_console END),
        search.fn_discovery_signal('catalog_rated', 'Earn a rating on every service', 3,
            CASE WHEN v_services = 0 THEN 0 ELSE round(3.0 * v_rated / v_services)::integer END, NULL)
    ));
END;
$$;

-- Ratings & buyer reviews (18) for a freelancer or a team: the visible reviews that rate the subject
-- as a provider, and the buyers whose escrow released to it more than once.
CREATE OR REPLACE FUNCTION search.fn_discovery_ratings_factor(p_subject_type text, p_subject_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_reviews integer;
    v_sum numeric;
    v_weighted numeric;
    v_buyers integer;
    v_repeat integer;
BEGIN
    SELECT count(*)::integer, COALESCE(sum(r.rating), 0)
    INTO v_reviews, v_sum
    FROM reviews.entity_reviews r
    WHERE r.target_entity_type::text = p_subject_type AND r.target_entity_id = p_subject_id AND r.is_visible;
    -- A weighted (Bayesian) average: three phantom 4.0★ reviews, so one perfect review never reads as
    -- a 5.0 record. 4.0 earns nothing; 4.8 and above earns the signal in full.
    v_weighted := (v_sum + 4.0 * 3) / (v_reviews + 3);

    -- One engagement is one project; a repeat buyer paid for released work on two or more.
    WITH engagements AS (
        SELECT DISTINCT COALESCE(e.payer_business_id, e.payer_user_id) AS buyer, ps.project_id
        FROM finance.escrows e
        JOIN projects.project_stages ps ON ps.id = e.project_stage_id
        WHERE e.payee_type::text = p_subject_type AND e.payee_id = p_subject_id
            AND e.status::text = 'released'
    ),
    per_buyer AS (
        SELECT g.buyer, count(*) AS n FROM engagements g WHERE g.buyer IS NOT NULL GROUP BY g.buyer
    )
    SELECT count(*)::integer, (count(*) FILTER (WHERE b.n >= 2))::integer
    INTO v_buyers, v_repeat
    FROM per_buyer b;

    RETURN search.fn_discovery_factor('ratings', 'Ratings & buyer reviews', 18, jsonb_build_array(
        search.fn_discovery_signal('ratings_average', 'Hold a 4.8★ average', 9,
            CASE WHEN v_reviews = 0 THEN 0
                ELSE round(9 * LEAST(GREATEST((v_weighted - 4.0) / 0.8, 0), 1))::integer END, NULL),
        -- A point for every two reviews, rounded down: in full at the tenth.
        search.fn_discovery_signal('ratings_volume', 'Collect ten reviews', 5,
            LEAST(v_reviews, 10) / 2, NULL),
        -- A 30% repeat-buyer rate earns the signal in full.
        search.fn_discovery_signal('ratings_repeat', 'Win repeat buyers', 4,
            CASE WHEN v_buyers = 0 THEN 0
                ELSE round(4 * LEAST((v_repeat::numeric / v_buyers) / 0.3, 1))::integer END, NULL)
    ));
END;
$$;

-- Standing & delivery (14) for a freelancer or a team, from org.entity_standing: the Standing score
-- (nothing while a trust penalty is active), deadline adherence and estimate accuracy once Standing's
-- minimum delivery history is met (`standing_min_delivery_history`), and completed stages.
CREATE OR REPLACE FUNCTION search.fn_discovery_standing_factor(
    p_subject org.standing_subject,
    p_subject_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_es org.entity_standing%ROWTYPE;
    v_found boolean;
    v_min integer;
BEGIN
    SELECT * INTO v_es FROM org.entity_standing es
    WHERE es.subject_type = p_subject AND es.subject_id = p_subject_id;
    v_found := FOUND;
    v_min := COALESCE((
        SELECT (p.value #>> '{}')::integer FROM security.platform_params p
        WHERE p.key = 'standing_min_delivery_history'
    ), 5);

    RETURN search.fn_discovery_factor('standing', 'Standing & delivery', 14, jsonb_build_array(
        search.fn_discovery_signal('standing_score', 'Raise your Standing', 6,
            CASE WHEN NOT v_found OR v_es.penalty_severity > 0 THEN 0
                ELSE round(6 * v_es.score / 100.0)::integer END, NULL),
        -- On-time delivery weighs half; estimate accuracy (on-time when no estimate was given) and the
        -- load-and-efficiency composite a quarter each.
        search.fn_discovery_signal('standing_delivery', 'Deliver on time and on estimate', 5,
            CASE WHEN NOT v_found OR v_es.delivery_samples < v_min THEN 0
                ELSE round(5 * (
                    0.5 * v_es.on_time_rate
                    + 0.25 * COALESCE(v_es.estimate_accuracy, v_es.on_time_rate)
                    + 0.25 * v_es.reliability_efficiency
                ))::integer END, NULL),
        -- Pro rata to ten stages, rounded down: 1 at four, 2 at seven, 3 at ten.
        search.fn_discovery_signal('standing_stages', 'Complete ten stages', 3,
            CASE WHEN NOT v_found THEN 0 ELSE 3 * LEAST(v_es.stages_completed, 10) / 10 END, NULL)
    ));
END;
$$;

-- A freelancer's Discovery Score document (search.fn_discovery_doc). NULL for anyone who is not a
-- freelancer. Internal: no client may call it.
CREATE OR REPLACE FUNCTION search.fn_compute_freelancer_discovery_score(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user org.users_public%ROWTYPE;
    v_fp org.freelancer_profiles%ROWTYPE;
    v_profile text;
    v_email boolean;
    v_details boolean;
    v_kyc boolean;
    v_payout boolean;
    v_avatar boolean;
    v_headline boolean;
    v_bio boolean;
    v_skills boolean;
    v_hours boolean;
    v_missing text[];
    v_services integer;
    v_products integer;
    v_proposals integer;
    v_work integer;
    v_catalogue_skills integer;
    v_response numeric;
    v_blockers text[] := '{}'::text[];
    v_checklist jsonb;
    v_factors jsonb;
BEGIN
    SELECT * INTO v_user FROM org.users_public u WHERE u.user_id = p_user_id;
    IF NOT FOUND OR NOT v_user.is_freelancer THEN
        RETURN NULL;
    END IF;
    SELECT * INTO v_fp FROM org.freelancer_profiles f WHERE f.user_id = p_user_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_profile := '/@' || v_user.username;

    -- The gate, in the order the person meets it (finance-model.md §10: identity, then payout).
    v_kyc := v_fp.kyc_status IS NOT DISTINCT FROM 'verified'::finance.kyc_status;
    v_payout := COALESCE(v_fp.payout_ready, false);
    IF NOT v_kyc THEN
        v_blockers := v_blockers || 'identity'::text;
    END IF;
    IF NOT v_payout THEN
        v_blockers := v_blockers || 'payout'::text;
    END IF;
    IF COALESCE(v_fp.availability_status, 'available') IN ('unavailable', 'hidden') THEN
        v_blockers := v_blockers || 'availability'::text;
    END IF;
    IF v_user.visibility IS DISTINCT FROM 'public' THEN
        v_blockers := v_blockers || 'visibility'::text;
    END IF;

    -- Phase 1. The account and profile facts are org.fn_compute_profile_setup_progress's own
    -- (Decision #155), so a step done for one counts for the other.
    v_email := EXISTS (
        SELECT 1 FROM org.user_emails ue WHERE ue.user_id = p_user_id AND ue.verified_at IS NOT NULL
    );
    v_details := NULLIF(btrim(concat_ws(' ', v_user.first_name, v_user.last_name)), '') IS NOT NULL
        AND v_user.dob IS NOT NULL;
    v_avatar := org.fn_has_profile_picture(p_user_id);
    v_headline := btrim(COALESCE(v_user.headline, '')) <> '';
    v_bio := org.fn_bio_has_text(v_user.bio);
    v_skills := COALESCE(cardinality(v_fp.skills), 0) > 0;
    v_hours := EXISTS (
        SELECT 1
        FROM scheduling.schedules sc
        JOIN scheduling.availability_rules ar ON ar.schedule_id = sc.id AND ar.is_active
        WHERE sc.owner_type = 'user'::scheduling.owner_type AND sc.owner_id = p_user_id AND sc.is_published
    );
    v_missing := array_remove(ARRAY[
        CASE WHEN NOT v_avatar THEN 'photo' END,
        CASE WHEN NOT v_headline THEN 'headline' END,
        CASE WHEN NOT v_bio THEN 'story' END,
        CASE WHEN NOT v_skills THEN 'skills' END,
        CASE WHEN NOT v_hours THEN 'working hours' END
    ], NULL);
    -- The first offers (Decision #689): a published service of the person's own, a published digital
    -- product of their own, a proposal sent to a project. Each is its own step with its own points;
    -- any one of them completes setup's `first_offer` group.
    SELECT
        count(*) FILTER (WHERE l.kind = 'service'::catalogue.listing_kind)::integer,
        count(*) FILTER (WHERE l.kind = 'product'::catalogue.listing_kind)::integer
    INTO v_services, v_products
    FROM catalogue.listings l
    WHERE l.owner_user_id = p_user_id AND l.owner_team_id IS NULL
        AND l.status = 'published'::catalogue.listing_status;
    SELECT count(*)::integer INTO v_proposals
    FROM projects.project_applications a
    WHERE a.applicant_type = 'freelancer' AND a.applicant_profile_id = p_user_id;

    -- In the journey's order (Decision #690): Phase 1 the account; Phase 2 the profile, the identity
    -- check and the payout account; Phase 3 the first offers.
    v_checklist := jsonb_build_array(
        search.fn_discovery_step('setup_account', 'Verify email & account details',
            CASE
                WHEN v_email AND v_details THEN 'Email confirmed and account details complete'
                WHEN NOT v_email AND NOT v_details THEN 'Confirm your email, then add your name and date of birth'
                WHEN NOT v_email THEN 'Confirm your email address'
                ELSE 'Add your full name and date of birth'
            END,
            5, CASE WHEN v_email THEN 3 ELSE 0 END + CASE WHEN v_details THEN 2 ELSE 0 END,
            CASE
                WHEN NOT v_email THEN '/settings/account#emails'
                WHEN NOT v_details THEN v_profile || '#basics'
                ELSE '/settings/account'
            END,
            p_stage => 'account'),
        search.fn_discovery_step('setup_profile', 'Complete your profile',
            CASE
                WHEN cardinality(v_missing) = 0 THEN 'Photo, headline, story, skills and hours are all in'
                ELSE 'Still to add: ' || array_to_string(v_missing, ', ')
            END,
            10, 2 * (v_avatar::integer + v_headline::integer + v_bio::integer + v_skills::integer + v_hours::integer),
            CASE
                WHEN NOT v_avatar THEN v_profile || '#photo'
                WHEN NOT v_headline THEN v_profile || '#headline'
                WHEN NOT v_bio THEN v_profile || '#story'
                WHEN NOT v_skills THEN v_profile || '#skills'
                WHEN NOT v_hours THEN v_profile || '#availability'
                ELSE v_profile
            END,
            NULL,
            -- Each part opens its own editor in place on the owner's page (`#photo` the photo picker,
            -- `#headline` and `#story` their own blocks (Decision #689), `#skills`, `#availability`).
            jsonb_build_array(
                search.fn_discovery_part('photo', 'Add a profile photo', 2, v_avatar, v_profile || '#photo'),
                search.fn_discovery_part('headline', 'Write a headline', 2, v_headline, v_profile || '#headline'),
                search.fn_discovery_part('bio', 'Write your story', 2, v_bio, v_profile || '#story'),
                search.fn_discovery_part('skills', 'Add skills', 2, v_skills, v_profile || '#skills'),
                search.fn_discovery_part('hours', 'Set working hours', 2, v_hours, v_profile || '#availability')
            ),
            p_stage => 'trust'),
        -- The gate, as two steps in the order the person meets it (finance-model.md §10): identity,
        -- then payout. Each is half of what opens Explore (Decision #690 split the one 12-point step).
        search.fn_discovery_step('setup_identity', 'Verify your identity',
            CASE
                WHEN v_kyc THEN 'Identity verified'
                ELSE 'A quick ID check, so clients can hire you'
            END,
            6, CASE WHEN v_kyc THEN 6 ELSE 0 END,
            CASE WHEN v_kyc THEN '/settings/verification' ELSE '/settings/verification#identity-check' END,
            'explore', p_stage => 'trust'),
        search.fn_discovery_step('setup_payout', 'Add a payout account',
            CASE
                WHEN v_payout THEN 'Payouts ready'
                ELSE 'The account escrow pays your earnings into'
            END,
            6, CASE WHEN v_payout THEN 6 ELSE 0 END,
            CASE WHEN v_payout THEN '/settings/verification' ELSE '/settings/verification#payouts' END,
            'explore', p_stage => 'trust'),
        -- The first offers: three alternatives (5 · 4 · 4 = the 13 one combined step carried). Each
        -- earns its own points; any one completes setup (`first_offer`, search.fn_discovery_doc).
        search.fn_discovery_step('setup_first_service', 'Publish a service',
            CASE
                WHEN v_services > 0 THEN 'Your first service is live in the catalogue'
                ELSE 'A live service lets clients hire you straight from your profile'
            END,
            5, CASE WHEN v_services > 0 THEN 5 ELSE 0 END,
            CASE WHEN v_services > 0 THEN '/catalogue?type=service' ELSE '/catalogue?create=service' END,
            NULL, '[]'::jsonb, 'first_offer', p_stage => 'go_live'),
        search.fn_discovery_step('setup_first_product', 'Publish a digital product',
            CASE
                WHEN v_products > 0 THEN 'Your first product is live in the catalogue'
                ELSE 'A template, asset or guide clients can buy and download'
            END,
            4, CASE WHEN v_products > 0 THEN 4 ELSE 0 END,
            CASE WHEN v_products > 0 THEN '/catalogue?type=product' ELSE '/catalogue?create=product' END,
            NULL, '[]'::jsonb, 'first_offer', p_stage => 'go_live'),
        search.fn_discovery_step('setup_first_proposal', 'Send a proposal',
            CASE
                WHEN v_proposals > 0 THEN 'Your first proposal is out'
                ELSE 'Pitch an open project that fits your skills'
            END,
            4, CASE WHEN v_proposals > 0 THEN 4 ELSE 0 END,
            '/explore?category=projects',
            NULL, '[]'::jsonb, 'first_offer', p_stage => 'go_live')
    );

    -- Phase 2.
    v_work := (
        SELECT count(*) FROM org.portfolios p
        WHERE p.user_id = p_user_id AND p.is_public AND p.archived_at IS NULL
    )::integer;
    -- Skills the catalogue knows (`org.skills` slugs): what search matches on.
    v_catalogue_skills := (
        SELECT count(DISTINCT sk.id) FROM unnest(v_fp.skills) AS s (slug)
        JOIN org.skills sk ON sk.slug = s.slug
    )::integer;
    v_response := search.fn_median_first_response_hours(p_user_id);

    v_factors := jsonb_build_array(
        search.fn_discovery_catalog_factor(p_user_id, NULL, v_work, v_profile || '#work', '/catalogue'),
        search.fn_discovery_ratings_factor('freelancer', p_user_id),
        search.fn_discovery_standing_factor('freelancer'::org.standing_subject, p_user_id),
        -- Skills: a point for every two, rounded down, in full at six. A reply under two days earns 2 of 3.
        search.fn_discovery_factor('search', 'Search & responsiveness', 8, jsonb_build_array(
            search.fn_discovery_signal('search_skills', 'List six skills from the skills catalogue', 3,
                LEAST(v_catalogue_skills, 6) / 2, v_profile || '#skills'),
            search.fn_discovery_signal('search_available', 'Show as available for work', 2,
                CASE COALESCE(v_fp.availability_status, 'available')
                    WHEN 'available' THEN 2 WHEN 'limited' THEN 1 ELSE 0 END,
                v_profile || '#availability'),
            search.fn_discovery_signal('search_response', 'Reply to new messages within a day', 3,
                CASE WHEN v_response IS NULL OR v_response < 24 THEN 3 WHEN v_response < 48 THEN 2 ELSE 0 END,
                '/messages')
        ))
    );

    RETURN search.fn_discovery_doc('freelancer', p_user_id, v_user.username, v_blockers, v_checklist, v_factors);
END;
$$;

-- A team's Discovery Score document, in the same shape (`handle` is the team's slug). NULL for no
-- such team.
CREATE OR REPLACE FUNCTION search.fn_compute_team_discovery_score(p_team_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_team org.teams%ROWTYPE;
    v_console text;
    v_ready_members integer;
    v_ready_roles integer;
    v_profile text;
    v_photo boolean;
    v_headline boolean;
    v_story boolean;
    v_missing text[];
    v_live boolean;
    v_showcase integer;
    v_split boolean;
    v_listings integer;
    v_proposals integer;
    v_skills integer;
    v_available integer;
    v_response numeric;
    v_blockers text[] := '{}'::text[];
    v_checklist jsonb;
    v_factors jsonb;
BEGIN
    SELECT * INTO v_team FROM org.teams t WHERE t.id = p_team_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_console := '/teams/' || v_team.slug;

    -- Members who could be seated today: active, and through the earning gate.
    SELECT count(*)::integer, count(DISTINCT m.role_id)::integer
    INTO v_ready_members, v_ready_roles
    FROM org.team_members m
    WHERE m.team_id = p_team_id AND m.status = 'active'
        AND finance.fn_freelancer_payout_ready(m.user_id);

    IF v_team.status IS DISTINCT FROM 'active' THEN
        v_blockers := v_blockers || 'inactive'::text;
    END IF;
    IF v_team.visibility IS DISTINCT FROM 'public' THEN
        v_blockers := v_blockers || 'visibility'::text;
    END IF;
    IF v_ready_members < 2 THEN
        v_blockers := v_blockers || 'members'::text;
    END IF;

    -- Phase 1, in personal onboarding's order (Decision #719): the profile, scored part by part like a
    -- freelancer's (each part opens its own editor on the console's Profile), the roster, the payout
    -- split, then going live — publishing, and the first offer.
    v_profile := v_console || '/profile';
    v_photo := v_team.avatar_file_id IS NOT NULL;
    v_headline := btrim(COALESCE(v_team.headline, '')) <> '';
    v_story := org.fn_bio_has_text(v_team.bio);
    SELECT count(*)::integer INTO v_showcase
    FROM org.profile_showcase_items s
    WHERE s.owner_type = 'team' AND s.owner_id = p_team_id;
    v_missing := array_remove(ARRAY[
        CASE WHEN NOT v_photo THEN 'photo' END,
        CASE WHEN NOT v_headline THEN 'headline' END,
        CASE WHEN NOT v_story THEN 'story' END,
        CASE WHEN v_showcase < 2 THEN 'showcase' END
    ], NULL);
    v_live := v_team.status IS NOT DISTINCT FROM 'active' AND v_team.visibility IS NOT DISTINCT FROM 'public';
    v_split := EXISTS (SELECT 1 FROM finance.split_rules r WHERE r.team_id = p_team_id AND r.active);
    SELECT count(*)::integer INTO v_listings
    FROM catalogue.listings l
    WHERE l.owner_team_id = p_team_id AND l.status = 'published'::catalogue.listing_status;
    SELECT count(*)::integer INTO v_proposals
    FROM projects.project_applications a
    WHERE a.applicant_type = 'team' AND a.applicant_profile_id = p_team_id;

    v_checklist := jsonb_build_array(
        -- Eight points, two a part.
        search.fn_discovery_step('setup_team_profile', 'Complete the team profile',
            CASE
                WHEN cardinality(v_missing) = 0 THEN 'Photo, headline, story and showcase are all in'
                ELSE 'Still to add: ' || array_to_string(v_missing, ', ')
            END,
            8, 2 * (v_photo::integer + v_headline::integer + v_story::integer + (v_showcase >= 2)::integer),
            CASE
                WHEN NOT v_photo THEN v_profile || '#photo'
                WHEN NOT v_headline THEN v_profile || '#headline'
                WHEN NOT v_story THEN v_profile || '#story'
                WHEN v_showcase < 2 THEN v_profile || '#showcase'
                ELSE v_profile
            END,
            NULL,
            jsonb_build_array(
                search.fn_discovery_part('photo', 'Add the team photo', 2, v_photo, v_profile || '#photo'),
                search.fn_discovery_part('headline', 'Write a headline', 2, v_headline, v_profile || '#headline'),
                search.fn_discovery_part('bio', 'Write the team''s story', 2, v_story, v_profile || '#story'),
                search.fn_discovery_part('showcase', 'Show two pieces of work', 2, v_showcase >= 2,
                    v_profile || '#showcase')
            ),
            p_stage => 'trust'),
        search.fn_discovery_step('setup_roster', 'Seat two verified members in different roles',
            CASE
                WHEN v_ready_members >= 2 AND v_ready_roles >= 2 THEN 'Two verified members in different roles'
                WHEN v_ready_members >= 2 THEN 'Give your verified members different roles'
                WHEN v_ready_members = 1 THEN 'One verified member seated; one more to go'
                ELSE 'Members count once their identity and payout account are verified'
            END,
            12, 4 * LEAST(v_ready_members, 2) + CASE WHEN v_ready_roles >= 2 THEN 4 ELSE 0 END,
            v_console || '/members',
            'explore', p_stage => 'trust'),
        search.fn_discovery_step('setup_team_payout', 'Agree the payout split',
            CASE
                WHEN v_split THEN 'Every member knows their share of a payout'
                ELSE 'Set how the team''s earnings divide between its members'
            END,
            4, CASE WHEN v_split THEN 4 ELSE 0 END,
            v_console || '/payouts',
            p_stage => 'trust'),
        -- Live and public together: a draft cannot be found, and neither can an invite-only team.
        search.fn_discovery_step('setup_team_publish', 'Publish the team',
            CASE
                WHEN v_live THEN 'The team is live and public'
                WHEN v_team.status IS NOT DISTINCT FROM 'active' THEN 'Make the team public so buyers can find it'
                ELSE 'Publish the team and make it public'
            END,
            3, CASE WHEN v_live THEN 3 ELSE 0 END,
            v_console || '/settings',
            p_stage => 'go_live'),
        -- A Pipeline is a service too: any published team listing counts.
        search.fn_discovery_step('setup_first_offer', 'Publish a team service or product, or send a team proposal',
            CASE
                WHEN v_listings > 0 THEN 'The team has a live listing in the catalogue'
                WHEN v_proposals > 0 THEN 'The team''s first proposal is out'
                ELSE 'A live listing or a proposal puts the team in front of buyers'
            END,
            13, CASE WHEN v_listings > 0 OR v_proposals > 0 THEN 13 ELSE 0 END,
            CASE WHEN v_listings > 0 THEN v_console || '/catalogue' ELSE v_console || '/catalogue?create=service' END,
            p_stage => 'go_live')
    );

    -- Phase 2. The team's searchable skills are its active members' catalogue skills and its published
    -- listings' skills together.
    SELECT count(DISTINCT x.skill_id)::integer INTO v_skills
    FROM (
        SELECT sk.id AS skill_id
        FROM org.team_members m
        JOIN org.freelancer_profiles f ON f.user_id = m.user_id
        CROSS JOIN LATERAL unnest(f.skills) AS s (slug)
        JOIN org.skills sk ON sk.slug = s.slug
        WHERE m.team_id = p_team_id AND m.status = 'active'
        UNION
        SELECT ls.skill_id
        FROM catalogue.listing_skills ls
        JOIN catalogue.listings l ON l.id = ls.listing_id
        WHERE l.owner_team_id = p_team_id AND l.status = 'published'::catalogue.listing_status
    ) x;
    -- The best availability among active members: one available member keeps the team bookable.
    SELECT COALESCE(max(CASE COALESCE(f.availability_status, 'available')
            WHEN 'available' THEN 2 WHEN 'limited' THEN 1 ELSE 0 END), 0)::integer
    INTO v_available
    FROM org.team_members m
    JOIN org.freelancer_profiles f ON f.user_id = m.user_id
    WHERE m.team_id = p_team_id AND m.status = 'active';
    -- The median of the active members' own median first responses.
    SELECT (percentile_cont(0.5) WITHIN GROUP (ORDER BY r.hours))::numeric
    INTO v_response
    FROM (
        SELECT search.fn_median_first_response_hours(m.user_id) AS hours
        FROM org.team_members m
        WHERE m.team_id = p_team_id AND m.status = 'active'
    ) r
    WHERE r.hours IS NOT NULL;

    v_factors := jsonb_build_array(
        search.fn_discovery_catalog_factor(NULL, p_team_id, v_showcase, v_console || '/profile', v_console || '/catalogue'),
        search.fn_discovery_ratings_factor('team', p_team_id),
        search.fn_discovery_standing_factor('team'::org.standing_subject, p_team_id),
        -- As a freelancer's: a point for every two skills, and 2 of 3 for a reply under two days.
        search.fn_discovery_factor('search', 'Search & responsiveness', 8, jsonb_build_array(
            search.fn_discovery_signal('search_skills', 'Cover six catalogue skills across the team', 3,
                LEAST(v_skills, 6) / 2, v_console || '/catalogue'),
            search.fn_discovery_signal('search_available', 'Keep a member available for work', 2,
                v_available, v_console || '/members'),
            search.fn_discovery_signal('search_response', 'Reply to new messages within a day', 3,
                CASE WHEN v_response IS NULL OR v_response < 24 THEN 3 WHEN v_response < 48 THEN 2 ELSE 0 END,
                '/messages')
        ))
    );

    RETURN search.fn_discovery_doc('team', p_team_id, v_team.slug, v_blockers, v_checklist, v_factors);
END;
$$;

-- Recompute one subject's cached row and today's history row; a subject that is no longer a seller
-- loses both.
CREATE OR REPLACE FUNCTION search.fn_refresh_discovery_readiness(
    p_subject_type search.profile_entity_type,
    p_subject_id uuid
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_doc jsonb;
    v_score smallint;
    v_eligible boolean;
BEGIN
    IF p_subject_id IS NULL THEN
        RETURN;
    END IF;
    v_doc := CASE p_subject_type
        WHEN 'freelancer'::search.profile_entity_type THEN search.fn_compute_freelancer_discovery_score(p_subject_id)
        WHEN 'team'::search.profile_entity_type THEN search.fn_compute_team_discovery_score(p_subject_id)
        ELSE NULL
    END;
    IF v_doc IS NULL THEN
        DELETE FROM search.discovery_readiness r
        WHERE r.subject_type = p_subject_type AND r.subject_id = p_subject_id;
        DELETE FROM search.discovery_score_history h
        WHERE h.subject_type = p_subject_type AND h.subject_id = p_subject_id;
        RETURN;
    END IF;
    v_score := (v_doc ->> 'score')::smallint;
    v_eligible := (v_doc ->> 'is_marketplace_eligible')::boolean;
    INSERT INTO search.discovery_readiness AS r (
        subject_type, subject_id, discovery_score, discovery_breakdown,
        is_marketplace_eligible, rail_eligible, computed_at
    )
    VALUES (
        p_subject_type, p_subject_id, v_score,
        v_doc - ARRAY['subject_type', 'subject_id', 'handle'],
        v_eligible, v_eligible AND v_score >= search.fn_discovery_rail_min_score(), now()
    )
    ON CONFLICT (subject_type, subject_id) DO UPDATE SET
        discovery_score = EXCLUDED.discovery_score,
        discovery_breakdown = EXCLUDED.discovery_breakdown,
        is_marketplace_eligible = EXCLUDED.is_marketplace_eligible,
        rail_eligible = EXCLUDED.rail_eligible,
        computed_at = EXCLUDED.computed_at;
    -- One history row per subject per UTC day, holding the day's latest score.
    INSERT INTO search.discovery_score_history AS h (subject_type, subject_id, day, score, recorded_at)
    VALUES (p_subject_type, p_subject_id, (now() AT TIME ZONE 'UTC')::date, v_score, now())
    ON CONFLICT (subject_type, subject_id, day) DO UPDATE SET
        score = EXCLUDED.score,
        recorded_at = EXCLUDED.recorded_at
    WHERE h.score IS DISTINCT FROM EXCLUDED.score;
END;
$$;

-- How far a score moved this week: the score now against the latest history row at least seven days
-- old, else the earliest row before today. NULL when there is nothing to compare with (a seller whose
-- first row is today's).
CREATE OR REPLACE FUNCTION search.fn_discovery_week_delta(
    p_subject_type search.profile_entity_type,
    p_subject_id uuid,
    p_score integer
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT p_score - COALESCE(
        (
            SELECT h.score FROM search.discovery_score_history h
            WHERE h.subject_type = p_subject_type AND h.subject_id = p_subject_id
                AND h.day <= (now() AT TIME ZONE 'UTC')::date - 7
            ORDER BY h.day DESC LIMIT 1
        ),
        (
            SELECT h.score FROM search.discovery_score_history h
            WHERE h.subject_type = p_subject_type AND h.subject_id = p_subject_id
                AND h.day < (now() AT TIME ZONE 'UTC')::date
            ORDER BY h.day ASC LIMIT 1
        )
    );
$$;

-- A person and every team they are an active member of: a member's earning gate is a team's too.
CREATE OR REPLACE FUNCTION search.fn_refresh_discovery_readiness_for_user(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_team uuid;
BEGIN
    IF p_user_id IS NULL THEN
        RETURN;
    END IF;
    PERFORM search.fn_refresh_discovery_readiness('freelancer'::search.profile_entity_type, p_user_id);
    FOR v_team IN
        SELECT DISTINCT m.team_id FROM org.team_members m
        WHERE m.user_id = p_user_id AND m.status = 'active'
    LOOP
        PERFORM search.fn_refresh_discovery_readiness('team'::search.profile_entity_type, v_team);
    END LOOP;
END;
$$;

-- Every seller, and every cached row whose subject may have stopped being one; then history older
-- than 35 days is pruned (the week's movement needs eight days). The daily
-- `discovery-readiness-sweep` job (00005060) and the seed's backfill run it; the facts no trigger
-- watches (the median first response, repeat buyers, listing covers, review aggregates on listings)
-- change only here. Returns the count of subjects refreshed.
CREATE OR REPLACE FUNCTION search.fn_sweep_discovery_readiness()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_subject record;
    v_count integer := 0;
BEGIN
    FOR v_subject IN
        SELECT 'freelancer'::search.profile_entity_type AS subject_type, f.user_id AS subject_id
        FROM org.freelancer_profiles f
        UNION
        SELECT 'team'::search.profile_entity_type, t.id FROM org.teams t
        UNION
        SELECT r.subject_type, r.subject_id FROM search.discovery_readiness r
    LOOP
        PERFORM search.fn_refresh_discovery_readiness(v_subject.subject_type, v_subject.subject_id);
        v_count := v_count + 1;
    END LOOP;
    DELETE FROM search.discovery_score_history h
    WHERE h.day < (now() AT TIME ZONE 'UTC')::date - 35;
    RETURN v_count;
END;
$$;

-- The subjects one changed row bears on, for the trigger below. `p_kind` names how the row points at
-- its subject; `cascade` marks a person whose teams must follow (their earning gate is the team's).
CREATE OR REPLACE FUNCTION search.fn_readiness_subjects(p_kind text, p_row jsonb)
RETURNS TABLE (subject_type search.profile_entity_type, subject_id uuid, cascade boolean)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT x.subject_type, x.subject_id, x.cascade
    FROM (
        SELECT 'freelancer'::search.profile_entity_type AS subject_type,
               (p_row ->> 'user_id')::uuid AS subject_id, true AS cascade
        WHERE p_kind = 'person'
        UNION ALL
        SELECT 'freelancer', (p_row ->> 'user_id')::uuid, false WHERE p_kind = 'person_only'
        UNION ALL
        SELECT 'team', (p_row ->> 'team_id')::uuid, false WHERE p_kind = 'team_ref'
        UNION ALL
        SELECT 'team', (p_row ->> 'id')::uuid, false WHERE p_kind = 'team'
        UNION ALL
        SELECT CASE WHEN p_row ->> 'owner_team_id' IS NULL THEN 'freelancer' ELSE 'team' END::search.profile_entity_type,
               COALESCE(p_row ->> 'owner_team_id', p_row ->> 'owner_user_id')::uuid, false
        WHERE p_kind = 'listing'
        UNION ALL
        SELECT 'team', (p_row ->> 'owner_id')::uuid, false
        WHERE p_kind = 'showcase' AND p_row ->> 'owner_type' = 'team'
        UNION ALL
        SELECT (p_row ->> 'subject_type')::search.profile_entity_type, (p_row ->> 'subject_id')::uuid, false
        WHERE p_kind = 'standing' AND p_row ->> 'subject_type' IN ('freelancer', 'team')
        UNION ALL
        SELECT (p_row ->> 'target_entity_type')::search.profile_entity_type, (p_row ->> 'target_entity_id')::uuid, false
        WHERE p_kind = 'review' AND p_row ->> 'target_entity_type' IN ('freelancer', 'team')
        UNION ALL
        SELECT (p_row ->> 'applicant_type')::search.profile_entity_type, (p_row ->> 'applicant_profile_id')::uuid, false
        WHERE p_kind = 'application' AND p_row ->> 'applicant_type' IN ('freelancer', 'team')
        UNION ALL
        SELECT 'freelancer', (p_row ->> 'owner_id')::uuid, false
        WHERE p_kind = 'schedule' AND p_row ->> 'owner_type' = 'user'
    ) x
    WHERE x.subject_id IS NOT NULL;
$$;

-- One trigger function for every fact the score reads (00001800 attaches it; TG_ARGV[0] is the
-- row's kind for search.fn_readiness_subjects). An UPDATE that moves a row to another subject
-- refreshes both; each subject is refreshed once.
CREATE OR REPLACE FUNCTION search.trg_discovery_readiness()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_rows jsonb[];
    v_subject record;
BEGIN
    v_rows := CASE TG_OP
        WHEN 'INSERT' THEN ARRAY[to_jsonb(NEW)]
        WHEN 'DELETE' THEN ARRAY[to_jsonb(OLD)]
        ELSE ARRAY[to_jsonb(OLD), to_jsonb(NEW)]
    END;
    FOR v_subject IN
        SELECT s.subject_type, s.subject_id, bool_or(s.cascade) AS cascade
        FROM unnest(v_rows) AS r (doc)
        CROSS JOIN LATERAL search.fn_readiness_subjects(TG_ARGV[0], r.doc) AS s
        GROUP BY s.subject_type, s.subject_id
    LOOP
        IF v_subject.cascade THEN
            PERFORM search.fn_refresh_discovery_readiness_for_user(v_subject.subject_id);
        ELSE
            PERFORM search.fn_refresh_discovery_readiness(v_subject.subject_type, v_subject.subject_id);
        END IF;
    END LOOP;
    RETURN NULL;
END;
$$;

-- THE OWNER'S DOOR. A fresh computation, so a step done a moment ago already counts: a freelancer
-- reads their own (auth.uid(); no id is taken), a team's `edit_profile` holder reads the team's.
-- Anyone else is refused 42501 — a team that does not exist reads the same. Adds the rail threshold,
-- whether the subject would be on the curated rails now, and the week's movement (`week_delta`, NULL
-- with no history to compare). NULL for a person who is not a freelancer.
CREATE OR REPLACE FUNCTION search.get_discovery_readiness(p_subject_type text, p_team_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_min integer := search.fn_discovery_rail_min_score();
    v_doc jsonb;
    v_score integer;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auth: sign in first';
    END IF;
    IF p_subject_type = 'freelancer' THEN
        v_doc := search.fn_compute_freelancer_discovery_score(v_uid);
    ELSIF p_subject_type = 'team' THEN
        IF p_team_id IS NULL
            OR NOT org.fn_member_can('team', p_team_id, 'edit_profile'::org.workspace_capability) THEN
            RAISE EXCEPTION USING ERRCODE = '42501',
                MESSAGE = 'discovery score: only a member who edits the team''s profile can read its score';
        END IF;
        v_doc := search.fn_compute_team_discovery_score(p_team_id);
    ELSE
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'subject_type: freelancer or team';
    END IF;
    IF v_doc IS NULL THEN
        RETURN NULL;
    END IF;
    v_score := (v_doc ->> 'score')::integer;
    RETURN v_doc || jsonb_build_object(
        'rail_min_score', v_min,
        'rail_eligible', (v_doc ->> 'is_marketplace_eligible')::boolean AND v_score >= v_min,
        'week_delta', search.fn_discovery_week_delta(
            p_subject_type::search.profile_entity_type, (v_doc ->> 'subject_id')::uuid, v_score
        )
    );
END;
$$;
-- #endregion
