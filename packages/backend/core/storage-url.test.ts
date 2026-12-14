import { assertEquals } from "@std/assert";
import { parsePublicObjectUrl, publicObjectUrl, storagePublicBase } from "./storage-url.ts";
import { test } from "@projective/testing";
import process from "node:process";

// #region Fixture

const KEYS = ["SUPABASE_PUBLIC_URL", "SUPABASE_URL"] as const;

/** Run `fn` with the two Supabase origins set as given, restoring the process environment after. */
function withOrigins(
	origins: { publicUrl?: string; url?: string },
	fn: () => void,
): void {
	const before = KEYS.map((key) => process.env[key]);
	const set = (key: string, value: string | undefined) =>
		value === undefined ? delete process.env[key] : (process.env[key] = value);
	try {
		set("SUPABASE_PUBLIC_URL", origins.publicUrl);
		set("SUPABASE_URL", origins.url);
		fn();
	} finally {
		KEYS.forEach((key, i) => set(key, before[i]));
	}
}

/**
 * How many environment variables `fn` reads. It counts `Deno.env.get` calls, the read
 * `core/env.ts` makes, so the test that uses it is Deno-only until `env.ts` reads through
 * `node:process` (RT11), when this counter moves with it.
 */
function envReads(fn: () => void): number {
	const get = Deno.env.get;
	let reads = 0;
	Deno.env.get = (key: string) => {
		reads++;
		return get.call(Deno.env, key);
	};
	try {
		fn();
	} finally {
		Deno.env.get = get;
	}
	return reads;
}

// #endregion

// #region The origin

test("the browser origin is SUPABASE_PUBLIC_URL, else SUPABASE_URL, without a trailing slash", () => {
	withOrigins({ publicUrl: "http://localhost:54321/", url: "http://kong:8000" }, () => {
		assertEquals(storagePublicBase(), "http://localhost:54321");
	});
	withOrigins({ url: "https://abc.supabase.co//" }, () => {
		assertEquals(storagePublicBase(), "https://abc.supabase.co");
	});
	withOrigins({ publicUrl: "", url: "https://abc.supabase.co" }, () => {
		assertEquals(storagePublicBase(), "https://abc.supabase.co");
	});
	withOrigins({}, () => {
		assertEquals(storagePublicBase(), null);
		assertEquals(publicObjectUrl("avatars", "a/b.png"), null);
	});
});

test.denoOnly("an object URL reads the two origin variables and no other", () => {
	withOrigins({ url: "https://abc.supabase.co" }, () => {
		assertEquals(
			envReads(() => publicObjectUrl("catalogue", "listing/cover #1.png")),
			2,
		);
		assertEquals(envReads(() => storagePublicBase()), 2);
	});
	withOrigins({ publicUrl: "http://localhost:54321" }, () => {
		assertEquals(envReads(() => storagePublicBase()), 1);
	});
});

// #endregion

// #region URLs

test("a public object URL round-trips; a private bucket has none", () => {
	withOrigins({ url: "https://abc.supabase.co" }, () => {
		const url = publicObjectUrl("catalogue", "listing/cover #1.png");
		assertEquals(
			url,
			"https://abc.supabase.co/storage/v1/object/public/catalogue/listing/cover%20%231.png",
		);
		assertEquals(parsePublicObjectUrl(url), { bucket: "catalogue", path: "listing/cover #1.png" });
		assertEquals(publicObjectUrl("deliverables", "x.png"), null);
	});
});

// #endregion
