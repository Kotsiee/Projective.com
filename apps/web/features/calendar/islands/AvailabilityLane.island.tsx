import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/calendar-chrome.css";
import "../styles/availability-page.css";
import { Icon } from "@projective/ui/icons";
import {
	ActionMenu,
	type LaneCreateMenuItem,
	LaneSection,
	LaneSections,
	type MenuItem,
	MiddleLane,
} from "@projective/ui/navigation";
import type { PresetListResult } from "@projective/types/scheduling";
import { laneCollapse } from "@web/features/shell/core/lane-collapse.tsx";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { SCHEDULER_TEMPLATES } from "@features/catalogue/core/scheduler-engine.ts";
import {
	duplicateWorking,
	newPreset,
	working,
} from "@features/catalogue/core/availability-store.ts";
import { pageViewerOf } from "../core/availability-page.ts";
import { withInvitationsFilter } from "../core/event-deep-link.ts";
import { calendarSettings, calendarTabs } from "../components/CalendarLaneParts.tsx";
import {
	fallbackZone,
	initialPresetOf,
	PresetLaneRows,
	presetListOf,
	presetRows,
	TimeOffManager,
} from "../components/AvailabilityPageParts.tsx";
import { newTemplateItems } from "../components/AvailabilityMenus.tsx";

/**
 * AvailabilityLane — the middle-nav lane on `/calendar?view=availability`: which template is open, and
 * the time off every template shares. The shared `MiddleLane` (Decisions #782, #785) under the same two
 * tabs as the agenda's: Templates (each a link to its own `?preset=` address, the open one on a solid
 * `--surface-2` step, and all the closed lane shows) and Time off (whole days, booked and removed here).
 * The footer is New template, which also copies the open one; Invitations, which are answered on the
 * agenda, so here it is the link to them; and Scheduling settings, where the zone and publishing live
 * (Decision #378). A right-click anywhere in the lane opens the lane's duties as a menu: New template
 * (its choices as a submenu), Book time off (which opens the Time off section on its form) and
 * Scheduling settings.
 *
 * It fetches nothing: the body island seeds the shared store from the server's read and this lane
 * renders that, the server's read covering the first frame. Below 767px the shell removes the lane
 * and the body carries the same parts.
 */
export interface AvailabilityLaneProps {
	initial: PresetListResult | null;
	presetSlug: string | null;
	/** The viewer's `org.user_preferences.locale`; the time-off calendar starts on its first day. */
	locale?: string;
}

type SectionKey = "templates" | "timeoff";

export default function AvailabilityLane(props: AvailabilityLaneProps): JSX.Element {
	const creating = useSignal(false);
	const open = useSignal<Record<SectionKey, boolean>>({ templates: true, timeoff: true });
	const laneRef = useRef<HTMLDivElement>(null);
	/** The lane's Time off form, opened by its own button or by the right-click menu. */
	const bookingTimeOff = useSignal(false);

	const toggle =
		(key: SectionKey) => () => (open.value = { ...open.value, [key]: !open.value[key] });

	const list = presetListOf(props.initial);
	const settings = list?.schedule ?? null;
	const zone = fallbackZone(settings);
	const activeId = working.value?.id ?? initialPresetOf(props.initial, props.presetSlug)?.id ??
		null;
	const templates = () => (
		<PresetLaneRows
			rows={presetRows(list)}
			activeId={activeId}
			zone={zone}
		/>
	);
	const starts: LaneCreateMenuItem[] = SCHEDULER_TEMPLATES.map((t) => ({
		key: t.key,
		label: t.name,
		icon: <Icon name="clock" />,
		onSelect: () => newPreset(t, zone),
	}));
	if (working.value) {
		starts.unshift({
			key: "copy",
			label: `Copy of ${working.value.name}`,
			icon: <Icon name="copy" />,
			onSelect: duplicateWorking,
		});
	}
	const rows: MenuItem[] = [
		{ key: "new", label: "New template", items: newTemplateItems(zone) },
		{
			key: "timeoff",
			label: "Book time off",
			disabled: !settings,
			disabledReason: "Save a template first — time off belongs to your schedule",
			command: () => {
				open.value = { ...open.value, timeoff: true };
				bookingTimeOff.value = true;
			},
		},
		{ separator: true },
		{ key: "settings", label: "Scheduling settings", command: () => openSettings("scheduling") },
	];

	return (
		<div class="cal-lanewrap" ref={laneRef}>
			<MiddleLane
				label="Availability"
				tabs={calendarTabs("availability")}
				rail={templates()}
				primary={{
					label: "New template",
					shortLabel: "New",
					menu: { open: creating, items: starts, heading: "New template" },
				}}
				secondary={{
					label: "Invitations",
					icon: <Icon name="mail" />,
					href: withInvitationsFilter("/calendar", "", true),
				}}
				settings={calendarSettings()}
				collapse={laneCollapse()}
			>
				<LaneSections>
					<LaneSection
						id="av-templates"
						icon={<Icon name="clock" />}
						label="Templates"
						open={open.value.templates}
						onToggle={toggle("templates")}
					>
						{templates()}
					</LaneSection>
					<LaneSection
						id="av-timeoff"
						icon={<Icon name="sun" />}
						label="Time off"
						open={open.value.timeoff}
						onToggle={toggle("timeoff")}
					>
						<TimeOffManager
							settings={settings}
							weekStartsOn={pageViewerOf(props.locale).weekStartsOn}
							composing={bookingTimeOff}
						/>
					</LaneSection>
				</LaneSections>
			</MiddleLane>
			<ActionMenu model={rows} surface={laneRef} aria-label="Availability lane actions" />
		</div>
	);
}
