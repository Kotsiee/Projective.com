import type { RefObject } from "preact";
import type {
	HomeCreateAction,
	HomeRead,
	HomeSwitcherEntry,
	HomeWalletSummary,
} from "@projective/types/home";
import { Avatar, MoneyView } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { Button } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { ActionMenu } from "@projective/ui/navigation";
import { kindFallbackImage, UserAvatar } from "@web/components/UserAvatar.tsx";
import { useContextSwitch } from "@features/workspaces/core/useContextSwitch.ts";
import {
	homeActionModel,
	KIND_ICON,
	KIND_LABEL,
	switcherModel,
} from "../core/home-header-menus.ts";
import "../styles/home.css";

/**
 * HomeHeaderActions — the `/home` band's controls (Decision #680, refining #633, #676 and #677).
 *
 * TOP CENTRE, the acting-as switcher: one pill, `[avatar] Personal · £0.00 ▾`, in the wallet's
 * scope-pill grammar. It names who the home is for and their spendable balance (a `MoneyView`, so
 * screen-sharing masks it), and opens a portalled menu of every principal — the person, then their
 * teams, then their businesses — with starting a team or a business and the wallet after them. It is
 * drawn even with one principal, because the balance and the way to a team live in it.
 *
 * TOP INLINE-END, the corner: the `···` kebab, flush to the band's end (Settings moved to the tab row's
 * inline end, Decision #718). The kebab opens the
 * home's action menu — New project, New service, New proposal, Set availability, Settings — and the
 * same menu opens on a right-click (or the ContextMenu key, or Shift+F10) on the band's empty space, so
 * the right-click path has a visible, keyboard-reachable twin. There is no `+ Create` pill any more:
 * Create's entries live in that menu, so the band carries no fill.
 *
 * Both menus are `ActionMenu`s: BodyPortal-hosted and on the overlay stack. This island is also the
 * band's stylesheet carrier (`home.css`), mounted on every tab. It draws the top bar's centre and end
 * cells inside a box-less pair, so they land in the band's own `1fr auto 1fr` grid beside the status.
 */

// #region Props
/** Props for {@link HomeHeaderActions}. */
export interface HomeHeaderActionsProps {
	switcher: HomeRead<HomeSwitcherEntry[]>;
	/** The acting principal's balance; `null` for a restricted account, which holds no wallet. */
	wallet: HomeRead<HomeWalletSummary> | null;
	/** Who the home is for, should the roster be unreadable — the pill still names them. */
	acting: Pick<HomeSwitcherEntry, "kind" | "name" | "avatarUrl">;
	createActions: HomeCreateAction[];
	/** The principal's settings (the kebab's last row): the person's `/settings`, or the console's. */
	settingsHref: string;
	/** The working-hours editor the availability is derived from; `null` for an entity. */
	availabilityHref: string | null;
	/** Where a seller finds a brief to send a proposal on; `null` on a buyer-side home. */
	proposalHref: string | null;
	/** The element whose empty space opens the action menu on a right-click. */
	surfaceId: string;
}
// #endregion

export default function HomeHeaderActions(props: HomeHeaderActionsProps) {
	const contextSwitch = useContextSwitch();
	const entries = props.switcher.ok ? props.switcher.data : [];
	const acting = entries.find((e) => e.active) ?? props.acting;
	const wallet = props.wallet?.ok ? props.wallet.data : null;

	const switchTo = (entry: HomeSwitcherEntry) => {
		if (entry.active) return;
		if (entry.kind === "personal") {
			void contextSwitch.exitToPersonal({ destination: "/home" });
			return;
		}
		void contextSwitch.switchTo(entry.kind, entry.id, {
			destination: "/home",
			handle: entry.handle ?? undefined,
		});
	};

	const switchItems = switcherModel({
		entries,
		createActions: props.createActions,
		walletHref: wallet?.href ?? null,
		onSwitch: switchTo,
	});
	const actionItems = homeActionModel({
		createActions: props.createActions,
		proposalHref: props.proposalHref,
		availabilityHref: props.availabilityHref,
		settingsHref: props.settingsHref,
		entity: acting.kind !== "personal",
	});
	const pillName = acting.kind === "personal" ? KIND_LABEL.personal : acting.name;

	return (
		<div class="home-acts__pair">
			<div class="home-acts__switch">
				<ActionMenu
					model={switchItems}
					placement="bottom"
					aria-label="Switch who you are acting as"
					trigger={(api) => (
						<Button
							triggerRef={api.ref as RefObject<HTMLButtonElement | null>}
							class="home-switch"
							severity="neutral"
							variant="outlined"
							rounded
							icon={<Icon name="chevron-down" size="xs" />}
							iconPos="right"
							data-busy={contextSwitch.switching.value ? "true" : undefined}
							aria-haspopup="menu"
							aria-expanded={api.expanded}
							aria-controls={api.panelId}
							aria-busy={contextSwitch.switching.value ? "true" : undefined}
							onClick={api.toggle}
						>
							<span class="home-switch__body">
								<span class="home-switch__mark" aria-hidden="true">
									{acting.kind === "personal"
										? (
											<UserAvatar
												label={acting.name}
												image={acting.avatarUrl ?? undefined}
												size="sm"
											/>
										)
										: (
											<Avatar
												label={acting.name}
												image={acting.avatarUrl ?? undefined}
												fallbackImage={kindFallbackImage(acting.kind)}
												icon={<Icon name={KIND_ICON[acting.kind]} />}
												shape="square"
												size="sm"
											/>
										)}
								</span>
								<span class="ui-visually-hidden">Acting as</span>
								<span class="home-switch__name">{pillName}</span>
								{wallet
									? (
										<>
											<span class="home-switch__sep" aria-hidden="true">·</span>
											<span class="ui-visually-hidden">, balance</span>
											<span class="home-switch__balance">
												{wallet.estimated ? <span aria-hidden="true">≈</span> : null}
												<MoneyView
													minor={wallet.availableCents}
													currency={wallet.currency}
													displayCurrency={wallet.currency}
													size="body"
												/>
											</span>
										</>
									)
									: null}
							</span>
						</Button>
					)}
				/>
				{contextSwitch.error.value
					? <p class="home-acts__error" role="alert">{contextSwitch.error.value}</p>
					: null}
			</div>

			<div class="home-acts__end">
				<ActionMenu
					model={actionItems}
					placement="bottom-end"
					aria-label="Home actions"
					surface={() => document.getElementById(props.surfaceId)}
					surfaceExclude="a, button, input, [role='menu'], [role='tablist']"
					trigger={(api) => (
						<Tooltip content={api.expanded ? "" : "More actions"} placement="bottom">
							<Button
								triggerRef={api.ref as RefObject<HTMLButtonElement | null>}
								severity="neutral"
								variant="outlined"
								rounded
								iconOnly
								icon={<Icon name="kebab-horizontal" />}
								aria-label="More actions"
								aria-haspopup="menu"
								aria-expanded={api.expanded}
								aria-controls={api.panelId}
								onClick={api.toggle}
							/>
						</Tooltip>
					)}
				/>
			</div>
		</div>
	);
}
