import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import "@web/features/shell/styles/status-picker.css";
import {
	manualStatusStands,
	PRESENCE_NOTE_MAX,
	PRESENCE_STATUS_HINT,
	PRESENCE_STATUS_LABEL,
	PRESENCE_STATUSES,
	PRESENCE_SYNC_LABEL,
	type PresenceDocument,
	type PresenceStatus,
	syncsWithCalendar,
} from "@projective/types/org";
import type { ProfileHours } from "@projective/types/profile";
import { StatusDot } from "@projective/ui/display";
import { InputText, Select, ToggleSwitch } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import {
	ownStatusReading,
	type PresenceLoad,
	statusAt,
	type StatusReading,
	statusSentence,
	untilLabel,
} from "@web/features/shell/core/account-setup.ts";
import { myPresence, savePresence } from "@web/features/shell/core/presence-state.ts";

// #region Clear after
/**
 * When a hand-set status lapses, as the picker offers it: back to the calendar while synced, else to
 * Available. "Don't clear" keeps it until changed, and so turns the sync off (Decision #718).
 */
export type ClearAfter = "never" | "30m" | "1h" | "4h" | "today" | "week";

const CLEAR_AFTER_OPTIONS: { value: ClearAfter; label: string }[] = [
	{ value: "never", label: "Don't clear" },
	{ value: "30m", label: "30 minutes" },
	{ value: "1h", label: "1 hour" },
	{ value: "4h", label: "4 hours" },
	{ value: "today", label: "Today" },
	{ value: "week", label: "This week" },
];

/**
 * The moment a choice clears at, in the reader's own day: `today` is the end of the local day, `week`
 * the end of the coming Sunday (never more than a week away). `null` for "Don't clear".
 */
export function clearAfterAt(choice: ClearAfter, now: number): string | null {
	const minutes = { "30m": 30, "1h": 60, "4h": 240 } as Record<string, number>;
	if (choice === "never") return null;
	if (minutes[choice]) return new Date(now + minutes[choice] * 60_000).toISOString();
	const end = new Date(now);
	end.setHours(23, 59, 0, 0);
	if (choice === "week") end.setDate(end.getDate() + ((7 - end.getDay()) % 7));
	return end.toISOString();
}
// #endregion

// #region Reading
/** The status the owner's own surfaces draw, from the store over the read their host holds. */
export function ownStatus(
	hours: ProfileHours | null,
	presence: PresenceDocument | null | undefined,
	now: number,
	load?: PresenceLoad | null,
): StatusReading | null {
	return statusAt(hours, presence, now, load);
}

export { statusSentence };
// #endregion

// #region Trigger
/** Props for {@link UserStatusTrigger}. */
export interface UserStatusTriggerProps {
	reading: StatusReading | null;
	/** Whether other people see the status; a hidden one says so under it. */
	shown: boolean;
	onClick: (event: JSX.TargetedMouseEvent<HTMLButtonElement>) => void;
	class?: string;
}

/**
 * The compact trigger: the status now (dot · name · when it changes, the note under it) as one row
 * that opens the picker. There is always a status to name: Available when nothing says otherwise.
 * The account menu's row and anywhere else a full picker would not fit.
 */
export function UserStatusTrigger(props: UserStatusTriggerProps): JSX.Element {
	const { shown } = props;
	const reading = ownStatusReading(props.reading);
	const sub = [reading.note, shown ? null : "Hidden from others"].filter(Boolean).join(
		" · ",
	);
	return (
		<button
			type="button"
			class={`shell-status-trigger${props.class ? ` ${props.class}` : ""}`}
			aria-label={`Status: ${statusSentence(reading)}${
				shown ? "" : ", hidden from others"
			}. Change status`}
			onClick={props.onClick}
		>
			<StatusDot status={reading.tone} />
			<span class="shell-status-trigger__text">
				<span class="shell-status-trigger__line">
					{reading.label}
					{reading.next ? <span class="shell-status-trigger__edge">· {reading.next}</span> : null}
				</span>
				{sub ? <span class="shell-status-trigger__sub">{sub}</span> : null}
			</span>
			<Icon name="chevron-right" size="sm" class="shell-status-trigger__chevron" />
		</button>
	);
}
// #endregion

// #region Picker
/** Props for {@link UserStatusPicker}. */
export interface UserStatusPickerProps {
	/** The published working hours, so the sync switch can say what it reads now. */
	hours: ProfileHours | null;
	/** The held load (a seller's), which the sync reads Busy from at the soft cap. */
	load?: PresenceLoad | null;
	/** `menu`: the account menu's Status view or a popover. `page`: Settings → Profile. */
	density?: "menu" | "page";
	/** A prefix for the ids the fields' descriptions hang off, unique per host on the page. */
	idPrefix: string;
	/** The clock; a host that ticks passes its own so the picker agrees with the dot. */
	now?: number;
}

/**
 * UserStatusPicker — a person's status (Decisions #701, #718): first the "Sync with calendar & working
 * hours" switch, saying what the sync reads now; then the five statuses — Available · Busy · Tentative ·
 * Focus / Do not disturb · Not working — each with its dot and what it tells people, the one showing
 * now checked; a short note; when a hand-set status clears; and "Show status publicly". Picking a
 * status while synced holds it over the sync until it clears; "Don't clear" turns the sync off. Every change is written at once
 * through the shared store ({@link savePresence}), so the header dot, the account menu, `/home` and
 * Settings agree without a reload.
 *
 * The list is a radio group with one tab stop: the arrows move and pick, as a native radio set does.
 */
export function UserStatusPicker(props: UserStatusPickerProps): JSX.Element {
	const { hours, load, density = "menu", idPrefix } = props;
	const now = props.now ?? Date.now();
	const doc = myPresence.value;
	const synced = syncsWithCalendar(doc);
	const standing = manualStatusStands(doc, now);
	// The status showing now is the one checked: hand-set, or what the sync reads.
	const reading = ownStatusReading(statusAt(hours, doc, now, load));
	const status: PresenceStatus = reading.tone === "away" ? "not_working" : reading.tone;
	const shown = doc?.showAvailabilityStatus ?? true;
	const list = useRef<HTMLDivElement>(null);
	const message = useSignal<{ tone: "error" | "saved"; text: string } | null>(null);
	const clearAfter = useSignal<ClearAfter>("never");
	const note = useSignal(doc?.availabilityNote ?? "");
	const shownBound = useSignal(shown);
	if (shownBound.peek() !== shown) shownBound.value = shown;
	const syncBound = useSignal(synced);
	if (syncBound.peek() !== synced) syncBound.value = synced;

	// What the sync would read right now, ignoring a hand-set status: the switch's own words.
	const syncReading = ownStatusReading(statusAt(
		hours,
		doc
			? { ...doc, availabilityUntil: null, availabilityNote: null, autoFromCalendar: true }
			: null,
		now,
		load,
	));
	const standingUntil = standing && doc?.availabilityUntil
		? Date.parse(doc.availabilityUntil)
		: null;

	async function write(patch: Parameters<typeof savePresence>[0]): Promise<void> {
		message.value = null;
		const refused = await savePresence(patch);
		message.value = refused ? { tone: "error", text: refused } : null;
	}

	function pick(next: PresenceStatus): void {
		// Re-picking the status that already stands by hand changes nothing; picking the one the sync
		// reads holds it over the sync.
		if (next === status && standing) return;
		void write({
			availabilityStatus: next,
			availabilityUntil: clearAfterAt(clearAfter.peek(), Date.now()),
		});
	}

	function setSync(on: boolean): void {
		// Off, the status showing now is kept as the one that stands; on, the calendar takes over.
		void write(
			on || standing
				? { autoFromCalendar: on }
				: { autoFromCalendar: false, availabilityStatus: status, availabilityUntil: null },
		);
	}

	function onKeyDown(e: JSX.TargetedKeyboardEvent<HTMLButtonElement>, index: number): void {
		const step = e.key === "ArrowDown" || e.key === "ArrowRight"
			? 1
			: e.key === "ArrowUp" || e.key === "ArrowLeft"
			? -1
			: 0;
		const count = PRESENCE_STATUSES.length;
		const target = e.key === "Home"
			? 0
			: e.key === "End"
			? count - 1
			: step
			? (index + step + count) % count
			: -1;
		if (target < 0) return;
		e.preventDefault();
		pick(PRESENCE_STATUSES[target]);
		list.current?.querySelectorAll<HTMLButtonElement>("[role=radio]")[target]?.focus();
	}

	function commitNote(): void {
		const next = note.peek().trim();
		if (next === (doc?.availabilityNote ?? "")) return;
		void write({ availabilityNote: next || null });
	}

	const clearBound = useSignal<string>(clearAfter.value);
	const clearOptions = standingUntil !== null && Number.isFinite(standingUntil)
		? [{ value: "set", label: untilLabel(standingUntil, now) }, ...CLEAR_AFTER_OPTIONS]
		: CLEAR_AFTER_OPTIONS;
	const clearValue = standingUntil !== null ? "set" : clearAfter.value;
	if (clearBound.peek() !== clearValue) clearBound.value = clearValue;

	return (
		<div class="shell-status" data-density={density}>
			<div class="shell-status__share shell-status__sync">
				<span class="shell-status__share-text">
					<span class="shell-status__name" aria-hidden="true">{PRESENCE_SYNC_LABEL}</span>
					<span class="shell-status__hint" id={`${idPrefix}-sync-desc`}>
						{synced
							? `Now: ${[syncReading.label, syncReading.next].filter(Boolean).join(" · ")}${
								standing ? ", once your status clears" : ""
							}`
							: "Off: your status stays as you set it."}
					</span>
				</span>
				<ToggleSwitch
					value={syncBound}
					aria-label={PRESENCE_SYNC_LABEL}
					aria-describedby={`${idPrefix}-sync-desc`}
					onValueChange={(on) => setSync(on)}
				/>
			</div>

			<div
				class="shell-status__list"
				role="radiogroup"
				aria-label="Status"
				ref={list}
			>
				{PRESENCE_STATUSES.map((value, index) => {
					const checked = value === status;
					const tone = value;
					const hint = PRESENCE_STATUS_HINT[value];
					return (
						<button
							key={value}
							type="button"
							role="radio"
							class="shell-status__option"
							aria-checked={checked ? "true" : "false"}
							tabIndex={checked ? 0 : -1}
							onClick={() => pick(value)}
							onKeyDown={(e) => onKeyDown(e, index)}
						>
							<StatusDot status={tone} />
							<span class="shell-status__text">
								<span class="shell-status__name">{PRESENCE_STATUS_LABEL[value]}</span>
								<span class="shell-status__hint">{hint}</span>
							</span>
							{checked ? <Icon name="check" size="sm" class="shell-status__check" /> : <span />}
						</button>
					);
				})}
			</div>

			<div class="shell-status__fields">
				<label class="shell-status__field">
					<span class="shell-status__label">Note</span>
					<InputText
						size="sm"
						fluid
						value={note}
						maxLength={PRESENCE_NOTE_MAX}
						placeholder="Like “Back after lunch”"
						aria-describedby={`${idPrefix}-note-desc`}
						enterKeyHint="done"
						onBlur={commitNote}
						onKeyDown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								commitNote();
							}
						}}
					/>
					<span class="ui-visually-hidden" id={`${idPrefix}-note-desc`}>
						Shown under your status, up to {PRESENCE_NOTE_MAX} characters.
					</span>
				</label>
				<div class="shell-status__field">
					<span class="shell-status__label" aria-hidden="true">Clear after</span>
					<Select
						size="sm"
						fluid
						value={clearBound}
						options={clearOptions}
						aria-label="Clear after"
						onValueChange={(next) => {
							if (!next || next === "set") return;
							clearAfter.value = next as ClearAfter;
							// It applies to the status standing by hand, or to the next one picked.
							if (standing) {
								void write({ availabilityUntil: clearAfterAt(next as ClearAfter, Date.now()) });
							}
						}}
					/>
				</div>
			</div>

			<div class="shell-status__share">
				<span class="shell-status__share-text">
					<span class="shell-status__name" aria-hidden="true">Show status publicly</span>
					<span class="shell-status__hint" id={`${idPrefix}-share-desc`}>
						{shown
							? "People who open your profile see your status and note."
							: "Hidden: only you see it, on your own pages."}
					</span>
				</span>
				<ToggleSwitch
					value={shownBound}
					aria-label="Show status publicly"
					aria-describedby={`${idPrefix}-share-desc`}
					onValueChange={(on) => void write({ showAvailabilityStatus: on })}
				/>
			</div>

			<p class="shell-status__note" role="status" data-tone={message.value?.tone}>
				{message.value?.text ?? ""}
			</p>
		</div>
	);
}
// #endregion
