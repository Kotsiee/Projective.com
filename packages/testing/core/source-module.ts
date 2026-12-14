/**
 * A module made from source text, for a test helper that loads a real module with some of its
 * imports swapped: a stub for a module that imports a stylesheet, a build flag fixed to one value.
 *
 * Under Deno the specifier is a `data:` URL, exactly the one the helpers built by hand before RT8.
 * Vite's module runner hands a `data:` URL to Node untransformed, and Node does not run TypeScript
 * from one, so under Vitest the source is written to `node_modules/.projective-testing/<hash>.<ext>`
 * and that file's URL is returned. `vitest.config.ts` inlines that folder, so Vite transforms the
 * file and resolves its specifiers like any other source's (Decision #756, RT8).
 */

// #region [Imports]
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import process from "node:process";
import { runner } from "./runner.ts";
// #endregion

// #region [Source modules]

/** The language of a source module: its extension under Vitest, its media type under Deno. */
export type SourceLanguage = "ts" | "tsx" | "js";

/** The media type Deno reads each language from in a `data:` URL. */
const MEDIA_TYPE: Record<SourceLanguage, string> = {
	ts: "application/typescript",
	tsx: "text/tsx",
	js: "application/javascript",
};

/** Where Vitest's source modules are written: a folder no tool lints, formats or commits. */
const MODULE_DIR = new URL("../../../node_modules/.projective-testing/", import.meta.url);

/**
 * A specifier `import()` takes for a module whose code is `source`. The same source always gives
 * the same specifier, so two loads of one rewritten source share one module instance.
 */
export async function sourceModule(source: string, language: SourceLanguage): Promise<string> {
	if (runner !== "vitest") return `data:${MEDIA_TYPE[language]},${encodeURIComponent(source)}`;
	const hash = createHash("sha256").update(source).digest("hex").slice(0, 24);
	const file = new URL(`${hash}.${language}`, MODULE_DIR);
	if (await exists(file)) return file.href;
	await mkdir(MODULE_DIR, { recursive: true });
	// Workers run in parallel: write aside, then rename, so no worker imports a half-written file.
	const partial = new URL(`${hash}.${process.pid}.${randomUUID()}.partial`, MODULE_DIR);
	await writeFile(partial, source);
	try {
		await rename(partial, file);
	} catch (error) {
		await rm(partial, { force: true });
		if (!(await exists(file))) throw error;
	}
	return file.href;
}

async function exists(file: URL): Promise<boolean> {
	try {
		await stat(file);
		return true;
	} catch {
		return false;
	}
}

// #endregion
