import { HttpError, type Middleware } from "fresh";
import type { Hono } from "hono";
import type { State } from "@web/utils/state.ts";
import type { ApiBindings, ApiEnv } from "@features/http/core/fresh-context.ts";
import { DEV_API_ROUTER_HEADER, servedByHono } from "@features/http/core/api-prefixes.ts";

/**
 * The seam between Fresh's router and the Hono API app while both run (RT5 until RT11, Decision
 * #756): one Fresh middleware, mounted in `main.ts` after `trailingSlashes()` and before
 * `fsRoutes()`, that hands a request under a switched-over prefix to Hono and lets every other
 * request through to Fresh untouched.
 *
 * Mounted there, it runs exactly where Fresh would run `routes/_middleware.ts` next, so the Hono
 * side runs that file and the `/api` ones itself (`hono-app.ts`) and Fresh runs none of them for that
 * request. What it hands Hono is what Fresh holds: the same `Request` (a webhook's body still
 * unread), the same normalised URL, the same `state` object and connection info. A thrown error
 * leaves this middleware as it left Fresh's handler, so `routes/_error.tsx` answers it with the state
 * the chain had built.
 */

// #region Mount

/** Options for {@link honoApiMount}. */
export interface HonoApiMountOptions {
	/**
	 * Builds the API app on the first request it serves (`loadApiApp` over the glob in the app). A
	 * build that fails is the error answer to that request and is tried again on the next.
	 */
	load: () => Promise<Hono<ApiEnv>>;
	/** The switched-over prefixes (`HONO_API_PREFIXES`). */
	prefixes: readonly string[];
	/** Honour `DEV_API_ROUTER_HEADER`: `IS_DEV`, from `main.ts`. */
	development: boolean;
}

/** Which router a request goes to. */
export function routerFor(
	pathname: string,
	headers: Headers,
	options: Pick<HonoApiMountOptions, "prefixes" | "development">,
): "hono" | "fresh" {
	if (options.development && pathname.startsWith("/api/")) {
		const asked = headers.get(DEV_API_ROUTER_HEADER);
		if (asked === "hono" || asked === "fresh") return asked;
	}
	return servedByHono(pathname, options.prefixes) ? "hono" : "fresh";
}

/** Whether a request named its router through {@link DEV_API_ROUTER_HEADER}, in development. */
function askedForRouter(pathname: string, headers: Headers, development: boolean): boolean {
	if (!development || !pathname.startsWith("/api/")) return false;
	const asked = headers.get(DEV_API_ROUTER_HEADER);
	return asked === "hono" || asked === "fresh";
}

/**
 * In development, the answer to a request that named its router says which one served it, so the
 * parity run knows it compared two routers and not one twice. An error answered by Fresh's error
 * route leaves the mount as a throw and carries no mark.
 */
function markRouter(res: Response, router: "hono" | "fresh"): Response {
	if (res.status < 200) return res;
	const marked = new Response(res.body, res);
	marked.headers.set(DEV_API_ROUTER_HEADER, router);
	return marked;
}

/** The Fresh middleware that serves switched-over `/api` paths through Hono. */
export function honoApiMount(options: HonoApiMountOptions): Middleware<State> {
	let app: Promise<Hono<ApiEnv>> | null = null;
	return async (ctx) => {
		const next = ctx.next;
		const { pathname } = ctx.url;
		const router = routerFor(pathname, ctx.req.headers, options);
		let res: Response;
		if (router === "fresh") {
			res = await next();
		} else {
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
			res = await (await app).fetch(ctx.req, bindings);
		}
		return askedForRouter(pathname, ctx.req.headers, options.development)
			? markRouter(res, router)
			: res;
	};
}

// #endregion
