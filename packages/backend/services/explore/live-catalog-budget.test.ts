import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import {
	FIXTURE_LISTINGS,
	FIXTURE_PROFILES,
	FIXTURE_REFS,
	FIXTURE_SKILLS,
} from "../catalogue/catalogue-fixtures.ts";
import {
	type ArticleRow,
	assemble,
	type Catalog,
	catalogBytes,
	type CatalogInputs,
	catalogJson,
	invalidateCatalog,
	lastCatalogMeasure,
	loadCatalog,
	measureCatalog,
	PAGE_ROWS,
	type PageReader,
	primeCatalogForTesting,
	type ProjectRow,
	readAllPages,
	setCatalogReaderForTesting,
} from "./live-catalog.ts";

/**
 * live-catalog-budget_test — every catalogue load is measured (Decision #341, ruling E1 Q12): its
 * items per type, the rows held beside them, and its size as JSON, each shared item or row counted
 * once.
 * The measure is what the in-isolate memory budget will be held against, so it must count what the
 * load holds, grow with the marketplace, and survive the keyset paging past `max_rows`.
 *
 * The fake source is the paging test's: every table behind a reader that, like PostgREST, never
 * returns more than PAGE_ROWS rows a page. The marketplace is one unit of the seller fixtures,
 * copied with fresh ids, slugs and handles; the skill vocabulary is shared, as it is in production.
 */

// #region Fake source
type Table = Record<string, unknown>;

/** A table of rows behind a keyset reader that never returns more than PAGE_ROWS. */
function pagedTable(rows: readonly Table[], key: string): PageReader {
	const sorted = [...rows].sort((a, b) => String(a[key]) < String(b[key]) ? -1 : 1);
	return (after, limit) => {
		const from = after === null ? 0 : sorted.findIndex((r) => String(r[key]) > after);
		const data = from < 0 ? [] : sorted.slice(from, from + Math.min(limit, PAGE_ROWS));
		return Promise.resolve({ data, error: null });
	};
}

/** Every row of a table, read the way the catalogue reads it: in keyset pages. */
function readPaged<T>(rows: readonly T[], key: keyof T & string): Promise<T[]> {
	return readAllPages<T>("fake", key, pagedTable(rows as readonly Table[], key));
}

/** Copy `copy` of a fixture id: its first group carries the copy number, so copies never collide. */
const at = (id: string, copy: number) =>
	id.replace(/^00000000/, copy.toString(16).padStart(8, "0"));

const MARIS = FIXTURE_PROFILES[0].entity_id;
const ARTICLE = "00000000-0000-4000-8000-0000000aa001";
const PROJECT = "00000000-0000-4000-8000-0000000ab001";
const STAGES = ["00000000-0000-4000-8000-0000000ac001", "00000000-0000-4000-8000-0000000ac002"];
const PUBLISHED = FIXTURE_LISTINGS.filter((f) => f.listing.status === "published");

/** One unit of the marketplace, copy `copy`: two sellers, their published listings, an article and a project. */
function unit(copy: number): CatalogInputs {
	const id = (raw: string) => at(raw, copy);
	const owner = <T extends { owner_user_id: string; owner_team_id: string | null }>(row: T): T => ({
		...row,
		owner_user_id: id(row.owner_user_id),
		owner_team_id: row.owner_team_id && id(row.owner_team_id),
	});
	const article: ArticleRow = {
		id: id(ARTICLE),
		slug: `art-fieldnotes${copy}`,
		owner_user_id: id(MARIS),
		owner_team_id: null,
		title: "Field notes on running a brand sprint",
		topic: "design",
		summary: "What a two-week identity sprint needs from the client before day one.",
		cover_file_id: null,
		read_minutes: 6,
		status: "published",
		published_at: "2026-09-02T09:00:00Z",
		created_at: "2026-09-01T09:00:00Z",
		updated_at: "2026-09-02T09:00:00Z",
	};
	const project: ProjectRow = {
		id: id(PROJECT),
		slug: `prj-rebrand${copy}`,
		owner_user_id: id(MARIS),
		owner_team_id: null,
		client_business_id: null,
		title: "Rebrand for a regional bakery chain",
		description_text: "A staged rebrand: research, identity, then packaging across forty products.",
		format: "staged",
		structure_variation: "sequential",
		currency: "GBP",
		budget_type: "fixed",
		budget_amount_cents: 1_200_000,
		created_at: "2026-09-03T09:00:00Z",
	};
	return {
		profiles: FIXTURE_PROFILES.map((p) => ({
			...p,
			entity_id: id(p.entity_id),
			handle: `${p.handle}${copy}`,
		})),
		listings: PUBLISHED.map((f) => ({
			...owner(f.listing),
			id: id(f.listing.id),
			service_blueprint_id: f.listing.service_blueprint_id && id(f.listing.service_blueprint_id),
			product_id: f.listing.product_id && id(f.listing.product_id),
		})),
		blueprints: PUBLISHED.flatMap((f) =>
			f.blueprint
				? [{
					...f.blueprint,
					id: id(f.blueprint.id),
					slug: `${f.blueprint.slug}${copy}`,
					owner_team_id: f.blueprint.owner_team_id && id(f.blueprint.owner_team_id),
					freelancer_profile_id: f.blueprint.freelancer_profile_id &&
						id(f.blueprint.freelancer_profile_id),
				}]
				: []
		),
		products: PUBLISHED.flatMap((f) =>
			f.product
				? [{ ...owner(f.product), id: id(f.product.id), slug: `${f.product.slug}${copy}` }]
				: []
		),
		articles: [article],
		projects: [project],
		stages: STAGES.map((stage, i) => ({
			id: id(stage),
			project_id: id(PROJECT),
			name: i === 0 ? "Research" : "Identity",
			slug: `stg-rebrand${copy}${i}`,
			description_text: "Interviews with staff and regulars, then a positioning brief.",
			sort_order: i,
			status: "open",
			skills: ["brand-identity"],
			unit_price_cents: 400_000,
			seat_count: 0,
			seat_limit: 2,
			parallel: false,
			hire_trigger_active: true,
		})),
		roles: [{
			id: id("00000000-0000-4000-8000-0000000ad001"),
			project_stage_id: id(STAGES[0]),
			role_title: "Brand strategist",
			quantity: 1,
			budget_amount_cents: 400_000,
			skills: ["brand-identity"],
			allow_proposals: true,
		}],
		seats: [{
			id: id("00000000-0000-4000-8000-0000000ae001"),
			project_stage_id: id(STAGES[1]),
			description_of_need: "An identity designer for the logo suite.",
			budget_min_cents: 300_000,
			budget_max_cents: 500_000,
			status: "open",
		}],
		media: PUBLISHED.flatMap((f) =>
			f.media.map((m) => ({
				...m,
				listing_id: id(m.listing_id),
				file_id: id(m.file_id),
				rendition_file_id: m.rendition_file_id && id(m.rendition_file_id),
			}))
		),
		mediaRefs: new Map(
			[...FIXTURE_REFS].map(([ref, media]) => [id(ref), { ...media, id: id(ref) }]),
		),
		files: [],
		listingSkills: PUBLISHED.flatMap((f) =>
			f.skillIds.map((skill) => ({ listing_id: id(f.listing.id), skill_id: skill }))
		),
		listingTags: PUBLISHED.flatMap((f) =>
			f.tags.map((tag) => ({ listing_id: id(f.listing.id), tag }))
		),
		requiredSkills: [{ project_id: id(PROJECT), skill_id: FIXTURE_SKILLS[0].id }],
		skillRows: [],
		placements: [{
			entity_type: "service_blueprint",
			entity_id: id(PUBLISHED[0].blueprint!.id),
			surface: "explore_home",
		}],
	};
}

/** A marketplace of `units` copies of the unit, every table read through the paged fake source. */
async function marketplace(units: number): Promise<Catalog> {
	const copies = Array.from({ length: units }, (_, copy) => unit(copy));
	const all = <K extends keyof CatalogInputs>(key: K) =>
		copies.flatMap((c) => (c[key] ?? []) as unknown[]) as NonNullable<CatalogInputs[K]>;
	const placements = all("placements").map((p, i) => ({
		...p,
		id: `pl-${String(i).padStart(8, "0")}`,
	}));
	const [profiles, listings, articles, projects, stages, placed] = await Promise.all([
		readPaged(all("profiles"), "entity_id"),
		readPaged(all("listings"), "id"),
		readPaged(all("articles"), "id"),
		readPaged(all("projects"), "id"),
		readPaged(all("stages"), "id"),
		readPaged(placements, "id"),
	]);
	return assemble({
		...copies[0],
		profiles,
		listings,
		blueprints: all("blueprints"),
		products: all("products"),
		articles,
		projects,
		stages,
		roles: all("roles"),
		seats: all("seats"),
		media: all("media"),
		mediaRefs: new Map(copies.flatMap((c) => [...(c.mediaRefs ?? [])])),
		listingSkills: all("listingSkills"),
		listingTags: all("listingTags"),
		requiredSkills: all("requiredSkills"),
		skillRows: FIXTURE_SKILLS,
		placements: placed.map(({ id: _id, ...p }) => p),
	});
}
// #endregion

Deno.test("measureCatalog — counts each item type and the rows held beside the items", async () => {
	const catalog = await marketplace(1);
	const m = measureCatalog(catalog, 12);
	assertEquals(m.items.services, 5);
	assertEquals(m.items.products, 1);
	assertEquals(m.items.articles, 1);
	assertEquals(m.items.projects, 1);
	assertEquals(
		Object.values(m.items).reduce((a, b) => a + b, 0),
		catalog.items.length,
		"every item is counted under exactly one type",
	);
	assertEquals(m.rows, { profiles: 2, placements: 1, skills: FIXTURE_SKILLS.length });
	assertEquals(m.loadMs, 12);
	assertEquals(m.at, catalog.loadedAt);
});

Deno.test("catalogBytes — the UTF-8 length of the load's JSON, written one element at a time", async () => {
	const catalog = await marketplace(3);
	assertEquals(catalogBytes(catalog), new TextEncoder().encode(catalogJson(catalog)).length);
	const multibyte = {
		...catalog,
		skillLabels: ["Café design", "Ilustración 3D", "デザイン", "🎨"],
	};
	assertEquals(catalogBytes(multibyte), new TextEncoder().encode(catalogJson(multibyte)).length);
});

Deno.test("catalogBytes — a shared object is counted once, as it is held once", async () => {
	const catalog = await marketplace(2);
	const json = JSON.parse(catalogJson(catalog));
	assertEquals(json.byId.length, catalog.items.length);
	assert(
		json.byId.every(([, item]: [string, unknown]) => item === 0),
		"byId's items are the same objects as items",
	);
	assertEquals(json.profileById.length, catalog.profileById.size);
	assert(
		json.profileById.every(([, row]: [string, unknown]) => row === 0),
		"profileById's rows are the same objects as profileByHandle's, written before them",
	);
	const doubled = JSON.stringify(
		catalog,
		(_k, v) => v instanceof Map || v instanceof Set ? [...v] : v,
	);
	assertEquals(JSON.parse(doubled).items, json.items, "nothing below an element is left out");
	assert(catalogBytes(catalog) < new TextEncoder().encode(doubled).length * 0.75);
});

Deno.test("measureCatalog — counts and size grow with the marketplace", async () => {
	const one = measureCatalog(await marketplace(1), 0);
	const ten = measureCatalog(await marketplace(10), 0);
	for (const [type, n] of Object.entries(one.items)) {
		assertEquals(ten.items[type as keyof typeof one.items], n * 10, type);
	}
	assertEquals(ten.rows.profiles, one.rows.profiles * 10);
	assertEquals(ten.rows.skills, one.rows.skills, "the skill vocabulary does not grow with sellers");
	assertAlmostEquals(ten.bytes / one.bytes, 10, 1.5);
});

Deno.test("loadCatalog — a load past max_rows records its measure", async () => {
	const units = Math.ceil((PAGE_ROWS + 1) / PUBLISHED.length);
	const source = await marketplace(units);
	assertEquals(source.items.filter((i) => i.type === "services").length, units * 5);
	setCatalogReaderForTesting(() => Promise.resolve(source));
	try {
		invalidateCatalog();
		const before = lastCatalogMeasure()?.at;
		const catalog = await loadCatalog();
		const m = lastCatalogMeasure();
		assert(m !== null && m.at !== before);
		assertEquals(m.at, catalog.loadedAt);
		assertEquals(m.items.services + m.items.products, units * PUBLISHED.length);
		assert(units * PUBLISHED.length > PAGE_ROWS);
		assertEquals(m.bytes, catalogBytes(catalog));
		assert(m.loadMs >= 0);
	} finally {
		setCatalogReaderForTesting(null);
		primeCatalogForTesting(null);
	}
});
