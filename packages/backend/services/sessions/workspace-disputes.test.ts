import { assertEquals } from "@std/assert";
import { SessionWorkspaceSchema } from "@projective/types/projects";
import { fixtureWorkspace } from "./session-fixtures.ts";
import { toSessionWorkspace } from "./workspace-model.ts";
import { test } from "@projective/testing";

/*
 * The workspace's no-show fields (Decision #212): the claims the viewer is party to and the one sitting
 * they may report. A wrong mapping would offer Report no-show to a provider or on the wrong sitting.
 */

const NOW = Date.parse("2026-10-13T12:00:00.000Z");
const PROJECT = "33333333-3333-4333-8333-333333333333";
const DISPUTE = "44444444-4444-4444-8444-444444444444";

test("an attendee's reportable sitting and claims map onto the workspace", () => {
	const raw = fixtureWorkspace(PROJECT, "prj-abcdefghjk", "normal", "attendee", NOW);
	const sitting = raw.sittings[0];
	const ws = toSessionWorkspace({
		...raw,
		claimable_sitting_id: sitting.id,
		disputes: [
			{
				id: DISPUTE,
				status: "awaiting_response",
				session_event_id: sitting.id,
				respond_by: "2026-10-15T12:00:00.000Z",
				opened_at: "2026-10-13T11:00:00.000Z",
				resolved_at: null,
				mine: true,
			},
			{
				id: PROJECT,
				status: "resolved",
				session_event_id: null,
				respond_by: null,
				opened_at: "2026-10-13T11:00:00.000Z",
				resolved_at: null,
				mine: true,
			},
		],
	}, NOW);
	assertEquals(SessionWorkspaceSchema.safeParse(ws).success, true);
	assertEquals(ws.claimable?.id, sitting.id);
	assertEquals(ws.disputes.length, 1);
	assertEquals(ws.disputes[0].status, "awaiting_response");
	assertEquals(ws.disputes[0].sessionEventId, sitting.id);
});

test("an attendee's seat reads as all they pay, the service fee once a booking; the host reads prices", () => {
	const raw = fixtureWorkspace(PROJECT, "prj-abcdefghjk", "group", "attendee", NOW);
	// A $90.00 seat and its 3.5% service fee.
	assertEquals(toSessionWorkspace(raw, NOW).funding?.amountMinor, 9_315);

	// Three seats reserved together are one hold: 3 x $90.00, and 3.5% of the $270.00.
	const reserved = {
		...raw,
		membership: null,
		hold: { id: DISPUTE, seats: 3, expires_at: "2026-10-13T12:10:00.000Z" },
	};
	const funding = toSessionWorkspace(reserved, NOW).funding;
	assertEquals([funding?.state, funding?.amountMinor], ["needs_funding", 27_945]);
	// A large booking's fee stops at the $64.00 cap.
	const dear = toSessionWorkspace({ ...reserved, seat_price_minor: 100_000 }, NOW).funding;
	assertEquals(dear?.amountMinor, 306_400);

	const host = fixtureWorkspace(PROJECT, "prj-abcdefghjk", "group", "host", NOW);
	assertEquals(toSessionWorkspace(host, NOW).funding?.amountMinor, 81_000);
});

test("a host is never offered a sitting to report, and a pre-#212 read has no claims", () => {
	const raw = fixtureWorkspace(PROJECT, "prj-abcdefghjk", "normal", "host", NOW);
	const ws = toSessionWorkspace({ ...raw, claimable_sitting_id: raw.sittings[0].id }, NOW);
	assertEquals(ws.claimable, null);
	assertEquals(ws.disputes, []);
});
