import type { ComponentChildren, JSX } from "preact";
import "../styles/top-bar.css";
import { cx } from "../../core/cx.ts";

/**
 * The id of the bar's slot for a page's own actions on a phone. The page projects its controls into it
 * (`BodyPortal`'s `slotId`), since the bar is drawn by the layout above it. Only a `drill` bar has one.
 */
export const PHONE_ACTIONS_ID = "ui-shell-phone-actions";

/**
 * What the bar shows below `--bp-md` (DESIGN_SYSTEM.md §D.3), resolved per page. `top` is a place the
 * bottom bar leads to: the lead, then the bar's own actions. `drill` is a page inside one: the lead
 * holds the way back and the page's name, and the page's actions take the place of the bar's.
 */
export interface ShellPhoneBar {
	mode: "top" | "drill";
	/** What stands at the start in place of `brand`; omitted, the brand stays. */
	lead?: ComponentChildren;
	/**
	 * Whether the bar leaves as the reader goes down the page and returns on the first move back up
	 * (`core/scroll-away.ts`, which the app binds once). Only where another bar stays: a page with no
	 * bottom bar keeps this one, or it would have no way out on the screen.
	 */
	scrollAway?: boolean;
}

export interface ShellTopBarProps {
	/** Glass treatment (transparent + `backdrop-filter` blur). Forced on guest/mobile (Part D.3). */
	glass?: boolean;
	/** Leading slot — brand/wordmark, and the mobile menu button. */
	brand?: ComponentChildren;
	/** Centered slot — the signed-in header search (Part D.1). */
	center?: ComponentChildren;
	/** The phone's arrangement of the bar. Omitted, a phone draws the same slots a desktop does. */
	phone?: ShellPhoneBar;
	/** Trailing actions (search, notifications, theme toggle, avatar). */
	children?: ComponentChildren;
}

/** ShellTopBar — the Red-zone top horizontal utility bar. */
export function ShellTopBar(
	{ glass, brand, center, phone, children }: ShellTopBarProps,
): JSX.Element {
	return (
		<header
			class={cx("ui-shell-topbar", glass && "ui-shell-topbar--glass")}
			data-phone={phone?.mode}
			data-phone-lead={phone?.lead ? "" : undefined}
			data-scroll-away={phone?.scrollAway ? "" : undefined}
		>
			<div class="ui-shell-topbar__lead">{brand}</div>
			{phone?.lead ? <div class="ui-shell-topbar__phone">{phone.lead}</div> : null}
			{center ? <div class="ui-shell-topbar__center">{center}</div> : null}
			{phone?.mode === "drill"
				? <div class="ui-shell-topbar__context" id={PHONE_ACTIONS_ID} />
				: null}
			<div class="ui-shell-topbar__actions">{children}</div>
			<div class="ui-shell-topbar__border"></div>
		</header>
	);
}
