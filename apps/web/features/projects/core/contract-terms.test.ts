import { assertEquals } from "@std/assert";
import {
	CONTRACT_MISSING_MESSAGE,
	CONTRACT_UNACKNOWLEDGED_MESSAGE,
	contractPublishBlocker,
	contractPublishRefusal,
	ContractSource,
	DEFAULT_PROJECT_RULES,
} from "@projective/types/projects";
import { blankStage } from "../types/projects-types.ts";
import type { ProjectSetup } from "../types/projects-types.ts";
import {
	acknowledgedOnLabel,
	CONTRACT_OPTIONS,
	contractFileNames,
	contractFileOf,
	contractLabelOf,
	contractSummaryOf,
	CUSTOM_TERMS_DISCLAIMER,
	CUSTOM_TERMS_LIMITS,
	fileSizeLabel,
	governingDocuments,
	rememberContractFile,
} from "./contract-terms.ts";
import { test } from "@projective/testing";

/**
 * The agreement an engagement is offered under (Decision #671): what the panel and the preview call
 * it, which file is named, and which platform documents are cited, by version.
 */

// #region Fixtures
function setupOf(
	rules: Partial<ProjectSetup["rules"]> = {},
	over: Partial<ProjectSetup> = {},
): ProjectSetup {
	return {
		title: "Brand refresh",
		format: "pipeline",
		structure: "standard",
		status: "draft",
		budget: { budgetType: "fixed_price", amountCents: null, currency: "GBP" },
		rules: { ...DEFAULT_PROJECT_RULES, ...rules },
		liveVisibility: "unlisted",
		stages: [{ ...blankStage("1", "Discovery", 0), unitPriceCents: 30_000 }],
		contractDocument: null,
		...over,
	} as unknown as ProjectSetup;
}
// #endregion

test("the standard agreement is the default, and an addendum is flagged", () => {
	assertEquals(contractLabelOf(setupOf().rules), {
		label: "Standard Projective Agreement",
		addendum: false,
	});
	assertEquals(
		contractLabelOf(
			setupOf({ contractSource: "custom", contractAddendum: " Weekly calls " }).rules,
		),
		{ label: "Custom PDF + Escrow Protection", addendum: true },
	);
	assertEquals(contractLabelOf(setupOf({ contractAddendum: "   " }).rules).addendum, false);
});

test("a custom contract publishes only with its PDF and a confirmed statement (#778)", () => {
	assertEquals(contractPublishRefusal(setupOf().rules), null);
	assertEquals(contractPublishBlocker(setupOf().rules), null);
	assertEquals(contractPublishRefusal(setupOf({ contractSource: "custom" }).rules), {
		code: "contract_missing",
		message: CONTRACT_MISSING_MESSAGE,
	});
	// Attached before the statement existed, or its stamp cleared: still refused, with its own reason.
	assertEquals(
		contractPublishRefusal(setupOf({ contractSource: "custom", contractDocumentId: "f1" }).rules),
		{ code: "contract_unacknowledged", message: CONTRACT_UNACKNOWLEDGED_MESSAGE },
	);
	assertEquals(
		contractPublishBlocker(setupOf({ contractSource: "custom", contractDocumentId: "f1" }).rules),
		CONTRACT_UNACKNOWLEDGED_MESSAGE,
	);
	assertEquals(
		contractPublishRefusal(
			setupOf({ contractSource: "custom", contractDocumentId: "f1", contractAcknowledged: true })
				.rules,
		),
		null,
	);
	// A confirmation means nothing on the standard terms, which publish either way.
	assertEquals(contractPublishRefusal(setupOf({ contractAcknowledged: false }).rules), null);
});

test("the agreements list is one entry per contract source, the standard one first (#778)", () => {
	assertEquals(
		CONTRACT_OPTIONS.map((option) => option.source),
		[...ContractSource.options],
	);
	assertEquals(CONTRACT_OPTIONS[0].source, "platform");
	assertEquals(CONTRACT_OPTIONS.filter((option) => option.previewable).map((o) => o.source), [
		"platform",
	]);
});

test("the custom-terms statement names its four limits and claims no review (#778)", () => {
	assertEquals(CUSTOM_TERMS_LIMITS.length, 4);
	const text = CUSTOM_TERMS_LIMITS.join(" ");
	for (const limit of ["law", "Escrow Terms", "Human rights", "labour standards"]) {
		assertEquals(text.includes(limit), true, limit);
	}
	assertEquals(CUSTOM_TERMS_DISCLAIMER.includes("does not review, approve or certify"), true);
	assertEquals(/\bcertified\b|\bapproved by Projective\b/i.test(text), false);
});

test("a confirmation date reads as a day, and a missing or malformed one as none", () => {
	assertEquals(acknowledgedOnLabel("2026-12-12T10:30:00.000Z"), "12 Dec 2026");
	assertEquals(acknowledgedOnLabel(null), null);
	assertEquals(acknowledgedOnLabel("not a date"), null);
});

test("the contract file is named from this session, then the server, then generically", () => {
	contractFileNames.value = {};
	const custom = { contractSource: "custom" as const, contractDocumentId: "f1" };
	assertEquals(contractFileOf(setupOf(custom))?.name, "Your contract (PDF)");
	assertEquals(
		contractFileOf(setupOf(custom, {
			contractDocument: { id: "f1", name: "msa.pdf", sizeBytes: 2048 },
		}))?.name,
		"msa.pdf",
	);
	rememberContractFile({ id: "f1", name: "signed-msa.pdf", sizeBytes: 4096 });
	assertEquals(contractFileOf(setupOf(custom))?.name, "signed-msa.pdf");
	// The standard terms name no file, whatever id is lying around.
	assertEquals(contractFileOf(setupOf({ contractDocumentId: "f1" })), null);
	contractFileNames.value = {};
});

test("the preview cites the platform documents by the version in force", () => {
	const docs = governingDocuments("2026-12-02");
	assertEquals(docs.map((d) => `${d.slug}@${d.version}`), [
		"terms@2.0",
		"escrow-terms@2.0",
		"ip-transfer-deed@1.0",
	]);
	assertEquals(docs.map((d) => d.href), [
		"/legal/terms",
		"/legal/escrow-terms",
		"/legal/ip-transfer-deed",
	]);
});

test("the summary reads the configuration it previews", () => {
	const summary = contractSummaryOf(
		setupOf({ ndaRequired: true, ndaSource: "platform", contractAddendum: "  Figma files  " }),
		"2026-12-02",
	);
	assertEquals(summary.source, "platform");
	assertEquals(summary.serviceFeeRule, "3.5% of each stage's price, up to £50 a stage");
	assertEquals(
		summary.commission,
		"12% on the first £1,000 you release to them, 10% from there to £4,000 and 8% above that",
	);
	// £300.00 and its £10.50 service fee.
	assertEquals([summary.money.totalCents, summary.money.clientFeeTotalCents], [31_050, 1_050]);
	assertEquals(summary.nda, "Projective's standard mutual NDA, signed before work begins");
	assertEquals(summary.addendum, "Figma files");
	assertEquals(summary.customFile, null);
	assertEquals(summary.autoApproveDays, 14);
});

test("file sizes read in KB or MB", () => {
	assertEquals(fileSizeLabel(null), null);
	assertEquals(fileSizeLabel(200), "1 KB");
	assertEquals(fileSizeLabel(830 * 1024), "830 KB");
	assertEquals(fileSizeLabel(Math.round(2.4 * 1024 * 1024)), "2.4 MB");
});
