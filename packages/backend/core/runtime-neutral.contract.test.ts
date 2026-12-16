import { assert, assertEquals } from "@std/assert";
import { readFileSync } from "node:fs";
import { test } from "@projective/testing";
import { codeLinesMatching, codeOnly, REPO, sourceFiles } from "./source-scan.testing.ts";

/**
 * runtime-neutral.contract — no source file names a `Deno` API (Decisions #756, #768). The platform
 * runs on Node.js: code calls Web-standard APIs first and `node:` built-ins second. Under Node the
 * `Deno` global does not exist, so a use of it type-checks nowhere and throws where it runs.
 *
 * Pure file reads. Comments and the text of string and template literals are blanked first, so a note
 * that mentions `Deno.openKv` is not a use, and any other reference to the global is: a call, a type
 * such as `Deno.Kv`, `typeof Deno` or `globalThis.Deno`.
 */

// #region Scan
/** Every folder that holds source, tests and tooling included. */
const ROOTS = ["packages", "apps/web", "deploy", "scripts", "supabase"];

/** The 1-based lines of `source` whose code names the `Deno` global. */
function denoLines(source: string): number[] {
	return codeLinesMatching(source, /(?<![\w$.])Deno\b|\bglobalThis\s*\.\s*Deno\b/);
}
// #endregion

// #region Contract
test("codeOnly blanks comments and literal text, and keeps code and line numbers", () => {
	const source = [
		"// Deno.env in a line comment",
		"/* Deno.openKv in a block",
		"   comment */ const a = 1;",
		"const b = \"Deno.env.get\" + 'Deno.cwd()';",
		"const c = `Deno.args ${Deno.pid} and ${`nested ${Deno.ppid}`}`;",
		"const d = /Deno\\.env/.test(x) ? total / count / 2 : 0;",
		"const e = globalThis.Deno; const f = myDeno.x; const g = obj.Deno;",
		"Deno.exit(0);",
	].join("\n");
	assertEquals(codeOnly(source).split("\n").length, 8);
	assertEquals(denoLines(source), [5, 7, 8]);
	assert(codeOnly(source).includes("const a = 1;"));
	assert(codeOnly(source).includes("total / count / 2"));
});

test("no source file names Deno", () => {
	const offenders: string[] = [];
	for (const path of sourceFiles(ROOTS)) {
		const lines = denoLines(readFileSync(new URL(path, REPO), "utf8"));
		for (const line of lines) offenders.push(`${path}:${line}`);
	}
	assertEquals(
		offenders,
		[],
		"Code calls Web-standard APIs or node: built-ins, never Deno.* (Decision #768; " +
			"SYSTEM_ARCHITECTURE §Runtime-neutral code). Replace each use listed above.",
	);
});
// #endregion
