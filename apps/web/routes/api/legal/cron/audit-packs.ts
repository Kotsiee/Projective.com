import { define } from "@web/utils/state.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import { AuditPackBackendService } from "@server/services/legal/AuditPackBackendService.ts";
import { siteOrigin } from "@features/marketing/core/site-origin.ts";
import { legalDocumentHref } from "@features/legal/core/versions.ts";
import { TRANSFER_KEYS_HREF, transferCheckHref } from "@features/legal/core/transfer-records.ts";

/**
 * `POST /api/legal/cron/audit-packs` — the scheduler's entry point for a project's audit packs (job
 * `legal-audit-packs`, LEGAL LG5, Decision #646): builds each requested pack into one signed ZIP and
 * removes archives past their 7 days (`AuditPackBackendService.sweep`). Without
 * `LEGAL_DEED_SIGNING_KEY` it builds nothing and answers `skipped: "signing_key_missing"`.
 *
 * Authenticated by the transfer records' bearer (`LEGAL_CRON_SECRET`), compared in constant time;
 * anything else is a 404, as the other cron routes. Safe to call as often as the scheduler likes: a
 * pack is claimed once per attempt and settled once. Each transfer record's PDF inside a pack points at
 * the same public check and keys as the record's own PDF.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!AuditPackBackendService.isCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const limit = Math.min(Math.max(Number(ctx.url.searchParams.get("limit") ?? "3") || 3, 1), 20);
		const origin = siteOrigin(ctx.url);
		return serviceResponse(
			await AuditPackBackendService.sweep(limit, (signed, payload) => ({
				verifyHref: `${origin}${transferCheckHref(signed.slug, signed.sha256)}`,
				keysHref: `${origin}${TRANSFER_KEYS_HREF}`,
				deedHref: `${origin}${legalDocumentHref("ip-transfer-deed")}?v=${payload.deed.version}`,
			})),
		);
	},
});
