import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import { DISCOVERY_SCORE_MAX, DISCOVERY_SETUP_POINTS } from "@projective/types/explore";
import {
	DISCOVERY_SCORE_TITLE,
	INSIGHTS_TITLE,
	SCORE_COMPLETE_LINE,
	type ScoreCardModel,
	type ScoreRow,
	type ScoreRowSection,
} from "../core/score-model.ts";
import { DiscoveryChecklistRow } from "./DiscoveryChecklistRow.tsx";
import { DiscoveryStepGroup } from "./DiscoveryStepGroup.tsx";
import { ScoreHelpLink } from "./ScoreHelpLink.tsx";
import { JourneyList, ScoreFigure, ScoreRun } from "./ScoreParts.tsx";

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
 *  - **growth** — "Momentum & score insights": any first offer still open (extra points) and the
 *    three highest-impact open signals.
 * Every row carries its step's glyph in a 28px icon well (Decision #716). The card ends on one link,
 * "How scoring & optimization work", to `/help/discovery-score`. The modal moves that link into its
 * footer instead (`help={false}`).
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
	/**
	 * End on the help link (Decision #716). A host that draws the link itself passes `false`: the
	 * modal puts it in its footer.
	 */
	help?: boolean;
	class?: string;
}

export function DiscoveryScoreCard(props: DiscoveryScoreCardProps): JSX.Element | null {
	const { model, note, id, titleId, emphasis, onNavigate, heading = true, help = true } = props;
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
					<ScoreFigure
						score={model.score}
						max={DISCOVERY_SCORE_MAX}
						meta={[
							model.tierName,
							model.delta && { text: model.delta, tabular: true },
							model.rail,
						]}
					/>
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
					{props.journey ? <JourneyList steps={model.journey} /> : null}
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
					{help
						? (
							<p class="discovery-score__help">
								<ScoreHelpLink href={model.helpHref} />
							</p>
						)
						: null}
				</>
			)}
		</section>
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

/** One run of the setup list (Decision #689), as {@link ScoreRun} draws every score's runs. */
function SetupSection(
	{ section, openGroup, onNavigate }: {
		section: ScoreRowSection;
		openGroup: string | null;
		onNavigate?: () => void;
	},
): JSX.Element {
	return (
		<ScoreRun id={section.id} label={section.label} listLabel={section.label ?? "Setup steps"}>
			{section.rows.map((row) => (
				<StepRow key={row.id} row={row} openGroup={openGroup} onNavigate={onNavigate} />
			))}
		</ScoreRun>
	);
}
