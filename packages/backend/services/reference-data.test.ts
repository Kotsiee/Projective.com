import { assertEquals, assertRejects } from "@std/assert";
import type { SupabaseClient } from "supabaseClient";
import { bumpCacheVersion, setSharedStoreForTesting } from "../core/kv.ts";
import {
	cachedReference,
	platformParams,
	REFERENCE_VERSION,
	setReferenceClientForTesting,
} from "./reference-data.ts";
import { test } from "@projective/testing";

/**
 * reference-data_test — reference tables in their Q11 tier (D-24; Decision #341, ruling E1 Q11): one
 * read an hour shared by every signed-in viewer (each table's RLS answer does not vary by viewer), a
 * failure never stored, and the `reference` version as the cross-isolate invalidation.
 */

// #region Fakes
/** A client whose every query answers `rows` (or `error`), recording the token and table it ran as. */
function fakeClients(rows: unknown[], error: { message: string } | null = null) {
	const reads: string[] = [];
	const make = (token: string) => {
		const query = (table: string) => {
			const answer = Promise.resolve({ data: error ? null : rows, error });
			const builder = {
				select: () => builder,
				eq: () => builder,
				in: () => builder,
				order: () => builder,
				then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
					reads.push(`${token}|${table}`);
					return answer.then(resolve, reject);
				},
			};
			return builder;
		};
		return { schema: () => ({ from: query }) } as unknown as SupabaseClient;
	};
	setReferenceClientForTesting(make);
	return reads;
}

async function isolated(run: () => Promise<void>): Promise<void> {
	setSharedStoreForTesting(null);
	try {
		await run();
	} finally {
		setReferenceClientForTesting(null);
		setSharedStoreForTesting(undefined);
	}
}

const PARAMS = [
	{ key: "subscription_grace_days", value: 7 },
	{ key: "vault_approval_threshold_cents", value: { default: 50_000 } },
];
// #endregion

test("reference tier — two signed-in viewers share one read of platform_params", async () => {
	await isolated(async () => {
		const reads = fakeClients(PARAMS);
		assertEquals(await platformParams("token-a", ["subscription_grace_days"]), {
			subscription_grace_days: 7,
		});
		assertEquals(
			await platformParams("token-b", ["vault_approval_threshold_cents", "no_such_key"]),
			{ vault_approval_threshold_cents: { default: 50_000 } },
		);
		await Promise.all(Array.from({ length: 10 }, (_, i) => platformParams(`token-${i}`, [])));
		assertEquals(reads, ["token-a|platform_params"], "one read for every viewer and every key");
	});
});

test("reference tier — a failed read rejects and is never stored", async () => {
	await isolated(async () => {
		fakeClients([], { message: "permission denied" });
		await assertRejects(() => platformParams("token-a", ["subscription_grace_days"]));
		const reads = fakeClients(PARAMS);
		assertEquals(await platformParams("token-a", ["subscription_grace_days"]), {
			subscription_grace_days: 7,
		});
		assertEquals(reads.length, 1, "the failure was not cached");
	});
});

test("reference tier — a reference version bump re-reads once", async () => {
	await isolated(async () => {
		const reads = fakeClients([{ level: 1 }]);
		const read = (token: string) =>
			cachedReference(token, ["org", "standing_levels"], async (db) => {
				const { data } = await db.schema("org").from("standing_levels").select("level");
				return data;
			});
		await read("token-a");
		await read("token-b");
		assertEquals(reads.length, 1);
		await bumpCacheVersion(REFERENCE_VERSION);
		await read("token-c");
		await read("token-a");
		assertEquals(reads.length, 2);
	});
});
