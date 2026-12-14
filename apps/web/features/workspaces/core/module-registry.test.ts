import { assert, assertEquals } from "@std/assert";
import type { WorkspaceCapability } from "@projective/types/workspace";
import { importWithoutGlyphs, type RegistryApi } from "./registry-import.testing.ts";
import { test } from "@projective/testing";

/**
 * The console's hubs (Decision #306, superseding #228 (C) and #232's primary views), pinned at the
 * registry the lane, the rail and the header band all read. The registry's glyphs import CSS, so it
 * loads through {@link importWithoutGlyphs}.
 */
const { hubOf, hubsForViewer, modulesForViewer, MODULES, NAV_HUBS } = await importWithoutGlyphs<
	RegistryApi
>("./module-registry.tsx");

// #region Fixtures
/** Every capability — the owner's effective set. */
const OWNER: readonly WorkspaceCapability[] = [
	"invite_members",
	"remove_members",
	"manage_roles",
	"edit_profile",
	"manage_settings",
	"bind_seat",
	"manage_projects",
	"publish_listings",
	"purchase",
	"hire",
	"contribute_funds",
	"spend_funds",
	"withdraw_funds",
	"manage_finances",
	"approve_spend",
	"manage_billing",
	"view_analytics",
	"view_audit",
	"archive_entity",
];
/** Everything but `manage_roles`. */
const NO_ROLES = OWNER.filter((c) => c !== "manage_roles");

const keys = (modules: readonly { key: string }[]): string[] => modules.map((m) => m.key);
const hubKeys = (kind: "team" | "business", caps: readonly WorkspaceCapability[]) =>
	hubsForViewer(kind, caps).map((h) => h.hub.key);
// #endregion

test("registry: every module but channels sits in exactly one hub", () => {
	const listed = NAV_HUBS.flatMap((h) => h.modules);
	assertEquals(new Set(listed).size, listed.length, "a module sits in two hubs");
	assertEquals(
		listed.toSorted(),
		keys(MODULES).filter((k) => k !== "channels").toSorted(),
	);
	assertEquals(hubOf("channels"), null);
	assertEquals(hubOf("roles")?.key, "roster");
	assertEquals(hubOf(null), null);
});

test("registry: a team owner's hubs, in lane order", () => {
	assertEquals(hubKeys("team", OWNER), [
		"overview",
		"profile",
		"projects",
		"calendar",
		"files",
		"catalogue",
		"roster",
		"vault",
		"settings",
	]);
	const vault = hubsForViewer("team", OWNER).find((h) => h.hub.key === "vault");
	assertEquals(keys(vault?.modules ?? []), ["finance", "payouts"]);
	assertEquals(vault?.label, "Wallet");
	// Decision #715: the Overview hub is the canvas's three tabs; Profile is its own lane row below it.
	const overview = hubsForViewer("team", OWNER).find((h) => h.hub.key === "overview");
	assertEquals(keys(overview?.modules ?? []), ["overview", "analytics", "activity"]);
	const profile = hubsForViewer("team", OWNER).find((h) => h.hub.key === "profile");
	assertEquals(keys(profile?.modules ?? []), ["profile"]);
	assertEquals(profile?.hub.zone, "operations");
	const settings = hubsForViewer("team", OWNER).find((h) => h.hub.key === "settings");
	assertEquals(keys(settings?.modules ?? []), ["settings"]);
	assertEquals(settings?.label, "Team settings");
});

test("registry: a business owner's hubs, in lane order", () => {
	assertEquals(hubKeys("business", OWNER), [
		"overview",
		"profile",
		"projects",
		"calendar",
		"files",
		"talent",
		"roster",
		"vault",
		"settings",
	]);
	const vault = hubsForViewer("business", OWNER).find((h) => h.hub.key === "vault");
	assertEquals(keys(vault?.modules ?? []), ["finance", "spend", "billing"]);
	assertEquals(vault?.label, "Wallet");
});

test("registry: a hub lists only the modules the viewer may open", () => {
	const roster = hubsForViewer("team", NO_ROLES).find((h) => h.hub.key === "roster");
	assertEquals(keys(roster?.modules ?? []), ["members", "invitations"]);
	for (const kind of ["team", "business"] as const) {
		for (const caps of [OWNER, NO_ROLES, []]) {
			const inHubs = hubsForViewer(kind, caps).flatMap((h) => keys(h.modules));
			assertEquals(
				[...inHubs, "channels"].toSorted(),
				keys(modulesForViewer(kind, caps)).toSorted(),
			);
			for (const hub of hubsForViewer(kind, caps)) assert(hub.modules.length > 0);
		}
	}
});

test("registry: a capability-less member keeps the permissionless hubs", () => {
	for (const kind of ["team", "business"] as const) {
		assertEquals(hubKeys(kind, []), [
			"overview",
			"projects",
			"calendar",
			"files",
			"roster",
		]);
		// The Overview hub keeps its permissionless Activity tab for a member who holds nothing.
		const overview = hubsForViewer(kind, []).find((h) => h.hub.key === "overview");
		assertEquals(keys(overview?.modules ?? []), ["overview", "activity"]);
	}
	assertEquals(keys(modulesForViewer("team", [])).includes("channels"), true);
	assertEquals(keys(modulesForViewer("team", [])).includes("messages"), false);
});
