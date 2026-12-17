# catalogue: Tables

The seller's **publication layer**: one row per thing a seller has listed for sale, plus the
showcase, taxonomy and collections the `/catalogue` console edits. A session's availability is not
here: it is a scheduling preset bound on the service blueprint
(`service_blueprints.availability_preset_id`, Decision #217(c)). Migration
[`00000023_tables_catalogue.sql`](../../../supabase/migrations/00000023_tables_catalogue.sql).

This is also what the discovery surfaces read LIVE — `/explore`, `/view/[id]` and the landing page
load the published catalogue through `packages/backend/services/explore/live-catalog.ts` with the
anon client, so every column below that a card or a view page prints is read straight from here.

## The seam with `marketplace`

A service already had a home: `marketplace.service_blueprints` owns how a service is delivered and
priced, and it is not duplicated here. A digital product and an article had none, so both are
created here. `catalogue.listings` POINTS AT its subject — `service_blueprint_id` for a service,
`product_id` for a product — rather than restating it, which keeps one answer to "what does this
cost".

Sellers are individuals and teams (businesses and enterprises are buyer-side, Decisions
#9/#10/#61). Every table carries `owner_user_id` (the accountable human, FK → `org.users_public`)
and a nullable `owner_team_id` (FK → `org.teams`), never an untyped `owner_type` + `owner_id` pair
that could not carry a foreign key.

## `catalogue.products`

| Column                           | Type                     | Notes                                                                                             |
| :------------------------------- | :----------------------- | :------------------------------------------------------------------------------------------------ |
| `id`                             | uuid PK                  |                                                                                                   |
| `owner_user_id` / `owner_team_id` | uuid                    | See above.                                                                                        |
| `sale_request_id`                | uuid NULL → `catalogue.sale_requests` RESTRICT | The approved request to sell it was minted from (MARKETPLACE SC7): its provenance and the client's royalty. Set only by `catalogue.fn_mint_sale_product`; a duplicate keeps it. NULL on a product made from scratch. |
| `slug`                           | text UNIQUE NOT NULL     | **The public address** `/view/prd-…` — `prd-` + 10 symbols, minted by `security.fn_slug_guard('prd')`, permanent (`ck_products_slug_shape`). |
| `title`                          | text NOT NULL            |                                                                                                   |
| `description` / `description_text` | jsonb / text           | Rich body + its flattened text (search, card blurbs).                                             |
| `format`                         | `catalogue.product_format` | `download` · `template` · `preset` · `font` · `course` · `ebook` · `source_code` · `bundle`.    |
| `category`                       | text                     |                                                                                                   |
| `price_cents` / `currency`       | bigint / text            | Integer minor units + ISO-4217, never a formatted string. No currency default: the listing door writes it; `trg_products_settlement_currency` refuses one outside `settlement_currencies` (22023, FINANCE DB9). |
| `licence`                        | `catalogue.product_licence` NOT NULL DEFAULT `personal` | `personal` · `commercial` · `extended` (Decision #217(i); the retired free-text `standard` became `personal`). The permission ledger the view page prints is platform policy (`licenceTerms` in `@projective/types/explore`), not seller text. |
| `attribution_required`           | boolean                  |                                                                                                   |
| `file_manifest`                  | jsonb                    | `[{ name, label, extension, bytes, fileId? }]` (`ProductManifestEntrySchema`; the workspace's `AttachmentRefSchema` adds `fileId`). `save_listing` refuses more than 24 entries and a `fileId` that is not the seller's file. The seller's **draft**: publishing freezes the entries that name a library file into `catalogue.product_versions` (below, Decision #488), and a buyer receives the frozen version, never this column. |
| `compatibility`                  | jsonb                    | `[{ label, supported }]` (`StoredProductCompatSchema`).                                           |
| `specs`                          | jsonb                    | The seller-declared specification ledger, `[{ label, value }]` (`StoredProductSpecSchema`). `ck_products_specs_shape`: an array of ≤ 24. Stored as written, never derived from the category. |
| `span`                           | smallint 1–3             | Masonry cell weight, seller-authored presentation.                                                |
| `rating_average` / `rating_count` | numeric / integer       | **Derived** — recomputed from `reviews.entity_reviews` by `reviews.recalculate_entity_rating`, and guarded against client writes (`trg_products_derived`, see [../security/Functions.md](../security/Functions.md)). |

A product has no status of its own: it is public exactly when a PUBLISHED listing offers it.

**No contact or payment details in public copy (Decision #147).** `catalogue.products.title` /
`description` / `specs` and `catalogue.listings.title` / `description` are permanently outside the
Projective Unlock (`PRODUCT_SPEC.md` §Messaging 1.B): no email, phone, messaging or off-platform
payment link, `$cashtag`, or bank/card detail. Refused at the database on every write, never masked
(`trg_listings_public_copy`, `trg_products_public_copy`, `trg_articles_public_copy`, `00001895`; T&S
P2a, Decision #634): `22023` naming the column, which the catalogue write service answers as a `422`
on that field. Held: listings `title`, `description`, `description_text`, `seo_title`,
`seo_description`, `delivery_label`; products `title`, `description`, `description_text`, `specs`,
`compatibility`, `file_manifest`; articles `title`, `topic`, `summary`, `body`, `body_text` (#622
(A)). A rich `description` is read as it is shown (tags stripped, character references decoded), and
every link address in it on its own.

## `catalogue.articles`

| Column             | Type                        | Notes                                                                                         |
| :----------------- | :-------------------------- | :-------------------------------------------------------------------------------------------- |
| `slug`             | text UNIQUE NOT NULL        | `/view/art-…`, minted by `security.fn_slug_guard('art')`, permanent (`ck_articles_slug_shape`). |
| `title` / `topic` / `summary` | text             |                                                                                               |
| `body`             | jsonb                       | The ordered block list the article view renders (`StoredArticleBlockSchema`). An image block stores `{ bucket, path }` of a storage object — never an external URL. |
| `body_text`        | text                        | Flattened body for search.                                                                    |
| `cover_file_id`    | uuid → `files.items`        |                                                                                               |
| `read_minutes`     | integer > 0                 | Stored once at write time.                                                                    |
| `status` / `published_at` | `catalogue.listing_status` / timestamptz | `articles_published_at_check`: published ⇒ `published_at` set.                   |

## `catalogue.listings`

One row per listed service or product. `listings_subject_matches_kind` makes a service listing
carrying a product id (or neither) unrepresentable.

**Row schema:** `CatalogueListingRowSchema` (`@projective/types/catalogue`, `rows.ts`), every column
keyed by its own name, with each column's CHECK and `kind` / `status` / `create_category` from their
Zod enums. The seller console selects exactly its keys and parses each row once, at
`parseListingRow` (`packages/backend/services/catalogue/live-catalogue.ts`). Discovery reads
`DiscoveryListingRowSchema` and the console's Analytics and Clients scope reads
`ScopedListingRowSchema`, both picks of it, each selecting its own keys and parsing at its own read
(`listing-rows.ts`): discovery drops a row its schema refuses, with a warning, so one seller's row
never takes the storefront down; the console throws. `catalogue-tables.contract.test.ts` fails on a
column without a key (or a key without a column), on a reader selecting a column the table lacks, on
an enum out of step with its Postgres type, and on a derived column missing from
`LISTING_DERIVED_COLUMNS`. The two cross-column CHECKs stay the database's (MARKETPLACE SC1, PRD-I3,
#501).

| Column                                         | Notes                                                                              |
| :--------------------------------------------- | :--------------------------------------------------------------------------------- |
| `kind`                                         | `catalogue.listing_kind`: `product` · `service`.                                   |
| `status` / `published_at`                      | `catalogue.listing_status`: `draft` · `published` · `paused` · `archived`. Published ⇒ `published_at` set. Archiving is a status; the only hard delete is `catalogue.delete_listing`, for a listing no buyer has engaged with (Decision #221). |
| `service_blueprint_id` / `product_id`          | Exactly one, matching `kind`.                                                      |
| `title`, `description(_text)`, `category`, `delivery_label` |                                                                       |
| `seo_title` varchar(70), `seo_description` varchar(160) | Search-result overrides (Decision #217). NULL falls back to the title and description. |
| `create_category`                              | `org.create_category`, NULL until chosen: the CREATE category the listing counts towards in the seller's Standing. |
| `amount_cents`, `ticket_price_cents`, `session_price_cents`, `seats_per_session`, `currency` | Pricing config. The optional three are NULL for "not priced", never 0. `currency` has no default: `catalogue.create_listing` writes the caller's, else its owner's (`org.fn_entity_currency`), and `trg_listings_settlement_currency` refuses one outside `settlement_currencies` (22023, ruling M5 (a), #423 (B), FINANCE DB9). |
| `free_revisions`, `extra_revision_price_cents` | NULL = undeclared; 0 is a stated offer. An extra price of 0 is the editor's **Unlimited revisions**; a positive one is at most half the price it revises, held by `save_listing` (Decision #525). |
| `promoted`                                     | A console hint, set when a promotion starts to show (`marketplace.fn_admit_promotions`) and cleared by a stop or the hourly scan (Decisions #454, #770). The flag alone buys nothing and no reader trusts it: the console's "Promoted" state and the Explore slot both answer from `marketplace.promoted_placements`, and an organic card is never marked. |
| `takedown_at` · `takedown_by` · `takedown_reason` · `takedown_report_id` | **The takedown hold** (MARKETPLACE SC8, Decision #496 (B)): an operator took the listing down on a copyright claim (`ops.take_down_listing`), so it is paused and off sale until an operator lifts the hold (`ops.lift_listing_takedown`, or dismissing the claim). When, who (FK `auth.users`, `ON DELETE SET NULL`, erasure class HOLD), the reason the seller is shown (1–2000), and the `ops.reports` claim it answers (FK, `ON DELETE SET NULL`). CHECK `listings_takedown_check`: a time and a reason together, nothing else without them; CHECK `listings_takedown_off_sale`: a held listing is never `published`, whatever writes it (a definer, the service role or the seed included). No new status (root §5). Derived: only the operator doors write them (`trg_listings_derived`). |
| `view_count`, `order_count`, `rating_average`, `rating_count` | **Derived** console metrics, guarded against client writes (`trg_listings_derived`, which also guards `published_at`, `promoted` and the four takedown columns; `LISTING_DERIVED_COLUMNS` names all ten). `view_count` / `order_count` are written by `analytics.fn_rollup_listings` alone: the listing's `listing.views` / `listing.orders` summed over every rolled-up day, rewritten nightly for each listing the day touched (MARKETPLACE SC5, MK-43); the seed's corpus values are zeroed and re-derived by `13_analytics.sql`. The ratings are seed-only. The console counts orders from `get_listing_sales` and reads ratings from the blueprint or product. |

## Child tables

| Table                            | Holds                                                                                                     |
| :------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| `catalogue.listing_media`        | The **six-slot showcase** (Decision #217(e)). `position` smallint 1–6; `file_id` NOT NULL (→ `files.items`, CASCADE) — there is no URL column, every slot is a managed file; `kind` `image` · `video`; `rendition_file_id` (the 16:10 showcase cut, SET NULL) and `poster_file_id` (a video's still, SET NULL); `alt_text` ≤ 200. `ck_listing_media_cover_is_image`: slot 1 is always an image, and `apply_listing_media` mirrors it onto `service_blueprints.cover_file_id`. `uq_listing_media_position` is DEFERRABLE so a reorder can swap positions in one transaction. |
| `catalogue.listing_skills`       | Join to the controlled `org.skills` vocabulary — the terms discovery filters on.                           |
| `catalogue.listing_tags`         | Free-text keywords (1–40 chars), deliberately separate from skills. **At most 10 per listing**: `trg_listing_tags_max` refuses the 11th with `PG422` `tags_max`. A change re-syncs the listing's search index row (`trg_listing_tags_touch`), where tags are weight B of the fts. A tag is public copy: `trg_listing_tags_public_copy` refuses a contact or payment detail, and only `save_listing` writes one (PRD-D18, Decision #737). |
| `catalogue.collections` / `catalogue.collection_listings` | A seller's private groupings; slug unique per owner. A collection's `name` and `description_text` are floored as public copy (`trg_collections_public_copy`), and only `save_listing` writes a collection (PRD-D18, Decision #737). |

## Product versions and entitlements (Decision #488)

What a buyer receives is never the seller's working copy (architecture/asset-delivery.md §10, ruling
A6). Publishing freezes the draft `file_manifest` into a numbered version; paying writes one
entitlement per product line. Zod: `ProductVersionRowSchema` / `ProductEntitlementRowSchema`
(`@projective/types/catalogue`, held to these tables by `entitlements.contract.test.ts`).

### `catalogue.product_versions`

| Column         | Type                     | Notes                                                                                                                                                                                                                                                      |
| :------------- | :----------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | uuid PK                  |                                                                                                                                                                                                                                                            |
| `product_id`   | uuid NOT NULL            | → `catalogue.products`, CASCADE.                                                                                                                                                                                                                          |
| `version`      | integer NOT NULL > 0     | 1, 2, … per product (`product_versions_number_key`).                                                                                                                                                                                                       |
| `manifest`     | jsonb NOT NULL           | `[{ fileId, name, label, extension, bytes, mime }]`, 1–24 entries (`ck_product_versions_manifest`), in the seller's order, one per library file. `bytes` and `mime` are the library file's own. **No storage address**: a file lives at `originals/{product_id}/{id}/{fileId}`, derived. |
| `published_at` | timestamptz              | When this version was frozen.                                                                                                                                                                                                                              |
| `ready_at`     | timestamptz NULL         | NULL until every file has been copied into `originals` (`catalogue.mark_product_version_ready`); until then the download route answers 503 + Retry-After.                                                                                                |
| `created_at`   | timestamptz              |                                                                                                                                                                                                                                                            |

### `catalogue.session_plan_versions`

What a session plan's files deliver (MARKETPLACE SC12, Decision #638 (1); ruling A6 extended). The
files on `marketplace.service_blueprints.session_plan[k].attachments` are the seller's draft;
publishing freezes them here (`catalogue.fn_freeze_session_plan_version`) and the session-files
service copies each into `originals/sessions/{blueprint_id}/{version_id}/{fileId}`. A seat reads the
version newest at or before it was confirmed (`projects.fn_seat_plan_version`), so a later edit,
archive or delete in the seller's library never changes what a paying buyer gets, and a re-publish
reaches new bookings only.

| Column         | Type                 | Notes |
| :------------- | :------------------- | :---- |
| `id`           | uuid PK              | |
| `blueprint_id` | uuid NOT NULL        | → `marketplace.service_blueprints`, CASCADE. |
| `version`      | integer NOT NULL > 0 | 1, 2, … per blueprint (`session_plan_versions_number_key`). |
| `manifest`     | jsonb NOT NULL       | `[{ fileId, name, extension, bytes, mime, position, revealPolicy }]` (`SessionPlanVersionFileSchema`, `@projective/types/projects`), by sitting then in the seller's order, one per file per sitting; `position` is the plan entry (0 is session 1). At most 416 (52 × 8, `ck_session_plan_versions_manifest`). Unlike a product's it may be **empty**: a re-publish that removes every file writes one, so later bookings receive nothing. No storage address. |
| `published_at` | timestamptz          | When this version was frozen; a seat confirmed at or after it reads it. |
| `ready_at`     | timestamptz NULL     | NULL until every file has been copied into `originals` (`catalogue.mark_session_plan_version_ready`); an empty version is ready at once. Until then the file route answers 503 + Retry-After. |
| `created_at`   | timestamptz          | |

RLS: the listing's seller reads it (00002020); buyers read through `projects.session_files` and
`projects.session_file_location` only; `anon` holds nothing and no client writes it (00002520).

### `catalogue.entitlements`

| Column                       | Type                                 | Notes                                                                                                                                                                       |
| :--------------------------- | :----------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                         | uuid PK                              |                                                                                                                                                                             |
| `slug`                       | text UNIQUE NOT NULL                 | `ent-` + 10 symbols, minted by `security.fn_slug_guard('ent')` (`trg_entitlements_slug`), permanent (`ck_entitlements_slug_shape`). The download address `/api/downloads/ent-…/{fileId}`. |
| `order_line_id`              | uuid UNIQUE NOT NULL                 | → `finance.order_lines` (no cascade: a receipt is never deleted).                                                                                                           |
| `product_id`                 | uuid NULL                            | → `catalogue.products`, SET NULL (a receipt outlives its product, ruling A11).                                                                                              |
| `version_id`                 | uuid NULL                            | → `catalogue.product_versions`, SET NULL. The newest version frozen when the line was bought; NULL when the product attached no library file.                               |
| `holder_type` / `holder_id`  | `files.owner_kind` / uuid            | The order's owner: the person (a freelancer's wallet is their person's), or the team, business or enterprise.                                                               |
| `licence`                    | `catalogue.product_licence`          | The product's licence when bought.                                                                                                                                          |
| `seats`                      | integer 1–999                        | The line's quantity.                                                                                                                                                        |
| `updates_until`              | timestamptz NULL                     | Reserved for the later-versions rule. Phase 0 always writes NULL and never reads it; an entitlement serves exactly `version_id`.                                             |
| `status`                     | `catalogue.entitlement_status`       | `active` · `refunded` · `revoked`. The refund doors of build-prompts/finance.md DB21 write `refunded` (MR3's card refunds return a top-up or an unledgered payment, never an order line, so they touch no entitlement); the download route answers anything but `active` with its one 404.                                |
| `delivery_terms_accepted_at` | timestamptz NULL                     | When the buyer ticked the A8 acknowledgement before Pay (`finance.basket_items.metadata.deliveryTermsAccepted`); NULL when the line had no file or was paid without it.        |
| `first_delivered_at`         | timestamptz NULL                     | **The A8 fact**: the first response that streamed a whole file of the line to its last byte (`catalogue.fn_record_delivery`). Each delivery is also a `files.download_events` row (`via = 'purchase'`). |
| `created_at` / `updated_at`  | timestamptz                          |                                                                                                                                                                             |

Indexes (`00004012`): `ix_entitlements_holder (holder_type, holder_id, created_at DESC)` for the
purchases view, plus `version_id` and `product_id` partial indexes. **`finance.order_lines.asset_id`
is reserved**: no door writes it and no reader reads it; a product line's files are reached through
its entitlement ([../finance/Tables.md](../finance/Tables.md)).

### `catalogue.licence_tokens` (MARKETPLACE SC9 phase 6, Decision #656)

A source-code purchase's registry and licence tokens (`architecture/asset-delivery.md` §9.3). A token is
`pjt_` and 32 random bytes, made by the service and shown once; only its SHA-256 is stored (the
guest-link rule, Decision #391). It authenticates `/api/registry/` and `/api/licences/verify` for its
one purchase. It lives until it is revoked; a refunded or withdrawn purchase silences every token it
has without revoking it. At most 10 live per purchase (`catalogue.create_licence_token`).

| Column           | Type                 | Notes                                                                                                    |
| :--------------- | :------------------- | :------------------------------------------------------------------------------------------------------- |
| `id`             | uuid PK              |                                                                                                          |
| `entitlement_id` | uuid NOT NULL        | → `catalogue.entitlements`, CASCADE (an entitlement is never deleted).                                   |
| `label`          | text NOT NULL ''     | The holder's name for it, trimmed, ≤ 80 characters, no control character (`ck_licence_tokens_label`).  |
| `token_hash`     | bytea UNIQUE NOT NULL | SHA-256 of the token, 32 bytes (`ck_licence_tokens_token_hash`). No client role may read it.           |
| `last_used_at`   | timestamptz NULL     | Stamped by the resolver at most every 5 minutes.                                                          |
| `revoked_at`     | timestamptz NULL     | The revocation; terminal. The row stays (nothing is hard-deleted).                                        |
| `created_at`     | timestamptz          |                                                                                                          |

Index (`00004012`): `ix_licence_tokens_entitlement (entitlement_id, created_at DESC)`; the resolver
finds a token through the UNIQUE constraint's index. Row schema: `LicenceTokenRowSchema`
(`@projective/types/catalogue`, `registry.contract.test.ts`).

### `catalogue.sale_original_checks` (MARKETPLACE SC9 phase 2, Decision #658)

The catalogue service's verdict on one library file's bytes as a sale original
(`architecture/asset-delivery.md` §8.2, §8.3): the whitelist by sniffed format, the archive rules and
the malware scan, made when the file is attached to a product and again before it is published.
`catalogue.fn_freeze_product_version` delivers only files with an admitted check of their current bytes.
No client role reads or writes it (`00002520`); refusals are kept too, so the same bytes are judged once
per whitelist revision. A large upload to sell records its verdict when it is admitted (Decision #659),
so attaching it needs no second check; a file over 64 MiB with no verdict for its current bytes is
checked again from storage in the background, and a save meanwhile answers "still being checked".

| Column         | Type                     | Notes                                                                                          |
| :------------- | :----------------------- | :--------------------------------------------------------------------------------------------- |
| `file_id`      | uuid, PK with the hash   | → `files.items`, CASCADE.                                                                       |
| `content_hash` | text, PK with the file   | The file's `content_hash` when checked (`''` when it had none). Other bytes, another verdict.  |
| `admitted`     | boolean NOT NULL         | Whether a product may deliver these bytes.                                                     |
| `format`       | text NOT NULL ''         | What the bytes are (`png`, `zip`, `tar.gz`, …), ≤ 40; empty when the format was refused.     |
| `reason`       | text NULL                | The seller's sentence for a refusal, ≤ 300; required when not admitted.                         |
| `scan`         | jsonb NOT NULL '{}'      | The malware scan's record (`outcome`, engine, signatures version, signature), or `skipped`.  |
| `policy`       | text NOT NULL            | The whitelist revision (`SALE_ORIGINAL_POLICY`); a verdict of an older revision is redone.      |
| `checked_at`   | timestamptz              |                                                                                                |

Row schema: `SaleOriginalCheckRowSchema` (`@projective/types/catalogue`, `catalogue-tables.contract.test.ts`).

## `catalogue.sale_requests` (MARKETPLACE SC7, Decision #493)

A maker's request to sell an asset made on a released stage, and the client's grant (lifecycle in
PRODUCT_MANAGEMENT §3.11). Listed above `catalogue.products` in `00000023`, since a minted product
names it. Never deleted; every write is a definer in `00001170` §Requests to sell.

| Column | Type | Notes |
| :-- | :-- | :-- |
| `id` | uuid PK | |
| `project_id` / `stage_id` | uuid NOT NULL → `projects.projects` / `projects.project_stages` RESTRICT | The provenance: the engagement and the released stage it was made on. |
| `requested_by` / `seller_team_id` | uuid NULL → `org.users_public` / `org.teams` SET NULL | The maker who asked, and the team that sells it when the stage paid a team. |
| `ip_mode` | `public.ip_option_mode` | The stage's mode when asked: `exclusive_transfer` · `licensed_use` · `shared_ownership` (`ck_sale_requests_ip_mode`; `projective_partner` is refused). |
| `client_user_id` / `client_business_id` | uuid NULL → `org.users_public` / `org.business_profiles` SET NULL | The client party, at most one (`ck_sale_requests_client`). |
| `title` / `note` | text | 1–200 and ≤ 2,000 characters. |
| `royalty_bp` | integer | 0–5000 basis points of the seller's net, 0 on shared ownership (`ck_sale_requests_royalty`); fixed at the grant. |
| `files` | jsonb | The delivered files asked for, 1–24: `[{ file_id, name, bytes, sha256 }]`, each with its whole-file SHA-256 (the cryptographic link). |
| `granted_file_ids` / `scope_note` | uuid[] / text | What the client granted (a subset of `files`) and their own words; set exactly when approved (`ck_sale_requests_granted`). |
| `status` | text | `requested` · `approved` · `declined` · `withdrawn`. |
| `decided_by` / `decided_at` / `decision_note` | | Who decided and when (`decided_at` set exactly when approved or declined, `ck_sale_requests_decided`), and a decline's words. |
| `created_at` / `updated_at` | timestamptz | |

One open request per stage and maker (`uq_sale_requests_open`, partial on `requested`);
`idx_sale_requests_project`; `idx_products_sale_request`. RLS: its parties read it (the maker, a member
of the selling team, the client person, an active member of the client business); no client role
writes it, and `anon` reads nothing (`00002520`). Zod `SaleRequestRowSchema`, held to the table by
`catalogue-tables.contract.test.ts`.

## Seed

`supabase/seeds/05_catalogue.sql` (generated — see [../Seed.md](../Seed.md)) writes 8 products, 5
articles and 17 listings with their showcases (at most 5 file-backed image slots each, positions from
1), skills, tags and paid placements. Seeded product licences are `personal` or `extended`. Every image is a
`files.items` row whose object is uploaded into the `catalogue` bucket by `db reset`.
