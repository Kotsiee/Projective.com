import {
	conditionalChannelGroups,
	dmChannelLabel,
	isDiscussionRef,
	isStagedArchetype,
	STAGE_ITEM_LABEL,
} from "@projective/types/projects";
import { drillPhoneHeader, type PhoneHeader } from "@web/features/shell/core/phone-header.ts";
import {
	projectNavArchetype,
	projectViewLinks,
	viewLinkCurrent,
} from "../components/detail-glyphs.tsx";
import type { ProjectDetail, ProjectNavActivity } from "../types/projects-types.ts";
import { activeTabOf, resolveChannelMeta } from "./channel-view.ts";
import { channelHref } from "./chat-context.ts";
import type { SessionKind } from "./session-model.ts";

/**
 * project-phone-header — the phone header of a project page, and the switcher its title opens
 * (DESIGN_SYSTEM.md §D.3). A phone has no project lane, so the switcher is how a reader moves between
 * the project's views and rooms: it is built from the lane's own link set (`projectViewLinks`) and
 * room rules (`conditionalChannelGroups`), so the two never list different places.
 *
 * Pure: the layout reads the project and passes it in.
 */

// #region Model
/** One place in the project the switcher offers. */
export interface ProjectSwitchItem {
	/** Stable key; a view's is its {@link projectViewLinks} key, which names its glyph. */
	key: string;
	label: string;
	href: string;
	/** `page` where the reader is, `true` on the place their page sits beneath, else `null`. */
	current: "page" | "true" | null;
	/** What waits there, for the dot's accessible phrase; `null` draws no dot. */
	mark: string | null;
}

/** What a group's rows are, which decides the glyph of a room row. */
export type ProjectSwitchKind = "views" | "stages" | "teams" | "business" | "dms";

/** One titled group of the switcher. */
export interface ProjectSwitchGroup {
	kind: ProjectSwitchKind;
	label: string;
	items: ProjectSwitchItem[];
}

/** A project page's phone header with its switcher. */
export interface ProjectPhoneHeader {
	header: PhoneHeader;
	groups: ProjectSwitchGroup[];
}
// #endregion

// #region Rooms
const UNREAD = "unread messages";

/** The project's rooms beyond its Discussion, grouped as the lane groups them. */
function roomGroups(
	detail: ProjectDetail,
	slug: string,
	ref: string | null,
	sessionKind: SessionKind,
): ProjectSwitchGroup[] {
	const room = (key: string, label: string, unread: boolean): ProjectSwitchItem => ({
		key,
		label,
		href: channelHref(slug, key),
		current: ref === key ? "page" : null,
		mark: unread && ref !== key ? UNREAD : null,
	});
	const { teams, business, dms } = conditionalChannelGroups(detail.channels);
	const item = STAGE_ITEM_LABEL[detail.format];
	const groups: ProjectSwitchGroup[] = [
		{
			kind: "stages",
			label: `${item.charAt(0).toUpperCase()}${item.slice(1)}s`,
			// A Task's one stage is its Discussion, and a session's sittings are its Calendar.
			items: isStagedArchetype(projectNavArchetype(detail, sessionKind))
				? detail.channels.stages.map((s) => room(s.slug, s.name, s.channel.unread))
				: [],
		},
		{
			kind: "teams",
			label: "Teams",
			items: teams.flatMap((team) =>
				team.channels.map((c) =>
					room(
						c.id,
						team.channels.length > 1 ? `${team.teamName} · ${c.name}` : team.teamName,
						c.unread,
					)
				)
			),
		},
		{
			kind: "business",
			label: "Business",
			items: business.map((c) => room(c.id, c.name, c.unread)),
		},
		{
			kind: "dms",
			label: "Private messages",
			items: dms.map((dm) => room(dm.chatId, dmChannelLabel(dm), dm.unread)),
		},
	];
	return groups.filter((group) => group.items.length > 0);
}
// #endregion

// #region Header
/** Pages of a project that are neither a view nor a room, and what they are called. */
const OTHER_PAGES: Readonly<Record<string, string>> = {
	details: "Details",
	preview: "Preview",
	questions: "Questions",
};

/**
 * The phone header for a page of `detail`. `slug` is the address the request used, so every link keeps
 * it.
 *
 * Back from a view or a room is the project's Overview, and from the Overview the list of projects: one
 * level at a time, wherever the reader came from. A project whose root forwards elsewhere (an owner's
 * draft) has no Overview to go back to, so its pages lead to the list.
 */
export function projectPhoneHeader(
	detail: ProjectDetail,
	activity: ProjectNavActivity,
	slug: string,
	path: string,
	sessionKind: SessionKind = "none",
): ProjectPhoneHeader {
	const base = `/projects/${encodeURIComponent(slug)}`;
	const seg = path.split("/").filter(Boolean)[2] ?? "";
	const room = seg ? resolveChannelMeta(detail, seg) : null;

	const views = projectViewLinks(detail, activity, sessionKind).map((link): ProjectSwitchItem => {
		const current = viewLinkCurrent(path, base, link);
		return {
			key: link.key,
			label: link.label,
			href: link.seg ? `${base}/${link.seg}` : base,
			current,
			// Arriving is what clears a mark, so the page being opened carries none (the lane's rule).
			mark: current === null ? link.status?.label ?? null : null,
		};
	});
	const here = views.find((view) => view.current !== null);
	const title = isDiscussionRef(seg)
		? "Discussion"
		: room?.title ?? here?.label ?? OTHER_PAGES[seg] ?? "Project";

	const hasOverview = views.some((view) => view.key === "overview");
	const up = seg !== "" && hasOverview;
	return {
		header: drillPhoneHeader({
			title,
			context: detail.title,
			back: up
				? { href: base, label: "Back to the project overview" }
				: { href: "/projects", label: "Back to projects" },
			// A room's Chat has the composer at the foot of the screen; its other tabs do not.
			bottomBar: !(room && activeTabOf(path, `${base}/${seg}`) === "chat"),
		}),
		groups: [
			{ kind: "views", label: "Views", items: views },
			...roomGroups(detail, slug, room ? seg : null, sessionKind),
		],
	};
}

/** The phone header of a project that could not be read: the way out, and nothing to switch to. */
export function missingProjectPhoneHeader(): PhoneHeader {
	return drillPhoneHeader({
		title: "Project",
		back: { href: "/projects", label: "Back to projects" },
	});
}
// #endregion
