/**
 * generate.ts — emit `supabase/seeds/*.sql` AND `supabase/seed-assets/**` from the seed-only listing
 * corpus (`gen/corpus.ts`) plus the hand-authored development world (`gen/world.ts`).
 *
 * ## The database is the only copy of this data
 *
 * The app reads the marketplace LIVE — `/explore`, `/view/[id]`, the landing page — so the rows
 * this script writes are what every surface renders. There is no second, in-app copy for them to
 * drift from. `gen/corpus.ts` is the listings as authored content (titles, stage templates, product
 * manifests, article bodies); nothing outside `supabase/seeds/` imports it.
 *
 * What the corpus does NOT describe — memberships, hiring, tickets, money, messages, notifications —
 * is declared once in `gen/world.ts` by key, and resolved to ids here, so a relationship that names
 * an unknown key fails at generate time rather than as a foreign-key violation at reset time.
 *
 * The generated `.sql` files and the asset tree ARE committed. A generator alone would make
 * `supabase db reset` depend on a Deno run; committed output keeps the standard Supabase workflow
 * working with no toolchain, while this script stays the way to regenerate after the corpus or the
 * world changes:
 *
 *     deno run --allow-read --allow-write --allow-env supabase/seeds/generate.ts
 *     npx tsx supabase/seeds/generate.ts
 *
 * Node.js enforces no `--allow-*` flag; the deno form's grant is its whole reach: it reads the
 * checkout and `test_images/`, writes only `supabase/seeds/*.sql` and `supabase/seed-assets/`, and
 * opens no network connection.
 *
 * ## Identity: deterministic UUIDs, not random ones
 *
 * Every row's primary key is derived from a stable natural key (`@handle`, a listing id, a
 * `project:stage` pair) through `uuidFor`. A re-run produces byte-identical SQL, so regenerating shows
 * an empty diff unless something actually changed. And every insert can be `ON CONFLICT DO NOTHING`,
 * which makes the seed idempotent.
 *
 * ## Images
 *
 * `test_images/` is the SOURCE. Each file is copied into `supabase/seed-assets/<bucket>/<anchor>/…`
 * — the object-name layout the storage RLS policies key on (`(storage.foldername(name))[1]` is a
 * user, team, business or project id) — and `supabase db reset` uploads that tree through the
 * storage API from `[storage.buckets.*].objects_path` in `config.toml`. `02_assets.sql` writes the
 * matching `files.items` rows (there is no FK onto `storage.objects`, so the order does not matter).
 *
 * ## Ordering
 *
 * File numbers ARE the dependency order; `config.toml`'s `[db.seed] sql_paths` glob sorts them.
 * Emit PURE SQL only: the Supabase CLI executes seed files through a Go SQL driver rather than psql,
 * so a psql meta-command such as `\ir` is a plain syntax error there.
 */

import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { emitAssets } from "./gen/emit-assets.ts";
import { emitCatalogue, emitMarketplace } from "./gen/emit-catalogue.ts";
import { emitComms } from "./gen/emit-comms.ts";
import { emitCommunity } from "./gen/emit-community.ts";
import { emitEntities } from "./gen/emit-entities.ts";
import { emitFinance } from "./gen/emit-finance.ts";
import { emitIdentities } from "./gen/emit-identities.ts";
import { emitProfiles } from "./gen/emit-profiles.ts";
import { emitProjects } from "./gen/emit-projects.ts";
import { emitProductReviews, emitReviews } from "./gen/emit-reviews.ts";
import { emitScheduling } from "./gen/emit-scheduling.ts";
import { buildWorld } from "./gen/resolve.ts";

const world = await buildWorld();

// #region SQL
const files: Array<[string, string]> = [
	["01_identities.sql", emitIdentities(world)],
	["02_assets.sql", emitAssets(world)],
	["03_entities.sql", emitEntities(world)],
	["04_marketplace.sql", emitMarketplace(world)],
	["05_catalogue.sql", emitCatalogue(world)],
	["06_projects.sql", emitProjects(world)],
	["06_reviews.sql", emitReviews(world)],
	["07_finance.sql", emitFinance(world)],
	["07_product_reviews.sql", emitProductReviews(world)],
	["08_comms.sql", emitComms(world)],
	["08_scheduling.sql", emitScheduling(world)],
	["10_profiles.sql", emitProfiles(world)],
	["12_community_feedback.sql", emitCommunity(world)],
];

const dir = new URL(".", import.meta.url);
for (const [name, body] of files) {
	await writeFile(new URL(name, dir), body.replace(/\r\n/g, "\n"));
	console.log(`wrote supabase/seeds/${name} (${body.split("\n").length} lines)`);
}
// #endregion

// #region Asset tree
const assetsRoot = new URL("../seed-assets/", dir);
const imagesRoot = new URL("../../test_images/", dir);

// Rebuild the tree from scratch so a renamed or removed asset does not linger as an orphan upload.
await rm(assetsRoot, { recursive: true, force: true });
let copied = 0;
for (const asset of world.assets) {
	const target = new URL(`${asset.bucket}/${asset.path}`, assetsRoot);
	await mkdir(new URL(".", target), { recursive: true });
	await copyFile(new URL(asset.source, imagesRoot), target);
	copied++;
}

/**
 * The platform's OWN imagery — marketing chrome that belongs to no person, team or business, so it
 * has no `files.items` row (that table's ownership model is a user's library) and lives under the
 * `platform/` prefix of the public bucket. The app builds its URL from bucket + path like every other
 * public object, so the landing page carries no external hotlink.
 */
const PLATFORM_ASSETS: Array<{ source: string; bucket: string; path: string }> = [
	{ source: "banner_6.webp", bucket: "public_assets", path: "platform/marketing/hero.webp" },
];
for (const asset of PLATFORM_ASSETS) {
	const target = new URL(`${asset.bucket}/${asset.path}`, assetsRoot);
	await mkdir(new URL(".", target), { recursive: true });
	await copyFile(new URL(asset.source, imagesRoot), target);
	copied++;
}

/**
 * What a seeded product's frozen version delivers (Decision #488): the same bytes as the seller's
 * library file, at the `originals/{product}/{version}/{file}` key `originalLocation()` builds. No
 * `files.items` row points here — `originals` has no storage policy and no library listing, exactly
 * as the publish copy leaves it.
 */
for (const [productKey, files] of world.productFiles) {
	for (const file of files) {
		const path = `${world.productId(productKey)}/${world.productVersionId(productKey)}/${file.id}`;
		const target = new URL(`originals/${path}`, assetsRoot);
		await mkdir(new URL(".", target), { recursive: true });
		await copyFile(new URL(file.source, imagesRoot), target);
		copied++;
	}
}
console.log(`copied ${copied} images into supabase/seed-assets/`);
// #endregion

console.log(
	`\npersonas=${world.personas.size} entities=${world.entities.size} projects=${world.projects.size} assets=${world.assets.length}`,
);
