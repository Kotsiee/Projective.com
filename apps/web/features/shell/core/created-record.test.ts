import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { HOME_BODY_PARTIAL } from "@features/home/core/home-nav.ts";
import { announceCreated, onCreated } from "./create-bridge.ts";
import {
	CONSOLE_HOME_PARTIAL,
	CONSOLE_PROJECTS_PARTIAL,
	createdPartials,
	PROJECTS_INDEX_PARTIAL,
} from "./created-partials.ts";
import { CREATED_TOAST_LIFE_MS, type CreatedRecord, createdToast } from "./created-record.ts";

const project: CreatedRecord = {
	entity: "project",
	slug: "prj-a1b2",
	title: "Brand refresh",
	businessId: null,
	invitation: null,
};

// #region Toast
test("the toast names what was created and links to it", () => {
	assertEquals(createdToast(project, "/projects/prj-a1b2"), {
		severity: "success",
		summary: "Project created",
		detail: "“Brand refresh” is saved as a draft.",
		action: { label: "Open project", href: "/projects/prj-a1b2" },
		life: CREATED_TOAST_LIFE_MS,
	});
});

test("each entity is called what the reader made", () => {
	const listing = { entity: "listing", slug: "svc-a1b2", title: "Logo", team: null } as const;
	const cases: Array<[CreatedRecord, string, string, string]> = [
		[
			{ ...listing, kind: "service" },
			"Service created",
			"Open service",
			"“Logo” is a draft in your catalogue.",
		],
		[
			{ ...listing, kind: "product", team: { handle: "lunar", name: "Lunar Studio" } },
			"Product created",
			"Open product",
			"“Logo” is a draft in Lunar Studio's catalogue.",
		],
		[
			{ entity: "team", handle: "lunar", name: "Lunar Studio" },
			"Team created",
			"Open team",
			"Lunar Studio is a draft until you publish it.",
		],
		[
			{ entity: "business", handle: "atlas", name: "Atlas" },
			"Business created",
			"Open business",
			"Atlas is a draft until you publish it.",
		],
	];
	for (const [record, summary, label, detail] of cases) {
		const toast = createdToast(record, "/somewhere");
		assertEquals([toast.summary, toast.action?.label, toast.detail], [summary, label, detail]);
	}
});

test("an invitation that went out with the project is said in the server's words", () => {
	const toast = createdToast({ ...project, invitation: "Invitation sent to Mara." }, "/p");
	assertEquals(toast.detail, "“Brand refresh” is saved as a draft. Invitation sent to Mara.");
});
// #endregion

// #region Announcement
test("everything listening on the page hears a create until it stops listening", () => {
	const heard: CreatedRecord[] = [];
	const stop = onCreated((record) => heard.push(record));
	announceCreated(project);
	stop();
	announceCreated(project);
	assertEquals(heard, [project]);
});

test("the server-drawn lists that show a project are swapped; other creates touch the home alone", () => {
	const homes = [HOME_BODY_PARTIAL, CONSOLE_HOME_PARTIAL];
	assertEquals(createdPartials("project"), [
		...homes,
		PROJECTS_INDEX_PARTIAL,
		CONSOLE_PROJECTS_PARTIAL,
	]);
	for (const entity of ["listing", "team", "business"] as const) {
		assertEquals(createdPartials(entity), homes);
	}
	assert(new Set(createdPartials("project")).size === 4, "partial names are unique on a page");
});
// #endregion
