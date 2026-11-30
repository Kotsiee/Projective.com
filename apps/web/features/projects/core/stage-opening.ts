import type { DevStageStart } from "@web/utils/dev-seam.ts";

/**
 * A stage's opening as the header and the Timeline draw it (PM-D7b, Decision #608): what it waits for,
 * and when it is due to open. Both come from the DTO (`projects.get_stage_openings`); this module only
 * lays the Dev Context Switcher's `stageStart` over them, so the island never derives an opening.
 */
export interface StageOpening {
	/** The predecessor's name while the stage waits; `null` once it is open. */
	waitingFor: string | null;
	/** The ISO instant it is due to open, once its predecessor has completed or started. */
	opensAt: string | null;
}

/** What a waiting stage names when the DTO has no predecessor to name (a simulated wait). */
const SAMPLE_PREDECESSOR = "the stage before it";
/** How far ahead the `opening_scheduled` sample opens: two days, the probe's own delay. */
const SAMPLE_OPENS_IN_MS = 2 * 86_400_000;

/**
 * Lay the `stageStart` override over a stage's server opening: `open` clears it, `waiting` waits
 * with no date, `opening_scheduled` opens two days from `now`; `auto` (or no seam) keeps the server's.
 */
export function applyStageStart(
	opening: StageOpening,
	override: DevStageStart | undefined,
	now: number = Date.now(),
): StageOpening {
	switch (override) {
		case "open":
			return { waitingFor: null, opensAt: null };
		case "waiting":
			return { waitingFor: opening.waitingFor ?? SAMPLE_PREDECESSOR, opensAt: null };
		case "opening_scheduled":
			return {
				waitingFor: opening.waitingFor ?? SAMPLE_PREDECESSOR,
				opensAt: new Date(now + SAMPLE_OPENS_IN_MS).toISOString(),
			};
		default:
			return opening;
	}
}

/**
 * Lay the override over every stage in a list (the board's, the Timeline's), as the axis's hint says:
 * every stage reads open, waiting or scheduled. Under `auto` the list itself comes back, so a computed
 * that reads it does not churn.
 */
export function withStageStarts<T extends StageOpening>(
	stages: T[],
	override: DevStageStart | undefined,
	now: number = Date.now(),
): T[] {
	if (!override || override === "auto") return stages;
	return stages.map((stage) => ({ ...stage, ...applyStageStart(stage, override, now) }));
}
