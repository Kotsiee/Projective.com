import { assert, assertEquals } from "@std/assert";
import type { UserContext } from "@projective/types/auth";
import { handler } from "../routes/api/projects/ticket/workload-report.ts";
import { resetWriteStore } from "@server/services/projects/write-store.ts";
import type { State } from "./state.ts";
import { test } from "@projective/testing";

/**
 * workload-report-route_test — `POST /api/projects/ticket/workload-report` (PM-WP5a) is thin: a signed-out
 * caller is a 401 before anything else, a body that is neither action (or breaks its schema) is a 422
 * naming the field, and a valid body reaches the service, whose stub path answers with the card.
 */

type Handler = (ctx: unknown) => Response | Promise<Response>;

const ALICE = { userId: "u-alice", contextType: "personal", contextId: "" } as UserContext;

function post(body: unknown, state: State = { userContext: ALICE }): Promise<Response> {
	const url = new URL("https://app.example.test/api/projects/ticket/workload-report");
	const req = new Request(url, { method: "POST", body: JSON.stringify(body) });
	return Promise.resolve(
		(handler as unknown as Record<string, Handler>).POST({ req, url, params: {}, state }),
	);
}

test("workload-report route: signed out is a 401 before the body is read", async () => {
	const res = await post({ action: "file" }, {} as State);
	assertEquals(res.status, 401);
	await res.body?.cancel();
});

test("workload-report route: an unknown action or a missing reason is a 422 naming the field", async () => {
	const unknown = await post({ action: "dismiss", projectId: "prj-ghnkqoopo4", ticketId: "t" });
	assertEquals(unknown.status, 422);
	await unknown.body?.cancel();
	const blank = await post({
		action: "file",
		projectId: "prj-ghnkqoopo4",
		ticketId: "t",
		reason: "  ",
	});
	assertEquals(blank.status, 422);
	const json = await blank.json();
	assertEquals(typeof json.errors?.reason, "string");
	const low = await post({
		action: "answer",
		projectId: "prj-8mzxqqn6w8",
		ticketId: "t",
		reportId: "00000000-0000-4000-8000-000000000001",
		newIntensity: 0,
	});
	assertEquals(low.status, 422);
	await low.body?.cancel();
});

test("workload-report route: a valid report reaches the service and answers with the card", async () => {
	resetWriteStore();
	const res = await post({
		action: "file",
		projectId: "prj-ghnkqoopo4",
		ticketId: "prj-ghnkqoopo4-t15",
		reason: "Two research rounds the W_i does not count.",
	});
	assertEquals(res.status, 200);
	const json = await res.json();
	assert(json.ok);
	assertEquals(json.data?.card?.status, "reported_hidden");
	resetWriteStore();
});
