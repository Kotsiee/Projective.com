import { z } from "zod";
import { WorkspaceCapability } from "./common.ts";

/**
 * `readiness` — a business's Readiness Score (Decision #715): one earned number from 0 to 100 for how
 * ready the business is to commission work, as six ordered steps in personal onboarding's order since
 * Decision #719 — the business profile first, scored part by part, then the business verified. It mirrors
 * `org.fn_compute_business_setup_score` 1:1 (carried on `org.get_workspace_detail`'s `readiness`), so
 * the console's Overview pill and its Profile's owner bar read one payload.
 *
 * A team has no score of this kind: a team is a seller, and its readiness is the canonical Discovery
 * Score (`search.fn_compute_team_discovery_score`, Decisions #670, #675, #690 — owner ruling A of #715).
 */

// #region Steps
/** The six steps, in the order the score is met. */
export const BusinessReadinessStepKey = z.enum([
	"profile",
	"kyb",
	"invite_colleague",
	"fund_wallet",
	"spend_rules",
	"publish",
]);
export type BusinessReadinessStepKey = z.infer<typeof BusinessReadinessStepKey>;

/** The profile step's parts (Decision #719): each opens its own editor on the console's Profile. */
export const BusinessReadinessPartKey = z.enum([
	"brand_mark",
	"headline",
	"description",
	"location",
]);
export type BusinessReadinessPartKey = z.infer<typeof BusinessReadinessPartKey>;

/** One part of a step scored part by part: its own points, and whether it is done. */
export const BusinessReadinessPartSchema = z.object({
	key: BusinessReadinessPartKey,
	label: z.string().max(80),
	points: z.number().int().min(0).max(100),
	completed: z.boolean(),
});
export type BusinessReadinessPart = z.infer<typeof BusinessReadinessPartSchema>;

/** Who may act on a step: a workspace capability, or the owner's seat alone (the KYB check). */
export const ReadinessActor = z.union([WorkspaceCapability, z.literal("owner")]);
export type ReadinessActor = z.infer<typeof ReadinessActor>;

/** One step: its points, what is earned, whether it is done, who may take it, and its parts. */
export const BusinessReadinessStepSchema = z.object({
	key: BusinessReadinessStepKey,
	label: z.string().max(80),
	points: z.number().int().min(0).max(100),
	/** `points` once done, else 0 — or, for a step with parts, its done parts' points. */
	earned: z.number().int().min(0).max(100),
	completed: z.boolean(),
	/** Done because the plan does not offer the control (Spend rules on a Free business). */
	autoCredited: z.boolean(),
	/** 1 Profile & trust · 2 Team · 3 Money · 4 Go live. */
	phase: z.number().int().min(1).max(4),
	requiredCapability: ReadinessActor,
	/** The profile's parts, in order; empty for a single-action step. */
	parts: z.array(BusinessReadinessPartSchema).max(4),
});
export type BusinessReadinessStep = z.infer<typeof BusinessReadinessStepSchema>;
// #endregion

// #region Score
/** The score: its total, the phase reached, and every step in order. */
export const BusinessReadinessSchema = z.object({
	score: z.number().int().min(0).max(100),
	maxScore: z.literal(100),
	/** The first phase with an open step; 4 once every step is done. */
	phase: z.number().int().min(1).max(4),
	/** The week's change — `null`: no history of this score is kept, so none is claimed. */
	deltaWeek: z.number().int().nullable(),
	steps: z.array(BusinessReadinessStepSchema).max(6),
});
export type BusinessReadiness = z.infer<typeof BusinessReadinessSchema>;

/** The raw document `org.fn_compute_business_setup_score` returns (snake_case, as stored). */
export const BusinessReadinessDocSchema = z.object({
	score: z.number().int().min(0).max(100),
	max_score: z.literal(100),
	phase: z.number().int().min(1).max(4),
	delta_week: z.number().int().nullable(),
	steps: z.array(z.object({
		key: BusinessReadinessStepKey,
		label: z.string().max(80),
		points: z.number().int(),
		earned: z.number().int(),
		completed: z.boolean(),
		auto_credited: z.boolean(),
		phase: z.number().int(),
		required_capability: ReadinessActor,
		parts: z.array(BusinessReadinessPartSchema).max(4),
	})).max(6),
});
export type BusinessReadinessDoc = z.infer<typeof BusinessReadinessDocSchema>;

/** The read's document as the projection, or `null` for a missing or drifted one (never a guess). */
export function businessReadinessOf(raw: unknown): BusinessReadiness | null {
	const parsed = BusinessReadinessDocSchema.safeParse(raw);
	if (!parsed.success) return null;
	const d = parsed.data;
	return {
		score: d.score,
		maxScore: 100,
		phase: d.phase,
		deltaWeek: d.delta_week,
		steps: d.steps.map((s) => ({
			key: s.key,
			label: s.label,
			points: s.points,
			earned: s.earned,
			completed: s.completed,
			autoCredited: s.auto_credited,
			phase: s.phase,
			requiredCapability: s.required_capability,
			parts: s.parts,
		})),
	};
}

/** The phase names, in order. */
export const READINESS_PHASE_LABEL: Readonly<Record<number, string>> = {
	1: "Profile & trust",
	2: "Team",
	3: "Money",
	4: "Go live",
};

/**
 * Whether a viewer may take a step: the capability it names, or the owner's seat for an owner-only
 * step. The console mutes a step its viewer cannot take rather than offering a dead end.
 */
export function mayTakeReadinessStep(
	step: Pick<BusinessReadinessStep, "requiredCapability">,
	viewer: { capabilities: readonly WorkspaceCapability[]; isOwner: boolean },
): boolean {
	return step.requiredCapability === "owner"
		? viewer.isOwner
		: viewer.isOwner || viewer.capabilities.includes(step.requiredCapability);
}
// #endregion
