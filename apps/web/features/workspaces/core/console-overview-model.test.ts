import { assertEquals } from "@std/assert";
import {
	businessReadinessOf,
	presetCapabilities,
	type WorkspaceCapability,
	type WorkspaceDetail,
	WorkspaceDetailSchema,
	type WorkspaceKind,
} from "@projective/types/workspace";
import type { HomeDiscovery } from "@projective/types/home";
import {
	consoleReadiness,
	heroFacts,
	heroMenuRows,
	rosterPanel,
	shareLabel,
	SPEND_LIMIT,
	spendPanel,
	walletPanel,
} from "./console-overview-model.ts";
import { readinessDoc } from "./readiness.testing.ts";

/** The console Overview's own rules (Decision #713): readiness, hero facts and the entity panels. */

// #region Fixtures
const money = (minor: number, currency = "USD") => ({
	minor,
	currency,
	display: `${currency} ${minor}`,
	origin: null,
});

const member = (id: string, over: Record<string, unknown> = {}) => ({
	id,
	handle: id,
	name: id.toUpperCase(),
	avatar: "",
	email: null,
	roleId: "r-member",
	rolePreset: "member" as const,
	state: "active" as const,
	overrides: { granted: [], revoked: [] },
	joinedAt: "2026-09-01T00:00:00Z",
	title: null,
	workload: 0,
	availability: "available" as const,
	...over,
});

function detailOf(
	kind: WorkspaceKind,
	caps: readonly WorkspaceCapability[],
	over: Record<string, unknown> = {},
): WorkspaceDetail {
	return WorkspaceDetailSchema.parse({
		id: `${kind}-1`,
		kind,
		name: "Northloop",
		handle: "northloop",
		avatar: "",
		banner: "",
		tagline: "",
		status: "active",
		verification: "verified",
		verificationPrompt: null,
		createdAt: "2026-09-01T00:00:00Z",
		viewerRoleId: "r",
		viewerMemberId: "m-1",
		viewerCapabilities: [...caps],
		isActing: false,
		members: [member("m-1")],
		roles: [{
			id: "r-member",
			name: "Member",
			summary: "",
			preset: "member",
			basePreset: "member",
			capabilities: [],
			memberCount: 1,
		}],
		invites: [],
		payout: null,
		spend: null,
		finance: {
			available: money(0),
			locked: money(0),
			pending: money(0),
			walletHref: `/wallet?w=${kind}:${kind}-1`,
		},
		projects: [],
		activity: [],
		setup: [],
		...over,
	});
}

const discovery: HomeDiscovery = {
	subjectType: "team",
	handle: "northloop",
	score: null,
	note: "Your score is being worked out.",
} as unknown as HomeDiscovery;
// #endregion

// #region Readiness
Deno.test("readiness: a team, draft or live, is judged on its Discovery Score (ruling A)", () => {
	for (const status of ["active", "draft"] as const) {
		const ws = detailOf("team", presetCapabilities("owner", "team"), { status });
		assertEquals(consoleReadiness({ detail: ws, discovery }).kind, "discovery");
	}
	// A member the score door refused (no edit_profile) sees no pill, never the old checklist.
	const member = detailOf("team", presetCapabilities("member", "team"), { status: "draft" });
	assertEquals(consoleReadiness({ detail: member, discovery: null }).kind, "none");
});

Deno.test("readiness: a business shows its Readiness Score until every step is done", () => {
	const owner = presetCapabilities("owner", "business");
	const open = detailOf("business", owner, {
		readiness: businessReadinessOf(readinessDoc(["profile", "kyb"])),
	});
	const got = consoleReadiness({ detail: open, discovery: null });
	assertEquals(got.kind, "readiness");
	if (got.kind === "readiness") {
		assertEquals(got.model.figure, "55 / 100");
		assertEquals(got.model.phase, "Team");
		assertEquals(got.model.next?.key, "invite_colleague");
	}
	const all = readinessDoc(
		["profile", "kyb", "invite_colleague", "fund_wallet", "publish"],
		["spend_rules"],
	);
	const done = detailOf("business", owner, { readiness: businessReadinessOf(all) });
	assertEquals(consoleReadiness({ detail: done, discovery: null }).kind, "none");
	assertEquals(
		consoleReadiness({ detail: detailOf("business", owner), discovery: null }).kind,
		"none",
	);
});
// #endregion

// #region Hero
Deno.test("hero: the handle, the lifecycle only when not live, and the rung for every member", () => {
	const live = detailOf("team", [], { standing: "Silver" });
	assertEquals(heroFacts(live, null), {
		handle: "@northloop",
		lifecycle: null,
		standing: "Silver standing",
		acting: false,
	});
	// The profile read's rung wins over the detail's.
	assertEquals(heroFacts(live, "Gold").standing, "Gold standing");
	assertEquals(heroFacts(detailOf("team", [], { status: "draft" }), null).lifecycle, "Draft");
	assertEquals(heroFacts(detailOf("team", [], { status: "archived" }), null).lifecycle, "Archived");
	assertEquals(heroFacts(detailOf("team", [], { isActing: true }), null).acting, true);
});
// #endregion

// #region Roster & split
Deno.test("roster: shares read as percentages, whole numbers bare", () => {
	assertEquals(shareLabel(4000), "40%");
	assertEquals(shareLabel(3333), "33.33%");
	assertEquals(shareLabel(1250), "12.5%");
});

Deno.test("roster: a business has none; a team lists its active members, the largest stake first", () => {
	assertEquals(rosterPanel(detailOf("business", [])), null);
	const base = detailOf("team", presetCapabilities("owner", "team"), {
		members: [
			member("m-1"),
			member("m-2", { title: "Lead designer" }),
			member("m-3", { state: "left" }),
		],
	});
	const ws = {
		...base,
		payout: { stakes: [{ memberId: "m-1", shareBp: 4000 }, { memberId: "m-2", shareBp: 6000 }] },
	} as unknown as WorkspaceDetail;
	const panel = rosterPanel(ws)!;
	assertEquals(panel.rows.map((r) => [r.key, r.role, r.share]), [
		["m-2", "Lead designer", "60%"],
		["m-1", "Member", "40%"],
	]);
	assertEquals(panel.splitHref, "/teams/northloop/payouts");
	assertEquals(panel.href, "/teams/northloop/members");
});

Deno.test("roster: without the payout block the viewer sees who, never their shares", () => {
	const panel = rosterPanel(detailOf("team", []))!;
	assertEquals(panel.rows.map((r) => r.share), [null]);
	assertEquals(panel.splitHref, null);
});

Deno.test("roster: past six members the rest are counted, not listed", () => {
	const members = Array.from({ length: 9 }, (_, i) => member(`m-${i}`));
	const panel = rosterPanel(detailOf("team", [], { members }))!;
	assertEquals(panel.rows.length, 6);
	assertEquals(panel.more, 3);
});
// #endregion

// #region Wallet and spend
const tile = (currency: string) => ({
	currency,
	available: money(500, currency),
	pending: money(0, currency),
	committed: money(200, currency),
	awaitingApproval: money(50, currency),
	spent30d: money(900, currency),
});

Deno.test("wallet: a business's four figures in its first currency, for Finance viewers only", () => {
	const owner = detailOf("business", presetCapabilities("owner", "business"), {
		moneyTiles: [tile("GBP"), tile("EUR")],
	});
	const panel = walletPanel(owner)!;
	assertEquals(panel.currency, "GBP");
	assertEquals(panel.figures.map((f) => [f.label, f.money.minor]), [
		["Available", 500],
		["In escrow", 200],
		["Awaiting approval", 50],
		["Spent, last 30 days", 900],
	]);
	assertEquals(panel.otherCurrencies, ["EUR"]);
	assertEquals(walletPanel(detailOf("business", ["withdraw_funds"])), null);
	assertEquals(walletPanel(detailOf("team", presetCapabilities("owner", "team"))), null);
});

Deno.test("spend: the latest money movements, newest first, and the requests waiting", () => {
	const activity = Array.from({ length: 7 }, (_, i) => ({
		id: `a-${i}`,
		kind: i === 3 ? "member" : "money",
		text: `Moved ${i}`,
		actor: null,
		actorAvatar: null,
		at: `2026-11-0${i + 1}T00:00:00Z`,
	}));
	const ws = detailOf("business", presetCapabilities("owner", "business"), { activity });
	const panel = spendPanel(ws)!;
	assertEquals(panel.rows.length, SPEND_LIMIT);
	assertEquals(panel.rows[0].key, "a-6");
	assertEquals(panel.rows.some((r) => r.key === "a-3"), false);
	assertEquals(panel.pending, 0);
	assertEquals(panel.href, "/businesses/northloop/finance");
	assertEquals(spendPanel(detailOf("business", ["withdraw_funds"])), null);
	assertEquals(spendPanel(detailOf("team", presetCapabilities("owner", "team"))), null);
});
// #endregion

Deno.test("hero kebab: public page, then Profile, then settings — each only where it may be opened (#718)", () => {
	const all = heroMenuRows({
		kind: "team",
		handle: "northloop",
		publicPage: true,
		profileHref: "/teams/northloop/profile",
		settingsHref: "/teams/northloop/settings",
	});
	assertEquals(all.map((r) => r.key), ["public", "profile", "settings"]);
	assertEquals(all[0].href, "/@northloop");
	assertEquals(all[2].label, "Team settings");
	const member = heroMenuRows({
		kind: "business",
		handle: "atlaslabs",
		publicPage: false,
		profileHref: null,
		settingsHref: null,
	});
	assertEquals(member, [], "a draft's plain member has no kebab");
});
