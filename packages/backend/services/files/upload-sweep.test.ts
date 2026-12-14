import { assertEquals } from "@std/assert";
import { type StaleUpload, sweepStaleUploads, type UploadSweepDeps } from "./upload-sweep.ts";
import { test } from "@projective/testing";

const NOW = new Date("2026-11-30T12:00:00Z");

function harness(rows: StaleUpload[], over: Partial<UploadSweepDeps> = {}) {
	const calls = {
		listed: [] as string[][],
		marked: [] as string[],
		removed: [] as string[],
		restored: [] as string[],
	};
	const deps: UploadSweepDeps = {
		dials: () => Promise.resolve({ pendingHours: 24, scanningMinutes: 30 }),
		listStale: (pendingBefore, scanningBefore) => {
			calls.listed.push([pendingBefore, scanningBefore]);
			return Promise.resolve(rows);
		},
		// A row a person claimed in the meantime (`b`) is no longer in the state it was found in.
		markError: (ids) => {
			const done = ids.filter((id) => id !== "b");
			calls.marked.push(...done);
			return Promise.resolve(done);
		},
		restore: (ids) => {
			calls.restored.push(...ids);
			return Promise.resolve();
		},
		remove: (_bucket, paths) => {
			calls.removed.push(...paths);
			return Promise.resolve(true);
		},
		now: () => NOW,
		...over,
	};
	return { deps, calls };
}

const ROWS: StaleUpload[] = [
	{ id: "a", storage_path: "u/a/file.pdf", status: "pending_upload" },
	{ id: "b", storage_path: "u/b/file.pdf", status: "pending_upload" },
	{ id: "c", storage_path: "u/c/file.png", status: "scanning" },
];

test("sweep: stale rows are marked error first; only the marked rows' objects are deleted", async () => {
	const h = harness(ROWS);
	const result = await sweepStaleUploads(100, h.deps);
	assertEquals(result.data, { swept: 2, retried: 0 });
	assertEquals(h.calls.listed[0], ["2026-11-29T12:00:00.000Z", "2026-11-30T11:30:00.000Z"]);
	assertEquals(h.calls.marked, ["a", "c"]);
	assertEquals(
		h.calls.removed,
		["u/a/file.pdf", "u/c/file.png"],
		"b was claimed meanwhile: its object stays",
	);
});

test("sweep: when Storage refuses, the rows are put back so no object is orphaned", async () => {
	const h = harness(ROWS, { remove: () => Promise.resolve(false) });
	const result = await sweepStaleUploads(100, h.deps);
	assertEquals(result.data, { swept: 0, retried: 2 });
	assertEquals(h.calls.restored, ["a", "c"]);
});

test("sweep: nothing stale, nothing written", async () => {
	const h = harness([]);
	const result = await sweepStaleUploads(100, h.deps);
	assertEquals(result.data, { swept: 0, retried: 0 });
	assertEquals([h.calls.marked, h.calls.removed], [[], []]);
});
