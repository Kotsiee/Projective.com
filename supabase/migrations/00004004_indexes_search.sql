-- Indexes: search (from 0010, 0218)

-- voyage-4 vectors are unit length, so inner product ranks as cosine (Decision #179).
CREATE INDEX idx_profiles_vector ON search.profiles_index USING hnsw (embedding vector_ip_ops);
CREATE INDEX idx_profiles_fts ON search.profiles_index USING GIN (fts);
CREATE INDEX idx_projects_vector ON search.projects_index USING hnsw (embedding vector_ip_ops);
CREATE INDEX idx_projects_fts ON search.projects_index USING GIN (fts);
CREATE INDEX idx_services_vector ON search.services_index USING hnsw (embedding vector_ip_ops);
CREATE INDEX idx_services_fts ON search.services_index USING GIN (fts);
CREATE INDEX idx_catalogue_vector ON search.catalogue_index USING hnsw (embedding vector_ip_ops);
CREATE INDEX idx_catalogue_fts ON search.catalogue_index USING GIN (fts);
CREATE INDEX idx_services_tags ON search.services_index USING GIN (tags);
CREATE INDEX idx_catalogue_tags ON search.catalogue_index USING GIN (tags);
CREATE INDEX idx_user_affinity ON search.user_affinity (user_id, affinity_score DESC);
CREATE INDEX idx_query_logs_string ON search.query_logs (search_query);

CREATE INDEX IF NOT EXISTS idx_interest_events_entity ON search.interest_events (entity_id, entity_type);
CREATE INDEX IF NOT EXISTS idx_interest_events_user   ON search.interest_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_interest_events_recent ON search.interest_events (created_at DESC);
-- One visitor's views of one listing around a moment: the 30-minute rule (search.trg_interest_events_view).
CREATE INDEX IF NOT EXISTS idx_interest_events_views
    ON search.interest_events (entity_id, created_at)
    WHERE event_type = 'view';
CREATE INDEX IF NOT EXISTS idx_query_logs_created ON search.query_logs (created_at DESC);

-- #region Discovery Readiness (Decision #670)
-- The catalogue's one read of the cache: who may stand on a curated people rail.
CREATE INDEX IF NOT EXISTS idx_discovery_readiness_rail
    ON search.discovery_readiness (subject_type, subject_id) WHERE rail_eligible;
-- #endregion
