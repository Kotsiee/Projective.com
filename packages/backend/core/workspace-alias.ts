/**
 * The Deno workspace's import aliases, read from `deno.json` for Node tooling (Decision #756, RT4).
 *
 * `deno.json` stays the one place an alias is declared: the root's local `imports` (`@ui/`,
 * `@web/`, `@features/`, `@server/services/`) and every workspace member's `name` + `exports`
 * (`@projective/ui/layout`, `@projective/types/slugs` ...). Deno reads them natively. Vitest
 * (`vitest.config.ts`) builds its `resolve.alias` from {@link toViteAliases} at config load, and the
 * root `tsconfig.json` carries {@link toTsconfigPaths} as `compilerOptions.paths`, which
 * `workspace-alias.contract.test.ts` holds equal to this reading.
 *
 * Runtime-neutral: `node:fs` and `node:path` only, so the same module loads under `deno test` and
 * under Node.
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
	/** The repo-relative `deno.json` that declares it. */
	source: string;
}

/** The slice of a `deno.json` this module reads. */
interface DenoManifest {
	name?: string;
	workspace?: string[];
	imports?: Record<string, string>;
	exports?: string | Record<string, string>;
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

/** The workspace members `deno.json` lists, repo-relative without `./` (`packages/ui`). */
export function workspaceMembers(root: string): string[] {
	return (readRepoJson<DenoManifest>(root, "deno.json").workspace ?? []).map((member) =>
		repoPath(member)
	);
}

/** A manifest's `exports` as a subpath map (`"./main.ts"` becomes `{ ".": "./main.ts" }`). */
export function exportMap(exports: DenoManifest["exports"]): Record<string, string> {
	if (exports === undefined) return {};
	return typeof exports === "string" ? { ".": exports } : exports;
}

/** Each local (`./`) entry of one manifest's `imports`, resolved against the manifest's folder. */
function localImports(manifest: DenoManifest, folder: string, source: string): WorkspaceAlias[] {
	return Object.entries(manifest.imports ?? {})
		.filter(([, target]) => target.startsWith("./") || target.startsWith("../"))
		.map(([specifier, target]) => {
			const kind = specifier.endsWith("/") ? "prefix" : "exact";
			const resolved = repoPath(folder, target);
			return {
				specifier,
				target: kind === "prefix" ? `${resolved.replace(/\/$/, "")}/` : resolved,
				kind,
				source,
			};
		});
}

/**
 * Every alias the workspace declares: the root's and each member's local `imports`, then each
 * member's `name` + `exports`. Longest specifier first, so a consumer that matches in order never
 * lets `@ui/` answer for a longer specifier.
 */
export function readWorkspaceAliases(root: string): WorkspaceAlias[] {
	const aliases = localImports(readRepoJson<DenoManifest>(root, "deno.json"), ".", "deno.json");

	for (const member of workspaceMembers(root)) {
		const source = `${member}/deno.json`;
		const manifest = readRepoJson<DenoManifest>(root, source);
		aliases.push(...localImports(manifest, member, source));
		if (manifest.name === undefined) continue;

		for (const [subpath, file] of Object.entries(exportMap(manifest.exports))) {
			aliases.push({
				specifier: subpath === "." ? manifest.name : `${manifest.name}${subpath.slice(1)}`,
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
