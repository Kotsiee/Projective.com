import { assertEquals } from "@std/assert";
import {
	avatarTierFor,
	DEFAULT_AVATAR_URL,
	DEFAULT_BUSINESS_AVATAR_URL,
	DEFAULT_TEAM_AVATAR_URL,
	defaultAvatarFor,
	OAUTH_AVATAR_HOSTS,
	oauthAvatarFromMetadata,
	resolveAvatarUrl,
	safeOAuthAvatarUrl,
} from "./avatar.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";
import { stat as fsStat } from "node:fs/promises";

const UPLOADED = "https://db.example.co/storage/v1/object/public/avatars/u1/sm.webp";
const GOOGLE = "https://lh3.googleusercontent.com/a/abc=s96-c";

test("resolveAvatarUrl: uploaded photo wins over the OAuth picture", () => {
	assertEquals(resolveAvatarUrl({ uploaded: UPLOADED, oauth: GOOGLE }), UPLOADED);
});

test("resolveAvatarUrl: falls back to the OAuth picture, then null", () => {
	assertEquals(resolveAvatarUrl({ uploaded: null, oauth: GOOGLE }), GOOGLE);
	assertEquals(resolveAvatarUrl({ uploaded: "  ", oauth: GOOGLE }), GOOGLE);
	assertEquals(resolveAvatarUrl({}), null);
});

test("resolveAvatarUrl: an unsafe OAuth picture is dropped, never rendered", () => {
	assertEquals(resolveAvatarUrl({ oauth: "https://evil.example/x.png" }), null);
	assertEquals(resolveAvatarUrl({ oauth: "http://lh3.googleusercontent.com/a" }), null);
	assertEquals(resolveAvatarUrl({ oauth: "javascript:alert(1)" }), null);
});

test("resolveAvatarUrl: an over-long candidate is skipped, not truncated", () => {
	const long = `${UPLOADED}?${"x".repeat(500)}`;
	assertEquals(resolveAvatarUrl({ uploaded: long, oauth: GOOGLE }, 400), GOOGLE);
	assertEquals(resolveAvatarUrl({ uploaded: long }, 400), null);
});

test("safeOAuthAvatarUrl: provider subdomains pass, look-alikes do not", () => {
	assertEquals(safeOAuthAvatarUrl(GOOGLE), GOOGLE);
	assertEquals(safeOAuthAvatarUrl("https://googleusercontent.com.evil.io/a"), undefined);
	assertEquals(safeOAuthAvatarUrl(""), undefined);
});

test("oauthAvatarFromMetadata: avatar_url first, picture second", () => {
	assertEquals(oauthAvatarFromMetadata({ avatar_url: GOOGLE, picture: "https://x.io/p" }), GOOGLE);
	assertEquals(oauthAvatarFromMetadata({ picture: GOOGLE }), GOOGLE);
	assertEquals(oauthAvatarFromMetadata({ avatar_url: 42 }), undefined);
	assertEquals(oauthAvatarFromMetadata(null), undefined);
});

test("org.fn_has_profile_picture counts the hosts the renderer draws, and only those (#687 (h))", () => {
	const sql = readFileSync(
		new URL("../../../supabase/migrations/00001040_functions_org_profiles.sql", import.meta.url),
		"utf8",
	).replace(/\r\n/g, "\n");
	const start = sql.indexOf("CREATE OR REPLACE FUNCTION org.fn_has_profile_picture(");
	const body = sql.slice(start, sql.indexOf("\n$$;", start));
	const list = body.match(/unnest\(ARRAY\[([^\]]*)\]\)/)?.[1] ?? "";
	const hosts = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
	assertEquals([...hosts].sort(), [...OAUTH_AVATAR_HOSTS].sort());
	// The pictures the SQL probe counts (profile_oauth_avatar.sql) all render here too.
	const counted = [
		"HTTPS://LH3.GoogleUserContent.com:443/a/probe",
		"https://lh5.googleusercontent.com/a/probe",
	];
	for (const url of counted) assertEquals(typeof safeOAuthAvatarUrl(url), "string", url);
});

test("avatarTierFor: the tier plan's ranges", () => {
	assertEquals(avatarTierFor("sm"), "sm");
	assertEquals(avatarTierFor("lg"), "md");
	assertEquals(avatarTierFor("xl"), "md");
	assertEquals(avatarTierFor(40), "sm");
	assertEquals(avatarTierFor(48), "sm");
	assertEquals(avatarTierFor(96), "md");
	assertEquals(avatarTierFor(320), "lg");
});

test("defaultAvatarFor: each owner kind gets its own default picture", () => {
	for (const person of ["user", "client", "freelancer", "personal"]) {
		assertEquals(defaultAvatarFor(person), DEFAULT_AVATAR_URL);
	}
	assertEquals(defaultAvatarFor("team"), DEFAULT_TEAM_AVATAR_URL);
	assertEquals(defaultAvatarFor("business"), DEFAULT_BUSINESS_AVATAR_URL);
	assertEquals(defaultAvatarFor("enterprise"), DEFAULT_BUSINESS_AVATAR_URL);
	assertEquals(defaultAvatarFor("aggregate"), undefined);
	assertEquals(defaultAvatarFor(null), undefined);
});

test("default pictures are served from apps/web/static/avatars", async () => {
	for (const url of [DEFAULT_AVATAR_URL, DEFAULT_TEAM_AVATAR_URL, DEFAULT_BUSINESS_AVATAR_URL]) {
		const file = new URL(`../../../apps/web/static${url}`, import.meta.url);
		const stat = await fsStat(file);
		assertEquals(stat.isFile(), true, url);
	}
});
