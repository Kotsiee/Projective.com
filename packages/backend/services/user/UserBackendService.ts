import { decode } from "djwt";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getAnonClient, getUserClient, isAuthBackendLive } from "../../core/supabase.ts";
import { answerOf, cacheKey, Uncached } from "../../core/cache.ts";
import type { AccessTokenClaims, UserContext } from "@projective/types/auth";
import {
	type AccountChrome,
	type AccountSetup,
	type CurrentUser,
	type EnableFreelancerInput,
	type FreelancerConversionResult,
	FreelancerConversionResultSchema,
	isOAuthProvider,
	oauthAvatarFromMetadata,
	type OAuthAvatarSource,
	oauthProviderLabel,
	resolveAccountRole,
	type ShellAccount,
	type ShellIdentity,
	shellIdentityOf,
	type StarterSkillOption,
	StarterSkillOptionSchema,
} from "@projective/types/user";
import {
	DateFormat,
	DEFAULT_USER_LOCALE,
	type DisplayPreferences,
	type LayoutDirection,
	type PresenceDocument,
	type ProfileSetupProgress,
	type SetPresenceInput,
	type UserPreferencesUpdate,
} from "@projective/types/org";
import { toDisplayCurrency } from "@projective/types/finance";
import { fetchPartyCards } from "../profile/party-cards.ts";
import { fetchProfileView, mapPresence, type RawPresence } from "../profile/live-profile.ts";
import { invalidateCatalog } from "../explore/live-catalog.ts";
import { actorFrom, canReadLive, type ReadActor, tenantOf } from "../read-actor.ts";
import { freelancerUnlockFailure } from "./freelancer-unlock.ts";
import { fetchSetupProgress, SetupProgressReadError } from "./setup-progress.ts";
import { DiscoveryScoreBackendService } from "../explore/DiscoveryScoreBackendService.ts";
import { ProjectWorkloadService } from "../projects/ProjectWorkloadService.ts";
import { type DiscoveryScoreSummary, discoveryScoreSummaryOf } from "@projective/types/explore";
import { chromeCache, chromeVersionTag, touchChrome } from "./chrome-cache.ts";

/**
 * UserBackendService — the FAT server-side service for the **acting user's own account**.
 *
 * It answers "who am I" for the authenticated header's account popover: the actor's real display name,
 * avatar, email, role badge, live status, and active workspace. This is the account/self domain —
 * distinct from {@link ProfileBackendService} (a public profile *by handle*) and {@link
 * AuthBackendService} (session lifecycle) — so it composes the chrome-only {@link UserContext}
 * (resolved from the session JWT) for the structural role + workspace with the identity's
 * name/email/avatar and the display preferences, both read from that same verified token's claims
 * (Decision #341, ruling E1 Q9).
 *
 * Thin route `apps/web/routes/api/user/me.ts` does only cookie/context resolution, then delegates here
 * and maps the {@link ServiceResult} to a `Response`. Islands never reach this — they `fetch` the
 * route via the client `AccountService`. Returns a derived read projection; there is no `current_user`
 * table, so no migration is coupled to it.
 *
 * **Claims, not round trips.** The token the middleware verified already carries the identity
 * (`email`, `user_metadata`) and the presentation preferences (`app_metadata.active_context`:
 * currency, locale, date order, direction, zone), so a hydration makes no GoTrue `getUser` call and
 * no `org.user_preferences` select. Only a token minted before the presentation claims existed
 * selects the preferences row, once. Nothing here reads a role or capability to decide a write, a
 * charge or an access: those stay with RLS and the doors.
 *
 * **Graceful degradation.** Without a verified live session — stub mode, a missing token, or one the
 * caller does not vouch for — the projection is composed from the chrome context alone (name from the
 * handle, no email, initials avatar) rather than failing, so the popover always renders something
 * truthful. Only a genuine guest (no `userId`) is rejected with a 401.
 */

// #region Metadata helpers
/** Coerce an unknown metadata value to a trimmed non-empty string, else undefined. */
function str(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

/** The identity display fields lifted from a verified access token's claims. */
interface LiveIdentity {
	name?: string;
	email?: string;
	avatar?: string;
}

/** Resolve the best display name from GoTrue user metadata (full name → first+last → username). */
function nameFromMeta(meta: Record<string, unknown>): string | undefined {
	const full = str(meta.full_name) ?? str(meta.name);
	if (full) return full;
	const composed = [str(meta.first_name), str(meta.last_name)].filter(Boolean).join(" ").trim();
	return composed.length > 0 ? composed : str(meta.username);
}

/**
 * The claims of an access token the caller vouches for: `verified` must be true only for a token the
 * middleware verified (signature, expiry, a session's claims) or one GoTrue minted on this request's
 * renewal. Anything else — stub mode, where a session is trusted by presence, no token, or a token
 * nobody vouched for — reads nothing, because an unverified decode is chrome and must never name
 * anyone. Never throws.
 */
function verifiedClaims(
	input: { accessToken?: string; verified?: boolean },
): AccessTokenClaims | null {
	if (input.verified !== true || !input.accessToken || !isAuthBackendLive()) return null;
	try {
		const [, payload] = decode(input.accessToken);
		return payload && typeof payload === "object" ? payload as AccessTokenClaims : null;
	} catch {
		return null;
	}
}

/**
 * The identity a verified token names (D-07): GoTrue stamps `email` on every token and carries the
 * provider's `user_metadata`, so the account popover needs no `auth.getUser` round trip. The avatar
 * is allowlisted (`oauthAvatarFromMetadata` → `safeOAuthAvatarUrl`): user metadata is writable by its
 * own user.
 */
function identityFromClaims(claims: AccessTokenClaims | null): LiveIdentity {
	if (!claims) return {};
	const meta = (claims.user_metadata ?? {}) as Record<string, unknown>;
	return {
		name: nameFromMeta(meta),
		email: str(claims.email) ?? str(meta.email),
		avatar: oauthAvatarFromMetadata(meta),
	};
}
// #endregion

// #region Display preferences
/** The `org.user_preferences` columns the display preferences resolve from, read in one select. */
const PREFERENCE_COLUMNS = "locale,preferred_display_currency,layout_direction,date_format";

/** One row of `org.user_preferences`, as PostgREST returns it. */
interface PreferencesRow {
	locale: string | null;
	preferred_display_currency: string | null;
	layout_direction: string | null;
	date_format: string | null;
}

/**
 * The RESOLVED {@link DisplayPreferences} the token's presentation claim carries (D-10), or `null`
 * when the token predates it. The access-token hook stamps `layoutDirection` at every mint (`auto`
 * with no row), so its presence on the context says the whole set — currency, locale, date order,
 * direction — was stamped from the row at the last mint, which a preferences save re-issues.
 */
function preferencesFromClaims(context: UserContext): DisplayPreferences | null {
	if (!context.layoutDirection) return null;
	return {
		displayCurrency: toDisplayCurrency(context.displayCurrency),
		locale: str(context.locale) ?? DEFAULT_USER_LOCALE,
		layoutDirection: context.layoutDirection,
		dateFormat: context.dateFormat ?? null,
	};
}

/**
 * Collapse a raw preferences row (or its absence) into the RESOLVED {@link DisplayPreferences} every
 * surface renders with.
 *
 * The nullable column state — "follow the origin currency" — is resolved HERE and nowhere else, so no
 * consumer downstream ever has to decide what `null` meant. It falls back to the currency already
 * carried on the chrome context (itself stamped from this same column by the access-token hook), then
 * to the platform base; `toDisplayCurrency` guarantees the result is a code the FX table can price.
 */
function resolvePreferences(
	row: PreferencesRow | null,
	context: Pick<UserContext, "displayCurrency" | "locale" | "dateFormat">,
): DisplayPreferences {
	const direction = row?.layout_direction;
	return {
		displayCurrency: toDisplayCurrency(
			str(row?.preferred_display_currency) ?? context.displayCurrency,
		),
		locale: str(row?.locale) ?? str(context.locale) ?? DEFAULT_USER_LOCALE,
		layoutDirection: direction === "ltr" || direction === "rtl" ? direction : "auto",
		dateFormat: DateFormat.safeParse(row?.date_format ?? context.dateFormat).data ?? null,
	};
}

/** Map a {@link UserPreferencesUpdate} to the snake_case column patch, omitting untouched fields. */
function toColumnPatch(patch: UserPreferencesUpdate): Record<string, unknown> {
	const columns: Record<string, unknown> = {};
	if (patch.theme !== undefined) columns.theme = patch.theme;
	if (patch.locale !== undefined) columns.locale = patch.locale;
	if (patch.layoutDirection !== undefined) columns.layout_direction = patch.layoutDirection;
	if (patch.dateFormat !== undefined) columns.date_format = patch.dateFormat;
	// `null` is a real value here (clear the preference), so the check is against `undefined` only.
	if (patch.preferredDisplayCurrency !== undefined) {
		columns.preferred_display_currency = patch.preferredDisplayCurrency === null
			? null
			: patch.preferredDisplayCurrency.toUpperCase();
	}
	return columns;
}

/**
 * The acting seller's Discovery Score summary (Decision #675): the person's own in a personal context,
 * the team's in a team context; `null` in a business or enterprise context, for a team member who may
 * not read the team's score, or when the read cannot be made — the popover then keeps its setup nudge.
 */
async function actingDiscoveryScore(
	context: UserContext,
	actor: ReadActor,
): Promise<DiscoveryScoreSummary | null> {
	const subject = context.contextType === "personal"
		? { type: "freelancer" as const }
		: context.contextType === "team" && context.contextId
		? { type: "team" as const, teamId: context.contextId }
		: null;
	if (!subject) return null;
	const res = await DiscoveryScoreBackendService.forOwner(actor, subject);
	const score = res.ok ? res.data?.score ?? null : null;
	return score ? discoveryScoreSummaryOf(score) : null;
}

/**
 * The person's held Workload Intensity against their soft cap, for the presence pip's `Busy`
 * (Decision #680 ruling (B)); `null` when it cannot be read — the pip then reads from hours alone.
 */
async function heldWorkload(actor: ReadActor): Promise<{ current: number; cap: number } | null> {
	try {
		const res = await ProjectWorkloadService.mine(actor);
		return res.ok && res.data ? { current: res.data.current, cap: res.data.cap } : null;
	} catch {
		return null;
	}
}
// #endregion

// #region Account chrome
/** A session as the chrome reads take it: the chrome context, the token, and whether it is vouched for. */
interface ChromeSession {
	context: UserContext;
	accessToken?: string;
	verified?: boolean;
}

/** One account chrome projection ({@link AccountChrome}) and when it was read (epoch ms). */
interface ChromeEntry extends AccountChrome {
	readAt: number;
}

/** The account projection, and whether a real read stands behind it (a card or the token's identity). */
interface AccountRead {
	user: CurrentUser;
	real: boolean;
}

/** The account half the header draws, picked from the full projection. */
function shellAccountOf(user: CurrentUser): ShellAccount {
	return {
		userId: user.userId,
		handle: user.handle,
		name: user.name,
		avatar: user.avatar,
		role: user.role,
		workspace: user.workspace,
	};
}
// #endregion

export class UserBackendService {
	/**
	 * The account chrome as ONE read per navigation (WP13; audit D-08, DB-5): the popover's
	 * {@link CurrentUser} projection and the {@link AccountSetup} behind its ring, stamp and pip, as
	 * `GET /api/user/me` answers them and the first byte's {@link shellIdentity} composes them.
	 *
	 * Read through the chrome cache (`chrome-cache.ts`): per isolate, keyed by the reader's tenant
	 * (`cacheKey(tenantOf(actor), …)`), the person's chrome version (bumped by every write to their
	 * profile, preferences, handle, presence or setup) and the token's chrome claims, so an entry is
	 * never served to a token whose claims say something else. A navigation on a warm entry makes no
	 * Supabase read. Only a session the middleware verified is cached; an answer that could not read
	 * the person (no card and no identity, or no setup) is served and not stored. A guest is `401`.
	 */
	static async chrome(input: ChromeSession): Promise<ServiceResult<ChromeEntry>> {
		if (!input.context.userId) {
			return fail(401, { message: "You need to be signed in to view your account." });
		}
		return ok(await UserBackendService.chromeEntry(input));
	}

	/**
	 * The acting reader's shell identity snapshot — the header's photo, name, handle, stamp, ring and
	 * pip — for the FIRST BYTE of a signed-in page (`ShellIdentitySchema`).
	 *
	 * Composed from {@link chrome}'s cached entry, the one the popover revalidates with, so the reads
	 * are paid at most once per chrome TTL (`CHROME_TTL_MS`) per user and acting context, and a write
	 * to the person's chrome re-keys it at once. `verified` MUST be true only for a session whose JWT the
	 * middleware verified: an unverified context answers `identity: null` and reads nothing.
	 * Chrome-safe like its parts: a read that cannot be made degrades to `null` with a 200.
	 */
	static async shellIdentity(
		input: { context: UserContext; accessToken?: string; verified: boolean },
	): Promise<ServiceResult<{ identity: ShellIdentity | null }>> {
		const { context } = input;
		if (!context.userId) {
			return fail(401, { message: "You need to be signed in to view your account." });
		}
		if (!input.verified) return ok({ identity: null });

		const chrome = await UserBackendService.chromeEntry({ ...input, verified: true });
		return ok({
			identity: shellIdentityOf({
				account: shellAccountOf(chrome.user),
				setup: chrome.setup,
				contextType: context.contextType,
				contextId: context.contextId,
				isFreelancer: context.isFreelancer,
				readAt: chrome.readAt,
			}),
		});
	}

	/**
	 * Forget a user's account chrome in every context: this isolate's entries at once, every other
	 * isolate's through their chrome version. On sign-out, and after any write the next page must not
	 * paint stale. Never rejects.
	 */
	static forgetShellIdentity(userId: string): Promise<void> {
		return touchChrome(userId);
	}

	/**
	 * Resolve the acting user's {@link CurrentUser} projection, uncached: one part of {@link chrome}.
	 * Composes the chrome {@link UserContext} (role badge + workspace) with the identity
	 * (name/email/avatar) of the verified token's claims and the preferences its presentation claim
	 * carries; `verified` vouches for the token (see {@link verifiedClaims}). A guest (no resolved
	 * `userId`) is rejected 401; everything else resolves to a truthful projection.
	 */
	static async me(input: ChromeSession): Promise<ServiceResult<{ user: CurrentUser }>> {
		if (!input.context.userId) {
			return fail(401, { message: "You need to be signed in to view your account." });
		}
		return ok({ user: (await UserBackendService.accountRead(input)).user });
	}

	/**
	 * How far the acting PERSON's own profile is set up, uncached: the other part of {@link chrome}.
	 * The popover's ring and next step, plus the verification stamp, the published hours its presence
	 * pip is derived from and the earned rung.
	 *
	 * Composed from the reads every other surface already trusts: the person's handle — in a personal
	 * context the token's own claim (D-11), otherwise their party card, so a session acting as a team
	 * still reads the PERSON, not the team's slug — the progress
	 * from `org.fn_compute_profile_setup_progress` ({@link getSetupProgress}'s read), and the stamp,
	 * hours and standing from `org.get_profile_view` — the same document `/[handle]` renders. Beside
	 * them, the ACTING seller's Discovery Score summary (Decision #675) — the person's own in a
	 * personal context, the team's in a team context — from the same door Home's card reads, so the
	 * popover's row and Home always show one number.
	 *
	 * Chrome-safe like {@link me}: when the read cannot be made (stub mode, no token, an unreachable
	 * database) it answers `setup: null` with a 200, and the popover draws no ring rather than a ring at
	 * 0%. Only a genuine guest is refused (401).
	 */
	static async setup(input: ChromeSession): Promise<ServiceResult<{ setup: AccountSetup | null }>> {
		if (!input.context.userId) {
			return fail(401, { message: "You need to be signed in to view your profile setup." });
		}
		return ok({ setup: await UserBackendService.setupRead(input) });
	}

	/**
	 * The chrome entry for a signed-in session ({@link chrome}): through the chrome cache when the
	 * session is verified, live and KV answers its version in time; otherwise read and not stored.
	 */
	private static async chromeEntry(input: ChromeSession): Promise<ChromeEntry> {
		const { context } = input;
		const claims = verifiedClaims(input);
		const actor = actorFrom(context, input.accessToken);
		const read = async (): Promise<ChromeEntry> => {
			const [account, setup] = await Promise.all([
				UserBackendService.accountRead(input),
				UserBackendService.setupRead(input),
			]);
			const entry: ChromeEntry = { user: account.user, setup, readAt: Date.now() };
			if (!account.real || !setup) throw new Uncached(entry);
			return entry;
		};
		if (!claims || !context.userId || !canReadLive(actor)) return answerOf(read());

		const version = await chromeVersionTag(context.userId);
		if (version === null) return answerOf(read());
		const key = cacheKey(tenantOf(actor), "user.chrome", {
			v: version,
			context,
			identity: identityFromClaims(claims),
		});
		return answerOf(chromeCache.through(key, read) as Promise<ChromeEntry>);
	}

	/** The {@link CurrentUser} projection ({@link me}'s body), and whether a real read stands behind it. */
	private static async accountRead(input: ChromeSession): Promise<AccountRead> {
		const { context } = input;
		const userId = context.userId ?? "";
		const live = identityFromClaims(verifiedClaims(input));
		const [card, preferences, entityName] = await Promise.all([
			UserBackendService.profileCard(userId, input.accessToken),
			UserBackendService.displayPreferences(context, input.accessToken),
			UserBackendService.entityName(context, input.accessToken),
		]);

		const badge = resolveAccountRole(context);
		const handle = context.handle;
		// The PROFILE is the identity people see — its photo and name win over the sign-in provider's,
		// which is what makes a new profile photo reach the account button on the next read.
		const name = card?.name ?? live.name ?? (handle ? `@${handle}` : "Your account");

		const user: CurrentUser = {
			userId,
			handle,
			name,
			email: live.email ?? "",
			avatar: card?.avatar ?? live.avatar ?? null,
			role: badge.role,
			roleLabel: badge.label,
			// The actor owns this request, so they are online by definition.
			online: true,
			// A personal space is the neutral default (no workspace chip); an entity context surfaces the
			// active tenant by its display name, falling back to the stamped `active_context.handle` (the
			// entity's slug) only when the name cannot be read.
			workspace: context.contextType === "personal"
				? null
				: { name: entityName ?? handle ?? badge.label, kind: context.contextType },
			preferences,
		};
		// The chrome-only fallback (no card, no identity) is no face to remember.
		return { user, real: Boolean(card || live.name || live.avatar) };
	}

	/** The {@link AccountSetup} ({@link setup}'s body), or `null` when it cannot be read. Never throws. */
	private static async setupRead(input: ChromeSession): Promise<AccountSetup | null> {
		const { context } = input;
		const actor = actorFrom(context, input.accessToken);
		if (!isAuthBackendLive() || !canReadLive(actor)) return null;

		try {
			const handle = await UserBackendService.personHandle(context, actor.accessToken);
			if (!handle) return null;

			const [profile, progress, discovery, workload] = await Promise.all([
				fetchProfileView(handle, actor),
				UserBackendService.getSetupProgress(actor),
				actingDiscoveryScore(context, actor),
				heldWorkload(actor),
			]);
			if (!profile || !progress.ok || !progress.data) return null;

			const hoursPublished = profile.hasAvailability && profile.hours !== null;
			return {
				handle,
				seller: profile.kind === "freelancer",
				progress: progress.data,
				verificationStamp: profile.verificationStamp,
				// The owner's read can see draft hours; the pip may only ever say what a visitor sees.
				hours: hoursPublished ? profile.hours : null,
				standing: profile.stats.standing,
				// A person who is not a freelancer has no score of their own (the door answers `null`).
				discovery: context.contextType === "personal" && profile.kind !== "freelancer"
					? null
					: discovery,
				// Only a seller holds tickets; a buyer's presence reads from the hours alone.
				workload: profile.kind === "freelancer" ? workload : null,
				// The owner's own status document (Decision #701): what they set, the switch, the calendar.
				presence: profile.presence ?? null,
			};
		} catch {
			return null;
		}
	}

	/**
	 * The caller's own sign-in picture, for the media picker's provider source: read from the VERIFIED
	 * identity (GoTrue `getUser`), never from a request, and allowlisted by `safeOAuthAvatarUrl`.
	 * `url: null` when the identity has no usable picture or the read cannot be made; `401` for a guest.
	 */
	static async oauthAvatar(actor: ReadActor): Promise<ServiceResult<OAuthAvatarSource>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to use your sign-in picture." });
		const none: OAuthAvatarSource = { provider: null, label: oauthProviderLabel(null), url: null };
		if (!isAuthBackendLive()) return ok(none);
		try {
			const { data, error } = await getAnonClient().auth.getUser(actor.accessToken);
			const authUser = data?.user;
			if (error || !authUser) return ok(none);
			const raw = str((authUser.app_metadata ?? {}).provider);
			const provider = isOAuthProvider(raw) ? raw : null;
			const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
			return ok({
				provider,
				label: oauthProviderLabel(provider),
				url: oauthAvatarFromMetadata(meta) ?? null,
			});
		} catch {
			return fail(503, { message: "Your sign-in account couldn't be read right now." });
		}
	}

	/**
	 * The acting person's own setup progress — score, completed steps and the next suggested action —
	 * as `org.fn_compute_profile_setup_progress` computes it (Decision #155). Takes the
	 * {@link ReadActor}, not a bare id: the function runs in the caller's JWT and refuses anyone else's.
	 * `401` for a guest, `404` before onboarding has created a profile, `503` when the database cannot
	 * answer (the reason travels in `details`).
	 */
	static async getSetupProgress(actor: ReadActor): Promise<ServiceResult<ProfileSetupProgress>> {
		if (!actor.userId) return fail(401, { message: "Sign in to see your setup progress." });
		if (!isAuthBackendLive()) return fail(503, { message: "Setup progress is unavailable right now." });
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to see your setup progress." });
		try {
			const progress = await fetchSetupProgress(getUserClient(actor.accessToken), actor.userId);
			if (!progress) return fail(404, { message: "Finish signing up to see your setup progress." });
			return ok(progress);
		} catch (error) {
			const code = error instanceof SetupProgressReadError ? error.code : null;
			return fail(code === "42501" ? 403 : 503, {
				message: "Setup progress is unavailable right now.",
				details: { reason: error instanceof Error ? error.message : String(error), code },
			});
		}
	}

	/**
	 * The acting user's RESOLVED display preferences — the currency + locale every money figure is
	 * formatted with, and the document direction.
	 *
	 * Separate from {@link me} because it is read on a different cadence: `me` answers the account
	 * popover once per hydration, while this answers Settings → Language and the currency switcher.
	 * Both read the token's presentation claim first (a preferences save re-issues the session, so the
	 * claim is what persisted), and select the row once only for a token that predates the claim. A
	 * guest gets the platform defaults with a 200, not a 401 — a signed-out visitor still browses
	 * prices and still deserves them in a sensible currency.
	 */
	static async preferences(
		input: { context: UserContext; accessToken?: string },
	): Promise<ServiceResult<{ preferences: DisplayPreferences }>> {
		return ok({
			preferences: await UserBackendService.displayPreferences(input.context, input.accessToken),
		});
	}

	/**
	 * Apply a partial preferences patch and return the RESOLVED result.
	 *
	 * Returns what actually persisted rather than echoing the request, so an optimistic client can
	 * reconcile against the truth instead of trusting its own guess — the difference between a
	 * currency switch that stuck and one that only appeared to.
	 *
	 * A guest is rejected 401 (there is no row to write). While the backend is gated off, or when no
	 * token is available, the patch is applied to the resolved projection **in-memory only** and
	 * reported honestly: the caller sees the currency it asked for, and nothing claims it was stored.
	 * Writing goes through the RLS-scoped user client — a user may only ever update their own
	 * preferences row, and the policy, not this code, is what enforces that.
	 */
	static async updatePreferences(
		input: { context: UserContext; accessToken?: string; patch: UserPreferencesUpdate },
	): Promise<ServiceResult<{ preferences: DisplayPreferences }>> {
		const { context, patch } = input;
		if (!context.userId) {
			return fail(401, { message: "You need to be signed in to change your preferences." });
		}

		const columns = toColumnPatch(patch);
		if (Object.keys(columns).length === 0) {
			return fail(422, { message: "No preference changes were supplied." });
		}

		const stored = await UserBackendService.writePreferences(
			context.userId,
			input.accessToken,
			columns,
		);

		// Live write succeeded → report the row Postgres actually holds, and re-key the chrome that
		// carries it. Otherwise fold the patch over the resolved projection so the surface is consistent
		// for this session, without claiming a durability it did not get.
		if (stored) {
			await touchChrome(context.userId);
			return ok({ preferences: resolvePreferences(stored, context) });
		}

		const base = await UserBackendService.displayPreferences(context, input.accessToken);
		return ok({
			preferences: {
				displayCurrency: patch.preferredDisplayCurrency !== undefined
					? toDisplayCurrency(patch.preferredDisplayCurrency ?? context.displayCurrency)
					: base.displayCurrency,
				locale: patch.locale ?? base.locale,
				layoutDirection: (patch.layoutDirection ?? base.layoutDirection) as LayoutDirection,
				dateFormat: patch.dateFormat !== undefined ? patch.dateFormat : base.dateFormat,
			},
		});
	}

	/**
	 * Change the caller's own status (Decision #701) through `org.set_my_presence`: a key left out
	 * stays as it is, so the picker and the "Show status publicly" switch write through one door without
	 * overwriting each other. Answers the owner's document as the database now holds it, and forgets the
	 * cached account chrome so the next page's header paints the new dot, not the one read before. A refused value is `422` with the door's reason; there is no fixture path, because a
	 * status that was not stored must never be reported as one.
	 */
	static async setPresence(
		actor: ReadActor,
		input: SetPresenceInput,
	): Promise<ServiceResult<{ presence: PresenceDocument }>> {
		if (!actor.userId) return fail(401, { message: "Sign in to set your status." });
		if (!isAuthBackendLive()) {
			return fail(503, { message: "Your status can't be changed in this environment." });
		}
		if (!canReadLive(actor)) {
			return fail(401, { message: "Your session has expired. Please sign in again." });
		}
		const changes: Record<string, unknown> = {};
		if (input.availabilityStatus !== undefined) changes.status = input.availabilityStatus;
		if (input.availabilityNote !== undefined) changes.note = input.availabilityNote || null;
		if (input.availabilityUntil !== undefined) changes.until = input.availabilityUntil;
		if (input.autoFromCalendar !== undefined) changes.auto_from_calendar = input.autoFromCalendar;
		if (input.showAvailabilityStatus !== undefined) {
			changes.show_publicly = input.showAvailabilityStatus;
		}
		try {
			const { data, error } = await getUserClient(actor.accessToken)
				.schema("org")
				.rpc("set_my_presence", { p_changes: changes });
			if (error) {
				const refused = error.code === "23514" || /^Status refused: /.test(error.message ?? "");
				return fail(refused ? 422 : error.code === "42501" ? 401 : 503, {
					message: refused
						? (error.message ?? "").replace(/^Status refused: /, "").replace(
							/^./,
							(c) => c.toUpperCase(),
						)
						: "Your status couldn't be saved. Try again in a moment.",
				});
			}
			const presence = mapPresence(data as RawPresence | null);
			if (!presence) {
				return fail(502, {
					message: "Your status was saved, but we couldn't confirm it. Refresh to see it.",
				});
			}
			await touchChrome(actor.userId);
			return ok({ presence });
		} catch {
			return fail(503, { message: "We couldn't reach the server. Try again in a moment." });
		}
	}

	/**
	 * "Become a Partner" — add the freelancer persona to the acting person's identity
	 * (`PRODUCT_SPEC.md` §Additive, Unlockable Personas) through `org.enable_freelancer_profile`.
	 *
	 * The RPC does the whole conversion in one transaction — the freelancer profile with its starter
	 * skills, the `is_freelancer` flag, the switch into the freelancer persona (through the one
	 * session-context writer, so a person acting as a team or an enterprise converts cleanly) and the
	 * audit — and it is idempotent: a second call re-activates the persona and reports `created: false`.
	 * The ACCESS TOKEN does not change here; the caller must refresh the session so the hook re-mints
	 * `app_metadata.active_context` with `isFreelancer: true` before the seller chrome can show.
	 *
	 * Runs in the caller's JWT context (the RPC is keyed off `auth.uid()`); there is no fixture path —
	 * a conversion that did not happen must never be reported as one.
	 */
	static async enableFreelancer(
		actor: ReadActor,
		input: EnableFreelancerInput,
	): Promise<ServiceResult<FreelancerConversionResult>> {
		if (!actor.userId) {
			return fail(401, { message: "Sign in to unlock your freelancer profile." });
		}
		if (!isAuthBackendLive()) {
			return fail(503, { message: "Freelancer profiles can't be unlocked in this environment." });
		}
		if (!canReadLive(actor)) {
			return fail(401, { message: "Your session has expired. Please sign in again." });
		}
		try {
			const { data, error } = await getUserClient(actor.accessToken)
				.schema("org")
				.rpc("enable_freelancer_profile", { p_payload: { skills: input.skills } });
			if (error) return freelancerUnlockFailure(error);
			invalidateCatalog();
			await touchChrome(actor.userId);
			const parsed = FreelancerConversionResultSchema.safeParse({
				freelancerProfileId: data?.freelancer_profile_id,
				handle: data?.handle,
				created: data?.created,
				isFreelancer: data?.is_freelancer,
			});
			if (!parsed.success) {
				return fail(502, {
					message: "Your profile was unlocked, but we couldn't confirm it. Refresh to continue.",
				});
			}
			return ok(parsed.data, {
				status: parsed.data.created ? 201 : 200,
				message: parsed.data.created
					? "Your freelancer profile is unlocked."
					: "Your freelancer profile was already unlocked.",
			});
		} catch {
			return fail(503, { message: "We couldn't reach the server. Try again in a moment." });
		}
	}

	/**
	 * The `org.skills` taxonomy the starter-skill picker offers, by label. Public reference data (the
	 * table's one policy admits every role), read with the anon client. Fails rather than inventing a
	 * list: the unlock refuses any slug the taxonomy does not hold, so a made-up option could only fail.
	 */
	static async starterSkills(): Promise<ServiceResult<{ skills: StarterSkillOption[] }>> {
		if (!isAuthBackendLive()) {
			return fail(503, { message: "The skills list isn't available in this environment." });
		}
		try {
			const { data, error } = await getAnonClient()
				.schema("org")
				.from("skills")
				.select("slug,label")
				.order("label", { ascending: true });
			if (error) return fail(503, { message: "We couldn't load the skills list." });
			const skills = (data ?? []).flatMap((row) => {
				const parsed = StarterSkillOptionSchema.safeParse(row);
				return parsed.success ? [parsed.data] : [];
			});
			return ok({ skills });
		} catch {
			return fail(503, { message: "We couldn't load the skills list." });
		}
	}

	/**
	 * The acting user's RESOLVED display preferences: the token's presentation claim when it carries
	 * one ({@link preferencesFromClaims}, no read), else the preferences row in one select, else the
	 * chrome context's defaults. Never throws.
	 */
	private static async displayPreferences(
		context: UserContext,
		accessToken?: string,
	): Promise<DisplayPreferences> {
		const claimed = preferencesFromClaims(context);
		if (claimed) return claimed;
		const row = context.userId
			? await UserBackendService.livePreferences(context.userId, accessToken)
			: null;
		return resolvePreferences(row, context);
	}

	/**
	 * Best-effort read of the caller's own `org.user_preferences` row, every display column in one
	 * select. Only attempts it when live + a token is present; every failure (unconfigured, no row yet,
	 * RLS, network) resolves to `null` so the caller falls back to the chrome-context projection.
	 * Never throws.
	 */
	private static async livePreferences(
		userId: string,
		accessToken?: string,
	): Promise<PreferencesRow | null> {
		if (!isAuthBackendLive() || !accessToken) return null;
		try {
			const { data, error } = await getUserClient(accessToken)
				.schema("org")
				.from("user_preferences")
				.select(PREFERENCE_COLUMNS)
				.eq("user_id", userId)
				.maybeSingle();
			return error || !data ? null : data as PreferencesRow;
		} catch {
			return null;
		}
	}

	/**
	 * The person's own handle for the setup read: the token's claim in a personal context (where the
	 * access-token hook stamps the person's username, and a handle change re-issues the session), else
	 * their party card — in an entity context the claim names the team or business, never the person.
	 * `undefined` when neither answers.
	 */
	private static async personHandle(
		context: UserContext,
		accessToken: string,
	): Promise<string | undefined> {
		const claimed = context.contextType === "personal" ? str(context.handle) : undefined;
		if (claimed) return claimed;
		if (!context.userId) return undefined;
		const cards = await fetchPartyCards(getUserClient(accessToken), [context.userId]);
		return str(cards.get(context.userId)?.username);
	}

	/**
	 * Best-effort write of the caller's own preferences row, returning the stored row or `null`.
	 *
	 * An `upsert` rather than an `update`: the seed trigger creates a preferences row on signup, but an
	 * account provisioned before that trigger existed has none, and the first thing such a user would
	 * do is discover that changing their currency silently does nothing.
	 */
	private static async writePreferences(
		userId: string,
		accessToken: string | undefined,
		columns: Record<string, unknown>,
	): Promise<PreferencesRow | null> {
		if (!isAuthBackendLive() || !accessToken) return null;
		try {
			const { data, error } = await getUserClient(accessToken)
				.schema("org")
				.from("user_preferences")
				.upsert({ user_id: userId, ...columns }, { onConflict: "user_id" })
				.select(PREFERENCE_COLUMNS)
				.maybeSingle();
			return error || !data ? null : data as PreferencesRow;
		} catch {
			return null;
		}
	}

	/**
	 * The acting user's own public identity card — their profile name and the photo's small tier —
	 * through the one batch door every other surface reads people by (`org.get_party_cards`). `null`
	 * when it cannot be read or the account has no profile yet, so the caller falls through to the
	 * sign-in provider's identity.
	 */
	private static async profileCard(
		userId: string,
		accessToken?: string,
	): Promise<{ name: string | null; avatar: string | null } | null> {
		if (!accessToken) return null;
		try {
			const cards = await fetchPartyCards(getUserClient(accessToken), [userId]);
			const card = cards.get(userId);
			if (!card) return null;
			// `cardName` falls back to the username; only a composed name is a name worth showing here.
			const composed = card.name !== card.username && card.name !== "Unknown" ? card.name : null;
			return { name: composed, avatar: card.avatar };
		} catch {
			return null;
		}
	}

	/**
	 * The acting entity's display name — the team's or business's `name`, the enterprise's trading
	 * name else its legal name — through `org.get_acting_context_details`, which answers only for an
	 * entity the caller holds an active seat in. Not an RLS table read: `org.business_profiles` has no
	 * client SELECT policy, so a business member read `null` and the header showed the slug. `null` in
	 * a personal context and on any failure, so the caller falls back to the slug.
	 */
	private static async entityName(
		context: UserContext,
		accessToken?: string,
	): Promise<string | null> {
		if (context.contextType === "personal" || !context.contextId) return null;
		if (!isAuthBackendLive() || !accessToken) return null;
		try {
			const { data, error } = await getUserClient(accessToken)
				.schema("org")
				.rpc("get_acting_context_details", {
					p_context_type: context.contextType,
					p_context_id: context.contextId,
				});
			if (error || !data || typeof data !== "object") return null;
			return str((data as Record<string, unknown>).name) ?? null;
		} catch {
			return null;
		}
	}
}
