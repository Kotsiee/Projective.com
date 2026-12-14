import { assert, assertEquals } from "@std/assert";
import {
	isUuidSegment,
	resolveSubmissionPath,
	SubmissionListParamsSchema,
	submissionNumberSegment,
	submissionVisibleTo,
} from "./submissions.ts";
import { test } from "@projective/testing";

/**
 * The submissions address (Decision #338, ruling P7; audit D14, §3.1) and a draft's privacy (ruling
 * P5 (d)): the pure rules both reads apply, so the stub and the live path agree.
 */

interface Tree {
	segment: string;
	children: Tree[];
}
const leaf = (segment: string): Tree => ({ segment, children: [] });
const TREE: Tree[] = [
	{ segment: "stg-dscvery222", children: [{ segment: "fern", children: [leaf("1"), leaf("3")] }] },
	{ segment: "stg-de2very222", children: [leaf("2")] },
];
const UUID = "7a010c3d-0a24-4910-a512-71b47c30fc63";

// #region Segments
test("a uuid is recognised as a uuid segment, an address segment is not", () => {
	assert(isUuidSegment(UUID));
	assert(isUuidSegment(UUID.toUpperCase()));
	for (const segment of ["stg-dscvery222", "fern", "3", `${UUID}x`, "prj-67ss4hwneu"]) {
		assertEquals(isUuidSegment(segment), false, segment);
	}
});

test("a unit's segment is its per-stage number", () => {
	assertEquals(submissionNumberSegment(3), "3");
});
// #endregion

// #region Resolution
test("resolveSubmissionPath walks stg- slug, handle and number to the whole chain", () => {
	assertEquals(
		resolveSubmissionPath(TREE, ["stg-dscvery222", "fern", "3"])?.map((n) => n.segment),
		["stg-dscvery222", "fern", "3"],
	);
	assertEquals(resolveSubmissionPath(TREE, [])?.length, 0, "the scope root");
});

test("resolveSubmissionPath answers null for an unknown trailing segment, never a shorter chain", () => {
	assertEquals(resolveSubmissionPath(TREE, ["stg-dscvery222", "fern", "3", "nope"]), null);
	assertEquals(resolveSubmissionPath(TREE, ["stg-dscvery222", "fern", "2"]), null);
	assertEquals(resolveSubmissionPath(TREE, ["stg-zzzzzzzzzz"]), null);
});

test("resolveSubmissionPath answers null for a uuid segment (#88), even one a node carries", () => {
	const legacy: Tree[] = [{ segment: UUID, children: [] }];
	assertEquals(resolveSubmissionPath(legacy, [UUID]), null);
	assertEquals(resolveSubmissionPath(TREE, ["stg-dscvery222", UUID]), null);
});
// #endregion

// #region The params schema
test("SubmissionListParamsSchema refuses a uuid segment and an empty one", () => {
	assert(
		SubmissionListParamsSchema.safeParse({ projectId: "prj-1", path: ["stg-a", "fern", "1"] })
			.success,
	);
	assertEquals(
		SubmissionListParamsSchema.safeParse({ projectId: "prj-1", path: [UUID] }).success,
		false,
	);
	assertEquals(
		SubmissionListParamsSchema.safeParse({ projectId: "prj-1", path: ["stg-a", ""] }).success,
		false,
	);
	assertEquals(
		SubmissionListParamsSchema.safeParse({ projectId: "prj-1", path: Array(13).fill("a") }).success,
		false,
		"no deeper than twelve segments",
	);
});
// #endregion

// #region A draft is its submitter's
test("a draft is visible only to its submitter; a sent submission to every reader", () => {
	assert(submissionVisibleTo({ status: "draft", submittedBy: "u-fern" }, "u-fern"));
	assertEquals(submissionVisibleTo({ status: "draft", submittedBy: "u-fern" }, "u-olive"), false);
	for (const status of ["pending_review", "revision_requested", "accepted"] as const) {
		assert(submissionVisibleTo({ status, submittedBy: "u-fern" }, "u-olive"), status);
	}
});
// #endregion
