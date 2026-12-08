import { z } from "zod";
import { ProfileHoursSchema, ProfileStandingSchema } from "../profile/profile.ts";
import { ProfileSetupProgressSchema } from "../org/onboarding.ts";
import { VerificationStampSchema } from "../org/standing.ts";
import { DiscoveryScoreSummarySchema } from "../explore/discovery-score.ts";
import { PresenceDocumentSchema } from "../org/presence.ts";

/**
 * profile-setup — the account-setup read behind the header account popover: the acting PERSON's own
 * setup progress, their verification stamp, and the two published projections the popover draws
 * beside the ring (`GET /api/user/setup`).
 *
 * The percentage is computed in ONE place, `org.fn_compute_profile_setup_progress` (Decision #155,
 * reversing #149(A)'s TypeScript rule); {@link AccountSetupSchema} only carries what it answered. An
 * unreadable setup is `setup: null`, which draws no ring — never a ring at 0%.
 */

// #region Account setup
export const AccountSetupSchema = z.object({
	/**
	 * The PERSON's own handle, without the `@` (`org.users_public.username`). Distinct from
	 * `UserContext.handle`, which is the ENTITY's slug while acting as a team, business or
	 * enterprise — the setup steps edit the person's profile, never the entity's.
	 */
	handle: z.string().max(40),
	/** Whether the person holds a seller (freelancer) profile. */
	seller: z.boolean(),
	/** The computed progress and the next step worth taking. */
	progress: ProfileSetupProgressSchema,
	/** The person's strongest verification authority (`none` until a check lands). */
	verificationStamp: VerificationStampSchema,
	/** The published weekly hours (own timezone), or `null` when none are published. */
	hours: ProfileHoursSchema.nullable(),
	/** The earned Standing rung; `null` for a buyer-only person, who has no seller standing. */
	standing: ProfileStandingSchema.nullable(),
	/**
	 * The ACTING seller's Discovery Score (Decision #675): the person's own in a personal context, the
	 * team's in a team context for a member who edits its profile. A seller's popover shows this one
	 * row in place of the profile-setup nudge; absent or `null` for a buyer, a business, or a read that
	 * could not be made — the popover then keeps the setup nudge (Decision #155).
	 */
	discovery: DiscoveryScoreSummarySchema.nullable().optional(),
	/**
	 * The person's held Workload Intensity against their Global Soft Cap (`ProjectWorkloadService.mine`)
	 * — a seller's only, so the presence pip can read `Busy` inside working hours once the cap is
	 * reached (Decision #680 ruling (B)). Absent or `null` for a buyer or a read that failed; the pip
	 * then reads from the hours alone.
	 */
	workload: z.object({ current: z.number().min(0), cap: z.number().min(0) }).nullable().optional(),
	/**
	 * The person's own status document (Decision #701, `org.fn_profile_presence` as its owner reads
	 * it): what they set, whether it is shown, and what holds their time now. Absent or `null` when the
	 * read could not be made; the dot then reads from the hours alone, as `auto` would.
	 */
	presence: PresenceDocumentSchema.nullable().optional(),
});
export type AccountSetup = z.infer<typeof AccountSetupSchema>;
// #endregion
