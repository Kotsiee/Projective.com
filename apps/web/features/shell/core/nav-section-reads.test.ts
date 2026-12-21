import { assertEquals } from "@std/assert";
import type { ListingSummary } from "@projective/types/catalogue";
import type { ProjectSummary } from "@projective/types/projects";
import type { WorkspaceSummary } from "@projective/types/workspace";
import { listingRows, projectRows, workspaceRows } from "./nav-section-reads.ts";
import { test } from "@projective/testing";

const project = (n: number, over: Partial<ProjectSummary> = {}) =>
	({
		id: `p${n}`,
		slug: `prj-${n}`,
		title: `Project ${n}`,
		owner: { name: "Mara", avatar: null, handle: "mara" },
		unread: false,
		activity: null,
		...over,
	}) as ProjectSummary;

const team = (handle: string, over: Partial<WorkspaceSummary> = {}) =>
	({
		id: handle,
		kind: "team",
		handle,
		name: handle,
		avatar: "",
		status: "active",
		hasUpdate: false,
		isActing: false,
		...over,
	}) as WorkspaceSummary;

test("projects keep the feed's order, five at most, and offer the rest behind Show more", () => {
	const six = projectRows([1, 2, 3, 4, 5, 6].map((n) => project(n)));
	assertEquals(six.rows.map((r) => r.href), [1, 2, 3, 4, 5].map((n) => `/projects/prj-${n}`));
	assertEquals(six.more, true);
	assertEquals(projectRows([project(1)]).more, false);
});

test("a project carries the dot when something is unseen or waits for the reader", () => {
	const { rows } = projectRows([
		project(1),
		project(2, { unread: true }),
		project(3, { activity: "client_invite" as ProjectSummary["activity"] }),
	]);
	assertEquals(rows.map((r) => r.dot), [false, true, true]);
});

test("listings offer Show more by the whole count, not by the page that was read", () => {
	const five = Array.from(
		{ length: 5 },
		(_, n) =>
			({ id: `l${n}`, title: `Listing ${n}`, cover: null, needsAttention: true }) as ListingSummary,
	);
	assertEquals(listingRows(five, 5).more, false);
	assertEquals(listingRows(five, 9).more, true);
	assertEquals(listingRows(five, 5).rows[0].href, "/catalogue/l0");
});

test("teams put the one acted as first, then those with news; an archived one is not listed", () => {
	const { rows } = workspaceRows([
		team("north"),
		team("old", { status: "archived", hasUpdate: true }),
		team("loop", { hasUpdate: true }),
		team("south"),
		team("acting", { isActing: true }),
	]);
	assertEquals(rows.map((r) => r.title), ["acting", "loop", "north", "south"]);
	assertEquals(rows[0].href, "/teams/acting");
	assertEquals(rows[0].image, null, "an empty logo draws the stand-in");
});
