import type {
	HomeChecklist,
	HomeHeader,
	HomeUpcomingItem,
	HomeViewModel,
} from "@projective/types/home";

/**
 * home-regions — the decisions the `/home` interface makes about its controls, as pure data, so the
 * components draw them and the tests hold them: which control fills in which decision region
 * (DESIGN_SYSTEM §B.8.2 — one fill per region), which tier that fill takes (§B.8.1), and what text a
 * screen-share omit treatment hides (§B.14 tier D).
 *
 * The regions are the band (switcher, identity, Create) and the page body. The body is ONE decision
 * region: every row action is a text button and the basket's way to the checkout is a link. Since
 * Decision #677 the setup checklist sits behind a strip, in a drawer that is its own region, so its
 * next step's fill (counted here as the body's, where it was) is the only fill a reader meets there.
 */

// #region Regions
/** A rendered region a viewer decides within. */
export type HomeRegion = "band" | "body";

/** A fill's tier: 1 money (accent pill), 2 structural (monochrome), 3 workflow (brand primary). */
export type FillTier = "money" | "structural" | "workflow";

/** One filled control and the region that holds it. */
export interface RegionFill {
	region: HomeRegion;
	control: string;
	tier: FillTier;
}

/** The band's fill: `+ Create`, the structural tier-2 `LaneCreateButton`, whenever it offers one. */
export function bandFills(header: Pick<HomeHeader, "createActions">): RegionFill[] {
	return header.createActions.length > 0
		? [{ region: "band", control: "create", tier: "structural" }]
		: [];
}

/**
 * The setup checklist's fill: its one next step, tier 1 when that step starts a money flow (a payout
 * account, a business's first funds), else tier 3.
 */
export function setupFill(checklist: HomeChecklist | null): RegionFill | null {
	const cta = checklist?.primaryCta;
	if (!cta) return null;
	return { region: "body", control: `setup:${cta.key}`, tier: cta.money ? "money" : "workflow" };
}

/** Every filled control a rendered home holds. Analytics and Activity add none to the body. */
export function homeFills(home: HomeViewModel): RegionFill[] {
	const fills = bandFills(home.header);
	if (home.tab === "overview" && home.overview.checklist.ok) {
		const step = setupFill(home.overview.checklist.data);
		if (step) fills.push(step);
	}
	return fills;
}

/** How many fills each region holds — the gate is at most one. */
export function fillsByRegion(fills: readonly RegionFill[]): Record<HomeRegion, number> {
	const counts: Record<HomeRegion, number> = { band: 0, body: 0 };
	for (const fill of fills) counts[fill.region] += 1;
	return counts;
}
// #endregion

// #region Controls
/** The setup step's one fill, as `Button` props: tier 1 is the accent pill, tier 3 brand primary. */
export function setupCtaTone(
	cta: NonNullable<HomeChecklist["primaryCta"]>,
): { severity: "accent"; rounded: true } | { severity: "primary"; rounded: false } {
	return cta.money
		? { severity: "accent", rounded: true }
		: { severity: "primary", rounded: false };
}

/**
 * The one step a buyer's setup strip offers (Decision #677): the checklist's own next step, else the
 * first open step the viewer can act on; `null` when none is left.
 */
export function setupNext(list: HomeChecklist): { label: string; href: string } | null {
	if (list.primaryCta) return { label: list.primaryCta.label, href: list.primaryCta.href };
	const step = list.steps.find((s) => !s.done && s.actionable);
	return step ? { label: step.label, href: step.href } : null;
}

/** Whether a sitting's Join is offered now — only while the room's window is open. */
export function joinOffered(
	item: Pick<HomeUpcomingItem, "joinUrl" | "isWithinJoinWindow">,
): boolean {
	return item.isWithinJoinWindow && item.joinUrl !== null;
}

/**
 * The room's address as the row prints it (`/meet/rom-…`), or `null` with no room. It is an omit-tier
 * secret: the component prints it only inside `Obscure tier="omit"`, so under screen sharing it is
 * not rendered at all, while the Join control keeps working.
 */
export function roomText(item: Pick<HomeUpcomingItem, "joinUrl">): string | null {
	if (!item.joinUrl) return null;
	try {
		const url = new URL(item.joinUrl, "https://projective.invalid");
		return url.origin === "https://projective.invalid"
			? `${url.pathname}`
			: `${url.host}${url.pathname}`;
	} catch {
		return null;
	}
}
// #endregion
