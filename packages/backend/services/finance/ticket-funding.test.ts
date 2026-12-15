import { assertEquals } from "@std/assert";
import { BoardCardSchema, TicketStageRefSchema } from "@projective/types/projects";
import { fixtureTicketQuote, ticketFundingQuoteOf } from "./ticket-funding.ts";
import { test } from "@projective/testing";

/*
 * The ticket funding quote (Decision #428): the database row mapped onto the SSOT, and the dev fixture
 * built from a stub board card. The SQL read itself is `supabase/probes/prepaid_escrow_ttl.sql`.
 */

// #region Fixtures
const stage = (stageId: string, order: number, costCents: number | null) =>
	TicketStageRefSchema.parse({
		stageId,
		name: `Stage ${stageId}`,
		order,
		status: "active",
		required: true,
		costCents,
	});

function card(over: Record<string, unknown> = {}) {
	return BoardCardSchema.parse({
		id: "tkt-1",
		slug: "tkt-aaaaaaaaaa",
		title: "Ship the icon set",
		description: "Icons",
		hasDescription: true,
		status: "backlog",
		stageId: null,
		assignee: null,
		claimed: false,
		escrowHeld: false,
		priority: "normal",
		intensity: "standard",
		workload: 1,
		dueDate: null,
		dueLabel: null,
		budgetCents: 100_000,
		budgetLabel: "£1,000",
		frozen: false,
		commentCount: 0,
		attachmentCount: 0,
		checklistDone: 0,
		checklistTotal: 0,
		updatedAt: "2026-10-01T00:00:00.000Z",
		dateLabel: "Oct 1",
		sortOrder: 0,
		currency: "GBP",
		stages: [stage("b", 1, 60_000), stage("a", 0, 40_000)],
		...over,
	});
}
// #endregion

test("fixture: a New ticket's first stage is held now, and each later stage can be prepaid (#430)", () => {
	const quote = fixtureTicketQuote(card(), "project", "prj-1");
	assertEquals(quote.fundingStageId, "a");
	// £400.00 and its 3.5% (£14.00); £600.00 and its 3.5% (£21.00).
	assertEquals([quote.amount.minor, quote.clientFee.minor], [41_400, 1_400]);
	assertEquals(quote.amount.display, "£414.00");
	assertEquals(
		quote.stages.map((s) => [s.stageId, s.phase, s.amount?.minor, s.clientFee?.minor, s.fundable]),
		[
			["a", "now", 41_400, 1_400, true],
			["b", "later", 62_100, 2_100, true],
		],
	);
	assertEquals([quote.blocked, quote.escrowTtlHours, quote.engagement], [null, 168, "project"]);
});

test("fixture: each stage's service fee stops at its own cap, and an unpriced stage has none", () => {
	// 3.5% of £2,000.00 is £70.00, over the £50.00 cap.
	const quote = fixtureTicketQuote(
		card({ stages: [stage("a", 0, 200_000), stage("b", 1, null)] }),
		"project",
		"p",
	);
	assertEquals(quote.stages.map((s) => [s.amount?.minor, s.clientFee?.minor]), [
		[205_000, 5_000],
		[undefined, undefined],
	]);
});

test("fixture: a stage under the lowest price work can be funded at isn't fundable, and blocks nothing else", () => {
	const quote = fixtureTicketQuote(
		card({ stages: [stage("a", 0, 499), stage("b", 1, 500)] }),
		"project",
		"p",
	);
	assertEquals(quote.stages.map((s) => s.fundable), [false, true]);
	assertEquals(quote.blocked, null);
	assertEquals(
		fixtureTicketQuote(card({ stages: [stage("a", 0, 499)] }), "project", "p").blocked,
		null,
	);
});

test("fixture: a held stage and a prepaid one are paid for; the rest stays fundable", () => {
	const funding = {
		state: "funded",
		amountMinor: 40_000,
		currency: "GBP",
		amountLabel: "£400.00",
		canStart: true,
		nextAction: "start_work",
		reason: null,
	};
	const three = [stage("a", 0, 40_000), stage("b", 1, 60_000), stage("c", 2, 25_000)];
	const some = fixtureTicketQuote(
		card({ escrowHeld: true, stageId: "a", stages: three, funding: { ...funding, prepaidStageIds: ["b"] } }),
		"project",
		"p",
	);
	assertEquals(some.stages.map((s) => [s.phase, s.fundable]), [
		["funded", false],
		["prepaid", false],
		["later", true],
	]);
	assertEquals(some.blocked, null);
	const all = fixtureTicketQuote(
		card({ escrowHeld: true, stageId: "a", stages: three, funding: { ...funding, prepaidStageIds: ["b", "c"] } }),
		"project",
		"p",
	);
	assertEquals(all.blocked, "paid");
});

test("fixture: a service waits 120h; a ticket in its second stage shows the first as done", () => {
	const quote = fixtureTicketQuote(card({ stageId: "b", status: "todo" }), "service", "prj-1");
	assertEquals(quote.escrowTtlHours, 120);
	assertEquals(quote.stages.map((s) => s.phase), ["done", "now"]);
	assertEquals(quote.amount.minor, 62_100);
});

test("fixture: blocked in fund_ticket's order", () => {
	assertEquals(
		fixtureTicketQuote(card({ hasDescription: false }), "project", "p").blocked,
		"description",
	);
	assertEquals(
		fixtureTicketQuote(card({ status: "completed" }), "project", "p").blocked,
		"finished",
	);
	assertEquals(
		fixtureTicketQuote(card({ escrowHeld: true, stages: [stage("a", 0, 40_000)] }), "project", "p").blocked,
		"paid",
	);
	assertEquals(fixtureTicketQuote(card({ stages: [] }), "project", "p").blocked, "no_stage");
	assertEquals(
		fixtureTicketQuote(card({ stages: [stage("a", 0, null)] }), "project", "p").blocked,
		"unpriced",
	);
	const held = fixtureTicketQuote(card({ escrowHeld: true, stageId: "a" }), "project", "p");
	assertEquals(held.stages[0].phase, "funded");
});

test("the database row maps onto the SSOT, failing closed on an unknown block", () => {
	const quote = ticketFundingQuoteOf({
		project_id: "p-uuid",
		ticket_id: "t-uuid",
		ticket_slug: "tkt-aaaaaaaaaa",
		ticket_title: "Ship it",
		funding_stage_id: "s-a",
		funding_stage_name: "Design",
		amount_cents: "41400",
		client_fee_cents: "1400",
		min_stage_price_cents: 500,
		currency: "gbp",
		blocked: null,
		stages: [
			{
				stage_id: "s-a",
				name: "Design",
				order: 0,
				stage_status: "open",
				amount_cents: 41400,
				price_cents: 40000,
				client_fee_cents: 1400,
				phase: "now",
				fundable: true,
			},
			{
				stage_id: "s-b",
				name: "Build",
				order: 1,
				stage_status: "open",
				amount_cents: null,
				phase: "prepaid",
			},
			{
				stage_id: "s-c",
				name: "Polish",
				order: 2,
				stage_status: "open",
				amount_cents: 496,
				price_cents: 480,
				client_fee_cents: 16,
				phase: "later",
				fundable: true,
			},
		],
		engagement: "service",
		ttl_hours: 120,
		payer_scope: "business",
		payer_id: "biz",
		wallet_balance_cents: 1500,
	});
	assertEquals([quote.amount.currency, quote.amount.minor, quote.escrowTtlHours], [
		"GBP",
		41_400,
		120,
	]);
	assertEquals([quote.clientFee.minor, quote.stages[0].clientFee?.minor], [1_400, 1_400]);
	assertEquals([quote.stages[1].amount, quote.stages[1].clientFee], [null, null]);
	// £4.80 is under the £5.00 the doors accept, whatever the row's own flag says.
	assertEquals(quote.stages.map((s) => [s.phase, s.fundable]), [
		["now", true],
		["prepaid", false],
		["later", false],
	]);
	assertEquals(quote.payer, { scope: "business", id: "biz" });
	assertEquals(ticketFundingQuoteOf({ blocked: "something_new", stages: [] }).blocked, "finished");
	assertEquals(ticketFundingQuoteOf({ ttl_hours: 0, engagement: "project" }).escrowTtlHours, 168);
});
