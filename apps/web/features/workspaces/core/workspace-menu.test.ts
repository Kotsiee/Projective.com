import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { MenuItem } from "@ui/types/mod.ts";
import type { WorkspaceSummary } from "@projective/types/workspace";
import { ROSTER_TABS } from "./roster-model.ts";
import { rosterMenu, workspaceMenu } from "./workspace-menu.ts";

function menu(over: Partial<WorkspaceSummary>): MenuItem[] {
	const summary = {
		id: "w-1",
		kind: "team",
		name: "Northwind",
		handle: "northwind",
		status: "active",
		role: "owner",
		isOwner: true,
		isActing: false,
		...over,
	} as WorkspaceSummary;
	return workspaceMenu(summary, { run: () => {} });
}

/** Labels, with `|` where a separator stands. */
function shape(rows: readonly MenuItem[]): string[] {
	return rows.map((row) => row.separator ? "|" : row.label ?? "");
}

const url = (rows: readonly MenuItem[], key: string) => rows.find((r) => r.key === key)?.url;

test("an owner edits, invites and archives; nothing is deleted", () => {
	const rows = menu({});
	assertEquals(shape(rows), [
		"Open",
		"|",
		"Edit details",
		"Invite members",
		"Copy link",
		"|",
		"Act as this team",
		"Public profile",
		"Open the vault",
		"|",
		"Archive",
	]);
	assertEquals(url(rows, "edit"), "/teams/northwind/settings?view=general");
	assertEquals(url(rows, "members"), "/teams/northwind/members?invite=1");
});

test("a member sees who is in it and may leave, through the members page's own confirmation", () => {
	const rows = menu({ role: "member", isOwner: false });
	const labels = shape(rows);
	assertEquals(labels.includes("Edit details"), false);
	assertEquals(labels.includes("View members"), true);
	assertEquals(labels.at(-1), "Leave team");
	assertEquals(url(rows, "leave"), "/teams/northwind/members?leave=1");
});

test("a business's members row manages them", () => {
	const rows = menu({ kind: "business", role: "admin", isOwner: false });
	assertEquals(shape(rows).includes("Manage members"), true);
	assertEquals(url(rows, "members"), "/businesses/northwind/members");
});

test("an archived team can be restored, and not edited or acted as", () => {
	const rows = menu({ status: "archived" });
	assertEquals(shape(rows).includes("Edit details"), false);
	assertEquals(rows.find((r) => r.key === "act")?.disabled, true);
	assertEquals(shape(rows).at(-1), "Restore");
});

test("the roster's empty area says why another cannot be made, and drops sort with nothing to sort", () => {
	const input = {
		kind: "team" as const,
		createBlocked: "Your plan includes one team.",
		create: () => {},
		tab: "owned" as const,
		onTab: () => {},
		lane: [],
	};
	const bare = rosterMenu(input);
	assertEquals(shape(bare), ["New team", "View invitations"]);
	assertEquals(bare[0].disabledReason, "Your plan includes one team.");

	const full = rosterMenu({
		...input,
		sort: { by: "role", dir: "desc", onSort: () => {}, onDirection: () => {} },
		tabs: ROSTER_TABS,
	});
	assertEquals(shape(full), ["New team", "View invitations", "|", "Sort by", "Filter"]);
	const ticked = (label: string) =>
		full.find((r) => r.label === label)!.items!.filter((r) => r.checked).map((r) => r.key);
	assertEquals(ticked("Sort by"), ["role", "desc"]);
	assertEquals(ticked("Filter"), ["owned"]);
});
