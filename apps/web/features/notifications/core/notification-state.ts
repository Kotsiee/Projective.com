import { signal } from "@preact/signals";
import type { NotificationSummary } from "@projective/types/comms";
import { subscribeDevSeam } from "@web/utils/dev-seam.ts";
import { chatReads } from "./chat-reads.ts";
import { BURST_POLL_MS, hasArrivals, POLL_MS } from "./notification-model.ts";
import { NotificationService } from "./NotificationService.ts";

/**
 * notification-state — the inbox state every surface on a page shares: the badge summary (the header
 * dot, the tab counts) and an arrival pulse the open lists refresh on. ONE poller feeds both, started
 * by the shell's persistent host (`ShellHost`), so a page with the drawer and `/notifications` open
 * still makes one `/summary` read per tick (Decision #173: poll the summary, no Realtime socket in the
 * client).
 */

/**
 * Whether the notifications drawer is open. Shared because its openers (the header's bell, the header's
 * right-click menu) and the drawer itself (`ShellHost`) are in different islands.
 */
export const notificationDrawerOpen = signal(false);

/** The latest badge summary, `null` until the first read lands. */
export const inboxSummary = signal<NotificationSummary | null>(null);

/** Bumped whenever a summary shows something new arrived; open lists merge their head on change. */
export const inboxArrivals = signal(0);

/** Bumped when the whole inbox is swapped (a Dev Context Switcher change); open lists reload. */
export const inboxEpoch = signal(0);

/** Publish a summary from any read (a list page carries one too), pulsing on arrivals. */
export function publishSummary(next: NotificationSummary): void {
	if (hasArrivals(inboxSummary.peek(), next)) inboxArrivals.value++;
	inboxSummary.value = next;
}

/** Summary reads sent, answered, and the newest one published. */
let sent = 0;
let answered = 0;
let published = 0;

/**
 * Re-read the summary now — after a write, on focus, on every tick. An answer that lands after a later
 * read's is dropped: it was taken before the write the later one followed, and would undo it.
 */
export async function refreshSummary(): Promise<void> {
	const turn = ++sent;
	const next = await NotificationService.summary();
	answered++;
	if (!next || turn < published) return;
	published = turn;
	publishSummary(next);
}

/**
 * A chat was just read, and its message notices with it (`chat-reads`): put the Messages dot out now
 * rather than on the next tick. Nothing to re-read when the summary held already has no unread message
 * notice and no older read is still on its way with one.
 */
async function refreshAfterChatRead(): Promise<void> {
	const held = inboxSummary.peek();
	if (held && !held.byCategory.messages && sent === answered) return;
	await refreshSummary();
}

/**
 * Poll `/summary` while the tab is visible: every {@link POLL_MS}, at once on becoming visible again,
 * and every {@link BURST_POLL_MS} while the dev burst runs. Re-reads it at once when a chat on the page
 * is read. Returns the stop function.
 */
export function startInboxPolling(): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const schedule = () => {
		clearTimeout(timer);
		// A tick still in flight when the poller stops must not re-arm it.
		if (stopped || document.visibilityState !== "visible") return;
		timer = setTimeout(tick, NotificationService.bursting() ? BURST_POLL_MS : POLL_MS);
	};
	const tick = async () => {
		await refreshSummary();
		schedule();
	};
	const onVisible = () => {
		if (document.visibilityState === "visible") void tick();
		else clearTimeout(timer);
	};
	// A dev axis change swaps the whole inbox: drop the old baseline so it reads as a reset, not arrivals.
	const unsubscribe = subscribeDevSeam(() => {
		inboxSummary.value = null;
		inboxEpoch.value++;
		void tick();
	});
	// `subscribe` also answers at once with the current count, which is not a read.
	let reads = chatReads.peek();
	const unsubscribeReads = chatReads.subscribe((count) => {
		if (count === reads) return;
		reads = count;
		void refreshAfterChatRead();
	});
	document.addEventListener("visibilitychange", onVisible);
	void tick();
	return () => {
		stopped = true;
		clearTimeout(timer);
		unsubscribe();
		unsubscribeReads();
		document.removeEventListener("visibilitychange", onVisible);
	};
}
