import type { CataloguePage, ListingSummary } from "@projective/types/catalogue";
import {
	workspaceHref,
	type WorkspaceKind,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import { apiFetch } from "@web/utils/api-client.ts";
import { buildListQuery } from "@web/features/catalogue/core/CatalogueService.ts";
import { listingHref } from "@web/features/catalogue/core/catalogue-model.ts";
import type { CatalogueResult } from "@web/features/catalogue/types/results.ts";
import { ProjectSidebarService } from "@web/features/projects/core/ProjectSidebarService.ts";
import { DEFAULT_PROJECT_PARAMS } from "@web/features/projects/core/projects-state.ts";
import { projectMenuHref } from "@web/features/projects/core/project-menu.ts";
import type { ProjectSummary } from "@web/features/projects/types/projects-types.ts";
import { WorkspaceService } from "@web/features/workspaces/core/WorkspaceService.ts";
import {
	NAV_SECTION_LIMIT,
	type NavReadSection,
	type NavSectionList,
	type NavSectionRow,
} from "./nav-sections.ts";

/**
 * nav-section-reads — the rows of the rail's sub-menus, over the reads each destination already has.
 * Loaded on demand (`NavSectionRows`), so the rail ships none of these services to a reader who opens
 * no section. Every read throws on failure: the query cache keeps answers and never a refusal.
 */

// #region Rows
function capped(rows: NavSectionRow[], total: number): NavSectionList {
	return { rows: rows.slice(0, NAV_SECTION_LIMIT), more: total > NAV_SECTION_LIMIT };
}

/** The most recently active projects, in the `/projects` lane's own default order. */
export function projectRows(items: readonly ProjectSummary[]): NavSectionList {
	return capped(
		items.map((project) => ({
			key: project.id,
			href: projectMenuHref(project.slug),
			title: project.title,
			image: project.owner.avatar,
			dot: project.unread || Boolean(project.activity),
			entity: { section: "projects", project },
		})),
		items.length,
	);
}

/** Listings that need the seller. All of them carry the dot: that is why they are listed. */
export function listingRows(items: readonly ListingSummary[], total: number): NavSectionList {
	return capped(
		items.map((listing) => ({
			key: listing.id,
			href: listingHref(listing.id),
			title: listing.title,
			image: listing.cover,
			dot: listing.needsAttention,
			entity: { section: "catalogue", listing },
		})),
		total,
	);
}

/** The reader's live teams or businesses: the one acted as, then those with news, then the roster's order. */
export function workspaceRows(items: readonly WorkspaceSummary[]): NavSectionList {
	const rank = (w: WorkspaceSummary): number => (w.isActing ? 0 : w.hasUpdate ? 1 : 2);
	const live = items.filter((w) => w.status !== "archived").sort((a, b) => rank(a) - rank(b));
	return capped(
		live.map((workspace) => ({
			key: workspace.id,
			href: workspaceHref(workspace.kind, workspace.handle),
			title: workspace.name,
			image: workspace.avatar || null,
			dot: workspace.hasUpdate,
			entity: { section: workspace.kind === "team" ? "teams" : "business", workspace },
		})),
		live.length,
	);
}
// #endregion

// #region Reads
/** What failed, for the thrown error the query cache reports. */
function failed(section: NavReadSection, message: string | null | undefined): Error {
	return new Error(`rail ${section}: ${message ?? "no answer"}`);
}

async function readProjects(): Promise<NavSectionList> {
	const res = await ProjectSidebarService.list(DEFAULT_PROJECT_PARAMS);
	if (!res.ok || !res.data) throw failed("projects", res.message);
	return projectRows(res.data.items);
}

/**
 * The acting seller's listings that need attention. It asks the route directly because
 * `CatalogueService.list` follows the page's own scope, and on a team's catalogue page the rail still
 * speaks for the acting seller.
 */
async function readListings(): Promise<NavSectionList> {
	const query = buildListQuery({
		status: ["published", "paused", "draft"],
		needsAttention: true,
		sort: "recent",
		limit: NAV_SECTION_LIMIT,
	});
	const res = await apiFetch(`/api/catalogue/list?${query}`, {
		headers: { accept: "application/json" },
	});
	const body = await res.json().catch(() => null) as
		| CatalogueResult<{ page: CataloguePage }>
		| null;
	if (!body?.ok || !body.data) throw failed("catalogue", body?.message);
	return listingRows(body.data.page.items, body.data.page.total);
}

async function readWorkspaces(kind: WorkspaceKind): Promise<NavSectionList> {
	const res = await WorkspaceService.roster(kind);
	if (!res.ok || !res.data) throw failed(kind === "team" ? "teams" : "business", res.message);
	return workspaceRows(res.data.items);
}

/** Read one section's rows. */
export function readNavSection(section: NavReadSection): Promise<NavSectionList> {
	switch (section) {
		case "projects":
			return readProjects();
		case "catalogue":
			return readListings();
		case "teams":
			return readWorkspaces("team");
		case "business":
			return readWorkspaces("business");
	}
}
// #endregion
