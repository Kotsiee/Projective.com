import { apiFetch } from "@web/utils/api-client.ts";
import type {
	AppearancePreferences,
	DisplayPreferences,
	EmailDeliveryOutcome,
	EmailVerifyOutcome,
	MakeSignIn,
	ResolvedUiSettings,
	SignInChanged,
	UserEmail,
	UserPreferencesUpdate,
} from "@projective/types/org";
import type { NotificationCenter, NotificationCenterUpdate } from "@projective/types/comms";
import type {
	SettingsAttentionFacts,
	SettingsSectionDataOf,
	SettingsSectionKey,
} from "@projective/types/settings";
import type {
	AccountLifecycle,
	DataExportState,
	DeletionScope,
	HandlePolicy,
	ScheduleDeletion,
} from "@projective/types/org";
import type { ConnectedAccounts } from "@projective/types/auth";
import type { PromotionPreference } from "@projective/types/explore";

/**
 * SettingsService — the THIN client controller for the Settings engine (Decision #150): the
 * contextual modal and the console page both call these, never Supabase. Every method answers a
 * {@link SettingsResult} — a failure carries the server's sentence (and field errors when it gave
 * them), so a section can say exactly what went wrong without parsing responses itself.
 *
 * Reads and writes go through `apiFetch`, so an expired session is refreshed and retried once before a
 * section ever sees a 401.
 */

// #region Result
/**
 * A settled call. A refusal of a sensitive action (Decision #729) keeps the guard's `stepUp` and
 * `reason`, so `runWithStepUp` can open the code dialog and retry.
 */
export type SettingsResult<T> =
	| { ok: true; data: T; message?: string }
	| {
		ok: false;
		status: number;
		message: string;
		errors?: Record<string, string>;
		stepUp?: boolean;
		reason?: string;
	};

/**
 * Set on a write that changed a claim the access token carries (handle, persona, locale, currency,
 * date format): the route re-issues the session itself, and `claimsStale` is `true` when it could
 * not — the change landed, but pages read the old value until the session next renews (≤ 1 hour).
 */
export interface ClaimsReissue {
	claimsStale?: boolean;
}

const OFFLINE = "You seem to be offline. Your change wasn't saved.";

async function call<T>(
	url: string,
	init?: RequestInit,
	fallback = "That didn't work just now.",
): Promise<SettingsResult<T>> {
	let res: Response;
	try {
		res = await apiFetch(url, {
			...init,
			headers: {
				accept: "application/json",
				...(init?.body ? { "content-type": "application/json" } : {}),
				...init?.headers,
			},
		});
	} catch {
		return { ok: false, status: 0, message: OFFLINE };
	}
	const body = await res.json().catch(() => null) as Record<string, unknown> | null;
	if (!res.ok || !body || body.ok === false) {
		return {
			ok: false,
			status: res.status,
			message: typeof body?.message === "string" && body.message ? body.message : fallback,
			errors: body?.errors && typeof body.errors === "object"
				? body.errors as Record<string, string>
				: undefined,
			...(body?.stepUp === true ? { stepUp: true } : {}),
			...(typeof body?.reason === "string" ? { reason: body.reason } : {}),
		};
	}
	return {
		ok: true,
		data: body as T,
		message: typeof body.message === "string" ? body.message : undefined,
	};
}

const json = (method: string, payload: unknown): RequestInit => ({
	method,
	body: JSON.stringify(payload),
});
// #endregion

/** What a preferences save answers with. */
export interface PreferencesSaved extends ClaimsReissue {
	preferences: DisplayPreferences | null;
	appearance: AppearancePreferences | null;
	appearancePersisted: boolean;
	uiSettings: ResolvedUiSettings | null;
	uiSettingsPersisted: boolean;
}

/** What an email write answers with. */
export interface EmailsSaved {
	emails: UserEmail[];
	delivery?: EmailDeliveryOutcome;
}

/** What a sign-in change answers with (`SignInChanged`, plus the session re-issue flag). */
export interface SignInSaved extends SignInChanged, ClaimsReissue {}

export const SettingsService = {
	// #region Sections
	/** One section's payload — the same read the console page is server-rendered from. */
	async section<K extends SettingsSectionKey>(
		key: K,
	): Promise<SettingsResult<{ data: SettingsSectionDataOf<K>; error: string | null }>> {
		const res = await call<{ data: SettingsSectionDataOf<K>; error: string | null }>(
			`/api/settings/${key}`,
			undefined,
			"This section couldn't be loaded just now.",
		);
		return res.ok
			? { ok: true, data: { data: res.data.data, error: res.data.error ?? null } }
			: res;
	},

	/** The attention facts — what the modal marks its sections with. */
	attention(): Promise<SettingsResult<{ facts: SettingsAttentionFacts }>> {
		return call<{ facts: SettingsAttentionFacts }>("/api/settings/attention");
	},
	// #endregion

	// #region Handle
	/** Change the @handle. The route re-issues the session — the token carries it. */
	changeHandle(
		handle: string,
	): Promise<SettingsResult<{ policy: HandlePolicy; previous: string } & ClaimsReissue>> {
		return call<{ policy: HandlePolicy; previous: string } & ClaimsReissue>(
			"/api/user/handle",
			json("POST", { handle }),
			"Your handle couldn't be changed.",
		);
	},
	// #endregion

	// #region Account lifecycle
	/** Schedule a freelancer-profile removal or the account's deletion. */
	scheduleDeletion(
		input: ScheduleDeletion,
	): Promise<SettingsResult<{ lifecycle: AccountLifecycle } & ClaimsReissue>> {
		return call<{ lifecycle: AccountLifecycle } & ClaimsReissue>(
			"/api/user/lifecycle",
			json("POST", input),
			"That couldn't be scheduled.",
		);
	},
	/**
	 * Begin the Google sign-in an account that only signs in with Google confirms an erasure with
	 * (Decision #743): the public client id and the hashed nonce Google signs into the ID token.
	 */
	erasureGoogleSignIn(): Promise<SettingsResult<{ clientId: string; nonce: string }>> {
		return call<{ clientId: string; nonce: string }>(
			"/api/user/lifecycle/google",
			undefined,
			"Google sign-in isn't available right now.",
		);
	},
	/** Cancel a scheduled removal inside its window. */
	cancelDeletion(
		scope: DeletionScope,
	): Promise<SettingsResult<{ lifecycle: AccountLifecycle } & ClaimsReissue>> {
		return call<{ lifecycle: AccountLifecycle } & ClaimsReissue>(
			`/api/user/lifecycle?scope=${encodeURIComponent(scope)}`,
			{ method: "DELETE" },
			"That couldn't be cancelled.",
		);
	},
	// #endregion

	// #region Data export
	/** Where the person's copy of their own data stands (Decision #450). */
	dataExport(): Promise<SettingsResult<{ dataExport: DataExportState }>> {
		return call<{ dataExport: DataExportState }>(
			"/api/user/data-export",
			undefined,
			"Your data copy's status couldn't be read.",
		);
	},

	/** Ask for a copy of the person's own data. */
	requestDataExport(): Promise<SettingsResult<{ dataExport: DataExportState }>> {
		return call<{ dataExport: DataExportState }>(
			"/api/user/data-export",
			{ method: "POST" },
			"Your request couldn't be sent.",
		);
	},
	// #endregion

	// #region Connected accounts
	/** Disconnect one sign-in provider. */
	disconnectIdentity(id: string): Promise<SettingsResult<ConnectedAccounts>> {
		return call<ConnectedAccounts>(
			`/api/user/identities/${encodeURIComponent(id)}`,
			{ method: "DELETE" },
			"That sign-in method couldn't be disconnected.",
		);
	},
	/** Where a connect starts — a navigation, because it leaves for the provider. */
	connectIdentityHref(provider: string): string {
		return `/api/user/identities/link/${encodeURIComponent(provider)}`;
	},
	// #endregion

	// #region Preferences
	/** Save part of the preferences — appearance and/or display. */
	savePreferences(patch: UserPreferencesUpdate): Promise<SettingsResult<PreferencesSaved>> {
		return call<PreferencesSaved>(
			"/api/user/preferences",
			json("PATCH", patch),
			"Your preference couldn't be saved.",
		);
	},
	// #endregion

	// #region Promoted listings
	/** Whether the person's activity may choose the promoted listings on their Explore home. */
	promotionPreference(): Promise<SettingsResult<PromotionPreference>> {
		return call<PromotionPreference>(
			"/api/user/promotions",
			undefined,
			"We couldn't load your choice just now.",
		);
	},

	/** Save that choice. */
	savePromotionPreference(personalised: boolean): Promise<SettingsResult<PromotionPreference>> {
		return call<PromotionPreference>(
			"/api/user/promotions",
			json("PATCH", { personalised }),
			"Your choice couldn't be saved.",
		);
	},
	// #endregion

	// #region Emails
	/** The person's addresses, primary first — re-read after a confirmation lands. */
	listEmails(): Promise<SettingsResult<{ emails: UserEmail[] }>> {
		return call<{ emails: UserEmail[] }>(
			"/api/user/emails",
			undefined,
			"Your email addresses couldn't be loaded.",
		);
	},
	/**
	 * Spend a mailed confirmation token for the signed-in account: the press of Confirm on
	 * `/settings/account`, never the link's GET (PRD-C11). Every verdict on the token is an `outcome`.
	 */
	confirmEmail(token: string): Promise<SettingsResult<{ outcome: EmailVerifyOutcome }>> {
		return call<{ outcome: EmailVerifyOutcome }>(
			"/api/user/emails/verify",
			json("POST", { token }),
			"We couldn't check that link just now.",
		);
	},
	addEmail(email: string): Promise<SettingsResult<EmailsSaved>> {
		return call<EmailsSaved>(
			"/api/user/emails",
			json("POST", { email }),
			"That address couldn't be added.",
		);
	},
	removeEmail(id: string): Promise<SettingsResult<EmailsSaved>> {
		return call<EmailsSaved>(
			`/api/user/emails/${encodeURIComponent(id)}`,
			{ method: "DELETE" },
			"That address couldn't be removed.",
		);
	},
	makePrimaryEmail(id: string): Promise<SettingsResult<EmailsSaved>> {
		return call<EmailsSaved>(`/api/user/emails/${encodeURIComponent(id)}/primary`, {
			method: "POST",
		}, "That address couldn't be made primary.");
	},
	resendEmail(id: string): Promise<SettingsResult<EmailsSaved>> {
		return call<EmailsSaved>(`/api/user/emails/${encodeURIComponent(id)}/resend`, {
			method: "POST",
		}, "The link couldn't be sent again.");
	},
	/** Sign in with a confirmed address from now on, re-authenticated by the current password. */
	makeSignInEmail(id: string, input: MakeSignIn): Promise<SettingsResult<SignInSaved>> {
		return call<SignInSaved>(
			`/api/user/emails/${encodeURIComponent(id)}/sign-in`,
			json("POST", input),
			"Your sign-in address couldn't be changed.",
		);
	},
	/** Email a password-reset link to the sign-in address (GoTrue sends it). */
	requestPasswordReset(email: string): Promise<SettingsResult<Record<string, unknown>>> {
		return call(
			"/api/auth/forgot-password",
			json("POST", { email, redirectTo: "/settings/account" }),
			"The reset link couldn't be sent.",
		);
	},
	// #endregion

	// #region Notifications
	saveNotifications(
		update: NotificationCenterUpdate,
	): Promise<SettingsResult<{ center: NotificationCenter }>> {
		return call<{ center: NotificationCenter }>(
			"/api/user/notifications",
			json("PUT", update),
			"Your notification settings couldn't be saved.",
		);
	},
	// #endregion
};
