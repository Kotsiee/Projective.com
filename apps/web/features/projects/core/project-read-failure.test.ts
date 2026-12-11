import { assertEquals } from "@std/assert";
import {
	isReadFailureStatus,
	PROJECT_READ_FAILED,
	readFailureAction,
	readFailureOf,
	readFailureView,
} from "./project-read-failure.ts";

// #region readFailureOf
Deno.test("PRD-B8: a read that answered is never a failure", () => {
	assertEquals(readFailureOf({ ok: true, status: 200 }), null);
});

Deno.test("PRD-B8: a miss (404) and a refusal to see (403) stay misses", () => {
	assertEquals(readFailureOf({ ok: false, status: 404, message: "No project found" }), null);
	assertEquals(readFailureOf({ ok: false, status: 403, message: "Not yours" }), null);
	assertEquals(readFailureOf({ ok: false, status: 422 }), null);
});

Deno.test("PRD-B8: a refused session (401) is a failure, carrying the service's own sentence", () => {
	const msg = "Your session has expired — sign in again to see your projects.";
	assertEquals(readFailureOf({ ok: false, status: 401, message: msg }), {
		status: 401,
		message: msg,
	});
});

Deno.test("PRD-B8: an unreachable database (503) and any 5xx are failures", () => {
	const msg = "Your projects can't be loaded right now — please try again.";
	assertEquals(readFailureOf({ ok: false, status: 503, message: msg }), {
		status: 503,
		message: msg,
	});
	assertEquals(readFailureOf({ ok: false, status: 502 })?.status, 502);
	assertEquals(readFailureOf({ ok: false, status: 429 })?.status, 429);
});

Deno.test("PRD-B8: a failure with no message, or no status, still says so", () => {
	assertEquals(readFailureOf({ ok: false, status: 500, message: "  " }), {
		status: 500,
		message: PROJECT_READ_FAILED,
	});
	assertEquals(readFailureOf({ ok: false }), { status: 503, message: PROJECT_READ_FAILED });
	assertEquals(readFailureOf({ ok: false, status: 0 }), {
		status: 503,
		message: PROJECT_READ_FAILED,
	});
});

Deno.test("PRD-B8: isReadFailureStatus — 401, 429 and 5xx only", () => {
	for (const s of [401, 429, 500, 503, 599]) assertEquals(isReadFailureStatus(s), true, String(s));
	for (const s of [200, 303, 400, 403, 404, 409, 422]) {
		assertEquals(isReadFailureStatus(s), false, String(s));
	}
});
// #endregion

// #region The way forward
Deno.test("PRD-B8: a refused session signs in again and returns to the exact page", () => {
	const action = readFailureAction(
		{ status: 401, message: "x" },
		"/projects/prj-abc/details?tab=1",
	);
	assertEquals(action.label, "Sign in again");
	assertEquals(
		action.href,
		`/login?redirectTo=${encodeURIComponent("/projects/prj-abc/details?tab=1")}`,
	);
});

Deno.test("PRD-B8: anything else tries the same address again", () => {
	assertEquals(readFailureAction({ status: 503, message: "x" }, "/projects/prj-abc"), {
		href: "/projects/prj-abc",
		label: "Try again",
	});
});

Deno.test("PRD-B8: readFailureView carries the failure and its action", () => {
	assertEquals(readFailureView({ status: 503, message: "Down." }, "/projects/prj-abc"), {
		status: 503,
		message: "Down.",
		action: { href: "/projects/prj-abc", label: "Try again" },
	});
});
// #endregion
