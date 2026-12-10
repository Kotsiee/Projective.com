import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { Icon, type IconName } from "@projective/ui/icons";
import { Button } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { DockTabs } from "@projective/ui/navigation";
import { onHomeNav, onHomeNavStart } from "../core/home-nav.ts";

// #region Stylesheet carrier
import "../styles/home-swap.css";
// #endregion

/**
 * HomeDockTabs — the `/home` pages (Overview · Analytics · Activity) as the `/[handle]` profile's
 * docking tab bar (Decision #680): underlined tabs on one hairline in flow, a floating glass pill once
 * scrolled to the line under the top bar. An island because the bar measures whether it is stuck;
 * server-rendered in flow, its links work before hydration. The address is the state — every tab is a
 * URL the server answers (ROUTING.md).
 *
 * Mounted as a direct child of the `.home` page, never inside the band: a sticky bar pins only within
 * its parent, and the page is the box that spans the whole scroll.
 *
 * The bar is Home's persistent navigation (Decision #704): it sits outside the `home-body` partial and
 * every link in it stays on Home, so all of it opts into client navigation (`.home-tabnav`, a wrapper
 * that draws no box) and choosing a tab swaps the body in place. A swap never re-renders the bar, so
 * the tab it marks follows `pj:home-nav-start` (the destination, the moment the swap starts) and then
 * `pj:home-nav` (the tab the body's `HomeNavSync` says arrived), not these props.
 */

/** One page tab: its words, address and glyph. */
export interface HomeDockTabItem {
	key: string;
	label: string;
	href: string;
	icon: IconName;
}

/** Props for {@link HomeDockTabs}. */
export interface HomeDockTabsProps {
	items: HomeDockTabItem[];
	/** The tab the first paint shows. */
	activeKey: string;
	/** The bar's accessible name (default "Home pages"). */
	label?: string;
	/**
	 * Swap the body in place through Home's partial (default `true`). A host without Home's `home-body`
	 * partial — a team's or business's console (Decision #715) — passes `false`, so a tab is a plain
	 * link the server answers.
	 */
	clientNav?: boolean;
	/**
	 * The principal's settings (`/settings`, or the console's), drawn as a bare icon-only button (no
	 * circle) flush to the bar's inline end on the tabs' own line, from 40rem up (Decision #718); a phone
	 * reaches Settings through the kebab. `null` or absent draws none.
	 */
	settingsHref?: string | null;
}

export default function HomeDockTabs(props: HomeDockTabsProps) {
	/** The tab the body shows now — the first paint's, then each arrival's. */
	const current = useSignal(props.activeKey);
	/** Where a running swap is going; `null` once the body has arrived. */
	const pending = useSignal<string | null>(null);

	useEffect(() => {
		const offNav = onHomeNav((detail) => {
			pending.value = null;
			current.value = detail.tab;
		});
		const offStart = onHomeNavStart((target) => {
			pending.value = target.tab;
		});
		return () => {
			offNav();
			offStart();
		};
	}, []);

	return (
		<div class="home-tabnav" f-client-nav={props.clientNav === false ? "false" : true}>
			<DockTabs
				class="home-tabs"
				aria-label={props.label ?? "Home pages"}
				activeKey={pending.value ?? current.value}
				items={props.items.map((item) => ({
					key: item.key,
					label: item.label,
					href: item.href,
					icon: <Icon name={item.icon} size="sm" />,
				}))}
				end={props.settingsHref
					? (
						// Settings leaves Home, so it is a full load, never Home's in-place swap.
						<span class="home-tabs__end" f-client-nav={false}>
							<Tooltip content="Settings" placement="bottom">
								<Button
									href={props.settingsHref}
									severity="secondary"
									variant="text"
									rounded
									iconOnly
									icon={<Icon name="settings" />}
									aria-label="Settings"
								/>
							</Tooltip>
						</span>
					)
					: null}
			/>
		</div>
	);
}
