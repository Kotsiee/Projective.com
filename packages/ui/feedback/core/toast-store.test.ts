import { assertEquals, assertStrictEquals } from "@std/assert";
import { upsertToast } from "./toast-store.ts";
import type { ToastMessage } from "../types/mod.ts";
import { test } from "@projective/testing";

/**
 * The stack's de-duplication contract: a named toast pushed again replaces itself in its own slot,
 * and an unnamed or new one still stacks.
 */

const a: ToastMessage = { id: "a", summary: "First" };
const b: ToastMessage = { id: "b", summary: "Second" };

test("upsertToast — a new id is appended", () => {
	assertEquals(upsertToast([a], b).map((t) => t.id), ["a", "b"]);
});

test("upsertToast — a repeated id replaces the showing toast in its own slot", () => {
	const renewed: ToastMessage = { id: "a", summary: "First, again" };
	const next = upsertToast([a, b], renewed);
	assertEquals(next.map((t) => t.id), ["a", "b"]);
	// The swapped object is the NEW message, so the row sees a different item and restarts its timer.
	assertStrictEquals(next[0], renewed);
	assertStrictEquals(next[1], b);
});

test("upsertToast — never mutates the stack it was given", () => {
	const stack = [a];
	upsertToast(stack, { id: "a", summary: "Changed" });
	assertStrictEquals(stack[0], a);
	assertEquals(stack.length, 1);
});
