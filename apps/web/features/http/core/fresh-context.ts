import type { Context as HonoContext } from "hono";
import type { State } from "@web/utils/state.ts";
import { routeParams, type UrlSegment } from "@features/http/core/route-table.ts";

/**
 * The adapter between Hono and the app's Fresh-shaped route files (Decision #756 (C)(2)): it builds
 * the context object a handler or `_middleware.ts` reads from the Hono request, and runs a chain of
 * them with Fresh's `ctx.next` semantics, so not one route file changes when Hono dispatches it.
 *
 * A route file reads only {@link FRESH_CONTEXT_MEMBERS}: `req`, `url`, `params`, `state`, `info` and
 * `next`, plus `route`, which the root middleware reads to pick its CSRF door. The route files stay
 * typed by Fresh's `define`, so the type checker cannot see a member this adapter lacks;
 * `api-context.contract.test.ts` fails when a file it serves reads any other.
 */

// #region Types

/**
 * The connection facts the server received with the request (Fresh's `ctx.info`): a TCP peer's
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
 * What the server hands the Hono app with every request (`app.fetch(req, bindings)`). Today Fresh's
 * mount supplies them (`fresh-mount.ts`); on Node, RT11's server entry does.
 */
export interface ApiBindings {
	/** The request URL as the server normalised it (Fresh collapses repeated slashes). Hono routes on its path. */
	url: URL;
	/** The request-scoped state, shared with the server, so an error page rendered outside reads it. */
	state: State;
	info: ConnInfo;
	/** Answer a request no route here matches: the server's own router takes it, untouched. */
	fallThrough: () => Promise<Response>;
	/** What `ctx.next()` past the last layer does: Fresh throws its 404 `HttpError`. */
	end: () => Promise<Response>;
}

/** The Hono environment the API app is typed with. */
export interface ApiEnv {
	Bindings: ApiBindings;
}

/** The members of Fresh's `Context` the adapter provides: the whole surface the served files read. */
export const FRESH_CONTEXT_MEMBERS = [
	"req",
	"url",
	"params",
	"state",
	"info",
	"next",
	"route",
] as const;

/** The context object a served handler or middleware receives. */
export interface FreshApiContext {
	/** The untouched request: a webhook verifies its signature over this body. */
	readonly req: Request;
	readonly url: URL;
	readonly params: Record<string, string>;
	readonly state: State;
	readonly info: ConnInfo;
	/** The pattern the request matched, as Fresh reports it (`/api/projects/:id`). */
	readonly route: string;
	/** Run the rest of the chain. Reassigned before each layer runs, as Fresh does. */
	next: () => Promise<Response>;
}

/** What a layer may hand over to instead of answering (Fresh's lazy middleware). */
export type ChainHandler = (ctx: FreshApiContext) => Response | Promise<Response>;

/** One layer of a chain: a middleware, or the route's handler dispatch. */
export type ChainLayer = (ctx: FreshApiContext) => Response | Promise<Response | ChainHandler>;

// #endregion

// #region Context

/** Build the context a route file reads, for a request Hono matched to the route with these segments. */
export function freshContext(
	c: HonoContext<ApiEnv>,
	route: { pattern: string; segments: UrlSegment[] },
): FreshApiContext {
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
 * Run `layers` in order on one context, the way Fresh's `compileMiddlewares` does: before each layer
 * runs, `ctx.next` is set to run the rest, and past the last layer it is `end`. A layer that returns a
 * function hands over to it.
 */
export function runChain(
	ctx: FreshApiContext,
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

/** A route module as Fresh reads it: `handlers` (or `handler`), by method or one function for all. */
export interface RouteModule {
	handler?: unknown;
	handlers?: unknown;
}

type HandlerFn = (ctx: FreshApiContext) => Response | Promise<Response>;

/**
 * The last layer of a route's chain: pick the module's handler for the request method as Fresh's
 * `renderRoute` does (the method's own, else `GET` for a `HEAD`; a function handles every method) and
 * call it. A module with no handler for the method runs `ctx.next()`, which reaches {@link
 * ApiBindings.end}: Fresh's 404.
 *
 * An `/api` handler answers a `Response`. Fresh would render a page for anything else; this layer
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
