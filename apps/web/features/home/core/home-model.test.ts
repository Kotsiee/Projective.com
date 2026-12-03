/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import type { UserContext } from "@projective/types/auth";
import type { LedgerLine, WalletOverview } from "@projective/types/finance";
import { type HomeContext, HomeViewModelSchema, resolveHomeContext } from "@projective/types/home";
import type { ProfileSetupProgress } from "@projective/types/org";
import type { ListingSummary } from "@projective/types/catalogue";
import type { ProjectItem } from "@projective/types/explore";
import type { ProjectSummary, SentApplication, WorkloadCapacity } from "@projective/types/projects";
import type { CalendarEvent, SchedulePage } from "@projective/types/scheduling";
import {
	type SetupStep,
	type WorkspaceDetail,
	workspaceHref,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import {
	activeProjects,
	activityCategories,
	activityCategoryFrom,
	badgeOf,
	briefsOf,
	categorySources,
	commissionOf,
	draftsOf,
	entityChecklist,
	headerLinks,
	homeCreateActions,
	homePulse,
	isActiveRow,
	ledgerEvent,
	memberEvent,
	personChecklist,
	type PersonChecklistFacts,
	principalRows,
	proposalsView,
	roomPath,
	switcherEntries,
	teamsOf,
	upcomingItems,
	walletSummary,
	workspaceAttention,
} from "./home-model.ts";

/**
 * home-model — the builders that arrange the reads into the `/home` view model: each checklist per
 * audience, whose projects a home reads, the schedule's filter and join window, the header's balance
 * and Create entries, and the activity stream's money events.
 */

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const MIN = 60_000;

// #region Fixtures
const CONTEXT: UserContext = {
	contextType: "personal",
	contextId: "u-1",
	role: "member",
	isClient: true,
	isFreelancer: true,
	isOperator: false,
	handle: "maris",
	onboarded: true,
	restricted: false,
	userId: "u-1",
	displayCurrency: "GBP",
	locale: "en-GB",
	businessHeadroom: true,
};

const PROGRESS: ProfileSetupProgress = {
	score: 60,
	completedKeys: ["account", "email_verified", "skills", "avatar"],
	notApplicableKeys: [],
	nextSuggestedAction: "write_profile",
};

const FACTS: PersonChecklistFacts = {
	handle: "maris",
	progress: PROGRESS,
	payoutReady: false,
	identityVerified: false,
	hasOffer: false,
	hasEngagement: false,
};

function row(over: Partial<ProjectSummary>): ProjectSummary {
	return {
		id: "p-1",
		slug: "prj-aaaaaaaaaa",
		title: "Helia rebrand",
		kind: "project",
		format: "pipeline",
		status: "active",
		viewerRole: "owner",
		scopeType: "personal",
		scopeId: "u-1",
		scopeLabel: "Personal",
		owner: { name: "Maris", avatar: null, handle: "maris" },
		counterparty: null,
		serviceId: null,
		unread: false,
		starred: false,
		completedStages: 1,
		totalStages: 3,
		budgetLabel: null,
		updatedAt: "2026-11-29T10:00:00.000Z",
		...over,
	};
}

function event(over: Partial<CalendarEvent>): CalendarEvent {
	return {
		id: "e-1",
		title: "Kick-off",
		kind: "session",
		status: "confirmed",
		start: NOW + 60 * MIN,
		end: NOW + 120 * MIN,
		...over,
	} as CalendarEvent;
}

function page(events: CalendarEvent[]): SchedulePage {
	return { timezone: "Europe/London", events } as unknown as SchedulePage;
}
// #endregion

// #region Checklists
Deno.test("a freelancer's checklist: email, profile, payout readiness, hours, a first offer", () => {
	const list = personChecklist("freelancer", FACTS);
	assertEquals(list.steps.map((s) => [s.key, s.done]), [
		["email", true],
		["profile", false],
		["payout", false],
		["hours", false],
		["first_offer", false],
	]);
	assertEquals([list.completedCount, list.totalCount], [1, 5]);
	// The profile step points at the first missing piece — here the headline and story.
	assertEquals(list.primaryCta, {
		key: "profile",
		label: "Write your headline and story",
		href: list.steps[1].href,
		money: false,
	});
	assert(list.steps.every((s) => s.note !== null), "every person step says what it gets them");
	assert(list.steps[1].href.includes("maris"));
});

Deno.test("payout readiness offers the identity check first, the payout account once it has passed", () => {
	const before = personChecklist("freelancer", {
		...FACTS,
		progress: { ...PROGRESS, completedKeys: [...PROGRESS.completedKeys, "profile_copy"] },
	});
	assertEquals(before.primaryCta?.label, "Verify your identity");
	const after = personChecklist("freelancer", {
		...FACTS,
		identityVerified: true,
		progress: { ...PROGRESS, completedKeys: [...PROGRESS.completedKeys, "profile_copy"] },
	});
	assertEquals(after.primaryCta?.label, "Add a payout account");
});

Deno.test("a step whose fact could not be read is left out, never counted", () => {
	const list = personChecklist("freelancer", { ...FACTS, payoutReady: null, hasOffer: null });
	assertEquals(list.steps.map((s) => s.key), ["email", "profile", "hours"]);
});

Deno.test("a client's checklist: email, the profile basics, a first engagement — nothing of selling", () => {
	const list = personChecklist("client", { ...FACTS, hasEngagement: true });
	assertEquals(list.steps.map((s) => [s.key, s.done]), [["email", true], ["profile", false], [
		"first_project",
		true,
	]]);
	assertEquals(list.primaryCta?.label, "Write your headline and story");
});

Deno.test("a 13–17 account's checklist is its profile steps alone, hours left out as not applicable", () => {
	const list = personChecklist("restricted", {
		...FACTS,
		progress: { ...PROGRESS, notApplicableKeys: ["working_hours"] },
	});
	assertEquals(list.audience, "restricted");
	assertEquals(list.steps.map((s) => s.key), [
		"account",
		"email_verified",
		"skills",
		"avatar",
		"profile_copy",
	]);
	assert(
		list.steps.every((s) => !s.href.includes("verification") && !s.href.includes("catalogue")),
	);
});

Deno.test("everything done leaves no call to action", () => {
	const list = personChecklist("client", {
		...FACTS,
		hasEngagement: true,
		progress: {
			...PROGRESS,
			completedKeys: [
				"account",
				"email_verified",
				"skills",
				"avatar",
				"profile_copy",
				"working_hours",
			],
		},
	});
	assertEquals(list.completedCount, list.totalCount);
	assertEquals(list.primaryCta, null);
});

function detail(steps: SetupStep[], over: Partial<WorkspaceDetail> = {}): WorkspaceDetail {
	return {
		id: "t-1",
		kind: "team",
		name: "Northloop",
		handle: "northloop",
		status: "draft",
		setup: steps,
		joinRequests: [],
		spend: null,
		viewerCan: null,
		moneyTiles: [],
		projects: [],
		...over,
	} as unknown as WorkspaceDetail;
}

Deno.test("an entity's checklist is its console's steps; invite and publish link to the console", () => {
	const list = entityChecklist(detail([
		{
			id: "invite",
			label: "Invite a second member",
			note: "",
			done: true,
			href: "",
			actionable: true,
		},
		{
			id: "money",
			label: "Set the split",
			note: "",
			done: false,
			href: "/teams/northloop/payouts",
			actionable: false,
		},
		{
			id: "profile",
			label: "Complete the public profile",
			note: "",
			done: false,
			href: "/@northloop",
			actionable: true,
		},
		{ id: "publish", label: "Publish", note: "", done: false, href: "", actionable: true },
	]));
	assertEquals(list.audience, "team");
	assertEquals(list.steps.map((s) => [s.key, s.href]), [
		["invite", "/teams/northloop"],
		["money", "/teams/northloop/payouts"],
		["profile", "/@northloop"],
		["publish", "/teams/northloop"],
	]);
	// The split is not this viewer's to set: the first step they may act on carries the CTA.
	assertEquals(list.primaryCta, {
		key: "profile",
		label: "Edit profile",
		href: "/@northloop",
		money: false,
	});
});

Deno.test("the setup function's suggested action picks the one next step, not the list's order", () => {
	const list = personChecklist("freelancer", {
		...FACTS,
		identityVerified: true,
		progress: { ...PROGRESS, nextSuggestedAction: "add_payout" },
	});
	// The profile step is open and earlier in the list, but the function ranks the payout account first.
	assertEquals(list.primaryCta?.key, "payout");
	assertEquals(list.primaryCta?.label, "Add a payout account");
	assertEquals(
		list.primaryCta?.money,
		true,
		"adding the payout account starts a money flow (#225)",
	);
});

Deno.test("the identity check is the next step's tier 3, and a done suggestion falls back to order", () => {
	const identity = personChecklist("freelancer", {
		...FACTS,
		progress: { ...PROGRESS, nextSuggestedAction: "verify_identity" },
	});
	assertEquals([identity.primaryCta?.key, identity.primaryCta?.money], ["payout", false]);
	const stale = personChecklist("freelancer", {
		...FACTS,
		progress: { ...PROGRESS, nextSuggestedAction: "verify_email" },
	});
	assertEquals(
		stale.primaryCta?.key,
		"profile",
		"the email is confirmed, so the first open step leads",
	);
});

Deno.test("a business's Add money opens its wallet's top-up and is the money step", () => {
	const list = entityChecklist(detail([
		{
			id: "invite",
			label: "Invite a colleague",
			note: "Run it together",
			done: true,
			href: "",
			actionable: true,
		},
		{
			id: "fund",
			label: "Add money",
			note: "Fund your first project",
			done: false,
			href: "/wallet",
			actionable: true,
		},
	], { id: "b-1", kind: "business", handle: "acme", name: "Acme" }));
	const fund = list.steps.find((s) => s.key === "fund");
	assert(fund?.href.startsWith("/wallet?"), fund?.href);
	assert(fund?.href.includes("w=business%3Ab-1"), fund?.href);
	assertEquals(fund?.note, "Fund your first project");
	assertEquals([list.primaryCta?.key, list.primaryCta?.money], ["fund", true]);
});
// #endregion

// #region Header links + activity filters
Deno.test("the header's links: a person's profile and settings, an entity's console", () => {
	assertEquals(
		headerLinks({
			home: PERSONAL_HOME,
			identity: { handle: "maris" },
			walletParam: "personal",
			canTopUp: true,
		}),
		{
			profile: "/@maris",
			settings: "/settings",
			wallet: "/wallet?w=personal",
			topUp: "/wallet?do=top_up",
		},
	);
	const team = headerLinks({
		home: TEAM_HOME,
		identity: { handle: "northloop" },
		walletParam: "team:t-1",
		canTopUp: false,
	});
	assertEquals(team.profile, "/teams/northloop");
	assertEquals(team.settings, "/teams/northloop/settings");
	assertEquals(team.topUp, null, "no top-up where this viewer may not add money");
});

Deno.test("a 13–17 account's header links no wallet at all", () => {
	const minor = resolveHomeContext({ ...CONTEXT, restricted: true });
	const links = headerLinks({
		home: minor,
		identity: { handle: "maris" },
		walletParam: "personal",
		canTopUp: true,
	});
	assertEquals([links.wallet, links.topUp], [null, null]);
});

Deno.test("activity filters: money never for 13–17, team only for a team or business", () => {
	assertEquals(activityCategories(PERSONAL_HOME), ["all", "money", "work"]);
	assertEquals(activityCategories(TEAM_HOME), ["all", "money", "work", "team"]);
	assertEquals(activityCategories({ kind: "restricted" }), ["all", "work"]);
	assertEquals(activityCategoryFrom("money", { kind: "restricted" }), "all");
	assertEquals(activityCategoryFrom("team", PERSONAL_HOME), "all");
	assertEquals(activityCategoryFrom("bogus", TEAM_HOME), "all");
	assertEquals(activityCategoryFrom("team", TEAM_HOME), "team");
	assertEquals([...categorySources("work")], ["submissions"]);
	assertEquals([...categorySources("all")].sort(), ["ledger", "members", "submissions"]);
});

Deno.test("a membership event needs its instant; money lines stay with the ledger", () => {
	const entry = {
		id: "a-1",
		kind: "member",
		text: "Lee joined",
		actor: "Lee",
		actorAvatar: null,
		at: "2d ago",
		href: null,
	} as const;
	assertEquals(memberEvent(entry, "/teams/northloop"), null);
	const dated = memberEvent(
		{ ...entry, occurredAt: "2026-11-28T09:00:00.000Z" },
		"/teams/northloop",
	);
	assertEquals([dated?.kind, dated?.href, dated?.source], [
		"member_joined",
		"/teams/northloop/members",
		"members",
	]);
	assertEquals(
		memberEvent({ ...entry, kind: "money", occurredAt: "2026-11-28T09:00:00.000Z" }, "/teams/n"),
		null,
	);
});
// #endregion

// #region Projects of the principal
const TEAM_HOME: HomeContext = resolveHomeContext({
	...CONTEXT,
	contextType: "team",
	contextId: "t-1",
	handle: "northloop",
});
const PERSONAL_HOME: HomeContext = resolveHomeContext(CONTEXT);

Deno.test("a personal home leaves out what is filed under the viewer's own team or business", () => {
	const rows = [
		row({ id: "own", scopeType: "personal", scopeId: "u-1" }),
		row({ id: "client's", scopeType: "personal", scopeId: "u-9", viewerRole: "freelancer" }),
		row({ id: "team's", scopeType: "team", scopeId: "t-1" }),
		row({ id: "other business", scopeType: "business", scopeId: "b-7", viewerRole: "freelancer" }),
	];
	const kept = principalRows(rows, PERSONAL_HOME, {
		entityIds: new Set(["t-1"]),
		entityProjectIds: new Set(),
	});
	assertEquals(kept.map((r) => r.id), ["own", "client's", "other business"]);
});

Deno.test("an entity's home reads its own rows and the projects its console delivers", () => {
	const rows = [
		row({ id: "team's", scopeType: "team", scopeId: "t-1" }),
		row({ id: "delivered", scopeType: "personal", scopeId: "u-9" }),
		row({ id: "personal", scopeType: "personal", scopeId: "u-1" }),
	];
	const kept = principalRows(rows, TEAM_HOME, {
		entityIds: new Set(),
		entityProjectIds: new Set(["delivered"]),
	});
	assertEquals(kept.map((r) => r.id), ["team's", "delivered"]);
});

Deno.test("work in flight is live or paused — or a 13–17 account's own personal draft", () => {
	assert(isActiveRow({ status: "active" }));
	assert(isActiveRow({ status: "on_hold" }));
	assert(!isActiveRow({ status: "draft" }));
	assert(isActiveRow({ status: "draft", personal: true }));
	assert(!isActiveRow({ status: "completed" }));
});

Deno.test("active work shows four with their links, counts them all, and prefers the live roll-up", () => {
	const rows = [1, 2, 3, 4, 5].map((n) => row({ id: `p-${n}`, slug: `prj-${n}`, title: `P${n}` }));
	const rollups = new Map([["p-1", {
		completed: 2,
		total: 4,
		current: {
			title: "Design",
			status: "in_progress" as const,
			label: "In progress",
			blocked: false,
		},
	}]]);
	const active = activeProjects(rows, rollups, 4);
	assertEquals(active.items.length, 4);
	assertEquals(active.total, 5);
	assertEquals(active.items[0].stages?.current?.status, "in_progress");
	assertEquals(active.items[1].stages, { completed: 1, total: 3, current: null });
	assertEquals(active.items[0].links, {
		overview: "/projects/prj-1",
		board: "/projects/prj-1/board",
		timeline: "/projects/prj-1/timeline",
		discussion: "/projects/prj-1/discussion",
	});
});
// #endregion

// #region Schedule
Deno.test("upcoming keeps confirmed sittings and confirmed calls inside the window, soonest first", () => {
	const items = upcomingItems(
		page([
			event({ id: "later", start: NOW + 47 * 60 * MIN, end: NOW + 48 * 60 * MIN }),
			event({ id: "beyond", start: NOW + 49 * 60 * MIN, end: NOW + 50 * 60 * MIN }),
			event({ id: "tentative", status: "tentative" }),
			event({
				id: "call",
				kind: "booking",
				callId: "c-1",
				callStatus: "confirmed",
				status: "confirmed",
			}),
			event({ id: "proposed-call", kind: "booking", callId: "c-2", callStatus: "proposed" }),
			event({ id: "deadline", kind: "deadline" }),
			event({ id: "masked", masked: true }),
			event({ id: "ended", start: NOW - 120 * MIN, end: NOW - MIN }),
			event({ id: "under-way", start: NOW - 10 * MIN, end: NOW + 20 * MIN, capacity: 8 }),
		]),
		10,
		NOW,
		48,
	);
	assertEquals(items.items.map((i) => [i.id, i.kind]), [
		["under-way", "group_session"],
		["call", "discovery_call"],
		["later", "session"],
	]);
	assertEquals(items.items[0].isWithinJoinWindow, true);
	assertEquals(items.items[2].isWithinJoinWindow, false);
	assertEquals(items.items[0].timeZone, "Europe/London");
});

Deno.test("the join opens the lead minutes before the start", () => {
	const soon = upcomingItems(
		page([event({ start: NOW + 9 * MIN, end: NOW + 69 * MIN })]),
		10,
		NOW,
		48,
	);
	assertEquals(soon.items[0].isWithinJoinWindow, true);
	assertEquals(soon.items[0].joinOpensAt, new Date(NOW - MIN).toISOString());
});

Deno.test("an app room is carried as its path; a provider's link as it is; nothing else", () => {
	assertEquals(
		roomPath("https://app.projective.example/meet/rom-abc123?x=1"),
		"/meet/rom-abc123?x=1",
	);
	assertEquals(roomPath("/meet/rom-abc123"), "/meet/rom-abc123");
	assertEquals(roomPath("https://zoom.us/j/123"), "https://zoom.us/j/123");
	assertEquals(roomPath("/somewhere/else"), null);
	assertEquals(roomPath(null), null);
});
// #endregion

// #region Header
function overview(over: Partial<WalletOverview>): WalletOverview {
	const money = {
		minor: 12345,
		currency: "GBP",
		display: "£123.45",
		origin: null,
		estimated: false,
		asOf: null,
		stale: false,
		excluded: [],
	};
	return {
		available: money,
		locked: { ...money, minor: 5000, display: "£50.00" },
		pending: { ...money, minor: 2000, display: "£20.00" },
		quickActions: ["top_up", "withdraw"],
		unavailable: [],
		standing: null,
		...over,
	} as unknown as WalletOverview;
}

Deno.test("the header's balance carries cents and the server's figure; top-up only when offered and open", () => {
	assertEquals(walletSummary(overview({}), "/wallet?w=personal"), {
		availableCents: 12345,
		currency: "GBP",
		availableDisplay: "£123.45",
		estimated: false,
		canTopUp: true,
		href: "/wallet?w=personal",
	});
	assertEquals(walletSummary(overview({ quickActions: ["withdraw"] }), "/wallet").canTopUp, false);
	assertEquals(
		walletSummary(
			overview({ unavailable: [{ action: "top_up", reason: "Payments are off." }] }),
			"/wallet",
		).canTopUp,
		false,
	);
});

Deno.test("Create is the shell's menu: a freelancer gets every create flow it may use", () => {
	assertEquals(homeCreateActions(CONTEXT).map((a) => a.key), [
		"project",
		"team",
		"business",
		"service",
		"product",
	]);
});

Deno.test("Create for a business context offers no seller flows; a 13–17 account keeps only Project", () => {
	const business = homeCreateActions({ ...CONTEXT, contextType: "business", isFreelancer: false });
	assert(!business.some((a) => a.key === "service" || a.key === "product" || a.key === "team"));
	assertEquals(homeCreateActions({ ...CONTEXT, restricted: true }).map((a) => a.key), ["project"]);
});

Deno.test("Home's switcher lists exactly the kinds the account popover lists", () => {
	const summary = (kind: "team" | "business", id: string) =>
		({
			id,
			kind,
			name: id,
			handle: id,
			avatar: "",
			status: "active",
			isActing: false,
		}) as unknown as WorkspaceSummary;
	const kinds = (context: UserContext) =>
		switcherEntries({
			context,
			person: { name: "Maris", handle: "maris", avatarUrl: null },
			teams: [summary("team", "t-1")],
			businesses: [summary("business", "b-1")],
			enterprises: [],
		}).map((e) => e.kind);
	assertEquals(kinds(CONTEXT), ["personal", "team", "business"]);
	assertEquals(kinds({ ...CONTEXT, isOperator: true }), ["personal", "business"]);
	assertEquals(kinds({ ...CONTEXT, isFreelancer: false }), ["personal", "business"]);
	assertEquals(kinds({ ...CONTEXT, restricted: true }), ["personal"]);
});

Deno.test("a crest is the stamp's glyph and claim; none draws nothing", () => {
	assertEquals(badgeOf("vault_verified"), { badge: "shield-check", label: "Payout verified" });
	assertEquals(badgeOf("none"), { badge: "none", label: null });
	assertEquals(badgeOf(null), { badge: "none", label: null });
});
// #endregion

// #region Console attention + activity
Deno.test("an entity's join and spend requests become attention items, spend only for a decider", () => {
	const request = {
		id: "sr-1",
		memberId: "m-1",
		handle: "ana",
		name: "Ana",
		avatar: "",
		amount: { minor: 9000, currency: "GBP", display: "£90.00", origin: null },
		reason: "Stock photos",
		state: "pending",
		raisedAt: "2026-11-29T09:00:00.000Z",
		approvers: [],
	};
	const base = detail([], {
		kind: "business",
		handle: "acme",
		name: "Acme",
		joinRequests: [{
			id: "jr-1",
			handle: "lee",
			name: "Lee",
			avatar: "",
			roleId: "r",
			message: null,
			sentAt: "2026-11-28T09:00:00.000Z",
			viaLink: true,
		}],
		spend: {
			approvals: { pending: [request], decided: [] },
		} as unknown as WorkspaceDetail["spend"],
	});
	const blind = workspaceAttention({
		...base,
		viewerCan: { decide: false } as WorkspaceDetail["viewerCan"],
	});
	assertEquals(blind.map((i) => i.kind), ["join_request"]);
	const decider = workspaceAttention({
		...base,
		viewerCan: { decide: true } as WorkspaceDetail["viewerCan"],
	});
	assertEquals(decider.map((i) => [i.kind, i.href]), [
		["join_request", "/businesses/acme/members"],
		["spend_approval", "/businesses/acme/spend"],
	]);
	assertEquals(decider[1].amount?.cents, 9000);
});

Deno.test("a ledger line becomes a signed money event in its family", () => {
	const line = {
		id: "7a010c3d-0a24-4910-a512-71b47c30fc63",
		direction: "credit",
		kind: "escrow_release",
		title: "Stage 2 released",
		counterparty: "Helia Studio",
		amount: { minor: 40000, currency: "GBP", display: "£400.00", origin: null },
		href: "/wallet/transactions",
		at: "2026-11-29T10:00:00.000Z",
	} as unknown as LedgerLine;
	const out = ledgerEvent(line);
	assertEquals([out.kind, out.amount?.direction, out.amount?.cents, out.id], [
		"escrow_released",
		"in",
		40000,
		"ledger:7a010c3d-0a24-4910-a512-71b47c30fc63",
	]);
	assertEquals(
		ledgerEvent({ ...line, kind: "escrow_hold", direction: "debit" }).kind,
		"escrow_held",
	);
});
// #endregion

// #region The contract
Deno.test("a minimal overview view model satisfies the SSOT schema", () => {
	const home = PERSONAL_HOME;
	const parsed = HomeViewModelSchema.safeParse({
		tab: "overview",
		context: home,
		generatedAt: new Date(NOW).toISOString(),
		viewer: { locale: "en-GB", timeZone: "Europe/London" },
		header: {
			identity: {
				displayName: "Maris",
				handle: "maris",
				avatarUrl: null,
				profileCompletenessPct: 60,
				verificationBadge: "none",
				verificationLabel: null,
				availabilityStatus: null,
				availabilityLabel: null,
				standingRung: { level: 2, label: "Established" },
				clientTrustScore: null,
			},
			links: headerLinks({
				home,
				identity: { handle: "maris" },
				walletParam: "personal",
				canTopUp: true,
			}),
			switcher: { ok: false, message: "Teams couldn't be read just now." },
			wallet: { ok: true, data: walletSummary(overview({}), "/wallet?w=personal") },
			createActions: homeCreateActions(CONTEXT),
		},
		overview: {
			checklist: { ok: true, data: personChecklist("freelancer", FACTS) },
			attention: {
				items: [],
				unavailable: [],
				notifications: { ok: true, data: { unread: 2, unseen: 1, href: "/notifications" } },
			},
			activeWork: {
				projects: { ok: true, data: activeProjects([row({})], null) },
				allowance: null,
			},
			upcoming: { ok: true, data: upcomingItems(page([event({})]), 10, NOW, 48) },
			basket: null,
		},
	});
	assert(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues.slice(0, 3)));
});
// #endregion

// #region The Overview's grid (Decision #676)
Deno.test("the seller's pulse: escrow held, clearing, available and held workload, in cents", () => {
	const pulse = homePulse({
		home: { kind: "personal", persona: "freelancer" },
		overview: overview({}),
		workload: { current: 3.5, cap: 10 } as unknown as WorkloadCapacity,
		detail: null,
		activeEngagements: null,
	});
	assertEquals(pulse, {
		side: "seller",
		currency: "GBP",
		inEscrowCents: 5000,
		clearing7dCents: 2000,
		availableCents: 12345,
		workload: { currentWi: 3.5, maxWi: 10 },
	});
	const unread = homePulse({
		home: { kind: "personal", persona: "freelancer" },
		overview: overview({}),
		workload: null,
		detail: null,
		activeEngagements: null,
	});
	assertEquals(unread.side === "seller" ? unread.workload : "buyer", null, "no read, no figure");
});

Deno.test("a buyer's pulse is the buyer analytics' figures, engagements passed through", () => {
	const pulse = homePulse({
		home: { kind: "personal", persona: "client" },
		overview: overview({}),
		workload: null,
		detail: null,
		activeEngagements: 2,
	});
	assertEquals(pulse.side, "buyer");
	if (pulse.side !== "buyer") return;
	assertEquals(pulse.currency, "GBP");
	assertEquals(pulse.activeEngagements, 2);
	assertEquals(pulse.awaitingApprovalCents, null, "only a business has spend awaiting approval");
});

function sent(over: Partial<SentApplication>): SentApplication {
	return {
		id: "a-1",
		status: "pending",
		applicantType: "individual",
		teamId: null,
		teamName: null,
		canWithdraw: true,
		projectSlug: "prj-aaaaaaaaaa",
		projectTitle: "Helia rebrand",
		stageSlug: null,
		stageName: null,
		roleTitle: null,
		createdAt: "2026-11-20T10:00:00.000Z",
		...over,
	} as SentApplication;
}

Deno.test("proposals in flight: pending only, newest first, three listed, every pending counted", () => {
	const view = proposalsView([
		sent({ id: "a-1", createdAt: "2026-11-20T10:00:00.000Z", stageName: "Discovery" }),
		sent({ id: "a-2", createdAt: "2026-11-28T10:00:00.000Z", roleTitle: "Motion designer" }),
		sent({ id: "a-3", status: "accepted", createdAt: "2026-11-29T10:00:00.000Z" }),
		sent({ id: "a-4", createdAt: "2026-11-25T10:00:00.000Z", teamName: "Loom Studio" }),
		sent({ id: "a-5", createdAt: "2026-11-10T10:00:00.000Z", projectSlug: "prj-bbbbbbbbbb" }),
	]);
	assertEquals(view.pending, 4);
	assertEquals(view.items.map((i) => i.id), ["a-2", "a-4", "a-1"]);
	assertEquals(view.items.map((i) => i.detail), ["Motion designer", null, "Discovery"]);
	assertEquals(view.items[1].teamName, "Loom Studio");
	assertEquals(view.items[0].href, "/projects/prj-aaaaaaaaaa");
});

function listing(over: Record<string, unknown>): ListingSummary {
	return {
		id: "lst-1",
		kind: "service",
		title: "Brand sprint",
		status: "draft",
		updatedAt: "2026-11-27T10:00:00.000Z",
		...over,
	} as unknown as ListingSummary;
}

Deno.test("drafts: owned project drafts and draft listings, newest first, three at most", () => {
	const drafts = draftsOf(
		[
			row({
				id: "p-1",
				status: "draft",
				title: "Owned brief",
				updatedAt: "2026-11-28T10:00:00.000Z",
			}),
			row({ id: "p-2", status: "draft", viewerRole: "freelancer" as never }),
			row({ id: "p-3", status: "active" }),
		],
		[
			listing({ id: "lst-1", updatedAt: "2026-11-29T10:00:00.000Z" }),
			listing({
				id: "lst-2",
				kind: "product",
				title: "Icon set",
				updatedAt: "2026-11-26T10:00:00.000Z",
			}),
			listing({ id: "lst-3", status: "active" }),
			listing({ id: "lst-4", updatedAt: "2026-11-01T10:00:00.000Z" }),
		],
	);
	assertEquals(drafts.map((d) => [d.id, d.kind]), [
		["listing:lst-1", "service"],
		["project:p-1", "project"],
		["listing:lst-2", "product"],
	]);
	assertEquals(drafts[1].href, "/projects/prj-aaaaaaaaaa/details");
	assert(drafts[0].href.endsWith("/lst-1"), drafts[0].href);
	assertEquals(draftsOf(null, null), [], "no reads, no drafts");
});

function brief(over: Record<string, unknown>): ProjectItem {
	return {
		id: "prj-cccccccccc",
		type: "projects",
		title: "Packaging refresh",
		org: "Northwind",
		classification: "one-off",
		budgetMinor: 240000,
		currency: "gbp",
		budget: "£2,400",
		owner: { handle: "northwind" },
		...over,
	} as unknown as ProjectItem;
}

Deno.test("a matched brief carries its budget as a structured amount, its type in words, its link", () => {
	const [first, second] = briefsOf([
		brief({}),
		brief({ id: "prj-dddddddddd", classification: "pipeline", budgetMinor: undefined }),
	]);
	assertEquals(first.budget, {
		cents: 240000,
		currency: "GBP",
		display: "£2,400",
		estimated: false,
	});
	assertEquals(first.classification, "One-off");
	assertEquals(first.client, "Northwind");
	assertEquals(first.href, "/view/prj-cccccccccc?type=projects");
	assertEquals(second.classification, "Pipeline");
	assertEquals(second.budget, null, "no budget, no figure");
});

Deno.test("a brief the principal already works on or has applied to is no lead, and the list stops at three", () => {
	const items = [
		"prj-aaaaaaaaaa",
		"prj-bbbbbbbbbb",
		"prj-cccccccccc",
		"prj-dddddddddd",
		"prj-eeeeeeeeee",
	]
		.map((id) => brief({ id }));
	const taken = new Set(["prj-aaaaaaaaaa", "prj-cccccccccc"]);
	assertEquals(briefsOf(items, taken).map((b) => b.id), [
		"prj-bbbbbbbbbb",
		"prj-dddddddddd",
		"prj-eeeeeeeeee",
	]);
	assertEquals(briefsOf(items).length, 3, "nothing taken, the first three");
});

function team(over: Record<string, unknown>): WorkspaceSummary {
	return {
		id: "t-1",
		kind: "team",
		name: "Loom Studio",
		handle: "loom",
		avatar: "",
		status: "active",
		role: "member",
		isOwner: false,
		memberCount: 4,
		activeProjects: 1,
		faces: [],
		...over,
	} as unknown as WorkspaceSummary;
}

Deno.test("teams: owned first, then the busiest; archived teams and businesses left out", () => {
	const faces = Array.from({ length: 7 }, (_, i) => ({ name: `M${i}`, avatar: "" }));
	const view = teamsOf(
		[
			team({ id: "t-1", name: "Busy", activeProjects: 5 }),
			team({ id: "t-2", name: "Mine", isOwner: true, role: "owner", activeProjects: 0, faces }),
			team({ id: "t-3", name: "Old", status: "archived", activeProjects: 9 }),
			team({ id: "b-1", kind: "business", name: "Acme" }),
			team({ id: "t-4", name: "Draft", status: "draft", activeProjects: 1 }),
			team({ id: "t-5", name: "Quiet", activeProjects: 0 }),
		],
		"/teams/new",
	);
	assertEquals(view.items.map((t) => t.name), ["Mine", "Busy", "Draft"]);
	assertEquals(view.total, 4, "every live or draft team is counted");
	assertEquals(view.items[0].roleLabel, "Owner");
	assertEquals(view.items[0].faces.length, 5, "a sample of five faces");
	assertEquals(view.items[0].avatarUrl, null, "an empty mark falls back to the initial");
	assertEquals(view.items[2].draft, true);
	assertEquals(view.items[1].href, workspaceHref("team", "loom"));
	assertEquals(view.createHref, "/teams/new");
});

Deno.test("commission: the wallet's rung read as rates, the ladder in level order, the fee beside it", () => {
	const commission = commissionOf({
		level: 2,
		label: "Established",
		commissionBp: 800,
		nextCommissionBp: 750,
		next: { level: 3, label: "Trusted" },
		scoreToNext: 14.2,
		stagesToNext: 3,
		platformFeeBp: 500,
		ladder: [
			{ level: 3, label: "Trusted", commissionBp: 750 },
			{ level: 1, label: "New", commissionBp: 800 },
			{ level: 5, label: "Elite", commissionBp: 650 },
			{ level: 2, label: "Established", commissionBp: 800 },
			{ level: 4, label: "Expert", commissionBp: 700 },
		],
	} as unknown as NonNullable<WalletOverview["standing"]>);
	assertEquals(commission?.currentBp, 800);
	assertEquals(commission?.nextBp, 750);
	assertEquals(commission?.nextLabel, "Trusted");
	assertEquals(commission?.ladder.map((r) => r.commissionBp), [800, 800, 750, 700, 650]);
	assertEquals(commission?.platformFeeBp, 500, "the flat project fee, which never tapers");
});
// #endregion
