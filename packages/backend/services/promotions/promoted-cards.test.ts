import { assert, assertEquals } from "@std/assert";
import type { ExploreParams } from "@projective/types/explore";
import { assemble, type CatalogInputs, primeCatalogForTesting } from "../explore/live-catalog.ts";
import { ExploreBackendService } from "../explore/ExploreBackendService.ts";
import { type PromotionDoor, setPromotionDepsForTesting } from "./placement-board.ts";
import { placementTokenKey, readPlacementToken } from "./placement-token.ts";
import { test } from "@projective/testing";

// #region The acceptance rule: organic order is identical with and without placements
const OWNER_ID = "00000000-0000-4000-8000-0000000000a1";
const SERVICES = [
	{ n: 1, title: "Logo design", price: 40_000 },
	{ n: 2, title: "Logo pack refresh", price: 90_000 },
	{ n: 3, title: "Brand identity sprint", price: 150_000 },
	{ n: 4, title: "Landing page in a week", price: 120_000 },
];
const blueprintId = (n: number) => `00000000-0000-4000-8000-00000000b00${n}`;

function inputs(): CatalogInputs {
	return {
		profiles: [{
			entity_id: OWNER_ID,
			entity_type: "freelancer",
			handle: "ana",
			name: "Ana",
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
			joined_at: "2026-01-01T00:00:00Z",
			verification_tier: null,
			language_codes: [],
			delivered_count: 0,
			showcase_bucket: null,
			showcase_path: null,
			standing_level: 1,
			standing_label: "New",
			discovery_weight_bp: 10_000,
			busy_until: null,
			delivery_pace: 1,
			delivery_ratio: 1,
			verification_stamp: "none",
		}],
		listings: SERVICES.map(({ n, title, price }) => ({
			id: `00000000-0000-4000-8000-00000000c00${n}`,
			owner_user_id: OWNER_ID,
			owner_team_id: null,
			kind: "service" as const,
			service_blueprint_id: blueprintId(n),
			product_id: null,
			title,
			description_text: `${title}.`,
			category: "branding",
			delivery_label: "7-day delivery",
			amount_cents: price,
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
			created_at: `2026-09-0${n}T00:00:00Z`,
			updated_at: "2026-09-01T00:00:00Z",
		})),
		blueprints: SERVICES.map(({ n, title, price }) => ({
			id: blueprintId(n),
			slug: `svc-${title.toLowerCase().replaceAll(" ", "-")}`,
			owner_type: "freelancer",
			owner_team_id: null,
			freelancer_profile_id: OWNER_ID,
			delivery_model: "one_off" as const,
			price_cents: price,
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
	};
}

const ROOT = "a-root-secret";

/** A live flight per blueprint number, on a surface. */
function flights(...on: Array<[n: number, surface: string, owner?: string]>) {
	return on.map(([n, surface, owner = `user:${OWNER_ID}`]) => ({
		id: `00000000-0000-4000-8000-00000000f00${n}`,
		entity_type: "service",
		entity_id: blueprintId(n),
		surface,
		niche: "service:branding",
		owner,
		reliability: 0.5,
		need: 1,
		turn: 0,
		held: false,
	}));
}

const NOBODY = { restricted: false, personal: true, capped: [], muted: [], owners: [] };

/** Run with the board holding `live`, every viewer's limits `viewer`, and each door call kept. */
async function promoted<T>(
	live: ReturnType<typeof flights>,
	run: (calls: string[]) => Promise<T>,
	viewer: Record<string, unknown> = NOBODY,
): Promise<T> {
	const calls: string[] = [];
	const door: PromotionDoor = (name) => {
		calls.push(name);
		const board = {
			dials: {
				slots_per_rail: 1,
				match_min: 0.34,
				related_min: 0.3,
				related_relative: 0.8,
				personal: false,
				personal_top_share: 0.1,
			},
			flights: live,
		};
		const data = name === "promotion_board"
			? board
			: name === "promotion_viewer_state"
			? viewer
			: 1;
		return Promise.resolve({ data, error: null });
	};
	const kept = process.env.SUPABASE_SERVICE_ROLE_KEY;
	process.env.SUPABASE_SERVICE_ROLE_KEY = ROOT;
	primeCatalogForTesting(assemble(inputs()), { serve: true });
	setPromotionDepsForTesting({ door });
	try {
		return await run(calls);
	} finally {
		setPromotionDepsForTesting(null);
		if (kept === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
		else process.env.SUPABASE_SERVICE_ROLE_KEY = kept;
	}
}

function query(category: ExploreParams["category"], q = ""): ExploreParams {
	return { q, category, sort: "recommended", filters: {} };
}

type SearchInput = Parameters<typeof ExploreBackendService.search>[0];

async function search(params: ExploreParams, over: Partial<SearchInput> = {}) {
	const res = await ExploreBackendService.search({ params, showPromoted: true, ...over });
	assert(res.ok && res.data, res.message);
	return res.data;
}

const IDENTITY = flights([3, "explore_results"]);

test("organic order — identical with and without promotions, the card beside it", async () => {
	for (const params of [query("services", "brand"), query("services"), query("all", "brand")]) {
		const bare = await promoted([], () => search(params));
		const placed = await promoted(IDENTITY, () => search(params));
		assertEquals(placed.items.map((it) => it.id), bare.items.map((it) => it.id), params.q);
		assertEquals(placed.groups, bare.groups, params.q);
		assertEquals(placed.count, bare.count, "a promotion never adds to the result count");
		assertEquals(bare.promoted, []);
		assertEquals(placed.promoted.map((s) => s.itemId), ["svc-brand-identity-sprint"], params.q);
	}
	const placed = await promoted(IDENTITY, () => search(query("services")));
	assert(
		placed.items.some((it) => it.id === "svc-brand-identity-sprint"),
		"the promoted listing keeps its own organic position",
	);
});

test("the card — says why it is there and carries a token for its own viewer", async () => {
	const { promoted: [card] } = await promoted(
		IDENTITY,
		() => search(query("services", "identity")),
	);
	assertEquals([card.tier, card.reason, card.rail], ["match", "Matches your search", "services"]);
	assertEquals(card.href, "/view/svc-brand-identity-sprint");
	const claims = await readPlacementToken(card.token, "", await placementTokenKey(ROOT));
	assertEquals(
		[claims?.placementId, claims?.surface, claims?.niche, claims?.position],
		[IDENTITY[0].id, "explore_results", "service:branding", 0],
	);
	const browse = await promoted(IDENTITY, () => search(query("services")));
	assertEquals(browse.promoted[0].reason, "Matches your filters");
});

test("a search it does not answer, a later page and another surface show no card", async () => {
	const none = async (live: typeof IDENTITY, params: ExploreParams, over?: Partial<SearchInput>) =>
		assertEquals((await promoted(live, () => search(params, over))).promoted, []);
	await none(IDENTITY, query("services", "logo"));
	await none(IDENTITY, query("services"), { offset: 2, limit: 2 });
	await none(IDENTITY, query("freelancers"));
	await none(flights([3, "explore_home"]), query("services"));
});

test("a viewer who may not see one — nothing about promotions is read", async () => {
	for (const showPromoted of [undefined, false]) {
		await promoted(IDENTITY, async (calls) => {
			assertEquals((await search(query("services"), { showPromoted })).promoted, []);
			assertEquals(calls, []);
		});
	}
});

test("a signed-in viewer — their own limits decide, and are read only when a card could show", async () => {
	const actor = {
		userId: OWNER_ID,
		contextId: "",
		contextType: "personal" as const,
		accessToken: "t",
	};
	const ask = (viewer: Record<string, unknown>, q = "brand") =>
		promoted(IDENTITY, async (calls) => {
			const found = await search(query("services", q), { actor });
			return { ids: found.promoted.map((s) => s.itemId), calls };
		}, viewer);

	assertEquals((await ask(NOBODY)).ids, ["svc-brand-identity-sprint"]);
	assertEquals((await ask({ ...NOBODY, owners: [`user:${OWNER_ID}`] })).ids, [], "their own");
	assertEquals((await ask({ ...NOBODY, muted: [blueprintId(3)] })).ids, [], "hidden by them");
	assertEquals((await ask({ ...NOBODY, restricted: true })).ids, [], "a 13–17 account");
	assertEquals((await ask(NOBODY, "logo")).calls, ["promotion_board"]);
});
// #endregion
