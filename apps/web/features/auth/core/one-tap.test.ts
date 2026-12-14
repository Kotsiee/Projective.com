import { assert, assertEquals } from "@std/assert";
import {
	ONE_TAP_NONCE_COOKIE,
	oneTapConfigFor,
	OneTapExchangeSchema,
	oneTapLanding,
	oneTapNonceClearCookie,
	oneTapNonceCookie,
	type OneTapPageFacts,
} from "./one-tap.ts";
import { createJoinStore } from "./wizardStore.ts";
import { offersOneTap } from "./one-tap-gate.ts";
import { test } from "@projective/testing";

/**
 * Google One Tap's placement and landing rules: where the prompt may show, where an exchanged
 * credential lands (the PKCE callback's own three answers), and the nonce cookie's shape.
 */

const CLIENT_ID = "123456789012-abcdefghijklmnop0123456789.apps.googleusercontent.com";
const GUEST: OneTapPageFacts = { clientId: CLIENT_ID, isAuthenticated: false, page: "login" };

// #region Placement
test("oneTapConfigFor: a signed-out guest on /login is asked to sign in, on /join to sign up", () => {
	assertEquals(oneTapConfigFor(GUEST), { clientId: CLIENT_ID, context: "signin" });
	assertEquals(oneTapConfigFor({ ...GUEST, page: "join" }), {
		clientId: CLIENT_ID,
		context: "signup",
	});
});

test("oneTapConfigFor: never signed in, in a completion state, on the code step, locked, or off", () => {
	const refused: OneTapPageFacts[] = [
		{ ...GUEST, isAuthenticated: true },
		{ ...GUEST, page: "join", isAuthenticated: true },
		{ ...GUEST, page: "join", complete: "owner" },
		{ ...GUEST, page: "join", complete: "terms" },
		{ ...GUEST, step: "two-step" },
		{ ...GUEST, page: "join", ageLocked: true },
		{ ...GUEST, clientId: null },
	];
	for (const facts of refused) assertEquals(oneTapConfigFor(facts), null, JSON.stringify(facts));
});

function joinStore(init: Partial<Parameters<typeof createJoinStore>[0]> = {}) {
	return createJoinStore({
		redirectTo: "/home",
		accountType: "individual",
		intent: "",
		prefill: null,
		complete: null,
		...init,
	});
}

test("offersOneTap: an individual's sign-up only, withdrawn live on the enterprise path and the lock", () => {
	const store = joinStore();
	assert(offersOneTap(store));
	store.accountType.value = "enterprise";
	assert(!offersOneTap(store));
	store.accountType.value = "individual";
	assert(offersOneTap(store));
	store.ageLocked.value = true;
	assert(!offersOneTap(store));

	assert(!offersOneTap(joinStore({ accountType: "enterprise" })));
	assert(!offersOneTap(joinStore({ prefill: { provider: "google" } })));
	assert(!offersOneTap(joinStore({ complete: "owner" })));
	assert(!offersOneTap(joinStore({ complete: "terms" })));
});
// #endregion

// #region Landing
test("oneTapLanding: a returning account goes to its return path", () => {
	assertEquals(oneTapLanding({ isNewUser: false, twoStep: false }, "/projects"), "/projects");
});

test("oneTapLanding: a new identity finishes on /join?oauth=google, with no identity in the URL", () => {
	const landing = oneTapLanding({ isNewUser: true, twoStep: false }, "/projects");
	const url = new URL(landing, "https://app.example.test");
	assertEquals(url.pathname, "/join");
	assertEquals([...url.searchParams.keys()].sort(), ["oauth", "redirectTo"]);
	assertEquals(url.searchParams.get("oauth"), "google");
	assertEquals(url.searchParams.get("redirectTo"), "/projects");
});

test("oneTapLanding: two-step verification is asked for first", () => {
	const landing = oneTapLanding({ isNewUser: false, twoStep: true }, "/projects");
	const url = new URL(landing, "https://app.example.test");
	assertEquals(url.pathname, "/login");
	assertEquals(url.searchParams.get("step"), "two-step");
	assertEquals(url.searchParams.get("redirectTo"), "/projects");
});
// #endregion

// #region Request and cookie
test("OneTapExchangeSchema: a credential is required and bounded", () => {
	assert(OneTapExchangeSchema.safeParse({ credential: "a.b.c", redirectTo: "/home" }).success);
	assert(OneTapExchangeSchema.safeParse({ credential: "a.b.c" }).success);
	assert(!OneTapExchangeSchema.safeParse({ credential: "" }).success);
	assert(!OneTapExchangeSchema.safeParse({ credential: "x".repeat(8193) }).success);
	assert(!OneTapExchangeSchema.safeParse({}).success);
});

test("nonce cookie: HttpOnly, Strict, scoped to its one route, Secure over https", () => {
	const https = new Request("https://app.example.test/api/auth/oauth/one-tap");
	const cookie = oneTapNonceCookie(https, "1764590400.abc", 1200);
	assert(cookie.startsWith(`${ONE_TAP_NONCE_COOKIE}=1764590400.abc;`), cookie);
	for (
		const part of ["Path=/api/auth/oauth/one-tap", "HttpOnly", "SameSite=Strict", "Max-Age=1200"]
	) {
		assert(cookie.includes(part), part);
	}
	assert(cookie.endsWith("; Secure"));
	assert(oneTapNonceClearCookie(https).includes("Max-Age=0"));
});
// #endregion
