import { assertEquals } from "@std/assert";
import { handler } from "../routes/api/auth/sso.ts";
import type { State } from "./state.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * sso-route_test — `POST /api/auth/sso` exists only while the Enterprise SSO entry is on (IDENTITY
 * SSO1; Decision #336, ruling S7 (b)). Off by default it answers 404 before reading the body; a
 * `pj.dev.sso=on` cookie opens it in development only. With `AUTH_BACKEND_LIVE` unset an admitted
 * lookup stops at the service's "not configured" note, so nothing reaches GoTrue.
 */

type Handler = (ctx: unknown) => Response | Promise<Response>;

const KEYS = ["AUTH_SSO_ENABLED", "DENO_ENV", "AUTH_BACKEND_LIVE"] as const;

async function withEnv(
	values: Partial<Record<typeof KEYS[number], string>>,
	fn: () => Promise<void>,
): Promise<void> {
	const before = KEYS.map((key) => process.env[key]);
	try {
		for (const key of KEYS) {
			const value = values[key];
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		await fn();
	} finally {
		KEYS.forEach((key, i) => {
			const value = before[i];
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		});
	}
}

let address = 0;
function post(body: unknown, cookie?: string) {
	const url = new URL("https://app.example.test/api/auth/sso");
	const headers = new Headers({ "content-type": "application/json" });
	if (cookie) headers.set("cookie", cookie);
	const req = new Request(url, { method: "POST", body: JSON.stringify(body), headers });
	const state: State = {};
	return (handler as unknown as Record<string, Handler>).POST({
		req,
		url,
		params: {},
		state,
		info: { remoteAddr: { transport: "tcp", hostname: `10.9.0.${++address}`, port: 40000 } },
	});
}

const LOOKUP = { domain: "acme.com", redirectTo: "/dashboard" };

test("sso route: answers 404 while AUTH_SSO_ENABLED is unset, whatever the body", async () => {
	await withEnv({}, async () => {
		for (const body of [LOOKUP, { domain: "" }, null]) {
			const res = await post(body);
			assertEquals(res.status, 404);
			assertEquals(await res.json(), { ok: false, message: "Not found." });
		}
	});
});

test("sso route: a pj.dev.sso=on cookie is ignored outside development", async () => {
	for (const DENO_ENV of [undefined, "production", "staging"]) {
		await withEnv({ DENO_ENV }, async () => {
			const res = await post(LOOKUP, "pj.dev.sso=on");
			assertEquals(res.status, 404);
			await res.body?.cancel();
		});
	}
});

test("sso route: pj.dev.sso=on opens it in development, and =off closes it under the env", async () => {
	await withEnv({ DENO_ENV: "development" }, async () => {
		const res = await post(LOOKUP, "pj.dev.sso=on");
		assertEquals(res.status, 200);
		assertEquals((await res.json()).message, "No SSO provider is configured for acme.com yet.");
	});
	await withEnv({ DENO_ENV: "development", AUTH_SSO_ENABLED: "true" }, async () => {
		const res = await post(LOOKUP, "pj.dev.sso=off");
		assertEquals(res.status, 404);
		await res.body?.cancel();
	});
});

test("sso route: AUTH_SSO_ENABLED=true opens it and still validates the domain", async () => {
	await withEnv({ AUTH_SSO_ENABLED: "true" }, async () => {
		const bad = await post({ domain: "" });
		assertEquals(bad.status, 422);
		await bad.body?.cancel();
		const ok = await post(LOOKUP);
		assertEquals(ok.status, 200);
		await ok.body?.cancel();
	});
});
