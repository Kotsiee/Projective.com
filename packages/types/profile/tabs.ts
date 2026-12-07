import { z } from "zod";
import {
	ArticleItemSchema,
	DualRatingSchema,
	ProjectItemSchema,
	ServiceItemSchema,
} from "../explore/items.ts";
import { ImagePlaceholderSchema } from "../files/metadata.ts";
import { ReviewReplySchema, ReviewViewerSchema } from "../reviews/mod.ts";

/**
 * profile.tabs — the Zod SSOT for the consolidated profile tab system.
 *
 * The profile carries FOUR sections (root CLAUDE.md §8 Decision #96): **Work** (the index — client
 * proof, services, completed projects, the portfolio masonry, and the roster of a multi-member
 * entity) · **Experience** (career history, education, verified certifications) · **Reviews** ·
 * **Posts** (published articles). The eleven legacy tabs (services · products · projects · portfolio ·
 * education · teams · businesses · articles · members · departments · about) are RETIRED as routes and
 * 308 into their consolidated section via {@link LEGACY_TAB_TARGET}, so a bookmark never dies.
 *
 * Item collections still REUSE the discovery item SSOT (`@projective/types/explore`) so a profile
 * section renders through the SAME explore cards as `/explore` — the profile is another read
 * projection, not a parallel corpus. The masonry tile and the certification row are the two shapes
 * the discovery corpus has no analogue for, so they are owned here.
 */

// #region Tab vocabulary
/**
 * The four profile sections. `work` is the index (`/[handle]`); the rest map 1:1 to a
 * `/[handle]/<tab>` sub-route. Which of the four a kind shows is decided by the app's entity matrix
 * (`tabsFor`) — the vocabulary itself is closed.
 */
export const ProfileTab = z.enum(["work", "experience", "reviews", "posts"]);
export type ProfileTab = z.infer<typeof ProfileTab>;

/**
 * Every retired tab segment that used to be a `/[handle]/<segment>` route. Kept ONLY so the dynamic
 * `[tab]` route can recognise an old address and redirect it (308) rather than answer "section not
 * found" to a link that worked last week. Never rendered, never accepted by the API.
 */
export const LegacyProfileTab = z.enum([
	"about",
	"services",
	"products",
	"projects",
	"portfolio",
	"education",
	"teams",
	"businesses",
	"articles",
	"members",
	"departments",
]);
export type LegacyProfileTab = z.infer<typeof LegacyProfileTab>;

/**
 * Where each retired segment lands. Anything that was WORK a visitor could buy, browse or hire
 * against folds into the Work index; the two learning-history tabs fold into Experience; articles
 * become Posts. The multi-member rosters (members · departments · teams · businesses) also land on
 * Work, which is where the roster now renders for a team / business / enterprise.
 */
export const LEGACY_TAB_TARGET: Record<LegacyProfileTab, ProfileTab> = {
	about: "work",
	services: "work",
	products: "work",
	projects: "work",
	portfolio: "work",
	education: "experience",
	teams: "work",
	businesses: "work",
	articles: "posts",
	members: "work",
	departments: "work",
};
// #endregion

// #region Structured (non-item) tab entries
/** An education entry (individuals only). */
export const EducationEntrySchema = z.object({
	id: z.string(),
	school: z.string(),
	credential: z.string(),
	field: z.string(),
	/** The start year ("2018"). */
	start: z.string(),
	/** The start month, 1–12, when the owner gave one ("Sep 2018", Decision #695). */
	startMonth: z.number().int().min(1).max(12).optional(),
	end: z.string().optional(),
	/** The end month, 1–12, beside `end`. */
	endMonth: z.number().int().min(1).max(12).optional(),
	logo: z.string().optional(),
});
export type EducationEntry = z.infer<typeof EducationEntrySchema>;

/** A work-experience entry (individuals only). */
export const ExperienceEntrySchema = z.object({
	id: z.string(),
	org: z.string(),
	role: z.string(),
	/** The start year ("2019"). */
	start: z.string(),
	/** The start month, 1–12, when the owner gave one ("Mar 2019"); absent for a year-only start. */
	startMonth: z.number().int().min(1).max(12).optional(),
	end: z.string().optional(),
	/** The end month, 1–12, beside `end`; absent for a year-only or current role. */
	endMonth: z.number().int().min(1).max(12).optional(),
	/** Currently active (renders "Present"). */
	current: z.boolean().optional(),
	summary: z.string(),
	logo: z.string().optional(),
});
export type ExperienceEntry = z.infer<typeof ExperienceEntrySchema>;

/**
 * A professional certification (Experience section). `verified` is a PLATFORM claim — the credential
 * was checked against its issuer — and is the only reason the row may carry the trust crest; an
 * unverified row renders the same text with no mark, never a "pending" chip (§B.11: a status is a
 * state that can change, and an unverified certificate is simply a certificate).
 */
export const CertificationEntrySchema = z.object({
	id: z.string(),
	name: z.string(),
	issuer: z.string(),
	/** Year (or ISO date) the credential was issued. */
	issued: z.string(),
	/** The issue month, 1–12, when the owner gave one ("Mar 2022", Decision #695). */
	issuedMonth: z.number().int().min(1).max(12).optional(),
	/** Year the credential lapses, when it does. */
	expires: z.string().optional(),
	/** The expiry month, 1–12, beside `expires`. */
	expiresMonth: z.number().int().min(1).max(12).optional(),
	verified: z.boolean(),
	logo: z.string().optional(),
	/** Public verification URL at the issuer, when one exists. */
	credentialUrl: z.string().optional(),
	/** The issuer's credential ID, when the owner gave one (Decision #694). */
	credentialId: z.string().optional(),
});
export type CertificationEntry = z.infer<typeof CertificationEntrySchema>;

/** A member of a team / business / enterprise (Work roster), links to their own `/@handle`. */
export const MemberEntrySchema = z.object({
	handle: z.string(),
	name: z.string(),
	avatar: z.string(),
	/** Their role in the entity (e.g. "Founder", "Design lead"). */
	role: z.string(),
	/** Entity kind of the member (drives which reputation applies). */
	kind: z.enum(["user", "freelancer"]),
	/**
	 * ISO join date — a team or business roster row's "since" (BP1, Decision #244; Teams P1); absent
	 * for an enterprise.
	 */
	since: z.string().max(40).optional(),
	/**
	 * The member's top two skills, by label — a team roster row's trailing facts (Teams P1), rendered
	 * as MetaLine text, never chips (§B.11). Absent for the other kinds.
	 */
	skills: z.array(z.string().max(80)).max(2).optional(),
	/**
	 * Department ids this member belongs to (Enterprise only). A member may sit in MORE than one
	 * department — the grouped roster renders their row under every listed department. Empty for
	 * team/business members (a flat roster). Ids reference {@link DepartmentEntry.id}.
	 */
	departments: z.array(z.string()).default([]),
});
export type MemberEntry = z.infer<typeof MemberEntrySchema>;

/**
 * A department within an Enterprise (the grouping key for the Work roster). A profile-level read
 * projection — no DB table yet; the eventual `org.departments` table validates against the same shape.
 */
export const DepartmentEntrySchema = z.object({
	/** Stable id — the grouping key {@link MemberEntry.departments} references. */
	id: z.string(),
	/** Display name (e.g. "Design", "Engineering", "Operations"). */
	name: z.string(),
	/** One-line remit of the department. */
	summary: z.string().optional(),
	/** Handle of the department lead (links to their `/@handle`), when set. */
	leadHandle: z.string().optional(),
	/** Number of members assigned to the department (a member in N departments counts in each). */
	memberCount: z.number(),
});
export type DepartmentEntry = z.infer<typeof DepartmentEntrySchema>;

/** The reviewer's stance — a review left as the counterparty's CLIENT or as their FREELANCER. */
export const ReviewRole = z.enum(["client", "freelancer"]);
export type ReviewRole = z.infer<typeof ReviewRole>;

/** A single reciprocal review (Reviews section). */
export const ReviewEntrySchema = z.object({
	id: z.string(),
	authorName: z.string(),
	authorHandle: z.string(),
	authorAvatar: z.string(),
	/**
	 * The author's side of the engagement: `client` reviewed this profile as their provider; `freelancer`
	 * (or a team) worked for it, so reviewed it as a client (Decision #486).
	 */
	role: ReviewRole,
	/** 0–5. */
	rating: z.number(),
	/** ISO date. */
	date: z.string(),
	body: z.string(),
	/** The engagement the review is attached to. */
	contextTitle: z.string().optional(),
	/** The listing the engagement was bought from (always public), with its `/view` slug. */
	listingTitle: z.string().optional(),
	listingSlug: z.string().optional(),
	/** The reviewed side's one public reply (Decision #487). */
	reply: ReviewReplySchema.optional(),
	/** What the viewer may do to this review; absent for a guest. */
	viewer: ReviewViewerSchema.optional(),
});
export type ReviewEntry = z.infer<typeof ReviewEntrySchema>;
// #endregion

// #region Work pieces (the portfolio masonry)
/**
 * What one portfolio item is (Decision #688): a screened still, a screened video, or a glTF 3D model
 * whose embedded textures were screened as pictures. Mirrors `org.portfolio_media.kind`.
 */
export const WorkPieceMediaKind = z.enum(["image", "video", "model"]);
export type WorkPieceMediaKind = z.infer<typeof WorkPieceMediaKind>;

/**
 * One portfolio item — and, as {@link WorkPiece.media}, the tile. `src` is the still, the video or the
 * `.glb` / `.gltf` the model canvas loads; a model carries no intrinsic shape, so its `aspect` is the
 * showcase frame's 16:10.
 */
export const WorkPieceMediaSchema = z.object({
	kind: WorkPieceMediaKind,
	src: z.string(),
	/** A still for a video tile (the frame drawn before playback, and the print fallback). */
	poster: z.string().optional(),
	/** What is known about the picture before it loads — see `files/metadata.ts` `ImagePlaceholder`. */
	placeholder: ImagePlaceholderSchema.optional(),
	/**
	 * Intrinsic width ÷ height. The masonry reserves the tile's box from this BEFORE the bytes arrive,
	 * so a column never reflows as images land — a tile that changes height under the pointer is the
	 * one class of layout shift a hover-revealed caption cannot survive.
	 */
	aspect: z.number().positive(),
	alt: z.string(),
	/**
	 * Width-described stills across the stored tiers (the poster's, for a video), so the grid draws a
	 * small one and the inspector a large one from the same item. Absent when there is no choice.
	 */
	srcset: z.string().optional(),
	/** The owner's line under the item in the inspector (Decision #688). */
	caption: z.string().optional(),
	/**
	 * The stored file this item is — on the OWNER's read only, because their editor keeps an item by
	 * naming its file (`org.save_portfolio_piece`). A visitor's payload never carries it.
	 */
	fileId: z.string().optional(),
});
export type WorkPieceMedia = z.infer<typeof WorkPieceMediaSchema>;

/**
 * One portfolio piece. The three captions (title · client · category) are the ONLY text a tile ever
 * carries, and it carries them on hover (or permanently below `--bp-md`) — a tile at rest is media.
 * A piece is made of one to five {@link items} (Decision #688); its tile is `media` — the optional
 * still `cover` when the owner set one, else the first item.
 */
export const WorkPieceSchema = z.object({
	id: z.string(),
	title: z.string(),
	/** The client the piece was made for, when it is disclosed. */
	client: z.string().optional(),
	category: z.string(),
	/** The tile: {@link cover} when set, else the first of {@link items}. */
	media: WorkPieceMediaSchema,
	/** Every item, in the owner's order — what the inspector steps through. At least the tile. */
	items: z.array(WorkPieceMediaSchema).max(5),
	/** The still that overrides the tile, when the owner chose one. */
	cover: WorkPieceMediaSchema.optional(),
	/** When the piece was first published (ISO) — the inspector's date line. */
	publishedAt: z.string().optional(),
	/** Where the tile opens — the profile-scoped item viewer. */
	href: z.string(),
	/** The piece's stored description, as the owner's editor reopens it. */
	description: z.string().optional(),
	/**
	 * Whether visitors see the piece. Only the owner's read ever carries a private one, so a
	 * visitor's payload is all `true` (or absent).
	 */
	isPublic: z.boolean().optional(),
});
export type WorkPiece = z.infer<typeof WorkPieceSchema>;
// #endregion

// #region Tab payload
/**
 * The payload for one profile section. Discriminated by `tab`; only the relevant collection(s) are
 * populated (the renderer reads what it needs). Item collections reuse the discovery item schemas so
 * they flow straight into the shared explore cards.
 *
 * Work: `services` · `openProjects` · `pastProjects` · `pieces` · `members` (+ `departments`).
 * Experience: `experience` · `education` · `certifications`.
 * Reviews: `reviews` · `reviewSummary`.
 * Posts: `articles`.
 */
export const ProfileTabPayloadSchema = z.object({
	handle: z.string(),
	tab: ProfileTab,
	/** Work — the seller's packaged offers (sellers only; empty for a buyer entity). */
	services: z.array(ServiceItemSchema).default([]),
	/** Work — open / hiring engagements (a buyer entity's live briefs). */
	openProjects: z.array(ProjectItemSchema).default([]),
	/** Work — past / completed engagements. */
	pastProjects: z.array(ProjectItemSchema).default([]),
	/** Work — the portfolio masonry. */
	pieces: z.array(WorkPieceSchema).default([]),
	/** Work — the roster of a team / business / enterprise. */
	members: z.array(MemberEntrySchema).default([]),
	/** Work — the department set an enterprise's roster is grouped by. */
	departments: z.array(DepartmentEntrySchema).default([]),
	/** Experience. */
	experience: z.array(ExperienceEntrySchema).default([]),
	education: z.array(EducationEntrySchema).default([]),
	certifications: z.array(CertificationEntrySchema).default([]),
	/** Reviews. */
	reviews: z.array(ReviewEntrySchema).default([]),
	/** Reviews — the dual-track summary (freelancer + client). */
	reviewSummary: DualRatingSchema.optional(),
	/** Posts. */
	articles: z.array(ArticleItemSchema).default([]),
});
export type ProfileTabPayload = z.infer<typeof ProfileTabPayloadSchema>;

/** Narrow helpers — the item subtypes a section yields (so the app can cast for a typed collection). */
export type ProfileServiceItem = z.infer<typeof ServiceItemSchema>;
export type ProfileArticleItem = z.infer<typeof ArticleItemSchema>;
export type ProfileProjectItem = z.infer<typeof ProjectItemSchema>;
// #endregion
