import {
	type EngagementArchetype,
	findStageChannel,
	isDiscussionRef,
} from "@projective/types/projects";
import type { ProjectDetail } from "../types/projects-types.ts";

/**
 * view-sets — which views each project type answers, as ONE table read by three readers: the channel
 * header's tabs (`visibleChannelTabKeys`), the lane's view links (`projectViewLinks`) and the route
 * guard (`typeAbsentViewRedirect`). A tab and the route behind it cannot disagree about whether a view
 * exists when both ask the same question of the same table (Decision #338, ruling P7: a `303` to the
 * parent page for a view a type does not answer; audit D11).
 *
 * Pure and DOM-free, and clear of the dev seam: `channel-view.ts` reaches it through
 * `session-model.ts`, and `utils/dev.ts` reads `import.meta.env` when it loads, which a server guard
 * and a plain `deno test` cannot afford.
 *
 * @module
 */

// #region Channel tab sets
/** Which of the four project types a channel belongs to — the axis the tab matrix is keyed on. */
export type ChannelArchetype = EngagementArchetype;

/**
 * The channel tab sets, by project type and by room — the maximum a viewer can see, before the role
 * gates in `visibleChannelTabKeys` narrow it (Decision #134).
 *
 *   - **Task** — Discussion: Chat. No stage channels.
 *   - **One-off** — Discussion: Chat · Files · Members · Details. Stage: Chat · Files · Submissions ·
 *     Members · Details.
 *   - **Pipeline** — Discussion: Chat · Files · Members · Details. Stage: Chat · Files · Submissions ·
 *     Tasks · Timeline · Members · Details.
 *   - **Session** — Discussion: Chat. No stage channels.
 *
 * `stage: null` means the type has no stage channels; a stage room reached by address there shows
 * Chat alone. Every other room (a team room, a DM, a session sub-group) shows Chat · Files · Members
 * ({@link OTHER_ROOM_TABS}). No set carries Calendar: the `[channelId]/calendar` route answers `303`
 * to its room until one does.
 */
export const CHANNEL_TAB_MATRIX: Record<
	ChannelArchetype,
	{ discussion: readonly string[]; stage: readonly string[] | null }
> = {
	task: { discussion: ["chat"], stage: null },
	one_off: {
		discussion: ["chat", "files", "members", "details"],
		stage: ["chat", "files", "submissions", "members", "details"],
	},
	pipeline: {
		discussion: ["chat", "files", "members", "details"],
		stage: ["chat", "files", "submissions", "tasks", "timeline", "members", "details"],
	},
	session: { discussion: ["chat"], stage: null },
};

/** The tabs of a room that is neither the discussion nor a stage — a team room, a DM, a sub-group. */
export const OTHER_ROOM_TABS: readonly string[] = ["chat", "files", "members"];

/** Which row of {@link CHANNEL_TAB_MATRIX} a room takes. */
export type RoomKind = "discussion" | "stage" | "other";

/** The tab set a room shows on a type, before the role gates narrow it. */
export function roomTabSet(archetype: ChannelArchetype, room: RoomKind): readonly string[] {
	const sets = CHANNEL_TAB_MATRIX[archetype];
	if (room === "discussion") return sets.discussion;
	if (room === "stage") return sets.stage ?? ["chat"];
	return OTHER_ROOM_TABS;
}

/**
 * The kind of room a routed channel ref opens: the word `discussion` is the discussion, a stage's
 * `stg-…` slug a stage ({@link findStageChannel}), anything else another room. The header reads the same split
 * from `resolveChannelMeta` (`isDiscussionRef(meta.ref)` · `meta.kind`), so both sides place a ref in
 * the same row.
 */
export function roomKindOf(detail: Pick<ProjectDetail, "channels">, ref: string): RoomKind {
	if (isDiscussionRef(ref)) return "discussion";
	return findStageChannel(detail.channels.stages, ref) ? "stage" : "other";
}
// #endregion

// #region Lane view sets
/** The lane views that depend on the project type; Overview, Discussion, Files and Members do not. */
export type LaneTypeView = "board" | "timeline" | "calendar" | "submissions";

/**
 * The lane's type-dependent views, per archetype (Decisions #121, #134):
 *
 *   - **Task** — Submissions. No Board and no Timeline: one ticket on one stage has nothing to lay out.
 *   - **One-off** — Timeline · Submissions. Its board IS its timeline (PRODUCT_SPEC §Project Types).
 *   - **Pipeline** — Board · Submissions. Its timeline is a stage's view, not a lane destination.
 *   - **Session** — Calendar. A session has no stage submissions, and its time axis is a calendar.
 *
 * The `/board` and both Submissions routes answer from this row; `/timeline` and `/calendar` keep the
 * Task guard (`taskAbsentViewRedirect`), so a pipeline's `/timeline` and a staged engagement's
 * `/calendar` still render although the lane does not link them (audit §1.2, open with no prompt).
 */
export const LANE_VIEW_MATRIX: Record<EngagementArchetype, readonly LaneTypeView[]> = {
	task: ["submissions"],
	one_off: ["timeline", "submissions"],
	pipeline: ["board", "submissions"],
	session: ["calendar"],
};

/** Whether the lane of an engagement of this type offers the view. */
export function laneHasView(archetype: EngagementArchetype, view: LaneTypeView): boolean {
	return LANE_VIEW_MATRIX[archetype].includes(view);
}
// #endregion

// #region The page a type-absent view belongs to
/** Where a view is asked for: the engagement's lane, or one of its rooms. */
export type TypeViewScope =
	| { kind: "project"; view: LaneTypeView }
	| { kind: "channel"; view: string; ref: string; room: RoomKind };

/**
 * The page a request for a view is sent to when its type does not answer it, or `null` when the view
 * renders: the engagement for a lane view, the room (by the ref it was addressed with) for a tab.
 */
export function typeAbsentViewTarget(
	archetype: EngagementArchetype,
	projectSlug: string,
	scope: TypeViewScope,
): string | null {
	const project = `/projects/${encodeURIComponent(projectSlug)}`;
	if (scope.kind === "project") return laneHasView(archetype, scope.view) ? null : project;
	return roomTabSet(archetype, scope.room).includes(scope.view)
		? null
		: `${project}/${encodeURIComponent(scope.ref)}`;
}
// #endregion
