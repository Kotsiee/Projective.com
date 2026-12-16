import type { MiddlewareModule, RouteLoader } from "@features/http/core/route-table.ts";

/**
 * The `/api` route files and the `_middleware.ts` files on their path, as Vite's `import.meta.glob`
 * finds them at build time (dev and production alike), so the route table is read from the files
 * with nothing generated into git. Every entry is a loader: nothing is evaluated until the first
 * request the Hono layer serves.
 *
 * This module only works inside Vite, which rewrites the glob calls; nothing outside the app's
 * server build imports it (the tests hand the route table a directory walk instead).
 */

// #region Files

// Vite rewrites `import.meta.glob` at build time; declare its lazy shape so a plain `deno check` (which
// does not run the transform) still type-checks the calls (the same pattern as `utils/dev.ts`).
declare global {
	interface ImportMeta {
		/**
		 * Vite: the modules matching `patterns`, keyed by root-relative path, each behind a loader.
		 * `exhaustive` also enters dot folders.
		 */
		glob<M = unknown>(
			patterns: string | string[],
			options?: { exhaustive?: boolean },
		): Record<string, () => Promise<M>>;
	}
}

/** A lazy middleware module per file key. */
type MiddlewareLoaders = Record<string, () => Promise<MiddlewareModule>>;

/** Every route file under `routes/api`, lazily, keyed `/routes/api/...`. Test files are never routes. */
export const API_ROUTE_FILES: Record<string, RouteLoader> = import.meta.glob([
	"/routes/api/**/*.{ts,tsx,js,jsx}",
	"!/routes/api/**/_middleware.*",
	"!/routes/**/*.test.*",
	"!/routes/**/*_test.*",
]);

/** The root `_middleware.ts` and every one under `routes/api`, lazily, keyed the same way. */
export const API_MIDDLEWARE_FILES: MiddlewareLoaders = import.meta.glob<MiddlewareModule>([
	"/routes/_middleware.{ts,tsx,js,jsx}",
	"/routes/api/**/_middleware.{ts,tsx,js,jsx}",
]);

// #endregion
