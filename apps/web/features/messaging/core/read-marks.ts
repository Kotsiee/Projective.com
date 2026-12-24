import { signal } from "@preact/signals";
import { chatWasRead } from "@web/features/notifications/core/chat-reads.ts";
import type { ConversationSummary } from "../types/messaging-types.ts";
import { MessagingService } from "./MessagingService.ts";

/**
 * read-marks — when a conversation counts as read, and how the inbox lane learns that it is.
 *
 * A read is the person having seen the latest page (CAS M10). The page's GET cannot know that (a
 * prefetch, a link unfurler, a retry or a cross-site navigation fetches it too), so it writes nothing
 * (PRD-C11). The chat island sends `POST /api/messaging/conversations/[id]/read` instead, once the
 * thread has painted in a visible tab ({@link whenSeen}).
 *
 * The lane is rendered by the same request as the thread, before that POST exists, so it paints the
 * thread's server state. This tab's marks are layered over the loaded rows ({@link withRead}), the way
 * `folder-moves` layers folder moves: set when the mark is sent, rolled back if the server refuses it.
 * The fat service drops the tenant's inbox cache when the watermark moves, so the next inbox read
 * carries the mark on its own.
 */

// #region Visibility
/** The slice of `Document` the scheduler reads: its visibility, and the event that changes it. */
export interface VisibilitySource {
	readonly visibilityState: string;
	addEventListener(type: "visibilitychange", listener: () => void): void;
	removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/**
 * Run `act` once the page is visible: at once if it already is, else on the first
 * `visibilitychange` that makes it so. It runs at most once. Returns a cancel that drops the pending
 * listener (call it on unmount); cancelling after `act` has run changes nothing.
 */
export function whenSeen(doc: VisibilitySource, act: () => void): () => void {
	let settled = false;
	const check = (): void => {
		if (settled || doc.visibilityState !== "visible") return;
		settled = true;
		doc.removeEventListener("visibilitychange", check);
		act();
	};
	doc.addEventListener("visibilitychange", check);
	check();
	return () => {
		settled = true;
		doc.removeEventListener("visibilitychange", check);
	};
}
// #endregion

// #region Overlay
/**
 * This tab's marks by conversation id: `true` for the thread the person has open, or the row's own
 * `updatedAt` when it was marked from a list, so a message that arrives afterwards is unread again.
 */
export type ReadMarks = Readonly<Record<string, true | string>>;

/** Conversations this tab has marked read, layered over the loaded rows. */
export const readMarks = signal<ReadMarks>({});

/** The row with this tab's read mark applied: a conversation marked read carries no unread dot. */
export function withRead(c: ConversationSummary, marks: ReadMarks): ConversationSummary {
	const mark = marks[c.id];
	return c.unread && (mark === true || (mark !== undefined && mark === c.updatedAt))
		? { ...c, unread: false }
		: c;
}

/**
 * Mark a conversation the person has seen as read. The lane drops its dot at once; a refusal or a
 * network failure puts it back and says nothing, because unread is the safe direction. The server reads
 * the conversation's message notices with it, so the Messages dot is re-read too. Resolves to
 * whether the server took the mark. `at` is the row's `updatedAt` when a list's menu marks it, since
 * nobody is watching the thread for what comes next.
 */
export async function markConversationSeen(id: string, at?: string): Promise<boolean> {
	readMarks.value = { ...readMarks.value, [id]: at ?? true };
	const res = await MessagingService.markRead(id);
	if (res.ok) {
		chatWasRead();
		return true;
	}
	const rest = { ...readMarks.value };
	delete rest[id];
	readMarks.value = rest;
	return false;
}
// #endregion
