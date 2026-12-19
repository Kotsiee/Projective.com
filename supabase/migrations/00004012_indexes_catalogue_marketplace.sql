-- Indexes: catalogue and marketplace domains (Category 4).
--
-- NOTE ON WHAT WAS MISSING: `catalogue.listings` and `marketplace.quote_requests` carried no index but
-- their primary keys, so "the caller's listings" (the client pipeline, Decision #217) and "the quote
-- requests on this blueprint" were sequential scans of the whole platform's rows.

-- #region catalogue.sale_requests — requests to sell (MARKETPLACE SC7)
-- One open request per stage and maker (catalogue.request_sale refuses a second first); the project's
-- read lists by project; a minted product names its request.
CREATE UNIQUE INDEX IF NOT EXISTS uq_sale_requests_open
    ON catalogue.sale_requests (stage_id, requested_by)
    WHERE status = 'requested';
CREATE INDEX IF NOT EXISTS idx_sale_requests_project
    ON catalogue.sale_requests (project_id);
CREATE INDEX IF NOT EXISTS idx_products_sale_request
    ON catalogue.products (sale_request_id)
    WHERE sale_request_id IS NOT NULL;
-- #endregion

-- #region catalogue.listings — the seller's own listings
-- catalogue.get_client_pipeline / fn_seller_order_lines narrow to the caller's listings before the
-- per-row capability check: personal ones by owner, team ones by owning team.
CREATE INDEX IF NOT EXISTS idx_listings_owner_user
    ON catalogue.listings (owner_user_id);
CREATE INDEX IF NOT EXISTS idx_listings_owner_team
    ON catalogue.listings (owner_team_id)
    WHERE owner_team_id IS NOT NULL;
-- A listing by what it sells: the view trigger (search.trg_interest_events_view) finds a viewed
-- listing's seller this way, and the listing rollup maps interest events and order lines to it.
CREATE INDEX IF NOT EXISTS idx_listings_blueprint
    ON catalogue.listings (service_blueprint_id)
    WHERE service_blueprint_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_listings_product
    ON catalogue.listings (product_id)
    WHERE product_id IS NOT NULL;
-- #endregion

-- #region marketplace.quote_requests — the pipeline's quote arm
CREATE INDEX IF NOT EXISTS idx_quote_requests_blueprint
    ON marketplace.quote_requests (blueprint_id, created_at DESC);
-- The pair read (`get_quotes_with`), from the buyer's side; the host's side starts from the blueprint.
CREATE INDEX IF NOT EXISTS idx_quote_requests_requester
    ON marketplace.quote_requests (requester_user_id, created_at DESC);
-- One open request per buyer per listing (Decision #458): `request_quote` refuses a second, and this
-- holds against two concurrent first asks.
CREATE UNIQUE INDEX IF NOT EXISTS uq_quote_requests_open
    ON marketplace.quote_requests (requester_user_id, blueprint_id)
    WHERE status IN ('sent', 'answered');
-- #endregion

-- #region marketplace.intake_revisions — the buyer questions' answered versions (Decision #780)
-- An answer's question version (Decision #780): the first revision of its blueprint replaced after it.
CREATE INDEX IF NOT EXISTS idx_intake_revisions_blueprint
    ON marketplace.intake_revisions (blueprint_id, replaced_at, id);
-- #endregion

-- #region marketplace.quote_offers — one live offer per request
CREATE INDEX IF NOT EXISTS idx_quote_offers_request
    ON marketplace.quote_offers (quote_request_id, created_at DESC);
-- A revision withdraws the pending offer before it inserts its successor, so a request holds at most
-- one pending and at most one accepted offer whatever order two doors commit in.
CREATE UNIQUE INDEX IF NOT EXISTS uq_quote_offers_one_pending
    ON marketplace.quote_offers (quote_request_id)
    WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS uq_quote_offers_one_accepted
    ON marketplace.quote_offers (quote_request_id)
    WHERE status = 'accepted';
-- #endregion

-- #region marketplace.quote_events — a request's history, read newest first (Decision #522)
CREATE INDEX IF NOT EXISTS idx_quote_events_request
    ON marketplace.quote_events (quote_request_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quote_events_offer
    ON marketplace.quote_events (quote_offer_id)
    WHERE quote_offer_id IS NOT NULL;
-- #endregion

-- #region marketplace.promoted_placements and what it delivered (Decision #770)
-- A listing's flights (catalogue.fn_listing_engagements, the seller's panel), the flights still running, which
-- the board, admission and the jobs walk, and the paid ones not settled yet.
CREATE INDEX IF NOT EXISTS idx_promoted_placements_entity
    ON marketplace.promoted_placements (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_promoted_placements_open
    ON marketplace.promoted_placements (niche, queued_at)
    WHERE cancelled_at IS NULL AND delivered_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_promoted_placements_unsettled
    ON marketplace.promoted_placements (pot_id)
    WHERE pot_id IS NOT NULL AND settled_at IS NULL;
-- One shown card is one view, one click and one hide for each visitor, however often it is sent.
CREATE UNIQUE INDEX IF NOT EXISTS uq_promotion_events_once
    ON marketplace.promotion_events (placement_id, kind, nonce, (COALESCE(viewer_user_id::text, session_id)));
-- A flight's events over time (the seller's panel, the click-rate scan, the rollup), the last days across
-- every flight, and one person's: their caps, their attributed click and their counted clicks.
CREATE INDEX IF NOT EXISTS idx_promotion_events_placement
    ON marketplace.promotion_events (placement_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_promotion_events_recent
    ON marketplace.promotion_events (occurred_at);
CREATE INDEX IF NOT EXISTS idx_promotion_events_viewer
    ON marketplace.promotion_events (viewer_user_id, kind, occurred_at)
    WHERE viewer_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_promotion_events_uncharged
    ON marketplace.promotion_events (placement_id, occurred_at)
    WHERE charge_cents > 0 AND charge_id IS NULL AND reversed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_promotion_events_charge
    ON marketplace.promotion_events (charge_id) WHERE charge_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_promotion_mutes_until ON marketplace.promotion_mutes (muted_until);
-- #endregion

-- #region catalogue.entitlements — a holder's purchases, newest first (Decision #488)
-- The purchases view and the download gate both start from the holder; the version FK is what a
-- seller's re-publish and the holder's version read join on.
CREATE INDEX IF NOT EXISTS ix_entitlements_holder
    ON catalogue.entitlements (holder_type, holder_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_entitlements_version
    ON catalogue.entitlements (version_id)
    WHERE version_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_entitlements_product
    ON catalogue.entitlements (product_id)
    WHERE product_id IS NOT NULL;
-- #endregion

-- #region catalogue.licence_tokens — a purchase's registry tokens, newest first (MARKETPLACE SC9 phase 6, Decision #656)
-- The holder's list and the create door's live count both start from the purchase; the resolver finds a
-- token by its hash through the UNIQUE constraint's own index.
CREATE INDEX IF NOT EXISTS ix_licence_tokens_entitlement
    ON catalogue.licence_tokens (entitlement_id, created_at DESC);
-- #endregion
