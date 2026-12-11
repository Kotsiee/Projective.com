import {
	BillingInterval,
	type CurrentPlan,
	HELD_PLAN_STATES,
	holdsPlan,
	type PlanHolder,
	planHolderFor,
	type PlanOffer,
	PlanTier,
	subscriptionGraceDaysFrom,
	SubscriptionState,
} from "@projective/types/finance";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getUserClient, isFinanceBackendLive } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { cachedReference, platformParams } from "../reference-data.ts";

/**
 * PlanBackendService — the plan a holder holds: the person's own for Settings → Billing's
 * subscription placeholder, or the acting team's, business's or enterprise's for `/pricing`'s "Your
 * plan" (SBP S3). It answers the plan held (or the holder's audience's free default when no
 * subscription row exists), its state and renewal date, and the audience's public plans for the
 * comparison.
 *
 * Read-only by design: there is no plan checkout yet, so nothing here changes a subscription. The
 * reads run on the caller's token under `finance.plans` "Read public plans",
 * `finance.subscriptions` "View own subscriptions" and `security.platform_params` "Read platform
 * params". The public plans and the grace param are held for an hour (`reference-data.ts`); the
 * subscription is read every time.
 *
 * Which subscription is held is `finance.fn_active_plan`'s rule, applied here by its TS twin
 * (`HELD_PLAN_STATES` + `holdsPlan`, Decision #252 (m)): trialing and active inside their period,
 * past_due for `subscription_grace_days` after it; paused and later states fall back to the free
 * default.
 */

// #region Rows
interface PlanRow {
	id: string;
	code: string;
	label: string;
	tier: string;
	price_cents: number | null;
	currency: string;
	billing_interval: string;
	is_custom_priced: boolean;
	is_default: boolean;
	pricing_note: string | null;
}

interface SubscriptionRow {
	plan_id: string | null;
	state: string;
	current_period_end: string | null;
	cancel_at_period_end: boolean;
}

const PLAN_COLUMNS =
	"id, code, label, tier, price_cents, currency, billing_interval, is_custom_priced, is_default, pricing_note";

/** One plan row → the comparison's shape, or `null` when a column is outside the SSOT. */
export function toPlanOffer(row: PlanRow): PlanOffer | null {
	const tier = PlanTier.safeParse(row.tier);
	const interval = BillingInterval.safeParse(row.billing_interval);
	if (!tier.success || !interval.success) return null;
	return {
		code: row.code,
		label: row.label,
		tier: tier.data,
		priceCents: row.price_cents,
		currency: row.currency.trim().toUpperCase(),
		billingInterval: interval.data,
		isCustomPriced: row.is_custom_priced,
		pricingNote: row.pricing_note,
	};
}
// #endregion

export class PlanBackendService {
	/**
	 * The plan `holder` holds, its state and the plans of its audience it compares with. The holder
	 * defaults to the caller in person (Settings → Billing); `/pricing` passes the acting subject. RLS
	 * decides what is visible: `finance.subscriptions` "View own subscriptions" shows a team's,
	 * business's or enterprise's rows to its members only, so a holder the caller does not belong to
	 * reads as its free default.
	 */
	static async current(
		actor: ReadActor,
		holder: PlanHolder | null = planHolderFor({ ...actor, contextType: "personal" }),
	): Promise<ServiceResult<{ plan: CurrentPlan | null }>> {
		if (!actor.userId) return fail(401, { message: "Sign in to see your plan." });
		if (!holder) return ok({ plan: null });
		if (!isFinanceBackendLive() || !canReadLive(actor)) return ok({ plan: null });
		try {
			const token = actor.accessToken;
			const [rows, subs, params] = await Promise.all([
				// The audience's public plans are reference data, the same for every signed-in viewer under
				// "Read public plans" once filtered to `is_public` (`reference-data.ts`).
				cachedReference(token, ["finance", "plans", "public", holder.audience], async (ref) => {
					const { data, error } = await ref.schema("finance").from("plans")
						.select(PLAN_COLUMNS)
						.eq("audience", holder.audience)
						.eq("is_public", true)
						.order("sort_order");
					if (error) throw new Error(error.message);
					return (data ?? []) as PlanRow[];
				}),
				getUserClient(token).schema("finance").from("subscriptions")
					.select("plan_id, state, current_period_end, cancel_at_period_end")
					.in("subject_type", [...holder.subjectTypes])
					.eq("subject_id", holder.subjectId)
					.in("state", [...HELD_PLAN_STATES])
					.order("started_at", { ascending: false })
					.limit(1),
				platformParams(token, ["subscription_grace_days"]),
			]);
			if (subs.error) throw new Error(subs.error.message);

			const graceDays = subscriptionGraceDaysFrom(params.subscription_grace_days);
			const latest = ((subs.data ?? []) as SubscriptionRow[])[0] ?? null;
			const held = latest &&
					holdsPlan(
						{ state: latest.state, currentPeriodEnd: latest.current_period_end },
						new Date(),
						graceDays,
					)
				? latest
				: null;
			const heldRow = held ? rows.find((row) => row.id === held.plan_id) : undefined;
			const currentRow = heldRow ?? rows.find((row) => row.is_default) ?? rows[0];
			const current = currentRow ? toPlanOffer(currentRow) : null;
			if (!current) return ok({ plan: null });

			const state = held ? SubscriptionState.safeParse(held.state) : null;
			return ok({
				plan: {
					current,
					state: state?.success ? state.data : null,
					renewsAt: heldRow ? held?.current_period_end ?? null : null,
					cancelAtPeriodEnd: heldRow ? held?.cancel_at_period_end ?? false : false,
					offers: rows.map(toPlanOffer).filter((offer): offer is PlanOffer => offer !== null),
				},
			});
		} catch (error) {
			return fail(503, {
				message: "Your plan couldn't be read just now.",
				details: { reason: error instanceof Error ? error.message : String(error) },
			});
		}
	}
}
