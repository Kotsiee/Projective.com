import { signal } from "@preact/signals";
import type { BlockedPerson } from "@projective/types/org";
import { type BlockOutcome, BlocksClient } from "./BlocksClient.ts";

/**
 * blocks-store — what this tab knows about the viewer's own blocks (Decision #749, PJ-78), shared by
 * every Block and Unblock control on the page: the profile rig's overflow menu (hero and band), the
 * profile foot, a conversation's menu and Settings → Privacy. A block made in one moves the others.
 *
 * Only the viewer's OWN blocks are ever known here. Whether somebody else blocked the viewer is never
 * sent to the browser (the ruling's "neutral for the blocked"): a refusal says only what can't be done.
 */

// #region State
/** The store's key for a handle: no leading `@`, lower case. */
export function handleKey(handle: string): string {
	return handle.trim().replace(/^@+/, "").toLowerCase();
}

/** What this tab has learned since it loaded: handle key → blocked by the viewer. */
export const blockedByHandle = signal<Readonly<Record<string, boolean>>>({});

/** The viewer's blocked people, newest first; `null` until loaded (or after a change made it stale). */
export const blockList = signal<BlockedPerson[] | null>(null);

/** The sentence the last list read was refused with; a refusal is never cached, so a retry reads again. */
export const blockListError = signal<string | null>(null);

let inflight: Promise<void> | null = null;
// #endregion

// #region Reads
/**
 * Whether the viewer has blocked the person at `handle`: what this tab learned, else the list once
 * loaded, else `fallback` (a server-rendered answer), else `undefined` (not known yet).
 */
export function blockedNow(handle: string, fallback?: boolean): boolean | undefined {
	const known = blockedByHandle.value[handleKey(handle)];
	if (known !== undefined) return known;
	if (fallback !== undefined) return fallback;
	return blockList.value ? false : undefined;
}

/** Load the viewer's blocked people once; concurrent callers share one read. */
export function ensureBlockList(): Promise<void> {
	if (blockList.peek() !== null) return Promise.resolve();
	if (inflight) return inflight;
	inflight = BlocksClient.list().then((outcome) => {
		if (outcome.kind === "refused") {
			blockListError.value = outcome.message;
			return;
		}
		blockListError.value = null;
		blockList.value = outcome.people;
		const next: Record<string, boolean> = { ...blockedByHandle.peek() };
		for (const person of outcome.people) next[handleKey(person.handle)] = true;
		blockedByHandle.value = next;
	}).finally(() => {
		inflight = null;
	});
	return inflight;
}
// #endregion

// #region Writes
/** Record a block or unblock that landed, so every control on the page agrees at once. */
function record(handle: string, blocked: boolean): void {
	blockedByHandle.value = { ...blockedByHandle.peek(), [handleKey(handle)]: blocked };
	const list = blockList.peek();
	if (!list) return;
	// An unblock drops its row in place; a new block makes the list stale (its row needs the server's
	// name, picture and time), so the next reader loads it again.
	blockList.value = blocked ? null : list.filter((p) => handleKey(p.handle) !== handleKey(handle));
}

/** Block (`true`) or unblock (`false`) the person at `handle`, and tell every control on the page. */
export async function setBlocked(handle: string, blocked: boolean): Promise<BlockOutcome> {
	const outcome = blocked ? await BlocksClient.block(handle) : await BlocksClient.unblock(handle);
	if (outcome.kind === "done") record(handle, outcome.blocked);
	return outcome;
}
// #endregion
