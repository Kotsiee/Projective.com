import { assert, assertEquals } from "@std/assert";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { App, HttpError, trailingSlashes } from "fresh";
import { crawlFsItem, TEST_FILE_PATTERN } from "jsr:@fresh/core@^2.2.2/internal-dev";
import { ProdBuildCache, setBuildCache } from "jsr:@fresh/core@^2.2.2/internal";
import type { State } from "@web/utils/state.ts";
import { honoApiMount } from "@features/http/core/fresh-mount.ts";
import { type ApiRouteFiles, loadApiApp } from "@features/http/core/hono-app.ts";
import type { MiddlewareModule } from "@features/http/core/route-table.ts";
import { test } from "@projective/testing";

/**
 * RT5's routing contract: every file under `routes/api` answers the same sample URLs whichever router
 * dispatches it. Fresh's side is Fresh itself, not a model of it: its own crawler reads the real
 * `routes/` tree and its own router serves it from a build snapshot, exactly as the built app does.
 * Hono's side is the same app with the mount in front (`main.ts`'s order), every `/api` prefix
 * switched over, its table built from its own walk of the same files.
 *
 * Every module is replaced by a recorder, so the test needs no database and evaluates no route code:
 * a route answers which file it is, the pattern and params it was handed and the middleware that ran
 * before it; a middleware adds its own name to that list; the error route answers its status. The
 * recorder keeps each file's real method set (read from its source), so a method a file has no handler
 * for is compared too.
 */

// #region Recorders

const ROUTES_DIR = fileURLToPath(new URL("../../../routes", import.meta.url));
const METHOD_KEY = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b\s*[:(]/g;
const ROUTE_EXT = /\.(?:tsx?|jsx?)$/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*).*$/gm;
/** Which file answered, and which router handed it the context (Fresh's has `render`; the adapter's does not). */
const FILE_HEADER = "x-rt5-file";
const VIA_HEADER = "x-rt5-via";

interface RecorderContext {
	url: URL;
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
		}, { headers: { [FILE_HEADER]: id, [VIA_HEADER]: "render" in ctx ? "fresh" : "hono" } });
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

// #region Apps

interface Fixture {
	/** Route id → its recorder's method set (empty: one function for every method). */
	methods: Map<string, string[]>;
	fresh: (req: Request) => Promise<Response>;
	hono: (req: Request) => Promise<Response>;
}

const INFO = {
	remoteAddr: { transport: "tcp" as const, hostname: "127.0.0.1", port: 40000 },
	completed: Promise.resolve(),
};

/** Fresh's own crawl of `routes/`, turned into the snapshot a production build serves. */
async function freshApp(mount: boolean, files: ApiRouteFiles, methods: Map<string, string[]>) {
	const crawl = await crawlFsItem({
		islandDir: `${ROUTES_DIR}/../(_no-islands)`,
		routeDir: ROUTES_DIR,
		ignore: [TEST_FILE_PATTERN],
	});
	const fsRoutes = [];
	for (const item of crawl.routes) {
		const { lazy: _lazy, ...file } = item;
		if (item.type === "route") {
			const recorder = routeRecorder(item.id, methods.get(item.id) ?? []);
			fsRoutes.push({ ...file, mod: () => Promise.resolve(recorder) });
		} else if (item.type === "middleware") {
			fsRoutes.push({ ...file, mod: middlewareRecorder(item.id) });
		} else if (item.type === "error") {
			fsRoutes.push({ ...file, mod: errorRecorder });
		}
	}

	const app = new App<State>().use(trailingSlashes("never"));
	if (mount) {
		app.use(
			honoApiMount({ load: () => loadApiApp(files), prefixes: ["/api/"], development: false }),
		);
	}
	app.fsRoutes();
	setBuildCache(
		app,
		new ProdBuildCache(ROUTES_DIR, {
			version: "rt5-contract",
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

/** The Hono side's own view of the files, as `api-route-files.ts`'s globs select them. */
async function honoFiles(): Promise<{ files: ApiRouteFiles; methods: Map<string, string[]> }> {
	const entries = (await readdir(ROUTES_DIR, { recursive: true }))
		.map((rel) => `/${rel.replaceAll("\\", "/")}`)
		.filter((rel) => ROUTE_EXT.test(rel) && !TEST_FILE_PATTERN.test(rel));

	const routes: ApiRouteFiles["routes"] = {};
	const middlewares: ApiRouteFiles["middlewares"] = {};
	const methods = new Map<string, string[]>();
	for (const rel of entries) {
		const id = rel.replace(ROUTE_EXT, "");
		const key = `/routes${rel}`;
		if (id === "/_middleware" || (id.startsWith("/api/") && id.endsWith("/_middleware"))) {
			const recorder = middlewareRecorder(id);
			middlewares[key] = () => Promise.resolve(recorder);
		} else if (id.startsWith("/api/")) {
			const source = await readFile(`${ROUTES_DIR}${rel}`, "utf8");
			methods.set(id, methodsIn(source));
			routes[key] = () => Promise.resolve(routeRecorder(id, methods.get(id)!));
		}
	}
	return { files: { routes, middlewares }, methods };
}

let fixture: Promise<Fixture> | null = null;

function loadFixture(): Promise<Fixture> {
	fixture ??= (async () => {
		const { files, methods } = await honoFiles();
		const [fresh, hono] = await Promise.all([
			freshApp(false, files, methods),
			freshApp(true, files, methods),
		]);
		return { methods, fresh, hono };
	})();
	return fixture;
}

// #endregion

// #region Samples

interface Sample {
	method: string;
	path: string;
}

const PARAM_VALUES = ["sample", "a%20b", "prj-abc.d_9~"];
const CATCH_ALL_VALUES = [["one"], ["a%20b", "c%2Fd"], []];

/** The visible segments of a route id, read here independently of the route table. */
function visible(id: string): string[] {
	const parts = id.slice(1).split("/").filter((p) => !/^\(.+\)$/.test(p));
	if (parts.at(-1) === "index") parts.pop();
	return parts;
}

/** Three URLs one route file answers: plain, percent-encoded with a query, and a third shape. */
function samplesFor(id: string, methods: readonly string[]): Sample[] {
	const parts = visible(id);
	const all = methods.length === 0 ? ["GET", "POST", "DELETE"] : methods;
	const pick = (i: number) => {
		const method = all[i % all.length];
		return i === 2 && method === "GET" ? "HEAD" : method;
	};
	const isStatic = parts.every((p) => !p.startsWith("["));
	return [0, 1, 2].map((i) => {
		const path = parts.flatMap((p, j) => {
			if (p.startsWith("[...")) return CATCH_ALL_VALUES[i];
			if (p.startsWith("[")) return [i === 1 && j % 2 === 0 ? "%E2%9C%93" : PARAM_VALUES[i]];
			return [p];
		}).join("/");
		const shaped = i === 1
			? `/${path}?q=1&r=%2F`
			: i === 2 && isStatic
			? `//${path.replaceAll("/", "//")}`
			: `/${path}`;
		return { method: pick(i), path: shaped };
	});
}

/** A method this file has no handler for, when it names its methods. */
function missingMethod(methods: readonly string[]): string | null {
	if (methods.length === 0) return null;
	return ["DELETE", "PUT", "PATCH", "POST", "GET", "OPTIONS"].find((m) => !methods.includes(m)) ??
		null;
}

/** Ask both apps the same thing; the answers must match field for field, but for who served it. */
async function both(f: Fixture, sample: Sample) {
	const url = `http://localhost${sample.path}`;
	const [a, b] = await Promise.all([
		f.fresh(new Request(url, { method: sample.method })),
		f.hono(new Request(url, { method: sample.method })),
	]);
	const read = async (res: Response) => ({
		status: res.status,
		location: res.headers.get("location"),
		file: res.headers.get(FILE_HEADER),
		via: res.headers.get(VIA_HEADER),
		body: sample.method === "HEAD" ? await res.text() : await res.json().catch(() => null),
	});
	return { fresh: await read(a), hono: await read(b) };
}

// #endregion

// #region Tests

test("api-routing: three sample URLs per /api file reach the same file, pattern, params and chain", async () => {
	const f = await loadFixture();
	assert(f.methods.size > 400, `expected the whole /api tree, found ${f.methods.size} files`);
	const mismatches: string[] = [];
	let viaHono = 0;
	let samples = 0;
	for (const [id, methods] of f.methods) {
		for (const sample of samplesFor(id, methods)) {
			samples++;
			const { fresh, hono } = await both(f, sample);
			const where = `${sample.method} ${sample.path}`;
			if (
				fresh.status !== hono.status || JSON.stringify(fresh.body) !== JSON.stringify(hono.body)
			) {
				mismatches.push(`${where}: fresh ${JSON.stringify(fresh)} hono ${JSON.stringify(hono)}`);
			}
			if (fresh.file !== id || hono.file !== id) {
				mismatches.push(
					`${where}: reached ${fresh.file} (fresh) and ${hono.file} (hono), not ${id}`,
				);
			}
			if (fresh.via !== "fresh") {
				mismatches.push(`${where}: the Fresh app answered via ${fresh.via}`);
			}
			if (hono.via === "hono") viaHono++;
			else mismatches.push(`${where}: the mounted app answered via ${hono.via}`);
		}
	}
	assertEquals(mismatches, []);
	assertEquals(viaHono, samples);
});

test("api-routing: HEAD, and a method a file has no handler for, answer as Fresh answers", async () => {
	const f = await loadFixture();
	const mismatches: string[] = [];
	let refused = 0;
	for (const [id, methods] of f.methods) {
		const [plain] = samplesFor(id, methods);
		const probes = [{ ...plain, method: "HEAD" }];
		const missing = missingMethod(methods);
		if (missing !== null) probes.push({ ...plain, method: missing });
		for (const probe of probes) {
			const { fresh, hono } = await both(f, probe);
			const same = fresh.status === hono.status && fresh.file === hono.file &&
				JSON.stringify(fresh.body) === JSON.stringify(hono.body);
			if (!same) {
				mismatches.push(
					`${probe.method} ${probe.path}: fresh ${JSON.stringify(fresh)} hono ${
						JSON.stringify(hono)
					}`,
				);
			}
			if (probe.method === missing && hono.status === 404) refused++;
		}
	}
	assertEquals(mismatches, []);
	assert(refused > 0, "no file was asked for a method it lacks");
});

test("api-routing: paths no /api file answers fall through to the same answer", async () => {
	const f = await loadFixture();
	const paths = [
		"/api",
		"/api/",
		"/api/does-not-exist",
		"/api/help/nope/deeper/still",
		"/apix",
		"/api//",
		"/api/projects/x/y/z/w/v",
		"/api/registry/",
		"/api/%E2%9C%93",
	];
	for (const path of paths) {
		for (const method of ["GET", "POST", "HEAD"]) {
			const { fresh, hono } = await both(f, { method, path });
			assertEquals(hono, fresh, `${method} ${path}`);
		}
	}
});

// #endregion
