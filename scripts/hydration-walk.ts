/// <reference lib="dom" />
/**
 * `npm run hydration:walk`, dev only: loads pages from a running server in headless Chromium and
 * proves each island came alive, and that the app's partials swap in place (Decision #756 (G)(6)).
 *
 * Each route is loaded twice from the server under test: once as served, where the boot module
 * mounts every island with Preact's `render()` (Decision #760 (c)), and once with
 * `globalThis.__pjMount = "hydrate"` set before any page script runs, where it mounts with
 * `hydrate()`. With `--against` it is loaded a third time from another build's server, as served:
 * the build from before a change, such as `page:parity`'s base. Then, per page:
 * - every island range the server wrote was mounted (the boot module's `__pjBoot` counts);
 * - with `--against`, each island carries the event listeners it carries there, counted per element
 *   by wrapping `EventTarget.prototype.addEventListener` before any page script runs: an island
 *   that mounted but wired nothing would show here;
 * - no console error or uncaught exception, except one the same page raises under `--against` too;
 * - and, measured apart, where each island's DOM after `hydrate()` differs from its DOM as served.
 *   `hydrate()` keeps whatever the server wrote where the client would write something else;
 *   `render()` repairs it. So a difference is a server/client mismatch that `render()` hides, and
 *   `hydrate()` becomes the default only once there are none (#760 (c)). Three differences are
 *   excused, because they change nothing a reader or a script sees: attributes compare in name
 *   order (`render()` drops an attribute the server wrote in another case, `tabindex` for
 *   `tabIndex`, and adds it back last), a `style` attribute compares as the browser parses it (the
 *   server writes `--x:1`, the browser `--x: 1`), and `data-frsh-key`, which only the mount
 *   reads, is dropped. A difference whose two sides differ only in an id's number is reported as an
 *   id mismatch.
 *
 * Then the partials: on each page that has one, the first link the navigation runtime takes is
 * clicked, then Back. Each move must make one partial request, keep the document, bring the expected
 * partials and change what the page says, and Back must bring back every line it said (it may say
 * more: the frame around a partial stays mounted, so a lane keeps the group a move opened). The four
 * default pages cover the app's five partials.
 *
 * No write leaves the browser: every request to `/api` other than a GET is aborted.
 *
 * Usage: `npm run hydration:walk -- --url http://127.0.0.1:8080 [--against http://127.0.0.1:13911]`.
 * Flags:
 * - `--url`: the server under test, a local URL or a hosted https origin (required).
 * - `--against`: another build's server, to compare listeners and console errors with.
 * - `--route <path>`, repeatable: guest routes in place of the defaults.
 * - `--signed-in <path>`, repeatable: routes walked signed in.
 * - `--partial <path>`, repeatable: pages whose partials are walked, signed in.
 * - `--as <handle>`: the seed persona (default `marisdelacroix`).
 * - `--session <file>`: sign in with this Playwright storage state instead (`walk-target.ts`). A
 *   hosted origin has no seed persona, so without one only its guest routes are walked. Nor has it
 *   the seeded pages among the defaults: there the defaults are the three that need no seed, and the
 *   rest are named with the three flags above.
 * - `--chromium <path>`: the browser (else `E2E_CHROMIUM`, else Playwright's own).
 * - `--hydrate-gate`: a `hydrate()` difference fails the walk too, the gate for making `hydrate()`
 *   the default.
 *
 * The sign-in is the e2e specs' (`POST /api/auth/login` with Cloudflare's Turnstile test token; the
 * local GoTrue runs the always-pass test secret, #447), and the password is Seed.md's unless
 * `E2E_PASSWORD` is set. The report is `apps/web/_fresh/parity/hydration.json`; exit 0 when every
 * route passes, 1 when one fails (or, under `--hydrate-gate`, has a `hydrate()` difference), 2 on a
 * bad flag or a browser or server that is not there.
 *
 * Reach, which nothing enforces: it reads the checkout and the environment, writes the report, talks
 * to the two servers, and starts Chromium.
 */

// #region Imports
import { mkdir, readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Page } from "playwright-core";
import { diffHunks } from "./page-parity.ts";
import { isEntryPoint } from "./script-runtime.ts";
import { isLocal, readSession, type SessionCookie, walkTarget } from "./walk-target.ts";
// #endregion

// #region Flags

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const REPORT = "apps/web/_fresh/parity/hydration.json";

/** The default ten: five public routes and five a signed-in member sees, from the seed (Seed.md). */
const GUEST_ROUTES = ["/", "/explore", "/pricing", "/view/svc-xw32tu2h4a", "/@marisdelacroix"];
const SIGNED_IN_ROUTES = [
	"/home",
	"/projects/prj-k2xj728k8e",
	"/projects/prj-6ndtxa9u9x/board",
	"/messages/cht-uqh5k3pojh",
	"/wallet",
];

/** The default guest routes that need no seeded row, for a hosted origin. */
const HOSTED_ROUTES = ["/", "/explore", "/pricing"];

/** A page whose partials are walked, and the ones its first client link must swap. */
interface PartialStart {
	path: string;
	/** Empty: whichever the answer brings, at least one. */
	names: readonly string[];
}

/** The app's five partials, on the four surfaces that own them (Decisions #699, #704). */
const PARTIAL_STARTS: readonly PartialStart[] = [
	{ path: "/home", names: ["home-body"] },
	{ path: "/settings", names: ["settings-header", "settings-body"] },
	{ path: "/wallet", names: ["wallet-body"] },
	{ path: "/catalogue/svc-y2rf7cgefy", names: ["catalogue-listing-body"] },
];

interface Flags {
	url: URL;
	against: URL | null;
	guest: string[];
	signedIn: string[];
	partials: readonly PartialStart[];
	persona: string;
	/** A Playwright storage state to sign in with, in place of the persona. */
	session: string | null;
	chromium: string | null;
	/** A `hydrate()` difference fails the walk. */
	hydrateGate: boolean;
}

/** Read the flags, or throw a message for exit 2. */
export function parseFlags(args: readonly string[]): Flags {
	let url: URL | null = null;
	let against: URL | null = null;
	const guest: string[] = [];
	const signedIn: string[] = [];
	const partials: string[] = [];
	let persona: string | null = null;
	let session: string | null = null;
	let browser: string | null = process.env.E2E_CHROMIUM ?? null;
	let hydrateGate = false;
	for (let i = 0; i < args.length; i++) {
		const flag = args[i];
		const value = () => {
			const v = args[++i];
			if (v === undefined) throw new Error(`${flag} needs a value`);
			return v;
		};
		if (flag === "--url") url = walkTarget(flag, value());
		else if (flag === "--against") against = walkTarget(flag, value());
		else if (flag === "--route") guest.push(value());
		else if (flag === "--signed-in") signedIn.push(value());
		else if (flag === "--partial") partials.push(value());
		else if (flag === "--as") persona = value();
		else if (flag === "--session") session = value();
		else if (flag === "--chromium") browser = value();
		else if (flag === "--hydrate-gate") hydrateGate = true;
		else throw new Error(`unknown flag ${flag}`);
	}
	if (url === null) throw new Error("--url is required: the server under test");
	if (persona !== null && !/^[a-z0-9_]+$/.test(persona)) {
		throw new Error("--as takes a seed handle");
	}
	if (session !== null && (persona !== null || against !== null)) {
		throw new Error("--session signs in on --url alone: it goes with neither --as nor --against");
	}
	for (const path of [...guest, ...signedIn, ...partials]) {
		if (!path.startsWith("/")) throw new Error(`a route is a path from /, got ${path}`);
	}
	const custom = guest.length + signedIn.length + partials.length > 0;
	const hosted = !isLocal(url) || (against !== null && !isLocal(against));
	if (hosted && session === null && (persona !== null || signedIn.length + partials.length > 0)) {
		throw new Error("a hosted origin has no seed persona: sign in with --session");
	}
	return {
		url,
		against,
		guest: custom ? guest : hosted ? HOSTED_ROUTES : GUEST_ROUTES,
		signedIn: custom ? signedIn : hosted ? [] : SIGNED_IN_ROUTES,
		partials: custom ? partials.map((path) => ({ path, names: [] })) : hosted ? [] : PARTIAL_STARTS,
		persona: persona ?? "marisdelacroix",
		session,
		chromium: browser,
		hydrateGate,
	};
}

// #endregion

// #region In the page

/**
 * Before any page script: tsx compiles this file with esbuild, which wraps each named function in its
 * own `__name` helper, and a function handed to `page.evaluate` leaves that helper behind.
 */
const ESBUILD_NAME = "globalThis.__name ??= (fn) => fn;";

/** Before any page script: count each element's listeners, by event type. */
const COUNT_LISTENERS = `(() => {
	const counts = new WeakMap();
	const add = EventTarget.prototype.addEventListener;
	EventTarget.prototype.addEventListener = function (type, listener, options) {
		if (this instanceof Element && listener) {
			const byType = counts.get(this) ?? {};
			byType[type] = (byType[type] ?? 0) + 1;
			counts.set(this, byType);
		}
		return add.call(this, type, listener, options);
	};
	globalThis.__pjListeners = counts;
})();`;

/** One island as the page holds it once mounted. */
export interface IslandSnapshot {
	name: string;
	/** The range's nodes, serialised: elements as `outerHTML`, text, and comments. */
	html: string;
	/** Event types and how many listeners each, over every element in the range. */
	listeners: Record<string, number>;
}

/** What one load of a page found. */
interface PageSnapshot {
	islands: IslandSnapshot[];
	/** The boot module's counts; `null` when it never ran. */
	boot: { islands: number; mounted: number } | null;
	/** Listeners over every element in `<body>`. */
	bodyListeners: Record<string, number>;
	errors: string[];
}

/** Runs in the page: the root island ranges, each serialised with its listeners. */
function snapshotInPage(): Omit<PageSnapshot, "errors"> {
	const counts =
		(globalThis as unknown as { __pjListeners: WeakMap<Element, Record<string, number>> })
			.__pjListeners;
	const tally = (into: Record<string, number>, el: Element) => {
		for (const [type, n] of Object.entries(counts.get(el) ?? {})) {
			into[type] = (into[type] ?? 0) + n;
		}
	};
	const escape = (text: string) =>
		text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
	const serialise = (node: Node): string => {
		if (node.nodeType === 3) return escape((node as Text).data);
		if (node.nodeType === 8) return `<!--${(node as Comment).data}-->`;
		if (node.nodeType !== 1) return "";
		const el = node as Element;
		const attributes = Array.from(el.attributes)
			.filter((attribute) => attribute.name !== "data-frsh-key")
			.map((
				attribute,
			) => [
				attribute.name,
				attribute.name === "style" ? (el as HTMLElement).style.cssText : attribute.value,
			])
			.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
			.map(([name, value]) => ` ${name}="${escape(value)}"`)
			.join("");
		const children = el instanceof HTMLTemplateElement ? el.content.childNodes : el.childNodes;
		return `<${el.localName}${attributes}>${
			Array.from(children).map(serialise).join("")
		}</${el.localName}>`;
	};
	const islands: IslandSnapshot[] = [];
	const open = /^pj:island:([^:]*):/;
	const close = /^\/pj:island$/;
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
	let depth = 0;
	let start: Comment | null = null;
	let name = "";
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		const text = (node as Comment).data;
		const opened = open.exec(text);
		if (opened) {
			if (depth === 0) {
				start = node as Comment;
				name = opened[1];
			}
			depth++;
		} else if (close.test(text) && depth > 0) {
			depth--;
			if (depth === 0 && start !== null) {
				const listeners: Record<string, number> = {};
				let html = "";
				for (let n = start.nextSibling; n !== null && n !== node; n = n.nextSibling) {
					html += serialise(n);
					if (n.nodeType === 1) {
						tally(listeners, n as Element);
						for (const inner of Array.from((n as Element).querySelectorAll("*"))) {
							tally(listeners, inner);
						}
					}
				}
				islands.push({ name, html, listeners });
				start = null;
			}
		}
	}
	const bodyListeners: Record<string, number> = {};
	for (const el of Array.from(document.body.querySelectorAll("*"))) tally(bodyListeners, el);
	const boot = (globalThis as { __pjBoot?: { islands: number; mounted: number } }).__pjBoot ?? null;
	return { islands, boot: boot ? { ...boot } : null, bodyListeners };
}

// #endregion

// #region Walk

/** Mount mode: as served (`render()`), or `hydrate()` to measure what it would keep. */
type Mode = "hydrate" | "render";

/** The text of a console error or uncaught exception, numbers and origins masked to compare. */
function errorKey(text: string): string {
	return text.replace(/https?:\/\/[^/\s]+/g, "<origin>").replace(/\d+/g, "#").slice(0, 300);
}

async function load(
	context: BrowserContext,
	base: URL,
	path: string,
	mode: Mode,
): Promise<PageSnapshot> {
	const page: Page = await context.newPage();
	const errors: string[] = [];
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	page.on("pageerror", (error) => errors.push(`uncaught: ${error.message}`));
	try {
		if (mode === "hydrate") await page.addInitScript(`globalThis.__pjMount = "hydrate";`);
		await page.goto(new URL(path, base).href, { waitUntil: "load", timeout: 120_000 });
		await page.waitForFunction(
			() => {
				const marks = (globalThis as { __pjBoot?: { islands: number; mounted: number } }).__pjBoot;
				return marks !== undefined && marks.mounted >= marks.islands;
			},
			undefined,
			{ timeout: 60_000 },
		).catch(() => {});
		await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
		await page.waitForTimeout(500);
		const snapshot = await page.evaluate(snapshotInPage);
		return { ...snapshot, errors };
	} finally {
		await page.close();
	}
}

/** Listener counts that differ between two islands, as `type against → tested`. */
function listenerDiff(a: Record<string, number>, b: Record<string, number>): string[] {
	const out: string[] = [];
	for (const type of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
		if ((a[type] ?? 0) !== (b[type] ?? 0)) out.push(`${type} ${a[type] ?? 0} → ${b[type] ?? 0}`);
	}
	return out;
}

/** A serialised range as tags and text runs, one token each. */
function tokens(html: string): string[] {
	return html.match(/<[^>]*>|[^<]+/g) ?? [];
}

/** Two sides equal once every number that ends an id-like token (`autocomplete-1281`) is masked. */
const ID_NUMBER = /\b([A-Za-z][\w]*-)\d+\b/g;

/** One way an island's DOM after `hydrate()` differs from its DOM as served, after `render()`. */
export interface Mismatch {
	island: string;
	/** `id` when only an id's number differs, else `dom`. */
	kind: "id" | "dom";
	hydrate: string;
	render: string;
}

/** Every difference between an island's two mounts, each as one {@link Mismatch}. */
export function mismatches(island: string, hydrated: string, rendered: string): Mismatch[] {
	const [a, b] = [tokens(hydrated), tokens(rendered)];
	return diffHunks(a, b).map((hunk) => {
		const [h, r] = [a.slice(hunk.a, hunk.aEnd).join(""), b.slice(hunk.b, hunk.bEnd).join("")];
		const kind = h.replace(ID_NUMBER, "$1#") === r.replace(ID_NUMBER, "$1#") ? "id" : "dom";
		return { island, kind, hydrate: h.slice(0, 240), render: r.slice(0, 240) };
	});
}

/** What one route's walk found. */
interface RouteResult {
	path: string;
	identity: string;
	islands: number;
	mounted: number;
	listeners: { tested: number; against: number | null };
	/** Mounting, listener and console failures. */
	failures: string[];
	/** Where `hydrate()` would keep the server's DOM that `render()`, as served, repairs. */
	mismatches: Mismatch[];
}

/**
 * Compare one route's loads: the page as served (judged), the same page mounted with `hydrate()`
 * (measured against it), and the other build's, when there is one (the oracle for listeners and
 * console errors).
 */
export function judge(
	path: string,
	identity: string,
	served: PageSnapshot,
	hydrated: PageSnapshot,
	against: PageSnapshot | null,
): RouteResult {
	const failures: string[] = [];
	const boot = served.boot;
	if (boot === null) {
		failures.push("no boot module ran");
	} else if (boot.mounted < boot.islands) {
		failures.push(`${boot.islands - boot.mounted} of ${boot.islands} islands never mounted`);
	}
	if (hydrated.islands.length !== served.islands.length) {
		failures.push(
			`hydrate() kept ${hydrated.islands.length} island ranges, render() ${served.islands.length}`,
		);
	}
	const found: Mismatch[] = [];
	for (let i = 0; i < Math.min(hydrated.islands.length, served.islands.length); i++) {
		const [h, r] = [hydrated.islands[i], served.islands[i]];
		if (h.html !== r.html) found.push(...mismatches(`${r.name} #${i}`, h.html, r.html));
	}
	const total = (listeners: Record<string, number>) =>
		Object.values(listeners).reduce((n, v) => n + v, 0);
	if (against !== null) {
		if (against.islands.length === served.islands.length) {
			for (let i = 0; i < against.islands.length; i++) {
				const [a, b] = [against.islands[i], served.islands[i]];
				const diff = listenerDiff(a.listeners, b.listeners);
				if (a.name !== b.name) failures.push(`island #${i}: ${a.name} there, ${b.name} here`);
				else if (diff.length > 0) failures.push(`${b.name} #${i}: listeners ${diff.join(", ")}`);
			}
		} else {
			failures.push(`${against.islands.length} islands there, ${served.islands.length} here`);
		}
		const known = new Set(against.errors.map(errorKey));
		for (const error of served.errors) {
			if (!known.has(errorKey(error))) failures.push(`console: ${error.slice(0, 300)}`);
		}
	} else {
		for (const error of served.errors) failures.push(`console: ${error.slice(0, 300)}`);
	}
	return {
		path,
		identity,
		islands: boot?.islands ?? 0,
		mounted: boot?.mounted ?? 0,
		listeners: {
			tested: total(served.bodyListeners),
			against: against ? total(against.bodyListeners) : null,
		},
		failures,
		mismatches: found,
	};
}

// #endregion

// #region Partials

/** Set on the page before a move: a new document would not hold it. */
const KEPT = "__pjWalkKept";

/** Runs in the page: everything it says, figures masked because a clock or a count may tick. */
const SAYS = () => document.body.innerText.replace(/\d+/g, "#");

/** What one start page's two moves did. */
export interface PartialResult {
	path: string;
	to: string;
	/** The partials the two answers brought. */
	swapped: string[];
	failures: string[];
}

/** The partials an answer carries, by name. */
export function partialNames(html: string): string[] {
	return [...new Set([...html.matchAll(/<!--pj:partial:([^>]+?)-->/g)].map((m) => m[1]))];
}

/** Wait until the page has said the same thing for a second, its requests done. */
async function settle(page: Page): Promise<void> {
	await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
	let was = "";
	for (let same = 0, i = 0; same < 4 && i < 80; i++) {
		const says = await page.evaluate(SAYS);
		same = says === was ? same + 1 : 0;
		was = says;
		await page.waitForTimeout(250);
	}
}

/** Click the page's first client link to another address, then go Back, and judge both moves. */
async function walkPartials(
	context: BrowserContext,
	base: URL,
	start: PartialStart,
): Promise<PartialResult> {
	const page = await context.newPage();
	const result: PartialResult = { path: start.path, to: "", swapped: [], failures: [] };
	const answers: Promise<string>[] = [];
	page.on("response", (response) => {
		if (new URL(response.url()).searchParams.has("fresh-partial")) {
			answers.push(response.text().catch(() => ""));
		}
	});
	/** Make one move, wait for its answer, then for the page to settle; the rules are the header's. */
	const move = async (label: string, act: () => Promise<unknown>) => {
		const before = await page.evaluate(SAYS);
		const seen = answers.length;
		await page.evaluate(
			(kept) => void ((globalThis as Record<string, unknown>)[kept] = true),
			KEPT,
		);
		await act();
		for (let i = 0; i < 100 && answers.length === seen; i++) await page.waitForTimeout(100);
		await settle(page);
		if (await page.evaluate(SAYS) === before) {
			result.failures.push(`${label}: the page says what it said before`);
		}
		if (!await page.evaluate((kept) => kept in globalThis, KEPT)) {
			result.failures.push(`${label}: a new document loaded`);
		}
		if (answers.length - seen !== 1) {
			result.failures.push(`${label}: ${answers.length - seen} partial requests, not 1`);
		}
		const names = partialNames((await Promise.all(answers.slice(seen))).join(""));
		const missing = start.names.filter((name) => !names.includes(name));
		if (names.length === 0 || missing.length > 0) {
			result.failures.push(`${label}: no partial ${missing.join(", ") || "came"}`);
		}
		result.swapped = [...new Set([...result.swapped, ...names])];
	};
	try {
		await page.goto(new URL(start.path, base).href, { waitUntil: "load", timeout: 120_000 });
		await settle(page);
		const says = await page.evaluate(SAYS);
		const from = page.url();
		const links = page.locator(
			`[f-client-nav]:not([f-client-nav="false"]) a[href], a[href][f-client-nav]:not([f-client-nav="false"])`,
		);
		for (let i = 0, n = await links.count(); i < n && result.to === ""; i++) {
			const link = links.nth(i);
			const to = await link.evaluate((el) => {
				const anchor = el as HTMLAnchorElement;
				const mine = anchor.closest("[f-client-nav]")?.getAttribute("f-client-nav") !== "false";
				return mine && anchor.origin === location.origin && anchor.pathname !== location.pathname
					? anchor.pathname
					: "";
			});
			if (to === "" || !await link.isVisible()) continue;
			result.to = to;
			await move("click", () => link.click());
		}
		if (result.to === "") {
			result.failures.push("no client link to another address");
			return result;
		}
		if (new URL(page.url()).pathname !== result.to) {
			result.failures.push(`click: the address is ${new URL(page.url()).pathname}`);
		}
		await move("back", () => page.evaluate(() => history.back()));
		if (page.url() !== from) result.failures.push("back: the address is not the first one");
		const now = new Set((await page.evaluate(SAYS)).split("\n"));
		const lost = says.split("\n").filter((line) => !now.has(line));
		if (lost.length > 0) {
			result.failures.push(`back: the page no longer says "${lost.join(" / ").slice(0, 160)}"`);
		}
		return result;
	} finally {
		await page.close();
	}
}

// #endregion

// #region Sign-in

async function devPassword(): Promise<string> {
	const env = process.env.E2E_PASSWORD;
	if (env) return env;
	const seed = await readFile(`${ROOT}documentation/database/Seed.md`, "utf8");
	const match = seed.match(/uses the password \*\*`([^`]+)`\*\*/);
	if (!match) throw new Error("set E2E_PASSWORD: Seed.md no longer documents the dev password");
	return match[1];
}

/**
 * A context on `base`: signed in as a seed persona (its handle), with a saved session (its cookies),
 * or a guest's (`null`). Every `/api` request that is not a GET is aborted.
 */
async function contextFor(
	browser: Browser,
	base: URL,
	identity: string | readonly SessionCookie[] | null,
): Promise<BrowserContext> {
	const context = await browser.newContext({
		locale: "en-GB",
		viewport: { width: 1440, height: 900 },
	});
	await context.addInitScript(ESBUILD_NAME);
	await context.addInitScript(COUNT_LISTENERS);
	if (typeof identity === "string") {
		const res = await context.request.post(new URL("/api/auth/login", base).href, {
			headers: { origin: base.origin },
			data: {
				identifier: `${identity}@projective.dev`,
				password: await devPassword(),
				captchaToken: "XXXX.DUMMY.TOKEN.XXXX",
			},
		});
		if (res.status() !== 200) {
			throw new Error(`sign-in as ${identity} on ${base.origin} answered ${res.status()}`);
		}
	} else if (identity !== null) {
		await context.addCookies([...identity]);
	}
	await context.route(
		"**/api/**",
		(route) => route.request().method() === "GET" ? route.continue() : route.abort(),
	);
	return context;
}

// #endregion

// #region Main

async function main(): Promise<number> {
	let flags: Flags;
	try {
		flags = parseFlags(process.argv.slice(2));
	} catch (err) {
		console.error(`hydration:walk: ${(err as Error).message}`);
		return 2;
	}
	// Loaded here, not at the top: importing Playwright reads the OS release, which the unit tests'
	// grants refuse.
	const { chromium } = await import("playwright-core");
	let browser: Browser;
	try {
		browser = await chromium.launch(flags.chromium ? { executablePath: flags.chromium } : {});
	} catch (err) {
		console.error(
			`hydration:walk: Chromium did not start (pass --chromium or set E2E_CHROMIUM): ${
				(err as Error).message.split("\n")[0]
			}`,
		);
		return 2;
	}
	try {
		const results: RouteResult[] = [];
		const partials: PartialResult[] = [];
		const session = flags.session ? await readSession(flags.session, flags.url) : null;
		const member = session ? "session" : flags.persona;
		for (const [identity, paths] of [["guest", flags.guest], [member, flags.signedIn]] as const) {
			const starts = identity === "guest" ? [] : flags.partials;
			if (paths.length + starts.length === 0) continue;
			const who = identity === "guest" ? null : session ?? flags.persona;
			const tested = await contextFor(browser, flags.url, who);
			const other = flags.against ? await contextFor(browser, flags.against, who) : null;
			for (const path of paths) {
				const served = await load(tested, flags.url, path, "render");
				const hydrated = await load(tested, flags.url, path, "hydrate");
				const oracle = other && flags.against
					? await load(other, flags.against, path, "render")
					: null;
				const result = judge(path, identity, served, hydrated, oracle);
				results.push(result);
				const listeners = `${result.listeners.tested} listeners` +
					(result.listeners.against === null ? "" : ` (${result.listeners.against} there)`);
				const verdict = result.failures.length ? "fail" : result.mismatches.length ? "diff" : "ok";
				const ids = result.mismatches.filter((m) => m.kind === "id").length;
				console.log(
					`${verdict.padEnd(5)} ${identity} ${path} · ` +
						`${result.mounted}/${result.islands} islands mounted · ${listeners} · ` +
						`${result.mismatches.length} hydrate() differences (${ids} id)`,
				);
				for (const failure of result.failures) console.log(`      ${failure}`);
				for (const m of result.mismatches) {
					console.log(
						`      ${m.kind} ${m.island}: hydrate ${m.hydrate.slice(0, 160)} · render ${
							m.render.slice(0, 160)
						}`,
					);
				}
			}
			for (const start of starts) {
				const result = await walkPartials(tested, flags.url, start);
				partials.push(result);
				console.log(
					`${(result.failures.length ? "fail" : "ok").padEnd(5)} ${identity} ${result.path} → ` +
						`${result.to || "?"} and back · partials ${result.swapped.join(", ") || "none"}`,
				);
				for (const failure of result.failures) console.log(`      ${failure}`);
			}
			await tested.close();
			await other?.close();
		}
		await mkdir(`${ROOT}apps/web/_fresh/parity`, { recursive: true });
		await writeFile(`${ROOT}${REPORT}`, JSON.stringify({ results, partials }, null, "\t"));
		const unswapped = partials.filter((r) => r.failures.length > 0).length;
		const failed = results.filter((r) => r.failures.length > 0).length;
		const differ = results.filter((r) => r.failures.length === 0 && r.mismatches.length > 0).length;
		const all = results.flatMap((r) => r.mismatches);
		const islands = new Set(all.map((m) => `${m.kind} ${m.island}`));
		console.log(
			`hydration:walk: ${results.length} routes · ${
				results.length - failed - differ
			} ok · ${differ} with hydrate() differences · ` +
				`${failed} fail · ${all.length} hydrate() differences (${
					all.filter((m) => m.kind === "id").length
				} id) in ` +
				`${[...islands].join(", ") || "no island"} · partials ${
					new Set(partials.flatMap((r) => r.swapped)).size
				} swapped over ${partials.length} pages, ${unswapped} fail · ${REPORT}`,
		);
		return failed + unswapped + (flags.hydrateGate ? differ : 0) > 0 ? 1 : 0;
	} catch (err) {
		console.error(`hydration:walk: ${(err as Error).message}`);
		return 2;
	} finally {
		await browser.close();
	}
}

if (isEntryPoint(import.meta)) process.exitCode = await main();

// #endregion
