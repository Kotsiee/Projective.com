import { HttpError } from "@projective/render";
import { AuditPackSlugSchema } from "@projective/types/legal";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { AuditPackBackendService } from "@server/services/legal/AuditPackBackendService.ts";

/**
 * `/legal/workspace/audit-packs/:slug/download` — one ready audit pack, streamed as a ZIP attachment
 * (LEGAL LG5, Decision #646), re-exported by
 * `routes/(dashboard)/legal/workspace/audit-packs/[slug]/download.ts`. Thin controller: the pack is
 * found under the viewer's own session (`projects.get_audit_pack_download`: theirs, ready, unexpired,
 * and they are still its party), so a pack that is not theirs is a 404 exactly as one that does not
 * exist; no database is a 503. The bytes come through the app, never through a storage link.
 */
export const downloadHandler = define.handlers({
	async GET(ctx) {
		const slug = AuditPackSlugSchema.safeParse(ctx.params.slug);
		if (!slug.success) throw new HttpError(404);
		const result = await AuditPackBackendService.download(
			readActor(ctx),
			slug.data,
			ctx.req.signal,
		);
		if (!result.ok || !result.data) {
			if (result.status === 503) throw new HttpError(503);
			if (result.status === 502) throw new HttpError(502);
			throw new HttpError(404);
		}
		const asset = result.data;
		return new Response(asset.body, { status: asset.status, headers: asset.headers });
	},
});
