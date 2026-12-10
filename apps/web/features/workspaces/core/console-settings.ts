import {
	canOpenBilling,
	canOpenVerification,
	type WorkspaceCapability,
	type WorkspaceDetail,
	workspaceHref,
	type WorkspaceKind,
} from "@projective/types/workspace";
import { MEMBERS_REQUESTS } from "./sub-views.ts";

/**
 * console-settings — the sections of a team's or a business's Settings (Decision #713): which exist,
 * who may open each, and how a `?view=` value resolves to one.
 *
 * Settings is one console module (`/teams/:h/settings`, `/businesses/:h/settings`) whose sections are
 * addressed by `?view=`: the bare URL is the hub (Needs your attention · All settings), and each other
 * value a leaf drawn beside the in-canvas tree. A section the viewer may not open is not offered, and
 * its address reads as the hub — never a page of controls that would be refused.
 *
 * Verification is a section here since Decision #713 (it was its own module); its old address
 * `/verification` answers with a 308 to `?view=verification`.
 *
 * Pure: no signals, no DOM and no glyphs, so the module registry, the route resolver and `deno test`
 * all load it.
 */

// #region Vocabulary
/** Every section key. `overview` is the hub, the bare module URL. */
export type ConsoleSettingsSection =
	| "overview"
	| "general"
	| "access"
	| "verification"
	| "billing"
	| "lifecycle";

/** The hub's key: the section the bare `/settings` address shows. */
export const SETTINGS_HUB: ConsoleSettingsSection = "overview";

/** One section as the tree and the hub's directory list it. */
export interface ConsoleSettingsSectionInfo {
	key: ConsoleSettingsSection;
	/** The tree row's and the directory card's title. */
	label: string;
	/** One line under the card's title: what the section is for. */
	description: string;
	/** Whether a viewer holding `caps` on an entity of `kind` may open it. */
	allows: (kind: WorkspaceKind, caps: readonly WorkspaceCapability[]) => boolean;
}
// #endregion

// #region The sections
const holds = (caps: readonly WorkspaceCapability[], ...any: WorkspaceCapability[]): boolean =>
	any.some((c) => caps.includes(c));

/**
 * The leaf sections, in tree order. Notifications & Channels is not here: an entity has no stored
 * channel defaults or digest rules yet, and a section of controls that save nothing would be a dead
 * surface (owner ruling R3 of Decision #713).
 */
export const SETTINGS_SECTIONS: readonly ConsoleSettingsSectionInfo[] = [
	{
		key: "general",
		label: "General & identity",
		description: "The display name, the handle and who can find the page.",
		allows: (_kind, caps) => holds(caps, "manage_settings", "edit_profile"),
	},
	{
		key: "access",
		label: "Members & access",
		description: "Roles, invitation links and requests to join.",
		allows: (_kind, caps) => holds(caps, "manage_roles"),
	},
	{
		key: "verification",
		label: "Verification & payouts",
		description: "The checks that unlock withdrawals and pooled spending.",
		allows: (kind, caps) => canOpenVerification(kind, caps),
	},
	{
		key: "billing",
		label: "Billing & plan",
		description: "The plan, its seats and how the entity is invoiced.",
		allows: (kind, caps) =>
			kind === "business" ? canOpenBilling(kind, caps) : holds(caps, "manage_settings"),
	},
	{
		key: "lifecycle",
		label: "Lifecycle",
		description: "Publishing, archiving and restoring.",
		allows: (_kind, caps) => holds(caps, "manage_settings", "archive_entity"),
	},
];
// #endregion

// #region Resolution
/** The leaf sections a viewer may open, in tree order. */
export function settingsSectionsFor(
	kind: WorkspaceKind,
	caps: readonly WorkspaceCapability[],
): ConsoleSettingsSectionInfo[] {
	return SETTINGS_SECTIONS.filter((s) => s.allows(kind, caps));
}

/** Whether a viewer may open Settings at all: one leaf section is enough. The module's gate. */
export function canOpenConsoleSettings(
	kind: WorkspaceKind,
	caps: readonly WorkspaceCapability[],
): boolean {
	return settingsSectionsFor(kind, caps).length > 0;
}

/**
 * A raw `?view=` coerced to a section the viewer may open: the value itself when offered, otherwise
 * the hub. The hub is the bare URL, so it resolves to `null` as a module without a sub-view does.
 */
export function resolveSettingsSection(
	kind: WorkspaceKind,
	caps: readonly WorkspaceCapability[],
	raw: string | null,
): ConsoleSettingsSection | null {
	const hit = settingsSectionsFor(kind, caps).find((s) => s.key === raw);
	return hit ? hit.key : null;
}

/** The address of a section: the bare module URL for the hub, else `?view=<key>`. */
export function settingsSectionSearch(section: ConsoleSettingsSection | null): string {
	return section && section !== SETTINGS_HUB ? `?view=${section}` : "";
}

/** A section's full address in one entity's console. */
export function settingsSectionHref(
	kind: WorkspaceKind,
	handle: string,
	section: ConsoleSettingsSection | null,
): string {
	return `${workspaceHref(kind, handle, "settings")}${settingsSectionSearch(section)}`;
}

/** Whether a section answers the rail's search: every word is in its title or what it is for. */
export function sectionMatches(
	row: { label: string; description: string },
	query: string,
): boolean {
	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const text = `${row.label} ${row.description}`.toLowerCase();
	return words.every((w) => text.includes(w));
}
// #endregion

// #region The hub's attention list
/** How loud an attention item is — the `/settings` hub's own scale. */
export type SettingsAttentionTone = "danger" | "warning" | "info";

/** One thing that needs the viewer, with its one action. */
export interface SettingsAttentionItem {
	key: string;
	tone: SettingsAttentionTone;
	title: string;
	detail: string;
	/** The verb on the item's one action. */
	action: string;
	href: string;
}

const TONE_RANK: Readonly<Record<SettingsAttentionTone, number>> = {
	danger: 0,
	warning: 1,
	info: 2,
};

/**
 * "Needs your attention" on the Settings hub (Decision #713): what stands between the entity and
 * earning, paying or being found — each item only for a viewer who may open the section that settles
 * it, the most urgent first. Unfinished verification (a warning; in review, information), a draft not
 * yet published, requests to join, and a team whose seats are all taken.
 */
export function settingsAttention(
	detail: Pick<
		WorkspaceDetail,
		| "kind"
		| "handle"
		| "name"
		| "status"
		| "verification"
		| "verificationPrompt"
		| "joinRequests"
		| "seats"
		| "viewerCapabilities"
	>,
): SettingsAttentionItem[] {
	const { kind, handle, viewerCapabilities: caps } = detail;
	const may = new Set(settingsSectionsFor(kind, caps).map((s) => s.key));
	const href = (section: ConsoleSettingsSection) => settingsSectionHref(kind, handle, section);
	const items: SettingsAttentionItem[] = [];

	if (may.has("verification") && detail.verification === "unverified") {
		items.push({
			key: "verification",
			tone: "warning",
			title: kind === "team"
				? "The owner's identity check isn't finished"
				: "Verification isn't finished",
			detail: detail.verificationPrompt ??
				(kind === "team"
					? "Until it is, the team can't withdraw what it earns."
					: "Until it is, the business can't fund work from its pooled wallet."),
			action: "Finish verification",
			href: href("verification"),
		});
	} else if (may.has("verification") && detail.verification === "pending") {
		items.push({
			key: "verification",
			tone: "info",
			title: "Verification is in review",
			detail: "Nothing to do until the reviewers answer.",
			action: "See verification",
			href: href("verification"),
		});
	}

	if (may.has("lifecycle") && detail.status === "draft" && caps.includes("manage_settings")) {
		items.push({
			key: "publish",
			tone: "info",
			title: `${detail.name} is a draft`,
			detail: "Publish it so it can be found and take part in projects.",
			action: "Review publishing",
			href: href("lifecycle"),
		});
	}

	const requests = detail.joinRequests.length;
	if (requests > 0 && caps.includes("invite_members")) {
		items.push({
			key: "requests",
			tone: "info",
			title: requests === 1 ? "1 request to join" : `${requests} requests to join`,
			detail: "Someone asked to join through the invitation link.",
			action: "Answer",
			href: `${workspaceHref(kind, handle, "members")}?view=${MEMBERS_REQUESTS}`,
		});
	}

	const seats = detail.seats;
	if (
		may.has("billing") && kind === "team" && seats && seats.limit !== null &&
		seats.used >= seats.limit
	) {
		items.push({
			key: "seats",
			tone: "warning",
			title: "Every seat is taken",
			detail:
				`${seats.used} of ${seats.limit} seats are in use; another member needs a larger plan.`,
			action: "See the plan",
			href: href("billing"),
		});
	}

	return items.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone]);
}
// #endregion
