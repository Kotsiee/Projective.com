/**
 * payments-model.test — the Payment protection demo against the database's own arithmetic and the
 * copy deck: the release and Fair Exit mirrors reproduce `flows/LANDING.md` §5 rows C4, C5 and F5 and
 * figures read back from `finance.fn_stage_fee_minor` and `finance.fn_fair_exit_split`; the tiers and the floor are the
 * SSOT's (`../fair-exit-rule.test.ts` pins them); then the journey (C2, D1, E1, E2, F3–F6), the
 * fee-unavailable fallbacks (§4) and the frames, verbatim (§4.4).
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { commissionOn, publishedFees } from "@features/marketing/core/fee-schedule.ts";
import {
	approvedLine,
	clampStop,
	FAIR_EXIT_DEMO_FLOOR,
	FAIR_EXIT_FROM_STOP,
	FAIR_EXIT_TIERS,
	fairExitLines,
	fairExitPrompt,
	fairExitSplit,
	isFairExitTier,
	JOURNEY,
	JOURNEY_LABEL,
	money,
	offeredDemoTiers,
	PAYMENTS_FIXTURE,
	paymentsFrames,
	paymentsView,
	price,
	projectFeeLine,
	projectLine,
	releaseSplit,
	settleTier,
	stopLines,
} from "./payments-model.ts";
import { test } from "@projective/testing";

const FEES = publishedFees();
/** What the client has paid the team by Stage 2: Stage 1's price. */
const PAID = 150_000;

// #region Release — fn_release_ticket_escrow
test("release: C4 — £1,500 to a new team, then £2,000 to the same one", () => {
	// 12% of £1,000 and 10% of £500; then £2,000 from £1,500, all in the 10% bracket.
	assertEquals(releaseSplit(150_000, FEES), {
		grossMinor: 150_000,
		feeMinor: 17_000,
		payoutMinor: 133_000,
	});
	assertEquals(releaseSplit(200_000, FEES, PAID), {
		grossMinor: 200_000,
		feeMinor: 20_000,
		payoutMinor: 180_000,
	});
});

test("release: C5 — the commission on £333.33 truncates to £39.99", () => {
	// floor(33333 × 1200 / 10000) = floor(3999.96) = 3999.
	assertEquals(releaseSplit(33_333, FEES), {
		grossMinor: 33_333,
		feeMinor: 3_999,
		payoutMinor: 29_334,
	});
	assertEquals(money(3_999), "£39.99");
});

test("release: matches figures read back from finance.fn_stage_fee_minor", () => {
	// `SELECT finance.fn_stage_fee_minor(a, p, finance.fn_fee_terms(NULL, NULL, 'GBP'))`, 2026-12-15.
	const live: Array<[amount: number, paid: number, fee: number]> = [
		[100_000, 0, 12_000],
		[200_000, 0, 22_000],
		[200_000, 200_000, 20_000],
		[200_000, 400_000, 16_000],
		[150_000, 350_000, 13_000],
		[500_000, 0, 50_000],
		[1_050, 0, 126],
		[500, 0, 100],
	];
	for (const [amount, paid, fee] of live) {
		assertEquals(releaseSplit(amount, FEES, paid).feeMinor, fee, `${amount} after ${paid}`);
		assertEquals(releaseSplit(amount, FEES, paid).payoutMinor, amount - fee);
	}
});

test("release: a deadline bonus is paid on top and carries no commission; the payout never goes below 0", () => {
	assertEquals(releaseSplit(200_000, FEES, PAID, 5_000).payoutMinor, 185_000);
	assertEquals(releaseSplit(200_000, FEES, PAID, 5_000).feeMinor, 20_000);
	// The £1 minimum never takes more than there is.
	assertEquals(releaseSplit(60, FEES), { grossMinor: 60, feeMinor: 60, payoutMinor: 0 });
});
// #endregion

// #region Fair Exit — fn_fair_exit_split, tiers and floors (fair-exit-rule.ts)
test("fair exit: F5 — a £2,000 stage at every tier, for a team already paid £1,500", () => {
	const at = (tier: number) => {
		const split = fairExitSplit(200_000, tier, FEES, PAID);
		return [
			split.shareMinor,
			split.feeMinor,
			split.payoutMinor,
			split.serviceFeeBackMinor,
			split.refundMinor,
		];
	};
	// share = 200000 × bp / 10000; the commission is 10% of it; the £50 service fee goes back by what is left.
	assertEquals(at(0), [0, 0, 0, 5_000, 205_000]);
	assertEquals(at(25), [50_000, 5_000, 45_000, 3_750, 153_750]);
	assertEquals(at(50), [100_000, 10_000, 90_000, 2_500, 102_500]);
	assertEquals(at(75), [150_000, 15_000, 135_000, 1_250, 51_250]);
	assertEquals(at(100), [200_000, 20_000, 180_000, 0, 0]);
	// §5 F5 in words: "the team gets £900. You get back £1,025".
	assertEquals(money(90_000), "£900.00");
	assertEquals(money(102_500), "£1,025.00");
});

test("fair exit: matches figures read back from finance.fn_fair_exit_split", () => {
	// `SELECT (finance.fn_fair_exit_split(a, t * 100, finance.fn_client_fee_minor(a, 'GBP'), p,
	// finance.fn_fee_terms(NULL, NULL, 'GBP'))).*`, 2026-12-15.
	const live: Array<[number, number, number, [number, number, number, number]]> = [
		[150_000, 25, 0, [37_500, 4_500, 33_000, 116_250]],
		[150_000, 50, 0, [75_000, 9_000, 66_000, 77_500]],
		[150_000, 75, 0, [112_500, 13_250, 99_250, 38_750]],
		[1_050, 50, 0, [525, 100, 425, 543]],
		[1_999, 25, 0, [499, 100, 399, 1_552]],
		[1_999, 75, 0, [1_499, 179, 1_320, 518]],
		[33_333, 75, 90_000, [24_999, 2_699, 22_300, 8_626]],
		[200_000, 50, 390_000, [100_000, 8_200, 91_800, 102_500]],
	];
	for (const [amount, tier, paid, [share, fee, payout, refund]] of live) {
		const split = fairExitSplit(amount, tier, FEES, paid);
		assertEquals(
			[split.shareMinor, split.feeMinor, split.payoutMinor, split.refundMinor],
			[share, fee, payout, refund],
			`${amount} at ${tier}%`,
		);
	}
});

test("fair exit: the commission falls on the earned share only, and every penny is accounted for", () => {
	for (const tier of FAIR_EXIT_TIERS) {
		for (let amount = 1; amount <= 20_000; amount += 113) {
			const split = fairExitSplit(amount, tier, FEES);
			assertEquals(split.feeMinor, commissionOn(split.shareMinor, FEES));
			assertEquals(
				split.payoutMinor + split.feeMinor + split.refundMinor - split.serviceFeeBackMinor,
				amount,
			);
			assert(split.refundMinor >= 0 && split.payoutMinor >= 0);
		}
	}
});

test("fair exit: only 0, 25, 50, 75 or 100 — the doors refuse any other tier", () => {
	assertEquals([...FAIR_EXIT_TIERS], [0, 25, 50, 75, 100]);
	for (const tier of [-25, 10, 33, 101, 50.5, Number.NaN]) {
		assertThrows(() => fairExitSplit(200_000, tier, FEES), RangeError);
		assert(!isFairExitTier(tier));
	}
});

test("fair exit: the floor is the least Stage 2 settles at — the client's pick only raises it", () => {
	assertEquals(FAIR_EXIT_DEMO_FLOOR, 50);
	assertEquals(offeredDemoTiers(), [50, 75, 100]);
	assertEquals(FAIR_EXIT_TIERS.map(settleTier), [50, 50, 50, 75, 100]);
	assertEquals(paymentsView({ stop: 2, fairExit: 25 }, FEES).exit?.tier, 50, "raised to the floor");
	assertEquals(paymentsView({ stop: 2, fairExit: 100 }, FEES).exit?.tier, 100);
});
// #endregion

// #region Formatting
test("formatting: GBP en-GB figures, whole prices, the project's total with its service fee", () => {
	assertEquals(money(142_500), "£1,425.00");
	assertEquals(price(150_000), "£1,500");
	assertEquals(price(142_550), "£1,425.50");
	// £1,500 + £2,000 + £1,500, each stage with its own £50 service fee.
	assertEquals(projectLine(FEES), "A £5,150 project in 3 stages");
	assertEquals(projectFeeLine(FEES), "£150 of it is our service fee.");
	assertEquals(projectLine(null), "A project in 3 stages");
	assertEquals(projectFeeLine(null), null);
});
// #endregion

// #region The journey
test("journey: the five stops and their labels, verbatim (§4.4)", () => {
	assertEquals(JOURNEY.map((stop) => JOURNEY_LABEL[stop]), [
		"Held safely",
		"You approve",
		"Team paid",
		"Clears in 7 days",
		"Withdraw to bank",
	]);
	assertEquals(clampStop(-3), 0);
	assertEquals(clampStop(9), 4);
	assertEquals(clampStop(2.7), 2);
	assertEquals(clampStop(Number.NaN), 0);
});

test("journey: held — the wallet goes down by Stage 1's price and its service fee (C2, K4)", () => {
	const view = paymentsView({ stop: 0, fairExit: null }, FEES);
	assertEquals(view.walletMinor, 600_000 - 155_000);
	assertEquals(view.stages.map((stage) => stage.buyerMinor), [155_000, 205_000, 155_000]);
	assertEquals(view.stages.map((stage) => stage.status), ["funded", null, null]);
	assertEquals(view.release, null);
	assertEquals(view.team, {
		paid: false,
		withdrawing: false,
		clearingMinor: null,
		availableMinor: null,
		withdrawingMinor: null,
	});
	assertEquals(paymentsView({ stop: 1, fairExit: null }, FEES), {
		...view,
		stop: 1,
		stopId: "approve",
	});
});

test("journey: approved — the team receives the net, and Chain Reaction holds Stage 2 (C4, D1, E1)", () => {
	const view = paymentsView({ stop: 2, fairExit: null }, FEES);
	assertEquals(view.release, { grossMinor: 150_000, feeMinor: 17_000, payoutMinor: 133_000 });
	assertEquals(view.stages.map((stage) => stage.status), ["team_paid", "funded", null]);
	assertEquals(view.walletMinor, 600_000 - 155_000 - 205_000);
	assertEquals(view.team, {
		paid: true,
		withdrawing: false,
		clearingMinor: 133_000,
		availableMinor: 0,
		withdrawingMinor: 0,
	});
	assertEquals(paymentsView({ stop: 3, fairExit: null }, FEES).team, view.team);
});

test("journey: withdraw — the withdrawal takes the cleared money out of Available at once (E1, E2)", () => {
	const view = paymentsView({ stop: 4, fairExit: null }, FEES);
	// `begin_payout` debits the wallet when the payout starts: the money is on its way, not Available.
	assertEquals(view.team, {
		paid: true,
		withdrawing: true,
		clearingMinor: 0,
		availableMinor: 0,
		withdrawingMinor: 133_000,
	});
	assertEquals(view.walletMinor, 240_000);
	const team = view.team;
	assertEquals(
		(team.clearingMinor ?? 0) + (team.availableMinor ?? 0) + (team.withdrawingMinor ?? 0),
		view.release?.payoutMinor,
		"the team's payout is in exactly one place",
	);
});

test("journey: a short wallet leaves Stage 2 unheld — Chain Reaction never overdraws", () => {
	// £3,550 leaves £2,000 after Stage 1: Stage 2's price, but not its service fee.
	const fixture = { ...PAYMENTS_FIXTURE, walletMinor: 355_000 };
	const view = paymentsView({ stop: 2, fairExit: null }, FEES, fixture);
	assertEquals(view.stages.map((stage) => stage.status), ["team_paid", null, null]);
	assertEquals(view.walletMinor, 200_000);
});

test("fair exit: Stage 2 ends at the tier or its floor — once the window closes the share clears, the rest is back, Cancelled (F3–F6)", () => {
	for (const picked of FAIR_EXIT_TIERS) {
		const tier = settleTier(picked);
		const split = fairExitSplit(200_000, tier, FEES, PAID);
		for (const stop of [0, 2, 4]) {
			const view = paymentsView({ stop, fairExit: picked }, FEES);
			assertEquals(view.stop, FAIR_EXIT_FROM_STOP);
			assertEquals(view.stages.map((stage) => stage.status), ["team_paid", "cancelled", null]);
			assertEquals(view.exit, { stageId: "stage-2", tier, split });
			assertEquals(view.walletMinor, 240_000 + split.refundMinor);
			assertEquals(view.team.clearingMinor, 133_000 + split.payoutMinor);
		}
	}
});

test("schedule unavailable: every figure a fee has been through is null; the story stands", () => {
	const paid = paymentsView({ stop: 2, fairExit: null }, null);
	assertEquals(paid.release, { grossMinor: 150_000, feeMinor: null, payoutMinor: null });
	assertEquals(paid.team.clearingMinor, null);
	assertEquals(paid.walletMinor, null);
	assertEquals(paid.stages.map((stage) => [stage.status, stage.buyerMinor]), [
		["team_paid", null],
		["funded", null],
		[null, null],
	]);
	const exit = paymentsView({ stop: 2, fairExit: 50 }, null);
	assertEquals(exit.exit, { stageId: "stage-2", tier: 50, split: null });
	assertEquals(exit.walletMinor, null);
});

test("purity: the same choice always draws the same picture, both ways along the scrubber", () => {
	const forward = JOURNEY.map((_, stop) => paymentsView({ stop, fairExit: null }, FEES));
	const back = [...JOURNEY.keys()].reverse().map((stop) =>
		paymentsView({ stop, fairExit: null }, FEES)
	);
	assertEquals(forward, back.reverse());
});
// #endregion

// #region Copy
/** Frame 6's first sentence: Stage 2's floor, and the tiers left to pick over it. */
const PROMPT =
	"Work stopped on Stage 2? Half its time has passed, so the team has earned at least 50%. Pick 50%, 75% or 100% done.";

test("frames: the six frames, verbatim, every figure from the schedule (§4.4)", () => {
	assertEquals(paymentsFrames(FEES).map((frame) => frame.lines), [
		[
			"You pay £1,550 for Stage 1. It's held safely, marked Funded.",
			"That's £1,500 for the work and a £50 service fee. Nothing else comes off your wallet.",
		],
		["The team works. Your money stays held."],
		["You approve. The team receives £1,330.00 after a £170.00 commission."],
		["Their money clears in 7 days. Then they withdraw it to their bank."],
		["Stage 2 is paid for from your wallet, so work keeps going."],
		[
			PROMPT,
			"At 50%: the team gets £900.00. You get back £1,025.00, £25.00 of it service fee, when the 48-hour contest window closes.",
		],
	]);
});

test("frames: without the schedule, the words stand and every figure drops (§4)", () => {
	const lines = paymentsFrames(null).map((frame) => frame.lines);
	assertEquals(lines[0], ["You pay for Stage 1. It's held safely, marked Funded."]);
	assertEquals(lines[2], ["You approve. The team is paid."]);
	assertEquals(lines[5], [PROMPT]);
	assertEquals(approvedLine(150_000, null), "You approve. The team is paid.");
	assertEquals(fairExitPrompt(), PROMPT);
	for (const text of lines.flat()) assert(!/£|fee\b|commission/.test(text), text);
});

test("frames: each frame draws a state the journey can reach", () => {
	for (const frame of paymentsFrames(FEES)) {
		const view = paymentsView(frame.choice, FEES);
		assert(view.stages.some((stage) => stage.id === frame.focus));
	}
	assertEquals(paymentsView(paymentsFrames(FEES)[5].choice, FEES).exit?.tier, 50);
});

test("live lines: each stop says its frames' sentences, and the withdrawal's outcome (E2)", () => {
	const at = (stop: number) => stopLines(paymentsView({ stop, fairExit: null }, FEES), FEES);
	assertEquals(at(2), [
		"You approve. The team receives £1,330.00 after a £170.00 commission.",
		"Stage 2 is paid for from your wallet, so work keeps going.",
	]);
	assertEquals(at(3), ["Their money clears in 7 days."]);
	assertEquals(at(4), [
		"Then they withdraw it to their bank.",
		"Withdrawal started. Stripe sends it to the bank.",
	]);
});

test("fair exit lines: the results once the contest window closes, verbatim, and the claims' words without the schedule (F3, F4, E1)", () => {
	assertEquals(fairExitLines(paymentsView({ stop: 2, fairExit: 50 }, FEES)), {
		team: "Team receives £900.00 · after the 48-hour contest window, then clears in 7 days",
		back:
			"Back to you £1,025.00, £25.00 of it service fee · when the 48-hour contest window closes",
	});
	assertEquals(
		fairExitLines(paymentsView({ stop: 2, fairExit: 25 }, FEES)),
		fairExitLines(paymentsView({ stop: 2, fairExit: 50 }, FEES)),
		"a pick under the floor settles at the floor",
	);
	assertEquals(fairExitLines(paymentsView({ stop: 2, fairExit: 75 }, FEES)), {
		team: "Team receives £1,350.00 · after the 48-hour contest window, then clears in 7 days",
		back: "Back to you £512.50, £12.50 of it service fee · when the 48-hour contest window closes",
	});
	assertEquals(fairExitLines(paymentsView({ stop: 2, fairExit: 100 }, FEES)), {
		team: "Team receives £1,800.00 · after the 48-hour contest window, then clears in 7 days",
		back: "Back to you £0.00 · when the 48-hour contest window closes",
	});
	assertEquals(fairExitLines(paymentsView({ stop: 2, fairExit: 50 }, null)), {
		team: "Team paid · after the 48-hour contest window, then clears in 7 days",
		back:
			"The rest comes back to you, with its part of the service fee, when the 48-hour contest window closes.",
	});
	assertEquals(fairExitLines(paymentsView({ stop: 2, fairExit: null }, FEES)), null);
});

test("copy: no banned word reaches the demo (§4 'Banned in page copy')", () => {
	const banned =
		/\b(escrow|release|squad|instant payout|until you approve|only paid when you approve)\b/i;
	const text = [
		...paymentsFrames(FEES).flatMap((frame) => frame.lines),
		...paymentsFrames(null).flatMap((frame) => frame.lines),
		...JOURNEY.flatMap((stop) =>
			stopLines(paymentsView({ stop: JOURNEY.indexOf(stop), fairExit: null }, FEES), FEES)
		),
		...Object.values(JOURNEY_LABEL),
	];
	for (const line of text) assert(!banned.test(line), line);
});
// #endregion
