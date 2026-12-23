/**
 * tree-select-model — what a {@link TreeSelect} shows and stores, with no DOM: the rows on screen for a
 * set of open branches and a search, which boxes are ticked, and what ticking one does.
 */

// #region Types
/** A node in the {@link TreeSelect} hierarchy. */
export interface TreeNode {
	/** Stable unique key (the selection value). */
	key: string;
	/** Visible label. */
	label: string;
	/** What the node is, in quieter words after the label. Searched along with it. */
	detail?: string;
	/** Child nodes (a branch when present). */
	children?: TreeNode[];
	/** Disable selection of this node and everything under it. */
	disabled?: boolean;
	/**
	 * A branch that only gathers its children. Ticking it ticks each of them, and the value lists them
	 * one by one instead of naming the branch.
	 */
	group?: boolean;
}

/** One row on screen. */
export interface TreeRow {
	node: TreeNode;
	/** 1 at the top of the tree. */
	level: number;
	/** The branch this row sits in, or `null` at the top. */
	parent: string | null;
	/** Whether it has children to open. */
	branch: boolean;
	expanded: boolean;
	/** Its 1-based place among the siblings on screen, and how many there are. */
	position: number;
	siblings: number;
}

/** A box: ticked, empty, or a branch with only some of its children ticked. */
export type TreeCheck = "true" | "false" | "mixed";

/** Every node by key, and the branch each one sits in. */
export interface TreeIndex {
	nodes: ReadonlyMap<string, TreeNode>;
	parents: ReadonlyMap<string, string | null>;
}
// #endregion

// #region Index
/** Look-ups over the whole tree, open or not. */
export function indexTree(tree: readonly TreeNode[]): TreeIndex {
	const nodes = new Map<string, TreeNode>();
	const parents = new Map<string, string | null>();
	const walk = (siblings: readonly TreeNode[], parent: string | null) => {
		for (const node of siblings) {
			nodes.set(node.key, node);
			parents.set(node.key, parent);
			walk(node.children ?? [], node.key);
		}
	};
	walk(tree, null);
	return { nodes, parents };
}

/** The branches a node sits in, nearest first. */
export function ancestorsOf(index: TreeIndex, key: string): string[] {
	const out: string[] = [];
	for (let at = index.parents.get(key) ?? null; at !== null; at = index.parents.get(at) ?? null) {
		out.push(at);
	}
	return out;
}
// #endregion

// #region Search
/** Text with its case and any leading punctuation gone, so `fig`, `.fig` and `*.fig` are one word. */
function plain(text: string): string {
	return text.trim().toLowerCase().replace(/^[^\p{L}\p{N}]+/u, "");
}

/** Whether a node answers a search itself, whatever is under it. An empty search matches nothing. */
export function matchesQuery(node: TreeNode, query: string): boolean {
	const q = query.trim().toLowerCase();
	if (q === "") return false;
	if (node.label.toLowerCase().includes(q) || node.detail?.toLowerCase().includes(q)) return true;
	const word = plain(q);
	return word !== "" && plain(node.label) === word;
}

/**
 * The rows on screen.
 *
 * With no search, exactly the branches in `opened` show their children. A search shows the nodes that
 * match, the branches they sit in, and everything inside a branch that matches; a branch opens itself
 * when the match is somewhere under it. `flipped` holds the branches the reader has since opened or
 * closed by hand, so the chevrons go on working through a search.
 */
export function treeRows(
	tree: readonly TreeNode[],
	opened: ReadonlySet<string>,
	query = "",
	flipped: ReadonlySet<string> = new Set(),
): TreeRow[] {
	const searching = query.trim() !== "";
	const rows: TreeRow[] = [];

	const holds = new Set<string>();
	const seek = (node: TreeNode): boolean => {
		let below = false;
		for (const child of node.children ?? []) below = seek(child) || below;
		if (below) holds.add(node.key);
		return below || matchesQuery(node, query);
	};
	if (searching) tree.forEach(seek);

	const walk = (
		siblings: readonly TreeNode[],
		level: number,
		parent: string | null,
		all: boolean,
	) => {
		const shown = all
			? siblings
			: siblings.filter((node) => holds.has(node.key) || matchesQuery(node, query));
		shown.forEach((node, i) => {
			const branch = (node.children?.length ?? 0) > 0;
			const expanded = branch &&
				(searching ? holds.has(node.key) !== flipped.has(node.key) : opened.has(node.key));
			rows.push({
				node,
				level,
				parent,
				branch,
				expanded,
				position: i + 1,
				siblings: shown.length,
			});
			if (expanded) {
				walk(node.children ?? [], level + 1, node.key, all || matchesQuery(node, query));
			}
		});
	};
	walk(tree, 1, null, !searching);
	return rows;
}

/**
 * The row a search is most likely asking for: the one named exactly that, then one that starts with it,
 * then any that matches. Never a branch that is only there to hold a match, or Enter on ".pdf" would
 * tick every document. `-1` when nothing matches.
 */
export function bestRow(rows: readonly TreeRow[], query: string): number {
	const word = plain(query);
	const named = (test: (label: string) => boolean) =>
		word === "" ? -1 : rows.findIndex((row) => test(plain(row.node.label)));
	const exact = named((label) => label === word);
	if (exact >= 0) return exact;
	const starts = named((label) => label.startsWith(word));
	if (starts >= 0) return starts;
	return rows.findIndex((row) => matchesQuery(row.node, query));
}
// #endregion

// #region Ticking
/** Every ticked leaf. A ticked branch ticks all of its own. */
function tickedLeaves(tree: readonly TreeNode[], value: ReadonlySet<string>): Set<string> {
	const out = new Set<string>();
	const walk = (siblings: readonly TreeNode[], inherited: boolean) => {
		for (const node of siblings) {
			const on = inherited || value.has(node.key);
			if (node.children?.length) walk(node.children, on);
			else if (on) out.add(node.key);
		}
	};
	walk(tree, false);
	return out;
}

/** The leaves under a node that can be ticked: its own key when it has no children. */
function tickable(node: TreeNode): string[] {
	if (node.disabled) return [];
	return node.children?.length ? node.children.flatMap(tickable) : [node.key];
}

/** Every box in the tree, for a value as {@link toggleChecked} writes it. */
export function checkStates(
	tree: readonly TreeNode[],
	value: readonly string[],
): Map<string, TreeCheck> {
	const ticked = tickedLeaves(tree, new Set(value));
	const states = new Map<string, TreeCheck>();
	const walk = (node: TreeNode): TreeCheck => {
		let state: TreeCheck;
		if (node.children?.length) {
			const inner = node.children.map(walk);
			state = inner.every((s) => s === "true")
				? "true"
				: inner.every((s) => s === "false")
				? "false"
				: "mixed";
		} else state = ticked.has(node.key) ? "true" : "false";
		states.set(node.key, state);
		return state;
	};
	tree.forEach(walk);
	return states;
}

/**
 * `value` after a click on one box, as the shortest list that says the same thing: a branch with
 * everything ticked is its own key, and only a partly ticked one is spelled out. Clicking a partly
 * ticked branch ticks the rest of it.
 *
 * Listed in tree order. A key the tree does not have is kept, after the rest: something written before
 * the tree changed is not this click's to drop.
 */
export function toggleChecked(
	tree: readonly TreeNode[],
	value: readonly string[],
	node: TreeNode,
): string[] {
	const ticked = tickedLeaves(tree, new Set(value));
	const leaves = tickable(node);
	const on = leaves.some((leaf) => !ticked.has(leaf));
	for (const leaf of leaves) {
		if (on) ticked.add(leaf);
		else ticked.delete(leaf);
	}

	const known = new Set<string>();
	const cover = (siblings: readonly TreeNode[]): { keys: string[]; full: boolean } => {
		const keys: string[] = [];
		let full = true;
		for (const sibling of siblings) {
			known.add(sibling.key);
			if (sibling.children?.length) {
				const inner = cover(sibling.children);
				keys.push(...(inner.full && !sibling.group ? [sibling.key] : inner.keys));
				full = full && inner.full;
			} else if (ticked.has(sibling.key)) keys.push(sibling.key);
			else full = false;
		}
		return { keys, full };
	};
	const { keys } = cover(tree);
	return [...keys, ...value.filter((key) => !known.has(key))];
}
// #endregion

// #region Trigger
/** A selection in one line: the names while there are few, then the first two and how many more. */
export function selectionSummary(labels: readonly string[]): string {
	if (labels.length <= 3) return labels.join(", ");
	return `${labels.slice(0, 2).join(", ")} and ${labels.length - 2} more`;
}
// #endregion
