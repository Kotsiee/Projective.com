import { assertEquals } from "@std/assert";
import {
	ERASED_FILES_PER_CLAIM,
	type ErasureSweepDeps,
	MAX_CLAIMS_PER_RUN,
	runErasureSweep,
} from "./erasure-sweep.ts";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const C = "cccccccc-0000-4000-8000-000000000003";

const CLAIM = [
	{ item_id: A, bucket_id: "personal", storage_path: "u/a.png" },
	{ item_id: A, bucket_id: "personal", storage_path: "u/a.sm.webp" },
	{ item_id: B, bucket_id: "messages", storage_path: "u/b.pdf" },
	{ item_id: C, bucket_id: "showcase", storage_path: "u/c.png" },
];

/** A Storage that holds `stored`: remove takes what it has, exists reads it. */
function deps(over: Partial<ErasureSweepDeps> = {}, claims: unknown[][] = [CLAIM]) {
	const stored = new Set(CLAIM.map((o) => `${o.bucket_id}/${o.storage_path}`));
	const removed: Array<[string, readonly string[]]> = [];
	const released: string[][] = [];
	const purged: number[] = [];
	let claim = 0;
	const d: ErasureSweepDeps = {
		purge: (limit) => {
			purged.push(limit);
			return Promise.resolve({ data: 2, error: null });
		},
		claim: () => Promise.resolve({ data: claims[claim++] ?? [], error: null }),
		remove: (bucket, paths) => {
			removed.push([bucket, paths]);
			const gone = paths.filter((p) => stored.delete(`${bucket}/${p}`));
			return Promise.resolve(gone);
		},
		exists: (bucket, path) => Promise.resolve(stored.has(`${bucket}/${path}`)),
		release: (ids) => {
			released.push(ids);
			return Promise.resolve({ data: ids.length, error: null });
		},
		...over,
	};
	return { d, removed, released, purged, stored };
}

Deno.test("erasure sweep: runs the due erasures, removes every claimed object per bucket, confirms each, hands nothing back", async () => {
	const { d, removed, released, purged, stored } = deps();
	const run = await runErasureSweep(100, d);
	assertEquals(run.ok && run.data, { completed: 2, files: { purged: 3, failed: 0 } });
	assertEquals(purged, [100]);
	assertEquals(removed, [
		["personal", ["u/a.png", "u/a.sm.webp"]],
		["messages", ["u/b.pdf"]],
		["showcase", ["u/c.png"]],
	]);
	assertEquals(released, []);
	assertEquals(stored.size, 0);
});

Deno.test("erasure sweep: an object Storage no longer has is confirmed gone, not retried", async () => {
	const { d, released, stored } = deps();
	stored.delete("messages/u/b.pdf");
	const run = await runErasureSweep(100, d);
	assertEquals(run.ok && run.data, { completed: 2, files: { purged: 3, failed: 0 } });
	assertEquals(released, []);
});

Deno.test("erasure sweep: a bucket Storage refuses leaves its files claimed for the next run, and the run stops claiming", async () => {
	const { d, released } = deps({
		remove: (bucket) => Promise.resolve(bucket === "messages" ? null : []),
	}, [
		CLAIM,
		CLAIM,
	]);
	let claims = 0;
	const claim = d.claim;
	d.claim = (limit) => {
		claims++;
		return claim(limit);
	};
	const run = await runErasureSweep(100, d);
	// Nothing was reported removed and every object still exists, so only the refused bucket's file
	// and the unconfirmed ones are handed back: all three.
	assertEquals(run.ok && run.data, { completed: 2, files: { purged: 0, failed: 3 } });
	assertEquals(released.length, 1);
	assertEquals([...released[0]].sort(), [A, B, C]);
	assertEquals(claims, 1);
});

Deno.test("erasure sweep: one object of a file left behind hands back that file alone", async () => {
	const { d, released } = deps({
		remove: (_bucket, paths) => Promise.resolve(paths.filter((p) => p !== "u/a.sm.webp")),
		exists: (_bucket, path) => Promise.resolve(path === "u/a.sm.webp"),
	});
	const run = await runErasureSweep(100, d);
	assertEquals(run.ok && run.data, { completed: 2, files: { purged: 2, failed: 1 } });
	assertEquals(released, [[A]]);
});

Deno.test("erasure sweep: Storage that cannot say whether an object remains counts it as not confirmed", async () => {
	const { d, released } = deps({
		remove: () => Promise.resolve([]),
		exists: (_bucket, path) => Promise.resolve(path === "u/c.png" ? null : false),
	});
	const run = await runErasureSweep(100, d);
	assertEquals(run.ok && run.data, { completed: 2, files: { purged: 2, failed: 1 } });
	assertEquals(released, [[C]]);
});

Deno.test("erasure sweep: a full claim is followed by another, up to the run's cap", async () => {
	const full = Array.from({ length: ERASED_FILES_PER_CLAIM }, (_, i) => ({
		item_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
		bucket_id: "personal",
		storage_path: `u/${i}.png`,
	}));
	let claims = 0;
	const run = await runErasureSweep(100, {
		purge: () => Promise.resolve({ data: 0, error: null }),
		claim: () => {
			claims++;
			return Promise.resolve({ data: full, error: null });
		},
		remove: (_bucket, paths) => Promise.resolve([...paths]),
		exists: () => Promise.resolve(false),
		release: () => Promise.resolve({ data: 0, error: null }),
	});
	assertEquals(claims, MAX_CLAIMS_PER_RUN);
	assertEquals(run.ok && run.data, {
		completed: 0,
		files: { purged: ERASED_FILES_PER_CLAIM * MAX_CLAIMS_PER_RUN, failed: 0 },
	});
});

Deno.test("erasure sweep: a refused erasure run answers 503 and claims nothing", async () => {
	const { d, removed } = deps({
		purge: () => Promise.resolve({ data: null, error: { message: "down" } }),
	});
	let claimed = false;
	d.claim = () => {
		claimed = true;
		return Promise.resolve({ data: [], error: null });
	};
	const run = await runErasureSweep(100, d);
	assertEquals(!run.ok && run.status, 503);
	assertEquals(claimed, false);
	assertEquals(removed, []);
});

Deno.test("erasure sweep: a refused claim after the erasures ran answers 503 and deletes nothing", async () => {
	const { d, removed } = deps({
		claim: () => Promise.resolve({ data: null, error: { message: "down" } }),
	});
	const run = await runErasureSweep(100, d);
	assertEquals(!run.ok && run.status, 503);
	assertEquals(removed, []);
});

Deno.test("erasure sweep: an unreadable claim deletes nothing", async () => {
	const { d, removed } = deps({}, [[{ item_id: "not-a-uuid", bucket_id: "x", storage_path: "y" }]]);
	const run = await runErasureSweep(100, d);
	assertEquals(!run.ok && run.status, 502);
	assertEquals(removed, []);
});

Deno.test("erasure sweep: no erased files means one empty claim and an empty report", async () => {
	const { d, removed } = deps({}, [[]]);
	const run = await runErasureSweep(100, d);
	assertEquals(run.ok && run.data, { completed: 2, files: { purged: 0, failed: 0 } });
	assertEquals(removed, []);
});
