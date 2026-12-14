import { assertEquals } from "@std/assert";
import { JOIN_AGE_LOCK_COOKIE } from "@projective/types/auth";
import { SB_ACCESS_COOKIE } from "@web/utils/auth-cookies.ts";
import { resolveJoinPageIdentity } from "./join-page.ts";
import { SIMULATED_GOOGLE_PREFILL } from "./oauth.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

/**
 * join-page_test — `/join` reads who is completing from the verified session and the under-13 lock from
 * the server's cookie, never from the query string or the tab alone (IDENTITY LOW1 items 4 and 5).
 */

const b64url = (value: unknown) =>
	btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** An access token shaped like GoTrue's for a Google identity (the page decodes, the middleware verifies). */
const googleToken = (meta: Record<string, unknown>) =>
	[
		b64url({ alg: "HS256", typ: "JWT" }),
		b64url({
			sub: "u-ada",
			exp: Math.floor(Date.now() / 1000) + 3600,
			app_metadata: { provider: "google", providers: ["google"] },
			user_metadata: meta,
		}),
		"sig",
	].join(".");

const marker = new URLSearchParams({ oauth: "google", redirectTo: "/projects" });

test("join page: a verified Google session pre-fills the form from its own claims", () => {
	const { prefill } = resolveJoinPageIdentity({
		params: marker,
		cookies: { [SB_ACCESS_COOKIE]: googleToken({ full_name: "Ada Lovelace", email: "ada@x.com" }) },
		isAuthenticated: true,
		simulated: false,
	});
	assertEquals(prefill?.firstName, "Ada");
	assertEquals(prefill?.lastName, "Lovelace");
	assertEquals(prefill?.email, "ada@x.com");
});

test("join page: an unverified cookie is never read for a pre-fill", () => {
	// The global middleware said the cookie did not verify, so its claims are not trusted here.
	const { prefill } = resolveJoinPageIdentity({
		params: marker,
		cookies: { [SB_ACCESS_COOKIE]: googleToken({ full_name: "Mallory", email: "m@evil.example" }) },
		isAuthenticated: false,
		simulated: false,
	});
	assertEquals(prefill, null);
});

test("join page: the non-live simulation stands in the sample identity", () => {
	const { prefill } = resolveJoinPageIdentity({
		params: marker,
		cookies: {},
		isAuthenticated: false,
		simulated: true,
	});
	assertEquals(prefill, SIMULATED_GOOGLE_PREFILL);
});

test("join page: the server's lock cookie locks the page in any tab", () => {
	const locked = resolveJoinPageIdentity({
		params: new URLSearchParams(),
		cookies: { [JOIN_AGE_LOCK_COOKIE]: "1" },
		isAuthenticated: false,
		simulated: false,
	});
	assertEquals(locked.ageLocked, true);
	const unlocked: Record<string, string>[] = [{}, { [JOIN_AGE_LOCK_COOKIE]: "0" }, { other: "1" }];
	for (const cookies of unlocked) {
		assertEquals(
			resolveJoinPageIdentity({
				params: new URLSearchParams(),
				cookies,
				isAuthenticated: false,
				simulated: false,
			}).ageLocked,
			false,
		);
	}
});

test("join page: the route renders from resolveJoinPageIdentity, not the query string", async () => {
	const source = await readFile(
		new URL("../../../routes/(public)/(auth)/join.tsx", import.meta.url),
		"utf8",
	);
	assertEquals(source.includes("resolveJoinPageIdentity({"), true);
	assertEquals(source.includes("ageLocked,"), true);
	assertEquals(source.includes("parseOAuthPrefill"), false);
});

test("join page: the island locks its first paint from the server's flag", async () => {
	const source = await readFile(
		new URL("../islands/JoinExperience.island.tsx", import.meta.url),
		"utf8",
	);
	assertEquals(source.includes("if (props.ageLocked) created.ageLocked.value = true;"), true);
});
