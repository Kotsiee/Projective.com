import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import "@web/features/projects/styles/fx-toolbar.css";
import "@web/features/projects/styles/file-explorer.css";
import "@web/features/projects/styles/members.css";
import "../styles/workspace.css";
import { Grid } from "@projective/ui/layout";
import { MetaLine } from "@projective/ui/display";
import { ConfirmDialog, InlineNotice, Toast, useToast } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { EmptyState } from "@projective/ui/utils";
import type { ProposalAllowanceStatus } from "@projective/types/finance";
import type { SentApplication } from "@projective/types/projects";
import {
	type EntityProject,
	type EntityProjectStatus,
	type WorkspaceDetail,
	workspaceHref,
} from "@projective/types/workspace";
import { useCtrlWheelZoom } from "@web/features/shell/hooks/useCtrlWheelZoom.ts";
import { AllowanceService } from "@features/proposals/core/AllowanceService.ts";
import { simulated, withdrawProposal } from "@features/proposals/core/allowance-state.ts";
import { ProjectCreateModal } from "@features/projects/components/ProjectCreateModal.tsx";
import { openInvite, publishDetail, viewOr } from "../core/workspace-state.ts";
import { SUB_VIEW_PANEL_ID, subViewsFor } from "../core/sub-views.ts";
import { projectsZoom } from "../core/view-state.ts";
import {
	allowanceBand,
	bandFilledCount,
	bandGated,
	focusAfterWithdraw,
	type ProposalRowModel,
	proposalsSummary,
	teamProposals,
	withdrawConfirmMessage,
} from "../core/projects-model.ts";
import {
	filterProjects,
	isProposalsView,
	mayCreateProject,
	NO_MATCH,
	parseProjectsQuery,
	projectMenu,
	projectsEmpty,
	projectsInView,
	projectsQuerySearch,
	type ProjectsSort,
	type SortDir,
	sortOptions,
	sortProjects,
	statusOptions,
} from "../core/entity-projects-model.ts";
import {
	clearSelectedProject,
	liveProjects,
	projectCreateRequested,
	projectsAllowance,
	selectedProject,
	selectProject,
} from "../core/project-peek-state.ts";
import type { EntityProjectsServerRead } from "../core/workspace-ssr.ts";
import { ProjectsToolbar } from "../components/ProjectsToolbar.tsx";
import { ProjectsTable } from "../components/ProjectsTable.tsx";
import { ProjectCard } from "../components/ProjectCard.tsx";
import InviteModal from "./InviteModal.island.tsx";

/**
 * EntityProjectsScreen — the Projects module of a team or business console, `/teams/:teamHandle/projects`
 * and `/businesses/:businessHandle/projects` (Decision #724; it amends Teams C5, Decision #259, and
 * replaces a business's hand-off to `/projects`). One screen for both kinds (Decision #61), the members
 * roster's anatomy:
 *
 *   - **Views** are the header band's in-place tabs (`?view=`): a team's Active · Proposals, a business's
 *     Commissioned · Drafts (Drafts for a `manage_projects` holder only). This body is their tabpanel.
 *   - **A team's gate** — unpublished, under two members, or a viewer who cannot bind the team — is ONE
 *     `InlineNotice` row above the toolbar, each with its fix (Settings · Invite member). The allowance
 *     meter itself is the header band's trailing meta (`allowanceCompact`).
 *   - **The toolbar** — the shared `.fx-toolbar`: search · status · sort (Last activity · Due date ·
 *     Value, the last for a Finance holder only), mirrored into `?q=` · `?status=` · `?sort=` · `?dir=`.
 *   - **The body** — the `DataTable` (the default) or the card grid, on the Projects zoom (the footer
 *     rig's `ViewZoomRig`, and `Ctrl`+wheel here); an empty view is the page's `EmptyState` with its one
 *     CTA (a team's Browse open projects; a business's Create a project, for whoever may), and the rig
 *     then drops its own. A team's Proposals is its pending applications with Withdraw (Decision #154).
 *   - **A pick opens the peek** (`ProjectPeek`, another hydration root in the middle-nav panel from
 *     1280px, a slide-over below), addressed as `?project=prj-…`.
 *
 * The read is `org.get_workspace_projects` (one definer read, money only for a Finance holder,
 * Decision #233); every rule is `entity-projects-model.ts` and `projects-model.ts`, pinned by their tests.
 */

export interface EntityProjectsScreenProps {
	workspace: WorkspaceDetail;
	/** The resolved `?view=` sub-view, or `null` when the viewer is offered one view. */
	view?: string | null;
	/** The module's read, or why it failed. */
	projects: EntityProjectsServerRead;
	/** The request's query string — the toolbar's first state, so SSR draws what the address says. */
	search: string;
}

/** What the result line under the proposals says after a withdrawal. */
interface WithdrawNotice {
	ok: boolean;
	text: string;
}

export default function EntityProjectsScreen(props: EntityProjectsScreenProps): JSX.Element {
	// #region State
	const detail = useSignal<WorkspaceDetail>(props.workspace);
	const ws = detail.value;
	const read = props.projects.read;
	const seesMoney = read?.seesMoney ?? false;
	const initial = useMemo(() => parseProjectsQuery(props.search, seesMoney), []);
	const query = useSignal(initial.q);
	const status = useSignal<EntityProjectStatus | "">(initial.status);
	const sort = useSignal<ProjectsSort>(initial.sort);
	const dir = useSignal<SortDir>(initial.dir);
	const createOpen = useSignal(false);
	/** Mounted only once there is something to say, and never beside a stack another island put up. */
	const toastMounted = useSignal(false);
	const toast = useToast();
	const bodyRef = useRef<HTMLDivElement>(null);
	const handledCreate = useRef(projectCreateRequested.peek());

	// The team's proposals (moved from Teams C5's screen): read on first opening their view.
	const allowance = useSignal<ProposalAllowanceStatus | null>(props.workspace.allowance);
	const proposals = useSignal<readonly SentApplication[] | null>(null);
	const proposalsError = useSignal<string | null>(null);
	const loadingProposals = useSignal(false);
	const withdrawFor = useSignal<ProposalRowModel | null>(null);
	const confirmOpen = useSignal(false);
	const withdrawing = useSignal<string | null>(null);
	const withdrawNotice = useSignal<WithdrawNotice | null>(null);

	// `Ctrl`+wheel / pinch over the body scales it on Projects' own zoom; it also restores it.
	useCtrlWheelZoom(bodyRef, projectsZoom);

	// Publish the SSR detail and the read so the lane, the bands and the peek read ONE projection.
	useEffect(() => {
		publishDetail(props.workspace);
		if (read) liveProjects.value = { handle: props.workspace.handle, read };
	}, [props.workspace.id]);

	// The header band's compact meter follows the allowance this body holds, simulated or not.
	const team = ws.kind === "team";
	const shown = team
		? simulated(allowance.value ? { status: allowance.value, receivedAt: 0 } : null)?.status ?? null
		: null;
	useEffect(() => {
		if (team) projectsAllowance.value = shown;
	}, [shown]);

	// The toolbar's state is the address's: each change rewrites `?q=` · `?status=` · `?sort=` · `?dir=`.
	const settled = useRef(false);
	useSignalEffect(() => {
		const next = { q: query.value, status: status.value, sort: sort.value, dir: dir.value };
		if (!settled.current) {
			settled.current = true;
			return;
		}
		const location = globalThis.location;
		try {
			globalThis.history.replaceState(
				globalThis.history.state,
				"",
				`${location.pathname}${projectsQuerySearch(location.search, next)}${location.hash}`,
			);
		} catch { /* an address that cannot be rewritten still leaves the list in step */ }
	});

	// A sort the viewer is not offered (Value without money) never survives a direction flip.
	useSignalEffect(() => {
		if (!sortOptions(seesMoney).some((o) => o.value === sort.value)) sort.value = "activity";
	});

	// The footer rig's Create project asks; this body mounts the modal and opens it.
	useSignalEffect(() => {
		const seq = projectCreateRequested.value;
		if (seq === handledCreate.current) return;
		handledCreate.current = seq;
		createOpen.value = true;
	});

	// The proposals are read the first time their view opens.
	useSignalEffect(() => {
		if (!team || !isProposalsView(viewOr(props.view ?? null))) return;
		if (proposals.peek() === null && !loadingProposals.peek()) void loadProposals();
	});
	// #endregion

	// #region Actions
	/** Read the proposals filed for this team. */
	async function loadProposals(): Promise<void> {
		loadingProposals.value = true;
		const res = await AllowanceService.sent({ team: detail.peek().id });
		loadingProposals.value = false;
		if (res.ok && res.data) {
			proposals.value = res.data;
			proposalsError.value = null;
		} else {
			proposalsError.value = res.message ?? "The team's proposals couldn't be read just now.";
		}
	}

	/** Replace the projection from a server response (an invitation sent), and republish it. */
	function adopt(next: WorkspaceDetail): void {
		detail.value = next;
		publishDetail(next);
		if (next.allowance) allowance.value = next.allowance;
	}

	/** Ask before withdrawing — re-applying spends the anti-burst token again. */
	function askWithdraw(row: ProposalRowModel): void {
		withdrawNotice.value = null;
		withdrawFor.value = row;
		confirmOpen.value = true;
	}

	/**
	 * Withdraw the confirmed proposal through the shared store, then re-read this team's allowance so
	 * the header band's meter shows the returned weekly unit. Focus lands where it can stay: back on the
	 * row's Withdraw after a refusal, on the next row's (or the list's heading) once the row has gone.
	 */
	async function withdraw(): Promise<void> {
		const row = withdrawFor.peek();
		if (!row) return;
		const before = teamProposals(proposals.peek() ?? [], detail.peek().id);
		withdrawing.value = row.id;
		const result = await withdrawProposal(row.id);
		withdrawing.value = null;
		withdrawFor.value = null;
		if (!result.ok) {
			withdrawNotice.value = { ok: false, text: result.message };
			focusWhenLive(() => withdrawButton(row.id));
			return;
		}
		proposals.value = (proposals.peek() ?? []).map((r) =>
			r.id === row.id ? { ...r, status: "withdrawn", canWithdraw: false } : r
		);
		withdrawNotice.value = { ok: true, text: result.message };
		const next = focusAfterWithdraw(before, row.id);
		focusWhenLive(() =>
			(next ? withdrawButton(next) : null) ?? document.getElementById(PROPOSALS_TITLE_ID)
		);
		const status = await AllowanceService.status({ teamId: detail.peek().id });
		if (status.ok && status.status) allowance.value = status.status;
	}

	/** Say what Copy link did — the roster's toast, at the bottom of the page. */
	function onCopied(ok: boolean): void {
		if (!globalThis.document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show({
			severity: ok ? "success" : "danger",
			summary: ok ? "Link to the project copied." : "Could not copy the link.",
			life: 4000,
		});
	}
	// #endregion

	// #region The model
	const held = new Set(ws.viewerCapabilities);
	const canInvite = team && held.has("invite_members");
	const canCreate = mayCreateProject(ws.kind, ws.viewerCapabilities, ws.status);
	const views = subViewsFor("projects", ws.kind, ws.viewerCapabilities);
	const view = viewOr(props.view ?? null);
	const onProposals = team && isProposalsView(view);
	const band = team
		? allowanceBand({
			allowance: shown,
			canInvite,
			canOpenSettings: held.has("manage_settings"),
			canRestore: held.has("archive_entity"),
			settingsHref: workspaceHref(ws.kind, ws.handle, "settings"),
		})
		: null;
	const gate = band && bandGated(band.gate) ? band.gate : null;

	const inView = read ? projectsInView(read.projects, view) : [];
	const statuses = statusOptions(inView);
	const rows = sortProjects(
		filterProjects(inView, { q: query.value, status: statuses.length > 0 ? status.value : "" }),
		sort.value,
		dir.value,
	);
	const empty = projectsEmpty(ws.kind, view, ws.name, canCreate);
	const grid = projectsZoom.viewMode.value === "grid";
	const picked = selectedProject.value;
	const tabbed = views.length > 1;
	const panel = tabbed
		? {
			role: "tabpanel" as const,
			"aria-labelledby": `${SUB_VIEW_PANEL_ID}-tab-${view ?? views[0].value}`,
		}
		: { role: "region" as const, "aria-label": "Projects" };
	// #endregion

	// Leaving the projects for the proposals closes the peek on a project no longer drawn.
	useEffect(() => {
		if (onProposals && selectedProject.peek() !== null) clearSelectedProject(false);
	}, [onProposals]);

	return (
		<div class="wsp" data-kind={ws.kind}>
			<section class="mem-explorer wsp-projects" aria-label="Projects">
				{/* #region A team's gate — one row, each item with its fix */}
				{gate && (
					<div class="wsp-projects__gate" role="group" aria-label="What stands in the way">
						{gate.items.map((item) => (
							<div key={item.reason} class="wsp-projects__gateitem">
								<InlineNotice class="wsp-projects__notice" align="start" text={item.notice} />
								{item.action?.key === "settings" && (
									<Button
										href={item.action.href}
										severity="neutral"
										variant="outlined"
										size="sm"
										label={item.action.label}
									/>
								)}
								{item.action?.key === "invite" && (
									<Button
										structural
										size="sm"
										label={item.action.label}
										onClick={() => openInvite()}
									/>
								)}
							</div>
						))}
						{gate.viewerNote && <MetaLine as="p" size="xs" items={[gate.viewerNote]} />}
					</div>
				)}
				{/* #endregion */}

				{/* #region The toolbar — not over the proposals, nor over an empty view */}
				{!onProposals && read && inView.length > 0 && (
					<div class="mem-bar wsp-projects__bar">
						<ProjectsToolbar
							query={query}
							status={status}
							sort={sort}
							dir={dir}
							statusOptions={statuses}
							sortOptions={sortOptions(seesMoney)}
						/>
					</div>
				)}
				{/* #endregion */}

				{/* #region The body */}
				<div
					ref={bodyRef}
					class="fx-workspace wsp-projects__body"
					id={SUB_VIEW_PANEL_ID}
					{...panel}
				>
					{onProposals
						? (
							<ProposalsView
								rows={proposals.value ? teamProposals(proposals.value, ws.id) : null}
								error={proposalsError.value}
								loading={loadingProposals.value}
								withdrawing={withdrawing.value}
								notice={withdrawNotice.value}
								onRetry={() => void loadProposals()}
								onWithdraw={askWithdraw}
							/>
						)
						: !read
						? (
							<EmptyState
								class="wsp-projects__empty"
								icon={<Icon name="projects" size="xl" />}
								heading={2}
								title="Projects couldn't be loaded"
								description={props.projects.error ?? "Try again in a moment."}
								actions={
									<Button
										severity="neutral"
										variant="outlined"
										rounded
										label="Try again"
										onClick={() => globalThis.location.reload()}
									/>
								}
							/>
						)
						: inView.length === 0
						? (
							<EmptyState
								class="wsp-projects__empty"
								icon={<Icon name="projects" size="xl" />}
								heading={2}
								title={empty.title}
								description={empty.description}
								actions={empty.action?.kind === "link"
									? (
										// The gate's Invite member is the page's one fill while it stands.
										gate && bandFilledCount(gate) > 0
											? (
												<Button
													href={empty.action.href}
													severity="neutral"
													variant="outlined"
													rounded
													label={empty.action.label}
												/>
											)
											: <Button href={empty.action.href} rounded label={empty.action.label} />
									)
									: empty.action?.kind === "create"
									? (
										<Button
											structural
											rounded
											label={empty.action.label}
											onClick={() => (createOpen.value = true)}
										/>
									)
									: undefined}
							/>
						)
						: rows.length === 0
						? <p class="wsp-projects__nomatch" role="status">{NO_MATCH}</p>
						: grid
						? (
							<Grid
								minChildWidth={`${projectsZoom.gridColWidth(projectsZoom.displayZoom.value)}px`}
								fit="exact"
								maxCols={4}
								gap="var(--space-4)"
							>
								{rows.map((project) => (
									<ProjectCard
										key={project.slug}
										project={project}
										kind={ws.kind}
										seesMoney={seesMoney}
										selected={picked === project.slug}
										menu={projectMenu(project, onCopied)}
										onOpen={() => selectProject(project.slug)}
									/>
								))}
							</Grid>
						)
						: (
							<ProjectsTable
								kind={ws.kind}
								projects={rows}
								seesMoney={seesMoney}
								selected={picked}
								menuFor={(project: EntityProject) => projectMenu(project, onCopied)}
								onOpen={(project) => selectProject(project.slug)}
							/>
						)}
				</div>
				{/* #endregion */}
			</section>

			{/* #region Overlays — each BodyPortal-mounted by its own component */}
			{team && (
				<ConfirmDialog
					visible={confirmOpen}
					header="Withdraw this proposal?"
					message={withdrawFor.value ? withdrawConfirmMessage(withdrawFor.value) : ""}
					acceptLabel="Withdraw"
					rejectLabel="Keep it"
					acceptSeverity="danger"
					onAccept={() => void withdraw()}
				/>
			)}
			{canInvite && <InviteModal workspace={ws} onUpdated={adopt} />}
			{canCreate && (
				<ProjectCreateModal
					open={createOpen.value}
					initialType="pipeline"
					defaultCurrency={ws.finance.available.currency}
					scopeId={ws.id}
					billedTo={{ id: ws.id, name: ws.name }}
					onClose={() => (createOpen.value = false)}
					onCreated={(slug) => {
						createOpen.value = false;
						globalThis.location.assign(`/projects/${encodeURIComponent(slug)}`);
					}}
				/>
			)}
			{toastMounted.value ? <Toast position="bottom-center" /> : null}
			{/* #endregion */}
		</div>
	);
}

// #region Proposals
/** The proposals list's heading — focus's last resort once no row is left to take it. */
const PROPOSALS_TITLE_ID = "wsp-proposals-title";
/** How often a pending focus move is retried while the closing confirm still holds the page. */
const FOCUS_RETRY_MS = 50;
/** How many times — about a second in a painted tab. */
const FOCUS_RETRIES = 20;

/** A row's Withdraw button, by the row's proposal id. */
function withdrawButton(id: string): HTMLElement | null {
	return document.querySelector<HTMLElement>(
		`[data-proposal="${CSS.escape(id)}"] .wsp-proposals__action:not([disabled])`,
	);
}

/**
 * Whether keyboard focus has nowhere to be: on the body, on a node that left the page or went
 * disabled, inside an `inert` page, or still in the closing confirm.
 */
function focusLost(): boolean {
	const active = document.activeElement as HTMLElement | null;
	return !active || active === document.body || !active.isConnected ||
		(active as HTMLButtonElement).disabled === true || active.closest("[inert]") !== null ||
		active.closest('[role="alertdialog"]') !== null;
}

/**
 * Move focus to `pick()`'s element once the page is live again — retried on a timer (a hidden tab never
 * paints a frame), and only while focus is lost, so a reader who has moved on keeps their place.
 */
function focusWhenLive(pick: () => HTMLElement | null): void {
	const attempt = (left: number) => {
		if (!focusLost()) return;
		const target = pick();
		if (target && target.closest("[inert]") === null) {
			target.focus();
			if (document.activeElement === target) return;
		}
		if (left > 0) setTimeout(() => attempt(left - 1), FOCUS_RETRY_MS);
	};
	setTimeout(() => attempt(FOCUS_RETRIES), 0);
}

interface ProposalsViewProps {
	/** The team's pending proposals; `null` while the first read is outstanding. */
	rows: ProposalRowModel[] | null;
	error: string | null;
	loading: boolean;
	/** The id of the proposal being withdrawn. */
	withdrawing: string | null;
	notice: WithdrawNotice | null;
	onRetry: () => void;
	onWithdraw: (row: ProposalRowModel) => void;
}

/**
 * The team's proposals awaiting a client's answer, each with its one row action. An empty list is one
 * sentence: the footer rig's Browse projects is the way to find more.
 */
function ProposalsView(props: ProposalsViewProps): JSX.Element {
	const { rows } = props;
	const facts = rows ? proposalsSummary(rows) : [];
	return (
		<div class="wsp-proposals-view">
			<div class="wsp-proposals-view__head">
				<h2 class="wsp-proposals-view__title" id={PROPOSALS_TITLE_ID} tabIndex={-1}>
					Awaiting a reply
				</h2>
				{facts.length > 0 && (
					<MetaLine as="span" size="xs" items={facts.map((text) => ({ text, tabular: true }))} />
				)}
			</div>
			{props.error
				? (
					<InlineNotice
						class="wsp-proposals__notice"
						align="start"
						text={props.error}
						actionLabel="Try again"
						onAction={props.onRetry}
						busy={props.loading}
					/>
				)
				: rows === null
				? (
					<InlineNotice
						class="wsp-proposals__notice"
						align="start"
						text="Reading the team's proposals…"
						busy
					/>
				)
				: rows.length === 0
				? (
					<p class="wsp-projects__nomatch" role="status">
						No proposals are waiting on a client. The team's applications appear here until they're
						answered.
					</p>
				)
				: (
					<ul class="wsp-proposals" aria-labelledby={PROPOSALS_TITLE_ID}>
						{rows.map((row) => (
							<li key={row.id} class="wsp-proposals__row" data-proposal={row.id}>
								<div class="wsp-proposals__text">
									<a class="wsp-proposals__title" href={row.href}>{row.title}</a>
									<MetaLine
										as="p"
										size="xs"
										class="wsp-proposals__meta"
										items={row.meta.map((text) => ({ text, tabular: true }))}
									/>
								</div>
								{row.canWithdraw && (
									<Button
										class="wsp-proposals__action"
										variant="text"
										size="sm"
										label="Withdraw"
										aria-label={row.withdrawLabel}
										loading={props.withdrawing === row.id}
										onClick={() => props.onWithdraw(row)}
									/>
								)}
							</li>
						))}
					</ul>
				)}
			{props.notice && (
				<InlineNotice
					class="wsp-proposals__notice wsp-proposals__notice--result"
					align="start"
					assertive={!props.notice.ok}
					text={props.notice.text}
				/>
			)}
		</div>
	);
}
// #endregion
