import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import type { UserContext } from "@projective/types/auth";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
// The shell's chrome sheet is imported by server components, whose imports never reach a client bundle.
// It rides here because this island is on every page with chrome, whatever the tray beside it draws.
import "@web/features/shell/styles/user-shell.css";
import BasketDrawer from "@web/features/checkout/islands/BasketDrawer.island.tsx";
import { defaultOwnerParam } from "@web/features/checkout/core/basket-model.ts";
import {
	basketDrawerOpen,
	registerBasketDrawerHost,
} from "@web/features/checkout/core/basket-state.ts";
import NotificationDrawer from "@web/features/notifications/islands/NotificationDrawer.island.tsx";
import {
	notificationDrawerOpen,
	startInboxPolling,
} from "@web/features/notifications/core/notification-state.ts";
import { useEffectiveContext } from "@web/features/shell/core/effective-context.ts";
import { installLinkIntentPrefetch } from "@web/utils/link-prefetch.ts";
import { bindFocusClear } from "@ui/navigation/core/focus-clear.ts";
import { bindScrollAwayBar } from "@ui/navigation/core/scroll-away.ts";

/** Props for {@link ShellHost}. */
export interface ShellHostProps {
	/** The hydrated user context: whose basket the drawer opens, and whether there is one at all. */
	context?: UserContext;
}

/**
 * ShellHost — what the signed-in chrome needs running on every page at every width, whichever controls
 * happen to be drawn (Decision #802). It draws nothing of its own until a drawer opens. `UserShell`
 * mounts it once, outside the header, so no change to the tray, the rail or the bottom bar can take
 * these with it:
 *
 *  - the page's ONE inbox poller (`startInboxPolling`), which every badge in `nav-badges.ts` moves on;
 *  - the **Basket** drawer, which also reads the count its dot stands for, and which a ticket's In
 *    basket control opens from the page (`registerBasketDrawerHost`);
 *  - the **Notifications** drawer (DESIGN_SYSTEM §D.9);
 *  - the phone header's leaving and returning as the page scrolls (`bindScrollAwayBar`), and keyboard
 *    focus kept out from under the phone's pinned bars (`bindFocusClear`);
 *  - link-intent prefetch for menu rows, which open in a popover or a sheet outside their own island;
 *  - the shell's chrome stylesheet.
 *
 * Not mounted in `focus` or `bare` chrome, which draw no badge and withhold every exit (§D.6).
 */
export default function ShellHost(
	{ context = PERSONAL_MEMBER_CONTEXT }: ShellHostProps,
): JSX.Element {
	// Follows the Dev Context Switcher, so a simulated persona re-scopes the basket with the chrome.
	const { context: effCtx } = useEffectiveContext(context).value;
	const { restricted } = effCtx;

	useEffect(() => startInboxPolling(), []);
	useEffect(() => bindScrollAwayBar(), []);
	useEffect(() => bindFocusClear(), []);
	useEffect(() => installLinkIntentPrefetch(document.body, { within: ".shell-menu__item" }), []);
	// A 13–17 account has no basket (Decision #192), so nothing on the page may open one.
	useEffect(() => (restricted ? undefined : registerBasketDrawerHost()), [restricted]);

	return (
		<>
			{/* Light hosts: each drawer's UI loads on its trigger's hover or focus, or on first open. */}
			<NotificationDrawer open={notificationDrawerOpen} />
			<BasketDrawer open={basketDrawerOpen} owner={defaultOwnerParam(effCtx)} />
		</>
	);
}
