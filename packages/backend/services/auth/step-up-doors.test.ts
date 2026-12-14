import { assertEquals } from "@std/assert";
import { STEP_UP_COPY } from "@projective/types/auth";
import { refusalFrom } from "../workspace/live-support.ts";
import { refusalOf } from "../finance/live-payments.ts";
import { lifecycleFailure } from "../user/account-lifecycle-refusals.ts";
import { emailFailure } from "../user/emails-refusals.ts";
import { test } from "@projective/testing";

/**
 * step-up-doors_test — the six sensitive actions' door mappers (MFA2, Decision #729) all answer
 * `security.fn_assert_step_up`'s refusal with the one envelope the route guard builds: a 401, the
 * shared sentence, `details.reason`, and `details.stepUp` unless the session was revoked. The route
 * then answers it exactly as it answers its own guard (`utils/sensitive-guard.ts` `stepUpResponse`).
 */

const MAPPERS = {
	workspace: (e: { code: string; message: string; details: string }) => refusalFrom(e),
	finance: (e: { code: string; message: string; details: string }) => refusalOf(e, "begin_payout"),
	lifecycle: lifecycleFailure,
	emails: emailFailure,
};

for (const [door, map] of Object.entries(MAPPERS)) {
	test(`step-up doors: ${door} maps each PT401 reason to the guard's envelope`, () => {
		for (const reason of ["step_up_required", "two_step_required", "session_revoked"] as const) {
			const res = map({ code: "PT401", message: `${reason}: refused`, details: reason });
			assertEquals(res.status, 401);
			assertEquals(res.message, STEP_UP_COPY[reason]);
			assertEquals(
				res.details,
				reason === "session_revoked" ? { reason } : { reason, stepUp: true },
			);
		}
	});
}
