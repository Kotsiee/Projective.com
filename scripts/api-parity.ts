/**
 * `deno task api:parity --base <dev server>` is RT5's parity run (Decision #756 (C)(2)). It asks a
 * running development server the same `/api` requests twice, once through Fresh's router and once
 * through the Hono layer, and diffs the two answers: status, headers (except `date`, request ids and
 * cookie values) and body. A prefix is switched over in `HONO_API_PREFIXES` only after a clean run.
 *
 * One server answers both sides: in development the mount honours `x-projective-dev-api-router`
 * (`fresh` or `hono`) and marks the answer with the router that served it, so the run proves it
 * compared two routers and not one twice. A production server ignores the header. The run then
 * sees no marks and refuses to report parity (exit 2).
 *
 * The cases:
 * - **One per route file.** They come from the same route table the Hono layer builds, so a new
 *   file is covered without editing this script. A read runs as `GET` and `HEAD`. A write runs
 *   twice: once with no `Origin` (the `/api` write guard's refusal, before any handler) and once from
 *   this site's origin as a guest with a `{}` JSON body (the handler's own refusal).
 * - **The e2e specs' requests** (`apps/web/tests/e2e/`), in the same refusable shapes.
 *
 * Nothing it sends changes product data. Writes always go as a guest with an empty body, and any
 * write a route accepts (2xx) is reported for review. An unsigned webhook delivery is counted by the
 * webhook-failure monitor (`ops`), as any unsigned probe is. `--as <persona>` signs in once and
 * sends the reads with that session. Reads that start an outside flow (Stripe, OAuth) are skipped then.
 *
 * `--stripe-replay` adds the signed-replay check every switch-over runs, whatever `--prefix` says. It
 * sends one Stripe event to `/api/finance/webhooks/stripe`, signed with this environment's
 * `STRIPE_WEBHOOK_SECRET` the way Stripe signs it. Its type is one the endpoint does not handle, so
 * the answer is `200 ignored` and no ledger door runs. Stripe signs the exact bytes, so a router
 * that changed the body or read it first is refused. The secret is read from the shell or
 * `.env.local` and never printed.
 *
 * Each case asks Fresh, then Hono, then Fresh again. When Fresh's two answers differ, the route's
 * answer changes by itself (a clock, a counter). The case is reported `volatile` and compared on
 * status and header names only.
 *
 * Flags: `--base <url>` (required; a local host only) · `--prefix <path>` (repeatable; only cases
 * under it) · `--as <persona>` (seed handle; the password is `E2E_PASSWORD`, else the one
 * `documentation/database/Seed.md` documents) · `--concurrency <n>` (default 4) · `--verbose`
 * (every case, not just the differences) · `--stripe-replay`.
 *
 * Exit codes: 0 parity · 1 one or more answers differ · 2 cannot run (a bad flag, a non-local or
 * unreachable server, a failed sign-in, or a server that does not mark its answers).
 *
 * Runs the same under `npm run api:parity -- --base <url>` (Node.js, tsx). Node enforces no
 * `--allow-*` flag; the deno task's grant is its whole reach: it reads the checkout and `.env.local`,
 * reads two variables (`E2E_PASSWORD`, `STRIPE_WEBHOOK_SECRET`), and talks to the local server only.
 */
import { readdir, readFile } from "node:fs/promises";
import { parse as parseDotenv } from "@std/dotenv";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { buildRouteTable, type RouteEntry } from "@features/http/core/route-table.ts";
import { DEV_API_ROUTER_HEADER, servedByHono } from "@features/http/core/api-prefixes.ts";
import { isEntryPoint } from "./script-runtime.ts";

// #region Cases

/** One request the run sends to both routers. */
export interface ParityCase {
	method: string;
	/** Path and query, e.g. `/api/help/search?q=fee`. */
	path: string;
	/** `none`: no `Origin` header; `site`: this site's origin, as a browser's same-site fetch sends. */
	origin: "none" | "site";
	/** A JSON body, for writes. */
	body?: string;
	/** Extra request headers (a webhook's signature). */
	headers?: Record<string, string>;
	/** Run whatever `--prefix` says, and is accepted by design (the signed replay): never flagged as a guest write. */
	always?: boolean;
	/** Send the signed-in session's cookies (reads only). */
	session: boolean;
	/** Where the case comes from: a route file or an e2e spec. */
	from: string;
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const METHOD_KEY = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b\s*[:(]/g;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*).*$/gm;
const ROUTE_EXT = /\.(?:tsx?|jsx?)$/;
const TEST_FILE = /[._]test\.(?:[tj]sx?|[mc][tj]s)$/;
const ROUTES_DIR = fileURLToPath(new URL("../apps/web/routes", import.meta.url));

/**
 * Reads that start a flow outside this server when a session is present (a Stripe account link,
 * an OAuth hand-off, a mail-link confirmation). They still run as a guest, where they refuse.
 */
const SIGNED_IN_SKIP = [
	"/api/finance/connect/",
	"/api/finance/identity/",
	"/api/auth/oauth/",
	"/api/auth/callback",
	"/api/auth/confirm",
	"/api/integrations/callback",
	"/api/newsletter/",
	"/api/comms/unsubscribe",
];

/**
 * The `/api` requests the e2e specs make, in the refusable shapes this run sends. The sign-in posts
 * carry no credentials, the webhook no signature, and every write goes as a guest.
 */
export const E2E_CASES: readonly Omit<ParityCase, "session">[] = [
	{
		method: "POST",
		path: "/api/auth/login",
		origin: "site",
		body: "{}",
		from: "e2e: every signed-in spec",
	},
	{
		method: "POST",
		path: "/api/auth/login",
		origin: "none",
		body: "{}",
		from: "e2e: every signed-in spec",
	},
	{
		method: "POST",
		path: "/api/catalogue/media",
		origin: "site",
		body: "{}",
		from: "e2e: catalogue.spec.ts",
	},
	{ method: "GET", path: "/api/catalogue/status", origin: "site", from: "e2e: catalogue.spec.ts" },
	{
		method: "POST",
		path: "/api/catalogue/status",
		origin: "site",
		body: "{}",
		from: "e2e: catalogue.spec.ts",
	},
	{
		method: "POST",
		path: "/api/contact",
		origin: "site",
		body: "{}",
		from: "e2e: contact.spec.ts",
	},
	{
		method: "POST",
		path: "/api/contact/attachments/discard",
		origin: "site",
		body: "{}",
		from: "e2e: contact.spec.ts",
	},
	{
		method: "POST",
		path: "/api/contact/attachments/complete",
		origin: "site",
		body: "{}",
		from: "e2e: contact.spec.ts",
	},
	{
		method: "POST",
		path: "/api/checkout/create",
		origin: "site",
		body: "{}",
		from: "e2e: express-return.spec.ts",
	},
	{
		method: "GET",
		path: "/api/finance/payments/pay-parity",
		origin: "site",
		from: "e2e: express-return.spec.ts",
	},
	{
		method: "POST",
		path: "/api/finance/webhooks/stripe",
		origin: "none",
		body: "{}",
		from: "e2e: ticket-funding.spec.ts (unsigned)",
	},
	{
		method: "POST",
		path: "/api/context/switch",
		origin: "site",
		body: "{}",
		from: "e2e: ticket-funding.spec.ts",
	},
	{
		method: "POST",
		path: "/api/basket/item",
		origin: "site",
		body: "{}",
		from: "e2e: ticket-funding.spec.ts",
	},
	{ method: "GET", path: "/api/", origin: "site", from: "e2e: public-routes.spec.ts" },
	{
		method: "GET",
		path: "/api/help/search?q=escrow",
		origin: "site",
		from: "e2e: public-routes.spec.ts",
	},
];

/** The methods a route file names, comment lines aside (empty: one function for every method). */
function methodsIn(source: string): string[] {
	const code = source.replace(COMMENT_LINE, "");
	return [...new Set([...code.matchAll(METHOD_KEY)].map((m) => m[1]))];
}

/** A URL a route answers: each param `sample`, a catch-all one segment. */
function samplePath(route: RouteEntry): string {
	const path = route.segments.map((
		s,
	) => (s.kind === "static" ? s.text : s.kind === "param" ? "sample" : "one"));
	return `/${path.join("/")}`;
}

/** One read (`GET` and `HEAD`) or two writes per method a route file names. */
async function routeCases(): Promise<ParityCase[]> {
	const rels = (await readdir(ROUTES_DIR, { recursive: true }))
		.map((rel) => `/${rel.replaceAll("\\", "/")}`)
		.filter((rel) => rel.startsWith("/api/") && ROUTE_EXT.test(rel) && !TEST_FILE.test(rel));
	const routes: Record<string, () => Promise<unknown>> = {};
	const methods = new Map<string, string[]>();
	for (const rel of rels) {
		if (/\/_middleware\.[tj]sx?$/.test(rel)) continue;
		routes[`/routes${rel}`] = () => Promise.resolve({});
		methods.set(`/routes${rel}`, methodsIn(await readFile(`${ROUTES_DIR}${rel}`, "utf8")));
	}
	const table = buildRouteTable({ root: "/routes", scope: "/api/", routes, middlewares: {} });

	const cases: ParityCase[] = [];
	for (const route of table.routes) {
		const path = samplePath(route);
		const named = methods.get(route.file) ?? [];
		const from = route.file.slice("/routes".length);
		const reads = named.length === 0 || named.includes("GET");
		if (reads) {
			cases.push({ method: "GET", path, origin: "site", session: true, from });
			cases.push({ method: "HEAD", path, origin: "site", session: true, from });
		}
		for (const method of named.filter((m) => WRITE_METHODS.has(m))) {
			cases.push({ method, path, origin: "none", body: "{}", session: false, from });
			cases.push({ method, path, origin: "site", body: "{}", session: false, from });
		}
	}
	return cases;
}

// #endregion

// #region Requests

/** One side's answer, as compared. */
interface Answer {
	status: number;
	headers: Map<string, string>;
	body: string;
	router: string | null;
}

/** Headers that differ between any two answers by design, never compared. */
const VOLATILE_HEADERS = new Set([
	"date",
	"x-request-id",
	"request-id",
	"traceparent",
	"server-timing",
	DEV_API_ROUTER_HEADER,
]);

async function ask(
	base: URL,
	c: ParityCase,
	router: "fresh" | "hono",
	cookie: string | null,
): Promise<Answer> {
	const headers = new Headers({ [DEV_API_ROUTER_HEADER]: router, accept: "application/json" });
	if (c.origin === "site") headers.set("origin", base.origin);
	if (c.body !== undefined) headers.set("content-type", "application/json");
	if (c.session && cookie) headers.set("cookie", cookie);
	for (const [name, value] of Object.entries(c.headers ?? {})) headers.set(name, value);
	const res = await fetch(new URL(c.path, base), {
		method: c.method,
		headers,
		body: c.body,
		redirect: "manual",
	});
	const body = await res.text();
	const kept = new Map<string, string>();
	for (const [name, value] of res.headers) {
		if (VOLATILE_HEADERS.has(name)) continue;
		kept.set(name, name === "set-cookie" ? setCookieNames(res.headers) : value);
	}
	return {
		status: res.status,
		headers: kept,
		body,
		router: res.headers.get(DEV_API_ROUTER_HEADER),
	};
}

/** Cookie names only: a cookie's value (a session, a nonce) is minted per request. */
function setCookieNames(headers: Headers): string {
	return headers.getSetCookie().map((c) => c.slice(0, c.indexOf("="))).sort().join(", ");
}

/** What differs between two answers, or `[]`. `shape` compares status and header names only. */
function differences(a: Answer, b: Answer, shape = false): string[] {
	const out: string[] = [];
	if (a.status !== b.status) out.push(`status ${a.status} → ${b.status}`);
	const names = new Set([...a.headers.keys(), ...b.headers.keys()]);
	for (const name of [...names].sort()) {
		const left = a.headers.get(name);
		const right = b.headers.get(name);
		if (left === undefined || right === undefined) {
			out.push(`header ${name}: ${left ?? "(none)"} → ${right ?? "(none)"}`);
		} else if (!shape && left !== right) {
			out.push(`header ${name}: ${left} → ${right}`);
		}
	}
	if (!shape && a.body !== b.body) {
		out.push(`body: ${a.body.slice(0, 160)} → ${b.body.slice(0, 160)}`);
	}
	return out;
}

/** The outcome of one case. */
export type Verdict = "ok" | "volatile" | "diff";

interface Result {
	c: ParityCase;
	verdict: Verdict;
	notes: string[];
	status: number;
	marked: boolean;
}

async function runCase(base: URL, c: ParityCase, cookie: string | null): Promise<Result> {
	const first = await ask(base, c, "fresh", cookie);
	const hono = await ask(base, c, "hono", cookie);
	const again = await ask(base, c, "fresh", cookie);
	const notes: string[] = [];
	const marked = hono.router === "hono";
	if (first.router !== null && first.router !== "fresh") {
		notes.push(`fresh side served by ${first.router}`);
	}
	if (hono.router !== null && hono.router !== "hono") {
		notes.push(`hono side served by ${hono.router}`);
	}
	if (!c.always && WRITE_METHODS.has(c.method) && first.status >= 200 && first.status < 300) {
		notes.push(`a guest write with ${c.body ?? "no body"} was accepted (${first.status}): review`);
	}
	const volatile = differences(first, again).length > 0;
	const diff = differences(first, hono, volatile);
	const verdict: Verdict = diff.length > 0 || notes.some((n) => n.includes("served by"))
		? "diff"
		: volatile
		? "volatile"
		: "ok";
	return { c, verdict, notes: [...diff, ...notes], status: first.status, marked };
}

/** Run `tasks` with at most `limit` in flight, results in input order. */
async function pool<T, R>(
	items: readonly T[],
	limit: number,
	task: (item: T) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await task(items[i]);
		}
	};
	await Promise.all(Array.from({ length: Math.max(1, limit) }, worker));
	return results;
}

// #endregion

// #region Stripe replay

/** `STRIPE_WEBHOOK_SECRET` from the shell, else `.env.local`, as the server loads it. */
async function webhookSecret(): Promise<string> {
	const env = process.env.STRIPE_WEBHOOK_SECRET;
	if (env) return env;
	const text = await readFile(new URL("../.env.local", import.meta.url), "utf8").catch(() => "");
	const secret = parseDotenv(text).STRIPE_WEBHOOK_SECRET;
	if (!secret || secret.includes("XXXX")) {
		throw new Error("STRIPE_WEBHOOK_SECRET is not set for this environment");
	}
	return secret;
}

/** A `Stripe-Signature` header for `payload`, as Stripe computes it (HMAC-SHA256 over `t.payload`). */
export async function stripeSignature(
	payload: string,
	secret: string,
	at: number,
): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = new Uint8Array(
		await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${at}.${payload}`)),
	);
	const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
	return `t=${at},v1=${hex}`;
}

/** The signed-replay case: a test-mode event of a type the endpoint ignores, signed now. */
async function stripeReplayCase(): Promise<ParityCase> {
	const at = Math.floor(Date.now() / 1000);
	const payload = JSON.stringify({
		id: `evt_rt5_parity_${at}`,
		object: "event",
		created: at,
		livemode: false,
		type: "rt5.parity_probe",
		data: { object: { id: "rt5_parity_probe", object: "rt5_parity_probe" } },
	});
	return {
		method: "POST",
		path: "/api/finance/webhooks/stripe",
		origin: "none",
		body: payload,
		headers: { "stripe-signature": await stripeSignature(payload, await webhookSecret(), at) },
		session: false,
		always: true,
		from: "the Stripe signed replay",
	};
}

// #endregion

// #region Sign-in

/** The dev password: `E2E_PASSWORD`, else the one Seed.md documents (as the e2e specs read it). */
async function devPassword(): Promise<string> {
	const env = process.env.E2E_PASSWORD;
	if (env) return env;
	const seed = await readFile(
		new URL("../documentation/database/Seed.md", import.meta.url),
		"utf8",
	);
	const match = seed.match(/uses the password \*\*`([^`]+)`\*\*/);
	if (!match) throw new Error("set E2E_PASSWORD: Seed.md no longer documents the dev password");
	return match[1];
}

/** Sign in as a seed persona and return its cookies, as the e2e specs do. */
async function signIn(base: URL, persona: string): Promise<string> {
	const res = await fetch(new URL("/api/auth/login", base), {
		method: "POST",
		headers: { "content-type": "application/json", origin: base.origin },
		body: JSON.stringify({
			identifier: `${persona}@projective.dev`,
			password: await devPassword(),
			// Cloudflare's Turnstile test token; the local GoTrue runs the always-pass test secret (#447).
			captchaToken: "XXXX.DUMMY.TOKEN.XXXX",
		}),
		redirect: "manual",
	});
	await res.body?.cancel();
	if (res.status !== 200) throw new Error(`sign-in as ${persona} answered ${res.status}`);
	return res.headers.getSetCookie().map((c) =>
		c.slice(0, c.indexOf(";") === -1 ? c.length : c.indexOf(";"))
	)
		.join("; ");
}

// #endregion

// #region Main

interface Flags {
	base: URL;
	prefixes: string[];
	persona: string | null;
	concurrency: number;
	verbose: boolean;
	stripeReplay: boolean;
}

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)$/;

/** Read the flags, or throw a message for exit 2. */
export function parseFlags(args: readonly string[]): Flags {
	let base: string | null = null;
	const prefixes: string[] = [];
	let persona: string | null = null;
	let concurrency = 4;
	let verbose = false;
	let stripeReplay = false;
	for (let i = 0; i < args.length; i++) {
		const flag = args[i];
		const value = () => {
			const v = args[++i];
			if (v === undefined) throw new Error(`${flag} needs a value`);
			return v;
		};
		if (flag === "--base") base = value();
		else if (flag === "--prefix") prefixes.push(value());
		else if (flag === "--as") persona = value();
		else if (flag === "--concurrency") concurrency = Number(value());
		else if (flag === "--verbose") verbose = true;
		else if (flag === "--stripe-replay") stripeReplay = true;
		else throw new Error(`unknown flag ${flag}`);
	}
	if (base === null) throw new Error("--base <dev server URL> is required");
	const url = new URL(base);
	if (!LOCAL_HOST.test(url.hostname)) {
		throw new Error(`--base must be a local dev server, not ${url.hostname}`);
	}
	if (!Number.isInteger(concurrency) || concurrency < 1) {
		throw new Error("--concurrency must be a positive integer");
	}
	if (prefixes.some((p) => !p.startsWith("/api"))) throw new Error("--prefix must start with /api");
	return { base: url, prefixes, persona, concurrency, verbose, stripeReplay };
}

async function main(): Promise<number> {
	let flags: Flags;
	try {
		flags = parseFlags(process.argv.slice(2));
	} catch (err) {
		console.error(`api:parity: ${(err as Error).message}`);
		return 2;
	}
	const { base, prefixes, persona, concurrency, verbose, stripeReplay } = flags;

	let cookie: string | null = null;
	try {
		if (persona) cookie = await signIn(base, persona);
	} catch (err) {
		console.error(`api:parity: cannot sign in: ${(err as Error).message}`);
		return 2;
	}

	const all = [
		...(await routeCases()),
		...E2E_CASES.map((c) => ({ ...c, session: c.method === "GET" })),
	];
	try {
		if (stripeReplay) all.push(await stripeReplayCase());
	} catch (err) {
		console.error(`api:parity: cannot sign the Stripe replay: ${(err as Error).message}`);
		return 2;
	}
	const under = (path: string) =>
		prefixes.length === 0 || servedByHono(new URL(path, base).pathname, prefixes);
	const cases = all.filter((c) => c.always || under(c.path))
		.filter((c) => !(cookie && c.session && SIGNED_IN_SKIP.some((p) => c.path.startsWith(p))));
	if (cases.length === 0) {
		console.error(`api:parity: no case is under ${prefixes.join(", ")}`);
		return 2;
	}

	let results: Result[];
	try {
		results = await pool(cases, concurrency, (c) => runCase(base, c, cookie));
	} catch (err) {
		console.error(`api:parity: ${base.origin} did not answer: ${(err as Error).message}`);
		return 2;
	}

	if (!results.some((r) => r.marked)) {
		console.error(
			`api:parity: no answer was marked by ${DEV_API_ROUTER_HEADER}; ${base.origin} is not a development server`,
		);
		return 2;
	}

	const counts: Record<Verdict, number> = { ok: 0, volatile: 0, diff: 0 };
	for (const r of results) {
		counts[r.verdict]++;
		if (r.verdict === "ok" && !verbose && r.notes.length === 0) continue;
		const body = r.c.body === undefined ? "" : ` ${r.c.body}`;
		console.log(
			`${
				r.verdict.padEnd(8)
			} ${r.c.method} ${r.c.path}${body} · origin ${r.c.origin} · ${r.status} · ${r.c.from}`,
		);
		for (const note of r.notes) console.log(`         ${note}`);
	}
	const scope = prefixes.length === 0 ? "every /api prefix" : prefixes.join(", ");
	console.log(
		`api:parity: ${results.length} cases under ${scope}${
			persona ? ` as ${persona}` : ""
		} · ${counts.ok} ok · ${counts.volatile} volatile · ${counts.diff} differ`,
	);
	const replay = results.find((r) => r.c.from === "the Stripe signed replay");
	if (replay && replay.status !== 200) {
		console.log(`api:parity: the Stripe signed replay answered ${replay.status}, not 200`);
		return 1;
	}
	return counts.diff > 0 ? 1 : 0;
}

if (isEntryPoint(import.meta)) process.exitCode = await main();

// #endregion
