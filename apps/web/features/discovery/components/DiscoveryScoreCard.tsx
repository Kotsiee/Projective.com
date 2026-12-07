import type { JSX } from "preact";
import { MetaLine } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import { DISCOVERY_SCORE_MAX, DISCOVERY_SETUP_POINTS } from "@projective/types/explore";
import {
	DISCOVERY_SCORE_TITLE,
	INSIGHTS_TITLE,
	RULES_TITLE,
	SCORE_COMPLETE_LINE,
	type ScoreCardModel,
	type ScoreRow,
	type ScoreRowSection,
} from "../core/score-model.ts";
import { DiscoveryChecklistRow } from "./DiscoveryChecklistRow.tsx";
import { DiscoveryStepGroup } from "./DiscoveryStepGroup.tsx";

/**
 * DiscoveryScoreCard — a seller's own Discovery Score (Decision #675): one earned 0–100 score for a
 * solo freelancer or a team, in place of the setup checklist, Discovery Readiness and the account
 * popover's profile-setup ring. Owner-only: Home's Overview, the owner's own profile and a team
 * console's Overview mount it; no public card or Explore surface renders a score.
 *
 * One unboxed region (§B.9). The score in the display register (`tabular-nums`) with its tier and the
 * week's change as MetaLine text, then a two-segment `--primary` bar — setup (0–40) and growth
 * (40–100) — whose break is the 40 mark where setup completes (the curated rails open at the Emerging
 * floor, 50). Then the rows, each the house `ChecklistRow` (the only boxed things here, because they
 * are controls):
 *  - **setup** — the Phase 1 steps with their points, open ones first (Decision #689): what setup
 *    still needs, a set of alternatives under "Any one of these finishes setup" (a freelancer's
 *    first service, product and proposal), alternatives left over as "Extra points", and the steps
 *    already done LAST under a muted "Completed" divider — greyed, static, no chevron;
 *  - **growth** — "Momentum & score insights": any first offer still open (extra points), the three
 *    highest-impact open signals, and what each factor earns behind a disclosure.
 * A freelancer's gate conditions no step carries (availability, a public profile) are one calm tonal
 * line with its single way forward.
 */
export interface DiscoveryScoreCardProps {
	/** The card's model, or `null` when the read failed (`note` then says so). */
	model: ScoreCardModel | null;
	/** The read's own sentence, shown in place of the body when `model` is `null`. */
	note?: string | null;
	/** The section's id — the deep-link target (`discovery-score` on Home). */
	id?: string;
	/** The heading's id; the section is labelled by it. */
	titleId: string;
	/** `fill` where this card owns the page's one fill; `quiet` where the host already holds it. */
	emphasis: "fill" | "quiet";
	/**
	 * Whether the card draws its own section header. A host that already names it (the modal's own
	 * title, Decision #687) passes `false`; the section is then labelled by `titleId` in that host.
	 */
	heading?: boolean;
	/** Called when any row or part is followed (the modal closes so its destination is in view). */
	onNavigate?: () => void;
	/** The id of the composite step to open on first paint (the strip's next step's group). */
	openGroup?: string | null;
	/** Draw the four phases under the scale (the full modal, Decision #690). */
	journey?: boolean;
	class?: string;
}

export function DiscoveryScoreCard(props: DiscoveryScoreCardProps): JSX.Element | null {
	const { model, note, id, titleId, emphasis, onNavigate, heading = true } = props;
	if (!model && !note) return null;
	const className = props.class ? `discovery-score ${props.class}` : "discovery-score";
	return (
		<section
			id={id}
			class={className}
			aria-labelledby={heading ? titleId : undefined}
			aria-label={heading ? undefined : DISCOVERY_SCORE_TITLE}
			data-phase={model?.phase ?? "unavailable"}
		>
			{heading
				? <h2 id={titleId} class="discovery-score__title">{DISCOVERY_SCORE_TITLE}</h2>
				: null}
			{!model ? <p class="discovery-score__note" role="status">{note}</p> : (
				<>
					<div class="discovery-score__headline">
						<p class="discovery-score__figure">
							<span class="discovery-score__value">{model.score}</span>
							<span class="discovery-score__max">/ {DISCOVERY_SCORE_MAX}</span>
						</p>
						<MetaLine
							class="discovery-score__meta"
							items={[
								model.tierName,
								model.delta && { text: model.delta, tabular: true },
								model.rail,
							]}
						/>
					</div>
					<div
						class="discovery-score__bar"
						role="meter"
						aria-label={DISCOVERY_SCORE_TITLE}
						aria-valuemin={0}
						aria-valuemax={DISCOVERY_SCORE_MAX}
						aria-valuenow={model.score}
						aria-valuetext={model.valueText}
						style={styleVars({
							"--ds-setup": `${model.bar.setup}%`,
							"--ds-growth": `${model.bar.growth}%`,
						})}
					>
						<span class="discovery-score__segment discovery-score__segment--setup" />
						<span class="discovery-score__segment discovery-score__segment--growth" />
					</div>
					<p class="discovery-score__scale" aria-hidden="true">
						<span>Setup</span>
						<span class="discovery-score__mark">
							<span>{DISCOVERY_SETUP_POINTS} · Growth</span>
							<span>{DISCOVERY_SCORE_MAX}</span>
						</span>
					</p>
					{props.journey ? <JourneyList model={model} /> : null}
					{model.unlock ? <p class="discovery-score__unlock">{model.unlock}</p> : null}
					{model.gate && (
						<div class="discovery-score__gate" role="note">
							<Icon
								name="shield-check"
								size="sm"
								class="discovery-score__gate-icon"
								aria-hidden="true"
							/>
							<p class="discovery-score__gate-text">{model.gate.text}</p>
							{model.gate.cta && (
								<Button
									href={model.gate.cta.href}
									onClick={onNavigate}
									size="sm"
									label={model.gate.cta.label}
									class="discovery-score__cta"
									{...(emphasis === "fill" && model.phase === "growth"
										? { severity: "primary" as const }
										: { variant: "text" as const, severity: "primary" as const })}
								/>
							)}
						</div>
					)}
					{model.phase === "setup"
						? (
							<div class="discovery-score__steps">
								{model.sections.map((section) => (
									<SetupSection
										key={section.id}
										section={section}
										openGroup={props.openGroup ?? null}
										onNavigate={onNavigate}
									/>
								))}
							</div>
						)
						: (
							<div class="discovery-score__insights">
								<h3 class="discovery-score__sub">{INSIGHTS_TITLE}</h3>
								{model.complete
									? <p class="discovery-score__done">{SCORE_COMPLETE_LINE}</p>
									: (
										<ol class="ui-checklist" aria-label="Top growth actions">
											{model.rows.map((row) => (
												<DiscoveryChecklistRow key={row.id} row={row} onNavigate={onNavigate} />
											))}
										</ol>
									)}
							</div>
						)}
					<ScoringRules model={model} />
				</>
			)}
		</section>
	);
}

/**
 * The four phases (Decision #690), in the full view only: `Phase 2 · Profile & trust`, then its state
 * as meta text (`1 of 3 done`, `Opens after Phase 2`). Read-only, so never boxed — a marker, the
 * phase in the body register, its note in the meta register; the current phase is the one
 * `aria-current="step"`.
 */
function JourneyList({ model }: { model: ScoreCardModel }): JSX.Element {
	return (
		<ol class="discovery-journey" aria-label="Your phases">
			{model.journey.map((step) => (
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

/**
 * `How scoring works` (Decision #690): the rules, one sentence each, then what each growth factor
 * earns — behind one disclosure, in both phases, so the score is never a mystery and never in the way.
 */
function ScoringRules({ model }: { model: ScoreCardModel }): JSX.Element {
	return (
		<details class="discovery-score__factors">
			<summary class="discovery-score__summary">{RULES_TITLE}</summary>
			<ul class="discovery-score__rules">
				{model.rules.map((rule) => <li key={rule} class="discovery-score__rule">{rule}</li>)}
			</ul>
			{model.factors.length > 0
				? (
					<ul class="discovery-score__factor-list" aria-label="What each factor earns">
						{model.factors.map((factor) => (
							<li key={factor.id} class="discovery-score__factor">
								<span>{factor.title}</span>
								<span class="discovery-score__factor-figure">{factor.figure}</span>
							</li>
						))}
					</ul>
				)
				: null}
		</details>
	);
}

/** A step as its row: an open composite step is the accordion; anything else the plain row. */
function StepRow(
	{ row, openGroup, onNavigate }: {
		row: ScoreRow;
		openGroup: string | null;
		onNavigate?: () => void;
	},
): JSX.Element {
	return !row.done && row.parts.length > 0
		? (
			<DiscoveryStepGroup
				row={row}
				defaultOpen={openGroup === row.id}
				onNavigate={onNavigate}
			/>
		)
		: <DiscoveryChecklistRow row={row} onNavigate={onNavigate} />;
}

/**
 * One run of the setup list (Decision #689): its muted divider — a hairline either side of the label
 * in the meta register, never a box (§B.4) — then its rows. The `Completed` run is greyed and static.
 */
function SetupSection(
	{ section, openGroup, onNavigate }: {
		section: ScoreRowSection;
		openGroup: string | null;
		onNavigate?: () => void;
	},
): JSX.Element {
	const label = section.label ?? "Setup steps";
	return (
		<div class="discovery-score__run" data-run={section.id}>
			{section.label
				? (
					<p class="discovery-score__divider" aria-hidden="true">
						<span class="discovery-score__divider-label">{section.label}</span>
					</p>
				)
				: null}
			<ol class="ui-checklist" aria-label={label}>
				{section.rows.map((row) => (
					<StepRow key={row.id} row={row} openGroup={openGroup} onNavigate={onNavigate} />
				))}
			</ol>
		</div>
	);
}
