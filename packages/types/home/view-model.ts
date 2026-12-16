import { z } from "zod";
import { StageDisplayStatus } from "../projects/stage-status.ts";
import { ProjectViewerRole } from "../projects/summary.ts";
import { DiscoveryScoreSchema, DiscoverySubjectType } from "../explore/discovery-score.ts";
import { HomeContextSchema, HomeTab } from "./context.ts";
import { PresenceDocumentSchema } from "../org/presence.ts";
import { ProfileHoursSchema } from "../profile/profile.ts";

/**
 * `home` view model — everything the signed-in `/home` command center paints in its first byte, for
 * one tab (PRD-A1).
 *
 * A projection, never a table: every figure is read from a service the rest of the product already
 * trusts (the wallet, the project feed, the workspace console, the schedule, the setup progress) and
 * carried here as plain JSON, so it serialises across the island boundary unchanged. Money is carried
 * as integer minor units WITH the server-formatted `display` string beside it (Decision #55: the
 * client never formats, totals or converts money). Instants are ISO-8601 strings.
 *
 * Each section is its own {@link homeRead}: one read that fails says so in its own place, and the
 * rest of the page still renders — never a whole-page 503 because the basket was unreachable.
 */

// #region Primitives
const iso = z.string().max(40);
const href = z.string().max(300);
const cents = z.number().int();

/** A section's read: its data, or the sentence that says why it could not be made. */
export function homeRead<T extends z.ZodType>(data: T) {
	return z.discriminatedUnion("ok", [
		z.object({ ok: z.literal(true), data }),
		z.object({ ok: z.literal(false), message: z.string().max(300) }),
	]);
}

/** The TypeScript form of {@link homeRead}. */
export type HomeRead<T> = { ok: true; data: T } | { ok: false; message: string };

/** An amount: minor units, its currency, and the server's formatting of it. */
export const HomeMoneySchema = z.object({
	cents,
	currency: z.string().length(3),
	display: z.string().max(40),
	/** Whether the figure was converted from other currencies at today's rates (`≈`). */
	estimated: z.boolean().default(false),
});
export type HomeMoney = z.infer<typeof HomeMoneySchema>;
// #endregion

// #region Header
/** The verification crest a principal earned (`VERIFICATION_STAMP_META`'s glyphs), or `none`. */
export const HomeVerificationBadge = z.enum([
	"none",
	"seal-check",
	"shield-check",
	"keystone-check",
]);
export type HomeVerificationBadge = z.infer<typeof HomeVerificationBadge>;

/**
 * The status a person's avatar pip and the band's status control draw (Decision #701): a hand-set
 * one (`available` · `busy` · `tentative` · `focus` · `not_working`), or what Auto reads from the
 * calendar and the working hours, which adds `away` (outside them). StatusDot's six shapes.
 */
export const HomeAvailability = z.enum([
	"available",
	"busy",
	"tentative",
	"focus",
	"not_working",
	"away",
]);
export type HomeAvailability = z.infer<typeof HomeAvailability>;

/** One Reliability Index term as `org.fn_recompute_standing` scored it. */
export const HomeStandingTermSchema = z.object({
	key: z.string().max(40),
	label: z.string().max(60),
	/** The term's score, 0–100. */
	score: z.number().min(0).max(100),
	/** The term's weight dial, 0–100. */
	weight: z.number().min(0).max(100),
	/** Whether the score is the platform baseline (not enough history of the subject's own yet). */
	baseline: z.boolean(),
	/** Whether it is 0 only because there is nothing to score yet (no review, funded work or delivery). */
	empty: z.boolean().optional(),
});
export type HomeStandingTerm = z.infer<typeof HomeStandingTermSchema>;

/**
 * A seller's Reliability Index as the header's ring draws it (Decision #767): the score, the terms behind
 * it and what the next rung still needs, all read off the header's own wallet read.
 */
export const HomeReliabilitySchema = z.object({
	/** The Reliability Index, 0–100. */
	score: z.number().min(0).max(100),
	/** The rung it has earned ("Established"). */
	label: z.string().max(40),
	stagesCompleted: z.number().int().min(0),
	/** The terms that weigh anything, in scoring order. */
	terms: z.array(HomeStandingTermSchema).max(8),
	/** Points an active penalty takes off the terms' total; 0 without one. */
	penaltyPoints: z.number().min(0).max(100),
	/** The next rung's name; `null` at the top. */
	nextLabel: z.string().max(40).nullable(),
	/** Index points and completed stages still needed for it. */
	scoreToNext: z.number().min(0),
	stagesToNext: z.number().int().min(0),
});
export type HomeReliability = z.infer<typeof HomeReliabilitySchema>;

/** Who the home is for — the person, or the team / business acted as. */
export const HomeIdentitySchema = z.object({
	displayName: z.string().max(120),
	/** The principal's `@handle` without the `@`; `null` while it is unresolved. */
	handle: z.string().max(40).nullable(),
	avatarUrl: z.string().max(600).nullable(),
	/**
	 * How far the principal is set up, 0–100: the person's `org.fn_compute_profile_setup_progress`
	 * score, or the share of an entity's Draft-First steps done. `null` when it cannot be read — the
	 * header then draws no ring, never a ring at 0%.
	 */
	profileCompletenessPct: z.number().int().min(0).max(100).nullable(),
	verificationBadge: HomeVerificationBadge,
	/** The crest's claim ("Identity verified"); `null` with no crest. */
	verificationLabel: z.string().max(60).nullable(),
	/**
	 * The person's status now (Decision #701, amending #676 (A)): a hand-set status until it lapses;
	 * under Auto, what the calendar says holds the time, else the published working hours (`available`
	 * inside them, `away` outside them; Decision #680 ruling (B)). `null` when there is nothing to
	 * say, or the principal is an entity.
	 */
	availabilityStatus: HomeAvailability.nullable(),
	/** "Available now" / "Busy" / "Away" with the next edge ("until 5:30 PM"); `null` beside a `null` status. */
	availabilityLabel: z.string().max(80).nullable(),
	/**
	 * The working-hours editor Auto reads: the status control's way there, and its fallback before the
	 * page is interactive. `null` for an entity, which publishes no hours of its own.
	 */
	availabilityHref: href.nullable().optional(),
	/**
	 * The person's own status document (Decision #701), so the band's status control seeds the shared
	 * store and redraws as it is changed. A person's home only; absent or `null` otherwise.
	 */
	presence: PresenceDocumentSchema.nullable().optional(),
	/** The published working hours Auto reads, so the control's Auto row agrees with the dot. */
	presenceHours: ProfileHoursSchema.nullable().optional(),
	/** The earned Standing rung — a seller-side home only (a person with the suite, or a team). */
	standingRung: z.object({
		level: z.number().int().min(1).max(5).nullable(),
		label: z.string().max(40),
	}).nullable(),
	/**
	 * The Reliability Index ring beside the facts (Decision #767): a seller-side home's only. `null` for a
	 * buyer, for a member who may not open the team's Finance, and when the wallet could not be read; absent
	 * on a view model built before it, and on the entity console.
	 */
	reliability: HomeReliabilitySchema.nullable().optional(),
	/**
	 * The client trust score a buyer-side home carries, on the reviews' 0–5 scale (a warning below
	 * 3.00 once three reviews stand). Only a business has a readable one today
	 * (`org.get_profile_view`'s `client_trust`); a person's is `null`.
	 */
	clientTrustScore: z.object({
		score: z.number().min(0).max(5),
		reviewCount: z.number().int().min(0),
		warned: z.boolean(),
	}).nullable(),
});
export type HomeIdentity = z.infer<typeof HomeIdentitySchema>;

/** One principal the viewer may act as, with the one the session acts as marked. */
export const HomeSwitcherEntrySchema = z.object({
	kind: z.enum(["personal", "team", "business", "enterprise"]),
	/** The user id for `personal`, the entity id otherwise — what `POST /api/context/switch` names. */
	id: z.string().max(64),
	name: z.string().max(120),
	handle: z.string().max(40).nullable(),
	avatarUrl: z.string().max(600).nullable(),
	/** The principal's own console or profile. */
	href,
	active: z.boolean(),
});
export type HomeSwitcherEntry = z.infer<typeof HomeSwitcherEntrySchema>;

/** The active principal's spendable balance, and whether it may be topped up from here. */
export const HomeWalletSummarySchema = z.object({
	availableCents: cents,
	currency: z.string().length(3),
	availableDisplay: z.string().max(40),
	estimated: z.boolean(),
	/** `top_up` is among the wallet's quick actions for this viewer (not merely the principal). */
	canTopUp: z.boolean(),
	/** The principal's wallet (`/wallet?w=…`). */
	href,
});
export type HomeWalletSummary = z.infer<typeof HomeWalletSummarySchema>;

/** A `+ Create` entry — the shell's Create menu, so the two surfaces never disagree (#295). */
export const HomeCreateActionSchema = z.object({
	key: z.enum(["project", "team", "business", "service", "product"]),
	label: z.string().max(60),
	href,
});
export type HomeCreateAction = z.infer<typeof HomeCreateActionSchema>;

/** Where the header's own menu leads — resolved for the principal, so the page builds no address. */
export const HomeHeaderLinksSchema = z.object({
	/** The principal's public face: the person's profile, or the entity's console. */
	profile: href,
	/** Account settings — the person's (`/settings`), or the entity console's Settings module. */
	settings: href,
	/** The principal's wallet; `null` for a 13–17 account. */
	wallet: href.nullable(),
	/** The wallet with its top-up open; `null` where the viewer may not add money here. */
	topUp: href.nullable(),
});
export type HomeHeaderLinks = z.infer<typeof HomeHeaderLinksSchema>;

/** The band every tab shares. */
export const HomeHeaderSchema = z.object({
	identity: HomeIdentitySchema,
	links: HomeHeaderLinksSchema,
	switcher: homeRead(z.array(HomeSwitcherEntrySchema)),
	/** `null` for a restricted account, which holds no wallet surface (Decision #192). */
	wallet: homeRead(HomeWalletSummarySchema).nullable(),
	createActions: z.array(HomeCreateActionSchema),
});
export type HomeHeader = z.infer<typeof HomeHeaderSchema>;
// #endregion

// #region Overview — setup checklist
/** Whose checklist it is. */
export const HomeChecklistAudience = z.enum([
	"freelancer",
	"client",
	"team",
	"business",
	"restricted",
]);
export type HomeChecklistAudience = z.infer<typeof HomeChecklistAudience>;

/** One step: its words, whether it is done, and where it is done. */
export const HomeChecklistStepSchema = z.object({
	key: z.string().max(40),
	label: z.string().max(80),
	/** What doing it gets them — never a bare instruction; `null` where nothing more needs saying. */
	note: z.string().max(200).nullable(),
	done: z.boolean(),
	href,
	/**
	 * Whether THIS viewer may act on the step. An entity step the viewer holds no right for, or a
	 * verification already with the reviewers, is listed but offers nothing (#306).
	 */
	actionable: z.boolean(),
});
export type HomeChecklistStep = z.infer<typeof HomeChecklistStepSchema>;

/** The setup checklist: every applicable step, the count, and the one call to action. */
export const HomeChecklistSchema = z.object({
	audience: HomeChecklistAudience,
	steps: z.array(HomeChecklistStepSchema),
	completedCount: z.number().int().min(0),
	totalCount: z.number().int().min(0),
	/**
	 * The one next step: for a person, the step `org.fn_compute_profile_setup_progress` names as the
	 * highest-yield next action (Decision #155), else the first open step the viewer may act on.
	 * `money` marks a step that starts a money flow — a payout account (Decision #225), a business's
	 * first funds (#248) — which the page fills as tier 1; any other step is tier 3. `null` when
	 * everything is done or nothing is the viewer's to do.
	 */
	primaryCta: z.object({
		key: z.string().max(40),
		label: z.string().max(80),
		href,
		money: z.boolean(),
	}).nullable(),
});
export type HomeChecklist = z.infer<typeof HomeChecklistSchema>;
// #endregion

// #region Overview — needs attention
/**
 * What needs the viewer. Buyer-side kinds come first in the enum, seller-side after; the order of the
 * QUEUE is urgency, never this list ({@link import("./attention.ts").rankAttention}).
 */
export const HomeAttentionKind = z.enum([
	"submission_review",
	"ticket_needs_funding",
	"application_pending",
	"join_request",
	"spend_approval",
	"quote_response",
	"claim_expiring",
	"ticket_in_progress",
	"revision_requested",
	"fair_exit_contest",
	"stage_invitation",
	"quote_request",
]);
export type HomeAttentionKind = z.infer<typeof HomeAttentionKind>;

/** How pressing an item is, from its deadline and the server's clock. */
export const HomeUrgency = z.enum(["overdue", "due_soon", "open"]);
export type HomeUrgency = z.infer<typeof HomeUrgency>;

/** One actionable item. */
export const HomeAttentionItemSchema = z.object({
	/** Stable across reads: `<kind>:<source id>`. */
	id: z.string().max(160),
	kind: HomeAttentionKind,
	side: z.enum(["buyer", "seller"]),
	title: z.string().max(200),
	/**
	 * Where it sits, one fact each ("Helia rebrand", "Stage 2") — the page sets them as one MetaLine,
	 * never a hand-joined string (§B.11.2). Empty when it sits nowhere narrower than the account.
	 */
	context: z.array(z.string().max(200)).max(4),
	href,
	/** The deadline that makes it urgent (an auto-approval, a claim's expiry); `null` for none. */
	dueAt: iso.nullable(),
	urgency: HomeUrgency,
	/** When it started waiting — the tie-break among items with the same urgency and no deadline. */
	since: iso.nullable(),
	amount: HomeMoneySchema.nullable(),
});
export type HomeAttentionItem = z.infer<typeof HomeAttentionItemSchema>;

/** The attention queue, urgency-sorted, with the inbox's compact summary. */
export const HomeAttentionSchema = z.object({
	items: z.array(HomeAttentionItemSchema),
	/** The sources that could not be read; their items are missing, and the queue says so. */
	unavailable: z.array(z.string().max(80)),
	notifications: homeRead(z.object({
		/** Unread notices — every context's, since the inbox is the person's (`comms.get_notification_summary`). */
		unread: z.number().int().min(0),
		/** Not yet seen — what drives a dot, where a surface shows no count. */
		unseen: z.number().int().min(0),
		href,
	})),
});
export type HomeAttention = z.infer<typeof HomeAttentionSchema>;
// #endregion

// #region Overview — active work
/** One engagement in flight, with its stage roll-up and the ways back into it. */
export const HomeActiveProjectSchema = z.object({
	slug: z.string().max(120),
	title: z.string().max(160),
	kind: z.enum(["project", "service"]),
	role: ProjectViewerRole,
	/** The workspace it belongs to ("Personal", "Northwind Studio"). */
	scopeLabel: z.string().max(120),
	counterparty: z.string().max(120).nullable(),
	stages: z.object({
		completed: z.number().int().min(0),
		total: z.number().int().min(0),
		/** The stage in front — its `deriveStageDisplayStatus` status; `null` when none is open. */
		current: z.object({
			title: z.string().max(160),
			status: StageDisplayStatus,
			label: z.string().max(40),
			blocked: z.boolean(),
		}).nullable(),
	}).nullable(),
	links: z.object({ overview: href, board: href, timeline: href, discussion: href }),
	updatedAt: iso,
	unread: z.boolean(),
});
export type HomeActiveProject = z.infer<typeof HomeActiveProjectSchema>;

/** The proposal allowance (Decision #154) in the four figures a home shows. */
export const HomeProposalAllowanceSchema = z.object({
	weeklyUsed: z.number().int().min(0),
	weeklyCap: z.number().int().min(0),
	/** Units left this week — what the account popover's line counts ("38/50 weekly"). */
	weeklyRemaining: z.number().int().min(0),
	/** Buffer tokens ready now — a spend needs one AND a weekly unit. */
	readyTokens: z.number().int().min(0),
	readyCap: z.number().int().min(0),
	/** When the next buffer token drips back; `null` while the buffer is full. */
	nextReplenishAt: iso.nullable(),
	weeklyResetsAt: iso,
	canApply: z.boolean(),
	/** Whether the meters refuse (`proposal_allowance_enforced`) or only report. */
	enforced: z.boolean(),
});
export type HomeProposalAllowance = z.infer<typeof HomeProposalAllowanceSchema>;

/** The first engagements in flight, and how many there are in all. */
export const HomeActiveProjectsSchema = z.object({
	items: z.array(HomeActiveProjectSchema),
	/** Every active engagement the principal has, of which {@link items} are the first four. */
	total: z.number().int().min(0),
	/** The full list (`/projects`). */
	href,
});
export type HomeActiveProjects = z.infer<typeof HomeActiveProjectsSchema>;

/** Active work: the top engagements and, on a seller-side home, the allowance. */
export const HomeActiveWorkSchema = z.object({
	projects: homeRead(HomeActiveProjectsSchema),
	/** `null` on a buyer-side or restricted home, which sends no proposals. */
	allowance: homeRead(HomeProposalAllowanceSchema).nullable(),
});
export type HomeActiveWork = z.infer<typeof HomeActiveWorkSchema>;
// #endregion

// #region Overview — upcoming schedule
/** A sitting or a call in the next 48 hours. */
export const HomeUpcomingItemSchema = z.object({
	id: z.string().max(120),
	kind: z.enum(["session", "group_session", "discovery_call"]),
	title: z.string().max(200),
	startsAt: iso,
	endsAt: iso,
	/** The zone the viewer reads times in (their calendar's), for the client to format locally. */
	timeZone: z.string().max(64),
	/** The meeting room (`/meet/rom-…`); `null` when no room is attached yet. */
	joinUrl: href.nullable(),
	/** When the room's join opens — `session_join_lead_minutes` before the start. */
	joinOpensAt: iso,
	/** Whether the server's clock is inside [opens, end). The room re-checks on joining. */
	isWithinJoinWindow: z.boolean(),
	href: href.nullable(),
});
export type HomeUpcomingItem = z.infer<typeof HomeUpcomingItemSchema>;

export const HomeUpcomingSchema = z.object({
	windowHours: z.number().int().min(1),
	/** The zone of the viewer's own calendar — the one the page formats every time in. */
	timeZone: z.string().max(64),
	items: z.array(HomeUpcomingItemSchema),
});
export type HomeUpcoming = z.infer<typeof HomeUpcomingSchema>;
// #endregion

// #region Overview — basket rail
export const HomeBasketItemSchema = z.object({
	id: z.string().max(64),
	title: z.string().max(200),
	kind: z.string().max(40),
	thumbnailUrl: z.string().max(600).nullable(),
	priceCents: cents,
	currency: z.string().length(3),
	priceDisplay: z.string().max(40),
	href: href.nullable(),
});
export type HomeBasketItem = z.infer<typeof HomeBasketItemSchema>;

export const HomeBasketSchema = z.object({
	items: z.array(HomeBasketItemSchema),
	itemCount: z.number().int().min(0),
	href,
});
export type HomeBasket = z.infer<typeof HomeBasketSchema>;
// #endregion

// #region Overview
/**
 * The viewer's own Discovery Score (Decisions #670, #675): a freelancer's in their personal home, a
 * team's in its home for a member who edits its profile. Private to the owner — Home is the owner's
 * page. `score` is `null` when there is nothing to show; `note` is set when the read failed.
 */
export const HomeDiscoverySchema = z.object({
	subjectType: DiscoverySubjectType,
	/** The person's username or the team's slug (no `@`), for the dev simulation's routes. */
	handle: z.string().max(80),
	score: DiscoveryScoreSchema.nullable(),
	note: z.string().max(300).nullable(),
});
export type HomeDiscovery = z.infer<typeof HomeDiscoverySchema>;

// #region Overview — the command center's grid (Decision #676)
/**
 * When a person's work in hand should be finished, at their own pace (`org.entity_standing.busy_until`,
 * Decision #769): what search predicts their delivery dates from, and never a limit. `until` is `null` with
 * nothing in hand. The object is `null` for a team, a buyer, or a figure that could not be read.
 */
export const HomeWorkInHandSchema = z.object({ until: z.string().nullable() });
export type HomeWorkInHand = z.infer<typeof HomeWorkInHandSchema>;

/**
 * The money snapshot the Overview's side column opens with, read from
 * the wallet overview every tab already reads. A seller-side home's escrow held, money clearing, money
 * available and, for a person, when their work in hand should be finished; a
 * buyer-side home's escrow committed, pool, spend awaiting approval and live engagements.
 */
export const HomePulseSchema = z.discriminatedUnion("side", [
	z.object({
		side: z.literal("seller"),
		currency: z.string().length(3),
		inEscrowCents: cents,
		clearing7dCents: cents,
		availableCents: cents,
		workInHand: HomeWorkInHandSchema.nullable(),
	}),
	z.object({
		side: z.literal("buyer"),
		currency: z.string().length(3),
		activeEscrowCents: cents,
		availablePoolCents: cents,
		/** A business's spend requests awaiting approval; `null` for a person. */
		awaitingApprovalCents: cents.nullable(),
		/** Live engagements; `null` when the feed could not be read. */
		activeEngagements: z.number().int().min(0).nullable(),
	}),
]);
export type HomePulse = z.infer<typeof HomePulseSchema>;

/** The proposals a seller has out, awaiting the client's answer. */
export const HomeProposalsSchema = z.object({
	pending: z.number().int().min(0),
	/** The newest pending ones, at most three. */
	items: z.array(z.object({
		id: z.string().max(64),
		projectTitle: z.string().max(200),
		/** The stage or role it is for, when it names one. */
		detail: z.string().max(200).nullable(),
		href,
		sentAt: iso,
		/** The team it was filed for; `null` when the person applied for themself. */
		teamName: z.string().max(120).nullable(),
	})).max(3),
});
export type HomeProposals = z.infer<typeof HomeProposalsSchema>;

/** Something the principal started and has not published: a project brief, a service or a product. */
export const HomeDraftSchema = z.object({
	id: z.string().max(120),
	kind: z.enum(["project", "service", "product"]),
	title: z.string().max(200),
	/** Where it is finished: the project's setup, or the listing's editor. */
	href,
	updatedAt: iso,
});
export type HomeDraft = z.infer<typeof HomeDraftSchema>;

/** An open brief that matches a seller's skills, with its escrow budget. */
export const HomeBriefSchema = z.object({
	id: z.string().max(120),
	title: z.string().max(200),
	/** The client's name as the brief shows it publicly. */
	client: z.string().max(160),
	/** "Pipeline" or "One-off". */
	classification: z.string().max(40),
	budget: HomeMoneySchema.nullable(),
	href,
});
export type HomeBrief = z.infer<typeof HomeBriefSchema>;

/** One team the person belongs to: its mark, a sample of its people, and its live work. */
export const HomeTeamSchema = z.object({
	id: z.string().max(64),
	name: z.string().max(120),
	handle: z.string().max(40),
	avatarUrl: z.string().max(600).nullable(),
	/** The viewer's role there ("Owner", "Member"). */
	roleLabel: z.string().max(40),
	memberCount: z.number().int().min(0),
	/** Up to five member faces — a sample; the count is {@link memberCount}. */
	faces: z.array(z.object({
		name: z.string().max(120),
		avatarUrl: z.string().max(600).nullable(),
	})).max(5),
	activeProjects: z.number().int().min(0),
	/** Whether the team is still a draft (not yet published). */
	draft: z.boolean(),
	/** The team's console. */
	href,
});
export type HomeTeam = z.infer<typeof HomeTeamSchema>;

/** The person's teams, the first few, with where to start one. */
export const HomeTeamsSchema = z.object({
	items: z.array(HomeTeamSchema),
	total: z.number().int().min(0),
	/** The teams roster (`/teams`). */
	href,
	/** Create Team, when the shell's Create menu offers it here; else `null`. */
	createHref: href.nullable(),
});
export type HomeTeams = z.infer<typeof HomeTeamsSchema>;
// #endregion

export const HomeOverviewSchema = z.object({
	checklist: homeRead(HomeChecklistSchema),
	attention: HomeAttentionSchema,
	activeWork: HomeActiveWorkSchema,
	upcoming: homeRead(HomeUpcomingSchema),
	/** `null` for a restricted account: it holds no basket (Decision #192). */
	basket: homeRead(HomeBasketSchema).nullable(),
	/** Absent or `null` for a viewer who is not a seller here (a client, a business, a minor). */
	discovery: HomeDiscoverySchema.nullable().optional(),
	/** The side column's four figures; `null` for a restricted account, which holds no wallet. */
	pulse: homeRead(HomePulseSchema).nullable().optional(),
	/** A seller's proposals awaiting an answer; `null` on a buyer-side or restricted home. */
	proposals: homeRead(HomeProposalsSchema).nullable().optional(),
	/** Unpublished project briefs and listings, newest first; `null` on a restricted home. */
	drafts: homeRead(z.array(HomeDraftSchema)).nullable().optional(),
	/**
	 * Open briefs matching a seller's skills — offered only while the seller has fewer than two live
	 * engagements, so Home always has a next move. `null` when not offered.
	 */
	briefs: homeRead(z.array(HomeBriefSchema)).nullable().optional(),
	/** A person's teams, on a personal seller home only; `null` elsewhere. */
	teams: homeRead(HomeTeamsSchema).nullable().optional(),
});
export type HomeOverview = z.infer<typeof HomeOverviewSchema>;
// #endregion

// #region Analytics
/** One day of a 30-day series (`YYYY-MM-DD` in the wallet's zone). */
export const HomeSeriesPointSchema = z.object({
	date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	cents,
});
export type HomeSeriesPoint = z.infer<typeof HomeSeriesPointSchema>;

// #region Analytics — the bento's reads (Decision #680)
/** The Money In chart's window: the Analytics tab's `?range=` (default `30d`). */
export const HomeAnalyticsRange = z.enum(["7d", "30d", "90d", "12m"]);
export type HomeAnalyticsRange = z.infer<typeof HomeAnalyticsRange>;

/** One bucket of a cash-flow window, in the principal's wallet currency. */
export const HomeFlowPointSchema = z.object({
	/** The axis label ("5 Oct"). */
	label: z.string().max(40),
	/** The bucket's full name for the tooltip ("Week of 5 Oct"). */
	name: z.string().max(60),
	inCents: cents,
	outCents: cents,
	/** In less out; may be negative. */
	netCents: cents,
});
export type HomeFlowPoint = z.infer<typeof HomeFlowPointSchema>;

/**
 * The window the Analytics tab charts: the wallet's own `finance.ledger_flow` read
 * (`WalletBackendService.activity`), never a second sum of the ledger.
 */
export const HomeFlowSchema = z.object({
	range: HomeAnalyticsRange,
	currency: z.string().length(3),
	points: z.array(HomeFlowPointSchema).max(64),
	totals: z.object({ in: HomeMoneySchema, out: HomeMoneySchema, net: HomeMoneySchema }),
});
export type HomeFlow = z.infer<typeof HomeFlowSchema>;

/** The three lines a seller earns on, and whatever else came in. */
export const HomeRevenueSource = z.enum([
	"staged_projects",
	"services",
	"digital_products",
	"other",
]);
export type HomeRevenueSource = z.infer<typeof HomeRevenueSource>;

/** One line of the revenue mix over the window, with its share of everything earned. */
export const HomeRevenueSliceSchema = z.object({
	key: HomeRevenueSource,
	label: z.string().max(60),
	amount: HomeMoneySchema,
	shareBp: z.number().int().min(0).max(10_000),
});
export type HomeRevenueSlice = z.infer<typeof HomeRevenueSliceSchema>;

/** One day of profile reach: distinct signed-in viewers, and how many of them had looked before. */
export const HomeReachPointSchema = z.object({
	date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	viewers: z.number().int().min(0),
	returning: z.number().int().min(0),
});
export type HomeReachPoint = z.infer<typeof HomeReachPointSchema>;

/**
 * Who looked over the last 30 days. Profile viewers are aggregates only, read through a definer over
 * `org.recent_views` with the trending read's floor: below three distinct people the window is
 * `floored` and carries no figure and no series, so no lone visit can be read back. Listing reach is
 * the catalogue's own rollups. "Hiring now" (viewers with an open brief) is not measured yet and has
 * no field: the page says so (Decision #680 ruling (C)).
 */
export const HomeReachSchema = z.object({
	floored: z.boolean(),
	viewers: z.number().int().min(0).nullable(),
	returning: z.number().int().min(0).nullable(),
	series: z.array(HomeReachPointSchema).max(31),
	/** The listings' search impressions, clicks and page views; `null` with nothing published. */
	listings: z.object({
		impressions: z.number().int().min(0),
		clicks: z.number().int().min(0),
		views: z.number().int().min(0),
	}).nullable(),
});
export type HomeReach = z.infer<typeof HomeReachSchema>;

/**
 * Inquiries over the last 30 days and how many became paid work: an inquiry is a buyer's first
 * contact on a listing or profile (`catalogue` client pipeline's `inquiries` lane); converted means
 * it reached an order or an engagement.
 */
export const HomeConversionSchema = z.object({
	inquiries: z.number().int().min(0),
	converted: z.number().int().min(0),
	/** `converted ÷ inquiries`, a whole percent; `null` with no inquiry to divide by. */
	ratePct: z.number().int().min(0).max(100).nullable(),
});
export type HomeConversion = z.infer<typeof HomeConversionSchema>;

/** One listing ranked by what it did over the last 30 days. */
export const HomeOfferingSchema = z.object({
	id: z.string().max(64),
	kind: z.enum(["service", "product"]),
	title: z.string().max(200),
	/** The listing's analytics in its editor, or its public page. */
	href,
	views: z.number().int().min(0),
	orders: z.number().int().min(0),
	/** Gross over the window; `null` when the rollup holds none. */
	gross: HomeMoneySchema.nullable(),
});
export type HomeOffering = z.infer<typeof HomeOfferingSchema>;

/** A search phrase the listings were shown for, from the catalogue's query rollups. */
export const HomeKeywordSchema = z.object({
	query: z.string().max(120),
	impressions: z.number().int().min(0),
	clicks: z.number().int().min(0),
});
export type HomeKeyword = z.infer<typeof HomeKeywordSchema>;
// #endregion

/** A seller-side home's analytics: money in flight, load, Standing and the month's earnings. */
export const HomeSellerAnalyticsSchema = z.object({
	side: z.literal("seller"),
	currency: z.string().length(3),
	inEscrowCents: cents,
	clearing7dCents: cents,
	availableCents: cents,
	display: z.object({
		inEscrow: z.string().max(40),
		clearing7d: z.string().max(40),
		available: z.string().max(40),
	}),
	workInHand: HomeWorkInHandSchema.nullable(),
	standing: z.object({
		level: z.number().int().min(1).max(5),
		label: z.string().max(40),
		/** The continuous Reliability Index, 0–100. */
		score: z.number().min(0).max(100),
		/**
		 * The three pillars the home names. Only deadline adherence is a scored term today (`on_time`);
		 * velocity and first-time accuracy have no stored term, so they read `null` rather than a guess.
		 */
		pillars: z.object({
			velocity: HomeStandingTermSchema.nullable(),
			accuracy: HomeStandingTermSchema.nullable(),
			deadlineAdherence: HomeStandingTermSchema.nullable(),
		}),
		terms: z.array(HomeStandingTermSchema),
		/**
		 * What each rung earns (finance-model.md §16.3), and what the next one still needs. Standing never
		 * changes a fee, so none is here.
		 */
		rewards: z.object({
			/** The next rung's name; `null` at the top. */
			nextLabel: z.string().max(40).nullable(),
			/** Index points and completed stages still needed for the next rung. */
			scoreToNext: z.number().min(0),
			stagesToNext: z.number().int().min(0),
			/** The ladder, lowest rung first. */
			ladder: z.array(z.object({
				level: z.number().int().min(1).max(5),
				label: z.string().max(40),
				/** Days until money a client releases by their own Approve clears. */
				clearingDays: z.number().int().min(0).max(60),
				/** Promoted placements earned each calendar quarter. */
				earnedPlacements: z.number().int().min(0).max(50),
			})).max(5),
		}).nullable().optional(),
		/** What the seller pays (finance-model.md §1.1–§1.2), the same at every rung and on every plan. */
		fees: z.object({
			/** The stage commission's brackets by what one client has paid them; `upTo` is `null` for no bound. */
			stageTiers: z.array(z.object({
				upTo: z.string().max(40).nullable(),
				rateBp: z.number().int().min(0),
			})).max(10),
			/** The commission on a product sale. */
			productBp: z.number().int().min(0),
		}).nullable().optional(),
	}).nullable(),
	/** CREATE mastery per letter; `null` while no read of `org.create_mastery` exists. */
	createMastery: z.array(z.object({
		key: z.string().max(40),
		label: z.string().max(60),
		score: z.number().min(0).max(100),
	})).nullable(),
	/** Money in per day over the last 30 days. */
	earnings30d: z.array(HomeSeriesPointSchema),
	/** What is on its way, by the day it is expected (escrow still to release, money clearing). */
	pipeline: z.array(z.object({
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
		cents,
		basis: z.enum(["clearing", "stage_due", "awaiting_approval"]),
		label: z.string().max(160),
		href: href.nullable(),
	})),
	// Decision #680's bento. Each is optional so a view model built before it still parses.
	/** The Money In chart's window. */
	flow: homeRead(HomeFlowSchema).optional(),
	/** Earned over the last 30 days less the platform's fees and refunds; `null` when unreadable. */
	netEarnings30d: HomeMoneySchema.nullable().optional(),
	/** Where the last 30 days' earnings came from; `null` when unreadable. */
	revenueMix: z.array(HomeRevenueSliceSchema).max(4).nullable().optional(),
	/** Profile and listing reach; `null` for a team (it has no viewer read yet). */
	reach: homeRead(HomeReachSchema).nullable().optional(),
	/** Inquiry conversion; `null` when the client pipeline could not be read. */
	conversion30d: HomeConversionSchema.nullable().optional(),
	/** The best five listings by orders, then views. */
	offerings: homeRead(z.array(HomeOfferingSchema).max(5)).nullable().optional(),
	/** The top eight search phrases by impressions. */
	keywords: homeRead(z.array(HomeKeywordSchema).max(8)).nullable().optional(),
});
export type HomeSellerAnalytics = z.infer<typeof HomeSellerAnalyticsSchema>;

/** A buyer-side home's analytics: money committed, the month's spend and who it re-hires. */
export const HomeBuyerAnalyticsSchema = z.object({
	side: z.literal("buyer"),
	currency: z.string().length(3),
	activeEscrowCents: cents,
	availablePoolCents: cents,
	/**
	 * A business's open spend requests awaiting approval (`moneyTiles.awaitingApproval`); `null` for a
	 * person, who files none.
	 */
	awaitingApprovalCents: cents.nullable(),
	display: z.object({
		activeEscrow: z.string().max(40),
		availablePool: z.string().max(40),
		awaitingApproval: z.string().max(40).nullable(),
	}),
	/** The principal's live engagements (active or paused); `null` when the feed could not be read. */
	activeEngagements: z.number().int().min(0).nullable(),
	/** Money out per day over the last 30 days. */
	spend30d: z.array(HomeSeriesPointSchema),
	/** Stages completed per week; `null` while no read measures stage completion time. */
	stageVelocity: z.object({ completedLast30d: z.number().int().min(0) }).nullable(),
	/** A business's bench: who it has hired, and how many it hired again. `null` for a person. */
	bench: z.object({
		size: z.number().int().min(0),
		rehired: z.number().int().min(0),
		rehireRatePct: z.number().int().min(0).max(100),
		href,
	}).nullable(),
	/** The spend chart's window (Decision #680); optional so an older view model still parses. */
	flow: homeRead(HomeFlowSchema).optional(),
});
export type HomeBuyerAnalytics = z.infer<typeof HomeBuyerAnalyticsSchema>;

export const HomeAnalyticsSchema = z.discriminatedUnion("side", [
	HomeSellerAnalyticsSchema,
	HomeBuyerAnalyticsSchema,
]);
export type HomeAnalytics = z.infer<typeof HomeAnalyticsSchema>;
// #endregion

// #region Activity
/** The kinds of event the stream shows. */
export const HomeActivityKind = z.enum([
	"escrow_held",
	"escrow_released",
	"payment",
	"sale",
	"funds_added",
	"payout",
	"transfer",
	"refund",
	"fee",
	"stage_approved",
	"submission_uploaded",
	"submission_reviewed",
	"member_joined",
	"project_status_changed",
	"other",
]);
export type HomeActivityKind = z.infer<typeof HomeActivityKind>;

export const HomeActivityEventSchema = z.object({
	id: z.string().max(160),
	kind: HomeActivityKind,
	occurredAt: iso,
	title: z.string().max(200),
	/** The other side and the place, one fact each ("Helia Studio", "Website rebuild"). */
	details: z.array(z.string().max(200)).max(4),
	href: href.nullable(),
	/** Signed: money in is positive, money out negative. `null` for an event that moved no money. */
	amount: HomeMoneySchema.extend({ direction: z.enum(["in", "out"]) }).nullable(),
});
export type HomeActivityEvent = z.infer<typeof HomeActivityEventSchema>;

/**
 * The stream's filters (`?category=`): everything; money held, released, paid and moved; stages and
 * submissions; and team and membership changes. Each names the sources it reads, so a filter is a
 * read, never a hide over a page that was read whole.
 */
export const HomeActivityCategory = z.enum(["all", "money", "work", "team"]);
export type HomeActivityCategory = z.infer<typeof HomeActivityCategory>;

/** One page of the stream, newest first, with the opaque cursor of the next (older) page. */
export const HomeActivityPageSchema = z.object({
	category: HomeActivityCategory,
	/** The filters this principal's stream offers; `team` only on a team or business home. */
	categories: z.array(HomeActivityCategory),
	events: z.array(HomeActivityEventSchema),
	/** The page this is (`?before=`); `null` for the first. */
	cursor: z.string().max(200).nullable(),
	nextCursor: z.string().max(200).nullable(),
});
export type HomeActivityPage = z.infer<typeof HomeActivityPageSchema>;
// #endregion

// #region The view model
const HomeBase = z.object({
	context: HomeContextSchema,
	/** The server clock the page was resolved at — the client never decides "overdue" itself. */
	generatedAt: iso,
	/**
	 * How the viewer reads times: their locale, and the IANA zone of their own calendar (else of their
	 * published hours, else UTC), so the server formats every time once, as the page shows it.
	 */
	viewer: z.object({ locale: z.string().max(20), timeZone: z.string().max(64) }),
	header: HomeHeaderSchema,
});

/** The whole page, discriminated by its tab. */
export const HomeViewModelSchema = z.discriminatedUnion("tab", [
	HomeBase.extend({ tab: z.literal(HomeTab.enum.overview), overview: HomeOverviewSchema }),
	HomeBase.extend({
		tab: z.literal(HomeTab.enum.analytics),
		analytics: homeRead(HomeAnalyticsSchema),
	}),
	HomeBase.extend({
		tab: z.literal(HomeTab.enum.activity),
		activity: homeRead(HomeActivityPageSchema),
	}),
]);
export type HomeViewModel = z.infer<typeof HomeViewModelSchema>;
// #endregion
