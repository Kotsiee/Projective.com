import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { MediaRef } from "@projective/types/files";
import type { ProfileItem } from "@projective/types/explore";
import {
	FIXTURE_LISTINGS,
	FIXTURE_PROFILES,
	FIXTURE_REFS,
	FIXTURE_SKILLS,
	fixtureTags,
} from "../catalogue/catalogue-fixtures.ts";
import { ANONYMOUS_READER, type ReadActor } from "../read-actor.ts";
import { runForViewer, viewerWithholdsSuggestive } from "../files/suggestive-media.ts";
import {
	type ArticleRow,
	assemble,
	type Catalog,
	type CatalogInputs,
	type FileRow,
	loadCatalog,
	peekCatalog,
	primeCatalogForTesting,
	type ProfileRow,
	withheldCatalog,
} from "./live-catalog.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * The explore catalogue is one load shared by every visitor, so it cannot leave a picture out for one
 * of them; it carries the suggestive mark instead (Decision #686), and a viewer under 18 is served
 * `withheldCatalog`: the same load with every marked picture left out — a directory avatar or showcase,
 * a listing frame, an article cover — falling back as a picture that was never there does, in the
 * same order. An adult and a guest are served the load as it is.
 */

// #region Harness
const STORAGE = "https://storage.example.test";
const MARIS = FIXTURE_PROFILES[0].entity_id;
/** A rendition in a fixture listing's gallery, marked. */
const MARKED_FRAME = "00000000-0000-4000-8000-00000000f0a1";
const COVER = "00000000-0000-4000-8000-0000000000c1";

const AVATAR_PATH = `${MARIS}/avatar/a1.webp`;
const BANNER_PATH = `${MARIS}/banner/b1.webp`;
const SHOWCASE_PATH = `${MARIS}/showcase/s1.webp`;
const COVER_PATH = `${MARIS}/articles/c1.webp`;

async function withStorage<T>(run: () => Promise<T> | T): Promise<T> {
	const previous = process.env.SUPABASE_PUBLIC_URL;
	process.env.SUPABASE_PUBLIC_URL = STORAGE;
	try {
		return await run();
	} finally {
		if (previous === undefined) delete process.env.SUPABASE_PUBLIC_URL;
		else process.env.SUPABASE_PUBLIC_URL = previous;
	}
}

/** Maris's avatar and showcase are marked; the banner is not. */
const MARKED_MARIS: ProfileRow = {
	...FIXTURE_PROFILES[0],
	avatar_bucket: "avatars",
	avatar_path: AVATAR_PATH,
	avatar_suggestive: true,
	banner_bucket: "public_assets",
	banner_path: BANNER_PATH,
	banner_suggestive: false,
	showcase_bucket: "showcase",
	showcase_path: SHOWCASE_PATH,
	showcase_suggestive: true,
};

const ARTICLE: ArticleRow = {
	id: "00000000-0000-4000-8000-0000000000e1",
	slug: "art-cover01",
	owner_user_id: MARIS,
	owner_team_id: null,
	title: "Shooting a lookbook",
	topic: "Photography",
	summary: "Light, sets and fittings.",
	cover_file_id: COVER,
	read_minutes: 4,
	status: "published",
	published_at: "2026-11-02T09:00:00Z",
	created_at: "2026-11-01T09:00:00Z",
	updated_at: "2026-11-02T09:00:00Z",
};
const COVER_FILE: FileRow = {
	id: COVER,
	bucket_id: "public_assets",
	storage_path: COVER_PATH,
	metadata: null,
};
const COVER_REF: MediaRef = {
	id: COVER,
	bucket: "public_assets",
	path: COVER_PATH,
	mime: "image/webp",
	variants: {},
	suggestive: true,
};

function inputs(marked: boolean): CatalogInputs {
	const refs = new Map(FIXTURE_REFS);
	if (marked) {
		refs.set(MARKED_FRAME, { ...refs.get(MARKED_FRAME)!, suggestive: true });
		refs.set(COVER, COVER_REF);
	}
	return {
		profiles: [marked ? MARKED_MARIS : FIXTURE_PROFILES[0], ...FIXTURE_PROFILES.slice(1)],
		listings: FIXTURE_LISTINGS.map((f) => f.listing),
		blueprints: FIXTURE_LISTINGS.flatMap((f) => f.blueprint ? [f.blueprint] : []),
		products: FIXTURE_LISTINGS.flatMap((f) => f.product ? [f.product] : []),
		articles: [ARTICLE],
		projects: [],
		stages: [],
		roles: [],
		seats: [],
		media: FIXTURE_LISTINGS.flatMap((f) => f.media),
		mediaRefs: refs,
		files: [COVER_FILE],
		listingSkills: FIXTURE_LISTINGS.flatMap((f) =>
			f.skillIds.map((skill_id) => ({ listing_id: f.listing.id, skill_id }))
		),
		listingTags: fixtureTags(),
		requiredSkills: [],
		skillRows: FIXTURE_SKILLS,
		placements: [],
	};
}

/** Everything a card, a view page or a gallery could draw from. */
function drawn(catalog: Catalog): string {
	return JSON.stringify({ items: catalog.items, galleries: [...catalog.galleryById] });
}

function maris(catalog: Catalog): ProfileItem {
	const item = catalog.byId.get("maris");
	assert(item && item.type === "freelancers", "the fixture freelancer is listed");
	return item as ProfileItem;
}

function signedIn(userId: string): ReadActor {
	return { userId, contextId: "", contextType: "personal", accessToken: `token-${userId}` };
}

/** `files.fn_withholds_suggestive()`, stubbed: the teen is 16, everyone else an adult. */
const lookup = (token: string) => Promise.resolve(token === "token-teen");
// #endregion

// #region The withheld variant
test("withheldCatalog — an adult's load draws every marked picture", () =>
	withStorage(() => {
		const full = assemble(inputs(true));
		const text = drawn(full);
		assert(text.includes("/f0a1/"), "the marked listing frame is drawn");
		assert(text.includes(COVER_PATH), "the marked article cover is drawn");
		assertEquals(
			maris(full).owner.avatar,
			`${STORAGE}/storage/v1/object/public/avatars/${AVATAR_PATH}`,
		);
		assertEquals(
			maris(full).cover,
			`${STORAGE}/storage/v1/object/public/showcase/${SHOWCASE_PATH}`,
		);
	}));

test("withheldCatalog — a viewer under 18 is drawn none of them, as if they were never there", () =>
	withStorage(() => {
		const full = assemble(inputs(true));
		const withheld = withheldCatalog(full);
		const text = drawn(withheld);
		assert(!text.includes("/f0a1/"), "no marked listing frame");
		assert(!text.includes(COVER_PATH), "no marked article cover");
		assert(!text.includes(AVATAR_PATH), "no marked avatar, on the profile card or as an owner");
		assert(!text.includes(SHOWCASE_PATH), "no marked showcase picture");
		// The honest absences every surface already draws: initials, the banner, no cover.
		assertEquals(maris(withheld).owner.avatar, "");
		assertEquals(
			maris(withheld).cover,
			`${STORAGE}/storage/v1/object/public/public_assets/${BANNER_PATH}`,
		);
		const article = withheld.byId.get(ARTICLE.slug);
		assert(article && article.type === "articles");
		assertEquals(article.media, undefined);
		assertEquals(withheld.galleryById.has(ARTICLE.slug), false);
		// The directory rows other reads take owners from are withheld too.
		assertEquals(withheld.profileById.get(MARIS)?.avatar_path, null);
		assertEquals(withheld.profileByHandle.get("@maris")?.showcase_path, null);
		// Unmarked pictures stay.
		assert(text.includes("/f0b1/"), "an unmarked frame is still drawn");
		assert(text.includes(BANNER_PATH), "the unmarked banner is still drawn");
	}));

test("withheldCatalog — the same items, in the full load's order, with its ranking", () =>
	withStorage(() => {
		const full = assemble(inputs(true));
		const withheld = withheldCatalog(full);
		assertEquals(withheld.items.map((i) => i.id), full.items.map((i) => i.id));
		assertStrictEquals(withheld.scoreById, full.scoreById);
		assertStrictEquals(withheld.trending, full.trending);
		assertEquals(withheld.loadedAt, full.loadedAt);
	}));

test("withheldCatalog — derived once per load; a load with nothing marked is its own", () =>
	withStorage(() => {
		const full = assemble(inputs(true));
		const withheld = withheldCatalog(full);
		assertStrictEquals(withheldCatalog(full), withheld);
		assertStrictEquals(withheldCatalog(withheld), withheld);
		const clean = assemble(inputs(false));
		assertStrictEquals(withheldCatalog(clean), clean);
	}));
// #endregion

// #region Who is served which
test("loadCatalog — a viewer under 18 is served the withheld load; an adult and a guest the load", () =>
	withStorage(async () => {
		const full = assemble(inputs(true));
		primeCatalogForTesting(full, { serve: true });
		try {
			const teen = await runForViewer(() => signedIn("teen"), () => loadCatalog(), lookup);
			const adult = await runForViewer(() => signedIn("adult"), () => loadCatalog(), lookup);
			const guest = await runForViewer(() => ANONYMOUS_READER, () => loadCatalog(), lookup);
			assertStrictEquals(teen, withheldCatalog(full));
			assertStrictEquals(adult, full);
			assertStrictEquals(guest, full);
			// Outside any request there is no viewer to withhold from.
			assertStrictEquals(await loadCatalog(), full);
		} finally {
			primeCatalogForTesting(null);
		}
	}));

test("peekCatalog — a synchronous read withholds until the viewer's answer settles", () =>
	withStorage(async () => {
		const full = assemble(inputs(true));
		primeCatalogForTesting(full);
		try {
			await runForViewer(() => signedIn("adult"), async () => {
				assertStrictEquals(peekCatalog(), withheldCatalog(full));
				assertEquals(await viewerWithholdsSuggestive(), false);
				assertStrictEquals(peekCatalog(), full);
			}, lookup);
			await runForViewer(() => signedIn("teen"), async () => {
				assertStrictEquals(peekCatalog(), withheldCatalog(full));
				await new Promise((resolve) => setTimeout(resolve, 0));
				assertStrictEquals(peekCatalog(), withheldCatalog(full));
			}, lookup);
			await runForViewer(() => ANONYMOUS_READER, () => {
				assertStrictEquals(peekCatalog(), full);
				return Promise.resolve();
			}, lookup);
		} finally {
			primeCatalogForTesting(null);
		}
	}));
// #endregion
