import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { CardRefundInputSchema, uuid } from "@projective/types/finance";
import { invalidBody, readJson, toPaymentsResponse } from "@features/payments/core/respond.ts";
import { CardRefundService } from "@server/services/finance/CardRefundService.ts";
import type { ServiceResult } from "@server/services/ServiceResult.ts";

/** The one answer anyone but a platform operator gets: the route does not exist for them. */
const NOT_FOUND = () =>
	Response.json({ ok: false, message: "That payment wasn't found." }, { status: 404 });

/** A caller with no session, or one the door refused, never learns the route exists (#212). */
function respond<T>(result: ServiceResult<T>): Response {
	const reauth = result.details?.code === "reauth_required";
	if (result.status === 401 || (result.status === 403 && !reauth)) return NOT_FOUND();
	return toPaymentsResponse(result);
}

/**
 * `/api/finance/payments/[id]/refund` — an operator's card refund (FBP MR3; Decision #464). `GET` is
 * where the payment's refund stands (`[id]` is the payment's id or its PaymentIntent `pi_…`); `POST`
 * `{ amountMinor, reason, idempotencyKey }` asks for one (`[id]` is the payment's id). Thin: every
 * door refuses anyone but `security.is_admin()`, and the service answers that, like an unknown
 * payment, with a 404; so does a caller with no session.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const ref = ctx.params.id ?? "";
		if (!uuid.safeParse(ref).success && !/^pi_[A-Za-z0-9_]{1,250}$/.test(ref)) return NOT_FOUND();
		return respond(await CardRefundService.quote(ref, readActor(ctx)));
	},
	async POST(ctx) {
		const id = uuid.safeParse(ctx.params.id);
		const actor = readActor(ctx);
		if (!id.success || !actor.accessToken) return NOT_FOUND();
		const parsed = CardRefundInputSchema.safeParse(await readJson(ctx.req));
		if (!parsed.success) return invalidBody(parsed.error);
		return respond(await CardRefundService.refund(id.data, parsed.data, actor));
	},
});
