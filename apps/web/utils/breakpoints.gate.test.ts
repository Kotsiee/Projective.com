/**
 * breakpoints.gate — `--bp-md` (768px) is the first width that is NOT a phone and `--bp-lg` (1024px) the
 * first that is not a tablet, held over every stylesheet in `packages/ui` and `apps/web`.
 *
 * The shell swaps layouts at `max-width: 767px` (`767.98px` where a sheet covers fractional widths).
 * A phone rule written `max-width: 768px` therefore also applies at exactly 768px, an iPad held
 * upright, where the shell is already drawing the desktop frame: phone content inside a desktop shell.
 * A tablet rule written `max-width: 1024px` has the same fault one tier up.
 *
 * Media queries only. A container query measures the box it names, so `48rem` there is a content
 * width and says nothing about the device.
 */
import { assertNone, lineOf, readTreeSheets } from "@web/utils/css-gate.testing.ts";
import { test } from "@projective/testing";

const ROOT = new URL("../../../", import.meta.url);
/** Both spellings of an upper bound that includes 768px. */
const INCLUDES_768 = /@media[^{]*(?:max-width:\s*(?:768px|48rem)|width\s*<=\s*(?:768px|48rem))/g;
/** Both spellings of an upper bound that includes 1024px. */
const INCLUDES_1024 = /@media[^{]*(?:max-width:\s*(?:1024px|64rem)|width\s*<=\s*(?:1024px|64rem))/g;

/** Every media query in the tree that `pattern` matches, as `file:line`. */
const offences = (pattern: RegExp): string[] =>
	readTreeSheets(ROOT, ["packages/ui", "apps/web"]).flatMap((sheet) =>
		[...sheet.css.matchAll(pattern)].map((m) => `${sheet.name}:${lineOf(sheet.css, m.index)}`)
	);

test("breakpoints: no phone rule reaches 768px", () => {
	assertNone(offences(INCLUDES_768), "a phone rule stops at 767px (or 767.98px), never at 768px");
});

test("breakpoints: no tablet rule reaches 1024px", () => {
	assertNone(
		offences(INCLUDES_1024),
		"a tablet rule stops at 1023px (or 1023.98px), never at 1024px",
	);
});
