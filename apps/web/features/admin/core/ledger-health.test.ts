import { assertEquals } from "@std/assert";
import {
	EscrowAgeKind,
	JournalAccountCode,
	JournalTie,
	LedgerSectionId,
} from "@projective/types/finance";
import type { ConservationCurrency } from "@projective/types/finance";
import {
	alertChannelLabel,
	alertGroup,
	alertStatus,
	AML_KIND_LABEL,
	amlFactsText,
	amlSubject,
	conservationGroups,
	conservationStatus,
	daysText,
	ESCROW_AGE_KIND_COPY,
	JOURNAL_ACCOUNT_LABEL,
	JOURNAL_TIE_LABEL,
	journalCurrencies,
	journalNightStatus,
	LEDGER_SECTION_COPY,
	shortId,
	tieStatus,
	untiedCurrencies,
} from "./ledger-health.ts";
import { test } from "@projective/testing";

/*
 * The ledger page's model (FBP DB16). An operator reads the identity from these groups, so a term in
 * the wrong group, or a total that is not the sum of its terms, would misreport the books.
 */

function usd(): ConservationCurrency {
	return {
		currency: "USD",
		inCashMinor: 17801000,
		inOnAccountMinor: 0,
		inFxMinor: 0,
		outPayoutsMinor: 1700000,
		outCardRefundsMinor: 3800,
		outChargebacksMinor: 0,
		outInvoicesMinor: 0,
		outFxMinor: 0,
		heldWalletsMinor: 5173105,
		heldEscrowsMinor: 10700000,
		heldPendingMinor: 2280,
		taxPayableMinor: 0,
		feesEscrowsMinor: 220000,
		feesOrdersMinor: 1815,
		feesFxMinor: 0,
		feesPromotionsMinor: 0,
		lossesChargebacksMinor: 0,
		lossesCardRefundsMinor: 0,
		lossesPromosMinor: 0,
		externalMinor: 16097200,
		accountedMinor: 16097200,
		imbalanceMinor: 0,
	};
}

test("conservationGroups: the five sides in equation order, each total the sum of its terms", () => {
	const groups = conservationGroups(usd());
	assertEquals(groups.map((g) => g.label), ["In", "Out", "Held", "Fees kept", "Losses"]);
	const [inG, outG, held, fees, losses] = groups;
	assertEquals(inG.totalMinor - outG.totalMinor, usd().externalMinor);
	assertEquals(held.totalMinor + fees.totalMinor - losses.totalMinor, usd().accountedMinor);
	assertEquals(outG.terms.map((t) => t.label), ["payouts", "card refunds"]);
	assertEquals(losses.terms, []);
});

test("conservationStatus: zero is balanced, either sign is out of balance", () => {
	assertEquals(conservationStatus({ imbalanceMinor: 0 }).tone, "success");
	assertEquals(conservationStatus({ imbalanceMinor: 4321 }).label, "Out of balance");
	assertEquals(conservationStatus({ imbalanceMinor: -1 }).tone, "danger");
});

test("the journal: every account and tie is worded, a gap is a gap, currencies counted once", () => {
	for (const code of JournalAccountCode.options) {
		assertEquals(Boolean(JOURNAL_ACCOUNT_LABEL[code]), true);
	}
	for (const tie of JournalTie.options) assertEquals(Boolean(JOURNAL_TIE_LABEL[tie]), true);
	assertEquals(tieStatus({ gapMinor: 0 }).label, "Tied");
	assertEquals(tieStatus({ gapMinor: -1 }).tone, "danger");
	assertEquals(journalNightStatus({ tied: false }).label, "Does not tie");
	const ties = [
		{ currency: "USD", tie: "escrows" as const, journalMinor: 1, ledgerMinor: 2, gapMinor: -1 },
		{ currency: "USD", tie: "wallets" as const, journalMinor: 1, ledgerMinor: 0, gapMinor: 1 },
		{ currency: "GBP", tie: "wallets" as const, journalMinor: 5, ledgerMinor: 5, gapMinor: 0 },
	];
	assertEquals(untiedCurrencies({ ties }), 1);
	const row = (currency: string) => ({
		currency,
		code: "fee_revenue" as const,
		kind: "revenue" as const,
		debitMinor: 0,
		creditMinor: 1,
		balanceMinor: 1,
	});
	assertEquals(journalCurrencies({ trialBalance: [row("USD"), row("GBP"), row("USD")] }), [
		"GBP",
		"USD",
	]);
});

test("every section and every escrow-age kind has copy", () => {
	for (const id of LedgerSectionId.options) {
		assertEquals(Boolean(LEDGER_SECTION_COPY[id].title), true);
	}
	for (const kind of EscrowAgeKind.options) {
		assertEquals(Boolean(ESCROW_AGE_KIND_COPY[kind].label), true);
	}
});

test("an alert's status and group read as a person would say them", () => {
	assertEquals(alertStatus({ status: "sent", attempts: 1 }).label, "Sent");
	assertEquals(alertStatus({ status: "pending", attempts: 0 }).tone, "warning");
	assertEquals(alertStatus({ status: "pending", attempts: 2 }).label, "Retrying");
	assertEquals(alertGroup({ fingerprint: "silence" }), "Dead-man switch");
	assertEquals(alertGroup({ fingerprint: "2f6a0b0e" }), "2f6a0b0e");
	assertEquals(alertGroup({ fingerprint: "stripe:failing" }), "stripe:failing");
	assertEquals(
		["webhook", "email", "in_app"].map((c) =>
			alertChannelLabel(c as "webhook" | "email" | "in_app")
		),
		["Webhook", "Email digest", "Operator notice"],
	);
});

test("daysText and shortId", () => {
	assertEquals(daysText(9.9), "9.9 d");
	assertEquals(daysText(12), "12.0 d");
	assertEquals(shortId("2f6a0b0e-6d43-4ad0-9a54-6b0a6f9d1c11"), "2f6a0b0e");
	assertEquals(shortId(null), "—");
});

test("an AML signal's facts read as one plain line, and its person by handle", () => {
	const base = {
		id: "a1000000-0000-4000-8000-000000000001",
		subjectUserId: "1fee216e-a637-4619-a90a-4ae03bb1ed8b",
		subjectUsername: "riley",
		walletId: null,
		escrowId: null,
		payoutId: null,
		amountMinor: 100000,
		currency: "USD",
		createdAt: "2026-11-23T15:57:00+00:00",
	};
	assertEquals(
		amlFactsText({
			...base,
			kind: "round_trip",
			facts: {
				event: "funding",
				relation: "same_account",
				ticketId: null,
				cohortMembershipId: null,
			},
		}),
		"At funding: the same account pays and is paid",
	);
	assertEquals(
		amlFactsText({
			...base,
			kind: "rapid_churn",
			facts: {
				inMinor: 150000,
				payments: 2,
				lastInAt: "2026-11-23T14:05:00Z",
				minMinor: 100000,
				windowHours: 72,
			},
		}),
		"2 card payments inside 72 h, the newest 23 Nov, 14:05 UTC",
	);
	assertEquals(
		amlFactsText({
			...base,
			kind: "safety_hold",
			facts: { heldUntil: "2026-11-26T14:05:00Z", triggers: ["rapid_churn", "sign_in_change"] },
		}),
		"Held until 26 Nov, 14:05 UTC: rapid churn, sign-in change",
	);
	assertEquals(amlSubject(base), "@riley");
	assertEquals(amlSubject({ ...base, subjectUsername: null }), "1fee216e");
	for (const kind of ["round_trip", "rapid_churn", "safety_hold"] as const) {
		assertEquals(Boolean(AML_KIND_LABEL[kind]), true);
	}
});
