import { assert, assertEquals, assertThrows } from "@std/assert";
import {
	buildTransferPayload,
	type IssuedRecordRow,
	type TransferFacts,
	transferRecordView,
} from "./transfer-record-payload.ts";
import { canonicalJson } from "./transfer-record-signing.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

/**
 * The transfer record's payload (LEGAL_COMPLIANCE LG4, Decision #643): built from the claim's facts
 * with nothing reshaped, every stored file carrying the SHA-256 of its bytes and no storage address,
 * and no key the issue door (`projects.issue_ip_transfer_deed`) does not compare with the database.
 */

const SQL = await readFile(
	new URL(
		"../../../../supabase/migrations/00001180_functions_projects_ip_transfer_deeds.sql",
		import.meta.url,
	),
	"utf8",
);

const FACTS: TransferFacts = {
	deedId: "11111111-1111-4111-8111-111111111111",
	slug: "ipt-2a3b4c5d6e",
	attempt: 1,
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
		releasedAt: "2026-11-20T10:00:00.123456+00:00",
		clearedAt: "2026-11-27T10:05:00.5+00:00",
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
		name: "Helia Finance",
		legalName: null,
	},
	ip: { mode: "exclusive_transfer", portfolioRights: "allowed" },
	deed: { document: "ip-transfer-deed", version: "1.0" },
	acceptances: [{
		id: "88888888-8888-4888-8888-888888888888",
		document: "ip-transfer-deed",
		version: "1.0",
		acceptedAt: "2026-11-01T09:00:00+00:00",
	}],
	files: [
		{
			id: "99999999-9999-4999-8999-999999999999",
			name: "logo.svg",
			mimeType: "image/svg+xml",
			sizeBytes: 2048,
			stored: true,
			bucket: "workspace",
			path: "u/noor/logo.svg",
		},
		{
			id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
			name: "Brand guide (link)",
			mimeType: "text/html",
			sizeBytes: 0,
			stored: false,
			bucket: null,
			path: null,
		},
	],
};

const STAMP = {
	keyId: "0123456789abcdef",
	issuedAt: "2026-11-30T16:00:00.000Z",
	fileHashes: new Map([["99999999-9999-4999-8999-999999999999", "ab".repeat(32)]]),
};

test("the payload carries the facts unchanged, the envelope, and each file without its storage address", () => {
	const payload = buildTransferPayload(FACTS, STAMP);
	assertEquals(
		payload.escrow,
		FACTS.escrow,
		"timestamps and amounts pass through as the database wrote them",
	);
	assertEquals(payload.assignee, FACTS.assignee, "a null legal name stays null, never dropped");
	assertEquals(payload.slug, FACTS.slug);
	assertEquals(payload.files[0], {
		id: FACTS.files[0].id,
		name: "logo.svg",
		mimeType: "image/svg+xml",
		sizeBytes: 2048,
		stored: true,
		sha256: "ab".repeat(32),
	});
	assertEquals("sha256" in payload.files[1], false, "a file not stored here has no hash");
	assert(!canonicalJson(payload).includes("u/noor/logo.svg"), "no storage path is ever signed");
	assert(!canonicalJson(payload).includes(FACTS.deedId), "the row id is not part of the record");
});

test("a stored file with no hash of its bytes refuses the whole payload", () => {
	assertThrows(() => buildTransferPayload(FACTS, { ...STAMP, fileHashes: new Map() }));
	assertThrows(() =>
		buildTransferPayload(FACTS, {
			...STAMP,
			fileHashes: new Map([[FACTS.files[0].id, "not-a-hash"]]),
		})
	);
});

test("every key of the payload is one the issue door compares with the database", () => {
	const payload = buildTransferPayload(FACTS, STAMP);
	const envelope = ["type", "version", "slug", "keyId", "issuedAt", "files"];
	for (const key of Object.keys(payload)) {
		if (envelope.includes(key)) continue;
		assert(
			SQL.includes(`(v_body -> '${key}') IS DISTINCT FROM (v_facts -> '${key}')`),
			`projects.issue_ip_transfer_deed does not compare "${key}": a payload could sign what the database never said`,
		);
	}
	for (const key of envelope.filter((k) => k !== "version" && k !== "issuedAt" && k !== "files")) {
		assert(SQL.includes(`v_body ->> '${key}'`), `the issue door does not check "${key}"`);
	}
});

const ROW: IssuedRecordRow = {
	slug: FACTS.slug,
	issued_at: STAMP.issuedAt,
	ip_mode: "exclusive_transfer",
	portfolio_rights: "allowed",
	document_version: "1.0",
	payload_canonical: canonicalJson(buildTransferPayload(FACTS, STAMP)),
	payload_sha256: "cd".repeat(32),
	key_id: STAMP.keyId,
	assignor_user_id: FACTS.assignor.id,
	assignor_team_id: null,
	assignee_user_id: null,
	assignee_business_id: FACTS.assignee.id,
};

test("a party's view is read from the signed payload, with the viewer's side", () => {
	const maker = transferRecordView(ROW, FACTS.assignor.id);
	assertEquals(maker?.projectTitle, "Brand refresh");
	assertEquals(maker?.fileCount, 2);
	assertEquals(maker?.side, "assignor");
	assertEquals(
		transferRecordView(ROW, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")?.side,
		"assignee",
		"a manager of the paying business",
	);
	const teamToBusiness = {
		...ROW,
		assignor_user_id: null,
		assignor_team_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
	};
	assertEquals(
		transferRecordView(teamToBusiness, "dddddddd-dddd-4ddd-8ddd-dddddddddddd")?.side,
		null,
		"two workspaces: unknown",
	);
	assertEquals(
		transferRecordView({ ...ROW, payload_canonical: "{not json" }, FACTS.assignor.id),
		null,
	);
});
