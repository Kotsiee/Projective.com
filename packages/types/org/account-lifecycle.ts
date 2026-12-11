import { z } from "zod";
import { ErasedGrantRowSchema } from "../integrations/secrets.ts";
import { CaptchaTokenSchema } from "../auth/captcha.ts";
import { REAUTH_PASSWORD_MAX_LENGTH } from "./user-emails.ts";

/**
 * org account lifecycle — the Zod SSOT for a person's own @handle changes and scheduled removals
 * (migration 00001060, `org.handle_changes` · `org.deletion_requests`).
 *
 * The RULES live in SQL (`org.fn_handle_change_policy`, `org.fn_account_blockers`); this module only
 * carries their answers, so a dev simulation substitutes an answer rather than re-deriving one.
 */

// #region Constants
/** The handle change policy — mirrored by `org.fn_handle_change_policy`. */
export const HANDLE_POLICY = Object.freeze({
	/** Changes allowed inside one window. */
	changesPerWindow: 2,
	/** The window a correction must land in, in days. */
	windowDays: 3,
	/** How long changes lock after the window's last change, in days. */
	lockDays: 90,
	/** How long a released handle is held for its previous owner, in days. */
	holdDays: 90,
});

/**
 * The legal ceiling on an explicit erasure, in days (GDPR Art. 12(3); Decision #336, ruling I1 (b)).
 * The windows themselves are `security.platform_params` dials (`erasure_freelancer_profile_days`,
 * `erasure_account_days`), read through `org.get_account_lifecycle`'s `windows`; never hard-code one.
 */
export const ERASURE_CEILING_DAYS = 30;

/** The phrase a person types to confirm a removal — checked again by the definer. */
export const DELETION_CONFIRMATION = "CONFIRM";
// #endregion

// #region Handle policy
/** Where a person stands under the handle change policy. */
export const HandlePolicySchema = z.object({
	handle: z.string(),
	/** Changes left right now: 2 (a fresh window), 1 (inside a window), 0 (locked). */
	remaining: z.number().int().min(0).max(2),
	/** When the open correction window closes, while one is open. */
	windowEndsAt: z.string().nullable(),
	/** When changes unlock, while locked. */
	lockedUntil: z.string().nullable(),
	lastChangedAt: z.string().nullable(),
	totalChanges: z.number().int().min(0),
});
export type HandlePolicy = z.infer<typeof HandlePolicySchema>;

/** The definer's snake_case answer, parsed straight into {@link HandlePolicy}. */
export const HandlePolicyRowSchema = z
	.object({
		handle: z.string(),
		remaining: z.number().int().min(0).max(2),
		window_ends_at: z.string().nullable(),
		locked_until: z.string().nullable(),
		last_changed_at: z.string().nullable(),
		total_changes: z.number().int().min(0),
	})
	.transform((row): HandlePolicy => ({
		handle: row.handle,
		remaining: row.remaining,
		windowEndsAt: row.window_ends_at,
		lockedUntil: row.locked_until,
		lastChangedAt: row.last_changed_at,
		totalChanges: row.total_changes,
	}));

/** `POST /api/user/handle`. */
export const ChangeHandleSchema = z.object({
	handle: z.string().trim().min(1).max(40),
}).strict();
export type ChangeHandle = z.infer<typeof ChangeHandleSchema>;
// #endregion

// #region Scheduled removals
export const DeletionScope = z.enum(["freelancer_profile", "account"]);
export type DeletionScope = z.infer<typeof DeletionScope>;

/** What stands between a person and scheduling a removal (`org.fn_account_blockers`). */
export const DeletionBlocker = z.enum([
	"escrow_held",
	"live_work",
	"wallet_balance",
	"active_projects",
	"owns_workspaces",
	/** The freelancer scope only: a team needs the freelancer persona (Decision #610 (A)). */
	"owns_teams",
]);
export type DeletionBlocker = z.infer<typeof DeletionBlocker>;

/**
 * A seat scheduling would leave at once (`org.fn_erasure_seats`; IDENTITY ERA3, Decision #336 ruling
 * I1 (c), #610 (A)). A cancel does not give it back.
 */
export const ErasureSeatSchema = z.object({
	kind: z.enum(["team", "business", "enterprise"]),
	handle: z.string(),
	name: z.string(),
});
export type ErasureSeat = z.infer<typeof ErasureSeatSchema>;

/** One open request. */
export const DeletionRequestSchema = z.object({
	id: z.string(),
	scope: DeletionScope,
	requestedAt: z.string(),
	scheduledFor: z.string(),
	/**
	 * An explicit erasure of the freelancer data (`metadata.explicit`): it waits the erasure window,
	 * not the switch-to-client one. Always false for an account deletion.
	 */
	explicit: z.boolean(),
});
export type DeletionRequest = z.infer<typeof DeletionRequestSchema>;

const DeletionRequestRowSchema = z
	.object({
		id: z.string(),
		scope: DeletionScope,
		status: z.literal("scheduled"),
		requested_at: z.string(),
		scheduled_for: z.string(),
		explicit: z.boolean(),
	})
	.transform((row): DeletionRequest => ({
		id: row.id,
		scope: row.scope,
		requestedAt: row.requested_at,
		scheduledFor: row.scheduled_for,
		explicit: row.explicit,
	}));

/**
 * How long each removal would wait if scheduled now, in days (`org.fn_erasure_window`): the person's
 * country picks a dial's override, and an unusable dial reads as the 30-day ceiling.
 */
export const DeletionWindowsSchema = z.object({
	/** A switch to client, which can be undone until it runs (`erasure_freelancer_profile_days`). */
	freelancerProfileDays: z.number().int().min(1),
	/** An account deletion or an explicit erasure of the freelancer data (`erasure_account_days`). */
	erasureDays: z.number().int().min(1).max(ERASURE_CEILING_DAYS),
});
export type DeletionWindows = z.infer<typeof DeletionWindowsSchema>;

/**
 * How an erasure (the account, or an explicit erasure of the freelancer data) asks the person to
 * confirm it is them (Decision #729, narrowed by #743): `code`, a code from their authenticator (the
 * step-up); `password`, their current password; `google`, a Google sign-in, for an account that only
 * signs in with Google. `org.get_account_lifecycle` says which; `security.fn_assert_erasure_reauth`
 * is the gate.
 */
export const ErasureCheck = z.enum(["code", "password", "google"]);
export type ErasureCheck = z.infer<typeof ErasureCheck>;

/** The person's account lifecycle as Settings → Account draws it. */
export const AccountLifecycleSchema = z.object({
	isFreelancer: z.boolean(),
	/** A seller profile exists (it outlives the persona until its erasure runs). */
	hasFreelancerProfile: z.boolean(),
	freelancerRemoval: DeletionRequestSchema.nullable(),
	accountDeletion: DeletionRequestSchema.nullable(),
	freelancerBlockers: z.array(DeletionBlocker),
	accountBlockers: z.array(DeletionBlocker),
	windows: DeletionWindowsSchema,
	/** The seats each removal would leave now: team seats for the freelancer scope, every seat for the account. */
	seats: z.object({
		freelancerProfile: z.array(ErasureSeatSchema),
		account: z.array(ErasureSeatSchema),
	}),
	/** How an erasure asks the person to confirm it is them. */
	erasureCheck: ErasureCheck,
});
export type AccountLifecycle = z.infer<typeof AccountLifecycleSchema>;

/** `org.get_account_lifecycle`'s snake_case answer. */
export const AccountLifecycleRowSchema = z
	.object({
		is_freelancer: z.boolean(),
		has_freelancer_profile: z.boolean(),
		freelancer_removal: DeletionRequestRowSchema.nullable(),
		account_deletion: DeletionRequestRowSchema.nullable(),
		freelancer_blockers: z.array(DeletionBlocker),
		account_blockers: z.array(DeletionBlocker),
		windows: z.object({
			freelancer_profile_days: z.number().int().min(1),
			erasure_days: z.number().int().min(1).max(ERASURE_CEILING_DAYS),
		}),
		seats: z.object({
			freelancer_profile: z.array(ErasureSeatSchema),
			account: z.array(ErasureSeatSchema),
		}),
		erasure_check: ErasureCheck,
	})
	.transform((row): AccountLifecycle => ({
		isFreelancer: row.is_freelancer,
		hasFreelancerProfile: row.has_freelancer_profile,
		freelancerRemoval: row.freelancer_removal,
		accountDeletion: row.account_deletion,
		freelancerBlockers: row.freelancer_blockers,
		accountBlockers: row.account_blockers,
		windows: {
			freelancerProfileDays: row.windows.freelancer_profile_days,
			erasureDays: row.windows.erasure_days,
		},
		seats: { freelancerProfile: row.seats.freelancer_profile, account: row.seats.account },
		erasureCheck: row.erasure_check,
	}));

/** The longest Google ID token an erasure's confirmation reads; Google's are around 1–1.5 KB. */
export const ERASURE_GOOGLE_CREDENTIAL_MAX_LENGTH = 8192;

/**
 * `POST /api/user/lifecycle` — schedule a removal, confirmed by the typed phrase. `explicit` asks for
 * an erasure of the freelancer data inside the erasure window rather than a switch to client
 * (Decision #336, ruling I1 (b)); it belongs to the freelancer profile alone, since an account
 * deletion is always explicit.
 *
 * An erasure by a person without an authenticator also carries proof that it is them (Decision #743,
 * {@link ErasureCheck}): their current `password` (with the bot check's `captchaToken`, which GoTrue's
 * password grant asks for), or, for an account that only signs in with Google, the Google ID token
 * (`googleCredential`) Google handed the dialog. Never both, and never on a switch to client.
 */
export const ScheduleDeletionSchema = z.object({
	scope: DeletionScope,
	confirmation: z.string().max(40),
	explicit: z.boolean().optional(),
	password: z.string().min(1, "Enter your password.").max(REAUTH_PASSWORD_MAX_LENGTH).optional(),
	captchaToken: CaptchaTokenSchema,
	googleCredential: z.string().min(1).max(ERASURE_GOOGLE_CREDENTIAL_MAX_LENGTH).optional(),
}).strict().refine((v) => v.explicit === undefined || v.scope === "freelancer_profile", {
	path: ["explicit"],
	message: "Only the freelancer profile is erased on request; an account deletion always is.",
}).refine((v) => v.password === undefined || v.googleCredential === undefined, {
	path: ["password"],
	message: "Confirm with your password or with Google, not both.",
}).refine(
	(v) =>
		(v.password === undefined && v.googleCredential === undefined) || v.scope === "account" ||
		v.explicit === true,
	{ path: ["password"], message: "Only an erasure asks you to confirm it's you." },
);
export type ScheduleDeletion = z.infer<typeof ScheduleDeletionSchema>;
// #endregion

// #region Erasure sweep
/**
 * One stored object `security.claim_erased_objects` hands the sweep: a file of a person whose account
 * erasure has completed, its original or one of its WebP tiers (ERA1, Decision #616).
 */
export const ErasedObjectSchema = z.object({
	item_id: z.string().uuid(),
	bucket_id: z.string().min(1),
	storage_path: z.string().min(1),
});
export type ErasedObject = z.infer<typeof ErasedObjectSchema>;

/**
 * One provider grant `security.claim_erased_grants` hands the sweep (PRD-C38): an erased connection's
 * sealed OAuth tokens (`integrations.erased_grants`, without its lease columns) and the provider's
 * non-secret `auth_config`, which names its revoke endpoint (`null` when the catalogue row is gone).
 * ⚠️ Server-only: the ciphertexts never leave the sweep.
 */
export const ErasedGrantSchema = ErasedGrantRowSchema.omit({ claimed_at: true, erased_at: true })
	.extend({
		auth_config: z.unknown(),
	});
export type ErasedGrant = z.infer<typeof ErasedGrantSchema>;

/**
 * What one run of the erasure sweep (`POST /api/user/cron/erasures`) did: the erasures it completed,
 * and the erased files whose stored bytes Storage confirmed gone and whose paths no longer carry a
 * name (`purged`, PRD-C39), or not (`failed`, handed back by `files.release_purge` for the next run).
 */
export const ErasureSweepReportSchema = z.object({
	completed: z.number().int().min(0),
	files: z.object({
		purged: z.number().int().min(0),
		failed: z.number().int().min(0),
	}),
	/**
	 * The provider grants erased connections left (PRD-C38): revoked at the provider this run (a token
	 * accepted), closed without a revocation (the provider no longer knew the token, has no revoke
	 * endpoint, or the seal would not open), and pending (to try again next run, at most five times).
	 */
	grants: z.object({
		revoked: z.number().int().min(0),
		closed: z.number().int().min(0),
		pending: z.number().int().min(0),
	}),
	/**
	 * The erasure tombstones' off-database copy (IDENTITY ERA4, Decision #610 (B)): how many the
	 * external bucket confirmed this run, and how many are still waiting (the bucket unset, a refused
	 * PUT, or past this run's share). A waiting tombstone is sent again by the next run.
	 */
	tombstones: z.object({
		exported: z.number().int().min(0),
		pending: z.number().int().min(0),
	}),
});
export type ErasureSweepReport = z.infer<typeof ErasureSweepReportSchema>;
// #endregion

// #region Refusals
/** Every refusal the 00001060 definers raise, as the exception message. */
export const AccountRefusal = z.enum([
	"handle_unchanged",
	"handle_locked",
	"handle_refused",
	"account_closing",
	"confirmation_mismatch",
	"already_scheduled",
	"not_freelancer",
	"blocked",
	"not_scheduled",
	"scope_invalid",
	/**
	 * An erasure by a person without an authenticator, from a session that has not signed in within
	 * the step-up window (`security.fn_assert_erasure_reauth`, Decision #743).
	 */
	"reauth_required",
]);
export type AccountRefusal = z.infer<typeof AccountRefusal>;

/** Whether a raised message is one of the {@link AccountRefusal} codes. */
export function isAccountRefusal(value: unknown): value is AccountRefusal {
	return AccountRefusal.safeParse(value).success;
}
// #endregion

// #region Copy
/** What each blocker asks the person to do — the refusal's sentence and the UI's checklist line. */
export const DELETION_BLOCKER_COPY: Readonly<Record<DeletionBlocker, string>> = {
	escrow_held: "Money is held in escrow for or by you. Let it release first.",
	live_work: "You're still assigned to live work. Finish it or hand it back first.",
	wallet_balance: "Your wallet still holds money. Withdraw it first.",
	active_projects: "You own projects that are still running. Complete or close them first.",
	owns_workspaces: "You own a team, business or enterprise. Transfer or archive it first.",
	owns_teams: "You own a team, and a team needs a freelancer. Hand it over or archive it first.",
};
// #endregion
