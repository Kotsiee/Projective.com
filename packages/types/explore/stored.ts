import { z } from "zod";
import { TicketIntensity } from "../projects/board.ts";
import { CHAIN_REACTION_DEFAULT } from "../projects/setup.ts";

/**
 * explore.stored — the Zod SSOT for the seller-authored JSON DOCUMENTS the discovery tables carry.
 *
 * `marketplace.service_blueprints` and `catalogue.products` / `catalogue.articles` hold several
 * ordered lists as jsonb rather than child tables — a service's stage template, a Direct
 * Deliverable's team, a product's file manifest and specification ledger, an article's body. Each is
 * authored as one unit and read back whole, which is why it is a document; and each is interpreted by
 * more than one reader (the discovery mapper, the seller console, the seed generator), which is why
 * its element shape lives HERE rather than in any of them. The database refuses only what no reader
 * could interpret (a non-array, an over-long list); the shape is validated against these schemas.
 *
 * These are STORAGE shapes, deliberately distinct from the view projections in `./view.ts`: a stored
 * stage carries a price in integer minor units and no status, seat counts or pre-formatted labels,
 * because those are derived by the reader for the viewer at hand. Parsing is lenient on read
 * ({@link parseStoredList}): one malformed element is dropped rather than taking the whole listing
 * page down with it.
 */

// #region Service stage template

/**
 * When a stage starts, as the seller states it. `after_previous` waits for the previous stage;
 * `fixed_offset` waits for it and then `lagDays` more. `catalogue.save_listing` refuses any other
 * value, and `marketplace.instantiate_service_blueprint` maps it onto `project_stages`.
 */
export const StartTrigger = z.enum(["on_project_start", "after_previous", "fixed_offset"]);
export type StartTrigger = z.infer<typeof StartTrigger>;

/** One stage of a Pipeline / One-Off service (`service_blueprints.stage_template`). */
export const BlueprintStageSchema = z.object({
	name: z.string().trim().min(1).max(80),
	description: z.string().max(600).default(""),
	/** What this stage hands over — the "what you get" bullets on the expanded stage. */
	deliverables: z.array(z.string().trim().min(1).max(160)).max(12).default([]),
	/** Estimated turnaround, as the seller states it (`~1 week`). */
	turnaround: z.string().max(40).optional(),
	/**
	 * The stage's price in integer MINOR units: the STANDARD per-ticket price on a Pipeline (the
	 * reader brackets it with the workload-intensity range), or the fixed milestone amount on a
	 * One-Off. Absent when the seller has not priced the stage — never a guessed zero.
	 */
	priceCents: z.number().int().min(0).optional(),
	/** Skill LABELS as the seller wrote them. */
	skills: z.array(z.string().trim().min(1).max(60)).max(12).default([]),
	/** When the stage starts. Ignored for the first stage, which always starts with the project. */
	startTrigger: StartTrigger.default("after_previous"),
	/** Days to wait after the previous stage; meaningful for `fixed_offset` only. */
	lagDays: z.number().int().min(0).max(90).default(0),
	/** Whether finishing this stage starts its dependants automatically (`project_stages.chain_reaction`). */
	chainReaction: z.boolean().default(CHAIN_REACTION_DEFAULT),
	/**
	 * The stage's intensity tier (`project_stages.default_intensity`). Under a fixed-intensity service
	 * (`service_blueprints.allow_tiered_intensity = false`) every ticket runs at it, priced at
	 * {@link priceCents}; under a tiered one it is the client's starting pick.
	 */
	intensity: TicketIntensity.default("standard"),
	/**
	 * The seller's own Low-tier price in minor units, read only under tiered intensity. Absent or `null`
	 * prices Low at the platform's tier multiple of {@link priceCents}.
	 */
	lowPriceCents: z.number().int().min(0).nullable().optional(),
	/** The seller's own High-tier price; see {@link lowPriceCents}. */
	highPriceCents: z.number().int().min(0).nullable().optional(),
});
export type BlueprintStage = z.infer<typeof BlueprintStageSchema>;

/** One named role on a Direct Deliverable's team (`service_blueprints.team_roles`). */
export const BlueprintTeamRoleSchema = z.object({
	name: z.string().trim().min(1).max(80),
	summary: z.string().max(240).default(""),
	skills: z.array(z.string().trim().min(1).max(60)).max(12).default([]),
	count: z.number().int().min(1).max(20).default(1),
});
export type BlueprintTeamRole = z.infer<typeof BlueprintTeamRoleSchema>;

/** The most sittings a session plan describes — the `session_count` ceiling. */
export const SESSION_PLAN_MAX = 52;

/**
 * A sitting's own length, in minutes, on a listing priced per hour (SC10): 15–600, in fives. The same
 * bounds `catalogue.save_listing` holds.
 */
export const SittingMinutes = z.number().int().min(15).max(600).multipleOf(5);

/**
 * When a session's file opens to its buyer (MARKETPLACE SC12, Decision #638): once the seat is booked,
 * as that sitting starts, once it has ended, or when the host presses Reveal now. Read at request time
 * by `projects.fn_session_file_visible`, never by the browser.
 */
export const SessionFileRevealPolicy = z.enum([
	"on_booking",
	"at_session_start",
	"on_session_complete",
	"manual",
]);
export type SessionFileRevealPolicy = z.infer<typeof SessionFileRevealPolicy>;

/** The most files one sitting hands over (`catalogue.save_listing` holds the same ceiling). */
export const SESSION_ATTACHMENTS_MAX = 8;

/**
 * One file a sitting hands its buyer: a file of the seller's own library (`save_listing` refuses any
 * other, 42501), the name it is shown under, and its {@link SessionFileRevealPolicy}. Publishing
 * freezes it into `catalogue.session_plan_versions` (Decision #638 (1)); the buyer reads that copy.
 */
export const SessionPlanAttachmentSchema = z.object({
	fileId: z.string().uuid(),
	name: z.string().trim().min(1).max(200),
	revealPolicy: SessionFileRevealPolicy,
});
export type SessionPlanAttachment = z.infer<typeof SessionPlanAttachmentSchema>;

/**
 * What one sitting of a fixed-count Session covers (`service_blueprints.session_plan`). Positional:
 * entry 0 is session 1. Either text field may be blank, and a blank entry keeps the numbers of the ones
 * after it. `durationMinutes` is the sitting's own length; absent, it runs the listing's
 * `session_minutes`. Only a per-hour listing carries one (`ck_service_blueprints_session_lengths`).
 * `attachments` are the files it hands over (SC12); absent, none.
 */
export const BlueprintSessionPlanEntrySchema = z.object({
	title: z.string().trim().max(80).default(""),
	description: z.string().trim().max(600).default(""),
	durationMinutes: SittingMinutes.optional(),
	attachments: z.array(SessionPlanAttachmentSchema).max(SESSION_ATTACHMENTS_MAX).optional(),
});
export type BlueprintSessionPlanEntry = z.infer<typeof BlueprintSessionPlanEntrySchema>;

const PlanEntryTextSchema = BlueprintSessionPlanEntrySchema.omit({ attachments: true });

/** One stored entry: a file the editor would no longer accept is dropped, never the sitting's text. */
function parsePlanEntry(entry: unknown): BlueprintSessionPlanEntry {
	const parsed = BlueprintSessionPlanEntrySchema.safeParse(entry);
	if (parsed.success) return parsed.data;
	if (typeof entry !== "object" || entry === null) return { title: "", description: "" };
	const { attachments, ...text } = entry as Record<string, unknown>;
	const base = PlanEntryTextSchema.safeParse(text);
	if (!base.success) return { title: "", description: "" };
	const files = (Array.isArray(attachments) ? attachments : [])
		.flatMap((a) => {
			const file = SessionPlanAttachmentSchema.safeParse(a);
			return file.success ? [file.data] : [];
		})
		.slice(0, SESSION_ATTACHMENTS_MAX);
	return files.length > 0 ? { ...base.data, attachments: files } : base.data;
}

/**
 * Parse a stored session plan by position. Unlike {@link parseStoredList} a malformed entry reads as
 * blank rather than being dropped, so session 3's description never slides up onto session 2.
 */
export function parseSessionPlan(raw: unknown): BlueprintSessionPlanEntry[] {
	if (!Array.isArray(raw)) return [];
	return raw.slice(0, SESSION_PLAN_MAX).map(parsePlanEntry);
}

// #endregion

// #region Product documents

/**
 * One delivered file in a product's bundle (`catalogue.products.file_manifest`). `bytes` is the
 * UNCOMPRESSED payload — what the buyer unpacks — because that is the figure a buyer checks against
 * their disk and their host application.
 */
export const ProductManifestEntrySchema = z.object({
	name: z.string().trim().min(1).max(200),
	/** Human name for the format (`Blender scene`, `Source bundle`). */
	label: z.string().trim().min(1).max(80),
	/** Extension including the dot (`.blend`). */
	extension: z.string().trim().regex(/^\.[a-z0-9]{1,10}$/i),
	bytes: z.number().int().min(0),
});
export type ProductManifestEntry = z.infer<typeof ProductManifestEntrySchema>;

/** One row of a product's specification ledger (`catalogue.products.specs`). */
export const StoredProductSpecSchema = z.object({
	label: z.string().trim().min(1).max(80),
	value: z.string().trim().min(1).max(200),
});

/** One host application in a product's compatibility matrix (`catalogue.products.compatibility`). */
export const StoredProductCompatSchema = z.object({
	app: z.string().trim().min(1).max(80),
	versions: z.string().trim().min(1).max(120),
});

// #endregion

// #region Article body

/**
 * One block of an article body as STORED (`catalogue.articles.body`).
 *
 * The one difference from the view's `ArticleBlock` is how an image is referenced: stored as the
 * OBJECT (`bucket` + `path`), never as a URL. A URL is a deployment fact — which host the browser
 * reaches storage on — and one written into a document would silently point at the wrong host the
 * moment the document outlived the deployment that wrote it. The reader resolves it.
 */
export const StoredArticleBlockSchema = z.discriminatedUnion("type", [
	z.object({
		type: z.enum(["heading", "subheading"]),
		/** The stable anchor the table of contents links to. */
		id: z.string().trim().min(1).max(120).optional(),
		text: z.string().trim().min(1).max(200),
	}),
	z.object({
		type: z.enum(["paragraph", "quote"]),
		text: z.string().trim().min(1).max(4000),
	}),
	z.object({
		type: z.literal("list"),
		items: z.array(z.string().trim().min(1).max(400)).min(1).max(40),
	}),
	z.object({
		type: z.literal("image"),
		bucket: z.string().trim().min(1),
		path: z.string().trim().min(1),
		alt: z.string().max(200).default(""),
		caption: z.string().max(300).optional(),
	}),
]);
export type StoredArticleBlock = z.infer<typeof StoredArticleBlockSchema>;

// #endregion

// #region Lenient list parsing

/**
 * Parse a stored jsonb list element by element, dropping what does not match.
 *
 * Lenient on purpose. A document is authored by a seller and read on a public page; one element that
 * fails validation (a stage with an empty name, a manifest entry with a bad extension) should cost
 * that element, not the whole listing. A non-array reads as empty — the table's CHECK already refuses
 * one, so reaching it means a row written around that constraint, and an empty list is the honest
 * rendering of a document nobody can read.
 */
export function parseStoredList<T>(schema: z.ZodType<T>, raw: unknown): T[] {
	if (!Array.isArray(raw)) return [];
	const out: T[] = [];
	for (const element of raw) {
		const parsed = schema.safeParse(element);
		if (parsed.success) out.push(parsed.data);
	}
	return out;
}

// #endregion

// #region Licence

/** The licence a product is sold under (`catalogue.products.licence`). */
export const ProductLicenceKey = z.enum(["standard", "extended"]);
export type ProductLicenceKey = z.infer<typeof ProductLicenceKey>;

/**
 * The terms of a licence — PLATFORM POLICY, not seller copy. A licence is a term of the sale, so
 * what "commercial" permits has to mean the same thing on every product, in every seller's shop; the
 * seller chooses WHICH licence (`catalogue.product_licence`: personal · commercial · extended), never
 * what it says.
 *
 * Stated as explicit allowed/denied permissions rather than a list of only the permitted things: an
 * omitted permission reads as an oversight, a denied one reads as a term. Every row is phrased as a
 * RIGHT the buyer gets ("Use without attribution"), never an obligation — on an allowed/denied axis a
 * constraint would put a check mark against something the buyer must do.
 *
 * An unrecognised key resolves to the NARROWER licence. Granting a buyer rights the seller never
 * offered is the failure that cannot be taken back; under-stating them is merely conservative.
 */
export function licenceTerms(
	key: string,
	attributionRequired: boolean,
): { name: string; summary: string; permissions: Array<{ label: string; allowed: boolean }> } {
	const extended = key === "extended";
	const commercial = extended || key === "commercial";
	return {
		name: extended
			? "Extended commercial licence"
			: commercial
			? "Standard commercial licence"
			: "Personal licence",
		summary: extended
			? "Use in unlimited commercial projects, including work delivered to your own clients and products offered for resale."
			: commercial
			? "Use in your own commercial projects. Redistributing the source files, and reselling this as a competing product, are not permitted."
			: "Use in your own non-commercial projects. Commercial use, redistributing the source files and reselling this are not permitted.",
		permissions: [
			{ label: "Personal use", allowed: true },
			{ label: "Commercial use", allowed: commercial },
			{ label: "Use in client deliverables", allowed: extended },
			{ label: "Modify and adapt", allowed: true },
			{ label: "Redistribute source files", allowed: false },
			{ label: "Resell as a competing product", allowed: false },
			{ label: "Use without attribution", allowed: !attributionRequired },
		],
	};
}

// #endregion
