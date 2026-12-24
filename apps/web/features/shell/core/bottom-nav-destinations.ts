import type { UserContext } from "@projective/types/auth";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import type { IconName } from "./nav-icon-names.ts";
import { foldedBadge, liveBadge } from "./nav-badges.ts";
import { menuNav, type NavKey, navSlot } from "./nav-model.ts";

/** One item of the phone's bottom bar, before the app's glyph and the Menu's press are attached. */
export interface BottomNavDestination {
	key: NavKey | "menu";
	label: string;
	icon: IconName;
	/** Where it leads; `null` for Menu, which opens the sheet over the page. */
	href: string | null;
	active: boolean;
	/** What its update dot says, or `null` while the dot is off. */
	badge: string | null;
}

/**
 * The phone's bottom bar, exactly five items (DESIGN_SYSTEM.md Part D.3, Decision #802): Home · Explore ·
 * Workspace · Messages · Menu. The four places are the nav model's `footer` slot; the fifth opens
 * everything else ({@link menuNav}). It is pure but for the live badges, so the contract is unit-tested.
 *
 * It holds places and no action: Create is the header's, so pressing any item here only ever moves the
 * reader. Menu lights while the page is one its sheet lists, and its dot is lit by what is inside, so a
 * reader is never on a page, or owed an update, that the bar says nothing about.
 */
export function bottomNavDestinations(
	path: string,
	context: UserContext = PERSONAL_MEMBER_CONTEXT,
): BottomNavDestination[] {
	const inMenu = menuNav(path, context).flatMap((group) => group.items);
	return [
		...navSlot("footer", path, context).map((item) => ({
			key: item.key,
			label: item.label,
			icon: item.icon,
			href: item.href,
			active: item.active,
			badge: liveBadge(item.badge),
		})),
		{
			key: "menu",
			label: "Menu",
			icon: "menu",
			href: null,
			active: inMenu.some((item) => item.active),
			badge: foldedBadge(inMenu),
		},
	];
}
