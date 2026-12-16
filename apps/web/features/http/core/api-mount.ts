import { HttpError, type Middleware } from "@projective/render";
import type { Hono } from "hono";
import type { State } from "@web/utils/state.ts";
import type { ApiBindings, ApiEnv } from "@features/http/core/api-context.ts";

/**
 * The seam between the page app and the Hono API app (Decision #756 (C)(2), RT5): one layer, mounted
 * in `server.ts` after `trailingSlashes()` and before the routes tree, that hands every `/api`
 * request to Hono and lets every other request through untouched.
 *
 * Mounted there, it runs exactly where the page app would run `routes/_middleware.ts` next, so the
 * Hono side runs that file and the `/api` ones itself (`hono-app.ts`) and the page app runs none of
 * them for that request. What it hands Hono is what the page app holds: the same `Request` (a
 * webhook's body still unread), the same normalised URL, the same `state` object and connection
 * info. A thrown error leaves this layer as it left the handler, so `routes/_error.tsx` answers it
 * with the state the chain had built.
 */

// #region Mount

/** Options for {@link apiMount}. */
export interface ApiMountOptions {
	/**
	 * Builds the API app on the first request it serves (`loadApiApp` over the glob in the app). A
	 * build that fails is the error answer to that request and is tried again on the next.
	 */
	load: () => Promise<Hono<ApiEnv>>;
}

/** Whether a path is the API's: `/api` itself or a path under it, never `/apix`. */
export function isApiPath(pathname: string): boolean {
	return pathname === "/api" || pathname.startsWith("/api/");
}

/** The layer that serves `/api` through Hono. */
export function apiMount(options: ApiMountOptions): Middleware<State> {
	let app: Promise<Hono<ApiEnv>> | null = null;
	return async (ctx) => {
		const next = ctx.next;
		if (!isApiPath(ctx.url.pathname)) return await next();
		app ??= options.load().catch((err) => {
			app = null;
			throw err;
		});
		const bindings: ApiBindings = {
			url: ctx.url,
			state: ctx.state,
			info: ctx.info,
			fallThrough: next,
			end: () => Promise.reject(new HttpError(404)),
		};
		return await (await app).fetch(ctx.req, bindings);
	};
}

// #endregion
