/// <reference lib="dom" />

import { options as preactOptions, type VNode } from "preact";
import { effect, type ReadonlySignal, untracked } from "@preact/signals";
import { topLoader } from "@ui/feedback/core/top-loader.ts";
import { SKELETON_DELAY_MS } from "@ui/feedback/core/skeleton-gate.ts";
import { browserIsOffline } from "@web/utils/offline-guards.ts";
import {
	CLIENT_NAV_ATTR,
	clientNavClickOf,
	clientNavDestination,
	declineClientNav,
	isPartialFetch,
} from "@web/utils/client-nav.ts";

/**
 * partial-swap — the one engine behind every surface that swaps its page in place with Partials
 * (Decisions #699, #704). The client navigation runtime does the swap itself; a surface's swap host
 * (an island that sits OUTSIDE its partials, so it persists across every swap) starts this engine
 * once on mount, and the engine owns everything around the swap:
 *
 * - **Start.** A click the runtime took (classified in the capture phase, before the runtime's own
 *   listener, and confirmed as it bubbles past `window`: the runtime prevented the default and
 *   pushed the address), or a `popstate` onto an entry the runtime pushed, starts a swap toward an
 *   address the surface owns. The frame turns `aria-busy`, the top progress line runs, and the
 *   host's `onStart` names the destination (its status sentence, and the start event its persistent
 *   navigation points ahead on).
 * - **Skeleton.** Once the swap has run for {@link PARTIAL_SKELETON_DELAY_MS}, the frame takes
 *   `data-swap="skeleton"` (the surface's CSS takes the old body out of the flow) and `onSkeleton`
 *   draws the destination's placeholder. Not when the answer has already arrived (resource timing
 *   reports the partial fetch complete): the runtime is then only importing the answer's islands
 *   and rendering it, and a placeholder shown for those few milliseconds is a blink.
 * - **End.** The new body's sync island announces itself on mount and the host calls
 *   {@link PartialSwap.arrive}: the swap settles, and focus that lived in the old body moves to the
 *   arriving page's heading.
 * - **Fallback.** A swap that rejects (a failed fetch, a response without the partials) or has not
 *   landed within {@link PARTIAL_SWAP_TIMEOUT_MS} loads the address the runtime already pushed the
 *   ordinary way.
 * - **Guard.** A client-nav click to an address the surface does not own, or any while the browser is
 *   offline, is declined for that one event, so the browser (or the offline guard) owns it as before.
 * - **Hold.** While the surface's `hold` answers `true` (an open money dialog, unsaved edits), its own
 *   clicks are declined too, and Back or Forward onto a swapped entry loads that entry in full.
 * - **Untracked unmount.** Every component's unmount work, its layout effect cleanups included, runs
 *   outside signal tracking ({@link installUntrackedUnmount}), so the departing body can never stall
 *   the next swap.
 *
 * {@link partialNavChannel} gives a surface its two window events: arrival (`pj:<scope>-nav`, sent by
 * the body's sync island) and start (`pj:<scope>-nav-start`, sent by the host's `onStart`).
 *
 * The runtime is `@projective/render/navigation` (Decision #761). What this engine relies on: the
 * click prevented and pushed before its first await, the `fClientNav` entries, the reload while the
 * first `[f-client-nav]` reads `"false"`, and the resource timing of the `fresh-partial` fetch.
 */

// #region Timing
/**
 * How long a swap shows the old body before the skeleton replaces it — the shared skeleton gate's
 * delay (`SKELETON_DELAY_MS`, `@projective/ui/feedback`), so a quick answer never flashes a placeholder.
 */
export const PARTIAL_SKELETON_DELAY_MS = SKELETON_DELAY_MS;
/** How long a swap may take before the page loads the address the ordinary way instead. */
export const PARTIAL_SWAP_TIMEOUT_MS = 10_000;
// #endregion

// #region Rules
/**
 * Whether the runtime took a client-nav click, read once its listener has run: the runtime prevents
 * the default and pushes the address (a click on the page already shown is refetched with no push,
 * so the address already matches). A click a later handler kept fails this, and starts nothing.
 */
export function clientNavTaken(defaultPrevented: boolean, currentHref: string, dest: URL): boolean {
	return defaultPrevented && currentHref === dest.href;
}

/** Whether a history entry's state is one client navigation pushed. */
export function isClientNavState(state: unknown): boolean {
	return typeof state === "object" && state !== null &&
		(state as { fClientNav?: unknown }).fClientNav === true;
}

/**
 * Whether a resource timing entry is the running swap's answer: a partial fetch that started at or
 * after the event that began the swap (`event.timeStamp`, the same timeline), so a late entry from an
 * earlier swap never counts.
 */
export function isSwapAnswer(entry: { name: string; startTime: number }, began: number): boolean {
	return entry.startTime >= began && isPartialFetch(entry.name);
}
// #endregion

// #region Untracked unmount
/** Marks Preact's `options` once the guard is in, so a module loaded twice never stacks it. */
const UNTRACKED_UNMOUNT = Symbol.for("projective.partial-swap.untracked-unmount");

/**
 * Wrap an `options.unmount` hook so everything it runs (Preact's hooks run every layout effect's
 * cleanup there; a `useEffect` cleanup runs after the next paint, outside any render) reads signals
 * without subscribing whatever is rendering at that moment.
 */
export function untrackedUnmount(
	previous: ((vnode: VNode) => void) | undefined,
): (vnode: VNode) => void {
	return (vnode) => untracked(() => previous?.(vnode));
}

/**
 * Run every component's unmount work outside signal tracking, once per page (Decision #707 (G)).
 *
 * The runtime applies a partial by giving its `PartialHost` new children and calling
 * `setState({})`, and Preact unmounts the departing children inside that render. A cleanup there
 * that read `signal.value` would subscribe the host itself, and @preact/signals'
 * `shouldComponentUpdate` would then skip the next swap's render: the answer arrives and never
 * shows, until the fallback reloads the page. With this guard no cleanup can subscribe anything,
 * wherever it lives, so a surface no longer depends on every cleanup in its body reading with
 * `peek()`. Called by {@link startPartialSwap}, which every Partials surface runs before its first
 * swap.
 *
 * Unmount work under this guard must never start a Preact render synchronously. The unmount runs
 * inside the parent's diff, while @preact/signals still tracks the component that is rendering, and
 * a nested `render()` would end that tracking from this untracked context: signals throws
 * "Out-of-order effect" and leaves the component marked as running, so each later render of it
 * throws "Cycle detected". `BodyPortal`, the one component that renders its own root, unmounts its
 * projected subtree in a microtask for this reason.
 */
export function installUntrackedUnmount(): void {
	const hooks = preactOptions as typeof preactOptions & { [UNTRACKED_UNMOUNT]?: true };
	if (hooks[UNTRACKED_UNMOUNT]) return;
	hooks.unmount = untrackedUnmount(hooks.unmount);
	hooks[UNTRACKED_UNMOUNT] = true;
}
// #endregion

// #region Engine
/** What a surface's swap host tells {@link startPartialSwap}. */
export interface PartialSwapOptions {
	/**
	 * The element the swap marks: `aria-busy` while it runs and `data-swap="skeleton"` once the skeleton
	 * shows. Usually the host's parent, the frame that also holds the swapped body.
	 */
	frame: HTMLElement | null;
	/** Whether an address is the surface's to swap in place (anything else is declined). */
	owns(url: URL): boolean;
	/**
	 * Whether the surface must not swap right now: a money dialog is open, or an editor holds unsaved
	 * edits (Decision #704 (d)). While it reads `true`, a click the surface owns is declined (the
	 * browser loads the address the ordinary way, so a `beforeunload` guard runs), and Back or Forward
	 * onto an entry the runtime pushed is a full load of that entry, not a swap. `owns` cannot do
	 * the second: the runtime's own `popstate` listener runs before any island's and swaps every
	 * entry it pushed, unless the document's first `[f-client-nav]` element reads `"false"` (it
	 * then reloads). So the engine keeps `f-client-nav="false"` on `<html>`, the first element
	 * there is, for as long as the hold lasts.
	 */
	hold?: ReadonlySignal<boolean>;
	/** A swap toward `dest` has started: name it (status, the start event). */
	onStart?(dest: URL): void;
	/** The swap passed the skeleton gate unanswered: draw `dest`'s placeholder. */
	onSkeleton?(dest: URL): void;
	/** The swap ended, by arriving or by falling back: drop the placeholder. */
	onSettle?(): void;
	/** The arriving page's heading, which takes focus when focus lived in the old body. */
	heading?(): HTMLElement | null;
}

/** The running engine, as {@link startPartialSwap} returns it. */
export interface PartialSwap {
	/**
	 * The new body has mounted (its sync island announced itself): end the running swap. Returns
	 * `false` when no swap was running — the first paint's announcement — so the host announces only a
	 * real arrival.
	 */
	arrive(): boolean;
	/** Stop listening and drop any running swap's timers and progress line. */
	dispose(): void;
}

/**
 * Start the swap engine for one surface. Call once from the host's mount effect; return
 * {@link PartialSwap.dispose} from it.
 */
export function startPartialSwap(options: PartialSwapOptions): PartialSwap {
	installUntrackedUnmount();
	const { frame } = options;
	let swapping = false;
	/** The running swap's answer has fully arrived; only the runtime's render is left. */
	let answered = false;
	/** When the event that began the running swap fired (`event.timeStamp`). */
	let began = 0;
	let delay: ReturnType<typeof setTimeout> | null = null;
	let timeout: ReturnType<typeof setTimeout> | null = null;
	/** A click this surface owns, classified in the capture phase and not yet confirmed. */
	let pending: { event: MouseEvent; dest: URL; at: number } | null = null;
	let endLine: (() => void) | null = null;

	const clear = () => {
		if (delay !== null) clearTimeout(delay);
		if (timeout !== null) clearTimeout(timeout);
		delay = timeout = null;
		endLine?.();
		endLine = null;
	};

	const settle = () => {
		swapping = false;
		clear();
		options.onSettle?.();
		frame?.removeAttribute("data-swap");
		frame?.removeAttribute("aria-busy");
	};

	const fallBack = () => {
		if (!swapping) return;
		settle();
		globalThis.location.reload();
	};

	const begin = (dest: URL, at: number) => {
		clear();
		swapping = true;
		answered = false;
		began = at;
		frame?.setAttribute("aria-busy", "true");
		endLine = topLoader.start();
		options.onStart?.(dest);
		delay = setTimeout(() => {
			delay = null;
			if (answered) return;
			options.onSkeleton?.(dest);
			frame?.setAttribute("data-swap", "skeleton");
		}, PARTIAL_SKELETON_DELAY_MS);
		timeout = setTimeout(fallBack, PARTIAL_SWAP_TIMEOUT_MS);
	};

	const onClick = (event: MouseEvent) => {
		const hit = clientNavClickOf(event);
		if (!hit) return;
		const dest = clientNavDestination(hit.facts, globalThis.location.href);
		if (!dest) return;
		if (!options.owns(dest) || options.hold?.peek() === true || browserIsOffline()) {
			declineClientNav(hit.anchor);
			return;
		}
		// The runtime decides in its own listener on `document`, after this one: start only once it
		// has taken the click, so a click a later handler kept never points the surface anywhere or
		// reloads at the fallback. The check runs on `window` as the same click bubbles past (the
		// runtime has prevented it and pushed the address by then, before its first await), so a
		// fetch that fails at once rejects into a running swap; one task later as well, for a click
		// whose propagation a handler stopped.
		pending = { event, dest, at: event.timeStamp };
		setTimeout(() => confirm(event), 0);
	};

	const confirm = (event: Event) => {
		if (pending === null || pending.event !== event) return;
		const { dest, at } = pending;
		pending = null;
		if (clientNavTaken(event.defaultPrevented, globalThis.location.href, dest)) begin(dest, at);
	};

	const onClickPassed = (event: MouseEvent) => confirm(event);

	const onPopState = (event: PopStateEvent) => {
		const here = new URL(globalThis.location.href);
		if (!isClientNavState(event.state) || !options.owns(here)) return;
		// Held: the runtime's listener, which ran first, is already reloading the entry.
		if (options.hold?.peek() === true) return;
		begin(here, event.timeStamp);
	};

	/** Whether the engine put the hold's `f-client-nav="false"` on `<html>` (it lifts only its own). */
	let holding = false;
	const root = document.documentElement;
	const stopHold = options.hold
		? effect(() => {
			const on = options.hold!.value;
			if (on && !holding && !root.hasAttribute(CLIENT_NAV_ATTR)) {
				root.setAttribute(CLIENT_NAV_ATTR, "false");
				holding = true;
			} else if (!on && holding) {
				root.removeAttribute(CLIENT_NAV_ATTR);
				holding = false;
			}
		})
		: null;

	const onRejection = () => fallBack();

	// An observer, not the timeline buffer: a dev page fills the 250-entry buffer with modules, and an
	// observer is told of every entry regardless.
	const arrivals = typeof PerformanceObserver === "function"
		? new PerformanceObserver((list) => {
			if (swapping && list.getEntries().some((entry) => isSwapAnswer(entry, began))) {
				answered = true;
			}
		})
		: null;
	try {
		arrivals?.observe({ type: "resource" });
	} catch {
		// No resource timing here: every slow swap shows its placeholder.
	}

	document.addEventListener("click", onClick, true);
	globalThis.addEventListener("click", onClickPassed);
	globalThis.addEventListener("popstate", onPopState);
	globalThis.addEventListener("unhandledrejection", onRejection);

	return {
		arrive() {
			if (!swapping) return false;
			settle();
			const active = document.activeElement;
			if (!active || active === document.body || !active.isConnected) {
				const heading = options.heading?.() ?? null;
				if (heading) {
					heading.tabIndex = -1;
					heading.focus({ preventScroll: true });
				}
			}
			return true;
		},
		dispose() {
			document.removeEventListener("click", onClick, true);
			globalThis.removeEventListener("click", onClickPassed);
			globalThis.removeEventListener("popstate", onPopState);
			stopHold?.();
			if (holding) root.removeAttribute(CLIENT_NAV_ATTR);
			holding = false;
			globalThis.removeEventListener("unhandledrejection", onRejection);
			arrivals?.disconnect();
			pending = null;
			swapping = false;
			clear();
		},
	};
}
// #endregion

// #region Channel
/** A surface's two swap events (see {@link partialNavChannel}). */
export interface PartialNavChannel<Arrival, Target> {
	/** `pj:<scope>-nav`: the swapped body's sync island says what it rendered, on every mount. */
	readonly arrivalEvent: string;
	/** `pj:<scope>-nav-start`: the swap host says where a swap that just started is going. */
	readonly startEvent: string;
	announceArrival(detail: Arrival): void;
	/** Returns the unsubscribe. */
	onArrival(listener: (detail: Arrival) => void): () => void;
	announceStart(target: Target): void;
	/** Returns the unsubscribe. */
	onStart(listener: (target: Target) => void): () => void;
}

function announce<T>(name: string, detail: T): void {
	if (typeof globalThis.dispatchEvent !== "function") return;
	globalThis.dispatchEvent(new CustomEvent<T>(name, { detail }));
}

function listen<T>(name: string, listener: (detail: T) => void): () => void {
	if (typeof globalThis.addEventListener !== "function") return () => {};
	const handle = (event: Event) => listener((event as CustomEvent<T>).detail);
	globalThis.addEventListener(name, handle);
	return () => globalThis.removeEventListener(name, handle);
}

/**
 * A surface's swap events on `window`. Its persistent navigation (a lane, a tab strip) sits outside the
 * partials and is never re-rendered by a swap: it learns what arrived from the arrival event, and
 * points at the destination the moment the start event fires.
 */
export function partialNavChannel<Arrival, Target>(
	scope: string,
): PartialNavChannel<Arrival, Target> {
	const arrivalEvent = `pj:${scope}-nav`;
	const startEvent = `pj:${scope}-nav-start`;
	return {
		arrivalEvent,
		startEvent,
		announceArrival: (detail) => announce(arrivalEvent, detail),
		onArrival: (listener) => listen(arrivalEvent, listener),
		announceStart: (target) => announce(startEvent, target),
		onStart: (listener) => listen(startEvent, listener),
	};
}
// #endregion
