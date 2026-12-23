import type { SupabaseClient } from "supabaseClient";
import { ReviewsBackendService } from "../reviews/ReviewsBackendService.ts";
import {
	type CertificationEntry,
	DEFAULT_PROFILE_SETTINGS,
	type DepartmentEntry,
	type EducationEntry,
	type ExperienceEntry,
	type LanguageLevel,
	type MemberEntry,
	type ProfileEditModel,
	ProfileHiddenReason,
	type ProfileKind,
	type ProfileLanguage,
	type ProfileMessageTarget,
	type ProfileOwnerType,
	type ProfileSettings,
	type ProfileShowcase,
	type ProfileShowcaseItem,
	type ProfileStanding,
	type ProfileStandingFactors,
	type ProfileView,
	ProfileVisibility,
	type ProfileWorkspaceFacts,
	type ReviewEntry,
	type ShowcaseSlot,
	SHOWCASE_EXTRA_MAX,
	type VerificationTier,
	type WorkPiece,
	type WorkPieceMedia,
} from "@projective/types/profile";
import { IntakeFieldSchema } from "@projective/types/services";
import {
	type PresenceDocument,
	PresenceDocumentSchema,
	rankAdornments,
	type VerificationStamp,
	VerificationStampSchema,
} from "@projective/types/org";
import { workspaceHref } from "@projective/types/workspace";
import type { MediaRef } from "@projective/types/files";
import type { ExploreOwner, ProjectItem } from "@projective/types/explore";
import { getAnonClient, getUserClient } from "../../core/supabase.ts";
import {
	ANONYMOUS_TENANT,
	ArcCache,
	cachedRead,
	cacheKey,
	READ_CACHE_MAX_ENTRIES,
} from "../../core/cache.ts";
import { stripSuggestive, viewerWithholdsSuggestive } from "../files/suggestive-media.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { resolveSkill } from "../explore/skills.ts";
import { displayPrice } from "../explore/live-catalog.ts";
import { flattenRichText, type RichTextInput } from "@projective/types/richtext";
import { joinTouchingBands } from "@projective/types/scheduling";
import {
	isVideoMedia,
	mediaAspect,
	mediaPlaceholder,
	mediaSrcset,
	mediaUrl,
	parseMediaRef,
} from "../files/public-media.ts";
import { personAvatarUrl } from "../media/sign-in-picture-href.ts";
import { directoryLogoUrl } from "./directory.ts";

/**
 * live-profile — the LIVE read of a public profile: the `org.get_profile_*` definer RPCs, mapped
 * onto the `ProfileView` / tab-payload Zod SSOT.
 *
 * The RPCs return raw facts (a bio document, skill labels, language codes, storage refs); every
 * presentational decision — URLs, tiers, labels, the trust ladder — is made here, once. They also
 * decide VISIBILITY themselves (a private profile is null to everyone but its owner) and the
 * viewer's relationship to the profile, under the viewer's own verified session.
 *
 * Every function returns `undefined` when the live path could not answer (the database is down, the
 * RPC failed) and `null` when the database answered "no such profile" — the service keeps the two
 * apart, because the first is a 503 and the second a real 404.
 */

// #region Client + call

/** A PostgREST error, as much of it as these reads look at. */
interface RpcError {
	code?: string;
	message?: string;
}

/**
 * One `org` RPC over the wire: under the viewer's own token, or as `anon` when `accessToken` is
 * `null`. A read is never made with the service role — the RPCs' visibility rules must see the real
 * caller.
 */
export type ProfileRpc = (
	accessToken: string | null,
	fn: string,
	args: Record<string, unknown>,
) => Promise<{ data: unknown; error: RpcError | null }>;

/** The real call: the viewer's own client, or the anonymous one. */
const callOverWire: ProfileRpc = async (accessToken, fn, args) => {
	const client: SupabaseClient = accessToken === null
		? getAnonClient()
		: getUserClient(accessToken);
	const { data, error } = await client.schema("org").rpc(fn, args);
	return { data, error };
};

/** The call every read makes — the wire, or a test's fake ({@link setProfileRpcForTesting}). */
let call: ProfileRpc = callOverWire;

/** An expired or rejected session token. The public read then retries as a guest. */
function isAuthFailure(error: RpcError | null): boolean {
	if (!error) return false;
	return error.code === "PGRST301" || error.code === "PGRST302" ||
		/jwt|token|expired|unauthori[sz]ed/i.test(error.message ?? "");
}

/**
 * How long a guest's answer is reused (D-16; Decision #341, ruling E1 Q11). A minute rather than
 * Q11's 5–15 for a public read model, because no version is bumped yet by the writers that change what
 * a profile shows (a follow, a review, the hours, a status), so the TTL is the only guarantee.
 */
export const PROFILE_GUEST_TTL_MS = 60_000;

/**
 * The guest's answers: each `org.get_profile_*` read made as `anon`, under the ANONYMOUS tenant,
 * because every guest asking it is asking the same question. Only a guest's read lands here
 * ({@link orgRpc}): a signed-in viewer's answer carries `viewer_is_owner`, `viewer_follows` and their
 * own seat's doors, so it is read afresh every time and never served from, or stored in, this cache.
 */
const guestReads = new ArcCache<unknown>({
	maxEntries: READ_CACHE_MAX_ENTRIES,
	ttlMs: PROFILE_GUEST_TTL_MS,
});

/**
 * `fn` as `anon`, through {@link guestReads}: concurrent guests share one read, and a profile that
 * does not exist (`null`) is an answer like any other. A failure rejects and is never stored.
 */
function guestRpc<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
	return cachedRead(guestReads, cacheKey(ANONYMOUS_TENANT, `profile.${fn}`, args), async () => {
		const { data, error } = await call(null, fn, args);
		if (error) throw new Error(`org.${fn} failed — ${error.code ?? ""} ${error.message ?? ""}`);
		return (data ?? null) as T | null;
	});
}

/**
 * Call an `org` RPC as the actor. A guest is answered through {@link guestRpc}. A signed-in viewer's
 * read runs under their token, falling back to an anonymous call (never cached) when that token is
 * refused — a stale cookie must not turn a public profile into an error page. Returns `undefined`
 * on failure, else the RPC's data (which may be `null`).
 */
async function orgRpc<T>(
	actor: ReadActor,
	fn: string,
	args: Record<string, unknown>,
): Promise<T | null | undefined> {
	try {
		if (!canReadLive(actor)) return await guestRpc<T>(fn, args);
		const first = await call(actor.accessToken, fn, args);
		if (!first.error) return first.data as T | null;
		if (isAuthFailure(first.error)) {
			const retry = await call(null, fn, args);
			// An anonymous read projects marked pictures; a viewer whose session was refused cannot be
			// shown to be 18, so the request's answer withholds them (Decision #686).
			if (!retry.error) {
				return (await viewerWithholdsSuggestive() ? stripSuggestive(retry.data) : retry.data) as
					| T
					| null;
			}
		}
		return undefined;
	} catch {
		return undefined;
	}
}

// #endregion

// #region Raw shapes (the RPC's own document)

interface RawRating {
	value: number | string;
	count: number | string;
}

interface RawShowcaseSlot {
	position: number;
	alt: string;
	media: unknown;
}

/** `org.fn_profile_presence`'s document, as the RPC returns it. */
export interface RawPresence {
	status: string;
	note: string | null;
	until: string | null;
	/** Whether the status follows the calendar (Decision #718); absent from an older read. */
	auto_from_calendar?: boolean;
	/** The owner's copy only. */
	show_publicly?: boolean;
	calendar_now: { state: string; until: string } | null;
}

/**
 * The status document in the SSOT's shape, or `null` when the read carried none or one this build
 * cannot read (an unknown status is withheld rather than guessed at).
 */
export function mapPresence(raw: RawPresence | null | undefined): PresenceDocument | null {
	if (!raw) return null;
	const parsed = PresenceDocumentSchema.safeParse({
		availabilityStatus: raw.status,
		availabilityNote: raw.note ?? null,
		availabilityUntil: raw.until ?? null,
		autoFromCalendar: raw.auto_from_calendar ?? true,
		...(raw.show_publicly === undefined ? {} : { showAvailabilityStatus: raw.show_publicly }),
		calendarNow: raw.calendar_now ?? null,
	});
	return parsed.success ? parsed.data : null;
}

/** The `org.get_profile_view` document — exported so the mapper's tests can build one. */
export interface RawProfile {
	owner_type: ProfileOwnerType;
	owner_id: string;
	kind: ProfileKind;
	handle: string;
	name: string | null;
	first_name?: string | null;
	last_name?: string | null;
	headline: string;
	bio: unknown;
	visibility: string;
	city: string | null;
	country: string | null;
	timezone: string | null;
	language_names: string[] | null;
	languages: Array<{ code: string; level: string }>;
	skills: string[];
	avatar: unknown;
	/** A person's sign-in picture, RAW (user-writable), only while no photo is uploaded. */
	oauth_avatar?: string | null;
	banner: unknown;
	member_since: string;
	rating: { as_helper: RawRating; as_client: RawRating };
	/** A business's or a person's shown Client Trust Score (reviews.fn_client_trust_shown), else null. */
	client_trust?: { score: number | string; review_count: number; warned: boolean } | null;
	verified: boolean;
	verification_stamp?: string;
	hire_intake: unknown;
	viewer_is_owner: boolean;
	viewer_follows: boolean;
	followers: number;
	following: number;
	showcase: RawShowcaseSlot[];
	settings: { allow_avatar_expand: boolean; show_location: boolean; show_local_time: boolean } | null;
	completed_stages: number;
	standing: {
		level: number;
		label: string;
		/**
		 * A team's own Standing inputs (Teams P1) — absent below the ladder's first earned rung's
		 * volume floor, before it has a Standing row, and for a person.
		 */
		factors?: {
			stages_completed: number;
			completion_rate: number | string;
			on_time_rate: number | string;
			dispute_rate: number | string;
			/** PM-WP5b: whether the on-time rate is the team's own, past the minimum history. */
			on_time_measured?: boolean;
			/** PM-WP5b: present only while weighted; `null` below the minimum history. */
			estimate_accuracy?: number | string | null;
			load_resilience?: number | string | null;
		} | null;
	} | null;
	architect: boolean;
	adornments?: unknown;
	hours: {
		timezone: string;
		published: boolean;
		rules: Array<{ weekday: number; start_minute: number; end_minute: number; kind: string }>;
	} | null;
	free_consultation: boolean;
	/** A person's status (Decision #701), gated by `org.fn_profile_presence`; absent from an older read. */
	presence?: RawPresence | null;
	/** A team or business only (BP1; Teams P1): why outsiders cannot open it, and the viewer's doors. */
	workspace?:
		| { hidden_reason: string | null; viewer_edits: boolean; viewer_settings: boolean }
		| null;
	/** A team or business only (BP1; Teams P1): its owner, whom a Message reaches. */
	contact?: { handle: string | null; name: string | null } | null;
}

// #endregion

// #region Small mappers

const LANGUAGE_NAMES = (() => {
	try {
		return new Intl.DisplayNames(["en"], { type: "language" });
	} catch {
		return null;
	}
})();

/** A language code's display name ("fr" → "French"), falling back to the code itself. */
export function languageLabel(code: string): string {
	try {
		return LANGUAGE_NAMES?.of(code.toLowerCase()) ?? code.toUpperCase();
	} catch {
		return code.toUpperCase();
	}
}

const LEVELS: readonly LanguageLevel[] = ["native", "fluent", "professional", "conversational", "basic"];

function toLanguage(row: { code: string; level: string }): ProfileLanguage | null {
	const level = LEVELS.find((l) => l === row.level);
	if (!level || !row.code) return null;
	return { code: row.code.toUpperCase(), label: languageLabel(row.code), level };
}

/**
 * The plain story from a bio document. Three shapes exist: `{ text }` (what `org.save_profile` and
 * the seed write), a Quill Delta `{ ops }`, and `{ html }`. Anything else reads as empty.
 */
export function bioText(bio: unknown): string {
	if (!bio || typeof bio !== "object") return typeof bio === "string" ? bio : "";
	const doc = bio as { text?: unknown; ops?: Array<{ insert?: unknown }>; html?: unknown };
	if (typeof doc.text === "string") return doc.text;
	// The one canonical flattener for the two rich shapes — a hand-rolled tag strip splits a word at
	// every formatting change.
	if (Array.isArray(doc.ops)) return flattenRichText({ ops: doc.ops } as RichTextInput);
	if (typeof doc.html === "string") return flattenRichText(doc.html);
	return "";
}

function num(v: number | string | null | undefined): number {
	const n = typeof v === "string" ? Number(v) : v ?? 0;
	return Number.isFinite(n) ? n : 0;
}

/** The stored stamp, or `none` for a value this build does not know. */
function stampOf(raw: string | undefined): VerificationStamp {
	const parsed = VerificationStampSchema.safeParse(raw);
	return parsed.success ? parsed.data : "none";
}

/** The trust ladder the profile has climbed, in ladder order. */
function tiersOf(raw: RawProfile): { tier: VerificationTier; verifications: VerificationTier[] } {
	const ladder: VerificationTier[] = ["L1"];
	const entity = raw.owner_type === "business" || raw.owner_type === "enterprise";
	if (raw.verified) ladder.push(entity ? "L3" : "L2");
	if (raw.architect) ladder.push("architect");
	return { tier: ladder[ladder.length - 1], verifications: ladder };
}

function settingsOf(raw: RawProfile["settings"]): ProfileSettings {
	if (!raw) return DEFAULT_PROFILE_SETTINGS;
	return {
		allowAvatarExpand: !!raw.allow_avatar_expand,
		showLocation: raw.show_location !== false,
		showLocalTime: raw.show_local_time !== false,
	};
}

/**
 * The profile's reach. A team's or business's `invite_only` is members-only — the person scale's
 * `private` (Decision #244; Teams P1). A person's three states read as stored.
 */
export function visibilityOf(raw: string, ownerType: ProfileOwnerType): ProfileView["visibility"] {
	const entity = ownerType === "business" || ownerType === "team";
	if (entity && raw === "invite_only") return "private";
	const parsed = ProfileVisibility.safeParse(raw);
	return parsed.success ? parsed.data : "public";
}

/**
 * A team's or business's member-facing facts (BP1, Decision #244; Teams P1): why outsiders cannot
 * open it, and the console doors the viewer's own seat holds — "Manage business" / "Manage team" on
 * `edit_profile`, the Settings link on `manage_settings`. `undefined` for every other kind, and when
 * the read carried no facts.
 */
export function workspaceFactsOf(raw: RawProfile): ProfileWorkspaceFacts | undefined {
	const kind = raw.owner_type;
	if ((kind !== "business" && kind !== "team") || !raw.workspace) return undefined;
	const reason = ProfileHiddenReason.safeParse(raw.workspace.hidden_reason);
	return {
		hiddenReason: reason.success ? reason.data : null,
		consoleHref: raw.workspace.viewer_edits ? workspaceHref(kind, raw.handle) : null,
		settingsHref: raw.workspace.viewer_settings
			? workspaceHref(kind, raw.handle, "settings")
			: null,
	};
}

/**
 * The rung's factors, as fractions — `undefined` when the read carried none (a subject with no
 * Standing row yet). Postgres `numeric` arrives as a string; anything unreadable is dropped whole
 * rather than shown as a made-up zero.
 */
export function standingFactorsOf(
	raw: NonNullable<RawProfile["standing"]>["factors"],
): ProfileStandingFactors | undefined {
	if (!raw) return undefined;
	const rate = (value: number | string): number | null => {
		const n = typeof value === "number" ? value : Number(value);
		return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
	};
	const stages = Number(raw.stages_completed);
	const completion = rate(raw.completion_rate);
	const onTime = rate(raw.on_time_rate);
	const dispute = rate(raw.dispute_rate);
	if (!Number.isInteger(stages) || stages < 0) return undefined;
	if (completion === null || onTime === null || dispute === null) return undefined;
	// An efficiency term the read leaves out weighs nothing; one it carries as `null` is below the
	// minimum history (PM-WP5b). A figure that does not read as a fraction is dropped, never shown as 0.
	const efficiency = (value: number | string | null | undefined): number | null | undefined =>
		value === undefined ? undefined : value === null ? null : rate(value) ?? undefined;
	return {
		stagesCompleted: stages,
		completionRate: completion,
		onTimeRate: onTime,
		disputeRate: dispute,
		...(typeof raw.on_time_measured === "boolean" ? { onTimeMeasured: raw.on_time_measured } : {}),
		...(efficiency(raw.estimate_accuracy) !== undefined
			? { estimateAccuracy: efficiency(raw.estimate_accuracy) }
			: {}),
		...(efficiency(raw.load_resilience) !== undefined
			? { loadResilience: efficiency(raw.load_resilience) }
			: {}),
	};
}

/**
 * A seller's earned rung — with its factors only for a team whose read carried them (Teams P1 SPEC
 * 4). A person's rates are not published, so a person's rung never carries them even should a read.
 */
function standingOf(
	raw: NonNullable<RawProfile["standing"]>,
	ownerType: ProfileOwnerType,
): ProfileStanding {
	const factors = ownerType === "team" ? standingFactorsOf(raw.factors) : undefined;
	return { level: raw.level, label: raw.label, ...(factors ? { factors } : {}) };
}

/**
 * Who a team's or a business's Message reaches — its owner, because a DM is person-to-person and
 * `dm-{slug}` resolves nobody (BP1, Decision #244 (C); Teams P1, as the Talent bench already does for
 * a team). `undefined` for a person, who is their own recipient, and for an entity whose owner has
 * no public handle.
 */
export function messageTargetOf(raw: RawProfile): ProfileMessageTarget | undefined {
	const entity = raw.owner_type === "business" || raw.owner_type === "team";
	const handle = entity ? raw.contact?.handle?.trim() : undefined;
	if (!handle) return undefined;
	return { handle: `@${handle}`, name: raw.contact?.name?.trim() || handle };
}

// #endregion

// #region Showcase

/** One showcase slide from a stored slot — a still at hero size, or a video with its poster. */
function slideOf(slot: RawShowcaseSlot, ref: MediaRef, name: string): ProfileShowcaseItem {
	const alt = slot.alt?.trim() || `${name} — work`;
	if (isVideoMedia(ref)) {
		return {
			kind: "video",
			src: mediaUrl(ref, null) ?? "",
			poster: mediaUrl(ref, "lg") ?? undefined,
			alt,
			placeholder: mediaPlaceholder(ref),
		};
	}
	return {
		kind: "image",
		src: mediaUrl(ref, "md") ?? "",
		srcset: mediaSrcset(ref),
		alt,
		placeholder: mediaPlaceholder(ref),
	};
}

/**
 * The hero showcase from the stored slots. Slot 1 is the primary; if it is empty (the owner cleared
 * it) the lowest-positioned STILL leads instead, and with no still at all there is nothing a card
 * could lead with, so the showcase is `null` and the hero collapses to one column.
 */
export function showcaseOf(slots: readonly RawShowcaseSlot[], name: string): ProfileShowcase | null {
	const filled = slots
		.map((slot) => ({ slot, ref: parseMediaRef(slot.media) }))
		.filter((s): s is { slot: RawShowcaseSlot; ref: MediaRef } => s.ref !== null)
		.sort((a, b) => a.slot.position - b.slot.position);
	const lead = filled.find((s) => !isVideoMedia(s.ref));
	if (!lead) return null;
	const primary = slideOf(lead.slot, lead.ref, name);
	if (primary.kind !== "image") return null;
	const extras = filled.filter((s) => s !== lead).map((s) => slideOf(s.slot, s.ref, name));
	return { primary: { ...primary, kind: "image" }, extras: extras.slice(0, SHOWCASE_EXTRA_MAX) };
}

/** The editor's grid: every filled slot with its rendition id, thumbnail and playable source. */
export function showcaseSlotsOf(slots: readonly RawShowcaseSlot[]): ShowcaseSlot[] {
	const out: ShowcaseSlot[] = [];
	for (const slot of slots) {
		const ref = parseMediaRef(slot.media);
		if (!ref) continue;
		const video = isVideoMedia(ref);
		out.push({
			position: slot.position,
			fileId: ref.id,
			kind: video ? "video" : "image",
			thumb: mediaUrl(ref, video ? "md" : "sm") ?? "",
			src: video ? mediaUrl(ref, null) ?? "" : mediaUrl(ref, "md") ?? "",
			alt: slot.alt ?? "",
			placeholder: mediaPlaceholder(ref),
		});
	}
	return out.sort((a, b) => a.position - b.position);
}

// #endregion

// #region The profile projection

/** Map the RPC's document onto the `ProfileView` SSOT. Pure — exported for tests. */
export function mapProfileView(raw: RawProfile): ProfileView {
	const name = raw.name?.trim() || raw.handle;
	const avatarRef = parseMediaRef(raw.avatar);
	const bannerRef = parseMediaRef(raw.banner);
	const showcase = showcaseOf(raw.showcase ?? [], name);
	const settings = settingsOf(raw.settings);
	const seller = raw.kind === "freelancer" || raw.kind === "team";
	const helper = { value: num(raw.rating?.as_helper?.value), count: num(raw.rating?.as_helper?.count) };
	const client = { value: num(raw.rating?.as_client?.value), count: num(raw.rating?.as_client?.count) };
	const { tier, verifications } = tiersOf(raw);
	const intake = Array.isArray(raw.hire_intake)
		? raw.hire_intake.map((f) => IntakeFieldSchema.safeParse(f)).filter((r) => r.success).map((r) => r.data!)
		: [];
	const workingHours = joinTouchingBands(
		(raw.hours?.rules ?? [])
			.filter((r) => r.kind === "working_hours")
			.map((r) => ({
				weekday: r.weekday,
				startMinute: r.start_minute,
				endMinute: r.end_minute,
				kind: "working_hours" as const,
			})),
	);
	const timezone = raw.timezone ?? raw.hours?.timezone ?? "";

	return {
		handle: `@${raw.handle}`,
		name,
		kind: raw.kind,
		// The one avatar rule (Decision #687): the uploaded photo, else the sign-in picture through the
		// provider allowlist — the picture the top bar already shows — else the UI's default.
		avatar: personAvatarUrl({ uploaded: mediaUrl(avatarRef, "md"), oauth: raw.oauth_avatar }) ??
			"",
		avatarPlaceholder: mediaPlaceholder(avatarRef),
		avatarFull: mediaUrl(avatarRef, "lg") ?? undefined,
		banner: mediaUrl(bannerRef, "lg") ?? showcase?.primary.src ?? "",
		showcase,
		stats: {
			completedStages: Math.max(0, Math.trunc(num(raw.completed_stages))),
			// Delivered volume is a financial fact with no disclosure setting behind it yet, so it is
			// withheld rather than published by default; the strip renders its absence.
			volumeLabel: null,
			standing: seller && raw.standing ? standingOf(raw.standing, raw.owner_type) : null,
		},
		headline: raw.headline ?? "",
		story: bioText(raw.bio),
		skills: (raw.skills ?? []).filter((s) => typeof s === "string" && s.trim()).map((s) => resolveSkill(s.trim())),
		languages: (raw.languages ?? []).map(toLanguage).filter((l): l is ProfileLanguage => l !== null),
		// No engagement-derived "worked with" list exists on the live path yet; absent, not invented.
		notableClients: [],
		location: { city: raw.city ?? "", country: raw.country ?? "", timezone },
		// Presence is not tracked; the badge derives from the published hours and the clock instead.
		online: false,
		availabilityLabel: "",
		hasAvailability: !!raw.hours?.published,
		hours: raw.hours && workingHours.length > 0 ? { timezone: raw.hours.timezone, rules: workingHours } : null,
		responseTime: "",
		responseMinutes: null,
		freeConsultation: !!raw.free_consultation,
		presence: mapPresence(raw.presence),
		hireIntake: seller ? intake : [],
		rating: {
			...(helper.count > 0 || seller ? { asHelper: helper } : {}),
			...(client.count > 0 || !seller ? { asClient: client } : {}),
		},
		clientTrust: raw.client_trust
			? {
				score: num(raw.client_trust.score),
				reviewCount: num(raw.client_trust.review_count),
				warned: !!raw.client_trust.warned,
			}
			: null,
		verified: !!raw.verified,
		tier,
		verifications,
		verificationStamp: stampOf(raw.verification_stamp),
		adornments: seller && Array.isArray(raw.adornments) ? rankAdornments(raw.adornments.map(String)) : [],
		followers: num(raw.followers),
		following: num(raw.following),
		memberSince: raw.member_since,
		userId: raw.owner_type === "user" ? raw.owner_id : "",
		metrics: { reviews: helper.count + client.count },
		settings,
		visibility: visibilityOf(raw.visibility, raw.owner_type),
		owner: { type: raw.owner_type, id: raw.owner_id },
		viewer: { isOwner: !!raw.viewer_is_owner, follows: !!raw.viewer_follows },
		workspace: workspaceFactsOf(raw),
		messageTo: messageTargetOf(raw),
	};
}

/**
 * The live profile for a handle: the projection, `null` for an unknown or hidden profile, or
 * `undefined` when the live path could not answer.
 */
export async function fetchProfileView(handle: string, actor: ReadActor): Promise<ProfileView | null | undefined> {
	const raw = await orgRpc<RawProfile>(actor, "get_profile_view", { p_handle: handle });
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	return mapProfileView(raw);
}

// #endregion

// #region Section reads

interface RawExperience {
	experience: Array<{
		id: string;
		org_name: string;
		role: string;
		start_year: string;
		/** 1–12; null (or absent, from a read older than the column) for a year-only start. */
		start_month?: number | null;
		end_year: string | null;
		end_month?: number | null;
		is_current: boolean;
		summary: string;
		logo: unknown;
		/** The directory match (Decision #694) and its logo source; absent from a read older than it. */
		organization_id?: string | null;
		business_id?: string | null;
		logo_domain?: string | null;
		logo_path?: string | null;
		business_logo?: unknown;
		business_slug?: string | null;
	}>;
	education: Array<{
		id: string;
		school: string;
		credential: string;
		field: string;
		start_year: string;
		/** 1–12; null (or absent, from a read older than the column) for a year-only date (#695). */
		start_month?: number | null;
		end_year: string | null;
		end_month?: number | null;
		logo: unknown;
		university_id?: string | null;
		logo_domain?: string | null;
		logo_path?: string | null;
	}>;
	certifications: Array<{
		id: string;
		name: string;
		issuer: string;
		issued_year: string;
		/** 1–12; null (or absent, from a read older than the column) for a year-only date (#695). */
		issued_month?: number | null;
		expires_year: string | null;
		expires_month?: number | null;
		credential_url: string | null;
		verified: boolean;
		logo: unknown;
		credential_id?: string | null;
		issuer_id?: string | null;
		catalog_id?: string | null;
		logo_domain?: string | null;
		logo_path?: string | null;
		/** The attached certificate — present only on the owner's own read. */
		proof?: { id: string; name: string; mime_type: string } | null;
	}>;
}

/**
 * A ledger row's logo, best first: the picture uploaded for the row, then the matched Projective
 * business's own logo, then the matched directory institution's (`directoryLogoUrl`).
 */
function ledgerLogo(
	row: {
		logo: unknown;
		business_logo?: unknown;
		logo_path?: string | null;
		logo_domain?: string | null;
	},
): string | undefined {
	return mediaUrl(parseMediaRef(row.logo), "sm") ??
		mediaUrl(parseMediaRef(row.business_logo), "sm") ??
		directoryLogoUrl(row.logo_path, row.logo_domain);
}

/** The Experience section — roles, education and certifications as the owner ordered them. */
export async function fetchExperience(
	handle: string,
	actor: ReadActor,
): Promise<
	{ experience: ExperienceEntry[]; education: EducationEntry[]; certifications: CertificationEntry[]; raw: RawExperience } | null | undefined
> {
	const raw = await orgRpc<RawExperience>(actor, "get_profile_experience", { p_handle: handle });
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	const logo = ledgerLogo;
	return {
		raw,
		experience: (raw.experience ?? []).map((e) => ({
			id: e.id,
			org: e.org_name,
			role: e.role,
			start: e.start_year,
			startMonth: e.start_month ?? undefined,
			end: e.end_year ?? undefined,
			endMonth: e.end_month ?? undefined,
			current: e.is_current,
			summary: e.summary ?? "",
			logo: logo(e),
		})),
		education: (raw.education ?? []).map((d) => ({
			id: d.id,
			school: d.school,
			credential: d.credential,
			field: d.field ?? "",
			start: d.start_year,
			startMonth: d.start_month ?? undefined,
			end: d.end_year ?? undefined,
			endMonth: d.end_year ? d.end_month ?? undefined : undefined,
			logo: logo(d),
		})),
		certifications: (raw.certifications ?? []).map((c) => ({
			id: c.id,
			name: c.name,
			issuer: c.issuer,
			issued: c.issued_year,
			issuedMonth: c.issued_month ?? undefined,
			expires: c.expires_year ?? undefined,
			expiresMonth: c.expires_year ? c.expires_month ?? undefined : undefined,
			verified: !!c.verified,
			logo: logo(c),
			credentialUrl: c.credential_url ?? undefined,
			credentialId: c.credential_id ?? undefined,
		})),
	};
}

interface RawReview {
	id: string;
	rating: number | string;
	title: string | null;
	comment: string;
	created_at: string;
	author_role: "client" | "freelancer";
	author_handle: string | null;
	author_name: string | null;
	author_avatar: unknown;
	context_title: string | null;
	listing_title?: string | null;
	listing_slug?: string | null;
	reply_comment?: string | null;
	replied_at?: string | null;
	reply_edited_at?: string | null;
}

/** A month label for a reply's date (`Jun 2026`). */
function replyMonth(iso: string): string {
	return new Date(iso).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * The reviews the profile received, newest first, each with its reply and — for a signed-in viewer —
 * what they may do to it (edit their own, reply for the profile; Decision #487).
 */
export async function fetchReviews(handle: string, actor: ReadActor): Promise<ReviewEntry[] | null | undefined> {
	const raw = await orgRpc<RawReview[]>(actor, "get_profile_reviews", { p_handle: handle, p_limit: 60 });
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	const actions = await ReviewsBackendService.viewerActions(raw.map((r) => r.id), actor);
	const viewers = actions.ok && actions.data ? actions.data : {};
	return raw.map((r) => ({
		id: r.id,
		authorName: r.author_name?.trim() || (r.author_handle ?? "A Projective member"),
		authorHandle: r.author_handle ? `@${r.author_handle}` : "",
		authorAvatar: mediaUrl(parseMediaRef(r.author_avatar), "sm") ?? "",
		role: r.author_role === "client" ? "client" : "freelancer",
		rating: num(r.rating),
		date: r.created_at,
		body: r.comment,
		contextTitle: r.context_title ?? undefined,
		listingTitle: r.listing_title ?? undefined,
		listingSlug: r.listing_slug ?? undefined,
		reply: r.reply_comment && r.replied_at
			? {
				body: r.reply_comment,
				repliedAt: r.replied_at,
				dateLabel: replyMonth(r.replied_at),
				edited: !!r.reply_edited_at,
			}
			: undefined,
		viewer: viewers[r.id],
	}));
}

/** The `org.get_profile_roster` document — exported so the mapper's tests can build one. */
export interface RawRoster {
	departments: Array<{ name: string; member_count: number }>;
	members: Array<{
		handle: string;
		name: string | null;
		avatar: unknown;
		role: string | null;
		/** A team or business row's membership start (BP1; Teams P1); absent for an enterprise. */
		since?: string | null;
		/** A team row's top two skill labels (Teams P1); absent for the other kinds. */
		skills?: unknown;
		is_freelancer: boolean;
		departments: string[];
	}>;
}

/** A roster row's skill labels: the first two non-empty strings, or nothing at all. */
function rosterSkillsOf(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((s): s is string => typeof s === "string" && s.trim() !== "")
		.map((s) => s.trim())
		.slice(0, 2);
}

/** Department ids are derived from their names — the catalogue is a name list, not a table. */
export function departmentId(name: string): string {
	return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "department";
}

/** The roster of a team / business / enterprise (empty for an individual). */
export async function fetchRoster(
	handle: string,
	actor: ReadActor,
): Promise<{ members: MemberEntry[]; departments: DepartmentEntry[] } | null | undefined> {
	const raw = await orgRpc<RawRoster>(actor, "get_profile_roster", { p_handle: handle });
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	return rosterOf(raw);
}

/** Map the roster RPC's document onto the member + department rows. Pure — exported for tests. */
export function rosterOf(
	raw: RawRoster,
): { members: MemberEntry[]; departments: DepartmentEntry[] } {
	const members: MemberEntry[] = (raw.members ?? []).map((m) => {
		const skills = rosterSkillsOf(m.skills);
		return {
			handle: `@${m.handle}`,
			name: m.name?.trim() || m.handle,
			avatar: mediaUrl(parseMediaRef(m.avatar), "sm") ?? "",
			role: m.role?.trim() || "Member",
			kind: m.is_freelancer ? "freelancer" : "user",
			...(m.since ? { since: m.since } : {}),
			...(skills.length ? { skills } : {}),
			departments: (m.departments ?? []).map(departmentId),
		};
	});
	const departments: DepartmentEntry[] = (raw.departments ?? []).map((d) => {
		const id = departmentId(d.name);
		const lead = members.find((m) => m.departments.includes(id) && /lead|head|director/i.test(m.role));
		return { id, name: d.name, memberCount: num(d.member_count), leadHandle: lead?.handle };
	});
	return { members, departments };
}

/** One `org.get_profile_portfolio` item: a stored rendition and the owner's facts about it. */
export interface RawPieceItem {
	kind?: string | null;
	position?: number | null;
	caption?: string | null;
	media: unknown;
	/** The OWNER's read only. */
	file_id?: string | null;
}

/** One `org.get_profile_portfolio` piece (Decision #688). */
export interface RawPiece {
	id: string;
	title: string;
	client: string | null;
	category: string | null;
	description?: string | null;
	is_public?: boolean | null;
	created_at?: string | null;
	/** The still that overrides the tile — a public reference, or null. */
	cover?: unknown;
	/** The OWNER's read only. */
	cover_file_id?: string | null;
	items?: RawPieceItem[] | null;
}

/** The frame a model is drawn in: it has no intrinsic shape, so it takes the showcase's 16:10. */
const MODEL_ASPECT = 16 / 10;

/**
 * One stored item as the grid and inspector draw it, or `null` when its reference is unreadable.
 * The kind is the database's (`org.portfolio_media.kind`) — a model is never guessed from a mime —
 * except that a video reference is a video whatever the row says. Pure — exported for tests.
 */
export function workMediaOf(
	raw: { kind?: string | null; caption?: string | null; media: unknown; file_id?: string | null },
	alt: string,
): WorkPieceMedia | null {
	const ref = parseMediaRef(raw.media);
	if (!ref) return null;
	const caption = raw.caption?.trim() || undefined;
	const fileId = raw.file_id ?? undefined;
	if (raw.kind === "model" && !isVideoMedia(ref)) {
		const src = mediaUrl(ref, null);
		if (!src) return null;
		return { kind: "model", src, aspect: MODEL_ASPECT, alt, caption, fileId };
	}
	const video = isVideoMedia(ref);
	const src = video ? mediaUrl(ref, null) : mediaUrl(ref, "md");
	if (!src) return null;
	return {
		kind: video ? "video" : "image",
		src,
		poster: video ? mediaUrl(ref, "md") ?? undefined : undefined,
		placeholder: mediaPlaceholder(ref),
		aspect: mediaAspect(ref) ?? 4 / 3,
		alt,
		srcset: mediaSrcset(ref),
		caption,
		fileId,
	};
}

/**
 * Map one portfolio piece onto the grid's shape, or `null` when nothing in it is drawable. The tile
 * is the owner's cover when they chose one, else the first item. Pure — exported for tests.
 *
 * A piece has no page of its own, so its `href` is the tile at full size — the largest still, the
 * video, or the model file: a real destination with no script behind it (the grid's inspector
 * intercepts it), where a link back to the profile the reader is already on would do nothing.
 */
export function workPieceOf(p: RawPiece): WorkPiece | null {
	const items: WorkPieceMedia[] = [];
	for (const raw of p.items ?? []) {
		const item = workMediaOf(raw, p.title);
		if (item) items.push(item);
		if (items.length === 5) break;
	}
	if (!items.length) return null;
	const coverRef = parseMediaRef(p.cover);
	const cover = coverRef && !isVideoMedia(coverRef)
		? workMediaOf({ kind: "image", media: p.cover, file_id: p.cover_file_id }, p.title) ?? undefined
		: undefined;
	const media = cover ?? items[0];
	const tileRef = cover ? coverRef : parseMediaRef(p.items?.find((i) => parseMediaRef(i.media))?.media);
	const href = media.kind === "image" ? mediaUrl(tileRef, "lg") ?? media.src : media.src;
	return {
		id: p.id,
		title: p.title,
		client: p.client ?? undefined,
		category: p.category?.trim() || "Work",
		media,
		items,
		...(cover ? { cover } : {}),
		...(p.created_at ? { publishedAt: p.created_at } : {}),
		href,
		description: p.description ?? "",
		isPublic: p.is_public ?? true,
	};
}

/**
 * The "Selected work" grid — the owner's own public portfolio pieces (and, read by the owner, their
 * private ones, marked by `isPublic`), each with its one to five items (Decision #688).
 */
export async function fetchPortfolio(handle: string, actor: ReadActor): Promise<WorkPiece[] | null | undefined> {
	const raw = await orgRpc<RawPiece[]>(actor, "get_profile_portfolio", { p_handle: handle });
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	const out: WorkPiece[] = [];
	for (const p of raw) {
		const piece = workPieceOf(p);
		if (piece) out.push(piece);
	}
	return out;
}

interface RawPastProject {
	slug: string;
	title: string;
	summary: string;
	format: string;
	currency: string;
	budget_amount_cents: number | null;
	created_at: string;
	phases: string[];
	roles: string[];
	skills: string[];
	poster: {
		handle: string;
		name: string;
		kind: ExploreOwner["kind"];
		avatar: unknown;
		verified: boolean;
	} | null;
}

/**
 * The "Completed projects" list: finished, public engagements whose client allows portfolio display,
 * which the profile posted or delivered on. Mapped onto the same `ProjectItem` shape the explore
 * project card renders, so the list reuses the card.
 */
export async function fetchPastProjects(handle: string, actor: ReadActor): Promise<ProjectItem[] | null | undefined> {
	const raw = await orgRpc<RawPastProject[]>(actor, "get_profile_past_projects", { p_handle: handle });
	if (raw === undefined) return undefined;
	if (raw === null) return null;
	return raw.flatMap((p): ProjectItem[] => {
		if (!p.poster) return [];
		const owner: ExploreOwner = {
			handle: `@${p.poster.handle}`,
			name: p.poster.name,
			avatar: mediaUrl(parseMediaRef(p.poster.avatar), "sm") ?? "",
			kind: p.poster.kind,
			verified: p.poster.verified,
		};
		return [{
			id: p.slug,
			type: "projects",
			title: p.title,
			owner,
			skills: (p.skills ?? []).slice(0, 8).map(resolveSkill),
			summary: p.summary,
			createdAt: p.created_at,
			org: owner.name,
			stage: "Completed",
			budget: p.budget_amount_cents !== null ? displayPrice(p.budget_amount_cents, p.currency) : "",
			classification: p.format === "pipeline" ? "pipeline" : "one-off",
			roles: p.roles ?? [],
			phases: p.phases ?? [],
		}];
	});
}

// #endregion

// #region The owner's edit model

/**
 * Everything the owner's editor is seeded with. `null` when the profile is unknown, hidden, or the
 * viewer does not manage it — the edit surface never renders someone else's data in a form.
 */
export async function fetchEditModel(
	handle: string,
	actor: ReadActor,
): Promise<ProfileEditModel | null | undefined> {
	const raw = await orgRpc<RawProfile>(actor, "get_profile_view", { p_handle: handle });
	if (raw === undefined) return undefined;
	if (raw === null || !raw.viewer_is_owner) return null;
	const individual = raw.owner_type === "user";
	const exp = individual ? await fetchExperience(handle, actor) : null;
	if (individual && exp === undefined) return undefined;
	const avatarRef = parseMediaRef(raw.avatar);

	return {
		handle: `@${raw.handle}`,
		kind: raw.kind,
		ownerType: raw.owner_type,
		firstName: raw.first_name ?? "",
		lastName: raw.last_name ?? "",
		name: raw.name ?? "",
		headline: raw.headline ?? "",
		story: bioText(raw.bio),
		city: raw.city ?? "",
		country: raw.country ?? "",
		timezone: raw.timezone ?? "",
		visibility: visibilityOf(raw.visibility, raw.owner_type) ?? "public",
		languages: (raw.languages ?? []).flatMap((l) => {
			const lang = toLanguage(l);
			return lang ? [{ code: lang.code, level: lang.level }] : [];
		}),
		skills: raw.skills ?? [],
		experience: (exp?.raw.experience ?? []).map((e) => ({
			id: e.id,
			orgName: e.org_name,
			organizationId: e.organization_id ?? null,
			businessId: e.business_id ?? null,
			logo: ledgerLogo(e),
			role: e.role,
			startYear: e.start_year,
			startMonth: e.start_month ?? null,
			endYear: e.end_year,
			endMonth: e.end_month ?? null,
			isCurrent: e.is_current,
			summary: e.summary ?? "",
		})),
		education: (exp?.raw.education ?? []).map((d) => ({
			id: d.id,
			school: d.school,
			universityId: d.university_id ?? null,
			logo: ledgerLogo(d),
			credential: d.credential,
			field: d.field ?? "",
			startYear: d.start_year,
			startMonth: d.start_month ?? null,
			endYear: d.end_year,
			endMonth: d.end_month ?? null,
		})),
		certifications: (exp?.raw.certifications ?? []).map((c) => ({
			id: c.id,
			name: c.name,
			issuer: c.issuer,
			issuerId: c.issuer_id ?? null,
			catalogId: c.catalog_id ?? null,
			logo: ledgerLogo(c),
			issuedYear: c.issued_year,
			issuedMonth: c.issued_month ?? null,
			expiresYear: c.expires_year,
			expiresMonth: c.expires_month ?? null,
			credentialUrl: c.credential_url,
			credentialId: c.credential_id ?? null,
			proofFileId: c.proof?.id ?? null,
			...(c.proof
				? { proof: { id: c.proof.id, name: c.proof.name, mimeType: c.proof.mime_type } }
				: {}),
			verified: c.verified,
		})),
		settings: settingsOf(raw.settings),
		avatar: avatarRef
			? { url: mediaUrl(avatarRef, "md") ?? "", placeholder: mediaPlaceholder(avatarRef) }
			: null,
		showcase: showcaseSlotsOf(raw.showcase ?? []),
		sections: {
			identity: true,
			about: raw.owner_type !== "enterprise",
			languages: individual,
			skills: individual && raw.kind === "freelancer",
			experience: individual,
			location: raw.owner_type !== "team",
			// Only a person's profile has the three-way public / unlisted / private reach the editor offers;
			// a team's visibility is a membership question and is managed with the team.
			visibility: individual,
		},
	};
}

// #endregion

// #region Testing

/** Swap the RPC call for a test's fake (`null` restores the wire) and forget every guest answer. Tests only. */
export function setProfileRpcForTesting(next: ProfileRpc | null): void {
	call = next ?? callOverWire;
	guestReads.clear();
}

// #endregion
