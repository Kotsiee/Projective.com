/**
 * The page app runs every route of the `routes/` tree in one fixed order (Decision #756 (C)(3),
 * RT9). Every route, middleware, layout, `_app` and `_error` file is swapped for a recorder, and
 * the document each request gets back records the chain it ran.
 *
 * Two things are checked:
 *
 * - **The order, against Fresh's own answers.** `page-routing.fixture.json` holds a small routes
 *   tree and what Fresh 2.3.3's router answered for it, request by request: status, content type,
 *   location and body. RT10 recorded it on the day Fresh left the repo. The page app must give the
 *   same answers byte for byte. The tree covers every ordering trap: middlewares root to leaf
 *   through route groups; the page rendered before `_app`'s second pass, which reads what the page
 *   wrote to `ctx.state`; layouts nested outermost first; `skipInheritedLayouts` and
 *   `skipAppWrapper`; an error thrown or an answer given at any depth, with the layouts in force at
 *   the nearest `_error`; and a path no route answers.
 * - **The real tree.** Every page file answers the URL its name says, behind the middlewares and
 *   layouts its directories hold. The expectation is computed here from the file names, without the
 *   route table.
 */

import { assert, assertEquals } from "@std/assert";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { type ComponentChildren, type ComponentType, h } from "preact";
import { HttpError } from "@projective/render";
import type { State } from "@web/utils/state.ts";
import { loadPageApp, type PageFiles } from "@features/http/core/page-app.ts";
import { test } from "@projective/testing";
import recorded from "./page-routing.fixture.json" with { type: "json" };

// #region Recorders

const ROUTES_DIR = fileURLToPath(new URL("../../../routes", import.meta.url));
const ROUTE_EXT = /\.(?:tsx?|jsx?)$/;
const METHOD_KEY = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b\s*[:(]/g;
const HAS_HANDLER = /export\s+(?:const|let)\s+handlers?\b/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*).*$/gm;
/** The route table's test-file rule. */
const TEST_FILE = /[._]test\.(?:[tj]sx?|[mc][tj]s)$/;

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
	config?: Record<string, boolean>;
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

/** `?throw=<file id>&status=<n>` throws there; `?answer=<file id>` answers there. */
function trap(id: string, seen: Seen): Response | null {
	const params = seen.url.searchParams;
	if (params.get("throw") === id) {
		throw new HttpError(Number(params.get("status") ?? 500) as never, `trap ${id}`);
	}
	if (params.get("answer") === id) return new Response(`answered by ${id}`, { status: 202 });
	return null;
}

function routeRecorder(id: string, facts: FileFacts) {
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
}

const middlewareRecorder = (id: string) => ({
	default: (ctx: Seen) => {
		chainOf(ctx.state).push(`mw:${id}`);
		return trap(`mw:${id}`, ctx) ?? ctx.next!();
	},
});

const layoutRecorder = (id: string, facts: FileFacts) => ({
	default: (props: Seen) => {
		chainOf(props.state).push(`layout:${id}`);
		return h("div", { "data-layout": id }, h(props.Component!, null));
	},
	...(facts.config ? { config: facts.config } : {}),
});

const appRecorder = {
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

const errorRecorder = {
	default: (props: Seen): ComponentChildren => {
		chainOf(props.state).push("error");
		const err = props.error as { status?: number; message?: string } | undefined;
		return h("section", {
			"data-error": String(err instanceof HttpError ? err.status : 500),
			"data-message": err?.message ?? "",
		});
	},
};

// #endregion

// #region Apps

const INFO = {
	remoteAddr: { transport: "tcp" as const, hostname: "127.0.0.1", port: 40000 },
	completed: Promise.resolve(),
};

/** One file of a routes tree: its id (`/(public)/explore`) and source facts. */
interface RouteFile {
	id: string;
	facts: FileFacts;
}

/** The last path segment of an id: `_layout`, `_app`, `explore`. */
const baseOf = (id: string) => id.slice(id.lastIndexOf("/") + 1);

/** The page app over a tree of recorders. */
async function appOver(files: RouteFile[]): Promise<(req: Request) => Promise<Response>> {
	const named = <M>(name: string, make: (file: RouteFile) => M) =>
		Object.fromEntries(
			files.filter((f) => baseOf(f.id) === name)
				.map((f) => [`/routes${f.id}.tsx`, () => Promise.resolve(make(f))]),
		);
	const pageFiles: PageFiles = {
		routes: Object.fromEntries(
			files.map((f) => [
				`/routes${f.id}.tsx`,
				() => Promise.resolve(routeRecorder(f.id, f.facts)),
			]),
		),
		middlewares: named("_middleware", (f) => middlewareRecorder(f.id)),
		layouts: named("_layout", (f) => layoutRecorder(f.id, f.facts)),
		apps: named("_app", () => appRecorder),
		errors: named("_error", () => errorRecorder),
	};
	const handler = await loadPageApp({
		files: pageFiles,
		env: { assets: { boot: "", entryAssets: [], islands: {} }, basePath: "" },
		use: [],
	});
	return (req) => handler(req, INFO);
}

async function realTree(): Promise<RouteFile[]> {
	const entries = (await readdir(ROUTES_DIR, { recursive: true }))
		.map((rel) => `/${rel.replaceAll("\\", "/")}`)
		.filter((rel) => ROUTE_EXT.test(rel) && !TEST_FILE.test(rel));
	return await Promise.all(entries.map(async (rel) => ({
		id: rel.replace(ROUTE_EXT, ""),
		facts: factsOf(await readFile(`${ROUTES_DIR}${rel}`, "utf8")),
	})));
}

interface Fixture {
	files: RouteFile[];
	byId: Map<string, RouteFile>;
	serve: (req: Request) => Promise<Response>;
}

let real: Promise<Fixture> | null = null;

function loadReal(): Promise<Fixture> {
	real ??= (async () => {
		const files = await realTree();
		return { files, byId: new Map(files.map((f) => [f.id, f])), serve: await appOver(files) };
	})();
	return real;
}

// #endregion

// #region Expectations

/** A route id's URL segments, groups and a trailing `index` dropped. */
function visible(id: string): string[] {
	const parts = id.slice(1).split("/").filter((p) => !/^\(.+\)$/.test(p));
	if (parts.at(-1) === "index") parts.pop();
	return parts;
}

/** One URL a page file answers, with its dynamic segments filled. */
function pathFor(id: string): string {
	return "/" +
		visible(id).flatMap((p) =>
			p.startsWith("[...") ? ["a", "b"] : [p.startsWith("[") ? "prj-abc" : p]
		).join("/");
}

/** The pattern a route id reports as `ctx.route`. */
function patternOf(id: string): string {
	return "/" +
		visible(id).map((p) =>
			p.startsWith("[...") ? `:${p.slice(4, -1)}*` : p.startsWith("[") ? `:${p.slice(1, -1)}` : p
		).join("/");
}

/** Every page route file (not under `/api`, not a special file). */
function pageRoutes(files: RouteFile[]): RouteFile[] {
	return files.filter((f) => !f.id.startsWith("/api/") && !baseOf(f.id).startsWith("_"));
}

/** The special files named `name` from the routes root down to a route's own directory. */
function above(f: Fixture, id: string, name: string): RouteFile[] {
	const dirs = id.slice(1).split("/").slice(0, -1);
	return ["", ...dirs.map((_, i) => `/${dirs.slice(0, i + 1).join("/")}`)]
		.map((dir) => f.byId.get(`${dir}/${name}`))
		.filter((file) => file !== undefined);
}

/** The layouts a page renders in, outermost first: those above it, from the last that skips the rest. */
function layoutsOf(f: Fixture, page: RouteFile): string[] {
	if (page.facts.config?.skipInheritedLayouts) return [];
	let layouts: string[] = [];
	for (const layout of above(f, page.id, "_layout")) {
		layouts = layout.facts.config?.skipInheritedLayouts ? [layout.id] : [...layouts, layout.id];
	}
	return layouts;
}

// #endregion

// #region Tests

test("page-routing: the page app answers the recorded tree as Fresh answered it, byte for byte", async () => {
	const files = Object.entries(recorded.files as Record<string, FileFacts>)
		.map(([id, facts]) => ({ id, facts }));
	const serve = await appOver(files);
	assert(recorded.answers.length > 100, "the recording lost its answers");
	const mismatches: string[] = [];
	for (const { method, path, ...want } of recorded.answers) {
		const res = await serve(new Request(`http://localhost${path}`, { method }));
		const got = {
			status: res.status,
			type: res.headers.get("content-type"),
			location: res.headers.get("location"),
			body: await res.text(),
		};
		if (JSON.stringify(got) !== JSON.stringify(want)) {
			mismatches.push(
				`${method} ${path}:\n  recorded ${JSON.stringify(want)}\n  got      ${JSON.stringify(got)}`,
			);
		}
	}
	assertEquals(mismatches, []);
});

test("page-routing: every page file answers its URL, behind its directories' middlewares and layouts", async () => {
	const f = await loadReal();
	const pages = pageRoutes(f.files);
	assert(pages.length > 100, `expected the whole page tree, found ${pages.length} routes`);
	const mismatches: string[] = [];
	for (const page of pages) {
		const res = await f.serve(new Request(`http://localhost${pathFor(page.id)}`));
		const html = await res.text();
		const { methods, hasHandler, config } = page.facts;
		const handled = methods.length > 0 ? methods.includes("GET") : hasHandler;
		const layouts = layoutsOf(f, page);
		const chain = [
			...above(f, page.id, "_middleware").map((m) => `mw:${m.id}`),
			...(handled ? [`handler:${page.id}`] : []),
			...layouts.map((id) => `layout:${id}`),
			`page:${page.id}`,
			"app",
		];
		const got = {
			status: res.status,
			route: html.match(/data-route="([^"]*)"/)?.[1],
			pattern: html.match(/data-pattern="([^"]*)"/)?.[1],
			title: html.match(/<title>([^<]*)</)?.[1],
			chain: html.match(/data-chain="([^"]*)"/)?.[1],
			layouts: [...html.matchAll(/data-layout="([^"]*)"/g)].map((m) => m[1]),
		};
		const want = {
			status: 200,
			route: page.id,
			pattern: patternOf(page.id),
			title: page.id,
			chain: chain.join(" "),
			layouts,
		};
		if (config?.skipAppWrapper) continue;
		if (JSON.stringify(got) !== JSON.stringify(want)) {
			mismatches.push(
				`GET ${pathFor(page.id)} (${page.id}):\n  want ${JSON.stringify(want)}\n  got  ${
					JSON.stringify(got)
				}`,
			);
		}
	}
	assertEquals(mismatches, []);
	assert(
		pages.some((p) => p.facts.config?.skipInheritedLayouts),
		"no route skips its inherited layouts: the case above went unchecked",
	);
});

// #endregion
