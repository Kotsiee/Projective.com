import { define } from "@web/utils/state.ts";
import { TransferCheckQuerySchema } from "@projective/types/legal";
import { IpTransferDeedBackendService } from "@server/services/legal/IpTransferDeedBackendService.ts";

/**
 * `GET /api/legal/verify?record=ipt-…&sha256=…` — the public check as JSON (LEGAL LG4, Decision #530
 * (e)): `{ valid: true, issuedAt }` or `{ valid: false }`, and nothing else; a malformed question is
 * `{ valid: false }` without a database read. Open to anyone; `/legal/verify` is its page.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const query = TransferCheckQuerySchema.safeParse({
			record: ctx.url.searchParams.get("record") ?? "",
			sha256: ctx.url.searchParams.get("sha256") ?? "",
		});
		if (!query.success) {
			return Response.json({ valid: false }, { headers: { "cache-control": "no-store" } });
		}
		const result = await IpTransferDeedBackendService.check(query.data);
		if (!result.ok || !result.data) {
			return Response.json({ ok: false, message: result.message }, { status: result.status });
		}
		return Response.json(result.data, { headers: { "cache-control": "no-store" } });
	},
});
