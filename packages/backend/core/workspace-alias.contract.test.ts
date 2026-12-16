/**
 * The workspace resolves the same way in the app, the type checker, the scripts and the tests
 * (Decisions #756, #768).
 *
 * Each member's `package.json` declares its name, its `exports` and its dependencies at exact
 * versions; the root `tsconfig.json` declares the folder aliases and mirrors every export as `paths`;
 * `vitest.config.ts` builds its aliases from both at load. This test fails the moment any two of
 * them, or `package-lock.json`, disagree.
 */

// #region [Imports]
import { assert, assertEquals } from "@std/assert";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
	readRepoJson,
	readWorkspaceAliases,
	toTsconfigPaths,
	workspaceMembers,
} from "./workspace-alias.ts";
import { test } from "@projective/testing";
// #endregion

// #region [Fixtures]
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

interface PackageManifest {
	name?: string;
	version?: string;
	private?: boolean;
	type?: string;
	engines?: { node?: string };
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
}

interface TsConfig {
	extends?: string;
	compilerOptions?: { paths?: Record<string, string[]>; jsxImportSource?: string };
}

interface NpmLockEntry {
	name?: string;
	version?: string;
	link?: boolean;
	resolved?: string;
}

interface NpmLock {
	packages: Record<string, NpmLockEntry>;
}

const members = workspaceMembers(ROOT);
const rootPackage = readRepoJson<PackageManifest>(ROOT, "package.json");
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
test("every member is a private ES module, named in the @projective scope", () => {
	for (const member of members) {
		const pkg = readRepoJson<PackageManifest>(ROOT, `${member}/package.json`);
		assert(pkg.name?.startsWith("@projective/"), `${member}: name ${pkg.name}`);
		assertEquals(pkg.private, true, `${member}: private`);
		assertEquals(pkg.type, "module", `${member}: type`);
	}
});

test("every alias names a file or a folder that exists", () => {
	const missing = readWorkspaceAliases(ROOT).filter(({ target }) => !existsSync(ROOT + target));
	assertEquals(missing, []);
});
// #endregion

// #region [Aliases]
test("tsconfig.json paths are exactly the folder aliases and the members' exports", () => {
	const tsconfig = readRepoJson<TsConfig>(ROOT, "tsconfig.json");
	assertEquals(tsconfig.compilerOptions?.paths, toTsconfigPaths(readWorkspaceAliases(ROOT)));
	assertEquals(tsconfig.compilerOptions?.jsxImportSource, "preact");
});

test("every member's tsconfig.json extends the root one", () => {
	for (const member of members) {
		const tsconfig = readRepoJson<TsConfig>(ROOT, `${member}/tsconfig.json`);
		const depth = member.split("/").length;
		assertEquals(tsconfig.extends, `${"../".repeat(depth)}tsconfig.json`, member);
	}
});

test("vitest.config.ts builds its aliases from the manifests, never a list of its own", () => {
	const config = readFileSync(`${ROOT}vitest.config.ts`, "utf8");
	assert(config.includes("toViteAliases(readWorkspaceAliases(ROOT), ROOT)"));
});
// #endregion

// #region [Versions]
test("every package.json dependency is an exact version, the same in every member", () => {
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

test("package-lock.json resolves every dependency to its pinned version", () => {
	for (const [folder, pkg] of packageManifests()) {
		for (const [name, spec] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
			const { pkg: real, version } = installed(name, spec);
			const npm = npmLockEntry(folder, name);
			assertEquals(npm?.version, version, `${folder} ${name}`);
			if (real !== name) assertEquals(npm?.name, real, `${name} alias`);
		}
	}
});

test("package-lock.json links every workspace member", () => {
	for (const member of members) {
		const name = readRepoJson<PackageManifest>(ROOT, `${member}/package.json`).name;
		const link = npmLock.packages[`node_modules/${name}`];
		assert(link?.link === true && link.resolved === member, `${name} -> ${link?.resolved}`);
	}
});

test("an @jsr alias names the registry it installs from", () => {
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
