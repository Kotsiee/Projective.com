/**
 * The IP workspace's pages and the public check as the server renders them (LEGAL LG4, Decision
 * #643): plain list rows with their facts and three controls, an empty state that says when a record
 * comes, a failed read said in words, and the check's three answers. Rendered without the style
 * anchor (its island imports CSS, which `deno test` cannot load). Every word a person reads says
 * "Transfer record" (Decision #530 (d)).
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToString } from "npm:preact-render-to-string@^6.7.0";
import type { TransferRecordView } from "@projective/types/legal";
import {
	LegalWorkspaceView,
	TransferCheckView,
	TransferRecordsView,
} from "./TransferRecordViews.tsx";
import {
	TRANSFER_CHECK_HREF,
	transferCheckHref,
	transferJsonHref,
	transferPdfHref,
} from "../core/transfer-records.ts";
import { test } from "@projective/testing";

const RECORD: TransferRecordView = {
	slug: "ipt-2a3b4c5d6e",
	issuedAt: "2026-11-30T16:00:00.000Z",
	projectTitle: "Brand refresh",
	stageName: "Logo",
	ticketTitle: "Final logo",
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
		legalName: null,
	},
	ipMode: "exclusive_transfer",
	portfolioRights: "allowed",
	documentVersion: "1.0",
	fileCount: 2,
	payloadSha256: "cd".repeat(32),
	keyId: "0123456789abcdef",
	side: "assignor",
};

/** The text a person reads, tags removed. */
function words(html: string): string {
	return html.replace(/<[^>]+>/g, " ").replace(/&#39;|&apos;/g, "'").replace(/\s+/g, " ").replace(
		/ ([.,;])/g,
		"$1",
	);
}

/** "deed" nowhere but in the IP Transfer Deed's own name. */
function noDeed(html: string): boolean {
	return !/deed/i.test(words(html).replaceAll("IP Transfer Deed", ""));
}

test("a record row: its work, its facts in one line, its side, and its three controls", () => {
	const html = renderToString(<TransferRecordsView records={[RECORD]} />);
	assert(html.includes("Final logo") && html.includes("Brand refresh · Logo"));
	assert(words(html).includes("Issued 30 Nov 2026"));
	assert(words(html).includes("Transferred exclusively to the client"));
	assert(words(html).includes("2 files"));
	assert(words(html).includes("You made it; Helia paid for it"));
	assert(html.includes(`href="${transferPdfHref(RECORD.slug)}"`), "the PDF");
	assert(html.includes(`href="${transferJsonHref(RECORD.slug)}"`), "the signed record");
	assert(
		html.includes(transferCheckHref(RECORD.slug, RECORD.payloadSha256).replaceAll("&", "&amp;")),
		"its check",
	);
	assert(html.includes('class="lgl-facts"'), "the facts are a middot line, never chips");
	assertFalse(/lgl-ws__card|ui-card/.test(html), "no card around a record");
	assert(noDeed(html), "reader-facing words say transfer record");
});

test("an empty list says when a record comes; a failed read says so in words", () => {
	const empty = words(renderToString(<TransferRecordsView records={[]} />));
	assert(empty.includes("No transfer record yet"));
	const failed = words(
		renderToString(
			<TransferRecordsView
				records={{ error: "Your transfer records couldn't be read just now." }}
			/>,
		),
	);
	assert(failed.includes("couldn't be read just now"));
});

test("the workspace index explains the record, shows the latest and how to check one", () => {
	const html = renderToString(<LegalWorkspaceView latest={[RECORD]} more />);
	assert(words(html).includes("IP workspace"));
	assert(words(html).includes("signed transfer record"));
	assert(html.includes('href="/legal/workspace/transfers"'), "all records");
	assert(html.includes(`href="${TRANSFER_CHECK_HREF}"`), "the public check");
	assert(html.includes('href="/api/legal/transfer-keys"'), "the published keys");
	assert(
		html.includes('href="/legal/workspace/audit-packs"'),
		"the index links the audit packs (LG5)",
	);
	assert(noDeed(html));
});

test("the check: a GET form, then valid with a date, not valid, or a malformed question", () => {
	const form = renderToString(<TransferCheckView record="" sha256="" outcome={null} />);
	assert(
		form.includes('method="get"') && form.includes('name="record"') &&
			form.includes('name="sha256"'),
	);
	assertFalse(form.includes('role="status"'), "no answer before a question");
	const valid = words(renderToString(
		<TransferCheckView
			record={RECORD.slug}
			sha256={RECORD.payloadSha256}
			outcome={{ kind: "answer", answer: { valid: true, issuedAt: RECORD.issuedAt } }}
		/>,
	));
	assert(valid.includes("Valid. Projective issued this transfer record on 30 Nov 2026."));
	assertFalse(
		valid.includes("Noor") || valid.includes("Helia") || valid.includes("Brand refresh"),
		"it names no party or project",
	);
	const invalid = words(renderToString(
		<TransferCheckView
			record="x"
			sha256="y"
			outcome={{ kind: "answer", answer: { valid: false } }}
		/>,
	));
	assert(invalid.includes("Not valid."));
	const malformed = words(
		renderToString(<TransferCheckView record="x" sha256="y" outcome={{ kind: "invalid" }} />),
	);
	assert(malformed.includes("starts with ipt-"));
	assertEquals(
		noDeed(renderToString(<TransferCheckView record="" sha256="" outcome={null} />)),
		true,
	);
});
