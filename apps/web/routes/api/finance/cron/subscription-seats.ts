import { define } from "@web/utils/state.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import { PaymentBackendService } from "@server/services/finance/PaymentBackendService.ts";
import { syncSubscriptionSeats } from "@server/services/finance/seat-sync.ts";

/**
 * `POST /api/finance/cron/subscription-seats?limit=` — the scheduler's entry point for the seat sync (SBP
 * S4; Decision #618 (4)): each seat-priced plan Stripe bills gets its seat quantity set to the seats its
 * subject holds past the included ones, prorated, and the count recorded. Scheduled as
 * `finance-subscription-seats` every 5 minutes (`00005060`). Authenticated by the money crons' bearer
 * token (`FINANCE_CRON_SECRET`); anything else is a 404. Safe to call as often as the scheduler likes: a
 * subscription already in step is left alone.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!PaymentBackendService.isCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const limit = Math.min(
			Math.max(Number(ctx.url.searchParams.get("limit") ?? "50") || 50, 1),
			200,
		);
		return serviceResponse(await syncSubscriptionSeats(limit));
	},
});
