import { driveAddressOf, linksWouldStop } from "@projective/types/files";
import { linkHref } from "@web/features/projects/components/preview/preview-model.ts";
import {
	type AssetItem,
	type AssetVisibility,
	fileInspectHref,
	inspectable,
	mediaProxyHref,
	shareHref,
} from "../types/file-types.ts";
import { FilesService } from "./FilesService.ts";
import { confirmFileDownload } from "./download-risk-gate.ts";
import { rememberFolderColor } from "./folder-colors.ts";
import { IntegrationsService } from "./IntegrationsService.ts";
import { type DragPayload, isIdleDrop } from "./files-dnd.ts";
import {
	applyError,
	busy,
	clipboard,
	commitFiles,
	crumbs,
	currentPath,
	folders,
	goTo,
	goToHref,
	inspectId,
	items,
	type PendingRemoval,
	pendingTierDrop,
	tierDropOpen,
	treeRevision,
} from "./files-state.ts";

/**
 * files-actions — the writes any region of the hub can raise. The lane's menus, the body's menus and
 * drops, the inspector and the footer rig's confirmations are separate hydration roots, so what they
 * share lives here: each write goes through the thin services, reports a failure beside the data with
 * `applyError` and asks the body to re-read, which keeps the body the single fetch owner.
 */

/**
 * Where a new tab opens an asset: a stored file in the inspector, a link or drive file at its own
 * address. `null` when it has none yet.
 */
export function tabHrefOf(asset: AssetItem): string | null {
	const target = inspectable(asset) && asset.slug
		? fileInspectHref(asset.slug)
		: linkHref(asset) ?? asset.url;
	return !target || target === "#" ? null : target;
}

/** Open an asset in a new tab, at {@link tabHrefOf}. */
export function openInNewTab(asset: AssetItem): void {
	const target = tabHrefOf(asset);
	if (!target) return;
	globalThis.open(target, "_blank", "noopener,noreferrer");
}

/**
 * Where a Share row points: the file's live share link, else its inspector page (which opens for
 * whoever may already read it), else a link's or drive file's own address.
 */
export function shareHrefOf(asset: AssetItem): string {
	if (asset.shareSlug) return shareHref(asset.shareSlug);
	return inspectable(asset) && asset.slug
		? fileInspectHref(asset.slug)
		: linkHref(asset) ?? asset.url;
}

/**
 * Download: ask first when the file is locked, has macros or runs code (#662), record the copy, then
 * hand the bytes over. A drive file has no row for the ledger to hold.
 */
export async function download(asset: AssetItem): Promise<void> {
	const target = linkHref(asset) ?? asset.url;
	if (!target || target === "#") return;
	if (!(await confirmFileDownload(asset))) return;
	if (asset.external === null) await FilesService.recordDownload({ assetId: asset.id, via: "hub" });
	globalThis.open(target, "_blank", "noopener,noreferrer");
}

/**
 * Download several stored files at once (the inspector's batch). Each passes the same risk gate and
 * ledger write as one, then saves as an attachment from the media proxy (`?download=1`), same-origin,
 * so no tab opens per file and the browser's pop-up guard has nothing to block. A link or a drive
 * file has no stored bytes to hand over and is skipped.
 */
export async function downloadMany(assets: readonly AssetItem[]): Promise<void> {
	for (const asset of assets) {
		if (asset.source !== "supabase" || asset.status !== "uploaded") continue;
		if (!(await confirmFileDownload(asset))) continue;
		await FilesService.recordDownload({ assetId: asset.id, via: "hub" });
		const anchor = document.createElement("a");
		anchor.href = mediaProxyHref(asset.id, { download: true });
		anchor.download = asset.name;
		anchor.rel = "noopener";
		document.body.append(anchor);
		anchor.click();
		anchor.remove();
	}
}

/** Run one write over listed rows, then re-read. The structure may have changed, so the tree re-reads too. */
async function write(
	run: () => Promise<{ ok: boolean; message?: string }>,
	failure: string,
): Promise<boolean> {
	busy.value = true;
	const res = await run();
	busy.value = false;
	if (!res.ok) {
		applyError(res.message ?? failure);
		return false;
	}
	treeRevision.value += 1;
	return true;
}

/**
 * Re-read after these folders moved, went, or were renamed. Standing in one of them, or under it, the
 * address steps out to what is left rather than reading a location that no longer exists.
 */
function settleFolders(folderIds: readonly string[]): void {
	const at = crumbs.value.findIndex((crumb) => crumb.id !== null && folderIds.includes(crumb.id));
	if (at > 0) goToHref(crumbs.value[at - 1].href);
	else commitFiles();
}

/** Move rows into a folder; `null` is their library's root. Says whether they moved. */
export async function moveRows(payload: DragPayload, targetFolderId: string | null): Promise<boolean> {
	if (payload.assetIds.length + payload.folderIds.length === 0) return false;
	const moved = await write(
		() => FilesService.move({ ...payload, targetFolderId }),
		"Those could not be moved.",
	);
	if (moved) settleFolders(payload.folderIds);
	return moved;
}

/**
 * Copy rows beside themselves: into the folder they are in (`null` is the library's root), where the
 * server names each "name (copy)". Says whether they were copied.
 */
export async function duplicateRows(
	payload: DragPayload,
	folderId: string | null,
): Promise<boolean> {
	const copied = await write(
		() => FilesService.copy({ ...payload, targetFolderId: folderId }),
		"That could not be duplicated.",
	);
	if (copied) commitFiles();
	return copied;
}

/**
 * Paste what the clipboard holds into a folder. A cut moves and empties the clipboard, or keeps it so
 * a refused paste can be tried elsewhere; a copy leaves it, so it can land again. A cut pasted where
 * it came from changes nothing, and that still ends the cut.
 */
export async function pasteRows(targetFolderId: string | null): Promise<void> {
	const held = clipboard.value;
	if (!held) return;
	const rows = { assetIds: held.assetIds, folderIds: held.folderIds };
	if (held.mode === "cut") {
		if (isIdleDrop(rows, targetFolderId, held.from) || await moveRows(rows, targetFolderId)) {
			clipboard.value = null;
		}
		return;
	}
	const copied = await write(
		() => FilesService.copy({ ...rows, targetFolderId }),
		"Those could not be copied.",
	);
	if (copied) commitFiles();
}

/**
 * Rename a file, optimistically, then persist: the row and the inspector change at once, and a
 * refusal re-reads so the server's name is what survives a disagreement.
 */
export async function renameAsset(assetId: string, name: string): Promise<void> {
	items.value = items.value.map((a) => (a.id === assetId ? { ...a, name } : a));
	const res = await FilesService.rename({ assetId, name });
	if (!res.ok) {
		applyError(res.message ?? "That file could not be renamed.");
		commitFiles();
	}
}

/** Rename a folder. The card changes at once; a refusal re-reads, so the server's name stays. */
export async function renameFolder(folderId: string, name: string): Promise<void> {
	folders.value = folders.value.map((f) => (f.id === folderId ? { ...f, name } : f));
	const renamed = await write(
		() => FilesService.renameFolder({ folderId, name }),
		"That folder could not be renamed.",
	);
	if (!renamed || crumbs.value.some((crumb) => crumb.id === folderId)) settleFolders([folderId]);
}

/**
 * Colour a folder, or clear it with `null`. The card changes at once and the tree follows its re-read;
 * a refusal re-reads the listing, so the server's colour is what stays.
 */
export async function paintFolder(folderId: string, color: string | null): Promise<void> {
	folders.value = folders.value.map((f) => (f.id === folderId ? { ...f, color } : f));
	if (color) rememberFolderColor(color);
	const saved = await write(
		() => FilesService.setFolderColor({ folderId, color }),
		"That colour could not be saved.",
	);
	if (!saved) commitFiles();
}

/**
 * Change an asset's privacy scope. A drop below Anyone with the link that would stop live share links
 * is held for the owner's confirm (Decision #570), then sent again with `stopLinks`.
 */
export async function setVisibility(
	asset: AssetItem,
	visibility: AssetVisibility,
	stopLinks = false,
): Promise<void> {
	let held: number | null = null;
	const res = await write(async () => {
		const sent = await FilesService.setVisibility({
			assetIds: [asset.id],
			folderIds: [],
			visibility,
			stopLinks,
		});
		held = sent.ok ? null : linksWouldStop(sent.details);
		return held === null ? sent : { ok: true };
	}, "That privacy change could not be applied.");
	if (held !== null) {
		pendingTierDrop.value = { asset, visibility, links: held };
		tierDropOpen.value = true;
		return;
	}
	if (res) commitFiles();
}

/**
 * Soft-delete rows.
 */
export async function removeRows({ assetIds, folderIds }: PendingRemoval): Promise<void> {
	const removed = await write(
		() => FilesService.remove({ assetIds, folderIds }),
		"That could not be deleted.",
	);
	if (!removed) return;
	if (inspectId.value && assetIds.includes(inspectId.value)) inspectId.value = null;
	settleFolders(folderIds);
}

/**
 * Add a drive file to a folder of the acting library (`null` is its root) as a reference: nothing is
 * copied, and the library's allowance does not move. A file the library already holds is filed where
 * asked (Decision #568 (b)). Says whether it landed.
 */
export async function addToLibrary(asset: AssetItem, folderId: string | null): Promise<boolean> {
	const ref = asset.external;
	if (!ref) return false;
	return await write(
		() =>
			IntegrationsService.importAsset({
				connectionId: ref.connectionId,
				externalFileId: ref.externalFileId,
				folderId,
			}),
		"That file could not be added.",
	);
}

/** Disconnect a drive. Standing inside it, the address steps out to the library. */
export async function disconnectDrive(connectionId: string): Promise<void> {
	const closed = await write(
		() => IntegrationsService.revoke({ connectionId }),
		"That drive could not be disconnected.",
	);
	if (closed && driveAddressOf(currentPath.value)?.connectionId === connectionId) goTo([]);
}
