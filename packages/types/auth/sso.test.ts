import { assertEquals } from "@std/assert";
import { parseSsoOverride, resolveSsoGate, SSO_OVERRIDE_COOKIE } from "./sso.ts";
import { test } from "@projective/testing";

/** IDENTITY SSO1 (Decision #336, ruling S7 (b)): the SSO entry follows the environment, off by default. */

test("sso gate — follows AUTH_SSO_ENABLED when no override counts", () => {
	assertEquals(resolveSsoGate({ envEnabled: false, development: false, override: null }), false);
	assertEquals(resolveSsoGate({ envEnabled: true, development: false, override: null }), true);
	assertEquals(resolveSsoGate({ envEnabled: false, development: true, override: null }), false);
});

test("sso gate — a pj.dev.sso override counts only in development", () => {
	assertEquals(resolveSsoGate({ envEnabled: false, development: true, override: "on" }), true);
	assertEquals(resolveSsoGate({ envEnabled: true, development: true, override: "off" }), false);
	assertEquals(resolveSsoGate({ envEnabled: false, development: false, override: "on" }), false);
	assertEquals(resolveSsoGate({ envEnabled: true, development: false, override: "off" }), true);
});

test("sso override — only on and off parse; anything else is no override", () => {
	assertEquals(SSO_OVERRIDE_COOKIE, "pj.dev.sso");
	assertEquals(parseSsoOverride("on"), "on");
	assertEquals(parseSsoOverride(" off "), "off");
	for (const raw of [null, undefined, "", "auto", "ON", "true", "1"]) {
		assertEquals(parseSsoOverride(raw), null);
	}
});
