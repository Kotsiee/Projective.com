import type { HomeCreateAction, HomeSwitcherEntry } from "@projective/types/home";
import type { MenuItem } from "@ui/types/mod.ts";
import type { IconName } from "@ui/icons/core/paths.tsx";

/**
 * home-header-menus — the rows of the `/home` band's two menus (Decision #680): the acting-as
 * switcher's, and the action menu the `···` kebab and a right-click on the band share. Pure, so the
 * rows are unit-tested without a DOM; `HomeHeaderActions` renders them.
 */

// #region Vocabulary
export const KIND_ICON: Readonly<Record<HomeSwitcherEntry["kind"], IconName>> = {
	personal: "user",
	team: "members",
	business: "building",
	enterprise: "building",
};

export const KIND_LABEL: Readonly<Record<HomeSwitcherEntry["kind"], string>> = {
	personal: "Personal",
	team: "Team",
	business: "Business",
	enterprise: "Enterprise",
};

/** The roster's order: the person, then teams, then the buyer entities. */
const KIND_ORDER: readonly (readonly HomeSwitcherEntry["kind"][])[] = [
	["personal"],
	["team"],
	["business", "enterprise"],
];

const CREATE_LABEL: Readonly<Record<HomeCreateAction["key"], string>> = {
	project: "New project",
	service: "New service",
	product: "New product",
	team: "New team",
	business: "New business",
};

const CREATE_ICON: Readonly<Record<HomeCreateAction["key"], IconName>> = {
	project: "projects",
	service: "service",
	product: "box",
	team: "members",
	business: "building",
};
// #endregion

// #region Menus
/** The switcher's rows: each principal grouped by kind, then starting one, then the wallet. */
export function switcherModel(input: {
	entries: readonly HomeSwitcherEntry[];
	createActions: readonly HomeCreateAction[];
	walletHref: string | null;
	onSwitch: (entry: HomeSwitcherEntry) => void;
}): MenuItem[] {
	const groups = KIND_ORDER
		.map((kinds) => input.entries.filter((e) => kinds.includes(e.kind)))
		.filter((group) => group.length > 0)
		.map((group) =>
			group.map((entry): MenuItem => ({
				key: `${entry.kind}:${entry.id}`,
				label: entry.kind === "personal" ? `${entry.name} (personal)` : entry.name,
				image: entry.avatarUrl,
				hint: KIND_LABEL[entry.kind],
				active: entry.active,
				disabled: entry.active,
				command: () => input.onSwitch(entry),
			}))
		);
	const start = input.createActions
		.filter((a) => a.key === "team" || a.key === "business")
		.map((a): MenuItem => ({
			key: `create:${a.key}`,
			label: CREATE_LABEL[a.key],
			icon: "plus",
			url: a.href,
		}));
	const tail: MenuItem[] = [
		...start,
		...(input.walletHref
			? [{ key: "wallet", label: "Open wallet", icon: "wallet", url: input.walletHref }]
			: []),
	];
	const rows: MenuItem[] = [];
	for (const group of [...groups, tail]) {
		if (group.length === 0) continue;
		if (rows.length > 0) rows.push({ separator: true, key: `sep-${rows.length}` });
		rows.push(...group);
	}
	return rows;
}

/** The kebab's and the right-click's rows: what to start here, then the home's own settings. */
export function homeActionModel(input: {
	createActions: readonly HomeCreateAction[];
	proposalHref: string | null;
	availabilityHref: string | null;
	settingsHref: string;
	entity: boolean;
}): MenuItem[] {
	const create = (key: HomeCreateAction["key"]): MenuItem[] => {
		const action = input.createActions.find((a) => a.key === key);
		return action
			? [{ key, label: CREATE_LABEL[key], icon: CREATE_ICON[key], url: action.href }]
			: [];
	};
	const starts: MenuItem[] = [
		...create("project"),
		...create("service"),
		...create("product"),
		...(input.proposalHref
			? [{ key: "proposal", label: "New proposal", icon: "send", url: input.proposalHref }]
			: []),
	];
	const settings: MenuItem[] = [
		...(input.availabilityHref
			? [{
				key: "availability",
				label: "Set availability",
				icon: "clock",
				url: input.availabilityHref,
			}]
			: []),
		{
			key: "settings",
			label: input.entity ? "Workspace settings" : "Settings",
			icon: "settings",
			url: input.settingsHref,
		},
	];
	return starts.length > 0 ? [...starts, { separator: true, key: "sep" }, ...settings] : settings;
}
// #endregion
