import type { TicketStatus } from "./board.ts";

/**
 * projects.work-status — the named ticket-status sets, the ONE list of each in TypeScript (Decision
 * #338, ruling P5 (e) = Decision #341 flag (n)). A dependency-free leaf: `board.ts` re-exports every
 * name, and `workload.ts`, which `board.ts` imports, reads them here without a cycle. The capacity set
 * that also holds `reported_hidden` is `HELD_TICKET_STATUSES` (`board.ts`), a different set: keep the
 * two apart.
 */

// #region Sets
/**
 * The ticket statuses that are work: entering one from outside them needs a held escrow (#165), and a
 * ticket in one holds its freelancer.
 */
export const WORK_STATUSES: ReadonlySet<TicketStatus> = new Set([
	"claimed",
	"in_progress",
	"in_review",
]);

/**
 * The two "somebody is working this right now" statuses: a CLAIMED ticket in one is work-locked
 * (`ticketWorkLocked`). A subset of {@link WORK_STATUSES}, without `in_review`, where the work has been
 * handed back.
 */
export const WORK_LOCKED_STATUSES: ReadonlySet<TicketStatus> = new Set(["claimed", "in_progress"]);
// #endregion

// #region Predicates
/** Whether a status, as a row or a move names it, is one of {@link WORK_STATUSES}. */
export function isWorkStatus(status: string | null | undefined): boolean {
	return (WORK_STATUSES as ReadonlySet<string | null | undefined>).has(status);
}

/** Whether a status, as a row or a move names it, is one of {@link WORK_LOCKED_STATUSES}. */
export function isWorkLockedStatus(status: string | null | undefined): boolean {
	return (WORK_LOCKED_STATUSES as ReadonlySet<string | null | undefined>).has(status);
}
// #endregion
