import { signal } from "@preact/signals";
import type { ProjectSetup } from "../types/projects-types.ts";

/**
 * Setup store — the LEAF holding the owner's working copy, and nothing else.
 *
 * These three signals are declared here rather than in `core/setup-state.ts` because they have two
 * kinds of reader. The setup surface itself (header band · body form · footer rig) wants the whole
 * state machine — the save serialiser, the offline queue, the toast channel, the thin service — and
 * imports `setup-state.ts` for it. The middle-nav LANE wants only the values, on every
 * `/projects/{slug}/…` route there is, including the ones that edit nothing: a chat, a board, a file
 * grid. Importing the machine to read a title would pull the queue, the network watcher and the
 * client service into the bundle of every one of them.
 *
 * `setup-state.ts` re-exports `setupDraft` and `setupBaseline`, so nothing that already reads them
 * has to learn about this module.
 *
 * @module
 */

// #region The working copy
/** The live, possibly-unsaved configuration. `null` until the body island seeds it on mount. */
export const setupDraft = signal<ProjectSetup | null>(null);

/** The last configuration the SERVER acknowledged — the only honest measure of "unchanged". */
export const setupBaseline = signal<ProjectSetup | null>(null);
// #endregion

// #region The commit signal
/**
 * How many writes this surface has had ACKNOWLEDGED, monotonically.
 *
 * The lane re-reads the engagement when this moves and its own projection says the read would
 * change something — which is how a stage that has just been created acquires the channel the
 * sidebar needs before it can offer a link to it.
 *
 * A counter rather than a boolean or the setup itself, and each of those alternatives fails
 * differently: a boolean cannot distinguish two consecutive saves, and publishing the acknowledged
 * `ProjectSetup` would invite the lane to render the SERVER's copy — which is a render behind
 * whatever the owner has typed since, and would flicker the sidebar back one edit on every
 * auto-save. The counter says only *that* something landed; the draft stays the single source of
 * what to draw.
 */
export const setupCommitEpoch = signal<number>(0);

/** Record that a write was acknowledged by the server. */
export function markSetupCommitted(): void {
	setupCommitEpoch.value = setupCommitEpoch.value + 1;
}

/**
 * How many times the stage list has been reshaped from OUTSIDE its own fields — the Total-per-ticket
 * split (`SetupStageSplit`), a project template, or the fee breakdown's switch — monotonically.
 *
 * A field primitive seeds its value once and then owns it (`useControllable`), so a price rewritten
 * by the split would leave an open stage's price box showing the old figure beside a panel showing the
 * new one. The stage price fields, and a Task's Budget, key on this counter, so a reshape remounts them from the draft,
 * while ordinary typing (which never moves it) keeps focus and caret where they are.
 */
export const stageReshapeEpoch = signal<number>(0);

/** Record that the split, a template or the fee breakdown's switch rewrote the prices. */
export function markStagesReshaped(): void {
	stageReshapeEpoch.value = stageReshapeEpoch.value + 1;
}
// #endregion
