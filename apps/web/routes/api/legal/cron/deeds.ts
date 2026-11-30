import { define } from "@web/utils/state.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import { IpTransferDeedBackendService } from "@server/services/legal/IpTransferDeedBackendService.ts";

/**
 * `POST /api/legal/cron/deeds` — the scheduler's entry point for the signed transfer records (job
 * `legal-issue-deeds`, LEGAL LG4, Decision #643): hashes each requested record's delivered files,
 * signs it and issues it (`IpTransferDeedBackendService.sweep`). Without `LEGAL_DEED_SIGNING_KEY` it
 * claims nothing and answers `skipped: "signing_key_missing"`.
 *
 * Authenticated by a bearer token (`LEGAL_CRON_SECRET`, ≥ 32 characters), compared in constant time;
 * anything else is a 404, as the other cron routes. Safe to call as often as the scheduler likes: a
 * request is claimed once, issued once, and one that fails retries after a backoff.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!IpTransferDeedBackendService.isCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const limit = Math.min(
			Math.max(Number(ctx.url.searchParams.get("limit") ?? "10") || 10, 1),
			50,
		);
		return serviceResponse(await IpTransferDeedBackendService.sweep(limit));
	},
});
