/**
 * The page pipeline of the page and island layer, in Fresh 2.3.3's order (Decision #756 (C)(3),
 * (G)(6); RT9). Fresh is not imported: this is our implementation of the order its `segments.ts`,
 * `commands.ts`, `middlewares/mod.ts`, `render.ts` and `context.ts` define, so a route file cannot
 * tell which layer ran it.
 *
 * 1. Per directory, root to leaf, a **segment step** and then that directory's `_middleware.ts`
 *    functions. A segment step records the directory's `_app` and `_layout` for what runs below it,
 *    and catches what is thrown below it: a 404 goes to the root `_404` when there is one, anything
 *    else (or a 404 without one) to the directory's `_error`, rendered with the `_app` and layouts
 *    in force at that directory, with the status an `HttpError` carries or 500.
 * 2. Every layer, segment steps included, restores the `_app` and layouts it was entered with on
 *    the way out, and stamps `ctx.error` with an error it sees first.
 * 3. The route's handler by method (`HEAD` falls back to `GET`; a page with no handler hands its
 *    page `{}`). A `Response` ends it; otherwise its `{ data, status, headers }` feed the page.
 * 4. The page component, awaited when async, BEFORE any layout runs; then the layouts innermost to
 *    outermost, each awaited when async; a `Response` from any of them is answered as it is.
 * 5. One `renderToString` of that tree, then a second of `_app`, whose child is the first pass's
 *    HTML: `_app` sees what the page wrote to `ctx.state`, and a provider in `_app` never reaches
 *    the page. A document missing its `html`, `head` or `body` is wrapped in them.
 *
 * The document answers `Content-Type: text/html; charset=utf-8`, and, when an island rendered, a
 * `Link` header preloading the boot module and each root island's chunk. A partial request's
 * answer also carries `X-Partial-Id`, the id of its state script (`island.ts`).
 */

import { type AnyComponent, Fragment, type FunctionComponent, h, type VNode } from "preact";
import { jsxTemplate } from "preact/jsx-runtime";
import { renderToString } from "preact-render-to-string";
import {
	compositionOf,
	type Context,
	headersFromInit,
	type LayoutConfig,
	type PageProps,
} from "./context.ts";
import type {
	HandlerFn,
	Method,
	Middleware,
	PageResponse,
	RouteConfig,
	RouteHandler,
} from "./facade.ts";
import { HttpError } from "./http-error.ts";
import { type ClientAssets, installServerHooks, RenderState, withRenderState } from "./island.ts";
import { PARTIAL_ID_HEADER } from "./markers.ts";

// #region Types

/** A layer of the chain: a middleware, a segment step or the route. It may hand over a function. */
export type Layer<State> = (
	ctx: Context<State>,
) => Response | Promise<Response> | Promise<Response | Layer<State>>;

/** A route as the pipeline runs it: its component, handlers, config and extra stylesheets. */
export interface RouteDef<State> {
	component?: AnyComponent<PageProps<unknown, State>>;
	handler: RouteHandler<unknown, State>;
	config?: RouteConfig;
	css?: string[];
}

/** A `_layout` file: its component and config. */
export interface LayoutDef<State> {
	component: AnyComponent<PageProps<unknown, State>>;
	config: LayoutConfig | null;
}

/** One directory's special files, as they apply to the routes below it. */
export interface SegmentDef<State> {
	/** The `_app` component (the root directory only). */
	app: AnyComponent<PageProps<unknown, State>> | null;
	layout: LayoutDef<State> | null;
	errorRoute: RouteDef<State> | null;
	middlewares: Layer<State>[];
}

/** A route module as a file exports it. */
export interface RouteModule {
	default?: unknown;
	handler?: unknown;
	handlers?: unknown;
	config?: unknown;
}

/** What every document render needs from the build. */
export interface DocumentEnv {
	assets: ClientAssets;
	basePath: string;
}

/** The options `renderDocument` takes, as `ctx.render`'s third argument in Fresh. */
export interface DocumentConfig {
	skipInheritedLayouts?: boolean;
	skipAppWrapper?: boolean;
}

// #endregion

// #region Route definitions

/** The handler a page with no handler gets: its page renders with `{}`. */
const RENDER_PAGE: HandlerFn<unknown, unknown> = () =>
	Promise.resolve({ data: {} } as PageResponse<unknown>);

/** The handler a route with neither handler nor page gets. */
const NOT_FOUND: HandlerFn<unknown, unknown> = () => Promise.reject(new HttpError(404));

/** Whether `handler` is a handler-per-method object rather than one function. */
function isByMethod<D, S>(handler: unknown): handler is Partial<Record<Method, HandlerFn<D, S>>> {
	return handler !== null && typeof handler === "object" && !Array.isArray(handler);
}

/**
 * A route module as the pipeline runs it, normalised as Fresh normalises one: `handlers` or
 * `handler`, a page without a handler (or without a `GET`) gets one that renders it, and a module
 * with neither answers 404.
 */
export function routeDefOf<State>(mod: RouteModule, css?: string[]): RouteDef<State> {
	const component = typeof mod.default === "function"
		? mod.default as AnyComponent<PageProps<unknown, State>>
		: undefined;
	const given = (mod.handlers ?? mod.handler ?? undefined) as
		| RouteHandler<unknown, State>
		| undefined;
	let handler: RouteHandler<unknown, State>;
	if (given === undefined) {
		handler = (component !== undefined ? RENDER_PAGE : NOT_FOUND) as HandlerFn<unknown, State>;
	} else if (
		isByMethod<unknown, State>(given) && component !== undefined && given.GET === undefined
	) {
		handler = { ...given, GET: RENDER_PAGE as HandlerFn<unknown, State> } as RouteHandler<
			unknown,
			State
		>;
	} else {
		handler = given;
	}
	return { component, handler, config: mod.config as RouteConfig | undefined, css };
}

// #endregion

// #region Chain

/**
 * Runs `layers` in order on one context, each one's `ctx.next` running the rest and the last one's
 * running the `ctx.next` the chain was entered with. Each layer restores the `_app` and layouts it
 * was entered with, and records the first error it sees on `ctx.error`.
 */
export function compileLayers<State>(layers: readonly Layer<State>[]): Layer<State> {
	if (layers.length === 0) return (ctx) => ctx.next();
	return (ctx) => {
		const tail = ctx.next;
		const run = async (i: number): Promise<Response> => {
			if (i === layers.length) return await tail();
			const composition = compositionOf(ctx);
			const app = composition.app;
			const layouts = composition.layouts;
			ctx.next = () => run(i + 1);
			try {
				const result = await layers[i](ctx);
				return typeof result === "function" ? await result(ctx) as Response : result;
			} catch (err) {
				if (ctx.error !== err) ctx.error = err;
				throw err;
			} finally {
				composition.app = app;
				composition.layouts = layouts;
			}
		};
		return run(0);
	};
}

/**
 * The layers one route runs before itself: per directory, root to leaf, its segment step and then
 * its middlewares. `notFound` is the root `_404`, when there is one.
 */
export function segmentLayers<State>(
	segments: readonly SegmentDef<State>[],
	env: DocumentEnv,
	notFound: Layer<State> | null = null,
): Layer<State>[] {
	const layers: Layer<State>[] = [];
	for (const segment of segments) {
		layers.push(segmentStep(segment, env, notFound));
		layers.push(...segment.middlewares);
	}
	return layers;
}

/** One directory's step: it sets `_app` and the layout for what runs below, and answers its errors. */
function segmentStep<State>(
	segment: SegmentDef<State>,
	env: DocumentEnv,
	notFound: Layer<State> | null,
): Layer<State> {
	const { app, layout, errorRoute } = segment;
	return async (ctx) => {
		const composition = compositionOf(ctx);
		const previousApp = composition.app;
		const previousLayouts = composition.layouts;
		if (app !== null) composition.app = app;
		if (layout !== null) {
			if (layout.config?.skipAppWrapper) composition.app = null;
			const entry = { component: layout.component, props: null };
			composition.layouts = layout.config?.skipInheritedLayouts
				? [entry]
				: [...composition.layouts, entry];
		}
		try {
			return await ctx.next();
		} catch (err) {
			const status = err instanceof HttpError ? err.status : 500;
			if (notFound !== null && status === 404) return await notFound(ctx) as Response;
			if (errorRoute !== null) return await renderRoute(ctx, errorRoute, env, status);
			throw err;
		} finally {
			composition.app = previousApp;
			composition.layouts = previousLayouts;
		}
	};
}

/** The layer that runs a route last: its extra stylesheets, then {@link renderRoute}. */
export function routeLayer<State>(
	load: () => Promise<RouteDef<State>>,
	env: DocumentEnv,
): Layer<State> {
	let def: RouteDef<State> | undefined;
	return async (ctx) => {
		def ??= await load();
		if (def.css !== undefined) compositionOf(ctx).styles = def.css;
		return await renderRoute(ctx, def, env);
	};
}

// #endregion

// #region Route

/** Whether `fn` is an `async function`, which Fresh awaits instead of rendering as a component. */
function isAsyncComponent(fn: unknown): boolean {
	return typeof fn === "function" && fn.constructor.name === "AsyncFunction";
}

/** The props a page, layout or `_app` component receives. */
function componentProps<State>(
	ctx: Context<State>,
	data: unknown,
	child: FunctionComponent,
): PageProps<unknown, State> {
	return {
		Component: child,
		config: ctx.config,
		data,
		error: ctx.error,
		info: ctx.info,
		isPartial: ctx.isPartial,
		params: ctx.params,
		req: ctx.req,
		state: ctx.state,
		url: ctx.url,
		route: ctx.route,
	};
}

/** A component as a vnode, or its awaited result when it is async. */
async function renderComponent<State>(
	ctx: Context<State>,
	component: AnyComponent<PageProps<unknown, State>>,
	data: unknown,
	child: FunctionComponent,
): Promise<VNode | Response | null> {
	const props = componentProps(ctx, data, child);
	if (isAsyncComponent(component)) {
		return await (component as (p: PageProps<unknown, State>) => Promise<VNode | Response | null>)(
			props,
		);
	}
	return h(component as FunctionComponent<PageProps<unknown, State>>, props) as VNode;
}

/** Copies a handler's headers over the defaults, whatever shape it gave them in. */
function mergeHeaders(target: Headers, source: HeadersInit): void {
	if (source instanceof Headers) source.forEach((value, key) => target.set(key, value));
	else if (Array.isArray(source)) { for (const [key, value] of source) target.set(key, value); }
	else for (const [key, value] of Object.entries(source)) target.set(key, value);
}

/** Runs a route's handler and renders its page into the document, answering with `status`. */
export async function renderRoute<State>(
	ctx: Context<State>,
	route: RouteDef<State>,
	env: DocumentEnv,
	status = 200,
): Promise<Response> {
	const composition = compositionOf(ctx);
	if (route.config?.skipAppWrapper) composition.app = null;
	if (route.config?.skipInheritedLayouts) composition.layouts = [];

	const method = ctx.req.method.toUpperCase() as Method;
	const handlers = route.handler;
	const headers = new Headers();
	headers.set("Content-Type", "text/html;charset=utf-8");

	let fn: HandlerFn<unknown, State> | null = null;
	if (isByMethod<unknown, State>(handlers)) {
		if (handlers[method] !== undefined) fn = handlers[method]!;
		else if (method === "HEAD" && handlers.GET !== undefined) fn = handlers.GET;
	} else {
		fn = handlers as HandlerFn<unknown, State>;
	}
	if (fn === null) return await ctx.next();

	const res = await fn(ctx);
	if (res instanceof Response) return res;
	if (typeof res.status === "number") status = res.status;
	if (res.headers !== undefined) mergeHeaders(headers, res.headers);

	let vnode: VNode | null = null;
	if (route.component !== undefined) {
		const result = await renderComponent(ctx, route.component, res.data, () => null);
		if (result instanceof Response) return result;
		vnode = result;
	}
	return await renderDocument(ctx, vnode, { headers, status }, {}, env);
}

// #endregion

// #region Document

/**
 * Renders `vnode` inside the layouts and `_app` in force and answers the document. See the module
 * header for the order; `config` skips inherited layouts or `_app` as `ctx.render`'s does.
 */
export async function renderDocument<State>(
	ctx: Context<State>,
	vnode: VNode | null,
	init: ResponseInit,
	config: DocumentConfig,
	env: DocumentEnv,
): Promise<Response> {
	installServerHooks();
	const composition = compositionOf(ctx);
	const layouts = config.skipInheritedLayouts ? [] : composition.layouts;
	const app = config.skipAppWrapper ? null : composition.app;

	let tree = vnode;
	for (let i = layouts.length - 1; i >= 0; i--) {
		const child = tree;
		ctx.Component = () => child;
		const result = await renderComponent(ctx, layouts[i].component, layouts[i].props, () => child);
		if (result instanceof Response) return result;
		tree = result;
	}

	let appChild: VNode | null = tree;
	let appVNode: VNode | null;
	let hasApp = true;
	if (app !== null && isAsyncComponent(app)) {
		ctx.Component = () => appChild;
		const result = await (app as (p: unknown) => Promise<VNode | Response | null>)(ctx);
		if (result instanceof Response) return result;
		appVNode = result;
	} else if (app !== null) {
		appVNode = h(
			app as FunctionComponent<PageProps<unknown, State>>,
			componentProps(ctx, null, () => appChild),
		) as VNode;
	} else {
		hasApp = false;
		appVNode = appChild ?? h(Fragment, null);
	}

	const headers = headersFromInit(init);
	headers.set("Content-Type", "text/html; charset=utf-8");
	const responseInit: ResponseInit = {
		status: init.status ?? 200,
		headers,
		statusText: init.statusText,
	};

	const state = new RenderState(ctx.url, env.assets, env.basePath);
	for (const css of composition.styles ?? []) state.islandAssets.add(css);
	if (state.partialId !== null) headers.set(PARTIAL_ID_HEADER, state.partialId);

	let html: string;
	try {
		html = withRenderState(state, () => {
			let out = renderToString(tree ?? h(Fragment, null));
			if (hasApp) {
				appChild = jsxTemplate([out]) as unknown as VNode;
				out = renderToString(appVNode!);
			}
			if (!state.renderedHtmlBody || !state.renderedHtmlHead || !state.renderedHtmlTag) {
				let fallback = jsxTemplate([out]) as unknown as VNode;
				if (!state.renderedHtmlBody) fallback = h("body", null, fallback);
				if (!state.renderedHtmlHead) {
					fallback = h(Fragment, null, h("head", null, h("meta", { charset: "utf-8" })), fallback);
				}
				if (!state.renderedHtmlTag) fallback = h("html", null, fallback);
				out = renderToString(fallback);
			}
			return `<!DOCTYPE html>${out}`;
		});
	} finally {
		if (state.islands.size > 0) {
			const preload = [
				env.assets.boot,
				...[...state.islands].map((name) => env.assets.islands[name]?.file),
			]
				.filter((file): file is string => typeof file === "string")
				.map((file) =>
					`<${encodeURI(`${env.basePath}${file}`)}>; rel="modulepreload"; as="script"`
				);
			headers.append("Link", preload.join(", "));
		}
	}
	return new Response(html, responseInit);
}

// #endregion

// #region Errors

/** What an error nothing caught answers: an `HttpError`'s status and message, else a 500. */
export function uncaughtError(error: unknown, statusText: (status: number) => string): Response {
	if (error instanceof HttpError) {
		// deno-lint-ignore no-console
		if (error.status >= 500) console.error(error);
		return new Response(error.message || statusText(error.status), { status: error.status });
	}
	// deno-lint-ignore no-console
	console.error(error);
	return new Response("Internal server error", { status: 500 });
}

/** A middleware as a layer: the type Fresh's `Middleware` has is already one. */
export function middlewareLayer<State>(middleware: Middleware<State>): Layer<State> {
	return middleware as Layer<State>;
}

// #endregion
