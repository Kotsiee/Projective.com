/**
 * The seat read (`readSeats`, D-21) against a counting fake detail read: one tenant-scoped entry for
 * the whole set, so a second navigation reads nothing; a failed read is answered and never stored;
 * one viewer's seats never answer another's.
 */
import { assertEquals } from "@std/assert";
import type { WorkspaceDetail, WorkspaceKind } from "@projective/types/workspace";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { clearSeatsForTesting, readSeats } from "./live-seats.ts";
import type { LiveActor } from "./live-support.ts";
import { test } from "@projective/testing";

// #region Fixtures
const MEMBER: LiveActor = {
	userId: "user-a",
	contextId: "",
	contextType: "personal",
	accessToken: "token-a",
};
const OTHER: LiveActor = {
	userId: "user-b",
	contextId: "",
	contextType: "personal",
	accessToken: "token-b",
};

/** A detail read that answers from `answers` per (user, id) and counts every call. */
function fakeRead(answers: Record<string, ServiceResult<WorkspaceDetail> | Error>) {
	const calls: string[] = [];
	const read = (_kind: WorkspaceKind, ref: string, actor: LiveActor) => {
		const key = `${actor.userId}:${ref}`;
		calls.push(key);
		const answer = answers[key] ?? fail<WorkspaceDetail>(404, { message: "Not found." });
		return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
	};
	return { calls, read };
}

function detail(id: string, capabilities: string[] = ["publish_listings"]) {
	return ok({
		id,
		kind: "team",
		handle: `team-${id}`,
		name: `Team ${id}`,
		viewerCapabilities: capabilities,
	} as unknown as WorkspaceDetail);
}
// #endregion

test("readSeats: a second read inside the TTL reads no detail", async () => {
	clearSeatsForTesting();
	const fake = fakeRead({ "user-a:t1": detail("t1"), "user-a:t2": detail("t2", []) });
	const first = await readSeats("team", ["t2", "t1"], MEMBER, fake.read);
	const second = await readSeats("team", ["t1", "t2", "t1"], MEMBER, fake.read);
	assertEquals(fake.calls.length, 2);
	assertEquals(second, first);
	assertEquals(first.map((s) => [s.id, s.handle, s.viewerCapabilities]), [
		["t1", "team-t1", ["publish_listings"]],
		["t2", "team-t2", []],
	]);
});

test("readSeats: concurrent reads share one flight", async () => {
	clearSeatsForTesting();
	const fake = fakeRead({ "user-a:t1": detail("t1") });
	await Promise.all(
		Array.from({ length: 10 }, () => readSeats("team", ["t1"], MEMBER, fake.read)),
	);
	assertEquals(fake.calls, ["user-a:t1"]);
});

test("readSeats: a team the caller left is an answer, and is held", async () => {
	clearSeatsForTesting();
	const fake = fakeRead({
		"user-a:t1": detail("t1"),
		"user-a:t2": fail(403, { message: "Not a member." }),
	});
	const first = await readSeats("team", ["t1", "t2", "t3"], MEMBER, fake.read);
	await readSeats("team", ["t1", "t2", "t3"], MEMBER, fake.read);
	assertEquals(first.map((s) => s.id), ["t1"]);
	assertEquals(fake.calls.length, 3);
});

test("readSeats: a failed read is answered without its seat and never stored", async () => {
	clearSeatsForTesting();
	const answers: Record<string, ServiceResult<WorkspaceDetail> | Error> = {
		"user-a:t1": detail("t1"),
		"user-a:t2": fail(503, { message: "Unavailable." }),
	};
	const fake = fakeRead(answers);
	const failed = await readSeats("team", ["t1", "t2"], MEMBER, fake.read);
	assertEquals(failed.map((s) => s.id), ["t1"]);

	answers["user-a:t2"] = new Error("connection reset");
	const thrown = await readSeats("team", ["t1", "t2"], MEMBER, fake.read);
	assertEquals(thrown.map((s) => s.id), ["t1"]);

	answers["user-a:t2"] = detail("t2");
	const healed = await readSeats("team", ["t1", "t2"], MEMBER, fake.read);
	assertEquals(healed.map((s) => s.id), ["t1", "t2"]);
	assertEquals(fake.calls.length, 6);
});

test("readSeats: one viewer's seats never answer another's", async () => {
	clearSeatsForTesting();
	const fake = fakeRead({
		"user-a:t1": detail("t1"),
		"user-b:t1": fail(403, { message: "Not a member." }),
	});
	const member = await readSeats("team", ["t1"], MEMBER, fake.read);
	const other = await readSeats("team", ["t1"], OTHER, fake.read);
	assertEquals(member.map((s) => s.id), ["t1"]);
	assertEquals(other, []);
	assertEquals(fake.calls, ["user-a:t1", "user-b:t1"]);
});

test("readSeats: joining a team changes the set, so the lane reads again", async () => {
	clearSeatsForTesting();
	const fake = fakeRead({ "user-a:t1": detail("t1"), "user-a:t2": detail("t2") });
	await readSeats("team", ["t1"], MEMBER, fake.read);
	const after = await readSeats("team", ["t1", "t2"], MEMBER, fake.read);
	assertEquals(after.map((s) => s.id), ["t1", "t2"]);
	assertEquals(fake.calls, ["user-a:t1", "user-a:t1", "user-a:t2"]);
});
