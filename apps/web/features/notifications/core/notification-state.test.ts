/// <reference lib="dom" />
import { assertEquals } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { POLL_MS } from "./notification-model.ts";
import { sourceModule, test } from "@projective/testing";
import { readFile } from "node:fs/promises";

// #region Seam-free import
// `notification-state.ts` reaches `@web/utils/dev-seam.ts`, whose `dev.ts` reads Vite's
// `import.meta.env.DEV` at module scope (undefined in a unit test). Same technique as
// `projects/core/board-access.test.ts`: load the module from source with the seam swapped for a stub.
const DEV_SEAM = "@web/utils/dev-seam.ts";
const SEAM_STUB = "export function readDevSeam() { return null; }\n" +
	"export function subscribeDevSeam() { return () => {}; }\n";

async function seamFreeUrl(file: URL): Promise<string> {
	let source = await readFile(file, "utf8");
	const specs = new Set([...source.matchAll(/\bfrom\s+"([^"]+)"/g)].map((m) => m[1]));
	for (const spec of specs) {
		let target: string;
		if (spec === DEV_SEAM) target = await sourceModule(SEAM_STUB, "js");
		else if (spec.startsWith(".")) {
			const dep = new URL(spec, file);
			target = (await readFile(dep, "utf8")).includes(DEV_SEAM) ? await seamFreeUrl(dep) : dep.href;
		} else target = import.meta.resolve(spec);
		source = source.replaceAll(`"${spec}"`, `"${target}"`);
	}
	return await sourceModule(source, "ts");
}

const { inboxArrivals, inboxSummary, startInboxPolling }: typeof import("./notification-state.ts") =
	await import(await seamFreeUrl(new URL("./notification-state.ts", import.meta.url)));
// By the address the seam-free copy imports it from, so both hold one signal.
const { chatWasRead }: typeof import("./chat-reads.ts") = await import(
	new URL("./chat-reads.ts", import.meta.url).href
);
// #endregion

test("the poller reads /summary on its cadence, pulses on arrivals and pauses while hidden", async () => {
	using time = new FakeTime(0);
	let calls = 0;
	let total = 1;
	const realFetch = globalThis.fetch;
	// A plain object, not a `Response`: reading a real body needs an event-loop turn FakeTime never gives.
	globalThis.fetch = (() => {
		calls++;
		const body = { ok: true, unread: total, unseen: total, total, byCategory: {} };
		return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
	}) as unknown as typeof fetch;
	const listeners = new Map<string, () => void>();
	const doc = {
		visibilityState: "visible",
		addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
		removeEventListener: (type: string) => listeners.delete(type),
	};
	Object.defineProperty(globalThis, "document", { value: doc, configurable: true });
	try {
		const stop = startInboxPolling();
		await time.runMicrotasks();
		assertEquals(calls, 1);
		assertEquals(inboxSummary.value?.total, 1);
		const pulse = inboxArrivals.value;

		total = 2;
		await time.tickAsync(POLL_MS);
		await time.runMicrotasks();
		assertEquals(calls, 2);
		assertEquals(inboxArrivals.value, pulse + 1);

		doc.visibilityState = "hidden";
		listeners.get("visibilitychange")!();
		await time.tickAsync(POLL_MS * 3);
		assertEquals(calls, 2);

		doc.visibilityState = "visible";
		listeners.get("visibilitychange")!();
		await time.runMicrotasks();
		assertEquals(calls, 3);

		stop();
		await time.tickAsync(POLL_MS * 2);
		assertEquals(calls, 3);
	} finally {
		globalThis.fetch = realFetch;
		Reflect.deleteProperty(globalThis, "document");
	}
});

// #region A chat was read (Decision #803)
/** Run the poller over summaries a test answers one at a time, in whatever order it likes. */
async function withPoller(
	fn: (
		reads: ((messages: number) => void)[],
		settle: () => Promise<void>,
	) => Promise<void>,
): Promise<void> {
	using time = new FakeTime(0);
	const realFetch = globalThis.fetch;
	const reads: ((messages: number) => void)[] = [];
	globalThis.fetch = (() =>
		new Promise((resolve) => {
			reads.push((messages) => {
				const byCategory = messages > 0 ? { messages } : {};
				const body = { ok: true, unread: messages, unseen: messages, total: 3, byCategory };
				resolve({ ok: true, json: () => Promise.resolve(body) });
			});
		})) as unknown as typeof fetch;
	const doc = {
		visibilityState: "visible",
		addEventListener: () => {},
		removeEventListener: () => {},
	};
	Object.defineProperty(globalThis, "document", { value: doc, configurable: true });
	inboxSummary.value = null;
	const stop = startInboxPolling();
	try {
		await fn(reads, () => time.runMicrotasks());
	} finally {
		stop();
		globalThis.fetch = realFetch;
		Reflect.deleteProperty(globalThis, "document");
	}
}

test("reading a chat re-reads the summary at once, so the Messages dot goes out", async () => {
	await withPoller(async (reads, settle) => {
		assertEquals(reads.length, 1, "starting the poller is one read, not two");
		reads[0](1);
		await settle();
		assertEquals(inboxSummary.value?.byCategory.messages, 1);

		chatWasRead();
		assertEquals(reads.length, 2);
		reads[1](0);
		await settle();
		assertEquals(inboxSummary.value?.byCategory.messages, undefined);

		chatWasRead();
		assertEquals(reads.length, 2, "no message notice is unread, so there is nothing to re-read");
	});
});

test("a summary taken before the chat was read cannot light the dot again", async () => {
	await withPoller(async (reads, settle) => {
		// The page's first summary is still on its way when the chat's read mark is accepted.
		chatWasRead();
		assertEquals(reads.length, 2);
		reads[1](0);
		await settle();
		reads[0](1);
		await settle();
		assertEquals(inboxSummary.value?.byCategory.messages, undefined);
	});
});

test("a chat read after the poller stopped reads nothing", async () => {
	let sent: unknown[] = [];
	await withPoller((reads) => {
		sent = reads;
		return Promise.resolve();
	});
	chatWasRead();
	assertEquals(sent.length, 1);
});
// #endregion
