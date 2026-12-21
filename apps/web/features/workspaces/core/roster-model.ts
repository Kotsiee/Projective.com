import type { MetaLineEntry } from "@ui/display/core/meta-line.tsx";
import type { MoneyView } from "@projective/types/finance";
import {
	kindCopy,
	roleLabel,
	roleRank,
	workspaceBase,
	type WorkspaceKind,
	type WorkspaceStat,
	type WorkspaceStatus,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import { type CreateTier, isFilled } from "./create-model.ts";

/**
 * roster-model — the `/teams` and `/businesses` INDEX canvas as pure functions of what the viewer is
 * looking at (Teams work order R1).
 *
 * The canvas (`islands/WorkspaceRoster.island.tsx`), its cards and its table are bindings over these:
 * the partition vocabulary and the address that remembers it, which of the five canvas states is on
 * screen, which buttons each state draws and at which tier of the Button Interaction Matrix (and so
 * how many of them fill), what the head and each card say, and the lifecycle `Tag` that appears only
 * when an entity is NOT active. Keeping them here is what lets the acceptance rules — one filled
 * control per state, the lane's create withheld in first run, no chip on any metadata — be tested
 * without a DOM, and keeps `/businesses` on the same rules as `/teams` (Decision #61): every kind
 * difference is a lookup in {@link kindCopy} or in this file's own per-kind tables.
 *
 * Pure: no signals, no DOM, no registry import, so a unit test loads it directly (the module registry
 * reaches CSS through its glyphs). Money is never computed here — the card's figure is the server's
 * pre-formatted stat, rendered verbatim (Decision #55).
 */

// #region Partitions
/**
 * The roster index's partitions. `invitations` is a genuinely different list (invitations addressed to
 * the VIEWER, not entities they belong to), which is why it is a partition rather than a filter, and
 * `archived` keeps a finished entity reachable — nothing is ever hard-deleted (root CLAUDE.md §5).
 */
export type RosterTab = "all" | "owned" | "member" | "invitations" | "archived";

/** One partition as the canvas toolbar's filter and the lane's segmented control name it. */
export interface RosterTabOption {
	value: RosterTab;
	label: string;
}

/**
 * The canvas's partitions, in filter order. The lane's segmented control offers the same words minus
 * Archived (`lane-model.ts`), so the two controls over the ONE shared partition never disagree on a
 * label.
 */
export const ROSTER_TABS: readonly RosterTabOption[] = [
	{ value: "all", label: "All" },
	{ value: "owned", label: "Owned" },
	{ value: "member", label: "Member" },
	{ value: "invitations", label: "Invitations" },
	{ value: "archived", label: "Archived" },
];

/** Coerce a raw query value to a partition, else `all`. */
export function toRosterTab(raw: string | null | undefined): RosterTab {
	return ROSTER_TABS.some((tab) => tab.value === raw) ? raw as RosterTab : "all";
}

/**
 * Filter the roster for a partition and an optional search term.
 *
 * Archived entities are excluded from every partition except `archived`: nothing is ever hard-deleted,
 * so an archived entity must remain reachable — but leaving it in the default list would make a tidied
 * roster look untidied. The `invitations` partition shows no entities at all (its rows are the incoming
 * invites the strip renders), so it returns empty rather than the full list.
 */
export function filterRoster(
	items: readonly WorkspaceSummary[],
	tab: RosterTab,
	search = "",
): WorkspaceSummary[] {
	const needle = search.trim().toLowerCase();
	return items.filter((item) => {
		if (tab === "invitations") return false;
		if (tab === "archived") {
			if (item.status !== "archived") return false;
		} else if (item.status === "archived") return false;
		if (tab === "owned" && !item.isOwner) return false;
		if (tab === "member" && item.isOwner) return false;
		if (!needle) return true;
		return item.name.toLowerCase().includes(needle) ||
			item.handle.toLowerCase().includes(needle) ||
			item.tagline.toLowerCase().includes(needle);
	});
}

/** How many rows each partition would show — computed once from one pass. */
export function rosterTabCounts(
	items: readonly WorkspaceSummary[],
	invitations: readonly { id: string }[],
): Record<RosterTab, number> {
	const live = items.filter((i) => i.status !== "archived");
	return {
		all: live.length,
		owned: live.filter((i) => i.isOwner).length,
		member: live.filter((i) => !i.isOwner).length,
		invitations: invitations.length,
		archived: items.filter((i) => i.status === "archived").length,
	};
}

/**
 * Whether the reader has narrowed the roster — a partition other than All, or a search term. Only then
 * does an empty result earn a Clear filters: an unfiltered roster that shows nothing has nothing to
 * clear.
 */
export function isFiltered(tab: RosterTab, search: string): boolean {
	return tab !== "all" || search.trim().length > 0;
}
// #endregion

// #region Sort
/** What the canvas toolbar's `SortControl` can order the roster by. */
export type RosterSort = "recent" | "name" | "role" | "members" | "projects";

/** The sort's direction — the `SortControl`'s own vocabulary. */
export type RosterSortDir = "asc" | "desc";

/** One sort property as the toolbar names it. */
export interface RosterSortOption {
	value: RosterSort;
	label: string;
}

/** The sort properties, in dropdown order. */
export const ROSTER_SORTS: readonly RosterSortOption[] = [
	{ value: "recent", label: "Recently updated" },
	{ value: "name", label: "Name" },
	{ value: "role", label: "Your role" },
	{ value: "members", label: "Members" },
	{ value: "projects", label: "Live projects" },
];

/** The roster's resting order: most recently updated first. */
export const DEFAULT_ROSTER_SORT: RosterSort = "recent";
export const DEFAULT_ROSTER_SORT_DIR: RosterSortDir = "desc";

/** Coerce a raw query value to a sort property, else {@link DEFAULT_ROSTER_SORT}. */
export function toRosterSort(raw: string | null | undefined): RosterSort {
	return ROSTER_SORTS.some((s) => s.value === raw) ? raw as RosterSort : DEFAULT_ROSTER_SORT;
}

/** Coerce a raw query value to a direction, else {@link DEFAULT_ROSTER_SORT_DIR}. */
export function toRosterSortDir(raw: string | null | undefined): RosterSortDir {
	return raw === "asc" || raw === "desc" ? raw : DEFAULT_ROSTER_SORT_DIR;
}

/**
 * The rows in the picked order. Stable: ties keep the server's order, and an entity with no known
 * `updatedAt` sorts after every dated one in either direction, so "unknown" never reads as "newest".
 */
export function sortRoster(
	rows: readonly WorkspaceSummary[],
	sort: RosterSort,
	dir: RosterSortDir,
): WorkspaceSummary[] {
	const sign = dir === "asc" ? 1 : -1;
	return rows
		.map((row, index) => ({ row, index }))
		.sort((a, b) => {
			let delta = 0;
			if (sort === "recent") {
				const at = a.row.updatedAt ? Date.parse(a.row.updatedAt) : NaN;
				const bt = b.row.updatedAt ? Date.parse(b.row.updatedAt) : NaN;
				if (Number.isNaN(at) || Number.isNaN(bt)) {
					delta = Number.isNaN(at) === Number.isNaN(bt) ? 0 : Number.isNaN(at) ? 1 : -1;
					return delta || a.index - b.index;
				}
				delta = (at - bt) * sign;
			} else if (sort === "name") {
				delta = a.row.name.localeCompare(b.row.name, undefined, { sensitivity: "base" }) * sign;
			} else if (sort === "role") {
				delta = (roleRank(a.row.role) - roleRank(b.row.role)) * sign;
			} else if (sort === "members") {
				delta = (a.row.memberCount - b.row.memberCount) * sign;
			} else {
				delta = (a.row.activeProjects - b.row.activeProjects) * sign;
			}
			return delta || a.index - b.index;
		})
		.map(({ row }) => row);
}
// #endregion

// #region The address
/**
 * The query key the partition rides in. It is the console's sub-view key too, so a partition's choice
 * is `?view=` everywhere on the surface.
 */
export const ROSTER_VIEW_PARAM = "view";

/** The key the partition rode in before R1 — still READ, so an old link lands where it pointed; never written. */
export const LEGACY_ROSTER_TAB_PARAM = "tab";

/** The canvas's search term. */
export const ROSTER_SEARCH_PARAM = "q";

/** The toolbar's sort property and direction — written only when they differ from the resting order. */
export const ROSTER_SORT_PARAM = "sort";
export const ROSTER_DIR_PARAM = "dir";

/**
 * A one-shot flash a redirect leaves (`?notice=unavailable`, `console-route.ts`). The canvas shows it
 * from the server-resolved prop and the address drops it, so a reload does not say it again.
 */
export const ROSTER_NOTICE_PARAM = "notice";

/** The partition an address asks for: `?view=`, else the legacy `?tab=`, else All. */
export function rosterTabFromSearch(params: URLSearchParams): RosterTab {
	return toRosterTab(params.get(ROSTER_VIEW_PARAM) ?? params.get(LEGACY_ROSTER_TAB_PARAM));
}

/**
 * The search string an address should carry for a partition and a search term, from the current one:
 * `?view=` set (dropped for All), `?q=` set (dropped when blank), the legacy `?tab=` and the one-shot
 * `?notice=` dropped, every other parameter kept. With a `sort`, `?sort=` and `?dir=` are written when
 * they differ from the resting order and dropped when they match it; without one they are left alone.
 * Returns `""` or `"?…"`, so a caller compares it with `location.search` directly.
 */
export function rosterSearch(
	current: string,
	tab: RosterTab,
	query: string,
	sort?: { by: RosterSort; dir: RosterSortDir },
): string {
	const params = new URLSearchParams(current);
	params.delete(LEGACY_ROSTER_TAB_PARAM);
	params.delete(ROSTER_NOTICE_PARAM);
	if (tab === "all") params.delete(ROSTER_VIEW_PARAM);
	else params.set(ROSTER_VIEW_PARAM, tab);
	const term = query.trim();
	if (term) params.set(ROSTER_SEARCH_PARAM, term);
	else params.delete(ROSTER_SEARCH_PARAM);
	if (sort) {
		if (sort.by === DEFAULT_ROSTER_SORT) params.delete(ROSTER_SORT_PARAM);
		else params.set(ROSTER_SORT_PARAM, sort.by);
		if (sort.dir === DEFAULT_ROSTER_SORT_DIR) params.delete(ROSTER_DIR_PARAM);
		else params.set(ROSTER_DIR_PARAM, sort.dir);
	}
	const out = params.toString();
	return out ? `?${out}` : "";
}

/** The roster index's address for one partition — `/teams?view=archived`; All is the bare base. */
export function rosterHref(kind: WorkspaceKind, tab: RosterTab = "all"): string {
	return `${workspaceBase(kind)}${rosterSearch("", tab, "")}`;
}
// #endregion

// #region Lifecycle
/** A lifecycle status as a `Tag`'s words and tone — the one container a status may take (§B.11). */
export interface LifecycleTag {
	label: string;
	severity: "warning" | "success" | "secondary";
}

/** Every lifecycle status as a `Tag` — the console's header strip names the active state too. */
export function statusTag(status: WorkspaceStatus): LifecycleTag {
	if (status === "draft") return { label: "Draft", severity: "warning" };
	if (status === "archived") return { label: "Archived", severity: "secondary" };
	return { label: "Active", severity: "success" };
}

/**
 * The roster's lifecycle `Tag` — ONLY for an entity that is not active (Draft, Archived). Active is
 * the norm, and a Tag on every healthy card or row would teach the reader to ignore the one that is
 * not.
 */
export function lifecycleTag(status: WorkspaceStatus): LifecycleTag | null {
	return status === "active" ? null : statusTag(status);
}
// #endregion

// #region Canvas state
/**
 * What the canvas body shows:
 *
 *   - `error` — no roster read has succeeded: the failure and Try again, nothing else. "You have no
 *     teams yet" drawn for somebody whose teams merely failed to load would be a false statement.
 *   - `first-run` — the read succeeded and the viewer has no entity of this kind at all (archived
 *     included) and no invitation waiting: the selling `EmptyState` with the one structural create.
 *   - `invitations` — the Invitations partition, where the invitation strip IS the list.
 *   - `empty` — a partition or a search that leaves nothing.
 *   - `populated` — cards or a table.
 */
export type RosterCanvasState = "error" | "first-run" | "invitations" | "empty" | "populated";

/** What the canvas state is decided on. */
export interface RosterCanvasInput {
	/** Whether a roster read has succeeded since the page loaded. */
	loaded: boolean;
	/** Every entity of this kind the viewer belongs to, archived included. */
	entityCount: number;
	/** Invitations still waiting on the viewer (answered ones excluded). */
	invitationCount: number;
	/** The rows the partition and the search leave. */
	rowCount: number;
	/** Whether the invitation strip is the list (`invitationStripIsTheList`). */
	stripIsTheList: boolean;
}

/**
 * First run: a successful read with no entity of this kind and nothing to answer. The lane reads the
 * same rule (from its own SSR roster until the canvas publishes), so the two can never disagree about
 * who carries the one create action.
 */
export function isFirstRun(
	input: Pick<RosterCanvasInput, "loaded" | "entityCount" | "invitationCount">,
): boolean {
	return input.loaded && input.entityCount === 0 && input.invitationCount === 0;
}

/** The canvas state — total over its inputs. */
export function rosterCanvasState(input: RosterCanvasInput): RosterCanvasState {
	if (!input.loaded) return "error";
	if (isFirstRun(input)) return "first-run";
	if (input.stripIsTheList) return "invitations";
	return input.rowCount === 0 ? "empty" : "populated";
}

/**
 * Whether the canvas toolbar (search, partition filter, sort) is drawn. Not in first run (there is
 * nothing to partition), not while nothing has loaded (there is nothing to filter), and not while the
 * viewer belongs to no entity of this kind (Decision #775): an invitation alone leaves nothing to
 * search or sort, so the empty state carries the view, and the lane keeps its partition and its
 * Invitations toggle.
 */
export function rosterToolsShown(state: RosterCanvasState, entityCount: number): boolean {
	return state !== "first-run" && state !== "error" && entityCount > 0;
}
// #endregion

// #region Copy
/** The first-run state's words, per kind. */
export interface RosterFirstRunCopy {
	title: string;
	/** One sentence on what the entity is — from PRODUCT_SPEC, no new claims; three lines at most. */
	description: string;
	/** Why the plan admits no entity of this kind, in the server's words. Set when the create is withheld. */
	reason?: string;
	/** The one structural create's label. */
	action: string;
	/**
	 * Business only — what it does for the viewer, as a short body list under the sentence (BU1). Each
	 * entry is one plain sentence; the team's first run has none.
	 */
	points?: readonly string[];
}

/**
 * The first-run words. The team sentence is PRODUCT_SPEC's "Virtual Agency" (§Teams, "No Incorporation
 * Required"); the business sentence is its "What is a Projective Business?" — both restated, not
 * extended. The business keeps the title its empty state has always had: it hires, where a team
 * delivers.
 *
 * The business's three points restate the same section's pillars (one buying identity, a pooled
 * wallet several people fund and spend from, governed spending) and claim nothing a free business
 * lacks. Hiring is a permission the Member preset does not hold and a free business caps its
 * managers (PRODUCT_SPEC §"One permission per act", finance-model), so the first point promises the
 * identity to whoever the owner lets hire — not to "your whole staff"; per-member caps and an approval
 * threshold are Business Pro (Decision #230 (e)), so the third point says so rather than promising
 * "limits you set" to everyone.
 */
const FIRST_RUN: Record<WorkspaceKind, RosterFirstRunCopy> = {
	team: {
		title: "Start a team",
		description:
			"Form a group, invite members and take on enterprise-level projects without setting up a legal entity or a joint bank account.",
		action: "Create a team",
	},
	business: {
		title: "Hire as a company",
		description:
			"A business acts as the employer of record for the work your colleagues request, and gives you one central place to manage it.",
		action: "Create a business",
		points: [
			"The people you let hire do it under one company identity.",
			"Several people can add money to one pooled wallet and spend from it.",
			"You decide who may spend from it — and, on Business Pro, how much each person may spend and what needs approval first.",
		],
	},
};

/**
 * The first-run copy. When the viewer's plan admits no entity of this kind, the server's own reason
 * (it carries the plan's number) comes with it — the create is withheld rather than drawn dead, so the
 * reason is the only place the page says why. It is its own field because the `EmptyState` cuts the
 * sentence off at three lines, and this must always be read whole.
 */
export function rosterFirstRunCopy(
	kind: WorkspaceKind,
	blockedReason: string | null = null,
): RosterFirstRunCopy {
	const copy = FIRST_RUN[kind];
	const reason = blockedReason?.trim();
	return reason ? { ...copy, reason } : copy;
}

/** A partition or a search that leaves nothing — what it says. */
export interface RosterEmptyCopy {
	title: string;
	description: string;
	/** Whether a tier-5 Clear filters returns the reader to everything — only when something is filtered. */
	clear: boolean;
}

/** What an empty partition's words are decided on. */
export interface RosterEmptyInput {
	tab: RosterTab;
	search: string;
	/** Archived entities of this kind — All points at them when it is otherwise empty. */
	archivedCount: number;
	/**
	 * Whether the invitation strip is on screen above the body (`invitationStripShown`). Once the reader
	 * dismisses it, nothing is above, so an empty All points at the Invitations partition instead.
	 */
	stripShown: boolean;
}

/**
 * The words for an empty partition. Never the first-run pitch: somebody who has just filtered does
 * not need to be told what a team is, and never a create — the lane's footer carries it outside
 * first run.
 */
export function rosterEmptyCopy(kind: WorkspaceKind, input: RosterEmptyInput): RosterEmptyCopy {
	const { noun, plural } = kindCopy(kind);
	const clear = isFiltered(input.tab, input.search);
	if (input.search.trim()) {
		return {
			title: "Nothing matches that",
			description: `Try a shorter term, or clear the filters to see every ${noun}.`,
			clear,
		};
	}
	switch (input.tab) {
		case "owned":
			return {
				title: `You don't own a ${noun}`,
				description: `A ${noun} you create is listed here.`,
				clear,
			};
		case "member":
			return {
				title: `You're not a member of anyone else's ${noun}`,
				description: `A ${noun} you join by invitation is listed here.`,
				clear,
			};
		case "archived":
			return {
				title: "Nothing archived",
				description:
					`A ${noun} you are finished with is archived rather than deleted, and listed here.`,
				clear,
			};
		case "invitations":
			return {
				title: "No invitations waiting",
				description: `When someone invites you to a ${noun}, it appears here.`,
				clear,
			};
		case "all":
			return input.archivedCount > 0
				? {
					title: `No active ${plural}`,
					description: `Your archived ${plural} are under Archived.`,
					clear,
				}
				: {
					title: `You're not in a ${noun} yet`,
					description: input.stripShown
						? "Answer an invitation above to join one."
						: "Your invitations are under Invitations.",
					clear,
				};
	}
}
// #endregion

// #region Controls
/** A button the canvas draws. */
export type RosterControlKey = "create" | "clear" | "retry";

/**
 * One canvas button and its tier in the Button Interaction Matrix (DESIGN_SYSTEM §B.8.1): the
 * first-run create is tier 3 (the teal primary every empty state's create takes, Decision #775), Try
 * again tier 4 (the matrix's own
 * utility example), Clear filters tier 5 (an escape hatch). The island spreads `tierProps(tier)` onto
 * each and spells no tone of its own, so the tier here is the tier on screen.
 */
export interface RosterControl {
	key: RosterControlKey;
	label: string;
	tier: CreateTier;
}

/** What the canvas's buttons are decided on. */
export interface RosterControlsInput {
	kind: WorkspaceKind;
	state: RosterCanvasState;
	/** Whether the viewer may create another entity of this kind (the roster's `canCreate`). */
	canCreate: boolean;
	/** Whether the reader has narrowed the roster ({@link isFiltered}). */
	filtered: boolean;
	/** Whether the last roster read failed — the error notice and its Try again are up. */
	readError: boolean;
}

/**
 * The canvas's buttons, in render order. The head holds none: the lane's footer has the create, in every
 * state (Decision #789). The first run's empty state holds the page's own, and the footer band's rig
 * (`rig-model.ts`) then withholds its copy.
 */
export function rosterCanvasControls(input: RosterControlsInput): RosterControl[] {
	const out: RosterControl[] = [];
	if (input.readError) out.push({ key: "retry", label: "Try again", tier: 4 });
	if (input.state === "first-run" && input.canCreate) {
		out.push({ key: "create", label: FIRST_RUN[input.kind].action, tier: 3 });
	}
	if (input.state === "empty" && input.filtered) {
		out.push({ key: "clear", label: "Clear filters", tier: 5 });
	}
	return out;
}

/** How many of a set of controls draw filled. */
export function filledCount(controls: readonly { tier: CreateTier }[]): number {
	return controls.filter((control) => isFilled(control.tier)).length;
}
// #endregion

// #region The head
/**
 * A count with its noun, kind-aware — `1 team` / `3 teams`. Uses the SSOT's per-kind copy table so a
 * screen never inlines the word "team".
 */
export function countLabel(kind: WorkspaceKind, count: number): string {
	const copy = kindCopy(kind);
	return `${count} ${count === 1 ? copy.noun : copy.plural}`;
}

/** What the head's MetaLine reads from. */
export interface RosterHeadInput {
	state: RosterCanvasState;
	/** Entities that are not archived. */
	liveCount: number;
	invitationCount: number;
	/** The entity of this kind the session is acting as, by name, or `null`. */
	actingName: string | null;
}

/**
 * The head's facts — `3 teams · 1 invitation waiting · Acting as North Loop`, every figure tabular.
 * Nothing in first run or before a read has succeeded: the canvas body says everything there is to
 * say then, and "0 teams" over a pitch to start one would only repeat it.
 */
export function rosterHeadMeta(kind: WorkspaceKind, input: RosterHeadInput): MetaLineEntry[] {
	if (input.state === "first-run" || input.state === "error") return [];
	const out: MetaLineEntry[] = [{ text: countLabel(kind, input.liveCount), tabular: true }];
	if (input.invitationCount > 0) {
		out.push({
			text: `${input.invitationCount} invitation${input.invitationCount === 1 ? "" : "s"} waiting`,
			tabular: true,
		});
	}
	if (input.actingName) out.push(`Acting as ${input.actingName}`);
	return out;
}

/**
 * The live count line over a narrowed roster — `1 team`, `2 teams matching` — or `""` when nothing is
 * narrowed (the head already says the total) or nothing is listed (the empty state, or the invitation
 * strip on Invitations, already says what there is). The line is a polite live region, so it stays
 * mounted and only its words change.
 */
export function rosterCountLine(
	kind: WorkspaceKind,
	input: { state: RosterCanvasState; tab: RosterTab; search: string; rowCount: number },
): string {
	if (input.state !== "populated" || !isFiltered(input.tab, input.search)) return "";
	const matching = input.search.trim() ? " matching" : "";
	return `${countLabel(kind, input.rowCount)}${matching}`;
}
// #endregion

// #region The card
/** `1 member` / `4 members`. */
function plural(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * A card's facts as ONE MetaLine — `Owner · 4 members · 2 live projects`, then `Acting` while the
 * session acts as the entity. Role and counts are metadata, never chips (§B.11); the counts are
 * tabular.
 */
export function cardMeta(summary: WorkspaceSummary): MetaLineEntry[] {
	const out: MetaLineEntry[] = [
		roleLabel(summary.role),
		{ text: plural(summary.memberCount, "member"), tabular: true },
		{ text: plural(summary.activeProjects, "live project"), tabular: true },
	];
	if (summary.isActing) out.push("Acting");
	return out;
}

/**
 * The card's one figure: the kind's 30-day money stat — what a team earned, what a business spent —
 * already formatted by the server. It is the third of `rosterStats`' three (members and live projects
 * are the MetaLine's), or `null` when the projection carries none.
 */
export function cardFigure(summary: WorkspaceSummary): WorkspaceStat | null {
	return summary.stats[2] ?? null;
}

/** The card's member faces, in the shape the ui `AvatarStack` draws. */
export interface CardPeople {
	/** The faces the server sent (up to five), in its order — every one drawn. */
	people: { name: string; avatar: string | null }[];
	/** The whole membership, so the stack's `+N` counts everyone not drawn. */
	total: number;
	/** The stack's one composed name: `3 members: Ada, Ben, Cy` or `5 of 12 members: …`. */
	label: string;
}

/**
 * Who is on the entity: the server's sample of member faces and a `+N` for the rest of the
 * membership. The MetaLine states the head count; the faces say WHO — circles, because those are
 * people, beside the entity's square mark. `null` when the projection carries no faces, so a card never
 * draws an empty stack.
 */
export function cardPeople(
	summary: Pick<WorkspaceSummary, "faces" | "memberCount">,
): CardPeople | null {
	const faces = summary.faces;
	if (faces.length === 0) return null;
	const total = Math.max(summary.memberCount, faces.length);
	const names = faces.map((face) => face.name).join(", ");
	const count = faces.length === total
		? plural(total, "member")
		: `${faces.length} of ${plural(total, "member")}`;
	return {
		people: faces.map((face) => ({ name: face.name, avatar: face.avatar || null })),
		total,
		label: `${count}: ${names}`,
	};
}

/** Draft-First setup as a whole percentage, for the ProgressBar and the words beside it. */
export function setupPercent(progress: number): number {
	return Math.round(Math.min(1, Math.max(0, progress)) * 100);
}

/**
 * Whether the card still shows the setup meter — it leaves at 100%, a finished checklist is noise. The
 * meter's fill is the kind token (`--wsp-kind`, set on the ProgressBar's accent by the roster sheet), so
 * it follows the team / business tone under every colour-vision overlay (Decision #251) — business is
 * `--tertiary` in every mode (Decision #230 (j)) — never a fixed ProgressBar severity.
 */
export function setupUnfinished(progress: number): boolean {
	return setupPercent(progress) < 100;
}
// #endregion

// #region The grid
/**
 * The card grid's track width for a zoom-driven card width (`gridColWidth`, in px), as the `Grid`'s
 * `minChildWidth`.
 *
 * The grid lays `fit="exact"` tracks — every card exactly the zoom's width — so the zoom scales cards
 * continuously instead of in column-count jumps. Once two tracks no longer fit, though, that leaves a
 * single card stranded beside an empty strip (a 278px card in a 358px phone column). The track is
 * therefore the zoom's width while two fit and the full row otherwise:
 * `clamp(w, (2w + gap − 100%) × 10⁵, 100%)` — the middle term is hugely negative when two tracks fit
 * (so the floor `w` wins) and hugely positive when they do not (so the ceiling, the whole row, wins).
 * Pure CSS: no width observer, so the server's first paint and the hydrated frame agree.
 */
export function rosterTrackWidth(px: number, gap = "var(--space-4)"): string {
	const w = Math.max(0, Math.round(px));
	return `clamp(${w}px, calc((${2 * w}px + ${gap} - 100%) * 100000), 100%)`;
}
// #endregion

// #region The table
/** One column of the roster's `DataTable`, as the contract the table builds its descriptors from. */
export interface RosterColumn {
	id: "name" | "role" | "members" | "projects" | "spent" | "status" | "updated";
	header: string;
	/** Counts sit right-aligned, in tabular figures. */
	align: "start" | "end";
	/**
	 * Importance when the table is too narrow — the `DataTable` hides the LOWEST first; unset never
	 * hides.
	 */
	priority?: number;
}

/**
 * A team's table columns, in order: Name · Your role · Members · Live projects · Status · Updated (a
 * business adds Spent (30d), {@link BUSINESS_ROSTER_COLUMNS}). Every one sorts; Status shows a `Tag`
 * only for a non-active entity ({@link lifecycleTag}); selection is none — a row opens its console.
 *
 * A narrowing table gives up the least essential column first: Updated, then Your role (the acting
 * row keeps its tint), then Live projects, then Members. Name and Status never hide, so a Draft or
 * Archived `Tag` is on screen at every width.
 */
export const ROSTER_COLUMNS: readonly RosterColumn[] = [
	{ id: "name", header: "Name", align: "start" },
	{ id: "role", header: "Your role", align: "start", priority: 2 },
	{ id: "members", header: "Members", align: "end", priority: 4 },
	{ id: "projects", header: "Live projects", align: "end", priority: 3 },
	{ id: "status", header: "Status", align: "start" },
	{ id: "updated", header: "Updated", align: "start", priority: 1 },
];

/**
 * A business's columns (BU1): Name · Your role · Members · Live projects · Spent (30d) · Status ·
 * Updated. Spent is what the business spent in the last 30 days, one server-formatted figure per
 * currency (never summed, never converted, no period delta); it sits right-aligned in tabular figures
 * beside the other counts, and shows the table's empty mark where nothing moved or where the viewer
 * may not open that business's Finance (the server withholds the figure). Updated stays, as R1 made
 * it for both kinds, and still leaves first.
 *
 * A narrowing table gives up Updated, then Your role, then Live projects, then Members, and Spent
 * last of all; Name and Status never hide. Beside those two and the row menu, Spent needs a table
 * about 570px wide (`WorkspaceTable`'s widths), so a phone-width table shows Name and Status only and
 * the card presentation carries the figure there (its third stat).
 */
export const BUSINESS_ROSTER_COLUMNS: readonly RosterColumn[] = [
	{ id: "name", header: "Name", align: "start" },
	{ id: "role", header: "Your role", align: "start", priority: 2 },
	{ id: "members", header: "Members", align: "end", priority: 4 },
	{ id: "projects", header: "Live projects", align: "end", priority: 3 },
	{ id: "spent", header: "Spent (30d)", align: "end", priority: 5 },
	{ id: "status", header: "Status", align: "start" },
	{ id: "updated", header: "Updated", align: "start", priority: 1 },
];

/**
 * The table's columns for a kind — a team's {@link ROSTER_COLUMNS}, a business's
 * {@link BUSINESS_ROSTER_COLUMNS}.
 */
export function rosterColumns(kind: WorkspaceKind): readonly RosterColumn[] {
	return kind === "business" ? BUSINESS_ROSTER_COLUMNS : ROSTER_COLUMNS;
}

/**
 * The Spent (30d) cell's figures: the server's per-currency `money30d`, in its order (largest first),
 * or `null` when there are none — nothing moved, or the server withheld the figure from a viewer who
 * may not open Finance. The column's `render` returns that `null` itself, so the table draws its own
 * empty mark. Each figure is drawn in its own currency; the client never totals or converts them
 * (Decision #55).
 */
export function rosterSpent(
	summary: Pick<WorkspaceSummary, "money30d">,
): readonly MoneyView[] | null {
	return summary.money30d.length > 0 ? summary.money30d : null;
}

/**
 * The Spent column's SORT KEY — `"<CUR> <minor>"` of the figure the cell shows first (the server's
 * lead figure), or `null` when the cell is empty, which `DataTable` sorts last in both directions.
 *
 * Rows group by that figure's currency and order by amount WITHIN it (the table's comparison is
 * numeric-aware, so `USD 100000` follows `USD 99999`). Across currencies it claims no magnitude:
 * ¥90,000 and US$1,000.00 cannot be ranked without a rate, and the client converts nothing (Decision
 * #55), so a JPY row is never placed above a USD one for being a bigger number. The key only orders
 * rows; it is never shown.
 */
export function spentSortValue(summary: Pick<WorkspaceSummary, "money30d">): string | null {
	const lead = summary.money30d.find((figure) => figure.minor > 0);
	return lead ? `${lead.currency.toUpperCase()} ${Math.trunc(lead.minor)}` : null;
}

/**
 * The status column's sort order — the lifecycle's own order (draft, active, archived), not the
 * alphabet, so "sort by status" groups entities the way their lives run.
 */
export function statusSortValue(status: WorkspaceStatus): number {
	return status === "draft" ? 0 : status === "active" ? 1 : 2;
}
// #endregion
