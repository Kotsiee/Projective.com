import type { DevTicketHistory } from "@web/utils/dev-seam.ts";
import { type BoardCard, ticketDeletable } from "../types/projects-types.ts";

/**
 * ticket-delete-model — what the ticket menus' Delete says and what its confirmation explains
 * (PRODUCT_SPEC §Deletion Protocol; PM-WP4b). Pure. The answer is the card's server-stamped
 * `deletable` flag (`projects.fn_ticket_has_history`), never a client rule, and the door asks the
 * database again: this only decides the words. The Dev Context Switcher's `ticketHistory` axis forces
 * it client-side.
 *
 * @module
 */

// #region Mode
/** `delete` — nothing has happened to the ticket, so it goes; `archive` — it has history, so it stays. */
export type TicketDeleteMode = "delete" | "archive";

/**
 * Delete or Archive for one card: the server's flag, unless the dev `ticketHistory` axis forces every
 * ticket one way.
 */
export function ticketDeleteMode(
	card: Pick<BoardCard, "deletable">,
	forced: DevTicketHistory | undefined = "auto",
): TicketDeleteMode {
	if (forced === "untouched") return "delete";
	if (forced === "has_history") return "archive";
	return ticketDeletable(card) ? "delete" : "archive";
}

/** The menu row's label. */
export function ticketDeleteLabel(mode: TicketDeleteMode): string {
	return mode === "delete" ? "Delete ticket" : "Archive ticket";
}
// #endregion

// #region Confirmation copy
/** The confirmation's words for one mode. */
export interface TicketDeleteCopy {
	header: string;
	lead: string;
	/** What happens to the money, as the rule says it — present only for an archive. */
	money: readonly string[];
	accept: string;
	reject: string;
}

/**
 * The confirmation for Delete or Archive. An archive names the rule, not a figure: before work starts
 * every escrow comes back in full; once it is in progress it settles at its Fair Exit floor after the
 * contest window; and a client who wants to pay more ends it under Fair Exit first (ruling P2 (a)).
 */
export function ticketDeleteCopy(mode: TicketDeleteMode, title: string | null): TicketDeleteCopy {
	const name = title?.trim() ? `"${title.trim()}"` : "This ticket";
	if (mode === "delete") {
		return {
			header: "Delete this ticket?",
			lead:
				`${name} and its brief are removed from the board for good. Nobody has claimed or funded it, so no money moves.`,
			money: [],
			accept: "Delete ticket",
			reject: "Keep it",
		};
	}
	return {
		header: "Archive this ticket?",
		lead:
			`${name} has been claimed, funded or submitted against, so it is archived rather than deleted: it leaves the board, and its history, submissions and workload reports are kept.`,
		money: [
			"Before work started, any escrow held for it is refunded to you in full.",
			"Once work is in progress, it ends under its own Fair Exit at its floor, after the 48-hour contest window.",
			"To pay more than the floor, end it under Fair Exit first and pick a higher share.",
		],
		accept: "Archive ticket",
		reject: "Keep it",
	};
}
// #endregion
