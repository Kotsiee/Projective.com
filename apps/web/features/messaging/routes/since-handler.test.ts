import { assert, assertEquals } from "@std/assert";
import type { UserContext } from "@projective/types/auth";
import {
	type ChatRef,
	type ChatSince,
	projectChatRef,
	threadChatRef,
} from "@projective/types/messaging";
import { MessagingBackendService } from "@server/services/messaging/MessagingBackendService.ts";
import type { ReadActor } from "@server/services/read-actor.ts";
import { setSharedKvForTesting } from "@projective/backend/core/kv.ts";
import type { State } from "@web/utils/state.ts";
import { sinceHandlers } from "./since-handler.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * `GET /api/messaging/since` (MS3; Decision #339 ruling N2, CAS M6): the long-poll an open chat holds.
 * An up-to-date poll waits on the chat's KV version and answers `304` after the hold; a send during
 * the hold wakes it with the new message, and an edit or a delete for everyone (PROJECTS CH1) wakes it
 * with the change; without KV it answers at once with `Retry-After: 5`. Runs on the fixture backend
 * with a stub KV whose `watch` behaves like Deno KV's, and a short hold.
 */

// #region Harness
type Handler = (ctx: unknown) => Promise<Response>;

const ORIGIN = "https://app.example.test";
const HOLD_MS = 150;

/** A signed-in persona of its own, so no test reads another's sent overlay or rate budget. */
function persona(name: string): State {
	const userId = `u-since-${name}`;
	return { userContext: { userId, contextType: "personal", contextId: userId } as UserContext };
}

/** `GET /api/messaging/since?…`, with `If-None-Match` when `etag` is given. */
async function poll(
	query: Record<string, string>,
	init: { state?: State; etag?: string; holdMs?: number } = {},
): Promise<{ res: Response; ms: number }> {
	const url = new URL(`${ORIGIN}/api/messaging/since?${new URLSearchParams(query)}`);
	const headers = init.etag ? { "If-None-Match": init.etag } : undefined;
	const { GET } = sinceHandlers({ holdMs: init.holdMs ?? HOLD_MS }) as unknown as {
		GET: Handler;
	};
	const started = Date.now();
	const res = await GET({
		req: new Request(url, { headers }),
		url,
		params: {},
		state: init.state ?? {},
	});
	return { res, ms: Date.now() - started };
}

/** Run `fn` with `vars` applied, restoring the previous environment afterwards. */
async function withEnv(
	vars: Record<string, string | undefined>,
	fn: () => Promise<void>,
): Promise<void> {
	const prior = new Map<string, string | undefined>();
	for (const key of Object.keys(vars)) prior.set(key, process.env[key]);
	try {
		for (const [key, value] of Object.entries(vars)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		await fn();
	} finally {
		for (const [key, value] of prior) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

const LIVE = {
	SUPABASE_URL: "https://example.supabase.co",
	SUPABASE_ANON_KEY: "anon-key",
	USE_MOCKS: "false",
	VITE_USE_MOCKS: undefined,
	MESSAGING_BACKEND_LIVE: "true",
	PROJECTS_BACKEND_LIVE: "true",
};
const FIXTURES = { ...LIVE, MESSAGING_BACKEND_LIVE: "false", PROJECTS_BACKEND_LIVE: "false" };

/** A stub Deno KV whose `watch` streams a key's state at once and after every `set` of it. */
function watchableKv(): Deno.Kv {
	const store = new Map<string, { value: unknown; versionstamp: string }>();
	const listeners = new Set<(id: string) => void>();
	let stamp = 0;
	const entryOf = (key: Deno.KvKey) => {
		const held = store.get(JSON.stringify(key));
		return { key, value: held?.value ?? null, versionstamp: held?.versionstamp ?? null };
	};
	return {
		get: (key: Deno.KvKey) => Promise.resolve(entryOf(key)),
		set: (key: Deno.KvKey, value: unknown) => {
			const versionstamp = String(++stamp).padStart(20, "0");
			store.set(JSON.stringify(key), { value, versionstamp });
			for (const listener of [...listeners]) listener(JSON.stringify(key));
			return Promise.resolve({ ok: true, versionstamp });
		},
		watch: (keys: Deno.KvKey[]) => {
			const ids = keys.map((key) => JSON.stringify(key));
			let listener: (id: string) => void = () => {};
			return new ReadableStream({
				start(controller) {
					listener = (id) => {
						if (ids.includes(id)) controller.enqueue(keys.map(entryOf));
					};
					listeners.add(listener);
					controller.enqueue(keys.map(entryOf));
				},
				cancel() {
					listeners.delete(listener);
				},
			});
		},
	} as unknown as Deno.Kv;
}

/** Run `fn` on the fixture backend over `kv` (a stub, or `null` for no KV). */
async function onFixtures(kv: Deno.Kv | null, fn: () => Promise<void>): Promise<void> {
	setSharedKvForTesting(kv);
	try {
		await withEnv(FIXTURES, fn);
	} finally {
		setSharedKvForTesting(undefined);
	}
}

const CONVERSATION = "dm-mara";
const ROOM = { ref: "prj-8mzxqqn6w8", channel: "general" };

/** The service-side actor of `state`'s viewer. */
function actorOf(state: State): ReadActor {
	const userId = state.userContext?.userId ?? "";
	return { userId, contextId: userId, contextType: "personal" };
}

/** The newest message id `state`'s viewer holds in the fixture conversation. */
async function newestOf(state: State): Promise<string> {
	const page = await MessagingBackendService.messages(
		{ conversationId: CONVERSATION },
		actorOf(state),
	);
	const id = page.data?.page.messages.at(-1)?.id;
	assert(id, "the fixture conversation has messages");
	return id;
}

/** Post `text` into `ref` as `state`'s viewer, through the one send door. */
async function send(
	state: State,
	ref: ChatRef = threadChatRef(CONVERSATION),
	text = "Arrived live",
) {
	const sent = await MessagingBackendService.sendMessage(
		actorOf(state),
		ref,
		{ text, delta: null, replyToId: null, attachmentIds: [], linkedFileIds: [], audio: null },
	);
	assert(sent.ok && sent.data, sent.message);
	return sent.data.message;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// #endregion

// #region Who may poll
test("since: a guest is a 401, and the answer is never stored", async () => {
	await onFixtures(watchableKv(), async () => {
		const { res } = await poll({ ref: CONVERSATION });
		assertEquals(res.status, 401);
		assertEquals(res.headers.get("cache-control"), "no-store");
		assertEquals((await res.json()).ok, false);
	});
});

test("since: a poll with no ref is a 400", async () => {
	await onFixtures(watchableKv(), async () => {
		assertEquals((await poll({}, { state: persona("noref") })).res.status, 400);
	});
});

test("since: a conversation or room the viewer cannot read is a 404, at once", async () => {
	await onFixtures(watchableKv(), async () => {
		const state = persona("outsider");
		for (const ref of ["cht-23456789zz", "11111111-1111-4111-8111-111111111111"]) {
			const thread = await poll({ ref }, { state, etag: '"x"' });
			assertEquals(thread.res.status, 404, ref);
			assert(thread.ms < HOLD_MS, "refused before any hold");
		}
		const room = await poll({ ref: "prj-nonesuch00", channel: "general" }, { state });
		assertEquals(room.res.status, 404);
	});
});

test("since: on the live backend a caller with no token is a 401, not held", async () => {
	setSharedKvForTesting(watchableKv());
	try {
		await withEnv(LIVE, async () => {
			const { res } = await poll({ ref: "cht-23456789ab" }, { state: persona("tokenless") });
			assertEquals(res.status, 401);
		});
	} finally {
		setSharedKvForTesting(undefined);
	}
});
// #endregion

// #region The hold
test("since: an up-to-date poll with no write is a 304 after the hold", async () => {
	await onFixtures(watchableKv(), async () => {
		const state = persona("quiet");
		const newest = await newestOf(state);
		const { res, ms } = await poll({ ref: CONVERSATION }, { state, etag: `"${newest}"` });
		assertEquals(res.status, 304);
		assertEquals(await res.text(), "");
		assert(ms >= HOLD_MS - 10, `held for the hold (${ms} ms)`);
		assertEquals(res.headers.get("etag"), `"${newest}"`);
		assertEquals(res.headers.get("cache-control"), "no-store");
		assertEquals(res.headers.get("retry-after"), null, "a held poll needs no Retry-After");
	});
});

test("since: a send during the hold wakes it with the new message", async () => {
	await onFixtures(watchableKv(), async () => {
		const state = persona("woken");
		const newest = await newestOf(state);
		const held = poll({ ref: CONVERSATION }, { state, etag: `W/"${newest}"`, holdMs: 5_000 });
		await sleep(40);
		const message = await send(state);
		const { res, ms } = await held;
		assertEquals(res.status, 200);
		assert(ms < 5_000, `answered on the bump, not at the timeout (${ms} ms)`);
		const body = await res.json() as { ok: boolean; data: ChatSince };
		assertEquals(body.ok, true);
		assertEquals(body.data.messages.map((m) => m.id), [message.id]);
		assertEquals(body.data.messages[0].text, "Arrived live");
		assertEquals(body.data.truncated, false);
		assertEquals(body.data.newest, message.id);
		assertEquals(res.headers.get("etag"), `"${message.id}"`);
		assertEquals(res.headers.get("cache-control"), "no-store");
	});
});

test("since: a client behind the chat is answered at once with what it missed", async () => {
	await onFixtures(watchableKv(), async () => {
		const state = persona("behind");
		const before = await newestOf(state);
		const first = await send(state, undefined, "One");
		const second = await send(state, undefined, "Two");
		const { res, ms } = await poll({ ref: CONVERSATION }, { state, etag: `"${before}"` });
		assertEquals(res.status, 200);
		assert(ms < HOLD_MS, "no hold when there is news");
		const { data } = await res.json() as { data: ChatSince };
		assertEquals(data.messages.map((m) => m.id), [first.id, second.id]);
		assertEquals(data.newest, second.id);
	});
});

test("since: a project room is polled by its project and room, and woken by a room send", async () => {
	await onFixtures(watchableKv(), async () => {
		const state = persona("room");
		const quiet = await poll(ROOM, { state });
		assertEquals(quiet.res.status, 200, "a client holding nothing is sent the room's messages");
		const { data } = await quiet.res.json() as { data: ChatSince };
		assert(data.newest);

		const held = poll(ROOM, { state, etag: `"${data.newest}"`, holdMs: 5_000 });
		await sleep(40);
		const message = await send(state, projectChatRef(ROOM.ref, ROOM.channel), "To the room");
		const { res, ms } = await held;
		assertEquals(res.status, 200);
		assert(ms < 5_000);
		const woken = await res.json() as { data: ChatSince };
		assertEquals(woken.data.messages.map((m) => m.id), [message.id]);
	});
});
// #endregion

// #region Changes in place (PROJECTS CH1)
/** The fixture backend's sender is the viewer, so a message they sent is theirs to change. */
async function sentAndHeld(state: State, text: string) {
	const message = await send(state, undefined, text);
	const first = await poll({ ref: CONVERSATION }, { state, etag: `"${message.id}"` });
	assertEquals(first.res.status, 304);
	const etag = first.res.headers.get("etag");
	assert(etag, "a 304 names the tag to send next");
	return { message, etag };
}

test("since: an edit during the hold wakes it with the message's new words", async () => {
	await onFixtures(watchableKv(), async () => {
		const state = persona("edited");
		const { message, etag } = await sentAndHeld(state, "Frist draft");
		const held = poll({ ref: CONVERSATION }, { state, etag, holdMs: 5_000 });
		await sleep(40);
		const edited = await MessagingBackendService.editMessage(
			message.id,
			threadChatRef(CONVERSATION),
			{ text: "First draft", delta: null },
			actorOf(state),
		);
		assert(edited.ok, edited.message);
		const { res, ms } = await held;
		assertEquals(res.status, 200);
		assert(ms < 5_000, `answered on the bump (${ms} ms)`);
		const { data } = await res.json() as { data: ChatSince };
		assertEquals(data.messages, [], "no new message");
		assertEquals(data.changes.map((c) => [c.id, c.text, c.deleted]), [
			[message.id, "First draft", false],
		]);
		assert(data.changes[0].editedAt, "the edit is stamped");
		assertEquals(data.newest, message.id);
		assertEquals(data.mark, "s1");
		assertEquals(res.headers.get("etag"), `"${message.id}~s1"`);

		const quiet = await poll({ ref: CONVERSATION }, { state, etag: res.headers.get("etag") ?? "" });
		assertEquals(quiet.res.status, 304, "a change is sent once");
	});
});

test("since: a delete for everyone reaches the poll as a tombstone", async () => {
	await onFixtures(watchableKv(), async () => {
		const state = persona("deleted");
		const { message, etag } = await sentAndHeld(state, "Take this back");
		const held = poll({ ref: CONVERSATION }, { state, etag, holdMs: 5_000 });
		await sleep(40);
		const deleted = await MessagingBackendService.deleteMessage(
			message.id,
			threadChatRef(CONVERSATION),
			actorOf(state),
		);
		assert(deleted.ok, deleted.message);
		const { res } = await held;
		assertEquals(res.status, 200);
		const { data } = await res.json() as { data: ChatSince };
		assertEquals(data.changes, [
			{ id: message.id, text: "", delta: null, editedAt: null, deleted: true },
		]);
	});
});

test("since: a client that names no mark is sent the changes it may have missed", async () => {
	await onFixtures(watchableKv(), async () => {
		const state = persona("unmarked");
		const message = await send(state, undefined, "Before the page");
		await MessagingBackendService.editMessage(
			message.id,
			threadChatRef(CONVERSATION),
			{ text: "After the page", delta: null },
			actorOf(state),
		);
		const { res, ms } = await poll({ ref: CONVERSATION }, { state, etag: `"${message.id}"` });
		assertEquals(res.status, 200);
		assert(ms < HOLD_MS, "answered at once");
		const { data } = await res.json() as { data: ChatSince };
		assertEquals(data.changes.map((c) => c.text), ["After the page"]);
	});
});
// #endregion

// #region Without KV
test("since: without KV an up-to-date poll is answered at once with Retry-After: 5", async () => {
	await onFixtures(null, async () => {
		const state = persona("nokv");
		const newest = await newestOf(state);
		const { res, ms } = await poll({ ref: CONVERSATION }, {
			state,
			etag: `"${newest}"`,
			holdMs: 5_000,
		});
		assertEquals(res.status, 304);
		assert(ms < 1_000, `not held (${ms} ms)`);
		assertEquals(res.headers.get("retry-after"), "5");

		const message = await send(state);
		const next = await poll({ ref: CONVERSATION }, { state, etag: `"${newest}"`, holdMs: 5_000 });
		assertEquals(next.res.status, 200, "the next poll still finds the message");
		assertEquals(next.res.headers.get("retry-after"), "5");
		const { data } = await next.res.json() as { data: ChatSince };
		assertEquals(data.messages.map((m) => m.id), [message.id]);
	});
});
// #endregion
