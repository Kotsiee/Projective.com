import { z } from "zod";

/**
 * files.storage — the Zod SSOT for the Supabase Storage layout.
 *
 * One typed map of every bucket, its access tier / size / MIME limits, and the path conventions the
 * RLS policies key on. This is the single source of truth the app, the `@projective/backend`
 * services, and any upload/download helper share, so no code hardcodes a bucket id or hand-builds a
 * path that can drift from the database. It mirrors — and must stay in lockstep with — the two
 * migrations and the doc:
 *   - `supabase/migrations/00005040_seed_storage_buckets.sql`  (bucket seed: ids, limits, MIME)
 *   - `supabase/migrations/00002017_policies_storage.sql`      (per-bucket RLS contract)
 *   - `documentation/database/files/Storage.md`                (the human-readable architecture)
 *
 * THE INVARIANT: the first path segment of every object is the RLS anchor
 * (`(storage.foldername(name))[1]` in the policies). The builders below always emit that anchor
 * first, so a path produced here is guaranteed to satisfy the matching policy. Outside `quarantine`
 * those policies only read: the service role is every other bucket's only writer.
 *
 * Only enum/primitive Zod is used so the module is stable across Zod majors (matching
 * `community/newsletter.ts`, `explore/items.ts`).
 */

// #region Buckets

/** Every storage bucket id, matching the `00005040` seed exactly. */
export const StorageBucket = z.enum([
	"quarantine",
	"project",
	"messages",
	"personal",
	"invoices",
	"verification",
	"public_assets",
	"avatars",
	"catalogue",
	"workspace",
	"showcase",
	"contact",
	"data_exports",
	"audit_packs",
	"originals",
	"evidence",
]);
export type StorageBucket = z.infer<typeof StorageBucket>;

/**
 * Access tier of a bucket.
 * - `public`  — object URLs are edge-cached and world-readable; the service role writes.
 * - `private` — read via short-lived signed URLs; RLS governs read; the service role writes
 *   (`quarantine` alone takes the uploader's own write).
 * - `service` — service-role ONLY; no `authenticated` policy exists (KYC/KYB).
 */
export const StorageAccess = z.enum(["public", "private", "service"]);
export type StorageAccess = z.infer<typeof StorageAccess>;

const MiB = 1024 * 1024;

/**
 * The bucket ceiling a file sold as a product needs (ruling A7, Decision #657): 2 GiB, on every bucket
 * such a file passes through (`quarantine` → `personal` / `workspace` → `originals`). It is not what
 * an upload may be: an ordinary library upload stays at {@link LIBRARY_UPLOAD_MAX_BYTES}, and a sale
 * original's own ceiling is `saleOriginalMaxBytes` (`@projective/types/catalogue`).
 */
export const SALE_ORIGINAL_BUCKET_BYTES = 2048 * MiB;

/**
 * The largest file an ordinary library upload takes: the `/files` hub, the media picker's documents,
 * and every file that is not declared as one sold as a product (MARKETPLACE SC9 phase 2). The buckets
 * themselves allow more (see {@link SALE_ORIGINAL_BUCKET_BYTES}), so this is what the upload steps check.
 */
export const LIBRARY_UPLOAD_MAX_BYTES = 50 * MiB;

/** Common image MIME set for branding / storefront media. */
const IMAGE_MIME = [
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
] as const;

/** Static description of one bucket — kept identical to the seed migration. */
export interface BucketMeta {
	/** Access tier governing read visibility. */
	readonly access: StorageAccess;
	/** Per-bucket max object size in bytes (the seed's `file_size_limit`). */
	readonly maxBytes: number;
	/** Allowed MIME types, or `null` for "any" (the seed's `allowed_mime_types`). */
	readonly allowedMime: readonly string[] | null;
	/** What the first path segment (`(storage.foldername(name))[1]`) means for this bucket. */
	readonly anchor: string;
	/** One-line purpose, mirroring `Storage.md`. */
	readonly purpose: string;
}

/**
 * The authoritative bucket registry. Reads should go through {@link bucketMeta}; this record is the
 * data behind it and the thing to diff against `00005040` if the two ever look out of sync.
 */
export const BUCKETS: Readonly<Record<StorageBucket, BucketMeta>> = {
	quarantine: {
		access: "private",
		maxBytes: SALE_ORIGINAL_BUCKET_BYTES,
		allowedMime: null,
		anchor: "user_id",
		purpose: "Virus-scan / MIME-validation landing zone for all uploads.",
	},
	project: {
		access: "private",
		maxBytes: 50 * MiB,
		allowedMime: null,
		anchor: "project_id",
		purpose: "Project / channel / stage collaboration files.",
	},
	messages: {
		access: "private",
		maxBytes: 50 * MiB,
		allowedMime: null,
		anchor: "thread_id",
		purpose: "Global DM / inbox attachments (not project-scoped).",
	},
	personal: {
		access: "private",
		maxBytes: SALE_ORIGINAL_BUCKET_BYTES,
		allowedMime: null,
		anchor: "user_id",
		purpose: "Owner-only drive: drafts, personal templates, work-in-progress.",
	},
	invoices: {
		access: "private",
		maxBytes: 20 * MiB,
		allowedMime: ["application/pdf"],
		anchor: "owner_id",
		purpose: "Wallet statements / invoices / receipts.",
	},
	verification: {
		access: "service",
		maxBytes: 20 * MiB,
		allowedMime: ["image/png", "image/jpeg", "image/webp", "application/pdf"],
		anchor: "subject_id",
		purpose: "KYC / KYB identity documents — service-role only.",
	},
	public_assets: {
		access: "public",
		maxBytes: 10 * MiB,
		allowedMime: [...IMAGE_MIME],
		anchor: "owner_id",
		purpose: "Misc public assets (general / legacy).",
	},
	avatars: {
		access: "public",
		maxBytes: 5 * MiB,
		allowedMime: [...IMAGE_MIME],
		anchor: "entity_id",
		purpose: "Profile / team / business / enterprise branding.",
	},
	catalogue: {
		access: "public",
		maxBytes: 10 * MiB,
		allowedMime: [...IMAGE_MIME],
		anchor: "seller_id",
		purpose: "Marketplace storefront media (products, service showcase).",
	},
	workspace: {
		access: "private",
		maxBytes: SALE_ORIGINAL_BUCKET_BYTES,
		allowedMime: null,
		anchor: "entity_id",
		purpose: "Entity-owned (team / business / enterprise) library assets for the /files hub.",
	},
	showcase: {
		access: "public",
		maxBytes: 50 * MiB,
		allowedMime: [...IMAGE_MIME, "video/mp4", "video/webm", "video/quicktime"],
		anchor: "entity_id",
		purpose: "Profile showcase stills and videos — written only by the media pipeline.",
	},
	contact: {
		access: "private",
		maxBytes: 10 * MiB,
		allowedMime: [...IMAGE_MIME, "application/pdf", "text/plain"],
		anchor: "user_id",
		purpose:
			"Files attached to a /contact request (Decision #276) — written only by the upload pipeline, read by operators.",
	},
	data_exports: {
		access: "service",
		maxBytes: 50 * MiB,
		allowedMime: ["application/zip"],
		anchor: "user_id",
		purpose:
			"A person's copy of their own data (Decision #450) — written and removed by the export job, downloaded through a link minted per read.",
	},
	audit_packs: {
		access: "service",
		maxBytes: 50 * MiB,
		allowedMime: ["application/zip"],
		anchor: "project_id",
		purpose:
			"A project's audit pack (LEGAL LG5, Decision #646) — written and removed by the audit pack job, streamed to its requester per read.",
	},
	originals: {
		access: "service",
		maxBytes: SALE_ORIGINAL_BUCKET_BYTES,
		allowedMime: null,
		anchor: "product_id",
		purpose:
			"Sale originals frozen at publish (Decision #488, ruling A6) — copied in by the catalogue service, streamed only by the entitlement gate.",
	},
	evidence: {
		access: "service",
		maxBytes: 50 * MiB,
		allowedMime: null,
		anchor: "report_id",
		purpose:
			"A reported file's bytes, frozen at filing (T&S R1) — copied in by the reports service, read only by the service role for a reviewer.",
	},
};

/** Typed accessor for a bucket's metadata. */
export function bucketMeta(bucket: StorageBucket): BucketMeta {
	return BUCKETS[bucket];
}

// #endregion

// #region Renditions

/**
 * The rendition sizes the media proxy (`mediaProxyHref`) can serve in place of the original (images
 * only). Private bytes reach a browser only through the proxy, never by a signed URL
 * (`ASSET_DELIVERY_ARCHITECTURE.md` §5.3).
 */
export const FILE_OBJECT_TIERS = ["sm", "md", "lg"] as const;
export type FileObjectTier = typeof FILE_OBJECT_TIERS[number];

// #endregion

// #region Location shape + helpers

/** A resolved storage location: the bucket plus the object path WITHIN it (no leading slash). */
export interface StorageLocation {
	readonly bucket: StorageBucket;
	/** Object path relative to the bucket — its first segment is the RLS anchor. */
	readonly path: string;
}

/** The branding entity kinds that own an `avatars/` prefix. */
export const AvatarEntity = z.enum([
	"users",
	"teams",
	"businesses",
	"enterprises",
]);
export type AvatarEntity = z.infer<typeof AvatarEntity>;

/** Join path segments into a bucket-relative object path (drops empty segments, trims slashes). */
function join(...segments: Array<string | number>): string {
	return segments
		.map((s) => String(s).replace(/^\/+|\/+$/g, ""))
		.filter((s) => s.length > 0)
		.join("/");
}

/**
 * The RLS anchor of an object path — the first path segment the storage policies check via
 * `(storage.foldername(name))[1]`. Returns `null` for an empty/rootless path.
 */
export function rlsAnchor(path: string): string | null {
	return join(path).split("/")[0] || null;
}

// #endregion

// #region Path builders — each emits the RLS anchor first, matching Storage.md

/** `quarantine/{userId}/{uploadSessionId}/{filename}` — the mandatory upload entry point. */
export function quarantineLocation(
	userId: string,
	uploadSessionId: string,
	filename: string,
): StorageLocation {
	return { bucket: "quarantine", path: join(userId, uploadSessionId, filename) };
}

/** `project/{projectId}/...segments` — gated by `projects.has_project_access(projectId)`. */
export function projectLocation(
	projectId: string,
	...segments: Array<string | number>
): StorageLocation {
	return { bucket: "project", path: join(projectId, ...segments) };
}

/** `project/{projectId}/stages/{stageId}/submissions/{submissionId}/{filename}`. */
export function stageSubmissionLocation(
	projectId: string,
	stageId: string,
	submissionId: string,
	filename: string,
): StorageLocation {
	return projectLocation(
		projectId,
		"stages",
		stageId,
		"submissions",
		submissionId,
		filename,
	);
}

/** `project/{projectId}/channels/{channelId}/attachments/{attachmentId}/{filename}`. */
export function channelAttachmentLocation(
	projectId: string,
	channelId: string,
	attachmentId: string,
	filename: string,
): StorageLocation {
	return projectLocation(
		projectId,
		"channels",
		channelId,
		"attachments",
		attachmentId,
		filename,
	);
}

/** `messages/{threadId}/{messageId}/{filename}` — gated by `comms.dm_participants` membership. */
export function messageAttachmentLocation(
	threadId: string,
	messageId: string,
	filename: string,
): StorageLocation {
	return { bucket: "messages", path: join(threadId, messageId, filename) };
}

/** `personal/users/{userId}/...segments` — owner-only. */
export function personalLocation(
	userId: string,
	...segments: Array<string | number>
): StorageLocation {
	return { bucket: "personal", path: join("users", userId, ...segments) };
}

/**
 * `workspace/{entityId}/...segments` — the entity-owned counterpart of {@link personalLocation}.
 *
 * The anchor is the TEAM / BUSINESS / ENTERPRISE id, not a user id: the storage policies gate on
 * active membership of that entity, so a personal-bucket path would both mis-name the object and
 * resolve against the wrong predicate (`personal` is anchored on `auth.uid()`).
 */
export function workspaceLocation(
	entityId: string,
	...segments: Array<string | number>
): StorageLocation {
	return { bucket: "workspace", path: join(entityId, ...segments) };
}

/** `invoices/{ownerId}/{period}/{filename}` — owner read; service-role write. */
export function invoiceLocation(
	ownerId: string,
	period: string,
	filename: string,
): StorageLocation {
	return { bucket: "invoices", path: join(ownerId, period, filename) };
}

/** `verification/{subjectId}/{documentType}/{filename}` — service-role ONLY. */
export function verificationLocation(
	subjectId: string,
	documentType: string,
	filename: string,
): StorageLocation {
	return {
		bucket: "verification",
		path: join(subjectId, documentType, filename),
	};
}

/** `avatars/{entity}/{entityId}/{filename}` — public read; service-role write. */
export function avatarLocation(
	entity: AvatarEntity,
	entityId: string,
	filename: string,
): StorageLocation {
	return { bucket: "avatars", path: join(entity, entityId, filename) };
}

/** `catalogue/{sellerId}/{listingId}/...segments` — public read; service-role write. */
export function catalogueLocation(
	sellerId: string,
	listingId: string,
	...segments: Array<string | number>
): StorageLocation {
	return { bucket: "catalogue", path: join(sellerId, listingId, ...segments) };
}

/** `public_assets/{ownerId}/...segments` — public read; service-role write. */
export function publicAssetLocation(
	ownerId: string,
	...segments: Array<string | number>
): StorageLocation {
	return { bucket: "public_assets", path: join(ownerId, ...segments) };
}

/**
 * Where the media pipeline keeps a person's LIBRARY original once it has left quarantine:
 * `personal/users/{userId}/library/{assetId}/{filename}`. The asset id is its own directory so the
 * WebP tiers (`files/variants.ts` `variantObjectPath`) sit beside the original without a name clash.
 */
export function libraryLocation(
	userId: string,
	assetId: string,
	filename: string,
): StorageLocation {
	return personalLocation(userId, "library", assetId, filename);
}

/**
 * Where a `/contact` request's attachment lives once it has left quarantine (Decision #276):
 * `contact/{userId}/{assetId}/{filename}`. Anchored on the uploader, written only by the upload
 * pipeline (service role) and read by operators (`security.is_admin()`, 00002017) — the uploader's
 * own library never lists it (`files.items.purpose = 'contact'`).
 */
export function contactLocation(
	userId: string,
	assetId: string,
	filename: string,
): StorageLocation {
	return { bucket: "contact", path: join(userId, assetId, filename) };
}

/** `data_exports/{userId}/{requestId}.zip` — service-role ONLY (Decision #450). */
export function dataExportLocation(userId: string, requestId: string): StorageLocation {
	return { bucket: "data_exports", path: join(userId, `${requestId}.zip`) };
}

/** `audit_packs/{projectId}/{packId}.zip` — service-role ONLY (LEGAL LG5, Decision #646). */
export function auditPackLocation(projectId: string, packId: string): StorageLocation {
	return { bucket: "audit_packs", path: join(projectId, `${packId}.zip`) };
}

/**
 * Where one file of a published product version lives (Decision #488, ruling A6):
 * `originals/{productId}/{versionId}/{fileId}` — service-role ONLY, no storage policy at all. The
 * display name is not part of the key: the version's manifest carries it, and a buyer's download
 * names the file from there, so no seller-typed string ever reaches a storage path.
 */
export function originalLocation(
	productId: string,
	versionId: string,
	fileId: string,
): StorageLocation {
	return { bucket: "originals", path: join(productId, versionId, fileId) };
}

/**
 * Where one file of a frozen session plan version lives (MARKETPLACE SC12, Decision #638 (1)):
 * `originals/sessions/{blueprintId}/{versionId}/{fileId}`, beside the products' and as private. The
 * `sessions/` prefix keeps a blueprint's id out of the products' namespace.
 */
export function sessionOriginalLocation(
	blueprintId: string,
	versionId: string,
	fileId: string,
): StorageLocation {
	return { bucket: "originals", path: join("sessions", blueprintId, versionId, fileId) };
}

/** `evidence/{reportId}/{fileId}` — a reported file's frozen copy; service-role ONLY (T&S R1). */
export function evidenceLocation(reportId: string, fileId: string): StorageLocation {
	return { bucket: "evidence", path: join(reportId, fileId) };
}

/**
 * `evidence/vault/{disputeId}/{fileId}` — a ticket dispute's Evidence Vault copy of a submitted file,
 * frozen as the case was raised; service-role ONLY, under `finance.dispute_vaults.object_prefix`
 * (PROJECTS EX3).
 */
export function vaultLocation(disputeId: string, fileId: string): StorageLocation {
	return { bucket: "evidence", path: join("vault", disputeId, fileId) };
}

/**
 * Where a public RENDITION lives — the cropped copy cut for one surface:
 * `{bucket}/{ownerId}/{surface}/{renditionId}/{filename}`, anchored on the OWNING entity (a user, or
 * the team / business / enterprise whose profile it is) exactly as the seeded branding assets
 * are. `avatars` for the profile photo, `showcase` for a showcase slot.
 */
export function renditionLocation(
	bucket: "avatars" | "showcase",
	ownerId: string,
	renditionId: string,
	filename: string,
): StorageLocation {
	return { bucket, path: join(ownerId, bucket === "avatars" ? "avatar" : "showcase", renditionId, filename) };
}

// #endregion
