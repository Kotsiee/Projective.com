import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
	holdSessionCookie,
	needsTwoStep,
	owesTwoStep,
	readHeldSession,
	releaseSessionCookie,
	TWO_STEP_PENDING_COOKIE,
	twoStepActor,
	twoStepHref,
} from "./two-step-signin.ts";
import type { State } from "@web/utils/state.ts";
import { test } from "@projective/testing";

/**
 * The sign-in code step (Decision #612 (C)): a session whose owner uses two-step verification is
 * held, in a cookie only `/api/auth/mfa/*` receives, until its code is given.
 */

// #region Harness
function token(claims: Record<string, unknown>): string {
	const part = (value: unknown) =>
		btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
	return `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}.sig`;
}

const ENROLLED_AAL1 = token({
	sub: "u-1",
	aal: "aal1",
	app_metadata: { active_context: { type: "personal", twoStep: true } },
});
const ENROLLED_AAL2 = token({
	sub: "u-1",
	aal: "aal2",
	app_metadata: { active_context: { type: "personal", twoStep: true } },
});
const PLAIN_AAL1 = token({
	sub: "u-2",
	aal: "aal1",
	app_metadata: { active_context: { type: "personal" } },
});

function requestWith(cookie: string): Request {
	return new Request("http://localhost:3000/api/auth/mfa/verify", { headers: { cookie } });
}
// #endregion

test("two-step sign-in: only an enrolled person's aal1 session is held", () => {
	assertEquals(needsTwoStep(ENROLLED_AAL1), true);
	assertEquals(needsTwoStep(ENROLLED_AAL2), false);
	assertEquals(needsTwoStep(PLAIN_AAL1), false);
	assertEquals(needsTwoStep("opaque-stub-token"), false);
	assertEquals(needsTwoStep(undefined), false);
});

test("two-step sign-in: a held session round-trips, and only the factor routes receive it", () => {
	const req = new Request("http://localhost:3000/api/auth/login");
	const set = holdSessionCookie(req, {
		accessToken: ENROLLED_AAL1,
		refreshToken: "r-1",
		expiresIn: 3600,
		remember: false,
	});
	assert(set.startsWith(`${TWO_STEP_PENDING_COOKIE}=`));
	assertStringIncludes(set, "Path=/api/auth/mfa; HttpOnly; SameSite=Strict; Max-Age=600");
	assertEquals(set.includes(ENROLLED_AAL1), false);
	const value = set.slice(TWO_STEP_PENDING_COOKIE.length + 1, set.indexOf(";"));
	const held = readHeldSession(requestWith(`${TWO_STEP_PENDING_COOKIE}=${value}`));
	assertEquals(held, {
		accessToken: ENROLLED_AAL1,
		refreshToken: "r-1",
		expiresIn: 3600,
		remember: false,
	});
	assertStringIncludes(releaseSessionCookie(req), "Max-Age=0");
	assertEquals(readHeldSession(requestWith(`${TWO_STEP_PENDING_COOKIE}=not-base64!`)), null);
});

test("two-step sign-in: the factor routes act as the held session when there is one", () => {
	const req = new Request("http://localhost:3000/api/auth/mfa/factors");
	const set = holdSessionCookie(req, { accessToken: ENROLLED_AAL1, refreshToken: "r-1" });
	const value = set.slice(TWO_STEP_PENDING_COOKIE.length + 1, set.indexOf(";"));
	const { actor, held } = twoStepActor({
		req: requestWith(`sb-access-token=${PLAIN_AAL1}; ${TWO_STEP_PENDING_COOKIE}=${value}`),
		state: {} as State,
	});
	assertEquals(held?.accessToken, ENROLLED_AAL1);
	assertEquals([actor.userId, actor.accessToken], ["u-1", ENROLLED_AAL1]);

	const plain = twoStepActor({
		req: requestWith(`sb-access-token=${PLAIN_AAL1}`),
		state: {} as State,
	});
	assertEquals([plain.held, plain.actor.userId], [null, "u-2"]);
});

test("two-step sign-in: an old aal1 session of an enrolled person owes its code; the step keeps redirectTo", () => {
	assertEquals(owesTwoStep({ twoStep: true, aal: "aal1" } as never), true);
	assertEquals(owesTwoStep({ twoStep: true, aal: "aal2" } as never), false);
	// A stub session's token says nothing: no gate.
	assertEquals(owesTwoStep({ twoStep: true } as never), false);
	assertEquals(owesTwoStep({ aal: "aal1" } as never), false);
	assertEquals(
		twoStepHref("/wallet?tab=payouts"),
		"/login?step=two-step&redirectTo=%2Fwallet%3Ftab%3Dpayouts",
	);
});
