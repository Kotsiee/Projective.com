import { assertEquals } from "@std/assert";
import { HIDE_FOR_MS, parseHidden, withHidden } from "./promotion-telemetry.ts";
import { test } from "@projective/testing";

test("hidden promotions — kept until their time is up, and nothing malformed is believed", () => {
	const hidden = withHidden(withHidden({}, "svc-a", 0), "svc-b", 1_000);
	const raw = JSON.stringify(hidden);
	assertEquals(parseHidden(raw, HIDE_FOR_MS - 1), hidden);
	assertEquals(parseHidden(raw, HIDE_FOR_MS), { "svc-b": HIDE_FOR_MS + 1_000 });
	assertEquals(parseHidden(raw, HIDE_FOR_MS + 1_000), {});
	for (const bad of [null, "", "{", "[]", "null", "3", '{"svc-a":"soon"}']) {
		assertEquals(parseHidden(bad, 0), {}, String(bad));
	}
});
