/**
 * source-scan — the file walk and the tokenizer the source-level contract tests share:
 * `runtime-neutral.contract.test.ts` (no `Deno` API in runtime code, Decision #756) and
 * `env-contract.contract.test.ts` (no environment read outside `core/env.ts`, OPERATIONS CFG1).
 *
 * Pure file reads through `node:fs`. A tripwire, not a parser: {@link codeOnly} blanks comments and
 * literal text so a note that mentions an API is not a use of it.
 */
import { readdirSync } from "node:fs";

// #region Files
/** The repository root, as a file URL. */
export const REPO = new URL("../../../", import.meta.url);

const SKIP_DIRS = new Set(["node_modules", "_fresh", "dist", "coverage"]);
const SOURCE = /\.(?:m?[jt]sx?)$/;
const TEST_FILE = /(?:\.test\.tsx?|_test\.tsx?|\.testing\.tsx?|\.spec\.tsx?)$/;
const TEST_DIRS = ["apps/web/tests/"];

/** Every source file under `roots`, as a repository path with `/` separators, sorted. */
export function sourceFiles(roots: readonly string[]): string[] {
	const files: string[] = [];
	const walk = (rel: string) => {
		for (const entry of readdirSync(new URL(`${rel}/`, REPO), { withFileTypes: true })) {
			const path = `${rel}/${entry.name}`;
			if (entry.isDirectory()) {
				if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) walk(path);
			} else if (entry.isFile() && SOURCE.test(entry.name)) files.push(path);
		}
	};
	for (const root of roots) walk(root);
	return files.sort();
}

/** Whether a path is a test or test support rather than runtime code. */
export function isTestPath(path: string): boolean {
	return TEST_FILE.test(path) || TEST_DIRS.some((dir) => path.startsWith(dir));
}
// #endregion

// #region Tokenizer
/** Whether `/` at the end of `code` would open a regular expression rather than divide. */
function regexMayStart(code: string): boolean {
	const before = code.trimEnd();
	const last = before.slice(-1);
	return last === "" || /[(,=:[!&|?{};+\-*%~^]/.test(last) ||
		/\b(?:return|typeof|case|in|of|void|delete|new|throw|yield|await)$/.test(before);
}

/**
 * `source` with its comments and the text of its string, template and regular-expression literals
 * blanked, line breaks kept so line numbers survive. The quotes stay, so a call's argument list
 * keeps its shape. A tripwire, not a parser: a quote in JSX text blanks the rest of its line, which
 * can hide a use there but never invents one.
 */
export function codeOnly(source: string): string {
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

/** The 1-based numbers of the lines of `source` whose code (per {@link codeOnly}) matches `pattern`. */
export function codeLinesMatching(source: string, pattern: RegExp): number[] {
	return codeOnly(source).split("\n").flatMap((line, index) =>
		pattern.test(line) ? [index + 1] : []
	);
}
// #endregion
