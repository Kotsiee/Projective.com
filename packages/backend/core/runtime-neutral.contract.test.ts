import { assert, assertEquals } from "@std/assert";
import { existsSync, readFileSync } from "node:fs";
import { test } from "@projective/testing";
import {
	codeLinesMatching,
	codeOnly,
	isTestPath,
	REPO,
	sourceFiles,
} from "./source-scan.testing.ts";

/**
 * runtime-neutral.contract — runtime code under `packages/` and `apps/web/` names no `Deno` API
 * (Decision #756, RT1). The platform moves to Node.js LTS (RT11), so code calls Web-standard APIs
 * first and `node:` built-ins second, both of which Deno 2 runs unchanged.
 *
 * Pure file reads. Comments and the text of string and template literals are blanked first, so a
 * note that says "today this is `Deno.openKv`" is not a use, and any other reference to the `Deno`
 * global is: a call, a type such as `Deno.Kv`, `typeof Deno` or `globalThis.Deno`. Test files and
 * test support are exempt (RT3 moves them), and so is each file in {@link ALLOWLIST} until the
 * prompt named beside it moves it off Deno. That prompt deletes its line in the same change, and
 * this test fails on a line whose file no longer names `Deno`, so the list only shrinks.
 */

// #region Allowlist
/**
 * Runtime files that still name `Deno`, each with the work order that removes it
 * (`PLATFORM_MIGRATION_BUILD_PROMPTS.md`, `OPERATIONS_BUILD_PROMPTS.md`).
 */
const ALLOWLIST: Readonly<Record<string, string>> = {
	"packages/backend/core/env.ts": "RT11 (the one env reader, env-contract.contract.test.ts)",
	"apps/web/utils/client-key.ts": "OPS8 (Deno.Addr)",
	"packages/backend/core/shared-store-deno-kv.ts": "RT11 (the Deno KV adapter; Decision #757)",
	"packages/testing/core/runner.ts": "RT11 (the test shim hands tests to Deno.test)",
	"packages/backend/services/media/pipeline.ts": "RT7 (the decoder Worker's sandbox)",
};
// #endregion

// #region Scan
const ROOTS = ["packages", "apps/web"];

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

test("no runtime file under packages/ or apps/web/ names Deno, outside the allowlist", () => {
	const offenders: string[] = [];
	for (const path of sourceFiles(ROOTS)) {
		if (isTestPath(path) || path in ALLOWLIST) continue;
		const lines = denoLines(readFileSync(new URL(path, REPO), "utf8"));
		for (const line of lines) offenders.push(`${path}:${line}`);
	}
	assertEquals(
		offenders,
		[],
		"Runtime code calls Web-standard APIs or node: built-ins, never Deno.* (Decision #756; " +
			"SYSTEM_ARCHITECTURE §Runtime-neutral code). Replace each use listed above.",
	);
});

test("every allowlisted file exists and still names Deno, so the allowlist only shrinks", () => {
	const stale = Object.entries(ALLOWLIST).flatMap(([path, owner]) => {
		const url = new URL(path, REPO);
		if (!existsSync(url)) return [`${path} (${owner}): the file is gone`];
		return denoLines(readFileSync(url, "utf8")).length === 0
			? [`${path} (${owner}): it no longer names Deno; delete its allowlist line`]
			: [];
	});
	assertEquals(stale, []);
});
// #endregion
