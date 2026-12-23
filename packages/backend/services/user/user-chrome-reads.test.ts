import { assert, assertEquals } from "@std/assert";
import {
	type AccessTokenClaims,
	resolveUserContext,
	type UserContext,
} from "@projective/types/auth";
import { UserBackendService } from "./UserBackendService.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * The account chrome's reads per hydration (Decision #341, ruling E1 Q9; audit D-07, D-10, D-11).
 *
 * `/api/user/me` and the header's setup read are the two calls every signed-in page makes. Identity
 * display and the presentation preferences come from the access token the middleware has already
 * verified, so a hydration makes no GoTrue `getUser` round trip and no `org.user_preferences` select
 * when the token carries the presentation claims, and one select when an older token does not. A
 * personal context takes its handle from the claim instead of a party-card read.
 *
 * A counting fake at `globalThis.fetch` stands in for GoTrue and PostgREST: every request is recorded
 * by path, and the assertions count them.
 */

// #region Fake GoTrue + PostgREST
const LIVE_ENV: Record<string, string> = {
	USE_MOCKS: "false",
	AUTH_BACKEND_LIVE: "true",
	SUPABASE_URL: "http://supabase.fake",
	SUPABASE_ANON_KEY: "XXXX-XXXX",
	SUPABASE_SERVICE_ROLE_KEY: "XXXX-XXXX",
};

const USER_ID = "00000000-0000-4000-8000-0000000000a1";

/** One recorded request: its path and, for PostgREST, the columns it selected. */
interface Hit {
	path: string;
	select: string | null;
}

/** What the fake GoTrue answers for `GET /auth/v1/user`. */
const GOTRUE_USER = {
	id: USER_ID,
	email: "gotrue@projective.dev",
	user_metadata: { full_name: "From GoTrue" },
	app_metadata: {},
};

/** What the fake PostgREST answers for a preferences select. */
const PREFERENCES_ROW = {
	locale: "fr-FR",
	preferred_display_currency: "EUR",
	layout_direction: "rtl",
	date_format: "dmy",
};

/** Run `body` with the live auth gate on and a counting fake at `globalThis.fetch`. */
async function withCountingFake(body: (hits: Hit[]) => Promise<void>): Promise<void> {
	const hits: Hit[] = [];
	const realFetch = globalThis.fetch;
	const saved = Object.keys(LIVE_ENV).map((key) => [key, process.env[key]] as const);
	for (const [key, value] of Object.entries(LIVE_ENV)) process.env[key] = value;
	globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		hits.push({ path: url.pathname, select: url.searchParams.get("select") });
		const json = url.pathname === "/auth/v1/user"
			? GOTRUE_USER
			: url.pathname === "/rest/v1/user_preferences"
			? PREFERENCES_ROW
			: url.pathname.startsWith("/rest/v1/rpc/")
			? null
			: {};
		return Promise.resolve(
			new Response(JSON.stringify(json), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
	};
	try {
		await body(hits);
	} finally {
		globalThis.fetch = realFetch;
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

/** The number of recorded requests to `path`. */
function count(hits: Hit[], path: string): number {
	return hits.filter((hit) => hit.path === path).length;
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

/** The claims GoTrue mints through the access-token hook since Q9: the full presentation set. */
function claimsWith(active: Record<string, unknown>): AccessTokenClaims {
	return {
		sub: USER_ID,
		email: "maris@projective.dev",
		user_metadata: {
			full_name: "Maris Delacroix",
			avatar_url: "https://lh3.googleusercontent.com/a/maris=s96-c",
		},
		app_metadata: {
			active_context: {
				type: "personal",
				id: USER_ID,
				role: "member",
				handle: "marisdelacroix",
				isFreelancer: true,
				isClient: false,
				displayCurrency: "GBP",
				locale: "en-GB",
				dateFormat: null,
				...active,
			},
		},
	};
}

const PRESENTATION = { layoutDirection: "auto", timezone: "Europe/London" };

function session(claims: AccessTokenClaims): { context: UserContext; accessToken: string } {
	return { context: resolveUserContext(claims), accessToken: tokenOf(claims) };
}
// #endregion

// #region /api/user/me
test("me: a verified token's claims give the identity — no GoTrue getUser", async () => {
	await withCountingFake(async (hits) => {
		const res = await UserBackendService.me({
			...session(claimsWith(PRESENTATION)),
			verified: true,
		});
		assertEquals(res.ok, true);
		assertEquals(count(hits, "/auth/v1/user"), 0, "getUser calls");
		assertEquals(res.data?.user.email, "maris@projective.dev");
		assertEquals(res.data?.user.name, "Maris Delacroix");
		// The Google picture at the platform's own address, never Google's (media/sign-in-picture-href.ts).
		assertEquals(
			res.data?.user.avatar?.startsWith("/api/media/sign-in-picture?p=lh3/a/maris&s="),
			true,
		);
	});
});

test("me: the avatar claim still goes through the provider allowlist", async () => {
	await withCountingFake(async () => {
		const claims = claimsWith(PRESENTATION);
		claims.user_metadata = { full_name: "Maris", avatar_url: "https://tracker.example/pixel.png" };
		const res = await UserBackendService.me({ ...session(claims), verified: true });
		assertEquals(res.data?.user.avatar, null);
	});
});

test("me: an unverified session is never read for identity", async () => {
	await withCountingFake(async (hits) => {
		const res = await UserBackendService.me({
			...session(claimsWith(PRESENTATION)),
			verified: false,
		});
		assertEquals(count(hits, "/auth/v1/user"), 0, "getUser calls");
		assertEquals(res.data?.user.email, "");
		assertEquals(res.data?.user.name, "@marisdelacroix");
	});
});

test("me: the presentation claim answers the preferences — no preferences read", async () => {
	await withCountingFake(async (hits) => {
		const claims = claimsWith({
			displayCurrency: "EUR",
			locale: "fr-FR",
			dateFormat: "ymd",
			layoutDirection: "rtl",
			timezone: "Europe/Paris",
		});
		const res = await UserBackendService.me({ ...session(claims), verified: true });
		assertEquals(count(hits, "/rest/v1/user_preferences"), 0, "preferences reads");
		assertEquals(res.data?.user.preferences, {
			displayCurrency: "EUR",
			locale: "fr-FR",
			layoutDirection: "rtl",
			dateFormat: "ymd",
		});
	});
});

test("me: a token minted before the claim reads the preferences row once, date order included", async () => {
	await withCountingFake(async (hits) => {
		const res = await UserBackendService.me({ ...session(claimsWith({})), verified: true });
		const reads = hits.filter((hit) => hit.path === "/rest/v1/user_preferences");
		assertEquals(reads.length, 1, "preferences reads");
		assert(
			reads[0].select?.includes("date_format"),
			`one select carries date_format: ${reads[0].select}`,
		);
		assertEquals(res.data?.user.preferences, {
			displayCurrency: "EUR",
			locale: "fr-FR",
			layoutDirection: "rtl",
			dateFormat: "dmy",
		});
	});
});
// #endregion

// #region /api/user/preferences (GET) — the same rule
test("preferences: the claim answers; an old token selects once", async () => {
	await withCountingFake(async (hits) => {
		const claimed = await UserBackendService.preferences(session(claimsWith(PRESENTATION)));
		assertEquals(count(hits, "/rest/v1/user_preferences"), 0);
		assertEquals(claimed.data?.preferences.layoutDirection, "auto");

		const legacy = await UserBackendService.preferences(session(claimsWith({})));
		assertEquals(count(hits, "/rest/v1/user_preferences"), 1);
		assertEquals(legacy.data?.preferences.layoutDirection, "rtl");
	});
});
// #endregion

// #region /api/user/setup — the handle from the claim in a personal context
test("setup: a personal context takes its handle from the claim — no party-card read", async () => {
	await withCountingFake(async (hits) => {
		await UserBackendService.setup({ ...session(claimsWith(PRESENTATION)), verified: true });
		assertEquals(count(hits, "/rest/v1/rpc/get_party_cards"), 0, "party-card reads");
		assertEquals(
			count(hits, "/rest/v1/rpc/get_profile_view"),
			1,
			"the profile read names the handle",
		);
	});
});

test("setup: a team context still reads the PERSON's handle, never the team slug", async () => {
	await withCountingFake(async (hits) => {
		const claims = claimsWith({
			...PRESENTATION,
			type: "team",
			id: "team-1",
			handle: "north-loop",
		});
		await UserBackendService.setup({ ...session(claims), verified: true });
		assertEquals(count(hits, "/rest/v1/rpc/get_party_cards"), 1, "party-card reads");
	});
});
// #endregion
