import { assert, assertEquals } from "@std/assert";
import { boardRouteAnswer, type BoardRouteRequest } from "./board-ssr.ts";
import { test } from "@projective/testing";

/**
 * The GET both board routes answer with (`board.tsx` and `[channelId]/tasks.tsx` hand their request
 * to {@link boardRouteAnswer} and return its `Response` or `page(data)` unchanged), exercised as a
 * request against the fixture corpus: the type guard first, then the address (Decision #338, ruling
 * P7). No request carries a token and `PROJECTS_BACKEND_LIVE` keeps its default, so the reads take the
 * corpus.
 */

const TASK = "prj-cujw52gg3p";
const PIPELINE = "prj-ghnkqoopo4";
const ONE_OFF = "prj-mc9r4c9ha2";
const PIPELINE_STAGE = "stg-ucpv5tnt6o";

function get(path: string): BoardRouteRequest {
	const url = new URL(`http://localhost${path}`);
	return { req: new Request(url), url, state: {} };
}

// #region The type guard
test("GET a Task's /board answers 303 to the engagement", async () => {
	const answer = await boardRouteAnswer(get(`/projects/${TASK}/board`), TASK);
	assert(answer instanceof Response);
	assertEquals(answer.status, 303);
	assertEquals(answer.headers.get("location"), `/projects/${TASK}`);
});

test("GET a one-off's /board answers 303 to the engagement, keeping its ticket link", async () => {
	const answer = await boardRouteAnswer(
		get(`/projects/${ONE_OFF}/board?view=list&tkv=tkt-abcdefgh23`),
		ONE_OFF,
	);
	assert(answer instanceof Response);
	assertEquals(answer.headers.get("location"), `/projects/${ONE_OFF}?tkv=tkt-abcdefgh23`);
});

test("GET a Task's discussion/tasks answers 303 to the room", async () => {
	const answer = await boardRouteAnswer(
		get(`/projects/${TASK}/discussion/tasks`),
		TASK,
		"discussion",
	);
	assert(answer instanceof Response);
	assertEquals(answer.headers.get("location"), `/projects/${TASK}/discussion`);
});
// #endregion

// #region The address
test("a pipeline's board at a canonical address renders with the parsed query", async () => {
	const answer = await boardRouteAnswer(
		get(`/projects/${PIPELINE}/board?view=list&group=statuses&q=logo&sort=title&dir=desc`),
		PIPELINE,
	);
	assertEquals(answer, {
		query: { view: "list", group: "statuses", q: "logo", sort: "title", dir: "desc" },
	});
});

test("an address the board must correct answers 303 to its canonical form, unnamed params kept", async () => {
	const answer = await boardRouteAnswer(
		get(`/projects/${PIPELINE}/board?view=List&dir=desc&tkv=tkt-abcdefgh23`),
		PIPELINE,
	);
	assert(answer instanceof Response);
	assertEquals(answer.status, 303);
	assertEquals(
		answer.headers.get("location"),
		`/projects/${PIPELINE}/board?view=list&tkv=tkt-abcdefgh23`,
	);
});

test("a stage board drops a group with a 303, and renders its own view", async () => {
	const path = `/projects/${PIPELINE}/${PIPELINE_STAGE}/tasks`;
	const dropped = await boardRouteAnswer(
		get(`${path}?group=statuses&view=list`),
		PIPELINE,
		PIPELINE_STAGE,
	);
	assert(dropped instanceof Response);
	assertEquals(dropped.headers.get("location"), `${path}?view=list`);
	assertEquals(await boardRouteAnswer(get(`${path}?view=list`), PIPELINE, PIPELINE_STAGE), {
		query: { view: "list", group: null, q: null, sort: null, dir: null },
	});
});
// #endregion
