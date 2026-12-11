import type { PendingRemoval } from "./files-state.ts";

/**
 * removal-copy — what the hub's one removal confirmation says. A delete moves stored files to deleted;
 * removing a connected drive's file from the library (Decision #568 (c)) deletes nothing, so it says
 * where the file stays and that only Projective's reference goes.
 */

// #region Copy
/** The confirmation's title. */
export function removalHeader(rows: PendingRemoval | null): string {
	const name = rows?.name ?? "this";
	return rows?.unmountFrom ? `Remove ${name} from Library?` : `Delete ${name}?`;
}

/** The confirmation's sentence. */
export function removalMessage(rows: PendingRemoval | null): string {
	if (rows?.unmountFrom) {
		return `It stays in ${rows.unmountFrom}: only Projective's reference is removed, and nothing ` +
			`there changes. You can add it again from the drive.`;
	}
	return rows?.folderIds.length
		? "Everything inside goes with it, and anyone holding a share link loses access."
		: "It moves to deleted, and anyone holding a share link loses access.";
}
// #endregion
