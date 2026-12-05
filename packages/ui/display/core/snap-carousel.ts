/**
 * snap-carousel — the pure, DOM-free rules of the ONE horizontal media carousel engine
 * (`useSnapCarousel` + `CarouselPager`, DESIGN_SYSTEM.md §C.1 / §D.8.0): how an index steps and
 * wraps, which slide a resting scroll position shows, where a slide rests in scroll coordinates,
 * which way an arrow key moves, and the release physics of a mouse drag — how fast the pointer was
 * moving when it let go, which slide the throw commits to, and where the glide towards it is at each
 * instant. The hook owns the measuring and the frame loop; everything it decides lives here so it is
 * pinned by unit tests rather than watched in a browser.
 *
 * The release physics are ported from the marketing rails' `drag-scroll.ts` / `scroll-momentum.ts`
 * (this package may not import app code). One rule differs, on purpose: a rail rests wherever a
 * throw carries it, but a carousel shows ONE slide at a time, so a flick commits to the NEXT slide in
 * the direction of the throw — never two — exactly as `scroll-snap-stop: always` makes a touch flick
 * behave. A slow drag that is let go rests on the nearest slide.
 *
 * ## The glide curve
 *
 * An exponential approach, `x(t) = target − (target − from)·e^(−t/τ)` (τ = {@link GLIDE_TAU_MS}): it leaves at a speed set by
 * the distance and decelerates continuously, never passes its target (over-damped by construction —
 * the no-bounce rule of DESIGN_SYSTEM §B.5), and is a function of elapsed time rather than of frames,
 * so a 144Hz display and a 60Hz one glide the same distance in the same time.
 */

// #region Tuning
/** A press becomes a drag (and stops being a click) once it travels further than this (px). */
export const DRAG_THRESHOLD_PX = 5;
/** Pressing a glide that still has this far (px) to go stops it, and that press is not a click. */
export const TAP_TO_STOP_PX = 8;
/** How long (ms) the track must be still before the slide it rests on becomes the active one. */
export const SETTLE_MS = 120;
/**
 * The release glide's time constant (ms). The glide always ends ON a snap point, so it is tuned like
 * a native snap rather than a free kinetic scroll: 95% of the way in ~3τ (a third of a second), and
 * within {@link SETTLE_EPSILON_PX} of a full slide in well under a second. The rails' kinetic figure
 * (325ms) left a two-second creep over the last pixels, during which the slide had not yet counted as
 * arrived — the pager and the active index lagged the picture by that long.
 */
export const GLIDE_TAU_MS = 110;
/** Only pointer samples this recent (ms) inform the release velocity. */
export const VELOCITY_WINDOW_MS = 100;
/** A pointer that has not moved for this long (ms) before release was held still, not thrown. */
export const RELEASE_IDLE_MS = 60;
/** Release speeds are capped (px/ms) so one noisy sample cannot read as a huge throw. */
export const MAX_VELOCITY = 6;
/** At or above this release speed (px/ms) a release is a flick and commits to the next slide. */
export const MIN_FLING_VELOCITY = 0.15;
/** The glide is finished once it is this close (px) to its target. */
export const SETTLE_EPSILON_PX = 1;
// #endregion

// #region Index arithmetic
/** Clamp an index into `[0, count)`; a count of zero has no valid index and returns 0. */
export function clampSlide(index: number, count: number): number {
	if (count <= 0 || !Number.isFinite(index)) return 0;
	return Math.min(Math.max(0, Math.trunc(index)), count - 1);
}

/** Wrap an index into `[0, count)` in either direction; a count of zero returns 0. */
export function wrapSlide(index: number, count: number): number {
	if (count <= 0 || !Number.isFinite(index)) return 0;
	const i = Math.trunc(index);
	return ((i % count) + count) % count;
}

/**
 * The slide `delta` steps from `index`: wrapping past either end when `loop`, otherwise held at the
 * first or last slide.
 */
export function stepSlide(index: number, delta: number, count: number, loop: boolean): number {
	const next = clampSlide(index, count) + Math.trunc(delta);
	return loop ? wrapSlide(next, count) : clampSlide(next, count);
}

/**
 * The slide a track resting at `scrollLeft` shows, for slides one track-width wide. A right-to-left
 * track scrolls through NEGATIVE `scrollLeft`, so the magnitude is what counts.
 */
export function slideAtScroll(scrollLeft: number, width: number, count: number): number {
	if (width <= 0) return 0;
	return clampSlide(Math.round(Math.abs(scrollLeft) / width), count);
}

/** The `scrollLeft` at which slide `index` rests: negative on a right-to-left track. */
export function scrollForSlide(index: number, width: number, rtl: boolean): number {
	const left = Math.max(0, index) * Math.max(0, width);
	return rtl && left !== 0 ? -left : left;
}

/**
 * Which way an arrow key moves the carousel: `+1` (next), `-1` (previous) or `0` (not a step key).
 * The keys follow the reading direction, as the pager's glyphs do: under `dir="rtl"` the next slide
 * sits to the LEFT, so ArrowLeft moves forward.
 */
export function keyStep(key: string, rtl: boolean): -1 | 0 | 1 {
	if (key !== "ArrowLeft" && key !== "ArrowRight") return 0;
	const forward = (key === "ArrowRight") !== rtl;
	return forward ? 1 : -1;
}
// #endregion

// #region Release physics
/** One pointer position, stamped with the event's `timeStamp`. */
export interface PointerSample {
	t: number;
	x: number;
}

/** Keep only the samples inside the velocity window ending at `now`. */
export function recentSamples(samples: readonly PointerSample[], now: number): PointerSample[] {
	return samples.filter((s) => now - s.t <= VELOCITY_WINDOW_MS);
}

/**
 * The POINTER's velocity at release, in px/ms (positive = moving right).
 *
 * The slope across the whole recent window rather than the last pair of events: a single pair is one
 * or two pixels over a few milliseconds and swings wildly between frames. A pointer whose last
 * movement is older than {@link RELEASE_IDLE_MS} was held still before letting go, and a held pointer
 * has no velocity however fast it moved earlier.
 */
export function releaseVelocity(samples: readonly PointerSample[], now: number): number {
	const window = recentSamples(samples, now);
	if (window.length < 2) return 0;
	const first = window[0];
	const last = window[window.length - 1];
	if (now - last.t > RELEASE_IDLE_MS) return 0;
	const dt = last.t - first.t;
	if (dt <= 0) return 0;
	const v = (last.x - first.x) / dt;
	return Math.max(-MAX_VELOCITY, Math.min(MAX_VELOCITY, v));
}

/** The inputs {@link restSlide} decides from. */
export interface RestInput {
	/** The track's `scrollLeft` at release (negative on a right-to-left track). */
	position: number;
	/** The track's SCROLL velocity at release, px/ms in `scrollLeft` terms (the pointer's, negated). */
	velocity: number;
	/** One slide's width: the track's client width. */
	width: number;
	count: number;
	rtl: boolean;
}

/**
 * The slide a released drag rests on. A flick (at least {@link MIN_FLING_VELOCITY}) commits to the
 * next slide in the direction of the throw from wherever the track is — never further, so a hard
 * throw cannot skip a picture the reader has not seen. Anything slower rests on the nearest slide.
 * Under `rtl` both the position and the velocity are mirrored into logical terms first.
 */
export function restSlide({ position, velocity, width, count, rtl }: RestInput): number {
	if (count <= 0 || width <= 0) return 0;
	const sign = rtl ? -1 : 1;
	const at = (position * sign) / width;
	const v = velocity * sign;
	if (Math.abs(v) < MIN_FLING_VELOCITY) return clampSlide(Math.round(at), count);
	return clampSlide(v > 0 ? Math.floor(at) + 1 : Math.ceil(at) - 1, count);
}

/** The glide's position `elapsed` ms after leaving `from` for `target`. */
export function glidePosition(
	from: number,
	target: number,
	elapsed: number,
	tau = GLIDE_TAU_MS,
): number {
	if (elapsed <= 0) return from;
	return target - (target - from) * Math.exp(-elapsed / tau);
}

/** How long (ms) a glide across `distance` px takes to come within {@link SETTLE_EPSILON_PX}. */
export function glideDurationMs(distance: number, tau = GLIDE_TAU_MS): number {
	const d = Math.abs(distance);
	return d <= SETTLE_EPSILON_PX ? 0 : tau * Math.log(d / SETTLE_EPSILON_PX);
}
// #endregion
