import { HttpError, page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { ReviewBackendService } from "@server/services/moderation/ReportsBackendService.ts";
import { reportDeskOverride } from "../core/reports-preview.ts";
import { previewReportQueue } from "../core/reports-desk.ts";
import ReportsDesk from "../islands/ReportsDesk.island.tsx";

/**
 * `/admin/reports` — the reviewer desk (T&S R3, Decision #632), re-exported by
 * `routes/(dashboard)/admin/reports.tsx`. Thin controller, the dispute desk's shape: the queue read IS
 * the gate — `ops.list_reports_for_review` refuses anyone but a platform operator
 * (`security.is_admin()`, `ops.admin_users`), and that refusal is a 404 here, so a non-operator never
 * learns the desk exists. No session, a non-operator or no live database is a 404. A report opens in a
 * dialog over the queue — never a URL (Decision #88). In development the Dev Context Switcher's
 * `reportsDesk` axis (`pj.dev.reports`) renders sample reports instead; it grants nothing.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const preview = reportDeskOverride(ctx.req);
		if (preview) {
			ctx.state.title = "Reports (preview) · Projective";
			return page({ queue: previewReportQueue(preview, Date.now()), preview: true });
		}
		const res = await ReviewBackendService.queue(readActor(ctx), { status: "pending" });
		if (res.ok && res.data) {
			ctx.state.title = "Reports · Projective";
			return page({ queue: res.data, preview: false });
		}
		if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 503) {
			throw new HttpError(404);
		}
		throw new HttpError(502);
	},
});

export default define.page<typeof handler>(function ReportsDeskScreen({ data }) {
	return <ReportsDesk initial={data.queue} preview={data.preview} />;
});
