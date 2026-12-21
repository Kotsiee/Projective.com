import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { MenuItem } from "@ui/types/mod.ts";
import type { ProjectStatus } from "@projective/types/projects";
import { DEFAULT_PROJECT_PARAMS } from "./projects-state.ts";
import { projectLaneMenu, type ProjectLaneMenuInput } from "./project-lane-menu.ts";

const noop = () => {};
const input = (over: Partial<ProjectLaneMenuInput> = {}): ProjectLaneMenuInput => ({
	params: { ...DEFAULT_PROJECT_PARAMS, statuses: ["draft"] },
	canOfferServices: true,
	create: noop,
	onSort: noop,
	onDirection: noop,
	onStatuses: noop,
	lane: [{ key: "toggle-lane", label: "Collapse lane" }],
	...over,
});
const labels = (rows: readonly MenuItem[]) => rows.map((r) => r.separator ? "|" : r.label);

test("the lane's empty space creates, sorts, filters and folds the lane", () => {
	assertEquals(labels(projectLaneMenu(input())), [
		"New project",
		"New service",
		"|",
		"Sort by",
		"Filter",
		"|",
		"Collapse lane",
	]);
	assertEquals(labels(projectLaneMenu(input({ canOfferServices: false })))[1], "|");
});

test("what is ticked is what the feed is filtered on, and a press changes only that status", () => {
	const seen: ProjectStatus[][] = [];
	const rows = projectLaneMenu(input({ onStatuses: (s) => seen.push(s) }))
		.find((r) => r.label === "Filter")?.items ?? [];
	assertEquals(rows.filter((r) => r.checked).map((r) => r.key), ["draft"]);
	for (const key of ["draft", "active", "filter-reset"]) {
		const row = rows.find((r) => r.key === key);
		row?.command?.({ originalEvent: new Event("click"), item: row });
	}
	assertEquals(seen, [[], ["draft", "active"], []]);
	assertEquals(rows.some((r) => r.label === "Archived"), false);
});
