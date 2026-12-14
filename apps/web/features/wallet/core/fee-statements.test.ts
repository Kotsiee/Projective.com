import { assert, assertEquals, assertFalse } from "@std/assert";
import { FEE_STATEMENT_PATH, feeStatementLinks, hasFeeStatements } from "./fee-statements.ts";
import { test } from "@projective/testing";

/**
 * The platform fee statement links (LEGAL LG8, Decision #649): a personal or team wallet has one per
 * month, newest first, under the finance PDF doors; a business or enterprise vault has none.
 */

const TEAM = "team:7c1f0a2e-5b3d-4e6f-8a9b-0c1d2e3f4a5b";

test("the current month and the two before it, newest first, across a year end", () => {
	const links = feeStatementLinks("personal", new Date("2027-01-15T12:00:00Z"))!;
	assertEquals(links.map((l) => [l.month, l.label]), [
		["2027-01", "January 2027"],
		["2026-12", "December 2026"],
		["2026-11", "November 2026"],
	]);
	assertEquals(links[0].href, "/api/finance/fee-statements/2027-01/pdf?w=personal");
});

test("a team wallet's links carry the team, and every link passes the download guard", () => {
	const links = feeStatementLinks(TEAM, new Date("2026-12-01T00:00:00Z"))!;
	assertEquals(links[0].href, `/api/finance/fee-statements/2026-12/pdf?w=team%3A${TEAM.slice(5)}`);
	for (const link of links) assert(FEE_STATEMENT_PATH.test(link.href), link.href);
});

test("a business or enterprise vault is charged no platform fee, so it has no statement", () => {
	assertFalse(hasFeeStatements("business:7c1f0a2e-5b3d-4e6f-8a9b-0c1d2e3f4a5b"));
	assertFalse(hasFeeStatements("aggregate"));
	assertEquals(feeStatementLinks("enterprise:7c1f0a2e-5b3d-4e6f-8a9b-0c1d2e3f4a5b", new Date()), null);
	assertFalse(FEE_STATEMENT_PATH.test("/api/finance/fee-statements/2026-13/pdf?w=personal"));
	assertFalse(FEE_STATEMENT_PATH.test("/api/finance/fee-statements/2026-12/pdf?w=business%3Ax"));
});
