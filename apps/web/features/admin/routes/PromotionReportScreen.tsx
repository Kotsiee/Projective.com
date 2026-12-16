import { HttpError, page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { PromotionsBackendService } from "@server/services/promotions/PromotionsBackendService.ts";
import { reportWindow } from "../core/promotion-report.ts";
import PromotionReport from "../islands/PromotionReport.island.tsx";

/**
 * `/admin/promotions?days=7|28|90` — the operator's report on promoted listings (Decision #770), re-exported
 * by `routes/(dashboard)/admin/promotions.tsx`. Thin controller: the read IS the gate —
 * `marketplace.read_promotion_report` refuses anyone but a platform operator, and that refusal is a 404 here,
 * as on `/admin/ledger`, so a non-operator never learns the page exists.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const days = reportWindow(ctx.url.searchParams.get("days"));
		const res = await PromotionsBackendService.report({ days }, readActor(ctx));
		if (!res.ok || !res.data) throw new HttpError(res.status === 404 ? 404 : 502);
		ctx.state.title = "Promotions · Projective";
		return page({ report: res.data.report, days });
	},
});

export default define.page<typeof handler>(function PromotionReportScreen({ data }) {
	return <PromotionReport report={data.report} days={data.days} />;
});
