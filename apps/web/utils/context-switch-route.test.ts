import { assert, assertEquals } from "@std/assert";
import { stub } from "@std/testing/mock";
import type { UserContext } from "@projective/types/auth";
import { fail, ok } from "@server/services/ServiceResult.ts";
import { AuthBackendService } from "@server/services/auth/AuthBackendService.ts";
import { ContextBackendService } from "@server/services/context/ContextBackendService.ts";
import { handler as switchRoute } from "../routes/api/context/switch.ts";
import type { State } from "./state.ts";
import { test } from "@projective/testing";

/**
 * `POST /api/context/switch` (IDENTITY LOW1 item 2, IW-L4): what the thin route refuses on its own
 * (a guest, a payload that fails `SwitchContextInputSchema`), how a service refusal reaches the body
 * (status, message and the field-keyed `contextId` error, and no `claimsStale`), and `claimsStale`
 * when the session cannot be renewed. The re-issue with rotated cookies, and a refused or unavailable
 * GoTrue, are pinned in `session-reissue.test.ts`.
 */

// #region Harness
type Handler = (ctx: unknown) => Response | Promise<Response>;

const ALICE = { userId: "u-alice", contextType: "personal", contextId: "u-alice" } as UserContext;
const SIGNED_IN = "sb-access-token=alice-access; sb-refresh-token=alice-refresh";
const NO_REFRESH = "sb-access-token=alice-access";

interface Answer {
	status: number;
	body: Record<string, unknown> | null;
	cookies: string[];
}

async function post(
	body: string | undefined,
	init: { state?: State; cookie?: string } = {},
): Promise<Answer> {
	const url = new URL("https://app.example.test/api/context/switch");
	const headers: Record<string, string> = { "content-type": "application/json" };
	if (init.cookie) headers.cookie = init.cookie;
	const req = new Request(url, { method: "POST", headers, body });
	const res = await (switchRoute as unknown as Record<string, Handler>).POST({
		req,
		url,
		params: {},
		state: init.state ?? { userContext: ALICE },
	});
	const text = await res.text();
	return {
		status: res.status,
		body: text ? JSON.parse(text) : null,
		cookies: res.headers.getSetCookie(),
	};
}

const json = (value: unknown) => JSON.stringify(value);

/** Run `body` with the service and GoTrue stubbed, counting the calls each received. */
async function withStubs(
	service: ReturnType<typeof ContextBackendService.switchContext>,
	run: (counts: { switches: () => number; refreshes: () => number }) => Promise<void>,
): Promise<void> {
	const switchStub = stub(ContextBackendService, "switchContext", () => service);
	const refreshStub = stub(
		AuthBackendService,
		"refreshSession",
		() => Promise.resolve(fail(401, { message: "Your session has expired." })),
	);
	try {
		await run({
			switches: () => switchStub.calls.length,
			refreshes: () => refreshStub.calls.length,
		});
	} finally {
		switchStub.restore();
		refreshStub.restore();
	}
}
// #endregion

// #region Refused by the route
test("a guest is a 401 before the body is read or the service called", async () => {
	await withStubs(Promise.resolve(ok({})), async ({ switches }) => {
		for (const state of [{}, { userContext: ALICE }] as State[]) {
			// The second has a chrome context but no token: there is no session to switch.
			const res = await post(json({ contextType: "personal", contextId: null }), { state });
			assertEquals(res.status, 401);
			assertEquals(res.body?.ok, false);
		}
		assertEquals(switches(), 0);
	});
});

test("a payload that fails the schema is a 422 the service never sees", async () => {
	await withStubs(Promise.resolve(ok({})), async ({ switches }) => {
		for (
			const body of [
				json({ contextType: "agency", contextId: null }),
				json({ contextType: "team" }),
				json({ contextType: "team", contextId: "x".repeat(65) }),
				"not json",
				undefined,
			]
		) {
			const res = await post(body, { cookie: SIGNED_IN });
			assertEquals(res.status, 422, String(body));
			assertEquals(res.body?.message, "Invalid context switch.");
		}
		assertEquals(switches(), 0);
	});
});
// #endregion

// #region Refusals from the service
test("a target that is not a row id is the service's 404 on contextId, with no re-issue", async () => {
	const stubbed = stub(
		AuthBackendService,
		"refreshSession",
		() => Promise.resolve(fail(401, { message: "Your session has expired." })),
	);
	try {
		// The real service: it refuses this before any database call.
		const res = await post(json({ contextType: "team", contextId: "north-loop" }), {
			cookie: SIGNED_IN,
		});
		assertEquals(res.status, 404);
		assertEquals(res.body?.errors, { contextId: "That workspace doesn't exist." });
		assertEquals(res.body?.claimsStale, undefined);
		assertEquals(stubbed.calls.length, 0);
	} finally {
		stubbed.restore();
	}
});

test("a membership refusal reaches the body as the service mapped it", async () => {
	const refusal = fail(403, {
		message: "You are not an active member of this team.",
		errors: { contextId: "You are not an active member of this team." },
	});
	await withStubs(Promise.resolve(refusal), async ({ refreshes }) => {
		const res = await post(json({ contextType: "personal", contextId: null }), {
			cookie: SIGNED_IN,
		});
		assertEquals(res.status, 403);
		assertEquals(res.body?.ok, false);
		assertEquals(res.body?.message, "You are not an active member of this team.");
		assertEquals(res.body?.errors, { contextId: "You are not an active member of this team." });
		assertEquals(res.body?.claimsStale, undefined);
		assertEquals(res.cookies, []);
		assertEquals(refreshes(), 0);
	});
});

test("the service is handed the session's token, never one from the body", async () => {
	const switchStub = stub(
		ContextBackendService,
		"switchContext",
		() => Promise.resolve(fail(403, { message: "No." })),
	);
	try {
		await post(json({ contextType: "personal", contextId: null, accessToken: "forged" }), {
			cookie: SIGNED_IN,
		});
		assertEquals(switchStub.calls.length, 1);
		const [input, request] = switchStub.calls[0].args;
		assertEquals(input, { contextType: "personal", contextId: null });
		assertEquals(request.accessToken, "alice-access");
		assertEquals(request.context.userId, "u-alice");
	} finally {
		switchStub.restore();
	}
});
// #endregion

// #region claimsStale
test("a switch with no refresh cookie succeeds but says the claims are stale", async () => {
	await withStubs(
		Promise.resolve(ok({}, { message: "Now acting personally." })),
		async (counts) => {
			const res = await post(json({ contextType: "personal", contextId: null }), {
				cookie: NO_REFRESH,
			});
			assertEquals(res.status, 200);
			assertEquals(res.body?.ok, true);
			assertEquals(res.body?.claimsStale, true);
			assertEquals(res.cookies, []);
			assertEquals(counts.switches(), 1);
			// Nothing to renew with, so GoTrue is never asked.
			assertEquals(counts.refreshes(), 0);
		},
	);
});

test("a switch whose renewal is refused succeeds with claimsStale and the old cookies", async () => {
	await withStubs(Promise.resolve(ok({})), async ({ refreshes }) => {
		const res = await post(json({ contextType: "personal", contextId: null }), {
			cookie: SIGNED_IN,
		});
		assert(res.body?.ok);
		assertEquals(res.body?.claimsStale, true);
		assertEquals(res.cookies, []);
		assertEquals(refreshes(), 1);
	});
});
// #endregion
