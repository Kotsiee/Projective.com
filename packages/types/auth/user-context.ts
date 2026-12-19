import { z } from "zod";
import {
	currencyForCountry,
	DEFAULT_LOCALE,
	PLATFORM_BASE_CURRENCY,
	toDisplayCurrency,
} from "../finance/fx.ts";
import { countryCodeOf } from "../finance/countries.ts";
import { DateFormat, LayoutDirection } from "../org/preferences.ts";
import { ianaTimezone } from "../scheduling/rows.ts";
import { AssuranceLevel } from "./mfa.ts";

/**
 * auth/user-context — the Zod SSOT for the **User Context Hydration** shape.
 *
 * This is the lightweight, chrome-only description of *who the request is acting as* — resolved once
 * on the server (from the session JWT's claims) and shipped into SSR so the correct navigation shell
 * and skeletons render in the very first byte of HTML, with no client-side round-trip.
 *
 * It is deliberately **non-authoritative**: although it is read only from a verified session token, it
 * decides only *chrome* (which sidebar/skeleton to paint). It grants no access — RLS and the `(dashboard)`
 * guard remain the real gates, and every state change must re-validate server-side. A user who tampers
 * with the hydrated HTML only changes what their own browser draws, never what the backend permits.
 *
 * Only regex/min/max/enum/array/boolean primitives are used, so the schema is stable across Zod
 * majors (matching the convention in `@projective/types/org`).
 */

// #region Enums
/**
 * The structural context the user is currently acting within. `personal` is the individual's own
 * space (and the neutral default for guests); `team`/`business`/`enterprise` are the multi-tenant
 * entities a user can switch into.
 */
export const ContextType = z.enum(["personal", "team", "business", "enterprise"]);
export type ContextType = z.infer<typeof ContextType>;

/**
 * The actor's authority *within the active context*, collapsed to the three levels the chrome needs.
 * Guests are unauthenticated; `member` is the standard authenticated actor; `admin` unlocks
 * management chrome. Richer entity roles (e.g. an enterprise `owner`) collapse to `admin` here —
 * see {@link normaliseRole} — because the shell only needs "can this actor see admin controls".
 */
export const ContextRole = z.enum(["guest", "member", "admin"]);
export type ContextRole = z.infer<typeof ContextRole>;
// #endregion

// #region Shape
/**
 * The resolved user context injected into `ctx.state` and passed to layouts/islands as a read-only
 * visual guide. See the module doc: hydration decides chrome, never access.
 */
export const UserContextSchema = z.object({
	/** The structural space the request is acting within. */
	contextType: ContextType,
	/**
	 * The active entity id for a `team`/`business`/`enterprise` context (the tenant id), or the
	 * user's own id for `personal`. Empty string for guests / when unresolved.
	 */
	contextId: z.string().max(64),
	/** The actor's authority within {@link contextType}. */
	role: ContextRole,
	/** Whether the actor can hire/buy (client/buyer capability). Enterprises are always clients. */
	isClient: z.boolean(),
	/** Whether the actor can offer/sell services (freelancer/seller capability). */
	isFreelancer: z.boolean(),
	/**
	 * Operator mode (`org.users_public.is_operator`): a freelancer acting as a client. It is what makes
	 * an `isFreelancer` account also `isClient`, and what keeps it out of Teams (Decision #228 (A)).
	 * Only an explicit claim sets it, so a token minted before the claim existed reads `false`; the
	 * database's `org.fn_assert_team_persona` refuses an operator whatever this says.
	 */
	isOperator: z.boolean(),
	/** The acting handle (`@handle`), when resolved — drives switcher + profile links. */
	handle: z.string().max(40).nullable(),
	/**
	 * Whether this identity has a Projective profile (`org.users_public`) at all.
	 *
	 * **Only an explicit `false` means anything.** The access-token hook stamps it, so a token issued
	 * before the claim existed — or one whose hook errored and returned the event unchanged — carries
	 * no value, and an absent value resolves to `true`. Inferring un-onboarded from a missing claim
	 * would walk a fully set-up user back through onboarding they already finished, which is the one
	 * failure this flag must never cause; the same reasoning as `exchangeOAuthCode`'s default.
	 *
	 * An OAuth sign-up is authenticated the moment Google returns and has no profile until `/join`
	 * calls `complete_onboarding`. In between, every table that attributes a row to
	 * `org.users_public(user_id)` — projects, tickets, catalogue listings — has a foreign key that
	 * cannot be satisfied, so this is the difference between routing them back to finish and letting
	 * them fill in a form whose save can only ever fail.
	 *
	 * Chrome only, like everything else here: it decides which screen is painted. The foreign key is
	 * what actually holds.
	 */
	onboarded: z.boolean(),
	/**
	 * Whether the person is 13–17 — an account that may explore and build a profile but not buy or
	 * sell until the 18th birthday (PRODUCT_SPEC §Age guardrails). The access-token hook derives it
	 * from the stored date of birth at every mint (`org.fn_is_minor`); only an explicit `true`
	 * restricts, so a legacy token reads unrestricted.
	 *
	 * Chrome only: it lets a buy/sell control explain itself before it is pressed. Every such door
	 * refuses a minor in the database (`org.fn_assert_adult`, SQLSTATE `PM403`) whatever this says.
	 */
	restricted: z.boolean(),
	/**
	 * Whether the person must accept the Terms again before using the app (Decision #446): no accepted
	 * version, or one older than the newest material version in effect (`org.fn_needs_reacceptance`).
	 * Only an explicit `true` gates; the dashboard guard then sends them to `/join?complete=terms`.
	 *
	 * Chrome only: it decides which screen is painted, never what a door permits.
	 */
	termsDue: z.boolean().optional(),
	// Account facts — the same in every context the person acts in, unlike the flags above. The
	// access-token hook stamps all three at every mint; ABSENT means the token did not say (a stub or
	// `dev:mock` session's hand-made token, or one minted before the claim existed), and the shell then
	// reads its `dev:mock` fixture (`apps/web/features/shell/core/account-facts.ts`).
	//
	// Chrome only: they decide which sidebar entries and Create items are drawn. Every door re-checks
	// under RLS, and `org.create_workspace` refuses a business past the plan's allowance on its own.
	/** An active seat in at least one live (non-archived) team. */
	belongsToTeam: z.boolean().optional(),
	/** An active seat in at least one live (non-archived) business. */
	belongsToBusiness: z.boolean().optional(),
	/** The plan's `businesses_owned` allowance has room for one more business (BUSINESSES_AUDIT BF3). */
	businessHeadroom: z.boolean().optional(),
	/**
	 * The person uses two-step verification: at least one VERIFIED authenticator
	 * (`auth.mfa_factors`, stamped by the access-token hook at every mint). ABSENT means the token did
	 * not say. An account fact like the three above; the sign-in code step reads it (Decision #612 (C)).
	 */
	twoStep: z.boolean().optional(),
	/**
	 * The session's authenticator assurance level (GoTrue's `aal` claim): `aal2` once an authenticator
	 * code was verified in this session. ABSENT or `null` means the token did not say (a stub session,
	 * unless the Dev Context Switcher's `aal` axis sets it in development).
	 *
	 * Chrome only, like the rest of this shape: it decides whether a screen asks for the code first.
	 * The doors that need `aal2` read it from the VERIFIED token themselves (MFA2), never from here.
	 */
	aal: AssuranceLevel.nullable().optional(),
	/** The authenticated user's id (`sub`), or `null` for guests. */
	userId: z.string().max(64).nullable(),
	/**
	 * The ISO-4217 currency this viewer's money figures are **formatted** in
	 * (`org.user_preferences.preferred_display_currency`, stamped into the JWT by the access-token
	 * hook). Always a supported display currency — an unknown or absent claim resolves to the platform
	 * base, never to a code the rate table cannot price.
	 *
	 * Presentation only, and in the strongest sense: it changes the symbol a figure is drawn with and
	 * nothing else. Origin amounts stay in their origin currency on every row, and settlement always
	 * reproduces the `(fx_rate, fx_base, fx_as_of)` snapshot committed with the transaction. A viewer
	 * who tampers with this claim changes what their own browser draws, never what they are charged.
	 */
	displayCurrency: z.string().min(3).max(3),
	/** The BCP-47 locale (`org.user_preferences.locale`) `Intl` formats dates and money with. */
	locale: z.string().max(20),
	/**
	 * `org.user_preferences.date_format` — an explicit numeric date order. Absent or `null` follows
	 * {@link locale}; only a value the column allows is ever carried.
	 */
	dateFormat: DateFormat.nullable().optional(),
	/**
	 * `org.user_preferences.layout_direction` — the document direction the person chose; `auto`
	 * follows {@link locale} (Decision #341, ruling E1 Q9). The access-token hook stamps it at every
	 * mint, `auto` when there is no preferences row, so **its presence says the token carries the whole
	 * presentation set** (currency, locale, date order, direction, zone) and the account chrome needs no
	 * preferences read. ABSENT means a token minted before the claim existed (or a stub session's
	 * hand-made one): the reader then selects the row once.
	 *
	 * Presentation only. The device's `pj.a11y` cookie still paints `<html dir>` in the first byte
	 * (Decision #150), and the Dev Context Switcher's direction axis wins over both in development.
	 */
	layoutDirection: LayoutDirection.optional(),
	/**
	 * `org.users_public.timezone` — the IANA zone the person's profile states, `null` when it states
	 * none (Decision #341, ruling E1 Q9). ABSENT when the token did not say. Presentation only: which
	 * clock a time is drawn in, never which slot a booking door accepts.
	 */
	timezone: ianaTimezone.nullable().optional(),
	/**
	 * The currency of the person's confirmed country (`org.user_preferences.country` through
	 * {@link currencyForCountry}; the platform base when none): what a create form pre-selects for a
	 * project or listing they make. Never the display currency (Decision #337, ruling M5 (b)).
	 */
	homeCurrency: z.string().min(3).max(3).optional(),
	/**
	 * The person's confirmed country (`org.user_preferences.country`), ISO 3166-1 alpha-2; ABSENT when
	 * they have confirmed none or the token did not say. What a project's Locations list suggests first,
	 * never selects (Decision #778).
	 */
	homeCountry: z.string().length(2).optional(),
});
export type UserContext = z.infer<typeof UserContextSchema>;
// #endregion

// #region Claims contract
/**
 * The subset of a Supabase access-token (GoTrue JWT) payload we read to resolve context. The token
 * carries app-controlled claims in `app_metadata` (set server-side / via an access-token auth hook)
 * and onboarding metadata in `user_metadata`. All fields are optional — the resolver tolerates a
 * partial or unfamiliar token and falls back to safe personal defaults.
 */
export interface AccessTokenClaims {
	/** The user id. */
	sub?: string;
	/**
	 * The identity's email, which GoTrue stamps as a top-level claim on every token regardless of
	 * provider. Read only as a fallback for `user_metadata.email`, and only when re-building a `/join`
	 * pre-fill — the email field there is read-only for an already-authenticated account, so an absent
	 * value would render a control the user can neither fill nor bypass.
	 */
	email?: string;
	/** App-controlled claims — the authoritative source of the active context, when present. */
	app_metadata?: Record<string, unknown>;
	/** Onboarding/profile metadata (e.g. `objective: "freelancer" | "client"`). */
	user_metadata?: Record<string, unknown>;
	/** GoTrue's authenticator assurance level — see {@link UserContextSchema.shape.aal}. */
	aal?: unknown;
	/** GoTrue's authentication methods (`[{ method, timestamp }]`); the backend reads them verified. */
	amr?: unknown;
	/** GoTrue's `auth.sessions` id for this token. */
	session_id?: unknown;
}

/**
 * The active-context claim the backend stamps into `app_metadata.active_context` via the Supabase
 * custom access-token hook (`public.custom_access_token_hook`, migration
 * `20260715120000_access_token_context_hook.sql`). Documented here so the producer (Postgres) and
 * this consumer never drift. All parts are optional so an un-stamped/legacy token still resolves.
 *
 * `isClient`/`isFreelancer` are the **authoritative** capability flags resolved server-side from
 * `org.users_public` (`is_freelancer`/`is_operator`) and the active context — preferred over the
 * onboarding `objective` when present (which can go stale after a freelancer conversion).
 */
export interface ActiveContextClaim {
	type?: string;
	id?: string;
	role?: string;
	handle?: string;
	isClient?: boolean;
	isFreelancer?: boolean;
	/** `org.users_public.is_operator` at mint time — see {@link UserContextSchema.shape.isOperator}. */
	isOperator?: boolean;
	/**
	 * `true` when `org.users_public` holds a row for this user, `false` when the hook looked and found
	 * none. **Absent means unknown**, and unknown resolves to onboarded — see
	 * {@link UserContextSchema.shape.onboarded}.
	 */
	onboarded?: boolean;
	/** `org.fn_is_minor` at mint time — see {@link UserContextSchema.shape.restricted}. */
	isRestricted?: boolean;
	/** `org.fn_needs_reacceptance` at mint time — see {@link UserContextSchema.shape.termsDue}. */
	termsDue?: boolean;
	/** An active seat in a live team — see {@link UserContextSchema.shape.belongsToTeam}. */
	belongsToTeam?: boolean;
	/** An active seat in a live business — see {@link UserContextSchema.shape.belongsToBusiness}. */
	belongsToBusiness?: boolean;
	/** `businesses_owned` has room — see {@link UserContextSchema.shape.businessHeadroom}. */
	businessHeadroom?: boolean;
	/** A verified authenticator exists — see {@link UserContextSchema.shape.twoStep}. */
	twoStep?: boolean;
	/** `org.user_preferences.preferred_display_currency` — the viewer's money FORMATTING target. */
	displayCurrency?: string;
	/** `org.user_preferences.locale` — the BCP-47 locale `Intl` formats with. */
	locale?: string;
	/** `org.user_preferences.date_format` — `dmy` · `mdy` · `ymd`, or `null` to follow the locale. */
	dateFormat?: string | null;
	/** `org.user_preferences.country` — the confirmed country (alpha-2), or `null` when none. */
	country?: string | null;
	/**
	 * `org.user_preferences.layout_direction` — `ltr` · `rtl` · `auto` (`auto` with no row). Present on
	 * every token minted since Decision #341 ruling E1 Q9 — see {@link UserContextSchema.shape.layoutDirection}.
	 */
	layoutDirection?: string;
	/** `org.users_public.timezone` — the profile's IANA zone, or `null` when it states none. */
	timezone?: string | null;
}
// #endregion

// #region Defaults
/** The context for an unauthenticated request — the neutral guest chrome. */
export const GUEST_CONTEXT: UserContext = Object.freeze({
	contextType: "personal",
	contextId: "",
	role: "guest",
	isClient: false,
	isFreelancer: false,
	isOperator: false,
	// A guest has no identity to be onboarded, and nothing gates on this outside the authenticated
	// app -- `true` keeps the flag meaning "no unfinished onboarding is known", never "unknown".
	onboarded: true,
	restricted: false,
	handle: null,
	userId: null,
	displayCurrency: PLATFORM_BASE_CURRENCY,
	locale: DEFAULT_LOCALE,
});

/**
 * The fallback for an authenticated request whose token could not be decoded to real claims (the
 * skeleton/dev case where `sb-access-token` is an opaque non-JWT). Populates a sensible personal,
 * buyer-capable member space so the authed shell is never empty. Superseded the moment a real,
 * claim-bearing JWT is present. Use via {@link asAuthenticatedContext}.
 */
export const PERSONAL_MEMBER_CONTEXT: UserContext = Object.freeze({
	contextType: "personal",
	contextId: "",
	role: "member",
	isClient: true,
	isFreelancer: false,
	isOperator: false,
	// The opaque-cookie fallback learned nothing about a profile, so it must not assert one is
	// missing -- unknown resolves to onboarded, exactly as an absent claim does.
	onboarded: true,
	restricted: false,
	handle: null,
	userId: null,
	displayCurrency: PLATFORM_BASE_CURRENCY,
	locale: DEFAULT_LOCALE,
});

/**
 * Coerce a resolved context into one safe to render the *authenticated* shell from: a real
 * (non-guest) context passes through; a `guest`/absent context (opaque dev cookie) becomes
 * {@link PERSONAL_MEMBER_CONTEXT}. Call this at the layout boundary, gated on the authenticated flag.
 */
export function asAuthenticatedContext(context: UserContext | undefined | null): UserContext {
	return context && context.role !== "guest" ? context : PERSONAL_MEMBER_CONTEXT;
}
// #endregion

// #region Pure resolver
/** Coerce an unknown value to a trimmed non-empty string, else undefined. */
function str(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

/** Narrow a raw claim string to a known {@link ContextType}, else `personal`. */
function normaliseContextType(raw: string | undefined): ContextType {
	const parsed = ContextType.safeParse(raw);
	return parsed.success ? parsed.data : "personal";
}

/**
 * Collapse a raw entity role to a chrome {@link ContextRole}. `owner` (enterprises) and any
 * admin-equivalent map to `admin`; an unauthenticated/unknown value stays `member` for an
 * authenticated actor (callers pass `guest` explicitly for no session).
 */
function normaliseRole(raw: string | undefined): ContextRole {
	switch ((raw ?? "").toLowerCase()) {
		case "owner":
		case "admin":
			return "admin";
		case "member":
			return "member";
		default:
			return "member";
	}
}

/**
 * Resolve a {@link UserContext} from decoded access-token claims. Pure and total: `null` (no/expired
 * session) yields {@link GUEST_CONTEXT}; a present token resolves the active context from
 * `app_metadata.active_context`, capability flags from the onboarding `objective`, and falls back to
 * a `personal`/`member` space keyed on the user id when claims are sparse.
 *
 * Capability rules (chrome only — the server re-derives authoritatively):
 *  - Individuals: `objective: "freelancer"` → seller; `"client"` → buyer.
 *  - Enterprises are **client/buyer-only** (root CLAUDE.md Decision #9/#10) → always `isClient`.
 */
export function resolveUserContext(claims: AccessTokenClaims | null | undefined): UserContext {
	if (!claims || !str(claims.sub)) return GUEST_CONTEXT;

	const userId = str(claims.sub)!;
	const app = claims.app_metadata ?? {};
	const user = claims.user_metadata ?? {};

	const active =
		(typeof app.active_context === "object" && app.active_context !== null
			? app.active_context
			: {}) as ActiveContextClaim;

	const contextType = normaliseContextType(str(active.type));
	// The active tenant id for an entity context; the user's own id for a personal space.
	const contextId = str(active.id) ?? (contextType === "personal" ? userId : "");
	const role = normaliseRole(str(active.role));

	// Capability flags. Prefer the authoritative booleans the access-token hook stamps (resolved
	// server-side from org.users_public + the active context); fall back to the onboarding objective
	// for legacy/un-stamped tokens. An enterprise or a business context is always buyer-only by
	// product rule (Decisions #9/#10, #230 (a)) — the hook stamps it so, and a token minted before it
	// did is held to it here.
	const isBuyerEntity = contextType === "enterprise" || contextType === "business";
	const objective = (str(user.objective) ?? "").toLowerCase();
	const isFreelancer = typeof active.isFreelancer === "boolean"
		? active.isFreelancer && !isBuyerEntity
		: !isBuyerEntity && objective === "freelancer";
	const isClient = typeof active.isClient === "boolean"
		? active.isClient || isBuyerEntity
		: isBuyerEntity || objective === "client" || !isFreelancer;
	const isEnterprise = contextType === "enterprise";
	const isOperator = active.isOperator === true && !isEnterprise;

	const handle = str(active.handle) ?? str(user.username) ?? null;

	// Onboarding. Written as an inequality against `false` rather than a truthiness test on purpose:
	// the three states are "the hook said yes", "the hook said no" and "nobody said", and only the
	// middle one may gate anything. `!active.onboarded` would collapse the third into the second and
	// send every holder of a pre-claim token back through onboarding they have already completed.
	const onboarded = active.onboarded !== false;
	const restricted = active.isRestricted === true;
	// Account facts: carried only when the hook said, so "unknown" stays distinguishable from "no".
	const fact = (value: unknown): boolean | undefined =>
		typeof value === "boolean" ? value : undefined;

	// Presentation preferences. `toDisplayCurrency` is total: an absent, malformed or unsupported
	// claim collapses to the platform base rather than to a code the FX table cannot price — the one
	// failure that would render an unconverted amount under the wrong symbol.
	const displayCurrency = toDisplayCurrency(str(active.displayCurrency));
	const locale = str(active.locale) ?? str(user.locale) ?? DEFAULT_LOCALE;
	const dateFormat = DateFormat.safeParse(active.dateFormat).data ?? null;
	const homeCurrency = currencyForCountry(str(active.country));
	const homeCountry = countryCodeOf(str(active.country));
	// Carried only when the hook said, so "an old token" stays distinguishable from "auto" / "no zone":
	// an unrecognised direction is treated as not said, an unreadable zone as no zone.
	const layoutDirection = LayoutDirection.safeParse(active.layoutDirection).data;
	const timezone = "timezone" in active
		? ianaTimezone.safeParse(str(active.timezone)).data ?? null
		: undefined;
	// GoTrue's own claim, top-level beside `sub`; an unknown level is left out, never guessed.
	const aal = AssuranceLevel.safeParse(claims.aal).data;

	return {
		contextType,
		contextId,
		role,
		isClient,
		isFreelancer,
		isOperator,
		onboarded,
		restricted,
		...(active.termsDue === true ? { termsDue: true } : {}),
		belongsToTeam: fact(active.belongsToTeam),
		belongsToBusiness: fact(active.belongsToBusiness),
		businessHeadroom: fact(active.businessHeadroom),
		...(typeof active.twoStep === "boolean" ? { twoStep: active.twoStep } : {}),
		...(aal ? { aal } : {}),
		handle,
		userId,
		displayCurrency,
		locale,
		dateFormat,
		...(layoutDirection ? { layoutDirection } : {}),
		...(timezone !== undefined ? { timezone } : {}),
		homeCurrency,
		...(homeCountry ? { homeCountry } : {}),
	};
}
// #endregion

// #region Dev override
/**
 * The Dev Context Switcher's operator-mode override: `on` acts as a freelancer in operator mode, so the
 * dashboard guard refuses `/teams` and the team create route answers the persona 403; `off` skips both
 * mirrors for a real operator, so the database's own refusal is what answers. Absent = the token's
 * `isOperator` claim. Honoured in development only; the database never reads it.
 */
export type OperatorModeOverride = "on" | "off";

/** The cookie that carries {@link OperatorModeOverride} (`pj.dev.operator` is the dispute desk's). */
export const OPERATOR_MODE_OVERRIDE_COOKIE = "pj.dev.operator-mode";

/** Read the override from a cookie value; anything unrecognised means "no override". */
export function parseOperatorModeOverride(
	raw: string | null | undefined,
): OperatorModeOverride | null {
	const value = raw?.trim();
	return value === "on" || value === "off" ? value : null;
}

/**
 * The Dev Context Switcher's terms-acceptance override (Decision #446): `due` sends the session to the
 * re-accept step as a material new version would, `current` keeps it out. Absent = follow the token's
 * `termsDue`. The dashboard guard honours it in development only; the database never reads it.
 */
export type TermsDueOverride = "due" | "current";

/** The cookie that carries {@link TermsDueOverride}. */
export const TERMS_DUE_OVERRIDE_COOKIE = "pj.dev.terms";

/** Read the override from a cookie value; anything unrecognised means "no override". */
export function parseTermsDueOverride(raw: string | null | undefined): TermsDueOverride | null {
	const value = raw?.trim();
	return value === "due" || value === "current" ? value : null;
}
// #endregion
