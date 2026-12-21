import { z } from "zod";
import { ContextType } from "../auth/mod.ts";
import { slugPattern } from "../slugs/mod.ts";

/**
 * projects.create — the Zod SSOT for the **Quick-Init** Create-Project modal payload.
 *
 * Design intent (PRODUCT_SPEC §Projects): "quick to onboard, slow to set up". This shape is
 * deliberately the SMALLEST payload that can mint a coherent draft, and nothing more. Everything a
 * project eventually needs — the brief, the rules, the stage architecture, the staffing — is
 * collected on the Stage-2 workspace surface at `/projects/[projectId]` through
 * {@link UpdateProjectSchema}, not here.
 *
 * The split is not stylistic. A modal that collects a stage list has to be closed before the owner
 * can look anything up, and a half-filled one loses everything on dismiss; a draft row loses
 * nothing. So the modal's only job is to reach a URL, and the URL is where the work happens.
 *
 * `title`, `format` and `currency` are create-BLOCKING; `description`, `baselineAmountCents` and
 * `inviteeHandle` are optional. Each maps onto a `projects.projects` column, onto the one root stage
 * `projects.create_project` creates in the same transaction, or (the invitee) onto the hire path's
 * invitation once the draft exists. The DB derives id, owner, status, visibility, slug and
 * timestamps; the client never proposes any of them.
 */

// #region Engagement terms
/**
 * An ISO-4217 alphabetic currency code.
 *
 * One schema rather than a `min(1).max(8)` string at each site, because `projects.projects.currency`
 * carries `CHECK (currency ~ '^[A-Z]{3}$')` and a payload that accepted `"gbp"` or `"Dollars"` would
 * be refused by Postgres with a `23514` the author cannot act on — the surface has to say what is
 * wrong while the field is still in front of them.
 */
export const CurrencyCode = z.string().regex(
	/^[A-Z]{3}$/,
	"Use a 3-letter currency code, e.g. GBP.",
);

/** Who can see the engagement, and how they reach it. */
export const ProjectVisibility = z.enum(["public", "invite_only", "unlisted"]);
export type ProjectVisibility = z.infer<typeof ProjectVisibility>;

/** What the client takes ownership of when the work is delivered. */
export const IpOwnershipMode = z.enum([
	"exclusive_transfer",
	"licensed_use",
	"shared_ownership",
	"projective_partner",
]);
export type IpOwnershipMode = z.infer<typeof IpOwnershipMode>;

/** Whether the provider may show the work publicly, and when. */
export const PortfolioDisplayRights = z.enum(["allowed", "forbidden", "embargoed"]);
export type PortfolioDisplayRights = z.infer<typeof PortfolioDisplayRights>;

/**
 * What governs confidentiality on the engagement — the CREATE payload's vocabulary.
 *
 * Three members, not four: "use a document I uploaded before" and "upload a new one" both resolve to
 * `custom` plus a document id. A fourth member would encode HOW the file arrived rather than what
 * governs the work, and every consumer would then have to collapse the two back together before it
 * could answer the only question that matters.
 *
 * **There is no `nda_mode` column.** The row stores this as a PAIR — `nda_required` (does one apply)
 * and `nda_source` (which instrument) — and the three functions below are the whole mapping between
 * the two shapes. The pair carries strictly more states than the enum, and exactly one of them is
 * unreachable from here: `nda_required = false` leaves `nda_source` meaningless, so it takes the
 * column's own `DEFAULT 'platform'` and nothing reads it.
 *
 * `projects.nda_mode` DOES exist as a Postgres enum type with these three members, which is what
 * `projects.create_project` parses the payload into before splitting it across the pair. A type and a
 * column of the same name are easy to confuse, and confusing them is how the RPC came to INSERT into
 * `nda_mode` for months: the statement referenced a column that had never existed, so every call
 * raised `42703 column "nda_mode" of relation "projects" does not exist` — a create that could not
 * work at all, and that no type-checker could see because the statement is a string.
 */
export const NdaMode = z.enum(["none", "platform_standard", "custom"]);
export type NdaMode = z.infer<typeof NdaMode>;

/**
 * The `projects.projects.nda_required` boolean, derived from {@link NdaMode}.
 *
 * The column is readable by every existing consumer, so the two must never disagree about whether an
 * NDA governs the engagement. One implementation, called by whichever layer writes the row, is what
 * makes that structural rather than a convention.
 */
export function ndaRequiredFor(mode: NdaMode): boolean {
	return mode !== "none";
}

/**
 * The `projects.projects.nda_source` value, derived from {@link NdaMode}.
 *
 * The third member of the trio, and the one that was missing — which is precisely why the create RPC
 * had nowhere to put the mode and wrote it to a column name instead.
 *
 * `none` maps to `platform`, and that is the schema's own answer rather than a choice made here: the
 * column is `NOT NULL DEFAULT 'platform'`, its comment calls `platform` "the answer that needs no
 * upload and no legal review, and therefore the default", `DEFAULT_PROJECT_RULES` already pairs
 * `ndaRequired: false` with `ndaSource: "platform"`, and `ProjectRules.ndaSource` documents itself as
 * "meaningless, and ignored" while the boolean is false. There is no third value to reach for — the
 * column has two members and cannot be null.
 *
 * Deliberately the same collapse the READ projection performs (`row.nda_source === "custom" ?
 * "custom" : "platform"`), so a row written through this mapping reads back as the mode it was
 * created under.
 */
export function ndaSourceFor(mode: NdaMode): "platform" | "custom" {
	return mode === "custom" ? "custom" : "platform";
}

/**
 * The document reference a mode may legitimately carry.
 *
 * Mirrors `ck_projects_nda_document`, `CHECK (nda_source = 'custom' OR nda_document_id IS NULL)`:
 * only a custom NDA names a file, so switching the mode back to `none` or `platform_standard` must
 * drop the reference rather than leave a document pointed at by an engagement that no longer uses it.
 *
 * That is an UPDATE rule. On CREATE the RPC deliberately does NOT apply it and lets the CHECK refuse
 * instead: there is no earlier document to tidy away, so a payload naming one alongside a mode that
 * forbids it is a caller contradiction rather than a leftover, and refusing it is more honest than
 * silently storing something other than what was sent.
 */
export function ndaDocumentFor(mode: NdaMode, documentId: string | null): string | null {
	return mode === "custom" ? documentId : null;
}

/**
 * The deadline bonus in basis points of a ticket's price in a stage: the +10% starting dial of
 * `finance-model.md` §13 (Decision #337, ruling M7), the seeded `deadline_bonus_bp`, pinned to it by
 * `deadline-bonus.test.ts`.
 */
export const DEADLINE_BONUS_BP = 1000;

/**
 * {@link DEADLINE_BONUS_BP} as a fraction, for a surface that states the offer ("+10%"). Money is
 * never computed from it: the hold computes the bonus in SQL (`projects.fn_deadline_bonus_minor`) and
 * a basket line mirrors that through {@link deadlineBonusMinor}.
 */
export const DEADLINE_BONUS_RATE = DEADLINE_BONUS_BP / 10_000;

/**
 * The deadline bonus on one escrow's `amountMinor`, floored as `projects.fn_deadline_bonus_minor` floors
 * it (integer minor units; 0 on no amount). A bought One-Off's basket line sums it per funded milestone,
 * as each milestone's escrow floors its own (Decision #468 (B), FBP DB13b).
 */
export function deadlineBonusMinor(amountMinor: number): number {
	if (!Number.isFinite(amountMinor) || amountMinor <= 0) return 0;
	return Math.floor((Math.trunc(amountMinor) * DEADLINE_BONUS_BP) / 10_000);
}

/**
 * Whether a deadline bonus is held with its escrow at funding (Decision #337, ruling M7 (A); FBP
 * DB13): it is, so a surface states the uplift. Release pays it when the approved submission was sent
 * by the due date (Decision #468 (A)); otherwise it goes back to the client, fee-free.
 */
export const DEADLINE_BONUS_FUNDED = true;

/**
 * The URL-safe address derived from a title.
 *
 * Shared rather than duplicated because `projects.projects.slug` carries a CHECK
 * (`^[a-z0-9-]{1,96}$`) and the route tree interpolates the value into a path segment verbatim: a
 * second slugifier that disagreed by one character would produce an engagement that exists and
 * cannot be opened. Truncated to 80 so the database's own disambiguating suffix still fits inside 96.
 *
 * Returns `""` for a title with nothing usable in it (punctuation only, or a non-Latin script). That
 * is deliberate and is NOT an error: the caller falls back to the column's generated `p-<hex>`
 * default, which is a valid address, rather than inventing prose the author did not write.
 */
export function projectSlugFrom(title: string): string {
	return title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 80)
		.replace(/-+$/, "");
}
// #endregion

// #region Budget vocabulary
/**
 * `finance.budget_type` — how a stage or engagement is priced.
 *
 * Declared here rather than in `./setup.ts` because it is the older of the two modules and
 * {@link ProjectBudgetSchema} imports it; moving it now would only relocate the same one-line enum.
 */
export const BudgetType = z.enum(["fixed_price", "hourly_cap"]);
export type BudgetType = z.infer<typeof BudgetType>;
// #endregion

// #region Format
/**
 * The two work-flows a CLIENT can commission from the Quick-Init modal.
 *
 *  - `pipeline` — a multi-stage workflow, priced per ticket;
 *  - `one_off`  — a single funded deliverable, priced as one escrow budget.
 *
 * Deliberately two members, not three and not four:
 *
 * **`session` is excluded** because a session is a SERVICE a freelancer sells, not a project a
 * client posts — it is created provider-side from the catalogue composer, and `projects.projects`
 * only ever receives one by instantiation. Offering it here would let a buyer mint an engagement
 * with no seller and no schedule.
 *
 * **`direct_deliverable` is retired.** It was a third modal vocabulary that had to be stored as
 * `format: "one_off"` + `structure: "single_task"`, so this enum and the `project_format` column
 * disagreed and a bridge docblock existed to explain the mismatch. With it gone the mapping onto the
 * column is the IDENTITY function. The distinction it drew survives intact one level down as
 * {@link ProjectStructure}`.single_task`, which is what the setup form branches on — so an existing
 * Direct Deliverable stays fully editable; it simply can no longer be BORN from this modal, where a
 * client had to choose between three words before they had written a sentence.
 */
export const ProjectCreateFormat = z.enum(["one_off", "pipeline"]);
export type ProjectCreateFormat = z.infer<typeof ProjectCreateFormat>;

/** The heading a format gives its single baseline price at Quick-Init. */
export const BASELINE_PRICE_LABEL: Record<ProjectCreateFormat, string> = {
	pipeline: "Default ticket price",
	one_off: "Escrow budget",
};

/** What the baseline figure BUYS, in the words the modal shows beneath the field. */
export const BASELINE_PRICE_HINT: Record<ProjectCreateFormat, string> = {
	pipeline: "The starting rate for one ticket. Each stage can override it later.",
	one_off: "The full amount held in escrow for this deliverable.",
};

/** One sentence per format, shown under the type selector. */
export const FORMAT_HINT: Record<ProjectCreateFormat, string> = {
	pipeline: "Ongoing work, ticket by ticket, across as many stages as you need.",
	one_off: "One fixed deliverable for one agreed price.",
};
// #endregion

// #region Create payload
/**
 * How many of a source ticket's files a linked project may start with: the project's own reference
 * file ceiling (`MAX_PROJECT_ATTACHMENTS`), which the create door enforces again (Decision #679).
 */
export const MAX_CARRIED_FILES = 10;

/**
 * The pipeline (and, optionally, the ticket) a new project is born linked to (Decision #678;
 * PRODUCT_SPEC §Project Creation → Linked projects). Addressed by slug, never by uuid (Decision #88):
 * the service resolves both under the creator's own JWT, and `projects.fn_create_project` checks the
 * link again — the creator reviews the pipeline, it is still running, the ticket is one of its own and
 * is not archived.
 *
 * Declared here rather than in `./linked.ts` because `create.ts` is the domain's leaf and the payload
 * below carries it.
 */
export const ProjectLinkSourceSchema = z.object({
	projectSlug: z.string().regex(slugPattern("project"), "Choose a pipeline."),
	/** Absent = linked at project level, to the pipeline alone. */
	ticketSlug: z.string().regex(slugPattern("ticket"), "Choose a ticket.").optional(),
	/**
	 * The ticket's files the new project starts with (Decision #679): `files.items` ids the creator
	 * ticked from the ticket's own files, carried BY REFERENCE into the project's reference files and
	 * opened to its team. Only with a ticket; absent or empty = none. The create door checks each is on
	 * the ticket and readable by the creator (`projects.fn_create_project` step 10b).
	 */
	fileIds: z.array(z.string().uuid()).max(
		MAX_CARRIED_FILES,
		`A project starts with up to ${MAX_CARRIED_FILES} files.`,
	)
		.optional(),
}).refine((s) => !s.fileIds?.length || !!s.ticketSlug, {
	message: "Choose the ticket whose files the project starts with.",
	path: ["fileIds"],
});
export type ProjectLinkSource = z.infer<typeof ProjectLinkSourceSchema>;

/**
 * The Quick-Init payload.
 *
 * `currency` is TOP-LEVEL rather than nested under a budget, for three reasons that are each a real
 * defect avoided. A pipeline's baseline is a per-ticket RATE and not a budget at all, so a nested
 * currency would be unreachable on exactly half the formats. A nested field's Zod error path is
 * `budget.currency`, which no control on the modal binds, so the refusal would land on nothing. And
 * the database agrees with the flat shape: `currency` is a column on `projects.projects` while
 * `project_stages` has none, because a stage price is denominated in its project's currency — there
 * is exactly one place for it, and this is it.
 *
 * It is a stored ORIGIN, not a presentation choice: it prices escrow. The modal SEEDS it from the
 * viewer's display preference as a convenience and then it is fixed to the project — a viewer later
 * switching how they like to READ money must never move what a project is priced in.
 *
 * `baselineAmountCents` is nullable because "priced" and "free" are different facts and a figure
 * defaulted to zero would satisfy the setup ladder's pricing step with a number nobody typed. It is
 * the ONE optional field here: a draft may legitimately be minted before the client knows the
 * number, and the Stage-2 surface will ask for it again.
 */
export const CreateProjectSchema = z.object({
	/**
	 * Minimum three characters rather than one: the title is the project's address bar, its feed card
	 * and its channel header, and a one-character project is indistinguishable from a mis-key. Long
	 * enough to be a name, short enough not to be a brief.
	 */
	title: z.string().trim().min(3, "Give your project a name of at least 3 characters.").max(
		160,
		"Keep the name under 160 characters.",
	),
	format: ProjectCreateFormat,
	/**
	 * Whether the engagement is STAGED. `true` (the default, and what the Quick-Init modal always
	 * sends) mints the format's ordinary structure; `false` mints the stage-less variant — a one-off
	 * becomes a Direct Deliverable (`single_task`), a pipeline a `single_stage` — through
	 * `createFormatToColumns`, the one mapping the wizard already uses. It exists so the profile's
	 * "Create new project" wizard can offer **Task** as a card without a third format vocabulary
	 * (root CLAUDE.md §8 Decision #86: Task is the `hasStages: false` variant of a one-off).
	 */
	hasStages: z.boolean().default(true),
	/**
	 * A short plain-text brief, optional. Stored as the project's description (one paragraph of
	 * escaped HTML, since the column holds rich text) so the Stage-2 surface opens with the sentence
	 * the client already wrote rather than an empty editor. Never required: a draft may be minted
	 * before the client knows what to say, and the setup form asks again.
	 */
	description: z.string().trim().max(2000, "Keep the brief under 2000 characters.").default(""),
	/**
	 * ISO-4217, upper-case. Validated for SHAPE here only; the modal's selector offers
	 * `DISPLAY_CURRENCIES`, seeded from the viewer's `preferred_display_currency`, and the fat service
	 * narrows anything outside that set to the request's resolved money context.
	 */
	currency: z.string().trim().length(3, "Choose a currency.").toUpperCase(),
	/** The one baseline figure, in MINOR units of `currency`. `null` = not priced yet. */
	baselineAmountCents: z.number().int().min(0, "Enter a price of 0 or more.").nullable().default(
		null,
	),
	/**
	 * The seller's `@handle` when the modal was opened from their profile. Once the draft exists the
	 * service invites them through the same `hire` path the profile's Add-to-project flow uses.
	 */
	inviteeHandle: z.string().trim().min(1).max(41).optional(),
	/** Which workspace to create the engagement under; defaults to the actor's active context. */
	scopeType: ContextType.default("personal"),
	scopeId: z.string().max(64).default(""),
	/**
	 * A personal project (Decision #208): one person, no money, never listed. Anyone may choose it; an
	 * under-18 account's project is one whatever is sent (`projects.trg_projects_personal_guard`).
	 * Absent reads as `false`.
	 */
	personal: z.boolean().optional(),
	/**
	 * The pipeline, and optionally its ticket, this project is linked to (Decision #678). A peer, not a
	 * child: the new project keeps its own status, escrow, roster and channels, and nothing on the
	 * pipeline changes. Absent = not linked. Written once, here; no later door re-points it.
	 */
	source: ProjectLinkSourceSchema.optional(),
});
export type CreateProject = z.infer<typeof CreateProjectSchema>;

/**
 * How the invitation a profile-opened create sends ended.
 *
 * `staged` is the hire path's placeholder: the invitee is attached to a draft and the terms settle
 * at publish. `refused` means the project exists but nobody was invited, with the hire path's reason.
 */
export const CreatedInvitationOutcome = z.enum(["sent", "staged", "refused"]);
export type CreatedInvitationOutcome = z.infer<typeof CreatedInvitationOutcome>;

/** The invitation half of a create, when the payload named an invitee. */
export const CreatedInvitationSchema = z.object({
	handle: z.string().min(1).max(41),
	outcome: CreatedInvitationOutcome,
	message: z.string().max(400),
});
export type CreatedInvitation = z.infer<typeof CreatedInvitationSchema>;

/**
 * What a successful create returns.
 *
 * `slug` is the address the client navigates to: the minted `prj-` slug is immutable through every
 * rename (`ck_projects_slug_shape`), and the uuid does not route at all (Decision #88, ROUTING.md).
 * `id` rides along for callers that write by id.
 */
export const CreatedProjectSchema = z.object({
	id: z.string().uuid(),
	slug: z.string().regex(slugPattern("project")),
	invitation: CreatedInvitationSchema.nullable().default(null),
});
export type CreatedProject = z.infer<typeof CreatedProjectSchema>;
// #endregion
