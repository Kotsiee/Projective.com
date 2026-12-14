import { assert, assertEquals } from "@std/assert";
import { assertSpyCalls, stub } from "@std/testing/mock";
import { fail, ok } from "@server/services/ServiceResult.ts";
import { AuthBackendService } from "@server/services/auth/AuthBackendService.ts";
import { encodeNonceCookie, mintOneTapNonce } from "@server/services/auth/one-tap.ts";
import { handler } from "@web/routes/api/auth/oauth/one-tap.ts";
import { ONE_TAP_NONCE_COOKIE } from "../core/one-tap.ts";
import { test } from "@projective/testing";

/**
 * `GET | POST /api/auth/oauth/one-tap` — Google One Tap's thin route. The service (nonce minting and
 * the GoTrue exchange) is stubbed, so these pin the route's own work: which nonce it hands the
 * service, which cookies it sets and clears, and where the person lands.
 */

// #region Harness
type Handler = (ctx: unknown) => Promise<Response>;

const BASE = "https://app.example.test";
const SESSION = { accessToken: "acc", refreshToken: "ref", expiresIn: 3600 };

let hostSeq = 0;
function context(req: Request) {
	hostSeq += 1;
	return {
		req,
		url: new URL(req.url),
		params: {},
		state: {} as Record<string, unknown>,
		// A fresh address per call: the process-wide `one_tap` throttle never decides these cases.
		info: { remoteAddr: { transport: "tcp", hostname: `198.51.100.${hostSeq}`, port: 1 } },
	};
}

function call(method: "GET" | "POST", init: { cookie?: string; body?: unknown } = {}) {
	const headers: Record<string, string> = { "content-type": "application/json" };
	if (init.cookie) headers.cookie = init.cookie;
	const req = new Request(`${BASE}/api/auth/oauth/one-tap`, {
		method,
		headers,
		body: method === "POST" ? JSON.stringify(init.body ?? {}) : undefined,
	});
	return (handler as unknown as Record<string, Handler>)[method](context(req));
}

function setCookies(res: Response): string[] {
	return res.headers.getSetCookie();
}

/** A token whose access claims ask for the two-step code (Decision #612 (C)). */
function twoStepToken(): string {
	const b64 = (value: unknown) =>
		btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
	return `${b64({ alg: "HS256", typ: "JWT" })}.${
		b64({ sub: "u1", aal: "aal1", app_metadata: { active_context: { twoStep: true } } })
	}.c2ln`;
}
// #endregion

// #region GET
test("GET: off here answers 404 and sets nothing", async () => {
	const begin = stub(AuthBackendService, "beginGoogleOneTap", () => Promise.resolve(null));
	try {
		const res = await call("GET");
		assertEquals(res.status, 404);
		assertEquals(setCookies(res), []);
	} finally {
		begin.restore();
	}
});

test("GET: answers the hashed nonce and keeps the raw one in its HttpOnly cookie", async () => {
	const begin = stub(
		AuthBackendService,
		"beginGoogleOneTap",
		() => Promise.resolve({ nonce: "hashed", cookie: { value: "1.raw", maxAge: 1200 } }),
	);
	try {
		const res = await call("GET", { cookie: `${ONE_TAP_NONCE_COOKIE}=0.prior` });
		assertEquals(res.status, 200);
		assertEquals(await res.json(), { ok: true, nonce: "hashed" });
		assertEquals(res.headers.get("cache-control"), "no-store");
		const [cookie] = setCookies(res);
		assert(cookie.startsWith(`${ONE_TAP_NONCE_COOKIE}=1.raw;`), cookie);
		assert(cookie.includes("HttpOnly") && cookie.includes("Max-Age=1200"), cookie);
		assertEquals(begin.calls[0].args[0].cookieValue, "0.prior");
	} finally {
		begin.restore();
	}
});

test("GET: a reused nonce re-sets no cookie", async () => {
	const begin = stub(
		AuthBackendService,
		"beginGoogleOneTap",
		() => Promise.resolve({ nonce: "hashed", cookie: null }),
	);
	try {
		const res = await call("GET");
		assertEquals(setCookies(res), []);
	} finally {
		begin.restore();
	}
});
// #endregion

// #region POST
test("POST: the cookie's raw nonce reaches the service; a returning account lands on its path", async () => {
	const nonce = mintOneTapNonce(Date.now());
	const exchange = stub(
		AuthBackendService,
		"exchangeGoogleIdToken",
		() => Promise.resolve(ok({ isNewUser: false }, { session: SESSION })),
	);
	try {
		const res = await call("POST", {
			cookie: `${ONE_TAP_NONCE_COOKIE}=${encodeNonceCookie(nonce)}`,
			body: { credential: "a.b.c", redirectTo: "/projects" },
		});
		assertEquals(res.status, 200);
		assertEquals(await res.json(), { ok: true, redirectTo: "/projects" });
		assertEquals(exchange.calls[0].args[0], { credential: "a.b.c", nonce: nonce.raw });
		const cookies = setCookies(res);
		assert(cookies.some((c) => c.startsWith("sb-access-token=acc;")), cookies.join("\n"));
		assert(
			cookies.some((c) => c.startsWith(`${ONE_TAP_NONCE_COOKIE}=;`) && c.includes("Max-Age=0")),
		);
	} finally {
		exchange.restore();
	}
});

test("POST: a new identity lands on /join?oauth=google; a hostile return path is dropped", async () => {
	const exchange = stub(
		AuthBackendService,
		"exchangeGoogleIdToken",
		() => Promise.resolve(ok({ isNewUser: true }, { session: SESSION })),
	);
	try {
		const res = await call("POST", {
			cookie: `${ONE_TAP_NONCE_COOKIE}=${encodeNonceCookie(mintOneTapNonce(Date.now()))}`,
			body: { credential: "a.b.c", redirectTo: "https://evil.example/steal" },
		});
		const body = await res.json();
		assertEquals(body.redirectTo, "/join?oauth=google&redirectTo=%2Fhome");
	} finally {
		exchange.restore();
	}
});

test("POST: two-step holds the session for the code instead of minting it", async () => {
	const held = { ...SESSION, accessToken: twoStepToken() };
	const exchange = stub(
		AuthBackendService,
		"exchangeGoogleIdToken",
		() => Promise.resolve(ok({ isNewUser: false }, { session: held })),
	);
	try {
		const res = await call("POST", {
			cookie: `${ONE_TAP_NONCE_COOKIE}=${encodeNonceCookie(mintOneTapNonce(Date.now()))}`,
			body: { credential: "a.b.c", redirectTo: "/projects" },
		});
		const body = await res.json();
		assertEquals(body.twoStep, true);
		assertEquals(body.redirectTo, "/login?step=two-step&redirectTo=%2Fprojects");
		const cookies = setCookies(res);
		assert(!cookies.some((c) => c.startsWith("sb-access-token=")), cookies.join("\n"));
		assert(cookies.some((c) => c.startsWith("pj_two_step_pending=")), cookies.join("\n"));
	} finally {
		exchange.restore();
	}
});

test("POST: no nonce cookie reaches the service as null; a refusal still spends the cookie", async () => {
	const exchange = stub(
		AuthBackendService,
		"exchangeGoogleIdToken",
		() => Promise.resolve(fail(401, { message: "refused" })),
	);
	try {
		const res = await call("POST", { body: { credential: "a.b.c" } });
		assertEquals(res.status, 401);
		assertEquals((await res.json()).ok, false);
		assertEquals(exchange.calls[0].args[0].nonce, null);
		const cookies = setCookies(res);
		assert(!cookies.some((c) => c.startsWith("sb-access-token=")));
		assert(cookies.some((c) => c.startsWith(`${ONE_TAP_NONCE_COOKIE}=;`)));
	} finally {
		exchange.restore();
	}
});

test("POST: a malformed body never reaches the service", async () => {
	const exchange = stub(
		AuthBackendService,
		"exchangeGoogleIdToken",
		() => Promise.resolve(ok({ isNewUser: false }, { session: SESSION })),
	);
	try {
		assertEquals((await call("POST", { body: {} })).status, 422);
		assertEquals((await call("POST", { body: { credential: 7 } })).status, 422);
		assertSpyCalls(exchange, 0);
	} finally {
		exchange.restore();
	}
});
// #endregion
