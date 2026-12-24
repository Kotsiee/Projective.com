/**
 * viewport-units.gate — no stylesheet or component sizes anything by `vh` (DESIGN_SYSTEM.md §C.3,
 * "Viewport units").
 *
 * On a phone `vh` is the viewport with the browser bars away, so a panel capped by it runs under them
 * while they show, footer first. What is pinned to the viewport takes `dvb`, what sits in the
 * document's flow takes `svb`, and a printed page takes `vb`.
 */
import { readFileSync } from "node:fs";
import {
	assertNone,
	lineOf,
	readTreeSheets,
	stripComments,
	walkFiles,
} from "@web/utils/css-gate.testing.ts";
import { test } from "@projective/testing";

const ROOT = new URL("../../../", import.meta.url);
const DIRS = ["packages/ui", "apps/web"];
const VH = /\d(?:vh|lvh)\b/g;

test("viewport units: no stylesheet or component is sized by vh", () => {
	const components = DIRS.flatMap((dir) => walkFiles(ROOT, dir, /(?<!\.test)\.tsx$/)).map(
		(name) => ({ name, css: stripComments(readFileSync(new URL(name, ROOT), "utf8")) }),
	);
	const found = [...readTreeSheets(ROOT, DIRS), ...components].flatMap((file) =>
		[...file.css.matchAll(VH)].map((m) => `${file.name}:${lineOf(file.css, m.index)}`)
	);
	assertNone(found, "pinned to the viewport: dvb; in the document's flow: svb; printed: vb");
});
