import { signal } from "@preact/signals";
import { COMMIT_LEGAL_DOCUMENTS, currentLegalVersion, utcToday } from "@projective/types/legal";
import { SUBMISSION_AUTO_APPROVE_DAYS } from "@projective/types/projects";
import { clientFeeRule } from "@projective/types/finance/fee-label";
import type { IconName } from "@projective/ui/icons";
import type {
	ContractSource,
	IpOwnershipMode,
	PortfolioDisplayRights,
	ProjectAttachment,
	ProjectSetup,
} from "../types/projects-types.ts";
import { commissionWords, type EscrowPreview, escrowPreviewOf } from "./escrow-preview-model.ts";

/**
 * contract-terms — which agreement an engagement is offered under (Decision #671), as the Contract
 * section, the Publish dialog and the agreement preview all word it.
 *
 * **The preview is a summary, not the agreement.** It is drawn from the configuration in hand (title,
 * stages, prices, funding, the fee, ownership, the NDA, Fair Exit) and names the documents that bind
 * the parties by version, with a link to each. It writes no legal text of its own; the binding words
 * are the linked documents and, on a custom contract, the client's PDF.
 *
 * **Escrow is never the contract's to change.** Whichever agreement governs the work, every hold,
 * payout and Fair Exit runs on Projective's Escrow Terms, and the surfaces say so as a fact. Whether
 * the Terms should also carry an express precedence clause over a client's own contract is a counsel
 * question, logged with the decision rather than answered in copy.
 */

// #region Labels
/** What the Contract section, the Publish dialog and the preview header call each agreement. */
export const CONTRACT_LABEL = {
	platform: "Standard Projective Agreement",
	custom: "Custom PDF + Escrow Protection",
} as const;

/** The one factual line every custom-contract surface carries. */
export const ESCROW_GOVERNS_NOTE =
	"Escrow holds, payouts and Fair Exit always run on Projective's Escrow Terms, whatever your contract says.";

/** The largest custom contract accepted, in bytes (10 MB). */
export const CONTRACT_MAX_BYTES = 10 * 1024 * 1024;

/** The agreement in force, as one short label, plus whether an addendum rides on it. */
export function contractLabelOf(
	rules: Pick<ProjectSetup["rules"], "contractSource" | "contractAddendum">,
): { label: string; addendum: boolean } {
	return {
		label: CONTRACT_LABEL[rules.contractSource === "custom" ? "custom" : "platform"],
		addendum: Boolean(rules.contractAddendum?.trim()),
	};
}

/** The one line under the section title: what choosing an agreement is for. */
export const CONTRACT_LEDE =
	"Protect both sides with clear deliverables, IP transfer, and Fair Exit escrow rules.";
// #endregion

// #region Protections
/** The protections an engagement runs under. */
export interface Protections {
	/** The agreement in force: "Standard Projective Agreement", with any additional terms named. */
	agreement: string;
	/** One plain sentence each. */
	lines: string[];
}

/**
 * What protects the owner whichever agreement they choose, as the Contract section states it and the
 * Publish dialog confirms it (Decision #781).
 */
export function protectionsOf(setup: ProjectSetup): Protections {
	const { label, addendum } = contractLabelOf(setup.rules);
	return {
		agreement: addendum ? `${label}, with your additional terms` : label,
		lines: [
			"Nobody starts a stage until its money is held in escrow.",
			setup.format === "session"
				? "Each sitting is held when its slot is confirmed and released after a 24-hour review window."
				: "If a stage ends early, the money is split by how far the work got. Either side can contest within 48 hours.",
		],
	};
}
// #endregion

// #region Options
/** One agreement the Contract section offers, drawn as a full-width row of the list. */
export interface ContractOption {
	source: ContractSource;
	/** The row's title. */
	title: string;
	/** One line saying what choosing it means. */
	body: string;
	/** The row's glyph. */
	icon: IconName;
	/** Whether the row carries an eye button opening the agreement preview. */
	previewable: boolean;
}

/**
 * Every agreement the Contract section offers, in display order (Decision #778). The section draws its
 * list from this, so a new kind of agreement is one entry here, its value in `ContractSource`
 * (`ck_project_terms_source`), and the wording counsel has approved for it.
 */
export const CONTRACT_OPTIONS: readonly ContractOption[] = [
	{
		source: "platform",
		title: CONTRACT_LABEL.platform,
		body:
			"Deliverables, payment, IP transfer and Fair Exit, drawn from this configuration under Projective's published terms.",
		icon: "shield-check",
		previewable: true,
	},
	{
		source: "custom",
		title: "Upload custom PDF",
		body: "Your own contract for the work, as a PDF of up to 10 MB.",
		icon: "document",
		previewable: false,
	},
];
// #endregion

// #region Custom-terms statement
/**
 * What a custom contract cannot override, as the statement dialog lists it before a contract is
 * attached (Decision #778). The client confirms it once per document, and the confirmation is stored
 * with who and when (`projects.project_terms.contract_acknowledged_at` / `_by`). It states limits;
 * it does not judge the contract, and the wording is counsel's to approve.
 */
export const CUSTOM_TERMS_LIMITS: readonly string[] = [
	"The law that applies to you and to the people you hire, including rights neither side can sign away.",
	"Projective's Terms of Service and Escrow Terms: escrow holds, payouts and Fair Exit run on them, whatever your contract says.",
	"Human rights, including fair and equal treatment of everyone who works with you.",
	"Working-time, minimum-pay and other labour standards that apply to the work.",
];

/** The statement's closing line: what Projective does not do with the contract. */
export const CUSTOM_TERMS_DISCLAIMER =
	"Projective does not review, approve or certify your contract, and nothing here is legal advice. We record that you confirmed this statement, and when.";

/** "12 Dec 2026": when the statement was confirmed, or `null` for none or a malformed stamp. */
export function acknowledgedOnLabel(
	acknowledgedAt: string | null | undefined,
	locale = "en-GB",
): string | null {
	if (!acknowledgedAt) return null;
	const at = new Date(acknowledgedAt);
	if (Number.isNaN(at.getTime())) return null;
	return at.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}
// #endregion

// #region Sizes
/** A byte count as "2.4 MB" / "830 KB", or `null` when the store has not reported one. */
export function fileSizeLabel(bytes: number | null | undefined): string | null {
	if (typeof bytes !== "number" || bytes < 0) return null;
	if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
// #endregion

// #region Session file names
/**
 * Names of contract files attached in THIS session, keyed by asset id.
 *
 * The setup's `contractDocument` is the server's answer and is only as fresh as the last read; a file
 * picked or uploaded a moment ago is named from the pick until the next save brings the store's answer
 * back. Module-level so the form and the Publish dialog (two hydration roots) name the same file.
 */
export const contractFileNames = signal<Record<string, ProjectAttachment>>({});

/** Remember a file attached in this session. */
export function rememberContractFile(file: ProjectAttachment): void {
	contractFileNames.value = { ...contractFileNames.value, [file.id]: file };
}

/** The attached contract file as best known, or `null` when none is attached. */
export function contractFileOf(setup: ProjectSetup): ProjectAttachment | null {
	const id = setup.rules.contractSource === "custom" ? setup.rules.contractDocumentId : null;
	if (!id) return null;
	const known = contractFileNames.value[id];
	if (known) return known;
	if (setup.contractDocument?.id === id) return setup.contractDocument;
	return { id, name: "Your contract (PDF)", sizeBytes: null };
}
// #endregion

// #region Summary
/** One document that binds the parties, by version. */
export interface GoverningDocument {
	slug: "terms" | "escrow-terms" | "ip-transfer-deed";
	title: string;
	version: string;
	href: string;
	/** What it governs, in a few words. */
	scope: string;
}

/** Everything the agreement preview shows. */
export interface ContractSummary {
	source: "platform" | "custom";
	label: string;
	money: EscrowPreview;
	/** How the client's service fee is worked out: "3.5% of each stage's price, up to £50 a stage". */
	serviceFeeRule: string;
	/** The payee's commission as one clause: each rate with the part of the money it is charged on. */
	commission: string;
	/** Who owns the work; the dialog words it with the form's own `IP_LABEL`. */
	ownership: IpOwnershipMode;
	/** Whether it may be shown; worded with the form's `PORTFOLIO_LABEL`. */
	portfolio: PortfolioDisplayRights;
	/** The NDA term, or `null` when none is required. */
	nda: string | null;
	autoApproveDays: number;
	/** The client's own contract, on a custom agreement. */
	customFile: ProjectAttachment | null;
	addendum: string | null;
	documents: GoverningDocument[];
}

/** The platform documents in force on `today`, linked to their public pages. */
export function governingDocuments(today: string = utcToday()): GoverningDocument[] {
	return [
		{
			slug: "terms",
			title: "Terms of Service",
			version: currentLegalVersion("terms", today),
			href: "/legal/terms",
			scope: "Your use of Projective",
		},
		{
			slug: "escrow-terms",
			title: COMMIT_LEGAL_DOCUMENTS["escrow-terms"].title,
			version: currentLegalVersion("escrow-terms", today),
			href: "/legal/escrow-terms",
			scope: "Holds, payouts, fees and Fair Exit",
		},
		{
			slug: "ip-transfer-deed",
			title: COMMIT_LEGAL_DOCUMENTS["ip-transfer-deed"].title,
			version: currentLegalVersion("ip-transfer-deed", today),
			href: "/legal/ip-transfer-deed",
			scope: "Who owns the work once it is paid for",
		},
	];
}

/** Project a configuration into the agreement preview. */
export function contractSummaryOf(
	setup: ProjectSetup,
	today: string = utcToday(),
): ContractSummary {
	const rules = setup.rules;
	const source = rules.contractSource === "custom" ? "custom" : "platform";
	const money = escrowPreviewOf(setup);
	const nda = !rules.ndaRequired
		? null
		: rules.ndaSource === "custom"
		? "Your own NDA, signed before work begins"
		: "Projective's standard mutual NDA, signed before work begins";

	return {
		source,
		label: CONTRACT_LABEL[source],
		money,
		serviceFeeRule: clientFeeRule(money.currency),
		commission: commissionWords(money.currency),
		ownership: rules.ipOwnershipMode,
		portfolio: rules.portfolioDisplayRights,
		nda,
		autoApproveDays: SUBMISSION_AUTO_APPROVE_DAYS,
		customFile: source === "custom" ? contractFileOf(setup) : null,
		addendum: rules.contractAddendum?.trim() ? rules.contractAddendum.trim() : null,
		documents: governingDocuments(today),
	};
}
// #endregion
