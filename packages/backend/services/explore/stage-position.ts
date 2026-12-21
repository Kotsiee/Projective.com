import type { ProjectStageFilter, ProjectStageStatus } from "@projective/types/explore";
import type { StageRow } from "./live-catalog.ts";

/**
 * Where a public project's stages stand, and which one it is on: the one rule the project page, its
 * Preview, the cards, the link previews and Explore's Stage filter read (Decision #777).
 */

/** The columns that say where a stage stands. */
export type StagePosition = Pick<StageRow, "status" | "started_at">;

/**
 * Where a stage stands, in the page's three words: settled, under way, or still to come. The stored
 * status says where the money stands, never what the work is doing (`stage-status.ts`): a hire makes it
 * `assigned` and a funding `in_progress`, both before anyone starts. So "In progress" is read from
 * `started_at`, stamped as the first ticket on the stage enters work. A cancelled stage has no word of
 * its own here, and is never under way.
 */
export function stageStatus(stage: StagePosition): ProjectStageStatus {
	if (stage.status === "approved" || stage.status === "paid") return "completed";
	return stage.started_at && stage.status !== "cancelled" ? "active" : "upcoming";
}

/**
 * The stage a project is on: the first one under way, else the next still to come. `undefined` once
 * every stage is settled or cancelled, when no stage is current. `stages` is in run order.
 */
export function currentStageOf<T extends StagePosition>(stages: readonly T[]): T | undefined {
	return stages.find((s) => stageStatus(s) === "active") ??
		stages.find((s) => s.status !== "cancelled" && stageStatus(s) === "upcoming");
}

/** The columns that say whether a stage is taking people on. */
export type StageHiring =
	& StagePosition
	& Pick<StageRow, "id" | "hire_trigger_active" | "is_personal" | "capacity" | "seat_count">;

/**
 * Whether a stage is taking applications — the same test `projects.apply_to_project` refuses on (hire
 * trigger on, and the stage open or underway), so the apply modal never offers a stage the write will
 * turn away. A personal stage (Decision #779) is worked by the client side and hires nobody.
 */
export function acceptsApplications(
	stage: Pick<StageRow, "status" | "hire_trigger_active" | "is_personal">,
): boolean {
	return stage.is_personal !== true && stage.hire_trigger_active !== false &&
		(stage.status === "open" || stage.status === "assigned" || stage.status === "in_progress");
}

/** How many people hold a seat now, by stage id; only limited stages are counted. */
export type TakenSeats = Readonly<Record<string, number>>;

/**
 * The seats a stage offers: any number, or `open` of `total`. `null` when it takes no applications
 * (settled, closed to hiring, or personal), so a finished stage never advertises one. Read from the
 * capacity its client set, less the people on it, since nothing in the app posts a `stage_open_seats`
 * row (Decision #777).
 */
export function stageSeatsOf(
	stage: StageHiring,
	taken: TakenSeats,
): { unlimited: boolean; open: number; total: number } | null {
	if (!acceptsApplications(stage)) return null;
	if (stage.capacity !== "limited") return { unlimited: true, open: 0, total: 0 };
	const total = stage.seat_count ?? 0;
	return { unlimited: false, open: Math.max(0, total - (taken[stage.id] ?? 0)), total };
}

/**
 * The Stage filter's options a project answers, from its stages in any order. A project between two
 * stages, one settled and the next not begun, is neither planning nor in progress.
 */
export function stageFiltersOf(
	stages: readonly StageHiring[],
	taken: TakenSeats,
): ProjectStageFilter[] {
	const seatLeft = (s: StageHiring) => {
		const seats = stageSeatsOf(s, taken);
		return !!seats && (seats.unlimited || seats.open > 0);
	};
	const begun = stages.some((s) => s.started_at || stageStatus(s) === "completed");
	const filters: ProjectStageFilter[] = [];
	if (stages.some(seatLeft)) filters.push("hiring");
	if (!begun && currentStageOf(stages)) filters.push("planning");
	if (stages.some((s) => stageStatus(s) === "active")) filters.push("in-progress");
	return filters;
}
