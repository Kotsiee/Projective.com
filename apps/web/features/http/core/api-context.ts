import type { Context as HonoContext } from "hono";
import type { State } from "@web/utils/state.ts";
import { routeParams, type UrlSegment } from "@features/http/core/route-table.ts";
import { bodyLimitOf, readWithinLimit } from "@features/http/core/body-limit.ts";

/**
 * The adapter between Hono and the app's `/api` route files (Decision #756 (C)(2)): it builds the
 * context object a handler or `_middleware.ts` reads from the Hono request, and runs a chain of them
 * with the page pipeline's `ctx.next` semantics, so a route file is written one way for both.
 *
 * A route file reads only {@link API_CONTEXT_MEMBERS}: `req`, `url`, `params`, `state`, `info` and
 * `next`, plus `route`, which the root middleware reads to pick its CSRF door. The route files stay
 * typed by `@projective/render`'s `define`, so the type checker cannot see a member this adapter lacks;
 * `api-context.contract.test.ts` fails when a file it serves reads any other.
 */

// #region Types

/**
 * The connection facts the server received with the request: a TCP peer's
 * `hostname` and `port`, or a socket's `path`.
 */
export interface ConnInfo {
	readonly remoteAddr: {
		readonly transport: string;
		readonly hostname?: string;
		readonly port?: number;
		readonly path?: string;
	};
}

/**
 * What the mount (`api-mount.ts`) hands the Hono app with every request (`app.fetch(req, bindings)`).
 */
export interface ApiBindings {
	/** The request URL as the server normalised it (repeated slashes collapsed). Hono routes on its path. */
	url: URL;
	/** The request-scoped state, shared with the server, so an error page rendered outside reads it. */
	state: State;
	info: ConnInfo;
	/** Answer a request no route here matches: the server's own router takes it, untouched. */
	fallThrough: () => Promise<Response>;
	/** What `ctx.next()` past the last layer does: throw the 404 `HttpError`. */
	end: () => Promise<Response>;
}

/** The Hono environment the API app is typed with. */
export interface ApiEnv {
	Bindings: ApiBindings;
}

/** The members of the page pipeline's `Context` the adapter provides: the whole surface the served files read. */
export const API_CONTEXT_MEMBERS = [
	"req",
	"url",
	"params",
	"state",
	"info",
	"next",
	"route",
] as const;

/** The context object a served handler or middleware receives. */
export interface ApiContext {
	/**
	 * The request. A middleware gets it as it arrived, its body unread; a handler gets one whose body
	 * {@link handlerLayer} has read within the route's size limit, byte for byte (a webhook verifies its
	 * signature over it).
	 */
	req: Request;
	readonly url: URL;
	readonly params: Record<string, string>;
	readonly state: State;
	readonly info: ConnInfo;
	/** The pattern the request matched (`/api/projects/:id`). */
	readonly route: string;
	/** Run the rest of the chain. Reassigned before each layer runs. */
	next: () => Promise<Response>;
}

/** What a layer may hand over to instead of answering. */
export type ChainHandler = (ctx: ApiContext) => Response | Promise<Response>;

/** One layer of a chain: a middleware, or the route's handler dispatch. */
export type ChainLayer = (ctx: ApiContext) => Response | Promise<Response | ChainHandler>;

// #endregion

// #region Context

/** Build the context a route file reads, for a request Hono matched to the route with these segments. */
export function apiContext(
	c: HonoContext<ApiEnv>,
	route: { pattern: string; segments: UrlSegment[] },
): ApiContext {
	const { url, state, info, end } = c.env;
	return {
		req: c.req.raw,
		url,
		params: routeParams(route.segments, url.pathname),
		state,
		info,
		route: route.pattern,
		next: end,
	};
}

/**
 * Run `layers` in order on one context: before each layer
 * runs, `ctx.next` is set to run the rest, and past the last layer it is `end`. A layer that returns a
 * function hands over to it.
 */
export function runChain(
	ctx: ApiContext,
	layers: readonly ChainLayer[],
	end: () => Promise<Response>,
): Promise<Response> {
	const step = async (i: number): Promise<Response> => {
		if (i >= layers.length) return await end();
		ctx.next = () => step(i + 1);
		const result = await layers[i](ctx);
		if (typeof result === "function") return await result(ctx);
		return result;
	};
	return step(0);
}

// #endregion

// #region Handler dispatch

/** A route module: `handlers` (or `handler`), by method or one function for all. */
export interface RouteModule {
	handler?: unknown;
	handlers?: unknown;
	/** The most bytes a request body to this route may hold (`body-limit.ts`); absent, the default. */
	bodyLimit?: unknown;
}

type HandlerFn = (ctx: ApiContext) => Response | Promise<Response>;

/**
 * The last layer of a route's chain: pick the module's handler for the request method (the method's own, else `GET` for a `HEAD`; a function handles every method) and
 * call it. A module with no handler for the method runs `ctx.next()`, which reaches {@link
 * ApiBindings.end}: the server's 404.
 *
 * The body is read here, after every middleware and before the handler, within the route's size limit
 * (`body-limit.ts`); one that does not fit is refused and the handler never runs.
 *
 * An `/api` handler answers a `Response`. A page route may return data for its page; this layer
 * has no renderer, so it throws, and the error answer is the server's.
 */
export function handlerLayer(load: () => Promise<unknown>, file: string): ChainLayer {
	return async (ctx) => {
		const mod = (await load()) as RouteModule;
		const handlers = mod.handlers ?? mod.handler ?? null;
		const method = ctx.req.method.toUpperCase();
		let fn: HandlerFn | null = null;
		if (typeof handlers === "function") {
			fn = handlers as HandlerFn;
		} else if (handlers !== null && typeof handlers === "object" && !Array.isArray(handlers)) {
			const byMethod = handlers as Record<string, HandlerFn | undefined>;
			fn = byMethod[method] ?? (method === "HEAD" ? byMethod.GET ?? null : null);
		}
		if (fn === null) return await ctx.next();
		const req = await readWithinLimit(ctx.req, bodyLimitOf(mod, file));
		if (req instanceof Response) return req;
		ctx.req = req;
		const res = await fn(ctx);
		if (!(res instanceof Response)) {
			throw new TypeError(
				`${file} answered ${ctx.req.method} with something other than a Response.`,
			);
		}
		return res;
	};
}

// #endregion
