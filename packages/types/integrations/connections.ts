import { z } from "zod";
import { timestamp, uuid } from "./common.ts";
import {
	IntegrationProviderSchema,
	ProviderCategory,
	ProviderKind,
	providerSlug,
} from "./providers.ts";
import { AssetItemSchema } from "../files/assets.ts";
import { AssetFolderSchema } from "../files/folders.ts";

/**
 * User CONNECTIONS — a user's stored authorization to act on their behalf at a provider, and the
 * consent trail around it.
 *
 * ⚠️ **No secret ever appears in this file.** The token vault (`integrations.connection_secrets`)
 * and every operational table (sync state, webhooks) are service-role only and have NO client shape
 * — a client never sees them. {@link UserConnectionSchema} mirrors `v_my_connections`, the
 * definer view that physically cannot project a token column.
 *
 * **Dependency direction (verified, one-way):** {@link DriveBrowsePageSchema} is projected over the
 * files domain's `AssetItem` / `AssetFolder`, so `integrations → files` is a real edge. Nothing under
 * `packages/types/files/**` imports this domain, and nothing there may start to — browsing a connected
 * drive must return the SAME row shape the hub already renders, or the picker needs a second card
 * family and the two drift. That is why the files domain keeps its own local vocabularies for anything
 * it would otherwise reach back for: `ExternalRef.providerSlug` is a bounded string rather than
 * `ProviderSlug`.
 * Closing that edge would be the TDZ crash class recorded in Decision #49, not a style problem.
 *
 * @module
 */

// #region Vocabulary
/**
 * `integrations.connection_status` — the connection STATE MACHINE. `pending` (consent started, not
 * finished) → `active` → `degraded` (refresh failing but recoverable) → `expired` (recoverable by a
 * refresh) / `revoked` (terminal, needs fresh consent) / `disconnected` (user removed) / `error`.
 * The settings UI shows "reconnect" for the non-`active` recoverable states rather than silently
 * failing.
 */
export const ConnectionStatus = z.enum([
	"pending",
	"active",
	"degraded",
	"expired",
	"revoked",
	"disconnected",
	"error",
]);
export type ConnectionStatus = z.infer<typeof ConnectionStatus>;

/**
 * `integrations.sync_direction`. `inbound` (busy time read from a primary calendar) is the default.
 * `bidirectional` adds a separate Projective calendar: two one-way flows, so there is no echo and no
 * conflict to resolve (Decision #383, ruling R3).
 */
export const SyncDirection = z.enum(["inbound", "outbound", "bidirectional"]);
export type SyncDirection = z.infer<typeof SyncDirection>;

/** `integrations.connection_action` — the consent-trail vocabulary. */
export const ConnectionAction = z.enum([
	"connected",
	"reconnected",
	"refreshed",
	"refresh_failed",
	/** The vault key's rotation re-sealed the row under the active key (CFG2). */
	"rewrapped",
	"scope_changed",
	"sync_started",
	"sync_completed",
	"sync_failed",
	"webhook_registered",
	"webhook_renewed",
	"webhook_expired",
	"expired",
	"revoked",
	"error",
	"synced",
]);
export type ConnectionAction = z.infer<typeof ConnectionAction>;
// #endregion

// #region Rows
/**
 * A row of `integrations.v_my_connections` — the caller's own connections, token columns excluded
 * by construction. This is the ONLY connection shape a client ever sees.
 */
export const UserConnectionSchema = z.object({
	id: uuid,
	userId: uuid,
	providerSlug: providerSlug,
	providerLabel: z.string().max(60),
	providerCategory: ProviderCategory,
	providerCapabilities: z.array(ProviderKind),
	status: ConnectionStatus,
	/** What this consent actually granted — may be narrower than the provider's capabilities. */
	grantedKinds: z.array(ProviderKind),
	grantedScopes: z.array(z.string().max(200)),
	syncDirection: SyncDirection,
	/** Which account at the far end is linked — one user may connect several accounts per provider. */
	externalAccountId: z.string().max(200).nullable(),
	externalAccountLabel: z.string().max(200).nullable(),
	/** Cached, non-secret token expiry so the UI can warn before a refresh is needed. */
	tokenExpiresAt: timestamp.nullable(),
	lastSyncedAt: timestamp.nullable(),
	lastError: z.string().max(500).nullable(),
	errorCount: z.number().int(),
	/**
	 * Non-secret, per-connection settings the adapter needs and OAuth does not carry — an S3 endpoint
	 * and bucket, a Frame.io team id, a Drive shared-drive id. `null` when the provider needs none.
	 *
	 * Deliberately a flat scalar record, not a nested shape: it is projected straight out of a `jsonb`
	 * column, and every provider wants different keys. A provider that needs structure parses this
	 * against its OWN schema (see {@link S3ConnectionConfigSchema}) rather than widening this one.
	 *
	 * ⚠️ Never a credential. Secrets live only in `integrations.connection_secrets`, which is
	 * service-role and has no client shape — a key that appeared here would be projected by
	 * `v_my_connections` straight to a client.
	 */
	config: z.record(
		z.string().max(80),
		z.union([z.string().max(600), z.number(), z.boolean()]),
	).nullable(),
	connectedAt: timestamp.nullable(),
	revokedAt: timestamp.nullable(),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type UserConnection = z.infer<typeof UserConnectionSchema>;

/** A row of `integrations.connection_audit` — the consent trail. */
export const ConnectionAuditEntrySchema = z.object({
	id: uuid,
	connectionId: uuid.nullable(),
	userId: uuid,
	providerSlug: providerSlug,
	action: ConnectionAction,
	detail: z.string().max(500).nullable(),
	createdAt: timestamp,
});
export type ConnectionAuditEntry = z.infer<typeof ConnectionAuditEntrySchema>;
// #endregion

// #region Payloads
/** Start an OAuth consent for a provider. The redirect + state are minted server-side. */
export const StartConnectionSchema = z.object({
	providerSlug: providerSlug,
	/** Which capabilities the consent should ask for; defaults to the provider's full set. */
	kinds: z.array(ProviderKind).max(12).optional(),
	/** Read-only by default; a connector may request write/two-way where supported. */
	syncDirection: SyncDirection.optional(),
	/** Where to return the user after consent (a same-origin path, validated server-side). */
	returnTo: z.string().max(400).optional(),
});
export type StartConnection = z.infer<typeof StartConnectionSchema>;

/** Revoke a stored authorization. Terminal — reconnecting requires a fresh consent. */
export const RevokeConnectionSchema = z.object({ connectionId: uuid });
export type RevokeConnection = z.infer<typeof RevokeConnectionSchema>;

/** Turn a connection's separate Projective calendar on (`bidirectional`) or off (`inbound`). */
export const SetSyncDirectionSchema = z.object({
	connectionId: uuid,
	syncDirection: SyncDirection.exclude(["outbound"]),
});
export type SetSyncDirection = z.infer<typeof SetSyncDirectionSchema>;

/** The connections panel payload (Settings → Integrations). */
export const ConnectionsViewSchema = z.object({
	providers: z.array(IntegrationProviderSchema),
	connections: z.array(UserConnectionSchema),
	/** Convenience projections of `integrations.fn_has_capability`. */
	hasCalendar: z.boolean(),
	hasConferencing: z.boolean(),
	/** The slug that would mint a room today (`integrations.fn_conferencing_provider`), or null. */
	activeConferencingProvider: providerSlug.nullable(),
});
export type ConnectionsView = z.infer<typeof ConnectionsViewSchema>;
// #endregion

// #region Provider configuration
/**
 * The `config` shape an `s3` connection carries.
 *
 * S3 is the one storage connector with no authorization server, so everything an adapter needs to
 * address the bucket has to be stated up front rather than discovered from a token. Parse a
 * connection's `config` against this before using it; the generic scalar record on
 * {@link UserConnectionSchema} deliberately does not encode these keys, because a second provider's
 * config would then have to satisfy them too.
 *
 * The credential is tiered by where the bucket lives (Decision #314): an AWS bucket (no `endpoint`) is
 * reached ONLY by assuming the customer's IAM role (`roleArn`) through STS, so no long-lived AWS key
 * is ever stored; an S3-compatible endpoint (R2, MinIO, B2, Wasabi — none has STS) signs with the key
 * pair sealed in the vault, and names no role.
 *
 * ⚠️ There is no access key or secret here. Those are `integrations.connection_secrets` and never
 * cross to a client.
 */
export const S3ConnectionConfigSchema = z.object({
	/**
	 * Custom endpoint for an S3-compatible provider (R2, MinIO, Wasabi); absent or `null` = AWS. Absent
	 * is the form a projected config actually takes — `config` is a flat scalar record with no `null`.
	 */
	endpoint: z.string().max(400).nullish(),
	/** A region id; for AWS it is part of the hostname, so nothing but `a–z 0–9 -` is accepted. */
	region: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
	/** A bucket name — never `/ ? # @ :`, which would change the host a virtual-hosted request reaches. */
	bucket: z.string().min(3).max(63).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*[A-Za-z0-9]$/),
	/** Key prefix the connection is scoped to — the tenant boundary within a shared bucket. */
	prefix: z.string().max(400),
	/**
	 * Address objects as `endpoint/bucket/key` instead of `bucket.endpoint/key`. Required by most
	 * self-hosted S3-compatible servers, where the virtual-host form has no DNS to resolve.
	 */
	pathStyle: z.boolean(),
	/**
	 * The customer's IAM role Projective assumes for an AWS bucket — required exactly when there is no
	 * `endpoint`. Its trust policy names Projective's account and this connection's external id.
	 */
	roleArn: z.string().max(600).regex(
		/^arn:aws(?:-cn|-us-gov)?:iam::\d{12}:role\/(?:[\w+=,.@-]+\/)*[\w+=,.@-]{1,64}$/,
	).nullish(),
}).refine((c) => !!c.endpoint || !!c.roleArn, {
	path: ["roleArn"],
	message: "An AWS bucket is reached by assuming an IAM role: name the role's ARN.",
}).refine((c) => !c.endpoint || !c.roleArn, {
	path: ["roleArn"],
	message: "A role ARN is AWS-only; an S3-compatible endpoint signs with its own key pair.",
});
export type S3ConnectionConfig = z.infer<typeof S3ConnectionConfigSchema>;

/**
 * What opening an S3 connection answers (Decision #314): the pending connection, and what an AWS
 * role's trust policy must name before any bucket is reached.
 */
export const S3ConnectionStartSchema = z.object({
	connectionId: uuid,
	/** `projective-{connectionId}`, derived and never typed in: the confused-deputy guard. */
	externalId: z.string().max(80),
	/** Projective's AWS account for the trust policy; `null` where AWS buckets are not enabled. */
	platformAccountId: z.string().regex(/^\d{12}$/).nullable(),
});
export type S3ConnectionStart = z.infer<typeof S3ConnectionStartSchema>;

/**
 * Finish a pending S3 connection. An S3-compatible endpoint signs with its own key pair, which is
 * sealed in the vault and never projected; an AWS bucket is reached by its role and takes none.
 */
export const SaveS3ConnectionSchema = z.object({
	connectionId: uuid,
	config: S3ConnectionConfigSchema,
	keys: z.object({
		accessKeyId: z.string().min(1).max(128),
		secretAccessKey: z.string().min(1).max(256),
	}).nullable(),
}).refine((s) => !!s.config.endpoint === (s.keys !== null), {
	path: ["keys"],
	message: "An S3-compatible endpoint needs its key pair; an AWS bucket takes none.",
});
export type SaveS3Connection = z.infer<typeof SaveS3ConnectionSchema>;

/**
 * The `config` a `google_drive` connection carries. `driveId` scopes it to one shared drive (whose id
 * is also its root folder's); absent = the person's My Drive.
 */
export const GoogleDriveConnectionConfigSchema = z.object({
	driveId: z.string().min(1).max(200).optional(),
});
export type GoogleDriveConnectionConfig = z.infer<typeof GoogleDriveConnectionConfigSchema>;

/**
 * The `config` a `dropbox` connection carries. `rootNamespaceId` points it at a team space's root
 * (sent as `Dropbox-API-Path-Root`); absent = the member's own root.
 */
export const DropboxConnectionConfigSchema = z.object({
	rootNamespaceId: z.string().regex(/^[0-9]{1,20}$/).optional(),
});
export type DropboxConnectionConfig = z.infer<typeof DropboxConnectionConfigSchema>;

/**
 * The `config` an `onedrive` connection carries. `driveId` addresses a SharePoint document library, or
 * any other drive the grant reaches; absent = the person's own OneDrive.
 */
export const OneDriveConnectionConfigSchema = z.object({
	driveId: z.string().min(1).max(200).optional(),
});
export type OneDriveConnectionConfig = z.infer<typeof OneDriveConnectionConfigSchema>;

/**
 * The `config` a `frameio` connection carries. Frame.io V4 addresses everything under an account and
 * roots a tree at a project's root folder, so a connection names its account and either ONE project
 * (whose root is the connection's root) or a workspace (whose projects become the root's folders).
 */
export const FrameIoConnectionConfigSchema = z.object({
	accountId: z.string().min(1).max(80),
	workspaceId: z.string().min(1).max(80).optional(),
	projectId: z.string().min(1).max(80).optional(),
}).refine((c) => c.workspaceId !== undefined || c.projectId !== undefined, {
	message: "A Frame.io connection names a workspace or a project.",
});
export type FrameIoConnectionConfig = z.infer<typeof FrameIoConnectionConfigSchema>;
// #endregion

// #region Drive browsing
/**
 * Browse one level of a connected drive.
 *
 * `folderId` is the provider's OWN id (a Drive file id, a Frame.io asset id) and `path` the
 * slash-delimited key prefix used by providers that have no folder objects at all (S3). Both are
 * accepted because the two families genuinely address a location differently, and normalising one into
 * the other would either invent ids or lose the prefix.
 */
export const DriveBrowseParamsSchema = z.object({
	connectionId: uuid,
	/** The provider's folder id; `null`/absent = the drive root. */
	folderId: z.string().max(200).nullable().optional(),
	/** A key prefix, for prefix-addressed providers; `null`/absent = the root. */
	path: z.string().max(1024).nullable().optional(),
	/** The provider's own paging token, passed back verbatim — never re-derived. */
	cursor: z.string().max(600).nullable().optional(),
	limit: z.number().int().min(1).max(200).optional(),
});
export type DriveBrowseParams = z.infer<typeof DriveBrowseParamsSchema>;

/**
 * One level of a connected drive, projected into the SAME shapes the `/files` hub already renders.
 *
 * Returning `AssetItem` / `AssetFolder` rather than a connector-specific row is the whole point: the
 * picker, the grid, the table and the preview modal are then literally the same components, and a
 * mounted Drive file and a hub-native upload cannot drift apart in how they are drawn. A mounted entry
 * carries `source !== "supabase"`, its `external` back-reference, and `sizeBytes` counted against the
 * PROVIDER's quota, not ours (see `consumesQuota`).
 *
 * Paging is the provider's, not ours: `nextCursor` is their opaque token echoed back, because a
 * connector that pages by continuation token cannot be resumed from an id we invented.
 */
export const DriveBrowsePageSchema = z.object({
	entries: z.array(AssetItemSchema),
	folders: z.array(AssetFolderSchema),
	hasMore: z.boolean(),
	nextCursor: z.string().max(600).nullable(),
});
export type DriveBrowsePage = z.infer<typeof DriveBrowsePageSchema>;

/** The same-origin route that serves a connected object's preview picture. */
export const DRIVE_THUMBNAIL_ROUTE = "/api/files/drive-thumbnail";

/** The longest address an `AssetItem.thumbnailUrl` holds. */
const THUMBNAIL_HREF_MAX = 2000;

/**
 * `GET /api/files/drive-thumbnail` — one connected object's preview picture, read by the server under
 * the caller's own connection. `id` is the provider's own object id; `v` is the provider's change
 * token, carried only so a changed file gets a fresh address and the browser's cached copy is skipped.
 */
export const DriveThumbnailParamsSchema = z.object({
	connectionId: uuid,
	id: z.string().min(1).max(1024),
	v: z.string().max(120).nullable().optional(),
});
export type DriveThumbnailParams = z.infer<typeof DriveThumbnailParamsSchema>;

/**
 * The address a connected object's card draws its picture from, or `null` when it would not fit an
 * `AssetItem.thumbnailUrl` whole. Same-origin, so no reader's browser contacts the provider.
 */
export function driveThumbnailHref(
	connectionId: string,
	externalId: string,
	version?: string | null,
): string | null {
	const query = new URLSearchParams({ connectionId, id: externalId });
	if (version) query.set("v", version);
	const href = `${DRIVE_THUMBNAIL_ROUTE}?${query}`;
	return href.length <= THUMBNAIL_HREF_MAX ? href : null;
}
// #endregion

// #region Helpers
/** Does this connection currently authorize the given capability? Pure, total. */
export function connectionSupports(connection: UserConnection, kind: ProviderKind): boolean {
	return connection.status === "active" && connection.grantedKinds.includes(kind);
}

/** Is a connection in a state the user can recover by reconnecting (rather than a fresh consent)? */
export function connectionIsRecoverable(status: ConnectionStatus): boolean {
	return status === "expired" || status === "degraded";
}
// #endregion
