import { assertEquals } from "@std/assert";
import { nicheLabel, reportWindow, share, slotFill } from "./promotion-report.ts";
import { test } from "@projective/testing";

test("window — one of the three on offer, else 28 days", () => {
	assertEquals(["7", "28", "90"].map(reportWindow), [7, 28, 90]);
	assertEquals([null, "", "0", "365", "7d"].map(reportWindow), [28, 28, 28, 28, 28]);
});

test("slots — a search with nothing close was never a slot anybody could fill", () => {
	assertEquals(
		slotFill([
			{ outcome: "match", slots: 30 },
			{ outcome: "related", slots: 10 },
			{ outcome: "no_supply", slots: 50 },
			{ outcome: "held", slots: 10 },
			{ outcome: "suppressed", slots: 900 },
		]),
		{ offered: 100, filled: 40 },
	);
	assertEquals(slotFill([]), { offered: 0, filled: 0 });
});

test("words — shares and niches", () => {
	assertEquals([share(40, 100), share(1, 80), share(0, 5), share(3, 0)], [
		"40%",
		"1.3%",
		"0%",
		"—",
	]);
	assertEquals(nicheLabel("service:branding"), "Branding, services");
	assertEquals(nicheLabel("product:ui_kits"), "Ui kits, products");
	assertEquals(nicheLabel("service:"), "Other, services");
});
