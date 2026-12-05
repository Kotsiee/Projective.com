-- =============================================================================================
-- 00005040_seed_storage_buckets.sql — storage.buckets seed (Category 5: Seeds).
--
-- Sensitivity × ownership tiering. Every bucket carries an explicit `file_size_limit` and
-- `allowed_mime_types` so no bucket silently inherits the global 50 MiB / any-MIME default.
-- The first path segment of every object is the RLS anchor (see 00002017_policies_storage.sql):
--   - quarantine/{user_id}/...            - project/{project_id}/...
--   - public_assets/{owner_id}/...        - avatars/{entity_id}/...
--   - catalogue/{seller_id}/...           - messages/{thread_id}/...
--   - invoices/{owner_id}/...             - verification/{subject_id}/...
--   - personal/users/{user_id}/...        - workspace/{entity_id}/...
--   - showcase/{entity_id}/...            - contact/{user_id}/...
--
-- Additive per root CLAUDE.md §1: buckets are inserted ON CONFLICT DO NOTHING and never dropped.
-- Byte sizes: 5 MiB = 5242880 · 10 MiB = 10485760 · 20 MiB = 20971520 · 50 MiB = 52428800 ·
-- 2 GiB = 2147483648.
--
-- A file sold as a product may be 2 GiB (ruling A7, Decisions #657, #659), so every bucket it passes
-- through takes that much: quarantine, personal, workspace and originals. That is the bucket ceiling,
-- not an upload limit: the upload steps keep an ordinary library file to 50 MiB
-- (LIBRARY_UPLOAD_MAX_BYTES) and a sale original to security.platform_params.sale_original_max_mib,
-- never past 2147483645 bytes, the most the malware scan reads in full.
-- =============================================================================================

-- #region Private system + collaboration buckets

-- Virus-scan / MIME-validation landing zone, and the only bucket a client writes (00002017). Every
-- user upload lands here first; the service role promotes a clean file in process (live-uploads.ts,
-- media/library.ts, contact/live-attachments.ts). Nothing writes files.items.target_path.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'quarantine',
        'quarantine',
        false,
        2147483648,
        NULL
    ) ON CONFLICT (id) DO NOTHING;

-- Project / channel / stage collaboration files. Read gated by projects.has_project_access().
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'project',
        'project',
        false,
        52428800,
        NULL
    ) ON CONFLICT (id) DO NOTHING;

-- Global DM / inbox attachments (NOT project-scoped). Read gated by comms.dm_participants
-- membership on the {thread_id} path anchor.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'messages',
        'messages',
        false,
        52428800,
        NULL
    ) ON CONFLICT (id) DO NOTHING;

-- Owner-only private drive: drafts, personal templates, work-in-progress.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'personal',
        'personal',
        false,
        2147483648,
        NULL
    ) ON CONFLICT (id) DO NOTHING;

-- ENTITY-owned private drive: the team / business / enterprise counterpart of `personal`. Anchored
-- on {entity_id} rather than {user_id}, because the whole point of an entity asset is that it
-- OUTLIVES the member who uploaded it — anchoring on the uploader would strand a departing member's
-- files behind a personal gate. Access is active membership of that entity, not object ownership.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'workspace',
        'workspace',
        false,
        2147483648,
        NULL
    ) ON CONFLICT (id) DO NOTHING;

-- Wallet statements / invoices / receipts. Owner read; service-role write (generated server-side).
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'invoices',
        'invoices',
        false,
        20971520,
        ARRAY['application/pdf']
    ) ON CONFLICT (id) DO NOTHING;

-- KYC / KYB identity documents. HIGHEST sensitivity: service-role ONLY, no authenticated policy at
-- all (see 00002017). Client uploads route through quarantine and are promoted by a definer move.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'verification',
        'verification',
        false,
        20971520,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
    ) ON CONFLICT (id) DO NOTHING;

-- #region [contact] /contact attachments (Decision #276)
-- What a /contact request carries: pictures, PDFs and plain text, 10 MiB each. Operator read; written
-- only by the contact upload pipeline after the quarantine sniff (00002017). Mirrored by
-- `BUCKETS.contact` (@projective/types/files), which the dropzone reads its limits from.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'contact',
        'contact',
        false,
        10485760,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'text/plain']
    ) ON CONFLICT (id) DO NOTHING;
-- #endregion

-- #region [data_exports] a person's copy of their own data (Decision #450)
-- One ZIP per org.data_export_requests row at `{user_id}/{request_id}.zip`, written and removed by the
-- data export job alone. No storage policy at all (00002017): the service role mints a short-lived
-- download link only after the request door has read the row under the person's own JWT.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'data_exports',
        'data_exports',
        false,
        52428800,
        ARRAY['application/zip']
    ) ON CONFLICT (id) DO NOTHING;
-- #endregion

-- #region [audit_packs] a project's audit pack (LEGAL LG5, Decision #646)
-- One ZIP per projects.audit_packs row at `{project_id}/{pack_id}.zip`, written and removed by the
-- `legal-audit-packs` job alone. No storage policy at all (00002017): the app streams it to the pack's
-- requester only after projects.get_audit_pack_download has read it under their own JWT.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'audit_packs',
        'audit_packs',
        false,
        52428800,
        ARRAY['application/zip']
    ) ON CONFLICT (id) DO NOTHING;
-- #endregion

-- #region [originals] sale originals, frozen at publish (Decision #488, ruling A6)
-- `{product_id}/{version_id}/{file_id}`: a published product version's files, copied here by the
-- catalogue publish path as the service role and streamed to a buyer only by
-- `/api/downloads/[entitlement]/[fileId]` after the entitlement gate. No storage policy at all
-- (00002017), like `verification`: no JWT reaches a sale original by any path, a compromised seller
-- session included. Any type, and the seller's library's 2 GiB ceiling, since that is where the bytes
-- come from; a file is frozen here only once it passed the sale-original check (Decisions #658, #659).
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'originals',
        'originals',
        false,
        2147483648,
        NULL
    ) ON CONFLICT (id) DO NOTHING;
-- #endregion

-- #region [evidence] a reported file's bytes, frozen at filing (T&S R1)
-- `{report_id}/{file_id}`: the copy ReportsBackendService takes when a file is reported, so deleting
-- or replacing the original changes nothing a reviewer sees. No storage policy at all (00002017),
-- like `verification`: only the service role reads or writes it. Any type, up to the platform's
-- 50 MiB object ceiling, because the bytes are whatever the reported library file held.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'evidence',
        'evidence',
        false,
        52428800,
        NULL
    ) ON CONFLICT (id) DO NOTHING;
-- #endregion

-- #endregion

-- #region Public edge-cached buckets

-- Misc public assets (legacy general bucket). Public read; service-role write. Raster only: an SVG is
-- markup a browser executes, and re-hosted link favicons are raster (link-favicon.ts).
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'public_assets',
        'public_assets',
        true,
        10485760,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
    ) ON CONFLICT (id) DO NOTHING;

-- Profile / team / business / enterprise branding: avatars, banners, logos. Public read; service-role write.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'avatars',
        'avatars',
        true,
        5242880,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
    ) ON CONFLICT (id) DO NOTHING;

-- Marketplace storefront media: product images + service showcase. Public read; service-role write.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'catalogue',
        'catalogue',
        true,
        10485760,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
    ) ON CONFLICT (id) DO NOTHING;

-- A profile's showcase: the six-slot hero carousel — stills AND full-length videos, which is why it
-- is not `avatars` (images only, 5 MiB) — and a portfolio piece's items, glTF 3D models included
-- (Decision #688). Public read; written ONLY by the media pipeline (service
-- role) after the quarantine scan — see 00002017. Anchored like `avatars`: `{entity_id}/...`.
-- 50 MiB is the platform's global object ceiling (config.toml [storage] file_size_limit), so a
-- larger bucket limit would be unenforceable anyway.
INSERT INTO
    storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
        'showcase',
        'showcase',
        true,
        52428800,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime',
              'model/gltf-binary', 'model/gltf+json']
    ) ON CONFLICT (id) DO NOTHING;

-- #endregion
