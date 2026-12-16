import type { UserContext } from "@projective/types/auth";
import {
	type CatalogueDigest,
	consoleHref,
	type InquiryConversion,
	type ListingSummary,
	workspaceHref as listingWorkspaceHref,
} from "@projective/types/catalogue";
import type { ProjectItem } from "@projective/types/explore";
import {
	type ActivityRange,
	type ActivityView,
	type Basket,
	type FlowGrain,
	formatMoney,
	type IncomeSource,
	type IncomeSourcesView,
	type LedgerKind,
	type LedgerLine,
	type MoneyView,
	type ProposalAllowanceStatus,
	type WalletOverview,
} from "@projective/types/finance";
import {
	type ActivitySource,
	benchRehire,
	type HomeActiveProject,
	type HomeActiveProjects,
	type HomeActivityCategory,
	type HomeActivityEvent,
	type HomeActivityKind,
	HomeAnalyticsRange,
	type HomeBasket,
	type HomeBrief,
	type HomeBuyerAnalytics,
	type HomeChecklist,
	type HomeChecklistAudience,
	type HomeChecklistStep,
	type HomeContext,
	type HomeConversion,
	type HomeCreateAction,
	type HomeDraft,
	type HomeFlow,
	type HomeHeaderLinks,
	type HomeIdentity,
	type HomeKeyword,
	type HomeMoney,
	type HomeOffering,
	type HomeProposalAllowance,
	type HomeProposals,
	type HomePulse,
	type HomeReach,
	type HomeRead,
	type HomeReliability,
	type HomeRevenueSlice,
	type HomeRevenueSource,
	type HomeSellerAnalytics,
	type HomeStandingTerm,
	type HomeSwitcherEntry,
	type HomeTeams,
	type HomeUpcoming,
	type HomeUpcomingItem,
	type HomeVerificationBadge,
	type HomeWalletSummary,
	type HomeWorkInHand,
	joinWindowAt,
	percentDone,
} from "@projective/types/home";
import {
	type ProfileSetupProgress,
	type SetupAction,
	type SetupStepKey,
	VERIFICATION_STAMP_META,
	type VerificationStamp,
} from "@projective/types/org";
import type { ProfileReach, ProfileView } from "@projective/types/profile";
import { isOwnerRole, type ProjectSummary, type SentApplication } from "@projective/types/projects";
import type { CalendarEvent, SchedulePage } from "@projective/types/scheduling";
import type { AccountSetup, CurrentUser } from "@projective/types/user";
import {
	type ActingEnterprise,
	type ActivityEntry,
	type BusinessBench,
	type SetupStepId,
	type WorkspaceDetail,
	workspaceHref,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import type {
	AttentionDraft,
	HomeProjectRef,
	StageRollup,
	SubmissionEventRow,
} from "@server/services/projects/ProjectHomeService.ts";
import { createMenuOptions, PROJECT_CREATE_HREF } from "@features/shell/core/actions-model.ts";
import { switcherKinds } from "@features/shell/core/switcher-model.ts";
import { statusAt, statusLine } from "@features/shell/core/account-setup.ts";
import {
	SETUP_ACTION_LABEL,
	SETUP_ACTION_REASON,
	SETUP_STEP_LABEL,
	setupActionHref,
	setupChecklist,
	setupStepHref,
} from "@features/shell/core/setup-actions.ts";
import {
	addMoneyHrefFor,
	HERO_ACTION_LABEL,
	heroSteps,
} from "@features/workspaces/core/overview-model.ts";
import { walletHref } from "@features/wallet/core/wallet-model.ts";
import { walletIntentHref } from "@features/wallet/core/wallet-intent.ts";
import { itemHref } from "@features/explore/core/routing.ts";

/**
 * home-model — the pure builders that turn the reads `home-ssr.ts` made into the `/home` view model
 * (`@projective/types/home`). DOM-free and clock-explicit: every function takes the server's `now`,
 * so the queue's urgency and the schedule's join window are decided once, where the reads were made.
 *
 * Nothing here computes a rule another surface owns: the setup score is
 * `org.fn_compute_profile_setup_progress`'s, a stage's status `get_stage_display_statuses`', the
 * Create menu the shell's, an entity's checklist the console's (`heroSteps`), the money the wallet's
 * server-formatted figures. This module names, routes and arranges them.
 */

// #region Money
/** A wallet figure as the home carries it. */
export function homeMoney(view: MoneyView & { estimated?: boolean }): HomeMoney {
	return {
		cents: view.minor,
		currency: view.currency,
		display: view.display,
		estimated: view.estimated ?? false,
	};
}
// #endregion

// #region Identity
/** The crest a verification stamp draws, and its claim. */
export function badgeOf(
	stamp: VerificationStamp | null | undefined,
): { badge: HomeVerificationBadge; label: string | null } {
	if (!stamp || stamp === "none") return { badge: "none", label: null };
	const meta = VERIFICATION_STAMP_META[stamp];
	return { badge: meta.glyph, label: meta.label };
}

/**
 * A person's identity: their live name and avatar (`UserBackendService.me`), their setup score, crest,
 * status and rung (`UserBackendService.setup`). Either read may be missing; the context's handle is
 * the floor, and a missing setup draws no ring rather than a ring at 0%. The status is the person's
 * own (Decision #701): a hand-set one, else what the calendar and the working hours say.
 */
export function personIdentity(input: {
	home: HomeContext;
	context: Pick<UserContext, "handle">;
	user: CurrentUser | null;
	setup: AccountSetup | null;
	now: number;
	/** The viewer's zone, for the edge a hand-set status clears at. */
	timeZone?: string;
}): HomeIdentity {
	const { home, user, setup } = input;
	const handle = setup?.handle ?? user?.handle ?? input.context.handle ?? null;
	const crest = badgeOf(setup?.verificationStamp);
	const own = home.kind !== "restricted";
	const presence = own
		? statusAt(
			setup?.hours ?? null,
			setup?.presence,
			input.now,
			input.timeZone ?? setup?.hours?.timezone,
		)
		: null;
	const seller = home.persona === "freelancer" && home.kind !== "restricted";
	return {
		displayName: user?.name?.trim() || (handle ? `@${handle}` : "Your account"),
		handle,
		avatarUrl: user?.avatar ?? null,
		profileCompletenessPct: setup ? setup.progress.score : null,
		verificationBadge: crest.badge,
		verificationLabel: crest.label,
		availabilityStatus: presence?.tone ?? null,
		availabilityLabel: presence ? statusLine(presence) : null,
		availabilityHref: handle && own ? setupStepHref("working_hours", handle) : null,
		presence: own ? setup?.presence ?? null : null,
		presenceHours: own ? setup?.hours ?? null : null,
		standingRung: seller && setup?.standing
			? { level: setup.standing.level, label: setup.standing.label }
			: null,
		clientTrustScore: null,
	};
}

/**
 * A team's or business's identity: its console (name, mark, setup) and its public profile (crest,
 * rung, client trust). A team carries a rung and no client trust; a business the reverse.
 */
export function entityIdentity(input: {
	home: HomeContext;
	detail: WorkspaceDetail | null;
	profile: ProfileView | null;
}): HomeIdentity {
	const { home, detail, profile } = input;
	const steps = detail ? heroSteps(detail) : [];
	const crest = badgeOf(profile?.verificationStamp);
	const standing = profile?.stats.standing ?? null;
	const trust = profile?.clientTrust ?? null;
	return {
		displayName: detail?.name ?? profile?.name ??
			(home.principal.handle ? `@${home.principal.handle}` : "Workspace"),
		handle: detail?.handle ?? profile?.handle ?? home.principal.handle,
		avatarUrl: detail?.avatar || profile?.avatar || null,
		profileCompletenessPct: detail
			? percentDone(steps.filter((s) => s.done).length, steps.length)
			: null,
		verificationBadge: crest.badge,
		verificationLabel: crest.label,
		availabilityStatus: null,
		availabilityLabel: null,
		availabilityHref: null,
		standingRung: home.kind === "team"
			? (standing
				? { level: standing.level, label: standing.label }
				: detail?.standing
				? { level: null, label: detail.standing }
				: null)
			: null,
		clientTrustScore: home.kind === "business" && trust
			? { score: trust.score, reviewCount: trust.reviewCount, warned: trust.warned }
			: null,
	};
}
// #endregion

// #region Switcher
/**
 * Every principal the viewer may act as — themselves first, then their live teams, businesses and
 * enterprises — with the one the session acts as marked. The kinds listed are the account popover's
 * own ({@link switcherKinds}: Teams where Teams are usable, Businesses for any adult), and archived
 * entities are left out as the popover leaves them out, so the two switchers never disagree.
 */
export function switcherEntries(input: {
	context: Pick<
		UserContext,
		"contextType" | "contextId" | "userId" | "isFreelancer" | "isOperator" | "restricted"
	>;
	person: { name: string; handle: string | null; avatarUrl: string | null };
	teams: readonly WorkspaceSummary[];
	businesses: readonly WorkspaceSummary[];
	enterprises: readonly ActingEnterprise[];
}): HomeSwitcherEntry[] {
	const { context } = input;
	const kinds = switcherKinds(context);
	const acting = (type: HomeSwitcherEntry["kind"], id: string) =>
		context.contextType === type && context.contextId === id;
	const entity = (summary: WorkspaceSummary): HomeSwitcherEntry => ({
		kind: summary.kind,
		id: summary.id,
		name: summary.name,
		handle: summary.handle,
		avatarUrl: summary.avatar || null,
		href: workspaceHref(summary.kind, summary.handle),
		active: summary.isActing || acting(summary.kind, summary.id),
	});
	return [
		{
			kind: "personal",
			id: context.userId ?? "",
			name: input.person.name,
			handle: input.person.handle,
			avatarUrl: input.person.avatarUrl,
			href: input.person.handle ? `/@${input.person.handle}` : "/settings/profile",
			active: context.contextType === "personal",
		},
		...(kinds.includes("team") ? input.teams : []).filter((t) => t.status !== "archived").map(
			entity,
		),
		...(kinds.includes("business") ? input.businesses : []).filter((b) => b.status !== "archived")
			.map(entity),
		...input.enterprises.map((e): HomeSwitcherEntry => ({
			kind: "enterprise",
			id: e.id,
			name: e.name,
			handle: e.handle,
			avatarUrl: null,
			href: `/@${e.handle}`,
			active: acting("enterprise", e.id),
		})),
	];
}
// #endregion

// #region Wallet + Create
/** The header's balance: what is spendable now, and whether this viewer may add money here. */
export function walletSummary(overview: WalletOverview, href: string): HomeWalletSummary {
	const blocked = new Set(overview.unavailable.map((u) => u.action));
	return {
		availableCents: overview.available.minor,
		currency: overview.available.currency,
		availableDisplay: overview.available.display,
		estimated: overview.available.estimated,
		canTopUp: overview.quickActions.includes("top_up") && !blocked.has("top_up"),
		href,
	};
}

/**
 * The `+ Create` entries — the shell's own Create menu, so home and the header never disagree
 * (Decision #633 (a), owner ruling): a 13–17 account keeps Create Project, its projects being
 * personal by default (#192, #208); Create Business is offered to any adult outside an enterprise
 * context with plan headroom (#230 (a)).
 */
export function homeCreateActions(context: UserContext): HomeCreateAction[] {
	return createMenuOptions(context).flatMap((option): HomeCreateAction[] => {
		switch (option.key) {
			case "project":
			case "team":
			case "business":
			case "service":
			case "product":
				return [{ key: option.key, label: option.label, href: option.href }];
			default:
				return [];
		}
	});
}
// #endregion

// #region Setup checklist
/** The facts a person's checklist reads beyond the setup score; `null` is "could not be read". */
export interface PersonChecklistFacts {
	/** The PERSON's handle (no `@`), for the profile editor's links. */
	handle: string;
	progress: ProfileSetupProgress;
	/** `finance.fn_freelancer_payout_ready` — the No Forever-Escrow gate. */
	payoutReady: boolean | null;
	/** Whether the identity check (Level 2) has passed — decides which half of the gate is next. */
	identityVerified: boolean | null;
	/** A seller: any listing live, any proposal sent or any engagement won. */
	hasOffer: boolean | null;
	/** A buyer: any engagement they commissioned or bought. */
	hasEngagement: boolean | null;
}

function step(
	key: string,
	label: string,
	note: string | null,
	done: boolean,
	href: string,
	actionable = true,
): HomeChecklistStep {
	return { key, label, note, done, href, actionable };
}

/** How a checklist names and weighs its one next step. */
export interface ChecklistCta {
	/** The words on the step's control. */
	label: (step: HomeChecklistStep) => string;
	/** The step the rule that owns the priority names first, when it is still open and actionable. */
	preferred?: string | null;
	/** Whether a step starts a money flow (tier 1); every other next step is tier 3. */
	money?: (step: HomeChecklistStep) => boolean;
}

/**
 * A checklist from its steps: the counts, and the one next step — the preferred step while it is open
 * and the viewer's to act on, else the first such step in order.
 */
export function checklistOf(
	audience: HomeChecklistAudience,
	steps: readonly HomeChecklistStep[],
	cta: ChecklistCta,
): HomeChecklist {
	const open = (s: HomeChecklistStep) => !s.done && s.actionable;
	const preferred = cta.preferred
		? steps.find((s) => s.key === cta.preferred && open(s))
		: undefined;
	const next = preferred ?? steps.find(open) ?? null;
	return {
		audience,
		steps: [...steps],
		completedCount: steps.filter((s) => s.done).length,
		totalCount: steps.length,
		primaryCta: next
			? {
				key: next.key,
				label: cta.label(next),
				href: next.href,
				money: cta.money?.(next) ?? false,
			}
			: null,
	};
}

const PROFILE_PIECES_SELLER: readonly SetupStepKey[] = ["avatar", "profile_copy", "skills"];
const PROFILE_PIECES_BUYER: readonly SetupStepKey[] = ["avatar", "profile_copy"];

const PIECE_ACTION: Readonly<Partial<Record<SetupStepKey, keyof typeof SETUP_ACTION_LABEL>>> = {
	avatar: "add_photo",
	profile_copy: "write_profile",
	skills: "add_skills",
};

/**
 * Which checklist step carries `org.fn_compute_profile_setup_progress`'s suggested next action — the
 * function owns the priority (Decision #155), so the home's one call to action follows it rather than
 * the list's order. `become_partner` has no step: a client's checklist never asks them to sell.
 */
const ACTION_STEP: Readonly<Partial<Record<SetupAction, string>>> = {
	verify_email: "email",
	add_photo: "profile",
	write_profile: "profile",
	add_skills: "profile",
	verify_identity: "payout",
	add_payout: "payout",
	publish_hours: "hours",
};

/** What each person step gets them — the subtitle beneath it. */
const PERSON_NOTE: Readonly<Record<string, string>> = {
	email: "So receipts, sign-in links and notices reach you.",
	profile_seller: "The go-live baseline: it lets you publish, sell and apply to work.",
	profile_buyer: "So the people you hire know who they are working with.",
	hours: "Clients see when you can be reached.",
	first_offer: "A live service or a first proposal puts you in front of clients.",
	first_project: "Post what you need, or hire a ready-made service from Explore.",
};

/**
 * A person's checklist. A freelancer's: email · the go-live profile (photo, headline and story,
 * skills) · payout readiness (identity, then a payout account) · working hours · a first offer. A
 * client's: email · the profile basics · a first engagement. A 13–17 account's: the profile steps
 * the setup score counts for it, nothing financial and nothing of the marketplace. A step whose fact
 * could not be read is left out rather than counted (Decision #149); a step the score marks not
 * applicable never appears. The one next step is the score's suggested action where it names an
 * open step; only adding the payout account, which starts the account money is paid into, is tier 1
 * (Decision #225) — the identity check stays tier 3.
 */
export function personChecklist(
	audience: Extract<HomeChecklistAudience, "freelancer" | "client" | "restricted">,
	facts: PersonChecklistFacts,
): HomeChecklist {
	const { progress, handle } = facts;
	const done = new Set(progress.completedKeys);
	const notApplicable = new Set(progress.notApplicableKeys ?? []);
	const ctaFor = new Map<string, string>();
	const suggested = progress.nextSuggestedAction;

	if (audience === "restricted") {
		const lines = setupChecklist(progress);
		const steps = lines.map((line) =>
			step(line.key, line.label, null, line.done, setupStepHref(line.key, handle))
		);
		return checklistOf("restricted", steps, {
			label: (s) => SETUP_STEP_LABEL[s.key as SetupStepKey] ?? s.label,
		});
	}

	const steps: HomeChecklistStep[] = [];
	if (!notApplicable.has("email_verified")) {
		steps.push(
			step(
				"email",
				SETUP_STEP_LABEL.email_verified,
				PERSON_NOTE.email,
				done.has("email_verified"),
				setupStepHref("email_verified", handle),
			),
		);
		ctaFor.set("email", SETUP_ACTION_LABEL.verify_email);
	}

	const seller = audience === "freelancer";
	const pieces = (seller ? PROFILE_PIECES_SELLER : PROFILE_PIECES_BUYER)
		.filter((key) => !notApplicable.has(key));
	if (pieces.length > 0) {
		const missing = pieces.find((key) => !done.has(key)) ?? null;
		steps.push(step(
			"profile",
			seller ? "Add your photo, headline, story and skills" : "Add your photo, headline and story",
			seller ? PERSON_NOTE.profile_seller : PERSON_NOTE.profile_buyer,
			missing === null,
			setupStepHref(missing ?? pieces[0], handle),
		));
		const action = missing ? PIECE_ACTION[missing] : undefined;
		ctaFor.set("profile", action ? SETUP_ACTION_LABEL[action] : "Edit your profile");
	}

	const preferred = suggested ? ACTION_STEP[suggested] ?? null : null;

	if (seller) {
		let payoutNext: "verify_identity" | "add_payout" | null = null;
		if (facts.payoutReady !== null) {
			payoutNext = facts.identityVerified !== true ? "verify_identity" : "add_payout";
			steps.push(step(
				"payout",
				"Verify your identity and add a payout account",
				SETUP_ACTION_REASON[payoutNext] ?? null,
				facts.payoutReady,
				setupActionHref(payoutNext, handle),
			));
			ctaFor.set("payout", SETUP_ACTION_LABEL[payoutNext]);
		}
		if (!notApplicable.has("working_hours")) {
			steps.push(
				step(
					"hours",
					SETUP_STEP_LABEL.working_hours,
					PERSON_NOTE.hours,
					done.has("working_hours"),
					setupStepHref("working_hours", handle),
				),
			);
			ctaFor.set("hours", SETUP_ACTION_LABEL.publish_hours);
		}
		if (facts.hasOffer !== null) {
			steps.push(step(
				"first_offer",
				"Publish a service or send your first proposal",
				PERSON_NOTE.first_offer,
				facts.hasOffer,
				consoleHref({ createOpen: true, createKind: "service" }),
			));
			ctaFor.set("first_offer", "Create a service");
		}
		return checklistOf("freelancer", steps, {
			label: (s) => ctaFor.get(s.key) ?? s.label,
			preferred,
			money: (s) => s.key === "payout" && payoutNext === "add_payout",
		});
	}

	if (facts.hasEngagement !== null) {
		steps.push(step(
			"first_project",
			"Post your first project or hire from Explore",
			PERSON_NOTE.first_project,
			facts.hasEngagement,
			PROJECT_CREATE_HREF,
		));
		ctaFor.set("first_project", "Post a project");
	}
	return checklistOf("client", steps, { label: (s) => ctaFor.get(s.key) ?? s.label, preferred });
}

/**
 * A team's or business's checklist: the console's own Draft-First steps (`heroSteps`), each offered
 * only to a member who holds its right, with the console's note beneath it, each linking where it is
 * done — Invite to the Invitations module, Publish to Settings (Decision #713: the console's Overview
 * is this strip, so a step never links back to it). A step with no address of its own falls back to
 * the console. A business's Add money starts its pooled wallet's top-up, the one step that is tier 1
 * (Decision #248).
 */
export function entityChecklist(detail: WorkspaceDetail): HomeChecklist {
	const kind = detail.kind;
	const console = workspaceHref(kind, detail.handle);
	const hrefOf = (id: SetupStepId, href: string): string => {
		if (!href) return console;
		// A business's Add money opens its pooled wallet's top-up, as the console's band does.
		return id === "fund" && kind === "business" ? addMoneyHrefFor(detail.id, detail.handle) : href;
	};
	const steps = heroSteps(detail).map((s) =>
		step(s.id, s.label, s.note || null, s.done, hrefOf(s.id, s.href), s.actionable)
	);
	return checklistOf(kind, steps, {
		label: (s) => HERO_ACTION_LABEL[kind][s.key as SetupStepId] ?? s.label,
		money: (s) => s.key === "fund",
	});
}
// #endregion

// #region Projects of the principal
/** A row that is work in flight: live, paused, or a 13–17 account's own personal project. */
export function isActiveRow(row: Pick<ProjectSummary, "status" | "personal">): boolean {
	return row.status === "active" || row.status === "on_hold" ||
		(row.personal === true && row.status === "draft");
}

/**
 * The feed rows that belong to the acting principal. An entity's home reads its own engagements: the
 * rows filed under it, and the projects its console says it delivers or commissioned. A person's home
 * reads everything they are on EXCEPT what is filed under a team, business or enterprise they belong
 * to — that is the entity's home.
 */
export function principalRows(
	rows: readonly ProjectSummary[],
	home: HomeContext,
	memberships: { entityIds: ReadonlySet<string>; entityProjectIds: ReadonlySet<string> },
): ProjectSummary[] {
	if (home.kind === "team" || home.kind === "business") {
		return rows.filter((r) =>
			r.scopeId === home.principal.id || memberships.entityProjectIds.has(r.id)
		);
	}
	return rows.filter((r) => r.scopeType === "personal" || !memberships.entityIds.has(r.scopeId));
}

/** The project refs the attention reads take, the viewer's side of each decided by their role. */
export function projectRefs(rows: readonly ProjectSummary[]): HomeProjectRef[] {
	return rows.map((r) => ({
		id: r.id,
		slug: r.slug,
		title: r.title,
		buyer: isOwnerRole(r.viewerRole),
	}));
}

/** Newest activity first: the order the Active Work list and the attention reads take rows in. */
export function byRecent(rows: readonly ProjectSummary[]): ProjectSummary[] {
	return [...rows].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** The first `limit` engagements in flight, each with its stage roll-up and the ways back into it. */
export function activeProjects(
	rows: readonly ProjectSummary[],
	rollups: ReadonlyMap<string, StageRollup> | null,
	limit = 4,
): HomeActiveProjects {
	const items = rows.slice(0, limit).map((row): HomeActiveProject => {
		const rollup = rollups?.get(row.id) ?? null;
		const base = `/projects/${row.slug}`;
		return {
			slug: row.slug,
			title: row.title,
			kind: row.kind,
			role: row.viewerRole,
			scopeLabel: row.scopeLabel,
			counterparty: row.counterparty?.name ?? null,
			stages: rollup
				? { completed: rollup.completed, total: rollup.total, current: rollup.current }
				: row.totalStages !== null
				? { completed: row.completedStages ?? 0, total: row.totalStages, current: null }
				: null,
			links: {
				overview: base,
				board: `${base}/board`,
				timeline: `${base}/timeline`,
				discussion: `${base}/discussion`,
			},
			updatedAt: row.updatedAt,
			unread: row.unread,
		};
	});
	return { items, total: rows.length, href: "/projects" };
}

/** The allowance in the figures the home names. */
export function allowanceView(status: ProposalAllowanceStatus): HomeProposalAllowance {
	return {
		weeklyUsed: status.weeklyConsumed,
		weeklyCap: status.weeklyGranted,
		weeklyRemaining: status.weeklyRemaining,
		readyTokens: status.bufferUnits,
		readyCap: status.bufferCap,
		nextReplenishAt: status.nextBufferRefillAt,
		weeklyResetsAt: status.weeklyResetsAt,
		canApply: status.canApply,
		enforced: status.enforced,
	};
}
// #endregion

// #region Attention from the console
/**
 * What an entity's console holds for the viewer: requests to join (to whoever may invite) and spend
 * requests awaiting a decision (to whoever may decide them).
 */
export function workspaceAttention(detail: WorkspaceDetail): AttentionDraft[] {
	const items: AttentionDraft[] = detail.joinRequests.map((r) => ({
		id: `join_request:${r.id}`,
		kind: "join_request",
		side: detail.kind === "team" ? "seller" : "buyer",
		title: `${r.name} asked to join ${detail.name}`,
		context: r.message ? [r.message] : [],
		href: workspaceHref(detail.kind, detail.handle, "members"),
		dueAt: null,
		since: r.sentAt,
		amount: null,
	}));
	if (detail.spend && detail.viewerCan?.decide) {
		for (const request of detail.spend.approvals.pending) {
			items.push({
				id: `spend_approval:${request.id}`,
				kind: "spend_approval",
				side: "buyer",
				title: `Decide on ${request.name}'s request for ${request.amount.display}`,
				context: request.reason ? [request.reason] : [],
				href: workspaceHref(detail.kind, detail.handle, "spend"),
				dueAt: null,
				since: request.raisedAt,
				amount: homeMoney(request.amount),
			});
		}
	}
	return items;
}
// #endregion

// #region Upcoming
const SESSION_KINDS = new Set<CalendarEvent["kind"]>(["session", "booking"]);

/** A room link as a path when it is this app's own (`/meet/rom-…`); a provider's link as it is. */
export function roomPath(url: string | null | undefined): string | null {
	if (!url) return null;
	try {
		const parsed = new URL(url, "https://projective.invalid");
		if (parsed.pathname.startsWith("/meet/")) return `${parsed.pathname}${parsed.search}`;
		return parsed.origin === "https://projective.invalid" ? null : url;
	} catch {
		return null;
	}
}

function upcomingKind(event: CalendarEvent): HomeUpcomingItem["kind"] | null {
	if (event.kind === "booking" && event.callId) {
		return event.callStatus === "confirmed" ? "discovery_call" : null;
	}
	if (event.kind !== "session" || event.status !== "confirmed") return null;
	return (event.capacity ?? 0) > 1 || (event.attendees ?? 0) > 1 ? "group_session" : "session";
}

/**
 * The confirmed sittings and discovery calls that end after `now` and start within `hours` of it,
 * soonest first, each with its room and whether its join is open. A masked block is somebody
 * else's time and is never listed.
 */
export function upcomingItems(
	page: Pick<SchedulePage, "events" | "timezone">,
	leadMinutes: number,
	now: number,
	hours: number,
): HomeUpcoming {
	const horizon = now + hours * 3_600_000;
	const items = page.events
		.filter((e) => SESSION_KINDS.has(e.kind) && !e.masked && e.end > now && e.start <= horizon)
		.flatMap((e): HomeUpcomingItem[] => {
			const kind = upcomingKind(e);
			if (!kind) return [];
			const window = joinWindowAt(e.start, e.end, leadMinutes, now);
			return [{
				id: e.id,
				kind,
				title: e.title,
				startsAt: new Date(e.start).toISOString(),
				endsAt: new Date(e.end).toISOString(),
				timeZone: page.timezone,
				joinUrl: roomPath(e.meeting?.joinUrl ?? e.meetingUrl),
				joinOpensAt: new Date(window.opensAt).toISOString(),
				isWithinJoinWindow: window.isWithin,
				href: e.href ?? null,
			}];
		})
		.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
	return { windowHours: hours, timeZone: page.timezone, items };
}
// #endregion

// #region Basket
/** The basket's rail: what is in it to buy now (not saved for later, still available). */
export function basketRail(basket: Basket, href: string, limit = 12): HomeBasket {
	const active = basket.items.filter((i) => !i.savedForLater && i.available);
	return {
		items: active.slice(0, limit).map((i) => ({
			id: i.id,
			title: i.title,
			kind: i.itemType,
			thumbnailUrl: i.thumbnail,
			priceCents: i.buyerTotal.minor,
			currency: i.buyerTotal.currency,
			priceDisplay: i.buyerTotal.display,
			href: i.href,
		})),
		itemCount: active.length,
		href,
	};
}
// #endregion

// #region Analytics
function standingTerms(overview: WalletOverview): HomeStandingTerm[] {
	return (overview.standing?.components ?? []).map((c) => ({
		key: c.key,
		label: c.label,
		score: c.scored,
		weight: c.weight,
		baseline: (c as { baseline?: boolean }).baseline === true,
		...(c.empty ? { empty: true } : {}),
	}));
}

/**
 * The Reliability Index the header's ring draws (Decision #767): the wallet's own breakdown, its terms
 * that weigh nothing left out. `null` where the wallet carries no Standing (a buyer).
 */
export function reliabilityOf(overview: WalletOverview): HomeReliability | null {
	const standing = overview.standing;
	if (!standing) return null;
	return {
		score: standing.score,
		label: standing.label,
		stagesCompleted: standing.stagesCompleted,
		terms: standingTerms(overview).filter((t) => t.weight > 0),
		penaltyPoints: standing.penaltyPoints,
		nextLabel: standing.next?.label ?? null,
		scoreToNext: standing.scoreToNext,
		stagesToNext: standing.stagesToNext,
	};
}

type SellerStanding = NonNullable<HomeSellerAnalytics["standing"]>;

/** What each rung earns and what the next still needs, as the wallet read it (finance-model.md §16.3). */
export function rewardsOf(
	standing: NonNullable<WalletOverview["standing"]>,
): NonNullable<SellerStanding["rewards"]> {
	return {
		nextLabel: standing.next?.label ?? null,
		scoreToNext: standing.scoreToNext,
		stagesToNext: standing.stagesToNext,
		ladder: [...standing.ladder]
			.sort((a, b) => a.level - b.level)
			.map((rung) => ({
				level: rung.level,
				label: rung.label,
				clearingDays: rung.clearingDays,
				earnedPlacements: rung.earnedPlacements,
			})),
	};
}

/** What the seller pays: the stage commission's brackets and the product rate (finance-model.md §1). */
export function feesOf(
	standing: NonNullable<WalletOverview["standing"]>,
): NonNullable<SellerStanding["fees"]> {
	return {
		stageTiers: standing.feeTiers.map((tier) => ({
			upTo: tier.upTo?.display ?? null,
			rateBp: tier.rateBp,
		})),
		productBp: standing.commissionBp,
	};
}

// #region Analytics: the range (Decision #680)
/** The wallet Activity window behind each Analytics range: the same keys, read as the wallet reads them. */
const ACTIVITY_RANGE: Readonly<Record<HomeAnalyticsRange, ActivityRange>> = {
	"7d": "7d",
	"30d": "30d",
	"90d": "90d",
	"12m": "12m",
};

/** The Analytics tab's `?range=`: one of the four windows, and anything else `30d` (never a redirect). */
export function analyticsRangeFrom(raw: string | null | undefined): HomeAnalyticsRange {
	const parsed = HomeAnalyticsRange.safeParse(raw);
	return parsed.success ? parsed.data : "30d";
}

/** The wallet Activity range an Analytics range reads. */
export function activityRangeOf(range: HomeAnalyticsRange): ActivityRange {
	return ACTIVITY_RANGE[range];
}
// #endregion

// #region Analytics: the Money In chart (Decision #680)
const FALLBACK_LOCALE = "en-GB";

/** A UTC date format in `locale`, or in {@link FALLBACK_LOCALE} when the tag is not one. */
function utcDates(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
	try {
		return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
	} catch {
		return new Intl.DateTimeFormat(FALLBACK_LOCALE, { ...options, timeZone: "UTC" });
	}
}

/** A bucket's first day (`YYYY-MM-DD`, already the viewer's calendar day) as a UTC instant. */
function bucketDay(start: string): Date {
	return new Date(`${start}T00:00:00Z`);
}

/** A bucket's axis label in the viewer's locale: "5 Oct" for a day or a week, "Oct 2026" for a month. */
export function flowBucketLabel(start: string, grain: FlowGrain, locale: string): string {
	const day = bucketDay(start);
	return grain === "month"
		? utcDates(locale, { month: "short", year: "numeric" }).format(day)
		: utcDates(locale, { day: "numeric", month: "short" }).format(day);
}

/**
 * A bucket's full name for the tooltip, in the viewer's locale: "Mon 5 Oct" for a day, "Week of 5 Oct"
 * for a week (named by its first day), "October 2026" for a month.
 */
export function flowBucketName(start: string, grain: FlowGrain, locale: string): string {
	const day = bucketDay(start);
	if (grain === "month") return utcDates(locale, { month: "long", year: "numeric" }).format(day);
	if (grain === "week") {
		return `Week of ${utcDates(locale, { day: "numeric", month: "short" }).format(day)}`;
	}
	return utcDates(locale, { weekday: "short", day: "numeric", month: "short" }).format(day);
}

/**
 * The Money In chart's window from the wallet's own Activity read: its buckets with their names,
 * and its totals. Nothing is summed again.
 */
export function flowOf(
	activity: ActivityView,
	range: HomeAnalyticsRange,
	locale: string,
): HomeFlow {
	return {
		range,
		currency: activity.totalIn.currency,
		points: activity.flow.slice(-64).map((p) => ({
			label: flowBucketLabel(p.start, activity.grain, locale).slice(0, 40),
			name: flowBucketName(p.start, activity.grain, locale).slice(0, 60),
			inCents: p.inMinor,
			outCents: p.outMinor,
			netCents: p.netMinor,
		})),
		totals: {
			in: homeMoney(activity.totalIn),
			out: homeMoney(activity.totalOut),
			net: homeMoney(activity.net),
		},
	};
}
// #endregion

// #region Analytics: earnings (Decision #680)
/** The line families a seller earns on: escrow releases, and direct sales of services and products. */
const EARNED_KINDS: readonly LedgerKind[] = ["escrow_release", "service_sale", "product_sale"];

/** The line families the platform takes back: its FX margin, and refunds and chargebacks paid out. */
const TAKEN_KINDS: readonly LedgerKind[] = ["platform_fee", "refund"];

/**
 * Net earnings over a thirty-day Activity read, defined as follows.
 *
 * - Earned: money in on the `escrow_release`, `service_sale` and `product_sale` lines. Every one is
 *   credited net of the seller's commission, withheld before the credit (finance-model.md §1), so no fee
 *   is taken twice.
 * - Taken: less money out on the `platform_fee` lines (the FX spread on a conversion) and the
 *   `refund` lines (refunds, chargebacks and reversals paid back out of the wallet).
 * - Each figure is the wallet's own per-family sum (`byKind`), already converted into the viewer's
 *   currency. The result is `estimated` when that conversion was.
 * - `null` when the read failed, or when an origin currency no rate converts was left out, which
 *   would understate it.
 */
export function netEarningsOf(activity: ActivityView | null, locale: string): HomeMoney | null {
	if (!activity) return null;
	if (activity.totalIn.excluded.length > 0 || activity.totalOut.excluded.length > 0) return null;
	const sum = (kinds: readonly LedgerKind[], side: "amountIn" | "amountOut") =>
		activity.byKind.filter((k) => kinds.includes(k.kind)).reduce((n, k) => n + k[side].minor, 0);
	const cents = sum(EARNED_KINDS, "amountIn") - sum(TAKEN_KINDS, "amountOut");
	const currency = activity.totalIn.currency;
	return {
		cents,
		currency,
		display: formatMoney(cents, currency, locale).slice(0, 40),
		estimated: activity.totalIn.estimated || activity.totalOut.estimated,
	};
}

const REVENUE_LABEL: Readonly<Record<HomeRevenueSource, string>> = {
	staged_projects: "Staged projects",
	services: "Services",
	digital_products: "Digital products",
	other: "Other earnings",
};

/** Whole shares of 10,000 that sum to exactly 10,000 (largest remainder). Pure. */
export function sharesBp(amounts: readonly number[]): number[] {
	const total = amounts.reduce((n, a) => n + Math.max(0, a), 0);
	if (total <= 0) return amounts.map(() => 0);
	const raw = amounts.map((a) => (Math.max(0, a) / total) * 10_000);
	const out = raw.map(Math.floor);
	let left = 10_000 - out.reduce((n, a) => n + a, 0);
	const order = raw.map((r, i) => ({ i, rest: r - Math.floor(r) }))
		.sort((a, b) => b.rest - a.rest || a.i - b.i);
	for (const { i } of order) {
		if (left <= 0) break;
		out[i]++;
		left--;
	}
	return out;
}

/**
 * Where the last thirty days' earnings came from, as `finance.ledger_income_sources` classes each
 * line. The slices come in a fixed order (staged projects, services, digital products, other), and a
 * source that earned nothing is left out.
 *
 * - `[]` when nothing was earned.
 * - `null` when the read failed, or when an origin currency no rate converts was left out, which
 *   would bend every share.
 */
export function revenueMixOf(income: IncomeSourcesView | null): HomeRevenueSlice[] | null {
	if (!income || income.total.excluded.length > 0) return null;
	const slices = income.slices.filter((s) => s.amount.minor > 0);
	const shares = sharesBp(slices.map((s) => s.amount.minor));
	return slices.map((s, i) => ({
		key: s.source satisfies IncomeSource,
		label: REVENUE_LABEL[s.source],
		amount: homeMoney(s.amount),
		shareBp: shares[i],
	}));
}
// #endregion

// #region Analytics: reach, offerings, keywords, conversion (Decision #680)
/**
 * Profile and listing reach over the last thirty days.
 *
 * - Viewers and returning viewers are the owner's own reach read, with its floor kept.
 * - `series` is always empty: `org.recent_views` keeps one row per viewer (their first and latest
 *   view), not a view per day, so there is no daily series to draw.
 * - `listings` is the catalogue digest's totals, or `null` with nothing published and no activity.
 */
export function reachOf(profile: ProfileReach, digest: CatalogueDigest | null): HomeReach {
	return {
		floored: profile.floored,
		viewers: profile.floored ? null : profile.viewers,
		returning: profile.floored ? null : profile.returning,
		series: [],
		listings: digest && digest.active ? { ...digest.totals } : null,
	};
}

/**
 * The best listings over the digest's window: most orders, then most views (the digest's order).
 * Each links to its Analytics tab, under the team's catalogue on a team home.
 */
export function offeringsOf(
	digest: CatalogueDigest,
	locale: string,
	teamHandle?: string | null,
): HomeOffering[] {
	return digest.listings.slice(0, 5).map((l) => ({
		id: l.id,
		kind: l.kind,
		title: l.title.slice(0, 200),
		href: listingWorkspaceHref(l.slug, {
			tab: "analytics",
			...(teamHandle ? { team: teamHandle } : {}),
		}),
		views: l.views,
		orders: l.orders,
		gross: l.grossMinor === null ? null : {
			cents: l.grossMinor,
			currency: digest.currency,
			display: formatMoney(l.grossMinor, digest.currency, locale).slice(0, 40),
			estimated: digest.converted,
		},
	}));
}

/** The top search phrases by impressions, from the catalogue's query rollups (five sessions at least). */
export function keywordsOf(digest: CatalogueDigest): HomeKeyword[] {
	return digest.keywords.slice(0, 8).map((k) => ({
		query: k.query,
		impressions: k.impressions,
		clicks: k.clicks,
	}));
}

/**
 * Inquiry conversion as the contract carries it. The rate is a whole percent, `null` with no inquiry.
 * The whole figure is `null` when the read failed, or when it was cut, since a first contact cannot
 * be told from a later one then.
 */
export function conversionOf(conversion: InquiryConversion | null): HomeConversion | null {
	if (!conversion || !conversion.complete) return null;
	const { inquiries, converted } = conversion;
	return {
		inquiries,
		converted: Math.min(converted, inquiries),
		ratePct: inquiries > 0
			? Math.min(100, Math.max(0, Math.round((converted / inquiries) * 100)))
			: null,
	};
}

/** The reads a seller's Analytics bento is built from, as `home-ssr` made them. */
export interface SellerBentoReads {
	range: HomeAnalyticsRange;
	locale: string;
	/** The Money In chart's window. */
	flow: HomeRead<ActivityView>;
	/** The last thirty days' Activity, for net earnings; `null` when unreadable. */
	month: ActivityView | null;
	/** The last thirty days' earnings by source; `null` when unreadable. */
	income: IncomeSourcesView | null;
	/** The owner's own profile reach; `null` on a team home, which has no viewer read. */
	profile: HomeRead<ProfileReach> | null;
	/** The catalogue digest. */
	digest: HomeRead<CatalogueDigest>;
	/** Inquiry conversion; `null` when unreadable. */
	conversion: InquiryConversion | null;
	/** A team home's handle, so its listing links go under the team's catalogue. */
	teamHandle?: string | null;
}

/** The seller bento's fields (Decision #680) from its reads. Pure. */
export function sellerBento(reads: SellerBentoReads): Pick<
	HomeSellerAnalytics,
	"flow" | "netEarnings30d" | "revenueMix" | "reach" | "conversion30d" | "offerings" | "keywords"
> {
	const { digest, locale } = reads;
	const catalogue = <T>(pick: (d: CatalogueDigest) => T): HomeRead<T> | null =>
		!digest.ok ? digest : digest.data.active ? { ok: true, data: pick(digest.data) } : null;
	let reach: HomeSellerAnalytics["reach"] = null;
	if (reads.profile) {
		if (!reads.profile.ok) reach = reads.profile;
		else if (!digest.ok) reach = digest;
		else reach = { ok: true, data: reachOf(reads.profile.data, digest.data) };
	}
	return {
		flow: reads.flow.ok
			? { ok: true, data: flowOf(reads.flow.data, reads.range, locale) }
			: reads.flow,
		netEarnings30d: netEarningsOf(reads.month, locale),
		revenueMix: revenueMixOf(reads.income),
		reach,
		conversion30d: conversionOf(reads.conversion),
		offerings: catalogue((d) => offeringsOf(d, locale, reads.teamHandle)),
		keywords: catalogue(keywordsOf),
	};
}
// #endregion

/**
 * When a person's work in hand should be finished, at their usual pace (`WalletStanding.busyUntil`,
 * Decision #769): what search predicts their delivery dates from, never a limit. `until` is `null` with
 * nothing in hand, or once the moment has passed. The figure itself is `null` for a team, whose members
 * each hold their own work, and for a wallet read without its Standing.
 */
export function workInHandOf(
	home: Pick<HomeContext, "kind">,
	overview: WalletOverview,
	now: number,
): HomeWorkInHand | null {
	const standing = overview.standing;
	if (home.kind !== "personal" || !standing) return null;
	const at = standing.busyUntil === null ? NaN : Date.parse(standing.busyUntil);
	return { until: at > now ? standing.busyUntil : null };
}

/**
 * A seller-side home's analytics: the wallet's money in flight (escrow held, money clearing through
 * the pending days, available), a person's work in hand, Standing with its terms, and the month's
 * money in with what is expected next. With `bento`, the Analytics tab's Decision #680 reads too
 * ({@link sellerBento}).
 */
export function sellerAnalytics(input: {
	home: Pick<HomeContext, "kind">;
	overview: WalletOverview;
	activity: ActivityView | null;
	now: number;
	bento?: SellerBentoReads;
}): HomeSellerAnalytics {
	const { overview, activity } = input;
	const terms = standingTerms(overview);
	const term = (key: string) => terms.find((t) => t.key === key) ?? null;
	const standing = overview.standing;
	return {
		side: "seller",
		currency: overview.available.currency,
		inEscrowCents: overview.locked.minor,
		clearing7dCents: overview.pending.minor,
		availableCents: overview.available.minor,
		display: {
			inEscrow: overview.locked.display,
			clearing7d: overview.pending.display,
			available: overview.available.display,
		},
		workInHand: workInHandOf(input.home, overview, input.now),
		standing: standing
			? {
				level: standing.level,
				label: standing.label,
				score: standing.score,
				pillars: { velocity: null, accuracy: null, deadlineAdherence: term("on_time") },
				terms,
				rewards: rewardsOf(standing),
				fees: feesOf(standing),
			}
			: null,
		createMastery: null,
		earnings30d: (activity?.flow ?? []).map((p) => ({ date: p.start, cents: p.inMinor })),
		pipeline: (activity?.releases ?? []).map((r) => ({
			date: r.at ? r.at.slice(0, 10) : null,
			cents: r.amount.minor,
			basis: r.basis,
			label: r.label,
			href: r.href,
		})),
		...(input.bento ? sellerBento(input.bento) : {}),
	};
}

/**
 * A buyer-side home's analytics: escrow committed and the pool still to spend, a business's spend
 * requests awaiting approval, the month's money out, and a business's bench re-hire. With `flow`,
 * the spend chart's window too (Decision #680).
 */
export function buyerAnalytics(input: {
	overview: WalletOverview;
	activity: ActivityView | null;
	detail: WorkspaceDetail | null;
	bench: BusinessBench | null;
	/** The principal's live engagements, or `null` when the feed could not be read. */
	activeEngagements?: number | null;
	/** The spend chart's window read, its range and the viewer's locale. */
	flow?: { range: HomeAnalyticsRange; locale: string; read: HomeRead<ActivityView> };
}): HomeBuyerAnalytics {
	const { overview, activity, detail } = input;
	const currency = overview.available.currency;
	const tile = detail?.moneyTiles.find((t) => t.currency === currency) ?? detail?.moneyTiles[0] ??
		null;
	const rehire = input.bench ? benchRehire(input.bench.entries) : null;
	return {
		side: "buyer",
		currency,
		activeEscrowCents: overview.locked.minor,
		availablePoolCents: overview.available.minor,
		awaitingApprovalCents: tile ? tile.awaitingApproval.minor : null,
		display: {
			activeEscrow: overview.locked.display,
			availablePool: overview.available.display,
			awaitingApproval: tile ? tile.awaitingApproval.display : null,
		},
		spend30d: (activity?.flow ?? []).map((p) => ({ date: p.start, cents: p.outMinor })),
		activeEngagements: input.activeEngagements ?? null,
		stageVelocity: null,
		bench: rehire && detail
			? { ...rehire, href: workspaceHref("business", detail.handle, "talent") }
			: null,
		...(input.flow
			? {
				flow: input.flow.read.ok
					? { ok: true, data: flowOf(input.flow.read.data, input.flow.range, input.flow.locale) }
					: input.flow.read,
			}
			: {}),
	};
}
// #endregion

// #region Activity
const LEDGER_ACTIVITY: Readonly<Record<LedgerKind, HomeActivityKind>> = {
	escrow_hold: "escrow_held",
	escrow_release: "escrow_released",
	service_sale: "sale",
	product_sale: "sale",
	order_payment: "payment",
	platform_fee: "fee",
	topup: "funds_added",
	payout: "payout",
	transfer: "transfer",
	refund: "refund",
	other: "other",
};

/** A stream event with the keyset facts the merge orders by. */
export type StreamEvent = HomeActivityEvent & {
	source: ActivitySource;
	at: string;
	/** The source's own row id — what its keyset breaks a tie with. */
	sourceId: string;
	/** The source's own keyset instant (the stored value, for the submission stream). */
	keysetAt: string;
};

/** One ledger line as an activity event: its family, its words and its signed amount. */
export function ledgerEvent(line: LedgerLine): StreamEvent {
	return {
		id: `ledger:${line.id}`,
		kind: LEDGER_ACTIVITY[line.kind] ?? "other",
		occurredAt: line.at,
		title: line.title,
		details: line.counterparty ? [line.counterparty] : [],
		href: line.href,
		amount: { ...homeMoney(line.amount), direction: line.direction === "credit" ? "in" : "out" },
		source: "ledger",
		at: line.at,
		sourceId: line.id,
		keysetAt: line.at,
	};
}

/** One sent submission as an activity event — sent by the viewer, or sent to them. */
export function submissionEvent(
	row: SubmissionEventRow,
	project: { slug: string; title: string } | null,
): StreamEvent {
	return {
		id: `submission:${row.id}`,
		kind: "submission_uploaded",
		occurredAt: row.sentAt,
		title: row.mine ? `You sent “${row.title}”` : `“${row.title}” was sent for review`,
		details: project ? [project.title, row.stageName] : [row.stageName],
		href: project ? `/projects/${project.slug}/submissions` : null,
		amount: null,
		source: "submissions",
		at: row.sentAt,
		sourceId: row.id,
		keysetAt: row.keysetAt,
	};
}

/**
 * One membership change from a team's or business's console feed (`org.get_workspace_detail`'s
 * activity, member events only — the money lines there are the ledger's, already in the stream). An
 * entry without its instant cannot be placed in time and is left out.
 */
export function memberEvent(entry: ActivityEntry, console: string): StreamEvent | null {
	if (entry.kind !== "member" || !entry.occurredAt) return null;
	return {
		id: `member:${entry.id}`,
		kind: "member_joined",
		occurredAt: entry.occurredAt,
		title: entry.text,
		details: entry.actor ? [entry.actor] : [],
		href: entry.href ?? `${console}/members`,
		amount: null,
		source: "members",
		at: entry.occurredAt,
		sourceId: `member:${entry.id}`,
		keysetAt: entry.occurredAt,
	};
}

/**
 * The filters a principal's stream offers: everything and the submissions always; money wherever a
 * wallet is (never a 13–17 account's); team and membership on a team's or business's home alone.
 */
export function activityCategories(home: Pick<HomeContext, "kind">): HomeActivityCategory[] {
	return [
		"all",
		...(home.kind === "restricted" ? [] : ["money" as const]),
		"work",
		...(home.kind === "team" || home.kind === "business" ? ["team" as const] : []),
	];
}

/** The `?category=` a request names, held to the principal's own filters; `all` otherwise. */
export function activityCategoryFrom(
	value: string | null,
	home: Pick<HomeContext, "kind">,
): HomeActivityCategory {
	const offered = activityCategories(home);
	return offered.find((c) => c === value) ?? "all";
}

/** Which sources a filter reads. */
export function categorySources(category: HomeActivityCategory): ReadonlySet<ActivitySource> {
	switch (category) {
		case "money":
			return new Set(["ledger"]);
		case "work":
			return new Set(["submissions"]);
		case "team":
			return new Set(["members"]);
		default:
			return new Set(["ledger", "submissions", "members"]);
	}
}

/** The event as the page carries it, without the merge's bookkeeping. */
export function publicEvent(event: StreamEvent): HomeActivityEvent {
	const { id, kind, occurredAt, title, details, href, amount } = event;
	return { id, kind, occurredAt, title, details, href, amount };
}
// #endregion

// #region Header links
/**
 * Where the header's menu leads for the principal: a person's profile and account settings, or the
 * entity's console and its Settings module; the wallet, and its top-up only where this viewer may
 * add money there. A 13–17 account has no wallet link at all.
 */
export function headerLinks(input: {
	home: HomeContext;
	identity: Pick<HomeIdentity, "handle">;
	/** The principal's `?w=` wallet param (`personal`, `team:<id>`, …). */
	walletParam: string;
	canTopUp: boolean;
}): HomeHeaderLinks {
	const { home, identity } = input;
	const type = home.principal.type;
	const entity = (home.kind === "team" || home.kind === "business") &&
			(type === "team" || type === "business")
		? type
		: null;
	const handle = identity.handle ?? home.principal.handle;
	const restricted = home.kind === "restricted";
	return {
		profile: entity && handle
			? workspaceHref(entity, handle)
			: handle
			? `/@${handle.replace(/^@+/, "")}`
			: "/settings/profile",
		settings: entity && handle ? workspaceHref(entity, handle, "settings") : "/settings",
		wallet: restricted ? null : walletHref(input.walletParam),
		// The wallet's own top-up intent. It finishes on the wallet: `/home` is not one of the return
		// paths the wallet's allowlist admits (`safeWalletBack`), so no `back` is sent.
		topUp: !restricted && input.canTopUp
			? walletIntentHref(input.walletParam, "top_up", null)
			: null,
	};
}
// #endregion

// #region The Overview's grid (Decision #676)
/** How many drafts, briefs, teams and pending proposals the Overview lists. */
export const GRID_LIST_LIMIT = 3;

/**
 * The side column's four figures, from the wallet overview the header already read: a seller's
 * escrow held, money clearing, money available and a person's work in hand; a buyer's escrow
 * committed, pool, a business's spend awaiting approval, and live engagements.
 */
export function homePulse(input: {
	home: Pick<HomeContext, "kind" | "persona">;
	overview: WalletOverview;
	now: number;
	detail: WorkspaceDetail | null;
	activeEngagements: number | null;
}): HomePulse {
	const { overview } = input;
	if (input.home.persona === "freelancer") {
		return {
			side: "seller",
			currency: overview.available.currency,
			inEscrowCents: overview.locked.minor,
			clearing7dCents: overview.pending.minor,
			availableCents: overview.available.minor,
			workInHand: workInHandOf(input.home, overview, input.now),
		};
	}
	const buyer = buyerAnalytics({
		overview,
		activity: null,
		detail: input.detail,
		bench: null,
		activeEngagements: input.activeEngagements,
	});
	return {
		side: "buyer",
		currency: buyer.currency,
		activeEscrowCents: buyer.activeEscrowCents,
		availablePoolCents: buyer.availablePoolCents,
		awaitingApprovalCents: buyer.awaitingApprovalCents,
		activeEngagements: buyer.activeEngagements,
	};
}

/** A seller's proposals still awaiting the client's answer, newest first. */
export function proposalsView(sent: readonly SentApplication[]): HomeProposals {
	const pending = sent.filter((a) => a.status === "pending")
		.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
	return {
		pending: pending.length,
		items: pending.slice(0, GRID_LIST_LIMIT).map((a) => ({
			id: a.id,
			projectTitle: a.projectTitle,
			detail: a.stageName ?? a.roleTitle ?? null,
			href: `/projects/${a.projectSlug}`,
			sentAt: a.createdAt,
			teamName: a.teamName,
		})),
	};
}

/**
 * What the principal started and has not published, newest first: the project briefs they own that
 * are still drafts (finished on the project's setup, Decision #144) and their draft listings
 * (finished in the item workspace).
 */
export function draftsOf(
	rows: readonly ProjectSummary[] | null,
	listings: readonly ListingSummary[] | null,
	limit = GRID_LIST_LIMIT,
): HomeDraft[] {
	const projects: HomeDraft[] = (rows ?? [])
		.filter((r) => r.status === "draft" && isOwnerRole(r.viewerRole))
		.map((r) => ({
			id: `project:${r.id}`,
			kind: "project",
			title: r.title,
			href: `/projects/${r.slug}/details`,
			updatedAt: r.updatedAt,
		}));
	const listed: HomeDraft[] = (listings ?? [])
		.filter((l) => l.status === "draft")
		.map((l) => ({
			id: `listing:${l.id}`,
			kind: l.kind === "product" ? "product" : "service",
			title: l.title,
			href: listingWorkspaceHref(l.id, {}),
			updatedAt: l.updatedAt,
		}));
	return [...projects, ...listed]
		.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
		.slice(0, limit);
}

const CLASSIFICATION_LABEL: Readonly<Record<string, string>> = {
	pipeline: "Pipeline",
	"one-off": "One-off",
};

/**
 * Matched open briefs as the Overview lists them, their budget a structured amount. A brief whose
 * project slug is in `taken` (one the principal already works on or has sent a proposal to) is no
 * lead, so it is left out before the list is cut to `limit`.
 */
export function briefsOf(
	items: readonly ProjectItem[],
	taken: ReadonlySet<string> = new Set(),
	limit = GRID_LIST_LIMIT,
): HomeBrief[] {
	return items.filter((item) => !taken.has(item.id)).slice(0, limit).map((item) => ({
		id: item.id,
		title: item.title,
		client: item.org,
		classification: CLASSIFICATION_LABEL[item.classification] ?? item.classification,
		budget: typeof item.budgetMinor === "number" && item.currency
			? {
				cents: item.budgetMinor,
				currency: item.currency.toUpperCase(),
				display: item.budget,
				estimated: false,
			}
			: null,
		href: itemHref(item),
	}));
}

const TEAM_ROLE_LABEL: Readonly<Record<WorkspaceSummary["role"], string>> = {
	owner: "Owner",
	admin: "Admin",
	lead: "Lead",
	member: "Member",
};

/**
 * A person's live and draft teams (archived ones left out), the ones they own first, then the busiest:
 * each with a sample of faces, its live projects and its console.
 */
export function teamsOf(
	summaries: readonly WorkspaceSummary[],
	createHref: string | null,
	limit = GRID_LIST_LIMIT,
): HomeTeams {
	const teams = summaries.filter((t) => t.kind === "team" && t.status !== "archived")
		.sort((a, b) =>
			Number(b.isOwner) - Number(a.isOwner) || b.activeProjects - a.activeProjects ||
			a.name.localeCompare(b.name)
		);
	return {
		items: teams.slice(0, limit).map((t) => ({
			id: t.id,
			name: t.name,
			handle: t.handle,
			avatarUrl: t.avatar || null,
			roleLabel: TEAM_ROLE_LABEL[t.role] ?? "Member",
			memberCount: t.memberCount,
			faces: t.faces.slice(0, 5).map((f) => ({ name: f.name, avatarUrl: f.avatar || null })),
			activeProjects: t.activeProjects,
			draft: t.status === "draft",
			href: workspaceHref("team", t.handle),
		})),
		total: teams.length,
		href: "/teams",
		createHref,
	};
}
// #endregion
