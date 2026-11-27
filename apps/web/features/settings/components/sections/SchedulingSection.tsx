import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { Button, NumberInput, Select, SelectButton, ToggleSwitch } from "@projective/ui/fields";
import { InlineNotice } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import type {
	CalendarInspectMode,
	CalendarPrefs,
	EntryReminder,
	OwnerAvailability,
	OwnerCallSettings,
} from "@projective/types/scheduling";
import type { UiSettings } from "@projective/types/org";
import type { SettingsSectionDataOf } from "@projective/types/settings";
import { ProfileService } from "@features/profile/core/ProfileService.ts";
import { openStudio, presetsSaved } from "@features/catalogue/core/availability-store.ts";
import { AvailabilityModal } from "@features/calendar/components/AvailabilityModal.tsx";
import { ReminderRows } from "@features/calendar/components/EventRemindersField.tsx";
import { SettingsService } from "../../core/SettingsService.ts";
import {
	FormFooter,
	IDLE,
	type SaveState,
	SaveStatus,
	SectionHead,
	SettingsBlock,
	SettingsRow,
	useSectionDraft,
	useSynced,
} from "../SettingsParts.tsx";
import { sectionMeta } from "../../core/settings-registry.ts";
import { PaidConsultationRows } from "./scheduling/PaidConsultationRows.tsx";

/**
 * Settings → Scheduling & calls (Decision #150; PRODUCT_SPEC §Discovery & Courtesy Calls "the
 * configuration … lives under Settings"): how calendar entries open and the reminders they get
 * (Decision #388), whether clients may book a discovery call — confirmed automatically or not, with
 * or without an agenda, and the paid consultation (Decision #439, from the retired availability
 * editor) — the free courtesy call's length, weekly cap and per-person cooldown, and the buffers and
 * notice around every call.
 *
 * A `page-only` section — the contextual modal shows its status and escalates here. The weekly hours
 * come from the default availability template, which this page summarises and opens in the shared
 * availability modal; a template save re-reads them, so a later save here never writes stale hours
 * back. Saved through the editor's own route (`PUT /api/profile/[handle]/availability`, one
 * transaction in `scheduling.save_owner_availability`): the time zone and publishing travel back as
 * they were read and only `call` changes; no bands are sent, so the stored hours are kept.
 */

// #region Options
const LENGTHS = [15, 20, 30, 45, 60].map((m) => ({ value: String(m), label: `${m} minutes` }));

const NOTICE = [
	{ value: "0", label: "No minimum" },
	{ value: "60", label: "1 hour" },
	{ value: "120", label: "2 hours" },
	{ value: "240", label: "4 hours" },
	{ value: "720", label: "12 hours" },
	{ value: "1440", label: "1 day" },
	{ value: "2880", label: "2 days" },
	{ value: "10080", label: "1 week" },
];

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function clock(minute: number): string {
	return `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${
		String(minute % 60).padStart(2, "0")
	}`;
}

/** "Mon 09:00–17:00" lines for the working bands, Monday first. */
function hoursLines(availability: OwnerAvailability): string[] {
	const order = [1, 2, 3, 4, 5, 6, 0];
	return order.flatMap((day) => {
		const bands = availability.bands
			.filter((b) => b.weekday === day && b.kind === "working_hours")
			.sort((a, b) => a.startMinute - b.startMinute);
		return bands.length
			? [
				`${DAY[day]} ${
					bands.map((b) => `${clock(b.startMinute)}–${clock(b.endMinute)}`).join(", ")
				}`,
			]
			: [];
	});
}
// #endregion

// #region Bound controls
function CallSwitch(
	props: { label: string; value: boolean; descId?: string; onChange: (on: boolean) => void },
): JSX.Element {
	const sig = useSynced(props.value);
	return (
		<ToggleSwitch
			value={sig}
			aria-label={props.label}
			aria-describedby={props.descId}
			onValueChange={props.onChange}
		/>
	);
}

function CallNumber(
	props: {
		label: string;
		value: number;
		min: number;
		max: number;
		suffix: string;
		onChange: (n: number) => void;
	},
): JSX.Element {
	const sig = useSynced<number | null>(props.value);
	return (
		<NumberInput
			value={sig}
			min={props.min}
			max={props.max}
			step={1}
			suffix={props.suffix}
			aria-label={props.label}
			onValueChange={(n) =>
				props.onChange(Math.min(props.max, Math.max(props.min, Math.round(n ?? props.min))))}
		/>
	);
}

function CallSelect(
	props: {
		label: string;
		value: number;
		options: { value: string; label: string }[];
		onChange: (n: number) => void;
	},
): JSX.Element {
	const sig = useSynced<string>(String(props.value));
	return (
		<Select
			options={props.options}
			value={sig}
			aria-label={props.label}
			onValueChange={(v) => props.onChange(Number(v))}
		/>
	);
}
// #endregion

const INSPECT_MODES: { value: CalendarInspectMode; label: string }[] = [
	{ value: "panel", label: "Side panel" },
	{ value: "popover", label: "Popover" },
];

/**
 * How entries open, and the alerts every entry gets unless it sets its own. Saved as they change, like
 * the keyboard shortcuts: `ui_settings` keys with nothing to review, on any account, seller or not.
 */
function CalendarPrefsBlock({ prefs }: { prefs: CalendarPrefs | null }): JSX.Element {
	const mode = useSignal<string>(prefs?.inspectMode ?? "panel");
	const reminders = useSignal<readonly EntryReminder[]>(prefs?.reminders ?? []);
	const status = useSignal<SaveState>(IDLE);

	async function save(uiSettings: UiSettings): Promise<void> {
		status.value = { tone: "busy", text: "Saving…" };
		const res = await SettingsService.savePreferences({ uiSettings });
		status.value = res.ok && res.data.uiSettingsPersisted
			? { tone: "saved", text: "Saved." }
			: { tone: "error", text: res.message ?? "Your calendar settings couldn't be saved." };
	}

	return (
		<SettingsBlock
			anchor="calendar"
			title="Calendar"
			description="How events open on your calendar, and when you hear about them."
		>
			{prefs
				? (
					<>
						<SettingsRow
							label="Open events in"
							description="Side panel: a click fills the panel while it is open, and shows a popover while it is closed. Popover: always the essentials, over the calendar."
							control={
								<SelectButton
									size="sm"
									value={mode}
									options={INSPECT_MODES}
									aria-label="Open events in"
									onValueChange={(v) => {
										if (v) void save({ calendar_inspect_mode: v as CalendarInspectMode });
									}}
								/>
							}
						/>
						<SettingsRow
							label="Default reminders"
							description="Every event gets these unless you set its own. Sessions and calls keep their own."
							control={
								<ReminderRows
									value={reminders.value}
									onChange={(next) => {
										reminders.value = next;
										void save({ calendar_reminders: next });
									}}
								/>
							}
						/>
						<SaveStatus state={status.value} />
					</>
				)
				: <p class="stg-note">Your calendar settings couldn't be loaded just now.</p>}
		</SettingsBlock>
	);
}

export interface SchedulingSectionProps {
	data: SettingsSectionDataOf<"scheduling">;
}

export function SchedulingSection(props: SchedulingSectionProps): JSX.Element {
	const meta = sectionMeta("scheduling");
	const availability = useSignal<OwnerAvailability | null>(props.data.availability);
	const baseline = availability.value?.call ?? null;
	const { draft, dirty, set, clear } = useSectionDraft<OwnerCallSettings | null>(
		"scheduling",
		baseline,
	);
	const busy = useSignal(false);
	const status = useSignal<SaveState>(IDLE);
	const handle = props.data.handle;
	const a = availability.value;

	useSignalEffect(() => {
		if (presetsSaved.value === 0 || !handle) return;
		void ProfileService.availability(handle).then((res) => {
			if (res.ok && res.data) availability.value = res.data.availability;
		});
	});

	if (!a || !handle) {
		return (
			<div class="stg-section">
				<SectionHead title={meta.label} description={meta.description} />
				<CalendarPrefsBlock prefs={props.data.calendar} />
				<InlineNotice align="start" text="Your schedule couldn't be loaded just now." />
			</div>
		);
	}

	const c = draft.value;
	const patch = (part: Partial<OwnerCallSettings>) => c && set({ ...c, ...part });

	async function save(): Promise<void> {
		const current = availability.peek();
		if (!current || !draft.peek()) return;
		busy.value = true;
		status.value = { tone: "busy", text: "Saving…" };
		const res = await ProfileService.saveAvailability(handle!, {
			timezone: current.timezone,
			published: current.published,
			call: draft.peek(),
		});
		busy.value = false;
		if (!res.ok || !res.data) {
			status.value = {
				tone: "error",
				text: res.message ?? "Your call settings couldn't be saved.",
			};
			return;
		}
		availability.value = res.data.availability;
		clear(res.data.availability.call);
		status.value = { tone: "saved", text: "Saved." };
	}

	const lines = hoursLines(a);

	return (
		<div class="stg-section">
			<SectionHead title={meta.label} description={meta.description} />

			<SettingsBlock
				anchor="working-hours"
				title="Working hours"
				description={`${
					a.published ? "Published on your profile" : "Not published yet"
				} · Times in ${a.timezone}`}
			>
				{lines.length
					? (
						<ul class="stg-hours">
							{lines.map((line) => <li key={line} class="stg-tabular">{line}</li>)}
						</ul>
					)
					: <p class="stg-note">You haven't set any working hours yet.</p>}
				<div>
					<Button
						label="Availability templates"
						severity="neutral"
						variant="outlined"
						size="sm"
						icon={<Icon name="calendar" size="xs" />}
						aria-haspopup="dialog"
						onClick={() => void openStudio(a.timezone)}
					/>
				</div>
				<AvailabilityModal />
			</SettingsBlock>

			<CalendarPrefsBlock prefs={props.data.calendar} />

			{c === null
				? (
					<SettingsBlock anchor="calls" title="Discovery calls">
						<p class="stg-note">
							Discovery calls are for people who sell on Projective. Clients book them from your
							profile.
						</p>
					</SettingsBlock>
				)
				: (
					<>
						<SettingsBlock
							anchor="calls"
							title="Discovery calls"
							description="A short call a client books before hiring you. It's never a deliverable, and never billed unless you offer paid calls."
						>
							<SettingsRow
								label="Accept discovery calls"
								descId="stg-calls-desc"
								description="Clients can request a call inside your published hours."
								control={
									<CallSwitch
										label="Accept discovery calls"
										descId="stg-calls-desc"
										value={c.acceptsCalls}
										onChange={(acceptsCalls) => patch({ acceptsCalls })}
									/>
								}
							/>
							<div
								class="stg-subform"
								data-off={c.acceptsCalls ? undefined : "true"}
								inert={!c.acceptsCalls}
							>
								<SettingsRow
									label="Confirm bookings automatically"
									descId="stg-autoconfirm-desc"
									description="Off, you accept or decline each request yourself."
									control={
										<CallSwitch
											label="Confirm bookings automatically"
											descId="stg-autoconfirm-desc"
											value={c.autoConfirm}
											onChange={(autoConfirm) => patch({ autoConfirm })}
										/>
									}
								/>
								<SettingsRow
									label="Ask what the call is about"
									descId="stg-agenda-desc"
									description="People write a line about what they'd like to discuss when they book."
									control={
										<CallSwitch
											label="Ask what the call is about"
											descId="stg-agenda-desc"
											value={c.agendaRequired}
											onChange={(agendaRequired) => patch({ agendaRequired })}
										/>
									}
								/>
								<PaidConsultationRows call={c} patch={patch} payoutReady={props.data.payoutReady} />
							</div>
						</SettingsBlock>

						<SettingsBlock
							anchor="courtesy"
							title="Free courtesy calls"
							description="A free first call. No payment, and no verification needed to book one."
						>
							<div
								class="stg-subform"
								data-off={c.acceptsCalls ? undefined : "true"}
								inert={!c.acceptsCalls}
							>
								<SettingsRow
									label="Offer a free call"
									control={
										<CallSwitch
											label="Offer a free call"
											value={c.courtesyEnabled}
											onChange={(courtesyEnabled) => patch({ courtesyEnabled })}
										/>
									}
								/>
								<SettingsRow
									label="Length"
									control={
										<CallSelect
											label="Courtesy call length"
											value={c.courtesyDurationMinutes}
											options={LENGTHS}
											onChange={(courtesyDurationMinutes) => patch({ courtesyDurationMinutes })}
										/>
									}
								/>
								<SettingsRow
									label="Weekly limit"
									description="0 means no limit."
									control={
										<CallNumber
											label="Free calls per week"
											value={c.courtesyMaxPerWeek}
											min={0}
											max={100}
											suffix=" a week"
											onChange={(courtesyMaxPerWeek) => patch({ courtesyMaxPerWeek })}
										/>
									}
								/>
								<SettingsRow
									label="Wait before the same person books again"
									description="0 means they can book again any time."
									control={
										<CallNumber
											label="Cooldown in days"
											value={c.courtesyCooldownDays}
											min={0}
											max={365}
											suffix=" days"
											onChange={(courtesyCooldownDays) => patch({ courtesyCooldownDays })}
										/>
									}
								/>
							</div>
						</SettingsBlock>

						<SettingsBlock
							anchor="buffers"
							title="Buffers & notice"
							description="Keep breathing room around calls and decide how soon someone can book."
						>
							<div
								class="stg-subform"
								data-off={c.acceptsCalls ? undefined : "true"}
								inert={!c.acceptsCalls}
							>
								<SettingsRow
									label="Before a call"
									control={
										<CallNumber
											label="Buffer before a call, in minutes"
											value={c.bufferBeforeMinutes}
											min={0}
											max={240}
											suffix=" min"
											onChange={(bufferBeforeMinutes) => patch({ bufferBeforeMinutes })}
										/>
									}
								/>
								<SettingsRow
									label="After a call"
									control={
										<CallNumber
											label="Buffer after a call, in minutes"
											value={c.bufferAfterMinutes}
											min={0}
											max={240}
											suffix=" min"
											onChange={(bufferAfterMinutes) => patch({ bufferAfterMinutes })}
										/>
									}
								/>
								<SettingsRow
									label="Minimum notice"
									control={
										<CallSelect
											label="Minimum booking notice"
											value={c.minNoticeMinutes}
											options={NOTICE}
											onChange={(minNoticeMinutes) => patch({ minNoticeMinutes })}
										/>
									}
								/>
								<SettingsRow
									label="Book up to"
									control={
										<CallNumber
											label="How far ahead calls can be booked, in days"
											value={c.maxAdvanceDays}
											min={1}
											max={365}
											suffix=" days ahead"
											onChange={(maxAdvanceDays) => patch({ maxAdvanceDays })}
										/>
									}
								/>
							</div>
						</SettingsBlock>

						<FormFooter
							dirty={dirty}
							busy={busy.value}
							state={status.value}
							onSave={save}
							onDiscard={() => {
								clear(availability.peek()?.call ?? null);
								status.value = IDLE;
							}}
						/>
					</>
				)}
		</div>
	);
}
