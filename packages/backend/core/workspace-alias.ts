/**
 * The workspace's import aliases, read from the manifests that declare them (Decisions #756, #768).
 *
 * An alias is one of two kinds, and each has one home:
 *
 * - A **package alias** (`@projective/ui/layout`, `@projective/types/slugs` ...) is a workspace
 *   member's `name` plus one entry of the `exports` in its `package.json`.
 * - A **folder alias** (`@ui/`, `@web/`, `@features/`, `@server/services/`) is a `/*` entry of the
 *   root `tsconfig.json`'s `compilerOptions.paths`.
 *
 * Vite (`vite.config.ts`) and Vitest (`vitest.config.ts`) build their `resolve.alias` from
 * {@link toViteAliases} at config load. `tsc` and `tsx` read `paths` alone, so the package aliases are
 * mirrored there, and `workspace-alias.contract.test.ts` holds the mirror equal to this reading.
 */

// #region [Imports]
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
// #endregion

// #region [Types]
/** One alias of the workspace, as source code writes it and where it points. */
export interface WorkspaceAlias {
	/** The specifier as source code writes it: `@ui/` (a prefix) or `@projective/ui/layout`. */
	specifier: string;
	/** Repo-relative POSIX target: `packages/ui/` for a prefix, `packages/ui/layout/mod.ts` for one file. */
	target: string;
	/** `prefix` maps every specifier that starts with {@link specifier}; `exact` maps that specifier only. */
	kind: "prefix" | "exact";
	/** The repo-relative manifest that declares it. */
	source: string;
}

/** The slice of a `package.json` this module reads. */
interface PackageManifest {
	name?: string;
	workspaces?: string[];
	exports?: string | Record<string, string>;
}

/** The slice of the root `tsconfig.json` this module reads. */
interface TsConfig {
	compilerOptions?: { paths?: Record<string, string[]> };
}

/** A Vite / Vitest `resolve.alias` entry, typed locally so this module never imports Vite. */
export interface ViteAliasEntry {
	find: RegExp;
	replacement: string;
}
// #endregion

// #region [Reading]
/** Reads and parses a repo-relative JSON file. */
export function readRepoJson<T>(root: string, relative: string): T {
	return JSON.parse(readFileSync(join(root, relative), "utf8")) as T;
}

/** Strips a leading `./` and turns separators to `/`. */
function repoPath(...parts: string[]): string {
	return posix.normalize(parts.join("/").replaceAll("\\", "/")).replace(/^\.\//, "");
}

/** The workspace members the root `package.json` lists, repo-relative without `./` (`packages/ui`). */
export function workspaceMembers(root: string): string[] {
	return (readRepoJson<PackageManifest>(root, "package.json").workspaces ?? []).map((member) =>
		repoPath(member)
	);
}

/** A manifest's `exports` as a subpath map (`"./main.ts"` becomes `{ ".": "./main.ts" }`). */
export function exportMap(exports: PackageManifest["exports"]): Record<string, string> {
	if (exports === undefined) return {};
	return typeof exports === "string" ? { ".": exports } : exports;
}

/** The `/*` entries of the root `tsconfig.json`'s `paths`: the folder aliases. */
function folderAliases(root: string): WorkspaceAlias[] {
	const paths = readRepoJson<TsConfig>(root, "tsconfig.json").compilerOptions?.paths ?? {};
	return Object.entries(paths)
		.filter(([specifier]) => specifier.endsWith("/*"))
		.map(([specifier, [target]]) => ({
			specifier: specifier.slice(0, -1),
			target: repoPath(target.slice(0, -1)),
			kind: "prefix",
			source: "tsconfig.json",
		}));
}

/**
 * Every alias the workspace declares: the folder aliases, then each member's `name` + `exports`.
 * Longest specifier first, so a consumer that matches in order never lets `@ui/` answer for a longer
 * specifier.
 */
export function readWorkspaceAliases(root: string): WorkspaceAlias[] {
	const aliases = folderAliases(root);

	for (const member of workspaceMembers(root)) {
		const source = `${member}/package.json`;
		const { name, exports } = readRepoJson<PackageManifest>(root, source);
		if (name === undefined) continue;

		for (const [subpath, file] of Object.entries(exportMap(exports))) {
			aliases.push({
				specifier: subpath === "." ? name : `${name}${subpath.slice(1)}`,
				target: repoPath(member, file),
				kind: "exact",
				source,
			});
		}
	}

	return aliases.sort((a, b) => b.specifier.length - a.specifier.length);
}
// #endregion

// #region [Projections]
/** The aliases as `tsconfig.json` `compilerOptions.paths`, relative to the repo root. */
export function toTsconfigPaths(aliases: WorkspaceAlias[]): Record<string, string[]> {
	return Object.fromEntries(
		aliases.map((alias) =>
			alias.kind === "prefix"
				? [`${alias.specifier}*`, [`./${alias.target}*`]]
				: [alias.specifier, [`./${alias.target}`]]
		),
	);
}

/** Escapes a specifier for use inside a regular expression. */
function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** The aliases as Vite / Vitest `resolve.alias` entries, pointing at absolute paths under `root`. */
export function toViteAliases(aliases: WorkspaceAlias[], root: string): ViteAliasEntry[] {
	const base = root.replaceAll("\\", "/").replace(/\/$/, "");
	return aliases.map((alias) =>
		alias.kind === "prefix"
			? {
				find: new RegExp(`^${escapeRegExp(alias.specifier)}(.*)$`),
				replacement: `${base}/${alias.target}$1`,
			}
			: {
				find: new RegExp(`^${escapeRegExp(alias.specifier)}$`),
				replacement: `${base}/${alias.target}`,
			}
	);
}
// #endregion
