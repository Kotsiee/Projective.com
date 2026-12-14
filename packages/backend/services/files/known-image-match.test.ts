import { assertEquals } from "@std/assert";
import {
	type KnownImageCandidate,
	knownImageMatch,
	type KnownImageMatcher,
	NONE_MATCHER,
} from "./known-image-match.ts";
import { test } from "@projective/testing";
import process from "node:process";

// #region Fixtures
const candidate: KnownImageCandidate = {
	rowId: "row-1",
	purpose: "contact",
	bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
	mime: "image/png",
	decoded: null,
};

/** A fake provider that answers `verdict` (or throws) and counts its calls. */
function fake(verdict: "clear" | "match" | "throw"): KnownImageMatcher & { calls: number } {
	const matcher = {
		name: "fake_list",
		calls: 0,
		match() {
			matcher.calls++;
			return verdict === "throw"
				? Promise.reject(new Error("provider down"))
				: Promise.resolve(verdict);
		},
	};
	return matcher;
}
// #endregion

test("H1: with the gate off the matcher is never called, and every picture is clear", async () => {
	const matcher = fake("match");
	assertEquals(await knownImageMatch(candidate, { live: false, matcher }), { kind: "clear" });
	assertEquals(matcher.calls, 0);
});

test("H1: HASH_MATCH_LIVE unset reads as off", async () => {
	const before = process.env.HASH_MATCH_LIVE;
	try {
		delete process.env.HASH_MATCH_LIVE;
		const matcher = fake("match");
		assertEquals(await knownImageMatch(candidate, { matcher }), { kind: "clear" });
		assertEquals(matcher.calls, 0);
	} finally {
		if (before !== undefined) process.env.HASH_MATCH_LIVE = before;
	}
});

test("H1: live, a match holds the picture for known_hash_match and names the matcher", async () => {
	const matcher = fake("match");
	assertEquals(await knownImageMatch(candidate, { live: true, matcher }), {
		kind: "hold",
		reason: "known_hash_match",
		matcher: "fake_list",
	});
	assertEquals(matcher.calls, 1);
	assertEquals(await knownImageMatch(candidate, { live: true, matcher: fake("clear") }), {
		kind: "clear",
	});
});

test("H1: live, a matcher that fails fails closed", async () => {
	assertEquals(await knownImageMatch(candidate, { live: true, matcher: fake("throw") }), {
		kind: "unavailable",
	});
});

test("H1: the only wired matcher sends nothing and never matches", async () => {
	assertEquals(NONE_MATCHER.name, "none");
	assertEquals(await knownImageMatch(candidate, { live: true }), { kind: "clear" });
});
