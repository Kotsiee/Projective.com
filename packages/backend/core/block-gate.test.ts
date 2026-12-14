import { assertEquals } from "@std/assert";
import { NEUTRAL_BLOCK_REFUSAL } from "@projective/types/org";
import { blockRefusal, isBlockRefusal } from "./block-gate.ts";
import { test } from "@projective/testing";

test("blockRefusal: the blocker reads their own sentence, flagged blocked_by_you", () => {
	const refusal = blockRefusal({
		code: "PB403",
		hint: "blocked_by_you",
		message: "You blocked Mara Quinn. Unblock them to message them.",
	});
	assertEquals(refusal, {
		status: 403,
		message: "You blocked Mara Quinn. Unblock them to message them.",
		details: { refusal: "blocked_by_you" },
	});
});

test("blockRefusal: the other side reads the neutral sentence, flagged unavailable", () => {
	const refusal = blockRefusal({
		code: "PB403",
		hint: "unavailable",
		message: NEUTRAL_BLOCK_REFUSAL.message,
	});
	assertEquals(refusal?.status, 403);
	assertEquals(refusal?.message, "You can't message this person.");
	assertEquals(refusal?.details.refusal, "unavailable");
});

test("blockRefusal: a missing hint is neutral, an empty message gets a neutral fallback", () => {
	const refusal = blockRefusal({ code: "PB403", message: "  " });
	assertEquals(refusal?.details.refusal, "unavailable");
	assertEquals(refusal?.message, "You can't do that with this person.");
});

test("blockRefusal: any other error is not a block", () => {
	assertEquals(blockRefusal({ code: "42501", message: "nope" }), null);
	assertEquals(blockRefusal(null), null);
	assertEquals(isBlockRefusal({ code: "PB403" }), true);
	assertEquals(isBlockRefusal({ code: "PM403" }), false);
});
