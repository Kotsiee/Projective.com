import { assert, assertEquals } from "@std/assert";
import type { HomeCreateAction, HomeSwitcherEntry } from "@projective/types/home";
import type { MenuItem } from "@ui/types/mod.ts";
import { homeActionModel, switcherModel } from "./home-header-menus.ts";
import { test } from "@projective/testing";

/**
 * The `/home` band's two menus (Decision #680): the acting-as switcher's rows, and the action menu
 * the `···` kebab and a right-click on the band share.
 */

// #region Fixtures
const entry = (
	kind: HomeSwitcherEntry["kind"],
	id: string,
	name: string,
	active = false,
): HomeSwitcherEntry => ({
	kind,
	id,
	name,
	handle: null,
	avatarUrl: null,
	href: `/${kind}/${id}`,
	active,
});

const ENTRIES: HomeSwitcherEntry[] = [
	entry("business", "b-1", "Acme"),
	entry("team", "t-1", "Northloop"),
	entry("personal", "u-1", "Maris Delacroix", true),
];

const CREATE: HomeCreateAction[] = [
	{ key: "project", label: "Create Project", href: "/projects?create=1" },
	{ key: "service", label: "Create Service", href: "/catalogue?create=service" },
	{ key: "team", label: "Create Team", href: "/teams?create=1" },
	{ key: "business", label: "Create Business", href: "/businesses?create=1" },
];

/** The rows' keys, separators as `|`, so an order reads at a glance. */
const keys = (rows: MenuItem[]) => rows.map((r) => (r.separator ? "|" : r.key));
// #endregion

// #region Switcher
test("switcher: the person, then teams, then businesses; then starting one and the wallet", () => {
	const rows = switcherModel({
		entries: ENTRIES,
		createActions: CREATE,
		walletHref: "/wallet?w=personal",
		onSwitch: () => {},
	});
	assertEquals(keys(rows), [
		"personal:u-1",
		"|",
		"team:t-1",
		"|",
		"business:b-1",
		"|",
		"create:team",
		"create:business",
		"wallet",
	]);
	const me = rows[0];
	assertEquals(me.label, "Maris Delacroix (personal)");
	assert(me.active && me.disabled, "the acting principal is marked and not switchable to");
	assertEquals(rows.find((r) => r.key === "wallet")?.url, "/wallet?w=personal");
});

test("switcher: choosing a principal switches to it", () => {
	const chosen: string[] = [];
	const rows = switcherModel({
		entries: ENTRIES,
		createActions: [],
		walletHref: null,
		onSwitch: (e) => chosen.push(e.id),
	});
	rows.find((r) => r.key === "team:t-1")?.command?.({} as never);
	assertEquals(chosen, ["t-1"]);
	assertEquals(keys(rows).at(-1), "business:b-1", "no start rows and no wallet: no trailing group");
});
// #endregion

// #region Actions
test("actions: a seller's starts, then availability and settings", () => {
	const rows = homeActionModel({
		createActions: CREATE,
		proposalHref: "/explore?category=projects",
		availabilityHref: "/@maris#availability",
		settingsHref: "/settings",
		entity: false,
	});
	assertEquals(keys(rows), ["project", "service", "proposal", "|", "availability", "settings"]);
	assertEquals(rows.map((r) => r.label).filter(Boolean), [
		"New project",
		"New service",
		"New proposal",
		"Set availability",
		"Settings",
	]);
	assertEquals(rows.find((r) => r.key === "proposal")?.url, "/explore?category=projects");
	assertEquals(rows.find((r) => r.key === "availability")?.url, "/@maris#availability");
});

test("actions: a team or business has workspace settings and no availability of its own", () => {
	const rows = homeActionModel({
		createActions: [CREATE[0]],
		proposalHref: null,
		availabilityHref: null,
		settingsHref: "/teams/northloop/settings",
		entity: true,
	});
	assertEquals(keys(rows), ["project", "|", "settings"]);
	assertEquals(rows.at(-1)?.label, "Workspace settings");
});

test("actions: with nothing to start, settings alone and no separator", () => {
	const rows = homeActionModel({
		createActions: [],
		proposalHref: null,
		availabilityHref: null,
		settingsHref: "/settings",
		entity: false,
	});
	assertEquals(keys(rows), ["settings"]);
});
// #endregion
