import { assert, assertEquals } from "@std/assert";
import {
	ACTIVITY_START,
	type ActivityCursor,
	decodeActivityCursor,
	encodeActivityCursor,
	isActivityEnd,
	type MergeableEvent,
	mergeActivity,
	pageInMemory,
} from "./activity-cursor.ts";
import { test } from "@projective/testing";

/**
 * The activity stream's keyset: a cursor that round-trips, decodes total, and a merge that pages up to
 * three interleaved sources without skipping or repeating an event.
 */

// #region Codec
test("a cursor round-trips through ?before=", () => {
	const cursor: ActivityCursor = {
		ledger: "k:abc",
		submissions: {
			at: "2026-11-30 10:00:00.123456+00",
			id: "7a010c3d-0a24-4910-a512-71b47c30fc63",
		},
		members: { at: "2026-11-29T09:00:00.000Z", id: "member:m-1" },
	};
	const encoded = encodeActivityCursor(cursor);
	assert(encoded?.startsWith("a:"));
	assertEquals(decodeActivityCursor(encoded), cursor);
});

test("an exhausted stream has no next cursor", () => {
	const spent: ActivityCursor = { ledger: "end", submissions: "end", members: "end" };
	assertEquals(encodeActivityCursor(spent), null);
	assert(isActivityEnd(spent));
	assertEquals(isActivityEnd({ ...spent, members: null }), false);
});

test("anything malformed decodes to the first page", () => {
	for (
		const value of [null, undefined, "", "k:abc", "a:!!!", "a:bm90IGpzb24", `a:${"x".repeat(700)}`]
	) {
		assertEquals(decodeActivityCursor(value), ACTIVITY_START, String(value));
	}
});

test("a position of the wrong shape reads as its start; a cursor without members starts them", () => {
	const json = btoa(JSON.stringify({ l: "end", s: { at: 3, id: null } })).replace(/=+$/, "");
	assertEquals(decodeActivityCursor(`a:${json}`), {
		ledger: "end",
		submissions: null,
		members: null,
	});
});
// #endregion

// #region Merge
interface E extends MergeableEvent {
	n: number;
}

/** Three sources over one timeline, each newest first, as their keysets order them. */
function sources(): { ledger: E[]; subs: E[]; members: E[] } {
	const ledger: E[] = [];
	const subs: E[] = [];
	const members: E[] = [];
	for (let n = 40; n >= 1; n--) {
		const at = new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
		const id = String(n).padStart(2, "0");
		// Every third minute is a submission, every seventh a membership change; minute 21 has one of
		// each in the same millisecond.
		if (n % 7 === 0) members.push({ source: "members", at, id: `m${id}`, n });
		if (n % 3 === 0) subs.push({ source: "submissions", at, id: `s${id}`, n });
		if ((n % 3 !== 0 && n % 7 !== 0) || n === 21) {
			ledger.push({ source: "ledger", at, id: `l${id}`, n });
		}
	}
	return { ledger, subs, members };
}

/** A source page after `from` (the id of the last event already shown), `size` long. */
function pageOf(all: E[], from: string | null, size: number): { events: E[]; more: boolean } {
	const start = from === null ? 0 : all.findIndex((e) => e.id === from) + 1;
	const events = all.slice(start, start + size);
	return { events, more: start + size < all.length };
}

test("paging the merged stream visits every event once, in order, whatever the page size", () => {
	const { ledger, subs, members } = sources();
	const total = ledger.length + subs.length + members.length;
	for (const size of [1, 2, 5, 7, 30]) {
		let cursor: ActivityCursor = ACTIVITY_START;
		const seen: E[] = [];
		for (let guard = 0; guard < 300 && !isActivityEnd(cursor); guard++) {
			const l = cursor.ledger === "end" ? null : pageOf(ledger, cursor.ledger, size);
			const s = cursor.submissions === "end"
				? null
				: pageOf(subs, cursor.submissions?.id ?? null, size);
			const m = cursor.members === "end" ? null : pageInMemory(members, cursor.members, size);
			const merged = mergeActivity<E>({
				ledger: l ? { ...l, from: cursor.ledger === "end" ? null : cursor.ledger } : null,
				submissions: s
					? { ...s, from: cursor.submissions === "end" ? null : cursor.submissions }
					: null,
				members: m ? { ...m, from: cursor.members === "end" ? null : cursor.members } : null,
				limit: size,
				resumeLedger: (last) => last.id,
				resumeSubmissions: (last) => ({ at: last.at, id: last.id }),
				resumeMembers: (last) => ({ at: last.at, id: last.id }),
			});
			seen.push(...merged.events);
			cursor = merged.next;
		}
		assertEquals(seen.length, total, `size ${size}`);
		assertEquals(new Set(seen.map((e) => e.id)).size, total, `no repeats at size ${size}`);
		for (let i = 1; i < seen.length; i++) {
			assert(Date.parse(seen[i - 1].at) >= Date.parse(seen[i].at), `newest first at size ${size}`);
		}
	}
});

test("a source the page showed none of resumes where it was", () => {
	const ledger: E[] = [{ source: "ledger", at: "2026-11-01T00:00:00.000Z", id: "old", n: 1 }];
	const subs: E[] = [{ source: "submissions", at: "2026-11-30T00:00:00.000Z", id: "new", n: 2 }];
	const merged = mergeActivity<E>({
		ledger: { events: ledger, more: false, from: "k:start" },
		submissions: { events: subs, more: false, from: null },
		limit: 1,
		resumeLedger: (last) => last.id,
		resumeSubmissions: (last) => ({ at: last.at, id: last.id }),
	});
	assertEquals(merged.events.map((e) => e.id), ["new"]);
	assertEquals(merged.next, { ledger: "k:start", submissions: "end", members: "end" });
});

test("a source not read is spent", () => {
	const merged = mergeActivity<E>({
		ledger: null,
		submissions: { events: [], more: false, from: null },
		limit: 10,
		resumeLedger: (last) => last.id,
		resumeSubmissions: (last) => ({ at: last.at, id: last.id }),
	});
	assertEquals(merged.events, []);
	assertEquals(merged.next, { ledger: "end", submissions: "end", members: "end" });
});

test("an in-memory source pages strictly after its position", () => {
	const { members } = sources();
	const first = pageInMemory(members, null, 2);
	assertEquals(first.events.map((e) => e.id), ["m35", "m28"]);
	assert(first.more);
	const second = pageInMemory(members, { at: first.events[1].at, id: first.events[1].id }, 10);
	assertEquals(second.events.map((e) => e.id), ["m21", "m14", "m07"]);
	assertEquals(second.more, false);
});
// #endregion
