import { assert, assertEquals } from "@std/assert";
import { existsSync, readdirSync, readFileSync } from "node:fs";

/**
 * runtime-neutral.contract — runtime code under `packages/` and `apps/web/` names no `Deno` API
 * (Decision #756, RT1). The platform moves to Node.js LTS (RT11), so code calls Web-standard APIs
 * first and `node:` built-ins second, both of which Deno 2 runs unchanged.
 *
 * Pure file reads. Comments and the text of string and template literals are blanked first, so a
 * note that says "today this is `Deno.openKv`" is not a use, and any other reference to the `Deno`
 * global is: a call, a type such as `Deno.Kv`, `typeof Deno` or `globalThis.Deno`. Test files and
 * test support are exempt (RT3 moves them), and so is each file in {@link ALLOWLIST} until the
 * prompt named beside it moves it off Deno. That prompt deletes its line in the same change, and
 * this test fails on a line whose file no longer names `Deno`, so the list only shrinks.
 */

// #region Allowlist
/**
 * Runtime files that still name `Deno`, each with the work order that removes it
 * (`PLATFORM_MIGRATION_BUILD_PROMPTS.md`, `OPERATIONS_BUILD_PROMPTS.md`).
 */
const ALLOWLIST: Readonly<Record<string, string>> = {
	"packages/backend/core/env.ts": "RT11 (the one env reader; CFG1 holds the file)",
	"packages/backend/services/ops/ScheduledJobsBackendService.ts": "CFG1 (a direct env read)",
	"apps/web/routes/_middleware.ts": "CFG1 (a direct env read)",
	"apps/web/routes/api/_middleware.ts": "CFG1 (a direct env read)",
	"apps/web/utils/app-env.ts": "CFG1 (a direct env read)",
	"apps/web/utils/csp.ts": "CFG1 (a direct env read)",
	"apps/web/utils/client-key.ts": "OPS8 (Deno.Addr)",
	"packages/backend/core/kv.ts": "RT2 (Deno KV)",
	"packages/backend/services/auth/session-guard.ts": "RT2 (Deno.Kv types)",
	"packages/backend/services/explore/similarity-cache.ts": "RT2 (Deno.KvKey)",
	"packages/backend/services/finance/FxService.ts": "RT2 (Deno.KvKey)",
	"packages/backend/services/search/EmbeddingBackendService.ts": "RT2 (Deno.Kv types)",
	"packages/backend/services/media/pipeline.ts": "RT7 (the decoder Worker's sandbox)",
};
// #endregion

// #region Scan
const REPO = new URL("../../../", import.meta.url);
const ROOTS = ["packages", "apps/web"];
const SKIP_DIRS = new Set(["node_modules", "_fresh", "dist", "coverage"]);
const SOURCE = /\.(?:m?[jt]sx?)$/;
const TEST_FILE = /(?:\.test\.tsx?|_test\.tsx?|\.testing\.tsx?|\.spec\.tsx?)$/;
const TEST_DIRS = ["apps/web/tests/"];

/** Every source file under the roots, as a repository path with `/` separators. */
function sourceFiles(): string[] {
	const files: string[] = [];
	const walk = (rel: string) => {
		for (const entry of readdirSync(new URL(`${rel}/`, REPO), { withFileTypes: true })) {
			const path = `${rel}/${entry.name}`;
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) walk(path);
			} else if (entry.isFile() && SOURCE.test(entry.name)) files.push(path);
		}
	};
	for (const root of ROOTS) walk(root);
	return files.sort();
}

/** Whether a path is a test or test support, which RT3 moves rather than this rule. */
function isTestPath(path: string): boolean {
	return TEST_FILE.test(path) || TEST_DIRS.some((dir) => path.startsWith(dir));
}

/** Whether `/` at the end of `code` would open a regular expression rather than divide. */
function regexMayStart(code: string): boolean {
	const before = code.trimEnd();
	const last = before.slice(-1);
	return last === "" || /[(,=:[!&|?{};+\-*%~^]/.test(last) ||
		/\b(?:return|typeof|case|in|of|void|delete|new|throw|yield|await)$/.test(before);
}

/**
 * `source` with its comments and the text of its string, template and regular-expression literals
 * blanked, line breaks kept so line numbers survive. A tripwire, not a parser: a quote in JSX text
 * blanks the rest of its line, which can hide a use there but never invents one.
 */
function codeOnly(source: string): string {
	let out = "";
	let i = 0;
	const n = source.length;
	const templates: number[] = [];
	let depth = 0;
	const blank = (text: string) => text.replace(/[^\n]/g, " ");
	const readTemplate = () => {
		while (i < n) {
			const ch = source[i];
			if (ch === "\\") {
				out += blank(source.slice(i, i + 2));
				i += 2;
			} else if (ch === "`") {
				out += "`";
				i++;
				return;
			} else if (ch === "$" && source[i + 1] === "{") {
				out += "${";
				i += 2;
				templates.push(depth);
				depth = 0;
				return;
			} else {
				out += blank(ch);
				i++;
			}
		}
	};
	while (i < n) {
		const ch = source[i];
		const next = source[i + 1];
		if (ch === "/" && next === "/") {
			while (i < n && source[i] !== "\n") i++;
		} else if (ch === "/" && next === "*") {
			const end = source.indexOf("*/", i + 2);
			const stop = end === -1 ? n : end + 2;
			out += blank(source.slice(i, stop));
			i = stop;
		} else if (ch === "'" || ch === '"') {
			let j = i + 1;
			while (j < n && source[j] !== ch && source[j] !== "\n") j += source[j] === "\\" ? 2 : 1;
			out += ch + " ".repeat(Math.max(0, Math.min(j, n) - i - 1)) + ch;
			i = j + 1;
		} else if (ch === "`") {
			out += "`";
			i++;
			readTemplate();
		} else if (ch === "/" && regexMayStart(out)) {
			let j = i + 1;
			let inClass = false;
			while (j < n && source[j] !== "\n") {
				const c = source[j];
				if (c === "\\") j++;
				else if (c === "[") inClass = true;
				else if (c === "]") inClass = false;
				else if (c === "/" && !inClass) break;
				j++;
			}
			if (j < n && source[j] === "/") {
				out += "/" + " ".repeat(j - i - 1) + "/";
				i = j + 1;
			} else {
				out += ch;
				i++;
			}
		} else if (ch === "}" && depth === 0 && templates.length > 0) {
			out += "}";
			i++;
			depth = templates.pop() ?? 0;
			readTemplate();
		} else {
			if (ch === "{") depth++;
			if (ch === "}") depth--;
			out += ch;
			i++;
		}
	}
	return out;
}

/** The 1-based lines of `source` whose code names the `Deno` global. */
function denoLines(source: string): number[] {
	return codeOnly(source).split("\n").flatMap((line, index) =>
		/(?<![\w$.])Deno\b|\bglobalThis\s*\.\s*Deno\b/.test(line) ? [index + 1] : []
	);
}
// #endregion

// #region Contract
Deno.test("codeOnly blanks comments and literal text, and keeps code and line numbers", () => {
	const source = [
		"// Deno.env in a line comment",
		"/* Deno.openKv in a block",
		"   comment */ const a = 1;",
		"const b = \"Deno.env.get\" + 'Deno.cwd()';",
		"const c = `Deno.args ${Deno.pid} and ${`nested ${Deno.ppid}`}`;",
		"const d = /Deno\\.env/.test(x) ? total / count / 2 : 0;",
		"const e = globalThis.Deno; const f = myDeno.x; const g = obj.Deno;",
		"Deno.exit(0);",
	].join("\n");
	assertEquals(codeOnly(source).split("\n").length, 8);
	assertEquals(denoLines(source), [5, 7, 8]);
	assert(codeOnly(source).includes("const a = 1;"));
	assert(codeOnly(source).includes("total / count / 2"));
});

Deno.test("no runtime file under packages/ or apps/web/ names Deno, outside the allowlist", () => {
	const offenders: string[] = [];
	for (const path of sourceFiles()) {
		if (isTestPath(path) || path in ALLOWLIST) continue;
		const lines = denoLines(readFileSync(new URL(path, REPO), "utf8"));
		for (const line of lines) offenders.push(`${path}:${line}`);
	}
	assertEquals(
		offenders,
		[],
		"Runtime code calls Web-standard APIs or node: built-ins, never Deno.* (Decision #756; " +
			"SYSTEM_ARCHITECTURE §Runtime-neutral code). Replace each use listed above.",
	);
});

Deno.test("every allowlisted file exists and still names Deno, so the allowlist only shrinks", () => {
	const stale = Object.entries(ALLOWLIST).flatMap(([path, owner]) => {
		const url = new URL(path, REPO);
		if (!existsSync(url)) return [`${path} (${owner}): the file is gone`];
		return denoLines(readFileSync(url, "utf8")).length === 0
			? [`${path} (${owner}): it no longer names Deno; delete its allowlist line`]
			: [];
	});
	assertEquals(stale, []);
});
// #endregion
