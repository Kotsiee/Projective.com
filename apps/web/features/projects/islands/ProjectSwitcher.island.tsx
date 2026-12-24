import { cloneElement, type JSX } from "preact";
import { useSignal } from "@preact/signals";
import { ShellSheet } from "@web/features/shell/components/ShellSheet.tsx";
import { ChatIcon, FilesIcon } from "../components/channel-glyphs.tsx";
import {
	BusinessIcon,
	CalendarIcon,
	DmIcon,
	HashIcon,
	MembersIcon,
	OverviewIcon,
	PipelineIcon,
	SubmissionsIcon,
	TeamsIcon,
	TimelineIcon,
} from "../components/detail-glyphs.tsx";
import { ChevronIcon } from "../components/glyphs.tsx";
import type { ProjectSwitchGroup, ProjectSwitchKind } from "../core/project-phone-header.ts";

// #region Glyphs
/** A view's glyph, the lane's own, by the view's key. */
const VIEW_GLYPHS: Record<string, JSX.Element> = {
	overview: OverviewIcon,
	discussion: ChatIcon,
	board: PipelineIcon,
	timeline: TimelineIcon,
	calendar: CalendarIcon,
	files: FilesIcon,
	submissions: SubmissionsIcon,
	members: MembersIcon,
};

/** A room's glyph, by the group it is listed under. */
const ROOM_GLYPHS: Record<Exclude<ProjectSwitchKind, "views">, JSX.Element> = {
	stages: HashIcon,
	teams: TeamsIcon,
	business: BusinessIcon,
	dms: DmIcon,
};

/** Copied, never shared: one glyph object drawn in two places is a Preact reuse hazard. */
function glyphOf(kind: ProjectSwitchKind, key: string): JSX.Element {
	return cloneElement(kind === "views" ? VIEW_GLYPHS[key] ?? HashIcon : ROOM_GLYPHS[kind]);
}
// #endregion

/** Props for {@link ProjectSwitcher}. */
export interface ProjectSwitcherProps {
	/** Where the reader is: the view's or the room's name. */
	title: string;
	/** The project's name, under it. */
	project: string;
	/** Everywhere else in the project, as `projectPhoneHeader` lists it. */
	groups: ProjectSwitchGroup[];
}

/**
 * ProjectSwitcher — a project page's title in the phone's top bar (DESIGN_SYSTEM.md §D.3), which opens a
 * sheet of the project's other views and rooms. A phone has no project lane, so this is the lane's top
 * tier and its channel tree in one place.
 */
export default function ProjectSwitcher(
	{ title, project, groups }: ProjectSwitcherProps,
): JSX.Element {
	const open = useSignal(false);
	const waiting = groups.some((group) => group.items.some((item) => item.mark !== null));

	return (
		<>
			<button
				type="button"
				class="shell-phone__switch"
				aria-haspopup="dialog"
				aria-expanded={open.value}
				onClick={() => (open.value = true)}
			>
				<span class="shell-phone__switch-text">
					<span class="shell-phone__title">{title}</span>
					<span class="shell-phone__context">{project}</span>
				</span>
				<span class="ui-visually-hidden">
					{waiting ? "Switch view or room, updates waiting" : "Switch view or room"}
				</span>
				<span class="shell-phone__switch-cue" aria-hidden="true">
					{cloneElement(ChevronIcon)}
					{waiting ? <span class="shell-phone__switch-dot" /> : null}
				</span>
			</button>
			<ShellSheet
				open={open}
				title={project}
				groups={groups.map((group) => ({
					key: `project-${group.kind}`,
					label: group.label,
					rows: group.items.map((item) => ({
						key: item.key,
						label: item.label,
						href: item.href,
						glyph: glyphOf(group.kind, item.key),
						current: item.current,
						mark: item.mark,
					})),
				}))}
			/>
		</>
	);
}
