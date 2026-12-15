import { assert, assertEquals } from "@std/assert";
import {
	type DisputeCase,
	DisputeCaseSchema,
	type DisputeVaultRead,
} from "@projective/types/finance";
import type { PdfBlock } from "../../core/pdf.ts";
import { renderPdf } from "../../core/pdf.ts";
import { disputeSummaryDocument, disputeSummaryFilename } from "./dispute-summary-pdf.ts";
import { test } from "@projective/testing";

/*
 * The case summary PDF (PROJECTS EX3): it must name the case, the sides as the ticket's (never "claimant"),
 * every statement, offer and the ruling, and the vault's full hash, so the printed record can be checked
 * against the manifest.
 */

// #region Fixtures
const ID = "11111111-1111-4111-8111-111111111111";
const HASH = "3f".repeat(32);

const CASE: DisputeCase = DisputeCaseSchema.parse({
	id: ID,
	kind: "ticket",
	status: "resolved_split",
	role: "claimant",
	reason: "The delivered work does not meet the brief.",
	openedAt: "2026-11-24T10:00:00.000Z",
	respondBy: null,
	respondedAt: "2026-11-24T12:00:00.000Z",
	escalatedAt: null,
	reviewBy: null,
	resolvedAt: "2026-11-25T09:00:00.000Z",
	resolutionNotes: null,
	resolvedByOperator: false,
	payeeShareBp: 4000,
	// 40% of a $1,000.00 stage to a new client's freelancer: $400.00 less 12%, and $600.00 back with the
	// other 60% of the $35.00 service fee.
	settlement: {
		payeeMinor: 35_200,
		feeMinor: 4_800,
		refundMinor: 62_100,
		currency: "USD",
		deferred: false,
		byFact: false,
		payeeLabel: "$352.00",
		feeLabel: "$48.00",
		refundLabel: "$621.00",
	},
	audit: null,
	room: null,
	amountMinor: 100_000,
	currency: "USD",
	amountLabel: "$1,000.00",
	projectSlug: "prj-abcdefghjk",
	purchaseTitle: null,
	sitting: null,
	messages: [{
		id: ID,
		party: "claimant",
		body: "The checkout flow is missing. ".repeat(40),
		createdAt: "2026-11-24T10:00:00.000Z",
		mine: true,
		files: [{ id: ID, name: "brief.pdf", mimeType: "application/pdf", sizeBytes: 10 }],
	}],
	ticket: {
		id: ID,
		slug: "tkt-abcdefghjk",
		title: "Checkout redesign",
		stageId: ID,
		stageName: "Design",
		claimantSide: "payer",
		window: "held",
		feeTerms: { negotiated: false, minMinor: 130, tiers: [[130_000, 1200], [null, 1000]] },
		escrows: [{
			amountMinor: 100_000,
			clientFeeMinor: 3_500,
			positionMinor: 0,
			chargedFeeMinor: null,
		}],
	},
	offers: [{
		id: ID,
		party: "respondent",
		payeeShareBp: 4000,
		note: null,
		createdAt: "2026-11-24T13:00:00.000Z",
		acceptedAt: "2026-11-25T09:00:00.000Z",
		mine: false,
		standing: true,
		canAccept: false,
		payeeMinor: 35_200,
		feeMinor: 4_800,
		refundMinor: 62_100,
	}],
	vault: { status: "ready", sha256: HASH, createdAt: "2026-11-24T10:00:00.000Z" },
	canRespond: false,
	canEscalate: false,
	canOffer: false,
	canResolve: false,
});

const VAULT: DisputeVaultRead = {
	disputeId: ID,
	role: "claimant",
	status: "ready",
	sha256: HASH,
	createdAt: "2026-11-24T10:00:00.000Z",
	manifest: { submissions: [{}], history: [{}, {}], messages: [] },
	objectPrefix: null,
};

function text(blocks: PdfBlock[]): string[] {
	return blocks.flatMap((b) => b.kind === "row" ? [b.left.text, b.right?.text ?? ""] : []);
}
// #endregion

test("the summary names the case, its sides, timeline, offers, ruling and the vault's hash", () => {
	const doc = disputeSummaryDocument(CASE, VAULT);
	const lines = text(doc.blocks);
	for (
		const expected of [
			"DISPUTE SUMMARY",
			"Dispute 11111111",
			"Checkout redesign",
			"The client raised the dispute",
			"The freelancer offered 40% to the freelancer",
			"The offer was accepted",
			"Settled: Split",
			"Outcome",
			"Evidence Vault",
			"1 submission · 2 history entries · 0 messages",
			HASH,
		]
	) assert(lines.includes(expected), expected);
	assert(lines.some((l) => l.startsWith("Evidence: brief.pdf")));
	assert(
		!lines.some((l) => /claimant|respondent/i.test(l)),
		"sides are the ticket's, never the roles",
	);
	assertEquals(lines.filter((l) => l.startsWith("The checkout flow")).length > 0, true);
	// The commission is the freelancer's own line, and the refund says it carries the service fee back.
	assertEquals(lines[lines.indexOf("Commission on the freelancer's share") + 1], "US$48.00");
	const refund = lines.indexOf("Back to the client, with the unearned service fee");
	assertEquals(lines[refund + 1], "US$621.00");
});

test("with no vault for its reader the summary leaves the vault out, and the file still renders", () => {
	const lines = text(disputeSummaryDocument(CASE, null).blocks);
	assert(!lines.includes("Evidence Vault"));
	const bytes = renderPdf(disputeSummaryDocument(CASE, VAULT));
	assertEquals(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
	assertEquals(disputeSummaryFilename(ID), "dispute-11111111-summary.pdf");
});
