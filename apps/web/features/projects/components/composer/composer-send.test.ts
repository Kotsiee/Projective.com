import { assertEquals } from "@std/assert";
import { FINANCIAL_REFUSAL_ERROR, PII_REFUSAL_ERROR } from "@projective/types/comms";
import { attachmentCapFailure, sendFailureOf } from "./composer-send.ts";
import { test } from "@projective/testing";

/**
 * A refusal's tone colours both the composer pill's border and its toast: a refused or failed send
 * (a moderation refusal included) is `danger`; a limit that refused nothing, the attachment cap, is
 * `warning`.
 */

test("sendFailureOf — a contact-detail refusal is danger, in the server's own words", () => {
	const failure = sendFailureOf("Links to messaging apps can't be shared yet.", {
		text: PII_REFUSAL_ERROR,
	});
	assertEquals(failure.tone, "danger");
	assertEquals(failure.title, "Links to messaging apps can't be shared yet.");
});

test("sendFailureOf — any other refusal is a failed send", () => {
	const failure = sendFailureOf("Too many messages — try again in a moment.");
	assertEquals(failure.tone, "danger");
	assertEquals(failure.title, "Too many messages — try again in a moment.");
	assertEquals(sendFailureOf(undefined).title, "That message could not be sent.");
});

test("attachmentCapFailure — names the cap and how many files were left out", () => {
	const one = attachmentCapFailure(10, 1);
	assertEquals(one.tone, "warning");
	assertEquals(one.title, "A message can carry up to 10 attachments.");
	assertEquals(one.detail, "1 file wasn't added — send these first, then attach the rest.");
	assertEquals(
		attachmentCapFailure(10, 3).detail,
		"3 files weren't added — send these first, then attach the rest.",
	);
});

/**
 * Decision #684: what a failed send's bubble offers. A refusal only a change to the draft can fix
 * hands the draft back (`edit`); a blocked attachment is never retried (`blocked`); anything else
 * can be sent again as it was (`retry`).
 */
test("sendFailureOf — recovery: contact and bank details are edited, never retried", () => {
	assertEquals(sendFailureOf("No contact details.", { text: PII_REFUSAL_ERROR }).recovery, "edit");
	const bank = sendFailureOf(undefined, { text: FINANCIAL_REFUSAL_ERROR });
	assertEquals(bank.recovery, "edit");
	assertEquals(bank.tone, "danger");
});

test("sendFailureOf — recovery: a blocked attachment is blocked, with its reason", () => {
	const explicit = sendFailureOf("Explicit media can't be sent.", {
		attachmentIds: "explicit_content",
	}, {
		blocked: true,
		reason: "explicit_content",
	});
	assertEquals(explicit.recovery, "blocked");
	assertEquals(explicit.blockReason, "explicit_content");
	assertEquals(explicit.detail, "Nothing was delivered.");
	assertEquals(
		sendFailureOf(undefined, { attachmentIds: "unsafe_file" }).blockReason,
		"unsafe_file",
	);
	const suggestive = sendFailureOf("Suggestive media can't be sent in a first message.", {
		attachmentIds: "suggestive_content",
	}, { blocked: true, reason: "suggestive_content" });
	assertEquals(suggestive.recovery, "blocked");
	assertEquals(suggestive.blockReason, "suggestive_content");
});

test("sendFailureOf — recovery: a block between two people is refused, in the server's words", () => {
	const neutral = sendFailureOf("You can't message this person.", undefined, {
		refusal: "unavailable",
	});
	assertEquals(neutral.recovery, "refused");
	assertEquals(neutral.title, "You can't message this person.");
	const own = sendFailureOf("You blocked Lena Müller. Unblock them to message them.", undefined, {
		refusal: "blocked_by_you",
	});
	assertEquals(own.recovery, "refused");
	assertEquals(own.title, "You blocked Lena Müller. Unblock them to message them.");
	assertEquals(
		sendFailureOf("Too many messages.", undefined, { refusal: "other" }).recovery,
		"retry",
	);
});

test("sendFailureOf — recovery: anything else is retried as it was", () => {
	assertEquals(sendFailureOf("Network error").recovery, "retry");
});
