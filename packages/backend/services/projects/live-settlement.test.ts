import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
	FairExitPreviewSchema,
	FairExitStateSchema,
	ProjectCancelledSchema,
	ProjectCancelPreviewSchema,
	ProjectCompletedSchema,
	ProjectCompletePreviewSchema,
	StageExitedSchema,
	TicketExitedSchema,
	TicketFairExitPreviewSchema,
} from "@projective/types/projects";
import {
	copyDeliverablesRow,
	fairExitMessage,
	projectCancelledMessage,
	projectCompletedMessage,
	settlementRefusal,
	toFairExitFloors,
	toFairExitPreview,
	toFairExitState,
	toProjectCancelled,
	toProjectCancelPreview,
	toProjectCompleted,
	toProjectCompletePreview,
	toStageExited,
	toTicketExited,
	toTicketFairExitPreview,
} from "./live-settlement.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/*
 * The Fair Exit read and door answer in jsonb whose keys are the SQL function's (Decision #198). A
 * renamed key would read as a silent zero on a confirmation about money, so the mappers are pinned
 * here and the keys they read are checked against the migration text.
 */

// #region Fixtures
/*
 * Two $1,000.00 tickets, each held with its $35.00 service fee ($2,070.00 in all), between a client and a
 * freelancer who are new to each other: 12% on the first $1,300.00 released and 10% above it. The service
 * fee is earned in step with the freelancer's share and the rest goes back, so each row adds up to the hold.
 */
const QUOTES = [
	{
		tier: 100,
		ticket_count: 2,
		raised_count: 0,
		held_cents: 207000,
		prepaid_cents: 0,
		freelancer_paid_cents: 177400,
		fee_cents: 22600,
		service_fee_cents: 7000,
		client_refunded_cents: 0,
	},
	{
		tier: 0,
		ticket_count: 2,
		raised_count: 1,
		held_cents: 207000,
		prepaid_cents: 0,
		freelancer_paid_cents: 0,
		fee_cents: 0,
		service_fee_cents: 0,
		client_refunded_cents: 207000,
	},
	{
		tier: 75,
		ticket_count: 2,
		held_cents: 207000,
		prepaid_cents: 0,
		freelancer_paid_cents: 132400,
		fee_cents: 17600,
		service_fee_cents: 5250,
		client_refunded_cents: 51750,
	},
	{
		tier: 25,
		ticket_count: 2,
		held_cents: 207000,
		prepaid_cents: 0,
		freelancer_paid_cents: 44000,
		fee_cents: 6000,
		service_fee_cents: 1750,
		client_refunded_cents: 155250,
	},
	{
		tier: 50,
		ticket_count: 2,
		held_cents: 207000,
		prepaid_cents: 0,
		freelancer_paid_cents: 88000,
		fee_cents: 12000,
		service_fee_cents: 3500,
		client_refunded_cents: 103500,
	},
];

const TICKET = "bf5e3149-b68d-4bae-acf5-c7576b0d386c";
const TICKET_B = "c05e32dc-b98d-4067-a9f5-c29e6a0d36d9";

function previewPayload(over: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		stage_id: "2756102c-7332-4015-a56f-147ee334fc4f",
		stage_name: "Brand system",
		stage_status: "in_progress",
		currency: "usd",
		exitable: true,
		blocked: null,
		held_cents: 207000,
		tickets_to_cancel: 2,
		floors: [
			{
				ticket_id: TICKET,
				ticket_title: "Mobile screens",
				floor_tier: 50,
				basis: "submission_on_file",
			},
			{
				ticket_id: "not-a-uuid",
				ticket_title: "Dropped",
				floor_tier: 100,
				basis: "final_submission",
			},
			{ ticket_id: TICKET_B, ticket_title: "Odd", floor_tier: 50, basis: "frozen" },
		],
		lowest_floor: 50,
		contest_hours: 48,
		tiers: QUOTES,
		...over,
	};
}
// #endregion

// #region Preview
test("the preview maps every tier by its own key, in tier order, labelled server-side", () => {
	const p = toFairExitPreview(previewPayload(), "stg");
	assertEquals(p.tiers.map((q) => q.tier), [0, 25, 50, 75, 100]);
	const half = p.tiers[2];
	assertEquals(
		[half.freelancerPaidCents, half.feeCents, half.serviceFeeCents, half.clientRefundedCents],
		[88000, 12000, 3500, 103500],
	);
	assertStringIncludes(half.freelancerPaidLabel, "880.00");
	assertStringIncludes(half.serviceFeeLabel, "35.00");
	assertStringIncludes(half.clientRefundedLabel, "1,035.00");
	for (const q of p.tiers) {
		assertEquals(
			q.freelancerPaidCents + q.feeCents + q.serviceFeeCents + q.clientRefundedCents,
			p.heldCents,
			`tier ${q.tier} accounts for the whole hold`,
		);
	}
	assertEquals(p.currency, "USD");
	assertEquals(p.exitable, true);
	assertEquals(p.ticketsToCancel, 2);
	assertStringIncludes(p.heldLabel, "2,070.00");
	assertEquals(p.lowestFloor, 50);
	assertEquals(p.contestHours, 48);
	assertEquals(p.tiers[0].raisedCount, 1, "the raised count is carried through");
	assertEquals(p.floors, [
		{ ticketId: TICKET, ticketTitle: "Mobile screens", floorTier: 50, basis: "submission_on_file" },
	], "a floor whose ticket is not a uuid, or whose basis is unknown, is dropped");
	FairExitPreviewSchema.parse(p);
});

test("an unknown floor is never trusted to raise a payout", () => {
	const floors = toFairExitFloors([{
		ticket_id: TICKET,
		ticket_title: "x",
		floor_tier: 75,
		basis: "elapsed_mid",
	}]);
	assertEquals(floors[0].floorTier, 0);
	assertEquals(toFairExitPreview(previewPayload({ lowest_floor: 90 }), "stg").lowestFloor, 0);
});

test("a tier the function did not answer reads as an empty quote, never a neighbour's", () => {
	const p = toFairExitPreview(previewPayload({ tiers: [QUOTES[0]] }), "stg");
	assertEquals(p.tiers.map((q) => q.tier), [0, 25, 50, 75, 100]);
	assertEquals(p.tiers[2].freelancerPaidCents, 0, "tier 50 was not answered");
	assertEquals(p.tiers[4].freelancerPaidCents, 177400, "tier 100 was");
	FairExitPreviewSchema.parse(p);
});

test("a blocked preview is never exitable, whatever the flag says", () => {
	for (const blocked of ["settled", "nothing_held"] as const) {
		const p = toFairExitPreview(previewPayload({ blocked, exitable: true }), "stg");
		assertEquals(p.exitable, false, blocked);
		assertEquals(p.blocked, blocked);
	}
	assertEquals(toFairExitPreview(previewPayload({ blocked: "weird" }), "stg").blocked, null);
	assertEquals(toFairExitPreview(previewPayload({ exitable: "true" }), "stg").exitable, false);
});

test("prepaid money is carried through from the quote", () => {
	const tiers = QUOTES.map((q) => ({ ...q, prepaid_cents: 103500 }));
	const p = toFairExitPreview(previewPayload({ tiers }), "stg");
	assertEquals(p.prepaidCents, 103500);
	assertStringIncludes(p.prepaidLabel, "1,035.00");
});

test("an empty answer degrades to zeros and a safe name, still schema-valid", () => {
	const p = toFairExitPreview({}, "stg");
	assertEquals(p.exitable, false);
	assertEquals(p.stageName, "This stage");
	assertEquals(p.currency, "USD");
	FairExitPreviewSchema.parse(p);
});
// #endregion

// #region Door
test("the door's answer maps onto StageExited", () => {
	const e = toStageExited(
		{
			tier: 50,
			cancelled_count: 2,
			tickets_cancelled: 3,
			freelancer_paid_cents: "88000",
			fee_cents: 12000,
			client_refunded_cents: 103500,
			refunded_now_cents: 0,
			windows_opened: 2,
			settles_at: "2026-11-30T14:00:00+00:00",
			currency: "GBP",
			stage_status: "cancelled",
		},
		"stg",
		50,
	);
	assertEquals(e, {
		stageId: "stg",
		status: "cancelled",
		tier: 50,
		cancelledCount: 2,
		ticketsCancelled: 3,
		freelancerPaidCents: 88000,
		feeCents: 12000,
		clientRefundedCents: 103500,
		refundedNowCents: 0,
		windowsOpened: 2,
		settlesAt: "2026-11-30T14:00:00+00:00",
		currency: "GBP",
	});
	StageExitedSchema.parse(e);
});

test("the notice says what the contest window will settle, and the tickets it closed", () => {
	const base = toStageExited(
		{
			freelancer_paid_cents: 88000,
			client_refunded_cents: 103500,
			windows_opened: 2,
			currency: "USD",
		},
		"stg",
		50,
	);
	assertEquals(
		fairExitMessage(base),
		"Stage ended — when the contest window closes, US$880.00 is paid to the freelancer and US$1,035.00 comes back to you.",
	);
	assertStringIncludes(
		fairExitMessage({ ...base, ticketsCancelled: 1 }),
		" 1 open ticket was cancelled.",
	);
	assertStringIncludes(
		fairExitMessage({ ...base, ticketsCancelled: 4 }),
		" 4 open tickets were cancelled.",
	);
	assertEquals(
		fairExitMessage({ ...base, windowsOpened: 0, freelancerPaidCents: 0 }),
		"Stage ended — US$1,035.00 refunded to your wallet.",
		"an exit that ended only unclaimed work refunds at once",
	);
});

test("the ticket door's preview and answer", () => {
	const p = toTicketFairExitPreview({
		ticket_id: TICKET,
		ticket_title: "Mobile screens",
		stage_name: "Build",
		currency: "usd",
		exitable: true,
		blocked: null,
		held_cents: 103500,
		floor_tier: 100,
		basis: "final_submission",
		lowest_floor: 100,
		contest_hours: 48,
		tiers: QUOTES,
	}, "tkt-abcdefghjk");
	TicketFairExitPreviewSchema.parse(p);
	assertEquals([p.floorTier, p.basis, p.lowestFloor], [100, "final_submission", 100]);
	assertEquals(p.tiers.map((q) => q.tier), [0, 25, 50, 75, 100]);
	for (
		const blocked of ["settled", "window_open", "no_stage", "nothing_held", "dispute"] as const
	) {
		const b = toTicketFairExitPreview({ exitable: true, blocked }, "tkt-abcdefghjk");
		assertEquals([b.exitable, b.blocked], [false, blocked]);
		assertEquals(b.tiers, [], "no tiers when the function answered none");
	}
	const e = toTicketExited(
		{
			mode: "window",
			tier: 100,
			floor_tier: 100,
			basis: "final_submission",
			freelancer_paid_cents: 88000,
			fee_cents: 12000,
			client_refunded_cents: 0,
			currency: "USD",
			ends_at: "2026-11-30T14:00:00+00:00",
		},
		"tkt-abcdefghjk",
		25,
	);
	TicketExitedSchema.parse(e);
	assertEquals([e.tier, e.settleTier, e.mode, e.settlesAt], [
		25,
		100,
		"window",
		"2026-11-30T14:00:00+00:00",
	]);
	assertEquals(toTicketExited({ mode: "refunded", tier: 70 }, "tkt-abcdefghjk", 50).settleTier, 50);
});

test("a ticket's Fair Exit state, or null when it is not a window this reader may see", () => {
	// Half of a $2,400.00 ticket: 12% off the freelancer's $1,200.00, and half the $64.00 service fee back.
	const s = toFairExitState({
		window_id: "6d0f8b2f-09b0-4a38-8d00-397f7ffd035c",
		ticket_id: TICKET,
		exit_kind: "ticket",
		status: "open",
		tier: 50,
		chosen_tier: 25,
		floor_tier: 50,
		basis: "elapsed_mid",
		opened_at: "2026-11-28T14:00:00+00:00",
		ends_at: "2026-11-30T14:00:00+00:00",
		dispute_id: null,
		side: "payee",
		can_contest: true,
		currency: "USD",
		freelancer_paid_cents: 105600,
		fee_cents: 14400,
		client_refunded_cents: 123200,
	});
	assert(s);
	FairExitStateSchema.parse(s);
	assertEquals([s.side, s.canContest, s.tier, s.disputeId], ["payee", true, 50, null]);
	assertStringIncludes(s.freelancerPaidLabel, "1,056.00");
	assertEquals(toFairExitState(null), null);
	assertEquals(toFairExitState({ window_id: "x" }), null);
	assertEquals(
		toFairExitState({ ...s, window_id: s.windowId, ticket_id: TICKET, basis: "unclaimed_prepaid" }),
		null,
	);
});
// #endregion

// #region Contract with the SQL
const REPO = new URL("../../../../", import.meta.url);
const SQL = "supabase/migrations/00001150_functions_projects_stage_funding_submissions.sql";

function functionBody(sql: string, signature: string): string {
	const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${signature}`);
	assert(start >= 0, `${signature} is no longer defined in ${SQL}`);
	const end = sql.indexOf("\n$$", start + signature.length);
	assert(end > start, `${signature} has no terminating $$`);
	return sql.slice(start, end);
}

test("every key the mappers read is one the SQL emits", () => {
	const sql = readFileSync(new URL(SQL, REPO), "utf8");
	assertStringIncludes(
		functionBody(sql, "projects.fn_fair_exit_quote("),
		"projects.fn_fair_exit_quote_for(p_stage_id, NULL, p_tier, false)",
		"fn_fair_exit_quote no longer quotes every held ticket",
	);
	assertStringIncludes(
		functionBody(sql, "projects.cancel_stage_fair_exit("),
		"projects.fn_fair_exit_end_stage(p_project_id, p_stage_id, p_tier, 'stage')",
		"the stage door no longer ends the stage through the shared body",
	);
	const quote = functionBody(sql, "projects.fn_fair_exit_quote_for(");
	const preview = functionBody(sql, "projects.preview_stage_fair_exit(");
	const door = functionBody(sql, "projects.fn_fair_exit_end_stage(");
	const ticketPreview = functionBody(sql, "projects.preview_ticket_fair_exit(");
	const ticketBody = functionBody(sql, "projects.fn_fair_exit_open_ticket(");
	const ticketDoor = functionBody(sql, "projects.fn_ticket_fair_exit_settle(");
	const state = functionBody(sql, "projects.ticket_fair_exit_state(");
	const floors = functionBody(sql, "projects.fn_fair_exit_floors(");
	for (const key of ["ticket_id", "ticket_title", "floor_tier", "basis"]) {
		assertStringIncludes(floors, `'${key}'`, `fn_fair_exit_floors does not emit "${key}"`);
	}
	for (const key of ["floors", "lowest_floor", "contest_hours"]) {
		assertStringIncludes(preview, `'${key}'`, `preview_stage_fair_exit does not emit "${key}"`);
	}
	for (const key of ["windows_opened", "settles_at", "refunded_now_cents"]) {
		assertStringIncludes(door, `'${key}'`, `fn_fair_exit_end_stage does not emit "${key}"`);
	}
	for (
		const key of [
			"ticket_title",
			"stage_name",
			"exitable",
			"blocked",
			"held_cents",
			"floor_tier",
			"basis",
			"lowest_floor",
			"contest_hours",
			"tiers",
		]
	) {
		assertStringIncludes(
			ticketPreview,
			`'${key}'`,
			`preview_ticket_fair_exit does not emit "${key}"`,
		);
	}
	for (
		const key of [
			"mode",
			"tier",
			"floor_tier",
			"basis",
			"freelancer_paid_cents",
			"fee_cents",
			"client_refunded_cents",
			"ends_at",
		]
	) {
		assertStringIncludes(ticketBody, `'${key}'`, `fn_fair_exit_open_ticket does not emit "${key}"`);
	}
	for (const key of ["currency", "paid_cents", "refunded_cents"]) {
		assertStringIncludes(
			ticketDoor,
			`'${key}'`,
			`fn_ticket_fair_exit_settle does not emit "${key}"`,
		);
	}
	for (
		const key of [
			"window_id",
			"ticket_id",
			"exit_kind",
			"status",
			"tier",
			"chosen_tier",
			"floor_tier",
			"basis",
			"opened_at",
			"ends_at",
			"dispute_id",
			"side",
			"can_contest",
			"currency",
			"freelancer_paid_cents",
			"fee_cents",
			"client_refunded_cents",
		]
	) {
		assertStringIncludes(state, `'${key}'`, `ticket_fair_exit_state does not emit "${key}"`);
	}
	for (
		const key of [
			"tier",
			"ticket_count",
			"raised_count",
			"prepaid_cents",
			"freelancer_paid_cents",
			"fee_cents",
			"service_fee_cents",
			"client_refunded_cents",
		]
	) {
		assertStringIncludes(quote, `'${key}'`, `fn_fair_exit_quote does not emit "${key}"`);
	}
	for (
		const key of [
			"stage_name",
			"currency",
			"exitable",
			"blocked",
			"held_cents",
			"tickets_to_cancel",
			"tiers",
		]
	) {
		assertStringIncludes(preview, `'${key}'`, `preview_stage_fair_exit does not emit "${key}"`);
	}
	for (
		const key of [
			"cancelled_count",
			"tickets_cancelled",
			"freelancer_paid_cents",
			"fee_cents",
			"client_refunded_cents",
			"currency",
		]
	) {
		assertStringIncludes(door, `'${key}'`, `cancel_stage_fair_exit does not emit "${key}"`);
	}
	assertStringIncludes(preview, "'settled'");
	assertStringIncludes(preview, "'nothing_held'");
	for (const blocked of ["settled", "window_open", "no_stage", "nothing_held", "dispute"]) {
		assertStringIncludes(
			ticketPreview,
			`'${blocked}'`,
			`preview_ticket_fair_exit does not say "${blocked}"`,
		);
	}
});

test("the preview is callable by a signed-in user, the quote by nobody", () => {
	const grants = readFileSync(
		new URL("supabase/migrations/00002510_permissions_function_grants.sql", REPO),
		"utf8",
	);
	assert(
		/GRANT EXECUTE ON FUNCTION projects\.preview_stage_fair_exit \(uuid, uuid\) TO authenticated;/
			.test(grants),
	);
	for (
		const sig of [
			"projects\\.preview_ticket_fair_exit \\(uuid\\)",
			"projects\\.cancel_ticket_fair_exit \\(uuid, integer\\)",
			"projects\\.contest_fair_exit \\(uuid, text, uuid\\[\\]\\)",
			"projects\\.ticket_fair_exit_state \\(uuid\\)",
		]
	) {
		assert(new RegExp(`GRANT EXECUTE ON FUNCTION ${sig} TO authenticated;`).test(grants), sig);
	}
	assert(
		!/GRANT EXECUTE ON FUNCTION projects\.fn_fair_exit_floor/.test(grants),
		"the floor is internal",
	);
	assert(
		!/GRANT EXECUTE ON FUNCTION projects\.fn_ticket_fair_exit_settle/.test(grants),
		"the ticket body is internal",
	);
	assert(
		/GRANT EXECUTE ON FUNCTION projects\.fn_settle_fair_exit_windows \(timestamptz, integer\) TO service_role;/
			.test(grants),
		"the sweep runs as the job",
	);
	assert(!/GRANT EXECUTE ON FUNCTION projects\.fn_fair_exit_quote/.test(grants));
	assert(
		/REVOKE ALL ON FUNCTION projects\.fn_fair_exit_quote_scoped \(uuid, integer, boolean\) FROM PUBLIC, anon, authenticated, service_role;/
			.test(grants),
	);
});
// #endregion

// #region Cancelling an engagement (Decisions #456, #467)
const STAGE = "2756102c-7332-4015-a56f-147ee334fc4f";

test("the cancel preview maps a brief's answer, kind and blocked reason included", () => {
	const p = toProjectCancelPreview({
		project_id: "7f930a97-cfa8-4784-a7d0-61c913c2f3ce",
		kind: "project",
		status: "active",
		currency: "usd",
		cancellable: true,
		blocked: null,
		returned_cents: 103500,
		tickets_to_cancel: 4,
		stages: [
			{
				stage_id: STAGE,
				stage_name: "Build",
				floors: [{
					ticket_id: TICKET,
					ticket_title: "Mobile",
					floor_tier: 100,
					basis: "final_submission",
				}],
				lowest_floor: 100,
				tiers: QUOTES,
			},
			{ stage_id: "not-a-uuid", stage_name: "Dropped", tiers: QUOTES },
		],
	});
	ProjectCancelPreviewSchema.parse(p);
	assertEquals(p.kind, "project");
	assertEquals(p.currency, "USD");
	assertEquals(p.returnedCents, 103500);
	assertEquals(p.stages.length, 1, "a stage id that is not a uuid is dropped");
	assertEquals(p.stages[0].tiers.map((q) => q.tier), [0, 25, 50, 75, 100]);
	assertEquals(
		[p.stages[0].tiers[1].freelancerPaidCents, p.stages[0].tiers[1].serviceFeeCents],
		[44000, 1750],
	);
	assertEquals([p.stages[0].lowestFloor, p.stages[0].floors.length], [100, 1]);
	assertEquals(p.contestHours, 48, "a missing contest length reads as the 48-hour default");

	for (const blocked of ["ended", "dispute", "sittings", "settling"] as const) {
		const b = toProjectCancelPreview({
			kind: "service",
			cancellable: false,
			blocked,
			currency: "GBP",
		});
		assertEquals(b.blocked, blocked);
		assertEquals(b.cancellable, false);
		assertEquals(b.kind, "service");
	}
	const odd = toProjectCancelPreview({ cancellable: true, blocked: "frozen" });
	assertEquals(odd.blocked, null, "an unknown reason is not trusted");
	assertEquals(odd.kind, "project");
});

test("the cancel door's answer and its notice", () => {
	const c = toProjectCancelled({
		project_id: "x",
		kind: "project",
		status: "cancelled",
		currency: "USD",
		freelancer_paid_cents: 88000,
		fee_cents: 12000,
		client_refunded_cents: 207000,
		tickets_cancelled: 4,
		windows_opened: 1,
		settles_at: "2026-11-30T14:00:00+00:00",
		stages: [],
	});
	ProjectCancelledSchema.parse(c);
	assertEquals([c.freelancerPaidCents, c.feeCents, c.clientRefundedCents], [88000, 12000, 207000]);
	assertEquals([c.windowsOpened, c.settlesAt], [1, "2026-11-30T14:00:00+00:00"]);
	assertStringIncludes(
		projectCancelledMessage(c),
		"Project cancelled — when the contest window closes",
	);
	assertStringIncludes(projectCancelledMessage(c), "paid for the work delivered");
	assertStringIncludes(
		projectCancelledMessage({ ...c, windowsOpened: 0 }),
		"paid for the work delivered, ",
	);
	assertEquals(
		projectCancelledMessage({
			...c,
			kind: "service",
			freelancerPaidCents: 0,
			clientRefundedCents: 0,
		}),
		"Service cancelled.",
	);
	assertStringIncludes(
		projectCancelledMessage({ ...c, freelancerPaidCents: 0 }),
		"refunded to your wallet",
	);
});

test("an open dispute and money still held are 409s the dialog can name", () => {
	const dispute = settlementRefusal({
		code: "PD409",
		message: "dispute_open: this payment is held",
	}, "tiers");
	assertEquals(dispute.status, 409);
	assertEquals(dispute.errors, { tiers: "dispute_open" });
	const held = settlementRefusal({
		code: "PF409",
		message: "This engagement holds escrow for booked sittings, which settle through each sitting.",
	}, "tiers");
	assertEquals(held.status, 409);
	assertEquals(held.errors, { tiers: "settle_first" });
	assertStringIncludes(held.message, "booked sittings");
});

test("a stage or revision priced below the lowest price is refused by naming the price", () => {
	const refusal = settlementRefusal({
		code: "PC409",
		message: "below_minimum: the lowest price that can be paid for is 5.00 GBP",
		details: '{"reason":"below_minimum","minimum_minor":500,"amount_minor":300,"currency":"GBP"}',
	}, "stageId");
	assertEquals(refusal.status, 409);
	assertEquals(refusal.errors, { stageId: "below_minimum" });
	assertStringIncludes(refusal.message, "£5");
	assert(!refusal.message.includes("below_minimum"), "the machine prefix is never shown");
});

test("every key the cancel mappers read is one the SQL emits, through one settle-first helper", () => {
	const sql = readFileSync(new URL(SQL, REPO), "utf8");
	const preview = functionBody(sql, "projects.preview_project_cancel(");
	const helper = functionBody(sql, "projects.fn_settle_project_escrow(");
	const door = functionBody(sql, "projects.cancel_project(");
	const service = functionBody(sql, "projects.cancel_service(");
	for (
		const key of [
			"kind",
			"currency",
			"cancellable",
			"blocked",
			"returned_cents",
			"tickets_to_cancel",
			"stages",
		]
	) {
		assertStringIncludes(preview, `'${key}'`, `preview_project_cancel does not emit "${key}"`);
	}
	for (
		const key of [
			"currency",
			"freelancer_paid_cents",
			"fee_cents",
			"client_refunded_cents",
			"tickets_cancelled",
		]
	) {
		assertStringIncludes(helper, `'${key}'`, `fn_settle_project_escrow does not emit "${key}"`);
	}
	assertStringIncludes(
		door,
		"projects.fn_settle_project_escrow(p_project_id, p_tiers)",
		"the door settles",
	);
	assertStringIncludes(door, "'kind'");
	assertStringIncludes(service, "projects.cancel_project(", "cancel_service is the same door");
	assertStringIncludes(helper, "finance.fn_assert_no_open_dispute", "a dispute refuses the cancel");
	const blocked = functionBody(sql, "projects.fn_project_cancel_blocked(");
	for (const reason of ["ended", "dispute", "sittings", "settling"]) {
		assertStringIncludes(
			blocked,
			`'${reason}'`,
			`fn_project_cancel_blocked never says "${reason}"`,
		);
	}

	const status = readFileSync(
		new URL("supabase/migrations/00001100_functions_projects_read_access.sql", REPO),
		"utf8",
	);
	assertStringIncludes(
		status,
		"ERRCODE = 'PF409'",
		"set_project_status no longer refuses with PF409",
	);
	assertStringIncludes(status, "HINT = 'cancel'");
});

test("the cancel doors are callable by a signed-in user, the helper by nobody", () => {
	const grants = readFileSync(
		new URL("supabase/migrations/00002510_permissions_function_grants.sql", REPO),
		"utf8",
	);
	assert(
		/GRANT EXECUTE ON FUNCTION projects\.preview_project_cancel \(uuid\) TO authenticated;/.test(
			grants,
		),
	);
	assert(
		/GRANT EXECUTE ON FUNCTION projects\.cancel_project \(uuid, jsonb, text\) TO authenticated;/
			.test(grants),
	);
	assert(!/GRANT EXECUTE ON FUNCTION projects\.fn_settle_project_escrow/.test(grants));
	assert(
		/REVOKE ALL ON FUNCTION projects\.fn_settle_project_escrow \(uuid, jsonb\) FROM PUBLIC, anon, authenticated, service_role;/
			.test(grants),
	);
});
// #endregion

// #region Completing an engagement (EX1, Decision #546)
test("the completion preview maps the function's keys and trusts no unknown reason", () => {
	const preview = toProjectCompletePreview({
		kind: "service",
		completable: true,
		blocked: null,
		tickets_to_close: 2,
		stages_to_close: "1",
	});
	assertEquals(preview, {
		kind: "service",
		completable: true,
		blocked: null,
		ticketsToClose: 2,
		stagesToClose: 1,
	});
	assert(ProjectCompletePreviewSchema.safeParse(preview).success);
	const held = toProjectCompletePreview({ kind: "project", completable: false, blocked: "held" });
	assertEquals([held.completable, held.blocked], [false, "held"]);
	const odd = toProjectCompletePreview({ completable: true, blocked: "something_new" });
	assertEquals(
		[odd.completable, odd.blocked],
		[true, null],
		"an unknown word is dropped, not shown",
	);
	const lying = toProjectCompletePreview({ completable: true, blocked: "dispute" });
	assertEquals(lying.completable, false, "a named block is never completable");
});

test("the completion answer and its notice", () => {
	const done = toProjectCompleted({
		kind: "project",
		status: "completed",
		tickets_closed: 1,
		stages_closed: 2,
	});
	assert(ProjectCompletedSchema.safeParse(done).success);
	assertEquals([done.ticketsClosed, done.stagesClosed], [1, 2]);
	assertStringIncludes(projectCompletedMessage(done), "1 unfunded ticket closed");
	assertEquals(
		projectCompletedMessage({ ...done, kind: "service", ticketsClosed: 0 }),
		"Service completed — its reviews are open.",
	);
});

test("the keys the completion mappers read are the functions' own", () => {
	const sql = readFileSync(
		new URL("supabase/migrations/00001100_functions_projects_read_access.sql", REPO),
		"utf8",
	);
	for (
		const key of [
			"'completable'",
			"'blocked'",
			"'tickets_to_close'",
			"'stages_to_close'",
			"'tickets_closed'",
			"'stages_closed'",
		]
	) {
		assertStringIncludes(sql, key);
	}
});

test("the completion doors are callable by a signed-in user, the completer by nobody", () => {
	const grants = readFileSync(
		new URL("supabase/migrations/00002510_permissions_function_grants.sql", REPO),
		"utf8",
	);
	for (
		const door of [
			"preview_project_complete (uuid)",
			"can_complete_project (uuid)",
			"complete_project (uuid, text)",
			"reopen_project (uuid, text)",
		]
	) {
		assertStringIncludes(grants, `GRANT EXECUTE ON FUNCTION projects.${door} TO authenticated;`);
	}
	assert(!/GRANT EXECUTE ON FUNCTION projects\.fn_complete_project/.test(grants));
	assert(!/GRANT EXECUTE ON FUNCTION projects\.fn_project_complete_blocked/.test(grants));
});
// #endregion

// #region Copy-back (Decision #679)
test("a copy-back addressed by anything but a submission uuid is a 404, with no database call", async () => {
	const actor = { userId: "u", contextId: "c", accessToken: "XXXX-XXXX" } as Parameters<
		typeof copyDeliverablesRow
	>[0];
	const input = { projectId: "prj-p2pe33ne23", stageId: "stg-s2age23456", submissionId: "sub-1" };
	assertEquals(await copyDeliverablesRow(actor, input), null);
});
// #endregion
