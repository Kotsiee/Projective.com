import { assertEquals } from "@std/assert";
import { STEP_UP_COPY, STEP_UP_WINDOW, stepUpWindowMinutes } from "@projective/types/auth";
import type { SessionAssurance } from "./access-token.ts";
import {
	hasAuthenticator,
	type StepUpFacts,
	stepUpFailure,
	stepUpReasonOf,
	stepUpRefusalOf,
	stepUpVerdict,
} from "./step-up.ts";

/**
 * step-up_test — reading `security.fn_assert_step_up`'s refusal off a PostgREST error, the route's
 * copy of its rule (Decision #729), and the recency dial's reading.
 */

// #region Mapper
Deno.test("stepUpReasonOf: the PT401 refusal names its reason by the message prefix", () => {
	for (const reason of ["step_up_required", "two_step_required", "session_revoked"] as const) {
		assertEquals(
			stepUpReasonOf({ code: "PT401", message: `${reason}: a sentence`, details: reason }),
			reason,
		);
	}
	assertEquals(
		stepUpReasonOf({ code: "PT401", message: "ERROR: step_up_required: older than 10 minutes" }),
		"step_up_required",
	);
	assertEquals(stepUpReasonOf({ code: "PT401", message: "session_revoked" }), "session_revoked");
});

Deno.test("stepUpReasonOf: DETAIL names the reason when the message does not", () => {
	assertEquals(
		stepUpReasonOf({ code: "PT401", message: "Confirm it's you.", details: "two_step_required" }),
		"two_step_required",
	);
});

Deno.test("stepUpReasonOf: anything but the helper's PT401 is not a step-up refusal", () => {
	assertEquals(stepUpReasonOf(null), null);
	assertEquals(stepUpReasonOf({ code: "42501", message: "step_up_required: no" }), null);
	assertEquals(stepUpReasonOf({ code: "PK403", message: "payout_not_ready: x" }), null);
	assertEquals(stepUpReasonOf({ code: "PT401", message: "something_else: x", details: "x" }), null);
	assertEquals(stepUpReasonOf({ code: "PT401", message: "step_up_requiredness" }), null);
});

Deno.test("stepUpFailure: a code or two-step asks in place; a revoked session does not", () => {
	assertEquals(stepUpFailure("step_up_required"), {
		status: 401,
		message: STEP_UP_COPY.step_up_required,
		details: { reason: "step_up_required", stepUp: true },
	});
	assertEquals(stepUpFailure("two_step_required").details, {
		reason: "two_step_required",
		stepUp: true,
	});
	assertEquals(stepUpFailure("session_revoked").details, { reason: "session_revoked" });
	assertEquals(stepUpRefusalOf({ code: "PT401", message: "session_revoked: gone" })?.status, 401);
	assertEquals(stepUpRefusalOf({ code: "P0001", message: "blocked" }), null);
});
// #endregion

// #region Verdict
const NOW_MS = Date.UTC(2026, 11, 11, 12, 0, 0);
const NOW_S = NOW_MS / 1000;

function facts(
	over: Omit<Partial<StepUpFacts>, "assurance"> & { assurance?: Partial<SessionAssurance> } = {},
): StepUpFacts {
	const assurance: SessionAssurance = {
		aal: "aal2",
		amr: [{ method: "password", timestamp: NOW_S - 86_400 }, {
			method: "totp",
			timestamp: NOW_S - 60,
		}],
		sessionId: "s-1",
		...over.assurance,
	};
	return {
		twoStep: true,
		windowMinutes: 10,
		nowMs: NOW_MS,
		factorlessOk: false,
		...over,
		assurance,
	};
}

Deno.test("stepUpVerdict: an aal2 session with a code inside the window goes on", () => {
	assertEquals(stepUpVerdict(facts()), null);
	const edge = facts({
		assurance: { amr: [{ method: "totp", timestamp: NOW_S - 600 }] },
	});
	assertEquals(stepUpVerdict(edge), null);
});

Deno.test("stepUpVerdict: a code older than the window asks again (a 30-day aal2 session)", () => {
	const stale = facts({ assurance: { amr: [{ method: "totp", timestamp: NOW_S - 601 }] } });
	assertEquals(stepUpVerdict(stale), "step_up_required");
	assertEquals(stepUpVerdict({ ...stale, windowMinutes: 60 }), null);
});

Deno.test("stepUpVerdict: the newest totp proof counts, and a future one (skew) is fresh", () => {
	const twice = facts({
		assurance: {
			amr: [{ method: "totp", timestamp: NOW_S - 5_000 }, {
				method: "totp",
				timestamp: NOW_S - 30,
			}],
		},
	});
	assertEquals(stepUpVerdict(twice), null);
	const ahead = facts({ assurance: { amr: [{ method: "totp", timestamp: NOW_S + 20 }] } });
	assertEquals(stepUpVerdict(ahead), null);
});

Deno.test("stepUpVerdict: an enrolled person on an aal1 session asks for a code", () => {
	const aal1 = facts({
		assurance: { aal: "aal1", amr: [{ method: "password", timestamp: NOW_S - 10 }] },
	});
	assertEquals(stepUpVerdict(aal1), "step_up_required");
	assertEquals(stepUpVerdict({ ...aal1, factorlessOk: true }), "step_up_required");
});

Deno.test("stepUpVerdict: a recent totp entry on an aal1 token is not enough", () => {
	const odd = facts({ assurance: { aal: "aal1" } });
	assertEquals(stepUpVerdict(odd), "step_up_required");
});

Deno.test("stepUpVerdict: no authenticator → turn two-step on, unless the action is factorless", () => {
	const factorless = facts({
		twoStep: false,
		assurance: { aal: "aal1", amr: [{ method: "password", timestamp: NOW_S - 10 }] },
	});
	assertEquals(stepUpVerdict(factorless), "two_step_required");
	assertEquals(stepUpVerdict({ ...factorless, factorlessOk: true }), null);
	// A token that never said reads as no authenticator when it never used one.
	assertEquals(stepUpVerdict({ ...factorless, twoStep: undefined }), "two_step_required");
});

Deno.test("hasAuthenticator: the twoStep fact, an aal2 session or a used code (Decision #743)", () => {
	const session = (over: Partial<SessionAssurance>): SessionAssurance => ({
		aal: "aal1",
		amr: [{ method: "password", timestamp: NOW_S }],
		sessionId: "s-1",
		...over,
	});
	assertEquals(hasAuthenticator(session({}), false), false);
	assertEquals(hasAuthenticator(session({}), undefined), false);
	assertEquals(hasAuthenticator(session({}), true), true);
	assertEquals(hasAuthenticator(session({ aal: "aal2", amr: [] }), false), true);
	assertEquals(
		hasAuthenticator(session({ amr: [{ method: "totp", timestamp: NOW_S - 9_999 }] }), false),
		true,
	);
});

Deno.test("stepUpVerdict: an aal2 session proves a factor even when the token's fact is absent", () => {
	const unsaid = facts({ twoStep: undefined });
	assertEquals(stepUpVerdict(unsaid), null);
	const stale = facts({
		twoStep: undefined,
		factorlessOk: true,
		assurance: { amr: [{ method: "totp", timestamp: NOW_S - 3_600 }] },
	});
	assertEquals(stepUpVerdict(stale), "step_up_required");
});
// #endregion

// #region Dial
Deno.test("stepUpWindowMinutes: an integer 1–60 is read; anything else is the default", () => {
	assertEquals(stepUpWindowMinutes(10), 10);
	assertEquals(stepUpWindowMinutes(1), 1);
	assertEquals(stepUpWindowMinutes(60), 60);
	assertEquals(stepUpWindowMinutes("15"), 15);
	for (const raw of [undefined, null, 0, 61, -5, 7.5, "abc", "", true, {}, Number.NaN]) {
		assertEquals(stepUpWindowMinutes(raw), STEP_UP_WINDOW.defaultMinutes);
	}
});
// #endregion
