import { asAuthenticatedContext, type UserContext } from "@projective/types/auth";
import { encodeLedgerCursor, type WalletOverview } from "@projective/types/finance";
import {
	compareNewestFirst,
	decodeActivityCursor,
	encodeActivityCursor,
	type HomeActivityPage,
	type HomeAnalytics,
	type HomeAnalyticsRange,
	type HomeAttention,
	type HomeChecklist,
	type HomeContext,
	type HomeDiscovery,
	type HomeHeader,
	type HomeIdentity,
	type HomeOverview,
	type HomeRead,
	type HomeTab,
	homeTabRedirect,
	type HomeViewModel,
	mergeActivity,
	pageInMemory,
	rankAttention,
	resolveHomeContext,
} from "@projective/types/home";
import type {
	ProjectFeedParams,
	ProjectSummary,
	WorkloadCapacity,
} from "@projective/types/projects";
import type { AccountSetup, CurrentUser } from "@projective/types/user";
import {
	type ActingEnterprise,
	canOpenFinance,
	type WorkspaceDetail,
	workspaceHref,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import type { ServiceResult } from "@server/services/ServiceResult.ts";
import type { ReadActor } from "@server/services/read-actor.ts";
import { UserBackendService } from "@server/services/user/UserBackendService.ts";
import { WorkspaceBackendService } from "@server/services/workspace/WorkspaceBackendService.ts";
import { ContextBackendService } from "@server/services/context/ContextBackendService.ts";
import { ProfileBackendService } from "@server/services/profile/ProfileBackendService.ts";
import { WalletBackendService } from "@server/services/finance/WalletBackendService.ts";
import { PaymentBackendService } from "@server/services/finance/PaymentBackendService.ts";
import { BasketBackendService } from "@server/services/finance/BasketBackendService.ts";
import { basketQueryFrom, defaultOwnerParam } from "@server/services/finance/basket-query.ts";
import { basketHref } from "@features/checkout/core/basket-model.ts";
import { NotificationInboxBackendService } from "@server/services/comms/NotificationInboxBackendService.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";
import { ProjectWorkloadService } from "@server/services/projects/ProjectWorkloadService.ts";
import {
	type AttentionDraft,
	ProjectHomeService,
	type SubmissionEventRow,
} from "@server/services/projects/ProjectHomeService.ts";
import { ScheduleBackendService } from "@server/services/scheduling/ScheduleBackendService.ts";
import { CatalogueBackendService } from "@server/services/catalogue/CatalogueBackendService.ts";
import { CatalogueAnalyticsBackendService } from "@server/services/catalogue/CatalogueAnalyticsBackendService.ts";
import { CatalogueClientsBackendService } from "@server/services/catalogue/CatalogueClientsBackendService.ts";
import { ExploreBackendService } from "@server/services/explore/ExploreBackendService.ts";
import { readActor, readUserSession } from "@web/utils/api-session.ts";
import { isRestrictedRequest } from "@web/utils/age-gate.ts";
import type { State } from "@web/utils/state.ts";
import { DEFAULT_PROJECT_PARAMS } from "@features/projects/core/projects-state.ts";
import { readOwnScore } from "@features/discovery/core/score-ssr.ts";
import { entityCalendarProjectIds } from "@features/workspaces/core/calendar-module-model.ts";
import {
	defaultWalletParam,
	walletHref,
	walletQueryFrom,
} from "@features/wallet/core/wallet-model.ts";
import {
	activeProjects,
	activityCategories,
	activityCategoryFrom,
	activityRangeOf,
	allowanceView,
	analyticsRangeFrom,
	basketRail,
	briefsOf,
	buyerAnalytics,
	byRecent,
	categorySources,
	draftsOf,
	entityChecklist,
	entityIdentity,
	GRID_LIST_LIMIT,
	headerLinks,
	homeCreateActions,
	homePulse,
	isActiveRow,
	ledgerEvent,
	memberEvent,
	personChecklist,
	personIdentity,
	principalRows,
	projectRefs,
	proposalsView,
	publicEvent,
	sellerAnalytics,
	type StreamEvent,
	submissionEvent,
	switcherEntries,
	teamsOf,
	upcomingItems,
	walletSummary,
	workspaceAttention,
} from "./home-model.ts";

/**
 * home-ssr — `loadHomeData`, the one server-side loader behind `/home`, `/home/analytics` and
 * `/home/activity` (PRD-A1). The routes are thin: they authenticate (the `(dashboard)` guard), call
 * this, and hand its {@link HomeViewModel} to the page as plain JSON.
 *
 * Who the home is for is DERIVED from the session ({@link resolveHomeContext}): the person, the team
 * or business they act as, or a 13–17 account's narrowed home — never from the address. Every read
 * runs as the signed-in viewer (`readActor`), so row-level security, not this module, decides what
 * any section may hold.
 *
 * Each section is its own read and fails alone: the page renders with that section's sentence in
 * its place. The reads a tab needs run together; the ones it does not are never made.
 */

// #region Contract
/** What a home address answers: its first paint, or where it sends the viewer instead (303). */
export type HomePageResult = { redirect: string } | { home: HomeViewModel };

/** The request facts the loader reads — a Fresh context satisfies it. */
export interface HomeRequest {
	req: Request;
	url: URL;
	state: State;
}

/** How far ahead "Upcoming" looks. */
export const UPCOMING_HOURS = 48;

/** How many engagements Active Work shows. */
export const ACTIVE_PROJECT_LIMIT = 4;

/** How many projects the attention reads span (newest activity first). */
export const ATTENTION_PROJECT_LIMIT = 40;

/** One activity page. */
export const ACTIVITY_PAGE_SIZE = 30;
// #endregion

// #region Plumbing
const UNAVAILABLE = "This couldn't be read just now. Try again in a moment.";

/** A service answer as a section's read. */
function readOf<T, U>(
	res: ServiceResult<T>,
	pick: (data: T) => U,
	fallback = UNAVAILABLE,
): HomeRead<U> {
	if (res.ok && res.data !== undefined) return { ok: true, data: pick(res.data) };
	return { ok: false, message: res.message ?? fallback };
}

/** The data of a service answer, or `null` when it failed. */
function dataOf<T>(res: ServiceResult<T> | null): T | null {
	return res && res.ok && res.data !== undefined ? res.data : null;
}

/** Run a read that must never throw out of the loader: a throw becomes a 503-shaped answer. */
async function safely<T>(run: () => Promise<ServiceResult<T>>): Promise<ServiceResult<T>> {
	try {
		return await run();
	} catch (error) {
		console.warn(`[home] read failed: ${error instanceof Error ? error.message : String(error)}`);
		return { ok: false, status: 503, message: UNAVAILABLE };
	}
}

/** The viewer's whole project feed, both views, de-duplicated: projects they run and services they sell. */
async function feedRows(
	context: UserContext,
	actor: ReadActor,
): Promise<ServiceResult<ProjectSummary[]>> {
	const base: ProjectFeedParams = { ...DEFAULT_PROJECT_PARAMS, scope: "global", scopeId: "" };
	const views: ProjectFeedParams[] = context.isFreelancer
		? [{ ...base, view: "projects" }, { ...base, view: "engagements" }]
		: [{ ...base, view: "projects" }];
	const answers = await Promise.all(
		views.map((p) => safely(() => ProjectBackendService.list(p, actor))),
	);
	const failed = answers.find((a) => !a.ok);
	if (failed) return { ok: false, status: failed.status, message: failed.message };
	const seen = new Map<string, ProjectSummary>();
	for (const answer of answers) for (const row of answer.data?.items ?? []) seen.set(row.id, row);
	return { ok: true, status: 200, data: [...seen.values()] };
}
// #endregion

// #region Shared reads
/** The reads every tab's header stands on, started once per request. */
interface HeaderSources {
	user: Promise<CurrentUser | null>;
	setup: Promise<AccountSetup | null>;
	teams: Promise<ServiceResult<{ items: WorkspaceSummary[] }>>;
	businesses: Promise<ServiceResult<{ items: WorkspaceSummary[] }>>;
	enterprises: Promise<ServiceResult<{ enterprises: ActingEnterprise[] }>>;
	detail: Promise<WorkspaceDetail | null>;
	wallet: Promise<ServiceResult<{ overview: WalletOverview }>> | null;
	/** A person who sells: their held Workload Intensity (the band's fact, the snapshot's figure). */
	workload: Promise<ServiceResult<WorkloadCapacity> | null>;
}

/**
 * The console's entity, when the reads are for one (Decision #713): its detail, already read through
 * the membership-checked door, and whether the viewer may see its money.
 */
interface EntityScope {
	detail: WorkspaceDetail;
	money: boolean;
}

/**
 * Start the header's reads. `verified` vouches that `accessToken` is the token the `(dashboard)`
 * guard verified (or minted on renewal) AND that `context` is that token's own, so the account read
 * may name the person from its claims (Decision #341, ruling E1 Q9) and refresh the shell snapshot.
 * The entity console passes `false`: its context is the console's entity, not the one the viewer acts
 * in, so nothing it reads may be remembered under that context's key.
 */
function startHeaderReads(
	home: HomeContext,
	context: UserContext,
	actor: ReadActor,
	accessToken: string | undefined,
	verified: boolean,
	scope: EntityScope | null = null,
): HeaderSources {
	const session = { context, accessToken, verified };
	const entityKind = home.kind === "team" ? "team" : home.kind === "business" &&
			context.contextType === "business"
		? "business"
		: null;
	const restricted = home.kind === "restricted";
	// The console draws its own band, so it reads no switcher rosters.
	const rosterless = restricted || scope !== null;
	const none = Promise.resolve(
		{ ok: true, status: 200, data: { items: [] } } as ServiceResult<{ items: WorkspaceSummary[] }>,
	);
	return {
		user: safely(() => UserBackendService.me(session)).then((r) => dataOf(r)?.user ?? null),
		setup: safely(() => UserBackendService.setup(session)).then((r) => dataOf(r)?.setup ?? null),
		teams: rosterless ? none : safely(() => WorkspaceBackendService.roster("team", actor)),
		businesses: rosterless ? none : safely(() => WorkspaceBackendService.roster("business", actor)),
		enterprises: rosterless || !accessToken
			? Promise.resolve({ ok: true, status: 200, data: { enterprises: [] } })
			: safely(() => ContextBackendService.enterprises({ context, accessToken })),
		detail: scope
			? Promise.resolve(scope.detail)
			: entityKind
			? safely(() => WorkspaceBackendService.detail(entityKind, home.principal.id, actor)).then(
				dataOf,
			)
			: Promise.resolve(null),
		// A member who may not open the entity's Finance reads none of its money.
		wallet: restricted || (scope !== null && !scope.money)
			? null
			: safely(() =>
				WalletBackendService.overview(walletQueryFrom(new URLSearchParams(), context), actor)
			),
		workload: home.kind === "personal" && home.persona === "freelancer"
			? safely(() => ProjectWorkloadService.mine(actor))
			: Promise.resolve(null),
	};
}

async function buildHeader(
	home: HomeContext,
	context: UserContext,
	actor: ReadActor,
	sources: HeaderSources,
	now: number,
): Promise<HomeHeader> {
	const [user, setup, teams, businesses, enterprises, detail, wallet] = await Promise.all([
		sources.user,
		sources.setup,
		sources.teams,
		sources.businesses,
		sources.enterprises,
		sources.detail,
		sources.wallet,
	]);

	let identity: HomeIdentity;
	if (home.kind === "team" || home.kind === "business") {
		const handle = detail?.handle ?? home.principal.handle;
		const profile = handle
			? dataOf(await safely(() => ProfileBackendService.overview(handle, actor)))?.profile ?? null
			: null;
		identity = entityIdentity({ home, detail, profile });
	} else {
		const held = dataOf(await sources.workload);
		identity = {
			...personIdentity({ home, context, user, setup, now, workload: held }),
			workload: held ? { currentWi: held.current, maxWi: held.cap } : null,
		};
	}

	const rosterFailed = [teams, businesses, enterprises].find((r) => !r.ok);
	const person = personIdentity({ home: { ...home, kind: "personal" }, context, user, setup, now });
	const switcher: HomeHeader["switcher"] = rosterFailed
		? { ok: false, message: rosterFailed.message ?? UNAVAILABLE }
		: {
			ok: true,
			data: switcherEntries({
				context,
				person: { name: person.displayName, handle: person.handle, avatarUrl: person.avatarUrl },
				teams: dataOf(teams)?.items ?? [],
				businesses: dataOf(businesses)?.items ?? [],
				enterprises: dataOf(enterprises)?.enterprises ?? [],
			}),
		};

	const walletParam = defaultWalletParam(context);
	const href = walletHref(walletParam);
	const walletRead = wallet ? readOf(wallet, (d) => walletSummary(d.overview, href)) : null;
	return {
		identity,
		links: headerLinks({
			home,
			identity,
			walletParam,
			canTopUp: walletRead?.ok === true && walletRead.data.canTopUp,
		}),
		switcher,
		wallet: walletRead,
		createActions: homeCreateActions(context),
	};
}

/** The ids of every team, business and enterprise the viewer belongs to — the scopes a personal home leaves out. */
async function entityIds(sources: HeaderSources): Promise<Set<string>> {
	const [teams, businesses, enterprises] = await Promise.all([
		sources.teams,
		sources.businesses,
		sources.enterprises,
	]);
	return new Set([
		...(dataOf(teams)?.items ?? []).map((t) => t.id),
		...(dataOf(businesses)?.items ?? []).map((b) => b.id),
		...(dataOf(enterprises)?.enterprises ?? []).map((e) => e.id),
	]);
}

/** The feed rows of the acting principal. */
async function principalFeed(
	home: HomeContext,
	context: UserContext,
	actor: ReadActor,
	sources: HeaderSources,
): Promise<ServiceResult<ProjectSummary[]>> {
	const [feed, ids, detail] = await Promise.all([
		feedRows(context, actor),
		entityIds(sources),
		sources.detail,
	]);
	if (!feed.ok || !feed.data) return feed;
	const entityProjectIds = new Set((detail?.projects ?? []).map((p) => p.id));
	return {
		...feed,
		data: byRecent(principalRows(feed.data, home, { entityIds: ids, entityProjectIds })),
	};
}
// #endregion

// #region Overview
async function checklistFor(
	home: HomeContext,
	context: UserContext,
	actor: ReadActor,
	sources: HeaderSources,
	rows: ProjectSummary[] | null,
): Promise<HomeRead<HomeChecklist>> {
	if (home.kind === "team" || home.kind === "business") {
		const detail = await sources.detail;
		return detail
			? { ok: true, data: entityChecklist(detail) }
			: { ok: false, message: "This workspace's setup couldn't be read just now." };
	}
	const setup = await sources.setup;
	if (!setup) return { ok: false, message: "Your setup progress couldn't be read just now." };
	const facts = {
		handle: setup.handle,
		progress: setup.progress,
		payoutReady: null as boolean | null,
		identityVerified: null as boolean | null,
		hasOffer: null as boolean | null,
		hasEngagement: null as boolean | null,
	};
	if (home.kind === "restricted") return { ok: true, data: personChecklist("restricted", facts) };

	if (home.persona === "client") {
		facts.hasEngagement = rows
			? rows.some((r) => r.viewerRole === "owner" || r.viewerRole === "client")
			: null;
		return { ok: true, data: personChecklist("client", facts) };
	}

	const [verification, applications, listings] = await Promise.all([
		safely(() => PaymentBackendService.verificationStatus(actor)),
		safely(() => ProjectBackendService.sentApplications({}, actor)),
		safely(() => CatalogueBackendService.list({ limit: 1 }, actor, context.displayCurrency)),
	]);
	const v = dataOf(verification);
	facts.payoutReady = v ? v.payoutReady : null;
	facts.identityVerified = v ? v.kycStatus === "verified" : null;
	const sent = dataOf(applications);
	const page = dataOf(listings)?.page ?? null;
	const won = rows
		? rows.some((r) =>
			r.viewerRole === "freelancer" || (r.kind === "service" && r.viewerRole === "owner")
		)
		: null;
	const live = page ? page.statusCounts.published + page.statusCounts.paused > 0 : null;
	const known = [sent ? sent.length > 0 : null, won, live];
	facts.hasOffer = known.some((k) => k === true)
		? true
		: known.every((k) => k === false)
		? false
		: null;
	return { ok: true, data: personChecklist("freelancer", facts) };
}

async function overviewOf(
	home: HomeContext,
	context: UserContext,
	actor: ReadActor,
	sources: HeaderSources,
	now: number,
	inConsole = false,
): Promise<HomeOverview> {
	const seller = home.kind !== "restricted" && home.persona === "freelancer";
	const feedPromise = principalFeed(home, context, actor, sources);

	const attentionPromise = (async (): Promise<HomeAttention> => {
		const [feed, detail] = await Promise.all([feedPromise, sources.detail]);
		const unavailable: string[] = [];
		let drafts: AttentionDraft[] = [];
		if (feed.ok && feed.data) {
			const rows = feed.data.filter((r) => r.status === "active" || r.status === "on_hold")
				.slice(0, ATTENTION_PROJECT_LIMIT);
			const read = await safely(() =>
				ProjectHomeService.attention(actor, projectRefs(rows), {
					invitations: home.kind === "personal",
				})
			);
			if (read.ok && read.data) {
				drafts = read.data.items;
				unavailable.push(...read.data.unavailable);
			} else unavailable.push("projects");
		} else unavailable.push("projects");
		if (detail) drafts = [...drafts, ...workspaceAttention(detail)];
		else if (home.kind === "team" || home.kind === "business") {
			unavailable.push("workspace requests");
		}
		const summary = await safely(() => NotificationInboxBackendService.summary(actor));
		return {
			items: rankAttention(drafts, now),
			unavailable,
			notifications: readOf(
				summary,
				(s) => ({ unread: s.unread, unseen: s.unseen, href: "/notifications" }),
			),
		};
	})();

	const projectsPromise = (async () => {
		const feed = await feedPromise;
		if (!feed.ok || !feed.data) return { ok: false as const, message: feed.message ?? UNAVAILABLE };
		const active = feed.data.filter(isActiveRow);
		const top = active.slice(0, ACTIVE_PROJECT_LIMIT);
		const rollups = dataOf(
			await safely(() => ProjectHomeService.stageRollups(actor, top.map((r) => r.id))),
		);
		return { ok: true as const, data: activeProjects(active, rollups, ACTIVE_PROJECT_LIMIT) };
	})();

	const allowancePromise = seller
		? safely(() =>
			WalletBackendService.getProposalAllowanceStatus(
				actor,
				home.kind === "team" ? { teamId: home.principal.id } : { personal: true },
			)
		).then((r) => readOf(r, allowanceView))
		: Promise.resolve(null);

	// A team's or business's next 48 hours are its own calendar — the union of its projects' — not the
	// sittings of the member reading it (Decision #713).
	const upcomingPromise = (async (): Promise<HomeOverview["upcoming"]> => {
		const entity = home.kind === "team" || home.kind === "business";
		const detail = entity ? await sources.detail : null;
		if (entity && !detail) {
			return { ok: false, message: "This calendar couldn't be read just now." };
		}
		const [page, lead] = await Promise.all([
			(detail
				? safely(() =>
					ScheduleBackendService.entityCalendar(
						{
							projectIds: entityCalendarProjectIds(detail),
							ref: detail.handle,
							title: detail.name,
						},
						actor,
						now,
					)
				)
				: safely(() => ScheduleBackendService.upcoming(actor, UPCOMING_HOURS, now))) as Promise<
					ServiceResult<{ page: Parameters<typeof upcomingItems>[0] }>
				>,
			ProjectHomeService.joinLeadMinutes(actor),
		]);
		return readOf(page, (d) => upcomingItems(d.page, lead, now, UPCOMING_HOURS));
	})();

	const basketPromise = home.kind === "restricted" || inConsole
		? Promise.resolve(null)
		: safely(() => BasketBackendService.get(basketQueryFrom(new URLSearchParams(), context), actor))
			.then((r) =>
				readOf(r, (d) => basketRail(d.basket, basketHref(d.basket.id, defaultOwnerParam(context))))
			);

	const checklistPromise = feedPromise.then((feed) =>
		checklistFor(home, context, actor, sources, feed.ok && feed.data ? feed.data : null)
	);

	// The seller's own Discovery Score (Decision #675): a freelancer at their personal home, the team
	// at its home. The door refuses a member who may not edit the team's profile (no card).
	const discoveryPromise: Promise<HomeDiscovery | null> = (() => {
		if (!seller) return Promise.resolve(null);
		const subjectType = home.kind === "team" ? "team" : "freelancer";
		const handle = (home.principal.handle ?? "").replace(/^@+/, "");
		return readOwnScore(
			actor,
			subjectType === "team" ? { type: "team", teamId: home.principal.id } : { type: "freelancer" },
		).then((r) => ({ subjectType, handle, score: r.score, note: r.note }));
	})();

	// The grid's reads start now, beside the sections above, not after them.
	const gridPromise = gridOf(home, context, actor, sources, feedPromise, seller);
	const reads = await Promise.all([
		checklistPromise,
		attentionPromise,
		projectsPromise,
		allowancePromise,
		upcomingPromise,
		basketPromise,
		discoveryPromise,
	]);
	const [checklist, attention, projects, allowance, upcoming, basket, discovery] = reads;
	const grid = await gridPromise;
	return {
		checklist,
		attention,
		activeWork: { projects, allowance },
		upcoming,
		basket,
		discovery,
		...grid,
	};
}

/** The engagement count under which a seller's Home offers matched open briefs. */
export const BRIEFS_BELOW_ENGAGEMENTS = 2;

/**
 * The command center grid's own reads (Decision #676): the side column's four figures, a seller's
 * pending proposals, the principal's drafts, matched open briefs for a seller with little live work,
 * and a person's teams. Each fails alone, and none is made where it has nothing to show.
 */
async function gridOf(
	home: HomeContext,
	context: UserContext,
	actor: ReadActor,
	sources: HeaderSources,
	feedPromise: Promise<ServiceResult<ProjectSummary[]>>,
	seller: boolean,
): Promise<Pick<HomeOverview, "pulse" | "proposals" | "drafts" | "briefs" | "teams">> {
	const restricted = home.kind === "restricted";
	const entity = home.kind === "team" || home.kind === "business";

	const pulsePromise = (async (): Promise<HomeOverview["pulse"]> => {
		if (!sources.wallet) return null;
		const [wallet, feed, detail, workload] = await Promise.all([
			sources.wallet,
			feedPromise,
			sources.detail,
			sources.workload,
		]);
		const overview = dataOf(wallet)?.overview;
		if (!overview) {
			return { ok: false, message: wallet.message ?? "Your wallet couldn't be read just now." };
		}
		const activeEngagements = feed.ok && feed.data ? feed.data.filter(isActiveRow).length : null;
		return {
			ok: true,
			data: homePulse({ home, overview, workload: dataOf(workload), detail, activeEngagements }),
		};
	})();

	// One read of the proposals sent: the pending ones are listed, and every one marks its brief taken.
	const sentPromise = seller
		? safely(() =>
			ProjectBackendService.sentApplications(
				home.kind === "team" ? { team: home.principal.id } : {},
				actor,
			)
		)
		: Promise.resolve(null);

	const proposalsPromise: Promise<HomeOverview["proposals"]> = sentPromise.then((r) =>
		r ? readOf(r, proposalsView) : null
	);

	const draftsPromise = (async (): Promise<HomeOverview["drafts"]> => {
		if (restricted) return null;
		const [feed, listings] = await Promise.all([
			feedPromise,
			seller
				? safely(() =>
					CatalogueBackendService.list(
						{ status: ["draft"], sort: "recent", limit: GRID_LIST_LIMIT },
						actor,
						context.displayCurrency,
					)
				)
				: Promise.resolve(null),
		]);
		if (!feed.ok || !feed.data) return { ok: false, message: feed.message ?? UNAVAILABLE };
		return { ok: true, data: draftsOf(feed.data, dataOf(listings)?.page.items ?? null) };
	})();

	const briefsPromise = (async (): Promise<HomeOverview["briefs"]> => {
		if (!seller || entity) return null;
		const [feed, sent] = await Promise.all([feedPromise, sentPromise]);
		const rows = feed.ok && feed.data ? feed.data : null;
		const live = rows ? rows.filter(isActiveRow).length : null;
		if (!rows || live === null || live >= BRIEFS_BELOW_ENGAGEMENTS) return null;
		// A brief the person already works on or has a proposal on is not a lead; ask for enough extra
		// matches that leaving those out still fills the list.
		const taken = new Set<string>([
			...rows.map((r) => r.slug),
			...(dataOf(sent) ?? []).map((a) => a.projectSlug),
		]);
		const read = await safely(() =>
			ExploreBackendService.matchedBriefs({ actor, limit: GRID_LIST_LIMIT + taken.size })
		);
		return readOf(read, (d) => briefsOf(d.items, taken));
	})();

	const teamsPromise = (async (): Promise<HomeOverview["teams"]> => {
		if (!seller || home.kind !== "personal") return null;
		const roster = await sources.teams;
		const create = homeCreateActions(context).find((a) => a.key === "team")?.href ?? null;
		return readOf(roster, (d) => teamsOf(d.items, create));
	})();

	const [pulse, proposals, drafts, briefs, teams] = await Promise.all([
		pulsePromise,
		proposalsPromise,
		draftsPromise,
		briefsPromise,
		teamsPromise,
	]);
	return { pulse, proposals, drafts, briefs, teams };
}
// #endregion

// #region Analytics
/**
 * The seller bento's own reads (Decision #680), started together.
 *
 * - The revenue mix comes from the wallet's earned lines by source.
 * - Profile reach is read for a person only: a team has no viewer read, so its reach is `null`.
 * - The catalogue digest and inquiry conversion cover the acting principal's own listings.
 */
function startSellerReads(home: HomeContext, context: UserContext, actor: ReadActor) {
	const query = walletQueryFrom(new URLSearchParams(), context);
	return {
		income: safely(() => WalletBackendService.incomeSources(query, actor)),
		profile: home.kind === "personal"
			? safely(() => ProfileBackendService.ownReach(actor))
			: Promise.resolve(null),
		digest: safely(() => CatalogueAnalyticsBackendService.digest(actor, context.displayCurrency)),
		conversion: safely(() => CatalogueClientsBackendService.conversion(actor)),
	};
}

/**
 * The Analytics tab for `range`. The chart reads the wallet's Activity over that window. The
 * thirty-day figures (earnings and spend per day, net earnings) read the `30d` window, which is the
 * same read when the range is `30d` and a second one otherwise.
 */
async function analyticsOf(
	home: HomeContext,
	context: UserContext,
	actor: ReadActor,
	sources: HeaderSources,
	range: HomeAnalyticsRange,
): Promise<HomeRead<HomeAnalytics>> {
	if (!sources.wallet) return { ok: false, message: "There are no analytics for this account." };
	const query = walletQueryFrom(new URLSearchParams(), context);
	const seller = home.persona === "freelancer";
	const locale = context.locale;
	const monthRead = safely(() => WalletBackendService.activity(query, "30d", actor));
	const flowRead = range === "30d"
		? monthRead
		: safely(() => WalletBackendService.activity(query, activityRangeOf(range), actor));
	const sellerReads = seller ? startSellerReads(home, context, actor) : null;
	const [wallet, activity, flow, workload, detail] = await Promise.all([
		sources.wallet,
		monthRead,
		flowRead,
		sources.workload,
		sources.detail,
	]);
	const overview = dataOf(wallet)?.overview;
	if (!overview) {
		return { ok: false, message: wallet.message ?? "Your wallet couldn't be read just now." };
	}
	const month = dataOf(activity)?.activity ?? null;
	const window = readOf(flow, (d) => d.activity);
	if (sellerReads) {
		const [income, profile, digest, conversion] = await Promise.all([
			sellerReads.income,
			sellerReads.profile,
			sellerReads.digest,
			sellerReads.conversion,
		]);
		return {
			ok: true,
			data: sellerAnalytics({
				overview,
				activity: month,
				workload: dataOf(workload),
				bento: {
					range,
					locale,
					flow: window,
					month,
					income: dataOf(income)?.income ?? null,
					profile: profile ? readOf(profile, (d) => d.reach) : null,
					digest: readOf(digest, (d) => d),
					conversion: dataOf(conversion),
					teamHandle: home.kind === "team" ? detail?.handle ?? home.principal.handle : null,
				},
			}),
		};
	}
	const bench = home.kind === "business" && detail && context.contextType === "business"
		? dataOf(await safely(() => WorkspaceBackendService.bench(detail.id, actor)))
		: null;
	const feed = await principalFeed(home, context, actor, sources);
	const activeEngagements = feed.ok && feed.data ? feed.data.filter(isActiveRow).length : null;
	return {
		ok: true,
		data: buyerAnalytics({
			overview,
			activity: month,
			detail,
			bench,
			activeEngagements,
			flow: { range, locale, read: window },
		}),
	};
}
// #endregion

// #region Activity
async function activityOf(
	home: HomeContext,
	context: UserContext,
	actor: ReadActor,
	sources: HeaderSources,
	params: URLSearchParams,
): Promise<HomeRead<HomeActivityPage>> {
	const before = params.get("before");
	const category = activityCategoryFrom(params.get("category"), home);
	const reads = categorySources(category);
	const cursor = decodeActivityCursor(before);
	const query = walletQueryFrom(new URLSearchParams(), context);
	const entityHome = home.kind === "team" || home.kind === "business";
	// A source is read when the filter names it, the principal has it, and it is not spent.
	const withLedger = reads.has("ledger") && home.kind !== "restricted" && cursor.ledger !== "end";
	const withSubmissions = reads.has("submissions") && cursor.submissions !== "end";
	const withMembers = reads.has("members") && entityHome && cursor.members !== "end";

	const [ledger, feed, detail] = await Promise.all([
		withLedger
			? safely(() =>
				WalletBackendService.transactions(query, {
					cursor: cursor.ledger === "end" ? null : cursor.ledger,
					limit: ACTIVITY_PAGE_SIZE,
				}, actor)
			)
			: Promise.resolve(null),
		withSubmissions ? principalFeed(home, context, actor, sources) : Promise.resolve(null),
		withMembers ? sources.detail : Promise.resolve(null),
	]);

	const projects = feed && feed.ok && feed.data ? feed.data : [];
	const byId = new Map(projects.map((p) => [p.id, { slug: p.slug, title: p.title }]));
	const after = cursor.submissions === "end" ? null : cursor.submissions;
	const submissions = withSubmissions && projects.length
		? await safely(() =>
			ProjectHomeService.submissionEvents(
				actor,
				projects.map((p) => p.id),
				after,
				ACTIVITY_PAGE_SIZE,
			)
		)
		: null;

	const ledgerPage = dataOf(ledger)?.page ?? null;
	const subPage = dataOf(submissions);
	// A source that failed is a failed page: the stream never silently drops one part of itself
	// while reading as whole.
	const ledgerFailed = withLedger && !ledgerPage;
	const subsFailed = withSubmissions && projects.length > 0 && !subPage;
	const membersFailed = withMembers && !detail;
	if (ledgerFailed || subsFailed || membersFailed || (withSubmissions && feed && !feed.ok)) {
		const message = (ledger && !ledger.ok ? ledger.message : null) ??
			(submissions && !submissions.ok ? submissions.message : null) ??
			(feed && !feed.ok ? feed.message : null) ?? UNAVAILABLE;
		return { ok: false, message };
	}

	// The console's membership feed is held whole (its latest changes), so it pages in memory.
	const console = detail ? workspaceHref(detail.kind, detail.handle) : "";
	const memberEvents = detail
		? detail.activity.flatMap((entry) => memberEvent(entry, console) ?? [])
			.sort(compareNewestFirst)
		: [];
	const memberFrom = cursor.members === "end" ? null : cursor.members;
	const memberPage = withMembers
		? pageInMemory(memberEvents, memberFrom, ACTIVITY_PAGE_SIZE)
		: null;

	const merged = mergeActivity<StreamEvent>({
		ledger: withLedger && ledgerPage
			? {
				events: ledgerPage.items.map(ledgerEvent),
				more: ledgerPage.hasMore,
				from: cursor.ledger === "end" ? null : cursor.ledger,
			}
			: null,
		submissions: withSubmissions && subPage
			? {
				events: subPage.events.map((row: SubmissionEventRow) =>
					submissionEvent(row, byId.get(row.projectId) ?? null)
				),
				more: subPage.more,
				from: after,
			}
			: null,
		members: memberPage ? { ...memberPage, from: memberFrom } : null,
		limit: ACTIVITY_PAGE_SIZE,
		resumeLedger: (last) => encodeLedgerCursor({ at: last.keysetAt, id: last.sourceId }),
		resumeSubmissions: (last) => ({ at: last.keysetAt, id: last.sourceId }),
		resumeMembers: (last) => ({ at: last.keysetAt, id: last.sourceId }),
	});
	return {
		ok: true,
		data: {
			category,
			categories: activityCategories(home),
			events: merged.events.map(publicEvent),
			cursor: before && before.length <= 200 ? before : null,
			nextCursor: encodeActivityCursor(merged.next),
		},
	};
}
// #endregion

// #region The loader
/**
 * Resolve the home of the signed-in viewer for `activeTab`: its context, the header every tab shares
 * and the tab's own sections. A 13–17 account asking for analytics is sent to `/home` instead.
 *
 * The Analytics tab takes its chart window from `?range=`: `7d`, `30d`, `90d` or `12m`. Anything
 * else reads as `30d` and is not redirected (Decision #680).
 *
 * `ctx` is the route's Fresh context; the `(dashboard)` guard has already authenticated it.
 */
export async function loadHomeData(ctx: HomeRequest, activeTab: HomeTab): Promise<HomePageResult> {
	const context = asAuthenticatedContext(ctx.state.userContext);
	const restricted = isRestrictedRequest(ctx.req, context);
	const home = resolveHomeContext({ ...context, restricted });
	const redirect = homeTabRedirect(home.kind, activeTab);
	if (redirect) return { redirect };

	const actor = readActor(ctx);
	const { accessToken } = readUserSession(ctx);
	const now = Date.now();
	const sources = startHeaderReads(
		home,
		context,
		actor,
		accessToken,
		ctx.state.isAuthenticated === true,
	);
	// The restriction the request resolved (a development build's age override included) is the one
	// the Create menu filters by, so the header never offers what the guard would refuse.
	const headerPromise = buildHeader(home, { ...context, restricted }, actor, sources, now);
	return {
		home: await tabOf(ctx, activeTab, { home, context, actor, sources, headerPromise, now }),
	};
}

/**
 * The home of one team or business for its console's Overview, Analytics and Activity tabs (Decision
 * #713): the same sections `/home` draws when the viewer acts as it, whatever context they act in now.
 *
 * The entity is the console's own `workspace` — the detail `org.get_workspace_detail` answered for an
 * active member only — never an address. The reads run AS that entity, as the team catalogue's do
 * (`teamSellerActor`, Decision #312): the context shapes each query, and the member's own token, which
 * is unchanged, is what row-level security checks. A member who may not open its Finance reads none of
 * its money: no snapshot figures and no ledger.
 */
export async function loadEntityHomeData(
	ctx: HomeRequest,
	workspace: WorkspaceDetail,
	activeTab: HomeTab,
): Promise<HomeViewModel> {
	const viewer = asAuthenticatedContext(ctx.state.userContext);
	const context: UserContext = {
		...viewer,
		contextType: workspace.kind,
		contextId: workspace.id,
		handle: workspace.handle,
		restricted: false,
	};
	const home = resolveHomeContext(context);
	const actor: ReadActor = {
		...readActor(ctx),
		contextType: workspace.kind,
		contextId: workspace.id,
	};
	const { accessToken } = readUserSession(ctx);
	const now = Date.now();
	const money = canOpenFinance(workspace.kind, workspace.viewerCapabilities);
	const sources = startHeaderReads(home, context, actor, accessToken, false, {
		detail: workspace,
		money,
	});
	const headerPromise = buildHeader(home, context, actor, sources, now);
	return await tabOf(ctx, activeTab, {
		home,
		context,
		actor,
		sources,
		headerPromise,
		now,
		inConsole: true,
	});
}

/** What a tab's sections are read from: the resolved home and the reads already under way. */
interface TabReads {
	home: HomeContext;
	context: UserContext;
	actor: ReadActor;
	sources: HeaderSources;
	headerPromise: Promise<HomeHeader>;
	now: number;
	/** The console's Overview: no basket (the console is the entity's, the basket a buyer's errand). */
	inConsole?: boolean;
}

/** One tab's view model, for `/home` and the console alike. */
async function tabOf(
	ctx: HomeRequest,
	activeTab: HomeTab,
	reads: TabReads,
): Promise<HomeViewModel> {
	const { home, context, actor, sources, headerPromise, now } = reads;
	const viewerOf = async (calendarZone: string | null) => {
		const setup = await sources.setup;
		return {
			locale: context.locale,
			timeZone: calendarZone ?? setup?.hours?.timezone ?? "UTC",
		};
	};
	const base = { context: home, generatedAt: new Date(now).toISOString() };

	switch (activeTab) {
		case "analytics": {
			const range = analyticsRangeFrom(ctx.url.searchParams.get("range"));
			const [header, analytics, viewer] = await Promise.all([
				headerPromise,
				analyticsOf(home, context, actor, sources, range),
				viewerOf(null),
			]);
			return { ...base, viewer, tab: "analytics", header, analytics };
		}
		case "activity": {
			const [header, activity, viewer] = await Promise.all([
				headerPromise,
				activityOf(home, context, actor, sources, ctx.url.searchParams),
				viewerOf(null),
			]);
			return { ...base, viewer, tab: "activity", header, activity };
		}
		default: {
			const [header, overview] = await Promise.all([
				headerPromise,
				overviewOf(home, context, actor, sources, now, reads.inConsole === true),
			]);
			const viewer = await viewerOf(overview.upcoming.ok ? overview.upcoming.data.timeZone : null);
			return { ...base, viewer, tab: "overview", header, overview };
		}
	}
}
// #endregion
