import { batch, signal } from "@preact/signals";
import type { ChatMessage, MessageAttachment, MessageReply } from "@projective/types/projects";
import { MESSAGE_SENT_EVENT, type MessageSentDetail } from "@web/utils/lane-events.ts";
import {
	type DispatchOutcome,
	dispatchDraft,
	type DispatchTarget,
	type SendFailure,
} from "../components/composer/composer-send.ts";
import type { ComposerPayload, DraftAttachment } from "../types/composer-types.ts";

/**
 * chat-outbox — optimistic sending (Decision #684): the messages this page has sent and is still
 * delivering, shared by the composer that sends them and every feed that draws them.
 *
 * Pressing Send hands the draft here and clears the composer at once, so the person keeps typing while
 * the message travels. The draft becomes an {@link OutboxEntry} carrying a local copy of the message
 * (its words, its formatting, its reply quote and its attachments as object-URL previews), and every
 * feed on the page draws that copy below its stored history with a delivery state:
 *
 * | State     | Drawn as                                                           | Ends when                         |
 * | :-------- | :----------------------------------------------------------------- | :-------------------------------- |
 * | `sending` | the bubble at reduced opacity, a clock by the time, upload counts  | the door answers                  |
 * | `sent`    | the STORED row, with a check by its time that fades                | {@link SENT_LINGER_MS} later      |
 * | `failed`  | a red alert badge and "Failed to send · Retry" (or Edit; a block's | Retry, Edit or Remove             |
 * |           | refusal, #749: "Not sent · <the server's words>", Remove only)     |                                   |
 * | `flagged` | a red alert badge and "Blocked · …" with Remove; never retried     | Remove                            |
 *
 * `flagged` lives only here, in the sender's own page: nothing of a blocked send is written to the
 * conversation, so the recipient never sees a row, a tombstone or a notice.
 *
 * **One row, never two.** A feed's long-poll (`/api/messaging/since`) can bring the stored row back
 * before the send's own answer does. {@link claimEchoes} pairs such an echo with the oldest entry still
 * `sending` in that feed whose words and file count match, so the stored row takes the local copy's
 * place in the same frame; when the answer then arrives it is already reconciled. Ids are the
 * server's: no client nonce is stored, because the door's answer names the row and the echo is
 * matched by what the sender wrote, in order.
 *
 * **A refusal the sender can fix** (a contact detail, an oversized file) hands the whole draft back to
 * the composer that sent it, through the entry's `restore`, when that composer's field is still empty;
 * the composer then shows its own refusal (shake, border, toast). When the person has started a new
 * draft, the bubble keeps the refusal with an Edit action instead, so nothing they typed is overwritten.
 *
 * Module state, not island state: the composer and the feeds are separate hydration roots, and a send
 * outlives the composer that started it (a pop-out closed mid-send). A page leave while anything is
 * still `sending` asks first, because the request would die with the page.
 */

// #region Types
/** Where an outgoing message stands (Decision #684). */
export type DeliveryStatus = "sending" | "sent" | "failed" | "flagged";

/** One message this page sent, from Send until it is stored (and briefly after) or removed. */
export interface OutboxEntry {
	/** The local id (`out-…`), the bubble's key until the stored row replaces it. */
	id: string;
	/** The feed it belongs to: the composer's `channelId`, as `MESSAGE_SENT_EVENT` names it. */
	channelId: string;
	status: DeliveryStatus;
	/** The local copy every feed draws while the message is not stored. */
	message: ChatMessage;
	/** What is sent, again on Retry. */
	draft: ComposerPayload;
	target: Omit<DispatchTarget, "onUploadSettled">;
	/** Device files in this send, and how many have finished uploading. */
	uploads: { total: number; settled: number };
	/** Why the last attempt did not land; null while sending or once sent. */
	failure: SendFailure | null;
	/** The stored row's id, once the door (or an echo) named it. */
	serverId: string | null;
	/** Hand the draft back to its composer with why it was refused; false when it holds a new draft. */
	restore: ((failure: SendFailure) => boolean) | null;
	/** The composer's own follow-up once the row is stored (e.g. moving to the thread's `cht-` address). */
	onStored: ((outcome: Extract<DispatchOutcome, { ok: true }>) => void) | null;
	/** Object URLs minted for the previews, revoked when the entry leaves. */
	urls: string[];
}

/** What a bubble is told about its delivery. */
export interface BubbleDelivery {
	status: DeliveryStatus;
	failure: SendFailure | null;
	uploads: { total: number; settled: number };
}

/** What {@link enqueueSend} takes from the composer. */
export interface EnqueueSend {
	channelId: string;
	draft: ComposerPayload;
	target: Omit<DispatchTarget, "onUploadSettled">;
	/** The tray at send time, in order: the previews are built from it. */
	attachments: readonly DraftAttachment[];
	/** The message being answered, as the strip showed it; null when none. */
	replyTo: Omit<MessageReply, "available"> | null;
	restore: OutboxEntry["restore"];
	onStored: OutboxEntry["onStored"];
	/** The clock, for tests. */
	now?: number;
}
// #endregion

// #region State
/** How long a stored message keeps its check before the entry leaves (its fade is CSS's). */
export const SENT_LINGER_MS = 2400;

/** Every entry this page holds, oldest first. */
export const outbox = signal<readonly OutboxEntry[]>([]);

let counter = 0;

/** A local id no server id can collide with (server ids are uuids). */
function localId(): string {
	counter += 1;
	return `out-${Date.now().toString(36)}-${counter}`;
}

function patch(id: string, fn: (e: OutboxEntry) => OutboxEntry): OutboxEntry | null {
	let next: OutboxEntry | null = null;
	outbox.value = outbox.value.map((e) => {
		if (e.id !== id) return e;
		next = fn(e);
		return next;
	});
	return next;
}

function find(id: string): OutboxEntry | null {
	return outbox.value.find((e) => e.id === id) ?? null;
}

/** Take an entry out and release its previews. */
function drop(id: string): void {
	const entry = find(id);
	if (!entry) return;
	outbox.value = outbox.value.filter((e) => e.id !== id);
	for (const url of entry.urls) URL.revokeObjectURL(url);
}
// #endregion

// #region The local copy
/** How a staged card draws in the bubble. */
function attachmentKindOf(a: DraftAttachment): MessageAttachment["kind"] {
	if (a.kind === "image") return "image";
	if (a.kind === "video") return "video";
	return a.ext === "pdf" ? "pdf" : "file";
}

/**
 * The clock label the stored row will carry for `at`: the server's own `h:mm AM` in UTC
 * (`live-queries.ts` `clockLabel`), so the time does not change when the stored row lands.
 */
export function timeLabelOf(at: Date): string {
	const hh = at.getUTCHours();
	const h12 = hh % 12 === 0 ? 12 : hh % 12;
	return `${h12}:${String(at.getUTCMinutes()).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
}

/**
 * The message as the sender will see it once stored: their words and formatting, the reply quote, and
 * the files as previews (fresh object URLs for device files, which the composer's own previews do not
 * outlive; a library pick's own thumbnail). Pure apart from the URLs it mints, which it returns.
 */
export function localCopyOf(
	id: string,
	init: Pick<EnqueueSend, "draft" | "attachments" | "replyTo">,
	now: number,
): { message: ChatMessage; urls: string[] } {
	const urls: string[] = [];
	const attachments: MessageAttachment[] = init.attachments.map((a) => {
		let url = a.assetId ? a.previewUrl ?? "" : "";
		if (a.file && (a.kind === "image" || a.kind === "video")) {
			url = URL.createObjectURL(a.file);
			urls.push(url);
		}
		return {
			id: `${id}-${a.id}`,
			kind: attachmentKindOf(a),
			url,
			name: a.name.slice(0, 200),
			ext: a.ext.slice(0, 12),
			width: null,
			height: null,
			assetId: null,
			mimeType: a.file?.type || null,
			mode: a.mode,
			sizeBytes: a.size,
		};
	});
	const memo = init.draft.voice;
	let audio: ChatMessage["audio"] = null;
	if (memo) {
		const url = URL.createObjectURL(memo.file);
		urls.push(url);
		audio = {
			url,
			durationMs: memo.durationMs,
			durationLabel: memo.durationLabel,
			peaks: memo.peaks,
		};
	}
	const at = new Date(now);
	return {
		urls,
		message: {
			id,
			type: "user",
			createdAt: at.toISOString(),
			timeLabel: timeLabelOf(at),
			dayLabel: "Today",
			sender: null,
			isOwn: true,
			text: init.draft.text,
			delta: init.draft.delta,
			replyTo: init.replyTo ? { ...init.replyTo, available: true } : null,
			attachments,
			audio,
			system: null,
			reactions: [],
			pinned: false,
			favorited: false,
		},
	};
}
// #endregion

// #region Sending
/**
 * Hand a draft to the outbox and start delivering it. The composer clears itself as soon as this
 * returns; the feeds draw the entry from the next frame.
 */
export function enqueueSend(init: EnqueueSend): OutboxEntry {
	installLeaveGuard();
	const id = localId();
	const { message, urls } = localCopyOf(id, init, init.now ?? Date.now());
	const draft = init.draft;
	const entry: OutboxEntry = {
		id,
		channelId: init.channelId,
		status: "sending",
		message,
		draft,
		target: init.target,
		uploads: {
			total: draft.files.length + draft.linkedFiles.length + (draft.voice ? 1 : 0),
			settled: 0,
		},
		failure: null,
		serverId: null,
		restore: init.restore,
		onStored: init.onStored,
		urls,
	};
	outbox.value = [...outbox.value, entry];
	void deliver(id);
	return entry;
}

/** One attempt: upload, post, and settle the entry by what the door answered. */
async function deliver(id: string): Promise<void> {
	const start = patch(id, (e) => ({
		...e,
		status: "sending",
		failure: null,
		uploads: { total: e.uploads.total, settled: 0 },
	}));
	if (!start) return;
	const outcome = await dispatchDraft(start.draft, {
		...start.target,
		onUploadSettled: () =>
			patch(id, (e) => ({
				...e,
				uploads: { total: e.uploads.total, settled: Math.min(e.uploads.total, e.uploads.settled + 1) },
			})),
	});
	const entry = find(id);
	if (!entry) return;
	if (outcome.ok) {
		stored(entry, outcome);
		return;
	}
	if (entry.serverId !== null) {
		// A poll already brought the stored row back (claimEchoes): the answer was lost after the commit,
		// so the message is delivered whatever the failure says.
		patch(id, (e) => ({ ...e, status: "sent", failure: null }));
		setTimeout(() => drop(id), SENT_LINGER_MS);
		return;
	}
	const failure = outcome.failure;
	const recovery = failure.recovery ?? "retry";
	if (recovery === "blocked") {
		patch(id, (e) => ({ ...e, status: "flagged", failure }));
		return;
	}
	if (recovery === "edit" && entry.restore?.(failure)) {
		drop(id);
		return;
	}
	patch(id, (e) => ({ ...e, status: "failed", failure }));
}

/** The door stored the row: the feeds append it, the composer follows up, and the entry lingers. */
function stored(entry: OutboxEntry, outcome: Extract<DispatchOutcome, { ok: true }>): void {
	const message = outcome.message as { id?: unknown } | null;
	const serverId = typeof message?.id === "string" ? message.id : entry.serverId;
	batch(() => {
		patch(entry.id, (e) => ({ ...e, status: "sent", failure: null, serverId }));
		// The feeds append the SERVER's row (they ignore an id they already hold, an echo's included).
		if (outcome.message) {
			globalThis.dispatchEvent(
				new CustomEvent<MessageSentDetail>(MESSAGE_SENT_EVENT, {
					detail: { channelId: entry.channelId, message: outcome.message },
				}),
			);
		}
	});
	try {
		entry.onStored?.(outcome);
	} catch {
		// A follow-up that throws changes nothing about what was stored.
	}
	setTimeout(() => drop(entry.id), SENT_LINGER_MS);
}

/** Send a failed message again, as it was. */
export function retrySend(id: string): void {
	const entry = find(id);
	if (!entry || entry.status !== "failed") return;
	void deliver(id);
}

/** Hand a failed draft back to its composer; the bubble stays when the composer holds a new draft. */
export function editSend(id: string): boolean {
	const entry = find(id);
	if (!entry || entry.status === "sending" || entry.status === "sent") return false;
	if (!entry.failure || !entry.restore?.(entry.failure)) return false;
	drop(id);
	return true;
}

/** Remove a failed or blocked message from the sender's view. Nothing was stored, so nothing else changes. */
export function dismissSend(id: string): void {
	const entry = find(id);
	if (!entry || entry.status === "sending") return;
	drop(id);
}
// #endregion

// #region What the feeds read
/**
 * The local copies a feed draws below its stored rows: everything not yet stored, oldest first.
 *
 * `sender` is the viewer as the feed's own stored rows name them ({@link ownSenderOf}): a local copy
 * then groups with the viewer's run above it exactly as the stored row will, so the bubble's corners do
 * not change when it lands.
 */
export function pendingFor(channelId: string, sender: ChatMessage["sender"] = null): ChatMessage[] {
	return outbox.value.flatMap((e) =>
		e.channelId === channelId && e.status !== "sent" ? [{ ...e.message, sender }] : []
	);
}

/**
 * A key that changes whenever a feed's unsent entries change in number or state: a feed re-pins on it,
 * because a send that fails or is blocked grows its row by the line that says why.
 */
export function pendingStateKey(channelId: string): string {
	return outbox.value.flatMap((e) =>
		e.channelId === channelId && e.status !== "sent" ? [`${e.id}:${e.status}`] : []
	).join("|");
}

/** The viewer as a feed's own stored rows name them (the newest one's sender), or null. */
export function ownSenderOf(messages: readonly ChatMessage[]): ChatMessage["sender"] {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (m.isOwn && m.sender) return m.sender;
	}
	return null;
}

/** A bubble's delivery state by its id: a local copy's, or a just-stored row's (`sent`). */
export function deliveryOf(id: string): BubbleDelivery | null {
	const entry = outbox.value.find((e) => e.id === id || (e.serverId !== null && e.serverId === id));
	if (!entry) return null;
	if (entry.id !== id && entry.status !== "sent") return null;
	return { status: entry.status, failure: entry.failure, uploads: entry.uploads };
}

/** Whether a message has the same words and file count as a local copy. */
function echoes(stored: ChatMessage, local: ChatMessage): boolean {
	return stored.text.trim() === local.text.trim() &&
		stored.attachments.length === local.attachments.length &&
		(stored.audio === null) === (local.audio === null);
}

/**
 * Pair the viewer's own rows a poll brought with the sends still in flight in `channelId`, oldest
 * first, so the stored row replaces its local copy instead of joining it. Returns how many it paired.
 */
export function claimEchoes(channelId: string, arrivals: readonly ChatMessage[]): number {
	let paired = 0;
	const claimed = new Set(outbox.value.flatMap((e) => (e.serverId ? [e.serverId] : [])));
	batch(() => {
		for (const arrival of arrivals) {
			if (!arrival.isOwn || claimed.has(arrival.id)) continue;
			const match = outbox.value.find((e) =>
				e.channelId === channelId && e.status === "sending" && e.serverId === null &&
				echoes(arrival, e.message)
			);
			if (!match) continue;
			claimed.add(arrival.id);
			patch(match.id, (e) => ({ ...e, status: "sent", serverId: arrival.id }));
			paired += 1;
		}
	});
	return paired;
}
// #endregion

// #region Leaving mid-send
let guardInstalled = false;

/** Ask before a page leave would cancel a send still in flight (installed on the first send). */
function installLeaveGuard(): void {
	if (guardInstalled || typeof globalThis.addEventListener !== "function") return;
	guardInstalled = true;
	globalThis.addEventListener("beforeunload", (event: BeforeUnloadEvent) => {
		if (!outbox.peek().some((e) => e.status === "sending")) return;
		event.preventDefault();
		event.returnValue = "";
	});
}
// #endregion
