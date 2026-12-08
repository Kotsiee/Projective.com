import type { Signal } from "@preact/signals";

/**
 * skeleton-gate — the one rule for when a loading placeholder may appear: only once a load has been
 * slow. Below {@link SKELETON_DELAY_MS} a settled read never paints a placeholder at all, so a quick
 * answer draws straight in and nothing strobes between keystrokes or swaps.
 *
 * Framework-free: {@link useSkeletonGate} keeps a {@link SkeletonGateState} per component and builds
 * the gate from it each render; a non-component caller (the Partials swap engine) reads the constant.
 */

// #region Timing
/** How long a load must stay in flight before its skeleton is drawn. */
export const SKELETON_DELAY_MS = 180;
// #endregion

// #region Gate
/**
 * The gate deciding whether a pending load has lasted long enough to be worth drawing.
 *
 * `visible` is the signal to render on; `begin`/`end` bracket the request.
 */
export interface SkeletonGate {
	visible: Signal<boolean>;
	/** Arm the gate where the request starts. A second call while armed keeps the first deadline. */
	begin(): void;
	/** Hide and disarm. Call on EVERY settled path — a failure that skips this strands the skeleton. */
	end(): void;
}

/** What a gate remembers between renders: the armed timer, and whether the skeleton is up. */
export interface SkeletonGateState {
	timer: number | null;
	shown: boolean;
}

/** A gate plus the one move only its pending tracker makes: drop the armed timer, keep what shows. */
export interface TrackedSkeletonGate extends SkeletonGate {
	disarm(): void;
}

/** A fresh, closed gate state. */
export function skeletonGateState(): SkeletonGateState {
	return { timer: null, shown: false };
}

/**
 * Build the gate over `state` and `visible` for one render, at that render's `delayMs`.
 *
 * `begin()` decides from `state` and never READS `visible`. Callers start fetches inside signal
 * effects, and reading the gate's own signal there would subscribe the effect to it: the gate opening
 * later would re-run the effect that started the load and fire the request again. Writes are safe
 * (they do not subscribe); reads are not.
 */
export function skeletonGate(
	state: SkeletonGateState,
	visible: Signal<boolean>,
	delayMs: number,
): TrackedSkeletonGate {
	function disarm(): void {
		if (state.timer === null) return;
		clearTimeout(state.timer);
		state.timer = null;
	}
	return {
		visible,
		begin(): void {
			if (state.shown || state.timer !== null) return;
			state.timer = setTimeout(() => {
				state.timer = null;
				state.shown = true;
				visible.value = true;
			}, delayMs) as unknown as number;
		},
		end(): void {
			disarm();
			state.shown = false;
			visible.value = false;
		},
		disarm,
	};
}

/**
 * One run of a pending-driven gate's signal effect. `pending` turning false closes the gate; turning
 * (or staying) true arms it. The returned cleanup drops an armed timer, so a re-run while the read is
 * still pending and the skeleton not yet up starts the wait again, while a skeleton already up stays.
 */
export function trackPending(
	gate: TrackedSkeletonGate,
	pending: () => boolean,
): (() => void) | undefined {
	if (!pending()) {
		gate.end();
		return undefined;
	}
	gate.begin();
	return gate.disarm;
}
// #endregion
