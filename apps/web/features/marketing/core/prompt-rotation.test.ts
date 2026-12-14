import { assert, assertEquals } from "@std/assert";
import { createPromptRotation, uniquePrompts } from "./prompt-rotation.ts";
import { test } from "@projective/testing";

/** A seeded LCG, so every run draws the same shuffles. */
function seeded(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}

const POOL = Array.from({ length: 13 }, (_, i) => `Term ${i}`);

test("uniquePrompts drops blanks and case-insensitive repeats, keeping first-seen order", () => {
	assertEquals(uniquePrompts(["UI kit", " ui KIT ", "", "Brand", "brand", "Motion"]), [
		"UI kit",
		"Brand",
		"Motion",
	]);
});

test("the first batch is the head of the pool, so the server and hydration agree", () => {
	const r = createPromptRotation(POOL, 4, seeded(1));
	assertEquals(r.first, ["Term 0", "Term 1", "Term 2", "Term 3"]);
	assert(r.rotates);
});

test("a pool no larger than one batch does not rotate", () => {
	const r = createPromptRotation(["A", "B", "a", "C"], 4, seeded(2));
	assertEquals(r.first, ["A", "B", "C"]);
	assert(!r.rotates);
	assertEquals(r.next(r.first), ["A", "B", "C"]);
});

test("no batch repeats a term, nor any term of the batch before it", () => {
	for (const seed of [1, 7, 42, 99, 1234]) {
		const r = createPromptRotation(POOL, 4, seeded(seed));
		let current = r.first;
		for (let i = 0; i < 60; i++) {
			const batch = r.next(current);
			assertEquals(batch.length, 4);
			assertEquals(new Set(batch).size, 4, `duplicate in ${batch}`);
			for (const t of batch) assert(!current.includes(t), `${t} repeated back-to-back`);
			current = batch;
		}
	}
});

test("every term is shown once before any term repeats", () => {
	const r = createPromptRotation(POOL, 4, seeded(5));
	const shown = [...r.first];
	let current = r.first;
	// 13 terms: the first batch plus the 9 left need three more batches to cover the pool.
	while (shown.length < POOL.length) {
		current = r.next(current);
		shown.push(...current);
	}
	assertEquals(new Set(shown.slice(0, POOL.length)).size, POOL.length);
});

test("a pool between one and two batches still never duplicates inside a batch", () => {
	const r = createPromptRotation(["A", "B", "C", "D", "E", "F"], 4, seeded(3));
	let current = r.first;
	for (let i = 0; i < 30; i++) {
		current = r.next(current);
		assertEquals(new Set(current).size, 4);
	}
});
