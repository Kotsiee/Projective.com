import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { PromotionPreferenceInputSchema } from "@projective/types/explore";
import { PromotionsBackendService } from "@server/services/promotions/PromotionsBackendService.ts";

/**
 * `/api/user/promotions` — whether the acting person's own activity may choose the promoted listings on their
 * Explore home (Settings → Privacy, Decision #770).
 *
 *   GET   → `{ offered, personalised }`; `offered` is false while nobody's activity is used at all.
 *   PATCH `{ personalised }` → save the choice, which applies from their next page.
 *
 * Thin by contract: the person is the SESSION's (never the body's); {@link PromotionsBackendService} does the
 * rest and answers a guest with a 401.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const result = await PromotionsBackendService.preference(readActor(ctx));
		return Response.json(
			{ ok: result.ok, message: result.message, ...(result.data ?? {}) },
			{ status: result.status, headers: { "cache-control": "private, no-store" } },
		);
	},

	async PATCH(ctx) {
		const parsed = PromotionPreferenceInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) {
			return Response.json({ ok: false, message: "Choose on or off." }, { status: 422 });
		}
		const result = await PromotionsBackendService.savePreference(parsed.data, readActor(ctx));
		return Response.json(
			{ ok: result.ok, message: result.message, ...(result.data ?? {}) },
			{ status: result.status },
		);
	},
});
