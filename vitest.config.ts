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
 * in preference to that one. `vitest.setup.ts` gives each test file the globals and the alias
 * resolution `deno test` gives it (RT8).
 *
 * `--mode e2e` is the `test:e2e*` scripts' lane (RT8): the browser specs instead of the unit files,
 * one file at a time and with no timeout, as their deno tasks run them, and with no `DENO_ENV`,
 * which those tasks do not set either.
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

/**
 * `deno test` has no per-test timeout and Vitest's default is 5 s, which a loaded machine overruns
 * on a full run. A minute keeps a hung test from stalling the lane.
 */
const TEST_TIMEOUT_MS = 60_000;

/**
 * `@projective/testing`'s `sourceModule` files: under `node_modules`, so Vite must transform them.
 */
const SOURCE_MODULES = /[\\/]node_modules[\\/]\.projective-testing[\\/]/;

/** The browser specs the `test:e2e*` scripts name on the command line, under `--mode e2e`. */
const E2E_FILES = "apps/web/tests/e2e/*.spec.ts";
// #endregion

// #region [Config]
export default defineConfig(({ mode }) => {
	const e2e = mode === "e2e";
	return {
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
			include: e2e ? [E2E_FILES] : TEST_ROOTS.map((root) => `${root}/**/${TEST_FILE}`),
			exclude: ["**/node_modules/**", ...DENO_EXCLUDE.map((folder) => `**/${folder}/**`)],
			env: e2e ? {} : { DENO_ENV: "development" },
			setupFiles: ["./vitest.setup.ts"],
			// Vitest reads 0 as no timeout at all.
			testTimeout: e2e ? 0 : TEST_TIMEOUT_MS,
			hookTimeout: e2e ? 0 : TEST_TIMEOUT_MS,
			fileParallelism: !e2e,
			server: {
				deps: {
					inline: [SOURCE_MODULES],
				},
			},
		},
	};
});
// #endregion
