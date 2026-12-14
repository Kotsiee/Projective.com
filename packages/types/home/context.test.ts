import { assertEquals } from "@std/assert";
import {
	HOME_TAB_PATH,
	type HomeContextFacts,
	homeTabRedirect,
	isBuyerHome,
	isSellerHome,
	resolveHomeContext,
} from "./context.ts";
import { test } from "@projective/testing";

/**
 * Whose home it is — derived from the session alone, with a 13–17 account's narrowed home winning
 * over every context its token names (Decision #192).
 */

const PERSON: HomeContextFacts = {
	contextType: "personal",
	contextId: "u-1",
	userId: "u-1",
	handle: "maris",
	isFreelancer: false,
	restricted: false,
};

// #region Resolution
test("a person without the freelancer suite reads a personal client home", () => {
	assertEquals(resolveHomeContext(PERSON), {
		kind: "personal",
		persona: "client",
		principal: { type: "personal", id: "u-1", handle: "maris" },
	});
});

test("a person with the freelancer suite reads a personal freelancer home", () => {
	const home = resolveHomeContext({ ...PERSON, isFreelancer: true });
	assertEquals([home.kind, home.persona], ["personal", "freelancer"]);
	assertEquals(isSellerHome(home), true);
	assertEquals(isBuyerHome(home), false);
});

test("acting as a team reads the team's seller home, keyed by the team", () => {
	const home = resolveHomeContext({
		...PERSON,
		contextType: "team",
		contextId: "t-9",
		handle: "north",
	});
	assertEquals(home, {
		kind: "team",
		persona: "freelancer",
		principal: { type: "team", id: "t-9", handle: "north" },
	});
});

test("a business and an enterprise both read a buyer home, the principal keeping its type", () => {
	for (const type of ["business", "enterprise"] as const) {
		const home = resolveHomeContext({
			...PERSON,
			contextType: type,
			contextId: "e-2",
			isFreelancer: true,
		});
		assertEquals(
			[home.kind, home.persona, home.principal.type],
			["business", "client", type],
			type,
		);
	}
});

test("restriction wins over every context and capability", () => {
	for (const type of ["personal", "team", "business", "enterprise"] as const) {
		const home = resolveHomeContext({
			...PERSON,
			contextType: type,
			isFreelancer: true,
			restricted: true,
		});
		assertEquals(home.kind, "restricted", type);
		assertEquals(isSellerHome(home), false, type);
		assertEquals(isBuyerHome(home), false, type);
	}
});

test("a personal principal is the user even when the context id is missing", () => {
	assertEquals(resolveHomeContext({ ...PERSON, contextId: "" }).principal.id, "u-1");
});
// #endregion

// #region Tabs
test("only a restricted account is sent away, and only from analytics, to /home", () => {
	assertEquals(homeTabRedirect("restricted", "analytics"), "/home");
	assertEquals(homeTabRedirect("restricted", "overview"), null);
	assertEquals(homeTabRedirect("restricted", "activity"), null);
	for (const kind of ["personal", "team", "business"] as const) {
		for (const tab of ["overview", "analytics", "activity"] as const) {
			assertEquals(homeTabRedirect(kind, tab), null, `${kind} ${tab}`);
		}
	}
});

test("each tab has its own address under /home", () => {
	assertEquals(HOME_TAB_PATH, {
		overview: "/home",
		analytics: "/home/analytics",
		activity: "/home/activity",
	});
});
// #endregion
