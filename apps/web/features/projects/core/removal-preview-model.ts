import { formatMoney } from "@projective/types/finance";
import type { RemovalPreview, RemovalTicketOutcome } from "../types/projects-types.ts";

/**
 * removal-preview-model — the sentences RemoveMemberDialog shows for each ticket a removal would
 * touch, from the server's preview (`projects.preview_remove_project_member`; PRODUCT_SPEC §Freelancer
 * Removal Mid-Ticket; PM-WP4b). Pure: the figures and the floors are the server's, formatted here, and
 * nothing is computed. A preview with no tickets (the stub path, or nothing held) leaves the dialog to
 * the roster's counts (`removalNotices`).
 *
 * @module
 */

// #region Lines
/** One ticket's line: its title, then what happens to its money. */
export interface RemovalLine {
	key: string;
	title: string;
	/** What happens to the money, in a sentence. */
	detail: string;
	/** Whether this ticket refuses the removal (a live dispute). */
	blocks: boolean;
}

function money(minor: number, currency: string | null): string {
	return currency ? formatMoney(minor, currency) : String(minor);
}

/** What one ticket's plan says. */
export function removalLineOf(t: RemovalTicketOutcome, contestHours: number): RemovalLine {
	const title = t.title.trim() || "Untitled ticket";
	const base = { key: t.ticketId, title, blocks: false };
	switch (t.outcome) {
		case "refund":
			return {
				...base,
				detail: `Work had not started: ${
					money(t.refundedMinor, t.currency)
				} comes back to you in full.`,
			};
		case "fair_exit":
			return {
				...base,
				detail: `In progress: it settles at its ${
					t.floorTier ?? 0
				}% floor after the ${contestHours}-hour contest window — ${
					money(t.paidMinor, t.currency)
				} to them, ${money(t.refundedMinor, t.currency)} back to you.`,
			};
		case "window_open":
			return { ...base, detail: "Already ended under Fair Exit: its contest window settles it." };
		case "dispute":
			return {
				...base,
				detail: "In a dispute: it settles through the dispute first.",
				blocks: true,
			};
		default:
			return { ...base, detail: "No escrow is held for it." };
	}
}

/** Every ticket's line, in the preview's order. */
export function removalLines(preview: RemovalPreview | null): RemovalLine[] {
	if (!preview) return [];
	return preview.tickets.map((t) => removalLineOf(t, preview.contestHours));
}

/**
 * The client's other doors, named once beneath the lines (ruling P2 (a)): paying more than a floor is
 * the ticket's own Fair Exit, contesting the work is a dispute, and stopping the whole engagement is
 * its Cancel.
 */
export const REMOVAL_RECOURSE =
	"To pay more than a floor, end that ticket under Fair Exit first. To contest the work, raise a dispute on it; to stop the whole engagement, cancel it.";
// #endregion
