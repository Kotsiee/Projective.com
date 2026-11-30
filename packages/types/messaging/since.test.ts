import { assertEquals } from "@std/assert";
import {
	canonicalStamp,
	ChatSinceQuerySchema,
	ChatSinceSchema,
	isChangeMark,
	messageEtag,
	parseSinceEtag,
	ReactionChangeSchema,
	SINCE_MAX_MESSAGES,
	sinceChatRef,
	sinceEtag,
} from "./since.ts";

/**
 * messaging.since — the long-poll's address and entity tags (Decision #339, ruling N2): the chat a
 * poll names, and the newest message id and change mark carried in `ETag` / `If-None-Match`.
 */

const REF = "cht-23456789ab";
const ID = "44444444-4444-4444-8444-444444444444";
const MARK = "2026-11-27T23:12:01.123400Z";

Deno.test("sinceChatRef: a ref alone is a thread; a ref with a channel is the project's room or thread", () => {
	assertEquals(sinceChatRef({ ref: REF }), { kind: "thread", ref: REF });
	assertEquals(sinceChatRef({ ref: "prj-23456789ab", channel: "discussion" }), {
		kind: "room",
		ref: "prj-23456789ab",
		channel: "discussion",
	});
	assertEquals(sinceChatRef({ ref: "prj-23456789ab", channel: REF }), {
		kind: "thread",
		ref: REF,
		project: "prj-23456789ab",
	});
});

Deno.test("ChatSinceQuerySchema: a ref is required and bounded", () => {
	assertEquals(ChatSinceQuerySchema.safeParse({}).success, false);
	assertEquals(ChatSinceQuerySchema.safeParse({ ref: "" }).success, false);
	assertEquals(ChatSinceQuerySchema.safeParse({ ref: "x".repeat(121) }).success, false);
	assertEquals(ChatSinceQuerySchema.safeParse({ ref: REF, channel: "general" }).success, true);
});

Deno.test("entity tags: a client's first tag is the bare newest id", () => {
	assertEquals(messageEtag(ID), `"${ID}"`);
	assertEquals(parseSinceEtag(messageEtag(ID)), { newest: ID, mark: null });
	assertEquals(parseSinceEtag(`W/"${ID}"`), { newest: ID, mark: null }, "a weak tag is the same");
	assertEquals(parseSinceEtag(`"${ID}", "other"`)?.newest, ID, "the first tag of a list");
	assertEquals(parseSinceEtag(`  "${ID}"  `)?.newest, ID);
});

Deno.test("entity tags: the newest id and the mark round-trip through ETag and If-None-Match", () => {
	assertEquals(sinceEtag({ newest: ID, mark: MARK }), `"${ID}~${MARK}"`);
	assertEquals(parseSinceEtag(sinceEtag({ newest: ID, mark: MARK })), { newest: ID, mark: MARK });
	assertEquals(parseSinceEtag(sinceEtag({ newest: null, mark: MARK })), {
		newest: null,
		mark: MARK,
	});
	assertEquals(parseSinceEtag(sinceEtag({ newest: ID, mark: "s12" })), { newest: ID, mark: "s12" });
	assertEquals(sinceEtag({ newest: null, mark: null }), '"-"', "an empty chat with no mark");
	assertEquals(parseSinceEtag('"-"'), { newest: null, mark: null });
});

Deno.test("entity tags: a mark no server writes is dropped, never passed on", () => {
	for (const mark of ["now", "2026-11-27", "2026-11-27T23:12:01Z", "x')or(", "s-1"]) {
		assertEquals(parseSinceEtag(`"${ID}~${mark}"`), { newest: ID, mark: null }, mark);
		assertEquals(isChangeMark(mark), false, mark);
	}
	assertEquals(isChangeMark(MARK), true);
	assertEquals(parseSinceEtag(`"${ID}~a,b"`), null, "a comma ends the first tag of a list");
});

Deno.test("entity tags: nothing a message id could be reads as no anchor", () => {
	for (const header of [null, undefined, "", "*", '""', ID, `"${"x".repeat(81)}"`, '"a b"']) {
		assertEquals(parseSinceEtag(header), null, JSON.stringify(header));
	}
	assertEquals(SINCE_MAX_MESSAGES, 50);
});

Deno.test("canonicalStamp: Postgres instants become one sortable, microsecond-exact form", () => {
	assertEquals(canonicalStamp("2026-11-27T23:12:01.1234+00:00"), MARK, "the fraction is padded");
	assertEquals(canonicalStamp("2026-11-27T23:12:01+00:00"), "2026-11-27T23:12:01.000000Z");
	assertEquals(canonicalStamp("2026-11-27 23:12:01.123456+00"), "2026-11-27T23:12:01.123456Z");
	assertEquals(
		canonicalStamp("2026-11-28T01:12:01.000007+02:00"),
		"2026-11-27T23:12:01.000007Z",
		"an offset moves the clock, never the microseconds",
	);
	assertEquals(canonicalStamp("2026-11-27T23:12:01.123456Z"), "2026-11-27T23:12:01.123456Z");
	for (const value of [null, undefined, "", "yesterday", "2026-11-27"]) {
		assertEquals(canonicalStamp(value), null, String(value));
	}
	// Trimmed fractions sort wrongly as written; canonical ones sort as instants.
	const a = canonicalStamp("2026-11-27T23:12:01.12+00:00") ?? "";
	const b = canonicalStamp("2026-11-27T23:12:01.123+00:00") ?? "";
	assertEquals(a < b, true);
});

Deno.test("ChatSinceSchema: an answer carries messages, changes, reaction changes, the newest id and the mark", () => {
	const answer = {
		messages: [],
		changes: [{ id: ID, text: "", delta: null, editedAt: null, deleted: true }],
		reactions: [{ id: ID, reactions: [{ emoji: "👍", count: 2, mine: true }] }],
		truncated: false,
		newest: ID,
		mark: MARK,
	};
	assertEquals(ChatSinceSchema.safeParse(answer).success, true);
	assertEquals(ChatSinceSchema.safeParse({ ...answer, mark: "now" }).success, false);
	const { reactions: _, ...withoutReactions } = answer;
	assertEquals(
		ChatSinceSchema.safeParse(withoutReactions).success,
		false,
		"reactions is part of the wire",
	);
});

Deno.test("ReactionChangeSchema: a message's buckets as they now stand; empty means nobody is left (PRD-E20)", () => {
	assertEquals(ReactionChangeSchema.safeParse({ id: ID, reactions: [] }).success, true);
	assertEquals(
		ReactionChangeSchema.safeParse({ id: ID, reactions: [{ emoji: "👍", count: 0, mine: false }] })
			.success,
		false,
		"a bucket is never empty",
	);
	const seven = Array.from({ length: 7 }, (_, i) => ({ emoji: `e${i}`, count: 1, mine: false }));
	assertEquals(
		ReactionChangeSchema.safeParse({ id: ID, reactions: seven }).success,
		false,
		"never more buckets than REACTION_EMOJI",
	);
});
