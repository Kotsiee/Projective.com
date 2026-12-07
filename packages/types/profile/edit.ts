import { z } from "zod";
import { CropStateSchema } from "../files/crop.ts";
import { ImagePlaceholderSchema } from "../files/metadata.ts";
import {
	LanguageLevel,
	ProfileKind,
	ProfileOwnerType,
	ProfileSettingsSchema,
	ProfileVisibility,
	SHOWCASE_SLOTS,
} from "./profile.ts";

/**
 * profile.edit — the Zod SSOT for the OWNER's side of a profile: the edit model the
 * `/[handle]/edit` surface is seeded with, the patch it saves, the six-slot showcase grid, and the
 * media-apply request that turns a library asset into the profile photo or a showcase slot.
 *
 * The save patch is validated here for the person (a friendly, field-keyed refusal) and again in
 * the database (`org.save_profile` re-checks every hard limit), because a definer function is the
 * last thing between a crafted request and the row. The limits below and the SQL's must agree; a
 * contract test pins the ones a reader would trip over.
 */

// #region Shared field shapes

/** A four-digit year, as a profile states it ("2019"). Text, like the columns it maps to. */
const Year = z.string().regex(/^\d{4}$/, "Use a four-digit year.");

/**
 * A calendar month, 1 (January) – 12, or nothing: the month beside a ledger row's year ("Mar 2019"),
 * a role's since #692 and a qualification's and a certification's since #695. Optional so a
 * year-only row, and every row written before months existed, round-trips unchanged.
 */
const Month = z.number().int().min(1).max(12).nullable().optional();

/** An https link, or nothing. A `javascript:` or plaintext URL on a public profile is a trap. */
const HttpsUrl = z.string().trim().max(500).regex(/^https:\/\/\S+$/i, "Links must start with https://");

/** A trimmed line of text with a length cap. */
function line(max: number, min = 0) {
	return z.string().trim().min(min).max(max);
}

/**
 * A directory match's id (Decision #694), or nothing. Sent back as the dialog picked it; the database
 * keeps it only while the row's text is still the matched name, so a forged or stale id is dropped,
 * never an error.
 */
const MatchId = z.string().uuid().nullable().optional();

/**
 * READ-ONLY: the matched institution's logo as a URL, for the editor's own rows. The save ignores it;
 * it follows the match.
 */
const LogoUrl = z.string().max(2048).optional();

// #endregion

// #region Ledger entries (Experience section)

/**
 * One role as the owner edits it. Its dates are a year with an optional month on each side
 * ("Mar 2019 – Present", or "2019 – 2023"). Every cross-field refusal is keyed to `endYear`,
 * because the form shows a date's error under its year.
 */
export const ExperienceEditSchema = z.object({
	/** The existing row's id; absent for a new entry. Kept on save so links to a row survive. */
	id: z.string().uuid().optional(),
	orgName: line(120, 1),
	/** The directory organisation `orgName` was picked as (logo only, never a verification). */
	organizationId: MatchId,
	/** The public Projective business `orgName` was picked as; never beside `organizationId`. */
	businessId: MatchId,
	logo: LogoUrl,
	role: line(120, 1),
	startYear: Year,
	/** The month the role began (1–12), or null for a year-only start. */
	startMonth: Month,
	endYear: Year.nullable().optional(),
	/** The month the role ended (1–12); only beside an `endYear`, so never on a current role. */
	endMonth: Month,
	isCurrent: z.boolean(),
	summary: z.string().max(600),
}).refine((e) => !e.isCurrent || !e.endYear, {
	message: "A current role has no end year.",
	path: ["endYear"],
}).refine((e) => !e.endYear || e.endYear >= e.startYear, {
	message: "The end date can't be before the start date.",
	path: ["endYear"],
}).refine((e) => e.endMonth == null || !!e.endYear, {
	message: "Add the year this role ended.",
	path: ["endYear"],
}).refine(
	(e) =>
		e.startMonth == null || e.endMonth == null || e.endYear !== e.startYear ||
		e.endMonth >= e.startMonth,
	{ message: "The end date can't be before the start date.", path: ["endYear"] },
);
export type ExperienceEdit = z.infer<typeof ExperienceEditSchema>;

/**
 * One qualification. Its dates are a year with an optional month on each side, as a role's
 * ("Sep 2018 – Jun 2021", Decision #695); every cross-field refusal sits under `endYear`.
 */
export const EducationEditSchema = z.object({
	id: z.string().uuid().optional(),
	school: line(120, 1),
	/** The directory university `school` was picked as (logo only). */
	universityId: MatchId,
	logo: LogoUrl,
	credential: line(80, 1),
	field: line(120),
	startYear: Year,
	/** The month study began (1–12), or null for a year-only start. */
	startMonth: Month,
	endYear: Year.nullable().optional(),
	/** The month it ended (1–12); only beside an `endYear`. */
	endMonth: Month,
}).refine((e) => !e.endYear || e.endYear >= e.startYear, {
	message: "The end date can't be before the start date.",
	path: ["endYear"],
}).refine((e) => e.endMonth == null || !!e.endYear, {
	message: "Add the year this ended.",
	path: ["endYear"],
}).refine(
	(e) =>
		e.startMonth == null || e.endMonth == null || e.endYear !== e.startYear ||
		e.endMonth >= e.startMonth,
	{ message: "The end date can't be before the start date.", path: ["endYear"] },
);
export type EducationEdit = z.infer<typeof EducationEditSchema>;

export const CertificationEditSchema = z.object({
	id: z.string().uuid().optional(),
	name: line(120, 1),
	issuer: line(120, 1),
	/** The directory issuer `issuer` was picked as (logo only). */
	issuerId: MatchId,
	/** The catalogue certification `name` was picked as; kept only under the matched issuer. */
	catalogId: MatchId,
	logo: LogoUrl,
	issuedYear: Year,
	/** The month it was issued (1–12), or null for a year-only date (Decision #695). */
	issuedMonth: Month,
	expiresYear: Year.nullable().optional(),
	/** The month it lapses (1–12); only beside an `expiresYear`. */
	expiresMonth: Month,
	credentialUrl: HttpsUrl.nullable().optional(),
	/** The issuer's credential ID ("ABC-123"), shown on the public row. */
	credentialId: z.string().trim().max(120, "Keep the credential ID to 120 characters.").nullable()
		.optional(),
	/**
	 * The certificate itself: one of the owner's own finished uploads (`files.items`), private to the
	 * owner — proof they keep with the row, never shown to a visitor (Decision #694 (D)).
	 */
	proofFileId: z.string().uuid().nullable().optional(),
	/** READ-ONLY: the attached certificate's name and type, for the owner's editor. */
	proof: z.object({
		id: z.string().uuid(),
		name: z.string(),
		mimeType: z.string(),
	}).optional(),
	/**
	 * READ-ONLY here: a platform claim the owner cannot make. Carried so the editor can show it;
	 * the save ignores it and the database keeps it only while name + issuer are unchanged.
	 */
	verified: z.boolean().optional(),
}).refine((c) => !c.expiresYear || c.expiresYear >= c.issuedYear, {
	message: "It can't expire before it was issued.",
	path: ["expiresYear"],
}).refine((c) => c.expiresMonth == null || !!c.expiresYear, {
	message: "Add the year it expires.",
	path: ["expiresYear"],
}).refine(
	(c) =>
		c.issuedMonth == null || c.expiresMonth == null || c.expiresYear !== c.issuedYear ||
		c.expiresMonth >= c.issuedMonth,
	{ message: "It can't expire before it was issued.", path: ["expiresYear"] },
);
export type CertificationEdit = z.infer<typeof CertificationEditSchema>;

export const LanguageEditSchema = z.object({
	code: z.string().regex(/^[A-Za-z]{2,3}$/, "Choose a language."),
	level: LanguageLevel,
});
export type LanguageEdit = z.infer<typeof LanguageEditSchema>;

// #endregion

// #region The save patch

/** The caps a profile's lists are held to — mirrored by `org.save_profile`. */
export const PROFILE_LIMITS = {
	headline: 160,
	story: 4000,
	languages: 12,
	skills: 15,
	experience: 30,
	education: 20,
	certifications: 20,
} as const;

/**
 * What one save sends. Every key is optional — only the sections that changed travel — and a list
 * REPLACES the whole list. `.strict()` so a key this schema does not name (a `ratingAverage`, an
 * `isFreelancer`) is refused rather than silently dropped: a request that tries to set one is not
 * one the editor sent.
 */
export const ProfileSavePatchSchema = z.object({
	firstName: line(60, 1).optional(),
	lastName: line(60).optional(),
	/** A team / business / enterprise name (an individual's name is first + last). */
	name: line(80, 1).optional(),
	headline: line(PROFILE_LIMITS.headline).optional(),
	story: z.string().max(PROFILE_LIMITS.story).optional(),
	city: line(80).optional(),
	country: line(80).optional(),
	timezone: z.string().max(60).optional(),
	visibility: ProfileVisibility.optional(),
	languages: z.array(LanguageEditSchema).max(PROFILE_LIMITS.languages).optional(),
	skills: z.array(line(40, 1)).max(PROFILE_LIMITS.skills).optional(),
	experience: z.array(ExperienceEditSchema).max(PROFILE_LIMITS.experience).optional(),
	education: z.array(EducationEditSchema).max(PROFILE_LIMITS.education).optional(),
	certifications: z.array(CertificationEditSchema).max(PROFILE_LIMITS.certifications).optional(),
	settings: ProfileSettingsSchema.partial().optional(),
}).strict();
export type ProfileSavePatch = z.infer<typeof ProfileSavePatchSchema>;

// #endregion

// #region The showcase grid

/** A slot position, 1–6. Slot 1 is the primary still. */
export const ShowcasePosition = z.number().int().min(1).max(SHOWCASE_SLOTS);

/** One filled slot as the editor draws it. */
export const ShowcaseSlotSchema = z.object({
	position: ShowcasePosition,
	/** The showcase RENDITION's asset id — what a save refers to. */
	fileId: z.string(),
	kind: z.enum(["image", "video"]),
	/** A tile-sized still: the image itself, or a video's poster. */
	thumb: z.string(),
	/** The playable/viewable source (the video itself, or the image at hero size). */
	src: z.string(),
	alt: z.string().max(200),
	placeholder: ImagePlaceholderSchema.optional(),
});
export type ShowcaseSlot = z.infer<typeof ShowcaseSlotSchema>;

/**
 * Save the whole grid. Positions must be unique, and a video can never occupy slot 1 — that slot is
 * the thumbnail every card of this profile leads with. (`kind` is re-derived server-side from the
 * stored file; the refinement here is the friendly early answer.)
 */
export const SaveShowcaseSchema = z.object({
	slots: z.array(z.object({
		position: ShowcasePosition,
		fileId: z.string().uuid(),
		alt: z.string().max(200).default(""),
	})).max(SHOWCASE_SLOTS),
}).refine((v) => new Set(v.slots.map((s) => s.position)).size === v.slots.length, {
	message: "Each slot can hold one item.",
	path: ["slots"],
});
export type SaveShowcase = z.infer<typeof SaveShowcaseSchema>;

// #endregion

// #region Applying media (library asset → avatar / showcase slot)

/**
 * Turn a library asset into the profile photo or one showcase slot. The server re-reads the asset
 * under the caller's session (it must be theirs to read), decodes it, clamps `crop` against the
 * pixels it actually decoded, and writes a public rendition — a still is cropped to the surface's
 * aspect (1:1 avatar, 16:10 showcase); a video (showcase slots 2–6 only) is published as uploaded
 * with its poster still. `crop` is ignored for a video.
 */
export const ApplyMediaSchema = z.object({
	target: z.enum(["avatar", "showcase"]),
	/** Required for `showcase`. */
	position: ShowcasePosition.optional(),
	/** The LIBRARY asset to cut the rendition from. */
	sourceAssetId: z.string().uuid(),
	crop: CropStateSchema.optional(),
	alt: z.string().max(200).optional(),
}).refine((v) => v.target === "avatar" || v.position !== undefined, {
	message: "Choose a showcase slot.",
	path: ["position"],
});
export type ApplyMedia = z.infer<typeof ApplyMediaSchema>;

// #endregion

// #region Portfolio pieces

/** The caps a freelancer's portfolio is held to — mirrored by `org.save_portfolio_piece`. */
export const PORTFOLIO_LIMITS = {
	pieces: 60,
	title: 120,
	client: 120,
	category: 60,
	description: 2000,
	/** Items per piece (Decision #688) — `org.portfolio_media.position` is 1–5. */
	items: 5,
	/** An item's caption — `org.portfolio_media.caption`. */
	caption: 200,
	/**
	 * The largest glTF model a piece takes, in MB: every visitor's grid downloads it to turn it, so it
	 * is held well under the showcase bucket's 50 MiB object ceiling.
	 */
	modelMb: 25,
	/** The most embedded textures a model may carry — each is screened as a picture of its own. */
	modelTextures: 16,
} as const;

/**
 * The disciplines the piece editor suggests for its Category (Decision #688). A suggestion, not a
 * vocabulary: the owner may type any category of their own, and the store keeps free text.
 */
export const PORTFOLIO_CATEGORIES = [
	"Product Design",
	"UX Research",
	"UI Design",
	"Brand Identity",
	"Illustration",
	"Graphic Design",
	"Motion Graphics",
	"3D & Motion",
	"3D Modelling",
	"Game Art",
	"Photography",
	"Video Production",
	"Animation",
	"Architecture",
	"Interior Design",
	"Industrial Design",
	"Fashion Design",
	"Sound Design",
	"Music Production",
	"Copywriting",
	"Content Strategy",
	"Full-Stack Engineering",
	"Frontend Engineering",
	"Mobile Apps",
	"Data & Analytics",
	"AI & Machine Learning",
	"Marketing",
] as const;

/**
 * A new cover for a piece: one of the owner's LIBRARY assets, cut into a public 16:10 showcase
 * rendition server-side with this crop (the same cut the profile showcase makes). Since Decision #688
 * a cover is an optional override of the tile — the first item is the tile otherwise.
 */
export const PortfolioCoverSchema = z.object({
	sourceAssetId: z.string().uuid(),
	crop: CropStateSchema.optional(),
});
export type PortfolioCover = z.infer<typeof PortfolioCoverSchema>;

const itemCaption = z.string().trim().max(PORTFOLIO_LIMITS.caption).optional();

/**
 * One item of a piece as the editor sends it (Decision #688). A KEPT item names the stored file the
 * owner's read handed it (`fileId`); a NEW one names one of the owner's library assets
 * (`sourceAssetId`), which the server cuts into a public rendition — a still through the crop, a
 * video remuxed, a glTF model checked and its textures screened. The kind is the server's to decide
 * from the asset, never the editor's to claim.
 */
export const PortfolioMediaInputSchema = z.union([
	z.object({ fileId: z.string().uuid(), caption: itemCaption }).strict(),
	z.object({
		sourceAssetId: z.string().uuid(),
		crop: CropStateSchema.optional(),
		caption: itemCaption,
	}).strict(),
]);
export type PortfolioMediaInput = z.infer<typeof PortfolioMediaInputSchema>;

/**
 * Create or edit one portfolio piece ("Selected work"). No `id` is a new piece, which needs `media`
 * (one to five items); an edit without `media` keeps its items and with it replaces the list. `cover`
 * sets the still that overrides the tile, `null` clears it, absent keeps it. An empty client or
 * category is stored as none. `.strict()` so a key the editor never sends (a `sortOrder`, an
 * `archivedAt`) is refused.
 */
export const SavePortfolioPieceSchema = z.object({
	id: z.string().uuid().optional(),
	title: line(PORTFOLIO_LIMITS.title, 1),
	client: line(PORTFOLIO_LIMITS.client).nullable().optional(),
	category: line(PORTFOLIO_LIMITS.category).nullable().optional(),
	description: z.string().max(PORTFOLIO_LIMITS.description).default(""),
	isPublic: z.boolean(),
	media: z.array(PortfolioMediaInputSchema).min(1, "Add a picture, a video or a 3D model.").max(
		PORTFOLIO_LIMITS.items,
		`A piece holds up to ${PORTFOLIO_LIMITS.items} items.`,
	).optional(),
	cover: PortfolioCoverSchema.nullable().optional(),
}).strict().refine((p) => p.id !== undefined || p.media !== undefined, {
	message: "Add a picture, a video or a 3D model.",
	path: ["media"],
});
export type SavePortfolioPiece = z.infer<typeof SavePortfolioPieceSchema>;

/** Archive one piece: it leaves the profile, and nothing is hard-deleted. */
export const ArchivePortfolioPieceSchema = z.object({ id: z.string().uuid() }).strict();
export type ArchivePortfolioPiece = z.infer<typeof ArchivePortfolioPieceSchema>;

// #endregion

// #region The edit model

/**
 * Everything `/[handle]/edit` is seeded with — the owner's current values in the shape the editor
 * edits, not the display projection. Built server-side from the same RPCs the public read uses
 * (the owner sees their own private data through them).
 */
export const ProfileEditModelSchema = z.object({
	handle: z.string(),
	kind: ProfileKind,
	ownerType: ProfileOwnerType,
	/** Individual only. */
	firstName: z.string(),
	lastName: z.string(),
	/** Team / business / enterprise only. */
	name: z.string(),
	headline: z.string(),
	story: z.string(),
	city: z.string(),
	country: z.string(),
	timezone: z.string(),
	visibility: ProfileVisibility,
	languages: z.array(LanguageEditSchema),
	skills: z.array(z.string()),
	experience: z.array(ExperienceEditSchema),
	education: z.array(EducationEditSchema),
	certifications: z.array(CertificationEditSchema),
	settings: ProfileSettingsSchema,
	avatar: z.object({ url: z.string(), placeholder: ImagePlaceholderSchema.optional() }).nullable(),
	showcase: z.array(ShowcaseSlotSchema),
	/** Which sections this kind can edit (a team has no Experience ledger, a business no skills). */
	sections: z.object({
		identity: z.boolean(),
		about: z.boolean(),
		languages: z.boolean(),
		skills: z.boolean(),
		experience: z.boolean(),
		location: z.boolean(),
		visibility: z.boolean(),
	}),
});
export type ProfileEditModel = z.infer<typeof ProfileEditModelSchema>;

// #endregion
