import type { ComponentChildren, JSX } from "preact";
import { MetaLine, type MetaLineProps } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import type { JourneyEntry, PhaseSegment } from "../core/score-model.ts";

export type { JourneyEntry, PhaseSegment };

/**
 * ScoreParts — the pieces every score breakdown is built from (Decision #716), so a person's and a
 * team's Discovery Score and a business's Readiness Score are one layout rather than three lookalikes:
 * the figure, a phase bar, the phase list and a labelled run of step rows. Each is unboxed (§B.4), and
 * the house `ChecklistRow`s inside a run are the only bordered things, because they are controls.
 */

// #region The figure
/** `70 / 100` in the display register, then its facts as MetaLine text. */
export function ScoreFigure(
	{ score, max, meta }: { score: number; max: number; meta: MetaLineProps["items"] },
): JSX.Element {
	return (
		<div class="discovery-score__headline">
			<p class="discovery-score__figure">
				<span class="discovery-score__value">{score}</span>
				<span class="discovery-score__max">/ {max}</span>
			</p>
			<MetaLine class="discovery-score__meta" items={meta} />
		</div>
	);
}
// #endregion

// #region The phase bar
/**
 * A meter split into one `--primary` segment per phase, each as wide as the phase's points. A
 * business's Readiness Score is drawn as Brand · Team · Trust & money · Go live. The phase list
 * underneath names the segments, so the bar carries no labels of its own.
 */
export function PhaseBar(
	{ label, value, max, valueText, segments }: {
		label: string;
		value: number;
		max: number;
		valueText: string;
		segments: readonly PhaseSegment[];
	},
): JSX.Element {
	return (
		<div
			class="discovery-score__bar discovery-score__bar--phases"
			role="meter"
			aria-label={label}
			aria-valuemin={0}
			aria-valuemax={max}
			aria-valuenow={value}
			aria-valuetext={valueText}
		>
			{segments.map((s) => (
				<span
					key={s.id}
					class="discovery-score__segment discovery-score__segment--phase"
					data-phase={s.id}
					style={styleVars({ "--ds-weight": String(s.weight), "--ds-fill": `${s.fill}%` })}
				/>
			))}
		</div>
	);
}
// #endregion

// #region The phase list
/**
 * The phases (Decision #690), read-only so never boxed: a marker (a check once done, a lock while out
 * of sight, a dot on the current phase), `Phase 2 · Profile & trust` in the body register and its
 * note as meta (`1 of 3 done`, `Opens after Phase 2`). The current phase is `aria-current="step"`.
 */
export function JourneyList(
	{ steps, label = "Your phases" }: { steps: readonly JourneyEntry[]; label?: string },
): JSX.Element {
	return (
		<ol class="discovery-journey" aria-label={label}>
			{steps.map((step) => (
				<li
					key={step.id}
					class="discovery-journey__phase"
					data-state={step.state}
					aria-current={step.state === "current" ? "step" : undefined}
				>
					<span class="discovery-journey__marker" aria-hidden="true">
						{step.state === "done"
							? <Icon name="check" size="xs" />
							: step.state === "locked"
							? <Icon name="lock" size="xs" />
							: null}
					</span>
					<span class="discovery-journey__name">
						<span class="discovery-journey__n">{step.phase}</span> {step.label}
					</span>
					<span class="discovery-journey__note">{step.note}</span>
				</li>
			))}
		</ol>
	);
}
// #endregion

// #region A run of rows
/**
 * One run of the step list (Decision #689): its muted divider, which is a hairline either side of the
 * label in the meta register and never a box, then its rows in the house `.ui-checklist`. The
 * `Completed` run (`id="done"`) is greyed and static.
 */
export function ScoreRun(
	{ id, label, listLabel, children }: {
		id: string;
		/** The divider's words; `null` for the first, unlabelled run. */
		label: string | null;
		/** The list's accessible name. */
		listLabel: string;
		children: ComponentChildren;
	},
): JSX.Element {
	return (
		<div class="discovery-score__run" data-run={id}>
			{label
				? (
					<p class="discovery-score__divider" aria-hidden="true">
						<span class="discovery-score__divider-label">{label}</span>
					</p>
				)
				: null}
			<ol class="ui-checklist" aria-label={listLabel}>{children}</ol>
		</div>
	);
}
// #endregion
