/**
 * deep-link — the ticket deep link's one key, one board address and one exclusion set
 * (`deep-link.ts`, Decision #338 ruling P5 (e)), held to a fixture. The public layout branches on
 * `AUTH_ROUTES` and `LANDING_ROUTES`; the exclusion set is built from them, so a page the layout
 * renders without a ticket host can never be one the link is allowed to open on.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	AUTH_ROUTES,
	LANDING_ROUTES,
	TICKET_LINK_EXCLUDED,
	TICKET_PARAM,
	ticketDeepLinkAllowed,
	ticketHref,
} from "./deep-link.ts";
import { provenanceHref } from "./linked.ts";
import { test } from "@projective/testing";

// #region The address
test("the key is tkv", () => {
	assertEquals(TICKET_PARAM, "tkv");
});

test("ticketHref: the ticket on its engagement's board, or the board itself", () => {
	assertEquals(
		ticketHref("prj-abcdefghjk", "tkt-abcdefghjk"),
		"/projects/prj-abcdefghjk/board?tkv=tkt-abcdefghjk",
	);
	assertEquals(ticketHref("prj-abcdefghjk", null), "/projects/prj-abcdefghjk/board");
	assertEquals(
		ticketHref("a b", "c&d"),
		"/projects/a%20b/board?tkv=c%26d",
		"both slugs are encoded",
	);
});

test("a provenance back-link to a ticket is ticketHref", () => {
	const pipeline = { slug: "prj-abcdefghjk", title: "Rebrand" };
	const ticket = { slug: "tkt-abcdefghjk", title: "Logo" };
	assertEquals(
		provenanceHref({ pipeline, ticket } as never),
		ticketHref(pipeline.slug, ticket.slug),
	);
});
// #endregion

// #region Where it may open
/** Path → may a `?tkv=` open the modal there. */
const ROWS: readonly [string, boolean][] = [
	["/", false],
	["/about", false],
	["/features", false],
	["/features/", false],
	["/help", false],
	["/help/payments", false],
	["/share/abc123", false],
	["/login", false],
	["/join", false],
	["/join/", false],
	["/forgot-password", false],
	["/verify", false],
	["/verify/confirm", false],
	["/checkout/details", false],
	["/checkout/payment", false],
	["/checkout", true],
	["/checkout/confirmation", true],
	["/projects/prj-abcdefghjk/board", true],
	["/explore", true],
	["/messages/dm-ivy", true],
	["/helpdesk", true],
	["/aboutus", true],
	["/featuresx", true],
];

for (const [path, allowed] of ROWS) {
	test(`ticketDeepLinkAllowed("${path}") is ${allowed}`, () => {
		assertEquals(ticketDeepLinkAllowed(path), allowed);
	});
}

test("every auth and landing route refuses the link", () => {
	for (const path of [...AUTH_ROUTES, ...LANDING_ROUTES]) {
		assertFalse(ticketDeepLinkAllowed(path), path);
	}
	for (const path of LANDING_ROUTES) assert(TICKET_LINK_EXCLUDED.exact.has(path), path);
	for (const path of AUTH_ROUTES) assert(TICKET_LINK_EXCLUDED.prefixes.includes(path), path);
});
// #endregion
