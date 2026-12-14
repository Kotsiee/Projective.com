import { assert, assertEquals } from "@std/assert";
import {
	GUEST_CONTEXT,
	STEP_UP_COPY,
	STEP_UP_HEADER,
	type UserContext,
} from "@projective/types/auth";
import { fail } from "@server/services/ServiceResult.ts";
import { setSessionGuardPortsForTesting } from "@server/services/auth/session-guard.ts";
import type { State } from "./state.ts";
import {
	requireLiveSession,
	requireSensitive,
	requireStepUp,
	stepUpResponse,
} from "./sensitive-guard.ts";
import { test } from "@projective/testing";

/**
 * sensitive-guard_test — the route half of the sensitive-action guard (MFA2, Decision #729): one
 * 401 body whether the route or the SQL door refused, the header that keeps `apiFetch` from treating
 * it as an expired token, the cookies a revoked session loses, and a guest passing through untouched.
 */

// #region Harness
const NOW_S = Math.floor(Date.now() / 1000);
const member: UserContext = { ...GUEST_CONTEXT, role: "member", userId: "u-1", twoStep: true };

/** A route context: `member` signed in with token `t`, unless `signedOut` drops the token. */
function ctx(context: UserContext = member, signedOut = false) {
	return {
		req: new Request("http://localhost/api/workspace/transfer-ownership", { method: "POST" }),
		state: { userContext: context, accessToken: signedOut ? undefined : "t" } as State,
	};
}

/** Verified claims for a session whose last code was `ageSeconds` ago; `live` scripts the DB. */
function ports(ageSeconds: number, live: "live" | "revoked" = "live") {
	setSessionGuardPortsForTesting({
		live: () => true,
		claims: () =>
			Promise.resolve({
				kind: "verified",
				payload: {
					session_id: "s-1",
					aal: "aal2",
					amr: [{ method: "totp", timestamp: NOW_S - ageSeconds }],
				},
			}),
		isLive: () => Promise.resolve(live),
		windowMinutes: () => Promise.resolve(10),
		store: () => Promise.resolve(null),
	});
}
// #endregion

// #region Answers
test("stepUpResponse: a code is asked for with stepUp, the reason and the header", async () => {
	const res = stepUpResponse(
		new Request("http://localhost/"),
		fail(401, {
			message: STEP_UP_COPY.step_up_required,
			details: { reason: "step_up_required", stepUp: true },
		}),
	);
	assert(res);
	assertEquals(res.status, 401);
	assertEquals(res.headers.get(STEP_UP_HEADER), "step_up_required");
	assertEquals(res.headers.get("set-cookie"), null);
	assertEquals(await res.json(), {
		ok: false,
		message: STEP_UP_COPY.step_up_required,
		reason: "step_up_required",
		stepUp: true,
	});
});

test("stepUpResponse: a revoked session clears the cookies and carries no stepUp", async () => {
	const res = stepUpResponse(
		new Request("http://localhost/"),
		fail(401, { message: STEP_UP_COPY.session_revoked, details: { reason: "session_revoked" } }),
	);
	assert(res);
	assertEquals(res.status, 401);
	assertEquals(res.headers.has(STEP_UP_HEADER), false);
	const cleared = res.headers.getSetCookie();
	assert(cleared.some((c) => c.startsWith("sb-access-token=;")));
	assert(cleared.some((c) => c.startsWith("sb-refresh-token=;")));
	const body = await res.json();
	assertEquals(body.reason, "session_revoked");
	assertEquals("stepUp" in body, false);
});

test("stepUpResponse: any other result is left to the route's own mapper", () => {
	const req = new Request("http://localhost/");
	assertEquals(stepUpResponse(req, { ok: true, status: 200, data: {} }), null);
	assertEquals(stepUpResponse(req, fail(401, { message: "Your session has expired." })), null);
	assertEquals(
		stepUpResponse(req, fail(403, { message: "No.", details: { reason: "step_up_required" } })),
		null,
	);
	assertEquals(
		stepUpResponse(req, fail(401, { message: "x", details: { reason: "other" } })),
		null,
	);
});
// #endregion

// #region Guards
test("requireSensitive: a live session with a fresh code goes on", async () => {
	ports(60);
	try {
		assertEquals(await requireSensitive(ctx()), null);
	} finally {
		setSessionGuardPortsForTesting(null);
	}
});

test("requireSensitive: a stale code asks; requireLiveSession alone does not", async () => {
	ports(3_600);
	try {
		const asked = await requireSensitive(ctx());
		assertEquals(asked?.status, 401);
		assertEquals(asked?.headers.get(STEP_UP_HEADER), "step_up_required");
		assertEquals(await requireLiveSession(ctx()), null);
		assertEquals((await requireStepUp(ctx()))?.status, 401);
	} finally {
		setSessionGuardPortsForTesting(null);
	}
});

test("requireSensitive: a revoked session answers before any code is asked for", async () => {
	ports(3_600, "revoked");
	try {
		const res = await requireSensitive(ctx());
		assertEquals(res?.status, 401);
		assertEquals((await res!.json()).reason, "session_revoked");
		assert(res!.headers.getSetCookie().length >= 2);
	} finally {
		setSessionGuardPortsForTesting(null);
	}
});

test("requireSensitive: a factorless person goes on only where the action allows it", async () => {
	setSessionGuardPortsForTesting({
		live: () => true,
		claims: () =>
			Promise.resolve({
				kind: "verified",
				payload: {
					session_id: "s-1",
					aal: "aal1",
					amr: [{ method: "password", timestamp: NOW_S }],
				},
			}),
		isLive: () => Promise.resolve("live"),
		windowMinutes: () => Promise.resolve(10),
		store: () => Promise.resolve(null),
	});
	const factorless: UserContext = { ...member, twoStep: false };
	try {
		const strict = await requireSensitive(ctx(factorless));
		assertEquals(strict?.headers.get(STEP_UP_HEADER), "two_step_required");
		assertEquals(await requireSensitive(ctx(factorless), { factorlessOk: true }), null);
	} finally {
		setSessionGuardPortsForTesting(null);
	}
});

test("requireSensitive: a guest passes through to the route's own signed-out answer", async () => {
	let asked = false;
	setSessionGuardPortsForTesting({
		claims: () => {
			asked = true;
			return Promise.resolve({ kind: "invalid" });
		},
	});
	try {
		assertEquals(await requireSensitive(ctx(GUEST_CONTEXT, true)), null);
		assertEquals(await requireSensitive(ctx(member, true)), null);
		assertEquals(asked, false);
	} finally {
		setSessionGuardPortsForTesting(null);
	}
});
// #endregion
