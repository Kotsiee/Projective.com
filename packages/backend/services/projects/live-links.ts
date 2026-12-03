import type { SupabaseClient } from "supabaseClient";
import {
	engagementArchetype,
	type LinkedProjectRef,
	LinkedProjectRefSchema,
	type LinkSourcePipeline,
	LinkSourcePipelineSchema,
	type LinkSourceFile,
	LinkSourceFileSchema,
	type LinkSources,
	type LinkSourceTicket,
	LinkSourceTicketSchema,
	NO_LINK_SOURCES,
	ProjectFormat,
	type ProjectLinkSource,
	type ProjectProvenance,
	ProjectStatus,
	STAGE_STATUS_WORD,
} from "@projective/types/projects";
import { isSlug } from "@projective/types/slugs";
import type { ReadActor } from "../read-actor.ts";
import { clamp, clampOr, projectsDb, toProjectStructure } from "./live-support.ts";
import type { WriteRefusal } from "./live-writes.ts";
import { fetchTicketAttachments } from "./live-files.ts";

/**
 * live-links — linked projects (Decision #678; PRODUCT_SPEC §Project Creation → Linked projects).
 *
 * A standalone project may be born linked to a pipeline its creator reviews, and optionally to one of
 * that pipeline's tickets: two nullable pointers on `projects.projects`, written once by
 * `projects.create_project`. Every read here runs under the VIEWER's JWT, so the two rosters stay
 * isolated without a rule of their own:
 *
 *  - {@link fetchLinkedProjects} reads the linked projects through THEIR row security — a freelancer
 *    seated on the pipeline is shown none of them;
 *  - {@link fetchProvenance} reads the pipeline and the ticket through THEIRS — a freelancer seated on
 *    the linked project learns nothing about where it came from.
 *
 * Nothing here writes. The link is made only by the create door, which checks it again
 * (`projects.fn_assert_link_source`).
 *
 * @module
 */

// #region Linked projects (the ticket's side)
/** How many linked projects one board page reads at most, across all its tickets. */
const LINKED_ROW_CAP = 500;

interface LinkedRow {
	slug: string | null;
	title: string | null;
	format: string | null;
	structure_variation: string | null;
	status: string | null;
	source_ticket_id: string | null;
}

/** A `projects.projects` row onto a {@link LinkedProjectRef}, or `null` for a row it cannot name. */
function toLinkedRef(row: LinkedRow): LinkedProjectRef | null {
	if (!row.slug || !isSlug(row.slug, "project")) return null;
	const status = ProjectStatus.safeParse(row.status).data ?? "active";
	const parsed = LinkedProjectRefSchema.safeParse({
		slug: row.slug,
		title: clampOr(row.title, 160, "Untitled project"),
		archetype: engagementArchetype(
			ProjectFormat.safeParse(row.format).data ?? "one_off",
			toProjectStructure(row.structure_variation),
		),
		status,
		statusLabel: STAGE_STATUS_WORD[status],
	});
	return parsed.success ? parsed.data : null;
}

/**
 * The linked projects the viewer may read, keyed by source ticket id, newest first; never an archived
 * one. Read under the viewer's JWT, so each linked project's own RLS decides.
 *
 * Degrades to an empty map: the card's quiet line and the inspector's section are worth less than a
 * board that renders.
 */
export async function fetchLinkedProjects(
	db: SupabaseClient,
	ticketIds: readonly string[],
): Promise<Map<string, LinkedProjectRef[]>> {
	const out = new Map<string, LinkedProjectRef[]>();
	if (ticketIds.length === 0) return out;
	const { data, error } = await db
		.from("projects")
		.select("slug, title, format, structure_variation, status, source_ticket_id")
		.in("source_ticket_id", ticketIds as string[])
		.neq("status", "archived")
		.order("created_at", { ascending: false })
		.limit(LINKED_ROW_CAP);
	if (error || !data) return out;
	for (const row of data as unknown as LinkedRow[]) {
		if (!row.source_ticket_id) continue;
		const ref = toLinkedRef(row);
		if (!ref) continue;
		const list = out.get(row.source_ticket_id) ?? [];
		list.push(ref);
		out.set(row.source_ticket_id, list);
	}
	return out;
}
// #endregion

// #region Provenance (the linked project's side)
/**
 * Where a linked project came from, for its Overview header, or `null`: not linked, or the viewer
 * may not read the pipeline. The ticket is `null` for a project-level link, a ticket since deleted,
 * or one the viewer may not read. A failed query throws: an outage is not "not linked".
 */
export async function fetchProvenance(
	actor: ReadActor & { accessToken: string },
	projectSlug: string,
): Promise<ProjectProvenance | null> {
	const db = projectsDb(actor);
	const own = await db
		.from("projects")
		.select("source_project_id, source_ticket_id")
		.eq("slug", projectSlug)
		.maybeSingle();
	const link = own.data as
		| { source_project_id: string | null; source_ticket_id: string | null }
		| null;
	if (own.error) throw new Error(`projects.projects read failed: ${own.error.message}`);
	if (!link?.source_project_id) return null;

	const [pipeline, ticket] = await Promise.all([
		db.from("projects").select("slug, title").eq("id", link.source_project_id).maybeSingle(),
		link.source_ticket_id
			? db.from("tickets").select("slug, title").eq("id", link.source_ticket_id).maybeSingle()
			: Promise.resolve({ data: null, error: null }),
	]);
	if (pipeline.error) throw new Error(`projects.projects read failed: ${pipeline.error.message}`);
	if (ticket.error) throw new Error(`projects.tickets read failed: ${ticket.error.message}`);
	const p = pipeline.data as { slug: string | null; title: string | null } | null;
	if (!p?.slug || !isSlug(p.slug, "project")) return null;
	const t = ticket.data as { slug: string | null; title: string | null } | null;
	return {
		pipeline: { slug: p.slug, title: clampOr(p.title, 200, "Untitled pipeline") },
		ticket: t?.slug && isSlug(t.slug, "ticket")
			? { slug: t.slug, title: clampOr(t.title, 200, "Untitled ticket") }
			: null,
	};
}
// #endregion

// #region Sources (the create modal)
/** How many of a pipeline's tickets the modal offers. */
const TICKET_OPTION_CAP = 200;

interface PipelineRow {
	id: string;
	slug: string | null;
	title: string | null;
	currency: string | null;
	is_personal: boolean | null;
	business_name: string | null;
}

interface TicketOptionRow {
	id: string;
	slug: string | null;
	title: string | null;
	text_description: string | null;
	project_id: string;
}

function toPipeline(row: PipelineRow): (LinkSourcePipeline & { id: string }) | null {
	const parsed = LinkSourcePipelineSchema.safeParse({
		slug: row.slug,
		title: clampOr(row.title, 160, "Untitled pipeline"),
		currency: row.currency && /^[A-Z]{3}$/.test(row.currency) ? row.currency : "USD",
		personal: row.is_personal === true,
		workspaceLabel: row.business_name ? clamp(row.business_name, 120) : null,
	});
	return parsed.success ? { ...parsed.data, id: row.id } : null;
}

function toTicketOption(row: TicketOptionRow, files: LinkSourceFile[]): LinkSourceTicket | null {
	const parsed = LinkSourceTicketSchema.safeParse({
		slug: row.slug,
		title: clampOr(row.title, 200, "Untitled ticket"),
		brief: clamp(row.text_description, 2000).trim(),
		files,
	});
	return parsed.success ? parsed.data : null;
}

/** A ticket's file as the modal offers it, or `null` for one with no registry asset behind it. */
function toSourceFile(
	item: { assetId?: string | null; name: string; kind: string; sizeLabel: string },
): LinkSourceFile | null {
	const parsed = LinkSourceFileSchema.safeParse({
		id: item.assetId,
		name: item.name,
		kind: item.kind,
		sizeLabel: item.sizeLabel,
	});
	return parsed.success ? parsed.data : null;
}

/**
 * What the create modal may link to: the pipelines the viewer reviews that are not cancelled or
 * archived (`projects.get_linkable_pipelines`), and the open tickets of the one asked for — by
 * `pipeline`, or by the pipeline of `ticket`, which also presets the link (the "Create project from
 * ticket…" flow).
 *
 * A ticket outside the viewer's pipelines presets nothing: the modal opens unlinked rather than
 * offering a link the door would refuse. A failed query throws, so an outage reads as one.
 */
export async function fetchLinkSources(
	actor: ReadActor & { accessToken: string },
	ask: { pipeline?: string; ticket?: string },
): Promise<LinkSources> {
	const db = projectsDb(actor);
	const { data, error } = await db.rpc("get_linkable_pipelines");
	if (error) throw new Error(`projects.get_linkable_pipelines failed: ${error.message}`);
	if (!Array.isArray(data)) return NO_LINK_SOURCES;
	const pipelines = (data as PipelineRow[]).map(toPipeline).filter((p) => p !== null);
	if (pipelines.length === 0) return NO_LINK_SOURCES;

	let chosen = ask.pipeline && isSlug(ask.pipeline, "project")
		? pipelines.find((p) => p.slug === ask.pipeline) ?? null
		: null;
	let preset: LinkSources["preset"] = null;
	if (ask.ticket && isSlug(ask.ticket, "ticket")) {
		const t = await db.from("tickets").select("project_id").eq("slug", ask.ticket).is(
			"archived_at",
			null,
		)
			.maybeSingle();
		if (t.error) throw new Error(`projects.tickets read failed: ${t.error.message}`);
		const owner = t.data
			? pipelines.find((p) => p.id === (t.data as { project_id: string }).project_id)
			: null;
		if (owner) {
			chosen = owner;
			preset = { projectSlug: owner.slug, ticketSlug: ask.ticket };
		}
	}

	let tickets: LinkSourceTicket[] = [];
	if (chosen) {
		const rows = await db
			.from("tickets")
			.select("id, slug, title, text_description, project_id")
			.eq("project_id", chosen.id)
			.is("archived_at", null)
			.order("updated_at", { ascending: false })
			.limit(TICKET_OPTION_CAP);
		if (rows.error) throw new Error(`projects.tickets read failed: ${rows.error.message}`);
		const options = (rows.data ?? []) as unknown as TicketOptionRow[];
		// Each ticket's files the creator can open (Decision #679): what the modal offers to tick into
		// the new project, read under the same RLS the create door's check repeats.
		const files = await fetchTicketAttachments(actor, options.map((o) => o.id));
		tickets = options
			.map((row) =>
				toTicketOption(row, (files.get(row.id) ?? []).map(toSourceFile).filter((f) => f !== null))
			)
			.filter((t) => t !== null);
	}
	return {
		pipelines: pipelines.map(({ id: _id, ...p }) => p),
		tickets,
		preset,
	};
}
// #endregion

// #region The create's link
/** The link as the create door takes it: ids, resolved under the creator's JWT. */
export interface ResolvedLink {
	projectId: string;
	ticketId: string | null;
}

const REFUSE_PIPELINE = "You can only link a project to a pipeline you manage.";
const REFUSE_TICKET = "That ticket is not part of this pipeline.";

/**
 * Resolve a create's slug-addressed link to ids, under the creator's JWT. A slug the creator cannot
 * read is refused here in the door's own words; everything else — review authority, a running
 * pipeline, an archived ticket — the door decides (`projects.fn_assert_link_source`). A failed
 * query throws, so the create answers 503 rather than a refusal the creator cannot act on.
 */
export async function resolveLinkSource(
	actor: ReadActor & { accessToken: string },
	source: ProjectLinkSource,
): Promise<{ link: ResolvedLink } | { refusal: WriteRefusal }> {
	const db = projectsDb(actor);
	const project = await db.from("projects").select("id").eq("slug", source.projectSlug)
		.maybeSingle();
	if (project.error) throw new Error(`projects.projects read failed: ${project.error.message}`);
	const projectId = (project.data as { id: string } | null)?.id;
	if (!projectId) {
		return {
			refusal: { status: 403, message: REFUSE_PIPELINE, errors: { source: "not_permitted" } },
		};
	}
	if (!source.ticketSlug) return { link: { projectId, ticketId: null } };
	const ticket = await db
		.from("tickets")
		.select("id")
		.eq("slug", source.ticketSlug)
		.eq("project_id", projectId)
		.maybeSingle();
	if (ticket.error) throw new Error(`projects.tickets read failed: ${ticket.error.message}`);
	const ticketId = (ticket.data as { id: string } | null)?.id;
	if (!ticketId) {
		return { refusal: { status: 422, message: REFUSE_TICKET, errors: { source: "link_source" } } };
	}
	return { link: { projectId, ticketId } };
}

/**
 * A create door refusal of the link (DETAIL `link_source`, `projects.fn_assert_link_source`) or of the
 * files it carries (DETAIL `carry_files`, step 10b, Decision #679) onto a refusal on the `source`
 * field, or `null` for any other failure. A caller who does not manage the pipeline is a 403; every
 * other refusal is a rule the creator can act on, a 422.
 */
export function linkSourceRefusal(
	message: string,
	detail: string | null | undefined,
): WriteRefusal | null {
	if (detail === "carry_files") {
		return {
			status: 422,
			message: clampOr(message, 200, "One of those files is no longer on the ticket."),
			errors: { source: "carry_files" },
		};
	}
	if (detail !== "link_source") return null;
	const denied = message.includes("pipeline you manage");
	return {
		status: denied ? 403 : 422,
		message: clampOr(message, 200, REFUSE_PIPELINE),
		errors: { source: denied ? "not_permitted" : "link_source" },
	};
}
// #endregion
