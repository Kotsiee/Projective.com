import type { MiddleLaneLinkTab, MiddleLaneSettingsAction } from "@projective/ui/navigation";
import { Icon } from "@projective/ui/icons";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { type CalendarMode, calendarModeHref } from "../core/availability-view.ts";

/**
 * CalendarLaneParts — what the lane is on both of `/calendar`'s pages (Decision #785): the Events and
 * Availability tabs at its head, and the scheduling settings at its foot.
 */

/** The calendar's page tabs, as a `MiddleLane` or a `TabStrip` takes them. */
export interface CalendarTabs {
	label: string;
	activeKey: CalendarMode;
	items: readonly MiddleLaneLinkTab<CalendarMode>[];
}

/**
 * The two pages as link tabs, so the server renders the chosen page's lane, body, panel and footer in
 * the first byte. The header band draws the same set below `--bp-md`, where the shell has no lane.
 */
export function calendarTabs(activeKey: CalendarMode): CalendarTabs {
	return {
		label: "Calendar pages",
		activeKey,
		items: [
			{
				key: "agenda",
				label: "Events",
				shortLabel: "Events",
				href: calendarModeHref("agenda"),
				icon: <Icon name="calendar" />,
			},
			{
				key: "availability",
				label: "Availability",
				shortLabel: "Availability",
				href: calendarModeHref("availability"),
				icon: <Icon name="clock" />,
			},
		],
	};
}

/** Settings, on the Scheduling page. */
export function calendarSettings(): MiddleLaneSettingsAction {
	return { label: "Scheduling settings", onClick: () => openSettings("scheduling") };
}
