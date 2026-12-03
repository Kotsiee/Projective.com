import { DEFAULT_SESSION_TERMS } from "@projective/types/projects";
import type { ServiceViewExtra } from "@projective/types/explore";
import type { EntityArchetype } from "./entity-archetype.ts";

/**
 * The purchase card's key terms that are about the SHAPE of a booking and the money's protection
 * (`DESIGN_SYSTEM.md` §D.7.2 item 3), derived once so the card, the phone buy bar and the body's
 * session ledger cannot state them differently.
 *
 * # One fact, one row
 *
 * A session listing used to print the same fact twice — `Delivery: 6 × 45-minute sessions` over
 * `Format: 6 × 45 min sessions` — because one row read the seller's free-text delivery line and the
 * other the composed booking summary, and the "skip a duplicate" guard compared the two strings, which
 * never matched. The rows here are built from the STRUCTURED facts (`sessionCount`, `sessionMinutes`,
 * `sessionRolling`), so there is one row per fact by construction.
 *
 * # The protection is the format's own, never a blanket claim
 *
 * `PRODUCT_SPEC.md` protects the two escrowing formats differently, and the card says which:
 *
 * - a **pipeline** stage is held in escrow, released as the buyer approves the stage, and settles
 *   under **Fair Exit** if it ends early (§Stage Management 5);
 * - a **session** is protected by the 24-Hour Rule (§C. Financial Integrity): every sitting is its own
 *   escrow, refunded in full when cancelled outside the notice window and released automatically
 *   after it is held — Fair Exit is a stage mechanism and never applies to a sitting, and "released
 *   when you accept" is not how a sitting settles;
 * - a **group seat** is one transaction timed from the cohort's FIRST sitting.
 *
 * The notice window is the platform's seeded `session_cancel_notice_hours` ({@link
 * DEFAULT_SESSION_TERMS}), the value a missing parameter reads as in SQL too.
 */

// #region Types
/** One row of the card's summary ledger: a label, the fact, and an optional muted qualifier. */
export interface TermRow {
	label: string;
	value: string;
	note?: string;
}

/** The session facts a booking's shape is read from. */
export type SessionShapeFacts = Pick<
	ServiceViewExtra,
	"sessionCount" | "sessionMinutes" | "sessionRolling"
>;

/** How the money behind a purchase is protected, as a ledger row and as one sentence. */
export interface Protection {
	/** The ledger row's fact. */
	value: string;
	/** The ledger row's qualifier. */
	note: string;
	/** The same protection as one sentence — the phone buy bar's line. */
	sentence: string;
}
// #endregion

// #region Session shape
/**
 * The length and count of what one booking buys: `Sessions · 6 × 45 min`, `Session · 60 min`, or
 * `Sessions · 45 min each` for an ongoing listing. `null` without a session length, where the caller
 * falls back to the composed booking summary.
 */
export function sessionShapeRow(service: SessionShapeFacts | undefined): TermRow | null {
	const minutes = service?.sessionMinutes;
	if (!minutes) return null;
	if (service.sessionRolling) return { label: "Sessions", value: `${minutes} min each` };
	const count = service.sessionCount ?? 1;
	return count > 1
		? { label: "Sessions", value: `${count} × ${minutes} min` }
		: { label: "Session", value: `${minutes} min` };
}

/**
 * When the sittings of a 1-on-1 booking are chosen (§D.8.3): a block's session 1 at booking and the
 * rest then or after checkout; an ongoing listing one at a time. A single session states nothing — its
 * one time is chosen in the picker the primary opens, which is self-evident.
 *
 * It deliberately does not state a CADENCE ("fortnightly"): no listing carries one as data, only in
 * the seller's prose, and a ledger row is a term of the offer rather than a paraphrase of the pitch.
 */
export function sessionScheduleRow(service: SessionShapeFacts | undefined): TermRow | null {
	if (!service) return null;
	if (service.sessionRolling) {
		return { label: "Schedule", value: "One at a time", note: "No fixed number of sessions" };
	}
	const count = service.sessionCount ?? 1;
	return count > 1
		? {
			label: "Schedule",
			value: "Session 1 when you book",
			note: "The rest then or after checkout",
		}
		: null;
}
// #endregion

// #region Protection
/**
 * The protection a purchase of this archetype carries, or `null` where the platform makes no escrow
 * claim (a One-Off, a product).
 *
 * @param noticeHours the session cancellation-notice window; the seeded platform value by default.
 */
export function protectionFor(
	archetype: EntityArchetype,
	noticeHours: number = DEFAULT_SESSION_TERMS.cancelNoticeHours,
): Protection | null {
	switch (archetype) {
		case "pipeline":
			return {
				value: "Held in escrow · Fair Exit",
				note: "Released as you approve each stage",
				sentence:
					"Held in escrow and released as you approve each stage, with Fair Exit if a stage ends early.",
			};
		case "session":
			return {
				value: "Held in escrow",
				note: `Refundable until ${noticeHours}h before each session`,
				sentence:
					`Held in escrow per session, and refundable until ${noticeHours}h before each one.`,
			};
		case "cohort":
			return {
				value: "Held in escrow",
				note: `Refundable until ${noticeHours}h before the first session`,
				sentence: `Held in escrow, and refundable until ${noticeHours}h before the first session.`,
			};
		default:
			return null;
	}
}
// #endregion
