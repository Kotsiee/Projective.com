import {
	type PlanAudience,
	planeOf,
	type PricingCatalogue,
	type PricingCycle,
	type PricingPlan,
	PricingPlane,
	type PricingQuery,
} from "@projective/types/finance";

/**
 * pricing-view — what `/pricing` shows for one request, as a pure function of its query, the
 * catalogue and the plan the viewer holds (SBP S6; SUBSCRIPTIONS_AUDIT §4.2):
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
