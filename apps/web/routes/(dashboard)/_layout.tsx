import type { ComponentChildren } from "preact";
import { define, type State } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { asAuthenticatedContext, type UserContext } from "@projective/types/auth";
import { NavItem, type ShellChrome } from "@projective/ui/navigation";
import { UserShell } from "@web/features/shell/components/UserShell.tsx";
import { resolveShellIdentity } from "@web/features/shell/core/shell-identity-ssr.ts";
import { NavIcon } from "@web/features/shell/core/nav-icons.tsx";
import { resolveProjectsFeed } from "@web/features/projects/core/feed-ssr.ts";
import { resolveProjectDetail } from "@web/features/projects/core/detail-ssr.ts";
import { resolveNavActivity } from "@web/features/projects/core/nav-activity-ssr.ts";
import { resolveSessionKind } from "@web/features/projects/core/session-model.ts";
import { SessionBackendService } from "@server/services/sessions/SessionBackendService.ts";
import {
	channelHeaderFor,
	channelPanelFor,
} from "@web/features/projects/core/channel-header-slot.tsx";
import { projectHeaderFor } from "@web/features/projects/core/project-header-slot.tsx";
import { explorerHeaderFor } from "@web/features/projects/core/explorer-header-slot.tsx";
import { projectFooterFor } from "@web/features/projects/core/project-footer-slot.tsx";
import { channelFooterFor } from "@web/features/projects/core/channel-footer-slot.tsx";
import { stageDetailsFooterFor } from "@web/features/projects/core/stage-details-footer-slot.tsx";
// Aliased at the import site: the `/files` hub exports a `filesFooterFor` of its own, and this one is
// the CHANNEL-scoped File Explorer rig (`/projects/…/files`), which the alias names more accurately.
import { filesFooterFor as channelFilesFooterFor } from "@web/features/projects/core/files-footer-slot.tsx";
import { submissionsFooterFor } from "@web/features/projects/core/submissions-footer-slot.tsx";
import { membersFooterFor } from "@web/features/projects/core/members-footer-slot.tsx";
import { boardFooterFor } from "@web/features/projects/core/board-footer-slot.tsx";
import { timelineFooterFor } from "@web/features/projects/core/timeline-footer-slot.tsx";
import { conversationHeaderFor } from "@web/features/messaging/core/conversation-header-slot.tsx";
import { conversationFooterFor } from "@web/features/messaging/core/conversation-footer-slot.tsx";
import { conversationPanelFor } from "@web/features/messaging/core/conversation-panel-slot.tsx";
import { messagesLaneFor } from "@web/features/messaging/core/inbox-slots.tsx";
import { catalogueLaneFor } from "@web/features/catalogue/core/catalogue-lane-slot.tsx";
import { catalogueFooterFor } from "@web/features/catalogue/core/catalogue-footer-slot.tsx";
import { catalogueHeaderFor } from "@web/features/catalogue/core/catalogue-header-slot.tsx";
import { cataloguePanelFor } from "@web/features/catalogue/core/catalogue-panel-slot.tsx";
import { projectPanelFor } from "@web/features/projects/core/project-panel-slot.tsx";
import { catalogueChromeFor } from "@web/features/catalogue/core/simulate-path.ts";
import { workspaceLaneFor } from "@web/features/workspaces/core/workspace-lane-slot.tsx";
import { workspaceHeaderFor } from "@web/features/workspaces/core/workspace-header-slot.tsx";
import {
	workspaceCalendarPanelFor,
	workspaceChannelPanelFor,
	workspaceFilesPanelFor,
	workspaceMembersPanelFor,
	workspacePanelDockFor,
	workspaceProjectsPanelFor,
} from "@web/features/workspaces/core/workspace-panel-slot.tsx";
import { workspaceFooterFor } from "@web/features/workspaces/core/workspace-footer-slot.tsx";
import { basketLaneFor } from "@web/features/checkout/core/basket-lane-slot.tsx";
import { checkoutChromeFor } from "@web/features/checkout/core/checkout-chrome.ts";
import { checkoutTrailFor } from "@web/features/checkout/core/checkout-trail-slot.tsx";
import { basketHeaderFor } from "@web/features/checkout/core/basket-header-slot.tsx";
import { basketFooterFor } from "@web/features/checkout/core/basket-footer-slot.tsx";
import {
	calendarFooterFor,
	calendarHeaderFor,
	calendarLaneFor,
	calendarPanelFor,
} from "@web/features/calendar/core/calendar-slots.tsx";
import { filesLaneFor } from "@web/features/files/core/files-lane-slot.tsx";
import { filesHeaderFor } from "@web/features/files/core/files-header-slot.tsx";
import { filesFooterFor } from "@web/features/files/core/files-footer-slot.tsx";
import { filesPanelDockFor, filesPanelFor } from "@web/features/files/core/files-panel-slot.tsx";
import {
	walletLaneFor,
	walletLaneOptionsFor,
} from "@web/features/wallet/core/wallet-lane-slot.tsx";
import ProjectsLane from "@web/features/projects/islands/ProjectsLane.island.tsx";
import ProjectSidebar from "@web/features/projects/islands/ProjectSidebar.island.tsx";
import ChatPopoutHost from "@web/features/messaging/islands/ChatPopoutHost.island.tsx";
import TicketDeepLinkHost from "@web/features/projects/islands/TicketDeepLinkHost.island.tsx";
import FeedbackHost from "@web/features/feedback/islands/FeedbackHost.island.tsx";
import { MoneyFlowMount } from "@web/features/checkout/components/MoneyFlowMount.tsx";
import { settingsHeaderFor, settingsLaneFor } from "@web/features/settings/core/settings-slots.tsx";
import { notificationsLaneFor } from "@web/features/notifications/core/notifications-lane.tsx";
import { savedLaneFor } from "@web/features/saved/core/saved-lane.tsx";
import { routeEntranceFor } from "@web/features/shell/core/surface-entrance.ts";
import { resolvePhoneHeader } from "@web/features/shell/core/phone-header-ssr.tsx";
import type { ReadActor } from "@server/services/read-actor.ts";

/**
 * Dashboard shell — the authenticated app surface. Delegates the full unified matrix (DESIGN_SYSTEM.md
 * Part D) to the shared {@link UserShell}: glass header (brand · structural search · notifications /
 * create / basket / profile) → collapsible cached global sidebar → drag-resizable middle-nav lane →
 * PageCanvas. The same shell renders on authed public routes so Home/Explore match when signed in.
 *
 * The middle-nav lane is path-aware: on `/projects/*` it hosts the high-density, context-scoped
 * projects feed (SSR-resolved for a zero-round-trip first paint); every other section keeps the
 * compact section switcher. The frame's header + footer bands are likewise path-aware —
 * {@link channelHeaderFor} mounts the channel header on a specific `/projects/[projectId]/[channelId]`
 * engagement, {@link projectHeaderFor} mounts the role-based Preview/Edit header on the bare engagement
 * page + its editor, and {@link channelFooterFor} mounts the Chat composer on that channel's Chat tab;
 * all collapse everywhere else. Resolving the composer as a frame footer (not inside the scrolling
 * body) pins it to the viewport bottom under the native window scroll (Decision #31).
 */

/** The default section switcher shown in the lane for non-projects dashboard routes. */
function sectionLane(): ComponentChildren {
	return (
		<nav class="lane-nav" aria-label="Section">
			<NavItem href="/messages" label="Inbox" icon={<NavIcon name="messages" />} />
			<NavItem href="/projects" label="All projects" icon={<NavIcon name="projects" />} />
		</nav>
	);
}

/**
 * The routed project id when the path is a SPECIFIC engagement (`/projects/{projectId}` or deeper),
 * or `null` for the feed root. Drives the lane's feed-vs-sidebar switch — a single open engagement
 * replaces the feed with the contextual Project Details sidebar.
 *
 * The segment is treated as an OPAQUE identifier and never parsed: Quick-Init navigates to the row's
 * uuid, while every link minted before that (and every readable share link) carries a slug, so both
 * reach this resolver and the downstream reads accept either. Validating the shape here would break
 * exactly half of the addresses in circulation for no gain — the read is what decides whether it
 * names anything.
 *
 * `create` is still mapped to the feed defensively. The static `/projects/create` shim (a 308 to
 * `/projects`) means that path should never reach here at all, but if the shim is ever removed this
 * is what keeps the feed lane rendering beside the miss instead of a project sidebar for a project
 * called "create".
 */
function projectIdOf(pathname: string): string | null {
	const segs = pathname.split("/").filter(Boolean); // ["projects", projectId, ...]
	if (segs[0] !== "projects" || segs.length < 2) return null;
	const projectId = segs[1];
	return projectId === "create" ? null : projectId;
}

/**
 * Resolve the middle-nav footer band for a request: the channel/conversation Chat composer on a Chat
 * tab, the stage configuration's Save ⁄ Discard rig on a channel `/details` tab, the File Explorer's
 * View Control Rig on a `/files` route, the Submissions rig on `/submissions`, the Board rig on
 * `/board`, the Overview's rig on a bare `/projects/[slug]` and the owner's setup rig on its
 * `/details` (Decision #144), else nothing. Composed so exactly one owns the single footer slot per
 * URL. Every navigation is a full page render, so this simply resolves fresh each time.
 *
 * Order within the chain is READING order, not precedence, wherever two resolvers cannot both claim
 * a URL. `stageDetailsFooterFor` sits with `channelFooterFor` because they are the two channel-scoped
 * resolvers: the composer is gated to the Chat tab and the stage rig to a `details` segment no other
 * resolver tests for, so neither can reach the other's route.
 *
 * `state` reaches the engagement resolvers only: the project middleware memoised the viewer's access
 * there, and the Overview's handler its composed read, so the bands answer from the page's own values.
 */
async function middleNavFooterFor(
	url: URL,
	context: UserContext,
	actor: ReadActor,
	state: State,
): Promise<ComponentChildren> {
	return await channelFooterFor(url, context, actor) ??
		(await stageDetailsFooterFor(url, context, actor)) ??
		channelFilesFooterFor(url, context) ??
		submissionsFooterFor(url, context) ?? membersFooterFor(url, context) ??
		boardFooterFor(url, context) ??
		timelineFooterFor(url, context) ??
		(await projectFooterFor(url, context, actor, state)) ??
		(await conversationFooterFor(url, context, actor)) ??
		(await catalogueFooterFor(url, context, actor)) ??
		(await workspaceFooterFor(url, actor)) ??
		filesFooterFor(url, context) ?? (await basketFooterFor(url, context, actor)) ??
		(await calendarFooterFor(url, context, actor));
}

/**
 * Resolve the middle-nav header band: the project channel header on a channel route, the engagement's
 * Overview header or the owner's Details ⇄ Preview header on the engagement's own pages, the File
 * and Submissions explorers' title + toolbar on the project's own Files and Submissions routes (Decision
 * #317), the global-inbox conversation header on a `/messages/[conversationId]` route, or the Settings
 * band (trail · compact Discovery Score, Decision #691) on every `/settings*` page. Exactly one owns
 * the single header slot per URL.
 */
async function middleNavHeaderFor(
	url: URL,
	context: UserContext,
	actor: ReadActor,
	state: State,
): Promise<ComponentChildren> {
	return await channelHeaderFor(url, context, actor) ??
		(await projectHeaderFor(url, context, actor, state)) ??
		(await explorerHeaderFor(url, actor)) ??
		(await conversationHeaderFor(url, context, actor)) ??
		(await catalogueHeaderFor(url, context, actor)) ??
		(await workspaceHeaderFor(url, actor)) ??
		filesHeaderFor(url, context) ?? (await basketHeaderFor(url, context, actor)) ??
		(await calendarHeaderFor(url, context, actor)) ??
		(await settingsHeaderFor(url, context, actor));
}

/**
 * Resolve the middle-nav frame's right panel: a one-to-one conversation's context panel on its Chat
 * tab, the owner's live escrow preview on a project's `/details`, a project channel's details (Task · Stage · Channel) on its Chat view, a catalogue listing's
 * live card and readiness (or its chosen buyer) in the item workspace, or a team's or business's
 * channel details on its Chat view (Decision #308), the member inspector on a team's or business's
 * Members module (Decision #322), the month navigator and inspector on a team's or business's Calendar
 * module (Decision #403), the file inspector on `/files` and on a team's or business's drive, or the
 * month navigator on `/calendar` (Decision #326). Exactly one
 * owns the single panel slot per URL — the resolvers test disjoint path roots — and every other route
 * registers none, so the frame has no panel column.
 */
async function middleNavPanelFor(
	url: URL,
	context: UserContext,
	actor: ReadActor,
	state: State,
): Promise<ComponentChildren> {
	return await conversationPanelFor(url, context, actor) ??
		(await projectPanelFor(url, context, actor, state)) ??
		(await channelPanelFor(url, context, actor)) ??
		(await cataloguePanelFor(url, context, actor)) ??
		(await workspaceChannelPanelFor(url, actor)) ??
		(await workspaceMembersPanelFor(url, actor)) ??
		(await workspaceProjectsPanelFor(url, actor)) ??
		(await workspaceCalendarPanelFor(url, actor)) ??
		workspaceFilesPanelFor(url) ??
		filesPanelFor(url) ??
		(await calendarPanelFor(url, context, actor));
}

/**
 * Resolve the middle-nav lane for a request: the contextual Project Details sidebar on a specific
 * `/projects/{projectId}`, the projects feed on the `/projects` root, else the default section
 * switcher. The feed lane also hosts the Quick-Init create modal, which is why the header's Create
 * menu and the public footer both point at `/projects` rather than at a create route.
 */
async function laneFor(
	url: URL,
	context: UserContext,
	actor: ReadActor,
	state: State,
	req: Request,
): Promise<ComponentChildren> {
	// The asset hub (`/files`) hosts its directory tree, its scope map (library ⁄ mounted ⁄ drives) and
	// the storage allowance. Resolved BEFORE the `/projects` fall-through — `/files` is its own
	// top-level surface and must not inherit the projects feed.
	if (url.pathname.startsWith("/files")) return filesLaneFor(url, context);

	// The basket + checkout: one lane across both steps, so a buyer can change basket mid-payment.
	if (url.pathname.startsWith("/basket") || url.pathname.startsWith("/checkout")) {
		return await basketLaneFor(url, context, actor);
	}

	// The personal agenda (`/calendar`): the mini-month, what is coming, and the availability manager.
	if (url.pathname === "/calendar" || url.pathname.startsWith("/calendar/")) {
		return await calendarLaneFor(url, context, actor);
	}

	// The global inbox: ONE conversation-list lane on the `/messages` root and beside an open one alike.
	if (url.pathname.startsWith("/messages")) return await messagesLaneFor(url, context, actor);

	// The seller Catalogue (`/catalogue`) hosts its navigation lane (status sections · filters · ＋ New).
	if (url.pathname.startsWith("/catalogue")) {
		return await catalogueLaneFor(url, context, actor, req);
	}

	// The Wallet (`/wallet*`): a fixed icon rail of its pages, its links seeded from the read the page's
	// handler kept on `state`. It registers no header or footer band: the scope and currency selector and
	// the Settings button sit in the hero, and each card reads its own window in its own header
	// (Decision #681).
	if (url.pathname === "/wallet" || url.pathname.startsWith("/wallet/")) {
		return walletLaneFor(url, context, state);
	}

	// The multi-member entity console (`/teams`, `/businesses`) hosts either the entity roster or, inside
	// one entity, that entity's capability-filtered management rail.
	if (url.pathname.startsWith("/teams") || url.pathname.startsWith("/businesses")) {
		return await workspaceLaneFor(url, context, actor);
	}

	// The Settings console (`/settings*`): the search field and the section tree, with each section's
	// attention mark — the same facts, read once per request, that the `/settings` dashboard lists.
	if (url.pathname === "/settings" || url.pathname.startsWith("/settings/")) {
		return await settingsLaneFor(url, context, actor, state);
	}

	const notificationsLane = notificationsLaneFor(url);
	if (notificationsLane) return notificationsLane;

	const savedLane = savedLaneFor(url);
	if (savedLane) return savedLane;

	// `/home` is a single-rail command center: the canvas sits beside the global rail with no lane.
	if (url.pathname === "/home" || url.pathname.startsWith("/home/")) return null;

	if (!url.pathname.startsWith("/projects")) return sectionLane();

	const projectId = projectIdOf(url.pathname);
	if (projectId) {
		// The viewer's lane activity is independent of the detail, so the two reads run side by side.
		const [{ detail, loadError }, navActivity] = await Promise.all([
			resolveProjectDetail(projectId, context, actor),
			resolveNavActivity(state, projectId, actor),
		]);
		// The SSR archetype baseline (from the engagement format); the island re-derives it live from
		// the dev Context Switcher so a simulated session swaps the sidebar body without a reload.
		const sessionKind = detail
			? resolveSessionKind(detail.format, null, detail.sessionKind)
			: "none";
		// A session's sidebar is built from its real cohorts, sittings and seat (Decision #171).
		const sessionWorkspace = detail && sessionKind !== "none"
			? (await SessionBackendService.workspace(detail.slug, actor, {
				projectId: detail.id,
				kind: sessionKind,
				viewerIsClient: detail.viewerIsClient,
			})).data?.workspace ?? null
			: null;
		return (
			<ProjectSidebar
				detail={detail}
				slug={projectId}
				loadError={loadError}
				path={url.pathname}
				sessionKind={sessionKind}
				navActivity={navActivity}
				sessionWorkspace={sessionWorkspace}
			/>
		);
	}

	const feed = await resolveProjectsFeed(url, context, actor);
	return (
		<ProjectsLane
			initialParams={feed.params}
			initial={feed.payload}
			activeContextId={feed.activeContextId}
			activeContextLabel={feed.activeContextLabel}
			canOfferServices={feed.canOfferServices}
			path={url.pathname}
			initialError={feed.loadError}
		/>
	);
}

/**
 * Resolve the shell's chrome density for a request. Composed exactly like the lane and the bands, so
 * the correct chrome ships in the first byte; `full` is the default every surface runs in but the
 * checkout's two committing steps (`focus`) and the catalogue's framed buyer simulation (`bare`)
 * (DESIGN_SYSTEM.md Part D.6).
 */
function chromeFor(url: URL): ShellChrome {
	return catalogueChromeFor(url) ?? checkoutChromeFor(url) ?? "full";
}

export default define.page(async function DashboardLayout(ctx) {
	const path = ctx.url.pathname;
	const context = asAuthenticatedContext(ctx.state.userContext);
	// The acting reader, derived from the session the middleware hydrated — never from the URL.
	const actor = readActor(ctx);
	const chrome = chromeFor(ctx.url);

	// Resolved together rather than in series: the four slots are independent, and awaiting each
	// behind the last would add all four latencies to every dashboard navigation. A `bare` page
	// renders none of them, so none is read. The header's shell identity is read beside them (and
	// time-boxed, so it never holds the page up); `focus` and `bare` chrome draw no header tray. The
	// phone header names the page from the record its lane or band reads, so it adds no read of its own.
	const focus = chrome === "focus";
	const [
		[lane, middleNavHeader, middleNavFooter, middleNavPanel],
		identity,
		phoneHeader,
	] = await Promise.all([
		chrome === "bare" ? [null, null, null, null] : Promise.all([
			focus ? null : laneFor(ctx.url, context, actor, ctx.state, ctx.req),
			middleNavHeaderFor(ctx.url, context, actor, ctx.state),
			middleNavFooterFor(ctx.url, context, actor, ctx.state),
			focus ? null : middleNavPanelFor(ctx.url, context, actor, ctx.state),
		]),
		chrome === "full" ? resolveShellIdentity(ctx) : null,
		chrome === "bare" ? undefined : resolvePhoneHeader(ctx.url, context, actor, ctx.state),
	]);

	return (
		<UserShell
			path={path}
			context={context}
			protectedRoute
			chrome={chrome}
			focusTrail={focus ? checkoutTrailFor(ctx.url, context) : null}
			lane={lane}
			laneOptions={walletLaneOptionsFor(ctx.url)}
			laneWidth={ctx.state.laneWidth}
			identity={identity}
			phoneHeader={phoneHeader}
			middleNavHeader={middleNavHeader}
			middleNavFooter={middleNavFooter}
			middleNavPanel={middleNavPanel}
			middleNavPanelDock={filesPanelDockFor(ctx.url) ?? workspacePanelDockFor(ctx.url)}
			entrance={routeEntranceFor(ctx.url, ctx.req.headers.get("referer"))}
		>
			{
				/* The floating hosts are the framing page's, never a `bare` page's: a same-origin frame
				   shares the tab's sessionStorage, so the pop-out chat would re-seed inside the preview. */
			}
			{chrome === "bare" ? null : (
				<>
					{/* Global floating "Pop Out Chat" host — survives navigations, re-seeds from sessionStorage. */}
					<ChatPopoutHost path={path} />
					{
						/* The `?tkv=<ticket-slug>` deep link: one owner of the URL ⇄ ticket-modal relationship on
					    every dashboard page (the two committing checkout steps opt out by policy, inside it). */
					}
					<TicketDeepLinkHost authed />
					{/* The feedback board's `?feedback=open` drawer and its `g` `f` shortcut (Decision #272). */}
					<FeedbackHost signedIn />
					{
						/* DEV-ONLY money-flow debugger — `MoneyFlowMount` returns null in production, so the host,
					    the popover and its store are tree-shaken out of the shipped bundle. */
					}
					<MoneyFlowMount />
				</>
			)}
			<ctx.Component />
		</UserShell>
	);
});
