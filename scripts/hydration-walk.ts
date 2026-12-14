/// <reference lib="dom" />
/**
 * RT9's hydration walk (Decision #756 (G)(6)), dev only: loads pages from a running server built with
 * `PAGE_RENDERER=own` in headless Chromium, and proves each island came alive the way it does under
 * Fresh.
 *
 * Each route is loaded three times. Twice from the own server: once as served, where the boot module
 * mounts every island with Preact's `render()`, as Fresh does (Decision #760 (c)), and once with
 * `globalThis.__pjMount = "hydrate"` set before any page script runs, where it mounts with
 * `hydrate()`. And once from the Fresh server when `--fresh` names one. Then, per page:
 * - every island range the server wrote was mounted (the boot module's `__pjBoot` counts);
 * - each island carries the event listeners it carries under Fresh, counted per element by wrapping
 *   `EventTarget.prototype.addEventListener` before any page script runs: an island that mounted but
 *   wired nothing would show here;
 * - no console error or uncaught exception that the same page under Fresh does not also raise;
 * - and, measured apart, where each island's DOM after `hydrate()` differs from its DOM as served.
 *   `hydrate()` keeps whatever the server wrote where the client would write something else;
 *   `render()` repairs it. So a difference is a server/client mismatch that `render()` hides, and
 *   `hydrate()` becomes the default only once there are none (#760 (c)). Three differences are
 *   excused, because they change nothing a reader or a script sees: attributes compare in name
 *   order (`render()` drops an attribute the server wrote in another case, `tabindex` for
 *   `tabIndex`, and adds it back last), a `style` attribute compares as the browser parses it (the
 *   server writes `--x:1`, the browser `--x: 1`), and `data-frsh-key`, Fresh's key marker that
 *   nothing reads under `own` (RT10 retires it), is dropped. A difference whose two sides differ
 *   only in an id's number is reported as an id mismatch.
 *
 * No write leaves the browser: every request to `/api` other than a GET is aborted.
 *
 * Usage: `deno task hydration:walk --own http://127.0.0.1:13912 [--fresh http://127.0.0.1:13911]`.
 * Flags:
 * - `--own`: the own server, a local URL (required).
 * - `--fresh`: the Fresh server to compare listeners and console errors with.
 * - `--route <path>`, repeatable: guest routes in place of the default ten.
 * - `--signed-in <path>`, repeatable: routes walked as `--as`.
 * - `--as <handle>`: the seed persona (default `marisdelacroix`).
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
 * Reach (the deno task's grant): it reads the checkout and the environment, writes the report, talks
 * to the two local servers, and starts Chromium.
 */

// #region Imports
import { mkdir, readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Page } from "playwright-core";
import { diffHunks } from "./page-parity.ts";
import { isEntryPoint } from "./script-runtime.ts";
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

interface Flags {
	own: URL;
	fresh: URL | null;
	guest: string[];
	signedIn: string[];
	persona: string;
	chromium: string | null;
	/** A `hydrate()` difference fails the walk. */
	hydrateGate: boolean;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A local server's URL, or a thrown message for exit 2. */
function localUrl(flag: string, value: string): URL {
	if (!URL.canParse(value)) throw new Error(`${flag} must be a URL`);
	const url = new URL(value);
	if (!LOCAL_HOSTS.has(url.hostname) && !url.hostname.endsWith(".localhost")) {
		throw new Error(`${flag} must be a local server`);
	}
	return url;
}

/** Read the flags, or throw a message for exit 2. */
export function parseFlags(args: readonly string[]): Flags {
	let own: URL | null = null;
	let fresh: URL | null = null;
	const guest: string[] = [];
	const signedIn: string[] = [];
	let persona = "marisdelacroix";
	let browser: string | null = process.env.E2E_CHROMIUM ?? null;
	let hydrateGate = false;
	for (let i = 0; i < args.length; i++) {
		const flag = args[i];
		const value = () => {
			const v = args[++i];
			if (v === undefined) throw new Error(`${flag} needs a value`);
			return v;
		};
		if (flag === "--own") own = localUrl(flag, value());
		else if (flag === "--fresh") fresh = localUrl(flag, value());
		else if (flag === "--route") guest.push(value());
		else if (flag === "--signed-in") signedIn.push(value());
		else if (flag === "--as") persona = value();
		else if (flag === "--chromium") browser = value();
		else if (flag === "--hydrate-gate") hydrateGate = true;
		else throw new Error(`unknown flag ${flag}`);
	}
	if (own === null) {
		throw new Error("--own is required: the URL of a server built with PAGE_RENDERER=own");
	}
	if (!/^[a-z0-9_]+$/.test(persona)) throw new Error("--as takes a seed handle");
	for (const path of [...guest, ...signedIn]) {
		if (!path.startsWith("/")) throw new Error(`a route is a path from /, got ${path}`);
	}
	const custom = guest.length + signedIn.length > 0;
	return {
		own,
		fresh,
		guest: custom ? guest : GUEST_ROUTES,
		signedIn: custom ? signedIn : SIGNED_IN_ROUTES,
		persona,
		chromium: browser,
		hydrateGate,
	};
}

// #endregion

// #region In the page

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
	/** The boot module's counts; `null` under Fresh. */
	boot: { islands: number; mounted: number } | null;
	/** Listeners over every element in `<body>`, for a server whose ranges are gone after mounting. */
	bodyListeners: Record<string, number>;
	errors: string[];
}

/** Runs in the page: the root island ranges (`pj:` or `frsh:`), each serialised with its listeners. */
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
	const open = /^(?:pj|frsh):island:([^:]*):/;
	const close = /^\/(?:pj|frsh):island$/;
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
	own: boolean,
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
		if (own) {
			await page.waitForFunction(
				() => {
					const marks =
						(globalThis as { __pjBoot?: { islands: number; mounted: number } }).__pjBoot;
					return marks !== undefined && marks.mounted >= marks.islands;
				},
				undefined,
				{ timeout: 60_000 },
			).catch(() => {});
		}
		await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
		await page.waitForTimeout(500);
		const snapshot = await page.evaluate(snapshotInPage);
		return { ...snapshot, errors };
	} finally {
		await page.close();
	}
}

/** Listener counts that differ between two islands, as `type fresh → own`. */
function listenerDiff(fresh: Record<string, number>, own: Record<string, number>): string[] {
	const out: string[] = [];
	for (const type of [...new Set([...Object.keys(fresh), ...Object.keys(own)])].sort()) {
		if ((fresh[type] ?? 0) !== (own[type] ?? 0)) {
			out.push(`${type} ${fresh[type] ?? 0} → ${own[type] ?? 0}`);
		}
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
	listeners: { own: number; fresh: number | null };
	/** Mounting, listener and console failures. */
	failures: string[];
	/** Where `hydrate()` would keep the server's DOM that `render()`, as served, repairs. */
	mismatches: Mismatch[];
}

/**
 * Compare one route's three loads: the own page as served (judged), the same page mounted with
 * `hydrate()` (measured against it), and Fresh's (the oracle for listeners and console errors).
 */
export function judge(
	path: string,
	identity: string,
	served: PageSnapshot,
	hydrated: PageSnapshot,
	fresh: PageSnapshot | null,
): RouteResult {
	const failures: string[] = [];
	const boot = served.boot;
	if (boot === null) {
		failures.push("no boot module ran: is this server built with PAGE_RENDERER=own?");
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
	if (fresh !== null) {
		if (fresh.islands.length === served.islands.length && fresh.islands.length > 0) {
			for (let i = 0; i < fresh.islands.length; i++) {
				const [f, o] = [fresh.islands[i], served.islands[i]];
				const diff = listenerDiff(f.listeners, o.listeners);
				if (f.name !== o.name) {
					failures.push(`island #${i}: ${f.name} under Fresh, ${o.name} under own`);
				} else if (diff.length > 0) failures.push(`${o.name} #${i}: listeners ${diff.join(", ")}`);
			}
		} else {
			const diff = listenerDiff(fresh.bodyListeners, served.bodyListeners);
			if (diff.length > 0) {
				failures.push(`page listeners (Fresh's ranges are not comparable): ${diff.join(", ")}`);
			}
		}
		const known = new Set(fresh.errors.map(errorKey));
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
			own: total(served.bodyListeners),
			fresh: fresh ? total(fresh.bodyListeners) : null,
		},
		failures,
		mismatches: found,
	};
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

/** A context signed in as `persona` on `base`, or a guest one; every non-GET `/api` request aborted. */
async function contextFor(
	browser: Browser,
	base: URL,
	persona: string | null,
): Promise<BrowserContext> {
	const context = await browser.newContext({
		locale: "en-GB",
		viewport: { width: 1440, height: 900 },
	});
	await context.addInitScript(COUNT_LISTENERS);
	if (persona !== null) {
		const res = await context.request.post(new URL("/api/auth/login", base).href, {
			headers: { origin: base.origin },
			data: {
				identifier: `${persona}@projective.dev`,
				password: await devPassword(),
				captchaToken: "XXXX.DUMMY.TOKEN.XXXX",
			},
		});
		if (res.status() !== 200) {
			throw new Error(`sign-in as ${persona} on ${base.origin} answered ${res.status()}`);
		}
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
		for (
			const [identity, paths] of [["guest", flags.guest], [flags.persona, flags.signedIn]] as const
		) {
			if (paths.length === 0) continue;
			const persona = identity === "guest" ? null : identity;
			const own = await contextFor(browser, flags.own, persona);
			const fresh = flags.fresh ? await contextFor(browser, flags.fresh, persona) : null;
			for (const path of paths) {
				const served = await load(own, flags.own, path, "render", true);
				const hydrated = await load(own, flags.own, path, "hydrate", true);
				const oracle = fresh && flags.fresh
					? await load(fresh, flags.fresh, path, "render", false)
					: null;
				const result = judge(path, identity, served, hydrated, oracle);
				results.push(result);
				const listeners = result.listeners.fresh === null
					? `${result.listeners.own} listeners`
					: `listeners fresh ${result.listeners.fresh}, own ${result.listeners.own}`;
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
			await own.close();
			await fresh?.close();
		}
		await mkdir(`${ROOT}apps/web/_fresh/parity`, { recursive: true });
		await writeFile(`${ROOT}${REPORT}`, JSON.stringify(results, null, "\t"));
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
				`${[...islands].join(", ") || "no island"} · ${REPORT}`,
		);
		return failed + (flags.hydrateGate ? differ : 0) > 0 ? 1 : 0;
	} catch (err) {
		console.error(`hydration:walk: ${(err as Error).message}`);
		return 2;
	} finally {
		await browser.close();
	}
}

if (isEntryPoint(import.meta)) process.exitCode = await main();

// #endregion
