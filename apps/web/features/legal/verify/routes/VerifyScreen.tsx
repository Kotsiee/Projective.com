import { page } from "@projective/render";
import { TransferCheckQuerySchema } from "@projective/types/legal";
import { define } from "@web/utils/state.ts";
import { IpTransferDeedBackendService } from "@server/services/legal/IpTransferDeedBackendService.ts";
import { siteOrigin } from "@features/marketing/core/site-origin.ts";
import { applyPageMeta, pageMeta } from "@features/marketing/core/seo.ts";
import {
	TransferCheckView,
	type TransferCheckViewProps,
} from "../../components/TransferRecordViews.tsx";
import { TRANSFER_CHECK_HREF } from "../../core/transfer-records.ts";
import LegalStyleAnchor from "../../islands/LegalStyleAnchor.island.tsx";

/**
 * `/legal/verify` (`?record=ipt-…&sha256=…`) — the public check of a transfer record (LEGAL LG4,
 * Decision #530 (e)), re-exported by `routes/(public)/legal/verify.tsx`. Thin controller: with no
 * question the page is the form; a malformed one is "not valid" without a database read; otherwise
 * {@link IpTransferDeedBackendService.check} answers only valid with its issue date, or not valid, and
 * never names a party. A plain GET form, so it works without JavaScript. `noindex`: every answer is
 * about one record, and the form has nothing for a search result.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const record = ctx.url.searchParams.get("record")?.trim() ?? "";
		const sha256 = ctx.url.searchParams.get("sha256")?.trim() ?? "";
		applyPageMeta(
			ctx.state,
			pageMeta({
				title: "Check a transfer record",
				description:
					"Check whether Projective issued a transfer record, from its address and its SHA-256.",
				path: TRANSFER_CHECK_HREF,
				origin: siteOrigin(ctx.url),
				noindex: true,
			}),
		);
		let outcome: TransferCheckViewProps["outcome"] = null;
		if (record || sha256) {
			const query = TransferCheckQuerySchema.safeParse({ record, sha256 });
			if (!query.success) {
				outcome = { kind: "invalid" };
			} else {
				const result = await IpTransferDeedBackendService.check(query.data);
				outcome = result.ok && result.data ? { kind: "answer", answer: result.data } : {
					kind: "error",
					message: "The check couldn't run just now. Please try again in a moment.",
				};
			}
		}
		return page({ record, sha256, outcome });
	},
});

export default define.page<typeof handler>(function VerifyScreen({ data }) {
	return (
		<TransferCheckView
			record={data.record}
			sha256={data.sha256}
			outcome={data.outcome}
			styleAnchor={<LegalStyleAnchor />}
		/>
	);
});
