import { assertEquals } from "@std/assert";
import { distinctExcerpt } from "./excerpt.ts";
import { test } from "@projective/testing";

test("the seed's '<title> — <standfirst>' shape loses its repeated title", () => {
	assertEquals(
		distinctExcerpt(
			"How to scope a staged project",
			"How to scope a staged project — a practical guide from the Projective team.",
		),
		"A practical guide from the Projective team.",
	);
});

test("matching ignores case and runs of whitespace, and every joiner is stripped", () => {
	assertEquals(
		distinctExcerpt("Escrow  Explained", "escrow explained: what a hold means"),
		"What a hold means",
	);
	assertEquals(
		distinctExcerpt("Fair Exit", "Fair Exit – when a stage stops"),
		"When a stage stops",
	);
	assertEquals(
		distinctExcerpt("Fair Exit", "Fair Exit - when a stage stops"),
		"When a stage stops",
	);
	assertEquals(
		distinctExcerpt("Fair Exit", "Fair Exit | when a stage stops"),
		"When a stage stops",
	);
	assertEquals(distinctExcerpt("Fair Exit", "Fair Exit. When a stage stops"), "When a stage stops");
});

test("a summary that is only its title is empty, so the card omits the line", () => {
	assertEquals(distinctExcerpt("Pricing your first service", "Pricing your first service."), "");
	assertEquals(distinctExcerpt("Pricing your first service", "  pricing your first service  "), "");
});

test("a summary that does not open with its title is returned untouched", () => {
	const summary = "Most first services are underpriced. Here is how to fix that.";
	assertEquals(distinctExcerpt("Pricing your first service", summary), summary);
	assertEquals(distinctExcerpt("", "  A standfirst.  "), "A standfirst.");
});

test("only a whole-word repeat is stripped", () => {
	assertEquals(distinctExcerpt("Pricing", "Pricingly explained"), "Pricingly explained");
});
