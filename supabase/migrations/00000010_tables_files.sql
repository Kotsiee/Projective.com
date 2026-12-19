-- =============================================================================================
-- 00000010_tables_files.sql — files schema tables (Category 0). Source: 0002_files_tables.sql.
--
-- The `files` schema is the platform's ASSET-MANAGEMENT layer: a virtual filesystem over Supabase
-- Storage, the mounted third-party connectors, and links.
--
-- Scope of `/files` (locked decision): the hub is BOTH a personal/entity library AND a read-only
-- window onto project/channel attachments. A hub-native asset is owned here; a mounted asset is
-- surfaced here but owned by its engagement (comms.channel_files / comms.message_attachments /
-- projects.submission_files remain the SSOT for those relationships — this table does not duplicate
-- them, and deliberately carries no channel_id/message_id columns).
--
-- Ownership is a PAIR, not one column: (owner_type, owner_entity_id) names the principal that owns
-- the bytes and is metered for quota, while `owner_user_id` always names the human who created the
-- row. For a personal asset owner_type = 'user' and owner_entity_id IS NULL (owner_user_id carries
-- the identity); for an entity asset owner_entity_id names the team/business/enterprise. The
-- CHECK constraint below makes the NULL combination unrepresentable.
--
-- DEPENDENCY NOTE: `source_connection_id` references integrations.user_connections, which is
-- created in 00000020 — LATER than this file. An inline FK is therefore impossible; that ONE
-- constraint lives in the trailing 00000030_tables_fk_files_integrations.sql (the single permitted
-- ALTER TABLE ... ADD CONSTRAINT, root CLAUDE.md §1). Nothing else was moved out.
-- =============================================================================================

-- #region files.folders — the hierarchy
-- Folders carry the same ownership/provenance/visibility axes as items so a folder can itself be a
-- mounted connector directory or a shared node. `path` is a MATERIALISED ancestor-name trail
-- (root-first): the breadcrumb renders without a recursive CTE per row, which is what makes the
-- hub's tree cheap at depth.
CREATE TABLE files.folders (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    owner_user_id uuid NOT NULL,
    parent_folder_id uuid,
    name text NOT NULL,

    -- Ownership axis (see header). Mirrors files.items exactly.
    owner_type files.owner_kind NOT NULL DEFAULT 'user',
    owner_entity_id uuid,

    -- Provenance: where this directory actually lives.
    source files.file_source NOT NULL DEFAULT 'supabase',
    source_connection_id uuid,
    external_folder_id text,
    external_parent_id text,

    -- Sharing.
    visibility files.file_visibility NOT NULL DEFAULT 'private',
    share_slug text,

    -- Materialised ancestor names, root-first. Empty at the library root.
    path text[] NOT NULL DEFAULT '{}',

    -- The folder's colour, `#rrggbb`. NULL is the default neutral tone. A value rather than a token,
    -- so a shared folder looks the same to everyone whatever their theme.
    color text,

    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    -- Soft delete. Nothing in this schema is hard-deleted by the app (root CLAUDE.md §5); the row
    -- survives so a restore, an audit and the quota rollup all stay coherent.
    deleted_at timestamp with time zone,

    CONSTRAINT folders_pkey PRIMARY KEY (id),
    CONSTRAINT folders_color_check CHECK (color ~ '^#[0-9a-f]{6}$'),
    -- `restricted` is a file's link share in a message (Decision #401); a folder is never attached.
    CONSTRAINT folders_visibility_check CHECK (visibility <> 'restricted'),
    CONSTRAINT folders_owner_fkey FOREIGN KEY (owner_user_id) REFERENCES auth.users (id),
    CONSTRAINT folders_parent_fkey FOREIGN KEY (parent_folder_id) REFERENCES files.folders (id),
    CONSTRAINT folders_share_slug_key UNIQUE (share_slug),
    CONSTRAINT folders_external_unique UNIQUE (source_connection_id, external_folder_id),
    CONSTRAINT folders_owner_entity_check CHECK (
        owner_type = 'user' OR owner_entity_id IS NOT NULL
    )
);
-- #endregion

-- #region files.items — the asset registry
CREATE TABLE files.items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  -- The inspector's address, `/inspect/fil-…` (Decision #88; PROJECTS FL3, #563). Minted once by
  -- `security.fn_slug_guard('fil')` (00001890) when the insert supplies none, and never changed;
  -- the uuid stays the row's key and the media proxy's address, and no longer routes a page.
  slug text NOT NULL,
  owner_user_id uuid NOT NULL,
  folder_id uuid,
  bucket_id text NOT NULL,
  storage_path text NOT NULL,
  target_bucket text,
  target_path text,
  display_name text NOT NULL,
  original_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL,
  -- Rich taxonomy for search/filter/facets/analytics; classified by the fat backend on upload from
  -- (original_name, mime_type) via @projective/types/files `describeFile`. NOT NULL so every row is
  -- faceable; defaults to 'Other' until classified. See documentation/database/files/Storage.md.
  category files.file_category NOT NULL DEFAULT 'Other',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Was `text DEFAULT 'pending_upload'` — a defaulted free-text column with no domain, so any typo
  -- was storable and no reader could exhaustively switch on it. Now the closed files.file_status
  -- enum, NOT NULL.
  status files.file_status NOT NULL DEFAULT 'pending_upload',
  is_archived boolean DEFAULT false,
  -- The owner's shelf mark, driving the hub's Starred filter and its star-first sort. A column
  -- rather than a `metadata` key because it is a FILTER and an ORDER BY predicate on the hub's
  -- hottest read, and a jsonb key cannot be constrained NOT NULL nor indexed as cheaply — the two
  -- reasons metadata is the wrong home for anything the list query touches.
  --
  -- NOT NULL DEFAULT false (unlike `is_archived` above, which predates this and is nullable): a
  -- star is a two-valued fact, and a third "unknown" state would force every reader to COALESCE.
  --
  -- ⚠️ SCOPE (flagged, not silently decided): this is the OWNER's star on their OWN asset, which is
  -- what /files toggles. It is deliberately NOT a per-viewer mark — a second person viewing a
  -- shared asset would see and toggle the owner's star. If per-viewer starring is ever required,
  -- that is a (user_id, item_id) pivot, not a widening of this column.
  starred boolean NOT NULL DEFAULT false,

  -- #region Ownership + sharing
  -- WHERE the bytes live. `supabase` is the only source that consumes OUR quota; a connector source
  -- is mounted (the provider meters it) and `link` stores no bytes at all.
  source files.file_source NOT NULL DEFAULT 'supabase',
  visibility files.file_visibility NOT NULL DEFAULT 'private',
  owner_type files.owner_kind NOT NULL DEFAULT 'user',
  -- NULL when owner_type = 'user' — `owner_user_id` carries the identity in that case.
  owner_entity_id uuid,
  -- Whether every active member of the owning team / business / enterprise may read it (Decision
  -- #402). Off leaves the creator, the entity's owners and admins, and the people it is granted to;
  -- an entity's governance never loses sight of its own library. A personal row has no members, so it
  -- stays true (items_member_access_check).
  member_access boolean NOT NULL DEFAULT true,
  -- #endregion

  -- #region Deduplication
  -- `content_hash` is computed CLIENT-side before upload so a duplicate is caught before its bytes
  -- cross the wire. `hash_algo` records HOW ('sha-256' = whole file; 'sampled-sha-256' = head, tail
  -- and length only) and `hash_sampled` records the STRENGTH of the claim: a sampled digest is a
  -- strong hint and is never on its own sufficient to collapse two assets onto one stored object.
  content_hash text,
  -- Domained by CHECK rather than a dedicated enum: two members that mirror `HashAlgo` in
  -- @projective/types/files/dedup.ts. Leaving it free text would repeat the very mistake the
  -- `status` column above was just fixed for — a closed vocabulary no reader can switch on.
  hash_algo text CONSTRAINT items_hash_algo_check CHECK (
    hash_algo IS NULL OR hash_algo IN ('sha-256', 'sampled-sha-256')
  ),
  hash_sampled boolean NOT NULL DEFAULT false,
  -- #endregion

  -- #region Mounted connector provenance (NULL for a hub-native asset)
  -- FK to integrations.user_connections lives in 00000030 (see header). ON DELETE SET NULL there:
  -- disconnecting Drive must not delete the user's attachment history, it must orphan the mount.
  source_connection_id uuid,
  external_file_id text,
  external_parent_id text,
  external_web_url text,
  -- The provider's change token. Present so a delta sync can tell "unchanged" from "not re-read".
  external_etag text,
  -- #endregion

  -- #region Link assets (source = 'link')
  link_url text,
  link_domain text,
  link_title text,
  link_description text,
  link_favicon_url text,
  -- The page's og:image, re-hosted in public_assets on the same terms as the favicon.
  link_image_url text,
  -- NULL until the safety pipeline has run at all — distinct from 'pending' (queued) and from
  -- 'unscannable' (reached for, refused inspection).
  link_scan_status files.link_scan_status,
  link_scanned_at timestamp with time zone,
  -- #endregion

  -- #region Renditions (the media pipeline)
  -- What the asset is FOR (files.asset_purpose). `library` is an upload a person can pick again; the
  -- other purposes are RENDITIONS — a cropped, re-encoded copy the pipeline cut from a library asset
  -- for one public surface. `derived_from_id` names that source. ON DELETE SET NULL because a
  -- rendition must outlive its source: deleting the original from the library must not blank the
  -- profile photo everyone is looking at. Nothing is hard-deleted anyway (root CLAUDE.md §5), so the
  -- SET NULL only ever fires for an administrative purge.
  --
  -- Both columns are PIPELINE-OWNED: files.fn_guard_pipeline_columns (00001160) refuses a client
  -- that tries to write either directly, so "this row is a processed rendition" is a claim only the
  -- server can make.
  purpose files.asset_purpose NOT NULL DEFAULT 'library',
  derived_from_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
  -- #endregion

  -- The opaque, server-minted share token (files.fn_mint_share_slug). NULL while private.
  share_slug text,
  download_count integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  -- Soft delete: the row survives a "delete" so the quota rollup, the download audit and any
  -- share link that pointed at it all stay explicable.
  deleted_at timestamp with time zone,
  -- When the purge removed the stored bytes of a soft-deleted row (its object and its WebP tiers),
  -- 30 days after deletion (PROJECTS FL1, Decision #564). The row stays; only files.claim_purge sets
  -- it, and only on a row already deleted, so a purged row can never be restored.
  purged_at timestamp with time zone,

  CONSTRAINT items_pkey PRIMARY KEY (id),
  CONSTRAINT files_owner_fkey FOREIGN KEY (owner_user_id) REFERENCES auth.users(id),
  CONSTRAINT files_folder_fkey FOREIGN KEY (folder_id) REFERENCES files.folders(id),
  -- One row per remote file per connection: re-running a sync UPSERTs instead of duplicating.
  CONSTRAINT items_external_unique UNIQUE (source_connection_id, external_file_id),
  -- One row per stored object. Without this two tenants could register the same storage_path and
  -- a repointed row could silently shadow another's bytes.
  --
  -- ⚠️ CONSEQUENCE FOR NON-STORED ASSETS (flagged, not silently worked around): `bucket_id` and
  -- `storage_path` are NOT NULL and predate this pass, but a `link` or a mounted connector asset
  -- has no stored object at all. Those rows must therefore SYNTHESISE a unique path — e.g.
  -- `bucket_id = 'link'` / `storage_path = id::text` — because a shared constant would collide on
  -- the second row. The alternative (relaxing both columns to NULL and making the constraint
  -- partial on `source = 'supabase'`) is the cleaner shape but changes two long-standing NOT NULL
  -- columns, which is a human decision, not one to take inside a fold.
  CONSTRAINT items_storage_object_unique UNIQUE (bucket_id, storage_path),
  CONSTRAINT items_share_slug_key UNIQUE (share_slug),
  CONSTRAINT items_slug_key UNIQUE (slug),
  CONSTRAINT ck_items_slug_shape CHECK (slug ~ '^fil-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
  -- A link asset must actually carry a URL; otherwise it is an empty row claiming to be a link.
  CONSTRAINT items_link_url_check CHECK (source <> 'link' OR link_url IS NOT NULL),
  CONSTRAINT items_owner_entity_check CHECK (
      owner_type = 'user' OR owner_entity_id IS NOT NULL
  ),
  CONSTRAINT items_member_access_check CHECK (member_access OR owner_type <> 'user'),
  CONSTRAINT items_purged_check CHECK (purged_at IS NULL OR deleted_at IS NOT NULL)
);
-- #endregion

-- #region files.item_grants — who else may open one file (Decision #402)
-- One row names one grantee — a person, a team, a business or a project — and what they may do:
-- `viewer` opens and downloads; `editor` may also change this file's grants, never its tier. A grant
-- counts in files.fn_can_read only while the file is not `private`, so the owner pauses every grant at
-- once by choosing Private, and choosing Restricted again brings them back.
--
-- `grantee_id` is polymorphic over `grantee_kind` (the owner_entity_id precedent), so it carries no
-- foreign key; files.set_item_access checks the grantee exists, and that the granter belongs to the
-- team, business or project they grant to, before it writes.
--
-- Revoking is a column, not a DELETE, so who had access and who took it away stays auditable; the
-- partial unique index in 00004011 allows one LIVE grant per grantee. Written only by definer code:
-- files.set_item_access, and files.fn_share_answer_files when a buyer's answer carries the file to a
-- seller (MARKETPLACE SC13, Decisions #639 (1a), #648). There is no client write policy (00002011).
--
-- `source_table` / `source_id` name the answer that made a grant: the quote request, hire
-- invitation, service instantiation or session order line whose answers carried the file. NULL on a
-- grant somebody made by hand. A withdrawn request or revoked invitation revokes only the grants its
-- own answer made (files.fn_revoke_answer_files), never one the owner made, and one the owner later
-- changes by hand (a new role) drops its source. Polymorphic like `grantee_id`, so no foreign key.
CREATE TABLE files.item_grants (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    item_id uuid NOT NULL,
    grantee_kind files.grantee_kind NOT NULL,
    grantee_id uuid NOT NULL,
    role files.grant_role NOT NULL DEFAULT 'viewer',
    granted_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    revoked_at timestamp with time zone,
    revoked_by uuid,
    source_table text,
    source_id uuid,
    CONSTRAINT item_grants_pkey PRIMARY KEY (id),
    CONSTRAINT item_grants_item_fkey FOREIGN KEY (item_id) REFERENCES files.items (id) ON DELETE CASCADE,
    CONSTRAINT item_grants_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users (id),
    CONSTRAINT item_grants_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES auth.users (id),
    CONSTRAINT item_grants_revoked_check CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
    CONSTRAINT item_grants_source_check CHECK ((source_table IS NULL) = (source_id IS NULL)),
    CONSTRAINT item_grants_source_table_check CHECK (source_table IS NULL OR source_table IN (
        'marketplace.quote_requests', 'projects.project_invitations',
        'projects.service_instantiations', 'finance.order_lines',
        -- A project application's screening answers (Decision #779).
        'projects.project_applications'
    ))
);
-- #endregion

-- #region files.item_variants — the derived WebP tiers
-- One row per derived object the media pipeline wrote beside an asset: the `sm` / `md` / `lg` WebP
-- re-encodes of an image, or of a video's poster still. A table rather than a jsonb key on
-- files.items for the same reason files.items exists at all: every row here names a STORED OBJECT,
-- and the (bucket_id, storage_path) uniqueness that stops two rows claiming one object is a
-- constraint, not a convention a jsonb blob can hold.
--
-- The pixels per tier are decided by the pipeline per purpose (an avatar's `lg` is 1024 square, a
-- showcase's is 2400 on its long edge — `TIER_LONG_EDGE` in @projective/types/files), so readers
-- never assume a width — they read it here, which is also what a `srcset` needs. A tier is never an UPSCALE: when the source is smaller than a tier's target the
-- tier is written at the source's own size, so every processed image carries all three and a reader
-- can ask for any tier without a fallback branch. An image with NO rows here (a seeded asset, one
-- that predates the pipeline) is read at its original object.
--
-- Written by the SERVICE ROLE only (the pipeline runs server-side after the quarantine scan): there
-- is no client write policy, and the RLS read predicate is the parent item's (files.fn_can_read).
-- Variant bytes are stored bytes, so they are metered to the asset's owner beside the original:
-- files.fn_recompute_usage counts them while their asset counts (PROJECTS FL1).
CREATE TABLE files.item_variants (
    item_id uuid NOT NULL REFERENCES files.items (id) ON DELETE CASCADE,
    tier files.variant_tier NOT NULL,
    bucket_id text NOT NULL,
    storage_path text NOT NULL,
    mime_type text NOT NULL DEFAULT 'image/webp',
    width integer NOT NULL,
    height integer NOT NULL,
    size_bytes bigint NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT item_variants_pkey PRIMARY KEY (item_id, tier),
    CONSTRAINT item_variants_object_unique UNIQUE (bucket_id, storage_path),
    CONSTRAINT item_variants_dims_check CHECK (width > 0 AND height > 0),
    CONSTRAINT item_variants_size_check CHECK (size_bytes >= 0)
);
-- #endregion

-- #region files.share_links — READ-ONLY, revocable, expiring access grants
-- A share link is the ONLY way an asset leaves its owner's tenancy without an account. It is
-- deliberately read-only (no upload/replace/delete path exists through a slug), the slug is opaque
-- and server-minted with >= 128 bits of entropy (files.fn_mint_share_slug), and revocation is a
-- column rather than a DELETE so a revoked link stays auditable.
--
-- The slug — not the item id — is the credential. That is why files.fn_can_read does NOT return
-- true for a `link`-visibility asset: an authenticated user who can guess an id must still not be
-- able to enumerate link-shared rows.
CREATE TABLE files.share_links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    slug text UNIQUE NOT NULL,
    item_id uuid REFERENCES files.items (id) ON DELETE CASCADE,
    folder_id uuid REFERENCES files.folders (id) ON DELETE CASCADE,
    created_by uuid NOT NULL REFERENCES auth.users (id),
    visibility files.file_visibility NOT NULL DEFAULT 'link',
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    -- NULL = unlimited. A limit is enforced by the share route against download_count.
    download_limit integer,
    download_count integer NOT NULL DEFAULT 0,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    -- Exactly one target: a link points at an item OR a folder, never both and never neither.
    CONSTRAINT share_links_target_check CHECK (num_nonnulls (item_id, folder_id) = 1)
);
-- #endregion

-- #region files.download_events — the download audit
-- Written by the SERVER only (no client INSERT policy — the same discipline as comms.notifications:
-- "this was downloaded" is not a claim a browser gets to make). `device_fingerprint` answers the
-- duplicate-download prompt server-side so the client never has to guess from localStorage, and
-- `share_slug` is denormalised so an anonymous download stays attributable after the link is
-- revoked and the grant row is gone from the hot path.
CREATE TABLE files.download_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    item_id uuid NOT NULL REFERENCES files.items (id) ON DELETE CASCADE,
    -- NULL for an anonymous share download.
    actor_user_id uuid REFERENCES auth.users (id),
    device_fingerprint text,
    via files.download_via NOT NULL DEFAULT 'hub',
    share_slug text,
    downloaded_at timestamp with time zone NOT NULL DEFAULT now()
);
-- #endregion

-- #region files.publication_screenings — every verdict of the publication gate (T&S SN3)
-- One row per answer the safety node gave the publication gate (EPI §6.3; Decision #148): which library
-- file was screened, for which public surface, the verdict, the node's scores (labels, entity types,
-- scores and frame indexes, plus the app's Tier 1 category names; never text, never pixels) and the
-- versions that produced them, so a disputed refusal can be audited. Written only by
-- files.record_publication_screening (00001160) as the service role; the publisher reads their own
-- (00002011). Nothing updates or deletes a row.
--
-- `suggestive` is the mark (Decision #686): the node scored one of NudeNet's covered labels at or over
-- the suggestive tier's threshold (@projective/types/files SUGGESTIVE_IMAGE_THRESHOLDS; the labels are
-- in scores.covered). It refuses nothing on its own: files.fn_is_suggestive reads it, and every public
-- read withholds a marked picture, and everything cut from it, from a viewer under 18.
CREATE TABLE files.publication_screenings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    -- The library file screened. SET NULL only on an administrative purge: the verdict outlives it.
    item_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
    -- @projective/types/files PUBLICATION_PURPOSES.
    purpose text NOT NULL CHECK (
        purpose IN ('avatar', 'showcase', 'catalogue', 'group_photo', 'public_copy')
    ),
    verdict text NOT NULL CHECK (verdict IN ('clean', 'flagged')),
    suggestive boolean NOT NULL DEFAULT false,
    scores jsonb NOT NULL CHECK (jsonb_typeof (scores) = 'object'),
    model_versions jsonb NOT NULL CHECK (jsonb_typeof (model_versions) = 'object'),
    decided_at timestamp with time zone NOT NULL DEFAULT now(),
    -- Who asked to publish it (the notice went to them). NULL only for a verdict with no actor.
    actor_user_id uuid REFERENCES auth.users (id)
);
-- #endregion

-- #region files.item_holds — files kept for preservation (T&S H1, Decision #731; ruling T5 ⚖️)
-- One row per file the known-image match held (PRODUCT_SPEC §Messaging 1.C; Decision #340, ruling T5,
-- pending counsel). The upload is never promoted and its quarantine object is never deleted, because
-- preserving it may be a legal duty: this row is what keeps it. files.fn_item_bytes_held reads it, so
-- neither the 30-day purge (files.claim_purge) nor an account erasure (org.fn_erase_files,
-- security.claim_erased_objects) takes the bytes, and the /contact sweep and Remove (00001655) skip a
-- held upload. Written only by files.hold_known_image (00001160) as the service role. RLS is on with no
-- policy (00002001) and no client role holds a grant (00002520), so no client reads a row and the
-- uploader sees the generic refusal only; the row
-- they can read says `quarantined` and nothing more. Who may open held material, for how long, and
-- the report it goes to are counsel's; HASH_MATCH_LIVE stays off until they are named. A legal hold of
-- another kind joins as another reason when one exists (Decision #564 flag (e)). Nothing updates or
-- deletes a row, and the file it names cannot be hard-deleted while it stands.
CREATE TABLE files.item_holds (
    item_id uuid PRIMARY KEY REFERENCES files.items (id),
    -- @projective/types/files FILE_HOLD_REASONS.
    reason text NOT NULL CHECK (reason IN ('known_hash_match')),
    -- The matcher that answered: its provider's name, never a hash or a byte.
    matcher text NOT NULL CHECK (matcher ~ '^[a-z0-9_]{1,40}$'),
    held_at timestamp with time zone NOT NULL DEFAULT now()
);
-- #endregion

-- #region files.storage_usage — the metered rollup
-- A materialised per-owner total, maintained by files.fn_recompute_usage (00001160) off triggers
-- on files.items and files.item_variants. It exists because the quota gate runs on the INSERT
-- path: summing size_bytes across a growing library on every upload is the kind of cost that only
-- shows up once a tenant is successful.
--
-- `bytes_used` is bigint — the honest unit for a byte total. The QUOTA it is checked against is
-- denominated in MEBIBYTES (finance.entitlement_key 'storage_megabytes'), because
-- plan_entitlements.limit_value and every resolver over it are `integer` and 25 GB in bytes
-- overflows int4. The conversion happens once, in files.fn_check_storage_quota.
CREATE TABLE files.storage_usage (
    owner_type files.owner_kind NOT NULL,
    owner_id uuid NOT NULL,
    bytes_used bigint NOT NULL DEFAULT 0,
    item_count integer NOT NULL DEFAULT 0,
    recomputed_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_type, owner_id)
);
-- #endregion
