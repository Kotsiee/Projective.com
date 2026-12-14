import { decode } from "djwt";
import {
	type AssuranceLevel,
	STEP_UP_WINDOW,
	type StepUpAskReason,
	stepUpWindowMinutes,
	TWO_STEP_PENDING_ROLE,
} from "@projective/types/auth";
import { type AccessTokenPayload, readSessionAssurance } from "../../core/access-token.ts";
import { openSharedStore } from "../../core/kv.ts";
import type { SharedStore, StoreKey } from "../../core/shared-store.ts";
import { hasAuthenticator, stepUpFailure, stepUpVerdict } from "../../core/step-up.ts";
import { getUserClient, isAuthBackendLive } from "../../core/supabase.ts";
import { platformParams } from "../reference-data.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { AuthBackendService } from "./AuthBackendService.ts";

/**
 * session-guard — the sensitive-action guard's server half (IDENTITY MFA2, Decision #336 ruling I3
 * (b), Decision #729).
 *
 * Access tokens live an hour and are verified locally, so a session signed out elsewhere, or an
 * account banned or erased, keeps a token that verifies until it expires (F9). On the six sensitive
 * actions this asks the database instead: `security.fn_session_is_live()` under the caller's own
 * token (its `session_id` is still a row of `auth.sessions`, not past `not_after`, the user neither
 * banned nor deleted). The answer is held in the shared tier for {@link SESSION_LIVE_TTL_MS}, keyed by
 * session id, so a retry after a step-up does not ask twice; that TTL is the revocation window these
 * actions keep. With no store (the Vite dev server, a runtime without `--unstable-kv`) nothing is held
 * and every check asks. Sign-out drops the key ({@link SessionGuardService.forget}).
 *
 * The step-up half decides from the VERIFIED token's claims with `stepUpVerdict` (`core/step-up.ts`),
 * the route's copy of `security.fn_assert_step_up`, against the `step_up_window_minutes` dial read
 * through the reference tier. With the auth backend not live (the stub, `dev:mock`) there is no token
 * to read: the Dev Context Switcher's `aal` axis decides (`aal1` asks; `aal2` and "token" pass).
 *
 * A token minted without the code of a person who has an authenticator carries the database role
 * `two_step_pending` (Decision #736), which PostgREST refuses outright, so the liveness question
 * would only fail. Such a token is asked for the code first, on every sensitive route: the code
 * mints an `aal2` session, and the retry asks the database.
 */

// #region Constants
/** How long one session's live answer is held: the window a revocation can take to reach the guard. */
export const SESSION_LIVE_TTL_MS = 30_000;

const SESSION_EXPIRED = "Your session has expired. Sign in again.";
const SESSION_UNCHECKED = "We couldn't check your session just now. Try again in a moment.";

/** The shared-tier key one session's answer is held under. */
export function sessionLiveKey(sessionId: string): StoreKey {
	return ["auth", "session-live", sessionId];
}
// #endregion

// #region Ports
/** What `security.fn_session_is_live()` said under a token. */
export type SessionLiveAnswer = "live" | "revoked" | "expired";

/** What the token itself proves. */
export type TokenClaims =
	| { kind: "verified"; payload: AccessTokenPayload }
	| { kind: "stub" }
	| { kind: "invalid" }
	| { kind: "unavailable" };

/** The guard's I/O, swapped whole by tests. */
export interface SessionGuardPorts {
	/** Whether the auth backend is live (a stub session has no `auth.sessions` row to ask about). */
	live(): boolean;
	/** The token's claims once verified; `stub` when the stub trusts the session by presence. */
	claims(accessToken: string): Promise<TokenClaims>;
	/** `security.fn_session_is_live()` under the token. Rejects on an outage. */
	isLive(accessToken: string): Promise<SessionLiveAnswer>;
	/** The `step_up_window_minutes` dial, in minutes. Never rejects. */
	windowMinutes(accessToken: string): Promise<number>;
	/** The shared store, or `null` when there is none. */
	store(): Promise<SharedStore | null>;
	/** Epoch milliseconds. */
	now(): number;
}

function decodePayload(accessToken: string): AccessTokenPayload | null {
	try {
		const [, payload] = decode(accessToken);
		return payload && typeof payload === "object" ? payload as AccessTokenPayload : null;
	} catch {
		return null;
	}
}

const livePorts: SessionGuardPorts = {
	live: isAuthBackendLive,
	async claims(accessToken) {
		const checked = await AuthBackendService.verifyAccessToken(accessToken);
		if (!checked.ok) return { kind: checked.status === 503 ? "unavailable" : "invalid" };
		if (checked.data?.verified !== true) return { kind: "stub" };
		// The string just verified is the one decoded: these claims are the verified ones.
		const payload = decodePayload(accessToken);
		return payload ? { kind: "verified", payload } : { kind: "invalid" };
	},
	async isLive(accessToken) {
		const { data, error } = await getUserClient(accessToken).schema("security").rpc(
			"fn_session_is_live",
		);
		if (error) {
			// PostgREST refusing the bearer itself: an expired or unreadable token, not a revoked one.
			if (/^PGRST30[123]$/.test(error.code ?? "")) return "expired";
			throw new Error(`security.fn_session_is_live failed: ${error.code} ${error.message}`);
		}
		return data === true ? "live" : "revoked";
	},
	async windowMinutes(accessToken) {
		try {
			const params = await platformParams(accessToken, [STEP_UP_WINDOW.key]);
			return stepUpWindowMinutes(params[STEP_UP_WINDOW.key]);
		} catch (error) {
			console.warn("[auth:step-up] dial unread, using the default:", error);
			return STEP_UP_WINDOW.defaultMinutes;
		}
	},
	store: openSharedStore,
	now: Date.now,
};

let ports: SessionGuardPorts = livePorts;
// #endregion

// #region Cache
/** One session's answer as the shared tier holds it. */
interface HeldAnswer {
	live: boolean;
	expiresAt: number;
}

async function readHeld(store: SharedStore, sessionId: string): Promise<boolean | null> {
	const held = await store.get<HeldAnswer>(sessionLiveKey(sessionId));
	return held && typeof held.live === "boolean" && held.expiresAt > ports.now() ? held.live : null;
}

function hold(store: SharedStore, sessionId: string, live: boolean): void {
	const held: HeldAnswer = { live, expiresAt: ports.now() + SESSION_LIVE_TTL_MS };
	// Not awaited: the answer never waits on the store, and a lost write only costs the next check a query.
	void store.set(sessionLiveKey(sessionId), held, SESSION_LIVE_TTL_MS);
}
// #endregion

// #region Service
/** What a sensitive route asks of {@link SessionGuardService.check}. */
export interface SensitiveCheck {
	/** Ask whether the session is still live (every sensitive route). */
	live: boolean;
	/** Ask for a recent code too; `null` when the route relies on the SQL door alone. */
	stepUp: StepUpCheck | null;
}

/** The step-up half of a {@link SensitiveCheck}. */
export interface StepUpCheck {
	/** The action admits a person with no authenticator (Decision #729 (B)). */
	factorlessOk: boolean;
	/** The token's `twoStep` fact, from the request's verified context. */
	twoStep: boolean | undefined;
	/** The level a stub session acts at (`requestAal`: the Dev Context Switcher's `aal` axis). */
	stubAal: AssuranceLevel | null;
}

/** The step-up reason a stub session gets: its `aal` axis stands in for the token's claims. */
function stubVerdict(check: StepUpCheck): StepUpAskReason | null {
	if (check.stubAal !== "aal1") return null;
	if (check.twoStep === false) return check.factorlessOk ? null : "two_step_required";
	return "step_up_required";
}

/**
 * What a passed {@link SessionGuardService.check} knows. `factorless`: the step-up let the person
 * through because they have no authenticator (`factorlessOk`), so the route asks for whatever stands
 * in for the code (an erasure's password or Google sign-in, Decision #743). Always `false` when no
 * step-up was asked. `subject`: the VERIFIED token's `sub`, or `null` when the token was not read
 * (no step-up asked, or the stub), for a route that must key work by the signed subject rather than
 * the chrome context's unverified decode.
 */
export interface SensitiveChecked {
	checked: true;
	factorless: boolean;
	subject: string | null;
}

/** The sensitive-action guard: a live session, then (when asked) a recent code. */
export class SessionGuardService {
	/**
	 * Check one request's session for a sensitive action. `ok` to go on ({@link SensitiveChecked});
	 * `401` with `details.reason` `session_revoked`, or with `details.stepUp` and `step_up_required` /
	 * `two_step_required` (`stepUpFailure`); `401` without a reason for a token that no longer
	 * verifies (the client refreshes it); `503` when the session could not be checked.
	 */
	static async check(
		accessToken: string,
		check: SensitiveCheck,
	): Promise<ServiceResult<SensitiveChecked>> {
		const claims = await ports.claims(accessToken);
		if (claims.kind === "unavailable") return fail(503, { message: SESSION_UNCHECKED });
		if (claims.kind === "invalid") return fail(401, { message: SESSION_EXPIRED });
		if (claims.kind === "verified" && claims.payload.role === TWO_STEP_PENDING_ROLE) {
			return refused(stepUpFailure("step_up_required"));
		}

		if (check.live && claims.kind === "verified" && ports.live()) {
			const sessionId = readSessionAssurance(claims.payload).sessionId;
			const live = await SessionGuardService.liveness(accessToken, sessionId);
			if (live === "unavailable") return fail(503, { message: SESSION_UNCHECKED });
			if (live === "expired") return fail(401, { message: SESSION_EXPIRED });
			if (live === "revoked") return refused(stepUpFailure("session_revoked"));
		}

		if (!check.stepUp) return ok({ checked: true, factorless: false, subject: null });
		const assurance = claims.kind === "verified" ? readSessionAssurance(claims.payload) : null;
		const reason = assurance
			? stepUpVerdict({
				assurance,
				twoStep: check.stepUp.twoStep,
				windowMinutes: await ports.windowMinutes(accessToken),
				nowMs: ports.now(),
				factorlessOk: check.stepUp.factorlessOk,
			})
			: stubVerdict(check.stepUp);
		if (reason) return refused(stepUpFailure(reason));
		const factorless = assurance
			? !hasAuthenticator(assurance, check.stepUp.twoStep)
			: check.stepUp.twoStep === false;
		const sub = claims.kind === "verified" ? claims.payload.sub : null;
		return ok({ checked: true, factorless, subject: typeof sub === "string" && sub !== "" ? sub : null });
	}

	/**
	 * Whether one session is still live: the shared tier first (an answer under {@link SESSION_LIVE_TTL_MS} old),
	 * else the database, whose answer is then held. An outage is `unavailable` and is never held.
	 */
	static async liveness(
		accessToken: string,
		sessionId: string | null,
	): Promise<SessionLiveAnswer | "unavailable"> {
		const store = sessionId ? await ports.store() : null;
		if (store && sessionId) {
			const held = await readHeld(store, sessionId);
			if (held !== null) return held ? "live" : "revoked";
		}
		let answer: SessionLiveAnswer;
		try {
			answer = await ports.isLive(accessToken);
		} catch (error) {
			console.error("[auth:session-guard]", error instanceof Error ? error.message : error);
			return "unavailable";
		}
		if (store && sessionId && answer !== "expired") hold(store, sessionId, answer === "live");
		return answer;
	}

	/**
	 * Drop a session's held answer (sign-out). The token is only read for its `session_id`, never
	 * trusted: deleting a key costs at most one extra query. Never rejects.
	 */
	static async forget(accessToken: string | undefined): Promise<void> {
		const payload = accessToken ? decodePayload(accessToken) : null;
		const sessionId = payload ? readSessionAssurance(payload).sessionId : null;
		if (!sessionId) return;
		const store = await ports.store();
		await store?.delete(sessionLiveKey(sessionId));
	}
}

function refused(refusal: ReturnType<typeof stepUpFailure>): ServiceResult<never> {
	return fail(refusal.status, { message: refusal.message, details: refusal.details });
}
// #endregion

// #region Testing
/** Swap the guard's I/O (`null` restores the live ports). Tests only. */
export function setSessionGuardPortsForTesting(next: Partial<SessionGuardPorts> | null): void {
	ports = next ? { ...livePorts, ...next } : livePorts;
}
// #endregion
