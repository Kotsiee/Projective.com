import { type TopLoader, topLoader } from "../core/top-loader.ts";

/**
 * useTopLoader — the shared top-of-viewport progress controller, for an island that wants the same
 * line a page navigation draws.
 *
 * It returns the one app-wide instance rather than creating state, so calling it costs nothing and
 * any number of islands drive a single bar:
 *
 * ```ts
 * const loader = useTopLoader();
 * await loader.track(fetch("/api/projects", { method: "POST", body }));
 * location.assign(next); // the navigation keeps the same line going
 * ```
 *
 * Outside a component, import `topLoader` from `@projective/ui/feedback` directly.
 */
export function useTopLoader(): TopLoader {
	return topLoader;
}
