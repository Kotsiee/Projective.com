import type { ComponentChildren, JSX } from "preact";
import { Breadcrumb } from "@projective/ui/navigation";
import { HELP_ROOT } from "@server/services/editorial/help-library.ts";
import HelpSearch from "../../islands/HelpSearch.island.tsx";
import { HelpStillStuck } from "../../components/HelpStillStuck.tsx";
import { HELP_HUB_TITLE } from "../../core/help-seo.ts";
import {
	RELIABILITY_GUIDE_EYEBROW,
	RELIABILITY_GUIDE_LEAD,
	RELIABILITY_GUIDE_TITLE,
	type ReliabilityGuide,
} from "../core/reliability-guide.ts";

/** Props for {@link ReliabilityGuidePage}. */
export interface ReliabilityGuidePageProps {
	guide: ReliabilityGuide;
	/** The `?q=` the page was requested with (opens the search overlay). */
	query?: string;
	signedIn: boolean;
}

/**
 * ReliabilityGuidePage — `/help/reliability-index` (Decision #767): the page the `/home` ring's breakdown
 * links to. It wears the scoring guide's layout (`.hc-score`): the help centre's trail and search, then a
 * run of solid `--surface-1` sections with nothing boxed inside them, then "Still stuck?". Every figure
 * comes from {@link ReliabilityGuide}.
 */
export function ReliabilityGuidePage(
	{ guide, query, signedIn }: ReliabilityGuidePageProps,
): JSX.Element {
	const sections = [
		{ id: "what-counts", label: "What counts" },
		{ id: "on-time", label: "Late work" },
		{ id: "completion", label: "Dropped work" },
		{ id: "recent-work", label: "Recent work" },
		{ id: "new-sellers", label: "New sellers" },
		{ id: "standing", label: "What it earns you" },
		{ id: "raise-it", label: "How to raise it" },
	];
	return (
		<div class="hc hc--score">
			<div class="hc-bar">
				<div class="hc-bar__trail">
					<Breadcrumb
						model={[
							{ label: HELP_HUB_TITLE, url: HELP_ROOT },
							{ label: RELIABILITY_GUIDE_EYEBROW },
						]}
					/>
				</div>
				<div class="hc-bar__search">
					<HelpSearch variant="compact" initialQuery={query} />
				</div>
			</div>

			<header class="hc-score__head">
				<p class="hc-eyebrow">{RELIABILITY_GUIDE_EYEBROW}</p>
				<h1 class="hc-title">{RELIABILITY_GUIDE_TITLE}</h1>
				<p class="hc-lead">{RELIABILITY_GUIDE_LEAD}</p>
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

			<Region id="what-counts" title="What counts">
				<p class="hc-score__body">
					The index runs from 0% to 100%. Each part below is scored on its own, then added up by how
					much it counts. You can see your own scores by pressing the ring at the top of Home.
				</p>
				<Rows
					items={guide.terms.map((t) => ({
						id: t.key,
						title: t.label,
						note: t.body,
						figure: t.share,
					}))}
				/>
				<p class="hc-score__body">
					How much work you hold at once doesn't change the index. Only how you deliver it does. No
					plan or payment raises it. A penalty for breaking the rules takes points off until it
					ends.
				</p>
			</Region>

			<Region id="on-time" title="How late work is scored">
				<p class="hc-score__body">
					Work sent by the end of its due day scores 100%. Late work scores less, depending on two
					things: how many days late it was, and how many days you had promised. A day late on a
					one-day job matters more than a day late on a one-week job, and a week late matters more
					than a day late on any job.
				</p>
				<Rows items={guide.examples.map((e) => ({ id: e.id, title: e.label, figure: e.credit }))} />
				<p class="hc-score__body">
					Your on-time score is the average across your deliveries. With four on time and one
					one-week job a week late, all sent around the same time, it would be {guide.average}.
				</p>
				<ul class="hc-score__points">
					<li>The due day ends at midnight UTC, so sending at any time that day is on time.</li>
					<li>
						What counts is when you first send the work. Time the client takes to review it, and any
						changes they ask for, never make you late.
					</li>
					<li>If you and the client agree a new date, that date is the one that counts.</li>
					<li>Days when the client has the project on hold are added to your due day.</li>
					<li>
						Overdue work you haven't sent counts as late straight away, and its score drops each day
						until you send it.
					</li>
					<li>Each stage is scored separately, against its own due day.</li>
					<li>Work with no due date doesn't affect your on-time score.</li>
				</ul>
			</Region>

			<Region id="completion" title="What counts as dropped work">
				<p class="hc-score__body">
					Work counts as dropped if the client ends it after the due day has passed and you haven't
					sent anything. If you contest that, it's settled as a dispute instead and doesn't count as
					dropped.
				</p>
				<p class="hc-score__body">
					If you claim a ticket and the claim runs out before you start, it counts as a quarter of a
					dropped job. A client cancelling before the due day has passed never counts against you.
				</p>
			</Region>

			<Region id="recent-work" title="Recent work counts more">
				<p class="hc-score__body">
					Your on-time and completion scores lean towards your recent work, so you can recover from
					a bad patch. How much a past job counts depends on how long before your latest delivery it
					was.
				</p>
				<Rows items={guide.recency.map((r) => ({ id: r.id, title: r.label, figure: r.credit }))} />
				<p class="hc-score__body">
					Old work never stops counting, so a long good record still helps you. Taking a break
					doesn't change these scores. A late job counts for less only once you've delivered more
					work after it.
				</p>
			</Region>

			<Region id="new-sellers" title="If you're new">
				<p class="hc-score__body">
					Home shows "New" instead of a percentage until you complete your first stage. One early
					delivery says little, so your on-time score uses the typical figure for sellers on
					Projective until you have {guide.minHistory}{" "}
					deliveries with a record to go on. After that it's all your own. Overdue work you haven't
					sent counts towards those {guide.minHistory}.
				</p>
			</Region>

			<Region id="standing" title="What it earns you">
				<p class="hc-score__body">
					Your index and the stages you've completed together decide your Standing, which shows on
					your profile. The percentage itself doesn't. A higher Standing places you better in
					search, pays out approved work sooner and earns promoted placements. It never changes your
					fees.
				</p>
				<Rows
					items={guide.ladder.map((r) => ({
						id: String(r.level),
						title: r.label,
						note: r.minStages > 0 ? `${r.minStages} completed stages` : "Where everyone starts",
						figure: r.minScore > 0 ? `${r.minScore}%` : "0%",
					}))}
				/>
				<p class="hc-score__body">
					Stages you deliver as part of a team count here too. Your team's reviews and disputes stay
					with the team.
				</p>
			</Region>

			<Region id="raise-it" title="How to raise it">
				<ul class="hc-score__points">
					<li>Promise a date you can meet. A longer deadline doesn't lower your index.</li>
					<li>
						If you're going to be late, ask the client for a new date before the due day ends.
					</li>
					<li>Send overdue work as soon as you can, because its score drops every day.</li>
					<li>Claim tickets when you're ready to start them.</li>
					<li>Keep delivering on time. Each new job makes an old late one count for less.</li>
				</ul>
				<p class="hc-score__body">
					The index updates about 15 minutes after a delivery is settled, and once a day for work
					that's overdue.
				</p>
			</Region>

			<HelpStillStuck signedIn={signedIn} />
		</div>
	);
}

// #region Parts
/** One tonal section: an anchored region with its heading. */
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

/** Rows of a name, what it means and its figure, one hairline apart. */
function Rows(
	{ items }: { items: { id: string; title: string; note?: string; figure: string }[] },
): JSX.Element {
	return (
		<ul class="hc-score__steps">
			{items.map((item) => (
				<li key={item.id} class="hc-score__step">
					<div class="hc-score__step-row">
						<p class="hc-score__step-text">
							<span class="hc-score__step-title">{item.title}</span>
							{item.note ? <span class="hc-score__meta">{item.note}</span> : null}
						</p>
						<span class="hc-score__pts">{item.figure}</span>
					</div>
				</li>
			))}
		</ul>
	);
}
// #endregion
