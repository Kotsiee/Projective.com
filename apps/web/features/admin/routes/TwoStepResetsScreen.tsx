import { HttpError, page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";
import { operatorDeskOverride } from "../core/operator-preview.ts";
import { previewResetRequests } from "../core/two-step-resets.ts";
import TwoStepResets from "../islands/TwoStepResets.island.tsx";

/**
 * `/admin/two-step` — the operator console for two-step resets (Decision #612 (A)), re-exported by
 * `routes/(dashboard)/admin/two-step.tsx`. Thin controller: the read IS the gate —
 * `security.list_mfa_reset_requests` refuses anyone but a platform operator, and that refusal is a 404
 * here, so a non-operator never learns the console exists. In development the Dev Context Switcher's
 * operator preview (`pj.dev.operator`, the `/admin/disputes` axis) renders sample requests instead;
 * it grants nothing — a reset of one still goes to the database, which refuses it.
 */
export const handler = define.handlers({
	async GET(ctx) {
		if (operatorDeskOverride(ctx.req)) {
			ctx.state.title = "Two-step resets (preview) · Projective";
			return page({ requests: previewResetRequests(Date.now()), preview: true });
		}
		const res = await MfaBackendService.listResetRequests(readActor(ctx));
		if (res.ok && res.data) {
			ctx.state.title = "Two-step resets · Projective";
			return page({ requests: res.data.requests, preview: false });
		}
		if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 503) {
			throw new HttpError(404);
		}
		throw new HttpError(502);
	},
});

export default define.page<typeof handler>(function TwoStepResetsScreen({ data }) {
	return <TwoStepResets initial={data.requests} preview={data.preview} />;
});
