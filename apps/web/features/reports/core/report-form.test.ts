import { assert, assertEquals } from "@std/assert";
import { PERSON_REPORT_REASONS, REPORT_SUBJECT_TYPES } from "@projective/types/ops";
import {
	canReport,
	fileOutcome,
	refusalMessage,
	REPORT_NOUN,
	REPORT_REASON_OPTIONS,
} from "./report-form.ts";
import { test } from "@projective/testing";

// #region What can be reported
test("report-form: the dialog offers exactly the person reasons, labelled, in order (#533)", () => {
	assertEquals(REPORT_REASON_OPTIONS.map((o) => o.value), [...PERSON_REPORT_REASONS]);
	for (const option of REPORT_REASON_OPTIONS) assert(option.label.length > 0, option.value);
	assert(!REPORT_REASON_OPTIONS.some((o) => (o.value as string) === "evasion_fragmentation"));
});

test("report-form: every subject type has a title noun", () => {
	for (const type of REPORT_SUBJECT_TYPES) assert(REPORT_NOUN[type].startsWith("this "), type);
});

test("report-form: an entry point renders only for a signed-in viewer who is not the author", () => {
	assertEquals(canReport(null, "u-author"), false);
	assertEquals(canReport(undefined, null), false);
	assertEquals(canReport("u-author", "u-author"), false);
	assertEquals(canReport("u-viewer", "u-author"), true);
	assertEquals(canReport("u-viewer", null), true);
});
// #endregion

// #region The server's answers
test("report-form: a 201 is filed and a 409 lands on the filed state as already reported", () => {
	assertEquals(fileOutcome(201, true), { kind: "filed" });
	assertEquals(fileOutcome(409, false, "dup"), { kind: "already" });
});

test("report-form: every refusal keeps the form open with a sentence, never the server's raw text", () => {
	assertEquals(fileOutcome(404, false, "We couldn't find that."), {
		kind: "refused",
		message: "We couldn't find that — it may have been removed.",
	});
	assertEquals(refusalMessage(401), "Sign in to report something.");
	assertEquals(refusalMessage(429), "You've sent a lot of reports today. Try again tomorrow.");
	assertEquals(refusalMessage(503), "Reports can't be sent right now. Try again in a moment.");
	assertEquals(refusalMessage(500), refusalMessage(503));
	assertEquals(fileOutcome(200, true).kind, "refused");
});

test("report-form: a 422 says the server's field sentence, or asks for a reason", () => {
	assertEquals(refusalMessage(422, "Choose a reason."), "Choose a reason.");
	assertEquals(refusalMessage(422), "Choose what's wrong first.");
});
// #endregion
