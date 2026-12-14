/**
 * Runner-neutral test registration (Decisions #756, #758; RT3). Every test file registers through
 * `test`, so the same file runs under `deno test` and under Vitest on Node.
 *
 * Under Deno, `test` is `Deno.test` itself, bound. A bound function adds no stack frame, so Deno
 * still reports every test at its own file and line, and its options, sanitizers and steps behave
 * exactly as before. Under Vitest (with `globals: true`), `test` calls the global `test`: `ignore`
 * becomes `test.skip`, `only` becomes `test.only`, and the sanitizer options are dropped because
 * Node has nothing for them to sanitise. A test's context still offers `step`, and its steps run
 * inline and in order. A failed step marks the test failed and does not stop the steps after it,
 * as under Deno.
 *
 * The runner is found by feature detection (`globalThis.Deno?.test`). This module never imports
 * Vitest, so Deno never resolves it.
 */

// #region [Types]

/** The subset of `Deno.test`'s options the repo uses. */
export interface TestOptions {
	/** Register the test but do not run it (reported as ignored, or skipped under Vitest). */
	ignore?: boolean;
	/** Run only the tests marked `only` (a local focus aid; never commit one). */
	only?: boolean;
	/** Deno's async-op sanitizer. Dropped under Vitest. */
	sanitizeOps?: boolean;
	/** Deno's resource sanitizer. Dropped under Vitest. */
	sanitizeResources?: boolean;
}

/** A test in object form: `test({ name, fn, ...options })`. */
export interface TestDefinition extends TestOptions {
	name: string;
	fn: TestFn;
}

/** A step in object form: `t.step({ name, fn, ignore })`. */
export interface TestStepDefinition {
	name: string;
	fn: TestFn;
	/** Skip the step. `t.step` then resolves `false`. */
	ignore?: boolean;
}

/**
 * What a test's function receives. Under Deno it is Deno's own `TestContext`; under Vitest it is
 * an inline equivalent. Each step resolves `true` when it passed and `false` when it failed or was
 * ignored.
 */
export interface TestContext {
	readonly name: string;
	step(definition: TestStepDefinition): Promise<boolean>;
	step(name: string, fn: TestFn): Promise<boolean>;
}

/** A test's (or a step's) body. */
export type TestFn = (t: TestContext) => void | Promise<void>;

/** The three call shapes of `Deno.test` the repo uses. */
export interface TestRegistrar {
	(name: string, fn: TestFn): void;
	(name: string, options: TestOptions, fn: TestFn): void;
	(definition: TestDefinition): void;
}

/**
 * `test` and `test.denoOnly`. `test.denoOnly` is for a test that asserts something only Deno has
 * (a permission sandbox, Deno KV). It runs under Deno and is skipped under Node, with the reason
 * in its reported name. It is never a way to delete a test.
 */
export interface Test extends TestRegistrar {
	readonly denoOnly: TestRegistrar;
}

/** The slice of Vitest's global `test` the adapter calls. */
export interface VitestTestApi {
	(name: string, fn: () => Promise<void>): void;
	skip(name: string, fn: () => Promise<void>): void;
	only(name: string, fn: () => Promise<void>): void;
}

/** Where the runner is looked for: `globalThis` in use, a stand-in under test. */
export interface RunnerScope {
	Deno?: { test?: TestRegistrar };
	test?: VitestTestApi;
}

// #endregion

// #region [Vitest adapter]

/** The suffix `test.denoOnly` adds to a test's name under Node, so a report says why it skipped. */
export const DENO_ONLY_SUFFIX = " (skipped: runs on Deno only)";

/** Folds the three call shapes into one definition. */
function definitionOf(
	nameOrDefinition: string | TestDefinition,
	optionsOrFn?: TestOptions | TestFn,
	maybeFn?: TestFn,
): TestDefinition {
	if (typeof nameOrDefinition !== "string") return nameOrDefinition;
	if (typeof optionsOrFn === "function") return { name: nameOrDefinition, fn: optionsOrFn };
	if (typeof maybeFn !== "function") {
		throw new TypeError(`test "${nameOrDefinition}" has no function to run`);
	}
	return { ...optionsOrFn, name: nameOrDefinition, fn: maybeFn };
}

/** Runs one step inline, collecting its failures (and its own steps') into `failures`. */
async function runStep(step: TestStepDefinition, failures: unknown[]): Promise<boolean> {
	if (step.ignore) return false;
	const own: unknown[] = [];
	try {
		await step.fn(inlineContext(step.name, own));
	} catch (error) {
		own.push(error);
	}
	failures.push(...own);
	return own.length === 0;
}

/** The context a test or step receives under Vitest. */
function inlineContext(name: string, failures: unknown[]): TestContext {
	return {
		name,
		step(nameOrDefinition: string | TestStepDefinition, fn?: TestFn): Promise<boolean> {
			if (typeof nameOrDefinition !== "string") return runStep(nameOrDefinition, failures);
			if (typeof fn !== "function") {
				return Promise.reject(new TypeError(`step "${nameOrDefinition}" has no function to run`));
			}
			return runStep({ name: nameOrDefinition, fn }, failures);
		},
	};
}

/** Wraps a definition's body so failed steps fail the test once the body has finished. */
function inlineBody(definition: TestDefinition): () => Promise<void> {
	return async () => {
		const failures: unknown[] = [];
		await definition.fn(inlineContext(definition.name, failures));
		if (failures.length === 1) throw failures[0];
		if (failures.length > 1) {
			throw new AggregateError(failures, `${failures.length} steps of "${definition.name}" failed`);
		}
	};
}

/**
 * Builds `test` over Vitest's global `test`: `ignore` → `skip`, `only` → `only`, sanitizers
 * dropped, steps inline.
 */
export function fromVitest(vitest: VitestTestApi): Test {
	const register = (
		nameOrDefinition: string | TestDefinition,
		optionsOrFn?: TestOptions | TestFn,
		maybeFn?: TestFn,
	): void => {
		const definition = definitionOf(nameOrDefinition, optionsOrFn, maybeFn);
		const body = inlineBody(definition);
		if (definition.ignore) vitest.skip(definition.name, body);
		else if (definition.only) vitest.only(definition.name, body);
		else vitest(definition.name, body);
	};
	const denoOnly = (
		nameOrDefinition: string | TestDefinition,
		optionsOrFn?: TestOptions | TestFn,
		maybeFn?: TestFn,
	): void => {
		const definition = definitionOf(nameOrDefinition, optionsOrFn, maybeFn);
		vitest.skip(`${definition.name}${DENO_ONLY_SUFFIX}`, inlineBody(definition));
	};
	return Object.assign(register as TestRegistrar, { denoOnly: denoOnly as TestRegistrar });
}

// #endregion

// #region [Runner detection]

/** `test` when no runner is present: registering throws, saying which runners are supported. */
function withoutRunner(): Test {
	const refuse = (): never => {
		throw new Error(
			"@projective/testing: no test runner. Run under `deno test`, or under Vitest with `globals: true`.",
		);
	};
	return Object.assign(refuse as TestRegistrar, { denoOnly: refuse as TestRegistrar });
}

/** The two runners `@projective/testing` drives. */
export type RunnerName = "deno" | "vitest";

/** Which runner `scope` holds: Deno's `test` first, then Vitest's global `test`, else `null`. */
export function runnerIn(scope: RunnerScope): RunnerName | null {
	if (typeof scope.Deno?.test === "function") return "deno";
	if (typeof scope.test === "function") return "vitest";
	return null;
}

/**
 * Picks the runner in `scope`: Deno's `test` when present, else Vitest's global `test`. Under Deno
 * both `test` and `test.denoOnly` are `Deno.test`, bound, so every report keeps the caller's
 * location.
 */
export function createTest(scope: RunnerScope): Test {
	switch (runnerIn(scope)) {
		case "deno": {
			const denoTest = scope.Deno!.test!;
			const bound = denoTest.bind(undefined) as TestRegistrar;
			return Object.assign(bound, { denoOnly: denoTest.bind(undefined) as TestRegistrar });
		}
		case "vitest":
			return fromVitest(scope.test!);
		default:
			return withoutRunner();
	}
}

/** Registers a test with whichever runner is running this file. */
export const test: Test = createTest(globalThis as RunnerScope);

/**
 * The runner running this file, for a test helper that works around one runner's module loader
 * (`sourceModule`). Never a way to skip a test on one runner: that is `test.denoOnly`.
 */
export const runner: RunnerName | null = runnerIn(globalThis as RunnerScope);

// #endregion
