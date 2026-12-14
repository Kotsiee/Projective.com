import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { TwoStepEnrollInputSchema, TwoStepVerifyInputSchema } from "@projective/types/auth";
import {
	enrollTwoStepFactor,
	type GoTrueAnswer,
	qrDataUri,
	toFactors,
	type TwoStepPorts,
	twoStepRefusal,
	unenrollTwoStepFactor,
	verifyTwoStepCode,
} from "./mfa.ts";
import { errorCodeOf, liveTwoStepPorts, TOTP_ISSUER } from "./mfa-live.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * Two-step verification (Decision #336, ruling I3 (a); Decision #612): GoTrue's factor API mapped
 * onto the app's shapes and refusals, over a fake {@link TwoStepPorts}; and the live ports' requests.
 */

// #region Harness
const FACTOR = "0b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";
const OTHER = "1c4d5e6f-7081-4923-8b4c-5d6e7f809102";

function refused<T>(status: number, code: string | null): GoTrueAnswer<T> {
	return { ok: false, status, code };
}

function fakePorts(overrides: Partial<TwoStepPorts> = {}): TwoStepPorts & { calls: string[] } {
	const calls: string[] = [];
	const ports: TwoStepPorts = {
		listFactors: () => {
			calls.push("list");
			return Promise.resolve({ ok: true, data: { factors: [] } });
		},
		enroll: (name) => {
			calls.push(`enroll:${name}`);
			return Promise.resolve({
				ok: true,
				data: {
					id: FACTOR,
					totp: { qr_code: "<svg/>", secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/x" },
				},
			});
		},
		challenge: (id) => {
			calls.push(`challenge:${id}`);
			return Promise.resolve({ ok: true, data: { id: "ch-1" } });
		},
		verify: (id, challengeId, code) => {
			calls.push(`verify:${id}:${challengeId}:${code}`);
			return Promise.resolve({
				ok: true,
				data: { access_token: "aal2-token", refresh_token: "r-2", expires_in: 3600 },
			});
		},
		unenroll: (id) => {
			calls.push(`unenroll:${id}`);
			return Promise.resolve({ ok: true, data: { id } });
		},
		...overrides,
	};
	return Object.assign(ports, { calls });
}
// #endregion

// #region Mapping
test("mfa: factors are TOTP only, verified first, newest first", () => {
	const factors = toFactors([
		{
			id: "a",
			friendly_name: "Old phone",
			factor_type: "totp",
			status: "verified",
			created_at: "2026-01-01T00:00:00Z",
		},
		{
			id: "b",
			friendly_name: "Half-added",
			factor_type: "totp",
			status: "unverified",
			created_at: "2026-03-01T00:00:00Z",
		},
		{
			id: "c",
			friendly_name: "Phone",
			factor_type: "totp",
			status: "verified",
			created_at: "2026-02-01T00:00:00Z",
		},
		{
			id: "d",
			friendly_name: "SMS",
			factor_type: "phone",
			status: "verified",
			created_at: "2026-04-01T00:00:00Z",
		},
	]);
	assertEquals(factors.map((f) => f.id), ["c", "a", "b"]);
	assertEquals(factors[2].status, "unverified");
});

test("mfa: the QR code becomes a percent-encoded data URI on a light backing; a data URI passes", () => {
	const uri = qrDataUri(
		'<?xml version="1.0"?>\n<svg width="9" height="9"><path fill="#000"/></svg>',
	);
	assert(uri.startsWith("data:image/svg+xml;charset=utf-8,%3C%3Fxml"));
	assertEquals(uri.includes("#"), false);
	const svg = decodeURIComponent(uri.slice(uri.indexOf(",") + 1));
	assertStringIncludes(
		svg,
		'<svg width="9" height="9"><rect width="100%" height="100%" fill="white"/><path',
	);
	assertEquals(qrDataUri("data:image/svg+xml;utf-8,<svg/>"), "data:image/svg+xml;utf-8,<svg/>");
});

test("mfa: GoTrue's refusals map to the app's answers", () => {
	const stepUp = twoStepRefusal(403, "insufficient_aal");
	assertEquals([stepUp.status, stepUp.details?.stepUp], [401, true]);
	const wrong = twoStepRefusal(422, "mfa_verification_failed");
	assertEquals([wrong.status, typeof wrong.errors?.code], [422, "string"]);
	assertEquals(twoStepRefusal(422, "mfa_factor_name_conflict").errors?.name !== undefined, true);
	assertEquals(twoStepRefusal(422, "too_many_enrolled_mfa_factors").status, 409);
	assertEquals(twoStepRefusal(422, "mfa_totp_enroll_not_enabled").status, 503);
	assertEquals(twoStepRefusal(403, "bad_jwt").status, 401);
	assertEquals(twoStepRefusal(500, null).status, 503);
});
// #endregion

// #region Flows
test("mfa: verifying a code challenges, then verifies, and answers the aal2 session", async () => {
	const ports = fakePorts();
	const result = await verifyTwoStepCode(ports, FACTOR, "123456");
	assert(result.ok);
	assertEquals(ports.calls, [`challenge:${FACTOR}`, `verify:${FACTOR}:ch-1:123456`]);
	assertEquals(result.session, { accessToken: "aal2-token", refreshToken: "r-2", expiresIn: 3600 });
});

test("mfa: a wrong code is a 422 on the code field, and mints nothing", async () => {
	const ports = fakePorts({
		verify: () => Promise.resolve(refused(422, "mfa_verification_failed")),
	});
	const result = await verifyTwoStepCode(ports, FACTOR, "000000");
	assertEquals([result.ok, result.status, result.session], [false, 422, undefined]);
	assert(result.errors?.code);
});

test("mfa: enrolling first removes an abandoned, unverified attempt", async () => {
	const ports = fakePorts({
		listFactors: () =>
			Promise.resolve({
				ok: true,
				data: {
					factors: [
						{ id: OTHER, friendly_name: "Phone", factor_type: "totp", status: "unverified" },
						{ id: FACTOR, friendly_name: "Laptop", factor_type: "totp", status: "verified" },
					],
				},
			}),
	});
	const result = await enrollTwoStepFactor(ports, "Phone");
	assert(result.ok);
	assertEquals(ports.calls, [`unenroll:${OTHER}`, "enroll:Phone"]);
	assertEquals(result.data?.secret, "JBSWY3DPEHPK3PXP");
	assert(result.data?.qrCode.startsWith("data:image/svg+xml"));
});

test("mfa: removing a verified authenticator from an aal1 session asks for a step-up", async () => {
	const ports = fakePorts({ unenroll: () => Promise.resolve(refused(403, "insufficient_aal")) });
	const result = await unenrollTwoStepFactor(ports, FACTOR);
	assertEquals([result.status, result.details?.stepUp], [401, true]);
});
// #endregion

// #region Live ports
test("mfa-live: each call is the person's own token against GoTrue's factor API", async () => {
	const env = { SUPABASE_URL: "http://gotrue.test/", SUPABASE_ANON_KEY: "anon-key" };
	const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
	for (const [k, v] of Object.entries(env)) process.env[k] = v;
	const seen: {
		url: string;
		method: string;
		auth: string | null;
		apikey: string | null;
		body: unknown;
	}[] = [];
	const send = ((url: string, init: RequestInit) => {
		const headers = new Headers(init.headers);
		seen.push({
			url,
			method: init.method ?? "GET",
			auth: headers.get("authorization"),
			apikey: headers.get("apikey"),
			body: init.body ? JSON.parse(String(init.body)) : undefined,
		});
		const fail = url.endsWith("/verify");
		return Promise.resolve(
			Response.json(
				fail
					? { code: 422, error_code: "mfa_verification_failed", msg: "Invalid TOTP code" }
					: { id: "x" },
				{ status: fail ? 422 : 200 },
			),
		);
	}) as typeof fetch;
	try {
		const ports = liveTwoStepPorts("user-token", send);
		await ports.enroll("Phone");
		const answer = await ports.verify(FACTOR, "ch-1", "123456");
		await ports.unenroll(FACTOR);
		assertEquals(answer, { ok: false, status: 422, code: "mfa_verification_failed" });
		assertEquals(seen.map((s) => `${s.method} ${s.url}`), [
			"POST http://gotrue.test/auth/v1/factors",
			`POST http://gotrue.test/auth/v1/factors/${FACTOR}/verify`,
			`DELETE http://gotrue.test/auth/v1/factors/${FACTOR}`,
		]);
		assert(seen.every((s) => s.auth === "Bearer user-token" && s.apikey === "anon-key"));
		assertEquals(seen[0].body, {
			factor_type: "totp",
			friendly_name: "Phone",
			issuer: TOTP_ISSUER,
		});
		assertEquals(seen[1].body, { challenge_id: "ch-1", code: "123456" });
	} finally {
		for (const [k, v] of Object.entries(saved)) {
			v === undefined ? delete process.env[k] : (process.env[k] = v);
		}
	}
});

test("mfa-live: an error code is read from either of GoTrue's envelopes", () => {
	assertEquals(
		errorCodeOf({ code: 403, error_code: "insufficient_aal", msg: "AAL2 required" }),
		"insufficient_aal",
	);
	assertEquals(errorCodeOf({ error: "invalid_grant", error_description: "x" }), "invalid_grant");
	assertEquals(errorCodeOf({ code: 500, msg: "boom" }), null);
	assertEquals(errorCodeOf(null), null);
});
// #endregion

// #region Route validation
test("mfa: a code is six digits; spaces a person pastes are dropped", () => {
	const ok = TwoStepVerifyInputSchema.safeParse({ factorId: FACTOR, code: "123 456" });
	assert(ok.success);
	assertEquals(ok.data.code, "123456");
	assertEquals(
		TwoStepVerifyInputSchema.safeParse({ factorId: FACTOR, code: "12345" }).success,
		false,
	);
	assertEquals(
		TwoStepVerifyInputSchema.safeParse({ factorId: "nope", code: "123456" }).success,
		false,
	);
	const blank = TwoStepEnrollInputSchema.safeParse({ name: "   " });
	assertEquals(blank.success, false);
	assertStringIncludes(blank.error?.issues[0].message ?? "", "name");
});
// #endregion
