-- =============================================================================================
-- 00000018_tables_search.sql — search schema tables (Category 0), final folded form.
-- Base: 0010_search_tables.sql. Also: 0218_search_engine_signals.sql (talent_signals,
--       interest_events), 0219_search_engine_weights.sql (search_weights).
-- Folded ALTER:
--   * search.query_logs += entity_type, duration_ms, result_count, matched_density  (0218)
-- Embeddings (Decision #179): voyage-4 at 1024 dimensions, unit length, nullable until the backfill
-- runs. Written only by search.fn_set_embedding; never selectable by anon/authenticated (00002520).
-- =============================================================================================

CREATE TABLE search.profiles_index (
    entity_id uuid NOT NULL,
    entity_type search.profile_entity_type NOT NULL,
    display_name text NOT NULL,
    headline text,
    fts tsvector,
    embedding vector(1024),
    embedding_model text,
    embedding_hash text,
    embedded_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb,

    rating_average numeric(3,2) DEFAULT 0.0,
    rating_count integer DEFAULT 0,
    current_workload_intensity integer DEFAULT 0,
    available_since timestamp with time zone,
    discovery_penalty numeric(6,2) DEFAULT 0,

    is_active boolean DEFAULT true,
    updated_at timestamp with time zone DEFAULT now(),
    PRIMARY KEY (entity_id, entity_type)
);

CREATE TABLE search.projects_index (
    project_id uuid PRIMARY KEY REFERENCES projects.projects (id) ON DELETE CASCADE,
    title text NOT NULL,
    fts tsvector,
    embedding vector(1024),
    embedding_model text,
    embedding_hash text,
    embedded_at timestamp with time zone,
    industry_category_id uuid,
    status text,
    target_start_date timestamp
    with
        time zone,
        is_active boolean DEFAULT false,
        updated_at timestamp
    with
        time zone DEFAULT now()
);

CREATE TABLE search.services_index (
    service_id uuid PRIMARY KEY REFERENCES marketplace.service_blueprints (id) ON DELETE CASCADE,
    title text NOT NULL,
    tags text[] NOT NULL DEFAULT '{}'::text[],
    fts tsvector,
    embedding vector(1024),
    embedding_model text,
    embedding_hash text,
    embedded_at timestamp with time zone,
    is_public boolean DEFAULT true,
    rating_average numeric(3, 2) DEFAULT 0.0,
    rating_count integer DEFAULT 0,
    updated_at timestamp
    with
        time zone DEFAULT now()
);

-- Products and articles — the two discovery entities no other index covers (Decision #179). One table
-- for both, keyed like profiles_index; kept by the catalogue.listings / catalogue.articles triggers.
CREATE TABLE search.catalogue_index (
    entity_type text NOT NULL CHECK (entity_type IN ('product', 'article')),
    entity_id uuid NOT NULL,
    title text NOT NULL,
    tags text[] NOT NULL DEFAULT '{}'::text[],
    fts tsvector,
    embedding vector(1024),
    embedding_model text,
    embedding_hash text,
    embedded_at timestamp with time zone,
    is_public boolean NOT NULL DEFAULT false,
    updated_at timestamp with time zone DEFAULT now(),
    PRIMARY KEY (entity_type, entity_id)
);

CREATE TABLE search.user_affinity (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    category_slug text NOT NULL,
    affinity_score numeric(10, 2) NOT NULL DEFAULT 0.0,
    updated_at timestamp
    with
        time zone DEFAULT now(),
        CONSTRAINT unique_user_affinity UNIQUE (user_id, category_slug)
);

CREATE TABLE search.query_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid REFERENCES org.users_public(user_id),
    search_query text NOT NULL,
    query_embedding vector(1024),
    filters_applied jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    -- Folded (0218): execution analytics columns.
    entity_type     text,
    duration_ms     integer,
    result_count    integer,
    matched_density numeric(6,4)  -- results / candidate pool
);

-- #region Discovery signals (0218_search_engine_signals.sql)
CREATE TABLE search.talent_signals (
  entity_id           uuid NOT NULL,
  entity_type         search.profile_entity_type NOT NULL,
  -- Talent metrics
  is_verified         boolean NOT NULL DEFAULT false,
  response_time_hours numeric(6,2) NOT NULL DEFAULT 24.0,   -- median first-response time
  member_count        integer NOT NULL DEFAULT 1,           -- teams / businesses
  low_workload_since  timestamptz,                          -- start of the current idle spell
  -- Rolling engagement (fed from interest_events by fn_recalc_engagement)
  engagement_score    numeric(10,2) NOT NULL DEFAULT 0,     -- weighted clicks/hires
  -- Structural, per-role reputation caches (freelancer vs client vs team vs business)
  rating_as_freelancer numeric(3,2) NOT NULL DEFAULT 0,
  rating_as_client     numeric(3,2) NOT NULL DEFAULT 0,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_id, entity_type)
);

CREATE TABLE search.interest_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid REFERENCES org.users_public(user_id) ON DELETE SET NULL,  -- NULL for guests
  session_id   text,                                                          -- anonymous session key
  -- 'rail_depth' is the one event with no entity: how far a reader scrolled one discovery rail.
  event_type   text NOT NULL CHECK (event_type IN
                 ('impression','click','search','save','hire','apply','message','rail_depth','view')),
  entity_id    uuid,
  entity_type  text,        -- 'service' | 'product' | 'article' | 'project' | 'user' | 'freelancer' | 'team' | 'business'
  query        text,
  weight       numeric(6,2) NOT NULL DEFAULT 1.0,
  -- Where the event happened: { surface, rail?, position?, depth?, items? }. Position is what makes
  -- a click-through rate correctable for the slot it was shown in.
  context      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
-- #endregion

-- #region Ranking weights (0219_search_engine_weights.sql)
CREATE TABLE search.search_weights (
  key         text PRIMARY KEY,
  label       text NOT NULL,
  description text,
  -- Which slice of the scoring matrix this factor belongs to.
  scope       text NOT NULL CHECK (scope IN ('universal','talent','opportunity')),
  weight      numeric(6,3) NOT NULL DEFAULT 1.0,
  min_value   numeric(6,3) NOT NULL DEFAULT 0,
  max_value   numeric(6,3) NOT NULL DEFAULT 5,
  is_active   boolean NOT NULL DEFAULT true,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid
);
-- #endregion

-- #region The Discovery Score's cache and history (Decisions #670, #675)
-- A seller's Discovery Score — a freelancer's or a team's earned 0–1000 score, its gate and its
-- breakdown (PRODUCT_SPEC §Reputation & Discovery 2, "Discovery Score"). A CACHE: written only by
-- search.fn_refresh_discovery_readiness (00001400), kept current by triggers on the facts it reads
-- (00001800) and by the daily `discovery-readiness-sweep` job for the facts no trigger watches. The
-- catalogue reads it with the service role and only to decide who a curated rail may show; it never
-- moves the ranking (Decision #670 ruling A). The score is private to its owner: RLS is on with no
-- policy and no client role holds a grant (00002520), so the owner reads a fresh computation through
-- the search.get_discovery_readiness door instead.
--
-- `subject_id` is polymorphic (a person's user id, or a team id), like org.entity_standing's, so it
-- carries no foreign key; the refresh deletes the row of a subject that is no longer a seller.
-- `discovery_breakdown` is the score document without its subject keys: `score`, `tier`, `phase`
-- (`setup` · `growth`), `setup_points`, `growth_points`, `is_marketplace_eligible`, `blockers`,
-- `checklist` (the four Phase 1 steps) and `factors` (the four Phase 2 factors and their signals) —
-- the shape `DiscoveryScoreDocSchema` (@projective/types/explore) parses.
CREATE TABLE search.discovery_readiness (
    subject_type search.profile_entity_type NOT NULL,
    subject_id uuid NOT NULL,
    discovery_score smallint NOT NULL DEFAULT 0,
    discovery_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
    -- The binary gate: a freelancer is payout-ready (KYC + a verified payout account), available and
    -- public; a team is active, public and has two active payout-ready members.
    is_marketplace_eligible boolean NOT NULL DEFAULT false,
    -- The gate AND the score at or above `discovery_rail_min_score` (security.platform_params, 400):
    -- whether the curated Explore rails may show the subject. Stored rather than generated so the
    -- threshold stays data, not a constant baked into a column expression.
    rail_eligible boolean NOT NULL DEFAULT false,
    computed_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT discovery_readiness_pkey PRIMARY KEY (subject_type, subject_id),
    CONSTRAINT ck_discovery_readiness_subject CHECK (subject_type IN ('freelancer', 'team')),
    CONSTRAINT ck_discovery_readiness_score CHECK (discovery_score BETWEEN 0 AND 1000),
    CONSTRAINT ck_discovery_readiness_breakdown CHECK (jsonb_typeof(discovery_breakdown) = 'object'),
    CONSTRAINT ck_discovery_readiness_rail CHECK (NOT rail_eligible OR is_marketplace_eligible)
);

-- One row per seller per UTC day, holding that day's latest Discovery Score: what the owner's
-- "+N pts this week" compares against (search.fn_discovery_week_delta). Written beside the cache by
-- the same refresh, pruned to 35 days by the sweep, private like the cache (RLS on, no policy, no
-- client grant).
CREATE TABLE search.discovery_score_history (
    subject_type search.profile_entity_type NOT NULL,
    subject_id uuid NOT NULL,
    day date NOT NULL,
    score smallint NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT discovery_score_history_pkey PRIMARY KEY (subject_type, subject_id, day),
    CONSTRAINT ck_discovery_score_history_subject CHECK (subject_type IN ('freelancer', 'team')),
    CONSTRAINT ck_discovery_score_history_score CHECK (score BETWEEN 0 AND 1000)
);
-- #endregion
