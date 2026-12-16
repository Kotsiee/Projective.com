import { assert, assertEquals } from "@std/assert";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { HttpError } from "@projective/render";
import type { Layer } from "@projective/render/render";
import { trailingSlashes } from "@projective/render/middlewares";
import type { State } from "@web/utils/state.ts";
import { apiMount } from "@features/http/core/api-mount.ts";
import { type ApiRouteFiles, loadApiApp } from "@features/http/core/hono-app.ts";
import { loadPageApp } from "@features/http/core/page-app.ts";
import type { MiddlewareModule } from "@features/http/core/route-table.ts";
import { test } from "@projective/testing";

/**
 * The `/api` routing contract (RT5, Decision #756 (C)(2)): every file under `routes/api` answers
 * the URLs its name says, with the pattern, params and `_middleware.ts` chain its place in the tree
 * says. The app is `server.ts`'s: the API app mounted in front of the page app, its table built
 * from a walk of the real `routes/` tree.
 *
 * The expected answers are computed here from the file names alone, without the route table, so the
 * test catches a table that routes a file anywhere else: to a shadowing file, under another
 * pattern, with other params or a shorter chain. Fresh's own router answered the same samples
 * alike when it left the repo (Decision #766).
 *
 * Every module is replaced by a recorder, so the test needs no database and evaluates no route code:
 * a route answers which file it is, the pattern and params it was handed and the middleware that ran
 * before it; a middleware adds its own name to that list; the error route answers its status. The
 * recorder keeps each file's real method set (read from its source), so a method a file has no handler
 * for is asked too.
 */

// #region Recorders

const ROUTES_DIR = fileURLToPath(new URL("../../../routes", import.meta.url));
const METHOD_KEY = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b\s*[:(]/g;
const ROUTE_EXT = /\.(?:tsx?|jsx?)$/;
const TEST_FILE = /[._]test\.(?:[tj]sx?|[mc][tj]s)$/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*).*$/gm;

interface RecorderContext {
	route: string | null;
	params: Record<string, string>;
	state: State;
	error?: unknown;
	next: () => Promise<Response>;
}

/** The middleware names a request passed, kept on its state. */
function chainOf(state: State): string[] {
	const holder = state as unknown as { recorded?: string[] };
	holder.recorded ??= [];
	return holder.recorded;
}

/** A route's recorder: one function for all methods, or the file's own method keys. */
function routeRecorder(id: string, methods: readonly string[]): Record<string, unknown> {
	const answer = (ctx: RecorderContext) =>
		Response.json({
			file: id,
			route: ctx.route,
			params: { ...ctx.params },
			chain: chainOf(ctx.state),
		}, { headers: { "x-file": id } });
	if (methods.length === 0) return { handler: answer };
	return { handlers: Object.fromEntries(methods.map((m) => [m, answer])) };
}

/** A middleware's recorder. */
function middlewareRecorder(id: string): MiddlewareModule {
	return {
		default: (ctx: RecorderContext) => {
			chainOf(ctx.state).push(id);
			return ctx.next();
		},
	};
}

/** The error route's recorder: the status it would answer, after which middleware. */
const errorRecorder = {
	handler: (ctx: RecorderContext) => {
		const status = ctx.error instanceof HttpError ? ctx.error.status : 500;
		return Response.json({ error: status, chain: chainOf(ctx.state) }, { status });
	},
};

/** The methods a route file's handler object names, in source order, deduplicated. */
function methodsIn(source: string): string[] {
	const code = source.replace(COMMENT_LINE, "");
	return [...new Set([...code.matchAll(METHOD_KEY)].map((m) => m[1]))];
}

// #endregion

// #region App

interface Fixture {
	/** Route id → its recorder's method set (empty: one function for every method). */
	methods: Map<string, string[]>;
	/** Every `_middleware` file's directory (`""` for the root). */
	middlewareDirs: Set<string>;
	serve: (path: string, method: string) => Promise<Response>;
}

async function buildFixture(): Promise<Fixture> {
	const entries = (await readdir(ROUTES_DIR, { recursive: true }))
		.map((rel) => `/${rel.replaceAll("\\", "/")}`)
		.filter((rel) => ROUTE_EXT.test(rel) && !TEST_FILE.test(rel));

	const routes: ApiRouteFiles["routes"] = {};
	const middlewares: ApiRouteFiles["middlewares"] = {};
	const methods = new Map<string, string[]>();
	const middlewareDirs = new Set<string>();
	for (const rel of entries) {
		const id = rel.replace(ROUTE_EXT, "");
		const key = `/routes${rel}`;
		if (id === "/_middleware" || (id.startsWith("/api/") && id.endsWith("/_middleware"))) {
			const recorder = middlewareRecorder(id);
			middlewares[key] = () => Promise.resolve(recorder);
			middlewareDirs.add(id.slice(0, -"/_middleware".length));
		} else if (id.startsWith("/api/")) {
			const source = await readFile(`${ROUTES_DIR}${rel}`, "utf8");
			methods.set(id, methodsIn(source));
			routes[key] = () => Promise.resolve(routeRecorder(id, methods.get(id)!));
		}
	}

	const handler = await loadPageApp({
		files: {
			routes: {},
			middlewares: {
				"/routes/_middleware.ts": () => Promise.resolve(middlewareRecorder("/_middleware")),
			},
			layouts: {},
			apps: {},
			errors: { "/routes/_error.ts": () => Promise.resolve(errorRecorder) },
		},
		env: { assets: { boot: "", entryAssets: [], islands: {} }, basePath: "" },
		use: [
			trailingSlashes<State>("never") as Layer<State>,
			apiMount({ load: () => loadApiApp({ routes, middlewares }) }) as Layer<State>,
		],
	});
	return {
		methods,
		middlewareDirs,
		serve: (path, method) => handler(new Request(`http://localhost${path}`, { method })),
	};
}

let fixture: Promise<Fixture> | null = null;
const loadFixture = () => fixture ??= buildFixture();

// #endregion

// #region Samples

interface Sample {
	method: string;
	path: string;
	params: Record<string, string>;
}

/** Each sample's value for a `[param]`, as it is written in the URL and as the handler reads it. */
const PARAM_VALUES = [["sample", "sample"], ["a%20b", "a b"], ["prj-abc.d_9~", "prj-abc.d_9~"]];
/** Each sample's segments for a `[...rest]`, and the one value they bind (`%2F` stays encoded). */
const CATCH_ALL_VALUES: [string[], string][] = [
	[["one"], "one"],
	[["a%20b", "c%2Fd"], "a b/c%2Fd"],
	[[], ""],
];

/** The visible segments of a route id, read here independently of the route table. */
function visible(id: string): string[] {
	const parts = id.slice(1).split("/").filter((p) => !/^\(.+\)$/.test(p));
	if (parts.at(-1) === "index") parts.pop();
	return parts;
}

/** The pattern a route id reports as `ctx.route`. */
function patternOf(id: string): string {
	return "/" +
		visible(id).map((p) =>
			p.startsWith("[...") ? `:${p.slice(4, -1)}*` : p.startsWith("[") ? `:${p.slice(1, -1)}` : p
		).join("/");
}

/** The `_middleware` files from the routes root down to a route's own directory. */
function expectedChain(f: Fixture, id: string): string[] {
	const dirs = id.slice(1).split("/").slice(0, -1);
	return ["", ...dirs.map((_, i) => `/${dirs.slice(0, i + 1).join("/")}`)]
		.filter((dir) => f.middlewareDirs.has(dir))
		.map((dir) => `${dir}/_middleware`);
}

/**
 * Three URLs one route file answers: plain, percent-encoded with a query, and a third shape. A HEAD
 * answer has no body to read back, so HEAD is asked in a test of its own.
 */
function samplesFor(id: string, methods: readonly string[]): Sample[] {
	const parts = visible(id);
	const all = methods.length === 0
		? ["GET", "POST", "DELETE"]
		: methods.filter((method) => method !== "HEAD");
	const isStatic = parts.every((p) => !p.startsWith("["));
	return [0, 1, 2].map((i) => {
		const params: Record<string, string> = {};
		const path = parts.flatMap((p, j) => {
			if (p.startsWith("[...")) {
				const [written, bound] = CATCH_ALL_VALUES[i];
				params[p.slice(4, -1)] = bound;
				return written;
			}
			if (!p.startsWith("[")) return [p];
			const [written, bound] = i === 1 && j % 2 === 0 ? ["%E2%9C%93", "✓"] : PARAM_VALUES[i];
			params[p.slice(1, -1)] = bound;
			return [written];
		}).join("/");
		const shaped = i === 1
			? `/${path}?q=1&r=%2F`
			: i === 2 && isStatic
			? `//${path.replaceAll("/", "//")}`
			: `/${path}`;
		return { method: all[i % all.length], path: shaped, params };
	});
}

/** A method this file has no handler for, when it names its methods. */
function missingMethod(methods: readonly string[]): string | null {
	if (methods.length === 0) return null;
	return ["DELETE", "PUT", "PATCH", "POST", "GET", "OPTIONS"].find((m) => !methods.includes(m)) ??
		null;
}

// #endregion

// #region Tests

test("api-routing: three sample URLs per /api file reach that file, with its pattern, params and chain", async () => {
	const f = await loadFixture();
	assert(f.methods.size > 400, `expected the whole /api tree, found ${f.methods.size} files`);
	const mismatches: string[] = [];
	for (const [id, methods] of f.methods) {
		const want = { file: id, route: patternOf(id), chain: expectedChain(f, id) };
		for (const sample of samplesFor(id, methods)) {
			const res = await f.serve(sample.path, sample.method);
			const got = await res.json();
			const expected = { ...want, params: sample.params };
			try {
				assertEquals([res.status, got], [200, expected]);
			} catch {
				mismatches.push(
					`${sample.method} ${sample.path}: ${res.status} ${JSON.stringify(got)}, not ${
						JSON.stringify(expected)
					}`,
				);
			}
		}
	}
	assertEquals(mismatches, []);
});

test("api-routing: HEAD answers as GET without a body; a method a file lacks is a 404 after its chain", async () => {
	const f = await loadFixture();
	const mismatches: string[] = [];
	let refused = 0;
	for (const [id, methods] of f.methods) {
		const [plain] = samplesFor(id, methods);
		const readable = methods.length === 0 || methods.includes("GET") || methods.includes("HEAD");
		const head = await f.serve(plain.path, "HEAD");
		const headBody = await head.text();
		if (
			head.status !== (readable ? 200 : 404) || headBody !== "" ||
			head.headers.get("x-file") !== (readable ? id : null)
		) {
			mismatches.push(`HEAD ${plain.path}: ${head.status} "${headBody}"`);
		}
		const missing = missingMethod(methods);
		if (missing === null) continue;
		const res = await f.serve(plain.path, missing);
		const got = JSON.stringify(await res.json());
		const want = JSON.stringify({ error: 404, chain: expectedChain(f, id) });
		if (res.status !== 404 || got !== want) {
			mismatches.push(`${missing} ${plain.path}: ${res.status} ${got}, not 404 ${want}`);
		} else refused++;
	}
	assertEquals(mismatches, []);
	assert(refused > 0, "no file was asked for a method it lacks");
});

test("api-routing: a path no /api file answers is the page app's 404, after the root middleware alone", async () => {
	const f = await loadFixture();
	const paths = [
		"/api",
		"/api/does-not-exist",
		"/api/help/nope/deeper/still",
		"/apix",
		"/api/projects/x/y/z/w/v",
		"/api/%E2%9C%93",
	];
	for (const path of paths) {
		for (const method of ["GET", "POST"]) {
			const res = await f.serve(path, method);
			assertEquals(res.status, 404, `${method} ${path}`);
			assertEquals(await res.json(), { error: 404, chain: ["/_middleware"] }, `${method} ${path}`);
		}
	}
});

test("api-routing: a trailing slash is redirected away before the API app sees it", async () => {
	const f = await loadFixture();
	for (
		const [path, to] of [["/api/", "/api"], ["/api//", "/api"], [
			"/api/registry/?q=1",
			"/api/registry?q=1",
		]]
	) {
		const res = await f.serve(path, "GET");
		assertEquals([res.status, res.headers.get("location")], [302, to], path);
	}
});

// #endregion
