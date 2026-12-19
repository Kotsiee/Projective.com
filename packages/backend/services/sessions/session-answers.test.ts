import { assertEquals } from "@std/assert";
import {
	type RawSessionAnswers,
	type RawSessionBooking,
	sessionAnswerFileIds,
	toSessionBookings,
} from "./workspace-model.ts";
import { fixtureSessionAnswers } from "./session-fixtures.ts";
import { test } from "@projective/testing";

/**
 * The host's read of each booking's answers (MK-55, Decision #752): `projects.get_session_answers`
 * mapped onto `SessionWorkspace.bookings`. The definer masks; these pin the mapping only.
 */

const FILE = "11111111-1111-4111-8111-111111111111";

const questions = [
	{ id: "goal", kind: "textarea", label: "Your goal", required: true, options: [] },
	{
		id: "level",
		kind: "select",
		label: "Your level",
		options: [{ value: "new", label: "New to it" }, { value: "practising", label: "Practising" }],
	},
	{ id: "brief", kind: "file", label: "Your brief" },
	{ id: "broken", kind: "no-such-kind", label: "A question this build cannot read" },
];

const row = (over: Partial<RawSessionBooking> = {}): RawSessionBooking => ({
	membership_id: "00000000-0000-4000-8000-000000000001",
	cohort_id: "00000000-0000-4000-8000-0000000000c1",
	name: "Ana Ruiz",
	handle: "ana-ruiz",
	seats: 2,
	status: "active",
	booked_at: "2026-10-03T10:00:00Z",
	sponsor_membership_id: null,
	withheld: false,
	answers: {
		level: "practising",
		goal: "Ship it. Mail [email hidden]",
		brief: [{ fileId: FILE, name: "[email hidden].pdf" }, { fileId: null, name: "Notes.pdf" }],
		broken: "kept out",
	},
	...over,
});

test("each question the listing asks, in its order, with the answer in words", () => {
	const [b] = toSessionBookings({ questions, bookings: [row()] }, new Map([[FILE, "/files/f-1"]]));
	assertEquals(b.answers, [
		{ label: "Your goal", value: "Ship it. Mail [email hidden]" },
		{ label: "Your level", value: "Practising" },
		{
			label: "Your brief",
			value: "[email hidden].pdf, Notes.pdf",
			files: [{ name: "[email hidden].pdf", href: "/files/f-1" }, {
				name: "Notes.pdf",
				href: null,
			}],
		},
	]);
	assertEquals(b.bookedAt, "2026-10-03T10:00:00.000Z");
	assertEquals([b.name, b.handle, b.seats, b.sharedBy, b.withheld], [
		"Ana Ruiz",
		"ana-ruiz",
		2,
		null,
		false,
	]);
});

test("a seat claimed through a link names its buyer and shows no answers of its own", () => {
	const raw: RawSessionAnswers = {
		questions,
		bookings: [
			row(),
			row({
				membership_id: "00000000-0000-4000-8000-000000000002",
				name: null,
				handle: "ben-ode",
				seats: 1,
				sponsor_membership_id: "00000000-0000-4000-8000-000000000001",
			}),
		],
	};
	const [, claimed] = toSessionBookings(raw);
	assertEquals([claimed.name, claimed.sharedBy, claimed.answers], ["@ben-ode", "Ana Ruiz", []]);
});

test("a withheld holder shows no answers; an unknown status and a bad date are dropped", () => {
	const out = toSessionBookings({
		questions,
		bookings: [
			row({ withheld: true }),
			row({ membership_id: "00000000-0000-4000-8000-000000000003", status: "cancelled" }),
			row({ membership_id: "00000000-0000-4000-8000-000000000004", booked_at: "not a date" }),
		],
	});
	assertEquals(out.length, 1);
	assertEquals([out[0].withheld, out[0].answers], [true, []]);
});

test("a booking made before the questions changed is read against the questions it was asked", () => {
	const asked = [{ id: "goal", kind: "text", label: "What you hoped to learn", options: [] }];
	const [then, now] = toSessionBookings({
		questions,
		bookings: [
			row({ questions: asked, answers: { goal: "Basics", level: "new" } }),
			row({ membership_id: "00000000-0000-4000-8000-000000000005", answers: { goal: "More" } }),
		],
	});
	assertEquals(then.answers, [{ label: "What you hoped to learn", value: "Basics" }]);
	assertEquals(now.answers, [{ label: "Your goal", value: "More" }]);
});

test("no read, no bookings; the file ids the answers carry, once each", () => {
	assertEquals(toSessionBookings(null), []);
	assertEquals(sessionAnswerFileIds({ questions, bookings: [row(), row()] }), [FILE]);
	assertEquals(sessionAnswerFileIds(null), []);
});

test("the fixture world's answers map: three on a group session, the claimed seat under its buyer", () => {
	const group = toSessionBookings(
		fixtureSessionAnswers("prj-fixture", "group", Date.parse("2026-12-01T00:00:00Z")),
	);
	assertEquals(group.map((b) => [b.name, b.sharedBy, b.answers.length]), [
		["Ana Ruiz", null, 2],
		["Ben Ode", "Ana Ruiz", 0],
		["Chloe Park", null, 2],
	]);
	assertEquals(
		toSessionBookings(fixtureSessionAnswers("prj-fixture", "normal", Date.now())).length,
		1,
	);
});
