/**
 * Test registration over Vitest (Decision #758). Every test file registers through `test`, whose
 * call shapes, options and steps are this module's own, so a change of runner is a change here and
 * nowhere else.
 *
 * `test` calls Vitest's global `test` (`globals: true` in `vitest.config.ts`): `ignore` becomes
 * `test.skip` and `only` becomes `test.only`. A test's context offers `step`; steps run inline and in
 * order, and a failed step marks the test failed without stopping the steps after it.
 */

// #region [Types]

/** How a test is registered. */
export interface TestOptions {
	/** Register the test but do not run it (reported as skipped). */
	ignore?: boolean;
	/** Run only the tests marked `only` (a local focus aid; never commit one). */
	only?: boolean;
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
 * What a test's function receives. Each step resolves `true` when it passed and `false` when it
 * failed or was ignored.
 */
export interface TestContext {
	readonly name: string;
	step(definition: TestStepDefinition): Promise<boolean>;
	step(name: string, fn: TestFn): Promise<boolean>;
}

/** A test's (or a step's) body. */
export type TestFn = (t: TestContext) => void | Promise<void>;

/** The three call shapes of `test`. */
export interface TestRegistrar {
	(name: string, fn: TestFn): void;
	(name: string, options: TestOptions, fn: TestFn): void;
	(definition: TestDefinition): void;
}

/** The slice of Vitest's global `test` the adapter calls. */
export interface VitestTestApi {
	(name: string, fn: () => Promise<void>): void;
	skip(name: string, fn: () => Promise<void>): void;
	only(name: string, fn: () => Promise<void>): void;
}

// #endregion

// #region [Vitest adapter]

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

/** The context a test or step receives. */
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
 * Builds `test` over Vitest's global `test`: `ignore` → `skip`, `only` → `only`, steps inline.
 */
export function fromVitest(vitest: VitestTestApi): TestRegistrar {
	return (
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
}

// #endregion

// #region [Registration]

/** Registering outside Vitest: says how to run the file instead. */
const withoutRunner = (): never => {
	throw new Error(
		"@projective/testing: no test runner. Run the file with `npx vitest run <file>`.",
	);
};

const vitest = (globalThis as { test?: VitestTestApi }).test;

/** Registers a test with Vitest. */
export const test: TestRegistrar = typeof vitest === "function"
	? fromVitest(vitest)
	: withoutRunner;

// #endregion
