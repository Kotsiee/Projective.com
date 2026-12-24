import type { JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { useComputed } from "@preact/signals";
import {
	Button,
	formatSplitPercent,
	InlineEdit,
	type InlineEditField,
	NumberInput,
	ToggleSwitch,
} from "@projective/ui/fields";
import { MoneyView } from "@projective/ui/display/money";
import { Tooltip } from "@projective/ui/feedback";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { Icon } from "@projective/ui/icons";
import { currencyExponent, formatMoney, toMinorUnits } from "@projective/types/finance";
import { STAGE_PRICE_LOCK_REASON } from "../../types/projects-types.ts";
import type { StageSetup } from "../../types/projects-types.ts";
import { setupDraft } from "../../core/setup-store.ts";
import type { StageSplit } from "../../hooks/useStageSplit.ts";
import { minorUnit, MONEY_FIELD, toMajor } from "./setup-format.ts";

/**
 * SetupStageHeader — the controls a stage carries in its own accordion header (Decision #796): whether
 * it is the client side's own work, its amount and share of the total (each its own input where it
 * stands), and whether its price is held.
 *
 * They are siblings of the row's expand button and never inside it, so each is a control of its own.
 * The figures read the drag in progress through `split.live()`, which redraws them and nothing else in
 * the row.
 */

// #region Tones
/** How many tones the bar and the stage numbers cycle through (`--psu-tone-*`, project-setup.css). */
const STAGE_TONE_COUNT = 6;

/** The bar's tones by token name, in the order its segments and the stage numbers take them. */
export const STAGE_TONES: readonly string[] = Array.from(
	{ length: STAGE_TONE_COUNT },
	(_, i) => `--psu-tone-${i + 1}`,
);

/** Which tone the split's `index`-th stage wears, `1`-based, for `data-tone`. */
export function stageTone(index: number): number {
	return (index % STAGE_TONE_COUNT) + 1;
}
// #endregion

// #region Figures
/** The box a figure turns into: focused and selected on arrival, committed on Enter or on leaving. */
function FigureField(
	{ field, label, value, currency }: {
		field: InlineEditField;
		label: string;
		value: number;
		/** The amount's currency; absent for the share, which is a percentage. */
		currency?: string;
	},
): JSX.Element {
	const ref = useRef<HTMLSpanElement>(null);

	useLayoutEffect(() => {
		const input = ref.current?.querySelector("input");
		if (!input) return;
		input.focus();
		// After the render that focus queues: the box swaps its formatted text for the bare figure there.
		queueMicrotask(() => input.select());
	}, []);

	const shared = {
		value,
		onValueChange: (next: number | null) => (field.draft.value = String(next ?? 0)),
		size: "sm" as const,
		fluid: true,
		hideSteppers: true,
		enableIconScrub: false,
		min: 0,
		"aria-label": label,
	};
	return (
		<span
			ref={ref}
			class="psu-figure__field"
			// The box settles its own draft first; both of these reach it on the way up.
			onKeyDown={(event) => {
				if (event.key !== "Enter") return;
				event.preventDefault();
				field.commit();
			}}
			onFocusOut={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) field.commit();
			}}
		>
			{currency === undefined
				? (
					<NumberInput
						{...shared}
						max={100}
						maxFractionDigits={2}
						arrowBounds={false}
						suffix="%"
					/>
				)
				: (
					<NumberInput
						{...MONEY_FIELD}
						{...shared}
						currency={currency}
						maxFractionDigits={currencyExponent(currency)}
						minFractionDigits={currencyExponent(currency)}
						precisionStep={minorUnit(currency)}
					/>
				)}
		</span>
	);
}

/**
 * A stage's amount and its share of the total, each turning into its own input where it stands. A
 * staffed stage's price is frozen, so its figures are text. The share is dropped for a lone paid stage,
 * which is always the whole, and is text until there is a total to be a share of.
 */
export function StageFigures(
	{ split, index, name, currency }: {
		split: StageSplit;
		/** The stage's place in `split.stages`. */
		index: number;
		name: string;
		currency: string;
	},
): JSX.Element {
	const stage = split.stages[index];
	const live = split.live();
	const amount = live.amounts[index];
	const share = live.shares[index];
	const major = toMajor(amount, currency) ?? 0;

	return (
		<div class="psu-figures">
			<InlineEdit
				class="psu-figure psu-figure--amount"
				label={`Edit the price of ${name}`}
				value={String(major)}
				editable={!stage.locked}
				displayAs="span"
				display={<MoneyView minor={amount} currency={currency} exact />}
				renderField={(field) => (
					<FigureField field={field} label={`Price of ${name}`} value={major} currency={currency} />
				)}
				onCommit={(next) => {
					const minor = toMinorUnits(Number(next), currency);
					if (minor !== null) split.setAmount(stage.id, minor);
				}}
			/>
			{split.shared && (
				<>
					<span class="psu-figures__dot" aria-hidden="true">·</span>
					<InlineEdit
						class="psu-figure psu-figure--share"
						label={`Edit the share of ${name}`}
						value={String(share / 100)}
						editable={!stage.locked && split.total > 0}
						displayAs="span"
						display={formatSplitPercent(share)}
						renderField={(field) => (
							<FigureField field={field} label={`Share of ${name}`} value={share / 100} />
						)}
						onCommit={(next) => split.setShare(stage.id, Math.round(Number(next) * 100))}
					/>
				</>
			)}
		</div>
	);
}
// #endregion

// #region Hold
const HOLD_OFF = { severity: "neutral", variant: "outlined" } as const;
const HOLD_ON = { severity: "primary", variant: "filled" } as const;

/**
 * Hold a stage at its price while the others share the rest. A staffed stage is held for good: the
 * button stays reachable, so its reason can be read, and does nothing.
 */
export function StageHold(
	{ split, index, name, currency }: {
		split: StageSplit;
		index: number;
		name: string;
		currency: string;
	},
): JSX.Element {
	const mask = useMaskFigures();
	const stage = split.stages[index];
	const hint = stage.locked
		? STAGE_PRICE_LOCK_REASON
		: stage.held
		? "Release hold"
		: "Hold stage price";
	return (
		<Tooltip content={hint}>
			<Button
				{...(stage.held ? HOLD_ON : HOLD_OFF)}
				iconOnly
				rounded
				size="sm"
				icon={<Icon name={stage.held ? "lock" : "unlock"} size="xs" />}
				aria-label={`Hold ${name} at ${mask(formatMoney(stage.amount, currency))}`}
				aria-pressed={stage.held ? "true" : "false"}
				aria-disabled={stage.locked ? "true" : undefined}
				onClick={() => {
					if (!stage.locked) split.hold(stage.id, !stage.held);
				}}
			/>
		</Tooltip>
	);
}
// #endregion

// #region Personal
/**
 * Mark a stage as the client side's own work (Decision #779): no price, no fees and nobody hired. Bound
 * to the draft rather than seeded from it, so a Discard or a template moves the switch too.
 */
export function StagePersonalSwitch(
	{ stage, itemLabel, onChange }: {
		stage: StageSetup;
		itemLabel: string;
		onChange: (personal: boolean) => void;
	},
): JSX.Element {
	const on = useComputed(() =>
		(setupDraft.value?.stages.find((row) => row.id === stage.id) ?? stage).personal === true
	);
	// Fixed once anything has happened on the saved stage — the database's `fn_stage_has_history`.
	const fixed = stage.slug !== null && !stage.removable;
	return (
		<Tooltip
			content={fixed
				? `Work has started on this ${itemLabel}, so this is fixed.`
				: `Your own ${itemLabel}: no price, no fees and nobody hired.`}
			delay="slow"
		>
			<ToggleSwitch
				class="psu-stage__personal"
				size="sm"
				label="Personal"
				aria-label={`Personal ${itemLabel}: ${stage.name || "untitled"}`}
				value={on}
				disabled={fixed}
				onValueChange={onChange}
			/>
		</Tooltip>
	);
}
// #endregion
