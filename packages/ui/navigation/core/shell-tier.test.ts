/** The shell's tiers meet with no gap and no overlap, and script uses the stylesheets' own bounds. */
import { assert, assertEquals } from "@std/assert";
import { readFileSync } from "node:fs";
import { test } from "@projective/testing";
import { SIDE_BY_SIDE_QUERY } from "../../core/viewport-segments.ts";
import { NARROW_PAGE_QUERY, PHONE_QUERY, TABLET_QUERY } from "./shell-tier.ts";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

const bounds = (query: string): { min: number; max: number } => ({
	min: Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0),
	max: Number(/max-width: (\d+)px/.exec(query)?.[1] ?? Infinity),
});

test("shell tiers: the tablet starts where the phone stops, and stops before --bp-lg", () => {
	const phone = bounds(PHONE_QUERY);
	const tablet = bounds(TABLET_QUERY);
	const tokens = read("../../styles/index.css");
	const token = (name: string): number =>
		Number(new RegExp(`--${name}: (\\d+)px`).exec(tokens)?.[1]);
	assertEquals(tablet.min, phone.max + 1);
	assertEquals(tablet.min, token("bp-md"));
	assertEquals(tablet.max, token("bp-lg") - 1);
});

test("shell tiers: the frame, the lane and the rail change at the queries script reads", () => {
	for (const sheet of ["app-shell", "middle-nav"]) {
		assert(read(`../styles/${sheet}.css`).includes(`@media ${PHONE_QUERY}`), sheet);
	}
	for (const sheet of ["middle-nav", "splitter", "sidebar"]) {
		assert(read(`../styles/${sheet}.css`).includes(`@media ${TABLET_QUERY}`), sheet);
	}
});

test("shell tiers: a page in half a tablet is as narrow as a phone's, and its bands change where script does", () => {
	const [phone, folded] = NARROW_PAGE_QUERY.split(", ");
	assertEquals(phone, PHONE_QUERY);
	assertEquals(folded, `(max-width: ${bounds(TABLET_QUERY).max}px) and ${SIDE_BY_SIDE_QUERY}`);
	for (
		const sheet of [
			"../styles/tabstrip.css",
			"../../../../apps/web/features/projects/styles/channel-header.css",
		]
	) {
		assert(read(sheet).includes(`@media ${NARROW_PAGE_QUERY}`), sheet);
	}
});
