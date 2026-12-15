import { z } from "zod";
import { minorUnitsNonNeg, timestamp } from "./common.ts";
import type { EntitlementKey } from "./entitlements.ts";
import type { PublicPlan, PublicPlanCatalogue, PublicPlanEntitlement } from "./plan-catalogue.ts";
import { PlanAudience, PlanCode, PlanTier, SubscriptionState } from "./plans.ts";

/**
 * The plan catalogue shaped for display — what `GET /api/finance/plans` answers and `/pricing`
 * (SBP S6) draws: planes → audiences → plans, each plan with its prices as GBP figures and its
 * entitlements described in words (SBP S3; audits/subscriptions.md L13, §4.2, §4.3).
 *
 * Built from the public catalogue (`plan-catalogue.ts`, `finance.get_public_plan_catalogue()`) by one
 * pure mapper, {@link toPricingCatalogue}, so the service, a test and a client preview all shape it the
 * same way. Prices stay GBP minor units here: a page converts them through `MoneyView` from that
 * origin and never from another conversion (§4.3).
 *
 * Nothing here can monetise execution capacity or Standing: a Standing-scaled entitlement is
 * described relative to the Standing the subject earned ("2× your Standing base"), never as a number
 * a plan could be said to sell (finance-model.md §16.1).
 */

// #region Planes
/**
 * The three planes `/pricing` switches between (Decision #252 (e), (k)): Individual · Team / Agency ·
 * Business / Enterprise. A plane groups one or more plan audiences.
 */
export const PricingPlane = z.enum(["individual", "team", "business"]);
export type PricingPlane = z.infer<typeof PricingPlane>;

/** Which audiences each plane shows, in display order. */
export const PRICING_PLANE_AUDIENCES: Readonly<Record<PricingPlane, readonly PlanAudience[]>> = {
	individual: ["individual"],
	team: ["team"],
	business: ["business", "enterprise"],
};

/** The plane an audience is shown on. */
export function planeOf(audience: PlanAudience): PricingPlane {
	switch (audience) {
		case "individual":
			return "individual";
		case "team":
			return "team";
		default:
			return "business";
	}
}

/** The billing cycles `/pricing` offers. A `custom` plan is priced by contract and shows no figure. */
export const PricingCycle = z.enum(["monthly", "annual"]);
export type PricingCycle = z.infer<typeof PricingCycle>;
// #endregion

// #region Catalogue
/**
 * A price as `finance.plans` stores it: GBP minor units, never converted at rest or in transit. A
 * page renders it through `MoneyView` with this origin.
 */
export const MoneyFigureSchema = z.object({
	minor: minorUnitsNonNeg,
	currency: z.literal("GBP"),
});
export type MoneyFigure = z.infer<typeof MoneyFigureSchema>;

/** The prices a plan is offered at, by cycle. A cycle with no figure is not offered. */
export const PricingPricesSchema = z.object({
	monthly: MoneyFigureSchema.optional(),
	annual: MoneyFigureSchema.optional(),
});
export type PricingPrices = z.infer<typeof PricingPricesSchema>;

/**
 * One lever a plan grants, as the comparison matrix draws it (SBP S6): the row it belongs to and the
 * plan's grant in words. A lever the plan does not grant is absent, so the matrix marks it excluded.
 */
export const PricingLeverSchema = z.object({
	/** The row's name: "Seats", "Storage", "Proposals a week", "Co-op splits". Unique within a plan. */
	label: z.string().min(1).max(80),
	/**
	 * What the plan grants: "3", "10 included", "Unlimited", "500 GiB", "2× your Standing base",
	 * "150 + your Standing bonus". `null` for a flag, which is simply included.
	 */
	value: z.string().min(1).max(80).nullable(),
});
export type PricingLever = z.infer<typeof PricingLeverSchema>;

/**
 * One of a plan's headline figures (Decision #674): the figure in the display register, what it
 * counts, and the qualifier that keeps it true. `{ figure: "150", label: "proposals a week", note: "+
 * your Standing bonus" }`. Drawn from the same entitlement rows as the highlights, by
 * {@link describeStats}, never typed as copy.
 */
export const PricingStatSchema = z.object({
	/** The entitlement it reads, so a page can line a plan's figure up with another plan's. */
	key: z.string().min(1).max(60),
	/** The figure: "15", "Unlimited", "2×", "500 GiB". */
	figure: z.string().min(1).max(40),
	/** What it counts: "live public projects", "proposals a week", "storage". */
	label: z.string().min(1).max(80),
	/** What keeps the figure true, or `null`: "included", "+ your Standing bonus". */
	note: z.string().min(1).max(80).nullable(),
});
export type PricingStat = z.infer<typeof PricingStatSchema>;

/** One plan as `/pricing` draws it. */
export const PricingPlanSchema = z.object({
	/** The catalogue's code: a string, so a plan the RPC adds is shown before `PlanCode` learns it. */
	code: z.string().min(1).max(60),
	label: z.string().min(1).max(80),
	tier: PlanTier,
	prices: PricingPricesSchema,
	/** Priced by contract: no figure is shown, only "Talk to us". */
	customPriced: z.boolean(),
	/**
	 * The seats the price includes, on a seat-priced plan (a manager is a seat on a business plan).
	 * Absent on a plan that is not seat-priced, which keeps its seat cap instead.
	 */
	includedSeats: z.number().int().min(0).optional(),
	/** The monthly price of each seat past {@link includedSeats}; present exactly when it is. */
	perSeat: MoneyFigureSchema.optional(),
	/** The plan's entitlements in words, from {@link describeEntitlements}. */
	highlights: z.array(z.string().min(1).max(120)),
	/** The same entitlements as comparison rows, from {@link describeLevers}, in the same order. */
	levers: z.array(PricingLeverSchema),
	/** Up to three headline figures, from {@link describeStats}. */
	stats: z.array(PricingStatSchema).max(3),
	/** The highlights the {@link stats} do not already say, in the same order. */
	perks: z.array(z.string().min(1).max(120)),
});
export type PricingPlan = z.infer<typeof PricingPlanSchema>;

/** The public plans of one audience, `sort_order` first. */
export const PricingAudienceSchema = z.object({
	audience: PlanAudience,
	plans: z.array(PricingPlanSchema),
});
export type PricingAudience = z.infer<typeof PricingAudienceSchema>;

/** One plane of the catalogue and its audiences. */
export const PricingPlaneSchema = z.object({
	plane: PricingPlane,
	audiences: z.array(PricingAudienceSchema),
});
export type PricingPlaneGroup = z.infer<typeof PricingPlaneSchema>;

/** The whole display catalogue: the planes in switcher order. */
export const PricingCatalogueSchema = z.object({
	planes: z.array(PricingPlaneSchema),
});
export type PricingCatalogue = z.infer<typeof PricingCatalogueSchema>;

/**
 * The plan the signed-in caller's ACTING subject holds (the personal account, or the team, business
 * or enterprise being acted as): the plan `/pricing` marks "Your plan".
 */
export const PricingCurrentSchema = z.object({
	audience: PlanAudience,
	plane: PricingPlane,
	planCode: z.string().min(1).max(60),
	/** `null` = holding the audience's free default, with no subscription behind it. */
	state: SubscriptionState.nullable(),
	renewsAt: timestamp.nullable(),
	cancelAtPeriodEnd: z.boolean(),
	/**
	 * Whether the viewer may buy or manage this holder's plan (SBP S4): always for their own account;
	 * on a team or business, its owner or an admin holding `manage_billing` (Decisions #230 (d),
	 * #618 (5)); on an enterprise, its owner.
	 */
	canManage: z.boolean(),
});
export type PricingCurrent = z.infer<typeof PricingCurrentSchema>;

/**
 * `GET /api/finance/plans`. A guest's answer carries no `current`; a signed-in caller's carries it,
 * `null` when the plan could not be read.
 */
export const PricingResponseSchema = z.object({
	ok: z.literal(true),
	catalogue: PricingCatalogueSchema,
	current: PricingCurrentSchema.nullable().optional(),
});
export type PricingResponse = z.infer<typeof PricingResponseSchema>;
// #endregion

// #region Entitlements in words
/** How one entitlement key reads as a highlight. */
type EntitlementWording =
	| { kind: "count"; one: string; many: string }
	| { kind: "storage" }
	| { kind: "retention" }
	| { kind: "flag"; label: string }
	| { kind: "hidden"; why: string };

/**
 * Every entitlement key's wording, in the order highlights are listed (the finance-model.md §16.1
 * matrix order). A key the enum gains reads as hidden until it is worded here, and
 * `pricing.test.ts` fails until it is: the vocabulary and this table change in the same commit.
 */
const ENTITLEMENT_WORDING: Readonly<Partial<Record<EntitlementKey, EntitlementWording>>> = {
	team_seats: { kind: "count", one: "seat", many: "seats" },
	enterprise_seats: { kind: "count", one: "seat", many: "seats" },
	business_managers: { kind: "count", one: "manager", many: "managers" },
	enterprise_businesses: { kind: "count", one: "business", many: "businesses" },
	departments: { kind: "count", one: "department", many: "departments" },
	private_drafts: { kind: "count", one: "private draft", many: "private drafts" },
	active_public_projects: {
		kind: "count",
		one: "live public project",
		many: "live public projects",
	},
	team_public_projects: { kind: "count", one: "live public project", many: "live public projects" },
	business_public_projects: {
		kind: "count",
		one: "live public project",
		many: "live public projects",
	},
	published_listings: { kind: "count", one: "published listing", many: "published listings" },
	weekly_proposals: { kind: "count", one: "proposal a week", many: "proposals a week" },
	proposal_buffer_per_10h: {
		kind: "count",
		one: "proposal every 10 hours",
		many: "proposals every 10 hours",
	},
	teams_owned: { kind: "count", one: "team owned", many: "teams owned" },
	businesses_owned: { kind: "count", one: "business owned", many: "businesses owned" },
	teams_joined: { kind: "count", one: "team joined", many: "teams joined" },
	businesses_joined: { kind: "count", one: "business joined", many: "businesses joined" },
	storage_megabytes: { kind: "storage" },
	split_template_co_op: { kind: "flag", label: "Co-op splits" },
	split_template_finders_fee: { kind: "flag", label: "Finder's fee splits" },
	split_template_benevolent_dictator: { kind: "flag", label: "Benevolent dictator splits" },
	pooled_wallet_full: { kind: "flag", label: "Full pooled wallet with spending caps" },
	intervaled_invoicing: { kind: "flag", label: "Monthly invoicing" },
	promoted_placement: { kind: "flag", label: "Promoted placement" },
	advanced_analytics: { kind: "flag", label: "Advanced analytics" },
	audit_log_retention_days: { kind: "retention" },
	custom_treasury_export: { kind: "flag", label: "Custom treasury export" },
	discovery_boost: {
		kind: "hidden",
		why: "Retired: organic ranking is never for sale (Decision #454).",
	},
	sso_enabled: { kind: "hidden", why: "SSO is Planned and hidden (#336, #252 ruling S7)." },
	negotiated_platform_fee: {
		kind: "hidden",
		why: "A negotiated rate is a contract term, never a plan perk or a /pricing claim (#252 (l)).",
	},
	instant_payouts_included: {
		kind: "hidden",
		why: "Instant payout pricing is still TBD platform-wide (Decision #55).",
	},
	api_access: { kind: "hidden", why: "Not a finance-model.md §16.1 lever: nothing offers it yet." },
	dedicated_support: {
		kind: "hidden",
		why: "Not a finance-model.md §16.1 lever: nothing offers it yet.",
	},
};

/** The order highlights are listed in: the wording table's own order, one entry per worded key. */
export const HIGHLIGHT_ORDER: readonly EntitlementKey[] = Object.keys(
	ENTITLEMENT_WORDING,
) as EntitlementKey[];

/** `2048000` → `"2,048,000"`: whole numbers grouped in threes, the en-GB way. */
function groupDigits(value: number): string {
	return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** A basis-point multiplier as a factor: `20000` → `"2"`, `15000` → `"1.5"`. */
function factorOf(multiplierBp: number): string {
	const whole = Math.floor(multiplierBp / 10000);
	const rest = multiplierBp % 10000;
	if (rest === 0) return String(whole);
	return `${whole}.${String(rest).padStart(4, "0").replace(/0+$/, "")}`;
}

/** One count entitlement in words, or `null` when it grants nothing to show. */
function describeCount(
	entitlement: PublicPlanEntitlement,
	wording: { one: string; many: string },
): string | null {
	if (entitlement.isUnlimited) return `Unlimited ${wording.many}`;
	if (entitlement.scaling === "standing_base") {
		if (entitlement.multiplierBp <= 0) return null;
		const factor = factorOf(entitlement.multiplierBp);
		const capitalised = wording.many.charAt(0).toUpperCase() + wording.many.slice(1);
		return factor === "1"
			? `${capitalised} at your Standing base`
			: `${capitalised} at ${factor}× your Standing base`;
	}
	const limit = entitlement.limitValue;
	if (limit === null || limit <= 0) return null;
	const counted = `${groupDigits(limit)} ${limit === 1 ? wording.one : wording.many}`;
	return entitlement.scaling === "standing_bonus" ? `${counted} + your Standing bonus` : counted;
}

/** A storage grant as an amount ("500 GiB", "Unlimited"; the column is MiB), or `null` for none. */
function storageAmount(entitlement: PublicPlanEntitlement): string | null {
	if (entitlement.isUnlimited) return "Unlimited";
	const mebibytes = entitlement.limitValue;
	if (mebibytes === null || mebibytes <= 0) return null;
	if (mebibytes % 1024 === 0) return `${groupDigits(mebibytes / 1024)} GiB`;
	return `${groupDigits(mebibytes)} MiB`;
}

/** Storage in GiB (the column is MiB, `storage_megabytes`), or `null` when it grants none. */
function describeStorage(entitlement: PublicPlanEntitlement): string | null {
	const amount = storageAmount(entitlement);
	if (amount === null) return null;
	return amount === "Unlimited" ? "Unlimited storage" : `${amount} storage`;
}

/** Audit-log retention, or `null` when it grants none. */
function describeRetention(entitlement: PublicPlanEntitlement): string | null {
	if (entitlement.isUnlimited) return "Audit log kept indefinitely";
	const days = entitlement.limitValue;
	if (days === null || days <= 0) return null;
	return `${groupDigits(days)}-day audit log`;
}

/**
 * The entitlement a seat-priced plan bills per seat, by audience: on a business plan a seat is a
 * manager (finance-model.md §16.1). An individual plan is never seat-priced.
 */
export const SEAT_ENTITLEMENT: Readonly<Partial<Record<PlanAudience, EntitlementKey>>> = {
	team: "team_seats",
	business: "business_managers",
	enterprise: "enterprise_seats",
};

/** The seats a seat-priced plan's price includes, and which entitlement counts them. */
export interface IncludedSeats {
	key: EntitlementKey;
	included: number;
}

/**
 * A plan's entitlements in words, in the §16.1 matrix order: "3 seats", "10 seats included", "150
 * proposals a week + your Standing bonus", "Published listings at 2× your Standing base", "500 GiB
 * storage", "Promoted placement".
 *
 * A seat-priced plan (`seats`) never caps its seat entitlement, but each seat past the included ones
 * is billed, so that entitlement reads "10 seats included", never "Unlimited seats"; the page adds
 * the per-seat price from `PricingPlan.perSeat` through `MoneyView`, since money is never copy here.
 *
 * The one place an entitlement becomes copy (SBP S3). What it leaves out:
 * - a limit of 0, or a missing one, and a flag that is off: the plan does not grant them;
 * - a Standing-scaled value as a number: it depends on the Standing the subject earned, so it reads
 *   relative to that ("2× your Standing base"), never as a figure a plan could be said to sell;
 * - the keys worded `hidden` above (retired, planned and hidden, or not a §16.1 lever), whatever the
 *   plan grants;
 * - a line another key already said (Enterprise grants both `active_public_projects` and
 *   `business_public_projects` unlimited: "Unlimited live public projects" reads once).
 */
export function describeEntitlements(
	entitlements: readonly PublicPlanEntitlement[],
	seats?: IncludedSeats,
): string[] {
	const byKey = new Map(
		entitlements.map((entitlement) => [entitlement.entitlementKey, entitlement]),
	);
	const highlights: string[] = [];
	for (const key of HIGHLIGHT_ORDER) {
		const entitlement = byKey.get(key);
		if (!entitlement) continue;
		const wording = ENTITLEMENT_WORDING[key];
		if (!wording) continue;
		let line: string | null = null;
		if (wording.kind === "flag") {
			line = entitlement.kind === "flag" && entitlement.flagValue ? wording.label : null;
		} else if (entitlement.kind !== "limit") {
			line = null;
		} else if (wording.kind === "count" && seats?.key === key && entitlement.isUnlimited) {
			line = `${groupDigits(seats.included)} ${
				seats.included === 1 ? wording.one : wording.many
			} included`;
		} else if (wording.kind === "count") {
			line = describeCount(entitlement, wording);
		} else if (wording.kind === "storage") {
			line = describeStorage(entitlement);
		} else if (wording.kind === "retention") {
			line = describeRetention(entitlement);
		}
		if (line && !highlights.includes(line)) highlights.push(line);
	}
	return highlights;
}

/** A word's first letter in capitals: `"seats"` → `"Seats"`. */
function capitalise(word: string): string {
	return word.charAt(0).toUpperCase() + word.slice(1);
}

/** One count entitlement as a matrix cell ("3", "Unlimited", "2× your Standing base"), or `null`. */
function countValue(entitlement: PublicPlanEntitlement): string | null {
	if (entitlement.isUnlimited) return "Unlimited";
	if (entitlement.scaling === "standing_base") {
		if (entitlement.multiplierBp <= 0) return null;
		const factor = factorOf(entitlement.multiplierBp);
		return factor === "1" ? "Your Standing base" : `${factor}× your Standing base`;
	}
	const limit = entitlement.limitValue;
	if (limit === null || limit <= 0) return null;
	return entitlement.scaling === "standing_bonus"
		? `${groupDigits(limit)} + your Standing bonus`
		: groupDigits(limit);
}

/**
 * A plan's entitlements as comparison rows (SBP S6): the same keys, order and omissions as
 * {@link describeEntitlements}, each split into the row it belongs to ("Seats", "Storage", "Co-op
 * splits") and the plan's grant ("10 included", "500 GiB", included). Two keys that name one row on a
 * plan (Enterprise's two live public project keys) read once, the first winning, as a highlight does.
 */
export function describeLevers(
	entitlements: readonly PublicPlanEntitlement[],
	seats?: IncludedSeats,
): PricingLever[] {
	const byKey = new Map(
		entitlements.map((entitlement) => [entitlement.entitlementKey, entitlement]),
	);
	const levers: PricingLever[] = [];
	for (const key of HIGHLIGHT_ORDER) {
		const entitlement = byKey.get(key);
		const wording = ENTITLEMENT_WORDING[key];
		if (!entitlement || !wording || wording.kind === "hidden") continue;
		let lever: PricingLever | null = null;
		if (wording.kind === "flag") {
			lever = entitlement.kind === "flag" && entitlement.flagValue
				? { label: wording.label, value: null }
				: null;
		} else if (entitlement.kind !== "limit") {
			lever = null;
		} else if (wording.kind === "count") {
			const value = seats?.key === key && entitlement.isUnlimited
				? `${groupDigits(seats.included)} included`
				: countValue(entitlement);
			lever = value ? { label: capitalise(wording.many), value } : null;
		} else if (wording.kind === "storage") {
			const amount = storageAmount(entitlement);
			lever = amount ? { label: "Storage", value: amount } : null;
		} else if (wording.kind === "retention") {
			const days = entitlement.limitValue;
			lever = entitlement.isUnlimited
				? { label: "Audit log", value: "Kept indefinitely" }
				: days !== null && days > 0
				? { label: "Audit log", value: `${groupDigits(days)} days` }
				: null;
		}
		if (lever && !levers.some((other) => other.label === lever.label)) levers.push(lever);
	}
	return levers;
}

/**
 * Where a plan's headline figures come from, by audience (Decision #674): three slots, each taking
 * the first key in it the plan grants. They are the levers a buyer of that audience compares first,
 * and none of them is a flag, so every figure is a number the plan's own row decides.
 */
const STAT_SLOTS: Readonly<Record<PlanAudience, readonly (readonly EntitlementKey[])[]>> = {
	individual: [["active_public_projects"], ["weekly_proposals"], ["published_listings"]],
	team: [["team_seats"], ["team_public_projects"], ["storage_megabytes"]],
	business: [["business_managers"], ["departments"], ["business_public_projects"]],
	enterprise: [
		["enterprise_seats"],
		["active_public_projects", "business_public_projects"],
		["departments"],
	],
};

/** One count or storage entitlement as a headline figure, or `null` when it grants nothing to show. */
function statOf(
	entitlement: PublicPlanEntitlement,
	key: EntitlementKey,
	seats?: IncludedSeats,
): PricingStat | null {
	const wording = ENTITLEMENT_WORDING[key];
	if (!wording || entitlement.kind !== "limit") return null;
	if (wording.kind === "storage") {
		const amount = storageAmount(entitlement);
		return amount ? { key, figure: amount, label: "storage", note: null } : null;
	}
	if (wording.kind !== "count") return null;
	if (seats?.key === key && entitlement.isUnlimited) {
		const label = seats.included === 1 ? wording.one : wording.many;
		return { key, figure: groupDigits(seats.included), label, note: "included" };
	}
	if (entitlement.isUnlimited) return { key, figure: "Unlimited", label: wording.many, note: null };
	if (entitlement.scaling === "standing_base") {
		if (entitlement.multiplierBp <= 0) return null;
		const figure = `${factorOf(entitlement.multiplierBp)}×`;
		return { key, figure, label: wording.many, note: "of your Standing base" };
	}
	const limit = entitlement.limitValue;
	if (limit === null || limit <= 0) return null;
	return {
		key,
		figure: groupDigits(limit),
		label: limit === 1 ? wording.one : wording.many,
		note: entitlement.scaling === "standing_bonus" ? "+ your Standing bonus" : null,
	};
}

/**
 * A plan's headline figures, at most three, in its audience's slot order (Decision #674): "15 live
 * public projects", "150 proposals a week + your Standing bonus", "2× published listings of your
 * Standing base". The same omissions as {@link describeEntitlements}: a slot the plan grants nothing
 * for is skipped, never filled with a zero. A Standing-scaled figure stays relative to the Standing the
 * subject earned, so a plan is never said to sell one.
 */
export function describeStats(
	entitlements: readonly PublicPlanEntitlement[],
	audience: PlanAudience,
	seats?: IncludedSeats,
): PricingStat[] {
	const byKey = new Map(
		entitlements.map((entitlement) => [entitlement.entitlementKey, entitlement]),
	);
	const stats: PricingStat[] = [];
	for (const slot of STAT_SLOTS[audience]) {
		for (const key of slot) {
			const entitlement = byKey.get(key);
			const stat = entitlement ? statOf(entitlement, key, seats) : null;
			if (stat) {
				stats.push(stat);
				break;
			}
		}
	}
	return stats;
}

/**
 * The highlights a plan's headline figures do not already say: {@link describeEntitlements} over every
 * entitlement outside a slot a figure filled. The whole slot goes, so Enterprise's second live
 * projects key cannot repeat the figure in words.
 */
export function describePerks(
	entitlements: readonly PublicPlanEntitlement[],
	audience: PlanAudience,
	stats: readonly PricingStat[],
	seats?: IncludedSeats,
): string[] {
	const shown = new Set<string>(stats.map((stat) => stat.key));
	const said = new Set<string>(
		STAT_SLOTS[audience].filter((slot) => slot.some((key) => shown.has(key))).flat(),
	);
	return describeEntitlements(
		entitlements.filter((entitlement) => !said.has(entitlement.entitlementKey)),
		seats,
	);
}
// #endregion

// #region Mapper
/** A price in GBP minor units → its figure; `null` when there is none to show. */
function figureOf(minor: number | null): MoneyFigure | undefined {
	return minor === null ? undefined : { minor, currency: "GBP" };
}

/**
 * One public plan → its display shape, or `null` when a price is not in GBP: plans are priced in GBP
 * and never converted at rest, so another currency is outside the SSOT (§4.3).
 *
 * The figures are the plan's active `finance.plan_prices` rows (SBP S2): an interval with no row, or a
 * `null` price, is not offered, while a free plan's 0 is a real £0. A custom-priced plan shows none.
 */
export function toPricingPlan(plan: PublicPlan): PricingPlan | null {
	if (plan.currency !== "GBP") return null;
	if (plan.prices.some((price) => price.currency !== "GBP")) return null;
	const prices: PricingPrices = {};
	if (!plan.isCustomPriced) {
		for (const price of plan.prices) {
			const figure = figureOf(price.priceCents);
			if (figure) prices[price.billingInterval] = figure;
		}
	}
	const seatPriced = plan.includedSeats !== null && plan.perSeatCents !== null;
	const perSeat = seatPriced ? figureOf(plan.perSeatCents) : undefined;
	const seatKey = SEAT_ENTITLEMENT[plan.audience];
	const seats = seatPriced && seatKey && plan.includedSeats !== null
		? { key: seatKey, included: plan.includedSeats }
		: undefined;
	const stats = describeStats(plan.entitlements, plan.audience, seats);
	return {
		code: plan.code,
		label: plan.label,
		tier: plan.tier,
		prices,
		customPriced: plan.isCustomPriced,
		...(seatPriced && plan.includedSeats !== null ? { includedSeats: plan.includedSeats } : {}),
		...(perSeat ? { perSeat } : {}),
		highlights: describeEntitlements(plan.entitlements, seats),
		levers: describeLevers(plan.entitlements, seats),
		stats,
		perks: describePerks(plan.entitlements, plan.audience, stats, seats),
	};
}

/**
 * The public catalogue → the display catalogue: every plane in switcher order, each with the audiences
 * that have a public plan, each audience's plans in the catalogue's own order. `null` when any plan is
 * outside the SSOT, so a page shows nothing rather than a partial price list.
 */
export function toPricingCatalogue(catalogue: PublicPlanCatalogue): PricingCatalogue | null {
	const byAudience = new Map<PlanAudience, PricingPlan[]>();
	for (const plan of catalogue) {
		const shaped = toPricingPlan(plan);
		if (!shaped) return null;
		const plans = byAudience.get(plan.audience) ?? [];
		plans.push(shaped);
		byAudience.set(plan.audience, plans);
	}
	return {
		planes: PricingPlane.options.map((plane) => ({
			plane,
			audiences: PRICING_PLANE_AUDIENCES[plane]
				.filter((audience) => (byAudience.get(audience)?.length ?? 0) > 0)
				.map((audience) => ({ audience, plans: byAudience.get(audience) ?? [] })),
		})),
	};
}

/** The catalogue narrowed to one plane; the whole catalogue when `plane` is absent. */
export function pricingCatalogueFor(
	catalogue: PricingCatalogue,
	plane?: PricingPlane,
): PricingCatalogue {
	return plane ? { planes: catalogue.planes.filter((group) => group.plane === plane) } : catalogue;
}
// #endregion

// #region Query
/**
 * `/pricing`'s query (audits/subscriptions.md §4.2): `plane`, `cycle` and `target`. A marketing URL is
 * never refused: every unknown or malformed value parses to `undefined`, and an unknown parameter is
 * dropped. Whether `target` is a PUBLIC plan, and whether `cycle=annual` has a price, are answered by
 * the page against the catalogue (SBP S6), not here.
 */
export const PricingQuerySchema = z.object({
	plane: PricingPlane.optional().catch(undefined),
	cycle: PricingCycle.optional().catch(undefined),
	target: PlanCode.optional().catch(undefined),
});
export type PricingQuery = z.infer<typeof PricingQuerySchema>;

/** A request's search params → the query, never throwing. A repeated parameter reads its last value. */
export function parsePricingQuery(params: URLSearchParams): PricingQuery {
	const parsed = PricingQuerySchema.safeParse(Object.fromEntries(params));
	return parsed.success ? parsed.data : {};
}

/**
 * The link to `/pricing`, emphasising `target` and opening on `cycle`. The one helper every upgrade
 * link uses (§4.2): `pricingHref("team_pro", "annual")` → `/pricing?target=team_pro&cycle=annual`.
 * `monthly` is the default cycle, so it is left out of the address, as the page drops it.
 */
export function pricingHref(target?: PlanCode, cycle?: PricingCycle): string {
	const params = new URLSearchParams();
	if (target) params.set("target", target);
	if (cycle && cycle !== "monthly") params.set("cycle", cycle);
	const query = params.toString();
	return query ? `/pricing?${query}` : "/pricing";
}
// #endregion
