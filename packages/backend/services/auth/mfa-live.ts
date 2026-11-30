import { serverEnv } from "../../core/env.ts";
import { clientAddressHeaders } from "../../core/supabase.ts";
import type { GoTrueAnswer, RawEnrollment, RawFactor, RawSession, TwoStepPorts } from "./mfa.ts";

/**
 * mfa-live — GoTrue's factor API (`/auth/v1/factors`, `/auth/v1/user`) for ONE person's session.
 *
 * Every call carries the person's own access token, so GoTrue — not this server — decides what the
 * session may do. It is plain `fetch`, not the supabase-js client: the client's MFA methods read a
 * session it persisted itself, and a server-side client persists none (`persistSession: false`).
 * Inside the `/api/auth/*` middleware the client's address is forwarded (`X-Forwarded-For`), so
 * GoTrue's own per-IP verify limit counts the person rather than this server (IW-H3).
 */

// #region Constants
/** The issuer an authenticator app shows beside the account name. */
export const TOTP_ISSUER = "Projective";

/** How long one GoTrue call may take, so a hung auth server cannot hold a request open. */
const GOTRUE_TIMEOUT_MS = 10_000;
// #endregion

// #region Transport
/** GoTrue's error envelope: `{ code, error_code, msg }`, or OAuth's `{ error, error_description }`. */
interface RawError {
	error_code?: unknown;
	error?: unknown;
}

/** Read an error code out of a refusal's body, when it has one. */
export function errorCodeOf(body: unknown): string | null {
	if (!body || typeof body !== "object") return null;
	const { error_code: code, error } = body as RawError;
	if (typeof code === "string" && code) return code;
	return typeof error === "string" && error ? error : null;
}

/** One authenticated GoTrue call. Throws only on a transport failure (the caller maps it to 503). */
async function call<T>(
	token: string,
	method: "GET" | "POST" | "DELETE",
	path: string,
	body: unknown,
	send: typeof fetch,
): Promise<GoTrueAnswer<T>> {
	const { supabaseUrl, supabaseAnonKey } = serverEnv();
	if (!supabaseUrl || !supabaseAnonKey) return { ok: false, status: 503, code: null };
	const res = await send(`${supabaseUrl.replace(/\/+$/, "")}/auth/v1${path}`, {
		method,
		headers: {
			apikey: supabaseAnonKey,
			Authorization: `Bearer ${token}`,
			...(body === undefined ? {} : { "Content-Type": "application/json" }),
			...clientAddressHeaders(),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(GOTRUE_TIMEOUT_MS),
	});
	const parsed: unknown = await res.json().catch(() => null);
	return res.ok
		? { ok: true, data: parsed as T }
		: { ok: false, status: res.status, code: errorCodeOf(parsed) };
}
// #endregion

// #region Ports
/** The live {@link TwoStepPorts} over one person's access token. `send` is injectable for tests. */
export function liveTwoStepPorts(accessToken: string, send: typeof fetch = fetch): TwoStepPorts {
	const factorPath = (id: string) => `/factors/${encodeURIComponent(id)}`;
	return {
		listFactors: () =>
			call<{ factors?: RawFactor[] | null }>(accessToken, "GET", "/user", undefined, send),
		enroll: (name) =>
			call<RawEnrollment>(accessToken, "POST", "/factors", {
				factor_type: "totp",
				friendly_name: name,
				issuer: TOTP_ISSUER,
			}, send),
		challenge: (factorId) =>
			call<{ id?: unknown }>(accessToken, "POST", `${factorPath(factorId)}/challenge`, {}, send),
		verify: (factorId, challengeId, code) =>
			call<RawSession>(accessToken, "POST", `${factorPath(factorId)}/verify`, {
				challenge_id: challengeId,
				code,
			}, send),
		unenroll: (factorId) =>
			call<unknown>(accessToken, "DELETE", factorPath(factorId), undefined, send),
	};
}
// #endregion
