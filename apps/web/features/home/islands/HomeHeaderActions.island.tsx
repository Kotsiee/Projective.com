import type {
	HomeCreateAction,
	HomeHeaderLinks,
	HomeRead,
	HomeSwitcherEntry,
	HomeWalletSummary,
} from "@projective/types/home";
import type { MenuItem } from "@ui/types/mod.ts";
import { MoneyView } from "@projective/ui/display";
import { Tooltip } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon, type IconName } from "@projective/ui/icons";
import { ActionMenu, LaneCreateButton } from "@projective/ui/navigation";
import { useContextSwitch } from "@features/workspaces/core/useContextSwitch.ts";
import "../styles/home.css";

/**
 * HomeHeaderActions — the `/home` band's controls (Decision #633): the acting-as switcher where the
 * viewer has more than one principal, then, at the inline end, the wallet pill, the More menu and
 * `+ Create`. It is also the band's stylesheet carrier (`home.css`), mounted on every tab.
 *
 * `+ Create` is the band's one fill — the structural tier-2 `LaneCreateButton` (§B.8.1) — and its
 * entries are the shell's own Create menu, so the two never disagree (#633 (a)). The wallet pill is a
 * tier-4 link whose figure is a `MoneyView` (masked while screen sharing); the More menu and the
 * switcher are text controls. Everything they link to was resolved by the server.
 */

// #region Props
export interface HomeHeaderActionsProps {
	switcher: HomeRead<HomeSwitcherEntry[]>;
	/** `null` for a 13–17 account, which holds no wallet. */
	wallet: HomeRead<HomeWalletSummary> | null;
	links: HomeHeaderLinks;
	createActions: HomeCreateAction[];
}
// #endregion

// #region Glyphs
const KIND_ICON: Readonly<Record<HomeSwitcherEntry["kind"], IconName>> = {
	personal: "user",
	team: "members",
	business: "building",
	enterprise: "building",
};

const KIND_LABEL: Readonly<Record<HomeSwitcherEntry["kind"], string>> = {
	personal: "Personal",
	team: "Team",
	business: "Business",
	enterprise: "Enterprise",
};

const CREATE_ICON: Readonly<Record<HomeCreateAction["key"], IconName>> = {
	project: "projects",
	team: "members",
	business: "building",
	service: "service",
	product: "box",
};
// #endregion

export default function HomeHeaderActions(props: HomeHeaderActionsProps) {
	const contextSwitch = useContextSwitch();
	const entries = props.switcher.ok ? props.switcher.data : [];
	const acting = entries.find((e) => e.active) ?? null;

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

	const switchItems: MenuItem[] = entries.map((entry) => ({
		key: `${entry.kind}:${entry.id}`,
		label: entry.name,
		icon: KIND_ICON[entry.kind],
		hint: KIND_LABEL[entry.kind],
		active: entry.active,
		disabled: entry.active,
		command: () => switchTo(entry),
	}));

	const moreRows: Array<MenuItem | null> = [
		props.links.topUp
			? { key: "top-up", label: "Top up wallet", icon: "plus", url: props.links.topUp }
			: null,
		{ key: "profile", label: "View profile", icon: "user", url: props.links.profile },
		props.links.wallet
			? { key: "wallet", label: "Wallet & payouts", icon: "wallet", url: props.links.wallet }
			: null,
		{ key: "settings", label: "Account settings", icon: "settings", url: props.links.settings },
	];
	const moreItems = moreRows.filter((item): item is MenuItem => item !== null);

	const wallet = props.wallet;
	const createItems: MenuItem[] = props.createActions.map((action) => ({
		key: action.key,
		label: action.label,
		icon: CREATE_ICON[action.key],
		url: action.href,
	}));

	return (
		<div class="home-acts">
			{entries.length > 1 && acting
				? (
					<div class="home-acts__switch">
						<ActionMenu
							model={switchItems}
							placement="bottom-start"
							aria-label="Switch who you are acting as"
							trigger={(api) => (
								<Button
									triggerRef={api.ref}
									variant="text"
									severity="secondary"
									size="sm"
									icon={<Icon name={KIND_ICON[acting.kind]} />}
									loading={contextSwitch.switching.value}
									aria-haspopup="menu"
									aria-expanded={api.expanded}
									aria-controls={api.panelId}
									aria-busy={contextSwitch.switching.value ? "true" : undefined}
									onClick={api.toggle}
								>
									<span class="home-acts__acting">
										<span class="home-acts__acting-kind">{KIND_LABEL[acting.kind]}</span>
										<span class="home-acts__acting-name">{acting.name}</span>
									</span>
									<Icon name="chevron-down" size="xs" />
								</Button>
							)}
						/>
						{contextSwitch.error.value
							? <p class="home-acts__error" role="alert">{contextSwitch.error.value}</p>
							: null}
					</div>
				)
				: null}

			<div class="home-acts__end">
				{wallet && props.links.wallet
					? (
						<Button
							href={props.links.wallet}
							severity="neutral"
							variant="outlined"
							rounded
							size="sm"
							class="home-acts__wallet"
							icon={<Icon name="wallet" />}
						>
							{wallet.ok
								? (
									<span class="home-acts__balance">
										<span class="ui-visually-hidden">Available in your wallet:</span>
										<MoneyView
											minor={wallet.data.availableCents}
											currency={wallet.data.currency}
											displayCurrency={wallet.data.currency}
											size="body"
										/>
									</span>
								)
								: "Wallet"}
						</Button>
					)
					: null}

				<ActionMenu
					model={moreItems}
					placement="bottom-end"
					aria-label="More from Home"
					trigger={(api) => (
						<Tooltip content="More" placement="bottom">
							<Button
								triggerRef={api.ref}
								variant="text"
								severity="secondary"
								size="sm"
								iconOnly
								class="home-acts__more"
								icon={<Icon name="kebab-horizontal" />}
								aria-label="More"
								aria-haspopup="menu"
								aria-expanded={api.expanded}
								aria-controls={api.panelId}
								onClick={api.toggle}
							/>
						</Tooltip>
					)}
				/>

				{createItems.length === 1
					? (
						<LaneCreateButton
							class="home-acts__create"
							label={props.createActions[0].label}
							icon={<Icon name="plus" />}
							href={props.createActions[0].href}
						/>
					)
					: createItems.length > 1
					? (
						<ActionMenu
							model={createItems}
							placement="bottom-end"
							aria-label="Create"
							trigger={(api) => (
								<LaneCreateButton
									class="home-acts__create"
									label="Create"
									icon={<Icon name="plus" />}
									triggerRef={api.ref}
									ariaHasPopup="menu"
									ariaExpanded={api.expanded}
									ariaControls={api.panelId}
									onClick={api.toggle}
								/>
							)}
						/>
					)
					: null}
			</div>
		</div>
	);
}
