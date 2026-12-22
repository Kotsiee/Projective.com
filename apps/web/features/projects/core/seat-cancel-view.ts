import type { SessionWorkspace } from "@projective/types/projects";

/**
 * seat-cancel-view — the pure, DOM-free words for the session sidebar's seat Cancel (audit S-22;
 * Decision #343, ruling C2 (b)).
 *
 * The server decides what cancelling would do (`get_session_workspace.membership.cancel`, from
 * `projects.fn_cancel_preview`, the rule the cancel door applies). This module only words it, and in
 * development previews the Dev Context Switcher's `sessionCancelWindow` over the real seat.
 */

/** The Dev Context Switcher's seat-cancel window (`DevSessionCancelWindow` in `dev-seam.ts`). */
export type SeatCancelWindowPreview =
	| "auto"
	| "refundable"
	| "grace"
	| "forfeit"
	| "provider_moved"
	| "dissent_exit"
	| "returned";

/** "Thu 17 Jul · 14:30 UTC": the sidebar's one time label (`session-model.ts` `sittingLabel`). */
function utcLabel(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
	const months = [
		"Jan",
		"Feb",
		"Mar",
		"Apr",
		"May",
		"Jun",
		"Jul",
		"Aug",
		"Sep",
		"Oct",
		"Nov",
		"Dec",
	];
	const hh = String(d.getUTCHours()).padStart(2, "0");
	const mm = String(d.getUTCMinutes()).padStart(2, "0");
	return `${days[d.getUTCDay()]} ${d.getUTCDate()} ${months[d.getUTCMonth()]} · ${hh}:${mm} UTC`;
}

// #region Preview
/**
 * The Dev Context Switcher's `sessionCancelWindow` over the viewer's own active seat: what its Cancel
 * states before the press (Decision #343, ruling C2 (b)). Only the stated outcome is previewed; the
 * cancel door still decides what happens to the money. A viewer with no active seat is left as is.
 */
export function previewSeatCancel(
	ws: SessionWorkspace,
	window: SeatCancelWindowPreview | undefined,
	now: number,
): SessionWorkspace {
	const m = ws.membership;
	if (!window || window === "auto" || !m || m.status !== "active") return ws;
	const terms = window === "refundable" ? "refund" : window;
	const graceEndsAt = window === "grace" ? new Date(now + 30 * 60_000).toISOString() : null;
	return { ...ws, membership: { ...m, cancel: { terms, graceEndsAt } } };
}

// #endregion

// #region Copy
/** What the seat's Cancel says before the press: the outcome, then why, in the session's own terms. */
export interface SeatCancelCopy {
	/** "Cancel my seat" (group) or "Cancel my booking" (1-1). */
	action: string;
	/** The section's name. */
	label: string;
	/** The outcome, in a few words: "Full refund", "The provider keeps the payment". */
	outcome: string;
	/** Why, in one sentence, naming the notice and, for a grace, when it runs out. */
	detail: string;
	/** The money goes back to the attendee in full. */
	refunds: boolean;
}

/**
 * The copy for the viewer's seat Cancel, from the SERVER's preview (`fn_cancel_preview`, the rule the
 * cancel door applies). This only words it: the outcome is never derived here. `null` when there is
 * nothing to cancel (every sitting has started, or no active seat), and for `provider_exit`, which only
 * a host is answered: this is the attendee's Cancel.
 */
export function seatCancelCopy(ws: SessionWorkspace): SeatCancelCopy | null {
	const m = ws.membership;
	const preview = m?.status === "active" ? m.cancel : null;
	if (!preview || preview.terms === "nothing" || preview.terms === "provider_exit") return null;
	const group = ws.kind === "group";
	const notice = ws.terms.cancelNoticeHours;
	const graceMins = ws.terms.lateBookingGraceMinutes;
	const grace = graceMins === 60 ? "hour's" : `${graceMins}-minute`;
	const base = {
		action: group ? "Cancel my seat" : "Cancel my booking",
		label: group ? "Your seat" : "Your booking",
	};
	switch (preview.terms) {
		case "refund":
			return {
				...base,
				outcome: "Full refund",
				detail: group
					? `The cohort's first session is more than ${notice} hours away.`
					: `Every session is more than ${notice} hours away.`,
				refunds: true,
			};
		case "grace":
			return {
				...base,
				outcome: `Full refund: inside your ${grace} grace`,
				detail: preview.graceEndsAt
					? `You booked inside the ${notice}-hour notice, so you can still cancel for a full refund until ${
						utcLabel(preview.graceEndsAt)
					}.`
					: `You booked inside the ${notice}-hour notice, so you can still cancel for a full refund for now.`,
				refunds: true,
			};
		case "provider_moved":
			return {
				...base,
				outcome: "Full refund: the provider moved it",
				detail: `The provider moved ${
					group ? "a session" : "this session"
				} inside the ${notice}-hour notice and you didn't agree to it, so you can cancel for a full refund until it starts.`,
				refunds: true,
			};
		case "dissent_exit":
			return {
				...base,
				outcome: "Part refund: the provider moved a session",
				detail:
					"The provider moved a session you didn't agree to, so you can leave before it: the sessions still to come are refunded, and the provider keeps those already held.",
				refunds: false,
			};
		case "returned":
			return {
				...base,
				outcome: "Nothing to refund: the seat goes back",
				detail:
					"You took this seat through a link, so it cost you nothing. Cancelling hands it back to the person who shared it.",
				refunds: false,
			};
		case "partial":
			return {
				...base,
				outcome: "Part refund",
				detail:
					`Sessions more than ${notice} hours away are refunded in full. The provider keeps the payment for any inside it.`,
				refunds: false,
			};
		case "forfeit":
			return {
				...base,
				outcome: "The provider keeps the payment",
				detail: group
					? `The cohort starts within ${notice} hours, or has started, so cancelling now pays the provider in full.`
					: `It starts within ${notice} hours, so cancelling now pays the provider in full.`,
				refunds: false,
			};
	}
}

// #endregion
