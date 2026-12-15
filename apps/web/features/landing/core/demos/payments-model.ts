/**
 * payments-model — the demo stage's Payment protection (`?demo=payments`) as a pure simulation over
 * a typed fixture (`flows/LANDING.md` §4.4 "Payment protection", §5 rows B1, B2, B6, C1, C2, C4, D1,
 * E1, E2, F2–F6, K4, §6 V2). It never fetches and never writes: every figure is integer minor units.
 *
 * The arithmetic is the database's (`supabase/migrations/00001200_functions_finance_core.sql`), so the
 * example can never promise a figure the product would not pay:
 *
 *   - **Hold** (`finance.fn_client_fee_minor`): the client pays the stage's price and the service fee on
 *     it, capped per stage (C2). Every price the client reads here is that one total.
 *   - **Release** (`finance.fn_release_ticket_escrow`): the commission comes out of the team's payment, in
 *     brackets of what this client has already paid them, rounded down once; `payout := amount + bonus −
 *     fee`, never below 0 (C4).
 *   - **Fair Exit** (`finance.fn_fair_exit_split`, which `fn_fair_exit_release` settles with): the work
 *     settles at the higher of the client's tier and the floor the server derives
 *     (`projects.fn_fair_exit_floor`; Decision #338 ruling P1), each one of `fair-exit-rule.ts`'s tiers and
 *     floors (`bp := tier × 100`); `share := (amount × bp) / 10000`; the commission is taken on the share
 *     alone. The money then waits out the 48-hour contest window (Decision #594); when it closes the team
 *     is paid `share − fee` through the 7-day clearing, and the rest goes back to the payer with the part
 *     of the service fee the share did not earn (F4); the stage reads Cancelled (F6). The picture shows the
 *     settlement once the window has closed; the words say when.
 *
 * Every fee runs through `fee-schedule.ts`, the fee engine's own arithmetic over the live schedule. With
 * the schedule unavailable (`fees` null) no figure shows and the copy drops its fee clauses (§4 "If the
 * fee is unavailable").
 *
 * The story it tells (the §4.4 fixture): a £6,000 wallet and a project in three stages priced £1,500,
 * £2,000 and £1,500, by a team new to this client. Stage 1 is paid for from the wallet and held; the client approves it; the team
 * is paid and Chain Reaction pays for Stage 2 from the wallet (D1); the team's money clears in 7 days
 * and is withdrawn to their bank. "Try Fair Exit" ends Stage 2 instead: half its time has passed, so
 * its floor is 50%, and the client picks that or more.
 */
import type { PublicFees } from "@projective/types/marketing";
import { formatMoney } from "@ui/display/core/currency-store.ts";
import { commissionOn, serviceFeeBack, stageMoney } from "@features/marketing/core/fee-schedule.ts";
import {
	contestWindowPhrase,
	FAIR_EXIT_TIERS,
	type FairExitFloorTier,
	type FairExitTier,
	isFairExitTier,
	tierList,
	tiersFrom,
} from "../fair-exit-rule.ts";

export { FAIR_EXIT_TIERS, type FairExitTier, isFairExitTier };

// #region Fixture
/** One stage of the example project. */
export interface PaymentsStage {
	id: string;
	name: string;
	/** The stage's price (minor units), before the client's service fee: what the commission comes out of. */
	priceMinor: number;
}

/** The example: the client's wallet and the project's stages, in order. */
export interface PaymentsFixture {
	/** ISO 4217; every amount is in it. */
	currency: string;
	/** The client's spendable wallet balance before anything is paid (minor units). */
	walletMinor: number;
	stages: readonly PaymentsStage[];
}

/** The §4.4 fixture: wallet £6,000; stages £1,500 / £2,000 / £1,500. */
export const PAYMENTS_FIXTURE: PaymentsFixture = {
	currency: "GBP",
	walletMinor: 600_000,
	stages: [
		{ id: "stage-1", name: "Stage 1", priceMinor: 150_000 },
		{ id: "stage-2", name: "Stage 2", priceMinor: 200_000 },
		{ id: "stage-3", name: "Stage 3", priceMinor: 150_000 },
	],
};

/** The locale every figure is formatted in (§4: GBP, en-GB). */
export const PAYMENTS_LOCALE = "en-GB";

/** Days a payout stays pending before it can be withdrawn (`pending_release_days`, E1). */
export const CLEARS_IN_DAYS = 7;
// #endregion

// #region Arithmetic — the SQL, mirrored
/** One escrow released to its payee. */
export interface ReleaseSplit {
	/** The stage's price. */
	grossMinor: number;
	/** The commission, deducted from the payee. */
	feeMinor: number;
	/** What the team receives. */
	payoutMinor: number;
}

/**
 * The release of one held escrow (`fn_release_ticket_escrow`) to a team this client has already paid
 * `paidMinor`: the commission on the amount, then the payout, which is the amount plus any deadline
 * bonus less the commission, floored at 0. The commission is never charged on the bonus.
 */
export function releaseSplit(
	amountMinor: number,
	fees: PublicFees,
	paidMinor = 0,
	bonusMinor = 0,
): ReleaseSplit {
	const feeMinor = commissionOn(amountMinor, fees, paidMinor);
	return {
		grossMinor: amountMinor,
		feeMinor,
		payoutMinor: Math.max(0, amountMinor + bonusMinor - feeMinor),
	};
}

/**
 * Stage 2's floor when the visitor ends it: half its time has passed (`elapsed_mid`), so the team has
 * earned at least 50% and the client may only raise it.
 */
export const FAIR_EXIT_DEMO_FLOOR: FairExitFloorTier = 50;

/** The tiers the demo offers over its floor, in order. */
export function offeredDemoTiers(): FairExitTier[] {
	return tiersFrom(FAIR_EXIT_DEMO_FLOOR);
}

/** The tier Stage 2 settles at: the higher of the tier picked and its floor. */
export function settleTier(tier: FairExitTier): FairExitTier {
	return tier >= FAIR_EXIT_DEMO_FLOOR ? tier : FAIR_EXIT_DEMO_FLOOR;
}

/** One escrow ended under Fair Exit — what `fn_fair_exit_split` answers. */
export interface FairExitSplit {
	/** The share the team earned: the tier's basis points of the price. */
	shareMinor: number;
	/** The commission on that share only. */
	feeMinor: number;
	/** What the team receives, clearing in 7 days. */
	payoutMinor: number;
	/** The part of the client's service fee the share did not earn. */
	serviceFeeBackMinor: number;
	/** What goes back to the client: the rest of the price and {@link serviceFeeBackMinor}. */
	refundMinor: number;
}

/**
 * Fair Exit on one held escrow at the tier it settles at (`fn_fair_exit_split`), for a team this client
 * has already paid `paidMinor`: `bp = tier × 100`; `share = (amount × bp) / 10000`; the commission on the
 * share; `payout = max(share − fee, 0)`; `refund = max(amount − share, 0)` and the service fee the share
 * did not earn.
 *
 * @throws When `tier` is not one of {@link FAIR_EXIT_TIERS} — the doors refuse it.
 */
export function fairExitSplit(
	amountMinor: number,
	tier: number,
	fees: PublicFees,
	paidMinor = 0,
): FairExitSplit {
	if (!isFairExitTier(tier)) {
		throw new RangeError(`Fair-exit tier must be ${tierList()} (got ${tier}).`);
	}
	const bp = tier * 100;
	const shareMinor = Math.floor((amountMinor * bp) / 10_000);
	const feeMinor = commissionOn(shareMinor, fees, paidMinor);
	const serviceFeeBackMinor = serviceFeeBack(shareMinor, amountMinor, fees);
	return {
		shareMinor,
		feeMinor,
		payoutMinor: Math.max(shareMinor - feeMinor, 0),
		serviceFeeBackMinor,
		refundMinor: Math.max(amountMinor - shareMinor, 0) + serviceFeeBackMinor,
	};
}
// #endregion

// #region Formatting
/** A figure to the penny: `£1,330.00` (the app's `formatMoney`, GBP, en-GB). */
export function money(minor: number, currency = PAYMENTS_FIXTURE.currency): string {
	return formatMoney(minor, currency, PAYMENTS_LOCALE);
}

/** An amount as the copy deck writes it: whole pounds lose their pence (`£1,550`). */
export function price(minor: number, currency = PAYMENTS_FIXTURE.currency): string {
	return money(minor, currency).replace(/\.00$/, "");
}
// #endregion

// #region The journey — the scrubber's five stops
/** The scrubber's stops, in order (§4.4: Held safely → You approve → Team paid → Clears in 7 days → Withdraw to bank). */
export const JOURNEY = ["held", "approve", "paid", "clearing", "withdrawn"] as const;

/** One stop of the {@link JOURNEY}. */
export type JourneyStop = typeof JOURNEY[number];

/** Each stop's label (§4.4, verbatim). */
export const JOURNEY_LABEL: Readonly<Record<JourneyStop, string>> = {
	held: "Held safely",
	approve: "You approve",
	paid: "Team paid",
	clearing: "Clears in 7 days",
	withdrawn: "Withdraw to bank",
};

/** A stage's lifecycle word: its funding tag or, once ended, its stage status; `null` while nothing is held. */
export type PaymentsStageStatus = "funded" | "team_paid" | "cancelled" | null;

/** Each status's label: the product's `FUNDING_STATE_LABEL` "Funded", a release shown as "Team paid" (#283 (b)), the stage's "Cancelled" (F6). */
export const STAGE_STATUS_LABEL: Readonly<Record<Exclude<PaymentsStageStatus, null>, string>> = {
	funded: "Funded",
	team_paid: "Team paid",
	cancelled: "Cancelled",
};

/** Each status's role tone, as the product's `FUNDING_TONE` assigns it (Funded success; Released neutral). */
export const STAGE_STATUS_TONE: Readonly<
	Record<Exclude<PaymentsStageStatus, null>, "success" | "neutral">
> = {
	funded: "success",
	team_paid: "neutral",
	cancelled: "neutral",
};

/** What the visitor chose: a stop on the scrubber, and a Fair Exit tier while Fair Exit is on. */
export interface PaymentsChoice {
	/** Index into {@link JOURNEY}. */
	stop: number;
	/** The tier Stage 2 ends at, or `null` while Fair Exit is off. */
	fairExit: FairExitTier | null;
}

/** One stage as the demo draws it. */
export interface PaymentsStageView extends PaymentsStage {
	/** What the client pays for it, service fee included; `null` while the schedule is unknown. */
	buyerMinor: number | null;
	status: PaymentsStageStatus;
}

/** The team's side of the money (the freelancers' wallet labels, E1). */
export interface TeamMoney {
	/** Paid out and still clearing ("Clearing · 7 days"); `null` when the schedule, and so the net, is unknown. */
	clearingMinor: number | null;
	/** Cleared and spendable ("Available"); a withdrawal takes its amount out at once. */
	availableMinor: number | null;
	/**
	 * On its way to the bank: a started withdrawal debits Available the moment it starts
	 * (`finance.begin_payout` calls `fn_wallet_debit`, `00001240:381-383`), so the money is shown
	 * here and no longer as Available. `null` when the schedule, and so the net, is unknown.
	 */
	withdrawingMinor: number | null;
	/** A withdrawal has started: "Withdrawal started. Stripe sends it to the bank." */
	withdrawing: boolean;
	/** Anything has been paid to the team at all. */
	paid: boolean;
}

/** The whole picture at one {@link PaymentsChoice}. */
export interface PaymentsView {
	/** The clamped stop index the picture is drawn at. */
	stop: number;
	stopId: JourneyStop;
	fairExit: FairExitTier | null;
	/** The client's spendable wallet balance; `null` while what each payment takes from it is unknown. */
	walletMinor: number | null;
	stages: PaymentsStageView[];
	/** Stage 1's release, once approved; its figures are `null` while the schedule is unknown. */
	release: { grossMinor: number; feeMinor: number | null; payoutMinor: number | null } | null;
	/** Stage 2 ended under Fair Exit, or `null`; its `split` is `null` while the schedule is unknown. */
	exit: { stageId: string; tier: FairExitTier; split: FairExitSplit | null } | null;
	team: TeamMoney;
}

/** The stop index Fair Exit needs: Stage 1 approved, so Stage 2 is held and under way. */
export const FAIR_EXIT_FROM_STOP = JOURNEY.indexOf("paid");

/** `stop` clamped into the journey. */
export function clampStop(stop: number): number {
	if (!Number.isFinite(stop)) return 0;
	return Math.min(JOURNEY.length - 1, Math.max(0, Math.trunc(stop)));
}

/**
 * The picture at `choice` — a pure function of the stop, the Fair Exit tier and the fee schedule, so the
 * scrubber can move both ways and always lands on the same state.
 *
 *   - **Held safely**: Stage 1 is paid for from the wallet, its price and service fee (C2), and held:
 *     Funded.
 *   - **You approve**: the team works; the money stays held.
 *   - **Team paid**: the release — the team receives the price less the commission (C4), clearing in 7
 *     days — and Chain Reaction holds Stage 2 from the wallet, which covers it (D1).
 *   - **Clears in 7 days**: still clearing.
 *   - **Withdraw to bank**: cleared to Available, then withdrawn (E2): the withdrawal takes the
 *     amount out of Available at once, so it is shown on its way to the bank, never in both places.
 *
 * With Fair Exit on, Stage 2 ends the moment it is held — the "Team paid" stop
 * ({@link FAIR_EXIT_FROM_STOP}), whatever the scrubber says, since Fair Exit needs a held stage — at
 * the higher of the tier and its floor ({@link settleTier}). The picture is the settlement once the
 * contest window has closed: the team's share less its commission joins what is clearing, the rest is
 * back in the wallet with its part of the service fee, and the stage reads Cancelled. The scrubber's own stop is kept, so turning Fair Exit
 * off goes back to it.
 */
export function paymentsView(
	choice: PaymentsChoice,
	fees: PublicFees | null,
	fixture: PaymentsFixture = PAYMENTS_FIXTURE,
): PaymentsView {
	const fairExit = choice.fairExit !== null && isFairExitTier(choice.fairExit)
		? settleTier(choice.fairExit)
		: null;
	const stop = fairExit === null ? clampStop(choice.stop) : FAIR_EXIT_FROM_STOP;
	const at = (id: JourneyStop) => stop >= JOURNEY.indexOf(id);
	const [first, second] = fixture.stages;
	/** What a stage takes from the wallet; with the schedule unknown the bare price, which no figure shows. */
	const hold = (stage: PaymentsStage) =>
		fees === null ? stage.priceMinor : stageMoney(stage.priceMinor, fees).buyerMinor;

	let walletMinor = fixture.walletMinor - hold(first);
	const status: PaymentsStageStatus[] = fixture.stages.map((
		_,
		index,
	) => (index === 0 ? "funded" : null));

	let release: PaymentsView["release"] = null;
	if (at("paid")) {
		const split = fees === null ? null : releaseSplit(first.priceMinor, fees);
		release = {
			grossMinor: first.priceMinor,
			feeMinor: split?.feeMinor ?? null,
			payoutMinor: split?.payoutMinor ?? null,
		};
		status[0] = "team_paid";
		// Chain Reaction: the same task moves on and its next stage is held from the live balance.
		if (second && walletMinor >= hold(second)) {
			walletMinor -= hold(second);
			status[1] = "funded";
		}
	}

	let exit: PaymentsView["exit"] = null;
	if (fairExit !== null && second && status[1] === "funded") {
		// Stage 1 is what this client has already paid the team.
		const split = fees === null
			? null
			: fairExitSplit(second.priceMinor, fairExit, fees, first.priceMinor);
		exit = { stageId: second.id, tier: fairExit, split };
		walletMinor += split?.refundMinor ?? 0;
		status[1] = "cancelled";
	}

	const releaseNet = release?.payoutMinor ?? null;
	const exitNet = exit?.split?.payoutMinor ?? null;
	const unknown = fees === null;
	const cleared = at("withdrawn");
	const team: TeamMoney = {
		paid: release !== null,
		withdrawing: cleared,
		clearingMinor: unknown || release === null
			? null
			: (cleared ? 0 : releaseNet ?? 0) + (exit === null ? 0 : exitNet ?? 0),
		availableMinor: unknown || release === null ? null : 0,
		withdrawingMinor: unknown || release === null ? null : cleared ? releaseNet : 0,
	};

	return {
		stop,
		stopId: JOURNEY[stop],
		fairExit: exit === null ? null : fairExit,
		walletMinor: unknown ? null : walletMinor,
		stages: fixture.stages.map((stage, index) => ({
			...stage,
			buyerMinor: unknown ? null : hold(stage),
			status: status[index],
		})),
		release,
		exit,
		team,
	};
}
// #endregion

// #region Copy
/**
 * The viewport's heading line, read off the fixture (§2.3 "demo viewport · ?demo=payments"): "A
 * £5,150 project in 3 stages", the total the client pays for all of them. Without the schedule the total
 * is unknown, so the line keeps its words alone.
 */
export function projectLine(
	fees: PublicFees | null,
	fixture: PaymentsFixture = PAYMENTS_FIXTURE,
): string {
	const stages = `project in ${fixture.stages.length} stages`;
	if (fees === null) return `A ${stages}`;
	const total = fixture.stages.reduce(
		(sum, stage) => sum + stageMoney(stage.priceMinor, fees).buyerMinor,
		0,
	);
	return `A ${price(total, fixture.currency)} ${stages}`;
}

/** The service fee inside {@link projectLine}'s total: "£150 of it is our service fee." */
export function projectFeeLine(
	fees: PublicFees | null,
	fixture: PaymentsFixture = PAYMENTS_FIXTURE,
): string | null {
	if (fees === null) return null;
	const total = fixture.stages.reduce(
		(sum, stage) => sum + stageMoney(stage.priceMinor, fees).serviceFeeMinor,
		0,
	);
	return `${price(total, fixture.currency)} of it is our service fee.`;
}

/** The demo's fixed words (§4.4 "Payment protection", verbatim; the labels name the demo's own parts). */
export const PAYMENTS_COPY = {
	wallet: "Your wallet",
	team: "The team",
	clearing: "Clearing · 7 days",
	available: "Available",
	/** The ledger's label for the money on its way to the bank (E2). */
	withdrawal: "Withdrawal started",
	withdrawn: "Withdrawal started. Stripe sends it to the bank.",
	approve: "Approve and pay",
	fairExitToggle: "Try Fair Exit",
	fairExitQuestion: "How much of the stage was done?",
	scrubber: "Where the money is",
} as const;

/** The frames (§4.4 "Payment protection" 1–6): each frame's lines, and the stop and tier it shows. */
export interface PaymentsFrame {
	lines: string[];
	choice: PaymentsChoice;
	/** The stage the frame speaks about, which the picture marks. */
	focus: string;
}

/** What the client pays for a stage, then what the total is made of; the words alone without the schedule. */
function paidLines(
	stage: PaymentsStage,
	fees: PublicFees | null,
	currency: string,
): string[] {
	if (fees === null) return [`You pay for ${stage.name}. It's held safely, marked Funded.`];
	const money = stageMoney(stage.priceMinor, fees);
	return [
		`You pay ${
			price(money.buyerMinor, currency)
		} for ${stage.name}. It's held safely, marked Funded.`,
		`That's ${price(money.priceMinor, currency)} for the work and a ${
			price(money.serviceFeeMinor, currency)
		} service fee. Nothing else comes off your wallet.`,
	];
}

/** What the client gets back when Stage 2 ends at `split`, with the service fee in it named. */
function backWords(split: FairExitSplit, currency: string): string {
	return split.serviceFeeBackMinor > 0
		? `${money(split.refundMinor, currency)}, ${
			money(split.serviceFeeBackMinor, currency)
		} of it service fee`
		: money(split.refundMinor, currency);
}

/** The frame-mode sequence, verbatim, with the fee clauses resolved or dropped (§4). */
export function paymentsFrames(
	fees: PublicFees | null,
	fixture: PaymentsFixture = PAYMENTS_FIXTURE,
): PaymentsFrame[] {
	const [first, second] = fixture.stages;
	const exit = fees === null ? null : fairExitSplit(second.priceMinor, 50, fees, first.priceMinor);
	return [
		{
			lines: paidLines(first, fees, fixture.currency),
			choice: { stop: 0, fairExit: null },
			focus: first.id,
		},
		{
			lines: ["The team works. Your money stays held."],
			choice: { stop: 1, fairExit: null },
			focus: first.id,
		},
		{
			lines: [approvedLine(first.priceMinor, fees, fixture.currency)],
			choice: { stop: 2, fairExit: null },
			focus: first.id,
		},
		{
			lines: ["Their money clears in 7 days. Then they withdraw it to their bank."],
			choice: { stop: 4, fairExit: null },
			focus: first.id,
		},
		{
			lines: [`${second.name} is paid for from your wallet, so work keeps going.`],
			choice: { stop: 2, fairExit: null },
			focus: second.id,
		},
		{
			lines: [
				`Work stopped on ${second.name}? Half its time has passed, so the team has earned at least ${FAIR_EXIT_DEMO_FLOOR}%. Pick ${
					tierList(offeredDemoTiers())
				} done.`,
				...(exit === null ? [] : [
					`At 50%: the team gets ${money(exit.payoutMinor, fixture.currency)}. You get back ${
						backWords(exit, fixture.currency)
					}, when ${contestWindowPhrase()} closes.`,
				]),
			],
			choice: { stop: FAIR_EXIT_FROM_STOP, fairExit: 50 },
			focus: second.id,
		},
	];
}

/** Frame 3: "You approve. The team receives {net} after a {commission} commission." — or, without the schedule, "You approve. The team is paid." */
export function approvedLine(
	grossMinor: number,
	fees: PublicFees | null,
	currency = PAYMENTS_FIXTURE.currency,
): string {
	if (fees === null) return "You approve. The team is paid.";
	const { payoutMinor, feeMinor } = releaseSplit(grossMinor, fees);
	return `You approve. The team receives ${money(payoutMinor, currency)} after a ${
		money(feeMinor, currency)
	} commission.`;
}

/**
 * What the live demo says at its stop (the frames' sentences, placed where they happen): Held safely
 * is frame 1; You approve frame 2; Team paid frames 3 and 5 (the release, then Chain Reaction);
 * Clears in 7 days and Withdraw to bank split frame 4 and add the withdrawal's outcome (E2).
 */
export function stopLines(
	view: PaymentsView,
	fees: PublicFees | null,
	fixture: PaymentsFixture = PAYMENTS_FIXTURE,
): string[] {
	const frames = paymentsFrames(fees, fixture);
	switch (view.stopId) {
		case "held":
			return frames[0].lines;
		case "approve":
			return frames[1].lines;
		case "paid":
			return [...frames[2].lines, ...frames[4].lines];
		case "clearing":
			return ["Their money clears in 7 days."];
		case "withdrawn":
			return ["Then they withdraw it to their bank.", PAYMENTS_COPY.withdrawn];
	}
}

/**
 * The Fair Exit result lines (§4.4 controls, F3, F4), once the contest window (Decision #594) has
 * closed: "Team receives {x} · after the 48-hour contest window, then clears in 7 days" and "Back to
 * you {y}, {z} of it service fee · when the 48-hour contest window closes". Without the schedule the
 * figures are hidden (§4) and the lines fall back to the claims' own words, "Team paid · after the
 * 48-hour contest window, then clears in 7 days" (E1) and "The rest comes back to you, with its part of
 * the service fee, when the 48-hour contest window closes." (F4).
 */
export function fairExitLines(
	view: PaymentsView,
	fixture: PaymentsFixture = PAYMENTS_FIXTURE,
): { team: string; back: string } | null {
	const exit = view.exit;
	if (!exit) return null;
	const contest = contestWindowPhrase();
	if (exit.split === null) {
		return {
			team: `Team paid · after ${contest}, then clears in 7 days`,
			back: `The rest comes back to you, with its part of the service fee, when ${contest} closes.`,
		};
	}
	return {
		team: `Team receives ${
			money(exit.split.payoutMinor, fixture.currency)
		} · after ${contest}, then clears in 7 days`,
		back: `Back to you ${backWords(exit.split, fixture.currency)} · when ${contest} closes`,
	};
}

/** The line Fair Exit mode opens with: frame 6's first sentence. */
export function fairExitPrompt(fixture: PaymentsFixture = PAYMENTS_FIXTURE): string {
	return paymentsFrames(null, fixture)[5].lines[0];
}
// #endregion
