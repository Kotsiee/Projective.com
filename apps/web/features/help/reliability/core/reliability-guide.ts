import {
	latenessCredit,
	recencyWeight,
	STANDING_MIN_DELIVERY_HISTORY,
	STANDING_TERMS,
	type StandingTermKey,
} from "@projective/types/org";

/**
 * reliability-guide — `/help/reliability-index`'s whole model (Decision #767): what the Reliability Index
 * counts and how much, how lateness is graded, how old work fades, and the Standing it earns. Weights, the
 * two curves and the minimum history are the index's own constants, so the page cannot quote a figure the index does not
 * use; `reliability-guide.test.ts` pins the ladder to its seed.
 *
 * Pure: no DOM, no signals.
 */

// #region Copy
/** The page's title, as its h1 and its `<title>` say it. */
export const RELIABILITY_GUIDE_TITLE = "How the Reliability Index works";

/** The trail's last crumb and the eyebrow. */
export const RELIABILITY_GUIDE_EYEBROW = "Reliability Index";

/** The page's lead, and its meta description. */
export const RELIABILITY_GUIDE_LEAD =
	"Your Reliability Index is a percentage that says how dependably you deliver. Here is what counts towards it, how late work is scored and how to raise it.";

/** What each scored term measures, in a seller's words. */
const TERM_COPY: Readonly<Partial<Record<StandingTermKey, string>>> = {
	completion: "Of the work you took on, how much you delivered rather than dropped.",
	on_time: "Whether you sent each stage by its due day, and how late it was if you didn't.",
	reviews:
		"Your average rating from clients. Your first few reviews are blended with the typical rating, so one review can't make or break you.",
	dispute_free: "The share of your funded work that isn't in a dispute.",
	tenure: "How long you've been on Projective. It's full after one year.",
};
// #endregion

// #region Shape
/** One thing the index counts. */
export interface GuideTerm {
	key: StandingTermKey;
	label: string;
	body: string;
	/** "35%". */
	share: string;
}

/** One worked lateness example. */
export interface GuideExample {
	id: string;
	/** "A one-week job, one day late". */
	label: string;
	/** "73%". */
	credit: string;
}

/** One rung of the Standing ladder. */
export interface GuideRung {
	level: number;
	label: string;
	/** The index it starts at, 0–100. */
	minScore: number;
	/** The completed stages it asks for. */
	minStages: number;
}

/** Everything `/help/reliability-index` renders. */
export interface ReliabilityGuide {
	terms: GuideTerm[];
	examples: GuideExample[];
	/** What five deliveries average when four are on time and one, a one-week job, is a week late. */
	average: string;
	/** How much a delivery counts beside the latest one, by how much older it is. */
	recency: GuideExample[];
	/** Deliveries before a seller's own on-time figure is used. */
	minHistory: number;
	ladder: readonly GuideRung[];
}
// #endregion

// #region The ladder
/** The five rungs as `00005020` seeds `org.standing_levels`. */
export const RELIABILITY_LADDER: readonly GuideRung[] = [
	{ level: 1, label: "New", minScore: 0, minStages: 0 },
	{ level: 2, label: "Established", minScore: 55, minStages: 5 },
	{ level: 3, label: "Trusted", minScore: 70, minStages: 20 },
	{ level: 4, label: "Expert", minScore: 82, minStages: 50 },
	{ level: 5, label: "Elite", minScore: 92, minStages: 120 },
];
// #endregion

// #region The guide
/** The examples, as `[days late, days promised, what the reader sees]`. */
const EXAMPLES: ReadonlyArray<readonly [number, number, string]> = [
	[1, 1, "A one-day job, one day late"],
	[1, 7, "A one-week job, one day late"],
	[7, 7, "A one-week job, one week late"],
	[1, 30, "A 30-day job, one day late"],
	[7, 30, "A 30-day job, one week late"],
	[30, 30, "A 30-day job, 30 days late"],
];

/** The ages, as `[days older than the latest delivery, what the reader sees]`. */
const AGES: ReadonlyArray<readonly [number, string]> = [
	[0, "Your latest delivery"],
	[90, "Three months before it"],
	[180, "Six months before it"],
	[365, "A year or more before it"],
];

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;

/** The page's model. */
export function reliabilityGuide(): ReliabilityGuide {
	const scored = STANDING_TERMS.filter((t) => t.defaultWeight > 0);
	const total = scored.reduce((sum, t) => sum + t.defaultWeight, 0);
	return {
		terms: [...scored]
			.sort((a, b) => b.defaultWeight - a.defaultWeight)
			.map((t) => ({
				key: t.key,
				label: t.label,
				body: TERM_COPY[t.key] ?? "",
				share: percent(t.defaultWeight / total),
			})),
		examples: [
			{ id: "on-time", label: "Any job, sent by the end of its due day", credit: "100%" },
			...EXAMPLES.map(([late, promised, label]) => ({
				id: `${late}-${promised}`,
				label,
				credit: percent(latenessCredit(late, promised)),
			})),
		],
		average: percent((4 + latenessCredit(7, 7)) / 5),
		recency: AGES.map(([days, label]) => ({
			id: String(days),
			label,
			credit: percent(recencyWeight(days)),
		})),
		minHistory: STANDING_MIN_DELIVERY_HISTORY,
		ladder: RELIABILITY_LADDER,
	};
}
// #endregion
