import { assert, assertEquals } from "@std/assert";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { API_CONTEXT_MEMBERS, type ApiContext } from "@features/http/core/api-context.ts";
import { test } from "@projective/testing";

/**
 * RT5's context contract: a file the Hono layer serves reads only the context members the adapter
 * builds (`API_CONTEXT_MEMBERS`), so a handler cannot tell which router called it.
 *
 * The route files are typed by `@projective/render`'s `define`, so the type checker would let a
 * handler read `ctx.config` or `ctx.redirect` and only fail at request time under Hono. This test
 * reads the source instead:
 * - every `ctx.<member>` in `routes/api/**` is one of the six a route reads, and in
 *   `routes/_middleware.ts` one of the seven (`route` too);
 * - every handler and middleware names its context `ctx`, so the scan sees all of it;
 * - `ctx` is never destructured or spread;
 * - a call that hands `ctx` on goes to a function in the same file whose first parameter is `ctx`,
 *   or to one of {@link CTX_READERS}, each checked here by the compiler to accept the adapter's
 *   context;
 * - no `/api` file opts out of lazy routing (`routeOverride`) or adds a special file the page
 *   pipeline would render around it (`_app`, `_layout`, `_error`, `_404`, `_500`).
 */

// #region Readers

type FirstParam<F> = F extends (first: infer P, ...rest: never[]) => unknown ? P : never;
type Accepts<F> = ApiContext extends FirstParam<F> ? true : false;

type Readers = {
	readActor: typeof import("@web/utils/api-session.ts").readActor;
	readUserSession: typeof import("@web/utils/api-session.ts").readUserSession;
	checkSensitive: typeof import("@web/utils/sensitive-guard.ts").checkSensitive;
	requireSensitive: typeof import("@web/utils/sensitive-guard.ts").requireSensitive;
	requireSensitiveFactorless:
		typeof import("@web/utils/sensitive-guard.ts").requireSensitiveFactorless;
	requireLiveSession: typeof import("@web/utils/sensitive-guard.ts").requireLiveSession;
	twoStepActor: typeof import("@features/auth/core/two-step-signin.ts").twoStepActor;
	bookingActorFrom: typeof import("@features/view/core/booking-actor.ts").bookingActorFrom;
};

/**
 * The shared helpers a served file hands its whole `ctx` to. Each value only type-checks while the
 * helper's first parameter accepts the adapter's context, i.e. while it reads nothing the adapter
 * lacks. A new helper fails the scan below until it is added here.
 */
const CTX_READERS = {
	readActor: true,
	readUserSession: true,
	checkSensitive: true,
	requireSensitive: true,
	requireSensitiveFactorless: true,
	requireLiveSession: true,
	twoStepActor: true,
	bookingActorFrom: true,
} as const satisfies { [K in keyof Readers]: Accepts<Readers[K]> };

// #endregion

// #region Scan

const ROUTES_DIR = fileURLToPath(new URL("../../../routes", import.meta.url));
const ROUTE_EXT = /\.(?:tsx?|jsx?)$/;
const TEST_FILE = /[._]test\.(?:[tj]sx?|[mc][tj]s)$/;
const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

const ROUTE_MEMBERS = new Set<string>(API_CONTEXT_MEMBERS.filter((m) => m !== "route"));
const ROOT_MEMBERS = new Set<string>(API_CONTEXT_MEMBERS);

const MEMBER_READ = /\bctx\??\.([A-Za-z_$][\w$]*)/g;
const CTX_ARGUMENT = /([A-Za-z_$][\w$.]*)\s*\(\s*(?:[^()]*?,\s*)?ctx\s*[,)]/g;
const DESTRUCTURE = /\}\s*=\s*ctx\b|\.\.\.ctx\b(?!\??\.)/;
const HANDLER_PARAM =
	/\b(?:(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*(?::\s*(?:async\s*)?\(\s*|\(\s*)|define\.(?:handlers|middleware)\(\s*(?:async\s*)?\(\s*)([A-Za-z_$][\w$]*)/g;
/** Words a `(ctx)` follows that are not calls: `async (ctx) =>`, `function (ctx)`. */
const NOT_CALLS = new Set(["async", "function"]);
/** Whole comment lines: prose there mentions methods and members without being code. */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*).*$/gm;
const LOCAL_FUNCTION = (name: string) => new RegExp(`function\\s+${name}\\s*\\(\\s*ctx\\b`);

interface ServedFile {
	rel: string;
	source: string;
	members: Set<string>;
}

async function servedFiles(): Promise<ServedFile[]> {
	const rels = (await readdir(ROUTES_DIR, { recursive: true }))
		.map((rel) => `/${rel.replaceAll("\\", "/")}`)
		.filter((rel) =>
			ROUTE_EXT.test(rel) && !TEST_FILE.test(rel) &&
			(rel.startsWith("/api/") || /^\/_middleware\.[tj]sx?$/.test(rel))
		)
		.sort();
	return await Promise.all(rels.map(async (rel) => ({
		rel,
		source: (await readFile(`${ROUTES_DIR}${rel}`, "utf8")).replace(COMMENT_LINE, ""),
		members: rel.startsWith("/api/") ? ROUTE_MEMBERS : ROOT_MEMBERS,
	})));
}

// #endregion

// #region Tests

test("api-context: served files read only the context members the adapter builds", async () => {
	const files = await servedFiles();
	assert(files.length > 400, `expected the whole /api tree, found ${files.length} files`);
	const reads = new Map<string, number>();
	const outside: string[] = [];
	for (const file of files) {
		for (const [, member] of file.source.matchAll(MEMBER_READ)) {
			reads.set(member, (reads.get(member) ?? 0) + 1);
			if (!file.members.has(member)) outside.push(`${file.rel}: ctx.${member}`);
		}
		if (DESTRUCTURE.test(file.source)) outside.push(`${file.rel}: destructures or spreads ctx`);
	}
	assertEquals(outside, []);
	for (const member of ["req", "url", "params", "state", "info", "next", "route"]) {
		assert(reads.has(member), `no served file reads ctx.${member}: the scan is not reading them`);
	}
});

test("api-context: every handler and middleware names its context ctx", async () => {
	const files = await servedFiles();
	const misnamed: string[] = [];
	let handlers = 0;
	for (const file of files) {
		for (const [, name] of file.source.matchAll(HANDLER_PARAM)) {
			handlers++;
			if (name !== "ctx") misnamed.push(`${file.rel}: (${name})`);
		}
	}
	assertEquals(misnamed, []);
	assert(handlers > 400, `found only ${handlers} handler definitions`);
});

test("api-context: ctx is handed only to readers that accept the adapter's context", async () => {
	const files = await servedFiles();
	const unknown: string[] = [];
	const used = new Set<string>();
	for (const file of files) {
		for (const [, callee] of file.source.matchAll(CTX_ARGUMENT)) {
			const name = callee.slice(callee.lastIndexOf(".") + 1);
			if ((HTTP_METHODS.has(name) || NOT_CALLS.has(name)) && callee === name) continue;
			if (Object.hasOwn(CTX_READERS, name)) {
				used.add(name);
				continue;
			}
			if (LOCAL_FUNCTION(name).test(file.source)) continue;
			unknown.push(`${file.rel}: ${callee}(ctx)`);
		}
	}
	assertEquals(unknown, []);
	assertEquals([...used].sort(), Object.keys(CTX_READERS).sort());
});

test("api-context: no /api file opts out of lazy routing or adds a special file", async () => {
	const files = await servedFiles();
	const found: string[] = [];
	for (const file of files) {
		if (!file.rel.startsWith("/api/")) continue;
		if (file.source.includes("routeOverride")) found.push(`${file.rel}: routeOverride`);
		if (/\/_(?:app|layout|error|404|500)\.[tj]sx?$/.test(file.rel)) found.push(file.rel);
	}
	assertEquals(found, []);
});

// #endregion
