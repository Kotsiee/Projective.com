import { assertEquals, assertRejects } from "@std/assert";
import type { NearestEntityRow } from "@projective/types/explore";
import type { CatalogEntity } from "./live-catalog.ts";
import { nearestNeighbours } from "./live-view.ts";
import { test } from "@projective/testing";

/**
 * live-view-nearest_test — the Similar rail's neighbours in their Q11 tier (D-17; Decision #341,
 * ruling E1 Q11): one `search.fn_nearest_to_entity` per entity and catalogue load, shared by every
 * viewer under the anonymous tenant; a new load re-keys it; an empty neighbourhood and a failure are
 * never stored.
 */

/** An entity as the catalogue holds it; only its kind and id reach the search. */
function entity(id: string): CatalogEntity {
	return { kind: "service_blueprint", id } as unknown as CatalogEntity;
}

/** A counting search that answers `rows` (or rejects with `fail`). */
function search(rows: NearestEntityRow[], fail = false) {
	const calls = { count: 0 };
	const read = () => {
		calls.count++;
		return fail ? Promise.reject(new Error("search down")) : Promise.resolve(rows);
	};
	return { calls, read: read as unknown as Parameters<typeof nearestNeighbours>[3] };
}

const ROWS = [{
	entity_type: "service_blueprint",
	entity_id: "b",
	similarity: 0.9,
}] as unknown as NearestEntityRow[];

test("Similar rail — one search per entity and catalogue load, whoever views it", async () => {
	const { calls, read } = search(ROWS);
	const load = { loadedAt: 1_000 };
	for (let i = 0; i < 10; i++) {
		assertEquals(await nearestNeighbours(load, entity("nearest-a"), [], read), ROWS);
	}
	assertEquals(calls.count, 1);
	await nearestNeighbours({ loadedAt: 2_000 }, entity("nearest-a"), [], read);
	assertEquals(calls.count, 2, "a new catalogue load re-keys the entry");
	await nearestNeighbours(load, entity("nearest-b"), [], read);
	assertEquals(calls.count, 3, "another entity is its own entry");
});

test("Similar rail — concurrent views share one search", async () => {
	const { calls, read } = search(ROWS);
	await Promise.all(
		Array.from(
			{ length: 12 },
			() => nearestNeighbours({ loadedAt: 3_000 }, entity("nearest-c"), [], read),
		),
	);
	assertEquals(calls.count, 1);
});

test("Similar rail — an empty neighbourhood and a failure are never stored", async () => {
	const empty = search([]);
	assertEquals(
		await nearestNeighbours({ loadedAt: 4_000 }, entity("nearest-d"), [], empty.read),
		[],
	);
	assertEquals(
		await nearestNeighbours({ loadedAt: 4_000 }, entity("nearest-d"), [], empty.read),
		[],
	);
	assertEquals(empty.calls.count, 2, "an item embedded a moment later is found at once");

	const down = search(ROWS, true);
	await assertRejects(() =>
		nearestNeighbours({ loadedAt: 4_000 }, entity("nearest-e"), [], down.read)
	);
	const up = search(ROWS);
	assertEquals(
		await nearestNeighbours({ loadedAt: 4_000 }, entity("nearest-e"), [], up.read),
		ROWS,
	);
	assertEquals(up.calls.count, 1, "the failure was not cached");
});
