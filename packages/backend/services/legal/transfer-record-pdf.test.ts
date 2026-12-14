import { assert, assertEquals } from "@std/assert";
import type { TransferRecordPayload } from "@projective/types/legal";
import { blockText } from "./legal-pdf.ts";
import {
	fileSize,
	recordDateTime,
	TRANSFER_PDF_RUNNING,
	transferRecordPdf,
	transferRecordPdfDocument,
} from "./transfer-record-pdf.ts";
import { test } from "@projective/testing";

/**
 * A transfer record's PDF (LEGAL_COMPLIANCE LG4, Decision #643): it says what the signed payload says,
 * names each file with the SHA-256 of its stored bytes, and carries everything a reader needs to check
 * it (the payload's hash, the key id, the public check and the keys), under "Transfer record" and the
 * draft mark on every page.
 */

const PAYLOAD: TransferRecordPayload = {
	type: "projective.ip-transfer-record",
	version: 1,
	slug: "ipt-2a3b4c5d6e",
	keyId: "0123456789abcdef",
	issuedAt: "2026-11-30T16:00:00.000Z",
	project: {
		id: "22222222-2222-4222-8222-222222222222",
		slug: "prj-2a3b4c5d6e",
		title: "Brand refresh",
	},
	stage: { id: "33333333-3333-4333-8333-333333333333", slug: "stg-2a3b4c5d6e", name: "Logo" },
	ticket: {
		id: "44444444-4444-4444-8444-444444444444",
		slug: "tkt-2a3b4c5d6e",
		title: "Final logo",
	},
	escrow: {
		id: "55555555-5555-4555-8555-555555555555",
		currency: "GBP",
		amountMinor: 45000,
		releasedAt: "2026-11-20T10:00:00+00:00",
		clearedAt: "2026-11-27T10:05:00+00:00",
	},
	assignor: {
		kind: "person",
		id: "66666666-6666-4666-8666-666666666666",
		handle: "noor",
		name: "Noor Haddad",
	},
	assignee: {
		kind: "business",
		id: "77777777-7777-4777-8777-777777777777",
		handle: "helia",
		name: "Helia",
		legalName: "Helia Finance Ltd",
	},
	ip: { mode: "licensed_use", portfolioRights: "embargoed" },
	deed: { document: "ip-transfer-deed", version: "1.0" },
	acceptances: [],
	files: [
		{
			id: "99999999-9999-4999-8999-999999999999",
			name: "logo.svg",
			mimeType: "image/svg+xml",
			sizeBytes: 2048,
			stored: true,
			sha256: "ab".repeat(32),
		},
		{
			id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
			name: "Guide",
			mimeType: "text/html",
			sizeBytes: 0,
			stored: false,
		},
	],
};

const SEALED = { sha256: "cd".repeat(32), keyId: "0123456789abcdef" };
const LINKS = {
	verifyHref: `https://projective.test/legal/verify?record=ipt-2a3b4c5d6e&sha256=${
		"cd".repeat(32)
	}`,
	keysHref: "https://projective.test/api/legal/transfer-keys",
	deedHref: "https://projective.test/legal/ip-transfer-deed?v=1.0",
};

test("the PDF names the work, the parties, the setting, each file's hash and how to check it", () => {
	const doc = transferRecordPdfDocument(PAYLOAD, SEALED, LINKS);
	const text = blockText(doc.blocks).join("\n");
	assertEquals(doc.title, "Transfer record ipt-2a3b4c5d6e");
	assertEquals(doc.running?.text, TRANSFER_PDF_RUNNING);
	for (
		const needle of [
			"Transfer record",
			"Brand refresh",
			"Helia Finance Ltd (@helia, business)",
			"Noor Haddad (@noor, person)",
			"Licensed for the client's use",
			"May be shown after an embargo",
			`SHA-256 of the stored bytes: ${"ab".repeat(32)}`,
			"Not stored on Projective",
			"key id 0123456789abcdef",
			"None on record.",
		]
	) {
		assert(text.includes(needle), `the PDF says ${needle}`);
	}
	assert(text.replace(/\n/g, "").includes(SEALED.sha256), "the payload's hash, whole");
	assert(
		text.replace(/\n/g, "").includes("/legal/verify?record=ipt-2a3b4c5d6e"),
		"the public check's address",
	);
	assert(
		!/deed/i.test(text.replaceAll("IP Transfer Deed", "").replaceAll("ip-transfer-deed", "")),
		"the reader-facing text calls the record a transfer record, never a deed (#530 (d))",
	);
});

test("the PDF renders as a PDF file named after the record", () => {
	const { bytes, filename } = transferRecordPdf(PAYLOAD, SEALED, LINKS);
	assertEquals(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
	assertEquals(filename, "projective-transfer-record-ipt-2a3b4c5d6e.pdf");
});

test("dates read in UTC and sizes in a reader's units", () => {
	assertEquals(recordDateTime("2026-11-30T16:00:00.000Z"), "30 November 2026, 16:00 UTC");
	assertEquals(recordDateTime(null), "—");
	assertEquals(fileSize(512), "512 B");
	assertEquals(fileSize(2048), "2.0 KB");
	assertEquals(fileSize(15 * 1024 * 1024), "15 MB");
});
