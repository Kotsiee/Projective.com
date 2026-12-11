import {
	type CalendarEvent,
	type CallMove,
	type CallSide,
	type CallStatus,
	DEFAULT_RESCHEDULE_WINDOWS,
} from "@projective/types/scheduling";
import type { DevDiscoveryCall } from "@web/utils/dev-seam.ts";

/**
 * call-view — where a discovery call stands for the person looking at it, and the one thing to know
 * before they press anything.
 *
 * The moves themselves come from the server's read ({@link CalendarEvent.callMoves}); this only words
 * them, so the modal states the lockout before the press rather than after it. The Dev Context
 * Switcher's `discoveryCall` axis replaces the read's answer here, in the browser, and every door
 * still judges the move.
 */

/** What the modal draws for a call. */
export interface CallView {
	status: CallStatus;
	side: CallSide;
	moves: CallMove[];
	/** A paid consultation: paid at request and held until after the call (Decision #343, ruling C1). */
	paid: boolean;
	/** One line beside the actions, or `null` when there is nothing to add. */
	note: string | null;
}

/** The simulated answer for each state of the `discoveryCall` axis. */
const DEV_CALLS: Record<Exclude<DevDiscoveryCall, "auto">, Omit<CallView, "note">> = {
	proposed_host: {
		status: "proposed",
		side: "host",
		moves: ["confirm", "propose", "decline"],
		paid: false,
	},
	proposed_requester: {
		status: "proposed",
		side: "requester",
		moves: ["propose", "cancel"],
		paid: false,
	},
	confirmed: { status: "confirmed", side: "requester", moves: ["propose", "cancel"], paid: false },
	no_show_claimable: {
		status: "confirmed",
		side: "host",
		moves: ["cancel", "no_show"],
		paid: false,
	},
	expired: { status: "expired", side: "requester", moves: [], paid: false },
	paid_held: { status: "proposed", side: "requester", moves: ["propose", "cancel"], paid: true },
	paid_refunded: { status: "declined", side: "requester", moves: [], paid: true },
};

function noteFor(
	view: Omit<CallView, "note">,
	passed: boolean,
	lockoutHours: number,
): string | null {
	const { status, moves, paid } = view;
	// A paid call's money is held from the request and refunded in full if it is not accepted; once
	// agreed it settles as a session does (Decision #343, ruling C1).
	if (paid && status === "declined") return "Declined, so your payment was refunded in full.";
	if (paid && status === "expired") {
		return "Nobody confirmed it in time, so your payment was refunded in full.";
	}
	if (status === "proposed") {
		if (moves.includes("confirm")) {
			return paid
				? "Paid and held until after the call. Declining refunds it in full."
				: "Confirm this time, or offer another.";
		}
		if (passed) return null;
		return paid
			? "Paid and held until after the call. It's refunded in full if it isn't accepted."
			: "Waiting for the other person to confirm.";
	}
	if (status === "confirmed") {
		if (moves.includes("no_show")) return "If they have not joined, you can report a no-show.";
		if (moves.includes("propose")) {
			return `A new time needs at least ${lockoutHours} hours' notice.`;
		}
		if (moves.includes("cancel")) {
			return `Too close to move: under ${lockoutHours} hours away.`;
		}
		return null;
	}
	if (status === "expired") return "This request expired before anyone confirmed it.";
	// An ended call says how it ended, so the modal never goes quiet after the last press.
	if (status === "no_show") return "Reported as a no-show. It stays on the call's record.";
	if (status === "declined") return "This call was declined.";
	if (status === "cancelled") return "This call was cancelled.";
	return null;
}

/** The view of a call, or `null` for an event that is not one. */
export function callViewOf(
	event: CalendarEvent,
	dev: DevDiscoveryCall,
	nowMs: number,
): CallView | null {
	if (!event.callId || !event.callStatus || !event.callSide) return null;
	const view: Omit<CallView, "note"> = dev === "auto"
		? {
			status: event.callStatus,
			side: event.callSide,
			moves: event.callMoves ?? [],
			paid: event.callType === "paid",
		}
		: DEV_CALLS[dev];
	// The call's own lockout (`lockoutHoursFor`): 12 hours on a courtesy call, the money window on a paid one.
	const lockoutHours = (event.rescheduleWindows ?? DEFAULT_RESCHEDULE_WINDOWS).lockoutHours;
	return { ...view, note: noteFor(view, nowMs >= event.start, lockoutHours) };
}
