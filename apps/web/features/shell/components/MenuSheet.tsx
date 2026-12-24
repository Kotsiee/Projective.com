import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { ShellSheet } from "@web/features/shell/components/ShellSheet.tsx";
import { liveBadge } from "@web/features/shell/core/nav-badges.ts";
import { NavIcon } from "@web/features/shell/core/nav-icons.tsx";
import type { NavMenuGroup } from "@web/features/shell/core/nav-model.ts";

/** Props for {@link MenuSheet}. */
export interface MenuSheetProps {
	/** Open state, owned by the bottom bar's Menu item. */
	open: Signal<boolean>;
	/** The groups this reader is shown (`menuNav`). */
	groups: readonly NavMenuGroup[];
	/** Current pathname, to tell the page itself from a page beneath a destination. */
	path: string;
}

/**
 * MenuSheet — what the phone's bottom bar has no room for (DESIGN_SYSTEM.md §D.3): the {@link ShellSheet}
 * of destinations under Work, Entities and Commerce headings, from the one nav model.
 */
export function MenuSheet({ open, groups, path }: MenuSheetProps): JSX.Element {
	return (
		<ShellSheet
			open={open}
			title="Menu"
			groups={groups.map((group) => ({
				key: group.slot.replace(":", "-"),
				label: group.label,
				rows: group.items.map((item) => ({
					key: item.key,
					label: item.label,
					href: item.href,
					glyph: <NavIcon name={item.icon} />,
					// Beneath a destination the entry is the section the reader is in, not the page.
					current: item.active ? (path === item.href ? "page" : "true") : null,
					mark: liveBadge(item.badge),
				})),
			}))}
		/>
	);
}
