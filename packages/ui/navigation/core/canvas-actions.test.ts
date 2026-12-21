import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { MenuItem } from "../../types/mod.ts";
import { canvasActions, canvasMenu } from "./canvas-actions.ts";

const SORTS = [{ value: "recent", label: "Recent" }, { value: "name", label: "Name" }] as const;
const STATUSES = [{ value: "live", label: "Live" }, { value: "draft", label: "Draft" }] as const;

const run = (item: MenuItem | undefined) =>
	item?.command?.({ item, originalEvent: new Event("click") });
const shape = (rows: readonly MenuItem[] = []) => rows.map((r) => r.separator ? "|" : r.label);

test("canvasActions.sortBy — the current sort is ticked and a pick reports its value", () => {
	const picked: string[] = [];
	const sort = canvasActions.sortBy({
		options: SORTS,
		value: "name",
		onSort: (v) => picked.push(v),
	});
	assertEquals(shape(sort.items), ["Recent", "Name"]);
	assertEquals(sort.items?.map((r) => [r.choice, r.checked]), [["radio", false], ["radio", true]]);
	run(sort.items?.[0]);
	assertEquals(picked, ["recent"]);
});

test("canvasActions.sortBy — a surface with a direction adds it below a divider", () => {
	const sort = canvasActions.sortBy({
		options: SORTS,
		value: "recent",
		onSort: () => {},
		direction: "desc",
		onDirection: () => {},
	});
	assertEquals(shape(sort.items), ["Recent", "Name", "|", "Ascending", "Descending"]);
	assertEquals(sort.items?.[4].checked, true);
});

test("canvasActions.filter — tick boxes keep the menu open, and Clear shows only while one is on", () => {
	const toggled: string[] = [];
	const filter = (active: ("live" | "draft")[]) =>
		canvasActions.filter({
			options: STATUSES,
			active,
			onToggle: (v) => toggled.push(v),
			onReset: () => {},
		});
	assertEquals(shape(filter([]).items), ["Live", "Draft"]);
	const on = filter(["draft"]);
	assertEquals(shape(on.items), ["Live", "Draft", "|", "Clear filters"]);
	assertEquals(on.items?.slice(0, 2).map((r) => [r.choice, r.checked, r.keepOpen]), [
		["checkbox", false, true],
		["checkbox", true, true],
	]);
	run(on.items?.[1]);
	assertEquals(toggled, ["draft"]);
});

test("canvasActions — two facets have their own names and keys", () => {
	const facet = (label: string) =>
		canvasActions.filter({ label, options: STATUSES, active: [], onToggle: () => {} });
	const rows = canvasMenu({ filter: [facet("Status"), facet("Kind")] });
	assertEquals(shape(rows), ["Status", "Kind"]);
	assertEquals(new Set(rows.map((r) => r.key)).size, 2);
});

test("canvasActions.toggleLane — says what the press will do", () => {
	assertEquals(
		canvasActions.toggleLane({ collapsed: false, onToggle: () => {} }).label,
		"Collapse lane",
	);
	assertEquals(
		canvasActions.toggleLane({ collapsed: true, onToggle: () => {} }).label,
		"Expand lane",
	);
});

test("canvasMenu — create, then sort and filter, then view, divided only where a group has rows", () => {
	const create = [{ label: "New listing" }];
	const sort = canvasActions.sortBy({ options: SORTS, value: "recent", onSort: () => {} });
	const filter = canvasActions.filter({ options: STATUSES, active: [], onToggle: () => {} });
	const view = [canvasActions.refresh({ onSelect: () => {} })];
	assertEquals(shape(canvasMenu({ view, filter, sort, create })), [
		"New listing",
		"|",
		"Sort by",
		"Filter",
		"|",
		"Refresh",
	]);
	assertEquals(shape(canvasMenu({ create, view })), ["New listing", "|", "Refresh"]);
	assertEquals(canvasMenu({}), []);
});
