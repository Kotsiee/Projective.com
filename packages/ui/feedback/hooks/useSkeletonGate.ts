import { useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import {
	SKELETON_DELAY_MS,
	type SkeletonGate,
	skeletonGate,
	type SkeletonGateState,
	skeletonGateState,
	trackPending,
} from "../core/skeleton-gate.ts";

/** How a {@link useSkeletonGate} is driven. */
export interface SkeletonGateOptions {
	/**
	 * The wait before the skeleton shows (default {@link SKELETON_DELAY_MS}). Pass `0` when the skeleton
	 * takes over from another placeholder already on screen, so the shimmer carries on without a blank.
	 */
	delayMs?: number;
	/**
	 * A derived loading state, for a host whose "loading" is a condition rather than a begin/end pair
	 * (a search with no rows yet, a panel re-reading with no details yet). It is read inside a signal
	 * effect: the gate arms when it turns true, opens once it has stayed true for the delay, and closes
	 * the moment it turns false. A re-run while it is still true and the skeleton not yet up restarts
	 * the wait. Leave `pending` out and call `begin`/`end` where the request starts and settles.
	 */
	pending?: () => boolean;
}

/**
 * useSkeletonGate — holds a skeleton back until a load has actually been slow.
 *
 * Most reads answer within a tick, and painting a placeholder for every one makes a debounced search
 * strobe. "Do not draw this yet" is part of the placeholder's contract, so the gate sits beside
 * `Skeleton` rather than in any one island. Pair it with a live region that speaks only while
 * `visible` is true, so sighted and screen-reader users hear about the same wait.
 *
 * Imperative: `begin()` where the request starts, `end()` on every settled path. A second `begin()`
 * while armed or showing does NOT restart the clock: back-to-back refines are one wait to the reader.
 *
 * ```ts
 * const skeleton = useSkeletonGate();
 * skeleton.begin();
 * load().finally(() => skeleton.end());
 * return skeleton.visible.value ? <ListSkeleton /> : <List />;
 * ```
 *
 * Derived: pass `pending`, and render on `visible`.
 *
 * ```ts
 * const skeleton = useSkeletonGate({ pending: () => loading.value && rows.value.length === 0 });
 * ```
 */
export function useSkeletonGate(options: SkeletonGateOptions = {}): SkeletonGate {
	const visible = useSignal(false);
	const state = useRef<SkeletonGateState>(skeletonGateState()).current;
	const gate = skeletonGate(state, visible, options.delayMs ?? SKELETON_DELAY_MS);
	const { pending } = options;
	useSignalEffect(() => pending ? trackPending(gate, pending) : undefined);
	return gate;
}
