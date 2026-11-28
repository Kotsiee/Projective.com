import { define } from "@web/utils/state.ts";
import { toPaymentsResponse } from "@features/payments/core/respond.ts";
import { StripeReconciliationService } from "@server/services/finance/StripeReconciliationService.ts";

/** An ISO-8601 instant, or nothing. */
function instant(value: string | null): string | undefined | null {
	if (value === null || value === "") return undefined;
	const ms = Date.parse(value);
	return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * `POST /api/finance/cron/stripe-reconcile` — the scheduler's entry point for the external
 * reconciliation (FBP MR5; Decision #460): the platform's Stripe balance and every balance transaction
 * since the last run, matched line by line and in total against the ledger, through
 * {@link StripeReconciliationService.reconcile}. Registered as the job `finance-stripe-reconcile`.
 *
 * Authenticated by a bearer token (`FINANCE_CRON_SECRET`, ≥ 32 characters), compared in constant time.
 * Anything else (a missing or wrong token, or no secret configured) is a 404, like every finance cron.
 * `?window_start=&window_end=` (ISO-8601) re-runs a window that was recorded, which replays it and adds
 * nothing; with neither, the next window runs. Read-only towards Stripe and towards money.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!StripeReconciliationService.isCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const windowStart = instant(ctx.url.searchParams.get("window_start"));
		const windowEnd = instant(ctx.url.searchParams.get("window_end"));
		if (
			windowStart === null || windowEnd === null ||
			(windowStart === undefined) !== (windowEnd === undefined)
		) {
			return Response.json(
				{
					ok: false,
					message: "Give both window_start and window_end as ISO-8601 instants, or neither.",
				},
				{ status: 422 },
			);
		}
		return toPaymentsResponse(
			await StripeReconciliationService.reconcile({ windowStart, windowEnd }),
		);
	},
});
