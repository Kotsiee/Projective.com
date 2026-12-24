/**
 * fold-scroll-anchor — the reader's place in the page, kept across a fold (DESIGN_SYSTEM.md §D.16).
 *
 * Folding halves the page's width or gives it back, so every paragraph above the reader changes height and
 * the same scroll offset is somewhere else in the page. What is kept is not an offset but the thing being
 * read: the element at the top of the page's own content, and how far down it the line fell.
 *
 * By the time a browser says the device has folded, the page is already laid out for its new shape. So the
 * place is noted as each scroll settles, and only looked up when the fold comes.
 */
import { effect } from "@preact/signals";
import { PAGE_CANVAS_MAIN_ID } from "@ui/navigation/components/PageCanvas.tsx";
import { foldState } from "./foldable-state.ts";

// #region Model
/** An element the reading line fell on, and how far down it: 0 at its top edge, 1 at its bottom. */
export interface ScrollMark {
	el: Element;
	at: number;
}

/** Where the reader is. Either end of the page is itself, whatever is drawn there. */
export type ScrollAnchor =
	| { kind: "start" }
	| { kind: "end" }
	| { kind: "line"; line: number; marks: readonly ScrollMark[] };

/** How far to scroll so the mark's place in its element is back on the reading line. */
export function scrollToMark(
	box: { top: number; height: number },
	at: number,
	line: number,
): number {
	return box.top + at * box.height - line;
}

/** On a feed whose newest entry is last: a page showing all of one is a page at its end. */
const READS_FROM_END = '[data-reads-from="end"]';
/** How long a scroll rests before it is where the reader is, and how long a fold takes to settle. */
const SETTLE_MS = 150;
/** The step down the screen while looking for the first line of content under the pinned bars. */
const LOOK_STEP_PX = 24;
// #endregion

// #region Page
/** The first thing in the page's own content below whatever is pinned over it, and the line it was met on. */
function firstLine(main: Element): { el: Element; line: number } | null {
	const { left, right } = main.getBoundingClientRect();
	const x = (Math.max(left, 0) + Math.min(right, globalThis.innerWidth)) / 2;
	for (let line = 1; line < globalThis.innerHeight; line += LOOK_STEP_PX) {
		const el = document.elementFromPoint(x, line);
		if (el && el !== main && main.contains(el)) return { el, line };
	}
	return null;
}

/**
 * Note where the reader is, or `null` where nothing of the page's own is on screen. The element met is kept
 * with everything it stands in, because a list that draws only the rows on screen may have dropped the
 * innermost one by the time it is looked for.
 */
export function noteScrollAnchor(main: Element): ScrollAnchor | null {
	const page = document.documentElement;
	const atStart = globalThis.scrollY <= 0;
	const atEnd = globalThis.scrollY + globalThis.innerHeight >= page.scrollHeight - 1;
	// With all of it on screen both are true, and what matters is the end the page is read from.
	if (atEnd && (!atStart || main.querySelector(READS_FROM_END))) return { kind: "end" };
	if (atStart) return { kind: "start" };
	const met = firstLine(main);
	if (!met) return null;
	const marks: ScrollMark[] = [];
	for (let el: Element | null = met.el; el && el !== main; el = el.parentElement) {
		const { top, height } = el.getBoundingClientRect();
		if (height > 0) marks.push({ el, at: (met.line - top) / height });
	}
	return { kind: "line", line: met.line, marks };
}

/** Put the reader back where `anchor` found them, in one step. */
export function returnToAnchor(anchor: ScrollAnchor): void {
	if (anchor.kind !== "line") {
		const top = anchor.kind === "start" ? 0 : document.documentElement.scrollHeight;
		globalThis.scrollTo({ top, behavior: "instant" });
		return;
	}
	const mark = anchor.marks.find(({ el }) => el.isConnected && el.getClientRects().length > 0);
	if (!mark) return;
	const by = scrollToMark(mark.el.getBoundingClientRect(), mark.at, anchor.line);
	if (Math.abs(by) >= 1) globalThis.scrollBy({ top: by, behavior: "instant" });
}

/**
 * Keep the reader's place whenever the device goes from one way of being held to another. Returns the undo.
 *
 * While the page changes shape its scroll moves by itself, and none of that is the reader's: from a resize
 * until the page has settled no scroll is noted, so a device passed through three postures in a second comes
 * back to the line it started from.
 */
export function bindFoldScrollAnchor(): () => void {
	const main = document.getElementById(PAGE_CANVAS_MAIN_ID);
	if (!main) return () => {};

	let anchor = noteScrollAnchor(main);
	let resting: ReturnType<typeof setTimeout> | undefined;
	let settling: ReturnType<typeof setTimeout> | undefined;
	let frame = 0;

	const onScroll = (): void => {
		if (settling !== undefined) return;
		clearTimeout(resting);
		resting = setTimeout(() => (anchor = noteScrollAnchor(main) ?? anchor), SETTLE_MS);
	};
	const hold = (): void => {
		clearTimeout(resting);
		clearTimeout(settling);
		settling = setTimeout(() => (settling = undefined), 2 * SETTLE_MS);
	};

	let mode = foldState.peek().mode;
	const stop = effect(() => {
		const next = foldState.value.mode;
		if (next === mode) return;
		mode = next;
		hold();
		if (!anchor) return;
		const kept = anchor;
		returnToAnchor(kept);
		// Once more when what is drawn from script (a virtual list, the lane) has had its frame.
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => {
			frame = requestAnimationFrame(() => returnToAnchor(kept));
		});
	});

	globalThis.addEventListener("scroll", onScroll, { passive: true });
	globalThis.addEventListener("resize", hold);
	return () => {
		stop();
		cancelAnimationFrame(frame);
		clearTimeout(resting);
		clearTimeout(settling);
		globalThis.removeEventListener("scroll", onScroll);
		globalThis.removeEventListener("resize", hold);
	};
}
// #endregion
