import { assert } from "@std/assert";
import { test } from "@projective/testing";
import { readdir, readFile } from "node:fs/promises";

/**
 * Three control contracts held across every `.tsx` file of the app and the UI package (Decision #776).
 *
 * 1. A numeric field's placeholder is a FIGURE. `NumberInput`, `MoneyInput` and `NumberStepper` default
 *    to their own zero; an override may be another figure (a bound, a baseline) but never a word —
 *    what an empty field means belongs in its hint, which is read aloud and does not vanish on the
 *    first keystroke.
 * 2. An add action is never a transparent ghost. `variant="text"` paints nothing at rest and a
 *    translucent brand wash on hover, which reads as mud on a dark surface; an "Add …" button and any
 *    `plus`-glyph button is the tier-4 neutral outlined control (DESIGN_SYSTEM §B.8.1), which stands
 *    on the explicit `--control-plate` surface.
 * 3. In the project and listing editors that control is `ActionButton` (Decision #793), which fixes its
 *    height, padding, glyph and weight. A hand-sized `Button` or a bespoke `<button>` there is how
 *    "Add role", "Add stage" and "Upload" came to be three heights.
 */

const repo = new URL("../../../", import.meta.url);
const ROOTS = ["apps/web/features/", "apps/web/routes/", "packages/ui/"];

async function walk(dir: URL, rel: string, out: Map<string, string>): Promise<void> {
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
		const path = `${rel}${entry.name}`;
		if (entry.isDirectory()) await walk(new URL(`${entry.name}/`, dir), `${path}/`, out);
		else if (entry.name.endsWith(".tsx") && !entry.name.includes(".test.")) {
			out.set(path, (await readFile(new URL(entry.name, dir), "utf8")).replace(/\r\n/g, "\n"));
		}
	}
}

async function sources(): Promise<Map<string, string>> {
	const out = new Map<string, string>();
	for (const root of ROOTS) await walk(new URL(root, repo), root, out);
	return out;
}

/** Every opening tag of `name` in `source` (brace- and quote-aware), with its 1-based line. */
function tags(source: string, name: string): { tag: string; line: number }[] {
	const out: { tag: string; line: number }[] = [];
	const re = new RegExp(`<${name}\\b`, "g");
	let m: RegExpExecArray | null;
	while ((m = re.exec(source))) {
		let i = m.index + m[0].length;
		let depth = 0;
		let quote: string | null = null;
		for (; i < source.length; i++) {
			const c = source[i];
			if (quote) {
				if (c === quote && source[i - 1] !== "\\") quote = null;
				continue;
			}
			if (depth === 0 && (c === '"' || c === "'")) {
				quote = c;
				continue;
			}
			if (c === "{") depth++;
			else if (c === "}") depth--;
			else if (c === ">" && depth === 0) break;
		}
		out.push({
			tag: source.slice(m.index, i + 1),
			line: source.slice(0, m.index).split("\n").length,
		});
	}
	return out;
}

/** The `placeholder` attribute's raw value (a quoted literal or a braced expression), or `null`. */
function placeholderOf(tag: string): string | null {
	const at = tag.search(/\splaceholder=/);
	if (at < 0) return null;
	let j = tag.indexOf("=", at) + 1;
	if (tag[j] === '"') return tag.slice(j, tag.indexOf('"', j + 1) + 1);
	let depth = 0;
	const start = j;
	for (; j < tag.length; j++) {
		if (tag[j] === "{") depth++;
		else if (tag[j] === "}" && --depth === 0) break;
	}
	return tag.slice(start, j + 1);
}

/** Every string literal written in a placeholder value, quotes stripped. */
function literalsIn(value: string): string[] {
	return [...value.matchAll(/"([^"]*)"|'([^']*)'|`([^`$]*)`/g)].map((m) =>
		m[1] ?? m[2] ?? m[3] ?? ""
	);
}

const WORD = /[A-Za-z]/;

test("a numeric field's placeholder is a figure, never a word", async () => {
	const offences: string[] = [];
	for (const [path, source] of await sources()) {
		for (const name of ["NumberInput", "MoneyInput", "NumberStepper"]) {
			for (const { tag, line } of tags(source, name)) {
				const value = placeholderOf(tag);
				if (value === null) continue;
				for (const literal of literalsIn(value)) {
					if (WORD.test(literal)) {
						offences.push(`${path}:${line} <${name}> placeholder "${literal}"`);
					}
				}
			}
		}
	}
	assert(offences.length === 0, `word placeholders on numeric fields:\n${offences.join("\n")}`);
});

test("an add, attach or upload action in the project and listing editors is ActionButton", async () => {
	const editors = [
		"apps/web/features/projects/components/setup/",
		"apps/web/features/catalogue/components/edit/",
		"apps/web/features/catalogue/components/plan/",
		"apps/web/features/catalogue/components/questions/",
	];
	const offences: string[] = [];
	for (const [path, source] of await sources()) {
		if (!editors.some((root) => path.startsWith(root))) continue;
		for (const { tag, line } of tags(source, "Button")) {
			if (/\biconOnly\b/.test(tag)) continue;
			const verb = /\blabel=\{?["`](Add|Attach|Upload|Choose a) ?/.test(tag);
			if (verb || /\bname="(plus|upload|attachment)"/.test(tag)) offences.push(`${path}:${line}`);
		}
		for (const m of source.matchAll(/<button\b[^]*?<\/button>/g)) {
			if (/>\s*(Add|Attach|Upload) [^<]*<\/button>$/.test(m[0])) {
				offences.push(`${path}:${source.slice(0, m.index).split("\n").length}`);
			}
		}
	}
	assert(offences.length === 0, `use ActionButton / FilePickButton:\n${offences.join("\n")}`);
});

test("an add action is never a transparent ghost Button", async () => {
	const offences: string[] = [];
	for (const [path, source] of await sources()) {
		for (const { tag, line } of tags(source, "Button")) {
			if (!/\bvariant="text"/.test(tag)) continue;
			const addLabel = /\blabel=\{?"Add (?!to\b)/.test(tag);
			const plusGlyph = /\bname="plus"/.test(tag);
			if (addLabel || plusGlyph) offences.push(`${path}:${line}`);
		}
	}
	assert(
		offences.length === 0,
		`add actions drawn as variant="text" (use severity="neutral" variant="outlined"):\n${
			offences.join("\n")
		}`,
	);
});
