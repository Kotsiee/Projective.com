import type { MetaLineEntry } from "@ui/display/core/meta-line.tsx";
import type { MenuItem } from "@ui/types/mod.ts";
import { composeMenu, linkActionItems, linkOpenItem } from "@ui/navigation/core/link-actions.ts";
import type { ProposalAllowanceStatus } from "@projective/types/finance";
import type { MoneyView } from "@projective/types/finance";
import { STAGE_DISPLAY_LABEL } from "@projective/types/projects";
import type {
	EntityProject,
	EntityProjectPerson,
	EntityProjectsRead,
	EntityProjectStatus,
	WorkspaceCapability,
	WorkspaceKind,
	WorkspaceStatus,
} from "@projective/types/workspace";
import { FIND_PROJECTS_HREF, formatWi, projectHref } from "./projects-model.ts";
import {
	PROJECTS_ACTIVE,
	PROJECTS_COMMISSIONED,
	PROJECTS_DRAFTS,
	PROJECTS_PROPOSALS,
} from "./sub-views.ts";

/**
 * entity-projects-model — every rule the console's Projects module composes for both kinds (Decision
 * #724), as pure functions over `org.get_workspace_projects`: which projects a view holds, the
 * toolbar's search · status · sort and their address, the table's and the cards' facts, the row menu,
 * the empty state and its one CTA, the selection peek, and the facts the footer rig and the header band
 * read from the same request.
 *
 * The islands only paint what this returns, so the rules the module is judged by — money only for a
 * Finance holder, a sort that never ranks a missing date or value above a real one, one CTA per empty
 * view, Open board only where a board exists — are unit-tested here (`entity-projects-model.test.ts`).
 *
 * CSS-free and DOM-free (no `@projective/ui` barrel), so `deno test`, the SSR slot resolvers and the
 * islands all load it directly.
 */

// #region Address
/** The query parameter that names the project the peek stands open on. */
export const PROJECT_PARAM = "project";

/** `search` with `?project=` set to `slug`, or dropped for `null`; every other parameter kept. */
export function projectSearch(search: string, slug: string | null): string {
	const params = new URLSearchParams(search);
	if (slug) params.set(PROJECT_PARAM, slug);
	else params.delete(PROJECT_PARAM);
	const next = params.toString();
	return next ? `?${next}` : "";
}

/** The project slug an address names, or `null` when it names none. */
export function projectOfSearch(search: string): string | null {
	const slug = new URLSearchParams(search).get(PROJECT_PARAM)?.trim() ?? "";
	return /^prj-[a-z0-9]+$/.test(slug) ? slug : null;
}

/** The class the peek's slide-over carries below 1280px — the hand-off's "is it gone yet" probe. */
export const PEEK_SHEET_CLASS = "wsp-peek-sheet";
// #endregion

// #region Views
/** Whether a view is the team's proposals — read in the browser, with no zoom and no project rows. */
export function isProposalsView(view: string | null): boolean {
	return view === PROJECTS_PROPOSALS;
}

/**
 * The projects a view holds: a team's Active holds every project it is seated on; a business's
 * Commissioned every project billed to it but its drafts, and Drafts only those. The read already left
 * drafts out for a viewer without `manage_projects`, so nothing here re-checks a capability.
 */
export function projectsInView(
	projects: readonly EntityProject[],
	view: string | null,
): EntityProject[] {
	if (view === PROJECTS_DRAFTS) return projects.filter((p) => p.status === "draft");
	if (view === PROJECTS_COMMISSIONED) return projects.filter((p) => p.status !== "draft");
	return [...projects];
}

/**
 * The project views whose collection is empty — the facts the footer rig reads, so on an empty view
 * the canvas's empty state carries the module's one CTA and the rig drops its duplicate and its zoom.
 * A team's Proposals is read in the browser, so it is never listed.
 */
export function emptyProjectViews(kind: WorkspaceKind, read: EntityProjectsRead | null): string[] {
	if (!read) return [];
	const views = kind === "team" ? [PROJECTS_ACTIVE] : [PROJECTS_COMMISSIONED, PROJECTS_DRAFTS];
	return views.filter((view) =>
		(view !== PROJECTS_DRAFTS || read.seesDrafts) &&
		projectsInView(read.projects, view).length === 0
	);
}

/**
 * Whether the viewer may create a project billed to this business from its console: a business, a
 * `manage_projects` holder, published — the three `projects.create_project` checks, asked here so a
 * Create that would be refused is never drawn.
 */
export function mayCreateProject(
	kind: WorkspaceKind,
	capabilities: readonly WorkspaceCapability[],
	status: WorkspaceStatus,
): boolean {
	return kind === "business" && status === "active" && capabilities.includes("manage_projects");
}
// #endregion

// #region The toolbar — search, status, sort, and their address
/** The sorts the toolbar offers. */
export type ProjectsSort = "activity" | "due" | "value";
/** A sort direction. */
export type SortDir = "asc" | "desc";

/** A sort's words. */
export const SORT_LABEL: Record<ProjectsSort, string> = {
	activity: "Last activity",
	due: "Due date",
	value: "Value",
};

/** Each sort's natural first direction: newest activity, soonest due, largest value. */
export const SORT_DEFAULT_DIR: Record<ProjectsSort, SortDir> = {
	activity: "desc",
	due: "asc",
	value: "desc",
};

/** The default sort — the module's landing order. */
export const DEFAULT_SORT: ProjectsSort = "activity";

/** The sorts a viewer is offered — Value only to a Finance holder, who is the only one given it. */
export function sortOptions(seesMoney: boolean): Array<{ value: ProjectsSort; label: string }> {
	const keys: ProjectsSort[] = seesMoney ? ["activity", "due", "value"] : ["activity", "due"];
	return keys.map((value) => ({ value, label: SORT_LABEL[value] }));
}

/** The toolbar's state — what the address carries as `?q=` · `?status=` · `?sort=` · `?dir=`. */
export interface ProjectsQuery {
	/** The search, as typed. */
	q: string;
	/** A lifecycle status, or `""` for every status. */
	status: EntityProjectStatus | "";
	sort: ProjectsSort;
	dir: SortDir;
}

const STATUSES: readonly EntityProjectStatus[] = [
	"active",
	"on_hold",
	"draft",
	"completed",
	"cancelled",
];

/**
 * The toolbar's state an address carries. Anything unrecognised reads as the default — never an error
 * — and Value reads as the default for a viewer who is not given money.
 */
export function parseProjectsQuery(search: string, seesMoney: boolean): ProjectsQuery {
	const params = new URLSearchParams(search);
	const rawStatus = params.get("status") ?? "";
	const status = (STATUSES as readonly string[]).includes(rawStatus)
		? rawStatus as EntityProjectStatus
		: "";
	const rawSort = params.get("sort") ?? "";
	const offered = sortOptions(seesMoney).map((o) => o.value as string);
	const sort = offered.includes(rawSort) ? rawSort as ProjectsSort : DEFAULT_SORT;
	const rawDir = params.get("dir");
	const dir: SortDir = rawDir === "asc" || rawDir === "desc" ? rawDir : SORT_DEFAULT_DIR[sort];
	return { q: (params.get("q") ?? "").slice(0, 120), status, sort, dir };
}

/**
 * `search` with the toolbar's state written in, each default dropped so the landing view keeps its bare
 * address; every other parameter (`?view=`, `?project=`) kept.
 */
export function projectsQuerySearch(search: string, query: ProjectsQuery): string {
	const params = new URLSearchParams(search);
	const q = query.q.trim();
	if (q) params.set("q", q);
	else params.delete("q");
	if (query.status) params.set("status", query.status);
	else params.delete("status");
	if (query.sort !== DEFAULT_SORT) params.set("sort", query.sort);
	else params.delete("sort");
	if (query.dir !== SORT_DEFAULT_DIR[query.sort]) params.set("dir", query.dir);
	else params.delete("dir");
	const next = params.toString();
	return next ? `?${next}` : "";
}

/** A status's words in the status filter. */
export const STATUS_FILTER_LABEL: Record<EntityProjectStatus, string> = {
	active: "Active",
	on_hold: "On hold",
	draft: "Draft",
	completed: "Completed",
	cancelled: "Cancelled",
};

/**
 * The status filter's choices — "All statuses", then each status the view actually holds, in lifecycle
 * order — or none when the view holds fewer than two (a filter that can only empty the list is noise).
 */
export function statusOptions(
	rows: readonly EntityProject[],
): Array<{ value: EntityProjectStatus | ""; label: string }> {
	const present = new Set(rows.map((p) => p.status));
	const statuses = STATUSES.filter((s) => present.has(s));
	if (statuses.length < 2) return [];
	return [
		{ value: "", label: "All statuses" },
		...statuses.map((value) => ({ value, label: STATUS_FILTER_LABEL[value] })),
	];
}

/** The text a search matches: the title, the counterparties and the people on it. */
function haystack(project: EntityProject): string {
	return [
		project.title,
		...project.counterparties.map((c) => c.name),
		...project.assignees.flatMap((a) => [a.name, `@${a.handle}`]),
	].join(" ").toLocaleLowerCase("en-GB");
}

/** The rows the search and the status keep. */
export function filterProjects(
	rows: readonly EntityProject[],
	query: Pick<ProjectsQuery, "q" | "status">,
): EntityProject[] {
	const terms = query.q.trim().toLocaleLowerCase("en-GB").split(/\s+/).filter(Boolean);
	return rows.filter((p) =>
		(!query.status || p.status === query.status) &&
		(terms.length === 0 || terms.every((t) => haystack(p).includes(t)))
	);
}

/** The time of an ISO instant, or `null` for an absent or unreadable one. */
function timeOf(iso: string | null): number | null {
	if (!iso) return null;
	const at = Date.parse(iso);
	return Number.isFinite(at) ? at : null;
}

/**
 * The rows in the toolbar's order. A project with no due date or no value sorts after every one that
 * has it, in either direction — a missing fact never outranks a real one. Value compares within a
 * currency and groups currencies by code: minor units of two currencies are not one scale. Ties fall
 * back to the newest activity, then the title, so the order is total.
 */
export function sortProjects(
	rows: readonly EntityProject[],
	sort: ProjectsSort,
	dir: SortDir,
): EntityProject[] {
	const sign = dir === "asc" ? 1 : -1;
	const byActivity = (a: EntityProject, b: EntityProject) =>
		(timeOf(b.lastActivityAt) ?? 0) - (timeOf(a.lastActivityAt) ?? 0) ||
		a.title.localeCompare(b.title, "en-GB");
	return [...rows].sort((a, b) => {
		if (sort === "activity") {
			const d = (timeOf(a.lastActivityAt) ?? 0) - (timeOf(b.lastActivityAt) ?? 0);
			return d !== 0 ? d * sign : a.title.localeCompare(b.title, "en-GB");
		}
		if (sort === "due") {
			const x = timeOf(a.dueAt);
			const y = timeOf(b.dueAt);
			if (x === null || y === null) return x === y ? byActivity(a, b) : x === null ? 1 : -1;
			return (x - y) * sign || byActivity(a, b);
		}
		const x = a.value;
		const y = b.value;
		if (!x || !y) return x === y ? byActivity(a, b) : !x ? 1 : -1;
		if (x.currency !== y.currency) return x.currency.localeCompare(y.currency);
		return (x.minor - y.minor) * sign || byActivity(a, b);
	});
}
// #endregion

// #region Row facts
/** A lifecycle `Tag` — the one contained fact on a row (§B.11: lifecycle statuses may be tags). */
export interface StatusTag {
	label: string;
	severity: "success" | "warning" | "info" | "secondary" | "danger";
}

const STATUS_TAG: Record<EntityProjectStatus, StatusTag> = {
	active: { label: "Active", severity: "success" },
	on_hold: { label: "On hold", severity: "warning" },
	draft: { label: "Draft", severity: "secondary" },
	completed: { label: "Completed", severity: "info" },
	cancelled: { label: "Cancelled", severity: "secondary" },
};

/**
 * A project's lifecycle tag. A personal project is never published, so its standing draft reads
 * "Personal" rather than as unfinished business (Decision #208).
 */
export function statusTagOf(project: Pick<EntityProject, "status" | "personal">): StatusTag {
	return project.personal && project.status === "draft"
		? { label: "Personal", severity: "secondary" }
		: STATUS_TAG[project.status];
}

/** Delivered stages over planned stages. */
export interface StageProgress {
	done: number;
	total: number;
	/** `2/5` — the visible, tabular figure. */
	figure: string;
	/** `2 of 5 stages delivered` — what the figure says aloud. */
	label: string;
	/** 0–100, for a meter. */
	percent: number;
}

/** A project's stage burn. A project with no stage yet reads "No stages", never `0/0`. */
export function stageProgress(
	project: Pick<EntityProject, "stagesDone" | "stagesTotal">,
): StageProgress {
	const total = Math.max(0, project.stagesTotal);
	const done = Math.min(Math.max(0, project.stagesDone), total);
	return {
		done,
		total,
		figure: total > 0 ? `${done}/${total}` : "No stages",
		label: total > 0
			? `${done} of ${total} ${total === 1 ? "stage" : "stages"} delivered`
			: "No stages yet",
		percent: total > 0 ? Math.round((done / total) * 100) : 0,
	};
}

/** Σ Wᵢ in flight, as the table and the cards print it (`2.5 Wᵢ`), or `—` with nothing in flight. */
export function workloadText(project: Pick<EntityProject, "wi">): string {
	return project.wi > 0 ? `${formatWi(project.wi)} Wᵢ` : "—";
}

/**
 * Who is on the other side, in one line: a team's client; a business's providers — the first by name,
 * then how many more. `null` while nobody is seated, which a business's row says in words.
 */
export function counterpartyText(project: Pick<EntityProject, "counterparties">): string | null {
	const [first, ...rest] = project.counterparties;
	if (!first) return null;
	return rest.length > 0 ? `${first.name} +${rest.length}` : first.name;
}

/** What a row with nobody on the other side says, by kind. */
export function counterpartyFallback(kind: WorkspaceKind): string {
	return kind === "team" ? "No client yet" : "Not staffed yet";
}

/** A project's meta line on a card: the counterparty, when it was last active, and when it is due. */
export function projectMeta(project: EntityProject, kind: WorkspaceKind): MetaLineEntry[] {
	const out: MetaLineEntry[] = [counterpartyText(project) ?? counterpartyFallback(kind)];
	if (project.lastActivityLabel) out.push(`Updated ${project.lastActivityLabel}`);
	if (project.dueLabel) out.push({ text: `Due ${project.dueLabel}`, tabular: true });
	return out;
}

/**
 * A row's menu — the table's kebab and right-click, and the card's: Open board (a pipeline's only: the
 * board 303s any other format back to the project, Decision #409), Open overview as the split link row
 * (Open · in a new tab · in a new window), then Copy link.
 */
export function projectMenu(
	project: Pick<EntityProject, "slug" | "title" | "format">,
	onCopied?: (ok: boolean) => void,
): MenuItem[] {
	const href = projectHref(project.slug);
	const opens: MenuItem[] = [];
	if (project.format === "pipeline") {
		opens.push(
			linkOpenItem({
				href: `${href}/board`,
				key: "board",
				label: "Open board",
				icon: "board",
				copy: false,
			}),
		);
	}
	opens.push(
		linkOpenItem({ href, key: "overview", label: "Open overview", icon: "dashboard", copy: false }),
	);
	return composeMenu(
		opens,
		linkActionItems({ href, title: project.title, include: ["copy-link"], onCopied }),
	);
}
// #endregion

// #region The peek
/** One stage row in the peek. */
export interface PeekStage {
	slug: string;
	name: string;
	/** The board's display status, in words. */
	status: string;
	/** Done — the row's marker reads it, never colour alone. */
	done: boolean;
	/** The row's facts, middot-separated: blocked, due, the Wᵢ on it against its cap, another's stage. */
	facts: MetaLineEntry[];
	/** Escrow held for the stage, or `null` (money withheld, nothing held, or not this team's stage). */
	held: MoneyView | null;
}

/** One person on the project in the peek. */
export interface PeekPerson {
	handle: string;
	name: string;
	avatar: string;
	/** `2.5 Wᵢ here`. */
	here: string;
	/** `4/5 Wᵢ overall` — a team member's whole load against their cap, or `null` off the team. */
	overall: string | null;
	/** Over their own cap — said in words in {@link overall}, never colour alone. */
	over: boolean;
}

/** The peek's body. */
export interface PeekModel {
	slug: string;
	title: string;
	href: string;
	tag: StatusTag;
	meta: MetaLineEntry[];
	progress: StageProgress;
	stages: PeekStage[];
	people: PeekPerson[];
	/** What the people section says when nobody holds a live ticket. */
	peopleEmpty: string;
	/** Held escrow — only for a Finance holder; `null` hides the section rather than showing a zero. */
	escrow: { total: MoneyView | null; note: string } | null;
}

/** One person, as the peek reads them. */
function peekPerson(person: EntityProjectPerson): PeekPerson {
	const over = person.globalWi !== null && person.wiCap !== null && person.globalWi > person.wiCap;
	return {
		handle: person.handle,
		name: person.name,
		avatar: person.avatar,
		here: `${formatWi(person.wi)} Wᵢ here`,
		overall: person.globalWi !== null && person.wiCap !== null
			? `${formatWi(person.globalWi)}/${formatWi(person.wiCap)} Wᵢ overall${
				over ? " · over cap" : ""
			}`
			: null,
		over,
	};
}

/** The peek for one project. */
export function peekModel(
	project: EntityProject,
	kind: WorkspaceKind,
	seesMoney: boolean,
): PeekModel {
	const stages: PeekStage[] = project.stages.map((stage) => {
		const facts: MetaLineEntry[] = [];
		if (stage.blocked) facts.push("Blocked");
		if (stage.dueLabel) facts.push({ text: `Due ${stage.dueLabel}`, tabular: true });
		if (kind === "team" && !stage.ours) facts.push("Another provider's stage");
		else if (stage.wi !== null && stage.wi > 0) {
			facts.push({
				text: stage.cap !== null
					? `${formatWi(stage.wi)} Wᵢ · cap ${formatWi(stage.cap)} each`
					: `${formatWi(stage.wi)} Wᵢ`,
				tabular: true,
			});
		}
		return {
			slug: stage.slug,
			name: stage.name,
			status: STAGE_DISPLAY_LABEL[stage.status],
			done: stage.status === "completed",
			facts,
			held: seesMoney && stage.held && stage.held.minor > 0 ? stage.held : null,
		};
	});
	const heldStages = stages.filter((s) => s.held).length;
	return {
		slug: project.slug,
		title: project.title,
		href: projectHref(project.slug),
		tag: statusTagOf(project),
		meta: projectMeta(project, kind),
		progress: stageProgress(project),
		stages,
		people: project.assignees.map(peekPerson),
		peopleEmpty: kind === "team"
			? "Nobody on the team holds a live ticket here yet."
			: "Nobody holds a live ticket here yet.",
		escrow: seesMoney
			? {
				total: project.held && project.held.minor > 0 ? project.held : null,
				note: heldStages > 0
					? `Held across ${heldStages} ${heldStages === 1 ? "stage" : "stages"}`
					: "Nothing is held in escrow right now",
			}
			: null,
	};
}
// #endregion

// #region Empty states
/** The one CTA an empty view carries. */
export type EmptyAction =
	| { kind: "link"; label: string; href: string }
	| { kind: "create"; label: string };

/** An empty view: its heading, one sentence under it, and at most one CTA. */
export interface ProjectsEmpty {
	title: string;
	description: string;
	action: EmptyAction | null;
}

/**
 * What an empty view says. A team's Active points at Explore's open projects; a business's views offer
 * Create a project only to a viewer who may create one ({@link mayCreateProject}), and say who can
 * otherwise. The page has one CTA: the footer rig drops its own while the view is empty.
 */
export function projectsEmpty(
	kind: WorkspaceKind,
	view: string | null,
	name: string,
	canCreate: boolean,
): ProjectsEmpty {
	if (kind === "team") {
		return {
			title: "No projects yet",
			description:
				`${name} isn't seated on a project yet. Send a proposal on an open brief; accepted work lands here with its stages and Wᵢ.`,
			action: { kind: "link", label: "Browse open projects", href: FIND_PROJECTS_HREF },
		};
	}
	const create: EmptyAction | null = canCreate
		? { kind: "create", label: "Create a project" }
		: null;
	if (view === PROJECTS_DRAFTS) {
		return {
			title: "No drafts",
			description: `Drafts billed to ${name} wait here until they're published.`,
			action: create,
		};
	}
	return {
		title: "Nothing commissioned yet",
		description: canCreate
			? `Post a brief, split it into stages and staff each one. Projects billed to ${name} appear here.`
			: `Projects billed to ${name} appear here. Someone who manages projects can start one.`,
		action: create,
	};
}

/** What a search or filter that keeps nothing says. */
export const NO_MATCH = "No projects match that.";
// #endregion

// #region The header band's allowance meta
/**
 * A team's proposal allowance as the header band's trailing meta (Decision #724, moved from the
 * former allowance band): the weekly units left of the week's grant, then the anti-burst buffer —
 * `38/50 weekly · 12/12 ready`, each tabular.
 */
export function allowanceCompact(status: ProposalAllowanceStatus | null): MetaLineEntry[] {
	if (!status) return [];
	const out: MetaLineEntry[] = [{
		text: `${status.weeklyRemaining}/${status.weeklyGranted} weekly`,
		tabular: true,
	}];
	if (status.bufferCap > 0) {
		out.push({ text: `${status.bufferUnits}/${status.bufferCap} ready`, tabular: true });
	}
	return out;
}
// #endregion
