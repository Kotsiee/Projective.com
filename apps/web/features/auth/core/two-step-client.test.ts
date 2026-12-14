import { assertEquals } from "@std/assert";
import type { StepUpAskReason } from "@projective/types/auth";
import { runWithStepUp } from "./two-step-client.ts";
import { test } from "@projective/testing";

/**
 * two-step-client_test — `runWithStepUp`, the one helper the six sensitive actions share (Decision
 * #729): it asks only on a `stepUp` answer, passes the reason to the dialog, and retries exactly once.
 */

interface Answer {
	ok: boolean;
	message?: string;
	stepUp?: boolean;
	reason?: string;
}

function script(answers: Answer[]) {
	let runs = 0;
	const asked: StepUpAskReason[] = [];
	return {
		action: () => Promise.resolve(answers[Math.min(runs++, answers.length - 1)]),
		dialog: (verified: boolean) => (reason: StepUpAskReason) => {
			asked.push(reason);
			return Promise.resolve(verified);
		},
		runs: () => runs,
		asked,
	};
}

test("runWithStepUp: an answer that asks nothing is returned as is", async () => {
	const s = script([{ ok: false, message: "Refused." }]);
	const res = await runWithStepUp(s.action, s.dialog(true));
	assertEquals(res.message, "Refused.");
	assertEquals(s.runs(), 1);
	assertEquals(s.asked, []);
});

test("runWithStepUp: a code verified retries once and answers the retry", async () => {
	const s = script([{ ok: false, stepUp: true, reason: "step_up_required" }, { ok: true }]);
	const res = await runWithStepUp(s.action, s.dialog(true));
	assertEquals(res.ok, true);
	assertEquals(s.runs(), 2);
	assertEquals(s.asked, ["step_up_required"]);
});

test("runWithStepUp: a dismissed dialog answers the first refusal", async () => {
	const s = script([{ ok: false, stepUp: true, message: "Enter a code." }, { ok: true }]);
	const res = await runWithStepUp(s.action, s.dialog(false));
	assertEquals(res.message, "Enter a code.");
	assertEquals(s.runs(), 1);
});

test("runWithStepUp: two_step_required opens the dialog in that state", async () => {
	const s = script([{ ok: false, stepUp: true, reason: "two_step_required" }]);
	await runWithStepUp(s.action, s.dialog(false));
	assertEquals(s.asked, ["two_step_required"]);
});

test("runWithStepUp: MFA1's bare stepUp means a code, and a second ask is not looped", async () => {
	const s = script([{ ok: false, stepUp: true }, { ok: false, stepUp: true, message: "Again." }]);
	const res = await runWithStepUp(s.action, s.dialog(true));
	assertEquals(s.asked, ["step_up_required"]);
	assertEquals(s.runs(), 2);
	assertEquals(res.message, "Again.");
});
