import type { UserContext } from "@projective/types/auth";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import type { IconName } from "./nav-icon-names.ts";
import { accountFacts, canCreateBusiness } from "./account-facts.ts";
import { isExploreSurface } from "./explore-surface.ts";
import { canUseTeams, isRestrictedHref } from "./restricted-surfaces.ts";
import type { NavSectionKey } from "./nav-sections.ts";

/**
 * nav-model — the single source of truth for the global sidebar's destinations, their glyphs, active
 * state, update-dots, and which of them carry a sub-menu. Shared by the desktop L-shell sidebar and (later) the
 * mobile shells so the wayfinding stays consistent across all four navigation profiles.
 *
 * The roster is **tailored to the hydrated {@link UserContext}** (User Context Hydration) so the
 * correct skeleton ships in the first byte: seller-only destinations appear only for freelancers,
 * Teams is hidden inside an enterprise context, and management links are gated to `admin`. This is
 * a read-only visual guide — every destination re-checks access server-side + under RLS on navigation.
 */

// #region Types
/** A fixed page listed under its destination. */
export interface NavSublink {
	label: string;
	href: string;
}

/** A top-level global-navigation destination. */
export interface NavModelItem {
	/** Stable key. */
	key: string;
	label: string;
	href: string;
	icon: IconName;
	active?: boolean;
	dot?: boolean;
	/**
	 * The entry has a collapsible sub-menu in the expanded rail. Its rows are the reader's own, read
	 * when it is opened (`nav-section-reads.ts`), unless {@link children} fixes them.
	 */
	section?: NavSectionKey;
	/** The section's fixed pages, for a destination whose sub-menu is not a list of records. */
	children?: readonly NavSublink[];
}
// #endregion

/** Wallet's own pages, as `/wallet` links them; with no `?w=` each opens the acting wallet. */
const WALLET_PAGES: readonly NavSublink[] = [
	{ label: "Transactions", href: "/wallet/transactions" },
	{ label: "Analytics", href: "/wallet/analytics" },
];

/** True when `path` is `base` or a descendant of it. */
export function isActive(path: string, base: string): boolean {
	return path === base || path.startsWith(`${base}/`);
}

/**
 * The global navigation roster for a given pathname, tailored to the hydrated {@link UserContext} +
 * the account's standing {@link accountFacts}. Projects, Catalogue, Teams, Businesses and Wallet
 * name a sub-menu ({@link NavModelItem.section}); each lists only its own kind, and only the viewer's
 * own rows, never a fixture that does not resolve (Decision #296 (C)).
 *
 * Role/context tailoring (chrome only — never an access decision; the server re-checks under RLS):
 *  - **Files** → everyone, ungated. An asset hub is not a side of the market.
 *  - **Products & Services** → freelancers and teams only (a seller surface).
 *  - **Teams** → {@link canUseTeams}: a freelancer outside operator mode, or a team context
 *    (Decision #228 (A)).
 *  - **Businesses** → a buyer surface (Decision #230 (a)): shown when the person belongs to a business,
 *    may create one ({@link canCreateBusiness}: an adult outside an enterprise context with
 *    `businesses_owned` headroom), or is acting as a business. Independent of seller capability.
 *  - No **Analytics** entry of its own: each analytics view is reached from the surface it measures
 *    (Decision #360), and Wallet's is listed under Wallet.
 *  - A **restricted** (13–17) account loses every entry {@link isRestrictedHref} names — Wallet,
 *    Businesses, Catalogue, Teams — whatever else it holds (Decision #192).
 *
 * `context` defaults to {@link PERSONAL_MEMBER_CONTEXT} so a caller that hasn't resolved one yet
 * still gets a populated authenticated rail.
 */
export function globalNav(
	path: string,
	context: UserContext = PERSONAL_MEMBER_CONTEXT,
): NavModelItem[] {
	const { isFreelancer, contextType, role } = context;
	const caps = accountFacts(context);

	// #region Capability predicates (chrome only)
	// Chrome-only auth test. `asAuthenticatedContext` collapses a guest to `PERSONAL_MEMBER_CONTEXT`
	// before `UserShell` ever reaches here, so on every shipping path this is true — it guards this
	// function's own contract (`context` is optional and defaults in), never an access decision.
	const isAuthed = role !== "guest";
	const isTeamCtx = contextType === "team";
	const isBusinessCtx = contextType === "business";
	/** Seller-surface actors: individual freelancers or a team context. */
	const isSeller = isFreelancer || isTeamCtx;
	const showServices = isSeller;
	const showTeams = canUseTeams(context);
	const showBusinesses = caps.belongsToBusiness || canCreateBusiness(context) || isBusinessCtx;
	// #endregion

	const items: Array<NavModelItem | null> = [
		{ key: "home", label: "Home", href: "/home", icon: "home", active: isActive(path, "/home") },
		// Explore — and the two surfaces it opens into. `/view/[id]` is Explore's DETAIL surface, not
		// a destination of its own: every card on `/explore` links there and it carries no rail entry,
		// so without this the rail goes wholly unhighlighted the moment a reader opens a result. And
		// ANOTHER entity's profile (`/@juno`) is the other thing a card opens — every profile-shaped
		// card links there — so it lights Explore too; the viewer's OWN profile is not a discovery
		// destination and lights nothing (`isForeignProfilePath`).
		//
		// Gated on authentication because the rail is not the only navigation carrying an Explore link:
		// the guest `SiteHeader` resolves its own, and that one must keep answering for the public
		// marketing surface. No route reaches this function with a guest context today (`GuestShell`
		// renders no global sidebar at all), so the test states the contract rather than describing a
		// live branch — but it is real at the signature level, since `context` is optional both here
		// and in `ShellSidebar`, and a caller may pass `GUEST_CONTEXT`.
		{
			key: "explore",
			label: "Explore",
			href: "/explore",
			icon: "explore",
			active: isActive(path, "/explore") || (isAuthed && isExploreSurface(path, context)),
		},
		{
			key: "messages",
			label: "Messages",
			href: "/messages",
			icon: "messages",
			active: isActive(path, "/messages"),
			dot: true,
		},
		// Projects — a sleek briefcase.
		{
			key: "projects",
			label: "Projects",
			href: "/projects",
			icon: "briefcase",
			active: isActive(path, "/projects"),
			section: "projects",
		},
		// Calendar — the acting account's own agenda. UNGATED for the same reason Files is:
		// everyone has a week, whichever side of the market they are on, so this destination carries no
		// capability predicate — which also keeps it clear of the unresolved `is_operator` ⁄
		// `isFreelancer` gate inconsistency still flagged against the seller surfaces (Decisions #17 /
		// #18 / #61).
		{
			key: "calendar",
			label: "Calendar",
			href: "/calendar",
			icon: "calendar",
			active: isActive(path, "/calendar"),
		},
		// Files — the personal/entity asset hub. Deliberately UNGATED: everyone has files, whichever
		// side of the market they are on, so this destination carries no capability predicate at all —
		// which also keeps it clear of the unresolved `is_operator` ⁄ `isFreelancer` gate inconsistency
		// still flagged against the seller surfaces (Decisions #17 / #18 / #61).
		{
			key: "files",
			label: "Files",
			href: "/files",
			icon: "files",
			active: isActive(path, "/files"),
		},
		// Catalogue (Products & Services) — freelancers and teams only; the seller-side management
		// console (Decisions #53, #443); its sub-menu lists the listings that need the seller.
		showServices
			? {
				key: "catalogue",
				label: "Catalogue",
				href: "/catalogue",
				icon: "services",
				active: isActive(path, "/catalogue"),
				section: "catalogue",
			}
			: null,
		// Teams — the freelancer persona outside operator mode, or a team context.
		showTeams
			? {
				key: "teams",
				label: "Teams",
				href: "/teams",
				icon: "teams",
				active: isActive(path, "/teams"),
				section: "teams",
			}
			: null,
		// Businesses — a member, a person who may create one, or a business context.
		showBusinesses
			? {
				key: "business",
				label: "Businesses",
				// `/businesses` (plural) is canonical — the singular placeholder is retired.
				href: "/businesses",
				icon: "business",
				active: isActive(path, "/businesses"),
				section: "business",
			}
			: null,
		// NO Basket entry. The basket has exactly ONE control on the chrome and it is the header's,
		// which already owns the drawer, the line count and — on a checkout route — the active state
		// (see `UserActions`). A rail twin is a second answer to "where is my basket": the two would
		// sit within a hand's width of each other carrying different affordances and different state,
		// and the checkout flow would light two controls for one surface.
		{
			key: "wallet",
			label: "Wallet",
			href: "/wallet",
			icon: "wallet",
			active: isActive(path, "/wallet"),
			section: "wallet",
			children: WALLET_PAGES,
		},
	];

	// A restricted (13–17) account sees no money, selling or workspace surface (Decision #192). The
	// check reads each entry's PATH, so a query-string deep link into a restricted surface is withheld.
	return items.filter((item): item is NavModelItem =>
		item !== null && !(context.restricted && isRestrictedHref(item.href))
	);
}
