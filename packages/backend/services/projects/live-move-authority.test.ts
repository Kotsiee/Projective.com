import { assertEquals } from "@std/assert";
import {
	answersDueDateProposal,
	canProposeDueDate,
	cardMoveFlags,
	NO_MOVE_AUTHORITY,
	type ViewerMoveAuthority,
} from "./live-move-authority.ts";
import { test } from "@projective/testing";

/**
 * live-move-authority_test — the board's per-card move and due-date flags (PM-WP6), from the viewer's
 * authority and the card's own facts, as the doors decide them.
 */

const MANAGER: ViewerMoveAuthority = {
	...NO_MOVE_AUTHORITY,
	isReviewer: true,
	canManageProjects: true,
};
const MEMBER: ViewerMoveAuthority = { ...NO_MOVE_AUTHORITY, isReviewer: true };

test("move flags: a freelancer on the project moves no unclaimed ticket (P5 (a))", () => {
	const flags = cardMoveFlags({ assigneeId: null, status: "todo" }, "u-free", NO_MOVE_AUTHORITY);
	assertEquals(flags, { canMove: false, moveTargets: { sameStage: [], otherStage: [] } });
	assertEquals(
		cardMoveFlags({ assigneeId: null, status: "todo" }, "u-client", MEMBER).canMove,
		true,
	);
});

test("move flags: the assignee moves their own work between its columns, nowhere else", () => {
	const flags = cardMoveFlags(
		{ assigneeId: "u-free", status: "in_progress" },
		"u-free",
		NO_MOVE_AUTHORITY,
	);
	assertEquals(flags.moveTargets.sameStage, ["todo", "in_review"]);
	assertEquals(flags.moveTargets.otherStage, []);
	assertEquals(
		cardMoveFlags({ assigneeId: "u-other", status: "in_progress" }, "u-free", NO_MOVE_AUTHORITY)
			.canMove,
		false,
	);
});

test("move flags: a member with review authority alone moves no claimed work (#596 (a))", () => {
	assertEquals(
		cardMoveFlags({ assigneeId: "u-free", status: "in_review" }, "u-member", MEMBER).canMove,
		false,
	);
	assertEquals(
		cardMoveFlags({ assigneeId: "u-free", status: "in_review" }, "u-owner", MANAGER).canMove,
		true,
	);
	// The #94 lock: the client side waits while the freelancer works it.
	assertEquals(
		cardMoveFlags({ assigneeId: "u-free", status: "in_progress" }, "u-owner", MANAGER).canMove,
		false,
	);
});

test("due date: either side of claimed work proposes, one person on both sides never does", () => {
	const ticket = { assigneeId: "u-free", status: "in_progress" as const, proposalWaiting: false };
	assertEquals(canProposeDueDate(ticket, "u-free", NO_MOVE_AUTHORITY), true);
	assertEquals(canProposeDueDate(ticket, "u-owner", MANAGER), true);
	assertEquals(canProposeDueDate(ticket, "u-member", MEMBER), false);
	assertEquals(canProposeDueDate(ticket, "u-free", MANAGER), false);
	assertEquals(
		canProposeDueDate({ ...ticket, proposalWaiting: true }, "u-free", NO_MOVE_AUTHORITY),
		false,
	);
	assertEquals(canProposeDueDate({ ...ticket, status: "todo" }, "u-free", NO_MOVE_AUTHORITY), true);
	assertEquals(
		canProposeDueDate({ ...ticket, status: "completed" }, "u-free", NO_MOVE_AUTHORITY),
		false,
	);
	assertEquals(
		canProposeDueDate({ ...ticket, assigneeId: null, status: "todo" }, "u-owner", MANAGER),
		false,
	);
});

test("due date: only the other side answers a proposal (#596 (c))", () => {
	const ticket = { assigneeId: "u-free" };
	const byFreelancer = { proposedBy: "u-free" };
	assertEquals(answersDueDateProposal(byFreelancer, ticket, "u-owner", MANAGER), true);
	assertEquals(answersDueDateProposal(byFreelancer, ticket, "u-member", MEMBER), false);
	assertEquals(answersDueDateProposal(byFreelancer, ticket, "u-free", NO_MOVE_AUTHORITY), false);
	const byClient = { proposedBy: "u-owner" };
	assertEquals(answersDueDateProposal(byClient, ticket, "u-free", NO_MOVE_AUTHORITY), true);
	assertEquals(answersDueDateProposal(byClient, ticket, "u-owner", MANAGER), false);
	assertEquals(answersDueDateProposal(byClient, ticket, "u-other-manager", MANAGER), false);
});
