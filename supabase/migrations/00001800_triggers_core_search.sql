-- ============================================================================
-- 00001800 triggers core search
-- Consolidated verbatim from: 0004_security_tables.sql, 0010_search_tables.sql, 0011_reviews_tables.sql, 0114_update_entity_project_counts.sql, 0217_search_engine_pgvector.sql
-- ============================================================================

CREATE TRIGGER trg_recalc_penalty_aggregates
AFTER INSERT OR UPDATE OR DELETE ON security.penalties
FOR EACH ROW EXECUTE FUNCTION security.fn_recalc_penalty_aggregates();

CREATE TRIGGER trg_sync_team_search AFTER INSERT OR UPDATE ON org.teams
FOR EACH ROW EXECUTE FUNCTION search.sync_team_to_index();

CREATE TRIGGER trg_sync_freelancer_search AFTER INSERT OR UPDATE ON org.freelancer_profiles
FOR EACH ROW EXECUTE FUNCTION search.sync_freelancer_to_index();

CREATE TRIGGER trg_sync_project_search AFTER INSERT OR UPDATE ON projects.projects
FOR EACH ROW EXECUTE FUNCTION search.sync_project_to_index();

CREATE TRIGGER trg_sync_user_search AFTER INSERT OR UPDATE ON org.users_public
FOR EACH ROW EXECUTE FUNCTION search.sync_user_to_index();

CREATE TRIGGER trg_sync_business_search AFTER INSERT OR UPDATE ON org.business_profiles
FOR EACH ROW EXECUTE FUNCTION search.sync_business_to_index();

CREATE TRIGGER trg_sync_service_search AFTER INSERT OR UPDATE ON marketplace.service_blueprints
FOR EACH ROW EXECUTE FUNCTION search.sync_service_to_index();

CREATE TRIGGER trg_sync_product_listing_search AFTER INSERT OR UPDATE ON catalogue.listings
FOR EACH ROW EXECUTE FUNCTION search.sync_product_listing_to_index();

CREATE TRIGGER trg_sync_article_search AFTER INSERT OR UPDATE ON catalogue.articles
FOR EACH ROW EXECUTE FUNCTION search.sync_article_to_index();

-- #region Listing tags (Decision #217(f)) — at most 10, and every change re-syncs the index row
CREATE TRIGGER trg_listing_tags_max BEFORE INSERT ON catalogue.listing_tags
FOR EACH ROW EXECUTE FUNCTION catalogue.trg_listing_tags_max();

CREATE TRIGGER trg_listing_tags_touch AFTER INSERT OR UPDATE OR DELETE ON catalogue.listing_tags
FOR EACH ROW EXECUTE FUNCTION search.fn_listing_tags_touch();
-- #endregion

CREATE TRIGGER trg_update_ratings
AFTER INSERT OR UPDATE OR DELETE ON reviews.entity_reviews
FOR EACH ROW EXECUTE FUNCTION reviews.recalculate_entity_rating();

-- #region A dispute's ruling moves the client's trust score (Decision #486 (B))
-- A `resolved_release` ruling on a dispute the client side opened costs its Client Trust Score 0.25.
-- Reputation math on a reputation table, fired from the ruling; it moves no money.
CREATE TRIGGER trg_disputes_client_trust
AFTER UPDATE OF status ON finance.disputes
FOR EACH ROW EXECUTE FUNCTION reviews.trg_dispute_client_trust();
-- #endregion

CREATE TRIGGER trg_update_project_counts
AFTER INSERT OR UPDATE OF status OR DELETE ON projects.projects
FOR EACH ROW EXECUTE FUNCTION projects.update_entity_project_counts();

-- #region Profiling off for under-18 accounts (Decision #208)
CREATE TRIGGER trg_interest_events_minor BEFORE INSERT ON search.interest_events
FOR EACH ROW EXECUTE FUNCTION search.trg_interest_events_minor();
-- #endregion

-- #region A listing's page views count once per viewer per 30 minutes (MARKETPLACE SC5)
-- Named after `_minor`, so a minor's view is dropped first (triggers fire in name order).
CREATE TRIGGER trg_interest_events_view BEFORE INSERT ON search.interest_events
FOR EACH ROW WHEN (NEW.event_type = 'view') EXECUTE FUNCTION search.trg_interest_events_view();
-- #endregion

-- #region The Discovery Score stays current (Decisions #670, #675)
-- Every fact search.fn_compute_*_discovery_score reads refreshes its subject's cached row through
-- search.trg_discovery_readiness (00001400); the argument names how the row points at its subject.
-- An UPDATE fires only when a column the score reads changed, so the frequent writes these tables take
-- (workload ticks, Standing recomputes that move nothing it reads) cost nothing. The facts no trigger
-- watches (the median first response, repeat buyers, listing covers and ratings, published hours'
-- rules) are the daily sweep's (00005060); the owner's door computes fresh either way. A person's
-- earning gate is their teams' too, so the `person` kind refreshes the teams they belong to.
CREATE TRIGGER trg_users_public_discovery_readiness
AFTER UPDATE ON org.users_public
FOR EACH ROW WHEN (
    OLD.first_name IS DISTINCT FROM NEW.first_name OR OLD.last_name IS DISTINCT FROM NEW.last_name
    OR OLD.dob IS DISTINCT FROM NEW.dob OR OLD.avatar_file_id IS DISTINCT FROM NEW.avatar_file_id
    OR OLD.headline IS DISTINCT FROM NEW.headline OR OLD.bio IS DISTINCT FROM NEW.bio
    OR OLD.visibility IS DISTINCT FROM NEW.visibility
    OR OLD.is_freelancer IS DISTINCT FROM NEW.is_freelancer OR OLD.username IS DISTINCT FROM NEW.username
)
EXECUTE FUNCTION search.trg_discovery_readiness('person');

CREATE TRIGGER trg_user_emails_discovery_readiness
AFTER INSERT OR UPDATE OF verified_at OR DELETE ON org.user_emails
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('person_only');

CREATE TRIGGER trg_freelancer_profiles_discovery_readiness
AFTER INSERT OR DELETE ON org.freelancer_profiles
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('person');

CREATE TRIGGER trg_freelancer_profiles_discovery_readiness_update
AFTER UPDATE ON org.freelancer_profiles
FOR EACH ROW WHEN (
    OLD.kyc_status IS DISTINCT FROM NEW.kyc_status OR OLD.payout_ready IS DISTINCT FROM NEW.payout_ready
    OR OLD.availability_status IS DISTINCT FROM NEW.availability_status OR OLD.skills IS DISTINCT FROM NEW.skills
)
EXECUTE FUNCTION search.trg_discovery_readiness('person');

CREATE TRIGGER trg_schedules_discovery_readiness
AFTER INSERT OR UPDATE OF is_published OR DELETE ON scheduling.schedules
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('schedule');

CREATE TRIGGER trg_portfolios_discovery_readiness
AFTER INSERT OR UPDATE OR DELETE ON org.portfolios
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('person_only');

CREATE TRIGGER trg_profile_showcase_items_discovery_readiness
AFTER INSERT OR DELETE ON org.profile_showcase_items
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('showcase');

CREATE TRIGGER trg_listings_discovery_readiness
AFTER INSERT OR DELETE ON catalogue.listings
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('listing');

CREATE TRIGGER trg_listings_discovery_readiness_update
AFTER UPDATE ON catalogue.listings
FOR EACH ROW WHEN (
    OLD.status IS DISTINCT FROM NEW.status OR OLD.kind IS DISTINCT FROM NEW.kind
    OR OLD.owner_user_id IS DISTINCT FROM NEW.owner_user_id OR OLD.owner_team_id IS DISTINCT FROM NEW.owner_team_id
)
EXECUTE FUNCTION search.trg_discovery_readiness('listing');

CREATE TRIGGER trg_project_applications_discovery_readiness
AFTER INSERT OR DELETE ON projects.project_applications
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('application');

CREATE TRIGGER trg_entity_reviews_discovery_readiness
AFTER INSERT OR DELETE ON reviews.entity_reviews
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('review');

CREATE TRIGGER trg_entity_reviews_discovery_readiness_update
AFTER UPDATE ON reviews.entity_reviews
FOR EACH ROW WHEN (
    OLD.rating IS DISTINCT FROM NEW.rating OR OLD.revealed_at IS DISTINCT FROM NEW.revealed_at
    OR OLD.hidden_at IS DISTINCT FROM NEW.hidden_at OR OLD.withdrawn_at IS DISTINCT FROM NEW.withdrawn_at
)
EXECUTE FUNCTION search.trg_discovery_readiness('review');

CREATE TRIGGER trg_entity_standing_discovery_readiness
AFTER INSERT ON org.entity_standing
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('standing');

CREATE TRIGGER trg_entity_standing_discovery_readiness_update
AFTER UPDATE ON org.entity_standing
FOR EACH ROW WHEN (
    OLD.score IS DISTINCT FROM NEW.score OR OLD.stages_completed IS DISTINCT FROM NEW.stages_completed
    OR OLD.penalty_severity IS DISTINCT FROM NEW.penalty_severity
    OR OLD.delivery_samples IS DISTINCT FROM NEW.delivery_samples
    OR OLD.on_time_rate IS DISTINCT FROM NEW.on_time_rate
    OR OLD.estimate_accuracy IS DISTINCT FROM NEW.estimate_accuracy
    OR OLD.reliability_efficiency IS DISTINCT FROM NEW.reliability_efficiency
)
EXECUTE FUNCTION search.trg_discovery_readiness('standing');

CREATE TRIGGER trg_team_members_discovery_readiness
AFTER INSERT OR DELETE ON org.team_members
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('team_ref');

CREATE TRIGGER trg_team_members_discovery_readiness_update
AFTER UPDATE ON org.team_members
FOR EACH ROW WHEN (
    OLD.status IS DISTINCT FROM NEW.status OR OLD.role_id IS DISTINCT FROM NEW.role_id
    OR OLD.team_id IS DISTINCT FROM NEW.team_id
)
EXECUTE FUNCTION search.trg_discovery_readiness('team_ref');

CREATE TRIGGER trg_teams_discovery_readiness
AFTER INSERT ON org.teams
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('team');

CREATE TRIGGER trg_teams_discovery_readiness_update
AFTER UPDATE ON org.teams
FOR EACH ROW WHEN (
    OLD.status IS DISTINCT FROM NEW.status OR OLD.visibility IS DISTINCT FROM NEW.visibility
    OR OLD.headline IS DISTINCT FROM NEW.headline OR OLD.bio IS DISTINCT FROM NEW.bio
    OR OLD.avatar_file_id IS DISTINCT FROM NEW.avatar_file_id OR OLD.slug IS DISTINCT FROM NEW.slug
)
EXECUTE FUNCTION search.trg_discovery_readiness('team');

CREATE TRIGGER trg_split_rules_discovery_readiness
AFTER INSERT OR UPDATE ON finance.split_rules
FOR EACH ROW EXECUTE FUNCTION search.trg_discovery_readiness('team_ref');
-- #endregion
