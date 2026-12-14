/**
 * `@projective/testing`: the runner-neutral test registration every test file imports, so one file
 * runs under `deno test` and under Vitest on Node (Decisions #756, #758; RT3).
 *
 * ```ts
 * import { test } from "@projective/testing";
 * import { assertEquals } from "@std/assert";
 *
 * test("adds", () => assertEquals(1 + 1, 2));
 * ```
 *
 * Assertions stay on `@std/assert`. Test bodies reach files and the environment through `node:fs`
 * and `node:process`, never `Deno.*`. Architecture:
 * `documentation/architecture/SYSTEM_ARCHITECTURE.md` §Testing Protocols.
 */
export {
	createTest,
	DENO_ONLY_SUFFIX,
	fromVitest,
	runner,
	runnerIn,
	type RunnerName,
	type RunnerScope,
	type Test,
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
