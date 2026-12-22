import { assert, assertEquals } from "@std/assert";
import { h } from "preact";
import { readFileSync } from "node:fs";
import { test } from "@projective/testing";
import { sameContent, SWAP_SETTLE_MS } from "./content-swap.ts";

const Icon = (_props: { name: string; filled?: boolean; class?: string }) => null;
const Other = () => null;

test("sameContent: a change of wording is a swap", () => {
	assertEquals(sameContent("Save", "Saving…"), false);
	assertEquals(sameContent("Copy", "Copied"), false);
	assertEquals(sameContent("Save", "Save"), true);
});

test("sameContent: a figure ticking inside the same wording is not a swap", () => {
	assertEquals(sameContent("Resend in 42s", "Resend in 9s"), true);
	assertEquals(sameContent("Pay £1,200.50", "Pay £80"), true);
	assertEquals(sameContent("Resend in 1s", "Resend code"), false);
});

test("sameContent: a glyph is its component, name and fill, not its other props", () => {
	assertEquals(sameContent(h(Icon, { name: "copy" }), h(Icon, { name: "check" })), false);
	assertEquals(
		sameContent(h(Icon, { name: "bookmark" }), h(Icon, { name: "bookmark", filled: true })),
		false,
	);
	assertEquals(
		sameContent(h(Icon, { name: "copy" }), h(Icon, { name: "copy", class: "x" })),
		true,
	);
	assertEquals(sameContent(h(Icon, { name: "copy" }), h(Other, null)), false);
	assertEquals(
		sameContent(h("svg", null, h("path", { d: "M0" })), h("svg", null, h("path", { d: "M1" }))),
		false,
	);
});

test("sameContent: blanks match each other, and mixed content compares item by item", () => {
	assertEquals(sameContent(undefined, false), true);
	assertEquals(sameContent(null, "Save"), false);
	assertEquals(sameContent(["Fund ", 3], ["Fund ", 4]), true);
	assertEquals(sameContent(["Fund ", 3], "Fund 3"), false);
});

test("the settle timer outlasts --dur-swap, and both reduced-motion blocks zero the token", () => {
	const css = readFileSync(new URL("../../styles/index.css", import.meta.url), "utf8");
	const durations = [...css.matchAll(/--dur-swap:\s*(\d+)ms/g)].map((match) => Number(match[1]));
	assertEquals(durations.length, 3);
	const [swap, ...reduced] = durations;
	assert(swap >= 140 && swap <= 220 && SWAP_SETTLE_MS > swap && SWAP_SETTLE_MS < swap * 1.25);
	assertEquals(reduced, [0, 0]);
});
