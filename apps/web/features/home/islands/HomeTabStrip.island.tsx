import { Icon, type IconName } from "@projective/ui/icons";
import { TabStrip, type TabStripTone } from "@projective/ui/navigation";

/**
 * HomeTabStrip — an underlined `TabStrip` of plain links (no pill tabs; DESIGN_SYSTEM §B.4.2): the
 * band's Overview · Analytics · Activity, and Activity's filters. An island because the strip
 * measures itself to fold overflowing tabs; server-rendered expanded, its links work before
 * hydration. The address is the state — every tab is a URL the server answers (ROUTING.md).
 */

/** One link tab: its words, address and glyph. */
export interface HomeTabStripItem {
	key: string;
	label: string;
	href: string;
	icon: IconName;
}

export interface HomeTabStripProps {
	/** The strip's accessible name ("Home pages", "Activity filters"). */
	label: string;
	items: HomeTabStripItem[];
	activeKey: string;
	tone?: TabStripTone;
	class?: string;
}

export default function HomeTabStrip(props: HomeTabStripProps) {
	return (
		<TabStrip
			label={props.label}
			tone={props.tone ?? "header"}
			activeKey={props.activeKey}
			class={props.class}
			items={props.items.map((item) => ({
				key: item.key,
				label: item.label,
				href: item.href,
				icon: <Icon name={item.icon} />,
			}))}
		/>
	);
}
