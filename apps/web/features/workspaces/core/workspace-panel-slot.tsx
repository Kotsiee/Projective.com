import type { ComponentChildren } from "preact";
import type { ReadActor } from "@server/services/read-actor.ts";
import type { ContextPanelDockOptions } from "@web/features/shell/core/context-panel-state.ts";
import FilesInspector from "@features/files/islands/FilesInspector.island.tsx";
import CalendarPanel from "@features/calendar/islands/CalendarPanel.island.tsx";
import { EVENT_PARAM, invitationsFiltered } from "@features/calendar/core/event-deep-link.ts";
import { channelDetailsInfo, ChannelDetailsPanel } from "../components/ChannelDetails.tsx";
import MemberInspector from "../islands/MemberInspector.island.tsx";
import ProjectPeek from "../islands/ProjectPeek.island.tsx";
import { MEMBER_PARAM } from "./member-inspector-model.ts";
import { projectOfSearch } from "./entity-projects-model.ts";
import { channelTabOfPath } from "./channel-model.ts";
import {
	resolveEntityCalendar,
	resolveEntityProjects,
	resolveWorkspaceConsole,
} from "./workspace-ssr.ts";
import { entityAgendaPage, entityCalendarScope } from "./calendar-module-model.ts";
import {
	activeModuleOf,
	channelSlugOfPath,
	kindFromPath,
	workspaceHandleOf,
} from "./workspace-model.ts";

/**
 * workspace-panel-slot — the middle-nav frame's right PANEL inside a workspace console (Decision #308):
 * an entity channel's {@link ChannelDetailsPanel} on its Chat view, else `null` — the twin of the
 * project `channelPanelFor`. Only Chat docks that one: the header's Details control keeps its slide-over
 * drawer on Files, whose own panel is the file inspector. Docks from 1280px (`MiddleNavPanel`); below
 * that the header's drawer presents the same body.
 *
 * The detail comes from `workspace-ssr`'s request memo, so the panel, the lane and the header band are
 * one read. Server-only; never imported by an island.
 */
export async function workspaceChannelPanelFor(
	url: URL,
	actor: ReadActor,
): Promise<ComponentChildren> {
	const kind = kindFromPath(url.pathname);
	const handle = kind ? workspaceHandleOf(url.pathname) : null;
	if (!kind || !handle || activeModuleOf(url.pathname) !== "channels") return null;
	const slug = channelSlugOfPath(url.pathname);
	if (!slug || channelTabOfPath(url.pathname) !== "chat") return null;

	const bootstrap = await resolveWorkspaceConsole(kind, handle, "channels", actor, url);
	if (!bootstrap || bootstrap.activeModule !== "channels") return null;
	const channel = bootstrap.workspace.channels.find((c) => c.slug === slug);
	if (!channel) return null;
	return <ChannelDetailsPanel info={channelDetailsInfo(bootstrap.workspace, channel)} />;
}

/** The Files module's drive, whose listing is the `/files` hub's body. */
function onFilesModule(url: URL): boolean {
	return kindFromPath(url.pathname) !== null && activeModuleOf(url.pathname) === "files";
}

/** The file inspector beside a team's or business's drive: closed until an item is picked. */
export function workspaceFilesPanelFor(url: URL): ComponentChildren {
	return onFilesModule(url) ? <FilesInspector /> : null;
}

/** The Members module's people section — the only body the member inspector stands beside. */
function onMembersModule(url: URL): boolean {
	return kindFromPath(url.pathname) !== null && activeModuleOf(url.pathname) === "members";
}

/**
 * The middle-nav frame's right PANEL on a team's or business's Members module (Decision #322): the
 * {@link MemberInspector}, registered on every reading (table, cards, org chart) so a pick docks it
 * without a navigation. `?member=<handle>` names the member it opens on; the island resolves it
 * against the same request-memoised detail the body reads. Server-only; never imported by an island.
 */
export async function workspaceMembersPanelFor(
	url: URL,
	actor: ReadActor,
): Promise<ComponentChildren> {
	if (!onMembersModule(url)) return null;
	const kind = kindFromPath(url.pathname);
	const handle = workspaceHandleOf(url.pathname);
	if (!kind || !handle) return null;
	const bootstrap = await resolveWorkspaceConsole(kind, handle, "members", actor, url);
	if (!bootstrap || bootstrap.activeModule !== "members") return null;
	return (
		<MemberInspector
			workspace={bootstrap.workspace}
			member={url.searchParams.get(MEMBER_PARAM)}
		/>
	);
}

/** The Projects module — the body the project peek stands beside (Decision #724). */
function onProjectsModule(url: URL): boolean {
	return kindFromPath(url.pathname) !== null && activeModuleOf(url.pathname) === "projects";
}

/**
 * The middle-nav frame's right PANEL on a team's or business's Projects module (Decision #724): the
 * {@link ProjectPeek}, registered on every project view so a pick docks it without a navigation.
 * `?project=prj-…` names the project it opens on, resolved against the same request-memoised read the
 * body draws, so the peek paints in the first byte. Server-only; never imported by an island.
 */
export async function workspaceProjectsPanelFor(
	url: URL,
	actor: ReadActor,
): Promise<ComponentChildren> {
	if (!onProjectsModule(url)) return null;
	const kind = kindFromPath(url.pathname);
	const handle = workspaceHandleOf(url.pathname);
	if (!kind || !handle) return null;
	const bootstrap = await resolveWorkspaceConsole(kind, handle, "projects", actor, url);
	if (!bootstrap || bootstrap.activeModule !== "projects") return null;
	const { read } = await resolveEntityProjects(bootstrap.workspace, actor, url);
	const slug = projectOfSearch(url.search);
	return (
		<ProjectPeek
			kind={kind}
			handle={bootstrap.workspace.handle}
			seesMoney={read?.seesMoney ?? false}
			initial={slug ? read?.projects.find((p) => p.slug === slug) ?? null : null}
			addressed={slug}
		/>
	);
}

/** The Calendar module, whose grid is `/calendar`'s. */
function onCalendarModule(url: URL): boolean {
	return kindFromPath(url.pathname) !== null && activeModuleOf(url.pathname) === "calendar";
}

/**
 * The middle-nav frame's right PANEL on a team's or business's Calendar module (Decision #403):
 * `/calendar`'s {@link CalendarPanel} — Month, an Events tab holding the agenda list the console's
 * rail leaves no lane for, and the inspector a pick opens. `?event=` names the entry it opens on, and
 * `?filter=invitations` narrows its list in the first byte. Server-only; never imported by an island.
 */
export async function workspaceCalendarPanelFor(
	url: URL,
	actor: ReadActor,
): Promise<ComponentChildren> {
	if (!onCalendarModule(url)) return null;
	const kind = kindFromPath(url.pathname);
	const handle = workspaceHandleOf(url.pathname);
	if (!kind || !handle) return null;
	const bootstrap = await resolveWorkspaceConsole(kind, handle, "calendar", actor, url);
	if (!bootstrap || bootstrap.activeModule !== "calendar") return null;
	const read = await resolveEntityCalendar(bootstrap.workspace, actor, url);
	return (
		<CalendarPanel
			surface="entity"
			initial={read.page ? entityAgendaPage(read.page) : null}
			linkedEventId={url.searchParams.get(EVENT_PARAM)}
			invitations={invitationsFiltered(url.search)}
			path={url.pathname}
			scope={entityCalendarScope(bootstrap.workspace, url.pathname)}
		/>
	);
}

/**
 * How the workspace's panel docks: the member inspector is a `selection` panel, painted open in the
 * first byte when the address names a member; every other workspace panel keeps the remembered
 * Details choice (`null`).
 */
export function workspacePanelDockFor(url: URL): ContextPanelDockOptions | null {
	if (onFilesModule(url)) return { dock: "selection" };
	// The project peek docks like the member inspector, open in the first byte on `?project=`.
	if (onProjectsModule(url)) return { dock: "selection", open: projectOfSearch(url.search) !== null };
	if (!onMembersModule(url)) return null;
	return { dock: "selection", open: (url.searchParams.get(MEMBER_PARAM) ?? "") !== "" };
}
