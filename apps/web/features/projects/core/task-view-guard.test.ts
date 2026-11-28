import { assert, assertEquals } from "@std/assert";
import { GUEST_CONTEXT, PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import type { SessionContext } from "@web/utils/api-session.ts";
import { taskAbsentViewRedirect, typeAbsentViewRedirect } from "./task-view-guard.ts";

/**
 * The guards behind the views a type does not answer, pinned against the fixture corpus. First the
 * Task guard behind `/timeline` and `/calendar` (project- and channel-level), pinned against the
 * fixture corpus. A Task has neither view, so a typed address or an old bookmark is sent — `303`,
 * never cached as permanent — to the page the view would have been a view of; every other archetype
 * renders the view; a slug that resolves to nothing is left to the route's own miss.
 *
 * It is a REDIRECT, not an access gate: it decides between "render" and "go elsewhere", never
 * "allowed", and it reads the engagement's type only. Access is the `(dashboard)` bounce, the route,
 * the fat service and RLS — so the answer is pinned identical for every viewer below.
 *
 * No request here carries an access token and `PROJECTS_BACKEND_LIVE` keeps its default (off), so
 * the read takes the fixture corpus — the guard is exercised end to end with no database. (With the
 * gate on, a tokenless read is a `401`, never the corpus: PRD-B1.)
 *
 * Then `typeAbsentViewRedirect`, the guard driven by `view-sets.ts` (Decision #338, ruling P7): every
 * absent view's `303` target on the corpus's four types.
 */

// #region Fixtures
/** The corpus's one Task (`one_off` + `single_task`). */
const TASK = "prj-cujw52gg3p";
/** A staged pipeline, a staged one-off and a session — none of them a Task. */
const PIPELINE = "prj-ghnkqoopo4";
const ONE_OFF = "prj-mc9r4c9ha2";
const SESSION = "prj-zsgn999b5g";
/** Staged engagements resting in the other lifecycle states the corpus holds. */
const COMPLETED = "prj-3389ufcjs2";
const ON_HOLD = "prj-xgandqb3cs";
const DRAFT = "prj-t22dcmq5fr";

function ctx(state: SessionContext["state"] = {}): SessionContext {
	return { req: new Request("http://localhost/projects/x/timeline"), state };
}

/** Every viewer the guard could be asked by: anonymous, a guest context, a signed-in member. */
const VIEWERS: [string, SessionContext][] = [
	["anonymous", ctx()],
	["guest", ctx({ userContext: GUEST_CONTEXT })],
	["member", ctx({ userContext: PERSONAL_MEMBER_CONTEXT })],
];
// #endregion

// #region A Task
Deno.test("a Task's timeline or calendar sends the reader to the page it was a view of", async () => {
	for (const destination of [`/projects/${TASK}`, `/projects/${TASK}/stg-9768fe95yr`]) {
		const res = await taskAbsentViewRedirect(ctx(), TASK, destination);
		assert(res, destination);
		assertEquals(res.status, 303);
		assertEquals(res.headers.get("location"), destination);
		assertEquals(res.body, null);
	}
});

Deno.test("the redirect is never permanent, so a Task converted back gets its views again", async () => {
	const res = await taskAbsentViewRedirect(ctx(), TASK, `/projects/${TASK}`);
	assert(res);
	assert(res.status !== 301 && res.status !== 308, `${res.status}`);
	assertEquals(res.headers.get("cache-control"), null);
});
// #endregion

// #region Every other archetype
Deno.test("a pipeline, a one-off and a session render the view", async () => {
	for (const slug of [PIPELINE, ONE_OFF, SESSION]) {
		assertEquals(await taskAbsentViewRedirect(ctx(), slug, `/projects/${slug}`), null, slug);
	}
});

Deno.test("a staged engagement renders the view in every lifecycle state", async () => {
	for (const slug of [COMPLETED, ON_HOLD, DRAFT]) {
		assertEquals(await taskAbsentViewRedirect(ctx(), slug, `/projects/${slug}`), null, slug);
	}
});
// #endregion

// #region A miss
Deno.test("a slug that resolves to nothing is left to the route's own miss", async () => {
	for (
		const slug of ["prj-doesnotexist", "", "discussion", "00000000-0000-0000-0000-000000000000"]
	) {
		assertEquals(await taskAbsentViewRedirect(ctx(), slug, "/projects"), null, slug);
	}
});
// #endregion

// #region The viewer does not enter into it
Deno.test("every viewer gets the same answer — the guard reads the type, not the seat", async () => {
	for (const [who, c] of VIEWERS) {
		const task = await taskAbsentViewRedirect(c, TASK, `/projects/${TASK}`);
		assertEquals(task?.status, 303, who);
		assertEquals(await taskAbsentViewRedirect(c, PIPELINE, `/projects/${PIPELINE}`), null, who);
	}
});
// #endregion

// #region A ticket link rides along
Deno.test("a well-formed ?tkv= survives the redirect; anything else is dropped with the view", async () => {
	const at = (search: string): SessionContext => ({
		req: new Request(`http://localhost/projects/${TASK}/timeline${search}`),
		state: {},
	});
	const kept = await taskAbsentViewRedirect(
		at("?tkv=tkt-abcdefgh23&zoom=4"),
		TASK,
		`/projects/${TASK}`,
	);
	assertEquals(kept?.headers.get("location"), `/projects/${TASK}?tkv=tkt-abcdefgh23`);
	const bad = await taskAbsentViewRedirect(at("?tkv=not-a-ticket"), TASK, `/projects/${TASK}`);
	assertEquals(bad?.headers.get("location"), `/projects/${TASK}`);
});
// #endregion

// #region typeAbsentViewRedirect — a view the type does not answer
/** A pipeline stage, a one-off stage and a session stage in the corpus. */
const PIPELINE_STAGE = "stg-ucpv5tnt6o";
const ONE_OFF_STAGE = "stg-zmtpkf6c56";
const SESSION_STAGE = "stg-a49n92n7z6";

Deno.test("/board answers 303 to the engagement on a Task, a one-off and a session", async () => {
	for (const slug of [TASK, ONE_OFF, SESSION]) {
		const res = await typeAbsentViewRedirect(ctx(), slug, "board", "project");
		assertEquals(res?.status, 303, slug);
		assertEquals(res?.headers.get("location"), `/projects/${slug}`, slug);
	}
	assertEquals(await typeAbsentViewRedirect(ctx(), PIPELINE, "board", "project"), null);
});

Deno.test("a room's tasks answers 303 to the room in a Task's discussion and on a one-off stage", async () => {
	const task = await typeAbsentViewRedirect(ctx(), TASK, "tasks", { channelId: "discussion" });
	assertEquals(task?.headers.get("location"), `/projects/${TASK}/discussion`);
	const oneOff = await typeAbsentViewRedirect(ctx(), ONE_OFF, "tasks", {
		channelId: ONE_OFF_STAGE,
	});
	assertEquals(oneOff?.headers.get("location"), `/projects/${ONE_OFF}/${ONE_OFF_STAGE}`);
	assertEquals(
		await typeAbsentViewRedirect(ctx(), PIPELINE, "tasks", { channelId: PIPELINE_STAGE }),
		null,
	);
	const general = await typeAbsentViewRedirect(ctx(), PIPELINE, "tasks", {
		channelId: "discussion",
	});
	assertEquals(general?.headers.get("location"), `/projects/${PIPELINE}/discussion`);
});

Deno.test("a room's calendar answers 303 to the room on every type: no tab set carries it", async () => {
	for (
		const [slug, room] of [
			[TASK, "discussion"],
			[PIPELINE, PIPELINE_STAGE],
			[ONE_OFF, ONE_OFF_STAGE],
			[SESSION, SESSION_STAGE],
			[SESSION, "discussion"],
		] as const
	) {
		const res = await typeAbsentViewRedirect(ctx(), slug, "calendar", { channelId: room });
		assertEquals(res?.headers.get("location"), `/projects/${slug}/${room}`, `${slug}/${room}`);
	}
});

Deno.test("both Submissions routes answer 303 on a session, and render on a staged engagement", async () => {
	const project = await typeAbsentViewRedirect(ctx(), SESSION, "submissions", "project");
	assertEquals(project?.headers.get("location"), `/projects/${SESSION}`);
	const room = await typeAbsentViewRedirect(ctx(), SESSION, "submissions", {
		channelId: SESSION_STAGE,
	});
	assertEquals(room?.headers.get("location"), `/projects/${SESSION}/${SESSION_STAGE}`);
	for (const slug of [TASK, ONE_OFF, PIPELINE]) {
		assertEquals(await typeAbsentViewRedirect(ctx(), slug, "submissions", "project"), null, slug);
	}
	assertEquals(
		await typeAbsentViewRedirect(ctx(), ONE_OFF, "submissions", { channelId: ONE_OFF_STAGE }),
		null,
	);
});

Deno.test("the type guard reads the type, not the seat, and leaves a miss to the route", async () => {
	for (const [who, c] of VIEWERS) {
		const res = await typeAbsentViewRedirect(c, TASK, "board", "project");
		assertEquals(res?.headers.get("location"), `/projects/${TASK}`, who);
	}
	assertEquals(await typeAbsentViewRedirect(ctx(), "prj-doesnotexist", "board", "project"), null);
});
// #endregion
