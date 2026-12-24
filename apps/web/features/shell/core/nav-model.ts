import type { UserContext } from "@projective/types/auth";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import type { IconName } from "./nav-icon-names.ts";
import { accountFacts, canCreateBusiness } from "./account-facts.ts";
import { isExploreSurface } from "./explore-surface.ts";
import { basketHref, isCheckoutPath } from "@web/features/checkout/core/basket-model.ts";
import { canUseTeams, isRestrictedHref } from "./restricted-surfaces.ts";
import type { NavBadgeKey } from "./nav-badges.ts";
import type { NavSectionKey } from "./nav-sections.ts";

/**
 * nav-model — every place the signed-in chrome can take a reader, in ONE list (Decision #802):
 * {@link NAV_DESTINATIONS}. The desktop and tablet rail ({@link globalNav}), the phone's bottom bar
 * (`bottom-nav-destinations.ts`) and its Menu sheet ({@link menuNav}) are projections of it, so a
 * destination has one name, glyph, address, access rule, badge and active rule wherever it is drawn. A
 * surface never lists places of its own.
 *
 * To add one, add an entry and say which {@link NavSlot}s draw it and where in each it sits. A
 * destination on the rail also needs a phone slot (footer or Menu), or a phone cannot reach it: the
 * test holds that.
 *
 * Access is tailored to the hydrated {@link UserContext}, so the right skeleton ships in the first byte.
 * It is a visual guide, never an access decision: every destination re-checks under RLS on navigation.
 */

// #region Types
/** The surfaces a destination can be drawn on. A `menu:*` slot is a group of the phone's Menu sheet. */
export type NavSlot = "rail" | "footer" | "menu:work" | "menu:entities" | "menu:commerce";

/** The slots that are groups of the Menu sheet. */
export type NavMenuSlot = Extract<NavSlot, `menu:${string}`>;

/** Every destination's stable key. */
export type NavKey =
	| "home"
	| "explore"
	| "messages"
	| "projects"
	| "calendar"
	| "files"
	| "catalogue"
	| "teams"
	| "business"
	| "wallet"
	| "basket"
	| "saved";

/** A fixed page listed under its destination. */
export interface NavSublink {
	label: string;
	href: string;
}

/** What a destination is, wherever it is drawn. */
interface NavEntry {
	/** Stable key. */
	key: NavKey;
	label: string;
	href: string;
	icon: IconName;
	/** The update dot this entry wears. Whether it is lit is `navBadges`' answer (`nav-badges.ts`). */
	badge?: NavBadgeKey;
	/**
	 * The entry has a collapsible sub-menu in the expanded rail. Its rows are the reader's own, read
	 * when it is opened (`nav-section-reads.ts`), unless {@link children} fixes them.
	 */
	section?: NavSectionKey;
	/** The section's fixed pages, for a destination whose sub-menu is not a list of records. */
	children?: readonly NavSublink[];
}

/** A destination as one surface draws it for one reader on one page. */
export interface NavModelItem extends NavEntry {
	active: boolean;
}

/** One entry of {@link NAV_DESTINATIONS}. */
export interface NavDestination extends NavEntry {
	/** Where it is drawn, and its position there (1-based, unique within the slot). */
	slots: Readonly<Partial<Record<NavSlot, number>>>;
	/** Its name in the bottom bar, where the full one says less than the bar needs. */
	footerLabel?: string;
	/** Who is shown it. Omitted: everyone. The restricted-account rule applies on top, always. */
	access?: (context: UserContext) => boolean;
	/** The pages it lights on. Omitted: its own address and everything beneath it. */
	covers?: (path: string, context: UserContext) => boolean;
}
// #endregion

// #region Rules
/** True when `path` is `base` or a descendant of it. */
export function isActive(path: string, base: string): boolean {
	return path === base || path.startsWith(`${base}/`);
}

/**
 * Explore, and the two surfaces it opens into: the entity viewer and ANOTHER entity's profile, neither
 * of which has an entry of its own ({@link isExploreSurface}). A guest context lights it on `/explore`
 * alone; no route draws this chrome for a guest, but `context` is any caller's to pass.
 */
function coversExplore(path: string, context: UserContext): boolean {
	return isActive(path, "/explore") ||
		(context.role !== "guest" && isExploreSurface(path, context));
}

/** Seller-surface actors: an individual freelancer, or anyone acting as a team. */
function sells(context: UserContext): boolean {
	return context.isFreelancer || context.contextType === "team";
}

/**
 * A buyer surface (Decision #230 (a)): the person belongs to a business, may create one
 * ({@link canCreateBusiness}), or is acting as one. Independent of seller capability.
 */
function hasBusinesses(context: UserContext): boolean {
	return accountFacts(context).belongsToBusiness || canCreateBusiness(context) ||
		context.contextType === "business";
}
// #endregion

// #region Destinations
/**
 * The canonical list. Notes that are not obvious from an entry:
 *  - **Messages** is on the bottom bar, never in the phone header, so it is one press from any page.
 *  - **Projects** is the bottom bar's "Workspace": the same place, address and briefcase.
 *  - **Calendar** and **Files** are UNGATED: everyone has a week and files, whichever side of the market
 *    they are on, which keeps both clear of the seller gates' open question (Decisions #17 / #18 / #61).
 *  - **Teams** follows {@link canUseTeams} (Decision #228 (A)).
 *  - **Basket** and **Saved** have no rail entry. The desktop basket's ONE control is the header's, which
 *    owns the drawer, the dot and the checkout flow's active state; a rail twin would be a second answer
 *    a hand's width away. Saved is in the account panel. A phone's header has no room for either, so its
 *    Menu sheet carries both. The basket's address is the flow's first step (`basketHref`), which opens
 *    the acting account's basket.
 *  - There is no **Analytics** entry: each view is reached from what it measures (Decision #360), and
 *    Wallet's is one of its fixed pages.
 */
export const NAV_DESTINATIONS: readonly NavDestination[] = [
	{ key: "home", label: "Home", href: "/home", icon: "home", slots: { rail: 1, footer: 1 } },
	{
		key: "explore",
		label: "Explore",
		href: "/explore",
		icon: "explore",
		slots: { rail: 2, footer: 2 },
		covers: coversExplore,
	},
	{
		key: "messages",
		label: "Messages",
		href: "/messages",
		icon: "messages",
		badge: "messages",
		slots: { rail: 3, footer: 4 },
	},
	{
		key: "projects",
		label: "Projects",
		footerLabel: "Workspace",
		href: "/projects",
		icon: "briefcase",
		section: "projects",
		slots: { rail: 4, footer: 3 },
	},
	{
		key: "calendar",
		label: "Calendar",
		href: "/calendar",
		icon: "calendar",
		slots: { rail: 5, "menu:work": 1 },
	},
	{
		key: "files",
		label: "Files",
		href: "/files",
		icon: "files",
		slots: { rail: 6, "menu:work": 2 },
	},
	{
		key: "catalogue",
		label: "Catalogue",
		href: "/catalogue",
		icon: "services",
		section: "catalogue",
		slots: { rail: 7, "menu:work": 3 },
		access: sells,
	},
	{
		key: "teams",
		label: "Teams",
		href: "/teams",
		icon: "teams",
		section: "teams",
		slots: { rail: 8, "menu:entities": 1 },
		access: canUseTeams,
	},
	{
		key: "business",
		label: "Businesses",
		href: "/businesses",
		icon: "business",
		section: "business",
		slots: { rail: 9, "menu:entities": 2 },
		access: hasBusinesses,
	},
	{
		key: "wallet",
		label: "Wallet",
		href: "/wallet",
		icon: "wallet",
		section: "wallet",
		// As `/wallet` links them; with no `?w=` each opens the acting wallet.
		children: [
			{ label: "Transactions", href: "/wallet/transactions" },
			{ label: "Analytics", href: "/wallet/analytics" },
		],
		slots: { rail: 10, "menu:commerce": 1 },
	},
	{
		key: "basket",
		label: "Basket",
		href: basketHref(),
		icon: "basket",
		badge: "basket",
		slots: { "menu:commerce": 2 },
		covers: isCheckoutPath,
	},
	{ key: "saved", label: "Saved", href: "/saved", icon: "saved", slots: { "menu:commerce": 3 } },
];

/**
 * Whether this reader is shown a destination. A **restricted** (13–17) account loses every surface
 * {@link isRestrictedHref} names (money, selling, workspaces) whatever else it holds (Decision #192).
 */
function shown(destination: NavDestination, context: UserContext): boolean {
	if (context.restricted && isRestrictedHref(destination.href)) return false;
	return destination.access?.(context) ?? true;
}
// #endregion

// #region Projections
/**
 * One slot's destinations for a pathname and a reader, in the slot's order. `context` defaults to
 * {@link PERSONAL_MEMBER_CONTEXT} so a caller that has not resolved one still gets a populated chrome.
 */
export function navSlot(
	slot: NavSlot,
	path: string,
	context: UserContext = PERSONAL_MEMBER_CONTEXT,
): NavModelItem[] {
	return NAV_DESTINATIONS
		.filter((d) => d.slots[slot] !== undefined && shown(d, context))
		.sort((a, b) => a.slots[slot]! - b.slots[slot]!)
		.map(({ slots: _slots, footerLabel, access: _access, covers, ...entry }) => ({
			...entry,
			label: slot === "footer" ? footerLabel ?? entry.label : entry.label,
			active: covers ? covers(path, context) : isActive(path, entry.href),
		}));
}

/** The global rail, from `--bp-md` up. */
export function globalNav(path: string, context?: UserContext): NavModelItem[] {
	return navSlot("rail", path, context);
}

/** One group of the Menu sheet. */
export interface NavMenuGroup {
	slot: NavMenuSlot;
	label: string;
	items: NavModelItem[];
}

/** The Menu sheet's groups, in order. */
const MENU_GROUPS: readonly { slot: NavMenuSlot; label: string }[] = [
	{ slot: "menu:work", label: "Work" },
	{ slot: "menu:entities", label: "Entities" },
	{ slot: "menu:commerce", label: "Commerce" },
];

/**
 * The phone's Menu sheet: every destination the bottom bar has no room for, in groups. A group this
 * reader is shown nothing of is left out, heading and all.
 */
export function menuNav(path: string, context?: UserContext): NavMenuGroup[] {
	return MENU_GROUPS
		.map((group) => ({ ...group, items: navSlot(group.slot, path, context) }))
		.filter((group) => group.items.length > 0);
}
// #endregion
