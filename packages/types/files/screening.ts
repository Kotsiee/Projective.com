import { z } from "zod";

/**
 * files.screening — the publication gate's wire contract, its verdict record and its dev axis
 * (T&S SN3; EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md §6.3; Decisions #148, #340 rulings
 * T2, T3 (a) and T3 (b), #345 (e), #621 (B)).
 *
 * Every picture bound for a public surface is screened on the safety node (`Projective-Safety`,
 * Decision #345) before a byte of it is written: NudeNet 320n for exposed nudity and Tesseract OCR for
 * contact details, `POST /screen/image` for a still and `POST /screen/video` for an animation. The
 * node's routes and bodies are its `contract/openapi.yaml` (`MediaVerdict`); the schemas below copy it
 * and nothing more, so a contract change shows up as a parse failure, which the app treats as "the
 * node did not answer" (fail closed), never as a verdict.
 */

// #region Purposes
/**
 * What the node is told a screen is for: the contract's closed `purpose` list. `message` is an
 * attachment on a message the pre-hire or minor screen covers (`message-screening.ts`), the one
 * private-zone screen.
 */
export const SCREEN_NODE_PURPOSES = [
	"avatar",
	"showcase",
	"catalogue",
	"public_asset",
	"message",
] as const;
export const ScreenNodePurpose = z.enum(SCREEN_NODE_PURPOSES);
export type ScreenNodePurpose = z.infer<typeof ScreenNodePurpose>;

/**
 * The public surface a picture is being published to, as `files.publication_screenings.purpose`
 * records it. `group_photo` is a private group's photo in the public `avatars` bucket (ruling T3 (b));
 * `public_copy` is the copy a library picture made Public is served as (ruling T3 (a)).
 */
export const PUBLICATION_PURPOSES = [
	"avatar",
	"showcase",
	"catalogue",
	"group_photo",
	"public_copy",
] as const;
export const PublicationPurpose = z.enum(PUBLICATION_PURPOSES);
export type PublicationPurpose = z.infer<typeof PublicationPurpose>;

/**
 * The node purpose each publication is screened under. The contract names four; a group photo is a
 * picture of who someone is, as an avatar is, and a Public library copy is a public asset.
 */
export const NODE_PURPOSE: Readonly<Record<PublicationPurpose, ScreenNodePurpose>> = {
	avatar: "avatar",
	showcase: "showcase",
	catalogue: "catalogue",
	group_photo: "avatar",
	public_copy: "public_asset",
};
// #endregion

// #region The node's contract
/** One NudeNet label at or over its threshold, on one frame (contract `MediaVerdict.scores`). */
export const ScreenLabelSchema = z.object({
	label: z.string().min(1).max(64),
	score: z.number().min(0).max(1),
	frame: z.number().int().min(0),
});
export type ScreenLabel = z.infer<typeof ScreenLabelSchema>;

/** One OCR contact entity at or over its threshold, on one frame: its type and score, never text. */
export const ScreenEntitySchema = z.object({
	entity_type: z.string().min(1).max(64),
	score: z.number().min(0).max(1),
	frame: z.number().int().min(0),
});
export type ScreenEntity = z.infer<typeof ScreenEntitySchema>;

/** The most frames the node samples from an animation or a video (ruling T2: at most 30). */
export const SCREEN_MAX_FRAMES = 30;

/** The node's `scores`: how many frames it screened, and what it found on them. */
export const ScreenScoresSchema = z.object({
	/** 1 for a still; at most 30 for an animation, its first and last always (ruling T2). */
	frames: z.number().int().min(1),
	categories: z.array(ScreenLabelSchema),
	text_entities: z.array(ScreenEntitySchema),
});
export type ScreenScores = z.infer<typeof ScreenScoresSchema>;

/** Every component that produced a verdict, kept so a disputed refusal can be audited. */
export const ScreenModelVersionsSchema = z.object({
	nudenet: z.string().min(1),
	tesseract: z.string().min(1),
	ffmpeg: z.string().min(1),
});
export type ScreenModelVersions = z.infer<typeof ScreenModelVersionsSchema>;

/**
 * `POST /screen/image` and `POST /screen/video`'s 200 body (contract `MediaVerdict`). `ocr_text` is
 * the text Tesseract read on each frame, returned for the app's Tier 1 check: it is read once, in
 * memory, and never logged, stored or returned (the T&S header's "no payload is kept").
 */
export const MediaVerdictSchema = z.object({
	verdict: z.enum(["clean", "flagged"]),
	scores: ScreenScoresSchema,
	ocr_text: z.array(z.string()),
	model: z.literal("nudenet+ocr"),
	version: ScreenModelVersionsSchema,
	ms: z.number().int().min(0),
	/**
	 * `POST /screen/video` with `return_frames=webp` only (contract 0.2.0): the frames the node sampled
	 * and screened, in order, each a base64 WebP within 1280 px. The app sends exactly these to the
	 * hosted classifier (T&S SN4, "SN3's frame set") and drops them; they are never stored or logged.
	 */
	frames: z.array(z.string().min(1).max(8_000_000)).max(SCREEN_MAX_FRAMES).optional(),
});
export type MediaVerdict = z.infer<typeof MediaVerdictSchema>;

/** The `return_frames` value that asks `/screen/video` to hand back its sampled frames as WebP. */
export const SCREEN_RETURN_FRAMES = "webp";
// #endregion

// #region Policy (EPI §6.3; Decision #345 (e))
/** The platform param holding the thresholds the app sends with every screen (`00005001`). */
export const MODERATION_IMAGE_THRESHOLDS_PARAM = "moderation_image_thresholds";

/** NudeNet's exposed labels: each one at or over its threshold is a `flagged` verdict. */
export const NUDENET_EXPOSED_LABELS = [
	"FEMALE_GENITALIA_EXPOSED",
	"MALE_GENITALIA_EXPOSED",
	"ANUS_EXPOSED",
	"FEMALE_BREAST_EXPOSED",
	"BUTTOCKS_EXPOSED",
] as const;

/** Presidio's contact entities the node scores OCR text for (the public-copy contact ban, #147 §1.B). */
export const OCR_CONTACT_ENTITIES = [
	"EMAIL_ADDRESS",
	"PHONE_NUMBER",
	"URL",
	"CREDIT_CARD",
	"IBAN_CODE",
] as const;

/**
 * EPI §6.3's starting thresholds, the seeded `moderation_image_thresholds` and the node's own env
 * defaults. A label left out is ignored, so covered and face labels never flag. `PJ_PAYMENT_HANDLE`
 * joins once the app sends its recognisers with each request (T&S SN6; Decision #345 (d)): the node
 * refuses a threshold for an entity no recogniser in the same request supplies.
 */
export const DEFAULT_MODERATION_IMAGE_THRESHOLDS: Readonly<Record<string, number>> = {
	FEMALE_GENITALIA_EXPOSED: 0.45,
	MALE_GENITALIA_EXPOSED: 0.45,
	ANUS_EXPOSED: 0.45,
	FEMALE_BREAST_EXPOSED: 0.60,
	BUTTOCKS_EXPOSED: 0.60,
	EMAIL_ADDRESS: 0.60,
	PHONE_NUMBER: 0.60,
	URL: 0.60,
	CREDIT_CARD: 0.60,
	IBAN_CODE: 0.60,
};

/**
 * The suggestive tier: NudeNet's covered labels and the score at which each marks a picture as
 * suggestive (lingerie, swimwear, sheer or tight cover). One table serves both zones (Decision #684,
 * #686): a message screen refuses a first contact or a send a minor would see; the publication gate
 * refuses nothing for it, it MARKS the picture so no viewer under 18 is shown it. They are never added
 * to `moderation_image_thresholds`, which refuses at publication (a covered label there would refuse
 * a swimwear listing). Set against the local node (2026-12-03): the lingerie test image scores 0.71
 * on a covered breast and 0.69 on covered genitalia; fifteen portraits, products and banners score
 * under 0.15 on every covered label. Belly, armpit and feet labels are left out, so a crop top or a
 * beach photo is never suggestive on its own.
 */
export const SUGGESTIVE_IMAGE_THRESHOLDS: Readonly<Record<string, number>> = {
	FEMALE_GENITALIA_COVERED: 0.45,
	ANUS_COVERED: 0.45,
	FEMALE_BREAST_COVERED: 0.60,
	BUTTOCKS_COVERED: 0.60,
};

/** Whether a NudeNet label belongs to the suggestive tier ({@link SUGGESTIVE_IMAGE_THRESHOLDS}). */
export function isSuggestiveLabel(label: string): boolean {
	return Object.hasOwn(SUGGESTIVE_IMAGE_THRESHOLDS, label);
}

/**
 * The param's shape: label or entity names (upper snake case) to numbers from 0 to 1, at least one.
 * The node refuses an unknown name with a 400, so a typo in the param fails every screen closed.
 */
export const ModerationImageThresholdsSchema = z.record(
	z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/),
	z.number().min(0).max(1),
).refine((map) => Object.keys(map).length > 0, "At least one threshold.");
export type ModerationImageThresholds = z.infer<typeof ModerationImageThresholdsSchema>;

/** The longest edge of the still the node screens: the decoded original, fit within it (EPI §6.3). */
export const SCREEN_STILL_MAX_EDGE = 1280;
/** The WebP quality the screened still is encoded at: high enough for OCR to read small type. */
export const SCREEN_STILL_QUALITY = 90;
/** The longest edge of the copy a Public library picture is served as (ruling T3 (a)). */
export const PUBLIC_COPY_MAX_EDGE = 2560;
// #endregion

// #region What a person is told
/**
 * Why a picture was kept off a public surface: the node's NudeNet and OCR (`nudity`,
 * `contact_details`, T&S SN3), the hosted classifier's violence and hate-symbol models (`violence`,
 * `hate_symbols`, T&S SN4), and `suggestive`, which refuses only a publisher under 18 (Decision
 * #686): anyone else's suggestive picture publishes, marked, and is withheld from viewers under 18.
 */
export const PUBLICATION_REFUSAL_CATEGORIES = [
	"nudity",
	"contact_details",
	"violence",
	"hate_symbols",
	"suggestive",
] as const;
export type PublicationRefusalCategory = typeof PUBLICATION_REFUSAL_CATEGORIES[number];

/** How each category reads in a refusal, in {@link PUBLICATION_REFUSAL_CATEGORIES}' order. */
const REFUSAL_PHRASES: Readonly<Record<PublicationRefusalCategory, string>> = {
	nudity: "nudity",
	contact_details: "contact details",
	violence: "violence",
	hate_symbols: "a hate symbol",
	suggestive: "suggestive content",
};

/**
 * What a refusal names: one category alone, or several joined ("nudity and violence"). Contact details
 * alone say what counts, since that is the one a person may not recognise in their own picture. The
 * notice `files.record_publication_screening` sends words it the same way (00001160).
 */
export function publicationRefusalWhat(categories: readonly PublicationRefusalCategory[]): string {
	const found = PUBLICATION_REFUSAL_CATEGORIES.filter((c) => categories.includes(c));
	if (found.length === 0 || (found.length === 1 && found[0] === "contact_details")) {
		return "contact details (an email, phone number, link or payment detail)";
	}
	const phrases = found.map((c) => REFUSAL_PHRASES[c]);
	return phrases.length === 1
		? phrases[0]
		: `${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}`;
}

/**
 * The 422 a refused publication answers, naming what was found and that nothing was lost: the
 * library original stays uploaded and private (EPI §6.3, "flagged").
 */
export function publicationRefusalMessage(
	categories: readonly PublicationRefusalCategory[],
): string {
	return `This picture can't be shown publicly: it appears to contain ${
		publicationRefusalWhat(categories)
	}. It's still in your library, private.`;
}

/** The 503 a publication answers when the screen could not run; nothing was published. */
export const PUBLICATION_SCREEN_UNAVAILABLE =
	"We couldn't check this picture just now, so it hasn't been published. Try again in a moment.";

/** The 422 a library file that is not a picture gets when it is made Public (#621 (B), Option A). */
export const ONLY_PICTURES_PUBLIC =
	"Only pictures can be made public. Share other files by link or with specific people.";
// #endregion

// #region The verdict record (`files.publication_screenings`)
/**
 * The row's `scores`: the node's own `scores`, plus the Tier 1 categories the app found in the OCR
 * text (`tier1`, PII category names only). No text is ever kept.
 */
export const PublicationScoresSchema = ScreenScoresSchema.extend({
	tier1: z.array(z.string().min(1).max(64)).max(16).optional(),
	/**
	 * The suggestive tier's covered labels the node scored at or over {@link
	 * SUGGESTIVE_IMAGE_THRESHOLDS} (Decision #686). Kept apart from `categories`, which lists only what
	 * refuses: a covered label marks the picture, it does not refuse it.
	 */
	covered: z.array(ScreenLabelSchema).max(SCREEN_MAX_FRAMES * 4).optional(),
});
export type PublicationScores = z.infer<typeof PublicationScoresSchema>;

/** One kept verdict: every screen the node answers is recorded, clean or flagged. */
export const PublicationScreeningSchema = z.object({
	id: z.string().uuid(),
	/** The library file that was screened; `null` only after an administrative purge. */
	itemId: z.string().uuid().nullable(),
	purpose: PublicationPurpose,
	verdict: z.enum(["clean", "flagged"]),
	/**
	 * The suggestive mark (Decision #686): the node scored a covered label at or over its threshold.
	 * A marked picture still publishes; `files.fn_is_suggestive` reads the mark, and every public read
	 * withholds the picture (and everything cut from it) from a viewer under 18.
	 */
	suggestive: z.boolean(),
	scores: PublicationScoresSchema,
	/** The node's `version` (`{simulated: "pj.dev.moderation"}` for a development simulation). */
	modelVersions: z.record(z.string().min(1).max(32), z.string().max(128)),
	decidedAt: z.string(),
	/** Who asked to publish it; `null` after erasure. */
	actorUserId: z.string().uuid().nullable(),
});
export type PublicationScreening = z.infer<typeof PublicationScreeningSchema>;
// #endregion

// #region The Dev Context Switcher's moderation axis
/**
 * `pj.dev.moderation` (EPI §3.6): the publication gate's verdict without the node. `clean` and
 * `flagged` answer as the node would (a `flagged` simulation is nudity); `suggestive` answers clean
 * with a covered label at 0.71, so a publication is marked (Decision #686) and a message screen
 * applies its suggestive tier (#684); `unavailable` answers as a node that is down. Absent (`auto`) =
 * the environment decides. Honoured under `DENO_ENV=development` only.
 */
export type ModerationOverride = "clean" | "flagged" | "suggestive" | "unavailable";

/** The cookie that carries {@link ModerationOverride}. */
export const MODERATION_OVERRIDE_COOKIE = "pj.dev.moderation";

/** Read the override from a cookie value; anything unrecognised means "no override". */
export function parseModerationOverride(raw: string | null | undefined): ModerationOverride | null {
	const value = raw?.trim();
	return value === "clean" || value === "flagged" || value === "suggestive" ||
			value === "unavailable"
		? value
		: null;
}
// #endregion
