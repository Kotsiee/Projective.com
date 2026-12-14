/**
 * `deno task page:parity` is RT9's parity run (Decision #756 (C)(3), (G)(6)). It builds the app twice,
 * once per value of the `PAGE_RENDERER` switch, into `apps/web/_fresh/parity/fresh` and
 * `apps/web/_fresh/parity/own`, serves each build with `deno serve` on a local port, and asks both every
 * page route, as a guest and as each seed persona it signs in as. It diffs status, headers and HTML.
 *
 * Dev only. The two builds sit under `apps/web/_fresh/`, beside the build `deno task serve` ships and
 * never over it, so every test that scans the tree and skips build output skips them too. A later
 * `deno task build` empties `_fresh`, and with it these builds; the next run without
 * `--skip-build` makes them again.
 *
 * What is compared, per route and identity:
 * - **Status and headers**, except `date`, request ids, `content-length` and cookie values. `Link`
 *   is compared as a set of normalised URLs.
 * - **The HTML, normalised.** Island markers (`frsh:` and `pj:`) are rewritten to one form, the island
 *   named by its module and export rather than by either renderer's local name. The boot script is
 *   reduced to its island set and its props. Build hashes, `?__frsh_c` build ids, nonces, ISO
 *   timestamps and Preact `useId` values are masked. Then the four serialisation deltas
 *   #756 (G)(4)(a) accepts, all on the own side, are undone: a void tag's `/>`, an `aria-*="false"`
 *   that Fresh leaves out, a boolean `data-*`'s `="true"`, and attribute-name case.
 * - **The island set**: the (module, export) pairs each page boots.
 * - **JS bytes**: the static import closure of the page's module scripts, raw and gzipped, from each
 *   build's client manifest. Own must not exceed Fresh on any route.
 *
 * Each case asks Fresh, then own, then Fresh again. When Fresh's two answers differ, the page changes
 * by itself (a clock, a shuffle). The headers and HTML lines that moved between them are left out of
 * the comparison, and so is line order, and the case is reported `volatile` when nothing else differs.
 *
 * Dynamic routes take their params from the seeded world. Each identity first reads the routes
 * without params, then the pages their links lead to, and a dynamic route is filled from the first
 * link that the route table sends to it. A route that no seeded link reaches is asked with
 * `parity-unseeded` and counted, so its not-found path is compared too.
 *
 * Signed-in identities sign in as the e2e specs and `api:parity` do. Their reads are what a browser
 * visit does, so a page that marks a seeded row read (a conversation) marks it read; `db:reset`
 * restores it.
 *
 * Flags:
 * - `--skip-build`: reuse both builds.
 * - `--as <persona>`, repeatable: a seed handle. The default is `noor` and `marisdelacroix`. The
 *   password is `E2E_PASSWORD`, else the one Seed.md documents.
 * - `--guest-only`.
 * - `--route <text>`, repeatable: only routes whose file id contains it.
 * - `--concurrency <n>`: default 2.
 * - `--ports <fresh>,<own>`: default 13911,13912.
 * - `--verbose`: every case, not just the differences.
 * - `--dump`: write each side's normalised HTML to `apps/web/_fresh/parity/dump/`.
 *
 * The report is `apps/web/_fresh/parity/report.json`.
 *
 * Exit codes:
 * - 0 parity;
 * - 1 an answer differs, or own sends more JS;
 * - 2 cannot run (a bad flag, a failed build, a server that never listened, a failed sign-in).
 *
 * Reach (the deno task's grant): it reads the checkout. It writes `apps/web/_fresh/parity/` (Vite writes
 * the two builds there). It runs `deno task build` and `deno serve`. It talks to 127.0.0.1 only.
 * It reads the environment, because Deno's `node:child_process` hands the whole of it to the servers
 * it starts. Under `npm run page:parity` (Node.js, tsx) no flag enforces that, and the script keeps to
 * it itself.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { request as httpRequest } from "node:http";
import { gzipSync } from "node:zlib";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { buildRouteTable, type RouteEntry } from "@features/http/core/route-table.ts";
import { parse } from "@projective/render/serialize";
import { isEntryPoint, runCommand } from "./script-runtime.ts";

// #region Paths

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ROUTES_DIR = fileURLToPath(new URL("../apps/web/routes", import.meta.url));
const PARITY_DIR = "apps/web/_fresh/parity";
const ROUTE_EXT = /\.(?:tsx?|jsx?)$/;
const TEST_FILE = /[._]test\.(?:[tj]sx?|[mc][tj]s)$/;

/** The two values of the build-time switch (`vite.config.ts`, `PAGE_RENDERER`). */
export type Renderer = "fresh" | "own";
const RENDERERS: readonly Renderer[] = ["fresh", "own"];

const outDir = (renderer: Renderer) => `${PARITY_DIR}/${renderer}`;

/** The deno binary: this process's own on Deno (a shell's PATH shim is not always on its PATH), else `deno`. */
const DENO = process.versions.deno ? process.execPath : "deno";

// #endregion

// #region Flags

interface Flags {
	skipBuild: boolean;
	personas: string[];
	routes: string[];
	concurrency: number;
	ports: Record<Renderer, number>;
	verbose: boolean;
	dump: boolean;
}

const DEFAULT_PERSONAS = ["noor", "marisdelacroix"];

/** Read the flags, or throw a message for exit 2. */
export function parseFlags(args: readonly string[]): Flags {
	const flags: Flags = {
		skipBuild: false,
		personas: [],
		routes: [],
		concurrency: 2,
		ports: { fresh: 13911, own: 13912 },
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
		if (flag === "--skip-build") flags.skipBuild = true;
		else if (flag === "--as") flags.personas.push(value());
		else if (flag === "--guest-only") guestOnly = true;
		else if (flag === "--route") flags.routes.push(value());
		else if (flag === "--concurrency") flags.concurrency = Number(value());
		else if (flag === "--ports") {
			const [fresh, own] = value().split(",").map(Number);
			flags.ports = { fresh, own };
		} else if (flag === "--verbose") flags.verbose = true;
		else if (flag === "--dump") flags.dump = true;
		else throw new Error(`unknown flag ${flag}`);
	}
	if (!Number.isInteger(flags.concurrency) || flags.concurrency < 1) {
		throw new Error("--concurrency must be a positive integer");
	}
	for (const port of Object.values(flags.ports)) {
		if (!Number.isInteger(port) || port < 1024 || port > 65535) {
			throw new Error("--ports takes two ports from 1024 to 65535, e.g. 13911,13912");
		}
	}
	if (flags.ports.fresh === flags.ports.own) {
		throw new Error("--ports must name two different ports");
	}
	if (guestOnly) flags.personas = [];
	else if (flags.personas.length === 0) flags.personas = [...DEFAULT_PERSONAS];
	if (flags.personas.some((p) => !/^[a-z0-9_]+$/.test(p))) {
		throw new Error("--as takes a seed handle (lowercase letters, digits, underscores)");
	}
	return flags;
}

// #endregion

// #region Builds and servers

/** Build the app with the switch at `renderer` into its parity folder. */
async function build(renderer: Renderer): Promise<void> {
	console.log(`page:parity: building with PAGE_RENDERER=${renderer} into ${outDir(renderer)}`);
	const res = await runCommand(DENO, ["task", "build"], {
		cwd: ROOT,
		env: { PAGE_RENDERER: renderer, PAGE_BUILD_OUT_DIR: outDir(renderer) },
	});
	if (res.code !== 0) {
		throw new Error(`the ${renderer} build exited ${res.code}:\n${res.stderr.slice(-2000)}`);
	}
}

/** The `deno serve` flags `deno task serve` uses, read from deno.json so the two never drift. */
async function serveFlags(): Promise<string[]> {
	const config = JSON.parse(await readFile(`${ROOT}deno.json`, "utf8")) as {
		tasks: Record<string, string>;
	};
	const words = config.tasks.serve.split(/\s+/);
	const out: string[] = [];
	for (let i = words.indexOf("serve") + 1; i < words.length; i++) {
		if (words[i] === "--port") i++;
		else if (words[i].startsWith("--")) out.push(words[i]);
	}
	return out;
}

/** A running build. */
interface Server {
	renderer: Renderer;
	base: URL;
	child: ChildProcess;
}

/** Serve one build's `server.js` and resolve once it listens; a slow machine gets ten minutes. */
async function serve(renderer: Renderer, port: number): Promise<Server> {
	const flags = await serveFlags();
	const child = spawn(DENO, [
		"serve",
		...flags,
		"--port",
		String(port),
		`${outDir(renderer)}/server.js`,
	], {
		cwd: ROOT,
		stdio: ["ignore", "pipe", "pipe"],
	});
	let log = "";
	await new Promise<void>((done, fail) => {
		const timer = setTimeout(
			() => fail(new Error(`the ${renderer} server never listened:\n${log}`)),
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
			fail(new Error(`the ${renderer} server exited ${code}:\n${log}`));
		});
	});
	return { renderer, base: new URL(`http://127.0.0.1:${port}`), child };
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

/** A booted island, named the same way on both sides: its module's name and its export. */
export interface BootedIsland {
	name: string;
	canon: string;
	file: string;
}

const BOOT_SCRIPT =
	/<script type="module" nonce="[^"]*">(import \{ boot \} from [\s\S]*?)<\/script>/;
const ISLAND_CHUNK = /\/(?:fresh-)?island__([^/"]+?)-[\w-]{8}\.js$/;

/**
 * What a build calls each of its client files: an island or entry chunk by its source module
 * (`js:features/…/X.island.tsx`), a stylesheet by a hash of its contents (`css:…`). Keyed by served path.
 */
export type CanonicalAssets = ReadonlyMap<string, string>;

/**
 * The islands a page's boot script loads. Fresh imports each under its island name
 * (`import Name from`, `import { E } from`, `import { E as Name } from`). Own imports each as `iN`
 * and maps names to those in its `boot({...})` call.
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

/** The custom types both boot payloads carry, read as plain tagged values. */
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

/**
 * The boot payload as the islands receive it: each island's props, decoded and written out whole.
 * The two payloads share the serialiser's wire format but not their entries' shape (Fresh's carries a
 * `slots` list beside `props`, own's only `props`), so they are compared as values.
 */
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
 * One start tag written as both renderers would agree to write it:
 * - names lowercased, and void tags unclosed (two of (G)(4)(a)'s deltas);
 * - `aria-*="false"` dropped and `="true"` taken off `data-*`, the two boolean deltas of
 *   (G)(4)(a). Fresh's precompiled elements write a JSX boolean as HTML does: `true` bare and `false`
 *   absent; the automatic runtime writes `"true"` and `"false"` on `aria-*` and `data-*`. The other
 *   halves are not ruled, so they are {@link KNOWN_DELTAS}, counted and reported.
 * - `=""` written bare, which HTML parses the same;
 * - `data-frsh-key` dropped: Fresh's reconciliation key, RT10's with Partials ((G)(4)(e)).
 */
function normaliseTag(tag: string, attrs: string, selfClosing: string): string {
	const kept: string[] = [];
	for (const m of attrs.matchAll(ATTRIBUTE)) {
		const name = m[1].toLowerCase();
		const value = m[2];
		if (name === "data-frsh-key") continue;
		if (name.startsWith("aria-") && value === '"false"') continue;
		const flag = name.startsWith("data-") && value === '"true"';
		kept.push(value === undefined || value === '""' || flag ? name : `${name}=${value}`);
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

/** Fresh's key ranges: a reconciliation marker own does not write (Decision #760 (B)(1)). */
const FRESH_RANGE = /<!--\/?frsh:key(?::[^>]*?)?-->/g;

/**
 * A partial range's opening marker on either side: Fresh's `frsh:partial:<name>:<mode>:<key>`, own's
 * `pj:partial:<name>` (RT10). Both become `<!--partial:<name>-->`, so the comparison proves own
 * writes each range where Fresh does.
 */
const PARTIAL_OPEN = /<!--(?:frsh:partial:([^:>]*)(?::[^>]*?)?|pj:partial:([^>]*?))-->/g;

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
		.replace(/\/(?:fresh-)?island__/g, "/island__")
		.replace(/__frsh_c=[\w-]+/g, "__frsh_c=B")
		.replace(/\snonce="[^"]*"/g, ' nonce="N"')
		.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, "<ts>")
		.replace(/\bP\d+-\d+\b/g, "<id>")
		.replace(/\b(?:1[6-9]|2[01])\d{11}\b/g, "<ms>");
}

/** A difference found between the two renderers that no ruling covers yet: named, counted, reported. */
export interface KnownDelta {
	name: string;
	/** What Fresh writes, what own writes, and why. */
	what: string;
	/** The line with this delta's part taken out, on either side. */
	apply(line: string): string;
}

/**
 * The differences RT9 found beyond (G)(4)(a)'s four, all from `precompile`: Fresh writes a
 * precompiled element straight into a string, and neither its attribute writer nor its
 * `options.vnode` rules see it as a vnode. The owner accepted all six (Decision #760 (a)); a line
 * they explain is still counted under its name, not passed as equal.
 */
export const KNOWN_DELTAS: readonly KnownDelta[] = [
	{
		name: "aria-true",
		what:
			'aria-*={true}: Fresh\'s precompiled element writes it bare (an empty value, which ARIA reads as unset), own writes "true"',
		apply: (line) => line.replace(/(\saria-[\w-]+)="true"/g, "$1"),
	},
	{
		name: "false-attribute",
		what:
			'data-*, spellcheck or draggable ={false}: Fresh\'s precompiled element leaves it out, own writes "false"',
		apply: (line) => line.replace(/\s(?:data-[\w-]+|spellcheck|draggable)="false"/g, ""),
	},
	{
		name: "empty-style",
		what: 'an empty style object: Fresh\'s precompiled element writes style="", own leaves it out',
		apply: (line) => line.replace(/\sstyle(?=[\s>\/])/g, ""),
	},
	{
		name: "blank-string",
		what:
			'a whitespace-only JSX string (placeholder=" "): Fresh\'s precompile compiles it to "", own keeps it',
		apply: (line) => line.replace(/(\s[\w-]+)="\s+"/g, "$1"),
	},
	{
		name: "image-pinning",
		what:
			"<img>/<source> URLs: Fresh pins (?__frsh_c=) only those its options.vnode sees, own pins every one",
		apply: (line) => line.replace(/[?&]__frsh_c=B/g, ""),
	},
	{
		name: "head-data-key",
		what:
			"a keyed <link>, <meta> or other head element: Fresh adds data-key only to those its options.vnode sees, own to every one",
		apply: (line) =>
			/^<(?:title|meta|link|script|style|base|noscript|template)\b/.test(line)
				? line.replace(/\sdata-key="[^"]*"/, "")
				: line,
	},
];

/**
 * The known deltas that make two runs of lines equal, line for line, or `null` when they do not.
 * Runs of different lengths are never explained.
 */
export function knownDeltas(fresh: readonly string[], own: readonly string[]): string[] | null {
	if (fresh.length !== own.length || fresh.length === 0) return null;
	const used = new Set<string>();
	for (let i = 0; i < fresh.length; i++) {
		let a = fresh[i];
		let b = own[i];
		for (const delta of KNOWN_DELTAS) {
			const [na, nb] = [delta.apply(a), delta.apply(b)];
			if (na !== a || nb !== b) used.add(delta.name);
			a = na;
			b = nb;
		}
		if (a !== b) return null;
	}
	return [...used];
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

/** One anchor Fresh stamped as the current page or an ancestor of it. */
export interface StampedAnchor {
	href: string;
	class: string;
	/** `page` for the current URL, `true` for an ancestor of it or the same path with another query. */
	current: "page" | "true";
}

/**
 * Fresh's active-link stamping undone (`setActiveUrl`, run by `options.vnode` on every `<a>` whose
 * `href` starts with `/` and that has no `aria-current`): `data-current` or `data-ancestor` and the
 * `aria-current` it pairs with are taken off, and each stamped anchor is returned for the audit
 * (#756 (G)(6): no implicit stamping under own). Only an `<a>` carries them, so no source attribute
 * is touched: the two `data-current` the app writes itself are on `<li>`s.
 */
export function unstamp(html: string): { html: string; stamped: StampedAnchor[] } {
	const stamped: StampedAnchor[] = [];
	const out = html.replace(/<a\b([^>]*)>/g, (tag, attrs: string) => {
		const mark = /\sdata-(current|ancestor)="true"/.exec(attrs);
		if (!mark) return tag;
		const current = /\saria-current="(page|true)"/.exec(attrs)?.[1] as
			| StampedAnchor["current"]
			| undefined;
		stamped.push({
			href: /\shref="([^"]*)"/.exec(attrs)?.[1] ?? "",
			class: /\sclass="([^"]*)"/.exec(attrs)?.[1] ?? "",
			current: current ?? (mark[1] === "current" ? "page" : "true"),
		});
		return `<a${attrs.replace(mark[0], "").replace(/\saria-current="(?:page|true)"/, "")}>`;
	});
	return { html: out, stamped };
}

/**
 * A page's HTML in the one form both renderers are compared in: island, slot and partial markers
 * and the boot script renderer-neutral, Fresh's key ranges dropped, volatile values masked, the
 * accepted deltas undone, one tag per line.
 */
export function normaliseHtml(html: string, assets: CanonicalAssets = new Map()): string {
	const { islands, props, boot } = bootedIslands(html, assets);
	const canon = new Map(islands.map((i) => [i.name, i.canon]));
	let out = html.replace(BOOT_SCRIPT, () => {
		const set = [...new Set(islands.map((i) => i.canon))].sort().join(" ");
		return `<script boot>${set} ${canonicalProps(props)}</script>`;
	});
	out = out
		.replace(FRESH_RANGE, "")
		.replace(
			PARTIAL_OPEN,
			(_, fresh: string | undefined, own: string | undefined) => `<!--partial:${fresh ?? own}-->`,
		)
		.replace(/<!--\/(?:frsh|pj):partial-->/g, "<!--/partial-->")
		.replace(
			/<!--(?:frsh|pj):island:([^:>]*):(\d+):([^>]*?)-->/g,
			(_, name: string, i: string, key: string) =>
				`<!--island:${canon.get(name) ?? `?${name}`}:${i}:${key.replace(UUID, "<uuid>")}-->`,
		)
		.replace(/<!--\/(?:frsh|pj):island-->/g, "<!--/island-->")
		.replace(/<!--(?:frsh|pj):slot:/g, "<!--slot:")
		.replace(/<!--\/(?:frsh|pj):slot-->/g, "<!--/slot-->")
		.replace(/\sid="(?:frsh|pj-slot)-(\d+)-/g, ' id="slot-$1-');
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

/** One build's client manifest, keyed by served path (`/assets/x.js`). */
interface ClientBuild {
	byFile: Map<string, ManifestChunk>;
	canonical: Map<string, string>;
	manifest: Record<string, ManifestChunk>;
	sizes: Map<string, { raw: number; gzip: number }>;
}

async function clientBuild(renderer: Renderer): Promise<ClientBuild> {
	const path = `${ROOT}${outDir(renderer)}/client/.vite/manifest.json`;
	const manifest = JSON.parse(await readFile(path, "utf8")) as Record<string, ManifestChunk>;
	const byFile = new Map(Object.values(manifest).map((c) => [`/${c.file}`, c]));
	const canonical = new Map<string, string>();
	const css = new Set<string>();
	for (const chunk of Object.values(manifest)) {
		if (chunk.isEntry && chunk.src) canonical.set(`/${chunk.file}`, `js:${chunk.src}`);
		if (chunk.file.endsWith(".css")) css.add(chunk.file);
		for (const file of chunk.css ?? []) css.add(file);
	}
	for (const file of css) {
		const bytes = await readFile(`${ROOT}${outDir(renderer)}/client/${file}`);
		canonical.set(
			`/${file}`,
			`css:${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}`,
		);
	}
	return { byFile, canonical, manifest, sizes: new Map() };
}

async function sizeOf(build: ClientBuild, renderer: Renderer, file: string) {
	const known = build.sizes.get(file);
	if (known) return known;
	const bytes = await readFile(`${ROOT}${outDir(renderer)}/client${file}`);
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

/** Raw and gzipped bytes of the static import closure of `entries`. */
async function jsBytes(build: ClientBuild, renderer: Renderer, entries: string[]) {
	const seen = new Set<string>();
	const walk = (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		for (const key of build.byFile.get(file)?.imports ?? []) {
			const chunk = build.manifest[key];
			if (chunk) walk(`/${chunk.file}`);
		}
	};
	for (const entry of entries) if (build.byFile.has(entry)) walk(entry);
	let raw = 0;
	let gzip = 0;
	for (const file of seen) {
		const size = await sizeOf(build, renderer, file);
		raw += size.raw;
		gzip += size.gzip;
	}
	return { raw, gzip, files: seen.size };
}

// #endregion

// #region Requests

/** One side's answer, as compared. */
interface Answer {
	assets: CanonicalAssets;
	status: number;
	headers: Map<string, string>;
	/** The HTML as served, Fresh's active-link stamping taken off. */
	html: string;
	/** The anchors Fresh stamped; none under own. */
	stamped: StampedAnchor[];
	islands: string[];
	links: string[];
	entries: string[];
}

const VOLATILE_HEADERS = new Set([
	"date",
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
 * The one origin both servers are asked as. Each listens on a port of its own, so without one
 * `Host` every canonical URL, and every hash of one (a PDF's `ETag`), would differ by the port.
 */
export const ORIGIN = "http://127.0.0.1:13900";

/** What one request answered, read whole. */
interface Reply {
	status: number;
	headers: Headers;
	text: string;
}

/**
 * One request to `base`, sent with `Host` set to {@link ORIGIN}'s, which `fetch` will not send.
 * No `Accept-Encoding`, so the body comes back as written; redirects are not followed.
 */
function send(
	base: URL,
	path: string,
	init: { method?: string; headers?: Record<string, string>; body?: string } = {},
) {
	return new Promise<Reply>((resolve, reject) => {
		const req = httpRequest({
			host: base.hostname,
			port: base.port,
			path,
			method: init.method ?? "GET",
			headers: { ...init.headers, host: new URL(ORIGIN).host },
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
				resolve({
					status: res.statusCode ?? 0,
					headers,
					text: Buffer.concat(chunks).toString("utf8"),
				});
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
	const { html, stamped } = unstamp(res.text);
	jar?.update(res.headers.getSetCookie());
	const booted = bootedIslands(html, build.canonical);
	const kept = new Map<string, string>();
	for (const [name, value] of res.headers) {
		if (VOLATILE_HEADERS.has(name)) continue;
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
		stamped,
		islands: [...new Set(booted.islands.map((i) => i.canon))].sort(),
		links: linksIn(html),
		entries: moduleEntries(html),
	};
}

/**
 * What moved between two of Fresh's own answers to one request: header names, and the lines of the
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

/** Whether every line a hunk replaces moved between Fresh's two answers too. */
function excused(hunk: Hunk, noise: Noise): boolean {
	if (hunk.a === hunk.aEnd) {
		return noise.gaps.has(hunk.a) || noise.lines.has(hunk.a - 1) || noise.lines.has(hunk.a);
	}
	for (let i = hunk.a; i < hunk.aEnd; i++) if (!noise.lines.has(i)) return false;
	return true;
}

const SAMPLE_LINES = 6;

/** What one comparison found: the differences, the lines let off as Fresh's own noise, the known deltas. */
export interface Comparison {
	notes: string[];
	excusedLines: number;
	/** Lines each {@link KNOWN_DELTAS} rule explains. */
	deltas: Record<string, number>;
}

/**
 * What differs between Fresh's answer `a` and own's answer `b`, leaving out what `noise` says moves
 * by itself: those headers, and each run of lines that only replaces lines Fresh's second answer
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
	const deltas: Record<string, number> = {};
	const shown: string[] = [];
	let differing = 0;
	for (const hunk of diffHunks(left, right)) {
		if (excused(hunk, noise)) {
			excusedLines += Math.max(hunk.aEnd - hunk.a, hunk.bEnd - hunk.b);
			continue;
		}
		const known = knownDeltas(left.slice(hunk.a, hunk.aEnd), right.slice(hunk.b, hunk.bEnd));
		if (known !== null) {
			for (const name of known) deltas[name] = (deltas[name] ?? 0) + (hunk.aEnd - hunk.a);
			continue;
		}
		differing += (hunk.aEnd - hunk.a) + (hunk.bEnd - hunk.b);
		if (shown.length >= SAMPLE_LINES * 2) continue;
		for (const line of left.slice(hunk.a, Math.min(hunk.aEnd, hunk.a + SAMPLE_LINES))) {
			shown.push(`  fresh ${hunk.a + 1}: ${line.slice(0, 240)}`);
		}
		for (const line of right.slice(hunk.b, Math.min(hunk.bEnd, hunk.b + SAMPLE_LINES))) {
			shown.push(`  own   ${hunk.b + 1}: ${line.slice(0, 240)}`);
		}
	}
	if (differing > 0) notes.push(`html: ${differing} lines differ`, ...shown);
	return { notes, excusedLines, deltas };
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

/** Sign in as a seed persona, as the e2e specs and `api:parity` do, and return its cookies. */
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

/** The outcome of one case. */
/**
 * The outcome of one case: `ok` the same; `volatile` the same once lines Fresh's own two answers
 * disagree on are let off; `delta` the same but for {@link KNOWN_DELTAS}; `diff` anything else.
 */
export type Verdict = "ok" | "volatile" | "delta" | "diff";

interface CaseResult {
	identity: string;
	route: string;
	path: string;
	seeded: boolean;
	verdict: Verdict;
	status: number;
	notes: string[];
	/** Lines let off because Fresh's two answers differed there too. */
	excusedLines: number;
	/** Lines each known delta explains. */
	deltas: Record<string, number>;
	/** Anchors Fresh stamped as current (`page`) or an ancestor (`true`): the audit list. */
	stamped: StampedAnchor[];
	js: Record<Renderer, { raw: number; gzip: number; files: number }>;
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

interface Run {
	servers: Record<Renderer, Server>;
	builds: Record<Renderer, ClientBuild>;
	routes: RouteEntry[];
	flags: Flags;
}

async function runCase(
	run: Run,
	identity: string,
	jar: CookieJar | null,
	route: RouteEntry,
	path: string,
	seeded: boolean,
) {
	const { fresh, own } = run.servers;
	const first = await ask(fresh.base, path, jar, run.builds.fresh);
	const mine = await ask(own.base, path, jar, run.builds.own);
	const again = await ask(fresh.base, path, jar, run.builds.fresh);
	const noise = noiseOf(first, again);
	const { notes, excusedLines, deltas } = differences(first, mine, noise);
	const volatile = noise.headers.size > 0 || excusedLines > 0;
	if (run.flags.dump) await dump(identity, path, { fresh: first, own: mine, "fresh-again": again });
	const js = {
		fresh: await jsBytes(run.builds.fresh, "fresh", first.entries),
		own: await jsBytes(run.builds.own, "own", mine.entries),
	};
	if (js.own.gzip > js.fresh.gzip) {
		notes.push(`js: own ${js.own.gzip} B gzipped > fresh ${js.fresh.gzip} B`);
	}
	const verdict: Verdict = notes.length > 0
		? "diff"
		: Object.keys(deltas).length > 0
		? "delta"
		: volatile
		? "volatile"
		: "ok";
	const result: CaseResult = {
		identity,
		route: route.id,
		path,
		seeded,
		verdict,
		status: first.status,
		notes,
		excusedLines,
		deltas,
		stamped: first.stamped,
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

/** One anchor class Fresh stamped: how often, as what, and on which routes. */
interface StampedClass {
	class: string;
	current: StampedAnchor["current"][];
	anchors: number;
	routes: string[];
}

/** Fresh's stamping across every case, by anchor class: the list (G)(6) asks to audit. */
function stampingAudit(results: readonly CaseResult[]): StampedClass[] {
	const byClass = new Map<
		string,
		{ current: Set<StampedAnchor["current"]>; anchors: number; routes: Set<string> }
	>();
	for (const r of results) {
		for (const anchor of r.stamped) {
			const entry = byClass.get(anchor.class) ??
				{ current: new Set(), anchors: 0, routes: new Set() };
			entry.current.add(anchor.current);
			entry.anchors++;
			entry.routes.add(r.route);
			byClass.set(anchor.class, entry);
		}
	}
	return [...byClass].map(([name, e]) => ({
		class: name,
		current: [...e.current].sort(),
		anchors: e.anchors,
		routes: [...e.routes].sort(),
	})).sort((a, b) => b.anchors - a.anchors);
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

/** What Fresh's `staticFiles()` decides per request, measured against own's (#756 (G)(6)). */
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

/** One static probe's outcome: what Fresh answered, and every way own's answer differed. */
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

/** Compare Fresh's and own's static serving on {@link STATIC_PROBES}; returns one note per difference. */
async function staticParity(run: Run): Promise<StaticResult[]> {
	const sides = {} as Record<Renderer, { build: string; boot: string; css: string }>;
	for (const renderer of RENDERERS) {
		const page = await send(run.servers[renderer].base, "/", { headers: { accept: "text/html" } });
		const boot = bootedIslands(page.text).boot ?? "";
		const css = /<link rel="stylesheet" href="(\/assets\/[^"?]+\.css)/.exec(page.text)?.[1] ?? "";
		sides[renderer] = { build: (await buildId(run.servers[renderer].base)) ?? "", boot, css };
	}
	const out: StaticResult[] = [];
	for (const probe of STATIC_PROBES) {
		const answers = {} as Record<Renderer, Reply & { etagShape: string }>;
		for (const renderer of RENDERERS) {
			const side = sides[renderer];
			const path = probe.path.replace("{build}", side.build).replace("{boot}", side.boot).replace(
				"{css}",
				side.css,
			);
			const base = run.servers[renderer].base;
			let headers: Record<string, string> = {};
			if (probe.revalidate) {
				const first = await send(base, path);
				headers = { "if-none-match": first.headers.get("etag") ?? "" };
			}
			const reply = await send(base, path, { method: probe.method, headers });
			const etag = reply.headers.get("etag");
			answers[renderer] = {
				...reply,
				etagShape: etag === null ? "(none)" : etag.replace(/"[^"]*"/, '"…"'),
			};
		}
		const notes: string[] = [];
		const [fresh, own] = [answers.fresh, answers.own];
		if (fresh.status !== own.status) notes.push(`status ${fresh.status} → ${own.status}`);
		for (const name of STATIC_HEADERS) {
			const pick = (a: typeof fresh) =>
				name === "etag" ? a.etagShape : a.headers.get(name) ?? "(none)";
			if (pick(fresh) !== pick(own)) notes.push(`header ${name}: ${pick(fresh)} → ${pick(own)}`);
		}
		if (probe.path === "/logo.svg" && !probe.method && !probe.revalidate) {
			if (fresh.headers.get("etag") !== own.headers.get("etag")) {
				notes.push(
					`etag of the same bytes: ${fresh.headers.get("etag")} → ${own.headers.get("etag")}`,
				);
			}
		}
		const answer = `${fresh.status} ${fresh.headers.get("cache-control") ?? ""} ${fresh.etagShape}`
			.trim();
		out.push({ label: probe.label, path: probe.path, answer, notes });
	}
	return out;
}

// #endregion

/** Whether a build still carries Fresh's island runtime (it must not, under `own`). */
async function carriesFresh(renderer: Renderer): Promise<string[]> {
	const found: string[] = [];
	const dir = `${ROOT}${outDir(renderer)}`;
	for (const rel of await readdir(dir, { recursive: true })) {
		const file = `${dir}/${rel}`;
		if (!/\.js$/.test(rel) || !(await stat(file)).isFile()) continue;
		const text = await readFile(file, "utf8");
		if (text.includes("frsh:island") || text.includes("fresh-island__")) {
			found.push(rel.replaceAll("\\", "/"));
		}
	}
	return found;
}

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
		if (!flags.skipBuild) { for (const renderer of RENDERERS) await build(renderer); }
		const freshInOwn = await carriesFresh("own");
		const builds = { fresh: await clientBuild("fresh"), own: await clientBuild("own") };
		for (const renderer of RENDERERS) started.push(await serve(renderer, flags.ports[renderer]));
		const servers = { fresh: started[0], own: started[1] };
		const run: Run = {
			servers,
			builds,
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
			identities.push([persona, await signIn(servers.fresh.base, persona)]);
		}

		const results: CaseResult[] = [];
		for (const [identity, jar] of identities) {
			console.log(`page:parity: ${run.routes.length} page routes as ${identity}`);
			results.push(...await runIdentity(run, identity, jar));
		}

		const counts: Record<Verdict, number> = { ok: 0, volatile: 0, delta: 0, diff: 0 };
		for (const r of results) {
			counts[r.verdict]++;
			if (r.verdict === "ok" && !flags.verbose) continue;
			const known = Object.entries(r.deltas).map(([name, n]) => `${name} ${n}`).join(", ");
			const excused = (r.excusedLines > 0 ? ` · ${r.excusedLines} volatile lines` : "") +
				(known ? ` · deltas: ${known}` : "");
			console.log(
				`${r.verdict.padEnd(8)} ${r.identity} ${r.path} · ${r.status} · ${r.route}${
					r.seeded ? "" : " (unseeded)"
				}${excused}`,
			);
			for (const note of r.notes) console.log(`         ${note}`);
		}
		const unseeded = new Set(results.filter((r) => !r.seeded).map((r) => r.route));
		const total = (side: Renderer) => results.reduce((n, r) => n + r.js[side].gzip, 0);
		console.log(
			`page:parity: ${results.length} cases · ${counts.ok} ok · ${counts.volatile} volatile · ${counts.delta} known deltas · ${counts.diff} differ · ` +
				`${unseeded.size} routes no seeded link reached · JS gzipped fresh ${
					total("fresh")
				} B, own ${total("own")} B`,
		);
		if (freshInOwn.length > 0) {
			console.log(
				`page:parity: the own build carries Fresh's island runtime: ${freshInOwn.join(", ")}`,
			);
		}
		const deltaTotals: Record<string, { lines: number; cases: number }> = {};
		for (const r of results) {
			for (const [name, n] of Object.entries(r.deltas)) {
				const t = deltaTotals[name] ??= { lines: 0, cases: 0 };
				t.lines += n;
				t.cases++;
			}
		}
		for (const delta of KNOWN_DELTAS) {
			const t = deltaTotals[delta.name];
			if (t) {
				console.log(
					`page:parity: delta ${delta.name}: ${t.lines} lines in ${t.cases} cases · ${delta.what}`,
				);
			}
		}
		const stamping = stampingAudit(results);
		console.log(
			`page:parity: Fresh stamped ${stamping.reduce((n, s) => n + s.anchors, 0)} anchors on ` +
				`${
					new Set(stamping.flatMap((s) => s.routes)).size
				} routes, in ${stamping.length} classes (report: stamping)`,
		);
		await mkdir(`${ROOT}${PARITY_DIR}`, { recursive: true });
		await writeFile(
			`${ROOT}${PARITY_DIR}/report.json`,
			JSON.stringify(
				{
					counts,
					freshInOwn,
					unseeded: [...unseeded].sort(),
					deltas: deltaTotals,
					stamping,
					statics,
					results,
				},
				null,
				"\t",
			),
		);
		const staticDiffs = statics.filter((p) => p.notes.length > 0).length;
		return counts.diff > 0 || staticDiffs > 0 || freshInOwn.length > 0 ? 1 : 0;
	} catch (err) {
		console.error(`page:parity: ${(err as Error).message}`);
		return 2;
	} finally {
		for (const server of started) server.child.kill();
	}
}

if (isEntryPoint(import.meta)) process.exitCode = await main();

// #endregion
