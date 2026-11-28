import {
	type DeleteTicket,
	type DeleteTicketResult,
	TicketExitOutcome,
} from "@projective/types/projects";
import type { ReadActor } from "../read-actor.ts";
import { projectsDb, UUID_RE } from "./live-support.ts";
import { refusalFrom, type WriteOutcome, type WriteRefusal } from "./live-writes.ts";

/**
 * live-ticket-delete — the board's Delete ticket on the live path: one `projects.delete_ticket` call
 * under the caller's JWT. The door checks review authority (`can_review_project`, 42501), locks the row
 * and decides what Delete does (PM-WP4b): a ticket nothing has happened to is deleted, any other one is
 * archived after its money settles. This module only carries its answer back.
 *
 * @module
 */

/** The refusals the board words for itself. */
export const DELETE_REFUSAL = {
	notPermitted: {
		status: 403,
		message: "Only the client can delete a ticket.",
		errors: { ticket: "not_permitted" },
	},
	disputed: {
		status: 409,
		message: "This ticket is in a dispute. It can leave the board once the dispute settles.",
		errors: { ticket: "disputed" },
	},
	archived: {
		status: 409,
		message: "This ticket is already archived.",
		errors: { ticket: "archived" },
	},
} as const satisfies Record<string, WriteRefusal>;

/** `projects.delete_ticket`'s jsonb answer. */
interface DeleteTicketRow {
	ticket_id: string;
	outcome: "deleted" | "archived";
	settlement?: string | null;
	refunded_cents?: number | string | null;
	paid_cents?: number | string | null;
	currency?: string | null;
	floor_tier?: number | string | null;
	ends_at?: string | null;
}

/** Postgres numerics arrive as numbers or strings through PostgREST. */
function int(value: number | string | null | undefined): number {
	const n = typeof value === "string" ? Number(value) : value;
	return typeof n === "number" && Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** The door's row onto the wire shape. */
export function deleteTicketResultOf(row: DeleteTicketRow): DeleteTicketResult {
	const settlement = TicketExitOutcome.safeParse(row.settlement);
	const floor = row.floor_tier === null || row.floor_tier === undefined
		? null
		: int(row.floor_tier);
	return {
		ticketId: row.ticket_id,
		outcome: row.outcome,
		settlement: row.outcome === "archived" && settlement.success ? settlement.data : null,
		refundedMinor: Math.max(0, int(row.refunded_cents)),
		paidMinor: Math.max(0, int(row.paid_cents)),
		currency: row.currency ? row.currency.toUpperCase() : null,
		floorTier: floor,
		endsAt: row.ends_at ?? null,
	};
}

/** `projects.delete_ticket` — `null` when the ticket is not one the caller can address. */
export async function deleteTicketRow(
	actor: ReadActor & { accessToken: string },
	input: DeleteTicket,
): Promise<WriteOutcome<DeleteTicketResult>> {
	if (!UUID_RE.test(input.ticketId)) return null;
	const { data, error } = await projectsDb(actor).rpc("delete_ticket", {
		p_ticket_id: input.ticketId,
	});
	if (!error) return { data: deleteTicketResultOf(data as DeleteTicketRow) };
	if (error.code === "P0002") return null;
	if (error.code === "42501") return { refusal: DELETE_REFUSAL.notPermitted };
	if (error.code === "PD409") return { refusal: DELETE_REFUSAL.disputed };
	if (error.code === "55000") return { refusal: DELETE_REFUSAL.archived };
	return { refusal: refusalFrom(error.message, "ticket") };
}
