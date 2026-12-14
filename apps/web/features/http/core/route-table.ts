/**
 * The file route table: which file under `routes/` answers which URL, in which order, behind which
 * `_middleware.ts` files — read from the file names alone, by the rules Fresh 2's file router uses,
 * so a request reaches the same handler file whichever router dispatches it (Decision #756 (C)(2)).
 *
 * The Hono layer reads it for `/api` today (`hono-app.ts`); RT9's page layer reads the same table and
 * the same {@link SEGMENT_RULES} for page routes. It imports no router and no runtime API: the
 * modules come in as loaders (Vite's `import.meta.glob` in the app, a directory walk in the tests),
 * so it runs unchanged on Deno and Node.
 *
 * The rules, measured against Fresh 2.3.3's pinned source (`fs_crawl.ts`, `router.ts`,
 * `segments.ts`, `commands.ts`):
 * - **A file's URL.** `[id]` is one segment bound to `id`; `[...rest]` is zero or more segments bound
 *   to `rest`; `(group)` adds no segment; a trailing `index` names its directory. Fresh also allows
 *   optional `[[id]]` and mixed segments (`[id]-x`); this table refuses them, by file, rather than
 *   guess, so a router never sees a file it would route differently.
 * - **Precedence.** A static URL is matched exactly, before any pattern. Patterns are then tried in
 *   order, the first match winning: segment by segment, a literal before a `[param]` before a
 *   `[...catchAll]`, two of a kind in code-unit order, and the longer of two otherwise equal paths
 *   first.
 * - **Middleware.** A route runs the `_middleware.ts` of every directory from the routes root down to
 *   its own, outermost first. An `index` file's own directory is its own; a `[param]` directory is
 *   a directory like any other.
 * - **Params.** Each bound segment is `decodeURI`d as Fresh does (so `%2F` stays `%2F`); an empty
 *   catch-all binds `""`.
 * - **Files.** `.ts`, `.tsx`, `.js` and `.jsx` route; test files (`*.test.ts`, `*_test.ts`) and
 *   anything under a `(_name)` folder do not.
 */

// #region Types

/** What one file-name segment contributes to a URL pattern. */
export type SegmentKind = "static" | "param" | "catchAll" | "group" | "index";

/** One segment of a route file's path, parsed by {@link SEGMENT_RULES}. */
export interface RouteSegment {
	kind: SegmentKind;
	/** The literal text for `static`, the bound name for `param` / `catchAll`, the group name. */
	text: string;
}

/** A segment of the URL a route answers: the visible segments only (no groups, no index). */
export interface UrlSegment {
	kind: "static" | "param" | "catchAll";
	text: string;
}

/** How a route's URL is matched: exactly, by pattern, or by a pattern ending in a catch-all. */
export type RouteMatchKind = "static" | "dynamic" | "catchAll";

/** A Fresh-shaped middleware module: its default export is one function or a list of them. */
export interface MiddlewareModule<F = unknown> {
	default?: F | F[];
}

/** Loads a route module on its first request, as Fresh's lazy routes do. */
export type RouteLoader<M = unknown> = () => Promise<M>;

/** One routable file, with everything a router needs to register and dispatch it. */
export interface RouteEntry<M = unknown, F = unknown> {
	/** The file's key as given, e.g. `/routes/api/projects/[id].ts`. */
	file: string;
	/** The route's path under the routes root without its extension, e.g. `/api/projects/[id]`. */
	id: string;
	/** The visible URL segments, in order. */
	segments: UrlSegment[];
	/** The pattern string Fresh registers and reports as `ctx.route`, e.g. `/api/projects/:id`. */
	pattern: string;
	kind: RouteMatchKind;
	/** The middleware functions this route runs, outermost first, flattened. */
	middlewares: F[];
	/** The `_middleware.ts` files those come from, outermost first (for tests and diagnostics). */
	middlewareFiles: string[];
	load: RouteLoader<M>;
}

/** The input to {@link buildRouteTable}: module maps keyed by file path, as a glob gives them. */
export interface RouteTableInput<M = unknown, F = unknown> {
	/**
	 * The routes root every key starts with, e.g. `/routes`. Keys outside it are ignored.
	 */
	root: string;
	/** Only files whose route id starts with this are routed, e.g. `/api/`. `""` routes everything. */
	scope: string;
	/** Route files (lazy). `_middleware`, `_app`, `_layout`, `_error`, `_404` keys are skipped. */
	routes: Record<string, RouteLoader<M>>;
	/** Middleware files (eager), keyed the same way: `<root>/<dir>/_middleware.ts`. */
	middlewares: Record<string, MiddlewareModule<F>>;
}

/** The ordered table: statics first, then patterns in precedence order. */
export interface RouteTable<M = unknown, F = unknown> {
	routes: RouteEntry<M, F>[];
}

// #endregion

// #region Segment rules

/**
 * The one table both routers read to turn a file-name segment into a URL segment. Order matters: the
 * first rule whose test matches the whole segment decides its kind. A segment no rule matches is
 * refused.
 */
export const SEGMENT_RULES: readonly { kind: SegmentKind; test: RegExp }[] = [
	{ kind: "catchAll", test: /^\[\.\.\.([A-Za-z_$][\w$]*)\]$/ },
	{ kind: "param", test: /^\[([A-Za-z_$][\w$]*)\]$/ },
	{ kind: "group", test: /^\(([^()/\\]+)\)$/ },
	{ kind: "index", test: /^(index)$/ },
	{ kind: "static", test: /^([^[\](){}*:+?\\/]+)$/ },
];

/** File extensions a route or middleware file may have. */
const ROUTE_FILE = /\.(?:tsx?|jsx?)$/;
/** Fresh's test-file rule (`TEST_FILE_PATTERN`): such files never route. */
const TEST_FILE = /[._]test\.(?:[tj]sx?|[mc][tj]s)$/;
/** A `(_name)` folder holds files that are not routes (Fresh's local islands among them). */
const PRIVATE_FOLDER = /\/\(_[^/]+\)\//;
/** Special files: never routes. Middleware is read from its own map. */
const SPECIAL_FILE = /^_(?:middleware|app|layout|error|404|500)$/;

/** Parse one file-name segment. Throws for syntax the table does not route (see the module doc). */
export function parseSegment(segment: string, file: string): RouteSegment {
	for (const rule of SEGMENT_RULES) {
		const match = rule.test.exec(segment);
		if (match) return { kind: rule.kind, text: match[1] };
	}
	throw new SyntaxError(
		`Unsupported route segment "${segment}" in ${file}: only literals, [param], [...rest], (group) and index are routed.`,
	);
}

/** The visible URL segments of a route id's file segments (groups dropped, a final index dropped). */
export function urlSegments(segments: RouteSegment[], file: string): UrlSegment[] {
	const out: UrlSegment[] = [];
	segments.forEach((segment, i) => {
		if (segment.kind === "group") return;
		if (segment.kind === "index") {
			if (i !== segments.length - 1) {
				throw new SyntaxError(`"index" names a directory only as the last segment, in ${file}.`);
			}
			return;
		}
		if (segment.kind === "catchAll" && i !== segments.length - 1) {
			throw new SyntaxError(`A catch-all must be the last segment, in ${file}.`);
		}
		out.push({ kind: segment.kind, text: segment.text });
	});
	return out;
}

/** The pattern string Fresh registers for these segments: `/a/:id/:rest*`, or `/` for none. */
export function freshPattern(segments: UrlSegment[]): string {
	if (segments.length === 0) return "/";
	return segments.map((s) =>
		s.kind === "static" ? `/${s.text}` : s.kind === "param" ? `/:${s.text}` : `/:${s.text}*`
	).join("");
}

/** How a route with these segments is matched. */
export function matchKind(segments: UrlSegment[]): RouteMatchKind {
	if (segments.some((s) => s.kind === "catchAll")) return "catchAll";
	if (segments.some((s) => s.kind === "param")) return "dynamic";
	return "static";
}

// #endregion

// #region Precedence

const RANK: Record<UrlSegment["kind"], number> = { static: 2, param: 1, catchAll: 0 };

/** A segment as it is written in the file name, which is what Fresh compares. */
function written(segment: UrlSegment): string {
	if (segment.kind === "param") return `[${segment.text}]`;
	if (segment.kind === "catchAll") return `[...${segment.text}]`;
	return segment.text;
}

/**
 * Order two routes as Fresh tries them: statics before patterns; then, segment by segment, the higher
 * rank first (literal, param, catch-all), two of a kind by their written text in code units, and the
 * longer path first.
 *
 * Order only decides between patterns that can match the same URL, and for those this is Fresh's
 * order. Fresh also ranks a `(group)` segment against its siblings (before a `[param]`, after a
 * literal); no `/api` route has a group, so RT9 measures that rule against the page routes before
 * relying on this function for them.
 */
export function compareRoutePrecedence(a: UrlSegment[], b: UrlSegment[]): number {
	const aStatic = matchKind(a) === "static";
	const bStatic = matchKind(b) === "static";
	if (aStatic !== bStatic) return aStatic ? -1 : 1;
	const shared = Math.min(a.length, b.length);
	for (let i = 0; i < shared; i++) {
		const rankA = RANK[a[i].kind];
		const rankB = RANK[b[i].kind];
		if (rankA !== rankB) return rankA > rankB ? -1 : 1;
		const textA = written(a[i]);
		const textB = written(b[i]);
		if (textA !== textB) return textA < textB ? -1 : 1;
	}
	return b.length - a.length;
}

// #endregion

// #region Params

/**
 * The params a matched route binds for a pathname, as Fresh binds them: each `[param]` takes its
 * segment, a `[...rest]` the remaining segments joined by `/` (`""` when there are none), every value
 * `decodeURI`d. The object has no prototype, like Fresh's.
 */
export function routeParams(segments: UrlSegment[], pathname: string): Record<string, string> {
	const params: Record<string, string> = Object.create(null);
	const parts = pathname === "/" ? [] : pathname.slice(1).split("/");
	segments.forEach((segment, i) => {
		if (segment.kind === "param") {
			params[segment.text] = decodeURI(parts[i] ?? "");
		} else if (segment.kind === "catchAll") {
			params[segment.text] = decodeURI(parts.slice(i).join("/"));
		}
	});
	return params;
}

// #endregion

// #region Table

/** The route id of a file key: its path under the root, extension removed. `null` when not a route. */
export function routeIdOf(file: string, root: string): string | null {
	const normal = file.replaceAll("\\", "/");
	if (!normal.startsWith(`${root}/`)) return null;
	if (!ROUTE_FILE.test(normal) || TEST_FILE.test(normal) || PRIVATE_FOLDER.test(normal)) {
		return null;
	}
	const id = normal.slice(root.length).replace(ROUTE_FILE, "");
	const last = id.slice(id.lastIndexOf("/") + 1);
	return SPECIAL_FILE.test(last) ? null : id;
}

/** The directory a middleware file key governs (`""` for the root), or `null` if it is not one. */
function middlewareDirOf(file: string, root: string): string | null {
	const normal = file.replaceAll("\\", "/");
	if (!normal.startsWith(`${root}/`) || !ROUTE_FILE.test(normal)) return null;
	const rel = normal.slice(root.length).replace(ROUTE_FILE, "");
	if (!rel.endsWith("/_middleware")) return null;
	return rel.slice(0, -"/_middleware".length);
}

/**
 * Build the ordered route table for every route file in `scope`, each with its middleware chain.
 * Throws on a segment the table does not route, and on two files answering the same URL pattern
 * (Fresh would silently keep one; the table makes the shadowing a build error instead).
 */
export function buildRouteTable<M, F>(input: RouteTableInput<M, F>): RouteTable<M, F> {
	const { root, scope } = input;

	const byDir = new Map<string, { file: string; fns: F[] }>();
	for (const [file, mod] of Object.entries(input.middlewares)) {
		const dir = middlewareDirOf(file, root);
		if (dir === null) continue;
		const exported = mod.default;
		if (exported === undefined) continue;
		byDir.set(dir, { file, fns: Array.isArray(exported) ? exported : [exported] });
	}

	const seen = new Map<string, string>();
	const routes: RouteEntry<M, F>[] = [];
	for (const [file, load] of Object.entries(input.routes)) {
		const id = routeIdOf(file, root);
		if (id === null || !id.startsWith(scope)) continue;

		const fileSegments = id.slice(1).split("/").map((s) => parseSegment(s, file));
		const segments = urlSegments(fileSegments, file);
		const pattern = freshPattern(segments);
		const earlier = seen.get(pattern);
		if (earlier !== undefined) {
			throw new Error(`${file} and ${earlier} both answer ${pattern}.`);
		}
		seen.set(pattern, file);

		const dirs = [""];
		const dirParts = id.slice(1).split("/").slice(0, -1);
		for (let i = 0; i < dirParts.length; i++) dirs.push(`/${dirParts.slice(0, i + 1).join("/")}`);
		const chain = dirs.map((dir) => byDir.get(dir)).filter((m) => m !== undefined);

		routes.push({
			file,
			id,
			segments,
			pattern,
			kind: matchKind(segments),
			middlewares: chain.flatMap((m) => m.fns),
			middlewareFiles: chain.map((m) => m.file),
			load,
		});
	}

	routes.sort((a, b) => compareRoutePrecedence(a.segments, b.segments));
	return { routes };
}

// #endregion
