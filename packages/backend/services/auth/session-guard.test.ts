import { assert, assertEquals } from "@std/assert";
import { STEP_UP_COPY, TWO_STEP_PENDING_ROLE } from "@projective/types/auth";
import {
	type SensitiveCheck,
	SESSION_LIVE_TTL_MS,
	type SessionGuardPorts,
	SessionGuardService,
	sessionLiveKey,
	setSessionGuardPortsForTesting,
	type TokenClaims,
} from "./session-guard.ts";
import { denoKvStore } from "../../core/shared-store-deno-kv.ts";

/**
 * session-guard_test — the sensitive-action guard's server half (MFA2, Decision #729) over injected
 * ports: the live-session check and its KV cache (held per session id for 30 seconds, never on an
 * outage, dropped at sign-out), the step-up verdict from verified claims and from the stub's `aal`
 * axis, and the refusal envelopes the route turns into its 401.
 */

// #region Harness
const NOW_MS = Date.UTC(2026, 11, 11, 12, 0, 0);
const NOW_S = NOW_MS / 1000;

/** A JWT-shaped token whose payload carries `session_id` (the signature is never checked here). */
function tokenFor(sessionId: string): string {
	const part = (value: unknown) =>
		btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
	return `${part({ alg: "HS256", typ: "JWT" })}.${part({ session_id: sessionId })}.c2ln`;
}

/** Just enough of `Deno.Kv`: a map behind `get` / `set` / `delete`. */
function stubKv() {
	const store = new Map<string, unknown>();
	const kv = {
		get: (key: Deno.KvKey) =>
			Promise.resolve({ key, value: store.get(JSON.stringify(key)) ?? null, versionstamp: null }),
		set: (key: Deno.KvKey, value: unknown) => {
			store.set(JSON.stringify(key), value);
			return Promise.resolve({ ok: true, versionstamp: "1" });
		},
		delete: (key: Deno.KvKey) => {
			store.delete(JSON.stringify(key));
			return Promise.resolve();
		},
	};
	return { kv: kv as unknown as Deno.Kv, store };
}

interface Scene {
	asked: number;
	clock: { now: number };
	kv: ReturnType<typeof stubKv> | null;
}

/** Install ports: verified claims for `payload`, a scripted `fn_session_is_live`, an optional KV. */
function scene(
	options: {
		claims?: TokenClaims;
		answers?: Array<"live" | "revoked" | "expired" | "outage">;
		kv?: boolean;
		windowMinutes?: number;
	} = {},
): Scene {
	const state: Scene = {
		asked: 0,
		clock: { now: NOW_MS },
		kv: options.kv === false ? null : stubKv(),
	};
	const answers = [...(options.answers ?? ["live"])];
	const ports: Partial<SessionGuardPorts> = {
		live: () => true,
		claims: () =>
			Promise.resolve(
				options.claims ?? {
					kind: "verified",
					payload: {
						session_id: "s-1",
						aal: "aal2",
						amr: [{ method: "totp", timestamp: NOW_S - 60 }],
					},
				},
			),
		isLive: () => {
			state.asked += 1;
			const next = answers.length > 1 ? answers.shift()! : answers[0];
			return next === "outage" ? Promise.reject(new Error("db down")) : Promise.resolve(next);
		},
		windowMinutes: () => Promise.resolve(options.windowMinutes ?? 10),
		store: () => Promise.resolve(state.kv ? denoKvStore(state.kv.kv) : null),
		now: () => state.clock.now,
	};
	setSessionGuardPortsForTesting(ports);
	return state;
}

const LIVE_ONLY: SensitiveCheck = { live: true, stepUp: null };
const FULL: SensitiveCheck = {
	live: true,
	stepUp: { factorlessOk: false, twoStep: true, stubAal: null },
};

function done() {
	setSessionGuardPortsForTesting(null);
}
// #endregion

// #region Live session
Deno.test("session guard: a live session goes on, and the answer is held for the TTL", async () => {
	const s = scene();
	try {
		assert((await SessionGuardService.check("t", LIVE_ONLY)).ok);
		assert((await SessionGuardService.check("t", LIVE_ONLY)).ok);
		assertEquals(s.asked, 1, "the retry after a step-up reads the held answer");
		s.clock.now += SESSION_LIVE_TTL_MS + 1;
		assert((await SessionGuardService.check("t", LIVE_ONLY)).ok);
		assertEquals(s.asked, 2, "a lapsed answer asks again");
	} finally {
		done();
	}
});

Deno.test("session guard: a revoked session is refused with session_revoked", async () => {
	const s = scene({ answers: ["revoked"] });
	try {
		const res = await SessionGuardService.check("t", FULL);
		assertEquals(res.status, 401);
		assertEquals(res.message, STEP_UP_COPY.session_revoked);
		assertEquals(res.details, { reason: "session_revoked" });
		await SessionGuardService.check("t", FULL);
		assertEquals(s.asked, 1, "revocation is final, so it is held too");
	} finally {
		done();
	}
});

Deno.test("session guard: signed out elsewhere is refused once the held answer lapses", async () => {
	const s = scene({ answers: ["live", "revoked"] });
	try {
		assert((await SessionGuardService.check("t", LIVE_ONLY)).ok);
		s.clock.now += SESSION_LIVE_TTL_MS - 1;
		assert((await SessionGuardService.check("t", LIVE_ONLY)).ok, "inside the window it rides");
		s.clock.now += 2;
		assertEquals(
			(await SessionGuardService.check("t", LIVE_ONLY)).details?.reason,
			"session_revoked",
		);
	} finally {
		done();
	}
});

Deno.test("session guard: an outage is a 503 and is never held", async () => {
	const s = scene({ answers: ["outage", "live"] });
	try {
		assertEquals((await SessionGuardService.check("t", LIVE_ONLY)).status, 503);
		assert((await SessionGuardService.check("t", LIVE_ONLY)).ok);
		assertEquals(s.asked, 2);
	} finally {
		done();
	}
});

Deno.test("session guard: a token PostgREST refuses is expired (401, no reason), not revoked", async () => {
	const s = scene({ answers: ["expired"] });
	try {
		const res = await SessionGuardService.check("t", LIVE_ONLY);
		assertEquals(res.status, 401);
		assertEquals(res.details, undefined);
		await SessionGuardService.check("t", LIVE_ONLY);
		assertEquals(s.asked, 2, "an expired answer is not held");
	} finally {
		done();
	}
});

Deno.test("session guard: without KV every check asks", async () => {
	const s = scene({ kv: false });
	try {
		await SessionGuardService.check("t", LIVE_ONLY);
		await SessionGuardService.check("t", LIVE_ONLY);
		assertEquals(s.asked, 2);
	} finally {
		done();
	}
});

Deno.test("session guard: the answer is keyed by session id", async () => {
	const s = scene();
	try {
		await SessionGuardService.check("t", LIVE_ONLY);
		assert(s.kv!.store.has(JSON.stringify(sessionLiveKey("s-1"))));
	} finally {
		done();
	}
});

Deno.test("session guard: sign-out drops the held answer", async () => {
	const s = scene();
	try {
		await SessionGuardService.check("t", LIVE_ONLY);
		assertEquals(s.kv!.store.size, 1);
		await SessionGuardService.forget(tokenFor("s-1"));
		assertEquals(s.kv!.store.size, 0);
		await SessionGuardService.forget(undefined);
		await SessionGuardService.forget("not-a-token");
	} finally {
		done();
	}
});

Deno.test("session guard: a token that no longer verifies is a 401; unknown keys a 503", async () => {
	scene({ claims: { kind: "invalid" } });
	try {
		assertEquals((await SessionGuardService.check("t", FULL)).status, 401);
	} finally {
		done();
	}
	scene({ claims: { kind: "unavailable" } });
	try {
		assertEquals((await SessionGuardService.check("t", FULL)).status, 503);
	} finally {
		done();
	}
});
// #endregion

// #region Step-up
Deno.test("session guard: a fresh code goes on; a stale one asks with stepUp", async () => {
	scene();
	try {
		assert((await SessionGuardService.check("t", FULL)).ok);
	} finally {
		done();
	}
	scene({
		claims: {
			kind: "verified",
			payload: {
				session_id: "s-1",
				aal: "aal2",
				amr: [{ method: "totp", timestamp: NOW_S - 900 }],
			},
		},
	});
	try {
		const res = await SessionGuardService.check("t", FULL);
		assertEquals(res.status, 401);
		assertEquals(res.details, { reason: "step_up_required", stepUp: true });
	} finally {
		done();
	}
});

Deno.test("session guard: the window is the dial's", async () => {
	scene({
		windowMinutes: 30,
		claims: {
			kind: "verified",
			payload: {
				session_id: "s-1",
				aal: "aal2",
				amr: [{ method: "totp", timestamp: NOW_S - 900 }],
			},
		},
	});
	try {
		assert((await SessionGuardService.check("t", FULL)).ok);
	} finally {
		done();
	}
});

Deno.test("session guard: no authenticator → two_step_required unless factorless", async () => {
	scene({
		claims: {
			kind: "verified",
			payload: { session_id: "s-1", aal: "aal1", amr: [{ method: "password", timestamp: NOW_S }] },
		},
	});
	try {
		const strict = await SessionGuardService.check("t", {
			live: true,
			stepUp: { factorlessOk: false, twoStep: false, stubAal: null },
		});
		assertEquals(strict.details, { reason: "two_step_required", stepUp: true });
		const factorless = await SessionGuardService.check("t", {
			live: true,
			stepUp: { factorlessOk: true, twoStep: false, stubAal: null },
		});
		assert(factorless.ok);
	} finally {
		done();
	}
});

Deno.test("session guard: a factorless pass says so, with the verified subject (Decision #743)", async () => {
	const check = (twoStep: boolean) =>
		SessionGuardService.check("t", {
			live: true,
			stepUp: { factorlessOk: true, twoStep, stubAal: null },
		});
	scene({
		claims: {
			kind: "verified",
			payload: {
				sub: "user-1",
				session_id: "s-1",
				aal: "aal1",
				amr: [{ method: "password", timestamp: NOW_S }],
			},
		},
	});
	try {
		assertEquals((await check(false)).data, { checked: true, factorless: true, subject: "user-1" });
	} finally {
		done();
	}
	scene({
		claims: {
			kind: "verified",
			payload: {
				sub: "user-1",
				session_id: "s-1",
				aal: "aal2",
				amr: [{ method: "totp", timestamp: NOW_S - 30 }],
			},
		},
	});
	try {
		assertEquals((await check(true)).data, { checked: true, factorless: false, subject: "user-1" });
		const liveOnly = await SessionGuardService.check("t", LIVE_ONLY);
		assertEquals(liveOnly.data, { checked: true, factorless: false, subject: null });
	} finally {
		done();
	}
});

Deno.test("session guard: a stub session is factorless only when it says it has no authenticator", async () => {
	scene({ claims: { kind: "stub" } });
	const stub = (twoStep: boolean | undefined) =>
		SessionGuardService.check("t", { live: true, stepUp: { factorlessOk: true, twoStep, stubAal: null } });
	try {
		assertEquals((await stub(false)).data?.factorless, true);
		assertEquals((await stub(true)).data?.factorless, false);
		assertEquals((await stub(undefined)).data?.factorless, false);
		assertEquals((await stub(false)).data?.subject, null);
	} finally {
		done();
	}
});

Deno.test("session guard: a live-only check never asks for a code", async () => {
	scene({
		claims: {
			kind: "verified",
			payload: { session_id: "s-1", aal: "aal1", amr: [] },
		},
	});
	try {
		assert((await SessionGuardService.check("t", LIVE_ONLY)).ok);
	} finally {
		done();
	}
});

Deno.test("session guard: a token held at two_step_pending is asked for the code, never the database", async () => {
	const s = scene({
		claims: {
			kind: "verified",
			payload: { session_id: "s-1", role: TWO_STEP_PENDING_ROLE, aal: "aal1", amr: [] },
		},
	});
	try {
		for (const check of [LIVE_ONLY, FULL]) {
			const res = await SessionGuardService.check("t", check);
			assertEquals(res.status, 401);
			assertEquals(res.details?.reason, "step_up_required");
			assertEquals(res.details?.stepUp, true);
		}
		assertEquals(s.asked, 0, "PostgREST refuses that role, so it is never asked");
		assertEquals(s.kv?.store.size, 0, "nothing is held");
	} finally {
		done();
	}
});

Deno.test("session guard: a stub session skips the live check and follows the aal axis", async () => {
	const s = scene({ claims: { kind: "stub" } });
	const stub = (stubAal: "aal1" | "aal2" | null, twoStep?: boolean, factorlessOk = false) =>
		SessionGuardService.check("t", { live: true, stepUp: { factorlessOk, twoStep, stubAal } });
	try {
		assert((await stub(null)).ok, "the axis on 'token' passes");
		assert((await stub("aal2")).ok);
		assertEquals((await stub("aal1")).details?.reason, "step_up_required");
		assertEquals((await stub("aal1", false)).details?.reason, "two_step_required");
		assert((await stub("aal1", false, true)).ok);
		assertEquals(s.asked, 0, "a stub session has no auth.sessions row to ask about");
	} finally {
		done();
	}
});
// #endregion
