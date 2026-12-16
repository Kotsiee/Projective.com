/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import { resolveUserContext } from "@projective/types/auth";
import { HomeViewModelSchema } from "@projective/types/home";
import { loadHomeData } from "./home-ssr.ts";
import { test } from "@projective/testing";

/**
 * loadHomeData across the four homes (Decision #633) — personal, team, business and a 13–17 account —
 * on the fixture road (no database in a unit test, so every live read answers its own sentence): which
 * context each request resolves to, what a restricted home strips (wallet, basket, analytics), and that
 * every page it does answer is the SSOT shape.
 */

// #region Requests
type Active = Record<string, unknown>;

/** A request as the `(dashboard)` guard hands it on: the session's context, no token (fixture road). */
function request(active: Active, path = "/home") {
	const url = new URL(`https://app.example.test${path}`);
	const userContext = resolveUserContext({
		sub: "u-1",
		app_metadata: { active_context: { onboarded: true, ...active } },
		user_metadata: { username: "maris" },
	});
	return { req: new Request(url), url, state: { userContext } };
}

const PERSONAL: Active = { type: "personal", isFreelancer: true, isClient: true, handle: "maris" };
const TEAM: Active = {
	type: "team",
	id: "t-1",
	role: "member",
	isFreelancer: true,
	handle: "northloop",
	belongsToTeam: true,
};
const BUSINESS: Active = {
	type: "business",
	id: "b-1",
	role: "admin",
	isClient: true,
	handle: "acme",
	belongsToBusiness: true,
};
const MINOR: Active = {
	type: "personal",
	isFreelancer: false,
	isClient: true,
	handle: "theo",
	isRestricted: true,
};
// #endregion

// #region Context switching
test("each context resolves its own home: personal, team, business, restricted", async () => {
	for (
		const [active, kind, persona] of [
			[PERSONAL, "personal", "freelancer"],
			[TEAM, "team", "freelancer"],
			[BUSINESS, "business", "client"],
			[MINOR, "restricted", "client"],
		] as const
	) {
		const result = await loadHomeData(request(active), "overview");
		assert("home" in result, `${kind} answered a page`);
		assertEquals([result.home.context.kind, result.home.context.persona], [kind, persona]);
		const parsed = HomeViewModelSchema.safeParse(result.home);
		assert(
			parsed.success,
			`${kind}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues.slice(0, 3))}`,
		);
	}
});

test("an adult's home reads a wallet and a basket; a team or business acts as itself", async () => {
	for (const active of [PERSONAL, TEAM, BUSINESS]) {
		const result = await loadHomeData(request(active), "overview");
		assert("home" in result && result.home.tab === "overview");
		assert(
			result.home.header.wallet !== null,
			"the wallet is read (answered or failed in its own place)",
		);
		assert(result.home.overview.basket !== null, "the basket is read");
		assert(result.home.header.links.wallet !== null);
	}
	const team = await loadHomeData(request(TEAM), "overview");
	assert("home" in team);
	assertEquals(team.home.context.principal, { type: "team", id: "t-1", handle: "northloop" });
	assertEquals(team.home.header.links.profile, "/teams/northloop");
});

test("a 13–17 account's home strips the wallet, the basket and every money link", async () => {
	const result = await loadHomeData(request(MINOR), "overview");
	assert("home" in result && result.home.tab === "overview");
	assertEquals(result.home.header.wallet, null);
	assertEquals(result.home.overview.basket, null);
	assertEquals(result.home.overview.activeWork.allowance, null);
	assertEquals([result.home.header.links.wallet, result.home.header.links.topUp], [null, null]);
	assertEquals(
		result.home.header.createActions.map((a) => a.key),
		["project"],
		"private projects only",
	);
	assert(result.home.header.switcher.ok && result.home.header.switcher.data.length === 1);
});

test("a 13–17 account asking for analytics is sent home; its activity has no money filter", async () => {
	assertEquals(await loadHomeData(request(MINOR, "/home/analytics"), "analytics"), {
		redirect: "/home",
	});
	const activity = await loadHomeData(request(MINOR, "/home/activity?category=money"), "activity");
	assert("home" in activity && activity.home.tab === "activity");
	if (activity.home.activity.ok) {
		assertEquals(activity.home.activity.data.category, "all", "the money filter is not offered");
		assertEquals(activity.home.activity.data.categories, ["all", "work"]);
	}
});

test("analytics answers for every adult home, seller-side or buyer-side by the context", async () => {
	for (const active of [PERSONAL, TEAM, BUSINESS]) {
		const result = await loadHomeData(request(active, "/home/analytics"), "analytics");
		assert("home" in result && result.home.tab === "analytics");
		assert(HomeViewModelSchema.safeParse(result.home).success);
	}
});

test("?range= picks the chart's window; an unknown range reads as 30d and is never redirected", async () => {
	const cases = [["?range=7d", "7d"], ["?range=12m", "12m"], ["?range=all", "30d"], [
		"",
		"30d",
	]] as const;
	for (const [query, range] of cases) {
		for (const active of [PERSONAL, BUSINESS]) {
			const result = await loadHomeData(request(active, `/home/analytics${query}`), "analytics");
			assert(
				"home" in result && result.home.tab === "analytics",
				`${query || "no range"} answered`,
			);
			assert(HomeViewModelSchema.safeParse(result.home).success);
			const analytics = result.home.analytics;
			if (analytics.ok && analytics.data.flow?.ok) {
				assertEquals(analytics.data.flow.data.range, range);
			}
		}
	}
});
// #endregion
