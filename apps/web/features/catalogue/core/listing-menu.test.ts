import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { MenuItem } from "@ui/types/mod.ts";
import { CONSOLE_DEFAULTS, type ListingSummary } from "../types/catalogue-types.ts";
import type { ListingAction } from "./console-actions.ts";
import { listingMenu, listingsMenu } from "./listing-menu.ts";

const HREF = "/catalogue/lst-abc";

function menu(over: Partial<ListingSummary>): { rows: MenuItem[]; ran: ListingAction[] } {
	const ran: ListingAction[] = [];
	const listing = { id: "lst-abc", title: "Logo", status: "draft", deletable: false, ...over };
	const rows = listingMenu(
		listing as ListingSummary,
		{ run: (action) => ran.push(action) },
		HREF,
	);
	return { rows, ran };
}

/** Labels, with `|` where a separator stands. */
function shape(rows: readonly MenuItem[]): string[] {
	return rows.map((row) => row.separator ? "|" : row.label ?? "");
}

test("a draft: open, change, copy, end", () => {
	assertEquals(shape(menu({ deletable: true }).rows), [
		"Open",
		"|",
		"Edit",
		"Duplicate",
		"Publish",
		"|",
		"Copy link",
		"|",
		"Archive",
		"Delete",
	]);
});

test("a live listing pauses and shows its public page; one with buyers cannot be deleted", () => {
	assertEquals(shape(menu({ status: "published" }).rows), [
		"Open",
		"View public page",
		"|",
		"Edit",
		"Duplicate",
		"Pause",
		"|",
		"Copy link",
		"|",
		"Archive",
	]);
});

test("an archived listing goes back to draft, and is not archived twice", () => {
	const labels = shape(menu({ status: "archived" }).rows);
	assertEquals(labels.includes("Restore to draft"), true);
	assertEquals(labels.includes("Archive"), false);
	assertEquals(labels.at(-1), "Copy link");
});

test("the empty area creates, sorts, filters and toggles the lane, ticking what the page shows", () => {
	const patches: unknown[] = [];
	const rows = listingsMenu({
		state: { ...CONSOLE_DEFAULTS, sort: "price", status: ["draft"] },
		set: (patch) => patches.push(patch),
		create: () => {},
		lane: [{ key: "toggle-lane", label: "Collapse lane" }],
	});
	assertEquals(shape(rows), ["New listing", "|", "Sort by", "Filter", "|", "Collapse lane"]);

	const sort = rows.find((r) => r.label === "Sort by")!.items!;
	assertEquals(sort.filter((r) => r.checked).map((r) => r.key), ["price", CONSOLE_DEFAULTS.dir]);

	const filter = rows.find((r) => r.label === "Filter")!.items!;
	assertEquals(filter.filter((r) => r.checked).map((r) => r.key), ["draft"]);
	const archived = filter.find((r) => r.key === "archived")!;
	archived.command?.({ item: archived, originalEvent: new Event("click") });
	assertEquals(patches, [{ status: ["draft", "archived"] }]);
});
