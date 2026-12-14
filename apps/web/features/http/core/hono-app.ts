import { type Context, Hono } from "hono";
import {
	buildRouteTable,
	type MiddlewareModule,
	type RouteEntry,
	type RouteLoader,
	type RouteTable,
	type UrlSegment,
} from "@features/http/core/route-table.ts";
import {
	type ApiEnv,
	type ChainLayer,
	freshContext,
	handlerLayer,
	runChain,
} from "@features/http/core/fresh-context.ts";

/**
 * The Hono app that serves the `/api` routes (Decision #756 (C)(2), RT5): one Hono route per handler
 * file, registered in Fresh's precedence order, each running the file's `_middleware.ts` chain and
 * then its handler through the adapter (`fresh-context.ts`).
 *
 * Hono owns the matching and the dispatch. Three things stay as the server has them, so the answers
 * do not change:
 * - **Paths.** Hono routes on the server's normalised URL (`ApiBindings.url`), not the raw request
 *   line, so repeated slashes collapse exactly as they do for Fresh.
 * - **No match.** A request no route here matches is handed back to the server
 *   (`ApiBindings.fallThrough`) before any middleware has run, and gets the answer it gets today.
 * - **Errors.** A thrown error is rethrown, never answered here, so it reaches the server's error
 *   route (`routes/_error.tsx`) with the request state the chain had built.
 */

// #region Registration

/**
 * The Hono paths that match exactly the URLs a route's segments match: a param is `:name`; a trailing
 * catch-all registers the route's own path (no segments) and a named `{.+}` wildcard (one or more).
 */
export function honoPaths(segments: UrlSegment[]): string[] {
	const head = segments.filter((s) => s.kind !== "catchAll");
	const base = head.map((s) => (s.kind === "param" ? `/:${s.text}` : `/${s.text}`)).join("") || "/";
	const tail = segments.find((s) => s.kind === "catchAll");
	if (tail === undefined) return [base];
	return [base, `${base === "/" ? "" : base}/:${tail.text}{.+}`];
}

/** The chain one route runs: its middlewares, outermost first, then its handler. */
function chainOf(route: RouteEntry<unknown, unknown>): ChainLayer[] {
	return [
		...(route.middlewares as ChainLayer[]),
		handlerLayer(route.load, route.file),
	];
}

/**
 * Register every route of the table on `app`, in table order. Hono runs the first matching handler
 * registered, which is the precedence the table already holds. Every method reaches every route, as
 * Fresh registers its lazy routes, so a method a file has no handler for answers Fresh's 404.
 */
export function registerRoutes(app: Hono<ApiEnv>, table: RouteTable<unknown, unknown>): void {
	for (const route of table.routes) {
		const layers = chainOf(route);
		const handle = (c: Context<ApiEnv>) => runChain(freshContext(c, route), layers, c.env.end);
		for (const path of honoPaths(route.segments)) app.all(path, handle);
	}
}

// #endregion

// #region App

/** Build the API app over a route table. */
export function createApiApp(table: RouteTable<unknown, unknown>): Hono<ApiEnv> {
	const app = new Hono<ApiEnv>({
		getPath: (_req, options) => options?.env?.url.pathname ?? new URL(_req.url).pathname,
	});
	registerRoutes(app, table);
	app.notFound((c) => c.env.fallThrough());
	app.onError((err) => {
		throw err;
	});
	return app;
}

/** The route and middleware files the API app is built from (`api-route-files.ts` in the app). */
export interface ApiRouteFiles {
	routes: Record<string, RouteLoader>;
	middlewares: Record<string, () => Promise<MiddlewareModule>>;
}

/** The routes root the file keys start with, and the route ids this app serves. */
export const API_ROUTES_ROOT = "/routes";
export const API_SCOPE = "/api/";

/** Load the middleware modules, build the `/api` route table and the app over it. */
export async function loadApiApp(files: ApiRouteFiles): Promise<Hono<ApiEnv>> {
	const entries = await Promise.all(
		Object.entries(files.middlewares).map(async ([file, load]) => [file, await load()] as const),
	);
	const table = buildRouteTable({
		root: API_ROUTES_ROOT,
		scope: API_SCOPE,
		routes: files.routes,
		middlewares: Object.fromEntries(entries),
	});
	return createApiApp(table);
}

// #endregion
