import { strToU8 } from "fflate";
import { DEFAULT_LOCALE, formatMoney } from "@projective/types/finance";
import {
	AUDIT_PACK_POLICY,
	type AuditPackAgreement,
	type AuditPackEscrow,
	type AuditPackInvoice,
	type AuditPackPayout,
	type AuditPackProjectPart,
	type AuditPackReceipt,
	type AuditPackRecord,
	type SignedTransferRecord,
	type TransferParty,
	type TransferRecordPayload,
	TransferRecordPayloadSchema,
} from "@projective/types/legal";
import { type PdfBlock, renderPdf } from "../../core/pdf.ts";
import { invoiceDocument } from "../finance/finance-documents.ts";
import type { PackFileInput } from "./audit-pack-archive.ts";
import {
	partyLine,
	recordDateTime,
	type TransferPdfLinks,
	transferRecordPdf,
} from "./transfer-record-pdf.ts";

/**
 * audit-pack-contents — the files of a project's audit pack (LEGAL LG5, Decision #646), made from the
 * parts `projects.collect_audit_pack` answered. The database has already decided what each side may
 * hold (Decision #530 (B)); this only writes it down: a README, the project, every transfer record as
 * signed and as a PDF, the agreements, the NDA's bytes, and either the invoices (each PDF exactly as the
 * billing page serves it), the escrows and the receipts, or one payee's payout statement. Pure.
 */

/** Every part, as the job read it. */
export interface AuditPackParts {
	project: AuditPackProjectPart;
	records: AuditPackRecord[];
	agreements: AuditPackAgreement[];
	invoices: AuditPackInvoice[];
	escrows: AuditPackEscrow[];
	receipts: AuditPackReceipt[];
	payouts: AuditPackPayout[];
	/** The NDA document's stored bytes, when the project names one that is stored here. */
	ndaBytes: Uint8Array | null;
}

/** Where a transfer record's PDF sends a reader to check it, as the record's own PDF does. */
export type RecordLinks = (
	signed: SignedTransferRecord,
	payload: TransferRecordPayload,
) => TransferPdfLinks;

// #region Words
/** A party in one line, or a dash when the database no longer names it. */
function party(p: TransferParty | null): string {
	return p ? partyLine(p) : "—";
}

function money(minor: number, currency: string): string {
	return formatMoney(minor, currency.toUpperCase(), DEFAULT_LOCALE);
}

function json(value: unknown): Uint8Array {
	return strToU8(`${JSON.stringify(value, null, 2)}\n`);
}

/** A stored file name made safe for a path inside the ZIP, its extension kept. */
export function safeFileName(name: string, fallback: string): string {
	const cleaned = name.normalize("NFKD").replace(/[^A-Za-z0-9._ -]+/g, "-").replace(
		/^[^A-Za-z0-9]+/,
		"",
	)
		.replace(/-{2,}/g, "-").slice(0, 120).trim();
	return cleaned.length > 0 ? cleaned : fallback;
}

const REASON_LABEL: Record<string, string> = {
	escrow_release: "Escrow release",
	team_split: "Team share",
	escrow_release_vault_retention: "Team vault",
	finder_fee: "Finder's fee",
	fair_exit_release: "Fair Exit release",
};

function reasonLabel(reason: string): string {
	return REASON_LABEL[reason] ?? reason.replaceAll("_", " ");
}

const STATE_LABEL: Record<string, string> = {
	pending: "Clearing",
	on_hold: "On hold",
	available: "Cleared",
};
// #endregion

// #region The README
/** What a reader opens first: what the pack is, what it holds, and how to check it. */
export function readmeText(
	parts: AuditPackParts,
	files: readonly string[],
	generatedAt: Date,
): string {
	const p = parts.project;
	const client = p.pack.side === "client";
	const lines = [
		`Projective audit pack ${p.pack.slug}`,
		"",
		`Project: ${p.title} (${p.slug})`,
		client
			? "This is the client's pack: the whole project."
			: `This is a payee's pack, for ${party(p.pack.subject)}: their own material on the project.`,
		`Prepared ${recordDateTime(generatedAt.toISOString())} for ${party(p.pack.requestedBy)}.`,
		...(p.pack.dispute
			? [`Produced by an operator for dispute ${p.pack.dispute.id}: ${p.pack.dispute.reason}`]
			: []),
		"",
		"What is inside",
		"  project.json              the project, its IP setting and every stage's, and its NDA",
		"  agreements.json           the documents each party accepted, and when",
		"  transfer-records/         each signed transfer record, as signed (.json) and as a PDF",
		...(parts.ndaBytes ? ["  nda/                      the NDA document the project names"] : []),
		...(client
			? [
				"  invoices/                 every invoice with a line for this project's escrows, whole",
				"  money/escrows.json        every escrow held on the project, with the service fee beside its price",
				"  money/receipts.json       the card payments that funded them",
			]
			: ["  payouts/                  a statement of the payouts on this project to you"]),
		"  manifest.json             every file above with its SHA-256 and size",
		"  signature.json            the platform's Ed25519 signature over manifest.json",
		"",
		"How to check it",
		"  1. Hash each file with SHA-256 and compare with its line in manifest.json.",
		"  2. Verify signature.json's signature over the exact bytes of manifest.json with the Ed25519",
		"     public key it names, and check that key is published at /api/legal/transfer-keys.",
		"  3. Each transfer record can also be checked on its own at /legal/verify.",
		"",
		"The IP history: the project's IP setting is stated as it is now, and each transfer record states",
		"the setting in effect when it was issued. Earlier changes to the setting are not stored.",
		"",
		"The IP Transfer Deed's text is a draft pending legal review.",
		`This pack could be downloaded for ${AUDIT_PACK_POLICY.linkDays} days. It holds personal and financial`,
		"details: keep it somewhere safe.",
		"",
		`${files.length} files.`,
		"",
	];
	return lines.join("\n");
}
// #endregion

// #region A payee's statement
/** A payee's payouts on the project, as a PDF. */
export function payoutStatementPdf(
	parts: AuditPackParts,
	generatedAt: Date,
): Uint8Array<ArrayBuffer> {
	const p = parts.project;
	const blocks: PdfBlock[] = [
		{
			kind: "row",
			left: { text: "Projective", size: 11, bold: true },
			right: { text: "PAYOUT STATEMENT", size: 11, bold: true },
		},
		{ kind: "space", points: 10 },
		{ kind: "row", left: { text: p.title, size: 16, bold: true } },
		{ kind: "row", left: { text: `For ${party(p.pack.subject)}`, size: 10 } },
		{
			kind: "row",
			left: { text: `Prepared ${recordDateTime(generatedAt.toISOString())}`, size: 9 },
		},
		{ kind: "space", points: 12 },
		{
			kind: "row",
			left: { text: "Released · ticket · kind · state", size: 9, bold: true },
			right: { text: "Amount", size: 9, bold: true },
		},
		{ kind: "rule" },
	];
	const totals = new Map<string, number>();
	for (const row of parts.payouts) {
		const net = row.amountCents - row.recoveredCents;
		totals.set(row.currency, (totals.get(row.currency) ?? 0) + net);
		const when = recordDateTime(row.releasedAt).split(",")[0];
		const ticket = row.ticket?.title ?? row.stage;
		blocks.push({
			kind: "row",
			left: {
				text: `${when} · ${ticket.slice(0, 48)} · ${reasonLabel(row.reason)} · ${
					STATE_LABEL[row.state] ?? row.state
				}`,
				size: 9,
			},
			right: { text: money(row.amountCents, row.currency), size: 9 },
		});
		if (row.recoveredCents > 0) {
			blocks.push({
				kind: "row",
				left: { text: "   recovered by a dispute", size: 8 },
				right: { text: `− ${money(row.recoveredCents, row.currency)}`, size: 8 },
			});
		}
	}
	if (parts.payouts.length === 0) {
		blocks.push({ kind: "row", left: { text: "No payout on this project yet.", size: 10 } });
	}
	blocks.push({ kind: "rule" });
	for (const [currency, total] of totals) {
		blocks.push({
			kind: "row",
			left: { text: `Total (${currency})`, size: 11, bold: true },
			right: { text: money(total, currency), size: 11, bold: true },
		});
	}
	blocks.push(
		{ kind: "space", points: 18 },
		{
			kind: "row",
			left: {
				text: "Each line is money released to a wallet of yours, or of a team you manage.",
				size: 8,
			},
		},
		{
			kind: "row",
			left: {
				text: "Clearing money becomes available on its date; withdrawals are not shown.",
				size: 8,
			},
		},
	);
	return renderPdf({ title: `Payout statement · ${p.title}`, blocks });
}
// #endregion

// #region The files
/** Every file of the pack but the manifest and signature, in the order the README lists them. */
export function auditPackFiles(
	parts: AuditPackParts,
	opts: { generatedAt: Date; recordLinks: RecordLinks },
): PackFileInput[] {
	const p = parts.project;
	const client = p.pack.side === "client";
	const files: PackFileInput[] = [];

	const { bucket: _bucket, path: _path, ...ndaDocument } = p.nda.document ??
		{ bucket: null, path: null };
	const ndaName = p.nda.document && parts.ndaBytes
		? `nda/${safeFileName(p.nda.document.name, "nda-document")}`
		: null;
	files.push({
		path: "project.json",
		bytes: json({
			...p,
			nda: { ...p.nda, document: p.nda.document ? { ...ndaDocument, file: ndaName } : null },
			ipHistory: "not stored: the setting now, and in each transfer record as at its issue",
		}),
	});
	files.push({ path: "agreements.json", bytes: json(parts.agreements) });

	for (const record of parts.records) {
		const signed: SignedTransferRecord = {
			slug: record.slug,
			payload: record.payload,
			sha256: record.sha256,
			signature: record.signature,
			keyId: record.keyId,
			publicKey: record.publicKey,
			algorithm: "Ed25519",
			canonicalization: "RFC 8785",
		};
		files.push({ path: `transfer-records/${record.slug}.json`, bytes: json(signed) });
		const payload = TransferRecordPayloadSchema.safeParse(safeParse(record.payload));
		if (payload.success) {
			const pdf = transferRecordPdf(payload.data, signed, opts.recordLinks(signed, payload.data));
			files.push({ path: `transfer-records/${record.slug}.pdf`, bytes: pdf.bytes });
		}
	}

	if (ndaName && parts.ndaBytes) files.push({ path: ndaName, bytes: parts.ndaBytes });

	if (client) {
		for (const invoice of parts.invoices) {
			const doc = invoiceDocument(invoice.invoice, invoice.lines);
			const stem = doc.filename.replace(/\.pdf$/, "");
			files.push({ path: `invoices/${doc.filename}`, bytes: doc.bytes });
			files.push({ path: `invoices/${stem}.json`, bytes: json(invoice) });
		}
		files.push({ path: "money/escrows.json", bytes: json(parts.escrows) });
		files.push({ path: "money/receipts.json", bytes: json(parts.receipts) });
	} else {
		files.push({
			path: "payouts/statement.json",
			bytes: json({ payee: p.pack.subject, payouts: parts.payouts }),
		});
		files.push({
			path: "payouts/statement.pdf",
			bytes: payoutStatementPdf(parts, opts.generatedAt),
		});
	}

	const paths = [...files.map((f) => f.path), "README.txt", "manifest.json", "signature.json"];
	files.unshift({ path: "README.txt", bytes: strToU8(readmeText(parts, paths, opts.generatedAt)) });
	return files;
}

function safeParse(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}
// #endregion
