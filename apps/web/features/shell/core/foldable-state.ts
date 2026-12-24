/**
 * foldable-state — how a foldable is being held, as one word the shell can act on (DESIGN_SYSTEM.md §D.16).
 *
 * Three browser signals go in, each optional and each read on its own: the posture (`navigator.devicePosture`),
 * the segments the fold splits the viewport into (`window.viewport.segments`) and the turn of the screen
 * (`screen.orientation`). One {@link FoldState} comes out, in {@link foldState} for script and on the shell
 * root as `data-posture`, `data-segments` and `data-fold-axis`.
 *
 * **The segments decide.** They are the only signal that says where the crease is, and a layout cannot keep
 * off a crease nobody has placed. A posture of `folded` with one segment is a window that lies wholly on one
 * side of the fold, and it is `flat` here like any other screen.
 *
 * **No layout waits for this.** The stylesheets divide the shell with the same two media queries, so the
 * panes are right in the first paint and stay right if this never runs. What script adds is the state that
 * markup needs, and the reader's place in the page.
 *
 * Safari and Firefox have neither API: every read below answers "one flat screen" there.
 */
import { type ReadonlySignal, signal } from "@preact/signals";
import {
	type FoldAxis,
	foldAxisOf,
	type SegmentScope,
	SIDE_BY_SIDE_QUERY,
	STACKED_QUERY,
	viewportSegments,
} from "@ui/core/viewport-segments.ts";

// #region Model
/**
 * - `flat`: one screen, or a fold that is not across this window.
 * - `book-split`: two panes side by side.
 * - `laptop-stack`: one pane above the other, the lower one lying on a table.
 * - `tent-stack`: the same two panes with the device stood on its edges, the other way up. It is laid out
 *   exactly as `laptop-stack`: no browser reports a tent, and {@link deriveFoldState} can only infer one.
 */
export type FoldMode = "flat" | "book-split" | "laptop-stack" | "tent-stack";

/** How the device is held. */
export interface FoldState {
	mode: FoldMode;
	/** How many parts the viewport is in. */
	segments: number;
	/** Which way the crease runs on the screen. `none` whenever `mode` is `flat`. */
	axis: FoldAxis;
}

/** What the browser said, before it is made sense of. `null` is "it did not say". */
export interface FoldSignals {
	posture: string | null;
	segments: number;
	axis: FoldAxis;
	/** Degrees the screen is turned from the way the device is naturally held. */
	angle: number | null;
	/** `portrait-primary` and its three siblings. */
	orientation: string | null;
}

/** The state of every device that does not fold, and of the server. */
export const FLAT: FoldState = { mode: "flat", segments: 1, axis: "none" };

/** Whether the screen is the other way up. The angle says so of any device; its name only of an upright one. */
function upsideDown({ angle, orientation }: FoldSignals): boolean {
	return angle === null ? orientation === "portrait-secondary" : Math.abs(angle) === 180;
}

/**
 * Make one state of the signals.
 *
 * A tent is a folded device with its crease across the screen and the screen upside down, because standing
 * a laptop-shaped device on its edges turns it over. A quarter turn cannot say which: on a phone that opens
 * like a book, either quarter turn is a laptop.
 */
export function deriveFoldState(signals: FoldSignals): FoldState {
	const { posture, segments, axis } = signals;
	if (axis === "none") return { ...FLAT, segments: Math.max(segments, 1) };
	if (axis === "vertical") return { mode: "book-split", segments, axis };
	const tent = posture === "folded" && upsideDown(signals);
	return { mode: tent ? "tent-stack" : "laptop-stack", segments, axis };
}
// #endregion

// #region Reading
/** Something that can be listened to. Older browsers have the object and not the method. */
interface Listenable {
	addEventListener?(type: string, listener: () => void): void;
	removeEventListener?(type: string, listener: () => void): void;
}

/** The part of the browser that is read, every piece of it optional. */
export interface FoldScope extends SegmentScope, Listenable {
	navigator?: { devicePosture?: (Listenable & { type?: string }) | null };
	screen?: { orientation?: (Listenable & { type?: string; angle?: number }) | null };
	document?: Listenable & { visibilityState?: string };
	matchMedia?(query: string): Listenable & { matches: boolean };
	requestAnimationFrame?(callback: () => void): number;
	cancelAnimationFrame?(handle: number): void;
}

const FOLDED_QUERY = "(device-posture: folded)";
const CONTINUOUS_QUERY = "(device-posture: continuous)";

/** The browser this page is in. On a server it has none of the parts, which every read allows for. */
const here = (): FoldScope => globalThis as unknown as FoldScope;

/** Whether a query matches. One the browser does not know never does, and says nothing about it. */
const matches = (scope: FoldScope, query: string): boolean =>
	scope.matchMedia?.(query).matches ?? false;

/** The script API is kept from an insecure origin; the media feature behind it is not. */
function readPosture(scope: FoldScope): string | null {
	const type = scope.navigator?.devicePosture?.type;
	if (type) return type;
	if (matches(scope, FOLDED_QUERY)) return "folded";
	return matches(scope, CONTINUOUS_QUERY) ? "continuous" : null;
}

function readSplit(scope: FoldScope): Pick<FoldSignals, "segments" | "axis"> {
	const segments = viewportSegments(scope);
	if (segments.length > 0) return { segments: segments.length, axis: foldAxisOf(segments) };
	if (matches(scope, SIDE_BY_SIDE_QUERY)) return { segments: 2, axis: "vertical" };
	if (matches(scope, STACKED_QUERY)) return { segments: 2, axis: "horizontal" };
	return { segments: 1, axis: "none" };
}

/** Read the three signals. Never throws for one that is missing. */
export function readFoldSignals(scope: FoldScope = here()): FoldSignals {
	const orientation = scope.screen?.orientation;
	return {
		posture: readPosture(scope),
		...readSplit(scope),
		angle: orientation?.angle ?? null,
		orientation: orientation?.type ?? null,
	};
}
// #endregion

// #region State
const state = signal<FoldState>(FLAT);

/** How the device is held now. {@link FLAT} until {@link bindFoldState} runs, and always on the server. */
export const foldState: ReadonlySignal<FoldState> = state;

/** The shell root, whichever of the two shells the page is in. */
const SHELL_ROOT = ".ui-app-shell, .guest-shell";

const ATTRIBUTES = {
	"data-posture": (at: FoldState) => at.mode,
	"data-segments": (at: FoldState) => String(at.segments),
	"data-fold-axis": (at: FoldState) => at.axis,
};

const same = (a: FoldState, b: FoldState): boolean =>
	a.mode === b.mode && a.segments === b.segments && a.axis === b.axis;

/** The element the attributes are written on. */
export type FoldRoot = Pick<Element, "setAttribute" | "removeAttribute">;

/**
 * Follow the device, and say how it is held on {@link foldState} and on `root`. Returns the undo.
 *
 * One turn of a folded device fires up to six events, some before the viewport has its new shape, so they
 * are read once, together, in the next frame. A page in the background gets no frames: what happened to the
 * device meanwhile is read as the page is shown again.
 *
 * Nothing is announced unless the state changed, and nothing on the page is rebuilt when it does. The route,
 * a draft and the inbox poller are not touched by a fold because nothing here can reach them.
 */
export function bindFoldState(
	root: FoldRoot | null = here().document ? document.querySelector(SHELL_ROOT) : null,
	scope: FoldScope = here(),
): () => void {
	const write = (next: FoldState): void => {
		if (!same(next, state.peek())) state.value = next;
		for (const [name, value] of Object.entries(ATTRIBUTES)) root?.setAttribute(name, value(next));
	};
	const read = (): void => write(deriveFoldState(readFoldSignals(scope)));

	let frame = 0;
	const later = (): void => {
		if (!scope.requestAnimationFrame) return read();
		scope.cancelAnimationFrame?.(frame);
		frame = scope.requestAnimationFrame(read);
	};
	const shown = (): void => {
		if (scope.document?.visibilityState !== "hidden") read();
	};

	const sources: [Listenable | null | undefined, string, () => void][] = [
		[scope.navigator?.devicePosture, "change", later],
		[scope.screen?.orientation, "change", later],
		[scope, "resize", later],
		[scope, "orientationchange", later],
		[scope.document, "visibilitychange", shown],
		...[SIDE_BY_SIDE_QUERY, STACKED_QUERY, FOLDED_QUERY].map((
			query,
		): [Listenable | undefined, string, () => void] => [
			scope.matchMedia?.(query),
			"change",
			later,
		]),
	];
	for (const [source, type, listener] of sources) source?.addEventListener?.(type, listener);
	read();

	return () => {
		scope.cancelAnimationFrame?.(frame);
		for (const [source, type, listener] of sources) source?.removeEventListener?.(type, listener);
		for (const name of Object.keys(ATTRIBUTES)) root?.removeAttribute(name);
		state.value = FLAT;
	};
}
// #endregion
