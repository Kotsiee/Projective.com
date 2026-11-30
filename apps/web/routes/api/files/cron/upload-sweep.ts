import { define } from "@web/utils/state.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import {
	DEFAULT_UPLOAD_SWEEP_LIMIT,
	isUploadSweepCronAuthorised,
	sweepStaleUploads,
} from "@server/services/files/upload-sweep.ts";

/**
 * `POST /api/files/cron/upload-sweep?limit=200` — the scheduler's entry point for the hourly sweep of
 * uploads that never finished, the `files-upload-sweep` job (T&S SN2, SEC V6; CAS F15): a
 * `pending_upload` row older than `upload_pending_max_hours` and a `scanning` row stuck past
 * `upload_scanning_max_minutes` become `error` (releasing their quota reservation) and their quarantine
 * objects are deleted ({@link sweepStaleUploads}).
 *
 * Authenticated by `FILES_CRON_SECRET` (≥ 32 characters) in constant time, the files jobs' bearer;
 * anything else is a 404, as the other cron routes. The body is ignored.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!isUploadSweepCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const limit = Number(ctx.url.searchParams.get("limit") ?? DEFAULT_UPLOAD_SWEEP_LIMIT) ||
			DEFAULT_UPLOAD_SWEEP_LIMIT;
		return serviceResponse(await sweepStaleUploads(limit));
	},
});
