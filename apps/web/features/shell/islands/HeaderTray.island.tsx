import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import type { UserContext } from "@projective/types/auth";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import type { ShellIdentity } from "@projective/types/user";
import { Drawer, Popover } from "@projective/ui/feedback";
import { ActionMenu } from "@projective/ui/navigation";
import { DiscoveryScoreHost } from "@features/discovery/components/DiscoveryScoreHost.tsx";
import { preloadBasketDrawer } from "@web/features/checkout/core/basket-drawer-lazy.ts";
import { isCheckoutPath } from "@web/features/checkout/core/basket-model.ts";
import { basketDrawerOpen } from "@web/features/checkout/core/basket-state.ts";
import { preloadNotificationDrawer } from "@web/features/notifications/core/notification-drawer-lazy.ts";
import { notificationDrawerOpen } from "@web/features/notifications/core/notification-state.ts";
import { AccountPanel } from "@web/features/shell/components/AccountPanel.tsx";
import { HeaderContextMenu } from "@web/features/shell/components/HeaderContextMenu.tsx";
import { ProfileProgressAvatar } from "@web/features/shell/components/ProfileProgressAvatar.tsx";
import { ScreenShareIndicator } from "@web/features/shell/components/ScreenShareIndicator.tsx";
import { ShellSheet } from "@web/features/shell/components/ShellSheet.tsx";
import { createMenuOptions } from "@web/features/shell/core/actions-model.ts";
import { copyNote } from "@web/features/shell/core/copy-note.ts";
import { badgedName, navBadges } from "@web/features/shell/core/nav-badges.ts";
import { NavIcon } from "@web/features/shell/core/nav-icons.tsx";
import { useActingContexts } from "@web/features/shell/hooks/useActingContexts.ts";
import { useShellAccount } from "@web/features/shell/hooks/useShellAccount.ts";

export interface HeaderTrayProps {
	/**
	 * The hydrated user context: gates the Create menu, and is the account panel's identity until the
	 * live read lands. Chrome only; access is re-checked server-side + under RLS. Defaults to a personal
	 * member so the tray is never empty.
	 */
	context?: UserContext;
	/**
	 * The reader's shell identity as the server resolved it for this page (`resolveShellIdentity`), so
	 * the avatar's photo, ring, stamp and pip are in the first byte; `null` when the server could not
	 * include it in time (`useShellAccount` says what is painted then).
	 */
	identity?: ShellIdentity | null;
	/**
	 * Whether this shell renders a PROTECTED route (a `(dashboard)` surface): signing out there leaves
	 * for the public landing, and on a public route reloads in place as a guest. Set by the layout that
	 * owns the route group. Defaults to public.
	 */
	protectedRoute?: boolean;
	/**
	 * Current pathname, for the Basket control's active state across the basket ⁄ checkout flow: the
	 * rail has no Basket entry, so this is the desktop's one wayfinding cue for it. `undefined` leaves
	 * the control unmarked, never marked wrongly.
	 */
	path?: string;
}

/**
 * HeaderTray — the header's trailing controls (DESIGN_SYSTEM.md §D.1, "Right block"), left→right:
 * **Create · Notifications · Basket · Profile**, led by screen sharing mode's mark while it is on. On a
 * phone Basket moves to the bottom bar's Menu sheet (§D.3) and the rest stay, each opening a sheet where
 * the desktop opens a menu: Create the {@link ShellSheet} of the same options, the avatar the
 * {@link AccountPanel} in a side sheet. A drill-down page draws none of them (`user-shell.css`).
 *
 * The tray owns controls and nothing that must outlive them. The poller, the drawers it opens and the
 * chrome stylesheet are `ShellHost`'s; the bar's right-click menu hangs off the bar
 * ({@link HeaderContextMenu}).
 */
export default function HeaderTray(
	{ context = PERSONAL_MEMBER_CONTEXT, protectedRoute = false, path, identity = null }:
		HeaderTrayProps,
): JSX.Element {
	const account = useShellAccount(context, identity);
	const contexts = useActingContexts(account.effCtx);
	const { effCtx, restricted } = account;

	const trayRef = useRef<HTMLDivElement>(null);
	const profileBtn = useRef<HTMLButtonElement>(null);
	// The popover's first focus: the identity block's button, so the presence link (whose tooltip opens on
	// focus) is never focused programmatically on every open.
	const identityBtn = useRef<HTMLButtonElement>(null);
	const popoverOpen = useSignal(false);
	const sheetOpen = useSignal(false);
	const createOpen = useSignal(false);

	const createOptions = createMenuOptions(effCtx);
	const notificationsNew = navBadges.notifications.value;
	const basketHolds = navBadges.basket.value;
	// The guard every checkout slot resolver opens with, so the control and the flow's own bands cannot
	// disagree about where it begins and ends.
	const onBasketFlow = path !== undefined && isCheckoutPath(path);

	const avatar = (presenceLabel?: string): JSX.Element => (
		<ProfileProgressAvatar
			label={account.displayName}
			image={account.avatarUrl}
			size="sm"
			percent={account.percent}
			presence={account.presence.tone}
			presenceLabel={presenceLabel}
			celebrate={account.celebrate}
		/>
	);

	return (
		<div class="shell-util" ref={trayRef}>
			{/* Screen sharing mode's reminder (Decision #297): drawn only while it is on; a press turns it off. */}
			<ScreenShareIndicator class="shell-util__btn shell-util__btn--share" />

			<ActionMenu
				model={createOptions.map((opt) => ({
					key: opt.key,
					label: opt.label,
					url: opt.href,
					glyph: <NavIcon name={opt.icon} />,
					// The link-intent prefetch reads this class (`ShellHost`).
					class: "shell-menu__item",
				}))}
				aria-label="Create"
				placement="bottom-end"
				trigger={(api) => (
					<button
						ref={(el) => {
							(api.ref as { current: HTMLElement | null }).current = el;
						}}
						type="button"
						class="shell-util__btn shell-util__slot--desktop"
						aria-label="Create"
						aria-haspopup="menu"
						aria-expanded={api.expanded}
						aria-controls={api.panelId}
						onClick={api.toggle}
					>
						<NavIcon name="create" />
					</button>
				)}
			/>
			<button
				type="button"
				class="shell-util__btn shell-util__slot--mobile"
				aria-label="Create"
				aria-haspopup="dialog"
				aria-expanded={createOpen.value}
				onClick={() => (createOpen.value = true)}
			>
				<NavIcon name="create" />
			</button>
			<ShellSheet
				open={createOpen}
				title="Create"
				groups={[{
					key: "create",
					rows: createOptions.map((opt) => ({
						key: opt.key,
						label: opt.label,
						href: opt.href,
						glyph: <NavIcon name={opt.icon} />,
					})),
				}]}
			/>

			<button
				type="button"
				class="shell-util__btn"
				aria-label={badgedName("Notifications", notificationsNew)}
				aria-haspopup="dialog"
				onPointerEnter={preloadNotificationDrawer}
				onFocus={preloadNotificationDrawer}
				onClick={() => (notificationDrawerOpen.value = true)}
			>
				<NavIcon name="notifications" />
				{notificationsNew !== null ? <span class="shell-util__dot" aria-hidden="true" /> : null}
			</button>

			{/* A pulsing dot, never a count (§D.1): the tally is announced and never printed. */}
			{restricted ? null : (
				<button
					type="button"
					class={`shell-util__btn shell-util__slot--desktop${
						onBasketFlow ? " shell-util__btn--active" : ""
					}`}
					aria-label={badgedName("Basket", basketHolds)}
					aria-current={onBasketFlow ? "page" : undefined}
					aria-haspopup="dialog"
					onPointerEnter={preloadBasketDrawer}
					onFocus={preloadBasketDrawer}
					onClick={() => (basketDrawerOpen.value = true)}
				>
					<NavIcon name="basket" />
					{basketHolds !== null ? <span class="shell-util__dot" aria-hidden="true" /> : null}
				</button>
			)}

			{/* Two triggers swapped by CSS, never by script, so the server's markup is right at any width. */}
			<button
				ref={profileBtn}
				type="button"
				class="shell-util__profile shell-util__slot--desktop"
				aria-label={account.triggerLabel}
			>
				{avatar(account.presence.label)}
			</button>
			<Popover
				open={popoverOpen}
				targetRef={profileBtn}
				placement="bottom-end"
				label="Account"
				initialFocusRef={identityBtn}
				class="shell-pop shell-pop--account"
			>
				<AccountPanel
					account={account}
					contexts={contexts}
					surface="popover"
					protectedRoute={protectedRoute}
					onNavigate={() => (popoverOpen.value = false)}
					focusRef={identityBtn}
				/>
			</Popover>

			<button
				type="button"
				class="shell-util__profile shell-util__slot--mobile"
				aria-label={account.triggerLabel}
				aria-haspopup="dialog"
				aria-expanded={sheetOpen.value}
				onClick={() => (sheetOpen.value = true)}
			>
				{avatar()}
			</button>
			<Drawer
				visible={sheetOpen}
				position="right"
				header="Account"
				class="shell-drawer shell-drawer--account"
			>
				<AccountPanel
					account={account}
					contexts={contexts}
					surface="sheet"
					protectedRoute={protectedRoute}
					onNavigate={() => (sheetOpen.value = false)}
				/>
			</Drawer>

			<HeaderContextMenu
				account={account}
				contexts={contexts}
				createOptions={createOptions}
				surface={() => trayRef.current?.closest("header") ?? null}
			/>
			<span class="ui-visually-hidden" role="status" aria-live="polite">
				{copyNote.value || (contexts.switchError ?? "")}
			</span>

			{
				/* A seller's Discovery Score modal, celebration toast and sparks (Decision #687): the panel's score
				   row opens it in place, and the score's strips open the same one. */
			}
			{account.scoreSubject
				? (
					<DiscoveryScoreHost
						subject={account.scoreSubject === "team" && effCtx.contextId
							? { type: "team", teamId: effCtx.contextId }
							: { type: "freelancer" }}
						simulated={account.simulatedDiscovery}
						fallbackFocusRef={profileBtn}
						restricted={restricted}
					/>
				)
				: null}
		</div>
	);
}
