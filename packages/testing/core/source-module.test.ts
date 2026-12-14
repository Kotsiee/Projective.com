import { assert, assertEquals } from "@std/assert";
import { runner, test } from "./runner.ts";
import { sourceModule } from "./source-module.ts";

// #region [Source modules]

test("a source module loads, and one source always gives one specifier", async () => {
	const source = "export const answer: number = 42;\n";
	const first = await sourceModule(source, "ts");
	assertEquals(await sourceModule(source, "ts"), first);
	const mod = await import(first) as { answer: number };
	assertEquals(mod.answer, 42);
});

test("under Deno a source module is the data: URL the helpers built by hand", async () => {
	const url = await sourceModule("export const a = 1;\n", "js");
	if (runner === "deno") {
		assertEquals(url, `data:application/javascript,${encodeURIComponent("export const a = 1;\n")}`);
	} else {
		assert(url.startsWith("file:") && url.endsWith(".js"), url);
	}
});

test("a source module may import another one by its specifier", async () => {
	const inner = await sourceModule("export const inner = 'in';\n", "js");
	const outer = await sourceModule(`export { inner } from "${inner}";\n`, "ts");
	const mod = await import(outer) as { inner: string };
	assertEquals(mod.inner, "in");
});

// #endregion
