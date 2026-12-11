import { z } from "zod";
import { slugPattern } from "../slugs/mod.ts";
import { ProjectStatus } from "./summary.ts";
import { ENGAGEMENT_ARCHETYPE_LABEL } from "./archetype.ts";
import { ProjectLinkSourceSchema } from "./create.ts";
import { ticketHref } from "./deep-link.ts";
import { LinkSourceFileSchema, MAX_TICKET_ATTACHMENTS } from "./ticket-files.ts";

/**
 * projects.linked — a standalone engagement born linked to a pipeline, and optionally to one of its
 * tickets (Decision #678; PRODUCT_SPEC §Project Creation → Linked projects).
 *
 * A linked project is a PEER of its pipeline, never a child: its own status, escrows, handover,
 * channels, roster and W_i. The link is two nullable pointers on `projects.projects`
 * (`source_project_id`, `source_ticket_id`), written once by `projects.create_project` and read here
 * in two directions:
 *
 *  - from the ticket (and its board card): the linked projects the VIEWER may read, under the linked
 *    project's own RLS — a freelancer seated on the pipeline sees none of them;
 *  - from the linked project (its Overview header): where it came from, only when the viewer may read
 *    the pipeline — a freelancer seated on the linked project learns nothing about the pipeline.
 *
 * @module
 */

// #region Shapes
/** How a linked project is delivered — `EngagementArchetype`, as a schema. */
export const LinkedArchetype = z.enum(["task", "one_off", "pipeline", "session"]);

/** One linked project, as its source ticket shows it. Only rows the viewer may read are ever built. */
export const LinkedProjectRefSchema = z.object({
	/** The `prj-…` address; the uuid never leaves the server (Decision #88). */
	slug: z.string().regex(slugPattern("project")),
	title: z.string().min(1).max(160),
	archetype: LinkedArchetype,
	status: ProjectStatus,
	/** The status in words (`STAGE_STATUS_WORD`), resolved by the server so SSR and the island agree. */
	statusLabel: z.string().min(1).max(24),
});
export type LinkedProjectRef = z.infer<typeof LinkedProjectRefSchema>;

/** A pipeline or ticket as a provenance line names it: its address and its title. */
const ProvenanceNodeSchema = z.object({
	slug: z.string().min(1).max(80),
	title: z.string().min(1).max(200),
});

/**
 * Where a linked project came from, for its Overview header. Built only when the viewer may read the
 * pipeline; `ticket` is `null` for a project-level link and for a ticket since deleted.
 */
export const ProjectProvenanceSchema = z.object({
	pipeline: ProvenanceNodeSchema,
	ticket: ProvenanceNodeSchema.nullable(),
});
export type ProjectProvenance = z.infer<typeof ProjectProvenanceSchema>;

/** A running pipeline the viewer reviews — a source the create modal may offer. */
export const LinkSourcePipelineSchema = z.object({
	slug: z.string().regex(slugPattern("project")),
	title: z.string().min(1).max(160),
	/** ISO-4217: a ticket-born project starts in its pipeline's currency. */
	currency: z.string().length(3),
	/** A personal pipeline (Decision #208). Its linked project still defaults to a paid one. */
	personal: z.boolean(),
	/** The client business it runs for, or `null` for the viewer's own. */
	workspaceLabel: z.string().max(120).nullable(),
});
export type LinkSourcePipeline = z.infer<typeof LinkSourcePipelineSchema>;

/** An open ticket of the chosen pipeline: a source the modal may offer, and what it may pre-fill. */
export const LinkSourceTicketSchema = z.object({
	slug: z.string().regex(slugPattern("ticket")),
	title: z.string().min(1).max(200),
	/** The ticket's brief as plain text, already cut to what a project brief holds. */
	brief: z.string().max(2000),
	/**
	 * The ticket's files the creator can open, which the modal offers to tick into the new project
	 * (Decision #679). Newest first.
	 */
	files: z.array(LinkSourceFileSchema).max(MAX_TICKET_ATTACHMENTS),
});
export type LinkSourceTicket = z.infer<typeof LinkSourceTicketSchema>;

/**
 * What `GET /api/projects/link-sources` answers: the pipelines the viewer reviews, the open tickets
 * of the one asked for, and — when the modal opened from a ticket — the link it is preset to.
 */
export const LinkSourcesSchema = z.object({
	pipelines: z.array(LinkSourcePipelineSchema).max(100),
	tickets: z.array(LinkSourceTicketSchema).max(200),
	preset: ProjectLinkSourceSchema.nullable(),
});
export type LinkSources = z.infer<typeof LinkSourcesSchema>;

/**
 * `GET /api/projects/link-sources` query: the pipeline whose tickets to list, or the ticket the modal
 * opened from (which presets the link and lists its pipeline's tickets).
 */
export const LinkSourcesQuerySchema = z.object({
	pipeline: z.string().regex(slugPattern("project"), "That is not a pipeline address.").optional(),
	ticket: z.string().regex(slugPattern("ticket"), "That is not a ticket address.").optional(),
});
export type LinkSourcesQuery = z.infer<typeof LinkSourcesQuerySchema>;

/** An empty answer: nothing to link to. */
export const NO_LINK_SOURCES: LinkSources = { pipelines: [], tickets: [], preset: null };
// #endregion

// #region Lines
/**
 * The board card's quiet line for its linked projects — `{Title} · {Status}`, with a count when there
 * are more — or `null` when there are none the viewer may read.
 */
export function linkedCardLine(refs: readonly LinkedProjectRef[] | undefined): string | null {
	if (!refs || refs.length === 0) return null;
	const [first] = refs;
	const more = refs.length - 1;
	return more > 0
		? `${first.title} · ${first.statusLabel} · +${more} more`
		: `${first.title} · ${first.statusLabel}`;
}

/** The MetaLine items under a linked project in the ticket inspector: archetype, then status. */
export function linkedProjectMeta(ref: LinkedProjectRef): string[] {
	return [ENGAGEMENT_ARCHETYPE_LABEL[ref.archetype], ref.statusLabel];
}

/**
 * The Overview header's back-link, as MetaLine items: `Spawned from {Pipeline} · {Ticket}` for a
 * ticket-born project, `Linked to {Pipeline}` for a project-level link.
 */
export function provenanceItems(p: ProjectProvenance): string[] {
	return p.ticket
		? [`Spawned from ${p.pipeline.title}`, p.ticket.title]
		: [`Linked to ${p.pipeline.title}`];
}

/** Where the back-link goes: the ticket on its pipeline's board, or the pipeline itself. */
export function provenanceHref(p: ProjectProvenance): string {
	return p.ticket ? ticketHref(p.pipeline.slug, p.ticket.slug) : `/projects/${p.pipeline.slug}`;
}
// #endregion

// #region Pre-fill
/** The two create fields a ticket may pre-fill. */
export interface LinkPrefillFields {
	title: string;
	description: string;
}

/**
 * The create fields after "Use the ticket's title and brief": each EMPTY field takes the ticket's
 * value, and anything the creator already typed is kept. The title is cut to the create schema's 160.
 */
export function prefillFromTicket(
	current: LinkPrefillFields,
	ticket: Pick<LinkSourceTicket, "title" | "brief">,
): LinkPrefillFields {
	return {
		title: current.title.trim() ? current.title : ticket.title.slice(0, 160),
		description: current.description.trim() ? current.description : ticket.brief.slice(0, 2000),
	};
}

/** Whether pre-filling would change anything — the action hides when it would not. */
export function canPrefillFromTicket(
	current: LinkPrefillFields,
	ticket: Pick<LinkSourceTicket, "title" | "brief">,
): boolean {
	const next = prefillFromTicket(current, ticket);
	return next.title !== current.title || next.description !== current.description;
}
// #endregion
