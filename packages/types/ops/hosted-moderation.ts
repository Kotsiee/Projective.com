/**
 * @projective/types/ops/hosted-moderation — the hosted classifier's contract: Sightengine, sent Glass
 * Front material only (T&S SN4; EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md §3.4, §3.5
 * rule 2, §6.3; Decision #340, ruling T2 (b), (c) and T2.3; Decision #621 (C)).
 *
 * Nudity stays on the safety node (NudeNet, `files/screening.ts`); Sightengine is never its fallback.
 * Sightengine screens what the node does not: violence and hate symbols in a picture bound for a public
 * surface (`check.json`, the `violence` and `offensive-2.0` models), and hate, abuse and threats in
 * public text (`text/check.json`, ML mode, the `general` model). The wire schemas below copy the parts
 * of Sightengine's responses the app reads and nothing more, so a changed response is a parse failure,
 * which the callers treat as "the classifier did not answer" (fail closed), never as clean.
 *
 * Nothing here carries a byte of a picture or a word of its text: thresholds, labels, scores and the
 * sentences a refusal answers.
 */

import { z } from "zod";
import { PUBLICATION_PURPOSES, type PublicationPurpose } from "../files/screening.ts";

// #region The Glass Front
/**
 * The public text surfaces SN4's step 4 screens (Decision #621 (C) and its flag (a)): a profile's
 * headline and bio, a listing's, a product's and an article's copy, a service card's copy and a
 * project's brief. Nothing outside this list may be sent to a hosted classifier as text.
 */
export const PUBLIC_TEXT_SURFACES = [
	"profile",
	"listing",
	"product",
	"article",
	"service",
	"project_brief",
] as const;
export const PublicTextSurface = z.enum(PUBLIC_TEXT_SURFACES);
export type PublicTextSurface = z.infer<typeof PublicTextSurface>;

/** True when `value` names a Glass Front picture publication (SN3's public purposes). */
export function isPublicationPurpose(value: unknown): value is PublicationPurpose {
	return typeof value === "string" && (PUBLICATION_PURPOSES as readonly string[]).includes(value);
}

/** True when `value` names a public text surface. */
export function isPublicTextSurface(value: unknown): value is PublicTextSurface {
	return typeof value === "string" && (PUBLIC_TEXT_SURFACES as readonly string[]).includes(value);
}
// #endregion

// #region Policy (`security.platform_params`, 00005001)
/** The platform param holding the hosted classifier's thresholds and text languages. */
export const MODERATION_HOSTED_THRESHOLDS_PARAM = "moderation_hosted_thresholds";

/** `violence`'s classes: a fight, a weapon pointed at someone, and a combat sport. */
export const SIGHTENGINE_VIOLENCE_CLASSES = [
	"physical_violence",
	"firearm_threat",
	"combat_sport",
] as const;

/**
 * `offensive-2.0`'s classes. `asian_swastika` is a religious symbol and `middle_finger` a gesture, not
 * hate: both are read, and neither flags unless the param names it.
 */
export const SIGHTENGINE_OFFENSIVE_CLASSES = [
	"nazi",
	"asian_swastika",
	"confederate",
	"supremacist",
	"terrorist",
	"middle_finger",
] as const;

/** The image labels a threshold may name: every class of the two models the app sends. */
export const SIGHTENGINE_IMAGE_LABELS = [
	...SIGHTENGINE_VIOLENCE_CLASSES,
	...SIGHTENGINE_OFFENSIVE_CLASSES,
] as const;
export type SightengineImageLabel = typeof SIGHTENGINE_IMAGE_LABELS[number];

/** The `general` text model's classes. */
export const SIGHTENGINE_TEXT_CLASSES = [
	"sexual",
	"discriminatory",
	"insulting",
	"violent",
	"toxic",
] as const;
export type SightengineTextClass = typeof SIGHTENGINE_TEXT_CLASSES[number];

/** The languages the `general` model scores (Sightengine's text-moderation ML models page). */
export const SIGHTENGINE_TEXT_LANGUAGES = ["en", "fr", "it", "pt", "es", "ru", "tr"] as const;

/**
 * The starting thresholds, also the seeded param. A label left out is ignored: a boxing coach's combat
 * sport, a temple's swastika and a raised finger publish, as does a sexual word in text (the node
 * screens pictures for nudity; public text is screened for hate, abuse and threats, PRODUCT_SPEC
 * §Messaging 1.C).
 */
export const DEFAULT_MODERATION_HOSTED_THRESHOLDS = {
	image: {
		physical_violence: 0.85,
		firearm_threat: 0.85,
		nazi: 0.75,
		confederate: 0.8,
		supremacist: 0.75,
		terrorist: 0.75,
	},
	text: {
		discriminatory: 0.75,
		toxic: 0.85,
		violent: 0.85,
	},
	textLanguages: ["en"],
} as const satisfies ModerationHostedThresholds;

const score = z.number().min(0).max(1);

/** The param's shape: per-label thresholds for pictures and text, and the text languages sent. */
export const ModerationHostedThresholdsSchema = z.object({
	image: z.partialRecord(z.enum(SIGHTENGINE_IMAGE_LABELS), score)
		.refine((map) => Object.keys(map).length > 0, "At least one image threshold."),
	text: z.partialRecord(z.enum(SIGHTENGINE_TEXT_CLASSES), score)
		.refine((map) => Object.keys(map).length > 0, "At least one text threshold."),
	textLanguages: z.array(z.enum(SIGHTENGINE_TEXT_LANGUAGES)).min(1).max(7),
}).strict();
export type ModerationHostedThresholds = z.infer<typeof ModerationHostedThresholdsSchema>;
// #endregion

// #region Sightengine's wire contract
/** Sightengine's `request` block: the id is kept in a log line so a disputed verdict can be traced. */
const SightengineRequestSchema = z.object({
	id: z.string().min(1).max(128),
});

/** `check.json`'s 200 with `models=violence,offensive-2.0`. */
export const SightengineImageResponseSchema = z.object({
	status: z.literal("success"),
	request: SightengineRequestSchema,
	violence: z.object({
		prob: score,
		classes: z.record(z.string().min(1).max(64), score),
	}),
	offensive: z.record(z.string().min(1).max(64), score),
});
export type SightengineImageResponse = z.infer<typeof SightengineImageResponseSchema>;

/** `text/check.json`'s 200 in ML mode with `models=general`. */
export const SightengineTextResponseSchema = z.object({
	status: z.literal("success"),
	request: SightengineRequestSchema,
	moderation_classes: z.object({ available: z.array(z.string()) }).catchall(score),
});
export type SightengineTextResponse = z.infer<typeof SightengineTextResponseSchema>;

/**
 * The languages the send door's profanity check names (Decision #683): Sightengine's rules mode
 * requires `lang` and matches only the languages it is given. These are the ones its rules mode lists
 * that the platform's people write in; a language left out is masked by the word list alone.
 */
export const SIGHTENGINE_PROFANITY_LANGUAGES = [
	"en",
	"fr",
	"de",
	"es",
	"it",
	"pt",
	"nl",
	"pl",
	"ro",
	"tr",
	"ru",
] as const;

/** One profanity match in rules mode: what kind, how strong, the words and where they sit. */
export const SightengineProfanityMatchSchema = z.object({
	type: z.string().min(1).max(64),
	intensity: z.string().min(1).max(32),
	match: z.string().max(10_000),
	start: z.number().int().min(0),
	end: z.number().int().min(0),
});
export type SightengineProfanityMatch = z.infer<typeof SightengineProfanityMatchSchema>;

/** `text/check.json`'s 200 in rules mode with `categories=profanity` (Decision #683). */
export const SightengineProfanityResponseSchema = z.object({
	status: z.literal("success"),
	request: SightengineRequestSchema,
	profanity: z.object({ matches: z.array(SightengineProfanityMatchSchema).max(1000) }),
});
export type SightengineProfanityResponse = z.infer<typeof SightengineProfanityResponseSchema>;

/** Sightengine's error body: rely on `type` and `code`, never on the reworded `message`. */
export const SightengineErrorSchema = z.object({
	status: z.literal("failure"),
	error: z.object({
		type: z.string().min(1).max(64),
		code: z.number().int(),
	}),
});
export type SightengineError = z.infer<typeof SightengineErrorSchema>;

/** The longest text one `text/check.json` call takes; a longer field is screened in parts. */
export const SIGHTENGINE_TEXT_MAX_CHARS = 10_000;
// #endregion

// #region What a person is told
/** What a hosted screen found in public text. */
export type PublicTextRefusalCategory = "hate" | "abuse" | "threats";

/** Each text class's refusal category. `sexual` maps to abuse when a param ever names it. */
export const TEXT_CLASS_CATEGORY: Readonly<
	Record<SightengineTextClass, PublicTextRefusalCategory>
> = {
	discriminatory: "hate",
	toxic: "abuse",
	insulting: "abuse",
	sexual: "abuse",
	violent: "threats",
};

/**
 * The 422 a refused public text answers, on the field the author fixes. Public copy is refused, never
 * masked (the T&S header; Decision #147 §1.B).
 */
export function publicTextRefusalMessage(categories: readonly PublicTextRefusalCategory[]): string {
	const what = [
		categories.includes("hate") ? "hate speech or slurs" : null,
		categories.includes("abuse") ? "abuse" : null,
		categories.includes("threats") ? "threats" : null,
	].filter((w): w is string => w !== null);
	const list = what.length > 1
		? `${what.slice(0, -1).join(", ")} or ${what[what.length - 1]}`
		: what[0] ?? "hate speech, abuse or threats";
	return `Public text can't include ${list}. Reword it and save again.`;
}

/** The 503 a public text write answers when the screen could not run; nothing was saved. */
export const PUBLIC_TEXT_SCREEN_UNAVAILABLE =
	"We couldn't check this text just now, so it hasn't been saved. Try again in a moment.";
// #endregion
