import { assertEquals } from "@std/assert";
import {
	isOwnerCompletion,
	isTermsCompletion,
	joinCompletionTarget,
	oauthSimulationTarget,
	ownerCompletionTarget,
	resolveAuthScreenBounce,
	resolveOnboardingBounce,
	resolveTermsBounce,
	termsCompletionTarget,
} from "./auth-routing.ts";
import { DEFAULT_REDIRECT } from "./redirect.ts";

const at = (path: string) => new URL(path, "https://projective.test");

// #region The authenticated-visitor guard on /login and /join
Deno.test("a guest is never bounced off an auth screen", () => {
	assertEquals(resolveAuthScreenBounce(at("/login?redirectTo=/wallet"), false), null);
	assertEquals(resolveAuthScreenBounce(at("/join"), false), null);
});

Deno.test("an authenticated visitor is returned to their captured path, not asked to sign in again", () => {
	assertEquals(resolveAuthScreenBounce(at("/login?redirectTo=/wallet"), true), "/wallet");
	assertEquals(
		resolveAuthScreenBounce(at("/login?redirect=/projects/acme"), true),
		"/projects/acme",
	);
});

Deno.test("an authenticated visitor with no captured path falls back to the landing page", () => {
	assertEquals(resolveAuthScreenBounce(at("/login"), true), DEFAULT_REDIRECT);
	assertEquals(resolveAuthScreenBounce(at("/join"), true), DEFAULT_REDIRECT);
	assertEquals(resolveAuthScreenBounce(at("/login/"), true), DEFAULT_REDIRECT);
});

Deno.test("an existing user is never walked back through /join", () => {
	assertEquals(resolveAuthScreenBounce(at("/join?type=enterprise"), true), DEFAULT_REDIRECT);
	assertEquals(resolveAuthScreenBounce(at("/join?redirectTo=/explore"), true), "/explore");
});

Deno.test("a self-referential return path cannot make the guard loop", () => {
	// The guard's own destination is sanitised, so `/login?redirectTo=/login` exits the flow.
	assertEquals(resolveAuthScreenBounce(at("/login?redirectTo=/login"), true), DEFAULT_REDIRECT);
	assertEquals(resolveAuthScreenBounce(at("/login?redirectTo=/join"), true), DEFAULT_REDIRECT);
});

Deno.test("a Google identity mid-signup is authenticated by design and must NOT be bounced", () => {
	// The OAuth callback signs a new identity in, THEN sends them here to create their profile.
	assertEquals(resolveAuthScreenBounce(at("/join?oauth=google&email=ada@x.com"), true), null);
});

Deno.test("the guard ignores every screen that is not sign-in or sign-up", () => {
	for (const path of ["/verify", "/forgot-password", "/explore", "/joined"]) {
		assertEquals(resolveAuthScreenBounce(at(path), true), null, `${path} should render`);
	}
});
// #endregion

// #region The non-live OAuth simulation
Deno.test("a simulated SIGN-IN returns to the captured path — never /join", () => {
	const target = oauthSimulationTarget(
		new URLSearchParams({ mode: "signin", redirectTo: "/wallet" }),
	);
	assertEquals(target, "/wallet");
});

Deno.test("a simulated sign-in with no captured path lands on the default, not /join", () => {
	assertEquals(oauthSimulationTarget(new URLSearchParams({ mode: "signin" })), DEFAULT_REDIRECT);
});

Deno.test("a simulated sign-in refuses a hostile or self-referential return path", () => {
	for (const hostile of ["//evil.example", "https://evil.example", "/login"]) {
		assertEquals(
			oauthSimulationTarget(new URLSearchParams({ mode: "signin", redirectTo: hostile })),
			DEFAULT_REDIRECT,
		);
	}
});

Deno.test("a simulated SIGN-UP reaches /join's completion and carries the return path onward", () => {
	const target = oauthSimulationTarget(
		new URLSearchParams({ mode: "signup", redirectTo: "/explore" }),
	);
	const url = new URL(target, "https://projective.test");
	assertEquals(url.pathname, "/join");
	assertEquals(url.searchParams.get("oauth"), "google");
	assertEquals(url.searchParams.get("redirectTo"), "/explore");
	// The sample identity is the page's to supply (resolveJoinPrefill), never the URL's.
	assertEquals([...url.searchParams.keys()].sort(), ["oauth", "redirectTo"]);
});

Deno.test("an absent mode keeps the historical sign-up behaviour", () => {
	const url = new URL(oauthSimulationTarget(new URLSearchParams()), "https://projective.test");
	assertEquals(url.pathname, "/join");
});
// #endregion

// #region The un-onboarded bounce
const ADA = {
	provider: "google",
	firstName: "Ada",
	lastName: "Lovelace",
	email: "ada@x.com",
	avatar: "https://lh3.googleusercontent.com/a/pic",
};

Deno.test("an onboarded account is never sent back through onboarding", () => {
	assertEquals(resolveOnboardingBounce({ onboarded: true }, ADA, at("/projects")), null);
});

Deno.test("an ABSENT onboarding claim lets the page render", () => {
	// A token minted before the claim existed, or a hook that errored, says nothing — and nothing is
	// not "no profile". Bouncing here would walk every holder of an older token through /join.
	assertEquals(resolveOnboardingBounce({}, ADA, at("/projects")), null);
	assertEquals(resolveOnboardingBounce(undefined, ADA, at("/projects")), null);
	assertEquals(resolveOnboardingBounce(null, ADA, at("/projects")), null);
});

Deno.test("an identity /join cannot complete is left alone rather than sent to a dead end", () => {
	// No pre-fill means no email, and /join renders that field read-only for an already-authenticated
	// account — so the OAuth form could not be submitted; and with no owner objective there is no other.
	assertEquals(resolveOnboardingBounce({ onboarded: false }, null, at("/projects")), null);
});
Deno.test("a CONFIRMED absent profile is sent to /join's completion with its captured path", () => {
	const url = new URL(
		resolveOnboardingBounce({ onboarded: false }, ADA, at("/projects?create=1"))!,
		"https://projective.test",
	);
	assertEquals(url.pathname, "/join");
	assertEquals(url.searchParams.get("oauth"), "google");
	assertEquals(url.searchParams.get("redirectTo"), "/projects?create=1");
});

Deno.test("no name, email or picture rides a /join completion address (IDENTITY LOW1 item 4)", () => {
	// /join reads the pre-fill from the session's claims; a URL leaks into history, logs and Referer.
	for (
		const target of [
			joinCompletionTarget(ADA, "/projects"),
			resolveOnboardingBounce({ onboarded: false }, ADA, at("/wallet"))!,
			oauthSimulationTarget(new URLSearchParams({ mode: "signup" })),
		]
	) {
		const url = new URL(target, "https://projective.test");
		assertEquals([...url.searchParams.keys()].sort(), ["oauth", "redirectTo"], target);
	}
});

Deno.test("the bounce destination is one the auth-screen guard lets render", () => {
	// The composition IS the loop guard: this middleware sends them to /join and that one sends
	// authenticated visitors OFF /join, so if the pre-fill marker were ever dropped the two would
	// ping-pong. Asserting each in isolation would not catch it.
	const target = resolveOnboardingBounce({ onboarded: false }, ADA, at("/wallet"))!;
	assertEquals(resolveAuthScreenBounce(at(target), true), null);
});

Deno.test("a captured path that is itself an auth screen cannot make the trip loop", () => {
	// /join and /login are the two paths whose presence in `redirectTo` would send the user straight
	// back where they came from once onboarding finishes. `safeRedirect` refuses both, which is why
	// the composition above terminates. A protocol-relative target is not tested through this door:
	// the argument is a parsed `URL`'s own pathname, so `//evil.example/x` reaches it as `/x`.
	for (const looping of ["/join", "/login"]) {
		const url = new URL(
			resolveOnboardingBounce({ onboarded: false }, ADA, at(looping))!,
			"https://projective.test",
		);
		assertEquals(url.searchParams.get("redirectTo"), DEFAULT_REDIRECT, looping);
	}
});

Deno.test("the builder itself refuses a hostile return path, whatever hands it one", () => {
	// `resolveOnboardingBounce` can only supply a real pathname, but the builder is exported and the
	// callback feeds it a `redirectTo` that DID come off a query string.
	for (const hostile of ["//evil.example", "https://evil.example/x", "/login"]) {
		const url = new URL(joinCompletionTarget(ADA, hostile), "https://projective.test");
		assertEquals(url.searchParams.get("redirectTo"), DEFAULT_REDIRECT, hostile);
	}
});

Deno.test("a missing pre-fill still produces a usable /join address", () => {
	// The marker is what makes /join complete an existing federated account instead of signing a new
	// one up, so it is present even when the token carried no identity to pre-fill with.
	const url = new URL(joinCompletionTarget(null, "/projects"), "https://projective.test");
	assertEquals(url.searchParams.get("oauth"), "google");
	assertEquals(url.searchParams.get("firstName"), null);
	assertEquals(url.searchParams.get("avatar"), null);
	assertEquals(url.searchParams.get("redirectTo"), "/projects");
});
// #endregion

// #region The profile-less enterprise owner (Decision #336, ruling I2)
Deno.test("a profile-less owner token is sent to /join?complete=owner with its captured path", () => {
	const url = new URL(
		resolveOnboardingBounce({ onboarded: false }, null, at("/projects?create=1"), "enterprise")!,
		"https://projective.test",
	);
	assertEquals(url.pathname, "/join");
	assertEquals(url.searchParams.get("complete"), "owner");
	assertEquals(url.searchParams.get("redirectTo"), "/projects?create=1");
	assertEquals(url.searchParams.get("oauth"), null, "GoTrue holds the email: no pre-fill");
});

Deno.test("an onboarded owner, or a token with no onboarding claim, keeps today's behaviour", () => {
	assertEquals(
		resolveOnboardingBounce({ onboarded: true }, null, at("/projects"), "enterprise"),
		null,
	);
	assertEquals(resolveOnboardingBounce({}, null, at("/projects"), "enterprise"), null);
	assertEquals(resolveOnboardingBounce(undefined, null, at("/projects"), "enterprise"), null);
	assertEquals(resolveOnboardingBounce(null, null, at("/projects"), "enterprise"), null);
});

Deno.test("an OAuth pre-fill keeps today's /join?oauth completion, whatever the objective says", () => {
	const url = new URL(
		resolveOnboardingBounce({ onboarded: false }, ADA, at("/wallet"), "enterprise")!,
		"https://projective.test",
	);
	assertEquals(url.searchParams.get("oauth"), "google");
	assertEquals(url.searchParams.get("complete"), null);
});

Deno.test("a profile-less account with no pre-fill and no owner objective is still left alone", () => {
	for (const objective of [undefined, null, "client", "freelancer", "Enterprise", 1]) {
		assertEquals(
			resolveOnboardingBounce({ onboarded: false }, null, at("/projects"), objective),
			null,
			String(objective),
		);
	}
});

Deno.test("the owner destination is one the auth-screen guard lets render", () => {
	// The same composition as the OAuth case: without the exemption, the guard would send the signed-in
	// owner back to the captured path, and this bounce would send them here again.
	const target = resolveOnboardingBounce({ onboarded: false }, null, at("/wallet"), "enterprise")!;
	assertEquals(resolveAuthScreenBounce(at(target), true), null);
	assertEquals(resolveAuthScreenBounce(at("/join?complete=yes"), true), DEFAULT_REDIRECT);
});

Deno.test("the owner builder refuses a hostile or looping return path", () => {
	for (const hostile of ["//evil.example", "https://evil.example/x", "/login", "/join"]) {
		const url = new URL(ownerCompletionTarget(hostile), "https://projective.test");
		assertEquals(url.searchParams.get("redirectTo"), DEFAULT_REDIRECT, hostile);
	}
});

Deno.test("only complete=owner marks the owner step", () => {
	assertEquals(isOwnerCompletion(new URLSearchParams("complete=owner&redirectTo=/home")), true);
	assertEquals(isOwnerCompletion(new URLSearchParams("complete=Owner")), false);
	assertEquals(isOwnerCompletion(new URLSearchParams("oauth=google")), false);
});
// #endregion

// #region The re-accept gate (Decision #446)
Deno.test("a due acceptance bounces to /join?complete=terms with the captured path", () => {
	const target = resolveTermsBounce({ onboarded: true }, true, at("/projects?tab=board"))!;
	const url = at(target);
	assertEquals(url.pathname, "/join");
	assertEquals(isTermsCompletion(url.searchParams), true);
	assertEquals(url.searchParams.get("redirectTo"), "/projects?tab=board");
});

Deno.test("nothing due, or an account still onboarding, is not bounced to the terms", () => {
	assertEquals(resolveTermsBounce({ onboarded: true }, false, at("/projects")), null);
	assertEquals(resolveTermsBounce({ onboarded: false }, true, at("/projects")), null);
	assertEquals(resolveTermsBounce(undefined, false, at("/projects")), null);
});

Deno.test("a signed-in person accepting the terms is let through /join", () => {
	assertEquals(resolveAuthScreenBounce(at(termsCompletionTarget("/wallet")), true), null);
});

Deno.test("the terms completion never returns to an auth screen", () => {
	const url = at(termsCompletionTarget("/join?complete=terms"));
	assertEquals(url.searchParams.get("redirectTo"), DEFAULT_REDIRECT);
});
// #endregion
