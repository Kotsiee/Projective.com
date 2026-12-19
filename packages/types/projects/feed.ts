import { z } from "zod";
import { ContextType } from "../auth/mod.ts";
import {
	EngagementKind,
	ProjectFormat,
	ProjectStatus,
	type ProjectSummary,
	ProjectViewerRole,
} from "./summary.ts";

/**
 * projects.feed — the Zod SSOT for `/projects` middle-nav feed QUERY state and the shape of the
 * grouped, context-scoped payload the fat {@link ProjectBackendService} returns.
 *
 * `ProjectFeedParams` is the normalised query the route parser produces and the service consumes;
 * `ProjectFeedPayload` is the cross-boundary DTO the feed island renders. Kept here (not in the app
 * feature) so the app and the backend package share one definition (mirrors `explore/discovery.ts`).
 */

// #region Query state
/**
 * Feed scope. `context` shows only the actively-selected workspace's engagements (the Implicit User
 * Context rule); `global` is the Sovereign "Show My Global Involvement" escape hatch — every
 * engagement the underlying account touches, across all profiles.
 */
export const ProjectScope = z.enum(["context", "global"]);
export type ProjectScope = z.infer<typeof ProjectScope>;

/** Sort key for the feed. `priority` surfaces unread/active first; `recent` is the default. */
export const ProjectSort = z.enum(["recent", "priority", "alphabetical"]);
export type ProjectSort = z.infer<typeof ProjectSort>;

/** Sort direction for the feed; each {@link ProjectSort} key has a natural one. */
export const ProjectSortDir = z.enum(["asc", "desc"]);
export type ProjectSortDir = z.infer<typeof ProjectSortDir>;

/** The direction a sort key reads in by default: newest / most urgent first, names A–Z. */
export function defaultProjectSortDir(sort: ProjectSort): ProjectSortDir {
	return sort === "alphabetical" ? "asc" : "desc";
}

/**
 * The permanent high-frequency quick-filters in the utility row. `starred`/`unread` narrow on the
 * boolean flags; the three `*_ticket`/`*_requested`/`*_review` keys narrow on {@link ProjectActivity}
 * (OR-combined with each other and with {@link ProjectRequestFilter}).
 */
export const ProjectQuickFilter = z.enum([
	"starred",
	"unread",
	"new_ticket",
	"revision_requested",
	"pending_review",
]);
export type ProjectQuickFilter = z.infer<typeof ProjectQuickFilter>;

/**
 * Ingestion / request toggles (they live in the sidebar footer, not the utility row): surface
 * engagements awaiting the viewer's acceptance. `client_invite` = an incoming hire request from a
 * client; `service_request` = a paid service purchase awaiting the provider's vetting. Both narrow on
 * {@link ProjectActivity} and OR-combine with the activity quick-filters.
 */
export const ProjectRequestFilter = z.enum(["client_invite", "service_request"]);
export type ProjectRequestFilter = z.infer<typeof ProjectRequestFilter>;

/**
 * The top-level view split shown as tabs at the head of the feed: client-architected **projects**
 * vs. provider-side **client engagements**. Maps to {@link EngagementKind} (`projects` → `project`,
 * `engagements` → `service`); it is a view mode, not a filter, so it never counts toward "dirty".
 */
export const ProjectView = z.enum(["projects", "engagements"]);
export type ProjectView = z.infer<typeof ProjectView>;

/**
 * The involvement (ownership) axis — a prominent primary control (not a popover facet), orthogonal to
 * the {@link ProjectView} tab. It separates the two sides of the acting user's engagements:
 *  - `owner`  — engagements the actor **owns / commissions / administers** (viewer role owner · admin ·
 *    client). Projects can be owned by an individual or a business.
 *  - `worker` — engagements the actor **performs work on** as a freelancer / contributor (viewer role
 *    freelancer · member).
 *  - `all`    — no ownership narrowing (the resting default).
 *
 * Designed so a freelancer who both owns projects (as a client) and works on other clients' projects
 * can cleanly split the two. Like {@link ProjectView} it is resting view state, not a "dirty" filter.
 */
export const ProjectInvolvement = z.enum(["all", "owner", "worker"]);
export type ProjectInvolvement = z.infer<typeof ProjectInvolvement>;

/** The viewer roles that read as the OWNER side of an engagement (owner · admin · client). */
const OWNER_VIEWER_ROLES: readonly ProjectViewerRole[] = ["owner", "admin", "client"];

/** Whether a viewer role is an ownership/authority role (owner · admin · client) vs. a worker role. */
export function isOwnerRole(role: ProjectViewerRole): boolean {
	return OWNER_VIEWER_ROLES.includes(role);
}

/**
 * Which feed view a row belongs to, from the viewer's side (Decision #427). `engagements` (Services) is
 * the provider's: the services they deliver. A service the viewer BOUGHT is work they commissioned,
 * so it sits under `projects` with the rest of it — a client-only account has no Services tab at all.
 */
export function feedViewOf(row: Pick<ProjectSummary, "kind" | "viewerRole">): ProjectView {
	return row.kind === "service" && row.viewerRole !== "client" ? "engagements" : "projects";
}

/**
 * Whether the lane and feed offer this viewer "Archive project". Never on a freelancer's service
 * (Decision #427): its client reads it and leaves through the listing's Remove draft, and its seller
 * may not archive what the client's money is held in (`set_project_status`). On a brief the server
 * still refuses while any escrow is held or reserved (`PF409`, Decision #467), and the surface offers
 * Cancel in its place.
 */
export function canArchiveEngagement(kind: EngagementKind, role: ProjectViewerRole): boolean {
	return kind !== "service" && isOwnerRole(role);
}

/**
 * Whether the lane and feed offer this viewer "Duplicate" and "Delete permanently" (Decision #779): the
 * owner side of a brief, never a service, whose terms are its seller's. Delete then asks
 * `projects.project_deletability`, and a project something outside the owner's side depends on is
 * archived or cancelled instead.
 */
export function canCopyOrDeleteEngagement(kind: EngagementKind, role: ProjectViewerRole): boolean {
	return kind !== "service" && isOwnerRole(role);
}

/**
 * Whether Delete stands in for Cancel and Archive in a menu (Decision #779): a draft brief its owner
 * side may delete has no work or hire for Cancel or Archive to protect, so the menu offers Delete alone.
 * Should the server still find something that keeps it (someone invited onto the draft), the delete
 * dialog offers Cancel or Archive in its place.
 */
export function deleteReplacesArchive(
	kind: EngagementKind,
	role: ProjectViewerRole,
	status: ProjectStatus,
): boolean {
	return canCopyOrDeleteEngagement(kind, role) && status === "draft";
}

/**
 * Whether the lane and feed offer this viewer "Cancel" (Decisions #456, #467): the client side of an
 * engagement that has not ended — a bought service's client, or a brief's owner side (owner · admin
 * · client). Cancelling settles whatever it holds first (`projects.cancel_project`); a provider never
 * cancels what the client's money is held in.
 */
export function canCancelEngagement(
	kind: EngagementKind,
	role: ProjectViewerRole,
	status: ProjectStatus,
): boolean {
	if (status === "completed" || status === "cancelled" || status === "archived") return false;
	return kind === "service" ? role === "client" : isOwnerRole(role);
}

/**
 * Whether the lane offers this viewer "Reopen" (EX1, Decision #546): the same client side as
 * {@link canCancelEngagement}, on a `completed` engagement only. A completed engagement takes no new
 * escrow, so extending it starts by reopening it (`projects.reopen_project`, which re-checks review
 * authority).
 */
export function canReopenEngagement(
	kind: EngagementKind,
	role: ProjectViewerRole,
	status: ProjectStatus,
): boolean {
	if (status !== "completed") return false;
	return kind === "service" ? role === "client" : isOwnerRole(role);
}

/** Whether a viewer role satisfies the chosen {@link ProjectInvolvement} axis (`all` always passes). */
export function matchesInvolvement(
	role: ProjectViewerRole,
	involvement: ProjectInvolvement,
): boolean {
	if (involvement === "all") return true;
	return involvement === "owner" ? isOwnerRole(role) : !isOwnerRole(role);
}

/**
 * The normalised query behind the `/projects` feed. This whole object is what gets cached per
 * context id (client-side, partitioned) so filters reload exactly as the actor left them.
 */
export const ProjectFeedParamsSchema = z.object({
	/** Free-text search over title / counterparty / scope label. */
	q: z.string(),
	/** Top-level view tab — Projects vs Client Engagements. */
	view: ProjectView,
	/** Ownership axis — owner/client/admin engagements vs. worker/contributor engagements. */
	involvement: ProjectInvolvement,
	sort: ProjectSort,
	/** Direction of {@link sort}; its natural direction when the URL names none. */
	dir: ProjectSortDir,
	scope: ProjectScope,
	/**
	 * When scoping to a SPECIFIC tenant (a Team/Business/Enterprise toggle) rather than the active
	 * one, the chosen workspace. `null` = the actor's active context (scope `context`) or irrelevant
	 * (scope `global`).
	 */
	scopeType: ContextType.nullable(),
	/** The chosen workspace id paired with {@link scopeType}; `""` = active/all. */
	scopeId: z.string().max(64),
	/**
	 * Explicit multi-workspace selection — the ids chosen in the filter popover's workspace tag-combo.
	 * Empty (`[]`) falls back to {@link scope}/active-context resolution; when non-empty, the feed shows
	 * only these workspaces' engagements (and `scope` `global` still overrides to span everything).
	 */
	workspaces: z.array(z.string().max(64)),
	/** Role facet — restrict to engagements where the actor holds one of these roles. */
	roles: z.array(ProjectViewerRole),
	/** Work-flow facet (pipeline / one-off / session). */
	formats: z.array(ProjectFormat),
	/** Lifecycle facet. */
	statuses: z.array(ProjectStatus),
	/** Project vs service facet. */
	kinds: z.array(EngagementKind),
	/** Sticky high-frequency toggles (starred / unread / activity-based). */
	quick: z.array(ProjectQuickFilter),
	/** Ingestion toggles (incoming hire requests / paid service requests awaiting acceptance). */
	requests: z.array(ProjectRequestFilter),
	/**
	 * "Clients by Service Provider" — isolate the clients engaged through a single service. `""` = all.
	 * Freelancer-scope control (PRODUCT_SPEC §Projects & Services); ignored for non-provider actors.
	 */
	serviceId: z.string().max(64),
});
export type ProjectFeedParams = z.infer<typeof ProjectFeedParamsSchema>;
// #endregion

// #region Result grouping
/** One context-scoped section of the feed (the matrix groups rows by owning workspace). */
export const ProjectGroupSchema = z.object({
	key: z.string(),
	title: z.string(),
	scopeType: ContextType,
	scopeId: z.string().max(64),
});
export type ProjectGroup = z.infer<typeof ProjectGroupSchema>;
// #endregion

// #region Filter-panel option shapes (drive the scope/service dropdown matrices)
/**
 * A workspace the actor belongs to — one option in the context-scope matrix (the Team/Business/Org
 * toggles + "Show All"). Derived server-side from the actor's memberships.
 */
export interface ScopeOption {
	/** The context id (tenant id, or the user id for personal). */
	id: string;
	type: ContextType;
	label: string;
	handle: string | null;
	/** The actor's role in this workspace. */
	role: ProjectViewerRole;
	/** How many engagements the actor has in this workspace (a muted count next to the toggle). */
	count: number;
}

/** A service the actor provides — one option in the "Filter Clients for Service [X]" dropdown. */
export interface ServiceOption {
	id: string;
	name: string;
	/** Distinct clients engaged through this service. */
	clientCount: number;
}
// #endregion

// #region Transport payload (cross-boundary DTO)
/** The `/api/projects/list` payload — the grouped, context-scoped feed the island renders. */
export interface ProjectFeedPayload {
	/** Real match count (drives the "N engagements" line). */
	count: number;
	/**
	 * How many engagements in the current view + scope are awaiting the viewer's acceptance (activity
	 * `client_invite` or `service_request`) — the count badge on the footer's Incoming button. Computed
	 * independently of the active facet/quick/request filters so the badge is stable as the user filters.
	 */
	incomingCount: number;
	/** The matched rows (flat; the island groups by {@link ProjectFeedPayload.groups} when present). */
	items: ProjectSummary[];
	/** Context sections in display order; empty when a single scope is isolated. */
	groups: ProjectGroup[];
	/** Every workspace the actor belongs to, for the scope matrix. */
	scopes: ScopeOption[];
	/** The actor's provider services, for the client-by-service filter (empty for non-providers). */
	services: ServiceOption[];
}
// #endregion
