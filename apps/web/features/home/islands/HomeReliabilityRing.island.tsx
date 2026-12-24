import type { JSX, Ref } from "preact";
import type { HomeReliability } from "@projective/types/home";
import { MetaLine } from "@projective/ui/display";
import { Popover, ProgressBar, ProgressRing } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import {
	RELIABILITY_HELP_LABEL,
	RELIABILITY_HELP_PATH,
} from "@features/help/reliability/core/reliability-help.ts";
import {
	isUnscored,
	nextRungLine,
	penaltyLine,
	reliabilityBars,
	ringView,
} from "../core/home-reliability.ts";
import "../styles/home.css";

/** Props for {@link HomeReliabilityRing}. */
export interface HomeReliabilityRingProps {
	reliability: HomeReliability;
}

/**
 * HomeReliabilityRing — a seller's Reliability Index in the `/home` header (Decision #767): a progress
 * ring and its percentage as one quiet button. Pressing it opens the breakdown: the score, the rung and
 * what the next one still needs, then one bar per term with how much it counts, and a link to the help
 * page that explains it, in a new tab so the reader keeps their place.
 *
 * Dumb: every figure arrived with the page, and the words come from the pure `home-reliability`.
 */
export default function HomeReliabilityRing(
	{ reliability }: HomeReliabilityRingProps,
): JSX.Element {
	const ring = ringView(reliability);
	const unscored = isUnscored(reliability);
	const penalty = penaltyLine(reliability);

	return (
		<Popover
			placement="bottom"
			label="Reliability Index"
			class="home-reliability-pop"
			trigger={(api) => (
				<button
					type="button"
					class="home-reliability ui-hit"
					ref={api.ref as Ref<HTMLButtonElement>}
					aria-label={ring.label}
					aria-haspopup="dialog"
					aria-expanded={api.expanded}
					aria-controls={api.expanded ? api.panelId : undefined}
					onClick={api.toggle}
				>
					<ProgressRing
						value={ring.percent}
						size={28}
						strokeWidth={4}
						aria-label="Reliability Index"
					/>
					<span class="home-reliability__figure" aria-hidden="true">{ring.figure}</span>
					<span aria-hidden="true">Reliability</span>
				</button>
			)}
		>
			<div class="home-reliability-pop__body">
				<div class="home-reliability-pop__head">
					<h2 class="home-reliability-pop__title">Reliability Index</h2>
					<p class="home-reliability-pop__score">{ring.figure}</p>
					<MetaLine
						items={[`${reliability.label} standing`, nextRungLine(reliability), penalty]}
					/>
				</div>
				{unscored
					? (
						<p class="home-reliability-pop__note">
							Your percentage appears after your first completed stage.
						</p>
					)
					: (
						<ul class="home-reliability-pop__terms">
							{reliabilityBars(reliability.terms).map((bar) => (
								<li key={bar.key} class="home-reliability-pop__term">
									<div class="home-reliability-pop__term-head">
										<span>{bar.label}</span>
										<span class="home-reliability-pop__term-score">{bar.figure}</span>
									</div>
									<ProgressBar value={bar.percent} aria-label={bar.label} />
									<MetaLine size="xs" items={bar.facts} />
								</li>
							))}
						</ul>
					)}
				<a
					class="home-reliability-pop__help ui-hit"
					href={RELIABILITY_HELP_PATH}
					target="_blank"
					rel="noopener"
				>
					<span>{RELIABILITY_HELP_LABEL}</span>
					<Icon name="external-link" size="xs" />
					<span class="ui-visually-hidden">(opens in a new tab)</span>
				</a>
			</div>
		</Popover>
	);
}
