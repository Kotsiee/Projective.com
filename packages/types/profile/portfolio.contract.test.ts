/**
 * The portfolio write path (Decision #439): the Zod the owner's editor and the route check against,
 * and — over FILE CONTENT, so it fails with no database the moment one side is edited without the
 * other — the SQL door's limits, the archive column, the read's archive filter and the grants.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import {
	ArchivePortfolioPieceSchema,
	PORTFOLIO_LIMITS,
	SavePortfolioPieceSchema,
} from "./edit.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const REPO = new URL("../../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, REPO), "utf8").replace(/\s+/g, " ");

const TABLES_SQL = "supabase/migrations/00000011_tables_org.sql";
const FUNCTIONS_SQL = "supabase/migrations/00001040_functions_org_profiles.sql";
const GRANTS_SQL = "supabase/migrations/00002510_permissions_function_grants.sql";

const ID = "6f1d2b8e-4a1c-4c55-9d1e-2f6b0e3a7c10";
const ASSET = "0b7c1e2d-3f4a-4b5c-8d6e-7f8091a2b3c4";

function sqlBody(name: string): string {
	const sql = read(FUNCTIONS_SQL);
	const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
	assert(start >= 0, `${name} is defined in ${FUNCTIONS_SQL}`);
	const end = sql.indexOf("$$;", sql.indexOf("AS $$", start));
	return sql.slice(start, end);
}

// #region Zod

test("a new piece needs media; an edit may keep its own (Decision #688)", () => {
	const fresh = SavePortfolioPieceSchema.safeParse({ title: "Night mode", isPublic: true });
	assertFalse(fresh.success);
	assertEquals(fresh.error?.issues[0]?.path, ["media"]);

	assert(SavePortfolioPieceSchema.safeParse({
		title: "Night mode",
		isPublic: true,
		media: [{ sourceAssetId: ASSET }],
	}).success);
	assert(SavePortfolioPieceSchema.safeParse({ id: ID, title: "Night mode", isPublic: false }).success);
	// A cover is an optional override now: set, cleared with null, or absent.
	assert(SavePortfolioPieceSchema.safeParse({ id: ID, title: "x", isPublic: true, cover: null }).success);
	assert(
		SavePortfolioPieceSchema.safeParse({ id: ID, title: "x", isPublic: true, cover: { sourceAssetId: ASSET } })
			.success,
	);
});

test("a piece holds one to five items, each kept by its file or added from the library", () => {
	const base = { id: ID, title: "x", isPublic: true };
	const kept = { fileId: ASSET, caption: "  The opening frame  " };
	assertFalse(SavePortfolioPieceSchema.safeParse({ ...base, media: [] }).success);
	assert(SavePortfolioPieceSchema.safeParse({ ...base, media: Array(PORTFOLIO_LIMITS.items).fill(kept) }).success);
	assertFalse(
		SavePortfolioPieceSchema.safeParse({ ...base, media: Array(PORTFOLIO_LIMITS.items + 1).fill(kept) }).success,
	);
	const parsed = SavePortfolioPieceSchema.parse({ ...base, media: [kept] });
	assertEquals(parsed.media?.[0]?.caption, "The opening frame");
	// An item names one source, never both, and never claims its own kind.
	assertFalse(SavePortfolioPieceSchema.safeParse({ ...base, media: [{ fileId: ASSET, sourceAssetId: ASSET }] }).success);
	assertFalse(SavePortfolioPieceSchema.safeParse({ ...base, media: [{ sourceAssetId: ASSET, kind: "model" }] }).success);
	assertFalse(
		SavePortfolioPieceSchema.safeParse({
			...base,
			media: [{ fileId: ASSET, caption: "c".repeat(PORTFOLIO_LIMITS.caption + 1) }],
		}).success,
	);
});

test("the piece is strict, trimmed and held to its limits", () => {
	const base = { id: ID, isPublic: true };
	assertFalse(SavePortfolioPieceSchema.safeParse({ ...base, title: "x", sortOrder: 0 }).success);
	assertFalse(SavePortfolioPieceSchema.safeParse({ ...base, title: "   " }).success);
	assertFalse(
		SavePortfolioPieceSchema.safeParse({ ...base, title: "x".repeat(PORTFOLIO_LIMITS.title + 1) }).success,
	);
	assertFalse(
		SavePortfolioPieceSchema.safeParse({
			...base,
			title: "x",
			category: "c".repeat(PORTFOLIO_LIMITS.category + 1),
		}).success,
	);
	assertFalse(
		SavePortfolioPieceSchema.safeParse({
			...base,
			title: "x",
			description: "d".repeat(PORTFOLIO_LIMITS.description + 1),
		}).success,
	);
	const parsed = SavePortfolioPieceSchema.parse({ ...base, title: "  Night mode  ", client: "", category: null });
	assertEquals(parsed.title, "Night mode");
	assertEquals(parsed.description, "");
	assertEquals(parsed.client, "");
	assertEquals(parsed.category, null);
});

test("an archive names one piece and nothing else", () => {
	assert(ArchivePortfolioPieceSchema.safeParse({ id: ID }).success);
	assertFalse(ArchivePortfolioPieceSchema.safeParse({ id: "not-a-uuid" }).success);
	assertFalse(ArchivePortfolioPieceSchema.safeParse({ id: ID, hard: true }).success);
});

// #endregion

// #region SQL agreement

test("the door's body holds the same limits as the Zod", () => {
	const door = sqlBody("org.fn_save_portfolio_piece");
	assertStringIncludes(door, `NOT BETWEEN 1 AND ${PORTFOLIO_LIMITS.title}`);
	assertStringIncludes(door, `COALESCE(v_client, '')) > ${PORTFOLIO_LIMITS.client}`);
	assertStringIncludes(door, `COALESCE(v_category, '')) > ${PORTFOLIO_LIMITS.category}`);
	assertStringIncludes(door, `char_length(v_description) > ${PORTFOLIO_LIMITS.description}`);
	assertStringIncludes(door, `>= ${PORTFOLIO_LIMITS.pieces} THEN`);
	assertStringIncludes(door, `jsonb_array_length(v_media) NOT BETWEEN 1 AND ${PORTFOLIO_LIMITS.items}`);
	assertStringIncludes(door, `COALESCE(v_caption, '')) > ${PORTFOLIO_LIMITS.caption}`);
	assertStringIncludes(door, "'media: add a picture, a video or a 3D model'");
	assertStringIncludes(door, "SECURITY DEFINER SET search_path = ''");
});

test("the item table mirrors the item limits and kinds (Decision #688)", () => {
	const tables = read(TABLES_SQL);
	assertStringIncludes(tables, "CREATE TABLE org.portfolio_media (");
	assertStringIncludes(tables, `CHECK (position BETWEEN 1 AND ${PORTFOLIO_LIMITS.items})`);
	assertStringIncludes(tables, `char_length(caption) BETWEEN 1 AND ${PORTFOLIO_LIMITS.caption}`);
	assertStringIncludes(tables, "CHECK (kind IN ('image', 'video', 'model'))");
	assertStringIncludes(read("supabase/migrations/00002001_policies_enable_rls.sql"), "ALTER TABLE org.portfolio_media ENABLE ROW LEVEL SECURITY;");
	const door = sqlBody("org.fn_save_portfolio_piece");
	for (const kind of ["'image'", "'video'", "'model'"]) assertStringIncludes(door, kind);
	assertStringIncludes(door, "'model/gltf-binary', 'model/gltf+json'");
});

test("an archived piece leaves the read and is never deleted", () => {
	assertStringIncludes(read(TABLES_SQL), "archived_at timestamp with time zone,");
	const readFn = sqlBody("org.get_profile_portfolio");
	assertStringIncludes(readFn, "AND pf.archived_at IS NULL");
	assertStringIncludes(readFn, "'is_public', pf.is_public");
	const archive = sqlBody("org.archive_portfolio_piece");
	assertStringIncludes(archive, "SET archived_at = now()");
	assertFalse(/DELETE FROM org\.portfolios/.test(archive));
	assertFalse(/DELETE FROM org\.portfolios/.test(sqlBody("org.fn_save_portfolio_piece")));
});

test("the save door is the service role's alone (PRD-D23, #748); the archive is a signed-in caller's", () => {
	const grants = read(GRANTS_SQL);
	const save = "org.save_portfolio_piece (uuid, text, uuid, jsonb)";
	assertStringIncludes(grants, `REVOKE ALL ON FUNCTION ${save} FROM public, anon, authenticated;`);
	assertStringIncludes(grants, `GRANT EXECUTE ON FUNCTION ${save} TO service_role;`);
	assertFalse(
		grants.includes("org.save_portfolio_piece (text, uuid, jsonb)"),
		"the client signature is gone",
	);
	assertFalse(
		/GRANT EXECUTE ON FUNCTION org\.fn_save_portfolio_piece/.test(grants),
		"the body is granted to nobody",
	);
	const archive = "org.archive_portfolio_piece (text, uuid, uuid)";
	assertStringIncludes(grants, `REVOKE ALL ON FUNCTION ${archive} FROM public, anon;`);
	assertStringIncludes(
		grants,
		`GRANT EXECUTE ON FUNCTION ${archive} TO authenticated, service_role;`,
	);
	const door = sqlBody("org.save_portfolio_piece");
	assertStringIncludes(door, "security.fn_assume_actor (p_actor)");
	assertStringIncludes(door, "org.fn_save_portfolio_piece (p_owner_type, p_owner_id, p_piece)");
});

// #endregion
