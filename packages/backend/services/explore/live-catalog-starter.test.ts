import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import type { StarterBoostInputs } from "@projective/types/explore";
import {
	FIXTURE_LISTINGS,
	FIXTURE_PROFILES,
	FIXTURE_SKILLS,
} from "../catalogue/catalogue-fixtures.ts";
import { assemble, type Catalog } from "./live-catalog.ts";
import { discoveryTurn } from "./ranking.ts";
import { test } from "@projective/testing";

/**
 * The starter boost, from `search.fn_starter_boost_inputs()` through the loaded catalogue to each item's
 * score (Decision #772): a person with a verified portfolio gets it on their profile and their own
 * services, and nobody else does. `ranking.test.ts` holds the arithmetic.
 */

// #region Harness
const [MARIS, NORTHLIGHT] = FIXTURE_PROFILES;
const PUBLISHED = FIXTURE_LISTINGS.filter((f) => f.listing.status === "published");
const BASE = 1.25;
const STARTER = 0.75;

const inputs = (over: Partial<StarterBoostInputs> = {}): StarterBoostInputs => ({
	requires_verified: true,
	fade_reviews: 5,
	turn_hours: 0,
	verified_ids: [],
	...over,
});

/** The fixture sellers' catalogue with only the two boosts switched on, so a score is their sum. */
function catalogWith(starter?: StarterBoostInputs, reviews = 0): Catalog {
	const unreviewed = { rating_average: null, rating_count: 0 };
	return assemble({
		profiles: FIXTURE_PROFILES.map((p) =>
			p === MARIS ? { ...p, rating_as_freelancer: 5, reviews_as_freelancer: reviews } : p
		),
		listings: PUBLISHED.map((f) => f.listing),
		blueprints: PUBLISHED.flatMap((f) => f.blueprint ? [{ ...f.blueprint, ...unreviewed }] : []),
		products: PUBLISHED.flatMap((f) => f.product ? [{ ...f.product, ...unreviewed }] : []),
		articles: [],
		projects: [],
		stages: [],
		roles: [],
		seats: [],
		media: [],
		files: [],
		listingSkills: [],
		requiredSkills: [],
		skillRows: FIXTURE_SKILLS,
		weights: [
			{ key: "discovery_boost", weight: BASE, is_active: true },
			{ key: "starter_boost", weight: STARTER, is_active: true },
		],
		starter,
	});
}

function profileScore(catalog: Catalog, entityId: string): number {
	const id = [...catalog.entityById].find(([, entity]) => entity.id === entityId)?.[0];
	assert(id !== undefined);
	return catalog.scoreById.get(id)!;
}

/** The scores of the published services a person, or a team, sells: a product never earns either boost. */
function serviceScores(catalog: Catalog, teamId: string | null): number[] {
	const ids = PUBLISHED.filter((f) => f.listing.owner_team_id === teamId)
		.map((f) => f.blueprint?.slug)
		.filter((slug): slug is string => slug !== undefined);
	return ids.map((id) => catalog.scoreById.get(id)).filter((s): s is number => s !== undefined);
}
// #endregion

test("a verified portfolio lifts the person and what they sell; their team keeps the base boost", () => {
	const catalog = catalogWith(inputs({ verified_ids: [MARIS.entity_id] }));
	assertAlmostEquals(profileScore(catalog, MARIS.entity_id), BASE + STARTER, 1e-9);
	assertAlmostEquals(profileScore(catalog, NORTHLIGHT.entity_id), BASE, 1e-9);
	const own = serviceScores(catalog, null);
	assert(own.length > 0);
	for (const score of own) assertAlmostEquals(score, BASE + STARTER, 1e-9);
	for (const score of serviceScores(catalog, NORTHLIGHT.entity_id)) {
		assertAlmostEquals(score, BASE, 1e-9);
	}
});

test("without a verified portfolio a newcomer keeps the base boost and gets nothing on top", () => {
	for (const starter of [inputs(), undefined]) {
		const catalog = catalogWith(starter);
		assertEquals(profileScore(catalog, MARIS.entity_id), BASE);
		for (const score of serviceScores(catalog, null)) assertEquals(score, BASE);
	}
});

test("the dial that asks for a verified portfolio opens it to every newcomer when turned off", () => {
	const catalog = catalogWith(inputs({ requires_verified: false }));
	assertEquals(profileScore(catalog, MARIS.entity_id), BASE + STARTER);
	assertEquals(profileScore(catalog, NORTHLIGHT.entity_id), BASE + STARTER);
});

test("turns move the starter boost alone, and only for a verified portfolio", () => {
	const verified = profileScore(
		catalogWith(inputs({ verified_ids: [MARIS.entity_id], turn_hours: 6 })),
		MARIS.entity_id,
	);
	const turn = discoveryTurn(MARIS.entity_id, Date.now(), 6);
	assertAlmostEquals(verified, BASE + STARTER * turn, 1e-9);
	assertEquals(profileScore(catalogWith(inputs({ turn_hours: 6 })), MARIS.entity_id), BASE);
});

test("the starter boost fades with a profile's first reviews and ends at the dial", () => {
	const at = (reviews: number) => catalogWith(inputs({ verified_ids: [MARIS.entity_id] }), reviews);
	assertAlmostEquals(profileScore(at(2), MARIS.entity_id), BASE + STARTER * 0.6, 1e-9);
	assertAlmostEquals(profileScore(at(5), MARIS.entity_id), BASE, 1e-9);
	// It is the seller's record that counts, so a new listing with no reviews of its own does not restart it.
	for (const score of serviceScores(at(2), null)) {
		assertAlmostEquals(score, BASE + STARTER * 0.6, 1e-9);
	}
	for (const score of serviceScores(at(40), null)) assertAlmostEquals(score, BASE, 1e-9);
});
