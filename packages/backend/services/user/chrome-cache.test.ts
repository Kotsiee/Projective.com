import { assert, assertEquals } from "@std/assert";
import {
	type AccessTokenClaims,
	resolveUserContext,
	type UserContext,
} from "@projective/types/auth";
import { ArcCache } from "../../core/cache.ts";
import { setSharedKvForTesting } from "../../core/kv.ts";
import { CHROME_TTL_MS, setChromeCacheForTesting } from "./chrome-cache.ts";
import { UserBackendService } from "./UserBackendService.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * chrome-cache — the account chrome is one cached read per navigation (WP13; Decision #341, ruling
 * E1; audit D-08, DB-5).
 *
 * One signed-in navigation asks for the chrome twice: the layout's first-byte shell identity and the
 * popover's revalidation (`GET /api/user/me`). Both read one entry, keyed by the reader's tenant, the
 * person's chrome version and the token's chrome claims, so a navigation on a warm entry makes no
 * Supabase read, and a write to the person's chrome re-keys every isolate through KV.
 *
 * A counting fake at `globalThis.fetch` stands in for PostgREST: every request is recorded by method
 * and path. Each simulated isolate is its own chrome cache; they share one stub KV.
 */

// #region Fake PostgREST
const LIVE_ENV: Record<string, string> = {
	USE_MOCKS: "false",
	AUTH_BACKEND_LIVE: "true",
	SUPABASE_URL: "http://supabase.fake",
	SUPABASE_ANON_KEY: "XXXX-XXXX",
	SUPABASE_SERVICE_ROLE_KEY: "XXXX-XXXX",
};

const USER_ID = "00000000-0000-4000-8000-0000000000c1";

/** The owner's own profile document, as `org.get_profile_view` answers it. */
function profileView(name: string) {
	return {
		owner_type: "user",
		owner_id: USER_ID,
		kind: "freelancer",
		handle: "chromereader",
		name,
		headline: "",
		bio: { text: "" },
		visibility: "public",
		city: null,
		country: null,
		timezone: null,
		language_names: [],
		languages: [],
		skills: [],
		avatar: null,
		banner: null,
		member_since: "2026-01-01T00:00:00Z",
		rating: { as_helper: { value: 0, count: 0 }, as_client: { value: 0, count: 0 } },
		verified: false,
		hire_intake: [],
		viewer_is_owner: true,
		viewer_follows: false,
		followers: 0,
		following: 0,
		showcase: [],
		settings: null,
		completed_stages: 0,
		standing: null,
		architect: false,
		adornments: [],
		hours: null,
		free_consultation: false,
	};
}

/** The database the fake answers from. A write through the fake changes it, as a commit would. */
interface Db {
	score: number;
	/** `org.get_profile_view` fails while set. */
	profileDown: boolean;
	preferences: {
		locale: string;
		preferred_display_currency: string;
		layout_direction: string;
		date_format: string | null;
	};
}

/** The PostgREST answer for one request, or `null`. */
async function answer(request: Request, db: Db): Promise<Response> {
	const path = new URL(request.url).pathname;
	const json = (value: unknown, status = 200) =>
		new Response(JSON.stringify(value), {
			status,
			headers: { "content-type": "application/json" },
		});
	if (path === "/rest/v1/rpc/get_profile_view") {
		return db.profileDown
			? json({ code: "57014", message: "statement timeout" }, 500)
			: json(profileView("Chrome Reader"));
	}
	if (path === "/rest/v1/rpc/fn_compute_profile_setup_progress") {
		return json({
			score: db.score,
			completed_keys: ["account", "avatar"],
			not_applicable_keys: [],
			next_suggested_action: "add_photo",
		});
	}
	if (path === "/rest/v1/rpc/get_party_cards") {
		return json([{
			user_id: USER_ID,
			username: "chromereader",
			first_name: null,
			last_name: null,
		}]);
	}
	if (path === "/rest/v1/user_preferences") {
		if (request.method === "POST") {
			const body = await request.json();
			const row = (Array.isArray(body) ? body[0] : body) as Record<string, unknown>;
			for (const key of Object.keys(db.preferences) as (keyof Db["preferences"])[]) {
				if (row[key] !== undefined) (db.preferences as Record<string, unknown>)[key] = row[key];
			}
		}
		return json(db.preferences);
	}
	return json(null);
}

/** Run `body` with the live auth gate on and a counting fake at `globalThis.fetch`. */
async function withCountingFake(body: (hits: string[], db: Db) => Promise<void>): Promise<void> {
	const hits: string[] = [];
	const db: Db = {
		score: 40,
		profileDown: false,
		preferences: {
			locale: "fr-FR",
			preferred_display_currency: "EUR",
			layout_direction: "ltr",
			date_format: null,
		},
	};
	const realFetch = globalThis.fetch;
	const saved = Object.keys(LIVE_ENV).map((key) => [key, process.env[key]] as const);
	for (const [key, value] of Object.entries(LIVE_ENV)) process.env[key] = value;
	globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
		const request = new Request(input, init);
		hits.push(`${request.method} ${new URL(request.url).pathname}`);
		return answer(request, db);
	};
	try {
		await body(hits, db);
	} finally {
		globalThis.fetch = realFetch;
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

/** Run `body` on a fresh chrome cache with `kv` as the shared KV (`null`: none). */
async function withKv(kv: Deno.Kv | null, body: () => Promise<void>): Promise<void> {
	setSharedKvForTesting(kv);
	setChromeCacheForTesting(null);
	try {
		await body();
	} finally {
		setSharedKvForTesting(undefined);
		setChromeCacheForTesting(null);
	}
}

/** Just enough of `Deno.Kv` for the version keys: a map behind `get` / `set`, every write recorded. */
function stubKv() {
	const store = new Map<string, unknown>();
	const writes: string[] = [];
	const kv = {
		get: (key: Deno.KvKey) => {
			const value = store.get(JSON.stringify(key)) ?? null;
			return Promise.resolve({ key, value, versionstamp: value === null ? null : "1" });
		},
		set: (key: Deno.KvKey, value: unknown) => {
			writes.push(JSON.stringify(key));
			store.set(JSON.stringify(key), value);
			return Promise.resolve({ ok: true, versionstamp: "1" });
		},
	};
	return { kv: kv as unknown as Deno.Kv, writes };
}

/** A KV that never answers. */
function hungKv(): Deno.Kv {
	const hung = new Promise<never>(() => {});
	return { get: () => hung, set: () => hung } as unknown as Deno.Kv;
}

/** A fresh cache standing for another isolate's. */
function isolateCache(): ArcCache<unknown> {
	return new ArcCache<unknown>({ maxEntries: 64, ttlMs: CHROME_TTL_MS });
}
// #endregion

// #region Tokens
function base64url(value: unknown): string {
	return btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A JWT-shaped token carrying `claims` (the signature is not checked here: `verified` says so). */
function tokenOf(claims: AccessTokenClaims): string {
	return `${base64url({ alg: "ES256", typ: "JWT" })}.${base64url(claims)}.c2lnbmF0dXJl`;
}

/** A token's claims in a personal context; `presentation: false` is one minted before Q9's claim. */
function claims(
	active: Record<string, unknown> = {},
	options: { presentation?: boolean } = {},
): AccessTokenClaims {
	const presentation = options.presentation === false
		? {}
		: { layoutDirection: "auto", timezone: "Europe/London" };
	return {
		sub: USER_ID,
		email: "reader@projective.dev",
		user_metadata: { full_name: "Chrome Reader" },
		app_metadata: {
			active_context: {
				type: "personal",
				id: USER_ID,
				role: "member",
				handle: "chromereader",
				isFreelancer: true,
				isClient: false,
				displayCurrency: "GBP",
				locale: "en-GB",
				dateFormat: null,
				...presentation,
				...active,
			},
		},
	};
}

interface Session {
	context: UserContext;
	accessToken: string;
	verified: boolean;
}

function session(tokenClaims: AccessTokenClaims, verified = true): Session {
	return { context: resolveUserContext(tokenClaims), accessToken: tokenOf(tokenClaims), verified };
}
// #endregion

// #region One navigation
/** One signed-in navigation: the layout's first-byte identity, then the popover's one chrome read. */
async function navigate(reader: Session) {
	const shell = await UserBackendService.shellIdentity(reader);
	const chrome = await UserBackendService.chrome(reader);
	assertEquals(chrome.ok, true);
	return { identity: shell.data?.identity ?? null, chrome: chrome.data! };
}

test("chrome: a navigation on a warm tenant cache makes no Supabase read", async () => {
	await withKv(null, () =>
		withCountingFake(async (hits) => {
			const reader = session(claims());
			const first = await navigate(reader);
			assert(first.chrome.setup, "the cold read answers the setup");
			assertEquals(first.identity?.profileCompleteness !== undefined, true);
			const cold = hits.length;
			assert(cold > 0, "the cold navigation reads");
			assertEquals(
				hits.filter((hit) => hit.endsWith("/rpc/get_profile_view")).length,
				1,
				"the first byte and the popover share one read",
			);

			const second = await navigate(reader);
			assertEquals(hits.slice(cold), [], "a warm navigation reads nothing");
			assertEquals(second.chrome.user, first.chrome.user);
			assertEquals(second.chrome.setup, first.chrome.setup);
			assertEquals(second.identity?.readAt, first.chrome.readAt);
		}));
});

test("chrome: a guest is refused", async () => {
	await withKv(null, () =>
		withCountingFake(async (hits) => {
			const guest = { context: resolveUserContext(null), verified: false };
			assertEquals((await UserBackendService.chrome(guest)).status, 401);
			assertEquals(hits, []);
		}));
});
// #endregion

// #region Versions — a write re-keys every isolate
test("chrome: a preference write shows on the next navigation in a second isolate", async () => {
	const { kv, writes } = stubKv();
	await withKv(kv, () =>
		withCountingFake(async (hits) => {
			// A token minted before the presentation claim reads the preferences row into the chrome.
			const reader = session(claims({}, { presentation: false }));
			const isolateA = isolateCache();
			const isolateB = isolateCache();

			setChromeCacheForTesting(isolateB);
			const before = await UserBackendService.chrome(reader);
			assertEquals(before.data?.user.preferences.displayCurrency, "EUR");
			const warm = hits.length;
			await UserBackendService.chrome(reader);
			assertEquals(hits.slice(warm), [], "isolate B serves a warm entry");

			setChromeCacheForTesting(isolateA);
			const saved = await UserBackendService.updatePreferences({
				context: reader.context,
				accessToken: reader.accessToken,
				patch: { preferredDisplayCurrency: "USD" },
			});
			assertEquals(saved.data?.preferences.displayCurrency, "USD");
			assert(
				writes.includes(JSON.stringify(["cache", "v", "chrome", USER_ID])),
				"the writer bumps the person's chrome version in KV",
			);

			// Isolate B, once its one-second version memory has lapsed: only KV carries the bump.
			setChromeCacheForTesting(isolateB);
			setSharedKvForTesting(kv);
			const after = await UserBackendService.chrome(reader);
			assertEquals(after.data?.user.preferences.displayCurrency, "USD");
		}));
});

test("chrome: the writer's own isolate re-keys at once, KV or not", async () => {
	await withKv(null, () =>
		withCountingFake(async (hits) => {
			const reader = session(claims({}, { presentation: false }));
			await UserBackendService.chrome(reader);
			await UserBackendService.updatePreferences({
				context: reader.context,
				accessToken: reader.accessToken,
				patch: { locale: "de-DE" },
			});
			const mark = hits.length;
			const after = await UserBackendService.chrome(reader);
			assert(hits.length > mark, "the next read misses");
			assertEquals(after.data?.user.preferences.locale, "de-DE");
		}));
});

test("chrome: forgetting a person's chrome re-keys every context of theirs", async () => {
	await withKv(null, () =>
		withCountingFake(async (hits) => {
			const reader = session(claims());
			await UserBackendService.chrome(reader);
			await UserBackendService.forgetShellIdentity(USER_ID);
			const mark = hits.length;
			await UserBackendService.chrome(reader);
			assert(hits.length > mark, "the read after a forget misses");
		}));
});
// #endregion

// #region What is never stored, and what never matches
test("chrome: a token whose claims say something else misses", async () => {
	await withKv(null, () =>
		withCountingFake(async (hits) => {
			await UserBackendService.chrome(session(claims()));
			const mark = hits.length;
			const euro = await UserBackendService.chrome(session(claims({ displayCurrency: "EUR" })));
			assert(hits.length > mark, "a re-issued token with new claims reads afresh");
			assertEquals(euro.data?.user.preferences.displayCurrency, "EUR");
		}));
});

test("chrome: a session nobody vouched for is read every time and never stored", async () => {
	await withKv(null, () =>
		withCountingFake(async (hits) => {
			const unverified = session(claims(), false);
			await UserBackendService.chrome(unverified);
			const mark = hits.length;
			const again = await UserBackendService.chrome(unverified);
			assert(hits.length > mark, "an unverified read is not served from the cache");
			assertEquals(again.data?.user.email, "", "and names nobody");

			const shell = await UserBackendService.shellIdentity(unverified);
			assertEquals(shell.data?.identity, null);

			const verifiedMark = hits.length;
			const verified = await UserBackendService.chrome(session(claims()));
			assert(hits.length > verifiedMark, "the verified read did not inherit an unverified answer");
			assertEquals(verified.data?.user.email, "reader@projective.dev");
		}));
});

test("chrome: an answer without the setup is served, not stored", async () => {
	await withKv(null, () =>
		withCountingFake(async (hits, db) => {
			const reader = session(claims());
			db.profileDown = true;
			const degraded = await UserBackendService.chrome(reader);
			assertEquals(degraded.data?.setup, null);
			assertEquals(degraded.data?.user.name, "Chrome Reader");

			db.profileDown = false;
			const mark = hits.length;
			const recovered = await UserBackendService.chrome(reader);
			assert(hits.length > mark, "the degraded answer was not stored");
			assert(recovered.data?.setup, "the next read answers the setup");
		}));
});

test("chrome: a KV that does not answer costs the read its cache, never its answer", async () => {
	await withKv(hungKv(), () =>
		withCountingFake(async (hits) => {
			const reader = session(claims());
			const first = await UserBackendService.chrome(reader);
			assert(first.data?.setup);
			const mark = hits.length;
			const second = await UserBackendService.chrome(reader);
			assert(hits.length > mark, "no version, no cache");
			assert(second.data?.setup);
		}));
});
// #endregion
