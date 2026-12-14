import { assertEquals } from "@std/assert";
import type { AccessTokenVerdict, AccessTokenVerifier } from "./access-token.ts";
import { actingUserId } from "./acting-user.ts";
import { test } from "@projective/testing";

const ME = "11111111-1111-4111-8111-111111111111";
const verifier = (verdict: AccessTokenVerdict): AccessTokenVerifier => ({
	verify: () => Promise.resolve(verdict),
});

test("the acting user is the verified token's sub, and only when it is the actor's", async () => {
	const valid = verifier({ status: "valid", payload: { sub: ME, aud: "authenticated" } });
	assertEquals(
		await actingUserId({ userId: ME, accessToken: "t" }, { verifying: true, verifier: valid }),
		{ ok: true, userId: ME },
	);
	// A context naming someone else over a valid token is forged: refused as not signed in.
	assertEquals(
		await actingUserId({ userId: "22222222-2222-4222-8222-222222222222", accessToken: "t" }, {
			verifying: true,
			verifier: valid,
		}),
		{ ok: false, status: 401 },
	);
});

test("a tampered or expired token is a 401; keys that cannot be read are a 503; no session is a 401", async () => {
	for (const reason of ["signature", "expired", "not_a_session"] as const) {
		assertEquals(
			await actingUserId({ userId: ME, accessToken: "t" }, {
				verifying: true,
				verifier: verifier({ status: "invalid", reason }),
			}),
			{ ok: false, status: 401 },
		);
	}
	assertEquals(
		await actingUserId({ userId: ME, accessToken: "t" }, {
			verifying: true,
			verifier: verifier({ status: "unavailable" }),
		}),
		{ ok: false, status: 503 },
	);
	assertEquals(await actingUserId({ userId: ME }, { verifying: true }), { ok: false, status: 401 });
	assertEquals(await actingUserId({ userId: "", accessToken: "t" }, { verifying: true }), {
		ok: false,
		status: 401,
	});
});

test("with nothing to verify against (a stub session outside production) the actor is taken as it is", async () => {
	assertEquals(await actingUserId({ userId: ME, accessToken: "opaque" }, { verifying: false }), {
		ok: true,
		userId: ME,
	});
});
