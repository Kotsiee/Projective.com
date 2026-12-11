import { assert, assertEquals } from "@std/assert";
import { ok, type ServiceResult } from "../ServiceResult.ts";
import { hashNonce } from "../auth/one-tap.ts";
import {
	type ErasureAccount,
	type ErasureProof,
	type ErasureReauthPorts,
	type GrantOutcome,
	isProofRefusal,
	withErasureReauth,
} from "./erasure-reauth.ts";

/**
 * erasure-reauth_test — an erasure by a person without an authenticator (Decision #743): the proof is
 * checked by GoTrue's own grant, a Google token is checked for this browser's nonce and the account's
 * own Google identity BEFORE GoTrue is asked, the door runs with the token of the session the check
 * minted, and that session is revoked whatever the door answered.
 */

// #region Harness
const USER = "user-1";
const GOOGLE_SUB = "google-sub-1";
const RAW_NONCE = "raw-nonce-1";

/** A compact JWT with these claims; the signature is GoTrue's to check, never this module's. */
function idToken(claims: Record<string, unknown>): string {
	const part = (value: unknown) =>
		btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
	return `${part({ alg: "RS256", typ: "JWT" })}.${part(claims)}.c2ln`;
}

interface Scene {
	ports: ErasureReauthPorts;
	calls: string[];
	revoked: string[];
}

function scene(over: {
	account?: ErasureAccount | null;
	password?: GrantOutcome;
	idToken?: GrantOutcome;
} = {}): Scene {
	const calls: string[] = [];
	const revoked: string[] = [];
	const fresh: GrantOutcome = { kind: "ok", session: { userId: USER, accessToken: "fresh-token" } };
	return {
		calls,
		revoked,
		ports: {
			account: () => {
				calls.push("account");
				return Promise.resolve(
					over.account === undefined
						? { email: "a@example.test", googleSubject: GOOGLE_SUB }
						: over.account,
				);
			},
			passwordGrant: (email, password, captchaToken) => {
				calls.push(`password:${email}:${password}:${captchaToken ?? "-"}`);
				return Promise.resolve(over.password ?? fresh);
			},
			idTokenGrant: (_credential, nonce) => {
				calls.push(`id_token:${nonce}`);
				return Promise.resolve(over.idToken ?? fresh);
			},
			revoke: (token) => {
				revoked.push(token);
				return Promise.resolve();
			},
		},
	};
}

/** A door that records the token it ran with. */
function door(answer: ServiceResult<string> = ok("scheduled")) {
	const ran: string[] = [];
	return {
		ran,
		run: (token: string) => {
			ran.push(token);
			return Promise.resolve(answer);
		},
	};
}

const PASSWORD: ErasureProof = { kind: "password", password: "pw", captchaToken: "cap" };

async function googleProof(claims: Record<string, unknown> = {}): Promise<ErasureProof> {
	return {
		kind: "google",
		credential: idToken({ sub: GOOGLE_SUB, nonce: await hashNonce(RAW_NONCE), ...claims }),
		nonce: RAW_NONCE,
	};
}
// #endregion

// #region Password
Deno.test("erasure reauth: a right password runs the door as the fresh session, then revokes it", async () => {
	const s = scene();
	const d = door();
	const res = await withErasureReauth(s.ports, { subject: USER, proof: PASSWORD }, d.run);
	assert(res.ok);
	assertEquals(res.data, "scheduled");
	assertEquals(s.calls, ["account", "password:a@example.test:pw:cap"]);
	assertEquals(d.ran, ["fresh-token"]);
	assertEquals(s.revoked, ["fresh-token"]);
});

Deno.test("erasure reauth: a wrong password is a 422 on the field, and the door is never asked", async () => {
	const s = scene({ password: { kind: "incorrect" } });
	const d = door();
	const res = await withErasureReauth(s.ports, { subject: USER, proof: PASSWORD }, d.run);
	assertEquals(res.status, 422);
	assertEquals(res.details?.refusal, "password_incorrect");
	assertEquals(res.errors?.password, "That password isn't right.");
	assert(isProofRefusal(res));
	assertEquals(d.ran, []);
	assertEquals(s.revoked, []);
});

Deno.test("erasure reauth: the bot check, the throttle and an outage keep their own answers", async () => {
	const captcha = await withErasureReauth(
		scene({ password: { kind: "captcha" } }).ports,
		{ subject: USER, proof: PASSWORD },
		door().run,
	);
	assert(!captcha.ok);
	assert(!isProofRefusal(captcha), "a bot-check refusal is not a guessed password");
	const throttled = await withErasureReauth(
		scene({ password: { kind: "throttled" } }).ports,
		{ subject: USER, proof: PASSWORD },
		door().run,
	);
	assertEquals(throttled.status, 429);
	const down = await withErasureReauth(
		scene({ password: { kind: "unavailable" } }).ports,
		{ subject: USER, proof: PASSWORD },
		door().run,
	);
	assertEquals(down.status, 503);
	const unread = await withErasureReauth(
		scene({ account: null }).ports,
		{ subject: USER, proof: PASSWORD },
		door().run,
	);
	assertEquals(unread.status, 503);
});

Deno.test("erasure reauth: a session for someone else is refused and still revoked", async () => {
	const s = scene({
		password: { kind: "ok", session: { userId: "someone-else", accessToken: "their-token" } },
	});
	const d = door();
	const res = await withErasureReauth(s.ports, { subject: USER, proof: PASSWORD }, d.run);
	assertEquals(res.details?.refusal, "password_incorrect");
	assertEquals(d.ran, []);
	assertEquals(s.revoked, ["their-token"]);
});

Deno.test("erasure reauth: the door's own refusal is returned as it is, and the session revoked", async () => {
	const s = scene();
	const refusal: ServiceResult<string> = {
		ok: false,
		status: 422,
		message: "Type CONFIRM exactly to confirm.",
		details: { refusal: "confirmation_mismatch" },
	};
	const res = await withErasureReauth(
		s.ports,
		{ subject: USER, proof: PASSWORD },
		door(refusal).run,
	);
	assertEquals(res, refusal);
	assert(!isProofRefusal(res), "a mistyped phrase after the proof passed is not a guess");
	assertEquals(s.revoked, ["fresh-token"]);
});

Deno.test("erasure reauth: a door that throws still revokes the session it was given", async () => {
	const s = scene();
	let threw = false;
	try {
		await withErasureReauth(
			s.ports,
			{ subject: USER, proof: PASSWORD },
			() => Promise.reject(new Error("network")),
		);
	} catch {
		threw = true;
	}
	assert(threw);
	assertEquals(s.revoked, ["fresh-token"]);
});
// #endregion

// #region Google
Deno.test("erasure reauth: a Google token for the account's own identity runs the door", async () => {
	const s = scene();
	const d = door();
	const res = await withErasureReauth(
		s.ports,
		{ subject: USER, proof: await googleProof() },
		d.run,
	);
	assert(res.ok);
	assertEquals(s.calls, ["account", `id_token:${RAW_NONCE}`]);
	assertEquals(d.ran, ["fresh-token"]);
	assertEquals(s.revoked, ["fresh-token"]);
});

Deno.test("erasure reauth: a token for another Google account never reaches GoTrue", async () => {
	const s = scene();
	const res = await withErasureReauth(
		s.ports,
		{ subject: USER, proof: await googleProof({ sub: "google-sub-2" }) },
		door().run,
	);
	assertEquals(res.status, 422);
	assertEquals(res.details?.refusal, "google_mismatch");
	assert(isProofRefusal(res));
	assertEquals(s.calls, ["account"], "the ID-token grant would create an identity for it");
});

Deno.test("erasure reauth: no nonce, another prompt's nonce or a malformed token is refused early", async () => {
	for (
		const proof of [
			{ ...await googleProof(), nonce: null },
			{ ...await googleProof(), nonce: "another-nonce" },
			{ kind: "google", credential: "not-a-jwt", nonce: RAW_NONCE } as const,
		]
	) {
		const s = scene();
		const res = await withErasureReauth(s.ports, { subject: USER, proof }, door().run);
		assertEquals(res.details?.refusal, "google_refused");
		assertEquals(s.calls, ["account"]);
	}
});

Deno.test("erasure reauth: an account with no Google identity is told to use its password", async () => {
	const s = scene({ account: { email: "a@example.test", googleSubject: null } });
	const res = await withErasureReauth(
		s.ports,
		{ subject: USER, proof: await googleProof() },
		door().run,
	);
	assertEquals(res.details?.refusal, "google_not_linked");
	assertEquals(s.calls, ["account"]);
});

Deno.test("erasure reauth: GoTrue's refusal of a Google token is the one Google refusal", async () => {
	const s = scene({ idToken: { kind: "incorrect" } });
	const res = await withErasureReauth(
		s.ports,
		{ subject: USER, proof: await googleProof() },
		door().run,
	);
	assertEquals(res.details?.refusal, "google_refused");
	assertEquals(s.revoked, []);
});
// #endregion
