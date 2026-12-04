import { Icon, type IconName } from "@projective/ui/icons";
import { DockTabs } from "@projective/ui/navigation";

/**
 * HomeDockTabs — the `/home` pages (Overview · Analytics · Activity) as the `/[handle]` profile's
 * docking tab bar (Decision #680): underlined tabs on one hairline in flow, a floating glass pill once
 * scrolled to the line under the top bar. An island because the bar measures whether it is stuck;
 * server-rendered in flow, its links work before hydration. The address is the state — every tab is a
 * URL the server answers (ROUTING.md).
 *
 * Mounted as a direct child of the `.home` page, never inside the band: a sticky bar pins only within
 * its parent, and the page is the box that spans the whole scroll.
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
	activeKey: string;
}

export default function HomeDockTabs(props: HomeDockTabsProps) {
	return (
		<DockTabs
			class="home-tabs"
			aria-label="Home pages"
			activeKey={props.activeKey}
			items={props.items.map((item) => ({
				key: item.key,
				label: item.label,
				href: item.href,
				icon: <Icon name={item.icon} size="sm" />,
			}))}
		/>
	);
}
