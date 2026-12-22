import {
	FAIR_EXIT_TIERS,
	type FairExitBlocked,
	type FairExitFloor,
	type FairExitFloorBasis,
	type FairExitFloorTier,
	type FairExitPreview,
	type FairExitQuote,
	type FairExitState,
	type FairExitTier,
	type FairExitWindowStatus,
	formatTicketMoney,
	type TicketFairExitBlocked,
	type TicketFairExitPreview,
} from "../types/projects-types.ts";
import {
	clientFeeEarned,
	clientFeeFor,
	publishedFeeTerms,
	stageFeeFor,
} from "@projective/types/finance/fee";
import { disputeTimeLabel } from "./dispute-view.ts";

/**
 * fair-exit-model — the pure decisions behind every Fair Exit surface (Decisions #198, #338 ruling P1,
 * #594): the stage, ticket and engagement confirmations and the ticket's contest window.
 *
 * The server derives a FLOOR for each ticket — the least its work has earned — and the client's tier
 * only raises it: each ticket settles at the higher of the two. So the confirmations offer only the
 * tiers at or above the preview's lowest floor, open on the lowest of them, and name each ticket a
 * higher floor holds up. Every figure arrives from the server; nothing here computes money.
 */

// #region Tiers
/** One segment of the tier switch. */
export interface FairExitTierOption {
	label: string;
	value: string;
}

/** The help centre's article on Fair Exit, for the share switch's "?". */
export const FAIR_EXIT_HELP_HREF = "/help/disputes-and-fair-exit/end-a-stage-with-fair-exit";

/** A tier as a reader says it: `50%`. */
export function tierLabel(tier: number): string {
	return `${tier}%`;
}

/** Every tier the doors accept, as segment options, in order. */
export const FAIR_EXIT_TIER_OPTIONS: readonly FairExitTierOption[] = FAIR_EXIT_TIERS.map((
	tier,
) => ({
	label: tierLabel(tier),
	value: String(tier),
}));

/** The tiers a confirmation offers: those at or above the lowest floor, in order. */
export function offeredTiers(lowestFloor: number): FairExitTier[] {
	return FAIR_EXIT_TIERS.filter((tier) => tier >= lowestFloor);
}

/** {@link offeredTiers} as segment options. */
export function offeredTierOptions(lowestFloor: number): FairExitTierOption[] {
	return offeredTiers(lowestFloor).map((tier) => ({ label: tierLabel(tier), value: String(tier) }));
}

/** The tier a confirmation opens on: the lowest it offers. */
export function defaultFairExitTier(lowestFloor: number): FairExitTier {
	return offeredTiers(lowestFloor)[0] ?? 100;
}

/** The tier a segment value names, or null for anything else. */
export function parseFairExitTier(
	value: string | string[] | null | undefined,
): FairExitTier | null {
	const raw = Array.isArray(value) ? value[0] : value;
	return FAIR_EXIT_TIERS.find((tier) => String(tier) === raw) ?? null;
}

/** The preview's quote for a tier, or null when the preview does not carry one. */
export function quoteFor(
	preview: { tiers: readonly FairExitQuote[] } | null,
	tier: FairExitTier | null,
): FairExitQuote | null {
	if (!preview || tier === null) return null;
	return preview.tiers.find((q) => q.tier === tier) ?? null;
}
// #endregion

// #region Floors
/** Why a ticket's floor is what it is, in words for the client. */
export const FAIR_EXIT_BASIS_TEXT: Readonly<Record<FairExitFloorBasis, string>> = {
	elapsed_under_25: "nothing delivered yet",
	elapsed_mid: "half the time has passed",
	elapsed_over_75: "most of the time has passed",
	final_submission: "a submission is waiting for review",
	accepted_submission: "a submission was accepted",
	submission_on_file: "a submission is on file",
	nothing_delivered: "nothing delivered yet",
	unclaimed_prepaid: "nobody claimed it — refunded whole",
};

/** One ticket a higher floor holds above the chosen tier: its title, what it settles at, and why. */
export interface RaisedTicketLine {
	ticketId: string;
	title: string;
	/** `settles at 100%`. */
	settles: string;
	reason: string;
}

/** The tickets a higher floor holds up at `tier` — at most `limit`, and how many more there are. */
export interface RaisedTickets {
	lines: RaisedTicketLine[];
	more: number;
}

/** The tickets whose floor is above `tier`, so they settle at their floor instead. */
export function raisedTickets(
	floors: readonly FairExitFloor[],
	tier: FairExitTier | null,
	limit = 6,
): RaisedTickets {
	if (tier === null) return { lines: [], more: 0 };
	const raised = floors.filter((f) => f.basis !== "unclaimed_prepaid" && f.floorTier > tier);
	return {
		lines: raised.slice(0, limit).map((f) => ({
			ticketId: f.ticketId,
			title: f.ticketTitle,
			settles: `settles at ${tierLabel(f.floorTier)}`,
			reason: FAIR_EXIT_BASIS_TEXT[f.basis],
		})),
		more: Math.max(0, raised.length - limit),
	};
}

/** "2 more tickets settle higher" under a capped list, or null when nothing was left out. */
export function raisedMoreText(more: number): string | null {
	if (more <= 0) return null;
	return more === 1 ? "1 more ticket settles higher" : `${more} more tickets settle higher`;
}

/**
 * The one sentence every confirmation states before its commit (Decision #594): the work stops now,
 * each payment waits out the contest window, and the client's refund arrives when it closes. `claimed`
 * words it for an engagement's cancel, whose unclaimed money comes back at once.
 */
export function contestWindowSentence(
	hours: number,
	who = "the freelancer",
	scope: "all" | "claimed" = "all",
): string {
	const span = hours === 1 ? "1 hour" : `${hours} hours`;
	return scope === "claimed"
		? `Claimed work stops now. Its payment waits ${span} so ${who} can contest the tier; that part of your refund arrives when that window closes.`
		: `The work stops now. Each payment waits ${span} so ${who} can contest the tier; your refund arrives when that window closes.`;
}
// #endregion

// #region Dev floor override
/** The basis a forced floor reads with, so its line says something true of that floor. */
const FORCED_BASIS: Readonly<Record<FairExitFloorTier, FairExitFloorBasis>> = {
	0: "nothing_delivered",
	50: "elapsed_mid",
	100: "final_submission",
};

/** The Dev Context Switcher's forced floor, or null for `auto` and anything unknown. */
export function parseForcedFloor(raw: string | null | undefined): FairExitFloorTier | null {
	if (raw === "0") return 0;
	if (raw === "50") return 50;
	if (raw === "100") return 100;
	return null;
}

/**
 * A preview with every ticket's floor forced to `forced` (the dev `fairExitFloor` axis), or the
 * preview itself when nothing is forced. Client-side only: the figures stay the server's, and the door
 * still settles at the floors it derives.
 */
export function withForcedFloors<
	T extends { floors: readonly FairExitFloor[]; lowestFloor: FairExitFloorTier },
>(preview: T, forced: FairExitFloorTier | null): T {
	if (forced === null) return preview;
	return {
		...preview,
		lowestFloor: forced,
		floors: preview.floors.map((f) => ({ ...f, floorTier: forced, basis: FORCED_BASIS[forced] })),
	};
}

/** {@link withForcedFloors} for the one-ticket confirmation. */
export function withForcedTicketFloor(
	preview: TicketFairExitPreview,
	forced: FairExitFloorTier | null,
): TicketFairExitPreview {
	if (forced === null) return preview;
	return { ...preview, floorTier: forced, lowestFloor: forced, basis: FORCED_BASIS[forced] };
}
// #endregion

// #region Blocked
/** Why the stage cannot be ended, in words for the reviewer. */
export function blockedText(blocked: FairExitBlocked): string {
	return blocked === "settled"
		? "This stage is already settled, so there is nothing left to end."
		: "Nothing is held in escrow on this stage, so there is nothing to settle.";
}

/** Why one ticket cannot be ended now, in words for the client. */
export function ticketBlockedText(blocked: TicketFairExitBlocked): string {
	switch (blocked) {
		case "settled":
			return "This ticket is already settled, so there is nothing left to end.";
		case "window_open":
			return "This ticket was already ended under Fair Exit; its payment settles when the contest window closes.";
		case "no_stage":
			return "This ticket is not on a stage, so no payment is held for it.";
		case "nothing_held":
			return "Nothing is held in escrow for this ticket, so there is nothing to settle.";
		case "dispute":
			return "A dispute is open on this ticket's payment. Its ruling settles that money; end the ticket once it is resolved.";
	}
}
// #endregion

// #region Confirmation
/** The meta line under the figures: what else ending the stage does. */
export function fairExitConsequences(preview: FairExitPreview): string[] {
	const lines: string[] = [];
	if (preview.ticketsToCancel > 0) {
		lines.push(
			preview.ticketsToCancel === 1
				? "1 open ticket on this stage will be cancelled"
				: `${preview.ticketsToCancel} open tickets on this stage will be cancelled`,
		);
	}
	if (preview.prepaidCents > 0) {
		lines.push(`${preview.prepaidLabel} prepaid for unclaimed tickets comes back in full`);
	}
	return lines;
}

/**
 * The confirm fires only on an exitable preview, a quoted tier at or above its lowest floor, and
 * nothing in flight.
 */
export function canConfirmFairExit(
	preview:
		| { exitable: boolean; lowestFloor: FairExitFloorTier; tiers: readonly FairExitQuote[] }
		| null,
	tier: FairExitTier | null,
	busy: boolean,
): boolean {
	if (busy || preview === null || !preview.exitable || tier === null) return false;
	return tier >= preview.lowestFloor && quoteFor(preview, tier) !== null;
}
// #endregion

// #region Contest window
/** A window's lifecycle status, as its Tag reads it. */
export const FAIR_EXIT_STATUS_LABEL: Readonly<Record<FairExitWindowStatus, string>> = {
	open: "Open",
	contested: "Contested",
	settled: "Settled",
};

/** One fact on the window's line; `tabular` for a figure (a tier, an amount, a date). */
export interface FairExitFact {
	text: string;
	tabular?: boolean;
}

/**
 * The window's status line, in reading order: "Ended under Fair Exit · settles at 50% · £950.00 to the
 * freelancer · on 12 Dec, 14:30 UTC" while it is open; who settles it once contested; what it settled
 * at once closed (through its dispute, when it was contested).
 */
export function fairExitWindowFacts(state: FairExitState): FairExitFact[] {
	const ends = disputeTimeLabel(state.endsAt);
	const paid = state.freelancerPaidLabel
		? { text: `${state.freelancerPaidLabel} to the freelancer`, tabular: true }
		: null;
	const lead: FairExitFact = { text: "Ended under Fair Exit" };
	if (state.status === "contested") {
		return [lead, { text: "a Projective auditor or an offer you both accept settles it" }];
	}
	if (state.status === "settled" && state.disputeId) {
		return [lead, { text: "settled through its dispute" }];
	}
	const verb = state.status === "settled" ? "settled at" : "settles at";
	const facts: (FairExitFact | null)[] = [
		lead,
		{ text: `${verb} ${tierLabel(state.tier)}`, tabular: true },
		paid,
		ends ? { text: `on ${ends}`, tabular: true } : null,
	];
	return facts.filter((f): f is FairExitFact => f !== null);
}

/** The sentence beside the payee's Contest: what contesting does, and until when it can be done. */
export function contestInvitation(state: FairExitState): string | null {
	if (!state.canContest) return null;
	const ends = disputeTimeLabel(state.endsAt);
	return ends
		? `If the work earned more, you can contest the tier until ${ends}.`
		: "If the work earned more, you can contest the tier.";
}

/** The simulated window states the Dev Context Switcher's `fairExitWindow` axis draws. */
export type DevFairExitWindowKind = "open" | "contested" | "settled";

const HOUR_MS = 3_600_000;

/**
 * A plausible window for the dev `fairExitWindow` axis: a 2,000.00 ticket ended at 50% (the client
 * picked 25%, the floor raised it), 48 hours long, six hours in (or closed, once settled), on the
 * reader's side. Client-side only: the sample's money is the fee engine's, at a new client's
 * commission, and every write still goes to the database, which refuses a window that does not exist.
 */
export function devFairExitState(
	kind: DevFairExitWindowKind,
	ctx: { side: "payer" | "payee"; currency: string; now: number },
): FairExitState {
	const opened = ctx.now - (kind === "settled" ? 54 : 6) * HOUR_MS;
	const price = 200_000;
	const earned = price / 2;
	const fee = stageFeeFor(earned, 0, publishedFeeTerms(ctx.currency));
	const serviceFee = clientFeeFor(price, ctx.currency);
	const paid = earned - fee;
	const refunded = price - earned + serviceFee - clientFeeEarned(serviceFee, earned, price);
	return {
		windowId: "00000000-0000-4000-8000-00000000fe01",
		ticketId: "00000000-0000-4000-8000-00000000fe02",
		exitKind: "ticket",
		status: kind,
		tier: 50,
		chosenTier: 25,
		floorTier: 50,
		basis: "elapsed_mid",
		openedAt: new Date(opened).toISOString(),
		endsAt: new Date(opened + 48 * HOUR_MS).toISOString(),
		disputeId: null,
		side: ctx.side,
		canContest: ctx.side === "payee" && kind === "open",
		currency: ctx.currency,
		freelancerPaidCents: paid,
		feeCents: fee,
		clientRefundedCents: refunded,
		freelancerPaidLabel: formatTicketMoney(paid, ctx.currency),
		clientRefundedLabel: formatTicketMoney(refunded, ctx.currency),
	};
}

/** The dev `fairExitWindow` axis value as a window kind, `none`, or null for `auto` and unknowns. */
export function parseForcedWindow(
	raw: string | null | undefined,
): DevFairExitWindowKind | "none" | null {
	return raw === "none" || raw === "open" || raw === "contested" || raw === "settled" ? raw : null;
}

/** The contest statement's bounds (`ContestFairExitSchema.statement`). */
export const CONTEST_STATEMENT_MAX = 4000;

/** Whether a contest may be sent: a statement of 1–4,000 characters, nothing in flight. */
export function canSendContest(statement: string, busy: boolean): boolean {
	const text = statement.trim();
	return !busy && text.length > 0 && statement.length <= CONTEST_STATEMENT_MAX;
}
// #endregion
