import { assert, assertEquals } from "@std/assert";
import type { AssetItem } from "../files/assets.ts";
import { MAX_CARRIED_FILES, ProjectLinkSourceSchema } from "./create.ts";
import type { MessageSender } from "./messages.ts";
import {
	CopyDeliverablesResultSchema,
	LinkSourceFileSchema,
	MAX_TICKET_ATTACHMENTS,
	type TicketAttachment,
	ticketAttachmentChange,
	TicketAttachmentOrigin,
	TicketAttachmentRowSchema,
	toggleCarriedFile,
	withTicketFiles,
} from "./ticket-files.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

/*
 * A ticket's own files and the two linked-project file flows (Decision #679). The save sends a diff,
 * never the set, and the create payload carries only what was ticked: both are pinned here, with the
 * row schema's columns against the migration that defines them.
 */

// #region Fixtures
const A = "a1111111-1111-4111-8111-111111111111";
const B = "b2222222-2222-4222-8222-222222222222";
const C = "c3333333-3333-4333-8333-333333333333";
const ME: MessageSender = { id: "viewer", name: "You", avatar: null, handle: null };

/** Only the fields the helpers read; the rest of an asset is irrelevant to them. */
function asset(id: string, name = id.slice(0, 4)): AssetItem {
	return { id, assetId: id, name } as unknown as AssetItem;
}
function held(id: string): TicketAttachment {
	return { ...asset(id), sender: ME, origin: "attached" } as TicketAttachment;
}
function uuid(n: number): string {
	return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}
// #endregion

// #region The save's diff
test("a save sends only the files added and removed since the ticket was read", () => {
	assertEquals(ticketAttachmentChange([held(A), held(B)], [held(B), held(C)]), {
		attach: [C],
		detach: [A],
	});
});

test("an unchanged set, or a reordered one, changes nothing", () => {
	assertEquals(ticketAttachmentChange([held(A), held(B)], [held(B), held(A)]), {
		attach: [],
		detach: [],
	});
	assertEquals(ticketAttachmentChange([], []), { attach: [], detach: [] });
});

test("a row with no registry asset behind it is never attached or detached", () => {
	const fixture = { assetId: null } as Pick<TicketAttachment, "assetId">;
	assertEquals(ticketAttachmentChange([fixture], []), { attach: [], detach: [] });
	assertEquals(ticketAttachmentChange([], [fixture, held(A)]), { attach: [A], detach: [] });
});
// #endregion

// #region Staging in the tab
test("staged files come first, once each, as attached by the viewer", () => {
	const next = withTicketFiles([held(A)], [asset(B), asset(A), asset(B)], ME);
	assertEquals(next.map((f) => f.assetId), [B, A]);
	assertEquals(next[0].origin, "attached");
	assertEquals(next[0].sender, ME);
});

test("an asset without its own assetId is staged under its id", () => {
	const bare = { id: C, assetId: undefined, name: "brief.pdf" } as unknown as AssetItem;
	assertEquals(withTicketFiles([], [bare], ME)[0].assetId, C);
});

test("staging never takes a ticket past its ceiling", () => {
	const full = Array.from({ length: MAX_TICKET_ATTACHMENTS }, (_, i) => held(uuid(i)));
	const next = withTicketFiles(full, [asset(A)], ME);
	assertEquals(next.length, MAX_TICKET_ATTACHMENTS);
});
// #endregion

// #region Files to share on a linked create
test("ticking keeps the ticket's order, and unticking removes only that file", () => {
	const files = [{ id: A }, { id: B }, { id: C }];
	assertEquals(toggleCarriedFile(files, [], C, true), [C]);
	assertEquals(toggleCarriedFile(files, [C], A, true), [A, C]);
	assertEquals(toggleCarriedFile(files, [A, C], A, false), [C]);
});

test("a tick against a file no longer listed is dropped", () => {
	assertEquals(toggleCarriedFile([{ id: A }], [B], A, true), [A]);
});

test("no more than the create door's cap is ever carried", () => {
	const files = Array.from({ length: MAX_CARRIED_FILES + 2 }, (_, i) => ({ id: uuid(i) }));
	const all = files.reduce<string[]>((ids, f) => toggleCarriedFile(files, ids, f.id, true), []);
	assertEquals(all.length, MAX_CARRIED_FILES);
});

test("files travel only with a ticket, and only as many as the cap", () => {
	const link = { projectSlug: "prj-p2pe33ne23", ticketSlug: "tkt-t2cket2345" };
	assert(ProjectLinkSourceSchema.safeParse({ ...link, fileIds: [A, B] }).success);
	assert(
		!ProjectLinkSourceSchema.safeParse({ projectSlug: link.projectSlug, fileIds: [A] }).success,
	);
	assert(ProjectLinkSourceSchema.safeParse({ projectSlug: link.projectSlug, fileIds: [] }).success);
	const many = Array.from({ length: MAX_CARRIED_FILES + 1 }, (_, i) => uuid(i));
	assert(!ProjectLinkSourceSchema.safeParse({ ...link, fileIds: many }).success);
	assert(!ProjectLinkSourceSchema.safeParse({ ...link, fileIds: ["not-a-uuid"] }).success);
});

test("a file offered to share is addressed by its files.items uuid", () => {
	const file = { id: A, name: "brief.pdf", kind: "doc", sizeLabel: "2.4 MB" };
	assert(LinkSourceFileSchema.safeParse(file).success);
	assert(!LinkSourceFileSchema.safeParse({ ...file, id: "fil-abc" }).success);
});
// #endregion

// #region Copy-back
test("a copy-back's ticket is addressed by slugs, never a uuid (#88)", () => {
	const ticket = { projectSlug: "prj-p2pe33ne23", ticketSlug: "tkt-t2cket2345", title: "Logo" };
	assert(CopyDeliverablesResultSchema.safeParse({ copied: 2, ticket }).success);
	assert(CopyDeliverablesResultSchema.safeParse({ copied: 0, ticket: null }).success);
	assert(
		!CopyDeliverablesResultSchema.safeParse({ copied: 1, ticket: { ...ticket, ticketSlug: A } })
			.success,
	);
	assert(!CopyDeliverablesResultSchema.safeParse({ copied: -1, ticket: null }).success);
});
// #endregion

// #region Row ⇄ migration
const TABLES_SQL = new URL(
	"../../../supabase/migrations/00000015_tables_projects.sql",
	import.meta.url,
);

test("the row schema names every column of projects.ticket_attachments, and only those", async () => {
	const sql = (await readFile(TABLES_SQL, "utf8")).replace(/\r\n/g, "\n");
	const start = sql.indexOf("CREATE TABLE projects.ticket_attachments");
	assert(start >= 0, "projects.ticket_attachments is no longer defined in 00000015");
	const body = sql.slice(start, sql.indexOf("\n);", start));
	const columns = [...body.matchAll(/^\s{4}([a-z_]+)\s+(?:uuid|text|timestamp)/gm)].map((m) =>
		m[1]
	);
	assertEquals(columns.sort(), Object.keys(TicketAttachmentRowSchema.shape).sort());
});

test("the origin enum matches the column's CHECK", async () => {
	const sql = (await readFile(TABLES_SQL, "utf8")).replace(/\r\n/g, "\n");
	const start = sql.indexOf("CREATE TABLE projects.ticket_attachments");
	const body = sql.slice(start, sql.indexOf("\n);", start));
	for (const origin of TicketAttachmentOrigin.options) {
		assert(body.includes(`'${origin}'`), `origin '${origin}' is not in the CHECK`);
	}
});
// #endregion
