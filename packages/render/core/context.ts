/**
 * The request context every route, layout, middleware and error page is handed under
 * `PAGE_RENDERER=own` (Decision #756 (C)(3), RT9). It carries the members Fresh 2's `Context` gives
 * a handler, with the same names, types and behaviour, so a route file cannot tell which layer
 * called it: `req`, `url`, `params`, `state`, `info`, `route`, `config`, `data`, `error`,
 * `isPartial`, `next`, `Component`, and the helpers `redirect`, `text`, `html` and `json`.
 *
 * The renderer's own bookkeeping (the `_app` and layouts in force, a route's extra stylesheets) is
 * kept in private fields, reachable only through {@link compositionOf}, as Fresh keeps its own.
 * Nothing here calls `Deno.*`: `info` is typed by its shape, not by `Deno.ServeHandlerInfo`.
 */

import type { AnyComponent, FunctionComponent } from "preact";

// #region Types

/** A TCP or UDP peer address (`Deno.NetAddr`). */
export interface NetAddr {
	transport: "tcp" | "udp";
	hostname: string;
	port: number;
}

/** A Unix socket peer address (`Deno.UnixAddr`). */
export interface UnixAddr {
	transport: "unix" | "unixpacket";
	path: string;
}

/** A VSOCK peer address (`Deno.VsockAddr`). */
export interface VsockAddr {
	transport: "vsock";
	cid: number;
	port: number;
}

/**
 * The connection a request arrived on, with the shape of `Deno.ServeHandlerInfo` and no Deno type,
 * so a route that reads `ctx.info` type-checks the same against either layer.
 */
export interface ServeInfo {
	remoteAddr: NetAddr | UnixAddr | VsockAddr;
	completed: Promise<void>;
}

/**
 * Fresh's resolved configuration, the members a route can read. `mode` reads `"production"` in
 * every build, as Fresh's Vite plugin leaves it (`compression.ts` relies on `IS_DEV` instead).
 */
export interface RenderConfig {
	root: string;
	basePath: string;
	mode: "development" | "production";
	trustProxy: boolean;
}

/** Fresh's `LayoutConfig`: what a `_layout` or `_app` file may export as `config`. */
export interface LayoutConfig {
	skipInheritedLayouts?: boolean;
	skipAppWrapper?: boolean;
}

/** One layout in force for the request: its component, and the props it renders with. */
export interface LayoutEntry<State> {
	component: AnyComponent<PageProps<unknown, State>>;
	props: PageProps<unknown, State> | null;
}

/** The `_app` and layouts in force for the request, outermost first, and a route's stylesheets. */
export interface Composition<State> {
	app: AnyComponent<PageProps<unknown, State>> | null;
	layouts: LayoutEntry<State>[];
	styles: string[] | null;
}

/** What a page, layout or `_app` component receives: Fresh's `PageProps`. */
export type PageProps<Data = unknown, State = unknown> =
	& Pick<
		Context<State>,
		| "config"
		| "url"
		| "req"
		| "params"
		| "info"
		| "state"
		| "isPartial"
		| "Component"
		| "error"
		| "route"
	>
	& { data: Data };

/** What builds a {@link Context}. */
export interface ContextInit {
	req: Request;
	url: URL;
	info: ServeInfo;
	route: string | null;
	params: Record<string, string>;
	config: RenderConfig;
	next: () => Promise<Response>;
}

// #endregion

// #region Context

const ENCODER = new TextEncoder();

/** The headers a response init carries: its own `Headers` when it is one, else a copy. */
export function headersFromInit(init?: ResponseInit): Headers {
	if (init?.headers === undefined) return new Headers();
	return init.headers instanceof Headers ? init.headers : new Headers(init.headers);
}

/** The query parameter Fresh's client navigation adds to ask for partials only. */
export const PARTIAL_SEARCH_PARAM = "fresh-partial";

/** Reads a context's composition. Set once, in the class's static block. */
export let compositionOf: <S>(ctx: Context<S>) => Composition<S>;

/**
 * The request context, Fresh 2's `Context` member for member. See the module header for what it
 * holds; the render pipeline that drives it lives in `render.ts`.
 */
export class Context<State = unknown> {
	#composition: Composition<State> = { app: null, layouts: [], styles: null };

	/** The resolved configuration. */
	readonly config: RenderConfig;
	/** The request's URL, its path with runs of slashes collapsed. */
	readonly url: URL;
	/** The incoming request, untouched. */
	req: Request;
	/** The pattern that matched (`/projects/:projectSlug`), or `null` when nothing matched. */
	readonly route: string | null;
	/** The matched route's parameters. */
	readonly params: Record<string, string>;
	/** State the middleware chain fills in for the route. */
	readonly state: State = {} as State;
	/** Data a handler handed its page. */
	data: unknown = undefined;
	/** The error the error page is answering, once one was thrown. */
	error: unknown | null = null;
	/** The connection the request arrived on. */
	readonly info: ServeInfo;
	/** Whether Fresh's client navigation asked for partials only. */
	readonly isPartial: boolean;
	/** Runs the rest of the chain. */
	next: () => Promise<Response>;
	/** The child an `_app` or layout renders: the next layer in. */
	Component!: FunctionComponent;

	static {
		compositionOf = <S>(ctx: Context<S>) => ctx.#composition;
	}

	/** Builds a context for one request. */
	constructor(init: ContextInit) {
		this.url = init.url;
		this.req = init.req;
		this.info = init.info;
		this.params = init.params;
		this.route = init.route;
		this.config = init.config;
		this.isPartial = init.url.searchParams.has(PARTIAL_SEARCH_PARAM);
		this.next = init.next;
	}

	/**
	 * A redirect to `pathOrUrl`. A local path has its runs of slashes collapsed (no protocol-relative
	 * open redirect); a partial request keeps its partial parameter, as Fresh's does.
	 */
	redirect(pathOrUrl: string, status = 302): Response {
		let location = pathOrUrl;
		if (pathOrUrl !== "/" && pathOrUrl.startsWith("/")) {
			let idx = pathOrUrl.indexOf("?");
			if (idx === -1) idx = pathOrUrl.indexOf("#");
			const pathname = idx > -1 ? pathOrUrl.slice(0, idx) : pathOrUrl;
			const search = idx > -1 ? pathOrUrl.slice(idx) : "";
			location = `${pathname.replaceAll(/\/+/g, "/")}${search}`;
		}
		if (this.isPartial) {
			const hashIdx = location.indexOf("#");
			const base = hashIdx > -1 ? location.slice(0, hashIdx) : location;
			const hash = hashIdx > -1 ? location.slice(hashIdx) : "";
			const separator = base.includes("?") ? "&" : "?";
			location = `${base}${separator}${PARTIAL_SEARCH_PARAM}=true${hash}`;
		}
		return new Response(null, { status, headers: { location } });
	}

	/** A plain-text response. */
	text(content: string, init?: ResponseInit): Response {
		return new Response(content, init);
	}

	/** An HTML response. */
	html(content: string, init?: ResponseInit): Response {
		const headers = headersFromInit(init);
		headers.set("Content-Type", "text/html; charset=utf-8");
		return new Response(content, { ...init, headers });
	}

	/** A JSON response. */
	json(content: unknown, init?: ResponseInit): Response {
		return Response.json(content, init);
	}

	/** A streamed response: strings are written as UTF-8, bytes as they are. */
	stream<U extends string | Uint8Array>(
		stream: Iterable<U> | AsyncIterable<U> | (() => Iterable<U> | AsyncIterable<U>),
		init?: ResponseInit,
	): Response {
		const source = typeof stream === "function" ? stream() : stream;
		const body = ReadableStream.from(source).pipeThrough(
			new TransformStream<U, Uint8Array>({
				transform(chunk, controller) {
					if (chunk instanceof Uint8Array) controller.enqueue(chunk);
					else if (chunk === undefined) controller.enqueue(undefined as unknown as Uint8Array);
					else controller.enqueue(ENCODER.encode(String(chunk)));
				},
			}),
		);
		return new Response(body, init);
	}
}

// #endregion
