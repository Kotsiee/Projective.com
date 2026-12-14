/**
 * The workspace resolves the same way under Deno and under Node (Decision #756, RT4).
 *
 * `deno.json` declares the aliases and the jsr: imports; each `package.json` declares the npm
 * dependencies at exact versions; `tsconfig.json` mirrors the aliases as `paths`; `vitest.config.ts`
 * builds its aliases from `deno.json` at load. This test fails the moment any two of them, or
 * `deno.lock` and `package-lock.json`, disagree.
 */

// #region [Imports]
import { assert, assertEquals } from "@std/assert";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
	exportMap,
	readRepoJson,
	readWorkspaceAliases,
	toTsconfigPaths,
	workspaceMembers,
} from "./workspace-alias.ts";
// #endregion

// #region [Fixtures]
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

interface DenoManifest {
	name?: string;
	version?: string;
	workspace?: string[];
	imports?: Record<string, string>;
	exports?: string | Record<string, string>;
	compilerOptions?: Record<string, unknown>;
}

interface PackageManifest {
	name?: string;
	version?: string;
	private?: boolean;
	type?: string;
	workspaces?: string[];
	exports?: string | Record<string, string>;
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
}

interface TsConfig {
	extends?: string;
	compilerOptions?: { paths?: Record<string, string[]>; jsxImportSource?: string };
}

interface DenoLock {
	specifiers: Record<string, string>;
	npm?: Record<string, unknown>;
	workspace?: { dependencies?: string[] };
}

interface NpmLockEntry {
	name?: string;
	version?: string;
	link?: boolean;
	resolved?: string;
	optional?: boolean;
	os?: string[];
	cpu?: string[];
}

interface NpmLock {
	packages: Record<string, NpmLockEntry>;
}

/** Fresh stays Deno-resolved until RT10 removes it, so these jsr: imports have no Node mirror. */
const DENO_ONLY_IMPORTS = new Set(["fresh", "fresh/", "fresh/runtime", "@fresh/plugin-vite"]);

const members = workspaceMembers(ROOT);
const rootDeno = readRepoJson<DenoManifest>(ROOT, "deno.json");
const rootPackage = readRepoJson<PackageManifest>(ROOT, "package.json");
const denoLock = readRepoJson<DenoLock>(ROOT, "deno.lock");
const npmLock = readRepoJson<NpmLock>(ROOT, "package-lock.json");

/** Every package.json in the workspace, root first, keyed by repo-relative folder ("." for root). */
function packageManifests(): Map<string, PackageManifest> {
	const manifests = new Map<string, PackageManifest>([[".", rootPackage]]);
	for (const member of members) {
		manifests.set(member, readRepoJson<PackageManifest>(ROOT, `${member}/package.json`));
	}
	return manifests;
}

/** A dependency spec as the package it installs: `"npm:@jsr/std__assert@1.0.19"` or `"4.4.3"`. */
function installed(name: string, spec: string): { pkg: string; version: string } {
	const alias = spec.match(/^npm:(@?[^@]+)@(.+)$/);
	return alias ? { pkg: alias[1], version: alias[2] } : { pkg: name, version: spec };
}

/** The `package-lock.json` entry a folder's dependency installs as (hoisted or nested). */
function npmLockEntry(folder: string, name: string) {
	const nested = folder === "." ? undefined : npmLock.packages[`${folder}/node_modules/${name}`];
	return nested ?? npmLock.packages[`node_modules/${name}`];
}

const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
// #endregion

// #region [Members]
Deno.test("package.json lists the same workspace members as deno.json", () => {
	assertEquals(
		(rootPackage.workspaces ?? []).map((member) => member.replace(/^\.\//, "")),
		members,
	);
});

Deno.test("every member's package.json mirrors its deno.json name, version and exports", () => {
	for (const member of members) {
		const deno = readRepoJson<DenoManifest>(ROOT, `${member}/deno.json`);
		const pkg = readRepoJson<PackageManifest>(ROOT, `${member}/package.json`);
		assertEquals(pkg.name, deno.name, `${member}: name`);
		assertEquals(pkg.version, deno.version, `${member}: version`);
		assertEquals(pkg.private, true, `${member}: private`);
		assertEquals(pkg.type, "module", `${member}: type`);
		assertEquals(exportMap(pkg.exports), exportMap(deno.exports), `${member}: exports`);
	}
});
// #endregion

// #region [Aliases]
Deno.test("tsconfig.json paths are exactly the aliases deno.json declares", () => {
	const tsconfig = readRepoJson<TsConfig>(ROOT, "tsconfig.json");
	assertEquals(tsconfig.compilerOptions?.paths, toTsconfigPaths(readWorkspaceAliases(ROOT)));
	assertEquals(tsconfig.compilerOptions?.jsxImportSource, "preact");
});

Deno.test("deno.json sets compilerOptions, so Deno never type-checks from tsconfig.json", () => {
	// Deno 2 applies a tsconfig.json beside a package.json to any folder whose deno.json sets no
	// compilerOptions; the root block keeps tsconfig.json a Node-only file.
	assert(rootDeno.compilerOptions !== undefined, "root deno.json has no compilerOptions");
});

Deno.test("every member's tsconfig.json extends the root one", () => {
	for (const member of members) {
		const tsconfig = readRepoJson<TsConfig>(ROOT, `${member}/tsconfig.json`);
		const depth = member.split("/").length;
		assertEquals(tsconfig.extends, `${"../".repeat(depth)}tsconfig.json`, member);
	}
});

Deno.test("vitest.config.ts builds its aliases from deno.json, never a list of its own", () => {
	const config = readFileSync(`${ROOT}vitest.config.ts`, "utf8");
	assert(config.includes("toViteAliases(readWorkspaceAliases(ROOT), ROOT)"));
});
// #endregion

// #region [Versions]
Deno.test("no deno.json maps an npm: specifier: npm dependencies live in package.json", () => {
	for (const source of ["deno.json", ...members.map((member) => `${member}/deno.json`)]) {
		const imports = readRepoJson<DenoManifest>(ROOT, source).imports ?? {};
		const npm = Object.entries(imports).filter(([, target]) => target.startsWith("npm:"));
		assertEquals(npm, [], source);
	}
});

Deno.test("every package.json dependency is an exact version, the same in every member", () => {
	const seen = new Map<string, string>();
	for (const [folder, pkg] of packageManifests()) {
		for (const [name, spec] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
			assert(EXACT.test(installed(name, spec).version), `${folder}: ${name}@${spec} is a range`);
			const earlier = seen.get(name);
			assert(earlier === undefined || earlier === spec, `${name}: ${earlier} vs ${spec}`);
			seen.set(name, spec);
		}
	}
});

Deno.test("each jsr: import is mirrored for Node at the version deno.lock resolves", () => {
	for (const [name, target] of Object.entries(rootDeno.imports ?? {})) {
		if (!target.startsWith("jsr:") || DENO_ONLY_IMPORTS.has(name)) continue;
		const [, scope, pkgName] = target.match(/^jsr:@([^/]+)\/([^@]+)@/) ?? [];
		// deno.lock records the import's range in its own normal form (`^0.225.6` as `~0.225.6`).
		const locked = (denoLock.workspace?.dependencies ?? []).find((spec) =>
			spec.startsWith(`jsr:@${scope}/${pkgName}@`)
		);
		assert(locked !== undefined, `${name}: deno.lock does not record ${target}`);
		const mirror = rootPackage.dependencies?.[name];
		assertEquals(mirror, `npm:@jsr/${scope}__${pkgName}@${denoLock.specifiers[locked]}`, name);
	}
});

Deno.test("deno.lock and package-lock.json resolve every dependency to its pinned version", () => {
	for (const [folder, pkg] of packageManifests()) {
		for (const [name, spec] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
			const { pkg: real, version } = installed(name, spec);
			const deno = denoLock.specifiers[`npm:${real}@${version}`];
			assert(deno?.split("_")[0] === version, `deno.lock: ${folder} ${name} -> ${deno}`);
			const npm = npmLockEntry(folder, name);
			assertEquals(npm?.version, version, `package-lock.json: ${folder} ${name}`);
			if (real !== name) assertEquals(npm?.name, real, `package-lock.json: ${name} alias`);
		}
	}
});

Deno.test("package-lock.json installs no transitive version deno.lock does not hold", () => {
	const held = new Map<string, Set<string>>();
	for (const key of Object.keys(denoLock.npm ?? {})) {
		const [, name, version] = key.match(/^(@?[^@]+)@([^_]+)/) ?? [];
		if (name === undefined) continue;
		held.set(name, (held.get(name) ?? new Set()).add(version));
	}
	const drift: string[] = [];
	for (const [path, entry] of Object.entries(npmLock.packages)) {
		if (!path.includes("node_modules/") || entry.link) continue;
		// A platform binary follows its parent's exact pin; deno.lock holds only the host's.
		if (entry.optional && (entry.os || entry.cpu)) continue;
		const name = entry.name ?? path.split("node_modules/").pop()!;
		const versions = held.get(name);
		if (versions !== undefined && !versions.has(entry.version!)) {
			drift.push(`${path}@${entry.version} (deno.lock: ${[...versions].join(", ")})`);
		}
	}
	assertEquals(drift, []);
});

Deno.test("package-lock.json links every workspace member", () => {
	for (const member of members) {
		const name = readRepoJson<PackageManifest>(ROOT, `${member}/package.json`).name;
		const link = npmLock.packages[`node_modules/${name}`];
		assert(link?.link === true && link.resolved === member, `${name} -> ${link?.resolved}`);
	}
});

Deno.test("an @jsr alias names the registry it installs from", () => {
	const usesJsr = [...packageManifests().values()].some((pkg) =>
		Object.values({ ...pkg.dependencies, ...pkg.devDependencies }).some((spec) =>
			spec.startsWith("npm:@jsr/")
		)
	);
	if (!usesJsr) return;
	assert(existsSync(`${ROOT}.npmrc`), ".npmrc is missing");
	assert(
		readFileSync(`${ROOT}.npmrc`, "utf8").includes("@jsr:registry=https://npm.jsr.io"),
		".npmrc does not map @jsr to npm.jsr.io",
	);
});
// #endregion
