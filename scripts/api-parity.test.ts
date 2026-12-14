import { assertEquals, assertThrows } from "@std/assert";
import { createHmac } from "node:crypto";
import { E2E_CASES, parseFlags, stripeSignature } from "./api-parity.ts";
import { test } from "@projective/testing";

// #region Flags

test("api-parity: --base is required and must be a local dev server", () => {
	assertThrows(() => parseFlags([]), Error, "--base");
	assertThrows(
		() => parseFlags(["--base", "https://projective.example"]),
		Error,
		"local dev server",
	);
	assertEquals(
		parseFlags(["--base", "http://localhost:14756"]).base.origin,
		"http://localhost:14756",
	);
	assertEquals(parseFlags(["--base", "http://ada.localhost:5173"]).base.hostname, "ada.localhost");
	assertEquals(parseFlags(["--base", "http://127.0.0.1:5173"]).concurrency, 4);
});

test("api-parity: flags are read, and a bad one is refused", () => {
	const flags = parseFlags([
		"--base",
		"http://localhost:5173",
		"--prefix",
		"/api/help",
		"--prefix",
		"/api/public",
		"--as",
		"ada",
		"--concurrency",
		"2",
		"--stripe-replay",
	]);
	assertEquals(flags.prefixes, ["/api/help", "/api/public"]);
	assertEquals(flags.persona, "ada");
	assertEquals(flags.concurrency, 2);
	assertEquals(flags.stripeReplay, true);
	assertThrows(
		() => parseFlags(["--base", "http://localhost:1", "--prefix", "/help"]),
		Error,
		"/api",
	);
	assertThrows(() => parseFlags(["--base", "http://localhost:1", "--concurrency", "0"]), Error);
	assertThrows(() => parseFlags(["--base", "http://localhost:1", "--nope"]), Error, "unknown flag");
});

// #endregion

// #region Cases

test("api-parity: every seeded e2e write is a refusable guest write", () => {
	for (const c of E2E_CASES) {
		assertEquals(c.path.startsWith("/api"), true, c.path);
		if (["POST", "PUT", "PATCH", "DELETE"].includes(c.method)) {
			assertEquals(c.body, "{}", `${c.method} ${c.path}`);
		}
	}
});

test("api-parity: the replay is signed as Stripe signs, HMAC-SHA256 over t.payload", async () => {
	const payload = '{"id":"evt_x","type":"rt5.parity_probe"}';
	const secret = "whsec_XXXX-XXXX";
	const at = 1_765_000_000;
	const expected = createHmac("sha256", secret).update(`${at}.${payload}`).digest("hex");
	assertEquals(await stripeSignature(payload, secret, at), `t=${at},v1=${expected}`);
});

// #endregion
