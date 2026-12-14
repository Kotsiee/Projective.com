/// <reference lib="dom" />
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import axe from "npm:axe-core@4.10.3";
import { type Browser, chromium, type Locator, type Page } from "npm:playwright-core@1.56.1";
import { test } from "@projective/testing";
import process from "node:process";
import { mkdir, readFile } from "node:fs/promises";

/**
 * keyboard-money-paths.spec — every money-path choice is complete from the keyboard (work order WP4,
 * audit SC-1 and SC-2). Each surface is opened from its trigger by the keyboard alone, its choices are
 * walked with the arrows, Home and End, Tab leaves the group, Escape closes the overlay and hands focus
 * back to the trigger, and axe-core finds no serious or critical issue in the open overlay or its trigger.
 * The scan is scoped to the surface under test, so a finding elsewhere on the page cannot pass or fail it.
 *
 *   a. `/wallet` (Maris de la Croix): the hero's More actions menu, an ActionMenu. A locked action stays
 *      in the arrow ring, is named "…, unavailable" and is never `aria-disabled`.
 *   b. A One-Off `/view` page (Ren Koda buying): Continue opens the scope dialog, whose "What to
 *      fund now" radiogroup chooses between Stage 1 and the whole engagement, and the offer ledger
 *      re-derives the amount as the choice moves.
 *   c. A group-session `/view` page: Reserve a seat opens the booking dialog, whose Seats stepper steps
 *      with the arrows, never below 1 or past the seat cap, and the charged amount follows it.
 *   d. A seller's profile: Hire, then Book consultation, opens the consultation modal, whose Call type
 *      radiogroup is walked the same way.
 *   e. The public site header (signed out): the Explore menu toggle opens the mega panel, Tab enters it,
 *      and Escape closes it and returns focus to the toggle.
 *
 * Every dialog keeps one filled button. With `E2E_SHOTS` set, each open surface is captured at 1440
 * and 390 px.
 *
 * It drives a RUNNING dev server on the live local database (`deno task dev`) on a seeded database
 * (`deno task db:reset`) and writes nothing: every dialog is closed before it commits.
 *
 *   deno test --allow-env --allow-read --allow-write --allow-net --allow-run --allow-sys \
 *     apps/web/tests/e2e/keyboard-money-paths.spec.ts
 *
 * Environment: `E2E_BASE_URL` (default `http://127.0.0.1:5173`), `E2E_PASSWORD` (default the shared dev
 * password documented in Seed.md, read at runtime and never committed), `E2E_CHROMIUM` (a browser
 * executable; else the Playwright-managed Chromium, else installed Chrome), `E2E_PATIENCE_MS` (how long
 * one step may take, default 180000), `E2E_SHOTS` (a directory for the screenshots).
 */

// #region Configuration
const ROOT = new URL("../../../../", import.meta.url);
const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:5173";
const PATIENCE = Number(process.env.E2E_PATIENCE_MS ?? 180_000);
const SHOTS = process.env.E2E_SHOTS ?? null;

/** The wallet's owner (Seed.md). */
const WALLET_OWNER = "marisdelacroix";
/** The buyer on every `/view` and profile step (Seed.md). */
const BUYER = "renkoda";
/** A One-Off listing with stages: Continue ("Scope this engagement…") opens the scope dialog. */
const ONE_OFF = "/view/svc-wjohm5fqgo";
/** Maris's group-session listing "Design systems workshop", taking bookings (Seed.md). */
const GROUP_SESSION = "/view/svc-ruxa6p25af";
/** A seller whose Hire popover offers a consultation. */
const SELLER_PROFILE = `/${WALLET_OWNER}`;

/** The axe-core rule tags every surface must pass at serious or critical impact. */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const AXE_SOURCE = (axe as unknown as { source: string }).source;
// #endregion

// #region Harness
async function password(): Promise<string> {
	const env = process.env.E2E_PASSWORD;
	if (env) return env;
	const seed = await readFile(new URL("documentation/database/Seed.md", ROOT), "utf8");
	const match = seed.match(/uses the password \*\*`([^`]+)`\*\*/);
	if (!match) throw new Error("Set E2E_PASSWORD: Seed.md no longer documents the dev password.");
	return match[1];
}

async function launch(): Promise<Browser> {
	const executablePath = process.env.E2E_CHROMIUM;
	if (executablePath) return await chromium.launch({ executablePath, headless: true });
	try {
		return await chromium.launch({ headless: true });
	} catch {
		return await chromium.launch({ channel: "chrome", headless: true });
	}
}

/** A page at 1440 px, signed in as `who`, or signed out without one. */
async function open(browser: Browser, who?: string): Promise<Page> {
	const context = await browser.newContext({
		baseURL: BASE,
		viewport: { width: 1440, height: 960 },
		colorScheme: "light",
	});
	if (who) {
		const res = await context.request.post("/api/auth/login", {
			// Cloudflare's Turnstile test token; the local GoTrue runs the always-pass test secret (#447).
			data: {
				identifier: `${who}@projective.dev`,
				password: await password(),
				captchaToken: "XXXX.DUMMY.TOKEN.XXXX",
			},
			headers: { origin: new URL(BASE).origin },
			timeout: PATIENCE,
		});
		assertEquals(res.status(), 200, `sign-in as ${who} failed (${res.status()})`);
	}
	const page = await context.newPage();
	page.setDefaultTimeout(PATIENCE);
	return page;
}

/** Load a route and wait until its islands have revived (a click before then does nothing). */
async function visit(page: Page, path: string): Promise<void> {
	await page.goto(path, { waitUntil: "domcontentloaded" });
	await page.waitForLoadState("networkidle").catch(() => {});
}

/** What holds focus: its role, accessible name, checked state, and whether it is `el`. */
async function focused(page: Page, el?: Locator) {
	const handle = el ? await el.elementHandle() : null;
	return await page.evaluate((target) => {
		const a = document.activeElement as HTMLElement | null;
		return {
			role: a?.getAttribute("role") ?? a?.tagName.toLowerCase() ?? "",
			name: (a?.getAttribute("aria-label") ?? a?.textContent ?? "").trim().replace(/\s+/g, " "),
			checked: a?.getAttribute("aria-checked") ?? null,
			isTarget: target !== null && a === target,
		};
	}, handle);
}

/** Wait until focus sits on `el` (a focus hand-back can be a `setTimeout(0)` away). */
async function focusReturnsTo(page: Page, el: Locator, what: string): Promise<void> {
	const handle = await el.elementHandle();
	assert(handle, `${what}: the trigger is gone`);
	await page.waitForFunction((t) => document.activeElement === t, handle, { timeout: 5_000 })
		.catch(() => {
			throw new Error(`${what}: Escape did not return focus to the trigger`);
		});
}

/** Serious and critical axe-core findings inside `scope`: the surface under test and its trigger. */
async function seriousAxe(page: Page, scope: readonly Locator[]): Promise<string[]> {
	const loaded = await page.evaluate(() => "axe" in globalThis);
	if (!loaded) await page.evaluate(AXE_SOURCE);
	const include = await Promise.all(scope.map((l) => l.elementHandle()));
	return await page.evaluate(async ([tags, nodes]) => {
		// deno-lint-ignore no-explicit-any
		const run = (globalThis as any).axe.run as (
			context: unknown,
			options: unknown,
		) => Promise<{
			violations: Array<
				{ id: string; impact: string | null; help: string; nodes: Array<{ target: string[] }> }
			>;
		}>;
		const result = await run({ include: nodes.filter((n) => n !== null) }, {
			runOnly: { type: "tag", values: tags },
			resultTypes: ["violations"],
		});
		return result.violations
			.filter((v) => v.impact === "serious" || v.impact === "critical")
			.map((v) =>
				`${v.id} (${v.impact}): ${v.help} — ${
					v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")
				}`
			);
	}, [AXE_TAGS, include] as const);
}

async function assertAxeClean(page: Page, what: string, scope: readonly Locator[]): Promise<void> {
	const found = await seriousAxe(page, scope);
	assertEquals(found, [], `${what}: axe-core found serious issues:\n${found.join("\n")}`);
}

/** With `E2E_SHOTS`, capture the page at 1440 and 390 px, then put the width back. */
async function shoot(page: Page, name: string): Promise<void> {
	if (!SHOTS) return;
	await mkdir(SHOTS, { recursive: true });
	for (const width of [1440, 390]) {
		await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
		await page.waitForTimeout(400);
		await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
	}
	await page.setViewportSize({ width: 1440, height: 960 });
}

/** A dialog commits through one filled button, never two. */
async function assertOneFilled(dialog: Locator, what: string): Promise<void> {
	const filled = await dialog.locator(".ui-button--filled:visible").count();
	assert(filled <= 1, `${what}: ${filled} filled buttons in one dialog`);
}
// #endregion

// #region Keyboard models
/**
 * A radiogroup after the WAI-ARIA pattern: one tab stop on the checked radio, the arrows move and
 * select (wrapping), Home and End jump, Tab leaves the group and Shift+Tab comes back to the choice.
 * Returns the group's text per choice, so a caller can check what the choice drives.
 */
async function walkRadiogroup(page: Page, group: Locator, what: string): Promise<string[]> {
	const radios = group.getByRole("radio");
	const count = await radios.count();
	assert(count >= 2, `${what}: ${count} radios`);
	const checked = group.locator('[role="radio"][aria-checked="true"]');
	await ((await checked.count()) > 0 ? checked.first() : radios.first()).focus();

	const seen: string[] = [];
	await page.keyboard.press("Home");
	let at = await focused(page);
	assertEquals(at.role, "radio", `${what}: Home left the group`);
	assertEquals(at.checked, "true", `${what}: focus moved without selecting`);
	const first = at.name;
	seen.push(first);

	await page.keyboard.press("ArrowRight");
	at = await focused(page);
	assertEquals(at.checked, "true", `${what}: ArrowRight did not select`);
	assertNotEquals(at.name, first, `${what}: ArrowRight did not move`);
	seen.push(at.name);

	await page.keyboard.press("End");
	const last = (await focused(page)).name;
	await page.keyboard.press("ArrowRight");
	assertEquals(
		(await focused(page)).name,
		first,
		`${what}: ArrowRight from the last does not wrap`,
	);
	await page.keyboard.press("ArrowLeft");
	assertEquals((await focused(page)).name, last, `${what}: ArrowLeft from the first does not wrap`);

	await page.keyboard.press("Home");
	// A choice re-renders what it drives (the consultation modal redraws its days and times). Let that
	// settle, so this checks the group's one tab stop rather than a redraw racing the keypress.
	await page.waitForTimeout(400);
	await page.keyboard.press("Tab");
	at = await focused(page);
	assert(
		!(await group.evaluate((g) => g.contains(document.activeElement))),
		`${what}: Tab stayed in the group (${at.role} "${at.name}")`,
	);
	await page.keyboard.press("Shift+Tab");
	at = await focused(page);
	assertEquals(at.role, "radio", `${what}: Shift+Tab did not come back to the group`);
	assertEquals(at.name, first, `${what}: the group's tab stop is not the checked radio`);
	return seen;
}

/**
 * A menu opened from its trigger by the keyboard: focus lands on a row, the arrows, Home and End walk
 * the rows, Escape closes and returns focus to the trigger, and Tab closes it.
 */
async function walkMenu(page: Page, trigger: Locator, what: string): Promise<Locator> {
	await trigger.focus();
	await page.keyboard.press("Enter");
	const menu = page.getByRole("menu").last();
	await menu.waitFor({ state: "visible", timeout: 10_000 });
	const rows = menu.getByRole("menuitem");
	const count = await rows.count();
	assert(count >= 1, `${what}: the menu has no rows`);
	let at = await focused(page);
	assertEquals(at.role, "menuitem", `${what}: opening did not focus a row`);
	const first = at.name;
	if (count > 1) {
		await page.keyboard.press("ArrowDown");
		assertNotEquals((await focused(page)).name, first, `${what}: ArrowDown did not move`);
		await page.keyboard.press("End");
		const last = (await focused(page)).name;
		await page.keyboard.press("Home");
		assertEquals((await focused(page)).name, first, `${what}: Home did not reach the first row`);
		await page.keyboard.press("ArrowUp");
		assertEquals((await focused(page)).name, last, `${what}: ArrowUp from the first does not wrap`);
	}
	at = await focused(page);
	assertEquals(at.role, "menuitem", `${what}: focus left the rows`);
	return menu;
}

/** Escape closes `overlay` and hands focus back to `trigger`. */
async function escapeRestores(
	page: Page,
	overlay: Locator,
	trigger: Locator,
	what: string,
): Promise<void> {
	await page.keyboard.press("Escape");
	await overlay.waitFor({ state: "hidden", timeout: 10_000 });
	await focusReturnsTo(page, trigger, what);
}

/** Open a dialog from `trigger` by the keyboard and return it. */
async function openDialog(page: Page, trigger: Locator, what: string): Promise<Locator> {
	await trigger.waitFor({ state: "visible" });
	await trigger.focus();
	await page.keyboard.press("Enter");
	const dialog = page.locator('[role="dialog"]:visible').last();
	await dialog.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {
		throw new Error(`${what}: Enter on the trigger opened no dialog`);
	});
	return dialog;
}
// #endregion

test({
	name: "WP4 — every money-path choice is keyboard-complete",
	sanitizeOps: false,
	sanitizeResources: false,
	async fn(t) {
		const browser = await launch();
		try {
			await t.step(
				"a. /wallet — More actions is a keyboard menu; locked actions read",
				async () => {
					const page = await open(browser, WALLET_OWNER);
					await visit(page, "/wallet");
					const trigger = page.locator("[data-wallet-more]").first();
					await trigger.waitFor({ state: "visible" });
					const menu = await walkMenu(page, trigger, "wallet More actions");
					for (const row of await menu.getByRole("menuitem").all()) {
						const name = (await row.getAttribute("aria-label")) ?? "";
						if (!name.endsWith(", unavailable")) continue;
						assertNotEquals(
							await row.getAttribute("aria-disabled"),
							"true",
							`a locked row is inert: ${name}`,
						);
					}
					await assertAxeClean(page, "wallet More actions", [menu, trigger]);
					await shoot(page, "wallet-more");
					await escapeRestores(page, menu, trigger, "wallet More actions");
					await trigger.focus();
					await page.keyboard.press("Enter");
					await menu.waitFor({ state: "visible" });
					// The menu takes focus a frame after it opens; Tab from inside it is what must close it.
					await page.waitForFunction(() => !!document.activeElement?.closest('[role="menu"]'));
					await page.keyboard.press("Tab");
					await menu.waitFor({ state: "hidden", timeout: 10_000 });
					await page.context().close();
				},
			);

			await t.step("b. /view One-Off — fund Stage 1 or the whole engagement", async () => {
				const page = await open(browser, BUYER);
				await visit(page, ONE_OFF);
				const trigger = page.getByRole("button", { name: /^Scope this engagement/ }).first();
				const dialog = await openDialog(page, trigger, "Scope dialog");
				const group = dialog.getByRole("radiogroup", { name: "What to fund now" });
				await group.waitFor({ state: "visible" });
				const ledger = async () => (await dialog.innerText()).replace(/\s+/g, " ");
				await group.getByRole("radio").first().focus();
				await page.keyboard.press("Home");
				const stageOne = await ledger();
				await page.keyboard.press("End");
				const whole = await ledger();
				assertNotEquals(stageOne, whole, "the ledger did not follow the funding choice");
				await walkRadiogroup(page, group, "What to fund now");
				await assertOneFilled(dialog, "Scope dialog");
				await assertAxeClean(page, "Scope dialog", [dialog]);
				await shoot(page, "view-fund-scope");
				await escapeRestores(page, dialog, trigger, "Scope dialog");
				await page.context().close();
			});

			await t.step("c. /view group session — the Seats stepper drives the charge", async () => {
				const page = await open(browser, BUYER);
				await visit(page, GROUP_SESSION);
				const trigger = page.getByRole("button", { name: /^Reserve a seat/ }).first();
				const dialog = await openDialog(page, trigger, "Reserve seat");
				const seats = dialog.locator("#sbk-seats");
				await seats.waitFor({ state: "visible" });
				await seats.focus();
				const value = async () => Number((await seats.inputValue()).replace(/\D/g, "") || "0");
				const start = await value();
				assert(start >= 1, `Seats starts at ${start}`);
				await page.keyboard.press("ArrowDown");
				assert((await value()) >= 1, "Seats stepped below 1");
				const max = Number((await seats.getAttribute("aria-valuemax")) ?? "1");
				if (max > 1) {
					// The stepper's keys are the arrows (Home and End stay the text field's caret keys).
					for (let i = await value(); i > 1; i--) await page.keyboard.press("ArrowDown");
					assertEquals(await value(), 1, "ArrowDown did not reach one seat");
					const before = (await dialog.innerText()).replace(/\s+/g, " ");
					await page.keyboard.press("ArrowUp");
					assertEquals(await value(), 2, "ArrowUp did not add a seat");
					const after = (await dialog.innerText()).replace(/\s+/g, " ");
					assertNotEquals(before, after, "the charge did not follow the seats");
					for (let i = 2; i <= max; i++) await page.keyboard.press("ArrowUp");
					assertEquals(await value(), max, "Seats stepped past the cap");
				}
				await assertOneFilled(dialog, "Reserve seat");
				await assertAxeClean(page, "Reserve seat dialog", [dialog]);
				await shoot(page, "view-seats");
				await escapeRestores(page, dialog, trigger, "Reserve seat");
				await page.context().close();
			});

			await t.step("d. profile — Hire, Book consultation, Call type", async () => {
				const page = await open(browser, BUYER);
				await visit(page, SELLER_PROFILE);
				const hire = page.locator(".pf-rig__cta--hire:visible").first();
				await hire.waitFor({ state: "visible" });
				await hire.focus();
				await page.keyboard.press("Enter");
				// The popover's own row: the availability block below carries a second Book consultation.
				const consult = page.locator(".pf-hiremenu__consult:visible").first();
				await consult.waitFor({ state: "visible", timeout: 15_000 });
				await consult.focus();
				await page.keyboard.press("Enter");
				const group = page.getByRole("radiogroup", { name: "Call type" });
				await group.waitFor({ state: "visible", timeout: 15_000 });
				const dialog = page.locator('[role="dialog"]:visible').filter({ has: group }).last();
				await walkRadiogroup(page, group, "Call type");
				await assertOneFilled(dialog, "consultation");
				await assertAxeClean(page, "consultation modal", [dialog]);
				await shoot(page, "profile-consultation");
				await escapeRestores(page, dialog, hire, "consultation modal");
				await page.context().close();
			});

			await t.step("e. site header — the Explore menu by keyboard", async () => {
				const page = await open(browser);
				await visit(page, "/features");
				const toggle = page.locator('button[aria-controls="site-mega-explore"]').first();
				await toggle.waitFor({ state: "visible" });
				await toggle.focus();
				await page.keyboard.press("Enter");
				await page.waitForFunction(
					() =>
						document.querySelector('button[aria-controls="site-mega-explore"]')
							?.getAttribute("aria-expanded") === "true",
				);
				await page.keyboard.press("Tab");
				assert(
					await page.evaluate(() => !!document.activeElement?.closest("#site-mega-explore")),
					"Tab did not enter the Explore panel",
				);
				await assertAxeClean(page, "Explore menu", [page.locator("header.site-header").first()]);
				await page.keyboard.press("Escape");
				await page.waitForFunction(
					() =>
						document.querySelector('button[aria-controls="site-mega-explore"]')
							?.getAttribute("aria-expanded") === "false",
				);
				await focusReturnsTo(page, toggle, "Explore menu");
				await page.context().close();
			});
		} finally {
			await browser.close();
		}
	},
});
