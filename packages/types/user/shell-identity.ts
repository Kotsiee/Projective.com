import { z } from "zod";
import { CurrentUserSchema } from "./current-user.ts";
import { type AccountSetup, AccountSetupSchema } from "./profile-setup.ts";
import { DEFAULT_AVATAR_URL } from "./avatar.ts";
import { VerificationStampSchema } from "../org/standing.ts";
import { DISCOVERY_SETUP_POINTS, type DiscoveryScoreSummary } from "../explore/discovery-score.ts";
import type { ContextType } from "../auth/mod.ts";

/**
 * user/shell-identity — the Zod SSOT for the **shell identity snapshot**: everything the signed-in
 * header's account trigger draws (the photo, the name, the handle, the verification stamp, the
 * completion ring and the presence pip), resolved on the SERVER for the first byte and kept in
 * `sessionStorage` so the trigger never flashes initials before the photo or mounts its ring late.
 *
 * It is a derived read projection over {@link CurrentUserSchema} (`GET /api/user/me`) and
 * {@link AccountSetupSchema} (`GET /api/user/setup`) — no table of its own, so it lands with no
 * migration. The account part is a PICK of the projection: the email and the display preferences are
 * left out on purpose, because this snapshot travels in every page's HTML and in `sessionStorage`,
 * and the header uses neither. The flat fields are derived by {@link shellIdentityOf} from the two
 * parts, so they cannot drift from what the popover renders.
 */

// #region Ring rule
/**
 * Whose Discovery Score the header shows, if anyone's (Decision #675): the team's in a team context,
 * the person's own when they sell in a personal one; `null` (the profile-setup ring) otherwise.
 */
export function discoveryScoreSubjectOf(
	contextType: ContextType,
	seller: boolean,
): "team" | "freelancer" | null {
	if (contextType === "team") return "team";
	return seller && contextType === "personal" ? "freelancer" : null;
}

/**
 * The completion ring's percentage — the ONE rule the header trigger, the popover and the server
 * snapshot share. A seller's ring runs to Phase 1's {@link DISCOVERY_SETUP_POINTS} and reads complete
 * from then on (capped at 99 until it gets there, so it never claims a finish early); everyone else's
 * is the profile-setup score (Decision #155). `null` — no ring — when neither was measured.
 */
export function profileRingPercent(
	discovery: Pick<DiscoveryScoreSummary, "phase" | "score"> | null,
	setupScore: number | null,
): number | null {
	if (discovery) {
		return discovery.phase === "setup"
			? Math.min(99, Math.round((discovery.score / DISCOVERY_SETUP_POINTS) * 100))
			: 100;
	}
	return setupScore;
}
// #endregion

// #region Shape
/** The account part: the {@link CurrentUserSchema} fields the header draws, nothing else. */
export const ShellAccountSchema = CurrentUserSchema.pick({
	userId: true,
	handle: true,
	name: true,
	avatar: true,
	role: true,
	workspace: true,
});
export type ShellAccount = z.infer<typeof ShellAccountSchema>;

/**
 * The account chrome as one read (`GET /api/user/me`, WP13): the projection the popover binds to and
 * the setup behind its ring, pip and nudge, served from one cached entry per reader and acting
 * context. `setup` is `null` when it could not be read.
 */
export const AccountChromeSchema = z.object({
	user: CurrentUserSchema,
	setup: AccountSetupSchema.nullable(),
});
export type AccountChrome = z.infer<typeof AccountChromeSchema>;

export const ShellIdentitySchema = z.object({
	/** The signed-in user (`auth.users.id`). Half of the snapshot's key. */
	userId: z.string().min(1).max(64),
	/** The acting context, as {@link shellContextKey} writes it. The other half of the key. */
	contextKey: z.string().min(1).max(160),
	/** The display name the trigger speaks and draws initials from. */
	displayName: z.string().max(160),
	/** The acting `@handle`, without the `@`, or `null` when unresolved. */
	handle: z.string().max(40).nullable(),
	/** The photo to draw — the person's own, or {@link DEFAULT_AVATAR_URL}. Never empty. */
	avatarUrl: z.string().min(1),
	/** The person's strongest verification authority (`none` until a check lands, or unread). */
	verificationStamp: VerificationStampSchema,
	/** The completion ring, `0`–`100` ({@link profileRingPercent}); `null` draws no ring. */
	profileCompleteness: z.number().int().min(0).max(100).nullable(),
	/** The account part the popover binds to. */
	account: ShellAccountSchema,
	/** The setup read behind the ring, the pip and the nudge; `null` when it could not be made. */
	setup: AccountSetupSchema.nullable(),
	/** When the OLDER of the two parts was read (epoch ms) — the client revalidates past a threshold. */
	readAt: z.number().int().min(0),
});
export type ShellIdentity = z.infer<typeof ShellIdentitySchema>;
// #endregion

// #region Builders
/**
 * The acting-context half of the snapshot's key. A context switch, a team or a business re-keys it,
 * so one context's face and ring are never painted under another.
 */
export function shellContextKey(
	context: { contextType: ContextType; contextId?: string | null },
): string {
	return `${context.contextType}:${context.contextId ?? "self"}`;
}

/** Compose the snapshot from its two reads; the flat fields are derived, never stored apart. */
export function shellIdentityOf(input: {
	account: ShellAccount;
	setup: AccountSetup | null;
	contextType: ContextType;
	contextId?: string | null;
	isFreelancer: boolean;
	readAt: number;
}): ShellIdentity | null {
	const { account, setup } = input;
	if (!account.userId) return null;
	const seller = setup?.seller ?? input.isFreelancer;
	const subject = discoveryScoreSubjectOf(input.contextType, seller);
	return {
		userId: account.userId,
		contextKey: shellContextKey(input),
		displayName: account.name,
		handle: account.handle,
		avatarUrl: account.avatar || DEFAULT_AVATAR_URL,
		verificationStamp: setup?.verificationStamp ?? "none",
		profileCompleteness: profileRingPercent(
			subject ? setup?.discovery ?? null : null,
			setup?.progress.score ?? null,
		),
		account: {
			userId: account.userId,
			handle: account.handle,
			name: account.name,
			avatar: account.avatar,
			role: account.role,
			workspace: account.workspace,
		},
		setup,
		readAt: input.readAt,
	};
}
// #endregion
