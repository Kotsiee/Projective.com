import type { JSX } from "preact";
import { MetaLine } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import { DISCOVERY_SCORE_MAX, DISCOVERY_SETUP_POINTS } from "@projective/types/explore";
import {
	DISCOVERY_SCORE_TITLE,
	INSIGHTS_TITLE,
	SCORE_COMPLETE_LINE,
	type ScoreCardModel,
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
 * floor, 50, ten growth points on). Then the rows, each the house
 * `ChecklistRow` (the only boxed things here, because they are controls):
 *  - **setup** — the four Phase 1 steps with their points;
 *  - **growth** — "Momentum & score insights": the three highest-impact open signals, and what each
 *    factor earns behind a disclosure.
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
							<ol class="ui-checklist" aria-label="Setup steps">
								{model.rows.map((row) =>
									row.parts.length > 0
										? (
											<DiscoveryStepGroup
												key={row.id}
												row={row}
												defaultOpen={props.openGroup === row.id}
												onNavigate={onNavigate}
											/>
										)
										: (
											<DiscoveryChecklistRow
												key={row.id}
												row={row}
												emphasis={emphasis}
												onNavigate={onNavigate}
											/>
										)
								)}
							</ol>
						)
						: (
							<div class="discovery-score__insights">
								<h3 class="discovery-score__sub">{INSIGHTS_TITLE}</h3>
								{model.complete
									? <p class="discovery-score__done">{SCORE_COMPLETE_LINE}</p>
									: (
										<ol class="ui-checklist" aria-label="Top growth actions">
											{model.rows.map((row) => (
												<DiscoveryChecklistRow
													key={row.id}
													row={row}
													emphasis={emphasis}
													onNavigate={onNavigate}
												/>
											))}
										</ol>
									)}
								<details class="discovery-score__factors">
									<summary class="discovery-score__summary">How your score is built</summary>
									<ul class="discovery-score__factor-list">
										{model.factors.map((factor) => (
											<li key={factor.id} class="discovery-score__factor">
												<span>{factor.title}</span>
												<span class="discovery-score__factor-figure">{factor.figure}</span>
											</li>
										))}
									</ul>
								</details>
							</div>
						)}
				</>
			)}
		</section>
	);
}
