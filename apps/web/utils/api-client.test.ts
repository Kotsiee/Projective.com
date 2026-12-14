import { assertEquals } from "@std/assert";
import { apiFetch } from "./api-client.ts";
import { BACKGROUND_HEADER } from "./offline.ts";
import { STEP_UP_HEADER } from "@projective/types/auth";
import { test } from "@projective/testing";

/**
 * api-client_test — the 401 → refresh → retry interceptor against a scripted `fetch` and a fake
 * `location`. The case that matters: a refresh the server could not ANSWER (503) must not send the
 * reader to `/login`, because their session may be perfectly good.
 */

// #region Harness
interface Scene {
	status: number;
	navigatedTo: string | null;
	calls: string[];
}

async function scene(refreshStatus: number, retryStatus = 200, init?: RequestInit): Promise<Scene> {
	const g = globalThis as { location?: unknown };
	const hadLocation = "location" in g;
	const prevLocation = g.location;
	const realFetch = globalThis.fetch;
	const calls: string[] = [];
	let navigatedTo: string | null = null;
	let dataCalls = 0;

	g.location = {
		pathname: "/projects",
		search: "?tab=board",
		set href(value: string) {
			navigatedTo = value;
		},
	};
	globalThis.fetch = (input: string | URL | Request) => {
		const path = String(input);
		calls.push(path);
		if (path === "/api/auth/refresh") {
			return Promise.resolve(new Response(null, { status: refreshStatus }));
		}
		dataCalls += 1;
		return Promise.resolve(new Response(null, { status: dataCalls === 1 ? 401 : retryStatus }));
	};
	try {
		const res = await apiFetch("/api/projects/list", init);
		return { status: res.status, navigatedTo, calls };
	} finally {
		globalThis.fetch = realFetch;
		if (hadLocation) g.location = prevLocation;
		else delete g.location;
	}
}
// #endregion

test("apiFetch: a renewed session retries the original request", async () => {
	const { status, navigatedTo, calls } = await scene(200);
	assertEquals(status, 200);
	assertEquals(navigatedTo, null);
	assertEquals(calls, ["/api/projects/list", "/api/auth/refresh", "/api/projects/list"]);
});

test("apiFetch: a refused refresh routes to sign-in with the return path", async () => {
	const { status, navigatedTo } = await scene(401);
	assertEquals(status, 401);
	assertEquals(navigatedTo, `/login?redirectTo=${encodeURIComponent("/projects?tab=board")}`);
});

test("apiFetch: a background request with a refused refresh stays on the page", async () => {
	const { status, navigatedTo, calls } = await scene(401, 200, {
		headers: { [BACKGROUND_HEADER]: "1" },
	});
	assertEquals(status, 401);
	assertEquals(navigatedTo, null);
	assertEquals(calls, ["/api/projects/list", "/api/auth/refresh"]);
});

test("apiFetch: an unavailable refresh keeps the reader where they are", async () => {
	const { status, navigatedTo, calls } = await scene(503);
	assertEquals(status, 401);
	assertEquals(navigatedTo, null);
	assertEquals(calls, ["/api/projects/list", "/api/auth/refresh"]);
});

test("apiFetch: a step-up 401 is a question for the person, never a refresh or a sign-in", async () => {
	const g = globalThis as { location?: unknown };
	const hadLocation = "location" in g;
	const prevLocation = g.location;
	const realFetch = globalThis.fetch;
	const calls: string[] = [];
	let navigatedTo: string | null = null;
	g.location = {
		pathname: "/wallet",
		search: "",
		set href(value: string) {
			navigatedTo = value;
		},
	};
	globalThis.fetch = (input: string | URL | Request) => {
		calls.push(String(input));
		return Promise.resolve(
			Response.json({ ok: false, stepUp: true, reason: "step_up_required" }, {
				status: 401,
				headers: { [STEP_UP_HEADER]: "step_up_required" },
			}),
		);
	};
	try {
		const res = await apiFetch("/api/wallet/action", { method: "POST", body: "{}" });
		assertEquals(res.status, 401);
		assertEquals((await res.json()).stepUp, true);
		assertEquals(calls, ["/api/wallet/action"]);
		assertEquals(navigatedTo, null);
	} finally {
		globalThis.fetch = realFetch;
		if (hadLocation) g.location = prevLocation;
		else delete g.location;
	}
});
