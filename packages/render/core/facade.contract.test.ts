import { assert, assertEquals } from "@std/assert";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type * as Fresh from "fresh";
import type * as FreshRuntime from "fresh/runtime";
import { test } from "@projective/testing";
import * as facade from "@projective/render/facade";
import * as runtime from "@projective/render/runtime";
import type {
	Context,
	Define,
	LayoutConfig,
	Middleware,
	PageProps,
	PageResponse,
	RouteConfig,
} from "@projective/render/facade";

/**
 * RT9's facade contract (Decision #756 (G)(6)): every name the app imports from `fresh` or
 * `fresh/runtime` exists in the facade those specifiers resolve to under `PAGE_RENDERER=own`, with a
 * type the app can use in its place.
 *
 * - Names: the test reads every import from `fresh` and `fresh/runtime` under `apps/web` and
 *   `packages`, and checks each value name is a runtime export of the facade (or of its runtime
 *   module) and each type name is one this file compares below. `App`, `staticFiles` and
 *   `trailingSlashes` belong to Fresh's server entry: only `apps/web/main.ts` and tests may import
 *   them, and no own build includes either.
 * - Types: the block under "Types" is checked by `deno test`'s type check. Fresh's types are
 *   imported as types only, so the file still runs where `fresh` does not resolve (Node).
 */

// #region Imports in the app

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SCAN = ["apps/web", "packages"];
const SKIP_DIRS = new Set(["node_modules", "_fresh", ".vite"]);
/** The facade itself, which names Fresh only to compare with it. */
const SELF = "packages/render";
const SOURCE = /\.(?:tsx?|jsx?)$/;
const TEST = /\.test\.[jt]sx?$/;
const IMPORT = /\b(import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*["'](fresh(?:\/runtime)?)["']/g;

/** Fresh's server-entry names: only `main.ts` and tests may import them. */
const SERVER_ENTRY_NAMES = new Set(["App", "staticFiles", "trailingSlashes"]);

/** Every type name the app imports, each compared under "Types" below. */
const TYPE_NAMES = new Set([
	"Context",
	"Define",
	"LayoutConfig",
	"Middleware",
	"PageProps",
	"PageResponse",
	"RouteConfig",
]);

interface ImportedName {
	file: string;
	specifier: "fresh" | "fresh/runtime";
	name: string;
	typeOnly: boolean;
}

/** Every source file under `dir`, relative to the repo root, with forward slashes. */
function sourceFiles(dir: string): string[] {
	const out: string[] = [];
	const walk = (rel: string) => {
		for (const entry of readdirSync(`${ROOT}${rel}`, { withFileTypes: true })) {
			const child = `${rel}/${entry.name}`;
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name) && child !== SELF) walk(child);
			} else if (SOURCE.test(entry.name)) out.push(child);
		}
	};
	walk(dir);
	return out;
}

/** The names each file imports from `fresh` and `fresh/runtime`. */
function importedNames(): ImportedName[] {
	const out: ImportedName[] = [];
	for (const file of SCAN.flatMap(sourceFiles)) {
		const text = readFileSync(`${ROOT}${file}`, "utf8");
		for (const match of text.matchAll(IMPORT)) {
			const wholeType = match[2] !== undefined;
			const specifier = match[4] as ImportedName["specifier"];
			for (const raw of match[3].split(",")) {
				const item = raw.trim();
				if (item === "") continue;
				const typeOnly = wholeType || item.startsWith("type ");
				const name = item.replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim();
				out.push({ file, specifier, name, typeOnly });
			}
		}
	}
	return out;
}

// #endregion

// #region Names

test("facade: every value the app imports from fresh exists in the facade", () => {
	const names = importedNames();
	assert(names.length > 100, `expected the app's fresh imports, found ${names.length}`);
	const missing = names.filter((n) => {
		if (n.typeOnly || SERVER_ENTRY_NAMES.has(n.name)) return false;
		const module = n.specifier === "fresh" ? facade : runtime;
		return !(n.name in module);
	});
	assertEquals(missing, []);
});

test("facade: every type the app imports from fresh is one the contract compares", () => {
	const unknown = importedNames().filter((n) => n.typeOnly && !TYPE_NAMES.has(n.name));
	assertEquals(unknown, []);
});

test("facade: only main.ts and tests import Fresh's server entry", () => {
	const outside = importedNames().filter((n) =>
		SERVER_ENTRY_NAMES.has(n.name) && n.file !== "apps/web/main.ts" && !TEST.test(n.file)
	);
	assertEquals(outside, []);
});

test("facade: no route renders or upgrades through the context", () => {
	const calls = SCAN.flatMap(sourceFiles).filter((file) => {
		const text = readFileSync(`${ROOT}${file}`, "utf8");
		return /\bctx\.(render|upgrade)\(/.test(text);
	});
	assertEquals(calls, []);
});

// #endregion

// #region Types

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true
	: false;
type BothWays<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

interface S {
	title?: string;
}

type FreshCtx = Fresh.Context<S>;
type OwnCtx = Context<S>;
type Shared = Exclude<keyof FreshCtx, "render" | "upgrade">;

/** The facade's context has every member Fresh's has but `render` and `upgrade`, and nothing more. */
const contextKeys: [
	Equal<Exclude<keyof FreshCtx, keyof OwnCtx>, "render" | "upgrade">,
	Equal<Exclude<keyof OwnCtx, keyof FreshCtx>, never>,
] = [true, true];

/** Each shared member's type is usable in place of the other's, both ways. */
const contextMembers: { [K in Shared]: BothWays<FreshCtx[K], OwnCtx[K]> } = {
	config: true,
	url: true,
	req: true,
	route: true,
	params: true,
	state: true,
	data: true,
	error: true,
	info: true,
	isPartial: true,
	next: true,
	Component: true,
	redirect: true,
	text: true,
	html: true,
	json: true,
	stream: true,
};

type FreshProps = Fresh.PageProps<{ n: number }, S>;
type OwnProps = PageProps<{ n: number }, S>;

const others: [
	Equal<keyof FreshProps, keyof OwnProps>,
	BothWays<Omit<FreshProps, "req" | "info">, Omit<OwnProps, "req" | "info">>,
	BothWays<FreshProps["info"], OwnProps["info"]>,
	BothWays<Fresh.PageResponse<{ n: number }>, PageResponse<{ n: number }>>,
	BothWays<Fresh.RouteConfig, RouteConfig>,
	BothWays<Fresh.LayoutConfig, LayoutConfig>,
	Equal<keyof Fresh.Define<S>, keyof Define<S>>,
	Equal<ReturnType<Fresh.Middleware<S>>, ReturnType<Middleware<S>>>,
	BothWays<InstanceType<typeof Fresh.HttpError>, InstanceType<typeof facade.HttpError>>,
	Equal<
		ConstructorParameters<typeof Fresh.HttpError>,
		ConstructorParameters<typeof facade.HttpError>
	>,
	Equal<Parameters<typeof Fresh.page>, Parameters<typeof facade.page>>,
	Equal<Parameters<typeof FreshRuntime.Partial>[0], Parameters<typeof runtime.Partial>[0]>,
	Equal<typeof FreshRuntime.IS_BROWSER, typeof runtime.IS_BROWSER>,
	Equal<typeof FreshRuntime.asset, typeof runtime.asset>,
] = [true, true, true, true, true, true, true, true, true, true, true, true, true, true];

test("facade: the type comparisons above hold (checked by deno test's type check)", () => {
	assertEquals(contextKeys, [true, true]);
	assert(Object.values(contextMembers).every((v) => v));
	assert(others.every((v) => v));
});

// #endregion
