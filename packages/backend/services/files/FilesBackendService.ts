import type {
	AccessTargetList,
	ItemAccess,
	SetItemAccess,
	AssetFolder,
	AssetItem,
	AssetListPage,
	AssetListParams,
	AssetOwnerType,
	AssetTreeNode,
	CreateFolder,
	CreateShare,
	DedupCheck,
	DedupVerdict,
	DeleteAssets,
	DownloadEvent,
	DownloadGuard,
	DownloadHistoryPage,
	DownloadVia,
	InspectAsset,
	LinkAttach,
	CopyAssets,
	MoveAssets,
	RenameAsset,
	RenameFolder,
	RevokeShare,
	SetFolderColor,
	SetVisibility,
	SharedWithMe,
	ShareLink,
	ShareResolution,
	StorageQuota,
	UploadComplete,
	UploadInit,
	UploadStatus,
	UploadTicket,
} from "@projective/types/files";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { isMocksForced, MOCKS_FORCED_MESSAGE } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import {
	canFileInto,
	dedupVerdicts,
	listDrive,
	listHub,
	listShare,
	listWorkspace,
	ownerOfActor,
	readAsset,
	readDownloadGuard,
	readHistory,
	readQuota,
	readTree,
	readWorkspaceTree,
	resolveShareSlug,
} from "./live-library.ts";
import {
	attachLink,
	createFolder,
	createShare,
	copyAssets,
	moveAssets,
	recordDownload,
	removeAssets,
	renameAsset,
	renameFolder,
	revokeShare,
	setFolderColor,
	setVisibility,
	starAsset,
} from "./live-library-writes.ts";
import { completeUpload, initUpload, uploadStatus } from "./live-uploads.ts";
import { childNodesOf, listElsewhere } from "./live-locations.ts";
import { inspectAssetFor } from "./live-inspect.ts";
import {
	readAccessTargets,
	readItemAccess,
	readSharedWithMe,
	saveItemAccess,
} from "./live-access.ts";

/**
 * FilesBackendService — the FAT half of the `/files` asset hub (thin routes / fat services, root
 * CLAUDE.md §2). It owns the library reads (a location, the navigation tree, one asset, the storage
 * allowance, the download ledger), the upload handshake, every mutation over what is stored, the
 * read-only share capability, and the read decision behind the private-object route — each returning a
 * transport-agnostic {@link ServiceResult}. The thin `/api/files/*` routes parse, Zod-validate and
 * delegate here; islands never reach it.
 *
 * Everything runs LIVE against `files.*`: reads and ordinary writes under the caller's own session, so
 * the RLS policies decide what is theirs; the pipeline steps a client may not take (promoting an upload,
 * appending to the download ledger, reading a row a share link grants) as the service role, and only
 * after the caller's own session or a validated slug has earned them.
 *
 * ### Invariants this service holds
 *
 * **`canManage` and `downloadedByViewer` are server-derived on every row** — the first is the UPDATE
 * policy's own predicate, the second the viewer's ledger, and neither is inferred client-side.
 *
 * **The library a write lands in is one the caller holds**: their own, the acting context's, or a team
 * or business they hold an active seat in (the console drive, Decision #306). A payload's owner is a
 * REQUEST, honoured only after that seat is confirmed under the caller's own session.
 *
 * **Quota enforcement is fail-open** until `storage_quota_enforced` is flipped by a human; until then
 * an upload over the allowance is metered and warned about, not refused.
 *
 * A signed-out caller gets a 401 on everything but the share doors, and an unexpected failure a 503 —
 * never a sample library.
 */

type Result<T> = ServiceResult<T>;
type Actor = ReadActor & { accessToken: string };
type Outcome<T> =
	| { ok: true; data: T; status?: number; message?: string }
	| {
		ok: false;
		status: number;
		message: string;
		errors?: Record<string, string>;
		details?: Record<string, string | number>;
	};

const SIGNED_OUT = "Sign in to use your files.";
const UNREACHABLE = "We couldn't reach your files just now. Try again in a moment.";

/** A module outcome as a transport-agnostic result. */
function toResult<T>(outcome: Outcome<T>): Result<T> {
	return outcome.ok
		? ok(outcome.data, { status: outcome.status, message: outcome.message })
		: fail(outcome.status, {
			message: outcome.message,
			errors: outcome.errors,
			details: outcome.details,
		}) as Result<T>;
}

/** Run a signed-in body: 401 without a session, 503 on an unexpected failure. */
async function signedIn<T>(label: string, actor: ReadActor, run: (a: Actor) => Promise<Result<T>>): Promise<Result<T>> {
	if (!canReadLive(actor)) return fail(401, { message: SIGNED_OUT }) as Result<T>;
	try {
		return await run(actor);
	} catch (error) {
		// `USE_MOCKS`: the environment has no database, so nothing failed.
		if (isMocksForced(error)) return fail(503, { message: MOCKS_FORCED_MESSAGE }) as Result<T>;
		console.error(`[files:${label}]`, error instanceof Error ? error.message : error);
		return fail(503, { message: UNREACHABLE }) as Result<T>;
	}
}

/** Run an anonymous-capable body: 503 on an unexpected failure. */
async function anyone<T>(label: string, run: () => Promise<Result<T>>): Promise<Result<T>> {
	try {
		return await run();
	} catch (error) {
		if (isMocksForced(error)) return fail(503, { message: MOCKS_FORCED_MESSAGE }) as Result<T>;
		console.error(`[files:${label}]`, error instanceof Error ? error.message : error);
		return fail(503, { message: UNREACHABLE }) as Result<T>;
	}
}

export class FilesBackendService {
	// #region Reads

	/**
	 * One location: a folder of the acting library (with its child folders, breadcrumbs and the
	 * allowance), a mounted engagement (read-only), a connected drive (read-only), or a share link's
	 * contents (for anyone holding the slug). Engagement scopes are served by their own domains'
	 * files reads, so they are refused here rather than answered twice.
	 */
	static list(params: AssetListParams, actor: ReadActor): Promise<Result<AssetListPage>> {
		switch (params.scope) {
			case "share": {
				const slug = params.subjectId ?? "";
				return anyone("list-share", async () => slug ? toResult(await listShare(slug, params)) : fail(404, { message: "Not found." }) as Result<AssetListPage>);
			}
			case "hub":
				return signedIn(
					"list",
					actor,
					async (a) => toResult(await (listElsewhere(a, params) ?? listHub(a, params))),
				);
			case "drive":
				return signedIn("list-drive", actor, async (a) =>
					params.subjectId
						? toResult(await listDrive(a, params.subjectId, params))
						: fail(422, { message: "That view needs a connection." }) as Result<AssetListPage>);
			case "workspace":
				return signedIn("list-workspace", actor, async (a) =>
					params.subjectId
						? toResult(await listWorkspace(a, params.subjectId, params))
						: fail(422, { message: "That view needs a team or business." }) as Result<AssetListPage>);
			default:
				return Promise.resolve(
					fail(422, { message: "That view is read through its own workspace." }) as Result<AssetListPage>,
				);
		}
	}

	/**
	 * A navigation tree. With no scope, the `/files` hub's: the acting library, the mounted engagements,
	 * the connected drives. With `workspace`, one team's or business's drive, read only through the
	 * caller's active seat in it — anybody else gets the same 404 as its listing.
	 */
	static tree(
		actor: ReadActor,
		opts?: { scope: "workspace"; subjectId: string },
	): Promise<Result<AssetTreeNode[]>> {
		if (opts?.scope === "workspace") {
			const entityId = opts.subjectId;
			return signedIn(
				"tree-workspace",
				actor,
				async (a) => toResult(await readWorkspaceTree(a, entityId)),
			);
		}
		return signedIn("tree", actor, async (a) => ok(await readTree(a)));
	}

	/** The nodes beneath a connected drive's folder or a mounted engagement: the tree's lazy children. */
	static treeChildren(path: string[], actor: ReadActor): Promise<Result<AssetTreeNode[]>> {
		return signedIn("tree-children", actor, async (a) => toResult(await childNodesOf(a, path)));
	}

	/** One asset the caller may read. */
	static item(id: string, actor: ReadActor): Promise<Result<AssetItem>> {
		return signedIn("item", actor, async (a) => {
			const item = await readAsset(a, id);
			return item ? ok(item) : fail(404, { message: "No such file." }) as Result<AssetItem>;
		});
	}

	/**
	 * One asset as the shell-free inspector renders it — for a signed-in reader, a visitor to a public
	 * file, or anyone holding a share link that reaches it. Every address in it is a proxy or page route;
	 * every refusal is the same 404, matching the media proxy's answer for the bytes.
	 */
	static inspect(
		id: string,
		opts: { share: string | null },
		actor: ReadActor,
	): Promise<Result<InspectAsset>> {
		return anyone("inspect", async () => {
			const asset = await inspectAssetFor(actor, id, opts);
			return asset ? ok(asset) : fail(404, { message: "No such file." }) as Result<InspectAsset>;
		});
	}

	/**
	 * A library's storage allowance. `owner` defaults to the acting library; naming one the caller does
	 * not hold is refused (the database refuses it too — an allowance is a fact about someone's
	 * subscription).
	 */
	static quota(actor: ReadActor, owner?: { ownerType: AssetOwnerType; ownerId: string }): Promise<Result<StorageQuota>> {
		return signedIn("quota", actor, async (a) => {
			const target = owner ?? ownerOfActor(a);
			if (owner && !(await canFileInto(a, owner))) {
				return fail(403, { message: "That allowance isn't yours to read." }) as Result<StorageQuota>;
			}
			return toResult(await readQuota(a, target));
		});
	}

	// #endregion

	// #region Upload handshake

	/**
	 * Pre-flight content fingerprints, before any bytes move, against the library the drop is bound for
	 * — the acting one unless the check names another the caller may file into.
	 */
	static dedupCheck(input: DedupCheck, actor: ReadActor): Promise<Result<DedupVerdict[]>> {
		return signedIn("dedup", actor, async (a) => {
			if (!input.ownerType || !input.ownerId) return ok(await dedupVerdicts(a, input));
			const owner = { ownerType: input.ownerType, ownerId: input.ownerId };
			if (!(await canFileInto(a, owner))) {
				return fail(403, { message: "You can't add files to that library." }) as Result<DedupVerdict[]>;
			}
			return ok(await dedupVerdicts(a, input, owner));
		});
	}

	/** Declare an upload and receive a scoped, short-lived signed-URL ticket. */
	static uploadInit(input: UploadInit, actor: ReadActor): Promise<Result<UploadTicket>> {
		return signedIn("upload-init", actor, async (a) => toResult(await initUpload(a, input)));
	}

	/** The bytes landed: inspect, process and admit them (a large file to sell: in the background, `202`). */
	static uploadComplete(input: UploadComplete, actor: ReadActor): Promise<Result<AssetItem>> {
		return signedIn("upload-complete", actor, async (a) => toResult(await completeUpload(a, input)));
	}

	/** Where one of the caller's uploads stands: a large file's background check, or any upload (Decision #659). */
	static uploadStatus(assetId: string, actor: ReadActor): Promise<Result<UploadStatus>> {
		return signedIn("upload-status", actor, async (a) => toResult(await uploadStatus(a, assetId)));
	}

	/** Store a web link as a first-class asset. */
	static attachLink(input: LinkAttach, actor: ReadActor): Promise<Result<AssetItem>> {
		return signedIn("link", actor, async (a) => toResult(await attachLink(a, input)));
	}

	// #endregion

	// #region Mutations

	/** Create a folder in the acting library. */
	static createFolder(input: CreateFolder, actor: ReadActor): Promise<Result<AssetFolder>> {
		return signedIn("folder", actor, async (a) => toResult(await createFolder(a, input)));
	}

	/** Rename an asset (the extension is kept). */
	static rename(input: RenameAsset, actor: ReadActor): Promise<Result<AssetItem>> {
		return signedIn("rename", actor, async (a) => toResult(await renameAsset(a, input)));
	}

	/** Rename a folder, rewriting the `path` of everything beneath it. */
	static renameFolder(input: RenameFolder, actor: ReadActor): Promise<Result<{ name: string }>> {
		return signedIn("folder-rename", actor, async (a) => toResult(await renameFolder(a, input)));
	}

	/** Star or unstar an asset the caller owns (`files.items.starred`, the owner's shelf mark). */
	static star(assetId: string, starred: boolean, actor: ReadActor): Promise<Result<{ starred: boolean }>> {
		return signedIn("star", actor, async (a) => toResult(await starAsset(a, assetId, starred)));
	}

	/** Move assets and folders inside the library they belong to. */
	static move(input: MoveAssets, actor: ReadActor): Promise<Result<{ moved: number }>> {
		return signedIn("move", actor, async (a) => toResult(await moveAssets(a, input)));
	}

	/** Copy assets and folders (each with its subtree) inside the library they belong to. */
	static copy(input: CopyAssets, actor: ReadActor): Promise<Result<{ copied: number }>> {
		return signedIn("copy", actor, async (a) => toResult(await copyAssets(a, input)));
	}

	/** Soft-delete assets and folders (each with its subtree), closing their share links. */
	static remove(input: DeleteAssets, actor: ReadActor): Promise<Result<{ removed: number }>> {
		return signedIn("delete", actor, async (a) => toResult(await removeAssets(a, input)));
	}

	/** Set or clear a folder's colour. */
	static setFolderColor(
		input: SetFolderColor,
		actor: ReadActor,
	): Promise<Result<{ color: string | null }>> {
		return signedIn("folder-color", actor, async (a) => toResult(await setFolderColor(a, input)));
	}

	/** Change the privacy scope of assets and folders in one call. */
	static setVisibility(input: SetVisibility, actor: ReadActor): Promise<Result<AssetItem[]>> {
		return signedIn("visibility", actor, async (a) => toResult(await setVisibility(a, input)));
	}

	// #endregion

	// #region Sharing

	/** Mint a read-only link over one asset or folder the caller owns. */
	static createShare(input: CreateShare, actor: ReadActor): Promise<Result<ShareLink>> {
		return signedIn("share-create", actor, async (a) => toResult(await createShare(a, input)));
	}

	/** Revoke a link — the same answer whether it existed, was someone else's, or was already closed. */
	static revokeShare(input: RevokeShare, actor: ReadActor): Promise<Result<{ revoked: boolean }>> {
		return signedIn("share-revoke", actor, async (a) => toResult(await revokeShare(a, input)));
	}

	/**
	 * Who may open one file, as the caller may know it (Decision #402): its tier, its library, the
	 * caller's standing, and — for its owner and editors — its grants. Every refusal to read is a 404.
	 */
	static access(id: string, actor: ReadActor): Promise<Result<ItemAccess>> {
		return signedIn("access", actor, async (a) => toResult(await readItemAccess(a, id)));
	}

	/**
	 * Save a file's tier, its library's member switch and its whole grant list in one transaction.
	 * The tier and the switch are the owner's; an editor may change the grants only.
	 */
	static setAccess(input: SetItemAccess, actor: ReadActor): Promise<Result<ItemAccess>> {
		return signedIn("access-save", actor, async (a) => toResult(await saveItemAccess(a, input)));
	}

	/** The teams, businesses and projects the caller may grant a file to: the ones they belong to. */
	static accessTargets(query: string | null, actor: ReadActor): Promise<Result<AccessTargetList>> {
		return signedIn("access-targets", actor, async (a) => toResult(await readAccessTargets(a, query)));
	}

	/**
	 * Shared with me (Decision #570): every file other people shared with the caller, by name or with a
	 * team, business or project the caller is in, newest share first. `/files?source=shared` reads it.
	 */
	static sharedWithMe(actor: ReadActor): Promise<Result<SharedWithMe>> {
		return signedIn("shared-with-me", actor, async (a) => toResult(await readSharedWithMe(a)));
	}

	/**
	 * Resolve a slug for its recipient. Deliberately session-less: a share link is handed to someone
	 * with no account, and a signed-in visitor must not resolve a link a signed-out one cannot. Every
	 * dead state answers `not_found`.
	 */
	static resolveShare(slug: string): Promise<Result<ShareResolution>> {
		return anyone("share-resolve", async () => ok(await resolveShareSlug(slug)));
	}

	// #endregion

	// #region Downloads + objects

	/** Whether the acting viewer already holds a copy. */
	static downloadGuard(assetId: string, actor: ReadActor): Promise<Result<DownloadGuard>> {
		return signedIn("download-guard", actor, async (a) => toResult(await readDownloadGuard(a, assetId)));
	}

	/**
	 * Append a download to the ledger — for a signed-in reader of the file, or for anyone holding a live
	 * share link that reaches it (counted against the link's limit in the same statement).
	 */
	static recordDownload(
		params: { assetId: string; deviceFingerprint: string | null; via: DownloadVia; shareSlug?: string | null },
		actor: ReadActor,
	): Promise<Result<DownloadEvent>> {
		return anyone("download-record", async () => toResult(await recordDownload(actor, params)));
	}

	/** A slice of the download ledger the viewer may read. */
	static history(
		params: { assetId?: string; actorId?: string; cursor?: string | null; limit?: number },
		actor: ReadActor,
	): Promise<Result<DownloadHistoryPage>> {
		return signedIn("history", actor, async (a) => ok(await readHistory(a, params)));
	}

	// #endregion
}
