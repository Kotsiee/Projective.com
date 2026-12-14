import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
	credentialCarriesNonce,
	credentialNonce,
	credentialSubject,
	decodeNonceCookie,
	encodeNonceCookie,
	hashNonce,
	isCredentialShape,
	MAX_CREDENTIAL_LENGTH,
	mintOneTapNonce,
	nonceLifeLeft,
	ONE_TAP_NONCE_TTL_SECONDS,
	resolveOneTapClientId,
	reusableNonce,
} from "./one-tap.ts";
import { AuthBackendService, ONE_TAP_REFUSED } from "./AuthBackendService.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * Google One Tap's nonce rules and the ID-token exchange. The pure half is pinned directly; the
 * exchange runs against a fake GoTrue and PostgREST at `globalThis.fetch`, so what is sent to
 * GoTrue and how a new identity is told from a returning one are pinned without a network.
 */

const CLIENT_ID = "123456789012-abcdefghijklmnop0123456789.apps.googleusercontent.com";
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);

/** An unsigned compact JWT carrying `claims`: the shape GoTrue verifies, which the app only reads. */
function fakeIdToken(claims: Record<string, unknown>): string {
	const b64 = (value: unknown) =>
		btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
	return `${b64({ alg: "RS256", typ: "JWT" })}.${b64(claims)}.c2lnbmF0dXJl`;
}

// #region Client id
test("resolveOneTapClientId: a Google web client id is kept, trimmed", () => {
	assertEquals(resolveOneTapClientId(CLIENT_ID), CLIENT_ID);
	assertEquals(resolveOneTapClientId(`  ${CLIENT_ID}\n`), CLIENT_ID);
});

test("resolveOneTapClientId: unset, the placeholder and other shapes render no prompt", () => {
	for (const value of [undefined, "", "XXXX-XXXX", "my-client", `${CLIENT_ID}.evil.com`]) {
		assertEquals(resolveOneTapClientId(value), null, String(value));
	}
});
// #endregion

// #region Nonce
test("mintOneTapNonce: 32 random bytes as 43 base64url characters, stamped in seconds", () => {
	const a = mintOneTapNonce(T0);
	const b = mintOneTapNonce(T0);
	assert(/^[A-Za-z0-9_-]{43}$/.test(a.raw), a.raw);
	assertNotEquals(a.raw, b.raw);
	assertEquals(a.issuedAt, T0 / 1000);
});

test("hashNonce: the lower-case hex SHA-256 Google signs and GoTrue compares", async () => {
	assertEquals(
		await hashNonce("abc"),
		"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
	);
});

test("nonce cookie: round-trips while fresh, and refuses expired, future and foreign values", () => {
	const nonce = mintOneTapNonce(T0);
	const value = encodeNonceCookie(nonce);
	assertEquals(decodeNonceCookie(value, T0), nonce);
	const ttlMs = ONE_TAP_NONCE_TTL_SECONDS * 1000;
	assertEquals(decodeNonceCookie(value, T0 + ttlMs - 1000), nonce);
	assertEquals(decodeNonceCookie(value, T0 + ttlMs), null);
	assertEquals(decodeNonceCookie(value, T0 - 1000), null);
	for (const foreign of [undefined, "", nonce.raw, `x.${nonce.raw}`, `${nonce.issuedAt}.short`]) {
		assertEquals(decodeNonceCookie(foreign, T0), null, String(foreign));
	}
});

test("reusableNonce: every tab shares a nonce in its first half-life, then a new one is minted", () => {
	const nonce = mintOneTapNonce(T0);
	const value = encodeNonceCookie(nonce);
	const half = (ONE_TAP_NONCE_TTL_SECONDS / 2) * 1000;
	assertEquals(reusableNonce(value, T0 + half), nonce);
	assertEquals(reusableNonce(value, T0 + half + 1000), null);
	assertEquals(reusableNonce(undefined, T0), null);
	assertEquals(nonceLifeLeft(nonce, T0), ONE_TAP_NONCE_TTL_SECONDS);
	assertEquals(nonceLifeLeft(nonce, T0 + ONE_TAP_NONCE_TTL_SECONDS * 2000), 0);
});
// #endregion

// #region Credential
test("credentialNonce: reads the claim of a compact JWT, and nothing from anything else", () => {
	assertEquals(credentialNonce(fakeIdToken({ nonce: "n-1", sub: "1" })), "n-1");
	assertEquals(credentialNonce(fakeIdToken({ sub: "1" })), null);
	assertEquals(credentialNonce(fakeIdToken({ nonce: 42 })), null);
	for (const bad of ["", "abc", "a.b", "a.!!.c", `x.${"A".repeat(MAX_CREDENTIAL_LENGTH)}.y`]) {
		assert(!isCredentialShape(bad), bad.slice(0, 12));
		assertEquals(credentialNonce(bad), null, bad.slice(0, 12));
	}
	// Well shaped, but its payload is not JSON.
	assert(isCredentialShape("a.b.c"));
	assertEquals(credentialNonce("a.b.c"), null);
});

test("credentialSubject: reads the sub claim, unverified, and nothing that is not a string", () => {
	assertEquals(credentialSubject(fakeIdToken({ sub: "1081", nonce: "n" })), "1081");
	assertEquals(credentialSubject(fakeIdToken({ nonce: "n" })), null);
	assertEquals(credentialSubject(fakeIdToken({ sub: 1081 })), null);
	assertEquals(credentialSubject("a.b.c"), null);
	assertEquals(credentialSubject(""), null);
});

test("credentialCarriesNonce: only a token signed over this browser's hashed nonce", async () => {
	const raw = mintOneTapNonce(T0).raw;
	const hashed = await hashNonce(raw);
	assert(await credentialCarriesNonce(fakeIdToken({ nonce: hashed }), raw));
	// The raw value in the claim is the mistake GoTrue would also refuse: Google gets the hash.
	assert(!await credentialCarriesNonce(fakeIdToken({ nonce: raw }), raw));
	assert(!await credentialCarriesNonce(fakeIdToken({ nonce: hashed }), mintOneTapNonce(T0).raw));
	assert(!await credentialCarriesNonce(fakeIdToken({}), raw));
});
// #endregion

// #region The service — against a fake GoTrue and PostgREST
interface FakeCall {
	method: string;
	path: string;
	search: URLSearchParams;
	body: Record<string, unknown> | null;
}

const LIVE_ENV: Record<string, string> = {
	USE_MOCKS: "false",
	AUTH_BACKEND_LIVE: "true",
	SUPABASE_URL: "http://supabase.fake",
	SUPABASE_ANON_KEY: "XXXX-XXXX",
	SUPABASE_SERVICE_ROLE_KEY: "XXXX-XXXX",
	GOOGLE_ONE_TAP_CLIENT_ID: CLIENT_ID,
};

const USER_ID = "00000000-0000-4000-8000-0000000000aa";

/** GoTrue's answer to a good ID-token grant. */
const SESSION = {
	access_token: "access.jwt.token",
	refresh_token: "refresh-token",
	expires_in: 3600,
	token_type: "bearer",
	user: { id: USER_ID, aud: "authenticated", email: "ada@gmail.com", app_metadata: {} },
};

async function withFake(
	env: Record<string, string>,
	route: (call: FakeCall) => { status?: number; json: unknown },
	body: (calls: FakeCall[]) => Promise<void>,
): Promise<void> {
	const calls: FakeCall[] = [];
	const realFetch = globalThis.fetch;
	const saved = Object.keys(env).map((key) => [key, process.env[key]] as const);
	for (const [key, value] of Object.entries(env)) process.env[key] = value;
	globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
		const request = new Request(input, init);
		const text = await request.text();
		const url = new URL(request.url);
		const call = {
			method: request.method,
			path: url.pathname,
			search: url.searchParams,
			body: text ? JSON.parse(text) : null,
		};
		calls.push(call);
		const answer = route(call);
		return new Response(JSON.stringify(answer.json), {
			status: answer.status ?? 200,
			headers: { "content-type": "application/json" },
		});
	};
	try {
		await body(calls);
	} finally {
		globalThis.fetch = realFetch;
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

/** GoTrue grants the token; PostgREST answers the profile read with `profiles`. */
function goTrue(profiles: unknown[]) {
	return (call: FakeCall) =>
		call.path === "/auth/v1/token"
			? { json: SESSION }
			: call.path === "/rest/v1/users_public"
			? { json: profiles }
			: { status: 404, json: {} };
}

test("googleOneTapClientId: off under stub or mock auth and without a usable client id", async () => {
	const expectations: [Record<string, string>, string | null][] = [
		[LIVE_ENV, CLIENT_ID],
		[{ ...LIVE_ENV, USE_MOCKS: "true" }, null],
		[{ ...LIVE_ENV, AUTH_BACKEND_LIVE: "false" }, null],
		[{ ...LIVE_ENV, GOOGLE_ONE_TAP_CLIENT_ID: "XXXX-XXXX" }, null],
	];
	for (const [env, expected] of expectations) {
		await withFake(env, goTrue([]), () => {
			assertEquals(AuthBackendService.googleOneTapClientId(), expected, JSON.stringify(env));
			return Promise.resolve();
		});
	}
});

test("beginGoogleOneTap: mints a cookie, then hands every tab the same hashed nonce", async () => {
	await withFake(LIVE_ENV, goTrue([]), async (calls) => {
		const first = await AuthBackendService.beginGoogleOneTap({ cookieValue: undefined, nowMs: T0 });
		assert(first?.cookie);
		assertEquals(first.cookie.maxAge, ONE_TAP_NONCE_TTL_SECONDS);
		const raw = decodeNonceCookie(first.cookie.value, T0)?.raw;
		assert(raw);
		assertEquals(first.nonce, await hashNonce(raw));

		const second = await AuthBackendService.beginGoogleOneTap({
			cookieValue: first.cookie.value,
			nowMs: T0 + 60_000,
		});
		assertEquals(second, { nonce: first.nonce, cookie: null });
		assertEquals(calls.length, 0);
	});
	await withFake({ ...LIVE_ENV, AUTH_BACKEND_LIVE: "false" }, goTrue([]), async () => {
		assertEquals(await AuthBackendService.beginGoogleOneTap({ cookieValue: undefined }), null);
	});
});

test("exchangeGoogleIdToken: no nonce, or a token for another prompt, never reaches GoTrue", async () => {
	const raw = mintOneTapNonce(T0).raw;
	const other = await hashNonce(mintOneTapNonce(T0).raw);
	await withFake(LIVE_ENV, goTrue([]), async (calls) => {
		for (
			const input of [
				{ credential: fakeIdToken({ nonce: await hashNonce(raw) }), nonce: null },
				{ credential: fakeIdToken({ nonce: other }), nonce: raw },
				{ credential: fakeIdToken({}), nonce: raw },
				{ credential: "not-a-token", nonce: raw },
			]
		) {
			const result = await AuthBackendService.exchangeGoogleIdToken(input);
			assertEquals(result.ok, false);
			assertEquals(result.status, 401);
			assertEquals(result.message, ONE_TAP_REFUSED);
			assertEquals(result.session, undefined);
		}
		assertEquals(calls.length, 0);
	});
});

test("exchangeGoogleIdToken: off here answers 404 without asking GoTrue", async () => {
	const raw = mintOneTapNonce(T0).raw;
	const credential = fakeIdToken({ nonce: await hashNonce(raw) });
	await withFake({ ...LIVE_ENV, GOOGLE_ONE_TAP_CLIENT_ID: "" }, goTrue([]), async (calls) => {
		const result = await AuthBackendService.exchangeGoogleIdToken({ credential, nonce: raw });
		assertEquals(result.status, 404);
		assertEquals(calls.length, 0);
	});
});

test("exchangeGoogleIdToken: GoTrue gets the ID-token grant with the RAW nonce; a new identity is new", async () => {
	const raw = mintOneTapNonce(T0).raw;
	const credential = fakeIdToken({ nonce: await hashNonce(raw) });
	await withFake(LIVE_ENV, goTrue([]), async (calls) => {
		const result = await AuthBackendService.exchangeGoogleIdToken({ credential, nonce: raw });
		assert(result.ok);
		assertEquals(result.data, { isNewUser: true });
		assertEquals(result.session?.accessToken, SESSION.access_token);
		assertEquals(result.session?.refreshToken, SESSION.refresh_token);

		const grant = calls.find((c) => c.path === "/auth/v1/token");
		assert(grant);
		assertEquals(grant.search.get("grant_type"), "id_token");
		assertEquals(grant.body?.provider, "google");
		assertEquals(grant.body?.id_token, credential);
		assertEquals(grant.body?.nonce, raw);
		const read = calls.find((c) => c.path === "/rest/v1/users_public");
		assertEquals(read?.search.get("user_id"), `eq.${USER_ID}`);
	});
});

test("exchangeGoogleIdToken: a returning account, or an unreadable profile, is never re-onboarded", async () => {
	const raw = mintOneTapNonce(T0).raw;
	const credential = fakeIdToken({ nonce: await hashNonce(raw) });
	await withFake(LIVE_ENV, goTrue([{ user_id: USER_ID }]), async () => {
		const result = await AuthBackendService.exchangeGoogleIdToken({ credential, nonce: raw });
		assertEquals(result.data, { isNewUser: false });
	});
	await withFake(
		LIVE_ENV,
		(call) =>
			call.path === "/auth/v1/token" ? { json: SESSION } : { status: 500, json: { message: "x" } },
		async () => {
			const result = await AuthBackendService.exchangeGoogleIdToken({ credential, nonce: raw });
			assertEquals(result.data, { isNewUser: false });
		},
	);
});

test("exchangeGoogleIdToken: GoTrue's refusal becomes the one refusal, never its own text", async () => {
	const raw = mintOneTapNonce(T0).raw;
	const credential = fakeIdToken({ nonce: await hashNonce(raw) });
	await withFake(
		LIVE_ENV,
		() => ({ status: 400, json: { error: "invalid_request", msg: "Nonces mismatch" } }),
		async () => {
			const result = await AuthBackendService.exchangeGoogleIdToken({ credential, nonce: raw });
			assertEquals(result.status, 401);
			assertEquals(result.message, ONE_TAP_REFUSED);
			assertEquals(result.session, undefined);
		},
	);
});
// #endregion
