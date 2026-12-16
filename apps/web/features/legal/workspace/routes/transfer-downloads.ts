import { HttpError } from "@projective/render";
import { TransferRecordSlugSchema } from "@projective/types/legal";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { IpTransferDeedBackendService } from "@server/services/legal/IpTransferDeedBackendService.ts";
import { siteOrigin } from "@features/marketing/core/site-origin.ts";
import { legalDocumentHref } from "../../core/versions.ts";
import { TRANSFER_KEYS_HREF, transferCheckHref } from "../../core/transfer-records.ts";

/** Private to the party who asked: never cached by anything between. */
const NO_STORE = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

/** The record's slug from the path, or a 404: an address that is not one is no record. */
function slugOf(raw: string | undefined): string {
	const parsed = TransferRecordSlugSchema.safeParse(raw);
	if (!parsed.success) throw new HttpError(404);
	return parsed.data;
}

/** A refusal as the page answers it: not theirs, or no such record, is the same 404; no database, 503. */
function refusal(status: number): never {
	if (status === 503) throw new HttpError(503);
	if (status === 401 || status === 403 || status === 404) throw new HttpError(404);
	throw new HttpError(502);
}

/**
 * `/legal/workspace/transfers/:slug/pdf` — one transfer record as a PDF (LEGAL LG4, Decision #643),
 * re-exported by `routes/(dashboard)/legal/workspace/transfers/[slug]/pdf.ts`. Thin controller: the
 * record is read under RLS with the viewer's session, so a record that is not theirs is a 404 exactly
 * as one that does not exist; the PDF names the public check's address with this record's hash, the
 * published keys and the deed version it records.
 */
export const pdfHandler = define.handlers({
	async GET(ctx) {
		const slug = slugOf(ctx.params.slug);
		const origin = siteOrigin(ctx.url);
		const result = await IpTransferDeedBackendService.recordPdf(
			readActor(ctx),
			slug,
			(signed, payload) => ({
				verifyHref: `${origin}${transferCheckHref(signed.slug, signed.sha256)}`,
				keysHref: `${origin}${TRANSFER_KEYS_HREF}`,
				deedHref: `${origin}${legalDocumentHref("ip-transfer-deed")}?v=${payload.deed.version}`,
			}),
		);
		if (!result.ok || !result.data) refusal(result.status);
		const pdf = result.data;
		if (ctx.req.headers.get("if-none-match") === pdf.etag) {
			return new Response(null, { status: 304, headers: { ...NO_STORE, etag: pdf.etag } });
		}
		return new Response(pdf.bytes, {
			status: 200,
			headers: {
				...NO_STORE,
				etag: pdf.etag,
				"content-type": "application/pdf",
				"content-disposition": `attachment; filename="${pdf.filename}"`,
			},
		});
	},
});

/**
 * `/legal/workspace/transfers/:slug/json` — one transfer record as signed (LEGAL LG4): the exact
 * payload text, its SHA-256, the Ed25519 signature, the key id and the public key, so a party can
 * check the signature without asking Projective. Re-exported by
 * `routes/(dashboard)/legal/workspace/transfers/[slug]/json.ts`; a record that is not theirs is a 404.
 */
export const jsonHandler = define.handlers({
	async GET(ctx) {
		const slug = slugOf(ctx.params.slug);
		const result = await IpTransferDeedBackendService.signedRecord(readActor(ctx), slug);
		if (!result.ok || !result.data) refusal(result.status);
		return new Response(JSON.stringify(result.data, null, 2), {
			status: 200,
			headers: {
				...NO_STORE,
				"content-type": "application/json; charset=utf-8",
				"content-disposition": `attachment; filename="projective-transfer-record-${slug}.json"`,
			},
		});
	},
});
