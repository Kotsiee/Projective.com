import type { ComponentChildren } from "preact";
import type { ReadActor } from "@server/services/read-actor.ts";
import WorkspaceFooterRig from "../islands/WorkspaceFooterRig.island.tsx";
import RolesFooterRig from "../islands/RolesFooterRig.island.tsx";
import {
	resolveEntityCalendar,
	resolveEntityDrive,
	resolveEntityProjects,
	resolveRoster,
	resolveWorkspaceConsole,
} from "./workspace-ssr.ts";
import { emptyProjectViews, mayCreateProject } from "./entity-projects-model.ts";
import { entityAgendaPage, entityCalendarScope } from "./calendar-module-model.ts";
import {
	activeModuleOf,
	channelSlugOfPath,
	kindFromPath,
	workspaceHandleOf,
} from "./workspace-model.ts";
import { resolveSubView } from "./sub-views.ts";
import { isFirstRun } from "./roster-model.ts";
import { WorkspaceBackendService } from "@server/services/workspace/WorkspaceBackendService.ts";
import ChatComposer from "@web/features/projects/islands/ChatComposer.island.tsx";
import ViewControlRig from "@web/features/projects/islands/ViewControlRig.island.tsx";
import { channelTabOfPath } from "./channel-model.ts";
import FilesFooterRig from "@features/files/islands/FilesFooterRig.island.tsx";
import CalendarFooterRig from "@features/calendar/islands/CalendarFooterRig.island.tsx";
import { folderSegmentsOfQuery } from "@projective/types/files";
import { entityDriveView } from "./files-module-model.ts";

/**
 * workspace-footer-slot — the SSR-idiomatic resolver for the middle-nav FOOTER band across the
 * workspace surface (mirrors `catalogueFooterFor`).
 *
 * The band is resolved on BOTH the index (density + New, or below `--bp-md` and beside the collapsed
 * rail the plan's reason in New's place, Decision #245 (k)) and inside a console (view switching +
 * Invite / Settings / Discard + Save), because in each case the controls belong to the chrome rather
 * than the body. `/teams/create` is the index — its create modal opens over the roster — so it gets the index rig.
 *
 * The capability flags are resolved HERE, server-side, and passed in: the rig decides an action's
 * PRESENCE from them, and a capability check that ran on the client would flash controls the viewer
 * cannot use. Returns `null` off the surface so no empty bar renders. Reads share the request memo.
 *
 * Server-only (reaches `@server/services` via `workspace-ssr`); never imported by an island.
 */
export async function workspaceFooterFor(url: URL, actor: ReadActor): Promise<ComponentChildren> {
	const kind = kindFromPath(url.pathname);
	if (!kind) return null;

	const handle = workspaceHandleOf(url.pathname);

	if (!handle) {
		const read = await resolveRoster(kind, actor, url);
		// A failed roster read still offers New: creation is re-validated server-side on submit, and
		// withholding the only forward action because a READ failed would strand the viewer. A failed
		// read is never first run, for the same reason; a successful one with nothing in it is, and the
		// canvas's empty state then carries the page's one create.
		const firstRun = read.ok && isFirstRun({
			loaded: true,
			entityCount: read.roster.items.length,
			invitationCount: read.roster.invitations.length,
		});
		return (
			<WorkspaceFooterRig
				kind={kind}
				canCreate={read.ok ? read.roster.canCreate : true}
				createBlockedReason={read.ok ? read.roster.createBlockedReason : null}
				firstRun={firstRun}
			/>
		);
	}

	const requested = activeModuleOf(url.pathname) ?? "overview";
	const bootstrap = await resolveWorkspaceConsole(kind, handle, requested, actor, url);
	if (!bootstrap) return null;

	// On a channel's Chat the band is the chat composer, as on a conversation (Decision #306); on its
	// Files the File Explorer's zoom rig, as on a conversation's Files tab (Decision #308).
	const slug = bootstrap.activeModule === "channels" ? channelSlugOfPath(url.pathname) : null;
	if (slug && channelTabOfPath(url.pathname) === "files") return <ViewControlRig />;
	if (slug) {
		const thread = await WorkspaceBackendService.channelThread(
			kind,
			bootstrap.workspace.handle,
			slug,
			actor,
		);
		if (!thread.ok || !thread.data) return null;
		return (
			<ChatComposer
				scope="conversation"
				projectId={thread.data.conversationId}
				channelId={thread.data.conversationId}
				autoFocus
			/>
		);
	}

	// On Files the band is the `/files` hub's rig, which also mounts the drive's upload queue (Decision
	// #315). A connection is the person's, never the entity's, so the drive offers no Connect drive. The
	// entity's allowance is the ring in its centre (Decision #317) — the handler's own drive read, from
	// the request memo, so the ring paints in the first byte at no second read.
	if (bootstrap.activeModule === "files") {
		const ws = bootstrap.workspace;
		const view = entityDriveView(ws);
		const drive = await resolveEntityDrive(ws, actor, url);
		return (
			<FilesFooterRig
				scope="workspace"
				subjectId={ws.id}
				segments={folderSegmentsOfQuery(url.search)}
				ownerType={ws.kind}
				ownerId={ws.id}
				connectDrive={false}
				lockedNote={view.readOnlyNote}
				quota={drive.page?.quota ?? null}
				quotaOwner={ws.name}
			/>
		);
	}

	// On Calendar the band is `/calendar`'s rig: the zoom ruler, the display options and Export
	// (Decision #403), and New event for a holder of `manage_calendar` (Decision #725). A connection
	// is a person's, so it offers no import or connect.
	if (bootstrap.activeModule === "calendar") {
		const read = await resolveEntityCalendar(bootstrap.workspace, actor, url);
		return (
			<CalendarFooterRig
				surface="entity"
				initial={read.page ? entityAgendaPage(read.page) : null}
				canAuthor={entityCalendarScope(bootstrap.workspace, url.pathname).canAuthor}
			/>
		);
	}

	const capabilities = bootstrap.workspace.viewerCapabilities;
	const held = new Set(capabilities);

	// On Roles, a viewer who may change roles gets the catalogue workspace's rig (Decision #321): the
	// save line with Auto-save, and the selected role's actions. Anyone else keeps the console's rig.
	if (bootstrap.activeModule === "roles" && held.has("manage_roles")) return <RolesFooterRig />;

	// On Projects the rig reads the screen's own read from the request memo (Decision #724): an empty
	// view's empty state carries the one CTA, so the rig drops its own and its zoom there.
	const projectsRead = bootstrap.activeModule === "projects"
		? await resolveEntityProjects(bootstrap.workspace, actor, url)
		: null;

	return (
		<WorkspaceFooterRig
			kind={kind}
			workspaceHandle={bootstrap.workspace.handle}
			module={bootstrap.activeModule}
			view={resolveSubView(
				bootstrap.activeModule,
				kind,
				capabilities,
				url.searchParams.get("view"),
			)}
			capabilities={capabilities}
			canInvite={held.has("invite_members")}
			canManageMoney={held.has("manage_finances")}
			canManageSettings={held.has("manage_settings")}
			canEditProfile={held.has("edit_profile")}
			canManageRoles={held.has("manage_roles")}
			projects={projectsRead?.read
				? {
					emptyViews: emptyProjectViews(kind, projectsRead.read),
					canCreateProject: mayCreateProject(kind, capabilities, bootstrap.workspace.status),
				}
				: null}
		/>
	);
}
