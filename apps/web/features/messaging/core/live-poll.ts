import {
	applyMessageChange,
	type MessageChange,
	type ReactionChange,
} from "@projective/types/messaging";
import type { MessageReaction } from "@projective/types/projects";
import type { ChatMessage } from "../types/messaging-types.ts";
import type { PollAnswer } from "./api.ts";
import { withMyReaction } from "./message-reactions.ts";
import type { VisibilitySource } from "./read-marks.ts";

/**
 * live-poll — how an open page keeps up with its messages without a socket (Decision #339, ruling
 * N2): the chat feed's long-poll of `GET /api/messaging/since` and the inbox lane's 30 s re-read, both
 * driven by one scheduler ({@link startLivePoll}), and the merges that land what a poll brought: new
 * messages ({@link mergeArrivals}), messages changed in place, edited or deleted for everyone
 * ({@link reviseMessages}), and reactions added or taken back ({@link reviseReactions}). Pure and
 * DOM-free, so it is tested with a fake clock.
 *
 * The scheduler's rules: it polls only while the tab is visible (hiding aborts the request in flight
 * and drops the timer; showing it again polls at once); one request is in flight at a time; after an
 * answer it waits its interval (none for the long-poll, whose server does the waiting) and at least
 * the server's `Retry-After`; after a failure it backs off exponentially from one second to a minute;
 * a `401` or `404` stops it, because asking again will not change either.
 */

// #region Scheduler
/** What one request came to, as the scheduler needs it. */
export interface PollOutcome {
	/** Whether it succeeded (changed or unchanged). */
	ok: boolean;
	/** Whether it brought something new, so the next poll may follow at once. */
	changed: boolean;
	/** The server's `Retry-After`, in milliseconds. */
	retryAfterMs: number | null;
	/** Stop polling for good: the session is gone or the chat no longer exists for this viewer. */
	stop: boolean;
	/** The request was aborted (the tab hid); the visibility handler resumes it. */
	aborted: boolean;
}

/** The clock the scheduler runs on; tests pass a fake one. */
export interface PollTimers {
	setTimeout(fn: () => void, ms: number): number;
	clearTimeout(id: number | undefined): void;
	now(): number;
}

/** What {@link startLivePoll} schedules. */
export interface LivePollOptions {
	/** One request; it applies what it learned and reports the outcome. Must not throw. */
	request(signal: AbortSignal): Promise<PollOutcome>;
	/** How long to wait after a successful answer: 0 for the long-poll, 30 000 for the lane. */
	intervalMs: number;
	/**
	 * How long to wait before the first poll (default 0). The lane waits its interval, because the
	 * list it starts from was read by the same request that drew the page.
	 */
	initialDelayMs?: number;
	/** The document whose visibility gates the polling. */
	visibility: VisibilitySource;
	timers?: PollTimers;
}

/** A running poll. */
export interface LivePoll {
	/** Poll now (after the request in flight, if there is one) — e.g. when news arrived elsewhere. */
	kick(): void;
	/** Stop for good; aborts the request in flight. Idempotent. */
	stop(): void;
}

/** The first back-off after a failure; it doubles per consecutive failure. */
export const POLL_BACKOFF_MS = 1_000;
/** The longest back-off. */
export const POLL_BACKOFF_MAX_MS = 60_000;
/**
 * The shortest cycle after an answer that brought nothing: a server that answers an up-to-date poll
 * at once, without the `Retry-After` it should send, cannot turn the page into a request loop.
 */
export const POLL_MIN_CYCLE_MS = 500;

const SYSTEM_TIMERS: PollTimers = {
	setTimeout: (fn, ms) => setTimeout(fn, ms) as unknown as number,
	clearTimeout: (id) => clearTimeout(id),
	now: () => Date.now(),
};

/** The scheduler's view of a transport answer: `401` and `404` stop it. */
export function pollOutcomeOf<T>(answer: PollAnswer<T>): PollOutcome {
	switch (answer.kind) {
		case "changed":
			return {
				ok: true,
				changed: true,
				retryAfterMs: answer.retryAfterMs,
				stop: false,
				aborted: false,
			};
		case "unchanged":
			return {
				ok: true,
				changed: false,
				retryAfterMs: answer.retryAfterMs,
				stop: false,
				aborted: false,
			};
		case "failed":
			return {
				ok: false,
				changed: false,
				retryAfterMs: answer.retryAfterMs,
				stop: answer.status === 401 || answer.status === 404,
				aborted: false,
			};
		case "aborted":
			return { ok: false, changed: false, retryAfterMs: null, stop: false, aborted: true };
	}
}

/** Start polling while the page is visible. Returns the handle to kick or stop it. */
export function startLivePoll(options: LivePollOptions): LivePoll {
	const timers = options.timers ?? SYSTEM_TIMERS;
	const doc = options.visibility;
	let stopped = false;
	let timer: number | undefined;
	let inFlight: AbortController | null = null;
	let kicked = false;
	let failures = 0;

	const visible = () => doc.visibilityState === "visible";

	function schedule(ms: number): void {
		timers.clearTimeout(timer);
		timer = undefined;
		if (stopped || !visible()) return;
		timer = timers.setTimeout(() => void run(), Math.max(0, ms));
	}

	async function run(): Promise<void> {
		timer = undefined;
		if (stopped || inFlight || !visible()) return;
		const controller = new AbortController();
		inFlight = controller;
		const started = timers.now();
		const outcome = await options.request(controller.signal).catch((): PollOutcome => ({
			ok: false,
			changed: false,
			retryAfterMs: null,
			stop: false,
			aborted: controller.signal.aborted,
		}));
		if (inFlight === controller) inFlight = null;
		if (stopped || outcome.aborted || controller.signal.aborted) return;
		if (outcome.stop) {
			stop();
			return;
		}
		const retry = outcome.retryAfterMs ?? 0;
		if (kicked) {
			kicked = false;
			schedule(retry);
			return;
		}
		if (outcome.ok) {
			failures = 0;
			const elapsed = timers.now() - started;
			const floor = outcome.changed ? 0 : Math.max(0, POLL_MIN_CYCLE_MS - elapsed);
			schedule(Math.max(options.intervalMs, retry, floor));
			return;
		}
		failures++;
		const backoff = Math.min(POLL_BACKOFF_MAX_MS, POLL_BACKOFF_MS * 2 ** (failures - 1));
		schedule(Math.max(backoff, retry));
	}

	function onVisibility(): void {
		if (visible()) {
			if (!inFlight) schedule(0);
			return;
		}
		timers.clearTimeout(timer);
		timer = undefined;
		inFlight?.abort();
		inFlight = null;
	}

	function stop(): void {
		if (stopped) return;
		stopped = true;
		timers.clearTimeout(timer);
		timer = undefined;
		inFlight?.abort();
		inFlight = null;
		doc.removeEventListener("visibilitychange", onVisibility);
	}

	doc.addEventListener("visibilitychange", onVisibility);
	schedule(options.initialDelayMs ?? 0);

	return {
		kick() {
			if (stopped || !visible()) return;
			if (inFlight) {
				kicked = true;
				return;
			}
			schedule(0);
		},
		stop,
	};
}
// #endregion

// #region Merge
/**
 * Land a poll's messages in a feed: those not already in it (by id — the sender's own message, which
 * the composer appended on send, is not doubled), in time order. A message older than the oldest one
 * loaded is left to the history pager, which loads it in its place. `null` when nothing is new.
 */
export function mergeArrivals(
	current: readonly ChatMessage[],
	arrivals: readonly ChatMessage[],
): { messages: ChatMessage[]; added: ChatMessage[] } | null {
	const held = new Set(current.map((m) => m.id));
	const floor = current.length > 0 ? Date.parse(current[0].createdAt) : Number.NEGATIVE_INFINITY;
	const added = arrivals.filter((m, i) =>
		!held.has(m.id) && arrivals.findIndex((x) => x.id === m.id) === i &&
		!(Date.parse(m.createdAt) < floor)
	);
	if (added.length === 0) return null;
	const last = current.length > 0
		? Date.parse(current[current.length - 1].createdAt)
		: Number.NEGATIVE_INFINITY;
	const inOrder = added.every((m, i) =>
		!(Date.parse(m.createdAt) < (i === 0 ? last : Date.parse(added[i - 1].createdAt)))
	);
	const messages = [...current, ...added];
	if (!inOrder) {
		// A stable sort: messages sharing an instant keep the order they arrived in.
		messages.sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
	}
	return { messages, added };
}

/**
 * Apply a poll's changes — a message edited, or deleted for everyone (PROJECTS CH1) — to the messages
 * a feed holds, through `applyMessageChange`, the same merge the author's own edit takes. A change to a
 * message not loaded is dropped: the history pager draws it as it now is. `null` when no held message
 * changed; otherwise the new list and the ids that were deleted.
 */
export function reviseMessages(
	current: readonly ChatMessage[],
	changes: readonly MessageChange[],
): { messages: ChatMessage[]; deleted: string[] } | null {
	if (changes.length === 0) return null;
	const byId = new Map(changes.map((change) => [change.id, change]));
	const deleted: string[] = [];
	let touched = false;
	const messages = current.map((message) => {
		const change = byId.get(message.id);
		if (!change) return message;
		touched = true;
		if (change.deleted && !message.deleted) deleted.push(message.id);
		return applyMessageChange(message, change);
	});
	return touched ? { messages, deleted } : null;
}

/** The viewer's reactions still in flight: message id → emoji → whether they asked to be in it. */
export type PendingReactions = ReadonlyMap<string, ReadonlyMap<string, boolean>>;

/**
 * The server's buckets in the order the row already draws them: a bucket still there keeps its
 * place, a new one joins at the end in the server's order, one the server dropped goes. A count
 * moving never reorders the chips under the reader's eye.
 */
function inDrawnOrder(
	drawn: readonly MessageReaction[],
	next: readonly MessageReaction[],
): MessageReaction[] {
	const byEmoji = new Map(next.map((r) => [r.emoji, r]));
	const kept = drawn.flatMap((r) => {
		const now = byEmoji.get(r.emoji);
		return now ? [now] : [];
	});
	const seen = new Set(kept.map((r) => r.emoji));
	return [...kept, ...next.filter((r) => !seen.has(r.emoji))];
}

/**
 * Whether a poll's reaction changes can have told the viewer something: one is on a message of theirs,
 * since only a message's author is told about a reaction (`comms.tg_notify_reaction`), or on a message
 * not loaded here, whose author this page cannot know. The open chat is then marked read again, as it is
 * for a message that lands.
 */
export function reactionsReachViewer(
	current: readonly ChatMessage[],
	changes: readonly ReactionChange[],
): boolean {
	if (changes.length === 0) return false;
	const own = new Map(current.map((message) => [message.id, message.isOwn]));
	return changes.some((change) => own.get(change.id) ?? true);
}

/** Whether two bucket lists draw the same chips. */
function sameBuckets(a: readonly MessageReaction[], b: readonly MessageReaction[]): boolean {
	return a.length === b.length &&
		a.every((r, i) => r.emoji === b[i].emoji && r.count === b[i].count && r.mine === b[i].mine);
}

/**
 * Apply a poll's reaction changes (PRD-E20) — someone added or took back a reaction — to the messages
 * a feed holds: each held message's chips become the server's, in the order already drawn. A reaction
 * the viewer tapped whose write has not answered yet (`pending`) keeps the viewer's side of it, so a
 * poll that raced the tap never undoes it on screen; the write's own bump brings the settled counts
 * next. A tombstone and a message not loaded are left. `null` when no held message's chips changed.
 */
export function reviseReactions(
	current: readonly ChatMessage[],
	changes: readonly ReactionChange[],
	pending: PendingReactions = new Map(),
): ChatMessage[] | null {
	if (changes.length === 0) return null;
	const byId = new Map(changes.map((change) => [change.id, change.reactions]));
	let touched = false;
	const messages = current.map((message) => {
		const next = byId.get(message.id);
		if (!next || message.deleted) return message;
		let reactions = inDrawnOrder(message.reactions, next);
		for (const [emoji, mine] of pending.get(message.id) ?? []) {
			reactions = withMyReaction(reactions, emoji, mine);
		}
		if (sameBuckets(message.reactions, reactions)) return message;
		touched = true;
		return { ...message, reactions };
	});
	return touched ? messages : null;
}
// #endregion
