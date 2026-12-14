import { assertEquals } from "@std/assert";
import { callSafetyNode, safetyNodeConfig, usableNodeToken, usableNodeUrl } from "./safety-node.ts";
import { test } from "@projective/testing";

const TOKEN = "a".repeat(64);

// #region The placeholder rule (EPI §3.2)
test("usableNodeUrl — an http(s) origin is usable; the placeholder, a path or credentials are absent", () => {
	assertEquals(usableNodeUrl("http://127.0.0.1:8443"), "http://127.0.0.1:8443");
	assertEquals(usableNodeUrl("https://safety.internal:8443/"), "https://safety.internal:8443");
	assertEquals(usableNodeUrl(" https://safety.internal:8443 "), "https://safety.internal:8443");
	assertEquals(usableNodeUrl(undefined), null);
	assertEquals(usableNodeUrl(""), null);
	assertEquals(usableNodeUrl("XXXX-XXXX"), null);
	assertEquals(usableNodeUrl("safety.internal:8443"), null);
	assertEquals(usableNodeUrl("ftp://safety.internal"), null);
	assertEquals(usableNodeUrl("https://safety.internal:8443/v1"), null);
	assertEquals(usableNodeUrl("https://user:pw@safety.internal:8443"), null);
	assertEquals(usableNodeUrl("https://safety.internal:8443/?x=1"), null);
});

test("usableNodeToken — at least 32 characters, no whitespace, never the placeholder", () => {
	assertEquals(usableNodeToken(TOKEN), TOKEN);
	assertEquals(usableNodeToken(` ${TOKEN} `), TOKEN);
	assertEquals(usableNodeToken(undefined), null);
	assertEquals(usableNodeToken("XXXX-XXXX"), null);
	assertEquals(usableNodeToken(`XXXX-XXXX${"a".repeat(40)}`), null);
	assertEquals(usableNodeToken("a".repeat(31)), null);
	assertEquals(usableNodeToken(`${"a".repeat(20)} ${"a".repeat(20)}`), null);
});

test("safetyNodeConfig — configured only when both settings are usable", () => {
	assertEquals(
		safetyNodeConfig({ safetyNodeUrl: "http://127.0.0.1:8443", safetyNodeToken: TOKEN }),
		{ url: "http://127.0.0.1:8443", token: TOKEN },
	);
	assertEquals(
		safetyNodeConfig({ safetyNodeUrl: "http://127.0.0.1:8443", safetyNodeToken: "XXXX-XXXX" }),
		null,
	);
	assertEquals(safetyNodeConfig({ safetyNodeUrl: "XXXX-XXXX", safetyNodeToken: TOKEN }), null);
	assertEquals(safetyNodeConfig({}), null);
});
// #endregion

// #region Requests
test("callSafetyNode — sends the bearer and a well-formed request id; no answer is null", async () => {
	const config = { url: "http://127.0.0.1:8443", token: TOKEN };
	let seen: { url: string; headers: Record<string, string> } | null = null;
	const answered = await callSafetyNode(config, {
		method: "GET",
		path: "/healthz",
		timeoutMs: 1_000,
		requestId: "abc-123",
	}, (url, init) => {
		seen = { url, headers: init.headers as Record<string, string> };
		return Promise.resolve(new Response("{}", { status: 200 }));
	});
	assertEquals(answered?.status, 200);
	assertEquals(seen!.url, "http://127.0.0.1:8443/healthz");
	assertEquals(seen!.headers.authorization, `Bearer ${TOKEN}`);
	assertEquals(seen!.headers["x-request-id"], "abc-123");

	const badId = await callSafetyNode(config, {
		method: "GET",
		path: "/healthz",
		timeoutMs: 1_000,
		requestId: "not ok!",
	}, (_url, init) => {
		assertEquals((init.headers as Record<string, string>)["x-request-id"], undefined);
		return Promise.resolve(new Response("{}"));
	});
	assertEquals(badId?.status, 200);

	const refused = await callSafetyNode(config, {
		method: "GET",
		path: "/healthz",
		timeoutMs: 1_000,
	}, () => Promise.reject(new TypeError("connection refused")));
	assertEquals(refused, null);
});
// #endregion
