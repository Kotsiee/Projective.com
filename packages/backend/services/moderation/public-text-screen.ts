import type { ModerationOverride } from "@projective/types/files";
import {
	type ModerationHostedThresholds,
	PUBLIC_TEXT_SCREEN_UNAVAILABLE,
	type PublicTextRefusalCategory,
	publicTextRefusalMessage,
	type PublicTextSurface,
	SIGHTENGINE_TEXT_CLASSES,
	type SightengineTextClass,
	type SightengineTextResponse,
	TEXT_CLASS_CATEGORY,
} from "@projective/types/ops";
import { type ActingUser, actingUserId } from "../../core/acting-user.ts";
import { serverEnv } from "../../core/env.ts";
import type { ReadActor } from "../read-actor.ts";
import { fail, type FieldErrors, ok, type ServiceResult } from "../ServiceResult.ts";
import {
	checkText,
	glassFrontText,
	readHostedThresholds,
	type SightengineConfig,
	sightengineConfig,
	type SightengineFetch,
	textParts,
} from "./sightengine.ts";

/**
 * public-text-screen — public copy is screened for hate, abuse and threats before it is saved
 * (T&S SN4 step 4; PRODUCT_SPEC §Messaging 1.C; Decision #340, ruling T2 (b), (c); Decision #621 (C)).
 *
 * The write services are the only writers of public copy (#621 (C), Option A′): a headline and a bio,
 * listing, product and article copy, a service card's copy, a project's brief. Each calls
 * {@link screenPublicText} with the plain text of every field it is about to write, before it calls
 * its door as the service role; a client holds no grant that skips it. Sightengine's `general` text
 * model scores each field against `moderation_hosted_thresholds`. A flagged field is refused, never
 * masked: a 422 on the field the form shows. The contact and payment ban stays the database's own
 * floor (`security.tg_refuse_public_pii`, T&S P2a), which runs after this on the same write.
 *
 * Fails closed (EPI §3.2): Sightengine unavailable, or production with `HOSTED_MODERATION_LIVE` off
 * or without usable credentials, refuses the write with a 503 and nothing is saved. Development lets it
 * through after one log line, and `pj.dev.moderation` simulates each verdict there.
 *
 * Nothing here keeps or logs a word of the text: it goes to Sightengine (a sub-processor sent Glass
 * Front material only) and nowhere else, and a refusal carries the field's name and a sentence.
 */

// #region Dependencies
/** Everything the screen reads besides the text; a test supplies each. */
export interface PublicTextScreenDeps {
	/** `DENO_ENV === "development"`: the only environment that may skip or simulate. */
	development?: boolean;
	/** `HOSTED_MODERATION_LIVE`. */
	gate?: boolean;
	/** Sightengine's credentials, `null` when they are not usable. */
	config?: SightengineConfig | null;
	fetch?: SightengineFetch;
	/** `moderation_hosted_thresholds`; `null` when the param is ill-formed. */
	thresholds?: () => Promise<ModerationHostedThresholds | null>;
}

/** What a field's screen found: the categories over threshold, or why there is no verdict. */
type FieldAnswer =
	| { kind: "scored"; categories: PublicTextRefusalCategory[] }
	| { kind: "unavailable" };
// #endregion

// #region Scoring
/**
 * The refusal categories one answer scores at or over their thresholds, or `null` when a threshold
 * names a class the answer does not carry (a changed response: fail closed).
 */
export function textCategories(
	body: SightengineTextResponse,
	thresholds: ModerationHostedThresholds["text"],
): PublicTextRefusalCategory[] | null {
	const found = new Set<PublicTextRefusalCategory>();
	for (const cls of SIGHTENGINE_TEXT_CLASSES) {
		const limit = thresholds[cls as SightengineTextClass];
		if (limit === undefined) continue;
		const value = body.moderation_classes[cls];
		if (typeof value !== "number") return null;
		if (value >= limit) found.add(TEXT_CLASS_CATEGORY[cls]);
	}
	return [...found];
}

async function screenField(
	surface: PublicTextSurface,
	text: string,
	thresholds: ModerationHostedThresholds,
	config: SightengineConfig,
	fetcher: SightengineFetch | undefined,
): Promise<FieldAnswer> {
	const target = glassFrontText(surface);
	const categories = new Set<PublicTextRefusalCategory>();
	for (const part of textParts(text)) {
		const answer = await checkText(target, part, thresholds.textLanguages, config, fetcher);
		// A text Sightengine will not take (its `media_error`) is not screened, so it is not saved.
		if (answer.kind !== "scores") return { kind: "unavailable" };
		const found = textCategories(answer.body, thresholds.text);
		if (!found) {
			console.error(`[public-text-screen] Sightengine's answer lacks a class the thresholds name`);
			return { kind: "unavailable" };
		}
		for (const c of found) categories.add(c);
	}
	return { kind: "scored", categories: [...categories] };
}
// #endregion

// #region The screen
/**
 * Screen the public text a write is about to save. `fields` maps each form field the author edits to
 * its plain text (rich text flattened, `null` or empty for a field the write leaves alone). Resolves
 * `ok({ screened })`, or a 422 naming each flagged field, or a 503 when the screen could not run.
 */
export async function screenPublicText(
	surface: PublicTextSurface,
	fields: Readonly<Record<string, string | null | undefined>>,
	override: ModerationOverride | null | undefined,
	deps: PublicTextScreenDeps = {},
): Promise<ServiceResult<{ screened: boolean }>> {
	const entries = Object.entries(fields)
		.map(([field, text]) => [field, (text ?? "").trim()] as const)
		.filter(([, text]) => text.length > 0);
	// Built before anything else: a surface outside the Glass Front throws, and nothing is sent.
	glassFrontText(surface);
	if (entries.length === 0) return ok({ screened: true });

	const env = deps.development === undefined || deps.gate === undefined ? serverEnv() : null;
	const development = deps.development ?? env?.appEnv === "development";
	const gate = deps.gate ?? env?.hostedModerationLive ?? false;

	const simulated = development ? override ?? null : null;
	if (simulated === "unavailable") return fail(503, { message: PUBLIC_TEXT_SCREEN_UNAVAILABLE });
	// `suggestive` is a picture's mark (Decision #686): text has none, so it reads as clean here.
	if (simulated === "clean" || simulated === "suggestive") return ok({ screened: true });
	if (simulated === "flagged") {
		console.info(`[public-text-screen] pj.dev.moderation=flagged answered for ${surface}`);
		const message = publicTextRefusalMessage(["hate"]);
		return fail(422, { message, errors: { [entries[0][0]]: message } });
	}

	const config = deps.config !== undefined ? deps.config : sightengineConfig();
	if (!gate || !config) {
		const why = gate
			? "SIGHTENGINE_API_USER / SIGHTENGINE_API_SECRET are not usable"
			: "HOSTED_MODERATION_LIVE is off";
		if (development) {
			console.info(`[public-text-screen] saved ${surface} copy unscreened: ${why}`);
			return ok({ screened: false });
		}
		console.error(
			`[public-text-screen] refused ${surface} copy: ${why} in production, so nothing is saved unscreened`,
		);
		return fail(503, { message: PUBLIC_TEXT_SCREEN_UNAVAILABLE });
	}
	const thresholds = await (deps.thresholds ?? readHostedThresholds)();
	if (!thresholds) return fail(503, { message: PUBLIC_TEXT_SCREEN_UNAVAILABLE });

	const answers = await Promise.all(
		entries.map(([, text]) => screenField(surface, text, thresholds, config, deps.fetch)),
	);
	if (answers.some((a) => a.kind === "unavailable")) {
		return fail(503, { message: PUBLIC_TEXT_SCREEN_UNAVAILABLE });
	}
	const errors: FieldErrors = {};
	let first: string | null = null;
	for (const [index, answer] of answers.entries()) {
		if (answer.kind !== "scored" || answer.categories.length === 0) continue;
		const message = publicTextRefusalMessage(answer.categories);
		errors[entries[index][0]] = message;
		first ??= message;
	}
	if (first) {
		console.warn(
			`[public-text-screen] refused ${surface} copy on ${
				Object.keys(errors).join(", ")
			} (Sightengine)`,
		);
		return fail(422, { message: first, errors });
	}
	return ok({ screened: true });
}
// #endregion

// #region Before a public-copy door
/** What {@link clearPublicCopyWrite} reads; a test supplies each. */
export interface PublicCopyWriteDeps {
	screen?: PublicTextScreenDeps;
	acting?: (actor: ReadActor) => Promise<ActingUser>;
}

/** The verified acting user, or the refusal the write answers instead. */
export type PublicCopyClearance =
	| { ok: true; actorId: string }
	| { ok: false; refusal: ServiceResult<never> };

/**
 * Everything a write service does before it calls a public-copy door as `service_role` (T&S SN4;
 * Decisions #621 (C), #650): prove who it acts for from their own token (`core/acting-user.ts`), then
 * screen the text it is about to write. A 401 or 503 when the acting user cannot be proven, the
 * screen's 422 or 503 otherwise.
 */
export async function clearPublicCopyWrite(
	actor: ReadActor,
	surface: PublicTextSurface,
	fields: Readonly<Record<string, string | null | undefined>>,
	deps: PublicCopyWriteDeps = {},
): Promise<PublicCopyClearance> {
	const acting = await (deps.acting ?? actingUserId)(actor);
	if (!acting.ok) {
		return {
			ok: false,
			refusal: fail(acting.status, {
				message: acting.status === 401
					? "Sign in again to save your changes."
					: "We couldn't check your session right now. Try again in a moment.",
			}),
		};
	}
	const screened = await screenPublicText(surface, fields, actor.moderationOverride, deps.screen);
	if (!screened.ok) return { ok: false, refusal: screened as ServiceResult<never> };
	return { ok: true, actorId: acting.userId };
}

/**
 * The text a structured field carries, for the screen: every string leaf of an offer, an intake form
 * or a stage template, one per line. Ids and timestamps are left out; they are not anybody's words.
 */
export function publicStrings(value: unknown): string {
	const out: string[] = [];
	const walk = (v: unknown) => {
		if (typeof v === "string") {
			const s = v.trim();
			if (
				s && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) &&
				!/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(s)
			) out.push(s);
		} else if (Array.isArray(v)) v.forEach(walk);
		else if (v && typeof v === "object") Object.values(v).forEach(walk);
	};
	walk(value);
	return out.join("\n");
}
// #endregion
