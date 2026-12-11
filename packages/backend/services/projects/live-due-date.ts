import type { ReadActor } from "../read-actor.ts";
import { projectsDb, UUID_RE } from "./live-support.ts";
import { refusalFrom, type WriteOutcome, type WriteRefusal } from "./live-writes.ts";
import { screenSurface, surfacePorts } from "../messaging/surface-screen.ts";

/**
 * live-due-date — the due-date agreement's two doors (PM-WP6 step 6; Decision #338, ruling P5 (c);
 * Decision #596 (b), (c)), in the caller's own JWT. `projects.propose_ticket_due_date` and
 * `projects.answer_ticket_due_date` decide who may act and what moves; this module only maps their
 * answers onto {@link WriteOutcome}s the service turns into HTTP.
 */

/** The refusals in the board's words, keyed by what went wrong. */
export const DUE_DATE_REFUSAL = {
	notParty: {
		status: 403,
		message:
			"Only the freelancer working this ticket or the client's project managers change its date.",
		errors: { ticket: "not_permitted" },
	},
	notOpen: {
		status: 409,
		message:
			"A date is agreed while a freelancer works the ticket; before the claim the client sets it.",
		errors: { ticket: "not_open" },
	},
	waiting: {
		status: 409,
		message: "A date proposal is already waiting for an answer on this ticket.",
		errors: { ticket: "proposal_waiting" },
	},
	nothingWaiting: {
		status: 409,
		message: "There is no date proposal waiting on this ticket.",
		errors: { ticket: "no_proposal" },
	},
	disputed: {
		status: 409,
		message: "This ticket is in a dispute; its date can change once the dispute settles.",
		errors: { ticket: "disputed" },
	},
} as const satisfies Record<string, WriteRefusal>;

/** One door's error onto a refusal; `null` for a ticket the caller cannot address (P0002). */
function refusalOf(error: { code?: string; message: string }): WriteOutcome<never> {
	if (error.code === "P0002") return null;
	if (error.code === "42501") {
		return {
			refusal: {
				...DUE_DATE_REFUSAL.notParty,
				message: error.message || DUE_DATE_REFUSAL.notParty.message,
			},
		};
	}
	if (error.code === "PS409") return { refusal: DUE_DATE_REFUSAL.waiting };
	if (error.code === "PD409") return { refusal: DUE_DATE_REFUSAL.disputed };
	if (error.code === "55000") {
		return {
			refusal: error.message.includes("no date proposal waiting")
				? DUE_DATE_REFUSAL.nothingWaiting
				: { status: 409, message: error.message, errors: { ticket: "not_open" } },
		};
	}
	if (error.code === "22023") {
		return { refusal: { status: 422, message: error.message, errors: { date: "invalid" } } };
	}
	return { refusal: refusalFrom(error.message, "date") };
}

/** `projects.propose_ticket_due_date` — the ticket's id once proposed. */
export async function proposeDueDateRow(
	actor: ReadActor & { accessToken: string },
	input: { ticketId: string; stageId: string | null; date: string; note?: string },
): Promise<WriteOutcome<string>> {
	if (!UUID_RE.test(input.ticketId)) return null;
	if (input.stageId !== null && !UUID_RE.test(input.stageId)) {
		return {
			refusal: {
				status: 422,
				message: "Name a stage of this ticket.",
				errors: { stageId: "invalid" },
			},
		};
	}
	// Tier 1 (T&S P2c): the note the other side reads is refused while the project is protected if it
	// carries a contact or payment detail; Tier 2 masks the rest.
	const leaked = await screenSurface(
		[{ field: "note", text: input.note }],
		surfacePorts(actor, "ticket", "ticket", input.ticketId),
	);
	if (leaked) return { refusal: leaked };
	const { error } = await projectsDb(actor).rpc("propose_ticket_due_date", {
		p_ticket_id: input.ticketId,
		p_stage_id: input.stageId,
		p_due_date: input.date,
		p_note: input.note ?? null,
	});
	if (!error) return { data: input.ticketId };
	return refusalOf(error);
}

/** `projects.answer_ticket_due_date` — whether the date moved. */
export async function answerDueDateRow(
	actor: ReadActor & { accessToken: string },
	input: { ticketId: string; accept: boolean },
): Promise<WriteOutcome<{ accepted: boolean }>> {
	if (!UUID_RE.test(input.ticketId)) return null;
	const { error } = await projectsDb(actor).rpc("answer_ticket_due_date", {
		p_ticket_id: input.ticketId,
		p_accept: input.accept,
	});
	if (!error) return { data: { accepted: input.accept } };
	return refusalOf(error);
}
