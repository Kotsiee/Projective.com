/**
 * What a route file exports, and the helpers that type it: handlers and the data they hand their
 * page, middlewares, the route config, and `createDefine` (Decision #756 (C)(3)). The names and the
 * types are Fresh 2's, so a route file reads as it did there.
 */

import type { AnyComponent } from "preact";
import type { Context, PageProps } from "./context.ts";

// #region Handlers

/** The HTTP methods a route may answer. */
export type Method = "HEAD" | "GET" | "POST" | "PATCH" | "PUT" | "DELETE" | "OPTIONS";

/** What a handler hands its page: data, and the status and headers the page answers with. */
export interface PageResponse<T> {
	data: T;
	headers?: HeadersInit;
	status?: number;
}

/** Hands `data` to the route's page component, with an optional status and headers. */
export function page<T>(
	data: T,
	options?: { headers?: HeadersInit; status?: number },
): PageResponse<T>;
/** Renders the route's page component with no data. */
export function page(): PageResponse<undefined>;
export function page<T>(
	data?: T,
	options?: { headers?: HeadersInit; status?: number },
): PageResponse<T> {
	return {
		data: data ?? undefined as T,
		headers: options?.headers,
		status: options?.status,
	};
}

/** One handler function: answers a Response, or data for the page. */
export interface HandlerFn<Data, State> {
	(ctx: Context<State>):
		| Response
		| PageResponse<Data>
		| Promise<Response | PageResponse<Data>>;
}

/** A handler per method. */
export type HandlerByMethod<Data, State> = { [M in Method]?: HandlerFn<Data, State> };

/** A route's `handler` / `handlers` export. */
export type RouteHandler<Data, State> = HandlerFn<Data, State> | HandlerByMethod<Data, State>;

/** A middleware: it answers, or runs the rest of the chain with `ctx.next()`. */
export type Middleware<State> = (ctx: Context<State>) => Response | Promise<Response>;

/** What a route file may export as `config`. */
export interface RouteConfig {
	routeOverride?: string;
	csp?: boolean;
	skipInheritedLayouts?: boolean;
	skipAppWrapper?: boolean;
	methods?: "ALL" | Method[];
}

// #endregion

// #region createDefine

/** The typed identity helpers `createDefine` returns. */
export interface Define<State> {
	handlers<
		Data,
		Handlers extends RouteHandler<Data, State> = RouteHandler<Data, State>,
	>(handlers: Handlers): typeof handlers;

	page<
		// oxlint-disable-next-line typescript/no-explicit-any
		Handler extends RouteHandler<any, State> = never,
		Data = Handler extends HandlerFn<infer Data, State> ? Data
			: Handler extends HandlerByMethod<infer Data, State> ? Data
			: never,
	>(render: AnyComponent<PageProps<Data, State>>): typeof render;

	middleware<M extends Middleware<State> | Middleware<State>[]>(middleware: M): typeof middleware;

	layout(render: AnyComponent<PageProps<unknown, State>>): typeof render;
}

/** Identity helpers that type a route's handlers, page, layout and middleware by `State`. */
export function createDefine<State>(): Define<State> {
	return {
		handlers(handlers) {
			return handlers;
		},
		page(render) {
			return render;
		},
		layout(render) {
			return render;
		},
		middleware(middleware) {
			return middleware;
		},
	};
}

// #endregion
