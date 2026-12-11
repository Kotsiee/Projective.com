import { z } from "zod";

/**
 * `org` onboarding progress — how far a person's own profile is set up (Decision #155).
 *
 * The RULE lives in exactly one place, `org.fn_compute_profile_setup_progress` (00001010): the weights,
 * the step order and the next-action priority are computed there from stored state, and this module
 * only carries the result. Nothing here may re-derive a score — a dev simulation substitutes a whole
 * {@link ProfileSetupProgress} rather than re-implementing the weights.
 */

// #region Vocabulary
/**
 * The setup steps, in checklist order. Weights (SQL): account 20 · email_verified 10 · skills 10 —
 * the 40 a finished sign-up earns — then avatar 20 · profile_copy 20 · working_hours 20.
 */
export const SetupStepKeySchema = z.enum([
	"account",
	"email_verified",
	"skills",
	"avatar",
	"profile_copy",
	"working_hours",
]);
export type SetupStepKey = z.infer<typeof SetupStepKeySchema>;

/** Every step, in the order a checklist lists them. */
export const SETUP_STEP_ORDER: readonly SetupStepKey[] = SetupStepKeySchema.options;

/**
 * The single highest-yield next step the function suggests. Beyond the setup steps it includes a
 * seller's earning gate (`verify_identity`, `add_payout`) and a buyer's freelancer unlock.
 */
export const SetupActionSchema = z.enum([
	"verify_email",
	"verify_identity",
	"add_payout",
	"add_photo",
	"write_profile",
	"publish_hours",
	"add_skills",
	"complete_account",
	"become_partner",
]);
export type SetupAction = z.infer<typeof SetupActionSchema>;
// #endregion

// #region Progress
/** The computed setup progress of one person. */
export const ProfileSetupProgressSchema = z.object({
	/** `0`–`100`; a finished sign-up reads 40. */
	score: z.number().int().min(0).max(100),
	/** The steps already done, in checklist order. */
	completedKeys: z.array(SetupStepKeySchema),
	/**
	 * The steps that do not apply to this person — working hours for an under-18 account, which
	 * publishes none (Decision #208). They leave the checklist, and the score is taken without them.
	 */
	notApplicableKeys: z.array(SetupStepKeySchema).optional(),
	/** The next step worth taking, or `null` when nothing is left. */
	nextSuggestedAction: SetupActionSchema.nullable(),
});
export type ProfileSetupProgress = z.infer<typeof ProfileSetupProgressSchema>;

/** The RPC's snake_case answer, parsed straight into {@link ProfileSetupProgress}. */
export const ProfileSetupProgressRowSchema = z
	.object({
		score: z.number().int().min(0).max(100),
		completed_keys: z.array(SetupStepKeySchema),
		not_applicable_keys: z.array(SetupStepKeySchema).default([]),
		next_suggested_action: SetupActionSchema.nullable(),
	})
	.transform((row): ProfileSetupProgress => ({
		score: row.score,
		completedKeys: row.completed_keys,
		notApplicableKeys: row.not_applicable_keys,
		nextSuggestedAction: row.next_suggested_action,
	}));

/** The steps still to do, in checklist order. */
export function pendingSetupSteps(progress: ProfileSetupProgress): SetupStepKey[] {
	const settled = new Set([...progress.completedKeys, ...(progress.notApplicableKeys ?? [])]);
	return SETUP_STEP_ORDER.filter((key) => !settled.has(key));
}
// #endregion

// #region A person's own name (PRD-D24)
/**
 * `org.check_public_name(p_first_name, p_last_name)` (00001010, service role only): why the public-copy
 * floor would refuse a person's name (Decision #748). The floor's own sentence under `first_name`,
 * `last_name`, both, or `{}` when the name may be shown. `/join` asks before the account exists and
 * answers under the name's field; sign-up provisioning withholds a refused name rather than failing,
 * so the person shows as their `@handle` until they set a clean one.
 */
export const PublicNameRefusalSchema = z.object({
	first_name: z.string().min(1).optional(),
	last_name: z.string().min(1).optional(),
}).strict();
export type PublicNameRefusal = z.infer<typeof PublicNameRefusalSchema>;
// #endregion
