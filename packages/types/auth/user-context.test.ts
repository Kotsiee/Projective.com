import { assertEquals } from "@std/assert";
import {
	type AccessTokenClaims,
	GUEST_CONTEXT,
	parseOperatorModeOverride,
	PERSONAL_MEMBER_CONTEXT,
	resolveUserContext,
} from "./user-context.ts";

/** A minimal claims payload with `active_context` set to whatever the case under test needs. */
function claims(active: Record<string, unknown> | undefined): AccessTokenClaims {
	return {
		sub: "8f14e45f-ceea-467a-9c9a-1f1f1f1f1f1f",
		app_metadata: active ? { active_context: active } : {},
	};
}

// #region onboarded — the three states, and why only one of them gates
Deno.test("a token whose hook said the profile exists resolves onboarded", () => {
	assertEquals(resolveUserContext(claims({ onboarded: true })).onboarded, true);
});

Deno.test("a token whose hook LOOKED and found no profile resolves un-onboarded", () => {
	assertEquals(resolveUserContext(claims({ onboarded: false })).onboarded, false);
});

Deno.test("an ABSENT claim is onboarded, never unknown-treated-as-missing", () => {
	// The failure this pins is the expensive one: a token minted before the claim existed, or one
	// whose hook hit its EXCEPTION handler and returned the event unchanged, must not send a fully
	// set-up user back through onboarding. Every shape below is "nobody said".
	assertEquals(resolveUserContext(claims({})).onboarded, true, "empty active_context");
	assertEquals(resolveUserContext(claims(undefined)).onboarded, true, "no active_context at all");
	assertEquals(resolveUserContext({ sub: "u1" }).onboarded, true, "bare token");
});

Deno.test("only a boolean false gates — a truthy-looking non-boolean does not", () => {
	// `!active.onboarded` would make every one of these un-onboarded. The resolver compares against
	// `false` precisely so a malformed claim degrades to "nobody said".
	for (const value of [undefined, null, 0, "", "false", "no"]) {
		assertEquals(
			resolveUserContext(claims({ onboarded: value })).onboarded,
			true,
			`${JSON.stringify(value)} is not a confirmed absence`,
		);
	}
});

Deno.test("neither default context asserts an unfinished onboarding", () => {
	// A guest has no identity to onboard, and the opaque-cookie fallback decoded no claims at all —
	// both would bounce every request they describe if either said false.
	assertEquals(GUEST_CONTEXT.onboarded, true);
	assertEquals(PERSONAL_MEMBER_CONTEXT.onboarded, true);
});
// #endregion

// #region restricted — only an explicit true restricts
Deno.test("a token whose hook found a 13–17 profile resolves restricted", () => {
	assertEquals(resolveUserContext(claims({ isRestricted: true })).restricted, true);
});

Deno.test("an absent or non-boolean restriction claim reads unrestricted", () => {
	for (const value of [undefined, null, false, 1, "true"]) {
		assertEquals(
			resolveUserContext(claims({ isRestricted: value })).restricted,
			false,
			String(value),
		);
	}
	assertEquals(GUEST_CONTEXT.restricted, false);
	assertEquals(PERSONAL_MEMBER_CONTEXT.restricted, false);
});
// #endregion

// #region isOperator — operator mode, the Teams persona gate's second fact (Decision #228 (A))
Deno.test("a token whose hook stamped operator mode resolves isOperator", () => {
	const ctx = resolveUserContext(claims({ isFreelancer: true, isClient: true, isOperator: true }));
	assertEquals([ctx.isFreelancer, ctx.isOperator], [true, true]);
});

Deno.test("an absent or non-boolean operator claim reads false, and an enterprise is never an operator", () => {
	for (const value of [undefined, null, false, 1, "true"]) {
		assertEquals(
			resolveUserContext(claims({ isOperator: value })).isOperator,
			false,
			String(value),
		);
	}
	assertEquals(
		resolveUserContext(claims({ type: "enterprise", isOperator: true })).isOperator,
		false,
	);
	assertEquals(GUEST_CONTEXT.isOperator, false);
	assertEquals(PERSONAL_MEMBER_CONTEXT.isOperator, false);
});

Deno.test("the operator-mode dev override reads only `on` and `off`", () => {
	assertEquals(parseOperatorModeOverride("on"), "on");
	assertEquals(parseOperatorModeOverride(" off "), "off");
	for (const raw of [undefined, null, "", "true", "ON"]) {
		assertEquals(parseOperatorModeOverride(raw), null);
	}
});
// #endregion

// #region A business context is a client context (Decision #230 (a))
Deno.test("a business context resolves buyer-only, even from a token that copied the persona", () => {
	const ctx = resolveUserContext(claims({ type: "business", isFreelancer: true, isClient: false }));
	assertEquals([ctx.contextType, ctx.isClient, ctx.isFreelancer], ["business", true, false]);
});

Deno.test("a personal context keeps the person's own persona", () => {
	const ctx = resolveUserContext(claims({ type: "personal", isFreelancer: true, isClient: false }));
	assertEquals([ctx.isClient, ctx.isFreelancer], [false, true]);
});
// #endregion

// #region Account facts — carried only when the hook said
Deno.test("stamped account facts are carried as booleans", () => {
	const ctx = resolveUserContext(
		claims({ belongsToTeam: false, belongsToBusiness: true, businessHeadroom: false }),
	);
	assertEquals([ctx.belongsToTeam, ctx.belongsToBusiness, ctx.businessHeadroom], [
		false,
		true,
		false,
	]);
});

Deno.test("an absent or non-boolean account fact stays unknown", () => {
	for (const value of [undefined, null, 1, "true"]) {
		const ctx = resolveUserContext(
			claims({ belongsToTeam: value, belongsToBusiness: value, businessHeadroom: value }),
		);
		assertEquals([ctx.belongsToTeam, ctx.belongsToBusiness, ctx.businessHeadroom], [
			undefined,
			undefined,
			undefined,
		], String(value));
	}
});
// #endregion

Deno.test("user-context: the token's aal and the twoStep fact pass through; unknown values are left out", () => {
	const stepped = resolveUserContext({
		sub: "u-1",
		aal: "aal2",
		app_metadata: { active_context: { type: "personal", twoStep: true } },
	});
	assertEquals(stepped.aal, "aal2");
	assertEquals(stepped.twoStep, true);

	const plain = resolveUserContext({ sub: "u-1", aal: "aal9", app_metadata: {} });
	assertEquals("aal" in plain, false);
	assertEquals("twoStep" in plain, false);
});

// #region Presentation claims — direction and zone ride the token (Decision #341, ruling E1 Q9)
Deno.test("the hook's layoutDirection and timezone pass through", () => {
	const ctx = resolveUserContext(claims({ layoutDirection: "rtl", timezone: "Asia/Tokyo" }));
	assertEquals([ctx.layoutDirection, ctx.timezone], ["rtl", "Asia/Tokyo"]);
});

Deno.test("a stamped `auto` and a stamped null zone are said, not absent", () => {
	const ctx = resolveUserContext(claims({ layoutDirection: "auto", timezone: null }));
	assertEquals(ctx.layoutDirection, "auto");
	assertEquals("timezone" in ctx, true);
	assertEquals(ctx.timezone, null);
});

Deno.test("a token minted before the claims leaves both out, so the reader knows to read the row", () => {
	for (const token of [claims({ displayCurrency: "EUR" }), claims(undefined), { sub: "u-1" }]) {
		const ctx = resolveUserContext(token);
		assertEquals("layoutDirection" in ctx, false);
		assertEquals("timezone" in ctx, false);
	}
	assertEquals("layoutDirection" in GUEST_CONTEXT, false);
	assertEquals("layoutDirection" in PERSONAL_MEMBER_CONTEXT, false);
});

Deno.test("an unknown direction is not said; an unreadable zone is no zone", () => {
	const ctx = resolveUserContext(claims({ layoutDirection: "sideways", timezone: "x".repeat(80) }));
	assertEquals("layoutDirection" in ctx, false);
	assertEquals(ctx.timezone, null);
	assertEquals(resolveUserContext(claims({ timezone: 42 })).timezone, null);
});

Deno.test("no presentation claim moves a role or capability", () => {
	const base = claims({ type: "team", role: "member", isClient: false, isFreelancer: true });
	const withClaims = claims({
		type: "team",
		role: "member",
		isClient: false,
		isFreelancer: true,
		layoutDirection: "rtl",
		timezone: "Europe/Paris",
	});
	const a = resolveUserContext(base);
	const b = resolveUserContext(withClaims);
	assertEquals(
		[b.role, b.isClient, b.isFreelancer, b.isOperator, b.contextType],
		[a.role, a.isClient, a.isFreelancer, a.isOperator, a.contextType],
	);
});
// #endregion
