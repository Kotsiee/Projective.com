import { assertEquals } from "@std/assert";
import {
	type DisputeEscrow,
	disputeOfferSplit,
	offerOutcome,
	ticketDisputeSideLabel,
	ticketDisputeSideOf,
} from "./disputes.ts";
import { type FeeTerms, negotiatedFeeTerms, publishedFeeTerms } from "./fee.ts";
import { test } from "@projective/testing";

// The probe `ticket_dispute.sql` pins the SQL side (finance.fn_dispute_offer_split over
// fn_fair_exit_split); these pin the TS mirror on the same arithmetic.

const GBP = publishedFeeTerms("GBP");
const FREE: FeeTerms = { negotiated: true, minMinor: 0, tiers: [[null, 0]] };

/** A held escrow with its service fee, from a pair's first pound. */
function held(amountMinor: number, over: Partial<DisputeEscrow> = {}): DisputeEscrow {
	return { amountMinor, clientFeeMinor: 0, positionMinor: 0, chargedFeeMinor: null, ...over };
}

test("an offer splits an escrow by Fair Exit's arithmetic: share floored, commission on the share", () => {
	// £1,000 at 40 %, service fee £35: share £400, commission 12 % = £48, and £14 of the service fee earned.
	assertEquals(disputeOfferSplit([held(100_000, { clientFeeMinor: 3_500 })], 4000, GBP), {
		payeeMinor: 35_200,
		feeMinor: 4_800,
		refundMinor: 60_000 + 2_100,
	});
});

test("a release and a refund are the ends of the same split", () => {
	const escrow = held(10_000, { clientFeeMinor: 350 });
	assertEquals(disputeOfferSplit([escrow], 10000, GBP), {
		payeeMinor: 8_800,
		feeMinor: 1_200,
		refundMinor: 0,
	});
	assertEquals(disputeOfferSplit([escrow], 0, GBP), {
		payeeMinor: 0,
		feeMinor: 0,
		refundMinor: 10_350,
	});
});

test("held escrows settle in order, each starting where the one before it left the pair", () => {
	// £800 pays 12 %; the next £800 pays 12 % on £200 and 10 % on £600.
	assertEquals(disputeOfferSplit([held(80_000), held(80_000)], 10000, GBP), {
		payeeMinor: 160_000 - 9_600 - 8_400,
		feeMinor: 9_600 + 8_400,
		refundMinor: 0,
	});
});

test("a released escrow starts where its release did, and never above what it was charged", () => {
	const released = held(100_000, { positionMinor: 400_000, chargedFeeMinor: 8_000 });
	assertEquals(disputeOfferSplit([released], 5000, GBP), {
		payeeMinor: 46_000,
		feeMinor: 4_000,
		refundMinor: 50_000,
	});
	// The £1 minimum on a sliver would be more than the release paid.
	assertEquals(disputeOfferSplit([held(600, { chargedFeeMinor: 40 })], 5000, GBP).feeMinor, 40);
});

test("an escrow released before positions were recorded returns its commission in proportion", () => {
	const old = held(33_333, { positionMinor: null, chargedFeeMinor: 1_666 });
	assertEquals(disputeOfferSplit([old], 5000, GBP), {
		payeeMinor: 16_666 - 832,
		feeMinor: 832,
		refundMinor: 16_667,
	});
});

test("each escrow floors on its own, so two escrows never earn a shared rounding unit", () => {
	// 333 at 33.33 %: share 110 (110.9889 floored), fee 5 (5.5 floored), payout 105, back 223 — twice.
	assertEquals(disputeOfferSplit([held(333), held(333)], 3333, negotiatedFeeTerms(500)), {
		payeeMinor: 210,
		feeMinor: 10,
		refundMinor: 446,
	});
});

test("an out-of-range share is clamped, never extrapolated", () => {
	assertEquals(disputeOfferSplit([held(1_000)], 12_000, FREE), {
		payeeMinor: 1_000,
		feeMinor: 0,
		refundMinor: 0,
	});
	assertEquals(disputeOfferSplit([held(1_000)], -5, FREE), {
		payeeMinor: 0,
		feeMinor: 0,
		refundMinor: 1_000,
	});
});

test("a share settles as a release, a refund or a split", () => {
	assertEquals(offerOutcome(10000), "release");
	assertEquals(offerOutcome(0), "refund");
	assertEquals(offerOutcome(1), "split");
	assertEquals(offerOutcome(9999), "split");
});

test("a ticket case's sides follow who raised it", () => {
	assertEquals(ticketDisputeSideOf("claimant", "payer"), "payer");
	assertEquals(ticketDisputeSideOf("respondent", "payer"), "payee");
	assertEquals(ticketDisputeSideOf("respondent", "payee"), "payer");
	assertEquals(ticketDisputeSideLabel("payer"), "The client");
	assertEquals(ticketDisputeSideLabel("payee"), "The freelancer");
});
