# files Schema: Tables

The `files` schema is the platform's **asset-management** layer: a virtual filesystem over Supabase
Storage, the mounted third-party connectors, and links. Users organize assets into folders, track
metadata, and manage file statuses independently of the physical storage buckets.

Migration: [`00000010_tables_files.sql`](../../../supabase/migrations/00000010_tables_files.sql).
Enums: [`00000004`](../../../supabase/migrations/00000004_enums_domains.sql). Indexes:
[`00004011`](../../../supabase/migrations/00004011_indexes_files.sql). See also
[Functions.md](Functions.md) · [Policies.md](Policies.md) · [Storage.md](Storage.md).

## Scope of the hub

`/files` is **both** a personal/entity library **and** a read-only window onto project/channel
attachments. A hub-native asset is owned here; a mounted asset is surfaced here but owned by its
engagement — `comms.channel_files`, `comms.message_attachments` and `projects.submission_files`
remain the SSOT for those relationships, and `files.items` deliberately carries **no**
`channel_id`/`message_id` columns rather than duplicating them.

## Ownership is a pair, not a column

`(owner_type, owner_entity_id)` names the principal that owns the bytes and is metered for quota;
`owner_user_id` always names the human who created the row.

- Personal asset → `owner_type = 'user'`, `owner_entity_id IS NULL` (`owner_user_id` carries it).
- Entity asset → `owner_entity_id` names the team / business / enterprise.

A `CHECK (owner_type = 'user' OR owner_entity_id IS NOT NULL)` on both tables makes the NULL
combination unrepresentable.

## Enums

| Type                     | Members                                                              |
| :----------------------- | :------------------------------------------------------------------- |
| `files.file_source`      | `supabase` · `google_drive` · `dropbox` · `onedrive` · `frameio` · `s3` · `link` |
| `files.file_visibility`  | `private` · `restricted` · `link` · `public` (`restricted`: Decision #401) |
| `files.file_status`      | `pending_upload` · `scanning` · `uploaded` · `error` · `quarantined` |
| `files.link_scan_status` | `pending` · `safe` · `suspicious` · `blocked` · `unscannable`        |
| `files.owner_kind`       | `user` · `team` · `business` · `enterprise`                        |
| `files.download_via`     | `hub` · `share` · `picker` · `preview` · `api` · `purchase` (Decision #488) |
| `files.file_category`    | the 28 `FileCategory` literals (pre-existing)                        |
| `files.asset_purpose`    | `library` · `avatar` · `showcase` · `contact` (Decision #276) · `public_copy` (T&S SN3) |
| `files.variant_tier`     | `sm` · `md` · `lg`                                                   |
| `files.grantee_kind`     | `user` · `team` · `business` · `project` (Decision #402)             |
| `files.grant_role`       | `viewer` · `editor` (Decision #402)                                  |

Each mirrors a Zod enum in `@projective/types/files` **member-for-member, in the same order**:
`file_source`, `file_visibility`, `file_status`, `link_scan_status` and `owner_kind` in `assets.ts`
(as `AssetSource`, `AssetVisibility`, `FileStatus`, `LinkScanStatus`, `AssetOwnerType`),
`download_via` in `downloads.ts` (`DownloadVia`), `file_category` in `categories.ts`
(`FileCategory`), and the last two in `variants.ts` as `AssetPurpose` / `VariantTier`.

The five `file_source` members between `supabase` and `link` are the mounted connectors; `onedrive`
also covers SharePoint libraries, since both are Microsoft Graph drives (Decision #313). See
[Mounted (virtual) external assets](#mounted-virtual-external-assets).

`owner_kind` deliberately omits the `freelancer` pseudo-owner that `scheduling.owner_type`
carries: a freelancer's bytes are their user's bytes, and a second quota key for the same human
would double-count.

`files.file_status` **replaces** the old free-text `files.items.status` column, which had a
`DEFAULT` but no domain — so a typo was storable and no reader could exhaustively switch on it.

## Storage quota

Metered against `(owner_type, owner_id)` via `files.storage_usage`, checked against the
`finance.entitlement_key` value `storage_megabytes`.

> **The unit is MEBIBYTES, never bytes.** `finance.plan_entitlements.limit_value` and every resolver
> over it (`fn_effective_limit` / `fn_footprint_usage` / `fn_footprint_remaining`) return `integer`.
> 25 GB expressed in bytes is 26,843,545,600 — an int4 overflow. MiB keeps the whole ladder (25 GiB
> … 500 GiB) inside 2,147,483,647.

Ladder (MiB): `individual_free` 25600 · `individual_pro` 153600 · `team_free` 25600 · `team_pro`
512000 · `team_agency` 2048000 · `business_free` 25600 · `business_pro` 512000 · `enterprise_free`
25600 · `enterprise` 2048000. Every rung is finite: Agency and Enterprise hold 2 000 GiB each
(Decision #252, ruled 2026-11-27; SBP S2), and no plan stores unlimited bytes. The TS mirror is
`PLAN_STORAGE_MIB` (`@projective/types/files`).

**Enforcement ships fail-open** behind `security.platform_params.storage_quota_enforced` (seeded
`false`) — see [Functions.md](Functions.md#-filesfn_check_storage_quota).

## 📂 Directory Structure

### `files.folders`

Hierarchical grouping of assets. Carries the same ownership / provenance / visibility axes as
`files.items`, so a folder can itself be a mounted connector directory or a shared node.

| Column                 | Type                    | Notes                                                                 |
| :--------------------- | :---------------------- | :-------------------------------------------------------------------- |
| `id`                   | uuid                    | PK.                                                                   |
| `owner_user_id`        | uuid                    | FK → `auth.users.id` — the human who created it.                      |
| `parent_folder_id`     | uuid                    | FK → `files.folders.id` (nested directories).                         |
| `name`                 | text                    | Folder display name.                                                  |
| `owner_type`           | `files.owner_kind`      | The owning principal's class. Default `'user'`.                       |
| `owner_entity_id`      | uuid                    | NULL when `owner_type = 'user'`.                                      |
| `source`               | `files.file_source`     | Default `'supabase'`.                                                 |
| `source_connection_id` | uuid                    | FK → `integrations.user_connections`, `ON DELETE SET NULL`.           |
| `external_folder_id`   | text                    | The provider's directory id.                                          |
| `external_parent_id`   | text                    | The provider's parent id.                                             |
| `visibility`           | `files.file_visibility` | Default `'private'`.                                                  |
| `share_slug`           | text                    | UNIQUE. No writer today (share links live in `share_links`).          |
| `path`                 | text[]                  | **Materialised** ancestor names, root-first. `NOT NULL DEFAULT '{}'`. |
| `color`                | text                    | The folder's `#rrggbb` colour; NULL is the default tone (Decision #395). |
| `created_at`           | timestamptz             |                                                                       |
| `updated_at`           | timestamptz             | Maintained by `files.fn_touch_updated_at`.                            |
| `deleted_at`           | timestamptz             | Soft delete — nothing here is hard-deleted.                           |

**Constraints:** `UNIQUE (share_slug)` · `UNIQUE (source_connection_id, external_folder_id)` ·
`CHECK (owner_type = 'user' OR owner_entity_id IS NOT NULL)` · `CHECK (color ~ '^#[0-9a-f]{6}$')` ·
`folders_visibility_check CHECK (visibility <> 'restricted')` (a folder is never sent in a message,
Decision #401); the connection FK is added in
`00000030`. Neither `owner_user_id` nor `parent_folder_id` carries an `ON DELETE` action.

`path` is materialised so the breadcrumb renders without a recursive CTE per row — that is what
makes the hub's tree cheap at depth. Because the hub addresses a folder by it, a client may not
write a `path` that is not the parent's `path` plus the parent's `name`, nor hang a folder under a
parent of another library, a deleted parent or its own subtree (`files.fn_guard_folder_columns`,
Decision #314). Nothing cascades a rename into descendants' `path` yet; no service renames a folder.

**Indexes:** `owner_user_id`, `parent_folder_id`. Before this pass the table had **no index at
all**, not even on its foreign keys, so every tree render and every cascade check was a sequential
scan.

---

## 📄 File Management

### `files.items`

The central registry for all files uploaded to the platform. It tracks the relationship between the
database entry and the actual Supabase Storage object. It is **the** primary asset registry —
`org.attachments` never existed — and the engagement tables only link to its rows:
`projects.project_attachments`, `projects.ticket_attachments` (Decision #679), `comms.message_attachments`,
`comms.channel_files` and `projects.submission_files`.

| Column                                                                              | Type                                   | Notes                                                                                                                                                                                                                                                              |
| :---------------------------------------------------------------------------------- | :------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                                                | uuid                                   | PK.                                                                                                                                                                                                                                                                |
| `slug`                                                                              | text                                   | `NOT NULL`, UNIQUE (`items_slug_key`), `CHECK` `ck_items_slug_shape` (`^fil-` + 10 symbols). The inspector's address, `/inspect/fil-…` (PROJECTS FL3, Decision #563): minted once by `security.fn_slug_guard('fil')` (`trg_items_slug`, 00001890) when an insert supplies none, and never changed. The uuid stays the key and the media proxy's address. |
| `owner_user_id`                                                                     | uuid                                   | FK → `auth.users.id`.                                                                                                                                                                                                                                              |
| `folder_id`                                                                         | uuid                                   | FK → `files.folders.id` (Optional).                                                                                                                                                                                                                                |
| `bucket_id`                                                                         | text                                   | Supabase Storage bucket name (e.g., `project`, `quarantine`).                                                                                                                                                                                                      |
| `storage_path`                                                                      | text                                   | Full path to the object within the bucket.                                                                                                                                                                                                                         |
| `display_name`                                                                      | text                                   | User-defined name.                                                                                                                                                                                                                                                 |
| `original_name`                                                                     | text                                   | Filename as uploaded by the client.                                                                                                                                                                                                                                |
| `mime_type`                                                                         | text                                   | Sanitized MIME type.                                                                                                                                                                                                                                               |
| `size_bytes`                                                                        | bigint                                 | File size for quota management.                                                                                                                                                                                                                                    |
| `category`                                                                          | `files.file_category`                  | Rich, searchable taxonomy (`Document`, `Image`, `Code`, …). Classified by the fat backend on upload from `(original_name, mime_type)` via `@projective/types/files` `describeFile`; `NOT NULL DEFAULT 'Other'`. See [Storage.md](Storage.md#-file-classification). |
| `metadata`                                                                          | jsonb                                  | Extra fields (e.g., image dimensions, PDF page count). `tax_document` (`{ kind: 'residence_certificate', shared_project_id? }`) marks a seller's tax residence certificate; only the finance definers `mark_tax_document` / `share_tax_document` write it (LEGAL LG6, Decision #527; `finance/Functions.md`). `av` (`{ engine, db_version, verdict, signature?, flags?, at }`) is the upload malware scan's record (T&S SN1, AV-2; `MalwareScanRecordSchema`): written only by the server, at admission and by the daily `files-av-rescan`; a client's `av` is dropped (`ClientAssetMetadataSchema`). `encrypted` (`true` or absent) marks a password-protected file the scanner could not read inside (Decision #662): written only by the admission sequence, dropped from a client's envelope; a download of it asks first. `macros` (`true` or absent) marks a macro-bearing Office file (T&S SN2, AV-5): written only by the admission sequence, dropped from a client's envelope, and a row carrying it cannot be Public (`files.fn_guard_macros_private`).                                                                                                                                                                                                             |
| `status`                                                                            | `files.file_status`                    | **Changed** from free-text: `pending_upload` · `scanning` · `uploaded` · `error` · `quarantined`. Now `NOT NULL`.                                                                                                                                                  |
| `is_archived`                                                                       | boolean                                | Logical deletion flag (pre-existing; distinct from `deleted_at`).                                                                                                                                                                                                  |
| `source`                                                                            | `files.file_source`                    | Where the bytes live. Only `supabase` consumes our quota.                                                                                                                                                                                                          |
| `visibility`                                                                        | `files.file_visibility`                | `private` · `restricted` · `link` · `public`. `restricted` means specific people: those the owner sent it to as a link in a message (Decision #401) and those in `files.item_grants` (Decision #402). Both count in `files.fn_can_read` only while the file is not `private`, so `private` pauses them all at once. |
| `owner_type` / `owner_entity_id`                                                    | `files.owner_kind` / uuid              | The metered owning principal.                                                                                                                                                                                                                                      |
| `member_access`                                                                     | boolean                                | `NOT NULL DEFAULT true` (Decision #402). Whether every active member of the owning team / business / enterprise reads it. Off leaves the creator, the entity's owners and admins, and the grantees, and withholds its bytes and tiers from the `workspace` storage read too. `items_member_access_check` keeps a personal row `true`. |
| `content_hash` / `hash_algo` / `hash_sampled`                                       | text / text / boolean                  | Client-computed digest for dedup **before** bytes cross the wire. `hash_sampled` records the STRENGTH of the claim — a sampled digest (head, tail, length) is a strong hint, never on its own sufficient to collapse two assets onto one stored object.            |
| `source_connection_id`                                                              | uuid                                   | FK → `integrations.user_connections`, `ON DELETE SET NULL` (added in `00000030`).                                                                                                                                                                                  |
| `external_file_id` / `external_parent_id` / `external_web_url` / `external_etag`    | text                                   | Mounted-connector provenance. `external_etag` is the provider's change token, so a delta sync can tell "unchanged" from "not re-read".                                                                                                                             |
| `link_url` / `link_domain` / `link_title` / `link_description` / `link_favicon_url` / `link_image_url` | text                                   | Link assets (`source = 'link'`). `link_image_url` is the page's `og:image`, re-hosted in `public_assets` on the favicon's terms (Decision #396).                                                                                                                                                                                                                                   |
| `link_scan_status` / `link_scanned_at`                                              | `files.link_scan_status` / timestamptz | NULL until the safety pipeline has run **at all** — distinct from `pending` (queued) and `unscannable` (reached for, refused inspection). Set at INSERT by `attachLink` (caller's JWT); a client UPDATE is refused (Decision #313), the INSERT still is not — see [Functions.md](Functions.md). |
| `purpose`                                                                           | `files.asset_purpose`                  | `NOT NULL DEFAULT 'library'`. `library` is an upload a person can pick again from the media picker; `avatar` / `showcase` are **renditions** — a cropped, re-encoded copy the media pipeline cut from a library asset for one public surface. A rendition is never listed in the picker. `contact` (Decision #276) is a file attached to a `/contact` request, promoted by the contact pipeline into the private `contact` bucket; it is never listed either, and `files.fn_can_read` lets operators read it. `public_copy` (T&S SN3, Decision #340 ruling T3 (a)) is the screened WebP copy a library picture made Public is served as: kept private beside its original (`derived_from_id`), never listed, reached only through the media proxy (`files.fn_reads_public_copy`). |
| `derived_from_id`                                                                   | uuid                                   | FK → `files.items.id`, `ON DELETE SET NULL`: the library asset a rendition was cut from. SET NULL because a rendition must outlive its source — deleting the original must not blank the profile photo everyone is looking at.                                    |
| `share_slug`                                                                        | text                                   | UNIQUE. No writer today: share-link slugs live in `files.share_links.slug`, `fn_mint_share_slug` has no caller, and a client UPDATE is refused by the pipeline guard (Decision #313).                                                                               |
| `download_count`                                                                    | integer                                | `NOT NULL DEFAULT 0`. Moved by `files.fn_record_download` (service role), the only writer in code; a client UPDATE is refused by the pipeline guard (Decision #313).                                                                                               |
| `starred`                                                                           | boolean                                | `NOT NULL DEFAULT false`. The OWNER's shelf mark — the database does not mask it; some projections do. Written by `FilesBackendService.star` (via `/api/saved`, Decision #180) under the owner-only `UPDATE` policy; listed on `/saved` → Files.                   |
| `deleted_at`                                                                        | timestamptz                            | Soft delete.                                                                                                                                                                                                                                                       |
| `purged_at`                                                                         | timestamptz                            | When the purge removed the row's stored bytes, its object and its WebP tiers, 30 days after `deleted_at` (PROJECTS FL1, Decision #564). Set only by `files.claim_purge`; `items_purged_check` holds it to a deleted row, so a purged row is never restored. The row stays. |

**Constraints:** `UNIQUE (source_connection_id, external_file_id)` (a re-run sync UPSERTs instead of
duplicating) · `UNIQUE (bucket_id, storage_path)` · `UNIQUE (share_slug)` · `UNIQUE (slug)` ·
`CHECK (source <> 'link' OR link_url IS NOT NULL)` ·
`CHECK (owner_type = 'user' OR owner_entity_id IS NOT NULL)` ·
`CHECK (hash_algo IS NULL OR hash_algo IN ('sha-256', 'sampled-sha-256'))` (`items_hash_algo_check`;
`hash_sampled` is `NOT NULL DEFAULT false`).

> ⚠️ **Consequence of `UNIQUE (bucket_id, storage_path)` for non-stored assets — flagged.**
> `bucket_id` and `storage_path` are `NOT NULL` and predate this pass, but a `link` or mounted asset
> has no stored object. Those rows must **synthesise** a unique path (e.g. `bucket_id = 'link'`,
> `storage_path = id::text`) — a shared constant would collide on the second row. The cleaner shape
> (both columns nullable, the constraint partial on `source = 'supabase'`) changes two long-standing
> `NOT NULL` columns, which is a human decision.

```sql
CREATE TABLE files.items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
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
  category files.file_category NOT NULL DEFAULT 'Other',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  status files.file_status NOT NULL DEFAULT 'pending_upload',
  is_archived boolean DEFAULT false,
  -- ... ownership / dedup / connector / link / share columns; see the table above ...
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  CONSTRAINT items_pkey PRIMARY KEY (id),
  CONSTRAINT files_owner_fkey FOREIGN KEY (owner_user_id) REFERENCES auth.users(id),
  CONSTRAINT files_folder_fkey FOREIGN KEY (folder_id) REFERENCES files.folders(id)
);
```

The full DDL is in
[`00000010_tables_files.sql`](../../../supabase/migrations/00000010_tables_files.sql) — this file
does not restate it verbatim.

**The bytes and their processing are the server's.** `files.fn_guard_pipeline_columns`
(`BEFORE INSERT OR UPDATE`, see [Functions.md](Functions.md#-filesfn_guard_pipeline_columns)) refuses
a client write that would claim processing it never went through: a client INSERT must be a
`library` row with no `derived_from_id`, a stored upload must start `pending_upload` in
`quarantine`, and a client never inserts a mounted row; a client UPDATE may not change `status`,
`bucket_id`, `storage_path`, `target_bucket`/`target_path`, `mime_type`, `size_bytes`, `metadata`,
`content_hash`/`hash_algo`, `source`, `purpose` or `derived_from_id` — nor, since Decision #313,
what the server attests: a link's target and verdict, `share_slug`, `download_count` and a mount's
provenance. Decision #314 adds:

- a link is inserted `pending`, with no scan facts; the service role writes the verdict.
- `original_name`, `category`, `hash_sampled` and a link's title and description are fixed once
  written.
- a `folder_id` must be a live native folder of the row's own library, never a mount.
- a client never hard-deletes a row of either table (`files.fn_guard_hard_delete`).
- an archived entity's library is read-only.
- a mounted row's name, folder, visibility and library are the connector service's.

The presentational columns the hub edits on a native row (name, folder, visibility, star, archive
flag, soft-delete stamp) stay the owner's. `files.folders` has its own guard,
`files.fn_guard_folder_columns`. It enforces native-only client writes, a same-library parent, no
cycles, and a `path` equal to the real ancestry. See [Functions.md](Functions.md#-filesfn_guard_folder_columns).

**Indexes (`00004011`):** `idx_files_items_library` — `(owner_user_id, created_at DESC)` partial on
live `library` rows, exactly what the media picker lists; `idx_files_items_derived_from` —
`derived_from_id`, partial on non-null (the FK's cascade check and the pipeline's reuse probe);
`idx_files_items_owner_category` — `(owner_user_id, category)` partial on `is_archived = false`;
`idx_files_items_category` — `(category)`; `idx_files_items_folder` — `(folder_id)`;
`idx_files_items_pending_upload` — `(status)` partial on `pending_upload` (the sweeper's worklist);
`idx_files_items_dedup` — `(content_hash, owner_type, owner_entity_id)` partial on live rows;
`idx_files_items_external` — `(source_connection_id, external_file_id)`;
`idx_files_items_share_slug` — partial on non-null; `idx_files_items_owner_entity` —
`(owner_type, owner_entity_id)` partial on live rows (the rollup's key).

#### Mounted (virtual) external assets

A mounted row holds **no bytes**: it points at a file a third party stores. It is identified by
`source` (the provider family: `google_drive` · `dropbox` · `onedrive` · `frameio` · `s3`),
`source_connection_id` (FK → `integrations.user_connections`, `ON DELETE SET NULL`) and
`external_file_id`, with `UNIQUE (source_connection_id, external_file_id)` so a re-run sync UPSERTs.
`external_parent_id`, `external_web_url` and `external_etag` are provenance and the provider's change
token.

**There is no `external_provider_id` column.** The provider is `source` (and the connection's
`provider_slug`); a third copy would be a second place for the same fact to drift.

- **Read-only in the hub, whoever owns it.** The asset projections return `canManage: false` for a
  mounted source — `isMountedSource` in `services/files/asset-row.ts`, used by
  `services/projects/live-files.ts` and `services/messaging/live-workspace.ts` — because a rename
  here would silently rename a file in someone's system of record. That is a service rule: RLS still
  lets the row's creator update its presentational columns.
- **Never metered.** `fn_recompute_usage` and `fn_check_storage_quota` count `source = 'supabase'`
  only; the provider meters its own bytes.
- **Its object address is synthesised** — `bucket_id` / `storage_path` carry no stored object; see
  the `UNIQUE (bucket_id, storage_path)` flag above. A mount takes `link` / its own id, as a link does.
- **Written by the service role only** (PROJECTS FL2). "Add to Library" (`POST /api/integrations/import`)
  reads the object's facts from its provider under the caller's own connection, proves the library and
  the native folder under the caller's session, and `mountAsset` (`services/files/live-library-writes.ts`)
  writes the row `uploaded`, `private`, with `mime_type` `application/octet-stream` (the adapter row
  carries a category, not the provider's type). The one-per-object key makes adding it again the same
  row, filed where it was asked for; a soft-deleted mount comes back; one in another library is refused
  (409), never moved out of it.
- **Removed by its adder, as a soft delete only** (Decision #568 (c)). `fn_guard_pipeline_columns`
  leaves a mount's owner the `deleted_at` stamp (and the shelf marks) and refuses its name, folder,
  visibility and library (42501); the UPDATE policy limits the stamp to `owner_user_id = auth.uid()`.
  `removeAssets` writes it under the caller's session and the hub offers it as "Remove from Library"
  (`canUnmount`). A team, business or enterprise library's owners and admins may also stamp another
  member's mount, never in an archived library, through the definer door `files.unmount_items`
  (`Functions.md`; the owner's ruling 2 on #568). The row keeps its provider references; `files.claim_purge` takes `supabase` rows
  only, so a removed mount is never purged and no Storage delete is aimed at its `link/{id}` address.
  Probe `mount_unmount.sql`.

---

## 🖼 `files.item_variants`

The derived WebP tiers the media pipeline writes beside an image, or beside a video as its poster
stills — one row per stored object. A table rather than a jsonb key on `files.items` for the same
reason `files.items` exists: every row names a stored object, and the `(bucket_id, storage_path)`
uniqueness that stops two rows claiming one object is a constraint, not a convention a jsonb blob
can hold.

| Column         | Type                 | Notes                                                               |
| :------------- | :------------------- | :------------------------------------------------------------------ |
| `item_id`      | uuid                 | FK → `files.items.id`, `ON DELETE CASCADE`. PK part 1.              |
| `tier`         | `files.variant_tier` | `sm` · `md` · `lg`. PK part 2.                                      |
| `bucket_id`    | text                 | Where the tier lives (the parent's bucket).                         |
| `storage_path` | text                 | The tier's object name. `UNIQUE (bucket_id, storage_path)`.         |
| `mime_type`    | text                 | `NOT NULL DEFAULT 'image/webp'`.                                    |
| `width`        | integer              | The tier's real pixels — `CHECK (width > 0 AND height > 0)`.        |
| `height`       | integer              |                                                                     |
| `size_bytes`   | bigint               | `CHECK (size_bytes >= 0)`.                                          |
| `created_at`   | timestamptz          |                                                                     |

The pixels per tier are decided per purpose by `TIER_LONG_EDGE` in `@projective/types/files`
(`variants.ts`) — library 320 / 1280 / 2560, avatar 96 / 256 / 1024 (square), showcase 480 / 1280 /
2400 on the long edge — so a reader never assumes a width: it reads it here, which is also what a
`srcset` needs. **A tier is never an upscale**: a source smaller than a target is written at its own
size, so every processed image carries all three and a reader never needs a "tier missing" branch.
An image with **no** rows here (a seeded asset, one that predates the pipeline) is read at its
original object.

Written by the **service role only** (the pipeline runs server-side after the quarantine scan);
read through the parent's predicate — see [Policies.md](Policies.md#filesitem_variants). Variant bytes
are stored bytes, so they are **metered** to the asset's owner beside the original while the asset
counts: `trg_files_item_variants_usage` recomputes that owner on every tier written, re-encoded or
removed (PROJECTS FL1, Decision #564).

---

## 🔗 `files.share_links`

READ-ONLY, revocable, expiring access grants — the only way an asset leaves its owner's tenancy
without an account. No upload/replace/delete path exists through a slug, and revocation is a
**column** rather than a `DELETE` so a revoked link stays auditable.

| Column                              | Type                    | Notes                                   |
| :---------------------------------- | :---------------------- | :-------------------------------------- |
| `id`                                | uuid                    | PK.                                     |
| `slug`                              | text                    | UNIQUE, `NOT NULL`. **The credential.** |
| `item_id` / `folder_id`             | uuid                    | FKs, `ON DELETE CASCADE`.               |
| `created_by`                        | uuid                    | FK → `auth.users.id`.                   |
| `visibility`                        | `files.file_visibility` | Default `'link'`.                       |
| `expires_at` / `revoked_at`         | timestamptz             |                                         |
| `download_limit` / `download_count` | integer                 | `NULL` limit = unlimited.               |
| `created_at`                        | timestamptz             |                                         |

`CHECK (num_nonnulls(item_id, folder_id) = 1)` — exactly one target, never both and never neither.

**Indexes:** `slug` through its `UNIQUE`; `idx_files_share_links_creator` —
`(created_by, created_at DESC)`; `idx_files_share_links_item` — `(item_id)`, partial on non-null.

The slug — not the item id — is the credential, which is why `files.fn_can_read` does **not** return
true for a `link`-visibility asset, and why this table has no visitor grant. See
[Policies.md](Policies.md).

## 👥 `files.item_grants`

Who else may open one file, and what they may do (Decision #402) — the inspector's Access tab. One row
names one grantee: a person, everyone active in a team or a business, or everyone with access to a
project. A `viewer` opens and downloads; an `editor` may also change the file's grants, never its tier
or its member switch. A grant counts in `files.fn_can_read` only while the file is not `private`.

| Column                       | Type                 | Notes                                                                    |
| :--------------------------- | :------------------- | :----------------------------------------------------------------------- |
| `id`                         | uuid                 | PK.                                                                      |
| `item_id`                    | uuid                 | FK → `files.items.id`, `ON DELETE CASCADE`.                              |
| `grantee_kind` / `grantee_id` | `files.grantee_kind` / uuid | Polymorphic, so no FK (the `owner_entity_id` precedent); `files.set_item_access` checks it. |
| `role`                       | `files.grant_role`   | `NOT NULL DEFAULT 'viewer'`.                                             |
| `granted_by`                 | uuid                 | FK → `auth.users.id`: the owner or the editor who added it.              |
| `created_at` / `updated_at`  | timestamptz          | `updated_at` moves on a role change and on revocation.                   |
| `revoked_at` / `revoked_by`  | timestamptz / uuid   | Revoking is a column, never a `DELETE`. `item_grants_revoked_check`: both or neither. |
| `source_table` / `source_id` | text / uuid          | The buyer's answer that made the grant (MARKETPLACE SC13, Decisions #639, #648): `marketplace.quote_requests`, `projects.project_invitations`, `projects.service_instantiations`, `finance.order_lines` or `projects.project_applications` (a screening answer, Decision #779) (`item_grants_source_table_check`) and its row; both or neither (`item_grants_source_check`). NULL on a grant made by hand, and cleared when the owner changes the grant's role by hand. Polymorphic, so no FK. |

**Indexes:** `idx_files_item_grants_live` — UNIQUE `(item_id, grantee_kind, grantee_id)` partial on
`revoked_at IS NULL` (one live grant per grantee, a revoked row never blocks a new one);
`idx_files_item_grants_grantee` — `(grantee_kind, grantee_id)`, partial on live rows.

Written only by definers: `files.set_item_access` (by hand), and `files.fn_share_answer_files` /
`files.fn_revoke_answer_files` when a buyer's answer carries a file to a seller and is later withdrawn
(SC13; [Functions.md](Functions.md#-files-a-buyers-answer-carries-to-a-seller-marketplace-sc13)). RLS
is on with a read policy and no write policy. See [Functions.md](Functions.md) and
[Policies.md](Policies.md).

## 📉 `files.download_events`

The download audit, written by the **server only** (no client `INSERT` policy — the same discipline
as `comms.notifications`).

| Column               | Type                 | Notes                                                                                               |
| :------------------- | :------------------- | :-------------------------------------------------------------------------------------------------- |
| `id`                 | uuid                 | PK.                                                                                                 |
| `item_id`            | uuid                 | FK → `files.items.id`, `ON DELETE CASCADE`.                                                         |
| `actor_user_id`      | uuid                 | FK → `auth.users.id`; NULL for an anonymous share download.                                         |
| `device_fingerprint` | text                 | Answers the duplicate-download prompt server-side, so the client never guesses from `localStorage`. |
| `via`                | `files.download_via` | `NOT NULL DEFAULT 'hub'`; `hub` · `share` · `picker` · `preview` · `api` · `purchase` (a bought product's file, written by `catalogue.fn_record_delivery`, Decision #488). |
| `share_slug`         | text                 | Denormalised so an anonymous download stays attributable after the grant is revoked.                |
| `downloaded_at`      | timestamptz          |                                                                                                     |

**Indexes:** `idx_files_download_events_item` — `(item_id, downloaded_at DESC)`;
`idx_files_download_events_actor` — `(actor_user_id, downloaded_at DESC)`.

## 🧪 `files.publication_screenings`

Every verdict of the publication gate (T&S SN3; EPI §6.3; Decision #148): one row per answer the
safety node gave, clean or flagged, so a disputed refusal can be audited. Written only by
`files.record_publication_screening` as the service role ([Functions.md](Functions.md)); the
publisher reads their own ([Policies.md](Policies.md)). Nothing updates or deletes a row. Zod:
`PublicationScreeningSchema` (`@projective/types/files`, `screening.ts`).

| Column           | Type        | Notes                                                                                                   |
| :--------------- | :---------- | :------------------------------------------------------------------------------------------------------ |
| `id`             | uuid        | PK.                                                                                                     |
| `item_id`        | uuid        | FK → `files.items.id`, `ON DELETE SET NULL`: the library file screened; the verdict outlives a purge.   |
| `purpose`        | text        | `CHECK`: `avatar` · `showcase` · `catalogue` · `group_photo` · `public_copy` (`PUBLICATION_PURPOSES`).    |
| `verdict`        | text        | `CHECK`: `clean` · `flagged`.                                                                            |
| `suggestive`     | boolean     | `NOT NULL DEFAULT false`. The suggestive mark (Decision #686): the node scored a NudeNet covered label at or over `SUGGESTIVE_IMAGE_THRESHOLDS`. It refuses nothing (a publisher under 18 aside); `files.fn_is_suggestive` reads it, and no viewer under 18 is shown the picture or anything cut from it. |
| `scores`         | jsonb       | The node's `scores` (`frames`, NudeNet `categories`, OCR `text_entities`: labels, types, scores, frame indexes) plus `tier1`, the PII category names the app found in the OCR text, and `covered`, the suggestive tier's labels (kept apart from `categories`, which lists only what refuses). Never text, never pixels. |
| `model_versions` | jsonb       | The node's `version` (`nudenet`, `tesseract`, `ffmpeg`); `{simulated: "pj.dev.moderation"}` in development. |
| `decided_at`     | timestamptz | `DEFAULT now()`.                                                                                        |
| `actor_user_id`  | uuid        | FK → `auth.users.id`: who asked to publish (the correction notice went to them). Kept on erasure (`KEEP`). |

**Indexes:** `idx_files_publication_screenings_item` — `(item_id, decided_at DESC)`;
`idx_files_publication_screenings_actor` — `(actor_user_id, decided_at DESC)`;
`idx_files_publication_screenings_suggestive` — `(item_id) WHERE suggestive`, the partial index
`files.fn_is_suggestive` probes once per public picture a read projects.

## 🔒 `files.item_holds`

Files kept for preservation (T&S H1, Decision #731; Decision #340, ruling T5 ⚖️, pending counsel):
one row per upload the known-image match held. The upload is never promoted, and its `quarantine`
object is kept because preserving it may be a legal duty; this row is what keeps it.
`files.fn_item_bytes_held` reads it, so neither the 30-day purge (`files.claim_purge`) nor an
account erasure (`org.fn_erase_files`, `security.claim_erased_objects`) takes the bytes, and the
`/contact` sweep and Remove skip a held upload. Written only by `files.hold_known_image` as the
service role ([Functions.md](Functions.md)). RLS on with **no policy** and no client grant ([Policies.md](Policies.md)): no
client reads a row, so the uploader learns nothing beyond the generic refusal, and the `files.items`
row they can read says `quarantined` and nothing more (the hold is not in `metadata`, which the
uploader reads). Nothing updates or deletes a row, and the file it names cannot be hard-deleted while
it stands. Who may open held material, for how long, and the report it goes to are counsel's. Zod:
`FileHoldSchema` (`@projective/types/files`, `holds.ts`).

| Column      | Type        | Notes                                                                                           |
| :---------- | :---------- | :---------------------------------------------------------------------------------------------- |
| `item_id`   | uuid        | PK, FK → `files.items.id` (no `ON DELETE`): the held upload.                                    |
| `reason`    | text        | `CHECK`: `known_hash_match` (`FILE_HOLD_REASONS`). A legal hold of another kind joins as another reason (Decision #564 flag (e)). |
| `matcher`   | text        | `CHECK` `^[a-z0-9_]{1,40}$`: the matcher that answered, by name; never a hash or a byte.          |
| `held_at`   | timestamptz | `DEFAULT now()`.                                                                                |

## 📊 `files.storage_usage`

The metered rollup, maintained by `files.fn_recompute_usage` off triggers on `files.items` and
`files.item_variants`. `bytes_used` is every stored byte of the owner's counted assets, their WebP
tiers included; `item_count` counts assets only. PK `(owner_type, owner_id)`; columns
`bytes_used bigint`, `item_count integer`, `recomputed_at`.

It exists because the quota gate runs on the **INSERT path**: summing `size_bytes` across a growing
library on every upload is the kind of cost that only shows up once a tenant is successful.

`bytes_used` is `bigint` — the honest unit for a byte total. The quota it is checked against is in
**mebibytes**; the conversion happens once, in `files.fn_check_storage_quota`.

It counts stored bytes **and in-flight reservations**: a `pending_upload` / `scanning` row counts at
its declared size (the quota gate charges a promotion only the delta), while a `quarantined` / `error`
row — whose bytes were never kept, or, held by the known-image match (T&S H1), are kept for
preservation alone — does not. See
[Functions.md](Functions.md#-filesfn_recompute_usagep_owner_type-filesowner_kind-p_owner_id-uuid).

---

## 🚩 Refactor Notes & Suggestions

- **Bucket synchronization.** The `bucket_id` and `storage_path` columns must stay in sync with the
  physical Supabase Storage state.
  - Built (PROJECTS FL1, Decision #564): the nightly `files-soft-delete-purge` job removes a
    soft-deleted row's objects 30 days after `deleted_at` and stamps `purged_at`; see
    [Functions.md](Functions.md#-the-purge-of-soft-deleted-bytes). It keys off `deleted_at`, not
    `DELETE`: nothing here is hard-deleted (root CLAUDE.md §5).
- **Overlap with the engagement attachment tables.** `files.items` coexists with
  **`projects.project_attachments`**, **`comms.message_attachments`**, **`comms.channel_files`** and
  **`projects.submission_files`**, and the boundary is deliberate rather than redundant: those four
  remain the SSOT for _which engagement an object belongs to_, while `files.items` is the asset
  registry the hub renders. That is why this table carries **no** `channel_id`/`message_id`
  columns — see [Scope of the hub](#scope-of-the-hub).
  > **Corrected.** This note previously described an overlap with **`org.attachments`**. **No such
  > table exists** — no migration creates it, in `org` or anywhere else. The real attachment tables
  > are the four named above. (`org/Tables.md` and `org/Policies.md` carried the same stale
  > reference; both were corrected 2026-10-21, Decision #313.)
- **Target bucket fields.** `target_bucket` / `target_path` name a declared destination for the
  **quarantine → destination promotion**. Today only `target_bucket` is in use, as a marker: a
  `/contact` upload is declared with `target_bucket = 'contact'`, which
  `ops.discard_contact_attachment` and `ops.fn_claim_stale_contact_attachments` read. No Edge
  Function or SQL function performs the promotion; it runs in-process as the service role — see
  [Storage.md](Storage.md#-deferred--live-path-todos).
