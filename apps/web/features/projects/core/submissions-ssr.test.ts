import { assertEquals } from "@std/assert";
import { pathSegmentsAfter, submissionAddressOf } from "./submissions-ssr.ts";
import { test } from "@projective/testing";

/**
 * One parser serves both Submissions routes (PM-WP9; audit §3.1): the decoded segments after the
 * route's own, validated with `SubmissionListParamsSchema`, which refuses a uuid segment (#88).
 */

const at = (path: string) => new URL(`https://projective.test${path}`);

test("the project route's address is stg- slug, handle and number", () => {
	assertEquals(
		submissionAddressOf(
			at("/projects/prj-8mzxqqn6w8/submissions/stg-dscvery222/fern/3"),
			"prj-8mzxqqn6w8",
			null,
		),
		{ projectId: "prj-8mzxqqn6w8", channelId: null, path: ["stg-dscvery222", "fern", "3"] },
	);
	assertEquals(
		submissionAddressOf(at("/projects/prj-8mzxqqn6w8/submissions"), "prj-8mzxqqn6w8", null)?.path,
		[],
		"the bare route is the scope root",
	);
});

test("a room's address is handle and number, after the room's own segment", () => {
	assertEquals(
		submissionAddressOf(
			at("/projects/prj-8mzxqqn6w8/stg-dscvery222/submissions/fern/3"),
			"prj-8mzxqqn6w8",
			"stg-dscvery222",
		)?.path,
		["fern", "3"],
	);
});

test("a uuid segment is not an address (a 404), and segments are decoded once", () => {
	assertEquals(
		submissionAddressOf(
			at("/projects/prj-8mzxqqn6w8/submissions/7a010c3d-0a24-4910-a512-71b47c30fc63"),
			"prj-8mzxqqn6w8",
			null,
		),
		null,
	);
	assertEquals(pathSegmentsAfter(at("/projects/p/submissions/stg-a/j%C3%B6rg/1"), 3), [
		"stg-a",
		"jörg",
		"1",
	]);
	assertEquals(
		pathSegmentsAfter(at("/projects/p/submissions/%E0%A4%A"), 3),
		["%E0%A4%A"],
		"bad escapes kept",
	);
});
