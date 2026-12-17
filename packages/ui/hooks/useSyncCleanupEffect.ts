import { type EffectCallback, type Inputs, useEffect, useLayoutEffect, useRef } from "preact/hooks";

/**
 * `useEffect` whose last cleanup runs in the commit that unmounts the component.
 *
 * Preact runs a `useEffect` cleanup after the next paint: the component's nodes are gone by then, its
 * refs are `null`, and whatever replaced it has rendered and may hold focus. Use this hook for a
 * cleanup the rest of the page must not see late:
 *
 * - giving focus back, which would otherwise take it from what was focused in the meantime;
 * - leaving a stack or registry that the page's keys and pointer events are routed by;
 * - taking down a third-party widget, which must still find its container in the document.
 *
 * Everything else is `useEffect`'s: the effect runs after paint, and a change of `inputs` cleans up
 * right before the next run. Keep `useEffect` for a cleanup that only drops its own listeners, timers
 * and observers.
 */
export function useSyncCleanupEffect(effect: EffectCallback, inputs?: Inputs): void {
	const cleanup = useRef<(() => void) | void>(undefined);
	const clean = () => {
		const run = cleanup.current;
		cleanup.current = undefined;
		run?.();
	};

	useEffect(() => {
		cleanup.current = effect();
		return clean;
	}, inputs);

	useLayoutEffect(() => clean, []);
}
