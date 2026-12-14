import { assertEquals, assertThrows } from "@std/assert";
import { SlidingWindowLimiter, takeAll } from "./rate-limit.ts";
import { test } from "@projective/testing";

const RULE = { max: 3, windowMs: 1_000 } as const;

test("allows up to the ceiling inside one window, then refuses", () => {
	const limiter = new SlidingWindowLimiter(RULE);
	assertEquals(limiter.take("a", 0).allowed, true);
	assertEquals(limiter.take("a", 100).allowed, true);
	const third = limiter.take("a", 200);
	assertEquals(third.allowed, true);
	assertEquals(third.remaining, 0);
	const fourth = limiter.take("a", 300);
	assertEquals(fourth.allowed, false);
	assertEquals(fourth.retryAfterMs, 700);
});

test("the window SLIDES — the allowance returns as the oldest event ages out", () => {
	const limiter = new SlidingWindowLimiter(RULE);
	limiter.take("a", 0);
	limiter.take("a", 400);
	limiter.take("a", 800);
	assertEquals(limiter.take("a", 999).allowed, false);
	// At 1001 the event stamped at 0 has left the window: one slot back, not a whole bucket.
	const back = limiter.take("a", 1_001);
	assertEquals(back.allowed, true);
	assertEquals(back.remaining, 0);
	assertEquals(limiter.take("a", 1_002).allowed, false);
});

test("a refused call does not count — hammering the door does not push it further away", () => {
	const limiter = new SlidingWindowLimiter(RULE);
	limiter.take("a", 0);
	limiter.take("a", 0);
	limiter.take("a", 0);
	for (let t = 1; t < 999; t += 100) assertEquals(limiter.take("a", t).allowed, false);
	assertEquals(limiter.take("a", 1_001).allowed, true);
});

test("keys are independent", () => {
	const limiter = new SlidingWindowLimiter(RULE);
	for (let i = 0; i < 3; i++) limiter.take("a", i);
	assertEquals(limiter.take("a", 3).allowed, false);
	assertEquals(limiter.take("b", 3).allowed, true);
});

test("peek reports without counting", () => {
	const limiter = new SlidingWindowLimiter(RULE);
	assertEquals(limiter.peek("a", 0).remaining, 3);
	assertEquals(limiter.peek("a", 0).remaining, 3);
	limiter.take("a", 0);
	assertEquals(limiter.peek("a", 0).remaining, 2);
});

test("reset forgets every counter, and a degenerate rule is refused at construction", () => {
	const limiter = new SlidingWindowLimiter(RULE);
	for (let i = 0; i < 3; i++) limiter.take("a", i);
	limiter.reset();
	assertEquals(limiter.take("a", 3).allowed, true);
	assertThrows(() => new SlidingWindowLimiter({ max: 0, windowMs: 1 }), RangeError);
});

test("takeAll counts against every bucket when all have room", () => {
	const byClient = new SlidingWindowLimiter({ max: 5, windowMs: 1_000 });
	const byIdentifier = new SlidingWindowLimiter(RULE);
	const decision = takeAll([
		{ limiter: byClient, key: "ip" },
		{ limiter: byIdentifier, key: "a@b.c" },
	], 0);
	assertEquals(decision.allowed, true);
	assertEquals(decision.remaining, 2);
	assertEquals(byClient.peek("ip", 0).remaining, 4);
	assertEquals(byIdentifier.peek("a@b.c", 0).remaining, 2);
});

test("takeAll refuses when ANY bucket is full, and then counts against none", () => {
	const byClient = new SlidingWindowLimiter({ max: 5, windowMs: 1_000 });
	const byIdentifier = new SlidingWindowLimiter(RULE);
	for (let i = 0; i < 3; i++) byIdentifier.take("a@b.c", i);
	const decision = takeAll([
		{ limiter: byClient, key: "ip" },
		{ limiter: byIdentifier, key: "a@b.c" },
	], 100);
	assertEquals(decision.allowed, false);
	assertEquals(decision.retryAfterMs, 900);
	// The refused identifier did not spend the client address's allowance.
	assertEquals(byClient.peek("ip", 100).remaining, 5);
});
