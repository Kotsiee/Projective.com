import type { JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { type Signal, useSignal } from "@preact/signals";
import "../styles/auto-response.css";
import { Button, DateTimePicker, InputText, Select, ToggleSwitch } from "@projective/ui/fields";
import type { OptionGroup } from "@projective/ui/fields";
import { RichTextEditor } from "@projective/ui/editor";
import {
	type MessageDelta,
	messageDeltaHasMarks,
	messageDeltaText,
	normalizeMessageDelta,
} from "@projective/types/projects";
import { MessagingIcon } from "./messaging-glyphs.tsx";
import type { AutoResponseRule, AutoResponseStatus } from "../types/messaging-types.ts";

/**
 * AutoResponseEditor — the away-reply rules editor of Settings → Messaging (Decisions #151, #156,
 * #691). Each rule answers one kind of inbound message (`comms.tg_dm_auto_reply` sends it, most
 * specific rule first, once per conversation per day): a first message, a keyword, a service inquiry,
 * a product inquiry or a hiring invitation — or any message while the person is away, busy, out of
 * hours or on holiday. A rule can be limited to dates; a holiday rule needs them. The `AI-assisted`
 * flag reserves the plug-in point for a future drafter (stored, inert today). Fully controlled by the
 * parent (`rules` + `onChange`), so the section owns the single settings draft.
 *
 * Every control is a `@projective/ui` one (Decision #691): `InputText` for the name and keyword,
 * `DateTimePicker` for the window, and the compact `marks` `RichTextEditor` for the reply — the four
 * inline marks a chat message carries, stored as the plain body plus a message Delta, so the reply
 * arrives formatted exactly as a typed message would.
 */

// #region Props
export interface AutoResponseEditorProps {
	rules: AutoResponseRule[];
	onChange: (rules: AutoResponseRule[]) => void;
}
// #endregion

// #region Choices
/** One value of the "When" picker: a trigger, or `status:<condition>`. */
type WhenValue = string;

const WHEN_OPTIONS: OptionGroup[] = [
	{
		label: "When someone writes",
		items: [
			{
				value: "any",
				label: "First message",
				description: "A conversation you haven't replied in yet",
			},
			{
				value: "keyword",
				label: "A keyword",
				description: "Their message contains a word you choose",
			},
			{
				value: "service",
				label: "A service inquiry",
				description: "Someone asks about your services",
			},
			{
				value: "product",
				label: "A product inquiry",
				description: "Saved now — starts once inquiries carry their product",
			},
			{
				value: "project_invitation",
				label: "A project invitation",
				description: "A client invites you to their project",
			},
		],
	},
	{
		label: "While you're",
		items: [
			{ value: "status:away", label: "Away", description: "While your notifications are paused" },
			{
				value: "status:busy",
				label: "Busy",
				description: "During a call, event or blocked-out time",
			},
			{
				value: "status:out_of_hours",
				label: "Out of hours",
				description: "Outside your published working hours",
			},
			{ value: "status:holiday", label: "On holiday", description: "Between the dates you set" },
		],
	},
];

function whenOf(rule: AutoResponseRule): WhenValue {
	return rule.trigger === "status" && rule.statusCondition
		? `status:${rule.statusCondition}`
		: rule.trigger;
}

/** The rule fields a "When" choice sets — every other scope column cleared. */
function patchForWhen(value: WhenValue): Partial<AutoResponseRule> {
	const base: Partial<AutoResponseRule> = {
		serviceId: null,
		serviceName: null,
		productId: null,
		productName: null,
		statusCondition: null,
	};
	if (value.startsWith("status:")) {
		return {
			...base,
			trigger: "status",
			statusCondition: value.slice(7) as AutoResponseStatus,
			keyword: null,
		};
	}
	return {
		...base,
		trigger: value as AutoResponseRule["trigger"],
		keyword: value === "keyword" ? "" : null,
	};
}

/** A stored ISO instant → the picker's `Date` (this device's zone), or `null`. */
function instantToDate(iso: string | null): Date | null {
	if (!iso) return null;
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? null : date;
}

/** Two picker values that name the same minute (or are both empty). */
function sameInstant(a: Date | null, b: Date | null): boolean {
	return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

/**
 * A signal that follows a value the parent owns. The `@projective/ui` fields read a raw value once at
 * mount, so each one is bound to a signal instead, and a Discard (the draft snapping back) redraws it.
 */
function useFollowed<T>(value: T, same: (a: T, b: T) => boolean = Object.is): Signal<T> {
	const followed = useSignal(value);
	useLayoutEffect(() => {
		if (!same(followed.peek(), value)) followed.value = value;
	}, [value]);
	return followed;
}

/** A deterministic-enough id for a new rule (no `Date.now()` at module scope; fine in an event handler). */
function newRuleId(existing: AutoResponseRule[]): string {
	let n = existing.length + 1;
	while (existing.some((r) => r.id === `ar-custom-${n}`)) n++;
	return `ar-custom-${n}`;
}
// #endregion

// #region Bound controls
/** The "When" picker. */
function WhenPicker(
	props: { value: WhenValue; onChange: (value: WhenValue) => void },
): JSX.Element {
	const value = useFollowed(props.value);
	return (
		<Select
			options={WHEN_OPTIONS}
			grouping
			value={value}
			panelWidth="auto"
			aria-label="When this reply is sent"
			onValueChange={(next) => next && props.onChange(next)}
		/>
	);
}

/** A one-line text field. */
function TextField(props: {
	value: string;
	label: string;
	placeholder?: string;
	variant?: "outlined" | "transparent";
	maxLength: number;
	onChange: (value: string) => void;
}): JSX.Element {
	const value = useFollowed(props.value);
	return (
		<InputText
			value={value}
			size="sm"
			block
			variant={props.variant}
			maxLength={props.maxLength}
			placeholder={props.placeholder}
			aria-label={props.label}
			onValueChange={props.onChange}
		/>
	);
}

/** One end of the rule's window: an ISO instant in, an ISO instant (or `null`) out. */
function InstantField(props: {
	value: string | null;
	label: string;
	min?: string | null;
	required: boolean;
	describedBy: string;
	onChange: (iso: string | null) => void;
}): JSX.Element {
	const value = useFollowed(instantToDate(props.value), sameInstant);
	const min = instantToDate(props.min ?? null) ?? undefined;
	return (
		<div class="msg-ar__instant">
			<span class="msg-ar__label" aria-hidden="true">{props.label}</span>
			<DateTimePicker
				value={value}
				size="sm"
				fluid
				hour12
				showIcon
				showButtonBar
				min={min}
				required={props.required}
				placeholder="Pick a date and time"
				aria-label={props.label}
				aria-describedby={props.describedBy}
				onValueChange={(date) => props.onChange(date ? date.toISOString() : null)}
			/>
		</div>
	);
}

/**
 * The reply itself: the compact `marks` editor, seeded from the rule's Delta (or its plain body) and
 * reporting the plain body and the Delta together, derived from one normalised document so the two
 * always agree. Quill owns its DOM after mount, so a change that did NOT come from this editor — a
 * Discard — remounts it with the draft's words rather than leaving the old ones on screen.
 */
function ReplyEditor(props: {
	message: string;
	delta: MessageDelta | null | undefined;
	onChange: (message: string, delta: MessageDelta | null) => void;
}): JSX.Element {
	const emitted = useRef<string | null>(null);
	const generation = useRef(0);
	const current = `${props.message}\u0000${JSON.stringify(props.delta ?? null)}`;
	if (emitted.current !== null && emitted.current !== current) generation.current += 1;
	emitted.current = current;
	const seed = props.delta ?? (props.message ? { ops: [{ insert: props.message }] } : null);
	return (
		<RichTextEditor
			key={generation.current}
			class="msg-ar__message"
			toolbar="marks"
			delta={seed}
			minRows={3}
			placeholder="Automated reply…"
			aria-label="Auto-response message"
			onDeltaChange={(ops) => {
				const normal = normalizeMessageDelta(ops);
				const message = normal ? messageDeltaText(normal) : "";
				const delta = normal && messageDeltaHasMarks(normal) ? normal : null;
				emitted.current = `${message}\u0000${JSON.stringify(delta)}`;
				props.onChange(message, delta);
			}}
		/>
	);
}
// #endregion

export function AutoResponseEditor(props: AutoResponseEditorProps): JSX.Element {
	function update(id: string, patch: Partial<AutoResponseRule>): void {
		props.onChange(props.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
	}
	function remove(id: string): void {
		props.onChange(props.rules.filter((r) => r.id !== id));
	}
	function add(): void {
		const rule: AutoResponseRule = {
			id: newRuleId(props.rules),
			enabled: true,
			name: "New auto-response",
			trigger: "any",
			serviceId: null,
			serviceName: null,
			productId: null,
			productName: null,
			keyword: null,
			statusCondition: null,
			startsAt: null,
			endsAt: null,
			message: "",
			messageDelta: null,
			aiAssist: false,
		};
		props.onChange([...props.rules, rule]);
	}

	return (
		<div class="msg-ar">
			{props.rules.length === 0 && (
				<p class="msg-ar__empty">
					No auto-responses yet. Add one to greet new inquiries or answer while you're away.
				</p>
			)}

			{props.rules.map((rule) => {
				const holiday = rule.trigger === "status" && rule.statusCondition === "holiday";
				const windowId = `msg-ar-window-${rule.id}`;
				return (
					<div key={rule.id} class="msg-ar__rule" data-off={!rule.enabled ? "true" : undefined}>
						<div class="msg-ar__rule-head">
							<span class="msg-ar__name">
								<TextField
									value={rule.name}
									label="Rule name"
									variant="transparent"
									maxLength={120}
									onChange={(name) =>
										update(rule.id, { name })}
								/>
							</span>
							<ToggleSwitch
								value={rule.enabled}
								onValueChange={(enabled) =>
									update(rule.id, { enabled })}
								aria-label={`Enable ${rule.name}`}
							/>
							<Button
								size="sm"
								variant="text"
								severity="danger"
								iconOnly
								icon={<MessagingIcon name="trash" />}
								aria-label={`Remove ${rule.name}`}
								onClick={() =>
									remove(rule.id)}
							/>
						</div>

						<label class="msg-ar__when">
							<span class="msg-ar__label">Send this reply</span>
							<WhenPicker
								value={whenOf(rule)}
								onChange={(value) => update(rule.id, patchForWhen(value))}
							/>
						</label>

						{rule.trigger === "keyword" && (
							<TextField
								value={rule.keyword ?? ""}
								label="Keyword"
								placeholder="Keyword to match (e.g. pricing)"
								maxLength={80}
								onChange={(keyword) => update(rule.id, { keyword })}
							/>
						)}

						<fieldset class="msg-ar__window">
							<legend class="msg-ar__label">
								{holiday ? "Holiday dates" : "Only between (optional)"}
							</legend>
							<div class="msg-ar__window-fields">
								<InstantField
									value={rule.startsAt}
									label="Starts"
									required={holiday}
									describedBy={windowId}
									onChange={(startsAt) => update(rule.id, { startsAt })}
								/>
								<InstantField
									value={rule.endsAt}
									label="Ends"
									min={rule.startsAt}
									required={holiday}
									describedBy={windowId}
									onChange={(endsAt) => update(rule.id, { endsAt })}
								/>
							</div>
							<p id={windowId} class="msg-ar__hint">
								{holiday
									? "Replies go out from the first date to the last, in your time zone."
									: "Leave empty to reply whenever the rule matches."}
							</p>
						</fieldset>

						<ReplyEditor
							message={rule.message}
							delta={rule.messageDelta}
							onChange={(message, messageDelta) => update(rule.id, { message, messageDelta })}
						/>

						<label class="msg-ar__ai">
							<ToggleSwitch
								value={rule.aiAssist}
								onValueChange={(aiAssist) => update(rule.id, { aiAssist })}
								aria-label="AI-assisted"
							/>
							<span class="msg-ar__ai-label">
								<MessagingIcon name="robot" />
								AI-assisted reply
								<span class="msg-ar__ai-note">
									· drafting arrives later; your reply is sent as written
								</span>
							</span>
						</label>
					</div>
				);
			})}

			<Button
				class="msg-ar__add"
				size="sm"
				severity="neutral"
				variant="outlined"
				icon={<MessagingIcon name="compose" />}
				label="Add auto-response"
				onClick={add}
			/>
		</div>
	);
}
