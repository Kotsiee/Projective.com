/**
 * A project page's phone header and the switcher under its title (DESIGN_SYSTEM.md §D.3): the same views
 * and rooms the desktop lane lists, one level back at a time, and no bottom bar under a composer.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { test } from "@projective/testing";
import { conditionalChannelGroups, QUIET_NAV_ACTIVITY } from "@projective/types/projects";
import { allProjects } from "@server/services/projects/fixtures.ts";
import { findProjectDetail } from "@server/services/projects/detail-fixtures.ts";
import { projectViewLinks } from "../components/detail-glyphs.tsx";
import { missingProjectPhoneHeader, projectPhoneHeader } from "./project-phone-header.ts";

const BOTH_GROUPS = "prj-eangynf67d";

function at(slug: string, rest = "") {
	const detail = findProjectDetail(slug);
	assert(detail, `fixture ${slug} no longer resolves`);
	return projectPhoneHeader(detail, QUIET_NAV_ACTIVITY, slug, `/projects/${slug}${rest}`);
}

const current = (page: ReturnType<typeof at>) =>
	page.groups.flatMap((g) => g.items).filter((i) => i.current === "page").map((i) => i.label);

test("project phone header: the switcher lists the lane's views and rooms, whatever the project", () => {
	for (const row of allProjects()) {
		const detail = findProjectDetail(row.slug);
		assert(detail);
		const { groups } = at(row.slug);
		const of = (kind: string) => groups.find((g) => g.kind === kind)?.items ?? [];
		assertEquals(
			of("views").map((i) => i.key),
			projectViewLinks(detail, QUIET_NAV_ACTIVITY, "none").map((l) => l.key),
			row.slug,
		);
		const rooms = conditionalChannelGroups(detail.channels);
		assertEquals(of("dms").map((i) => i.key), rooms.dms.map((d) => d.chatId), row.slug);
		assertEquals(
			of("teams").map((i) => i.key),
			rooms.teams.flatMap((team) => team.channels.map((c) => c.id)),
			row.slug,
		);
		assertFalse(groups.some((g) => g.items.length === 0), `${row.slug}: an empty group is drawn`);
	}
});

test("project phone header: a view is named, marked current, and steps back to the Overview", () => {
	const files = at(BOTH_GROUPS, "/files");
	assertEquals(files.header.mode, "drill");
	assertEquals(files.header.title, "Files");
	assertEquals(files.header.context, findProjectDetail(BOTH_GROUPS)?.title);
	assertEquals(files.header.back?.href, `/projects/${BOTH_GROUPS}`);
	assert(files.header.bottomBar);
	assertEquals(current(files), ["Files"]);
});

test("project phone header: the Overview steps back to the list of projects", () => {
	const root = at(BOTH_GROUPS);
	assertEquals(root.header.title, "Overview");
	assertEquals(root.header.back?.href, "/projects");
});

test("project phone header: only a room's Chat gives up the bottom bar", () => {
	const detail = findProjectDetail(BOTH_GROUPS);
	assert(detail);
	const stage = detail.channels.stages[0];
	for (const room of ["discussion", stage.slug]) {
		assertFalse(at(BOTH_GROUPS, `/${room}`).header.bottomBar, room);
		assert(at(BOTH_GROUPS, `/${room}/files`).header.bottomBar, `${room}/files`);
	}
	assertEquals(at(BOTH_GROUPS, "/discussion").header.title, "Discussion");
	assertEquals(at(BOTH_GROUPS, `/${stage.slug}`).header.title, stage.name);
	assertEquals(at(BOTH_GROUPS, `/${stage.slug}`).header.back?.href, `/projects/${BOTH_GROUPS}`);
});

test("project phone header: a project that could not be read still has a way out", () => {
	const missing = missingProjectPhoneHeader();
	assertEquals(missing.back?.href, "/projects");
	assert(missing.bottomBar);
});
