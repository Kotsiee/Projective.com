import type { HomeCreateAction, HomeRead, HomeSwitcherEntry } from "@projective/types/home";
import type { MenuItem } from "@ui/types/mod.ts";
import { Button } from "@projective/ui/fields";
import { Icon, type IconName } from "@projective/ui/icons";
import { ActionMenu, LaneCreateButton } from "@projective/ui/navigation";
import { useContextSwitch } from "@features/workspaces/core/useContextSwitch.ts";
import "../styles/home.css";

/**
 * HomeHeaderActions — the `/home` sheet's two corners (Decisions #633, #676, #677): at the inline start,
 * the acting-as switcher where the viewer has more than one principal; at the inline end, `+ Create`.
 * Nothing else sits up here — the identity is centred below, availability is a fact in its MetaLine,
 * and the money is in the Overview's footer strip — so the corners stay sparse. It is also the band's
 * stylesheet carrier (`home.css`), mounted on every tab.
 *
 * `+ Create` is the band's one fill — the structural tier-2 `LaneCreateButton`, a pill in the
 * monochrome inversion (§B.8.1). Tier 1 (`severity="accent"`) wears the same fill since Decision #424
 * but is reserved for money and conversion commits, which Create is not. Its entries are the shell's
 * own Create menu, so the two never disagree (#633 (a)). The switcher is a text control.
 */

// #region Props
export interface HomeHeaderActionsProps {
	switcher: HomeRead<HomeSwitcherEntry[]>;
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
