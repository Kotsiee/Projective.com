/**
 * even-split.parity — the ONE even split (`evenSplit`, Decision #338 ruling P5 (e)) held to a
 * fixture: `floor(total / n)` basis points each, the integer remainder on the owner, or on the first
 * member when the owner is not among them, so the shares always total exactly what was split. The
 * server's even template and the editor's "Split evenly" both call it.
 */
import { assertEquals } from "@std/assert";
import { evenSplit } from "./policy.ts";
import { test } from "@projective/testing";

/** One split, worked by hand: who, the owner, the total, and the basis points each receives. */
interface SplitRow {
	ids: string[];
	owner: string | null;
	total?: number;
	bp: number[];
}

const ROWS: readonly SplitRow[] = [
	{ ids: [], owner: null, bp: [] },
	{ ids: ["o"], owner: "o", bp: [10_000] },
	{ ids: ["a", "b"], owner: null, bp: [5_000, 5_000] },
	// Odd splits: the dust lands on the owner.
	{ ids: ["a", "o", "c"], owner: "o", bp: [3_333, 3_334, 3_333] },
	{
		ids: ["a", "b", "c", "d", "e", "f", "g"],
		owner: "g",
		bp: [1_428, 1_428, 1_428, 1_428, 1_428, 1_428, 1_432],
	},
	// No owner among them: the first member takes it.
	{ ids: ["x", "y", "z"], owner: "not-a-member", bp: [3_334, 3_333, 3_333] },
	{ ids: ["x", "y", "z"], owner: null, bp: [3_334, 3_333, 3_333] },
	// What the held stakes leave: the editor splits the rest.
	{ ids: ["b", "c"], owner: null, total: 5_001, bp: [2_501, 2_500] },
	{ ids: ["b", "c"], owner: "c", total: 0, bp: [0, 0] },
];

for (const row of ROWS) {
	const total = row.total ?? 10_000;
	test(`evenSplit ${row.ids.length} over ${total} bp, owner ${row.owner}`, () => {
		const split = evenSplit(row.ids, row.owner, row.total);
		assertEquals(split.map((s) => s.memberId), row.ids);
		assertEquals(split.map((s) => s.shareBp), row.bp);
		if (row.ids.length > 0) assertEquals(split.reduce((sum, s) => sum + s.shareBp, 0), total);
	});
}
