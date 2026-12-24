import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import type { UserContext } from "@projective/types/auth";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import { BottomNav } from "@projective/ui/navigation";
import { MenuSheet } from "@web/features/shell/components/MenuSheet.tsx";
import { bottomNavItems } from "@web/features/shell/core/bottom-nav-model.tsx";
import { useEffectiveContext } from "@web/features/shell/core/effective-context.ts";
import { menuNav } from "@web/features/shell/core/nav-model.ts";

/** Props for {@link MobileNav}. */
export interface MobileNavProps {
	/** Current pathname, for the active states. */
	path: string;
	/** The hydrated user context: which destinations the Menu sheet lists. */
	context?: UserContext;
}

/**
 * MobileNav — a phone's whole way around (DESIGN_SYSTEM.md §D.3): the bottom bar's five items and the
 * {@link MenuSheet} its last one opens. Both are projections of the one nav model, so with the header
 * they reach everything the desktop rail does. The bar is in the first byte and hidden by CSS from
 * `--bp-md` up; its dots and its Menu item come alive with the island.
 */
export default function MobileNav(
	{ path, context = PERSONAL_MEMBER_CONTEXT }: MobileNavProps,
): JSX.Element {
	const { context: effCtx } = useEffectiveContext(context).value;
	const menuOpen = useSignal(false);

	return (
		<>
			<BottomNav
				label="Primary"
				items={bottomNavItems(path, effCtx, {
					expanded: menuOpen.value,
					onPress: () => (menuOpen.value = true),
				})}
			/>
			<MenuSheet open={menuOpen} groups={menuNav(path, effCtx)} path={path} />
		</>
	);
}
