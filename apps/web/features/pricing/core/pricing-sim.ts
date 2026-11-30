import { z } from "zod";
import type { PricingHolder } from "./pricing-view.ts";

/**
 * The development-only `pricingViewer` simulation (root CLAUDE.md §5; SBP S6).
 *
 * `/pricing` decides on the SERVER which plan reads "Your plan" and which plane opens first, so the Dev
 * Context Switcher cannot reach it through the `data-dev-*` seam the islands read. It writes this
 * cookie instead — the channel `pj.dev.discovery` and `pj.dev.landing` use — and the route reads it
 * only under `IS_DEV`. It stands in for the plan the viewer holds and nothing else: it never changes a
 * price, a plan or what anyone is charged.
 *
 * Pure, and free of `IS_DEV` / `import.meta.env`, so it loads under `deno test`.
 */

// #region Contract
/** The cookie the Dev Context Switcher writes and `/pricing` reads in development. */
export const PRICING_SIM_COOKIE = "pj.dev.pricing";

/**
 * Who `/pricing` treats the viewer as: `auto` (the real session), a `guest` (no plan marked, the
 * Individual plane first), or a holder of one plan.
 */
export const PricingViewerSim = z.enum([
	"auto",
	"guest",
	"individual_free",
	"individual_pro",
	"team_free",
	"team_pro",
	"agency",
]);
export type PricingViewerSim = z.infer<typeof PricingViewerSim>;

/** The plan each simulated holder holds, and the plane it is shown on. */
const SIMULATED_HOLDERS: Readonly<
	Record<Exclude<PricingViewerSim, "auto" | "guest">, PricingHolder>
> = {
	individual_free: { planCode: "individual_free", plane: "individual" },
	individual_pro: { planCode: "individual_pro", plane: "individual" },
	team_free: { planCode: "team_free", plane: "team" },
	team_pro: { planCode: "team_pro", plane: "team" },
	agency: { planCode: "team_agency", plane: "team" },
};
// #endregion

// #region Codec
/** The cookie value for a position, or `null` for `auto` (the cookie is then removed, not written). */
export function encodePricingSim(viewer: PricingViewerSim): string | null {
	return viewer === "auto" ? null : viewer;
}

/** Read a cookie value back; anything unrecognised is `auto`, never trusted. */
export function parsePricingSim(raw: string | null | undefined): PricingViewerSim {
	const parsed = PricingViewerSim.safeParse(raw ?? "auto");
	return parsed.success ? parsed.data : "auto";
}

/**
 * The holder `/pricing` renders for, given the real one and a simulated position: `auto` keeps the
 * real holder, `guest` has none, any other position stands in for its plan.
 */
export function simulatedHolder(
	viewer: PricingViewerSim,
	real: PricingHolder | null,
): PricingHolder | null {
	if (viewer === "auto") return real;
	if (viewer === "guest") return null;
	return SIMULATED_HOLDERS[viewer];
}
// #endregion

// #region planCheckout
/**
 * The development-only `planCheckout` simulation (SBP S4): the line `/pricing` shows after Stripe sends
 * a buyer back — paid, cancelled — or about a failed renewal, without going through Stripe. Its own
 * cookie, read by the route only under `IS_DEV`; it changes the notice and nothing else.
 */
export const PLAN_CHECKOUT_SIM_COOKIE = "pj.dev.plan-checkout";

/** `auto` (the real return and the real plan's state), or one notice forced. */
export const PlanCheckoutSim = z.enum(["auto", "success", "cancelled", "payment_failed"]);
export type PlanCheckoutSim = z.infer<typeof PlanCheckoutSim>;

/** The cookie value for a position, or `null` for `auto` (the cookie is then removed). */
export function encodePlanCheckoutSim(sim: PlanCheckoutSim): string | null {
	return sim === "auto" ? null : sim;
}

/** Read a cookie value back; anything unrecognised is `auto`. */
export function parsePlanCheckoutSim(raw: string | null | undefined): PlanCheckoutSim {
	const parsed = PlanCheckoutSim.safeParse(raw ?? "auto");
	return parsed.success ? parsed.data : "auto";
}
// #endregion
