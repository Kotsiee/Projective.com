/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import { type Browser, chromium, type Page } from "npm:playwright-core@1.56.1";

/**
 * screen-share.spec — screen sharing mode's merge gate (Decision #297, DESIGN_SYSTEM.md §B.14):
 * with `pj.screen_share=1`, every sensitive surface a seeded persona can open shows no raw money
 * figure, email address, phone number or meeting URL — not in its visible text and not in any
 * `data-*`, `title` or `aria-*` attribute — and no project header names its client's legal name.
 *
 * It drives a RUNNING dev server on the LIVE local database (`deno task dev`), signs in as the
 * seeded personas (Seed.md) and walks their surfaces twice: once as the browser paints them, and once
 * with JavaScript off, so the server's own first byte is held to the same rule (a page that flashes a
 * real balance before hiding it is a defect). A third test turns the mode on and off the four ways a
 * person can (the chord, the top-bar mark, the account menu, Settings) and checks another tab
 * follows. Every non-GET API call is aborted, so nothing is written. Message text is exempt (it stays readable by rule); island props serialized into
 * `<script>` are outside the threat model (Decision #297 flag (g)) and are not read.
 *
 *   deno test --allow-env --allow-read --allow-write --allow-net --allow-run --allow-sys \
 *     apps/web/tests/e2e/screen-share.spec.ts
 *
 * Environment: `E2E_BASE_URL` (default `http://localhost:13041`), `E2E_PASSWORD` (default the shared
 * dev password documented in Seed.md, read at runtime — never committed), `E2E_CHROMIUM`,
 * `E2E_DOCKER`, `E2E_DB_CONTAINER` (as `billing.spec.ts`), `E2E_AREAS` (a comma list to run a
 * subset), `E2E_SHOTS` (a directory to save a screenshot per page), `E2E_TIMEOUT_MS` (a page's
 * load budget, default 120 s; a cold dev server under load needs more).
 */

// #region Configuration
const BASE = Deno.env.get("E2E_BASE_URL") ?? "http://localhost:13041";
const ROOT = new URL("../../../../", import.meta.url);
const DOCKER = Deno.env.get("E2E_DOCKER") ?? "docker";
const CONTAINER = Deno.env.get("E2E_DB_CONTAINER") ?? "supabase_db_Projective";
const SHOTS = Deno.env.get("E2E_SHOTS");
const ONLY = Deno.env.get("E2E_AREAS")?.split(",").map((a) => a.trim()).filter(Boolean);
const PAGE_TIMEOUT = Number(Deno.env.get("E2E_TIMEOUT_MS") ?? 120_000);

interface Area {
	area: string;
	/** The seeded persona whose surfaces these are. */
	who: string;
	/** Static paths, plus `{project}` expanded to each project the persona can open. */
	paths: string[];
}

const AREAS: Area[] = [
	{
		area: "wallet",
		who: "marisdelacroix",
		paths: ["/wallet", "/wallet/transactions", "/wallet/invoices", "/wallet/analytics"],
	},
	{
		area: "settings",
		who: "marisdelacroix",
		paths: [
			"/settings/account",
			"/settings/billing",
			"/settings/verification",
			"/settings/integrations",
			"/settings/privacy",
		],
	},
	{ area: "home", who: "marisdelacroix", paths: ["/home", "/home/analytics", "/home/activity"] },
	{ area: "home-team", who: "kwamemensah", paths: ["/home", "/home/activity"] },
	{ area: "notifications", who: "marisdelacroix", paths: ["/notifications"] },
	{ area: "projects", who: "noor", paths: ["{project}", "{project}/board"] },
	{ area: "projects-team", who: "hannahcole", paths: ["{project}", "{project}/board"] },
	{ area: "calendar", who: "marisdelacroix", paths: ["/calendar"] },
	{ area: "files", who: "inesduarte", paths: ["/files"] },
	{
		area: "team-payouts",
		who: "kwamemensah",
		paths: ["/teams/northloop", "/teams/northloop/payouts"],
	},
	{ area: "business", who: "priyaraman", paths: ["/businesses/heliafinance"] },
	{
		area: "discovery",
		who: "renkoda",
		paths: ["/explore", "/inesduarte", "/catalogue", "/view/svc-wjohm5fqgo"],
	},
];

/** A currency mark beside a digit, either side: `£1,200`, `US$5`, `1 250,50 kr`, `GBP 950`. */
const MONEY =
	/(?:[£$€¥₹]|\b(?:GBP|USD|EUR|CAD|AUD|JPY|CHF|SEK|NZD)\s?)\d|\d[\d.,  ]*\s?(?:[£€₹]|\b(?:GBP|USD|EUR|SEK)\b)/;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/i;
const PHONE = /\+\d[\d\s().-]{7,}\d/;
const MEETING =
	/https?:\/\/(?:meet\.google\.com|[\w-]+\.zoom\.us|zoom\.us|teams\.microsoft\.com|whereby\.com|meet\.jit\.si)\S*/i;
const DETECTORS: Array<[string, RegExp]> = [
	["money", MONEY],
	["email", EMAIL],
	["phone", PHONE],
	["meeting", MEETING],
];
// #endregion

// #region Harness
async function password(): Promise<string> {
	const env = Deno.env.get("E2E_PASSWORD");
	if (env) return env;
	const seed = await Deno.readTextFile(new URL("documentation/database/Seed.md", ROOT));
	const match = seed.match(/uses the password \*\*`([^`]+)`\*\*/);
	if (!match) throw new Error("Set E2E_PASSWORD: Seed.md no longer documents the dev password.");
	return match[1];
}

async function sql(text: string): Promise<string[]> {
	const child = new Deno.Command(DOCKER, {
		args: ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-qAt"],
		stdin: "piped",
		stdout: "piped",
		stderr: "piped",
	}).spawn();
	const writer = child.stdin.getWriter();
	await writer.write(new TextEncoder().encode(text));
	await writer.close();
	const out = await child.output();
	if (!out.success) throw new Error(`psql failed: ${new TextDecoder().decode(out.stderr)}`);
	return new TextDecoder().decode(out.stdout).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

async function launch(): Promise<Browser> {
	const executablePath = Deno.env.get("E2E_CHROMIUM");
	if (executablePath) return await chromium.launch({ executablePath, headless: true });
	try {
		return await chromium.launch({ headless: true });
	} catch {
		return await chromium.launch({ channel: "chrome", headless: true });
	}
}

/** The projects a persona takes part in, by routed slug, with the client's legal name if any. */
async function projectsOf(who: string): Promise<Array<{ slug: string; legal: string | null }>> {
	const rows = await sql(`
		with me as (select id from auth.users where email = '${who}@projective.dev')
		select p.slug || '|' || coalesce(b.legal_name, '')
		from projects.projects p
		left join org.business_profiles b on b.id = p.client_business_id
		where p.slug is not null and (
			p.owner_user_id = (select id from me) or p.client_user_id = (select id from me)
			or exists (select 1 from projects.project_participants pp
				where pp.project_id = p.id and pp.profile_id = (select id from me)))
		order by p.created_at limit 2;`);
	return rows.map((r) => {
		const [slug, legal] = r.split("|");
		return { slug, legal: legal || null };
	});
}

/** How a walk's browser starts: with the mode's cookie or without, and with JavaScript or without. */
interface WalkOptions {
	sharing: boolean;
	javaScript: boolean;
}

async function signIn(
	browser: Browser,
	who: string,
	options: WalkOptions = { sharing: true, javaScript: true },
): Promise<Page> {
	const context = await browser.newContext({
		baseURL: BASE,
		viewport: { width: 1440, height: 960 },
		javaScriptEnabled: options.javaScript,
	});
	if (options.sharing) {
		await context.addCookies([{ name: "pj.screen_share", value: "1", url: BASE }]);
	}
	await context.route("**/api/**", async (route) => {
		const req = route.request();
		const path = new URL(req.url()).pathname;
		const read = req.method() === "GET" || req.method() === "HEAD";
		return read || path.startsWith("/api/auth/") ? await route.continue() : await route.abort();
	});
	const res = await context.request.post("/api/auth/login", {
		data: {
			identifier: `${who}@projective.dev`,
			password: await password(),
			captchaToken: "XXXX.DUMMY.TOKEN.XXXX",
		},
		headers: { origin: new URL(BASE).origin },
	});
	assertEquals(res.status(), 200, `sign-in as ${who} failed (${res.status()})`);
	return await context.newPage();
}

/**
 * Every text node in the document (messages exempt; screen-reader-only text counts, because it is
 * in the DOM and in the accessible name) and every `data-*`, `title` and `aria-*` value. Text
 * nodes of one element join with a space; text in different elements joins with U+2063, which no
 * detector's `\s` crosses, so a currency code ending one line and a count starting the next
 * ("Listed at US$•••••• USD" beside a stage numbered "1") are never read as one figure.
 */
function harvest(): { text: string; attributes: string[]; active: string | null } {
	const exempt =
		"script, style, template, .msg-bubble__body, .msg-conv__body, .msg-ctx__body, [data-dev-overlay]";
	const parts: string[] = [];
	let last: Element | null = null;
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const parent = node.parentElement;
		if (!parent || parent.closest(exempt)) continue;
		if (parts.length > 0) parts.push(parent === last ? " " : "\u2063");
		parts.push(node.textContent ?? "");
		last = parent;
	}
	const attributes: string[] = [];
	for (const el of document.body.querySelectorAll("*")) {
		if (el.closest(exempt)) continue;
		for (const attr of Array.from(el.attributes)) {
			const n = attr.name;
			if (n === "title" || n.startsWith("aria-") || n.startsWith("data-")) {
				attributes.push(`${n}="${attr.value}"`);
			}
		}
	}
	return {
		text: parts.join(""),
		attributes,
		active: document.documentElement.getAttribute("data-screen-share"),
	};
}

function headerText(): string {
	const header = document.querySelector(
		".ui-middle-nav__header, [data-band='header'], .prj-header, header[role='banner']",
	);
	return header?.textContent ?? "";
}
// #endregion

// #region The gate
/** Walk every area with the mode on and return what leaked. */
async function sweep(javaScript: boolean): Promise<string[]> {
	const browser = await launch();
	const findings: string[] = [];
	const pass = javaScript ? "" : " (server render)";
	try {
		for (const { area, who, paths } of AREAS) {
			if (ONLY && !ONLY.includes(area)) continue;
			const page = await signIn(browser, who, { sharing: true, javaScript });
			const projects = paths.some((p) => p.includes("{project}")) ? await projectsOf(who) : [];
			const routes = paths.flatMap((p) =>
				p.includes("{project}")
					? projects.map((pr) => ({
						path: p.replace("{project}", `/projects/${pr.slug}`),
						legal: pr.legal,
					}))
					: [{ path: p, legal: null as string | null }]
			);
			for (const { path, legal } of routes) {
				const res = await page.goto(path, { waitUntil: "load", timeout: PAGE_TIMEOUT });
				await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
				await page.waitForTimeout(600);
				const status = res?.status() ?? 0;
				const seen = await page.evaluate(harvest);
				if (SHOTS) {
					await page.screenshot({
						path: `${SHOTS}/${area}${javaScript ? "" : "-ssr"}-${path.replace(/\W+/g, "_")}.png`,
					});
				}
				if (seen.active !== "active") {
					findings.push(`${area} ${path}${pass}: the mode is not on (${status})`);
				}
				for (const [kind, re] of DETECTORS) {
					const inText = seen.text.match(re);
					if (inText) findings.push(`${area} ${path}${pass}: ${kind} in text "${inText[0]}"`);
					const inAttr = seen.attributes.find((a) => re.test(a));
					if (inAttr) findings.push(`${area} ${path}${pass}: ${kind} in ${inAttr.slice(0, 120)}`);
				}
				if (legal) {
					const header = await page.evaluate(headerText);
					if (header.includes(legal)) {
						findings.push(`${area} ${path}${pass}: client legal name "${legal}" in header`);
					}
				}
			}
			await page.context().close();
		}
	} finally {
		await browser.close();
	}
	return findings;
}

Deno.test({
	name: "screen sharing mode — no sensitive value reaches the frame on any walked surface",
	sanitizeOps: false,
	sanitizeResources: false,
	async fn() {
		const findings = await sweep(true);
		assert(findings.length === 0, `screen sharing leaks:\n${findings.join("\n")}`);
	},
});

Deno.test({
	name: "screen sharing mode — the server's first byte is already masked (JavaScript off)",
	sanitizeOps: false,
	sanitizeResources: false,
	async fn() {
		const findings = await sweep(false);
		assert(findings.length === 0, `screen sharing leaks before hydration:\n${findings.join("\n")}`);
	},
});
// #endregion

// #region The switches
/** What the page shows now: whether the mode is on, the top-bar mark, and a raw figure in its text. */
function shown(moneySource: string): { active: boolean; mark: boolean; money: boolean } {
	const money = new RegExp(moneySource);
	const exempt = "script, style, template, [data-dev-overlay]";
	const parts: string[] = [];
	let last: Element | null = null;
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const parent = node.parentElement;
		if (!parent || parent.closest(exempt)) continue;
		if (parts.length > 0) parts.push(parent === last ? " " : "\u2063");
		parts.push(node.textContent ?? "");
		last = parent;
	}
	return {
		active: document.documentElement.getAttribute("data-screen-share") === "active",
		mark: !!document.querySelector('button[aria-label="Screen sharing mode on, turn off"]'),
		money: money.test(parts.join("")),
	};
}

async function state(page: Page) {
	return await page.evaluate(shown, MONEY.source);
}

/** Wait until `page` shows the mode as `on` (and, when on, its mark), or fail naming `how`. */
async function expectMode(page: Page, on: boolean, how: string): Promise<void> {
	const until = Date.now() + 15_000;
	let last = await state(page);
	while (Date.now() < until) {
		last = await state(page);
		if (last.active === on && last.mark === on && (!on || !last.money)) return;
		await page.waitForTimeout(250);
	}
	throw new Error(`${how}: expected the mode ${on ? "on" : "off"}, saw ${JSON.stringify(last)}`);
}

/**
 * Press the chord until the bridge answers: a key pressed before the page hydrates reaches no
 * listener, and a cold dev server can take a minute to hydrate.
 */
async function pressChordUntil(page: Page, on: boolean): Promise<void> {
	const until = Date.now() + PAGE_TIMEOUT;
	while (Date.now() < until) {
		await page.keyboard.press("Control+Shift+S");
		await page.waitForTimeout(1_500);
		if ((await state(page)).active === on) return;
	}
	throw new Error(`the chord never turned the mode ${on ? "on" : "off"}`);
}

Deno.test({
	name:
		"screen sharing mode — the chord, the top-bar mark, the account menu and Settings switch it, in every tab",
	sanitizeOps: false,
	sanitizeResources: false,
	async fn() {
		if (ONLY && !ONLY.includes("switches")) return;
		const browser = await launch();
		try {
			const page = await signIn(browser, "marisdelacroix", { sharing: false, javaScript: true });
			const other = await page.context().newPage();
			for (const tab of [page, other]) {
				await tab.goto("/wallet", { waitUntil: "load", timeout: PAGE_TIMEOUT });
				await tab.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
			}
			const before = await state(page);
			assert(!before.active && !before.mark, "the mode is on before anything turned it on");
			assert(
				before.money,
				"the wallet shows no figure with the mode off, so the walk proves nothing",
			);

			// The chord, from the page body: this tab masks, the other tab follows.
			await page.bringToFront();
			await pressChordUntil(page, true);
			await expectMode(page, true, "the chord");
			await expectMode(other, true, "the other tab after the chord");
			const cookie = (await page.context().cookies()).find((c) => c.name === "pj.screen_share");
			assertEquals(cookie?.value, "1", "the cookie mirror is not written");

			// The top-bar mark turns it off everywhere.
			await page.click('button[aria-label="Screen sharing mode on, turn off"]');
			await expectMode(page, false, "the top-bar mark");
			await expectMode(other, false, "the other tab after the mark");

			// The account menu's switch.
			await page.click("button.shell-util__profile.shell-util__slot--desktop");
			const menuSwitch = page.locator('[role="switch"][aria-label="Screen sharing mode"]').first();
			await menuSwitch.waitFor({ state: "visible", timeout: 15_000 });
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/switches-account-menu.png` });
			assertEquals(await menuSwitch.getAttribute("aria-checked"), "false");
			await menuSwitch.click();
			await expectMode(page, true, "the account menu");
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/switches-account-menu-on.png` });
			assertEquals(await menuSwitch.getAttribute("aria-checked"), "true");
			await menuSwitch.click();
			await expectMode(page, false, "the account menu, again");
			await page.keyboard.press("Escape");

			// Settings → Privacy & screen sharing, and the chord from inside a field.
			await page.goto("/settings/privacy", { waitUntil: "load", timeout: PAGE_TIMEOUT });
			await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
			const setting = page.locator('#stg-screen-share [role="switch"]');
			await setting.waitFor({ state: "visible", timeout: 15_000 });
			await setting.click();
			await expectMode(page, true, "Settings");
			await expectMode(other, true, "the other tab after Settings");
			await setting.click();
			await expectMode(page, false, "Settings, again");

			const field = page.locator('input[type="search"]').first();
			await field.click();
			await pressChordUntil(page, true);
			assert(!(await field.inputValue()).includes("S"), "the chord typed into the field");
			await pressChordUntil(page, false);
			await expectMode(other, false, "the other tab at the end");
		} finally {
			await browser.close();
		}
	},
});
// #endregion
