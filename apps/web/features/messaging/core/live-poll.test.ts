import { assert, assertEquals } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import type { ChatMessage } from "../types/messaging-types.ts";
import { retryAfterMs } from "./api.ts";
import {
	mergeArrivals,
	POLL_BACKOFF_MAX_MS,
	POLL_MIN_CYCLE_MS,
	type PollOutcome,
	pollOutcomeOf,
	reactionsReachViewer,
	reviseMessages,
	reviseReactions,
	startLivePoll,
} from "./live-poll.ts";
import type { VisibilitySource } from "./read-marks.ts";
import { test } from "@projective/testing";

/**
 * live-poll (MS3; Decision #339 ruling N2): how an open page keeps up without a socket — one request
 * in flight, only while visible, the server's `Retry-After` honoured, failures backed off to a minute,
 * a 401 / 404 the end — and how a poll's messages land in a feed.
 */

// #region Harness
/** A document whose visibility a test flips. */
function fakeDocument(): VisibilitySource & { show(): void; hide(): void; listeners(): number } {
	let state = "visible";
	const set = new Set<() => void>();
	return {
		get visibilityState() {
			return state;
		},
		addEventListener: (_type, listener) => void set.add(listener),
		removeEventListener: (_type, listener) => void set.delete(listener),
		show() {
			state = "visible";
			for (const l of [...set]) l();
		},
		hide() {
			state = "hidden";
			for (const l of [...set]) l();
		},
		listeners: () => set.size,
	};
}

const OK: PollOutcome = {
	ok: true,
	changed: false,
	retryAfterMs: null,
	stop: false,
	aborted: false,
};
const NEWS: PollOutcome = { ...OK, changed: true };
const FAILED: PollOutcome = { ...OK, ok: false };

/**
 * A request whose answers the test hands out one at a time: each call waits until the test answers
 * it. Records the calls and the signals they were given.
 */
function scriptedRequest() {
	const pending: Array<(outcome: PollOutcome) => void> = [];
	const signals: AbortSignal[] = [];
	return {
		request(signal: AbortSignal): Promise<PollOutcome> {
			signals.push(signal);
			return new Promise<PollOutcome>((resolve) => {
				pending.push(resolve);
				signal.addEventListener("abort", () => resolve({ ...OK, ok: false, aborted: true }));
			});
		},
		answer(outcome: PollOutcome) {
			const next = pending.shift();
			assert(next, "a request is in flight");
			next(outcome);
		},
		get calls() {
			return signals.length;
		},
		get inFlight() {
			return pending.length;
		},
		signals,
	};
}

function message(id: string, at: string, isOwn = false): ChatMessage {
	return {
		id,
		type: "user",
		createdAt: at,
		timeLabel: "",
		dayLabel: "",
		sender: { id: "u", name: "U", avatar: null, handle: null },
		isOwn,
		text: id,
		delta: null,
		replyTo: null,
		attachments: [],
		audio: null,
		system: null,
		reactions: [],
		pinned: false,
		favorited: false,
	};
}
// #endregion

// #region The scheduler
test("live poll: the long-poll asks at once, one request at a time, and again on each answer", async () => {
	using time = new FakeTime();
	const doc = fakeDocument();
	const script = scriptedRequest();
	const poll = startLivePoll({ request: script.request, intervalMs: 0, visibility: doc });
	await time.tickAsync(0);
	assertEquals(script.calls, 1);
	await time.tickAsync(30_000);
	assertEquals(script.calls, 1, "never a second request while one is held");

	script.answer(NEWS);
	await time.tickAsync(0);
	assertEquals(script.calls, 2, "news is followed at once");
	script.answer(OK);
	await time.tickAsync(POLL_MIN_CYCLE_MS - 1);
	assertEquals(script.calls, 2, "an empty answer that came back at once waits a beat");
	await time.tickAsync(1);
	assertEquals(script.calls, 3);
	poll.stop();
	assertEquals(doc.listeners(), 0);
});

test("live poll: the lane waits its interval, and the server's Retry-After when longer", async () => {
	using time = new FakeTime();
	const script = scriptedRequest();
	const poll = startLivePoll({
		request: script.request,
		intervalMs: 30_000,
		initialDelayMs: 30_000,
		visibility: fakeDocument(),
	});
	await time.tickAsync(29_999);
	assertEquals(script.calls, 0, "the first refresh waits the interval");
	await time.tickAsync(1);
	assertEquals(script.calls, 1);
	script.answer({ ...OK, retryAfterMs: 45_000 });
	await time.tickAsync(44_999);
	assertEquals(script.calls, 1);
	await time.tickAsync(1);
	assertEquals(script.calls, 2);
	poll.stop();
});

test("live poll: failures back off from a second to a minute, and a success resets it", async () => {
	using time = new FakeTime();
	const script = scriptedRequest();
	const poll = startLivePoll({
		request: script.request,
		intervalMs: 0,
		visibility: fakeDocument(),
	});
	await time.tickAsync(0);
	const gaps: number[] = [];
	for (let i = 0; i < 8; i++) {
		script.answer(FAILED);
		const before = script.calls;
		let waited = 0;
		while (script.calls === before) {
			await time.tickAsync(1_000);
			waited += 1_000;
		}
		gaps.push(waited);
	}
	assertEquals(gaps, [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
	assertEquals(POLL_BACKOFF_MAX_MS, 60_000);

	script.answer(NEWS);
	await time.tickAsync(0);
	script.answer(FAILED);
	await time.tickAsync(1_000);
	assertEquals(script.inFlight, 1, "after a success the back-off starts again at a second");
	poll.stop();
});

test("live poll: hiding aborts the request in flight; showing asks again at once", async () => {
	using time = new FakeTime();
	const doc = fakeDocument();
	const script = scriptedRequest();
	const poll = startLivePoll({ request: script.request, intervalMs: 0, visibility: doc });
	await time.tickAsync(0);
	assertEquals(script.calls, 1);
	doc.hide();
	assert(script.signals[0].aborted, "the held request was aborted");
	await time.tickAsync(120_000);
	assertEquals(script.calls, 1, "nothing is asked while hidden");
	doc.show();
	await time.tickAsync(0);
	assertEquals(script.calls, 2);
	poll.stop();
	assert(script.signals[1].aborted, "stop aborts too");
});

test("live poll: a 401 or a 404 stops it for good", async () => {
	using time = new FakeTime();
	const script = scriptedRequest();
	startLivePoll({ request: script.request, intervalMs: 0, visibility: fakeDocument() });
	await time.tickAsync(0);
	script.answer(pollOutcomeOf({ kind: "failed", status: 404, retryAfterMs: null }));
	await time.tickAsync(120_000);
	assertEquals(script.calls, 1);
	assertEquals(pollOutcomeOf({ kind: "failed", status: 401, retryAfterMs: null }).stop, true);
	assertEquals(pollOutcomeOf({ kind: "failed", status: 503, retryAfterMs: 5_000 }).stop, false);
});

test("live poll: a kick asks now, or straight after the request in flight", async () => {
	using time = new FakeTime();
	const script = scriptedRequest();
	const poll = startLivePoll({
		request: script.request,
		intervalMs: 30_000,
		initialDelayMs: 30_000,
		visibility: fakeDocument(),
	});
	poll.kick();
	await time.tickAsync(0);
	assertEquals(script.calls, 1, "an idle kick asks at once");
	poll.kick();
	script.answer(OK);
	await time.tickAsync(0);
	assertEquals(script.calls, 2, "a kick during a request asks again when it lands");
	script.answer(OK);
	await time.tickAsync(29_999);
	assertEquals(script.calls, 2, "then the interval resumes");
	poll.stop();
});
// #endregion

// #region Landing messages
test("mergeArrivals: new messages append; held ones (the sender's own echo) are not doubled", () => {
	const held = [message("a", "2026-11-18T10:00:00Z"), message("b", "2026-11-18T10:01:00Z", true)];
	const merged = mergeArrivals(held, [
		message("b", "2026-11-18T10:01:00Z", true),
		message("c", "2026-11-18T10:02:00Z"),
		message("c", "2026-11-18T10:02:00Z"),
	]);
	assert(merged);
	assertEquals(merged.messages.map((m) => m.id), ["a", "b", "c"]);
	assertEquals(merged.added.map((m) => m.id), ["c"]);
	assertEquals(mergeArrivals(held, [held[1]]), null, "nothing new");
});

test("mergeArrivals: an arrival that predates the newest lands in time order; older than the window is left to the pager", () => {
	const held = [message("a", "2026-11-18T10:00:00Z"), message("c", "2026-11-18T10:02:00Z")];
	const merged = mergeArrivals(held, [
		message("b", "2026-11-18T10:01:00Z"),
		message("old", "2026-11-18T09:00:00Z"),
	]);
	assert(merged);
	assertEquals(merged.messages.map((m) => m.id), ["a", "b", "c"]);
	assertEquals(mergeArrivals([], [message("x", "2026-11-18T10:00:00Z")])?.messages.length, 1);
});

test("reviseReactions: the server's chips in the drawn order; a removal clears; a tombstone and an unloaded id are left (PRD-E20)", () => {
	const a = {
		...message("a", "2026-11-30T10:00:00Z"),
		reactions: [{ emoji: "🎉", count: 1, mine: false }, { emoji: "👍", count: 1, mine: true }],
	};
	const b = {
		...message("b", "2026-11-30T10:01:00Z"),
		reactions: [{ emoji: "👀", count: 1, mine: false }],
	};
	const gone = { ...message("gone", "2026-11-30T10:02:00Z"), deleted: true, reactions: [] };
	const revised = reviseReactions([a, b, gone], [
		// The server sorts by count: 👍 now leads, and ✅ is new.
		{
			id: "a",
			reactions: [{ emoji: "👍", count: 2, mine: true }, { emoji: "✅", count: 1, mine: false }, {
				emoji: "🎉",
				count: 1,
				mine: false,
			}],
		},
		{ id: "b", reactions: [] },
		{ id: "gone", reactions: [{ emoji: "👍", count: 1, mine: false }] },
		{ id: "not-loaded", reactions: [{ emoji: "👍", count: 1, mine: false }] },
	]);
	assert(revised);
	assertEquals(
		revised[0].reactions.map((r) => `${r.emoji}${r.count}`),
		["🎉1", "👍2", "✅1"],
		"kept in drawn order, new at the end",
	);
	assertEquals(revised[1].reactions, [], "the last reaction taken back clears the row");
	assertEquals(revised[2], gone, "a tombstone keeps no chips");
	assertEquals(revised.length, 3);
	assertEquals(reviseReactions([a], []), null, "no changes");
	assertEquals(
		reviseReactions([a], [{ id: "a", reactions: a.reactions }]),
		null,
		"the same chips change nothing",
	);
});

test("reactionsReachViewer: only a reaction the viewer may have been told about (#803)", () => {
	const mine = { ...message("mine", "2026-12-23T10:00:00Z"), isOwn: true };
	const theirs = { ...message("theirs", "2026-12-23T10:01:00Z"), isOwn: false };
	const on = (id: string) => ({ id, reactions: [{ emoji: "👍", count: 1, mine: false }] });
	assertEquals(reactionsReachViewer([mine, theirs], []), false);
	assertEquals(reactionsReachViewer([mine, theirs], [on("theirs")]), false, "its author is told");
	assertEquals(reactionsReachViewer([mine, theirs], [on("theirs"), on("mine")]), true);
	assertEquals(reactionsReachViewer([theirs], [on("older")]), true, "a message not loaded here");
	assertEquals(
		reactionsReachViewer([mine], [{ id: "mine", reactions: [] }]),
		true,
		"one added and taken back between two polls has still left its notice",
	);
});

test("reviseReactions: the viewer's tap in flight survives a poll that raced it", () => {
	const a = {
		...message("a", "2026-11-30T10:00:00Z"),
		reactions: [{ emoji: "👍", count: 2, mine: true }],
	};
	// The viewer just tapped 👍 (on) and ❤️ (on); the poll was read before either write landed.
	const raced = [{ id: "a", reactions: [{ emoji: "👍", count: 1, mine: false }] }];
	const pending = new Map([["a", new Map([["👍", true], ["❤️", true]])]]);
	const revised = reviseReactions([a], raced, pending);
	assert(revised);
	assertEquals(revised[0].reactions, [
		{ emoji: "👍", count: 2, mine: true },
		{ emoji: "❤️", count: 1, mine: true },
	]);
	// Taken back while in flight: the poll still says mine, the screen does not.
	const off = reviseReactions([a], [{
		id: "a",
		reactions: [{ emoji: "👍", count: 2, mine: true }, { emoji: "👀", count: 1, mine: false }],
	}], new Map([["a", new Map([["👍", false]])]]));
	assert(off);
	assertEquals(off[0].reactions, [{ emoji: "👍", count: 1, mine: false }, {
		emoji: "👀",
		count: 1,
		mine: false,
	}]);
});

test("reviseMessages: an edit redraws the words, a delete leaves a tombstone, an unloaded id is dropped", () => {
	const a = { ...message("a", "2026-11-27T10:00:00Z"), text: "Frist", reactions: [] };
	const b = { ...message("b", "2026-11-27T10:01:00Z"), text: "Gone soon" };
	const revised = reviseMessages([a, b], [
		{ id: "a", text: "First", delta: null, editedAt: "2026-11-27T10:02:00Z", deleted: false },
		{ id: "b", text: "", delta: null, editedAt: null, deleted: true },
		{ id: "not-loaded", text: "x", delta: null, editedAt: null, deleted: false },
	]);
	assert(revised);
	assertEquals(
		revised.messages.map((m) => [m.id, m.text, m.editedAt ?? null, m.deleted ?? false]),
		[
			["a", "First", "2026-11-27T10:02:00Z", false],
			["b", "", null, true],
		],
	);
	assertEquals(revised.deleted, ["b"]);
	assertEquals(reviseMessages([a], []), null, "no changes");
	assertEquals(
		reviseMessages([a], [{ id: "z", text: "", delta: null, editedAt: null, deleted: true }]),
		null,
		"nothing held changed",
	);
	const tombstone = reviseMessages(revised.messages, [
		{ id: "b", text: "", delta: null, editedAt: null, deleted: true },
	]);
	assertEquals(tombstone?.deleted, [], "a tombstone deleted again is not a new deletion");
});

test("retryAfterMs: seconds or an HTTP date, in milliseconds", () => {
	assertEquals(retryAfterMs("5"), 5_000);
	assertEquals(retryAfterMs(null), null);
	assertEquals(retryAfterMs("soon"), null);
	const now = Date.parse("2026-11-18T10:00:00Z");
	assertEquals(retryAfterMs("Wed, 18 Nov 2026 10:00:30 GMT", now), 30_000);
});
// #endregion
