/**
 * The page app runs every route of the real `routes/` tree in Fresh's order (Decision #756 (C)(3),
 * RT9 step 2). Every route, middleware, layout, `_app` and `_error` file is swapped for a recorder,
 * then the same requests go to Fresh's own router (`crawlFsItem` over the tree, as `fsRoutes()`
 * reads it) and to `loadPageApp()` over the same files. The answers must match byte for byte: status,
 * content type and the document, which records the chain each request ran.
 *
 * The ordering traps it covers: middlewares root to leaf through route groups; the page rendered
 * before `_app`'s second pass, which reads what the page wrote to `ctx.state`; layouts nested
 * outermost first; a route's `skipInheritedLayouts`; an error thrown at any depth answered by the
 * nearest `_error` with only the layouts in force where it is, and a path no route answers.
 *
 * Deno only (`test.denoOnly`) until RT10 removes Fresh: Fresh's router is the reference, and Fresh
 * resolves only through Deno. Its modules are imported as types here and loaded when a test runs, so
 * the file still loads under Node.
 */

import { assert, assertEquals } from "@std/assert";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { type ComponentChildren, type ComponentType, h } from "preact";
import type * as FreshCore from "fresh";
import type * as FreshDev from "jsr:@fresh/core@^2.2.2/internal-dev";
import type * as FreshInternal from "jsr:@fresh/core@^2.2.2/internal";
import { HttpError } from "@projective/render/facade";
import type { State } from "@web/utils/state.ts";
import { loadPageApp, type PageFiles } from "@features/http/core/page-app.ts";
import { test } from "@projective/testing";

// #region Recorders

const ROUTES_DIR = fileURLToPath(new URL("../../../routes", import.meta.url));
const ROUTE_EXT = /\.(?:tsx?|jsx?)$/;
const METHOD_KEY = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b\s*[:(]/g;
const HAS_HANDLER = /export\s+(?:const|let)\s+handlers?\b/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*).*$/gm;
/** Fresh's test-file rule (`TEST_FILE_PATTERN`), which the route table also applies. */
const TEST_FILE = /[._]test\.(?:[tj]sx?|[mc][tj]s)$/;

/** Fresh's modules, loaded by a specifier the Node lane's bundler leaves alone. */
async function loadFresh() {
	const load = <M>(specifier: string) => import(specifier) as Promise<M>;
	const [core, dev, internal] = await Promise.all([
		load<typeof FreshCore>("fresh"),
		load<typeof FreshDev>("jsr:@fresh/core@^2.2.2/internal-dev"),
		load<typeof FreshInternal>("jsr:@fresh/core@^2.2.2/internal"),
	]);
	return { ...core, ...dev, ...internal };
}

/** What a recorder reads from the context or props it is given. */
interface Seen {
	url: URL;
	state: State;
	route?: string | null;
	params?: Record<string, string>;
	error?: unknown;
	next?: () => Promise<Response>;
	Component?: ComponentType;
}

/** The ids a request ran through, in order. */
function chainOf(state: State): string[] {
	const holder = state as unknown as { recorded?: string[] };
	holder.recorded ??= [];
	return holder.recorded;
}

/** A source file's own route facts: its handler's methods, whether it has one, and its config. */
interface FileFacts {
	methods: string[];
	hasHandler: boolean;
	config: Record<string, boolean> | undefined;
}

function factsOf(source: string): FileFacts {
	const code = source.replace(COMMENT_LINE, "");
	const config: Record<string, boolean> = {};
	for (const key of ["skipInheritedLayouts", "skipAppWrapper"]) {
		if (new RegExp(`\\b${key}\\s*:\\s*true`).test(code)) config[key] = true;
	}
	return {
		methods: [...new Set([...code.matchAll(METHOD_KEY)].map((m) => m[1]))],
		hasHandler: HAS_HANDLER.test(code),
		config: Object.keys(config).length > 0 ? config : undefined,
	};
}

/** The recorders for one app: `Http` is the error class that app's segment steps recognise. */
function recorders(Http: new (status: never, message?: string) => Error & { status: number }) {
	/** `?throw=<file id>&status=<n>` throws there; `?answer=<file id>` answers there. */
	const trap = (id: string, seen: Seen): Response | null => {
		const params = seen.url.searchParams;
		if (params.get("throw") === id) {
			throw new Http(Number(params.get("status") ?? 500) as never, `trap ${id}`);
		}
		if (params.get("answer") === id) return new Response(`answered by ${id}`, { status: 202 });
		return null;
	};

	const route = (id: string, facts: FileFacts) => {
		const handle = (ctx: Seen) => {
			chainOf(ctx.state).push(`handler:${id}`);
			return trap(`handler:${id}`, ctx) ?? { data: { id } };
		};
		const page = (props: Seen & { data: { id: string } }) => {
			chainOf(props.state).push(`page:${id}`);
			(props.state as unknown as { title?: string }).title = id;
			return h("main", {
				"data-route": id,
				"data-pattern": props.route ?? "",
				"data-params": JSON.stringify(props.params ?? {}),
				"data-data": JSON.stringify(props.data),
			});
		};
		const handlers = facts.methods.length > 0
			? { handlers: Object.fromEntries(facts.methods.map((m) => [m, handle])) }
			: facts.hasHandler
			? { handler: handle }
			: {};
		return { default: page, ...handlers, ...(facts.config ? { config: facts.config } : {}) };
	};

	const middleware = (id: string) => ({
		default: (ctx: Seen) => {
			chainOf(ctx.state).push(`mw:${id}`);
			return trap(`mw:${id}`, ctx) ?? ctx.next!();
		},
	});

	const layout = (id: string, facts: FileFacts) => ({
		default: (props: Seen) => {
			chainOf(props.state).push(`layout:${id}`);
			return h("div", { "data-layout": id }, h(props.Component!, null));
		},
		...(facts.config ? { config: facts.config } : {}),
	});

	const app = {
		default: (props: Seen) => {
			chainOf(props.state).push("app");
			const title = (props.state as unknown as { title?: string }).title ?? "";
			return h(
				"html",
				null,
				h("head", null, h("title", null, title)),
				h("body", { "data-chain": chainOf(props.state).join(" ") }, h(props.Component!, null)),
			);
		},
	};

	const error = {
		default: (props: Seen): ComponentChildren => {
			chainOf(props.state).push("error");
			const err = props.error as { status?: number; message?: string } | undefined;
			return h("section", {
				"data-error": String(err instanceof Http ? err.status : 500),
				"data-message": err?.message ?? "",
			});
		},
	};

	return { route, middleware, layout, app, error };
}

// #endregion

// #region Apps

const INFO = {
	remoteAddr: { transport: "tcp" as const, hostname: "127.0.0.1", port: 40000 },
	completed: Promise.resolve(),
};

/** Every file of the routes tree: its id (`/(public)/explore`), key and source facts. */
interface RouteFile {
	id: string;
	key: string;
	facts: FileFacts;
}

async function routeFiles(): Promise<RouteFile[]> {
	const entries = (await readdir(ROUTES_DIR, { recursive: true }))
		.map((rel) => `/${rel.replaceAll("\\", "/")}`)
		.filter((rel) => ROUTE_EXT.test(rel) && !TEST_FILE.test(rel));
	return await Promise.all(entries.map(async (rel) => ({
		id: rel.replace(ROUTE_EXT, ""),
		key: `/routes${rel}`,
		facts: factsOf(await readFile(`${ROUTES_DIR}${rel}`, "utf8")),
	})));
}

/** The last path segment of an id: `_layout`, `_app`, `explore`. */
const baseOf = (id: string) => id.slice(id.lastIndexOf("/") + 1);

async function freshApp(files: RouteFile[]) {
	const {
		App,
		HttpError: FreshHttpError,
		crawlFsItem,
		TEST_FILE_PATTERN,
		ProdBuildCache,
		setBuildCache,
	} = await loadFresh();
	const rec = recorders(FreshHttpError as never);
	const byId = new Map(files.map((f) => [f.id, f]));
	const crawl = await crawlFsItem({
		islandDir: `${ROUTES_DIR}/../(_no-islands)`,
		routeDir: ROUTES_DIR,
		ignore: [TEST_FILE_PATTERN],
	});
	const fsRoutes = [];
	for (const item of crawl.routes) {
		const { lazy: _lazy, ...file } = item;
		const facts = byId.get(item.id)?.facts ?? { methods: [], hasHandler: false, config: undefined };
		if (item.type === "route") {
			const mod = rec.route(item.id, facts);
			fsRoutes.push({ ...file, mod: () => Promise.resolve(mod) });
		} else if (item.type === "middleware") fsRoutes.push({ ...file, mod: rec.middleware(item.id) });
		else if (item.type === "layout") fsRoutes.push({ ...file, mod: rec.layout(item.id, facts) });
		else if (item.type === "app") fsRoutes.push({ ...file, mod: rec.app });
		else if (item.type === "error") fsRoutes.push({ ...file, mod: rec.error });
		else throw new Error(`unexpected route item ${item.type} ${item.id}`);
	}
	const app = new App<State>().fsRoutes();
	setBuildCache(
		app,
		new ProdBuildCache(ROUTES_DIR, {
			version: "rt9-contract",
			clientEntry: "/client.js",
			fsRoutes: fsRoutes as never,
			staticFiles: new Map(),
			islands: new Map(),
			entryAssets: [],
		}),
		"production",
	);
	const handler = app.handler();
	return (req: Request) => handler(req, INFO);
}

async function ownApp(files: RouteFile[]) {
	const rec = recorders(HttpError as never);
	const lazy = <M>(mod: M) => () => Promise.resolve(mod);
	const pick = (name: string) => files.filter((f) => baseOf(f.id) === name);
	const pageFiles: PageFiles = {
		routes: Object.fromEntries(files.map((f) => [f.key, lazy(rec.route(f.id, f.facts))])),
		middlewares: Object.fromEntries(
			pick("_middleware").map((f) => [f.key, lazy(rec.middleware(f.id))]),
		),
		layouts: Object.fromEntries(
			pick("_layout").map((f) => [f.key, lazy(rec.layout(f.id, f.facts))]),
		),
		apps: Object.fromEntries(pick("_app").map((f) => [f.key, lazy(rec.app)])),
		errors: Object.fromEntries(pick("_error").map((f) => [f.key, lazy(rec.error)])),
	};
	const handler = await loadPageApp({
		files: pageFiles,
		env: { assets: { boot: "", entryAssets: [], islands: {} }, basePath: "" },
		use: [],
	});
	return (req: Request) => handler(req, INFO);
}

interface Fixture {
	files: RouteFile[];
	fresh: (req: Request) => Promise<Response>;
	own: (req: Request) => Promise<Response>;
}

let fixture: Promise<Fixture> | null = null;

function loadFixture(): Promise<Fixture> {
	fixture ??= (async () => {
		const files = await routeFiles();
		const [fresh, own] = await Promise.all([freshApp(files), ownApp(files)]);
		return { files, fresh, own };
	})();
	return fixture;
}

// #endregion

// #region Samples

/** A route id's URL segments, groups and a trailing `index` dropped. */
function visible(id: string): string[] {
	const parts = id.slice(1).split("/").filter((p) => !/^\(.+\)$/.test(p));
	if (parts.at(-1) === "index") parts.pop();
	return parts;
}

/** One URL a page file answers, with its dynamic segments filled. */
function pathFor(id: string, value = "prj-abc"): string {
	return "/" +
		visible(id).flatMap((p) => p.startsWith("[...") ? ["a", "b"] : [p.startsWith("[") ? value : p])
			.join("/");
}

/** Every page route file (not under `/api`, not a special file). */
function pageRoutes(files: RouteFile[]): RouteFile[] {
	return files.filter((f) => !f.id.startsWith("/api/") && !baseOf(f.id).startsWith("_"));
}

/** Ask both apps; the answers must match in status, content type, location and body. */
async function both(f: Fixture, method: string, path: string) {
	const url = `http://localhost${path}`;
	const read = async (res: Response) => ({
		status: res.status,
		type: res.headers.get("content-type"),
		location: res.headers.get("location"),
		body: await res.text(),
	});
	const [fresh, own] = await Promise.all([
		f.fresh(new Request(url, { method })).then(read),
		f.own(new Request(url, { method })).then(read),
	]);
	return { fresh, own };
}

// #endregion

// #region Tests

test.denoOnly("page-routing: every page route answers as Fresh answers it, chain and document included", async () => {
	const f = await loadFixture();
	const pages = pageRoutes(f.files);
	assert(pages.length > 100, `expected the whole page tree, found ${pages.length} routes`);
	const mismatches: string[] = [];
	for (const page of pages) {
		const methods = [
			"GET",
			"HEAD",
			...page.facts.methods.filter((m) => m !== "GET" && m !== "HEAD"),
		];
		for (const method of methods) {
			for (const path of [pathFor(page.id), `${pathFor(page.id, "a%20b")}?q=1`]) {
				const { fresh, own } = await both(f, method, path);
				if (JSON.stringify(fresh) !== JSON.stringify(own)) {
					mismatches.push(
						`${method} ${path} (${page.id}):\n  fresh ${JSON.stringify(fresh)}\n  own   ${
							JSON.stringify(own)
						}`,
					);
				}
			}
		}
	}
	assertEquals(mismatches, []);
});

test.denoOnly("page-routing: an error thrown at any depth is answered by the nearest _error, as Fresh answers it", async () => {
	const f = await loadFixture();
	const mismatches: string[] = [];
	let probes = 0;
	for (const page of pageRoutes(f.files)) {
		const dirs = page.id.split("/").slice(0, -1);
		const middlewares = dirs.map((_, i) => `${dirs.slice(0, i + 1).join("/")}/_middleware`)
			.filter((id) => f.files.some((file) => file.id === id));
		for (const at of [...middlewares.map((id) => `mw:${id}`), `handler:${page.id}`]) {
			if (at.startsWith("handler:") && !page.facts.hasHandler) continue;
			for (const [trap, status] of [["throw", "404"], ["throw", "500"], ["answer", ""]]) {
				const path = `${pathFor(page.id)}?${trap}=${encodeURIComponent(at)}&status=${status}`;
				probes++;
				const { fresh, own } = await both(f, "GET", path);
				if (JSON.stringify(fresh) !== JSON.stringify(own)) {
					mismatches.push(
						`${path}:\n  fresh ${JSON.stringify(fresh)}\n  own   ${JSON.stringify(own)}`,
					);
				}
			}
		}
	}
	assertEquals(mismatches, []);
	assert(probes > 300, `expected traps at every depth, ran ${probes}`);
});

test.denoOnly("page-routing: a path no route answers, and a method a page lacks, answer as Fresh answers them", async () => {
	const f = await loadFixture();
	const probes: [string, string][] = [
		["GET", "/no/such/page/anywhere"],
		["GET", "/%E2%9C%93/x/y/z/w"],
		["HEAD", "/no-such-page"],
		["POST", "/no-such-page"],
		["GET", "//explore"],
	];
	for (const page of pageRoutes(f.files).slice(0, 60)) {
		const missing = ["DELETE", "PUT", "PATCH", "POST"].find((m) => !page.facts.methods.includes(m));
		if (missing !== undefined && page.facts.methods.length > 0) {
			probes.push([missing, pathFor(page.id)]);
		}
	}
	for (const [method, path] of probes) {
		const { fresh, own } = await both(f, method, path);
		assertEquals(own, fresh, `${method} ${path}`);
	}
});

test.denoOnly("page-routing: the chain runs root to leaf, the page renders before _app reads its state", async () => {
	const f = await loadFixture();
	const deep = pageRoutes(f.files).find((p) =>
		p.id.startsWith("/(dashboard)/projects/[projectSlug]/[channelId]/")
	);
	assert(deep !== undefined, "no route under /projects/[projectSlug]/[channelId]");
	const res = await f.own(new Request(`http://localhost${pathFor(deep.id)}`));
	const html = await res.text();
	const chain = html.match(/data-chain="([^"]*)"/)?.[1].split(" ") ?? [];
	const mw = chain.filter((c) => c.startsWith("mw:"));
	assertEquals(mw, [
		"mw:/_middleware",
		"mw:/(dashboard)/_middleware",
		"mw:/(dashboard)/projects/[projectSlug]/_middleware",
		"mw:/(dashboard)/projects/[projectSlug]/[channelId]/_middleware",
	]);
	const at = (id: string) => chain.indexOf(id);
	assert(at(`page:${deep.id}`) > at(mw.at(-1)!), "the page rendered before its middlewares ran");
	assert(at("app") > at(`page:${deep.id}`), "_app rendered before the page");
	assert(html.includes(`<title>${deep.id}</title>`), "_app did not read the state the page wrote");
	assert(
		html.indexOf('data-layout="/(dashboard)/_layout"') <
			html.indexOf('data-layout="/(dashboard)/projects/[projectSlug]/[channelId]/_layout"'),
		"layouts are not nested outermost first",
	);
});

test.denoOnly("page-routing: a route's skipInheritedLayouts drops every layout above it, as in Fresh", async () => {
	const f = await loadFixture();
	const skipping = pageRoutes(f.files).filter((p) => p.facts.config?.skipInheritedLayouts);
	assert(skipping.length > 0, "no route skips its inherited layouts");
	for (const page of skipping) {
		const { fresh, own } = await both(f, "GET", pathFor(page.id));
		assertEquals(own, fresh);
		assert(!own.body.includes("data-layout="), `${page.id} rendered an inherited layout`);
	}
});

// #endregion
