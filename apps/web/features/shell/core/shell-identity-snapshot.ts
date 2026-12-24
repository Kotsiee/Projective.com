import { type ShellIdentity, ShellIdentitySchema } from "@projective/types/user";
import { readStored, removeStored, SessionKeys, writeStored } from "@web/utils/storage-keys.ts";

/**
 * shell-identity-snapshot — the tab's copy of the signed-in header's {@link ShellIdentity}
 * (`SessionKeys.SHELL_USER`), read SYNCHRONOUSLY when `HeaderTray` initialises
 * (`useShellAccount`).
 *
 * The server paints the identity into the first byte whenever it can (`shell-identity-ssr.ts`); this
 * copy covers the pages where it could not (a cold read past its time budget), so the revived header
 * draws the photo and the ring at once instead of initials and a late ring. One entry, keyed inside
 * the value by user AND acting context: another account's or another context's snapshot is ignored,
 * never painted. Emptied on sign-out with the rest of the client cache (`clearQueryCache`).
 */

/** How old a snapshot may be before the header revalidates it in the background. */
export const SHELL_REVALIDATE_AFTER_MS = 15_000;

/** Whether this is a browser page — Node's `sessionStorage` on the server is process-wide. */
function inBrowser(): boolean {
	return typeof document !== "undefined";
}

/**
 * The stored snapshot for this user in this acting context, or `null` — on the server, on a miss,
 * for a different user or context, and for anything that no longer parses against the SSOT.
 */
export function readShellSnapshot(
	userId: string | null | undefined,
	contextKey: string,
): ShellIdentity | null {
	if (!inBrowser() || !userId) return null;
	const raw = readStored("session", SessionKeys.SHELL_USER);
	if (!raw) return null;
	try {
		const parsed = ShellIdentitySchema.safeParse(JSON.parse(raw));
		if (!parsed.success) return null;
		const snapshot = parsed.data;
		return snapshot.userId === userId && snapshot.contextKey === contextKey ? snapshot : null;
	} catch {
		return null;
	}
}

/** Store the snapshot (browser only; a full or disabled store is non-fatal). */
export function writeShellSnapshot(identity: ShellIdentity): void {
	if (!inBrowser()) return;
	writeStored("session", SessionKeys.SHELL_USER, JSON.stringify(identity));
}

/** Remove the snapshot. */
export function clearShellSnapshot(): void {
	if (!inBrowser()) return;
	removeStored("session", SessionKeys.SHELL_USER);
}

/** Whether a snapshot is old enough that the header should re-read it behind the paint. */
export function shellSnapshotIsStale(identity: ShellIdentity, now: number = Date.now()): boolean {
	return now - identity.readAt >= SHELL_REVALIDATE_AFTER_MS;
}
