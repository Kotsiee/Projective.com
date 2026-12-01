import { define } from "@web/utils/state.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import { FeeTaxBackendService } from "@server/services/finance/FeeTaxBackendService.ts";

/**
 * `POST /api/finance/cron/fee-tax` — the scheduler's entry point for the tax inside the platform's own
 * fees (job `finance-fee-tax`, LEGAL LG8, Decision #649): each fee requested while
 * `platform_fee_tax_enabled` is on is located at its customer's billing address, sent to Stripe Tax
 * tax-inclusive, and its tax recorded inside it (`FeeTaxBackendService.sweep`). Nothing is requested
 * while the switch is off, and nothing is claimed while `platform_fee_tax_code` is unset
 * (`skipped: "tax_code_missing"`).
 *
 * Authenticated by the finance jobs' bearer (`FINANCE_CRON_SECRET`), compared in constant time; anything
 * else is a 404, as the other cron routes. Safe to call as often as the scheduler likes: a charge is
 * leased per attempt and recorded once.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!FeeTaxBackendService.isCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const limit = Math.min(Math.max(Number(ctx.url.searchParams.get("limit") ?? "20") || 20, 1), 100);
		return serviceResponse(await FeeTaxBackendService.sweep(limit));
	},
});
