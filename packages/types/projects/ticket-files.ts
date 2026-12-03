import { z } from "zod";
import { slugPattern } from "../slugs/mod.ts";
import { type AssetItem, AssetItemSchema } from "../files/assets.ts";
import { FileKind } from "../files/kinds.ts";
import { type MessageSender, MessageSenderSchema } from "./messages.ts";
import { MAX_CARRIED_FILES } from "./create.ts";

/**
 * projects.ticket-files — a ticket's own files, and the two linked-project file flows (Decision #679;
 * PRODUCT_SPEC §Project Creation → Linked projects).
 *
 * A ticket's files are `projects.ticket_attachments` rows: a ticket and a `files.items` row, carried BY
 * REFERENCE (one asset, one owner). They are written by two doors only:
 *
 *  - `projects.change_ticket_attachments` — the client side attaches and detaches reference files,
 *    saved with the ticket through the write batch ({@link TicketAttachmentChange});
 *  - `projects.copy_deliverables_to_source` — the client copies a linked project's APPROVED deliverables
 *    back onto the ticket it was spun off from ({@link CopyDeliverablesSchema}).
 *
 * The third flow, carrying ticked files from a ticket into a new linked project, rides the create
 * payload (`ProjectLinkSource.fileIds`, `./create.ts`) and is step 10b of `projects.fn_create_project`.
 *
 * @module
 */

// #region Limits
/** How many files one ticket holds (`projects.change_ticket_attachments`, `copy_deliverables_to_source`). */
export const MAX_TICKET_ATTACHMENTS = 50;
// #endregion

// #region Row
/**
 * How a file came to be on a ticket. `attached`: the client side hung it there. `deliverable`: it was
 * copied from an approved submission of a linked project. Mirrors the CHECK on
 * `projects.ticket_attachments.origin`.
 */
export const TicketAttachmentOrigin = z.enum(["attached", "deliverable"]);
export type TicketAttachmentOrigin = z.infer<typeof TicketAttachmentOrigin>;

/** One `projects.ticket_attachments` row, column for column. */
export const TicketAttachmentRowSchema = z.object({
	ticket_id: z.string().uuid(),
	file_id: z.string().uuid(),
	/** Who attached it, or who copied the deliverable back. */
	added_by: z.string().uuid(),
	origin: TicketAttachmentOrigin,
	/** The approved submission a `deliverable` came from; `null` for an `attached` file. */
	source_submission_id: z.string().uuid().nullable(),
	created_at: z.string(),
});
export type TicketAttachmentRow = z.infer<typeof TicketAttachmentRowSchema>;
// #endregion

// #region Card shape
/**
 * One file on a ticket, as the Ticket Inspector's Attachments tab renders it: the hub's own
 * {@link AssetItemSchema}, so the tab mounts the same `/files` card and table, with who put it there
 * re-mandated as `sender` and how it got there as `origin`. `createdAt` is when it reached the ticket,
 * not when it was uploaded.
 */
export const TicketAttachmentSchema = AssetItemSchema.extend({
	/** Who attached it — for a copied deliverable, the client who copied it, never its freelancer. */
	sender: MessageSenderSchema,
	origin: TicketAttachmentOrigin,
});
export type TicketAttachment = z.infer<typeof TicketAttachmentSchema>;

/**
 * What one ticket save changes about its files: the ids added and removed since the inspector opened.
 * A diff, never the whole set, so a read that came back short can never detach what it did not show.
 */
export interface TicketAttachmentChange {
	attach: string[];
	detach: string[];
}

/**
 * The change between the files a ticket had when it was read and the files it has now, by
 * `files.items` id. A row with no registry asset behind it (`assetId` null — a fixture) changes
 * nothing.
 */
export function ticketAttachmentChange(
	before: readonly Pick<TicketAttachment, "assetId">[],
	after: readonly Pick<TicketAttachment, "assetId">[],
): TicketAttachmentChange {
	const ids = (list: readonly Pick<TicketAttachment, "assetId">[]) =>
		new Set(
			list.map((f) => f.assetId).filter((id): id is string =>
				typeof id === "string" && id.length > 0
			),
		);
	const was = ids(before);
	const now = ids(after);
	return {
		attach: [...now].filter((id) => !was.has(id)),
		detach: [...was].filter((id) => !now.has(id)),
	};
}

/**
 * The ticket's files with `incoming` assets added, as `sender` staged them: each asset once (by its
 * `files.items` id), the new ones first, never past {@link MAX_TICKET_ATTACHMENTS}. What the Attachments
 * tab holds until the ticket is saved; the save sends only the difference ({@link ticketAttachmentChange}).
 */
export function withTicketFiles(
	current: readonly TicketAttachment[],
	incoming: readonly AssetItem[],
	sender: MessageSender,
): TicketAttachment[] {
	const held = new Set(current.map((f) => f.assetId ?? f.id));
	const fresh: TicketAttachment[] = [];
	for (const asset of incoming) {
		const id = asset.assetId ?? asset.id;
		if (held.has(id)) continue;
		held.add(id);
		fresh.push({ ...asset, assetId: id, sender, origin: "attached" });
	}
	return [...fresh, ...current].slice(0, MAX_TICKET_ATTACHMENTS);
}
// #endregion

// #region The create modal's file list
/**
 * One of a source ticket's files as the create modal offers it, to tick into the new project. Only
 * files the creator can open are listed, which is what the create door checks again.
 */
export const LinkSourceFileSchema = z.object({
	/** The `files.items` id the create payload carries back (`ProjectLinkSource.fileIds`). */
	id: z.string().uuid(),
	name: z.string().min(1).max(200),
	kind: FileKind,
	/** Pre-formatted human size ("2.4 MB"), so SSR and the island agree. */
	sizeLabel: z.string().max(16),
});
export type LinkSourceFile = z.infer<typeof LinkSourceFileSchema>;

/**
 * The ticked file ids with `id` ticked or unticked: in the order `files` lists them, each once, never
 * past {@link MAX_CARRIED_FILES} — the create payload's `ProjectLinkSource.fileIds`.
 */
export function toggleCarriedFile(
	files: readonly Pick<LinkSourceFile, "id">[],
	carried: readonly string[],
	id: string,
	ticked: boolean,
): string[] {
	const next = new Set(carried);
	if (ticked) next.add(id);
	else next.delete(id);
	return files.map((f) => f.id).filter((fid) => next.has(fid)).slice(0, MAX_CARRIED_FILES);
}
// #endregion

// #region Copy-back
/**
 * Copy one approved submission's files back onto the ticket its project was spun off from. Addressed
 * like a review verdict: the project and stage from the URL, the submission inside that stage.
 */
export const CopyDeliverablesSchema = z.object({
	projectId: z.string().min(1).max(120),
	stageId: z.string().min(1).max(80),
	submissionId: z.string().min(1).max(120),
});
export type CopyDeliverables = z.infer<typeof CopyDeliverablesSchema>;

/** What a copy-back answers: how many files were newly copied, and the ticket they landed on. */
export const CopyDeliverablesResultSchema = z.object({
	copied: z.number().int().min(0),
	/** The source ticket's board address, so the confirmation can link to it. `null` if unreadable. */
	ticket: z.object({
		projectSlug: z.string().regex(slugPattern("project")),
		ticketSlug: z.string().regex(slugPattern("ticket")),
		title: z.string().min(1).max(200),
	}).nullable(),
});
export type CopyDeliverablesResult = z.infer<typeof CopyDeliverablesResultSchema>;
// #endregion
