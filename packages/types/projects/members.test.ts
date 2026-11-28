import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	inviteActionFor,
	invitesForScope,
	type MemberInvite,
	type MemberRequest,
	MemberRole,
	memberStagePicture,
	NO_REMOVAL_IMPACT,
	type ProjectMemberRow,
	removalNotices,
	removalTouchesMoney,
	requestsForScope,
	stageAssignmentOf,
} from "./members.ts";

/**
 * The invitation-list rules, pinned.
 *
 * Each is a CLAIM the Members tab makes to a client: which control a record admits, which records a
 * stage page lists, and what removing somebody will do to their money. A wrong answer here renders a
 * control the write refuses, lists a stranger's invitation on a stage they were never invited to, or
 * tells a client a removal is free when it releases escrow — none of which a type-checker can see.
 */

function invite(overrides: Partial<MemberInvite> = {}): MemberInvite {
	return {
		id: "inv-1",
		email: "@juno",
		handle: "@juno",
		role: "freelancer",
		stageId: "stage-1",
		stageName: "Discovery",
		invitedBy: "Maris",
		invitedAt: "2026-07-10T10:00:00.000Z",
		invitedLabel: "2 days ago",
		status: "pending",
		...overrides,
	};
}

// #region inviteActionFor

Deno.test("each invitation state admits exactly one client action", () => {
	assertEquals(inviteActionFor("pending"), "cancel");
	assertEquals(inviteActionFor("declined"), "dismiss");
	assertEquals(inviteActionFor("expired"), "dismiss");
	assertEquals(inviteActionFor("accepted"), "remove");
});

// #endregion

// #region invitesForScope

Deno.test("a stage page lists only the invitations addressed to THAT stage", () => {
	const rows = [
		invite({ id: "a", stageId: "stage-1" }),
		invite({ id: "b", stageId: "stage-2" }),
		// A whole-project invitation names no stage: the person was invited to the engagement, not to
		// this stage, so a stage page does not list them.
		invite({ id: "c", stageId: null, stageName: null }),
	];
	assertEquals(invitesForScope(rows, "stage-1").map((r) => r.id), ["a"]);
	assertEquals(invitesForScope(rows, "stage-2").map((r) => r.id), ["b"]);
});

Deno.test("project scope lists every invitation, whatever stage it names", () => {
	const rows = [
		invite({ id: "a", stageId: "stage-1" }),
		invite({ id: "b", stageId: null, stageName: null }),
	];
	assertEquals(invitesForScope(rows, null).map((r) => r.id), ["a", "b"]);
});

Deno.test("a dismissed record is on no list, in either scope", () => {
	const rows = [
		invite({ id: "a", status: "declined", declinedAt: "2026-07-11T00:00:00.000Z" }),
		invite({
			id: "b",
			status: "declined",
			declinedAt: "2026-07-11T00:00:00.000Z",
			dismissedAt: "2026-07-12T00:00:00.000Z",
		}),
	];
	assertEquals(invitesForScope(rows, null).map((r) => r.id), ["a"]);
	assertEquals(invitesForScope(rows, "stage-1").map((r) => r.id), ["a"]);
});

// #endregion

// #region removalNotices

Deno.test("a member with no work under way is stated as a free removal — positively, not by silence", () => {
	const notices = removalNotices(NO_REMOVAL_IMPACT);
	assertEquals(notices.length, 1);
	assert(notices[0].includes("no financial consequence"));
	assertFalse(removalTouchesMoney(NO_REMOVAL_IMPACT));
	// An absent impact is the neutral value, never a guess.
	assertEquals(removalNotices(undefined), notices);
	assertEquals(removalNotices(null), notices);
});

Deno.test("a claimed ticket follows the work and returns to New (PM-WP4b)", () => {
	const impact = { claimedTickets: 1, submittedTickets: 0, startedStages: 0 };
	const notices = removalNotices(impact);
	assertEquals(notices.length, 1);
	assert(notices[0].startsWith("1 claimed ticket is theirs"));
	assert(notices[0].includes("refunded to you in full"));
	assert(notices[0].includes("Fair Exit floor"));
	assert(!notices[0].includes("released to them in full"));
	assert(notices[0].includes("ticket returns to New"));
	assert(removalTouchesMoney(impact));
});

Deno.test("plurals agree with their counts", () => {
	const [line] = removalNotices({ claimedTickets: 3, submittedTickets: 0, startedStages: 0 });
	assert(line.startsWith("3 claimed tickets are theirs"));
	assert(line.includes("tickets return to New"));
});

Deno.test("a submitted ticket settles at its Fair Exit floor, and its files stay", () => {
	const impact = { claimedTickets: 0, submittedTickets: 2, startedStages: 0 };
	const [line] = removalNotices(impact);
	assert(line.startsWith("2 submitted tickets are awaiting your review"));
	assert(line.includes("Each settles at its Fair Exit floor"));
	assert(line.includes("submitted files stay on the project"));
	assert(removalTouchesMoney(impact));
});

Deno.test("a started stage with nothing claimed is a seat opening, not a payout", () => {
	const impact = { claimedTickets: 0, submittedTickets: 0, startedStages: 1 };
	const [line] = removalNotices(impact);
	assert(line.includes("1 stage already under way"));
	assert(line.includes("That seat opens up"));
	assertFalse(removalTouchesMoney(impact), "a seat opening moves no money");
});

Deno.test("every fact under way gets its own sentence, in a fixed order", () => {
	const notices = removalNotices({ claimedTickets: 1, submittedTickets: 1, startedStages: 2 });
	assertEquals(notices.length, 3);
	assert(notices[0].includes("claimed ticket"));
	assert(notices[1].includes("submitted ticket"));
	assert(notices[2].includes("2 stages already under way"));
	assert(notices[2].includes("Those seats open up"));
});

// #endregion

// #region requestsForScope

function request(overrides: Partial<MemberRequest> = {}): MemberRequest {
	return {
		id: "app-1",
		applicant: { name: "Ivy Chen", avatar: null, handle: "ivy" },
		applicantKind: "freelancer",
		stageId: "stage-1",
		stageName: "Discovery",
		roleName: null,
		message: null,
		appliedAt: "2026-07-10T10:00:00.000Z",
		appliedLabel: "2 days ago",
		...overrides,
	};
}

Deno.test("a stage page lists only the requests addressed to that stage", () => {
	const rows = [
		request({ id: "a", stageId: "stage-1" }),
		request({ id: "b", stageId: "stage-2" }),
		request({ id: "c", stageId: null }),
	];
	assertEquals(requestsForScope(rows, "stage-1").map((r) => r.id), ["a"]);
	assertEquals(requestsForScope(rows, null).map((r) => r.id), ["a", "b", "c"]);
});

// #endregion

// #region memberStagePicture

const stages = [
	{ id: "stage-1", name: "Discovery" },
	{ id: "stage-2", name: "Design" },
	{ id: "stage-3", name: "Build" },
];

function member(overrides: Partial<ProjectMemberRow> = {}): ProjectMemberRow {
	return {
		id: "m-juno",
		party: { name: "Juno Park", avatar: null, handle: "@juno" },
		email: "juno@example.com",
		role: "freelancer",
		assignment: null,
		presence: "offline",
		assignedStages: ["Discovery"],
		openTickets: 0,
		ticketsLabel: "—",
		joinedAt: "2026-07-01T00:00:00Z",
		joinedLabel: "Jul 1, 2026",
		isViewer: false,
		...overrides,
	};
}

Deno.test("a member's stages split into held, pending and offerable, in stage order", () => {
	const picture = memberStagePicture(member(), stages, [
		invite({ id: "i-3", stageId: "stage-3", stageName: "Build" }),
	]);
	assertEquals(picture.held.map((s) => s.id), ["stage-1"]);
	assertEquals(picture.pending.map((p) => [p.stage.id, p.invite.id]), [["stage-3", "i-3"]]);
	assertEquals(picture.available.map((s) => s.id), ["stage-2"]);
});

Deno.test("only this member's open stage invitations count as pending", () => {
	const picture = memberStagePicture(member(), stages, [
		invite({ id: "other", handle: "@someone", stageId: "stage-2" }),
		invite({ id: "declined", stageId: "stage-2", status: "declined" }),
		invite({ id: "whole", stageId: null, stageName: null }),
		invite({ id: "gone", stageId: "stage-3", dismissedAt: "2026-07-11T00:00:00Z" }),
	]);
	assertEquals(picture.pending, []);
	assertEquals(picture.available.map((s) => s.id), ["stage-2", "stage-3"]);
});

Deno.test("handles match without the @ and without case", () => {
	const picture = memberStagePicture(
		member({ party: { name: "Juno", avatar: null, handle: "Juno" } }),
		stages,
		[invite({ handle: "@juno", stageId: "stage-2" })],
	);
	assertEquals(picture.pending.map((p) => p.stage.id), ["stage-2"]);
});

Deno.test("a member with no handle has no addressable invitations", () => {
	const picture = memberStagePicture(
		member({ party: { name: "Guest", avatar: null, handle: null } }),
		stages,
		[invite({ handle: null, stageId: "stage-2" })],
	);
	assertEquals(picture.pending, []);
});

// #endregion

// #region Stage roster membership

Deno.test("an assignee is a contributor on the stage, whatever their role", () => {
	for (const role of MemberRole.options) {
		assertEquals(stageAssignmentOf(role, true), "contributor");
	}
});

Deno.test("unassigned oversight observes a stage; anyone else unassigned is not on its roster", () => {
	assertEquals(stageAssignmentOf("owner", false), "observer");
	assertEquals(stageAssignmentOf("client", false), "observer");
	assertEquals(stageAssignmentOf("admin", false), "observer");
	assertEquals(stageAssignmentOf("manager", false), "observer");
	assertEquals(stageAssignmentOf("freelancer", false), null);
	assertEquals(stageAssignmentOf("member", false), null);
	assertEquals(stageAssignmentOf("guest", false), null);
});

// #endregion
