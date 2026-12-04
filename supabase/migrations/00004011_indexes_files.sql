-- Indexes: files domain (Category 4).
--
-- NOTE ON WHAT WAS MISSING: files.folders carried NO index at all — not on `owner_user_id`, not on
-- `parent_folder_id`. Postgres indexes the PK and nothing else, so every hub tree render and every
-- cascade check on a folder FK was a sequential scan of the whole platform's folder table.

-- #region files.items — hub + explorer read paths

-- Faceting / filtering the File Explorer by category, scoped to an owner's non-archived library.
CREATE INDEX IF NOT EXISTS idx_files_items_owner_category
    ON files.items (owner_user_id, category)
    WHERE is_archived = false;

-- Cross-owner category analytics (counts / rollups by file category).
CREATE INDEX IF NOT EXISTS idx_files_items_category
    ON files.items (category);

-- Listing a folder's contents — the hub's single most frequent query, and the FK's cascade check.
CREATE INDEX IF NOT EXISTS idx_files_items_folder
    ON files.items (folder_id);

-- The upload-sweeper's worklist. Partial: `pending_upload` rows are a vanishing fraction of the
-- table, so the index stays tiny and the sweep never touches a settled row.
CREATE INDEX IF NOT EXISTS idx_files_items_pending_upload
    ON files.items (status)
    WHERE status = 'pending_upload'::files.file_status;

-- Deduplication lookup: "has this owner already stored these bytes?" Ordered
-- (content_hash, owner_type, owner_entity_id) because the hash is the selective column — the probe
-- is always by digest first, and a soft-deleted row must never satisfy a dedup hit (its bytes are
-- on their way out).
CREATE INDEX IF NOT EXISTS idx_files_items_dedup
    ON files.items (content_hash, owner_type, owner_entity_id)
    WHERE deleted_at IS NULL;

-- Connector delta sync: resolving a provider's file id back to our row. Mirrors the UNIQUE
-- constraint's columns, and also serves the ON DELETE SET NULL check when a connection is removed.
CREATE INDEX IF NOT EXISTS idx_files_items_external
    ON files.items (source_connection_id, external_file_id);

-- Share-slug resolution. Partial because the overwhelming majority of assets are private and carry
-- no slug at all, so the index covers only the shared minority.
CREATE INDEX IF NOT EXISTS idx_files_items_share_slug
    ON files.items (share_slug)
    WHERE share_slug IS NOT NULL;

-- The quota rollup's own aggregation key, and the owner-scoped hub listing.
CREATE INDEX IF NOT EXISTS idx_files_items_owner_entity
    ON files.items (owner_type, owner_entity_id)
    WHERE deleted_at IS NULL;

-- The purge's queue (files.claim_purge, PROJECTS FL1): soft-deleted rows whose bytes are still
-- stored, oldest deletion first.
CREATE INDEX IF NOT EXISTS idx_files_items_purge_queue
    ON files.items (deleted_at)
    WHERE deleted_at IS NOT NULL AND purged_at IS NULL;

-- #endregion

-- #region files.folders — previously unindexed entirely

CREATE INDEX IF NOT EXISTS idx_files_folders_owner
    ON files.folders (owner_user_id);

CREATE INDEX IF NOT EXISTS idx_files_folders_parent
    ON files.folders (parent_folder_id);

-- #endregion

-- #region files.download_events — audit read paths
-- Both are (key, downloaded_at DESC): every read of this table is "the most recent N for X", and a
-- plain single-column index would leave a sort on top of it.

CREATE INDEX IF NOT EXISTS idx_files_download_events_item
    ON files.download_events (item_id, downloaded_at DESC);

CREATE INDEX IF NOT EXISTS idx_files_download_events_actor
    ON files.download_events (actor_user_id, downloaded_at DESC);

-- #endregion

-- #region files.publication_screenings — the audit's read paths (T&S SN3)
-- "Every verdict on this file" for a disputed refusal, and the publisher's own (the read-own policy).

CREATE INDEX IF NOT EXISTS idx_files_publication_screenings_item
    ON files.publication_screenings (item_id, decided_at DESC);

CREATE INDEX IF NOT EXISTS idx_files_publication_screenings_actor
    ON files.publication_screenings (actor_user_id, decided_at DESC);

-- files.fn_is_suggestive asks this once per public picture a read projects (Decision #686): partial,
-- so the probe for an unmarked file (nearly every file) touches a tiny index and no heap.
CREATE INDEX IF NOT EXISTS idx_files_publication_screenings_suggestive
    ON files.publication_screenings (item_id)
    WHERE suggestive;

-- #endregion

-- #region files.share_links — slug resolution
-- `slug` is already UNIQUE (and therefore indexed). This one serves the owner's "my shared links"
-- list and the revocation sweep.

CREATE INDEX IF NOT EXISTS idx_files_share_links_creator
    ON files.share_links (created_by, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_files_share_links_item
    ON files.share_links (item_id)
    WHERE item_id IS NOT NULL;

-- #endregion

-- #region Renditions + the media picker's library read
-- The media picker lists a person's own LIBRARY images and videos, newest first — renditions
-- (purpose <> 'library') are the pipeline's copies and never appear there. Partial on live library
-- rows so the index covers exactly what the picker can return.
CREATE INDEX IF NOT EXISTS idx_files_items_library
    ON files.items (owner_user_id, created_at DESC)
    WHERE purpose = 'library'::files.asset_purpose AND deleted_at IS NULL;

-- "What was cut from this asset?" — the FK's cascade check, and the pipeline's reuse probe.
CREATE INDEX IF NOT EXISTS idx_files_items_derived_from
    ON files.items (derived_from_id)
    WHERE derived_from_id IS NOT NULL;
-- #endregion

-- #region files.item_grants (Decision #402)
-- One LIVE grant per grantee per file; a revoked row stays for the audit and does not block a new
-- grant. Its leading `item_id` also serves files.fn_item_grant_role, which fn_can_read calls per row.
CREATE UNIQUE INDEX IF NOT EXISTS idx_files_item_grants_live
    ON files.item_grants (item_id, grantee_kind, grantee_id)
    WHERE revoked_at IS NULL;

-- "What has been granted to this person / team / project?" — a grantee's own lookups.
CREATE INDEX IF NOT EXISTS idx_files_item_grants_grantee
    ON files.item_grants (grantee_kind, grantee_id)
    WHERE revoked_at IS NULL;
-- #endregion
