import type { ComponentChildren, JSX } from "preact";
import { Icon } from "@projective/ui/icons";
import { Breadcrumb } from "@projective/ui/navigation";
import { HELP_ROOT } from "@server/services/editorial/help-library.ts";
import HelpSearch from "../../islands/HelpSearch.island.tsx";
import { HelpStillStuck } from "../../components/HelpStillStuck.tsx";
import { HELP_HUB_TITLE } from "../../core/help-seo.ts";
import {
	type GuideFactor,
	type GuidePhase,
	type GuideScore,
	type GuideStep,
	SCORE_GUIDE_EYEBROW,
	SCORE_GUIDE_LEAD,
	SCORE_GUIDE_TITLE,
	type ScoreGuide,
} from "../core/score-guide.ts";

/** Props for {@link ScoreGuidePage}. */
export interface ScoreGuidePageProps {
	guide: ScoreGuide;
	/** The `?q=` the page was requested with (opens the search overlay). */
	query?: string;
	signedIn: boolean;
}

/**
 * ScoreGuidePage — `/help/discovery-score` (Decision #716): the page the score modals' footer link
 * opens, in place of #690's inline `How scoring works` disclosure. It sits in the help centre's own
 * frame (the trail and the compact search, then "Still stuck?").
 *
 * The page is a run of tonal `--surface-1` sections. Each is one solid region on the page's own
 * ground, never a card inside a card. In order: the earned-only principle, the four phases with the
 * tiers and the 50-point Explore bar, a person's Discovery Score (`#personal`), a team's (`#teams`), a
 * business's Readiness Score (`#businesses`) and the optimization habits. Every step wears the glyph
 * it wears in the modal, in the same 28px well, and its points sit as right-aligned tabular meta.
 * Every figure comes from {@link ScoreGuide}, which reads the scores' own constants.
 */
export function ScoreGuidePage({ guide, query, signedIn }: ScoreGuidePageProps): JSX.Element {
	const sections = [
		{ id: "principle", label: "Principle" },
		{ id: "phases", label: "The four phases" },
		{ id: guide.personal.anchor, label: "Personal" },
		{ id: guide.team.anchor, label: "Teams" },
		{ id: guide.business.anchor, label: "Businesses" },
		{ id: "optimization", label: "Optimization habits" },
	];
	return (
		<div class="hc hc--score">
			<div class="hc-bar">
				<div class="hc-bar__trail">
					<Breadcrumb
						model={[
							{ label: HELP_HUB_TITLE, url: HELP_ROOT },
							{ label: SCORE_GUIDE_EYEBROW },
						]}
					/>
				</div>
				<div class="hc-bar__search">
					<HelpSearch variant="compact" initialQuery={query} />
				</div>
			</div>

			<header class="hc-score__head">
				<p class="hc-eyebrow">{SCORE_GUIDE_EYEBROW}</p>
				<h1 class="hc-title">{SCORE_GUIDE_TITLE}</h1>
				<p class="hc-lead">{SCORE_GUIDE_LEAD}</p>
				<nav class="hc-score__toc" aria-label="On this page">
					<ul class="hc-score__toc-list">
						{sections.map((s) => (
							<li key={s.id}>
								<a class="hc-link ui-hit-line" href={`#${s.id}`}>{s.label}</a>
							</li>
						))}
					</ul>
				</nav>
			</header>

			<Region id="principle" title="Earned, never bought">
				<p class="hc-score__body">
					Every point is earned by the work itself: a complete profile, verified identity and
					payouts, live offers, good reviews and stages delivered on time. No plan, subscription,
					wallet balance, payment or promotion earns a point, opens Explore's rails or hides a
					score. Every seller sees their score and what would raise it, free, on every plan.
				</p>
				<p class="hc-score__body">
					Scores are private to their owner. No public profile, card or search result shows one, and
					a score never moves a rank: it decides who stands on Explore's curated rails, and nothing
					else.
				</p>
			</Region>

			<Region id="phases" title="The four phases">
				<p class="hc-score__body">
					A score runs from 0 to {guide.setupMax + guide.growthMax}. Setup earns the first{" "}
					{guide.setupMax}; Optimization earns the remaining{" "}
					{guide.growthMax}, and counts only once setup is complete. The phases are met in order. A
					phase decides which steps you see; it never changes what a step earns.
				</p>
				<ol class="hc-score__journey">
					{guide.journey.map((p) => (
						<li key={p.id} class="hc-score__journey-phase">
							<p class="hc-score__journey-name">
								<span class="hc-score__phase-n">{p.phase}</span> {p.label}
							</p>
							<p class="hc-score__meta">{p.summary}</p>
						</li>
					))}
				</ol>
				<p class="hc-score__body">
					<strong class="hc-score__em">Explore opens at {guide.railMin}.</strong>{" "}
					Explore's curated discovery rails show a seller who scores at least {guide.railMin}{" "}
					and passes the marketplace gate: a person with a verified identity and payout account,
					available and public; a team that is active and public with two verified members. Category
					browse, search and a direct link show every seller as before.
				</p>
				<p class="hc-score__meta">
					Tiers: {guide.tiers.map((t) => `${t.range} ${t.label}`).join(" · ")}.
				</p>
			</Region>

			<ScoreRegion
				score={guide.personal}
				lead="A freelancer's own score. It opens from the account menu, from Home and from your profile."
			/>
			<ScoreRegion
				score={guide.team}
				lead="A team's score, shown to the members who edit its profile. A team has no Account phase: it starts at Phase 2, and its Optimization counts the team's catalogue, reviews and members."
			/>
			<ScoreRegion
				score={guide.business}
				lead="A business buys work rather than selling it, so it has a Readiness Score: how ready it is to commission and fund projects. It never ranks the business anywhere. Steps a member may not take are listed but not linked."
			/>

			<Region id="optimization" title="Optimization habits">
				<p class="hc-score__body">
					Once setup is complete, a score grows with the way you work. Four habits carry most of
					Optimization's points.
				</p>
				<ul class="hc-score__habits">
					{guide.habits.map((h) => (
						<li key={h.id} class="hc-score__habit">
							<StepWell icon={h.icon} />
							<div class="hc-score__habit-text">
								<p class="hc-score__step-title">{h.title}</p>
								<p class="hc-score__meta">{h.body}</p>
							</div>
							<span class="hc-score__pts">{h.pointsLabel}</span>
						</li>
					))}
				</ul>
			</Region>

			<HelpStillStuck signedIn={signedIn} />
		</div>
	);
}

// #region Parts
/** One tonal section: an anchored region with its heading in the section register's larger sibling. */
function Region(
	{ id, title, children }: { id: string; title: string; children: ComponentChildren },
): JSX.Element {
	const titleId = `${id}-title`;
	return (
		<section id={id} class="hc-score__section" aria-labelledby={titleId}>
			<h2 id={titleId} class="hc-score__title">{title}</h2>
			{children}
		</section>
	);
}

/** One score's breakdown: its setup phases, then Optimization's factors. */
function ScoreRegion({ score, lead }: { score: GuideScore; lead: string }): JSX.Element {
	return (
		<Region id={score.anchor} title={score.title}>
			<p class="hc-score__body">{lead}</p>
			{score.phases.map((p) => <PhaseBlock key={p.id} phase={p} />)}
			{score.factors.length > 0
				? (
					<div class="hc-score__phase">
						<h3 class="hc-score__phase-title">
							<span>
								<span class="hc-score__phase-n">Phase 4</span> Optimization
							</span>
							<span class="hc-score__pts">
								up to +{score.factors.reduce((sum, f) => sum + f.points, 0)} pts
							</span>
						</h3>
						{score.factors.map((f) => <FactorBlock key={f.id} factor={f} />)}
					</div>
				)
				: null}
		</Region>
	);
}

/** A phase: its number, name and total, then its steps. */
function PhaseBlock({ phase }: { phase: GuidePhase }): JSX.Element {
	return (
		<div class="hc-score__phase">
			<h3 class="hc-score__phase-title">
				<span>
					<span class="hc-score__phase-n">{phase.phase}</span> {phase.label}
				</span>
				<span class="hc-score__pts">{phase.pointsLabel}</span>
			</h3>
			<StepList steps={phase.steps} />
		</div>
	);
}

/** A growth factor: its name and cap, then its signals. */
function FactorBlock({ factor }: { factor: GuideFactor }): JSX.Element {
	return (
		<div class="hc-score__factor">
			<h4 class="hc-score__factor-title">
				<span>{factor.title}</span>
				<span class="hc-score__pts">{factor.pointsLabel}</span>
			</h4>
			<StepList steps={factor.signals} />
		</div>
	);
}

/** Steps as the modal draws them: the glyph's well, the step, its note, its points. */
function StepList(
	{ steps, nested = false }: { steps: GuideStep[]; nested?: boolean },
): JSX.Element {
	return (
		<ul class={nested ? "hc-score__steps hc-score__steps--parts" : "hc-score__steps"}>
			{steps.map((s) => (
				<li key={s.id} class="hc-score__step">
					<div class="hc-score__step-row">
						<StepWell icon={s.icon} />
						<p class="hc-score__step-text">
							<span class="hc-score__step-title">{s.title}</span>
							{s.note ? <span class="hc-score__meta">{s.note}</span> : null}
						</p>
						<span class="hc-score__pts">{s.pointsLabel}</span>
					</div>
					{s.parts.length > 0 ? <StepList steps={s.parts} nested /> : null}
				</li>
			))}
		</ul>
	);
}

/** The modal's 28px icon well, drawn here as static decoration. */
function StepWell({ icon }: { icon: GuideStep["icon"] }): JSX.Element {
	return (
		<span class="hc-score__well" aria-hidden="true">
			<Icon name={icon} size="sm" />
		</span>
	);
}
// #endregion
