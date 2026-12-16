import { getFiles, postFiles } from "./api.ts";
import { toFieldErrors } from "./respond.ts";
import { apiFetch } from "@web/utils/api-client.ts";
import {
	type AssetFolder,
	type AssetItem,
	type AssetListPage,
	type AssetListParams,
	AssetListParamsSchema,
	type AssetOwnerType,
	type AssetTreeNode,
	type CopyAssets,
	CopyAssetsSchema,
	type CreateFolder,
	CreateFolderSchema,
	type CreateShare,
	CreateShareSchema,
	type DedupCheck,
	DedupCheckSchema,
	type DedupVerdict,
	type DeleteAssets,
	DeleteAssetsSchema,
	type DownloadEvent,
	type DownloadGuard,
	type DownloadHistoryPage,
	type DownloadVia,
	type InspectAsset,
	type ItemAccess,
	type AccessTargetList,
	type SetItemAccess,
	SetItemAccessSchema,
	type LinkAttach,
	LinkAttachSchema,
	type MoveAssets,
	MoveAssetsSchema,
	pathKey,
	type RenameAsset,
	RenameAssetSchema,
	type RenameFolder,
	RenameFolderSchema,
	type RevokeShare,
	RevokeShareSchema,
	type SetFolderColor,
	SetFolderColorSchema,
	type SetVisibility,
	SetVisibilitySchema,
	type ShareLink,
	type ShareResolution,
	type StorageQuota,
	type UploadComplete,
	UploadCompleteSchema,
	type UploadInit,
	UploadInitSchema,
	type UploadStatus,
	type UploadTicket,
} from "../types/file-types.ts";
import type { FilesResult } from "../types/results.ts";

/**
 * How a read of a file's access came out: the state, or why it isn't shown — no session, not the
 * viewer's to see (missing, unreadable), or a failure worth retrying.
 */
export type AccessRead =
	| { state: "ok"; access: ItemAccess }
	| { state: "signed-out" }
	| { state: "unavailable" }
	| { state: "error"; message: string };

/**
 * FilesService — the THIN client controller for the `/files` asset hub and the Asset Picker.
 *
 * A dumb object of named methods; each validates its input against the Zod SSOT, builds a query
 * string or a JSON payload, and forwards to `/api/files/*`, returning a soft {@link FilesResult}. It
 * holds no fixtures, no query logic and no arithmetic — the fat `FilesBackendService` owns the reads
 * AND the writes (mirrors `CatalogueService` / `WalletService`).
 *
 * **One method here corresponds to exactly one method there, under the same name**, so a reader
 * moving between the two halves never has to translate: `list` · `tree` · `item` · `inspect` · `quota` ·
 * `dedupCheck` · `uploadInit` · `uploadComplete` · `attachLink` · `createFolder` · `rename` ·
 * `renameFolder` · `move` · `copy` · `remove` · `setVisibility` · `createShare` · `revokeShare` · `resolveShare` · `downloadGuard` ·
 * `recordDownload` · `history` · `access` · `setAccess` · `accessTargets`. The payload type is the fat method's payload verbatim — the routes
 * put it in `data` unwrapped, so there is no per-endpoint envelope to remember.
 *
 * **Validation happens BEFORE the network call, and that is the point of it.** A malformed payload
 * that reaches the route comes back as a 422 the island then has to interpret; validating here turns
 * the same mistake into a synchronous field-keyed error with no round trip, no spinner and no
 * partially-applied bulk mutation. The server re-validates regardless — this is a courtesy to the
 * person typing, never a security boundary, and nothing here is trusted by the route.
 *
 * **Identity is never sent from the client, and the owner in a payload is a REQUEST rather than the
 * answer.** No method here takes an `actorId`: `downloadGuard` and `recordDownload` take an actor on
 * the FAT side and the thin route supplies it from the session, because a client-supplied one would
 * let anyone write a download into someone else's ledger or ask whether somebody else had taken a
 * copy. The same rule covers every mutation — `uploadInit`, `attachLink` and `createFolder` still
 * carry an `ownerType`/`ownerId`, but the route acts as the session and the fat service writes only
 * into the library that context owns. So a payload owner is a destination the caller is asking for,
 * and being refused it is a normal outcome this client must be able to render.
 */

// #region Query building
/** Serialise the asset-list params into the `/api/files/list` query string (no leading `?`). */
export function buildListQuery(params: AssetListParams): string {
	const qs = new URLSearchParams();
	qs.set("scope", params.scope);
	if (params.subjectId) qs.set("subjectId", params.subjectId);
	if (params.channelId) qs.set("channelId", params.channelId);
	if (params.folderId) qs.set("folderId", params.folderId);
	if (params.path && params.path.length > 0) {
		// Each segment is encoded independently, so a folder literally named `a/b` cannot be read back
		// as the nested pair `["a", "b"]` — the same reason the SSOT's `pathKey` encodes before joining.
		qs.set("path", params.path.map(encodeURIComponent).join("/"));
	}
	if (params.sort) qs.set("sort", params.sort);
	if (params.dir) qs.set("dir", params.dir);
	if (params.kinds && params.kinds.length > 0) qs.set("kinds", params.kinds.join(","));
	if (params.categories && params.categories.length > 0) {
		qs.set("categories", params.categories.join(","));
	}
	if (params.sources && params.sources.length > 0) qs.set("sources", params.sources.join(","));
	if (params.visibility && params.visibility.length > 0) {
		qs.set("visibility", params.visibility.join(","));
	}
	if (params.query) qs.set("query", params.query);
	if (params.cursor) qs.set("cursor", params.cursor);
	if (params.limit) qs.set("limit", String(params.limit));
	return qs.toString();
}

/** A synchronous validation failure, shaped exactly like a route's 422 so callers branch once. */
function invalid<T>(
	error: {
		issues: ReadonlyArray<{ path: ReadonlyArray<string | number | symbol>; message: string }>;
	},
	message: string,
): FilesResult<T> {
	return { ok: false, message, errors: toFieldErrors(error) };
}
// #endregion

export const FilesService = {
	// #region Reads
	/**
	 * List one location: the assets, the child folders, the breadcrumb trail, the location's
	 * `readOnly` fact and — on a `hub` read — the owner's allowance, in one round trip.
	 */
	list(params: AssetListParams): Promise<FilesResult<AssetListPage>> {
		const parsed = AssetListParamsSchema.safeParse(params);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That file query is not valid."));
		}
		return getFiles<AssetListPage>(`/api/files/list?${buildListQuery(parsed.data)}`);
	},

	/**
	 * The navigation tree — the acting library, the mounted engagements and the drives. Whose tree it is
	 * comes from the session, so nothing is sent. With `workspace`, one team's or business's drive,
	 * which the server reads only through the caller's seat in it.
	 */
	tree(workspace?: { subjectId: string }): Promise<FilesResult<AssetTreeNode[]>> {
		const qs = workspace
			? `?${new URLSearchParams({ scope: "workspace", subjectId: workspace.subjectId })}`
			: "";
		return getFiles<AssetTreeNode[]>(`/api/files/tree${qs}`);
	},

	/** The nodes beneath a connected drive's folder or a mounted engagement, read when one is opened. */
	treeChildren(path: readonly string[]): Promise<FilesResult<AssetTreeNode[]>> {
		return getFiles<AssetTreeNode[]>(`/api/files/tree?path=${pathKey(path)}`);
	},

	/** One asset's full row (the preview modal's deep link, and a refresh after a mutation). */
	item(id: string): Promise<FilesResult<AssetItem>> {
		const qs = new URLSearchParams({ id });
		return getFiles<AssetItem>(`/api/files/item?${qs.toString()}`);
	},

	/**
	 * One asset's inspector DTO — what the preview modal mounts the inspector canvas from. `null` when
	 * the server answers 404 (missing, not readable, or a share slug that does not reach it); any other
	 * failure throws, so a caller can tell "nothing to show" from "try again".
	 */
	async inspect(id: string, share?: string | null): Promise<InspectAsset | null> {
		const qs = new URLSearchParams({ id });
		if (share) qs.set("share", share);
		const res = await apiFetch(`/api/files/inspect?${qs.toString()}`, {
			headers: { accept: "application/json" },
		});
		if (res.status === 404) return null;
		const body = await res.json().catch(() => null) as FilesResult<InspectAsset> | null;
		if (!res.ok || !body?.ok || !body.data) {
			throw new Error(body?.message ?? `The file could not be opened (${res.status}).`);
		}
		return body.data;
	},

	/**
	 * A library's storage allowance (the meter, the nudge and the upload pre-flight) — the acting
	 * library's when no owner is named; naming any other is refused.
	 */
	quota(ownerType?: AssetOwnerType, ownerId?: string): Promise<FilesResult<StorageQuota>> {
		const qs = ownerType && ownerId ? `?${new URLSearchParams({ ownerType, ownerId })}` : "";
		return getFiles<StorageQuota>(`/api/files/quota${qs}`);
	},
	// #endregion

	// #region Upload handshake
	/**
	 * Pre-flight a whole drop against the duplicate index — one round trip for up to `DEDUP_BATCH_MAX`
	 * files, answered BEFORE any bytes move, which is the only moment at which "you already have this"
	 * saves anybody anything.
	 *
	 * Verdicts come back positionally aligned with `input.fingerprints`.
	 */
	dedupCheck(input: DedupCheck): Promise<FilesResult<DedupVerdict[]>> {
		const parsed = DedupCheckSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That duplicate check is not valid."));
		}
		// A question about the index, not a change to it: the cached listings stay.
		return postFiles<DedupVerdict[]>("/api/files/dedup", parsed.data, { write: false });
	},

	/** Step 1 — declare the incoming file and receive a scoped, short-lived signed-URL ticket. */
	uploadInit(input: UploadInit): Promise<FilesResult<UploadTicket>> {
		const parsed = UploadInitSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That upload could not be started."));
		}
		return postFiles<UploadTicket>("/api/files/upload-init", parsed.data);
	},

	/**
	 * Step 3 — the object landed; finalise the row so it leaves `pending_upload`.
	 *
	 * Step 2 is not here on purpose: the browser PUTs the bytes straight at the ticket's `signedUrl`
	 * with the headers it returned. Routing a 500 MB body through a route handler would occupy a
	 * request worker for minutes and buy nothing.
	 */
	uploadComplete(input: UploadComplete): Promise<FilesResult<AssetItem>> {
		const parsed = UploadCompleteSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That upload could not be finalised."));
		}
		return postFiles<AssetItem>("/api/files/upload-complete", parsed.data);
	},

	/**
	 * Where one of the caller's uploads stands: a large file to sell is answered `202` by complete and
	 * checked in the background, so the browser asks here until it is done (Decision #659).
	 */
	uploadStatus(assetId: string): Promise<FilesResult<UploadStatus>> {
		return getFiles<UploadStatus>(`/api/files/upload-status?${new URLSearchParams({ assetId })}`);
	},

	/**
	 * Store a web link as a first-class asset.
	 *
	 * The SSOT's `https:`-only regex is a cheap gate, not the boundary — the server still has to
	 * resolve the host and refuse loopback / link-local / private ranges before it fetches the page
	 * for a title and favicon, because an unguarded ingest fetch is a textbook SSRF.
	 */
	attachLink(input: LinkAttach): Promise<FilesResult<AssetItem>> {
		const parsed = LinkAttachSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That link could not be attached."));
		}
		return postFiles<AssetItem>("/api/files/link", parsed.data);
	},
	// #endregion

	// #region Mutations
	/** Create a folder. `parentId: null` creates it at the library root. */
	createFolder(input: CreateFolder): Promise<FilesResult<AssetFolder>> {
		const parsed = CreateFolderSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That folder could not be created."));
		}
		return postFiles<AssetFolder>("/api/files/folder", parsed.data);
	},

	/** Rename one asset. The extension is preserved server-side — a person edits a name, not a type. */
	rename(input: RenameAsset): Promise<FilesResult<AssetItem>> {
		const parsed = RenameAssetSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That name is not valid."));
		}
		return postFiles<AssetItem>("/api/files/rename", parsed.data);
	},

	/** Rename a folder. A sibling of the same name is refused: a folder is addressed by its name. */
	renameFolder(input: RenameFolder): Promise<FilesResult<{ name: string }>> {
		const parsed = RenameFolderSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That name is not valid."));
		}
		return postFiles<{ name: string }>("/api/files/folder-rename", parsed.data);
	},

	/** Copy assets and folders into a folder of their own library; `null` is its root. */
	copy(input: CopyAssets): Promise<FilesResult<{ copied: number }>> {
		const parsed = CopyAssetsSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "Those files could not be copied."));
		}
		return postFiles<{ copied: number }>("/api/files/copy", parsed.data);
	},

	/** Move assets and folders into a folder. `targetFolderId: null` moves them to their library's root. */
	move(input: MoveAssets): Promise<FilesResult<{ moved: number }>> {
		const parsed = MoveAssetsSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "Those files could not be moved."));
		}
		return postFiles<{ moved: number }>("/api/files/move", parsed.data);
	},

	/**
	 * Delete assets and folders. Nothing is hard-deleted (root CLAUDE.md §5) — this stamps `deleted_at`,
	 * so the deletion is recoverable and a share link that pointed at the row stops resolving instead of
	 * failing loudly.
	 */
	remove(input: DeleteAssets): Promise<FilesResult<{ removed: number }>> {
		const parsed = DeleteAssetsSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "Those files could not be deleted."));
		}
		return postFiles<{ removed: number }>("/api/files/delete", parsed.data);
	},

	/** Set a folder's colour, or return it to the default with `null`. */
	setFolderColor(input: SetFolderColor): Promise<FilesResult<{ color: string | null }>> {
		const parsed = SetFolderColorSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That colour is not valid."));
		}
		return postFiles<{ color: string | null }>("/api/files/folder-color", parsed.data);
	},

	/**
	 * Change the privacy scope of assets and/or folders in ONE request.
	 *
	 * Both collections ride one payload because the control that raises them is one control: a person
	 * selecting a mixed set expects one answer, not two requests with a window in which half of their
	 * selection is public and half is not.
	 */
	setVisibility(input: SetVisibility): Promise<FilesResult<AssetItem[]>> {
		const parsed = SetVisibilitySchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That privacy change is not valid."));
		}
		return postFiles<AssetItem[]>("/api/files/visibility", parsed.data);
	},
	// #endregion

	// #region Sharing
	/** Mint a read-only share link over exactly one asset or one folder. */
	createShare(input: CreateShare): Promise<FilesResult<ShareLink>> {
		const parsed = CreateShareSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That share link could not be created."));
		}
		return postFiles<ShareLink>("/api/files/share-create", parsed.data);
	},

	/**
	 * Revoke a share link. Terminal — re-sharing mints a NEW slug, so a leaked URL stays dead.
	 *
	 * An unknown slug and an already-revoked one both answer `{ revoked: false }` with a 200, so the
	 * response cannot be used to probe whether a slug the caller does not hold exists.
	 */
	revokeShare(input: RevokeShare): Promise<FilesResult<{ revoked: boolean }>> {
		const parsed = RevokeShareSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "That share link could not be revoked."));
		}
		return postFiles<{ revoked: boolean }>("/api/files/share-revoke", parsed.data);
	},

	/** Who may open one file and how, as the viewer may know it (Decision #402). */
	async access(id: string): Promise<AccessRead> {
		try {
			const res = await apiFetch(`/api/files/access?${new URLSearchParams({ id }).toString()}`, {
				headers: { accept: "application/json" },
			});
			if (res.status === 401) return { state: "signed-out" };
			if (res.status === 403 || res.status === 404) return { state: "unavailable" };
			const body = await res.json().catch(() => null) as FilesResult<ItemAccess> | null;
			if (res.ok && body?.ok && body.data) return { state: "ok", access: body.data };
			return {
				state: "error",
				message: body?.message ?? `Who has access couldn't be loaded (${res.status}).`,
			};
		} catch {
			return { state: "error", message: "Network error — please try again." };
		}
	},

	/** Save one file's tier, member switch and grants in one write; answers the saved state. */
	setAccess(input: SetItemAccess): Promise<FilesResult<ItemAccess>> {
		const parsed = SetItemAccessSchema.safeParse(input);
		if (!parsed.success) {
			return Promise.resolve(invalid(parsed.error, "Those access changes are not valid."));
		}
		return postFiles<ItemAccess>("/api/files/access", parsed.data);
	},

	/** The teams, businesses and projects the viewer may grant a file to, narrowed by `q`. */
	accessTargets(q?: string): Promise<FilesResult<AccessTargetList>> {
		const query = q?.trim() ?? "";
		const qs = query ? `?${new URLSearchParams({ q: query }).toString()}` : "";
		return getFiles<AccessTargetList>(`/api/files/access-targets${qs}`);
	},

	/**
	 * Resolve a share slug.
	 *
	 * The SERVICE distinguishes not-found from expired from revoked from exhausted so an owner's audit
	 * and the platform's abuse metering can tell them apart; **the route collapses all four into one
	 * identical answer**, because a distinguishable failure confirms that a slug was real — the only
	 * bit an enumeration attack needs. A caller here must therefore treat every non-`ok` resolution as
	 * the same outcome and must never render which one it was.
	 */
	resolveShare(slug: string): Promise<FilesResult<ShareResolution>> {
		const qs = new URLSearchParams({ slug });
		return getFiles<ShareResolution>(`/api/files/share-resolve?${qs.toString()}`);
	},
	// #endregion

	// #region Downloads
	/**
	 * Whether the acting viewer has already taken a copy — asked before a download so the hub can
	 * offer the copy they have instead of silently handing over a second one.
	 *
	 * The actor is NOT sent: the route reads it from the session (see the module note). Only the
	 * anonymous share case carries a `deviceFingerprint`, which is an opaque rotating token and never
	 * derived from anything stable about the person or their network.
	 */
	downloadGuard(
		assetId: string,
		deviceFingerprint?: string | null,
	): Promise<FilesResult<DownloadGuard>> {
		const qs = new URLSearchParams({ assetId });
		if (deviceFingerprint) qs.set("device", deviceFingerprint);
		return getFiles<DownloadGuard>(`/api/files/download-guard?${qs.toString()}`);
	},

	/** Append a download to the ledger. The actor comes from the session, never from this payload. */
	recordDownload(input: {
		assetId: string;
		via: DownloadVia;
		shareSlug?: string | null;
		deviceFingerprint?: string | null;
	}): Promise<FilesResult<DownloadEvent>> {
		return postFiles<DownloadEvent>("/api/files/download-record", {
			assetId: input.assetId,
			via: input.via,
			shareSlug: input.shareSlug ?? null,
			deviceFingerprint: input.deviceFingerprint ?? null,
		});
	},

	/** A cursor-paged slice of the download ledger for one asset, one actor, or the whole library. */
	history(params: {
		assetId?: string;
		actorId?: string;
		cursor?: string | null;
		limit?: number;
	} = {}): Promise<FilesResult<DownloadHistoryPage>> {
		const qs = new URLSearchParams();
		if (params.assetId) qs.set("assetId", params.assetId);
		if (params.actorId) qs.set("actorId", params.actorId);
		if (params.cursor) qs.set("cursor", params.cursor);
		if (params.limit) qs.set("limit", String(params.limit));
		const q = qs.toString();
		return getFiles<DownloadHistoryPage>(`/api/files/history${q ? `?${q}` : ""}`);
	},
	// #endregion
};
