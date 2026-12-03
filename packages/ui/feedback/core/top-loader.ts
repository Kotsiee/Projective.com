import { computed, type ReadonlySignal, signal } from "@preact/signals";

/**
 * top-loader — the controller behind `TopNavigationProgress`, the 2px bar at the top of the viewport.
 *
 * Framework-agnostic and DOM-free: two signals (`phase`, `value`) and a handful of timers. Whoever
 * knows that something is loading calls `start()` and later ends that job; the bar reads the signals.
 * A navigation bridge drives it for page loads, and any island can drive the SAME bar for an async
 * transition (`topLoader.track(fetch(…))`), so the app has exactly one loading line.
 *
 * ## Behaviour
 *
 * - **Reveal threshold.** Nothing renders until a job has been open for `revealDelayMs` (120ms), so
 *   a fast or cached transition never flashes a bar.
 * - **Trickle.** Once revealed the bar steps through {@link TOP_LOADER_TRICKLE} (12% → 45% → 72% →
 *   88% → …96%), each step a target the stylesheet eases toward. It never reaches 100% on its own.
 * - **Completion.** When the last open job ends, the bar snaps to 100% and fades
 *   (`finishMs + fadeMs`), then resets out of sight. A job that ends before the reveal simply
 *   cancels it. The settle waits one task first, so `await track(save); location.assign(next)` reads
 *   as ONE line that keeps going rather than a finish followed by a restart.
 * - **Safety.** Every cycle completes itself `safetyMs` (12s) after it began, so an aborted
 *   navigation or a job that never ends cannot leave the bar hanging.
 *
 * The trickle is not a measurement, which is why the bar exposes no `aria-valuenow`.
 */

// #region Types & constants
/** What the bar is doing. `idle` is invisible; `finishing` covers the snap and the fade. */
export type TopLoaderPhase = "idle" | "loading" | "finishing";

/** One trickle target: reach `to` (0–1), starting `at` ms after the reveal. */
export interface TrickleStep {
	readonly at: number;
	readonly to: number;
}

/** Timing of one cycle, in milliseconds. */
export interface TopLoaderTiming {
	/** How long a job must be open before the bar appears. */
	readonly revealDelayMs: number;
	/** The snap to 100% (mirrors `--tp-finish` in `top-progress.css`). */
	readonly finishMs: number;
	/** The fade after the snap (mirrors `--dur-fast`). */
	readonly fadeMs: number;
	/** A cycle completes itself this long after it began. */
	readonly safetyMs: number;
}

/** The default timing. */
export const TOP_LOADER_TIMING: TopLoaderTiming = {
	revealDelayMs: 120,
	finishMs: 180,
	fadeMs: 150,
	safetyMs: 12_000,
};

/**
 * The trickle curve: decelerating increments that keep creeping and never arrive. The first step is
 * where the bar appears; the gaps widen as the increments shrink, so the bar slows rather than stops.
 */
export const TOP_LOADER_TRICKLE: readonly TrickleStep[] = [
	{ at: 0, to: 0.12 },
	{ at: 200, to: 0.45 },
	{ at: 1_000, to: 0.72 },
	{ at: 2_400, to: 0.88 },
	{ at: 4_800, to: 0.93 },
	{ at: 8_000, to: 0.96 },
];

/** The imperative surface every caller shares. */
export interface TopLoader {
	/** The bar's phase. */
	readonly phase: ReadonlySignal<TopLoaderPhase>;
	/** The bar's current target, 0–1 (the stylesheet eases toward it). */
	readonly value: ReadonlySignal<number>;
	/** Whether any job is open — including one still under the reveal threshold. */
	readonly busy: ReadonlySignal<boolean>;
	/**
	 * Open a job. Returns its own `end`, which is idempotent: ending twice, or after `done()`, is a
	 * no-op. The bar completes when the last open job ends.
	 */
	start(): () => void;
	/** End every open job now (a navigation committed, a transition was abandoned). */
	done(): void;
	/** Open a job for the life of `work`, ending it however `work` settles. Returns `work`. */
	track<T>(work: Promise<T>): Promise<T>;
	/** Drop straight to idle with no completion: the page was restored from the back/forward cache. */
	reset(): void;
}
// #endregion

// #region Factory
/**
 * Build a controller. The app uses the shared {@link topLoader}; a separate instance is for tests
 * and for a surface that must not share the global bar.
 */
export function createTopLoader(
	timing: Partial<TopLoaderTiming> = {},
	trickle: readonly TrickleStep[] = TOP_LOADER_TRICKLE,
): TopLoader {
	const t: TopLoaderTiming = { ...TOP_LOADER_TIMING, ...timing };
	const first = trickle[0]?.to ?? 0;
	const last = trickle[trickle.length - 1]?.to ?? first;

	const phase = signal<TopLoaderPhase>("idle");
	const value = signal(first);
	const open = new Set<symbol>();
	const openCount = signal(0);
	const busy = computed(() => openCount.value > 0);

	let reveal: ReturnType<typeof setTimeout> | null = null;
	let safety: ReturnType<typeof setTimeout> | null = null;
	let settle: ReturnType<typeof setTimeout> | null = null;
	let finish: ReturnType<typeof setTimeout> | null = null;
	let steps: ReturnType<typeof setTimeout>[] = [];

	const clear = (timer: ReturnType<typeof setTimeout> | null): null => {
		if (timer !== null) clearTimeout(timer);
		return null;
	};
	const clearSteps = () => {
		for (const s of steps) clearTimeout(s);
		steps = [];
	};
	const sync = () => {
		openCount.value = open.size;
	};

	/** Show the bar at the first step and schedule the rest of the trickle. */
	const show = () => {
		reveal = null;
		if (open.size === 0) return;
		phase.value = "loading";
		value.value = first;
		clearSteps();
		for (const step of trickle) {
			if (step.at <= 0) continue;
			steps.push(setTimeout(() => {
				if (phase.value === "loading" && step.to > value.value) value.value = step.to;
			}, step.at));
		}
	};

	/** Back to rest: invisible, at the first step, every timer gone. */
	const rest = () => {
		reveal = clear(reveal);
		safety = clear(safety);
		settle = clear(settle);
		finish = clear(finish);
		clearSteps();
		phase.value = "idle";
		value.value = first;
	};

	/** The last job ended: snap and fade if the bar is showing, cancel quietly if it is not. */
	const complete = () => {
		settle = null;
		if (open.size > 0) return;
		reveal = clear(reveal);
		safety = clear(safety);
		clearSteps();
		if (phase.value !== "loading") {
			if (phase.value === "idle") rest();
			return;
		}
		phase.value = "finishing";
		value.value = 1;
		finish = setTimeout(rest, t.finishMs + t.fadeMs);
	};

	const end = (job: symbol) => {
		if (!open.delete(job)) return;
		sync();
		if (open.size === 0 && settle === null) settle = setTimeout(complete, 0);
	};

	const start = (): () => void => {
		const job = Symbol("top-loader-job");
		const wasIdle = open.size === 0;
		open.add(job);
		sync();
		settle = clear(settle);

		if (wasIdle) {
			if (phase.value === "finishing") {
				// A new job inside the fade: keep the same line on screen, nearly full, rather than
				// running it back to 12% or letting it vanish and reappear.
				finish = clear(finish);
				phase.value = "loading";
				value.value = last;
			} else if (phase.value === "idle" && reveal === null) {
				reveal = setTimeout(show, t.revealDelayMs);
			}
			if (safety === null) {
				safety = setTimeout(() => {
					safety = null;
					open.clear();
					sync();
					complete();
				}, t.safetyMs);
			}
		}
		return () => end(job);
	};

	const done = () => {
		if (open.size === 0) return;
		open.clear();
		sync();
		if (settle === null) settle = setTimeout(complete, 0);
	};

	const track = <T>(work: Promise<T>): Promise<T> => {
		const stop = start();
		return work.finally(stop);
	};

	const reset = () => {
		open.clear();
		sync();
		rest();
	};

	return { phase, value, busy, start, done, track, reset };
}
// #endregion

// #region Shared instance
/**
 * The app-wide bar. `TopNavigationProgress` renders it by default; the navigation bridge and every
 * island that wants the line drive this one instance.
 */
export const topLoader: TopLoader = createTopLoader();
// #endregion
