-- =============================================================================================
-- 00000023_tables_catalogue.sql — catalogue schema tables (Category 0).
--
-- The seller's PUBLICATION layer: one row per thing a seller has listed for sale, plus the showcase,
-- taxonomy and collections the `/catalogue` console edits. A session's availability is not here: it
-- is a `scheduling.availability_presets` binding on the service blueprint (Decision #217(c)). It is the backing schema for
-- `@projective/types/catalogue`, whose Zod SSOT, deterministic fixtures and full two-page console all
-- shipped with no tables at all.
--
-- Verified absent before writing: `grep -rn "catalogue\." supabase/migrations/` returned only the
-- unrelated `analytics.event_catalogue`, a storage bucket named 'catalogue' and an OAuth scope
-- string. There was no `catalogue` schema.
--
-- ---------------------------------------------------------------------------------------------
-- THE SEAM WITH `marketplace` — WHAT LIVES WHERE, AND THE PART THAT NEEDS A HUMAN
-- ---------------------------------------------------------------------------------------------
-- A SERVICE already had a home: `marketplace.service_blueprints` owns how a service is delivered and
-- priced, and it is not duplicated here. A DIGITAL PRODUCT and an ARTICLE had none at all — grepping
-- `CREATE TABLE.*product` across every migration returns nothing, and the existing seed script says
-- so in its own header ("PRODUCTS ARE DELIBERATELY NOT SEEDED — the product entity is not fully
-- defined in the schema yet"). Both are created here.
--
-- So `catalogue.listings` POINTS AT its subject rather than restating it: `service_blueprint_id` for
-- a service, `product_id` for a product. That keeps one answer to "what does this cost" instead of a
-- marketplace row and a catalogue row that can disagree.
--
-- FLAGGED, NOT SILENTLY RESOLVED (root CLAUDE.md §8). Two placement judgements a human should confirm:
--
--   1. Products sit in `catalogue` rather than beside services in `marketplace`. The symmetry argument
--      for `marketplace.digital_products` is real. What settled it is that ONE table must own the
--      entity: `finance.basket_items.item_id` resolves a `digital_product` item kind polymorphically
--      and would otherwise have two candidate targets with nothing to say which is authoritative.
--      Either placement works; both at once does not.
--   2. An article is not sold, so `catalogue` is an imperfect fit. It is here because an article IS a
--      publishable item a profile owns, carrying the same draft/published lifecycle and appearing in
--      the same discovery corpus and profile-tab matrix as products. The alternative is a fifteenth
--      schema for one table, and `documentation/database/Schemas.md` is already out of step with the
--      real schema count (Decision #56(e)).
--
-- ---------------------------------------------------------------------------------------------
-- OWNERSHIP
-- ---------------------------------------------------------------------------------------------
-- Sellers are individuals and teams. Businesses and enterprises are buyer-side entities
-- (Decisions #9/#10/#61), so they cannot own a listing, and the shape enforces that structurally:
-- `owner_user_id` is always the accountable human and `owner_team_id` is set only when the listing
-- belongs to a team.
--
-- This is deliberately NOT the `owner_type text` + `owner_id uuid` pattern `finance.wallets` uses.
-- That pattern cannot carry a foreign key, so a dangling owner is representable. Two real FKs cost
-- one nullable column and make it unrepresentable.
-- =============================================================================================

-- #region Requests to sell (MARKETPLACE SC7, Decision #493)
-- A maker's request to sell an asset they made on a released stage, and the client's grant
-- (PRODUCT_SPEC §Digital Marketplace & IP Governance 1, 3, 5; lifecycle in PRODUCT_MANAGEMENT §3.11).
-- Only a stage whose IP mode is `exclusive_transfer` or `licensed_use` needs the client's grant;
-- `shared_ownership` already lets the maker sell, so its request is approved as it is made, with no
-- royalty, and the client is told (#493 (d)); `projective_partner` is refused. Written only by the
-- definers in 00001170 §Requests to sell; never deleted. A grant is the record, and the stage's
-- `ip_mode` is never rewritten by it (#493 (c)). Listed above products: an approved request's draft
-- product names it (`products.sale_request_id`).
CREATE TABLE catalogue.sale_requests (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL,
    stage_id uuid NOT NULL,
    -- The maker who asked, and the team that sells the asset when the stage paid a team. SET NULL on
    -- erasure: the request is a record that outlives the account.
    requested_by uuid,
    seller_team_id uuid,
    -- The stage's IP mode when asked.
    ip_mode public.ip_option_mode NOT NULL,
    -- The client party: a person, or the business that decides through a member holding
    -- `manage_projects`. Exactly one.
    client_user_id uuid,
    client_business_id uuid,
    title text NOT NULL,
    note text NOT NULL DEFAULT '',
    -- The rate the maker proposes, in basis points of the seller's net after the commission (#493 (A)):
    -- the client approves or declines it as proposed, never counters, and it is fixed at the grant.
    royalty_bp integer NOT NULL,
    -- The delivered files asked for, each by its whole-file SHA-256 (the "cryptographic link", #493 (b)):
    -- [{ "file_id", "name", "bytes", "sha256" }].
    files jsonb NOT NULL,
    -- What the client granted: some or all of `files`, by id, and the client's own words for the scope.
    granted_file_ids uuid[],
    scope_note text,
    status text NOT NULL DEFAULT 'requested',
    decided_by uuid,
    decided_at timestamptz,
    decision_note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT sale_requests_pkey PRIMARY KEY (id),
    CONSTRAINT sale_requests_project_fkey FOREIGN KEY (project_id) REFERENCES projects.projects(id) ON DELETE RESTRICT,
    CONSTRAINT sale_requests_stage_fkey FOREIGN KEY (stage_id) REFERENCES projects.project_stages(id) ON DELETE RESTRICT,
    CONSTRAINT sale_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES org.users_public(user_id) ON DELETE SET NULL,
    CONSTRAINT sale_requests_seller_team_fkey FOREIGN KEY (seller_team_id) REFERENCES org.teams(id) ON DELETE SET NULL,
    CONSTRAINT sale_requests_client_user_fkey FOREIGN KEY (client_user_id) REFERENCES org.users_public(user_id) ON DELETE SET NULL,
    CONSTRAINT sale_requests_client_business_fkey FOREIGN KEY (client_business_id) REFERENCES org.business_profiles(id) ON DELETE SET NULL,
    CONSTRAINT sale_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES org.users_public(user_id) ON DELETE SET NULL,
    CONSTRAINT ck_sale_requests_status CHECK (status IN ('requested', 'approved', 'declined', 'withdrawn')),
    CONSTRAINT ck_sale_requests_ip_mode CHECK (ip_mode IN ('exclusive_transfer', 'licensed_use', 'shared_ownership')),
    CONSTRAINT ck_sale_requests_title CHECK (char_length(title) BETWEEN 1 AND 200),
    CONSTRAINT ck_sale_requests_note CHECK (char_length(note) <= 2000 AND char_length(COALESCE(decision_note, '')) <= 2000
                                            AND char_length(COALESCE(scope_note, '')) <= 2000),
    -- 0–50 % of the seller's net (#493 (A)); a shared-ownership asset carries none (#493 (d)).
    CONSTRAINT ck_sale_requests_royalty CHECK (royalty_bp BETWEEN 0 AND 5000
                                               AND (ip_mode <> 'shared_ownership' OR royalty_bp = 0)),
    CONSTRAINT ck_sale_requests_files CHECK (jsonb_typeof(files) = 'array' AND jsonb_array_length(files) BETWEEN 1 AND 24),
    CONSTRAINT ck_sale_requests_client CHECK (num_nonnulls(client_user_id, client_business_id) <= 1),
    CONSTRAINT ck_sale_requests_decided CHECK ((status IN ('approved', 'declined')) = (decided_at IS NOT NULL)),
    CONSTRAINT ck_sale_requests_granted CHECK (
        (status = 'approved') = (granted_file_ids IS NOT NULL)
        AND (granted_file_ids IS NULL OR cardinality(granted_file_ids) >= 1)
    )
);
-- #endregion

-- #region Products
-- The digital product entity. Referenced by the discovery corpus (`ProductItemSchema`), the
-- `/view/[id]` product template (`ProductViewSchema` — format, file manifest, spec ledger,
-- compatibility matrix, licence permissions) and the seller console.
CREATE TABLE catalogue.products (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL,
    owner_team_id uuid,
    -- The approved request to sell this product was minted from (MARKETPLACE SC7, Decision #493): its
    -- provenance (the project, the stage, the granted files' hashes) and the client's royalty. NULL on
    -- a product made from scratch. Set only by catalogue.fn_mint_sale_product; a duplicate keeps it, so
    -- a copy carries the same royalty and the same granted-files rule.
    sale_request_id uuid,

    -- The product's public address — `/view/prd-…` — on the same contract as every other slug:
    -- opaque, derived from nothing, minted by `security.fn_slug_guard('prd')` when an insert supplies
    -- none, and refused on any later update. A product is renamed to reposition it far more often than
    -- a project is, which is exactly the edit a title-derived address would not survive.
    --
    -- NOT NULL with NO DEFAULT: the trigger fills it before the NOT NULL is checked, and a DEFAULT
    -- would be a second minter to keep in step with the first (`slug.contract.test.ts`).
    slug text NOT NULL,

    title text NOT NULL,
    -- Rich body plus the flattened text used for search and card blurbs, mirroring the
    -- description/description_text pairing every other publishable table in this database uses.
    description jsonb NOT NULL DEFAULT '{}'::jsonb,
    description_text text NOT NULL DEFAULT ''::text,

    format catalogue.product_format NOT NULL DEFAULT 'download'::catalogue.product_format,
    category text NOT NULL DEFAULT ''::text,

    -- Money as integer minor units plus its ISO-4217 currency, the platform-wide pairing. Never a
    -- float, and never the pre-formatted string the discovery fixtures carry: parsing a localised
    -- currency string back into a number is how "$1,800" becomes 1.8.
    price_cents bigint NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),

    -- Licence terms the /view product template renders as its permission ledger (Decision #217(i)).
    licence catalogue.product_licence NOT NULL DEFAULT 'personal'::catalogue.product_licence,
    attribution_required boolean NOT NULL DEFAULT false,
    -- Deliverable manifest, the seller's DRAFT: [{ name, label, extension, bytes, fileId? }]
    -- (`AttachmentRefSchema`, at most 24). jsonb rather than a child table because it is authored by
    -- the seller as one document, read back whole, and never queried by member. An entry with a
    -- `fileId` delivers that library file; publishing freezes those into catalogue.product_versions.
    file_manifest jsonb NOT NULL DEFAULT '[]'::jsonb,
    compatibility jsonb NOT NULL DEFAULT '[]'::jsonb,
    -- The specification ledger the /view product template prints (`ProductSpecSchema`): an ordered
    -- [{ label, value }] the seller declares — dimensions, sample rate, poly count, frame rate. A
    -- product is bought sight-unseen, so these rows ARE the offer; they are stored as the seller wrote
    -- them rather than derived, because a ledger re-derived from the category would state facts about
    -- the file that nobody measured.
    specs jsonb NOT NULL DEFAULT '[]'::jsonb,

    -- Masonry cell weight (1 short .. 3 tall), carried from ProductItemSchema.span. Presentation, but
    -- SELLER-AUTHORED presentation, so it belongs on the row rather than being re-derived per render
    -- where two surfaces could disagree about how tall the same card is.
    span smallint NOT NULL DEFAULT 1 CHECK (span BETWEEN 1 AND 3),

    rating_average numeric(3,2) NOT NULL DEFAULT 0.0 CHECK (rating_average >= 0 AND rating_average <= 5),
    rating_count integer NOT NULL DEFAULT 0 CHECK (rating_count >= 0),

    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT products_pkey PRIMARY KEY (id),
    CONSTRAINT products_slug_key UNIQUE (slug),
    -- The exact shape `security.mint_slug('prd')` produces, and nothing else.
    CONSTRAINT ck_products_slug_shape CHECK (slug ~ '^prd-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
    CONSTRAINT ck_products_specs_shape CHECK (
        jsonb_typeof(specs) = 'array' AND jsonb_array_length(specs) <= 24
    ),
    CONSTRAINT products_owner_user_fkey FOREIGN KEY (owner_user_id) REFERENCES org.users_public(user_id) ON DELETE CASCADE,
    CONSTRAINT products_owner_team_fkey FOREIGN KEY (owner_team_id) REFERENCES org.teams(id) ON DELETE SET NULL,
    CONSTRAINT products_sale_request_fkey FOREIGN KEY (sale_request_id) REFERENCES catalogue.sale_requests(id) ON DELETE RESTRICT
);
-- #endregion

-- #region Articles
-- Editorial content owned by a profile. Backs the discovery corpus `ArticleItemSchema` and the
-- `/view/[id]` article template (rich block body, derived table of contents, media assets, comments).
CREATE TABLE catalogue.articles (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL,
    owner_team_id uuid,

    -- The article's public address — `/view/art-…` — minted by `security.fn_slug_guard('art')` and
    -- permanent. It used to be free text (the seed wrote the discovery corpus id into it), which made a
    -- title-shaped address storable and therefore renameable in practice; the CHECK below refuses any
    -- shape the minter does not produce.
    slug text NOT NULL,
    title text NOT NULL,
    topic text NOT NULL DEFAULT ''::text,
    summary text NOT NULL DEFAULT ''::text,
    -- The ordered ArticleBlock[] the article view renders (headings, prose, lists, quotes, embeds).
    body jsonb NOT NULL DEFAULT '[]'::jsonb,
    body_text text NOT NULL DEFAULT ''::text,
    cover_file_id uuid,

    -- Stored rather than derived at read time: it is printed on every card in a feed, and recomputing
    -- it per row per request to render one label is work the write path can do once.
    read_minutes integer NOT NULL DEFAULT 1 CHECK (read_minutes > 0),

    status catalogue.listing_status NOT NULL DEFAULT 'draft'::catalogue.listing_status,
    published_at timestamptz,

    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT articles_pkey PRIMARY KEY (id),
    CONSTRAINT articles_slug_key UNIQUE (slug),
    -- The exact shape `security.mint_slug('art')` produces, and nothing else.
    CONSTRAINT ck_articles_slug_shape CHECK (slug ~ '^art-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
    CONSTRAINT articles_owner_user_fkey FOREIGN KEY (owner_user_id) REFERENCES org.users_public(user_id) ON DELETE CASCADE,
    CONSTRAINT articles_owner_team_fkey FOREIGN KEY (owner_team_id) REFERENCES org.teams(id) ON DELETE SET NULL,
    CONSTRAINT articles_cover_fkey FOREIGN KEY (cover_file_id) REFERENCES files.items(id) ON DELETE SET NULL,
    -- A published article must carry its publication instant, so a row cannot claim to be live while
    -- being unable to say since when.
    CONSTRAINT articles_published_at_check CHECK (
        status <> 'published'::catalogue.listing_status OR published_at IS NOT NULL
    )
);
-- #endregion

-- #region Listings
CREATE TABLE catalogue.listings (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL,
    owner_team_id uuid,

    kind catalogue.listing_kind NOT NULL,
    status catalogue.listing_status NOT NULL DEFAULT 'draft'::catalogue.listing_status,

    -- Exactly one subject, matching `kind`. The CHECK below makes the mismatched combinations
    -- unrepresentable rather than merely discouraged — a service listing carrying a product id is not
    -- a state any code should have to defend against.
    service_blueprint_id uuid,
    product_id uuid,

    title text NOT NULL,
    description jsonb NOT NULL DEFAULT '{}'::jsonb,
    description_text text NOT NULL DEFAULT ''::text,
    category text NOT NULL DEFAULT ''::text,
    -- Turnaround / delivery label ("5-day delivery", "60-minute session").
    delivery_label text NOT NULL DEFAULT ''::text,

    -- Search presentation (Decision #217). NULL means the card falls back to the title and the
    -- description; the lengths are what a search result shows before it truncates.
    seo_title varchar(70),
    seo_description varchar(160),
    -- The CREATE category the listing counts towards in the seller's Standing; NULL until chosen.
    create_category org.create_category,

    -- Pricing config, mirroring @projective/types/catalogue ListingPricingSchema field for field.
    -- `amount_cents` is the fixed engagement fee; `ticket_price_cents` the per-ticket standard for a
    -- Pipeline (the card renders a 0.5x-2.0x range around it); `session_price_cents` the per-slot fee.
    --
    -- The three optional ones are nullable rather than NOT NULL DEFAULT 0 because "not priced" and
    -- "priced at zero" are different claims, and a default of 0 would erase that difference on every
    -- draft — turning a seller who has not finished pricing into one offering free work.
    amount_cents bigint NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
    ticket_price_cents bigint CHECK (ticket_price_cents IS NULL OR ticket_price_cents >= 0),
    session_price_cents bigint CHECK (session_price_cents IS NULL OR session_price_cents >= 0),
    seats_per_session integer CHECK (seats_per_session IS NULL OR (seats_per_session BETWEEN 1 AND 500)),
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),

    -- Revision policy. NULL free_revisions means the seller declared nothing and the corpus default
    -- applies; 0 is the distinct claim that no rounds are included.
    free_revisions integer CHECK (free_revisions IS NULL OR (free_revisions BETWEEN 0 AND 99)),
    extra_revision_price_cents bigint CHECK (extra_revision_price_cents IS NULL OR extra_revision_price_cents >= 0),

    promoted boolean NOT NULL DEFAULT false,

    -- Denormalised console metrics. Read on every row of the console grid and never joined against,
    -- so they live on the row rather than in a metrics table nothing else would use.
    view_count integer NOT NULL DEFAULT 0 CHECK (view_count >= 0),
    order_count integer NOT NULL DEFAULT 0 CHECK (order_count >= 0),
    rating_average numeric(3,2) NOT NULL DEFAULT 0.0 CHECK (rating_average >= 0 AND rating_average <= 5),
    rating_count integer NOT NULL DEFAULT 0 CHECK (rating_count >= 0),

    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    -- The takedown hold (MARKETPLACE SC8, Decision #496 (B)): an operator took the listing down on a
    -- copyright claim (ops.take_down_listing, 00001665), so it is off sale until an operator lifts the
    -- hold (ops.lift_listing_takedown, or dismissing the claim). Who set it, when, the reason the seller
    -- is shown, and the report it answers. No new status: the listing is paused, and the CHECK below
    -- keeps every write path, a definer's included, from publishing it while held. Only the operator
    -- doors write these (trg_listings_derived, 00001895).
    takedown_at timestamptz,
    takedown_by uuid,
    takedown_reason text,
    takedown_report_id uuid,

    CONSTRAINT listings_pkey PRIMARY KEY (id),
    CONSTRAINT listings_owner_user_fkey FOREIGN KEY (owner_user_id) REFERENCES org.users_public(user_id) ON DELETE CASCADE,
    CONSTRAINT listings_owner_team_fkey FOREIGN KEY (owner_team_id) REFERENCES org.teams(id) ON DELETE SET NULL,
    CONSTRAINT listings_blueprint_fkey FOREIGN KEY (service_blueprint_id) REFERENCES marketplace.service_blueprints(id) ON DELETE CASCADE,
    CONSTRAINT listings_product_fkey FOREIGN KEY (product_id) REFERENCES catalogue.products(id) ON DELETE CASCADE,
    CONSTRAINT listings_subject_matches_kind CHECK (
        (kind = 'service'::catalogue.listing_kind AND service_blueprint_id IS NOT NULL AND product_id IS NULL)
        OR (kind = 'product'::catalogue.listing_kind AND product_id IS NOT NULL AND service_blueprint_id IS NULL)
    ),
    -- A published listing must carry its publication instant. Pairing a status with its timestamp in a
    -- CHECK is the guard `projects.projects` already uses for `archived_at`, and it stops a row that
    -- claims to be live while being unable to say since when.
    CONSTRAINT listings_published_at_check CHECK (
        status <> 'published'::catalogue.listing_status OR published_at IS NOT NULL
    ),
    -- The operator is kept for the record and forgotten with their account; the report likewise.
    CONSTRAINT listings_takedown_by_fkey FOREIGN KEY (takedown_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT listings_takedown_report_fkey FOREIGN KEY (takedown_report_id) REFERENCES ops.reports(id) ON DELETE SET NULL,
    -- A hold is a time and a reason together; with no hold there is nothing else.
    CONSTRAINT listings_takedown_check CHECK (
        (takedown_at IS NULL) = (takedown_reason IS NULL)
        AND (takedown_at IS NOT NULL OR (takedown_by IS NULL AND takedown_report_id IS NULL))
        AND (takedown_reason IS NULL OR length(btrim(takedown_reason)) BETWEEN 1 AND 2000)
    ),
    -- A held listing is never on sale (Decision #496 (B)).
    CONSTRAINT listings_takedown_off_sale CHECK (
        takedown_at IS NULL OR status <> 'published'::catalogue.listing_status
    )
);
-- #endregion

-- #region Listing media and taxonomy
-- The six-slot showcase (Decision #217(e)). Slot 1 is the cover: always an image, and mirrored onto
-- `service_blueprints.cover_file_id` by `catalogue.apply_listing_media`, so the card, the hero and the
-- booking surfaces show the same picture. Slots 2–6 may hold video. Every slot is a managed file, never
-- a URL, so quarantine, MIME sniffing and renditions apply to everything a buyer sees.
CREATE TABLE catalogue.listing_media (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    listing_id uuid NOT NULL,
    file_id uuid NOT NULL,
    kind text NOT NULL DEFAULT 'image'::text CHECK (kind IN ('image', 'video')),
    -- The showcase cut the card and hero render. NULL until one is cut; readers then use `file_id`.
    rendition_file_id uuid,
    -- A video slot's still frame. NULL for an image.
    poster_file_id uuid,
    alt_text text NOT NULL DEFAULT ''::text CHECK (char_length(alt_text) <= 200),
    position smallint NOT NULL CHECK (position BETWEEN 1 AND 6),
    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT listing_media_pkey PRIMARY KEY (id),
    CONSTRAINT listing_media_listing_fkey FOREIGN KEY (listing_id) REFERENCES catalogue.listings(id) ON DELETE CASCADE,
    CONSTRAINT listing_media_file_fkey FOREIGN KEY (file_id) REFERENCES files.items(id) ON DELETE CASCADE,
    CONSTRAINT listing_media_rendition_fkey FOREIGN KEY (rendition_file_id) REFERENCES files.items(id) ON DELETE SET NULL,
    CONSTRAINT listing_media_poster_fkey FOREIGN KEY (poster_file_id) REFERENCES files.items(id) ON DELETE SET NULL,
    CONSTRAINT ck_listing_media_cover_is_image CHECK (position <> 1 OR kind = 'image'),
    -- DEFERRABLE because reordering a gallery swaps positions within one transaction, and a
    -- non-deferrable unique index would reject the intermediate state of every swap.
    CONSTRAINT uq_listing_media_position UNIQUE (listing_id, position) DEFERRABLE INITIALLY DEFERRED
);

-- Skills as a join to the controlled `org.skills` vocabulary, so a listing's skills are the same
-- entities discovery filters and matches on.
CREATE TABLE catalogue.listing_skills (
    listing_id uuid NOT NULL,
    skill_id uuid NOT NULL,
    CONSTRAINT listing_skills_pkey PRIMARY KEY (listing_id, skill_id),
    CONSTRAINT listing_skills_listing_fkey FOREIGN KEY (listing_id) REFERENCES catalogue.listings(id) ON DELETE CASCADE,
    CONSTRAINT listing_skills_skill_fkey FOREIGN KEY (skill_id) REFERENCES org.skills(id) ON DELETE CASCADE
);

-- Free-text keywords. Deliberately NOT folded into listing_skills: a skill is a controlled term the
-- marketplace matches supply to demand on, a tag is whatever the seller typed. One table for both
-- would let an arbitrary string enter the matching vocabulary. At most 10 per listing
-- (`catalogue.trg_listing_tags_max`, Decision #217(f)); they feed the search fts at weight B.
CREATE TABLE catalogue.listing_tags (
    listing_id uuid NOT NULL,
    tag text NOT NULL CHECK (char_length(tag) BETWEEN 1 AND 40),
    CONSTRAINT listing_tags_pkey PRIMARY KEY (listing_id, tag),
    CONSTRAINT listing_tags_listing_fkey FOREIGN KEY (listing_id) REFERENCES catalogue.listings(id) ON DELETE CASCADE
);

-- #endregion

-- #region Collections
CREATE TABLE catalogue.collections (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL,
    owner_team_id uuid,
    name text NOT NULL,
    slug text NOT NULL,
    description_text text NOT NULL DEFAULT ''::text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT collections_pkey PRIMARY KEY (id),
    CONSTRAINT collections_owner_user_fkey FOREIGN KEY (owner_user_id) REFERENCES org.users_public(user_id) ON DELETE CASCADE,
    CONSTRAINT collections_owner_team_fkey FOREIGN KEY (owner_team_id) REFERENCES org.teams(id) ON DELETE SET NULL,
    -- Slugs are unique per seller, not globally: two sellers may both have a "Starter kits".
    CONSTRAINT uq_collection_owner_slug UNIQUE (owner_user_id, slug)
);

CREATE TABLE catalogue.collection_listings (
    collection_id uuid NOT NULL,
    listing_id uuid NOT NULL,
    position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
    CONSTRAINT collection_listings_pkey PRIMARY KEY (collection_id, listing_id),
    CONSTRAINT collection_listings_collection_fkey FOREIGN KEY (collection_id) REFERENCES catalogue.collections(id) ON DELETE CASCADE,
    CONSTRAINT collection_listings_listing_fkey FOREIGN KEY (listing_id) REFERENCES catalogue.listings(id) ON DELETE CASCADE
);
-- #endregion

-- #region Product versions and entitlements (Decision #488, ASSET_DELIVERY_ARCHITECTURE.md §10)
-- What a buyer receives is never the seller's working copy. `products.file_manifest` stays the
-- listing's editable draft (what the view page prints); publishing FREEZES it into a numbered
-- version (catalogue.fn_freeze_product_version), and the service copies each file's bytes into the
-- private, policy-less `originals` bucket (ruling A6). A seller who renames, replaces or deletes a
-- library file therefore cannot change what a buyer already paid for.
--
-- `manifest` is [{ fileId, name, label, extension, bytes, mime }] in the seller's order, at most 24
-- (the editor's ceiling), only the entries that name a library file. It carries no storage address:
-- a file's place in `originals` is derived (`originals/{product_id}/{version_id}/{fileId}`), so a
-- holder may read the row without learning where anything is stored (invariant 2). `ready_at` is
-- NULL until every file has been copied (catalogue.mark_product_version_ready); until then the
-- download route answers 503 with Retry-After rather than a broken file.
CREATE TABLE catalogue.product_versions (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    product_id uuid NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    manifest jsonb NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    ready_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT product_versions_pkey PRIMARY KEY (id),
    CONSTRAINT product_versions_number_key UNIQUE (product_id, version),
    CONSTRAINT product_versions_product_fkey FOREIGN KEY (product_id) REFERENCES catalogue.products(id) ON DELETE CASCADE,
    CONSTRAINT ck_product_versions_manifest CHECK (
        jsonb_typeof(manifest) = 'array' AND jsonb_array_length(manifest) BETWEEN 1 AND 24
    )
);

-- One row per bought product line: the licence the buyer holds and the version it delivers. Written
-- by finance.place_wallet_order in the same transaction as its order line (every purchase reaches it;
-- place_on_account_order pays through it), held by the order's owner — the person, or the team,
-- business or enterprise that bought. No client writes it.
--
--   * `slug` — the `ent-…` address `/api/downloads/[entitlement]/[fileId]` names (Decision #88),
--     minted by security.fn_slug_guard('ent').
--   * `version_id` — the version this purchase delivers, the newest frozen when it was bought. NULL
--     when the seller attached no file; SET NULL with the product, because a receipt outlives it
--     (ruling A11).
--   * `updates_until` — reserved for the later-versions rule (ASSET §10). Phase 0 serves exactly
--     `version_id`, never reads this column and always writes NULL.
--   * `delivery_terms_accepted_at` — when the buyer accepted, before Pay, that a file counts as
--     downloaded once it has been delivered in full (ruling A8). NULL when the line had no file or the
--     buyer paid without the acknowledgement; the refund rule never treats such a line as downloaded.
--   * `first_delivered_at` — the first response that streamed a whole file of the line to its last
--     byte (catalogue.fn_record_delivery). The A8 fact; each delivery is also a files.download_events
--     row (`via = 'purchase'`).
CREATE TABLE catalogue.entitlements (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    -- NOT NULL with NO DEFAULT: the slug trigger fills it before the NOT NULL is checked.
    slug text NOT NULL,
    order_line_id uuid NOT NULL,
    product_id uuid,
    version_id uuid,
    holder_type files.owner_kind NOT NULL,
    holder_id uuid NOT NULL,
    licence catalogue.product_licence NOT NULL,
    seats integer NOT NULL DEFAULT 1 CHECK (seats BETWEEN 1 AND 999),
    updates_until timestamptz,
    status catalogue.entitlement_status NOT NULL DEFAULT 'active'::catalogue.entitlement_status,
    delivery_terms_accepted_at timestamptz,
    first_delivered_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT entitlements_pkey PRIMARY KEY (id),
    CONSTRAINT entitlements_slug_key UNIQUE (slug),
    CONSTRAINT entitlements_order_line_key UNIQUE (order_line_id),
    -- The exact shape `security.mint_slug('ent')` produces, and nothing else.
    CONSTRAINT ck_entitlements_slug_shape CHECK (slug ~ '^ent-[23456789abcdefghjkmnopqrstuvwxyz]{10}$'),
    CONSTRAINT entitlements_order_line_fkey FOREIGN KEY (order_line_id) REFERENCES finance.order_lines(id),
    CONSTRAINT entitlements_product_fkey FOREIGN KEY (product_id) REFERENCES catalogue.products(id) ON DELETE SET NULL,
    CONSTRAINT entitlements_version_fkey FOREIGN KEY (version_id) REFERENCES catalogue.product_versions(id) ON DELETE SET NULL
);

-- A registry and licence token (MARKETPLACE SC9 phase 6, Decision #656; ASSET_DELIVERY_ARCHITECTURE.md
-- §9.3): a `pjt_` secret scoped to ONE source-code purchase, which authenticates the private npm
-- registry (`/api/registry/`) and the licence gateway (`/api/licences/verify`). The secret is shown
-- once and stored as its SHA-256 only, the guest-link rule (Decision #391), so a copy of this table
-- installs nothing. A token lives until it is revoked: `revoked_at` is the revocation and the row
-- stays (nothing is hard-deleted), and a refunded or withdrawn purchase silences every token it has.
-- At most ten are live per purchase (catalogue.create_licence_token). `last_used_at` is stamped by
-- the resolver, at most every five minutes, so the holder can tell which machine still uses one.
CREATE TABLE catalogue.licence_tokens (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    entitlement_id uuid NOT NULL,
    label text NOT NULL DEFAULT ''::text,
    token_hash bytea NOT NULL,
    last_used_at timestamptz,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT licence_tokens_pkey PRIMARY KEY (id),
    CONSTRAINT licence_tokens_token_hash_key UNIQUE (token_hash),
    CONSTRAINT ck_licence_tokens_label CHECK (char_length(label) <= 80),
    CONSTRAINT ck_licence_tokens_token_hash CHECK (octet_length(token_hash) = 32),
    CONSTRAINT licence_tokens_entitlement_fkey FOREIGN KEY (entitlement_id) REFERENCES catalogue.entitlements(id) ON DELETE CASCADE
);

-- A library file's check as a sale original (MARKETPLACE SC9 phase 2, Decision #658;
-- ASSET_DELIVERY_ARCHITECTURE.md §8.2, §8.3): the catalogue service's verdict on one file's bytes (its
-- `files.items.content_hash`) against the sale-original whitelist, the archive rules and the malware
-- scan, made when the file is attached to a product and again before it is published.
-- catalogue.fn_freeze_product_version delivers only files with an admitted check of their current bytes,
-- so a direct call to the publish door meets the same refusal. Service role only (00002520): a seller
-- never writes their own verdict. A refusal is kept too, so the editor can say why without checking
-- the same bytes again; `policy` names the whitelist revision that decided it.
CREATE TABLE catalogue.sale_original_checks (
    file_id uuid NOT NULL,
    content_hash text NOT NULL,
    admitted boolean NOT NULL,
    format text NOT NULL DEFAULT ''::text,
    reason text,
    scan jsonb NOT NULL DEFAULT '{}'::jsonb,
    policy text NOT NULL,
    checked_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT sale_original_checks_pkey PRIMARY KEY (file_id, content_hash),
    CONSTRAINT ck_sale_original_checks_reason CHECK (admitted OR reason IS NOT NULL),
    CONSTRAINT ck_sale_original_checks_reason_length CHECK (reason IS NULL OR char_length(reason) <= 300),
    CONSTRAINT ck_sale_original_checks_format CHECK (char_length(format) <= 40),
    CONSTRAINT sale_original_checks_file_fkey FOREIGN KEY (file_id) REFERENCES files.items(id) ON DELETE CASCADE
);

-- What a session plan's files deliver (MARKETPLACE SC12, Decision #638 (1)): the files attached to a
-- session listing's plan entries (`marketplace.service_blueprints.session_plan[k].attachments`) are the
-- seller's draft; publishing FREEZES them into a numbered version (catalogue.fn_freeze_session_plan_version)
-- and the service copies each file into `originals` as it does a product's (ruling A6, extended). A
-- booking reads the version newest when its seat was confirmed, so a later edit, archive or delete in
-- the seller's library never changes what a paying buyer gets, and a re-publish reaches new bookings only.
--
-- `manifest` is [{ fileId, name, extension, bytes, mime, position, revealPolicy }]: `position` is the
-- plan entry (0 is session 1), `revealPolicy` one of on_booking · at_session_start · on_session_complete ·
-- manual (`SessionFileRevealPolicy`). Unlike a product's, a version may be EMPTY: a seller who removes
-- every file and re-publishes writes one, so later bookings receive nothing. A file's place in
-- `originals` is derived (`originals/sessions/{blueprint_id}/{version_id}/{fileId}`), never stored.
-- `ready_at` is NULL until every file has been copied (catalogue.mark_session_plan_version_ready).
CREATE TABLE catalogue.session_plan_versions (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    blueprint_id uuid NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    manifest jsonb NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    ready_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT session_plan_versions_pkey PRIMARY KEY (id),
    CONSTRAINT session_plan_versions_number_key UNIQUE (blueprint_id, version),
    CONSTRAINT session_plan_versions_blueprint_fkey FOREIGN KEY (blueprint_id) REFERENCES marketplace.service_blueprints(id) ON DELETE CASCADE,
    -- 52 sessions × 8 files (`SESSION_PLAN_MAX`, `SESSION_ATTACHMENTS_MAX`).
    CONSTRAINT ck_session_plan_versions_manifest CHECK (
        jsonb_typeof(manifest) = 'array' AND jsonb_array_length(manifest) <= 416
    )
);
-- #endregion
