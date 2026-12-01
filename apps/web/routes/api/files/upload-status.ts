import { z } from "zod";
import { define } from "@web/utils/state.ts";
import { toFilesResponse } from "@features/files/core/respond.ts";
import { FilesBackendService } from "@server/services/files/FilesBackendService.ts";
import { readActor } from "@web/utils/api-session.ts";

const QuerySchema = z.object({ assetId: z.string().min(1).max(120) });

/**
 * `GET /api/files/upload-status?assetId=` — where one of the caller's own uploads stands
 * (`UploadStatusSchema`): above all a large file to sell, which `upload-complete` answers `202` and
 * checks in the background (MARKETPLACE SC9 phase 2, Decision #659). The browser asks again until the
 * upload is `uploaded`, `error` or `quarantined`, or back at `pending_upload` with a message to retry.
 *
 * Thin: parses the id and delegates to {@link FilesBackendService.uploadStatus}, which reads the row
 * under the caller's own session, so another person's upload is a 404.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const parsed = QuerySchema.safeParse({ assetId: ctx.url.searchParams.get("assetId") ?? "" });
		if (!parsed.success) {
			return Response.json({ ok: false, message: "Name the upload to check." }, { status: 422 });
		}
		const result = await FilesBackendService.uploadStatus(parsed.data.assetId, readActor(ctx));
		const response = toFilesResponse(result);
		response.headers.set("cache-control", "no-store");
		return response;
	},
});
