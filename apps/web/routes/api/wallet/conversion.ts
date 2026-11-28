import { define } from "@web/utils/state.ts";
import { asAuthenticatedContext } from "@projective/types/auth";
import { ConversionPreviewQuerySchema } from "@projective/types/finance";
import { readActor } from "@web/utils/api-session.ts";
import { refuseIfRestricted } from "@web/utils/age-gate.ts";
import { invalidFields } from "@web/utils/service-response.ts";
import { toWalletResponse } from "@features/wallet/core/respond.ts";
import { walletQueryFrom } from "@features/wallet/core/wallet-model.ts";
import { WalletBackendService } from "@server/services/finance/WalletBackendService.ts";

/**
 * `GET /api/wallet/conversion?scope=&id=&currency=&toCurrency=&amountMinor=` — thin route (FBP DB18): what
 * converting part of a wallet into the account's own wallet in another currency would give now (the
 * rate and its date, the margin, the amount received), priced as the signed-in caller by
 * {@link WalletBackendService.previewConversion}. It parses and validates only; it moves nothing.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to use your wallet." }, { status: 401 });
		}
		const restricted = refuseIfRestricted(ctx.req, ctx.state.userContext);
		if (restricted) return restricted;
		const params = ctx.url.searchParams;
		const parsed = ConversionPreviewQuerySchema.safeParse({
			scope: params.get("scope"),
			id: params.get("id") ?? "",
			currency: params.get("currency"),
			toCurrency: params.get("toCurrency"),
			amountMinor: params.get("amountMinor"),
		});
		if (!parsed.success) return invalidFields(parsed.error.issues);
		const query = walletQueryFrom(params, asAuthenticatedContext(ctx.state.userContext));
		return toWalletResponse(
			await WalletBackendService.previewConversion(parsed.data, query, actor),
		);
	},
});
