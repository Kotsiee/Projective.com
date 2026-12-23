import { acceptsFile, type AcceptSubject, acceptSummary } from "@projective/types/files";
import type {
	SubmissionNodeKind,
	SubmissionRevisions,
	SubmissionStatus,
	SubmissionTreeNode,
} from "../types/projects-types.ts";

/**
 * submission-model — pure, DOM-free helpers for the Submissions explorer (URL/path building, tree-node
 * vocabulary, review-status labels). No JSX, no signals — safe to import from SSR and islands alike
 * (glyphs live in `components/submission-glyphs.tsx`). The file/sort/filter vocabularies and the
 * message-group resolution the preview modal reuses come from `file-model.ts` unchanged.
 */

// #region Path <-> URL
/**
 * The base submissions route for a scope. Channel scope nests under the channel
 * (`/projects/{id}/{channel}/submissions`); project scope is the master ledger
 * (`/projects/{id}/submissions`).
 */
export function submissionsBase(
	scope: "channel" | "project",
	projectId: string,
	channelId?: string | null,
): string {
	return scope === "channel" && channelId
		? `/projects/${encodeURIComponent(projectId)}/${encodeURIComponent(channelId)}/submissions`
		: `/projects/${encodeURIComponent(projectId)}/submissions`;
}

/** The deep-link href for a tree path under a submissions base (`base/seg/seg/…`). */
export function submissionHref(base: string, path: string[]): string {
	if (path.length === 0) return base;
	return `${base}/${path.map((s) => encodeURIComponent(s)).join("/")}`;
}

/** A stable string key for a path (tree expand-state map keys + active comparison). */
export function pathKey(path: string[]): string {
	return path.join("/");
}

/** Every ancestor path key of `path`, root-first (used to auto-expand the current node's chain). */
export function ancestorKeys(path: string[]): string[] {
	const out: string[] = [];
	for (let i = 1; i <= path.length; i++) out.push(pathKey(path.slice(0, i)));
	return out;
}
// #endregion

// #region Accepted file types (Decision #799)
/** How many types a line names before it counts the rest. */
const ACCEPT_NAMES = 6;
/** `AssetItem.ext` stops at this length, so one this long may be the start of a longer one. */
const ASSET_EXT_MAX = 12;

/** "This stage accepts Images · .pdf", or `null` when it accepts any file. */
export function acceptsText(kinds: readonly string[]): string | null {
	return kinds.length > 0 ? `This stage accepts ${acceptSummary(kinds, ACCEPT_NAMES)}` : null;
}

/**
 * Why a stage would refuse this file, or `null` when it takes it. The review door decides when the work
 * is sent; this says the same thing as the file is chosen, by the same rule.
 */
export function deliveryRefusal(kinds: readonly string[], file: AcceptSubject): string | null {
	if (acceptsFile(kinds, file)) return null;
	const cut = file.ext.length >= ASSET_EXT_MAX;
	if (cut && kinds.some((token) => token.startsWith(`.${file.ext}`))) return null;
	return `${acceptsText(kinds)}.`;
}
// #endregion

// #region Vocabulary
/** Human label for a submission review status (tree glyph tooltip · modal header · a11y). */
export function statusLabel(status: SubmissionStatus): string {
	switch (status) {
		case "pending_review":
			return "Pending review";
		case "revision_requested":
			return "Revision requested";
		case "accepted":
			return "Accepted";
		default:
			return "Draft";
	}
}

/** The status's semantic tone token stem — drives the icon colour (`--warning`/`--danger`/`--success`). */
export function statusTone(status: SubmissionStatus): "warning" | "danger" | "success" | "muted" {
	switch (status) {
		case "pending_review":
			return "warning";
		case "revision_requested":
			return "danger";
		case "accepted":
			return "success";
		default:
			return "muted";
	}
}

/**
 * The review modal's allotment line — "1 of 2 free revisions used" (Decision #167) — or `null` when the
 * stage's free rounds are unlimited and there is nothing to count. Used rounds never read past the
 * allotment: rounds bought after it are paid, not free.
 */
export function revisionAllowanceLabel(
	revisions: Pick<SubmissionRevisions, "used" | "allowed">,
): string | null {
	if (revisions.allowed === null) return null;
	const used = Math.min(revisions.used, revisions.allowed);
	return `${used} of ${revisions.allowed} free revision${revisions.allowed === 1 ? "" : "s"} used`;
}

/** Human label for a tree-node kind (a11y / tooltips). */
export function nodeKindLabel(kind: SubmissionNodeKind): string {
	switch (kind) {
		case "stage":
			return "Stage";
		case "submitter":
			return "Freelancer";
		case "unit":
			return "Submission";
		default:
			return "Folder";
	}
}
// #endregion

// #region List geometry
/**
 * The drill-down node list's row height (px): what `SubmissionNodeList` hands its `DataTable` and what
 * its loading placeholder (`ProjectSkeleton` `node-list`) draws each row at, so the two never differ.
 */
export const NODE_ROW_HEIGHT = 56;
// #endregion

// #region Tree navigation (children-as-cards drill-down, Part 3)
/**
 * Resolve the tree node addressed by `path` (a chain of `segment`s from the scope root). Returns
 * `null` for the scope root (`[]`) and degrades to the deepest matched node if a segment is unknown —
 * mirroring the server's tolerant path resolution.
 */
export function nodeAt(tree: SubmissionTreeNode[], path: string[]): SubmissionTreeNode | null {
	let nodes = tree;
	let found: SubmissionTreeNode | null = null;
	for (const seg of path) {
		const next = nodes.find((n) => n.segment === seg);
		if (!next) return found;
		found = next;
		nodes = next.children;
	}
	return found;
}

/** The direct child nodes of the node at `path` (or the roots at the scope root). */
export function childNodesAt(tree: SubmissionTreeNode[], path: string[]): SubmissionTreeNode[] {
	const node = nodeAt(tree, path);
	return node ? node.children : tree;
}

/**
 * Whether the workspace should render the current node's children as navigable CARDS (Freelancer /
 * Submission cards) rather than the file grid. The scope root and stage/submitter containers drill
 * into child cards; a `unit` or `dir` is a leaf whose deliverable FILES are shown instead.
 */
export function nodeShowsChildCards(node: SubmissionTreeNode | null): boolean {
	if (!node) return true;
	return node.kind !== "unit" && node.kind !== "dir";
}
// #endregion
