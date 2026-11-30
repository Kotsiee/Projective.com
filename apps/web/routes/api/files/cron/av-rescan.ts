import { define } from "@web/utils/state.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import {
	DEFAULT_AV_RESCAN_LIMIT,
	isAvRescanCronAuthorised,
	rescanRecentOriginals,
} from "@server/services/files/av-rescan.ts";

/**
 * `POST /api/files/cron/av-rescan?limit=200` — the scheduler's entry point for the daily malware
 * rescan, the `files-av-rescan` job (T&S SN1, SEC AV-3): originals scanned in the last
 * `av_rescan_days` under an older ClamAV signature database are scanned again on the safety node, and
 * a hit is quarantined as at admission ({@link rescanRecentOriginals}).
 *
 * Authenticated by `FILES_CRON_SECRET` (≥ 32 characters) in constant time; anything else is a 404, as
 * the other cron routes. The body is ignored. With `MALWARE_SCAN_LIVE` off it scans nothing and says
 * so; a node that does not answer is a 503, so the job reads as failing.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!isAvRescanCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const limit = Number(ctx.url.searchParams.get("limit") ?? DEFAULT_AV_RESCAN_LIMIT) ||
			DEFAULT_AV_RESCAN_LIMIT;
		return serviceResponse(await rescanRecentOriginals(limit));
	},
});
