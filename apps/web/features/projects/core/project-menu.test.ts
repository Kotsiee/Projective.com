import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { MenuItem } from "@ui/types/mod.ts";
import {
	projectMenu,
	type ProjectMenuAction,
	projectMenuHref,
	type ProjectMenuSubject,
} from "./project-menu.ts";

const OWNED: ProjectMenuSubject = {
	slug: "prj-abc",
	title: "Rebrand",
	kind: "project",
	status: "active",
	viewerRole: "owner",
};

function menu(
	over: Partial<ProjectMenuSubject> = {},
): { rows: MenuItem[]; ran: ProjectMenuAction[] } {
	const ran: ProjectMenuAction[] = [];
	const rows = projectMenu({ ...OWNED, ...over }, {
		run: (action) => ran.push(action),
		share: () => {},
	});
	return { rows, ran };
}

/** Labels, with `|` where a separator stands. */
function shape(rows: readonly MenuItem[]): string[] {
	return rows.map((row) => row.separator ? "|" : row.label ?? "");
}

test("the Open row unfolds to this tab, a new tab and a new window", () => {
	const open = menu().rows[0];
	assertEquals(open.url, projectMenuHref("prj-abc"));
	assertEquals(shape(open.items ?? []), ["Open", "Open in new tab", "Open in new window"]);
});

test("an owner's live project: open, change, share, end", () => {
	assertEquals(shape(menu().rows), [
		"Open",
		"|",
		"Edit",
		"Duplicate",
		"|",
		"Copy link",
		"Share",
		"|",
		"Cancel project",
		"Archive",
		"Delete",
	]);
});

test("a draft offers Delete alone, because its dialog hands over when something keeps it", () => {
	assertEquals(shape(menu({ status: "draft" }).rows).slice(-2), ["|", "Delete"]);
});

test("a contributor may open and share a project, and change nothing", () => {
	assertEquals(shape(menu({ viewerRole: "freelancer" }).rows), [
		"Open",
		"|",
		"Copy link",
		"Share",
	]);
});

test("a bought service can be cancelled by its client, never edited, copied or deleted", () => {
	assertEquals(shape(menu({ kind: "service", viewerRole: "client" }).rows), [
		"Open",
		"|",
		"Copy link",
		"Share",
		"|",
		"Cancel service",
	]);
});

test("Edit is a link to the project's details, and each write reports its own action", () => {
	const { rows, ran } = menu();
	assertEquals(rows.find((r) => r.key === "edit")?.url, `${projectMenuHref("prj-abc")}/details`);
	for (const key of ["duplicate", "cancel", "archive", "delete"]) {
		const row = rows.find((r) => r.key === key)!;
		row.command?.({ item: row, originalEvent: new Event("click") });
	}
	assertEquals(ran, ["duplicate", "cancel", "archive", "delete"]);
});
