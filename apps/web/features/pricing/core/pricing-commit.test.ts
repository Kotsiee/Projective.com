import { assertEquals, assertStrictEquals } from "@std/assert";
import type { PricingCurrent, PricingPlan } from "@projective/types/finance";
import {
	COMMIT_COPY,
	planCommit,
	type PricingBuyer,
	pricingBuyer,
	pricingNotice,
	signInHref,
} from "./pricing-commit.ts";
import { test } from "@projective/testing";

/**
 * `/pricing`'s commits (SBP S4; Decision #618): each column offers only what the checkout and portal
 * doors would let the viewer do, and the page says what Stripe's return or a failed renewal means.
 */

// #region Fixture
function plan(code: string, monthly: number | null, annual?: number): PricingPlan {
	return {
		code,
		label: code === "team_pro" ? "Pro Team" : code,
		tier: monthly ? "pro" : "free",
		prices: {
			...(monthly === null ? {} : { monthly: { minor: monthly, currency: "GBP" } }),
			...(annual === undefined ? {} : { annual: { minor: annual, currency: "GBP" } }),
		},
		customPriced: false,
		highlights: [],
		levers: [],
		stats: [],
		perks: [],
	};
}

const TEAM_PRO = plan("team_pro", 2900, 29000);
const AGENCY = plan("team_agency", 9900);
const TEAM_FREE = plan("team_free", 0);

function held(over: Partial<PricingCurrent> = {}): PricingCurrent {
	return {
		audience: "team",
		plane: "team",
		planCode: "team_free",
		state: null,
		renewsAt: null,
		cancelAtPeriodEnd: false,
		canManage: true,
		...over,
	};
}

const TEAM = { type: "team", id: "00000000-0000-4000-8000-000000000001" } as const;

function buyer(current: PricingCurrent | null, over: Partial<PricingBuyer> = {}): PricingBuyer {
	return {
		...pricingBuyer({ open: true, signedIn: current !== null, current, subject: TEAM }),
		...over,
	};
}
// #endregion

test("a team owner on the free plan chooses Pro Team at checkout, per cycle", () => {
	const b = buyer(held());
	assertEquals(planCommit(TEAM_PRO, "team", "monthly", false, b), {
		kind: "checkout",
		label: "Choose Pro Team",
	});
	assertEquals(planCommit(TEAM_PRO, "team", "annual", false, b).kind, "checkout");
	// Agency has no annual price: annual by contract, a conversation.
	assertEquals(planCommit(AGENCY, "team", "annual", false, b), { kind: "talk" });
	assertEquals(planCommit(TEAM_FREE, "team", "monthly", true, b), { kind: "yours", manage: false });
});

test("a subject already paying changes plan in the portal and manages the held one", () => {
	const b = buyer(held({ planCode: "team_pro", state: "active" }));
	assertEquals(planCommit(AGENCY, "team", "monthly", false, b), {
		kind: "portal",
		label: COMMIT_COPY.change,
	});
	assertEquals(planCommit(TEAM_PRO, "team", "monthly", true, b), { kind: "yours", manage: true });
	// A failed renewal is still a live subscription: changed in the portal, never a second checkout.
	const pastDue = buyer(held({ planCode: "team_pro", state: "past_due" }));
	assertEquals(planCommit(AGENCY, "team", "monthly", false, pastDue).kind, "portal");
});

test("a member without the billing right is told who can; the held plan offers no Manage", () => {
	const b = buyer(held({ planCode: "team_pro", state: "active", canManage: false }));
	assertEquals(planCommit(AGENCY, "team", "monthly", false, b), {
		kind: "note",
		text: COMMIT_COPY.noRight,
	});
	assertEquals(planCommit(TEAM_PRO, "team", "monthly", true, b), { kind: "yours", manage: false });
});

test("a viewer acting as another kind of account is told where to choose it", () => {
	const personal = buyer(held({ audience: "individual", plane: "individual" }), {
		subject: { type: "personal" },
	});
	assertEquals(planCommit(TEAM_PRO, "team", "monthly", false, personal), {
		kind: "note",
		text: "Switch to a team you run to choose it.",
	});
});

test("a guest signs in and comes back to the plan on its cycle", () => {
	const guest = buyer(null);
	assertEquals(planCommit(TEAM_PRO, "team", "annual", false, guest), {
		kind: "signin",
		href: "/login?redirectTo=%2Fpricing%3Ftarget%3Dteam_pro%26cycle%3Dannual",
		label: "Choose Pro Team",
	});
	assertEquals(signInHref("not_a_plan", "monthly"), "/login?redirectTo=%2Fpricing");
});

test("where plans cannot be bought, a paid plan says so and offers nothing", () => {
	const closed = buyer(held(), { open: false });
	assertEquals(planCommit(TEAM_PRO, "team", "monthly", false, closed), {
		kind: "note",
		text: COMMIT_COPY.soon,
	});
	const paying = buyer(held({ planCode: "team_pro", state: "active" }), { open: false });
	assertEquals(planCommit(TEAM_PRO, "team", "monthly", true, paying), {
		kind: "yours",
		manage: false,
	});
	// The free plan and a custom price keep their own lines.
	assertEquals(planCommit(TEAM_FREE, "team", "monthly", false, closed), {
		kind: "note",
		text: "Every team starts here.",
	});
	assertEquals(
		planCommit({ ...TEAM_PRO, customPriced: true }, "team", "monthly", false, closed),
		{ kind: "talk" },
	);
});

test("the notice: a simulation, else Stripe's return, else a failed renewal", () => {
	assertStrictEquals(pricingNotice(null, "active"), null);
	assertEquals(pricingNotice("success", null), "success");
	assertEquals(pricingNotice("cancelled", "active"), "cancelled");
	assertStrictEquals(pricingNotice("anything", null), null);
	assertEquals(pricingNotice(null, "past_due"), "payment_failed");
	assertEquals(pricingNotice("success", null, "payment_failed"), "payment_failed");
});
