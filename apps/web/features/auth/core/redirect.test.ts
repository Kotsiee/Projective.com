import { assertEquals } from "@std/assert";
import {
	DEFAULT_REDIRECT,
	isApiPath,
	isAuthPath,
	LEGACY_AUTH_ALIASES,
	legacyAuthAliasTarget,
	readRedirect,
	safeRedirect,
	signupDestination,
	withRedirect,
} from "./redirect.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

// #region safeRedirect — same-origin narrowing
test("safeRedirect honours an in-app path", () => {
	assertEquals(safeRedirect("/projects/acme/general"), "/projects/acme/general");
	assertEquals(safeRedirect("/wallet?w=team:1"), "/wallet?w=team:1");
});

test("safeRedirect rejects anything that is not a same-origin path", () => {
	for (
		const hostile of [
			"//evil.example",
			"/\u005Cevil.example", // a backslash, escaped so the literal survives tooling
			"https://evil.example/steal",
			"javascript:alert(1)",
			"projects",
			"/proj\u0000ects",
			"",
			null,
			undefined,
		]
	) {
		assertEquals(safeRedirect(hostile), DEFAULT_REDIRECT, `should reject ${String(hostile)}`);
	}
});
// #endregion

// #region The redirect loop — an auth route is never a post-auth destination
test("isAuthPath matches whole segments only", () => {
	for (const path of ["/login", "/join", "/JOIN", "/verify", "/join/", "/api/auth/callback"]) {
		assertEquals(isAuthPath(path), true, `${path} should be an auth path`);
	}
	// A route that merely starts with the same letters is an ordinary app route.
	for (const path of ["/joined", "/logins", "/", "/projects", "/api/authors"]) {
		assertEquals(isAuthPath(path), false, `${path} should NOT be an auth path`);
	}
});

test("safeRedirect refuses to send a signed-in user back into the auth flow", () => {
	assertEquals(safeRedirect("/login"), DEFAULT_REDIRECT);
	assertEquals(safeRedirect("/join?type=enterprise"), DEFAULT_REDIRECT);
	assertEquals(safeRedirect("/api/auth/oauth/google"), DEFAULT_REDIRECT);
});

test("safeRedirect will not trust an auth route arriving as the FALLBACK either", () => {
	// The bug shape: a page captured `/join` as its own return path and passed it down as a default.
	assertEquals(safeRedirect(null, "/join"), DEFAULT_REDIRECT);
	assertEquals(safeRedirect("//evil.example", "/login"), DEFAULT_REDIRECT);
	// A legitimate fallback still wins over an unusable candidate.
	assertEquals(safeRedirect(null, "/explore"), "/explore");
});
// #endregion

// #region readRedirect — return path BEFORE the default
test("readRedirect prefers the captured return path over the default landing page", () => {
	const params = new URLSearchParams({ redirectTo: "/projects/acme" });
	assertEquals(readRedirect(params), "/projects/acme");
});

test("readRedirect accepts the legacy `redirect` key the guard once wrote", () => {
	assertEquals(readRedirect(new URLSearchParams({ redirect: "/wallet" })), "/wallet");
});

test("readRedirect falls back only when no usable return path was captured", () => {
	assertEquals(readRedirect(new URLSearchParams()), DEFAULT_REDIRECT);
	assertEquals(readRedirect(new URLSearchParams({ redirectTo: "/join" })), DEFAULT_REDIRECT);
	assertEquals(readRedirect(new URLSearchParams(), "/explore"), "/explore");
});
// #endregion

// #region withRedirect — threading the path between auth steps
test("withRedirect threads a captured path and omits a redundant default", () => {
	assertEquals(withRedirect("/login", "/wallet"), "/login?redirectTo=%2Fwallet");
	assertEquals(withRedirect("/login", DEFAULT_REDIRECT), "/login");
	// An auth route in the value slot is dropped rather than threaded onward.
	assertEquals(withRedirect("/login", "/join"), "/login");
});

test("withRedirect appends to a base path that already carries a query", () => {
	assertEquals(
		withRedirect("/api/auth/oauth/google?mode=signin", "/explore"),
		"/api/auth/oauth/google?mode=signin&redirectTo=%2Fexplore",
	);
});
// #endregion

// #region An /api door is never a post-auth destination (IDENTITY LOW1 item 7)
test("safeRedirect refuses an /api door", () => {
	for (
		const path of [
			"/api",
			"/api/",
			"/api/wallet/overview",
			"/API/projects/list?x=1",
			"/api/user/me",
		]
	) {
		assertEquals(safeRedirect(path), DEFAULT_REDIRECT, path);
		assertEquals(isApiPath(path), true, path);
	}
	// A fallback that is an /api door is refused too.
	assertEquals(safeRedirect(null, "/api/wallet/overview"), DEFAULT_REDIRECT);
	// Ordinary pages that merely start with the letters are untouched.
	for (const path of ["/apis", "/apiary", "/projects/api"]) {
		assertEquals(safeRedirect(path), path, path);
	}
});

test("the two download doors a signed-out navigation returns to stay honoured", () => {
	// Both 303 a signed-out navigation to /login?redirectTo= their own address, then stream the file.
	for (
		const path of [
			"/api/downloads/ent-123/fil-456",
			"/api/sessions/ses-abc/files/fil-789?inline=1",
		]
	) {
		assertEquals(isApiPath(path), false, path);
		assertEquals(safeRedirect(path), path, path);
	}
	// Only those exact shapes: a deeper or shallower path is a JSON door like any other.
	for (const path of ["/api/downloads/ent-123", "/api/downloads/a/b/c", "/api/sessions/s/files"]) {
		assertEquals(safeRedirect(path), DEFAULT_REDIRECT, path);
	}
});
// #endregion

// #region The retired auth aliases (IDENTITY LOW1 item 6)
test("each retired auth alias names its successor and keeps the query", () => {
	assertEquals(
		legacyAuthAliasTarget("/register", "?redirectTo=%2Fwallet"),
		"/join?redirectTo=%2Fwallet",
	);
	assertEquals(legacyAuthAliasTarget("/onboarding", ""), "/join");
	assertEquals(
		legacyAuthAliasTarget("/reset", "?redirectTo=%2Fhome"),
		"/forgot-password?redirectTo=%2Fhome",
	);
});

test("a retired alias is still never a post-auth destination", () => {
	for (const alias of Object.keys(LEGACY_AUTH_ALIASES)) {
		assertEquals(isAuthPath(alias), true, alias);
		assertEquals(safeRedirect(alias), DEFAULT_REDIRECT, alias);
	}
});

test("each retired alias has its route file, answering with a 308", async () => {
	for (const alias of Object.keys(LEGACY_AUTH_ALIASES)) {
		const file = new URL(`../../../routes/(public)/(auth)${alias}.tsx`, import.meta.url);
		const source = await readFile(file, "utf8");
		assertEquals(source.includes("status: 308"), true, alias);
		assertEquals(source.includes(`legacyAuthAliasTarget("${alias}"`), true, alias);
	}
});
// #endregion

test("a sign-up begun on the front page or the explore landing lands on /home", () => {
	for (
		const from of ["/", "/explore", "/explore/", "/explore?q=logo&sort=new", "/Explore", "/#top"]
	) {
		assertEquals(signupDestination(from), DEFAULT_REDIRECT, from);
	}
	assertEquals(DEFAULT_REDIRECT, "/home");
});

test("a sign-up begun anywhere deeper keeps its return path, still sanitised", () => {
	assertEquals(signupDestination("/explore/services/svc-1a2b"), "/explore/services/svc-1a2b");
	assertEquals(signupDestination("/@ada?tab=work"), "/@ada?tab=work");
	assertEquals(signupDestination("/projects/prj-9x"), "/projects/prj-9x");
	assertEquals(signupDestination("https://evil.example/"), DEFAULT_REDIRECT);
	assertEquals(signupDestination("/login"), DEFAULT_REDIRECT);
	assertEquals(signupDestination(null), DEFAULT_REDIRECT);
});
