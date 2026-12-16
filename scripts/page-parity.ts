/**
 * `npm run page:parity` proves a change leaves every page as it was (Decision #756 (G)(6)). It
 * compares two production builds of the app: **base**, saved before the change, and **head**, the
 * tree as it is now. It serves both on local ports as production does (`deploy/listen.ts`), asks both
 * every page route, as a guest and as each seed persona it signs in as, and diffs status, headers and
 * HTML.
 *
 * Use it around a change that should move no page: a `preact` or `preact-render-to-string` upgrade,
 * a change to the page and island layer (`packages/render`), a build change.
 *
 * 1. Before the change: `npm run page:parity -- --save-base` builds the tree into
 *    `apps/web/_fresh/parity/base` and stops.
 * 2. After it: `npm run page:parity` builds the tree into `apps/web/_fresh/parity/head` and
 *    compares the two.
 *
 * It also asks servers that already run, and then builds and starts nothing:
 * - `--url <origin> --against <origin>` compares two of them, base being `--against`: two images,
 *   or a hosted release and the one before it.
 * - `--url <origin>` alone has nothing to compare with, so each answer is judged by itself: no 5xx,
 *   a whole document, a boot script wherever there are islands, and every script and stylesheet it
 *   names answered 200. This is the walk of a new host (Decision #768).
 *
 * Dev only. The two builds sit under `apps/web/_fresh/`, beside the build `npm run serve` ships and
 * never over it, so every test that scans the tree and skips build output skips them too. A later
 * `npm run build` leaves them there: delete `apps/web/_fresh/parity` when the comparison is done.
 *
 * What is compared, per route and identity:
 * - **Status and headers**, except `date`, request ids, the connection, `content-length` and cookie
 *   values. `Link`
 *   is compared as a set of normalised URLs.
 * - **The HTML, normalised.** An island is named by its module and export. The boot script is
 *   reduced to its island set and its props. Build hashes, `?__frsh_c` build ids, nonces, ISO
 *   timestamps and Preact `useId` values are masked. What HTML parses the same is written one way:
 *   a void tag's `/>`, `=""`, tag and attribute name case, `&#39;`.
 * - **The island set**: the (module, export) pairs each page boots.
 * - **JS bytes**: the static import closure of the page's module scripts, raw and gzipped, from each
 *   build's client manifest. They are reported, with the routes that grew; `--js-gate` fails the
 *   run when one grew.
 *
 * Each case asks base, then head, then base again. When base's two answers differ, the page changes
 * by itself (a clock, a shuffle). The headers and HTML lines that moved between them are left out of
 * the comparison, and so is line order, and the case is reported `volatile` when nothing else differs.
 *
 * Dynamic routes take their params from the seeded world. Each identity first reads the routes
 * without params, then the pages their links lead to, and a dynamic route is filled from the first
 * link that the route table sends to it. A route that no seeded link reaches is asked with
 * `parity-unseeded` and counted, so its not-found path is compared too.
 *
 * Signed-in identities sign in as the e2e specs do. Their reads are what a browser visit does, so a
 * page that marks a seeded row read (a conversation) marks it read; `db:reset` restores it.
 *
 * Flags:
 * - `--save-base`: build the tree as base, and stop.
 * - `--skip-build`: compare the head build that is already there.
 * - `--as <persona>`, repeatable: a seed handle. The default is `noor` and `marisdelacroix`. The
 *   password is `E2E_PASSWORD`, else the one Seed.md documents.
 * - `--guest-only`.
 * - `--route <text>`, repeatable: only routes whose file id contains it.
 * - `--concurrency <n>`: default 2.
 * - `--ports <base>,<head>`: default 13911,13912.
 * - `--url <origin>`, `--against <origin>`: running servers, as above. A hosted origin is https.
 * - `--session <file>`: with `--url` alone, also ask as the person signed in in this Playwright
 *   storage state (`walk-target.ts`). A hosted origin has no seed persona to sign in as.
 * - `--js-gate`: fail when head sends more gzipped JS than base on any route.
 * - `--verbose`: every case, not just the differences.
 * - `--dump`: write each side's normalised HTML to `apps/web/_fresh/parity/dump/`.
 *
 * The report is `apps/web/_fresh/parity/report.json`.
 *
 * Exit codes:
 * - 0 parity (or the base is saved);
 * - 1 an answer differs, or, under `--js-gate`, head sends more JS;
 * - 2 cannot run (a bad flag, no base build, a failed build, a server that never listened, a failed
 *   sign-in).
 *
 * Reach, which nothing enforces: it reads the checkout. It writes `apps/web/_fresh/parity/` (Vite
 * writes the two builds there). It runs Vite's build and the two servers, which inherit its
 * environment. It talks to 127.0.0.1, and to the origins `--url` and `--against` name. It sends
 * them `GET`s only, apart from a local sign-in.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { gzipSync } from "node:zlib";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { buildRouteTable, type RouteEntry } from "@features/http/core/route-table.ts";
import { parse } from "@projective/render/serialize";
import { isEntryPoint, runCommand, serveFlags } from "./script-runtime.ts";
import { isLocal, readSession, walkTarget } from "./walk-target.ts";

// #region Paths

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ROUTES_DIR = fileURLToPath(new URL("../apps/web/routes", import.meta.url));
const PARITY_DIR = "apps/web/_fresh/parity";
const ROUTE_EXT = /\.(?:tsx?|jsx?)$/;
const TEST_FILE = /[._]test\.(?:[tj]sx?|[mc][tj]s)$/;

/** The two builds compared: the one saved before a change, and the tree's. */
export type Side = "base" | "head";
const SIDES: readonly Side[] = ["base", "head"];

const outDir = (side: Side) => `${PARITY_DIR}/${side}`;

// #endregion

// #region Flags

interface Flags {
	saveBase: boolean;
	skipBuild: boolean;
	personas: string[];
	routes: string[];
	concurrency: number;
	ports: Record<Side, number>;
	/** A running server to ask as head, in place of the tree's build. */
	url: URL | null;
	/** A running server to ask as base; `null` with a `url` judges that server alone. */
	against: URL | null;
	/** A Playwright storage state signed in on `url`. */
	session: string | null;
	jsGate: boolean;
	verbose: boolean;
	dump: boolean;
}

const DEFAULT_PERSONAS = ["noor", "marisdelacroix"];

/** Read the flags, or throw a message for exit 2. */
export function parseFlags(args: readonly string[]): Flags {
	const flags: Flags = {
		saveBase: false,
		skipBuild: false,
		personas: [],
		routes: [],
		concurrency: 2,
		ports: { base: 13911, head: 13912 },
		url: null,
		against: null,
		session: null,
		jsGate: false,
		verbose: false,
		dump: false,
	};
	let guestOnly = false;
	for (let i = 0; i < args.length; i++) {
		const flag = args[i];
		const value = () => {
			const v = args[++i];
			if (v === undefined) throw new Error(`${flag} needs a value`);
			return v;
		};
		if (flag === "--save-base") flags.saveBase = true;
		else if (flag === "--skip-build") flags.skipBuild = true;
		else if (flag === "--as") flags.personas.push(value());
		else if (flag === "--guest-only") guestOnly = true;
		else if (flag === "--route") flags.routes.push(value());
		else if (flag === "--concurrency") flags.concurrency = Number(value());
		else if (flag === "--ports") {
			const [base, head] = value().split(",").map(Number);
			flags.ports = { base, head };
		} else if (flag === "--url") flags.url = walkTarget(flag, value());
		else if (flag === "--against") flags.against = walkTarget(flag, value());
		else if (flag === "--session") flags.session = value();
		else if (flag === "--js-gate") flags.jsGate = true;
		else if (flag === "--verbose") flags.verbose = true;
		else if (flag === "--dump") flags.dump = true;
		else throw new Error(`unknown flag ${flag}`);
	}
	if (flags.saveBase && flags.skipBuild) {
		throw new Error("--save-base builds; it cannot go with --skip-build");
	}
	if (!Number.isInteger(flags.concurrency) || flags.concurrency < 1) {
		throw new Error("--concurrency must be a positive integer");
	}
	for (const port of Object.values(flags.ports)) {
		if (!Number.isInteger(port) || port < 1024 || port > 65535) {
			throw new Error("--ports takes two ports from 1024 to 65535, e.g. 13911,13912");
		}
	}
	if (flags.ports.base === flags.ports.head) {
		throw new Error("--ports must name two different ports");
	}
	if (flags.against && !flags.url) throw new Error("--against needs --url, the server to compare");
	if (flags.url && (flags.saveBase || flags.skipBuild)) {
		throw new Error("--url asks a running server; it cannot go with --save-base or --skip-build");
	}
	if (flags.session && (!flags.url || flags.against)) {
		throw new Error("--session goes with --url alone: a session belongs to one server");
	}
	const hosted = [flags.url, flags.against].some((url) => url !== null && !isLocal(url));
	if (hosted && flags.personas.length > 0) {
		throw new Error("--as signs in as a seed persona, and a hosted origin has none: use --session");
	}
	if (guestOnly || hosted) flags.personas = [];
	else if (flags.personas.length === 0) flags.personas = [...DEFAULT_PERSONAS];
	if (flags.personas.some((p) => !/^[a-z0-9_]+$/.test(p))) {
		throw new Error("--as takes a seed handle (lowercase letters, digits, underscores)");
	}
	return flags;
}

// #endregion

// #region Builds and servers

/** Build the tree as it is now into one side's folder. */
async function build(side: Side): Promise<void> {
	console.log(`page:parity: building ${side} into ${outDir(side)}`);
	const res = await runCommand(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
		cwd: ROOT,
		env: { PAGE_BUILD_OUT_DIR: outDir(side) },
	});
	if (res.code !== 0) {
		throw new Error(`the ${side} build exited ${res.code}:\n${res.stderr.slice(-2000)}`);
	}
}

/** Whether a side's build is on disk. */
async function isBuilt(side: Side): Promise<boolean> {
	return await stat(`${ROOT}${outDir(side)}/server.js`).then((s) => s.isFile(), () => false);
}

/** A running server: a build this script started, or one `--url` or `--against` names. */
interface Server {
	base: URL;
	child: ChildProcess | null;
}

/** Serve one build's `server.js` and resolve once it listens; a slow machine gets ten minutes. */
async function serve(side: Side, port: number): Promise<Server> {
	const flags = await serveFlags();
	const child = spawn(process.execPath, [
		...flags,
		"scripts/serve-build.ts",
		`${outDir(side)}/server.js`,
		String(port),
	], {
		cwd: ROOT,
		stdio: ["ignore", "pipe", "pipe"],
	});
	let log = "";
	await new Promise<void>((done, fail) => {
		const timer = setTimeout(
			() => fail(new Error(`the ${side} server never listened:\n${log}`)),
			600_000,
		);
		const read = (chunk: Buffer) => {
			log = (log + chunk.toString("utf8")).slice(-4000);
			if (/Listening on/.test(log)) {
				clearTimeout(timer);
				done();
			}
		};
		child.stdout?.on("data", read);
		child.stderr?.on("data", read);
		child.once("error", (error) => {
			clearTimeout(timer);
			fail(error);
		});
		child.once("exit", (code) => {
			clearTimeout(timer);
			fail(new Error(`the ${side} server exited ${code}:\n${log}`));
		});
	});
	return { base: new URL(`http://127.0.0.1:${port}`), child };
}

// #endregion

// #region Routes

/** Every page route, in the table's precedence order (statics first). */
async function pageRoutes(): Promise<RouteEntry[]> {
	const rels = (await readdir(ROUTES_DIR, { recursive: true }))
		.map((rel) => `/${rel.replaceAll("\\", "/")}`)
		.filter((rel) => !rel.startsWith("/api/") && ROUTE_EXT.test(rel) && !TEST_FILE.test(rel));
	const routes: Record<string, () => Promise<unknown>> = {};
	for (const rel of rels) routes[`/routes${rel}`] = () => Promise.resolve({});
	return buildRouteTable({ root: "/routes", scope: "", routes, middlewares: {} }).routes;
}

/** Whether `route` matches `pathname` segment by segment (a catch-all takes one or more). */
export function matches(route: RouteEntry, pathname: string): boolean {
	const parts = pathname.split("/").filter(Boolean);
	const segs = route.segments;
	for (let i = 0; i < segs.length; i++) {
		const seg = segs[i];
		if (seg.kind === "catchAll") return parts.length > i;
		if (i >= parts.length) return false;
		if (seg.kind === "static" && seg.text !== parts[i]) return false;
	}
	return parts.length === segs.length;
}

/** The route the table sends `pathname` to: the first match in precedence order. */
function routeFor(routes: RouteEntry[], pathname: string): RouteEntry | undefined {
	return routes.find((r) => matches(r, pathname));
}

/** The URL a route is asked at when no seeded link reaches it. */
function unseededPath(route: RouteEntry): string {
	return "/" +
		route.segments.map((s) =>
			s.kind === "static" ? s.text : s.kind === "param" ? "parity-unseeded" : "parity/unseeded"
		).join("/");
}

/** Same-site page paths an answer links to (no `/api`, no assets, no fragments or queries). */
export function linksIn(html: string): string[] {
	const out = new Set<string>();
	for (const m of html.matchAll(/\shref="(\/[^"#?]*)/g)) {
		const path = m[1].replace(/\/+$/, "") || "/";
		if (/^\/(?:api|assets|_fresh|@vite|@fs|@id)\b|\.\w{2,5}$/.test(path) || path.startsWith("//")) {
			continue;
		}
		out.add(path);
	}
	return [...out];
}

// #endregion

// #region Normalisation

/** A booted island, named the same way in both builds: its module's name and its export. */
export interface BootedIsland {
	name: string;
	canon: string;
	file: string;
}

const BOOT_SCRIPT =
	/<script type="module" nonce="[^"]*">(import \{ boot \} from [\s\S]*?)<\/script>/;
const ISLAND_CHUNK = /\/island__([^/"]+?)-[\w-]{8}\.js$/;

/**
 * What a build calls each of its client files: an island or entry chunk by its source module
 * (`js:features/…/X.island.tsx`), a stylesheet by a hash of its contents (`css:…`). Keyed by served path.
 */
export type CanonicalAssets = ReadonlyMap<string, string>;

/**
 * The islands a page's boot script loads: it imports each as `iN` and maps the island names to
 * those in its `boot({...})` call.
 */
export function bootedIslands(
	html: string,
	assets: CanonicalAssets = new Map(),
): { islands: BootedIsland[]; props: string | null; boot: string | null } {
	const script = BOOT_SCRIPT.exec(html)?.[1];
	if (script === undefined) return { islands: [], props: null, boot: null };
	const boot = /^import \{ boot \} from "([^"]+)"/.exec(script)?.[1] ?? null;
	const locals = new Map<string, { file: string; exportName: string }>();
	for (
		const m of script.matchAll(/import (\w+|\{ ([\w$]+)(?: as ([\w$]+))? \}) from "([^"]+)";/g)
	) {
		const [, bare, named, alias, file] = m;
		if (named === "boot" && alias === undefined) continue;
		const local = alias ?? named ?? bare;
		locals.set(local, { file, exportName: named ?? "default" });
	}
	const call = /boot\((\{[^}]*\}),("(?:[^"\\]|\\.)*")\);?$/.exec(script);
	const names = new Map<string, string>();
	if (call) {
		for (const part of call[1].slice(1, -1).split(",").filter(Boolean)) {
			const [key, value] = part.split(":");
			const name = key.replace(/^"|"$/g, "");
			names.set(name, value ?? name);
		}
	}
	const islands: BootedIsland[] = [];
	for (const [name, local] of names) {
		const found = locals.get(local);
		if (!found) continue;
		const file = found.file.split("?")[0];
		const mod = assets.get(file) ?? ISLAND_CHUNK.exec(file)?.[1] ?? file;
		islands.push({ name, canon: `${mod}#${found.exportName}`, file: found.file });
	}
	return { islands, props: call ? call[2] : null, boot };
}

/** The custom types a boot payload carries, read as plain tagged values. */
const PROP_TYPES = {
	Slot: (value: unknown) => ({ "@slot": value }),
	Signal: (value: unknown) => ({ "@signal": value }),
	Computed: (value: unknown) => ({ "@computed": value }),
};

/** A decoded value written out whole, every type the serialiser carries tagged, cycles cut. */
function canonicalValue(value: unknown, path: Set<unknown> = new Set()): string {
	if (value === undefined) return "@undefined";
	if (typeof value === "number") {
		return Object.is(value, -0) ? "@-0" : Number.isFinite(value) ? String(value) : `@${value}`;
	}
	if (typeof value === "bigint") return `@${value}n`;
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (path.has(value)) return "@cycle";
	path.add(value);
	try {
		if (value instanceof Date) return `@date(${value.toISOString()})`;
		if (value instanceof URL || value instanceof RegExp) {
			return `@${value.constructor.name}(${String(value)})`;
		}
		if (value instanceof Uint8Array) return `@bytes(${[...value].join(",")})`;
		if (value instanceof Set) {
			return `@set[${[...value].map((v) => canonicalValue(v, path)).join(",")}]`;
		}
		if (value instanceof Map) {
			return `@map{${
				[...value].map(([k, v]) => `${canonicalValue(k, path)}:${canonicalValue(v, path)}`).join(
					",",
				)
			}}`;
		}
		if (Array.isArray(value)) {
			return `[${
				Array.from({ length: value.length }, (_, i) =>
					i in value ? canonicalValue(value[i], path) : "@hole").join(",")
			}]`;
		}
		return `{${
			Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}:${canonicalValue(v, path)}`).join(
				",",
			)
		}}`;
	} finally {
		path.delete(value);
	}
}

/** The boot payload as the islands receive it: each island's props, decoded and written out whole. */
export function canonicalProps(literal: string | null): string {
	if (literal === null) return "";
	try {
		const entries = parse<{ props?: unknown }[]>(JSON.parse(literal) as string, PROP_TYPES);
		return canonicalValue(entries.map((entry) => entry.props));
	} catch {
		return literal;
	}
}

const VOID_TAG = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;
const ATTRIBUTE = /([^\s"'>\/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;

/**
 * One start tag in one form: names lowercased, void tags unclosed and `=""` written bare, which
 * HTML parses the same. Every other difference is kept.
 */
function normaliseTag(tag: string, attrs: string, selfClosing: string): string {
	const kept: string[] = [];
	for (const m of attrs.matchAll(ATTRIBUTE)) {
		const name = m[1].toLowerCase();
		const value = m[2];
		kept.push(value === undefined || value === '""' ? name : `${name}=${value}`);
	}
	const close = selfClosing && !VOID_TAG.test(tag) ? "/" : "";
	return `<${tag.toLowerCase()}${kept.length ? " " + kept.join(" ") : ""}${close}>`;
}

const START_TAG =
	/<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const RAW_TEXT = /(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi;

/**
 * A uuid, masked only in an island marker's key: a page that keys an island by a value minted per
 * request (`crypto.randomUUID()`) writes a new one into every answer. Anywhere else a uuid names an
 * entity, and is compared.
 */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Client file URLs in their build-neutral names; the page's boot entry as `js:@boot`. */
export function canonicalUrls(
	text: string,
	assets: CanonicalAssets,
	boot: string | null = null,
): string {
	return text.replace(
		/\/assets\/[^"'\s)?,>]+/g,
		(url) => url === boot?.split("?")[0] ? "js:@boot" : assets.get(url) ?? url,
	);
}

/** Mask what differs between any two builds or requests: hashes, build ids, nonces, clocks, Preact's `useId`. */
export function maskVolatile(text: string): string {
	return text
		.replace(/(\/assets\/[\w./-]*?)-[\w-]{8}(\.(?:js|css|wasm|woff2?|ttf|svg|png|json))/g, "$1-H$2")
		.replace(/__frsh_c=[\w-]+/g, "__frsh_c=B")
		.replace(/\snonce="[^"]*"/g, ' nonce="N"')
		.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, "<ts>")
		.replace(/\bP\d+-\d+\b/g, "<id>")
		.replace(/\b(?:1[6-9]|2[01])\d{11}\b/g, "<ms>");
}

/**
 * The attributes that hold an id or a list of ids: an element's own, and those that point at one.
 * A pointer counts because its target may render only in the browser (a menu's `aria-controls`).
 */
const ID_REFERENCE =
	/\s(?:id|for|aria-(?:controls|describedby|labelledby|activedescendant|owns|details|errormessage|flowto))="([^"]+)"/g;

/**
 * `@projective/ui`'s own `useId` (`packages/ui/fields/core/ids.ts`) numbers ids from a counter that
 * lives as long as the server process, so the same id differs between any two answers. Each
 * `<prefix>-<n>` an `id` attribute, or an attribute pointing at an id ({@link ID_REFERENCE}),
 * carries is renumbered `<prefix>-#<k>`, k counting from 1 in document order, everywhere it
 * appears, in island props too.
 */
export function renumberIds(html: string): string {
	const stems = new Map<string, string>();
	for (const m of html.matchAll(ID_REFERENCE)) {
		for (const value of m[1].split(/\s+/)) {
			const stem = /^([a-z][\w]*(?:-[a-z][\w]*)*)-(\d+)(?=$|-[a-z])/i.exec(value);
			if (stem && !stems.has(stem[0])) stems.set(stem[0], `${stem[1]}-#${stems.size + 1}`);
		}
	}
	if (stems.size === 0) return html;
	const any = new RegExp(
		`(?<![\\w-])(?:${[...stems.keys()].map(escapeRegExp).join("|")})(?!\\d)`,
		"g",
	);
	return html.replace(any, (stem) => stems.get(stem)!);
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A page's HTML in the one form both builds are compared in: islands and the boot script named by
 * module, volatile values masked, one tag per line.
 */
export function normaliseHtml(html: string, assets: CanonicalAssets = new Map()): string {
	const { islands, props, boot } = bootedIslands(html, assets);
	const canon = new Map(islands.map((i) => [i.name, i.canon]));
	let out = html.replace(BOOT_SCRIPT, () => {
		const set = [...new Set(islands.map((i) => i.canon))].sort().join(" ");
		return `<script boot>${set} ${canonicalProps(props)}</script>`;
	});
	out = out.replace(
		/<!--pj:island:([^:>]*):(\d+):([^>]*?)-->/g,
		(_, name: string, i: string, key: string) =>
			`<!--pj:island:${canon.get(name) ?? `?${name}`}:${i}:${key.replace(UUID, "<uuid>")}-->`,
	);
	const raws: string[] = [];
	out = out.replace(RAW_TEXT, (_, open: string, _tag: string, body: string, close: string) => {
		raws.push(body);
		return `${open}\uE000${raws.length - 1}\uE000${close}`;
	});
	out = out.replace(
		START_TAG,
		(_, tag: string, attrs: string, slash: string) => normaliseTag(tag, attrs, slash),
	);
	out = out.replaceAll("&#39;", "'");
	out = canonicalUrls(out, assets, boot);
	out = out.replace(/\uE000(\d+)\uE000/g, (_, i: string) => raws[Number(i)]);
	return renumberIds(maskVolatile(out)).replace(/>\s*</g, ">\n<");
}

/** One run of lines that differ: `a[a..aEnd)` was replaced by `b[b..bEnd)`; an empty range is an insertion point. */
export interface Hunk {
	a: number;
	aEnd: number;
	b: number;
	bEnd: number;
}

/** Past this many edits two documents are reported as wholly different. */
const MAX_EDITS = 4000;

/**
 * The runs of lines that differ between `a` and `b`, in order: Myers' shortest edit script, so a
 * line that moved counts as a difference. Over {@link MAX_EDITS} edits it is one hunk of everything.
 */
export function diffHunks(a: readonly string[], b: readonly string[]): Hunk[] {
	const n = a.length;
	const m = b.length;
	const max = Math.min(n + m, MAX_EDITS);
	const offset = max + 1;
	const v = new Int32Array(2 * max + 3);
	const trace: Int32Array[] = [];
	let found = n === 0 && m === 0;
	for (let d = 0; d <= max && !found; d++) {
		trace.push(v.slice(offset - d - 1, offset + d + 2));
		for (let k = -d; k <= d; k += 2) {
			let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
				? v[offset + k + 1]
				: v[offset + k - 1] + 1;
			let y = x - k;
			while (x < n && y < m && a[x] === b[y]) {
				x++;
				y++;
			}
			v[offset + k] = x;
			if (x >= n && y >= m) {
				found = true;
				break;
			}
		}
	}
	if (!found) return [{ a: 0, aEnd: n, b: 0, bEnd: m }];
	const ops: ("=" | "-" | "+")[] = [];
	let x = n;
	let y = m;
	for (let d = trace.length - 1; d >= 0; d--) {
		const at = (k: number) => trace[d][k + d + 1];
		const k = x - y;
		const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
		const prevX = d === 0 ? 0 : at(prevK);
		const prevY = d === 0 ? 0 : prevX - prevK;
		while (x > prevX && y > prevY) {
			ops.push("=");
			x--;
			y--;
		}
		if (d > 0) ops.push(x === prevX ? "+" : "-");
		x = prevX;
		y = prevY;
	}
	ops.reverse();
	const hunks: Hunk[] = [];
	let i = 0;
	let j = 0;
	for (let o = 0; o < ops.length;) {
		if (ops[o] === "=") {
			i++;
			j++;
			o++;
			continue;
		}
		const hunk: Hunk = { a: i, aEnd: i, b: j, bEnd: j };
		for (; o < ops.length && ops[o] !== "="; o++) {
			if (ops[o] === "-") hunk.aEnd = ++i;
			else hunk.bEnd = ++j;
		}
		hunks.push(hunk);
	}
	return hunks;
}

// #endregion

// #region JS bytes

interface ManifestChunk {
	file: string;
	src?: string;
	isEntry?: boolean;
	css?: string[];
	imports?: string[];
}

/** One side's client files, by served path (`/assets/x.js`). */
interface ClientBuild {
	/** {@link CanonicalAssets}, filled as {@link ClientBuild.learn} meets a page's stylesheets. */
	canonical: Map<string, string>;
	sizes: Map<string, { raw: number; gzip: number }>;
	/** The bytes of one client file. */
	read(file: string): Promise<Buffer>;
	/** The client files one statically imports; none for a file this build does not hold. */
	imports(file: string): Promise<string[]>;
	/** Names the stylesheets a page links. */
	learn(html: string): Promise<void>;
}

const cssName = (bytes: Buffer) =>
	`css:${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}`;

/** A build on disk, read through its manifest, which names every file before a page asks for it. */
async function builtClient(side: Side): Promise<ClientBuild> {
	const path = `${ROOT}${outDir(side)}/client/.vite/manifest.json`;
	const manifest = JSON.parse(await readFile(path, "utf8")) as Record<string, ManifestChunk>;
	const byFile = new Map(Object.values(manifest).map((c) => [`/${c.file}`, c]));
	const canonical = new Map<string, string>();
	const css = new Set<string>();
	for (const chunk of Object.values(manifest)) {
		if (chunk.isEntry && chunk.src) canonical.set(`/${chunk.file}`, `js:${chunk.src}`);
		if (chunk.file.endsWith(".css")) css.add(chunk.file);
		for (const file of chunk.css ?? []) css.add(file);
	}
	const read = (file: string) => readFile(`${ROOT}${outDir(side)}/client${file}`);
	for (const file of css) canonical.set(`/${file}`, cssName(await read(`/${file}`)));
	return {
		canonical,
		sizes: new Map(),
		read,
		imports: (file) =>
			Promise.resolve(
				(byFile.get(file)?.imports ?? []).flatMap((key) =>
					manifest[key] ? [`/${manifest[key].file}`] : []
				),
			),
		learn: () => Promise.resolve(),
	};
}

/** The client files a module statically imports, as paths on the server; `import()` is left out. */
export function staticImports(source: string, file: string): string[] {
	const out = new Set<string>();
	for (const m of source.matchAll(/\b(?:from|import)\s*"([^"]+\.js)"/g)) {
		out.add(new URL(m[1], new URL(file, ORIGIN)).pathname);
	}
	return [...out];
}

/**
 * A running server's client files, read over HTTP: it publishes no manifest, so an island keeps its
 * chunk's name ({@link ISLAND_CHUNK}) and a stylesheet is named by its bytes when a page first links it.
 */
function servedClient(base: URL): ClientBuild {
	const canonical = new Map<string, string>();
	const files = new Map<string, Promise<Buffer>>();
	const read = (file: string) => {
		let bytes = files.get(file);
		if (!bytes) {
			bytes = send(base, file).then((res) => {
				if (res.status !== 200) throw new Error(`${file} answered ${res.status}`);
				return res.body;
			});
			files.set(file, bytes);
		}
		return bytes;
	};
	return {
		canonical,
		sizes: new Map(),
		read,
		imports: async (file) => staticImports((await read(file)).toString("utf8"), file),
		async learn(html) {
			for (const [file] of html.matchAll(/\/assets\/[^"'\s)?,>]+\.css/g)) {
				if (canonical.has(file)) continue;
				const bytes = await read(file).catch(() => null);
				if (bytes) canonical.set(file, cssName(bytes));
			}
		},
	};
}

async function sizeOf(build: ClientBuild, file: string) {
	const known = build.sizes.get(file);
	if (known) return known;
	const bytes = await build.read(file);
	const size = { raw: bytes.byteLength, gzip: gzipSync(bytes).byteLength };
	build.sizes.set(file, size);
	return size;
}

/** The page's module scripts: `src` attributes and the static imports of inline module scripts. */
export function moduleEntries(html: string): string[] {
	const out = new Set<string>();
	for (const m of html.matchAll(/<script\b[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/g)) {
		const src = /\ssrc="([^"]+)"/.exec(m[0])?.[1];
		if (src) out.add(src.split("?")[0]);
		for (const imp of m[1].matchAll(/\bfrom\s*"([^"]+)"/g)) out.add(imp[1].split("?")[0]);
	}
	return [...out];
}

/** The stylesheets and preloaded modules a page links. */
export function linkedFiles(html: string): string[] {
	const out = new Set<string>();
	for (const [tag] of html.matchAll(/<link\b[^>]*>/g)) {
		if (!/\srel="(?:stylesheet|modulepreload)"/.test(tag)) continue;
		const href = /\shref="(\/assets\/[^"?]+)/.exec(tag)?.[1];
		if (href) out.add(href);
	}
	return [...out];
}

/** The client files a page names that its server does not hold: a page that cannot boot or style itself. */
async function missingFiles(build: ClientBuild, answer: Answer): Promise<string[]> {
	const named = [
		...answer.entries.filter((e) => e.startsWith("/assets/")),
		...linkedFiles(answer.html),
	];
	const found = await Promise.all(
		named.map((file) => build.read(file).then(() => true, () => false)),
	);
	return named.filter((_, i) => !found[i]);
}

/** The bytes of a page's modules, over every file they statically import. */
interface JsBytes {
	raw: number;
	gzip: number;
	files: number;
}

/** Raw and gzipped bytes of the static import closure of `entries`; a missing file counts nothing. */
async function jsBytes(build: ClientBuild, entries: string[]): Promise<JsBytes> {
	const seen = new Set<string>();
	const walk = async (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		for (const next of await build.imports(file).catch(() => [])) await walk(next);
	};
	for (const entry of entries) if (entry.startsWith("/assets/")) await walk(entry);
	const total: JsBytes = { raw: 0, gzip: 0, files: 0 };
	for (const file of seen) {
		const size = await sizeOf(build, file).catch(() => null);
		if (size === null) continue;
		total.raw += size.raw;
		total.gzip += size.gzip;
		total.files++;
	}
	return total;
}

// #endregion

// #region Requests

/** One side's answer, as compared. */
interface Answer {
	assets: CanonicalAssets;
	status: number;
	headers: Map<string, string>;
	html: string;
	islands: string[];
	links: string[];
	entries: string[];
}

/** Left out of the comparison: what differs per request, and what the connection, not the app, writes. */
const VOLATILE_HEADERS = new Set([
	"connection",
	"date",
	"keep-alive",
	"content-length",
	"transfer-encoding",
	"x-request-id",
	"request-id",
	"server-timing",
]);

/** A signed-in identity's cookies, kept current from each answer's `Set-Cookie`. */
class CookieJar {
	readonly #values = new Map<string, string>();
	constructor(setCookies: string[] = []) {
		this.update(setCookies);
	}
	update(setCookies: string[]) {
		for (const line of setCookies) {
			const pair = line.split(";")[0];
			const at = pair.indexOf("=");
			if (at > 0) this.#values.set(pair.slice(0, at), pair.slice(at + 1));
		}
	}
	header(): string {
		return [...this.#values].filter(([, v]) => v !== "").map(([k, v]) => `${k}=${v}`).join("; ");
	}
}

/**
 * The one origin both local servers are asked as. Each listens on a port of its own, so without one
 * `Host` every canonical URL, and every hash of one (a PDF's `ETag`), would differ by the port. A
 * hosted server is asked under its own name, and its answers are read with its origin written as this.
 */
export const ORIGIN = "http://127.0.0.1:13900";

/** The origin `base` is asked as. */
const askedAs = (base: URL) => isLocal(base) ? ORIGIN : base.origin;

/** What one request answered, read whole. */
interface Reply {
	status: number;
	headers: Headers;
	body: Buffer;
	text: string;
}

/**
 * One request to `base`, sent with `Host` set to {@link askedAs}'s, which `fetch` will not send.
 * No `Accept-Encoding`, so the body comes back as written; redirects are not followed.
 */
function send(
	base: URL,
	path: string,
	init: { method?: string; headers?: Record<string, string>; body?: string } = {},
) {
	return new Promise<Reply>((resolve, reject) => {
		const request = base.protocol === "https:" ? httpsRequest : httpRequest;
		const req = request({
			host: base.hostname.replace(/^\[|\]$/g, ""),
			port: base.port,
			path,
			method: init.method ?? "GET",
			headers: { ...init.headers, host: new URL(askedAs(base)).host },
		}, (res) => {
			const chunks: Buffer[] = [];
			res.on("data", (chunk: Buffer) => chunks.push(chunk));
			res.on("error", reject);
			res.on("end", () => {
				const headers = new Headers();
				for (const [name, value] of Object.entries(res.headers)) {
					for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
						headers.append(name, one);
					}
				}
				const body = Buffer.concat(chunks);
				resolve({ status: res.statusCode ?? 0, headers, body, text: body.toString("utf8") });
			});
		});
		req.on("error", reject);
		req.end(init.body);
	});
}

async function ask(
	base: URL,
	path: string,
	jar: CookieJar | null,
	build: ClientBuild,
): Promise<Answer> {
	const headers: Record<string, string> = { accept: "text/html", "accept-language": "en-GB" };
	if (jar) headers.cookie = jar.header();
	const res = await send(base, path, { headers });
	const own = (text: string) => text.replaceAll(askedAs(base), ORIGIN);
	const html = own(res.text);
	jar?.update(res.headers.getSetCookie());
	await build.learn(html);
	const booted = bootedIslands(html, build.canonical);
	const kept = new Map<string, string>();
	for (const [name, written] of res.headers) {
		if (VOLATILE_HEADERS.has(name)) continue;
		const value = own(written);
		if (name === "set-cookie") {
			kept.set(
				name,
				res.headers.getSetCookie().map((c) => c.slice(0, c.indexOf("="))).sort().join(", "),
			);
		} else if (name === "link") {
			const urls = canonicalUrls(value, build.canonical, booted.boot);
			kept.set(name, maskVolatile(urls).split(/,\s*(?=<)/).sort().join(", "));
		} else kept.set(name, maskVolatile(value));
	}
	return {
		assets: build.canonical,
		status: res.status,
		headers: kept,
		html,
		islands: [...new Set(booted.islands.map((i) => i.canon))].sort(),
		links: linksIn(html),
		entries: moduleEntries(html),
	};
}

/**
 * What moved between two of base's own answers to one request: header names, and the lines of the
 * first answer the second replaced (`lines`), or inserted lines before (`gaps`), by position.
 */
export interface Noise {
	headers: Set<string>;
	lines: Set<number>;
	gaps: Set<number>;
}

const QUIET: Noise = { headers: new Set(), lines: new Set(), gaps: new Set() };

/** The noise between two answers from the same side: whatever changed by itself. */
function noiseOf(a: Answer, b: Answer): Noise {
	const headers = new Set<string>();
	for (const name of new Set([...a.headers.keys(), ...b.headers.keys()])) {
		if (a.headers.get(name) !== b.headers.get(name)) headers.add(name);
	}
	if (a.status !== b.status) headers.add(":status");
	const noise: Noise = { headers, lines: new Set(), gaps: new Set() };
	const left = normaliseHtml(a.html, a.assets).split("\n");
	const right = normaliseHtml(b.html, b.assets).split("\n");
	for (const hunk of diffHunks(left, right)) {
		if (hunk.a === hunk.aEnd) noise.gaps.add(hunk.a);
		for (let i = hunk.a; i < hunk.aEnd; i++) noise.lines.add(i);
	}
	return noise;
}

/** Whether every line a hunk replaces moved between base's two answers too. */
function excused(hunk: Hunk, noise: Noise): boolean {
	if (hunk.a === hunk.aEnd) {
		return noise.gaps.has(hunk.a) || noise.lines.has(hunk.a - 1) || noise.lines.has(hunk.a);
	}
	for (let i = hunk.a; i < hunk.aEnd; i++) if (!noise.lines.has(i)) return false;
	return true;
}

const SAMPLE_LINES = 6;

/** What one comparison found: the differences, and the lines let off as base's own noise. */
export interface Comparison {
	notes: string[];
	excusedLines: number;
}

/**
 * What differs between base's answer `a` and head's answer `b`, leaving out what `noise` says moves
 * by itself: those headers, and each run of lines that only replaces lines base's second answer
 * replaced too. Lines are compared in order.
 */
export function differences(a: Answer, b: Answer, noise: Noise = QUIET): Comparison {
	const notes: string[] = [];
	if (a.status !== b.status && !noise.headers.has(":status")) {
		notes.push(`status ${a.status} → ${b.status}`);
	}
	for (const name of [...new Set([...a.headers.keys(), ...b.headers.keys()])].sort()) {
		const left = a.headers.get(name);
		const right = b.headers.get(name);
		if (left !== right && !noise.headers.has(name)) {
			notes.push(`header ${name}: ${left ?? "(none)"} → ${right ?? "(none)"}`);
		}
	}
	const left = normaliseHtml(a.html, a.assets).split("\n");
	const right = normaliseHtml(b.html, b.assets).split("\n");
	const bootAt = left.findIndex((line) => line.startsWith("<script boot>"));
	const missing = a.islands.filter((i) => !b.islands.includes(i));
	const added = b.islands.filter((i) => !a.islands.includes(i));
	if ((missing.length || added.length) && !(bootAt >= 0 && noise.lines.has(bootAt))) {
		notes.push(
			`islands: missing ${missing.join(" ") || "none"} · added ${added.join(" ") || "none"}`,
		);
	}
	let excusedLines = 0;
	const shown: string[] = [];
	let differing = 0;
	for (const hunk of diffHunks(left, right)) {
		if (excused(hunk, noise)) {
			excusedLines += Math.max(hunk.aEnd - hunk.a, hunk.bEnd - hunk.b);
			continue;
		}
		differing += (hunk.aEnd - hunk.a) + (hunk.bEnd - hunk.b);
		if (shown.length >= SAMPLE_LINES * 2) continue;
		for (const line of left.slice(hunk.a, Math.min(hunk.aEnd, hunk.a + SAMPLE_LINES))) {
			shown.push(`  base ${hunk.a + 1}: ${line.slice(0, 240)}`);
		}
		for (const line of right.slice(hunk.b, Math.min(hunk.bEnd, hunk.b + SAMPLE_LINES))) {
			shown.push(`  head ${hunk.b + 1}: ${line.slice(0, 240)}`);
		}
	}
	if (differing > 0) notes.push(`html: ${differing} lines differ`, ...shown);
	return { notes, excusedLines };
}

/** Run `task` over `items` with at most `limit` in flight, results in input order. */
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

// #region Sign-in

/** The dev password: `E2E_PASSWORD`, else the one Seed.md documents (as the e2e specs read it). */
async function devPassword(): Promise<string> {
	const env = process.env.E2E_PASSWORD;
	if (env) return env;
	const seed = await readFile(`${ROOT}documentation/database/Seed.md`, "utf8");
	const match = seed.match(/uses the password \*\*`([^`]+)`\*\*/);
	if (!match) throw new Error("set E2E_PASSWORD: Seed.md no longer documents the dev password");
	return match[1];
}

/** Sign in as a seed persona, as the e2e specs do, and return its cookies. */
async function signIn(base: URL, persona: string): Promise<CookieJar> {
	const res = await send(base, "/api/auth/login", {
		method: "POST",
		headers: { "content-type": "application/json", origin: ORIGIN },
		body: JSON.stringify({
			identifier: `${persona}@projective.dev`,
			password: await devPassword(),
			// Cloudflare's Turnstile test token; the local GoTrue runs the always-pass test secret (#447).
			captchaToken: "XXXX.DUMMY.TOKEN.XXXX",
		}),
	});
	if (res.status !== 200) throw new Error(`sign-in as ${persona} answered ${res.status}`);
	return new CookieJar(res.headers.getSetCookie());
}

// #endregion

// #region Run

/**
 * The outcome of one case: `ok` the same; `volatile` the same once lines base's own two answers
 * disagree on are let off; `diff` anything else.
 */
export type Verdict = "ok" | "volatile" | "diff";

interface CaseResult {
	identity: string;
	route: string;
	path: string;
	seeded: boolean;
	verdict: Verdict;
	status: number;
	notes: string[];
	/** Lines let off because base's two answers differed there too. */
	excusedLines: number;
	/** `base` is `null` when one server is judged alone. */
	js: { base: JsBytes | null; head: JsBytes };
}

/** Write each side's normalised HTML under `apps/web/_fresh/parity/dump/<identity>/`, to diff by hand. */
async function dump(
	identity: string,
	path: string,
	answers: Record<string, Answer>,
): Promise<void> {
	const dir = `${ROOT}${PARITY_DIR}/dump/${identity}`;
	await mkdir(dir, { recursive: true });
	const slug = path.replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "root";
	for (const [side, answer] of Object.entries(answers)) {
		await writeFile(`${dir}/${slug}.${side}.html`, normaliseHtml(answer.html, answer.assets));
	}
}

/** A server and its client files. */
interface Asked {
	server: Server;
	build: ClientBuild;
}

interface Run {
	/** `null` when head is judged alone ({@link faults}). */
	base: Asked | null;
	head: Asked;
	routes: RouteEntry[];
	flags: Flags;
}

/** What is wrong with one answer by itself, with no second server to compare it with. */
export function faults(answer: Pick<Answer, "status" | "headers" | "html">): string[] {
	const notes: string[] = [];
	if (answer.status >= 500) notes.push(`status ${answer.status}`);
	if (/^text\/html\b/.test(answer.headers.get("content-type") ?? "")) {
		if (!answer.html.trimEnd().endsWith("</html>")) notes.push("the document is cut short");
		if (answer.html.includes("<!--pj:island:") && !BOOT_SCRIPT.test(answer.html)) {
			notes.push("islands and no boot script");
		}
	}
	return notes;
}

async function runCase(
	run: Run,
	identity: string,
	jar: CookieJar | null,
	route: RouteEntry,
	path: string,
	seeded: boolean,
) {
	const { base, head } = run;
	if (base === null) {
		const answer = await ask(head.server.base, path, jar, head.build);
		const missing = await missingFiles(head.build, answer);
		const notes = [...faults(answer), ...missing.map((file) => `names ${file}, which is missing`)];
		if (run.flags.dump) await dump(identity, path, { head: answer });
		const result: CaseResult = {
			identity,
			route: route.id,
			path,
			seeded,
			verdict: notes.length > 0 ? "diff" : "ok",
			status: answer.status,
			notes,
			excusedLines: 0,
			js: { base: null, head: await jsBytes(head.build, answer.entries) },
		};
		return { result, links: answer.links };
	}
	const first = await ask(base.server.base, path, jar, base.build);
	const changed = await ask(head.server.base, path, jar, head.build);
	const again = await ask(base.server.base, path, jar, base.build);
	const noise = noiseOf(first, again);
	const { notes, excusedLines } = differences(first, changed, noise);
	const volatile = noise.headers.size > 0 || excusedLines > 0;
	if (run.flags.dump) {
		await dump(identity, path, { base: first, head: changed, "base-again": again });
	}
	const js = {
		base: await jsBytes(base.build, first.entries),
		head: await jsBytes(head.build, changed.entries),
	};
	for (const file of await missingFiles(head.build, changed)) {
		notes.push(`head names ${file}, which is missing`);
	}
	if (run.flags.jsGate && js.head.gzip > js.base.gzip) {
		notes.push(`js: head ${js.head.gzip} B gzipped > base ${js.base.gzip} B`);
	}
	const verdict: Verdict = notes.length > 0 ? "diff" : volatile ? "volatile" : "ok";
	const result: CaseResult = {
		identity,
		route: route.id,
		path,
		seeded,
		verdict,
		status: first.status,
		notes,
		excusedLines,
		js,
	};
	return { result, links: [...first.links, ...again.links] };
}

/** Every page route for one identity: the routes without params first, then those their links reach. */
async function runIdentity(
	run: Run,
	identity: string,
	jar: CookieJar | null,
): Promise<CaseResult[]> {
	const wanted = run.routes.filter((r) =>
		run.flags.routes.length === 0 || run.flags.routes.some((t) => r.id.includes(t))
	);
	const done = new Set<string>();
	const results: CaseResult[] = [];
	const linked = new Map<string, string>();
	let batch = wanted.filter((r) => r.kind === "static").map((r) => ({
		route: r,
		path: unseededPath(r),
		seeded: true,
	}));
	for (let round = 0; round < 4 && batch.length > 0; round++) {
		const answers = await pool(
			batch,
			run.flags.concurrency,
			(c) => runCase(run, identity, jar, c.route, c.path, c.seeded),
		);
		for (const { result, links } of answers) {
			done.add(result.route);
			results.push(result);
			for (const link of links) {
				const target = routeFor(run.routes, link);
				if (target && target.kind !== "static" && !linked.has(target.id)) {
					linked.set(target.id, link);
				}
			}
		}
		batch = wanted.filter((r) => !done.has(r.id) && linked.has(r.id))
			.map((r) => ({ route: r, path: linked.get(r.id)!, seeded: true }));
	}
	const rest = wanted.filter((r) => !done.has(r.id)).map((r) => ({
		route: r,
		path: unseededPath(r),
		seeded: false,
	}));
	for (
		const { result } of await pool(
			rest,
			run.flags.concurrency,
			(c) => runCase(run, identity, jar, c.route, c.path, c.seeded),
		)
	) {
		results.push(result);
	}
	return results;
}

// #region Static files

/** One static-file request, asked of both servers. */
interface StaticProbe {
	label: string;
	method?: string;
	/** The path; `{build}` is each side's build id, `{boot}` and `{css}` a client file of each build. */
	path: string;
	/** Send the `ETag` of this probe's first answer back as `If-None-Match`. */
	revalidate?: boolean;
}

/** What the static file server decides per request: kinds of file, methods, pinning, revalidation. */
const STATIC_PROBES: readonly StaticProbe[] = [
	{ label: "a /static file", path: "/logo.svg" },
	{ label: "a /static file, revalidated", path: "/logo.svg", revalidate: true },
	{ label: "a /static file, HEAD", method: "HEAD", path: "/logo.svg" },
	{ label: "a /static file, POST", method: "POST", path: "/logo.svg" },
	{ label: "a /static file pinned to this build", path: "/logo.svg?__frsh_c={build}" },
	{ label: "a /static file pinned to another build", path: "/logo.svg?__frsh_c=0000000000&x=1" },
	{ label: "a nested /static file", path: "/test_images/banner_1.jpg" },
	{ label: "a manifest", path: "/manifest.webmanifest" },
	{ label: "the service worker", path: "/sw.js" },
	{ label: "favicon.ico", path: "/favicon.ico" },
	{ label: "the boot chunk", path: "{boot}" },
	{ label: "the boot chunk, revalidated", path: "{boot}", revalidate: true },
	{ label: "a stylesheet", path: "{css}" },
	{ label: "an asset that is not there", path: "/assets/parity-missing-00000000.js" },
	{ label: "an encoded path", path: "/logo%2Esvg" },
];

/** The headers a static answer is compared on; `ETag` by shape, since a hash of other bytes differs. */
const STATIC_HEADERS = [
	"cache-control",
	"content-type",
	"vary",
	"location",
	"content-encoding",
	"etag",
];

/** One static probe's outcome: what base answered, and every way head's answer differed. */
interface StaticResult {
	label: string;
	path: string;
	answer: string;
	notes: string[];
}

/** Each side's build id, read from a pinned URL on a page it serves. */
async function buildId(base: URL): Promise<string | null> {
	const page = await send(base, "/", { headers: { accept: "text/html" } });
	return /__frsh_c=([\w-]+)/.exec(page.text)?.[1] ?? null;
}

/** Compare the two builds' static serving on {@link STATIC_PROBES}; one note per difference. */
async function staticParity(run: Run): Promise<StaticResult[]> {
	const asked = SIDES.flatMap((name) => run[name] ? [[name, run[name].server.base] as const] : []);
	const sides = {} as Record<Side, { build: string; boot: string; css: string }>;
	for (const [name, origin] of asked) {
		const page = await send(origin, "/", { headers: { accept: "text/html" } });
		const boot = bootedIslands(page.text).boot ?? "";
		const css = /<link rel="stylesheet" href="(\/assets\/[^"?]+\.css)/.exec(page.text)?.[1] ?? "";
		sides[name] = { build: (await buildId(origin)) ?? "", boot, css };
	}
	const out: StaticResult[] = [];
	for (const probe of STATIC_PROBES) {
		const answers = {} as Record<Side, Reply & { etagShape: string }>;
		for (const [name, base] of asked) {
			const side = sides[name];
			const path = probe.path.replace("{build}", side.build).replace("{boot}", side.boot).replace(
				"{css}",
				side.css,
			);
			let headers: Record<string, string> = {};
			if (probe.revalidate) {
				const first = await send(base, path);
				headers = { "if-none-match": first.headers.get("etag") ?? "" };
			}
			const reply = await send(base, path, { method: probe.method, headers });
			const etag = reply.headers.get("etag");
			answers[name] = {
				...reply,
				etagShape: etag === null ? "(none)" : etag.replace(/"[^"]*"/, '"…"'),
			};
		}
		const notes: string[] = [];
		const { head } = answers;
		const base = run.base ? answers.base : head;
		if (head.status >= 500) notes.push(`status ${head.status}`);
		if (base.status !== head.status) notes.push(`status ${base.status} → ${head.status}`);
		for (const name of STATIC_HEADERS) {
			const pick = (a: typeof base) =>
				name === "etag" ? a.etagShape : a.headers.get(name) ?? "(none)";
			if (pick(base) !== pick(head)) notes.push(`header ${name}: ${pick(base)} → ${pick(head)}`);
		}
		if (probe.path === "/logo.svg" && !probe.method && !probe.revalidate) {
			if (base.headers.get("etag") !== head.headers.get("etag")) {
				notes.push(
					`etag of the same bytes: ${base.headers.get("etag")} → ${head.headers.get("etag")}`,
				);
			}
		}
		const answer = `${base.status} ${base.headers.get("cache-control") ?? ""} ${base.etagShape}`
			.trim();
		out.push({ label: probe.label, path: probe.path, answer, notes });
	}
	return out;
}

// #endregion

async function main(): Promise<number> {
	let flags: Flags;
	try {
		flags = parseFlags(process.argv.slice(2));
	} catch (err) {
		console.error(`page:parity: ${(err as Error).message}`);
		return 2;
	}
	const started: Server[] = [];
	try {
		if (flags.saveBase) {
			await build("base");
			console.log("page:parity: base saved; make the change, then run page:parity");
			return 0;
		}
		const running = (url: URL): Asked => ({
			server: { base: url, child: null },
			build: servedClient(url),
		});
		const built = async (side: Side): Promise<Asked> => {
			const server = await serve(side, flags.ports[side]);
			started.push(server);
			return { server, build: await builtClient(side) };
		};
		if (!flags.url) {
			if (!await isBuilt("base")) {
				throw new Error(`no base build in ${outDir("base")}: run page:parity --save-base first`);
			}
			if (!flags.skipBuild) await build("head");
		}
		const run: Run = {
			base: flags.url ? flags.against && running(flags.against) : await built("base"),
			head: flags.url ? running(flags.url) : await built("head"),
			routes: (await pageRoutes()).filter((r) => !r.id.startsWith("/api/")),
			flags,
		};

		const statics = await staticParity(run);
		for (const probe of statics) {
			console.log(
				`${(probe.notes.length ? "diff" : "ok").padEnd(8)} static ${probe.label} · ${probe.answer}`,
			);
			for (const note of probe.notes) console.log(`         ${note}`);
		}
		const identities: [string, CookieJar | null][] = [["guest", null]];
		for (const persona of flags.personas) {
			identities.push([persona, await signIn((run.base ?? run.head).server.base, persona)]);
		}
		if (flags.session && flags.url) {
			const cookies = await readSession(flags.session, flags.url);
			identities.push([
				"session",
				new CookieJar(cookies.map(({ name, value }) => `${name}=${value}`)),
			]);
		}

		const results: CaseResult[] = [];
		for (const [identity, jar] of identities) {
			console.log(`page:parity: ${run.routes.length} page routes as ${identity}`);
			results.push(...await runIdentity(run, identity, jar));
		}

		const counts: Record<Verdict, number> = { ok: 0, volatile: 0, diff: 0 };
		for (const r of results) {
			counts[r.verdict]++;
			if (r.verdict === "ok" && !flags.verbose) continue;
			const excused = r.excusedLines > 0 ? ` · ${r.excusedLines} volatile lines` : "";
			console.log(
				`${r.verdict.padEnd(8)} ${r.identity} ${r.path} · ${r.status} · ${r.route}${
					r.seeded ? "" : " (unseeded)"
				}${excused}`,
			);
			for (const note of r.notes) console.log(`         ${note}`);
		}
		const unseeded = new Set(results.filter((r) => !r.seeded).map((r) => r.route));
		const total = (side: Side) => results.reduce((n, r) => n + (r.js[side]?.gzip ?? 0), 0);
		const statuses = new Map<number, number>();
		for (const r of results) statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
		const answered = [...statuses].sort(([a], [b]) => a - b).map(([s, n]) => `${n} × ${s}`).join(
			", ",
		);
		console.log(
			run.base
				? `page:parity: ${results.length} cases · ${counts.ok} ok · ${counts.volatile} volatile · ${counts.diff} differ · ` +
					`${unseeded.size} routes no seeded link reached · JS gzipped base ${
						total("base")
					} B, head ${total("head")} B`
				: `page:parity: ${results.length} cases on ${run.head.server.base.origin} · ${counts.ok} ok · ` +
					`${counts.diff} at fault · ${answered} · ${unseeded.size} routes no link reached · ` +
					`JS gzipped ${total("head")} B`,
		);
		const growth = (r: CaseResult) => r.js.base ? r.js.head.gzip - r.js.base.gzip : 0;
		const grew = [...new Set(results.filter((r) => growth(r) > 0).map((r) => r.route))].sort();
		if (grew.length > 0) {
			console.log(
				`page:parity: head sends more JS on ${grew.length} routes, up to ${
					Math.max(...results.map(growth))
				} B gzipped (report: grew)`,
			);
		}
		await mkdir(`${ROOT}${PARITY_DIR}`, { recursive: true });
		await writeFile(
			`${ROOT}${PARITY_DIR}/report.json`,
			JSON.stringify(
				{ counts, unseeded: [...unseeded].sort(), grew, statics, results },
				null,
				"\t",
			),
		);
		const staticDiffs = statics.filter((p) => p.notes.length > 0).length;
		return counts.diff > 0 || staticDiffs > 0 ? 1 : 0;
	} catch (err) {
		console.error(`page:parity: ${(err as Error).message}`);
		return 2;
	} finally {
		for (const server of started) server.child?.kill();
	}
}

if (isEntryPoint(import.meta)) process.exitCode = await main();

// #endregion
