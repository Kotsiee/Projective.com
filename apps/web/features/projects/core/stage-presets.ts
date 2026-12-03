import { blankStage, lockedStagePriceIds } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";

/**
 * stage-presets — the one-press structures on the Stages section of `/projects/[slug]/details`, and
 * the even split beside them. Pure: each returns the stage list to patch, or a refusal in words.
 *
 * **A preset reshapes in place; it never removes a stage.** Removing one reaches the server (PROJECTS
 * ST2, PM-WP4b) and a stage with work or money on it can only be archived, so a preset that silently
 * dropped stages would either do half its job or bypass that guard. It renames, reprices and appends:
 * a list longer than the preset is refused with the count to remove. A stage the owner has renamed
 * keeps its name; only a default name ("Stage 2", "Milestone 1", or empty) takes the preset's.
 *
 * **A frozen price is never rewritten.** Once a freelancer is onboarded onto a stage its price is
 * locked (`lockedStagePriceIds`), so any preset or split that would reprice a locked stage is refused
 * with the lock's own reason rather than applied around it.
 *
 * **Splits truncate and give the remainder to the last stage**, so the parts always sum back to the
 * total the owner typed: 1,000.01 over 30/40/30 is 300.00 · 400.00 · 300.01.
 */

// #region Presets
/** The three structures offered. */
export type StagePresetKey = "single" | "two_stage" | "three_stage";

/** One preset: its label, its share of the total per stage (basis points), and its stage names. */
export interface StagePreset {
	key: StagePresetKey;
	label: string;
	/** The split as the button states it, e.g. "50 / 50". */
	shares: string;
	/** Basis points per stage; sums to 10000. */
	bp: readonly number[];
	names: readonly string[];
}

/** The structures, in the order offered. */
export const STAGE_PRESETS: readonly StagePreset[] = [
	{ key: "single", label: "Single delivery", shares: "100%", bp: [10_000], names: ["Delivery"] },
	{
		key: "two_stage",
		label: "Kickoff and delivery",
		shares: "50 / 50",
		bp: [5_000, 5_000],
		names: ["Kickoff and core draft", "Final polish and handoff"],
	},
	{
		key: "three_stage",
		label: "Three stages",
		shares: "30 / 40 / 30",
		bp: [3_000, 4_000, 3_000],
		names: ["Discovery and architecture", "Core build", "QA and launch"],
	},
];
// #endregion

// #region Arithmetic
/**
 * Split a total across shares in basis points: each part truncated, the leftover minor units on the
 * last, so the parts sum to the total exactly.
 */
export function splitByShares(totalMinor: number, bp: readonly number[]): number[] {
	if (bp.length === 0) return [];
	const total = Math.max(0, Math.round(totalMinor));
	const parts = bp.map((share) => Math.floor((total * share) / 10_000));
	const used = parts.reduce((a, b) => a + b, 0);
	parts[parts.length - 1] += total - used;
	return parts;
}

/** Split a total evenly across `count` stages, the remainder on the last. */
export function splitEvenly(totalMinor: number, count: number): number[] {
	if (count <= 0) return [];
	const total = Math.max(0, Math.round(totalMinor));
	const each = Math.floor(total / count);
	const parts = Array.from({ length: count }, () => each);
	parts[count - 1] += total - each * count;
	return parts;
}
// #endregion

// #region Applying
/** The outcome of a preset or a split: the stage list to patch, or why it was refused. */
export type StageReshape =
	| { ok: true; stages: StageSetup[] }
	| { ok: false; reason: string };

/** A name the owner has not chosen: empty, or the form's own "Stage 3" / "Milestone 1" default. */
export function isDefaultStageName(name: string, itemLabel: string): boolean {
	const trimmed = name.trim();
	if (trimmed === "") return true;
	return new RegExp(`^${itemLabel}\\s+\\d+$`, "i").test(trimmed);
}

/** The refusal for a list whose prices a preset or split would touch while one is frozen. */
function lockedRefusal(setup: ProjectSetup, touched: readonly StageSetup[]): string | null {
	const locked = lockedStagePriceIds(setup, setup.stages);
	const hit = touched.find((stage) => locked.has(stage.id));
	return hit
		? `${hit.name || "A stage"} has a freelancer onboarded, so its price can no longer change.`
		: null;
}

/**
 * Apply a preset to the configuration: rename default-named stages, append any missing ones, and,
 * when a total is given, price every stage by the preset's shares. Without a total the prices are
 * left as they are.
 */
export function applyStagePreset(
	setup: ProjectSetup,
	preset: StagePreset,
	totalMinor: number | null,
	itemLabel: string,
	newId: () => string,
): StageReshape {
	const count = preset.bp.length;
	if (setup.stages.length > count) {
		const extra = setup.stages.length - count;
		return {
			ok: false,
			reason:
				`This project has ${setup.stages.length} ${itemLabel}s. Remove ${extra} to use ${preset.label.toLowerCase()}.`,
		};
	}
	if (totalMinor !== null) {
		const refusal = lockedRefusal(setup, setup.stages);
		if (refusal) return { ok: false, reason: refusal };
	}

	const prices = totalMinor === null ? null : splitByShares(totalMinor, preset.bp);
	const stages: StageSetup[] = [];
	for (let i = 0; i < count; i++) {
		const existing = setup.stages[i];
		const name = preset.names[i];
		const base = existing ??
			// A new stage runs after the one above it, like every stage the Add button creates.
			blankStage(newId(), name, i);
		stages.push({
			...base,
			order: i,
			name: existing && !isDefaultStageName(existing.name, itemLabel) ? existing.name : name,
			unitPriceCents: prices ? prices[i] : base.unitPriceCents,
		});
	}
	return { ok: true, stages };
}

/** Split a total evenly across the stages that exist. */
export function splitStagesEvenly(setup: ProjectSetup, totalMinor: number): StageReshape {
	if (setup.stages.length < 2) {
		return { ok: false, reason: "Add a second stage to split the total across." };
	}
	const refusal = lockedRefusal(setup, setup.stages);
	if (refusal) return { ok: false, reason: refusal };
	const prices = splitEvenly(totalMinor, setup.stages.length);
	return {
		ok: true,
		stages: setup.stages.map((stage, i) => ({ ...stage, unitPriceCents: prices[i] })),
	};
}
// #endregion
