import type { JSX, VNode } from "preact";
import type { Signal } from "@preact/signals";
import { Icon, type IconName } from "@projective/ui/icons";
import { Button } from "@projective/ui/fields";
import {
	LaneEmpty,
	LaneRow,
	type MiddleLanePrimaryAction,
	type MiddleLaneTabs,
} from "@projective/ui/navigation";
import { LaneRowMenu } from "@web/components/LaneRowMenu.tsx";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import { projectMenu, type ProjectMenuActions, projectMenuHref } from "../core/project-menu.ts";
import {
	PROJECT_TYPE_LABEL,
	type ProjectSummary,
	ProjectTypeChoice,
	type ProjectView,
} from "../types/projects-types.ts";

/**
 * What the `/projects` lane hands the shared `MiddleLane` (Decisions #782, #785): its two tabs, the
 * create that belongs to each, the closed lane's entries and the words for an empty feed.
 */

// #region Tabs
/**
 * Projects (work the reader commissions or contributes to) and Services (engagements they deliver to
 * clients), for an account that can offer services; everyone else has one kind of work and no tabs.
 */
export function projectTabs(
	view: ProjectView,
	onSelect: (view: ProjectView) => void,
): MiddleLaneTabs<ProjectView> {
	return {
		label: "Projects and services",
		activeKey: view,
		onSelect,
		items: [
			{
				key: "projects",
				label: "Projects",
				shortLabel: "Projects",
				icon: <Icon name="projects" />,
			},
			{
				key: "engagements",
				label: "Services",
				shortLabel: "Services",
				icon: <Icon name="service" />,
			},
		],
	};
}
// #endregion

// #region Create
/** The glyph each project type leads with. */
const TYPE_ICON: Record<ProjectTypeChoice, IconName> = {
	task: "ticket",
	one_off: "submission",
	pipeline: "stages",
};

/** The catalogue's new-service form: a service is authored as a listing, never here. */
const NEW_SERVICE_HREF = "/catalogue?create=service";

/**
 * The footer's create, which follows the tab. New project opens a menu of the three types a client can
 * commission; each opens the same create form with that type chosen. New service leaves for the
 * catalogue, because a service reaches this feed only once a client has bought it.
 */
export function projectCreate(
	view: ProjectView,
	open: Signal<boolean>,
	onPick: (kind: ProjectTypeChoice) => void,
): MiddleLanePrimaryAction {
	if (view === "engagements") {
		return { label: "New service", shortLabel: "New", href: NEW_SERVICE_HREF };
	}
	return {
		label: "New project",
		shortLabel: "New",
		menu: {
			open,
			items: ProjectTypeChoice.options.map((kind) => ({
				key: kind,
				label: PROJECT_TYPE_LABEL[kind],
				icon: <Icon name={TYPE_ICON[kind]} size="md" />,
				onSelect: () => onPick(kind),
			})),
		},
	};
}
// #endregion

// #region Closed lane
/** The face of a project on the closed lane (px), inside the lane's 36px target. */
const RAIL_FACE_PX = 28;

/** Props for {@link ProjectRailRow}. */
export interface ProjectRailRowProps {
	item: ProjectSummary;
	/** Whether this is the engagement open in the page. */
	active: boolean;
	/** The same actions its card runs, on right-click. */
	actions: ProjectMenuActions;
}

/** One engagement on the closed lane: its counterparty's face, named by a tooltip. */
export function ProjectRailRow({ item, active, actions }: ProjectRailRowProps): JSX.Element {
	const face = item.counterparty ?? item.owner;
	return (
		<LaneRowMenu label={item.title} model={() => projectMenu(item, actions)}>
			<LaneRow
				label={item.title}
				subtitle={face.name}
				leading={
					<UserAvatar image={face.avatar} label={face.name} size={RAIL_FACE_PX} shape="circle" />
				}
				dot={item.unread}
				hint={item.unread ? "Unread updates" : undefined}
				href={projectMenuHref(item.slug)}
				current={active}
			/>
		</LaneRowMenu>
	);
}
// #endregion

// #region Empty feed
/** Props for {@link ProjectsEmpty}. */
export interface ProjectsEmptyProps {
	view: ProjectView;
	/** The list is held to requests waiting on the reader. */
	requests: boolean;
	/** A search or a filter is on. */
	narrowed: boolean;
	onClear: () => void;
}

/** Nothing to list, in words that say why, with the way out where there is one. */
export function ProjectsEmpty(
	{ view, requests, narrowed, onClear }: ProjectsEmptyProps,
): JSX.Element {
	const services = view === "engagements";
	if (requests) {
		return (
			<LaneEmpty
				icon={<Icon name="inbox" />}
				title="Nothing waiting"
				note="Client invites and service requests wait here for your answer."
				actions={quietAction("Show everything", onClear)}
			/>
		);
	}
	if (narrowed) {
		return (
			<LaneEmpty
				icon={<Icon name="search" />}
				title={services ? "No services match" : "No projects match"}
				note="Nothing matches the search and filters you have set."
				actions={quietAction("Clear filters", onClear)}
			/>
		);
	}
	// The lane lists the active workspace, while the index beside it lists every one, so the note says so.
	return (
		<LaneEmpty
			icon={<Icon name={services ? "service" : "projects"} />}
			title="Nothing here yet"
			note={services
				? "Services you deliver in this workspace appear here."
				: "Your projects in this workspace appear here."}
		/>
	);
}

/** Props for {@link ProjectsFailure}. */
export interface ProjectsFailureProps {
	/** Why the feed could not be read, in the server's words. */
	message: string;
	loading: boolean;
	onRetry: () => void;
}

/**
 * The feed could not be read (a lapsed session, an unreachable database): the reason and a retry, never
 * the empty state, which would claim the reader has no projects (PRD-B1).
 */
export function ProjectsFailure(
	{ message, loading, onRetry }: ProjectsFailureProps,
): JSX.Element {
	return (
		<div class="proj-lane__failure" role="alert">
			<LaneEmpty
				icon={<Icon name="refresh" />}
				title="Projects didn't load"
				note={message}
				actions={quietAction("Try again", onRetry, loading)}
			/>
		</div>
	);
}

function quietAction(label: string, onClick: () => void, loading = false): VNode {
	return (
		<Button
			size="sm"
			variant="outlined"
			severity="secondary"
			label={label}
			loading={loading}
			onClick={onClick}
		/>
	);
}
// #endregion
