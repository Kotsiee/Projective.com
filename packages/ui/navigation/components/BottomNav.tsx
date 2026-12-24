import type { JSX, VNode } from "preact";
import "../styles/bottom-nav.css";
import { cx } from "../../core/cx.ts";

// #region Types
/** What every bottom-nav item draws. */
interface BottomNavItemBase {
	/** The item's name. The bar draws glyphs alone, so this is read out and never seen. */
	label: string;
	/** Leading glyph (a `VNode` — the app owns its icon set; the package stays icon-agnostic). */
	icon: VNode;
	/**
	 * The glyph while the item is active: the same shape filled in, so the state reads without colour.
	 * Omitted, the outline glyph stays.
	 */
	activeIcon?: VNode;
	active?: boolean;
	/** Unseen-update indicator — a pulsing dot, never a count (Part D). */
	dot?: boolean;
	/** Accessible phrase announced for the dot (default "has updates"). */
	dotLabel?: string;
}

/** An item that goes somewhere. */
export interface BottomNavLink extends BottomNavItemBase {
	href: string;
	onPress?: undefined;
}

/**
 * An item that opens a dialog over the page, such as a Menu sheet. `active` marks it while the page on
 * screen is one it leads to.
 */
export interface BottomNavTrigger extends BottomNavItemBase {
	onPress: () => void;
	/** Whether what it opens is open. */
	expanded: boolean;
	href?: undefined;
}

/** A single bottom-nav item. */
export type BottomNavItem = BottomNavLink | BottomNavTrigger;

/** Props for {@link BottomNav}. */
export interface BottomNavProps {
	/** The items (exactly the thumb-reachable primaries — typically 3–5). */
	items: BottomNavItem[];
	/** Accessible landmark name (default "Primary"). */
	label?: string;
}
// #endregion

/**
 * BottomNav — the ergonomic sticky bottom utility bar for the mobile shell (DESIGN_SYSTEM.md Part
 * D.3). A `position: fixed` glass bar of equal-width icon-only items, thumb-reachable at the base of
 * the viewport; each keeps its label as its accessible name. **Mobile-only**: it is `display: none` above
 * `--bp-md` (the desktop shell uses the sidebar), so the same shell can render it unconditionally.
 *
 * The active item is said three ways besides colour: a filled glyph, a bar on the item's top edge, and
 * `aria-current`.
 *
 * Presentational: links and active state need no script. A bar with a {@link BottomNavTrigger} or live
 * dots is drawn from an app island.
 */
export function BottomNav({ items, label = "Primary" }: BottomNavProps): JSX.Element {
	return (
		<nav class="ui-bottom-nav" aria-label={label}>
			{items.map((it) => {
				const className = cx("ui-bottom-nav__item", it.active && "ui-bottom-nav__item--active");
				const body = (
					<>
						<span class="ui-bottom-nav__icon" aria-hidden="true">
							{it.active ? it.activeIcon ?? it.icon : it.icon}
							{it.dot ? <span class="ui-bottom-nav__dot" /> : null}
						</span>
						<span class="ui-visually-hidden">
							{it.dot ? `${it.label} — ${it.dotLabel ?? "has updates"}` : it.label}
						</span>
					</>
				);
				return it.href !== undefined
					? (
						<a
							key={it.label}
							href={it.href}
							class={className}
							aria-current={it.active ? "page" : undefined}
						>
							{body}
						</a>
					)
					: (
						<button
							key={it.label}
							type="button"
							class={className}
							aria-haspopup="dialog"
							aria-expanded={it.expanded}
							aria-current={it.active ? "true" : undefined}
							onClick={it.onPress}
						>
							{body}
						</button>
					);
			})}
		</nav>
	);
}
