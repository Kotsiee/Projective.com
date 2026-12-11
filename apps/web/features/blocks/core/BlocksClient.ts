import type { BlockedPerson } from "@projective/types/org";
import { apiFetch } from "@web/utils/api-client.ts";

/**
 * BlocksClient — the dumb client behind every Block and Unblock control (Decision #749, PJ-78): the
 * three calls of `/api/user/blocks`. Who may block whom, and what a block removes, are the server's.
 * Never throws; a refusal carries the server's own sentence.
 */

// #region Outcomes
/** A block or unblock that landed, or the sentence it was refused with. */
export type BlockOutcome =
	| { kind: "done"; blocked: boolean; message: string }
	| { kind: "refused"; message: string };

/** The caller's blocked people, or the sentence the read was refused with. */
export type BlockListOutcome =
	| { kind: "loaded"; people: BlockedPerson[] }
	| { kind: "refused"; message: string };
// #endregion

const NETWORK = "Network error — please try again.";
const JSON_HEADERS = { accept: "application/json", "content-type": "application/json" };

async function write(method: "POST" | "DELETE", handle: string): Promise<BlockOutcome> {
	try {
		const res = await apiFetch("/api/user/blocks", {
			method,
			headers: JSON_HEADERS,
			body: JSON.stringify({ handle }),
		});
		const body = await res.json().catch(() => null) as
			| { ok?: boolean; message?: string; blocked?: boolean }
			| null;
		if (res.ok && body?.ok === true) {
			return { kind: "done", blocked: body.blocked === true, message: body.message ?? "" };
		}
		return { kind: "refused", message: body?.message ?? NETWORK };
	} catch {
		return { kind: "refused", message: NETWORK };
	}
}

export const BlocksClient = {
	/** Block the person at `handle`. */
	block(handle: string): Promise<BlockOutcome> {
		return write("POST", handle);
	},

	/** Lift the caller's block on the person at `handle`. */
	unblock(handle: string): Promise<BlockOutcome> {
		return write("DELETE", handle);
	},

	/** The people the caller has blocked, newest first. */
	async list(): Promise<BlockListOutcome> {
		try {
			const res = await apiFetch("/api/user/blocks", { headers: { accept: "application/json" } });
			const body = await res.json().catch(() => null) as
				| { ok?: boolean; message?: string; people?: BlockedPerson[] }
				| null;
			if (res.ok && body?.ok === true) return { kind: "loaded", people: body.people ?? [] };
			return { kind: "refused", message: body?.message ?? NETWORK };
		} catch {
			return { kind: "refused", message: NETWORK };
		}
	},
};
