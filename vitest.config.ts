/**
 * Vitest for the Node test lane (Decision #756, RT4). Not a merge gate: `deno task test` stays the
 * gate until RT11, and this lane runs the same test files under Node so the fix list RT8 and RT11
 * work down is measured, not guessed.
 *
 * One source of truth: `resolve.alias` is read from `deno.json` at config load
 * (packages/backend/core/workspace-alias.ts), the same reading the root `tsconfig.json` paths are
 * held equal to by workspace-alias.contract.test.ts. The test roots and file pattern are
 * `deno task test:unit`'s, and so is its `DENO_ENV=development`. Globals are on because the
 * `@projective/testing` shim calls the global `test` under Vitest and never imports vitest itself.
 *
 * This file has no Fresh plugin and no Deno resolver, unlike vite.config.ts; Vitest reads this file
 * in preference to that one.
 */

// #region [Imports]
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import {
	readRepoJson,
	readWorkspaceAliases,
	toViteAliases,
} from "./packages/backend/core/workspace-alias.ts";
// #endregion

// #region [Lane]
const ROOT = fileURLToPath(new URL(".", import.meta.url));

/** The folders `deno task test:unit` passes to `deno test`. */
const TEST_ROOTS = ["packages", "apps/web/features", "apps/web/utils", "scripts"];

/** `deno test`'s default file pattern: `test.ts`, `*_test.ts` and `*.test.ts`, any JS/TS extension. */
const TEST_FILE = "{*_,*.,}test.{ts,tsx,mts,js,mjs,jsx}";

/** The root `deno.json` `exclude` list, which `deno test` also honours. */
const DENO_EXCLUDE = readRepoJson<{ exclude?: string[] }>(ROOT, "deno.json").exclude ?? [];
// #endregion

// #region [Config]
export default defineConfig({
	resolve: {
		alias: toViteAliases(readWorkspaceAliases(ROOT), ROOT),
	},
	esbuild: {
		jsx: "automatic",
		jsxImportSource: "preact",
	},
	test: {
		globals: true,
		environment: "node",
		include: TEST_ROOTS.map((root) => `${root}/**/${TEST_FILE}`),
		exclude: ["**/node_modules/**", ...DENO_EXCLUDE.map((folder) => `**/${folder}/**`)],
		env: {
			DENO_ENV: "development",
		},
	},
});
// #endregion
