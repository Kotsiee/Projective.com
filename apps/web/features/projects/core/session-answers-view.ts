import type { SessionBooking, SessionWorkspace } from "@projective/types/projects";

/**
 * session-answers-view — the words the host's answers section says about each booking (SessionAnswers;
 * MK-55, Decision #752). Pure, so the sentences are pinned by `session-answers-view.test.ts`; dates in
 * UTC and `en-GB` so the server's render and the island's agree.
 */

// #region Copy
/** The section's heading: one client on a 1-1, the attendees on a group session. */
export function answersHeading(kind: SessionWorkspace["kind"]): string {
	return kind === "group" ? "What your attendees told you" : "What your client told you";
}

/** The line under the heading. */
export const ANSWERS_LEDE =
	"Their answers to your listing's questions, with contact and payment details hidden.";

/** `3 Oct`, read in UTC. */
function shortDay(iso: string): string | null {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return null;
	return at.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** The meta line under a booking's name: its seats, whose link it came through, when, and if it is over. */
export function bookingMeta(booking: SessionBooking): string {
	const parts: string[] = [];
	if (booking.sharedBy) parts.push(`Seat shared by ${booking.sharedBy}`);
	else parts.push(booking.seats === 1 ? "1 seat" : `${booking.seats} seats`);
	const day = shortDay(booking.bookedAt);
	if (day) parts.push(`${booking.sharedBy ? "claimed" : "booked"} ${day}`);
	if (booking.status === "completed") parts.push("finished");
	return parts.join(" · ");
}

/**
 * Why a booking shows no answers, or `null` when it shows them: a holder under 18, a seat claimed
 * through someone else's link (whose answers stand for it), or nothing answered.
 */
export function bookingNote(booking: SessionBooking): string | null {
	if (booking.withheld) return "Answers from an account under 18 are not shown.";
	if (booking.sharedBy) return `${booking.sharedBy}'s answers cover this seat.`;
	if (booking.answers.length === 0) return "No answers given.";
	return null;
}
// #endregion
