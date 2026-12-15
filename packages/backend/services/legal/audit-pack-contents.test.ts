import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { strFromU8 } from "fflate";
import type { AuditPackProjectPart } from "@projective/types/legal";
import { auditPackFiles, type AuditPackParts, safeFileName } from "./audit-pack-contents.ts";
import { isSafePackPath } from "./audit-pack-archive.ts";
import { test } from "@projective/testing";

/**
 * The files of a project's audit pack (LEGAL LG5, Decisions #530 (B), #646): the client's pack holds
 * the invoices, the escrows and the receipts and no payout statement; a payee's holds their payout
 * statement and no invoice, escrow or receipt; neither carries a storage address; every path is safe
 * inside the ZIP.
 */

const PERSON = (id: string, handle: string) => ({
	kind: "person" as const,
	id,
	handle,
	name: handle.toUpperCase(),
});

function project(side: "client" | "payee"): AuditPackProjectPart {
	return {
		slug: "prj-2a3b4c5d6e",
		title: "Brand refresh",
		format: "pipeline",
		status: "active",
		createdAt: "2026-10-01T09:00:00.000Z",
		clientPerson: PERSON("11111111-1111-4111-8111-111111111111", "client"),
		clientBusiness: null,
		ip: { mode: "exclusive_transfer", portfolioRights: "allowed", stages: [] },
		nda: {
			required: true,
			source: "custom",
			document: {
				id: "44444444-4444-4444-8444-444444444444",
				name: "Our NDA (signed).pdf",
				mime: "application/pdf",
				sizeBytes: 4,
				stored: true,
				bucket: "personal",
				path: "users/11111111/nda.pdf",
			},
		},
		pack: {
			slug: "apk-2a3b4c5d6e",
			side,
			requestedAt: "2026-11-30T15:00:00.000Z",
			requestedBy: PERSON("22222222-2222-4222-8222-222222222222", "maker"),
			subject: side === "payee" ? PERSON("22222222-2222-4222-8222-222222222222", "maker") : null,
			dispute: null,
		},
	};
}

function parts(side: "client" | "payee"): AuditPackParts {
	return {
		project: project(side),
		records: [],
		agreements: [],
		invoices: side === "client"
			? [{
				invoice: {
					id: "55555555-5555-4555-8555-555555555555",
					invoice_type: "consolidated_monthly",
					status: "issued",
					currency: "USD",
					amount_cents: 300,
					subtotal_cents: 300,
					platform_fee_cents: 0,
					tax_cents: 0,
					total_cents: 300,
					created_at: "2026-11-01T00:00:00.000Z",
				},
				issuedTo: null,
				lines: [
					{
						description: "This project",
						amount_cents: 100,
						currency: "USD",
						ref_type: "escrow",
						on_project: true,
					},
					{
						description: "Another project",
						amount_cents: 200,
						currency: "USD",
						ref_type: "escrow",
						on_project: false,
					},
				],
			}]
			: [],
		// A $1,000.00 stage with its $35.00 service fee, released less 12% commission.
		escrows: side === "client"
			? [{
				id: "77777777-7777-4777-8777-777777777777",
				ticket: { slug: "tkt-2a3b4c5d6e", title: "Logo" },
				stage: "Design",
				payer: PERSON("33333333-3333-4333-8333-333333333333", "client"),
				payee: PERSON("22222222-2222-4222-8222-222222222222", "maker"),
				amountCents: 100000,
				platformFeeCents: 12000,
				clientFeeCents: 3500,
				deadlineBonusCents: 0,
				currency: "USD",
				status: "released",
				createdAt: "2026-11-10T10:00:00.000Z",
				releasedAt: "2026-11-20T10:00:00.000Z",
			}]
			: [],
		receipts: [],
		payouts: side === "payee"
			? [{
				id: "66666666-6666-4666-8666-666666666666",
				escrowId: "77777777-7777-4777-8777-777777777777",
				ticket: { slug: "tkt-2a3b4c5d6e", title: "Logo" },
				stage: "Design",
				wallet: PERSON("22222222-2222-4222-8222-222222222222", "maker"),
				reason: "escrow_release",
				amountCents: 88000,
				recoveredCents: 0,
				currency: "USD",
				state: "available",
				releasedAt: "2026-11-20T10:00:00.000Z",
				availableAt: "2026-11-27T10:00:00.000Z",
				clearedAt: "2026-11-27T10:05:00.000Z",
			}]
			: [],
		ndaBytes: new Uint8Array([1, 2, 3, 4]),
	};
}

const LINKS = () => ({
	verifyHref: "https://x/verify",
	keysHref: "https://x/keys",
	deedHref: "https://x/deed",
});
const AT = new Date("2026-11-30T16:00:00.000Z");

test("the client's pack holds the invoices, escrows and receipts, and no payout statement", () => {
	const paths = auditPackFiles(parts("client"), { generatedAt: AT, recordLinks: LINKS }).map((f) =>
		f.path
	);
	assert(paths.includes("invoices/projective-invoice-55555555.pdf"), paths.join(", "));
	assert(paths.includes("invoices/projective-invoice-55555555.json"));
	assert(paths.includes("money/escrows.json") && paths.includes("money/receipts.json"));
	assertFalse(paths.some((p) => p.startsWith("payouts/")));
});

test("the client's escrows carry the service fee held beside each price, and the README says so", () => {
	const files = auditPackFiles(parts("client"), { generatedAt: AT, recordLinks: LINKS });
	const escrows = JSON.parse(strFromU8(files.find((f) => f.path === "money/escrows.json")!.bytes));
	assertEquals([escrows[0].amountCents, escrows[0].clientFeeCents], [100000, 3500]);
	assertStringIncludes(strFromU8(files[0].bytes), "with the service fee beside its price");
	// A payee's own pack never names it.
	const payee = auditPackFiles(parts("payee"), { generatedAt: AT, recordLinks: LINKS });
	assertFalse(payee.some((f) => strFromU8(f.bytes, true).includes("service fee")));
});

test("a payee's pack holds their payout statement, and no invoice, escrow or receipt", () => {
	const paths = auditPackFiles(parts("payee"), { generatedAt: AT, recordLinks: LINKS }).map((f) =>
		f.path
	);
	assert(paths.includes("payouts/statement.json") && paths.includes("payouts/statement.pdf"));
	assertFalse(paths.some((p) => p.startsWith("invoices/") || p.startsWith("money/")));
});

test("the NDA's bytes are in the pack, and no storage address leaves with project.json", () => {
	const files = auditPackFiles(parts("client"), { generatedAt: AT, recordLinks: LINKS });
	const nda = files.find((f) => f.path.startsWith("nda/"));
	assertEquals(nda?.path, "nda/Our NDA -signed-.pdf");
	assertEquals([...nda!.bytes], [1, 2, 3, 4]);
	const projectJson = strFromU8(files.find((f) => f.path === "project.json")!.bytes);
	assertFalse(projectJson.includes("users/11111111/nda.pdf"));
	assertFalse(projectJson.includes('"bucket"'));
	assertStringIncludes(projectJson, '"file": "nda/Our NDA -signed-.pdf"');
});

test("the README comes first, says which pack it is and how to check it", () => {
	const files = auditPackFiles(parts("payee"), { generatedAt: AT, recordLinks: LINKS });
	assertEquals(files[0].path, "README.txt");
	const text = strFromU8(files[0].bytes);
	assertStringIncludes(text, "This is a payee's pack, for MAKER (@maker, person)");
	assertStringIncludes(text, "/api/legal/transfer-keys");
	assertStringIncludes(text, `${files.length + 2} files.`);
});

test("every path is safe inside the ZIP, a hostile file name included", () => {
	const hostile = parts("client");
	hostile.project.nda.document!.name = "../../etc/passwd";
	for (const file of auditPackFiles(hostile, { generatedAt: AT, recordLinks: LINKS })) {
		assert(isSafePackPath(file.path), file.path);
	}
	assertEquals(safeFileName("../../etc/passwd", "nda-document"), "etc-passwd");
	assertEquals(safeFileName("···", "nda-document"), "nda-document");
});
