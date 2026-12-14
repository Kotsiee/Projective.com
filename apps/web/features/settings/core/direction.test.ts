import { assertEquals } from "@std/assert";
import { resolveUserContext } from "@projective/types/auth";
import { paintedDirection } from "./direction.ts";
import { test } from "@projective/testing";

/** The account direction a token's presentation claim carries (Decision #341, ruling E1 Q9). */
function claimDirection(layoutDirection: string, locale = "en-GB") {
	const ctx = resolveUserContext({
		sub: "u-1",
		app_metadata: { active_context: { type: "personal", locale, layoutDirection } },
	});
	return { dir: ctx.layoutDirection!, locale: ctx.locale };
}

test("no dev override: the claim's direction paints, auto by the locale", () => {
	const ltr = claimDirection("ltr");
	assertEquals(paintedDirection(ltr.dir, ltr.locale, null), "ltr");
	const auto = claimDirection("auto", "ar-EG");
	assertEquals(paintedDirection(auto.dir, auto.locale, null), "rtl");
});

test("the Dev Context Switcher's direction axis wins over the claim", () => {
	for (const claimed of ["ltr", "rtl", "auto"]) {
		const { dir, locale } = claimDirection(claimed);
		for (const simulated of ["ltr", "rtl", "auto"] as const) {
			assertEquals(
				paintedDirection(dir, locale, { layoutDirection: simulated }),
				null,
				`claim ${claimed} must not repaint over the simulated ${simulated}`,
			);
		}
	}
});
