import { type BusinessReadiness, businessReadinessOf } from "@projective/types/workspace";

/**
 * readiness.testing — the business Readiness Score document as `org.fn_compute_business_setup_score`
 * answers it (Decisions #715, #719), for the tests of the pill, its popover and modal, and the
 * console Overview: six steps in four phases, the profile scored part by part.
 */

// #region Fixtures
/** The profile's parts and their points, in the SQL's order. */
export const READINESS_PARTS = [
	["brand_mark", 10],
	["headline", 5],
	["description", 5],
	["location", 5],
] as const;

/** The steps: key, phase, points and the capability that may take it, in the SQL's order. */
export const READINESS_STEPS = [
	["profile", 1, 25, "edit_profile"],
	["kyb", 1, 30, "owner"],
	["invite_colleague", 2, 15, "invite_members"],
	["fund_wallet", 3, 15, "contribute_funds"],
	["spend_rules", 3, 5, "manage_finances"],
	["publish", 4, 10, "manage_settings"],
] as const;

/**
 * The raw document, with `done` naming steps and parts (`profile` finishes every part) and `auto` the
 * steps the plan credits.
 */
export function readinessDoc(done: readonly string[], auto: readonly string[] = []) {
	const steps = READINESS_STEPS.map(([key, phase, points, cap]) => {
		const parts = key === "profile"
			? READINESS_PARTS.map(([part, partPoints]) => ({
				key: part,
				label: `Part ${part}`,
				points: partPoints,
				completed: done.includes("profile") || done.includes(part),
			}))
			: [];
		const earned = parts.length > 0
			? parts.filter((p) => p.completed).reduce((n, p) => n + p.points, 0)
			: done.includes(key) || auto.includes(key)
			? points
			: 0;
		return {
			key,
			label: `Step ${key}`,
			points,
			earned,
			completed: earned === points,
			auto_credited: auto.includes(key),
			phase,
			required_capability: cap,
			parts,
		};
	});
	const open = steps.filter((s) => !s.completed);
	return {
		score: steps.reduce((n, s) => n + s.earned, 0),
		max_score: 100 as const,
		phase: open.length ? Math.min(...open.map((s) => s.phase)) : 4,
		delta_week: null,
		steps,
	};
}

/** The parsed score for `readinessDoc(done, auto)`. */
export function readinessScore(
	done: readonly string[],
	auto: readonly string[] = [],
): BusinessReadiness {
	const parsed = businessReadinessOf(readinessDoc(done, auto));
	if (!parsed) throw new Error("the readiness fixture did not parse");
	return parsed;
}
// #endregion
