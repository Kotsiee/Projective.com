import { assert, assertEquals } from "@std/assert";
import {
	type DiscoveryEntityKind,
	EMBEDDING_DIMENSIONS,
	type ExploreParams,
	type NearestEntityRow,
	type ServiceItem,
} from "@projective/types/explore";
import {
	blendSemantic,
	nearestKindsFor,
	SEMANTIC_EXTRA_LIMIT,
	semanticResults,
	similarityFrom,
} from "./semantic.ts";
import { getResults } from "./query.ts";
import {
	assemble,
	type CatalogInputs,
	catalogVersionTag,
	peekCatalog,
	primeCatalogForTesting,
} from "./live-catalog.ts";
import { cachedGlobal, setSharedKvForTesting } from "../../core/kv.ts";
import { setContextDepsForTesting } from "./context-ranking.ts";
import { ExploreBackendService } from "./ExploreBackendService.ts";
import { setEmbeddingDepsForTesting } from "../search/EmbeddingBackendService.ts";
import {
	NEAREST_SHARED_TTL_MS,
	setSimilarityDepsForTesting,
	SIMILARITY_CACHE_TTL_MS,
	SimilarityCache,
} from "./similarity-cache.ts";

// #region Fixtures
const OWNER_A = { handle: "@ana", name: "Ana", avatar: "", kind: "freelancer" as const };
const OWNER_B = { handle: "@ben", name: "Ben", avatar: "", kind: "freelancer" as const };

function service(
	id: string,
	title: string,
	category: string,
	price: number,
	owner = OWNER_A,
): ServiceItem {
	return {
		id,
		type: "services",
		title,
		owner,
		skills: [],
		summary: `${title}.`,
		createdAt: "2026-09-01T00:00:00.000Z",
		price: `$${price}`,
		priceMinor: price * 100,
		currency: "USD",
		delivery: "7-day delivery",
		category,
		serviceType: "One-Off",
	};
}

const LOGO = service("svc-logo", "Logo design", "branding", 400);
const LOGO_PACK = service("svc-logo-pack", "Logo pack refresh", "branding", 900, OWNER_B);
const LANDING = service("svc-landing", "Landing page in a week", "web", 1200);
const BRAND = service("svc-brand", "Brand identity sprint", "branding", 1500, OWNER_B);
const PACKAGING = service("svc-pack", "Packaging art direction", "branding", 1900);
const CORPUS = [LOGO, LOGO_PACK, LANDING, BRAND, PACKAGING];

function params(q: string, overrides: Partial<ExploreParams> = {}): ExploreParams {
	return { q, category: "services", sort: "recommended", filters: {}, ...overrides };
}

const ids = (items: ReadonlyArray<{ id: string }>) => items.map((it) => it.id);
// #endregion

Deno.test("nearestKindsFor — the category's scope in the database's vocabulary", () => {
	assertEquals(nearestKindsFor("all"), null);
	assertEquals(nearestKindsFor("services"), ["service_blueprint"]);
	assertEquals(nearestKindsFor("freelancers"), ["freelancer", "team"]);
	assertEquals(nearestKindsFor("users"), ["user", "business"]);
});

Deno.test("similarityFrom — resolves rows to items, drops strangers, keeps the first score", () => {
	const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
	const items = new Map([[uuid(1), "svc-logo"], [uuid(2), "svc-brand"]]);
	const sim = similarityFrom(
		[
			{ entity_type: "service_blueprint", entity_id: uuid(2), score: 0.42 },
			{ entity_type: "service_blueprint", entity_id: uuid(9), score: 0.9 },
			{ entity_type: "service_blueprint", entity_id: uuid(1), score: "0.38" },
			{ entity_type: "service_blueprint", entity_id: uuid(2), score: 0.1 },
		],
		(_kind, id) => items.get(id),
	);
	assertEquals([...sim], [["svc-brand", 0.42], ["svc-logo", 0.38]]);
});

Deno.test("stable when off — no similarity data changes nothing, and a zero weight is today's order", () => {
	for (const q of ["logo", "", "brnd identity"]) {
		const p = params(q);
		assertEquals(ids(semanticResults(CORPUS, p, undefined, new Map())), ids(getResults(CORPUS, p)));
	}
	const candidates = getResults(CORPUS, params("logo"));
	const similarity = new Map([["svc-logo-pack", 0.41], ["svc-logo", 0.2], ["svc-brand", 0.4]]);
	assertEquals(
		ids(blendSemantic(candidates, [BRAND], similarity, 0)),
		[...ids(candidates), "svc-brand"],
		"weight 0 keeps the candidates' order and only appends",
	);
});

Deno.test("re-rank — similarity lifts a closer candidate on the default sort", () => {
	const p = params("logo");
	assertEquals(ids(getResults(CORPUS, p)), ["svc-logo", "svc-logo-pack"]);
	const closer = new Map([["svc-logo-pack", 0.42], ["svc-logo", 0.1]]);
	assertEquals(ids(semanticResults(CORPUS, p, undefined, closer)), ["svc-logo-pack", "svc-logo"]);
	const level = new Map([["svc-logo-pack", 0.42], ["svc-logo", 0.4]]);
	assertEquals(
		ids(semanticResults(CORPUS, p, undefined, level)),
		["svc-logo", "svc-logo-pack"],
		"a near tie in similarity leaves the existing order alone",
	);
});

Deno.test("extras — a typo finds its neighbours, under both similarity floors", () => {
	const p = params("brnd identity");
	assertEquals(getResults(CORPUS, p), [], "the text match finds nothing");
	const similarity = new Map([
		["svc-brand", 0.42],
		["svc-logo-pack", 0.36],
		["svc-pack", 0.31],
		["svc-landing", 0.2],
	]);
	assertEquals(
		ids(semanticResults(CORPUS, p, undefined, similarity)),
		["svc-brand", "svc-logo-pack"],
		"0.31 is under 0.8 × the best (0.336); 0.2 is under the 0.3 floor",
	);
	assertEquals(
		semanticResults(CORPUS, p, undefined, new Map([["svc-landing", 0.29]])),
		[],
		"nothing clears the absolute floor, so a nonsense query adds nothing",
	);
});

Deno.test("extras — pass the same facets and scope, and are capped", () => {
	const similarity = new Map([["svc-brand", 0.42], ["svc-landing", 0.4]]);
	const web = params("brnd identity", { filters: { cat: ["web"] } });
	assertEquals(ids(semanticResults(CORPUS, web, undefined, similarity)), ["svc-landing"]);
	const many = Array.from(
		{ length: 20 },
		(_, i) => service(`svc-${i}`, `Thing ${i}`, "branding", 100 + i),
	);
	const crowd = new Map(many.map((it) => [it.id, 0.4] as [string, number]));
	assertEquals(semanticResults(many, params("zz"), undefined, crowd).length, SEMANTIC_EXTRA_LIMIT);
});

Deno.test("re-rank — under Best match an exact title stays first, whatever the similarity", () => {
	const kit = service("svc-kit", "Brand kit", "branding", 300);
	const system = service("svc-kit-system", "Brand kit and logo system", "branding", 900, OWNER_B);
	const corpus = [kit, system];
	const similarity = new Map([["svc-kit-system", 0.42], ["svc-kit", 0.05]]);
	assertEquals(
		ids(
			semanticResults(corpus, params("brand kit", { sort: "best_match" }), undefined, similarity),
		),
		["svc-kit", "svc-kit-system"],
	);
	assertEquals(
		ids(semanticResults(corpus, params("brand kit"), undefined, similarity)),
		["svc-kit-system", "svc-kit"],
		"Recommended has no exact-title rule, so meaning alone moves it",
	);
});

Deno.test("extras — an explicit sort the reader chose still decides the order", () => {
	const p = params("logo", { sort: "price_asc" });
	const similarity = new Map([["svc-pack", 0.5], ["svc-brand", 0.45], ["svc-logo", 0.1]]);
	assertEquals(
		ids(semanticResults(CORPUS, p, undefined, similarity)),
		["svc-logo", "svc-logo-pack", "svc-brand", "svc-pack"],
		"by price, not by similarity",
	);
});

// #region Service level — no database, no network
const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000a2";

function profile(id: string, handle: string, name: string): CatalogInputs["profiles"][number] {
	return {
		entity_id: id,
		entity_type: "freelancer",
		handle,
		name,
		headline: "Designer",
		languages: null,
		location: null,
		city: null,
		rating_as_client: null,
		reviews_as_client: 0,
		rating_as_freelancer: null,
		reviews_as_freelancer: 0,
		active_project_count: 0,
		total_project_count: 0,
		member_count: null,
		listed: true,
		avatar_bucket: null,
		avatar_path: null,
		banner_bucket: null,
		banner_path: null,
		verified: false,
		skills: [],
		workload: 0,
		joined_at: "2026-01-01T00:00:00Z",
		verification_tier: null,
		language_codes: [],
		delivered_count: 0,
		showcase_bucket: null,
		showcase_path: null,
		standing_level: 1,
		standing_label: "New",
		discovery_weight_bp: 10_000,
		workload_cap: 10,
		verification_stamp: "none",
	};
}

function primeServices(): void {
	const rows = CORPUS.map((it, i) => ({ it, n: i + 1 }));
	const owner = (it: ServiceItem) => (it.owner.handle === "@ana" ? A : B);
	const inputs: CatalogInputs = {
		profiles: [profile(A, "ana", "Ana"), profile(B, "ben", "Ben")],
		listings: rows.map(({ it, n }) => ({
			id: `00000000-0000-4000-8000-00000000c00${n}`,
			owner_user_id: owner(it),
			owner_team_id: null,
			kind: "service" as const,
			service_blueprint_id: `00000000-0000-4000-8000-00000000b00${n}`,
			product_id: null,
			title: it.title,
			description_text: it.summary,
			category: it.category,
			delivery_label: it.delivery,
			amount_cents: it.priceMinor ?? 0,
			currency: "USD",
			ticket_price_cents: null,
			session_price_cents: null,
			seats_per_session: null,
			free_revisions: null,
			extra_revision_price_cents: null,
			promoted: false,
			seo_description: null,
			status: "published" as const,
			published_at: "2026-09-01T00:00:00Z",
			created_at: "2026-09-01T00:00:00Z",
			updated_at: "2026-09-01T00:00:00Z",
		})),
		blueprints: rows.map(({ it, n }) => ({
			id: `00000000-0000-4000-8000-00000000b00${n}`,
			slug: it.id,
			owner_type: "freelancer",
			owner_team_id: null,
			freelancer_profile_id: owner(it),
			delivery_model: "one_off" as const,
			price_cents: it.priceMinor ?? 0,
			ticket_price_cents: null,
			session_price_cents: null,
			currency: "USD",
			free_revisions: null,
			extra_revision_price_cents: null,
			max_seats_per_cohort: 1,
			intake_fields: [],
			stage_template: [],
			team_roles: [],
			deliverables: [],
			session_minutes: null,
			session_count: null,
			session_plan: [],
			session_rolling: false,
			rating_average: 0,
			rating_count: 0,
		})),
		products: [],
		articles: [],
		projects: [],
		stages: [],
		roles: [],
		seats: [],
		media: [],
		files: [],
		listingSkills: [],
		requiredSkills: [],
		skillRows: [],
		placements: [],
	};
	primeCatalogForTesting(assemble(inputs), { serve: true });
}

async function withQuietWarnings<T>(run: (warnings: string[]) => Promise<T>): Promise<T> {
	const warnings: string[] = [];
	const original = console.warn;
	console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "));
	try {
		return await run(warnings);
	} finally {
		console.warn = original;
	}
}

Deno.test("search — with the gate off nothing calls Voyage and the payload is today's", async () => {
	primeServices();
	let calls = 0;
	setEmbeddingDepsForTesting({
		fetch: () => {
			calls++;
			return Promise.reject(new Error("must not be called"));
		},
		apiKey: () => "pa-test",
	});
	try {
		const p = params("logo");
		const off = await ExploreBackendService.search({ params: p });
		const offExplicit = await ExploreBackendService.search({ params: p, semantic: false });
		assert(off.ok && off.data && offExplicit.ok && offExplicit.data);
		assertEquals(off.ranking, "heuristic");
		assertEquals(offExplicit.data, off.data);
		assertEquals(ids(off.data.items), ["svc-logo", "svc-logo-pack"]);
		assertEquals(calls, 0);
		const blank = await ExploreBackendService.search({ params: params(""), semantic: true });
		assertEquals(blank.ranking, "heuristic", "a category browse has no query to embed");
		assertEquals(calls, 0);
	} finally {
		setEmbeddingDepsForTesting(null);
		primeCatalogForTesting(null);
	}
});

Deno.test("search — a Voyage outage falls back to today's results, logged once, never an error", async () => {
	primeServices();
	let calls = 0;
	setEmbeddingDepsForTesting({
		fetch: () => {
			calls++;
			return Promise.resolve(new Response("unavailable", { status: 503 }));
		},
		sleep: () => Promise.resolve(),
		apiKey: () => "pa-test",
	});
	try {
		await withQuietWarnings(async (warnings) => {
			const p = params("logo");
			const heuristic = await ExploreBackendService.search({ params: p });
			const fallback = await ExploreBackendService.search({ params: p, semantic: true });
			assert(fallback.ok && fallback.data && heuristic.ok);
			assertEquals(fallback.ranking, "heuristic");
			assertEquals(fallback.data, heuristic.data);
			assertEquals(calls, 3, "one call and two retries");
			assertEquals(warnings.length, 1);
			assert(warnings[0].startsWith("[embeddings] search fell back"));
		});
	} finally {
		setEmbeddingDepsForTesting(null);
		primeCatalogForTesting(null);
	}
});

Deno.test("search — a database failure after a good query vector falls back too", async () => {
	primeServices();
	const vector = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
	setEmbeddingDepsForTesting({
		fetch: () =>
			Promise.resolve(
				Response.json({ data: [{ embedding: vector, index: 0 }], usage: { total_tokens: 1 } }),
			),
		apiKey: () => "pa-test",
	});
	const saved = Deno.env.get("SUPABASE_URL");
	Deno.env.delete("SUPABASE_URL");
	try {
		await withQuietWarnings(async (warnings) => {
			const res = await ExploreBackendService.search({ params: params("logo"), semantic: true });
			assert(res.ok && res.data);
			assertEquals(res.ranking, "heuristic");
			assertEquals(ids(res.data.items), ["svc-logo", "svc-logo-pack"]);
			assertEquals(warnings.length, 1);
		});
	} finally {
		if (saved !== undefined) Deno.env.set("SUPABASE_URL", saved);
		setEmbeddingDepsForTesting(null);
		primeCatalogForTesting(null);
	}
});
// #endregion

// #region Similarity cache — one fn_nearest per search, not per page
/** A Voyage stub that always answers with the same unit vector. */
function vectorDeps(): void {
	const vector = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
	setEmbeddingDepsForTesting({
		fetch: () =>
			Promise.resolve(
				Response.json({ data: [{ embedding: vector, index: 0 }], usage: { total_tokens: 1 } }),
			),
		apiKey: () => "pa-test",
	});
}

/** A `fn_nearest` stub that counts its calls and finds `svc-logo` (blueprint 1). */
function countingNearest(clock: { now: number }, rows: NearestEntityRow[] = [LOGO_ROW]) {
	const calls: Array<DiscoveryEntityKind[] | null> = [];
	setSimilarityDepsForTesting({
		nearestTo: (_vector, types) => {
			calls.push(types ? [...types] : null);
			return Promise.resolve(rows);
		},
		now: () => clock.now,
	});
	return calls;
}

const LOGO_ROW: NearestEntityRow = {
	entity_type: "service_blueprint",
	entity_id: "00000000-0000-4000-8000-00000000b001",
	score: 0.4,
};

function resetSimilarityTest(): void {
	setSimilarityDepsForTesting(null);
	setEmbeddingDepsForTesting(null);
	primeCatalogForTesting(null);
}

Deno.test("similarity cache — a later page reuses the first page's neighbours", async () => {
	primeServices();
	vectorDeps();
	const calls = countingNearest({ now: 0 });
	try {
		const first = await ExploreBackendService.search({
			params: params("logo"),
			semantic: true,
			limit: 1,
		});
		const next = await ExploreBackendService.search({
			params: params("Logo!"),
			semantic: true,
			offset: 1,
			limit: 1,
		});
		assert(first.ok && first.data && next.ok && next.data);
		assertEquals([first.ranking, next.ranking], ["semantic", "semantic"]);
		assertEquals(calls.length, 1, "one fn_nearest for both pages");
	} finally {
		resetSimilarityTest();
	}
});

Deno.test("similarity cache — another category is another lookup", async () => {
	primeServices();
	vectorDeps();
	const calls = countingNearest({ now: 0 });
	try {
		await ExploreBackendService.search({ params: params("logo"), semantic: true });
		await ExploreBackendService.search({
			params: params("logo", { category: "all" }),
			semantic: true,
		});
		await ExploreBackendService.search({
			params: params("logo", { category: "all" }),
			semantic: true,
		});
		assertEquals(calls, [["service_blueprint"], null]);
	} finally {
		resetSimilarityTest();
	}
});

Deno.test("similarity cache — an entry expires after its TTL", async () => {
	primeServices();
	vectorDeps();
	const clock = { now: 0 };
	const calls = countingNearest(clock);
	try {
		// First pages, so each search ranks afresh rather than reading its served order.
		await ExploreBackendService.search({ params: params("logo"), semantic: true });
		clock.now = SIMILARITY_CACHE_TTL_MS - 1;
		await ExploreBackendService.search({ params: params("logo"), semantic: true });
		assertEquals(calls.length, 1, "still fresh a millisecond before the TTL");
		clock.now = SIMILARITY_CACHE_TTL_MS;
		await ExploreBackendService.search({ params: params("logo"), semantic: true });
		assertEquals(calls.length, 2);
	} finally {
		resetSimilarityTest();
	}
});

Deno.test("similarity cache — an empty neighbourhood or a failure is never remembered", async () => {
	primeServices();
	vectorDeps();
	const empty = countingNearest({ now: 0 }, []);
	try {
		await ExploreBackendService.search({ params: params("logo"), semantic: true });
		await ExploreBackendService.search({ params: params("logo"), semantic: true });
		assertEquals(empty.length, 2);
		let failures = 0;
		setSimilarityDepsForTesting({
			nearestTo: () => {
				failures++;
				return Promise.reject(new Error("search.fn_nearest failed — down"));
			},
		});
		await withQuietWarnings(async () => {
			const a = await ExploreBackendService.search({ params: params("logo"), semantic: true });
			const b = await ExploreBackendService.search({ params: params("logo"), semantic: true });
			assertEquals([a.ranking, b.ranking], ["heuristic", "heuristic"]);
		});
		assertEquals(failures, 2);
	} finally {
		resetSimilarityTest();
	}
});

Deno.test("SimilarityCache — bounded LRU: reading refreshes recency, the oldest is evicted", () => {
	const cache = new SimilarityCache(2, 1_000, () => 0);
	const entry = (score: number) => ({
		similarity: new Map([["svc-logo", score]]),
		vector: [score],
	});
	cache.set("a", entry(0.1));
	cache.set("b", entry(0.2));
	assert(cache.get("a"));
	cache.set("c", entry(0.3));
	assertEquals([cache.get("a")?.vector, cache.get("b"), cache.get("c")?.vector], [
		[0.1],
		undefined,
		[0.3],
	]);
	cache.set("d", { similarity: new Map(), vector: [1] });
	assertEquals(cache.get("d"), undefined, "an empty map is not stored");
	const served = cache.get("a");
	served?.vector.push(9);
	assertEquals(cache.get("a")?.vector, [0.1], "a caller cannot mutate a cached vector");
});
// #endregion

// #region The caller's query-embedding budget (COMMS SR2, CAS S30)
Deno.test("client budget — the 31st embedded search in a minute ranks heuristically, with its reason", async () => {
	primeServices();
	const clock = { t: 0 };
	const vector = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
	setEmbeddingDepsForTesting({
		fetch: () =>
			Promise.resolve(
				Response.json({ data: [{ embedding: vector, index: 0 }], usage: { total_tokens: 1 } }),
			),
		apiKey: () => "pa-test",
		now: () => clock.t,
	});
	countingNearest({ now: 0 });
	try {
		const client = "ip:198.51.100.4";
		for (let n = 0; n < 30; n++) {
			const res = await ExploreBackendService.search({
				params: params(`logo design ${n}`),
				semantic: true,
				client,
			});
			assertEquals(res.ranking, "semantic", `search ${n}`);
			// A second apart, so the isolate's own query bucket never runs dry.
			clock.t += 1_000;
		}
		const spent = await ExploreBackendService.search({
			params: params("logo design 30"),
			semantic: true,
			client,
		});
		assert(spent.ok && spent.data, "the search still answers");
		assertEquals(spent.ranking, "heuristic");
		assertEquals(spent.reason, "client_budget");
		const other = await ExploreBackendService.search({
			params: params("logo design 31"),
			semantic: true,
			client: "user:someone-else",
		});
		assertEquals([other.ranking, other.reason], ["semantic", undefined]);
	} finally {
		resetSimilarityTest();
	}
});
// #endregion

// #region Shared tier — one fn_nearest per query across isolates (SA:3028, Decision #585)
/** Just enough of `Deno.Kv`: a map behind `get` / `set` that records every write. */
function stubKv() {
	const store = new Map<string, unknown>();
	const writes: Array<{ key: Deno.KvKey; value: unknown; expireIn?: number }> = [];
	const kv = {
		get: (key: Deno.KvKey) => {
			const value = store.get(JSON.stringify(key)) ?? null;
			return Promise.resolve({ key, value, versionstamp: value === null ? null : "1" });
		},
		set: (key: Deno.KvKey, value: unknown, opts?: { expireIn?: number }) => {
			writes.push({ key, value, expireIn: opts?.expireIn });
			store.set(JSON.stringify(key), value);
			return Promise.resolve({ ok: true, versionstamp: "1" });
		},
	};
	return { kv: kv as unknown as Deno.Kv, writes };
}

/** One isolate's start: its own memory tiers and query vectors, over the shared `kv`. */
function freshIsolate(kv: Deno.Kv, deps: Parameters<typeof setSimilarityDepsForTesting>[0]): void {
	setSharedKvForTesting(kv);
	setSimilarityDepsForTesting(deps);
	vectorDeps();
}

Deno.test("shared tier — two isolates on one KV make one fn_nearest call; another category misses", async () => {
	primeServices();
	const { kv, writes } = stubKv();
	const calls: Array<DiscoveryEntityKind[] | null> = [];
	const deps = {
		nearestTo: (_vector: readonly number[], types: readonly DiscoveryEntityKind[] | null) => {
			calls.push(types ? [...types] : null);
			return Promise.resolve([{ ...LOGO_ROW, extra: "dropped" } as NearestEntityRow]);
		},
		shared: cachedGlobal,
		catalogueVersion: catalogVersionTag,
	};
	try {
		freshIsolate(kv, deps);
		const a = await ExploreBackendService.search({ params: params("logo"), semantic: true });
		freshIsolate(kv, deps);
		const b = await ExploreBackendService.search({ params: params("Logo"), semantic: true });
		assert(a.ok && a.data && b.ok && b.data);
		assertEquals([a.ranking, b.ranking], ["semantic", "semantic"]);
		assertEquals(b.data.items, a.data.items, "the second isolate ranks from the shared rows");
		assertEquals(calls.length, 1, "one fn_nearest for both isolates");
		freshIsolate(kv, deps);
		await ExploreBackendService.search({
			params: params("logo", { category: "all" }),
			semantic: true,
		});
		assertEquals(calls, [["service_blueprint"], null], "another category is another lookup");

		const [first] = writes.filter((w) => w.key[1] === "nearest");
		assertEquals(first.key.slice(0, 6), ["cache", "nearest", "voyage-4", 1024, "v0", "services"]);
		assert(/^[0-9a-f]{64}$/.test(String(first.key[6])), "the query only as its SHA-256");
		assert(!first.key.some((part) => part === "logo"), "never the raw search text");
		assertEquals(first.expireIn, NEAREST_SHARED_TTL_MS);
		const held = first.value as { value: unknown };
		assertEquals(held.value, [LOGO_ROW], "ids and scores only: never a vector, nothing else");
	} finally {
		setSharedKvForTesting(undefined);
		resetSimilarityTest();
	}
});

Deno.test("shared tier — an empty neighbourhood is answered but never stored", async () => {
	primeServices();
	const { kv, writes } = stubKv();
	const deps = {
		nearestTo: () => Promise.resolve([] as NearestEntityRow[]),
		shared: cachedGlobal,
		catalogueVersion: catalogVersionTag,
	};
	try {
		freshIsolate(kv, deps);
		const res = await ExploreBackendService.search({ params: params("logo"), semantic: true });
		assertEquals(res.ranking, "heuristic");
		assertEquals(writes.filter((w) => w.key[1] === "nearest"), []);
	} finally {
		setSharedKvForTesting(undefined);
		resetSimilarityTest();
	}
});
// #endregion

// #region Paging stability — later pages are slices of the served order (CAS S24)
/** Neighbours that reorder the logo search and add a brand extra the words alone miss. */
const REORDER_ROWS: NearestEntityRow[] = [
	{
		entity_type: "service_blueprint",
		entity_id: "00000000-0000-4000-8000-00000000b002",
		score: 0.45,
	},
	{
		entity_type: "service_blueprint",
		entity_id: "00000000-0000-4000-8000-00000000b004",
		score: 0.42,
	},
	{
		entity_type: "service_blueprint",
		entity_id: "00000000-0000-4000-8000-00000000b001",
		score: 0.1,
	},
];

Deno.test("paging — a semantic page 1 and a heuristic page 2 are disjoint, contiguous slices of one order", async () => {
	primeServices();
	vectorDeps();
	const clock = { now: 0 };
	countingNearest(clock, REORDER_ROWS);
	try {
		const heuristic = await ExploreBackendService.search({ params: params("logo"), limit: 60 });
		const whole = await ExploreBackendService.search({
			params: params("logo"),
			semantic: true,
			limit: 60,
		});
		assert(heuristic.ok && heuristic.data && whole.ok && whole.data);
		const order = ids(whole.data.items);
		assertEquals(order.length, 3, "two word matches and one brand neighbour");
		assert(order.join() !== ids(heuristic.data.items).join(), "the two rankings differ");

		const page1 = await ExploreBackendService.search({
			params: params("logo"),
			semantic: true,
			limit: 1,
		});
		// Page 2 would now rank heuristically on its own: its neighbours expired and Voyage is down.
		clock.now = SIMILARITY_CACHE_TTL_MS;
		setEmbeddingDepsForTesting({
			fetch: () => Promise.resolve(new Response("unavailable", { status: 503 })),
			sleep: () => Promise.resolve(),
			apiKey: () => "pa-test",
		});
		const page2 = await ExploreBackendService.search({
			params: params("logo"),
			semantic: true,
			offset: 1,
			limit: 1,
		});
		const page3 = await ExploreBackendService.search({
			params: params("logo"),
			semantic: true,
			offset: 2,
			limit: 1,
		});
		assert(page1.ok && page1.data && page2.ok && page2.data && page3.ok && page3.data);
		const pages = [page1, page2, page3].map((p) => ids(p.data!.items));
		assertEquals(pages.flat(), order, "contiguous slices of the order page 1 was served in");
		assertEquals(new Set(pages.flat()).size, 3, "disjoint: nothing repeated, nothing skipped");
		assertEquals([page2.ranking, page2.data.count, page2.data.hasMore], ["semantic", 3, true]);
		assertEquals(page3.data.hasMore, false);
	} finally {
		resetSimilarityTest();
	}
});
// #endregion

// #region Context-aware ranking (Decision #585)
const VIEWER = {
	userId: "00000000-0000-4000-8000-0000000000f1",
	contextId: "00000000-0000-4000-8000-0000000000f1",
	contextType: "personal" as const,
	accessToken: "viewer-token",
};

/** A `fn_nearest_for_viewer` stub leaning to Packaging art direction (blueprint 5), counting calls. */
function contextNearest() {
	const calls: Array<{ token: string; types: DiscoveryEntityKind[] | null }> = [];
	setContextDepsForTesting({
		nearestForViewer: (token, types) => {
			calls.push({ token, types: types ? [...types] : null });
			// Packaging close; every other service far, so none keeps first place by a tie.
			return Promise.resolve<NearestEntityRow[]>(
				[5, 1, 2, 3, 4].map((n) => ({
					entity_type: "service_blueprint",
					entity_id: `00000000-0000-4000-8000-00000000b00${n}`,
					score: n === 5 ? 0.6 : 0.05,
				})),
			);
		},
	});
	return calls;
}

/** The services browse with every coefficient off but `context_affinity`, so only context can move it. */
function primeWithContextWeight(weight: number): void {
	primeServices();
	const catalog = peekCatalog();
	assert(catalog);
	primeCatalogForTesting(
		{ ...catalog, weights: { ...catalog.weights, context_affinity: weight } },
		{
			serve: true,
		},
	);
}

Deno.test("context — a signed-in browse in the recommended order re-ranks by the viewer's context", async () => {
	primeWithContextWeight(1);
	const calls = contextNearest();
	try {
		const shared = await ExploreBackendService.search({
			params: params(""),
			actor: VIEWER,
			limit: 60,
		});
		const leaning = await ExploreBackendService.search({
			params: params(""),
			actor: VIEWER,
			context: true,
			limit: 60,
		});
		assert(shared.ok && shared.data && leaning.ok && leaning.data);
		assertEquals(ids(leaning.data.items)[0], "svc-pack", "the viewer's lean leads");
		assertEquals([...ids(leaning.data.items)].sort(), [...ids(shared.data.items)].sort());
		assertEquals(calls, [{ token: "viewer-token", types: ["service_blueprint"] }]);
		await ExploreBackendService.search({ params: params(""), actor: VIEWER, context: true });
		assertEquals(calls.length, 1, "one viewer's context is cached for the next read");
	} finally {
		setContextDepsForTesting(null);
		resetSimilarityTest();
	}
});

Deno.test("context — never a guest, a typed search (N4), a field order or a switched-off context", async () => {
	primeWithContextWeight(1);
	const calls = contextNearest();
	try {
		const base = await ExploreBackendService.search({ params: params(""), limit: 60 });
		assert(base.ok && base.data);
		const shared = ids(base.data.items);
		const cases = [
			{ params: params(""), context: true },
			{ params: params(""), actor: VIEWER },
			{ params: params("", { sort: "newest" }), actor: VIEWER, context: true },
		];
		for (const input of cases) {
			const res = await ExploreBackendService.search({ ...input, limit: 60 });
			assert(res.ok && res.data);
			const expected = input.params.sort === "newest"
				? ids((await ExploreBackendService.search({ params: input.params, limit: 60 })).data!.items)
				: shared;
			assertEquals(ids(res.data.items), expected);
		}
		const typed = await ExploreBackendService.search({
			params: params("logo"),
			actor: VIEWER,
			context: true,
		});
		const plain = await ExploreBackendService.search({ params: params("logo") });
		assertEquals(
			typed.data?.items,
			plain.data?.items,
			"a typed search keeps its query blend alone",
		);
		assertEquals(calls.length, 0, "none of them reads the viewer's context");
	} finally {
		setContextDepsForTesting(null);
		resetSimilarityTest();
	}
});

Deno.test("context — a failed context read ranks without it, warned once", async () => {
	primeWithContextWeight(1);
	setContextDepsForTesting({ nearestForViewer: () => Promise.reject(new Error("down")) });
	try {
		await withQuietWarnings(async (warnings) => {
			const a = await ExploreBackendService.search({
				params: params(""),
				actor: VIEWER,
				context: true,
			});
			const b = await ExploreBackendService.search({
				params: params(""),
				actor: VIEWER,
				context: true,
			});
			const plain = await ExploreBackendService.search({ params: params("") });
			assertEquals([a.ok, b.ok], [true, true]);
			assertEquals(a.data?.items, plain.data?.items);
			assertEquals(warnings.filter((w) => w.includes("context ranking")).length, 1);
		});
	} finally {
		setContextDepsForTesting(null);
		resetSimilarityTest();
	}
});
// #endregion
