import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import {
	mintPlacementToken,
	newNonce,
	PLACEMENT_TOKEN_TTL_SECONDS,
	type PlacementClaims,
	placementTokenKey,
	readPlacementToken,
} from "./placement-token.ts";

const VIEWER = "6f1c2a7e-3b4d-4c5e-8f90-a1b2c3d4e5f6";
const OTHER = "6f1c2a7e-3b4d-4c5e-8f90-a1b2c3d4e5f7";
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const CLAIMS: PlacementClaims = {
	placementId: "00000000-0000-4000-8000-000000000770",
	tier: "related",
	surface: "explore_results",
	niche: "service:naming & identité",
	position: 0,
	similarity: 0.3127,
	nonce: "abcdefghijkl",
};

test("token — the claims come back for the viewer it was made for, and nobody else", async () => {
	const key = await placementTokenKey("root");
	const token = await mintPlacementToken(CLAIMS, VIEWER, key, NOW);
	assertEquals(await readPlacementToken(token, VIEWER, key, NOW), CLAIMS);
	assertEquals(await readPlacementToken(token, VIEWER.toUpperCase(), key, NOW), CLAIMS);
	assertEquals(await readPlacementToken(token, OTHER, key, NOW), null);
	assertEquals(await readPlacementToken(token, "", key, NOW), null, "nor for a guest");
	assert(!token.includes(VIEWER) && !atobAll(token).includes(VIEWER), "the viewer is not in it");

	const guest = await mintPlacementToken({ ...CLAIMS, similarity: null }, "", key, NOW);
	assertEquals((await readPlacementToken(guest, "", key, NOW))?.similarity, null);
	assertEquals(await readPlacementToken(guest, VIEWER, key, NOW), null);
});

test("token — altered, re-signed, lapsed, early or nonsense tokens say nothing", async () => {
	const key = await placementTokenKey("root");
	const token = await mintPlacementToken(CLAIMS, VIEWER, key, NOW);
	const [v, body, mac] = token.split(".");
	const raised = Buffer.from(body, "base64url").toString("utf8").replace("related", "match");
	const bad = [
		`${v}.${Buffer.from(raised).toString("base64url")}.${mac}`,
		`v2.${body}.${mac}`,
		`${body}.${mac}`,
		`${token}.x`,
		"",
		"v1..",
		"v1.%%%.%%%",
	];
	for (const text of bad) {
		assertEquals(await readPlacementToken(text, VIEWER, key, NOW), null, text);
	}
	const elsewhere = await placementTokenKey("another root");
	assertEquals(await readPlacementToken(token, VIEWER, elsewhere, NOW), null);
	const ttl = PLACEMENT_TOKEN_TTL_SECONDS * 1000;
	assert(await readPlacementToken(token, VIEWER, key, NOW + ttl));
	assertEquals(await readPlacementToken(token, VIEWER, key, NOW + ttl + 1000), null);
	assertEquals(await readPlacementToken(token, VIEWER, key, NOW - 1000), null);
});

test("token — fits the longest niche in the beacon's limit, and no two cards share a nonce", async () => {
	const key = await placementTokenKey("root");
	const niche = `service:${"日".repeat(120)}`;
	const token = await mintPlacementToken({ ...CLAIMS, niche }, VIEWER, key, NOW);
	assert(token.length <= 1200, `${token.length}`);
	assertEquals(new Set(Array.from({ length: 200 }, newNonce)).size, 200);
});

function atobAll(token: string): string {
	return token.split(".").map((part) => Buffer.from(part, "base64url").toString("utf8")).join(" ");
}
