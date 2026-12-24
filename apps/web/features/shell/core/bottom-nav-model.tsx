import type { BottomNavItem, BottomNavTrigger } from "@projective/ui/navigation";
import type { UserContext } from "@projective/types/auth";
import { bottomNavDestinations } from "./bottom-nav-destinations.ts";
import { NavIcon } from "./nav-icons.tsx";

/**
 * bottom-nav-model — {@link bottomNavDestinations} as the icon-agnostic package `BottomNav` draws it:
 * each item with the app's glyph, its filled twin and its dot, and the Menu item with `menu`, the sheet it opens.
 */
export function bottomNavItems(
	path: string,
	context: UserContext | undefined,
	menu: Pick<BottomNavTrigger, "expanded" | "onPress">,
): BottomNavItem[] {
	return bottomNavDestinations(path, context).map(({ href, label, icon, active, badge }) => {
		const item = {
			label,
			icon: <NavIcon name={icon} />,
			activeIcon: <NavIcon name={icon} solid />,
			active,
			dot: badge !== null,
			dotLabel: badge ?? undefined,
		};
		return href === null ? { ...item, ...menu } : { ...item, href };
	});
}
