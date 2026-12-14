import { assertEquals } from "@std/assert";
import { AUDIT_PACK_REFUSALS } from "@projective/types/legal";
import { auditPackFailure } from "./audit-pack-refusals.ts";
import { test } from "@projective/testing";

/**
 * What a person reads when an audit pack door refuses (LEGAL LG5, Decision #646): every refusal the
 * doors raise has its own status and words, a rate limit carries when the next may be filed, and
 * anything else is an outage, never a refusal.
 */

test("every refusal the doors raise has its own status and words", () => {
	for (const code of AUDIT_PACK_REFUSALS) {
		const result = auditPackFailure({ code: "P0001", message: code });
		assertEquals(result.ok, false);
		assertEquals((result.details as { refusal?: string }).refusal, code);
		if (!result.message || result.status >= 500) throw new Error(`${code} has no refusal copy`);
	}
});

test("the statuses a page acts on", () => {
	assertEquals(auditPackFailure({ code: "P0001", message: "reauth_required" }).status, 403);
	assertEquals(auditPackFailure({ code: "42501", message: "minor_refused" }).status, 403);
	assertEquals(auditPackFailure({ code: "42501", message: "not_party" }).status, 403);
	assertEquals(auditPackFailure({ code: "P0001", message: "already_pending" }).status, 409);
	assertEquals(auditPackFailure({ code: "22023", message: "side_invalid" }).status, 400);
});

test("a rate limit says when the next may be filed", () => {
	const result = auditPackFailure({
		code: "P0001",
		message: "rate_limited",
		details: "2026-12-01T16:00:00+00:00",
	});
	assertEquals(result.status, 429);
	assertEquals(result.details, { refusal: "rate_limited", retryAt: "2026-12-01T16:00:00+00:00" });
});

test("no session is a 401; anything else is an outage", () => {
	assertEquals(auditPackFailure({ code: "28000", message: "not_authenticated" }).status, 401);
	const outage = auditPackFailure({ code: "XX000", message: "connection reset" });
	assertEquals(outage.status, 503);
	assertEquals((outage.details as { reason: string }).reason, "connection reset");
});
