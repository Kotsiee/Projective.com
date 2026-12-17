/**
 * `useSnapCarousel` — the ONE horizontal media carousel engine (DESIGN_SYSTEM.md §C.1 / §D.8.0).
 * The `/[handle]` hero showcase and the `/view` listing stage both run on it, so a drag, a snap, an
 * arrow key and the pager behave identically on both.
 *
 * # The track is a native scroll container
 *
 * The host renders a `.ui-carousel-snap` track whose children are `.ui-carousel-snap__slide`s, one
 * track-width wide and one `scroll-snap-align: start` point each, and hands the track's ref here.
 * Scrolling is the browser's: a touch swipe keeps the platform's own momentum and
 * `scroll-snap-stop: always` makes a flick commit to the next slide, a trackpad scrolls, and nothing
 * measures a width to place a slide. The engine adds only what the platform lacks:
 *
 *  - **A mouse drag.** A primary-button press that travels more than {@link DRAG_THRESHOLD_PX} pans
 *    the track 1:1 with snapping off (`data-carousel-state="dragging"`). Letting go glides to the
 *    slide the release commits to — a flick to the NEXT one in the throw's direction, anything slower
 *    to the nearest (`restSlide`) — with snapping still off (`gliding`) so the browser cannot snap the
 *    glide away on its first frame, and back on once it rests ON the snap point, which moves nothing.
 *    The click that follows a drag is swallowed (capture phase, so no slide's own handler runs), so
 *    letting go never opens a lightbox or toggles a video. Pressing a track that is still gliding
 *    catches it, and that press is not a click either. A press on a slider, a form control or anything
 *    marked `data-carousel-nodrag` is never a drag: it owns its own gesture.
 *  - **The active index**, read from where the track comes to REST — on `scrollend`, or once it has
 *    been still for {@link SETTLE_MS} — never from a mid-flight position, and exposed as a signal.
 *    `go(i)` sets it at once (the pager answers the press immediately) and scrolls there, smoothly
 *    unless either reduced-motion channel (or a hidden tab) asks for a jump; the settle that follows
 *    only confirms it.
 *  - **Keys.** ArrowLeft / ArrowRight step the carousel while focus is anywhere inside `root` (the
 *    track when no root is given), following the reading direction. A key a control already handled
 *    (`defaultPrevented`), a modified key, and focus in a text field, a slider (the video scrubber
 *    and volume) or another arrow-key widget are left alone. When the key came from inside a slide,
 *    focus follows to the new slide's first control, so it is never stranded on a slide that has gone
 *    inert or off-screen.
 *
 * `moving` is true while the track is under a pointer, gliding, or scrolling and not yet settled —
 * a host that auto-advances holds while it is, so a timer never fights a finger. The glide never
 * depends on a frame arriving: a watchdog lands it if `requestAnimationFrame` stops (a hidden tab).
 *
 * Listeners attach in an effect against the elements the refs hold after commit, so the hook is
 * SSR-safe and the first paint is the server's: slide 0 at `scrollLeft` 0.
 */
import type { RefObject } from "preact";
import { type ReadonlySignal, useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import "../styles/snap-carousel.css";
import { prefersJumpToFinal } from "../../core/motion.ts";
import {
	clampSlide,
	DRAG_THRESHOLD_PX,
	glideDurationMs,
	glidePosition,
	keyStep,
	type PointerSample,
	recentSamples,
	releaseVelocity,
	restSlide,
	scrollForSlide,
	SETTLE_EPSILON_PX,
	SETTLE_MS,
	slideAtScroll,
	stepSlide,
	TAP_TO_STOP_PX,
} from "../core/snap-carousel.ts";

// #region Types
/** Options for {@link useSnapCarousel}. */
export interface SnapCarouselOptions {
	/** How many slides the track holds. */
	count: number;
	/** The `.ui-carousel-snap` scroll container. */
	track: RefObject<HTMLElement | null>;
	/**
	 * The region whose focus scope the arrow keys act in — typically the carousel's root, so a key
	 * pressed on the pager steps it too. Defaults to the track.
	 */
	root?: RefObject<HTMLElement | null>;
	/** Whether `next()` past the last slide and `prev()` before the first wrap around (default `true`). */
	loop?: boolean;
	/**
	 * Fired synchronously whenever the active index changes, from any source — a settled drag or swipe,
	 * a key, the pager, or a host's own `go`. A host that must tell its own moves apart (an autoplay
	 * that announces nothing) flags them around its `go` call.
	 */
	onChange?: (index: number) => void;
}

/** Options for {@link SnapCarousel.go}. */
export interface SnapCarouselGoOptions {
	/** Jump without the smooth scroll (e.g. re-syncing the stage under a closing lightbox). */
	instant?: boolean;
}

/** What {@link useSnapCarousel} returns. */
export interface SnapCarousel {
	/** The active slide, settled from where the track came to rest. */
	active: ReadonlySignal<number>;
	/** `active`, clamped to the current `count` for this render. */
	index: number;
	/** True while the track is under a pointer, gliding, or scrolling and not yet settled. */
	moving: ReadonlySignal<boolean>;
	/** Make slide `index` (clamped) the active one and scroll it into place. */
	go(index: number, options?: SnapCarouselGoOptions): void;
	/** One slide forward (wrapping when `loop`). */
	next(): void;
	/** One slide back (wrapping when `loop`). */
	prev(): void;
}
// #endregion

// #region Tuning & selectors
/** Extra time (ms) the frame watchdog allows beyond the glide's own settle time. */
const WATCHDOG_GRACE_MS = 250;
/**
 * How many settle periods a `go()` may wait for its smooth scroll to arrive before whatever position
 * the track holds is accepted (something else — find-in-page, a focus scroll — took it over).
 */
const MAX_PENDING_WAITS = 8;
/** A press here owns its own gesture and never starts a drag. */
const DRAG_OPT_OUT = [
	"input",
	"textarea",
	"select",
	"[contenteditable]:not([contenteditable='false'])",
	"[role='slider']",
	"video[controls]",
	"audio[controls]",
	"[data-carousel-nodrag]",
].join(", ");
/** Focus here uses the arrow keys itself; the carousel leaves them alone. */
const KEY_OPT_OUT = [
	"input",
	"textarea",
	"select",
	"[contenteditable]:not([contenteditable='false'])",
	"[role='slider']",
	"[role='spinbutton']",
	"[role='listbox']",
	"[role='menu']",
	"[role='menubar']",
	"[role='radiogroup']",
	"[role='tablist']",
	"[role='grid']",
	"video",
	"audio",
	"[data-carousel-nokeys]",
].join(", ");
/** Where focus may land inside a slide after a key step. */
const FOCUSABLE = [
	"button:not([disabled])",
	"a[href]",
	"input:not([disabled])",
	"select:not([disabled])",
	"textarea:not([disabled])",
	"[tabindex]:not([tabindex='-1'])",
].join(", ");
// #endregion

/** The live engine on one track: its disposer and the two calls the hook's API makes into it. */
interface Engine {
	detach: () => void;
	/** Scroll slide `index` into place (smoothly unless `instant` or reduced motion). */
	scrollToSlide: (index: number, instant: boolean) => void;
	/** Re-read the slide count: the drag affordance, and an active index past a shrunken set. */
	sync: () => void;
}

/** The hook's long-lived state, shared by the stable API functions and the attached engine. */
interface Shared {
	options: SnapCarouselOptions;
	commit: (index: number) => void;
	moving: { value: boolean };
	active: { peek: () => number };
}

/** The ONE horizontal media carousel engine. See the module comment for the contract. */
export function useSnapCarousel(options: SnapCarouselOptions): SnapCarousel {
	const active = useSignal(0);
	const moving = useSignal(false);
	const attached = useRef<{ el: HTMLElement; root: HTMLElement; engine: Engine } | null>(null);
	const shared = useRef<Shared | null>(null);
	if (!shared.current) {
		shared.current = {
			options,
			moving,
			active,
			commit: (index) => {
				if (active.peek() === index) return;
				active.value = index;
				shared.current?.options.onChange?.(index);
			},
		};
	}
	shared.current.options = options;
	const { count } = options;

	const api = useMemo(() => {
		const s = shared.current!;
		const loopOf = () => s.options.loop !== false;
		function go(index: number, opts?: SnapCarouselGoOptions): void {
			const n = s.options.count;
			if (n <= 0) return;
			const target = clampSlide(index, n);
			s.commit(target);
			attached.current?.engine.scrollToSlide(target, opts?.instant === true);
		}
		return {
			go,
			next: () => go(stepSlide(s.active.peek(), 1, s.options.count, loopOf())),
			prev: () => go(stepSlide(s.active.peek(), -1, s.options.count, loopOf())),
		};
	}, []);

	// #region Attach — to whatever elements the refs hold after this commit
	useEffect(() => {
		const el = options.track.current;
		const keyRoot = options.root?.current ?? el;
		const current = attached.current;
		if (current && current.el === el && current.root === keyRoot) return;
		current?.engine.detach();
		attached.current = el && keyRoot
			? { el, root: keyRoot, engine: attachEngine(el, keyRoot, shared.current!, api.go) }
			: null;
	});

	useEffect(() => () => {
		attached.current?.engine.detach();
		attached.current = null;
	}, []);

	useEffect(() => {
		attached.current?.engine.sync();
	}, [count]);
	// #endregion

	return {
		active,
		index: clampSlide(active.value, count),
		moving,
		go: api.go,
		next: api.next,
		prev: api.prev,
	};
}

// #region Engine
/** Wire the drag, the settle, the keys and the glide onto one track. Returns the engine. */
function attachEngine(
	el: HTMLElement,
	keyRoot: HTMLElement,
	s: Shared,
	go: (index: number) => void,
): Engine {
	let down = false;
	let moved = false;
	let stopTap = false;
	let caught = false;
	let startX = 0;
	let startScroll = 0;
	let samples: PointerSample[] = [];

	let raf = 0;
	let watchdog: ReturnType<typeof setTimeout> | undefined;
	let glideTarget: number | null = null;
	let lastWritten = 0;

	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	let pending: number | null = null;
	let pendingWaits = 0;

	const count = () => s.options.count;
	const rtl = () => getComputedStyle(el).direction === "rtl";

	function setState(state: "dragging" | "gliding" | null): void {
		if (state) el.setAttribute("data-carousel-state", state);
		else el.removeAttribute("data-carousel-state");
	}

	/**
	 * The `scrollLeft` at which slide `index` sits on its snap line, MEASURED against the track the
	 * way the browser computes it, so a glide that ends here is already where re-enabled snapping
	 * would put it (a fractional slide width would otherwise leave a pixel for the snap to take).
	 * Falls back to the arithmetic when the slide is not rendered.
	 */
	function slideLeft(index: number): number {
		const isRtl = rtl();
		const slide = el.children[index];
		if (!(slide instanceof HTMLElement) || slide.getClientRects().length === 0) {
			return scrollForSlide(index, el.clientWidth, isRtl);
		}
		const box = el.getBoundingClientRect();
		const r = slide.getBoundingClientRect();
		return el.scrollLeft + (isRtl ? r.right - box.right : r.left - box.left);
	}

	// #region Settle — the active index is where the track came to REST
	function settle(): void {
		clearTimeout(settleTimer);
		settleTimer = undefined;
		if ((down && moved) || glideTarget !== null) return;
		const width = el.clientWidth;
		const at = slideAtScroll(el.scrollLeft, width, count());
		if (pending !== null) {
			const goal = slideLeft(pending);
			const arrived = at === pending || Math.abs(el.scrollLeft - goal) <= SETTLE_EPSILON_PX;
			if (!arrived && pendingWaits < MAX_PENDING_WAITS) {
				pendingWaits += 1;
				settleTimer = setTimeout(settle, SETTLE_MS);
				return;
			}
			pending = null;
		}
		s.moving.value = false;
		s.commit(at);
	}

	function settleSoon(): void {
		s.moving.value = true;
		clearTimeout(settleTimer);
		settleTimer = setTimeout(settle, SETTLE_MS);
	}

	function onScroll(): void {
		if ((down && moved) || glideTarget !== null) {
			s.moving.value = true;
			return;
		}
		settleSoon();
	}

	function onScrollEnd(): void {
		if ((down && moved) || glideTarget !== null) return;
		settle();
	}
	// #endregion

	// #region Glide — the mouse release, with snapping off until it rests on a snap point
	function stopFrames(): void {
		cancelAnimationFrame(raf);
		clearTimeout(watchdog);
		glideTarget = null;
	}

	function endGlide(land: boolean): void {
		if (glideTarget === null) return;
		const target = glideTarget;
		stopFrames();
		if (land) el.scrollLeft = target;
		setState(null);
		if (land) settle();
		else settleSoon();
	}

	function glideTo(target: number): void {
		const from = el.scrollLeft;
		if (Math.abs(target - from) <= SETTLE_EPSILON_PX || prefersJumpToFinal()) {
			el.scrollLeft = target;
			setState(null);
			settle();
			return;
		}
		glideTarget = target;
		setState("gliding");
		s.moving.value = true;
		const start = performance.now();
		lastWritten = from;
		const frame = (now: number) => {
			if (glideTarget === null) return;
			// A scroll the glide did not write (a focus moving into view, find-in-page) wins.
			if (Math.abs(el.scrollLeft - lastWritten) > 2) {
				endGlide(false);
				return;
			}
			const x = glidePosition(from, target, now - start);
			if (Math.abs(target - x) <= SETTLE_EPSILON_PX) {
				endGlide(true);
				return;
			}
			el.scrollLeft = x;
			lastWritten = el.scrollLeft;
			raf = requestAnimationFrame(frame);
		};
		raf = requestAnimationFrame(frame);
		watchdog = setTimeout(() => endGlide(true), glideDurationMs(target - from) + WATCHDOG_GRACE_MS);
	}

	/** Glide to the slide a release at `velocity` (scroll px/ms) commits to. */
	function release(velocity: number): void {
		const slide = restSlide({
			position: el.scrollLeft,
			velocity,
			width: el.clientWidth,
			count: count(),
			rtl: rtl(),
		});
		glideTo(slideLeft(slide));
	}
	// #endregion

	// #region Pointer — a mouse drag pans; touch and pen keep the platform's own scrolling
	function onDown(e: PointerEvent): void {
		pending = null;
		const primaryMouse = e.pointerType === "mouse" && e.button === 0;
		const optedOut = !!(e.target as Element | null)?.closest?.(DRAG_OPT_OUT);
		if (glideTarget !== null) {
			stopTap = Math.abs(glideTarget - el.scrollLeft) > TAP_TO_STOP_PX;
			// A mouse that catches the track holds it where it is — `gliding` stays on, so snapping
			// cannot pull it away under the pointer — and it settles when the button comes up.
			if (primaryMouse && !optedOut) {
				stopFrames();
				caught = true;
			} else {
				endGlide(false);
			}
		}
		if (!primaryMouse || optedOut || count() < 2) return;
		down = true;
		moved = false;
		startX = e.clientX;
		startScroll = el.scrollLeft;
		samples = [{ t: e.timeStamp, x: e.clientX }];
	}

	function onMove(e: PointerEvent): void {
		if (!down) return;
		const dx = e.clientX - startX;
		if (!moved && Math.abs(dx) > DRAG_THRESHOLD_PX) {
			moved = true;
			setState("dragging");
			s.moving.value = true;
			clearTimeout(settleTimer);
			globalThis.getSelection?.()?.removeAllRanges();
		}
		samples.push({ t: e.timeStamp, x: e.clientX });
		samples = recentSamples(samples, e.timeStamp);
		if (!moved) return;
		e.preventDefault();
		el.scrollLeft = startScroll - dx;
	}

	function onUp(e: PointerEvent): void {
		// The click that follows this release is dispatched before a zero-delay timer runs, so these
		// flags survive exactly long enough to swallow it — and no longer, so a later keyboard
		// activation of a slide is never mistaken for the tail of a drag.
		setTimeout(() => {
			moved = false;
			stopTap = false;
		}, 0);
		if (!down) return;
		down = false;
		const wasCaught = caught;
		caught = false;
		if (!moved) {
			if (wasCaught) release(0);
			return;
		}
		// The pointer's velocity, negated: dragging the content left scrolls the track forward.
		const velocity = -releaseVelocity(samples, e.timeStamp);
		samples = [];
		// `release` replaces `dragging` with `gliding` (or lands at once), so there is no frame in
		// which snapping is back on and able to intervene.
		release(velocity);
	}

	function onCancel(): void {
		if (!down) return;
		const wasActive = moved || caught;
		down = false;
		moved = false;
		caught = false;
		samples = [];
		if (wasActive) release(0);
	}

	function onClick(e: MouseEvent): void {
		if (moved || stopTap) {
			e.preventDefault();
			e.stopPropagation();
		}
	}

	const onDragStart = (e: DragEvent) => e.preventDefault();
	const onInterrupt = () => {
		pending = null;
		endGlide(false);
	};
	const onHidden = () => {
		if (document.hidden) endGlide(true);
	};
	// #endregion

	// #region Keys — ← / → step while focus is inside the carousel
	function focusSlideSoon(index: number): void {
		// After the host has re-rendered (its inactive slides may be `inert` until then).
		setTimeout(() => {
			const slide = el.children[index];
			if (!(slide instanceof HTMLElement)) return;
			let target = slide.matches(FOCUSABLE) ? slide : slide.querySelector<HTMLElement>(FOCUSABLE);
			if (!target) {
				if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
				target = el;
			}
			target.focus({ preventScroll: true });
		}, 0);
	}

	function onKey(e: KeyboardEvent): void {
		if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
		if (count() < 2) return;
		const step = keyStep(e.key, rtl());
		if (step === 0) return;
		const target = e.target instanceof Element ? e.target : null;
		if (target?.closest(KEY_OPT_OUT)) return;
		e.preventDefault();
		const to = stepSlide(s.active.peek(), step, count(), s.options.loop !== false);
		go(to);
		if (target && target !== el && el.contains(target)) focusSlideSoon(to);
	}
	// #endregion

	// #region Programmatic scroll & resize
	function scrollToSlide(index: number, instant: boolean): void {
		if (el.clientWidth <= 0) return;
		if (glideTarget !== null) {
			stopFrames();
			setState(null);
		}
		const left = slideLeft(index);
		if (Math.abs(el.scrollLeft - left) <= SETTLE_EPSILON_PX) return;
		pending = index;
		pendingWaits = 0;
		el.scrollTo({ left, behavior: instant || prefersJumpToFinal() ? "auto" : "smooth" });
	}

	/** A resized track keeps the active slide in place rather than trusting each engine to re-snap. */
	const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
		if (down || glideTarget !== null || pending !== null || s.moving.value) return;
		const left = slideLeft(clampSlide(s.active.peek(), count()));
		if (Math.abs(el.scrollLeft - left) > SETTLE_EPSILON_PX) el.scrollLeft = left;
	});

	function sync(): void {
		if (count() > 1) el.setAttribute("data-carousel-drag", "true");
		else el.removeAttribute("data-carousel-drag");
		const clamped = clampSlide(s.active.peek(), count());
		if (clamped !== s.active.peek()) {
			s.commit(clamped);
			scrollToSlide(clamped, true);
		}
	}
	// #endregion

	el.addEventListener("pointerdown", onDown);
	el.addEventListener("click", onClick, true);
	el.addEventListener("dragstart", onDragStart);
	el.addEventListener("scroll", onScroll, { passive: true });
	el.addEventListener("scrollend", onScrollEnd);
	el.addEventListener("wheel", onInterrupt, { passive: true });
	keyRoot.addEventListener("keydown", onKey);
	globalThis.addEventListener("pointermove", onMove, { passive: false });
	globalThis.addEventListener("pointerup", onUp);
	globalThis.addEventListener("pointercancel", onCancel);
	globalThis.addEventListener("blur", onCancel);
	document.addEventListener("visibilitychange", onHidden);
	resize?.observe(el);
	sync();

	return {
		scrollToSlide,
		sync,
		detach: () => {
			stopFrames();
			clearTimeout(settleTimer);
			setState(null);
			el.removeAttribute("data-carousel-drag");
			el.removeEventListener("pointerdown", onDown);
			el.removeEventListener("click", onClick, true);
			el.removeEventListener("dragstart", onDragStart);
			el.removeEventListener("scroll", onScroll);
			el.removeEventListener("scrollend", onScrollEnd);
			el.removeEventListener("wheel", onInterrupt);
			keyRoot.removeEventListener("keydown", onKey);
			globalThis.removeEventListener("pointermove", onMove);
			globalThis.removeEventListener("pointerup", onUp);
			globalThis.removeEventListener("pointercancel", onCancel);
			globalThis.removeEventListener("blur", onCancel);
			document.removeEventListener("visibilitychange", onHidden);
			resize?.disconnect();
		},
	};
}
// #endregion
