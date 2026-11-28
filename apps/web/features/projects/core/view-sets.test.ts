import { assertEquals } from "@std/assert";
import type { EngagementArchetype } from "@projective/types/projects";
import {
	CHANNEL_TAB_MATRIX,
	LANE_VIEW_MATRIX,
	laneHasView,
	type LaneTypeView,
	roomTabSet,
	typeAbsentViewTarget,
} from "./view-sets.ts";

/**
 * The one table behind the header's tabs, the lane's links and the route guard (Decision #338,
 * ruling P7). Pinned two ways: the sets themselves, as Decision #134 and the lane doc state them, and
 * the page each absent view is sent to — the engagement for a lane view, the room (by the ref it was
 * addressed with) for a tab.
 */

const SLUG = "prj-abc123def4";
const PROJECT = `/projects/${SLUG}`;
const ARCHETYPES: EngagementArchetype[] = ["task", "one_off", "pipeline", "session"];

// #region The sets
Deno.test("the lane offers the board on a pipeline only, Submissions everywhere but a session", () => {
	assertEquals(LANE_VIEW_MATRIX, {
		task: ["submissions"],
		one_off: ["timeline", "submissions"],
		pipeline: ["board", "submissions"],
		session: ["calendar"],
	});
	assertEquals(ARCHETYPES.filter((a) => laneHasView(a, "board")), ["pipeline"]);
	assertEquals(ARCHETYPES.filter((a) => !laneHasView(a, "submissions")), ["session"]);
});

Deno.test("no room of any type carries Calendar; Tasks is a pipeline stage's alone", () => {
	for (const archetype of ARCHETYPES) {
		for (const room of ["discussion", "stage", "other"] as const) {
			const set = roomTabSet(archetype, room);
			assertEquals(set.includes("calendar"), false, `${archetype}/${room}`);
			assertEquals(
				set.includes("tasks"),
				archetype === "pipeline" && room === "stage",
				`${archetype}/${room}`,
			);
		}
	}
});

Deno.test("a type with no stage channels shows Chat alone in a stage room reached by address", () => {
	assertEquals(CHANNEL_TAB_MATRIX.task.stage, null);
	assertEquals(CHANNEL_TAB_MATRIX.session.stage, null);
	assertEquals(roomTabSet("task", "stage"), ["chat"]);
	assertEquals(roomTabSet("session", "stage"), ["chat"]);
	assertEquals(roomTabSet("pipeline", "other"), ["chat", "files", "members"]);
});
// #endregion

// #region The 303 targets — lane views
Deno.test("/board on anything but a pipeline goes to the engagement", () => {
	const expected: Record<EngagementArchetype, string | null> = {
		task: PROJECT,
		one_off: PROJECT,
		pipeline: null,
		session: PROJECT,
	};
	for (const archetype of ARCHETYPES) {
		assertEquals(
			typeAbsentViewTarget(archetype, SLUG, { kind: "project", view: "board" }),
			expected[archetype],
			archetype,
		);
	}
});

Deno.test("/submissions on a session goes to the engagement; every other type renders it", () => {
	for (const archetype of ARCHETYPES) {
		assertEquals(
			typeAbsentViewTarget(archetype, SLUG, { kind: "project", view: "submissions" }),
			archetype === "session" ? PROJECT : null,
			archetype,
		);
	}
});

Deno.test("every lane view the type lacks names the engagement, every one it has renders", () => {
	const views: LaneTypeView[] = ["board", "timeline", "calendar", "submissions"];
	for (const archetype of ARCHETYPES) {
		for (const view of views) {
			assertEquals(
				typeAbsentViewTarget(archetype, SLUG, { kind: "project", view }),
				LANE_VIEW_MATRIX[archetype].includes(view) ? null : PROJECT,
				`${archetype}/${view}`,
			);
		}
	}
});
// #endregion

// #region The 303 targets — room tabs
Deno.test("tasks goes to the room in a Task's discussion and on a one-off's stage", () => {
	assertEquals(
		typeAbsentViewTarget("task", SLUG, {
			kind: "channel",
			view: "tasks",
			ref: "discussion",
			room: "discussion",
		}),
		`${PROJECT}/discussion`,
	);
	assertEquals(
		typeAbsentViewTarget("one_off", SLUG, {
			kind: "channel",
			view: "tasks",
			ref: "stg-zmtpkf6c56",
			room: "stage",
		}),
		`${PROJECT}/stg-zmtpkf6c56`,
	);
	assertEquals(
		typeAbsentViewTarget("pipeline", SLUG, {
			kind: "channel",
			view: "tasks",
			ref: "stg-ucpv5tnt6o",
			room: "stage",
		}),
		null,
	);
});

Deno.test("calendar goes to the room in every room of every type", () => {
	for (const archetype of ARCHETYPES) {
		for (const room of ["discussion", "stage", "other"] as const) {
			const ref = room === "discussion" ? "discussion" : room === "stage" ? "stg-x" : "dm-ivy";
			assertEquals(
				typeAbsentViewTarget(archetype, SLUG, { kind: "channel", view: "calendar", ref, room }),
				`${PROJECT}/${ref}`,
				`${archetype}/${room}`,
			);
		}
	}
});

Deno.test("submissions in a session's rooms goes to the room; a staged engagement's stage renders it", () => {
	for (const room of ["discussion", "stage", "other"] as const) {
		assertEquals(
			typeAbsentViewTarget("session", SLUG, {
				kind: "channel",
				view: "submissions",
				ref: "stg-a49n92n7z6",
				room,
			}),
			`${PROJECT}/stg-a49n92n7z6`,
			room,
		);
	}
	for (const archetype of ["one_off", "pipeline"] as const) {
		assertEquals(
			typeAbsentViewTarget(archetype, SLUG, {
				kind: "channel",
				view: "submissions",
				ref: "stg-x",
				room: "stage",
			}),
			null,
			archetype,
		);
	}
});

Deno.test("the room is named by the ref it was addressed with, encoded", () => {
	assertEquals(
		typeAbsentViewTarget("task", "prj-a b", {
			kind: "channel",
			view: "tasks",
			ref: "dm-a/b",
			room: "other",
		}),
		"/projects/prj-a%20b/dm-a%2Fb",
	);
});
// #endregion
