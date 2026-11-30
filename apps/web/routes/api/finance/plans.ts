import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import { parsePricingQuery, type PricingResponse } from "@projective/types/finance";
import { PricingBackendService } from "@server/services/finance/PricingBackendService.ts";

/**
 * `GET · HEAD /api/finance/plans?plane=` — the public plan catalogue shaped for display, and, for a
 * signed-in caller, the plan their acting subject holds (SBP S3).
 *
 * Thin by contract: read the optional `plane` (an unknown value is ignored, never a 400 — a marketing
 * URL is never refused) and the session, and delegate to the fat {@link PricingBackendService}. A
 * guest's answer names nobody, so it is publicly cacheable for the service's own window (5 minutes); a
 * signed-in caller's carries `current` and is private. `Vary: Cookie` keeps a shared cache from handing
 * the guest copy to a signed-in caller.
 */
async function plans(
	ctx: Parameters<typeof readActor>[0],
	method: "GET" | "HEAD",
): Promise<Response> {
	const { plane } = parsePricingQuery(new URL(ctx.req.url).searchParams);
	const viewer = readActor(ctx);
	const signedIn = viewer.userId.length > 0;
	const [catalogue, current] = await Promise.all([
		PricingBackendService.catalogue(signedIn ? viewer : null, { plane }),
		signedIn ? PricingBackendService.current(viewer) : Promise.resolve(null),
	]);
	if (!catalogue.ok || !catalogue.data) return serviceResponse(catalogue);

	const body: PricingResponse = {
		ok: true,
		catalogue: catalogue.data,
		...(current ? { current: current.ok ? current.data?.current ?? null : null } : {}),
	};
	return new Response(method === "HEAD" ? null : JSON.stringify(body), {
		status: 200,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": signedIn ? "private, no-store" : "public, max-age=300",
			vary: "Cookie",
		},
	});
}

export const handler = define.handlers({
	GET(ctx) {
		return plans(ctx, "GET");
	},
	HEAD(ctx) {
		return plans(ctx, "HEAD");
	},
});
