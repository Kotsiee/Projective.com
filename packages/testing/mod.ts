/**
 * `@projective/testing`: the test registration every test file imports, over Vitest (Decision #758).
 *
 * ```ts
 * import { test } from "@projective/testing";
 * import { assertEquals } from "@std/assert";
 *
 * test("adds", () => assertEquals(1 + 1, 2));
 * ```
 *
 * Assertions stay on `@std/assert`. Test bodies reach files and the environment through `node:fs`
 * and `node:process`. Architecture: `documentation/architecture/SYSTEM_ARCHITECTURE.md` §Testing
 * Protocols.
 */
export {
	fromVitest,
	test,
	type TestContext,
	type TestDefinition,
	type TestFn,
	type TestOptions,
	type TestRegistrar,
	type TestStepDefinition,
	type VitestTestApi,
} from "./core/runner.ts";
export { type SourceLanguage, sourceModule } from "./core/source-module.ts";
