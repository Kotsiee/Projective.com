import {
	type PlanAudience,
	planeOf,
	type PricingCatalogue,
	type PricingCycle,
	type PricingPlan,
	PricingPlane,
	type PricingQuery,
	type PricingStat,
} from "@projective/types/finance";

/**
 * pricing-view — what `/pricing` shows for one request, as a pure function of its query, the
 * catalogue and the plan the viewer holds (SBP S6; audits/subscriptions.md §4.2):
 *
 * - **plane**: `target`'s plane (a target implies its plane), else a valid `?plane=`, else the plane
 *   of the plan the viewer's acting context holds, else Individual (a guest);
 * - **cycle**: `annual` only when asked for AND the plane has an annual price, else monthly;
 * - **emphasis**: per plane, the `target` when it is on that plane, else the plane's paid tier;
 * - **address**: the query with every value the page dropped removed — an unknown plan, a plane a
 *   target contradicts, a cycle the plane has no price for, and the default (monthly) cycle.
 *
 * It never decides what anyone is charged: `target` only emphasises, and "Your plan" is the plan the
 * server read (or the Dev Context Switcher's `pricingViewer` stand-in) — never a claim from the URL.
 */

// #region Types
/** The plan the viewer's acting subject holds, as far as the page needs it. */
export interface PricingHolder {
	planCode: string;
	plane: PricingPlane;
}

/** A plane's plans flattened across its audiences, each with the audience it shops from. */
export interface PlaneColumn {
	audience: PlanAudience;
	plan: PricingPlan;
}

/** Everything one render of `/pricing` needs to decide, resolved once on the server. */
export interface PricingView {
	/** The plane shown first. */
	plane: PricingPlane;
	/** The cycle shown first. */
	cycle: PricingCycle;
	/** The emphasised plan code per plane, or `null` for a plane with no paid tier. */
	emphasis: Readonly<Record<PricingPlane, string | null>>;
	/** Whether each plane has any annual price (its cycle switch renders only then). */
	annual: Readonly<Record<PricingPlane, boolean>>;
	/** The plan marked "Your plan", or `null` (a guest, or a plan that could not be read). */
	currentCode: string | null;
	/** The query string the address bar should show (`""` or `?…`). */
	search: string;
}

/**
 * What the header band's `PlaneSwitcher` needs from the page handler's resolution, passed through the
 * request state (`state.pricingBand`) so the band and the body answer from one read.
 */
export interface PricingBand {
	/** The plane and cycle the server rendered. */
	plane: PricingPlane;
	cycle: PricingCycle;
	/** Whether each plane has an annual price. */
	annual: Readonly<Record<PricingPlane, boolean>>;
	/** What the annual cycle saves on each plane, for the cycle switch's label (Decision #674). */
	annualSaving: Readonly<Record<PricingPlane, PlaneSaving | null>>;
	/** The emphasised `target` and its plane, kept in the address while its plane is shown. */
	target: string | null;
	targetPlane: PricingPlane | null;
	/** The address the server resolved (`""` or `?…`): what the page shows for this query. */
	search: string;
}
// #endregion

// #region Helpers
/** Every plan of a plane, across its audiences, in the catalogue's order. */
export function planeColumns(catalogue: PricingCatalogue, plane: PricingPlane): PlaneColumn[] {
	const group = catalogue.planes.find((candidate) => candidate.plane === plane);
	if (!group) return [];
	return group.audiences.flatMap((audience) =>
		audience.plans.map((plan) => ({ audience: audience.audience, plan }))
	);
}

/** The plane a plan code is shown on, or `null` when the catalogue has no such public plan. */
export function planeOfCode(catalogue: PricingCatalogue, code: string): PricingPlane | null {
	for (const group of catalogue.planes) {
		for (const audience of group.audiences) {
			if (audience.plans.some((plan) => plan.code === code)) return planeOf(audience.audience);
		}
	}
	return null;
}

/** Whether a plane offers any plan at an annual price. */
export function planeHasAnnual(catalogue: PricingCatalogue, plane: PricingPlane): boolean {
	return planeColumns(catalogue, plane).some((column) => column.plan.prices.annual !== undefined);
}

/** The plane's paid tier: its first `pro` plan, else its first plan with a price above zero. */
function paidTier(catalogue: PricingCatalogue, plane: PricingPlane): string | null {
	const columns = planeColumns(catalogue, plane);
	const pro = columns.find((column) => column.plan.tier === "pro");
	if (pro) return pro.plan.code;
	const priced = columns.find((column) => (column.plan.prices.monthly?.minor ?? 0) > 0);
	return priced?.plan.code ?? null;
}

/** The query string for a resolved view: only what differs from the defaults the page would pick. */
export function pricingSearch(
	parts: { plane?: PricingPlane; cycle: PricingCycle; target?: string },
): string {
	const params = new URLSearchParams();
	if (parts.plane) params.set("plane", parts.plane);
	if (parts.target) params.set("target", parts.target);
	if (parts.cycle === "annual") params.set("cycle", "annual");
	const query = params.toString();
	return query ? `?${query}` : "";
}
// #endregion

// #region Offer
/**
 * What paying a year at once saves against twelve monthly payments, in GBP minor units (Decision
 * #674), or `null` when the plan has no price for one of the cycles or saves nothing. Read from the
 * plan's own two prices, never from a percentage a page could state: Pro's £99 a year saves more than
 * a fifth, and Pro Team's £280 a little less.
 */
export function annualSavingMinor(plan: PricingPlan): number | null {
	const monthly = plan.prices.monthly?.minor;
	const annual = plan.prices.annual?.minor;
	if (monthly === undefined || annual === undefined || monthly <= 0) return null;
	const saving = monthly * 12 - annual;
	return saving > 0 ? saving : null;
}

/** What the annual cycle saves on one plane, for its switch. */
export interface PlaneSaving {
	/** The largest saving of any of the plane's plans, as a whole percentage rounded DOWN. */
	percent: number;
	/** Whether another plan on the plane saves less, so the label must say "up to". */
	upTo: boolean;
}

/**
 * The saving the plane's cycle switch may claim, or `null` when no plan on it saves anything. Rounded
 * down, so the label never promises a point more than a plan gives.
 */
export function planeAnnualSaving(
	catalogue: PricingCatalogue,
	plane: PricingPlane,
): PlaneSaving | null {
	const percents = planeColumns(catalogue, plane).flatMap(({ plan }) => {
		const saving = annualSavingMinor(plan);
		const year = (plan.prices.monthly?.minor ?? 0) * 12;
		const percent = saving === null || year <= 0 ? 0 : Math.floor((saving * 100) / year);
		return percent > 0 ? [percent] : [];
	});
	if (percents.length === 0) return null;
	const percent = Math.max(...percents);
	return { percent, upTo: percents.some((other) => other !== percent) };
}

/** The cycle switch's Annual label: the plane's saving, or plain "Annual" when no plan saves anything. */
export function annualLabel(saving: PlaneSaving | null): string {
	if (!saving) return "Annual";
	return `Annual · save ${saving.upTo ? "up to " : ""}${saving.percent}%`;
}

/** One headline figure, beside the same lever's figure on the free plan when that differs. */
export interface StatView extends PricingStat {
	/** The free plan's figure for this lever ("3"), or `null` when it is the same or it has none. */
	was: string | null;
}

/** How one plan's card reads below its price (Decision #674). */
export interface PlanOffer {
	/** Its headline figures. */
	stats: StatView[];
	/** The free plan of its audience it is read against, or `null` for a free plan or none. */
	compared: string | null;
	/**
	 * Whether the perks read as "Everything in {compared}, plus": only when the plan grants every
	 * lever its free plan does, so the sentence is true.
	 */
	everything: boolean;
	/** The perks to list: on an "everything" plan, only those the free plan does not already grant. */
	perks: string[];
}

/** The free plan of an audience, or `null`. */
function freePlanOf(catalogue: PricingCatalogue, audience: PlanAudience): PricingPlan | null {
	for (const group of catalogue.planes) {
		const found = group.audiences.find((candidate) => candidate.audience === audience);
		const free = found?.plans.find((plan) => plan.tier === "free");
		if (free) return free;
	}
	return null;
}

/**
 * A plan's offer: its figures, each beside its free plan's, and its perks, as a delta over the free
 * plan when the plan covers everything the free one grants (else the whole list, unprefixed).
 */
export function planOffer(
	catalogue: PricingCatalogue,
	audience: PlanAudience,
	plan: PricingPlan,
): PlanOffer {
	const free = plan.tier === "free" ? null : freePlanOf(catalogue, audience);
	const base = free && free.code !== plan.code ? free : null;
	const stats = plan.stats.map((stat) => {
		const before = base?.stats.find((other) => other.key === stat.key);
		return { ...stat, was: before && before.figure !== stat.figure ? before.figure : null };
	});
	const everything = base !== null &&
		base.levers.every((lever) => plan.levers.some((own) => own.label === lever.label));
	const perks = everything && base
		? plan.perks.filter((perk) => !base.highlights.includes(perk))
		: plan.perks;
	return {
		stats,
		compared: base?.label ?? null,
		everything: everything && perks.length > 0,
		perks,
	};
}
// #endregion

// #region Comparison
/**
 * One comparison cell: the plan's grant in words, `true` for an included flag, `null` when the plan
 * does not grant the lever at all.
 */
export type MatrixCell = string | true | null;

/** One comparison row: a lever and every plan's cell, in the plane's plan order. */
export interface MatrixRow {
	label: string;
	cells: MatrixCell[];
}

/** A plane's comparison: its plans as columns, and one row per lever any of them grants. */
export interface PlaneMatrix {
	plans: { code: string; label: string }[];
	rows: MatrixRow[];
}

/**
 * The comparison for one plane (SBP S6, Decision #224): rows are the levers any of its plans grants,
 * in the matrix order every plan lists its own in (`describeLevers`): a lever a richer plan adds goes
 * right after the lever that precedes it on that plan, so "Proposals every 10 hours" sits under
 * "Proposals a week" even when only the top plan grants it. A plan that does not grant a lever is
 * `null` in that row.
 */
export function planeMatrix(catalogue: PricingCatalogue, plane: PricingPlane): PlaneMatrix {
	const columns = planeColumns(catalogue, plane);
	const labels: string[] = [];
	for (const column of columns) {
		let after = -1;
		for (const lever of column.plan.levers) {
			const at = labels.indexOf(lever.label);
			if (at >= 0) {
				after = at;
				continue;
			}
			after += 1;
			labels.splice(after, 0, lever.label);
		}
	}
	return {
		plans: columns.map((column) => ({ code: column.plan.code, label: column.plan.label })),
		rows: labels.map((label) => ({
			label,
			cells: columns.map((column) => {
				const lever = column.plan.levers.find((candidate) => candidate.label === label);
				return lever ? lever.value ?? true : null;
			}),
		})),
	};
}
// #endregion

// #region Resolver
/** Resolve one request's view. Pure and total: every input combination yields a renderable page. */
export function resolvePricingView(
	query: PricingQuery,
	catalogue: PricingCatalogue,
	holder: PricingHolder | null,
): PricingView {
	const targetPlane = query.target ? planeOfCode(catalogue, query.target) : null;
	const target = targetPlane ? query.target : undefined;
	const askedPlane = query.plane && planeColumns(catalogue, query.plane).length > 0
		? query.plane
		: undefined;
	const holderPlane = holder && planeColumns(catalogue, holder.plane).length > 0
		? holder.plane
		: null;
	const plane = targetPlane ?? askedPlane ?? holderPlane ?? "individual";

	const annual = Object.fromEntries(
		PricingPlane.options.map((option) => [option, planeHasAnnual(catalogue, option)]),
	) as Record<PricingPlane, boolean>;
	const cycle: PricingCycle = query.cycle === "annual" && annual[plane] ? "annual" : "monthly";

	const emphasis = Object.fromEntries(
		PricingPlane.options.map((option) => [
			option,
			target && targetPlane === option ? target : paidTier(catalogue, option),
		]),
	) as Record<PricingPlane, string | null>;

	const currentCode = holder && planeOfCode(catalogue, holder.planCode) ? holder.planCode : null;

	return {
		plane,
		cycle,
		emphasis,
		annual,
		currentCode,
		search: pricingSearch({
			// A target names its plane, so `?plane=` stays only when it is the plane actually shown.
			plane: askedPlane && askedPlane === plane && !target ? askedPlane : undefined,
			cycle,
			target,
		}),
	};
}
// #endregion
