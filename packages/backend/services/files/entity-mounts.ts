import type { AssetCrumb, AssetFolder, AssetTreeNode } from "@projective/types/files";
import {
	ENTITY_PROJECTS_LABEL,
	ENTITY_PROJECTS_SEGMENT,
	ENTITY_SHARED_SEGMENT,
	entitySharedLabel,
	folderQueryHref,
	MOUNT_PREFIX,
} from "@projective/types/files";
import { clamp, clampOr } from "../../core/text.ts";
import { fmtSize } from "./asset-row.ts";

/**
 * entity-mounts — the PURE half of a team's or business's console drive mounts (Decision #723): the
 * two read-only roots beside the drive's own library, the folder each engagement shows as, and the
 * trail to a mounted location. Nothing here reads; `live-library.ts` does the reads (the two
 * definers `files.list_entity_projects` and `files.list_shared_with_entity`, then the rows under the
 * caller's own session) and hands the facts here.
 *
 * **Project files** holds one folder per engagement the team delivers or the business commissions,
 * each the flat view of every file stored under that project — attachments and stage submissions
 * alike — read where they live, never copied. **Shared with {entity}** holds the files other people
 * granted to the entity itself through a file's Access tab. Both are read-only here: a project's files
 * are managed in the project, a shared file by its owner.
 */

// #region Facts
/** One engagement the drive mounts, with what the viewer can read under it. */
export interface MountedProject {
	slug: string;
	title: string;
	/** Files stored under the project that the viewer can read. */
	fileCount: number;
	/** Their bytes. */
	sizeBytes: number;
	createdAt: string;
	updatedAt: string;
}

/** The entity whose drive it is. */
export interface MountOwner {
	ownerType: "team" | "business";
	ownerId: string;
	name: string;
}
// #endregion

// #region Tree
/** An engagement's segment under the Project files root: `mnt-{projectSlug}`. */
export function projectMountSegment(slug: string): string {
	return `${MOUNT_PREFIX}${slug}`;
}

/**
 * The drive's two mounted roots, in the order the folder panel draws them beneath the library: Project
 * files (an engagement per child) and Shared with {entity}. Each counts what the viewer can open.
 */
export function entityMountNodes(
	owner: Pick<MountOwner, "name">,
	projects: readonly MountedProject[],
	sharedCount: number,
): AssetTreeNode[] {
	const projectNodes: AssetTreeNode[] = projects.map((p) => ({
		segment: projectMountSegment(p.slug),
		kind: "stage",
		nodeKind: "project",
		label: clampOr(p.title, 200, "Project"),
		sublabel: null,
		folderId: null,
		readOnly: true,
		fileCount: p.fileCount,
		children: [],
	}));
	return [
		{
			segment: ENTITY_PROJECTS_SEGMENT,
			kind: "stage",
			nodeKind: "projects",
			label: ENTITY_PROJECTS_LABEL,
			sublabel: null,
			folderId: null,
			readOnly: true,
			fileCount: projects.reduce((sum, p) => sum + p.fileCount, 0),
			children: projectNodes,
		},
		{
			segment: ENTITY_SHARED_SEGMENT,
			kind: "stage",
			nodeKind: "shared",
			label: clamp(entitySharedLabel(owner.name), 200),
			sublabel: null,
			folderId: null,
			readOnly: true,
			fileCount: sharedCount,
			children: [],
		},
	];
}
// #endregion

// #region Listing
/**
 * An engagement as a folder card under Project files: addressed by its mount segment (the card opens
 * `externalFolderId`, as a connected drive's folder does), counted and sized for the viewer, and never
 * managed here.
 */
export function projectMountFolder(project: MountedProject, owner: MountOwner): AssetFolder {
	const segment = projectMountSegment(project.slug);
	return {
		id: segment,
		name: clampOr(project.title, 200, "Project"),
		parentId: ENTITY_PROJECTS_SEGMENT,
		path: [ENTITY_PROJECTS_SEGMENT],
		ownerType: owner.ownerType,
		ownerId: owner.ownerId,
		source: "supabase",
		externalFolderId: segment,
		visibility: "private",
		color: null,
		itemCount: project.fileCount,
		sizeBytes: project.sizeBytes,
		sizeLabel: clamp(fmtSize(project.sizeBytes), 16),
		shareSlug: null,
		canManage: false,
		createdAt: project.createdAt,
		updatedAt: project.updatedAt,
	};
}

/**
 * The trail to a mounted location on a console drive: the drive's root, then the mount's root, then
 * the engagement when there is one. Every crumb addresses the console route with `?path=`.
 */
export function mountCrumbs(
	base: string,
	owner: Pick<MountOwner, "name">,
	at: { kind: "projects" } | { kind: "project"; slug: string; title: string } | { kind: "shared" },
): AssetCrumb[] {
	const root: AssetCrumb = { id: null, label: clampOr(owner.name, 160, "Drive"), href: base };
	if (at.kind === "shared") {
		return [root, {
			id: ENTITY_SHARED_SEGMENT,
			label: clamp(entitySharedLabel(owner.name), 160),
			href: folderQueryHref(base, [ENTITY_SHARED_SEGMENT]),
		}];
	}
	const projects: AssetCrumb = {
		id: ENTITY_PROJECTS_SEGMENT,
		label: ENTITY_PROJECTS_LABEL,
		href: folderQueryHref(base, [ENTITY_PROJECTS_SEGMENT]),
	};
	if (at.kind === "projects") return [root, projects];
	const segment = projectMountSegment(at.slug);
	return [root, projects, {
		id: segment,
		label: clampOr(at.title, 160, "Project"),
		href: folderQueryHref(base, [ENTITY_PROJECTS_SEGMENT, segment]),
	}];
}

/**
 * Per-project counts and bytes from the stored rows the viewer can read, keyed on the project id
 * each row's `storage_path` is anchored on (`{projectId}/…`, the `project` bucket's layout).
 */
export function rollupByProject(
	rows: readonly { storage_path: string; size_bytes: number }[],
): Map<string, { fileCount: number; sizeBytes: number }> {
	const out = new Map<string, { fileCount: number; sizeBytes: number }>();
	for (const row of rows) {
		const anchor = row.storage_path.split("/")[0];
		if (!anchor) continue;
		const now = out.get(anchor) ?? { fileCount: 0, sizeBytes: 0 };
		out.set(anchor, {
			fileCount: now.fileCount + 1,
			sizeBytes: now.sizeBytes + Math.max(0, row.size_bytes),
		});
	}
	return out;
}
// #endregion
