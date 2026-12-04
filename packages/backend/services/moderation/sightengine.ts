import { type PublicationPurpose } from "@projective/types/files";
import {
	DEFAULT_MODERATION_HOSTED_THRESHOLDS,
	isPublicationPurpose,
	isPublicTextSurface,
	MODERATION_HOSTED_THRESHOLDS_PARAM,
	type ModerationHostedThresholds,
	ModerationHostedThresholdsSchema,
	type PublicTextSurface,
	SIGHTENGINE_PROFANITY_LANGUAGES,
	SIGHTENGINE_TEXT_MAX_CHARS,
	SightengineErrorSchema,
	type SightengineImageResponse,
	SightengineImageResponseSchema,
	type SightengineProfanityResponse,
	SightengineProfanityResponseSchema,
	type SightengineTextResponse,
	SightengineTextResponseSchema,
} from "@projective/types/ops";
import { serverEnv } from "../../core/env.ts";
import { getServiceClient } from "../../core/supabase.ts";

/**
 * sightengine — the app's one client of Sightengine, the hosted classifier (T&S SN4; EPI §3.4, §3.5
 * rule 2, §6.3; Decision #340, ruling T2 (b), (c) and T2.3).
 *
 * Sightengine is a sub-processor, sent **Glass Front material only**: a picture on its way to a public
 * surface (SN3's publication purposes) and public copy (a headline, a bio, listing, product, article and
 * service copy, a project's brief). A request can only be built from a {@link GlassFrontTarget}, which
 * only {@link glassFrontImage} and {@link glassFrontText} make, and only for those purposes and
 * surfaces; both requests check the target again before a byte leaves. A private file, a submission or
 * anything else from the private zone has no target to be sent under (EPI §3.5 rule 2). Nudity is never
 * asked of it: that stays on the safety node (NudeNet), and Sightengine is not its fallback.
 *
 * **One narrow exception (Decision #683, owner ruling 2026-12-03):** the text of a message sent while
 * its conversation is pre-engagement (`comms.fn_send_is_pre_engagement` answered true at the send
 * door) may be sent for a profanity check in rules mode, and nothing else: {@link checkProfanity}, only
 * under a {@link PreEngagementChatTarget}, which only {@link preEngagementChat} makes, and only from the
 * door's own `true`. Strangers who have not yet hired each other are not yet collaborating, and their
 * first words are masked for the other's sake; once an escrow is funded nothing of theirs is sent.
 * Like every hosted call it runs only while `HOSTED_MODERATION_LIVE` is on, which waits on the signed
 * data-processing terms. A message in any other phase, an attachment, or a word of a project room
 * after funding has no target.
 *
 * This module moves bytes and parses answers; it decides no verdict (the thresholds are the callers').
 * Nothing sent is logged: a failure line names the route, the status and Sightengine's error type and
 * code, never a byte of the picture or a word of the text. The credentials travel only as the form
 * fields Sightengine reads and never appear in a log, an error or a result.
 */

// #region Settings
/** Sightengine's API origin (EPI §2.2 egress). */
export const SIGHTENGINE_ORIGIN = "https://api.sightengine.com";

/** The image models: violence and hate symbols. Never a nudity model (ruling T2 (b)). */
export const SIGHTENGINE_IMAGE_MODELS = "violence,offensive-2.0";

/** The text model: `general`, in ML mode (hate, abuse, threats). */
export const SIGHTENGINE_TEXT_MODELS = "general";

/** What a recorded hosted verdict's `model_versions` names. */
export const SIGHTENGINE_MODEL_VERSION = "violence+offensive-2.0";

/**
 * How long the app waits for each call before it counts as unanswered. A message's profanity check
 * holds a send, so it waits least; past it the word list masks instead.
 */
export const SIGHTENGINE_TIMEOUT_MS = { image: 15_000, text: 10_000, profanity: 2_500 } as const;

/** The placeholder every secret in `.env.example` carries; it counts as absent (EPI §3.2). */
const PLACEHOLDER = "XXXX-XXXX";

/** Usable credentials. */
export interface SightengineConfig {
	apiUser: string;
	apiSecret: string;
}

/** The API user from a raw `SIGHTENGINE_API_USER`, or `null` when absent or not an account number. */
export function usableApiUser(raw: string | undefined): string | null {
	const value = raw?.trim();
	if (!value || value.includes(PLACEHOLDER)) return null;
	return /^\d{3,20}$/.test(value) ? value : null;
}

/** The API secret from a raw `SIGHTENGINE_API_SECRET`, or `null` when absent or ill-shaped. */
export function usableApiSecret(raw: string | undefined): string | null {
	const value = raw?.trim();
	if (!value || value.includes(PLACEHOLDER)) return null;
	return /^[A-Za-z0-9_-]{16,128}$/.test(value) ? value : null;
}

/**
 * `moderation_hosted_thresholds`, or its defaults while the row is absent. An ill-formed value is
 * `null`: the hosted screen then fails closed, as a typo in the node's param does.
 */
export async function readHostedThresholds(): Promise<ModerationHostedThresholds | null> {
	try {
		const { data, error } = await getServiceClient().schema("security").from("platform_params")
			.select("value").eq("key", MODERATION_HOSTED_THRESHOLDS_PARAM).maybeSingle();
		if (error) return null;
		if (!data) return DEFAULT_MODERATION_HOSTED_THRESHOLDS;
		const parsed = ModerationHostedThresholdsSchema.safeParse((data as { value: unknown }).value);
		if (!parsed.success) {
			console.error(
				`[sightengine] ${MODERATION_HOSTED_THRESHOLDS_PARAM} is not a threshold map`,
			);
			return null;
		}
		return parsed.data;
	} catch {
		return null;
	}
}

/** Both credentials when usable, else `null` (Sightengine counts as not configured). */
export function sightengineConfig(
	env: { sightengineApiUser?: string; sightengineApiSecret?: string } = serverEnv(),
): SightengineConfig | null {
	const apiUser = usableApiUser(env.sightengineApiUser);
	const apiSecret = usableApiSecret(env.sightengineApiSecret);
	return apiUser && apiSecret ? { apiUser, apiSecret } : null;
}
// #endregion

// #region The Glass Front
declare const GLASS_FRONT: unique symbol;

/**
 * What a hosted request may be built from: a Glass Front picture publication or public text surface.
 * The brand makes the type unforgeable in TypeScript; the runtime checks in {@link checkImage} and
 * {@link checkText} refuse anything else that reaches them.
 */
export type GlassFrontTarget =
	& ({ readonly kind: "image"; readonly purpose: PublicationPurpose } | {
		readonly kind: "text";
		readonly surface: PublicTextSurface;
	})
	& { readonly zone: "glass_front"; readonly [GLASS_FRONT]: true };

/** A request with no Glass Front target: thrown before anything is sent, never caught as a verdict. */
export class PrivateZoneError extends Error {
	constructor(what: string) {
		super(`A hosted classifier is sent Glass Front material only; refused ${what}.`);
		this.name = "PrivateZoneError";
	}
}

/** The target a public picture is screened under; anything but SN3's purposes throws. */
export function glassFrontImage(purpose: string): GlassFrontTarget & { kind: "image" } {
	if (!isPublicationPurpose(purpose)) throw new PrivateZoneError("an image that is not published");
	return { kind: "image", purpose, zone: "glass_front" } as GlassFrontTarget & { kind: "image" };
}

/** The target public text is screened under; anything but the public text surfaces throws. */
export function glassFrontText(surface: string): GlassFrontTarget & { kind: "text" } {
	if (!isPublicTextSurface(surface)) throw new PrivateZoneError("text that is not public copy");
	return { kind: "text", surface, zone: "glass_front" } as GlassFrontTarget & { kind: "text" };
}

/** The runtime half of the brand: a target forged with a cast still stops here. */
function assertGlassFront(target: GlassFrontTarget, kind: "image" | "text"): void {
	const ok = target?.zone === "glass_front" && target.kind === kind &&
		(kind === "image"
			? isPublicationPurpose((target as { purpose?: unknown }).purpose)
			: isPublicTextSurface((target as { surface?: unknown }).surface));
	if (!ok) throw new PrivateZoneError(`a ${kind} request without a Glass Front target`);
}

declare const PRE_ENGAGEMENT_CHAT: unique symbol;

/**
 * The one private-zone material a hosted request may carry (Decision #683): a message the send door
 * was told is pre-engagement, for a profanity check and nothing else.
 */
export type PreEngagementChatTarget = {
	readonly kind: "profanity";
	readonly zone: "pre_engagement_chat";
	readonly [PRE_ENGAGEMENT_CHAT]: true;
};

/**
 * The target a pre-engagement message is checked under, from the send door's answer
 * (`comms.fn_send_is_pre_engagement`). Anything but that answer's `true` throws.
 */
export function preEngagementChat(preEngagement: boolean): PreEngagementChatTarget {
	if (preEngagement !== true) throw new PrivateZoneError("a message that is not pre-engagement");
	return { kind: "profanity", zone: "pre_engagement_chat" } as PreEngagementChatTarget;
}

/** The runtime half of that brand. */
function assertPreEngagementChat(target: PreEngagementChatTarget): void {
	if (target?.zone !== "pre_engagement_chat" || target.kind !== "profanity") {
		throw new PrivateZoneError("a profanity request without a pre-engagement target");
	}
}
// #endregion

// #region Answers
/** The `fetch` the client uses; a test passes a stub. */
export type SightengineFetch = (input: string, init: RequestInit) => Promise<Response>;

/** What one call answered. */
export type SightengineAnswer<T> =
	/** Sightengine's scores. */
	| { kind: "scores"; body: T }
	/** Sightengine refused the input itself (too small, not an image, text too long): not retryable. */
	| { kind: "refused" }
	/** Nothing usable came back: no answer, a timeout, a server or credentials error, a changed body. */
	| { kind: "unavailable" };

/** Sightengine's error types that mean the input, not the service, was refused. */
const INPUT_ERRORS = new Set(["media_error"]);

async function post<T>(
	route: "check.json" | "text/check.json",
	form: FormData,
	schema: { safeParse(input: unknown): { success: true; data: T } | { success: false } },
	timeoutMs: number,
	fetcher: SightengineFetch,
): Promise<SightengineAnswer<T>> {
	let response: Response;
	try {
		response = await fetcher(`${SIGHTENGINE_ORIGIN}/1.0/${route}`, {
			method: "POST",
			body: form,
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (error) {
		console.error(
			`[sightengine] ${route} got no answer: ${error instanceof Error ? error.name : "error"}`,
		);
		return { kind: "unavailable" };
	}
	const body = await response.json().catch(() => null);
	if (response.status === 200) {
		const parsed = schema.safeParse(body);
		if (parsed.success) return { kind: "scores", body: parsed.data };
	}
	const typed = SightengineErrorSchema.safeParse(body);
	console.error(
		`[sightengine] ${route} answered ${response.status}` +
			(typed.success
				? ` ${typed.data.error.type} ${typed.data.error.code}`
				: response.status === 200
				? " a body that does not match the contract"
				: " (untyped)"),
	);
	if (typed.success && INPUT_ERRORS.has(typed.data.error.type)) return { kind: "refused" };
	return { kind: "unavailable" };
}
// #endregion

// #region Requests
/**
 * Screen one picture bound for a public surface with the violence and hate-symbol models. `image` is
 * the still the node screened (or one sampled frame), never the library original.
 */
export function checkImage(
	target: GlassFrontTarget & { kind: "image" },
	image: Blob,
	config: SightengineConfig,
	fetcher: SightengineFetch = fetch,
): Promise<SightengineAnswer<SightengineImageResponse>> {
	assertGlassFront(target, "image");
	const form = new FormData();
	form.append("media", image, "still.webp");
	form.append("models", SIGHTENGINE_IMAGE_MODELS);
	form.append("api_user", config.apiUser);
	form.append("api_secret", config.apiSecret);
	return post(
		"check.json",
		form,
		SightengineImageResponseSchema,
		SIGHTENGINE_TIMEOUT_MS.image,
		fetcher,
	);
}

/**
 * Screen one piece of public text (at most {@link SIGHTENGINE_TEXT_MAX_CHARS} characters; the caller
 * splits a longer field) with the `general` ML model, in the languages the param names.
 */
export function checkText(
	target: GlassFrontTarget & { kind: "text" },
	text: string,
	languages: readonly string[],
	config: SightengineConfig,
	fetcher: SightengineFetch = fetch,
): Promise<SightengineAnswer<SightengineTextResponse>> {
	assertGlassFront(target, "text");
	if (text.length > SIGHTENGINE_TEXT_MAX_CHARS) {
		throw new RangeError(`checkText takes at most ${SIGHTENGINE_TEXT_MAX_CHARS} characters`);
	}
	const form = new FormData();
	form.append("text", text);
	form.append("lang", languages.join(","));
	form.append("mode", "ml");
	form.append("models", SIGHTENGINE_TEXT_MODELS);
	form.append("api_user", config.apiUser);
	form.append("api_secret", config.apiSecret);
	return post(
		"text/check.json",
		form,
		SightengineTextResponseSchema,
		SIGHTENGINE_TIMEOUT_MS.text,
		fetcher,
	);
}

/**
 * Ask rules mode for the profanity in one pre-engagement message (Decision #683), in
 * {@link SIGHTENGINE_PROFANITY_LANGUAGES}: slang, obfuscation and other languages the word list does not
 * reach. A message over {@link SIGHTENGINE_TEXT_MAX_CHARS} is not sent (the answer is `refused`); the
 * caller masks with the list then.
 */
export function checkProfanity(
	target: PreEngagementChatTarget,
	text: string,
	config: SightengineConfig,
	fetcher: SightengineFetch = fetch,
): Promise<SightengineAnswer<SightengineProfanityResponse>> {
	assertPreEngagementChat(target);
	if (text.length > SIGHTENGINE_TEXT_MAX_CHARS) return Promise.resolve({ kind: "refused" });
	const form = new FormData();
	form.append("text", text);
	form.append("lang", SIGHTENGINE_PROFANITY_LANGUAGES.join(","));
	form.append("mode", "rules");
	form.append("categories", "profanity");
	form.append("api_user", config.apiUser);
	form.append("api_secret", config.apiSecret);
	return post(
		"text/check.json",
		form,
		SightengineProfanityResponseSchema,
		SIGHTENGINE_TIMEOUT_MS.profanity,
		fetcher,
	);
}

/**
 * Split text into parts of at most `max` characters, at whitespace where one falls in the last fifth
 * of a part, so a long article body is screened whole.
 */
export function textParts(text: string, max = SIGHTENGINE_TEXT_MAX_CHARS): string[] {
	const parts: string[] = [];
	let rest = text;
	while (rest.length > max) {
		const window = rest.slice(0, max);
		const space = window.search(/\s\S*$/);
		const cut = space >= Math.floor(max * 0.8) ? space : max;
		parts.push(rest.slice(0, cut));
		rest = rest.slice(cut).replace(/^\s+/, "");
	}
	if (rest.trim().length > 0) parts.push(rest);
	return parts;
}
// #endregion
