import { assertEquals } from "@std/assert";
import { type BoardCard, BoardCardSchema, type BoardColumn } from "@projective/types/projects";
import { cardCanMove, cardMoveTargets, DROP_REFUSAL, moveRuleRefusal } from "./board-model.ts";
import { test } from "@projective/testing";

/**
 * board-move_test — the board drags and drops by the server's move flags (PM-WP6 step 4): a card the
 * viewer may not move is not draggable, and a column the rule refuses is refused before the request.
 */

function card(over: Partial<BoardCard> = {}): BoardCard {
	return BoardCardSchema.parse({
		id: "tkt-1",
		title: "Ship the icon set",
		description: null,
		hasDescription: false,
		status: "todo",
		stageId: "s1",
		assignee: null,
		claimed: false,
		escrowHeld: false,
		priority: "normal",
		intensity: "standard",
		workload: 1,
		dueDate: null,
		dueLabel: null,
		budgetCents: null,
		budgetLabel: null,
		frozen: false,
		commentCount: 0,
		attachmentCount: 0,
		checklistDone: 0,
		checklistTotal: 0,
		stages: [],
		updatedAt: "2026-10-01T00:00:00.000Z",
		dateLabel: "Oct 1",
		sortOrder: 0,
		...over,
	});
}

const CLIENT = { isClient: true, isFreelancer: false, simulated: false };
const PROVIDER = { isClient: false, isFreelancer: true, simulated: false };

const statusColumn = (status: BoardColumn["status"]): BoardColumn =>
	({
		id: `status-${status}`,
		kind: "status",
		status,
		stageId: null,
		title: String(status),
	}) as BoardColumn;

test("board move: canMove false from the server → the card is not draggable, whoever the persona", () => {
	const locked = card({ canMove: false, moveTargets: { sameStage: [], otherStage: [] } });
	assertEquals(cardCanMove(locked, CLIENT), false);
	assertEquals(cardCanMove(locked, PROVIDER), false);
});

test("board move: the server's targets decide, not the persona the board assumes", () => {
	// A business member with review authority alone: the server says the claimed ticket is not theirs to move.
	const claimed = card({
		status: "in_review",
		claimed: true,
		assignee: { name: "Ada", avatar: null, handle: "ada" },
		canMove: false,
		moveTargets: { sameStage: [], otherStage: [] },
	});
	assertEquals(cardCanMove(claimed, CLIENT), false);
	assertEquals(moveRuleRefusal(claimed, statusColumn("todo"), CLIENT), DROP_REFUSAL.notMover);
	// Staying in its own column is never refused.
	assertEquals(moveRuleRefusal(claimed, statusColumn("in_review"), CLIENT), null);
});

test("board move: a column inside the targets is allowed, one outside is refused", () => {
	const mine = card({
		status: "in_progress",
		claimed: true,
		assignee: { name: "Ada", avatar: null, handle: "ada" },
		canMove: true,
		moveTargets: { sameStage: ["todo", "in_review"], otherStage: [] },
	});
	assertEquals(moveRuleRefusal(mine, statusColumn("in_review"), PROVIDER), null);
	assertEquals(moveRuleRefusal(mine, statusColumn("backlog"), PROVIDER), DROP_REFUSAL.notMover);
});

test("board move: under the persona preview, or with no server flags, the rule is asked of the persona", () => {
	const unclaimed = card({ status: "todo" });
	assertEquals(cardCanMove(unclaimed, CLIENT), true);
	assertEquals(cardCanMove(unclaimed, PROVIDER), false);
	const stamped = card({
		status: "todo",
		canMove: false,
		moveTargets: { sameStage: [], otherStage: [] },
	});
	assertEquals(cardMoveTargets(stamped, { ...CLIENT, simulated: true }).sameStage.length > 0, true);
});
