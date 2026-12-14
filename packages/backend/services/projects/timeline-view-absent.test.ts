import { assert, assertEquals } from "@std/assert";
import { ProjectBackendService } from "./ProjectBackendService.ts";
import { test } from "@projective/testing";

/**
 * `GET /api/projects/timeline` answers a Task with `404` and `details.code` `view_absent` — the API
 * twin of the pages' `303` (Decision #338, ruling P7; audit §1.2's last row). The route is a thin
 * `defineReadRoute` over {@link ProjectBackendService.timeline}, so the service's envelope is the
 * response. With `PROJECTS_BACKEND_LIVE` at its default the read takes the fixture corpus.
 */

const TASK = "prj-cujw52gg3p";
const TASK_STAGE = "stg-9768fe95yr";
const PIPELINE = "prj-ghnkqoopo4";
const ONE_OFF = "prj-mc9r4c9ha2";

test("a Task's timeline, project- or stage-scoped, is a 404 that says the view is absent", async () => {
	for (const channelId of [null, TASK_STAGE]) {
		const res = await ProjectBackendService.timeline({ projectId: TASK, channelId });
		assertEquals(res.ok, false, String(channelId));
		assertEquals(res.status, 404, String(channelId));
		assertEquals(res.details, { code: "view_absent" }, String(channelId));
		assertEquals(res.data, undefined);
	}
});

test("a staged engagement's timeline still answers, and a missing project is a plain 404", async () => {
	for (const projectId of [PIPELINE, ONE_OFF]) {
		const res = await ProjectBackendService.timeline({ projectId });
		assert(res.ok, projectId);
		assert(res.data?.page, projectId);
	}
	const missing = await ProjectBackendService.timeline({ projectId: "prj-doesnotexist" });
	assertEquals(missing.status, 404);
	assertEquals(missing.details, undefined);
});
