/// <reference lib="dom" />
import { assert, assertEquals, assertMatch } from "@std/assert";
import {
	type Browser,
	type BrowserContext,
	chromium,
	type Locator,
	type Page,
	type Route,
} from "playwright-core";
import { test } from "@projective/testing";
import process from "node:process";
import { readFile } from "node:fs/promises";

/**
 * create-in-place.spec — creating a project, a service, a product, a team or a business happens over the page the
 * reader is on (Decision #792). Each modal opens from `/home` and from a listing's own page without the
 * address, its parameters, the scroll or the history moving; Escape hands focus back to the control that
 * opened it; a create leaves the reader in place, refreshes the lists on the page and offers a link to
 * what was made; the older create addresses open the modal once; and an account that is not offered a
 * create is told why where it stands.
 *
 * It drives a RUNNING dev server on the live, seeded local database (`npm run dev`, `npm run db:reset`).
 * Each run drafts one service and one project for the freelancer persona. The team and the business are
 * answered by the spec itself, because each uses up a place on the persona's plan.
 *
 *   npx vitest run --mode e2e apps/web/tests/e2e/create-in-place.spec.ts
 *
 * Environment: `E2E_BASE_URL` (default `http://localhost:5173`), `E2E_PASSWORD` (default the shared dev
 * password documented in Seed.md, read at runtime), `E2E_CHROMIUM` (a browser executable; else the
 * Playwright-managed Chromium, else installed Chrome), `E2E_SHOTS` (a directory for screenshots).
 */

// #region Configuration
const ROOT = new URL("../../../../", import.meta.url);
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:5173";
const SHOTS = process.env.E2E_SHOTS ?? null;
const VIEWPORT = { width: 1440, height: 900 };
const PATIENCE = 30_000;

/** A freelancer: offered all five rows of the Create menu (Seed.md). */
const SELLER = "marisdelacroix";
/** A client: offered neither a team nor a listing. */
const CLIENT = "noor";

/** The header's Create menu, row by row, with the dialog each opens. */
const CREATES = [
	{ row: "Create Project", dialog: /project/i },
	{ row: "Create Team", dialog: /^Create a team$/ },
	{ row: "Create Business", dialog: /^Create a business$/ },
	{ row: "Create Service", dialog: /^Create a listing$/ },
	{ row: "Create Product", dialog: /^Create a listing$/ },
] as const;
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

async function signedIn(browser: Browser, persona: string): Promise<BrowserContext> {
	const context = await browser.newContext({ baseURL: BASE, viewport: VIEWPORT });
	context.setDefaultTimeout(PATIENCE);
	const res = await context.request.post("/api/auth/login", {
		// Cloudflare's Turnstile test token; the local GoTrue runs the always-pass test secret (#447).
		data: {
			identifier: `${persona}@projective.dev`,
			password: await password(),
			remember: true,
			captchaToken: "XXXX.DUMMY.TOKEN.XXXX",
		},
		headers: { origin: new URL(BASE).origin },
	});
	assertEquals(res.status(), 200, `sign-in as ${persona} failed (${res.status()})`);
	return context;
}

/** Islands mount on a later task, and a live transport can hold `networkidle` off: a bounded wait. */
async function settle(page: Page): Promise<void> {
	await page.waitForLoadState("domcontentloaded");
	await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
	await page.waitForTimeout(400);
}

/** What must not move while a modal opens and closes. */
interface Place {
	href: string;
	scroll: number;
	entries: number;
	/** Set on the document once, so a reload or a full navigation shows. */
	mark: unknown;
}

function placeOf(page: Page): Promise<Place> {
	return page.evaluate(() => ({
		href: location.href,
		scroll: Math.round(globalThis.scrollY),
		entries: history.length,
		mark: (document as unknown as Record<string, unknown>).e2eMark ??= Math.random(),
	}));
}

function createButton(page: Page): Locator {
	return page.locator('button[aria-haspopup="menu"][aria-label="Create"]').first();
}

/** Press a row of the header's Create menu and wait for its dialog. */
async function openFromHeader(page: Page, row: string, name: RegExp): Promise<Locator> {
	const dialog = page.getByRole("dialog", { name });
	const item = page.getByRole("menuitem", { name: row, exact: true });
	// A press before the island revives does nothing; retry until the menu opens.
	for (let attempt = 0; attempt < 8 && !(await item.isVisible()); attempt++) {
		await createButton(page).click();
		await item.waitFor({ timeout: 2_500 }).catch(() => {});
	}
	await item.click();
	await dialog.waitFor();
	return dialog;
}

/** Dismiss by keyboard; the page is as it was and focus is back on the Create button. */
async function dismissed(page: Page, dialog: Locator, before: Place, what: string): Promise<void> {
	await page.keyboard.press("Escape");
	await dialog.waitFor({ state: "hidden" });
	assertEquals(await placeOf(page), before, `${what}: the page moved`);
	const focused = await page.waitForFunction(
		() => document.activeElement?.getAttribute("aria-label") === "Create",
		undefined,
		{ timeout: 5_000 },
	).then(() => true, () => false);
	assert(focused, `${what}: focus did not return to the control that opened it`);
}

/** The toast that says what was created. */
function toast(page: Page, summary: string): Locator {
	return page.locator(".ui-toast__item").filter({ hasText: summary }).first();
}

/** The row of the page's own lane that names `title`: the site rail's folded sections list it too. */
function laneRow(page: Page, title: string): Locator {
	return page.locator(".ui-middle-lane__body").getByText(title).filter({ visible: true }).first();
}

async function shot(page: Page, name: string): Promise<void> {
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}
// #endregion

test({
	name: "create in place — every modal opens, cancels and submits over the page it was asked from",
	async fn(t) {
		const browser = await launch();
		const context = await signedIn(browser, SELLER);
		const page = await context.newPage();
		const stamp = Date.now().toString(36);
		const step = (name: string, body: () => Promise<void>) =>
			t.step(name, async () => {
				try {
					await body();
				} catch (error) {
					await shot(page, `failed-${name.slice(0, 1)}`);
					throw error;
				}
			});

		try {
			await step("1. /home opens each modal in place, and Escape gives the page back", async () => {
				await page.goto("/home?ref=e2e");
				await settle(page);
				await page.evaluate(() => globalThis.scrollTo(0, 240));
				await page.waitForTimeout(200);
				const before = await placeOf(page);
				assert(before.scroll > 0, "the page did not scroll, so the scroll check proves nothing");
				for (const { row, dialog: name } of CREATES) {
					const dialog = await openFromHeader(page, row, name);
					assertEquals(await placeOf(page), before, `${row}: opening it moved the page`);
					await shot(page, `home-${row.split(" ")[1].toLowerCase()}`);
					await dismissed(page, dialog, before, row);
				}
			});

			let listing = "";
			await step("2. a listing's page opens New service without leaving it", async () => {
				await page.goto("/catalogue");
				await settle(page);
				const href = await page.locator('a[href^="/catalogue/svc-"]').first().getAttribute("href");
				assert(href, "the persona has no service in the catalogue");
				listing = new URL(href, BASE).pathname.split("/").slice(0, 3).join("/");
				await page.goto(`${listing}?ref=e2e`);
				await settle(page);
				const before = await placeOf(page);
				assertEquals(new URL(before.href).pathname, listing);
				const dialog = await openFromHeader(page, "Create Service", /^Create a listing$/);
				assertEquals(await placeOf(page), before);
				await shot(page, "listing-service");
				await dismissed(page, dialog, before, "New service on a listing");
			});

			await step("3. a service drafted there joins the lane, and the toast opens it", async () => {
				const before = await placeOf(page);
				const title = `E2E in place ${stamp}`;
				const dialog = await openFromHeader(page, "Create Service", /^Create a listing$/);
				await dialog.getByLabel("Title").fill(title);
				await dialog.getByRole("button", { name: "Create draft" }).click();
				await dialog.waitFor({ state: "hidden" });
				const said = toast(page, "Service created");
				await said.waitFor();
				assertEquals(await placeOf(page), before, "creating it moved the page");
				await laneRow(page, title).waitFor();
				await shot(page, "listing-created");
				await said.getByRole("link", { name: "Open service" }).click();
				await page.waitForURL((url) =>
					/^\/catalogue\/svc-/.test(url.pathname) && !url.pathname.startsWith(listing)
				);
			});

			await step("4. a project drafted on /projects joins the lane and the index", async () => {
				await page.goto("/projects?order=name");
				await settle(page);
				const before = await placeOf(page);
				const title = `E2E in place ${stamp}`;
				const dialog = await openFromHeader(page, "Create Project", /project/i);
				await dialog.getByLabel("Project name").fill(title);
				await dialog.getByRole("button", { name: "Create project" }).click();
				await dialog.waitFor({ state: "hidden" });
				await toast(page, "Project created").waitFor();
				await page.locator("main").getByText(title).first().waitFor();
				await laneRow(page, title).waitFor();
				assertEquals(await placeOf(page), before, "creating it moved the page");
				await shot(page, "project-created");
			});

			await step("5. a created team and business reach the roster and the chrome", async () => {
				const answer = (route: Route) => {
					const { kind, handle } = route.request().postDataJSON() as Record<string, string>;
					return route.fulfill({
						status: 201,
						json: {
							ok: true,
							data: { id: crypto.randomUUID(), kind, handle },
							claimsStale: false,
						},
					});
				};
				await page.route("**/api/workspace/create", answer);
				for (
					const [path, row, noun] of [
						["/teams", "Create Team", "team"],
						["/businesses", "Create Business", "business"],
					] as const
				) {
					await page.goto(path);
					await settle(page);
					const before = await placeOf(page);
					const dialog = await openFromHeader(page, row, new RegExp(`^Create a ${noun}$`));
					await dialog.getByLabel("Display name").fill(`E2E ${noun} ${stamp}`);
					const submit = dialog.getByRole("button", { name: `Create ${noun}` });
					await page.waitForFunction(
						(label) =>
							[...document.querySelectorAll("[role=dialog] button")].some((b) =>
								b.textContent?.trim() === label && !(b as HTMLButtonElement).disabled
							),
						`Create ${noun}`,
					);
					const [reread] = await Promise.all([
						page.waitForRequest((r) =>
							r.method() === "GET" && r.url().includes("/api/workspace") && r.url().includes(noun)
						),
						submit.click(),
					]);
					assert(reread, "the roster was not read again");
					const said = toast(page, noun === "team" ? "Team created" : "Business created");
					await said.waitFor();
					assertMatch(
						await said.getByRole("link").getAttribute("href") ?? "",
						new RegExp(`^${path}/`),
					);
					assertEquals(await placeOf(page), before, `creating a ${noun} moved the page`);
				}
				await page.unroute("**/api/workspace/create", answer);
			});

			await step(
				"6. an older create address opens its modal once, on the page beneath",
				async () => {
					const cases = [
						["/projects/create", "/projects", /project/i],
						["/projects?create=1&order=name", "/projects?order=name", /project/i],
						["/teams/create", "/teams", /^Create a team$/],
						["/teams?create=1", "/teams", /^Create a team$/],
						["/businesses/create", "/businesses", /^Create a business$/],
						["/catalogue?create=service", "/catalogue", /^Create a listing$/],
					] as const;
					for (const [address, beneath, name] of cases) {
						await page.goto(address);
						const dialog = page.getByRole("dialog", { name });
						await dialog.waitFor();
						const { pathname, searchParams } = new URL(page.url());
						const expected = new URL(beneath, BASE);
						assertEquals(pathname, expected.pathname, address);
						assertEquals(searchParams.get("create"), null, address);
						for (const [key, value] of expected.searchParams) {
							assertEquals(searchParams.get(key), value, `${address} lost ?${key}=`);
						}
						await page.reload();
						await settle(page);
						assertEquals(await dialog.count(), 0, `${address}: a reload opened it again`);
					}
				},
			);
		} finally {
			await context.close();
		}

		const buyer = await signedIn(browser, CLIENT);
		try {
			await t.step("7. an account not offered a create is told why, in place", async () => {
				const view = await buyer.newPage();
				await view.goto("/catalogue?create=service");
				const prompt = view.getByRole("dialog", { name: "You can't create a service here" });
				await prompt.waitFor();
				assertEquals(new URL(view.url()).searchParams.get("create"), null);
				assertEquals(
					await prompt.getByRole("link", { name: "Become a freelancer" }).getAttribute("href"),
					"/become-partner",
				);
				await shot(view, "refusal");
				const beneath = view.url();
				await prompt.getByRole("button", { name: "Not now" }).click();
				await prompt.waitFor({ state: "hidden" });
				assertEquals(view.url(), beneath);
			});
		} finally {
			await buyer.close();
			await browser.close();
		}
	},
});
