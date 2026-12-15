import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { readdir, readFile } from "node:fs/promises";

/**
 * Money in Settings reaches the screen through `MoneyView` only (audits/subscriptions.md D11, SBP S5;
 * `PRODUCT_SPEC.md` §Internationalization: `MoneyView` is the only component permitted to render
 * money). A `formatMoney` string is painted once in the price's own currency and is never re-projected
 * when the viewer switches currency, which is how plan prices stayed in pounds for a euro viewer.
 *
 * Pinned by source text: the settings components import `@projective/ui` barrels, which `deno test`
 * cannot load (they import CSS).
 */

const SETTINGS = new URL("../", import.meta.url);

/** Every `.ts` / `.tsx` file under `dir`, recursively. */
async function* sources(dir: URL): AsyncGenerator<URL> {
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) yield* sources(new URL(`${entry.name}/`, dir));
		else if (/\.tsx?$/.test(entry.name)) yield new URL(entry.name, dir);
	}
}

test("no settings module formats money itself", async () => {
	const offenders: string[] = [];
	for await (const file of sources(SETTINGS)) {
		if (file.pathname.endsWith("money-rendering.test.ts")) continue;
		const text = await readFile(file, "utf8");
		if (/\bformatMoney\b/.test(text)) offenders.push(file.pathname.split("/features/")[1]);
	}
	assertEquals(offenders, []);
});

test("the plan block prices every plan through MoneyView from its GBP origin", async () => {
	const text = await readFile(
		new URL("../components/sections/billing/PlanBlock.tsx", import.meta.url),
		"utf8",
	);
	assert(/import \{ MoneyView \} from "@projective\/ui\/display"/.test(text));
	assert(
		/<MoneyView minor=\{offer\.priceCents\} currency=\{offer\.currency\}/.test(text),
		"the figure keeps its stored origin, so a currency switch re-projects it",
	);
	assert(
		!/\bexact\b/.test(text),
		"a listed price is an estimate in another currency, not a charge",
	);
});
