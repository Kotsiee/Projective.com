import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { uuid } from "@projective/types/finance";
import { readJson, toPaymentsResponse } from "@features/payments/core/respond.ts";
import { StripeReconciliationService } from "@server/services/finance/StripeReconciliationService.ts";

/** The one answer anyone but a platform operator gets: the route does not exist for them. */
const NOT_FOUND = () => Response.json({ ok: false, message: "No such item." }, { status: 404 });

/**
 * `POST /api/finance/reconciliation/items/[id]/resolve` — an operator resolves one line of the Stripe
 * reconciliation with a note (FBP MR5; Decision #460). Body `{ note }`. Thin: the door
 * (`finance.resolve_stripe_reconciliation_item`) refuses anyone but `security.is_admin()`, and the
 * service answers that, like an unknown item, with a 404; so does a caller with no session. It writes
 * the note, who and when, and moves no money.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const id = uuid.safeParse(ctx.params.id);
		const actor = readActor(ctx);
		if (!id.success || !actor.accessToken) return NOT_FOUND();
		const result = await StripeReconciliationService.resolveItem(
			actor,
			id.data,
			await readJson(ctx.req),
		);
		if (result.status === 401 || result.status === 403) return NOT_FOUND();
		return toPaymentsResponse(result);
	},
});
