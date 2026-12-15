import {
	parsePublicPlanCatalogue,
	planeOf,
	planHolderFor,
	type PricingCatalogue,
	pricingCatalogueFor,
	type PricingCurrent,
	type PricingPlane,
	toPricingCatalogue,
} from "@projective/types/finance";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getAnonClient, getUserClient, mocksForcedResult } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { PlanBackendService } from "./PlanBackendService.ts";
import { SubscriptionBackendService } from "./SubscriptionBackendService.ts";

/**
 * PricingBackendService — the plan catalogue shaped for display, and the plan the caller's acting
 * subject holds (SBP S3; audits/subscriptions.md L13, §4.2, §4.3). `GET /api/finance/plans` is its route
 * and `/pricing` (SBP S6) its page.
 *
 * The catalogue is `finance.get_public_plan_catalogue()` (`00001220`), the one door a guest has to the
 * plans: anon holds no SELECT on `finance.plans`. A guest's read runs on the anon client, a signed-in
 * caller's on their own token. The answer names no subject, so it is the same for everyone and one
 * copy is kept per isolate for {@link CATALOGUE_TTL_MS}: the catalogue changes only on a deploy.
 *
 * Always live, unlike the money services: a price list moves no money, and `/pricing` must read the
 * same in an environment that keeps testers off the money rails (`FINANCE_BACKEND_LIVE=false`). Only
 * `USE_MOCKS`, which means no database, refuses it, as a 503.
 *
 * Prices leave here in GBP minor units, exactly as stored: a page converts them through `MoneyView`
 * from that origin (§4.3).
 */

// #region Catalogue cache
/** How long one isolate keeps the catalogue: 5 minutes, the route's public `max-age`. */
export const CATALOGUE_TTL_MS = 5 * 60_000;

let cachedCatalogue: { catalogue: PricingCatalogue; expiresAt: number } | null = null;
let catalogueInFlight: Promise<PricingCatalogue | null> | null = null;

/** One read of the RPC, shaped; `null` when its payload is outside the SSOT. */
async function readCatalogue(viewer: ReadActor | null): Promise<PricingCatalogue | null> {
	const client = viewer && canReadLive(viewer)
		? getUserClient(viewer.accessToken)
		: getAnonClient();
	const { data, error } = await client.schema("finance").rpc("get_public_plan_catalogue");
	if (error) throw new Error(error.message);
	const catalogue = parsePublicPlanCatalogue(data);
	return catalogue ? toPricingCatalogue(catalogue) : null;
}
// #endregion

const UNAVAILABLE = "The plans couldn't be read just now.";

export class PricingBackendService {
	/**
	 * Every public plan as planes → audiences → plans, narrowed to `plane` when one is given. A guest
	 * (`null`, or an actor with no session) reads through the anon client. Concurrent misses share one
	 * read.
	 */
	static async catalogue(
		viewer: ReadActor | null,
		options: { plane?: PricingPlane } = {},
	): Promise<ServiceResult<PricingCatalogue>> {
		if (cachedCatalogue && cachedCatalogue.expiresAt > Date.now()) {
			return ok(pricingCatalogueFor(cachedCatalogue.catalogue, options.plane));
		}
		try {
			catalogueInFlight ??= readCatalogue(viewer).finally(() => {
				catalogueInFlight = null;
			});
			const catalogue = await catalogueInFlight;
			if (!catalogue) {
				return fail(503, { message: UNAVAILABLE, details: { reason: "catalogue_outside_ssot" } });
			}
			cachedCatalogue = { catalogue, expiresAt: Date.now() + CATALOGUE_TTL_MS };
			return ok(pricingCatalogueFor(catalogue, options.plane));
		} catch (error) {
			const forced = mocksForcedResult(error);
			if (forced) return forced;
			console.error("[pricing:catalogue]", error instanceof Error ? error.message : error);
			return fail(503, { message: UNAVAILABLE, details: { reason: "catalogue_read_failed" } });
		}
	}

	/**
	 * The plan the caller's ACTING subject holds: their own in a personal context, else the team's,
	 * business's or enterprise's they act as. Delegates to {@link PlanBackendService.current} for that
	 * holder, and answers whether the caller may buy or manage it
	 * ({@link SubscriptionBackendService.mayBill}). `current: null` when it cannot be read (no live
	 * finance backend, an entity context with no entity), so a page shows the catalogue without a
	 * "Your plan" mark rather than failing.
	 */
	static async current(
		viewer: ReadActor,
	): Promise<ServiceResult<{ current: PricingCurrent | null }>> {
		if (!viewer.userId) return fail(401, { message: "Sign in to see your plan." });
		const holder = planHolderFor(viewer);
		if (!holder) return ok({ current: null });
		const subject = viewer.contextType === "personal" || !viewer.contextId
			? { type: "personal" as const }
			: { type: holder.audience as "team" | "business" | "enterprise", id: viewer.contextId };
		const [result, canManage] = await Promise.all([
			PlanBackendService.current(viewer, holder),
			SubscriptionBackendService.mayBill(viewer, subject),
		]);
		if (!result.ok) {
			return fail(result.status, { message: result.message, details: result.details });
		}
		const plan = result.data?.plan ?? null;
		if (!plan) return ok({ current: null });
		return ok({
			current: {
				audience: holder.audience,
				plane: planeOf(holder.audience),
				planCode: plan.current.code,
				state: plan.state,
				renewsAt: plan.renewsAt,
				cancelAtPeriodEnd: plan.cancelAtPeriodEnd,
				canManage,
			},
		});
	}
}
