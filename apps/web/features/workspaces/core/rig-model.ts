import { kindCopy, workspaceHref, type WorkspaceKind } from "@projective/types/workspace";
import { type ButtonTier, isFilledTier } from "./header-model.ts";
import {
	isPeopleReading,
	MEMBERS_CHART,
	MEMBERS_PEOPLE,
	PROJECTS_ACTIVE,
	PROJECTS_COMMISSIONED,
	PROJECTS_PROPOSALS,
} from "./sub-views.ts";
import { FIND_PROJECTS_HREF } from "./projects-model.ts";

/**
 * rig-model — the workspace footer rig as a pure function of what the viewer is looking at (Teams
 * work order L2).
 *
 * The rig's division of labour: **view switching on the leading side, actions on the trailing side.**
 * The leading side is the shared zoom (the roster, the Members People reading, and a populated Projects
 * view — the table ⇄ cards, Decision #724) with the Org chart
 * toggle riding beside it — and, on the chart, which has no density to zoom, the chart's own viewport
 * zoom in its place (Decision #319). The
 * trailing side is the Button Interaction Matrix (§B.8.1) in one row:
 * tier-4 utilities (New, Invite, Settings), then a module's own trailing control — Projects' Browse
 * projects link (a team) or tier-2 Create project (a business) — then the open editor's Discard (tier 5) and Save
 * (tier 3) — both present ONLY while the editor holds unsaved changes, so the rig never shows a
 * Save that has nothing to save, and Save is the rig's one filled control. The editors are the money
 * policies (Payouts, Spend, Billing), a team's Settings name and visibility (Teams C6) and the Roles
 * matrix's custom-role columns (Teams C3).
 *
 * On the roster index the rig draws no New while the lane is on the canvas: the lane's head carries
 * the create, and its collapsed rail leads with it (Decision #775), so the band is the zoom alone, as
 * on Catalogue and Files. Below `--bp-md` the frame takes the lane off-canvas, and the lane's duty
 * moves into the rig (Decision #245 (k)): New becomes the page's create, teal as every create is
 * (tier 3), or, where the plan admits none, the rig says the lane's reason. The collapsed rail keeps
 * the lane's create but has no room for its reason, so beside the rail the rig says that too. The
 * viewport and the splitter decide which, and no server read knows either, so {@link rigLayouts}
 * answers for every layout and the stylesheet paints the one that holds. The page never shows two
 * creates.
 *
 * A navigation is a link (the rig renders a ui `Link`), never a button that assigns `location`; an
 * action that opens something on this page is a button.
 *
 * Pure: no signals, no DOM, no registry import, so a unit test loads it directly. Teams and
 * Businesses share it (Decision #61).
 */

// #region Vocabulary
/** The lifecycle of a policy save, as the rig reports it. */
export type SaveState = "idle" | "saving" | "saved" | "error";

/** The modules whose body is a money-policy editor answering the rig's Save and Discard. */
export const POLICY_MODULES: readonly string[] = ["payouts", "spend", "billing"];

/**
 * The module whose body is the identity editor (name and visibility, `org.update_workspace`) answering
 * the same Save and Discard — a team's Settings (Teams C6), for an `edit_profile` holder.
 */
export const PROFILE_EDITOR_MODULE = "settings";

/**
 * The module whose body is the custom-role editor (the `PermissionMatrix`'s custom-role columns,
 * `org.upsert_workspace_role`) answering the same Save and Discard — Roles (Teams C3), for a
 * `manage_roles` holder, on both kinds: a business's roles share the screen (Decision #61).
 */
export const ROLES_EDITOR_MODULE = "roles";

/**
 * Where the middle-nav lane is, beside the rig (Decision #245 (k)): `expanded`, the lane with its
 * head's `LaneCreateButton` or its footer's reason line; `rail`, the splitter collapsed to `WorkspaceRail`,
 * which keeps the create but says no reason; `off-canvas`, below `--bp-md`, where the frame hides the
 * lane (`middle-nav.css`) and the lane's create and reason go with it.
 */
export type RigLane = "expanded" | "rail" | "off-canvas";

/** The rig's inputs. Capabilities are the server-resolved ones; the rig decides PRESENCE from them. */
export interface RigInput {
	kind: WorkspaceKind;
	/** The entity's `@handle` inside a console; `null` on the roster index. */
	handle: string | null;
	/** The module being rendered; `null` on the roster index. */
	module: string | null;
	/** The module's current sub-view (`sub-views.ts`), or `null`. */
	view: string | null;
	/** Whether the viewer may create another entity of this kind (the roster). */
	canCreate: boolean;
	/**
	 * The roster's `createBlockedReason`: the plan's words for why `canCreate` is false. The rig says
	 * them only while the expanded lane, which otherwise says them, is not on the canvas.
	 */
	createBlockedReason?: string | null;
	/**
	 * The roster's first run (`roster-model.ts` `isFirstRun`): no entity of this kind and nothing to
	 * answer. The canvas's empty state then carries the page's one create, so the rig offers no New.
	 */
	firstRun?: boolean;
	/**
	 * Where the lane is beside the rig ({@link RigLane}); absent means `expanded`. Only the roster index
	 * reads it (Decision #245 (k)).
	 */
	lane?: RigLane;
	canInvite: boolean;
	canManageMoney: boolean;
	canManageSettings: boolean;
	/** Whether the viewer may edit the entity's identity (`edit_profile`) — a team's Settings' Save. */
	canEditProfile: boolean;
	/** Whether the viewer may edit custom roles (`manage_roles`) — the Roles matrix's Save. */
	canManageRoles?: boolean;
	/** Whether the open policy editor holds unsaved changes (`policyDirty`). */
	dirty: boolean;
	saveState: SaveState;
	/**
	 * The Projects module's facts (Decision #724), read by the footer slot from the request memo the
	 * screen reads; `null` off Projects or when the read failed (the body then says so, and a zoom over
	 * nothing would be a dead control). `emptyViews` names the views whose collection is empty — there
	 * the canvas's empty state carries the module's one CTA, so the rig offers neither its duplicate nor a
	 * zoom. `canCreateProject` is `mayCreateProject` (a published business, `manage_projects`).
	 */
	projects?: { emptyViews: readonly string[]; canCreateProject: boolean } | null;
}

/**
 * One trailing control. The roster's New is drawn only when the lane is off-canvas, as the page's
 * tier-3 create ({@link RigInput.lane}); beside the lane or its rail, the lane carries it.
 */
export type RigAction =
	| { key: "create"; control: "button"; tier: 3; label: string }
	| { key: "invite"; control: "button"; tier: 4; label: string }
	| { key: "settings"; control: "link"; label: string; href: string }
	| { key: "browse"; control: "link"; label: string; href: string }
	| { key: "createProject"; control: "button"; tier: 2; label: string }
	| { key: "discard"; control: "button"; tier: 5; label: string; disabled: boolean }
	| { key: "save"; control: "button"; tier: 3; label: string; busy: boolean };

/** The save status line, said before the buttons it explains. */
export interface RigStatus {
	text: string;
	tone: "unsaved" | "saving" | "error" | "saved";
}

/**
 * What the trailing side holds, which is how much room its words need: `create` (the roster's one
 * New, absent in first run and when the plan admits none, or the plan's reason in its place while the
 * expanded lane is not on the canvas), `utilities` (Invite and Settings), `editor` (a policy editor at rest: its status line — empty,
 * or "Saved" — then the utilities) or `commit` (the editor with unsaved changes: the status line, the
 * utilities, Discard and Save). The stylesheet folds the utilities to their glyphs below each one's
 * own width, asked of the trailing side's own box, so a docked lane that leaves the rig narrow folds
 * them whatever the viewport.
 */
export type RigHolds = "create" | "utilities" | "editor" | "commit";

/** The rig. */
export interface RigModel {
	/**
	 * The shared zoom rig and its accessible name, or `null` where nothing is zoomable — the roster and
	 * the Members People reading. Never on the org chart: the chart ignores the table⇄cards axis, so a
	 * zoom there would be a control that does nothing (root CLAUDE.md §3.11).
	 */
	zoom: { label: string } | null;
	/**
	 * The org chart's own viewport zoom (a `ZoomSlider` and Fit, Decision #319), in the zoom's place
	 * while the chart is drawn — the chart's scale is a different axis from the people's density.
	 */
	chartZoom: { label: string } | null;
	/**
	 * The Org chart toggle (tier 5, an icon-only ghost `Button`), or `null`: beside the zoom on People,
	 * beside the chart's zoom on the chart (where it is pressed, and a press returns to People). `next`
	 * is the view a press selects.
	 */
	chart: { label: string; pressed: boolean; next: string } | null;
	/**
	 * Whether the save status line is mounted — while a policy editor is open, even with nothing to say,
	 * so it is a live region before it first speaks and the place focus lands when the Save or Discard
	 * the reader pressed goes inert or leaves.
	 */
	statusLine: boolean;
	/** The policy editor's save status, or `null` when there is nothing to say. */
	status: RigStatus | null;
	/** The trailing controls, in order. */
	actions: RigAction[];
	/**
	 * Why the roster offers no create: the lane's own line ({@link rosterCreateNote}), said by the rig
	 * only beside the collapsed rail or with the lane off-canvas, where the expanded lane that says it
	 * is not drawn, so the reason is on screen in one place in every layout. It is `null` beside the
	 * expanded lane, in first run (the canvas's empty state says it) and in every console.
	 */
	note: string | null;
	/** What the trailing side holds — the width its words need before the utilities fold. */
	holds: RigHolds;
}

/**
 * The rig in each layout the frame can take: `withLane` beside the expanded lane, `withRail` beside
 * the collapsed rail, `withoutLane` below `--bp-md` with the lane off-canvas. `withRail` holds
 * `withLane`'s controls (the rail keeps the lane's create) and adds only the reason the rail cannot
 * say; it is `null` in a console, whose rail keeps the lane's Invite member and Settings.
 */
export interface RigLayouts {
	withLane: RigModel;
	withRail: RigModel | null;
	withoutLane: RigModel;
}
// #endregion

// #region Composition
/**
 * Whether a console module's SCREEN mounts the invite modal itself: the Members screen (and its
 * invitation queue), and a team's Projects, whose allowance band offers Invite member to a team short
 * of members (Teams C5). On every other module — the Overview included, whose setup steps are links
 * since it took `/home`'s command center (Decision #713) — the console LANE mounts it, so exactly one
 * modal exists per page and an Invite always opens in place — nothing navigates to Members to open it
 * (Decision #318).
 */
export function screenHostsInvite(kind: WorkspaceKind, module: string | null): boolean {
	return module === "members" || module === "invitations" ||
		(kind === "team" && module === "projects");
}

/**
 * What the roster says in place of a create the plan refuses: the server's reason (it carries the
 * plan's number), or the kind's own words when the projection sent none. The lane's footer and the
 * rig both ask this, so the line reads the same wherever it is drawn.
 */
export function rosterCreateNote(kind: WorkspaceKind, reason: string | null | undefined): string {
	const text = reason?.trim();
	return text ? text : `Your plan does not include another ${kindCopy(kind).noun}.`;
}

/** The footer rig for what the viewer is looking at. Total: every input yields a model. */
export function rigModel(input: RigInput): RigModel {
	const copy = kindCopy(input.kind);

	if (!input.handle) {
		const lane = input.lane ?? "expanded";
		// In first run the canvas's create is the page's one, and its empty state says the plan's
		// reason; a New or a note here would be a second.
		const offered = !input.firstRun;
		return {
			zoom: { label: `${copy.Plural} view zoom` },
			chartZoom: null,
			chart: null,
			statusLine: false,
			status: null,
			// Beside the lane or its rail, their head's LaneCreateButton is the region's create, so the
			// band draws none (Decision #775). Without the lane, New is the create.
			actions: offered && input.canCreate && lane === "off-canvas"
				? [{ key: "create", control: "button", tier: 3, label: `New ${copy.noun}` }]
				: [],
			// Only the expanded lane says the reason itself; the rail has no room for it.
			note: offered && !input.canCreate && lane !== "expanded"
				? rosterCreateNote(input.kind, input.createBlockedReason)
				: null,
			holds: "create",
		};
	}

	const people = input.module === "members" && isPeopleReading(input.view);
	const charted = people && input.view === MEMBERS_CHART;
	const editing = editorOpen(input);
	const pending = editing && input.dirty;
	const actions: RigAction[] = [];
	// Beside the lane or its rail, the lane's footer carries Invite member and Settings (Decision #306);
	// the rig carries them only where the frame has hidden the lane.
	const laneCarries = (input.lane ?? "expanded") !== "off-canvas";

	if (input.canInvite && !laneCarries) {
		// Always in place: the screen or the lane mounts the modal on every module (`screenHostsInvite`).
		actions.push({ key: "invite", control: "button", tier: 4, label: "Invite members" });
	}
	if (input.canManageSettings && input.module !== "settings" && !laneCarries) {
		actions.push({
			key: "settings",
			control: "link",
			label: "Settings",
			href: workspaceHref(input.kind, input.handle, "settings"),
		});
	}
	// Projects (Decision #724): a team finds work through Explore — a navigation, so a link; a business
	// creates a project billed to it — the module's tier-2 structural create. Neither while the view is
	// empty, whose empty state carries the one CTA. A team's Proposals keeps Browse: its list is read in
	// the browser and its empty line carries no CTA of its own.
	const facts = projectsFacts(input);
	if (facts && input.kind === "team" && (!facts.empty || facts.proposals)) {
		actions.push({
			key: "browse",
			control: "link",
			label: "Browse projects",
			href: FIND_PROJECTS_HREF,
		});
	}
	if (facts && input.kind === "business" && facts.canCreate && !facts.empty) {
		actions.push({ key: "createProject", control: "button", tier: 2, label: "Create project" });
	}
	if (pending) {
		const saving = input.saveState === "saving";
		// "Save", not "Save changes": the status line beside it already says "Unsaved changes", and the
		// shorter commit keeps the status whole in a 390px phone's rig.
		actions.push(
			{ key: "discard", control: "button", tier: 5, label: "Discard", disabled: saving },
			{ key: "save", control: "button", tier: 3, label: "Save", busy: saving },
		);
	}

	return {
		zoom: people && !charted
			? { label: "People view zoom" }
			: facts && !facts.proposals && !facts.empty
			? { label: "Projects view zoom" }
			: null,
		chartZoom: charted ? { label: "Org chart zoom" } : null,
		chart: people
			? {
				label: "Org chart",
				pressed: charted,
				next: charted ? MEMBERS_PEOPLE : MEMBERS_CHART,
			}
			: null,
		statusLine: editing,
		status: editing ? saveStatus(input.dirty, input.saveState) : null,
		actions,
		note: null,
		holds: pending ? "commit" : editing ? "editor" : "utilities",
	};
}

/**
 * The Projects module's facts for the current view, or `null` off Projects or without a read. A viewer
 * offered no sub-views reads the kind's default view (`view` is then `null`).
 */
function projectsFacts(
	input: RigInput,
): { empty: boolean; proposals: boolean; canCreate: boolean } | null {
	if (input.module !== "projects" || !input.handle || !input.projects) return null;
	const view = input.view ?? (input.kind === "team" ? PROJECTS_ACTIVE : PROJECTS_COMMISSIONED);
	const proposals = input.kind === "team" && view === PROJECTS_PROPOSALS;
	return {
		empty: !proposals && input.projects.emptyViews.includes(view),
		proposals,
		canCreate: input.projects.canCreateProject,
	};
}

/**
 * The rig for every layout of the page, for the island to draw them and the stylesheet to paint one.
 * On the roster index the create moves (Decision #245 (k)); in a console the lane footer's Invite
 * member and Settings move onto the phone rig when the frame hides the lane (Decision #306).
 */
export function rigLayouts(input: RigInput): RigLayouts {
	const roster = !input.handle;
	return {
		withLane: rigModel({ ...input, lane: "expanded" }),
		withRail: roster ? rigModel({ ...input, lane: "rail" }) : null,
		withoutLane: rigModel({ ...input, lane: "off-canvas" }),
	};
}

/**
 * Whether one layout of the rig draws nothing at all — no zoom, toggle, control or reason, and no
 * status to say. An idle editor's mounted status line says nothing, so it does not keep the band: the
 * rig announces from a live region outside it, and a press whose band hides lands focus on `<main>`.
 */
export function rigIsEmpty(model: RigModel): boolean {
	return !model.zoom && !model.chartZoom && !model.chart && !model.status &&
		model.actions.length === 0 && !model.note;
}

/**
 * When the footer band has nothing to show (Decision #308), as the frame's `data-band-empty` contract
 * reads it (`middle-nav.css`): `"always"` when no layout draws anything, `"beside-lane"` when only the
 * layout without the lane does (a console's Invite member and Settings move onto the phone rig), else
 * `null`. The frame then hides the band rather than draw an empty bar.
 */
export function rigBandEmpty(layouts: RigLayouts): "always" | "beside-lane" | null {
	const besideLane = rigIsEmpty(layouts.withLane) &&
		(layouts.withRail === null || rigIsEmpty(layouts.withRail));
	if (!besideLane) return null;
	return rigIsEmpty(layouts.withoutLane) ? "always" : "beside-lane";
}

/**
 * Whether the open module's body is an editor this viewer may save: a money-policy editor for the
 * money right, a team's Settings identity editor for `edit_profile`, the Roles matrix for
 * `manage_roles`. Only a team's Settings mounts the identity editor (`TeamSettingsScreen`); a
 * business's is still a placeholder, so its rig stays the utilities. Both kinds mount the Roles
 * matrix (`RolesMatrix`).
 */
export function editorOpen(
	input: Pick<RigInput, "kind" | "module" | "canManageMoney" | "canEditProfile" | "canManageRoles">,
): boolean {
	const module = input.module ?? "";
	return (input.canManageMoney && POLICY_MODULES.includes(module)) ||
		(input.kind === "team" && input.canEditProfile && module === PROFILE_EDITOR_MODULE) ||
		(input.canManageRoles === true && module === ROLES_EDITOR_MODULE);
}

/** What the policy editor's save state says, or `null` when there is nothing to say. */
export function saveStatus(dirty: boolean, state: SaveState): RigStatus | null {
	if (dirty) {
		if (state === "saving") return { text: "Saving…", tone: "saving" };
		if (state === "error") return { text: "Could not save", tone: "error" };
		return { text: "Unsaved changes", tone: "unsaved" };
	}
	return state === "saved" ? { text: "Saved", tone: "saved" } : null;
}

/** The tier of a trailing control; a link is navigation, not a button tier. */
function tierOf(action: RigAction): ButtonTier | null {
	return action.control === "button" ? action.tier : null;
}

/** How many filled controls the rig draws — never more than one (§B.8.1). */
export function rigFilledCount(model: RigModel): number {
	return model.actions.filter((a) => {
		const tier = tierOf(a);
		return tier !== null && isFilledTier(tier);
	}).length;
}
// #endregion
