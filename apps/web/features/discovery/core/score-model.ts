import {
	DISCOVERY_FACTORS,
	DISCOVERY_RAIL_MIN_SCORE_DEFAULT,
	DISCOVERY_SCORE_ANCHOR,
	DISCOVERY_SCORE_HREF,
	DISCOVERY_SCORE_MAX,
	DISCOVERY_SETUP_POINTS,
	DISCOVERY_TIER_LABEL,
	type DiscoveryAction,
	type DiscoveryBlocker,
	type DiscoveryChecklistItem,
	type DiscoveryFactor,
	type DiscoveryFactorId,
	type DiscoveryPhase,
	type DiscoveryScore,
	discoverySetupComplete,
	type DiscoveryStepPart,
	discoveryStepRequired,
	type DiscoverySubjectType,
	type DiscoveryTier,
	discoveryTierOf,
	FREELANCER_PROFILE_PARTS,
	FREELANCER_SETUP_STEPS,
	FREELANCER_STEP_GROUPS,
	growthActions,
	TEAM_SETUP_STEPS,
} from "@projective/types/explore";
import type { DevDiscoveryScore } from "@web/utils/dev-seam.ts";

export { DISCOVERY_SCORE_ANCHOR, DISCOVERY_SCORE_HREF };

/**
 * score-model — the Discovery Score card's whole model (Decision #675), pure so every phase and tier
 * is unit-tested: the headline figures, the two-segment bar, the checklist rows with their points,
 * the gate's one line, the growth actions, and the score the Dev Context Switcher substitutes.
 *
 * The rule itself lives in SQL (`search.fn_compute_*_discovery_score`); nothing here scores a real
 * seller. The simulation only rebuilds the SQL's result for a chosen position, in the SQL's own words
 * (`score-model.test.ts` pins every title to 00001400).
 */

// #region Copy
/** The section's heading, and the account popover row's label. */
export const DISCOVERY_SCORE_TITLE = "Discovery Score";

/** The growth view's sub-heading over the actions. */
export const INSIGHTS_TITLE = "Momentum & score insights";

/** The one quiet line when every signal earns in full. */
export const SCORE_COMPLETE_LINE = "Every signal is earning in full. Keep delivering to hold it.";

/** The divider over the steps already done (Decision #689). */
export const COMPLETED_LABEL = "Completed";

/** The divider over a set of alternative steps still open: any one of them finishes setup. */
export const CHOICE_LABEL = "Any one of these finishes setup";

/** The divider over alternatives left open once another of their set finished setup. */
export const EXTRA_LABEL = "Extra points";

/** What each gate condition no setup step covers asks for. */
const UNCOVERED_CLAUSE: Partial<Record<DiscoveryBlocker, string>> = {
	availability: "turn your availability back on",
	visibility: "make your profile public",
};
// #endregion

// #region Figures
/** `17 / 100`. */
export function scoreFigure(score: number): string {
	return `${score} / ${DISCOVERY_SCORE_MAX}`;
}

/** The tier as the product says it. */
export function tierLabel(tier: DiscoveryTier): string {
	return DISCOVERY_TIER_LABEL[tier];
}

/** `3 pts`, `1 pt`: a count of points, singular at one. */
export function ptsLabel(points: number): string {
	return `${points} ${Math.abs(points) === 1 ? "pt" : "pts"}`;
}

/** The week's change as meta: `+3 pts this week`, `−1 pt this week`; `null` with no history. */
export function weekDeltaLabel(delta: number | null): string | null {
	if (delta === null) return null;
	if (delta === 0) return "No change this week";
	return delta > 0 ? `+${ptsLabel(delta)} this week` : `−${ptsLabel(Math.abs(delta))} this week`;
}

/** `+12 pts` for points still open on a step or signal; the full points once it is done. */
export function pointsLabel(points: number, earned: number, done: boolean): string {
	return `+${ptsLabel(done ? points : Math.max(0, points - earned))}`;
}

/** The bar's two segments, each `0`–`100`: setup (0–40) and growth (40–100). */
export interface ScoreBar {
	setup: number;
	growth: number;
}

/**
 * How full each segment is, from each phase's own points — not from the score, because a seller who
 * finished setup on one of the first offers (Decision #689) is in growth with fewer than 40 setup
 * points. Growth is drawn only once setup is complete, as the score counts it.
 */
export function scoreBar(
	s: Pick<DiscoveryScore, "phase" | "setupPoints" | "growthPoints">,
): ScoreBar {
	const setup = Math.min(Math.max(s.setupPoints, 0), DISCOVERY_SETUP_POINTS);
	const growthMax = DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS;
	const growth = s.phase === "growth" ? Math.min(Math.max(s.growthPoints, 0), growthMax) : 0;
	return {
		setup: Math.round((setup / DISCOVERY_SETUP_POINTS) * 100),
		growth: Math.round((growth / growthMax) * 100),
	};
}

/** The bar's spoken value: `17 of 100, Foundation`. */
export function scoreValueText(score: number, tier: DiscoveryTier): string {
	return `${score} of ${DISCOVERY_SCORE_MAX}, ${tierLabel(tier)}`;
}
// #endregion

// #region Rows
/** A labelled way forward: the gate line's one control. */
export interface ScoreRowAction {
	label: string;
	href: string;
}

/**
 * One atomic part of a composite step, as the accordion draws it (Decision #687): `Upload a profile
 * photo`, `+2 pts`, done or not, and the address that opens its one editor.
 */
export interface ScorePartRow {
	id: string;
	title: string;
	done: boolean;
	href: string;
	/** The part's points, as `+2 pts`. */
	points: string;
	/** The same, as a number — the celebration toast and the empty blocks' hints read it. */
	value: number;
}

/**
 * One checklist or growth row, ready for `DiscoveryChecklistRow`. The whole row is its one control:
 * no step carries a second control inside it (Decision #689 retired the gate step's nested
 * `Verify identity` button — the row's own link goes to the same place).
 */
export interface ScoreRow {
	id: string;
	title: string;
	subtitle: string | null;
	done: boolean;
	href: string;
	/** `+12 pts`. */
	points: string;
	/** `Unlocks Explore` on the open step that opens the gate. */
	unlocks: string | null;
	/**
	 * Whether setup still needs this row: open, and not an alternative whose set another step already
	 * finished (that one is extra points). Always `false` once done; `true` for a growth action.
	 */
	required: boolean;
	/** The set of alternatives the step belongs to (`first_offer`), or `null`. */
	group: string | null;
	/** A composite step's atomic parts (the accordion's rows); empty for a single-action row. */
	parts: ScorePartRow[];
	/** `2 of 5` over the parts; `null` for a single-action row. */
	partsDone: string | null;
}

/**
 * One labelled run of rows in the setup list (Decision #689): the steps setup still needs, a set of
 * alternatives any one of which finishes it, alternatives left over as extra points, and the steps
 * already done — always last, under `Completed`.
 */
export interface ScoreRowSection {
	id: "open" | "choice" | "extra" | "done";
	/** The muted divider over the run; `null` for the first, unlabelled run. */
	label: string | null;
	rows: ScoreRow[];
}

/** A part of a step as a row. */
export function partRow(part: DiscoveryStepPart): ScorePartRow {
	return {
		id: part.id,
		title: part.title,
		done: part.done,
		href: part.href,
		points: `+${ptsLabel(part.points)}`,
		value: part.points,
	};
}

/**
 * A Phase 1 step as a row. `checklist` is the whole list, so an alternative whose set is already
 * finished reads as extra points rather than as setup; without it every open step is required.
 */
export function checklistRow(
	item: DiscoveryChecklistItem,
	checklist: readonly DiscoveryChecklistItem[] = [item],
): ScoreRow {
	const parts = (item.parts ?? []).map(partRow);
	const group = item.group ?? null;
	return {
		id: item.id,
		title: item.title,
		subtitle: item.subtitle || null,
		done: item.completed,
		href: item.href,
		points: pointsLabel(item.points, item.earned, item.completed),
		unlocks: !item.completed && item.unlocks === "explore" ? "Unlocks Explore" : null,
		required: discoveryStepRequired(
			{ completed: item.completed, group },
			checklist.map((c) => ({
				completed: c.completed,
				group: c.group ?? null,
			})),
		),
		group,
		parts,
		partsDone: parts.length > 0 ? `${parts.filter((p) => p.done).length} of ${parts.length}` : null,
	};
}

/** A growth action as a row. */
export function actionRow(action: DiscoveryAction): ScoreRow {
	return {
		id: action.id,
		title: action.title,
		subtitle: null,
		done: false,
		href: action.href,
		points: `+${ptsLabel(action.gain)}`,
		unlocks: null,
		required: true,
		group: null,
		parts: [],
		partsDone: null,
	};
}

/**
 * The setup list's runs (Decision #689), each in the steps' designed order: what setup still needs
 * first, then any open set of alternatives under {@link CHOICE_LABEL}, then alternatives left over
 * as {@link EXTRA_LABEL}, and the steps already done last under {@link COMPLETED_LABEL}. Empty runs
 * are dropped.
 */
export function setupSections(rows: readonly ScoreRow[]): ScoreRowSection[] {
	const sections: ScoreRowSection[] = [
		{ id: "open", label: null, rows: rows.filter((r) => !r.done && r.required && !r.group) },
		{
			id: "choice",
			label: CHOICE_LABEL,
			rows: rows.filter((r) => !r.done && r.required && !!r.group),
		},
		{ id: "extra", label: EXTRA_LABEL, rows: rows.filter((r) => !r.done && !r.required) },
		{ id: "done", label: COMPLETED_LABEL, rows: rows.filter((r) => r.done) },
	];
	return sections.filter((s) => s.rows.length > 0);
}
// #endregion

// #region The gate's one line
/** A gate condition no open setup step already asks for, and its one way forward. */
export interface ScoreGate {
	text: string;
	cta: ScoreRowAction | null;
}

/** `a`, `a and b`. */
function joinClauses(clauses: readonly string[]): string {
	if (clauses.length <= 1) return clauses[0] ?? "";
	return `${clauses.slice(0, -1).join(", ")} and ${clauses[clauses.length - 1]}`;
}

/**
 * The gate line, only for conditions the checklist does not carry: a freelancer's availability and
 * public profile (Decision #675 ruling (c)). Identity and payout are the payouts step; a team's
 * status, visibility and members are its profile and roster steps.
 */
export function scoreGate(score: DiscoveryScore): ScoreGate | null {
	if (score.subjectType !== "freelancer") return null;
	const open = score.blockers.filter((b) => UNCOVERED_CLAUSE[b] !== undefined);
	if (open.length === 0) return null;
	const clauses = open.map((b) => UNCOVERED_CLAUSE[b] as string);
	const handle = score.handle.replace(/^@+/, "");
	const first = open[0];
	return {
		text: `Explore's people rails show only sellers who can be hired. To appear there, ${
			joinClauses(clauses)
		}.`,
		cta: first === "availability"
			? { label: "Turn on availability", href: `/@${handle}#availability` }
			: { label: "Make profile public", href: "/settings/profile#visibility" },
	};
}
// #endregion

// #region The card's model
/** One factor's line in the breakdown: `Catalogue & offerings · 12 / 20`. */
export interface FactorLine {
	id: DiscoveryFactorId;
	title: string;
	figure: string;
}

/** Everything the card renders. */
export interface ScoreCardModel {
	phase: DiscoveryPhase;
	score: number;
	tier: DiscoveryTier;
	/** `17 / 100`. */
	figure: string;
	tierName: string;
	/** `+3 pts this week`, or `null`. */
	delta: string | null;
	/** `Shown in Explore` once the seller stands on the rails. */
	rail: string | null;
	bar: ScoreBar;
	valueText: string;
	gate: ScoreGate | null;
	/**
	 * Setup: every step, in the designed order. Growth: the first offers still open (extra points,
	 * Decision #689), then the top actions.
	 */
	rows: ScoreRow[];
	/** Setup: the rows as the list draws them — open first, done last ({@link setupSections}). */
	sections: ScoreRowSection[];
	/** Growth: what each factor earns. */
	factors: FactorLine[];
	/** Growth with nothing left to act on. */
	complete: boolean;
	/** What the next threshold opens, in one sentence; `null` once the seller is on the rails. */
	unlock: string | null;
}

/**
 * What the score's next threshold opens (Decision #687), from the score's own facts: finishing setup
 * starts the growth points, and Explore's curated rails open at `railMinScore` once the gate is
 * clear. Setup is finished by its steps, not by a figure — a freelancer finishes it on any one first
 * offer (Decision #689) — so the line names no number for it.
 */
export function unlockLine(s: DiscoveryScore): string | null {
	if (s.railEligible) return null;
	const rails = `Explore's discovery rails open at ${s.railMinScore}`;
	if (s.phase === "setup") {
		const gate = s.subjectType === "team"
			? "two verified members are seated"
			: "your identity and payouts are verified";
		return `Finish setup to start earning growth points. ${rails} once ${gate}.`;
	}
	return s.isMarketplaceEligible
		? `${rails}: ${ptsLabel(Math.max(0, s.railMinScore - s.score))} to go.`
		: `${rails} once your profile can be hired.`;
}

/** The card's model from the owner's score. */
export function scoreCardModel(s: DiscoveryScore): ScoreCardModel {
	const growth = s.phase === "growth";
	const actions = growth ? growthActions(s.factors) : [];
	const steps = s.checklist.map((item) => checklistRow(item, s.checklist));
	// A first offer skipped on the way through setup stays open as extra points (Decision #689).
	const extras = growth ? steps.filter((row) => !row.done) : [];
	const rows = growth ? [...extras, ...actions.map(actionRow)] : steps;
	return {
		phase: s.phase,
		score: s.score,
		tier: s.tier,
		figure: scoreFigure(s.score),
		tierName: tierLabel(s.tier),
		delta: weekDeltaLabel(s.weekDelta),
		rail: s.railEligible ? "Shown in Explore" : null,
		bar: scoreBar(s),
		valueText: scoreValueText(s.score, s.tier),
		gate: scoreGate(s),
		rows,
		sections: growth ? [] : setupSections(steps),
		factors: growth
			? s.factors.map((f) => ({
				id: f.id,
				title: f.title,
				figure: `${f.earned} / ${f.points}`,
			}))
			: [],
		complete: growth && rows.length === 0,
		unlock: unlockLine(s),
	};
}
// #endregion

// #region Dev simulation
/** The SQL's step copy, by subject and step id (`score-model.test.ts` pins the titles to 00001400). */
interface StepCopy {
	title: string;
	/** The subtitle and href while open, then once done. */
	open: { subtitle: string; href: (base: string) => string };
	done: { subtitle: string; href: (base: string) => string };
	/** The subtitle and href when partly earned. */
	partial?: { subtitle: string; href: (base: string) => string };
}

/** A freelancer's steps; `base` is the profile path (`/@handle`). */
export const FREELANCER_STEP_COPY: Readonly<Record<string, StepCopy>> = {
	setup_account: {
		title: "Verify email & account details",
		open: {
			subtitle: "Confirm your email, then add your name and date of birth",
			href: () => "/settings/account#emails",
		},
		done: {
			subtitle: "Email confirmed and account details complete",
			href: () => "/settings/account",
		},
	},
	setup_payouts: {
		title: "Verify your identity and add a payout account",
		open: {
			subtitle: "Clients can hire you, and escrow can pay you, once both checks pass",
			href: () => "/settings/verification#identity-check",
		},
		done: {
			subtitle: "Identity verified and payouts ready",
			href: () => "/settings/verification",
		},
	},
	setup_profile: {
		title: "Add your photo, headline, bio, skills & working hours",
		open: {
			subtitle: "Still to add: photo, headline, bio, skills, working hours",
			href: (base) => `${base}#photo`,
		},
		partial: {
			subtitle: "Still to add: skills, working hours",
			href: (base) => `${base}#skills`,
		},
		done: {
			subtitle: "Photo, headline, bio, skills and hours are all in",
			href: (base) => base,
		},
	},
	// The first offers (Decision #689): three alternatives, any one of which finishes setup.
	setup_first_service: {
		title: "Publish your first service",
		open: {
			subtitle: "A live service lets clients hire you straight from your profile",
			href: () => "/catalogue?create=service",
		},
		done: {
			subtitle: "Your first service is live in the catalogue",
			href: () => "/catalogue?type=service",
		},
	},
	setup_first_product: {
		title: "Publish a digital product",
		open: {
			subtitle: "A template, asset or guide clients can buy and download",
			href: () => "/catalogue?create=product",
		},
		done: {
			subtitle: "Your first product is live in the catalogue",
			href: () => "/catalogue?type=product",
		},
	},
	setup_first_proposal: {
		title: "Send your first proposal",
		open: {
			subtitle: "Pitch an open project that fits your skills",
			href: () => "/explore?category=projects",
		},
		done: { subtitle: "Your first proposal is out", href: () => "/explore?category=projects" },
	},
};

/** A team's steps; `base` is the console path (`/teams/slug`). */
export const TEAM_STEP_COPY: Readonly<Record<string, StepCopy>> = {
	setup_team_profile: {
		title: "Introduce the team and make it public",
		open: {
			subtitle: "Write a headline and story, then publish the team",
			href: (base) => `${base}/profile`,
		},
		done: {
			subtitle: "Headline and story written; the team is public",
			href: (base) => `${base}/profile`,
		},
	},
	setup_roster: {
		title: "Seat two verified members in different roles",
		open: {
			subtitle: "Members count once their identity and payout account are verified",
			href: (base) => `${base}/members`,
		},
		partial: {
			subtitle: "One verified member seated; one more to go",
			href: (base) => `${base}/members`,
		},
		done: {
			subtitle: "Two verified members in different roles",
			href: (base) => `${base}/members`,
		},
	},
	setup_team_identity: {
		title: "Add a cover, two showcase pieces and a payout split",
		open: {
			subtitle: "Still to add: cover image, showcase pieces, payout split",
			href: (base) => `${base}/profile`,
		},
		partial: {
			subtitle: "Still to add: showcase pieces, payout split",
			href: (base) => `${base}/profile`,
		},
		done: {
			subtitle: "Cover, showcase and payout split are in",
			href: (base) => `${base}/profile`,
		},
	},
	setup_first_offer: {
		title: "Publish a team service or product, or send a team proposal",
		open: {
			subtitle: "A live listing or a proposal puts the team in front of buyers",
			href: (base) => `${base}/catalogue?create=service`,
		},
		done: {
			subtitle: "The team has a live listing in the catalogue",
			href: (base) => `${base}/catalogue`,
		},
	},
};

/**
 * The SQL's `setup_profile` parts (Decision #687): each part's title and the anchor on the owner's
 * page that opens its editor (`score-model.test.ts` pins the titles to 00001400).
 */
export const FREELANCER_PROFILE_PART_COPY: Readonly<
	Record<string, { title: string; anchor: string }>
> = {
	photo: { title: "Add a profile photo", anchor: "photo" },
	headline: { title: "Write your headline", anchor: "headline" },
	bio: { title: "Tell your story", anchor: "story" },
	skills: { title: "Choose your skills", anchor: "skills" },
	hours: { title: "Publish your working hours", anchor: "availability" },
};

/** The profile step's parts for `earned` points: the SQL's order, the first ones done. */
function simulatedParts(base: string, earned: number): DiscoveryStepPart[] {
	let left = earned;
	return FREELANCER_PROFILE_PARTS.map((w) => {
		const done = left >= w.points;
		if (done) left -= w.points;
		const copy = FREELANCER_PROFILE_PART_COPY[w.id];
		return {
			id: w.id,
			title: copy.title,
			points: w.points,
			done,
			href: `${base}#${copy.anchor}`,
		};
	});
}

/** The SQL's factor titles. */
export const FACTOR_TITLES: Readonly<Record<DiscoveryFactorId, string>> = {
	catalog: "Catalogue & offerings",
	ratings: "Ratings & buyer reviews",
	standing: "Standing & delivery",
	search: "Search & responsiveness",
};

/** The SQL's signal titles and hrefs by subject (`null`: earned only by doing the work). */
export function signalCopy(
	subjectType: DiscoverySubjectType,
	base: string,
): Readonly<Record<string, { title: string; href: string | null }>> {
	const team = subjectType === "team";
	const catalogue = team ? `${base}/catalogue` : "/catalogue";
	return {
		catalog_listings: {
			title: "Publish four services or digital products",
			href: `${catalogue}?create=1`,
		},
		catalog_portfolio: {
			title: "Show three pieces of work",
			href: team ? `${base}/profile` : `${base}#work`,
		},
		catalog_media: { title: "Give every listing a cover image", href: catalogue },
		catalog_rated: { title: "Earn a rating on every service", href: null },
		ratings_average: { title: "Hold a 4.8★ average", href: null },
		ratings_volume: { title: "Collect ten reviews", href: null },
		ratings_repeat: { title: "Win repeat buyers", href: null },
		standing_score: { title: "Raise your Standing", href: null },
		standing_delivery: { title: "Deliver on time and on estimate", href: null },
		standing_stages: { title: "Complete ten stages", href: null },
		search_skills: team
			? { title: "Cover six catalogue skills across the team", href: `${base}/catalogue` }
			: { title: "List six skills from the skills catalogue", href: `${base}#skills` },
		search_available: team
			? { title: "Keep a member available for work", href: `${base}/members` }
			: { title: "Show as available for work", href: `${base}#availability` },
		search_response: { title: "Reply to new messages within a day", href: "/messages" },
	};
}

type SimPosition = Exclude<DevDiscoveryScore, "auto">;

/** Each simulated position's step points, by subject and step id. */
const SIM_STEPS: Record<DiscoverySubjectType, Record<SimPosition, Record<string, number>>> = {
	freelancer: {
		// 11: email and details, three of the five profile parts.
		gated: { setup_account: 5, setup_payouts: 0, setup_profile: 6 },
		// 27: everything but a first offer.
		setup: { setup_account: 5, setup_payouts: 12, setup_profile: 10 },
		// 36: setup finished on a service and a proposal; the product is still open as extra points.
		emerging: {
			setup_account: 5,
			setup_payouts: 12,
			setup_profile: 10,
			setup_first_service: 5,
			setup_first_proposal: 4,
		},
		established: {
			setup_account: 5,
			setup_payouts: 12,
			setup_profile: 10,
			setup_first_service: 5,
			setup_first_product: 4,
			setup_first_proposal: 4,
		},
		top_tier: {
			setup_account: 5,
			setup_payouts: 12,
			setup_profile: 10,
			setup_first_service: 5,
			setup_first_product: 4,
			setup_first_proposal: 4,
		},
	},
	team: {
		// 12: introduced and public, one verified member, a cover.
		gated: {
			setup_team_profile: 5,
			setup_roster: 4,
			setup_team_identity: 3,
			setup_first_offer: 0,
		},
		// 27: everything but a first offer.
		setup: {
			setup_team_profile: 5,
			setup_roster: 12,
			setup_team_identity: 10,
			setup_first_offer: 0,
		},
		emerging: {
			setup_team_profile: 5,
			setup_roster: 12,
			setup_team_identity: 10,
			setup_first_offer: 13,
		},
		established: {
			setup_team_profile: 5,
			setup_roster: 12,
			setup_team_identity: 10,
			setup_first_offer: 13,
		},
		top_tier: {
			setup_team_profile: 5,
			setup_roster: 12,
			setup_team_identity: 10,
			setup_first_offer: 13,
		},
	},
};

/**
 * Each simulated position's signal points (the same for both subjects), each one the SQL could
 * produce. The growth scores add the position's setup points (40 with every first offer in).
 */
const SIM_SIGNALS: Record<SimPosition, Record<string, number>> = {
	gated: { search_available: 2, search_response: 3 },
	setup: { search_skills: 1, search_available: 2, search_response: 3 },
	// +16: a first listing with a cover, one piece of work and three catalogue skills — 52 for a
	// freelancer one first offer short (Decision #689), 56 for a team.
	emerging: {
		catalog_listings: 2,
		catalog_portfolio: 2,
		catalog_media: 4,
		search_skills: 3,
		search_available: 2,
		search_response: 3,
	},
	// 77: three listings and three pieces of work, four five-star reviews, a healthy Standing.
	established: {
		catalog_listings: 6,
		catalog_portfolio: 5,
		catalog_media: 4,
		catalog_rated: 2,
		ratings_average: 6,
		ratings_volume: 2,
		standing_score: 4,
		standing_stages: 1,
		search_skills: 2,
		search_available: 2,
		search_response: 3,
	},
	// 91: near the top, room left on repeat buyers and delivery history.
	top_tier: {
		catalog_listings: 8,
		catalog_portfolio: 5,
		catalog_media: 4,
		catalog_rated: 3,
		ratings_average: 7,
		ratings_volume: 4,
		ratings_repeat: 1,
		standing_score: 5,
		standing_delivery: 4,
		standing_stages: 2,
		search_skills: 3,
		search_available: 2,
		search_response: 3,
	},
};

const SIM_WEEK_DELTA: Record<SimPosition, number | null> = {
	gated: null,
	setup: 12,
	emerging: 3,
	established: 2,
	top_tier: 1,
};

/**
 * The score the Dev Context Switcher substitutes for `position` (Decision #675): the SQL's steps,
 * factors, signals, titles and routes, with the points and blockers of that position. `null` for
 * `auto`.
 */
export function simulatedScore(
	position: DevDiscoveryScore,
	subjectType: DiscoverySubjectType,
	handle: string,
): DiscoveryScore | null {
	if (position === "auto") return null;
	const bare = handle.replace(/^@+/, "");
	const base = subjectType === "team" ? `/teams/${bare}` : `/@${bare}`;
	const steps = subjectType === "team" ? TEAM_SETUP_STEPS : FREELANCER_SETUP_STEPS;
	const copy = subjectType === "team" ? TEAM_STEP_COPY : FREELANCER_STEP_COPY;
	const earnedSteps = SIM_STEPS[subjectType][position];
	const checklist: DiscoveryChecklistItem[] = steps.map((w) => {
		const c = copy[w.id];
		const earned = earnedSteps[w.id] ?? 0;
		const completed = earned >= w.points;
		const branch = completed ? c.done : earned > 0 && c.partial ? c.partial : c.open;
		return {
			id: w.id,
			title: c.title,
			subtitle: branch.subtitle,
			points: w.points,
			earned,
			completed,
			href: branch.href(base),
			unlocks: w.id === "setup_payouts" || w.id === "setup_roster" ? "explore" : null,
			parts: subjectType === "freelancer" && w.id === "setup_profile"
				? simulatedParts(base, earned)
				: [],
			group: subjectType === "freelancer" ? FREELANCER_STEP_GROUPS[w.id] ?? null : null,
		};
	});
	const signals = signalCopy(subjectType, base);
	const earnedSignals = SIM_SIGNALS[position];
	const factors: DiscoveryFactor[] = DISCOVERY_FACTORS.map((f) => {
		const list = f.signals.map((s) => ({
			id: s.id,
			title: signals[s.id].title,
			points: s.points,
			earned: Math.min(s.points, earnedSignals[s.id] ?? 0),
			href: signals[s.id].href,
		}));
		return {
			id: f.id,
			title: FACTOR_TITLES[f.id],
			points: f.points,
			earned: Math.min(f.points, list.reduce((sum, s) => sum + s.earned, 0)),
			signals: list,
		};
	});
	const setupPoints = checklist.reduce((sum, item) => sum + item.earned, 0);
	const growthPoints = factors.reduce((sum, f) => sum + f.earned, 0);
	const setupDone = discoverySetupComplete(checklist);
	const score = Math.min(DISCOVERY_SCORE_MAX, setupPoints + (setupDone ? growthPoints : 0));
	const blockers: DiscoveryBlocker[] = position !== "gated"
		? []
		: subjectType === "team"
		? ["members"]
		: ["identity", "payout"];
	const isMarketplaceEligible = blockers.length === 0;
	return {
		subjectType,
		handle: bare,
		score,
		tier: discoveryTierOf(score),
		phase: setupDone ? "growth" : "setup",
		setupPoints,
		growthPoints,
		isMarketplaceEligible,
		blockers,
		checklist,
		factors,
		railMinScore: DISCOVERY_RAIL_MIN_SCORE_DEFAULT,
		railEligible: isMarketplaceEligible && score >= DISCOVERY_RAIL_MIN_SCORE_DEFAULT,
		weekDelta: SIM_WEEK_DELTA[position],
	};
}
// #endregion
