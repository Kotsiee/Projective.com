/**
 * transfer-record-pdf — a transfer record as a PDF (LEGAL_COMPLIANCE LG4, Decision #643): what passed,
 * between whom, on which work and under which IP setting, the delivered files with the SHA-256 of their
 * stored bytes, and how anyone can check it: the payload's hash, the key id, the public check's
 * address and the published keys. Every figure is read from the signed payload, so the PDF says only
 * what the record says. The document is called "Transfer record" until counsel rules (Decision #530
 * (d)); the deed it records is a draft pending legal review, and the PDF says so on every page.
 *
 * Pure: blocks in, bytes out through the dependency-free writer (`core/pdf.ts`). Pinned by
 * `transfer-record-pdf.test.ts`.
 *
 * @module
 */
import { type PdfBlock, type PdfDocument, renderPdf } from "../../core/pdf.ts";
import { PDF_TEXT_WIDTH, pdfSafe, wrapText } from "./legal-pdf.ts";
import type { TransferParty, TransferRecordPayload } from "@projective/types/legal";
import { IP_OWNERSHIP_LABEL, PORTFOLIO_LABEL } from "@projective/types/projects";
import { formatMoney } from "@projective/types/finance";

// #region Words
/** The running head on every page: the record is real, the deed text it applies is not yet reviewed. */
export const TRANSFER_PDF_RUNNING =
	"TRANSFER RECORD — THE IP TRANSFER DEED IS A DRAFT PENDING LEGAL REVIEW";

/** `30 November 2026, 16:00 UTC`. */
export function recordDateTime(iso: string | null): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "—";
	const date = d.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	});
	const time = d.toLocaleTimeString("en-GB", {
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
		timeZone: "UTC",
	});
	return `${date}, ${time} UTC`;
}

/** A party in one line: the legal name or name, then the handle. */
export function partyLine(party: TransferParty): string {
	const name = party.legalName ?? party.name ?? party.handle;
	const kind = party.kind === "team" ? "team" : party.kind === "business" ? "business" : "person";
	return `${name} (@${party.handle}, ${kind})`;
}

/** A byte count in a reader's units. */
export function fileSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}
// #endregion

// #region Blocks
const BODY = 10.5;
const SMALL = 9;

function text(content: string, size = BODY, bold = false, x = 0): PdfBlock[] {
	return wrapText(pdfSafe(content), size, PDF_TEXT_WIDTH - x, bold).map((line) => ({
		kind: "row" as const,
		left: { text: line, size, bold, x },
	}));
}

function heading(content: string): PdfBlock[] {
	return [{ kind: "space", points: 10 }, ...text(content, 12, true), { kind: "space", points: 4 }];
}

/** A label and its value: the label in bold on its own line, the value wrapped beneath it. */
function fact(label: string, value: string): PdfBlock[] {
	return [...text(label, SMALL, true), ...text(value, BODY, false, 12), {
		kind: "space",
		points: 3,
	}];
}

/** Where a reader checks the record and finds the keys. */
export interface TransferPdfLinks {
	/** The public check, with this record's slug and hash in its query. */
	verifyHref: string;
	/** The published signing keys. */
	keysHref: string;
	/** The IP Transfer Deed at the version the record names. */
	deedHref: string;
}

/** The record's blocks, top to bottom. */
export function transferRecordBlocks(
	payload: TransferRecordPayload,
	sealed: { sha256: string; keyId: string },
	links: TransferPdfLinks,
): PdfBlock[] {
	const blocks: PdfBlock[] = [
		...text("Transfer record", 20, true),
		{ kind: "space", points: 4 },
		...text(`${payload.slug} · issued ${recordDateTime(payload.issuedAt)}`, SMALL),
		{ kind: "rule" },
		...text(
			`When the escrow for this work was finally released and its money cleared to the maker, the delivered work below passed from the maker to the client as the project's IP setting says, under the IP Transfer Deed version ${payload.deed.version}. Projective signed this record.`,
		),
		...heading("The work"),
		...fact("Project", `${payload.project.title} (${payload.project.slug})`),
		...fact("Stage", `${payload.stage.name} (${payload.stage.slug})`),
		...fact("Ticket", `${payload.ticket.title} (${payload.ticket.slug})`),
		...heading("The parties"),
		...fact("Made by (assignor)", partyLine(payload.assignor)),
		...fact("Paid for by (assignee)", partyLine(payload.assignee)),
		...heading("The setting as at issue"),
		...fact("IP setting", IP_OWNERSHIP_LABEL[payload.ip.mode]),
		...fact("Portfolio", PORTFOLIO_LABEL[payload.ip.portfolioRights]),
		...fact("IP Transfer Deed", `Version ${payload.deed.version}: ${links.deedHref}`),
		...fact(
			"Escrow",
			`${
				formatMoney(payload.escrow.amountMinor, payload.escrow.currency, "en-GB")
			} held, released ${recordDateTime(payload.escrow.releasedAt)}, cleared ${
				recordDateTime(payload.escrow.clearedAt)
			}`,
		),
		...fact(
			"The maker's acceptance",
			payload.acceptances.length === 0
				? "None on record."
				: payload.acceptances.map((a) =>
					`${
						a.document === "ip-transfer-deed" ? "IP Transfer Deed" : "Terms of Service"
					} ${a.version}, accepted ${recordDateTime(a.acceptedAt)} (reference ${a.id})`
				).join("; "),
		),
		...heading(`Delivered files (${payload.files.length})`),
	];
	if (payload.files.length === 0) {
		blocks.push(...text("No file was attached to the accepted submission."));
	}
	for (const f of payload.files) {
		blocks.push(...text(`${f.name} · ${fileSize(f.sizeBytes)} · ${f.mimeType}`, BODY, true));
		blocks.push(
			...text(
				f.stored && f.sha256
					? `SHA-256 of the stored bytes: ${f.sha256}`
					: "Not stored on Projective (a link or an imported file), so it has no hash here.",
				SMALL,
				false,
				12,
			),
			{ kind: "space", points: 4 },
		);
	}
	blocks.push(
		...heading("Check this record"),
		...fact("SHA-256 of the signed payload", sealed.sha256),
		...fact(
			"Signature",
			`Ed25519 over the payload's RFC 8785 canonical JSON, key id ${sealed.keyId}`,
		),
		...fact("Public check", links.verifyHref),
		...fact("Public keys", links.keysHref),
		...text(
			"The check answers only whether this is a record Projective issued, and when. It names no party.",
			SMALL,
		),
	);
	return blocks;
}

/** A record as the writer's document: its title, its blocks and the running head on every page. */
export function transferRecordPdfDocument(
	payload: TransferRecordPayload,
	sealed: { sha256: string; keyId: string },
	links: TransferPdfLinks,
): PdfDocument {
	return {
		title: `Transfer record ${payload.slug}`,
		blocks: transferRecordBlocks(payload, sealed, links),
		running: { text: TRANSFER_PDF_RUNNING, size: 7, bold: true },
	};
}

/** The record's PDF bytes and its download name. */
export function transferRecordPdf(
	payload: TransferRecordPayload,
	sealed: { sha256: string; keyId: string },
	links: TransferPdfLinks,
): { bytes: Uint8Array<ArrayBuffer>; filename: string } {
	return {
		bytes: renderPdf(transferRecordPdfDocument(payload, sealed, links)),
		filename: `projective-transfer-record-${payload.slug}.pdf`,
	};
}
// #endregion
