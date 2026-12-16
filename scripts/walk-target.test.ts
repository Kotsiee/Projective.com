import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { test } from "@projective/testing";
import { cookiesFor, isLocal, walkTarget } from "./walk-target.ts";

// #region Target

test("walk-target: plain http is for this machine only; a hosted origin is https", () => {
	for (
		const origin of [
			"http://127.0.0.1:3000",
			"http://localhost:3000",
			"http://noor.localhost:3000",
			"http://[::1]:3000",
			"https://staging.example",
		]
	) {
		assertEquals(walkTarget("--url", origin).origin, origin);
	}
	assertThrows(() => walkTarget("--url", "http://staging.example"), Error, "https origin");
	assertThrows(() => walkTarget("--url", "http://localhost.example"), Error, "https origin");
	assertThrows(() => walkTarget("--url", "ftp://127.0.0.1"), Error, "https origin");
});

test("walk-target: an origin carries no path, query or credentials", () => {
	assertThrows(() => walkTarget("--url", "staging"), Error, "must be a URL");
	assertThrows(() => walkTarget("--url", "https://staging.example/home"), Error, "no path");
	assertThrows(() => walkTarget("--url", "https://staging.example/?a=1"), Error, "no path");
	assertThrows(() => walkTarget("--url", "https://u:p@staging.example"), Error, "user or password");
});

test("walk-target: a .localhost name is local, a name that only contains it is not", () => {
	assert(isLocal(new URL("http://noor.localhost:3000")));
	assertFalse(isLocal(new URL("https://localhost.example")));
	assertFalse(isLocal(new URL("https://staging.example")));
});

// #endregion

// #region Session

const cookie = (name: string, domain: string) => ({
	name,
	value: "v",
	domain,
	path: "/",
	expires: -1,
	httpOnly: true,
	secure: true,
	sameSite: "Lax" as const,
});

test("walk-target: a session gives each server only the cookies a browser would send it", () => {
	const state = JSON.stringify({
		cookies: [
			cookie("host", "staging.example"),
			cookie("wide", ".example"),
			cookie("other", "elsewhere.test"),
			cookie("suffix", "example"),
		],
	});
	const names = (url: string) => cookiesFor(state, new URL(url)).map((c) => c.name);
	assertEquals(names("https://staging.example"), ["host", "wide"]);
	assertEquals(names("https://elsewhere.test"), ["other"]);
});

test("walk-target: a session that cannot sign in is refused without quoting it", () => {
	const url = new URL("https://staging.example");
	assertThrows(() => cookiesFor("not json", url), Error, "not a Playwright storage state");
	assertThrows(() => cookiesFor("{}", url), Error, "has no cookies");
	assertThrows(
		() => cookiesFor(JSON.stringify({ cookies: [cookie("a", "elsewhere.test")] }), url),
		Error,
		"no cookie for staging.example",
	);
});

// #endregion
