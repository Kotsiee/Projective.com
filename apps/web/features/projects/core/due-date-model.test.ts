/// <reference lib="dom" />
import { assertEquals } from "@std/assert";
import type { BoardCard, DueDateProposal } from "@projective/types/projects";
import {
	canSendDueDateProposal,
	dayLabel,
	dueDateProposalFacts,
	dueDateProposalSentence,
	forceDueDateProposal,
	proposalNeedsStage,
} from "./due-date-model.ts";
import { test } from "@projective/testing";

/** due-date-model_test — the ticket view's due-date agreement, pure half (PM-WP6 step 7). */

const PROPOSAL: DueDateProposal = {
	date: "2030-06-20",
	stageId: "stage-design",
	currentDate: "2030-06-10",
	proposedBy: {
		id: "u-ada",
		name: "Ada Lovelace",
		handle: "ada",
		avatar: null,
	} as DueDateProposal["proposedBy"],
	proposedAt: "2030-06-01T09:00:00.000Z",
	note: "The brief grew.",
	side: "freelancer",
	viewerAnswers: true,
};

test("due date: a day reads as the board writes dates, in UTC", () => {
	assertEquals(dayLabel("2030-06-20"), "20 Jun 2030");
	assertEquals(dayLabel("2030-01-05T23:00:00Z"), "5 Jan 2030");
	assertEquals(dayLabel(null), null);
	assertEquals(dayLabel("soon"), null);
});

test("due date: the proposal is one meta line — what, to when, from when, who and when", () => {
	assertEquals(dueDateProposalFacts(PROPOSAL, "Design"), [
		"Date proposal",
		"Design",
		"20 Jun 2030",
		"now 10 Jun 2030",
		"Proposed 1 Jun by Ada Lovelace",
	]);
	assertEquals(
		dueDateProposalFacts({
			...PROPOSAL,
			stageId: null,
			currentDate: null,
			proposedBy: null,
			side: "client",
		}, null)
			.slice(1),
		["Whole ticket", "20 Jun 2030", "no date yet", "Proposed 1 Jun by the client"],
	);
});

test("due date: the sentence says what the reader does next, or who answers", () => {
	assertEquals(
		dueDateProposalSentence(PROPOSAL).startsWith("The freelancer proposes a new date."),
		true,
	);
	assertEquals(
		dueDateProposalSentence({ ...PROPOSAL, viewerAnswers: false }).startsWith(
			"Waiting for the client",
		),
		true,
	);
	assertEquals(
		dueDateProposalSentence({ ...PROPOSAL, side: "client", viewerAnswers: false }).startsWith(
			"Waiting for the freelancer",
		),
		true,
	);
});

test("due date: the form sends a date from today on, with its stage when one is asked", () => {
	const base = {
		date: "2030-06-20",
		stageId: "s1",
		needsStage: true,
		busy: false,
		todayIso: "2030-06-01T10:00:00Z",
	};
	assertEquals(canSendDueDateProposal(base), true);
	assertEquals(canSendDueDateProposal({ ...base, date: "2030-05-31" }), false);
	assertEquals(canSendDueDateProposal({ ...base, date: "2030-06-01" }), true);
	assertEquals(canSendDueDateProposal({ ...base, stageId: null }), false);
	assertEquals(canSendDueDateProposal({ ...base, stageId: null, needsStage: false }), true);
	assertEquals(canSendDueDateProposal({ ...base, busy: true }), false);
	assertEquals(canSendDueDateProposal({ ...base, date: null }), false);
});

const card = (
	stages: { stageId: string; dueAt?: string | null }[],
	extra: Partial<BoardCard> = {},
) =>
	({
		id: "t1",
		dueDate: "2030-06-10T00:00:00Z",
		stages: stages.map((s) => ({ name: s.stageId, ...s })),
		dueDateProposal: null,
		canProposeDueDate: true,
		...extra,
	}) as unknown as BoardCard;

test("due date: a ticket dated by its stages names a stage; one dated as a whole does not", () => {
	assertEquals(proposalNeedsStage(card([{ stageId: "a", dueAt: "2030-06-10" }])), true);
	assertEquals(proposalNeedsStage(card([{ stageId: "a" }])), false);
	assertEquals(proposalNeedsStage(card([])), false);
});

test("due date: the dev axis forces the proposal as its proposer or its answerer reads it", () => {
	const plain = card([{ stageId: "a" }]);
	assertEquals(forceDueDateProposal(plain, undefined, true), plain);
	assertEquals(forceDueDateProposal(plain, "auto", true), plain);
	const none = forceDueDateProposal(card([], { dueDateProposal: PROPOSAL }), "none", true);
	assertEquals([none.dueDateProposal, none.canProposeDueDate], [null, false]);

	const toClient = forceDueDateProposal(plain, "proposed_to_viewer", true).dueDateProposal!;
	assertEquals([toClient.side, toClient.viewerAnswers, toClient.stageId], [
		"freelancer",
		true,
		null,
	]);
	const byFreelancer = forceDueDateProposal(
		card([{ stageId: "a", dueAt: "2030-07-01" }]),
		"proposed_by_viewer",
		false,
	).dueDateProposal!;
	assertEquals([
		byFreelancer.side,
		byFreelancer.viewerAnswers,
		byFreelancer.stageId,
		byFreelancer.currentDate,
	], [
		"freelancer",
		false,
		"a",
		"2030-07-01",
	]);
});
