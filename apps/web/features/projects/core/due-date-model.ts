import type { DevDueDateProposal } from "@web/utils/dev-seam.ts";
import type { BoardCard, DueDateProposal } from "@projective/types/projects";

/**
 * due-date-model — the pure half of a claimed ticket's due-date agreement in the ticket view (PM-WP6
 * step 7; Decision #338, ruling P5 (c); Decision #596 (b), (c)): the proposal's meta line, the reader's
 * sentence, the form's readiness, and the card the view reads under the `dueDateProposal` dev axis.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `YYYY-MM-DD` (or an ISO instant) as "20 Jun 2030", in UTC like the doors; `null` for nothing. */
export function dayLabel(value: string | null | undefined): string | null {
	if (!value) return null;
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
	if (!m) return null;
	const month = MONTHS[Number(m[2]) - 1];
	return month ? `${Number(m[3])} ${month} ${m[1]}` : null;
}

/** An ISO instant as "12 Nov", for when a proposal was made. */
function shortDay(iso: string): string | null {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return null;
	return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}`;
}

/**
 * The proposal as one meta line: what it moves, to when, from when, and who proposed it when —
 * "Date proposal · Design · 20 Jun 2030 · now 10 Jun 2030 · Proposed 12 Nov by Ada Lovelace". Plain
 * middot text, never tags; the dates are `tabular-nums` in the stylesheet.
 */
export function dueDateProposalFacts(
	proposal: DueDateProposal,
	stageName: string | null,
): string[] {
	const facts = ["Date proposal"];
	facts.push(proposal.stageId ? stageName ?? "One stage" : "Whole ticket");
	facts.push(dayLabel(proposal.date) ?? proposal.date);
	const now = dayLabel(proposal.currentDate);
	facts.push(now ? `now ${now}` : "no date yet");
	const when = shortDay(proposal.proposedAt);
	const who = proposal.proposedBy?.name ??
		(proposal.side === "client" ? "the client" : "the freelancer");
	facts.push(when ? `Proposed ${when} by ${who}` : `Proposed by ${who}`);
	return facts;
}

/** The reader's one sentence about a waiting proposal: what they do next, or who answers it. */
export function dueDateProposalSentence(proposal: DueDateProposal): string {
	if (proposal.viewerAnswers) {
		return proposal.side === "client"
			? "The client proposes a new date. Accept it to move the date, or decline it to keep the one you agreed."
			: "The freelancer proposes a new date. Accept it to move the date, or decline it to keep the one you agreed.";
	}
	return proposal.side === "client"
		? "Waiting for the freelancer to accept or decline it. The date stays as it is until then."
		: "Waiting for the client to accept or decline it. The date stays as it is until then.";
}

/** Whether the proposal form may be sent: a date from today on (UTC), and a stage when one is asked. */
export function canSendDueDateProposal(input: {
	date: string | null;
	stageId: string | null;
	needsStage: boolean;
	busy: boolean;
	todayIso: string;
}): boolean {
	if (input.busy || !input.date || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return false;
	if (input.date < input.todayIso.slice(0, 10)) return false;
	return !input.needsStage || input.stageId !== null;
}

/** Whether a ticket's proposal names a stage: it is dated by its stages (any stage carries a date). */
export function proposalNeedsStage(card: Pick<BoardCard, "stages">): boolean {
	return card.stages.some((s) => Boolean(s.dueAt));
}

/** The stand-in proposal the dev axis forces onto a ticket. */
const DEV_PROPOSAL: Omit<DueDateProposal, "viewerAnswers" | "side"> = {
	date: "2030-06-20",
	stageId: null,
	currentDate: "2030-06-10",
	proposedBy: null,
	proposedAt: "2030-06-01T09:00:00.000Z",
	note: "The brief grew by a round of review.",
};

/**
 * The card the due-date surfaces read under the `dueDateProposal` dev axis. `auto` (or absent) is the
 * server's card; `none` strips any proposal and the offer to make one; `proposed_by_viewer` shows a
 * proposal the viewer made, waiting on the other side; `proposed_to_viewer` one waiting on the viewer.
 * Client-side only: the doors ask the database, so answering a forced proposal it does not hold is
 * refused there.
 */
export function forceDueDateProposal(
	card: BoardCard,
	forced: DevDueDateProposal | undefined,
	viewerIsClient: boolean,
): BoardCard {
	if (!forced || forced === "auto") return card;
	if (forced === "none") return { ...card, dueDateProposal: null, canProposeDueDate: false };
	const toViewer = forced === "proposed_to_viewer";
	// The proposer's side: the viewer's own when they made it, the other one when it waits on them.
	const viewerSide = viewerIsClient ? "client" : "freelancer";
	const otherSide = viewerIsClient ? "freelancer" : "client";
	const stage = proposalNeedsStage(card) ? card.stages[0] ?? null : null;
	return {
		...card,
		canProposeDueDate: false,
		dueDateProposal: {
			...DEV_PROPOSAL,
			stageId: stage?.stageId ?? null,
			currentDate: stage?.dueAt?.slice(0, 10) ?? card.dueDate?.slice(0, 10) ??
				DEV_PROPOSAL.currentDate,
			side: toViewer ? otherSide : viewerSide,
			viewerAnswers: toViewer,
		},
	};
}
