import { assertEquals } from "@std/assert";
import { isStaleBearer } from "./stale-bearer.ts";
import { test } from "@projective/testing";

test("isStaleBearer: PostgREST's stale-token answers survive our own wrapping", () => {
	for (
		const message of [
			"projects.projects slug read failed: JWT expired",
			"PGRST301",
			"No suitable key or wrong key type",
			"JWSError JWSInvalidSignature",
			"invalid claim: missing sub claim",
			"jwt malformed",
		]
	) {
		assertEquals(isStaleBearer(message), true, message);
	}
});

test("isStaleBearer: a database that is down, or a rule, is not a session problem", () => {
	for (
		const message of [
			"projects.projects read failed: TypeError: fetch failed",
			"permission denied for table projects",
			"duplicate key value violates unique constraint",
			"",
		]
	) {
		assertEquals(isStaleBearer(message), false, message);
	}
});
