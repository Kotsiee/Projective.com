import { assert } from "@std/assert";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

// #region The segments' ARIA
/**
 * The DatePicker's date segments are `role="spinbutton"` inputs. ARIA 1.2 allows neither
 * `aria-expanded` nor `aria-haspopup` on a spinbutton (axe-core `aria-allowed-attr`, critical), so the
 * calendar's popup state belongs to the picker's own calendar button, which carries all three of
 * `aria-haspopup`, `aria-expanded` and `aria-controls`. The first segment keeps the global
 * `aria-controls` while the panel is open, so it names the panel it drives; closed, the panel is not
 * in the DOM, and an `aria-controls` naming a missing id is itself invalid (`aria-valid-attr-value`).
 */
const SEGMENTS = new URL("../components/DateSegmentedInput.tsx", import.meta.url);
const PICKER = new URL("../islands/DatePicker.tsx", import.meta.url);

test("DateSegmentedInput — a spinbutton segment carries no popup state", async () => {
	const src = await readFile(SEGMENTS, "utf8");
	assert(
		src.includes('role="spinbutton"'),
		"the segments are no longer spinbuttons: revisit this test",
	);
	assert(!/aria-haspopup=/.test(src), "a spinbutton segment declares aria-haspopup");
	assert(!/aria-expanded=/.test(src), "a spinbutton segment declares aria-expanded");
	assert(
		/aria-controls=\{first && open \? panelId : undefined\}/.test(src),
		"the first segment must name its panel while it is open, and only then",
	);
});

test("DatePicker — the calendar button keeps the popup state the segments leave", async () => {
	const src = await readFile(PICKER, "utf8");
	const at = src.indexOf('aria-label="Open calendar"');
	assert(at >= 0, "the calendar button is gone");
	const head = src.slice(at, src.indexOf(">", at));
	assert(head.includes('aria-haspopup="dialog"'), "the calendar button lost aria-haspopup");
	assert(head.includes("aria-expanded={open.value}"), "the calendar button lost aria-expanded");
	assert(head.includes("aria-controls={panelId}"), "the calendar button lost aria-controls");
});
// #endregion
