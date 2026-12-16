import { Hono } from "hono";
import { STATUS_TEXT, type StatusCode } from "@std/http/status";
import {
	compileLayers,
	type DocumentEnv,
	type Layer,
	type LayoutDef,
	routeDefOf,
	routeLayer,
	type RouteModule,
	type SegmentDef,
	segmentLayers,
	uncaughtError,
} from "@projective/render/render";
import { Context, type RenderConfig, type ServeInfo } from "@projective/render/context";
import { HttpError } from "@projective/render";
import type { State } from "@web/utils/state.ts";
import { honoPaths } from "@features/http/core/hono-app.ts";
import {
	compareRoutePrecedence,
	parseSegment,
	routeIdOf,
	routeParams,
	routePattern,
	type UrlSegment,
	urlSegments,
} from "@features/http/core/route-table.ts";

/**
 * The app's every route as `@projective/render` serves it (Decision #756 (C)(3)): the routes tree,
 * routed by Hono and run by the page pipeline:
 *
 * - every file under `routes/` is a route (`/api` included, so a path the Hono `/api` app passes on
 *   is answered like any other), registered in the route table's precedence order, statics first;
 * - each runs, per directory root to leaf, that directory's segment step and `_middleware.ts`; the
 *   root directory's middleware starts with the app's own `use` layers (`server.ts`:
 *   compression, static files, trailing slashes, the `/api` mount);
 * - a path no route matches runs the root directory's layers alone and ends in a 404;
 * - the path is matched with its runs of slashes collapsed, a `HEAD` is answered without a body,
 *   and an error nothing caught answers its status in plain text.
 *
 * The page pipeline itself is `@projective/render/render`'s; this file only maps files to it.
 */

// #region Types

/** A module map keyed by `/routes/…` file path, as `import.meta.glob` gives it, loaded lazily. */
export type LazyModules<M> = Record<string, () => Promise<M>>;

/** The files the page app reads: every route file and every special file, keyed by path. */
export interface PageFiles {
	routes: LazyModules<RouteModule>;
	middlewares: LazyModules<{ default?: unknown }>;
	layouts: LazyModules<{ default?: unknown; config?: unknown }>;
	apps: LazyModules<{ default?: unknown }>;
	errors: LazyModules<RouteModule>;
}

/** What the page app needs besides its files. */
export interface PageAppOptions {
	files: PageFiles;
	env: DocumentEnv;
	/** `server.ts`'s own layers, which run before the root `_middleware.ts`. */
	use: Layer<State>[];
	/** The routes root every key starts with. */
	root?: string;
	/** What `ctx.config` reads. */
	config?: RenderConfig;
}

/** A request handler: a `Request` and its connection in, a `Response` out. */
export type PageHandler = (req: Request, info?: ServeInfo) => Promise<Response>;

/** One registered route: its URL segments, the pattern `ctx.route` reads and its chain. */
interface PageRoute {
	segments: UrlSegment[];
	pattern: string;
	run: Layer<State>;
}

/** Hono's per-request environment: the connection. */
interface PageEnv {
	Bindings: { info: ServeInfo };
}

// #endregion

// #region Files

export const PAGE_ROUTES_ROOT = "/routes";

/** The connection assumed when the server hands over none (`client-key.ts` reads the placeholder). */
const DEFAULT_INFO: ServeInfo = {
	remoteAddr: { transport: "tcp", hostname: "localhost", port: 1234 },
	completed: Promise.resolve(),
};

/** What `ctx.config` reads when the server entry gives no configuration. */
const DEFAULT_CONFIG: RenderConfig = {
	root: ".",
	basePath: "",
	mode: "production",
	trustProxy: false,
};

/** The directory a special file governs, e.g. `/(dashboard)` for `/routes/(dashboard)/_layout.tsx`. */
function specialDir(file: string, root: string, name: string): string | null {
	const normal = file.replaceAll("\\", "/");
	const match = normal.match(new RegExp(`^${root}(.*)/${name}\\.(?:tsx?|jsx?)$`));
	return match === null ? null : match[1];
}

/** Loads every module of a lazy map whose key names a special file, keyed by its directory. */
async function loadByDir<M>(
	modules: LazyModules<M>,
	root: string,
	name: string,
): Promise<Map<string, M>> {
	const out = new Map<string, M>();
	await Promise.all(
		Object.entries(modules).map(async ([file, load]) => {
			const dir = specialDir(file, root, name);
			if (dir !== null) out.set(dir, await load());
		}),
	);
	return out;
}

/** The directories a route id sits under, root first: `""`, `/(dashboard)`, `/(dashboard)/projects`. */
function dirsOf(id: string): string[] {
	const parts = id.slice(1).split("/").slice(0, -1);
	return ["", ...parts.map((_, i) => `/${parts.slice(0, i + 1).join("/")}`)];
}

// #endregion

// #region App

/**
 * Builds the page app from its files: loads the special files, builds one segment per directory and
 * one chain per route, and registers the routes on Hono in precedence order.
 */
export async function loadPageApp(options: PageAppOptions): Promise<PageHandler> {
	const root = options.root ?? PAGE_ROUTES_ROOT;
	const config = options.config ?? DEFAULT_CONFIG;
	const { files, env } = options;

	const [middlewares, layouts, apps, errors] = await Promise.all([
		loadByDir(files.middlewares, root, "_middleware"),
		loadByDir(files.layouts, root, "_layout"),
		loadByDir(files.apps, root, "_app"),
		loadByDir(files.errors, root, "_error"),
	]);

	const segments = new Map<string, SegmentDef<State>>();
	const segmentFor = (dir: string): SegmentDef<State> => {
		let segment = segments.get(dir);
		if (segment !== undefined) return segment;
		const mw = middlewares.get(dir)?.default;
		const own = (mw === undefined ? [] : Array.isArray(mw) ? mw : [mw]) as Layer<State>[];
		const layoutMod = layouts.get(dir);
		const layout: LayoutDef<State> | null = typeof layoutMod?.default === "function"
			? {
				component: layoutMod.default as LayoutDef<State>["component"],
				config: (layoutMod.config ?? null) as LayoutDef<State>["config"],
			}
			: null;
		const errorMod = errors.get(dir);
		segment = {
			app: dir === "" ? (apps.get("")?.default as SegmentDef<State>["app"]) ?? null : null,
			layout,
			errorRoute: errorMod === undefined ? null : routeDefOf<State>(errorMod),
			middlewares: dir === "" ? [...options.use, ...own] : own,
		};
		segments.set(dir, segment);
		return segment;
	};

	const routes: PageRoute[] = [];
	for (const [file, load] of Object.entries(files.routes)) {
		const id = routeIdOf(file, root);
		if (id === null) continue;
		const fileSegments = id.slice(1).split("/").map((s) => parseSegment(s, file));
		const url = urlSegments(fileSegments, file);
		const layers = segmentLayers(dirsOf(id).map(segmentFor), env);
		layers.push(routeLayer(async () => routeDefOf<State>(await load()), env));
		routes.push({ segments: url, pattern: routePattern(url), run: compileLayers(layers) });
	}
	routes.sort((a, b) => compareRoutePrecedence(a.segments, b.segments));

	const rootRun = compileLayers(segmentLayers([segmentFor("")], env));
	const app = new Hono<PageEnv>({ getPath: (req) => collapse(new URL(req.url).pathname) });
	for (const route of routes) {
		for (const path of honoPaths(route.segments)) {
			app.all(path, (c) => answer(c.req.raw, c.env.info, route, rootRun, config));
		}
	}
	app.notFound((c) => answer(c.req.raw, c.env.info, null, rootRun, config));
	return (req, info) => Promise.resolve(app.fetch(req, { info: info ?? DEFAULT_INFO }));
}

/** A path with every run of slashes collapsed to one, as routes are matched. */
function collapse(pathname: string): string {
	return pathname.replace(/\/+/g, "/");
}

/** Throws the 404 a chain that runs off its end answers with. */
function notFound(): Promise<Response> {
	return Promise.reject(new HttpError(404));
}

/** Runs one request through its route's chain (or the root's). */
async function answer(
	req: Request,
	info: ServeInfo,
	route: PageRoute | null,
	rootRun: Layer<State>,
	config: RenderConfig,
): Promise<Response> {
	const url = new URL(req.url);
	url.pathname = collapse(url.pathname);
	const ctx = new Context<State>({
		req,
		url,
		info,
		route: route?.pattern ?? null,
		params: route === null ? {} : routeParams(route.segments, url.pathname),
		config,
		next: notFound,
	});
	try {
		const result = await (route ?? { run: rootRun }).run(ctx);
		if (!(result instanceof Response)) {
			throw new Error(`Expected a "Response" instance to be returned, but got: ${result}`);
		}
		return req.method.toUpperCase() === "HEAD" ? new Response(null, result) : result;
	} catch (err) {
		ctx.error = err;
		return uncaughtError(err, (status) => STATUS_TEXT[status as StatusCode] ?? "");
	}
}

// #endregion
