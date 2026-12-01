import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { apiSellerActor } from "@features/catalogue/core/seller-scope.ts";
import { CounterNoticeInputSchema } from "@projective/types/ops";
import { invalid, signedOut, toCatalogueResponse } from "@features/catalogue/core/respond.ts";
import { CatalogueBackendService } from "@server/services/catalogue/CatalogueBackendService.ts";

/**
 * `POST /api/catalogue/counter-notice` `{ id, counter }` — thin route: someone who manages a listing
 * that an operator took down on a copyright claim answers it, once (MARKETPLACE SC8, Decision #496).
 * Auth guard, Zod, then {@link CatalogueBackendService.counterNotice}: 200 recorded · 403 not a manager
 * · 404 no such listing · 409 not held, already answered or already decided · 422 a field.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = await apiSellerActor(ctx.url, readActor(ctx));
		if (actor instanceof Response) return actor;
		if (!actor.userId) return signedOut();
		const parsed = CounterNoticeInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalid(parsed.error);
		return toCatalogueResponse(
			await CatalogueBackendService.counterNotice(parsed.data.id, parsed.data.counter, actor),
		);
	},
});
